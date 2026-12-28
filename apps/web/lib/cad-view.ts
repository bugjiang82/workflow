/// 图纸画面：线和色块用 WebGL 画，文字和图片画在上面一层普通画布上，放大后始终清晰
import { UNIT, forgetWidths, layoutText, type Layout } from './cad-text';
import type { CadBatch, CadBox, CadData, CadImage, CadPaint, CadText } from './cad-types';

export interface CadDisplay { hidden: ReadonlySet<number>; mono: boolean }
export type CadView = ReturnType<typeof createCadView>;
type Affine = CadText['matrix'];

const PAINTS: CadPaint[] = ['own', 'fore', 'back'];
/** 文字小于这么多像素时看不清，不画 */
const MIN_TEXT = 2.5;
/** 画一遍文字超过这么多毫秒，拖动时就先平移旧画面，停下来再重画 */
const SLOW = 12;

const VERTEX = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 c;
uniform vec4 linear; uniform vec2 offset, size; uniform vec3 fore, back; uniform int paint; uniform bool mono, fill; uniform float orders;
flat out vec3 v;
void main() {
  vec2 s = vec2(linear.x * p.x + linear.z * p.y, linear.y * p.x + linear.w * p.y) + offset;
  gl_Position = vec4(s.x / size.x * 2.0 - 1.0, 1.0 - s.y / size.y * 2.0, 1.0 - 2.0 * (p.z + 1.0) / (orders + 2.0), 1.0);
  vec3 ink = paint == 1 || (mono && !fill) ? fore : mono ? vec3(mix(0.45, 0.85, dot(c.rgb, vec3(0.299, 0.587, 0.114)))) : c.rgb;
  v = paint == 2 ? back : mix(back, ink, c.a);
}`;
const FRAGMENT = `#version 300 es
precision mediump float; flat in vec3 v; out vec4 o; void main() { o = vec4(v, 1.0); }`;

/** 先做 b 再做 a */
const chain = (a: Affine, b: Affine): Affine => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const rgb = (css: string) => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255);

export function createCadView(box: HTMLElement, data: CadData, theme: { dark: string; light: string; onDark: string; onLight: string }, onLost: () => void) {
  const sheet = document.createElement('canvas'), words = document.createElement('canvas');
  for (const c of [sheet, words]) { c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;transform-origin:0 0'; box.append(c); }
  const remove = () => { sheet.remove(); words.remove(); };
  const gl = sheet.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  const ctx = words.getContext('2d');
  if (!gl || !ctx) { remove(); throw new Error('不支持 WebGL2'); }

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { remove(); throw new Error(gl.getProgramInfoLog(program) ?? '着色器编译失败'); }
  gl.useProgram(program);
  const at = Object.fromEntries(['linear', 'offset', 'size', 'fore', 'back', 'paint', 'mono', 'fill', 'orders'].map((n) => [n, gl.getUniformLocation(program, n)]));
  gl.uniform1f(at.orders!, data.orders);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);

  interface Drawn { batch: CadBatch; vao: WebGLVertexArrayObject; count: number }
  const uploaded = new Map<number, Drawn[]>();
  /** 图纸打开到哪张才上传哪张 */
  const upload = (index: number) => {
    let list = uploaded.get(index);
    if (list) return list;
    list = data.spaces[index]!.batches.map((batch) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      for (const [slot, array, size] of [[0, batch.position, 3], [1, batch.color, 4]] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, array, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(slot);
        if (slot) gl.vertexAttribPointer(slot, size, gl.UNSIGNED_BYTE, true, 0, 0); else gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 0, 0);
      }
      return { batch, vao, count: batch.position.length / 3 };
    });
    uploaded.set(index, list);
    return list;
  };

  const layouts = new WeakMap<CadText, Layout>();
  let shown: CadDisplay = { hidden: new Set(), mono: false };
  let index = 0, cx = 0, cy = 0, scale = 1, width = 1, height = 1, ratio = 1;
  let frame = 0, settle = 0, cost = 0, moving = false, dead = false;
  /** 正在看全图。窗口变大时跟着铺满 */
  let whole = true;
  /** 文字层上次重画时的视图 */
  let printed: Affine | null = null;
  /** 每张图纸各自记住看到哪里 */
  const kept = new Map<number, [number, number, number, boolean]>();

  const view = (): Affine => [scale, 0, 0, -scale, width / 2 - cx * scale, height / 2 + cy * scale];
  const seen = (o: { layer: number; parents: number[] }, frozen: number[]) =>
    !shown.hidden.has(o.layer) && !frozen.includes(o.layer) && !o.parents.some((p) => (data.layers[p]!.frozen && shown.hidden.has(p)) || frozen.includes(p));
  /** 一张图纸由若干层画面组成：先是各窗口里的模型，再是图纸自身的内容 */
  const passes = () => {
    const v = view(), s = data.spaces[index]!;
    return [
      ...s.viewports.map((p) => {
        const [x0, y0, x1, y1] = [v[0] * p.box.minX + v[4], v[3] * p.box.maxY + v[5], v[0] * p.box.maxX + v[4], v[3] * p.box.minY + v[5]];
        return { index: 0, matrix: chain(v, p.matrix), frozen: p.frozen, clip: [Math.max(0, x0), Math.max(0, y0), Math.min(width, x1), Math.min(height, y1)] as const };
      }).filter((p) => p.clip[2] > p.clip[0] && p.clip[3] > p.clip[1]),
      { index, matrix: v, frozen: [] as number[], clip: [0, 0, width, height] as const },
    ];
  };

  const drawLines = () => {
    const back = rgb(shown.mono ? theme.light : theme.dark), fore = rgb(shown.mono ? theme.onLight : theme.onDark);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, sheet.width, sheet.height);
    gl.clearColor(back[0]!, back[1]!, back[2]!, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(at.size!, width, height);
    gl.uniform3fv(at.back!, back);
    gl.uniform3fv(at.fore!, fore);
    gl.uniform1i(at.mono!, shown.mono ? 1 : 0);
    gl.enable(gl.SCISSOR_TEST);
    for (const { index: i, matrix: m, frozen, clip } of passes()) {
      gl.scissor(Math.round(clip[0] * ratio), Math.round((height - clip[3]) * ratio), Math.round((clip[2] - clip[0]) * ratio), Math.round((clip[3] - clip[1]) * ratio));
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(at.linear!, m[0], m[1], m[2], m[3]);
      gl.uniform2f(at.offset!, m[4], m[5]);
      for (const { batch, vao, count } of upload(i)) {
        if (!seen(batch, frozen)) continue;
        gl.uniform1i(at.paint!, PAINTS.indexOf(batch.paint));
        gl.uniform1i(at.fill!, batch.kind === 'fill' ? 1 : 0);
        gl.bindVertexArray(vao);
        gl.drawArrays(batch.kind === 'fill' ? gl.TRIANGLES : gl.LINES, 0, count);
      }
    }
  };

  const drawImage = ({ bitmap, matrix }: CadImage, v: Affine) => {
    const [a, b, c, d, x, y] = chain(v, matrix);
    ctx.setTransform((ratio * a) / bitmap.width, (ratio * b) / bitmap.width, (-ratio * c) / bitmap.height, (-ratio * d) / bitmap.height, ratio * (x + c), ratio * (y + d));
    ctx.drawImage(bitmap, 0, 0);
  };
  const drawText = (t: CadText, v: Affine, fore: string) => {
    const [a, b, c, d, x, y] = chain(v, t.matrix);
    const size = Math.hypot(c, d);
    if (size < MIN_TEXT || (size > 4 * Math.max(width, height))) return;
    let layout = layouts.get(t);
    if (!layout) {
      layouts.set(t, (layout = layoutText(ctx, t)));
      lastFont = ''; // 排版时量字宽会换掉当前字体
    }
    const reach = (layout.reach / UNIT) * Math.max(size, Math.hypot(a, b));
    if (x < -reach || x > width + reach || y < -reach || y > height + reach) return;
    const k = ratio / UNIT, base = t.paint === 'own' && !shown.mono ? t.color : fore;
    for (const g of layout.glyphs) {
      if (lastFont !== g.font) ctx.font = lastFont = g.font;
      const color = shown.mono ? fore : g.color ?? base;
      if (lastColor !== color) ctx.fillStyle = lastColor = color;
      ctx.setTransform(a * k * g.stretch, b * k * g.stretch, -c * k, -d * k, ratio * x + k * (a * g.x + c * g.y), ratio * y + k * (b * g.x + d * g.y));
      ctx.fillText(g.text, 0, 0);
    }
  };
  let lastFont = '', lastColor = '';
  const drawWords = () => {
    const began = performance.now();
    const fore = shown.mono ? theme.onLight : theme.onDark;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, words.width, words.height);
    for (const { index: i, matrix, frozen, clip } of passes()) {
      ctx.save();
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.beginPath();
      ctx.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]);
      ctx.clip();
      lastFont = lastColor = '';
      const s = data.spaces[i]!;
      for (const image of s.images) if (seen(image, frozen)) drawImage(image, matrix);
      for (const text of s.texts) if (text.paint !== 'back' && seen(text, frozen)) drawText(text, matrix, fore);
      ctx.restore();
    }
    printed = view();
    words.style.transform = '';
    cost = performance.now() - began;
  };
  /** 用旧画面平移缩放顶一下 */
  const shiftWords = () => {
    if (!printed) return;
    const k = scale / printed[0], v = view();
    words.style.transform = `matrix(${k},0,0,${k},${v[4] - printed[4] * k},${v[5] - printed[5] * k})`;
  };
  const render = () => {
    frame = 0;
    if (dead) return;
    drawLines();
    if (moving && cost > SLOW) shiftWords(); else drawWords();
  };
  const redraw = () => { frame ||= requestAnimationFrame(render); };
  const move = () => {
    moving = true;
    clearTimeout(settle);
    settle = window.setTimeout(() => { moving = false; redraw(); }, 120);
    redraw();
  };

  const bounds = () => data.spaces[index]!.bounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const span = (b: CadBox) => Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
  const zoom = (factor: number, x = width / 2, y = height / 2) => {
    const next = Math.min(Math.max(scale * factor, (Math.min(width, height) / span(bounds())) * 0.05), 2e7 / span(bounds()));
    const px = cx + (x - width / 2) / scale, py = cy - (y - height / 2) / scale;
    scale = next;
    whole = false;
    cx = px - (x - width / 2) / scale;
    cy = py + (y - height / 2) / scale;
    move();
  };
  const fit = () => {
    const b = bounds();
    // 上下留出按钮的位置
    scale = Math.min(Math.max(width - 48, 50) / (b.maxX - b.minX || 1), Math.max(height - 120, 50) / (b.maxY - b.minY || 1));
    cx = (b.minX + b.maxX) / 2;
    cy = (b.minY + b.maxY) / 2;
    whole = true;
    move();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = box.getBoundingClientRect();
    const lines = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoom(Math.exp(-Math.max(-240, Math.min(240, lines)) * 0.0018), e.clientX - r.left, e.clientY - r.top);
  };
  let drag: { id: number; x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    if (drag || e.button > 2) return;
    e.preventDefault();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    box.setPointerCapture(e.pointerId);
    box.style.cursor = 'grabbing';
  };
  const onMove = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    cx -= (e.clientX - drag.x) / scale;
    cy += (e.clientY - drag.y) / scale;
    drag.x = e.clientX; drag.y = e.clientY;
    whole = false;
    move();
  };
  const onUp = (e: PointerEvent) => { if (drag?.id === e.pointerId) { drag = null; box.style.cursor = 'grab'; } };
  const noMenu = (e: Event) => e.preventDefault();
  box.style.cursor = 'grab';
  box.style.touchAction = 'none';
  box.addEventListener('wheel', onWheel, { passive: false });
  box.addEventListener('pointerdown', onDown);
  box.addEventListener('pointermove', onMove);
  box.addEventListener('pointerup', onUp);
  box.addEventListener('pointercancel', onUp);
  box.addEventListener('contextmenu', noMenu);
  const lost = (e: Event) => { e.preventDefault(); if (!dead) onLost(); };
  sheet.addEventListener('webglcontextlost', lost);

  let ready = false;
  const resize = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    // 放大或还原窗口时保持看到的范围
    if (ready) scale *= Math.min(w / width, h / height);
    width = w; height = h; ratio = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [sheet, words]) { c.width = Math.round(w * ratio); c.height = Math.round(h * ratio); }
    ready = true;
    if (whole) fit();
    printed = null;
    cancelAnimationFrame(frame);
    moving = false;
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(box);
  resize();
  // 备用的中文字体按需下载，到了再重排一次
  const onFonts = () => { forgetWidths(); for (const s of data.spaces) for (const t of s.texts) layouts.delete(t); redraw(); };
  document.fonts.addEventListener('loadingdone', onFonts);

  return {
    display(next: CadDisplay) { shown = next; redraw(); },
    space(next: number) {
      if (next === index) return;
      kept.set(index, [cx, cy, scale, whole]);
      index = next;
      const last = kept.get(next);
      if (last && !last[3]) { [cx, cy, scale, whole] = last; redraw(); } else fit();
    },
    zoom, fit,
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', onFonts);
      for (const [type, fn] of [['wheel', onWheel], ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['contextmenu', noMenu]] as const) box.removeEventListener(type, fn as EventListener);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      remove();
    },
  };
}
