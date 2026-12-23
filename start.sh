#!/usr/bin/env bash
# 跨平台（macOS / Linux）启动脚本，行为对齐 start.ps1：
# 生成 .env → 创建 data/ → 必要时安装依赖 → 构建前端 → 启动服务（默认 3100）。
set -euo pipefail
cd "$(dirname "$0")"

NO_BUILD=0
REINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --no-build) NO_BUILD=1 ;;
    --reinstall) REINSTALL=1 ;;
    -h|--help)
      echo "用法: ./start.sh [--no-build] [--reinstall]"
      exit 0
      ;;
    *)
      echo "未知参数: $arg" >&2
      exit 1
      ;;
  esac
done

if [ ! -f .env ]; then
  cp .env.example .env
  echo '[init] 已生成 .env（默认 AI_ENABLED=0，纯规则可玩；填入模型后再改 1）'
fi
mkdir -p data

if [ "$REINSTALL" = "1" ] || [ ! -d server/node_modules ]; then
  echo '[init] 安装服务端依赖...'
  (cd server && npm install --no-audit --no-fund)
fi
if [ "$NO_BUILD" = "0" ]; then
  if [ "$REINSTALL" = "1" ] || [ ! -d web/node_modules ]; then
    echo '[init] 安装前端依赖...'
    (cd web && npm install --no-audit --no-fund)
  fi
  echo '[init] 构建单页 HTML 到 web/dist...'
  (cd web && npm run build)
fi

PORT="${PORT:-3100}"
echo
echo '=============================================='
echo '  仙途自衍 已启动'
echo "  浏览器打开：http://localhost:$PORT"
echo '  AI 默认关闭：只用规则引擎与固定 21 条奇遇池'
echo '  配置多模型：编辑项目根目录 .env，然后重启本脚本'
echo '=============================================='
echo

cd server && npm run dev
