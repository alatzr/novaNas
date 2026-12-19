"""Safe NAS path resolution, SD card detection, atomic JSON, and file helpers."""

import json
import os
import posixpath
import re
import secrets
import threading
import time
from contextlib import contextmanager

from ..atomic_io import save_json_file
from .auth import make_media_token
from .config import AUDIO_EXTS, IMAGE_EXTS, NAS_ROOT, TEXT_EXTS, VIDEO_EXTS

_SD_CACHE_LOCK = threading.Lock()
_SD_CACHE_TS = 0.0
_SD_CACHE_VAL = None
_SD_CACHE_TTL = 5.0
_NAS_ROOT_REAL = os.path.realpath(NAS_ROOT)


def detect_external_sd(force: bool = False):
    """Auto-detect mounted Android external SD card under /storage/<UUID> (5s TTL cache)."""
    global _SD_CACHE_TS, _SD_CACHE_VAL
    now = time.monotonic()
    if not force:
        with _SD_CACHE_LOCK:
            if _SD_CACHE_TS > 0.0 and (now - _SD_CACHE_TS) < _SD_CACHE_TTL:
                return _SD_CACHE_VAL
    res = _detect_external_sd_uncached()
    with _SD_CACHE_LOCK:
        _SD_CACHE_TS = time.monotonic()
        _SD_CACHE_VAL = res
    return res


def _detect_external_sd_uncached():
    """Actual FUSE/storage scan for external SD card."""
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


@contextmanager
def staged_upload(stream, length, directory):
    tmp = os.path.join(directory, ".uploading_" + secrets.token_hex(12))
    out = open(tmp, "xb")
    try:
        with out:
            remaining = length
            while remaining:
                chunk = stream.read(min(262144, remaining))
                if not chunk:
                    raise EOFError("上传中断，文件未完整接收")
                out.write(chunk)
                remaining -= len(chunk)
        yield tmp
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def safe_nas_path(rel_path: str, *, allow_root: bool = True) -> str:
    rel = (rel_path or "/").replace("\\", "/")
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
    if real_p == _NAS_ROOT_REAL:
        return "/"
    if real_p.startswith(_NAS_ROOT_REAL + os.sep):
        return "/" + os.path.relpath(real_p, _NAS_ROOT_REAL).replace(os.sep, "/")
    if real_p == NAS_ROOT:
        return "/"
    if real_p.startswith(NAS_ROOT + os.sep):
        return "/" + os.path.relpath(real_p, NAS_ROOT).replace(os.sep, "/")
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


def _nat_key(s: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def _natural_sort_key(text: str):
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", text or "")]


def _format_size_short(num_bytes: int) -> str:
    n = float(max(0, num_bytes))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.1f} {unit}" if unit in ("GB", "TB") else f"{n:.0f} {unit}"
        n /= 1024.0
    return "0 B"


def load_json_file(path: str, default):
    if not os.path.isfile(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default
