import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TaskSummary } from '@archflow/shared-types';
import { db } from '../src/lib/db.ts';
import { resolveStorage } from '../src/lib/storage.ts';
import { executeRun } from '../src/modules/runs/queue.ts';
import { purgeExpired } from '../src/modules/tasks/purge.ts';
import { setup, type Client } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof setup>>;
let admin: Client, zhang: Client, li: Client, wang: Client;
beforeAll(async () => {
  ctx = await setup();
  ({ admin, zhang, li, wang } = ctx);
});
afterAll(() => ctx?.teardown());

const listed = async (c: Client, scope: string, id: string) =>
  (await c.get(`/api/tasks?scope=${scope}`)).json().tasks.some((t: TaskSummary) => t.id === id);

describe('验收 1：只读分享', () => {
  it('wang 能看、能下载；编辑、运行、上传、删除均 403；复刻后归属 wang', async () => {
    const t = await zhang.createTask();
    const content = '0\nSECTION\n2\nHEADER\n';
    const artifact = (await zhang.upload(t.id, '红线图 A1.dxf', content)).json().artifacts[0];
    const run = (await zhang.run(t.id)).json().run;
    await zhang.waitRun(t.id, run.id);

    expect((await wang.get(`/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await wang.get(`/api/artifacts/${artifact.id}/download`)).statusCode).toBe(403);

    expect((await zhang.share(t.id, 'team_view')).statusCode).toBe(200);
    expect(await listed(wang, 'shared', t.id)).toBe(true);
    const detail = (await wang.get(`/api/tasks/${t.id}`)).json().task;
    expect(detail).toMatchObject({ access: 'viewer', can: { download: true, fork: true, edit: false, delete: false } });

    const dl = await wang.get(`/api/artifacts/${artifact.id}/download`);
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe(content);
    expect(dl.headers['content-disposition']).toContain(`attachment; filename=`);
    expect(dl.headers['content-disposition']).toContain(encodeURIComponent('红线图 A1.dxf'));

    for (const res of await Promise.all([
      wang.req('PATCH', `/api/tasks/${t.id}`, { title: 'x' }),
      wang.run(t.id),
      wang.upload(t.id),
      wang.share(t.id, 'team_edit'),
      wang.req('PATCH', `/api/artifacts/${artifact.id}`, { isSelected: true }),
      wang.req('PATCH', `/api/runs/${run.id}`, { isFinalized: true }),
      wang.del(`/api/artifacts/${artifact.id}`),
      wang.del(`/api/tasks/${t.id}`),
    ]))
      expect(res.statusCode).toBe(403);

    const fork = await wang.req('POST', `/api/tasks/${t.id}/fork`);
    expect(fork.statusCode).toBe(201);
    const ft = fork.json().task;
    expect(ft).toMatchObject({ access: 'owner', shareMode: 'private', forkedFromId: t.id, stageVersions: { cad_layout: 1 } });
    expect(ft.owner.id).toBe(wang.id);

    // 副本与来源互相独立：来源文件删掉也不影响副本
    const copied = (await wang.get(`/api/tasks/${ft.id}/artifacts`)).json().artifacts[0];
    expect(copied.id).not.toBe(artifact.id);
    await zhang.del(`/api/artifacts/${artifact.id}`);
    expect((await wang.get(`/api/artifacts/${copied.id}/download`)).body).toBe(content);
    expect((await zhang.get(`/api/tasks/${ft.id}`)).statusCode).toBe(403);
  });
});

describe('验收 2：协作编辑', () => {
  it('li 能编辑并产生 v2，v1 保留；DELETE 严格 403', async () => {
    const t = await zhang.createTask();
    await zhang.share(t.id, 'private', [{ userId: li.id, role: 'editor' }]);
    const v1 = (await zhang.run(t.id)).json().run;
    const v2 = (await li.run(t.id)).json().run;
    expect([v1.version, v2.version]).toEqual([1, 2]);
    expect(v2.triggeredBy.id).toBe(li.id);
    const runs = (await li.get(`/api/tasks/${t.id}/runs?stage=cad_layout`)).json().runs;
    expect(runs.map((r: { version: number }) => r.version)).toEqual([2, 1]);
    expect((await li.req('PATCH', `/api/tasks/${t.id}`, { title: '改名' })).statusCode).toBe(200);

    const file = (await li.upload(t.id)).json().artifacts[0];
    expect((await li.del(`/api/artifacts/${file.id}`)).statusCode).toBe(403); // 自己上传的也不行
    expect((await li.del(`/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await li.share(t.id, 'team_edit')).statusCode).toBe(403);
    expect((await li.req('PATCH', `/api/tasks/${t.id}`, { securityLevel: 'internal_only' })).statusCode).toBe(403);
    expect(await listed(zhang, 'mine', t.id)).toBe(true);
  });

  it('team_edit 下任何同事都能编辑但不能删除；个人授权优先于团队默认', async () => {
    const t = await zhang.createTask();
    await zhang.share(t.id, 'team_edit', [{ userId: wang.id, role: 'viewer' }]);
    expect((await li.run(t.id)).statusCode).toBe(201);
    expect((await li.del(`/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await wang.run(t.id)).statusCode).toBe(403);
  });

  it('并发运行时版本号连续且不重复', async () => {
    const t = await zhang.createTask({ shareMode: 'team_edit' });
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? li : zhang).run(t.id)));
    expect(res.map((r) => r.json().run.version).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('每个阶段只保留一个定稿', async () => {
    const t = await zhang.createTask();
    const a = (await zhang.run(t.id)).json().run;
    const b = (await zhang.run(t.id)).json().run;
    for (const r of [a, b]) {
      await zhang.waitRun(t.id, r.id);
      expect((await zhang.req('PATCH', `/api/runs/${r.id}`, { isFinalized: true })).statusCode).toBe(200);
    }
    const runs = (await zhang.get(`/api/tasks/${t.id}/runs`)).json().runs;
    expect(runs.filter((r: { isFinalized: boolean }) => r.isFinalized).map((r: { id: string }) => r.id)).toEqual([b.id]);
  });
});

describe('验收 3：删除与回收站', () => {
  it('只有 zhang 能删，删后只出现在 zhang 的回收站', async () => {
    const t = await zhang.createTask({ shareMode: 'team_edit' });
    const file = (await zhang.upload(t.id)).json().artifacts[0];
    for (const c of [li, wang, admin]) expect((await c.del(`/api/tasks/${t.id}`)).statusCode).toBe(403);
    expect((await zhang.del(`/api/tasks/${t.id}`)).statusCode).toBe(200);

    expect(await listed(zhang, 'trash', t.id)).toBe(true);
    expect(await listed(zhang, 'mine', t.id)).toBe(false);
    for (const c of [li, wang, admin]) {
      expect(await listed(c, 'trash', t.id)).toBe(false);
      expect(await listed(c, 'shared', t.id)).toBe(false);
      expect((await c.get(`/api/tasks/${t.id}`)).statusCode).toBe(403);
      expect((await c.get(`/api/artifacts/${file.id}/download`)).statusCode).toBe(403);
      expect((await c.req('POST', `/api/tasks/${t.id}/restore`)).statusCode).toBe(403);
      expect((await c.req('POST', `/api/tasks/${t.id}/fork`)).statusCode).toBe(403);
    }
    expect((await zhang.run(t.id)).statusCode).toBe(409); // 回收站内不可编辑
    expect((await zhang.req('POST', `/api/tasks/${t.id}/restore`)).statusCode).toBe(200);
    expect(await listed(li, 'shared', t.id)).toBe(true);
  });

  it('产物软删除可恢复，删除后其他人不能再下载', async () => {
    const t = await zhang.createTask({ shareMode: 'team_view' });
    const file = (await zhang.upload(t.id)).json().artifacts[0];
    expect((await zhang.del(`/api/artifacts/${file.id}`)).statusCode).toBe(200);
    expect((await li.get(`/api/artifacts/${file.id}/download`)).statusCode).toBe(404);
    expect((await zhang.get('/api/trash/artifacts')).json().artifacts.map((a: { id: string }) => a.id)).toContain(file.id);
    expect((await zhang.req('POST', `/api/artifacts/${file.id}/restore`)).statusCode).toBe(200);
    expect((await li.get(`/api/artifacts/${file.id}/download`)).statusCode).toBe(200);
  });

  it('满 30 天才彻底清除，连同磁盘文件；未到期的保留', async () => {
    const [old, recent] = [await zhang.createTask(), await zhang.createTask()];
    await zhang.upload(old.id);
    const { storagePath } = await db.artifact.findFirstOrThrow({ where: { taskId: old.id } });
    expect(existsSync(resolveStorage(storagePath))).toBe(true);
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    await db.task.update({ where: { id: old.id }, data: { deletedAt: daysAgo(31) } });
    await db.task.update({ where: { id: recent.id }, data: { deletedAt: daysAgo(29) } });
    expect(await purgeExpired()).toMatchObject({ tasks: 1 });
    expect(existsSync(resolveStorage(storagePath))).toBe(false);
    expect(await listed(zhang, 'trash', old.id)).toBe(false);
    expect(await listed(zhang, 'trash', recent.id)).toBe(true);
  });
});

describe('涉密硬隔离', () => {
  it('internal_only 下所有云端引擎 403，仅本地模型可用', async () => {
    const t = await zhang.createTask({ securityLevel: 'internal_only' });
    for (const [stage, engine] of [
      ['brief', 'dsh-gemini'], ['brief', 'claude-code'], ['brief', 'codex'], ['brief', 'coze'],
      ['render_image', 'site-image'], ['video_gen', 'site-video'],
    ] as const)
      expect((await zhang.run(t.id, stage, engine)).statusCode, engine).toBe(403);
    expect((await zhang.run(t.id, 'brief', 'dsh-local')).statusCode).toBe(201);
  });

  it('排队期间改为涉密，执行前仍会拦截', async () => {
    const t = await zhang.createTask();
    const run = await db.taskRun.create({
      data: { taskId: t.id, stage: 'brief', version: 1, triggeredById: zhang.id, engineId: 'dsh-gemini', inputParams: {} },
    });
    await zhang.req('PATCH', `/api/tasks/${t.id}`, { securityLevel: 'internal_only' });
    await executeRun(run.id);
    expect(await zhang.waitRun(t.id, run.id)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('涉密') });
  });

  it('复刻涉密项目后不能降级为普通项目', async () => {
    const t = await zhang.createTask({ securityLevel: 'internal_only', shareMode: 'team_view' });
    const ft = (await wang.req('POST', `/api/tasks/${t.id}/fork`)).json().task;
    expect(ft).toMatchObject({ securityLevel: 'internal_only', securityLocked: true });
    expect((await wang.req('PATCH', `/api/tasks/${ft.id}`, { securityLevel: 'standard' })).statusCode).toBe(403);
    expect((await zhang.req('PATCH', `/api/tasks/${t.id}`, { securityLevel: 'standard' })).statusCode).toBe(200);
  });
});

describe('管理员', () => {
  it('可查看、下载、复刻他人私有任务；未经授权不能编辑或改分享', async () => {
    const t = await zhang.createTask();
    const file = (await zhang.upload(t.id)).json().artifacts[0];
    expect(await listed(admin, 'shared', t.id)).toBe(true);
    expect((await admin.get(`/api/artifacts/${file.id}/download`)).statusCode).toBe(200);
    expect((await admin.run(t.id)).statusCode).toBe(403);
    expect((await admin.share(t.id, 'team_edit')).statusCode).toBe(403);
    expect((await admin.req('POST', `/api/tasks/${t.id}/fork`)).statusCode).toBe(201);
    await zhang.share(t.id, 'private', [{ userId: admin.id, role: 'editor' }]);
    expect((await admin.run(t.id)).statusCode).toBe(201);
    expect((await admin.del(`/api/tasks/${t.id}`)).statusCode).toBe(403);
  });
});

describe('登录与文件安全', () => {
  it('未登录访问任何业务接口都是 401', async () => {
    for (const url of ['/api/tasks', '/api/users', '/api/engines', '/api/trash/artifacts', '/api/artifacts/x/download', '/api/tasks/x/events'])
      expect((await ctx.app.inject({ url })).statusCode, url).toBe(401);
  });

  it('伪造令牌、停用账号、改密码后的旧令牌均失效', async () => {
    const parts = zhang.token.split('.');
    const forged = `${parts[0]}.${Buffer.from(JSON.stringify({ sub: admin.id, exp: 9e9 })).toString('base64url')}.${parts[2]}`;
    expect((await ctx.app.inject({ url: '/api/tasks', headers: { authorization: `Bearer ${forged}` } })).statusCode).toBe(401);

    const reg = await ctx.app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { username: 'zhao', displayName: '赵工', password: 'first-pass-1', role: 'admin' },
    });
    expect(reg.json().user.role).toBe('designer'); // 注册时夹带角色无效
    const headers = { authorization: `Bearer ${reg.json().token}` };
    await ctx.app.inject({
      method: 'POST', url: '/api/auth/password', headers,
      payload: { currentPassword: 'first-pass-1', newPassword: 'second-pass-2' },
    });
    expect((await ctx.app.inject({ url: '/api/tasks', headers })).statusCode).toBe(401);
    await db.user.update({ where: { username: 'zhao' }, data: { isActive: false } });
    const again = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'zhao', password: 'second-pass-2' } });
    expect(again.statusCode).toBe(403);
  });

  it('Cookie 登录态拒绝跨站写请求', async () => {
    const send = (origin: string) =>
      ctx.app.inject({
        method: 'POST', url: '/api/tasks', payload: { title: 'csrf' },
        headers: { cookie: `archflow_session=${zhang.token}`, origin, host: '192.168.0.200' },
      });
    expect((await send('http://evil.example')).statusCode).toBe(403);
    expect((await send('http://192.168.0.200')).statusCode).toBe(201);
  });

  it('连续输错密码会被限流', async () => {
    const codes = [];
    for (let i = 0; i < 12; i++)
      codes.push((await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nobody', password: 'x' } })).statusCode);
    expect(codes[0]).toBe(401);
    expect(codes.at(-1)).toBe(429);
  });

  it('上传：路径穿越被清洗，类型按扩展名判定，不支持的类型与超限文件被拒且不留残余', async () => {
    const t = await zhang.createTask();
    const a = (await zhang.upload(t.id, '../../../etc/平面.png', 'x')).json().artifacts[0];
    expect(a).toMatchObject({ fileName: '平面.png', mimeType: 'image/png', previewable: true });
    const row = await db.artifact.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.storagePath).toMatch(new RegExp(`^projects/${t.id}/01_brief/`));
    expect((await zhang.upload(t.id, 'x.html', '<script>')).statusCode).toBe(415);
    expect((await zhang.upload(t.id, 'x.svg', '<svg/>')).statusCode).toBe(415);
    expect((await zhang.upload(t.id, 'big.dwg', Buffer.alloc(1024 * 1024 + 1))).statusCode).toBe(413);
    expect((await zhang.get(`/api/tasks/${t.id}/artifacts`)).json().artifacts).toHaveLength(1);
    const dxf = (await zhang.upload(t.id, 'a.dxf')).json().artifacts[0];
    expect((await zhang.get(`/api/artifacts/${dxf.id}/preview`)).statusCode).toBe(400);
  });

  it('断点续传返回正确片段', async () => {
    const t = await zhang.createTask();
    const a = (await zhang.upload(t.id, 'a.txt', '0123456789')).json().artifacts[0];
    const url = `/api/artifacts/${a.id}/download`;
    expect(await zhang.get(url, { range: 'bytes=2-4' })).toMatchObject({ statusCode: 206, body: '234' });
    expect((await zhang.get(url, { range: 'bytes=-3' })).body).toBe('789');
    expect((await zhang.get(url, { range: 'bytes=50-' })).statusCode).toBe(416);
  });
});

describe('实时事件流', () => {
  it('推送执行过程；权限被收回后连接断开', async () => {
    const base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const t = await zhang.createTask({ shareMode: 'team_view' });
    const res = await fetch(`${base}/api/tasks/${t.id}/events`, { headers: { authorization: `Bearer ${wang.token}` } });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    let text = '';
    const done = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of res.body!) text += decoder.decode(chunk, { stream: true });
    })();
    const run = (await zhang.run(t.id)).json().run;
    await zhang.waitRun(t.id, run.id);
    await expect.poll(() => text).toContain('"status":"succeeded"');
    expect(text).toContain('"type":"run.event"');
    await zhang.share(t.id, 'private');
    await done; // 服务端主动关闭
    const length = text.length;
    await zhang.run(t.id);
    expect(text.length).toBe(length);
  });
});
