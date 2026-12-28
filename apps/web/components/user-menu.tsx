'use client';
import { ChevronsUpDown } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { CurrentUser } from '@archflow/shared-types';
import { api } from '@/lib/api';
import { toast, toastError } from './toast';
import { ActionButton, Avatar, Button, Dialog, DialogActions, Field, Popover } from './ui';

export function UserMenu({ user, compact }: { user: CurrentUser; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await api('/api/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(e.currentTarget)) });
      setOpen(false);
      toast('密码已修改，其他设备需要重新登录');
    } catch (err) {
      toastError(err);
    }
  }
  return (
    <>
      <Popover label="账号" align={compact ? 'end' : 'start'} trigger={
        compact
          ? <button type="button" aria-label={`账号：${user.displayName}`} className="rounded-full"><Avatar name={user.displayName} className="size-8 text-[13px]" /></button>
          : (
            <button type="button" className="flex w-full items-center gap-2.5 rounded-sm p-2 text-left transition-colors hover:bg-ink/5">
              <Avatar name={user.displayName} className="size-8 text-[13px]" />
              <span className="min-w-0 flex-1 leading-tight"><span className="block truncate font-medium text-ink">{user.displayName}</span><span className="text-xs text-muted">{user.role === 'admin' ? '系统管理员' : '设计师'}</span></span>
              <ChevronsUpDown size={15} className="text-muted" />
            </button>
          )
      }>
        <div className="flex items-center gap-3">
          <Avatar name={user.displayName} className="size-10 text-base" />
          <div className="min-w-0"><p className="truncate font-semibold text-ink">{user.displayName}</p><p className="truncate text-muted">{user.username}</p></div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button size="sm" onClick={() => setOpen(true)}>修改密码</Button>
          <ActionButton size="sm" action={async () => { await api('/api/auth/logout', { method: 'POST' }); location.replace('/login'); }}>退出登录</ActionButton>
        </div>
      </Popover>
      <Dialog open={open} onOpenChange={setOpen} title="修改密码">
        <form onSubmit={changePassword} className="space-y-4">
          <Field label="当前密码">{(id) => <input id={id} name="currentPassword" type="password" required autoComplete="current-password" className="field" />}</Field>
          <Field label="新密码" hint="至少 8 位">{(id) => <input id={id} name="newPassword" type="password" required minLength={8} autoComplete="new-password" className="field" />}</Field>
          <DialogActions><Button onClick={() => setOpen(false)}>取消</Button><Button type="submit" variant="primary">修改密码</Button></DialogActions>
        </form>
      </Dialog>
    </>
  );
}
