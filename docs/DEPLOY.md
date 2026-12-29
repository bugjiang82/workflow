# 部署与升级

平台用 Docker 部署在一台 Ubuntu 服务器上。服务器地址、账号和密码不写在这里，也不要提交进仓库。

## 需要准备什么

**服务器**

| 项目 | 要求 |
| --- | --- |
| 系统 | Ubuntu，Docker、docker compose 插件和 buildx |
| 内存 | 建议 4G 以上。最低约 1.6G，但必须加 4G 交换空间 |
| 硬盘 | 建议 40G 以上，升级前至少剩 5G。每次打包都会占用一些，清理办法见「日常维护」 |
| 端口 | 内网 80 和 443；公网对外开放 443，80 只用来跳转到 HTTPS |
| 联网 | 打包时要能访问 `public.ecr.aws` 和 npm / PyPI 源（可在 `.env` 换成国内镜像）。使用云端模型时，还要能访问对应服务商的接口 |

内存不足 3G 的机器，首次部署前先加交换空间，否则打包网页时会因内存不足失败：

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**使用者的电脑**

| 功能 | 要求 |
| --- | --- |
| 一般使用、在服务器上运行 | 新版 Chrome 或 Edge，不用装别的 |
| 在线预览 SKP、DWG、DXF | 浏览器支持 WebGL2（新版默认支持）。文件在本人电脑上解析，大图纸要等十几秒到半分钟。SKP 上限 300MB，DWG / DXF 上限 100MB |
| 用「我的电脑」做 SU 建模 | Windows、SketchUp、Codex 桌面版，再安装本机小助手 |

预览不需要在服务器上安装 AutoCAD 或 SketchUp，也不占服务器内存。

## 首次部署

```bash
sudo apt install docker.io docker-compose-v2 docker-buildx
sudo mkdir -p /opt/archflow-studio && sudo chown $USER /opt/archflow-studio
git clone https://github.com/bugjiang82/workflow.git /opt/archflow-studio
cd /opt/archflow-studio
```

然后按服务器的位置二选一：

```bash
./deploy/deploy.sh                              # 内网：HTTP 和 HTTPS 都能访问，开放自助注册
```

```bash
./deploy/deploy.sh --public <公网IP或域名>       # 公网：强制 HTTPS，关闭自助注册，只创建管理员
```

脚本会生成 `.env`（含随机密钥）和自签名证书，打包并启动，最后显示访问地址。初始密码这样看：

```bash
grep SEED_PASSWORD .env
```

内网部署会创建 admin / zhang / li / wang 四个账号，公网只有 admin。登录后请立即改密码。

### 部署后要做的设置

1. 用管理员账号从 **HTTPS 地址**登录，进入右上角「模型配置」
2. 选择服务商、填写密钥，点「获取可用模型」，勾选要开放给团队的模型，再点测试连接。没有可用模型时，运行只会得到标有「模拟执行」的示例结果
3. 公网部署时，在「账号管理」中给同事开通账号
4. 需要用自己电脑做 SU 建模的人，各自安装本机小助手（见下方）

## 升级到新版本

在开发电脑上提交代码后运行（Windows 用 Git Bash）：

```bash
./deploy/push.sh <ssh 目标> <服务器目录>
```

它会先备份数据库，再更新代码、重新打包并启动。`.env`、上传文件和证书不受影响，数据库结构自动升级。小内存服务器打包时网站会变慢，切换新版本时会短暂中断，尽量避开使用时间。

升级后检查：

```bash
sudo docker compose ps                          # 各服务应为 Up，api、postgres、redis、worker-py 带 healthy
curl -k https://127.0.0.1/api/health
```

再登录网站，打开一个项目，并实际打开一个 SKP 和一张 DWG。

### 从最初版本（M1）升级要注意

| 变化 | 影响 |
| --- | --- |
| 模型配置改为一份密钥开放多个模型 | 原有配置自动转换。升级后到「模型配置」检查，并勾选要开放的其他模型 |
| 新增本机小助手 | `api` 打包时会一起编译，需要多下载一个 Go 镜像，服务器上不用另装 Go |
| 新增 SKP、DWG、DXF 预览 | 网页打包更吃内存，内存不足 3G 的机器必须有交换空间 |
| `api` 容器要读取 HTTPS 证书 | `deploy.sh` 会把 `deploy/certs/server.crt` 设为可读，私钥仍只有 root 能读 |
| 数据库新增 0004、0005 两次变更 | 0004 会删除旧字段，**升级后不能只退回旧代码**，要连数据库一起恢复 |

## 本机小助手

每个人在网页右上角「本机未连接」→「下载小助手」，下载后双击安装，不需要管理员在服务器上另外操作。

- 必须从 HTTPS 地址下载。程序里带有本人的一次性绑定码，30 分钟内有效，**不要转发给别人**
- 程序没有代码签名，Windows 会提示「无法识别的应用」
- 安装后，如果 SketchUp 或 Codex 正开着，各重启一次
- 以下情况要重新下载安装：服务器地址变了、更换了自签名证书、改了密码、升级说明里提到小助手有更新

更多说明见 `apps/local-bridge/README.md`。

## 更换为正式证书

把证书和私钥放到 `deploy/certs/server.crt`、`deploy/certs/server.key`，然后执行：

```bash
sudo chmod 644 deploy/certs/server.crt && sudo chmod 600 deploy/certs/server.key
sudo docker compose up -d --force-recreate api nginx
```

## 备份与恢复

| 内容 | 位置 | 是否自动备份 |
| --- | --- | --- |
| 数据库 | Docker 卷 `archflow_pgdata` | 每次用 `push.sh` 升级前备份到服务器的 `~/archflow-backups/` |
| 上传的图纸、模型和成果 | `storage/` | **否，请自行备份** |
| 密钥 | `.env` | **否，请单独保存**，不要和数据库备份放在一起。丢失 `MODEL_KEY_SECRET` 后，已保存的模型密钥只能重新填写 |
| 证书 | `deploy/certs/` | 否。重新生成后，小助手要重新安装 |

自动备份和数据在同一台服务器上，请定期复制到别的地方。GitHub 仓库只有代码，不能代替备份。

平时手动备份数据库：

```bash
mkdir -p ~/archflow-backups
sudo docker compose exec -T postgres pg_dump -U archflow archflow | gzip > ~/archflow-backups/manual-$(date +%Y%m%d-%H%M%S).sql.gz
```

恢复数据库。**这会用备份替换现在的全部数据，备份之后新增的内容会丢失**，恢复前先手动备份一次：

```bash
sudo docker compose stop api
sudo docker compose exec -T postgres dropdb -U archflow --force archflow
sudo docker compose exec -T postgres createdb -U archflow archflow
gunzip -c ~/archflow-backups/<备份文件>.sql.gz | sudo docker compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U archflow archflow
sudo docker compose start api
```

要退回旧版本，先看两个版本之间 `apps/api/prisma/migrations` 有没有新增内容。没有的话，在开发电脑上用 `git revert` 撤销改动后重新运行 `push.sh`；有的话，还要恢复升级前的数据库备份。

## 日常维护

以下命令都在服务器的部署目录里执行。

```bash
sudo docker compose logs --tail=80 api          # 查看后台日志
sudo docker compose restart                     # 重启全部服务
df -h /                                         # 查看剩余硬盘空间
sudo docker builder prune                       # 清理打包缓存，不影响数据；下次打包会慢一些
```

**不要执行** `docker compose down -v` 或 `docker volume prune`，它们可能删除数据库。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 打包网页时提示 `heap out of memory` 或进程被终止 | 用 `free -h` 检查交换空间，不足 4G 就补上，再重新运行 `deploy.sh` |
| 浏览器提示证书不受信任 | 自签名证书的正常提示。换成正式证书后消失 |
| 提示「请切换到 HTTPS」 | 密钥和小助手只能在 HTTPS 下提交或下载，改用 `https://` 地址打开 |
| 模型测试连接失败 | 先确认服务器能访问该服务商，再检查接口地址和密钥。标为「本地」的模型只能用内网地址 |
| 选「服务器」运行后只有文字 | 目前就是这样，服务器还不能生成图纸和模型。SU 建模请选「我的电脑」 |
| 图纸预览里少了参照或图片 | 图纸没有绑定外部参照。在 AutoCAD 里绑定后重新上传 |
| 小助手一直显示未连接 | 确认托盘里有小助手图标；仍不行就重新下载安装 |
| 迁移报错「已执行过但内容被改动」 | 有人改了旧的迁移文件。还原它，改动写成新的迁移 |
