/// 在后台线程里下载并解析 DWG、DXF。图纸不离开浏览器，服务器也不参与解析
import { ACDB_DRAW_CIRCLE_SIDES_STANDARD, AcDbDatabase, AcDbDatabaseConverterManager, AcDbFileType, acdbHostApplicationServices, acdbOleBlobNeedsMetafileRasterization, acdbRasterizeOleMetafile } from '@mlightcad/data-model';
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter';
import { record, type PendingImage } from './cad-record';
import type { CadData, CadImage, CadMessage } from './cad-types';
import { Refused, download } from './worker-download';

const post = (m: CadMessage, transfer: Transferable[] = []) => (self as unknown as { postMessage(m: CadMessage, t: Transferable[]): void }).postMessage(m, transfer);
/** 解析一份图纸最多等这么久，再久多半是文件有问题 */
const TIMEOUT = 10 * 60_000;

self.onmessage = async (e: MessageEvent<{ url: string; parser: string }>) => {
  let bytes: Uint8Array;
  try {
    bytes = await download(e.data.url, (ratio) => post({ type: 'progress', ratio }));
  } catch (err) {
    return post({ type: 'error', message: err instanceof Refused ? err.message : '图纸下载中断，请检查网络后重试' });
  }
  post({ type: 'parsing' });
  // 以文件内容为准，改错扩展名的也能打开
  const isDwg = new TextDecoder('latin1').decode(bytes.subarray(0, 4)) === 'AC10';
  try {
    if (isDwg) AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, new AcDbLibreDwgConverter({ parserWorkerUrl: e.data.parser, timeout: TIMEOUT }));
    const db = new AcDbDatabase();
    // 组件自己的初始化在打包时会被当成无用代码去掉，这里明确设一次
    acdbHostApplicationServices().workingDatabase = db;
    await db.read(bytes.buffer as ArrayBuffer, { timeout: TIMEOUT, circleSides: ACDB_DRAW_CIRCLE_SIDES_STANDARD } as Parameters<AcDbDatabase['read']>[1], isDwg ? AcDbFileType.DWG : AcDbFileType.DXF);
    const { spaces, ...rest } = record(db);
    const data: CadData = { ...rest, spaces: await Promise.all(spaces.map(async (s) => ({ ...s, images: await decode(s.images) }))) };
    if (!data.spaces.some((s) => s.bounds)) return post({ type: 'error', message: '没有读到可以显示的内容。图纸可能是空的，或者文件不完整，请下载后用 CAD 打开看看' });
    post({ type: 'done', data }, data.spaces.flatMap((s) => [...s.batches.flatMap((b) => [b.position.buffer, b.color.buffer]), ...s.images.map((i) => i.bitmap)]));
  } catch (err) {
    console.error('图纸解析失败', err);
    post({ type: 'error', message: err instanceof RangeError ? '图纸太复杂，浏览器内存不够。请下载后用 CAD 打开' : '没能读出这张图纸，文件可能已损坏或版本太新。请下载后用 CAD 打开' });
  }
};

/** 嵌入的图片解码成位图；Excel、Word 表格存的是 Windows 图元，要先转一次。解不开的跳过 */
async function decode(images: PendingImage[]) {
  const done: CadImage[] = [];
  for (const { blob, ...image } of images) {
    try {
      const picture = acdbOleBlobNeedsMetafileRasterization(blob) ? await acdbRasterizeOleMetafile(blob, { maxWidth: 2048, maxHeight: 2048 }) : blob;
      if (picture) done.push({ ...image, bitmap: await createImageBitmap(picture) });
    } catch (err) { console.warn('嵌入图片没能解码', err); }
  }
  return done;
}
