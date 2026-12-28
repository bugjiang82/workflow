'use client';
import { useParams } from 'next/navigation';
import { BriefStage } from '@/components/stages/brief';
import { CadStage } from '@/components/stages/cad';
import { PptStage } from '@/components/stages/ppt';
import { RenderStage } from '@/components/stages/render';
import { SuStage } from '@/components/stages/su';
import { VideoStage } from '@/components/stages/video';
import { Empty } from '@/components/ui';

const PAGES: Record<string, () => React.ReactNode> = { brief: BriefStage, cad: CadStage, su: SuStage, render: RenderStage, ppt: PptStage, video: VideoStage };

export default function StagePage() {
  const { stage } = useParams<{ stage: string }>();
  const Page = Object.hasOwn(PAGES, stage) ? PAGES[stage] : undefined;
  return Page ? <Page key={stage} /> : <Empty title="没有这个阶段">从左侧选择一个阶段继续。</Empty>;
}
