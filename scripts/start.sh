#!/usr/bin/env bash
# 统一启动 bot + kronos + dashboard
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT/.run"
LOG_DIR="$RUN_DIR/logs"
PIDS=()
KRONOS_PID=""
CLEANED=0

mkdir -p "$LOG_DIR"

load_env() {
  if [[ -f "$ROOT/.env" ]]; then
    set -a
    # shellcheck source=/dev/null
    source "$ROOT/.env"
    set +a
  fi
}

log() {
  printf '[start] %s\n' "$*"
}

stop_pid() {
  local pid="$1"
  if kill -0 "$pid" 2>/dev/null; then
    pkill -P "$pid" 2>/dev/null || true
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "$CLEANED" == "1" ]]; then
    return
  fi
  CLEANED=1
  if ((${#PIDS[@]} == 0)); then
    return
  fi
  log "正在停止所有服务…"
  for pid in "${PIDS[@]}"; do
    stop_pid "$pid"
  done
  PIDS=()
  log "已停止"
}

trap cleanup EXIT INT TERM

wait_for_port() {
  local port="$1"
  local name="$2"
  local tries="${3:-90}"
  local i=0
  while ((i < tries)); do
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      log "$name 已就绪 (:$port)"
      return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  log "警告: $name (:$port) 启动超时，请查看 $LOG_DIR/"
  return 1
}

ensure_kronos() {
  cd "$ROOT/kronos-service"
  if [[ ! -d "vendor/Kronos/model" ]] || [[ ! -d ".venv" ]]; then
    log "首次运行，正在安装 Kronos 依赖（可能较慢）…"
    ./setup.sh
  elif [[ ! -x ".venv/bin/uvicorn" ]]; then
    log "Kronos 依赖不完整，正在补装…"
    ./setup.sh
  fi
}

start_kronos_bg() {
  if [[ "${KRONOS_ENABLED:-1}" == "0" ]]; then
    log "Kronos 已禁用 (KRONOS_ENABLED=0)"
    return
  fi

  ensure_kronos
  local uvicorn_bin="$ROOT/kronos-service/.venv/bin/uvicorn"
  if [[ ! -x "$uvicorn_bin" ]]; then
    log "警告: 未找到 $uvicorn_bin，跳过 Kronos"
    return
  fi

  local port="${KRONOS_PORT:-8788}"
  cd "$ROOT/kronos-service"
  "$uvicorn_bin" app:app --host 127.0.0.1 --port "$port" >>"$LOG_DIR/kronos.log" 2>&1 &
  local pid=$!
  PIDS+=("$pid")
  KRONOS_PID="$pid"
  log "Kronos   http://127.0.0.1:$port  (pid $pid)"
}

start_bot_bg() {
  cd "$ROOT/mm-bot"
  export WATCH_MODE="${WATCH_MODE:-1}"
  export DASHBOARD_PORT="${DASHBOARD_PORT:-8787}"
  export KRONOS_SERVICE_URL="${KRONOS_SERVICE_URL:-http://127.0.0.1:8788}"

  env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY \
      -u http_proxy -u https_proxy -u all_proxy \
      cargo run >>"$LOG_DIR/bot.log" 2>&1 &
  local pid=$!
  PIDS+=("$pid")
  log "MM Bot   http://127.0.0.1:${DASHBOARD_PORT}  (pid $pid)"
}

start_dashboard_bg() {
  cd "$ROOT/dashboard"
  if [[ ! -d node_modules ]]; then
    log "安装 dashboard 依赖…"
    npm install
  fi

  local port="${VITE_PORT:-5173}"
  npm run dev -- --host 127.0.0.1 --port "$port" >>"$LOG_DIR/dashboard.log" 2>&1 &
  local pid=$!
  PIDS+=("$pid")
  log "Dashboard http://127.0.0.1:$port  (pid $pid)"
}

print_banner() {
  local ui_port="${VITE_PORT:-5173}"
  local api_port="${DASHBOARD_PORT:-8787}"
  local kronos_port="${KRONOS_PORT:-8788}"
  cat <<EOF

========================================
  面板     http://127.0.0.1:$ui_port
  API/WS   http://127.0.0.1:$api_port
  Kronos   http://127.0.0.1:$kronos_port/health
  日志目录 $LOG_DIR/
  Ctrl+C 停止全部服务
========================================

EOF
}

start_all() {
  load_env
  log "启动全部服务…"

  start_kronos_bg
  start_bot_bg

  if [[ "${KRONOS_ENABLED:-1}" != "0" ]]; then
    wait_for_port "${KRONOS_PORT:-8788}" "Kronos" 60 || true
  fi
  wait_for_port "${DASHBOARD_PORT:-8787}" "MM Bot" 180 || true

  start_dashboard_bg
  wait_for_port "${VITE_PORT:-5173}" "Dashboard" 60 || true

  print_banner

  # bot / dashboard 退出则停止全部；Kronos 失败仅警告
  while ((${#PIDS[@]} > 0)); do
    for i in "${!PIDS[@]}"; do
      local pid="${PIDS[$i]}"
      if ! kill -0 "$pid" 2>/dev/null; then
        wait "$pid" 2>/dev/null || true
        if [[ -n "$KRONOS_PID" && "$pid" == "$KRONOS_PID" ]]; then
          log "Kronos 已退出，预测功能不可用（bot/dashboard 继续运行）"
          KRONOS_PID=""
          unset 'PIDS[i]'
        else
          log "服务 pid $pid 已退出，停止其余服务"
          exit 1
        fi
      fi
    done
    PIDS=("${PIDS[@]:-}")
    sleep 1
  done
}

start_one() {
  load_env
  case "$1" in
    bot)
      start_bot_bg
      wait_for_port "${DASHBOARD_PORT:-8787}" "MM Bot" 180 || true
      print_banner
      wait
      ;;
    dashboard)
      start_dashboard_bg
      wait_for_port "${VITE_PORT:-5173}" "Dashboard" 60 || true
      print_banner
      wait
      ;;
    kronos)
      start_kronos_bg
      wait_for_port "${KRONOS_PORT:-8788}" "Kronos" 60 || true
      print_banner
      wait
      ;;
    *)
      echo "未知服务: $1" >&2
      exit 1
      ;;
  esac
}

show_logs() {
  local target="${1:-all}"
  case "$target" in
    bot) tail -f "$LOG_DIR/bot.log" ;;
    dashboard) tail -f "$LOG_DIR/dashboard.log" ;;
    kronos) tail -f "$LOG_DIR/kronos.log" ;;
    all) tail -f "$LOG_DIR"/*.log ;;
    *)
      echo "用法: $0 logs [bot|dashboard|kronos|all]" >&2
      exit 1
      ;;
  esac
}

usage() {
  cat <<EOF
用法: $0 [命令]

命令:
  (无) / start / all   一键启动 bot + kronos + dashboard（默认）
  bot                  仅启动 mm-bot
  dashboard            仅启动 dashboard
  kronos               仅启动 Kronos 预测服务
  logs [服务名]        查看日志 (bot|dashboard|kronos|all)

环境变量 (.env):
  WATCH_MODE=1
  DASHBOARD_PORT=8787
  KRONOS_PORT=8788
  KRONOS_ENABLED=1       设为 0 可跳过 Kronos
  VITE_PORT=5173
EOF
}

cmd="${1:-start}"
case "$cmd" in
  "" | start | all) start_all ;;
  bot | dashboard | kronos) start_one "$cmd" ;;
  logs) show_logs "${2:-all}" ;;
  help | -h | --help) usage ;;
  *)
    echo "未知命令: $cmd" >&2
    usage
    exit 1
    ;;
esac
