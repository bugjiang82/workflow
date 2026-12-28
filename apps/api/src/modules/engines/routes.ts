import type { FastifyInstance } from 'fastify';
import type { EngineDto } from '@archflow/shared-types';
import { db } from '../../lib/db.ts';
import { authenticate } from '../auth/session.ts';
import { isCloudEngine } from './router.ts';

export async function engineRoutes(app: FastifyInstance) {
  /** 不返回 configJson，其中可能含密钥 */
  app.get('/api/engines', { preHandler: authenticate }, async () => {
    const rows = await db.engineConfig.findMany({ orderBy: { key: 'asc' } });
    const engines: EngineDto[] = rows.map((e) => ({
      key: e.key,
      displayName: e.displayName,
      category: e.category as EngineDto['category'],
      isCloud: isCloudEngine(e.key),
      isEnabled: e.isEnabled,
    }));
    return { engines };
  });
}
