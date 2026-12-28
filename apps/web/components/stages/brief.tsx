'use client';
import { ClipboardList, FileQuestion, LayoutPanelLeft, Palette, Ruler, ScrollText } from 'lucide-react';
import { FilesSection } from '../files';
import { Panel, StageFrame, Upcoming, useStage } from '../stage-frame';
import { PromptInput } from './inputs';

const CARDS = [
  { icon: ClipboardList, title: '项目概况', text: '项目类型、地点、业主与进度' },
  { icon: LayoutPanelLeft, title: '面积与户型', text: '建筑面积、层高、功能分区' },
  { icon: Palette, title: '风格与材质', text: '参考图里的风格、色彩与材料' },
  { icon: ScrollText, title: '甲方要求', text: '任务书中的硬性条件与偏好' },
  { icon: Ruler, title: '规范与限制', text: '消防、承重、管线等约束' },
  { icon: FileQuestion, title: '待确认问题', text: '资料里缺失或互相矛盾的地方' },
];

export function BriefStage() {
  const state = useStage('brief', {});
  return (
    <StageFrame state={state} runLabel="提炼设计摘要" inspector={<PromptInput state={state} rows={9} label="补充说明" placeholder="任务书里没写、但后续各阶段都需要知道的信息" />}>
      <FilesSection stage="brief" title="原始资料" hint="红线图、DWG、DXF、任务书、参考图" />
      <Panel title="设计摘要" aside={<Upcoming>自动提炼</Upcoming>}>
        <div className="grid gap-px overflow-hidden rounded-lg bg-line shadow-card sm:grid-cols-2 xl:grid-cols-3">
          {CARDS.map(({ icon: Icon, title, text }) => (
            <div key={title} className="flex gap-3 bg-surface p-4"><Icon size={18} className="mt-0.5 shrink-0 text-muted" /><div><p className="font-medium text-ink">{title}</p><p className="text-[13px] text-muted">{text}</p></div></div>
          ))}
        </div>
      </Panel>
    </StageFrame>
  );
}
