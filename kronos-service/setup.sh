#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
VENDOR="$ROOT/vendor/Kronos"

if [ ! -d "$VENDOR/model" ]; then
  echo "→ 克隆 Kronos 仓库…"
  mkdir -p "$ROOT/vendor"
  git clone --depth 1 https://github.com/shiyu-coder/Kronos.git "$VENDOR"
fi

if [ ! -d "$ROOT/.venv" ]; then
  echo "→ 创建 Python 虚拟环境…"
  python3 -m venv "$ROOT/.venv"
fi

# shellcheck source=/dev/null
source "$ROOT/.venv/bin/activate"

# pip 使用 SOCKS 代理时需要 PySocks，但安装 PySocks 本身也会触发该依赖。
# 国内 PyPI 镜像通常无需代理，安装阶段临时取消代理环境变量。
pip_install() {
  env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY \
      -u http_proxy -u https_proxy -u all_proxy \
      pip "$@"
}

pip_install install -U pip
pip_install install -r "$ROOT/requirements.txt"

echo ""
echo "✓ Kronos 服务已就绪"
echo "  启动: cd kronos-service && source .venv/bin/activate && uvicorn app:app --host 127.0.0.1 --port 8788"
echo "  首次预测会从 Hugging Face 下载模型（约数百 MB），请耐心等待"
