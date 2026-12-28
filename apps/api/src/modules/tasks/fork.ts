import { constants } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import type { CurrentUser } from '@archflow/shared-types';
import { Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { newId } from '../../lib/id.ts';
import { artifactPath, ensureParent, removeTaskDir, resolveStorage } from '../../lib/storage.ts';
import type { TaskWithPermissions } from './access.ts';

const json = (v: Prisma.JsonValue) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/**
 * 复刻：新任务归当前用户、默认私有，文件物理复制，与来源完全独立。
 * 来源是涉密项目时，副本继承涉密等级并锁定，不能通过复刻绕开涉密限制。
 */
export async function forkTask(user: CurrentUser, source: TaskWithPermissions): Promise<string> {
  const taskId = newId();
  const [runs, artifacts] = await Promise.all([
    db.taskRun.findMany({ where: { taskId: source.id, status: 'succeeded' } }),
    db.artifact.findMany({ where: { taskId: source.id, deletedAt: null } }),
  ]);
  const runIds = new Map(runs.map((r) => [r.id, newId()]));
  const classified = source.securityLevel === 'internal_only' || source.securityLocked;

  try {
    const copies: Prisma.ArtifactCreateManyInput[] = [];
    for (const a of artifacts) {
      const id = newId();
      const storagePath = artifactPath(taskId, a.stage, id, a.fileName);
      await copyFile(resolveStorage(a.storagePath), await ensureParent(storagePath), constants.COPYFILE_FICLONE);
      copies.push({
        ...a,
        id,
        taskId,
        storagePath,
        metadata: json(a.metadata),
        runId: a.runId ? (runIds.get(a.runId) ?? null) : null,
      });
    }
    await db.$transaction(async (tx) => {
      // 复制文件期间来源可能被改为涉密，以提交时的状态为准
      const latest = await tx.task.findUnique({ where: { id: source.id }, select: { securityLevel: true } });
      const locked = classified || latest?.securityLevel === 'internal_only';
      await tx.task.create({
        data: {
          id: taskId,
          title: `${source.title.slice(0, 110)}（复刻）`,
          description: source.description,
          ownerId: user.id,
          securityLevel: locked ? 'internal_only' : 'standard',
          securityLocked: locked,
          currentStage: source.currentStage,
          briefSummary: json(source.briefSummary),
          forkedFromId: source.id,
        },
      });
      await tx.taskRun.createMany({
        data: runs.map((r) => ({
          ...r,
          id: runIds.get(r.id)!,
          taskId,
          externalJobId: null,
          inputParams: r.inputParams as Prisma.InputJsonValue,
          outputSummary: json(r.outputSummary),
          logs: json(r.logs),
        })),
      });
      await tx.artifact.createMany({ data: copies });
    });
    return taskId;
  } catch (e) {
    await removeTaskDir(taskId);
    throw e;
  }
}
