#!/usr/bin/env bash
# 在 Ubuntu 服务器上部署或更新六维工作流平台。可重复执行，不会覆盖已有的 .env 与数据。
#   内网首次部署：./deploy/deploy.sh
#   公网首次部署：./deploy/deploy.sh --public <公网IP或域名>
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "未安装 Docker：sudo apt install docker.io docker-compose-v2 docker-buildx"; exit 1; }
DOCKER=docker
docker info >/dev/null 2>&1 || DOCKER="sudo docker"

rand() { python3 -c "import secrets; print(secrets.token_$1($2))"; }
if [ ! -f .env ]; then
  (umask 077; cp .env.example .env)
  chmod 600 .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand hex 24)|; s|^JWT_SECRET=.*|JWT_SECRET=$(rand hex 48)|; s|^SEED_PASSWORD=.*|SEED_PASSWORD=$(rand hex 6)|" .env
  if [ "${1:-}" = --public ]; then
    HOST=${2:?用法：deploy.sh --public <公网IP或域名>}
    # 公网：强制 HTTPS、关闭自助注册、只建管理员账号，依赖直接从官方源下载
    sed -i "s|^SITE_MODE=.*|SITE_MODE=public|; s|^PUBLIC_HOST=.*|PUBLIC_HOST=${HOST}|; s|^COOKIE_SECURE=.*|COOKIE_SECURE=true|; s|^REGISTRATION_OPEN=.*|REGISTRATION_OPEN=false|; s|^SEED_DEMO_USERS=.*|SEED_DEMO_USERS=false|; s|^SEED_PASSWORD=.*|SEED_PASSWORD=$(rand hex 10)|; s|^NPM_REGISTRY=.*|NPM_REGISTRY=https://registry.npmjs.org|; s|^PYPI_INDEX=.*|PYPI_INDEX=https://pypi.org/simple|" .env
  fi
  echo "已生成 .env（含随机密钥与种子账号初始密码）"
fi

# 旧版本升级：补上新增的主密钥
if ! grep -qE '^MODEL_KEY_SECRET=.+' .env; then
  sed -i '/^MODEL_KEY_SECRET=/d' .env
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  echo "MODEL_KEY_SECRET=$(rand hex 48)" >> .env
  echo "已在 .env 生成 MODEL_KEY_SECRET"
fi

conf() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
SITE_MODE=$(conf SITE_MODE); SITE_MODE=${SITE_MODE:-intranet}

mkdir -p deploy/certs
if [ ! -f deploy/certs/server.key ]; then
  IP=$(conf PUBLIC_HOST); IP=${IP:-$(hostname -I | awk '{print $1}')}
  [[ $IP =~ ^[0-9.]+$ ]] && SAN="IP:${IP}" || SAN="DNS:${IP}"
  (umask 077; openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 \
    -utf8 -subj "/CN=六维工作流平台" -addext "subjectAltName=${SAN},DNS:$(hostname)" \
    -keyout deploy/certs/server.key -out deploy/certs/server.crt 2>/dev/null)
  echo "已生成自签名 HTTPS 证书（${IP}）"
fi

# 证书本身是公开的，api 容器以 uid 1000 运行，需要读取它并随本机小助手下发；私钥保持仅 root 可读
chmod 755 deploy/certs && chmod 644 deploy/certs/server.crt

mkdir -p storage
# 容器内以 uid 1000 运行
[ "$(stat -c %u storage)" = 1000 ] || sudo chown 1000:1000 storage

# 小内存机器逐个构建，避免同时编译撑满内存
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 3000 ]; then
  for svc in worker-py api web; do $DOCKER compose build "$svc"; done
fi
$DOCKER compose up -d --build --remove-orphans
# nginx 配置是挂载文件，更新后需重启才会生效
$DOCKER compose restart nginx

if [ "$SITE_MODE" = public ]; then PORT=$(conf HTTPS_PORT); SCHEME=https DEFAULT=443; else PORT=$(conf HTTP_PORT); SCHEME=http DEFAULT=80; fi
PORT=${PORT:-$DEFAULT}
HOST=$(conf PUBLIC_HOST); HOST=${HOST:-$(hostname -I | awk '{print $1}')}
for _ in $(seq 60); do
  # 只检查本机服务是否就绪，自签名证书用 -k 跳过校验
  if curl -fsSk "${SCHEME}://127.0.0.1:${PORT}/api/health" 2>/dev/null; then
    echo; echo "部署完成：${SCHEME}://${HOST}$([ "$PORT" = "$DEFAULT" ] || echo ":$PORT")"
    exit 0
  fi
  sleep 2
done
echo "服务未在预期时间内就绪，查看日志：$DOCKER compose logs --tail=80 api"
exit 1
