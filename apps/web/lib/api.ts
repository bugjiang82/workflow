import useSWR, { mutate } from 'swr';
import type {
  AdminUserDto, ApiErrorBody, ArtifactDto, BridgeDeviceDto, CurrentUser, EngineDto, ModelConfigDto, PublicUser, RunDto, ServerModelDto, TaskDetail, TaskSummary, ThumbWidth, WorkflowStage,
} from '@archflow/shared-types';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, '连不上服务器，请检查网络后重试');
  }
  const data = (await res.json().catch(() => null)) as (T & Partial<ApiErrorBody>) | null;
  if (!res.ok || !data) throw new ApiError(res.status, data?.message ?? `请求失败（${res.status}）`);
  return data;
}

/** 登录失效时回登录页，并记住当前位置 */
const fetcher = async <T>(url: string): Promise<T> => {
  try {
    return await api<T>(url);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && location.pathname !== '/login')
      location.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
    throw e;
  }
};
const retry = { shouldRetryOnError: (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500 };

export const useMe = () => useSWR<{ user: CurrentUser }>('/api/auth/me', fetcher, retry).data?.user;
export const useTasks = (scope: string, q: string) =>
  useSWR<{ tasks: TaskSummary[] }>(`/api/tasks?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ''}`, fetcher, { ...retry, keepPreviousData: false });
export const useTask = (id: string) => useSWR<{ task: TaskDetail }>(`/api/tasks/${id}`, fetcher, retry);
export const useRuns = (taskId: string) => useSWR<{ runs: RunDto[] }>(`/api/tasks/${taskId}/runs`, fetcher, retry);
export const useArtifacts = (taskId: string | null) =>
  useSWR<{ artifacts: ArtifactDto[] }>(taskId && `/api/tasks/${taskId}/artifacts`, fetcher, retry);
export const useEngines = () => useSWR<{ engines: EngineDto[]; models: ServerModelDto[] }>('/api/engines', fetcher, retry).data;
export const useUsers = (on: boolean) => useSWR<{ users: PublicUser[] }>(on ? '/api/users' : null, fetcher, retry).data?.users ?? [];
export const useBridge = () =>
  useSWR<{ devices: BridgeDeviceDto[] }>('/api/bridge/devices', fetcher, { ...retry, refreshInterval: 15_000 }).data?.devices ?? [];
export const useTrashFiles = (on: boolean) =>
  useSWR<{ artifacts: (ArtifactDto & { taskTitle: string })[] }>(on ? '/api/trash/artifacts' : null, fetcher, retry);

export const useAdminUsers = (on: boolean) => useSWR<{ users: AdminUserDto[] }>(on ? '/api/admin/users' : null, fetcher, retry);
export const useModels = (on: boolean) =>
  useSWR<{ models: ModelConfigDto[]; httpsPort: number }>(on ? '/api/admin/models' : null, fetcher, retry);

export const refreshBridge = () => mutate('/api/bridge/devices');

/** 下载带有本人一次性绑定码的小助手 */
export async function downloadHelper() {
  const res = await fetch('/api/bridge/helper', { method: 'POST' });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.message ?? '下载失败，请稍后重试');
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: 'LiuweiHelper.exe' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const refreshLists = () => mutate((k) => typeof k === 'string' && (k.startsWith('/api/tasks?') || k.startsWith('/api/trash')));
export const refreshTask = (id: string) => mutate((k) => typeof k === 'string' && k.startsWith(`/api/tasks/${id}`));

export const downloadUrl = (id: string) => `/api/artifacts/${id}/download`;
/** 界面里一律用缩略图，原图只在下载时传输 */
export const previewUrl = (id: string, width: ThumbWidth = 1600) => `/api/artifacts/${id}/preview?w=${width}`;

/** 用 XHR 上传以获得进度 */
export function uploadFile(taskId: string, stage: WorkflowStage, file: File, onProgress: (ratio: number) => void) {
  return new Promise<ArtifactDto>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/tasks/${taskId}/artifacts?stage=${stage}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError(0, '上传中断，请检查网络后重试'));
    xhr.onload = () =>
      xhr.status === 201
        ? resolve(xhr.response.artifacts[0])
        : reject(new ApiError(xhr.status, xhr.response?.message ?? (xhr.status === 413 ? '文件超过大小上限' : '上传失败')));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
