/// 在后台线程里下载并解析 SKP，整理成可以直接绘制的数据。模型不离开浏览器，服务器也不参与解析
import { buildInstancedScene, type InstancedNode, type InstancedScene, type Page } from 'openskp';
import { BufferAttribute, BufferGeometry, EdgesGeometry, Matrix3, Matrix4, Vector3 } from 'three';

export interface SkpMaterial { color: [number, number, number]; opacity: number; texture: number | null; tinted: boolean; doubleSided: boolean }
/** instances 为空表示坐标已经摆放到位；否则是同一构件的多处摆放 */
export interface SkpMesh { tags: string[]; material: number; position: Float32Array; normal: Float32Array; uv: Float32Array | null; index: Uint32Array; instances: Float32Array | null }
export interface SkpData {
  meshes: SkpMesh[];
  edges: { tags: string[]; position: Float32Array }[];
  materials: SkpMaterial[];
  textures: { data: Uint8Array; mimeType: string }[];
  scenes: Pick<Page, 'name' | 'eye' | 'target' | 'up' | 'fov' | 'parallel' | 'orthoHeight' | 'hiddenLayers'>[];
  tags: string[];
  hiddenTags: string[];
  /** 画面整体平移量（米，Y 轴向上），让远离原点的模型也保持精度 */
  center: [number, number, number];
  radius: number;
  incomplete: boolean;
}
export type SkpMessage = { type: 'progress'; ratio: number } | { type: 'parsing' } | { type: 'done'; data: SkpData } | { type: 'error'; message: string };

const post = (m: SkpMessage, transfer: Transferable[] = []) => (self as unknown as { postMessage(m: SkpMessage, t: Transferable[]): void }).postMessage(m, transfer);
const UNTAGGED = 'Layer0';
/** 相邻两面夹角超过这个度数才画边线，圆柱等曲面不会画满竖线 */
const EDGE_ANGLE = 22;
/** 边线总数上限，超出后重复摆放的复杂构件（树、家具）不再画边线 */
const MAX_EDGES = 3_000_000;

self.onmessage = async (e: MessageEvent<{ url: string }>) => {
  let bytes: Uint8Array;
  try {
    bytes = await download(e.data.url);
  } catch (err) {
    return post({ type: 'error', message: err instanceof Refused ? err.message : '模型下载中断，请检查网络后重试' });
  }
  post({ type: 'parsing' });
  try {
    const scene = buildInstancedScene(bytes, { originalTextures: true, respectEdgeVisibility: true });
    if (!scene.bounds) return post({ type: 'error', message: '这个模型是空的，没有可以显示的内容' });
    const { data, transfer } = arrange(scene, scene.bounds);
    post({ type: 'done', data }, transfer);
  } catch (err) {
    console.error('SKP 解析失败', err);
    post({ type: 'error', message: err instanceof RangeError ? '模型太复杂，浏览器内存不够。请下载后用 SketchUp 打开' : '没能读出这个模型。请下载后用 SketchUp 打开' });
  }
};

class Refused extends Error {}

async function download(url: string) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Refused((await res.json().catch(() => null))?.message ?? `模型下载失败（${res.status}）`);
  const total = Number(res.headers.get('Content-Length'));
  const chunks: Uint8Array[] = [];
  const reader = res.body.getReader();
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    chunks.push(r.value);
    size += r.value.length;
    if (total) post({ type: 'progress', ratio: size / total });
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return bytes;
}

function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

type Resource = InstancedScene['meshResources'][number];
type Primitive = Resource['primitives'][number];

function arrange(scene: InstancedScene, bounds: NonNullable<InstancedScene['bounds']>) {
  const center = [...bounds.center] as [number, number, number];
  const resources = new Map(scene.meshResources.map((r) => [r.id, r]));
  const curves = new Map((scene.curveResources ?? []).map((r) => [r.id, r]));

  // 图层在 SketchUp 里逐级生效：父组件的图层隐藏后，里面的内容也不显示。所以按「经过的全部图层」分组
  interface Group { tags: string[]; meshes: Map<string, Matrix4[]>; curves: [string, Matrix4][] }
  const groups = new Map<string, Group>();
  const walk = (node: InstancedNode, parent: Matrix4, inherited: string[]) => {
    if (node.hidden) return;
    const matrix = new Matrix4().fromArray(node.matrix).premultiply(parent);
    const own = node.ownLayer ?? node.layer;
    const tags = own && own !== UNTAGGED && !inherited.includes(own) ? [...inherited, own] : inherited;
    if (node.meshResourceId || node.curveResourceId) {
      const key = [...tags].sort().join('\u0001');
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { tags, meshes: new Map(), curves: [] }));
      if (node.meshResourceId) append(group.meshes, node.meshResourceId, matrix);
      if (node.curveResourceId) group.curves.push([node.curveResourceId, matrix]);
    }
    for (const c of node.children) walk(c, matrix, tags);
  };
  walk(scene.sceneHierarchy, new Matrix4().makeTranslation(-center[0], -center[1], -center[2]), []);

  const materials = scene.gltfMaterials.map(readMaterial);
  const meshes: SkpMesh[] = [];
  const edges: SkpData['edges'] = [];
  const transfer: Transferable[] = [];
  const outline = outliner();
  let edgeCount = 0;

  for (const { tags, meshes: placed, curves: loose } of groups.values()) {
    const merged = new Map<number, [Primitive, Matrix4][]>();
    const lines: [Float32Array, Matrix4][] = [];
    for (const [id, matrices] of placed) {
      const resource = resources.get(id);
      if (!resource) continue;
      const triangles = resource.primitives.reduce((n, p) => n + p.indices.length / 3, 0);
      const repeat = matrices.length >= 8 && triangles * matrices.length > 200_000;
      for (const p of resource.primitives) {
        if (!repeat) for (const m of matrices) append(merged, p.materialIndex, [p, m]);
        else for (const mirrored of [false, true]) {
          const list = matrices.filter((m) => m.determinant() < 0 === mirrored);
          if (list.length) meshes.push({ tags, material: p.materialIndex, position: p.positions, normal: p.normals, uv: materials[p.materialIndex]?.texture == null ? null : p.uvs, index: mirrored ? flip(p.indices) : p.indices, instances: new Float32Array(list.flatMap((m) => m.elements)) });
        }
      }
      const line = triangles > 300_000 ? null : outline(resource);
      if (line?.length && edgeCount + (line.length / 6) * matrices.length <= MAX_EDGES) {
        edgeCount += (line.length / 6) * matrices.length;
        for (const m of matrices) lines.push([line, m]);
      }
    }
    for (const [id, m] of loose) {
      const points = (curves.get(id)?.curves ?? []).flatMap(({ pointsM, closed }) =>
        pointsM.flatMap((p, i) => { const next = pointsM[i + 1] ?? (closed ? pointsM[0] : null); return next ? [...p, ...next] : []; }));
      if (points.length) lines.push([new Float32Array(points), m]);
    }
    for (const [material, items] of merged) {
      const mesh = merge(items, materials[material]?.texture != null);
      meshes.push({ tags, material, instances: null, ...mesh });
      transfer.push(mesh.position.buffer, mesh.normal.buffer, mesh.index.buffer, ...(mesh.uv ? [mesh.uv.buffer] : []));
    }
    if (lines.length) {
      const position = new Float32Array(lines.reduce((n, [l]) => n + l.length, 0));
      let at = 0;
      for (const [l, m] of lines) { place(l, m, position, at); at += l.length; }
      edges.push({ tags, position });
      transfer.push(position.buffer);
    }
  }

  const data: SkpData = {
    meshes, edges, materials, center,
    textures: scene.textures.map(({ data, mimeType }) => ({ data, mimeType })),
    scenes: (scene.pages ?? []).filter((p) => p.eye && p.target).map(({ name, eye, target, up, fov, parallel, orthoHeight, hiddenLayers }) => ({ name, eye, target, up, fov, parallel, orthoHeight, hiddenLayers })),
    tags: [...new Set([...groups.values()].flatMap((g) => g.tags))].sort((a, b) => a.localeCompare(b, 'zh', { numeric: true })),
    hiddenTags: Object.keys(scene.layerHidden).filter((k) => scene.layerHidden[k]),
    radius: Math.max(new Vector3(...bounds.size).length() / 2, 0.01),
    incomplete: !!scene.unreadRootEntities,
  };
  return { data, transfer };
}

function readMaterial(raw: unknown): SkpMaterial {
  const m = raw as { doubleSided?: boolean; extras?: { sketchup?: { colorized?: boolean } }; pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: { index: number } } };
  const [r = 1, g = 1, b = 1, a = 1] = m.pbrMetallicRoughness?.baseColorFactor ?? [];
  return { color: [r, g, b], opacity: a, texture: m.pbrMetallicRoughness?.baseColorTexture?.index ?? null, tinted: !!m.extras?.sketchup?.colorized, doubleSided: !!m.doubleSided };
}

const v = new Vector3();
function place(from: Float32Array, m: Matrix4, to: Float32Array, at: number) {
  for (let i = 0; i < from.length; i += 3) v.fromArray(from, i).applyMatrix4(m).toArray(to, at + i);
}
/** 镜像摆放会让三角面朝向反过来，交换两个顶点还原 */
function flip(index: Uint32Array) {
  const out = new Uint32Array(index);
  for (let i = 0; i < out.length; i += 3) { out[i + 1] = index[i + 2]!; out[i + 2] = index[i + 1]!; }
  return out;
}

/** 把同图层、同材质的面合成一块，两万个构件也只需要画几百次 */
function merge(items: [Primitive, Matrix4][], textured: boolean) {
  const vertices = items.reduce((n, [p]) => n + p.positions.length, 0);
  const position = new Float32Array(vertices), normal = new Float32Array(vertices);
  const uv = textured ? new Float32Array((vertices / 3) * 2) : null;
  const index = new Uint32Array(items.reduce((n, [p]) => n + p.indices.length, 0));
  const n = new Matrix3();
  let at = 0, i = 0;
  for (const [p, m] of items) {
    place(p.positions, m, position, at);
    n.getNormalMatrix(m);
    for (let k = 0; k < p.normals.length; k += 3) v.fromArray(p.normals, k).applyMatrix3(n).normalize().toArray(normal, at + k);
    uv?.set(p.uvs, (at / 3) * 2);
    for (const x of m.determinant() < 0 ? flip(p.indices) : p.indices) index[i++] = x + at / 3;
    at += p.positions.length;
  }
  return { position, normal, uv, index };
}

/** 每个构件的边线只算一次。背面是正面的重复，算边线时去掉 */
function outliner() {
  const cache = new Map<string, Float32Array>();
  return (r: Resource) => {
    const hit = cache.get(r.id);
    if (hit) return hit;
    const position = new Float32Array(r.primitives.reduce((n, p) => n + p.positions.length, 0));
    const index: number[] = [];
    let at = 0;
    for (const p of r.primitives) {
      position.set(p.positions, at);
      const back = new Set(p.backTriangles);
      for (let t = 0; t * 3 < p.indices.length; t++)
        if (!back.has(t)) for (let k = 0; k < 3; k++) index.push(p.indices[t * 3 + k]! + at / 3);
      at += p.positions.length;
    }
    const g = new BufferGeometry().setAttribute('position', new BufferAttribute(position, 3));
    g.setIndex(index);
    const lines = new EdgesGeometry(g, EDGE_ANGLE).attributes.position!.array as Float32Array;
    cache.set(r.id, lines);
    return lines;
  };
}
