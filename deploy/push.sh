#!/usr/bin/env bash
# 在开发电脑上运行（Windows 用 Git Bash）：把已提交的代码更新到服务器并重新部署。
#   ./deploy/push.sh <ssh 目标> <服务器目录>
#   例：./deploy/push.sh user@server /opt/archflow-studio
# 只发送 git 已提交的内容；升级前自动备份数据库；.env、storage、证书不会被改动。
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET=${1:?用法：deploy/push.sh <ssh 目标> <服务器目录>}
DIR=${2:?用法：deploy/push.sh <ssh 目标> <服务器目录>}
[[ $DIR =~ ^/[A-Za-z0-9._/-]+$ && $DIR != / ]] || { echo "服务器目录需为绝对路径，且只含字母、数字和 . _ - /"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "有未提交的改动，请先提交："; git status --short; exit 1; }

echo "部署 $(git log -1 --format='%h %s') 到 $TARGET"
git archive --format=tar.gz HEAD | ssh "$TARGET" "bash -c '
set -euo pipefail
DIR=$DIR
[ -f \"\$DIR/.env\" ] || { echo \"\$DIR 里没有 .env，首次部署请在服务器上运行 deploy/deploy.sh\"; exit 1; }
NEW=\$(mktemp -d); trap \"rm -rf \$NEW\" EXIT
tar xzf - -C \"\$NEW\"
cd \"\$DIR\"
DOCKER=docker; docker info >/dev/null 2>&1 || DOCKER=\"sudo docker\"
BK=\$HOME/archflow-backups; (umask 077; mkdir -p \"\$BK\")
F=\$BK/\$(date +%Y%m%d-%H%M%S).sql.gz
(umask 077; \$DOCKER compose exec -T postgres pg_dump -U archflow archflow </dev/null | gzip > \"\$F\")
echo \"数据库已备份到 \$F\"
rsync -a --delete --exclude=/.env --exclude=/storage --exclude=/deploy/certs --exclude=/backups \"\$NEW\"/ \"\$DIR\"/
bash deploy/deploy.sh
'"
