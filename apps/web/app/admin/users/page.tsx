'use client';
import { Copy, KeyRound, Lock, MoreHorizontal, Power, ShieldCheck, ShieldOff, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useState, type FormEvent } from 'react';
import type { AdminUserDto } from '@archflow/shared-types';
import { AppShell, PageHeader } from '@/components/app-shell';
import { toast } from '@/components/toast';
import { ActionButton, Avatar, Button, Dialog, DialogActions, Empty, Field, IconButton, Menu, Select, Skeleton, Tag, buttonClass, cx } from '@/components/ui';
import { api, useAdminUsers, useMe } from '@/lib/api';
import { timeAgo } from '@/lib/format';

type Issued = { user: AdminUserDto; password: string };

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch {
    toast('浏览器不允许自动复制，请手动选中复制');
  }
}

function CreateForm({ onDone, onCancel }: { onDone: (r: Issued) => void; onCancel: () => void }) {
  const [role, setRole] = useState('designer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      onDone(await api<Issued>('/api/admin/users', { method: 'POST', body: { username: f.get('username'), displayName: f.get('displayName'), role } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} autoComplete="off" className="space-y-5">
      <Field label="姓名">{(id) => <input id={id} name="displayName" required maxLength={40} placeholder="例如：陈工" className="field" />}</Field>
      <Field label="用户名" hint="小写字母和数字，2 到 32 位，用来登录">{(id) => <input id={id} name="username" required autoCapitalize="none" spellCheck={false} placeholder="例如：chen" className="field" />}</Field>
      <Field label="身份">{(id) => <Select id={id} value={role} onChange={setRole} options={[{ value: 'designer', label: '设计师' }, { value: 'admin', label: '系统管理员', note: '可管理账号与模型' }]} />}</Field>
      {error && <p role="alert" className="rounded-sm bg-danger-soft px-3 py-2 text-danger">{error}</p>}
      <DialogActions><Button onClick={onCancel}>取消</Button><Button type="submit" variant="primary" disabled={busy}>开通账号</Button></DialogActions>
    </form>
  );
}

function Users() {
  const me = useMe();
  const isAdmin = me?.role === 'admin';
  const { data, error, mutate } = useAdminUsers(isAdmin);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<AdminUserDto | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  if (me && !isAdmin) return <Empty icon={<Lock size={22} />} title="只有系统管理员可以管理账号"><Link href="/dashboard" className={cx(buttonClass('primary'), 'mt-4')}>回到任务大厅</Link></Empty>;
  const patch = async (u: AdminUserDto, body: object, message: string) => { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body }); await mutate(); toast(message); };

  return (
    <div className="max-w-5xl">
      <PageHeader title="账号管理" description="为同事开通账号、重置密码或停用账号"><Button variant="primary" onClick={() => setCreating(true)}><UserPlus size={16} />开通账号</Button></PageHeader>
      {error ? <Empty title="账号列表没有加载出来"><p className="mb-4">{(error as Error).message}</p><Button onClick={() => mutate()}>重新加载</Button></Empty>
        : !data ? <Skeleton className="h-40 rounded-lg" /> : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg bg-surface shadow-card">
            {data.users.map((u) => (
              <li key={u.id} className="flex items-center gap-4 px-4 py-3">
                <Avatar name={u.displayName} className={cx('size-9 text-sm', !u.isActive && 'opacity-50')} />
                <div className={cx('min-w-0 flex-1', !u.isActive && 'opacity-55')}><p className="flex items-center gap-2"><span className="truncate font-medium text-ink">{u.displayName}</span>{u.role === 'admin' && <Tag tone="brand">管理员</Tag>}{!u.isActive && <Tag>已停用</Tag>}</p><p className="truncate text-[13px] text-muted">{u.username}</p></div>
                <span className="w-24 text-[13px] text-muted max-sm:hidden">{u.taskCount} 个任务</span>
                <span className="w-32 text-[13px] text-muted max-md:hidden">{timeAgo(u.createdAt)}开通</span>
                {u.id === me?.id ? <span className="px-1 text-[13px] text-muted">当前账号</span> : (
                  <Menu trigger={<IconButton label={`${u.displayName} 的更多操作`}><MoreHorizontal size={17} /></IconButton>} items={[
                    { label: '重置密码', icon: <KeyRound size={15} />, onSelect: () => setResetting(u) },
                    u.role === 'admin'
                      ? { label: '取消管理员', icon: <ShieldOff size={15} />, onSelect: () => patch(u, { role: 'designer' }, '已改为设计师') }
                      : { label: '设为管理员', icon: <ShieldCheck size={15} />, onSelect: () => patch(u, { role: 'admin' }, '已设为管理员') },
                    { label: u.isActive ? '停用账号' : '启用账号', icon: <Power size={15} />, danger: u.isActive, onSelect: () => patch(u, { isActive: !u.isActive }, u.isActive ? '账号已停用，立即退出登录' : '账号已启用') },
                  ]} />
                )}
              </li>
            ))}
          </ul>
        )}
      <Dialog open={creating} onOpenChange={setCreating} title="开通账号">{creating && <CreateForm onCancel={() => setCreating(false)} onDone={(r) => { setCreating(false); setIssued(r); mutate(); }} />}</Dialog>
      <Dialog open={!!resetting} onOpenChange={(o) => !o && setResetting(null)} title={`重置「${resetting?.displayName ?? ''}」的密码`} description="会生成新的密码，对方在所有设备上都需要重新登录。">
        <DialogActions>
          <Button onClick={() => setResetting(null)}>取消</Button>
          <ActionButton variant="primary" action={async () => { const r = await api<Issued>(`/api/admin/users/${resetting!.id}/reset-password`, { method: 'POST' }); setResetting(null); setIssued(r); }}>重置密码</ActionButton>
        </DialogActions>
      </Dialog>
      <Dialog open={!!issued} onOpenChange={(o) => !o && setIssued(null)} title="把登录信息发给对方" description="密码只显示这一次，关闭后无法再查看。请提醒对方登录后修改密码。">
        {issued && (
          <>
            <dl className="grid grid-cols-[5rem_1fr] gap-y-2 rounded-md bg-canvas p-4 text-ink"><dt className="text-muted">用户名</dt><dd className="font-medium">{issued.user.username}</dd><dt className="text-muted">密码</dt><dd className="font-medium select-all">{issued.password}</dd></dl>
            <DialogActions><Button onClick={() => copy(`用户名：${issued.user.username}\n密码：${issued.password}`)}><Copy size={15} />复制</Button><Button variant="primary" onClick={() => setIssued(null)}>完成</Button></DialogActions>
          </>
        )}
      </Dialog>
    </div>
  );
}

export default function UsersPage() {
  return <Suspense><AppShell><Users /></AppShell></Suspense>;
}
