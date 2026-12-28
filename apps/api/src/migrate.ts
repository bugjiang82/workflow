import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/**
 * 轻量迁移执行器：按目录名顺序执行 prisma/migrations 下的 SQL，每个迁移一个事务。
 * 不用 prisma migrate deploy，是因为它要从 binaries.prisma.sh 下载引擎，内网服务器连不上。
 */
export async function migrate(connectionString: string, dir = path.resolve('prisma/migrations')) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS "_archflow_migrations" (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())',
    );
    const applied = new Map(
      (await client.query('SELECT name, checksum FROM "_archflow_migrations"')).rows.map((r) => [r.name, r.checksum]),
    );
    const names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    for (const name of names) {
      const sql = await readFile(path.join(dir, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) throw new Error(`迁移 ${name} 已执行过但内容被改动，请新增迁移而不是修改旧的`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO "_archflow_migrations"(name, checksum) VALUES ($1, $2)', [name, checksum]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
      console.log(`已执行迁移 ${name}`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && /migrate\.(js|ts)$/.test(process.argv[1])) await migrate(process.env.DATABASE_URL!);
