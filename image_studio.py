#!/usr/bin/env python3
"""
NovaNAS Image Studio Engine (image_studio.py)
Hybrid Pillow 13 + FFmpeg backend for:
- Batch upload (binary stream / NAS import) with auto-cleanup temp workspace
- Basic edit (crop, rotate, flip, resize, lighting/filters, rounded corners/padding, privacy mosaic)
- Smart batch compression (quality slider, binary-search target KB, max side, EXIF strip)
- Batch format conversion (JPEG, PNG, WebP, AVIF, BMP, TIFF, multi-size ICO, single/multi PDF)
- GIF studio (multi-image GIF with Pillow or FFmpeg palette, video-to-GIF, GIF frame split, GIF optimize)
- Toolbox (text/tiled/logo watermark with CJK font, vertical/horizontal/grid stitch, 9-grid split, EXIF inspect & strip, dominant palette & Base64)
- One-click ZIP bundle & save directly to NAS folder
"""

import base64
import io
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
import media_jobs
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from PIL import (
    ExifTags,
    Image,
    ImageColor,
    ImageDraw,
    ImageEnhance,
    ImageFilter,
    ImageFont,
    ImageOps,
    ImageSequence,
    features,
)

# Allow ultra-high-res AI / panorama images (up to 250MP) without false warnings
Image.MAX_IMAGE_PIXELS = 250_000_000

_LOCK = threading.Lock()
_TTL_SECONDS = 6 * 3600
_MAX_WORKSPACE_BYTES = 2048 * 1024 * 1024  # 2 GB so large 18MB+ batches never evict themselves
_PROTECT_RECENT_SECONDS = 1800  # Never evict items uploaded within the last 30 minutes

IMAGE_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp",
    ".tif", ".tiff", ".ico", ".jfif",
}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".ts"}

FORMAT_META = {
    "jpeg": {"ext": ".jpg", "pil": "JPEG", "mime": "image/jpeg", "alpha": False},
    "jpg":  {"ext": ".jpg", "pil": "JPEG", "mime": "image/jpeg", "alpha": False},
    "png":  {"ext": ".png", "pil": "PNG",  "mime": "image/png",  "alpha": True},
    "webp": {"ext": ".webp", "pil": "WEBP", "mime": "image/webp", "alpha": True},
    "avif": {"ext": ".avif", "pil": "AVIF", "mime": "image/avif", "alpha": True},
    "gif":  {"ext": ".gif", "pil": "GIF",  "mime": "image/gif",  "alpha": True},
    "bmp":  {"ext": ".bmp", "pil": "BMP",  "mime": "image/bmp",  "alpha": False},
    "tiff": {"ext": ".tiff", "pil": "TIFF", "mime": "image/tiff", "alpha": True},
    "ico":  {"ext": ".ico", "pil": "ICO",  "mime": "image/x-icon", "alpha": True},
    "pdf":  {"ext": ".pdf", "pil": "PDF",  "mime": "application/pdf", "alpha": False},
}


def _studio_dir(base_dir: str) -> str:
    d = os.path.join(base_dir, "imgstudio_tmp")
    os.makedirs(d, exist_ok=True)
    return d


def _index_path(base_dir: str) -> str:
    return os.path.join(_studio_dir(base_dir), "index.json")


def _load_index(base_dir: str) -> dict:
    p = _index_path(base_dir)
    if not os.path.isfile(p):
        return {}
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_index(base_dir: str, idx: dict) -> None:
    p = _index_path(base_dir)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False)
    os.replace(tmp, p)


def _safe_filename(name: str, fallback: str = "image.png") -> str:
    base = os.path.basename(str(name or "").strip().replace("\\", "/"))
    base = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", base).strip(" .")
    if not base:
        return fallback
    if len(base) > 120:
        stem, ext = os.path.splitext(base)
        base = stem[:100] + ext[:16]
    return base


def _replace_ext(name: str, new_ext: str, suffix: str = "") -> str:
    stem, _ = os.path.splitext(_safe_filename(name))
    if not new_ext.startswith("."):
        new_ext = "." + new_ext
    return f"{stem}{suffix}{new_ext}"


def _parse_rgb(color_str: str, default=(255, 255, 255)) -> tuple[int, int, int]:
    try:
        rgb = ImageColor.getrgb(str(color_str or "").strip() or "#ffffff")
        return (int(rgb[0]), int(rgb[1]), int(rgb[2]))
    except Exception:
        return default


def _parse_rgba(color_str: str, alpha: int = 255, default=(255, 255, 255, 255)) -> tuple[int, int, int, int]:
    try:
        c = ImageColor.getrgb(str(color_str or "").strip() or "#ffffff")
        if len(c) == 4:
            return (int(c[0]), int(c[1]), int(c[2]), int(c[3]))
        return (int(c[0]), int(c[1]), int(c[2]), max(0, min(255, int(alpha))))
    except Exception:
        return default


def _find_ffmpeg() -> str:
    return shutil.which("ffmpeg") or ("/data/data/com.termux/files/usr/bin/ffmpeg" if os.path.isfile("/data/data/com.termux/files/usr/bin/ffmpeg") else "")


def _find_ffprobe() -> str:
    return shutil.which("ffprobe") or ("/data/data/com.termux/files/usr/bin/ffprobe" if os.path.isfile("/data/data/com.termux/files/usr/bin/ffprobe") else "")


def _find_cjk_font() -> str:
    candidates = [
        "/system/fonts/DroidSansChinese.ttf",
        "/system/fonts/NotoSansCJK-Regular.ttc",
        "/system/fonts/NotoSerifCJK-Regular.ttc",
        "/system/fonts/HarmonyOS_Sans_SC_Regular.ttf",
        "/system/fonts/Roboto-Regular.ttf",
        "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/wqy-zenhei/wqy-zenhei.ttc",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    return ""


def _load_font(size: int):
    size = max(10, min(320, int(size)))
    fp = _find_cjk_font()
    if fp:
        try:
            return ImageFont.truetype(fp, size=size)
        except Exception:
            pass
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def get_capabilities() -> dict:
    return {
        "pillow": getattr(Image, "__version__", ""),
        "webp": bool(features.check("webp")),
        "avif": bool(features.check("avif")),
        "ffmpeg": bool(_find_ffmpeg()),
        "cjk_font": bool(_find_cjk_font()),
        "formats": ["jpeg", "png", "webp"] + (["avif"] if features.check("avif") else []) + ["gif", "bmp", "tiff", "ico", "pdf"],
    }


def _cleanup_locked(base_dir: str, idx: dict) -> None:
    now = time.time()
    sdir = _studio_dir(base_dir)
    stale = [k for k, v in idx.items() if now - float(v.get("ts", 0)) > _TTL_SECONDS]
    for k in stale:
        rec = idx.pop(k, None)
        if rec:
            for fn in (rec.get("file"), rec.get("thumb")):
                if fn:
                    try:
                        os.remove(os.path.join(sdir, fn))
                    except OSError:
                        pass
    # Also enforce workspace total size budget (never evict items from active batches < 30 min old)
    total = sum(int(v.get("size", 0)) for v in idx.values())
    if total > _MAX_WORKSPACE_BYTES:
        ordered = sorted(idx.items(), key=lambda kv: float(kv[1].get("ts", 0)))
        for k, rec in ordered:
            if total <= _MAX_WORKSPACE_BYTES * 0.75:
                break
            if now - float(rec.get("ts", 0)) < _PROTECT_RECENT_SECONDS:
                continue
            idx.pop(k, None)
            total -= int(rec.get("size", 0))
            for fn in (rec.get("file"), rec.get("thumb")):
                if fn:
                    try:
                        os.remove(os.path.join(sdir, fn))
                    except OSError:
                        pass


def _probe_video(path: str) -> dict:
    info = {"width": 0, "height": 0, "duration": 0.0, "fps": 0.0}
    ffprobe = _find_ffprobe()
    if not ffprobe:
        return info
    try:
        r = subprocess.run(
            [
                ffprobe, "-v", "error",
                "-select_streams", "v:0",
                "-show_entries", "stream=width,height,r_frame_rate:format=duration",
                "-of", "json", path,
            ],
            capture_output=True, text=True, timeout=10,
        )
        if r.returncode == 0:
            data = json.loads(r.stdout or "{}")
            st = (data.get("streams") or [{}])[0]
            fmt = data.get("format") or {}
            info["width"] = int(st.get("width") or 0)
            info["height"] = int(st.get("height") or 0)
            info["duration"] = round(float(fmt.get("duration") or 0.0), 2)
            rfr = str(st.get("r_frame_rate") or "")
            if "/" in rfr:
                a, b = rfr.split("/", 1)
                if float(b) > 0:
                    info["fps"] = round(float(a) / float(b), 2)
    except Exception:
        pass
    return info


def _make_thumb_image(src_path: str, thumb_path: str, is_video: bool = False) -> bool:
    if is_video:
        ffmpeg = _find_ffmpeg()
        if not ffmpeg:
            return False
        try:
            r = subprocess.run(
                [
                    ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                    "-i", src_path, "-vframes", "1",
                    "-vf", "scale='min(360,iw)':-2",
                    thumb_path,
                ],
                capture_output=True, timeout=15,
            )
            return r.returncode == 0 and os.path.isfile(thumb_path)
        except Exception:
            return False
    try:
        with Image.open(src_path) as im:
            if getattr(im, "is_animated", False):
                im.seek(0)
            if (im.format or "").upper() == "JPEG":
                try:
                    im.draft("RGB", (720, 720))
                except Exception:
                    pass
            resamp = Image.Resampling.BILINEAR if (im.width * im.height > 12_000_000) else Image.Resampling.LANCZOS
            im.thumbnail((360, 360), resamp)
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
            im.save(thumb_path, format="WEBP", quality=78, method=1)
        return os.path.isfile(thumb_path)
    except Exception:
        return False


def _register_file(
    base_dir: str,
    src_path: str,
    orig_name: str,
    role: str = "input",
    extra: dict | None = None,
) -> dict:
    sdir = _studio_dir(base_dir)
    safe_name = _safe_filename(orig_name)
    ext = os.path.splitext(safe_name)[1].lower()
    is_video = ext in VIDEO_EXTS
    item_id = secrets.token_hex(8)
    size = os.path.getsize(src_path)
    width = height = 0
    fmt = ext.lstrip(".").upper() or "FILE"
    mode = ""
    frames = 1
    has_exif = False
    duration = 0.0
    mime = FORMAT_META.get(ext.lstrip("."), {}).get("mime", "application/octet-stream")
    if ext == ".zip":
        mime = "application/zip"
    elif is_video:
        mime = "video/mp4" if ext == ".mp4" else "video/webm" if ext == ".webm" else "video/quicktime"

    if is_video:
        vinfo = _probe_video(src_path)
        width = vinfo["width"]
        height = vinfo["height"]
        duration = vinfo["duration"]
        fmt = ext.lstrip(".").upper() or "VIDEO"
    elif ext not in (".zip", ".pdf"):
        try:
            with Image.open(src_path) as im:
                fmt = (im.format or ext.lstrip(".") or "IMG").upper()
                frames = int(getattr(im, "n_frames", 1) or 1)
                orient = 1
                try:
                    exif = im.getexif()
                    has_exif = bool(exif and len(exif) > 0)
                    orient = int(exif.get(274, 1) or 1) if exif else 1
                except Exception:
                    has_exif = False
                w0, h0 = im.size
                width, height = (h0, w0) if orient in (5, 6, 7, 8) else (w0, h0)
                mode = im.mode
                if fmt.lower() in FORMAT_META:
                    mime = FORMAT_META[fmt.lower()]["mime"]
                    if not ext:
                        ext = FORMAT_META[fmt.lower()]["ext"]
                        safe_name = _replace_ext(safe_name, ext)
        except Exception as e:
            raise ValueError(f"无法解析图片文件 ({safe_name}): {e}")

    stored_name = f"{item_id}{ext or '.bin'}"
    dst_path = os.path.join(sdir, stored_name)
    if os.path.abspath(src_path) != os.path.abspath(dst_path):
        shutil.move(src_path, dst_path)

    thumb_name = ""
    if ext not in (".zip", ".pdf"):
        tname = f"{item_id}_t.webp"
        if _make_thumb_image(dst_path, os.path.join(sdir, tname), is_video=is_video):
            thumb_name = tname

    rec = {
        "id": item_id,
        "name": safe_name,
        "file": stored_name,
        "thumb": thumb_name,
        "size": size,
        "width": width,
        "height": height,
        "format": fmt,
        "mode": mode,
        "frames": frames,
        "is_video": is_video,
        "duration": duration,
        "has_exif": has_exif,
        "mime": mime,
        "role": role,
        "ts": time.time(),
    }
    if extra:
        rec.update(extra)

    with _LOCK:
        idx = _load_index(base_dir)
        _cleanup_locked(base_dir, idx)
        idx[item_id] = rec
        _save_index(base_dir, idx)

    return _public_rec(rec)


def _public_rec(rec: dict) -> dict:
    iid = rec["id"]
    out = {
        "id": iid,
        "name": rec["name"],
        "size": rec["size"],
        "width": rec.get("width", 0),
        "height": rec.get("height", 0),
        "format": rec.get("format", ""),
        "mode": rec.get("mode", ""),
        "frames": rec.get("frames", 1),
        "is_video": bool(rec.get("is_video", False)),
        "duration": rec.get("duration", 0.0),
        "has_exif": bool(rec.get("has_exif", False)),
        "mime": rec.get("mime", "application/octet-stream"),
        "role": rec.get("role", "input"),
        "preview_url": f"/api/imgstudio/file?id={iid}&thumb=1" if rec.get("thumb") else f"/api/imgstudio/file?id={iid}",
        "raw_url": f"/api/imgstudio/file?id={iid}",
        "download_url": f"/api/imgstudio/file?id={iid}&download=1",
    }
    for k in ("orig_size", "saved_pct", "orig_id", "note"):
        if k in rec:
            out[k] = rec[k]
    return out


def save_uploaded_bytes(base_dir: str, data: bytes, orig_name: str) -> dict:
    if not data:
        raise ValueError("上传内容为空")
    sdir = _studio_dir(base_dir)
    tmp_path = os.path.join(sdir, f"_up_{secrets.token_hex(6)}.tmp")
    with open(tmp_path, "wb") as f:
        f.write(data)
    try:
        return _register_file(base_dir, tmp_path, orig_name or "upload.png", role="input")
    except Exception:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise


def import_from_nas(base_dir: str, full_path: str) -> dict:
    if not os.path.isfile(full_path):
        raise ValueError("NAS 文件不存在")
    ext = os.path.splitext(full_path)[1].lower()
    if ext not in IMAGE_EXTS and ext not in VIDEO_EXTS:
        raise ValueError(f"不支持的文件类型: {ext or '(无扩展名)'}")
    if os.path.getsize(full_path) > 120 * 1024 * 1024:
        raise ValueError("单文件不能超过 120MB")
    sdir = _studio_dir(base_dir)
    tmp_path = os.path.join(sdir, f"_imp_{secrets.token_hex(6)}{ext}")
    shutil.copy2(full_path, tmp_path)
    try:
        return _register_file(base_dir, tmp_path, os.path.basename(full_path), role="input")
    except Exception:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise


def get_item_record(base_dir: str, item_id: str) -> tuple[dict, str]:
    iid = re.sub(r"[^a-f0-9]", "", str(item_id or "").lower())
    if not iid:
        raise ValueError("无效文件 ID")
    with _LOCK:
        idx = _load_index(base_dir)
        rec = idx.get(iid)
    if not rec:
        raise FileNotFoundError("文件已过期或不存在，请重新上传")
    path = os.path.join(_studio_dir(base_dir), rec["file"])
    if not os.path.isfile(path):
        raise FileNotFoundError("临时文件已不存在")
    return rec, path


def resolve_file_for_serving(base_dir: str, item_id: str, thumb: bool = False) -> tuple[str, str, str]:
    rec, full = get_item_record(base_dir, item_id)
    if thumb and rec.get("thumb"):
        tpath = os.path.join(_studio_dir(base_dir), rec["thumb"])
        if os.path.isfile(tpath):
            return tpath, "image/webp", rec["name"]
    return full, rec.get("mime") or "application/octet-stream", rec["name"]


def delete_items(base_dir: str, ids: list[str] | None = None) -> dict:
    sdir = _studio_dir(base_dir)
    removed = 0
    with _LOCK:
        idx = _load_index(base_dir)
        targets = list(idx.keys()) if not ids else [str(x) for x in ids if str(x) in idx]
        for k in targets:
            rec = idx.pop(k, None)
            if rec:
                removed += 1
                for fn in (rec.get("file"), rec.get("thumb")):
                    if fn:
                        try:
                            os.remove(os.path.join(sdir, fn))
                        except OSError:
                            pass
        _save_index(base_dir, idx)
    return {"ok": True, "removed": removed}


# ─── Core Image Save & Transform Helpers ────────────────────────

def _open_image_clean(path: str) -> tuple[Image.Image, bytes | None]:
    im = Image.open(path)
    exif_bytes = None
    try:
        exif_bytes = im.info.get("exif")
    except Exception:
        exif_bytes = None
    if getattr(im, "is_animated", False):
        im.seek(0)
    im = ImageOps.exif_transpose(im)
    im.load()
    return im, exif_bytes


def _flatten_alpha(im: Image.Image, bg_color: str = "#ffffff") -> Image.Image:
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, _parse_rgb(bg_color))
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    if im.mode != "RGB":
        return im.convert("RGB")
    return im


def _encode_image_bytes(
    im: Image.Image,
    fmt: str,
    quality: int = 85,
    bg_color: str = "#ffffff",
    exif_bytes: bytes | None = None,
    strip_exif: bool = True,
    ico_sizes: list[int] | None = None,
    fast: bool = False,
) -> bytes:
    fmt = fmt.lower().strip()
    if fmt == "jpg":
        fmt = "jpeg"
    if fmt not in FORMAT_META:
        fmt = "jpeg"
    if fmt == "avif" and not features.check("avif"):
        fmt = "webp"

    quality = max(5, min(100, int(quality)))
    buf = io.BytesIO()
    meta = FORMAT_META[fmt]
    pil_fmt = meta["pil"]

    work = im
    if not meta["alpha"]:
        work = _flatten_alpha(work, bg_color)
    else:
        if work.mode not in ("RGB", "RGBA", "P", "L", "LA"):
            work = work.convert("RGBA")

    save_kwargs: dict[str, Any] = {}
    if exif_bytes and not strip_exif and fmt in ("jpeg", "webp", "tiff", "png"):
        save_kwargs["exif"] = exif_bytes

    if fmt == "jpeg":
        save_kwargs.update({"quality": quality, "optimize": not fast, "progressive": not fast})
        if quality >= 90 and not fast:
            save_kwargs["subsampling"] = 0
        work.save(buf, format="JPEG", **save_kwargs)
    elif fmt == "webp":
        save_kwargs.update({"quality": quality, "method": 1 if fast else 3})
        if quality >= 100:
            save_kwargs["lossless"] = True
        work.save(buf, format="WEBP", **save_kwargs)
    elif fmt == "avif":
        save_kwargs.update({"quality": quality, "speed": 8 if fast else 6})
        work.save(buf, format="AVIF", **save_kwargs)
    elif fmt == "png":
        c_lvl = 3 if fast else 6
        if quality < 85:
            # Lossy palette quantization (TinyPNG-like savings, fast zlib level 6)
            colors = max(16, min(256, int(round(quality * 2.8))))
            q_im = work.convert("RGBA") if work.mode != "RGBA" else work
            dither = Image.Dither.NONE if fast else Image.Dither.FLOYDSTEINBERG
            q_im = q_im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=dither)
            q_im.save(buf, format="PNG", optimize=False, compress_level=c_lvl)
        else:
            work.save(buf, format="PNG", optimize=False, compress_level=c_lvl, **save_kwargs)
    elif fmt == "gif":
        q_im = work.convert("RGBA").quantize(colors=256, method=Image.Quantize.FASTOCTREE)
        q_im.save(buf, format="GIF", optimize=True)
    elif fmt == "ico":
        sizes = ico_sizes or [16, 32, 48, 64, 128, 256]
        sizes = sorted({max(16, min(256, int(s))) for s in sizes})
        sq = ImageOps.contain(work.convert("RGBA"), (max(sizes), max(sizes)), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (max(sizes), max(sizes)), (0, 0, 0, 0))
        canvas.paste(sq, ((canvas.width - sq.width) // 2, (canvas.height - sq.height) // 2), sq)
        canvas.save(buf, format="ICO", sizes=[(s, s) for s in sizes])
    elif fmt == "pdf":
        work.save(buf, format="PDF", resolution=150.0)
    else:
        work.save(buf, format=pil_fmt, **save_kwargs)

    return buf.getvalue()


def _save_output_bytes(
    base_dir: str,
    data: bytes,
    out_name: str,
    orig_id: str = "",
    orig_size: int = 0,
    note: str = "",
) -> dict:
    sdir = _studio_dir(base_dir)
    ext = os.path.splitext(out_name)[1].lower() or ".png"
    tmp_path = os.path.join(sdir, f"_out_{secrets.token_hex(6)}{ext}")
    with open(tmp_path, "wb") as f:
        f.write(data)
    extra: dict[str, Any] = {}
    if orig_id:
        extra["orig_id"] = orig_id
    if orig_size > 0:
        extra["orig_size"] = orig_size
        extra["saved_pct"] = round((1.0 - len(data) / orig_size) * 100.0, 1)
    if note:
        extra["note"] = note
    return _register_file(base_dir, tmp_path, out_name, role="output", extra=extra)


def _create_zip_from_ids(base_dir: str, item_ids: list[str], zip_name: str = "novanas_images.zip") -> dict:
    sdir = _studio_dir(base_dir)
    tmp_path = os.path.join(sdir, f"_zip_{secrets.token_hex(6)}.zip")
    used_names: dict[str, int] = {}
    count = 0
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for iid in item_ids:
            try:
                rec, full = get_item_record(base_dir, iid)
            except Exception:
                continue
            arc = _safe_filename(rec["name"])
            if arc in used_names:
                used_names[arc] += 1
                stem, ext = os.path.splitext(arc)
                arc = f"{stem}_{used_names[arc]}{ext}"
            else:
                used_names[arc] = 1
            zf.write(full, arcname=arc)
            count += 1
    if count == 0:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise ValueError("没有可打包的文件")
    return _register_file(base_dir, tmp_path, _safe_filename(zip_name, "novanas_images.zip"), role="output", extra={"note": f"包含 {count} 个文件"})


def _apply_max_side(im: Image.Image, max_side: int) -> Image.Image:
    if max_side and max_side >= 32:
        w, h = im.size
        if max(w, h) > max_side:
            im = im.copy()
            im.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    return im


# ─── Feature 1: Basic Edit (Crop / Rotate / Flip / Resize / Filters / Round / Mosaic) ─

def _apply_preset_filter(im: Image.Image, preset: str) -> Image.Image:
    preset = (preset or "none").lower()
    if preset in ("", "none"):
        return im
    has_alpha = im.mode == "RGBA"
    alpha = im.split()[3] if has_alpha else None
    rgb = im.convert("RGB")

    if preset == "bw":
        rgb = ImageOps.grayscale(rgb).convert("RGB")
    elif preset == "vintage":
        # Warm sepia film tone
        gray = ImageOps.grayscale(rgb)
        rgb = ImageOps.colorize(gray, black="#241912", white="#f5e6cc")
        rgb = Image.blend(im.convert("RGB"), rgb, 0.55)
        rgb = ImageEnhance.Contrast(rgb).enhance(1.08)
    elif preset == "warm":
        r, g, b = rgb.split()
        r = r.point(lambda x: min(255, int(x * 1.09 + 6)))
        g = g.point(lambda x: min(255, int(x * 1.02)))
        b = b.point(lambda x: int(x * 0.90))
        rgb = Image.merge("RGB", (r, g, b))
    elif preset == "cool":
        r, g, b = rgb.split()
        r = r.point(lambda x: int(x * 0.90))
        g = g.point(lambda x: min(255, int(x * 1.02)))
        b = b.point(lambda x: min(255, int(x * 1.12 + 5)))
        rgb = Image.merge("RGB", (r, g, b))
    elif preset == "vivid":
        rgb = ImageEnhance.Color(rgb).enhance(1.38)
        rgb = ImageEnhance.Contrast(rgb).enhance(1.12)
    elif preset == "invert":
        rgb = ImageOps.invert(rgb)
    elif preset == "emboss":
        rgb = rgb.filter(ImageFilter.EMBOSS)
    elif preset == "sharpen":
        rgb = rgb.filter(ImageFilter.UnsharpMask(radius=2, percent=150, threshold=3))

    if has_alpha and alpha is not None:
        out = rgb.convert("RGBA")
        out.putalpha(alpha)
        return out
    return rgb


def _apply_rounded_corners(im: Image.Image, radius_pct: float) -> Image.Image:
    if radius_pct <= 0:
        return im
    rgba = im.convert("RGBA")
    w, h = rgba.size
    rad = int(min(w, h) * min(50.0, float(radius_pct)) / 100.0)
    if rad < 2:
        return rgba
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([(0, 0), (w - 1, h - 1)], radius=rad, fill=255)
    existing_alpha = rgba.split()[3]
    combined = Image.composite(existing_alpha, Image.new("L", (w, h), 0), mask)
    rgba.putalpha(combined)
    return rgba


def action_edit(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先选择一张图片")
    rec, full = get_item_record(base_dir, ids[0])
    if rec.get("is_video"):
        raise ValueError("基础编辑仅支持图片，视频请切换到「GIF 动图」面板")

    im, exif_bytes = _open_image_clean(full)
    orig_size = rec["size"]

    # 1. Privacy mosaics (applied in original image coordinate space before crop/rotate, OR after — frontend draws on original view so apply before crop)
    mosaics = opts.get("mosaics") or []
    if mosaics:
        w0, h0 = im.size
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
        for m in mosaics[:40]:
            try:
                mx = max(0, min(w0 - 1, int(round(float(m.get("x", 0)) * w0))))
                my = max(0, min(h0 - 1, int(round(float(m.get("y", 0)) * h0))))
                mw = max(2, min(w0 - mx, int(round(float(m.get("w", 0)) * w0))))
                mh = max(2, min(h0 - my, int(round(float(m.get("h", 0)) * h0))))
                region = im.crop((mx, my, mx + mw, my + mh))
                mmode = str(m.get("mode") or "pixel")
                block = max(4, min(64, int(m.get("block") or max(10, min(w0, h0) // 45))))
                if mmode == "blur":
                    region = region.filter(ImageFilter.GaussianBlur(radius=max(6, block // 2)))
                else:
                    sw = max(1, mw // block)
                    sh = max(1, mh // block)
                    region = region.resize((sw, sh), Image.Resampling.BILINEAR).resize((mw, mh), Image.Resampling.NEAREST)
                im.paste(region, (mx, my))
            except Exception:
                continue

    # 2. Crop (normalized 0..1)
    crop = opts.get("crop")
    if isinstance(crop, dict):
        cx = max(0.0, min(0.99, float(crop.get("x", 0))))
        cy = max(0.0, min(0.99, float(crop.get("y", 0))))
        cw = max(0.01, min(1.0 - cx, float(crop.get("w", 1))))
        ch = max(0.01, min(1.0 - cy, float(crop.get("h", 1))))
        if cx > 0.001 or cy > 0.001 or cw < 0.999 or ch < 0.999:
            w, h = im.size
            box = (
                int(round(cx * w)),
                int(round(cy * h)),
                max(int(round(cx * w)) + 2, int(round((cx + cw) * w))),
                max(int(round(cy * h)) + 2, int(round((cy + ch) * h))),
            )
            im = im.crop(box)

    # 3. Flip & Rotate
    if opts.get("flip_h"):
        im = ImageOps.mirror(im)
    if opts.get("flip_v"):
        im = ImageOps.flip(im)
    rot = float(opts.get("rotate") or 0) % 360
    if rot:
        # Clockwise rotation matches user expectation; Pillow rotates CCW
        if abs(rot - 90) < 0.01:
            im = im.transpose(Image.Transpose.ROTATE_270)
        elif abs(rot - 180) < 0.01:
            im = im.transpose(Image.Transpose.ROTATE_180)
        elif abs(rot - 270) < 0.01:
            im = im.transpose(Image.Transpose.ROTATE_90)
        else:
            rgba = im.convert("RGBA")
            im = rgba.rotate(-rot, resample=Image.Resampling.BICUBIC, expand=True)

    # 4. Resize
    rmode = str(opts.get("resize_mode") or "keep")
    if rmode == "pixels":
        tw = int(opts.get("width") or 0)
        th = int(opts.get("height") or 0)
        w, h = im.size
        if tw > 0 and th <= 0:
            th = max(1, int(round(h * tw / w)))
        elif th > 0 and tw <= 0:
            tw = max(1, int(round(w * th / h)))
        if tw > 0 and th > 0:
            tw = min(12000, max(1, tw))
            th = min(12000, max(1, th))
            im = im.resize((tw, th), Image.Resampling.LANCZOS)
    elif rmode == "percent":
        pct = max(5.0, min(400.0, float(opts.get("percent") or 100)))
        if abs(pct - 100.0) > 0.1:
            w, h = im.size
            nw = min(12000, max(1, int(round(w * pct / 100.0))))
            nh = min(12000, max(1, int(round(h * pct / 100.0))))
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    elif rmode == "max_side":
        im = _apply_max_side(im, int(opts.get("max_side") or 0))

    # 5. Lighting & Filters
    im = _apply_preset_filter(im, str(opts.get("preset") or "none"))
    has_alpha = im.mode == "RGBA"
    alpha_band = im.split()[3] if has_alpha else None
    work_rgb = im.convert("RGB")

    br = float(opts.get("brightness", 1.0))
    co = float(opts.get("contrast", 1.0))
    sa = float(opts.get("saturation", 1.0))
    sh = float(opts.get("sharpness", 1.0))
    bl = float(opts.get("blur", 0.0))

    if abs(br - 1.0) > 0.01:
        work_rgb = ImageEnhance.Brightness(work_rgb).enhance(max(0.2, min(2.5, br)))
    if abs(co - 1.0) > 0.01:
        work_rgb = ImageEnhance.Contrast(work_rgb).enhance(max(0.2, min(2.5, co)))
    if abs(sa - 1.0) > 0.01:
        work_rgb = ImageEnhance.Color(work_rgb).enhance(max(0.0, min(2.5, sa)))
    if abs(sh - 1.0) > 0.01:
        work_rgb = ImageEnhance.Sharpness(work_rgb).enhance(max(0.0, min(3.0, sh)))
    if bl > 0.05:
        work_rgb = work_rgb.filter(ImageFilter.GaussianBlur(radius=min(30.0, bl)))

    if has_alpha and alpha_band is not None:
        im = work_rgb.convert("RGBA")
        im.putalpha(alpha_band)
    else:
        im = work_rgb

    # 6. Rounded corners & Border padding
    rad_pct = float(opts.get("radius_pct") or 0)
    if rad_pct > 0:
        im = _apply_rounded_corners(im, rad_pct)
    pad_px = max(0, min(400, int(opts.get("pad_px") or 0)))
    if pad_px > 0:
        pad_color = str(opts.get("pad_color") or "#ffffff")
        if im.mode == "RGBA":
            bg = Image.new("RGBA", (im.width + pad_px * 2, im.height + pad_px * 2), _parse_rgba(pad_color, 255))
            bg.paste(im, (pad_px, pad_px), im)
            im = bg
        else:
            im = ImageOps.expand(im, border=pad_px, fill=_parse_rgb(pad_color))

    # 7. Encode
    out_fmt = str(opts.get("format") or "keep").lower()
    if out_fmt == "keep":
        out_fmt = (rec.get("format") or "png").lower()
        if out_fmt not in FORMAT_META:
            out_fmt = "png"
    if rad_pct > 0 and pad_px == 0 and out_fmt in ("jpeg", "jpg", "bmp"):
        out_fmt = "png"

    quality = int(opts.get("quality") or 90)
    strip_exif = bool(opts.get("strip_exif", True))
    bg_color = str(opts.get("bg_color") or "#ffffff")
    data = _encode_image_bytes(im, out_fmt, quality=quality, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif)
    ext = FORMAT_META.get(out_fmt, FORMAT_META["png"])["ext"]
    out_name = _replace_ext(rec["name"], ext, suffix="_edited")
    out_item = _save_output_bytes(base_dir, data, out_name, orig_id=rec["id"], orig_size=orig_size)
    return {"ok": True, "items": [out_item]}


# ─── Feature 2: Smart Batch Compression ─────────────────────────

def _compress_single(
    im: Image.Image,
    fmt: str,
    quality: int,
    target_kb: int,
    max_side: int,
    bg_color: str,
    exif_bytes: bytes | None,
    strip_exif: bool,
) -> tuple[bytes, int, int]:
    work = _apply_max_side(im, max_side)
    if not target_kb or target_kb <= 0:
        data = _encode_image_bytes(work, fmt, quality=quality, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=False)
        return data, work.width, work.height

    target_bytes = max(8 * 1024, int(target_kb) * 1024)
    cur_im = work
    is_png = fmt == "png"

    # Smart pre-scaling for huge images (e.g. 20MP-90MP targeting 300KB):
    # Do 1 fast probe instead of wasting 18+ binary search encodes at full 90MP resolution.
    probe_q = 70 if is_png else 72
    if cur_im.width * cur_im.height > 4_000_000 and target_bytes <= 2 * 1024 * 1024:
        # Rough pixel ceiling so even the first probe is fast on ARM
        max_px = max(2_500_000, int(target_bytes * (6.5 if is_png else 14.0)))
        if cur_im.width * cur_im.height > max_px:
            s0 = math.sqrt(max_px / float(cur_im.width * cur_im.height))
            nw = max(256, int(cur_im.width * s0))
            nh = max(256, int(cur_im.height * s0))
            cur_im = cur_im.resize((nw, nh), Image.Resampling.BILINEAR)

    best_data: bytes | None = None
    for _scale_attempt in range(3):
        # Single fast probe at mid-high quality
        d0 = _encode_image_bytes(cur_im, fmt, quality=probe_q, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=True)
        if len(d0) <= target_bytes:
            # Already fits! Try bumping quality up once or twice
            lo = probe_q
            hi = 82 if is_png else 94
            best_q = probe_q
            best_d = d0
            for _ in range(3):
                mid = (lo + hi) // 2
                if mid <= lo:
                    break
                d = _encode_image_bytes(cur_im, fmt, quality=mid, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=True)
                if len(d) <= target_bytes:
                    best_q = mid
                    best_d = d
                    lo = mid + 1
                else:
                    hi = mid - 1
            # Final quality pass (optimize=True / dither)
            final_d = _encode_image_bytes(cur_im, fmt, quality=best_q, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=False)
            if len(final_d) <= target_bytes or len(final_d) <= len(best_d) * 1.08:
                return final_d, cur_im.width, cur_im.height
            return best_d, cur_im.width, cur_im.height

        # If way over target (>1.45x), scale down mathematically in ONE jump instead of fruitless quality probing
        if len(d0) > target_bytes * 1.45:
            ratio = max(0.22, min(0.82, math.sqrt(target_bytes / float(len(d0))) * 0.90))
            nw = max(96, int(cur_im.width * ratio))
            nh = max(96, int(cur_im.height * ratio))
            if nw < cur_im.width or nh < cur_im.height:
                cur_im = cur_im.resize((nw, nh), Image.Resampling.LANCZOS)
                best_data = d0
                continue

        # Close to target: 4 fast binary search steps in [15, probe_q - 1]
        lo, hi = 15, probe_q - 1
        found_q: int | None = None
        found_d: bytes | None = None
        last_d = d0
        for _ in range(4):
            if lo > hi:
                break
            mid = (lo + hi) // 2
            d = _encode_image_bytes(cur_im, fmt, quality=mid, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=True)
            last_d = d
            if len(d) <= target_bytes:
                found_q = mid
                found_d = d
                lo = mid + 1
            else:
                hi = mid - 1
        if found_q is not None and found_d is not None:
            final_d = _encode_image_bytes(cur_im, fmt, quality=found_q, bg_color=bg_color, exif_bytes=exif_bytes, strip_exif=strip_exif, fast=False)
            return (final_d if len(final_d) <= target_bytes else found_d), cur_im.width, cur_im.height

        best_data = last_d
        nw = max(96, int(cur_im.width * 0.78))
        nh = max(96, int(cur_im.height * 0.78))
        if nw == cur_im.width and nh == cur_im.height:
            break
        cur_im = cur_im.resize((nw, nh), Image.Resampling.LANCZOS)

    return (best_data or b""), cur_im.width, cur_im.height


def action_compress(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传至少一张图片")
    quality = max(10, min(100, int(opts.get("quality") or 78)))
    target_kb = int(opts.get("target_kb") or 0)
    max_side = int(opts.get("max_side") or 0)
    req_fmt = str(opts.get("format") or "keep").lower()
    strip_exif = bool(opts.get("strip_exif", True))
    bg_color = str(opts.get("bg_color") or "#ffffff")
    skip_zip = bool(opts.get("skip_zip", False))

    def _run_one(iid: str):
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            return None
        im, exif_bytes = _open_image_clean(full)
        fmt = req_fmt
        if fmt == "keep":
            fmt = (rec.get("format") or "jpeg").lower()
            if fmt not in ("jpeg", "jpg", "png", "webp", "avif"):
                fmt = "jpeg"
        data, _, _ = _compress_single(im, fmt, quality, target_kb, max_side, bg_color, exif_bytes, strip_exif)
        ext = FORMAT_META.get(fmt, FORMAT_META["jpeg"])["ext"]
        out_name = _replace_ext(rec["name"], ext, suffix="_min")
        out_item = _save_output_bytes(base_dir, data, out_name, orig_id=rec["id"], orig_size=rec["size"])
        return out_item, rec["size"], len(data)

    outputs = []
    total_orig = 0
    total_new = 0
    with media_jobs.reserve(len(ids)) as workers:
        if workers > 1:
            with ThreadPoolExecutor(max_workers=workers) as ex:
                results = list(ex.map(_run_one, ids))
        else:
            results = [_run_one(iid) for iid in ids]

    for r in results:
        if not r:
            continue
        out_item, orig_sz, new_sz = r
        outputs.append(out_item)
        total_orig += orig_sz
        total_new += new_sz

    if not outputs:
        raise ValueError("队列中没有可压缩的图片")

    res: dict[str, Any] = {
        "ok": True,
        "items": outputs,
        "total_orig": total_orig,
        "total_new": total_new,
        "total_saved_pct": round((1.0 - total_new / max(1, total_orig)) * 100.0, 1),
    }
    if len(outputs) > 1 and not skip_zip:
        res["zip"] = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], "compressed_images.zip")
    return res


# ─── Feature 3: Batch Format Conversion (+ Multi-Image PDF) ─────

def action_convert(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传至少一张图片")
    target = str(opts.get("format") or "webp").lower()
    quality = max(10, min(100, int(opts.get("quality") or 88)))
    max_side = int(opts.get("max_side") or 0)
    bg_color = str(opts.get("bg_color") or "#ffffff")
    strip_exif = bool(opts.get("strip_exif", True))
    ico_sizes = opts.get("ico_sizes") or [16, 32, 48, 64, 128, 256]

    if target == "pdf_single":
        pages: list[Image.Image] = []
        total_orig = 0
        for iid in ids:
            rec, full = get_item_record(base_dir, iid)
            if rec.get("is_video"):
                continue
            im, _ = _open_image_clean(full)
            im = _apply_max_side(im, max_side)
            pages.append(_flatten_alpha(im, bg_color))
            total_orig += rec["size"]
        if not pages:
            raise ValueError("队列中没有可合并为 PDF 的图片")
        buf = io.BytesIO()
        pages[0].save(buf, format="PDF", save_all=True, append_images=pages[1:], resolution=150.0)
        out_item = _save_output_bytes(
            base_dir,
            buf.getvalue(),
            f"merged_{len(pages)}pages.pdf",
            orig_size=total_orig,
            note=f"共 {len(pages)} 页 PDF",
        )
        return {"ok": True, "items": [out_item]}

    if target == "pdf_each":
        target = "pdf"
    if target not in FORMAT_META:
        raise ValueError(f"不支持的目标格式: {target}")

    outputs = []
    for iid in ids:
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            continue
        im, exif_bytes = _open_image_clean(full)
        im = _apply_max_side(im, max_side)
        data = _encode_image_bytes(
            im, target, quality=quality, bg_color=bg_color,
            exif_bytes=exif_bytes, strip_exif=strip_exif, ico_sizes=ico_sizes,
        )
        ext = FORMAT_META[target]["ext"]
        out_name = _replace_ext(rec["name"], ext)
        outputs.append(_save_output_bytes(base_dir, data, out_name, orig_id=rec["id"], orig_size=rec["size"]))

    if not outputs:
        raise ValueError("队列中没有可转换的图片")
    res: dict[str, Any] = {"ok": True, "items": outputs}
    if len(outputs) > 1:
        res["zip"] = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], f"converted_{target}.zip")
    return res


# ─── Feature 4: GIF Studio (Multi-Image GIF, Video→GIF, Split, Optimize) ─

def _fit_frame(im: Image.Image, target_w: int, target_h: int, fit: str, bg_color: str) -> Image.Image:
    im = _flatten_alpha(im, bg_color)
    if fit == "cover":
        return ImageOps.fit(im, (target_w, target_h), method=Image.Resampling.LANCZOS)
    if fit == "stretch":
        return im.resize((target_w, target_h), Image.Resampling.LANCZOS)
    # contain (letterbox)
    c = ImageOps.contain(im, (target_w, target_h), method=Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (target_w, target_h), _parse_rgb(bg_color))
    canvas.paste(c, ((target_w - c.width) // 2, (target_h - c.height) // 2))
    return canvas


def action_gif_make(base_dir: str, ids: list[str], opts: dict) -> dict:
    if len(ids) < 2:
        raise ValueError("制作 GIF 动图至少需要 2 张图片")
    delay_ms = max(30, min(5000, int(opts.get("delay_ms") or 350)))
    width = max(120, min(1280, int(opts.get("width") or 540)))
    fit = str(opts.get("fit") or "cover")
    bg_color = str(opts.get("bg_color") or "#000000")
    loop = max(0, min(999, int(opts.get("loop") or 0)))
    reverse = bool(opts.get("reverse", False))
    pingpong = bool(opts.get("pingpong", False))
    use_ffmpeg = bool(opts.get("engine", "ffmpeg") == "ffmpeg" and _find_ffmpeg())

    raw_imgs: list[Image.Image] = []
    for iid in ids[:120]:
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            continue
        im, _ = _open_image_clean(full)
        raw_imgs.append(im)
    if len(raw_imgs) < 2:
        raise ValueError("请提供至少 2 张有效图片")

    # Determine output canvas height from first frame aspect ratio (or explicit height)
    w0, h0 = raw_imgs[0].size
    target_w = min(width, max(120, w0)) if opts.get("no_upscale") else width
    target_h = int(opts.get("height") or max(60, int(round(target_w * h0 / max(1, w0)))))
    target_w = target_w - (target_w % 2)
    target_h = target_h - (target_h % 2)

    frames = [_fit_frame(im, target_w, target_h, fit, bg_color) for im in raw_imgs]
    if reverse:
        frames = list(reversed(frames))
    if pingpong and len(frames) > 2:
        frames = frames + list(reversed(frames[1:-1]))

    gif_bytes = b""
    engine_used = "pillow"
    if use_ffmpeg:
        ffmpeg = _find_ffmpeg()
        with tempfile.TemporaryDirectory() as td:
            for idx_f, fr in enumerate(frames):
                fr.save(os.path.join(td, f"f_{idx_f:04d}.png"), format="PNG")
            out_gif = os.path.join(td, "out.gif")
            fps = round(1000.0 / delay_ms, 3)
            vf = "split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3"
            cmd = [
                ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                "-framerate", str(fps),
                "-i", os.path.join(td, "f_%04d.png"),
                "-vf", vf,
                "-loop", str(loop),
                out_gif,
            ]
            r = subprocess.run(cmd, capture_output=True, timeout=90)
            if r.returncode == 0 and os.path.isfile(out_gif) and os.path.getsize(out_gif) > 0:
                with open(out_gif, "rb") as f:
                    gif_bytes = f.read()
                engine_used = "ffmpeg"

    if not gif_bytes:
        dither = Image.Dither.FLOYDSTEINBERG if opts.get("dither", True) else Image.Dither.NONE
        qframes = [fr.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=dither) for fr in frames]
        buf = io.BytesIO()
        qframes[0].save(
            buf,
            format="GIF",
            save_all=True,
            append_images=qframes[1:],
            duration=delay_ms,
            loop=loop,
            optimize=True,
            disposal=2,
        )
        gif_bytes = buf.getvalue()

    out_item = _save_output_bytes(
        base_dir,
        gif_bytes,
        f"animation_{len(frames)}f.gif",
        note=f"{len(frames)} 帧 · {delay_ms}ms/帧 · {engine_used}",
    )
    return {"ok": True, "items": [out_item]}


def action_video_to_gif(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传一个视频文件")
    ffmpeg = _find_ffmpeg()
    if not ffmpeg:
        raise ValueError("服务端未检测到 ffmpeg，暂不支持视频转 GIF")
    rec, full = get_item_record(base_dir, ids[0])
    if not rec.get("is_video"):
        raise ValueError("请选择视频文件（MP4 / MOV / WebM）")

    start_sec = max(0.0, float(opts.get("start_sec") or 0.0))
    duration_sec = max(0.5, min(30.0, float(opts.get("duration_sec") or 5.0)))
    fps = max(4, min(24, int(opts.get("fps") or 12)))
    width = max(160, min(800, int(opts.get("width") or 480)))
    speed = max(0.5, min(4.0, float(opts.get("speed") or 1.0)))
    loop = max(0, min(999, int(opts.get("loop") or 0)))

    with tempfile.TemporaryDirectory() as td:
        out_gif = os.path.join(td, "video.gif")
        pts = f"setpts={round(1.0 / speed, 4)}*PTS," if abs(speed - 1.0) > 0.02 else ""
        vf = (
            f"{pts}fps={fps},scale={width}:-2:flags=lanczos,"
            "split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];"
            "[s1][p]paletteuse=dither=bayer:bayer_scale=3"
        )
        cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-ss", str(start_sec), "-t", str(duration_sec),
            "-i", full,
            "-vf", vf,
            "-loop", str(loop),
            out_gif,
        ]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if r.returncode != 0 or not os.path.isfile(out_gif) or os.path.getsize(out_gif) == 0:
            raise ValueError(f"视频转 GIF 失败: {(r.stderr or '')[:200]}")
        with open(out_gif, "rb") as f:
            gif_bytes = f.read()

    out_name = _replace_ext(rec["name"], ".gif")
    out_item = _save_output_bytes(
        base_dir,
        gif_bytes,
        out_name,
        orig_id=rec["id"],
        orig_size=rec["size"],
        note=f"{duration_sec}s · {fps}fps · {width}px",
    )
    return {"ok": True, "items": [out_item]}


def action_gif_split(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传一张 GIF 或动图 WebP")
    rec, full = get_item_record(base_dir, ids[0])
    out_fmt = str(opts.get("format") or "png").lower()
    if out_fmt not in ("png", "jpeg", "webp"):
        out_fmt = "png"
    max_frames = max(1, min(200, int(opts.get("max_frames") or 120)))

    outputs = []
    with Image.open(full) as im:
        n = int(getattr(im, "n_frames", 1) or 1)
        if n <= 1:
            raise ValueError("该图片不是多帧动图，无法拆帧")
        stem = os.path.splitext(_safe_filename(rec["name"]))[0]
        ext = FORMAT_META[out_fmt]["ext"]
        for i, frame in enumerate(ImageSequence.Iterator(im)):
            if i >= max_frames:
                break
            fr = frame.convert("RGBA")
            data = _encode_image_bytes(fr, out_fmt, quality=92)
            outputs.append(_save_output_bytes(base_dir, data, f"{stem}_f{i+1:03d}{ext}"))

    zip_item = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], f"{os.path.splitext(rec['name'])[0]}_frames.zip")
    return {"ok": True, "items": outputs, "zip": zip_item, "frame_count": len(outputs)}


def action_gif_optimize(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传一张 GIF 动图")
    rec, full = get_item_record(base_dir, ids[0])
    width = int(opts.get("width") or 0)
    speed = max(0.25, min(4.0, float(opts.get("speed") or 1.0)))
    step = max(1, min(4, int(opts.get("frame_step") or 1)))
    colors = max(32, min(256, int(opts.get("colors") or 128)))

    frames = []
    durations = []
    with Image.open(full) as im:
        for idx_f, frame in enumerate(ImageSequence.Iterator(im)):
            if idx_f % step != 0:
                continue
            dur = int(frame.info.get("duration", 100) or 100)
            dur = max(20, int(round(dur * step / speed)))
            fr = frame.convert("RGBA")
            if width and width >= 80 and fr.width > width:
                nh = max(1, int(round(fr.height * width / fr.width)))
                fr = fr.resize((width, nh), Image.Resampling.LANCZOS)
            frames.append(fr.convert("RGB").quantize(colors=colors, method=Image.Quantize.MEDIANCUT))
            durations.append(dur)

    if not frames:
        raise ValueError("未能读取有效 GIF 帧")
    buf = io.BytesIO()
    frames[0].save(
        buf, format="GIF", save_all=True, append_images=frames[1:],
        duration=durations, loop=0, optimize=True, disposal=2,
    )
    out_item = _save_output_bytes(
        base_dir, buf.getvalue(),
        _replace_ext(rec["name"], ".gif", suffix="_opt"),
        orig_id=rec["id"], orig_size=rec["size"],
        note=f"{len(frames)} 帧 · {colors} 色",
    )
    return {"ok": True, "items": [out_item]}


# ─── Feature 5: Watermark (Single / Tiled / Logo) ───────────────

def _watermark_one(im: Image.Image, opts: dict, logo_im: Image.Image | None = None) -> Image.Image:
    base = im.convert("RGBA")
    w, h = base.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    wm_type = str(opts.get("type") or "text")
    opacity = max(5, min(100, int(opts.get("opacity") or 45)))
    alpha_val = int(round(255 * opacity / 100.0))
    pos = str(opts.get("position") or "br")  # tl, tc, tr, ml, mc, mr, bl, bc, br, tile

    if wm_type == "logo" and logo_im is not None:
        scale_pct = max(5, min(60, int(opts.get("scale_pct") or 18)))
        lw = max(24, int(round(w * scale_pct / 100.0)))
        lh = max(16, int(round(logo_im.height * lw / max(1, logo_im.width))))
        lg = logo_im.convert("RGBA").resize((lw, lh), Image.Resampling.LANCZOS)
        r, g, b, a = lg.split()
        a = a.point(lambda x: int(x * opacity / 100.0))
        lg = Image.merge("RGBA", (r, g, b, a))
        margin = max(12, int(min(w, h) * 0.03))
        if pos == "tile":
            step_x = max(lw + margin * 2, int(lw * 1.8))
            step_y = max(lh + margin * 2, int(lh * 1.8))
            for y in range(margin, h, step_y):
                for x in range(margin, w, step_x):
                    overlay.paste(lg, (x, y), lg)
        else:
            x, y = _calc_pos(w, h, lw, lh, pos, margin)
            overlay.paste(lg, (x, y), lg)
        return Image.alpha_composite(base, overlay)

    text = str(opts.get("text") or "NovaNAS").strip() or "NovaNAS"
    color = str(opts.get("color") or "#ffffff")
    rgba_col = _parse_rgba(color, alpha_val)
    shadow_col = (0, 0, 0, min(alpha_val, int(alpha_val * 0.55)))
    font_size = int(opts.get("font_size") or 0)
    if font_size <= 0:
        font_size = max(16, min(120, int(min(w, h) * 0.045)))
    font = _load_font(font_size)

    draw = ImageDraw.Draw(overlay)
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = max(10, bbox[2] - bbox[0])
    th = max(10, bbox[3] - bbox[1])
    margin = max(14, int(min(w, h) * 0.035))

    if pos == "tile":
        angle = int(opts.get("angle") or -28)
        tile_w = int(tw + font_size * 2.4)
        tile_h = int(th + font_size * 2.4)
        stamp = Image.new("RGBA", (tile_w, tile_h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(stamp)
        sd.text(((tile_w - tw) // 2 + 1, (tile_h - th) // 2 + 1), text, font=font, fill=shadow_col)
        sd.text(((tile_w - tw) // 2, (tile_h - th) // 2), text, font=font, fill=rgba_col)
        stamp = stamp.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
        sw, sh = stamp.size
        step_x = max(sw, int(tw * 1.4))
        step_y = max(sh, int(th * 2.2))
        for y in range(-sh // 2, h + sh, step_y):
            for x in range(-sw // 2, w + sw, step_x):
                overlay.paste(stamp, (x, y), stamp)
    else:
        x, y = _calc_pos(w, h, tw, th, pos, margin)
        draw.text((x + 2, y + 2), text, font=font, fill=shadow_col)
        draw.text((x, y), text, font=font, fill=rgba_col)

    return Image.alpha_composite(base, overlay)


def _calc_pos(w: int, h: int, bw: int, bh: int, pos: str, margin: int) -> tuple[int, int]:
    horiz = pos[1] if len(pos) == 2 else "r"
    vert = pos[0] if len(pos) == 2 else "b"
    x = margin if horiz == "l" else (w - bw) // 2 if horiz == "c" else max(margin, w - bw - margin)
    y = margin if vert == "t" else (h - bh) // 2 if vert == "m" else max(margin, h - bh - margin)
    return x, y


def action_watermark(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传至少一张图片")
    logo_im = None
    if opts.get("type") == "logo" and opts.get("logo_id"):
        _, lpath = get_item_record(base_dir, str(opts["logo_id"]))
        logo_im, _ = _open_image_clean(lpath)

    outputs = []
    quality = max(50, min(100, int(opts.get("quality") or 90)))
    for iid in ids:
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            continue
        im, _ = _open_image_clean(full)
        out_im = _watermark_one(im, opts, logo_im=logo_im)
        fmt = (rec.get("format") or "png").lower()
        if fmt not in ("jpeg", "jpg", "png", "webp", "avif"):
            fmt = "png"
        data = _encode_image_bytes(out_im, fmt, quality=quality)
        ext = FORMAT_META[fmt]["ext"]
        outputs.append(_save_output_bytes(base_dir, data, _replace_ext(rec["name"], ext, suffix="_wm"), orig_id=rec["id"], orig_size=rec["size"]))

    if not outputs:
        raise ValueError("没有可添加水印的图片")
    res: dict[str, Any] = {"ok": True, "items": outputs}
    if len(outputs) > 1:
        res["zip"] = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], "watermarked_images.zip")
    return res


# ─── Feature 6: Stitch / Collage & 9-Grid Split ─────────────────

def action_stitch(base_dir: str, ids: list[str], opts: dict) -> dict:
    if len(ids) < 2:
        raise ValueError("拼图至少需要 2 张图片")
    layout = str(opts.get("layout") or "vertical")  # vertical, horizontal, grid
    gap = max(0, min(80, int(opts.get("gap") or 0)))
    bg_color = str(opts.get("bg_color") or "#111216")
    radius_pct = max(0.0, min(20.0, float(opts.get("radius_pct") or 0)))
    max_width = max(400, min(4000, int(opts.get("max_width") or 1440)))
    out_fmt = str(opts.get("format") or "jpeg").lower()
    if out_fmt not in ("jpeg", "png", "webp"):
        out_fmt = "jpeg"

    imgs = []
    for iid in ids[:36]:
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            continue
        im, _ = _open_image_clean(full)
        imgs.append(im.convert("RGBA"))
    if len(imgs) < 2:
        raise ValueError("需要至少 2 张有效图片")

    bg_rgba = _parse_rgba(bg_color, 255)
    if layout == "vertical":
        tw = min(max_width, max(im.width for im in imgs))
        resized = []
        for im in imgs:
            nh = max(1, int(round(im.height * tw / im.width)))
            r = im.resize((tw, nh), Image.Resampling.LANCZOS)
            if radius_pct > 0:
                r = _apply_rounded_corners(r, radius_pct)
            resized.append(r)
        total_h = sum(im.height for im in resized) + gap * (len(resized) + 1)
        canvas = Image.new("RGBA", (tw + gap * 2, total_h), bg_rgba)
        y = gap
        for r in resized:
            canvas.paste(r, (gap, y), r)
            y += r.height + gap
    elif layout == "horizontal":
        th = min(max_width, max(im.height for im in imgs))
        resized = []
        for im in imgs:
            nw = max(1, int(round(im.width * th / im.height)))
            r = im.resize((nw, th), Image.Resampling.LANCZOS)
            if radius_pct > 0:
                r = _apply_rounded_corners(r, radius_pct)
            resized.append(r)
        total_w = sum(im.width for im in resized) + gap * (len(resized) + 1)
        canvas = Image.new("RGBA", (total_w, th + gap * 2), bg_rgba)
        x = gap
        for r in resized:
            canvas.paste(r, (x, gap), r)
            x += r.width + gap
    else:
        cols = max(2, min(4, int(opts.get("cols") or (2 if len(imgs) <= 4 else 3))))
        rows = math.ceil(len(imgs) / cols)
        cell = max(180, (max_width - gap * (cols + 1)) // cols)
        canvas_w = cell * cols + gap * (cols + 1)
        canvas_h = cell * rows + gap * (rows + 1)
        canvas = Image.new("RGBA", (canvas_w, canvas_h), bg_rgba)
        for idx_i, im in enumerate(imgs):
            r = ImageOps.fit(im, (cell, cell), method=Image.Resampling.LANCZOS)
            if radius_pct > 0:
                r = _apply_rounded_corners(r, radius_pct)
            row, col = divmod(idx_i, cols)
            canvas.paste(r, (gap + col * (cell + gap), gap + row * (cell + gap)), r)

    data = _encode_image_bytes(canvas, out_fmt, quality=90, bg_color=bg_color)
    ext = FORMAT_META[out_fmt]["ext"]
    out_item = _save_output_bytes(base_dir, data, f"stitch_{layout}_{len(imgs)}pics{ext}", note=f"{len(imgs)} 张拼图")
    return {"ok": True, "items": [out_item]}


def action_nine_grid(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先选择一张图片")
    rec, full = get_item_record(base_dir, ids[0])
    if rec.get("is_video"):
        raise ValueError("切图仅支持图片")
    rows = max(1, min(4, int(opts.get("rows") or 3)))
    cols = max(1, min(4, int(opts.get("cols") or 3)))
    square = bool(opts.get("square", True))

    im, _ = _open_image_clean(full)
    w, h = im.size
    if square:
        # Center-crop to rows:cols aspect ratio so every tile is a crisp square
        target_ratio = cols / rows
        if w / h > target_ratio:
            nw = int(round(h * target_ratio))
            x0 = (w - nw) // 2
            im = im.crop((x0, 0, x0 + nw, h))
        else:
            nh = int(round(w / target_ratio))
            y0 = (h - nh) // 2
            im = im.crop((0, y0, w, y0 + nh))
        w, h = im.size

    cw = w // cols
    ch = h // rows
    stem = os.path.splitext(_safe_filename(rec["name"]))[0]
    outputs = []
    idx_n = 1
    for r in range(rows):
        for c in range(cols):
            box = (c * cw, r * ch, (c + 1) * cw if c < cols - 1 else w, (r + 1) * ch if r < rows - 1 else h)
            tile = im.crop(box)
            data = _encode_image_bytes(tile, "png", quality=95)
            outputs.append(_save_output_bytes(base_dir, data, f"{stem}_grid_{idx_n}.png"))
            idx_n += 1

    zip_item = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], f"{stem}_{rows}x{cols}_grid.zip")
    return {"ok": True, "items": outputs, "zip": zip_item}


# ─── Feature 7: EXIF Inspect, Privacy Strip, Palette & Base64 ───

def _clean_exif_val(v: Any) -> Any:
    if isinstance(v, bytes):
        try:
            s = v.decode("utf-8", errors="ignore").strip("\x00 ")
            return s[:120] if s else f"<{len(v)} bytes>"
        except Exception:
            return f"<{len(v)} bytes>"
    if hasattr(v, "numerator") and hasattr(v, "denominator"):
        try:
            return round(float(v), 4) if v.denominator else 0
        except Exception:
            return str(v)
    if isinstance(v, (tuple, list)):
        return [_clean_exif_val(x) for x in v[:10]]
    if isinstance(v, (int, float, str, bool)) or v is None:
        return v
    return str(v)[:120]


def _gps_to_decimal(coords, ref: str) -> float | None:
    try:
        d, m, s = [float(x) for x in coords]
        val = d + m / 60.0 + s / 3600.0
        if str(ref or "").upper() in ("S", "W"):
            val = -val
        return round(val, 6)
    except Exception:
        return None


def action_inspect(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先选择一张图片")
    rec, full = get_item_record(base_dir, ids[0])
    if rec.get("is_video"):
        return {
            "ok": True,
            "item": _public_rec(rec),
            "exif": {},
            "gps": None,
            "palette": [],
            "base64": "",
        }

    exif_map: dict[str, Any] = {}
    gps_out = None
    with Image.open(full) as im:
        try:
            raw_exif = im.getexif()
            if raw_exif:
                for tag_id, val in raw_exif.items():
                    name = ExifTags.TAGS.get(tag_id, str(tag_id))
                    if name in ("MakerNote", "UserComment"):
                        continue
                    exif_map[name] = _clean_exif_val(val)
                # Sub IFDs (ExifIFD + GPSInfo)
                for ifd_key in (0x8769,):
                    try:
                        sub = raw_exif.get_ifd(ifd_key)
                        for k, v in (sub or {}).items():
                            nm = ExifTags.TAGS.get(k, str(k))
                            if nm not in ("MakerNote", "UserComment") and nm not in exif_map:
                                exif_map[nm] = _clean_exif_val(v)
                    except Exception:
                        pass
                try:
                    gps_ifd = raw_exif.get_ifd(0x8825)
                    if gps_ifd:
                        gdict = {ExifTags.GPSTAGS.get(k, str(k)): v for k, v in gps_ifd.items()}
                        lat = _gps_to_decimal(gdict.get("GPSLatitude"), gdict.get("GPSLatitudeRef"))
                        lon = _gps_to_decimal(gdict.get("GPSLongitude"), gdict.get("GPSLongitudeRef"))
                        if lat is not None and lon is not None:
                            gps_out = {"lat": lat, "lon": lon}
                            exif_map["GPS"] = f"{lat}, {lon}"
                except Exception:
                    pass
        except Exception:
            pass

        # Dominant 6-color palette
        im_t = ImageOps.exif_transpose(im).convert("RGB")
        small = im_t.copy()
        small.thumbnail((96, 96), Image.Resampling.BILINEAR)
        q = small.quantize(colors=6, method=Image.Quantize.MEDIANCUT)
        pal = q.getpalette() or []
        counts = q.getcolors() or []
        total_px = sum(c for c, _ in counts) or 1
        palette = []
        for cnt, idx_c in sorted(counts, reverse=True)[:6]:
            r, g, b = pal[idx_c * 3], pal[idx_c * 3 + 1], pal[idx_c * 3 + 2]
            palette.append({
                "hex": f"#{r:02x}{g:02x}{b:02x}",
                "rgb": f"rgb({r}, {g}, {b})",
                "pct": round(cnt * 100.0 / total_px, 1),
            })

    b64_str = ""
    if rec["size"] <= 2 * 1024 * 1024:
        with open(full, "rb") as f:
            raw_b = f.read()
        mime = rec.get("mime") or "image/png"
        b64_str = f"data:{mime};base64," + base64.b64encode(raw_b).decode("ascii")

    return {
        "ok": True,
        "item": _public_rec(rec),
        "exif": exif_map,
        "gps": gps_out,
        "palette": palette,
        "base64": b64_str,
        "base64_truncated": rec["size"] > 2 * 1024 * 1024,
    }


def action_strip_exif(base_dir: str, ids: list[str], opts: dict) -> dict:
    if not ids:
        raise ValueError("请先上传至少一张图片")
    outputs = []
    for iid in ids:
        rec, full = get_item_record(base_dir, iid)
        if rec.get("is_video"):
            continue
        im, _ = _open_image_clean(full)
        fmt = (rec.get("format") or "jpeg").lower()
        if fmt not in ("jpeg", "jpg", "png", "webp", "avif"):
            fmt = "png"
        data = _encode_image_bytes(im, fmt, quality=94, strip_exif=True)
        ext = FORMAT_META[fmt]["ext"]
        outputs.append(_save_output_bytes(base_dir, data, _replace_ext(rec["name"], ext, suffix="_clean"), orig_id=rec["id"], orig_size=rec["size"], note="已抹除 EXIF"))
    if not outputs:
        raise ValueError("没有可处理的图片")
    res: dict[str, Any] = {"ok": True, "items": outputs}
    if len(outputs) > 1:
        res["zip"] = _create_zip_from_ids(base_dir, [x["id"] for x in outputs], "clean_no_exif.zip")
    return res


def action_save_nas(base_dir: str, ids: list[str], opts: dict, safe_nas_path_fn) -> dict:
    if not ids:
        raise ValueError("请先选择要保存的结果文件")
    folder = str(opts.get("folder") or "/Photos/ImageStudio").strip() or "/Photos/ImageStudio"
    if not folder.startswith("/"):
        folder = "/" + folder
    dst_dir = safe_nas_path_fn(folder)
    os.makedirs(dst_dir, exist_ok=True)
    saved = []
    for iid in ids:
        rec, full = get_item_record(base_dir, iid)
        fname = _safe_filename(rec["name"])
        target = os.path.join(dst_dir, fname)
        if os.path.exists(target):
            stem, ext = os.path.splitext(fname)
            target = os.path.join(dst_dir, f"{stem}_{int(time.time()) % 100000}{ext}")
        shutil.copy2(full, target)
        saved.append(os.path.join(folder.rstrip("/"), os.path.basename(target)))
    return {"ok": True, "saved": saved, "folder": folder, "count": len(saved)}


def dispatch_process(base_dir: str, action: str, ids: list[str], opts: dict, safe_nas_path_fn=None) -> dict:
    act = str(action or "").strip().lower()
    if act == "edit":
        return action_edit(base_dir, ids, opts)
    if act == "compress":
        return action_compress(base_dir, ids, opts)
    if act == "convert":
        return action_convert(base_dir, ids, opts)
    if act == "gif_make":
        return action_gif_make(base_dir, ids, opts)
    if act == "video_to_gif":
        return action_video_to_gif(base_dir, ids, opts)
    if act == "gif_split":
        return action_gif_split(base_dir, ids, opts)
    if act == "gif_optimize":
        return action_gif_optimize(base_dir, ids, opts)
    if act == "watermark":
        return action_watermark(base_dir, ids, opts)
    if act == "stitch":
        return action_stitch(base_dir, ids, opts)
    if act == "nine_grid":
        return action_nine_grid(base_dir, ids, opts)
    if act == "inspect":
        return action_inspect(base_dir, ids, opts)
    if act == "strip_exif":
        return action_strip_exif(base_dir, ids, opts)
    if act == "zip":
        z = _create_zip_from_ids(base_dir, ids, str(opts.get("name") or "novanas_images.zip"))
        return {"ok": True, "zip": z}
    if act == "save_nas":
        if safe_nas_path_fn is None:
            raise ValueError("未提供 NAS 路径解析器")
        return action_save_nas(base_dir, ids, opts, safe_nas_path_fn)
    if act == "clear":
        return delete_items(base_dir, ids if ids else None)
    raise ValueError(f"未知操作: {act}")
