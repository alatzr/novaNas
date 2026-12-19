"""Thumbnail generation, external subtitle discovery/WebVTT conversion, EXIF photo timeline, and media scanner."""

from collections import OrderedDict, deque
from datetime import datetime
import hashlib
import os
import posixpath
import re
import shutil
import struct
import subprocess
import threading
import time
from urllib.parse import quote

from ..core.auth import make_media_token
from ..core.db import file_generation
from ..core.config import (
    COMICS_ROOT,
    HAS_PIL,
    HOME_DIR,
    IMAGE_EXTS,
    NAS_ROOT,
    SUBTITLE_DIR_NAMES,
    SUBTITLE_EXTS,
    THUMB_DIR,
    VIDEO_EXTS,
    Image,
    ImageOps,
    _thumb_sem,
)
from ..core.storage import detect_external_sd, safe_nas_path, to_rel_path


_NEG_THUMB_LOCK = threading.Lock()
_NEG_THUMB_CACHE: dict = {}
_MEDIA_SCAN_LOCK = threading.Lock()
_MEDIA_SCAN_CACHE = {"ts": 0.0, "gen": -1, "data": None}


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
    with _NEG_THUMB_LOCK:
        neg_ts = _NEG_THUMB_CACHE.get(key)
        if neg_ts and (time.monotonic() - neg_ts) < 300.0:
            return None, None

    with _thumb_sem:
        if os.path.isfile(webp_path):
            return webp_path, "image/webp"
        if os.path.isfile(jpg_path):
            return jpg_path, "image/jpeg"
        if is_video:
            tmp_frame = os.path.join(THUMB_DIR, f".frame_{key}_{threading.get_ident()}.jpg")
            tmp_webp = webp_path + f".{threading.get_ident()}.tmp"
            try:
                if not extract_video_frame(full_path, tmp_frame):
                    with _NEG_THUMB_LOCK:
                        _NEG_THUMB_CACHE[key] = time.monotonic()
                        if len(_NEG_THUMB_CACHE) > 2048:
                            _NEG_THUMB_CACHE.clear()
                    return None, None
                if HAS_PIL:
                    with Image.open(tmp_frame) as im:
                        if im.mode not in ("RGB", "L"):
                            im = im.convert("RGB")
                        im.save(tmp_webp, format="WEBP", quality=76, method=4)
                        os.replace(tmp_webp, webp_path)
                    os.remove(tmp_frame)
                    return webp_path, "image/webp"
                os.replace(tmp_frame, jpg_path)
                return jpg_path, "image/jpeg"
            except Exception:
                if os.path.exists(tmp_webp):
                    try:
                        os.remove(tmp_webp)
                    except OSError:
                        pass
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


def _videos_with_subtitles(dir_files, dir_subdirs):
    videos = {}
    subtitles = []
    for f in dir_files:
        if f.startswith("."):
            continue
        stem, ext = os.path.splitext(f)
        ext = ext.lower()
        if ext in SUBTITLE_EXTS:
            subtitles.append(stem.lower())
        elif ext in VIDEO_EXTS:
            videos[f] = stem.lower()
    if (subtitles and len(videos) == 1) or any(d.lower() in SUBTITLE_DIR_NAMES for d in dir_subdirs):
        return set(videos)
    stems = set(videos.values())
    matches = stems.intersection(subtitles)
    for sub in subtitles:
        for index, char in enumerate(sub):
            if char in _SUB_SEP_CHARS and sub[:index] in stems:
                matches.add(sub[:index])
    return {name for name, stem in videos.items() if stem in matches}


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
    text = re.sub(r"\{\\[^}]*\}", "", text)
    text = re.sub(r"</?font[^>]*>", "", text, flags=re.I)
    return text.strip()


def _clean_ass_text(text: str) -> str:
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
                    if e_sec + offset_sec <= 0:
                        if out and out[-1].strip() and not out[-1].startswith("WEBVTT"):
                            out.pop()
                        while i < len(lines) and lines[i].strip():
                            i += 1
                        continue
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


def _media_path(full, root, prefix=""):
    # os.walk does not follow directory symlinks. Only linked files need remapping.
    if os.path.islink(full):
        return to_rel_path(full)
    return prefix.rstrip("/") + "/" + os.path.relpath(full, root).replace(os.sep, "/")


def scan_media(force: bool = False):
    cur_gen = file_generation()
    now_m = time.monotonic()
    if not force:
        with _MEDIA_SCAN_LOCK:
            if (
                _MEDIA_SCAN_CACHE["data"] is not None
                and _MEDIA_SCAN_CACHE["gen"] == cur_gen
                and (now_m - _MEDIA_SCAN_CACHE["ts"]) < 60.0
            ):
                return _MEDIA_SCAN_CACHE["data"]

    videos = []
    photos = []
    exp_ts = int(time.time()) + 86400
    photos_root = os.path.realpath(os.path.join(NAS_ROOT, "Photos"))
    comics_root = os.path.realpath(COMICS_ROOT)

    # 1. Single-pass scan for videos across NAS + photos inside /Photos (eliminates double os.walk)
    for root, dirs, files in os.walk(NAS_ROOT):
        real_root = os.path.realpath(root)
        if real_root == comics_root or real_root.startswith(comics_root + os.sep):
            dirs[:] = []
            continue
        dirs[:] = [
            d for d in dirs
            if not d.startswith(".") and os.path.realpath(os.path.join(root, d)) != comics_root
        ]
        in_photos = (real_root == photos_root or real_root.startswith(photos_root + os.sep))
        with_subs = _videos_with_subtitles(files, dirs)
        for fn in files:
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            is_vid = ext in VIDEO_EXTS
            is_img = in_photos and (ext in IMAGE_EXTS)
            if not is_vid and not is_img:
                continue
            full = os.path.join(root, fn)
            try:
                st = os.stat(full)
            except OSError:
                continue
            if is_vid:
                rel = _media_path(full, NAS_ROOT)
                parts = rel.strip("/").split("/")
                folder = parts[0] if len(parts) > 1 else "根目录"
                videos.append({
                    "name": fn,
                    "path": rel,
                    "folder": folder,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": ext.lstrip("."),
                    "has_sub": fn in with_subs,
                })
            else:
                rel = _media_path(full, photos_root, "/Photos")
                sub_rel = os.path.relpath(real_root, photos_root)
                folder = "Photos" if sub_rel == "." else sub_rel.replace(os.sep, "/")
                photos.append({
                    "name": fn,
                    "path": rel,
                    "folder": folder,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": ext.lstrip("."),
                })

    # 2. Also scan videos & photos on external SD card (excluding Comics/Games folders)
    sd = detect_external_sd()
    if sd and os.path.isdir(sd["root_path"]):
        sd_root = os.path.realpath(sd["root_path"])
        skip_sd_dirs = {"comics", "games", "android"}
        for root, dirs, files in os.walk(sd_root):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in skip_sd_dirs]
            with_subs = _videos_with_subtitles(files, dirs)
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
                rel = _media_path(full, sd_root, "/SDCard")
                entry_obj = {
                    "name": fn,
                    "path": rel,
                    "folder": folder,
                    "size": st.st_size,
                    "mtime": int(st.st_mtime),
                    "ext": ext.lstrip("."),
                }
                if ext in VIDEO_EXTS:
                    entry_obj["has_sub"] = fn in with_subs
                    videos.append(entry_obj)
                else:
                    photos.append(entry_obj)

    videos.sort(key=lambda x: x["mtime"], reverse=True)
    photos.sort(key=lambda x: x["mtime"], reverse=True)
    result = {"videos": videos[:300], "photos": photos[:300]}
    for page in result.values():
        for item in page:
            item["token"] = make_media_token(item["path"], exp_ts)
    with _MEDIA_SCAN_LOCK:
        _MEDIA_SCAN_CACHE["ts"] = time.monotonic()
        _MEDIA_SCAN_CACHE["gen"] = cur_gen
        _MEDIA_SCAN_CACHE["data"] = result
    return result


# ================= Pure-Python EXIF Photo Timeline & Thumb Pre-Warming =================
_EXIF_READ_LIMIT = 65536
_EXIF_CACHE_MAX = 10000
_JPEG_EXTS = {".jpg", ".jpeg"}
_TIMELINE_IMAGE_EXTS = IMAGE_EXTS | {".heic", ".avif"}
_TIMELINE_SKIP_DIRS = {"backups", "thumbs", "clipboard_tmp", ".git", "__pycache__"}
_EXIF_DT_RE = re.compile(r"^(\d{4})[:\-/](\d{2})[:\-/](\d{2})\s+(\d{2}):(\d{2}):(\d{2})")

_exif_cache_lock = threading.Lock()
_exif_ts_cache: "OrderedDict[tuple[str, int, int], tuple[int, str]]" = OrderedDict()


def _parse_exif_datetime(raw_text: str):
    """Parse EXIF 'YYYY:MM:DD HH:MM:SS' into a positive unix timestamp int or None."""
    if not raw_text:
        return None
    s = raw_text.replace("\x00", "").strip()
    m = _EXIF_DT_RE.match(s)
    if not m:
        return None
    try:
        year, month, day, hour, minute, second = (int(g) for g in m.groups())
        if year < 1970 or year > 2100:
            return None
        ts = int(datetime(year, month, day, hour, minute, second).timestamp())
        return ts if ts >= 0 else None
    except (ValueError, OverflowError, OSError):
        return None


def _read_tiff_ascii(tiff: bytes, endian: str, typ: int, count: int, val_field_off: int):
    """Read an ASCII TIFF tag value from an EXIF TIFF block."""
    if typ != 2 or count <= 0 or count > 256:
        return None
    tlen = len(tiff)
    if val_field_off + 4 > tlen:
        return None
    if count <= 4:
        raw = tiff[val_field_off : val_field_off + count]
    else:
        data_off = struct.unpack_from(endian + "I", tiff, val_field_off)[0]
        if data_off >= tlen:
            return None
        raw = tiff[data_off : min(data_off + count, tlen)]
    return raw.split(b"\x00", 1)[0].decode("ascii", errors="ignore")


def _scan_ifd_dates(tiff: bytes, endian: str, ifd_off: int):
    """Scan a single TIFF IFD for EXIF date tags and ExifIFD pointer (0x8769)."""
    dates = {}
    exif_ifd_off = None
    tlen = len(tiff)
    if ifd_off < 0 or ifd_off + 2 > tlen:
        return dates, exif_ifd_off
    num_entries = struct.unpack_from(endian + "H", tiff, ifd_off)[0]
    num_entries = min(num_entries, 512)
    for idx in range(num_entries):
        ent_off = ifd_off + 2 + idx * 12
        if ent_off + 12 > tlen:
            break
        tag, typ, count = struct.unpack_from(endian + "HHI", tiff, ent_off)
        val_off = ent_off + 8
        if tag == 0x8769:
            if typ in (4, 9) and count >= 1:
                exif_ifd_off = struct.unpack_from(endian + "I", tiff, val_off)[0]
            elif typ == 3 and count == 1:
                exif_ifd_off = struct.unpack_from(endian + "H", tiff, val_off)[0]
        elif tag in (0x9003, 0x9004, 0x0132):
            raw_str = _read_tiff_ascii(tiff, endian, typ, count, val_off)
            ts = _parse_exif_datetime(raw_str)
            if ts is not None and tag not in dates:
                dates[tag] = ts
    return dates, exif_ifd_off


def _parse_tiff_exif_ts(tiff: bytes):
    """Parse a TIFF block (II little-endian or MM big-endian) for EXIF capture timestamp."""
    if len(tiff) < 8:
        return None
    byte_order = tiff[0:2]
    if byte_order == b"II":
        endian = "<"
    elif byte_order == b"MM":
        endian = ">"
    else:
        return None
    if struct.unpack_from(endian + "H", tiff, 2)[0] != 42:
        return None
    ifd0_off = struct.unpack_from(endian + "I", tiff, 4)[0]
    ifd0_dates, exif_ifd_off = _scan_ifd_dates(tiff, endian, ifd0_off)
    exif_dates = {}
    if exif_ifd_off is not None and exif_ifd_off != ifd0_off and 0 < exif_ifd_off < len(tiff):
        exif_dates, _ = _scan_ifd_dates(tiff, endian, exif_ifd_off)
    for candidate in (
        exif_dates.get(0x9003),  # DateTimeOriginal
        exif_dates.get(0x9004),  # DateTimeDigitized
        ifd0_dates.get(0x9003),
        ifd0_dates.get(0x9004),
        ifd0_dates.get(0x0132),  # DateTime
        exif_dates.get(0x0132),
    ):
        if candidate is not None:
            return candidate
    return None


def _extract_jpeg_exif_ts(abs_path: str):
    """Read at most first 64KB of a JPEG and walk APP1 'Exif\\0\\0' segments."""
    try:
        with open(abs_path, "rb") as f:
            data = f.read(_EXIF_READ_LIMIT)
    except OSError:
        return None
    n = len(data)
    if n < 4 or data[0:2] != b"\xff\xd8":
        return None
    pos = 2
    while pos + 1 < n:
        if data[pos] != 0xFF:
            break
        while pos < n and data[pos] == 0xFF:
            pos += 1
        if pos >= n:
            break
        marker = data[pos]
        pos += 1
        # EOI or SOS (entropy-coded scan data follows; no APP1 metadata after SOS)
        if marker in (0xD9, 0xDA):
            break
        # Standalone markers without a length payload
        if marker in (0xD8, 0x01) or (0xD0 <= marker <= 0xD7):
            continue
        if pos + 2 > n:
            break
        seg_len = struct.unpack_from(">H", data, pos)[0]
        if seg_len < 2:
            break
        seg_start = pos + 2
        seg_end = pos + seg_len
        if marker == 0xE1 and seg_start + 6 <= n and data[seg_start : seg_start + 6] == b"Exif\x00\x00":
            tiff = data[seg_start + 6 : min(seg_end, n)]
            ts = _parse_tiff_exif_ts(tiff)
            if ts is not None:
                return ts
        if seg_end > n:
            break
        pos = seg_end
    return None


def extract_photo_taken_ts(abs_path: str, _stat=None):
    """Extract capture timestamp for a photo, returning (unix_ts, 'exif' | 'mtime').

    Reads at most 64KB of JPEG APP1/EXIF headers in pure Python with LRU caching
    keyed by (abs_path, size, mtime_ns) and clean fallback to file st_mtime.
    """
    try:
        st = _stat if _stat is not None else os.stat(abs_path)
    except OSError:
        return 0, "mtime"

    cache_key = (abs_path, st.st_size, st.st_mtime_ns)
    with _exif_cache_lock:
        cached = _exif_ts_cache.get(cache_key)
        if cached is not None:
            _exif_ts_cache.move_to_end(cache_key)
            return cached

    ext = os.path.splitext(abs_path)[1].lower()
    exif_ts = _extract_jpeg_exif_ts(abs_path) if ext in _JPEG_EXTS else None
    if exif_ts is not None:
        result = (exif_ts, "exif")
    else:
        result = (int(st.st_mtime), "mtime")

    with _exif_cache_lock:
        _exif_ts_cache[cache_key] = result
        _exif_ts_cache.move_to_end(cache_key)
        while len(_exif_ts_cache) > _EXIF_CACHE_MAX:
            _exif_ts_cache.popitem(last=False)
    return result


def _resolve_dir_in_root(nas_root: str, rel_dir: str = ""):
    """Safely resolve rel_dir inside nas_root, never allowing escape outside root."""
    root_real = os.path.realpath(nas_root or NAS_ROOT)
    raw = (rel_dir or "").replace("\\", "/").strip()
    if ".." in [seg for seg in raw.split("/") if seg]:
        raise ValueError("Invalid path")
    if root_real == os.path.realpath(NAS_ROOT):
        target = safe_nas_path(raw or "/")
        canon_dir = to_rel_path(target)
        return root_real, target, canon_dir
    norm = posixpath.normpath("/" + (raw or "/")).lstrip("/")
    target = os.path.realpath(os.path.join(root_real, norm)) if norm else root_real
    if target != root_real and not target.startswith(root_real + os.sep):
        raise ValueError("Invalid path")
    rel = os.path.relpath(target, root_real)
    canon_dir = "/" if rel == "." else "/" + rel.replace(os.sep, "/")
    return root_real, target, canon_dir


def _has_cached_thumb(full_path: str, st=None) -> bool:
    """Return True if a cached WebP or JPEG thumbnail already exists on disk."""
    try:
        st_obj = st if st is not None else os.stat(full_path)
    except OSError:
        return False
    key = hashlib.sha1(f"{full_path}:{st_obj.st_mtime_ns}:{st_obj.st_size}".encode("utf-8")).hexdigest()
    return (
        os.path.isfile(os.path.join(THUMB_DIR, f"{key}.webp"))
        or os.path.isfile(os.path.join(THUMB_DIR, f"{key}.jpg"))
    )


_timeline_lock = threading.Lock()
_timeline_cache: "OrderedDict[tuple, tuple[float, list]]" = OrderedDict()
_TIMELINE_CACHE_MAX = 4


def get_photo_timeline(nas_root: str = None, rel_dir: str = "", limit: int = 200, offset: int = 0,
                       *, query: str = "", refresh: bool = False) -> dict:
    """Walk image files under nas_root/rel_dir and group them into descending YYYY-MM-DD timeline buckets."""
    root_real, target_dir, canon_dir = _resolve_dir_in_root(nas_root or NAS_ROOT, rel_dir)
    limit = max(1, min(int(limit), 1000))
    offset = max(0, int(offset))

    if not os.path.isdir(target_dir):
        return {
            "ok": True,
            "dir": canon_dir,
            "total": 0,
            "offset": offset,
            "limit": limit,
            "has_more": False,
            "groups": [],
        }

    try:
        dir_mtime_ns = os.stat(target_dir).st_mtime_ns
    except OSError:
        dir_mtime_ns = 0
    key = (root_real, target_dir, file_generation(), dir_mtime_ns)
    items = None
    now = time.monotonic()
    with _timeline_lock:
        if not refresh and key in _timeline_cache:
            exp, cached_items = _timeline_cache[key]
            if now < exp:
                _timeline_cache.move_to_end(key)
                items = cached_items
            else:
                _timeline_cache.pop(key, None)
    if items is None:
        items = _scan_timeline(canon_dir, target_dir)
        if len(items) <= 50000:
            with _timeline_lock:
                _timeline_cache[key] = (time.monotonic() + 45.0, items)
                _timeline_cache.move_to_end(key)
                while len(_timeline_cache) > _TIMELINE_CACHE_MAX:
                    _timeline_cache.popitem(last=False)
    needle = query.strip().casefold()
    if needle:
        items = [item for item in items if needle in item[1].casefold()]
    return _timeline_page(items, canon_dir, limit, offset)


def _scan_timeline(canon_dir, target_real):
    items = []
    for root, dirs, files in os.walk(target_real):
        dirs[:] = [
            d for d in dirs
            if not d.startswith(".") and d.lower() not in _TIMELINE_SKIP_DIRS
        ]
        for fn in files:
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in _TIMELINE_IMAGE_EXTS:
                continue
            full = os.path.join(root, fn)
            if os.path.islink(full):
                full = os.path.realpath(full)
                if not full.startswith(target_real + os.sep):
                    continue
            try:
                st = os.stat(full)
            except OSError:
                continue
            taken_ts, date_source = extract_photo_taken_ts(full, _stat=st)
            rel_path = posixpath.join(canon_dir, os.path.relpath(full, target_real))
            items.append((taken_ts, fn, rel_path, st.st_size, int(st.st_mtime), date_source))

    items.sort(key=lambda x: (-x[0], x[1].lower(), x[2].lower()))
    return items


def _timeline_page(items, canon_dir, limit, offset):
    total = len(items)
    page = items[offset : offset + limit]
    has_more = (offset + len(page)) < total

    buckets = {}
    for taken_ts, fn, rel_path, size, mtime_int, date_source in page:
        try:
            dt = datetime.fromtimestamp(taken_ts)
            date_str = dt.strftime("%Y-%m-%d")
            month_str = dt.strftime("%Y-%m")
        except (ValueError, OverflowError, OSError):
            date_str = "1970-01-01"
            month_str = "1970-01"
        enc = quote(rel_path, safe="")
        item_obj = {
            "name": fn,
            "path": rel_path,
            "size": size,
            "taken_ts": taken_ts,
            "date_source": date_source,
            "thumb_url": f"/api/files/thumb?path={enc}&v={mtime_int}",
            "raw_url": f"/api/files/raw?path={enc}",
        }
        grp = buckets.get(date_str)
        if grp is None:
            grp = {"date": date_str, "month": month_str, "count": 0, "items": []}
            buckets[date_str] = grp
        grp["items"].append(item_obj)
        grp["count"] += 1

    return {
        "ok": True,
        "dir": canon_dir,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": has_more,
        "groups": list(buckets.values()),
    }


class ThumbWarmQueue:
    """Gentle, single-threaded lazy daemon queue for pre-warming photo thumbnails."""

    def __init__(self, sleep_sec: float = 0.06, max_per_enqueue: int = 500):
        self._sleep_sec = float(sleep_sec)
        self._max_per_enqueue = int(max_per_enqueue)
        self._lock = threading.Lock()
        self._queue: "deque[str]" = deque()
        self._queued_set: "set[str]" = set()
        self._worker = None
        self._running = False
        self._processed = 0
        self._skipped = 0
        self._errors = 0
        self._last_dir = ""

    def enqueue(self, nas_root: str = None, rel_dir: str = "") -> dict:
        _, target_dir, canon_dir = _resolve_dir_in_root(nas_root or NAS_ROOT, rel_dir)
        to_enqueue = []
        already_cached = 0

        if os.path.isdir(target_dir):
            target_real = os.path.realpath(target_dir)
            for root, dirs, files in os.walk(target_real):
                dirs[:] = [
                    d for d in dirs
                    if not d.startswith(".") and d.lower() not in _TIMELINE_SKIP_DIRS
                ]
                for fn in files:
                    if fn.startswith("."):
                        continue
                    ext = os.path.splitext(fn)[1].lower()
                    if ext not in _TIMELINE_IMAGE_EXTS:
                        continue
                    full = os.path.join(root, fn)
                    if os.path.islink(full):
                        real_f = os.path.realpath(full)
                        if real_f != target_real and not real_f.startswith(target_real + os.sep):
                            continue
                    try:
                        st = os.stat(full)
                    except OSError:
                        continue
                    if _has_cached_thumb(full, st=st):
                        already_cached += 1
                        continue
                    to_enqueue.append(full)
                    if len(to_enqueue) >= self._max_per_enqueue:
                        break
                if len(to_enqueue) >= self._max_per_enqueue:
                    break

        added = 0
        with self._lock:
            self._last_dir = canon_dir
            self._skipped += already_cached
            for path in to_enqueue:
                if path not in self._queued_set:
                    self._queue.append(path)
                    self._queued_set.add(path)
                    added += 1
            if self._queue and not self._running:
                self._running = True
                worker = threading.Thread(
                    target=self._run_worker,
                    name="novanas-thumb-warm",
                    daemon=True,
                )
                self._worker = worker
                worker.start()
            snap = self._snapshot_locked()
        snap["enqueued"] = added
        return snap

    def _run_worker(self):
        while True:
            with self._lock:
                if not self._queue:
                    self._running = False
                    self._worker = None
                    return
                full_path = self._queue.popleft()
                self._queued_set.discard(full_path)

            generated = False
            try:
                if not os.path.isfile(full_path) or _has_cached_thumb(full_path) or not HAS_PIL:
                    with self._lock:
                        self._skipped += 1
                else:
                    thumb_path, _ = get_or_create_thumb(full_path)
                    generated = True
                    with self._lock:
                        if thumb_path:
                            self._processed += 1
                        else:
                            self._errors += 1
            except Exception:
                with self._lock:
                    self._errors += 1

            if generated and self._sleep_sec > 0:
                time.sleep(self._sleep_sec)

    def _snapshot_locked(self) -> dict:
        return {
            "ok": True,
            "running": self._running,
            "queued": len(self._queue),
            "processed": self._processed,
            "skipped": self._skipped,
            "errors": self._errors,
            "last_dir": self._last_dir,
        }

    def status(self) -> dict:
        with self._lock:
            return self._snapshot_locked()


_thumb_warm_queue = ThumbWarmQueue()


def enqueue_thumb_warm(nas_root: str = None, rel_dir: str = "") -> dict:
    """Enqueue photos in rel_dir for gentle background thumbnail pre-warming."""
    return _thumb_warm_queue.enqueue(nas_root or NAS_ROOT, rel_dir=rel_dir)


def get_thumb_warm_status() -> dict:
    """Return current status of the background thumbnail pre-warming queue."""
    return _thumb_warm_queue.status()
