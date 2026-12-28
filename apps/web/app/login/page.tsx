'use client';
import { LoaderCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { Brand } from '@/components/brand';
import { CompareSlider } from '@/components/compare-slider';
import { Button, Field } from '@/components/ui';
import { api } from '@/lib/api';

/** 只接受站内路径，避免登录后被带到外部网站 */
const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/dashboard');

function LoginForm() {
  const next = safeNext(useSearchParams().get('next'));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: config } = useSWR('/api/auth/config', (u: string) => api<{ registrationOpen: boolean }>(u));
  const registering = mode === 'register';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/auth/${mode}`, { method: 'POST', body: Object.fromEntries(new FormData(e.currentTarget)) });
      location.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="text-[26px] leading-tight tracking-[-0.01em]">{registering ? '创建账号' : '登录'}</h1>
      <p className="mt-2 text-muted">{registering ? '注册后即可创建项目，并加入团队协作。' : '使用团队账号继续。'}</p>
      <form onSubmit={submit} className="mt-8 space-y-5">
        <Field label="用户名" hint={registering ? '小写字母和数字，2 到 32 位' : undefined}>
          {(id) => <input id={id} name="username" required autoFocus autoComplete="username" autoCapitalize="none" className="field h-11" />}
        </Field>
        {registering && (
          <Field label="姓名" hint="同事会看到这个名字">
            {(id) => <input id={id} name="displayName" required maxLength={40} autoComplete="name" className="field h-11" />}
          </Field>
        )}
        <Field label="密码" hint={registering ? '至少 8 位' : undefined}>
          {(id) => <input id={id} name="password" type="password" required minLength={registering ? 8 : undefined} autoComplete={registering ? 'new-password' : 'current-password'} className="field h-11" />}
        </Field>
        {error && <p role="alert" className="rounded-sm bg-danger-soft px-3 py-2 text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" disabled={busy} className="w-full">{busy && <LoaderCircle size={17} className="animate-spin" />}{registering ? '创建账号' : '登录'}</Button>
      </form>
      {config?.registrationOpen && (
        <p className="mt-6 text-muted">
          {registering ? '已有账号？' : '还没有账号？'}
          <button type="button" onClick={() => { setMode(registering ? 'login' : 'register'); setError(''); }} className="ml-1 font-medium text-brand hover:underline">{registering ? '去登录' : '创建账号'}</button>
        </p>
      )}
    </>
  );
}

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_30rem]">
      <CompareSlider before="/art/villa-clay.webp" after="/art/villa-real.webp" start={46} cover className="max-lg:hidden">
        <p className="pointer-events-none absolute top-12 left-12 text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.2] font-semibold tracking-[-0.02em] text-ink">从一张图纸，<br />到一套完整汇报</p>
      </CompareSlider>
      <div className="flex flex-col px-6 py-8 sm:px-14">
        <Brand />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12"><Suspense><LoginForm /></Suspense></div>
      </div>
    </main>
  );
}
