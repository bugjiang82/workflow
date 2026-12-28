import type { ReasoningEffort, RunStatus, ShareMode } from '@archflow/shared-types';

export const SHARE_LABEL: Record<ShareMode, string> = { private: '仅自己可见', team_view: '团队只读', team_edit: '团队可编辑' };
/** 私有但单独授权过成员时，不能再说「仅自己可见」 */
export const shareText = (t: { shareMode: ShareMode; memberCount: number }) =>
  t.shareMode === 'private' && t.memberCount ? `已授权 ${t.memberCount} 人` : SHARE_LABEL[t.shareMode];
export const STATUS_LABEL: Record<RunStatus, string> = {
  queued: '排队中', running: '执行中', waiting_bridge: '等待本机处理', waiting_media: '等待出图', succeeded: '已完成', failed: '失败', cancelled: '已取消',
};
export const isActive = (s: RunStatus) => ['queued', 'running', 'waiting_bridge', 'waiting_media'].includes(s);

export const EFFORT_LABEL: Record<ReasoningEffort, string> = { none: '不思考', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高' };

const dtf = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const dateOnly = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
export const formatTime = (iso: string) => dtf.format(new Date(iso));
export function timeAgo(iso: string) {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} 小时前`;
  if (min < 7 * 24 * 60) return `${Math.floor(min / 1440)} 天前`;
  return dateOnly.format(new Date(iso));
}
export const daysUntil = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < 2) (v /= 1024), i++;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
