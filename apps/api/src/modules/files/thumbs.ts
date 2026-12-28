import { rename, rm, stat } from 'node:fs/promises';
import sharp from 'sharp';
import type { ThumbWidth } from '@archflow/shared-types';
import type { Artifact } from '../../generated/prisma/client.ts';
import { newId } from '../../lib/id.ts';
import { ensureParent, resolveStorage, thumbPath } from '../../lib/storage.ts';

sharp.cache(false);
sharp.concurrency(1);
const inFlight = new Map<string, Promise<string | null>>();

async function generate(a: Artifact, width: ThumbWidth, relative: string): Promise<string | null> {
  const target = await ensureParent(relative);
  const temp = `${target}.${newId()}`;
  try {
    await sharp(resolveStorage(a.storagePath), { limitInputPixels: 200_000_000 })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: width > 1000 ? 84 : 78 })
      .toFile(temp);
    await rename(temp, target);
    return target;
  } catch {
    // 文件损坏或过大时退回原图，不影响查看
    await rm(temp, { force: true });
    return null;
  }
}

/** 首次访问时生成并落盘；同一张图的并发请求只处理一次 */
export async function ensureThumb(a: Artifact, width: ThumbWidth): Promise<string | null> {
  const relative = thumbPath(a.taskId, a.id, width);
  const abs = resolveStorage(relative);
  if (await stat(abs).catch(() => null)) return abs;
  const running = inFlight.get(relative) ?? generate(a, width, relative).finally(() => inFlight.delete(relative));
  inFlight.set(relative, running);
  return running;
}
