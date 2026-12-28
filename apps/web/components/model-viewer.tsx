'use client';
import { Info, Layers } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import { VIEWS, createView, missingTextures, type SkpView, type ViewName } from '@/lib/skp-view';
import type { SkpData } from '@/lib/skp-worker';
import { Button, Popover, Select, cx } from './ui';
import { Check, Toggle, ViewerShell, float, useOpenedFile } from './viewer-shell';

/** 在浏览器里直接打开 SKP：下载、解析、绘制都在本机完成 */
export default function ModelViewer({ file }: { file: ArtifactDto }) {
  const opened = useOpenedFile<SkpData>(file, (url) => {
    const worker = new Worker(new URL('../lib/skp-worker.ts', import.meta.url));
    worker.postMessage({ url });
    return worker;
  }, '模型没能打开。请刷新页面重试，或下载后用 SketchUp 打开');
  return (
    <ViewerShell file={file} noun="模型" reading="正在读取模型，通常需要十几秒" opened={opened}>
      {(data, expand) => <Canvas data={data} name={file.fileName} expand={expand} onFail={opened.fail} />}
    </ViewerShell>
  );
}

function Canvas({ data, name, expand, onFail }: { data: SkpData; name: string; expand: ReactNode; onFail: (message: string) => void }) {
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

  return (
    <>
      <div ref={box} role="img" aria-label={`${name} 的三维模型，可拖动旋转`} className="absolute inset-0 overflow-hidden" />
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2 *:pointer-events-auto">
        {data.scenes.length > 0 && <Select label="场景" size="sm" className="w-52 shadow-card" value={scene} placeholder="选择场景" onChange={pickScene} options={data.scenes.map((s, i) => ({ value: String(i), label: s.name || `场景 ${i + 1}` }))} />}
        <div className="ml-auto flex items-center gap-2">
          <Toggle label="显示方式" value={white} onChange={setWhite} items={['材质', '白模']} />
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
          {expand}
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
