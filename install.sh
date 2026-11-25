#!/usr/bin/env bash
# NovaNAS Universal One-Click Installer (Android Termux & Linux Cloud Server / VPS)
set -e

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
NCM_DIR="$HOME/ncm-api"

echo "=========================================="
echo "  NovaNAS 一键部署脚本 (Termux / Linux VPS)"
echo "=========================================="

IS_TERMUX=0
if [ -d "/data/data/com.termux/files/usr" ]; then
  IS_TERMUX=1
  echo "[INFO] 检测到环境：Android Termux"
  pkg update -y
  pkg install -y python nodejs ffmpeg git openssh curl
  termux-setup-storage || true
else
  echo "[INFO] 检测到环境：Linux 服务器 / PC"
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update -y
    sudo apt-get install -y python3 python3-pip nodejs npm ffmpeg git curl iputils-ping
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y python3 python3-pip nodejs npm ffmpeg git curl iputils
  fi
fi

echo "[1/4] 安装 Python 依赖 (yt-dlp, curl_cffi, pycryptodomex, Pillow)..."
PIP_FLAGS=""
if [ "$IS_TERMUX" -eq 0 ]; then
  PIP_FLAGS="--break-system-packages"
fi
python3 -m pip install --upgrade $PIP_FLAGS yt-dlp curl_cffi pycryptodomex Pillow || \
  python3 -m pip install --upgrade yt-dlp curl_cffi pycryptodomex Pillow

echo "[2/4] 安装本地网易云音乐 API (@neteasecloudmusicapienhanced/api)..."
mkdir -p "$NCM_DIR"
cd "$NCM_DIR"
[ -f package.json ] || npm init -y >/dev/null 2>&1
npm install @neteasecloudmusicapienhanced/api --registry=https://registry.npmmirror.com --no-audit --no-fund

cat > "$NCM_DIR/start.js" <<'JS'
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.HOST = "127.0.0.1";
process.env.PORT = "3000";
const tokPath = path.resolve(os.tmpdir(), "anonymous_token");
if (!fs.existsSync(tokPath)) fs.writeFileSync(tokPath, "", "utf-8");
const generateConfig = require("@neteasecloudmusicapienhanced/api/generateConfig");
const { serveNcmApi } = require("@neteasecloudmusicapienhanced/api/server");
(async () => {
  try { await generateConfig(); } catch (e) { console.warn("[WARN] generateConfig:", e.message); }
  await serveNcmApi({ checkVersion: false, port: 3000, host: "127.0.0.1" });
})();
JS

echo "[3/4] 初始化数据目录..."
if [ "$IS_TERMUX" -eq 1 ]; then
  DATA_DIR="${NOVANAS_ROOT:-/sdcard/NAS}"
else
  DATA_DIR="${NOVANAS_ROOT:-$HOME/NovaNAS_Data}"
fi
mkdir -p "$DATA_DIR"/{Movies,Music,Photos,Comics,Games,Documents}

echo "[4/4] 启动网易云 API (3000) 与 NovaNAS 主服务 (8888)..."
if ! pgrep -f "ncm-api/[s]tart.js" >/dev/null 2>&1; then
  nohup node "$NCM_DIR/start.js" > "$NCM_DIR/ncm.log" 2>&1 </dev/null &
fi
if ! pgrep -f "novanas/[s]erver.py" >/dev/null 2>&1 && ! pgrep -f "[s]erver.py" >/dev/null 2>&1; then
  cd "$REPO_DIR"
  NOVANAS_ROOT="$DATA_DIR" nohup python3 "$REPO_DIR/server.py" > "$REPO_DIR/server.log" 2>&1 </dev/null &
fi

sleep 2
echo ""
echo "✅ NovaNAS 部署完成！"
echo "   数据目录：$DATA_DIR"
echo "   访问地址：http://127.0.0.1:8888 （默认初始密码：novanas，登录后请第一时间修改）"
echo "   网易云 API：http://127.0.0.1:3000"
