import type { FastifyInstance } from 'fastify';
import type { BridgeDeviceDto } from '@archflow/shared-types';
import { db } from '../../lib/db.ts';
import { authenticate } from '../auth/session.ts';

/** 心跳每 15 秒一次，超过 3 次未收到视为离线 */
const OFFLINE_AFTER_MS = 45_000;

/** WebSocket 网关 /ws/bridge 在 M2 接入，M1 仅提供状态查询 */
export async function bridgeRoutes(app: FastifyInstance) {
  app.get('/api/bridge/devices', { preHandler: authenticate }, async (req) => {
    const rows = await db.bridgeDevice.findMany({ where: { userId: req.user.id }, orderBy: { lastHeartbeat: 'desc' } });
    const devices: BridgeDeviceDto[] = rows.map((d) => {
      const online = Date.now() - d.lastHeartbeat.getTime() < OFFLINE_AFTER_MS;
      return {
        id: d.id,
        deviceName: d.deviceName,
        online,
        suConnected: online && d.suConnected,
        suVersion: d.suVersion,
        cadConnected: online && d.cadConnected,
        cadVersion: d.cadVersion,
        lastHeartbeat: d.lastHeartbeat.toISOString(),
      };
    });
    return { devices };
  });
}
