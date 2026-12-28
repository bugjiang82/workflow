'use client';
import { Check, FileLock2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { STAGES } from '@archflow/shared-types';
import { SidePanel } from '@/components/side-panel';
import { TopBar } from '@/components/top-bar';
import { Empty, Skeleton, buttonClass, cx } from '@/components/ui';
import { WorkbenchProvider } from '@/components/workbench';
import { useRuns, useTask } from '@/lib/api';
import { STAGE_ICON } from '@/lib/stage-icons';

function StageNav({ taskId, slug, versions }: { taskId: string; slug?: string; versions: Record<string, number> }) {
  const runs = useRuns(taskId).data?.runs ?? [];
  const current = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // 新版 Chrome 的 scrollIntoView 会返回 Promise，不能直接作为 effect 的返回值
    current.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [slug]);
  return (
    <nav aria-label="工作流阶段" className="shrink-0 border-line bg-surface max-md:overflow-x-auto max-md:border-b md:w-56 md:overflow-y-auto md:border-r">
      <ol className="flex gap-1 p-2 md:flex-col md:p-3">
        {STAGES.map((s) => {
          const Icon = STAGE_ICON[s.key];
          const active = s.slug === slug;
          const v = versions[s.key]!;
          const final = runs.some((r) => r.stage === s.key && r.isFinalized);
          return (
            <li key={s.key} className="shrink-0">
              <Link ref={active ? current : undefined} href={`/tasks/${taskId}/${s.slug}`} aria-current={active ? 'page' : undefined}
                className={cx('flex items-center gap-3 rounded-md px-2.5 py-2 transition-colors', active ? 'bg-brand-soft' : 'hover:bg-ink/5')}>
                <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-sm transition-colors', active ? 'bg-brand text-white' : 'bg-sunken text-muted')}><Icon size={16} /></span>
                <span className="leading-tight">
                  <span className={cx('block font-medium whitespace-nowrap', active ? 'text-brand-deep' : 'text-ink')}>{s.name}</span>
                  <span className="flex items-center gap-1 text-xs text-muted max-md:hidden">{final && <Check size={12} strokeWidth={3} className="text-ok" />}{final ? '已定稿' : v ? `v${v}` : '未开始'}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export default function TaskLayout({ children }: { children: ReactNode }) {
  const { id, stage } = useParams<{ id: string; stage?: string }>();
  const { data, error } = useTask(id);

  // 出错优先于缓存：权限被收回后不再显示旧内容
  if (error && (error.status === 403 || error.status === 404 || !data))
    return <main className="flex min-h-dvh items-center justify-center p-4"><Empty icon={<FileLock2 size={22} />} title="打不开这个任务"><p className="mb-5">{error.message}</p><Link href="/dashboard" className={buttonClass('primary')}>回到任务大厅</Link></Empty></main>;
  if (!data) return <div aria-label="正在打开任务" className="flex h-dvh flex-col"><div className="h-14 border-b border-line bg-surface" /><div className="flex flex-1"><div className="w-56 border-r border-line bg-surface max-md:hidden" /><div className="flex-1 space-y-5 p-8"><Skeleton className="h-7 w-40" /><Skeleton className="aspect-[16/9] max-w-5xl rounded-lg" /></div></div></div>;
  const task = data.task;

  return (
    <WorkbenchProvider key={task.id} task={task}>
      <div className="flex h-dvh flex-col">
        <TopBar />
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <StageNav taskId={task.id} slug={stage} versions={task.stageVersions} />
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
          <SidePanel />
        </div>
      </div>
    </WorkbenchProvider>
  );
}
