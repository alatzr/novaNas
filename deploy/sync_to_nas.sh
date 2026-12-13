#!/usr/bin/env bash
# NovaNAS PC -> Phone NAS Sync & Deploy Helper (deploy/sync_to_nas.sh)
# Builds modular frontend assets locally on PC, validates backend/frontend syntax,
# syncs code artifacts cleanly to the phone NAS (excluding all runtime secrets/data),
# and optionally triggers remote deploy/safe_deploy.sh.
#
# Environment Variables (all optional; safe LAN defaults, zero secrets hardcoded):
#   NAS_HOST       Target phone NAS LAN IP or SSH host alias (default: 192.168.1.222)
#   NAS_PORT       Termux SSH port (default: 8022)
#   NAS_USER       Optional SSH username (omit to use ~/.ssh/config or current user)
#   NAS_DIR        Remote NovaNAS directory (default: ~/novanas)
#   DEPLOY_ACTOR   Commit actor tag on phone nas-live branch (default: pc-agy)
#   DEPLOY_MSG     Commit message for safe_deploy.sh (default: sync from pc)
#
# Usage:
#   bash deploy/sync_to_nas.sh --msg "feat: modular backend + frontend"
#   bash deploy/sync_to_nas.sh --dry-run
#   bash deploy/sync_to_nas.sh --no-deploy --skip-build
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

NAS_HOST="${NAS_HOST:-192.168.1.222}"
NAS_PORT="${NAS_PORT:-8022}"
NAS_USER="${NAS_USER:-}"
NAS_DIR="${NAS_DIR:-~/novanas}"
DEPLOY_ACTOR="${DEPLOY_ACTOR:-pc-agy}"
DEPLOY_MSG="${DEPLOY_MSG:-sync from pc}"

DRY_RUN=0
SKIP_BUILD=0
SKIP_CHECK=0
NO_DEPLOY=0
FORCE_SYNC=0

while [ $# -gt 0 ]; do
  case "$1" in
    --host) NAS_HOST="${2:?missing host}"; shift 2 ;;
    --port|-p) NAS_PORT="${2:?missing port}"; shift 2 ;;
    --user|-u) NAS_USER="${2:?missing user}"; shift 2 ;;
    --dir) NAS_DIR="${2:?missing remote dir}"; shift 2 ;;
    --actor) DEPLOY_ACTOR="${2:?missing actor}"; shift 2 ;;
    --msg|-m) DEPLOY_MSG="${2:?missing message}"; shift 2 ;;
    --dry-run|-n) DRY_RUN=1; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --skip-check) SKIP_CHECK=1; shift ;;
    --no-deploy) NO_DEPLOY=1; shift ;;
    --force) FORCE_SYNC=1; shift ;;
    --help|-h)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

SSH_TARGET="$NAS_HOST"
if [ -n "$NAS_USER" ]; then
  SSH_TARGET="${NAS_USER}@${NAS_HOST}"
fi
SSH_OPTS=(-p "$NAS_PORT" -o BatchMode=yes -o ConnectTimeout=8)

cd "$REPO_DIR"

# 1. Build frontend locally (phone NAS never runs Node builds)
if [ "$SKIP_BUILD" -eq 0 ] && [ -f "$REPO_DIR/frontend/build.mjs" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "ERROR: node is required to build frontend assets locally." >&2
    exit 1
  fi
  echo "[sync] Building frontend assets via frontend/build.mjs..."
  node "$REPO_DIR/frontend/build.mjs"
fi

# 2. Local preflight check before touching remote
if [ "$SKIP_CHECK" -eq 0 ]; then
  echo "[sync] Running local preflight checks..."
  bash "$REPO_DIR/deploy/safe_deploy.sh" --check-only
fi

# 3. Dual-AI Anti-Overwrite Guard ([PC-AGY] <-> [NAS-AI])
echo "[sync] Inspecting remote handoff state on ${SSH_TARGET}:${NAS_PORT} (${NAS_DIR})..."
REMOTE_STATUS="$(ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "cd $NAS_DIR && git log -n 3 --oneline 2>/dev/null || true; echo '---STATUS---'; git status -s 2>/dev/null || true")"
echo "$REMOTE_STATUS"

if [ "$FORCE_SYNC" -eq 0 ]; then
  if echo "$REMOTE_STATUS" | grep -q '\[nas-ai\]' || [ -n "$(echo "$REMOTE_STATUS" | awk '/---STATUS---/{flag=1;next}flag')" ]; then
    echo "[sync] WARNING: Remote phone NAS has recent [nas-ai] commits or uncommitted changes." >&2
    echo "[sync] Pull remote edits into local novanas/ first, or re-run with --force once merged." >&2
    if [ "$DRY_RUN" -eq 0 ]; then
      exit 3
    fi
  fi
fi

# 4. Sync code directories & files (strictly excluding runtime secrets, user data, caches, and .git)
SYNC_ITEMS=(
  "server.py"
  "safe_deploy.sh"
  "backend"
  "static"
  "deploy"
  "docs"
  "tests"
  "pc-agent"
  "DEV_HANDOFF.md"
)
# Also include top-level domain Python/JS runtime modules still imported by backend/services
for f in \
  agent_engine.py anime_hub.py archive_tools.py drama_client.py \
  fitness_manager.py fun_features.py image_studio.py life_tools.py \
  media_jobs.py ncm_client.py proxy_manager.py \
  drama_api_server.js source_module_host.js source_module_worker.js venera_runner.mjs; do
  [ -f "$REPO_DIR/$f" ] && SYNC_ITEMS+=("$f")
done

EXCLUDES=(
  ".git/"
  "__pycache__/"
  "*.py[cod]"
  "*.log"
  "*.bak"
  "*.bak-*"
  "*.tmp"
  ".env"
  ".env.*"
  "config.json"
  "*_config.json"
  "*_data.json"
  "*_history.json"
  "*_meta.json"
  "*_sources.json"
  "*_favs.json"
  "*_progress.json"
  "*_userdata.json"
  "*_state.json"
  "notes.json"
  "wol_devices.json"
  "known_devices.json"
  "ai_mcp.json"
  "cf_tunnel_token"
  "rootctl_token.txt"
  "*cookies*.txt"
  "*cookie*.txt"
  "thumbs/"
  "clipboard_tmp/"
  "imgstudio_tmp/"
  "agent_workspace/"
  "venera_sources/"
  "venera_data/"
  "venera_rt/"
  "static/wallpapers/"
  ".deploy_lock"
  ".last_good_rev"
)

if command -v rsync >/dev/null 2>&1 && ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "command -v rsync >/dev/null 2>&1"; then
  RSYNC_ARGS=(-avz --checksum -e "ssh -p ${NAS_PORT} -o BatchMode=yes -o ConnectTimeout=8")
  [ "$DRY_RUN" -eq 1 ] && RSYNC_ARGS+=(--dry-run)
  for ex in "${EXCLUDES[@]}"; do
    RSYNC_ARGS+=(--exclude="$ex")
  done
  EXISTING_ITEMS=()
  for item in "${SYNC_ITEMS[@]}"; do
    [ -e "$REPO_DIR/$item" ] && EXISTING_ITEMS+=("$item")
  done
  echo "[sync] Syncing ${#EXISTING_ITEMS[@]} items via rsync..."
  rsync "${RSYNC_ARGS[@]}" "${EXISTING_ITEMS[@]}" "${SSH_TARGET}:${NAS_DIR}/"
else
  echo "[sync] rsync unavailable on host/remote; using tar-over-SSH..."
  TAR_EXCLUDES=()
  for ex in "${EXCLUDES[@]}"; do
    TAR_EXCLUDES+=(--exclude="$ex")
  done
  EXISTING_ITEMS=()
  for item in "${SYNC_ITEMS[@]}"; do
    [ -e "$REPO_DIR/$item" ] && EXISTING_ITEMS+=("$item")
  done
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[sync] (dry-run) Would archive and extract: ${EXISTING_ITEMS[*]}"
  else
    tar -cf - "${TAR_EXCLUDES[@]}" "${EXISTING_ITEMS[@]}" \
      | ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "mkdir -p $NAS_DIR && tar -xf - -C $NAS_DIR"
  fi
fi

# 5. Trigger remote safe_deploy (skip frontend build check since frontend/ source stays on PC)
if [ "$DRY_RUN" -eq 1 ]; then
  echo "[sync] Dry-run complete. Remote deploy skipped."
  exit 0
fi

if [ "$NO_DEPLOY" -eq 1 ]; then
  echo "[sync] Sync complete (--no-deploy set; remote server not restarted)."
  exit 0
fi

echo "[sync] Running remote deploy/safe_deploy.sh on ${SSH_TARGET}..."
ssh "${SSH_OPTS[@]}" "$SSH_TARGET" \
  "bash $NAS_DIR/deploy/safe_deploy.sh --actor $(printf '%q' "$DEPLOY_ACTOR") --msg $(printf '%q' "$DEPLOY_MSG") --skip-frontend-check"
echo "[sync] Sync & remote safe deploy completed cleanly."
