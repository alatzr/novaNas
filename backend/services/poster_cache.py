"""Shared two-tier (RAM + disk) LRU poster/cover cache with single-flight coalescing."""

from collections import OrderedDict
import hashlib
import io
import os
import ssl
import threading
import time
import urllib.request
from urllib.parse import urlparse

from ..core.config import HAS_PIL, Image, ImageOps, THUMB_DIR

POSTER_CACHE_DIR = os.path.join(THUMB_DIR, "poster_cache")
_RAM_MAX_ITEMS = 160
_RAM_MAX_BYTES = 24 * 1024 * 1024
_DISK_CLEAN_EVERY = 150
_DISK_MAX_FILES = 1200
_DISK_TARGET_FILES = 900
_MAX_FETCH_BYTES = 4 * 1024 * 1024
_OPTIMIZE_THRESHOLD_BYTES = 200 * 1024
_OPTIMIZE_MAX_WIDTH = 480
_CACHE_CONTROL = "public, max-age=604800, immutable"

_DOMESTIC_HOSTS = (
    "doubanio.com",
    "byteimg.com",
    "pstatp.com",
    "hdslb.com",
    "bilibili.com",
    "iqiyipic.com",
    "gtimg.com",
    "qhimg.com",
    "ykimg.com",
    "mgtv.com",
)

_EXT_TO_CTYPE = {
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".avif": "image/avif",
}

_CTYPE_TO_EXT = {
    "image/webp": ".webp",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/avif": ".avif",
}

_lock = threading.Lock()
_ram_cache: "OrderedDict[str, tuple[bytes, str, str]]" = OrderedDict()
_ram_bytes = 0
_inflight: "dict[str, threading.Event]" = {}
_write_count = 0
_cleaning = False
_ssl_ctx = ssl._create_unverified_context()
_DEFAULT_UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36"


def _ensure_dir():
    try:
        os.makedirs(POSTER_CACHE_DIR, exist_ok=True)
    except OSError:
        pass


def _is_domestic_host(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    if not host:
        return False
    for dom in _DOMESTIC_HOSTS:
        if host == dom or host.endswith("." + dom):
            return True
    return False


def _cache_key(source: str, url: str, referer: str) -> str:
    raw = f"{source}|{url}|{referer}".encode("utf-8", errors="ignore")
    return hashlib.sha1(raw).hexdigest()


def _ram_get(key: str):
    with _lock:
        item = _ram_cache.get(key)
        if item is not None:
            _ram_cache.move_to_end(key)
            return item
    return None


def _ram_put(key: str, data: bytes, ctype: str, etag: str):
    global _ram_bytes
    size = len(data)
    if size <= 0 or size > 2 * 1024 * 1024:
        return
    with _lock:
        old = _ram_cache.pop(key, None)
        if old is not None:
            _ram_bytes -= len(old[0])
        _ram_cache[key] = (data, ctype, etag)
        _ram_bytes += size
        while len(_ram_cache) > _RAM_MAX_ITEMS or _ram_bytes > _RAM_MAX_BYTES:
            _, evicted = _ram_cache.popitem(last=False)
            _ram_bytes -= len(evicted[0])


def _ext_from_ctype(ctype: str, data: bytes) -> str:
    base = (ctype or "").split(";", 1)[0].strip().lower()
    if base in _CTYPE_TO_EXT:
        return _CTYPE_TO_EXT[base]
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    return ".jpg"


def _disk_find(key: str):
    for ext, ctype in _EXT_TO_CTYPE.items():
        path = os.path.join(POSTER_CACHE_DIR, key + ext)
        if os.path.isfile(path):
            try:
                with open(path, "rb") as f:
                    data = f.read(_MAX_FETCH_BYTES + 1)
                if data and len(data) <= _MAX_FETCH_BYTES:
                    return data, ctype
            except OSError:
                return None
    return None


def _prune_disk_bg():
    global _cleaning
    try:
        entries = []
        with os.scandir(POSTER_CACHE_DIR) as it:
            for ent in it:
                if ent.is_file() and not ent.name.startswith("."):
                    try:
                        entries.append((ent.stat().st_mtime, ent.path))
                    except OSError:
                        continue
        if len(entries) > _DISK_MAX_FILES:
            entries.sort(key=lambda x: x[0])
            remove_cnt = len(entries) - _DISK_TARGET_FILES
            for _, p in entries[:remove_cnt]:
                try:
                    os.unlink(p)
                except OSError:
                    pass
    except OSError:
        pass
    finally:
        with _lock:
            _cleaning = False


def _disk_put(key: str, data: bytes, ctype: str):
    global _write_count, _cleaning
    _ensure_dir()
    ext = _ext_from_ctype(ctype, data)
    target = os.path.join(POSTER_CACHE_DIR, key + ext)
    tmp = os.path.join(POSTER_CACHE_DIR, f".{key}.{threading.get_ident()}.{int(time.time() * 1000)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except OSError:
        try:
            if os.path.exists(tmp):
                os.unlink(tmp)
        except OSError:
            pass
        return

    should_clean = False
    with _lock:
        _write_count += 1
        if _write_count >= _DISK_CLEAN_EVERY and not _cleaning:
            _write_count = 0
            _cleaning = True
            should_clean = True
    if should_clean:
        threading.Thread(target=_prune_disk_bg, daemon=True).start()


def _optimize_poster(data: bytes, ctype: str) -> tuple[bytes, str]:
    base_ct = (ctype or "").split(";", 1)[0].strip().lower()
    if not HAS_PIL or not data or len(data) <= _OPTIMIZE_THRESHOLD_BYTES:
        return data, ctype or "image/jpeg"
    if base_ct == "image/gif" or data[:6] in (b"GIF87a", b"GIF89a"):
        return data, "image/gif"
    try:
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            if im.width > _OPTIMIZE_MAX_WIDTH:
                ratio = _OPTIMIZE_MAX_WIDTH / float(im.width)
                new_h = max(1, int(round(im.height * ratio)))
                im = im.resize((_OPTIMIZE_MAX_WIDTH, new_h), Image.Resampling.LANCZOS)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA" if "A" in im.mode else "RGB")
            buf = io.BytesIO()
            im.save(buf, format="WEBP", quality=82, method=4)
            out = buf.getvalue()
            if out and len(out) < len(data):
                return out, "image/webp"
    except Exception:
        pass
    return data, ctype or "image/jpeg"


def _fetch_upstream(url: str, referer: str, proxy_url: str, timeout: int) -> tuple[bytes, str]:
    if _is_domestic_host(url):
        modes = ["", proxy_url] if proxy_url else [""]
    else:
        modes = [proxy_url, ""] if proxy_url else [""]
    hdrs = {
        "User-Agent": _DEFAULT_UA,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    if referer:
        hdrs["Referer"] = referer
    last_err = None
    for mpx in modes:
        try:
            handlers = [
                urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=_ssl_ctx),
            ]
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.build_opener(*handlers).open(req, timeout=timeout) as resp:
                data = resp.read(_MAX_FETCH_BYTES + 1)
                if not data or len(data) > _MAX_FETCH_BYTES:
                    raise ValueError("封面体积超出限制")
                ctype = (resp.headers.get("Content-Type") or "image/jpeg").split(";", 1)[0].strip()
                if not ctype.lower().startswith("image/"):
                    # Keep safe image fallback if upstream omits/mislabels image Content-Type
                    ext = _ext_from_ctype("", data)
                    ctype = _EXT_TO_CTYPE.get(ext, "image/jpeg")
                return data, ctype
        except Exception as exc:
            last_err = exc
            continue
    raise RuntimeError(f"封面拉取失败: {last_err}")


def _send_not_modified(ctx, etag: str):
    h = ctx.handler
    h.send_response(304)
    h.send_header("ETag", etag)
    h.send_header("Cache-Control", _CACHE_CONTROL)
    h.send_header("Content-Length", "0")
    h.end_headers()


def _etag_matches(header_val: str, etag: str) -> bool:
    if not header_val:
        return False
    val = header_val.strip()
    if val == "*":
        return True
    for part in val.split(","):
        tok = part.strip()
        if tok.startswith("W/"):
            tok = tok[2:].strip()
        if tok == etag:
            return True
    return False


def serve_poster(ctx, url: str, referer: str = "", proxy_url: str = "", source: str = "",
                 transform=None, timeout: int = 10):
    """Serve an external poster image through RAM + disk LRU cache with ETag/304."""
    h = ctx.handler
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        h.send_response(400)
        h.send_header("Content-Length", "0")
        h.send_header("Cache-Control", "no-store")
        h.end_headers()
        return

    key = _cache_key(source, url, referer)
    etag = f'"{key[:16]}"'
    inm = h.headers.get("If-None-Match", "")
    if _etag_matches(inm, etag):
        _send_not_modified(ctx, etag)
        return

    hit = _ram_get(key)
    if hit is not None:
        data, ctype, hit_etag = hit
        ctx.send_bytes(
            data, ctype, 200,
            extra_headers=[("ETag", hit_etag), ("Cache-Control", _CACHE_CONTROL)],
        )
        return

    disk_hit = _disk_find(key)
    if disk_hit is not None:
        data, ctype = disk_hit
        _ram_put(key, data, ctype, etag)
        ctx.send_bytes(
            data, ctype, 200,
            extra_headers=[("ETag", etag), ("Cache-Control", _CACHE_CONTROL)],
        )
        return

    # Single-flight coalescing so concurrent grid requests don't stampede upstream
    owner = False
    with _lock:
        ev = _inflight.get(key)
        if ev is None:
            ev = threading.Event()
            _inflight[key] = ev
            owner = True

    if not owner:
        ev.wait(timeout=timeout + 2)
        hit = _ram_get(key)
        if hit is not None:
            data, ctype, hit_etag = hit
            ctx.send_bytes(
                data, ctype, 200,
                extra_headers=[("ETag", hit_etag), ("Cache-Control", _CACHE_CONTROL)],
            )
            return
        disk_hit = _disk_find(key)
        if disk_hit is not None:
            data, ctype = disk_hit
            ctx.send_bytes(
                data, ctype, 200,
                extra_headers=[("ETag", etag), ("Cache-Control", _CACHE_CONTROL)],
            )
            return
        h.send_response(404)
        h.send_header("Content-Length", "0")
        h.send_header("Cache-Control", "no-store")
        h.end_headers()
        return

    try:
        data, ctype = _fetch_upstream(url, referer, proxy_url, timeout)
        if transform is not None:
            data, ctype = transform(data)
        data, ctype = _optimize_poster(data, ctype)
        _ram_put(key, data, ctype, etag)
        _disk_put(key, data, ctype)
        ctx.send_bytes(
            data, ctype, 200,
            extra_headers=[("ETag", etag), ("Cache-Control", _CACHE_CONTROL)],
        )
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception:
        try:
            h.send_response(404)
            h.send_header("Content-Length", "0")
            h.send_header("Cache-Control", "no-store")
            h.end_headers()
        except Exception:
            pass
    finally:
        with _lock:
            done_ev = _inflight.pop(key, None)
        if done_ev is not None:
            done_ev.set()
