# 六维工作流平台

建筑 / 室内设计团队的 AI 工作流平台。完整规格见 `docs/ARCHFLOW_DEV_SPEC.md`，部署说明见 `docs/DEPLOY.md`，开发约定与下一步计划见 `CLAUDE.md`。

**当前进度：Milestone 1**（平台底座、账号权限闭环、1+6 界面）。各阶段和 AI 副驾驶可选择在「服务器」执行：调用「模型配置」里的模型，把文字结果存为新版本。「SU 建模」还可选「我的电脑」：由本机小助手交给 Codex 桌面版和 SketchUp，模型和白模图自动传回。上传或生成的 SKP、DWG、DXF 可以直接在网页里打开查看。图纸、效果图、PPT、视频文件还不能生成。

## 部署到 Ubuntu 服务器

```bash
sudo apt install docker.io docker-compose-v2 docker-buildx
./deploy/deploy.sh        # 首次运行会生成 .env；更新代码后再执行一次即可升级
grep SEED_PASSWORD .env   # admin / zhang / li / wang 的初始密码
```

公网服务器首次部署用下面的命令，会强制 HTTPS、关闭自助注册、只创建管理员账号：

```bash
./deploy/deploy.sh --public <公网IP或域名>
```

以后更新代码，在开发电脑上提交后运行（Windows 用 Git Bash）：

```bash
./deploy/push.sh <ssh 目标> <服务器目录>
```

**服务器配置要求、升级注意事项、本机小助手、换证书、备份恢复和常见问题见 [部署与升级](docs/DEPLOY.md)。** 内存不足 3G 的机器必须先加交换空间。

## 模型配置与密钥

管理员登录后，在任务大厅右上角进入「模型配置」，可添加本地或云端模型并测试连接。

- 添加云端模型时先选服务商（接口地址自动填好），填写密钥后点「获取可用模型」，再勾选要开放给团队的模型，可多选；列表里没有的可以手动添加。使用者运行时自己选模型和思考级别。
- 列表会隐藏不能对话的模型（向量、语音、图像等）。OpenAI 的 pro 系列只支持 Responses 接口，平台暂未接入，也不显示。
- API 密钥用 AES-256-GCM 加密后存入数据库，主密钥是 `.env` 的 `MODEL_KEY_SECRET`。**请单独备份这一项，不要和数据库备份放在一起**；丢失后已保存的密钥只能重新填写。
- 任何接口都不返回密钥；上游报错原文不会显示或入库，因为其中可能回显密钥。
- 密钥只能在 HTTPS 下提交。`deploy.sh` 会自动生成自签名证书（`deploy/certs`），可替换为正式证书后重启 nginx。
- 更换接口的服务器地址必须重填密钥。标为「本地」的模型只能指向内网地址，保存和每次连接时都会核对实际 IP。
- 能登录服务器并读取 `.env` 的人可以解密，服务器账号要管好。

## 验收与测试

```bash
# 已部署的服务：逐条跑 M1 验收标准
sudo docker compose exec api node /repo/scripts/acceptance.mjs http://nginx

# 本地：权限边界自动化测试（需要 PostgreSQL 与 Redis，会清空 archflow_test 库）
npm ci --ignore-scripts && npm run generate
TEST_LAN_IP=<本机内网IP> TEST_DATABASE_URL=postgresql://archflow:archflow@127.0.0.1:5432/archflow_test npm test
```

## 目录

| 路径 | 内容 |
| --- | --- |
| `apps/api` | Fastify 后端。权限守卫在 `modules/tasks/access.ts`，涉密守卫在 `modules/engines/router.ts` |
| `apps/web` | Next.js 前端 |
| `apps/worker-py` | Python 计算服务（M1 仅健康检查） |
| `apps/local-bridge` | 本机小助手（Windows，Go 编写） |
| `packages/shared-types` | 前后端共享类型 |
| `deploy` | Nginx 配置与部署脚本 |

## 相对规格书的增量

| 增量 | 原因 |
| --- | --- |
| `Task.securityLocked` | 复刻涉密项目的人会成为新任务的创建者，若能自行降级就绕过了涉密锁，所以副本锁定为涉密 |
| `Artifact.deletedAt` | 红线 4 要求产物删除也是软删除，原 Schema 只有任务有该字段 |
| `ModelConfig` 表 | 管理员可添加任意多个本地 / 云端模型，密钥加密存放 |
| `TaskRun` 版本号唯一约束 | 两人同时运行时版本号不会重复 |
| 执行位置由用户选择 | 规格按环节推荐引擎；实际有的人电脑上没有桌面版 AI，所以「服务器 / 我的电脑」分开并由用户手动选 |
| 自带迁移执行器 `migrate.ts` | `prisma migrate deploy` 需从境外站点下载引擎，内网服务器连不上 |
| 自有网站生图 / 视频按「云端」处理 | 接口在公网，涉密项目默认禁用。若部署在内网，需在 `router.ts` 改为本地 |
