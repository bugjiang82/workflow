// 把 DWG 解析程序（LibreDWG，GPL-3.0）连同许可证原样放进 public/，由浏览器单独加载，不与本项目代码打包在一起
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const source = path.resolve(import.meta.dirname, '../../../node_modules/@mlightcad/libredwg-converter');
const { version } = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
const root = path.resolve(import.meta.dirname, '../public/cad');
await rm(root, { recursive: true, force: true });
await mkdir(path.join(root, version), { recursive: true });
for (const f of ['dist/libredwg-parser-worker.js', 'dist/libredwg-web.wasm', 'LICENSE']) await cp(path.join(source, f), path.join(root, version, path.basename(f)));
await writeFile(path.join(root, version, 'SOURCE.txt'), `@mlightcad/libredwg-converter ${version} (GPL-3.0)\n源代码：https://github.com/mlightcad/realdwg-web\nLibreDWG：https://www.gnu.org/software/libredwg/\n`);
