import { STAGE_ENGINES, type EngineEvent, type SecurityLevel, type WorkflowStage } from '@archflow/shared-types';
import { db, type Tx } from '../../lib/db.ts';
import { badRequest, conflict, forbidden } from '../../lib/errors.ts';
import { SimulatedAdapter } from './simulated.ts';
import type { EngineAdapter, EngineExecuteInput } from './types.ts';

/** isCloud 写死在代码里，数据库中的 EngineConfig 被改动也不会放宽涉密限制 */
const adapters = new Map<string, EngineAdapter>(
  [
    new SimulatedAdapter('dsh-local', false),
    new SimulatedAdapter('dsh-gemini', true),
    new SimulatedAdapter('claude-code', true),
    new SimulatedAdapter('codex', true),
    new SimulatedAdapter('coze', true),
    new SimulatedAdapter('site-image', true),
    new SimulatedAdapter('site-video', true),
  ].map((a) => [a.key, a]),
);

export const isCloudEngine = (key: string) => adapters.get(key)?.isCloud ?? true;

/** 规格 6.2：涉密守卫。创建版本时与真正执行前各调用一次。 */
export function assertSecurity(securityLevel: SecurityLevel, engineKey: string) {
  if (securityLevel === 'internal_only' && isCloudEngine(engineKey))
    throw forbidden('涉密项目禁止调用云端模型或外部 Agent，请切换至内网本地模型。');
}

export async function assertEngineUsable(
  securityLevel: SecurityLevel,
  engineKey: string,
  stage: WorkflowStage,
  client: Tx | typeof db = db,
) {
  if (!adapters.has(engineKey)) throw badRequest('未知的引擎');
  assertSecurity(securityLevel, engineKey);
  if (!STAGE_ENGINES[stage].includes(engineKey)) throw badRequest('该引擎不适用于当前阶段');
  const config = await client.engineConfig.findUnique({ where: { key: engineKey } });
  if (!config?.isEnabled) throw conflict('该引擎已被管理员停用');
}

export function dispatch(engineKey: string, input: EngineExecuteInput): AsyncGenerator<EngineEvent> {
  assertSecurity(input.securityLevel, engineKey);
  const adapter = adapters.get(engineKey);
  if (!adapter) throw badRequest('未知的引擎');
  return adapter.execute(input);
}
