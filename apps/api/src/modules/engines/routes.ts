import type { FastifyInstance } from 'fastify';
import type { EngineDto, ServerModelDto } from '@archflow/shared-types';
import { db } from '../../lib/db.ts';
import { choicesOf } from '../models/client.ts';
import { authenticate } from '../auth/session.ts';
import { engineKind, isCloudEngine } from './router.ts';

export async function engineRoutes(app: FastifyInstance) {
  /** 不返回 configJson，其中可能含密钥。模型只给名称和位置，地址等细节仅管理员可见 */
  app.get('/api/engines', { preHandler: authenticate }, async () => {
    const [rows, models] = await Promise.all([
      db.engineConfig.findMany({ orderBy: { key: 'asc' } }),
      db.modelConfig.findMany({ where: { isEnabled: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const engines: EngineDto[] = rows.map((e) => ({
      key: e.key,
      displayName: e.displayName,
      category: e.category as EngineDto['category'],
      isCloud: isCloudEngine(e.key),
      isEnabled: e.isEnabled,
      kind: engineKind(e.key),
    }));
    return { engines, models: models.map((m): ServerModelDto => ({ id: m.id, name: m.name, location: m.location, models: choicesOf(m) })) };
  });
}
