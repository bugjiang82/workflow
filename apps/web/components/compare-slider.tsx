'use client';
import { ChevronsLeftRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from './ui';

/** 白模与效果图拖动对比。用原生 range 承载交互，键盘方向键同样可用 */
export function CompareSlider({ before, after, start = 50, cover, className, children }: {
  before: string; after: string; start?: number; cover?: boolean; className?: string; children?: ReactNode;
}) {
  const [x, setX] = useState(start);
  const fit = cover ? 'object-cover object-[50%_60%]' : 'object-contain';
  const label = 'pointer-events-none absolute bottom-4 rounded-xs bg-ink/55 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-sm transition-opacity';
  return (
    <div className={cx('relative overflow-hidden select-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', className)}>
      <img src={after} alt="渲染成图" draggable={false} className={cx('absolute inset-0 size-full', fit)} />
      <div className="absolute inset-0 bg-sunken" style={{ clipPath: `inset(0 ${100 - x}% 0 0)` }}>
        <img src={before} alt="白模" draggable={false} className={cx('size-full', fit)} />
      </div>
      {children}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-white shadow-[0_0_12px_rgb(0_0_0/0.35)]" style={{ left: `${x}%` }}>
        <span className="absolute top-1/2 left-1/2 flex size-10 -translate-1/2 items-center justify-center rounded-full bg-white text-ink shadow-float"><ChevronsLeftRight size={18} /></span>
      </div>
      <span className={cx(label, 'left-4', x < 12 && 'opacity-0')}>白模</span>
      <span className={cx(label, 'right-4', x > 88 && 'opacity-0')}>成图</span>
      <input type="range" min={0} max={100} step={0.25} value={x} onChange={(e) => setX(+e.target.value)} aria-label="拖动对比白模与成图" className="absolute inset-0 size-full cursor-ew-resize touch-pan-y opacity-0" />
    </div>
  );
}
