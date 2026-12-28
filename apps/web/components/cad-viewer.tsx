'use client';
import { Info, Layers, Minus, Plus, Scan, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import type { CadData } from '@/lib/cad-types';
import { createCadView, type CadView } from '@/lib/cad-view';
import { Button, IconButton, Popover, Select, cx } from './ui';
import { Check, Toggle, ViewerShell, float, useOpenedFile } from './viewer-shell';

/** 在浏览器里直接打开 DWG、DXF：下载、解析、绘制都在本机完成 */
export default function CadViewer({ file }: { file: ArtifactDto }) {
  const opened = useOpenedFile<CadData>(file, (url) => {
    const worker = new Worker(new URL('../lib/cad-worker.ts', import.meta.url));
    worker.postMessage({ url, parser: new URL(process.env.CAD_PARSER!, location.origin).href });
    return worker;
  }, '图纸没能打开。请刷新页面重试，或下载后用 CAD 打开');
  return (
    <ViewerShell file={file} noun="图纸" reading="正在读取图纸，通常需要十几秒" opened={opened}>
      {(data, expand) => <Canvas data={data} name={file.fileName} expand={expand} onFail={opened.fail} />}
    </ViewerShell>
  );
}

function Canvas({ data, name, expand, onFail }: { data: CadData; name: string; expand: ReactNode; onFail: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<CadView | null>(null);
  // 模型空间是空的就直接看第一张图纸
  const first = Math.max(0, data.spaces.findIndex((s) => s.bounds));
  const [space, setSpace] = useState(first);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set(data.layers.flatMap((l, i) => (l.off || l.frozen ? [i] : []))));
  const [mono, setMono] = useState(false);
  const failed = useRef(onFail);
  failed.current = onFail;

  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const color = (n: string) => css.getPropertyValue(`--color-${n}`).trim();
    try {
      view.current = createCadView(box.current!, data, { dark: color('board'), light: '#ffffff', onDark: '#ffffff', onLight: color('ink') }, () => failed.current('显卡中断了画面显示。请点重试，或关掉几个占用显卡的程序'));
    } catch (e) {
      console.error('图纸画面启动失败', e);
      failed.current('这个浏览器没能显示图纸。请用最新版 Chrome 或 Edge 打开，并在浏览器设置里开启「图形加速」');
    }
    return () => { view.current?.dispose(); view.current = null; };
  }, [data]);
  useEffect(() => view.current?.space(space), [data, space]);
  useEffect(() => view.current?.display({ hidden, mono }), [data, hidden, mono]);

  const notes = [
    data.missing.length > 0 && `引用的外部文件没有一起存在图里，显示不出来：${data.missing.slice(0, 3).join('、')}${data.missing.length > 3 ? ` 等 ${data.missing.length} 个` : ''}`,
    data.truncated && '图纸内容太多，只画了一部分',
    data.skipped > 0 && `有 ${data.skipped} 个物体没能画出来`,
  ].filter(Boolean).join('；');

  return (
    <>
      <div ref={box} role="img" aria-label={`图纸 ${name}，可拖动和缩放`} className="absolute inset-0 overflow-hidden bg-board" />
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2 *:pointer-events-auto">
        {data.spaces.length > 1 && <Select label="图纸" size="sm" className="w-60 shadow-card" value={String(space)} onChange={(v) => setSpace(+v)} options={data.spaces.map((s, i) => ({ value: String(i), label: i ? s.name : '模型（全部内容）', disabled: !s.bounds }))} />}
        <div className="ml-auto flex items-center gap-2">
          <Toggle label="显示方式" value={mono} onChange={setMono} items={['彩色', '黑白']} />
          <LayerPanel data={data} hidden={hidden} setHidden={setHidden} />
          {expand}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end gap-x-4 gap-y-2">
        <div role="group" aria-label="缩放" className={cx(float, 'pointer-events-auto flex p-0.5')}>
          <IconButton label="缩小" onClick={() => view.current?.zoom(1 / 1.5)}><Minus size={16} /></IconButton>
          <IconButton label="放大" onClick={() => view.current?.zoom(1.5)}><Plus size={16} /></IconButton>
          <Button size="sm" variant="ghost" className="h-9 px-2.5" onClick={() => view.current?.fit()}><Scan size={15} />看全图</Button>
        </div>
        <p className={cx('mb-2 text-[13px]', mono ? 'text-muted' : 'text-edge')}>拖动平移，滚轮缩放</p>
        {notes && <p className={cx(float, 'ml-auto flex max-w-sm gap-1.5 px-2.5 py-1.5 text-[13px] text-text')}><Info size={14} className="mt-0.5 shrink-0 text-muted" />{notes}</p>}
      </div>
    </>
  );
}

function LayerPanel({ data, hidden, setHidden }: { data: CadData; hidden: ReadonlySet<number>; setHidden: (h: ReadonlySet<number>) => void }) {
  const [query, setQuery] = useState('');
  // 只列画了东西的图层，按名称排
  const used = useMemo(() => {
    const ids = new Set(data.spaces.flatMap((s) => [...s.batches, ...s.texts, ...s.images].flatMap((o) => [o.layer, ...o.parents.filter((p) => data.layers[p]!.frozen)])));
    return [...ids].map((id) => ({ id, ...data.layers[id]! })).sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
  }, [data]);
  const words = query.trim().toLowerCase();
  const shown = words ? used.filter((l) => l.name.toLowerCase().includes(words)) : used;
  const change = (ids: number[], show: boolean) => { const next = new Set(hidden); for (const id of ids) if (show) next.delete(id); else next.add(id); setHidden(next); };
  const ids = shown.map((l) => l.id);
  return (
    <Popover label="图层" trigger={<Button size="sm"><Layers size={14} />图层</Button>}>
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input aria-label="查找图层" placeholder={`在 ${used.length} 个图层里查找`} value={query} onChange={(e) => setQuery(e.target.value)} className="field h-9 pl-8" />
      </div>
      <div className="mt-2 flex gap-1">
        <Button size="sm" variant="ghost" onClick={() => change(ids, true)} disabled={!ids.some((i) => hidden.has(i))}>全部显示</Button>
        <Button size="sm" variant="ghost" onClick={() => change(ids, false)} disabled={ids.every((i) => hidden.has(i))}>全部隐藏</Button>
      </div>
      <div className="-mx-1 mt-1 max-h-72 overflow-y-auto px-1">
        {shown.map((l) => <Check key={l.id} label={l.name} swatch={l.color} checked={!hidden.has(l.id)} onChange={() => change([l.id], hidden.has(l.id))} />)}
        {!shown.length && <p className="px-1 py-3 text-muted">没有找到这个图层</p>}
      </div>
    </Popover>
  );
}
