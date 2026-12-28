/// 把图纸数据库整理成可以直接画的线段、色块和文字。只在后台线程里用
import {
  ACDB_SPATIAL_CLIP_USERDATA, AcCmColor, AcDbRasterImage, AcDbRenderingCache, AcDbViewport, AcGiContext, acdbDrawTessellateOptions, acdbIsDefaultPaperSpaceViewport,
  acdbTessellateHatchPattern, type AcDbBlockTableRecord, type AcDbDatabase, type AcDbEntity, type AcGeArea2d, type AcGeMatrix3d, type AcGePoint2dLike, type AcGePoint3dLike,
  type AcGiEntity, type AcGiHatchPatternLine, type AcGiImageStyle, type AcGiMTextData, type AcGiPointStyle, type AcGiRenderer, type AcGiSubEntityTraits, type AcGiTextStyle,
} from '@mlightcad/data-model';
import { MTextContext, MTextParser, TokenType } from '@mlightcad/mtext-parser';
import earcut from 'earcut';
import type { CadBatch, CadBox, CadData, CadImage, CadPaint, CadRun, CadSpace, CadText, CadViewport } from './cad-types';

/** 顶点总数上限，防止浏览器内存耗尽 */
const MAX_VERTICES = 8_000_000;
/** 单个图案填充、单条虚线最多画多少段；再密就放宽间距或画成实线，屏幕上看不出差别 */
const MAX_HATCH = 40_000;
const MAX_DASHES = 4_000;

type Mat = number[];
type Affine = [number, number, number, number, number, number];
interface Ink { paint: CadPaint; rgb: number; opacity: number; layer: string; byLayer: boolean }
type Leaf = Ink & (
  | { kind: 'strip'; points: Float64Array; dash: number[] | null }
  | { kind: 'pairs' | 'fill'; points: Float64Array }
  | { kind: 'text'; text: Pick<CadText, 'lines' | 'wrap' | 'alignX' | 'alignY' | 'lineSpacing' | 'font'>; matrix: Mat }
  | { kind: 'image'; blob: Blob; matrix: Mat }
);
interface Clip { points: { x: number; y: number }[]; inverted: boolean }

const multiply = (a: Mat, b: Mat): Mat => {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r]! * b[c * 4]! + a[r + 4]! * b[c * 4 + 1]! + a[r + 8]! * b[c * 4 + 2]! + a[r + 12]! * b[c * 4 + 3]!;
  return out;
};
const plane = (a: number, b: number, c: number, d: number, x: number, y: number): Mat => [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, x, y, 0, 1];
const flat = (points: readonly (AcGePoint3dLike | AcGePoint2dLike)[]) => {
  const out = new Float64Array(points.length * 3);
  points.forEach((p, i) => { out[i * 3] = p.x; out[i * 3 + 1] = p.y; out[i * 3 + 2] = 'z' in p ? p.z || 0 : 0; });
  return out;
};

/** 画好的一个物体。图块只算一次，之后每处摆放共用同一份坐标 */
class Node implements AcGiEntity {
  objectId = ''; ownerId = ''; layerName = ''; visible = true; userData: Record<string, unknown> = {};
  matrix: Mat | null = null;
  constructor(readonly leaf: Leaf | null, public children: Node[] = []) {}
  get childCount() { return this.children.length; }
  addChild(child: AcGiEntity) { this.children = [...this.children, child as Node]; }
  applyMatrix(m: AcGeMatrix3d) { this.matrix = this.matrix ? multiply(m.elements, this.matrix) : [...m.elements]; }
  highlight() {}
  unhighlight() {}
  fastDeepClone() {
    const n = new Node(this.leaf, this.children);
    n.layerName = this.layerName; n.visible = this.visible; n.matrix = this.matrix; n.userData = { ...this.userData };
    return n;
  }
}

class Recorder implements AcGiRenderer<Node> {
  readonly context = new AcGiContext({ backgroundIsDark: true, is2dWireframe: true });
  readonly subEntityTraits = { color: new AcCmColor(), lineTypeScale: 1, thickness: 0, layer: '0', drawOrder: 0 } as AcGiSubEntityTraits;
  constructor(private readonly db: AcDbDatabase) { this.context.database = db; }

  private ink(color?: AcCmColor): Ink {
    const t = this.subEntityTraits;
    const opacity = t.transparency?.isByAlpha ? t.transparency.alpha : 255;
    const c = color ?? t.color;
    return {
      paint: t.isBackgroundFill ? 'back' : c.isForeground ? 'fore' : 'own',
      rgb: color ? color.RGB ?? 0xffffff : this.context.resolveSubEntityTraitsRgb(t),
      opacity, layer: t.layer, byLayer: !color && !!t.isColorByLayer,
    };
  }

  group(entities: Node[]) { return new Node(null, entities.filter(Boolean)); }

  lines(points: AcGePoint3dLike[]) {
    const t = this.subEntityTraits;
    const scale = this.db.ltscale * (t.lineTypeScale || 1);
    const pattern = (t.lineType?.pattern ?? []).map((p) => p.elementLength * scale);
    const dash = pattern.length > 1 && pattern.some((l) => l < 0) && pattern.every(Number.isFinite) ? pattern : null;
    return new Node({ ...this.ink(), kind: 'strip', points: flat(points), dash });
  }
  circularArc(arc: Parameters<AcGiRenderer['circularArc']>[0]) { return this.lines(arc.tessellate(acdbDrawTessellateOptions(this))); }
  ellipticalArc(arc: Parameters<AcGiRenderer['ellipticalArc']>[0]) { return this.lines(arc.tessellate(acdbDrawTessellateOptions(this))); }

  private indexed(kind: 'pairs' | 'fill', array: ArrayLike<number>, size: number, indices: ArrayLike<number>) {
    const points = new Float64Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) for (let k = 0; k < Math.min(size, 3); k++) points[i * 3 + k] = array[indices[i]! * size + k]!;
    return new Node({ ...this.ink(), kind, points });
  }
  lineSegments(array: Float32Array, itemSize: number, indices: Uint16Array) { return this.indexed('pairs', array, itemSize, indices); }
  triangleMesh(positions: Float64Array, indices: Uint32Array) { return this.indexed('fill', positions, 3, indices); }

  point(p: AcGePoint3dLike, style: AcGiPointStyle) {
    // 默认的小圆点多是标注定位点，不画；设了点样式的画成十字
    const half = style.displaySize > 0 ? style.displaySize / 2 : 0;
    if (style.displayMode < 2 || !half) return this.group([]);
    return new Node({ ...this.ink(), kind: 'pairs', points: flat([{ x: p.x - half, y: p.y }, { x: p.x + half, y: p.y }, { x: p.x, y: p.y - half }, { x: p.x, y: p.y + half }]) });
  }

  area(area: AcGeArea2d) {
    const { fillType } = this.subEntityTraits;
    const options = acdbDrawTessellateOptions(this);
    const loops = area.tessellate(options);
    const solid = (color?: AcCmColor) => {
      const tree = (Object.create(area, { tessellate: { value: () => loops } }) as AcGeArea2d).buildHierarchy(options);
      return new Node({ ...this.ink(color), kind: 'fill', points: triangulate(loops, tree) });
    };
    if (fillType.gradient) {
      const { startColor, endColor } = fillType.gradient;
      return solid(startColor == null ? undefined : new AcCmColor().setRGBValue(blend(startColor, endColor ?? 0xffffff)));
    }
    if (fillType.solidFill || !fillType.definitionLines?.length || this.subEntityTraits.isBackgroundFill) return solid();
    const lines = thinOut(loops, fillType.definitionLines);
    const segments = acdbTessellateHatchPattern(loops, lines, fillType.patternAngle);
    const pattern = new Node({ ...this.ink(), kind: 'pairs', points: flat(segments.flat()) });
    return fillType.backgroundColor ? this.group([solid(fillType.backgroundColor), pattern]) : pattern;
  }

  offsetRing(outer: AcGePoint3dLike[], inner: AcGePoint3dLike[]) {
    const all = [...outer, ...inner];
    const at = earcut(all.flatMap((p) => [p.x, p.y]), [outer.length]);
    // 缩小后线宽不足一个像素，靠轮廓线保证看得见
    return this.group([new Node({ ...this.ink(), kind: 'fill', points: flat(at.map((i) => all[i]!)) }), new Node({ ...this.ink(), kind: 'strip', points: flat([...outer, outer[0]!]), dash: null })]);
  }

  mtext(data: AcGiMTextData, style: AcGiTextStyle) {
    const height = data.height;
    if (!data.text || !(height > 0)) return this.group([]);
    const single = data.width === Infinity;
    const factor = data.widthFactor ?? style.widthFactor ?? 1;
    const widen = Math.abs(factor) || 1;
    const lines = single ? [[{ text: plainText(data.text), size: 1, widen }]] : richText(data.text, height, widen);
    if (!lines.some((l) => l.some((r) => r.text.trim() || r.below))) return this.group([]);
    const dir = data.directionVector;
    const angle = dir && (dir.x || dir.y) ? Math.atan2(dir.y, dir.x) : data.rotation ?? 0;
    const cos = Math.cos(angle) * height, sin = Math.sin(angle) * height, flip = factor < 0 ? -1 : 1;
    const at = data.attachmentPoint ?? 1;
    return new Node({
      ...this.ink(), kind: 'text', matrix: plane(cos * flip, sin * flip, -sin, cos, data.position.x, data.position.y),
      text: {
        lines, wrap: !single && data.width > 0 ? data.width / height : 0,
        alignX: ((at - 1) % 3) as 0 | 1 | 2, alignY: Math.floor((at - 1) / 3) as 0 | 1 | 2 | 3,
        lineSpacing: data.lineSpaceFactor || 1, font: [style.font, style.bigFont || style.extendedFont || ''].join('|').toLowerCase(),
      },
    });
  }

  image(blob: Blob, style: AcGiImageStyle) {
    const [a, b, , d] = style.boundary as AcGePoint3dLike[];
    return a && b && d ? new Node({ ...this.ink(), kind: 'image', blob, matrix: plane(b.x - a.x, b.y - a.y, d.x - a.x, d.y - a.y, a.x, a.y) }) : this.group([]);
  }
  shape() { return this.group([]); }
  setFontMapping() {}
}

const blend = (a: number, b: number) => [16, 8, 0].reduce((v, s) => v | ((((a >> s) & 255) + ((b >> s) & 255)) >> 1) << s, 0);

function triangulate(loops: AcGePoint2dLike[][], tree: ReturnType<AcGeArea2d['buildHierarchy']>) {
  const out: AcGePoint2dLike[] = [];
  const fill = (node: typeof tree) => {
    for (const outer of node.children) {
      const ring = loops[outer.index];
      if (!ring || ring.length < 3) continue;
      const points = [...ring], holes: number[] = [];
      for (const h of outer.children) {
        const hole = loops[h.index];
        if (hole && hole.length > 2) { holes.push(points.length); points.push(...hole); }
        fill(h);
      }
      for (const i of earcut(points.flatMap((p) => [p.x, p.y]), holes)) out.push(points[i]!);
    }
  };
  fill(tree);
  return flat(out);
}

/** 图案太密时隔几条画一条，避免一块填充就耗光内存 */
function thinOut(loops: AcGePoint2dLike[][], lines: AcGiHatchPatternLine[]) {
  const box = emptyBox();
  for (const loop of loops) for (const p of loop) grow(box, p.x, p.y);
  const area = (box.maxX - box.minX) * (box.maxY - box.minY), reach = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
  let total = 0;
  for (const l of lines) {
    const gap = Math.abs(l.offset.y) || Math.hypot(l.offset.x, l.offset.y);
    const period = l.dashLengths.reduce((s, d) => s + Math.abs(d), 0);
    total += gap > 0 ? Math.max(reach / gap, period > 0 ? (area / gap / period) * Math.ceil(l.dashLengths.length / 2) : 0) : Infinity;
  }
  if (!Number.isFinite(total)) return lines.filter((l) => l.offset.x || l.offset.y);
  const skip = Math.ceil(total / MAX_HATCH);
  return skip > 1 ? lines.map((l) => ({ ...l, offset: { x: l.offset.x * skip, y: l.offset.y * skip } })) : lines;
}

/** %%c 之类的旧式符号。130 以后是天正的钢筋符号 */
const symbols: Record<string, string> = { c: 'Ø', d: '°', p: '±', '%': '%', u: '', o: '', k: '' };
const special = (s: string) => s
  .replace(/%%(\d{3})/g, (_, n: string) => (+n >= 130 && +n <= 134 ? 'Φ' : +n >= 32 && +n < 256 ? String.fromCharCode(+n) : ''))
  .replace(/%%([cdpuok%])/gi, (_, k: string) => symbols[k.toLowerCase()]!);
const plainText = (s: string) => special(s).replace(/\\U\+([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/[\r\n\t]+/g, ' ');

function richText(source: string, height: number, styleWiden: number): CadRun[][] {
  const lines: CadRun[][] = [[]];
  const put = (ctx: MTextContext, text: string, below?: string) => {
    const size = ctx.capHeight.isRelative ? ctx.capHeight.value : ctx.capHeight.value / height;
    const widen = ctx.widthFactor.isRelative ? styleWiden * ctx.widthFactor.value : ctx.widthFactor.value;
    const rgb = ctx.rgb ? (ctx.rgb[0] << 16) | (ctx.rgb[1] << 8) | ctx.rgb[2] : ctx.aci && ctx.aci < 256 && ctx.aci !== 7 ? aci(ctx.aci) : null;
    const run: CadRun = { text, size: size > 0 ? size : 1, widen: widen > 0 ? widen : styleWiden, ...(rgb == null ? {} : { color: hex(rgb) }), ...(below === undefined ? {} : { below }) };
    const line = lines.at(-1)!, last = line.at(-1);
    if (last && last.below === undefined && run.below === undefined && last.size === run.size && last.widen === run.widen && last.color === run.color) last.text += text;
    else line.push(run);
  };
  const start = new MTextContext();
  start.capHeight = { value: 1, isRelative: true };
  start.widthFactor = { value: 1, isRelative: true };
  for (const t of new MTextParser(special(source), start, { yieldPropertyCommands: false }).parse()) {
    if (t.type === TokenType.WORD) put(t.ctx, t.data as string);
    else if (t.type === TokenType.SPACE || t.type === TokenType.NBSP) put(t.ctx, ' ');
    else if (t.type === TokenType.TABULATOR) put(t.ctx, '    ');
    else if (t.type === TokenType.NEW_PARAGRAPH || t.type === TokenType.NEW_COLUMN) lines.push([]);
    else if (t.type === TokenType.STACK) { const [top, bottom] = t.data as [string, string, string]; put(t.ctx, top.trim(), bottom.trim()); } // 只有上半截就是上标，如 m²
  }
  return lines;
}
const aci = (index: number) => { const c = new AcCmColor(); c.colorIndex = index; return c.RGB ?? null; };
const hex = (rgb: number) => `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}`;

export const emptyBox = (): CadBox => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const grow = (b: CadBox, x: number, y: number) => { if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x; if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y; };

/** 不断变长的顶点数组 */
class Sink {
  position = new Float32Array(3 * 256); color = new Uint8Array(4 * 256); count = 0;
  push(x: number, y: number, order: number, rgb: number, opacity: number) {
    const n = this.count++;
    if (n * 3 >= this.position.length) {
      const p = new Float32Array(this.position.length * 2), c = new Uint8Array(this.color.length * 2);
      p.set(this.position); c.set(this.color); this.position = p; this.color = c;
    }
    this.position[n * 3] = x; this.position[n * 3 + 1] = y; this.position[n * 3 + 2] = order;
    this.color[n * 4] = rgb >> 16; this.color[n * 4 + 1] = rgb >> 8; this.color[n * 4 + 2] = rgb; this.color[n * 4 + 3] = opacity;
  }
}

/** 图片要另外解码，先带着原始数据 */
export type PendingImage = Omit<CadImage, 'bitmap'> & { blob: Blob };
export type RecordedSpace = Omit<CadSpace, 'images'> & { images: PendingImage[] };

export function record(db: AcDbDatabase): Omit<CadData, 'spaces'> & { spaces: RecordedSpace[] } {
  const layers = [...db.tables.layerTable.newIterator()];
  const layerIndex = new Map(layers.map((l, i) => [l.name.toLowerCase(), i]));
  const indexOf = (name: string) => layerIndex.get(name.toLowerCase()) ?? 0;
  const layerRgb = layers.map((l) => l.color.RGB ?? 0xffffff), layerFore = layers.map((l) => l.color.isForeground);
  const renderer = new Recorder(db);
  let order = 0, vertices = 0, truncated = false, skipped = 0;

  const draw = (name: string, block: AcDbBlockTableRecord, origin: [number, number]): RecordedSpace => {
    const sinks = new Map<string, Omit<CadBatch, 'position' | 'color'> & { sink: Sink }>();
    const texts: CadText[] = [], images: PendingImage[] = [], boxes: CadBox[] = [];
    let box = emptyBox();

    const paint = (leaf: Leaf, m: Mat | null, outer: number, parents: number[], clips: Clip[]) => {
      // 图块里画在 0 图层上的内容，跟随图块所在的图层
      const inherits = leaf.layer === '0' && outer >= 0;
      const layer = inherits ? outer : indexOf(leaf.layer);
      const chain = parents.filter((p) => p !== layer);
      const follow = inherits && leaf.byLayer;
      const rgb = follow ? layerRgb[layer]! : leaf.rgb;
      const kindOfPaint = follow && leaf.paint !== 'back' ? (layerFore[layer] ? 'fore' : 'own') : leaf.paint;
      const ord = order++;
      const affine = (local: Mat): Affine => { const w = m ? multiply(m, local) : local; return [w[0]!, w[1]!, w[4]!, w[5]!, w[12]! - origin[0], w[13]! - origin[1]]; };

      if (leaf.kind === 'text' || leaf.kind === 'image') {
        const matrix = affine(leaf.matrix);
        if (!matrix.every(Number.isFinite) || !inside(clips, matrix[4], matrix[5])) return;
        grow(box, matrix[4], matrix[5]);
        if (leaf.kind === 'image') { grow(box, matrix[4] + matrix[0] + matrix[2], matrix[5] + matrix[1] + matrix[3]); images.push({ layer, parents: chain, blob: leaf.blob, matrix }); }
        else texts.push({ ...leaf.text, layer, parents: chain, paint: kindOfPaint, color: hex(rgb), matrix });
        return;
      }

      const kind = leaf.kind === 'fill' ? 'fill' : 'line';
      const key = `${kind}|${kindOfPaint}|${layer}|${chain.join()}`;
      let batch = sinks.get(key);
      if (!batch) sinks.set(key, (batch = { kind, paint: kindOfPaint, layer, parents: chain, sink: new Sink() }));
      const { sink } = batch, src = leaf.points, n = src.length / 3;
      const x = new Float64Array(n), y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const px = src[i * 3]!, py = src[i * 3 + 1]!, pz = src[i * 3 + 2]!;
        x[i] = (m ? m[0]! * px + m[4]! * py + m[8]! * pz + m[12]! : px) - origin[0];
        y[i] = (m ? m[1]! * px + m[5]! * py + m[9]! * pz + m[13]! : py) - origin[1];
      }
      const put = (vx: number, vy: number) => { sink.push(vx, vy, ord, rgb, leaf.opacity); vertices++; grow(box, vx, vy); };
      const segment = (ax: number, ay: number, bx: number, by: number) => {
        if (!Number.isFinite(ax + ay + bx + by) || vertices >= MAX_VERTICES) { truncated ||= vertices >= MAX_VERTICES; return; }
        if (!clips.length) { put(ax, ay); put(bx, by); return; }
        for (const [s, e] of clipSegment(clips, ax, ay, bx, by)) { put(ax + (bx - ax) * s, ay + (by - ay) * s); put(ax + (bx - ax) * e, ay + (by - ay) * e); }
      };
      if (leaf.kind === 'pairs') for (let i = 0; i + 1 < n; i += 2) segment(x[i]!, y[i]!, x[i + 1]!, y[i + 1]!);
      else if (leaf.kind === 'strip') dashed(x, y, leaf.dash, segment);
      else {
        for (let i = 0; i + 2 < n; i += 3) {
          if (vertices >= MAX_VERTICES) { truncated = true; break; }
          if (![x[i], y[i], x[i + 1], y[i + 1], x[i + 2], y[i + 2]].every(Number.isFinite)) continue;
          let poly = [{ x: x[i]!, y: y[i]! }, { x: x[i + 1]!, y: y[i + 1]! }, { x: x[i + 2]!, y: y[i + 2]! }];
          for (const c of clips) poly = clipPolygon(poly, c);
          for (let k = 1; k + 1 < poly.length; k++) for (const p of [poly[0]!, poly[k]!, poly[k + 1]!]) put(p.x, p.y);
        }
      }
    };

    const walk = (node: Node, parent: Mat | null, outer: number, parents: number[], clips: Clip[]) => {
      if (!node.visible) return;
      const m = node.matrix ? (parent ? multiply(parent, node.matrix) : node.matrix) : parent;
      if (node.leaf) return paint(node.leaf, m, outer, parents, clips);
      // 图块摆放在某个图层上：0 图层表示继续跟随更外层
      if (node.layerName && !(node.layerName === '0' && outer >= 0)) {
        outer = indexOf(node.layerName);
        if (!parents.includes(outer)) parents = [...parents, outer];
      }
      const clip = node.userData[ACDB_SPATIAL_CLIP_USERDATA] as { points: AcGePoint3dLike[]; inverted?: boolean } | undefined;
      if (clip) {
        const at = (p: AcGePoint3dLike) => m ? { x: m[0]! * p.x + m[4]! * p.y + m[12]! - origin[0], y: m[1]! * p.x + m[5]! * p.y + m[13]! - origin[1] } : { x: p.x - origin[0], y: p.y - origin[1] };
        clips = [...clips, { points: clip.points.map(at), inverted: !!clip.inverted }];
      }
      for (const child of node.children) walk(child, m, outer, parents, clips);
    };

    for (const entity of block.newDrawOrderIterator()) {
      if (!entity.visibility || (entity instanceof AcDbViewport)) continue;
      box = emptyBox();
      try {
        const node = entity.worldDraw(renderer) as Node | undefined;
        if (node) walk(node, null, -1, [], []);
      } catch { skipped++; }
      if (box.minX <= box.maxX) boxes.push(box);
    }
    return {
      name, origin, texts, images, viewports: [], bounds: overall(boxes),
      batches: [...sinks.values()].filter((b) => b.sink.count).map(({ sink, ...b }) => ({ ...b, position: sink.position.slice(0, sink.count * 3), color: sink.color.slice(0, sink.count * 4) })),
    };
  };

  const model = db.tables.blockTable.modelSpace;
  const modelOrigin = middle(model.newIterator());
  const spaces = [draw('模型', model, modelOrigin)];
  const sheets = [...db.objects.layout.newIterator()].map((l) => (Array.isArray(l) ? l[1] : l)).sort((a, b) => a.tabOrder - b.tabOrder);
  for (const sheet of sheets) {
    const block = db.tables.blockTable.getIdAt(sheet.blockTableRecordId);
    if (!block || block.objectId === model.objectId) continue;
    const space = draw(sheet.layoutName, block, [0, 0]);
    for (const e of block.newIterator()) {
      if (!(e instanceof AcDbViewport)) continue;
      const v = e.toGiViewport();
      const dir = e.viewDirection;
      if (acdbIsDefaultPaperSpaceViewport(v) || v.viewportOff || !(v.width > 0 && v.height > 0 && v.viewHeight > 0) || Math.hypot(dir.x, dir.y) > 1e-3 * Math.abs(dir.z)) continue;
      space.viewports.push(windowOf(v, modelOrigin, v.frozenLayers.map((n) => indexOf(typeof n === 'string' ? n : String(n)))));
    }
    if (space.viewports.length) {
      space.bounds ??= emptyBox();
      for (const { box: b } of space.viewports) { grow(space.bounds, b.minX, b.minY); grow(space.bounds, b.maxX, b.maxY); }
    }
    // 从没用过的默认「布局1」「布局2」不列出来
    if (space.bounds && (space.batches.length || space.texts.length || space.images.length || space.viewports.some((p) => spaces[0]!.bounds && p.matrix.every(Number.isFinite)))) spaces.push(space);
  }
  AcDbRenderingCache.instance.clear();

  return {
    layers: layers.map((l, i) => ({ name: l.name, color: hex(layerRgb[i]!), off: l.isOff, frozen: l.isFrozen })),
    spaces, orders: order, truncated, skipped, missing: externals(db),
  };
}

function windowOf(v: ReturnType<AcDbViewport['toGiViewport']>, model: [number, number], frozen: number[]): CadViewport {
  const { x, y } = v.centerPoint, k = v.height / v.viewHeight, view = v.viewBox;
  const mx = (view.min.x + view.max.x) / 2 - model[0], my = (view.min.y + view.max.y) / 2 - model[1];
  const cos = Math.cos(-v.viewTwistAngle || 0) * k, sin = Math.sin(-v.viewTwistAngle || 0) * k;
  return {
    box: { minX: x - v.width / 2, minY: y - v.height / 2, maxX: x + v.width / 2, maxY: y + v.height / 2 },
    matrix: [cos, sin, -sin, cos, x - (cos * mx - sin * my), y - (sin * mx + cos * my)], frozen,
  };
}

/** 取物体位置的中位数当原点，免得被远处的零星物体带偏，丢失精度 */
function middle(entities: Iterable<AcDbEntity>): [number, number] {
  const xs: number[] = [], ys: number[] = [];
  let i = 0;
  for (const e of entities) {
    if (i++ % 7 && xs.length > 50) continue;
    if (xs.length > 600) break;
    try {
      const { min, max } = e.geometricExtents, x = (min.x + max.x) / 2, y = (min.y + max.y) / 2;
      if (Number.isFinite(x + y)) { xs.push(x); ys.push(y); }
    } catch { /* 个别物体算不出范围，换下一个 */ }
  }
  const mid = (v: number[]) => Math.round(v.sort((a, b) => a - b)[v.length >> 1] ?? 0);
  return [mid(xs), mid(ys)];
}

/** 图面范围。零星几个物体飞得很远时忽略它们，否则打开后只看到一个小点 */
function overall(boxes: CadBox[]): CadBox | null {
  if (!boxes.length) return null;
  const join = (list: CadBox[]) => list.reduce((all, b) => { grow(all, b.minX, b.minY); grow(all, b.maxX, b.maxY); return all; }, emptyBox());
  const span = (b: CadBox) => Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const all = join(boxes);
  if (boxes.length < 50) return all;
  const cut = (values: number[]) => { values.sort((a, b) => a - b); return [values[Math.floor(values.length * 0.01)]!, values[Math.ceil(values.length * 0.99) - 1]!] as const; };
  const [x0, x1] = cut(boxes.map((b) => (b.minX + b.maxX) / 2)), [y0, y1] = cut(boxes.map((b) => (b.minY + b.maxY) / 2));
  const room = Math.max(x1 - x0, y1 - y0) || span(all);
  const core = join(boxes.filter((b) => span(b) <= room * 3 && b.minX > x0 - room && b.maxX < x1 + room && b.minY > y0 - room && b.maxY < y1 + room));
  return span(core) > 0 && span(all) > span(core) * 3 ? core : all;
}

function dashed(x: Float64Array, y: Float64Array, dash: number[] | null, segment: (ax: number, ay: number, bx: number, by: number) => void) {
  let total = 0;
  if (dash) for (let i = 1; i < x.length; i++) total += Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  const period = dash?.reduce((s, d) => s + Math.abs(d), 0) ?? 0;
  if (!dash || !(period > 0) || total <= period || (total / period) * dash.length > MAX_DASHES) {
    for (let i = 1; i < x.length; i++) segment(x[i - 1]!, y[i - 1]!, x[i]!, y[i]!);
    return;
  }
  // 点画成很短的一小段；整条线两端各留半个首段，与 AutoCAD 的排法相近
  const parts = dash.map((d) => (d === 0 ? period * 0.01 : d));
  let k = 0, left = Math.abs(parts[0]!) / 2;
  for (let i = 1; i < x.length; i++) {
    const ax = x[i - 1]!, ay = y[i - 1]!, dx = x[i]! - ax, dy = y[i]! - ay, len = Math.hypot(dx, dy);
    for (let at = 0; at < len;) {
      const step = Math.min(left, len - at);
      if (parts[k]! > 0) segment(ax + (dx * at) / len, ay + (dy * at) / len, ax + (dx * (at + step)) / len, ay + (dy * (at + step)) / len);
      at += step;
      left -= step;
      if (left <= period * 1e-9) { k = (k + 1) % parts.length; left = Math.abs(parts[k]!); }
      if (step <= 0) break;
    }
  }
}

const within = ({ points, inverted }: Clip, x: number, y: number) => {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!, b = points[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit !== inverted;
};
const inside = (clips: Clip[], x: number, y: number) => clips.every((c) => within(c, x, y));

/** 线段落在裁剪边界内的各段，用 0–1 的比例表示 */
function clipSegment(clips: Clip[], ax: number, ay: number, bx: number, by: number) {
  const cuts = [0, 1], dx = bx - ax, dy = by - ay;
  for (const { points } of clips) {
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const p = points[j]!, ex = points[i]!.x - p.x, ey = points[i]!.y - p.y, det = dx * ey - dy * ex;
      if (!det) continue;
      const t = ((p.x - ax) * ey - (p.y - ay) * ex) / det, u = ((p.x - ax) * dy - (p.y - ay) * dx) / det;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    }
  }
  cuts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 1; i < cuts.length; i++) {
    const s = cuts[i - 1]!, e = cuts[i]!, mid = (s + e) / 2;
    if (e > s && inside(clips, ax + dx * mid, ay + dy * mid)) out.push([s, e]);
  }
  return out;
}

/** 矩形等凸边界精确裁剪；凹边界和反向裁剪按重心取舍 */
function clipPolygon(poly: { x: number; y: number }[], clip: Clip) {
  if (!poly.length) return poly;
  const { points, inverted } = clip;
  const turn = points.map((p, i) => { const q = points[(i + 1) % points.length]!, r = points[(i + 2) % points.length]!; return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x); });
  const left = turn.every((t) => t >= 0), right = turn.every((t) => t <= 0);
  if (inverted || (!left && !right)) return within(clip, poly.reduce((s, p) => s + p.x, 0) / poly.length, poly.reduce((s, p) => s + p.y, 0) / poly.length) ? poly : [];
  for (let i = 0; i < points.length && poly.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    const side = (p: { x: number; y: number }) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) * (left ? 1 : -1);
    const next: typeof poly = [];
    poly.forEach((p, k) => {
      const q = poly[(k + 1) % poly.length]!, sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq); next.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
    });
    poly = next;
  }
  return poly;
}

/** 外部参照和光栅图片只存了路径，内容不在这个文件里 */
function externals(db: AcDbDatabase) {
  const names = new Set<string>();
  const base = (path: string) => path.split(/[\\/]/).at(-1)!;
  for (const b of db.tables.blockTable.newIterator()) {
    if (b.isXref && b.pathName) names.add(base(b.pathName));
    for (const e of b.newIterator()) if (e instanceof AcDbRasterImage && !e.image && e.imageFileName) names.add(base(e.imageFileName));
  }
  return [...names];
}
