import { rm } from 'node:fs/promises';
import { Queue, Worker } from 'bullmq';
import { DESKTOP_ENGINES, THUMB_WIDTHS, TRASH_RETENTION_DAYS } from '@archflow/shared-types';
import { db } from '../../lib/db.ts';
import { createRedis } from '../../lib/redis.ts';
import { removeTaskDir, resolveStorage, thumbPath } from '../../lib/storage.ts';

/** 彻底清除回收站中超过保留期的任务与文件。先删库后删盘，条件写进 DELETE 语句，刚恢复的任务不会被误删 */
export async function purgeExpired(now = new Date()) {
  const deletedAt = { lt: new Date(now.getTime() - TRASH_RETENTION_DAYS * 86_400_000) };
  let tasks = 0;
  let files = 0;
  for (const { id } of await db.task.findMany({ where: { deletedAt }, select: { id: true } })) {
    if (!(await db.task.deleteMany({ where: { id, deletedAt } })).count) continue;
    await removeTaskDir(id);
    tasks++;
  }
  for (const a of await db.artifact.findMany({ where: { deletedAt } })) {
    if (!(await db.artifact.deleteMany({ where: { id: a.id, deletedAt } })).count) continue;
    await rm(resolveStorage(a.storagePath), { force: true });
    for (const w of THUMB_WIDTHS) await rm(resolveStorage(thumbPath(a.taskId, a.id, w)), { force: true });
    files++;
  }
  return { tasks, files };
}

/** 在用户自己电脑上执行的版本，超过一天没有完成就结束，避免一直占着「执行中」 */
export async function expireDesktopRuns(now = new Date()) {
  const { count } = await db.taskRun.updateMany({
    where: { engineId: { in: Object.keys(DESKTOP_ENGINES) }, status: { in: ['waiting_bridge', 'running'] }, createdAt: { lt: new Date(now.getTime() - 86_400_000) } },
    data: { status: 'failed', errorMessage: '超过 24 小时没有完成，已自动结束', finishedAt: now },
  });
  return count;
}

export async function startPurgeJob(log: (msg: string) => void) {
  const name = 'archflow-maintenance';
  const queue = new Queue(name, { connection: createRedis() });
  await queue.upsertJobScheduler('purge-trash', { pattern: '30 3 * * *', tz: 'Asia/Shanghai' }, { name: 'purge' });
  const worker = new Worker(
    name,
    async () => {
      const r = await purgeExpired();
      await expireDesktopRuns();
      if (r.tasks || r.files) log(`回收站清理：${r.tasks} 个任务，${r.files} 个文件`);
    },
    { connection: createRedis() },
  );
  return { queue, worker };
}
