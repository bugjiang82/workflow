# ArchFlow Studio — 设计团队 AI 工作流平台开发规格说明书（Dev Spec）

> **致接手开发的 AI Coding Agent（Codex / Claude Code / Cursor / Antigravity 等）**：  
> 本文档是 **ArchFlow Studio（建筑/空间设计团队 AI 工作流平台）** 的完整产品与技术开发规格说明书。  
> 请严格按照本文档定义的**架构边界、权限铁律、接口契约与分阶段里程碑**进行编码实现。在开始写代码前，请先阅读完第 1~9 节，并严格按第 10 节的里程碑顺序推进与自测验收。

---

## 1. 项目概述与核心业务目标

构建一套面向建筑/室内设计团队的内部 Web 工作流平台，将 6 大高频设计环节串联为统一的“项目级资产流水线”：

1. **基础资料库**：上传红线图、原始 CAD、甲方任务书、参考风格图，由 AI 提炼结构化设计摘要，供后续全流程共享。
2. **根据 CAD 绘制平面布局图**：解析原始 CAD（支持标准 DXF 与天正 DWG 预处理），输出可编辑 CAD 平面布局图（`.dxf`/推送至本机 AutoCAD）或彩平概念图。
3. **根据 CAD / 效果图制作 SU 建模**：
   - **模式 A（CAD → SU）**：优先复用当前仓库已有的 `CAD2SU` 引擎与 `cad2su_bridge.rbz` 能力，在设计师本机 SketchUp 中生成可编辑模型并做防漏核验。
   - **模式 B（效果图 → SU）**：多模态空间结构解析（参数化 Ruby 建硬装外壳）+ 异形软装图生 3D 模型导入，通过视觉自检闭环迭代。
4. **根据 SU 模型制作渲染效果图**：从本机 SketchUp 自动导出相机视角白模/线稿/通道图回传服务器，通过**预留接口调用自有网站的图片生成模型**批量出图，支持前后滑块对比与定稿入库。
5. **根据基础资料制作 PPT 汇报文件**：自动汇总基础资料摘要 + 前序环节定稿平面图/SU 截图/效果图，套用公司标准母版生成可编辑 `.pptx`。
6. **根据基础资料制作视频**：生成分镜脚本与旁白，通过**预留接口调用自有网站的视频生成模型**异步生成各分镜视频，由服务器自动合成字幕、配音、配乐并导出 `.mp4`。

### 不可妥协的 5 条架构红线（Hard Constraints）

1. **部署形态**：核心平台部署在 **Ubuntu 服务器**；**SketchUp 建模与视口导出直接调用设计师自己 Windows 电脑上的 SketchUp**；AutoCAD 平面布局以“Ubuntu 后端纯代码（`ezdxf`）兜底 + 可选调用设计师本机 AutoCAD（解决天正转 T3 与直接回写）”双模式兼容。
2. **多引擎热插拔**：每个流程节点均可选择执行引擎——包括 **内部本地部署模型（涉密首选）**、**云端大模型（如 Google Gemini）**、以及外部 Agent（**DSH / Codex CLI / Claude Code CLI / Coze OpenAPI**）。
3. **涉密项目硬隔离**：当任务标记为 `security_level = 'internal_only'` 时，**后端必须在服务层强制拦截一切云端模型、Codex、Claude Code 与 Coze 调用**，仅允许走内网本地部署模型。
4. **团队协作与删除铁律**：多用户独立账号登录；支持私有 / 团队只读分享（可看、可下载、不可编辑）/ 协作编辑（可改、保留版本快照）；**任何非任务创建者（Owner）严禁删除任务或产物**（后端接口强校验，且删除为软删除进回收站 30 天）；**所有文件下载必须经后端权限校验**，禁止暴露无鉴权静态 URL。
5. **自有生图/视频模型预留接口**：图片渲染与视频生成必须封装为独立可配置的 `SiteMediaProvider` 接口（支持后台填写真实 URL、API Key、自定义鉴权头、异步轮询与 Webhook），并在开发阶段内置 `MockSiteMediaProvider` 以保证无真实外部接口时全链路可跑通。

---

## 2. 系统总体架构与部署拓扑

```mermaid
flowchart TB
    subgraph Browser["设计师浏览器 (Web UI)"]
        UI["1个项目任务大厅 + 6大工作流页面<br/>账号登录 / 权限分享 / 引擎切换 / AI副驾驶"]
    end

    subgraph Ubuntu["Ubuntu 中心服务器 (Docker Compose)"]
        API["业务后端 API (Node.js TypeScript / Fastify)<br/>账号JWT · ACL权限 · 文件鉴权 · 任务调度 · WS网关"]
        DB[("PostgreSQL<br/>用户/任务/权限/版本/配置")]
        Redis[("Redis + BullMQ<br/>异步任务队列")]
        FS[("共享项目资产存储<br/>storage/projects/{taskId}/")]
        Router["统一引擎路由 (Engine Router)"]
        PyWorker["Python 专业计算服务 (FastAPI / uv)<br/>复用 CAD2SU · ezdxf布局 · PPT生成 · FFmpeg合成"]

        subgraph Engines["可插拔 AI 执行器 (Engine Adapters)"]
            E1["DSH / 本地模型<br/>(Ollama / vLLM)"]
            E2["云端大模型<br/>(Google Gemini / LiteLLM)"]
            E3["Claude Code CLI<br/>(Headless stream-json)"]
            E4["Codex CLI<br/>(codex exec --json)"]
            E5["Coze OpenAPI<br/>(Workflow Run)"]
        end

        MediaAdapter["预留媒体接口层 (SiteMediaProvider)<br/>Mock / 自有网站生图API / 自有网站视频API"]
    end

    subgraph External["外部模型与服务"]
        SiteImg["自有网站：图片生成模型 API"]
        SiteVid["自有网站：视频生成模型 API"]
        CloudAPI["云端 API (Gemini / Coze / OpenAI / Anthropic)"]
    end

    subgraph UserPC["设计师本机 Windows 电脑"]
        Bridge["ArchFlow Local Bridge<br/>轻量桌面托盘小助手 (WSS 长连接)"]
        SU["本机 SketchUp 2022+<br/>(复用 cad2su_bridge.rbz + 视口导图)"]
        CAD["本机 AutoCAD + 天正 (可选)<br/>(自动转T3 / 回写布局图块)"]
    end

    UI <-->|HTTPS / SSE| API
    API <--> DB
    API <--> Redis
    API <--> FS
    API --> Router
    API --> PyWorker
    Router --> E1 & E2 & E3 & E4 & E5
    E2 & E3 & E4 & E5 -.-> CloudAPI
    API --> MediaAdapter
    MediaAdapter -.-> SiteImg & SiteVid
    API <-->|WebSocket 双向指令| Bridge
    Bridge <--> SU
    Bridge <--> CAD
```

---

## 3. 技术栈与 Monorepo 目录规范

为避免多语言粘合过于复杂，统一采用 **Monorepo + Docker Compose** 架构：

### 3.1 推荐技术栈

| 模块 | 技术栈 | 说明 |
| :--- | :--- | :--- |
| **前端 (`apps/web`)** | Next.js 15 (App Router) + TypeScript + Tailwind CSS + shadcn/ui | 现代 SaaS 风格，内置登录、任务大厅、6 个流程页、对比滑块、权限弹窗与右侧可折叠 AI 副驾驶 |
| **主后端 (`apps/api`)** | Node.js 22 + TypeScript + Fastify + Prisma ORM + Socket.IO / `ws` | 负责账号鉴权、ACL 权限校验、SSE 流式推送、WebSocket 桥接网关、统一多引擎 Router（调用 DSH/Codex/Claude Code 子进程极方便） |
| **数据库与队列** | PostgreSQL 16 + Redis 7 + BullMQ | 支撑权限关系、版本记录、异步媒体/视频任务轮询与重试 |
| **Python 服务 (`apps/worker-py`)** | Python 3.12 (`uv`) + FastAPI + `ezdxf` + `python-pptx` + `ffmpeg` | 负责 CAD 解析/布局算法、**直接集成当前仓库已有 `CAD2SU` 逻辑**、PPT 生成、视频拼接合成 |
| **本机小助手 (`apps/local-bridge`)** | Python（打包为单文件 Windows `.exe` 托盘程序）或 Electron/Tauri | 登录绑定账号后建立 WSS 心跳，负责把服务端建模/CAD 指令转发至本机 SketchUp（`cad2su_bridge.rbz`）与本机 AutoCAD（`pywin32` COM） |

### 3.2 推荐仓库目录结构

```text
archflow-studio/
├── docker-compose.yml              # Ubuntu 一键拉起 postgres + redis + api + web + worker-py
├── .env.example                    # 所有环境变量模板（含本地模型、云端Key、自有网站生图/视频URL）
├── packages/
│   └── shared-types/               # 前后端共享的 TypeScript 类型（任务、权限、SSE事件、Bridge协议）
├── apps/
│   ├── web/                        # Next.js 前端（1 个大厅 + 6 个工作流页面）
│   ├── api/                        # Fastify 业务后端
│   │   ├── prisma/schema.prisma    # 数据库完整 Schema
│   │   └── src/
│   │       ├── modules/auth/       # 注册/登录/JWT/管理员管理
│   │       ├── modules/tasks/      # 任务 CRUD、ACL 权限校验、分享、Fork、软删除回收站
│   │       ├── modules/files/      # 鉴权上传/下载、项目目录资产管理
│   │       ├── modules/engines/    # 统一引擎路由 + 5大 Adapter (DSH/Local, Cloud, ClaudeCode, Codex, Coze)
│   │       ├── modules/media/      # 自有网站生图 & 视频模型预留接口 + Mock 实现
│   │       └── modules/bridge/     # WebSocket 网关（管理设计师本机 SU/AutoCAD 连接与指令派发）
│   ├── worker-py/                  # Python 计算微服务（CAD 布局 / CAD2SU 复用 / PPT / FFmpeg）
│   └── local-bridge/               # 设计师本机 Windows 托盘客户端（SU 桥接 + 可选 AutoCAD COM 桥接）
└── docs/
    └── api-contracts/              # 预留生图/视频 API 对接说明与示例 JSON
```

---

## 4. 多账号协作与精细权限模型（RBAC + ACL）

### 4.1 角色与权限铁律矩阵

每个任务（`Task`，即一个完整的设计项目流）有且仅有一个创建者（`owner_id`）。

| 操作权限 | `owner` (创建者) | `editor` (协作编辑) | `viewer` (只读分享) | 未授权成员 | `admin` (系统管理员) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 在列表看到该任务 | ✅ | ✅ | ✅ | ❌ | ✅ |
| 查看全部 6 阶段预览与日志 | ✅ | ✅ | ✅ | ❌ | ✅ |
| 鉴权下载产物 (DXF/SKP/图/PPT/MP4) | ✅ | ✅ | ✅ | ❌ | ✅ |
| 一键「复刻为我的任务 (Fork)」 | ✅ | ✅ | ✅ | ❌ | ✅ |
| 修改参数、切换引擎、运行新版本 | ✅ | ✅ (产生新版本，不覆盖历史) | ❌ | ❌ | ❌ (除非被授权) |
| 对 AI 副驾驶下达修改指令 | ✅ | ✅ | ❌ | ❌ | ❌ |
| 修改分享范围 / 成员权限 / 涉密等级 | ✅ | ❌ | ❌ | ❌ | 仅离职交接 |
| **删除任务（软删除进回收站）** | **✅ 唯一可删** | **❌ 严禁删除** | **❌ 严禁删除** | **❌** | 仅强制归档/转交 |

### 4.2 权限判定逻辑（后端统一守卫函数 `resolveTaskAccess(userId, task)`）

```ts
export type EffectiveRole = 'owner' | 'editor' | 'viewer' | 'none';

export function resolveTaskAccess(userId: string, task: TaskWithPermissions): EffectiveRole {
  if (task.deletedAt && task.ownerId !== userId) return 'none'; // 回收站仅创建者本人可见
  if (task.ownerId === userId) return 'owner';

  // 1. 先检查指定成员精细授权（优先级高于团队默认分享）
  const explicit = task.permissions.find(p => p.userId === userId);
  if (explicit) return explicit.role; // 'editor' | 'viewer'

  // 2. 再检查团队级默认分享模式
  if (task.shareMode === 'team_edit') return 'editor';
  if (task.shareMode === 'team_view') return 'viewer';

  return 'none'; // private
}
```

> **安全强制要求**：
> - `DELETE /api/tasks/:id` 必须校验 `access === 'owner'`，否则直接返回 `403 Forbidden`。
> - `GET /api/artifacts/:id/download` 必须先查出所属 `taskId`，校验 `resolveTaskAccess !== 'none'` 后再通过后端流式返回文件（`Content-Disposition: attachment`），严禁将 `storage/` 目录暴露为 Nginx 无鉴权静态路径。

---

## 5. 数据库 Schema 设计（PostgreSQL + Prisma）

以下是核心 8 张表的精确结构（AI 接手后可直接转化为 `prisma/schema.prisma`）：

```prisma
enum UserRole {
  admin
  designer
}

enum ShareMode {
  private     // 仅自己可见
  team_view   // 全团队只读（可看、可下、不可改）
  team_edit   // 全团队协作编辑（可改、不可删）
}

enum MemberPermission {
  viewer      // 仅查看与下载
  editor      // 可编辑与运行（严禁删除）
}

enum SecurityLevel {
  standard      // 普通项目：允许按需切换云端/外部 Agent
  internal_only // 涉密项目：后端硬锁定仅本地模型
}

enum WorkflowStage {
  brief
  cad_layout
  su_model
  render_image
  ppt_report
  video_gen
}

enum RunStatus {
  queued
  running
  waiting_bridge // 等待本机 SU / AutoCAD 桥接返回
  waiting_media  // 等待自有网站生图/视频异步回调
  succeeded
  failed
  cancelled
}

model User {
  id           String   @id @default(cuid())
  username     String   @unique
  displayName  String
  email        String?  @unique
  passwordHash String
  role         UserRole @default(designer)
  isActive     Boolean  @default(true)
  createdAt    DateTime @default(now())

  ownedTasks   Task[]           @relation("TaskOwner")
  permissions  TaskPermission[]
  runs         TaskRun[]
  bridges      BridgeDevice[]
}

model Task {
  id             String        @id @default(cuid())
  title          String
  description    String?
  ownerId        String
  owner          User          @relation("TaskOwner", fields: [ownerId], references: [id])
  shareMode      ShareMode     @default(private)
  securityLevel  SecurityLevel @default(standard)
  currentStage   WorkflowStage @default(brief)
  forkedFromId   String?       // 若由他人只读任务复刻而来，记录来源ID
  briefSummary   Json?         // 第1步 AI 提炼的结构化设计要点
  deletedAt      DateTime?     // 软删除时间戳（仅 Owner 可触发，保留30天）
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt

  permissions    TaskPermission[]
  runs           TaskRun[]
  artifacts      Artifact[]
}

model TaskPermission {
  id        String           @id @default(cuid())
  taskId    String
  userId    String
  role      MemberPermission @default(viewer)
  createdAt DateTime         @default(now())

  task Task @relation(fields: [taskId], references: [id], onDelete: Cascade)
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([taskId, userId])
}

model TaskRun {
  id            String        @id @default(cuid())
  taskId        String
  stage         WorkflowStage
  version       Int           // 同一 task + stage 下自增版本号 (v1, v2, v3...)，协作编辑不覆盖原版
  triggeredById String
  engineId      String        // 如 'dsh-local' | 'dsh-gemini' | 'claude-code' | 'codex' | 'coze' | 'site-image-api'
  status        RunStatus     @default(queued)
  inputParams   Json          // 本次运行参数、prompt、引用的上游 artifactIds
  outputSummary Json?         // 结构化结果摘要
  logs          Json?         // 关键步骤事件日志
  errorMessage  String?
  isFinalized   Boolean       @default(false) // 是否设为本阶段“定稿”，供下游自动引用
  externalJobId String?       // 外部异步任务ID（自有网站生图/视频或 Coze）
  createdAt     DateTime      @default(now())
  finishedAt    DateTime?

  task        Task       @relation(fields: [taskId], references: [id], onDelete: Cascade)
  triggeredBy User       @relation(fields: [triggeredById], references: [id])
  artifacts   Artifact[]
}

model Artifact {
  id          String        @id @default(cuid())
  taskId      String
  runId       String?
  stage       WorkflowStage
  kind        String        // 'dwg' | 'dxf' | 'skp' | 'image' | 'depth_map' | 'svg_audit' | 'pptx' | 'mp4' | 'doc'
  fileName    String
  storagePath String        // 相对路径，如 projects/{taskId}/03_su/v1.skp
  mimeType    String
  sizeBytes   BigInt
  metadata    Json?         // 如相机视角名、分辨率、页数、视频时长等
  isSelected  Boolean       @default(false) // 是否入选为定稿产物
  createdAt   DateTime      @default(now())

  task Task     @relation(fields: [taskId], references: [id], onDelete: Cascade)
  run  TaskRun? @relation(fields: [runId], references: [id], onDelete: SetNull)
}

model EngineConfig {
  id           String   @id @default(cuid())
  key          String   @unique // 'dsh-local' | 'dsh-gemini' | 'claude-code' | 'codex' | 'coze' | 'site-image' | 'site-video'
  displayName  String
  category     String   // 'local_llm' | 'cloud_llm' | 'external_agent' | 'site_media'
  isCloud      Boolean  @default(false) // true 则在 internal_only 涉密项目中被强制禁用
  isEnabled    Boolean  @default(true)
  configJson   Json     // baseUrl, modelName, encryptedApiKey, workflowId, cliPath, extraHeaders 等
  updatedAt    DateTime @updatedAt
}

model BridgeDevice {
  id            String   @id @default(cuid())
  userId        String
  deviceName    String
  platform      String   // 'win32'
  suVersion     String?  // 如 'SketchUp 2024'
  suConnected   Boolean  @default(false)
  cadVersion    String?  // 如 'AutoCAD 2024 + TArch'
  cadConnected  Boolean  @default(false)
  lastHeartbeat DateTime @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)
}
```

### 5.1 统一项目磁盘资产目录规范

每个任务在 Ubuntu 服务器上拥有完全隔离的根目录 `storage/projects/{taskId}/`，防止 Agent 跨项目越权读写：

```text
storage/projects/{taskId}/
├── 01_brief/          # 原始上传的红线图、DWG、PDF任务书、参考图
├── 02_cad/            # 转换后的标准 T3/DXF、AI布局方案 v1/v2.dxf、彩平图、二维防漏SVG
├── 03_su/             # manifest.json、建模脚本、本机回传的 .skp 与多视角白模/深度通道图
├── 04_render/         # 自有网站图片生成模型返回的渲染效果图（按 runId 分目录）
├── 05_ppt/            # PPT 结构化大纲 JSON、预览页图、最终 .pptx
└── 06_video/          # 分镜脚本 JSON、自有网站视频模型返回的单镜头片段、最终合成 .mp4
```

---

## 6. 统一多引擎执行路由（Engine Adapter 规范）

所有 AI 引擎（无论本地模型、云端模型还是外部 Agent 软件）必须实现同一套 TypeScript 适配器接口，确保前端 6 个页面与底层引擎完全解耦：

### 6.1 统一接口与流式事件协议

```ts
export interface EngineExecuteInput {
  taskId: string;
  runId: string;
  stage: WorkflowStage;
  workspaceDir: string;        // 严格限定为 storage/projects/{taskId}
  securityLevel: 'standard' | 'internal_only';
  prompt: string;
  inputArtifactPaths: string[];
  params: Record<string, unknown>;
  outputSchemaPath?: string;   // 要求引擎输出严格结构化 JSON 时传入
  mcpConfigPath?: string;      // 挂载给 Agent 使用的 MCP 配置（含本机桥接代理）
  signal: AbortSignal;
}

export type EngineEvent =
  | { type: 'log'; message: string; ts: number }
  | { type: 'tool'; name: string; status: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'artifact'; localPath: string; kind: string; metadata?: Record<string, unknown> }
  | { type: 'done'; summary: Record<string, unknown> }
  | { type: 'error'; message: string };

export interface EngineAdapter {
  readonly key: string;
  readonly isCloud: boolean;
  execute(input: EngineExecuteInput): AsyncGenerator<EngineEvent>;
}
```

### 6.2 涉密守卫（强制拦截逻辑）

在 `EngineRouter.dispatch()` 入口处必须写死：
```ts
if (task.securityLevel === 'internal_only' && adapter.isCloud) {
  throw new ForbiddenError('涉密项目禁止调用云端模型或外部 Agent，请切换至内网本地模型。');
}
```

### 6.3 五大引擎 Adapter 实现要求

| 引擎 Key | `isCloud` | 实现方式 | 适用环节与要点 |
| :--- | :---: | :--- | :--- |
| **`dsh-local`** | `false` | 调用内网部署的本地模型 OpenAI 兼容接口（vLLM / Ollama / SGLang）或本地 DSH 运行时 + Tool Calling / MCP | 涉密项目默认唯一允许引擎；适合 CAD 规则解析、基础摘要、常规建模指令 |
| **`dsh-gemini`** | `true` | 调用云端多模态模型（Google Gemini API 或通过 LiteLLM 统一网关） | 适合“效果图反推 SU 空间结构”、多模态审图、提示词润色 |
| **`claude-code`** | `true` | 子进程无头调用：`claude --bare -p "<prompt>" --mcp-config <mcpJson> --strict-mcp-config --output-format stream-json --allowedTools "Read,Write,mcp__*"`，`cwd` 锁死在 `workspaceDir` | 逐行解析 `stdout` JSONL 转为 `EngineEvent` 推给前端；团队并发必须走官方 API Key |
| **`codex`** | `true` | 子进程无头调用：`codex exec --json --sandbox workspace-write --output-schema <schema.json> -o <out.json> "<prompt>"`，`cwd` 锁死在 `workspaceDir` | 逐行解析 `stdout` JSONL 实时事件，并读取严格符合 Schema 的结果文件 |
| **`coze`** | `true` | 调用 Coze OpenAPI (`POST /v1/workflow/stream_run` 或 `POST /v1/workflow/run`)，传 `workflow_id` 与参数 JSON | 适合直接复用团队在扣子上已有的文案、PPT 大纲、分镜脚本工作流 |

---

## 7. 自有网站图片 & 视频生成模型预留接口规范（SiteMediaProvider）

为了方便你后续一键接入自己网站的图片生成模型与视频生成模型，后端必须抽象出 `SiteMediaProvider` 模块，并在管理员后台（或 `.env`）支持热配置以下参数：

```env
SITE_IMAGE_API_URL=https://your-site.example.com/api/v1/image/generate
SITE_IMAGE_API_KEY=your-secret-key
SITE_VIDEO_API_URL=https://your-site.example.com/api/v1/video/generate
SITE_VIDEO_API_KEY=your-secret-key
SITE_MEDIA_MODE=mock   # 开发期设 mock，正式对接改为 real
```

### 7.1 预留图片渲染接口契约（SU 白模/彩平 → 效果图）

- **请求（Ubuntu API → 自有网站生图模型）**：
  ```json
  {
    "request_id": "run_clx901",
    "mode": "su_render",            // "su_render" | "colored_floorplan" | "inpaint"
    "prompt": "现代意式极简客厅，柔和自然侧逆光，微水泥墙面，8K建筑摄影",
    "negative_prompt": "畸变, 模糊, 低画质",
    "control_images": {
      "clay_or_lineart_url": "https://<internal-signed-url>/scene1_lineart.png",
      "depth_map_url": "https://<internal-signed-url>/scene1_depth.png",
      "style_reference_url": "https://<internal-signed-url>/ref_01.jpg"
    },
    "params": {
      "structure_strength": 0.85,
      "width": 1920,
      "height": 1080,
      "num_images": 4,
      "preset": "interior_minimalist"
    },
    "webhook_url": "https://<archflow-api>/api/webhooks/site-media"
  }
  ```
- **响应（同步返回或异步 `job_id` 轮询）**：
  ```json
  {
    "job_id": "site_img_88210",
    "status": "queued",             // "queued" | "processing" | "succeeded" | "failed"
    "progress": 0,
    "images": [
      { "url": "https://...", "seed": 4091, "width": 1920, "height": 1080 }
    ],
    "error": null
  }
  ```
  > 后端需实现通用适配器映射层（Field Mapper）：当自有网站真实字段名与上述标准略有不同时，只需修改 `SiteImageAdapter` 单文件即可，**前端页面与任务状态机零改动**。

### 7.2 预留视频生成接口契约（效果图/漫游帧 → 分镜视频）

- **请求（Ubuntu API → 自有网站视频模型）**：
  ```json
  {
    "request_id": "run_clx902_shot1",
    "prompt": "缓慢推进镜头，阳光在微水泥墙面与原木地板上缓慢移动，建筑空间漫游质感",
    "first_frame_url": "https://<internal-signed-url>/render_living_room.png",
    "last_frame_url": null,
    "params": {
      "duration_sec": 5,
      "aspect_ratio": "16:9",
      "camera_motion": "push_in_slow",
      "fps": 24
    },
    "webhook_url": "https://<archflow-api>/api/webhooks/site-media"
  }
  ```
- **响应**：返回 `job_id` 与异步状态；完成后后端自动下载分镜 `.mp4` 至 `06_video/shots/`，全部镜头就绪后由 `worker-py` 调用 **FFmpeg** 自动拼接转场、叠加字幕与 TTS 旁白配音生成最终成片。

---

## 8. 本机桌面桥接小助手（Local Bridge）协议规范

设计师在自己 Windows 电脑安装轻量级 **ArchFlow Local Bridge**（托盘程序），登录自己的平台账号后，与 Ubuntu 后端建立加密 WebSocket 长连接（`wss://<server>/ws/bridge?token=<jwt>`）。

### 8.1 WebSocket 双向指令协议

1. **客户端定时心跳（每 15s）**：
   ```json
   {
     "type": "heartbeat",
     "deviceName": "DESK-ZHANG",
     "capabilities": {
       "sketchup": { "connected": true, "version": "SketchUp 2024", "ruby": "3.2.2" },
       "autocad": { "connected": true, "version": "AutoCAD 2024 + TArch" }
     }
   }
   ```
2. **服务端下发指令 → 客户端回报进度与产物**：
   - `su.apply_manifest`：把 Ubuntu 算好的建筑清单（兼容现有 `d:\SU` 的 `CAD2SU` manifest 与 `cad2su_bridge.rbz` 协议）发给本机 SketchUp 分阶段幂等建模，并回传 `verify` 覆盖率报告。
   - `su.eval_ruby`：执行受控的 SketchUp Ruby 建模/调整脚本（用于效果图反推建模或副驾驶局部微调）。
   - `su.export_scenes`：自动遍历当前 SketchUp 模型的已保存场景（Scenes），导出高清白模图/线稿图/视角信息并上传回 Ubuntu 服务器的 `03_su/`，无缝送入第 4 步渲染。
   - `su.save_snapshot`：将当前模型保存副本并上传 `.skp` 至服务器资产库（供团队共享下载）。
   - `cad.convert_t3`（可选）：调用本机 AutoCAD + 天正插件，将加密/天正代理 `.dwg` 转为标准 T3 `.dxf` 并自动上传到项目 `02_cad/`。
   - `cad.insert_layout`（可选）：将服务端生成的布局 `.dxf` 直接插入到设计师当前打开的 AutoCAD 图纸指定图层中。

> **复用现有仓库资产说明（重要！）**：  
> 当前仓库 `d:\SU` 已包含成熟的 **`CAD2SU`** 工程（`src/` 中的 `ezdxf` 解析、`auto-manifest`、`audit-2d` 红蓝叠加审计、`verify` 回读核验，以及 `su_extension/` 中的跨版本纯 Ruby `cad2su_bridge.rbz`）。  
> 接手开发时，**第 3 步“CAD 转 SU”及本机 SketchUp 桥接模块应直接复用/封装现有 `CAD2SU` 代码与 `cad2su_bridge.rbz` 协议**，并在 `cad2su_bridge.rbz` 中增量补齐 `export_scenes`（批量导出相机白模/线稿图）命令，切勿从零重写已有建模与防漏逻辑。

---

## 9. 前端页面结构与交互规范（1 + 6 工作流）

前端 UI 布局严格参照已确认的交互原型设计（三栏式现代设计工作台）：

### 9.1 全局顶栏（Top Bar）
- **左侧**：品牌标识 + 返回大厅 + 当前任务名称 + **保密级别标签**（点击可由 Owner 切换 `普通项目` / `涉密项目（锁定本地）`）。
- **右侧**：
  - **本机小助手在线指示灯**（点击展开浮层：查看本机 SketchUp、AutoCAD、自有网站生图/视频 API 状态）；
  - **「分享与权限」按钮**（仅 Owner 可修改，弹窗内明确提示“严禁非创建者删除”铁律）；
  - **「AI 副驾驶」展开/收起按钮**；
  - 当前登录用户头像与登出入口。
- **非 Owner 角色提示条**：当以 `Editor` 或 `Viewer` 身份打开他人分享的任务时，顶部展示清晰权限横幅；`Viewer` 模式下锁定一切编辑/运行按钮，并在显眼位置提供 **「一键复刻为我的任务 (Fork)」** 按钮。

### 9.2 左侧导航栏 + 中间工作区 + 右侧可折叠副驾驶
- **页面 0：`/dashboard`（项目与任务大厅）**
  - 3 个 Tab：`我的任务`、`团队共享大厅`、`个人回收站（30天软删除）`。
  - 每张卡片展示：任务名、创建者、分享状态标签、涉密标签、当前阶段、操作按钮（进入、下载产物、复刻、仅 Owner 可见的删除按钮）。
- **页面 1：`/tasks/[id]/brief`（1. 基础资料库）**：拖拽上传原始文件 + 本机 AutoCAD 自动转 T3 入口 + AI 结构化设计摘要卡片。
- **页面 2：`/tasks/[id]/cad`（2. CAD 平面布局）**：切换「可编辑 CAD 布局 (`ezdxf`)」或「彩平渲染图（网站生图 API）」+ 版本切换（`v1/v2`）+ 平面矢量/SVG 审图区 + 「推送到本机 AutoCAD」与「下载 DXF」。
- **页面 3：`/tasks/[id]/su`（3. SU 建模工作台）**：顶部双模式 Tab（「根据 CAD 建 SU」/「根据效果图建 SU」）+ 层高/构件参数 + 引擎选择器 + 本机 SketchUp 白模多视角实时预览 + 「刷新本机 SU 视口」与「下载 `.skp`」。
- **页面 4：`/tasks/[id]/render`（4. 效果图渲染）**：选择 SU 相机视角通道 + 提示词与结构保持度 + 调自有网站生图接口按钮 + **交互式「SU 白模 ↔ 渲染成图」拖动滑块对比** + 候选画廊打标“设为定稿”。
- **页面 5：`/tasks/[id]/ppt`（5. PPT 汇报文件）**：自动勾选前序定稿平面图/效果图 + 选择公司 PPT 母版 + 引擎选择器（支持 Coze）+ 左侧大纲列表与右侧 16:9 逐页预览 + 单页重排与导出 `.pptx`。
- **页面 6：`/tasks/[id]/video`（6. 视频成片制作）**：自动导入定稿效果图/漫游帧 + 调自有网站视频接口按钮 + 16:9 播放器预览 + 分镜轨道卡片（支持单个镜头单独重抽）+ 合成导出 `.mp4`。
- **右侧可折叠抽屉（全流程共享）**：实时展示当前引擎执行的 SSE 事件流（工具调用进度条、报错自纠过程），并支持自然语言微调对话（`Viewer` 只读状态下禁用发送）。

---

## 10. 分阶段开发里程碑与验收标准（给接手 AI 的执行路线）

请接手开发的 AI 严格按以下 **4 个里程碑（M1 → M4）** 分步交付，每完成一个里程碑必须跑通自动化测试与人工验收后再进入下一阶段：

### Milestone 1：平台底座 + 账号权限闭环 + 1+6 界面骨架
- **交付内容**：
  1. 初始化 Monorepo 与 `docker-compose.yml`（PostgreSQL + Redis + API + Web + Worker-Py）。
  2. 完成注册/登录（JWT）、种子账号（`admin`、`zhang`、`li`、`wang`）、任务 CRUD、分享权限弹窗、`Fork`、软删除回收站、鉴权文件上传/下载。
  3. 搭出完整前端 1+6 页面骨架与全局顶栏、涉密开关、右侧 AI 副驾驶抽屉。
- **验收标准**：
  - 使用 `zhang` 创建任务并设为 `team_view`，用 `wang` 登录能看到并下载产物，但调用编辑/重跑接口返回 `403`，点击「复刻」成功生成归属 `wang` 的新任务；
  - 将 `li` 设为 `editor`，`li` 可以编辑并产生 `v2` 版本，但调用 `DELETE` 接口**严格返回 `403`**；
  - 只有 `zhang` 可删除任务，删除后仅出现在 `zhang` 的回收站。

### Milestone 2：统一多引擎路由 + 本机小助手打通 SU / CAD 闭环
- **交付内容**：
  1. 实现 `EngineRouter` 与 5 大引擎 Adapter：`dsh-local`、`dsh-gemini`、`claude-code`、`codex`、`coze`（含 SSE 实时流式推送与 `internal_only` 涉密硬拦截）。
  2. 开发 `apps/local-bridge`（Windows 托盘程序 + WSS 长连接），接入当前仓库的 `CAD2SU` 解析/审计能力与 `cad2su_bridge.rbz`，新增 `su.export_scenes` 白模/线稿导图命令，以及可选 `cad.convert_t3` / `cad.insert_layout` 命令。
  3. 跑通页面 1（基础资料）、页面 2（CAD 布局 `ezdxf` 生成 DXF）、页面 3（CAD → 本机 SketchUp 建模并回传视角白模图）。
- **验收标准**：
  - 开启涉密项目后，切换任何云端引擎均被后端 `403` 拦截；
  - 设计师本机打开 SketchUp + Local Bridge 后，网页顶栏状态灯变绿；上传 DXF 点击建模，本机 SketchUp 自动建出模型并将场景白模图自动传回网页第 4 步。

### Milestone 3：预留网站生图/视频接口 + PPT 汇报 + 视频合成闭环
- **交付内容**：
  1. 实现 `SiteMediaProvider`（含完整 `MockSiteMediaProvider` 与可配置的 `RealSiteMediaProvider` + BullMQ 异步轮询 + Webhook 接收端）。
  2. 跑通页面 4（SU 白模图送入预留生图接口 → 滑块对比 → 定稿入库）。
  3. 在 `worker-py` 实现 PPT 模板渲染引擎（`python-pptx` / HTML 渲染），跑通页面 5 自动汇总前序定稿素材导出 `.pptx`。
  4. 跑通页面 6（分镜脚本 → 预留视频接口逐镜生成 → `worker-py` 调用 FFmpeg 合成带字幕/配音的 `.mp4`）。
- **验收标准**：
  - 在 `SITE_MEDIA_MODE=mock` 下，从页面 1 到页面 6 全链路无报错走完，并可鉴权下载 `.dxf`、`.skp`、渲染图、`.pptx` 和 `.mp4`；
  - 在后台配置界面填入真实的网站生图/视频 API 地址与 Key 后，无需改前端代码即可切换为真实推理。

### Milestone 4：效果图反推 SU + 管理后台 + Ubuntu 生产部署脚本
- **交付内容**：
  1. 补齐页面 3 的「效果图 → SU 建模」模式（多模态空间比例解析 → 参数化 Ruby 硬装外壳 + 可选图生 3D GLB 导入 + 视觉自检）。
  2. 补齐管理员配置页（管理用户、配置各引擎 API Key/本地模型地址/自有网站生图视频接口、查看系统任务队列）。
  3. 提供 Ubuntu 生产部署脚本（Nginx 反向代理 HTTPS/WSS + Docker Compose + 自动备份数据库与 `storage/`）。

---

## 11. 交接启动提示词（可直接复制发给其他 AI 开始开发）

> ```text
> 请先完整阅读当前目录下的开发规格说明书 `ARCHFLOW_DEV_SPEC.md`（以及参考同目录下已有的 `README.md` 与 `su_extension/` 了解可复用的 CAD2SU 建模桥接能力）。
>
> 请严格按照文档第 1~10 节的架构、数据库 Schema、权限铁律、多引擎 Adapter 契约、自有网站生图/视频预留接口和本地桥接协议执行开发。
>
> 现在请从 **Milestone 1** 开始：
> 1. 先给出 Milestone 1 的项目目录规划与依赖清单；
> 2. 初始化 Monorepo（apps/web + apps/api + apps/worker-py + apps/local-bridge + docker-compose.yml）；
> 3. 完成数据库 Schema、账号登录、精细权限校验（私有/只读下载/协作编辑/仅Owner可删/Fork/回收站/下载鉴权）以及 1+6 前端工作台骨架；
> 4. 编写权限边界自动化测试并运行通过后，向我汇报验收结果，再继续 Milestone 2。
> ```
