'use client';
import { Copy, Download, FolderPlus, LayoutGrid, List, Lock, MoreHorizontal, Plus, RotateCcw, Search, SearchX, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useEffect, useState, type ReactNode } from 'react';
import { STAGES, stageMeta, type TaskSummary } from '@archflow/shared-types';
import { AppShell, PageHeader } from '@/components/app-shell';
import { CreateTaskDialog, DeleteTaskDialog, DownloadsDialog, useFork } from '@/components/task-actions';
import { toast } from '@/components/toast';
import { ActionButton, Avatar, Button, Empty, IconButton, Menu, Segmented, Select, Skeleton, Tag, cx } from '@/components/ui';
import { api, previewUrl, refreshLists, useTasks, useTrashFiles } from '@/lib/api';
import { daysUntil, shareText, timeAgo } from '@/lib/format';

type Scope = 'mine' | 'shared' | 'trash';
const HEAD: Record<Scope, { title: string; description: string }> = {
  mine: { title: '我的任务', description: '你创建的全部项目' },
  shared: { title: '团队共享大厅', description: '同事分享给你或全团队的项目' },
  trash: { title: '个人回收站', description: '删除的内容保留 30 天，到期自动清除' },
};

/** 没有图片的项目用一张抽象体块图做封面，同一项目始终是同一张 */
const placeholder = (id: string) => `/art/study-${[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 4}.webp`;
const Cover = ({ task, className, width = 640 }: { task: TaskSummary; className?: string; width?: 160 | 640 }) => (
  <img src={task.coverId ? previewUrl(task.coverId, width) : placeholder(task.id)} alt="" loading="lazy" className={cx('size-full object-cover', className)} />
);

const done = (t: TaskSummary) => STAGES.filter((s) => t.stageVersions[s.key] > 0).length;
const Progress = ({ task }: { task: TaskSummary }) => (
  <div className="flex gap-[3px]" role="img" aria-label={`6 个阶段中 ${done(task)} 个已有版本`}>
    {STAGES.map((s) => <span key={s.key} title={`${s.name}：${task.stageVersions[s.key] ? `v${task.stageVersions[s.key]}` : '未开始'}`} className={cx('h-1 flex-1 rounded-full', task.stageVersions[s.key] ? 'bg-brand' : 'bg-sunken')} />)}
  </div>
);

interface RowProps { task: TaskSummary; menu: ReactNode; restore: () => Promise<unknown> }
const meta = (t: TaskSummary) => (t.deletedAt ? `${daysUntil(t.purgeAt!)} 天后清除` : timeAgo(t.updatedAt));
const Title = ({ task }: { task: TaskSummary }) =>
  task.deletedAt ? <>{task.title}</> : <Link href={`/tasks/${task.id}`} className="outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-brand">{task.title}</Link>;
const Secret = () => <Tag tone="secret"><Lock size={11} />涉密</Tag>;

function TaskCard({ task, menu, restore }: RowProps) {
  return (
    <article className={cx('group relative flex flex-col overflow-hidden rounded-lg bg-surface shadow-card transition-shadow', !task.deletedAt && 'hover:shadow-float')}>
      <div className="relative aspect-[16/10] overflow-hidden bg-sunken">
        <Cover task={task} className={task.deletedAt ? 'opacity-60 grayscale' : ''} />
        {task.securityLevel === 'internal_only' && <span className="absolute top-3 left-3"><Secret /></span>}
      </div>
      <div className="flex flex-1 flex-col px-4 pt-3.5 pb-3.5">
        <div className="flex items-start gap-2">
          <h2 className="line-clamp-1 flex-1 text-[15px]" title={task.title}><Title task={task} /></h2>
          {!task.deletedAt && <span className="relative z-10 -my-1.5 -mr-1.5">{menu}</span>}
        </div>
        <p className="mt-0.5 line-clamp-1 min-h-[1.55em] text-[13px] text-muted">{task.description}</p>
        <div className="mt-3.5"><Progress task={task} /></div>
        <div className="mt-3 flex items-center gap-2 text-[13px] text-muted">
          <Avatar name={task.owner.displayName} /><span className="truncate text-text">{task.owner.displayName}</span>
          <span className="ml-auto shrink-0">{meta(task)}</span>
        </div>
        {task.deletedAt && <ActionButton size="sm" className="mt-3.5" icon={<RotateCcw size={14} />} action={restore}>恢复任务</ActionButton>}
      </div>
    </article>
  );
}

function TaskRow({ task, menu, restore }: RowProps) {
  return (
    <li className="group relative flex items-center gap-4 px-4 py-3 transition-colors hover:bg-canvas">
      <div className="h-12 w-[76px] shrink-0 overflow-hidden rounded-xs bg-sunken"><Cover task={task} width={160} /></div>
      <div className="min-w-0 flex-[2]"><h2 className="flex items-center gap-2 text-sm"><span className="truncate"><Title task={task} /></span>{task.securityLevel === 'internal_only' && <Secret />}</h2><p className="truncate text-[13px] text-muted">{task.description || shareText(task)}</p></div>
      <div className="w-32 shrink-0 max-lg:hidden"><p className="mb-1.5 text-[13px]">{stageMeta(task.currentStage).name}</p><Progress task={task} /></div>
      <div className="flex w-28 shrink-0 items-center gap-2 text-[13px] max-sm:hidden"><Avatar name={task.owner.displayName} /><span className="truncate">{task.owner.displayName}</span></div>
      <span className="w-24 shrink-0 text-right text-[13px] text-muted max-sm:hidden">{meta(task)}</span>
      <span className="relative z-10">{task.deletedAt ? <ActionButton size="sm" action={restore}>恢复任务</ActionButton> : menu}</span>
    </li>
  );
}

function TrashedFiles() {
  const { data } = useTrashFiles(true);
  if (!data?.artifacts.length) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-base">单独删除的文件</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-lg bg-surface shadow-card">
        {data.artifacts.map((a) => (
          <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink">{a.fileName}</p><p className="truncate text-[13px] text-muted">来自「{a.taskTitle}」</p></div>
            <ActionButton size="sm" action={async () => { await api(`/api/artifacts/${a.id}/restore`, { method: 'POST' }); refreshLists(); toast('文件已恢复'); }}>恢复文件</ActionButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

function useView() {
  const [view, set] = useState<'grid' | 'list'>('grid');
  useEffect(() => { try { if (localStorage.getItem('archflow.view') === 'list') set('list'); } catch {} }, []);
  return [view, (v: 'grid' | 'list') => { set(v); try { localStorage.setItem('archflow.view', v); } catch {} }] as const;
}

function Dashboard() {
  const raw = useSearchParams().get('scope');
  const scope: Scope = raw === 'shared' || raw === 'trash' ? raw : 'mine';
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [view, setView] = useView();
  const { data, error, isLoading, mutate } = useTasks(scope, useDeferredValue(q.trim()));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<TaskSummary | null>(null);
  const [downloading, setDownloading] = useState<TaskSummary | null>(null);
  const fork = useFork();
  const tasks = sort === 'name' ? [...(data?.tasks ?? [])].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')) : (data?.tasks ?? []);
  const create = <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} />新建任务</Button>;

  const rows = tasks.map((task): RowProps => ({
    task,
    restore: async () => { await api(`/api/tasks/${task.id}/restore`, { method: 'POST' }); refreshLists(); toast('任务已恢复'); },
    menu: (
      <Menu trigger={<IconButton label={`「${task.title}」的更多操作`}><MoreHorizontal size={17} /></IconButton>} items={[
        { label: `下载文件（${task.artifactCount}）`, icon: <Download size={15} />, onSelect: () => setDownloading(task) },
        { label: '复刻为我的任务', icon: <Copy size={15} />, onSelect: () => fork(task) },
        task.can.delete && { label: '删除任务', icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(task) },
      ]} />
    ),
  }));

  return (
    <>
      <PageHeader {...HEAD[scope]}>
        <div className="relative max-sm:flex-1">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索任务" aria-label="搜索任务" className="field w-full pl-9 sm:w-56" />
        </div>
        <Select label="排序方式" value={sort} onChange={setSort} className="w-32 max-sm:hidden" options={[{ value: 'recent', label: scope === 'trash' ? '最近删除' : '最近更新' }, { value: 'name', label: '按名称' }]} />
        <span className="max-sm:hidden"><Segmented label="显示方式" value={view} onChange={setView} items={[{ key: 'grid', label: <LayoutGrid size={15} />, title: '卡片' }, { key: 'list', label: <List size={15} />, title: '列表' }]} /></span>
        {scope === 'mine' && create}
      </PageHeader>

      {error ? (
        <Empty title="任务没有加载出来"><p className="mb-4">{(error as Error).message}</p><Button onClick={() => mutate()}>重新加载</Button></Empty>
      ) : isLoading ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-5" aria-label="正在加载">{Array.from({ length: 4 }, (_, i) => <div key={i} className="overflow-hidden rounded-lg bg-surface shadow-card"><Skeleton className="aspect-[16/10] rounded-none" /><div className="space-y-3 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div></div>)}</div>
      ) : tasks.length ? (
        view === 'grid'
          ? <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-5">{rows.map((r) => <TaskCard key={r.task.id} {...r} />)}</div>
          : <ul className="divide-y divide-line overflow-hidden rounded-lg bg-surface shadow-card">{rows.map((r) => <TaskRow key={r.task.id} {...r} />)}</ul>
      ) : q ? (
        <Empty icon={<SearchX size={22} />} title={`没有找到「${q}」`}>换个关键词，或到其他分类里查看。</Empty>
      ) : scope === 'mine' ? (
        <Empty icon={<FolderPlus size={22} />} title="创建第一个任务"><p className="mb-5">每个设计项目建一个任务，从上传红线图和任务书开始。</p>{create}</Empty>
      ) : scope === 'shared' ? (
        <Empty icon={<Users size={22} />} title="还没有同事分享的任务">同事把任务设为团队可见，或单独授权给你后，会出现在这里。</Empty>
      ) : (
        <Empty icon={<Trash2 size={22} />} title="回收站是空的">删除的任务会在这里保留 30 天。</Empty>
      )}
      {scope === 'trash' && <TrashedFiles />}
      <CreateTaskDialog open={creating} onOpenChange={setCreating} />
      <DeleteTaskDialog task={deleting} onClose={() => setDeleting(null)} />
      <DownloadsDialog task={downloading} onClose={() => setDownloading(null)} />
    </>
  );
}

export default function DashboardPage() {
  return <Suspense><AppShell><Dashboard /></AppShell></Suspense>;
}
