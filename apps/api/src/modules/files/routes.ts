import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { THUMB_WIDTHS, UPLOAD_KINDS, WORKFLOW_STAGES, type WorkflowStage } from '@archflow/shared-types';
import { env } from '../../env.ts';
import type { Artifact } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { HttpError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { newId } from '../../lib/id.ts';
import { publish } from '../../lib/redis.ts';
import { PREVIEWABLE, artifactPath, ensureParent, extOf, mimeOf, resolveStorage, safeFileName } from '../../lib/storage.ts';
import { authenticate } from '../auth/session.ts';
import { ensureThumb } from './thumbs.ts';
import { requireTask } from '../tasks/access.ts';
import { toArtifactDto } from '../tasks/dto.ts';

const idParam = z.object({ id: z.string().max(64) });
const stage = z.enum(WORKFLOW_STAGES);

async function findArtifact(id: string) {
  const artifact = await db.artifact.findUnique({ where: { id } });
  if (!artifact) throw notFound('文件不存在');
  return artifact;
}

/** 唯一的文件出口：先校验任务权限，再由后端流式返回，支持断点续传 */
export async function sendArtifact(req: FastifyRequest, reply: FastifyReply, a: Artifact, disposition: 'inline' | 'attachment') {
  reply.header('Cache-Control', 'private, no-store');
  const abs = resolveStorage(a.storagePath);
  const info = await stat(abs).catch(() => null);
  if (!info) throw notFound('文件在存储中缺失，请联系管理员');

  const asciiName = a.fileName.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  reply
    .header('Content-Type', a.mimeType)
    .header('Content-Disposition', `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(a.fileName).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox")
    .header('Accept-Ranges', 'bytes');

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (start > end || start >= info.size)
      return reply.code(416).header('Content-Range', `bytes */${info.size}`).send();
    return reply
      .code(206)
      .header('Content-Range', `bytes ${start}-${end}/${info.size}`)
      .header('Content-Length', end - start + 1)
      .send(createReadStream(abs, { start, end }));
  }
  return reply.header('Content-Length', info.size).send(createReadStream(abs));
}

/** 接收上传的文件并落库。调用前须已校验编辑权限 */
export async function receiveFiles(req: FastifyRequest, taskId: string, stage: WorkflowStage, runId?: string) {
  if (!req.isMultipart()) throw badRequest('请以文件表单方式上传');
  const saved: Artifact[] = [];
  for await (const part of req.files()) {
    const fileName = safeFileName(part.filename);
    const kind = UPLOAD_KINDS[extOf(fileName)];
    if (!kind) {
      part.file.resume();
      throw new HttpError(415, 'unsupported_type', `不支持上传「${fileName}」这种文件`);
    }
    const id = newId();
    const storagePath = artifactPath(taskId, stage, id, fileName);
    const abs = await ensureParent(storagePath);
    try {
      await pipeline(part.file, createWriteStream(abs, { flags: 'wx' }));
      if (part.file.truncated)
        throw new HttpError(413, 'too_large', `「${fileName}」超过 ${env.MAX_UPLOAD_MB}MB 上限`);
      // 大文件上传耗时较长，落库前再校验一次权限，防止上传期间被收回
      await requireTask(req.user, taskId, 'edit');
      saved.push(
        await db.artifact.create({
          data: {
            id, taskId, runId, stage, kind, fileName, storagePath,
            mimeType: mimeOf(fileName),
            sizeBytes: (await stat(abs)).size,
            metadata: { uploadedBy: req.user.id },
          },
        }),
      );
    } catch (e) {
      await rm(abs, { force: true });
      throw e;
    }
  }
  if (!saved.length) throw badRequest('没有收到文件');
  await db.task.update({ where: { id: taskId }, data: { updatedAt: new Date() } });
  await publish(taskId, { type: 'artifacts.changed', stage });
  return saved.map(toArtifactDto);
}

export async function fileRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/api/tasks/:id/artifacts', async (req) => {
    const { id } = idParam.parse(req.params);
    const q = z.object({ stage: stage.optional() }).parse(req.query);
    await requireTask(req.user, id, 'view');
    const artifacts = await db.artifact.findMany({
      where: { taskId: id, deletedAt: null, stage: q.stage },
      orderBy: { createdAt: 'desc' },
    });
    return { artifacts: artifacts.map(toArtifactDto) };
  });

  app.post('/api/tasks/:id/artifacts', async (req, reply) => {
    const { id: taskId } = idParam.parse(req.params);
    const q = z.object({ stage, runId: z.string().max(64).optional() }).parse(req.query);
    await requireTask(req.user, taskId, 'edit');
    if (q.runId && !(await db.taskRun.findFirst({ where: { id: q.runId, taskId, stage: q.stage } })))
      throw badRequest('指定的版本不属于该任务阶段');
    const artifacts = await receiveFiles(req, taskId, q.stage, q.runId);
    return reply.code(201).send({ artifacts });
  });

  app.get('/api/artifacts/:id/download', async (req, reply) => {
    const artifact = await findArtifact(idParam.parse(req.params).id);
    const { access } = await requireTask(req.user, artifact.taskId, 'download');
    if (artifact.deletedAt && access !== 'owner') throw notFound('文件不存在');
    return sendArtifact(req, reply, artifact, 'attachment');
  });

  app.get('/api/artifacts/:id/preview', async (req, reply) => {
    const artifact = await findArtifact(idParam.parse(req.params).id);
    const { w } = z.object({ w: z.coerce.number().pipe(z.literal([...THUMB_WIDTHS])).optional() }).parse(req.query);
    const { task, access } = await requireTask(req.user, artifact.taskId, 'view');
    if (artifact.deletedAt && access !== 'owner') throw notFound('文件不存在');
    if (!PREVIEWABLE.has(artifact.mimeType)) throw badRequest('该类型文件不支持预览，请下载查看');
    const thumb = w && (await ensureThumb(artifact, w));
    if (!thumb) return sendArtifact(req, reply, artifact, 'inline');
    // 文件内容不可变，可用 ETag 复用；no-cache 保证每次仍先经过权限校验。涉密项目不在浏览器留缓存
    const etag = `"${artifact.id}-${w}"`;
    reply
      .header('Cache-Control', task.securityLevel === 'internal_only' ? 'private, no-store' : 'private, no-cache')
      .header('ETag', etag)
      .header('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.header('Content-Type', 'image/webp').send(createReadStream(thumb));
  });

  /** 定稿标记 */
  app.patch('/api/artifacts/:id', async (req) => {
    const artifact = await findArtifact(idParam.parse(req.params).id);
    await requireTask(req.user, artifact.taskId, 'edit');
    if (artifact.deletedAt) throw conflict('文件在回收站中，请先恢复');
    const { isSelected } = z.strictObject({ isSelected: z.boolean() }).parse(req.body);
    const updated = await db.artifact.update({ where: { id: artifact.id }, data: { isSelected } });
    await publish(artifact.taskId, { type: 'artifacts.changed', stage: artifact.stage });
    return { artifact: toArtifactDto(updated) };
  });

  /** 产物删除同样仅限任务创建者，软删除保留 30 天 */
  app.delete('/api/artifacts/:id', async (req) => {
    const artifact = await findArtifact(idParam.parse(req.params).id);
    await requireTask(req.user, artifact.taskId, 'delete');
    if (!artifact.deletedAt) await db.artifact.update({ where: { id: artifact.id }, data: { deletedAt: new Date() } });
    await publish(artifact.taskId, { type: 'artifacts.changed', stage: artifact.stage });
    return { ok: true };
  });

  app.post('/api/artifacts/:id/restore', async (req) => {
    const artifact = await findArtifact(idParam.parse(req.params).id);
    await requireTask(req.user, artifact.taskId, 'delete');
    const updated = await db.artifact.update({ where: { id: artifact.id }, data: { deletedAt: null } });
    await publish(artifact.taskId, { type: 'artifacts.changed', stage: artifact.stage });
    return { artifact: toArtifactDto(updated) };
  });

  /** 个人回收站里的单个文件（所属任务本身未删除） */
  app.get('/api/trash/artifacts', async (req) => {
    const rows = await db.artifact.findMany({
      where: { deletedAt: { not: null }, task: { ownerId: req.user.id, deletedAt: null } },
      include: { task: { select: { title: true } } },
      orderBy: { deletedAt: 'desc' },
      take: 200,
    });
    return { artifacts: rows.map((a) => ({ ...toArtifactDto(a), taskTitle: a.task.title })) };
  });
}
