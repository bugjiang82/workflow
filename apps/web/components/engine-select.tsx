'use client';
import { useState } from 'react';
import { DESKTOP_ENGINES, STAGE_ENGINES, type ReasoningEffort, type WorkflowStage } from '@archflow/shared-types';
import { useBridge, useEngines } from '@/lib/api';
import { EFFORT_LABEL } from '@/lib/format';
import { Segmented, Select, type Option } from './ui';
import { useWorkbench } from './workbench';

/** 在哪里执行由用户自己选：服务器，或自己电脑上的桌面版 AI */
export type Place = 'server' | 'desktop';
const PLACES = [{ key: 'server', label: '服务器' }, { key: 'desktop', label: '我的电脑' }] as const;

export interface EngineChoice {
  place: Place;
  setPlace: (p: Place) => void;
  /** 有的阶段（生图、视频）只能在服务器上执行 */
  hasDesktop: boolean;
  value: string;
  options: Option[];
  setValue: (v: string) => void;
  /** 所选模型支持的思考级别，空表示只能跟随模型默认 */
  efforts: ReasoningEffort[];
  effort: ReasoningEffort | null;
  setEffort: (e: ReasoningEffort | null) => void;
  /** 当前选择不能执行的原因，空表示可以 */
  problem: string;
  /** 可以执行时的补充说明 */
  hint: string;
  /** 提交运行时附带的参数 */
  body: { engineId: string; model?: { modelId: string; modelName: string; reasoningEffort: ReasoningEffort | null } };
}

/** 前端只负责提示和置灰；真正的拦截在后端 */
export function useEngineChoice(stage: WorkflowStage): EngineChoice {
  const { task } = useWorkbench();
  const data = useEngines();
  const [place, setPlace] = useState<Place>('server');
  const [picked, setPicked] = useState<Partial<Record<Place, string>>>({});
  const [pickedEffort, setEffort] = useState<ReasoningEffort | null>(null);
  const devices = useBridge();
  const secret = task.securityLevel === 'internal_only';

  const ready = (key: string) => DESKTOP_ENGINES[key]?.includes(stage) ?? false;
  const engines = STAGE_ENGINES[stage].flatMap((k) => data?.engines.filter((e) => e.key === k) ?? []);
  const desktop = engines.filter((e) => e.kind === 'desktop');
  const at: Place = desktop.length ? place : 'server';
  const block = (e: { isCloud: boolean; isEnabled: boolean }) => (secret && e.isCloud ? '涉密禁用' : e.isEnabled ? '' : '已停用');

  const models = engines.filter((e) => e.kind === 'model').flatMap((e) =>
    (data?.models ?? []).filter((m) => (m.location === 'cloud') === e.isCloud).flatMap((m) => m.models.map((c) => ({
      value: `${e.key}:${m.id}:${c.id}`, label: c.id, note: block(e) || `${m.name}，${e.isCloud ? '云端' : '内网'}`, disabled: !!block(e),
      engineId: e.key, modelId: m.id, modelName: c.id, efforts: c.efforts ?? [],
    }))));
  const simulated = engines.filter((e) => e.kind === 'simulated')
    .map((e) => ({ value: e.key, label: e.displayName, note: block(e) || '模拟', disabled: !!block(e) }));
  // 还没有可用的模型时保留模拟执行，流程仍能走通
  const fallback = models.some((m) => !m.disabled) ? [] : engines.filter((e) => e.kind === 'model' && !block(e)).slice(0, 1)
    .map((e) => ({ value: e.key, label: '模拟执行', note: '没有可用的模型' }));
  const options: Option[] = at === 'desktop'
    ? desktop.map((e) => ({ value: e.key, label: `${e.displayName} 桌面版`, note: block(e) || (ready(e.key) ? '' : '还没接入'), disabled: !!block(e) || !ready(e.key) }))
    : [...models, ...fallback, ...simulated];

  const usable = options.filter((o) => !o.disabled);
  const value = (usable.find((o) => o.value === picked[at]) ?? usable[0])?.value ?? '';
  const model = models.find((m) => m.value === value);
  const efforts = model?.efforts ?? [];
  // 换到不支持该级别的模型时退回默认
  const effort = pickedEffort && efforts.includes(pickedEffort) ? pickedEffort : null;
  const problem = !data ? ' '
    : at === 'desktop'
      ? secret ? '涉密项目不能用自己的电脑执行：桌面版 AI 会把资料发到云端'
        : !desktop.some((e) => ready(e.key)) ? '目前只有「SU 建模」能用自己的电脑执行，请先选「服务器」'
          : !value ? 'Codex 已被管理员停用'
            : !devices.length ? '还没有连接你的电脑。请点右上角「本机未连接」下载小助手' : ''
      : value ? '' : '涉密项目在本阶段没有可用的内网模型';
  const hint = at === 'desktop' && !problem
    ? devices.some((d) => d.online) ? '点运行后，你的电脑会打开 Codex 并填好要求，由你点发送' : '你的电脑现在不在线，任务会等它上线后再开始' : '';
  return {
    place: at, setPlace, hasDesktop: desktop.length > 0, value, options, problem, hint, efforts, effort, setEffort,
    setValue: (v) => setPicked((p) => ({ ...p, [at]: v })),
    body: model ? { engineId: model.engineId, model: { modelId: model.modelId, modelName: model.modelName, reasoningEffort: effort } } : { engineId: value },
  };
}

export function EngineSelect({ place, setPlace, hasDesktop, value, options, setValue, efforts, effort, setEffort, problem, hint, size }: EngineChoice & { size?: 'sm' | 'md' }) {
  return (
    <div className="space-y-2">
      {hasDesktop && <Segmented full label="执行位置" value={place} onChange={setPlace} items={PLACES} />}
      {value && <Select label={place === 'desktop' ? '桌面软件' : '模型'} size={size} value={value} onChange={setValue} options={options} />}
      {place === 'server' && efforts.length > 0 && (
        <Select label="思考级别" size={size} value={effort ?? 'default'} onChange={(v) => setEffort(v === 'default' ? null : (v as ReasoningEffort))}
          options={[{ value: 'default', label: '思考级别：默认' }, ...efforts.map((e) => ({ value: e, label: `思考级别：${EFFORT_LABEL[e]}`, note: e }))]} />
      )}
      {(problem.trim() || hint) && <p className="text-[13px] leading-normal text-muted">{problem.trim() || hint}</p>}
    </div>
  );
}
