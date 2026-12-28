/** 后台线程里带进度地下载文件。Refused 里的说明可以直接给用户看 */
export class Refused extends Error {}

export async function download(url: string, onProgress: (ratio: number) => void) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Refused((await res.json().catch(() => null))?.message ?? `下载失败（${res.status}）`);
  const total = Number(res.headers.get('Content-Length'));
  const chunks: Uint8Array[] = [];
  const reader = res.body.getReader();
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    chunks.push(r.value);
    size += r.value.length;
    if (total) onProgress(size / total);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return bytes;
}
