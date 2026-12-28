# ArchFlow Studio

设计团队 AI 工作流平台。完整规格见 `docs/ARCHFLOW_DEV_SPEC.md`，开发约定与下一步计划见 `CLAUDE.md`。

**当前进度：Milestone 1**（平台底座、账号权限闭环、1+6 界面）。点「运行」会真实排队、产生版本并实时推送过程，但执行器是模拟的，不调用任何模型。

## 部署到 Ubuntu 服务器

```bash
sudo apt install docker.io docker-compose-v2 docker-buildx
./deploy/deploy.sh        # 首次运行会生成 .env；更新代码后再执行一次即可升级
grep SEED_PASSWORD .env   # admin / zhang / li / wang 的初始密码
```

公网服务器首次部署用下面的命令，会强制 HTTPS、关闭自助注册、只创建管理员账号。同事的账号在「账号管理」中开通：

```bash
./deploy/deploy.sh --public <公网IP或域名>
```

内存低于 3G 的机器请先加交换空间，脚本会自动逐个构建。

以后更新代码，在开发电脑上提交后运行（Windows 用 Git Bash）：

```bash
./deploy/push.sh <ssh 目标> <服务器目录>
```

数据位置：上传文件在 `storage/`，数据库与队列在 Docker 卷 `archflow_pgdata`、`archflow_redisdata`。

## 模型配置与密钥

管理员登录后，在任务大厅右上角进入「模型配置」，可添加本地或云端模型并测试连接。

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
| `apps/local-bridge` | 本机小助手（M2 开发） |
| `packages/shared-types` | 前后端共享类型 |
| `deploy` | Nginx 配置与部署脚本 |

## 相对规格书的增量

| 增量 | 原因 |
| --- | --- |
| `Task.securityLocked` | 复刻涉密项目的人会成为新任务的创建者，若能自行降级就绕过了涉密锁，所以副本锁定为涉密 |
| `Artifact.deletedAt` | 红线 4 要求产物删除也是软删除，原 Schema 只有任务有该字段 |
| `ModelConfig` 表 | 管理员可添加任意多个本地 / 云端模型，密钥加密存放 |
| `TaskRun` 版本号唯一约束 | 两人同时运行时版本号不会重复 |
| 自带迁移执行器 `migrate.ts` | `prisma migrate deploy` 需从境外站点下载引擎，内网服务器连不上 |
| 自有网站生图 / 视频按「云端」处理 | 接口在公网，涉密项目默认禁用。若部署在内网，需在 `router.ts` 改为本地 |
