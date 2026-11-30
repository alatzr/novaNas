#!/data/data/com.termux/files/usr/bin/bash
NAS_DIR="/sdcard/NAS"
OPENLIST_DATA="$HOME/openlist_data"
ALPINE_DIR="$HOME/alpine"
NOVANAS_DIR="$HOME/novanas"

mkdir -p "$NAS_DIR/Movies" "$NAS_DIR/Photos" "$NAS_DIR/Downloads/.incomplete" "$NAS_DIR/Files" "$OPENLIST_DATA"

start_sshd() {
  if ! pgrep -x sshd >/dev/null 2>&1; then
    sshd
    echo "[OK] SSH/SFTP started on port 8022"
  else
    echo "[INFO] SSH/SFTP already running on port 8022"
  fi
}

start_novanas() {
  command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock >/dev/null 2>&1 || true
  if ! pgrep -f "novanas/[s]erver.py" >/dev/null 2>&1; then
    nohup python3 "$NOVANAS_DIR/server.py" >"$HOME/novanas.log" 2>&1 &
    echo "[OK] NovaNAS Portal started on port 8888"
  else
    echo "[INFO] NovaNAS Portal already running on port 8888"
  fi
  if [ -f "$HOME/ncm-api/start.js" ] && ! pgrep -f "ncm-api/[s]tart.js" >/dev/null 2>&1; then
    nohup node "$HOME/ncm-api/start.js" >"$HOME/ncm-api/ncm.log" 2>&1 </dev/null &
    echo "[OK] NetEase Music API started on port 3000"
  fi
  if [ -f "$HOME/drama-api/start.js" ] && ! pgrep -f "drama-api/[s]tart.js" >/dev/null 2>&1; then
    nohup node "$HOME/drama-api/start.js" >"$HOME/drama-api/drama.log" 2>&1 </dev/null &
    echo "[OK] Short Drama API started on port 3001"
  fi
}

stop_novanas() {
  pkill -f "novanas/[s]erver.py" 2>/dev/null && echo "[OK] NovaNAS stopped" || echo "[INFO] NovaNAS not running"
}

start_openlist() {
  if ! pgrep -x openlist >/dev/null 2>&1; then
    nohup openlist server --data "$OPENLIST_DATA" >"$HOME/openlist.log" 2>&1 &
    echo "[OK] OpenList started on port 5244"
  else
    echo "[INFO] OpenList already running on port 5244"
  fi
}

stop_openlist() {
  pkill -x openlist 2>/dev/null && echo "[OK] OpenList stopped" || echo "[INFO] OpenList not running"
}

sync_qbittorrent_ip() {
  local lan_ip
  lan_ip=$(python3 -c "import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.connect(('223.5.5.5',80)); print(s.getsockname()[0]); s.close()" 2>/dev/null || true)
  local cfg="$ALPINE_DIR/root/.config/qBittorrent/qBittorrent.conf"
  if [ -n "$lan_ip" ] && [ -f "$cfg" ]; then
    python3 - "$cfg" "$lan_ip" << 'PYEOF'
import sys, re
p, ip = sys.argv[1], sys.argv[2]
txt = open(p, encoding="utf-8", errors="ignore").read()
line = "Session\\InterfaceAddress=" + ip
if re.search(r"^Session\\InterfaceAddress=", txt, re.M):
    txt = re.sub(r"^Session\\InterfaceAddress=.*$", lambda m: line, txt, flags=re.M)
elif "[BitTorrent]" in txt:
    txt = txt.replace("[BitTorrent]\n", "[BitTorrent]\n" + line + "\n", 1)
open(p, "w", encoding="utf-8").write(txt)
PYEOF
  fi
}

start_qbittorrent() {
  if ! pgrep -f "/usr/bin/[q]bittorrent-nox" >/dev/null 2>&1; then
    sync_qbittorrent_ip
    (
      unset LD_PRELOAD
      nohup proot --link2symlink -0 -r "$ALPINE_DIR" -b /dev -b /proc -b /sys -b /sdcard:/sdcard -w /root \
        /usr/bin/env -i HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
        /usr/bin/qbittorrent-nox --webui-port=8080 >"$HOME/qbittorrent.log" 2>&1 &
    )
    echo "[OK] qBittorrent started on port 8080"
  else
    echo "[INFO] qBittorrent already running on port 8080"
  fi
}

stop_qbittorrent() {
  if pkill -f "/usr/bin/[q]bittorrent-nox" 2>/dev/null; then
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -f "/usr/bin/[q]bittorrent-nox" >/dev/null 2>&1 || break
      sleep 0.5
    done
    echo "[OK] qBittorrent stopped"
  else
    echo "[INFO] qBittorrent not running"
  fi
}

start_minidlna() {
  local extra="$1"
  if ! pgrep -f "/usr/sbin/[m]inidlnad" >/dev/null 2>&1; then
    (
      unset LD_PRELOAD
      nohup proot --link2symlink -0 -r "$ALPINE_DIR" -b /dev -b /proc -b /sys -b /sdcard:/sdcard -w /root \
        /usr/bin/env -i HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
        /usr/sbin/minidlnad -S $extra -f /etc/minidlna.conf >"$HOME/minidlna.log" 2>&1 &
    )
    echo "[OK] MiniDLNA started on port 8200"
  else
    echo "[INFO] MiniDLNA already running on port 8200"
  fi
}

stop_minidlna() {
  pkill -f "/usr/sbin/[m]inidlnad" 2>/dev/null && echo "[OK] MiniDLNA stopped" || echo "[INFO] MiniDLNA not running"
}

start_cloudflared() {
  local tok_file="$HOME/novanas/cf_tunnel_token"
  if [ ! -s "$tok_file" ]; then
    echo "[INFO] Cloudflare Tunnel token not configured"
    return
  fi
  if ! pgrep -x cloudflared >/dev/null 2>&1; then
    local tok
    tok=$(tr -d '\r\n ' < "$tok_file")
    nohup cloudflared tunnel --no-autoupdate --edge-ip-version 4 --protocol http2 run --token "$tok" >"$HOME/cloudflared.log" 2>&1 </dev/null &
    echo "[OK] Cloudflare Tunnel started"
  else
    echo "[INFO] Cloudflare Tunnel already running"
  fi
}

stop_cloudflared() {
  if pkill -x cloudflared 2>/dev/null; then
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -x cloudflared >/dev/null 2>&1 || break
      sleep 0.5
    done
    echo "[OK] Cloudflare Tunnel stopped"
  else
    echo "[INFO] Cloudflare Tunnel not running"
  fi
}


start_mihomo() {
  if [ ! -x "$HOME/mihomo/mihomo" ] || [ ! -f "$HOME/mihomo/config.yaml" ]; then
    echo "[INFO] Mihomo binary or config not found"
    return
  fi
  if ! pgrep -x mihomo >/dev/null 2>&1; then
    nohup "$HOME/mihomo/mihomo" -d "$HOME/mihomo" >"$HOME/mihomo.log" 2>&1 </dev/null &
    echo "[OK] Mihomo proxy started on port 7890"
  else
    echo "[INFO] Mihomo proxy already running on port 7890"
  fi
}

stop_mihomo() {
  if pkill -x mihomo 2>/dev/null; then
    for _ in 1 2 3 4 5 6; do
      pgrep -x mihomo >/dev/null 2>&1 || break
      sleep 0.4
    done
    echo "[OK] Mihomo proxy stopped"
  else
    echo "[INFO] Mihomo proxy not running"
  fi
}

start_all() {
  command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock 2>/dev/null || true
  start_sshd
  start_novanas
  start_openlist
  start_qbittorrent
  start_minidlna ""
  start_cloudflared
  start_mihomo
}

stop_all() {
  stop_mihomo
  stop_cloudflared
  stop_minidlna
  stop_qbittorrent
  stop_openlist
  stop_novanas
  pkill -x sshd 2>/dev/null && echo "[OK] SSH/SFTP stopped" || echo "[INFO] SSH/SFTP not running"
}

status_all() {
  echo "=== NovaNAS Service Status ==="
  pgrep -af "novanas/[s]erver.py" || echo "novanas: stopped"
  pgrep -a openlist || echo "openlist: stopped"
  pgrep -af "/usr/bin/[q]bittorrent-nox" || echo "qbittorrent: stopped"
  pgrep -af "/usr/sbin/[m]inidlnad" || echo "minidlna: stopped"
  pgrep -a cloudflared || echo "cloudflared: stopped"
  pgrep -a mihomo || echo "mihomo: stopped"
  pgrep -a sshd || echo "sshd: stopped"
}

case "$1" in
  start) start_all ;;
  stop) stop_all ;;
  restart) stop_all; sleep 1; start_all ;;
  status) status_all ;;
  svc)
    SVC="$2"
    ACT="$3"
    case "$SVC" in
      openlist)
        case "$ACT" in
          start) start_openlist ;;
          stop) stop_openlist ;;
          restart) stop_openlist; sleep 1; start_openlist ;;
        esac
        ;;
      qbittorrent)
        case "$ACT" in
          start) start_qbittorrent ;;
          stop) stop_qbittorrent ;;
          restart) stop_qbittorrent; sleep 1; start_qbittorrent ;;
        esac
        ;;
      minidlna)
        case "$ACT" in
          start) start_minidlna "" ;;
          stop) stop_minidlna ;;
          restart) stop_minidlna; sleep 1; start_minidlna "" ;;
          rescan) stop_minidlna; sleep 1; start_minidlna "-R" ;;
        esac
        ;;
      mihomo)
        case "$ACT" in
          start) start_mihomo ;;
          stop) stop_mihomo ;;
          restart) stop_mihomo; sleep 0.6; start_mihomo ;;
        esac
        ;;
      cloudflared)
        case "$ACT" in
          start) start_cloudflared ;;
          stop) stop_cloudflared ;;
          restart) stop_cloudflared; sleep 1; start_cloudflared ;;
        esac
        ;;
      *) echo "Unknown service: $SVC"; exit 1 ;;
    esac
    ;;
  *) echo "Usage: $0 {start|stop|restart|status|svc <name> <action>}" ;;
esac
