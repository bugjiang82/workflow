'use client';
import { SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { Copilot } from './copilot';
import { IconButton, Segmented, cx } from './ui';
import { useWorkbench } from './workbench';

export function SidePanel() {
  const { panel } = useWorkbench();
  return (
    <>
      {panel.open && <button type="button" aria-label="关闭面板" onClick={panel.close} className="fixed inset-0 z-20 bg-ink/40 lg:hidden" />}
      <aside aria-label="参数与副驾驶" className={cx('flex min-h-0 w-[22rem] shrink-0 flex-col border-l border-line bg-surface max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-[min(23rem,100vw)] max-lg:shadow-float', !panel.open && 'hidden')}>
        <div className="flex shrink-0 items-center gap-2 border-b border-line p-3">
          <Segmented full label="面板内容" value={panel.tab} onChange={panel.show} items={[
            { key: 'params', label: <><SlidersHorizontal size={14} />参数</> },
            { key: 'copilot', label: <><Sparkles size={14} />AI 副驾驶</> },
          ]} />
          <span className="lg:hidden"><IconButton label="关闭面板" onClick={panel.close}><X size={18} /></IconButton></span>
        </div>
        <div ref={panel.setSlot} className={cx('min-h-0 flex-1 flex-col', panel.tab === 'params' ? 'flex' : 'hidden')} />
        {panel.tab === 'copilot' && <Copilot />}
      </aside>
    </>
  );
}
