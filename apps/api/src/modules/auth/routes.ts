import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../../env.ts';
import { db } from '../../lib/db.ts';
import { badRequest, conflict, forbidden, unauthorized } from '../../lib/errors.ts';
import { hashPassword, verifyPassword } from '../../lib/password.ts';
import { authenticate, clearSessionCookie, setSessionCookie, signToken, toCurrentUser } from './session.ts';

export const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{1,31}$/, '用户名为 2-32 位小写字母、数字或 _ . -');
const password = z.string().min(8, '密码至少 8 位').max(128, '密码最长 128 位');

const registerBody = z.object({
  username,
  displayName: z.string().trim().min(1, '请填写姓名').max(40, '姓名最长 40 字'),
  password,
});
const loginBody = z.object({ username: z.string().trim().toLowerCase().max(64), password: z.string().max(128) });
const changeBody = z.object({ currentPassword: z.string().max(128), newPassword: password });

export async function authRoutes(app: FastifyInstance) {
  const limit = (max: number) => ({
    rateLimit: {
      max,
      timeWindow: '1 minute',
      hook: 'preHandler' as const,
      keyGenerator: (req: { ip: string; body?: unknown }) =>
        `${req.ip}|${String((req.body as { username?: unknown } | undefined)?.username ?? '').toLowerCase().slice(0, 64)}`,
    },
  });

  app.get('/api/auth/config', async () => ({ registrationOpen: env.REGISTRATION_OPEN }));

  app.post('/api/auth/register', { config: limit(10) }, async (req, reply) => {
    if (!env.REGISTRATION_OPEN) throw forbidden('注册已关闭，请联系管理员开通账号');
    const body = registerBody.parse(req.body);
    if (await db.user.findUnique({ where: { username: body.username } })) throw conflict('这个用户名已被使用');
    const user = await db.user.create({
      data: { username: body.username, displayName: body.displayName, passwordHash: await hashPassword(body.password) },
    });
    const token = await signToken(user);
    setSessionCookie(reply, token);
    return reply.code(201).send({ user: toCurrentUser(user), token });
  });

  app.post('/api/auth/login', { config: limit(10) }, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const user = await db.user.findUnique({ where: { username: body.username } });
    const ok = await verifyPassword(body.password, user?.passwordHash);
    if (!ok || !user) throw unauthorized('用户名或密码不正确');
    if (!user.isActive) throw forbidden('账号已停用，请联系管理员');
    const token = await signToken(user);
    setSessionCookie(reply, token);
    return { user: toCurrentUser(user), token };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (req) => ({ user: req.user }));

  app.post('/api/auth/password', { preHandler: authenticate, config: limit(10) }, async (req, reply) => {
    const body = changeBody.parse(req.body);
    const user = await db.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!(await verifyPassword(body.currentPassword, user.passwordHash))) throw badRequest('当前密码不正确');
    const updated = await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(body.newPassword) },
    });
    const token = await signToken(updated);
    setSessionCookie(reply, token);
    return { ok: true };
  });

  /** 分享弹窗选人用 */
  app.get('/api/users', { preHandler: authenticate }, async () => ({
    users: await db.user.findMany({
      where: { isActive: true },
      select: { id: true, username: true, displayName: true },
      orderBy: { username: 'asc' },
    }),
  }));
}
