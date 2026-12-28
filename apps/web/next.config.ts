import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

const root = path.resolve(process.cwd(), '../..');
/** DWG 解析程序，由 scripts/copy-cad-parser.mjs 放进 public/。路径带版本号，可以长期缓存 */
const cad = `/cad/${JSON.parse(readFileSync(path.join(root, 'node_modules/@mlightcad/libredwg-converter/package.json'), 'utf8')).version}`;

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  env: { CAD_PARSER: `${cad}/libredwg-parser-worker.js` },
  headers: async () => [{ source: '/cad/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }],
  transpilePackages: ['@archflow/shared-types'],
  poweredByHeader: false,
  // 仅本地开发使用；部署时由 Nginx 把 /api 转发到后端
  async rewrites() {
    return process.env.NODE_ENV === 'development'
      ? [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api/:path*` }]
      : [];
  },
};
export default config;
