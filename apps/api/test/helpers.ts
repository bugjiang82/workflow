import type { FastifyInstance, InjectOptions } from 'fastify';
import pg from 'pg';
import type { TaskDetail } from '@archflow/shared-types';
import { buildApp } from '../src/app.ts';
import { db } from '../src/lib/db.ts';
import { closeRedis, redis, startSubscriber } from '../src/lib/redis.ts';
import { migrate } from '../src/migrate.ts';
import { startRunWorker } from '../src/modules/runs/queue.ts';
import { seed } from '../src/seed.ts';

const PASSWORD = 'test-password-1';

export async function setup() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await c.end();
  await redis.flushdb();
  await migrate(process.env.DATABASE_URL!);
  await seed(PASSWORD);
  await startSubscriber();
  const app = await buildApp();
  const worker = startRunWorker();
  const login = async (username: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: PASSWORD } });
    if (r.statusCode !== 200) throw new Error(r.body);
    return new Client(app, r.json().token, r.json().user.id);
  };
  const [admin, zhang, li, wang] = await Promise.all(['admin', 'zhang', 'li', 'wang'].map(login));
  return {
    app,
    worker,
    admin: admin!,
    zhang: zhang!,
    li: li!,
    wang: wang!,
    teardown: async () => {
      await worker.close();
      await app.close();
      await db.$disconnect();
      await closeRedis();
    },
  };
}

export class Client {
  constructor(
    readonly app: FastifyInstance,
    readonly token: string,
    readonly id: string,
  ) {}

  req(method: InjectOptions['method'], url: string, payload?: object | string | Buffer, headers: Record<string, string> = {}) {
    return this.app.inject({ method, url, payload, headers: { authorization: `Bearer ${this.token}`, ...headers } });
  }
  get = (url: string, headers?: Record<string, string>) => this.req('GET', url, undefined, headers);
  del = (url: string) => this.req('DELETE', url);

  async createTask(body: object = {}): Promise<TaskDetail> {
    const r = await this.req('POST', '/api/tasks', { title: '滨江样板间', ...body });
    if (r.statusCode !== 201) throw new Error(r.body);
    return r.json().task;
  }
  upload(taskId: string, fileName = '红线图.dxf', content: string | Buffer = '0\nSECTION\n', stage = 'brief') {
    const b = '----archflowtest';
    const payload = Buffer.concat([
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: text/html\r\n\r\n`),
      Buffer.from(content),
      Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    return this.req('POST', `/api/tasks/${taskId}/artifacts?stage=${stage}`, payload, {
      'content-type': `multipart/form-data; boundary=${b}`,
    });
  }
  run(taskId: string, stage = 'cad_layout', engineId = 'dsh-local') {
    return this.req('POST', `/api/tasks/${taskId}/stages/${stage}/runs`, { engineId, prompt: '客厅朝南' });
  }
  share(taskId: string, shareMode: string, members: { userId: string; role: string }[] = []) {
    return this.req('PUT', `/api/tasks/${taskId}/sharing`, { shareMode, members });
  }
  async waitRun(taskId: string, runId: string) {
    for (let i = 0; i < 100; i++) {
      const run = (await this.get(`/api/tasks/${taskId}/runs`)).json().runs.find((r: { id: string }) => r.id === runId);
      if (['succeeded', 'failed'].includes(run.status)) return run;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('版本执行超时');
  }
}
