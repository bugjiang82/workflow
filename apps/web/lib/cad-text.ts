/// 图纸文字的排版。CAD 的 SHX 字体不随图纸保存，这里用系统字体代替，再按 SHX 的字宽压缩，让文字占的位置与原图一致
import type { CadRun, CadText } from './cad-types';

/** 排版单位：字高 = 100 */
export const UNIT = 100;
export interface Glyphs { text: string; font: string; x: number; y: number; stretch: number; color?: string }
export interface Layout { glyphs: Glyphs[]; reach: number }

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const PIECES = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+|[^\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+/g;
const SANS = '"Microsoft YaHei","PingFang SC","Noto Sans SC Variable",sans-serif';
const FACES: [RegExp, string][] = [
  [/仿宋|fangsong/, `"FangSong","STFangsong",${SANS}`], [/宋|simsun|song/, `"SimSun","Songti SC",${SANS}`], [/黑|simhei/, `"SimHei","Heiti SC",${SANS}`],
  [/楷|kai/, `"KaiTi","Kaiti SC",${SANS}`], [/arial/, `Arial,${SANS}`], [/times/, `"Times New Roman","SimSun",serif`], [/雅黑|yahei|\.tt[fc]|\.otf|[\u4e00-\u9fa5]/, SANS],
];
/** simplex 从空格到 ~ 的字宽，21 为一个字高。与真实图纸里 AutoCAD 排好的文字间距核对过（FM、FGM 都正好） */
const ADVANCE = [16, 10, 16, 21, 20, 24, 26, 10, 14, 14, 16, 26, 10, 26, 10, 22, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 10, 10, 24, 26, 24, 18, 27,
  18, 21, 21, 21, 19, 18, 21, 22, 8, 16, 21, 17, 24, 22, 22, 21, 22, 21, 20, 16, 22, 18, 24, 20, 18, 20, 14, 14, 14, 16, 16, 10,
  19, 19, 18, 19, 18, 12, 19, 19, 8, 10, 17, 8, 30, 19, 19, 19, 19, 13, 17, 12, 19, 16, 22, 17, 16, 17, 14, 8, 14, 24];
/** 国标字体的西文更窄 */
const shxWidth = (shx: string, text: string) => [...text].reduce((w, c) => w + (ADVANCE[c.charCodeAt(0) - 32] ?? 20), 0) / 21 * (/gbenor|gbeitc/.test(shx) ? 0.735 : 1);
/** 国标长仿宋（gbcbig）的汉字比较瘦 */
const SLIM_CJK = 0.728;
/** TrueType 的字高按大写字母算，汉字的方框是它的 1.43 倍 */
const TTF_EM = 1.43;

const widths = new Map<string, number>();
/** 字体换了以后重新量 */
export const forgetWidths = () => widths.clear();
function measure(ctx: CanvasRenderingContext2D, font: string, text: string) {
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 20_000) widths.clear();
    ctx.font = font;
    widths.set(key, (w = ctx.measureText(text).width));
  }
  return w;
}

/** 选字体、字号和横向缩放 */
function style(ctx: CanvasRenderingContext2D, face: string, text: string, size: number) {
  const [main = '', big = ''] = face.split('|');
  const family = big ? undefined : FACES.find(([p]) => p.test(main))?.[1];
  if (family) return { font: `${Math.round(TTF_EM * UNIT * size)}px ${family}`, stretch: 1, lift: 0 };
  if (CJK.test(text)) return { font: `${Math.round(UNIT * size * 1.05)}px ${SANS}`, stretch: (/gbcbig/.test(big) ? SLIM_CJK : 1) / 1.05, lift: 0.07 * UNIT * size };
  const font = `${Math.round((UNIT * size) / 0.72)}px ${SANS}`;
  return { font, stretch: (shxWidth(main, text) * UNIT * size) / (measure(ctx, font, text) || 1), lift: 0 };
}

export function layoutText(ctx: CanvasRenderingContext2D, t: CadText): Layout {
  type Piece = Omit<Glyphs, 'x'> & { x: number; width: number };
  const rows: { pieces: Piece[]; width: number; size: number }[] = [];
  const limit = t.wrap * UNIT * 1.001;
  for (const line of t.lines) {
    let row = { pieces: [] as Piece[], width: 0, size: 0 };
    rows.push(row);
    const put = (run: CadRun, text: string, size: number, y = 0, advance = true) => {
      let x = row.width, total = 0;
      for (const part of text.match(PIECES) ?? []) {
        const s = style(ctx, t.font, part, size);
        const stretch = s.stretch * run.widen, width = measure(ctx, s.font, part) * stretch;
        row.pieces.push({ text: part, font: s.font, x, y: y + s.lift, stretch, color: run.color, width });
        x += width; total += width;
      }
      if (advance) row.width += total;
      row.size = Math.max(row.size, run.size);
      return total;
    };
    const widthOf = (run: CadRun, text: string) => (text.match(PIECES) ?? []).reduce((w, part) => { const s = style(ctx, t.font, part, run.size); return w + measure(ctx, s.font, part) * s.stretch * run.widen; }, 0);
    for (const run of line) {
      if (run.below !== undefined) {
        const small = run.size * 0.6;
        const top = put(run, run.text, small, 0.55 * UNIT * run.size, false), bottom = put(run, run.below, small, -0.2 * UNIT * run.size, false);
        row.width += Math.max(top, bottom);
      } else if (!limit || row.width + widthOf(run, run.text) <= limit) put(run, run.text, run.size);
      else {
        // 折行：汉字之间随处可断，西文按单词断
        let buffer = '';
        for (const word of run.text.match(/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]|\s+|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+/g) ?? []) {
          if (row.width + widthOf(run, buffer + word) > limit && (row.width || buffer)) {
            if (buffer) put(run, buffer, run.size);
            rows.push((row = { pieces: [], width: 0, size: run.size }));
            buffer = word.trim();
          } else buffer += word;
        }
        if (buffer) put(run, buffer, run.size);
      }
    }
  }
  const step = (size: number) => (5 / 3) * UNIT * (size || 1) * t.lineSpacing;
  const first = (rows[0]?.size || 1) * UNIT;
  const drop = rows.slice(1).reduce((s, r) => s + step(r.size), 0);
  let y = t.alignY === 0 ? -first : t.alignY === 1 ? (first + drop) / 2 - first : t.alignY === 2 ? drop + 0.2 * UNIT : 0;
  const glyphs: Glyphs[] = [];
  let reach = first + drop;
  rows.forEach((r, i) => {
    if (i) y -= step(r.size);
    const shift = t.alignX === 1 ? -r.width / 2 : t.alignX === 2 ? -r.width : 0;
    for (const { width, ...p } of r.pieces) if (width && p.text.trim()) glyphs.push({ ...p, x: p.x + shift, y: p.y + y });
    reach = Math.max(reach, r.width);
  });
  return { glyphs, reach };
}
