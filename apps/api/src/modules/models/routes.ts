import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MODEL_LOCATIONS, MODEL_PROTOCOLS, REASONING_EFFORTS, type ModelConfigDto } from '@archflow/shared-types';
import { env } from '../../env.ts';
import type { ModelConfig, Prisma } from '../../generated/prisma/client.ts';
import { db } from '../../lib/db.ts';
import { HttpError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { newId } from '../../lib/id.ts';
import { seal } from '../../lib/secret-box.ts';
import { authenticate, requireAdmin } from '../auth/session.ts';
import { choicesOf, listModels, openKey, testModel } from './client.ts';
import { EndpointError, assertEndpoint, normalizeBaseUrl } from './endpoint.ts';

const apiKey = z.string().trim().min(1).max(1024).regex(/^[\x21-\x7e]+$/, 'API 密钥含有空格或中文等无效字符，请重新复制');
const fields = {
  name: z.string().trim().min(1, '请填写显示名称').max(60, '显示名称最长 60 字'),
  location: z.enum(MODEL_LOCATIONS),
  protocol: z.enum(MODEL_PROTOCOLS),
  baseUrl: z.string().trim().min(1, '请填写接口地址').max(500).transform(normalizeBaseUrl),
  models: z.array(z.strictObject({ id: z.string().trim().min(1).max(200), efforts: z.array(z.enum(REASONING_EFFORTS)).nullable() }))
    .min(1, '请至少选择一个模型').max(50, '一次最多开放 50 个模型')
    .refine((l) => new Set(l.map((m) => m.id)).size === l.length, '模型重复了'),
};
const createBody = z.strictObject({ ...fields, apiKey: apiKey.optional() });
/** apiKey：不传表示保留原密钥，null 表示清除 */
const updateBody = z.strictObject({ ...fields, apiKey: apiKey.nullable().optional() });
/** 获取模型列表：填了新密钥就用新的，没填则用 id 对应模型已保存的密钥 */
const listBody = z.strictObject({ location: fields.location, protocol: fields.protocol, baseUrl: fields.baseUrl, apiKey: apiKey.optional(), id: z.string().max(64).optional() });
const idParam = z.object({ id: z.string().max(64) });

const toDto = (m: ModelConfig): ModelConfigDto => ({
  id: m.id,
  name: m.name,
  location: m.location,
  protocol: m.protocol,
  baseUrl: m.baseUrl,
  models: choicesOf(m),
  hasApiKey: m.apiKeyEnc !== null,
  isEnabled: m.isEnabled,
  lastTest: m.lastTestAt ? { ok: !!m.lastTestOk, message: m.lastTestMessage ?? '', at: m.lastTestAt.toISOString() } : null,
  updatedAt: m.updatedAt.toISOString(),
});

const sameServer = (a: string, b: string) => new URL(a).origin === new URL(b).origin;
const KEY_MOVED = '接口地址换了服务器，为防止密钥被发到别处，请重新填写 API 密钥';

/** 密钥只能在加密连接下提交，防止在局域网内被抓包 */
function assertEncrypted(req: FastifyRequest) {
  if (req.protocol !== 'https' && !['localhost', '127.0.0.1'].includes(req.hostname.split(':')[0]!))
    throw new HttpError(426, 'https_required', '当前是未加密连接，密钥没有保存。请切换到 HTTPS 后再填写');
}

export async function modelRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireAdmin);
  app.addHook('onSend', async (_req, reply) => void reply.header('Cache-Control', 'no-store'));

  const find = async (id: string) => {
    const m = await db.modelConfig.findUnique({ where: { id } });
    if (!m) throw notFound('模型不存在，可能已被删除');
    return m;
  };
  const assertNameFree = async (name: string, selfId?: string) => {
    if (await db.modelConfig.findFirst({ where: { name, id: { not: selfId } } })) throw conflict('已有同名模型，请换一个显示名称');
  };
  /** 操作留痕，不含密钥 */
  const audit = (req: FastifyRequest, action: string, m: ModelConfig) =>
    req.log.info({ audit: action, by: req.user.username, modelId: m.id, model: m.name, baseUrl: m.baseUrl }, '模型配置变更');

  app.get('/api/admin/models', async () => ({
    models: (await db.modelConfig.findMany({ orderBy: [{ location: 'asc' }, { createdAt: 'asc' }] })).map(toDto),
    httpsPort: env.HTTPS_PORT,
  }));

  app.post('/api/admin/models', async (req, reply) => {
    const { apiKey: key, ...body } = createBody.parse(req.body);
    if (key) assertEncrypted(req);
    await assertEndpoint(body.baseUrl, body.location);
    await assertNameFree(body.name);
    const id = newId();
    const model = await db.modelConfig.create({ data: { ...body, models: body.models as unknown as Prisma.InputJsonValue, id, apiKeyEnc: key ? seal(key, id) : null } });
    audit(req, 'model.create', model);
    return reply.code(201).send({ model: toDto(model) });
  });

  app.post('/api/admin/models/available', async (req) => {
    const { apiKey: key, id, ...target } = listBody.parse(req.body);
    if (key) assertEncrypted(req);
    await assertEndpoint(target.baseUrl, target.location);
    const saved = !key && id ? await find(id) : null;
    // 已保存的密钥只发往它原来的服务器，规则与修改配置时一致
    if (saved?.apiKeyEnc && !sameServer(target.baseUrl, saved.baseUrl)) throw badRequest(KEY_MOVED);
    try {
      return { models: await listModels(target, key ?? (saved ? openKey(saved) : '')) };
    } catch (e) {
      throw e instanceof EndpointError ? badRequest(e.message) : e;
    }
  });

  app.put('/api/admin/models/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const { apiKey: key, ...body } = updateBody.parse(req.body);
    if (key) assertEncrypted(req);
    const current = await find(id);
    // 换了服务器地址就不能沿用旧密钥，否则改个地址再点测试即可把密钥发到别处
    if (key === undefined && current.apiKeyEnc && !sameServer(body.baseUrl, current.baseUrl)) throw badRequest(KEY_MOVED);
    await assertEndpoint(body.baseUrl, body.location);
    await assertNameFree(body.name, id);
    // 以读取时的地址为条件更新，避免两人同时修改时旧密钥与新地址错配
    const { count } = await db.modelConfig.updateMany({
      where: { id, baseUrl: current.baseUrl, updatedAt: current.updatedAt },
      data: {
        ...body,
        models: body.models as unknown as Prisma.InputJsonValue,
        ...(key === undefined ? {} : { apiKeyEnc: key === null ? null : seal(key, id) }),
        lastTestAt: null, lastTestOk: null, lastTestMessage: null,
      },
    });
    if (!count) throw conflict('这个模型刚被修改过，请刷新后重试');
    const model = await find(id);
    audit(req, 'model.update', model);
    return { model: toDto(model) };
  });

  app.patch('/api/admin/models/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const { isEnabled } = z.strictObject({ isEnabled: z.boolean() }).parse(req.body);
    await find(id);
    const model = await db.modelConfig.update({ where: { id }, data: { isEnabled } });
    audit(req, isEnabled ? 'model.enable' : 'model.disable', model);
    return { model: toDto(model) };
  });

  app.delete('/api/admin/models/:id', async (req) => {
    const model = await find(idParam.parse(req.params).id);
    await db.modelConfig.delete({ where: { id: model.id } });
    audit(req, 'model.delete', model);
    return { ok: true };
  });

  app.post('/api/admin/models/:id/test', async (req) => {
    const model = await find(idParam.parse(req.params).id);
    const result = await testModel(model);
    // 测试期间配置若被改动，则不写入过时的结果
    await db.modelConfig.updateMany({
      where: { id: model.id, updatedAt: model.updatedAt },
      data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message },
    });
    return { result, model: toDto(await find(model.id)) };
  });
}
