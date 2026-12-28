import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { knownEfforts } from '@archflow/shared-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.ts';
import { open, seal } from '../src/lib/secret-box.ts';
import { complete } from '../src/modules/models/client.ts';
import { addressProblem, normalizeBaseUrl } from '../src/modules/models/endpoint.ts';
import { executeRun } from '../src/modules/runs/queue.ts';
import { setup, type Client } from './helpers.ts';

const KEY = 'sk-super-secret-value-123456';
const HTTPS = { 'x-forwarded-proto': 'https' };
const cloud = { name: 'DeepSeek', location: 'cloud', protocol: 'openai', baseUrl: 'https://8.8.8.8/v1', models: [{ id: 'deepseek-chat', efforts: null }] };

let ctx: Awaited<ReturnType<typeof setup>>;
let admin: Client, zhang: Client;
beforeAll(async () => {
  ctx = await setup();
  ({ admin, zhang } = ctx);
});
afterAll(() => ctx?.teardown());
beforeEach(() => db.modelConfig.deleteMany());

const create = (body: object = {}, headers: Record<string, string> = HTTPS) =>
  admin.req('POST', '/api/admin/models', { ...cloud, apiKey: KEY, ...body }, headers);

describe('模型配置权限', () => {
  it('非管理员 403，未登录 401', async () => {
    const id = (await create()).json().model.id;
    for (const [method, url] of [['GET', ''], ['POST', ''], ['PUT', `/${id}`], ['PATCH', `/${id}`], ['DELETE', `/${id}`], ['POST', `/${id}/test`], ['POST', '/available']] as const) {
      expect((await zhang.req(method, `/api/admin/models${url}`, method === 'GET' ? undefined : {}, HTTPS)).statusCode, method + url).toBe(403);
      expect((await ctx.app.inject({ method, url: `/api/admin/models${url}` })).statusCode).toBe(401);
    }
  });
});

describe('密钥保护', () => {
  it('所有接口都不返回密钥，数据库里是密文，且绑定到该条记录', async () => {
    const created = await create();
    expect(created.statusCode).toBe(201);
    const { id } = created.json().model;
    const list = await admin.get('/api/admin/models');
    const edited = await admin.req('PUT', `/api/admin/models/${id}`, { ...cloud, name: '改名' }, HTTPS);
    for (const r of [created, list, edited]) {
      expect(r.body).not.toContain(KEY);
      expect(r.body).not.toContain('apiKeyEnc');
      expect(r.headers['cache-control']).toBe('no-store');
    }
    expect(edited.json().model.hasApiKey).toBe(true);
    const row = await db.modelConfig.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(row)).not.toContain(KEY);
    expect(open(row.apiKeyEnc!, id)).toBe(KEY);
    expect(() => open(row.apiKeyEnc!, 'other-id')).toThrow();
    expect(seal(KEY, id)).not.toBe(row.apiKeyEnc);
  });

  it('未加密连接下拒收密钥，也不会留下记录', async () => {
    expect((await create({}, {})).statusCode).toBe(201); // inject 默认 localhost，视为本机开发
    await db.modelConfig.deleteMany();
    expect((await create({}, { host: '192.168.0.200' })).statusCode).toBe(426);
    expect(await db.modelConfig.count()).toBe(0);
    expect((await create({}, { host: '192.168.0.200', ...HTTPS })).statusCode).toBe(201);
  });

  it('更换服务器地址必须重填密钥；同一服务器改路径不需要', async () => {
    const { id } = (await create()).json().model;
    const put = (b: object) => admin.req('PUT', `/api/admin/models/${id}`, { ...cloud, ...b }, HTTPS);
    expect((await put({ baseUrl: 'https://1.1.1.1/v1' })).statusCode).toBe(400);
    expect((await put({ baseUrl: 'https://8.8.8.8/v2' })).statusCode).toBe(200);
    expect((await put({ baseUrl: 'https://1.1.1.1/v1', apiKey: 'sk-new' })).statusCode).toBe(200);
    expect((await put({ baseUrl: 'https://1.1.1.1/v1', apiKey: null })).json().model.hasApiKey).toBe(false);
  });

  it('地址中夹带账号或参数被拒绝', async () => {
    for (const baseUrl of ['https://u:p@8.8.8.8/v1', 'https://8.8.8.8/v1?key=abc', 'ftp://8.8.8.8', 'abc'])
      expect((await create({ baseUrl })).statusCode, baseUrl).toBe(400);
  });
});

describe('地址规则', () => {
  it('本地模型只能是内网地址；公网必须 https；本机与特殊地址禁用', () => {
    const ok = (ip: string, loc: 'local' | 'cloud', proto = 'https:') => addressProblem(ip, loc, proto) === null;
    for (const ip of ['192.168.0.50', '10.1.2.3', '172.31.0.1', 'fd00::1']) {
      expect(ok(ip, 'local', 'http:'), ip).toBe(true);
      expect(ok(ip, 'cloud', 'http:'), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2606:4700::1111']) {
      expect(ok(ip, 'local'), ip).toBe(false);
      expect(ok(ip, 'cloud', 'http:'), ip).toBe(false);
      expect(ok(ip, 'cloud'), ip).toBe(true);
    }
    for (const ip of ['127.0.0.1', '::1', '169.254.169.254', '0.0.0.0', '::ffff:10.0.0.1', '::ffff:7f00:1', 'fe80::1', '224.0.0.1'])
      expect(ok(ip, 'local') || ok(ip, 'cloud'), ip).toBe(false);
  });

  it('把公网地址标成本地模型会被拒绝', async () => {
    const r = await create({ location: 'local' });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain('公网');
  });

  it('去掉误贴的接口路径', () => {
    expect(normalizeBaseUrl('https://api.x.com/v1/chat/completions/')).toBe('https://api.x.com/v1');
    expect(normalizeBaseUrl('https://api.openai.com/v1/responses')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('https://api.openai.com/v1/models')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('http://192.168.0.5:11434/v1/')).toBe('http://192.168.0.5:11434/v1');
  });
});

describe('思考级别', () => {
  it('一个接口可开放多个模型；空、重复和不认识的级别被拒绝', async () => {
    const models = [{ id: 'gpt-6.2-sol', efforts: null }, { id: 'my-model', efforts: ['low', 'high'] }, { id: 'other', efforts: null }];
    const created = (await create({ models })).json().model;
    // 没存级别的按对照表补上
    expect(created.models).toEqual([{ id: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, models[1], models[2]]);
    const edited = await admin.req('PUT', `/api/admin/models/${created.id}`, { ...cloud, models: [models[1]] }, HTTPS);
    expect(edited.json().model.models).toEqual([models[1]]);
    for (const bad of [[], [models[2], models[2]], [{ id: 'x', efforts: ['ultra'] }], [{ id: ' ', efforts: null }]])
      expect((await create({ name: 'x', models: bad })).statusCode, JSON.stringify(bad)).toBe(400);
  });

  it('按型号查支持的级别，带日期的快照与本体一致，不认识的返回空', () => {
    expect(knownEfforts('openai', 'gpt-6.2-sol')).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(knownEfforts('openai', 'gpt-5.5-2026-04-23')).toEqual(knownEfforts('openai', 'gpt-5.5'));
    expect(knownEfforts('openai', 'gpt-5.5')).toContain('none');
    expect(knownEfforts('anthropic', 'claude-opus-4-5-20251101')).toEqual(['low', 'medium', 'high']);
    expect(knownEfforts('anthropic', 'claude-opus-5-6')).toContain('max');
    expect(knownEfforts('gemini', 'models/gemini-3-pro-preview')).toEqual(['low', 'high']);
    for (const id of ['gpt-99', 'qwen3:32b', 'gpt-5.5-pro', '']) expect(knownEfforts('openai', id), id).toBe(null);
  });
});

/** 没有内网网卡的环境可用 TEST_LAN_IP 指定一个本机可监听的内网地址 */
const lan = process.env.TEST_LAN_IP ?? Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal && addressProblem(i.address, 'local', 'http:') === null)?.address;

describe.skipIf(!lan)('连接测试（真实 HTTP）', () => {
  let server: http.Server;
  let base = '';
  let seen: { url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  let reply = (_: http.IncomingMessage, res: http.ServerResponse) => void res.end();
  const json = (status: number, body: unknown, headers = {}) => (_: unknown, res: http.ServerResponse) =>
    void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c)).on('end', () => {
        seen.push({ url: req.url, headers: req.headers, body });
        reply(req, res);
      });
    });
    await new Promise<void>((r) => server.listen(0, lan, r));
    base = `http://${lan}:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());
  beforeEach(() => void (seen = []));

  const make = async (b: object) => (await create({ location: 'cloud', baseUrl: base, ...b })).json().model.id as string;
  const test = async (id: string) => (await admin.req('POST', `/api/admin/models/${id}/test`)).json();

  it('三种接口类型的路径、鉴权头与解析', async () => {
    reply = json(200, { choices: [{ message: { content: 'OK' } }] });
    expect((await test(await make({ name: 'a', baseUrl: `${base}/v1` }))).result.ok).toBe(true);
    expect(seen.at(-1)).toMatchObject({ url: '/v1/chat/completions', headers: { authorization: `Bearer ${KEY}` } });

    reply = json(200, { content: [{ type: 'text', text: 'OK' }] });
    expect((await test(await make({ name: 'b', protocol: 'anthropic' }))).result.ok).toBe(true);
    expect(seen.at(-1)).toMatchObject({ url: '/v1/messages', headers: { 'x-api-key': KEY } });

    reply = json(200, { candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    expect((await test(await make({ name: 'c', protocol: 'gemini', models: [{ id: 'gem-x', efforts: null }] }))).result.ok).toBe(true);
    expect(seen.at(-1)).toMatchObject({ url: '/v1beta/models/gem-x:generateContent', headers: { 'x-goog-api-key': KEY } });
  });

  it('上游报错回显密钥时，不会带到结果、数据库或页面', async () => {
    reply = json(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
    const r = await test(await make({}));
    expect(r.result).toEqual({ ok: false, message: '密钥无效，或没有使用这个模型的权限' });
    expect(JSON.stringify([r, await db.modelConfig.findMany()])).not.toContain(KEY);
  });

  it('不跟随跳转，密钥不会被带到别的站点', async () => {
    reply = json(302, {}, { location: `${base}/steal` });
    expect((await test(await make({}))).result.ok).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('域名保存后改指向其他地址，连接时仍会拦截', async () => {
    const id = await make({ location: 'local' });
    await db.modelConfig.update({ where: { id }, data: { baseUrl: `http://localhost:${new URL(base).port}/v1` } });
    const r = await test(id);
    expect(r.result.ok).toBe(false);
    expect(seen).toHaveLength(0);
  });

  it('服务未启动时给出可操作的说明', async () => {
    const r = await test(await make({ baseUrl: `http://${lan}:1` }));
    expect(r.result.message).toContain('连接被拒绝');
  });

  it('思考级别按各家的参数名发送，没选就不发', async () => {
    const call = { id: 'x', location: 'cloud', baseUrl: base, apiKeyEnc: null, modelName: 'm' } as const;
    reply = json(200, { choices: [{ message: { content: 'OK' } }] });
    await complete({ ...call, protocol: 'openai', reasoningEffort: 'xhigh' }, '');
    expect(JSON.parse(seen.at(-1)!.body).reasoning_effort).toBe('xhigh');
    await complete({ ...call, protocol: 'openai', reasoningEffort: null }, '');
    expect(JSON.parse(seen.at(-1)!.body)).not.toHaveProperty('reasoning_effort');
    reply = json(200, { content: [] });
    await complete({ ...call, protocol: 'anthropic', reasoningEffort: 'low' }, '');
    expect(JSON.parse(seen.at(-1)!.body).output_config).toEqual({ effort: 'low' });
    reply = json(200, { candidates: [{ content: { parts: [] } }] });
    await complete({ ...call, protocol: 'gemini', reasoningEffort: 'high' }, '');
    expect(JSON.parse(seen.at(-1)!.body).generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'high' } });
  });

  it('测试连接会逐个测开放的模型，并指出哪个没通过', async () => {
    const id = await make({ baseUrl: `${base}/v1`, models: ['a', 'b', 'c'].map((m) => ({ id: m, efforts: null })) });
    reply = json(200, { choices: [{ message: { content: 'OK' } }] });
    expect((await test(id)).result).toMatchObject({ ok: true, message: expect.stringContaining('3 个模型都连接正常') });
    reply = (_, res) => (JSON.parse(seen.at(-1)!.body).model === 'b' ? json(404, { error: { code: 'model_not_found' } }) : json(200, { choices: [] }))(_, res);
    const r = (await test(id)).result;
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining('b：模型名称不正确') });
  });

  it('报错说明指出是地址、模型还是思考级别的问题', async () => {
    const call = { id: 'x', location: 'cloud', protocol: 'openai', baseUrl: `${base}/v1`, apiKeyEnc: null, modelName: 'm', reasoningEffort: 'max' } as const;
    const message = (status: number, error: object) => ((reply = json(status, { error })), complete(call, '').then(() => '', (e: Error) => e.message));
    expect(await message(404, { message: 'Invalid URL (POST /v1/responses/chat/completions)' })).toContain('接口地址不正确');
    expect(await message(404, { code: 'model_not_found', message: `no access ${KEY}` })).toBe('模型名称不正确，或密钥没有使用这个模型的权限');
    expect(await message(400, { param: 'reasoning_effort' })).toContain('不支持所选的思考级别');
    expect(await message(404, {})).toContain('接口地址或模型名称不正确');
  });

  describe('获取模型列表', () => {
    const list = (body: object = {}, headers: Record<string, string> = HTTPS) =>
      admin.req('POST', '/api/admin/models/available', { location: 'cloud', protocol: 'openai', baseUrl: `${base}/v1`, apiKey: KEY, ...body }, headers);

    it('OpenAI：新的在前，去掉不能对话的，并给出思考级别', async () => {
      const rows = ['gpt-5.5', 'text-embedding-3-small', 'gpt-image-1', 'whisper-1', 'gpt-5.5-pro', 'gpt-4o-transcribe', 'sora-2', 'omni-moderation-latest', 'gpt-6.2-sol', 'qwen-new'];
      reply = json(200, { object: 'list', data: rows.map((id, created) => ({ id, created: created + 1, object: 'model' })) });
      const r = await list({ baseUrl: `${base}/v1/responses` });
      expect(seen.at(-1)).toMatchObject({ url: '/v1/models', body: '', headers: { authorization: `Bearer ${KEY}` } });
      expect(r.json().models).toEqual([
        { id: 'qwen-new', name: null, efforts: null },
        { id: 'gpt-6.2-sol', name: null, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
        { id: 'gpt-5.5', name: null, efforts: ['none', 'low', 'medium', 'high', 'xhigh'] },
      ]);
      expect(r.body).not.toContain(KEY);
      expect(await db.modelConfig.count()).toBe(0);
    });

    it('Claude、DeepSeek 以接口返回的级别为准；Gemini 只留能生成内容的', async () => {
      const yes = { supported: true }, no = { supported: false };
      reply = json(200, { data: [{ id: 'claude-new', display_name: 'Claude New', capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, max: no, xhigh: null } } }, { id: 'claude-old', capabilities: { effort: { supported: false, low: no } } }] });
      expect((await list({ protocol: 'anthropic', baseUrl: base })).json().models).toEqual([
        { id: 'claude-new', name: 'Claude New', efforts: ['low', 'medium', 'high'] }, { id: 'claude-old', name: null, efforts: [] },
      ]);
      expect(seen.at(-1)).toMatchObject({ url: '/v1/models?limit=1000', headers: { 'x-api-key': KEY } });

      reply = json(200, { data: [{ id: 'deepseek-x', name: 'X', effort: { supported_levels: ['low', 'high', 'max'] } }] });
      expect((await list()).json().models[0].efforts).toEqual(['low', 'high', 'max']);

      reply = json(200, { models: [{ name: 'models/gemini-4-carbon', displayName: 'Carbon', supportedGenerationMethods: ['generateContent'] }, { name: 'models/aqa', supportedGenerationMethods: ['generateAnswer'] }] });
      expect((await list({ protocol: 'gemini', baseUrl: base })).json().models).toEqual([{ id: 'gemini-4-carbon', name: 'Carbon', efforts: ['low', 'medium', 'high'] }]);
      expect(seen.at(-1)).toMatchObject({ url: '/v1beta/models?pageSize=1000', headers: { 'x-goog-api-key': KEY } });
    });

    it('编辑时可用已保存的密钥，但不会发往别的服务器', async () => {
      reply = json(200, { data: [{ id: 'm1' }] });
      const id = await make({ baseUrl: `${base}/v1` });
      expect((await list({ apiKey: undefined, id })).json().models).toHaveLength(1);
      expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
      seen = [];
      await db.modelConfig.update({ where: { id }, data: { baseUrl: 'https://8.8.8.8/v1' } });
      expect((await list({ apiKey: undefined, id })).statusCode).toBe(400);
      expect(seen).toHaveLength(0);
    });

    it('未加密时拒收密钥；上游报错不回显密钥；没有列表时提示手动填写', async () => {
      expect((await list({}, { host: '192.168.0.200' })).statusCode).toBe(426);
      expect(seen).toHaveLength(0);
      reply = json(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
      const r = await list();
      expect(r.statusCode).toBe(400);
      expect(r.json().message).toContain('密钥无效');
      expect(r.body).not.toContain(KEY);
      reply = json(404, {});
      expect((await list()).json().message).toContain('手动填写');
    });
  });

  describe('用所选模型在服务器上执行', () => {
    const start = (taskId: string, body: object, stage = 'brief') => zhang.req('POST', `/api/tasks/${taskId}/stages/${stage}/runs`, body);

    const pick = (modelId: string) => ({ modelId, modelName: 'deepseek-chat' });

    it('把项目资料和要求发给模型，文字结果存为版本，并带入下一版', async () => {
      const id = await make({ name: '云端甲', baseUrl: `${base}/v1`, models: [{ id: 'gpt-6.2-sol', efforts: null }, { id: 'deepseek-chat', efforts: null }] });
      const t = await zhang.createTask({ title: '滨江样板间' });
      await zhang.upload(t.id, '任务书.txt', '层高 2.9 米');
      await zhang.upload(t.id, '红线图.dxf');
      reply = json(200, { choices: [{ message: { content: ' 摘要第一版 ' } }] });
      const first = await start(t.id, { engineId: 'dsh-gemini', model: { modelId: id, modelName: 'gpt-6.2-sol', reasoningEffort: 'low' }, prompt: '提炼摘要' });
      expect(first.statusCode).toBe(201);
      expect(await zhang.waitRun(t.id, first.json().run.id)).toMatchObject({ status: 'succeeded', outputSummary: { text: '摘要第一版', model: 'gpt-6.2-sol' } });
      const sent = JSON.parse(seen.at(-1)!.body);
      expect(sent).toMatchObject({ model: 'gpt-6.2-sol', reasoning_effort: 'low' });
      for (const part of ['滨江样板间', '层高 2.9 米', '红线图.dxf', '提炼摘要']) expect(sent.messages[0].content).toContain(part);

      const next = await start(t.id, { engineId: 'dsh-gemini', model: pick(id), prompt: '布局建议' }, 'cad_layout');
      await zhang.waitRun(t.id, next.json().run.id);
      expect(JSON.parse(seen.at(-1)!.body).messages[0].content).toContain('摘要第一版');
    });

    it('模型报错时版本记为失败，不含密钥', async () => {
      const id = await make({ baseUrl: `${base}/v1` });
      const t = await zhang.createTask();
      reply = json(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
      const run = await zhang.waitRun(t.id, (await start(t.id, { engineId: 'dsh-gemini', model: pick(id) })).json().run.id);
      expect(run).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('密钥无效') });
      expect(JSON.stringify(run)).not.toContain(KEY);
    });

    it('涉密项目用不了云端模型，也不能借本地引擎绕过；内网模型可用', async () => {
      const cloudId = await make({ name: '云', baseUrl: `${base}/v1` });
      const localId = await make({ name: '内网', location: 'local', baseUrl: `${base}/v1` });
      const t = await zhang.createTask({ securityLevel: 'internal_only' });
      expect((await start(t.id, { engineId: 'dsh-gemini', model: pick(cloudId) })).statusCode).toBe(403);
      expect((await start(t.id, { engineId: 'dsh-local', model: pick(cloudId) })).statusCode).toBe(403);
      reply = json(200, { choices: [{ message: { content: '好' } }] });
      const ok = await start(t.id, { engineId: 'dsh-local', model: pick(localId) });
      expect((await zhang.waitRun(t.id, ok.json().run.id)).status).toBe('succeeded');
      expect(seen).toHaveLength(1);

      // 排队期间模型被改成云端，执行前仍会拦截
      const run = await db.taskRun.create({ data: { taskId: t.id, stage: 'brief', version: 9, triggeredById: zhang.id, engineId: 'dsh-local', inputParams: pick(cloudId) } });
      await executeRun(run.id);
      expect((await zhang.waitRun(t.id, run.id)).status).toBe('failed');
      expect(seen).toHaveLength(1);
    });

    it('停用的模型和自己的电脑暂不能执行；设计师只看到模型名称和位置', async () => {
      const id = await make({ name: '甲', baseUrl: `${base}/v1` });
      const t = await zhang.createTask();
      expect((await start(t.id, { engineId: 'codex' })).statusCode).toBe(409);
      expect((await start(t.id, { engineId: 'claude-code', model: pick(id) })).statusCode).toBe(409);
      expect((await start(t.id, { engineId: 'coze', model: pick(id) })).statusCode).toBe(400);
      const list = await zhang.get('/api/engines');
      expect(list.json().models).toEqual([{ id, name: '甲', location: 'cloud', models: [{ id: 'deepseek-chat', efforts: null }] }]);
      // 没开放的模型、不支持的级别
      expect((await start(t.id, { engineId: 'dsh-gemini', model: { ...pick(id), modelName: 'gpt-x' } })).statusCode).toBe(409);
      expect((await start(t.id, { engineId: 'dsh-gemini', model: { ...pick(id), reasoningEffort: 'high' } })).statusCode).toBe(400);
      expect(list.json().engines.find((e: { key: string }) => e.key === 'codex').kind).toBe('desktop');
      await admin.req('PATCH', `/api/admin/models/${id}`, { isEnabled: false });
      expect((await start(t.id, { engineId: 'dsh-gemini', model: pick(id) })).statusCode).toBe(409);
      expect((await zhang.get('/api/engines')).json().models).toEqual([]);
      expect(await db.taskRun.count({ where: { taskId: t.id } })).toBe(0);
    });
  });
});
