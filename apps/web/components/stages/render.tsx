'use client';
import { Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { previewUrl } from '@/lib/api';
import { CompareSlider } from '../compare-slider';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, useStage } from '../stage-frame';
import { Empty, Field, Select } from '../ui';
import { Filmstrip } from './filmstrip';
import { NumberInput, PromptInput, SliderInput } from './inputs';

export function RenderStage() {
  const state = useStage('render_image', { viewId: '', structureStrength: 85, numImages: 4 });
  const views = useStageFiles('su_model').filter((f) => f.previewable);
  const renders = useStageFiles('render_image').filter((f) => f.previewable);
  const [renderId, setRenderId] = useState('');
  const view = views.find((v) => v.id === state.params.viewId) ?? views[0];
  const render = renders.find((r) => r.id === renderId) ?? renders.find((r) => r.isSelected) ?? renders[0];
  return (
    <StageFrame state={state} runLabel="生成效果图" inspector={
      <>
        <PromptInput state={state} rows={6} label="画面描述" placeholder="例如：现代意式极简客厅，柔和侧逆光，微水泥墙面，原木地板" />
        <Field label="相机视角">
          {(id) => <Select id={id} disabled={state.readOnly || !views.length} value={view?.id ?? ''} placeholder="还没有白模图" onChange={(v) => state.set({ viewId: v })} options={views.map((v) => ({ value: v.id, label: v.fileName }))} />}
        </Field>
        <SliderInput state={state} name="structureStrength" label="结构保持" hint="越高越贴合白模，越低画面越自由" />
        <NumberInput state={state} name="numImages" label="出图数量" unit="张" min={1} max={8} />
      </>
    }>
      <Panel title="白模与成图对比">
        {view && render ? <CompareSlider key={`${view.id}${render.id}`} before={previewUrl(view.id)} after={previewUrl(render.id)} className="aspect-[16/9] rounded-lg bg-sunken" />
          : (
            <Stage>
              {render ? <img src={previewUrl(render.id)} alt={render.fileName} className="size-full object-contain" />
                : <Empty icon={<ImageIcon size={22} />} title="还没有效果图">{view ? '生成或上传效果图后，可以与白模拖动对比。' : '在「SU 建模」准备白模图，再到这里生成或上传效果图。'}</Empty>}
            </Stage>
          )}
        <Filmstrip items={renders} activeId={render?.id} onPick={setRenderId} />
      </Panel>
      <FilesSection stage="render_image" title="效果图文件" hint="已有的效果图也可以上传进来对比" accept=".png,.jpg,.jpeg,.webp" />
    </StageFrame>
  );
}
