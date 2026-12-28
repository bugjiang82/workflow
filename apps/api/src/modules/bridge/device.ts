import { createHash, randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { BridgeDevice } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { unauthorized } from '../../lib/errors.ts';
import { redis } from '../../lib/redis.ts';
import { passwordStamp, toCurrentUser } from '../auth/session.ts';

declare module 'fastify' {
  interface FastifyRequest {
    device: BridgeDevice;
  }
}

const PREFIX = 'lwh_';
const PAIR_TTL_S = 30 * 60;
const pairKey = (code: string) => `archflow:pair:${hash(code)}`;
const hash = (v: string) => createHash('sha256').update(v).digest('hex');

/** 一次性绑定码，写进用户下载的小助手里，30 分钟内有效 */
export async function createPairCode(userId: string) {
  const code = randomBytes(24).toString('base64url');
  await redis.set(pairKey(code), userId, 'EX', PAIR_TTL_S);
  return code;
}

/** 用绑定码换取设备令牌。同一台电脑重新绑定会替换旧令牌 */
export async function pairDevice(code: string, info: { deviceName: string; platform: string }) {
  const userId = await redis.getdel(pairKey(code));
  const user = userId ? await db.user.findUnique({ where: { id: userId } }) : null;
  if (!user?.isActive) throw unauthorized('绑定码已失效，请在网页上重新下载小助手');
  const token = PREFIX + randomBytes(32).toString('base64url');
  const data = { ...info, tokenHash: hash(token), passwordStamp: passwordStamp(user.passwordHash) };
  await db.bridgeDevice.upsert({
    where: { userId_deviceName: { userId: user.id, deviceName: info.deviceName } },
    create: { ...data, userId: user.id },
    update: data,
  });
  return { token, displayName: user.displayName };
}

/** 小助手专用鉴权。设备令牌只能访问 /api/bridge/ 下的接口；账号停用、改密码或解除绑定后立即失效 */
export async function authenticateDevice(req: FastifyRequest) {
  const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  const device = token.startsWith(PREFIX) ? await db.bridgeDevice.findUnique({ where: { tokenHash: hash(token) }, include: { user: true } }) : null;
  if (!device?.user.isActive || device.passwordStamp !== passwordStamp(device.user.passwordHash))
    throw unauthorized('这台电脑的绑定已失效，请在网页上重新下载小助手');
  req.device = device;
  req.user = toCurrentUser(device.user);
}
