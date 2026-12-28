import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { env } from './env.ts';
import { db } from './lib/db.ts';
import { HttpError } from './lib/errors.ts';
import { redis } from './lib/redis.ts';
import { adminUserRoutes } from './modules/auth/admin-routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { bridgeRoutes } from './modules/bridge/routes.ts';
import { engineRoutes } from './modules/engines/routes.ts';
import { fileRoutes } from './modules/files/routes.ts';
import { modelRoutes } from './modules/models/routes.ts';
import { runRoutes } from './modules/runs/routes.ts';
import { taskRoutes } from './modules/tasks/routes.ts';

export async function buildApp() {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie'] },
    // API 只在容器内网暴露，真实客户端 IP 由前面的 Nginx 写入
    trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    if (err instanceof ZodError)
      return reply.code(400).send({ error: 'bad_request', message: err.issues[0]?.message ?? '请求参数有误' });
    if (err.statusCode === 429) return reply.code(429).send({ error: 'rate_limited', message: '尝试过于频繁，请一分钟后再试' });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.code ?? 'bad_request', message: '请求格式有误' });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal', message: '服务器出错了，请稍后重试' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: '接口不存在' }));

  await app.register(cookie);
  await app.register(rateLimit, { global: false, redis, nameSpace: 'archflow-rl:' });
  await app.register(multipart, { limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 50, fields: 10 } });

  app.get('/api/health', async (_req, reply) => {
    const ok = (p: Promise<unknown>) => p.then(() => true, () => false);
    const [database, queue, worker] = await Promise.all([
      ok(db.$queryRaw`SELECT 1`),
      ok(redis.ping()),
      ok(fetch(`${env.WORKER_PY_URL}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok || Promise.reject())),
    ]);
    return reply.code(database && queue ? 200 : 503).send({ ok: database && queue, database, redis: queue, worker });
  });

  for (const routes of [authRoutes, taskRoutes, fileRoutes, runRoutes, engineRoutes, bridgeRoutes, modelRoutes, adminUserRoutes]) await app.register(routes);
  return app;
}
