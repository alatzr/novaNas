#!/usr/bin/env python3
"""
NovaNAS Fun & Utility Suite:
1. Retro Cloud Gaming (/Games + EmulatorJS + Cloud Saves)
2. Wake-on-LAN (WOL Magic Packet sender + saved devices)
3. Private Music Station (/Music + LRC lyrics + cover discovery)
4. yt-dlp Media Downloader (Video MP4 -> /Movies, Audio MP3 -> /Music)
"""
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from urllib.parse import quote

GAME_EXT_CORE = {
    ".gba": "gba",
    ".gbc": "gb",
    ".gb": "gb",
    ".nes": "nes",
    ".fc": "nes",
    ".sfc": "snes",
    ".smc": "snes",
    ".nds": "nds",
    ".n64": "n64",
    ".z64": "n64",
    ".v64": "n64",
    ".md": "segaMD",
    ".gen": "segaMD",
    ".sms": "segaMS",
    ".gg": "segaGG",
    ".pce": "pce",
    ".a26": "atari2600",
    ".cso": "psp",
    ".iso": "psp",
    ".pbp": "psx",
    ".psx": "psx",
    ".chd": "psx",
}

FOLDER_CORE_HINTS = {
    "psp": "psp",
    "ps1": "psx",
    "psx": "psx",
    "arcade": "arcade",
    "mame": "arcade",
    "fba": "arcade",
    "nds": "nds",
    "gba": "gba",
    "nes": "nes",
    "snes": "snes",
    "sfc": "snes",
    "n64": "n64",
    "md": "segaMD",
}

MUSIC_EXTS = {".mp3", ".flac", ".m4a", ".wav", ".ogg", ".aac", ".opus"}
COVER_NAMES = ("cover.jpg", "cover.png", "cover.webp", "folder.jpg", "folder.png", "front.jpg")

_wol_lock = threading.Lock()
_yt_lock = threading.Lock()
_yt_tasks = []


def _load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _save_json(path: str, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# ================= 1. Retro Games & Cloud Saves =================
def scan_games(nas_root: str) -> list:
    games_root = os.path.join(nas_root, "Games")
    saves_root = os.path.join(games_root, ".saves")
    os.makedirs(saves_root, exist_ok=True)
    items = []
    for root, dirs, files in os.walk(games_root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for fn in sorted(files, key=lambda x: x.lower()):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            folder_hint = FOLDER_CORE_HINTS.get(os.path.basename(root).lower(), "")
            core = GAME_EXT_CORE.get(ext)
            if ext == ".zip" and folder_hint == "arcade":
                core = "arcade"
            elif ext in (".iso", ".bin", ".chd") and folder_hint in ("psp", "psx"):
                core = folder_hint
            if not core:
                continue
            full = os.path.join(root, fn)
            rel = "/" + os.path.relpath(full, nas_root).replace("\\", "/")
            gid = hashlib.md5(rel.encode("utf-8")).hexdigest()[:12]
            save_path = os.path.join(saves_root, f"{gid}.state")
            has_save = os.path.isfile(save_path) and os.path.getsize(save_path) > 0
            save_mtime = int(os.path.getmtime(save_path)) if has_save else 0
            try:
                sz = os.path.getsize(full)
            except OSError:
                sz = 0
            # Check optional cover image next to ROM
            base_no_ext = os.path.splitext(full)[0]
            cover = ""
            for cext in (".jpg", ".png", ".webp"):
                if os.path.isfile(base_no_ext + cext):
                    cover_rel = "/" + os.path.relpath(base_no_ext + cext, nas_root).replace("\\", "/")
                    cover = f"/api/files/thumb?path={quote(cover_rel, safe='')}"
                    break
            items.append({
                "id": gid,
                "name": os.path.splitext(fn)[0],
                "filename": fn,
                "path": rel,
                "core": core,
                "ext": ext.lstrip(".").upper(),
                "size": sz,
                "cover": cover,
                "has_save": has_save,
                "save_mtime": save_mtime,
            })
    return items


def get_game_save_path(nas_root: str, game_id: str) -> str:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", game_id or "")[:32]
    saves_root = os.path.join(nas_root, "Games", ".saves")
    os.makedirs(saves_root, exist_ok=True)
    return os.path.join(saves_root, f"{safe_id}.state")


# ================= 2. Wake-on-LAN (WOL) =================
def _wol_path(base_dir: str) -> str:
    return os.path.join(base_dir, "wol_devices.json")


def list_wol_devices(base_dir: str) -> list:
    return _load_json(_wol_path(base_dir), [])


def normalize_mac(mac: str) -> str:
    clean = re.sub(r"[^0-9a-fA-F]", "", (mac or "").strip())
    if len(clean) != 12:
        raise ValueError("MAC 地址格式无效，应为 12 位十六进制（如 AA:BB:CC:DD:EE:FF）")
    return ":".join(clean[i : i + 2].upper() for i in range(0, 12, 2))


def save_wol_device(base_dir: str, name: str, mac: str, broadcast: str = "255.255.255.255") -> list:
    norm_mac = normalize_mac(mac)
    dev_name = (name or norm_mac).strip()[:50]
    bcast = (broadcast or "255.255.255.255").strip()
    with _wol_lock:
        devs = list_wol_devices(base_dir)
        devs.insert(0, {
            "id": f"wol_{int(time.time() * 1000)}",
            "name": dev_name,
            "mac": norm_mac,
            "broadcast": bcast,
            "last_wake": 0,
        })
        _save_json(_wol_path(base_dir), devs[:20])
    return list_wol_devices(base_dir)


def delete_wol_device(base_dir: str, dev_id: str) -> list:
    with _wol_lock:
        devs = [d for d in list_wol_devices(base_dir) if d.get("id") != dev_id]
        _save_json(_wol_path(base_dir), devs)
    return devs


def send_wol_packet(mac: str, broadcast: str = "255.255.255.255", lan_ip: str = "") -> dict:
    norm_mac = normalize_mac(mac)
    mac_bytes = bytes.fromhex(norm_mac.replace(":", ""))
    packet = b"\xff" * 6 + mac_bytes * 16

    targets = []
    if broadcast:
        targets.append(broadcast.strip())
    if "255.255.255.255" not in targets:
        targets.append("255.255.255.255")
    if lan_ip and lan_ip.count(".") == 3:
        sub_bcast = ".".join(lan_ip.split(".")[:3]) + ".255"
        if sub_bcast not in targets:
            targets.append(sub_bcast)

    sent_to = []
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for tgt in targets:
            for port in (9, 7):
                try:
                    sock.sendto(packet, (tgt, port))
                    if tgt not in sent_to:
                        sent_to.append(tgt)
                except OSError:
                    pass
    finally:
        sock.close()
    return {"ok": True, "mac": norm_mac, "sent_to": sent_to}


def wake_wol_device(base_dir: str, dev_id: str = "", mac: str = "", lan_ip: str = "") -> dict:
    target_mac = mac
    target_bcast = "255.255.255.255"
    target_name = mac
    if dev_id:
        devs = list_wol_devices(base_dir)
        found = next((d for d in devs if d.get("id") == dev_id or d.get("name") == dev_id), None)
        if not found:
            raise ValueError(f"未找到设备：{dev_id}")
        target_mac = found["mac"]
        target_bcast = found.get("broadcast") or "255.255.255.255"
        target_name = found.get("name") or target_mac
    res = send_wol_packet(target_mac, target_bcast, lan_ip=lan_ip)
    if dev_id:
        with _wol_lock:
            devs = list_wol_devices(base_dir)
            for d in devs:
                if d.get("id") == dev_id or d.get("name") == dev_id:
                    d["last_wake"] = int(time.time())
            _save_json(_wol_path(base_dir), devs)
    res["name"] = target_name
    return res


# ================= 3. Private Music Station =================
def scan_music(nas_root: str) -> list:
    music_root = os.path.join(nas_root, "Music")
    os.makedirs(music_root, exist_ok=True)
    tracks = []
    for root, dirs, files in os.walk(music_root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        folder_cover = ""
        files_lower = {f.lower(): f for f in files}
        for cname in COVER_NAMES:
            if cname in files_lower:
                crel = "/" + os.path.relpath(os.path.join(root, files_lower[cname]), nas_root).replace("\\", "/")
                folder_cover = f"/api/files/thumb?path={quote(crel, safe='')}"
                break

        for fn in sorted(files, key=lambda x: x.lower()):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in MUSIC_EXTS:
                continue
            full = os.path.join(root, fn)
            rel = "/" + os.path.relpath(full, nas_root).replace("\\", "/")
            stem = os.path.splitext(fn)[0]
            # Parse "Artist - Title" if present
            if " - " in stem:
                artist, title = [x.strip() for x in stem.split(" - ", 1)]
            else:
                artist, title = (os.path.basename(root) if root != music_root else "本地音乐"), stem
            # Check matching .lrc
            lrc_path = os.path.splitext(full)[0] + ".lrc"
            lrc_rel = ("/" + os.path.relpath(lrc_path, nas_root).replace("\\", "/")) if os.path.isfile(lrc_path) else ""
            # Check matching image cover
            cover = folder_cover
            for cext in (".jpg", ".png", ".webp"):
                cp = os.path.splitext(full)[0] + cext
                if os.path.isfile(cp):
                    crel = "/" + os.path.relpath(cp, nas_root).replace("\\", "/")
                    cover = f"/api/files/thumb?path={quote(crel, safe='')}"
                    break
            try:
                st = os.stat(full)
                sz, mtime = st.st_size, int(st.st_mtime)
            except OSError:
                sz, mtime = 0, 0
            tracks.append({
                "id": hashlib.md5(rel.encode("utf-8")).hexdigest()[:12],
                "title": title,
                "artist": artist,
                "album": os.path.basename(root) if root != music_root else "默认歌单",
                "path": rel,
                "ext": ext.lstrip(".").upper(),
                "size": sz,
                "mtime": mtime,
                "cover": cover,
                "lrc": lrc_rel,
            })
    tracks.sort(key=lambda x: x["mtime"], reverse=True)
    return tracks


def parse_lrc_file(full_path: str) -> list:
    if not os.path.isfile(full_path):
        return []
    raw = ""
    for enc in ("utf-8", "gb18030", "utf-16"):
        try:
            raw = open(full_path, encoding=enc).read()
            break
        except Exception:
            continue
    lines = []
    pat = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")
    for row in raw.splitlines():
        tags = pat.findall(row)
        text = pat.sub("", row).strip()
        if not tags or not text:
            continue
        for mm, ss in tags:
            sec = int(mm) * 60 + float(ss)
            lines.append({"time": round(sec, 2), "text": text})
    lines.sort(key=lambda x: x["time"])
    return lines


# ================= 4. yt-dlp Online Video/Audio Downloader =================
def list_ytdlp_tasks() -> list:
    with _yt_lock:
        return list(_yt_tasks[:30])


OVERSEAS_DOMAINS = (
    "youtube.com", "youtu.be", "x.com", "twitter.com",
    "instagram.com", "tiktok.com", "twitch.tv", "reddit.com", "vimeo.com",
)


def _ytdlp_cookies_path(base_dir: str) -> str:
    return os.path.join(base_dir, "ytdlp_cookies.txt")


def get_ytdlp_cookies_info(base_dir: str) -> dict:
    p = _ytdlp_cookies_path(base_dir)
    if os.path.isfile(p) and os.path.getsize(p) > 0:
        lines = [l for l in open(p, encoding="utf-8", errors="ignore").read().splitlines() if l.strip() and not l.startswith("#")]
        return {"has_cookies": True, "count": len(lines)}
    return {"has_cookies": False, "count": 0}


def save_ytdlp_cookies(base_dir: str, content: str) -> dict:
    p = _ytdlp_cookies_path(base_dir)
    txt = (content or "").strip()
    if not txt:
        if os.path.isfile(p):
            os.remove(p)
        return {"has_cookies": False, "count": 0}
    with open(p, "w", encoding="utf-8") as f:
        f.write(txt + "\n")
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return get_ytdlp_cookies_info(base_dir)


def _load_douyin_cookies(cookies_file: str) -> dict:
    cookies = {}
    if not cookies_file or not os.path.isfile(cookies_file):
        return cookies
    try:
        with open(cookies_file, "r", encoding="utf-8", errors="ignore") as f:
            for raw in f:
                line = raw.rstrip("\r\n")
                if not line:
                    continue
                if line.startswith("#HttpOnly_"):
                    line = line[len("#HttpOnly_"):]
                elif line.startswith("#"):
                    continue
                parts = line.split("\t")
                if len(parts) >= 7 and "douyin" in parts[0].lower():
                    cookies[parts[5]] = parts[6]
    except Exception:
        pass
    return cookies


def _download_douyin_native(target_url: str, out_dir: str, is_audio: bool, cookies_file: str, task: dict) -> None:
    from curl_cffi import requests as creq

    ua_ios = (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1"
    )
    cookies = _load_douyin_cookies(cookies_file)

    # 1. Resolve short link (v.douyin.com) if needed to obtain numeric aweme_id
    m_vid = re.search(r"/(?:video|note)/(\d{15,22})", target_url)
    if not m_vid:
        task["progress"] = "正在解析抖音短链..."
        r_red = creq.get(target_url, headers={"User-Agent": ua_ios}, allow_redirects=True, timeout=20)
        m_vid = re.search(r"/(?:video|note)/(\d{15,22})", r_red.url) or re.search(r"modal_id=(\d{15,22})", r_red.url)
    if not m_vid:
        raise RuntimeError("无法从抖音链接中提取视频 ID")
    vid = m_vid.group(1)

    # 2. Fetch iesdouyin mobile share page with Douyin cookies
    task["progress"] = f"正在获取抖音视频信息 ({vid})..."
    share_url = f"https://www.iesdouyin.com/share/video/{vid}/"
    r_page = creq.get(share_url, cookies=cookies, headers={"User-Agent": ua_ios}, timeout=20)
    m_data = re.search(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})</script>", r_page.text, re.S)
    if not m_data:
        raise RuntimeError("未获取到抖音页面数据，请检查抖音 Cookies 是否有效")

    data = json.loads(m_data.group(1))
    item = None
    for v in (data.get("loaderData") or {}).values():
        if isinstance(v, dict) and "videoInfoRes" in v:
            items = (v.get("videoInfoRes") or {}).get("item_list") or []
            if items:
                item = items[0]
                break
    if not item:
        raise RuntimeError("抖音未返回视频详情，可能需要更新抖音 Cookies")

    author = (item.get("author") or {}).get("nickname") or "douyin"
    desc = (item.get("desc") or "").strip().replace("\n", " ")
    safe_base = re.sub(r'[\\/:*?"<>|\r\n]+', "_", f"{author}_{desc}" if desc else f"{author}_{vid}").strip(" ._")
    if len(safe_base) > 80:
        safe_base = safe_base[:80].rstrip(" ._")
    if not safe_base:
        safe_base = f"douyin_{vid}"

    urls = ((item.get("video") or {}).get("play_addr") or {}).get("url_list") or []
    if not urls:
        raise RuntimeError("未找到抖音视频播放地址（可能是图文笔记而非视频）")
    play_url = urls[0].replace("/playwm/", "/play/")

    mp4_name = f"{safe_base}_{vid[-6:]}.mp4"
    mp4_path = os.path.join(out_dir, mp4_name)
    task["title"] = mp4_name
    task["progress"] = "开始下载高清无水印视频..."

    r_dl = creq.get(play_url, headers={"User-Agent": ua_ios, "Referer": "https://www.iesdouyin.com/"}, allow_redirects=True, stream=True, timeout=60)
    if r_dl.status_code >= 400:
        raise RuntimeError(f"抖音视频流下载失败: HTTP {r_dl.status_code}")

    total = int(r_dl.headers.get("content-length") or 0)
    downloaded = 0
    tmp_path = mp4_path + ".part"
    with open(tmp_path, "wb") as f:
        for chunk in r_dl.iter_content(chunk_size=131072):
            if not chunk:
                continue
            f.write(chunk)
            downloaded += len(chunk)
            if total > 0:
                pct = min(100.0, downloaded * 100.0 / total)
                task["progress"] = f"{pct:.1f}% ({downloaded / 1048576:.1f}/{total / 1048576:.1f} MB)"
            else:
                task["progress"] = f"已下载 {downloaded / 1048576:.1f} MB"
    os.replace(tmp_path, mp4_path)

    if is_audio:
        ffmpeg_bin = shutil.which("ffmpeg")
        if not ffmpeg_bin:
            raise RuntimeError("未找到 ffmpeg，无法转换为 MP3")
        task["progress"] = "正在提取 MP3 音频..."
        mp3_name = os.path.splitext(mp4_name)[0] + ".mp3"
        mp3_path = os.path.join(out_dir, mp3_name)
        proc = subprocess.run([ffmpeg_bin, "-y", "-i", mp4_path, "-vn", "-ab", "192k", mp3_path], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            raise RuntimeError("ffmpeg 提取音频失败")
        try:
            os.remove(mp4_path)
        except OSError:
            pass
        task["title"] = mp3_name

    task["status"] = "done"
    task["progress"] = "已完成（无水印高清），已保存到 " + task["output_dir"]


def start_ytdlp_download(nas_root: str, url: str, mode: str = "video", proxy_url: str = "", base_dir: str = "", default_proxy: str = "") -> dict:
    raw_text = (url or "").strip()
    m_url = re.search(r"https?://[^\s<>\"'\u4e00-\u9fff]+", raw_text)
    target_url = m_url.group(0).rstrip(".,;!?)]}，。！？") if m_url else raw_text
    if not target_url.startswith(("http://", "https://")):
        raise ValueError("未识别到有效的 http:// 或 https:// 链接")

    # Normalize Douyin desktop modal_id links -> /video/<id>, and reject homepage feed URLs with a clear hint
    is_douyin = ("douyin.com" in target_url.lower() or "iesdouyin.com" in target_url.lower())
    if is_douyin:
        m_mid = re.search(r"[?&]modal_id=(\d{15,22})", target_url)
        if m_mid:
            target_url = f"https://www.douyin.com/video/{m_mid.group(1)}"
        elif not re.search(r"v\.douyin\.com/|/video/\d+|/note/\d+|iesdouyin\.com/", target_url):
            raise ValueError("这是抖音首页/列表页链接，不含具体视频 ID。请点击视频右下角「分享 → 复制链接」（支持直接粘贴整段抖音分享文案）再下载。")

    # Auto-apply global proxy for overseas sites (YouTube / X / IG / TikTok etc.)
    effective_proxy = (proxy_url or "").strip()
    if not effective_proxy and default_proxy:
        low_u = target_url.lower()
        if any(dom in low_u for dom in OVERSEAS_DOMAINS):
            effective_proxy = default_proxy.strip()

    yt_bin = shutil.which("yt-dlp")
    if not yt_bin and not is_douyin:
        raise RuntimeError("手机尚未安装 yt-dlp")

    is_audio = (mode == "audio")
    out_dir = os.path.join(nas_root, "Music" if is_audio else "Movies")
    os.makedirs(out_dir, exist_ok=True)

    tid = f"yt_{int(time.time() * 1000)}"
    task = {
        "id": tid,
        "url": target_url,
        "mode": "audio" if is_audio else "video",
        "title": target_url[:60],
        "status": "running",
        "progress": "准备解析链接" + ("（已自动启用代理）..." if effective_proxy else "..."),
        "output_dir": "/Music" if is_audio else "/Movies",
        "error": "",
        "created": int(time.time()),
    }
    with _yt_lock:
        _yt_tasks.insert(0, task)
        del _yt_tasks[30:]

    cookies_file = _ytdlp_cookies_path(base_dir) if base_dir else ""

    def _worker():
        if is_douyin:
            try:
                _download_douyin_native(target_url, out_dir, is_audio, cookies_file, task)
            except Exception as e:
                task["status"] = "failed"
                task["error"] = str(e)[:240]
                task["progress"] = "下载失败"
            return

        out_tmpl = os.path.join(out_dir, "%(title).120s.%(ext)s")
        cmd = [
            yt_bin,
            "--no-playlist",
            "--newline",
            "--no-warnings",
            "--restrict-filenames",
            "-o", out_tmpl,
        ]
        if shutil.which("node"):
            cmd += ["--js-runtimes", "node", "--remote-components", "ejs:github"]
        if effective_proxy:
            cmd += ["--proxy", effective_proxy]
        if cookies_file and os.path.isfile(cookies_file) and os.path.getsize(cookies_file) > 0:
            cmd += ["--cookies", cookies_file]
        if is_audio:
            cmd += ["-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0"]
        else:
            cmd += [
                "-f", "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best",
                "--merge-output-format", "mp4",
            ]
        cmd.append(target_url)

        # Make sure ffmpeg is discoverable if needed (fallback to Termux/Alpine)
        env = os.environ.copy()
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
            last_line = ""
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                last_line = line
                if "[download] Destination:" in line:
                    fname = os.path.basename(line.split("Destination:", 1)[1].strip())
                    task["title"] = fname
                elif "[download]" in line and "%" in line:
                    task["progress"] = line.replace("[download]", "").strip()[:80]
                elif "[ExtractAudio]" in line or "[Merger]" in line:
                    task["progress"] = "正在封装/转码..."
            rc = proc.wait()
            if rc == 0:
                task["status"] = "done"
                task["progress"] = "已完成，已保存到 " + task["output_dir"]
            else:
                task["status"] = "failed"
                task["error"] = last_line[:240] or f"yt-dlp 退出码 {rc}"
                task["progress"] = "下载失败"
        except Exception as e:
            task["status"] = "failed"
            task["error"] = str(e)[:240]
            task["progress"] = "下载异常"

    threading.Thread(target=_worker, daemon=True).start()
    return task
