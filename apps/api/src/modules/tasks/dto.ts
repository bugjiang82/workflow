import {
  TRASH_RETENTION_DAYS,
  WORKFLOW_STAGES,
  type ArtifactDto,
  type CurrentUser,
  type EngineEvent,
  type PublicUser,
  type RunDto,
  type TaskSummary,
  type WorkflowStage,
} from '@archflow/shared-types';
import type { Artifact, TaskRun, User } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { PREVIEWABLE } from '../../lib/storage.ts';
import { capabilities, effectiveAccess, type TaskWithPermissions } from './access.ts';

/** 越靠近成图的阶段越适合做封面 */
const COVER_ORDER: WorkflowStage[] = ['render_image', 'su_model', 'cad_layout', 'ppt_report', 'video_gen', 'brief'];
const DAY = 86_400_000;
export const publicUser = (u: Pick<User, 'id' | 'username' | 'displayName'>): PublicUser => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
});

export async function toTaskSummaries(
  user: CurrentUser,
  tasks: (TaskWithPermissions & { owner: User })[],
): Promise<TaskSummary[]> {
  const ids = tasks.map((t) => t.id);
  const [versions, counts, images] = await Promise.all([
    db.taskRun.groupBy({ by: ['taskId', 'stage'], where: { taskId: { in: ids } }, _max: { version: true } }),
    db.artifact.groupBy({ by: ['taskId'], where: { taskId: { in: ids }, deletedAt: null }, _count: true }),
    db.artifact.findMany({
      where: { taskId: { in: ids }, deletedAt: null, mimeType: { in: [...PREVIEWABLE] } },
      select: { id: true, taskId: true, stage: true, isSelected: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const coverOf = (taskId: string) => {
    const mine = images.filter((i) => i.taskId === taskId);
    for (const stage of COVER_ORDER) {
      const inStage = mine.filter((i) => i.stage === stage);
      const pick = inStage.find((i) => i.isSelected) ?? inStage[0];
      if (pick) return pick.id;
    }
    return null;
  };
  return tasks.map((t) => {
    const access = effectiveAccess(user, t);
    const stageVersions = Object.fromEntries(WORKFLOW_STAGES.map((s) => [s, 0])) as Record<WorkflowStage, number>;
    for (const v of versions) if (v.taskId === t.id) stageVersions[v.stage] = v._max.version ?? 0;
    return {
      id: t.id,
      title: t.title,
      description: t.description,
      owner: publicUser(t.owner),
      shareMode: t.shareMode,
      securityLevel: t.securityLevel,
      securityLocked: t.securityLocked,
      currentStage: t.currentStage,
      forkedFromId: t.forkedFromId,
      access,
      can: capabilities(access, !!t.deletedAt),
      stageVersions,
      artifactCount: counts.find((c) => c.taskId === t.id)?._count ?? 0,
      coverId: coverOf(t.id),
      memberCount: t.permissions.length,
      deletedAt: t.deletedAt?.toISOString() ?? null,
      purgeAt: t.deletedAt ? new Date(t.deletedAt.getTime() + TRASH_RETENTION_DAYS * DAY).toISOString() : null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  });
}

export const toArtifactDto = (a: Artifact): ArtifactDto => ({
  id: a.id,
  taskId: a.taskId,
  runId: a.runId,
  stage: a.stage,
  kind: a.kind,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: Number(a.sizeBytes),
  isSelected: a.isSelected,
  previewable: PREVIEWABLE.has(a.mimeType),
  createdAt: a.createdAt.toISOString(),
  deletedAt: a.deletedAt?.toISOString() ?? null,
});

export const toRunDto = (r: TaskRun & { triggeredBy: User }): RunDto => ({
  id: r.id,
  taskId: r.taskId,
  stage: r.stage,
  version: r.version,
  triggeredBy: publicUser(r.triggeredBy),
  engineId: r.engineId,
  status: r.status,
  inputParams: r.inputParams as Record<string, unknown>,
  outputSummary: r.outputSummary as Record<string, unknown> | null,
  logs: (r.logs as EngineEvent[] | null) ?? [],
  errorMessage: r.errorMessage,
  isFinalized: r.isFinalized,
  createdAt: r.createdAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
});
