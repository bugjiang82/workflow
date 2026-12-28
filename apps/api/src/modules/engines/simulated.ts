import { setTimeout as sleep } from 'node:timers/promises';
import { stageMeta, type EngineEvent } from '@archflow/shared-types';
import type { EngineAdapter, EngineExecuteInput } from './types.ts';

/**
 * 占位执行：只走通「排队 → 执行 → 事件推送 → 落版本」链路，不调用任何模型，也不产出文件。
 * 输出带 simulated 标记，前端据此显示「模拟」。生图、视频等引擎接入前使用，后续由真实 Adapter 逐个替换。
 */
export async function* simulate(input: EngineExecuteInput): AsyncGenerator<EngineEvent> {
  yield { type: 'log', message: `模拟执行「${stageMeta(input.stage).name}」，没有调用模型`, ts: Date.now() };
  await sleep(300, undefined, { signal: input.signal });
  yield { type: 'tool', name: '读取本阶段资料', status: 'done', detail: `${input.inputArtifactPaths.length} 个文件` };
  await sleep(300, undefined, { signal: input.signal });
  yield { type: 'log', message: '参数已保存为新版本', ts: Date.now() };
  yield { type: 'done', summary: { simulated: true } };
}

export class SimulatedAdapter implements EngineAdapter {
  constructor(
    readonly key: string,
    readonly isCloud: boolean,
  ) {}
  execute = simulate;
}
