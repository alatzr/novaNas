#!/usr/bin/env python3
"""
NovaNAS PC Remote Agent (Fedora / Linux GNOME Wayland)
Lightweight zero-dependency HTTP daemon with X-Agent-Token auth.
Provides: live telemetry, power control (lock/suspend/reboot/shutdown),
PipeWire volume/mute (wpctl), URL open (xdg-open), Wayland clipboard (wl-copy),
and guarded shell execution.
"""

import json
import os
import platform
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = os.environ.get("PC_AGENT_HOST", "0.0.0.0")
PORT = int(os.environ.get("PC_AGENT_PORT", "9876"))
STATE_DIR = os.path.expanduser("~/.local/share/novanas-agent")
TOKEN_FILE = os.path.join(STATE_DIR, "token")
NAS_URL_FILE = os.path.join(STATE_DIR, "nas_url")


def ensure_token() -> str:
    os.makedirs(STATE_DIR, exist_ok=True)
    if os.path.isfile(TOKEN_FILE):
        tok = open(TOKEN_FILE, "r", encoding="utf-8").read().strip()
        if len(tok) >= 16:
            return tok
    tok = secrets.token_urlsafe(32)
    with open(TOKEN_FILE, "w", encoding="utf-8") as f:
        f.write(tok + "\n")
    os.chmod(TOKEN_FILE, 0o600)
    return tok


AGENT_TOKEN = os.environ.get("PC_AGENT_TOKEN") or ensure_token()
_prev_cpu = None

import sys
_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)
try:
    import pc_cast as _pc_cast_mod
except Exception as _cast_err:
    print(f"[NovaNAS PC Agent] pc_cast unavailable: {_cast_err}", flush=True)
    _pc_cast_mod = None


def _get_cast():
    if _pc_cast_mod is None:
        raise RuntimeError("pc_cast 模块未就绪")
    return _pc_cast_mod.get_cast_manager()


def read_cpu_pct() -> float:
    global _prev_cpu
    try:
        parts = open("/proc/stat").readline().split()[1:]
        nums = [int(x) for x in parts[:8]]
        idle = nums[3] + nums[4]
        total = sum(nums)
        if _prev_cpu is None:
            _prev_cpu = (idle, total)
            time.sleep(0.12)
            parts2 = open("/proc/stat").readline().split()[1:]
            nums2 = [int(x) for x in parts2[:8]]
            idle2, total2 = nums2[3] + nums2[4], sum(nums2)
            _prev_cpu = (idle2, total2)
            dt = max(1, total2 - total)
            return round(max(0.0, min(100.0, (1.0 - (idle2 - idle) / dt) * 100.0)), 1)
        p_idle, p_total = _prev_cpu
        _prev_cpu = (idle, total)
        dt = max(1, total - p_total)
        return round(max(0.0, min(100.0, (1.0 - (idle - p_idle) / dt) * 100.0)), 1)
    except Exception:
        return 0.0


def read_memory() -> dict:
    info = {}
    try:
        for line in open("/proc/meminfo"):
            k, v = line.split(":", 1)
            info[k.strip()] = int(v.strip().split()[0]) * 1024
        total = info.get("MemTotal", 0)
        avail = info.get("MemAvailable", info.get("MemFree", 0))
        used = max(0, total - avail)
        pct = round((used / total) * 100.0, 1) if total else 0.0
        return {"total": total, "used": used, "percent": pct}
    except Exception:
        return {"total": 0, "used": 0, "percent": 0.0}


def read_disk() -> dict:
    try:
        st = shutil.disk_usage("/")
        pct = round((st.used / st.total) * 100.0, 1) if st.total else 0.0
        return {"total": st.total, "used": st.used, "free": st.free, "percent": pct}
    except Exception:
        return {"total": 0, "used": 0, "free": 0, "percent": 0.0}


def read_uptime() -> int:
    try:
        return int(float(open("/proc/uptime").read().split()[0]))
    except Exception:
        return 0


def read_os_name() -> str:
    try:
        for line in open("/etc/os-release"):
            if line.startswith("PRETTY_NAME="):
                return line.split("=", 1)[1].strip().strip('"')
    except Exception:
        pass
    return platform.platform()


def read_volume() -> dict:
    try:
        out = subprocess.check_output(
            ["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        ).strip()
        m = re.search(r"Volume:\s*([\d.]+)", out)
        vol = round(float(m.group(1)) * 100) if m else 0
        muted = "[MUTED]" in out.upper()
        return {"level": vol, "muted": muted}
    except Exception:
        return {"level": 0, "muted": False}


def read_primary_mac() -> str:
    try:
        for nic in ("enp9s0", "eth0", "enp0s3", "wlan0"):
            p = f"/sys/class/net/{nic}/address"
            if os.path.isfile(p):
                mac = open(p).read().strip()
                if mac and mac != "00:00:00:00:00:00":
                    return mac
        for nic in os.listdir("/sys/class/net"):
            if nic == "lo":
                continue
            p = f"/sys/class/net/{nic}/address"
            if os.path.isfile(p):
                mac = open(p).read().strip()
                if mac and mac != "00:00:00:00:00:00":
                    return mac
    except Exception:
        pass
    return ""


class AgentHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, obj: dict, code: int = 200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Agent-Token, X-Cast-Ticket")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Agent-Token, X-Cast-Ticket")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def _auth(self) -> bool:
        tok = (self.headers.get("X-Agent-Token") or "").strip()
        if not tok or not secrets.compare_digest(tok, AGENT_TOKEN):
            self._send_json({"error": "Unauthorized"}, 401)
            return False
        return True

    def _auth_cast_ticket(self, parsed_qs: dict) -> bool:
        # Accept either full X-Agent-Token OR short-lived cast ticket (header or ?ticket=)
        tok = (self.headers.get("X-Agent-Token") or "").strip()
        if tok and secrets.compare_digest(tok, AGENT_TOKEN):
            return True
        ticket = (self.headers.get("X-Cast-Ticket") or (parsed_qs.get("ticket") or [""])[0] or "").strip()
        try:
            if _get_cast().verify_ticket(ticket):
                return True
        except Exception:
            pass
        self._send_json({"error": "投屏凭证无效或已过期，请重新点击投屏"}, 401)
        return False

    def _read_json(self) -> dict:
        try:
            n = int(self.headers.get("Content-Length") or "0")
            if n <= 0 or n > 2 * 1024 * 1024:
                return {}
            return json.loads(self.rfile.read(n).decode("utf-8", "ignore"))
        except Exception:
            return {}

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        if parsed.path == "/cast/status":
            if not self._auth_cast_ticket(qs):
                return
            try:
                self._send_json(_get_cast().status())
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return
        if not self._auth():
            return
        if parsed.path in ("/health", "/status"):
            cast_st = {}
            try:
                cast_st = _get_cast().status()
            except Exception:
                pass
            self._send_json({
                "online": True,
                "hostname": socket.gethostname(),
                "os": read_os_name(),
                "uptime": read_uptime(),
                "cpu": read_cpu_pct(),
                "memory": read_memory(),
                "disk": read_disk(),
                "volume": read_volume(),
                "mac": read_primary_mac(),
                "cast": cast_st,
            })
            return
        self._send_json({"error": "Not Found"}, 404)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        # Direct LAN WebRTC cast endpoints (authenticated by short-lived signed cast ticket)
        if parsed.path == "/cast/offer":
            if not self._auth_cast_ticket(qs):
                return
            body = self._read_json()
            try:
                res = _get_cast().start_offer(
                    str(body.get("sdp") or ""),
                    quality=str(body.get("quality") or "1080p60"),
                    want_audio=bool(body.get("audio", True)),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if parsed.path == "/cast/stop":
            if not self._auth_cast_ticket(qs):
                return
            body = self._read_json()
            try:
                self._send_json(_get_cast().stop(str(body.get("session_id") or "")))
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if not self._auth():
            return
        body = self._read_json()

        if parsed.path == "/cast/ticket":
            try:
                self._send_json(_get_cast().mint_ticket())
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if self.path == "/power":
            act = str(body.get("action") or "").strip().lower()
            try:
                if act == "lock":
                    subprocess.Popen(["loginctl", "lock-session"])
                    self._send_json({"ok": True, "message": "已锁屏"})
                elif act == "suspend":
                    subprocess.Popen(["systemctl", "suspend"])
                    self._send_json({"ok": True, "message": "电脑即将休眠"})
                elif act == "reboot":
                    subprocess.Popen(["systemctl", "reboot"])
                    self._send_json({"ok": True, "message": "电脑即将重启"})
                elif act == "shutdown":
                    mins = max(0, min(720, int(body.get("minutes") or 0)))
                    if mins == 0:
                        subprocess.Popen(["systemctl", "poweroff"])
                        self._send_json({"ok": True, "message": "电脑即将关机"})
                    else:
                        subprocess.run(["shutdown", "-h", f"+{mins}"], check=False)
                        self._send_json({"ok": True, "message": f"已设定 {mins} 分钟后关机"})
                elif act == "cancel_shutdown":
                    subprocess.run(["shutdown", "-c"], check=False)
                    self._send_json({"ok": True, "message": "已取消定时关机"})
                else:
                    self._send_json({"error": f"不支持的电源操作: {act}"}, 400)
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if self.path == "/volume":
            try:
                if "mute" in body:
                    m = body["mute"]
                    arg = "toggle" if m == "toggle" else ("1" if m else "0")
                    subprocess.run(["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", arg], check=False, timeout=5)
                if "level" in body and body["level"] is not None:
                    lvl = max(0, min(100, int(body["level"])))
                    subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", f"{lvl}%"], check=False, timeout=5)
                self._send_json({"ok": True, "volume": read_volume()})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if self.path == "/open_url":
            url = str(body.get("url") or "").strip()
            if not url.startswith(("http://", "https://")):
                self._send_json({"error": "请输入有效的 http:// 或 https:// 链接"}, 400)
                return
            try:
                subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                self._send_json({"ok": True, "message": "已在电脑浏览器打开"})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if self.path == "/clipboard":
            txt = str(body.get("text") or "")
            if not txt:
                self._send_json({"error": "剪贴板内容不能为空"}, 400)
                return
            try:
                raw = txt.encode("utf-8")
                if shutil.which("wl-copy"):
                    # Write both CLIPBOARD and PRIMARY in parallel so Shift+Insert works in both terminals & GUI apps
                    p1 = subprocess.Popen(["wl-copy"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    p2 = subprocess.Popen(["wl-copy", "--primary"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    p1.communicate(raw, timeout=5)
                    p2.communicate(raw, timeout=5)
                elif shutil.which("xclip"):
                    p1 = subprocess.Popen(["xclip", "-selection", "clipboard"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    p2 = subprocess.Popen(["xclip", "-selection", "primary"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    p1.communicate(raw, timeout=5)
                    p2.communicate(raw, timeout=5)
                else:
                    raise RuntimeError("未找到 wl-copy 或 xclip")
                self._send_json({"ok": True, "message": "已写入电脑剪贴板与主选区"})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if self.path == "/exec":
            cmd = str(body.get("cmd") or "").strip()
            if not cmd:
                self._send_json({"error": "命令不能为空"}, 400)
                return
            blocked = ("rm -rf /", "mkfs", "dd if=", ":(){", "> /dev/sd")
            if any(b in cmd.lower() for b in blocked):
                self._send_json({"error": "已拦截高危命令"}, 400)
                return
            try:
                proc = subprocess.run(
                    cmd,
                    shell=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    timeout=20,
                    cwd=os.path.expanduser("~"),
                )
                out = proc.stdout.decode("utf-8", "replace")[:8000]
                self._send_json({"ok": True, "exit_code": proc.returncode, "output": out})
            except subprocess.TimeoutExpired:
                self._send_json({"error": "命令执行超时 (20s)"}, 408)
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        self._send_json({"error": "Not Found"}, 404)


def _read_nas_urls() -> list[str]:
    raw = os.environ.get("PC_AGENT_NAS_URL", "").strip()
    if not raw and os.path.isfile(NAS_URL_FILE):
        try:
            raw = open(NAS_URL_FILE, "r", encoding="utf-8").read().strip()
        except OSError:
            raw = ""
    urls = [u.strip().rstrip("/") for u in re.split(r"[\s,;]+", raw) if u.strip()]
    return urls


def _detect_local_ip_for(nas_url: str) -> str:
    try:
        parsed = urllib.parse.urlparse(nas_url)
        h = parsed.hostname
        if not h:
            return ""
        p = parsed.port or (443 if parsed.scheme == "https" else 80)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect((h, p))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return ""


def _post_nas_checkin(nas_url: str, local_ip: str, mac: str) -> bool:
    url = f"{nas_url}/api/pc/checkin"
    payload = json.dumps({"ip": local_ip, "mac": mac, "port": PORT}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"X-Agent-Token": AGENT_TOKEN, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=4) as r:
        data = json.loads(r.read().decode("utf-8", "ignore"))
        return bool(data.get("ok"))


def _nas_checkin_loop():
    """Push PC's current LAN IP to phone NAS on startup, IP change, wake-from-suspend, and periodically."""
    last_ip = ""
    last_ok_mono = 0.0
    last_wall = time.time()
    last_mono = time.monotonic()
    startup_retries = 0

    while True:
        now_wall = time.time()
        now_mono = time.monotonic()
        # Detect system suspend/resume via wall-clock vs monotonic-clock jump
        woke_from_suspend = (now_wall - last_wall) - (now_mono - last_mono) > 15.0
        last_wall, last_mono = now_wall, now_mono

        urls = _read_nas_urls()
        if not urls:
            time.sleep(20)
            continue
        cur_ip = _detect_local_ip_for(urls[0])
        need_push = (
            last_ok_mono == 0.0
            or woke_from_suspend
            or (cur_ip and cur_ip != last_ip)
            or (now_mono - last_ok_mono >= 300.0)
        )

        ok = False
        if need_push:
            mac = read_primary_mac()
            for u in urls:
                ip_for_u = _detect_local_ip_for(u) or cur_ip
                try:
                    if _post_nas_checkin(u, ip_for_u, mac):
                        last_ip = ip_for_u
                        last_ok_mono = time.monotonic()
                        startup_retries = 0
                        ok = True
                        break
                except Exception:
                    pass

        if need_push and not ok and last_ok_mono == 0.0 and startup_retries < 4:
            startup_retries += 1
            time.sleep(5)
        else:
            time.sleep(20)


def main():
    t = threading.Thread(target=_nas_checkin_loop, daemon=True)
    t.start()
    srv = ThreadingHTTPServer((HOST, PORT), AgentHandler)
    print(f"[NovaNAS PC Agent] Listening on http://{HOST}:{PORT}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
