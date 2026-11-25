#!/usr/bin/env python3
"""
NovaNAS NetEase Cloud Music Client
Bridges NovaNAS to local @neteasecloudmusicapienhanced/api (127.0.0.1:3000)
Supports: QR Login, VIP Cookie persistence, Daily Recommend, User Playlists,
Cloud Search, Hi-Res/Lossless/320k Streaming Proxy, Synced Lyrics, and Save-to-NAS.
"""

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

NCM_API_BASE = os.environ.get("NCM_API_BASE", "http://127.0.0.1:3000").rstrip("/")

_url_cache = {}   # (song_id, level) -> (ts, info_dict)
_lrc_cache = {}   # song_id -> (ts, lrc_dict)
URL_CACHE_TTL = 600
LRC_CACHE_TTL = 1800


def _cookie_path(base_dir: str) -> str:
    return os.path.join(base_dir, "ncm_cookie.txt")


def load_cookie(base_dir: str) -> str:
    p = _cookie_path(base_dir)
    if os.path.isfile(p):
        try:
            return open(p, "r", encoding="utf-8", errors="ignore").read().strip()
        except Exception:
            pass
    return ""


def save_cookie(base_dir: str, cookie: str) -> None:
    p = _cookie_path(base_dir)
    c = (cookie or "").strip()
    if not c:
        if os.path.isfile(p):
            os.remove(p)
        return
    with open(p, "w", encoding="utf-8") as f:
        f.write(c)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def ncm_request(endpoint: str, params: dict = None, cookie: str = "", timeout: int = 15) -> dict:
    p = dict(params or {})
    ts = int(time.time() * 1000)
    p["timestamp"] = ts
    # Put timestamp in URL query string so NetEase API's apicache never serves stale responses (especially /login/qr/check!)
    sep = "&" if "?" in endpoint else "?"
    url = f"{NCM_API_BASE}{endpoint}{sep}timestamp={ts}"
    # Use POST form with cookie in body to avoid URL length limits
    if cookie:
        p["cookie"] = cookie
    data = urllib.parse.urlencode(p).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            return json.loads(raw)
        except Exception:
            raise RuntimeError(f"网易云 API HTTP {e.code}: {raw[:160]}")
    except Exception as e:
        raise RuntimeError(f"无法连接本地网易云 API 服务 (127.0.0.1:3000): {e}")


def parse_lrc_text(lrc_text: str) -> list:
    lines = []
    if not lrc_text:
        return lines
    pat = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
    for raw in lrc_text.splitlines():
        matches = list(pat.finditer(raw))
        if not matches:
            continue
        txt = pat.sub("", raw).strip()
        if not txt:
            continue
        for m in matches:
            mm = int(m.group(1))
            ss = int(m.group(2))
            ms_str = m.group(3) or "0"
            frac = int(ms_str) / (1000.0 if len(ms_str) == 3 else (100.0 if len(ms_str) == 2 else 10.0))
            lines.append({"time": round(mm * 60 + ss + frac, 3), "text": txt})
    lines.sort(key=lambda x: x["time"])
    return lines


def _norm_track(song: dict) -> dict:
    ar_list = song.get("ar") or song.get("artists") or []
    artists = " / ".join(a.get("name", "") for a in ar_list if a.get("name")) or "未知歌手"
    al = song.get("al") or song.get("album") or {}
    cover = (al.get("picUrl") or "").replace("http://", "https://")
    if cover and "?" not in cover:
        cover += "?param=200y200"
    fee = int(song.get("fee") or 0)
    return {
        "source": "netease",
        "ncm_id": str(song.get("id") or ""),
        "path": f"ncm:{song.get('id')}",
        "title": song.get("name") or "未知歌曲",
        "artist": artists,
        "album": al.get("name") or "",
        "cover": cover,
        "ext": "VIP" if fee == 1 else "网易云",
        "fee": fee,
        "lrc": True,
    }


def get_status(base_dir: str) -> dict:
    cookie = load_cookie(base_dir)
    try:
        res = ncm_request("/login/status", {}, cookie=cookie, timeout=8)
    except Exception as e:
        return {"service_up": False, "logged_in": False, "error": str(e)}
    data = res.get("data") or {}
    profile = data.get("profile") or {}
    account = data.get("account") or {}
    uid = profile.get("userId") or account.get("id")
    if uid and profile.get("nickname"):
        return {
            "service_up": True,
            "logged_in": True,
            "uid": uid,
            "nickname": profile.get("nickname") or "",
            "avatar": (profile.get("avatarUrl") or "").replace("http://", "https://"),
            "vip_type": int(profile.get("vipType") or account.get("vipType") or 0),
        }
    return {"service_up": True, "logged_in": False, "uid": None, "nickname": "", "avatar": "", "vip_type": 0}


def qr_create() -> dict:
    k_res = ncm_request("/login/qr/key", {})
    key = (k_res.get("data") or {}).get("unikey") or ""
    if not key:
        raise RuntimeError("获取网易云登录二维码 Key 失败")
    q_res = ncm_request("/login/qr/create", {"key": key, "qrimg": "true"})
    qd = q_res.get("data") or {}
    return {
        "key": key,
        "qrimg": qd.get("qrimg") or "",
        "qrurl": qd.get("qrurl") or "",
    }


def qr_check(base_dir: str, key: str) -> dict:
    res = ncm_request("/login/qr/check", {"key": key})
    code = int(res.get("code") or 0)
    msg = res.get("message") or ""
    if code == 803 and res.get("cookie"):
        save_cookie(base_dir, res["cookie"])
        st = get_status(base_dir)
        return {"code": code, "message": msg or "登录成功", "status": st}
    return {"code": code, "message": msg}


def get_user_playlists(base_dir: str) -> list:
    st = get_status(base_dir)
    if not st.get("logged_in") or not st.get("uid"):
        raise RuntimeError("请先登录网易云账号")
    cookie = load_cookie(base_dir)
    res = ncm_request("/user/playlist", {"uid": st["uid"], "limit": 60}, cookie=cookie)
    out = []
    for p in res.get("playlist") or []:
        out.append({
            "id": str(p.get("id") or ""),
            "name": p.get("name") or "",
            "cover": ((p.get("coverImgUrl") or "").replace("http://", "https://") + "?param=140y140") if p.get("coverImgUrl") else "",
            "count": int(p.get("trackCount") or 0),
            "creator": (p.get("creator") or {}).get("nickname") or "",
        })
    return out


def get_playlist_tracks(base_dir: str, pid: str, limit: int = 120, offset: int = 0) -> list:
    cookie = load_cookie(base_dir)
    res = ncm_request("/playlist/track/all", {"id": pid, "limit": limit, "offset": offset}, cookie=cookie)
    songs = res.get("songs") or []
    return [_norm_track(s) for s in songs if s.get("id")]


def get_daily_recommend(base_dir: str) -> list:
    cookie = load_cookie(base_dir)
    if not cookie:
        raise RuntimeError("请先登录网易云账号查看每日推荐")
    res = ncm_request("/recommend/songs", {}, cookie=cookie)
    songs = (res.get("data") or {}).get("dailySongs") or []
    return [_norm_track(s) for s in songs if s.get("id")]


def search_songs(base_dir: str, keywords: str, limit: int = 30) -> list:
    kw = (keywords or "").strip()
    if not kw:
        return []
    cookie = load_cookie(base_dir)
    res = ncm_request("/cloudsearch", {"keywords": kw, "type": 1, "limit": limit}, cookie=cookie)
    songs = (res.get("result") or {}).get("songs") or []
    return [_norm_track(s) for s in songs if s.get("id")]


def get_song_url_info(base_dir: str, song_id: str, level: str = "exhigh") -> dict:
    lvl = level if level in ("standard", "higher", "exhigh", "lossless", "hires") else "exhigh"
    ck = (str(song_id), lvl)
    cached = _url_cache.get(ck)
    if cached and (time.time() - cached[0] < URL_CACHE_TTL):
        return cached[1]
    cookie = load_cookie(base_dir)
    res = ncm_request("/song/url/v1", {"id": song_id, "level": lvl}, cookie=cookie)
    arr = res.get("data") or []
    item = arr[0] if arr else {}
    url = item.get("url") or ""
    if not url and lvl != "exhigh":
        res = ncm_request("/song/url/v1", {"id": song_id, "level": "exhigh"}, cookie=cookie)
        arr = res.get("data") or []
        item = arr[0] if arr else {}
        url = item.get("url") or ""
    if not url:
        raise RuntimeError("该歌曲暂无可用播放源（可能无版权或需 VIP 登录）")
    https_url = url.replace("http://", "https://", 1) if url.startswith("http://") else url
    info = {
        "url": url,
        "https_url": https_url,
        "br": int(item.get("br") or 0),
        "type": (item.get("type") or "mp3").lower(),
        "size": int(item.get("size") or 0),
        "level": item.get("level") or lvl,
    }
    _url_cache[ck] = (time.time(), info)
    if len(_url_cache) > 200:
        _url_cache.clear()
    return info


def get_song_lyric(base_dir: str, song_id: str) -> dict:
    sid = str(song_id)
    cached = _lrc_cache.get(sid)
    if cached and (time.time() - cached[0] < LRC_CACHE_TTL):
        return cached[1]
    cookie = load_cookie(base_dir)
    res = ncm_request("/lyric", {"id": song_id}, cookie=cookie)
    raw = (res.get("lrc") or {}).get("lyric") or ""
    out = {"raw": raw, "lines": parse_lrc_text(raw)}
    _lrc_cache[sid] = (time.time(), out)
    if len(_lrc_cache) > 200:
        _lrc_cache.clear()
    return out


def get_play_bundle(base_dir: str, song_id: str, level: str = "exhigh") -> dict:
    info = get_song_url_info(base_dir, song_id, level=level)
    try:
        lrc = get_song_lyric(base_dir, song_id)
    except Exception:
        lrc = {"raw": "", "lines": []}
    return {
        "url": info["https_url"],
        "level": info["level"],
        "br": info["br"],
        "type": info["type"],
        "lines": lrc.get("lines") or [],
    }


def get_likelist(base_dir: str) -> list:
    st = get_status(base_dir)
    if not st.get("logged_in") or not st.get("uid"):
        return []
    cookie = load_cookie(base_dir)
    res = ncm_request("/likelist", {"uid": st["uid"]}, cookie=cookie)
    return [str(x) for x in (res.get("ids") or [])]


def toggle_like(base_dir: str, song_id: str, like: bool = True) -> dict:
    cookie = load_cookie(base_dir)
    if not cookie:
        raise RuntimeError("请先登录网易云账号")
    res = ncm_request("/like", {"id": str(song_id), "like": "true" if like else "false"}, cookie=cookie)
    code = int(res.get("code") or 0)
    if code != 200:
        raise RuntimeError(res.get("message") or f"操作失败 (code={code})")
    return {"ok": True, "id": str(song_id), "liked": bool(like)}


def download_song_to_nas(base_dir: str, nas_root: str, song_id: str, level: str = "exhigh", title: str = "", artist: str = "") -> dict:
    info = get_song_url_info(base_dir, song_id, level=level)
    ext = info["type"] if info["type"] in ("mp3", "flac", "m4a", "ogg", "wav") else "mp3"
    music_dir = os.path.join(nas_root, "Music")
    os.makedirs(music_dir, exist_ok=True)

    base_name = f"{title} - {artist}" if (title and artist) else (title or f"ncm_{song_id}")
    safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", base_name).strip(" ._")[:100] or f"ncm_{song_id}"
    audio_path = os.path.join(music_dir, f"{safe_name}.{ext}")

    req = urllib.request.Request(info["url"], headers={"User-Agent": "Mozilla/5.0"})
    tmp_path = audio_path + ".part"
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp_path, "wb") as f:
        while True:
            chunk = r.read(131072)
            if not chunk:
                break
            f.write(chunk)
    os.replace(tmp_path, audio_path)

    # Also save .lrc if available
    try:
        lrc = get_song_lyric(base_dir, song_id)
        if lrc.get("raw"):
            lrc_path = os.path.join(music_dir, f"{safe_name}.lrc")
            with open(lrc_path, "w", encoding="utf-8") as lf:
                lf.write(lrc["raw"])
    except Exception:
        pass

    return {
        "ok": True,
        "filename": os.path.basename(audio_path),
        "size": os.path.getsize(audio_path),
        "level": info["level"],
    }
