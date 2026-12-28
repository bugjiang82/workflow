'use client';
import { ArrowUp, Check, CircleAlert, FileOutput, LoaderCircle, Sparkles, Wrench } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { STAGES, stageMeta, type EngineEvent, type RunDto } from '@archflow/shared-types';
import { api, refreshTask, useRuns } from '@/lib/api';
import { STATUS_LABEL, isActive, timeAgo } from '@/lib/format';
import { EngineSelect, useEngineChoice } from './engine-select';
import { toastError } from './toast';
import { Avatar, Button, Tag } from './ui';
import { useWorkbench } from './workbench';

const ICON = 'mt-[3px] shrink-0';
function EventLine({ event }: { event: EngineEvent }) {
  const line = (icon: React.ReactNode, text: React.ReactNode, tone = 'text-muted') => <li className={`flex gap-2 ${tone}`}>{icon}<span className="min-w-0">{text}</span></li>;
  switch (event.type) {
    case 'log': return line(<Check size={14} className={ICON} />, event.message);
    case 'tool':
      return line(event.status === 'running' ? <LoaderCircle size={14} className={`${ICON} animate-spin`} /> : <Wrench size={14} className={ICON} />,
        <>{event.name}{event.detail && `，${event.detail}`}</>, event.status === 'error' ? 'text-danger' : undefined);
    case 'artifact': return line(<FileOutput size={14} className={ICON} />, `生成 ${event.localPath.split('/').pop()}`);
    case 'error': return line(<CircleAlert size={14} className={ICON} />, event.message, 'text-danger');
    case 'done': return null;
  }
}

function RunEntry({ run, liveEvents }: { run: RunDto; liveEvents: EngineEvent[] }) {
  const events = liveEvents.length > run.logs.length ? liveEvents : run.logs;
  const prompt = typeof run.inputParams.prompt === 'string' ? run.inputParams.prompt : '';
  const active = isActive(run.status);
  return (
    <li className="px-4 py-4">
      <div className="flex items-center gap-2 text-[13px]"><Avatar name={run.triggeredBy.displayName} /><span className="font-medium text-ink">{run.triggeredBy.displayName}</span><span className="ml-auto text-muted">{timeAgo(run.createdAt)}</span></div>
      {prompt && <p className="mt-2.5 rounded-md bg-canvas px-3 py-2 whitespace-pre-wrap text-ink">{prompt}</p>}
      <div className="mt-3 rounded-md border border-line p-3">
        <div className="flex items-center gap-2 text-[13px]"><span className="font-medium text-ink">{stageMeta(run.stage).name} v{run.version}</span><span className="ml-auto"><Tag tone={run.status === 'failed' ? 'secret' : active ? 'brand' : 'ok'}>{STATUS_LABEL[run.status]}</Tag></span></div>
        {active && <div aria-hidden className="mt-2.5 h-[3px] overflow-hidden rounded-full bg-sunken"><div className="h-full w-1/3 animate-slide rounded-full bg-brand" /></div>}
        {events.length > 0 && <ul className="mt-2.5 space-y-1 text-[13px]">{events.map((e, i) => <EventLine key={i} event={e} />)}</ul>}
        {run.errorMessage && <p className="mt-2 text-[13px] text-danger">{run.errorMessage}</p>}
        {typeof run.outputSummary?.text === 'string' && <p className="mt-2.5 border-t border-line pt-2.5 break-words whitespace-pre-wrap text-ink">{run.outputSummary.text}</p>}
        {run.outputSummary?.simulated === true && <p className="mt-2.5 border-t border-line pt-2.5 text-[13px] text-muted">模拟执行，没有调用模型</p>}
      </div>
    </li>
  );
}

export function Copilot() {
  const { task, feed, live } = useWorkbench();
  const slug = useParams<{ stage?: string }>().stage;
  const stage = STAGES.find((s) => s.slug === slug) ?? STAGES[0]!;
  const { data } = useRuns(task.id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const choice = useEngineChoice(stage.key);
  const runs = useMemo(() => [...(data?.runs ?? [])].reverse(), [data]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [runs.length, feed.length]);

  const ready = !!text.trim() && !choice.problem && !busy;
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await api(`/api/tasks/${task.id}/stages/${stage.key}/runs`, { method: 'POST', body: { ...choice.body, prompt: text, source: 'copilot' } });
      setText('');
      refreshTask(task.id);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        {runs.length ? (
          <ul className="divide-y divide-line">{runs.map((r) => <RunEntry key={r.id} run={r} liveEvents={feed.filter((f) => f.runId === r.id).map((f) => f.event)} />)}</ul>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <span className="mb-4 flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand"><Sparkles size={20} /></span>
            <p className="font-semibold text-ink">用文字描述修改</p>
            <p className="mt-1 text-muted">例如「客厅沙发改为靠北墙」。每次发送都会产生新版本，运行过程显示在这里。</p>
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-line p-3">
        {!live && <p className="mb-2 flex items-center gap-1.5 text-[13px] text-muted"><LoaderCircle size={13} className="animate-spin" />正在连接实时更新</p>}
        {task.can.edit ? (
          <>
          <div className="mb-2.5"><p className="mb-1.5 text-[13px] font-medium text-ink">在哪里执行</p><EngineSelect {...choice} size="sm" /></div>
          <div className="rounded-md border border-edge bg-surface p-2 transition-shadow focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgb(11_92_107/0.16)]">
            <textarea value={text} rows={3} maxLength={8000} aria-label="修改要求" placeholder={`对「${stage.name}」提出修改要求`}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
              className="block w-full resize-none bg-transparent px-1.5 pt-1 text-ink outline-none placeholder:text-faint" />
            <div className="mt-1.5 flex justify-end">
              <Button size="icon" variant="primary" aria-label="发送" title="发送（Ctrl + Enter）" disabled={!ready} onClick={send}>{busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={17} />}</Button>
            </div>
          </div>
          </>
        ) : (
          <p className="rounded-sm bg-canvas p-3 text-[13px] text-muted">只读任务不能下达修改要求，复刻为自己的任务后可以使用。</p>
        )}
      </div>
    </>
  );
}
