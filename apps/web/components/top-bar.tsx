'use client';
import { ChevronRight, Copy, Eye, Lock, MonitorCheck, MonitorX, PanelRight, Pencil, Share2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api, refreshTask, useBridge, useMe } from '@/lib/api';
import { BrandMark } from './brand';
import { ShareDialog, useFork } from './task-actions';
import { toast } from './toast';
import { ActionButton, Button, Dialog, DialogActions, IconButton, Popover, cx } from './ui';
import { UserMenu } from './user-menu';
import { useWorkbench } from './workbench';

function BridgeStatus() {
  const online = useBridge().find((d) => d.online);
  const rows = [
    ['本机小助手', !!online, online ? online.deviceName : '未连接'],
    ['SketchUp', !!online?.suConnected, online?.suConnected ? (online.suVersion ?? '已连接') : '未连接'],
    ['AutoCAD', !!online?.cadConnected, online?.cadConnected ? (online.cadVersion ?? '已连接') : '未连接'],
    ['网站生图', false, '未配置'],
    ['网站视频', false, '未配置'],
  ] as const;
  return (
    <Popover label="本机软件与接口状态" trigger={
      <Button size="sm" variant="ghost" className={online ? 'text-ok' : 'text-muted'}>{online ? <MonitorCheck size={16} /> : <MonitorX size={16} />}<span className="max-xl:sr-only">{online ? '本机已连接' : '本机未连接'}</span></Button>
    }>
      <h3 className="mb-3">连接状态</h3>
      <ul className="space-y-2.5">
        {rows.map(([name, on, text]) => (
          <li key={name} className="flex items-center gap-2.5"><span aria-hidden className={cx('size-2 rounded-full', on ? 'bg-ok' : 'bg-edge')} />{name}<span className={cx('ml-auto', on ? 'text-ink' : 'text-muted')}>{text}</span></li>
        ))}
      </ul>
      {!online && <p className="mt-4 rounded-sm bg-canvas p-3 text-[13px] text-muted">本机小助手正在开发，安装后会自动显示为已连接。</p>}
    </Popover>
  );
}

function SecuritySwitch() {
  const { task } = useWorkbench();
  const [open, setOpen] = useState(false);
  const secret = task.securityLevel === 'internal_only';
  const label = secret ? <><Lock size={12} />涉密</> : <><ShieldCheck size={13} />普通</>;
  const style = cx('inline-flex h-6 shrink-0 items-center gap-1 rounded-xs px-2 text-xs font-medium whitespace-nowrap', secret ? 'bg-danger-soft text-danger' : 'bg-sunken text-muted');
  if (!task.can.manageSharing) return <span className={style}>{label}</span>;
  const locked = secret && task.securityLocked;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="修改涉密等级" className={cx(style, 'transition-colors hover:text-ink')}>{label}</button>
      <Dialog open={open} onOpenChange={setOpen} title={secret ? '改为普通项目' : '改为涉密项目'}
        description={locked ? '这个任务复刻自涉密项目，必须保持涉密，不能改为普通项目。'
          : secret ? '改为普通项目后，项目资料可以发送给云端模型和外部 Agent。'
            : '改为涉密项目后，只能使用内网本地模型，云端模型、外部 Agent 和网站生图都会被禁用。'}>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{locked ? '知道了' : '取消'}</Button>
          {!locked && (
            <ActionButton variant={secret ? 'danger' : 'primary'} action={async () => {
              await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { securityLevel: secret ? 'standard' : 'internal_only' } });
              refreshTask(task.id);
              setOpen(false);
              toast(secret ? '已改为普通项目' : '已改为涉密项目');
            }}>{secret ? '改为普通项目' : '改为涉密项目'}</ActionButton>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}

export function TopBar() {
  const { task, panel } = useWorkbench();
  const me = useMe();
  const fork = useFork();
  const [sharing, setSharing] = useState(false);
  const viewer = task.access === 'viewer';
  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface pr-3 pl-3 sm:pr-4 sm:pl-4">
        <Link href="/dashboard" aria-label="回到任务大厅" className="rounded-sm transition-opacity hover:opacity-80"><BrandMark /></Link>
        <Link href="/dashboard" className="ml-1.5 rounded-xs text-muted hover:text-ink max-md:hidden">任务</Link>
        <ChevronRight size={14} aria-hidden className="shrink-0 text-faint max-md:hidden" />
        <h1 className="min-w-0 truncate text-[15px]" title={task.title}>{task.title}</h1>
        <SecuritySwitch />
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <BridgeStatus />
          <Button size="sm" onClick={() => setSharing(true)}><Share2 size={14} /><span className="max-md:sr-only">分享</span></Button>
          <IconButton label={panel.open ? '收起面板' : '展开面板'} aria-pressed={panel.open} onClick={() => (panel.open ? panel.close() : panel.show(panel.tab))} className={panel.open ? 'bg-ink/6 text-ink' : ''}><PanelRight size={17} /></IconButton>
          {me && <span className="ml-1.5 flex"><UserMenu user={me} compact /></span>}
        </div>
      </header>
      {task.access !== 'owner' && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 bg-warn-soft px-4 py-2 text-warn">
          {viewer ? <Eye size={16} /> : <Pencil size={15} />}
          <p className="min-w-0 flex-1">{viewer ? `${task.owner.displayName} 的任务，你可以查看和下载，不能修改。` : `${task.owner.displayName} 的任务，你可以修改和运行，每次运行产生新版本。只有创建者能删除。`}</p>
          {viewer && <ActionButton size="sm" icon={<Copy size={14} />} action={() => fork(task)}>复刻为我的任务</ActionButton>}
        </div>
      )}
      <ShareDialog taskId={task.id} open={sharing} onOpenChange={setSharing} />
    </>
  );
}
