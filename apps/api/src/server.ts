import { buildApp } from './app.ts';
import { env } from './env.ts';
import { db } from './lib/db.ts';
import { closeRedis, startSubscriber } from './lib/redis.ts';
import { startRunWorker } from './modules/runs/queue.ts';
import { startPurgeJob } from './modules/tasks/purge.ts';

const app = await buildApp();
await startSubscriber();
const runWorker = startRunWorker();
const purge = await startPurgeJob((m) => app.log.info(m));
runWorker.on('error', (e) => app.log.error(e));
await app.listen({ host: env.HOST, port: env.PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    // SSE 长连接会让 close 一直等待，超时后强制退出
    setTimeout(() => process.exit(0), 8000).unref();
    app.server.closeAllConnections();
    await Promise.allSettled([app.close(), runWorker.close(), purge.worker.close()]);
    await db.$disconnect();
    await closeRedis();
    process.exit(0);
  });
