import { randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminUserDto } from '@archflow/shared-types';
import type { User } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { hashPassword } from '../../lib/password.ts';
import { username } from './routes.ts';
import { authenticate, requireAdmin, toCurrentUser } from './session.ts';

/** 去掉易混淆字符，方便口头或手抄告知同事 */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const randomPassword = () =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-');

const displayName = z.string().trim().min(1, '请填写姓名').max(40, '姓名最长 40 字');
const role = z.enum(['admin', 'designer']);
const idParam = z.object({ id: z.string().max(64) });

const toDto = (u: User & { _count: { ownedTasks: number } }): AdminUserDto => ({
  ...toCurrentUser(u),
  isActive: u.isActive,
  taskCount: u._count.ownedTasks,
  createdAt: u.createdAt.toISOString(),
});
const include = { _count: { select: { ownedTasks: { where: { deletedAt: null } } } } } as const;

export async function adminUserRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireAdmin);
  app.addHook('onSend', async (_req, reply) => void reply.header('Cache-Control', 'no-store'));
  const audit = (req: FastifyRequest, action: string, target: User) =>
    req.log.info({ audit: action, by: req.user.username, target: target.username }, '账号变更');
  const find = async (id: string) => {
    const u = await db.user.findUnique({ where: { id }, include });
    if (!u) throw notFound('账号不存在');
    return u;
  };

  app.get('/api/admin/users', async () => ({ users: (await db.user.findMany({ include, orderBy: { createdAt: 'asc' } })).map(toDto) }));

  /** 初始密码由服务器生成，只在这次响应里出现一次 */
  app.post('/api/admin/users', async (req, reply) => {
    const body = z.strictObject({ username, displayName, role: role.default('designer') }).parse(req.body);
    if (await db.user.findUnique({ where: { username: body.username } })) throw conflict('这个用户名已被使用');
    const password = randomPassword();
    const user = await db.user.create({ data: { ...body, passwordHash: await hashPassword(password) }, include });
    audit(req, 'user.create', user);
    return reply.code(201).send({ user: toDto(user), password });
  });

  app.patch('/api/admin/users/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z.strictObject({ displayName: displayName.optional(), role: role.optional(), isActive: z.boolean().optional() }).parse(req.body);
    const target = await find(id);
    // 不能停用或降级自己，因此系统里始终至少有一个可用的管理员
    if (id === req.user.id && (body.isActive === false || body.role === 'designer')) throw badRequest('不能停用自己的账号或取消自己的管理员身份');
    const user = await db.user.update({ where: { id: target.id }, data: body, include });
    audit(req, 'user.update', user);
    return { user: toDto(user) };
  });

  /** 重置后该账号在所有设备上的登录立即失效 */
  app.post('/api/admin/users/:id/reset-password', async (req) => {
    const target = await find(idParam.parse(req.params).id);
    if (target.id === req.user.id) throw badRequest('自己的密码请在「修改密码」中更改');
    const password = randomPassword();
    const user = await db.user.update({ where: { id: target.id }, data: { passwordHash: await hashPassword(password) }, include });
    audit(req, 'user.reset_password', user);
    return { user: toDto(user), password };
  });
}
