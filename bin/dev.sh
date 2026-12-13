#!/bin/bash
# 开发模式：后端 node --watch 自动重启 + 前端 Vite HMR，一个命令起两个。
# 前端入口 http://127.0.0.1:5273 ，Vite 把 /v1、/healthz 代理到本机后端（同一个 PORT）。
# 部署/容器里别用这个，那里跑的是 build 出来的 web/dist。
set -uo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PORT="${PORT:-8787}"
cd "${APP_DIR}" || exit 1

trap 'kill 0' EXIT INT TERM   # Ctrl-C 一次收掉两个进程

echo "===== dev 模式 ====="
echo "后端 http://127.0.0.1:${PORT}（node --watch，改后端代码自动重启）"
echo "前端 http://127.0.0.1:5273（Vite HMR，改 .vue 不用重新 build）"

PORT="${PORT}" node --env-file=.env --watch src/index.js &
PORT="${PORT}" npm --prefix web run dev
