#!/usr/bin/env python3
"""NovaNAS - Lightweight Personal NAS Portal for Android/Termux."""

import hashlib
import hmac
import io
import json
import mimetypes
import os
import posixpath
import re
import shutil
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
import zipfile
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlencode, urljoin, urlparse

import archive_tools

HOST = os.environ.get("NOVANAS_HOST", "0.0.0.0")
PORT = int(os.environ.get("NOVANAS_PORT", "8888"))
_DEFAULT_ROOT = "/sdcard/NAS" if os.path.isdir("/sdcard") else os.path.expanduser("~/NovaNAS_Data")
NAS_ROOT = os.path.realpath(os.environ.get("NOVANAS_ROOT", _DEFAULT_ROOT))
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
THUMB_DIR = os.path.join(BASE_DIR, "thumbs")
COMIC_PROGRESS_PATH = os.path.join(BASE_DIR, "comic_progress.json")
COMIC_FAVS_PATH = os.path.join(BASE_DIR, "comic_favs.json")
COMIC_SOURCES_PATH = os.path.join(BASE_DIR, "comic_sources.json")
PICA_CONFIG_PATH = os.path.join(BASE_DIR, "pica_config.json")
NOTES_PATH = os.path.join(BASE_DIR, "notes.json")
AI_CONFIG_PATH = os.path.join(BASE_DIR, "ai_config.json")
AI_HISTORY_PATH = os.path.join(BASE_DIR, "ai_history.json")
CLIPBOARD_DIR = os.path.join(BASE_DIR, "clipboard_tmp")
CLIPBOARD_TTL = 86400  # 24 hours
CLIPBOARD_MAX_BYTES = 50 * 1024 * 1024  # 50 MB
IPTV_CONFIG_PATH = os.path.join(BASE_DIR, "iptv_config.json")
IPTV_FAVS_PATH = os.path.join(BASE_DIR, "iptv_favs.json")
VENERA_SOURCES_DIR = os.path.join(BASE_DIR, "venera_sources")
VENERA_RUNNER = os.path.join(BASE_DIR, "venera_runner.mjs")
COMICS_ROOT = os.path.join(NAS_ROOT, "Comics")
HOME_DIR = os.path.expanduser("~")
DEFAULT_PASSWORD = os.environ.get("NOVANAS_INIT_PASS", "novanas123")

TEXT_EXTS = {".txt", ".md", ".json", ".log", ".srt", ".ass", ".vtt", ".yml", ".yaml", ".ini", ".conf", ".cfg", ".sh", ".py", ".js", ".mjs", ".css", ".html", ".xml", ".csv"}

COMIC_ARCHIVE_EXTS = {".cbz", ".zip"}
MANGADEX_API = "https://api.mangadex.org"
PICA_API_BASE = "https://picaapi.picacomic.com/"
PICA_SECRET_KEY = r"~d}$Q7$eIni=V)9\RK/P.RM4;9[7|@/CA}b~OW!3?EV`:<>M7pddUBL5n|0/*Cn"
PICA_API_KEY = "C69BAF41DA5ABD1FFEDC6D2FEA56B"
PICA_NONCE = "b1ab87b4800d4d4590a11701b8551afa"

_dl_lock = threading.Lock()
_dl_tasks = []

try:
    from PIL import Image, ImageOps
    HAS_PIL = True
except Exception:
    HAS_PIL = False

_thumb_sem = threading.Semaphore(3)

VIDEO_EXTS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts", ".flv"}
SUBTITLE_EXTS = {".srt", ".vtt", ".ass", ".ssa"}
SUBTITLE_DIR_NAMES = {"subs", "subtitles", "sub", "subtitle", "字幕"}
SUBTITLE_MAX_BYTES = 10 * 1024 * 1024
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
AUDIO_EXTS = {".mp3", ".flac", ".wav", ".aac", ".ogg", ".m4a"}

_stats_lock = threading.Lock()
_prev_cpu = None
_prev_net = None
_prev_net_time = None
_bat_cache = None
_bat_cache_ts = 0.0
ROOTCTL_URL = "http://127.0.0.1:9880"
ROOTCTL_TOKEN_PATH = os.path.join(BASE_DIR, "rootctl_token.txt")


def _rootctl_req(path: str, payload: dict = None) -> dict:
    tok = ""
    if os.path.isfile(ROOTCTL_TOKEN_PATH):
        with open(ROOTCTL_TOKEN_PATH, "r", encoding="utf-8") as f:
            tok = f.read().strip()
    if not tok:
        raise RuntimeError("未检测到 Root 硬件控制守护进程令牌")
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"X-Root-Token": tok}
    if data is not None:
        headers["Content-Type"] = "application/json"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(f"{ROOTCTL_URL}{path}", data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with opener.open(req, timeout=8) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8"))
            raise RuntimeError(err.get("error") or f"HTTP {e.code}")
        except Exception:
            raise RuntimeError(f"Root 服务返回 HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"无法连接本机 Root 守护: {e}")


def load_or_init_config():
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    salt = os.urandom(16).hex()
    secret = os.urandom(32).hex()
    pw_hash = hash_password(DEFAULT_PASSWORD, salt)
    cfg = {
        "salt": salt,
        "secret": secret,
        "password_hash": pw_hash,
        "default_password_changed": False,
    }
    save_config(cfg)
    return cfg


def save_config(cfg):
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    os.replace(tmp, CONFIG_PATH)


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt), 100000
    ).hex()


CONFIG = load_or_init_config()


def make_session_token(exp_ts: int) -> str:
    payload = f"novanas:{exp_ts}"
    sig = hmac.new(
        CONFIG["secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return f"{exp_ts}.{sig}"


def verify_session_token(token: str) -> bool:
    if not token or "." not in token:
        return False
    parts = token.split(".", 1)
    try:
        exp_ts = int(parts[0])
    except ValueError:
        return False
    if exp_ts < int(time.time()):
        return False
    expected = make_session_token(exp_ts)
    return hmac.compare_digest(token, expected)


def make_media_token(rel_path: str, exp_ts: int) -> str:
    payload = f"media:{rel_path}:{exp_ts}"
    sig = hmac.new(
        CONFIG["secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
    ).hexdigest()[:24]
    return f"{exp_ts}.{sig}"


def verify_media_token(rel_path: str, token: str) -> bool:
    if not token or "." not in token:
        return False
    parts = token.split(".", 1)
    try:
        exp_ts = int(parts[0])
    except ValueError:
        return False
    if exp_ts < int(time.time()):
        return False
    return hmac.compare_digest(token, make_media_token(rel_path, exp_ts))


def detect_external_sd():
    """Auto-detect mounted Android external SD card under /storage/<UUID>."""
    try:
        nas_dev = os.stat(NAS_ROOT).st_dev
    except OSError:
        nas_dev = None
    storage_base = "/storage"
    if not os.path.isdir(storage_base):
        return None
    try:
        names = sorted(os.listdir(storage_base))
    except OSError:
        return None
    for name in names:
        if name in ("emulated", "self") or name.startswith("."):
            continue
        mp = os.path.join(storage_base, name)
        if not os.path.isdir(mp):
            continue
        try:
            st_dir = os.stat(mp)
            if nas_dev is not None and st_dir.st_dev == nas_dev:
                continue
            stv = os.statvfs(mp)
            total = stv.f_blocks * stv.f_frsize
            if total <= 0:
                continue
            free = stv.f_bavail * stv.f_frsize
            used = max(0, total - free)
            pct = round((used / total) * 100.0, 1)
        except OSError:
            continue

        # Prefer Termux writable external app dir if initialized via termux-setup-storage
        candidates = [
            os.path.expanduser("~/storage/external-1"),
            os.path.join(mp, "Android", "data", "com.termux", "files"),
            mp,
        ]
        root_path = mp
        writable = False
        for cand in candidates:
            if not cand or not os.path.isdir(cand):
                continue
            real_c = os.path.realpath(cand)
            if not (real_c == os.path.realpath(mp) or real_c.startswith(os.path.realpath(mp) + os.sep)):
                continue
            if os.access(real_c, os.W_OK | os.X_OK):
                root_path = real_c
                writable = True
                break
        if not writable:
            root_path = os.path.realpath(mp)
        return {
            "mounted": True,
            "name": name,
            "mount_path": mp,
            "root_path": root_path,
            "writable": writable,
            "total": total,
            "used": used,
            "free": free,
            "percent": pct,
        }
    return None


def safe_nas_path(rel_path: str, *, allow_root: bool = True) -> str:
    rel = unquote(rel_path or "/").replace("\\", "/")
    norm = posixpath.normpath("/" + rel).lstrip("/")
    if norm == "SDCard" or norm.startswith("SDCard/"):
        sd = detect_external_sd()
        if not sd:
            raise ValueError("未检测到外置 SD 卡")
        sd_root = os.path.realpath(sd["root_path"])
        sub = norm[len("SDCard"):].lstrip("/")
        full = os.path.realpath(os.path.join(sd_root, sub)) if sub else sd_root
        if full != sd_root and not full.startswith(sd_root + os.sep):
            raise ValueError("Invalid SDCard path")
        if not allow_root and full == sd_root:
            raise ValueError("根目录受保护")
        return full
    full = os.path.realpath(os.path.join(NAS_ROOT, norm))
    if not allow_root and full == os.path.realpath(NAS_ROOT):
        raise ValueError("根目录受保护")
    if full != NAS_ROOT and not full.startswith(NAS_ROOT + os.sep):
        raise ValueError("Invalid path")
    return full


def to_rel_path(full_path: str) -> str:
    real_p = os.path.realpath(full_path)
    sd = detect_external_sd()
    if sd:
        sd_root = os.path.realpath(sd["root_path"])
        if real_p == sd_root:
            return "/SDCard"
        if real_p.startswith(sd_root + os.sep):
            sub = os.path.relpath(real_p, sd_root).replace(os.sep, "/")
            return "/SDCard/" + sub
    rel = os.path.relpath(real_p, NAS_ROOT)
    if rel == ".":
        return "/"
    return "/" + rel.replace(os.sep, "/")


def unique_dest_path(dest_dir: str, name: str) -> str:
    candidate = os.path.join(dest_dir, name)
    if not os.path.exists(candidate):
        return candidate
    base, ext = os.path.splitext(name)
    if os.path.isdir(candidate):
        base, ext = name, ""
    idx = 1
    while True:
        candidate = os.path.join(dest_dir, f"{base} ({idx}){ext}")
        if not os.path.exists(candidate):
            return candidate
        idx += 1


def list_all_dirs():
    dirs_out = ["/"]
    sd = detect_external_sd()
    if sd:
        dirs_out.append("/SDCard")
    for root, dirs, _ in os.walk(NAS_ROOT):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for d in dirs:
            dirs_out.append(to_rel_path(os.path.join(root, d)))
    return dirs_out


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("223.5.5.5", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def read_cpu_percent() -> float:
    global _prev_cpu
    # 1. Try /proc/stat first (standard Linux)
    try:
        with open("/proc/stat", "r", encoding="utf-8") as f:
            line = f.readline()
        parts = [int(x) for x in line.split()[1:]]
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        total = sum(parts)
        with _stats_lock:
            if _prev_cpu is None:
                _prev_cpu = (idle, total)
                return 0.0
            prev_idle, prev_total = _prev_cpu
            _prev_cpu = (idle, total)
        d_total = total - prev_total
        d_idle = idle - prev_idle
        if d_total <= 0:
            return 0.0
        return round(max(0.0, min(100.0, (1.0 - d_idle / d_total) * 100.0)), 1)
    except Exception:
        pass

    # 2. Android/HarmonyOS fallback: calculate real-time CPU load from per-core cpufreq scaling
    try:
        cur_sum = 0
        max_sum = 0
        min_sum = 0
        for i in range(8):
            base = f"/sys/devices/system/cpu/cpu{i}/cpufreq"
            cur_f = os.path.join(base, "scaling_cur_freq")
            max_f = os.path.join(base, "cpuinfo_max_freq")
            min_f = os.path.join(base, "cpuinfo_min_freq")
            if os.path.isfile(cur_f) and os.path.isfile(max_f):
                with open(cur_f, "r", encoding="utf-8") as f:
                    cur_sum += int(f.read().strip())
                with open(max_f, "r", encoding="utf-8") as f:
                    max_sum += int(f.read().strip())
                if os.path.isfile(min_f):
                    with open(min_f, "r", encoding="utf-8") as f:
                        min_sum += int(f.read().strip())
        if max_sum > min_sum:
            pct = ((cur_sum - min_sum) / (max_sum - min_sum)) * 100.0
            return round(max(1.0, min(100.0, pct)), 1)
        if max_sum > 0:
            return round(max(1.0, min(100.0, (cur_sum / max_sum) * 100.0)), 1)
    except Exception:
        pass
    return 0.0


def read_memory():
    mem = {}
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                k, v = line.split(":", 1)
                mem[k.strip()] = int(v.strip().split()[0]) * 1024
        total = mem.get("MemTotal", 0)
        avail = mem.get("MemAvailable", mem.get("MemFree", 0))
        used = max(0, total - avail)
        pct = round((used / total) * 100.0, 1) if total else 0.0
        return {"total": total, "used": used, "available": avail, "percent": pct}
    except Exception:
        return {"total": 0, "used": 0, "available": 0, "percent": 0.0}


def read_disk():
    internal = {"total": 0, "used": 0, "free": 0, "percent": 0.0}
    try:
        st = os.statvfs(NAS_ROOT)
        total = st.f_blocks * st.f_frsize
        free = st.f_bavail * st.f_frsize
        used = max(0, total - free)
        pct = round((used / total) * 100.0, 1) if total else 0.0
        internal = {"total": total, "used": used, "free": free, "percent": pct}
    except Exception:
        pass
    sd = detect_external_sd()
    if sd:
        comb_total = internal["total"] + sd["total"]
        comb_free = internal["free"] + sd["free"]
        comb_used = internal["used"] + sd["used"]
        comb_pct = round((comb_used / comb_total) * 100.0, 1) if comb_total else 0.0
        return {
            "total": comb_total,
            "used": comb_used,
            "free": comb_free,
            "percent": comb_pct,
            "internal": internal,
            "external": sd,
        }
    return {**internal, "internal": internal, "external": None}


def read_net_speed():
    global _prev_net, _prev_net_time
    rx = tx = 0
    try:
        with open("/proc/net/dev", "r", encoding="utf-8") as f:
            for line in f.readlines()[2:]:
                if ":" not in line:
                    continue
                iface, data = line.split(":", 1)
                iface = iface.strip()
                if iface == "lo":
                    continue
                cols = data.split()
                rx += int(cols[0])
                tx += int(cols[8])
        now = time.time()
        with _stats_lock:
            if _prev_net is None or _prev_net_time is None:
                _prev_net = (rx, tx)
                _prev_net_time = now
                return {"rx_bps": 0, "tx_bps": 0}
            dt = max(0.2, now - _prev_net_time)
            rx_bps = max(0, int((rx - _prev_net[0]) / dt))
            tx_bps = max(0, int((tx - _prev_net[1]) / dt))
            _prev_net = (rx, tx)
            _prev_net_time = now
            return {"rx_bps": rx_bps, "tx_bps": tx_bps}
    except Exception:
        return {"rx_bps": 0, "tx_bps": 0}


def read_uptime() -> int:
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return int(float(f.read().split()[0]))
    except Exception:
        pass
    try:
        return int(time.clock_gettime(time.CLOCK_BOOTTIME))
    except Exception:
        return int(time.monotonic())


def read_battery():
    global _bat_cache, _bat_cache_ts
    now = time.time()
    with _stats_lock:
        if _bat_cache is not None and (now - _bat_cache_ts) < 10.0:
            return _bat_cache
    info = {"available": False, "percentage": 0, "status": "UNKNOWN", "plugged": "UNPLUGGED", "temperature": 0.0, "health": "UNKNOWN"}
    if shutil.which("termux-battery-status"):
        try:
            res = subprocess.run(["termux-battery-status"], capture_output=True, text=True, timeout=4)
            if res.returncode == 0 and res.stdout.strip():
                d = json.loads(res.stdout)
                info = {
                    "available": True,
                    "percentage": int(d.get("percentage", 0)),
                    "status": str(d.get("status", "UNKNOWN")),
                    "plugged": str(d.get("plugged", "UNPLUGGED")),
                    "temperature": round(float(d.get("temperature", 0.0)), 1),
                    "health": str(d.get("health", "UNKNOWN")),
                }
        except Exception:
            pass
    with _stats_lock:
        _bat_cache = info
        _bat_cache_ts = now
    return info


def check_proc(pattern: str, full: bool = False) -> bool:
    cmd = ["pgrep", "-f", pattern] if full else ["pgrep", "-x", pattern]
    try:
        return subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    except Exception:
        return False


def get_services_status():
    return {
        "openlist": check_proc("openlist"),
        "qbittorrent": check_proc("/usr/bin/[q]bittorrent-nox", full=True),
        "minidlna": check_proc("/usr/sbin/[m]inidlnad", full=True),
        "sshd": check_proc("sshd"),
    }


def control_service(service: str, action: str):
    nas_script = os.path.join(HOME_DIR, "nas.sh")
    if service not in {"openlist", "qbittorrent", "minidlna"}:
        return False, "Unsupported service"
    if action not in {"start", "stop", "restart", "rescan"}:
        return False, "Unsupported action"
    if not os.path.exists(nas_script):
        return False, "nas.sh not found"
    try:
        res = subprocess.run(
            [nas_script, "svc", service, action],
            capture_output=True,
            text=True,
            timeout=15,
        )
        ok = res.returncode == 0
        msg = (res.stdout + "\n" + res.stderr).strip()
        return ok, msg or ("OK" if ok else "Failed")
    except Exception as e:
        return False, str(e)


def file_category(name: str, is_dir: bool) -> str:
    if is_dir:
        return "dir"
    ext = os.path.splitext(name)[1].lower()
    if ext in VIDEO_EXTS:
        return "video"
    if ext in IMAGE_EXTS:
        return "image"
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in TEXT_EXTS:
        return "text"
    return "file"


def search_nas_files(query: str, limit: int = 100):
    q = query.strip().lower()
    if not q:
        return []
    results = []
    exp_ts = int(time.time()) + 86400
    roots = [NAS_ROOT]
    sd = detect_external_sd()
    if sd and os.path.isdir(sd["root_path"]):
        roots.append(sd["root_path"])
    for base_root in roots:
        for root, dirs, files in os.walk(base_root):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for d in dirs:
                if q in d.lower():
                    full = os.path.join(root, d)
                    try:
                        st = os.stat(full)
                    except OSError:
                        continue
                    results.append({
                        "name": d,
                        "path": to_rel_path(full),
                        "is_dir": True,
                        "category": "dir",
                        "size": 0,
                        "mtime": int(st.st_mtime),
                    })
                    if len(results) >= limit:
                        return results
            for fn in files:
                if fn.startswith(".") or q not in fn.lower():
                    continue
                full = os.path.join(root, fn)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                rel = to_rel_path(full)
                results.append({
                    "name": fn,
                    "path": rel,
                    "is_dir": False,
                    "category": file_category(fn, False),
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "token": make_media_token(rel, exp_ts),
                })
                if len(results) >= limit:
                    return results
    return results


def _dir_size(path: str) -> int:
    total = 0
    if not os.path.isdir(path):
        return 0
    for root, dirs, files in os.walk(path):
        for fn in files:
            try:
                total += os.path.getsize(os.path.join(root, fn))
            except OSError:
                pass
    return total


_notes_lock = threading.Lock()
_notes_cond = threading.Condition(_notes_lock)
_notes_version = 1
_notes_stream_clients = 0


def _bump_notes_version_locked() -> int:
    global _notes_version
    _notes_version += 1
    _notes_cond.notify_all()
    return _notes_version


def _delete_clipboard_file(stored_name: str):
    if not stored_name:
        return
    fp = os.path.realpath(os.path.join(CLIPBOARD_DIR, os.path.basename(stored_name)))
    root = os.path.realpath(CLIPBOARD_DIR)
    if fp.startswith(root + os.sep) and os.path.isfile(fp):
        try:
            os.remove(fp)
        except OSError:
            pass


def cleanup_expired_notes() -> list:
    now = int(time.time())
    os.makedirs(CLIPBOARD_DIR, exist_ok=True)
    with _notes_lock:
        notes = load_json_file(NOTES_PATH, [])
        kept = []
        changed = False
        active_files = set()
        for n in notes:
            created = int(n.get("created") or 0)
            expires_at = int(n.get("expires_at") or (created + CLIPBOARD_TTL))
            if created and now >= expires_at:
                _delete_clipboard_file(n.get("stored_name", ""))
                changed = True
                continue
            n["expires_at"] = expires_at
            if n.get("stored_name"):
                active_files.add(os.path.basename(n["stored_name"]))
            kept.append(n)
        if changed:
            save_json_file(NOTES_PATH, kept)
            _bump_notes_version_locked()
        # Sweep any orphaned files in clipboard_tmp older than 24h
        try:
            for fn in os.listdir(CLIPBOARD_DIR):
                fp = os.path.join(CLIPBOARD_DIR, fn)
                if os.path.isfile(fp) and fn not in active_files:
                    try:
                        if now - int(os.path.getmtime(fp)) >= CLIPBOARD_TTL:
                            os.remove(fp)
                    except OSError:
                        pass
        except OSError:
            pass
        return kept


def _start_clipboard_gc_loop():
    def _worker():
        while True:
            try:
                cleanup_expired_notes()
            except Exception:
                pass
            time.sleep(1800)
    threading.Thread(target=_worker, daemon=True).start()


def get_storage_breakdown():
    cats = []
    known = [("Movies", "电影"), ("Downloads", "下载"), ("Photos", "相册"), ("Comics", "漫画"), ("Files", "文档")]
    known_names = {k for k, _ in known}
    for folder, label in known:
        p = os.path.join(NAS_ROOT, folder)
        cats.append({"name": label, "folder": folder, "size": _dir_size(p)})
    other_size = 0
    if os.path.isdir(NAS_ROOT):
        for entry in os.scandir(NAS_ROOT):
            if entry.name.startswith(".") or entry.name in known_names:
                continue
            if entry.is_dir():
                other_size += _dir_size(entry.path)
            else:
                try:
                    other_size += entry.stat().st_size
                except OSError:
                    pass
    if other_size > 0:
        cats.append({"name": "其他", "folder": "/", "size": other_size})
    thumb_bytes = _dir_size(THUMB_DIR)
    thumb_count = len([f for f in os.listdir(THUMB_DIR) if not f.startswith(".")]) if os.path.isdir(THUMB_DIR) else 0
    return {"categories": cats, "thumb_bytes": thumb_bytes, "thumb_count": thumb_count}


def clear_thumb_cache():
    before = _dir_size(THUMB_DIR)
    removed = 0
    if os.path.isdir(THUMB_DIR):
        for entry in os.scandir(THUMB_DIR):
            try:
                if entry.is_file():
                    os.remove(entry.path)
                    removed += 1
            except OSError:
                pass
    return {"removed": removed, "freed_bytes": before}


def read_service_log(name: str, lines: int = 100) -> str:
    allowed = {
        "novanas": os.path.join(HOME_DIR, "novanas.log"),
        "openlist": os.path.join(HOME_DIR, "openlist.log"),
        "qbittorrent": os.path.join(HOME_DIR, "qbittorrent.log"),
        "minidlna": os.path.join(HOME_DIR, "minidlna.log"),
        "mihomo": os.path.join(HOME_DIR, "mihomo.log"),
    }
    log_path = allowed.get(name)
    if not log_path or not os.path.isfile(log_path):
        return "(暂无日志)"
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as f:
            all_lines = f.readlines()
        return "".join(all_lines[-lines:]) or "(日志为空)"
    except Exception as e:
        return f"(读取日志失败: {e})"


def extract_video_frame(full_path: str, out_jpg: str) -> bool:
    """Extract a single thumbnail frame from a video using ffmpeg (fast keyframe seek)."""
    alpine_dir = os.path.join(HOME_DIR, "alpine")
    native_ffmpeg = shutil.which("ffmpeg")
    env = os.environ.copy()
    env.pop("LD_PRELOAD", None)

    for ts in ("00:00:05", "00:00:01", "00:00:00"):
        try:
            if native_ffmpeg:
                cmd = [
                    native_ffmpeg, "-y", "-v", "error",
                    "-ss", ts, "-i", full_path,
                    "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", out_jpg,
                ]
            elif os.path.isdir(alpine_dir):
                thumb_name = os.path.basename(out_jpg)
                cmd = [
                    "proot", "--link2symlink", "-0",
                    "-r", alpine_dir,
                    "-b", "/dev", "-b", "/proc", "-b", "/sys",
                    "-b", "/sdcard:/sdcard",
                    "-b", "/storage:/storage",
                    "-b", f"{THUMB_DIR}:/thumbs",
                    "-w", "/root",
                    "/usr/bin/env", "-i", "HOME=/root",
                    "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                    "/usr/bin/ffmpeg", "-y", "-v", "error",
                    "-ss", ts, "-i", full_path,
                    "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4",
                    f"/thumbs/{thumb_name}",
                ]
            else:
                return False
            res = subprocess.run(cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
            if res.returncode == 0 and os.path.isfile(out_jpg) and os.path.getsize(out_jpg) > 0:
                return True
        except Exception:
            pass
    return False


def get_or_create_thumb(full_path: str):
    """Generate and cache a small WebP/JPEG thumbnail on disk for images and videos."""
    try:
        st = os.stat(full_path)
    except OSError:
        return None, None
    ext = os.path.splitext(full_path)[1].lower()
    is_video = ext in VIDEO_EXTS
    if not is_video and not HAS_PIL:
        return None, None

    os.makedirs(THUMB_DIR, exist_ok=True)
    key = hashlib.sha1(f"{full_path}:{st.st_mtime_ns}:{st.st_size}".encode("utf-8")).hexdigest()
    webp_path = os.path.join(THUMB_DIR, f"{key}.webp")
    jpg_path = os.path.join(THUMB_DIR, f"{key}.jpg")
    if os.path.isfile(webp_path):
        return webp_path, "image/webp"
    if os.path.isfile(jpg_path):
        return jpg_path, "image/jpeg"

    with _thumb_sem:
        if os.path.isfile(webp_path):
            return webp_path, "image/webp"
        if os.path.isfile(jpg_path):
            return jpg_path, "image/jpeg"
        if is_video:
            tmp_frame = os.path.join(THUMB_DIR, f".frame_{key}_{threading.get_ident()}.jpg")
            try:
                if not extract_video_frame(full_path, tmp_frame):
                    return None, None
                if HAS_PIL:
                    with Image.open(tmp_frame) as im:
                        if im.mode not in ("RGB", "L"):
                            im = im.convert("RGB")
                        tmp_webp = webp_path + f".{threading.get_ident()}.tmp"
                        im.save(tmp_webp, format="WEBP", quality=76, method=4)
                        os.replace(tmp_webp, webp_path)
                    os.remove(tmp_frame)
                    return webp_path, "image/webp"
                os.replace(tmp_frame, jpg_path)
                return jpg_path, "image/jpeg"
            except Exception:
                if os.path.exists(tmp_frame):
                    try:
                        os.remove(tmp_frame)
                    except OSError:
                        pass
                return None, None
        try:
            with Image.open(full_path) as im:
                im = ImageOps.exif_transpose(im)
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")
                im.thumbnail((380, 380))
                try:
                    tmp = webp_path + f".{threading.get_ident()}.tmp"
                    im.save(tmp, format="WEBP", quality=75, method=4)
                    os.replace(tmp, webp_path)
                    return webp_path, "image/webp"
                except Exception:
                    tmp = jpg_path + f".{threading.get_ident()}.tmp"
                    im.save(tmp, format="JPEG", quality=78, optimize=True)
                    os.replace(tmp, jpg_path)
                    return jpg_path, "image/jpeg"
        except Exception:
            return None, None


# ================= External Subtitle Discovery & WebVTT Converter =================
_SUB_SEP_CHARS = {".", "_", "-", " ", "[", "("}
_SUB_LANG_RULES = (
    (("zh-en", "chs-eng", "chs&eng", "sc-en", "bilingual", "双语", "中英", "中日"), "zh", "双语", 0),
    (("zh-cn", "zh_cn", "zh-hans", "chs", "sc", "gb", "简体", "简中", "中字", "中文", "zh", "cn"), "zh", "简体中文", 1),
    (("zh-tw", "zh_tw", "zh-hk", "zh-hant", "cht", "tc", "big5", "繁体", "繁中"), "zh-Hant", "繁体中文", 2),
    (("en", "eng", "english", "英文", "英语"), "en", "English", 4),
    (("ja", "jp", "jpn", "japanese", "日文", "日语"), "ja", "日本語", 5),
    (("ko", "kr", "kor", "korean", "韩文", "韩语"), "ko", "한국어", 6),
)
_SUB_EXT_RANK = {".vtt": 0, ".srt": 1, ".ass": 2, ".ssa": 3}
_TS_RE = re.compile(r"(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})")


def _detect_subtitle_lang(stem: str, video_stem: str = ""):
    rest = stem
    if video_stem and stem.lower().startswith(video_stem.lower()):
        rest = stem[len(video_stem):]
    tokens = [t.lower() for t in re.split(r"[\.\-_ \[\]\(\)]+", rest) if t]
    joined = rest.lower()
    for keys, code, title, rank in _SUB_LANG_RULES:
        for k in keys:
            if k in tokens or (len(k) >= 2 and any(c > "\x7f" for c in k) and k in joined):
                return code, title, rank
    return "zh", "", 3


def _dir_has_sub_for_video(video_fn: str, dir_files: list, dir_subdirs: list) -> bool:
    vstem_l = os.path.splitext(video_fn)[0].lower()
    sub_stems = []
    vid_count = 0
    for f in dir_files:
        if f.startswith("."):
            continue
        ext = os.path.splitext(f)[1].lower()
        if ext in SUBTITLE_EXTS:
            sub_stems.append(os.path.splitext(f)[0].lower())
        elif ext in VIDEO_EXTS:
            vid_count += 1
    if sub_stems:
        if vid_count <= 1:
            return True
        for st in sub_stems:
            if st == vstem_l or (st.startswith(vstem_l) and len(st) > len(vstem_l) and st[len(vstem_l)] in _SUB_SEP_CHARS):
                return True
    for d in dir_subdirs:
        if d.lower() in SUBTITLE_DIR_NAMES:
            return True
    return False


def find_video_subtitles(video_full_path: str) -> dict:
    vdir = os.path.dirname(video_full_path)
    vbase = os.path.basename(video_full_path)
    vstem = os.path.splitext(vbase)[0]
    vstem_l = vstem.lower()
    exp_ts = int(time.time()) + 86400

    video_count = 0
    scan_targets = [(vdir, False)]
    try:
        for entry in os.scandir(vdir):
            if entry.name.startswith("."):
                continue
            try:
                if entry.is_dir():
                    if entry.name.lower() in SUBTITLE_DIR_NAMES:
                        scan_targets.append((entry.path, True))
                elif entry.is_file():
                    if os.path.splitext(entry.name)[1].lower() in VIDEO_EXTS:
                        video_count += 1
            except OSError:
                continue
    except OSError:
        return {"subtitles": [], "default_index": -1}

    found = []
    seen_real = set()
    for folder_path, is_sub_dir in scan_targets:
        try:
            entries = list(os.scandir(folder_path))
        except OSError:
            continue
        for entry in entries:
            if entry.name.startswith("."):
                continue
            try:
                if not entry.is_file():
                    continue
                sext = os.path.splitext(entry.name)[1].lower()
                if sext not in SUBTITLE_EXTS:
                    continue
                real_p = os.path.realpath(entry.path)
                if real_p in seen_real:
                    continue
                seen_real.add(real_p)
                st = entry.stat()
            except OSError:
                continue

            sstem = os.path.splitext(entry.name)[0]
            sstem_l = sstem.lower()
            if sstem_l == vstem_l:
                priority = 0
                matched = True
            elif sstem_l.startswith(vstem_l) and len(sstem_l) > len(vstem_l) and sstem_l[len(vstem_l)] in _SUB_SEP_CHARS:
                priority = 1
                matched = True
            elif is_sub_dir or video_count <= 1:
                priority = 2
                matched = video_count <= 1
            else:
                priority = 3
                matched = False

            lang_code, lang_title, lang_rank = _detect_subtitle_lang(sstem, vstem if priority <= 1 else "")
            ext_upper = sext.lstrip(".").upper()
            if priority == 0:
                label = f"{lang_title} · {ext_upper}" if lang_title else f"同名外挂字幕 · {ext_upper}"
            elif priority == 1:
                suffix_hint = sstem[len(vstem):].strip("._- []()")
                tag = lang_title or suffix_hint or "外挂字幕"
                label = f"{tag} · {ext_upper}"
            else:
                label = f"{lang_title} ({entry.name})" if lang_title else entry.name

            rel = to_rel_path(entry.path)
            found.append({
                "_sort": (priority, lang_rank, _SUB_EXT_RANK.get(sext, 9), entry.name.lower()),
                "name": entry.name,
                "path": rel,
                "ext": sext.lstrip("."),
                "label": label,
                "lang": lang_code,
                "matched": matched,
                "size": st.st_size,
                "token": make_media_token(rel, exp_ts),
            })

    found.sort(key=lambda x: x["_sort"])
    # Cap loose non-matched subtitles in crowded folders
    matched_list = [x for x in found if x["matched"]]
    loose_list = [x for x in found if not x["matched"]][:20]
    ordered = matched_list + loose_list
    for item in ordered:
        item.pop("_sort", None)
    default_index = 0 if matched_list else -1
    return {"subtitles": ordered, "default_index": default_index}


def _decode_subtitle_bytes(raw: bytes) -> str:
    if raw.startswith(b"\xef\xbb\xbf"):
        try:
            return raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            pass
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError:
            pass
    for enc in ("utf-8", "gb18030", "big5", "shift_jis", "euc-kr", "cp1252"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _parse_ts_sec(ts: str, centiseconds: bool = False):
    m = _TS_RE.match(ts.strip())
    if not m:
        return None
    h = int(m.group(1) or 0)
    mi = int(m.group(2))
    s = int(m.group(3))
    frac = m.group(4)
    if centiseconds and len(frac) == 2:
        ms = int(frac) * 10
    elif len(frac) == 1:
        ms = int(frac) * 100
    elif len(frac) == 2:
        ms = int(frac) * 10
    else:
        ms = int(frac[:3])
    return h * 3600.0 + mi * 60.0 + s + ms / 1000.0


def _fmt_vtt_ts(sec: float) -> str:
    total_ms = max(0, int(round(sec * 1000.0)))
    h, rem = divmod(total_ms, 3600000)
    mi, rem = divmod(rem, 60000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{mi:02d}:{s:02d}.{ms:03d}"


def _clean_srt_text(text: str) -> str:
    # Remove SSA/ASS inline tags like {\an8} sometimes embedded in SRT
    text = re.sub(r"\{\\[^}]*\}", "", text)
    # Strip <font ...> / </font> while preserving basic WebVTT tags <i><b><u>
    text = re.sub(r"</?font[^>]*>", "", text, flags=re.I)
    return text.strip()


def _clean_ass_text(text: str) -> str:
    # Skip ASS vector drawing cues ({\p1}..{\p9})
    if re.search(r"\{\\[^}]*\\p[1-9]", text) or re.search(r"\{\\p[1-9]", text):
        return ""
    text = re.sub(r"\{[^}]*\}", "", text)
    text = text.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", "\u00a0")
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    lines = [ln.strip() for ln in text.split("\n")]
    return "\n".join(ln for ln in lines if ln)


def subtitle_to_vtt(raw: bytes, ext: str, offset_sec: float = 0.0) -> str:
    text = _decode_subtitle_bytes(raw).replace("\r\n", "\n").replace("\r", "\n")
    ext = (ext or "").lower()
    if ext and not ext.startswith("."):
        ext = "." + ext

    if ext == ".vtt":
        lines = text.split("\n")
        out = []
        has_header = bool(lines and lines[0].lstrip("\ufeff").startswith("WEBVTT"))
        if not has_header:
            out.append("WEBVTT")
            out.append("")
        i = 0
        while i < len(lines):
            ln = lines[i]
            if "-->" in ln:
                parts = ln.split("-->", 1)
                s_sec = _parse_ts_sec(parts[0])
                right_tokens = parts[1].strip().split(None, 1)
                e_sec = _parse_ts_sec(right_tokens[0]) if right_tokens else None
                settings = (" " + right_tokens[1]) if len(right_tokens) > 1 else ""
                if s_sec is not None and e_sec is not None:
                    s_sec = max(0.0, s_sec + offset_sec)
                    e_sec = max(0.0, e_sec + offset_sec)
                    if e_sec <= s_sec:
                        e_sec = s_sec + 0.05
                    out.append(f"{_fmt_vtt_ts(s_sec)} --> {_fmt_vtt_ts(e_sec)}{settings}")
                    i += 1
                    continue
            out.append(ln.lstrip("\ufeff") if i == 0 else ln)
            i += 1
        return "\n".join(out).rstrip() + "\n"

    cues = []
    if ext in (".ass", ".ssa"):
        in_events = False
        col_start, col_end, col_text, col_count = 1, 2, 9, 10
        for raw_ln in text.split("\n"):
            ln = raw_ln.strip()
            if not ln or ln.startswith(";"):
                continue
            if ln.startswith("[") and ln.endswith("]"):
                in_events = ln.lower() == "[events]"
                continue
            if not in_events:
                continue
            low = ln.lower()
            if low.startswith("format:"):
                cols = [c.strip().lower() for c in ln.split(":", 1)[1].split(",")]
                col_count = len(cols)
                if "start" in cols:
                    col_start = cols.index("start")
                if "end" in cols:
                    col_end = cols.index("end")
                if "text" in cols:
                    col_text = cols.index("text")
                continue
            if low.startswith("dialogue:"):
                payload = ln.split(":", 1)[1].lstrip()
                parts = payload.split(",", max(col_count - 1, col_text))
                if len(parts) <= max(col_start, col_end, col_text):
                    continue
                s_sec = _parse_ts_sec(parts[col_start], centiseconds=True)
                e_sec = _parse_ts_sec(parts[col_end], centiseconds=True)
                body = _clean_ass_text(parts[col_text])
                if s_sec is None or e_sec is None or not body:
                    continue
                s_sec += offset_sec
                e_sec += offset_sec
                if e_sec <= 0:
                    continue
                s_sec = max(0.0, s_sec)
                if e_sec <= s_sec:
                    e_sec = s_sec + 0.05
                cues.append((s_sec, e_sec, body))
        cues.sort(key=lambda c: (c[0], c[1]))
    else:
        # SRT (default fallback)
        blocks = re.split(r"\n{2,}", text.strip())
        for blk in blocks:
            blines = [l for l in blk.split("\n") if l.strip() != ""]
            if not blines:
                continue
            ts_idx = -1
            for idx, l in enumerate(blines[:3]):
                if "-->" in l:
                    ts_idx = idx
                    break
            if ts_idx < 0:
                continue
            parts = blines[ts_idx].split("-->", 1)
            s_sec = _parse_ts_sec(parts[0])
            right_tokens = parts[1].strip().split(None, 1)
            e_sec = _parse_ts_sec(right_tokens[0]) if right_tokens else None
            if s_sec is None or e_sec is None:
                continue
            body = _clean_srt_text("\n".join(blines[ts_idx + 1:]))
            if not body:
                continue
            s_sec += offset_sec
            e_sec += offset_sec
            if e_sec <= 0:
                continue
            s_sec = max(0.0, s_sec)
            if e_sec <= s_sec:
                e_sec = s_sec + 0.05
            cues.append((s_sec, e_sec, body))

    out = ["WEBVTT", ""]
    for s_sec, e_sec, body in cues:
        out.append(f"{_fmt_vtt_ts(s_sec)} --> {_fmt_vtt_ts(e_sec)}")
        out.append(body)
        out.append("")
    return "\n".join(out)


def scan_media():
    videos = []
    photos = []
    exp_ts = int(time.time()) + 86400
    photos_root = os.path.realpath(os.path.join(NAS_ROOT, "Photos"))
    comics_root = os.path.realpath(COMICS_ROOT)

    # 1. Scan videos across NAS (excluding Comics)
    for root, dirs, files in os.walk(NAS_ROOT):
        real_root = os.path.realpath(root)
        if real_root == comics_root or real_root.startswith(comics_root + os.sep):
            dirs[:] = []
            continue
        dirs[:] = [
            d for d in dirs
            if not d.startswith(".") and os.path.realpath(os.path.join(root, d)) != comics_root
        ]
        for fn in files:
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in VIDEO_EXTS:
                continue
            full = os.path.join(root, fn)
            try:
                st = os.stat(full)
            except OSError:
                continue
            rel = to_rel_path(full)
            parts = rel.strip("/").split("/")
            folder = parts[0] if len(parts) > 1 else "根目录"
            videos.append({
                "name": fn,
                "path": rel,
                "folder": folder,
                "size": st.st_size,
                "mtime": int(st.st_mtime),
                "ext": ext.lstrip("."),
                "has_sub": _dir_has_sub_for_video(fn, files, dirs),
                "token": make_media_token(rel, exp_ts),
            })

    # 2. Scan photos ONLY inside /Photos and its subfolders
    if os.path.isdir(photos_root):
        for root, dirs, files in os.walk(photos_root):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for fn in files:
                if fn.startswith("."):
                    continue
                ext = os.path.splitext(fn)[1].lower()
                if ext not in IMAGE_EXTS:
                    continue
                full = os.path.join(root, fn)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                rel = to_rel_path(full)
                sub_rel = os.path.relpath(root, photos_root)
                folder = "Photos" if sub_rel == "." else sub_rel.replace(os.sep, "/")
                photos.append({
                    "name": fn,
                    "path": rel,
                    "folder": folder,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": ext.lstrip("."),
                    "token": make_media_token(rel, exp_ts),
                })

    # 3. Also scan videos & photos on external SD card (excluding Comics/Games folders)
    sd = detect_external_sd()
    if sd and os.path.isdir(sd["root_path"]):
        sd_root = os.path.realpath(sd["root_path"])
        skip_sd_dirs = {"comics", "games", "android"}
        for root, dirs, files in os.walk(sd_root):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in skip_sd_dirs]
            sub_rel = os.path.relpath(root, sd_root)
            folder = "SDCard" if sub_rel == "." else "SDCard/" + sub_rel.replace(os.sep, "/")
            for fn in files:
                if fn.startswith("."):
                    continue
                ext = os.path.splitext(fn)[1].lower()
                if ext not in VIDEO_EXTS and ext not in IMAGE_EXTS:
                    continue
                full = os.path.join(root, fn)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                rel = to_rel_path(full)
                entry_obj = {
                    "name": fn,
                    "path": rel,
                    "folder": folder,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": ext.lstrip("."),
                    "token": make_media_token(rel, exp_ts),
                }
                if ext in VIDEO_EXTS:
                    entry_obj["has_sub"] = _dir_has_sub_for_video(fn, files, dirs)
                    videos.append(entry_obj)
                else:
                    photos.append(entry_obj)

    videos.sort(key=lambda x: x["mtime"], reverse=True)
    photos.sort(key=lambda x: x["mtime"], reverse=True)
    return {"videos": videos[:300], "photos": photos[:300]}


# ================= Comics Engine (Local + MangaDex API) =================
def _nat_key(s: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def load_json_file(path: str, default):
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return default


def save_json_file(path: str, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def _list_zip_images(zip_path: str):
    imgs = []
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                name = info.filename
                if os.path.basename(name).startswith(".") or "__MACOSX" in name:
                    continue
                if os.path.splitext(name)[1].lower() in IMAGE_EXTS:
                    imgs.append(name)
    except Exception:
        return []
    imgs.sort(key=_nat_key)
    return imgs


def scan_local_comics():
    os.makedirs(COMICS_ROOT, exist_ok=True)
    progress = load_json_file(COMIC_PROGRESS_PATH, {})
    books = []
    for entry in sorted(os.scandir(COMICS_ROOT), key=lambda e: _nat_key(e.name)):
        if entry.name.startswith("."):
            continue
        rel = to_rel_path(entry.path)
        if entry.is_dir():
            chapters = []
            direct_imgs = []
            for sub in sorted(os.scandir(entry.path), key=lambda e: _nat_key(e.name)):
                if sub.name.startswith("."):
                    continue
                if sub.is_dir():
                    imgs = [
                        to_rel_path(os.path.join(sub.path, f))
                        for f in sorted(os.listdir(sub.path), key=_nat_key)
                        if not f.startswith(".") and os.path.splitext(f)[1].lower() in IMAGE_EXTS
                    ]
                    if imgs:
                        chapters.append({"id": to_rel_path(sub.path), "title": sub.name, "count": len(imgs), "cover": imgs[0]})
                elif os.path.splitext(sub.name)[1].lower() in COMIC_ARCHIVE_EXTS:
                    zimgs = _list_zip_images(sub.path)
                    if zimgs:
                        zrel = to_rel_path(sub.path)
                        chapters.append({
                            "id": zrel,
                            "title": os.path.splitext(sub.name)[0],
                            "count": len(zimgs),
                            "zip": True,
                            "cover_zip": (zrel, zimgs[0]),
                        })
                elif os.path.splitext(sub.name)[1].lower() in IMAGE_EXTS:
                    direct_imgs.append(to_rel_path(sub.path))
            if direct_imgs:
                chapters.insert(0, {"id": rel, "title": "正篇", "count": len(direct_imgs), "cover": direct_imgs[0]})
            if not chapters:
                continue
            first = chapters[0]
            if first.get("zip"):
                zr, ze = first["cover_zip"]
                cover_url = f"/api/comics/zip_img?path={quote(zr)}&entry={quote(ze)}"
            else:
                cover_url = f"/api/files/thumb?path={quote(first['cover'])}"
            books.append({
                "id": rel,
                "title": entry.name,
                "chapters_count": len(chapters),
                "cover": cover_url,
                "progress": progress.get(f"local:{rel}"),
            })
        elif os.path.splitext(entry.name)[1].lower() in COMIC_ARCHIVE_EXTS:
            zimgs = _list_zip_images(entry.path)
            if not zimgs:
                continue
            books.append({
                "id": rel,
                "title": os.path.splitext(entry.name)[0],
                "chapters_count": 1,
                "cover": f"/api/comics/zip_img?path={quote(rel)}&entry={quote(zimgs[0])}",
                "progress": progress.get(f"local:{rel}"),
            })
    return books


def get_local_comic_detail(rel_id: str):
    full = safe_nas_path(rel_id)
    chapters = []
    if os.path.isfile(full) and os.path.splitext(full)[1].lower() in COMIC_ARCHIVE_EXTS:
        zimgs = _list_zip_images(full)
        pages = [f"/api/comics/zip_img?path={quote(rel_id)}&entry={quote(e)}" for e in zimgs]
        chapters.append({"id": rel_id, "title": os.path.splitext(os.path.basename(full))[0], "pages": pages})
    elif os.path.isdir(full):
        direct_imgs = []
        for sub in sorted(os.scandir(full), key=lambda e: _nat_key(e.name)):
            if sub.name.startswith("."):
                continue
            if sub.is_dir():
                imgs = [
                    f"/api/files/raw?path={quote(to_rel_path(os.path.join(sub.path, f)))}"
                    for f in sorted(os.listdir(sub.path), key=_nat_key)
                    if not f.startswith(".") and os.path.splitext(f)[1].lower() in IMAGE_EXTS
                ]
                if imgs:
                    chapters.append({"id": to_rel_path(sub.path), "title": sub.name, "pages": imgs})
            elif os.path.splitext(sub.name)[1].lower() in COMIC_ARCHIVE_EXTS:
                zrel = to_rel_path(sub.path)
                zimgs = _list_zip_images(sub.path)
                if zimgs:
                    pages = [f"/api/comics/zip_img?path={quote(zrel)}&entry={quote(e)}" for e in zimgs]
                    chapters.append({"id": zrel, "title": os.path.splitext(sub.name)[0], "pages": pages})
            elif os.path.splitext(sub.name)[1].lower() in IMAGE_EXTS:
                direct_imgs.append(f"/api/files/raw?path={quote(to_rel_path(sub.path))}")
        if direct_imgs:
            chapters.insert(0, {"id": rel_id, "title": "正篇", "pages": direct_imgs})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"local:{rel_id}")
    return {"id": rel_id, "title": os.path.basename(full), "chapters": chapters, "progress": progress}


def _http_get_json(url: str, timeout: int = 12):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "NovaNAS/1.0 (Personal NAS Reader)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _pick_localized(obj, prefer=("zh", "zh-hk", "zh-ro", "en", "ja-ro", "ja")):
    if not isinstance(obj, dict) or not obj:
        return ""
    for k in prefer:
        if obj.get(k):
            return obj[k]
    return next(iter(obj.values()), "")


def mangadex_search(query: str, lang: str = "zh", sort: str = "popular", page: int = 1, tag: str = ""):
    limit = 40
    offset = max(0, (max(1, page) - 1) * limit)
    params = [
        ("limit", str(limit)),
        ("offset", str(offset)),
        ("includes[]", "cover_art"),
        ("contentRating[]", "safe"),
        ("contentRating[]", "suggestive"),
    ]
    if query.strip():
        params.append(("title", query.strip()))
    elif sort == "latest":
        params.append(("order[latestUploadedChapter]", "desc"))
    else:
        params.append(("order[followedCount]", "desc"))
    if tag and tag != "all":
        params.append(("includedTags[]", tag))
    if lang and lang != "all":
        params.append(("availableTranslatedLanguage[]", lang))
        if lang == "zh":
            params.append(("availableTranslatedLanguage[]", "zh-hk"))
    url = f"{MANGADEX_API}/manga?{urlencode(params)}"
    raw = _http_get_json(url)
    results = []
    for item in raw.get("data", []):
        mid = item.get("id", "")
        attr = item.get("attributes", {})
        title = _pick_localized(attr.get("title", {}))
        for alt in attr.get("altTitles", []):
            if isinstance(alt, dict) and (alt.get("zh") or alt.get("zh-hk")):
                title = alt.get("zh") or alt.get("zh-hk")
                break
        desc = _pick_localized(attr.get("description", {}))
        cover_file = ""
        for rel in item.get("relationships", []):
            if rel.get("type") == "cover_art" and rel.get("attributes", {}).get("fileName"):
                cover_file = rel["attributes"]["fileName"]
                break
        cover_url = ""
        if cover_file:
            raw_cover = f"https://uploads.mangadex.org/covers/{mid}/{cover_file}.256.jpg"
            cover_url = f"/api/comics/proxy?url={quote(raw_cover)}"
        tags = [
            _pick_localized(t.get("attributes", {}).get("name", {}))
            for t in (attr.get("tags") or [])[:4]
        ]
        results.append({
            "id": mid,
            "title": title or "未命名漫画",
            "desc": desc[:200],
            "cover": cover_url,
            "status": attr.get("status", ""),
            "year": attr.get("year") or "",
            "tags": [t for t in tags if t],
        })
    return results


def mangadex_chapters(manga_id: str, lang: str = "zh"):
    def _fetch(langs):
        params = [
            ("limit", "100"),
            ("order[chapter]", "asc"),
            ("contentRating[]", "safe"),
            ("contentRating[]", "suggestive"),
        ]
        for lg in langs:
            params.append(("translatedLanguage[]", lg))
        url = f"{MANGADEX_API}/manga/{quote(manga_id)}/feed?{urlencode(params)}"
        return _http_get_json(url).get("data", [])

    items = _fetch(["zh", "zh-hk"] if lang == "zh" else ([] if lang == "all" else [lang]))
    if not items and lang == "zh":
        items = _fetch(["en", "ja"])
    chapters = []
    seen = set()
    for ch in items:
        cid = ch.get("id", "")
        attr = ch.get("attributes", {})
        if attr.get("externalUrl"):
            continue
        num = attr.get("chapter") or ""
        t = attr.get("title") or ""
        lg = attr.get("translatedLanguage") or ""
        pages_cnt = attr.get("pages") or 0
        if pages_cnt <= 0:
            continue
        label = f"第 {num} 话" + (f" · {t}" if t else "") if num else (t or "单话")
        key = f"{num}:{lg}"
        if num and key in seen:
            continue
        seen.add(key)
        chapters.append({"id": cid, "title": label, "lang": lg, "pages_count": pages_cnt})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"online:{manga_id}")
    return {"chapters": chapters, "progress": progress}


def mangadex_pages(chapter_id: str, quality: str = "data-saver"):
    raw = _http_get_json(f"{MANGADEX_API}/at-home/server/{quote(chapter_id)}")
    base_url = raw.get("baseUrl", "")
    ch = raw.get("chapter", {})
    ch_hash = ch.get("hash", "")
    use_saver = quality != "data" and ch.get("dataSaver")
    folder = "data-saver" if use_saver else "data"
    files = ch.get("dataSaver") if use_saver else ch.get("data", [])
    pages = [
        f"/api/comics/proxy?url={quote(f'{base_url}/{folder}/{ch_hash}/{fn}')}"
        for fn in (files or [])
    ]
    return {"pages": pages}


def _parallel_download_images(jobs: list, max_workers: int = 8, proxy_url: str = "") -> int:
    """Download list of (url, out_path, headers_dict) concurrently with HTTP Keep-Alive and retries."""
    from concurrent.futures import ThreadPoolExecutor
    try:
        import requests as _req_lib
    except Exception:
        _req_lib = None

    pending = []
    saved = 0
    for url, out_path, hdrs in jobs:
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            saved += 1
        elif url:
            pending.append((url, out_path, hdrs))
    if not pending:
        return saved

    proxies = {"http": proxy_url, "https": proxy_url} if proxy_url else None
    tls = threading.local()

    def _get_session():
        s = getattr(tls, "session", None)
        if s is None:
            if _req_lib is not None:
                s = _req_lib.Session()
                s.verify = False
                if proxies:
                    s.proxies.update(proxies)
                tls.session = s
            else:
                s = _build_pica_opener(proxy_url)
                tls.session = s
        return s

    def _fetch_one(item):
        url, out_path, hdrs = item
        tmp_path = out_path + ".part"
        last_err = None
        for attempt in range(3):
            try:
                sess = _get_session()
                if _req_lib is not None:
                    r = sess.get(url, headers=hdrs, timeout=20)
                    r.raise_for_status()
                    data = r.content
                else:
                    req = urllib.request.Request(url, headers=hdrs)
                    with sess.open(req, timeout=20) as resp:
                        data = resp.read()
                if data:
                    with open(tmp_path, "wb") as f:
                        f.write(data)
                    os.replace(tmp_path, out_path)
                    return True
            except Exception as e:
                last_err = e
                time.sleep(0.3 * (attempt + 1))
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        return False

    workers = min(max_workers, len(pending))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for ok in pool.map(_fetch_one, pending):
            if ok:
                saved += 1
    return saved


def download_online_chapter(manga_title: str, chapter_title: str, chapter_id: str, pack_cbz: bool = False):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or "OnlineComic"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or chapter_id[:8]
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    raw = _http_get_json(f"{MANGADEX_API}/at-home/server/{quote(chapter_id)}")
    base_url = raw.get("baseUrl", "")
    ch = raw.get("chapter", {})
    ch_hash = ch.get("hash", "")
    files = ch.get("dataSaver") or ch.get("data") or []
    folder = "data-saver" if ch.get("dataSaver") else "data"
    cfg = load_pica_config()
    jobs = []
    for idx, fn in enumerate(files, 1):
        ext = os.path.splitext(fn)[1] or ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        url = f"{base_url}/{folder}/{ch_hash}/{fn}"
        jobs.append((url, out_path, {"User-Agent": "NovaNAS/1.0"}))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}

    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_comic_download(manga_title: str, chapters: list, pack_cbz: bool):
    task_id = f"dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            cid = str(ch.get("id", ""))
            ctitle = str(ch.get("title", cid[:8]))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_online_chapter(manga_title, ctitle, cid, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task

# ================= Pica (pica-cli compatible SDK) =================
def load_pica_config():
    return load_json_file(
        PICA_CONFIG_PATH,
        {
            "account": "",
            "password": "",
            "token": "",
            "proxy": "",
            "channel": 2,
            "image_quality": "original",
        },
    )


def save_pica_config(cfg):
    save_json_file(PICA_CONFIG_PATH, cfg)


def _build_pica_opener(proxy_url: str):
    ctx = ssl._create_unverified_context()
    handlers = [urllib.request.HTTPSHandler(context=ctx)]
    if proxy_url and proxy_url.strip():
        p = proxy_url.strip()
        handlers.append(urllib.request.ProxyHandler({"http": p, "https": p}))
    return urllib.request.build_opener(*handlers)


def _pica_request(method: str, path: str, body=None, cfg=None, retry_auth: bool = True):
    if cfg is None:
        cfg = load_pica_config()
    clean_path = path.strip("/")
    ts = str(int(time.time()))
    raw = (clean_path + ts + PICA_NONCE + method + PICA_API_KEY).lower()
    sig = hmac.new(PICA_SECRET_KEY.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()

    headers = {
        "api-key": PICA_API_KEY,
        "accept": "application/vnd.picacomic.com.v1+json",
        "app-channel": str(cfg.get("channel", 2)),
        "nonce": PICA_NONCE,
        "app-version": "2.2.1.2.3.3",
        "app-uuid": "defaultUuid",
        "app-platform": "android",
        "app-build-version": "45",
        "Content-Type": "application/json; charset=UTF-8",
        "User-Agent": "okhttp/3.8.1",
        "image-quality": str(cfg.get("image_quality", "original")),
        "signature": sig,
        "time": ts,
    }
    if cfg.get("token") and clean_path != "auth/sign-in":
        headers["authorization"] = cfg["token"]

    data_bytes = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(PICA_API_BASE + clean_path, data=data_bytes, headers=headers, method=method.upper())
    opener = _build_pica_opener(cfg.get("proxy", ""))
    try:
        with opener.open(req, timeout=18) as resp:
            res = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 401 and retry_auth and cfg.get("account") and cfg.get("password") and clean_path != "auth/sign-in":
            pica_login(cfg["account"], cfg["password"], cfg.get("proxy", ""), cfg.get("channel", 2), cfg.get("image_quality", "original"))
            return _pica_request(method, path, body, load_pica_config(), retry_auth=False)
        err_text = ""
        try:
            err_text = e.read().decode("utf-8", errors="ignore")[:200]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code} {err_text}")
    if res.get("code") != 200:
        raise RuntimeError(res.get("message") or f"Pica error code {res.get('code')}")
    return res.get("data", {})


def pica_login(account: str, password: str, proxy: str = "", channel: int = 2, image_quality: str = "original"):
    cfg = load_pica_config()
    cfg["account"] = account.strip()
    cfg["password"] = password
    cfg["proxy"] = proxy.strip()
    cfg["channel"] = int(channel or 2)
    cfg["image_quality"] = image_quality or "original"
    cfg["token"] = ""
    data = _pica_request("POST", "auth/sign-in", {"email": cfg["account"], "password": cfg["password"]}, cfg=cfg, retry_auth=False)
    token = data.get("token", "")
    if not token:
        raise RuntimeError("登录失败：未获取到 token")
    cfg["token"] = token
    save_pica_config(cfg)
    return cfg


def _pica_media_url(media: dict) -> str:
    if not isinstance(media, dict):
        return ""
    fs = str(media.get("fileServer", "")).rstrip("/")
    p = str(media.get("path", "")).lstrip("/")
    if not fs or not p:
        return ""
    return f"{fs}/static/{p}"


def _pica_format_comic(c: dict) -> dict:
    cid = c.get("_id") or c.get("id") or ""
    cover_raw = _pica_media_url(c.get("thumb", {}))
    cover = f"/api/comics/proxy?pica=1&url={quote(cover_raw)}" if cover_raw else ""
    tags = list(c.get("categories") or [])[:4]
    return {
        "id": cid,
        "source": "pica",
        "title": c.get("title") or "未命名",
        "author": c.get("author") or "",
        "desc": (c.get("description") or (f"作者：{c.get('author')}" if c.get("author") else ""))[:200],
        "cover": cover,
        "tags": tags,
        "pagesCount": c.get("pagesCount") or 0,
        "epsCount": c.get("epsCount") or 0,
        "finished": bool(c.get("finished", False)),
        "status": "完结" if c.get("finished") else "连载",
    }


_PICA_CATS_CACHE = {"ts": 0, "items": []}


def pica_categories():
    now = time.time()
    if _PICA_CATS_CACHE["items"] and now - _PICA_CATS_CACHE["ts"] < 3600:
        return _PICA_CATS_CACHE["items"]
    data = _pica_request("GET", "categories")
    cats = []
    for c in data.get("categories", []):
        if c.get("isWeb"):
            continue
        title = str(c.get("title") or "").strip()
        if title and title not in cats:
            cats.append(title)
    _PICA_CATS_CACHE["items"] = cats
    _PICA_CATS_CACHE["ts"] = now
    return cats


def pica_comics(category: str = "", sort: str = "dd", page: int = 1):
    if sort not in ("dd", "da", "ld", "vd"):
        sort = "dd"
    q = f"comics?page={max(1, page)}&s={sort}"
    if category and category != "all":
        q += f"&c={quote(category, safe='')}"
    data = _pica_request("GET", q)
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": int(comics.get("page", page) or page),
        "pages": int(comics.get("pages", 1) or 1),
        "total": int(comics.get("total", 0) or 0),
    }


def pica_leaderboard(tt: str = "H24"):
    if tt not in ("H24", "D7", "D30"):
        tt = "H24"
    data = _pica_request("GET", f"comics/leaderboard?tt={tt}&ct=VC")
    return [_pica_format_comic(c) for c in data.get("comics", [])]


def pica_favorites(page: int = 1, sort: str = "dd"):
    data = _pica_request("GET", f"users/favourite?page={page}&s={sort}")
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": comics.get("page", page),
        "pages": comics.get("pages", 1),
        "total": comics.get("total", 0),
    }


def pica_search(keyword: str, page: int = 1, sort: str = "ld"):
    kw = keyword.strip()
    if not kw:
        return {"books": pica_leaderboard("H24"), "page": 1, "pages": 1}
    # Support pica-cli style comic ID lookup separated by '#'
    parts = [p.strip() for p in kw.split("#") if p.strip()]
    if parts and all(re.fullmatch(r"[0-9a-fA-F]{24}", p) for p in parts):
        books = []
        for bid in parts:
            try:
                info = _pica_request("GET", f"comics/{bid}")
                if info.get("comic"):
                    books.append(_pica_format_comic(info["comic"]))
            except Exception:
                pass
        return {"books": books, "page": 1, "pages": 1}
    data = _pica_request("POST", f"comics/advanced-search?page={page}", {"keyword": kw, "sort": sort})
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": comics.get("page", page),
        "pages": comics.get("pages", 1),
        "total": comics.get("total", 0),
    }


def pica_chapters(book_id: str):
    first = _pica_request("GET", f"comics/{quote(book_id)}/eps?page=1").get("eps", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 20)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/eps?page={p}").get("eps", {})
        docs.extend(nxt.get("docs", []))
    docs.sort(key=lambda x: x.get("order", 0))
    chapters = [
        {
            "id": f"{book_id}::{ep.get('order', 1)}",
            "order": ep.get("order", 1),
            "title": ep.get("title") or f"第 {ep.get('order', 1)} 话",
        }
        for ep in docs
    ]
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"pica:{book_id}")
    return {"chapters": chapters, "progress": progress}


def pica_pages(book_id: str, order_id: str):
    first = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page=1").get("pages", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 30)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page={p}").get("pages", {})
        docs.extend(nxt.get("docs", []))
    pages = []
    for d in docs:
        raw_url = _pica_media_url(d.get("media", {}))
        if raw_url:
            pages.append(f"/api/comics/proxy?pica=1&url={quote(raw_url)}")
    return {"pages": pages}


def download_pica_chapter(manga_title: str, chapter_title: str, book_id: str, order_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or "PicaComic"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or f"ep_{order_id}"
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    cfg = load_pica_config()
    opener = _build_pica_opener(cfg.get("proxy", ""))

    first = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page=1", cfg=cfg).get("pages", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 30)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page={p}", cfg=cfg).get("pages", {})
        docs.extend(nxt.get("docs", []))

    jobs = []
    for idx, d in enumerate(docs, 1):
        raw_url = _pica_media_url(d.get("media", {}))
        if not raw_url:
            continue
        ext = os.path.splitext(urlparse(raw_url).path)[1] or ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        jobs.append((raw_url, out_path, {"User-Agent": "okhttp/3.8.1"}))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}

    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_pica_download(manga_title: str, book_id: str, chapters: list, pack_cbz: bool):
    task_id = f"pica_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            order_id = str(ch.get("order", ""))
            ctitle = str(ch.get("title", f"ep_{order_id}"))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_pica_chapter(manga_title, ctitle, book_id, order_id, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= JMComic (hect0x7/JMComic-Crawler-Python) =================
JM_DOMAINS = ["www.cdngwc.net", "www.cdngwc.club", "www.cdnhjk.net", "www.cdngwc.cc"]
JM_IMG_HOST = "https://cdn-msp2.jmapiproxy2.cc"
_jm_lock = threading.Lock()
_jm_client_cache = {"proxy": None, "client": None}


def get_jm_client():
    import jmcomic
    jmcomic.disable_jm_log()
    jmcomic.JmMagicConstants.APP_VERSION = "2.1.13"
    jmcomic.JmModuleConfig.DOMAIN_API_LIST = list(JM_DOMAINS)
    proxy = load_pica_config().get("proxy", "").strip()
    with _jm_lock:
        if _jm_client_cache["client"] is not None and _jm_client_cache["proxy"] == proxy:
            return _jm_client_cache["client"]
        opt = jmcomic.JmOption.default()
        opt.client.postman.type = "requests"
        opt.client.retry_times = 2
        opt.client.domain = list(JM_DOMAINS)
        if proxy:
            opt.client.postman.meta_data["proxies"] = {"http": proxy, "https": proxy}
        else:
            opt.client.postman.meta_data.pop("proxies", None)
        client = opt.new_jm_client()
        _jm_client_cache["proxy"] = proxy
        _jm_client_cache["client"] = client
        return client


def _jm_format_item(aid: str, title: str, tags=None, desc: str = ""):
    aid_s = str(aid)
    return {
        "id": aid_s,
        "source": "jm",
        "title": title or f"JM{aid_s}",
        "desc": desc[:200] if desc else f"JM 编号：{aid_s}",
        "cover": f"/api/jm/cover?id={quote(aid_s)}",
        "tags": list(tags or [])[:4],
        "status": f"JM{aid_s}",
    }


def jm_rank(time_key: str = "week", order_key: str = "view", page: int = 1, category: str = "all"):
    import jmcomic
    client = get_jm_client()
    t_map = {
        "day": jmcomic.JmMagicConstants.TIME_TODAY,
        "week": jmcomic.JmMagicConstants.TIME_WEEK,
        "month": jmcomic.JmMagicConstants.TIME_MONTH,
        "all": jmcomic.JmMagicConstants.TIME_ALL,
    }
    o_map = {
        "view": jmcomic.JmMagicConstants.ORDER_BY_VIEW,
        "latest": jmcomic.JmMagicConstants.ORDER_BY_LATEST,
        "like": jmcomic.JmMagicConstants.ORDER_BY_LIKE,
        "picture": getattr(jmcomic.JmMagicConstants, "ORDER_BY_PICTURE", jmcomic.JmMagicConstants.ORDER_BY_VIEW),
    }
    c_map = {
        "all": jmcomic.JmMagicConstants.CATEGORY_ALL,
        "doujin": getattr(jmcomic.JmMagicConstants, "CATEGORY_DOUJIN", "doujin"),
        "single": getattr(jmcomic.JmMagicConstants, "CATEGORY_SINGLE", "single"),
        "short": getattr(jmcomic.JmMagicConstants, "CATEGORY_SHORT", "short"),
        "another": getattr(jmcomic.JmMagicConstants, "CATEGORY_ANOTHER", "another"),
        "hanman": getattr(jmcomic.JmMagicConstants, "CATEGORY_HANMAN", "hanman"),
        "meiman": getattr(jmcomic.JmMagicConstants, "CATEGORY_MEIMAN", "meiman"),
        "cosplay": getattr(jmcomic.JmMagicConstants, "CATEGORY_DOUJIN_COSPLAY", "doujin_cosplay"),
    }
    res = client.categories_filter(
        page=max(1, page),
        time=t_map.get(time_key, jmcomic.JmMagicConstants.TIME_WEEK),
        category=c_map.get(category, jmcomic.JmMagicConstants.CATEGORY_ALL),
        order_by=o_map.get(order_key, jmcomic.JmMagicConstants.ORDER_BY_VIEW),
    )
    books = []
    for aid, title in res.iter_id_title():
        books.append(_jm_format_item(aid, title))
    return books


def jm_search(query: str, page: int = 1):
    client = get_jm_client()
    kw = query.strip()
    if not kw:
        return jm_rank("week", "view", page)
    # Direct JM album ID lookup (supports JM123456 or 123456, multiple separated by #)
    parts = [re.sub(r"^jm", "", p.strip(), flags=re.I) for p in kw.split("#") if p.strip()]
    if parts and all(p.isdigit() for p in parts):
        books = []
        for aid in parts:
            try:
                album = client.get_album_detail(aid)
                books.append(_jm_format_item(album.album_id, album.name, album.tags, getattr(album, "description", "")))
            except Exception:
                pass
        return books
    res = client.search_site(search_query=kw, page=page)
    books = []
    for aid, title in res.iter_id_title():
        books.append(_jm_format_item(aid, title))
    return books[:40]


def jm_chapters(album_id: str):
    client = get_jm_client()
    album = client.get_album_detail(str(album_id))
    eps = album.episode_list or []
    chapters = []
    if eps:
        for idx, ep in enumerate(eps, 1):
            pid = str(ep[0])
            ep_title = (ep[2] if len(ep) > 2 and ep[2] else f"第 {idx} 话")
            chapters.append({"id": pid, "order": idx, "title": ep_title})
    else:
        chapters.append({"id": str(album.album_id), "order": 1, "title": "正篇"})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"jm:{album_id}")
    return {
        "title": album.name,
        "desc": getattr(album, "description", "") or f"作者：{getattr(album, 'author', '')}",
        "tags": list(getattr(album, "tags", []) or [])[:6],
        "chapters": chapters,
        "progress": progress,
    }


def jm_pages(photo_id: str):
    client = get_jm_client()
    photo = client.get_photo_detail(str(photo_id), fetch_album=False)
    scramble_id = str(getattr(photo, "scramble_id", 220980) or 220980)
    pages = []
    for img in photo:
        pages.append(
            f"/api/jm/img?url={quote(img.img_url)}&pid={quote(str(photo_id))}&scramble_id={quote(scramble_id)}&fname={quote(img.filename)}"
        )
    return {"pages": pages}


def jm_fetch_decoded_image(img_url: str, photo_id: str, scramble_id: str, fname: str):
    import jmcomic
    cfg = load_pica_config()
    opener = _build_pica_opener(cfg.get("proxy", ""))
    req = urllib.request.Request(img_url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://18comic.vip/"})
    with opener.open(req, timeout=22) as resp:
        raw = resp.read()
        ctype = resp.headers.get("Content-Type", "image/webp")

    if not HAS_PIL:
        return raw, ctype
    try:
        num = jmcomic.JmImageTool.get_num(int(scramble_id), int(photo_id), os.path.splitext(fname)[0])
        if num <= 0:
            return raw, ctype
        with Image.open(io.BytesIO(raw)) as img_src:
            w, h = img_src.size
            img_decode = Image.new("RGB", (w, h))
            over = h % num
            for i in range(num):
                move = h // num
                y_src = h - (move * (i + 1)) - over
                y_dst = move * i
                if i == 0:
                    move += over
                else:
                    y_dst += over
                img_decode.paste(img_src.crop((0, y_src, w, y_src + move)), (0, y_dst))
            buf = io.BytesIO()
            img_decode.save(buf, format="WEBP", quality=85)
            return buf.getvalue(), "image/webp"
    except Exception:
        return raw, ctype


def download_jm_chapter(manga_title: str, chapter_title: str, photo_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or f"JM_{photo_id}"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or f"ep_{photo_id}"
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    client = get_jm_client()
    photo = client.get_photo_detail(str(photo_id), fetch_album=False)
    scramble_id = str(getattr(photo, "scramble_id", 220980) or 220980)

    from concurrent.futures import ThreadPoolExecutor
    saved = 0
    pending_jm = []
    for idx, img in enumerate(photo, 1):
        out_path = os.path.join(target_dir, f"{idx:03d}.webp")
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            saved += 1
        else:
            pending_jm.append((img.img_url, img.filename, out_path))

    def _fetch_jm_one(item):
        iurl, fname, out_path = item
        for attempt in range(3):
            try:
                data, _ = jm_fetch_decoded_image(iurl, str(photo_id), scramble_id, fname)
                if data:
                    tmp_path = out_path + ".part"
                    with open(tmp_path, "wb") as out:
                        out.write(data)
                    os.replace(tmp_path, out_path)
                    return True
            except Exception:
                time.sleep(0.3 * (attempt + 1))
        return False

    if pending_jm:
        with ThreadPoolExecutor(max_workers=min(6, len(pending_jm))) as pool:
            for ok in pool.map(_fetch_jm_one, pending_jm):
                if ok:
                    saved += 1

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}
    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_jm_download(manga_title: str, chapters: list, pack_cbz: bool):
    task_id = f"jm_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            pid = str(ch.get("id", ""))
            ctitle = str(ch.get("title", f"ep_{pid}"))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_jm_chapter(manga_title, ctitle, pid, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= Venera Plugin Engine (64+ JS Comic Sources) =================
def list_venera_sources():
    idx_path = os.path.join(VENERA_SOURCES_DIR, "index.json")
    data = load_json_file(idx_path, [])
    return [
        {"key": x.get("key", ""), "name": x.get("name", ""), "version": x.get("version", "")}
        for x in data
        if x.get("key") and x.get("name")
    ]


def _run_venera(action: str, key: str, *args, timeout: int = 35):
    if not os.path.isfile(VENERA_RUNNER):
        raise RuntimeError("venera_runner.mjs 未安装")
    env = os.environ.copy()
    env["VENERA_SOURCES_DIR"] = VENERA_SOURCES_DIR
    env["VENERA_RT_DIR"] = os.path.join(BASE_DIR, "venera_rt")
    proxy = load_pica_config().get("proxy", "").strip()
    if proxy:
        env["VENERA_PROXY"] = proxy
    cmd = ["node", VENERA_RUNNER, action, str(key)] + [str(a) for a in args]
    res = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=timeout)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "Venera 插件执行失败").strip().splitlines()
        raise RuntimeError(err[-1][:220] if err else "Venera 插件执行失败")
    return json.loads(res.stdout)


def _proxy_venera_url(url: str, referer: str = "") -> str:
    if not url:
        return ""
    if url.startswith("/api/"):
        return url
    q = f"/api/comics/proxy?pica=1&url={quote(url)}"
    if referer:
        q += f"&ref={quote(referer)}"
    return q


def venera_explore(key: str, page: int = 1):
    data = _run_venera("explore", key, str(page))
    books = data.get("books", [])
    for b in books:
        b["cover"] = _proxy_venera_url(b.get("cover", ""))
    return books


def venera_search(key: str, query: str, page: int = 1):
    if not query.strip():
        return venera_explore(key, page)
    data = _run_venera("search", key, query.strip(), str(page))
    books = data.get("books", [])
    for b in books:
        b["cover"] = _proxy_venera_url(b.get("cover", ""))
    return books


def venera_detail(key: str, comic_id: str):
    data = _run_venera("detail", key, comic_id)
    data["cover"] = _proxy_venera_url(data.get("cover", ""))
    data["progress"] = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"venera:{key}:{comic_id}")
    return data


def venera_pages(key: str, comic_id: str, ep_id: str):
    data = _run_venera("pages", key, comic_id, ep_id)
    pages = []
    for item in data.get("images", []):
        url = item.get("url", "")
        hdrs = item.get("headers") or {}
        ref = hdrs.get("Referer") or hdrs.get("referer") or ""
        if url:
            pages.append(_proxy_venera_url(url, ref))
    return {"pages": pages}


def download_venera_chapter(key: str, manga_title: str, chapter_title: str, comic_id: str, ep_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or f"Comic_{comic_id[:8]}"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or ep_id[:8]
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    raw = _run_venera("pages", key, comic_id, ep_id)
    cfg = load_pica_config()
    opener = _build_pica_opener(cfg.get("proxy", ""))
    jobs = []
    for idx, item in enumerate(raw.get("images", []), 1):
        url = item.get("url", "")
        if not url:
            continue
        ext = os.path.splitext(urlparse(url).path)[1] or ".jpg"
        if len(ext) > 5:
            ext = ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"}
        hdrs.update(item.get("headers") or {})
        jobs.append((url, out_path, hdrs))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}
    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_venera_download(key: str, manga_title: str, comic_id: str, chapters: list, pack_cbz: bool):
    task_id = f"ven_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            ep_id = str(ch.get("id", ""))
            ctitle = str(ch.get("title", ep_id[:8]))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_venera_chapter(key, manga_title, ctitle, comic_id, ep_id, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= IPTV Live TV Engine (vbskycn/iptv & Custom M3U) =================
_iptv_favorites_lock = threading.Lock()
IPTV_BUILTIN_SOURCES = [
    {
        "id": "vbskycn_v4",
        "name": "vbskycn IPTV (IPv4 推荐)",
        "url": "https://raw.githubusercontent.com/vbskycn/iptv/master/tv/iptv4.m3u",
    },
    {
        "id": "vbskycn_v6",
        "name": "vbskycn IPTV (IPv6)",
        "url": "https://raw.githubusercontent.com/vbskycn/iptv/master/tv/iptv6.m3u",
    },
    {
        "id": "guovin",
        "name": "Guovin iptv-api 聚合源",
        "url": "https://raw.githubusercontent.com/Guovin/iptv-api/gd/output/result.m3u",
    },
]


def load_iptv_config():
    return load_json_file(IPTV_CONFIG_PATH, {"active_source": "vbskycn_v4", "custom_url": ""})


def save_iptv_config(cfg):
    save_json_file(IPTV_CONFIG_PATH, cfg)


def _fetch_m3u_text(url: str) -> str:
    ctx = ssl._create_unverified_context()
    hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0"}
    # Try direct first, then fallback to configured proxy (for GitHub raw)
    proxy = load_pica_config().get("proxy", "").strip()
    openers = [urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))]
    if proxy:
        openers.append(
            urllib.request.build_opener(
                urllib.request.HTTPSHandler(context=ctx),
                urllib.request.ProxyHandler({"http": proxy, "https": proxy}),
            )
        )
    last_err = None
    for op in openers:
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with op.open(req, timeout=15) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except Exception as e:
            last_err = e
    raise RuntimeError(f"拉取直播源失败：{last_err}")


def parse_m3u_channels(text: str):
    groups_order = []
    channels_map = {}  # key -> channel dict
    cur_meta = None
    cur_group = "默认频道"

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF"):
            name = line.rsplit(",", 1)[-1].strip() if "," in line else "未命名频道"
            gm = re.search(r'group-title="([^"]*)"', line)
            lm = re.search(r'tvg-logo="([^"]*)"', line)
            grp = (gm.group(1).strip() if gm else "") or "其他频道"
            logo = lm.group(1).strip() if lm else ""
            cur_meta = {"name": name, "group": grp, "logo": logo}
            continue
        if line.startswith("#"):
            continue
        if ",#genre#" in line:
            cur_group = line.split(",#genre#", 1)[0].strip() or "其他频道"
            cur_meta = None
            continue
        if line.startswith("http://") or line.startswith("https://"):
            meta = cur_meta or {"name": "直播频道", "group": cur_group, "logo": ""}
            cur_meta = None
            ch_name = meta["name"]
            ch_grp = meta["group"]
            if ch_grp not in groups_order:
                groups_order.append(ch_grp)
            key = f"{ch_grp}::{ch_name}"
            if key not in channels_map:
                channels_map[key] = {
                    "id": key,
                    "name": ch_name,
                    "group": ch_grp,
                    "logo": meta["logo"],
                    "urls": [],
                }
            if line not in channels_map[key]["urls"]:
                channels_map[key]["urls"].append(line)
        elif "," in line and ("http://" in line or "https://" in line):
            # TXT format: ChannelName,http://...
            cname, curl = line.split(",", 1)
            cname = cname.strip()
            curl = curl.strip()
            if cname and (curl.startswith("http://") or curl.startswith("https://")):
                if cur_group not in groups_order:
                    groups_order.append(cur_group)
                key = f"{cur_group}::{cname}"
                if key not in channels_map:
                    channels_map[key] = {"id": key, "name": cname, "group": cur_group, "logo": "", "urls": []}
                if curl not in channels_map[key]["urls"]:
                    channels_map[key]["urls"].append(curl)

    return {"groups": groups_order, "channels": list(channels_map.values())}


def favorite_channels():
    ids = load_json_file(IPTV_FAVS_PATH, [])
    if not ids:
        return []
    active = load_iptv_config().get("active_source") or "vbskycn_v4"
    found = {}
    missing = set(ids)
    sources = [s["id"] for s in IPTV_BUILTIN_SOURCES] + ["custom"]
    for sid in sorted(sources, key=lambda src: src != active):
        try:
            with open(os.path.join(BASE_DIR, f"iptv_cache_{sid}.m3u"), encoding="utf-8", errors="replace") as f:
                channels = parse_m3u_channels(f.read())["channels"]
        except FileNotFoundError:
            continue
        for ch in channels:
            if ch["id"] in missing:
                found[ch["id"]] = {"id": ch["id"], "name": ch["name"], "logo": ch["logo"], "source": sid}
                missing.remove(ch["id"])
        if not missing:
            break
    return [found.get(cid) or {"id": cid, "name": cid.partition("::")[2] or cid} for cid in ids]


def get_iptv_playlist_text(source_id: str = "", force_refresh: bool = False):
    cfg = load_iptv_config()
    sid = source_id or cfg.get("active_source", "vbskycn_v4")
    if sid == "custom":
        url = cfg.get("custom_url", "").strip()
        if not url:
            raise RuntimeError("尚未配置自定义 M3U 地址")
    else:
        found = next((s for s in IPTV_BUILTIN_SOURCES if s["id"] == sid), IPTV_BUILTIN_SOURCES[0])
        sid = found["id"]
        url = found["url"]

    cache_file = os.path.join(BASE_DIR, f"iptv_cache_{re.sub(r'[^a-zA-Z0-9_-]', '_', sid)}.m3u")
    if not force_refresh and os.path.isfile(cache_file):
        age = time.time() - os.path.getmtime(cache_file)
        if age < 6 * 3600 and os.path.getsize(cache_file) > 100:
            with open(cache_file, "r", encoding="utf-8", errors="replace") as f:
                return sid, f.read()

    text = _fetch_m3u_text(url)
    tmp = cache_file + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, cache_file)
    return sid, text


def rewrite_m3u8_content(text: str, base_url: str) -> bytes:
    out_lines = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            out_lines.append("")
            continue
        if s.startswith("#"):
            # Rewrite URI="..." in EXT-X-KEY / EXT-X-MAP / EXT-X-MEDIA
            def _rep(m):
                abs_u = urljoin(base_url, m.group(1))
                return f'URI="/api/iptv/stream?url={quote(abs_u, safe="")}"'
            s = re.sub(r'URI="([^"]+)"', _rep, s)
            out_lines.append(s)
        else:
            abs_u = urljoin(base_url, s)
            out_lines.append(f"/api/iptv/stream?url={quote(abs_u, safe='')}")
    return ("\n".join(out_lines) + "\n").encode("utf-8")


# ================= TVBox Native Config / VOD / Live API =================
def _format_size_short(num_bytes: int) -> str:
    n = float(max(0, num_bytes))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.1f} {unit}" if unit in ("GB", "TB") else f"{n:.0f} {unit}"
        n /= 1024.0
    return "0 B"


def _natural_sort_key(text: str):
    return [int(c) if c.isdigit() else c.lower() for c in re.split(r"(\d+)", text or "")]


def build_tvbox_config(base_url: str) -> dict:
    return {
        "spider": "",
        "wallpaper": "",
        "sites": [
            {
                "key": "novanas_vod",
                "name": "NovaNAS 影音库",
                "type": 1,
                "api": f"{base_url}/api/tvbox/vod",
                "searchable": 1,
                "quickSearch": 1,
                "filterable": 0,
            }
        ],
        "lives": [
            {
                "name": "NovaNAS 电视直播 (直连推荐)",
                "type": 0,
                "url": f"{base_url}/api/tvbox/live.txt",
                "playerType": 1,
                "ua": "okhttp/3.15",
                "epg": "http://epg.51zmt.top:8000/api/diyp/?ch={name}&date={date}",
                "logo": "https://live.fanmingming.com/tv/{name}.png",
            },
            {
                "name": "NovaNAS 电视直播 (M3U)",
                "type": 0,
                "url": f"{base_url}/api/iptv/playlist.m3u",
                "playerType": 1,
                "ua": "okhttp/3.15",
                "epg": "http://epg.51zmt.top:8000/api/diyp/?ch={name}&date={date}",
            },
            {
                "name": "NovaNAS 电视直播 (NAS代理)",
                "type": 0,
                "url": f"{base_url}/api/tvbox/live.txt?proxy=1",
                "playerType": 1,
                "ua": "okhttp/3.15",
            },
        ],
        "parses": [],
        "flags": ["NovaNAS", "mp4", "mkv", "m3u8", "flv", "avi", "mov", "ts"],
        "ijk": [
            {
                "group": "硬解码",
                "options": [
                    {"category": 4, "name": "opensles", "value": "0"},
                    {"category": 4, "name": "overlay-format", "value": "842225234"},
                    {"category": 4, "name": "framedrop", "value": "1"},
                    {"category": 4, "name": "soundtouch", "value": "1"},
                    {"category": 4, "name": "start-on-prepared", "value": "1"},
                    {"category": 1, "name": "http-detect-range-support", "value": "0"},
                    {"category": 1, "name": "fflags", "value": "fastseek"},
                    {"category": 2, "name": "skip_loop_filter", "value": "48"},
                    {"category": 4, "name": "reconnect", "value": "1"},
                    {"category": 4, "name": "mediacodec", "value": "1"},
                    {"category": 4, "name": "mediacodec-auto-rotate", "value": "1"},
                    {"category": 4, "name": "mediacodec-handle-resolution-change", "value": "1"},
                    {"category": 4, "name": "mediacodec-hevc", "value": "1"},
                ],
            },
            {
                "group": "软解码",
                "options": [
                    {"category": 4, "name": "opensles", "value": "0"},
                    {"category": 4, "name": "overlay-format", "value": "842225234"},
                    {"category": 4, "name": "framedrop", "value": "1"},
                    {"category": 4, "name": "soundtouch", "value": "1"},
                    {"category": 4, "name": "start-on-prepared", "value": "1"},
                    {"category": 1, "name": "http-detect-range-support", "value": "0"},
                    {"category": 1, "name": "fflags", "value": "fastseek"},
                    {"category": 2, "name": "skip_loop_filter", "value": "48"},
                    {"category": 4, "name": "reconnect", "value": "1"},
                    {"category": 4, "name": "mediacodec", "value": "0"},
                ],
            },
        ],
    }


def build_tvbox_vod(base_url: str, qs: dict) -> dict:
    media = scan_media()
    videos = media.get("videos", [])

    # Build top-level categories dynamically
    folder_names = sorted({v.get("folder") or "根目录" for v in videos}, key=_natural_sort_key)
    classes = [{"type_id": 1, "type_name": "全部视频"}]
    folder_to_tid = {}
    for idx, fname in enumerate(folder_names, start=2):
        folder_to_tid[fname] = idx
        classes.append({"type_id": idx, "type_name": fname})

    # Group multi-episode subfolders (e.g. /Movies/SeriesName/E01.mkv) into one VOD entry;
    # keep standalone files directly in top-level folders as individual entries.
    grouped = {}
    for v in videos:
        rel = (v.get("path") or "").strip("/")
        parts = [p for p in rel.split("/") if p]
        folder = v.get("folder") or "根目录"
        if len(parts) >= 3:
            # Subfolder inside top-level folder -> group as a series/collection
            gkey = "dir:" + "/".join(parts[:-1])
            gname = parts[-2]
            is_series = True
        else:
            gkey = "file:" + rel
            gname = os.path.splitext(v.get("name", "未命名"))[0]
            is_series = False

        if gkey not in grouped:
            grouped[gkey] = {
                "gkey": gkey,
                "name": gname,
                "folder": folder,
                "type_id": folder_to_tid.get(folder, 1),
                "is_series": is_series,
                "items": [],
                "mtime": 0,
                "total_size": 0,
            }
        g = grouped[gkey]
        g["items"].append(v)
        g["mtime"] = max(g["mtime"], int(v.get("mtime") or 0))
        g["total_size"] += int(v.get("size") or 0)

    vod_list = []
    for g in grouped.values():
        g["items"].sort(key=lambda x: _natural_sort_key(x.get("name", "")))
        first = g["items"][0]
        vid = hashlib.md5(g["gkey"].encode("utf-8")).hexdigest()[:12]
        pic_url = f"{base_url}/api/files/thumb?path={quote(first['path'], safe='')}&token={quote(first['token'], safe='')}"

        play_parts = []
        for ep in g["items"]:
            ep_title = os.path.splitext(ep.get("name", "正片"))[0] if len(g["items"]) > 1 else "正片"
            ep_title = ep_title.replace("$", "_").replace("#", "_")
            ep_url = f"{base_url}/api/files/raw?path={quote(ep['path'], safe='')}&token={quote(ep['token'], safe='')}"
            play_parts.append(f"{ep_title}${ep_url}")

        if len(g["items"]) > 1:
            remarks = f"共 {len(g['items'])} 集 · {_format_size_short(g['total_size'])}"
        else:
            ext_up = (first.get("ext") or "VIDEO").upper()
            remarks = f"{ext_up} · {_format_size_short(g['total_size'])}"

        dt_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(g["mtime"])) if g["mtime"] else ""
        year_str = time.strftime("%Y", time.localtime(g["mtime"])) if g["mtime"] else ""
        vod_list.append({
            "vod_id": vid,
            "vod_name": g["name"],
            "type_id": g["type_id"],
            "type_name": g["folder"],
            "vod_pic": pic_url,
            "vod_remarks": remarks,
            "vod_time": dt_str,
            "vod_year": year_str,
            "vod_area": "NovaNAS 本地",
            "vod_lang": "原声",
            "vod_actor": "",
            "vod_director": g["folder"],
            "vod_content": f"目录: /{g['folder']} | 大小: {_format_size_short(g['total_size'])} | 文件数: {len(g['items'])}",
            "vod_play_from": "NovaNAS",
            "vod_play_url": "#".join(play_parts),
            "_mtime": g["mtime"],
            "_search": (g["name"] + " " + g["folder"] + " " + " ".join(e.get("name", "") for e in g["items"])).lower(),
        })

    vod_list.sort(key=lambda x: x["_mtime"], reverse=True)

    ids_param = (qs.get("ids", [""])[0] or "").strip()
    wd_param = (qs.get("wd", [""])[0] or "").strip().lower()
    t_param = (qs.get("t", [""])[0] or "").strip()
    try:
        pg = max(1, int(qs.get("pg", ["1"])[0] or "1"))
    except ValueError:
        pg = 1
    limit = 30

    filtered = vod_list
    if ids_param:
        wanted = {x.strip() for x in ids_param.split(",") if x.strip()}
        filtered = [x for x in vod_list if x["vod_id"] in wanted]
    elif wd_param:
        filtered = [x for x in vod_list if wd_param in x["_search"]]
    elif t_param and t_param != "1":
        try:
            tid = int(t_param)
            filtered = [x for x in vod_list if x["type_id"] == tid]
        except ValueError:
            filtered = [x for x in vod_list if x["type_name"] == t_param]

    total = len(filtered)
    pagecount = max(1, (total + limit - 1) // limit)
    start = (pg - 1) * limit
    page_items = []
    for item in filtered[start : start + limit]:
        clean = {k: v for k, v in item.items() if not k.startswith("_")}
        page_items.append(clean)

    res = {
        "code": 1,
        "msg": "数据列表",
        "page": pg,
        "pagecount": pagecount,
        "limit": str(limit),
        "total": total,
        "list": page_items,
    }
    if not ids_param and not wd_param:
        res["class"] = classes
    return res


def build_tvbox_live_txt(base_url: str, use_proxy: bool = False) -> str:
    _, m3u_text = get_iptv_playlist_text("", False)
    parsed = parse_m3u_channels(m3u_text)
    channels = parsed.get("channels", [])
    favs = set(load_json_file(IPTV_FAVS_PATH, []))

    def fmt_url(u: str) -> str:
        if use_proxy:
            return f"{base_url}/api/iptv/stream?url={quote(u, safe='')}"
        return u

    def append_channel(lines_out, ch):
        cname = (ch.get("name") or "未命名").replace(",", " ")
        urls = ch.get("urls") or ([] if not ch.get("url") else [ch["url"]])
        for u in urls:
            if u:
                lines_out.append(f"{cname},{fmt_url(u)}")

    lines = []
    fav_channels = [c for c in channels if c.get("id") in favs or any(u in favs for u in (c.get("urls") or []))]
    if fav_channels:
        lines.append("⭐ 收藏频道,#genre#")
        for c in fav_channels:
            append_channel(lines, c)

    by_group = {}
    group_order = []
    for c in channels:
        grp = (c.get("group") or "未分组").replace(",", " ")
        if grp not in by_group:
            by_group[grp] = []
            group_order.append(grp)
        by_group[grp].append(c)

    for grp in group_order:
        lines.append(f"{grp},#genre#")
        for c in by_group[grp]:
            append_channel(lines, c)

    return "\n".join(lines) + "\n"


def get_or_create_photo_mp4(full_path: str, duration: int = 10):
    os.makedirs(THUMB_DIR, exist_ok=True)
    try:
        st = os.stat(full_path)
    except OSError:
        return None
    key = hashlib.md5(f"{os.path.realpath(full_path)}|{int(st.st_mtime)}|{st.st_size}|{duration}".encode("utf-8")).hexdigest()[:16]
    out_mp4 = os.path.join(THUMB_DIR, f"tvbox_photo_{key}.mp4")
    if os.path.isfile(out_mp4) and os.path.getsize(out_mp4) > 0:
        return out_mp4

    tmp_jpg = os.path.join(THUMB_DIR, f"tvbox_tmp_{key}_{os.getpid()}.jpg")
    tmp_mp4 = os.path.join(THUMB_DIR, f"tvbox_tmp_{key}_{os.getpid()}.mp4")
    try:
        if Image is not None:
            with Image.open(full_path) as im:
                im = ImageOps.exif_transpose(im).convert("RGB")
                im.thumbnail((1920, 1080), Image.Resampling.BILINEAR)
                canvas = Image.new("RGB", (1920, 1080), (0, 0, 0))
                canvas.paste(im, ((1920 - im.width) // 2, (1080 - im.height) // 2))
                canvas.save(tmp_jpg, "JPEG", quality=88)
        else:
            shutil.copyfile(full_path, tmp_jpg)

        alpine_dir = os.path.expanduser("~/alpine")
        native_ffmpeg = shutil.which("ffmpeg")
        env = os.environ.copy()
        env.pop("LD_PRELOAD", None)
        jpg_name = os.path.basename(tmp_jpg)
        mp4_name = os.path.basename(tmp_mp4)

        if native_ffmpeg:
            cmd = [
                native_ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                "-framerate", f"1/{duration}", "-i", tmp_jpg,
                "-c:v", "libx264", "-tune", "stillimage", "-preset", "ultrafast",
                "-crf", "24", "-pix_fmt", "yuv420p", "-r", "1", "-t", str(duration),
                "-movflags", "+faststart", tmp_mp4,
            ]
        elif os.path.isdir(alpine_dir):
            cmd = [
                "proot", "--link2symlink", "-0",
                "-r", alpine_dir,
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", f"{THUMB_DIR}:/thumbs",
                "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root",
                "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "/usr/bin/ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-framerate", f"1/{duration}", "-i", f"/thumbs/{jpg_name}",
                "-c:v", "libx264", "-tune", "stillimage", "-preset", "ultrafast",
                "-crf", "24", "-pix_fmt", "yuv420p", "-r", "1", "-t", str(duration),
                "-movflags", "+faststart", f"/thumbs/{mp4_name}",
            ]
        else:
            return None

        res = subprocess.run(cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        if res.returncode == 0 and os.path.isfile(tmp_mp4) and os.path.getsize(tmp_mp4) > 0:
            os.replace(tmp_mp4, out_mp4)
            return out_mp4
    except Exception:
        pass
    finally:
        for f in (tmp_jpg, tmp_mp4):
            try:
                if os.path.exists(f):
                    os.remove(f)
            except OSError:
                pass
    return None


def build_tvbox_photos(base_url: str, qs: dict) -> dict:
    media = scan_media()
    photos = media.get("photos", [])

    # Determine album name for each photo inside /Photos
    def _album_name(rel_path: str) -> str:
        parts = [p for p in (rel_path or "").strip("/").split("/") if p]
        # parts[0] is "Photos"; parts[1:-1] are subfolders
        if len(parts) >= 3:
            return "/".join(parts[1:-1])
        return "默认相册"

    albums = {}
    for p in photos:
        alb = _album_name(p.get("path", ""))
        albums.setdefault(alb, []).append(p)

    album_names = sorted(albums.keys(), key=_natural_sort_key)
    classes = [{"type_id": 1, "type_name": "全部照片"}]
    alb_to_tid = {}
    for idx, aname in enumerate(album_names, start=2):
        alb_to_tid[aname] = idx
        classes.append({"type_id": idx, "type_name": aname})

    vod_list = []

    # 1. Album slideshow collections (for albums with >= 2 photos)
    for aname in album_names:
        items = sorted(albums[aname], key=lambda x: int(x.get("mtime") or 0), reverse=True)
        if len(items) < 2:
            continue
        first = items[0]
        vid = "alb_" + hashlib.md5(aname.encode("utf-8")).hexdigest()[:10]
        pic_url = f"{base_url}/api/files/thumb?path={quote(first['path'], safe='')}&token={quote(first['token'], safe='')}"
        play_parts = []
        total_size = 0
        max_mtime = 0
        for idx, ph in enumerate(items, start=1):
            total_size += int(ph.get("size") or 0)
            max_mtime = max(max_mtime, int(ph.get("mtime") or 0))
            pname = os.path.splitext(ph.get("name", f"照片{idx}"))[0].replace("$", "_").replace("#", "_")
            purl = f"{base_url}/api/tvbox/photo_video?path={quote(ph['path'], safe='')}&token={quote(ph['token'], safe='')}"
            play_parts.append(f"{idx}. {pname}${purl}")
        dt_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(max_mtime)) if max_mtime else ""
        vod_list.append({
            "vod_id": vid,
            "vod_name": f"📁 {aname} (幻灯片轮播)",
            "type_id": alb_to_tid.get(aname, 1),
            "type_name": aname,
            "vod_pic": pic_url,
            "vod_remarks": f"共 {len(items)} 张 · 自动连播",
            "vod_time": dt_str,
            "vod_year": time.strftime("%Y", time.localtime(max_mtime)) if max_mtime else "",
            "vod_area": "NovaNAS 相册",
            "vod_lang": "1080P",
            "vod_actor": "",
            "vod_director": aname,
            "vod_content": f"相册: /Photos/{aname} | 共 {len(items)} 张照片 | 每张停留10秒，可遥控器暂停或切下一张",
            "vod_play_from": "幻灯片播放",
            "vod_play_url": "#".join(play_parts),
            "_sort_pin": 1,
            "_mtime": max_mtime,
            "_search": (aname + " 幻灯片 " + " ".join(x.get("name", "") for x in items)).lower(),
        })

    # 2. Individual photos on the poster wall
    for ph in photos:
        aname = _album_name(ph.get("path", ""))
        vid = "img_" + hashlib.md5(ph["path"].encode("utf-8")).hexdigest()[:10]
        pname = os.path.splitext(ph.get("name", "照片"))[0]
        pic_url = f"{base_url}/api/files/thumb?path={quote(ph['path'], safe='')}&token={quote(ph['token'], safe='')}"
        play_url = f"{base_url}/api/tvbox/photo_video?path={quote(ph['path'], safe='')}&token={quote(ph['token'], safe='')}"
        mtime = int(ph.get("mtime") or 0)
        size = int(ph.get("size") or 0)
        dt_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(mtime)) if mtime else ""
        ext_up = (ph.get("ext") or "IMG").upper()
        vod_list.append({
            "vod_id": vid,
            "vod_name": pname,
            "type_id": alb_to_tid.get(aname, 1),
            "type_name": aname,
            "vod_pic": pic_url,
            "vod_remarks": f"{ext_up} · {_format_size_short(size)}",
            "vod_time": dt_str,
            "vod_year": time.strftime("%Y", time.localtime(mtime)) if mtime else "",
            "vod_area": "NovaNAS 相册",
            "vod_lang": "1080P",
            "vod_actor": "",
            "vod_director": aname,
            "vod_content": f"路径: {ph['path']} | 大小: {_format_size_short(size)} | 修改时间: {dt_str}",
            "vod_play_from": "全屏查看",
            "vod_play_url": f"高清全屏${play_url}",
            "_sort_pin": 0,
            "_mtime": mtime,
            "_search": (pname + " " + aname + " " + ph.get("path", "")).lower(),
        })

    vod_list.sort(key=lambda x: (x["_sort_pin"], x["_mtime"]), reverse=True)

    ids_param = (qs.get("ids", [""])[0] or "").strip()
    wd_param = (qs.get("wd", [""])[0] or "").strip().lower()
    t_param = (qs.get("t", [""])[0] or "").strip()
    try:
        pg = max(1, int(qs.get("pg", ["1"])[0] or "1"))
    except ValueError:
        pg = 1
    limit = 30

    filtered = vod_list
    if ids_param:
        wanted = {x.strip() for x in ids_param.split(",") if x.strip()}
        filtered = [x for x in vod_list if x["vod_id"] in wanted]
    elif wd_param:
        filtered = [x for x in vod_list if wd_param in x["_search"]]
    elif t_param and t_param != "1":
        try:
            tid = int(t_param)
            filtered = [x for x in vod_list if x["type_id"] == tid]
        except ValueError:
            filtered = [x for x in vod_list if x["type_name"] == t_param]

    total = len(filtered)
    pagecount = max(1, (total + limit - 1) // limit)
    start = (pg - 1) * limit
    page_items = [{k: v for k, v in item.items() if not k.startswith("_")} for item in filtered[start : start + limit]]

    res = {
        "code": 1,
        "msg": "数据列表",
        "page": pg,
        "pagecount": pagecount,
        "limit": str(limit),
        "total": total,
        "list": page_items,
    }
    if not ids_param and not wd_param:
        res["class"] = classes
    return res


# ================= Native NovaNAS AI Agent Engine =================
_ai_lock = threading.Lock()

AI_DEFAULT_CONFIG = {
    "base_url": "https://aihub.dog/v1",
    "api_key": "",
    "model": "gpt-6.2-sol",
    "use_proxy": False,
    "enable_tools": True,
    "system_prompt": (
        "你是 NovaNAS 智能管家，运行在用户的华为 nova 2s 个人私有云 NAS 上。"
        "你既可以联网搜索实时资讯和读取网页内容（使用 web_search / fetch_webpage 工具），"
        "也可以调用内置 NAS 工具实时查看 NAS 状态、搜索/读取文件、查看或写入跨端剪贴板、"
        "管理 qBittorrent 磁力下载以及查看本地漫画书架。回答请简洁清晰、使用中文 Markdown 格式。"
    ),
}

AI_TOOLS_SPEC = [
    {
        "type": "function",
        "function": {
            "name": "get_nas_status",
            "description": "获取 NovaNAS 手机实时状态：CPU、内存、存储空间、电池电量与温度、运行时间、局域网IP及各项服务运行状态。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_or_search_files",
            "description": "浏览 NAS 指定目录的文件列表，或按关键词全盘搜索 NAS 中的文件（如电影、文档、照片、漫画等）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "要浏览的目录路径，例如 '/'、'/Movies'、'/Downloads'、'/Photos'"},
                    "query": {"type": "string", "description": "可选：按文件名关键词全盘搜索（不为空时执行搜索）"},
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_text_file",
            "description": "读取 NAS 中某个文本/代码/Markdown/JSON 文件的内容（最多前 6000 字符），用于总结或分析。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "文件在 NAS 中的相对路径，例如 '/notes.txt'"},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_clipboard_notes",
            "description": "读取用户跨端临时剪贴板中最近的内容（文字、图片、临时文件列表）。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_clipboard_note",
            "description": "将一段文字、总结或链接写入跨端临时剪贴板，方便用户在手机和电脑上直接复制。",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string", "description": "要写入剪贴板的文字内容"},
                },
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "qbittorrent_status",
            "description": "查看 qBittorrent 磁力下载状态、DHT 节点数以及所有下载任务的进度、速度与大小。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "qbittorrent_add_magnet",
            "description": "向 qBittorrent 添加一条磁力链接（magnet:?...）或种子 URL 开始后台下载。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "磁力链接或种子 URL"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_local_comics",
            "description": "查看 NAS 本地漫画书架（/Comics）中已缓存的所有漫画及其章节数和阅读进度。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": "联网搜索实时信息（新闻、天气、教程、资料、最新动态等），返回网页标题、摘要和链接。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "要搜索的关键词"},
                    "max_results": {"type": "integer", "description": "返回结果数量，默认 6"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "fetch_webpage",
            "description": "联网抓取并提取指定网页（http/https）的正文纯文本内容，用于阅读文章、文档、GitHub 项目或总结链接。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "要读取的网页完整 URL"},
                },
                "required": ["url"],
            },
        },
    },
]


def _normalize_ai_base(url: str) -> str:
    u = (url or "").strip().rstrip("/")
    if not u:
        return "https://aihub.dog/v1"
    if not u.endswith("/v1"):
        u += "/v1"
    return u


def load_ai_config() -> dict:
    cfg = dict(AI_DEFAULT_CONFIG)
    saved = load_json_file(AI_CONFIG_PATH, {})
    if isinstance(saved, dict):
        cfg.update(saved)
    cfg["base_url"] = _normalize_ai_base(cfg.get("base_url", ""))
    return cfg


def save_ai_config(cfg: dict):
    save_json_file(AI_CONFIG_PATH, cfg)
    try:
        os.chmod(AI_CONFIG_PATH, 0o600)
    except OSError:
        pass


def _ai_http_request(method: str, endpoint: str, payload=None, cfg=None, timeout: int = 90):
    cfg = cfg or load_ai_config()
    api_key = (cfg.get("api_key") or "").strip()
    if not api_key:
        raise RuntimeError("尚未配置 API Key，请点击右上角「API 设置」填写")
    url = _normalize_ai_base(cfg.get("base_url", "")) + endpoint
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "User-Agent": "NovaNAS-Agent/1.0",
    }
    proxy_url = ""
    if cfg.get("use_proxy"):
        proxy_url = (load_pica_config().get("proxy") or "").strip()
    opener = _build_pica_opener(proxy_url)
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise RuntimeError(f"API HTTP {e.code}: {err_body or e.reason}")


def ai_list_models(cfg=None) -> list:
    data = _ai_http_request("GET", "/models", None, cfg=cfg, timeout=15)
    items = data.get("data") or []
    return sorted([str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")])


def _execute_ai_tool(name: str, args: dict) -> str:
    try:
        if name == "get_nas_status":
            info = {
                "ip": get_lan_ip(),
                "wan_url": CONFIG.get("wan_url", ""),
                "cpu_percent": read_cpu_percent(),
                "memory": read_memory(),
                "disk": read_disk(),
                "battery": read_battery(),
                "uptime_sec": read_uptime(),
                "services": get_services_status(),
            }
            return json.dumps(info, ensure_ascii=False)

        if name == "list_or_search_files":
            query = str(args.get("query") or "").strip().lower()
            rel_path = str(args.get("path") or "/").strip() or "/"
            if query:
                matches = []
                for root, dirs, files in os.walk(NAS_ROOT):
                    dirs[:] = [d for d in dirs if not d.startswith(".")]
                    for fn in files:
                        if fn.startswith("."):
                            continue
                        if query in fn.lower():
                            fp = os.path.join(root, fn)
                            try:
                                sz = os.path.getsize(fp)
                            except OSError:
                                sz = 0
                            matches.append({"path": to_rel_path(fp), "size": _format_size_short(sz)})
                            if len(matches) >= 40:
                                break
                    if len(matches) >= 40:
                        break
                return json.dumps({"query": query, "count": len(matches), "matches": matches}, ensure_ascii=False)
            full = safe_nas_path(rel_path)
            if not os.path.isdir(full):
                return json.dumps({"error": f"目录不存在：{rel_path}"}, ensure_ascii=False)
            entries = []
            for ent in sorted(os.scandir(full), key=lambda e: (not e.is_dir(), e.name.lower()))[:60]:
                if ent.name.startswith("."):
                    continue
                entries.append({
                    "name": ent.name,
                    "type": "dir" if ent.is_dir() else "file",
                    "size": _format_size_short(ent.stat().st_size) if ent.is_file() else "",
                })
            return json.dumps({"path": rel_path, "entries": entries}, ensure_ascii=False)

        if name == "read_text_file":
            rel_path = str(args.get("path") or "").strip()
            full = safe_nas_path(rel_path)
            if not os.path.isfile(full):
                return json.dumps({"error": f"文件不存在：{rel_path}"}, ensure_ascii=False)
            with open(full, "r", encoding="utf-8", errors="replace") as f:
                content = f.read(6000)
            return json.dumps({"path": rel_path, "content": content}, ensure_ascii=False)

        if name == "get_clipboard_notes":
            notes = cleanup_expired_notes()[:15]
            summary = []
            for n in notes:
                summary.append({
                    "type": n.get("type", "text"),
                    "text": (n.get("text") or "")[:500] if n.get("type", "text") == "text" else "",
                    "filename": n.get("filename", ""),
                    "size": _format_size_short(n.get("size", 0)) if n.get("size") else "",
                })
            return json.dumps({"count": len(summary), "items": summary}, ensure_ascii=False)

        if name == "add_clipboard_note":
            text = str(args.get("text") or "").strip()
            if not text:
                return json.dumps({"error": "内容不能为空"}, ensure_ascii=False)
            notes = cleanup_expired_notes()
            now = int(time.time())
            with _notes_lock:
                notes.insert(0, {
                    "id": f"n_{int(time.time() * 1000)}",
                    "type": "text",
                    "text": text[:10000],
                    "created": now,
                    "expires_at": now + CLIPBOARD_TTL,
                })
                save_json_file(NOTES_PATH, notes[:50])
                _bump_notes_version_locked()
            return json.dumps({"ok": True, "message": "已写入跨端临时剪贴板（24小时自动释放）"}, ensure_ascii=False)

        if name == "qbittorrent_status":
            with urllib.request.urlopen("http://127.0.0.1:8080/api/v2/transfer/info", timeout=5) as r:
                tinfo = json.loads(r.read().decode("utf-8", "ignore"))
            with urllib.request.urlopen("http://127.0.0.1:8080/api/v2/torrents/info", timeout=5) as r:
                torrents = json.loads(r.read().decode("utf-8", "ignore"))
            items = [{
                "name": t.get("name"),
                "state": t.get("state"),
                "progress_pct": round(float(t.get("progress") or 0) * 100, 1),
                "size": _format_size_short(int(t.get("size") or 0)),
                "dl_speed": _format_size_short(int(t.get("dlspeed") or 0)) + "/s",
            } for t in torrents[:20]]
            return json.dumps({
                "connection_status": tinfo.get("connection_status"),
                "dht_nodes": tinfo.get("dht_nodes"),
                "dl_speed": _format_size_short(int(tinfo.get("dl_info_speed") or 0)) + "/s",
                "torrents": items,
            }, ensure_ascii=False)

        if name == "qbittorrent_add_magnet":
            url = str(args.get("url") or "").strip()
            if not url:
                return json.dumps({"error": "磁力链接为空"}, ensure_ascii=False)
            req = urllib.request.Request(
                "http://127.0.0.1:8080/api/v2/torrents/add",
                data=urlencode({"urls": url}).encode("utf-8"),
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as r:
                resp_txt = r.read().decode("utf-8", "ignore")
            return json.dumps({"ok": True, "response": resp_txt[:200]}, ensure_ascii=False)

        if name == "list_local_comics":
            books = scan_local_comics()
            res = [{
                "title": b.get("title"),
                "chapters": b.get("chapters_count", 1),
                "progress": b.get("progress"),
            } for b in books[:40]]
            return json.dumps({"count": len(res), "books": res}, ensure_ascii=False)

        if name == "web_search":
            import html as _html
            query = str(args.get("query") or "").strip()
            limit = max(1, min(10, int(args.get("max_results") or 6)))
            if not query:
                return json.dumps({"error": "搜索关键词不能为空"}, ensure_ascii=False)
            url = f"https://cn.bing.com/search?q={quote(query)}"
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                "Accept-Language": "zh-CN,zh;q=0.9",
            })
            ctx = ssl._create_unverified_context()
            body = urllib.request.urlopen(req, timeout=10, context=ctx).read().decode("utf-8", "ignore")
            blocks = re.findall(r'<li class="b_algo"[^>]*>(.*?)</li>', body, re.S)
            results = []
            for b in blocks:
                m = re.search(r'<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>(.*?)</a></h2>', b, re.S)
                if not m:
                    continue
                p = re.search(r"<p[^>]*>(.*?)</p>", b, re.S)
                link = _html.unescape(m.group(1))
                title = _html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip()
                snip = _html.unescape(re.sub(r"<[^>]+>", "", p.group(1))).strip() if p else ""
                results.append({"title": title, "snippet": snip[:260], "url": link})
                if len(results) >= limit:
                    break
            return json.dumps({"query": query, "count": len(results), "results": results}, ensure_ascii=False)

        if name == "fetch_webpage":
            import html as _html
            target_url = str(args.get("url") or "").strip()
            parsed = urlparse(target_url)
            if parsed.scheme not in ("http", "https"):
                return json.dumps({"error": "仅支持 http/https 链接"}, ensure_ascii=False)
            proxy_url = (load_pica_config().get("proxy") or "").strip()
            opener = _build_pica_opener("")
            req = urllib.request.Request(target_url, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            })
            try:
                raw = opener.open(req, timeout=12).read(250000).decode("utf-8", "ignore")
            except Exception:
                if proxy_url:
                    raw = _build_pica_opener(proxy_url).open(req, timeout=12).read(250000).decode("utf-8", "ignore")
                else:
                    raise
            raw = re.sub(r"<(script|style|noscript|svg|header|footer|nav)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
            text = _html.unescape(re.sub(r"<[^>]+>", " ", raw))
            text = re.sub(r"\s+", " ", text).strip()
            return json.dumps({"url": target_url, "content": text[:5000]}, ensure_ascii=False)

        return json.dumps({"error": f"未知工具：{name}"}, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)


def run_ai_agent_chat(session_id: str, user_msg: str, model_override: str = "") -> dict:
    cfg = load_ai_config()
    model = (model_override or cfg.get("model") or "gpt-6.2-sol").strip()
    enable_tools = bool(cfg.get("enable_tools", True))

    with _ai_lock:
        sessions = load_json_file(AI_HISTORY_PATH, [])
        sess = next((s for s in sessions if s.get("id") == session_id), None)
        if not sess:
            sess = {
                "id": session_id or f"s_{int(time.time() * 1000)}",
                "title": user_msg[:24] or "新对话",
                "created": int(time.time()),
                "updated": int(time.time()),
                "messages": [],
            }
            sessions.insert(0, sess)
        history_msgs = list(sess.get("messages") or [])

    api_msgs = []
    sys_prompt = (cfg.get("system_prompt") or AI_DEFAULT_CONFIG["system_prompt"]).strip()
    if sys_prompt:
        api_msgs.append({"role": "system", "content": sys_prompt})
    # Keep last 16 turns for context efficiency
    for m in history_msgs[-16:]:
        if m.get("role") in ("user", "assistant") and m.get("content"):
            api_msgs.append({"role": m["role"], "content": m["content"]})
    api_msgs.append({"role": "user", "content": user_msg})

    tool_trace = []
    final_reply = ""
    for _round in range(5):
        payload = {"model": model, "messages": api_msgs}
        if enable_tools:
            payload["tools"] = AI_TOOLS_SPEC
            payload["tool_choice"] = "auto"
        resp = _ai_http_request("POST", "/chat/completions", payload, cfg=cfg, timeout=90)
        choices = resp.get("choices") or []
        if not choices:
            raise RuntimeError("模型未返回有效回复")
        msg = choices[0].get("message") or {}
        tcalls = msg.get("tool_calls") or []
        if tcalls and enable_tools:
            api_msgs.append(msg)
            for tc in tcalls:
                fn = tc.get("function") or {}
                fname = fn.get("name") or ""
                raw_args = fn.get("arguments") or "{}"
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
                except Exception:
                    parsed_args = {}
                result_str = _execute_ai_tool(fname, parsed_args)
                tool_trace.append({"name": fname, "args": parsed_args, "result": result_str[:300]})
                api_msgs.append({
                    "role": "tool",
                    "tool_call_id": tc.get("id") or f"call_{_round}",
                    "name": fname,
                    "content": result_str,
                })
            continue
        final_reply = str(msg.get("content") or "").strip()
        break

    if not final_reply:
        final_reply = "（模型未返回文本内容）"

    now = int(time.time())
    with _ai_lock:
        sessions = load_json_file(AI_HISTORY_PATH, [])
        sess = next((s for s in sessions if s.get("id") == session_id), None)
        if not sess:
            sess = {
                "id": session_id or f"s_{now}",
                "title": user_msg[:24] or "新对话",
                "created": now,
                "updated": now,
                "messages": [],
            }
            sessions.insert(0, sess)
        if not sess.get("messages"):
            sess["title"] = user_msg[:24] or "新对话"
        sess["messages"].append({"role": "user", "content": user_msg, "ts": now})
        sess["messages"].append({
            "role": "assistant",
            "content": final_reply,
            "tools": tool_trace,
            "model": model,
            "ts": now,
        })
        sess["messages"] = sess["messages"][-60:]
        sess["updated"] = now
        sessions.sort(key=lambda x: x.get("updated", 0), reverse=True)
        save_json_file(AI_HISTORY_PATH, sessions[:20])

    return {"session": sess, "reply": final_reply, "tools": tool_trace, "model": model}


_NANO_AGENT_INSTANCE = None


def get_nano_agent():
    global _NANO_AGENT_INSTANCE
    if _NANO_AGENT_INSTANCE is None:
        import agent_engine

        def _get_nas_status():
            return {
                "ip": get_lan_ip(),
                "wan_url": CONFIG.get("wan_url", ""),
                "cpu_percent": read_cpu_percent(),
                "memory": read_memory(),
                "disk": read_disk(),
                "battery": read_battery(),
                "uptime_sec": read_uptime(),
                "services": get_services_status(),
            }

        def _list_or_search_files(args):
            return _execute_ai_tool("list_or_search_files", args)

        def _read_text_file(args):
            return _execute_ai_tool("read_text_file", args)

        def _get_clipboard():
            return _execute_ai_tool("get_clipboard_notes", {})

        def _add_clipboard(txt):
            return _execute_ai_tool("add_clipboard_note", {"text": txt})

        def _qb_status():
            return _execute_ai_tool("qbittorrent_status", {})

        def _qb_add(url):
            return _execute_ai_tool("qbittorrent_add_magnet", {"url": url})

        def _local_comics():
            return _execute_ai_tool("list_local_comics", {})

        _NANO_AGENT_INSTANCE = agent_engine.NanoAgentRuntime(
            BASE_DIR,
            NAS_ROOT,
            {
                "get_nas_status": _get_nas_status,
                "list_or_search_files": _list_or_search_files,
                "read_text_file": _read_text_file,
                "safe_nas_path": safe_nas_path,
                "get_clipboard_notes": _get_clipboard,
                "add_clipboard_note": _add_clipboard,
                "qbittorrent_status": _qb_status,
                "qbittorrent_add_magnet": _qb_add,
                "list_local_comics": _local_comics,
                "get_proxy": lambda: (load_pica_config().get("proxy") or "").strip(),
                "build_opener": _build_pica_opener,
            },
        )
    return _NANO_AGENT_INSTANCE


class NovaNASHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _send_json(self, data, status=200, extra_headers=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 2 * 1024 * 1024:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _is_authenticated(self) -> bool:
        cookie_hdr = self.headers.get("Cookie", "")
        if not cookie_hdr:
            return False
        c = cookies.SimpleCookie()
        try:
            c.load(cookie_hdr)
        except Exception:
            return False
        morsel = c.get("novanas_session")
        if not morsel:
            return False
        return verify_session_token(morsel.value)

    def _serve_static(self, rel: str):
        if rel in ("", "/"):
            rel = "index.html"
        else:
            rel = rel.lstrip("/")
        full = os.path.realpath(os.path.join(STATIC_DIR, rel))
        if not full.startswith(os.path.realpath(STATIC_DIR) + os.sep) and full != os.path.realpath(STATIC_DIR):
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return
        ctype, _ = mimetypes.guess_type(full)
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if rel == "play.html":
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        versioned_asset = rel in ("style.css", "app.js", "hls.min.js") and "v" in parse_qs(urlparse(self.path).query)
        if versioned_asset or (rel.startswith("wallpapers/") and rel.endswith(".webp")) or rel == "login-bg.webp":
            self.send_header("Cache-Control", "public, max-age=2592000, immutable")
        else:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.end_headers()
        if self.command == "HEAD":
            return
        self.wfile.write(data)

    def _serve_raw_file(self, rel_path: str, force_download: bool, token: str):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return

        file_size = os.path.getsize(full)
        ctype, _ = mimetypes.guess_type(full)
        ext = os.path.splitext(full)[1].lower()
        if ext == ".pdf":
            ctype = "application/pdf"
        elif not ctype:
            if ext == ".mkv":
                ctype = "video/x-matroska"
            elif ext == ".mp4":
                ctype = "video/mp4"
            else:
                ctype = "application/octet-stream"

        range_hdr = self.headers.get("Range")
        start = 0
        end = file_size - 1
        status = 200

        if range_hdr and range_hdr.startswith("bytes="):
            try:
                spec = range_hdr.split("=", 1)[1].split(",")[0].strip()
                s_str, e_str = spec.split("-", 1)
                if s_str:
                    start = int(s_str)
                    end = int(e_str) if e_str else file_size - 1
                else:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                    end = file_size - 1
                if start >= file_size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                status = 206
            except Exception:
                start = 0
                end = file_size - 1
                status = 200

        length = max(0, end - start + 1) if file_size > 0 else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        fname = quote(os.path.basename(full))
        if force_download:
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{fname}")
        elif ext == ".pdf":
            self.send_header("Content-Disposition", f"inline; filename*=UTF-8''{fname}")
        self.end_headers()

        if self.command == "HEAD" or length == 0:
            return
        try:
            with open(full, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(262144, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _serve_video_subtitles(self, rel_path: str, token: str):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self._send_json({"error": "非法路径"}, 403)
            return
        if not os.path.isfile(full):
            self._send_json({"error": "视频文件不存在"}, 404)
            return
        self._send_json(find_video_subtitles(full))

    def _serve_subtitle_vtt(self, rel_path: str, token: str, offset_str: str = "0"):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return
        ext = os.path.splitext(full)[1].lower()
        if ext not in SUBTITLE_EXTS:
            self.send_error(415, "Unsupported subtitle format")
            return
        try:
            fsize = os.path.getsize(full)
        except OSError:
            self.send_error(404)
            return
        if fsize > SUBTITLE_MAX_BYTES:
            self.send_error(413, "Subtitle file too large")
            return
        try:
            offset_sec = float(offset_str or 0.0)
            if not (-600.0 <= offset_sec <= 600.0):
                offset_sec = 0.0
        except (TypeError, ValueError):
            offset_sec = 0.0
        try:
            with open(full, "rb") as f:
                raw = f.read()
            vtt_bytes = subtitle_to_vtt(raw, ext, offset_sec).encode("utf-8")
        except Exception as e:
            self.send_error(500, str(e))
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/vtt; charset=utf-8")
        self.send_header("Content-Length", str(len(vtt_bytes)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            self.wfile.write(vtt_bytes)
        except (BrokenPipeError, ConnectionResetError):
            pass

    _AI_ARTIFACT_SECRET_FILES = {
        "config.json", "ai_config.json", "pc_agent_config.json", "mihomo_meta.json",
        "pica_config.json", "vault_data.json", "ncm_cookie.txt", "ai_mcp.json", ".env",
    }

    def _resolve_ai_artifact(self, raw_path: str) -> str:
        p = unquote(str(raw_path or "")).strip()
        if not p:
            raise ValueError("路径为空")
        if p.startswith("file://"):
            p = p[7:]
        # Strip accidental line/col anchors like #L10 or :12
        p = re.sub(r"#L\d+(?:-L?\d+)?$", "", p)
        p = p.replace("\\", "/")

        candidates = []
        if p.startswith("~"):
            candidates.append(os.path.expanduser(p))
        elif p.startswith("/"):
            candidates.append(p)
            # Also try as NAS virtual path (e.g. /Files/a.svg, /Notes/b.md, /SDCard/c.png)
            try:
                candidates.append(safe_nas_path(p))
            except Exception:
                pass
        else:
            candidates.append(os.path.join(BASE_DIR, p))
            try:
                candidates.append(safe_nas_path("/" + p))
            except Exception:
                pass

        allowed_roots = [os.path.realpath(NAS_ROOT), os.path.realpath(BASE_DIR)]
        sd = detect_external_sd()
        if sd and sd.get("root_path"):
            allowed_roots.append(os.path.realpath(sd["root_path"]))
        if os.path.isdir("/tmp"):
            allowed_roots.append(os.path.realpath("/tmp"))

        chosen = ""
        for cand in candidates:
            real_c = os.path.realpath(cand)
            if os.path.isfile(real_c):
                chosen = real_c
                break
        if not chosen:
            # Return the first valid-root candidate so caller gets clean 404
            raise FileNotFoundError("文件不存在或已被移动")

        if not any(chosen == r or chosen.startswith(r + os.sep) for r in allowed_roots):
            raise PermissionError("禁止访问该路径")
        if os.path.dirname(chosen) == os.path.realpath(BASE_DIR) and os.path.basename(chosen) in self._AI_ARTIFACT_SECRET_FILES:
            raise PermissionError("禁止预览敏感配置文件")
        return chosen

    @staticmethod
    def _classify_artifact_kind(full_path: str) -> str:
        ext = os.path.splitext(full_path)[1].lower()
        if ext == ".svg":
            return "svg"
        if ext in (".html", ".htm"):
            return "html"
        if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico", ".avif"):
            return "image"
        if ext in (".md", ".markdown"):
            return "markdown"
        if ext == ".pdf":
            return "pdf"
        if ext in (".mp4", ".webm", ".mov", ".mkv", ".m4v"):
            return "video"
        if ext in (".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"):
            return "audio"
        if ext in (
            ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".scss", ".less",
            ".json", ".jsonl", ".yaml", ".yml", ".toml", ".xml", ".sh", ".bash", ".zsh",
            ".txt", ".log", ".csv", ".tsv", ".ini", ".conf", ".cfg", ".sql", ".go", ".rs",
            ".c", ".cpp", ".h", ".hpp", ".java", ".kt", ".vue", ".svelte", ".dockerfile",
        ):
            return "code"
        try:
            if os.path.getsize(full_path) <= 131072:
                with open(full_path, "rb") as f:
                    sample = f.read(4096)
                if b"\x00" not in sample:
                    sample.decode("utf-8")
                    return "code"
        except Exception:
            pass
        return "other"

    def _serve_ai_artifact(self, raw_path: str, mode: str = "meta"):
        if not self._is_authenticated():
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = self._resolve_ai_artifact(raw_path)
        except FileNotFoundError as e:
            if mode == "meta":
                self._send_json({"ok": False, "exists": False, "error": str(e)}, 404)
            else:
                self.send_error(404, str(e))
            return
        except (ValueError, PermissionError) as e:
            if mode == "meta":
                self._send_json({"ok": False, "error": str(e)}, 403)
            else:
                self.send_error(403, str(e))
            return

        ext = os.path.splitext(full)[1].lower()
        name = os.path.basename(full)
        st = os.stat(full)
        kind = self._classify_artifact_kind(full)

        # Compute NAS virtual path if inside NAS_ROOT or external SDCard
        nas_rel = ""
        nas_dir = ""
        real_nas = os.path.realpath(NAS_ROOT)
        sd = detect_external_sd()
        sd_root = os.path.realpath(sd["root_path"]) if (sd and sd.get("root_path")) else ""
        if full.startswith(real_nas + os.sep) or (sd_root and full.startswith(sd_root + os.sep)):
            nas_rel = to_rel_path(full)
            nas_dir = posixpath.dirname(nas_rel) or "/"

        if mode == "meta":
            display_path = nas_rel or full
            real_base = os.path.realpath(BASE_DIR)
            if not nas_rel and full.startswith(real_base + os.sep):
                display_path = "~/novanas/" + os.path.relpath(full, real_base).replace(os.sep, "/")
            enc = quote(raw_path, safe="")
            content = ""
            truncated = False
            if kind in ("svg", "html", "markdown", "code"):
                try:
                    max_bytes = 262144
                    with open(full, "rb") as f:
                        raw_b = f.read(max_bytes + 1)
                    if len(raw_b) > max_bytes:
                        raw_b = raw_b[:max_bytes]
                        truncated = True
                    content = raw_b.decode("utf-8", errors="replace")
                except Exception:
                    content = ""
            self._send_json({
                "ok": True,
                "exists": True,
                "name": name,
                "ext": ext,
                "kind": kind,
                "size": st.st_size,
                "mtime": int(st.st_mtime),
                "display_path": display_path,
                "nas_rel": nas_rel,
                "nas_dir": nas_dir,
                "can_edit": bool(nas_rel and kind in ("svg", "html", "markdown", "code")),
                "raw_url": f"/api/ai/artifact?path={enc}&mode=raw&t={int(st.st_mtime)}",
                "download_url": f"/api/ai/artifact?path={enc}&mode=download",
                "content": content,
                "truncated": truncated,
            })
            return

        # Raw / Download streaming with Range support
        file_size = st.st_size
        ctype, _ = mimetypes.guess_type(full)
        if ext == ".svg":
            ctype = "image/svg+xml; charset=utf-8"
        elif ext in (".html", ".htm"):
            ctype = "text/html; charset=utf-8"
        elif ext == ".pdf":
            ctype = "application/pdf"
        elif kind in ("markdown", "code"):
            ctype = "text/plain; charset=utf-8"
        elif not ctype:
            ctype = "application/octet-stream"

        range_hdr = self.headers.get("Range")
        start = 0
        end = file_size - 1
        status = 200
        if range_hdr and range_hdr.startswith("bytes="):
            try:
                spec = range_hdr.split("=", 1)[1].split(",")[0].strip()
                s_str, e_str = spec.split("-", 1)
                if s_str:
                    start = int(s_str)
                    end = int(e_str) if e_str else file_size - 1
                else:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                    end = file_size - 1
                if start >= file_size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                status = 206
            except Exception:
                start, end, status = 0, file_size - 1, 200

        length = max(0, end - start + 1) if file_size > 0 else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        fname = quote(name)
        if mode == "download":
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{fname}")
        else:
            self.send_header("Content-Disposition", f"inline; filename*=UTF-8''{fname}")
        self.end_headers()
        if self.command == "HEAD" or length == 0:
            return
        try:
            with open(full, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(262144, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _serve_remux_video(self, rel_path: str, token: str, mode: str = "remux", start_sec: str = "0"):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return

        real_full = os.path.realpath(full)
        alpine_dir = os.path.expanduser("~/alpine")
        native_ffmpeg = shutil.which("ffmpeg")
        try:
            ss_val = max(0.0, float(start_sec or 0.0))
        except (TypeError, ValueError):
            ss_val = 0.0
        ss_args = ["-ss", f"{ss_val:.2f}"] if ss_val > 1.0 else []
        if mode == "transcode":
            ff_args = [
                "-hide_banner", "-loglevel", "error",
                *ss_args,
                "-i", real_full,
                "-map", "0:v:0", "-map", "0:a:0?",
                "-vf", "scale='min(1280,iw)':-2",
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-ac", "2",
                "-movflags", "frag_keyframe+empty_moov+default_base_moof",
                "-f", "mp4", "pipe:1",
            ]
        else:
            ff_args = [
                "-hide_banner", "-loglevel", "error",
                *ss_args,
                "-i", real_full,
                "-map", "0:v:0", "-map", "0:a:0?",
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "192k", "-ac", "2",
                "-movflags", "frag_keyframe+empty_moov+default_base_moof",
                "-f", "mp4", "pipe:1",
            ]

        if native_ffmpeg:
            cmd = [native_ffmpeg] + ff_args
        elif os.path.isdir(alpine_dir):
            cmd = [
                "proot", "--link2symlink", "-0",
                "-r", alpine_dir,
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", "/sdcard:/sdcard",
                "-b", "/storage:/storage",
                "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root",
                "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "/usr/bin/ffmpeg",
            ] + ff_args
        else:
            self.send_error(500, "ffmpeg not available")
            return

        env = os.environ.copy()
        env.pop("LD_PRELOAD", None)
        proc = None
        try:
            proc = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=65536)
            first = proc.stdout.read(32768)
            if not first:
                self.send_error(502, "ffmpeg produced no output")
                return
            self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            self.wfile.write(first)
            while True:
                chunk = proc.stdout.read(32768)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            pass
        finally:
            if proc is not None:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass

    def _proxy_pc_rdp_ws(self, query_string: str):
        import select
        import life_tools
        cfg = life_tools.load_pc_config(BASE_DIR)
        host = (cfg.get("host") or "").strip()
        port = int(cfg.get("rdp_bridge_port") or 9877)
        if not host:
            self._send_json({"error": "PC Agent host not configured"}, 400)
            return
        if (self.headers.get("Upgrade") or "").lower() != "websocket":
            self._send_json({"error": "WebSocket upgrade required"}, 426)
            return

        up = None
        try:
            try:
                up = socket.create_connection((host, port), timeout=5)
            except OSError:
                new_host = life_tools._discover_pc_ip(BASE_DIR, cfg, failed_host=host)
                if not new_host:
                    raise
                host = new_host
                up = socket.create_connection((host, port), timeout=5)
            up.settimeout(None)
            try:
                up.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except Exception:
                pass

            target = f"/?{query_string}" if query_string else "/"
            req_lines = [
                f"GET {target} HTTP/1.1",
                f"Host: {host}:{port}",
                "Upgrade: websocket",
                "Connection: Upgrade",
            ]
            for h in ("Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Protocol", "Origin"):
                v = self.headers.get(h)
                if v:
                    req_lines.append(f"{h}: {v}")
            raw_req = ("\r\n".join(req_lines) + "\r\n\r\n").encode("utf-8")
            up.sendall(raw_req)

            self.close_connection = True
            client_sock = self.connection
            socks = [client_sock, up]
            while True:
                rlist, _, xlist = select.select(socks, [], socks, 60.0)
                if xlist:
                    break
                if not rlist:
                    continue
                for s in rlist:
                    data = s.recv(65536)
                    if not data:
                        return
                    dst = up if s is client_sock else client_sock
                    dst.sendall(data)
        except Exception:
            pass
        finally:
            if up is not None:
                try:
                    up.close()
                except Exception:
                    pass

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/auth/status":
            if not self._is_authenticated():
                self._send_json({"authenticated": False})
                return
            via_cf = bool(self.headers.get("CF-Connecting-IP"))
            via_proxy = bool(self.headers.get("X-Real-IP"))
            self._send_json(
                {
                    "authenticated": True,
                    "default_password_changed": CONFIG.get("default_password_changed", False),
                    "lan_url": f"http://{get_lan_ip()}:{PORT}",
                    "wan_url": CONFIG.get("wan_url", ""),
                    "fast_wan_url": CONFIG.get("fast_wan_url", ""),
                    "via_wan": bool(via_cf or via_proxy),
                    "via_fast_wan": bool(via_proxy and not via_cf),
                }
            )
            return

        # Protect LAN-only unauthenticated TV/TVBox/IPTV endpoints when accessed via WAN tunnel/proxy
        if (self.headers.get("CF-Connecting-IP") or self.headers.get("X-Real-IP")) and not self._is_authenticated():
            if path in ("/tv", "/tv/", "/tvbox", "/tvbox/", "/api/tv/home", "/api/iptv/playlist.m3u", "/api/iptv/stream") or path.startswith("/api/tvbox/"):
                self._send_json({"error": "Unauthorized"}, 401)
                return

        if path == "/tv" or path == "/tv/":
            self._serve_static("tv.html")
            return

        # Public read-only shared memo page: /m/<token> and scoped image /m/<token>/img
        if path.startswith("/m/"):
            import life_tools
            parts = path.strip("/").split("/")
            tok = parts[1] if len(parts) >= 2 else ""
            memo = life_tools.get_shared_memo(BASE_DIR, tok)
            if not memo:
                html_404 = "<!DOCTYPE html><html lang='zh-CN'><meta charset='UTF-8'><body style='background:#090b10;color:#f4f1ea;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;'><div style='text-align:center;'><h2 style='color:#d4b483;'>分享链接已失效或不存在</h2><p style='opacity:.6;font-size:14px;'>该备忘录可能已被作者撤销分享或超过有效期。</p></div></body></html>".encode("utf-8")
                self.send_response(404)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(html_404)))
                self.end_headers()
                self.wfile.write(html_404)
                return
            if len(parts) == 3 and parts[2] == "img":
                rel_p = unquote(qs.get("path", [""])[0] or "").strip()
                # Security: ONLY allow serving image paths explicitly referenced inside this shared memo (doc or canvas)
                enc_p = quote(rel_p, safe="")
                content_str = str(memo.get("content") or "") + json.dumps(memo.get("canvas") or {}, ensure_ascii=False)
                if not rel_p or (rel_p not in content_str and enc_p not in content_str):
                    self._send_json({"error": "Forbidden"}, 403)
                    return
                try:
                    full_p = safe_nas_path(rel_p)
                    if not os.path.isfile(full_p):
                        self._send_json({"error": "Not found"}, 404)
                        return
                    ctype = mimetypes.guess_type(full_p)[0] or "image/webp"
                    with open(full_p, "rb") as f:
                        raw = f.read()
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                except Exception:
                    self._send_json({"error": "Not found"}, 404)
                return
            page_html = life_tools.render_shared_memo_html(memo, tok).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page_html)))
            self.end_headers()
            self.wfile.write(page_html)
            return

        if path == "/play" or path == "/play/":
            if not self._is_authenticated():
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self._serve_static("play.html")
            return

        if path == "/pc-desktop" or path == "/pc-desktop/":
            if not self._is_authenticated():
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self._serve_static("pc-desktop.html")
            return

        if path == "/api/pc/rdp/ws":
            if not self._is_authenticated():
                self._send_json({"error": "Unauthorized"}, 401)
                return
            self._proxy_pc_rdp_ws(parsed.query)
            return

        if path in ("/tvbox", "/tvbox/", "/api/tvbox/config.json"):
            host = self.headers.get("Host") or f"127.0.0.1:{PORT}"
            base_url = f"http://{host}"
            self._send_json(build_tvbox_config(base_url))
            return

        if path == "/api/tvbox/vod":
            host = self.headers.get("Host") or f"127.0.0.1:{PORT}"
            base_url = f"http://{host}"
            self._send_json(build_tvbox_vod(base_url, qs))
            return

        if path == "/api/tvbox/photos":
            host = self.headers.get("Host") or f"127.0.0.1:{PORT}"
            base_url = f"http://{host}"
            self._send_json(build_tvbox_photos(base_url, qs))
            return

        if path == "/api/tvbox/photo_video":
            rel = qs.get("path", [""])[0]
            tok = qs.get("token", [""])[0]
            if not self._is_authenticated() and not verify_media_token(rel, tok):
                self._send_json({"error": "Unauthorized"}, 401)
                return
            try:
                full = safe_nas_path(rel)
            except ValueError:
                self.send_error(403)
                return
            if not os.path.isfile(full):
                self.send_error(404)
                return
            mp4_path = get_or_create_photo_mp4(full, duration=10)
            if not mp4_path or not os.path.isfile(mp4_path):
                self.send_error(500, "Failed to render photo frame")
                return
            file_size = os.path.getsize(mp4_path)
            range_hdr = self.headers.get("Range")
            start = 0
            end = file_size - 1
            status = 200
            if range_hdr and range_hdr.startswith("bytes="):
                spec = range_hdr[6:].split(",")[0].strip()
                if "-" in spec:
                    a, b = spec.split("-", 1)
                    if a.strip().isdigit():
                        start = int(a.strip())
                    if b.strip().isdigit():
                        end = min(int(b.strip()), file_size - 1)
                    if start > end or start >= file_size:
                        self.send_error(416)
                        return
                    status = 206
            length = end - start + 1
            self.send_response(status)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "public, max-age=86400")
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
            self.end_headers()
            try:
                with open(mp4_path, "rb") as f:
                    f.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = f.read(min(65536, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        if path == "/api/tvbox/live.txt":
            host = self.headers.get("Host") or f"127.0.0.1:{PORT}"
            base_url = f"http://{host}"
            use_proxy = qs.get("proxy", ["0"])[0] == "1"
            try:
                txt = build_tvbox_live_txt(base_url, use_proxy=use_proxy)
                data = txt.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
            except Exception as e:
                self.send_error(502, str(e))
            return

        if path == "/api/tv/home":
            media = scan_media()
            iptv_data = {"groups": [], "channels": [], "favorites": load_json_file(IPTV_FAVS_PATH, [])}
            try:
                _, txt = get_iptv_playlist_text("", False)
                parsed_ch = parse_m3u_channels(txt)
                iptv_data["groups"] = parsed_ch["groups"]
                iptv_data["channels"] = parsed_ch["channels"]
            except Exception:
                pass
            self._send_json({
                "videos": media.get("videos", []),
                "photos": media.get("photos", []),
                "iptv": iptv_data,
            })
            return

        if path == "/api/files/raw":
            rel = qs.get("path", [""])[0]
            dl = qs.get("download", ["0"])[0] == "1"
            tok = qs.get("token", [""])[0]
            self._serve_raw_file(rel, dl, tok)
            return

        if path == "/api/files/remux":
            rel = qs.get("path", [""])[0]
            tok = qs.get("token", [""])[0]
            mode = qs.get("mode", ["remux"])[0]
            ss = qs.get("ss", ["0"])[0]
            self._serve_remux_video(rel, tok, mode, ss)
            return

        if path == "/api/files/subtitles":
            rel = qs.get("path", [""])[0]
            tok = qs.get("token", [""])[0]
            self._serve_video_subtitles(rel, tok)
            return

        if path == "/api/files/subtitle":
            rel = qs.get("path", [""])[0]
            tok = qs.get("token", [""])[0]
            offset = qs.get("offset", ["0"])[0]
            self._serve_subtitle_vtt(rel, tok, offset)
            return

        if path == "/api/iptv/playlist.m3u":
            try:
                _, text = get_iptv_playlist_text("", False)
                data = text.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "audio/x-mpegurl; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except Exception as e:
                self.send_error(502, str(e))
            return

        if path == "/api/iptv/stream":
            target_url = qs.get("url", [""])[0]
            parsed_t = urlparse(target_url)
            if parsed_t.scheme not in ("http", "https"):
                self.send_error(400)
                return
            ctx = ssl._create_unverified_context()
            opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))
            req = urllib.request.Request(
                target_url,
                headers={
                    "User-Agent": "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/124.0.0.0",
                    "Accept": "*/*",
                },
            )
            try:
                resp = opener.open(req, timeout=15)
                final_url = resp.geturl() or target_url
                ctype = resp.headers.get("Content-Type", "application/octet-stream")
                is_m3u = (
                    "mpegurl" in ctype.lower()
                    or final_url.split("?")[0].lower().endswith(".m3u8")
                    or final_url.split("?")[0].lower().endswith(".m3u")
                )
                first_chunk = resp.read(65536)
                if is_m3u or first_chunk.lstrip().startswith(b"#EXTM3U"):
                    rest = resp.read()
                    resp.close()
                    text = (first_chunk + rest).decode("utf-8", errors="replace")
                    rewritten = rewrite_m3u8_content(text, final_url)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                    self.send_header("Content-Length", str(len(rewritten)))
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(rewritten)
                    return

                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-store")
                clen = resp.headers.get("Content-Length")
                if clen:
                    self.send_header("Content-Length", clen)
                else:
                    self.send_header("Connection", "close")
                self.end_headers()
                try:
                    if first_chunk:
                        self.wfile.write(first_chunk)
                    while True:
                        buf = resp.read(65536)
                        if not buf:
                            break
                        self.wfile.write(buf)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                finally:
                    resp.close()
            except Exception:
                self.send_error(502)
            return

        if path == "/api/files/thumb":
            rel = qs.get("path", [""])[0]
            tok = qs.get("token", [""])[0]
            if not self._is_authenticated() and not verify_media_token(rel, tok):
                self._send_json({"error": "Unauthorized"}, 401)
                return
            try:
                full = safe_nas_path(rel)
            except ValueError:
                self.send_error(403)
                return
            if not os.path.isfile(full):
                self.send_error(404)
                return
            thumb_path, ctype = get_or_create_thumb(full)
            if not thumb_path:
                if os.path.splitext(full)[1].lower() in VIDEO_EXTS:
                    self.send_error(404)
                else:
                    self._serve_raw_file(rel, False, "")
                return
            etag = f'"{os.path.basename(thumb_path)}"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "public, max-age=31536000, immutable")
                self.end_headers()
                return
            with open(thumb_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            self.end_headers()
            self.wfile.write(data)
            return

        if path.startswith("/api/"):
            if not self._is_authenticated():
                self._send_json({"error": "Unauthorized"}, 401)
                return

            if path == "/api/system":
                self._send_json(
                    {
                        "device": "Huawei nova 2s (Kirin 960)",
                        "ip": get_lan_ip(),
                        "uptime": read_uptime(),
                        "cpu": read_cpu_percent(),
                        "memory": read_memory(),
                        "disk": read_disk(),
                        "net": read_net_speed(),
                        "battery": read_battery(),
                        "services": get_services_status(),
                        "default_password_changed": CONFIG.get("default_password_changed", False),
                    }
                )
                return

            if path == "/api/files/list":
                rel = qs.get("path", ["/"])[0]
                try:
                    full = safe_nas_path(rel)
                except ValueError:
                    self._send_json({"error": "非法路径"}, 403)
                    return
                if not os.path.isdir(full):
                    self._send_json({"error": "目录不存在"}, 404)
                    return
                items = []
                exp_ts = int(time.time()) + 86400
                for entry in os.scandir(full):
                    if entry.name.startswith("."):
                        continue
                    try:
                        st = entry.stat()
                        is_dir = entry.is_dir()
                    except OSError:
                        continue
                    entry_rel = to_rel_path(entry.path)
                    cat = file_category(entry.name, is_dir)
                    item = {
                        "name": entry.name,
                        "path": entry_rel,
                        "is_dir": is_dir,
                        "category": cat,
                        "size": 0 if is_dir else st.st_size,
                        "mtime": int(st.st_mtime),
                    }
                    if not is_dir:
                        item["token"] = make_media_token(entry_rel, exp_ts)
                    items.append(item)
                items.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
                cur_rel = to_rel_path(full)
                sd_info = detect_external_sd()
                if cur_rel == "/" and sd_info and not any(x["name"] == "SDCard" for x in items):
                    items.insert(0, {
                        "name": "SDCard",
                        "path": "/SDCard",
                        "is_dir": True,
                        "category": "folder",
                        "size": 0,
                        "mtime": int(time.time()),
                        "is_sd": True,
                        "writable": bool(sd_info.get("writable")),
                    })
                self._send_json({"path": cur_rel, "items": items, "external_sd": sd_info})
                return

            if path == "/api/files/dirs":
                self._send_json({"dirs": list_all_dirs()})
                return

            if path == "/api/files/search":
                q = qs.get("q", [""])[0]
                self._send_json({"items": search_nas_files(q)})
                return

            if path == "/api/files/text":
                rel = qs.get("path", [""])[0]
                try:
                    full = safe_nas_path(rel)
                    if not os.path.isfile(full):
                        self._send_json({"error": "文件不存在"}, 404)
                        return
                    if os.path.getsize(full) > 2 * 1024 * 1024:
                        self._send_json({"error": "文件超过 2MB，暂不支持在线编辑"}, 400)
                        return
                    with open(full, "r", encoding="utf-8", errors="replace") as f:
                        content = f.read()
                    self._send_json({"path": to_rel_path(full), "name": os.path.basename(full), "content": content})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/anime/home":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                src = qs.get("source", ["modu"])[0]
                page = int(qs.get("page", ["1"])[0] or 1)
                latest = {"items": [], "page": 1, "pagecount": 1}
                try:
                    latest = anime_hub.get_latest_anime(BASE_DIR, source_key=src, page=page, proxy_url=px)
                except Exception as e:
                    latest["error"] = str(e)
                self._send_json({
                    "sources": anime_hub.list_sources(BASE_DIR),
                    "userdata": anime_hub.load_userdata(BASE_DIR),
                    "config": anime_hub.load_anime_config(BASE_DIR),
                    "latest": latest,
                })
                return

            if path == "/api/anime/trending":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                try:
                    self._send_json({"items": anime_hub.get_bgm_trending(limit=24, offset=0, proxy_url=px)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/browse":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                tag = qs.get("tag", [""])[0]
                sort = qs.get("sort", ["rank"])[0]
                page = int(qs.get("page", ["1"])[0] or 1)
                try:
                    self._send_json(anime_hub.get_bgm_browse(tag=tag, sort=sort, page=page, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/subject":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                sid = int(qs.get("id", ["0"])[0] or 0)
                try:
                    self._send_json(anime_hub.get_bgm_subject(sid, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/shop":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                force = qs.get("refresh", ["0"])[0] == "1"
                try:
                    self._send_json({"rules": anime_hub.get_kazumi_shop(BASE_DIR, proxy_url=px, force=force)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/resolve":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                page_u = qs.get("url", [""])[0]
                try:
                    self._send_json(anime_hub.resolve_episode_url(page_u, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/danmaku":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                title = qs.get("title", [""])[0]
                ep = int(qs.get("ep", ["1"])[0] or 1)
                try:
                    self._send_json(anime_hub.get_danmaku(BASE_DIR, title, ep_num=ep, proxy_url=px))
                except Exception as e:
                    self._send_json({"source": "加载失败", "count": 0, "comments": [], "error": str(e)})
                return

            if path == "/api/anime/calendar":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                try:
                    self._send_json({"days": anime_hub.get_bgm_calendar(proxy_url=px)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/latest":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                src = qs.get("source", ["modu"])[0]
                page = int(qs.get("page", ["1"])[0] or 1)
                try:
                    self._send_json(anime_hub.get_latest_anime(BASE_DIR, source_key=src, page=page, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/search":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                kw = qs.get("q", [""])[0]
                src = qs.get("source", ["all"])[0]
                try:
                    self._send_json(anime_hub.search_anime(BASE_DIR, kw, source_key=src, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/detail":
                import anime_hub
                px = (load_pica_config().get("proxy") or "").strip()
                src = qs.get("source", [""])[0]
                vid = qs.get("id", [""])[0]
                try:
                    self._send_json(anime_hub.get_anime_detail(BASE_DIR, src, vid, proxy_url=px))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/anime/img":
                target_url = qs.get("url", [""])[0]
                parsed_t = urlparse(target_url)
                if parsed_t.scheme not in ("http", "https"):
                    self.send_error(400)
                    return
                px = (load_pica_config().get("proxy") or "").strip()
                ctx = ssl._create_unverified_context()
                modes = ([px, ""] if px else [""])
                data = None
                ctype = "image/jpeg"
                for mpx in modes:
                    try:
                        h = [urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=ctx)]
                        req = urllib.request.Request(target_url, headers={"User-Agent": "Mozilla/5.0", "Referer": f"{parsed_t.scheme}://{parsed_t.netloc}/"})
                        with urllib.request.build_opener(*h).open(req, timeout=8) as r:
                            ctype = r.headers.get("Content-Type", "image/jpeg")
                            data = r.read(4 * 1024 * 1024)
                            break
                    except Exception:
                        continue
                if not data:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)
                return

            if path == "/api/anime/stream":
                target_url = qs.get("url", [""])[0]
                parsed_t = urlparse(target_url)
                if parsed_t.scheme not in ("http", "https"):
                    self.send_error(400)
                    return
                px = (load_pica_config().get("proxy") or "").strip()
                ctx = ssl._create_unverified_context()
                # Prefer direct for fast media streaming; fallback to Mihomo proxy if blocked
                modes = (["", px] if px else [""])
                resp = None
                range_hdr = self.headers.get("Range")
                for mpx in modes:
                    try:
                        h = [urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=ctx)]
                        hdrs = {
                            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
                            "Accept": "*/*",
                            "Referer": f"{parsed_t.scheme}://{parsed_t.netloc}/",
                        }
                        if range_hdr:
                            hdrs["Range"] = range_hdr
                        req = urllib.request.Request(target_url, headers=hdrs)
                        resp = urllib.request.build_opener(*h).open(req, timeout=14)
                        break
                    except Exception:
                        resp = None
                        continue
                if resp is None:
                    self.send_error(502, "Anime stream fetch failed")
                    return
                try:
                    final_url = resp.geturl() or target_url
                    ctype = resp.headers.get("Content-Type", "application/octet-stream")
                    is_m3u8 = (".m3u8" in final_url.lower()) or ("mpegurl" in ctype.lower())
                    if is_m3u8:
                        raw_text = resp.read(2 * 1024 * 1024).decode("utf-8", errors="ignore")
                        out_lines = []
                        for line in raw_text.splitlines():
                            s = line.strip()
                            if not s:
                                out_lines.append("")
                            elif s.startswith("#"):
                                def _rep(m):
                                    abs_u = urljoin(final_url, m.group(1))
                                    return f'URI="/api/anime/stream?url={quote(abs_u, safe="")}"'
                                out_lines.append(re.sub(r'URI="([^"]+)"', _rep, s))
                            else:
                                abs_u = urljoin(final_url, s)
                                out_lines.append(f"/api/anime/stream?url={quote(abs_u, safe='')}")
                        body_bytes = ("\n".join(out_lines) + "\n").encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                        self.send_header("Content-Length", str(len(body_bytes)))
                        self.send_header("Cache-Control", "no-store")
                        self.end_headers()
                        if self.command != "HEAD":
                            self.wfile.write(body_bytes)
                    else:
                        status_code = getattr(resp, "status", 200) or 200
                        self.send_response(status_code)
                        self.send_header("Content-Type", ctype)
                        self.send_header("Accept-Ranges", "bytes")
                        clen = resp.headers.get("Content-Length")
                        if clen:
                            self.send_header("Content-Length", clen)
                        crange = resp.headers.get("Content-Range")
                        if crange:
                            self.send_header("Content-Range", crange)
                        self.send_header("Cache-Control", "public, max-age=3600")
                        self.end_headers()
                        if self.command != "HEAD":
                            while True:
                                chunk = resp.read(131072)
                                if not chunk:
                                    break
                                self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                finally:
                    try:
                        resp.close()
                    except Exception:
                        pass
                return

            if path == "/api/games/list":
                import fun_features
                force = qs.get("refresh", ["0"])[0] == "1"
                meta = fun_features.load_games_meta(NAS_ROOT)
                self._send_json({
                    "games": fun_features.scan_games(NAS_ROOT, force_refresh=force),
                    "settings": meta.get("settings", {}),
                    "ejs_cache": fun_features.get_ejs_cache_stats(NAS_ROOT),
                    "cores": fun_features.CORE_LABELS,
                })
                return

            if path == "/api/games/saves":
                import fun_features
                gid = qs.get("id", [""])[0]
                self._send_json({"saves": fun_features.list_game_saves(NAS_ROOT, gid)})
                return

            if path == "/api/games/save":
                import fun_features
                gid = qs.get("id", [""])[0]
                slot = qs.get("slot", ["1"])[0]
                sp = fun_features.get_game_save_path(NAS_ROOT, gid, slot, for_read=True)
                if not os.path.isfile(sp):
                    self.send_error(404)
                    return
                with open(sp, "rb") as f:
                    raw = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
                return

            if path == "/api/games/save_thumb":
                import fun_features
                gid = qs.get("id", [""])[0]
                slot = qs.get("slot", ["1"])[0]
                tp = fun_features.get_game_save_thumb_path(NAS_ROOT, gid, slot)
                if not os.path.isfile(tp):
                    self.send_error(404)
                    return
                with open(tp, "rb") as f:
                    raw = f.read()
                ctype = "image/webp" if (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP") else ("image/png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg")
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "public, max-age=60")
                self.end_headers()
                self.wfile.write(raw)
                return

            if path.startswith("/api/games/ejs/"):
                import fun_features
                rel_asset = unquote(path[len("/api/games/ejs/"):])
                try:
                    proxy_url = (load_pica_config().get("proxy") or "").strip()
                    fp, ctype, hit = fun_features.fetch_ejs_asset(NAS_ROOT, rel_asset, proxy_url=proxy_url)
                    fsize = os.path.getsize(fp)
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(fsize))
                    self.send_header("Cache-Control", "public, max-age=2592000")
                    self.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
                    self.end_headers()
                    if self.command == "HEAD":
                        return
                    with open(fp, "rb") as f:
                        while True:
                            chunk = f.read(131072)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except ValueError as e:
                    self._send_json({"error": str(e)}, 400)
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/wol/devices":
                import fun_features
                self._send_json({"devices": fun_features.list_wol_devices(BASE_DIR)})
                return

            if path == "/api/music/list":
                import fun_features
                self._send_json({"tracks": fun_features.scan_music(NAS_ROOT)})
                return

            if path == "/api/music/lrc":
                import fun_features
                rel = qs.get("path", [""])[0]
                try:
                    full = safe_nas_path(rel)
                except ValueError:
                    self._send_json({"lines": []})
                    return
                self._send_json({"lines": fun_features.parse_lrc_file(full)})
                return

            if path == "/api/ytdlp/tasks":
                import fun_features
                self._send_json({
                    "tasks": fun_features.list_ytdlp_tasks(),
                    "cookies": fun_features.get_ytdlp_cookies_info(BASE_DIR),
                })
                return

            if path == "/api/bills":
                import life_tools
                month = qs.get("month", [""])[0]
                self._send_json(life_tools.get_bills_summary(BASE_DIR, month=month))
                return

            if path == "/api/memos":
                import life_tools
                res = life_tools.list_memos(BASE_DIR)
                res["share_base_url"] = (CONFIG.get("wan_url") or CONFIG.get("fast_wan_url") or "").strip().rstrip("/")
                self._send_json(res)
                return

            if path == "/api/bills/export":
                import life_tools
                month = qs.get("month", [""])[0]
                csv_txt = life_tools.export_bills_csv(BASE_DIR, month=month).encode("utf-8")
                fname = f"novanas_bills_{month or 'current'}.csv"
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", f"attachment; filename=\"{fname}\"")
                self.send_header("Content-Length", str(len(csv_txt)))
                self.end_headers()
                self.wfile.write(csv_txt)
                return

            if path == "/api/fitness/dashboard":
                import fitness_manager
                d = qs.get("date", [""])[0]
                res = fitness_manager.get_dashboard(BASE_DIR, d)
                # Report whether fitness cron reminders are currently enabled
                crons = get_nano_agent().list_crons()
                res["reminders"] = {
                    "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
                    "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
                }
                self._send_json(res)
                return

            if path == "/api/fitness/export":
                import fitness_manager
                csv_txt = fitness_manager.export_csv(BASE_DIR).encode("utf-8")
                fname = f"novanas_fitness_{fitness_manager.today_str()}.csv"
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", f"attachment; filename=\"{fname}\"")
                self.send_header("Content-Length", str(len(csv_txt)))
                self.end_headers()
                self.wfile.write(csv_txt)
                return

            if path == "/api/imgstudio/caps":
                import image_studio
                self._send_json(image_studio.get_capabilities())
                return

            if path == "/api/imgstudio/file":
                import image_studio
                iid = qs.get("id", [""])[0]
                thumb = qs.get("thumb", ["0"])[0] in ("1", "true", "yes")
                download = qs.get("download", ["0"])[0] in ("1", "true", "yes")
                try:
                    fpath, mime, fname = image_studio.resolve_file_for_serving(BASE_DIR, iid, thumb=thumb)
                    fsize = os.path.getsize(fpath)
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(fsize))
                    self.send_header("Cache-Control", "private, max-age=3600")
                    if download:
                        safe_ascii = re.sub(r"[^\x20-\x7e]", "_", fname).replace('"', "_") or "image"
                        self.send_header(
                            "Content-Disposition",
                            f"attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{quote(fname)}",
                        )
                    self.end_headers()
                    with open(fpath, "rb") as f:
                        while True:
                            chunk = f.read(256 * 1024)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except FileNotFoundError as e:
                    self._send_json({"error": str(e)}, 404)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/hot":
                import life_tools
                src = qs.get("source", ["bilibili"])[0]
                force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                try:
                    self._send_json(life_tools.get_hot_trends(src, force=force))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/privacy/lan":
                import life_tools
                force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                try:
                    self._send_json(life_tools.scan_lan_devices(BASE_DIR, force=force))
                except Exception as e:
                    self._send_json({"error": str(e)}, 500)
                return

            if path == "/api/privacy/speedtest/down":
                try:
                    mb = min(16, max(1, int(qs.get("mb", ["6"])[0])))
                except Exception:
                    mb = 6
                total_bytes = mb * 1024 * 1024
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(total_bytes))
                self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
                self.end_headers()
                chunk = b"\x55\xaa" * (128 * 1024)  # 256 KB
                rem = total_bytes
                try:
                    while rem > 0:
                        n = min(len(chunk), rem)
                        self.wfile.write(chunk[:n])
                        rem -= n
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return

            if path == "/api/privacy/vault/status":
                import life_tools
                self._send_json(life_tools.get_vault_status(BASE_DIR))
                return

            if path == "/api/pc/status":
                import life_tools
                self._send_json(life_tools.get_pc_status(BASE_DIR))
                return

            if path == "/api/ui/prefs":
                self._send_json({"pinned_apps": CONFIG.get("pinned_apps")})
                return

            if path == "/api/ncm/status":
                import ncm_client
                self._send_json(ncm_client.get_status(BASE_DIR))
                return

            if path == "/api/ncm/qr/create":
                import ncm_client
                try:
                    self._send_json(ncm_client.qr_create())
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/ncm/qr/check":
                import ncm_client
                key = qs.get("key", [""])[0]
                try:
                    self._send_json(ncm_client.qr_check(BASE_DIR, key))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/ncm/playlists":
                import ncm_client
                try:
                    self._send_json({"playlists": ncm_client.get_user_playlists(BASE_DIR)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/ncm/playlist":
                import ncm_client
                pid = qs.get("id", [""])[0]
                try:
                    self._send_json({"tracks": ncm_client.get_playlist_tracks(BASE_DIR, pid)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/ncm/daily":
                import ncm_client
                try:
                    self._send_json({"tracks": ncm_client.get_daily_recommend(BASE_DIR)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/ncm/search":
                import ncm_client
                q = qs.get("q", [""])[0]
                try:
                    self._send_json({"tracks": ncm_client.search_songs(BASE_DIR, q)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/ncm/lyric":
                import ncm_client
                sid = qs.get("id", [""])[0]
                try:
                    self._send_json(ncm_client.get_song_lyric(BASE_DIR, sid))
                except Exception:
                    self._send_json({"raw": "", "lines": []})
                return

            if path == "/api/ncm/playinfo":
                import ncm_client
                sid = qs.get("id", [""])[0]
                lvl = qs.get("level", ["exhigh"])[0]
                try:
                    self._send_json(ncm_client.get_play_bundle(BASE_DIR, sid, level=lvl))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/ncm/likelist":
                import ncm_client
                try:
                    self._send_json({"ids": ncm_client.get_likelist(BASE_DIR)})
                except Exception:
                    self._send_json({"ids": []})
                return

            if path == "/api/wallpapers":
                wp_dir = os.path.join(STATIC_DIR, "wallpapers")
                os.makedirs(wp_dir, exist_ok=True)
                wp_cfg_path = os.path.join(BASE_DIR, "wallpaper_config.json")
                wp_cfg = load_json_file(wp_cfg_path, {"mode": "random", "fixed": "", "interval": 30, "source": "builtin", "album_dir": ""})
                try:
                    interval_sec = max(5, min(86400, int(wp_cfg.get("interval", 30) or 30)))
                except (TypeError, ValueError):
                    interval_sec = 30
                source = str(wp_cfg.get("source") or "builtin").strip().lower()
                if source not in ("builtin", "album"):
                    source = "builtin"
                album_dir = str(wp_cfg.get("album_dir") or "").strip()
                req_album_dir = qs.get("album_dir", [None])[0]
                scan_dir = str(req_album_dir).strip() if req_album_dir is not None else album_dir
                include_album = (source == "album") or (qs.get("include_album", ["0"])[0] == "1") or (req_album_dir is not None)

                lst = []
                list_file = os.path.join(wp_dir, "list.json")
                if os.path.isfile(list_file):
                    try:
                        lst = json.load(open(list_file, "r", encoding="utf-8"))
                    except Exception:
                        lst = []
                # Ensure any custom_* / copied files on disk are included
                existing_set = set(lst)
                for fn in sorted(os.listdir(wp_dir)):
                    if fn.lower().endswith((".webp", ".jpg", ".jpeg", ".png")):
                        u = f"/wallpapers/{fn}"
                        if u not in existing_set:
                            lst.append(u)
                            existing_set.add(u)
                lst = [u for u in lst if os.path.isfile(os.path.join(STATIC_DIR, u.lstrip("/")))]

                # Discover NAS photo folders for quick selection
                album_dirs = []
                try:
                    photos_root = safe_nas_path("/Photos")
                    if os.path.isdir(photos_root):
                        album_dirs.append("/Photos")
                        for root_d, dirs, _ in os.walk(photos_root):
                            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
                            rel_root = "/" + os.path.relpath(root_d, NAS_ROOT).replace("\\", "/")
                            if rel_root != "/Photos":
                                album_dirs.append(rel_root)
                            if len(album_dirs) >= 30:
                                break
                    for top_name in sorted(os.listdir(NAS_ROOT)):
                        if top_name.startswith(".") or top_name == "Photos":
                            continue
                        tp = os.path.join(NAS_ROOT, top_name)
                        if os.path.isdir(tp):
                            album_dirs.append("/" + top_name)
                except Exception:
                    pass
                if album_dir and album_dir not in album_dirs:
                    album_dirs.insert(0, album_dir)

                album_list = []
                if include_album:
                    try:
                        target_rel = scan_dir if scan_dir else "/Photos"
                        target_abs = safe_nas_path(target_rel)
                        if os.path.isdir(target_abs):
                            found = []
                            for r_d, dirs, files in os.walk(target_abs):
                                dirs[:] = [d for d in dirs if not d.startswith(".")]
                                for fn in files:
                                    if fn.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                                        fp = os.path.join(r_d, fn)
                                        rel_p = "/" + os.path.relpath(fp, NAS_ROOT).replace("\\", "/")
                                        try:
                                            mt = os.path.getmtime(fp)
                                        except OSError:
                                            mt = 0
                                        found.append((mt, rel_p))
                                if len(found) >= 600:
                                    break
                            found.sort(key=lambda x: x[0], reverse=True)
                            for _, rel_p in found[:300]:
                                enc = quote(rel_p, safe="")
                                album_list.append({
                                    "path": rel_p,
                                    "url": f"/api/files/raw?path={enc}",
                                    "thumb": f"/api/files/thumb?path={enc}",
                                })
                    except Exception:
                        pass

                self._send_json({
                    "list": lst,
                    "mode": wp_cfg.get("mode", "random"),
                    "fixed": wp_cfg.get("fixed", ""),
                    "interval": interval_sec,
                    "source": source,
                    "album_dir": album_dir,
                    "album_dirs": album_dirs,
                    "album_list": album_list,
                })
                return

            if path == "/api/ncm/stream":
                import ncm_client
                sid = qs.get("id", [""])[0]
                lvl = qs.get("level", ["exhigh"])[0]
                try:
                    info = ncm_client.get_song_url_info(BASE_DIR, sid, level=lvl)
                    hdrs = {"User-Agent": "Mozilla/5.0"}
                    rng = self.headers.get("Range")
                    if rng:
                        hdrs["Range"] = rng
                    req = urllib.request.Request(info["url"], headers=hdrs)
                    with urllib.request.urlopen(req, timeout=30) as upstream:
                        self.send_response(upstream.status)
                        ct = upstream.headers.get("Content-Type") or ("audio/flac" if info["type"] == "flac" else "audio/mpeg")
                        self.send_header("Content-Type", ct)
                        for hname in ("Content-Length", "Content-Range", "Accept-Ranges"):
                            hv = upstream.headers.get(hname)
                            if hv:
                                self.send_header(hname, hv)
                        if not upstream.headers.get("Accept-Ranges"):
                            self.send_header("Accept-Ranges", "bytes")
                        self.end_headers()
                        while True:
                            chunk = upstream.read(131072)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as e:
                    try:
                        self._send_json({"error": str(e)}, 502)
                    except Exception:
                        pass
                return

            if path == "/api/drama/status":
                import drama_client
                self._send_json(drama_client.get_status())
                return

            if path == "/api/drama/browse":
                import drama_client
                try:
                    self._send_json(drama_client.browse(
                        source=qs.get("source", ["hongguo"])[0],
                        category=qs.get("category", ["hot-drama"])[0],
                        genre=qs.get("genre", [""])[0],
                        page=int(qs.get("page", ["1"])[0] or "1"),
                        refresh=qs.get("refresh", ["0"])[0] == "1",
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/drama/search":
                import drama_client
                try:
                    self._send_json(drama_client.search(
                        keyword=qs.get("q", [""])[0],
                        source=qs.get("source", ["all"])[0],
                        page=int(qs.get("page", ["1"])[0] or "1"),
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/drama/series":
                import drama_client
                try:
                    self._send_json(drama_client.get_series(qs.get("id", [""])[0]))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/drama/playinfo":
                import drama_client
                try:
                    self._send_json(drama_client.get_playinfo(
                        vid=qs.get("vid", [""])[0],
                        sid=qs.get("sid", [""])[0],
                        quality=qs.get("quality", ["auto"])[0],
                        fresh=qs.get("fresh", ["0"])[0] == "1",
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/drama/prefetch":
                import drama_client
                self._send_json(drama_client.prefetch(
                    vid=qs.get("vid", [""])[0],
                    sid=qs.get("sid", [""])[0],
                    quality=qs.get("quality", ["auto"])[0],
                ))
                return

            if path == "/api/drama/comments":
                import drama_client
                self._send_json(drama_client.get_comments(
                    vid=qs.get("vid", [""])[0],
                    sid=qs.get("sid", [""])[0],
                ))
                return

            if path == "/api/drama/danmaku":
                import drama_client
                self._send_json(drama_client.get_danmaku(
                    vid=qs.get("vid", [""])[0],
                    sid=qs.get("sid", [""])[0],
                ))
                return

            if path == "/api/drama/library":
                import drama_client
                try:
                    library = drama_client.get_library(BASE_DIR)
                except (ValueError, OSError):
                    self._send_json({"error": "短剧记录无法读取，请检查 drama_state.json"}, 500)
                    return
                self._send_json(library)
                return

            if path in ("/api/drama/stream", "/api/drama/compat"):
                import drama_client
                vid = qs.get("vid", [""])[0]
                sid = qs.get("sid", [""])[0]
                quality = qs.get("quality", ["auto"])[0]
                try:
                    params = {"vid": vid, "sid": sid, "quality": quality}
                    if "part" in qs:
                        params["part"] = qs["part"][0]
                    endpoint = path.rsplit("/", 1)[1]
                    up_url = f"{drama_client.DRAMA_API_BASE}/{endpoint}?{urlencode(params)}"
                    hdrs = {}
                    rng = self.headers.get("Range")
                    if rng:
                        hdrs["Range"] = rng
                    req = urllib.request.Request(up_url, headers=hdrs, method="GET")
                    with urllib.request.urlopen(req, timeout=60) as upstream:
                        self.send_response(upstream.status)
                        self.send_header("Content-Type", upstream.headers.get("Content-Type") or "video/mp4")
                        for hname in ("Content-Length", "Content-Range", "Accept-Ranges", "Cache-Control"):
                            hv = upstream.headers.get(hname)
                            if hv:
                                self.send_header(hname, hv)
                        if endpoint == "stream" and not upstream.headers.get("Accept-Ranges"):
                            self.send_header("Accept-Ranges", "bytes")
                        if upstream.headers.get("Content-Length") is None:
                            self.send_header("Connection", "close")
                            self.close_connection = True
                        self.end_headers()
                        while True:
                            chunk = upstream.read(131072)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except urllib.error.HTTPError as e:
                    raw = e.read().decode("utf-8", "ignore")
                    try:
                        self._send_json(json.loads(raw), e.code)
                    except Exception:
                        self._send_json({"error": raw[:200] or f"HTTP {e.code}"}, e.code)
                except Exception as e:
                    try:
                        self._send_json({"error": str(e)}, 502)
                    except Exception:
                        pass
                return

            if path in ("/api/media/favorites", "/api/sources/favorites"):
                import drama_client
                try:
                    library = drama_client.get_library(BASE_DIR)
                    data = {"sources": library["source_favorites"]}
                    if path == "/api/media/favorites":
                        import anime_hub
                        data.update(vod=anime_hub.load_userdata(BASE_DIR)["favorites"],
                                    drama=library["favorites"], live=favorite_channels())
                    self._send_json(data)
                except (ValueError, OSError):
                    self._send_json({"error": "收藏夹读取失败，请重试并检查收藏记录"}, 500)
                return

            if path == "/api/sources/list":
                import drama_client
                try:
                    self._send_json(drama_client.sources_list(qs.get("extended", ["1"])[0] != "0"))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/sources/categories":
                import drama_client
                try:
                    self._send_json(drama_client.sources_categories(qs.get("source", [""])[0]))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/sources/catalog":
                import drama_client
                try:
                    self._send_json(drama_client.sources_catalog(
                        source=qs.get("source", [""])[0],
                        category=qs.get("category", [""])[0],
                        page=int(qs.get("page", ["1"])[0] or "1"),
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/sources/search":
                import drama_client
                try:
                    self._send_json(drama_client.sources_search(
                        source=qs.get("source", [""])[0],
                        keyword=qs.get("q", [""])[0],
                        page=int(qs.get("page", ["1"])[0] or "1"),
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/sources/detail":
                import drama_client
                try:
                    self._send_json(drama_client.sources_detail(
                        source=qs.get("source", [""])[0],
                        source_id=qs.get("id", [""])[0],
                    ))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/sources/img":
                import drama_client
                target = qs.get("url", [""])[0].strip()
                ref = qs.get("referer", [""])[0].strip()
                px = (load_pica_config().get("proxy") or "http://127.0.0.1:7890").strip()
                hdrs = {
                    "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36",
                    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
                }
                try:
                    image_host = urlparse(target).hostname or ""
                    if image_host == "doubanio.com" or image_host.endswith(".doubanio.com"):
                        hdrs["Referer"] = "https://movie.douban.com/"
                    elif ref:
                        hdrs["Referer"] = ref
                    with drama_client.open_upstream_with_fallback(target, hdrs, proxy_url=px, timeout=12) as up:
                        limit = 4 * 1024 * 1024
                        data = up.read(limit + 1)
                        if len(data) > limit:
                            raise ValueError("封面超过大小限制")
                        ct = up.headers.get("Content-Type") or "image/jpeg"
                        if qs.get("source", [""])[0] == "beabox":
                            data, ct = drama_client.decode_beabox_cover(data)
                        self.send_response(200)
                        self.send_header("Content-Type", ct)
                        self.send_header("Content-Length", str(len(data)))
                        self.send_header("Cache-Control", "public, max-age=86400")
                        self.end_headers()
                        self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception:
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                return

            if path == "/api/sources/stream":
                import drama_client
                source = qs.get("source", [""])[0]
                target = qs.get("url", [""])[0].strip()
                ref = qs.get("referer", [""])[0].strip()
                ua = qs.get("ua", [""])[0].strip() or "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36"
                ck = qs.get("cookie", [""])[0].strip()
                px = (load_pica_config().get("proxy") or "http://127.0.0.1:7890").strip()
                hdrs = {"User-Agent": ua, "Accept": "*/*"}
                if ref:
                    hdrs["Referer"] = ref
                if ck:
                    hdrs["Cookie"] = ck
                rng = self.headers.get("Range")
                if rng:
                    hdrs["Range"] = rng
                try:
                    with drama_client.open_upstream_with_fallback(target, hdrs, proxy_url=px, timeout=22) as up:
                        ct = (up.headers.get("Content-Type") or "").lower()
                        final_url = up.geturl() or target
                        is_m3u8 = (
                            ".m3u8" in final_url.lower()
                            or "mpegurl" in ct
                            or "vnd.apple" in ct
                        )
                        if is_m3u8:
                            raw = up.read(2 * 1024 * 1024).decode("utf-8", "ignore")
                            shifted = drama_client.beabox_shifted_mp4_urls(raw, final_url, hdrs, px) if source == "beabox" else ()
                            rewritten = drama_client.rewrite_m3u8_for_sources(
                                raw, final_url, referer=ref, ua=ua, cookie=ck, source=source, shifted_urls=shifted
                            ).encode("utf-8")
                            self.send_response(200)
                            self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                            self.send_header("Content-Length", str(len(rewritten)))
                            self.send_header("Cache-Control", "no-store")
                            self.end_headers()
                            self.wfile.write(rewritten)
                        else:
                            decode_shift = source == "beabox" and qs.get("beabox_shift") == ["1"]
                            self.send_response(up.status)
                            self.send_header("Content-Type", up.headers.get("Content-Type") or "application/octet-stream")
                            for hname in ("Content-Length", "Content-Range", "Accept-Ranges"):
                                hv = up.headers.get(hname)
                                if hv:
                                    self.send_header(hname, hv)
                            if not up.headers.get("Accept-Ranges"):
                                self.send_header("Accept-Ranges", "bytes")
                            self.end_headers()
                            while True:
                                chunk = up.read(131072)
                                if not chunk:
                                    break
                                self.wfile.write(chunk.translate(drama_client.BEABOX_MP4_DECODE) if decode_shift else chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as e:
                    try:
                        self._send_json({"error": str(e)}, 502)
                    except Exception:
                        pass
                return

            if path == "/api/ai/config":
                self._send_json(get_nano_agent().get_public_config())
                return

            if path == "/api/ai/models":
                try:
                    self._send_json({"models": get_nano_agent().list_models()})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/ai/sessions":
                sessions = [s for s in load_json_file(AI_HISTORY_PATH, []) if s.get("id") != "bills_quick_session"]
                self._send_json({"sessions": sessions})
                return

            if path == "/api/ai/memory":
                self._send_json(get_nano_agent().read_memory())
                return

            if path == "/api/ai/skills":
                self._send_json({"skills": get_nano_agent().list_skills()})
                return

            if path == "/api/ai/cron":
                self._send_json({"crons": get_nano_agent().list_crons()})
                return

            if path == "/api/ai/mcp":
                self._send_json({"servers": get_nano_agent().list_mcp_servers()})
                return

            if path == "/api/ai/inbox":
                ag = get_nano_agent()
                items = ag.list_inbox()
                unread = sum(1 for x in items if not x.get("read"))
                self._send_json({"items": items, "unread": unread, "runs": ag.list_recent_runs()})
                return

            if path == "/api/ai/artifact":
                raw_p = qs.get("path", [""])[0]
                mode = qs.get("mode", ["meta"])[0]
                self._serve_ai_artifact(raw_p, mode)
                return

            if path == "/api/ai/run/status":
                ag = get_nano_agent()
                rid = qs.get("run_id", [""])[0]
                sid = qs.get("session_id", [""])[0]
                run = ag.get_run(rid) if rid else (ag.get_active_run(sid) if sid else None)
                self._send_json({"active": run.summary() if run else None})
                return

            if path == "/api/ai/run/stream":
                ag = get_nano_agent()
                rid = qs.get("run_id", [""])[0]
                sid = qs.get("session_id", [""])[0]
                from_idx = int(qs.get("from", ["0"])[0] or "0")
                run = ag.get_run(rid) if rid else (ag.get_active_run(sid) if sid else None)
                if not run:
                    self._send_json({"error": "未找到运行中的任务"}, 404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache, no-store")
                self.send_header("X-Accel-Buffering", "no")
                self.send_header("Connection", "close")
                self.end_headers()
                try:
                    for ev in ag.stream_run(run, from_index=from_idx):
                        if ev.get("type") == "ping":
                            self.wfile.write(b": ping\n\n")
                        else:
                            self.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8"))
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return

            if path == "/api/notes":
                notes = cleanup_expired_notes()
                with _notes_lock:
                    ver = _notes_version
                self._send_json({"notes": notes, "version": ver})
                return

            if path == "/api/notes/stream":
                global _notes_stream_clients
                try:
                    since = int(qs.get("since", ["0"])[0] or "0")
                except ValueError:
                    since = 0
                with _notes_lock:
                    if _notes_stream_clients >= 32:
                        self._send_json({"error": "剪贴板实时通道连接数已满"}, 503)
                        return
                    _notes_stream_clients += 1
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache, no-store")
                self.send_header("X-Accel-Buffering", "no")
                self.send_header("Connection", "close")
                self.end_headers()
                try:
                    last_sent = since
                    while True:
                        with _notes_lock:
                            cur_ver = _notes_version
                        if cur_ver != last_sent:
                            notes = cleanup_expired_notes()
                            with _notes_lock:
                                cur_ver = _notes_version
                            payload = json.dumps({"version": cur_ver, "notes": notes}, ensure_ascii=False)
                            self.wfile.write(f"event: notes\ndata: {payload}\n\n".encode("utf-8"))
                            self.wfile.flush()
                            last_sent = cur_ver
                        with _notes_lock:
                            if _notes_version == last_sent:
                                _notes_cond.wait(timeout=20.0)
                            changed = _notes_version != last_sent
                        if not changed:
                            self.wfile.write(b": ping\n\n")
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
                finally:
                    with _notes_lock:
                        _notes_stream_clients = max(0, _notes_stream_clients - 1)
                return

            if path == "/api/notes/file":
                nid = qs.get("id", [""])[0]
                dl = qs.get("download", ["0"])[0] == "1"
                notes = cleanup_expired_notes()
                item = next((n for n in notes if n.get("id") == nid), None)
                if not item or not item.get("stored_name"):
                    self.send_error(404)
                    return
                fp = os.path.realpath(os.path.join(CLIPBOARD_DIR, os.path.basename(item["stored_name"])))
                root = os.path.realpath(CLIPBOARD_DIR)
                if not fp.startswith(root + os.sep) or not os.path.isfile(fp):
                    self.send_error(404)
                    return
                fsize = os.path.getsize(fp)
                ctype = item.get("mime") or mimetypes.guess_type(fp)[0] or "application/octet-stream"
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(fsize))
                self.send_header("Cache-Control", "private, max-age=3600")
                if dl:
                    fname = item.get("filename") or "file"
                    self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(fname)}")
                self.end_headers()
                try:
                    with open(fp, "rb") as f:
                        while True:
                            chunk = f.read(65536)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return

            if path == "/api/ops/storage":
                self._send_json(get_storage_breakdown())
                return

            if path == "/api/ops/logs":
                name = qs.get("name", ["novanas"])[0]
                self._send_json({"name": name, "content": read_service_log(name, 100)})
                return

            if path == "/api/ops/proxy":
                cfg = load_pica_config()
                self._send_json({"proxy": cfg.get("proxy", "")})
                return

            if path == "/api/proxy/status":
                import proxy_manager
                cfg = load_pica_config()
                self._send_json(proxy_manager.get_status(BASE_DIR, nas_proxy=cfg.get("proxy", "")))
                return

            if path == "/api/rootctl/status":
                try:
                    data = _rootctl_req("/status")
                    data["lan_ip"] = get_lan_ip()
                    self._send_json(data)
                except Exception as e:
                    self._send_json({"root_active": False, "error": str(e), "lan_ip": get_lan_ip()})
                return

            if path == "/api/media":
                self._send_json(scan_media())
                return

            if path == "/api/comics/local":
                self._send_json({"books": scan_local_comics()})
                return

            if path == "/api/comics/local/detail":
                cid = qs.get("id", [""])[0]
                try:
                    self._send_json(get_local_comic_detail(cid))
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return

            if path == "/api/comics/zip_img":
                zrel = qs.get("path", [""])[0]
                entry = qs.get("entry", [""])[0]
                try:
                    zfull = safe_nas_path(zrel)
                    with zipfile.ZipFile(zfull, "r") as zf:
                        data = zf.read(entry)
                    ctype, _ = mimetypes.guess_type(entry)
                    self.send_response(200)
                    self.send_header("Content-Type", ctype or "image/jpeg")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(data)
                except Exception:
                    self.send_error(404)
                return

            if path == "/api/comics/online/search":
                q = qs.get("q", [""])[0]
                lang = qs.get("lang", ["zh"])[0]
                sort = qs.get("sort", ["popular"])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                tag = qs.get("tag", [""])[0]
                try:
                    self._send_json({"books": mangadex_search(q, lang, sort, pg, tag), "page": pg})
                except Exception as e:
                    self._send_json({"error": f"在线接口请求失败：{e}"}, 502)
                return

            if path == "/api/comics/favorites":
                self._send_json({"books": load_json_file(COMIC_FAVS_PATH, [])})
                return

            if path == "/api/comics/downloads":
                with _dl_lock:
                    self._send_json({"tasks": list(_dl_tasks)})
                return

            if path == "/api/comics/online/chapters":
                mid = qs.get("id", [""])[0]
                lang = qs.get("lang", ["zh"])[0]
                try:
                    self._send_json(mangadex_chapters(mid, lang))
                except Exception as e:
                    self._send_json({"error": f"获取章节失败：{e}"}, 502)
                return

            if path == "/api/comics/online/pages":
                cid = qs.get("chapter_id", [""])[0]
                quality = qs.get("quality", ["data-saver"])[0]
                try:
                    self._send_json(mangadex_pages(cid, quality))
                except Exception as e:
                    self._send_json({"error": f"获取图片列表失败：{e}"}, 502)
                return

            if path == "/api/comics/proxy":
                target_url = qs.get("url", [""])[0]
                is_pica = qs.get("pica", ["0"])[0] == "1"
                ref = qs.get("ref", [""])[0]
                parsed_t = urlparse(target_url)
                if parsed_t.scheme not in ("http", "https"):
                    self.send_error(400)
                    return
                try:
                    if is_pica:
                        cfg = load_pica_config()
                        opener = _build_pica_opener(cfg.get("proxy", ""))
                        hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"}
                        if ref:
                            hdrs["Referer"] = ref
                        req = urllib.request.Request(target_url, headers=hdrs)
                        with opener.open(req, timeout=22) as resp:
                            data = resp.read()
                            ctype = resp.headers.get("Content-Type", "image/jpeg")
                    else:
                        req = urllib.request.Request(
                            target_url,
                            headers={
                                "User-Agent": "NovaNAS/1.0",
                                "Referer": "https://mangadex.org/",
                            },
                        )
                        with urllib.request.urlopen(req, timeout=20) as resp:
                            data = resp.read()
                            ctype = resp.headers.get("Content-Type", "image/jpeg")
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(data)
                except Exception:
                    self.send_error(502)
                return

            if path == "/api/pica/config":
                cfg = load_pica_config()
                self._send_json({
                    "logged_in": bool(cfg.get("token")),
                    "account": cfg.get("account", ""),
                    "proxy": cfg.get("proxy", ""),
                    "channel": cfg.get("channel", 2),
                    "image_quality": cfg.get("image_quality", "original"),
                })
                return

            if path == "/api/pica/categories":
                try:
                    self._send_json({"categories": pica_categories()})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/comics":
                c = qs.get("c", [""])[0]
                s = qs.get("s", ["dd"])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json(pica_comics(c, s, pg))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/leaderboard":
                tt = qs.get("tt", ["H24"])[0]
                try:
                    self._send_json({"books": pica_leaderboard(tt)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/favorites":
                page = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json(pica_favorites(page))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/search":
                q = qs.get("q", [""])[0]
                page = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json(pica_search(q, page))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/chapters":
                bid = qs.get("id", [""])[0]
                try:
                    self._send_json(pica_chapters(bid))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/pica/pages":
                bid = qs.get("id", [""])[0]
                order_id = qs.get("order", ["1"])[0]
                try:
                    self._send_json(pica_pages(bid, order_id))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/jm/rank":
                t = qs.get("time", ["week"])[0]
                o = qs.get("order", ["view"])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                cat = qs.get("category", ["all"])[0]
                try:
                    self._send_json({"books": jm_rank(t, o, pg, cat), "page": pg})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/jm/search":
                q = qs.get("q", [""])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json({"books": jm_search(q, pg)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/jm/chapters":
                aid = qs.get("id", [""])[0]
                try:
                    self._send_json(jm_chapters(aid))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/jm/pages":
                pid = qs.get("pid", [""])[0]
                try:
                    self._send_json(jm_pages(pid))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/jm/cover":
                aid = qs.get("id", [""])[0]
                try:
                    cfg = load_pica_config()
                    opener = _build_pica_opener(cfg.get("proxy", ""))
                    url = f"{JM_IMG_HOST}/media/albums/{quote(aid)}_3x4.jpg"
                    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://18comic.vip/"})
                    with opener.open(req, timeout=18) as resp:
                        data = resp.read()
                        ctype = resp.headers.get("Content-Type", "image/jpeg")
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(data)
                except Exception:
                    self.send_error(502)
                return

            if path == "/api/jm/img":
                img_url = qs.get("url", [""])[0]
                pid = qs.get("pid", ["0"])[0]
                sid = qs.get("scramble_id", ["220980"])[0]
                fname = qs.get("fname", ["00001.webp"])[0]
                try:
                    data, ctype = jm_fetch_decoded_image(img_url, pid, sid, fname)
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(data)
                except Exception:
                    self.send_error(502)
                return

            if path == "/api/venera/sources":
                self._send_json({"sources": list_venera_sources()})
                return

            if path == "/api/venera/explore":
                key = qs.get("key", [""])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json({"books": venera_explore(key, pg)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/venera/search":
                key = qs.get("key", [""])[0]
                q = qs.get("q", [""])[0]
                pg = int(qs.get("page", ["1"])[0] or "1")
                try:
                    self._send_json({"books": venera_search(key, q, pg)})
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/venera/detail":
                key = qs.get("key", [""])[0]
                cid = qs.get("id", [""])[0]
                try:
                    self._send_json(venera_detail(key, cid))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/venera/pages":
                key = qs.get("key", [""])[0]
                cid = qs.get("id", [""])[0]
                ep = qs.get("ep", [""])[0]
                try:
                    self._send_json(venera_pages(key, cid, ep))
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/iptv/channels":
                sid = qs.get("source", [""])[0]
                refresh = qs.get("refresh", ["0"])[0] == "1"
                try:
                    active_sid, text = get_iptv_playlist_text(sid, refresh)
                    parsed_ch = parse_m3u_channels(text)
                    cfg = load_iptv_config()
                    favs = load_json_file(IPTV_FAVS_PATH, [])
                    self._send_json({
                        "active_source": active_sid,
                        "custom_url": cfg.get("custom_url", ""),
                        "sources": IPTV_BUILTIN_SOURCES,
                        "groups": parsed_ch["groups"],
                        "channels": parsed_ch["channels"],
                        "favorites": favs,
                    })
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
                return

            if path == "/api/comics/sources":
                sources = load_json_file(
                    COMIC_SOURCES_PATH,
                    [{"name": "MangaDex 官方开放 API", "type": "mangadex", "url": MANGADEX_API, "builtin": True}],
                )
                self._send_json({"sources": sources})
                return

            self._send_json({"error": "Not found"}, 404)
            return

        self._serve_static(path)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/login":
            try:
                body = self._read_json()
            except Exception:
                self._send_json({"error": "Invalid JSON"}, 400)
                return
            pw = str(body.get("password", ""))
            if hmac.compare_digest(
                hash_password(pw, CONFIG["salt"]), CONFIG["password_hash"]
            ):
                exp = int(time.time()) + 7 * 86400
                tok = make_session_token(exp)
                cookie = f"novanas_session={tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age={7 * 86400}"
                self._send_json(
                    {"ok": True},
                    200,
                    extra_headers=[("Set-Cookie", cookie)],
                )
            else:
                self._send_json({"error": "密码错误"}, 401)
            return

        if path == "/api/logout":
            cookie = "novanas_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
            self._send_json({"ok": True}, 200, extra_headers=[("Set-Cookie", cookie)])
            return

        if path == "/api/pc/checkin":
            # LAN-only machine check-in authenticated by PC Agent's X-Agent-Token
            if self.headers.get("CF-Connecting-IP") or self.headers.get("X-Real-IP"):
                self._send_json({"error": "Forbidden"}, 403)
                return
            peer_ip = (self.client_address[0] or "").strip()
            if peer_ip.startswith("::ffff:"):
                peer_ip = peer_ip[7:]
            import life_tools
            try:
                body = self._read_json()
            except Exception:
                body = {}
            reported_ip = peer_ip if life_tools._is_lan_ipv4(peer_ip) else str(body.get("ip") or "").strip()
            if not (life_tools._is_lan_ipv4(peer_ip) or peer_ip in ("127.0.0.1", "::1")):
                self._send_json({"error": "LAN only"}, 403)
                return
            tok = (self.headers.get("X-Agent-Token") or "").strip()
            try:
                res = life_tools.update_pc_host_from_checkin(
                    BASE_DIR,
                    reported_ip,
                    tok,
                    mac=str(body.get("mac") or ""),
                    port=int(body.get("port") or 0),
                )
                self._send_json(res)
            except PermissionError as e:
                self._send_json({"error": str(e)}, 401)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if not self._is_authenticated():
            self._send_json({"error": "Unauthorized"}, 401)
            return

        if path == "/api/change_password":
            body = self._read_json()
            old_pw = str(body.get("old_password", ""))
            new_pw = str(body.get("new_password", "")).strip()
            if len(new_pw) < 4:
                self._send_json({"error": "新密码至少需要 4 位"}, 400)
                return
            if not hmac.compare_digest(
                hash_password(old_pw, CONFIG["salt"]), CONFIG["password_hash"]
            ):
                self._send_json({"error": "当前密码不正确"}, 400)
                return
            salt = os.urandom(16).hex()
            CONFIG["salt"] = salt
            CONFIG["password_hash"] = hash_password(new_pw, salt)
            CONFIG["default_password_changed"] = True
            save_config(CONFIG)
            self._send_json({"ok": True})
            return

        if path == "/api/service":
            body = self._read_json()
            ok, msg = control_service(
                str(body.get("service", "")), str(body.get("action", ""))
            )
            self._send_json({"ok": ok, "message": msg, "services": get_services_status()}, 200 if ok else 400)
            return

        if path == "/api/files/mkdir":
            body = self._read_json()
            name = os.path.basename(str(body.get("name", "")).strip())
            if not name or name in (".", ".."):
                self._send_json({"error": "文件夹名称无效"}, 400)
                return
            try:
                parent = safe_nas_path(str(body.get("path", "/")))
                target = os.path.join(parent, name)
                os.makedirs(target, exist_ok=False)
                self._send_json({"ok": True})
            except FileExistsError:
                self._send_json({"error": "同名文件或文件夹已存在"}, 400)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/rename":
            body = self._read_json()
            new_name = os.path.basename(str(body.get("new_name", "")).strip())
            if not new_name or new_name in (".", ".."):
                self._send_json({"error": "新名称无效"}, 400)
                return
            try:
                src = safe_nas_path(str(body.get("path", "")))
                if src == NAS_ROOT:
                    self._send_json({"error": "不能重命名根目录"}, 400)
                    return
                dst = os.path.join(os.path.dirname(src), new_name)
                if os.path.exists(dst):
                    self._send_json({"error": "目标名称已存在"}, 400)
                    return
                os.rename(src, dst)
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/delete":
            body = self._read_json()
            try:
                target = safe_nas_path(str(body.get("path", "")), allow_root=False)
                if os.path.isdir(target):
                    shutil.rmtree(target)
                elif os.path.exists(target):
                    os.remove(target)
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/batch_delete":
            body = self._read_json()
            paths = body.get("paths", [])
            if not isinstance(paths, list) or not paths:
                self._send_json({"error": "未选择文件"}, 400)
                return
            deleted = 0
            try:
                targets = [safe_nas_path(str(p), allow_root=False) for p in paths]
                for target in targets:
                    if os.path.isdir(target):
                        shutil.rmtree(target)
                        deleted += 1
                    elif os.path.exists(target):
                        os.remove(target)
                        deleted += 1
                self._send_json({"ok": True, "deleted": deleted})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/copy":
            body = self._read_json()
            paths = body.get("paths", [])
            dest_rel = str(body.get("dest_dir", "/"))
            if not isinstance(paths, list) or not paths:
                self._send_json({"error": "未选择要复制的项目"}, 400)
                return
            try:
                dest_dir = safe_nas_path(dest_rel)
                if not os.path.isdir(dest_dir):
                    self._send_json({"error": "目标文件夹不存在"}, 404)
                    return
                copied = 0
                for p in paths:
                    src = safe_nas_path(str(p))
                    if src == NAS_ROOT or not os.path.exists(src):
                        continue
                    if os.path.isdir(src) and (dest_dir == src or dest_dir.startswith(src + os.sep)):
                        self._send_json({"error": f"不能将文件夹 {os.path.basename(src)} 复制到自身子目录"}, 400)
                        return
                    dst = unique_dest_path(dest_dir, os.path.basename(src))
                    if os.path.isdir(src):
                        shutil.copytree(src, dst)
                    else:
                        shutil.copy2(src, dst)
                    copied += 1
                self._send_json({"ok": True, "copied": copied})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if path == "/api/files/move":
            body = self._read_json()
            paths = body.get("paths", [])
            dest_rel = str(body.get("dest_dir", "/"))
            if not isinstance(paths, list) or not paths:
                self._send_json({"error": "未选择要移动的项目"}, 400)
                return
            try:
                dest_dir = safe_nas_path(dest_rel)
                if not os.path.isdir(dest_dir):
                    self._send_json({"error": "目标文件夹不存在"}, 404)
                    return
                moved = 0
                for p in paths:
                    src = safe_nas_path(str(p))
                    if src == NAS_ROOT or not os.path.exists(src):
                        continue
                    if os.path.dirname(src) == dest_dir:
                        continue
                    if os.path.isdir(src) and (dest_dir == src or dest_dir.startswith(src + os.sep)):
                        self._send_json({"error": f"不能将文件夹 {os.path.basename(src)} 移动到自身子目录"}, 400)
                        return
                    dst = unique_dest_path(dest_dir, os.path.basename(src))
                    shutil.move(src, dst)
                    moved += 1
                self._send_json({"ok": True, "moved": moved})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if path == "/api/files/text":
            body = self._read_json()
            rel = str(body.get("path", ""))
            content = str(body.get("content", ""))
            try:
                full = safe_nas_path(rel)
                if full == NAS_ROOT or os.path.isdir(full):
                    self._send_json({"error": "非法文件目标"}, 400)
                    return
                tmp = full + f".tmp_{int(time.time()*1000)}"
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(content)
                os.replace(tmp, full)
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/zip_download":
            body = self._read_json()
            paths = body.get("paths", [])
            if not isinstance(paths, list) or not paths:
                self._send_json({"error": "未选择文件"}, 400)
                return
            tmp_zip = os.path.join(BASE_DIR, f".pack_{int(time.time()*1000)}_{threading.get_ident()}.zip")
            try:
                with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                    for p in paths:
                        full = safe_nas_path(str(p))
                        if full == NAS_ROOT or not os.path.exists(full):
                            continue
                        base_name = os.path.basename(full)
                        if os.path.isfile(full):
                            zf.write(full, arcname=base_name)
                        elif os.path.isdir(full):
                            for root, dirs, files in os.walk(full):
                                dirs[:] = [d for d in dirs if not d.startswith(".")]
                                for fn in files:
                                    if fn.startswith("."):
                                        continue
                                    fp = os.path.join(root, fn)
                                    arc = os.path.join(base_name, os.path.relpath(fp, full))
                                    zf.write(fp, arcname=arc)
                fsize = os.path.getsize(tmp_zip)
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(fsize))
                self.send_header("Content-Disposition", "attachment; filename=\"NovaNAS_Files.zip\"")
                self.end_headers()
                with open(tmp_zip, "rb") as f:
                    while True:
                        chunk = f.read(262144)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            finally:
                if os.path.exists(tmp_zip):
                    try:
                        os.remove(tmp_zip)
                    except OSError:
                        pass
            return

        # ---- 归档（预览 / 解压 / 压缩 / 进度）----
        if path == "/api/files/archive/list":
            body = self._read_json()
            try:
                full = safe_nas_path(str(body.get("path", "")))
                if not os.path.isfile(full):
                    raise ValueError("压缩包不存在")
                info = archive_tools.list_archive(full, str(body.get("password") or ""))
                info["name"] = os.path.basename(full)
                info["dir"] = to_rel_path(os.path.dirname(full))
                self._send_json({"ok": True, **info})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/archive/extract":
            body = self._read_json()
            try:
                src = safe_nas_path(str(body.get("path", "")))
                if not os.path.isfile(src):
                    raise ValueError("压缩包不存在")
                if not archive_tools.is_archive(src):
                    raise ValueError("不支持的压缩格式")
                dest_rel = str(body.get("dest_dir") or to_rel_path(os.path.dirname(src)))
                dest_root = safe_nas_path(dest_rel, allow_root=True)
                if os.path.exists(dest_root) and not os.path.isdir(dest_root):
                    raise ValueError("解压目标不是文件夹")
                job_id = archive_tools.start_extract(
                    src, dest_root, str(body.get("password") or ""), bool(body.get("overwrite"))
                )
                self._send_json({"ok": True, "job_id": job_id, "dest_dir": to_rel_path(dest_root)})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/archive/compress":
            body = self._read_json()
            paths = body.get("paths", [])
            if not isinstance(paths, list) or not paths:
                self._send_json({"error": "未选择文件"}, 400)
                return
            try:
                fulls = []
                for p in paths:
                    try:
                        full = safe_nas_path(str(p), allow_root=False)
                    except ValueError:
                        continue
                    if os.path.exists(full):
                        fulls.append(full)
                if not fulls:
                    raise ValueError("没有可压缩的项目")
                dest_rel = str(body.get("dest_dir") or to_rel_path(os.path.dirname(fulls[0])))
                dest_root = safe_nas_path(dest_rel)
                if os.path.exists(dest_root) and not os.path.isdir(dest_root):
                    raise ValueError("目标不是文件夹")
                entries = archive_tools.build_entries(fulls)
                try:
                    level = max(1, min(9, int(body.get("level") or 6)))
                except (TypeError, ValueError):
                    level = 6
                job_id, out_name = archive_tools.start_compress(
                    entries, dest_root, str(body.get("name") or "archive"),
                    str(body.get("format") or "zip"),
                    str(body.get("password") or ""), level,
                )
                self._send_json({"ok": True, "job_id": job_id, "name": out_name,
                                 "dest_dir": to_rel_path(dest_root)})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/files/archive/job":
            body = self._read_json()
            job = archive_tools.job_status(str(body.get("id") or ""))
            if not job:
                self._send_json({"error": "任务不存在或已过期"}, 404)
                return
            self._send_json({"ok": True, "job": job})
            return

        if path == "/api/games/save":
            import fun_features
            gid = qs.get("id", [""])[0]
            slot = qs.get("slot", ["1"])[0]
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 48 * 1024 * 1024:
                self._send_json({"error": "存档大小异常（最大 48MB）"}, 400)
                return
            sp = fun_features.get_game_save_path(NAS_ROOT, gid, slot, for_read=False)
            data = self.rfile.read(length)
            tmp = sp + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, sp)
            self._send_json({"ok": True, "slot": slot, "size": len(data), "mtime": int(os.path.getmtime(sp))})
            return

        if path == "/api/games/save_thumb":
            import fun_features
            gid = qs.get("id", [""])[0]
            slot = qs.get("slot", ["1"])[0]
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 2 * 1024 * 1024:
                self._send_json({"error": "截图大小异常"}, 400)
                return
            tp = fun_features.get_game_save_thumb_path(NAS_ROOT, gid, slot)
            data = self.rfile.read(length)
            tmp = tp + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, tp)
            self._send_json({"ok": True, "size": len(data)})
            return

        if path == "/api/games/save_delete":
            import fun_features
            body = self._read_json()
            gid = str(body.get("id") or "")
            slot = str(body.get("slot") or "1")
            removed = fun_features.delete_game_save(NAS_ROOT, gid, slot)
            self._send_json({"ok": True, "removed": removed, "saves": fun_features.list_game_saves(NAS_ROOT, gid)})
            return

        if path == "/api/games/meta":
            import fun_features
            body = self._read_json()
            try:
                res = fun_features.update_game_meta(NAS_ROOT, body)
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/games/cover":
            import fun_features
            gid = qs.get("id", [""])[0]
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 8 * 1024 * 1024:
                self._send_json({"error": "封面图片大小异常（最大 8MB）"}, 400)
                return
            data = self.rfile.read(length)
            try:
                cover_url = fun_features.save_game_cover(
                    NAS_ROOT, gid, data, self.headers.get("Content-Type", "")
                )
                self._send_json({"ok": True, "cover": cover_url})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/games/delete":
            import fun_features
            body = self._read_json()
            try:
                ids = body.get("ids")
                del_saves = bool(body.get("delete_saves", True))
                if isinstance(ids, list) and ids:
                    res = fun_features.delete_games_batch(NAS_ROOT, ids, delete_saves=del_saves)
                else:
                    res = fun_features.delete_game(
                        NAS_ROOT,
                        str(body.get("id") or ""),
                        delete_saves=del_saves,
                    )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/games/upload":
            import fun_features
            raw_name = qs.get("name", [""])[0]
            req_folder = qs.get("folder", ["auto"])[0]
            fname = os.path.basename(unquote(raw_name).strip())
            if not fname or fname in (".", ".."):
                self._send_json({"error": "文件名无效"}, 400)
                return
            try:
                length = int(self.headers.get("Content-Length", "-1"))
            except ValueError:
                length = -1
            if length <= 0:
                self._send_json({"error": "缺少 Content-Length 或文件为空"}, 400)
                return
            try:
                sub = fun_features.resolve_upload_folder(fname, req_folder)
                target_dir = os.path.join(NAS_ROOT, "Games", sub) if sub else os.path.join(NAS_ROOT, "Games")
                os.makedirs(target_dir, exist_ok=True)
                dst = os.path.join(target_dir, fname)
                tmp = os.path.join(target_dir, f".uploading_{int(time.time()*1000)}_{fname}")
                remaining = length
                with open(tmp, "wb") as out:
                    while remaining > 0:
                        chunk = self.rfile.read(min(262144, remaining))
                        if not chunk:
                            break
                        out.write(chunk)
                        remaining -= len(chunk)
                if remaining != 0:
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
                    self._send_json({"error": "上传中断，文件不完整"}, 400)
                    return
                os.replace(tmp, dst)
                fun_features.invalidate_games_cache()
                rel = "/" + os.path.relpath(dst, NAS_ROOT).replace("\\", "/")
                self._send_json({"ok": True, "path": rel, "folder": sub or "Games", "size": length})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        if path == "/api/anime/favorite":
            import anime_hub
            body = self._read_json()
            self._send_json(anime_hub.toggle_favorite(BASE_DIR, body))
            return

        if path == "/api/anime/progress":
            import anime_hub
            body = self._read_json()
            self._send_json(anime_hub.save_watch_progress(BASE_DIR, body))
            return

        if path == "/api/anime/shop/install":
            import anime_hub
            px = (load_pica_config().get("proxy") or "").strip()
            body = self._read_json()
            try:
                srcs = anime_hub.install_kazumi_rule(BASE_DIR, str(body.get("name") or ""), proxy_url=px)
                self._send_json({"ok": True, "sources": srcs})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/anime/config":
            import anime_hub
            body = self._read_json()
            cfg = anime_hub.save_anime_config(BASE_DIR, body)
            self._send_json({"ok": True, "config": cfg})
            return

        if path == "/api/anime/trace":
            import anime_hub
            px = (load_pica_config().get("proxy") or "").strip()
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 10 * 1024 * 1024:
                self._send_json({"error": "图片大小异常（最大 10MB）"}, 400)
                return
            img_data = self.rfile.read(length)
            try:
                results = anime_hub.trace_anime_by_image(img_data, self.headers.get("Content-Type", "image/jpeg"), proxy_url=px)
                self._send_json({"ok": True, "results": results})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/anime/sources":
            import anime_hub
            body = self._read_json()
            act = str(body.get("action") or "add")
            try:
                if act == "delete":
                    srcs = anime_hub.delete_source(BASE_DIR, str(body.get("key") or ""))
                else:
                    srcs = anime_hub.add_source(
                        BASE_DIR,
                        str(body.get("name") or ""),
                        str(body.get("api") or ""),
                        bool(body.get("anime_only", False)),
                    )
                self._send_json({"ok": True, "sources": srcs})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/games/ejs/clear":
            import fun_features
            stats = fun_features.clear_ejs_cache(NAS_ROOT)
            self._send_json({"ok": True, "ejs_cache": stats})
            return

        if path == "/api/wol/devices":
            import fun_features
            body = self._read_json()
            act = str(body.get("action") or "add")
            try:
                if act == "delete":
                    devs = fun_features.delete_wol_device(BASE_DIR, str(body.get("id") or ""))
                else:
                    devs = fun_features.save_wol_device(
                        BASE_DIR,
                        str(body.get("name") or ""),
                        str(body.get("mac") or ""),
                        str(body.get("broadcast") or "255.255.255.255"),
                    )
                self._send_json({"ok": True, "devices": devs})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/wol/wake":
            import fun_features
            body = self._read_json()
            try:
                res = fun_features.wake_wol_device(
                    BASE_DIR,
                    dev_id=str(body.get("id") or ""),
                    mac=str(body.get("mac") or ""),
                    lan_ip=get_lan_ip(),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/ytdlp/cookies":
            import fun_features
            body = self._read_json()
            info = fun_features.save_ytdlp_cookies(BASE_DIR, str(body.get("cookies") or ""))
            self._send_json({"ok": True, "cookies": info})
            return

        if path == "/api/ytdlp/download":
            import fun_features
            body = self._read_json()
            try:
                default_px = (load_pica_config().get("proxy") or "").strip()
                px = default_px if body.get("use_proxy") else ""
                task = fun_features.start_ytdlp_download(
                    NAS_ROOT,
                    str(body.get("url") or ""),
                    mode=str(body.get("mode") or "video"),
                    proxy_url=px,
                    base_dir=BASE_DIR,
                    default_proxy=default_px,
                )
                self._send_json({"ok": True, "task": task, "tasks": fun_features.list_ytdlp_tasks()})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/bills/add":
            import life_tools
            body = self._read_json()
            try:
                items = body.get("items") if isinstance(body.get("items"), list) else [body]
                res = life_tools.add_bill_records(BASE_DIR, items, source="manual")
                month = str(body.get("month") or "")
                self._send_json({"ok": True, **res, "summary": life_tools.get_bills_summary(BASE_DIR, month=month)})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/bills/ai-parse":
            import life_tools
            body = self._read_json()
            txt = str(body.get("text") or "").strip()
            month = str(body.get("month") or "")
            if not txt:
                self._send_json({"error": "请输入账单内容"}, 400)
                return
            try:
                cats_str = "、".join(life_tools.BILL_CATEGORIES)
                prompt = (
                    f"请帮我将以下账单记录整理并调用 add_bill_records 写入账单统计系统。\n"
                    f"分类必须优先从【{cats_str}】中选最精准的一项（买烟酒茶选「烟酒茶」，软件/视频会员选「会员订阅」，"
                    f"域名/服务器/API选「数码云服务」，鲜花/礼物选「礼品鲜花」，零食/饮料/咖啡选「零食饮品」，非必要不选「其他」）：\n{txt}"
                )
                ai_res = get_nano_agent().chat("bills_quick_session", prompt)
                self._send_json({
                    "ok": True,
                    "reply": ai_res.get("reply") or "",
                    "tool_trace": ai_res.get("tool_trace") or [],
                    "summary": life_tools.get_bills_summary(BASE_DIR, month=month),
                })
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/bills/update":
            import life_tools
            body = self._read_json()
            bid = str(body.get("id") or "")
            rec = life_tools.update_bill_record(
                BASE_DIR,
                bid,
                category=body.get("category"),
                note=body.get("note"),
                amount=body.get("amount"),
                date=body.get("date"),
                btype=body.get("type"),
            )
            if not rec:
                self._send_json({"error": "账单记录不存在"}, 404)
                return
            month = str(body.get("month") or "")
            self._send_json({"ok": True, "record": rec, "summary": life_tools.get_bills_summary(BASE_DIR, month=month)})
            return

        if path == "/api/bills/ai-insight":
            import life_tools
            body = self._read_json()
            month = str(body.get("month") or "")
            try:
                summary = life_tools.get_bills_summary(BASE_DIR, month=month)
                cats = "、".join(f"{c['category']} ¥{c['amount']}({c['pct']}%)" for c in summary.get("by_category", [])[:8]) or "暂无"
                tops = "；".join(f"{r.get('date')} {r.get('category')} ¥{r.get('amount')} {r.get('note','')}" for r in summary.get("top_expenses", [])[:5]) or "暂无"
                prompt = (
                    f"请作为简洁务实的个人财务顾问，分析我 {summary['month']} 的账单并直接给出中文点评（不要调用任何工具，控制在 180 字以内）：\n"
                    f"- 今日支出：¥{summary['today']['expense']}（{summary['today']['count']} 笔）；本周支出：¥{summary['week']['expense']}\n"
                    f"- 本月总支出：¥{summary['total_expense']}（日均 ¥{summary['daily_avg']}），收入：¥{summary['total_income']}，预算 ¥{summary['budget']}（已用 {summary['budget_pct']}%，日均可花 ¥{summary['daily_allowance']}）\n"
                    f"- 分类占比：{cats}\n"
                    f"- 单笔大额 Top5：{tops}\n"
                    f"请用 3 条要点输出：1）消费结构亮点/警报；2）最容易省钱的 1-2 个高频小项；3）本月剩余天数的具体控预算建议。"
                )
                ai_res = get_nano_agent().chat("bills_insight_session", prompt)
                self._send_json({"ok": True, "reply": ai_res.get("reply") or ""})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/bills/delete":
            import life_tools
            body = self._read_json()
            bid = str(body.get("id") or "").strip()
            deleted = life_tools.delete_bill_record(BASE_DIR, bid)
            month = str(body.get("month") or "")
            summary = life_tools.get_bills_summary(BASE_DIR, month=month)
            if not deleted:
                self._send_json({"error": "未找到该笔账单记录，可能已被删除", "deleted": False, "summary": summary}, 404)
                return
            self._send_json({"ok": True, "deleted": True, "summary": summary})
            return

        if path == "/api/bills/budget":
            import life_tools
            body = self._read_json()
            try:
                life_tools.update_bill_budget(BASE_DIR, float(body.get("budget") or 0))
                month = str(body.get("month") or "")
                self._send_json({"ok": True, "summary": life_tools.get_bills_summary(BASE_DIR, month=month)})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/memos/save":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.save_memo(BASE_DIR, body)
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/memos/action":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.memo_action(BASE_DIR, body)
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/memos/folder":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.memo_folder_action(BASE_DIR, body)
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/memos/share":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.memo_share_action(BASE_DIR, body)
                res["share_base_url"] = (CONFIG.get("wan_url") or CONFIG.get("fast_wan_url") or "").strip().rstrip("/")
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/memos/upload-img":
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0 or length > 30 * 1024 * 1024:
                self._send_json({"error": "图片大小需在 30MB 以内"}, 400)
                return
            qs_u = parse_qs(urlparse(self.path).query)
            raw_name = unquote(qs_u.get("name", ["memo.png"])[0] or "memo.png")
            raw_bytes = self.rfile.read(length)
            try:
                import secrets as _secrets
                dst_dir = safe_nas_path("/Photos/Memos")
                os.makedirs(dst_dir, exist_ok=True)
                stem = re.sub(r"[^A-Za-z0-9_\u4e00-\u9fa5-]+", "_", os.path.splitext(os.path.basename(raw_name))[0])[:32] or "img"
                ts_tag = time.strftime("%Y%m%d_%H%M%S")
                rand_tag = _secrets.token_hex(2)
                saved_name = f"{ts_tag}_{stem}_{rand_tag}.webp"
                saved_abs = os.path.join(dst_dir, saved_name)
                try:
                    import io as _io
                    from PIL import Image, ImageOps
                    with Image.open(_io.BytesIO(raw_bytes)) as im:
                        im = ImageOps.exif_transpose(im)
                        if max(im.size) > 1920:
                            s = 1920 / float(max(im.size))
                            im = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.Resampling.LANCZOS)
                        if im.mode not in ("RGB", "RGBA"):
                            im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
                        im.save(saved_abs, format="WEBP", quality=84, method=3)
                except Exception:
                    ext = os.path.splitext(raw_name)[1].lower()
                    if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
                        ext = ".png"
                    saved_name = f"{ts_tag}_{stem}_{rand_tag}{ext}"
                    saved_abs = os.path.join(dst_dir, saved_name)
                    with open(saved_abs, "wb") as f:
                        f.write(raw_bytes)
                rel_path = f"/Photos/Memos/{saved_name}"
                url = f"/api/files/raw?path={quote(rel_path, safe='')}"
                self._send_json({"ok": True, "path": rel_path, "url": url, "markdown": f"![{stem}]({url})"})
            except Exception as e:
                self._send_json({"error": f"保存插图失败: {e}"}, 500)
            return

        if path == "/api/memos/ai":
            body = self._read_json()
            mode = str(body.get("mode") or "summarize").strip().lower()
            title = str(body.get("title") or "").strip()
            content = str(body.get("content") or "").strip()
            if not content and not title:
                self._send_json({"error": "备忘录内容为空，请先写一点内容"}, 400)
                return
            prompts = {
                "summarize": "请将下面这篇备忘录提炼成简洁清晰的中文要点总结（使用 Markdown 列表，控制在 200 字以内，不要调用任何工具，直接输出总结内容）：",
                "polish": "请在不改变原意的前提下，帮我润色并重新排版下面这篇备忘录（补充合理的 Markdown 标题/分段/重点加粗，不要调用任何工具，直接输出润色后的完整 Markdown 正文）：",
                "todo": "请从下面这篇备忘录中提取出所有可执行行动项，整理成标准 Markdown 待办清单（每行以 `- [ ] ` 开头，简洁具体，不要调用任何工具，直接输出清单）：",
                "expand": "请顺着下面这篇备忘录的思路与语气，自然续写补充 2-3 段有价值的内容或建议（使用 Markdown，不要调用任何工具，直接输出续写内容）：",
            }
            instr = prompts.get(mode, prompts["summarize"])
            full_prompt = f"{instr}\n\n标题：{title or '无标题'}\n\n正文：\n{content[:4500]}"
            try:
                ai_res = get_nano_agent().chat("memo_ai_assistant", full_prompt)
                self._send_json({"ok": True, "mode": mode, "result": (ai_res.get("reply") or "").strip()})
            except Exception as e:
                self._send_json({"error": f"AI 助手调用失败: {e}"}, 502)
            return

        if path == "/api/fitness/profile":
            import fitness_manager
            body = self._read_json()
            try:
                dash = fitness_manager.update_profile(BASE_DIR, body)
                self._send_json({"ok": True, "dashboard": dash})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/meal":
            import fitness_manager
            body = self._read_json()
            act = str(body.get("action") or "add")
            d = str(body.get("date") or "")
            try:
                if act == "delete":
                    self._send_json(fitness_manager.delete_meal(BASE_DIR, d, str(body.get("id") or "")))
                elif act == "update":
                    self._send_json(fitness_manager.update_meal(BASE_DIR, d, str(body.get("id") or ""), body))
                elif act == "copy_yesterday":
                    self._send_json(fitness_manager.copy_yesterday_meal(BASE_DIR, d, str(body.get("meal_type") or "")))
                elif act == "save_food":
                    self._send_json(fitness_manager.save_custom_food(BASE_DIR, body.get("food") or body))
                elif act == "delete_food":
                    self._send_json(fitness_manager.delete_custom_food(BASE_DIR, str(body.get("id") or "")))
                else:
                    items = body.get("items") if isinstance(body.get("items"), list) else [body]
                    self._send_json(fitness_manager.add_meals(BASE_DIR, d, items, source=str(body.get("source") or "manual")))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/fasting":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.update_fasting(
                    BASE_DIR,
                    action=str(body.get("action") or "start"),
                    plan_hours=int(body.get("plan_hours") or 16),
                    date_str=str(body.get("date") or ""),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/schedule":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.update_week_schedule(
                    BASE_DIR,
                    body.get("schedule") if isinstance(body.get("schedule"), dict) else {},
                    date_str=str(body.get("date") or ""),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/ai-plan":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.ai_generate_home_plan(
                    get_nano_agent(),
                    BASE_DIR,
                    equipment=str(body.get("equipment") or "徒手+瑜伽垫"),
                    minutes=int(body.get("minutes") or 25),
                    focus=str(body.get("focus") or "全身减脂塑形"),
                    note=str(body.get("note") or ""),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/fitness/workout":
            import fitness_manager
            body = self._read_json()
            act = str(body.get("action") or "save")
            d = str(body.get("date") or "")
            try:
                if act == "delete":
                    self._send_json(fitness_manager.delete_workout(BASE_DIR, d, str(body.get("id") or "")))
                elif act == "save_template":
                    self._send_json(fitness_manager.save_workout_template(BASE_DIR, body.get("plan") or body))
                elif act == "delete_template":
                    self._send_json(fitness_manager.delete_workout_template(BASE_DIR, str(body.get("id") or "")))
                else:
                    wk = body.get("workout") if isinstance(body.get("workout"), dict) else body
                    self._send_json(fitness_manager.save_workout(BASE_DIR, d, wk, source=str(body.get("source") or "manual")))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/body":
            import fitness_manager
            body = self._read_json()
            act = str(body.get("action") or "body")
            d = str(body.get("date") or "")
            try:
                if act == "water":
                    self._send_json(fitness_manager.update_water(BASE_DIR, d, delta_ml=int(body.get("delta_ml") or 0), set_ml=body.get("set_ml")))
                else:
                    self._send_json(fitness_manager.log_body_metric(BASE_DIR, d, body))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/fitness/ai-parse":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.ai_parse_entry(
                    get_nano_agent(),
                    BASE_DIR,
                    text=str(body.get("text") or ""),
                    image_data_url=str(body.get("image") or ""),
                    hint=str(body.get("hint") or "auto"),
                    date_str=str(body.get("date") or ""),
                    auto_save=bool(body.get("auto_save", False)),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/fitness/ai-suggest":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.ai_suggest_next_meal(get_nano_agent(), BASE_DIR, date_str=str(body.get("date") or ""))
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/fitness/ai-review":
            import fitness_manager
            body = self._read_json()
            try:
                res = fitness_manager.ai_weekly_review(get_nano_agent(), BASE_DIR, days=int(body.get("days") or 7))
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/fitness/reminders":
            body = self._read_json()
            kind = str(body.get("kind") or "")
            enabled = bool(body.get("enabled", True))
            ag = get_nano_agent()
            meta = {
                "daily_check": ("健身饮食晚间提醒", "21:00", "调用 fitness_summary 检查我今天的饮食热量、蛋白质缺口、喝水量和居家训练打卡情况，用 3 句话温柔提醒我今晚还需要补什么，并通过 notify_user 通知我。"),
                "weekly_review": ("健身与饮食每周复盘", "20:30", "请先确认今天是否为周日（用 shell date +%u，7 为周日；非周日则静默回复跳过）。若为周日，调用 fitness_summary(days=7) 生成本周居家健身与饮食复盘（含亮点、小问题和下周3条行动），并推送给我。"),
            }
            if kind not in meta:
                self._send_json({"error": "未知提醒类型"}, 400)
                return
            name, dtime, prompt = meta[kind]
            crons = ag.list_crons()
            existing = next((c for c in crons if c.get("name") == name), None)
            if existing:
                ag.toggle_cron(existing["id"], enabled)
            elif enabled:
                ag.add_cron(name=name, prompt=prompt, daily_time=dtime, enabled=True)
            crons = ag.list_crons()
            self._send_json({
                "ok": True,
                "reminders": {
                    "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
                    "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
                },
            })
            return

        if path == "/api/imgstudio/upload":
            import image_studio
            ctype = (self.headers.get("Content-Type") or "").lower()
            if "application/json" in ctype:
                body = self._read_json()
                nas_rel = str(body.get("nas_path") or "").strip()
                if not nas_rel:
                    self._send_json({"error": "缺少 nas_path"}, 400)
                    return
                try:
                    full = safe_nas_path(nas_rel)
                    item = image_studio.import_from_nas(BASE_DIR, full)
                    self._send_json({"ok": True, "item": item})
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0:
                self._send_json({"error": "上传文件为空"}, 400)
                return
            if length > 120 * 1024 * 1024:
                self._send_json({"error": "单文件超过 120MB 限制"}, 413)
                return
            qs_u = parse_qs(urlparse(self.path).query)
            orig_name = unquote(qs_u.get("name", ["upload.png"])[0] or "upload.png")
            sdir = image_studio._studio_dir(BASE_DIR)
            tmp_path = os.path.join(sdir, f"_stream_{int(time.time() * 1000)}_{threading.get_ident()}.tmp")
            try:
                remaining = length
                with open(tmp_path, "wb") as f:
                    while remaining > 0:
                        chunk = self.rfile.read(min(256 * 1024, remaining))
                        if not chunk:
                            break
                        f.write(chunk)
                        remaining -= len(chunk)
                item = image_studio._register_file(BASE_DIR, tmp_path, orig_name, role="input")
                self._send_json({"ok": True, "item": item})
            except Exception as e:
                try:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                except OSError:
                    pass
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/imgstudio/process":
            import image_studio
            body = self._read_json()
            action = str(body.get("action") or "")
            ids = body.get("ids") if isinstance(body.get("ids"), list) else []
            opts = body.get("options") if isinstance(body.get("options"), dict) else {}
            try:
                res = image_studio.dispatch_process(
                    BASE_DIR, action, [str(x) for x in ids], opts, safe_nas_path_fn=safe_nas_path
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/privacy/lan/label":
            import life_tools
            body = self._read_json()
            try:
                life_tools.save_known_device_label(
                    BASE_DIR,
                    str(body.get("ip") or ""),
                    str(body.get("label") or ""),
                    bool(body.get("trusted", True)),
                )
                self._send_json({"ok": True, "lan": life_tools.scan_lan_devices(BASE_DIR, force=False)})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/privacy/speedtest/up":
            t0 = time.time()
            try:
                clen = int(self.headers.get("Content-Length") or "0")
            except Exception:
                clen = 0
            rem = min(clen, 32 * 1024 * 1024)
            got = 0
            while rem > 0:
                buf = self.rfile.read(min(262144, rem))
                if not buf:
                    break
                got += len(buf)
                rem -= len(buf)
            elapsed_ms = max(1.0, (time.time() - t0) * 1000.0)
            self._send_json({"ok": True, "bytes": got, "elapsed_ms": round(elapsed_ms, 1)})
            return

        if path == "/api/privacy/vault/init":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.init_vault(BASE_DIR, str(body.get("master") or ""))
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/privacy/vault/unlock":
            import life_tools
            body = self._read_json()
            try:
                entries = life_tools.unlock_vault(BASE_DIR, str(body.get("master") or ""))
                self._send_json({"ok": True, "entries": entries})
            except Exception as e:
                self._send_json({"error": str(e)}, 403)
            return

        if path == "/api/privacy/vault/save":
            import life_tools
            body = self._read_json()
            try:
                entries = life_tools.save_vault_entry(BASE_DIR, str(body.get("master") or ""), body.get("entry") or {})
                self._send_json({"ok": True, "entries": entries})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/privacy/vault/delete":
            import life_tools
            body = self._read_json()
            try:
                entries = life_tools.delete_vault_entry(BASE_DIR, str(body.get("master") or ""), str(body.get("id") or ""))
                self._send_json({"ok": True, "entries": entries})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/pc/action":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.pc_remote_action(
                    BASE_DIR,
                    str(body.get("type") or ""),
                    body.get("params") or body,
                    lan_ip=get_lan_ip(),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/pc/rdp/mint":
            import life_tools
            body = self._read_json()
            try:
                res = life_tools.mint_pc_rdp_token(BASE_DIR, body)
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/ui/prefs":
            body = self._read_json()
            raw = body.get("pinned_apps")
            if not isinstance(raw, list):
                self._send_json({"error": "Invalid pinned_apps"}, 400)
                return
            seen = set()
            clean = []
            for item in raw:
                s = str(item or "").strip()
                if s and len(s) <= 40 and s not in seen:
                    seen.add(s)
                    clean.append(s)
                if len(clean) >= 40:
                    break
            CONFIG["pinned_apps"] = clean
            save_config(CONFIG)
            self._send_json({"ok": True, "pinned_apps": clean})
            return

        if path == "/api/ncm/cookie":
            import ncm_client
            body = self._read_json()
            ncm_client.save_cookie(BASE_DIR, str(body.get("cookie") or ""))
            self._send_json({"ok": True, "status": ncm_client.get_status(BASE_DIR)})
            return

        if path == "/api/ncm/like":
            import ncm_client
            body = self._read_json()
            try:
                res = ncm_client.toggle_like(BASE_DIR, str(body.get("id") or ""), bool(body.get("like", True)))
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/ncm/download":
            import ncm_client
            body = self._read_json()
            try:
                res = ncm_client.download_song_to_nas(
                    BASE_DIR,
                    NAS_ROOT,
                    str(body.get("id") or ""),
                    level=str(body.get("level") or "exhigh"),
                    title=str(body.get("title") or ""),
                    artist=str(body.get("artist") or ""),
                )
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/sources/favorites":
            import drama_client
            try:
                self._send_json(drama_client.set_source_favorite(BASE_DIR, self._read_json()))
            except (ValueError, TypeError):
                self._send_json({"error": "收藏记录或请求格式无效"}, 400)
            except OSError:
                self._send_json({"error": "收藏夹保存失败"}, 500)
            return

        if path == "/api/drama/favorite":
            import drama_client
            body = self._read_json()
            try:
                self._send_json(drama_client.toggle_favorite(BASE_DIR, body))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/drama/history":
            import drama_client
            body = self._read_json()
            try:
                self._send_json(drama_client.save_history(BASE_DIR, body))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/drama/download":
            import drama_client
            body = self._read_json()
            try:
                self._send_json(drama_client.download_episode_to_nas(
                    BASE_DIR,
                    NAS_ROOT,
                    sid=str(body.get("sid") or ""),
                    vid=str(body.get("vid") or ""),
                    series_title=str(body.get("title") or ""),
                    ep_index=int(body.get("ep_index") or 1),
                    quality=str(body.get("quality") or "auto"),
                ))
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/sources/resolve":
            import drama_client
            body = self._read_json()
            try:
                self._send_json(drama_client.sources_resolve(
                    source=str(body.get("source") or ""),
                    drama_id=str(body.get("dramaId") or ""),
                    chapter=body.get("chapter") or {},
                    index=int(body.get("index") or 0),
                ))
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/wallpapers/config":
            body = self._read_json()
            wp_cfg_path = os.path.join(BASE_DIR, "wallpaper_config.json")
            old_cfg = load_json_file(wp_cfg_path, {"mode": "random", "fixed": "", "interval": 30, "source": "builtin", "album_dir": ""})
            mode = str(body.get("mode") or old_cfg.get("mode") or "random").strip().lower()
            if mode not in ("random", "fixed", "none"):
                mode = "random"
            fixed = str(body.get("fixed") if "fixed" in body else (old_cfg.get("fixed") or "")).strip()
            raw_iv = body.get("interval") if "interval" in body else old_cfg.get("interval", 30)
            try:
                interval_sec = max(5, min(86400, int(raw_iv)))
            except (TypeError, ValueError):
                interval_sec = 30
            source = str(body.get("source") if "source" in body else (old_cfg.get("source") or "builtin")).strip().lower()
            if source not in ("builtin", "album"):
                source = "builtin"
            album_dir = str(body.get("album_dir") if "album_dir" in body else (old_cfg.get("album_dir") or "")).strip()
            if album_dir and not album_dir.startswith("/"):
                album_dir = "/" + album_dir
            new_cfg = {"mode": mode, "fixed": fixed, "interval": interval_sec, "source": source, "album_dir": album_dir}
            save_json_file(wp_cfg_path, new_cfg)
            self._send_json({"ok": True, **new_cfg})
            return

        if path == "/api/wallpapers/upload":
            qs = parse_qs(urlparse(self.path).query)
            raw_name = (qs.get("name", ["wallpaper.jpg"])[0] or "wallpaper.jpg")
            ext = os.path.splitext(raw_name)[1].lower()
            if ext not in (".jpg", ".jpeg", ".png", ".webp"):
                ext = ".jpg"
            try:
                clen = int(self.headers.get("Content-Length") or "0")
            except Exception:
                clen = 0
            if clen <= 0 or clen > 16 * 1024 * 1024:
                self._send_json({"error": "壁纸图片需在 16MB 以内"}, 400)
                return
            data = self.rfile.read(clen)
            wp_dir = os.path.join(STATIC_DIR, "wallpapers")
            os.makedirs(wp_dir, exist_ok=True)
            fname = f"custom_{int(time.time())}{ext}"
            with open(os.path.join(wp_dir, fname), "wb") as f:
                f.write(data)
            url = f"/wallpapers/{fname}"
            list_file = os.path.join(wp_dir, "list.json")
            lst = []
            if os.path.isfile(list_file):
                try:
                    lst = json.load(open(list_file, "r", encoding="utf-8"))
                except Exception:
                    lst = []
            if url not in lst:
                lst.insert(0, url)
            save_json_file(list_file, lst)
            wp_cfg_path = os.path.join(BASE_DIR, "wallpaper_config.json")
            old_cfg = load_json_file(wp_cfg_path, {"interval": 30})
            iv = old_cfg.get("interval", 30)
            save_json_file(wp_cfg_path, {"mode": "fixed", "fixed": url, "interval": iv})
            self._send_json({"ok": True, "url": url, "mode": "fixed", "fixed": url, "interval": iv})
            return

        if path == "/api/wallpapers/delete":
            body = self._read_json()
            u = str(body.get("url") or "").strip()
            fn = os.path.basename(u)
            if not fn.startswith("custom_"):
                self._send_json({"error": "仅支持删除自定义上传的壁纸"}, 400)
                return
            wp_dir = os.path.join(STATIC_DIR, "wallpapers")
            fp = os.path.join(wp_dir, fn)
            if os.path.isfile(fp):
                os.remove(fp)
            list_file = os.path.join(wp_dir, "list.json")
            if os.path.isfile(list_file):
                try:
                    lst = [x for x in json.load(open(list_file, "r", encoding="utf-8")) if os.path.basename(x) != fn]
                    save_json_file(list_file, lst)
                except Exception:
                    pass
            wp_cfg_path = os.path.join(BASE_DIR, "wallpaper_config.json")
            cfg = load_json_file(wp_cfg_path, {"mode": "random", "fixed": ""})
            if os.path.basename(cfg.get("fixed") or "") == fn:
                cfg["mode"] = "random"
                cfg["fixed"] = ""
                save_json_file(wp_cfg_path, cfg)
            self._send_json({"ok": True, **cfg})
            return

        if path == "/api/ai/config":
            body = self._read_json()
            pub = get_nano_agent().save_config(body)
            self._send_json({"ok": True, "config": pub})
            return

        if path == "/api/ai/models":
            body = self._read_json()
            t0 = time.time()
            try:
                models = get_nano_agent().list_models(override=body if isinstance(body, dict) else None)
                self._send_json({"ok": True, "models": models, "latency_ms": int((time.time() - t0) * 1000)})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/ai/test":
            body = self._read_json()
            t0 = time.time()
            try:
                res = get_nano_agent().test_connection(override=body if isinstance(body, dict) else None)
                self._send_json(res)
            except Exception as e:
                self._send_json({"ok": False, "error": str(e), "latency_ms": int((time.time() - t0) * 1000)})
            return

        if path == "/api/ai/memory":
            body = self._read_json()
            get_nano_agent().write_memory(str(body.get("memory") or ""))
            self._send_json({"ok": True, **get_nano_agent().read_memory()})
            return

        if path == "/api/ai/skills":
            body = self._read_json()
            act = str(body.get("action") or "save")
            ag = get_nano_agent()
            if act == "toggle":
                skills = ag.toggle_skill(str(body.get("id") or ""), bool(body.get("enabled", True)))
            elif act == "delete":
                skills = ag.delete_skill(str(body.get("id") or ""))
            else:
                skills = ag.save_skill(
                    str(body.get("id") or ""),
                    str(body.get("name") or ""),
                    str(body.get("content") or ""),
                    bool(body.get("enabled", True)),
                    str(body.get("description") or ""),
                )
            self._send_json({"ok": True, "skills": skills})
            return

        if path == "/api/ai/cron":
            body = self._read_json()
            act = str(body.get("action") or "add")
            ag = get_nano_agent()
            if act == "toggle":
                crons = ag.toggle_cron(str(body.get("id") or ""), bool(body.get("enabled", True)))
                self._send_json({"ok": True, "crons": crons})
            elif act == "delete":
                crons = ag.delete_cron(str(body.get("id") or ""))
                self._send_json({"ok": True, "crons": crons})
            elif act == "run":
                try:
                    res = ag.run_cron_now(str(body.get("id") or ""))
                    self._send_json(res)
                except Exception as e:
                    self._send_json({"error": str(e)}, 502)
            elif act == "update":
                crons = ag.update_cron(
                    str(body.get("id") or ""),
                    str(body.get("name") or ""),
                    str(body.get("prompt") or ""),
                    int(body.get("interval_minutes") or 0),
                    str(body.get("daily_time") or ""),
                    bool(body.get("enabled", True)),
                )
                self._send_json({"ok": True, "crons": crons})
            else:
                crons = ag.add_cron(
                    str(body.get("name") or ""),
                    str(body.get("prompt") or ""),
                    int(body.get("interval_minutes") or 0),
                    str(body.get("daily_time") or ""),
                    bool(body.get("enabled", True)),
                )
                self._send_json({"ok": True, "crons": crons})
            return

        if path == "/api/ai/mcp":
            body = self._read_json()
            act = str(body.get("action") or "save")
            ag = get_nano_agent()
            try:
                if act == "toggle":
                    srvs = ag.toggle_mcp_server(str(body.get("id") or ""), bool(body.get("enabled", True)))
                    self._send_json({"ok": True, "servers": srvs})
                elif act == "delete":
                    srvs = ag.delete_mcp_server(str(body.get("id") or ""))
                    self._send_json({"ok": True, "servers": srvs})
                elif act == "discover":
                    res = ag.discover_mcp_server(str(body.get("id") or ""))
                    self._send_json(res)
                else:
                    hdrs = body.get("headers") if isinstance(body.get("headers"), dict) else None
                    args_raw = body.get("args")
                    if isinstance(args_raw, str):
                        args_list = [x for x in args_raw.split() if x]
                    elif isinstance(args_raw, list):
                        args_list = args_raw
                    else:
                        args_list = []
                    srvs = ag.save_mcp_server(
                        str(body.get("id") or ""),
                        str(body.get("name") or ""),
                        str(body.get("transport") or "http"),
                        str(body.get("url") or ""),
                        headers=hdrs,
                        command=str(body.get("command") or ""),
                        args=args_list,
                        enabled=bool(body.get("enabled", True)),
                    )
                    self._send_json({"ok": True, "servers": srvs})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/ai/sessions":
            body = self._read_json()
            action = str(body.get("action") or "")
            if action == "fork":
                try:
                    res = get_nano_agent().fork_session(
                        str(body.get("id") or ""),
                        int(body.get("msg_index") or 0),
                        str(body.get("title") or ""),
                    )
                    self._send_json(res)
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return
            if action == "rewind":
                try:
                    res = get_nano_agent().rewind_session(
                        str(body.get("id") or ""),
                        int(body.get("msg_index") or 0),
                    )
                    self._send_json(res)
                except Exception as e:
                    self._send_json({"error": str(e)}, 400)
                return
            with _ai_lock:
                sessions = load_json_file(AI_HISTORY_PATH, [])
                if action == "delete":
                    sid = str(body.get("id") or "")
                    sessions = [s for s in sessions if s.get("id") != sid]
                elif action == "rename":
                    sid = str(body.get("id") or "")
                    new_title = str(body.get("title") or "").strip()[:40]
                    if new_title:
                        for s in sessions:
                            if s.get("id") == sid:
                                s["title"] = new_title
                                break
                elif action == "clear":
                    sessions = []
                save_json_file(AI_HISTORY_PATH, sessions)
            visible_sessions = [s for s in sessions if s.get("id") != "bills_quick_session"]
            self._send_json({"ok": True, "sessions": visible_sessions})
            return

        if path == "/api/ai/run/stop":
            body = self._read_json()
            ok = get_nano_agent().stop_run(
                session_id=str(body.get("session_id") or ""),
                run_id=str(body.get("run_id") or ""),
            )
            self._send_json({"ok": ok})
            return

        if path == "/api/ai/compact":
            body = self._read_json()
            sid = str(body.get("session_id") or "").strip()
            try:
                res = get_nano_agent().compact_session(sid)
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/ai/inbox":
            body = self._read_json()
            act = str(body.get("action") or "read")
            ag = get_nano_agent()
            if act == "clear":
                items = ag.clear_inbox()
                self._send_json({"ok": True, "items": items, "unread": 0})
            elif act == "test_notify":
                res = ag.push_notification("NovaNAS Agent 测试推送", "主动推送通道已连通，后台任务与异常告警将自动通知你。", level="success", send_external=True)
                self._send_json(res)
            else:
                items = ag.mark_inbox_read()
                self._send_json({"ok": True, "items": items, "unread": 0})
            return

        if path == "/api/ai/heartbeat":
            body = self._read_json()
            res = get_nano_agent().run_heartbeat_once(force_notify=bool(body.get("force_notify", False)))
            self._send_json(res)
            return

        if path == "/api/ai/chat/stream":
            body = self._read_json()
            msg = str(body.get("message") or "").strip()
            sid = str(body.get("session_id") or f"s_{int(time.time() * 1000)}").strip()
            model = str(body.get("model") or "").strip()
            mode = str(body.get("mode") or "").strip()
            forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
            if not msg:
                self._send_json({"error": "消息不能为空"}, 400)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            try:
                for ev in get_nano_agent().chat_stream(sid, msg, model_override=model, mode=mode, forced_skills=forced_skills):
                    if ev.get("type") == "ping":
                        self.wfile.write(b": ping\n\n")
                    else:
                        chunk = f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8")
                        self.wfile.write(chunk)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as e:
                try:
                    err_chunk = f"data: {json.dumps({'type': 'error', 'error': str(e)}, ensure_ascii=False)}\n\n".encode("utf-8")
                    self.wfile.write(err_chunk)
                    self.wfile.flush()
                except Exception:
                    pass
            return

        if path == "/api/ai/chat":
            body = self._read_json()
            msg = str(body.get("message") or "").strip()
            sid = str(body.get("session_id") or f"s_{int(time.time() * 1000)}").strip()
            model = str(body.get("model") or "").strip()
            mode = str(body.get("mode") or "").strip()
            forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
            if not msg:
                self._send_json({"error": "消息不能为空"}, 400)
                return
            try:
                res = get_nano_agent().chat(sid, msg, model_override=model, mode=mode, forced_skills=forced_skills)
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/notes/upload":
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0:
                self._send_json({"error": "空文件"}, 400)
                return
            if length > CLIPBOARD_MAX_BYTES:
                self._send_json({"error": "临时剪贴板单文件不能超过 50 MB"}, 413)
                return
            raw_name = unquote(self.headers.get("X-Filename", "file.bin") or "file.bin")
            orig_name = os.path.basename(raw_name).strip() or "file.bin"
            safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", orig_name)[:120]
            ext = os.path.splitext(safe_name)[1].lower()
            nid = f"nf_{int(time.time() * 1000)}"
            stored_name = f"{nid}_{safe_name}"
            os.makedirs(CLIPBOARD_DIR, exist_ok=True)
            out_path = os.path.join(CLIPBOARD_DIR, stored_name)
            written = 0
            try:
                with open(out_path, "wb") as f:
                    remaining = length
                    while remaining > 0:
                        chunk = self.rfile.read(min(65536, remaining))
                        if not chunk:
                            break
                        f.write(chunk)
                        written += len(chunk)
                        remaining -= len(chunk)
                if written > CLIPBOARD_MAX_BYTES:
                    os.remove(out_path)
                    self._send_json({"error": "临时剪贴板单文件不能超过 50 MB"}, 413)
                    return
                now = int(time.time())
                mime = mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
                is_img = ext in IMAGE_EXTS or mime.startswith("image/")
                notes = cleanup_expired_notes()
                with _notes_lock:
                    notes.insert(0, {
                        "id": nid,
                        "type": "image" if is_img else "file",
                        "filename": orig_name,
                        "stored_name": stored_name,
                        "size": written,
                        "mime": mime,
                        "created": now,
                        "expires_at": now + CLIPBOARD_TTL,
                    })
                    if len(notes) > 50:
                        for old in notes[50:]:
                            _delete_clipboard_file(old.get("stored_name", ""))
                        notes = notes[:50]
                    save_json_file(NOTES_PATH, notes)
                    ver = _bump_notes_version_locked()
                self._send_json({"ok": True, "notes": notes, "version": ver})
            except Exception as e:
                try:
                    if os.path.exists(out_path):
                        os.remove(out_path)
                except OSError:
                    pass
                self._send_json({"error": f"上传失败：{e}"}, 500)
            return

        if path == "/api/notes":
            body = self._read_json()
            action = str(body.get("action", "add"))
            notes = cleanup_expired_notes()
            with _notes_lock:
                if action == "delete":
                    nid = str(body.get("id", ""))
                    for n in notes:
                        if n.get("id") == nid:
                            _delete_clipboard_file(n.get("stored_name", ""))
                    notes = [n for n in notes if n.get("id") != nid]
                elif action == "clear":
                    for n in notes:
                        _delete_clipboard_file(n.get("stored_name", ""))
                    notes = []
                else:
                    text = str(body.get("text", "")).strip()
                    if not text:
                        self._send_json({"error": "内容不能为空"}, 400)
                        return
                    now = int(time.time())
                    notes.insert(0, {
                        "id": f"n_{int(time.time()*1000)}",
                        "type": "text",
                        "text": text[:10000],
                        "created": now,
                        "expires_at": now + CLIPBOARD_TTL,
                    })
                    if len(notes) > 50:
                        for old in notes[50:]:
                            _delete_clipboard_file(old.get("stored_name", ""))
                        notes = notes[:50]
                save_json_file(NOTES_PATH, notes)
                ver = _bump_notes_version_locked()
            self._send_json({"ok": True, "notes": notes, "version": ver})
            return

        if path == "/api/ops/clear_thumbs":
            self._send_json({"ok": True, **clear_thumb_cache()})
            return

        if path == "/api/ops/proxy":
            body = self._read_json()
            proxy = str(body.get("proxy", "")).strip()
            cfg = load_pica_config()
            cfg["proxy"] = proxy
            save_pica_config(cfg)
            with _jm_lock:
                _jm_client_cache["client"] = None
                _jm_client_cache["proxy"] = None
            self._send_json({"ok": True, "proxy": proxy})
            return

        if path == "/api/proxy/service":
            import proxy_manager
            body = self._read_json()
            try:
                cfg = load_pica_config()
                res = proxy_manager.control_service(BASE_DIR, str(body.get("action") or ""), nas_proxy=cfg.get("proxy", ""))
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/proxy/mode":
            import proxy_manager
            body = self._read_json()
            try:
                self._send_json(proxy_manager.set_mode(BASE_DIR, str(body.get("mode") or "")))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/proxy/select":
            import proxy_manager
            body = self._read_json()
            try:
                self._send_json(proxy_manager.select_node(BASE_DIR, str(body.get("group") or ""), str(body.get("node") or "")))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/proxy/test":
            import proxy_manager
            body = self._read_json()
            try:
                self._send_json(proxy_manager.test_group_delay(BASE_DIR, str(body.get("group") or "")))
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/proxy/sub":
            import proxy_manager
            body = self._read_json()
            try:
                cfg = load_pica_config()
                res = proxy_manager.update_subscription(
                    BASE_DIR,
                    url=str(body.get("url") or ""),
                    name=str(body.get("name") or ""),
                    nas_proxy=cfg.get("proxy", ""),
                )
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/proxy/use_builtin":
            import proxy_manager
            body = self._read_json()
            enable = bool(body.get("enable", True))
            meta = proxy_manager.load_meta(BASE_DIR)
            port = int(meta.get("mixed_port") or 7890)
            proxy_val = f"http://127.0.0.1:{port}" if enable else ""
            cfg = load_pica_config()
            cfg["proxy"] = proxy_val
            save_pica_config(cfg)
            with _jm_lock:
                _jm_client_cache["client"] = None
                _jm_client_cache["proxy"] = None
            self._send_json({"ok": True, "proxy": proxy_val, "nas_using_builtin": enable})
            return

        if path in ("/api/rootctl/battery", "/api/rootctl/cpu", "/api/rootctl/service", "/api/rootctl/reboot", "/api/rootctl/gateway", "/api/rootctl/adguard"):
            body = self._read_json()
            sub = path[len("/api/rootctl"):]
            try:
                res = _rootctl_req(sub, body)
                if isinstance(res.get("status"), dict):
                    res["status"]["lan_ip"] = get_lan_ip()
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/iptv/config":
            body = self._read_json()
            cfg = load_iptv_config()
            if "active_source" in body:
                cfg["active_source"] = str(body["active_source"])
            if "custom_url" in body:
                cfg["custom_url"] = str(body["custom_url"]).strip()
            save_iptv_config(cfg)
            self._send_json({"ok": True, "config": cfg})
            return

        if path == "/api/iptv/favorites":
            body = self._read_json()
            cid = str(body.get("id", "")).strip()
            if not cid:
                self._send_json({"error": "缺少频道 ID"}, 400)
                return
            with _iptv_favorites_lock:
                favs = load_json_file(IPTV_FAVS_PATH, [])
                faved = cid not in favs and body.get("favorite") is not False
                favs = [cid, *favs] if faved else [x for x in favs if x != cid]
                save_json_file(IPTV_FAVS_PATH, favs)
            self._send_json({"ok": True, "favorited": faved, "favorites": favs})
            return

        if path == "/api/comics/local/delete":
            body = self._read_json()
            rel_id = str(body.get("id", "")).strip()
            if not rel_id:
                self._send_json({"error": "缺少漫画路径"}, 400)
                return
            try:
                full = safe_nas_path(rel_id)
            except ValueError:
                self._send_json({"error": "非法路径"}, 403)
                return
            comics_root = os.path.realpath(COMICS_ROOT)
            real_target = os.path.realpath(full)
            if real_target == comics_root or not real_target.startswith(comics_root + os.sep):
                self._send_json({"error": "仅允许删除 Comics 目录内的本地漫画"}, 403)
                return
            if not os.path.exists(real_target):
                self._send_json({"error": "漫画不存在或已被删除"}, 404)
                return
            try:
                if os.path.isdir(real_target):
                    shutil.rmtree(real_target)
                else:
                    os.remove(real_target)
                # Clean up saved reading progress & local favorite entry
                prog = load_json_file(COMIC_PROGRESS_PATH, {})
                if f"local:{rel_id}" in prog:
                    prog.pop(f"local:{rel_id}", None)
                    save_json_file(COMIC_PROGRESS_PATH, prog)
                favs = load_json_file(COMIC_FAVS_PATH, [])
                new_favs = [f for f in favs if not (f.get("id") == rel_id and f.get("source") == "local")]
                if len(new_favs) != len(favs):
                    save_json_file(COMIC_FAVS_PATH, new_favs)
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": f"删除失败：{e}"}, 500)
            return

        if path == "/api/comics/progress":
            body = self._read_json()
            key = str(body.get("key", "")).strip()
            if key:
                prog = load_json_file(COMIC_PROGRESS_PATH, {})
                prog[key] = {
                    "chapter_id": body.get("chapter_id", ""),
                    "chapter_title": body.get("chapter_title", ""),
                    "page": int(body.get("page", 0)),
                    "updated": int(time.time()),
                }
                save_json_file(COMIC_PROGRESS_PATH, prog)
            self._send_json({"ok": True})
            return

        if path == "/api/comics/online/download":
            body = self._read_json()
            try:
                res = download_online_chapter(
                    str(body.get("manga_title", "OnlineComic")),
                    str(body.get("chapter_title", "Chapter")),
                    str(body.get("chapter_id", "")),
                    pack_cbz=bool(body.get("pack_cbz", True)),
                )
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": f"缓存失败：{e}"}, 500)
            return

        if path == "/api/comics/online/batch_download":
            body = self._read_json()
            chapters = body.get("chapters") or []
            if not isinstance(chapters, list) or not chapters:
                self._send_json({"error": "未选择章节"}, 400)
                return
            task = start_batch_comic_download(
                str(body.get("manga_title", "OnlineComic")),
                chapters,
                bool(body.get("pack_cbz", True)),
            )
            self._send_json({"ok": True, "task": task})
            return

        if path == "/api/comics/favorites":
            body = self._read_json()
            action = str(body.get("action", "toggle"))
            book = body.get("book") or {}
            bid = str(book.get("id", ""))
            source = str(book.get("source", "online"))
            if not bid:
                self._send_json({"error": "缺少漫画 ID"}, 400)
                return
            favs = load_json_file(COMIC_FAVS_PATH, [])
            exists = any(f.get("id") == bid and f.get("source") == source for f in favs)
            if action == "remove" or (action == "toggle" and exists):
                favs = [f for f in favs if not (f.get("id") == bid and f.get("source") == source)]
                faved = False
            else:
                if not exists:
                    favs.insert(0, {
                        "id": bid,
                        "source": source,
                        "title": book.get("title", ""),
                        "cover": book.get("cover", ""),
                        "desc": book.get("desc", ""),
                        "tags": book.get("tags", []),
                        "year": book.get("year", ""),
                        "status": book.get("status", ""),
                    })
                faved = True
            save_json_file(COMIC_FAVS_PATH, favs)
            self._send_json({"ok": True, "favorited": faved, "books": favs})
            return

        if path == "/api/pica/config":
            body = self._read_json()
            account = str(body.get("account", "")).strip()
            password = str(body.get("password", ""))
            proxy = str(body.get("proxy", "")).strip()
            channel = int(body.get("channel", 2) or 2)
            quality = str(body.get("image_quality", "original") or "original")
            old = load_pica_config()
            if not password and account == old.get("account"):
                password = old.get("password", "")
            if not account or not password:
                self._send_json({"error": "请输入哔咔账号和密码"}, 400)
                return
            try:
                pica_login(account, password, proxy, channel, quality)
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)
            return

        if path == "/api/pica/punch":
            try:
                res = _pica_request("POST", "users/punch-in")
                self._send_json({"ok": True, "res": res})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/pica/fav":
            body = self._read_json()
            bid = str(body.get("id", ""))
            try:
                res = _pica_request("POST", f"comics/{quote(bid)}/favourite")
                self._send_json({"ok": True, "action": res.get("action", "")})
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
            return

        if path == "/api/pica/download":
            body = self._read_json()
            try:
                res = download_pica_chapter(
                    str(body.get("manga_title", "PicaComic")),
                    str(body.get("chapter_title", "Chapter")),
                    str(body.get("book_id", "")),
                    str(body.get("order", "1")),
                    pack_cbz=bool(body.get("pack_cbz", True)),
                )
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": f"缓存失败：{e}"}, 500)
            return

        if path == "/api/pica/batch_download":
            body = self._read_json()
            chapters = body.get("chapters") or []
            if not isinstance(chapters, list) or not chapters:
                self._send_json({"error": "未选择章节"}, 400)
                return
            task = start_batch_pica_download(
                str(body.get("manga_title", "PicaComic")),
                str(body.get("book_id", "")),
                chapters,
                bool(body.get("pack_cbz", True)),
            )
            self._send_json({"ok": True, "task": task})
            return

        if path == "/api/jm/download":
            body = self._read_json()
            try:
                res = download_jm_chapter(
                    str(body.get("manga_title", "JMComic")),
                    str(body.get("chapter_title", "Chapter")),
                    str(body.get("photo_id", "")),
                    pack_cbz=bool(body.get("pack_cbz", True)),
                )
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": f"缓存失败：{e}"}, 500)
            return

        if path == "/api/jm/batch_download":
            body = self._read_json()
            chapters = body.get("chapters") or []
            if not isinstance(chapters, list) or not chapters:
                self._send_json({"error": "未选择章节"}, 400)
                return
            task = start_batch_jm_download(
                str(body.get("manga_title", "JMComic")),
                chapters,
                bool(body.get("pack_cbz", True)),
            )
            self._send_json({"ok": True, "task": task})
            return

        if path == "/api/venera/download":
            body = self._read_json()
            try:
                res = download_venera_chapter(
                    str(body.get("key", "")),
                    str(body.get("manga_title", "Comic")),
                    str(body.get("chapter_title", "Chapter")),
                    str(body.get("comic_id", "")),
                    str(body.get("ep_id", "")),
                    pack_cbz=bool(body.get("pack_cbz", True)),
                )
                self._send_json({"ok": True, **res})
            except Exception as e:
                self._send_json({"error": f"缓存失败：{e}"}, 500)
            return

        if path == "/api/venera/batch_download":
            body = self._read_json()
            chapters = body.get("chapters") or []
            if not isinstance(chapters, list) or not chapters:
                self._send_json({"error": "未选择章节"}, 400)
                return
            task = start_batch_venera_download(
                str(body.get("key", "")),
                str(body.get("manga_title", "Comic")),
                str(body.get("comic_id", "")),
                chapters,
                bool(body.get("pack_cbz", True)),
            )
            self._send_json({"ok": True, "task": task})
            return

        if path == "/api/comics/sources":
            body = self._read_json()
            sources = body.get("sources")
            if isinstance(sources, list):
                save_json_file(COMIC_SOURCES_PATH, sources)
            self._send_json({"ok": True})
            return

        if path == "/api/files/upload":
            dir_rel = qs.get("dir", ["/"])[0]
            raw_name = qs.get("name", [""])[0]
            fname = os.path.basename(unquote(raw_name).strip())
            if not fname or fname in (".", ".."):
                self._send_json({"error": "文件名无效"}, 400)
                return
            try:
                target_dir = safe_nas_path(dir_rel)
                if not os.path.isdir(target_dir):
                    self._send_json({"error": "目标目录不存在"}, 404)
                    return
                length = int(self.headers.get("Content-Length", "-1"))
                if length < 0:
                    self._send_json({"error": "缺少 Content-Length"}, 411)
                    return
                dst = os.path.join(target_dir, fname)
                tmp = os.path.join(target_dir, f".uploading_{int(time.time()*1000)}_{fname}")
                remaining = length
                with open(tmp, "wb") as out:
                    while remaining > 0:
                        chunk = self.rfile.read(min(262144, remaining))
                        if not chunk:
                            break
                        out.write(chunk)
                        remaining -= len(chunk)
                if remaining != 0:
                    os.remove(tmp)
                    self._send_json({"error": "上传中断"}, 400)
                    return
                os.replace(tmp, dst)
                self._send_json({"ok": True, "path": to_rel_path(dst), "size": length})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)
            return

        self._send_json({"error": "Not found"}, 404)


def main():
    os.makedirs(NAS_ROOT, exist_ok=True)
    _start_clipboard_gc_loop()
    get_nano_agent().start_cron_daemon()
    server = ThreadingHTTPServer((HOST, PORT), NovaNASHandler)
    print(f"[NovaNAS] Listening on http://{HOST}:{PORT} (root: {NAS_ROOT})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
