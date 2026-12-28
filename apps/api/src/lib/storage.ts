import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { stageMeta, type WorkflowStage } from '@archflow/shared-types';
import { env } from '../env.ts';

const root = path.resolve(env.STORAGE_DIR);

/** 把库里的相对路径解析为绝对路径，并确保没有跳出存储根目录 */
export function resolveStorage(relative: string): string {
  const abs = path.resolve(root, relative);
  if (!abs.startsWith(root + path.sep)) throw new Error(`非法存储路径: ${relative}`);
  return abs;
}

export const taskDir = (taskId: string) => `projects/${taskId}`;
export const stageDir = (taskId: string, stage: WorkflowStage) => `${taskDir(taskId)}/${stageMeta(stage).dir}`;

/** 去掉路径与控制字符，保留中文等文字，限制长度 */
export function safeFileName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!cleaned) return 'file';
  const ext = path.extname(cleaned);
  return cleaned.slice(0, cleaned.length - ext.length).slice(0, 60) + ext;
}

export const artifactPath = (taskId: string, stage: WorkflowStage, artifactId: string, fileName: string) =>
  `${stageDir(taskId, stage)}/${artifactId}_${safeFileName(fileName)}`;

/** 缩略图放在任务目录内，随任务一起清除 */
export const thumbPath = (taskId: string, artifactId: string, width: number) => `${taskDir(taskId)}/.thumbs/${artifactId}_${width}.webp`;

export async function ensureParent(relative: string): Promise<string> {
  const abs = resolveStorage(relative);
  await mkdir(path.dirname(abs), { recursive: true });
  return abs;
}

export const removeTaskDir = (taskId: string) => rm(resolveStorage(taskDir(taskId)), { recursive: true, force: true });

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  dxf: 'image/vnd.dxf', dwg: 'image/vnd.dwg', skp: 'application/vnd.sketchup.skp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', zip: 'application/zip',
};
export const extOf = (fileName: string) => path.extname(fileName).slice(1).toLowerCase();
/** 按扩展名定 MIME，不信任客户端上报的类型 */
export const mimeOf = (fileName: string) => MIME[extOf(fileName)] ?? 'application/octet-stream';

/** 只有这些类型允许在浏览器内联显示，其余一律作为附件下载 */
export const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);
