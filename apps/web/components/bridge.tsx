'use client';
import { Download, Unlink } from 'lucide-react';
import { useState } from 'react';
import type { BridgeDeviceDto } from '@archflow/shared-types';
import { api, downloadHelper, refreshBridge } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { toast } from './toast';
import { ActionButton, Button, Dialog, DialogActions, IconButton, cx } from './ui';

const STEPS = [
  '下载后双击运行。Windows 可能提示「无法识别的应用」，点「更多信息」再点「仍要运行」。',
  '按提示确认，会自动绑定你的账号，不用再输密码。',
  'SketchUp 或 Codex 正开着的话，各重启一次。',
];

/** 下载并绑定本机小助手。下载的程序里带有一次性绑定码 */
export function HelperDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="连接我的电脑" description="在电脑上装一个小助手，任务就能交给本机的 Codex 和 SketchUp 处理，成果自动传回这里。">
      <p className="text-ink">这台电脑需要：Windows、SketchUp 2022 或更新版本、已登录的 Codex 桌面版。</p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      <p className="mt-4 rounded-sm bg-canvas p-3 text-[13px] text-muted">下载的程序只属于你的账号，30 分钟内有效，不要发给别人。换电脑时请在那台电脑上重新下载。</p>
      <DialogActions>
        <Button onClick={() => onOpenChange(false)}>关闭</Button>
        <ActionButton variant="primary" icon={<Download size={15} />} action={downloadHelper}>下载小助手</ActionButton>
      </DialogActions>
    </Dialog>
  );
}

export function DeviceRow({ device }: { device: BridgeDeviceDto }) {
  const [asking, setAsking] = useState(false);
  const software = [
    ['SketchUp', device.suConnected, device.suConnected ? (device.suVersion ?? '已连接') : '没有打开'],
    ['Codex', device.codexReady, device.codexReady ? '已安装' : '没有检测到'],
  ] as const;
  return (
    <li>
      <div className="flex items-center gap-2.5">
        <span aria-hidden className={cx('size-2 shrink-0 rounded-full', device.online ? 'bg-ok' : 'bg-edge')} />
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{device.deviceName}</span>
        <span className="text-[13px] text-muted">{device.online ? '在线' : `离线，${timeAgo(device.lastHeartbeat)}`}</span>
        <IconButton label={`解除绑定 ${device.deviceName}`} onClick={() => setAsking(true)}><Unlink size={15} /></IconButton>
      </div>
      {device.online && <ul className="mt-1 space-y-1 pl-[18px] text-[13px]">{software.map(([name, on, text]) => <li key={name} className="flex justify-between"><span className="text-muted">{name}</span><span className={on ? 'text-ink' : 'text-muted'}>{text}</span></li>)}</ul>}
      <Dialog open={asking} onOpenChange={setAsking} title={`解除绑定「${device.deviceName}」`} description="这台电脑将不能再领取任务。需要时可以重新下载小助手绑定。">
        <DialogActions>
          <Button onClick={() => setAsking(false)}>取消</Button>
          <ActionButton variant="danger" action={async () => {
            await api(`/api/bridge/devices/${device.id}`, { method: 'DELETE' });
            await refreshBridge();
            toast('已解除绑定');
          }}>解除绑定</ActionButton>
        </DialogActions>
      </Dialog>
    </li>
  );
}
