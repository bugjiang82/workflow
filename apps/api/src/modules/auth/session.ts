import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import type { CurrentUser } from '@archflow/shared-types';
import { env } from '../../env.ts';
import type { User } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { forbidden, unauthorized } from '../../lib/errors.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: CurrentUser;
  }
}

export const COOKIE = 'archflow_session';
const secret = new TextEncoder().encode(env.JWT_SECRET);

/** 令牌里带上密码指纹：改密码或重置密码后，旧令牌立即失效 */
export const passwordStamp = (hash: string) => createHash('sha256').update(hash).digest('base64url').slice(0, 16);

export const toCurrentUser = (u: User): CurrentUser => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  email: u.email,
  role: u.role,
});

export const signToken = (user: User) =>
  new SignJWT({ pv: passwordStamp(user.passwordHash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_TTL_HOURS}h`)
    .sign(secret);

export const setSessionCookie = (reply: FastifyReply, token: string) =>
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    maxAge: env.JWT_TTL_HOURS * 3600,
  });

export const clearSessionCookie = (reply: FastifyReply) => reply.clearCookie(COOKIE, { path: '/' });

export async function verifyToken(token: string): Promise<User | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    const user = await db.user.findUnique({ where: { id: payload.sub! } });
    if (!user?.isActive || payload.pv !== passwordStamp(user.passwordHash)) return null;
    return user;
  } catch {
    return null;
  }
}

/** 使用 Cookie 登录态的写请求必须来自本站页面 */
function assertSameOrigin(req: FastifyRequest) {
  const origin = req.headers.origin;
  if (!origin || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (!URL.canParse(origin) || new URL(origin).host !== host) throw forbidden('请求来源不被允许');
}

/** 放在 authenticate 之后使用 */
export async function requireAdmin(req: FastifyRequest) {
  if (req.user.role !== 'admin') throw forbidden('只有系统管理员可以访问');
}

export async function authenticate(req: FastifyRequest) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!bearer) assertSameOrigin(req);
  const token = bearer ?? req.cookies[COOKIE];
  const user = token ? await verifyToken(token) : null;
  if (!user) throw unauthorized('登录已失效，请重新登录');
  req.user = toCurrentUser(user);
}
