/** 前后端共享的类型与常量。改动这里即改动接口契约。 */

export const WORKFLOW_STAGES = ['brief', 'cad_layout', 'su_model', 'render_image', 'ppt_report', 'video_gen'] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export const SHARE_MODES = ['private', 'team_view', 'team_edit'] as const;
export type ShareMode = (typeof SHARE_MODES)[number];

export const MEMBER_PERMISSIONS = ['viewer', 'editor'] as const;
export type MemberPermission = (typeof MEMBER_PERMISSIONS)[number];

export const SECURITY_LEVELS = ['standard', 'internal_only'] as const;
export type SecurityLevel = (typeof SECURITY_LEVELS)[number];

export type UserRole = 'admin' | 'designer';
export type EffectiveRole = 'owner' | 'editor' | 'viewer' | 'none';
export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_bridge'
  | 'waiting_media'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface StageMeta {
  key: WorkflowStage;
  /** 1-6，同时对应 AutoCAD 索引色号 */
  index: number;
  /** 前端路由片段 /tasks/[id]/<slug> */
  slug: string;
  name: string;
  /** storage/projects/{taskId}/ 下的子目录 */
  dir: string;
}

export const STAGES: readonly StageMeta[] = [
  { key: 'brief', index: 1, slug: 'brief', name: '基础资料库', dir: '01_brief' },
  { key: 'cad_layout', index: 2, slug: 'cad', name: 'CAD 平面布局', dir: '02_cad' },
  { key: 'su_model', index: 3, slug: 'su', name: 'SU 建模', dir: '03_su' },
  { key: 'render_image', index: 4, slug: 'render', name: '效果图渲染', dir: '04_render' },
  { key: 'ppt_report', index: 5, slug: 'ppt', name: 'PPT 汇报', dir: '05_ppt' },
  { key: 'video_gen', index: 6, slug: 'video', name: '视频成片', dir: '06_video' },
];

export const stageMeta = (key: WorkflowStage): StageMeta => STAGES.find((s) => s.key === key)!;

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
}

export interface CurrentUser extends PublicUser {
  email: string | null;
  role: UserRole;
}

/** 管理员的账号列表 */
export interface AdminUserDto extends CurrentUser {
  isActive: boolean;
  taskCount: number;
  createdAt: string;
}

/** 后端按当前用户算好的能力位，前端只负责据此显示/隐藏，不自行推断权限。 */
export interface TaskCapabilities {
  view: boolean;
  download: boolean;
  fork: boolean;
  edit: boolean;
  manageSharing: boolean;
  delete: boolean;
}

export interface TaskSummary {
  id: string;
  title: string;
  description: string | null;
  owner: PublicUser;
  shareMode: ShareMode;
  securityLevel: SecurityLevel;
  /** 复刻自涉密项目：不可降级为普通项目 */
  securityLocked: boolean;
  currentStage: WorkflowStage;
  forkedFromId: string | null;
  access: EffectiveRole;
  can: TaskCapabilities;
  /** 每个阶段的最新版本号，0 表示还没有版本 */
  stageVersions: Record<WorkflowStage, number>;
  artifactCount: number;
  /** 项目封面：优先取定稿效果图，其次是其他阶段的图片；没有图片时为 null */
  coverId: string | null;
  /** 单独授权的成员数 */
  memberCount: number;
  deletedAt: string | null;
  purgeAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskMember {
  user: PublicUser;
  role: MemberPermission;
}

export interface TaskDetail extends TaskSummary {
  briefSummary: unknown;
  members: TaskMember[];
}

export interface ArtifactDto {
  id: string;
  taskId: string;
  runId: string | null;
  stage: WorkflowStage;
  kind: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isSelected: boolean;
  previewable: boolean;
  createdAt: string;
  deletedAt: string | null;
}

export interface RunDto {
  id: string;
  taskId: string;
  stage: WorkflowStage;
  version: number;
  triggeredBy: PublicUser;
  engineId: string;
  status: RunStatus;
  inputParams: Record<string, unknown>;
  outputSummary: Record<string, unknown> | null;
  logs: EngineEvent[];
  errorMessage: string | null;
  isFinalized: boolean;
  createdAt: string;
  finishedAt: string | null;
}

/** model：服务器调用「模型配置」里的模型；desktop：用户自己电脑上的桌面版 AI；simulated：尚未接入 */
export type EngineKind = 'model' | 'desktop' | 'simulated';

/** 已接入的桌面版 AI，以及它能处理的阶段 */
export const DESKTOP_ENGINES: Record<string, readonly WorkflowStage[]> = { codex: ['su_model'] };

/** 设计师可选的服务器模型，按接口分组 */
export interface ServerModelDto {
  id: string;
  name: string;
  location: ModelLocation;
  models: ModelChoice[];
}

export interface EngineDto {
  key: string;
  displayName: string;
  category: 'local_llm' | 'cloud_llm' | 'external_agent' | 'site_media';
  isCloud: boolean;
  isEnabled: boolean;
  kind: EngineKind;
}

export interface BridgeDeviceDto {
  id: string;
  deviceName: string;
  online: boolean;
  codexReady: boolean;
  suConnected: boolean;
  suVersion: string | null;
  cadConnected: boolean;
  cadVersion: string | null;
  lastHeartbeat: string;
}

/** 引擎统一事件协议（规格 6.1） */
export type EngineEvent =
  | { type: 'log'; message: string; ts: number }
  | { type: 'tool'; name: string; status: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'artifact'; localPath: string; kind: string; metadata?: Record<string, unknown> }
  | { type: 'done'; summary: Record<string, unknown> }
  | { type: 'error'; message: string };

/** GET /api/tasks/:id/events 的 SSE 数据 */
export type TaskStreamEvent =
  | { type: 'run.updated'; run: RunDto }
  | { type: 'run.event'; runId: string; stage: WorkflowStage; version: number; event: EngineEvent }
  | { type: 'artifacts.changed'; stage: WorkflowStage }
  | { type: 'task.updated' };

export const MODEL_LOCATIONS = ['local', 'cloud'] as const;
export type ModelLocation = (typeof MODEL_LOCATIONS)[number];
export const MODEL_PROTOCOLS = ['openai', 'anthropic', 'gemini'] as const;
export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number];

/** 思考级别，从浅到深。空值表示跟随模型默认 */
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** 管理员开放的一个模型。efforts 为 null 表示不清楚支持哪些思考级别，只能跟随模型默认 */
export interface ModelChoice {
  id: string;
  efforts: ReasoningEffort[] | null;
}
/** 从服务商获取到的一个可用模型 */
export interface ModelOption extends ModelChoice {
  name: string | null;
}

/**
 * 各模型支持的思考级别，取自服务商文档（2026-12）。Claude 和 DeepSeek 的模型列表接口会直接返回，以接口为准；
 * OpenAI 和 Gemini 不返回，只能查这张表。新模型在这里补一行，没登记的只能跟随模型默认。
 */
const EFFORT_TABLE: Record<ModelProtocol, readonly (readonly [RegExp, string])[]> = {
  openai: [
    [/^gpt-(6-(sol|luna)|6\.1-terra|5\.6(-(sol|terra|luna))?)$/, 'none low medium high xhigh max'],
    [/^gpt-(6(\.[23])?-astra|6\.[12]-sol)$/, 'low medium high xhigh max'],
    [/^gpt-5\.(5|4(-mini)?|2)$/, 'none low medium high xhigh'],
    [/^(deepseek-(flash|v4-pro)|kimi-k3\.1-pro(-highspeed)?)$/, 'low high max'],
  ],
  anthropic: [
    [/^claude-((fable|mythos|opus|sonnet)-5(-\d)?|haiku-5-5|opus-4-[78])$/, 'low medium high xhigh max'],
    [/^claude-(opus|sonnet)-4-6$/, 'low medium high max'],
    [/^claude-opus-4-5$/, 'low medium high'],
  ],
  gemini: [
    [/^gemini-(4-carbon|3\.8-flash|3\.1-pro-preview)$/, 'low medium high'],
    [/^gemini-4-(neon|hydrogen)$/, 'low medium high xhigh'],
    [/^gemini-helium$/, 'minimal low medium high xhigh'],
    [/^gemini-(3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|3-flash-preview)$/, 'minimal low medium high'],
    [/^gemini-3-pro-preview$/, 'low high'],
  ],
};
export function knownEfforts(protocol: ModelProtocol, modelName: string): ReasoningEffort[] | null {
  // 带日期的快照（gpt-5.5-2026-04-23、claude-opus-4-5-20251101）与本体一致
  const id = modelName.trim().replace(/^models\//, '').replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, '');
  const hit = EFFORT_TABLE[protocol].find(([re]) => re.test(id));
  return hit ? (hit[1].split(' ') as ReasoningEffort[]) : null;
}

/** 仅管理员可见。只说明是否存有密钥，任何情况下都不含密钥内容 */
export interface ModelConfigDto {
  id: string;
  name: string;
  location: ModelLocation;
  protocol: ModelProtocol;
  baseUrl: string;
  /** 开放给团队选用的模型 */
  models: ModelChoice[];
  hasApiKey: boolean;
  isEnabled: boolean;
  lastTest: { ok: boolean; message: string; at: string } | null;
  updatedAt: string;
}

/** 小助手领取到的任务。小助手用 Go 编写，字段改动时同步修改 apps/local-bridge/api.go */
export interface BridgeTask {
  runId: string;
  version: number;
  engineId: string;
  title: string;
  description: string | null;
  prompt: string;
  params: Record<string, unknown>;
  /** 「基础资料库」阶段最近的文字结果 */
  brief: string;
  files: { id: string; fileName: string; stage: WorkflowStage; sizeBytes: number }[];
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

/** 各阶段可选引擎。涉密项目由后端再按 isCloud 过滤。 */
export const STAGE_ENGINES: Record<WorkflowStage, readonly string[]> = {
  brief: ['dsh-local', 'dsh-gemini', 'claude-code', 'codex', 'coze'],
  cad_layout: ['dsh-local', 'dsh-gemini', 'claude-code', 'codex', 'site-image'],
  su_model: ['dsh-local', 'dsh-gemini', 'claude-code', 'codex'],
  render_image: ['site-image'],
  ppt_report: ['dsh-local', 'dsh-gemini', 'claude-code', 'codex', 'coze'],
  video_gen: ['site-video', 'dsh-local', 'dsh-gemini', 'coze'],
};

/** 允许上传的扩展名 → 产物类型 */
export const UPLOAD_KINDS: Record<string, string> = {
  dwg: 'dwg', dxf: 'dxf', skp: 'skp',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', bmp: 'image', tif: 'image', tiff: 'image',
  pdf: 'doc', doc: 'doc', docx: 'doc', xls: 'doc', xlsx: 'doc', csv: 'doc', txt: 'doc', md: 'doc',
  ppt: 'pptx', pptx: 'pptx',
  mp4: 'mp4', mov: 'video', mp3: 'audio', wav: 'audio',
  glb: 'model', gltf: 'model', obj: 'model', fbx: 'model', '3ds': 'model', '3dm': 'model',
  psd: 'design', ai: 'design', zip: 'archive', rar: 'archive', '7z': 'archive',
};

/** 缩略图宽度只允许这几档，避免被用来无限生成文件 */
export const THUMB_WIDTHS = [160, 640, 1600] as const;
export type ThumbWidth = (typeof THUMB_WIDTHS)[number];

export const TRASH_RETENTION_DAYS = 30;
