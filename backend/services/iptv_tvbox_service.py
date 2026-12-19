"""IPTV M3U playlist/stream engine and TVBox config/VOD/photo-slideshow builders."""

import hashlib
import os
import re
import shutil
import ssl
import subprocess
import threading
import time
import urllib.request
from urllib.parse import quote, urljoin

from ..core.config import (
    DATA_DIR,
    IPTV_CONFIG_PATH,
    IPTV_FAVS_PATH,
    THUMB_DIR,
    Image,
    ImageOps,
)
from ..core.storage import (
    _format_size_short,
    _natural_sort_key,
    load_json_file,
    save_json_file,
)
from .comics_service import load_pica_config
from .media_service import scan_media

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
    channels_map = {}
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


_m3u_parsed_cache = {}


def _parse_m3u_cached(cache_file: str):
    try:
        st = os.stat(cache_file)
    except OSError:
        return None
    hit = _m3u_parsed_cache.get(cache_file)
    if hit and hit[0] == st.st_mtime_ns and hit[1] == st.st_size:
        return hit[2]
    with open(cache_file, encoding="utf-8", errors="replace") as f:
        parsed = parse_m3u_channels(f.read())["channels"]
    _m3u_parsed_cache[cache_file] = (st.st_mtime_ns, st.st_size, parsed)
    return parsed


def favorite_channels():
    ids = load_json_file(IPTV_FAVS_PATH, [])
    if not ids:
        return []
    active = load_iptv_config().get("active_source") or "vbskycn_v4"
    found = {}
    missing = set(ids)
    sources = [s["id"] for s in IPTV_BUILTIN_SOURCES] + ["custom"]
    for sid in sorted(sources, key=lambda src: src != active):
        channels = _parse_m3u_cached(os.path.join(DATA_DIR, f"iptv_cache_{sid}.m3u"))
        if channels is None:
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

    cache_file = os.path.join(DATA_DIR, f"iptv_cache_{re.sub(r'[^a-zA-Z0-9_-]', '_', sid)}.m3u")
    if not force_refresh and os.path.isfile(cache_file):
        age = time.time() - os.path.getmtime(cache_file)
        if age < 6 * 3600 and os.path.getsize(cache_file) > 100:
            with open(cache_file, "r", encoding="utf-8", errors="replace") as f:
                return sid, f.read()

    text = _fetch_m3u_text(url)
    import threading
    tmp = f"{cache_file}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, cache_file)
    _m3u_parsed_cache.pop(cache_file, None)
    return sid, text


def rewrite_m3u8_content(text: str, base_url: str) -> bytes:
    out_lines = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            out_lines.append("")
            continue
        if s.startswith("#"):
            def _rep(m):
                abs_u = urljoin(base_url, m.group(1))
                return f'URI="/api/iptv/stream?url={quote(abs_u, safe="")}"'
            s = re.sub(r'URI="([^"]+)"', _rep, s)
            out_lines.append(s)
        else:
            abs_u = urljoin(base_url, s)
            out_lines.append(f"/api/iptv/stream?url={quote(abs_u, safe='')}")
    return ("\n".join(out_lines) + "\n").encode("utf-8")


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

    folder_names = sorted({v.get("folder") or "根目录" for v in videos}, key=_natural_sort_key)
    classes = [{"type_id": 1, "type_name": "全部视频"}]
    folder_to_tid = {}
    for idx, fname in enumerate(folder_names, start=2):
        folder_to_tid[fname] = idx
        classes.append({"type_id": idx, "type_name": fname})

    grouped = {}
    for v in videos:
        rel = (v.get("path") or "").strip("/")
        parts = [p for p in rel.split("/") if p]
        folder = v.get("folder") or "根目录"
        if len(parts) >= 3:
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

    def _album_name(rel_path: str) -> str:
        parts = [p for p in (rel_path or "").strip("/").split("/") if p]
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
