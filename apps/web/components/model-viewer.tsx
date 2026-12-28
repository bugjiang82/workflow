'use client';
import { Info, Layers, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import { downloadUrl } from '@/lib/api';
import { VIEWS, createView, missingTextures, type SkpView, type ViewName } from '@/lib/skp-view';
import type { SkpData, SkpMessage } from '@/lib/skp-worker';
import { Button, IconButton, Popover, Select, buttonClass, cx } from './ui';

type Phase = { at: 'loading'; ratio: number } | { at: 'parsing' } | { at: 'ready'; data: SkpData } | { at: 'failed'; message: string };

/** 在浏览器里直接打开 SKP：下载、解析、绘制都在本机完成 */
export default function ModelViewer({ file }: { file: ArtifactDto }) {
  const [phase, setPhase] = useState<Phase>({ at: 'loading', ratio: 0 });
  const [attempt, setAttempt] = useState(0);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    setPhase({ at: 'loading', ratio: 0 });
    const worker = new Worker(new URL('../lib/skp-worker.ts', import.meta.url));
    worker.onmessage = ({ data: m }: MessageEvent<SkpMessage>) => {
      if (m.type === 'progress') setPhase({ at: 'loading', ratio: m.ratio });
      else if (m.type === 'parsing') setPhase({ at: 'parsing' });
      else {
        worker.terminate();
        setPhase(m.type === 'done' ? { at: 'ready', data: m.data } : { at: 'failed', message: m.message });
      }
    };
    worker.onerror = () => setPhase({ at: 'failed', message: '模型没能打开。请刷新页面重试，或下载后用 SketchUp 打开' });
    worker.postMessage({ url: downloadUrl(file.id) });
    return () => worker.terminate();
  }, [file.id, attempt]);

  useEffect(() => {
    if (!wide) return;
    // 先让打开着的下拉框和浮层响应 Esc
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setWide(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide]);

  return (
    <div className={cx('bg-sunken', wide ? 'fixed inset-0 z-30' : 'relative size-full')}>
      {phase.at === 'ready' ? <Canvas data={phase.data} name={file.fileName} wide={wide} setWide={setWide} onFail={(message) => setPhase({ at: 'failed', message })} />
        : phase.at === 'failed' ? (
          <div role="alert" className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="max-w-sm text-ink">{phase.message}</p>
            <div className="flex gap-2">
              <Button onClick={() => setAttempt((n) => n + 1)}><RotateCcw size={15} />重试</Button>
              <a href={downloadUrl(file.id)} download className={buttonClass()}>下载模型</a>
            </div>
          </div>
        ) : (
          <div role="status" className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="h-1 w-48 overflow-hidden rounded-full bg-surface">
              {phase.at === 'loading' ? <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${phase.ratio * 100}%` }} /> : <div className="h-full w-1/3 animate-slide rounded-full bg-brand" />}
            </div>
            <p className="text-muted">{phase.at === 'loading' ? `正在下载模型 ${Math.round(phase.ratio * 100)}%` : '正在读取模型，通常需要十几秒'}</p>
          </div>
        )}
    </div>
  );
}

function Canvas({ data, name, wide, setWide, onFail }: { data: SkpData; name: string; wide: boolean; setWide: (v: boolean) => void; onFail: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<SkpView | null>(null);
  const [scene, setScene] = useState(data.scenes.length ? '0' : '');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(data.scenes[0]?.hiddenLayers ?? data.hiddenTags));
  const [white, setWhite] = useState(false);
  const [edges, setEdges] = useState(true);
  const failed = useRef(onFail);
  failed.current = onFail;

  useEffect(() => {
    try {
      // 用户自己转动或缩放后就不再是某个场景了，清空选择后也能重新点回原场景
      const v = (view.current = createView(box.current!, data, () => setScene('')));
      if (data.scenes.length) v.scene(0);
      else v.view('iso');
    } catch (e) {
      console.error('3D 画面启动失败', e);
      failed.current('这个浏览器没能启动 3D 显示。请用最新版 Chrome 或 Edge 打开，并在浏览器设置里开启「图形加速」');
    }
    return () => { view.current?.dispose(); view.current = null; };
  }, [data]);
  useEffect(() => view.current?.display({ hidden, white, edges }), [data, hidden, white, edges]);

  const pickScene = (i: string) => {
    setScene(i);
    setHidden(new Set(data.scenes[+i]!.hiddenLayers));
    view.current?.scene(+i);
  };
  const showTags = (next: (h: ReadonlySet<string>) => ReadonlySet<string>) => { setScene(''); setHidden(next); };
  const toggle = (tag: string) => showTags((h) => { const next = new Set(h); if (!next.delete(tag)) next.add(tag); return next; });
  const missing = missingTextures(data);
  const notes = [data.incomplete && '模型里有部分内容没能读出', missing > 0 && `${missing} 张贴图的格式浏览器不支持，已用平均色代替`].filter(Boolean).join('；');
  const float = 'rounded-md bg-surface shadow-card';

  return (
    <>
      <div ref={box} role="img" aria-label={`${name} 的三维模型，可拖动旋转`} className="absolute inset-0 overflow-hidden" />
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2 *:pointer-events-auto">
        {data.scenes.length > 0 && <Select label="场景" size="sm" className="w-52 shadow-card" value={scene} placeholder="选择场景" onChange={pickScene} options={data.scenes.map((s, i) => ({ value: String(i), label: s.name || `场景 ${i + 1}` }))} />}
        <div className="ml-auto flex items-center gap-2">
          <div role="group" aria-label="显示方式" className={cx(float, 'flex p-0.5')}>
            {[false, true].map((w) => <Button key={String(w)} size="sm" variant="ghost" aria-pressed={white === w} className={cx('h-7 px-2.5', white === w && 'bg-brand-soft text-brand')} onClick={() => setWhite(w)}>{w ? '白模' : '材质'}</Button>)}
          </div>
          <Popover label="图层与边线" trigger={<Button size="sm"><Layers size={14} />图层</Button>}>
            <Check label="显示边线" checked={edges} onChange={() => setEdges(!edges)} />
            {data.tags.length > 0 && (
              <>
                <div className="mt-3 mb-1 flex items-center justify-between border-t border-line pt-3">
                  <span className="text-[13px] font-medium text-ink">图层</span>
                  <Button size="sm" variant="ghost" onClick={() => showTags(() => new Set())} disabled={!data.tags.some((t) => hidden.has(t))}>全部显示</Button>
                </div>
                <div className="-mx-1 max-h-64 overflow-y-auto px-1">{data.tags.map((t) => <Check key={t} label={t} checked={!hidden.has(t)} onChange={() => toggle(t)} />)}</div>
              </>
            )}
          </Popover>
          <span className={float}><IconButton label={wide ? '退出放大' : '放大查看'} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</IconButton></span>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end gap-x-4 gap-y-2">
        <div role="group" aria-label="标准视角" className={cx(float, 'pointer-events-auto flex p-0.5')}>
          {(Object.keys(VIEWS) as ViewName[]).map((k) => <Button key={k} size="sm" variant="ghost" className="px-2.5" onClick={() => { setScene(''); view.current?.view(k); }}>{VIEWS[k].label}</Button>)}
        </div>
        <p className="mb-1.5 text-[13px] text-muted">左键旋转，右键平移，滚轮缩放</p>
        {notes && <p className={cx(float, 'ml-auto flex max-w-xs gap-1.5 px-2.5 py-1.5 text-[13px] text-text')}><Info size={14} className="mt-0.5 shrink-0 text-muted" />{notes}，请以 SketchUp 为准</p>}
      </div>
    </>
  );
}

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) => (
  <label className="flex items-center gap-2 rounded-xs px-1 py-1 text-ink hover:bg-canvas"><input type="checkbox" checked={checked} onChange={onChange} className="size-4 shrink-0 accent-brand" /><span className="truncate">{label}</span></label>
);
