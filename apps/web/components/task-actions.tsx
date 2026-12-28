'use client';
import { Download, Eye, Lock, Pencil, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { STAGES, TRASH_RETENTION_DAYS, type MemberPermission, type ShareMode, type TaskDetail, type TaskSummary } from '@archflow/shared-types';
import { api, downloadUrl, refreshLists, refreshTask, useArtifacts, useTask, useUsers } from '@/lib/api';
import { SHARE_LABEL, formatSize } from '@/lib/format';
import { toast, toastError } from './toast';
import { ActionButton, Avatar, Button, Dialog, DialogActions, Empty, Field, IconButton, RadioCards, Select, buttonClass } from './ui';

export function useFork() {
  const router = useRouter();
  return async (task: TaskSummary) => {
    const r = await api<{ task: TaskDetail }>(`/api/tasks/${task.id}/fork`, { method: 'POST' });
    refreshLists();
    toast('已复刻为你的任务');
    router.push(`/tasks/${r.task.id}`);
  };
}

export function CreateTaskDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const r = await api<{ task: TaskDetail }>('/api/tasks', {
        method: 'POST',
        body: { title: f.get('title'), description: f.get('description') || null, securityLevel: f.get('secret') ? 'internal_only' : 'standard' },
      });
      router.push(`/tasks/${r.task.id}`);
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="新建任务">
      <form onSubmit={submit} className="space-y-4">
        <Field label="项目名称">{(id) => <input id={id} name="title" required maxLength={120} placeholder="例如：滨江壹号 180㎡ 样板间" className="field" />}</Field>
        <Field label="说明（选填）">{(id) => <textarea id={id} name="description" rows={3} maxLength={2000} className="field" />}</Field>
        <label className="flex items-start gap-3 rounded-md border border-line px-3.5 py-3 hover:border-edge">
          <input type="checkbox" name="secret" className="mt-1 size-4 accent-brand" />
          <span><span className="font-medium text-ink">涉密项目</span><span className="block text-[13px] text-muted">只能使用内网本地模型，云端引擎全部禁用</span></span>
        </label>
        <DialogActions>
          <Button onClick={() => onOpenChange(false)}>取消</Button>
          <Button type="submit" variant="primary" disabled={busy}>新建任务</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function DeleteTaskDialog({ task, onClose, onDeleted }: { task: TaskSummary | null; onClose: () => void; onDeleted?: () => void }) {
  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && onClose()} title={`删除「${task?.title ?? ''}」`}
      description={`任务会移入你的回收站，${TRASH_RETENTION_DAYS} 天内可以恢复。同事将立即无法访问。`}>
      <DialogActions>
        <Button onClick={onClose}>取消</Button>
        <ActionButton variant="danger" action={async () => {
          await api(`/api/tasks/${task!.id}`, { method: 'DELETE' });
          refreshLists();
          toast('已移入回收站');
          onClose();
          onDeleted?.();
        }}>删除任务</ActionButton>
      </DialogActions>
    </Dialog>
  );
}

export function DownloadsDialog({ task, onClose }: { task: TaskSummary | null; onClose: () => void }) {
  const { data } = useArtifacts(task?.id ?? null);
  return (
    <Dialog wide open={!!task} onOpenChange={(o) => !o && onClose()} title={`「${task?.title ?? ''}」的文件`}>
      {data && !data.artifacts.length && <Empty title="还没有文件">进入任务后可以在各阶段上传</Empty>}
      <div className="space-y-4">
        {STAGES.map((s) => {
          const files = data?.artifacts.filter((a) => a.stage === s.key) ?? [];
          return files.length > 0 && (
            <section key={s.key}>
              <h3 className="mb-1 text-[13px] text-muted">{s.name}</h3>
              <ul className="divide-y divide-line rounded-md border border-line">
                {files.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 py-2 pr-2 pl-3.5">
                    <span className="min-w-0 flex-1 truncate text-ink" title={a.fileName}>{a.fileName}</span>
                    <span className="text-[13px] text-muted">{formatSize(a.sizeBytes)}</span>
                    <a href={downloadUrl(a.id)} download aria-label={`下载 ${a.fileName}`} className={buttonClass('ghost', 'icon')}><Download size={16} /></a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}

const MODES = [
  { key: 'private', title: SHARE_LABEL.private, hint: '除下方指定成员外，其他人看不到', icon: <Lock size={17} /> },
  { key: 'team_view', title: SHARE_LABEL.team_view, hint: '全员可查看、下载、复刻', icon: <Eye size={17} /> },
  { key: 'team_edit', title: SHARE_LABEL.team_edit, hint: '全员可修改和运行，每次运行产生新版本', icon: <Pencil size={17} /> },
] as const;

export function ShareDialog({ taskId, open, onOpenChange }: { taskId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const task = useTask(taskId).data?.task;
  const users = useUsers(open);
  const [mode, setMode] = useState<ShareMode>('private');
  const [members, setMembers] = useState<{ userId: string; name: string; role: MemberPermission }[]>([]);
  useEffect(() => {
    if (!open || !task) return;
    setMode(task.shareMode);
    setMembers(task.members.map((m) => ({ userId: m.user.id, name: m.user.displayName, role: m.role })));
    // 只在打开时载入一次，避免编辑途中被后台刷新覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!task) return null;
  const editable = task.can.manageSharing;
  const candidates = users.filter((u) => u.id !== task.owner.id && !members.some((m) => m.userId === u.id));

  return (
    <Dialog wide open={open} onOpenChange={onOpenChange} title="分享与权限"
      description={editable ? '无论怎么分享，都只有你能删除这个任务和其中的文件。' : `只有创建者 ${task.owner.displayName} 可以修改分享设置，也只有创建者可以删除任务。`}>
      <div className="space-y-6">
        <section>
          <h3 className="mb-2 text-[13px]">团队范围</h3>
          <RadioCards name="mode" value={mode} onChange={setMode} options={MODES} disabled={!editable} />
        </section>
        <section>
          <h3 className="text-[13px]">指定成员</h3>
          <p className="mb-2.5 text-[13px] text-muted">单独设置的权限优先于团队范围</p>
          {editable && (
            <Select label="添加成员" value="" disabled={!candidates.length} placeholder={candidates.length ? '添加成员' : '没有可添加的同事'}
              options={candidates.map((u) => ({ value: u.id, label: u.displayName, note: u.username }))}
              onChange={(id) => {
                const u = users.find((x) => x.id === id);
                if (u) setMembers((s) => [...s, { userId: u.id, name: u.displayName, role: 'viewer' }]);
              }} />
          )}
          {members.length > 0 && (
            <ul className="mt-2 divide-y divide-line">
              {members.map((m) => (
                <li key={m.userId} className="flex items-center gap-2.5 py-2">
                  <Avatar name={m.name} className="size-7" /><span className="flex-1 truncate text-ink">{m.name}</span>
                  <Select size="sm" className="w-24" label={`${m.name} 的权限`} value={m.role} disabled={!editable} options={[{ value: 'viewer', label: '只读' }, { value: 'editor', label: '可编辑' }]}
                    onChange={(role) => setMembers((s) => s.map((x) => (x.userId === m.userId ? { ...x, role: role as MemberPermission } : x)))} />
                  {editable && <IconButton label={`移除 ${m.name}`} onClick={() => setMembers((s) => s.filter((x) => x.userId !== m.userId))}><X size={16} /></IconButton>}
                </li>
              ))}
            </ul>
          )}
        </section>
        {editable && (
          <DialogActions>
            <Button onClick={() => onOpenChange(false)}>取消</Button>
            <ActionButton variant="primary" action={async () => {
              await api(`/api/tasks/${taskId}/sharing`, { method: 'PUT', body: { shareMode: mode, members: members.map(({ userId, role }) => ({ userId, role })) } });
              refreshTask(taskId);
              refreshLists();
              toast('分享设置已保存');
              onOpenChange(false);
            }}>保存设置</ActionButton>
          </DialogActions>
        )}
      </div>
    </Dialog>
  );
}
