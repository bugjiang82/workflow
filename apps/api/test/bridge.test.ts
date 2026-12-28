import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BridgeTask } from '@archflow/shared-types';
import { env } from '../src/env.ts';
import { db } from '../src/lib/db.ts';
import { expireDesktopRuns } from '../src/modules/tasks/purge.ts';
import { Client, setup } from './helpers.ts';

const HTTPS = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'example.test' };
const status = { appVersion: '0.1.0', codexReady: true, suConnected: true, suVersion: 'SketchUp 2027' };
let ctx: Awaited<ReturnType<typeof setup>>;
let zhang: Client, li: Client;

beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'helper-'));
  writeFileSync(path.join(dir, 'h.exe'), 'MZ-program');
  writeFileSync(path.join(dir, 'c.crt'), 'CERT');
  Object.assign(env, { HELPER_EXE: path.join(dir, 'h.exe'), HTTPS_CERT_FILE: path.join(dir, 'c.crt') });
  ctx = await setup();
  ({ zhang, li } = ctx);
});
afterAll(() => ctx?.teardown());
beforeEach(async () => {
  await db.taskRun.deleteMany();
  await db.bridgeDevice.deleteMany();
});

/** 按小助手的方式拆出附在程序末尾的绑定信息 */
async function download(c: Client) {
  const b = (await c.req('POST', '/api/bridge/helper', undefined, HTTPS)).rawPayload;
  const magic = 'LIUWEI-HELPER-1';
  expect(b.subarray(-magic.length).toString()).toBe(magic);
  const end = b.length - magic.length - 4;
  const start = end - b.readUInt32LE(end);
  expect(b.subarray(0, start).toString()).toBe('MZ-program');
  return JSON.parse(b.subarray(start, end).toString()) as { server: string; cert: string; code: string };
}
const pair = (code: string, deviceName = 'DESK') => ctx.app.inject({ method: 'POST', url: '/api/bridge/pair', payload: { code, deviceName, platform: 'windows' } });
async function bind(c: Client, name?: string) {
  const device = new Client(ctx.app, (await pair((await download(c)).code, name)).json().token, c.id);
  return Object.assign(device, {
    sync: async (active: string[] = []) => (await device.req('POST', '/api/bridge/sync', { ...status, active })).json() as { task: BridgeTask | null; cancelled: string[] },
    push: (runId: string, fileName = '模型.skp') => {
      const b = 'x1';
      return device.req('POST', `/api/bridge/runs/${runId}/files`, `--${b}\r\nContent-Disposition: form-data; name="files"; filename="${fileName}"\r\n\r\nDATA\r\n--${b}--\r\n`, { 'content-type': `multipart/form-data; boundary=${b}` });
    },
    finish: (runId: string, body: object = {}) => device.req('POST', `/api/bridge/runs/${runId}/finish`, body),
  });
}
const start = (c: Client, taskId: string, engineId = 'codex', stage = 'su_model') =>
  c.req('POST', `/api/tasks/${taskId}/stages/${stage}/runs`, { engineId, prompt: '层高三米', params: { mode: 'cad', floorHeight: 3000 } });
const runOf = (id: string) => db.taskRun.findUniqueOrThrow({ where: { id } });

describe('绑定电脑', () => {
  it('下载的程序带服务器地址、证书和一次性绑定码', async () => {
    const b = await download(zhang);
    expect(b).toMatchObject({ server: 'https://example.test', cert: 'CERT' });
    expect((await pair(b.code)).statusCode).toBe(200);
    expect((await pair(b.code)).statusCode).toBe(401);
    expect((await pair('guess')).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/bridge/helper', headers: HTTPS })).statusCode).toBe(401);
    // 不加密的地址不下发绑定码
    expect((await zhang.req('POST', '/api/bridge/helper', undefined, { host: 'example.test' })).statusCode).toBe(426);
  });

  it('令牌只存哈希，只能用于小助手接口；网页登录态也不能冒充设备', async () => {
    const d = await bind(zhang);
    expect(JSON.stringify(await db.bridgeDevice.findMany())).not.toContain(d.token);
    expect(JSON.stringify((await zhang.get('/api/bridge/devices')).json())).not.toMatch(/token|passwordStamp/i);
    for (const url of ['/api/tasks', '/api/auth/me', '/api/bridge/devices']) expect((await d.get(url)).statusCode, url).toBe(401);
    expect((await zhang.req('POST', '/api/bridge/sync', { ...status, active: [] })).statusCode).toBe(401);
  });

  it('解除绑定、停用账号、改密码后令牌立即失效', async () => {
    const sync = async (d: Client) => (await d.req('POST', '/api/bridge/sync', { ...status, active: [] })).statusCode;
    const d = await bind(li);
    expect(await sync(d)).toBe(200);
    await db.user.update({ where: { id: li.id }, data: { isActive: false } });
    expect(await sync(d)).toBe(401);
    await db.user.update({ where: { id: li.id }, data: { isActive: true } });
    const { passwordHash } = await db.user.findUniqueOrThrow({ where: { id: li.id } });
    await db.user.update({ where: { id: li.id }, data: { passwordHash: 'changed' } });
    expect(await sync(d)).toBe(401);
    await db.user.update({ where: { id: li.id }, data: { passwordHash } });
    const [device] = (await li.get('/api/bridge/devices')).json().devices;
    expect(device).toMatchObject({ deviceName: 'DESK', online: true, codexReady: true, suConnected: true, suVersion: 'SketchUp 2027' });
    expect((await zhang.del(`/api/bridge/devices/${device.id}`)).statusCode).toBe(404);
    expect((await li.del(`/api/bridge/devices/${device.id}`)).statusCode).toBe(200);
    expect(await sync(d)).toBe(401);
  });
});

describe('在自己的电脑上执行', () => {
  it('没有绑定电脑、阶段没接入、涉密项目都不能运行', async () => {
    const t = await zhang.createTask();
    expect((await start(zhang, t.id)).json().message).toContain('还没有连接你的电脑');
    await bind(zhang);
    expect((await start(zhang, t.id, 'claude-code', 'cad_layout')).statusCode).toBe(409);
    expect((await start(zhang, t.id, 'codex', 'brief')).statusCode).toBe(409);
    const s = await zhang.createTask({ securityLevel: 'internal_only' });
    expect((await start(zhang, s.id)).statusCode).toBe(403);
    expect(await db.taskRun.count()).toBe(0);
  });

  it('领取、下载资料、上传成果、完成', async () => {
    const t = await zhang.createTask();
    const plan = (await zhang.upload(t.id, '平面.dxf', 'PLAN', 'cad_layout')).json().artifacts[0];
    const render = (await zhang.upload(t.id, '效果图.png', 'IMG', 'render_image')).json().artifacts[0];
    const d = await bind(zhang);
    const created = (await start(zhang, t.id)).json().run;
    expect(created.status).toBe('waiting_bridge');

    const { task } = await d.sync();
    expect(task).toMatchObject({ runId: created.id, title: '滨江样板间', prompt: '层高三米', params: { mode: 'cad', floorHeight: 3000 } });
    // 按 CAD 建模不带效果图
    expect(task!.files.map((f) => f.fileName)).toEqual(['平面.dxf']);
    expect((await runOf(created.id)).status).toBe('running');
    // 回应丢失时重新下发；已在处理的不重复下发
    expect((await d.sync()).task?.runId).toBe(created.id);
    expect((await d.sync([created.id])).task).toBeNull();

    const base = `/api/bridge/runs/${created.id}`;
    expect((await d.get(`${base}/files/${plan.id}`)).body).toBe('PLAN');
    expect((await d.get(`${base}/files/${render.id}`)).statusCode).toBe(404);
    expect((await d.req('POST', `${base}/log`, { message: '正在建模' })).statusCode).toBe(200);
    expect((await d.finish(created.id)).statusCode).toBe(409); // 没有成果
    expect((await d.push(created.id, '木马.exe')).statusCode).toBe(415);
    const [skp] = (await d.push(created.id)).json().artifacts;
    expect(skp).toMatchObject({ runId: created.id, stage: 'su_model', fileName: '模型.skp' });
    expect((await d.finish(created.id, { summary: '建好了' })).statusCode).toBe(200);
    expect(await runOf(created.id)).toMatchObject({ status: 'succeeded', outputSummary: { text: '建好了', model: 'Codex' } });
    expect((await d.push(created.id)).statusCode).toBe(409); // 结束后不能再改
    // 下一版带上这次的模型
    await start(zhang, t.id);
    expect((await d.sync()).task?.files.map((f) => f.fileName)).toEqual(['平面.dxf', '模型.skp']);
  });

  it('只领取本人发起的任务，别人的设备碰不到', async () => {
    const t = await zhang.createTask();
    await zhang.share(t.id, 'team_edit');
    const [mine, other] = [await bind(zhang), await bind(li)];
    const { id } = (await start(zhang, t.id)).json().run;
    expect((await other.sync()).task).toBeNull();
    // 本人的两台电脑同时来领，只有一台领到
    const second = await bind(zhang, 'LAPTOP');
    const got = await Promise.all([mine.sync(), second.sync()]);
    expect(got.filter((r) => r.task)).toHaveLength(1);
    const loser = got[0]!.task ? second : mine;
    for (const d of [other, loser]) {
      expect((await d.push(id)).statusCode).toBe(404);
      expect((await d.finish(id, { failure: 'x' })).statusCode).toBe(404);
    }
  });

  it('取消后小助手得知并停止；别人不能取消只读任务', async () => {
    const t = await zhang.createTask();
    const d = await bind(zhang);
    const { id } = (await start(zhang, t.id)).json().run;
    await d.sync();
    expect((await li.req('POST', `/api/runs/${id}/cancel`)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await zhang.req('POST', `/api/runs/${id}/cancel`)).statusCode).toBe(200);
    expect((await d.sync([id])).cancelled).toEqual([id]);
    expect((await d.push(id)).statusCode).toBe(409);
    expect((await zhang.req('POST', `/api/runs/${id}/cancel`)).statusCode).toBe(409);
    expect((await runOf(id)).status).toBe('cancelled');
  });

  it('排队或执行期间改为涉密、收回权限，资料不再下发，成果不再接收', async () => {
    const t = await zhang.createTask();
    const plan = (await zhang.upload(t.id, '平面.dxf', 'PLAN', 'cad_layout')).json().artifacts[0];
    const d = await bind(zhang);
    const first = (await start(zhang, t.id)).json().run.id;
    await d.sync();
    await db.task.update({ where: { id: t.id }, data: { securityLevel: 'internal_only' } });
    expect((await d.get(`/api/bridge/runs/${first}/files/${plan.id}`)).statusCode).toBe(403);
    expect((await d.push(first)).statusCode).toBe(403);
    await zhang.req('POST', `/api/runs/${first}/cancel`);
    const queued = await db.taskRun.create({ data: { taskId: t.id, stage: 'su_model', version: 9, engineId: 'codex', status: 'waiting_bridge', triggeredById: zhang.id, inputParams: {} } });
    expect((await d.sync()).task).toBeNull();
    expect(await runOf(queued.id)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('涉密') });

    const shared = await li.createTask();
    await li.share(shared.id, 'team_edit');
    const run = (await start(zhang, shared.id)).json().run.id;
    await li.share(shared.id, 'private');
    expect((await d.sync()).task).toBeNull();
    expect((await runOf(run)).status).toBe('failed');
  });

  it('超过一天没完成的自动结束', async () => {
    const t = await zhang.createTask();
    await bind(zhang);
    const { id } = (await start(zhang, t.id)).json().run;
    expect(await expireDesktopRuns()).toBe(0);
    expect(await expireDesktopRuns(new Date(Date.now() + 86_500_000))).toBe(1);
    expect((await runOf(id)).status).toBe('failed');
  });
});
