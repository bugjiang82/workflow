'use client';
import { BadgeCheck, Download, FileBox, FileText, Film, MoreHorizontal, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { UPLOAD_KINDS, type ArtifactDto, type WorkflowStage } from '@archflow/shared-types';
import { api, downloadUrl, previewUrl, refreshLists, refreshTask, uploadFile, useArtifacts } from '@/lib/api';
import { formatSize, timeAgo } from '@/lib/format';
import { toast, toastError } from './toast';
import { Button, IconButton, Menu, Tag, buttonClass, cx } from './ui';
import { useWorkbench } from './workbench';

export function useStageFiles(stage: WorkflowStage, kind?: string) {
  const { task } = useWorkbench();
  return (useArtifacts(task.id).data?.artifacts ?? []).filter((a) => a.stage === stage && (!kind || a.kind === kind));
}

const ALL = Object.keys(UPLOAD_KINDS).map((e) => `.${e}`).join(',');
const kindIcon = (kind: string) => (kind === 'mp4' || kind === 'video' ? <Film size={18} /> : ['dwg', 'dxf', 'skp', 'model'].includes(kind) ? <FileBox size={18} /> : <FileText size={18} />);

/** 某一阶段的文件：整个区域都可拖入上传 */
export function FilesSection({ stage, title, hint, accept = ALL }: { stage: WorkflowStage; title: string; hint: string; accept?: string }) {
  const { task } = useWorkbench();
  const files = useStageFiles(stage);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<{ name: string; ratio: number; left: number } | null>(null);
  const editable = task.can.edit;

  async function send(list: File[]) {
    let ok = 0;
    for (const [i, f] of list.entries()) {
      const report = (ratio: number) => setProgress({ name: f.name, ratio, left: list.length - i - 1 });
      report(0);
      try {
        await uploadFile(task.id, stage, f, report);
        ok++;
      } catch (e) {
        toastError(new Error(`${f.name}：${(e as Error).message}`));
      }
    }
    setProgress(null);
    refreshTask(task.id);
    refreshLists();
    if (ok) toast(`已上传 ${ok} 个文件`);
  }
  const drop = editable && !progress && {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); send([...e.dataTransfer.files]); },
  };

  return (
    <section {...drop}>
      <div className="mb-3 flex min-h-8 items-center gap-2">
        <h3 className="text-[15px]">{title}</h3>{files.length > 0 && <span className="text-muted">{files.length}</span>}
        {editable && files.length > 0 && <Button size="sm" className="ml-auto" disabled={!!progress} onClick={() => input.current?.click()}><Upload size={14} />上传</Button>}
      </div>
      {editable && (
        <input ref={input} type="file" multiple accept={accept} aria-label="选择文件" className="sr-only" tabIndex={-1}
          onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) send(list); }} />
      )}
      {progress && (
        <div role="status" className="mb-3 rounded-md bg-surface px-4 py-3 shadow-card">
          <div className="flex justify-between gap-3"><span className="truncate text-ink">{progress.name}</span><span className="shrink-0 text-muted">{Math.round(progress.ratio * 100)}%{progress.left > 0 && `，还有 ${progress.left} 个`}</span></div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${progress.ratio * 100}%` }} /></div>
        </div>
      )}
      {files.length ? (
        <ul className={cx('divide-y divide-line overflow-hidden rounded-lg bg-surface shadow-card', over && 'outline-2 outline-offset-2 outline-brand')}>
          {files.map((a) => (
            <li key={a.id} className="flex items-center gap-3.5 px-3.5 py-2.5">
              <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-sunken text-muted">
                {a.previewable ? <img src={previewUrl(a.id, 160)} alt="" loading="lazy" className="size-full object-cover" /> : kindIcon(a.kind)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink" title={a.fileName}>{a.fileName}</p>
                <p className="text-[13px] text-muted">{a.fileName.split('.').pop()?.toUpperCase()}，{formatSize(a.sizeBytes)}，{timeAgo(a.createdAt)}</p>
              </div>
              {a.isSelected && <Tag tone="ok"><BadgeCheck size={13} />定稿</Tag>}
              <div className="flex">
                <a href={downloadUrl(a.id)} download aria-label={`下载 ${a.fileName}`} title="下载" className={cx(buttonClass('ghost', 'icon'), 'text-muted hover:text-ink')}><Download size={16} /></a>
                {editable && (
                  <Menu trigger={<IconButton label={`${a.fileName} 的更多操作`}><MoreHorizontal size={17} /></IconButton>} items={[
                    { label: a.isSelected ? '取消定稿' : '设为定稿', icon: <BadgeCheck size={15} />, onSelect: async () => { await api(`/api/artifacts/${a.id}`, { method: 'PATCH', body: { isSelected: !a.isSelected } }); await refreshTask(task.id); refreshLists(); } },
                    task.can.delete && { label: '删除文件', icon: <Trash2 size={15} />, danger: true, onSelect: async () => { await api(`/api/artifacts/${a.id}`, { method: 'DELETE' }); await refreshTask(task.id); refreshLists(); toast('文件已移入回收站，30 天内可恢复'); } },
                  ]} />
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : editable ? (
        <button type="button" disabled={!!progress} onClick={() => input.current?.click()}
          className={cx('flex w-full flex-col items-center rounded-lg border border-dashed px-6 py-9 text-center transition-colors', over ? 'border-brand bg-brand-soft' : 'border-edge bg-surface hover:border-brand hover:bg-brand-soft/40')}>
          <span className="mb-3 flex size-10 items-center justify-center rounded-md bg-brand-soft text-brand"><Upload size={18} /></span>
          <span className="font-medium text-ink">选择文件，或拖到这里</span>
          <span className="mt-0.5 text-[13px] text-muted">{hint}</span>
        </button>
      ) : <p className="rounded-lg bg-surface px-4 py-6 text-center text-muted shadow-card">还没有文件</p>}
    </section>
  );
}
