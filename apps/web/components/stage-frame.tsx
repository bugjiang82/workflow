'use client';
import { BadgeCheck, Info, Play, SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DESKTOP_ENGINES, stageMeta, type RunDto, type WorkflowStage } from '@archflow/shared-types';
import { api, refreshTask, useRuns } from '@/lib/api';
import { STATUS_LABEL, isActive, timeAgo } from '@/lib/format';
import { EngineSelect, useEngineChoice, type EngineChoice } from './engine-select';
import { toast } from './toast';
import { ActionButton, Button, Select, Tag, cx } from './ui';
import { useWorkbench } from './workbench';

export type Params = Record<string, string | number | boolean>;

export interface StageState {
  stage: WorkflowStage;
  params: Params;
  prompt: string;
  set: (patch: Params) => void;
  setPrompt: (v: string) => void;
  readOnly: boolean;
  runs: RunDto[];
  selected: RunDto | undefined;
  selectVersion: (id: string) => void;
  engine: EngineChoice;
  run: () => Promise<void>;
}

/** 单个阶段的参数、版本与运行状态。切换到旧版本会把当时的参数带回表单，便于在此基础上再出新版 */
export function useStage(stage: WorkflowStage, defaults: Params): StageState {
  const { task } = useWorkbench();
  const { data } = useRuns(task.id);
  const engine = useEngineChoice(stage);
  const runs = (data?.runs ?? []).filter((r) => r.stage === stage);
  const [edited, setEdited] = useState<Params>({});
  const [editedPrompt, setEditedPrompt] = useState<string>();
  const [pickedId, setPickedId] = useState('');
  const selected = runs.find((r) => r.id === pickedId) ?? runs[0];

  const params: Params = { ...defaults };
  for (const k of Object.keys(defaults)) {
    const saved = selected?.inputParams[k];
    if (typeof saved === typeof defaults[k]) params[k] = saved as string;
  }
  Object.assign(params, edited);
  const savedPrompt = selected?.inputParams.source === 'page' ? selected.inputParams.prompt : '';
  const prompt = editedPrompt ?? (typeof savedPrompt === 'string' ? savedPrompt : '');
  const reset = () => (setEdited({}), setEditedPrompt(undefined));

  return {
    stage, params, prompt, runs, selected, engine,
    readOnly: !task.can.edit,
    set: (patch) => setEdited((e) => ({ ...e, ...patch })),
    setPrompt: setEditedPrompt,
    selectVersion: (id) => (setPickedId(id), reset()),
    run: async () => {
      const r = await api<{ run: RunDto }>(`/api/tasks/${task.id}/stages/${stage}/runs`, { method: 'POST', body: { ...engine.body, prompt, params } });
      await refreshTask(task.id);
      setPickedId(r.run.id);
      reset();
      toast(`已开始运行 v${r.run.version}`);
    },
  };
}

/** 中间放画面与文件，参数（inspector）送入右侧面板 */
export function StageFrame({ state, runLabel, inspector, children }: { state: StageState; runLabel: string; inspector: ReactNode; children: ReactNode }) {
  const meta = stageMeta(state.stage);
  const { runs, selected, readOnly } = state;
  const { task, panel, feed } = useWorkbench();
  const onDesktop = !!selected && isActive(selected.status) && selected.engineId in DESKTOP_ENGINES;
  const progress = (feed.findLast((f) => f.runId === selected?.id)?.event ?? selected?.logs.at(-1));
  return (
    <div className="mx-auto max-w-[76rem] px-4 py-5 sm:px-8 sm:py-6">
      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <h2 className="text-xl tracking-[-0.01em]">{meta.name}</h2>
        {selected && (
          <>
            <Select label="版本" size="sm" className="w-auto min-w-20" value={selected.id} onChange={state.selectVersion}
              options={runs.map((r) => ({ value: r.id, label: `v${r.version}`, note: r.isFinalized ? '定稿' : timeAgo(r.createdAt) }))} />
            <span className="text-[13px] text-muted max-sm:hidden">{selected.triggeredBy.displayName}，{timeAgo(selected.createdAt)}</span>
            {selected.isFinalized ? <Tag tone="ok"><BadgeCheck size={13} />定稿</Tag> : selected.status !== 'succeeded' && <Tag tone={selected.status === 'failed' ? 'secret' : 'brand'}>{STATUS_LABEL[selected.status]}</Tag>}
            {selected.outputSummary?.simulated === true && <Tag tone="warn">模拟执行</Tag>}
          </>
        )}
        <div className="ml-auto flex gap-2">
          {selected && !readOnly && !isActive(selected.status) && selected.status === 'succeeded' && (
            <ActionButton size="sm" action={async () => {
              await api(`/api/runs/${selected.id}`, { method: 'PATCH', body: { isFinalized: !selected.isFinalized } });
              await refreshTask(task.id);
            }}>{selected.isFinalized ? '取消版本定稿' : '将此版本定稿'}</ActionButton>
          )}
          {selected && !readOnly && onDesktop && (
            <ActionButton size="sm" action={async () => {
              await api(`/api/runs/${selected.id}/cancel`, { method: 'POST' });
              await refreshTask(task.id);
              toast('已取消');
            }}>取消本机任务</ActionButton>
          )}
          <Button size="sm" variant="primary" className="lg:hidden" onClick={() => panel.show('params')}><SlidersHorizontal size={14} />参数与运行</Button>
        </div>
      </div>
      {selected && (selected.errorMessage || onDesktop) && (
        <p role="status" className={cx('mb-5 rounded-sm px-4 py-3', selected.errorMessage ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-ink')}>
          {selected.errorMessage ?? (selected.status === 'waiting_bridge' ? '等待你的电脑领取任务。请确认电脑开着，右下角有六维小助手图标。' : progress?.type === 'log' ? progress.message : '你的电脑正在处理')}
        </p>
      )}
      <div className="space-y-8">
        {typeof selected?.outputSummary?.text === 'string' && (
          <Panel title={`v${selected.version} 的文字结果`} aside={typeof selected.outputSummary.model === 'string' && <span className="text-[13px] text-muted">由 {selected.outputSummary.model} 生成，使用前请核对</span>}>
            <p className="max-h-[32rem] overflow-y-auto rounded-lg bg-surface p-5 leading-relaxed break-words whitespace-pre-wrap text-ink shadow-card">{selected.outputSummary.text}</p>
          </Panel>
        )}
        {children}
      </div>
      {panel.slot && createPortal(
        <>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
            {readOnly && <p className="flex gap-2 rounded-sm bg-canvas p-3 text-[13px] text-muted"><Info size={15} className="mt-0.5 shrink-0" />只读任务，参数仅供查看。</p>}
            {inspector}
          </div>
          {!readOnly && (
            <div className="shrink-0 space-y-3 border-t border-line p-4">
              <div><p className="mb-1.5 text-[13px] font-medium text-ink">在哪里执行</p><EngineSelect {...state.engine} /></div>
              <ActionButton variant="primary" className="h-10 w-full" disabled={!!state.engine.problem} icon={<Play size={14} fill="currentColor" />} action={state.run}>{runLabel}</ActionButton>
            </div>
          )}
        </>,
        panel.slot,
      )}
    </div>
  );
}

export const Panel = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <section>
    <div className="mb-3 flex min-h-8 flex-wrap items-center gap-2"><h3 className="mr-auto text-[15px]">{title}</h3>{aside}</div>
    {children}
  </section>
);

/** 画面区：图片、对比、播放器都放在这里 */
export const Stage = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('flex aspect-[16/9] items-center justify-center overflow-hidden rounded-lg bg-sunken', className)}>{children}</div>
);

/** 当前里程碑尚未接入的操作 */
export const Upcoming = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex h-8 items-center gap-2 text-[13px] text-muted">{children}<Tag>待接入</Tag></span>
);
