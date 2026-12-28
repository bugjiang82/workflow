/** 图纸解析结果：后台线程算好，主线程只负责画 */

/** 颜色方式：own 用顶点颜色；fore 是随背景变黑或变白的 7 号色；back 与背景同色（遮罩） */
export type CadPaint = 'own' | 'fore' | 'back';

export interface CadBatch {
  kind: 'line' | 'fill';
  paint: CadPaint;
  /** 所在图层（data.layers 的序号） */
  layer: number;
  /** 外层图块所在的图层，任一被冻结时一起隐藏 */
  parents: number[];
  /** 每个顶点 x、y（相对 space.origin）和绘制次序 */
  position: Float32Array;
  /** 每个顶点 r、g、b、不透明度 */
  color: Uint8Array;
}

/** 一段字体、字高都相同的文字；size、dx、dy、advance 以字高为 1 */
export interface CadRun {
  text: string;
  size: number;
  /** 段内宽度系数 */
  widen: number;
  color?: string;
  /** 分数、公差：上下两排 */
  below?: string;
}

export interface CadText {
  layer: number;
  parents: number[];
  paint: CadPaint;
  color: string;
  /** 文字坐标系到图纸坐标系：[a, b, c, d, x, y]，x、y 相对 space.origin，已含字高 */
  matrix: [number, number, number, number, number, number];
  /** 按行排列 */
  lines: CadRun[][];
  /** 折行宽度，以字高为 1；0 表示不折行 */
  wrap: number;
  /** 水平 0 左 1 中 2 右；垂直 0 上 1 中 2 下 3 基线 */
  alignX: 0 | 1 | 2;
  alignY: 0 | 1 | 2 | 3;
  lineSpacing: number;
  font: string;
}

export interface CadImage {
  layer: number;
  parents: number[];
  bitmap: ImageBitmap;
  /** 图片单位方格到图纸坐标系 */
  matrix: [number, number, number, number, number, number];
}

export interface CadBox { minX: number; minY: number; maxX: number; maxY: number }

/** 图纸布局上的一个窗口，透过它看模型空间 */
export interface CadViewport {
  /** 在图纸上的范围，相对布局的 origin */
  box: CadBox;
  /** 模型坐标（相对模型 origin）到图纸坐标（相对布局 origin） */
  matrix: [number, number, number, number, number, number];
  frozen: number[];
}

export interface CadSpace {
  name: string;
  origin: [number, number];
  bounds: CadBox | null;
  batches: CadBatch[];
  texts: CadText[];
  images: CadImage[];
  viewports: CadViewport[];
}

export interface CadLayer { name: string; color: string; off: boolean; frozen: boolean }

export interface CadData {
  layers: CadLayer[];
  /** 第一个是模型空间，其余是图纸布局 */
  spaces: CadSpace[];
  /** 绘制次序的上限，用来换算深度 */
  orders: number;
  /** 内容太多，只画了一部分 */
  truncated: boolean;
  /** 没能画出来的物体数 */
  skipped: number;
  /** 引用的外部图纸或图片，文件里没有它们的内容 */
  missing: string[];
}

export type CadMessage =
  | { type: 'progress'; ratio: number }
  | { type: 'parsing' }
  | { type: 'done'; data: CadData }
  | { type: 'error'; message: string };
