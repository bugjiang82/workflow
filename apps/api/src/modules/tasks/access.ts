import type { CurrentUser, EffectiveRole, TaskCapabilities } from '@archflow/shared-types';
import type { Task, TaskPermission } from '../../generated/prisma/client.ts';
import { db, type Tx } from '../../lib/db.ts';
import { conflict, forbidden, notFound } from '../../lib/errors.ts';

export type TaskWithPermissions = Task & { permissions: TaskPermission[] };

/** 规格 4.2：统一守卫函数，逻辑与规格书逐条一致 */
export function resolveTaskAccess(userId: string, task: TaskWithPermissions): EffectiveRole {
  if (task.deletedAt && task.ownerId !== userId) return 'none'; // 回收站仅创建者本人可见
  if (task.ownerId === userId) return 'owner';

  // 1. 指定成员的授权优先于团队默认分享
  const explicit = task.permissions.find((p) => p.userId === userId);
  if (explicit) return explicit.role;

  // 2. 团队级默认分享
  if (task.shareMode === 'team_edit') return 'editor';
  if (task.shareMode === 'team_view') return 'viewer';

  return 'none';
}

/** 规格 4.1 矩阵中的 admin 列：未被授权时可查看/下载/复刻，但不可编辑或删除，也看不到他人回收站 */
export function effectiveAccess(user: Pick<CurrentUser, 'id' | 'role'>, task: TaskWithPermissions): EffectiveRole {
  const access = resolveTaskAccess(user.id, task);
  return access === 'none' && user.role === 'admin' && !task.deletedAt ? 'viewer' : access;
}

export function capabilities(access: EffectiveRole, deleted: boolean): TaskCapabilities {
  const live = !deleted;
  return {
    view: access !== 'none',
    download: access !== 'none',
    fork: access !== 'none' && live,
    edit: (access === 'owner' || access === 'editor') && live,
    manageSharing: access === 'owner' && live,
    delete: access === 'owner' && live,
  };
}

const DENIED: Record<keyof TaskCapabilities, string> = {
  view: '你没有访问该任务的权限',
  download: '你没有下载该任务文件的权限',
  fork: '你没有复刻该任务的权限',
  edit: '你对该任务只有查看权限，不能修改或运行。可以先复刻为自己的任务',
  manageSharing: '只有任务创建者可以修改分享范围与涉密等级',
  delete: '只有任务创建者可以删除',
};

/** 加载任务并要求具备某项能力，否则抛 403。所有任务相关接口都必须经过这里。 */
export async function requireTask(
  user: CurrentUser,
  taskId: string,
  need: keyof TaskCapabilities,
  client: Tx | typeof db = db,
) {
  const task = await client.task.findUnique({ where: { id: taskId }, include: { permissions: true } });
  if (!task) throw notFound('任务不存在');
  const access = effectiveAccess(user, task);
  if (!capabilities(access, !!task.deletedAt)[need]) {
    if (task.deletedAt && capabilities(access, false)[need]) throw conflict('任务在回收站中，请先恢复');
    throw forbidden(DENIED[need]);
  }
  return { task, access };
}
