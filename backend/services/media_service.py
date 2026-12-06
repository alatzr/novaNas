"""Thumbnail generation, external subtitle discovery/WebVTT conversion, and media scanner."""

import hashlib
import os
import re
import shutil
import subprocess
import threading
import time

from ..core.auth import make_media_token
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
from ..core.storage import detect_external_sd, to_rel_path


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
