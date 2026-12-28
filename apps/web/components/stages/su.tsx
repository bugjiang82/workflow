'use client';
import { Box } from 'lucide-react';
import { useState } from 'react';
import { previewUrl } from '@/lib/api';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, Upcoming, useStage } from '../stage-frame';
import { Empty, Segmented } from '../ui';
import { NumberInput, PromptInput } from './inputs';
import { Filmstrip } from './filmstrip';

export function SuStage() {
  const state = useStage('su_model', { mode: 'cad', floorHeight: 2900, doorHeight: 2100, sillHeight: 900, windowHeight: 1500 });
  const views = useStageFiles('su_model').filter((f) => f.previewable);
  const [viewId, setViewId] = useState('');
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const mode = state.params.mode as 'cad' | 'image';
  return (
    <StageFrame state={state} runLabel="开始建模" inspector={
      <>
        <Segmented full label="建模方式" value={mode} onChange={(m) => !state.readOnly && state.set({ mode: m })} items={[{ key: 'cad', label: '根据 CAD' }, { key: 'image', label: '根据效果图' }]} />
        {mode === 'cad' ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-5">
            <NumberInput state={state} name="floorHeight" label="层高" unit="mm" min={2000} max={12000} step={50} />
            <NumberInput state={state} name="doorHeight" label="门高" unit="mm" min={1800} max={4000} step={50} />
            <NumberInput state={state} name="sillHeight" label="窗台高" unit="mm" min={0} max={2000} step={50} />
            <NumberInput state={state} name="windowHeight" label="窗高" unit="mm" min={300} max={6000} step={50} />
          </div>
        ) : (
          <PromptInput state={state} label="空间说明" placeholder="说明效果图对应的房间、大致开间进深，帮助还原比例" />
        )}
      </>
    }>
      <Panel title="模型视角" aside={<Upcoming>刷新本机 SketchUp 视口</Upcoming>}>
        <Stage>{view ? <img src={previewUrl(view.id)} alt={view.fileName} className="size-full object-contain" /> : <Empty icon={<Box size={22} />} title="还没有模型视角">可以先上传从 SketchUp 导出的白模图。本机小助手接入后会自动回传。</Empty>}</Stage>
        <Filmstrip items={views} activeId={view?.id} onPick={setViewId} />
      </Panel>
      <FilesSection stage="su_model" title="模型文件" hint="SKP 模型、白模图、线稿图" />
    </StageFrame>
  );
}
