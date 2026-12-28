import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { REASONING_EFFORTS, WORKFLOW_STAGES } from '@archflow/shared-types';
import { Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { subscribe } from '../../lib/redis.ts';
import { authenticate, verifyToken, COOKIE, toCurrentUser } from '../auth/session.ts';
import { assertEngineUsable, engineKind } from '../engines/router.ts';
import { requireTask } from '../tasks/access.ts';
import { toRunDto } from '../tasks/dto.ts';
import { publishRun, runQueue } from './queue.ts';

const idParam = z.object({ id: z.string().max(64) });
const stage = z.enum(WORKFLOW_STAGES);
const createBody = z.strictObject({
  engineId: z.string().max(40),
  /** 在服务器上执行时，用户选的模型和思考级别 */
  model: z.strictObject({ modelId: z.string().max(64), modelName: z.string().max(200), reasoningEffort: z.enum(REASONING_EFFORTS).nullable().default(null) }).optional(),
  prompt: z.string().trim().max(8000).default(''),
  params: z.record(z.string().max(60), z.unknown()).default({}),
  source: z.enum(['page', 'copilot']).default('page'),
});

export async function runRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/api/tasks/:id/runs', async (req) => {
    const { id } = idParam.parse(req.params);
    const q = z.object({ stage: stage.optional() }).parse(req.query);
    await requireTask(req.user, id, 'view');
    const runs = await db.taskRun.findMany({
      where: { taskId: id, stage: q.stage },
      include: { triggeredBy: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return { runs: runs.map(toRunDto) };
  });

  /** 运行某一阶段：总是产生新版本，从不覆盖历史 */
  app.post('/api/tasks/:id/stages/:stage/runs', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const { id: taskId, stage: st } = idParam.extend({ stage }).parse(req.params);
    const body = createBody.parse(req.body);
    await requireTask(req.user, taskId, 'edit');
    const desktop = engineKind(body.engineId) === 'desktop';
    const run = await db.$transaction(async (tx) => {
      // 锁住任务行：版本号连续，且涉密等级在判断与写入之间不会变化
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
      const { task } = await requireTask(req.user, taskId, 'edit', tx);
      await assertEngineUsable(task.securityLevel, body.engineId, st, tx, body.model);
      if (desktop && !(await tx.bridgeDevice.count({ where: { userId: req.user.id, tokenHash: { not: null } } })))
        throw conflict('还没有连接你的电脑，请先下载并运行本机小助手');
      const last = await tx.taskRun.aggregate({ where: { taskId, stage: st }, _max: { version: true } });
      const advance = WORKFLOW_STAGES.indexOf(st) > WORKFLOW_STAGES.indexOf(task.currentStage);
      await tx.task.update({ where: { id: taskId }, data: { currentStage: advance ? st : task.currentStage } });
      return tx.taskRun.create({
        data: {
          taskId,
          stage: st,
          version: (last._max.version ?? 0) + 1,
          triggeredById: req.user.id,
          engineId: body.engineId,
          status: desktop ? 'waiting_bridge' : 'queued',
          inputParams: { ...body.params, prompt: body.prompt, source: body.source, modelId: null, ...body.model } as Prisma.InputJsonValue,
        },
        include: { triggeredBy: true },
      });
    });
    if (!desktop) await runQueue.add('run', { runId: run.id }, { jobId: run.id });
    await publishRun(run.id);
    return reply.code(201).send({ run: toRunDto(run) });
  });

  /** 取消在自己电脑上执行的版本。小助手在下次同步时得知，已上传的文件保留 */
  app.post('/api/runs/:id/cancel', async (req) => {
    const { id } = idParam.parse(req.params);
    const run = await db.taskRun.findUnique({ where: { id } });
    if (!run) throw notFound('版本不存在');
    await requireTask(req.user, run.taskId, 'edit');
    if (engineKind(run.engineId) !== 'desktop') throw badRequest('只有在自己电脑上执行的版本可以取消');
    const { count } = await db.taskRun.updateMany({ where: { id, status: { in: ['waiting_bridge', 'running'] } }, data: { status: 'cancelled', finishedAt: new Date() } });
    if (!count) throw conflict('这个版本已经结束');
    await publishRun(id);
    return { ok: true };
  });

  /** 设为本阶段定稿：同一阶段只保留一个 */
  app.patch('/api/runs/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const { isFinalized } = z.strictObject({ isFinalized: z.boolean() }).parse(req.body);
    const run = await db.taskRun.findUnique({ where: { id } });
    if (!run) throw notFound('版本不存在');
    await requireTask(req.user, run.taskId, 'edit');
    if (isFinalized && run.status !== 'succeeded') throw badRequest('只有执行成功的版本可以设为定稿');
    const updated = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${run.taskId} FOR UPDATE`;
      if (isFinalized)
        await tx.taskRun.updateMany({
          where: { taskId: run.taskId, stage: run.stage, isFinalized: true },
          data: { isFinalized: false },
        });
      return tx.taskRun.update({ where: { id }, data: { isFinalized }, include: { triggeredBy: true } });
    });
    await publishRun(id);
    return { run: toRunDto(updated) };
  });

  /** SSE：该任务的执行事件流。每 20 秒复核一次登录与权限，被收回后立即断开 */
  app.get('/api/tasks/:id/events', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await requireTask(req.user, id, 'view');
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    const token = req.headers.authorization?.slice(7) ?? req.cookies[COOKIE] ?? '';
    const recheck = async () => {
      const user = await verifyToken(token);
      if (!user) return false;
      return requireTask(toCurrentUser(user), id, 'view').then(() => true, () => false);
    };
    const send = (chunk: string) => void (res.writableEnded || res.write(chunk));
    let chain = Promise.resolve();
    const unsubscribe = subscribe(id, (event) => {
      chain = chain.then(async () => {
        // 分享范围可能刚被改动，先复核再决定是否继续推送
        if (event.type === 'task.updated' && !(await recheck())) res.end();
        send(`data: ${JSON.stringify(event)}\n\n`);
      });
    });
    const timer = setInterval(async () => {
      if (await recheck()) send(': ping\n\n');
      else res.end();
    }, 20_000);
    res.on('close', () => {
      clearInterval(timer);
      unsubscribe();
    });
  });
}
