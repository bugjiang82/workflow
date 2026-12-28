import { setTimeout as sleep } from 'node:timers/promises';
import { stageMeta, type EngineEvent } from '@archflow/shared-types';
import type { EngineAdapter, EngineExecuteInput } from './types.ts';

/**
 * M1 占位执行器：只走通「排队 → 执行 → 事件推送 → 落版本」链路，不调用任何模型，也不产出文件。
 * 输出带 simulated 标记，前端据此显示「模拟」。M2 起由真实 Adapter 逐个替换。
 */
export class SimulatedAdapter implements EngineAdapter {
  constructor(
    readonly key: string,
    readonly isCloud: boolean,
  ) {}

  async *execute(input: EngineExecuteInput): AsyncGenerator<EngineEvent> {
    const stage = stageMeta(input.stage).name;
    yield { type: 'log', message: `模拟执行「${stage}」，所选引擎尚未接入`, ts: Date.now() };
    await sleep(300, undefined, { signal: input.signal });
    yield { type: 'tool', name: '读取本阶段资料', status: 'done', detail: `${input.inputArtifactPaths.length} 个文件` };
    await sleep(300, undefined, { signal: input.signal });
    yield { type: 'log', message: '参数已保存为新版本', ts: Date.now() };
    yield { type: 'done', summary: { simulated: true } };
  }
}
