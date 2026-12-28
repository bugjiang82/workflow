import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DESKTOP_ENGINES, type BridgeDeviceDto, type BridgeTask, type EngineEvent, type WorkflowStage } from '@archflow/shared-types';
import { env } from '../../env.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { HttpError, conflict, notFound } from '../../lib/errors.ts';
import { publish } from '../../lib/redis.ts';
import { authenticate } from '../auth/session.ts';
import { assertSecurity } from '../engines/router.ts';
import { latestText } from '../engines/model.ts';
import { receiveFiles, sendArtifact } from '../files/routes.ts';
import { publishRun } from '../runs/queue.ts';
import { requireTask } from '../tasks/access.ts';
import { authenticateDevice, createPairCode, pairDevice } from './device.ts';

/** 小助手每 5 秒同步一次，超过 45 秒没有消息视为离线 */
const OFFLINE_AFTER_MS = 45_000;
const MAGIC = 'LIUWEI-HELPER-1';

const idParam = z.object({ id: z.string().max(64) });

export async function bridgeRoutes(app: FastifyInstance) {
  /* ---------- 网页使用 ---------- */
  app.get('/api/bridge/devices', { preHandler: authenticate }, async (req) => {
    const rows = await db.bridgeDevice.findMany({ where: { userId: req.user.id, tokenHash: { not: null } }, orderBy: { lastHeartbeat: 'desc' } });
    const devices: BridgeDeviceDto[] = rows.map((d) => {
      const online = Date.now() - d.lastHeartbeat.getTime() < OFFLINE_AFTER_MS;
      return {
        id: d.id,
        deviceName: d.deviceName,
        online,
        codexReady: online && d.codexReady,
        suConnected: online && d.suConnected,
        suVersion: d.suVersion,
        cadConnected: online && d.cadConnected,
        cadVersion: d.cadVersion,
        lastHeartbeat: d.lastHeartbeat.toISOString(),
      };
    });
    return { devices };
  });

  app.delete('/api/bridge/devices/:id', { preHandler: authenticate }, async (req) => {
    const { count } = await db.bridgeDevice.deleteMany({ where: { id: idParam.parse(req.params).id, userId: req.user.id } });
    if (!count) throw notFound('这台电脑已经解除绑定');
    return { ok: true };
  });

  /** 下载小助手：把服务器地址、证书和一次性绑定码附在程序末尾，双击即完成绑定，不用手填 */
  app.post('/api/bridge/helper', { preHandler: authenticate }, async (req, reply) => {
    const exe = await readFile(env.HELPER_EXE).catch(() => null);
    if (!exe) throw new HttpError(503, 'helper_missing', '服务器上没有小助手安装程序，请联系管理员重新部署');
    const server = `${req.protocol}://${req.host}`;
    if (req.protocol !== 'https' && !['localhost', '127.0.0.1'].includes(req.hostname)) throw new HttpError(426, 'https_required', '请切换到 HTTPS 后再下载');
    // 自签名证书随程序下发，小助手只信任系统证书和这一张
    const cert = env.HTTPS_CERT_FILE ? await readFile(env.HTTPS_CERT_FILE, 'utf8').catch(() => '') : '';
    const config = Buffer.from(JSON.stringify({ server, cert, code: await createPairCode(req.user.id) }));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(config.length);
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(Buffer.concat([exe, config, size, Buffer.from(MAGIC)]));
  });

  /* ---------- 小助手使用 ---------- */
  app.post('/api/bridge/pair', async (req) => {
    const b = z.strictObject({ code: z.string().max(100), deviceName: z.string().trim().min(1).max(60), platform: z.string().max(40) }).parse(req.body);
    return pairDevice(b.code, { deviceName: b.deviceName, platform: b.platform });
  });

  const device = { preHandler: authenticateDevice };

  /** 心跳兼领取：上报本机状态，领取本人发起的下一个任务，并得知哪些任务已被取消 */
  app.post('/api/bridge/sync', device, async (req) => {
    const b = z.strictObject({
      appVersion: z.string().max(20),
      codexReady: z.boolean(),
      suConnected: z.boolean(),
      suVersion: z.string().max(60).nullable(),
      /** 本机正在处理的版本 */
      active: z.array(z.string().max(64)).max(50),
    }).parse(req.body);
    const { active, ...status } = b;
    await db.bridgeDevice.update({ where: { id: req.device.id }, data: { ...status, lastHeartbeat: new Date() } });

    const mine = await db.taskRun.findMany({ where: { deviceId: req.device.id, status: 'running' }, select: { id: true } });
    const running = new Set(mine.map((r) => r.id));
    const cancelled = active.filter((id) => !running.has(id));
    // 上次领取后回应丢失的任务重新下发
    let runId = mine.find((r) => !active.includes(r.id))?.id;
    if (!runId && !running.size) {
      const next = await db.taskRun.findFirst({
        where: { status: 'waiting_bridge', triggeredById: req.user.id, engineId: { in: Object.keys(DESKTOP_ENGINES) } },
        orderBy: { createdAt: 'asc' },
      });
      if (next) {
        const { count } = await db.taskRun.updateMany({ where: { id: next.id, status: 'waiting_bridge' }, data: { status: 'running', deviceId: req.device.id } });
        if (count) runId = next.id;
      }
    }
    if (!runId) return { cancelled, task: null };
    try {
      const task = await packageRun(req, runId);
      await publishRun(runId);
      return { cancelled, task };
    } catch (e) {
      // 排队期间被改为涉密、收回权限或移入回收站
      if (!(e instanceof HttpError)) throw e;
      await finish(runId, { failure: e.message });
      return { cancelled, task: null };
    }
  });

  /** 核对该版本确实由这台电脑处理，且本人此刻仍有权限、项目未改为涉密 */
  async function requireRun(req: Parameters<typeof authenticateDevice>[0], id: string) {
    const run = await db.taskRun.findUnique({ where: { id } });
    if (!run || run.deviceId !== req.device.id) throw notFound('没有这个任务');
    const { task } = await requireTask(req.user, run.taskId, 'edit');
    assertSecurity(task.securityLevel, run.engineId);
    if (run.status !== 'running') throw conflict(run.status === 'cancelled' ? '这个任务已在网页上取消' : '这个任务已经结束');
    return { run, task };
  }

  /** 基础资料和 CAD 图纸，加上最近的模型文件；按效果图建模时附上效果图 */
  async function filesFor(taskId: string, params: Record<string, unknown>) {
    const stages: WorkflowStage[] = ['brief', 'cad_layout', ...(params.mode === 'image' ? ['render_image' as const] : [])];
    const [inputs, model] = await Promise.all([
      db.artifact.findMany({ where: { taskId, deletedAt: null, stage: { in: stages } }, orderBy: { createdAt: 'desc' }, take: 60 }),
      db.artifact.findFirst({ where: { taskId, deletedAt: null, stage: 'su_model', kind: 'skp' }, orderBy: { createdAt: 'desc' } }),
    ]);
    return model ? [...inputs, model] : inputs;
  }

  async function packageRun(req: Parameters<typeof authenticateDevice>[0], id: string): Promise<BridgeTask> {
    const { run, task } = await requireRun(req, id);
    const { prompt, source: _s, modelId: _m, ...params } = run.inputParams as Record<string, unknown>;
    const files = await filesFor(task.id, params);
    return {
      runId: run.id,
      version: run.version,
      engineId: run.engineId,
      title: task.title,
      description: task.description,
      prompt: typeof prompt === 'string' ? prompt : '',
      params,
      brief: await latestText(task.id, 'brief', run.id),
      files: files.map((f) => ({ id: f.id, fileName: f.fileName, stage: f.stage, sizeBytes: Number(f.sizeBytes) })),
    };
  }

  app.get('/api/bridge/runs/:id/files/:fileId', device, async (req, reply) => {
    const { id, fileId } = idParam.extend({ fileId: z.string().max(64) }).parse(req.params);
    const { run } = await requireRun(req, id);
    const file = (await filesFor(run.taskId, run.inputParams as Record<string, unknown>)).find((f) => f.id === fileId);
    if (!file) throw notFound('文件不存在');
    return sendArtifact(req, reply, file, 'attachment');
  });

  app.post('/api/bridge/runs/:id/log', device, async (req) => {
    const { id } = idParam.parse(req.params);
    const { message } = z.strictObject({ message: z.string().trim().min(1).max(500) }).parse(req.body);
    const { run } = await requireRun(req, id);
    const event: EngineEvent = { type: 'log', message, ts: Date.now() };
    const logs = [...((run.logs as EngineEvent[] | null) ?? []), event].slice(-200);
    await db.taskRun.update({ where: { id }, data: { logs: logs as unknown as Prisma.InputJsonValue } });
    await publish(run.taskId, { type: 'run.event', runId: id, stage: run.stage, version: run.version, event });
    return { ok: true };
  });

  app.post('/api/bridge/runs/:id/files', device, async (req, reply) => {
    const { run } = await requireRun(req, idParam.parse(req.params).id);
    return reply.code(201).send({ artifacts: await receiveFiles(req, run.taskId, run.stage, run.id) });
  });

  app.post('/api/bridge/runs/:id/finish', device, async (req) => {
    const { id } = idParam.parse(req.params);
    const { failure, summary } = z.strictObject({ failure: z.string().trim().min(1).max(500).optional(), summary: z.string().trim().max(20_000).default('') }).parse(req.body);
    const { run } = await requireRun(req, id);
    if (!failure && !(await db.artifact.count({ where: { runId: run.id, deletedAt: null } }))) throw conflict('还没有上传成果文件，不能提交完成');
    await finish(id, { failure, text: summary });
    return { ok: true };
  });

  async function finish(id: string, { failure, text }: { failure?: string; text?: string }) {
    await db.taskRun.updateMany({
      where: { id, status: 'running' },
      data: {
        status: failure ? 'failed' : 'succeeded',
        errorMessage: failure ?? null,
        ...(text && { outputSummary: { text, model: 'Codex' } }),
        finishedAt: new Date(),
      },
    });
    await publishRun(id);
  }
}
