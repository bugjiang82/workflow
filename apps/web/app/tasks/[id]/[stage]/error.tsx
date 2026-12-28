'use client';
import { CircleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { Button, Empty } from '@/components/ui';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Empty icon={<CircleAlert size={22} />} title="这个页面出错了"><p className="mb-5">已保存的内容不受影响。可以重试，或回到任务大厅。</p><div className="flex justify-center gap-2"><Button onClick={() => location.assign('/dashboard')}>回到任务大厅</Button><Button variant="primary" onClick={reset}>重试</Button></div></Empty>
    </div>
  );
}
