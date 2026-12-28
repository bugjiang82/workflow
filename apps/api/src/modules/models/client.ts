import { REASONING_EFFORTS, knownEfforts, type ModelChoice, type ModelOption, type ReasoningEffort } from '@archflow/shared-types';
import type { ModelConfig } from '../../generated/prisma/client.ts';
import { open } from '../../lib/secret-box.ts';
import { EndpointError, requestJson } from './endpoint.ts';

type Connection = Pick<ModelConfig, 'id' | 'location' | 'protocol' | 'baseUrl' | 'apiKeyEnc' | 'models'>;
/** 一次调用：用哪个接口、哪个模型、多高的思考级别 */
export type ModelCall = Omit<Connection, 'models'> & { modelName: string; reasoningEffort: ReasoningEffort | null };
type Endpoint = Pick<ModelConfig, 'location' | 'protocol' | 'baseUrl'>;

/**
 * 对外的错误说明只由状态码和错误类型决定，不带上游返回的原文，因为里面可能回显密钥片段。
 * 上游的错误信息只用来在下面这些固定说法里挑一句。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function explain({ status, json }: { status: number; json: any }, m: ModelCall): string {
  const { code, param, message } = json?.error ?? {};
  if (code === 'model_not_found' || (status === 404 && /^model:/.test(text(message)))) return '模型名称不正确，或密钥没有使用这个模型的权限';
  if (status === 404 && /^Invalid URL/.test(text(message))) return `接口地址不正确，${V1_HINT}`;
  if ((status === 400 || status === 422) && m.reasoningEffort)
    return param === 'reasoning_effort' ? '这个模型不支持所选的思考级别，请换一档或改为「跟随模型默认」' : '接口拒绝了请求，请检查模型名称，或把思考级别改为「跟随模型默认」再试';
  if (status === 401 || status === 403) return '密钥无效，或没有使用这个模型的权限';
  if (status === 404) return m.protocol === 'openai' ? `接口地址或模型名称不正确。${V1_HINT}` : '接口地址或模型名称不正确';
  if (status === 400 || status === 422) return '接口拒绝了请求，请检查接口类型和模型名称';
  if (status === 402) return '账户余额不足';
  if (status === 429) return '请求过于频繁或额度已用完';
  if (status >= 300 && status < 400) return '接口地址发生了跳转，请填写最终地址';
  return `模型服务出错（${status}）`;
}

function explainList(status: number): string {
  if (status === 401 || status === 403) return '密钥无效，或没有查看模型列表的权限';
  if (status === 404 || status === 405) return '这个地址没有提供模型列表。请检查接口地址，或手动填写模型名称';
  if (status === 429) return '请求过于频繁或额度已用完';
  if (status >= 300 && status < 400) return '接口地址发生了跳转，请填写最终地址';
  return `没有获取到模型列表（${status}），可以手动填写模型名称`;
}

function explainNetwork(e: unknown): string {
  if (e instanceof EndpointError) return e.message;
  const { name, code = '' } = e as { name?: string; code?: string };
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ETIMEDOUT' || code === 'ABORT_ERR') return '连接超时，服务器可能访问不到这个地址';
  if (code === 'ECONNREFUSED') return '连接被拒绝，请确认模型服务已启动并监听内网地址';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '服务器解析不到这个域名';
  if (/CERT|SELF_SIGNED|SSL|TLS|EPROTO/.test(code)) return 'HTTPS 证书无效，或该地址不支持 HTTPS';
  return '服务器连不上这个地址';
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const V1_HINT = 'OpenAI 兼容接口的地址一般以 /v1 结尾';

export function openKey(m: Pick<ModelConfig, 'id' | 'apiKeyEnc'>): string {
  try {
    return m.apiKeyEnc ? open(m.apiKeyEnc, m.id) : '';
  } catch {
    throw new EndpointError('已保存的密钥无法解密（服务器主密钥可能已更换），请重新填写密钥');
  }
}

/** 三种接口类型各自的根地址和鉴权头 */
function connect({ protocol, baseUrl }: Endpoint, key: string): [string, Record<string, string>] {
  if (protocol === 'anthropic') return [`${baseUrl.replace(/\/v1$/, '')}/v1`, { 'anthropic-version': '2023-06-01', ...(key && { 'x-api-key': key }) }];
  if (protocol === 'gemini') return [`${baseUrl.replace(/\/v1(beta)?$/, '')}/v1beta`, key ? { 'x-goog-api-key': key } : {}];
  return [baseUrl, key ? { authorization: `Bearer ${key}` } : {}];
}

/** 不能用于文本对话的模型：向量、语音、图像、视频、审核等；OpenAI 的 pro 系列只支持另一种接口，平台暂未接入 */
const NOT_CHAT = /(^|[-_/.:])(embed(ding)?s?|rerank(er)?|bge|tts|asr|whisper|transcribe|realtime|audio|live|image|imagen|dall-e|sora|veo|video|moderation|davinci|babbage)(?=[-_/.:\d]|$)|^(gpt-[\d.]+|o\d)-pro\b|^gpt-3\.5-turbo-instruct/i;

/** 查询这个密钥能用的模型 */
export async function listModels(m: Endpoint, key: string, timeoutMs = 20_000): Promise<ModelOption[]> {
  const [root, headers] = connect(m, key);
  const query = { openai: '', anthropic: '?limit=1000', gemini: '?pageSize=1000' }[m.protocol];
  const res = await requestJson(`${root}/models${query}`, m.location, headers, undefined, timeoutMs).catch((e) => {
    throw new EndpointError(explainNetwork(e));
  });
  if (res.status !== 200) throw new EndpointError(explainList(res.status));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = res.json as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = m.protocol === 'gemini' ? j?.models : j?.data;
  if (!Array.isArray(rows)) throw new EndpointError('接口能连通，但没有返回模型列表。请检查接口地址，或手动填写模型名称');
  const seen = new Set<string>();
  return rows
    .filter((r) => m.protocol !== 'gemini' || !Array.isArray(r?.supportedGenerationMethods) || r.supportedGenerationMethods.includes('generateContent'))
    .map((r) => ({ created: Number(r?.created) || 0, id: text(m.protocol === 'gemini' ? r?.name : r?.id).replace(/^models\//, ''), name: text(r?.display_name ?? r?.displayName ?? r?.name) || null, r }))
    .filter(({ id }) => id && id.length <= 200 && !NOT_CHAT.test(id) && !seen.has(id) && seen.add(id))
    .sort((a, b) => b.created - a.created)
    .map(({ id, name, r }) => ({ id, name: name === id ? null : name, efforts: listedEfforts(r) ?? knownEfforts(m.protocol, id) }));
}

/** Claude（capabilities.effort.low.supported）和 DeepSeek（effort.supported_levels）会在列表里说明支持的思考级别 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function listedEfforts(row: any) {
  const claude = row?.capabilities?.effort;
  const levels = row?.effort?.supported_levels;
  if (!claude && !Array.isArray(levels)) return null;
  return REASONING_EFFORTS.filter((e) => (claude ? claude.supported && claude[e]?.supported : levels.includes(e)));
}

/** 发一轮文本对话。M2 的引擎 Adapter 也从这里调用，密钥只在此函数内解密 */
export async function complete(m: ModelCall, prompt: string, timeoutMs = 60_000): Promise<string> {
  const [root, headers] = connect(m, openKey(m));
  const effort = m.reasoningEffort;
  const messages = [{ role: 'user', content: prompt }];
  const [path, body]: [string, unknown] =
    m.protocol === 'anthropic'
      // 思考也计入 max_tokens，多留余量，避免还没回答就被截断
      ? ['/messages', { model: m.modelName, max_tokens: 32_000, messages, ...(effort && { output_config: { effort } }) }]
      : m.protocol === 'gemini'
        ? [`/models/${encodeURIComponent(m.modelName.replace(/^models\//, ''))}:generateContent`, { contents: [{ role: 'user', parts: [{ text: prompt }] }], ...(effort && { generationConfig: { thinkingConfig: { thinkingLevel: effort } } }) }]
        : ['/chat/completions', { model: m.modelName, messages, stream: false, ...(effort && { reasoning_effort: effort }) }];

  const res = await requestJson(root + path, m.location, headers, body, timeoutMs).catch((e) => {
    throw new EndpointError(explainNetwork(e));
  });
  if (res.status !== 200) throw new EndpointError(explain(res, m));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = res.json as any;
  const parts = m.protocol === 'anthropic' ? j?.content : m.protocol === 'gemini' ? j?.candidates?.[0]?.content?.parts : j?.choices;
  if (!Array.isArray(parts)) throw new EndpointError('接口能连通，但返回格式不对，请检查接口类型和地址（OpenAI 兼容接口通常以 /v1 结尾）');
  return m.protocol === 'openai' ? text(j.choices[0]?.message?.content) : parts.map((p: { text?: unknown }) => text(p?.text)).join('');
}

/** 该接口开放的模型。思考级别没存的按对照表补，对照表更新后旧配置也能用上 */
export const choicesOf = (m: Pick<ModelConfig, 'protocol' | 'models'>): ModelChoice[] =>
  (m.models as unknown as ModelChoice[]).map(({ id, efforts }) => ({ id, efforts: efforts ?? knownEfforts(m.protocol, id) }));

/** 逐个测试开放的模型，最多同时 4 个 */
export async function testModel(m: Connection): Promise<{ ok: boolean; message: string }> {
  const started = Date.now();
  const names = choicesOf(m).map((c) => c.id);
  const failed: string[] = [];
  const queue = [...names];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let modelName = queue.shift(); modelName; modelName = queue.shift())
      await complete({ ...m, modelName, reasoningEffort: null }, '这是一次连接测试，请只回复：OK')
        .catch((e) => void failed.push(`${names.length > 1 ? `${modelName}：` : ''}${e instanceof EndpointError ? e.message : '测试失败'}`));
  }));
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!failed.length) return { ok: true, message: `${names.length > 1 ? `${names.length} 个模型都` : ''}连接正常，用时 ${seconds} 秒` };
  return { ok: false, message: failed.length > 1 ? `${names.length} 个模型中有 ${failed.length} 个没通过。${failed[0]}` : failed[0]! };
}
