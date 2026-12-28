'use client';
import { useState } from 'react';
import { stageMeta, type ArtifactDto, type WorkflowStage } from '@archflow/shared-types';
import { previewUrl, useArtifacts } from '@/lib/api';
import { FilesSection } from '../files';
import { Panel, StageFrame, useStage } from '../stage-frame';
import { cx } from '../ui';
import { useWorkbench } from '../workbench';
import { PromptInput, SelectInput } from './inputs';

const SLIDES: { title: string; note: string; stage?: WorkflowStage }[] = [
  { title: '封面', note: '项目名称与日期' },
  { title: '项目概况', note: '取自设计摘要' },
  { title: '平面布局', note: '', stage: 'cad_layout' },
  { title: '空间模型', note: '', stage: 'su_model' },
  { title: '效果图', note: '', stage: 'render_image' },
  { title: '下一步计划', note: '按汇报重点整理' },
];

export function PptStage() {
  const { task } = useWorkbench();
  const state = useStage('ppt_report', { template: 'company-standard' });
  const [page, setPage] = useState(0);
  const finals = (useArtifacts(task.id).data?.artifacts ?? []).filter((a) => a.isSelected && a.previewable);
  const pick = (stage?: WorkflowStage): ArtifactDto | undefined => finals.find((a) => a.stage === stage);
  const slide = SLIDES[page]!;
  const image = pick(slide.stage);
  const cover = pick('render_image');

  const sheet = (i: number, small?: boolean) => {
    const s = SLIDES[i]!;
    const img = pick(s.stage);
    if (i === 0) return (
      <div className="relative size-full bg-ink">
        {cover && <img src={previewUrl(cover.id, small ? 640 : 1600)} alt="" className="size-full object-cover opacity-55" />}
        <p className={cx('absolute bottom-[10%] left-[7%] line-clamp-2 max-w-[80%] font-semibold text-white', small ? 'text-[9px]' : 'text-[clamp(1.25rem,2.6vw,2.4rem)] leading-tight')}>{task.title}</p>
      </div>
    );
    return (
      <div className={cx('flex size-full flex-col bg-surface', small ? 'gap-1 p-2' : 'gap-[3%] p-[5%]')}>
        <p className={cx('font-semibold text-ink', small ? 'text-[8px] leading-none' : 'text-[clamp(1.1rem,2vw,1.75rem)]')}>{s.title}</p>
        {img ? <img src={previewUrl(img.id, small ? 640 : 1600)} alt={img.fileName} className="min-h-0 w-full flex-1 rounded-xs object-cover" />
          : !small && <p className="m-auto max-w-xs text-center text-muted">{s.stage ? `在「${stageMeta(s.stage).name}」把图片设为定稿后，会自动放到这一页` : s.note}</p>}
      </div>
    );
  };

  return (
    <StageFrame state={state} runLabel="生成 PPT" inspector={
      <>
        <SelectInput state={state} name="template" label="PPT 母版" options={[['company-standard', '公司标准母版'], ['minimal', '简洁白底']]} hint="接入 PPT 生成后按母版排版" />
        <PromptInput state={state} rows={7} label="汇报重点" placeholder="例如：甲方关心收纳和造价，效果图部分多放两页" />
      </>
    }>
      <Panel title="页面预览">
        <div className="grid gap-4 md:grid-cols-[9.5rem_minmax(0,1fr)]">
          <ol className="flex gap-3 max-md:overflow-x-auto max-md:p-0.5 max-md:pb-2 md:flex-col">
            {SLIDES.map((s, i) => (
              <li key={s.title} className="max-md:w-32 max-md:shrink-0">
                <button type="button" aria-label={`第 ${i + 1} 页 ${s.title}`} aria-current={i === page} onClick={() => setPage(i)} className="flex w-full items-start gap-2 text-left">
                  <span className={cx('w-3 pt-0.5 text-xs tabular-nums', i === page ? 'font-semibold text-brand' : 'text-muted')}>{i + 1}</span>
                  <span className={cx('block aspect-video flex-1 overflow-hidden rounded-xs shadow-raise', i === page ? 'outline-2 outline-offset-1 outline-brand' : 'ring-1 ring-line hover:ring-edge')}>{sheet(i, true)}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="self-start overflow-hidden rounded-lg shadow-card"><div className="aspect-video">{sheet(page)}</div></div>
        </div>
        {slide.stage && !image && <span className="sr-only">本页缺少定稿图片</span>}
      </Panel>
      <FilesSection stage="ppt_report" title="汇报文件" hint="公司母版或已有的汇报文件" />
    </StageFrame>
  );
}
