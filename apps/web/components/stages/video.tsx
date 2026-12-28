'use client';
import { Clapperboard } from 'lucide-react';
import { useState } from 'react';
import { downloadUrl, previewUrl, useArtifacts } from '@/lib/api';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, Upcoming, useStage } from '../stage-frame';
import { Empty, Select } from '../ui';
import { useWorkbench } from '../workbench';
import { NumberInput, PromptInput, SelectInput } from './inputs';

export function VideoStage() {
  const { task } = useWorkbench();
  const state = useStage('video_gen', { shotSeconds: 5, aspect: '16:9', voice: 'female-calm' });
  const videos = useStageFiles('video_gen').filter((f) => f.kind === 'mp4');
  const [videoId, setVideoId] = useState('');
  const video = videos.find((v) => v.id === videoId) ?? videos[0];
  const shots = (useArtifacts(task.id).data?.artifacts ?? []).filter((a) => a.stage === 'render_image' && a.isSelected && a.previewable);
  return (
    <StageFrame state={state} runLabel="生成分镜视频" inspector={
      <>
        <PromptInput state={state} rows={6} label="脚本要求" placeholder="例如：60 秒，先讲入户动线，再到客厅和主卧，语气克制" />
        <NumberInput state={state} name="shotSeconds" label="每个镜头时长" unit="秒" min={2} max={15} />
        <SelectInput state={state} name="aspect" label="画面比例" options={[['16:9', '横屏 16:9'], ['9:16', '竖屏 9:16'], ['1:1', '方形 1:1']]} />
        <SelectInput state={state} name="voice" label="旁白" options={[['female-calm', '女声，沉稳'], ['male-warm', '男声，温和'], ['none', '不要旁白']]} />
      </>
    }>
      <Panel title="成片预览" aside={videos.length > 1 && <Select size="sm" className="w-56" label="选择视频" value={video!.id} onChange={setVideoId} options={videos.map((v) => ({ value: v.id, label: v.fileName }))} />}>
        <Stage className={video && 'bg-ink'}>
          {video ? <video key={video.id} src={downloadUrl(video.id)} controls preload="metadata" className="size-full" /> : <Empty icon={<Clapperboard size={22} />} title="还没有成片">分镜全部生成后，会合成带字幕和旁白的 MP4。</Empty>}
        </Stage>
      </Panel>
      <Panel title="分镜" aside={<Upcoming>合成导出 MP4</Upcoming>}>
        {shots.length ? (
          <ol className="flex gap-4 overflow-x-auto p-0.5 pb-3">
            {shots.map((s, i) => (
              <li key={s.id} className="w-52 shrink-0 overflow-hidden rounded-md bg-surface shadow-card">
                <img src={previewUrl(s.id, 640)} alt={s.fileName} loading="lazy" className="aspect-video w-full object-cover" />
                <div className="flex justify-between px-3 py-2 text-[13px]"><span className="font-medium text-ink">镜头 {i + 1}</span><span className="text-muted">{state.params.shotSeconds} 秒</span></div>
              </li>
            ))}
          </ol>
        ) : <p className="rounded-lg bg-surface px-4 py-6 text-center text-muted shadow-card">在「效果图渲染」把图片设为定稿，每张定稿图会成为一个镜头。</p>}
      </Panel>
      <FilesSection stage="video_gen" title="视频文件" hint="MP4 成片、配乐或旁白音频" />
    </StageFrame>
  );
}
