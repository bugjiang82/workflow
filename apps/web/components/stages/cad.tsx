'use client';
import { PencilRuler } from 'lucide-react';
import { previewUrl } from '@/lib/api';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, Upcoming, useStage } from '../stage-frame';
import { Empty, Segmented } from '../ui';
import { NumberInput, PromptInput, SelectInput } from './inputs';

export function CadStage() {
  const state = useStage('cad_layout', { mode: 'dxf', wallThickness: 200, corridorWidth: 1100, drawingScale: '1:100' });
  const files = useStageFiles('cad_layout');
  const image = files.find((f) => f.previewable && f.isSelected) ?? files.find((f) => f.previewable);
  const mode = state.params.mode as 'dxf' | 'colored';
  return (
    <StageFrame state={state} runLabel="生成平面布局" inspector={
      <>
        <Segmented full label="输出类型" value={mode} onChange={(m) => !state.readOnly && state.set({ mode: m })} items={[{ key: 'dxf', label: '可编辑 CAD' }, { key: 'colored', label: '彩平图' }]} />
        <PromptInput state={state} label="布局要求" placeholder="例如：三房两厅，主卧带独立卫生间，厨房做开放式" />
        <div className="grid grid-cols-2 gap-3">
          <NumberInput state={state} name="wallThickness" label="墙厚" unit="mm" min={50} max={600} step={10} />
          <NumberInput state={state} name="corridorWidth" label="过道净宽" unit="mm" min={600} max={4000} step={50} />
        </div>
        <SelectInput state={state} name="drawingScale" label="出图比例" options={[['1:50', '1:50'], ['1:100', '1:100'], ['1:150', '1:150'], ['1:200', '1:200']]} />
      </>
    }>
      <Panel title="图纸预览" aside={<Upcoming>推送到本机 AutoCAD</Upcoming>}>
        <Stage className={image && 'bg-surface shadow-card'}>
          {image ? <img src={previewUrl(image.id)} alt={image.fileName} className="size-full object-contain" /> : <Empty icon={<PencilRuler size={22} />} title="还没有可预览的平面图">上传彩平图或截图后在这里查看。DXF 矢量预览将在后续接入。</Empty>}
        </Stage>
      </Panel>
      <FilesSection stage="cad_layout" title="图纸文件" hint="DXF、DWG 或彩平图" />
    </StageFrame>
  );
}
