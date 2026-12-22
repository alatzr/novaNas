#!/usr/bin/env python3
"""
NovaNAS Short Drama Hub Client (红果短剧 + 西饭 + 河马 + 公开短剧 CMS 聚合)
- Bridges NovaNAS to local Node microservice (127.0.0.1:3001, GPL-3.0 parsers from jackotom/hongguo-drama)
- Integrates public MacCMS V10 short-drama sources (inspired by skydeadpeng/hongguo-android-cast)
- Manages favorites, resume-capable watch history, and decrypted MP4 downloads to /ShortDrama
"""

import base64
import json
import os
import re
import ssl
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

DRAMA_API_BASE = os.environ.get("DRAMA_API_BASE", "http://127.0.0.1:3001").rstrip("/")

CMS_DRAMA_SOURCES = [
    {"id": "cms_lzi", "label": "量子短剧", "api": "https://cj.lziapi.com/api.php/provide/vod/"},
    {"id": "cms_bfzy", "label": "暴风短剧", "api": "https://bfzyapi.com/api.php/provide/vod/"},
    {"id": "cms_ffzy", "label": "非凡短剧", "api": "https://cj.ffzyapi.com/api.php/provide/vod/"},
    {"id": "cms_jszy", "label": "极速短剧", "api": "https://jszyapi.com/api.php/provide/vod/"},
    {"id": "cms_hnzy", "label": "红牛短剧", "api": "https://hongniuzy2.com/api.php/provide/vod/"},
    {"id": "cms_360", "label": "360短剧", "api": "https://360zy.com/api.php/provide/vod/"},
]
CMS_SOURCE_MAP = {s["id"]: s for s in CMS_DRAMA_SOURCES}

_state_lock = threading.Lock()
_src_cache_lock = threading.Lock()
_src_list_cache = {}  # bool -> (ts, data)
_src_cat_cache: "OrderedDict[str, tuple[float, dict]]" = OrderedDict()
_src_detail_cache: "OrderedDict[str, tuple[float, dict]]" = OrderedDict()
_cms_cat_cache = {}  # src_id -> (ts, [{"id": tid, "name": name}, ...])
_CMS_CAT_TTL = 6 * 3600

_SHORT_DRAMA_CAT_RE = re.compile(r"短剧|爽文|反转|女频|男频|微短剧|漫剧|霸总|逆袭|重生|古装仙侠|现代都市", re.I)
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.check_hostname = False
_SSL_CTX.verify_mode = ssl.CERT_NONE


def _state_path(base_dir: str) -> str:
    return os.path.join(base_dir, "drama_state.json")


def _load_state(base_dir: str) -> dict:
    try:
        with open(_state_path(base_dir), encoding="utf-8") as f:
            state = json.load(f)
    except FileNotFoundError:
        return {"favorites": [], "history": [], "source_favorites": [], "source_history": []}
    except ValueError as exc:
        raise ValueError("短剧记录无法解析，请检查 drama_state.json") from exc
    if not isinstance(state, dict):
        raise ValueError("短剧记录格式无效，请检查 drama_state.json")
    for key in ("favorites", "history", "source_favorites", "source_history"):
        if state.get(key) is None:
            state[key] = []
        if not isinstance(state[key], list):
            raise ValueError("短剧记录格式无效，请检查 drama_state.json")
    return state


@contextmanager
def _edit_state(base_dir: str):
    with _state_lock:
        state = _load_state(base_dir)
        yield state
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=base_dir,
                                         prefix=".drama_state.", delete=False) as tmp:
            try:
                json.dump(state, tmp, ensure_ascii=False, indent=2)
                tmp.close()
                os.replace(tmp.name, _state_path(base_dir))
            finally:
                if os.path.exists(tmp.name):
                    os.unlink(tmp.name)


def _node_get(path: str, params: dict = None, timeout: int = 24) -> dict:
    qs = urllib.parse.urlencode({k: v for k, v in (params or {}).items() if v is not None and v != ""})
    url = f"{DRAMA_API_BASE}{path}" + (f"?{qs}" if qs else "")
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            d = json.loads(raw)
            raise RuntimeError(d.get("error") or f"短剧服务 HTTP {e.code}")
        except json.JSONDecodeError:
            raise RuntimeError(f"短剧服务 HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"本地短剧微服务未就绪 (127.0.0.1:3001): {e}")


def _cms_get_json(api_url: str, params: dict, timeout: int = 9) -> dict:
    sep = "&" if "?" in api_url else "?"
    url = f"{api_url}{sep}{urllib.parse.urlencode(params)}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
    }
    with open_upstream_with_fallback(url, headers, "http://127.0.0.1:7890", timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))


def _cms_short_drama_cats(src_id: str) -> list:
    cached = _cms_cat_cache.get(src_id)
    if cached and time.time() - cached[0] < _CMS_CAT_TTL:
        return cached[1]
    meta = CMS_SOURCE_MAP.get(src_id)
    if not meta:
        return []
    try:
        data = _cms_get_json(meta["api"], {"ac": "list"}, timeout=8)
        cats = []
        for c in data.get("class") or []:
            nm = str(c.get("type_name") or "").strip()
            tid = str(c.get("type_id") or "").strip()
            if tid and nm and _SHORT_DRAMA_CAT_RE.search(nm):
                cats.append({"slug": tid, "label": nm})
        # Prefer category literally containing "短剧" first
        cats.sort(key=lambda x: (0 if "短剧" in x["label"] else 1, x["label"]))
        _cms_cat_cache[src_id] = (time.time(), cats)
        return cats
    except Exception:
        return []


def _norm_cms_card(item: dict, src_id: str, label: str) -> dict | None:
    vid = str(item.get("vod_id") or "").strip()
    title = str(item.get("vod_name") or "").strip()
    if not vid or not title:
        return None
    cover = str(item.get("vod_pic") or "").strip()
    if cover.startswith("http://"):
        cover = "https://" + cover[7:]
    remarks = str(item.get("vod_remarks") or "").strip()
    tname = str(item.get("type_name") or "").strip()
    intro = re.sub(r"<[^>]+>", "", str(item.get("vod_content") or item.get("vod_blurb") or "")).strip()[:200]
    return {
        "id": f"cms:{src_id}:{vid}",
        "title": title,
        "cover": cover,
        "source": src_id,
        "source_label": label,
        "total_episodes": 0,
        "episode_label": remarks or tname or "公开源",
        "heat": str(item.get("vod_year") or ""),
        "rank": 0,
        "score": str(item.get("vod_score") or ""),
        "tags": [t for t in (tname, str(item.get("vod_area") or "").strip()) if t][:3],
        "intro": intro,
    }


def _parse_cms_episodes(vod: dict) -> list:
    play_from = str(vod.get("vod_play_from") or "").split("$$$")
    play_url = str(vod.get("vod_play_url") or "").split("$$$")
    lines = []
    for idx, raw_line in enumerate(play_url):
        lname = play_from[idx].strip() if idx < len(play_from) and play_from[idx].strip() else f"线路{idx + 1}"
        eps = []
        for part in raw_line.split("#"):
            part = part.strip()
            if not part:
                continue
            if "$" in part:
                t, u = part.split("$", 1)
            else:
                t, u = f"第{len(eps) + 1}集", part
            u = u.strip()
            if u.startswith(("http://", "https://")):
                eps.append((t.strip() or f"第{len(eps) + 1}集", u))
        if eps:
            is_m3u8 = any(".m3u8" in u.lower() for _, u in eps[:3])
            lines.append((0 if is_m3u8 else 1, -len(eps), lname, eps))
    if not lines:
        return []
    lines.sort()
    _, _, best_name, best_eps = lines[0]
    out = []
    for i, (t, u) in enumerate(best_eps, 1):
        out.append({
            "vid": f"cmsurl:{i}",
            "vid_index": i,
            "title": t,
            "play_url": u,
            "line": best_name,
            "duration": 0,
            "locked": False,
        })
    return out


def _cms_browse(src_id: str, genre: str = "", page: int = 1) -> dict:
    meta = CMS_SOURCE_MAP.get(src_id)
    if not meta:
        raise RuntimeError(f"未知公开短剧源: {src_id}")
    cats = _cms_short_drama_cats(src_id)
    tid = genre.strip() if genre else (cats[0]["slug"] if cats else "")
    params = {"ac": "detail", "pg": max(1, int(page))}
    if tid:
        params["t"] = tid
    data = _cms_get_json(meta["api"], params, timeout=10)
    raw_list = data.get("list") or []
    items = []
    for it in raw_list:
        card = _norm_cms_card(it, src_id, meta["label"])
        if card:
            items.append(card)
    pg_count = int(data.get("pagecount") or 1)
    return {
        "ok": True,
        "source": src_id,
        "category": "cms",
        "genre": tid,
        "page": int(page),
        "has_more": int(page) < pg_count,
        "genres": cats,
        "items": items,
    }


def _cms_search(keyword: str, src_ids: list = None, page: int = 1) -> list:
    targets = [CMS_SOURCE_MAP[s] for s in (src_ids or ["cms_lzi", "cms_bfzy", "cms_ffzy", "cms_jszy"]) if s in CMS_SOURCE_MAP]

    def _one(meta):
        try:
            data = _cms_get_json(meta["api"], {"ac": "detail", "wd": keyword, "pg": page}, timeout=7)
            out = []
            for it in (data.get("list") or [])[:12]:
                card = _norm_cms_card(it, meta["id"], meta["label"])
                if card:
                    # Tag priority: short-drama category items first
                    tname = str(it.get("type_name") or "")
                    card["_prio"] = 0 if _SHORT_DRAMA_CAT_RE.search(tname) else 1
                    out.append(card)
            out.sort(key=lambda x: x.pop("_prio", 1))
            return out[:8]
        except Exception:
            return []

    merged = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for rows in pool.map(_one, targets):
            merged.extend(rows)
    return merged


def _cms_series(series_id: str) -> dict:
    parts = series_id.split(":", 2)
    if len(parts) != 3 or parts[0] != "cms":
        raise RuntimeError("无效的公开源剧集 ID")
    _, src_id, vod_id = parts
    meta = CMS_SOURCE_MAP.get(src_id)
    if not meta:
        raise RuntimeError(f"未知公开短剧源: {src_id}")
    data = _cms_get_json(meta["api"], {"ac": "detail", "ids": vod_id}, timeout=10)
    arr = data.get("list") or []
    if not arr:
        raise RuntimeError("未找到该剧集详情")
    vod = arr[0]
    eps = _parse_cms_episodes(vod)
    if not eps:
        raise RuntimeError("该公开源暂无可用播放地址")
    cover = str(vod.get("vod_pic") or "").strip()
    if cover.startswith("http://"):
        cover = "https://" + cover[7:]
    intro = re.sub(r"<[^>]+>", "", str(vod.get("vod_content") or vod.get("vod_blurb") or "")).strip()
    return {
        "ok": True,
        "series_id": series_id,
        "series_title": str(vod.get("vod_name") or "未命名短剧"),
        "cover": cover,
        "intro": intro,
        "author": str(vod.get("vod_actor") or "").strip()[:80],
        "source": src_id,
        "source_label": meta["label"],
        "total": len(eps),
        "episodes": eps,
    }


def get_status() -> dict:
    try:
        st = _node_get("/health", timeout=3)
        node_up = bool(st.get("ok"))
    except Exception as e:
        node_up = False
        st = {"error": str(e)}
    return {
        "ok": True,
        "service_up": node_up,
        "sources": [
            {"id": "hongguo", "label": "红果短剧", "kind": "native", "available": node_up},
            {"id": "xifan", "label": "西饭短剧", "kind": "native", "available": node_up},
            {"id": "hema", "label": "河马剧场", "kind": "native", "available": node_up},
            *[{"id": s["id"], "label": s["label"], "kind": "cms", "available": True} for s in CMS_DRAMA_SOURCES],
        ],
        "detail": st,
    }


def browse(source: str = "hongguo", category: str = "hot-drama", genre: str = "", page: int = 1, refresh: bool = False) -> dict:
    src = (source or "hongguo").strip().lower()
    if src in CMS_SOURCE_MAP:
        return _cms_browse(src, genre=genre, page=page)
    return _node_get("/browse", {
        "source": src,
        "category": category,
        "genre": genre,
        "page": page,
        "refresh": "1" if refresh else "",
    }, timeout=20)


def search(keyword: str, source: str = "all", page: int = 1) -> dict:
    kw = (keyword or "").strip()
    if not kw:
        return {"ok": True, "results": [], "errors": {}}
    src = (source or "all").strip().lower()
    if src in CMS_SOURCE_MAP:
        return {"ok": True, "results": _cms_search(kw, [src], page=page), "errors": {}}

    results = []
    errors = {}
    if src == "all":
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_node = pool.submit(_node_get, "/search", {"q": kw, "source": "all", "page": page}, 16)
            f_cms = pool.submit(_cms_search, kw, ["cms_lzi", "cms_bfzy", "cms_jszy"], page)
            try:
                nr = f_node.result()
                results.extend(nr.get("results") or [])
                errors.update(nr.get("errors") or {})
            except Exception as e:
                errors["native"] = str(e)
            try:
                results.extend(f_cms.result() or [])
            except Exception:
                pass
        return {"ok": True, "results": results, "errors": errors}

    return _node_get("/search", {"q": kw, "source": src, "page": page}, timeout=16)


def get_series(series_id: str) -> dict:
    sid = (series_id or "").strip()
    if not sid:
        raise RuntimeError("缺少剧集 ID")
    if sid.startswith("cms:"):
        return _cms_series(sid)
    return _node_get("/series", {"id": sid}, timeout=26)


def get_playinfo(vid: str, sid: str = "", quality: str = "auto", fresh: bool = False, compat: bool = False) -> dict:
    return _node_get("/playinfo", {
        "vid": vid,
        "sid": sid,
        "quality": quality,
        "fresh": "1" if fresh else "",
        "compat": "1" if compat else "",
    }, timeout=22)


def prefetch(vid: str = "", sid: str = "", quality: str = "auto", vids: str = "", compat: bool = False) -> dict:
    try:
        return _node_get("/prefetch", {
            "vid": vid,
            "vids": vids,
            "sid": sid,
            "quality": quality,
            "compat": "1" if compat else "",
        }, timeout=4)
    except Exception:
        return {"ok": False}


def get_comments(vid: str, sid: str) -> dict:
    try:
        return _node_get("/comments", {"vid": vid, "sid": sid}, timeout=12)
    except Exception as e:
        return {"ok": True, "items": [], "notice": str(e)}


def get_danmaku(vid: str, sid: str) -> dict:
    try:
        return _node_get("/danmaku", {"vid": vid, "sid": sid}, timeout=12)
    except Exception:
        return {"ok": True, "items": []}


def get_library(base_dir: str) -> dict:
    st = _load_state(base_dir)
    return {
        "ok": True,
        "favorites": st.get("favorites") or [],
        "history": st.get("history") or [],
        "source_favorites": st["source_favorites"],
        "source_history": st.get("source_history") or [],
    }


def toggle_favorite(base_dir: str, item: dict) -> dict:
    sid = str(item.get("id") or item.get("series_id") or "").strip()
    if not sid:
        raise ValueError("缺少剧集 ID")
    with _edit_state(base_dir) as st:
        favs = list(st.get("favorites") or [])
        exists = any(str(f.get("id")) == sid for f in favs)
        if exists or item.get("favorite") is False:
            favs = [f for f in favs if str(f.get("id")) != sid]
            favorited = False
        else:
            favs.insert(0, {
                "id": sid,
                "title": str(item.get("title") or item.get("series_title") or sid)[:100],
                "cover": str(item.get("cover") or ""),
                "source": str(item.get("source") or "hongguo"),
                "source_label": str(item.get("source_label") or "红果"),
                "total_episodes": int(item.get("total_episodes") or item.get("total") or 0),
                "added_at": int(time.time()),
            })
            favs = favs[:200]
            favorited = True
        st["favorites"] = favs
        return {"ok": True, "favorited": favorited, "favorites": favs}


def set_source_favorite(base_dir: str, item: dict) -> dict:
    source = str(item.get("source") or "").strip()
    source_id = str(item.get("sourceId") or "").strip()
    wanted = item.get("favorite")
    if not source or not source_id or not isinstance(wanted, bool):
        raise ValueError("缺少片源、影片 ID 或收藏状态")
    with _edit_state(base_dir) as st:
        entries = st["source_favorites"]
        index = next((i for i, x in enumerate(entries) if (x["source"], x["sourceId"]) == (source, source_id)), None)
        if wanted and index is None:
            entries.insert(0, {
                "source": source, "sourceId": source_id,
                "title": str(item.get("title") or source_id)[:240],
                "cover": str(item.get("cover") or ""),
                "source_name": str(item.get("source_name") or source)[:100],
                "added_at": int(time.time()),
            })
        elif not wanted and index is not None:
            entries.pop(index)
        return {"ok": True, "favorited": wanted}


def save_source_history(base_dir: str, item: dict) -> dict:
    action = str(item.get("action") or "save").strip().lower()
    with _edit_state(base_dir) as st:
        hist = list(st.get("source_history") or [])
        if action == "clear":
            st["source_history"] = []
            return {"ok": True, "history": []}
        source = str(item.get("source") or "").strip()
        source_id = str(item.get("sourceId") or "").strip()
        if not source or not source_id:
            raise ValueError("缺少片源或影片 ID")
        hist = [h for h in hist if (h.get("source"), h.get("sourceId")) != (source, source_id)]
        if action == "delete":
            st["source_history"] = hist
            return {"ok": True, "history": hist}
        hist.insert(0, {
            "source": source,
            "sourceId": source_id,
            "title": str(item.get("title") or source_id)[:240],
            "cover": str(item.get("cover") or ""),
            "source_name": str(item.get("source_name") or source)[:100],
            "ep_index": int(item.get("ep_index") or 0),
            "ep_title": str(item.get("ep_title") or "")[:100],
            "position": round(float(item.get("position") or 0), 1),
            "duration": round(float(item.get("duration") or 0), 1),
            "updated_at": int(time.time()),
        })
        st["source_history"] = hist[:80]
        return {"ok": True, "history": st["source_history"]}


def save_history(base_dir: str, item: dict) -> dict:
    action = str(item.get("action") or "save").strip().lower()
    with _edit_state(base_dir) as st:
        hist = list(st.get("history") or [])
        if action == "clear":
            st["history"] = []
            return {"ok": True, "history": []}
        sid = str(item.get("id") or item.get("series_id") or "").strip()
        if not sid:
            raise ValueError("缺少剧集 ID")
        if action == "delete":
            hist = [h for h in hist if str(h.get("id")) != sid]
            st["history"] = hist
            return {"ok": True, "history": hist}

        hist = [h for h in hist if str(h.get("id")) != sid]
        hist.insert(0, {
            "id": sid,
            "title": str(item.get("title") or item.get("series_title") or sid)[:100],
            "cover": str(item.get("cover") or ""),
            "source": str(item.get("source") or "hongguo"),
            "source_label": str(item.get("source_label") or "红果"),
            "total_episodes": int(item.get("total_episodes") or item.get("total") or 0),
            "ep_index": int(item.get("ep_index") or 1),
            "ep_title": str(item.get("ep_title") or ""),
            "vid": str(item.get("vid") or ""),
            "position": round(float(item.get("position") or 0), 1),
            "duration": round(float(item.get("duration") or 0), 1),
            "updated_at": int(time.time()),
        })
        st["history"] = hist[:100]
        return {"ok": True, "history": st["history"]}


def _safe_filename(name: str, fallback: str = "drama") -> str:
    clean = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", (name or "").strip()).strip(". ")
    return clean[:64] or fallback


def download_episode_to_nas(base_dir: str, nas_root: str, sid: str, vid: str, series_title: str = "", ep_index: int = 1, quality: str = "auto") -> dict:
    if not vid or sid.startswith("cms:"):
        raise RuntimeError("当前仅支持将红果/西饭/河马 MP4 剧集一键保存到 NAS")
    qs = urllib.parse.urlencode({"vid": vid, "sid": sid, "quality": quality})
    url = f"{DRAMA_API_BASE}/stream?{qs}"
    folder_name = _safe_filename(series_title or sid, "ShortDrama")
    out_dir = os.path.join(nas_root, "ShortDrama", folder_name)
    os.makedirs(out_dir, exist_ok=True)
    fname = f"E{int(ep_index or 1):03d}.mp4"
    dst = os.path.join(out_dir, fname)
    tmp = f"{dst}.part"
    req = urllib.request.Request(url, method="GET")
    written = 0
    try:
        with urllib.request.urlopen(req, timeout=90) as r, open(tmp, "wb") as f:
            while True:
                chunk = r.read(128 * 1024)
                if not chunk:
                    break
                f.write(chunk)
                written += len(chunk)
        if written < 4096:
            raise RuntimeError("下载的视频文件不完整")
        os.replace(tmp, dst)
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass
        raise
    rel = f"/ShortDrama/{folder_name}/{fname}"
    return {"ok": True, "path": rel, "filename": fname, "size": written}


# ============================================================
# 21-Source Module Hub Bridge (hongguo-android-cast GPL-3.0 modules)
# ============================================================

def _node_post(path: str, body: dict, timeout: int = 26) -> dict:
    url = f"{DRAMA_API_BASE}{path}"
    data = json.dumps(body or {}, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            d = json.loads(raw)
            raise RuntimeError(d.get("error") or f"多源服务 HTTP {e.code}")
        except json.JSONDecodeError:
            raise RuntimeError(f"多源服务 HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"本地多源影视服务未就绪 (127.0.0.1:3001): {e}")


def sources_list(include_extended: bool = True) -> dict:
    key = bool(include_extended)
    now = time.time()
    with _src_cache_lock:
        hit = _src_list_cache.get(key)
        if hit and (now - hit[0]) < 300:
            return hit[1]
    data = _node_get("/sources/list", {"extended": "1" if key else "0"}, timeout=6)
    with _src_cache_lock:
        _src_list_cache[key] = (now, data)
    return data


def sources_categories(source: str) -> dict:
    key = str(source or "").strip()
    now = time.time()
    with _src_cache_lock:
        hit = _src_cat_cache.get(key)
        if hit and (now - hit[0]) < 600:
            _src_cat_cache.move_to_end(key)
            return hit[1]
    data = _node_get("/sources/categories", {"source": source}, timeout=24)
    if data.get("categories"):
        with _src_cache_lock:
            _src_cat_cache[key] = (now, data)
            _src_cat_cache.move_to_end(key)
            while len(_src_cat_cache) > 48:
                _src_cat_cache.popitem(last=False)
    return data


def sources_catalog(source: str, category: str = "", page: int = 1) -> dict:
    return _node_get("/sources/catalog", {"source": source, "category": category, "page": page}, timeout=24)


def sources_search(source: str, keyword: str, page: int = 1) -> dict:
    return _node_get("/sources/search", {"source": source, "q": keyword, "page": page}, timeout=24)


def sources_detail(source: str, source_id: str) -> dict:
    key = f"{source}::{source_id}"
    now = time.time()
    with _src_cache_lock:
        hit = _src_detail_cache.get(key)
        if hit and (now - hit[0]) < 300:
            _src_detail_cache.move_to_end(key)
            return hit[1]
    data = _node_get("/sources/detail", {"source": source, "id": source_id}, timeout=24)
    if data.get("chapters"):
        with _src_cache_lock:
            _src_detail_cache[key] = (now, data)
            _src_detail_cache.move_to_end(key)
            while len(_src_detail_cache) > 48:
                _src_detail_cache.popitem(last=False)
    return data


def sources_resolve(source: str, drama_id: str, chapter: dict, index: int = 0) -> dict:
    return _node_post("/sources/resolve", {
        "source": source,
        "dramaId": drama_id,
        "chapter": chapter or {},
        "index": int(index or 0),
    }, timeout=26)


def decode_beabox_cover(data: bytes) -> tuple[bytes, str]:
    # The CDN wraps some covers in a data URI and masks its first 4096 bytes.
    prefix = bytes(b ^ 0x12 for b in data[:4096])
    if prefix.startswith(b"data:image/"):
        data = prefix + data[4096:]
    if data.startswith(b"data:image/"):
        header, sep, payload = data.partition(b",")
        if not sep or not header.endswith(b";base64") or len(header) > 64:
            raise ValueError("无效的笔盒封面格式")
        data = base64.b64decode(b"".join(payload.split()), validate=True)

    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return data, "image/webp"
    if data.startswith(b"\xff\xd8\xff"):
        return data, "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data, "image/png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return data, "image/gif"
    raise ValueError("笔盒上游没有返回可识别的封面")


def open_upstream_with_fallback(url: str, headers: dict, proxy_url: str = "", timeout: int = 18):
    """Open an upstream HTTP(S) media/image URL trying direct first, then Mihomo proxy."""
    if not url or not url.startswith(("http://", "https://")):
        raise ValueError("Invalid media URL")
    modes = [""]
    if proxy_url and proxy_url.strip():
        modes.append(proxy_url.strip())
    last_err = None
    for idx, px in enumerate(modes):
        try:
            opener = urllib.request.build_opener(
                urllib.request.ProxyHandler({"http": px, "https": px}) if px else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=_SSL_CTX),
            )
            req = urllib.request.Request(url, headers=headers, method="GET")
            return opener.open(req, timeout=min(timeout, 9) if (idx == 0 and len(modes) > 1) else timeout)
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code in (403, 451, 502, 503, 520, 521, 522, 523, 524) and idx + 1 < len(modes):
                continue
            raise
        except Exception as e:
            last_err = e
            continue
    raise last_err or RuntimeError("Upstream fetch failed")


BEABOX_MP4_DECODE = bytes((value - 1) % 256 for value in range(256))


def beabox_shifted_mp4_urls(text: str, base_url: str, headers: dict, proxy_url: str) -> set:
    """Identify byte-range media files by their initialization box, once per playlist."""
    checked = set()
    shifted = set()
    for line in text.splitlines():
        if not line.startswith("#EXT-X-MAP:"):
            continue
        uri = re.search(r'\bURI="([^"]+)"', line)
        byte_range = re.search(r'\bBYTERANGE="\d+(?:@(\d+))?"', line)
        if not uri or not byte_range:
            continue
        url = urllib.parse.urljoin(base_url, uri.group(1))
        if url in checked:
            continue
        checked.add(url)
        offset = int(byte_range.group(1) or 0)
        probe_headers = {**headers, "Range": f"bytes={offset}-{offset + 7}"}
        with open_upstream_with_fallback(url, probe_headers, proxy_url) as up:
            box = up.read(8).translate(BEABOX_MP4_DECODE)
        if box[4:8] in (b"ftyp", b"moov") and 8 <= int.from_bytes(box[:4], "big") < 2**24:
            shifted.add(url)
    return shifted


def rewrite_m3u8_for_sources(text: str, base_url: str, referer: str = "", ua: str = "", cookie: str = "",
                             source: str = "", shifted_urls=()) -> str:
    extra = {}
    if referer:
        extra["referer"] = referer
    if ua:
        extra["ua"] = ua
    if cookie:
        extra["cookie"] = cookie
    if source == "beabox":
        extra["source"] = source

    def _wrap(raw_uri: str) -> str:
        full = urllib.parse.urljoin(base_url, raw_uri.strip())
        q = {"url": full, **extra}
        if full in shifted_urls:
            q["beabox_shift"] = "1"
        return "/api/sources/stream?" + urllib.parse.urlencode(q)

    out = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            out.append(line)
            continue
        if s.startswith("#"):
            if 'URI="' in line:
                line = re.sub(r'URI="([^"]+)"', lambda m: f'URI="{_wrap(m.group(1))}"', line)
            out.append(line)
        else:
            out.append(_wrap(s))
    return "\n".join(out) + "\n"
