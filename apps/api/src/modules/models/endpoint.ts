import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { ModelLocation } from '@archflow/shared-types';
import { badRequest } from '../../lib/errors.ts';

const list = (...subnets: [string, number, 'ipv4' | 'ipv6'][]) => {
  const b = new BlockList();
  for (const s of subnets) b.addSubnet(...s);
  return b;
};
const PRIVATE = list(['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['fc00::', 7, 'ipv6']);
const LOOPBACK = list(['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']);
/** 链路本地（含云主机元数据地址）、组播、保留段：一律不允许 */
const FORBIDDEN = list(
  ['0.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['224.0.0.0', 3, 'ipv4'],
  ['::', 128, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6'],
);
const within = (b: BlockList, ip: string) => b.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

/** 地址是否符合所选的模型位置。返回错误说明，合规则返回 null */
export function addressProblem(ip: string, location: ModelLocation, protocol: string): string | null {
  if (within(LOOPBACK, ip)) return '127.0.0.1 / localhost 指向的是平台自身，请填写模型所在机器的内网 IP';
  // IPv4 映射地址（::ffff:a.b.c.d）单独判断：放进 BlockList 会连普通 IPv4 一起命中
  if (within(FORBIDDEN, ip) || /^::ffff:/i.test(ip)) return '不允许使用这个地址';
  const isPrivate = within(PRIVATE, ip);
  if (location === 'local' && !isPrivate) return '本地模型必须在内网，这个地址在公网。请改选「云端模型」';
  if (protocol === 'http:' && !isPrivate) return '公网地址必须使用 https，否则密钥会明文传输';
  return null;
}

/** 规整接口地址，去掉用户误贴的接口路径 */
export function normalizeBaseUrl(input: string): string {
  if (!URL.canParse(input)) throw badRequest('接口地址格式不正确，需以 http:// 或 https:// 开头');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol)) throw badRequest('接口地址需以 http:// 或 https:// 开头');
  if (url.username || url.password || url.search || url.hash) throw badRequest('接口地址里不要包含账号、密钥或参数，密钥请填在「API 密钥」中');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|responses|models|v1\/messages)$/, '');
  return url.origin + path;
}

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

export async function assertEndpoint(baseUrl: string, location: ModelLocation) {
  const url = new URL(baseUrl);
  const host = bareHost(url);
  const ips = isIP(host) ? [host] : await dnsLookup(host, { all: true }).then((r) => r.map((a) => a.address), () => []);
  if (!ips.length) throw badRequest(`服务器解析不到域名 ${host}`);
  for (const ip of ips) {
    const problem = addressProblem(ip, location, url.protocol);
    if (problem) throw badRequest(problem);
  }
}

export class EndpointError extends Error {}

/**
 * 向模型接口发 JSON 请求，不带 body 时为 GET。连接建立时再次核对实际 IP（保存之后域名可能被改指向别处）；
 * 不跟随重定向，避免密钥被转发到其他站点。
 */
export function requestJson(target: string, location: ModelLocation, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const url = new URL(target);
  const host = bareHost(url);
  return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
    if (isIP(host)) {
      const problem = addressProblem(host, location, url.protocol);
      if (problem) return reject(new EndpointError(problem));
    }
    const lookup: LookupFunction = (name, options, cb) => {
      dnsLookup(name, { all: true }).then(
        (found) => {
          for (const a of found) {
            const problem = addressProblem(a.address, location, url.protocol);
            if (problem) return cb(new EndpointError(problem), '', 0);
          }
          if (options.all) (cb as unknown as (e: null, a: typeof found) => void)(null, found);
          else cb(null, found[0]!.address, found[0]!.family);
        },
        (e) => cb(e, '', 0),
      );
    };
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: payload === null ? 'GET' : 'POST',
        lookup,
        signal: AbortSignal.timeout(timeoutMs),
        headers: { ...(payload !== null && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }), ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > 2 * 1024 * 1024) req.destroy(new EndpointError('接口返回内容过大'));
          else chunks.push(c);
        });
        res.on('error', reject);
        res.on('end', () => {
          let json: unknown = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {}
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}
