/**
 * 生成 Prisma Client。跨平台写法，Windows / Linux 通用。
 * generate 用不到 schema engine，但 CLI 会先尝试从 binaries.prisma.sh 下载它；
 * 指定一个已存在的可执行文件即可跳过下载，内网也能构建。
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const { status } = spawnSync(process.execPath, [cli, 'generate'], {
  stdio: 'inherit',
  env: { PRISMA_SCHEMA_ENGINE_BINARY: process.execPath, ...process.env },
});
process.exit(status ?? 1);
