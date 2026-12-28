'use client';
import { useState } from 'react';
import { STAGE_ENGINES, type EngineDto, type WorkflowStage } from '@archflow/shared-types';
import { useEngines } from '@/lib/api';
import { Select } from './ui';
import { useWorkbench } from './workbench';

export interface EngineChoice {
  engineId: string;
  options: (EngineDto & { blocked: string })[];
  setEngineId: (id: string) => void;
}

/** 前端只负责把不可用的引擎置灰；真正的拦截在后端 */
export function useEngineChoice(stage: WorkflowStage): EngineChoice {
  const { task } = useWorkbench();
  const engines = useEngines();
  const [picked, setPicked] = useState('');
  const options = STAGE_ENGINES[stage]
    .map((k) => engines.find((e) => e.key === k))
    .filter((e): e is EngineDto => !!e)
    .map((e) => ({ ...e, blocked: task.securityLevel === 'internal_only' && e.isCloud ? '涉密禁用' : e.isEnabled ? '' : '已停用' }));
  const engineId = options.find((e) => e.key === picked && !e.blocked)?.key ?? options.find((e) => !e.blocked)?.key ?? '';
  return { engineId, options, setEngineId: setPicked };
}

export function EngineSelect({ engineId, options, setEngineId, id, size }: EngineChoice & { id?: string; size?: 'sm' | 'md' }) {
  if (options.length && !engineId) return <p className="flex-1 rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger">涉密项目在本阶段没有可用引擎</p>;
  return (
    <Select id={id} label="执行引擎" size={size} value={engineId} onChange={setEngineId}
      options={options.map((e) => ({ value: e.key, label: e.displayName, note: e.blocked || (e.isCloud ? '云端' : '内网'), disabled: !!e.blocked }))} />
  );
}
