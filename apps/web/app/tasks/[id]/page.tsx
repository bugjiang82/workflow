'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { stageMeta } from '@archflow/shared-types';
import { useWorkbench } from '@/components/workbench';

/** 进入任务时直接打开当前阶段 */
export default function TaskIndex() {
  const { task } = useWorkbench();
  const router = useRouter();
  useEffect(() => {
    router.replace(`/tasks/${task.id}/${stageMeta(task.currentStage).slug}`);
  }, [router, task.id, task.currentStage]);
  return null;
}
