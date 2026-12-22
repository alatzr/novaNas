"""PS Vita 2000 native companion (NovaVita.vpk) backend routes (/api/psv/*)."""

from datetime import datetime
from html.parser import HTMLParser
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from urllib.parse import urlparse

from ..core.config import DATA_DIR, NAS_ROOT, PORT, THUMB_DIR
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import safe_nas_path, staged_upload
from ..core.telemetry import read_battery, read_cpu_percent, read_disk, read_memory
from ..services import comics_service, domain, ebook_service

router = Router()

# ---- Constants & Runtime Directories ----
PSV_IMG_CACHE_DIR = os.path.join(THUMB_DIR, "psv_img")
PSV_HLS_ROOT_DIR = os.path.join(THUMB_DIR, "psv_hls")
PSV_BACKUP_DIR = os.path.join(NAS_ROOT, "Backups", "PSV")
_PSV_IMG_MAX_FILES = 500
_PSV_BACKUP_MAX_BYTES = 128 * 1024 * 1024
_PSV_HLS_IDLE_SECONDS = 90.0
_PSV_2FA_TTL_SECONDS = 120.0
_PSV_VID_SEG_SECONDS = 6
_VID_RAMP_DURS = (6, 8, 10, 14, 18, 22)
_VID_STEADY_DUR = 24


def _build_segment_cut_times(max_sec: int = 7200) -> str:
    cuts = []
    t = 0
    idx = 0
    while t < max_sec:
        dur = _VID_RAMP_DURS[idx] if idx < len(_VID_RAMP_DURS) else _VID_STEADY_DUR
        t += dur
        cuts.append(str(t))
        idx += 1
    return ",".join(cuts)
_PSV_SKIP_TITLES = {
    "封面", "版权", "版权页", "版权信息", "扉页", "目录", "内容简介", "书名页",
    "cover", "toc", "contents",
}

# ---- Active HLS Transcode State (Single Active Job on Phone NAS) ----
_hls_lock = threading.Lock()
_hls_job = None  # {"sid", "dir", "proc", "last_access", "url", "title", "started_at", "client_id", "seq"}
_hls_watchdog_started = False
_hls_last_client_id = ""
_hls_last_seq = 0

# ---- Physical 2FA Queue (In-Memory Only, Zero Secrets on Disk) ----
_auth_lock = threading.Lock()
_auth_requests = {}  # id -> dict

# ---- Helpers ----
class _PlainTextHTMLParser(HTMLParser):
    _BLOCK_TAGS = {
        "p", "div", "br", "h1", "h2", "h3", "h4", "h5", "h6",
        "li", "blockquote", "tr", "section", "article", "header", "footer", "hr",
    }

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._parts = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t in ("script", "style"):
            self._skip += 1
            return
        if self._skip:
            return
        if t in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in ("script", "style"):
            if self._skip > 0:
                self._skip -= 1
            return
        if self._skip:
            return
        if t in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data):
        if self._skip or not data:
            return
        self._parts.append(data)

    def get_text(self) -> str:
        raw = "".join(self._parts)
        raw = raw.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw.split("\n")]
        cleaned = []
        for ln in lines:
            if ln:
                cleaned.append(ln)
            elif cleaned and cleaned[-1] != "":
                cleaned.append("")
        while cleaned and cleaned[-1] == "":
            cleaned.pop()
        return "\n".join(cleaned)


def _html_to_paragraphs(html_text: str):
    parser = _PlainTextHTMLParser()
    parser.feed(html_text or "")
    parser.close()
    text = parser.get_text()
    paras = [ln.strip() for ln in text.split("\n") if ln.strip()]
    return "\n\n".join(paras), paras


def _prune_img_cache():
    try:
        entries = []
        for ent in os.scandir(PSV_IMG_CACHE_DIR):
            if ent.is_file() and ent.name.endswith(".jpg"):
                try:
                    entries.append((ent.stat().st_mtime, ent.path))
                except OSError:
                    pass
        if len(entries) <= _PSV_IMG_MAX_FILES:
            return
        entries.sort(key=lambda x: x[0])
        for _, p in entries[: len(entries) - _PSV_IMG_MAX_FILES + 50]:
            try:
                os.unlink(p)
            except OSError:
                pass
    except OSError:
        pass


def _extract_session_cookie(cookie_hdr: str) -> str:
    if not cookie_hdr or "\r" in cookie_hdr or "\n" in cookie_hdr:
        return ""
    m = re.search(r"(?:^|;\s*)(novanas_session=[A-Za-z0-9._-]+)", cookie_hdr)
    return m.group(1) if m else ""


def _fetch_bytes_for_psv(target_url: str, cookie_hdr: str = "", timeout: int = 18):
    if "\r" in target_url or "\n" in target_url:
        raise ValueError("Invalid control chars in URL")
    ssl_ctx = ssl._create_unverified_context()
    if target_url.startswith("/api/"):
        if ".." in target_url:
            raise ValueError("Invalid path traversal in URL")
        local_url = f"http://127.0.0.1:{PORT}{target_url}"
        hdrs = {"User-Agent": "NovaVita/1.0"}
        sc = _extract_session_cookie(cookie_hdr)
        if sc:
            hdrs["Cookie"] = sc
        req = urllib.request.Request(local_url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read(20 * 1024 * 1024)

    parsed = urlparse(target_url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Unsupported image URL scheme")

    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    modes = ["", px] if px else [""]
    last_err = None
    for mpx in modes:
        try:
            handlers = [
                urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=ssl_ctx),
            ]
            hdrs = {
                "User-Agent": "Mozilla/5.0 NovaVita/1.0",
                "Accept": "image/*,*/*;q=0.8",
                "Referer": f"{parsed.scheme}://{parsed.netloc}/",
            }
            req = urllib.request.Request(target_url, headers=hdrs)
            with urllib.request.build_opener(*handlers).open(req, timeout=timeout) as resp:
                return resp.read(20 * 1024 * 1024)
        except Exception as e:
            last_err = e
    raise RuntimeError(f"Image fetch failed: {last_err}")


def _sanitize_zip_name(raw_name: str) -> str:
    base = os.path.basename((raw_name or "").strip())
    base = re.sub(r"[^a-zA-Z0-9._-]+", "_", base).strip("._")
    if not base:
        base = f"psv_saves_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"
    if not base.lower().endswith(".zip"):
        base += ".zip"
    return base[:96]


def _kill_hls_job_locked():
    global _hls_job
    job = _hls_job
    _hls_job = None
    if not job:
        return
    proc = job.get("proc")
    if proc is not None and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=1.5)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=2.0)
            except Exception:
                pass
    job_dir = job.get("dir")
    if job_dir and os.path.isdir(job_dir):
        shutil.rmtree(job_dir, ignore_errors=True)


def _ensure_hls_watchdog():
    global _hls_watchdog_started
    with _hls_lock:
        if _hls_watchdog_started:
            return
        _hls_watchdog_started = True
        # Clean up any orphaned transcode dirs from a previous server crash/restart
        if os.path.isdir(PSV_HLS_ROOT_DIR):
            for ent in os.scandir(PSV_HLS_ROOT_DIR):
                if ent.is_dir() and re.fullmatch(r"[0-9a-f]{32}", ent.name):
                    shutil.rmtree(ent.path, ignore_errors=True)

    def _loop():
        while True:
            time.sleep(10)
            with _hls_lock:
                if _hls_job is None:
                    continue
                idle = time.monotonic() - _hls_job.get("last_access", 0.0)
                exited = _hls_job["proc"].poll() is not None
                if idle > _PSV_HLS_IDLE_SECONDS or (exited and idle > 60.0):
                    _kill_hls_job_locked()

    t = threading.Thread(target=_loop, name="psv-hls-watchdog", daemon=True)
    t.start()


def _prune_auth_requests_locked():
    now = time.time()
    stale = [rid for rid, item in _auth_requests.items() if now > item["expires_at"] + 60]
    for rid in stale:
        _auth_requests.pop(rid, None)
    for item in _auth_requests.values():
        if item["status"] == "pending" and now > item["expires_at"]:
            item["status"] = "expired"


def _resolve_ffmpeg() -> str:
    return shutil.which("ffmpeg") or "/data/data/com.termux/files/usr/bin/ffmpeg"


# ---- 1. Fast Telemetry & Dashboard Ping ----
@router.get("/api/psv/ping")
def psv_ping(ctx: RequestContext):
    now_dt = datetime.now()
    bat = {"percentage": 0, "temperature": 0.0, "status": "UNKNOWN", "plugged": "UNPLUGGED"}
    cpu = 0.0
    ram_pct = 0.0
    disk_free_gb = 0.0
    disk_total_gb = 0.0
    try:
        bat = read_battery() or bat
        cpu = read_cpu_percent()
        mem = read_memory() or {}
        ram_pct = float(mem.get("percent") or 0.0)
        dsk = read_disk() or {}
        disk_free_gb = round(float(dsk.get("free") or 0) / (1024 ** 3), 1)
        disk_total_gb = round(float(dsk.get("total") or 0) / (1024 ** 3), 1)
    except Exception:
        pass

    proxy_info = {"running": False, "mode": "rule", "current_node": ""}
    try:
        cfg = comics_service.load_pica_config()
        ps = domain.proxy_manager().get_status(DATA_DIR, nas_proxy=cfg.get("proxy", ""))
        proxy_info = {
            "running": bool(ps.get("running")),
            "mode": str(ps.get("mode") or "rule"),
            "current_node": str(ps.get("active_node") or ""),
            "active_group": str(ps.get("active_group") or ""),
        }
    except Exception:
        pass

    pc_info = {
        "online": False,
        "cpu": 0.0,
        "ram": 0.0,
        "gpu": 0.0,
        "temp": 0.0,
        "volume": 0,
        "muted": False,
        "name": "我的电脑",
    }
    try:
        pst = domain.life_tools().get_pc_status(DATA_DIR) or {}
        pc_info["name"] = str(pst.get("name") or "我的电脑")
        pc_info["online"] = bool(pst.get("online"))
        if pc_info["online"]:
            pc_info["cpu"] = round(float(pst.get("cpu_percent") or pst.get("cpu") or 0.0), 1)
            mem_obj = pst.get("memory") if isinstance(pst.get("memory"), dict) else {}
            pc_info["ram"] = round(float(mem_obj.get("percent") or pst.get("ram_percent") or pst.get("ram") or 0.0), 1)
            gpu_obj = pst.get("gpu") if isinstance(pst.get("gpu"), dict) else {}
            pc_info["gpu"] = round(float(gpu_obj.get("percent") or gpu_obj.get("util") or 0.0), 1)
            pc_info["temp"] = round(float(pst.get("cpu_temp") or pst.get("temp") or gpu_obj.get("temp") or 0.0), 1)
            vol_obj = pst.get("volume") if isinstance(pst.get("volume"), dict) else {}
            if vol_obj:
                pc_info["volume"] = int(vol_obj.get("percent") if vol_obj.get("percent") is not None else (vol_obj.get("level") or 0))
                pc_info["muted"] = bool(vol_obj.get("muted"))
            else:
                pc_info["volume"] = int(pst.get("volume") or 0)
                pc_info["muted"] = bool(pst.get("muted"))
    except Exception:
        pass

    with _auth_lock:
        _prune_auth_requests_locked()
        pending_cnt = sum(1 for item in _auth_requests.values() if item["status"] == "pending")

    ctx.send_json({
        "ok": True,
        "time": int(time.time()),
        "time_str": now_dt.strftime("%H:%M:%S"),
        "date_str": now_dt.strftime("%Y-%m-%d"),
        "nas": {
            "battery": int(bat.get("percentage") or 0),
            "temp": round(float(bat.get("temperature") or 0.0), 1),
            "status": str(bat.get("status") or ""),
            "plugged": str(bat.get("plugged") or ""),
            "cpu": round(float(cpu or 0.0), 1),
            "ram_pct": round(ram_pct, 1),
            "disk_free_gb": disk_free_gb,
            "disk_total_gb": disk_total_gb,
        },
        "proxy": proxy_info,
        "pc": pc_info,
        "pending_2fa_count": pending_cnt,
    })


# ---- 2. PSV-Safe Baseline JPEG Image Transcoder & Cache ----
@router.get("/api/psv/img")
def psv_img(ctx: RequestContext):
    url = (ctx.q("url", "") or "").strip()
    if not url:
        ctx.handler.send_error(400, "Missing url")
        return
    if not (url.startswith("/api/") or url.startswith("http://") or url.startswith("https://")):
        ctx.handler.send_error(400, "Invalid url")
        return
    try:
        max_w = max(64, min(1024, int(ctx.q("max_w", "960") or 960)))
        max_h = max(64, min(1920, int(ctx.q("max_h", "1600") or 1600)))
        q = max(40, min(95, int(ctx.q("q", "82") or 82)))
        slice_idx = ctx.q("slice", "")
        slice_h = max(256, min(1600, int(ctx.q("slice_h", "1088") or 1088)))
    except ValueError:
        ctx.handler.send_error(400, "Invalid params")
        return

    os.makedirs(PSV_IMG_CACHE_DIR, exist_ok=True)
    ckey = hashlib.sha1(f"{url}|w={max_w}|h={max_h}|q={q}|s={slice_idx}|sh={slice_h}".encode("utf-8")).hexdigest()
    cpath = os.path.join(PSV_IMG_CACHE_DIR, f"{ckey}.jpg")
    meta_path = os.path.join(PSV_IMG_CACHE_DIR, f"{ckey}.slices")
    if os.path.isfile(cpath):
        try:
            with open(cpath, "rb") as f:
                data = f.read()
            slices_hdr = "1"
            if os.path.isfile(meta_path):
                with open(meta_path, "r", encoding="utf-8") as mf:
                    slices_hdr = mf.read().strip() or "1"
            ctx.send_bytes(
                data,
                "image/jpeg",
                200,
                extra_headers=[
                    ("Cache-Control", "public, max-age=86400"),
                    ("X-Img-Slices", slices_hdr),
                ],
            )
            return
        except OSError:
            pass

    try:
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS = 40_000_000

        raw = _fetch_bytes_for_psv(url, cookie_hdr=ctx.handler.headers.get("Cookie", ""))
        img = Image.open(io.BytesIO(raw))
        img = ImageOps.exif_transpose(img)
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            bg = Image.new("RGB", img.size, (11, 13, 19))
            rgba = img.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[-1])
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")

        w, h = img.size
        total_slices = 1
        if slice_idx != "":
            # Scale width first for tall webtoon strip slicing
            if w > max_w:
                new_h = max(1, int(round(h * (max_w / float(w)))))
                img = img.resize((max_w, new_h), Image.Resampling.LANCZOS)
                w, h = img.size
            total_slices = max(1, (h + slice_h - 1) // slice_h)
            si = max(0, min(total_slices - 1, int(slice_idx)))
            top = si * slice_h
            bottom = min(h, top + slice_h)
            img = img.crop((0, top, w, bottom))
        else:
            scale = min(1.0, max_w / float(w), max_h / float(h))
            if scale < 1.0:
                nw = max(1, int(round(w * scale)))
                nh = max(1, int(round(h * scale)))
                img = img.resize((nw, nh), Image.Resampling.LANCZOS)
            elif h > slice_h and (h / max(1.0, float(w))) > 2.2:
                # Report suggested slice count for tall webtoons
                scaled_h = h * min(1.0, max_w / float(w))
                total_slices = max(1, int((scaled_h + slice_h - 1) // slice_h))

        buf = io.BytesIO()
        # Baseline (non-progressive) JPEG for fast libvita2d / libjpeg-turbo decoding on Vita
        img.save(buf, format="JPEG", quality=q, optimize=True, progressive=False)
        out = buf.getvalue()

        tmp = cpath + f".{os.getpid()}.tmp"
        with open(tmp, "wb") as f:
            f.write(out)
        os.replace(tmp, cpath)
        with open(meta_path, "w", encoding="utf-8") as mf:
            mf.write(str(total_slices))
        _prune_img_cache()

        ctx.send_bytes(
            out,
            "image/jpeg",
            200,
            extra_headers=[
                ("Cache-Control", "public, max-age=86400"),
                ("X-Img-Slices", str(total_slices)),
            ],
        )
    except Exception as e:
        ctx.send_json({"error": f"图片转码失败: {e}"}, 502)


# ---- 3. Clean Plain-Text Book Chapters & Fast TOC for PSV ----
@router.get("/api/psv/book/toc")
def psv_book_toc(ctx: RequestContext):
    bid = ctx.q("id", "")
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        entry = ebook_service._find_book_entry(bid)
        if not entry:
            ctx.send_json({"ok": False, "error": "未找到该电子书文件"}, 404)
            return
        parsed = ebook_service._get_parsed_book(entry["abs_path"], bid)
        if parsed.get("format") == "pdf":
            ctx.send_json({"ok": False, "error": "PDF 暂不支持 PSV 文本阅读"}, 400)
            return
        chapters = parsed.get("chapters") or []
        toc = [{"i": c["index"], "t": c["title"]} for c in chapters]
        ctx.send_json({
            "ok": True,
            "id": bid,
            "total": len(chapters),
            "toc": toc,
        })
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/psv/book/chapter")
def psv_book_chapter(ctx: RequestContext):
    bid = ctx.q("id", "")
    try:
        idx = max(0, int(ctx.q("index", "0") or 0))
    except ValueError:
        idx = 0
    skip_empty = str(ctx.q("skip_empty", "0") or "0").strip() in ("1", "true", "yes")
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        entry = ebook_service._find_book_entry(bid)
        if not entry:
            ctx.send_json({"ok": False, "error": "未找到该电子书文件"}, 404)
            return
        parsed = ebook_service._get_parsed_book(entry["abs_path"], bid)
        if parsed.get("format") == "pdf":
            ctx.send_json({"ok": False, "error": "PDF 暂不支持 PSV 文本阅读"}, 400)
            return
        total = max(1, len(parsed.get("chapters") or []))
        cur_idx = min(idx, total - 1)
        ch = ebook_service._read_single_chapter_obj(entry["abs_path"], parsed, cur_idx)
        _, paragraphs = _html_to_paragraphs(ch.get("html", ""))
        if skip_empty:
            limit = min(total, cur_idx + 8)
            while cur_idx < limit:
                title_norm = str(ch.get("title") or "").strip().lower()
                is_front_matter = (
                    cur_idx < 5
                    and title_norm in _PSV_SKIP_TITLES
                    and cur_idx + 1 < total
                )
                if (len(paragraphs) == 0 or is_front_matter) and cur_idx + 1 < total:
                    cur_idx += 1
                    ch = ebook_service._read_single_chapter_obj(entry["abs_path"], parsed, cur_idx)
                    _, paragraphs = _html_to_paragraphs(ch.get("html", ""))
                    continue
                break
        ctx.send_json({
            "ok": True,
            "id": bid,
            "index": ch.get("index", cur_idx),
            "total": ch.get("total", total),
            "title": ch.get("title", ""),
            "paragraphs": paragraphs,
        })
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


# ---- 4. Full PSV Save Snapshot Backup & Restore ----
@router.get("/api/psv/backups/list")
def psv_backups_list(ctx: RequestContext):
    os.makedirs(PSV_BACKUP_DIR, exist_ok=True)
    items = []
    try:
        for ent in os.scandir(PSV_BACKUP_DIR):
            if ent.is_file() and ent.name.lower().endswith(".zip") and not ent.name.startswith("."):
                try:
                    st = ent.stat()
                    items.append({
                        "name": ent.name,
                        "size": st.st_size,
                        "mtime": int(st.st_mtime),
                    })
                except OSError:
                    pass
    except OSError:
        pass
    items.sort(key=lambda x: x["mtime"], reverse=True)
    ctx.send_json({"ok": True, "backups": items})


@router.post("/api/psv/backups/upload")
def psv_backups_upload(ctx: RequestContext):
    h = ctx.handler
    safe_name = _sanitize_zip_name(ctx.q("name", ""))
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > _PSV_BACKUP_MAX_BYTES:
        h.close_connection = True
        ctx.send_json({"ok": False, "error": "备份文件大小异常（最大 128MB）"}, 400)
        return
    os.makedirs(PSV_BACKUP_DIR, exist_ok=True)
    dst = os.path.join(PSV_BACKUP_DIR, safe_name)
    try:
        with staged_upload(h.rfile, length, PSV_BACKUP_DIR) as tmp:
            os.replace(tmp, dst)
        ctx.send_json({"ok": True, "name": safe_name, "size": length})
    except (EOFError, OSError) as e:
        ctx.send_json({"ok": False, "error": str(e)}, 500)


@router.get("/api/psv/backups/download")
def psv_backups_download(ctx: RequestContext):
    name = os.path.basename((ctx.q("name", "") or "").strip())
    if not name or not name.lower().endswith(".zip") or ".." in name:
        ctx.handler.send_error(400, "Invalid backup name")
        return
    full = os.path.join(PSV_BACKUP_DIR, name)
    if not os.path.isfile(full):
        ctx.handler.send_error(404, "Backup not found")
        return
    ctx.handler._serve_raw_file(f"/Backups/PSV/{name}", True, "")


# ---- 5. PSV Segmented Faststart MP4 Transcoder (/api/psv/vid/*, aliased on /api/psv/hls/*) ----
def _count_ready_segments(job_dir: str, finished: bool, rc_ok: bool = True) -> int:
    """Only report segment i ready once segment i+1 exists OR ffmpeg exited cleanly (returncode == 0)."""
    i = 0
    while True:
        p_i = os.path.join(job_dir, f"seg_{i:04d}.mp4")
        if not os.path.isfile(p_i):
            break
        try:
            sz = os.path.getsize(p_i)
        except OSError:
            break
        if sz <= 1024:
            break
        has_next = os.path.isfile(os.path.join(job_dir, f"seg_{i + 1:04d}.mp4"))
        if not has_next and not (finished and rc_ok):
            break
        i += 1
    return i


def _read_err_tail(err_path: str, max_chars: int = 220) -> str:
    try:
        with open(err_path, "r", encoding="utf-8", errors="ignore") as f:
            txt = f.read().strip()
        if not txt:
            return ""
        return txt[-max_chars:].replace("\n", " | ")
    except OSError:
        return ""


@router.post("/api/psv/vid/start")
@router.post("/api/psv/hls/start")
def psv_vid_start(ctx: RequestContext):
    global _hls_job, _hls_last_client_id, _hls_last_seq
    body = ctx.read_json()
    raw_url = str(body.get("url") or "").strip()
    title = str(body.get("title") or "").strip()[:120]
    client_id = str(body.get("client_id") or "").strip()[:64]
    try:
        seq = max(0, int(body.get("seq") or 0))
    except (TypeError, ValueError):
        seq = 0
    try:
        seek = max(0.0, float(body.get("seek") or 0.0))
    except (TypeError, ValueError):
        seek = 0.0
    portrait = bool(body.get("portrait"))

    if not raw_url:
        ctx.send_json({"ok": False, "error": "缺少视频地址"}, 400)
        return

    is_internal_api = False
    if "\r" in raw_url or "\n" in raw_url:
        ctx.send_json({"ok": False, "error": "非法视频地址"}, 400)
        return
    if raw_url.startswith("/api/"):
        if ".." in raw_url:
            ctx.send_json({"ok": False, "error": "非法路径"}, 403)
            return
        inp = f"http://127.0.0.1:{PORT}{raw_url}"
        is_http = True
        is_internal_api = True
    elif raw_url.startswith("/"):
        try:
            inp = safe_nas_path(raw_url)
        except ValueError:
            ctx.send_json({"ok": False, "error": "非法路径"}, 403)
            return
        if not os.path.isfile(inp):
            ctx.send_json({"ok": False, "error": "文件不存在"}, 404)
            return
        is_http = False
    elif raw_url.startswith("http://") or raw_url.startswith("https://"):
        inp = raw_url
        is_http = True
    else:
        ctx.send_json({"ok": False, "error": "不支持的视频地址"}, 400)
        return

    ffmpeg = _resolve_ffmpeg()
    if not os.path.isfile(ffmpeg):
        ctx.send_json({"ok": False, "error": "手机 NAS 未安装 ffmpeg"}, 500)
        return

    _ensure_hls_watchdog()
    sid = secrets.token_hex(16)
    os.makedirs(PSV_HLS_ROOT_DIR, exist_ok=True)
    job_dir = os.path.join(PSV_HLS_ROOT_DIR, sid)
    os.makedirs(job_dir, exist_ok=True)
    seg_pattern = os.path.join(job_dir, "seg_%04d.mp4")
    err_path = os.path.join(job_dir, "ffmpeg.err")

    cmd = [ffmpeg, "-y", "-nostdin", "-loglevel", "error"]
    if is_http:
        if is_internal_api:
            sc = _extract_session_cookie(ctx.handler.headers.get("Cookie", ""))
            if sc:
                cmd += ["-headers", f"Cookie: {sc}\r\n"]
        else:
            parsed = urlparse(inp)
            ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"
            cmd += ["-user_agent", ua, "-headers", f"Referer: {parsed.scheme}://{parsed.netloc}/\r\n"]
        cmd += ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "3"]
    if seek > 0:
        cmd += ["-ss", f"{seek:.2f}"]
    vf = (
        "transpose=2,scale=960:544:force_original_aspect_ratio=decrease,pad=960:544:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p"
        if portrait
        else "scale=960:544:force_original_aspect_ratio=decrease,pad=960:544:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p"
    )
    cmd += [
        "-i", inp,
        "-map", "0:v:0", "-map", "0:a:0?", "-sn",
        "-vf", vf,
        "-c:v", "libx264", "-profile:v", "baseline", "-level", "3.1",
        "-preset", "ultrafast", "-crf", "24",
        "-maxrate", "1400k", "-bufsize", "2800k",
        "-r", "30", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
        "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "128k",
        "-f", "segment", "-segment_times", _build_segment_cut_times(7200),
        "-segment_format", "mp4",
        "-segment_format_options", "movflags=+faststart",
        "-reset_timestamps", "1",
        seg_pattern,
    ]

    err_fh = None
    with _hls_lock:
        if client_id and seq > 0 and client_id == _hls_last_client_id and seq < _hls_last_seq:
            shutil.rmtree(job_dir, ignore_errors=True)
            ctx.send_json({"ok": False, "error": "过期请求已忽略"}, 409)
            return
        _kill_hls_job_locked()
        try:
            err_fh = open(err_path, "wb")
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=err_fh,
                stdin=subprocess.DEVNULL,
            )
        except Exception as e:
            shutil.rmtree(job_dir, ignore_errors=True)
            ctx.send_json({"ok": False, "error": f"启动 ffmpeg 失败: {e}"}, 500)
            return
        finally:
            if err_fh is not None:
                try:
                    err_fh.close()
                except OSError:
                    pass
        if client_id and seq > 0:
            _hls_last_client_id = client_id
            _hls_last_seq = seq
        _hls_job = {
            "sid": sid,
            "dir": job_dir,
            "proc": proc,
            "err_path": err_path,
            "last_access": time.monotonic(),
            "url": raw_url,
            "title": title,
            "started_at": int(time.time()),
            "client_id": client_id,
            "seq": seq,
        }

    # Wait up to 20s for seg_0000.mp4 to have its finalized moov atom (seg_0001 opened or ffmpeg finished cleanly)
    deadline = time.monotonic() + 20.0
    ready_cnt = 0
    done = False
    while time.monotonic() < deadline:
        with _hls_lock:
            if not _hls_job or _hls_job["sid"] != sid:
                ctx.send_json({"ok": False, "error": "转码任务已被取消"}, 409)
                return
            rc = proc.poll()
            done = rc is not None
            ready_cnt = _count_ready_segments(job_dir, done, rc == 0)
            _hls_job["last_access"] = time.monotonic()
        if ready_cnt >= 1 or done:
            break
        time.sleep(0.25)

    if ready_cnt < 1:
        tail = _read_err_tail(err_path)
        with _hls_lock:
            if _hls_job and _hls_job["sid"] == sid:
                _kill_hls_job_locked()
        msg = "转码超时或视频源不可用"
        if tail:
            msg = f"{msg}: {tail}"
        ctx.send_json({"ok": False, "error": msg}, 502)
        return

    ctx.send_json({
        "ok": True,
        "sid": sid,
        "title": title,
        "seek": seek,
        "portrait": portrait,
        "seg_duration": _PSV_VID_SEG_SECONDS,
        "seg_ramp": list(_VID_RAMP_DURS),
        "seg_steady": _VID_STEADY_DUR,
        "ready_count": ready_cnt,
        "done": done,
    })


@router.get("/api/psv/vid/status")
def psv_vid_status(ctx: RequestContext):
    sid = str(ctx.q("sid", "") or "").strip()
    if not re.fullmatch(r"[0-9a-f]{32}", sid):
        ctx.send_json({"ok": False, "error": "非法 sid"}, 400)
        return
    with _hls_lock:
        if not _hls_job or _hls_job["sid"] != sid:
            ctx.send_json({"ok": False, "error": "会话已过期"}, 404)
            return
        _hls_job["last_access"] = time.monotonic()
        job_dir = _hls_job["dir"]
        rc = _hls_job["proc"].poll()
        finished = rc is not None
        ready_cnt = _count_ready_segments(job_dir, finished, rc == 0)
    ctx.send_json({
        "ok": True,
        "sid": sid,
        "ready_count": ready_cnt,
        "done": finished,
    })


@router.get_prefix("/api/psv/vid/seg/")
def psv_vid_seg_serve(ctx: RequestContext):
    rel = ctx.path[len("/api/psv/vid/seg/"):].strip("/")
    parts = rel.split("/")
    if len(parts) != 2:
        ctx.handler.send_error(404)
        return
    sid, fname = parts
    if not re.fullmatch(r"[0-9a-f]{32}", sid):
        ctx.handler.send_error(400)
        return
    m = re.fullmatch(r"seg_(\d{4})\.mp4", fname)
    if not m:
        ctx.handler.send_error(400)
        return
    seg_idx = int(m.group(1))

    with _hls_lock:
        if not _hls_job or _hls_job["sid"] != sid:
            ctx.handler.send_error(404)
            return
        _hls_job["last_access"] = time.monotonic()
        job_dir = _hls_job["dir"]
        rc = _hls_job["proc"].poll()
        finished = rc is not None
        ready_cnt = _count_ready_segments(job_dir, finished, rc == 0)
    if seg_idx >= ready_cnt:
        ctx.handler.send_error(404)
        return

    fp = os.path.join(job_dir, fname)
    try:
        with open(fp, "rb") as f:
            data = f.read()
        ctx.send_bytes(data, "video/mp4", 200, extra_headers=[("Cache-Control", "private, max-age=120")])
    except FileNotFoundError:
        ctx.handler.send_error(404)
    except OSError:
        ctx.handler.send_error(500)


@router.post("/api/psv/vid/stop")
@router.post("/api/psv/hls/stop")
def psv_vid_stop(ctx: RequestContext):
    with _hls_lock:
        _kill_hls_job_locked()
    ctx.send_json({"ok": True})


# ---- 6. PSV Audio Compatibility Helper (/api/psv/audio) ----
@router.get("/api/psv/audio")
def psv_audio(ctx: RequestContext):
    h = ctx.handler
    kind = (ctx.q("type", "local") or "local").strip().lower()
    if kind == "ncm":
        sid = (ctx.q("id", "") or "").strip()
        lvl = (ctx.q("level", "exhigh") or "exhigh").strip()
        if not sid:
            ctx.send_json({"error": "缺少 id"}, 400)
            return
        try:
            info = domain.ncm_client().get_song_url_info(DATA_DIR, sid, level=lvl)
            url = info["url"]
            ext = "." + str(info.get("type") or "mp3").lower().lstrip(".")
        except Exception as e:
            ctx.send_json({"error": str(e)}, 502)
            return
        if ext in (".mp3", ".flac"):
            headers_sent = False
            try:
                req_hdrs = {"User-Agent": "Mozilla/5.0 NovaVita/1.0"}
                rng = h.headers.get("Range")
                if rng:
                    req_hdrs["Range"] = rng
                req = urllib.request.Request(url, headers=req_hdrs)
                with urllib.request.urlopen(req, timeout=25) as upstream:
                    h.send_response(upstream.status)
                    h.send_header("Content-Type", "audio/flac" if ext == ".flac" else "audio/mpeg")
                    for hn in ("Content-Length", "Content-Range", "Accept-Ranges"):
                        hv = upstream.headers.get(hn)
                        if hv:
                            h.send_header(hn, hv)
                    h.send_header("Connection", "close")
                    h.close_connection = True
                    h.end_headers()
                    headers_sent = True
                    while True:
                        chunk = upstream.read(65536)
                        if not chunk:
                            break
                        h.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError, OSError):
                h.close_connection = True
            except Exception as e:
                if not headers_sent:
                    ctx.send_json({"error": str(e)}, 502)
            return
        src_input = url
    else:
        rel = ctx.q("path", "")
        if not rel:
            ctx.send_json({"error": "缺少 path"}, 400)
            return
        try:
            full = safe_nas_path(rel)
        except ValueError:
            ctx.send_json({"error": "非法路径"}, 403)
            return
        if not os.path.isfile(full):
            h.send_error(404)
            return
        ext = os.path.splitext(full)[1].lower()
        if ext == ".mp3":
            h._serve_raw_file(rel, False, "")
            return
        if ext == ".flac":
            # PS Vita sceAudioOutOpenPort supports 8k-48kHz, <=2ch; transparently transcode Hi-Res FLAC
            is_vita_safe = True
            try:
                with open(full, "rb") as af:
                    hdr = af.read(42)
                if len(hdr) >= 26 and hdr[:4] == b"fLaC" and (hdr[4] & 0x7F) == 0:
                    sr = (hdr[18] << 12) | (hdr[19] << 4) | (hdr[20] >> 4)
                    ch = ((hdr[20] >> 1) & 0x07) + 1
                    if sr > 48000 or ch > 2:
                        is_vita_safe = False
            except OSError:
                is_vita_safe = True
            if is_vita_safe:
                h._serve_raw_file(rel, False, "")
                return
        src_input = full

    # Transcode non-MP3/FLAC formats (.m4a/.ogg/.ape/.wav/etc.) on-the-fly to MP3 192k
    ffmpeg = _resolve_ffmpeg()
    if not os.path.isfile(ffmpeg):
        ctx.send_json({"error": "手机 NAS 未安装 ffmpeg"}, 500)
        return
    cmd = [
        ffmpeg, "-nostdin", "-loglevel", "quiet",
        "-i", src_input,
        "-vn", "-c:a", "libmp3lame", "-ar", "44100", "-ac", "2", "-b:a", "192k",
        "-f", "mp3", "pipe:1",
    ]
    proc = None
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        h.send_response(200)
        h.send_header("Content-Type", "audio/mpeg")
        h.send_header("Cache-Control", "no-store")
        h.send_header("Connection", "close")
        h.close_connection = True
        h.end_headers()
        while True:
            chunk = proc.stdout.read(32768)
            if not chunk:
                break
            h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    finally:
        if proc is not None:
            if proc.stdout is not None:
                try:
                    proc.stdout.close()
                except OSError:
                    pass
            if proc.poll() is None:
                try:
                    proc.kill()
                    proc.wait(timeout=2.0)
                except Exception:
                    pass


# ---- 7. Physical 2FA Approval Queue (/api/psv/auth/*) ----
@router.post("/api/psv/auth/request")
def psv_auth_request(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action") or "confirm").strip()[:64]
    title = str(body.get("title") or "敏感操作确认").strip()[:80]
    detail = str(body.get("detail") or "请在 PS Vita 上确认是否批准此操作").strip()[:200]
    now = time.time()
    rid = secrets.token_hex(6)
    item = {
        "id": rid,
        "action": action,
        "title": title,
        "detail": detail,
        "status": "pending",
        "created_at": int(now),
        "expires_at": int(now + _PSV_2FA_TTL_SECONDS),
    }
    with _auth_lock:
        _prune_auth_requests_locked()
        _auth_requests[rid] = item
    ctx.send_json({"ok": True, **item})


@router.get("/api/psv/auth/pending")
def psv_auth_pending(ctx: RequestContext):
    with _auth_lock:
        _prune_auth_requests_locked()
        pending = [dict(v) for v in _auth_requests.values() if v["status"] == "pending"]
    pending.sort(key=lambda x: x["created_at"], reverse=True)
    ctx.send_json({"ok": True, "requests": pending})


@router.post("/api/psv/auth/decide")
def psv_auth_decide(ctx: RequestContext):
    body = ctx.read_json()
    rid = str(body.get("id") or "").strip()
    decision = str(body.get("decision") or "").strip().lower()
    if decision not in ("approve", "deny"):
        ctx.send_json({"ok": False, "error": "decision 必须是 approve 或 deny"}, 400)
        return
    with _auth_lock:
        _prune_auth_requests_locked()
        item = _auth_requests.get(rid)
        if not item:
            ctx.send_json({"ok": False, "error": "请求不存在"}, 404)
            return
        if item["status"] != "pending":
            ctx.send_json({"ok": False, "error": f"请求状态已为 {item['status']}"}, 409)
            return
        item["status"] = "approved" if decision == "approve" else "denied"
        item["decided_at"] = int(time.time())
        res = dict(item)
    ctx.send_json({"ok": True, **res})


@router.get("/api/psv/auth/status")
def psv_auth_status(ctx: RequestContext):
    rid = str(ctx.q("id", "") or "").strip()
    with _auth_lock:
        _prune_auth_requests_locked()
        item = _auth_requests.get(rid)
        if not item:
            ctx.send_json({"id": rid, "status": "expired"})
            return
        ctx.send_json({"id": rid, "status": item["status"], "action": item["action"]})
