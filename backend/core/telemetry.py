"""System telemetry, service status/control, logs, and storage stats."""

import json
import os
import shutil
import socket
import subprocess
import threading
import time

from .config import HOME_DIR, NAS_ROOT, THUMB_DIR
from .db import file_generation
from .storage import _dir_size, detect_external_sd

_stats_lock = threading.Lock()
_prev_cpu = None
_prev_net = None
_prev_net_time = None
_bat_cache = None
_bat_cache_ts = 0.0

_services_lock = threading.Lock()
_services_status = {}
_services_checked = 0.0
_storage_cache_lock = threading.Lock()
_storage_cache = {"ts": 0.0, "gen": -1, "data": None}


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
        total = sum(parts[:8])  # guest time is already included in user/nice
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
    info = {
        "available": False,
        "percentage": 0,
        "status": "UNKNOWN",
        "plugged": "UNPLUGGED",
        "temperature": 0.0,
        "health": "UNKNOWN",
    }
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
        return subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=2).returncode == 0
    except Exception:
        return False


def get_services_status(refresh=False):
    global _services_status, _services_checked
    with _services_lock:
        if not refresh and _services_status and time.monotonic() - _services_checked < 10:
            return _services_status
    fresh = {
        "openlist": check_proc("openlist"),
        "qbittorrent": check_proc("/usr/bin/[q]bittorrent-nox", full=True),
        "minidlna": check_proc("/usr/sbin/[m]inidlnad", full=True),
        "sshd": check_proc("sshd"),
    }
    with _services_lock:
        _services_status = fresh
        _services_checked = time.monotonic()
    return fresh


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


def get_thumb_stats():
    size = count = 0
    if os.path.isdir(THUMB_DIR):
        with os.scandir(THUMB_DIR) as entries:
            for entry in entries:
                if entry.name.startswith("."):
                    continue
                try:
                    if entry.is_file():
                        size += entry.stat().st_size
                        count += 1
                except FileNotFoundError:
                    continue
    return {"thumb_bytes": size, "thumb_count": count}


def get_storage_breakdown(force: bool = False):
    cur_gen = file_generation()
    now_m = time.monotonic()
    if not force:
        with _storage_cache_lock:
            if (
                _storage_cache["data"] is not None
                and _storage_cache["gen"] == cur_gen
                and (now_m - _storage_cache["ts"]) < 120.0
            ):
                return _storage_cache["data"]
    cats = []
    known = [
        ("Movies", "电影"),
        ("Downloads", "下载"),
        ("Photos", "相册"),
        ("Comics", "漫画"),
        ("Files", "文档"),
    ]
    known_names = {k for k, _ in known}
    for folder, label in known:
        p = os.path.join(NAS_ROOT, folder)
        cats.append({"name": label, "folder": folder, "size": _dir_size(p)})
    other_size = 0
    if os.path.isdir(NAS_ROOT):
        with os.scandir(NAS_ROOT) as it:
            for entry in it:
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
    data = {"categories": cats, **get_thumb_stats()}
    with _storage_cache_lock:
        _storage_cache["ts"] = time.monotonic()
        _storage_cache["gen"] = cur_gen
        _storage_cache["data"] = data
    return data


def clear_thumb_cache():
    before = _dir_size(THUMB_DIR)
    removed = 0
    if os.path.isdir(THUMB_DIR):
        with os.scandir(THUMB_DIR) as it:
            for entry in it:
                try:
                    if entry.is_file():
                        os.remove(entry.path)
                        removed += 1
                except OSError:
                    pass
    with _storage_cache_lock:
        _storage_cache["ts"] = 0.0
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
        max_read = 256 * 1024
        with open(log_path, "rb") as f:
            f.seek(0, os.SEEK_END)
            fsize = f.tell()
            start = max(0, fsize - max_read)
            f.seek(start)
            chunk = f.read(max_read)
        text = chunk.decode("utf-8", errors="replace")
        all_lines = text.splitlines(keepends=True)
        if start > 0 and all_lines:
            all_lines = all_lines[1:]
        return "".join(all_lines[-lines:]) or "(日志为空)"
    except Exception as e:
        return f"(读取日志失败: {e})"
