'use client';
import { useState } from 'react';
import { STAGE_ENGINES, type WorkflowStage } from '@archflow/shared-types';
import { useEngines } from '@/lib/api';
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
  /** 当前选择不能执行的原因，空表示可以 */
  problem: string;
  /** 提交运行时附带的参数 */
  body: { engineId: string; modelId?: string };
}

/** 前端只负责提示和置灰；真正的拦截在后端 */
export function useEngineChoice(stage: WorkflowStage): EngineChoice {
  const { task } = useWorkbench();
  const data = useEngines();
  const [place, setPlace] = useState<Place>('server');
  const [picked, setPicked] = useState<Partial<Record<Place, string>>>({});
  const secret = task.securityLevel === 'internal_only';

  const engines = STAGE_ENGINES[stage].flatMap((k) => data?.engines.filter((e) => e.key === k) ?? []);
  const desktop = engines.filter((e) => e.kind === 'desktop');
  const at: Place = desktop.length ? place : 'server';
  const block = (e: { isCloud: boolean; isEnabled: boolean }) => (secret && e.isCloud ? '涉密禁用' : e.isEnabled ? '' : '已停用');

  // 选项的值为「引擎」或「引擎:模型」
  const models = engines.filter((e) => e.kind === 'model').flatMap((e) =>
    (data?.models ?? []).filter((m) => (m.location === 'cloud') === e.isCloud)
      .map((m) => ({ value: `${e.key}:${m.id}`, label: m.name, note: block(e) || (e.isCloud ? '云端' : '内网'), disabled: !!block(e) })));
  const simulated = engines.filter((e) => e.kind === 'simulated')
    .map((e) => ({ value: e.key, label: e.displayName, note: block(e) || '模拟', disabled: !!block(e) }));
  // 还没有可用的模型时保留模拟执行，流程仍能走通
  const fallback = models.some((m) => !m.disabled) ? [] : engines.filter((e) => e.kind === 'model' && !block(e)).slice(0, 1)
    .map((e) => ({ value: e.key, label: '模拟执行', note: '没有可用的模型' }));
  const options: Option[] = at === 'desktop'
    ? desktop.map((e) => ({ value: e.key, label: `${e.displayName} 桌面版`, note: block(e), disabled: !!block(e) }))
    : [...models, ...fallback, ...simulated];

  const usable = options.filter((o) => !o.disabled);
  const value = (usable.find((o) => o.value === picked[at]) ?? usable[0])?.value ?? '';
  const [engineId = '', modelId] = value.split(':');
  const problem = !data ? ' '
    : at === 'desktop'
      ? secret ? '涉密项目不能用自己的电脑执行：桌面版 AI 会把资料发到云端' : '需要电脑上装有 Codex 或 Claude 桌面版。本机小助手还在开发，暂时不能使用，请先选「服务器」'
      : value ? '' : '涉密项目在本阶段没有可用的内网模型';
  return {
    place: at, setPlace, hasDesktop: desktop.length > 0, value, options, problem,
    setValue: (v) => setPicked((p) => ({ ...p, [at]: v })),
    body: { engineId, ...(modelId && { modelId }) },
  };
}

export function EngineSelect({ place, setPlace, hasDesktop, value, options, setValue, problem, size }: EngineChoice & { size?: 'sm' | 'md' }) {
  return (
    <div className="space-y-2">
      {hasDesktop && <Segmented full label="执行位置" value={place} onChange={setPlace} items={PLACES} />}
      {value && <Select label={place === 'desktop' ? '桌面软件' : '模型'} size={size} value={value} onChange={setValue} options={options} />}
      {problem.trim() && <p className="text-[13px] leading-normal text-muted">{problem}</p>}
    </div>
  );
}
