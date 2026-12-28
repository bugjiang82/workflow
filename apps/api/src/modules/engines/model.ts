import { readFile } from 'node:fs/promises';
import { stageMeta, type EngineEvent } from '@archflow/shared-types';
import type { ModelConfig } from '../../generated/prisma/client.ts';
import { db, type Tx } from '../../lib/db.ts';
import { conflict, forbidden } from '../../lib/errors.ts';
import { extOf, resolveStorage } from '../../lib/storage.ts';
import { complete } from '../models/client.ts';
import { simulate } from './simulated.ts';
import type { EngineAdapter, EngineExecuteInput } from './types.ts';

const TIMEOUT_MS = 9 * 60_000;
const READABLE = ['txt', 'md', 'csv'];
const MAX_FILE_CHARS = 20_000;
const MAX_FILES_CHARS = 60_000;

/** 取出用户所选的模型。位置必须与引擎一致，否则云端模型可能借本地引擎绕过涉密守卫 */
export async function pickModel(modelId: string, isCloud: boolean, client: Tx | typeof db = db): Promise<ModelConfig> {
  const m = await client.modelConfig.findUnique({ where: { id: modelId } });
  if (!m) throw conflict('所选模型已被删除，请重新选择');
  if (!m.isEnabled) throw conflict('所选模型已被管理员停用，请重新选择');
  if ((m.location === 'cloud') !== isCloud) throw forbidden('所选模型与执行引擎不一致，请刷新页面后重新选择');
  return m;
}

/** 在服务器上直接调用「模型配置」里的模型，结果是文字。没有指定模型时仍为模拟执行 */
export class ModelAdapter implements EngineAdapter {
  constructor(
    readonly key: string,
    readonly isCloud: boolean,
  ) {}

  async *execute(input: EngineExecuteInput): AsyncGenerator<EngineEvent> {
    const { modelId } = input.params;
    if (typeof modelId !== 'string') return yield* simulate(input);
    const model = await pickModel(modelId, this.isCloud);
    const { prompt, total, read } = await buildPrompt(input);
    yield { type: 'log', message: total ? `本项目有 ${total} 个相关文件，读取了其中 ${read} 个的文字内容` : '没有可参考的文件', ts: Date.now() };
    yield { type: 'log', message: `已把要求发给「${model.name}」`, ts: Date.now() };
    const text = (await complete(model, prompt, TIMEOUT_MS)).trim();
    if (!text) throw new Error('模型没有返回内容，请重试或换一个模型');
    yield { type: 'log', message: '已收到回复', ts: Date.now() };
    yield { type: 'done', summary: { text, model: model.name } };
  }
}

const textOf = (run: { outputSummary: unknown } | null | undefined) => {
  const t = (run?.outputSummary as { text?: unknown } | null | undefined)?.text;
  return typeof t === 'string' ? t : '';
};

/** 交给模型的资料：项目信息、基础资料与本阶段的文件、上一版结果 */
async function buildPrompt({ taskId, runId, stage, prompt, params }: EngineExecuteInput) {
  const latest = (s: typeof stage) =>
    db.taskRun.findMany({ where: { taskId, stage: s, status: 'succeeded', id: { not: runId } }, orderBy: [{ isFinalized: 'desc' }, { version: 'desc' }], take: 20 })
      .then((runs) => runs.map(textOf).find(Boolean) ?? '');
  const [task, artifacts, brief, previous] = await Promise.all([
    db.task.findUniqueOrThrow({ where: { id: taskId } }),
    db.artifact.findMany({ where: { taskId, stage: { in: ['brief', stage] }, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 100 }),
    stage === 'brief' ? '' : latest('brief'),
    latest(stage),
  ]);

  let budget = MAX_FILES_CHARS;
  const contents: string[] = [];
  for (const a of artifacts) {
    if (budget <= 0 || !READABLE.includes(extOf(a.fileName))) continue;
    const body = (await readFile(resolveStorage(a.storagePath), 'utf8').catch(() => '')).slice(0, Math.min(MAX_FILE_CHARS, budget));
    if (!body.trim()) continue;
    budget -= body.length;
    contents.push(`《${a.fileName}》\n${body}`);
  }
  const { modelId: _m, prompt: _p, source: _s, ...settings } = params;
  const section = (title: string, body: string) => body && `【${title}】\n${body}`;
  return {
    total: artifacts.length,
    read: contents.length,
    prompt: [
      `你是建筑与室内设计团队的助手，正在协助项目的「${stageMeta(stage).name}」阶段。用中文回答，直接给出可以使用的内容。你只能输出文字，不能生成图纸、模型、图片、PPT 或视频文件，不要声称已经生成。资料里没有的数据不要编造，列为待确认。输出纯文本，不用 Markdown 标记。`,
      section('项目', [task.title, task.description].filter(Boolean).join('\n')),
      section('本阶段参数', Object.keys(settings).length ? JSON.stringify(settings) : ''),
      section('文件清单（只有下方附了内容的才读到了文字）', artifacts.map((a) => a.fileName).join('\n')),
      section('文件内容', contents.join('\n\n')),
      section('设计摘要', brief),
      section('本阶段上一版结果', previous),
      section('本次要求', prompt || `根据以上资料完成「${stageMeta(stage).name}」阶段的工作。`),
    ].filter(Boolean).join('\n\n'),
  };
}
