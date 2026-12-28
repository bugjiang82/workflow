import type { ModelConfig } from '../../generated/prisma/client.ts';
import { open } from '../../lib/secret-box.ts';
import { EndpointError, postJson } from './endpoint.ts';

type Config = Pick<ModelConfig, 'id' | 'location' | 'protocol' | 'baseUrl' | 'modelName' | 'apiKeyEnc'>;

/** 对外的错误说明只由状态码和错误类型决定，不带上游返回的原文，因为里面可能回显密钥片段 */
function explain(status: number): string {
  if (status === 401 || status === 403) return '密钥无效，或没有使用这个模型的权限';
  if (status === 404) return '接口地址或模型名称不正确';
  if (status === 400 || status === 422) return '接口拒绝了请求，请检查接口类型和模型名称';
  if (status === 402) return '账户余额不足';
  if (status === 429) return '请求过于频繁或额度已用完';
  if (status >= 300 && status < 400) return '接口地址发生了跳转，请填写最终地址';
  return `模型服务出错（${status}）`;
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

/** 发一轮文本对话。M2 的引擎 Adapter 也从这里调用，密钥只在此函数内解密 */
export async function complete(m: Config, prompt: string, timeoutMs = 60_000): Promise<string> {
  let key = '';
  try {
    if (m.apiKeyEnc) key = open(m.apiKeyEnc, m.id);
  } catch {
    throw new EndpointError('已保存的密钥无法解密（服务器主密钥可能已更换），请重新填写密钥');
  }
  const messages = [{ role: 'user', content: prompt }];
  const [url, headers, body]: [string, Record<string, string>, unknown] =
    m.protocol === 'anthropic'
      ? [`${m.baseUrl.replace(/\/v1$/, '')}/v1/messages`, { 'anthropic-version': '2023-06-01', ...(key && { 'x-api-key': key }) }, { model: m.modelName, max_tokens: 4096, messages }]
      : m.protocol === 'gemini'
        ? [`${m.baseUrl.replace(/\/v1(beta)?$/, '')}/v1beta/models/${encodeURIComponent(m.modelName.replace(/^models\//, ''))}:generateContent`, key ? { 'x-goog-api-key': key } : {}, { contents: [{ role: 'user', parts: [{ text: prompt }] }] }]
        : [`${m.baseUrl}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, { model: m.modelName, messages, stream: false }];

  const res = await postJson(url, m.location, headers, body, timeoutMs).catch((e) => {
    throw new EndpointError(explainNetwork(e));
  });
  if (res.status !== 200) throw new EndpointError(explain(res.status));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = res.json as any;
  const parts = m.protocol === 'anthropic' ? j?.content : m.protocol === 'gemini' ? j?.candidates?.[0]?.content?.parts : j?.choices;
  if (!Array.isArray(parts)) throw new EndpointError('接口能连通，但返回格式不对，请检查接口类型和地址（OpenAI 兼容接口通常以 /v1 结尾）');
  return m.protocol === 'openai' ? text(j.choices[0]?.message?.content) : parts.map((p: { text?: unknown }) => text(p?.text)).join('');
}

export async function testModel(m: Config): Promise<{ ok: boolean; message: string }> {
  const started = Date.now();
  try {
    await complete(m, '这是一次连接测试，请只回复：OK');
    return { ok: true, message: `连接正常，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒` };
  } catch (e) {
    return { ok: false, message: e instanceof EndpointError ? e.message : '测试失败' };
  }
}
