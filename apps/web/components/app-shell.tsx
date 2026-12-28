'use client';
import { Cpu, LayoutGrid, Trash2, UserCog, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useMe } from '@/lib/api';
import { Brand } from './brand';
import { cx } from './ui';
import { UserMenu } from './user-menu';

/** 任务大厅与管理页共用的框架：左侧导航，右侧内容。窄屏时导航收到顶部 */
export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe();
  const path = usePathname();
  const scope = useSearchParams().get('scope') ?? 'mine';
  const item = (href: string, active: boolean, icon: ReactNode, label: string) => (
    <Link key={href} href={href} aria-current={active ? 'page' : undefined}
      className={cx('flex h-9 shrink-0 items-center gap-2.5 rounded-sm px-2.5 font-medium whitespace-nowrap transition-colors', active ? 'bg-brand-soft text-brand-deep' : 'text-text hover:bg-ink/5')}>
      <span className={active ? 'text-brand' : 'text-muted'}>{icon}</span>{label}
    </Link>
  );
  const home = path === '/dashboard';
  const nav = (
    <>
      {item('/dashboard', home && scope === 'mine', <LayoutGrid size={17} />, '我的任务')}
      {item('/dashboard?scope=shared', home && scope === 'shared', <Users size={17} />, '团队共享大厅')}
      {item('/dashboard?scope=trash', home && scope === 'trash', <Trash2 size={17} />, '个人回收站')}
      {me?.role === 'admin' && <div className="contents md:mt-5 md:block"><p className="mb-1 px-2.5 text-xs text-muted max-md:hidden">系统管理</p>{item('/admin/models', path.startsWith('/admin/models'), <Cpu size={17} />, '模型配置')}{item('/admin/users', path.startsWith('/admin/users'), <UserCog size={17} />, '账号管理')}</div>}
    </>
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="border-line bg-surface max-md:border-b md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:border-r">
        <div className="flex h-16 items-center justify-between px-5"><Link href="/dashboard" aria-label="任务大厅首页"><Brand /></Link><span className="md:hidden">{me && <UserMenu user={me} compact />}</span></div>
        <nav aria-label="主导航" className="flex gap-1 max-md:overflow-x-auto max-md:px-3 max-md:pb-2.5 md:flex-1 md:flex-col md:px-3 md:pt-2">{nav}</nav>
        <div className="border-t border-line p-3 max-md:hidden">{me && <UserMenu user={me} />}</div>
      </aside>
      <main className="min-w-0 px-4 py-6 sm:px-8 md:py-8 2xl:px-12">{children}</main>
    </div>
  );
}

export const PageHeader = ({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div><h1 className="text-[24px] leading-tight tracking-[-0.01em]">{title}</h1>{description && <p className="mt-1.5 text-muted">{description}</p>}</div>
    <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full">{children}</div>
  </div>
);
