import { cx } from './ui';

export const BrandMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={cx('size-7 shrink-0', className)}>
    <rect width="32" height="32" rx="7" className="fill-brand" />
    <path d="M8 24V13.5L16 8l8 5.5V24h-5v-6.5a3 3 0 0 0-6 0V24z" fill="#fff" />
  </svg>
);
export const Brand = () => (
  <span className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em] text-ink"><BrandMark />ArchFlow</span>
);
