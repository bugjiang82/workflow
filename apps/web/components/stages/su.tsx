'use client';
import { Box } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { ArtifactDto } from '@archflow/shared-types';
import { previewUrl } from '@/lib/api';
import { formatSize, timeAgo } from '@/lib/format';
import { FilesSection, useStageFiles } from '../files';
import { Panel, Stage, StageFrame, useStage } from '../stage-frame';
import { Button, Empty, Segmented, Select, cx } from '../ui';
import { NumberInput, PromptInput } from './inputs';
import { Filmstrip } from './filmstrip';

// 3D 组件较大，点开模型时才加载
const ModelViewer = dynamic(() => import('../model-viewer'), { ssr: false });
const MB = 1024 * 1024;
/** 浏览器单个页面的内存有限，再大的模型会打不开甚至卡死页面 */
const MAX_PREVIEW = 300 * MB;

export function SuStage() {
  const state = useStage('su_model', { mode: 'cad', floorHeight: 2900, doorHeight: 2100, sillHeight: 900, windowHeight: 1500 });
  const views = useStageFiles('su_model').filter((f) => f.previewable);
  const [viewId, setViewId] = useState('');
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const models = useStageFiles('su_model', 'skp');
  const [modelId, setModelId] = useState('');
  const model = models.find((m) => m.id === modelId) ?? models[0];
  const [openedId, setOpenedId] = useState('');
  const [show, setShow] = useState<'model' | 'images'>('model');
  const on3d = !!model && (show === 'model' || !views.length);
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
      <Panel title="模型预览" aside={
        <>
          {on3d && models.length > 1 && <Select label="选择模型" size="sm" className="w-60" value={model.id} onChange={setModelId} options={models.map((m) => ({ value: m.id, label: m.fileName, note: timeAgo(m.createdAt) }))} />}
          {model && views.length > 0 && <Segmented label="预览内容" value={show} onChange={setShow} items={[{ key: 'model', label: '3D 模型' }, { key: 'images', label: '白模图' }]} />}
        </>
      }>
        {/* 看白模图时只是藏起来，切回来不用重新打开 */}
        {model && (
          <Stage className={cx(!on3d && 'hidden')}>
            {openedId === model.id ? <ModelViewer key={model.id} file={model} /> : <Cover model={model} image={views[0]} onOpen={() => { setModelId(model.id); setOpenedId(model.id); }} />}
          </Stage>
        )}
        {!on3d && (
          <>
            <Stage>{view ? <img src={previewUrl(view.id)} alt={view.fileName} className="size-full object-contain" /> : <Empty icon={<Box size={22} />} title="还没有模型">执行位置选「我的电脑」，由本机 Codex 和 SketchUp 建模后自动回传；也可以自己上传 SKP 模型或白模图。</Empty>}</Stage>
            <Filmstrip items={views} activeId={view?.id} onPick={setViewId} />
          </>
        )}
      </Panel>
      <FilesSection stage="su_model" title="模型文件" hint="SKP 模型、白模图、线稿图" />
    </StageFrame>
  );
}

/** 模型打开前的封面。解析比较费电脑，由用户点开才开始 */
function Cover({ model, image, onOpen }: { model: ArtifactDto; image?: ArtifactDto; onOpen: () => void }) {
  const tooBig = model.sizeBytes > MAX_PREVIEW;
  return (
    <div className="relative flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
      {image && <img src={previewUrl(image.id)} alt="" className="absolute inset-0 size-full object-contain opacity-30" />}
      <div className="relative flex flex-col items-center gap-3">
        <Button variant="primary" size="lg" disabled={tooBig} onClick={onOpen}><Box size={18} />打开 3D 模型</Button>
        <p className="max-w-sm text-[13px] text-text">
          {model.fileName}，{formatSize(model.sizeBytes)}{tooBig ? '。模型太大，浏览器打不开，请下载后用 SketchUp 查看' : model.sizeBytes > 50 * MB ? '。模型较大，打开可能需要几分钟' : ''}
        </p>
      </div>
    </div>
  );
}
