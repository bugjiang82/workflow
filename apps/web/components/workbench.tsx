'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { EngineEvent, TaskDetail, TaskStreamEvent, WorkflowStage } from '@archflow/shared-types';
import { refreshLists, refreshTask } from '@/lib/api';

export interface FeedItem { key: number; runId: string; stage: WorkflowStage; version: number; event: EngineEvent; }
export type PanelTab = 'params' | 'copilot';

interface Workbench {
  task: TaskDetail;
  feed: FeedItem[];
  live: boolean;
  /** 右侧面板。参数内容由各阶段页面渲染到 slot 中，切换标签时表单状态不丢 */
  panel: { open: boolean; tab: PanelTab; show: (tab: PanelTab) => void; close: () => void; slot: HTMLElement | null; setSlot: (el: HTMLElement | null) => void };
}
const Ctx = createContext<Workbench | null>(null);
export const useWorkbench = () => useContext(Ctx)!;

let seq = 0;

/** 订阅任务事件流：执行日志进入副驾驶面板，其余事件触发数据刷新 */
export function WorkbenchProvider({ task, children }: { task: TaskDetail; children: ReactNode }) {
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [live, setLive] = useState(false);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PanelTab>('params');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setOpen(matchMedia('(min-width: 1024px)').matches), []);
  useEffect(() => {
    const es = new EventSource(`/api/tasks/${task.id}/events`);
    es.onopen = () => {
      setLive(true);
      refreshTask(task.id); // 断线期间的变化在重连后补齐
    };
    es.onerror = () => {
      setLive(false);
      refreshTask(task.id);
    };
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as TaskStreamEvent;
      if (e.type === 'run.event') {
        const { type: _, ...item } = e;
        setFeed((f) => [...f.slice(-199), { key: ++seq, ...item }]);
      } else {
        refreshTask(task.id);
        refreshLists();
      }
    };
    return () => es.close();
  }, [task.id]);
  const panel = { open, tab, show: (t: PanelTab) => { setTab(t); setOpen(true); }, close: () => setOpen(false), slot, setSlot };
  return <Ctx.Provider value={{ task, feed, live, panel }}>{children}</Ctx.Provider>;
}
