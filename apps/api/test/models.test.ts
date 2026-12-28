import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.ts';
import { open, seal } from '../src/lib/secret-box.ts';
import { addressProblem, normalizeBaseUrl } from '../src/modules/models/endpoint.ts';
import { setup, type Client } from './helpers.ts';

const KEY = 'sk-super-secret-value-123456';
const HTTPS = { 'x-forwarded-proto': 'https' };
const cloud = { name: 'DeepSeek', location: 'cloud', protocol: 'openai', baseUrl: 'https://8.8.8.8/v1', modelName: 'deepseek-chat' };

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
    for (const [method, url] of [['GET', ''], ['POST', ''], ['PUT', `/${id}`], ['PATCH', `/${id}`], ['DELETE', `/${id}`], ['POST', `/${id}/test`]] as const) {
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
    expect(normalizeBaseUrl('http://192.168.0.5:11434/v1/')).toBe('http://192.168.0.5:11434/v1');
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
    expect((await test(await make({ name: 'c', protocol: 'gemini', modelName: 'gem-x' }))).result.ok).toBe(true);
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
});
