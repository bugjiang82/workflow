'use client';
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import { downloadUrl } from '@/lib/api';
import { Button, IconButton, buttonClass, cx } from './ui';

/// 3D 模型和图纸预览共用的部分：后台打开文件、进度、失败提示、放大到整个窗口

type Message<D> = { type: 'progress'; ratio: number } | { type: 'parsing' } | { type: 'done'; data: D } | { type: 'error'; message: string };
type Phase<D> = { at: 'loading'; ratio: number } | { at: 'parsing' } | { at: 'ready'; data: D } | { at: 'failed'; message: string };

/** open 负责启动后台线程并把文件地址发过去 */
export function useOpenedFile<D>(file: ArtifactDto, open: (url: string) => Worker, crashed: string) {
  const [phase, setPhase] = useState<Phase<D>>({ at: 'loading', ratio: 0 });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ open, crashed });
  latest.current = { open, crashed };
  useEffect(() => {
    setPhase({ at: 'loading', ratio: 0 });
    const worker = latest.current.open(downloadUrl(file.id));
    worker.onmessage = ({ data: m }: MessageEvent<Message<D>>) => {
      if (m.type === 'progress') setPhase({ at: 'loading', ratio: m.ratio });
      else if (m.type === 'parsing') setPhase({ at: 'parsing' });
      else {
        worker.terminate();
        setPhase(m.type === 'done' ? { at: 'ready', data: m.data } : { at: 'failed', message: m.message });
      }
    };
    worker.onerror = () => setPhase({ at: 'failed', message: latest.current.crashed });
    return () => worker.terminate();
  }, [file.id, attempt]);
  return { phase, retry: () => setAttempt((n) => n + 1), fail: (message: string) => setPhase({ at: 'failed', message }) };
}

export function ViewerShell<D>({ file, noun, reading, opened: { phase, retry }, children }: {
  file: ArtifactDto; noun: string; reading: string; opened: ReturnType<typeof useOpenedFile<D>>; children: (data: D, expand: ReactNode) => ReactNode;
}) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!wide) return;
    // 先让打开着的下拉框和浮层响应 Esc
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setWide(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide]);
  return (
    <div className={cx('bg-sunken', wide ? 'fixed inset-0 z-30' : 'relative size-full')}>
      {phase.at === 'ready' ? children(phase.data, <span className={float}><IconButton label={wide ? '退出放大' : '放大查看'} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton></span>)
        : phase.at === 'failed' ? (
          <div role="alert" className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="max-w-sm text-ink">{phase.message}</p>
            <div className="flex gap-2">
              <Button onClick={retry}><RotateCcw size={15} />重试</Button>
              <a href={downloadUrl(file.id)} download className={buttonClass()}>下载{noun}</a>
            </div>
          </div>
        ) : (
          <div role="status" className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="h-1 w-48 overflow-hidden rounded-full bg-surface">
              {phase.at === 'loading' ? <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${phase.ratio * 100}%` }} /> : <div className="h-full w-1/3 animate-slide rounded-full bg-brand" />}
            </div>
            <p className="text-muted">{phase.at === 'loading' ? `正在下载${noun} ${Math.round(phase.ratio * 100)}%` : reading}</p>
          </div>
        )}
    </div>
  );
}

/** 浮在画面上的控件底板 */
export const float = 'rounded-md bg-surface shadow-card';

export function Toggle({ label, value, onChange, items }: { label: string; value: boolean; onChange: (v: boolean) => void; items: [off: string, on: string] }) {
  return (
    <div role="group" aria-label={label} className={cx(float, 'flex p-0.5')}>
      {items.map((text, i) => <Button key={text} size="sm" variant="ghost" aria-pressed={value === !!i} className={cx('h-7 px-2.5', value === !!i && 'bg-brand-soft text-brand')} onClick={() => onChange(!!i)}>{text}</Button>)}
    </div>
  );
}

export const Check = ({ label, checked, onChange, swatch }: { label: string; checked: boolean; onChange: () => void; swatch?: string }) => (
  <label className="flex items-start gap-2 rounded-xs px-1 py-1 text-ink hover:bg-canvas">
    <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 size-4 shrink-0 accent-brand" />
    {swatch && <span aria-hidden className="mt-1 size-3 shrink-0 rounded-xs border border-edge" style={{ background: swatch }} />}
    <span className="min-w-0 break-all">{label}</span>
  </label>
);
