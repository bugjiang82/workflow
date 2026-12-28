import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  MEMBER_PERMISSIONS,
  SECURITY_LEVELS,
  SHARE_MODES,
  type CurrentUser,
  type TaskDetail,
} from '@archflow/shared-types';
import type { Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { badRequest, conflict, forbidden } from '../../lib/errors.ts';
import { publish } from '../../lib/redis.ts';
import { authenticate } from '../auth/session.ts';
import { requireTask } from './access.ts';
import { publicUser, toTaskSummaries } from './dto.ts';
import { forkTask } from './fork.ts';

const idParam = z.object({ id: z.string().max(64) });
const title = z.string().trim().min(1, '请填写任务名称').max(120, '任务名称最长 120 字');
const description = z.string().trim().max(2000).nullable();

const listQuery = z.object({
  scope: z.enum(['mine', 'shared', 'trash']).default('mine'),
  q: z.string().trim().max(100).optional(),
});
const createBody = z.object({
  title,
  description: description.optional(),
  securityLevel: z.enum(SECURITY_LEVELS).default('standard'),
  shareMode: z.enum(SHARE_MODES).default('private'),
});
const patchBody = z.strictObject({
  title: title.optional(),
  description: description.optional(),
  securityLevel: z.enum(SECURITY_LEVELS).optional(),
});
const sharingBody = z.strictObject({
  shareMode: z.enum(SHARE_MODES),
  members: z.array(z.object({ userId: z.string().max(64), role: z.enum(MEMBER_PERMISSIONS) })).max(200),
});

async function loadDetail(user: CurrentUser, id: string): Promise<TaskDetail> {
  await requireTask(user, id, 'view');
  const task = await db.task.findUniqueOrThrow({
    where: { id },
    include: { owner: true, permissions: { include: { user: true }, orderBy: { createdAt: 'asc' } } },
  });
  const [summary] = await toTaskSummaries(user, [task]);
  return {
    ...summary!,
    briefSummary: task.briefSummary,
    members: task.permissions.map((p) => ({ user: publicUser(p.user), role: p.role })),
  };
}

export async function taskRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/api/tasks', async (req) => {
    const { scope, q } = listQuery.parse(req.query);
    const me = req.user.id;
    const scopes: Record<typeof scope, Prisma.TaskWhereInput> = {
      mine: { ownerId: me, deletedAt: null },
      trash: { ownerId: me, deletedAt: { not: null } },
      shared: {
        ownerId: { not: me },
        deletedAt: null,
        ...(req.user.role === 'admin'
          ? {}
          : { OR: [{ shareMode: { not: 'private' } }, { permissions: { some: { userId: me } } }] }),
      },
    };
    const tasks = await db.task.findMany({
      where: { ...scopes[scope], ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}) },
      include: { owner: true, permissions: true },
      orderBy: scope === 'trash' ? { deletedAt: 'desc' } : { updatedAt: 'desc' },
      take: 200,
    });
    return { tasks: await toTaskSummaries(req.user, tasks) };
  });

  app.post('/api/tasks', async (req, reply) => {
    const body = createBody.parse(req.body);
    const task = await db.task.create({ data: { ...body, ownerId: req.user.id } });
    return reply.code(201).send({ task: await loadDetail(req.user, task.id) });
  });

  app.get('/api/tasks/:id', async (req) => ({ task: await loadDetail(req.user, idParam.parse(req.params).id) }));

  app.patch('/api/tasks/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = patchBody.parse(req.body);
    const { task } = await requireTask(req.user, id, body.securityLevel === undefined ? 'edit' : 'manageSharing');
    if (body.securityLevel === 'standard' && task.securityLocked)
      throw forbidden('该任务复刻自涉密项目，不能改为普通项目');
    await db.task.update({ where: { id }, data: body });
    await publish(id, { type: 'task.updated' });
    return { task: await loadDetail(req.user, id) };
  });

  app.put('/api/tasks/:id/sharing', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = sharingBody.parse(req.body);
    const { task } = await requireTask(req.user, id, 'manageSharing');
    const userIds = body.members.map((m) => m.userId);
    if (new Set(userIds).size !== userIds.length) throw badRequest('成员列表有重复');
    if (userIds.includes(task.ownerId)) throw badRequest('创建者无需添加为成员');
    if ((await db.user.count({ where: { id: { in: userIds } } })) !== userIds.length) throw badRequest('成员列表中有不存在的账号');
    await db.$transaction([
      db.task.update({ where: { id }, data: { shareMode: body.shareMode } }),
      db.taskPermission.deleteMany({ where: { taskId: id, userId: { notIn: userIds } } }),
      ...body.members.map((m) =>
        db.taskPermission.upsert({
          where: { taskId_userId: { taskId: id, userId: m.userId } },
          create: { taskId: id, ...m },
          update: { role: m.role },
        }),
      ),
    ]);
    await publish(id, { type: 'task.updated' });
    return { task: await loadDetail(req.user, id) };
  });

  app.post('/api/tasks/:id/fork', async (req, reply) => {
    const { task } = await requireTask(req.user, idParam.parse(req.params).id, 'fork');
    const newTaskId = await forkTask(req.user, task);
    return reply.code(201).send({ task: await loadDetail(req.user, newTaskId) });
  });

  /** 软删除：仅创建者。其他任何角色（含 editor / admin）一律 403 */
  app.delete('/api/tasks/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    await requireTask(req.user, id, 'delete');
    await db.task.update({ where: { id }, data: { deletedAt: new Date() } });
    await publish(id, { type: 'task.updated' });
    return { ok: true };
  });

  app.post('/api/tasks/:id/restore', async (req) => {
    const { id } = idParam.parse(req.params);
    const { task, access } = await requireTask(req.user, id, 'view');
    if (access !== 'owner') throw forbidden('只有任务创建者可以恢复');
    if (!task.deletedAt) throw conflict('任务不在回收站中');
    await db.task.update({ where: { id }, data: { deletedAt: null } });
    return { task: await loadDetail(req.user, id) };
  });
}
