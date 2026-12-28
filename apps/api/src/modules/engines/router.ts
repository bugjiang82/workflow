import { STAGE_ENGINES, type EngineEvent, type EngineKind, type SecurityLevel, type WorkflowStage } from '@archflow/shared-types';
import { db, type Tx } from '../../lib/db.ts';
import { badRequest, conflict, forbidden } from '../../lib/errors.ts';
import { DesktopAdapter, assertDesktopReady } from './desktop.ts';
import { ModelAdapter, pickModel, type ModelPick } from './model.ts';
import { SimulatedAdapter } from './simulated.ts';
import type { EngineAdapter, EngineExecuteInput } from './types.ts';

/**
 * isCloud 写死在代码里，数据库中的 EngineConfig 被改动也不会放宽涉密限制。
 * dsh-local / dsh-gemini 分别承载「模型配置」里的本地与云端模型，具体用哪个由用户选择，见 model.ts
 */
const adapters = new Map<string, EngineAdapter>(
  [
    new ModelAdapter('dsh-local', false),
    new ModelAdapter('dsh-gemini', true),
    new DesktopAdapter('claude-code'),
    new DesktopAdapter('codex'),
    new SimulatedAdapter('coze', true),
    new SimulatedAdapter('site-image', true),
    new SimulatedAdapter('site-video', true),
  ].map((a): [string, EngineAdapter] => [a.key, a]),
);

export const isCloudEngine = (key: string) => adapters.get(key)?.isCloud ?? true;
export function engineKind(key: string): EngineKind {
  const a = adapters.get(key);
  return a instanceof ModelAdapter ? 'model' : a instanceof DesktopAdapter ? 'desktop' : 'simulated';
}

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
  model?: ModelPick,
) {
  if (!adapters.has(engineKey)) throw badRequest('未知的引擎');
  assertSecurity(securityLevel, engineKey);
  if (!STAGE_ENGINES[stage].includes(engineKey)) throw badRequest('该引擎不适用于当前阶段');
  const config = await client.engineConfig.findUnique({ where: { key: engineKey } });
  if (!config?.isEnabled) throw conflict('该引擎已被管理员停用');
  if (engineKind(engineKey) === 'desktop') assertDesktopReady(engineKey, stage);
  if (model) {
    if (engineKind(engineKey) !== 'model') throw badRequest('该引擎不能指定模型');
    await pickModel(model, isCloudEngine(engineKey), client);
  }
}

export function dispatch(engineKey: string, input: EngineExecuteInput): AsyncGenerator<EngineEvent> {
  assertSecurity(input.securityLevel, engineKey);
  const adapter = adapters.get(engineKey);
  if (!adapter) throw badRequest('未知的引擎');
  return adapter.execute(input);
}
