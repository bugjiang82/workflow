'use client';
import { BadgeCheck } from 'lucide-react';
import type { ArtifactDto } from '@archflow/shared-types';
import { previewUrl } from '@/lib/api';
import { cx } from '../ui';

export function Filmstrip({ items, activeId, onPick }: { items: ArtifactDto[]; activeId?: string; onPick: (id: string) => void }) {
  if (items.length < 2 && !items[0]?.isSelected) return null;
  return (
    <div className="mt-3 flex gap-2.5 overflow-x-auto p-0.5 pb-2">
      {items.map((r) => (
        <button key={r.id} type="button" aria-pressed={r.id === activeId} aria-label={`查看 ${r.fileName}`} title={r.fileName} onClick={() => onPick(r.id)}
          className={cx('relative aspect-video w-32 shrink-0 overflow-hidden rounded-sm transition-opacity', r.id === activeId ? 'outline-2 outline-offset-1 outline-brand' : 'opacity-75 hover:opacity-100')}>
          <img src={previewUrl(r.id, 640)} alt="" loading="lazy" className="size-full object-cover" />
          {r.isSelected && <span title="定稿" className="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-ok text-white"><BadgeCheck size={13} /></span>}
        </button>
      ))}
    </div>
  );
}
