# 六维工作流平台

建筑/室内设计团队的 AI 工作流平台：一个项目依次走完基础资料、CAD 平面、SU 建模、效果图、PPT、视频六个阶段。
使用者是设计师，不懂代码。**界面文案、提交说明和对用户的回复都用中文，说人话。**

- 产品规格：`docs/ARCHFLOW_DEV_SPEC.md`（架构红线、权限矩阵、接口契约、里程碑）。改动前先查对应章节
- 相对规格的增量：`README.md`
- 部署、升级、备份恢复：`docs/DEPLOY.md`。改动影响部署（新依赖、端口、环境变量、数据库、内存要求、小助手）时同步更新
- 服务器地址等私有信息：@CLAUDE.local.md（不入库，没有这个文件属正常）

## 当前进度

| 状态 | 内容 |
| --- | --- |
| 已完成 | M1：账号、任务、权限、分享、复刻、回收站、文件、版本、涉密守卫、六个阶段页面 |
| 已完成 | 模型配置（一份密钥开放多个模型，用户运行时自选模型和思考级别）、账号管理、公网部署模式、界面重设计 |
| 已完成 | 本机小助手：Codex 桌面版 + SketchUp，只接了「SU 建模」阶段。已在真实的 SketchUp 和 Codex 上完整跑通一次（2026-12-28） |
| **待修**（用户决定先不修，2026-12-28） | 小助手导出的分层白模图里会出现整栋楼，见下方「已知问题」 |
| 已完成 | SU 建模页在线预览 SKP：浏览器里直接解析和绘制，服务器只传文件 |
| 已完成 | CAD 页在线预览 DWG、DXF：同样在浏览器里解析和绘制 |
| 已完成 | 服务器执行：把项目资料和要求发给用户选中的模型，文字结果存为新版本 |
| **模拟** | 没有可用模型时的运行，以及生图、视频、Coze，由 `modules/engines/simulated.ts` 处理，不调用任何模型。界面标有「模拟执行」 |
| 未开始 | 小助手接 Claude 桌面版和其他阶段、AutoCAD；M3 生图 / PPT / 视频，M4 反推建模与自动备份 |

## 已定的方向：在哪里执行由用户自己选

副驾驶和各阶段的「运行」上方都有「服务器 / 我的电脑」，**由用户手动选择，不按任务类型替他决定**，因为有的人电脑上没有 Codex 或 Claude。

1. **服务器**：调用「模型配置」里用户选中的模型（`modules/engines/model.ts`），目前只产出文字。引擎 `dsh-local` / `dsh-gemini` 分别承载本地与云端模型
2. **我的电脑**：在设计师自己的电脑上，用本人账号的桌面版 AI 处理，成果自动传回。不在服务器上跑 CLI，也不做多账号轮换。目前只接了 Codex 的 SU 建模（`DESKTOP_ENGINES`）
3. **涉密项目**：只走内网本地模型。桌面版 AI 也会把资料发到云端，所以同样按云端拦截

### 本机小助手怎么工作

代码在 `apps/local-bridge`（Go，只用标准库，随 api 镜像一起编译），后端在 `modules/bridge`。细节见 `apps/local-bridge/README.md`。

1. 网页下载的程序末尾附有服务器地址、证书和一次性绑定码（30 分钟），双击即绑定。设备令牌只存哈希，只能访问 `/api/bridge/`，改密码、停用账号、解除绑定后立即失效
2. 用户选「我的电脑」后点运行：建新版本，状态 `waiting_bridge`，不进 BullMQ。小助手每 5 秒同步一次，只领取**本人发起**的任务
3. 小助手下载资料，用 `codex://new?prompt=…&path=…` 打开 Codex 并填好要求，**由设计师手动点发送**（已与用户确认）。链接约 2000 字符上限，一个汉字占 9 个
4. Codex 通过小助手提供的 MCP 工具读任务、建模、看图、提交；提交时保存模型、导出白模图、按 `runId` 上传
5. 建模复用用户的 CAD2SU（github.com/bugjiang82/cad2su，本机一般在 `D:\SU`）：检测到就接上它的 MCP 工具并要求按它的流程做。**不要在小助手里重写建模**
6. 小助手的每个接口都重新校验编辑权限和涉密状态；超过 24 小时没完成的版本自动结束

改动 `BridgeTask` 时同步修改 `apps/local-bridge/api.go`。

### 已知问题：分层白模图里是整栋楼

- **现象**：「1-2# 二层」这类分层场景导出的白模图，拍到的是整栋楼外观，看不到该层里面。「总览」「整体」不受影响
- **原因**：`liuwei_connector.rb` 的 `look` 只执行了 `view.camera = page.camera`，没有应用场景里的图层显隐
- **影响**：只影响白模图片。SKP 模型和网页上的 3D 预览都是对的，看分层先用 3D 预览
- **修的时候**：应用整个场景再导图，导完恢复用户原来的视角和显隐；重新编译 api 镜像，用户重装小助手，已有的图要重新导一次

## 在线预览 SKP

SKP 格式不公开，官方开发包没有 Linux 版，所以用开源的 `openskp` 在**浏览器**里解析，不占服务器内存，也不把模型发给第三方。

- `lib/skp-worker.ts`：后台线程，经 `/api/artifacts/:id/download` 取文件（能看就能下载，权限不变），解析后按「图层组合 + 材质」合并；重复很多次的复杂构件改用实例绘制
- `lib/skp-view.ts`：three.js 绘制，画面有变化才重绘。`components/model-viewer.tsx`：界面，点「打开 3D 模型」后才加载
- 解析结果正反面分开且可能是单面材质，**不要统一改成双面**，否则两种颜色会闪烁
- 已知差别：边线按面夹角重新计算；不显示文字、尺寸标注和剖切面；场景里单独「隐藏」的物体仍会显示；超过 300MB 不提供预览
- 升级 `openskp` 后，用带贴图、多场景、有镜像组件的真实模型重新对照一遍

## 在线预览 CAD

DWG 同样不公开。和 SKP 一样在**浏览器**里解析绘制，服务器只传文件，权限与下载一致，涉密项目可用，全程不访问外部网址。

- `lib/cad-worker.ts`：后台线程，下载、解析（按文件内容认 DWG/DXF，不看扩展名）、解码嵌入的 Excel/图片
- `lib/cad-record.ts`：把图纸整理成「图层 + 颜色」分好组的线、色块、文字。第一个空间是「模型」，其余是图纸布局，布局里的窗口带各自的比例和冻结图层
- `lib/cad-view.ts`：WebGL 画线和色块，文字和图片画在上面一层 2D 画布。`components/cad-viewer.tsx` 是界面，与 SKP 共用 `viewer-shell.tsx`
- **文字用系统字体代替 SHX**（`lib/cad-text.ts`）。字宽按 SHX 的字宽表压缩：simplex 21 单位 = 1 个字高，gbcbig 汉字 0.728 倍字高，都与真实图纸里 AutoCAD 排好的间距核对过，不要凭观感改
- **许可证**：解析 DWG 的 LibreDWG 是 GPL-3.0，由 `scripts/copy-cad-parser.mjs` 在构建前连同许可证复制到 `public/cad/<版本>/`，浏览器单独加载，不和本项目代码打包在一起。以后如果要把软件卖给或交给别人安装，先弄清 GPL 的要求。其余组件是 MIT
- 解析组件没用它的整套查看器，因为那套自带编辑器界面，还默认去国外网站下载字体
- 已知差别：打印线宽不体现，一律细线（多段线自带的宽度会画）；没有绑定进图纸的外部参照和图片显示不出来（会列出文件名）；三维视角的布局窗口跳过；超过 100MB 不提供预览
- 升级 `@mlightcad/*` 后，用带天正物体、外部参照和多个布局的真实施工图重新对照一遍

## 不可破坏的规则

- **所有任务相关接口必须经过 `requireTask()`**（`modules/tasks/access.ts`）。前端只按后端返回的 `can` 显示或隐藏，不自行判断权限
- **只有创建者能删除**任务和文件，管理员也不行；删除一律软删除，保留 30 天
- **涉密守卫**在 `modules/engines/router.ts`：`isCloud` 写死在代码里，不读数据库；创建版本和真正执行前各查一次。新增任何引擎都要正确标注
- 复刻涉密项目得到的副本锁定为涉密（`securityLocked`），不能降级
- 文件只能经 `/api/artifacts/:id/download|preview` 鉴权后输出，禁止暴露 `storage/`
- **API 密钥**：不返回给前端、不写日志、不带入错误信息；只能在 HTTPS 下提交；换服务器地址必须重填
- 运行总是产生新版本，从不覆盖历史
- `.env`、证书、密钥、服务器地址和账号密码都不能提交进仓库

## 开发

需要 Node 22 以上和 Docker Desktop（只用来跑数据库）。

```bash
npm ci --ignore-scripts                          # 必须带 --ignore-scripts，否则 prisma 会去下载连不上的引擎
npm run generate                                 # 改过 schema.prisma 后也要重新执行
docker compose -f docker-compose.dev.yml up -d
npm run dev:setup                                # 建表并创建账号 admin / zhang / li / wang，密码见 apps/api/.env.development
npm run dev:api                                  # 终端 1
npm run dev:web                                  # 终端 2，打开 http://localhost:3000
```

提交前运行 `npm run typecheck` 和 `npm test`。测试会清空 `archflow_test` 库；设置 `TEST_LAN_IP=<本机内网 IP>` 才会执行 5 项连接测试。改了界面要在浏览器里实际看一遍，含 390px 手机宽度。

- **改数据库**：同时改 `schema.prisma` 和新增 `prisma/migrations/000N_名称/migration.sql`（手写 SQL）。已执行过的迁移不能改，执行器会校验哈希并报错
- **前后端类型**只放在 `packages/shared-types`
- **界面**：颜色、圆角、阴影用 `app/globals.css` 里的令牌，组件用 `components/ui.tsx`，不用浏览器原生下拉框。只用一种强调色 `brand`

## 部署

只在开发电脑上改代码，提交后再部署，**不要直接改服务器上的文件**。

```bash
./deploy/push.sh <ssh 目标> <服务器目录>          # Windows 用 Git Bash；会先备份数据库，保留 .env、上传文件和证书
```

首次部署用服务器上的 `deploy/deploy.sh`，公网加 `--public <IP或域名>`。部署前先征得用户同意，部署后检查 `/api/health` 和页面。

## 踩过的坑

- 新版 Chrome 的 `scrollIntoView()` 返回 Promise，不能写成 `useEffect(() => el.scrollIntoView())`，切页会崩溃
- Nginx 正则 `location` 按先后顺序匹配，`public.conf` 里的登录限流必须写在 `include archflow-site.conf` 之前
- `BlockList` 加入 `::ffff:0:0/96` 会命中所有 IPv4，映射地址要单独判断（`modules/models/endpoint.ts`）
- OpenAI 和 Gemini 的模型列表接口不返回支持的思考级别，靠 `shared-types` 里的 `EFFORT_TABLE` 对照；出新模型时按官方文档补一行，不要猜
- 内网服务器连不上 Docker Hub、OpenAI、Google，镜像走 `public.ecr.aws`，npm / PyPI 走国内镜像（在 `.env` 配置）
- 公网服务器内存只有 1.6G，`deploy.sh` 会自动逐个构建，不要改成并行
