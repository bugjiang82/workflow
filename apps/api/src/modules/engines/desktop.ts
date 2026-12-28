import { DESKTOP_ENGINES, type EngineEvent, type WorkflowStage } from '@archflow/shared-types';
import { conflict } from '../../lib/errors.ts';
import type { EngineAdapter } from './types.ts';

/**
 * 在设计师自己的电脑上用桌面版 AI 处理。桌面版也会把资料发到云端，所以按云端拦截。
 * 这类版本创建后为 waiting_bridge，由本机小助手领取（modules/bridge），不进服务器队列。
 */
export class DesktopAdapter implements EngineAdapter {
  readonly isCloud = true;
  constructor(readonly key: string) {}
  // eslint-disable-next-line require-yield
  async *execute(): AsyncGenerator<EngineEvent> {
    throw conflict('这个任务需要在自己的电脑上执行');
  }
}

export function assertDesktopReady(key: string, stage: WorkflowStage) {
  const stages = DESKTOP_ENGINES[key] ?? [];
  if (!stages.length) throw conflict('这个桌面软件还没有接入，请改选 Codex 或「服务器」');
  if (!stages.includes(stage)) throw conflict('这个阶段还不能用自己的电脑执行，请改选「服务器」');
}
