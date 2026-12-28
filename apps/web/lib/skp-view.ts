import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SkpData, SkpMaterial } from './skp-worker';

export const VIEWS = {
  iso: { label: '轴测', dir: [-1, 0.8, 1], up: [0, 1, 0] },
  top: { label: '顶', dir: [0, 1, 0], up: [0, 0, -1] },
  front: { label: '前', dir: [0, 0, 1], up: [0, 1, 0] },
  back: { label: '后', dir: [0, 0, -1], up: [0, 1, 0] },
  left: { label: '左', dir: [-1, 0, 0], up: [0, 1, 0] },
  right: { label: '右', dir: [1, 0, 0], up: [0, 1, 0] },
} as const;
export type ViewName = keyof typeof VIEWS;
export interface Display { hidden: ReadonlySet<string>; white: boolean; edges: boolean }

const INCH = 0.0254;
const DRAWABLE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);
/** 浏览器画不了的贴图（如 TIFF、TGA）改用材质的平均色 */
export const missingTextures = (d: SkpData) => d.textures.filter((t) => !DRAWABLE.has(t.mimeType)).length;

/** 把整理好的模型画到 box 里。只在画面有变化时重绘，静止时不占用显卡 */
export function createView(box: HTMLElement, data: SkpData, onMove: () => void) {
  const gl = new T.WebGLRenderer({ antialias: true });
  gl.setPixelRatio(Math.min(devicePixelRatio, 2));
  gl.domElement.className = 'block cursor-grab touch-none active:cursor-grabbing';
  box.append(gl.domElement);

  const scene = new T.Scene();
  const token = (name: string) => new T.Color(getComputedStyle(document.documentElement).getPropertyValue(name).trim());
  scene.background = token('--color-sunken');
  // 光源跟随视角，转到哪一面都看得清
  const rig = new T.Group(), sun = new T.DirectionalLight(0xffffff, 1.25);
  sun.position.set(-0.5, 0.9, 1);
  rig.add(sun, sun.target);
  scene.add(new T.AmbientLight(0xffffff, 2.05), rig);

  const far = data.radius * 50;
  const persp = new T.PerspectiveCamera(35, 1, Math.max(data.radius / 5000, 0.01), far);
  const ortho = new T.OrthographicCamera(-1, 1, 1, -1, -far, far);
  let camera: T.PerspectiveCamera | T.OrthographicCamera = ortho;
  let orthoHeight = data.radius * 2;
  let controls: OrbitControls | undefined;
  let frame = 0;
  const draw = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      rig.position.copy(camera.position);
      rig.quaternion.copy(camera.quaternion);
      gl.render(scene, camera);
    });
  };

  const urls: string[] = [];
  const textures = data.textures.map(({ data: bytes, mimeType }) => {
    if (!DRAWABLE.has(mimeType)) return null;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
    urls.push(url);
    const t = new T.TextureLoader().load(url, draw);
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  });
  // 面稍微后退一点，边线才不会和面互相穿插
  const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
  const paint = (m: SkpMaterial) => {
    const map = m.texture === null ? null : textures[m.texture] ?? null;
    return new T.MeshLambertMaterial({
      ...offset, map,
      // 有贴图时材质色只是贴图的平均色，不能再叠加，除非在 SketchUp 里另外调过色
      color: map && !m.tinted ? 0xffffff : new T.Color().setRGB(...m.color, T.SRGBColorSpace),
      side: m.doubleSided ? T.DoubleSide : T.FrontSide,
      opacity: m.opacity, transparent: m.opacity < 1, depthWrite: m.opacity === 1,
      alphaTest: map && m.opacity === 1 ? 0.5 : 0, // 树叶、栏杆等镂空贴图
    });
  };
  const materials = data.materials.map(paint);
  const plain = new T.MeshLambertMaterial({ ...offset, color: '#f1f1f1', side: T.DoubleSide });
  const ink = new T.LineBasicMaterial({ color: '#3a3f45' });

  const attribute = (a: Float32Array, size: number) => new T.BufferAttribute(a, size);
  const meshes = data.meshes.map((m) => {
    const g = new T.BufferGeometry().setAttribute('position', attribute(m.position, 3)).setAttribute('normal', attribute(m.normal, 3));
    if (m.uv) g.setAttribute('uv', attribute(m.uv, 2));
    g.setIndex(new T.BufferAttribute(m.index, 1));
    let object: T.Mesh = new T.Mesh(g, materials[m.material]);
    if (m.instances) {
      const many = new T.InstancedMesh(g, materials[m.material], m.instances.length / 16);
      many.instanceMatrix = new T.InstancedBufferAttribute(m.instances, 16);
      object = many;
    }
    scene.add(object);
    return { object, tags: m.tags, material: materials[m.material] ?? plain };
  });
  const edges = data.edges.map((e) => {
    const object = new T.LineSegments(new T.BufferGeometry().setAttribute('position', attribute(e.position, 3)), ink);
    scene.add(object);
    return { object, tags: e.tags };
  });

  const resize = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    gl.setSize(w, h);
    persp.aspect = w / h;
    persp.updateProjectionMatrix();
    ortho.top = orthoHeight / 2;
    ortho.bottom = -ortho.top;
    ortho.right = (ortho.top * w) / h;
    ortho.left = -ortho.right;
    ortho.updateProjectionMatrix();
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(box);

  const look = (eye: T.Vector3, target: T.Vector3, up: T.Vector3, lens: { height: number } | { fov: number }) => {
    if ('height' in lens) {
      camera = ortho;
      orthoHeight = lens.height;
      ortho.zoom = 1;
    } else {
      camera = persp;
      persp.fov = lens.fov;
    }
    controls?.dispose();
    camera.position.copy(eye);
    // 旋转以竖直方向为轴；正对顶面时没有竖直方向可用，改用给定的朝向
    const vertical = new T.Vector3(0, 1, 0);
    camera.up.copy(Math.abs(target.clone().sub(eye).normalize().dot(vertical)) > 0.999 ? up : vertical);
    camera.lookAt(target);
    controls = new OrbitControls(camera, gl.domElement);
    controls.target.copy(target);
    controls.zoomToCursor = true;
    controls.addEventListener('change', draw);
    controls.addEventListener('start', onMove);
    controls.update();
    resize();
  };
  // SketchUp 用英寸、Z 轴向上；画面用米、Y 轴向上
  const point = ([x, y, z]: number[]) => new T.Vector3(x! * INCH - data.center[0], z! * INCH - data.center[1], -y! * INCH - data.center[2]);

  return {
    display({ hidden, white, edges: lines }: Display) {
      const visible = (tags: string[]) => !tags.some((t) => hidden.has(t));
      for (const m of meshes) {
        m.object.visible = visible(m.tags);
        m.object.material = white ? plain : m.material;
      }
      for (const e of edges) e.object.visible = lines && visible(e.tags);
      draw();
    },
    scene(i: number) {
      const s = data.scenes[i];
      if (!s?.eye || !s.target) return;
      const [x, y, z] = s.up ?? [0, 0, 1];
      look(point(s.eye), point(s.target), new T.Vector3(x, z, -y), s.parallel ? { height: s.orthoHeight * INCH } : { fov: s.fov });
    },
    /** 从标准方向看当前显示的全部内容 */
    view(name: ViewName) {
      const all = new T.Box3();
      for (const m of [...meshes, ...edges]) if (m.object.visible) all.expandByObject(m.object);
      const center = all.isEmpty() ? new T.Vector3() : all.getCenter(new T.Vector3());
      const radius = all.isEmpty() ? data.radius : all.getSize(new T.Vector3()).length() / 2;
      const dir = new T.Vector3(...VIEWS[name].dir).normalize();
      look(center.clone().addScaledVector(dir, radius * 2), center, new T.Vector3(...VIEWS[name].up), { height: (radius * 2) / Math.min(1, box.clientWidth / box.clientHeight || 1) });
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls?.dispose();
      for (const { object } of [...meshes, ...edges]) object.geometry.dispose();
      for (const m of [...materials, plain, ink]) m.dispose();
      for (const t of textures) t?.dispose();
      urls.forEach((u) => URL.revokeObjectURL(u));
      gl.dispose();
      gl.forceContextLoss();
      gl.domElement.remove();
    },
  };
}
export type SkpView = ReturnType<typeof createView>;
