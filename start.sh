#!/usr/bin/env bash
# SuitLab one-click launcher for macOS / Linux.
set -e
cd "$(dirname "$0")"

echo
echo "  SuitLab - 单套做墩训练器"
echo "  ------------------------------------"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "  [X] 未找到 Node.js，请先安装 LTS 版本：https://nodejs.org/"
  exit 1
fi
echo "  [1/3] Node.js $(node -v)"

if [ -f "node_modules/vite/package.json" ]; then
  echo "  [2/3] 依赖已就绪"
else
  echo "  [2/3] 首次运行，正在安装依赖..."
  npm install --no-audit --no-fund
fi

echo "  [3/3] 启动开发服务器 http://127.0.0.1:5173（Ctrl+C 停止）"
echo
exec npm run dev -- --open
