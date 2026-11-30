#!/usr/bin/env bash
# NovaNAS Safe Deploy & Auto-Rollback Script
# Used by BOTH PC Antigravity (pc-agy) and Phone Built-in AI Assistant (nas-ai).
#
# Usage:
#   ./safe_deploy.sh --actor nas-ai --msg "feat: ..." [--async]
#   ./safe_deploy.sh --actor pc-agy --msg "fix: ..."
#   ./safe_deploy.sh --check-only
#   ./safe_deploy.sh --rollback
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_FILE="$REPO_DIR/safe_deploy.log"
SERVER_LOG="$HOME/novanas.log"
LOCK_DIR="$REPO_DIR/.deploy_lock"
LAST_GOOD_FILE="$REPO_DIR/.last_good_rev"
HEALTH_URL="http://127.0.0.1:8888/"

ACTOR="nas-ai"
MSG="update via safe_deploy"
ASYNC_MODE=0
CHECK_ONLY=0
ROLLBACK_MODE=0
NO_COMMIT=0

while [ $# -gt 0 ]; do
  case "$1" in
    --actor) ACTOR="${2:-nas-ai}"; shift 2 ;;
    --msg|-m) MSG="${2:-update}"; shift 2 ;;
    --async) ASYNC_MODE=1; shift ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --rollback) ROLLBACK_MODE=1; shift ;;
    --no-commit) NO_COMMIT=1; shift ;;
    --internal-watchdog)
      # Internal entrypoint launched detached via setsid
      shift
      WD_PREV="${1:-}"
      WD_DELAY="${2:-0}"
      WD_NEW="${3:-}"
      exec >>"$LOG_FILE" 2>&1
      echo "[$(date '+%F %T')] [watchdog] started (delay=${WD_DELAY}s prev=${WD_PREV:0:8} new=${WD_NEW:0:8})"
      if [ "$WD_DELAY" != "0" ]; then
        sleep "$WD_DELAY"
      fi

      stop_server() {
        local pids
        pids=$(ps -ef | awk '/novanas\/server\.py/ && !/awk/ {print $2}')
        if [ -n "$pids" ]; then
          kill $pids 2>/dev/null || true
          for _ in 1 2 3 4 5 6; do
            pids=$(ps -ef | awk '/novanas\/server\.py/ && !/awk/ {print $2}')
            [ -z "$pids" ] && break
            sleep 0.5
          done
          pids=$(ps -ef | awk '/novanas\/server\.py/ && !/awk/ {print $2}')
          [ -n "$pids" ] && kill -9 $pids 2>/dev/null || true
        fi
      }

      start_server() {
        nohup python3 "$REPO_DIR/server.py" >"$SERVER_LOG" 2>&1 </dev/null &
      }

      wait_healthy() {
        local code=""
        for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
          sleep 0.7
          code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 2 "$HEALTH_URL" 2>/dev/null || true)
          if [ "$code" = "200" ]; then
            return 0
          fi
        done
        return 1
      }

      stop_server
      start_server

      if wait_healthy; then
        echo "[$(date '+%F %T')] [watchdog] HEALTH OK (HTTP 200 on :8888, rev=${WD_NEW:0:8})"
        [ -n "$WD_NEW" ] && echo "$WD_NEW" >"$LAST_GOOD_FILE"
        rmdir "$LOCK_DIR" 2>/dev/null || true
        exit 0
      fi

      echo "[$(date '+%F %T')] [watchdog] ERROR: new server failed health check! Tail of novanas.log:"
      tail -n 25 "$SERVER_LOG" || true

      if [ -n "$WD_PREV" ] && [ "$WD_PREV" != "$WD_NEW" ]; then
        echo "[$(date '+%F %T')] [watchdog] AUTO-ROLLBACK to ${WD_PREV:0:8} ..."
        cd "$REPO_DIR"
        git reset --hard "$WD_PREV"
        stop_server
        start_server
        if wait_healthy; then
          echo "[$(date '+%F %T')] [watchdog] AUTO-ROLLBACK SUCCEEDED (restored ${WD_PREV:0:8})"
        else
          echo "[$(date '+%F %T')] [watchdog] CRITICAL: rollback server also failed health check!"
        fi
      fi
      rmdir "$LOCK_DIR" 2>/dev/null || true
      exit 1
      ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

cd "$REPO_DIR"

preflight_check() {
  echo "[check] Python syntax check..."
  local py_files=()
  for f in "$REPO_DIR"/*.py; do
    [ -f "$f" ] && py_files+=("$f")
  done
  if [ ${#py_files[@]} -gt 0 ]; then
    python3 -m py_compile "${py_files[@]}"
  fi

  echo "[check] Python module import smoke test..."
  python3 - "$REPO_DIR" << 'PYEOF'
import sys, importlib
sys.path.insert(0, sys.argv[1])
for mod in ("anime_hub", "fun_features", "life_tools", "proxy_manager", "ncm_client", "agent_engine"):
    try:
        importlib.import_module(mod)
    except ModuleNotFoundError as e:
        if e.name == mod:
            continue
        raise
print("[check] Module imports OK")
PYEOF

  if command -v node >/dev/null 2>&1; then
    for jf in "$REPO_DIR/static/app.js" "$REPO_DIR/static/tv.js"; do
      if [ -f "$jf" ]; then
        echo "[check] JS syntax check: $(basename "$jf")..."
        node --check "$jf"
      fi
    done
  fi
  echo "[check] All preflight checks PASSED."
}

if [ "$ROLLBACK_MODE" -eq 1 ]; then
  if [ ! -d "$REPO_DIR/.git" ]; then
    echo "ERROR: $REPO_DIR is not a git repo" >&2
    exit 1
  fi
  TARGET_REV=""
  if [ -f "$LAST_GOOD_FILE" ]; then
    TARGET_REV="$(cat "$LAST_GOOD_FILE" | tr -d '[:space:]')"
  fi
  CUR_REV="$(git rev-parse HEAD)"
  if [ -z "$TARGET_REV" ] || [ "$TARGET_REV" = "$CUR_REV" ]; then
    TARGET_REV="$(git rev-parse HEAD~1)"
  fi
  echo "[rollback] Resetting $CUR_REV -> $TARGET_REV ..."
  git reset --hard "$TARGET_REV"
  preflight_check
  mkdir "$LOCK_DIR" 2>/dev/null || true
  if [ "$ASYNC_MODE" -eq 1 ]; then
    setsid bash "$0" --internal-watchdog "$TARGET_REV" "1.5" "$TARGET_REV" >/dev/null 2>&1 </dev/null &
    echo "[rollback] Scheduled async restart to ${TARGET_REV:0:8}."
  else
    bash "$0" --internal-watchdog "$TARGET_REV" "0" "$TARGET_REV"
    echo "[rollback] Completed and verified healthy at ${TARGET_REV:0:8}."
  fi
  exit 0
fi

# 1. Always run preflight syntax & import check BEFORE touching git or running server
preflight_check
if [ "$CHECK_ONLY" -eq 1 ]; then
  exit 0
fi

# 2. Acquire deploy lock (auto-clear stale lock > 120s)
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  if [ -d "$LOCK_DIR" ]; then
    NOW_TS=$(date +%s)
    LOCK_TS=$(stat -c %Y "$LOCK_DIR" 2>/dev/null || echo "$NOW_TS")
    if [ $((NOW_TS - LOCK_TS)) -gt 120 ]; then
      rmdir "$LOCK_DIR" 2>/dev/null || true
      mkdir "$LOCK_DIR"
    else
      echo "ERROR: Another deployment is in progress ($LOCK_DIR)" >&2
      exit 1
    fi
  fi
fi

# 3. Record previous good revision & commit current snapshot on phone git repo
PREV_REV=""
NEW_REV=""
if [ -d "$REPO_DIR/.git" ]; then
  PREV_REV="$(git rev-parse HEAD 2>/dev/null || true)"
  if [ -n "$PREV_REV" ] && [ ! -f "$LAST_GOOD_FILE" ]; then
    echo "$PREV_REV" >"$LAST_GOOD_FILE"
  fi
  if [ "$NO_COMMIT" -eq 0 ]; then
    if [ -n "$(git status --porcelain)" ]; then
      git add -A
      git commit -m "[$ACTOR] $MSG" >/dev/null
      echo "[git] Committed: [$ACTOR] $MSG ($(git rev-parse --short HEAD))"
    else
      echo "[git] Working tree clean (no new commit needed)."
    fi
  fi
  NEW_REV="$(git rev-parse HEAD 2>/dev/null || true)"
fi

# 4. Launch detached watchdog restart
if [ "$ASYNC_MODE" -eq 1 ]; then
  setsid bash "$0" --internal-watchdog "$PREV_REV" "1.5" "$NEW_REV" >/dev/null 2>&1 </dev/null &
  echo "[deploy] Preflight OK & snapshot saved (${NEW_REV:0:8}). Detached watchdog will restart server in 1.5s (auto-rollback to ${PREV_REV:0:8} on failure)."
  echo "[deploy] Check log later: tail -n 20 $LOG_FILE"
else
  if bash "$0" --internal-watchdog "$PREV_REV" "0" "$NEW_REV"; then
    echo "[deploy] SUCCESS: NovaNAS restarted cleanly at ${NEW_REV:0:8} (HTTP 200)."
  else
    echo "[deploy] FAILED: server did not pass health check (see $LOG_FILE; auto-rollback attempted)." >&2
    exit 1
  fi
fi
