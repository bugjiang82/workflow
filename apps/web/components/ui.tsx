'use client';
import { Check, ChevronDown, LoaderCircle, X } from 'lucide-react';
import { Dialog as D, DropdownMenu as M, Popover as P, Select as S, Tooltip as T } from 'radix-ui';
import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { toastError } from './toast';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- 按钮 ---------- */
type Variant = 'primary' | 'outline' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg' | 'icon';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-white shadow-raise hover:bg-brand-deep',
  outline: 'border border-edge bg-surface text-ink shadow-raise hover:bg-canvas',
  ghost: 'text-text hover:bg-ink/6',
  danger: 'bg-danger text-white shadow-raise hover:bg-danger-deep',
};
const SIZE: Record<Size, string> = { sm: 'h-8 px-3 text-[13px]', md: 'h-9 px-3.5', lg: 'h-11 px-5 text-[15px]', icon: 'size-8' };
export const buttonClass = (variant: Variant = 'outline', size: Size = 'md') =>
  cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-45', VARIANT[variant], SIZE[size]);

export function Button({ variant, size, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button type="button" {...p} className={cx(buttonClass(variant, size), className)} />;
}

/** 执行异步操作的按钮：期间显示进度并禁用，失败时提示 */
export function ActionButton({ action, disabled, icon, children, ...p }: Omit<Parameters<typeof Button>[0], 'onClick'> & { action: () => Promise<unknown>; icon?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button {...p} disabled={disabled || busy} aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await action();
        } catch (e) {
          toastError(e);
        } finally {
          setBusy(false);
        }
      }}>
      {busy ? <LoaderCircle size={15} className="animate-spin" /> : icon}
      {children}
    </Button>
  );
}

/** 仅图标的按钮，悬停时说明用途 */
export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <T.Provider delayDuration={350}>
      <T.Root>
        <T.Trigger asChild><button type="button" aria-label={label} {...p} className={cx(buttonClass('ghost', 'icon'), 'text-muted hover:text-ink', className)}>{children}</button></T.Trigger>
        <T.Portal><T.Content sideOffset={6} className="z-[60] animate-fade rounded-xs bg-ink px-2 py-1 text-xs text-white">{label}</T.Content></T.Portal>
      </T.Root>
    </T.Provider>
  );
}

/* ---------- 浮层 ---------- */
export function Dialog({ open, onOpenChange, title, description, children, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; wide?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade bg-ink/40 backdrop-blur-[2px]" />
        <D.Content {...(description ? {} : { 'aria-describedby': undefined })}
          className={cx('fixed top-1/2 left-1/2 z-50 flex max-h-[88dvh] w-[calc(100vw-2rem)] -translate-1/2 animate-pop flex-col rounded-lg bg-surface shadow-float', wide ? 'max-w-[36rem]' : 'max-w-[27rem]')}>
          <div className="px-6 pt-5 pb-1">
            <D.Title className="pr-8 text-lg leading-snug font-semibold text-ink">{title}</D.Title>
            {description && <D.Description className="mt-1.5 text-muted">{description}</D.Description>}
          </div>
          <div className="min-h-0 overflow-y-auto px-6 pt-4 pb-6">{children}</div>
          <D.Close asChild><button aria-label="关闭" className={cx(buttonClass('ghost', 'icon'), 'absolute top-4 right-4 text-muted')}><X size={18} /></button></D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export const DialogActions = ({ children }: { children: ReactNode }) => <div className="flex items-center justify-end gap-2 pt-2">{children}</div>;

export function Popover({ trigger, children, label, align = 'end' }: { trigger: ReactNode; children: ReactNode; label: string; align?: 'start' | 'end' }) {
  return (
    <P.Root>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal><P.Content align={align} sideOffset={8} collisionPadding={12} aria-label={label} className="z-40 w-72 animate-pop rounded-md bg-surface p-4 shadow-float">{children}</P.Content></P.Portal>
    </P.Root>
  );
}

export interface MenuItem { label: string; icon?: ReactNode; danger?: boolean; onSelect: () => unknown }
export function Menu({ trigger, items }: { trigger: ReactNode; items: (MenuItem | false | null | undefined)[] }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} collisionPadding={12} className="z-40 min-w-44 animate-pop rounded-md bg-surface p-1 shadow-float">
          {items.map((i) => i && (
            <M.Item key={i.label} onSelect={async () => { try { await i.onSelect(); } catch (e) { toastError(e); } }}
              className={cx('flex cursor-pointer items-center gap-2.5 rounded-xs px-2.5 py-2 outline-none', i.danger ? 'text-danger data-highlighted:bg-danger-soft' : 'text-ink data-highlighted:bg-canvas')}>
              {i.icon && <span className={i.danger ? '' : 'text-muted'}>{i.icon}</span>}{i.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/* ---------- 表单 ---------- */
export interface Option { value: string; label: string; note?: string; disabled?: boolean }
export function Select({ value, onChange, options, id, label, disabled, size = 'md', className, placeholder }: {
  value: string; onChange: (v: string) => void; options: readonly Option[]; id?: string; label?: string; disabled?: boolean; size?: 'sm' | 'md'; className?: string; placeholder?: string;
}) {
  return (
    <S.Root value={value} onValueChange={onChange} disabled={disabled}>
      <S.Trigger id={id} aria-label={label} className={cx('field flex items-center justify-between gap-2 text-left', size === 'sm' && 'min-h-8 py-1 text-[13px]', className)}>
        <span className="truncate"><S.Value placeholder={placeholder} /></span>
        <S.Icon className="shrink-0 text-muted"><ChevronDown size={15} /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} collisionPadding={12} className="z-[60] max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) animate-pop overflow-hidden rounded-md bg-surface shadow-float">
          <S.Viewport className="p-1">
            {options.map((o) => (
              <S.Item key={o.value} value={o.value} disabled={o.disabled}
                className="flex cursor-pointer items-center gap-2 rounded-xs py-2 pr-2.5 pl-2 text-ink outline-none data-disabled:cursor-not-allowed data-disabled:text-faint data-highlighted:bg-canvas">
                <span className="w-4 shrink-0 text-brand"><S.ItemIndicator><Check size={15} /></S.ItemIndicator></span>
                <S.ItemText>{o.label}</S.ItemText>
                {o.note && <span className="ml-auto pl-3 text-xs text-muted">{o.note}</span>}
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

export function Field({ label, hint, aside, children }: { label: string; hint?: string; aside?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2"><label htmlFor={id} className="text-[13px] font-medium text-ink">{label}</label>{aside}</div>
      {children(id)}
      {hint && <p className="mt-1.5 text-[13px] leading-normal text-muted">{hint}</p>}
    </div>
  );
}

/** 单选卡片组 */
export function RadioCards<T extends string>({ name, value, onChange, options, disabled }: { name: string; value: T; onChange: (v: T) => void; options: readonly { key: T; title: string; hint: string; icon?: ReactNode }[]; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      {options.map((o) => {
        const on = value === o.key;
        return (
          <label key={o.key} className={cx('flex items-start gap-3 rounded-md border px-3.5 py-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', on ? 'border-brand bg-brand-soft/60' : 'border-line hover:border-edge', disabled && 'opacity-60')}>
            {o.icon && <span className={cx('mt-0.5', on ? 'text-brand' : 'text-muted')}>{o.icon}</span>}
            <span className="flex-1"><span className="font-medium text-ink">{o.title}</span><span className="block text-[13px] text-muted">{o.hint}</span></span>
            <input type="radio" name={name} checked={on} disabled={disabled} onChange={() => onChange(o.key)} className="sr-only" />
            <span aria-hidden className={cx('mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border', on ? 'border-brand bg-brand text-white' : 'border-edge')}>{on && <Check size={12} strokeWidth={3} />}</span>
          </label>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, items, label, full }: { value: T; onChange: (v: T) => void; items: readonly { key: T; label: ReactNode; title?: string }[]; label: string; full?: boolean }) {
  return (
    <div role="tablist" aria-label={label} className={cx('inline-flex rounded-sm bg-sunken p-0.5', full && 'flex w-full')}>
      {items.map((t) => (
        <button key={t.key} type="button" role="tab" title={t.title} aria-label={t.title} aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx('flex h-8 items-center justify-center gap-1.5 rounded-[5px] px-3 text-[13px] font-medium whitespace-nowrap transition-colors', full && 'flex-1', value === t.key ? 'bg-surface text-ink shadow-raise' : 'text-muted hover:text-ink')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- 展示 ---------- */
const TONE = { plain: 'bg-sunken text-text', secret: 'bg-danger-soft text-danger', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', brand: 'bg-brand-soft text-brand' };
export const Tag = ({ children, tone = 'plain' }: { children: ReactNode; tone?: keyof typeof TONE }) => (
  <span className={cx('inline-flex h-[22px] shrink-0 items-center gap-1 rounded-xs px-1.5 text-xs font-medium whitespace-nowrap', TONE[tone])}>{children}</span>
);

const AVATAR = ['bg-[#dbe7ea] text-[#0b4a56]', 'bg-[#e9e2d6] text-[#5f4517]', 'bg-[#e3e1ee] text-[#443a78]', 'bg-[#dfe9dc] text-[#2f5a28]', 'bg-[#f0dfdc] text-[#7b3129]'];
export const Avatar = ({ name, className }: { name: string; className?: string }) => (
  <span aria-hidden className={cx('inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold', AVATAR[[...name].reduce((n, c) => n + c.codePointAt(0)!, 0) % AVATAR.length], className)}>{name.slice(0, 1)}</span>
);

export const Empty = ({ title, icon, children }: { title: string; icon?: ReactNode; children?: ReactNode }) => (
  <div className="flex flex-col items-center px-6 py-14 text-center">
    {icon && <span className="mb-4 flex size-12 items-center justify-center rounded-lg bg-surface text-muted shadow-card">{icon}</span>}
    <p className="text-[15px] font-semibold text-ink">{title}</p>
    {children && <div className="mt-1.5 max-w-sm text-muted">{children}</div>}
  </div>
);

export const Skeleton = ({ className }: { className?: string }) => <div className={cx('animate-pulse rounded-sm bg-sunken', className)} />;
