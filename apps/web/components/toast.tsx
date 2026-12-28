'use client';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';

type Toast = { id: number; text: string; error: boolean };
let push: ((t: Toast) => void) | undefined;
let seq = 0;
export const toast = (text: string) => push?.({ id: ++seq, text, error: false });
export const toastError = (e: unknown) => push?.({ id: ++seq, text: e instanceof Error ? e.message : String(e), error: true });

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    push = (t) => {
      setItems((s) => [...s.slice(-2), t]);
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== t.id)), t.error ? 6500 : 3200);
    };
    return () => void (push = undefined);
  }, []);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-5 left-5 z-[100] flex flex-col gap-2 pr-5">
      {items.map((t) => (
        <div key={t.id} className="flex max-w-sm animate-pop items-start gap-2.5 rounded-md bg-ink px-4 py-3 text-white shadow-float">
          {t.error ? <CircleAlert size={17} className="mt-0.5 shrink-0 text-[#ff9c91]" /> : <CircleCheck size={17} className="mt-0.5 shrink-0 text-[#7fd6a8]" />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
