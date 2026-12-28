import { Queue, Worker } from 'bullmq';
import type { EngineEvent } from '@archflow/shared-types';
import type { Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { createRedis, publish } from '../../lib/redis.ts';
import { resolveStorage, taskDir } from '../../lib/storage.ts';
import { dispatch } from '../engines/router.ts';
import { toRunDto } from '../tasks/dto.ts';

const QUEUE = 'archflow-runs';
const RUN_TIMEOUT_MS = 10 * 60_000;

export const runQueue = new Queue<{ runId: string }>(QUEUE, {
  connection: createRedis(),
  defaultJobOptions: { attempts: 1, removeOnComplete: 500, removeOnFail: 500 },
});

export async function publishRun(runId: string) {
  const run = await db.taskRun.findUnique({ where: { id: runId }, include: { triggeredBy: true } });
  if (run) await publish(run.taskId, { type: 'run.updated', run: toRunDto(run) });
}

export async function executeRun(runId: string) {
  const claimed = await db.taskRun.updateMany({
    where: { id: runId, status: { in: ['queued', 'running'] } },
    data: { status: 'running' },
  });
  if (!claimed.count) return; // 已取消或已结束
  await publishRun(runId);

  const logs: EngineEvent[] = [];
  let summary: Record<string, unknown> | undefined;
  let failure: string | undefined;
  try {
    // 重新读取任务：排队期间可能被改为涉密或移入回收站
    const run = await db.taskRun.findUniqueOrThrow({ where: { id: runId }, include: { task: true } });
    if (run.task.deletedAt) throw new Error('任务已移入回收站，执行中止');
    const artifacts = await db.artifact.findMany({ where: { taskId: run.taskId, stage: run.stage, deletedAt: null } });
    const params = run.inputParams as Record<string, unknown>;
    const events = dispatch(run.engineId, {
      taskId: run.taskId,
      runId,
      stage: run.stage,
      workspaceDir: resolveStorage(taskDir(run.taskId)),
      securityLevel: run.task.securityLevel,
      prompt: typeof params.prompt === 'string' ? params.prompt : '',
      inputArtifactPaths: artifacts.map((a) => resolveStorage(a.storagePath)),
      params,
      signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
    });
    for await (const event of events) {
      logs.push(event);
      await db.taskRun.update({ where: { id: runId }, data: { logs: logs as unknown as Prisma.InputJsonValue } });
      await publish(run.taskId, { type: 'run.event', runId, stage: run.stage, version: run.version, event });
      if (event.type === 'done') summary = event.summary;
      if (event.type === 'error') failure = event.message;
    }
    if (!summary && !failure) failure = '引擎未返回结果就结束了';
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  await db.taskRun.updateMany({
    where: { id: runId },
    data: {
      status: failure ? 'failed' : 'succeeded',
      errorMessage: failure ?? null,
      outputSummary: summary as Prisma.InputJsonValue | undefined,
      finishedAt: new Date(),
    },
  });
  await publishRun(runId);
}

export const startRunWorker = () =>
  new Worker<{ runId: string }>(QUEUE, (job) => executeRun(job.data.runId), {
    connection: createRedis(),
    concurrency: 4,
  });
