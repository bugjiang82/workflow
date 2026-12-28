'use client';
import { PencilRuler } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import { previewUrl } from '@/lib/api';
import { formatSize, timeAgo } from '@/lib/format';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, Upcoming, useStage } from '../stage-frame';
import { Button, Empty, Segmented, Select, cx } from '../ui';
import { NumberInput, PromptInput, SelectInput } from './inputs';

// 解析组件较大，点开图纸时才加载
const CadViewer = dynamic(() => import('../cad-viewer'), { ssr: false });
const MB = 1024 * 1024;
/** 再大的图纸，浏览器单个页面的内存放不下 */
const MAX_PREVIEW = 100 * MB;
const isDrawing = (f: ArtifactDto) => f.kind === 'dwg' || f.kind === 'dxf';

export function CadStage() {
  const state = useStage('cad_layout', { mode: 'dxf', wallThickness: 200, corridorWidth: 1100, drawingScale: '1:100' });
  const files = useStageFiles('cad_layout');
  const image = files.find((f) => f.previewable && f.isSelected) ?? files.find((f) => f.previewable);
  // 设计师常把原图传在基础资料里，这里一并列出
  const drawings = [...files, ...useStageFiles('brief')].filter(isDrawing);
  const [drawingId, setDrawingId] = useState('');
  const drawing = drawings.find((d) => d.id === drawingId) ?? drawings.find((d) => d.isSelected) ?? drawings[0];
  const [openedId, setOpenedId] = useState('');
  const [show, setShow] = useState<'drawing' | 'image'>('drawing');
  const onDrawing = !!drawing && (show === 'drawing' || !image);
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
      <Panel title="图纸预览" aside={
        <>
          {onDrawing && drawings.length > 1 && <Select label="选择图纸" size="sm" className="w-60" value={drawing.id} onChange={setDrawingId} options={drawings.map((d) => ({ value: d.id, label: d.fileName, note: d.stage === 'brief' ? '基础资料' : timeAgo(d.createdAt) }))} />}
          {drawing && image && <Segmented label="预览内容" value={show} onChange={setShow} items={[{ key: 'drawing', label: 'CAD 图纸' }, { key: 'image', label: '彩平图' }]} />}
          <Upcoming>推送到本机 AutoCAD</Upcoming>
        </>
      }>
        {/* 看彩平图时只是藏起来，切回来不用重新打开 */}
        {drawing && (
          <Stage className={cx(!onDrawing && 'hidden')}>
            {openedId === drawing.id ? <CadViewer key={drawing.id} file={drawing} /> : <Cover drawing={drawing} onOpen={() => { setDrawingId(drawing.id); setOpenedId(drawing.id); }} />}
          </Stage>
        )}
        {!onDrawing && (
          <Stage className={image && 'bg-surface shadow-card'}>
            {image ? <img src={previewUrl(image.id)} alt={image.fileName} className="size-full object-contain" /> : <Empty icon={<PencilRuler size={22} />} title="还没有图纸">上传 DWG 或 DXF 后可以直接在这里打开，也可以上传彩平图。</Empty>}
          </Stage>
        )}
      </Panel>
      <FilesSection stage="cad_layout" title="图纸文件" hint="DXF、DWG 或彩平图" />
    </StageFrame>
  );
}

/** 图纸打开前的封面。解析比较费电脑，由用户点开才开始 */
function Cover({ drawing, onOpen }: { drawing: ArtifactDto; onOpen: () => void }) {
  const tooBig = drawing.sizeBytes > MAX_PREVIEW;
  return (
    <div className="flex flex-col items-center gap-3 px-6 text-center">
      <Button variant="primary" size="lg" disabled={tooBig} onClick={onOpen}><PencilRuler size={18} />打开图纸</Button>
      <p className="max-w-sm text-[13px] text-text">
        {drawing.fileName}，{formatSize(drawing.sizeBytes)}{tooBig ? '。图纸太大，浏览器打不开，请下载后用 CAD 查看' : drawing.sizeBytes > 20 * MB ? '。图纸较大，打开可能需要几分钟' : ''}
      </p>
    </div>
  );
}
