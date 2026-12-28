import type { EngineEvent } from '@archflow/shared-types';
import { conflict } from '../../lib/errors.ts';
import type { EngineAdapter } from './types.ts';

export const DESKTOP_PENDING = '本机小助手还在开发，暂时不能用自己的电脑执行，请改选「服务器」';

/**
 * 在设计师自己的电脑上用桌面版 AI 处理。桌面版也会把资料发到云端，所以按云端拦截。
 * 本机小助手完成后，这类版本置为 waiting_bridge，由小助手领取，不进服务器队列。
 */
export class DesktopAdapter implements EngineAdapter {
  readonly isCloud = true;
  constructor(readonly key: string) {}
  // eslint-disable-next-line require-yield
  async *execute(): AsyncGenerator<EngineEvent> {
    throw conflict(DESKTOP_PENDING);
  }
}
