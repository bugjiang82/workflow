'use client';
import Link from 'next/link';
import { Empty, buttonClass } from '@/components/ui';

export default function NotFound() {
  return <main className="flex min-h-dvh items-center justify-center p-4"><Empty title="没有这个页面"><p className="mb-5">链接可能已失效。</p><Link href="/dashboard" className={buttonClass('primary')}>回到任务大厅</Link></Empty></main>;
}
