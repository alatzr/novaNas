#!/usr/bin/env python3
"""
NovaNAS Kazumi-Powered Media & Anime Hub:
1. Bangumi Metadata Engine: Trending, Daily Calendar, Tag/Rank Browse, Subject Detail
2. Dual-Engine Sources:
   - Built-in verified MacCMS v10 high-speed sources (Modu Anime, Baofeng, Liangzi, Jisu, Feifan, Zuida)
   - Official Predidit/KazumiRules Rule Shop + Native Kazumi API v9 & HTML/player_aaaa Parser (pre-installed giriGiriLove)
3. Real-Time Danmaku Engine:
   - Zero-config Bilibili public anime/ft XML danmaku matcher
   - Optional user-configured DanDanPlay (AppId + AppSecret SHA256 X-Signature)
4. trace.moe Image-to-Anime Search
5. Cloud Favorites & Watch Progress Sync
"""
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import html as _html
import json
import os
import re
import ssl
import threading
import time
import urllib.request
from urllib.parse import quote, unquote, urlencode, urljoin
import xml.etree.ElementTree as ET
import zlib

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

KAZUMI_SHOP_BASES = [
    "https://raw.githubusercontent.com/Predidit/KazumiRules/main/",
    "https://gh-proxy.org/https://raw.githubusercontent.com/Predidit/KazumiRules/main/",
]

DEFAULT_GIRIGIRI_RULE = {
    "api": "9",
    "type": "anime",
    "name": "giriGiriLove",
    "version": "2.7",
    "baseURL": "https://ani.girigirilove.com",
    "searchMode": "api",
    "chapterMode": "api",
    "searchApiConfig": {
        "request": {
            "method": "GET",
            "url": "https://m3u8.girigirilove.com/api.php/Vod/get_list",
            "query": {"vod_name": "@keyword", "offset": "0", "limit": "24"},
        },
        "listPath": "$.info.rows[*]",
        "namePath": "$.vod_name",
        "sourcePath": "$.vod_id",
        "sourceTemplate": "",
    },
    "chapterApiConfig": {
        "request": {
            "method": "GET",
            "url": "https://m3u8.girigirilove.com/api.php/Vod/get_detail",
            "query": {"vod_id": "@source"},
        },
        "format": "delimited",
        "roadNamesPath": "$.info.vod_play_from",
        "roadEpisodesPath": "$.info.vod_play_url",
        "roadSeparator": "$$$",
        "episodeSeparator": "#",
        "fieldSeparator": "$",
    },
}

DEFAULT_SOURCES = [
    {"key": "kz_giriGiriLove", "name": "GiriGiri爱(Kazumi)", "kind": "kazumi", "anime_only": True, "enabled": True, "rule": DEFAULT_GIRIGIRI_RULE},
    {"key": "modu", "name": "魔都动漫", "kind": "maccms", "api": "https://www.mdzyapi.com/api.php/provide/vod/", "anime_only": True, "enabled": True},
    {"key": "baofeng", "name": "暴风资源", "kind": "maccms", "api": "https://bfzyapi.com/api.php/provide/vod/", "anime_only": False, "enabled": True},
    {"key": "liangzi", "name": "量子资源", "kind": "maccms", "api": "https://cj.lziapi.com/api.php/provide/vod/", "anime_only": False, "enabled": True},
    {"key": "jisu", "name": "极速资源", "kind": "maccms", "api": "https://jszyapi.com/api.php/provide/vod/", "anime_only": False, "enabled": True},
    {"key": "feifan", "name": "非凡资源", "kind": "maccms", "api": "https://cj.ffzyapi.com/api.php/provide/vod/", "anime_only": False, "enabled": True},
    {"key": "zuida", "name": "最大资源", "kind": "maccms", "api": "https://api.zuidapi.com/api.php/provide/vod/", "anime_only": False, "enabled": True},
]

from collections import OrderedDict
_lock = threading.Lock()
_bgm_cal_cache = {"ts": 0.0, "data": None}
_bgm_trend_cache = {"ts": 0.0, "data": None}
_shop_cache = {"ts": 0.0, "data": None}
_latest_cache: "OrderedDict[str, dict]" = OrderedDict()
_dm_cache: "OrderedDict[str, dict]" = OrderedDict()
_browse_cache: "OrderedDict[str, dict]" = OrderedDict()
_subject_cache: "OrderedDict[str, dict]" = OrderedDict()
_detail_cache: "OrderedDict[str, dict]" = OrderedDict()
_search_cache: "OrderedDict[str, dict]" = OrderedDict()
_LATEST_CACHE_MAX = 64
_DM_CACHE_MAX = 32
_BROWSE_CACHE_MAX = 48
_SUBJECT_CACHE_MAX = 64
_DETAIL_CACHE_MAX = 64
_SEARCH_CACHE_MAX = 40
_cache_lock = threading.Lock()


def _lru_get(cache: "OrderedDict[str, dict]", key: str, ttl: float):
    now = time.time()
    with _cache_lock:
        entry = cache.get(key)
        if entry and (now - entry["ts"]) < ttl:
            cache.move_to_end(key)
            return entry["data"]
    return None


def _lru_put(cache: "OrderedDict[str, dict]", key: str, data, max_items: int):
    now = time.time()
    with _cache_lock:
        cache[key] = {"ts": now, "data": data}
        cache.move_to_end(key)
        while len(cache) > max_items:
            cache.popitem(last=False)


def _load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _save_json(path: str, data):
    from backend.atomic_io import save_json_file
    save_json_file(path, data)


def _http_open(url: str, proxy_url: str = "", timeout: int = 9, headers: dict = None, method: str = "GET", body: bytes = None, prefer_direct: bool = False):
    ctx = ssl._create_unverified_context()
    if prefer_direct:
        modes = ["", proxy_url] if proxy_url else [""]
    else:
        modes = [proxy_url, ""] if proxy_url else [""]
    req_hdrs = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        req_hdrs.update(headers)
    last_err = None
    for px in modes:
        try:
            handlers = [
                urllib.request.ProxyHandler({"http": px, "https": px}) if px else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=ctx),
            ]
            opener = urllib.request.build_opener(*handlers)
            req = urllib.request.Request(url, data=body, headers=req_hdrs, method=method)
            with opener.open(req, timeout=timeout) as resp:
                return resp.read(), resp.geturl()
        except Exception as e:
            last_err = e
            continue
    raise RuntimeError(f"请求失败: {last_err}")


def _fetch_json(url: str, proxy_url: str = "", timeout: int = 9, headers: dict = None, method: str = "GET", body: bytes = None, prefer_direct: bool = False):
    raw, _ = _http_open(url, proxy_url=proxy_url, timeout=timeout, headers=headers, method=method, body=body, prefer_direct=prefer_direct)
    return json.loads(raw.decode("utf-8", errors="ignore"))


def _sources_path(base_dir: str) -> str:
    return os.path.join(base_dir, "anime_sources.json")


def _userdata_path(base_dir: str) -> str:
    return os.path.join(base_dir, "anime_userdata.json")


def _config_path(base_dir: str) -> str:
    return os.path.join(base_dir, "anime_config.json")


def load_anime_config(base_dir: str) -> dict:
    d = _load_json(_config_path(base_dir), {})
    return {
        "dandan_appid": str(d.get("dandan_appid") or "").strip(),
        "dandan_secret": str(d.get("dandan_secret") or "").strip(),
        "danmaku_enabled": bool(d.get("danmaku_enabled", True)),
    }


def save_anime_config(base_dir: str, cfg: dict) -> dict:
    cur = load_anime_config(base_dir)
    if "dandan_appid" in cfg:
        cur["dandan_appid"] = str(cfg.get("dandan_appid") or "").strip()[:64]
    if "dandan_secret" in cfg:
        cur["dandan_secret"] = str(cfg.get("dandan_secret") or "").strip()[:128]
    if "danmaku_enabled" in cfg:
        cur["danmaku_enabled"] = bool(cfg.get("danmaku_enabled"))
    with _lock:
        _save_json(_config_path(base_dir), cur)
    return cur


def list_sources(base_dir: str) -> list:
    custom = _load_json(_sources_path(base_dir), None)
    if isinstance(custom, list) and custom:
        # Ensure kind field exists for backward compatibility
        out = []
        for s in custom:
            if not isinstance(s, dict):
                continue
            item = dict(s)
            if not item.get("kind"):
                item["kind"] = "kazumi" if item.get("rule") else "maccms"
            out.append(item)
        if out:
            return out
    return [dict(x) for x in DEFAULT_SOURCES]


def save_sources(base_dir: str, sources: list) -> list:
    clean = []
    seen = set()
    for s in sources:
        if not isinstance(s, dict):
            continue
        kind = str(s.get("kind") or ("kazumi" if s.get("rule") else "maccms"))
        name = str(s.get("name") or "").strip()[:36]
        if not name:
            continue
        key = re.sub(r"[^a-zA-Z0-9_-]+", "", str(s.get("key") or ""))[:32] or f"src_{len(clean)+1}"
        while key in seen:
            key = f"{key}_{len(clean)+1}"
        seen.add(key)
        if kind == "kazumi":
            rule = s.get("rule")
            if not isinstance(rule, dict):
                continue
            clean.append({
                "key": key,
                "name": name,
                "kind": "kazumi",
                "anime_only": True,
                "enabled": bool(s.get("enabled", True)),
                "rule": rule,
            })
        else:
            api = str(s.get("api") or "").strip()
            if not api.startswith(("http://", "https://")):
                continue
            clean.append({
                "key": key,
                "name": name,
                "kind": "maccms",
                "api": api,
                "anime_only": bool(s.get("anime_only", False)),
                "enabled": bool(s.get("enabled", True)),
            })
    if not clean:
        clean = [dict(x) for x in DEFAULT_SOURCES]
    with _lock:
        _save_json(_sources_path(base_dir), clean)
    return clean


def add_source(base_dir: str, name: str, api_url: str, anime_only: bool = False) -> list:
    sources = list_sources(base_dir)
    sources.append({
        "key": f"custom_{int(time.time())}",
        "name": name.strip()[:36],
        "kind": "maccms",
        "api": api_url.strip(),
        "anime_only": bool(anime_only),
        "enabled": True,
    })
    return save_sources(base_dir, sources)


def delete_source(base_dir: str, key: str) -> list:
    sources = [s for s in list_sources(base_dir) if s.get("key") != key]
    return save_sources(base_dir, sources)


# ================= KazumiRules Shop & Native Rule Parser =================
VERIFIED_KAZUMI_RULES = {
    "giriGiriLove": ("recommended", "✅ 实测直链 MP4/M3U8 · 支持弹幕"),
    "MXdm": ("recommended", "✅ 实测直链 M3U8 · 支持弹幕"),
    "AGE": ("iframe", "🌐 实测网页播放器可播"),
    "DM84": ("iframe", "🌐 实测网页播放器可播"),
}


def get_kazumi_shop(base_dir: str, proxy_url: str = "", force: bool = False) -> list:
    now = time.time()
    with _lock:
        cached = _shop_cache["data"] if (not force and _shop_cache["data"] is not None and (now - _shop_cache["ts"]) < 1800) else None
    if cached is None:
        last_err = None
        raw_list = None
        for base_u in KAZUMI_SHOP_BASES:
            try:
                raw_list = _fetch_json(base_u + "index.json", proxy_url=proxy_url, timeout=10)
                if isinstance(raw_list, list):
                    break
            except Exception as e:
                last_err = e
        if not isinstance(raw_list, list):
            raise RuntimeError(f"拉取 KazumiRules 规则仓库失败: {last_err}")
        cached = raw_list
        with _lock:
            _shop_cache["ts"] = now
            _shop_cache["data"] = cached

    installed = {s.get("key") for s in list_sources(base_dir)}
    out = []
    for r in cached:
        nm = str(r.get("name") or "").strip()
        if not nm or nm not in VERIFIED_KAZUMI_RULES:
            continue
        k = "kz_" + re.sub(r"[^a-zA-Z0-9_-]+", "", nm)
        tier, badge = VERIFIED_KAZUMI_RULES[nm]
        out.append({
            "name": nm,
            "key": k,
            "version": str(r.get("version") or "1.0"),
            "author": str(r.get("author") or ""),
            "antiCrawler": False,
            "tier": tier,
            "badge": badge,
            "lastUpdate": int(r.get("lastUpdate") or 0),
            "installed": k in installed,
        })
    tier_order = {"recommended": 0, "iframe": 1}
    out.sort(key=lambda x: (tier_order.get(x["tier"], 9), not x["installed"], x["name"].lower()))
    return out


def install_kazumi_rule(base_dir: str, rule_name: str, proxy_url: str = "") -> list:
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "", str(rule_name or "").strip())
    if not safe_name:
        raise ValueError("规则名称无效")
    rule = None
    last_err = None
    for base_u in KAZUMI_SHOP_BASES:
        try:
            rule = _fetch_json(f"{base_u}{quote(safe_name)}.json", proxy_url=proxy_url, timeout=10)
            if isinstance(rule, dict):
                break
        except Exception as e:
            last_err = e
    if not isinstance(rule, dict):
        raise RuntimeError(f"下载规则 {safe_name}.json 失败: {last_err}")
    key = "kz_" + re.sub(r"[^a-zA-Z0-9_-]+", "", safe_name)
    sources = [s for s in list_sources(base_dir) if s.get("key") != key]
    sources.insert(0, {
        "key": key,
        "name": f"{rule.get('name') or safe_name}(Kazumi)",
        "kind": "kazumi",
        "anime_only": True,
        "enabled": True,
        "rule": rule,
    })
    return save_sources(base_dir, sources)


def _jsonpath_get(obj, path: str):
    """Minimal JSONPath evaluator supporting $.a.b, $.a.b[*], $.a[0].b"""
    if not path or obj is None:
        return None
    p = path.strip()
    if p.startswith("$"):
        p = p[1:]
    if p.startswith("."):
        p = p[1:]
    if not p:
        return obj
    cur = obj
    for part in p.split("."):
        if cur is None:
            return None
        m = re.match(r"^([^\[]*)\[(\*|\d+)\]$", part)
        if m:
            k, idx = m.group(1), m.group(2)
            if k:
                cur = cur.get(k) if isinstance(cur, dict) else None
            if not isinstance(cur, list):
                return None
            if idx == "*":
                continue
            i = int(idx)
            cur = cur[i] if 0 <= i < len(cur) else None
        else:
            cur = cur.get(part) if isinstance(cur, dict) else None
    return cur


def _replace_deep(val, replacements: dict):
    if isinstance(val, str):
        out = val
        for rk, rv in replacements.items():
            out = out.replace(rk, str(rv))
        return out
    if isinstance(val, dict):
        return {k: _replace_deep(v, replacements) for k, v in val.items()}
    if isinstance(val, list):
        return [_replace_deep(v, replacements) for v in val]
    return val


def _kazumi_api_request(req_cfg: dict, replacements: dict, proxy_url: str = "", default_ua: str = ""):
    url = str(req_cfg.get("url") or "")
    for k, v in replacements.items():
        url = url.replace(k, quote(str(v), safe=""))
    method = str(req_cfg.get("method") or "GET").upper()
    query = req_cfg.get("query") or {}
    q_dict = {}
    for qk, qv in query.items():
        if isinstance(qv, bool):
            val = "true" if qv else "false"
        else:
            val = str(qv)
            for rk, rv in replacements.items():
                val = val.replace(rk, str(rv))
        q_dict[qk] = val
    if q_dict:
        sep = "&" if "?" in url else "?"
        url = url + sep + urlencode(q_dict)
    hdrs = {"Accept": "application/json, */*"}
    if default_ua:
        hdrs["User-Agent"] = default_ua
    if isinstance(req_cfg.get("headers"), dict):
        hdrs.update(req_cfg["headers"])
    body_bytes = None
    if method in ("POST", "PUT", "PATCH") and req_cfg.get("body") is not None:
        replaced_body = _replace_deep(req_cfg.get("body"), replacements)
        btype = str(req_cfg.get("bodyType") or "json").lower()
        if btype == "form" and isinstance(replaced_body, dict):
            hdrs.setdefault("Content-Type", "application/x-www-form-urlencoded")
            body_bytes = urlencode(replaced_body).encode("utf-8")
        else:
            hdrs.setdefault("Content-Type", "application/json")
            body_bytes = json.dumps(replaced_body, ensure_ascii=False).encode("utf-8")
    return _fetch_json(url, proxy_url=proxy_url, timeout=9, headers=hdrs, method=method, body=body_bytes)


def _extract_player_aaaa_url(html_text: str) -> str:
    m = re.search(r"player_aaaa\s*=\s*\{", html_text)
    if m:
        try:
            obj, _ = json.JSONDecoder().raw_decode(html_text, m.end() - 1)
            raw_u = str(obj.get("url") or "").strip()
            enc = str(obj.get("encrypt") or "0")
            if enc == "1":
                raw_u = unquote(raw_u)
            elif enc == "2":
                raw_u = unquote(base64.b64decode(raw_u).decode("utf-8", errors="ignore"))
            if raw_u.startswith(("http://", "https://")) and (".m3u8" in raw_u.lower() or ".mp4" in raw_u.lower()):
                return raw_u
        except Exception:
            pass
    for pat in (
        r'(https?://[^"\'\\\s<>]+?\.m3u8(?:\?[^"\'\\\s<>]*)?)',
        r'(https?://[^"\'\\\s<>]+?\.mp4(?:\?[^"\'\\\s<>]*)?)',
    ):
        for m2 in re.finditer(pat, html_text, re.I):
            cand = m2.group(1).replace("\\/", "/")
            low = cand.lower()
            if any(bad in low for bad in ("google", "analytics", "favicon", "/ad/", "/ads/", "/play/ad", "ad.", "advert", "banner")):
                continue
            return cand
    return ""


def _build_episode_page_url(ep_page_cfg: dict, source_id: str, ep_val: str) -> str:
    if not isinstance(ep_page_cfg, dict) or not ep_page_cfg.get("url"):
        return str(ep_val)
    reps = {"@source": str(source_id), "@episodeUrl": str(ep_val)}
    url = str(ep_page_cfg.get("url") or "")
    for k, v in reps.items():
        url = url.replace(k, quote(v, safe="/:?=&"))
    q = ep_page_cfg.get("query") or {}
    if isinstance(q, dict) and q:
        q_dict = {qk: _replace_deep(str(qv), reps) for qk, qv in q.items()}
        sep = "&" if "?" in url else "?"
        url = url + sep + urlencode(q_dict)
    return url


def _search_kazumi_source(src: dict, kw: str, proxy_url: str = "") -> list:
    rule = src.get("rule") or {}
    ua = str(rule.get("userAgent") or "")
    base_url = str(rule.get("baseURL") or "")
    out = []
    if rule.get("searchMode") == "api" and isinstance(rule.get("searchApiConfig"), dict):
        cfg = rule["searchApiConfig"]
        data = _kazumi_api_request(cfg.get("request") or {}, {"@keyword": kw}, proxy_url=proxy_url, default_ua=ua)
        rows = _jsonpath_get(data, cfg.get("listPath") or "$")
        if not isinstance(rows, list):
            return []
        src_tpl = str(cfg.get("sourceTemplate") or "").strip()
        for row in rows[:20]:
            name = str(_jsonpath_get(row, cfg.get("namePath") or "$.vod_name") or "").strip()
            raw_sid = str(_jsonpath_get(row, cfg.get("sourcePath") or "$.vod_id") or "").strip()
            if not name or not raw_sid:
                continue
            sid = src_tpl.replace("@source", raw_sid) if src_tpl else raw_sid
            pic = ""
            if isinstance(row, dict):
                pic = str(row.get("vod_pic") or row.get("pic") or row.get("cover") or row.get("cover_url") or row.get("poster") or "").strip()
                if pic.startswith("/"):
                    pic = urljoin(base_url, pic)
            remarks = str((row.get("vod_remarks") or row.get("remarks") or row.get("status") or "") if isinstance(row, dict) else "").strip()
            year = str((row.get("vod_year") or row.get("year") or "") if isinstance(row, dict) else "").strip()
            out.append({
                "source_key": src["key"],
                "source_name": src["name"],
                "vod_id": sid,
                "name": name,
                "pic": pic,
                "remarks": remarks,
                "type_name": "动漫",
                "year": year,
                "area": str(row.get("vod_area") or "") if isinstance(row, dict) else "",
                "score": str(row.get("vod_score") or "") if isinstance(row, dict) else "",
                "blurb": _strip_html(row.get("vod_blurb") or row.get("vod_content") or row.get("description") or "")[:200] if isinstance(row, dict) else "",
                "has_m3u8": True,
                "ep_count": 12,
            })
        return out

    # Lightweight HTML search fallback for MacCMS-based Kazumi HTML/XPath rules
    search_url = str(rule.get("searchURL") or "").replace("@keyword", quote(kw))
    if not search_url.startswith(("http://", "https://")):
        return []
    raw_bytes, final_u = _http_open(search_url, proxy_url=proxy_url, timeout=8, headers={"User-Agent": ua or UA})
    html_txt = raw_bytes.decode("utf-8", errors="ignore")
    seen_href = set()
    for m in re.finditer(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', html_txt, re.I | re.S):
        href = m.group(1).strip()
        low_h = href.lower()
        if not any(k in low_h for k in ("detail", "anime", "vod", "bangumi", "video", "/v/", "/d/", "/info/", "/movie/")):
            continue
        if any(bad in low_h for bad in ("search", "play", "javascript:", "#", "type", "label", "show", "tag", "actor", "director")):
            continue
        title = _strip_html(_html.unescape(m.group(2)))
        if not title or len(title) < 2 or len(title) > 80:
            # Check title attribute on <a>
            tm = re.search(r'title=["\']([^"\']+)["\']', m.group(0), re.I)
            title = _strip_html(_html.unescape(tm.group(1))) if tm else ""
        if not title or len(title) < 2 or len(title) > 80:
            continue
        if kw.lower() not in title.lower() and not any(ch in title for ch in kw if len(ch.strip()) > 0):
            continue
        abs_u = urljoin(base_url or final_u, href)
        if abs_u in seen_href:
            continue
        seen_href.add(abs_u)
        out.append({
            "source_key": src["key"],
            "source_name": src["name"],
            "vod_id": abs_u,
            "name": title,
            "pic": "",
            "remarks": "Kazumi规则",
            "type_name": "动漫",
            "year": "",
            "area": "",
            "score": "",
            "blurb": "",
            "has_m3u8": True,
            "ep_count": 1,
        })
        if len(out) >= 15:
            break
    return out


def _detail_kazumi_source(src: dict, vod_id: str, proxy_url: str = "") -> dict:
    rule = src.get("rule") or {}
    ua = str(rule.get("userAgent") or "")
    base_url = str(rule.get("baseURL") or "")
    if rule.get("chapterMode") == "api" and isinstance(rule.get("chapterApiConfig"), dict):
        cfg = rule["chapterApiConfig"]
        data = _kazumi_api_request(cfg.get("request") or {}, {"@source": vod_id}, proxy_url=proxy_url, default_ua=ua)
        info = data.get("info") if isinstance(data, dict) and isinstance(data.get("info"), dict) else (data.get("data") if isinstance(data, dict) and isinstance(data.get("data"), dict) else data)
        fmt = str(cfg.get("format") or "delimited").lower()
        lines = []
        if fmt == "nested":
            roads_raw = _jsonpath_get(data, cfg.get("roadsPath") or "$")
            roads_list = roads_raw if isinstance(roads_raw, list) else ([roads_raw] if isinstance(roads_raw, dict) else [])
            ep_page_cfg = cfg.get("episodePage")
            for idx, rd in enumerate(roads_list):
                rname = str(_jsonpath_get(rd, cfg.get("roadNamePath") or "") or f"线路 {idx + 1}").strip()
                eps_raw = _jsonpath_get(rd, cfg.get("episodesPath") or "$.episodes[*]")
                if not isinstance(eps_raw, list):
                    continue
                eps = []
                for eidx, ep in enumerate(eps_raw):
                    etitle = str(_jsonpath_get(ep, cfg.get("episodeNamePath") or "$.title") or f"第 {eidx + 1} 集").strip()
                    # Prefer direct m3u8/mp4 field on episode if present
                    direct_u = ""
                    if isinstance(ep, dict):
                        for cand_k in ("play_url", "video_url", "m3u8", "url", "streamUrl", "videoUrl"):
                            v = str(ep.get(cand_k) or "").strip()
                            if v.startswith(("http://", "https://")) and (".m3u8" in v.lower() or ".mp4" in v.lower()):
                                direct_u = v
                                break
                    if direct_u:
                        eps.append({"title": etitle, "url": direct_u})
                    else:
                        eval_raw = str(_jsonpath_get(ep, cfg.get("episodeUrlPath") or "$.url") or "").strip()
                        if not eval_raw:
                            continue
                        eurl = _build_episode_page_url(ep_page_cfg, vod_id, eval_raw)
                        need_res = not (".m3u8" in eurl.lower() or ".mp4" in eurl.lower())
                        eps.append({"title": etitle, "url": eurl, "need_resolve": need_res})
                if eps:
                    is_dir = any(not e.get("need_resolve") for e in eps)
                    lines.append({"name": rname, "is_m3u8": is_dir, "episodes": eps})
        else:
            from_str = str(_jsonpath_get(data, cfg.get("roadNamesPath") or "$.info.vod_play_from") or "")
            url_str = str(_jsonpath_get(data, cfg.get("roadEpisodesPath") or "$.info.vod_play_url") or "")
            lines = _parse_play_lines(from_str, url_str)

        pic = str((info.get("vod_pic") or info.get("cover") or info.get("cover_url") or "") if isinstance(info, dict) else "").strip()
        if pic.startswith("/"):
            pic = urljoin(base_url, pic)
        vname = str((info.get("vod_name") or info.get("title") or info.get("name") or vod_id) if isinstance(info, dict) else vod_id)
        return {
            "source_key": src["key"],
            "source_name": src["name"],
            "vod_id": str(vod_id),
            "name": vname,
            "pic": pic,
            "remarks": str((info.get("vod_remarks") or info.get("status") or "") if isinstance(info, dict) else ""),
            "type_name": "动漫",
            "year": str((info.get("vod_year") or info.get("year") or "") if isinstance(info, dict) else ""),
            "area": str((info.get("vod_area") or "") if isinstance(info, dict) else ""),
            "score": str((info.get("vod_score") or "") if isinstance(info, dict) else ""),
            "content": _strip_html((info.get("vod_content") or info.get("vod_blurb") or info.get("description") or "") if isinstance(info, dict) else ""),
            "lines": lines,
        }

    # HTML detail page fallback -> parse play links
    detail_url = vod_id if str(vod_id).startswith(("http://", "https://")) else urljoin(base_url, str(vod_id))
    raw_bytes, final_u = _http_open(detail_url, proxy_url=proxy_url, timeout=9, headers={"User-Agent": ua or UA})
    html_txt = raw_bytes.decode("utf-8", errors="ignore")
    tm = re.search(r"<h1[^>]*>(.*?)</h1>", html_txt, re.I | re.S) or re.search(r"<title[^>]*>(.*?)</title>", html_txt, re.I | re.S)
    title = _strip_html(_html.unescape(tm.group(1))) if tm else "番剧"
    eps = []
    seen = set()
    for m in re.finditer(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', html_txt, re.I | re.S):
        raw_href = m.group(1).strip()
        if not raw_href or raw_href.startswith(("#", "javascript:")) or "#" in raw_href:
            continue
        low_h = raw_href.lower()
        if any(bad in low_h for bad in ("/type/", "/label/", "/search", "/detail/", "/voddetail/", "comment", "gbook", "user")):
            continue
        if not any(k in low_h for k in ("/play/", "/vod/play", "/vodplay/", "/bgmplay/", "/watch/", "/ep/", "/p/", "-play-", "play-")):
            continue
        href = urljoin(final_u, raw_href)
        ep_t = _strip_html(_html.unescape(m.group(2)))
        if not ep_t or len(ep_t) > 36 or href in seen or any(b in ep_t for b in ("立即播放", "在线播放", "下载", "报错", "倒序", "正序")):
            continue
        seen.add(href)
        eps.append({"title": ep_t, "url": href, "need_resolve": True})
    return {
        "source_key": src["key"],
        "source_name": src["name"],
        "vod_id": str(vod_id),
        "name": title,
        "pic": "",
        "remarks": f"共 {len(eps)} 集",
        "type_name": "动漫",
        "year": "",
        "area": "",
        "score": "",
        "content": "",
        "lines": [{"name": rule.get("name") or src["name"], "is_m3u8": True, "episodes": eps}] if eps else [],
    }


def resolve_episode_url(page_url: str, proxy_url: str = "") -> dict:
    """Resolve an HTML episode page to either direct .m3u8/.mp4 media URL or embeddable player iframe."""
    low = page_url.lower()
    if ".m3u8" in low or ".mp4" in low:
        return {"url": page_url, "mode": "direct"}
    raw_bytes, final_u = _http_open(page_url, proxy_url=proxy_url, timeout=9)
    html_txt = raw_bytes.decode("utf-8", errors="ignore")
    media_u = _extract_player_aaaa_url(html_txt)
    if media_u:
        return {"url": media_u, "mode": "direct"}

    # Check player iframe inside page
    iframes = re.findall(r'<iframe[^>]+src=["\']([^"\']+)["\']', html_txt, re.I)
    for ifr in iframes:
        abs_ifr = urljoin(final_u, ifr.strip())
        if not abs_ifr.startswith(("http://", "https://")):
            continue
        if any(bad in abs_ifr.lower() for bad in ("google", "doubleclick", "ads", "baidu", "cnzz")):
            continue
        # Follow one hop to see if iframe HTML exposes raw .m3u8/.mp4
        try:
            ib, _ = _http_open(abs_ifr, proxy_url=proxy_url, timeout=6, headers={"Referer": final_u})
            inner_u = _extract_player_aaaa_url(ib.decode("utf-8", errors="ignore"))
            if inner_u:
                return {"url": inner_u, "mode": "direct"}
        except Exception:
            pass
        # Return iframe player directly so browser can play encrypted JS players natively!
        return {"url": abs_ifr, "mode": "iframe"}

    raise RuntimeError("未能解析播放地址，建议点击右上角「⇄ 换源搜索」切至 GiriGiri爱 / 魔都 / 量子等直链源")


# ================= User Data (Favorites & Watch Progress) =================
def load_userdata(base_dir: str) -> dict:
    d = _load_json(_userdata_path(base_dir), None)
    if not isinstance(d, dict):
        return {"favorites": [], "history": []}
    favs = d.get("favorites") if isinstance(d.get("favorites"), list) else []
    hist = d.get("history") if isinstance(d.get("history"), list) else []
    return {"favorites": favs, "history": hist}


def toggle_favorite(base_dir: str, item: dict) -> dict:
    uid = f"{item.get('source_key')}:{item.get('vod_id')}"
    with _lock:
        d = load_userdata(base_dir)
        favs = d["favorites"]
        idx = next((i for i, x in enumerate(favs) if f"{x.get('source_key')}:{x.get('vod_id')}" == uid), -1)
        if idx >= 0:
            favs.pop(idx)
            is_fav = False
        elif item.get("favorite") is False:
            is_fav = False
        else:
            favs.insert(0, {
                "source_key": str(item.get("source_key") or ""),
                "source_name": str(item.get("source_name") or ""),
                "vod_id": str(item.get("vod_id") or ""),
                "name": str(item.get("name") or "")[:100],
                "pic": str(item.get("pic") or ""),
                "remarks": str(item.get("remarks") or ""),
                "year": str(item.get("year") or ""),
                "bgm_id": int(item.get("bgm_id") or 0),
                "added_at": int(time.time()),
            })
            d["favorites"] = favs[:120]
            is_fav = True
        _save_json(_userdata_path(base_dir), d)
    return {"ok": True, "is_fav": is_fav, "favorites": d["favorites"]}


def save_watch_progress(base_dir: str, item: dict) -> dict:
    action = str(item.get("action") or "save").strip().lower()
    with _lock:
        d = load_userdata(base_dir)
        if action == "clear":
            d["history"] = []
            _save_json(_userdata_path(base_dir), d)
            return {"ok": True, "history": []}
        uid = f"{item.get('source_key')}:{item.get('vod_id')}"
        hist = [x for x in d["history"] if f"{x.get('source_key')}:{x.get('vod_id')}" != uid]
        if action == "delete":
            d["history"] = hist
            _save_json(_userdata_path(base_dir), d)
            return {"ok": True, "history": hist}
        hist.insert(0, {
            "source_key": str(item.get("source_key") or ""),
            "source_name": str(item.get("source_name") or ""),
            "vod_id": str(item.get("vod_id") or ""),
            "name": str(item.get("name") or "")[:100],
            "pic": str(item.get("pic") or ""),
            "ep_index": int(item.get("ep_index") or 0),
            "ep_title": str(item.get("ep_title") or ""),
            "line_index": int(item.get("line_index") or 0),
            "position": float(item.get("position") or 0),
            "duration": float(item.get("duration") or 0),
            "updated_at": int(time.time()),
        })
        d["history"] = hist[:80]
        _save_json(_userdata_path(base_dir), d)
    return {"ok": True, "history": d["history"]}


# ================= Common Parsers =================
def _strip_html(s: str) -> str:
    txt = re.sub(r"<[^>]+>", "", str(s or ""))
    return re.sub(r"\s+", " ", txt).strip()


def _parse_play_lines(vod_play_from: str, vod_play_url: str) -> list:
    froms = [x.strip() for x in str(vod_play_from or "").split("$$$")]
    urls = [x.strip() for x in str(vod_play_url or "").split("$$$")]
    lines = []
    for idx, block in enumerate(urls):
        if not block:
            continue
        lname = froms[idx] if idx < len(froms) and froms[idx] else f"线路 {idx + 1}"
        eps = []
        for seg in block.split("#"):
            seg = seg.strip()
            if not seg:
                continue
            if "$" in seg:
                etitle, eurl = seg.split("$", 1)
            else:
                etitle, eurl = f"第 {len(eps) + 1} 集", seg
            eurl = eurl.strip()
            if not eurl.startswith(("http://", "https://")):
                continue
            eps.append({"title": etitle.strip() or f"第 {len(eps) + 1} 集", "url": eurl})
        if not eps:
            continue
        is_direct = any((".m3u8" in e["url"].lower() or ".mp4" in e["url"].lower()) for e in eps)
        lines.append({"name": lname, "is_m3u8": is_direct, "episodes": eps})
    lines.sort(key=lambda x: (not x["is_m3u8"], -len(x["episodes"])))
    return lines


def _normalize_vod_item(raw: dict, source: dict) -> dict:
    return {
        "source_key": source["key"],
        "source_name": source["name"],
        "vod_id": str(raw.get("vod_id") or ""),
        "name": str(raw.get("vod_name") or "").strip(),
        "pic": str(raw.get("vod_pic") or "").strip(),
        "remarks": str(raw.get("vod_remarks") or "").strip(),
        "type_name": str(raw.get("type_name") or "").strip(),
        "year": str(raw.get("vod_year") or "").strip(),
        "area": str(raw.get("vod_area") or "").strip(),
        "score": str(raw.get("vod_score") or "").strip(),
        "blurb": _strip_html(raw.get("vod_blurb") or raw.get("vod_content") or "")[:240],
        "updated": str(raw.get("vod_time") or "").strip(),
    }


# ================= Bangumi Metadata Engine (Kazumi Style) =================
def _norm_bgm_img(imgs: dict) -> str:
    if not isinstance(imgs, dict):
        return ""
    pic = imgs.get("large") or imgs.get("common") or imgs.get("medium") or ""
    if pic.startswith("http://"):
        pic = "https://" + pic[7:]
    return pic


def get_bgm_trending(limit: int = 24, offset: int = 0, proxy_url: str = "") -> list:
    now = time.time()
    if offset == 0:
        with _lock:
            if _bgm_trend_cache["data"] is not None and (now - _bgm_trend_cache["ts"]) < 1800:
                return _bgm_trend_cache["data"]
    url = f"https://next.bgm.tv/p1/trending/subjects?type=2&limit={int(limit)}&offset={int(offset)}"
    raw = _fetch_json(url, proxy_url=proxy_url, timeout=10)
    out = []
    for entry in (raw.get("data") or []):
        sub = entry.get("subject") if isinstance(entry.get("subject"), dict) else entry
        rating = sub.get("rating") or {}
        name_cn = str(sub.get("nameCN") or sub.get("name_cn") or "").strip()
        name_jp = str(sub.get("name") or "").strip()
        out.append({
            "bgm_id": sub.get("id"),
            "name": name_cn or name_jp,
            "name_jp": name_jp,
            "pic": _norm_bgm_img(sub.get("images")),
            "score": rating.get("score") or 0,
            "rank": rating.get("rank") or 0,
            "info": str(sub.get("info") or sub.get("date") or ""),
            "count": int(entry.get("count") or 0),
        })
    if offset == 0 and out:
        with _lock:
            _bgm_trend_cache["ts"] = now
            _bgm_trend_cache["data"] = out
    return out


def get_bgm_calendar(proxy_url: str = "") -> list:
    now = time.time()
    with _lock:
        if _bgm_cal_cache["data"] is not None and (now - _bgm_cal_cache["ts"]) < 3 * 3600:
            return _bgm_cal_cache["data"]
    raw = _fetch_json("https://api.bgm.tv/calendar", proxy_url=proxy_url, timeout=10)
    days = []
    for day_obj in (raw or []):
        wd = day_obj.get("weekday") or {}
        items = []
        for it in (day_obj.get("items") or []):
            rating = it.get("rating") or {}
            name_cn = str(it.get("name_cn") or "").strip()
            name_jp = str(it.get("name") or "").strip()
            items.append({
                "bgm_id": it.get("id"),
                "name": name_cn or name_jp,
                "name_jp": name_jp,
                "pic": _norm_bgm_img(it.get("images")),
                "score": rating.get("score") or 0,
                "air_date": str(it.get("air_date") or ""),
            })
        days.append({
            "weekday_id": wd.get("id", 1),
            "weekday": wd.get("cn") or wd.get("en") or "",
            "items": items,
        })
    with _lock:
        _bgm_cal_cache["ts"] = now
        _bgm_cal_cache["data"] = days
    return days


def get_bgm_browse(tag: str = "", sort: str = "rank", page: int = 1, proxy_url: str = "") -> dict:
    limit = 20
    offset = max(0, (int(page) - 1) * limit)
    sort_mode = sort if sort in ("rank", "heat", "score") else "rank"
    ck = f"{tag}|{sort_mode}|{int(page)}"
    cached = _lru_get(_browse_cache, ck, 1800)
    if cached is not None:
        return cached
    flt = {"type": [2]}
    if sort_mode in ("rank", "score"):
        # Bangumi sorts unranked items (rank=0) before rank=1 unless filtered with rank>0
        flt["rank"] = [">0"]
    if tag and tag != "全部":
        flt["tag"] = [tag]
    payload = {"sort": sort_mode, "filter": flt}
    raw = _fetch_json(
        f"https://api.bgm.tv/v0/search/subjects?limit={limit}&offset={offset}",
        proxy_url=proxy_url,
        timeout=10,
        headers={"Content-Type": "application/json"},
        method="POST",
        body=json.dumps(payload).encode("utf-8"),
    )
    items = []
    for sub in (raw.get("data") or []):
        rating = sub.get("rating") or {}
        name_cn = str(sub.get("name_cn") or "").strip()
        name_jp = str(sub.get("name") or "").strip()
        tags = [t.get("name") for t in (sub.get("tags") or [])[:4] if isinstance(t, dict) and t.get("name")]
        items.append({
            "bgm_id": sub.get("id"),
            "name": name_cn or name_jp,
            "name_jp": name_jp,
            "pic": _norm_bgm_img(sub.get("images")),
            "score": rating.get("score") or sub.get("score") or 0,
            "rank": rating.get("rank") or sub.get("rank") or 0,
            "date": str(sub.get("date") or ""),
            "eps": int(sub.get("eps") or 0),
            "tags": tags,
        })
    total = int(raw.get("total") or len(items))
    result = {"items": items, "page": int(page), "total": total, "pagecount": max(1, (total + limit - 1) // limit)}
    if items:
        _lru_put(_browse_cache, ck, result, _BROWSE_CACHE_MAX)
    return result


def get_bgm_subject(subject_id: int, proxy_url: str = "") -> dict:
    ck = str(int(subject_id))
    cached = _lru_get(_subject_cache, ck, 3600)
    if cached is not None:
        return cached
    sub = _fetch_json(f"https://api.bgm.tv/v0/subjects/{int(subject_id)}", proxy_url=proxy_url, timeout=10)
    rating = sub.get("rating") or {}
    name_cn = str(sub.get("name_cn") or "").strip()
    name_jp = str(sub.get("name") or "").strip()
    tags = [t.get("name") for t in (sub.get("tags") or [])[:10] if isinstance(t, dict) and t.get("name")]
    result = {
        "bgm_id": sub.get("id"),
        "name": name_cn or name_jp,
        "name_jp": name_jp,
        "pic": _norm_bgm_img(sub.get("images")),
        "score": rating.get("score") or 0,
        "rank": rating.get("rank") or 0,
        "votes": rating.get("total") or 0,
        "date": str(sub.get("date") or ""),
        "eps": int(sub.get("eps") or sub.get("total_episodes") or 0),
        "summary": str(sub.get("summary") or "").strip(),
        "tags": tags,
    }
    _lru_put(_subject_cache, ck, result, _SUBJECT_CACHE_MAX)
    return result


# ================= Multi-Source Latest / Search / Detail =================
def get_latest_anime(base_dir: str, source_key: str = "modu", page: int = 1, proxy_url: str = "") -> dict:
    sources = list_sources(base_dir)
    maccms_sources = [s for s in sources if s.get("kind") == "maccms"]
    src = next((s for s in maccms_sources if s["key"] == source_key), maccms_sources[0] if maccms_sources else None)
    if not src:
        return {"source": None, "page": 1, "pagecount": 1, "items": []}
    cache_key = f"{src['key']}:{page}"
    now = time.time()
    with _cache_lock:
        cached = _latest_cache.get(cache_key)
        if cached and (now - cached["ts"]) < 300:
            _latest_cache.move_to_end(cache_key)
            return cached["data"]
    sep = "&" if "?" in src["api"] else "?"
    url = f"{src['api']}{sep}ac=detail&pg={max(1, int(page))}"
    raw = _fetch_json(url, proxy_url=proxy_url, timeout=9)
    items = [_normalize_vod_item(x, src) for x in (raw.get("list") or []) if x.get("vod_name")]
    if not src.get("anime_only"):
        anime_items = [x for x in items if any(k in x["type_name"] for k in ("动漫", "动画", "番剧", "日漫", "国漫"))]
        if len(anime_items) >= 4:
            items = anime_items
    result = {
        "source": src,
        "page": int(raw.get("page") or page),
        "pagecount": int(raw.get("pagecount") or 1),
        "items": items,
    }
    with _cache_lock:
        _latest_cache[cache_key] = {"ts": now, "data": result}
        _latest_cache.move_to_end(cache_key)
        while len(_latest_cache) > _LATEST_CACHE_MAX:
            _latest_cache.popitem(last=False)
    return result


def search_anime(base_dir: str, keyword: str, source_key: str = "all", proxy_url: str = "") -> dict:
    kw = (keyword or "").strip()
    if not kw:
        return {"keyword": "", "items": []}
    sck = f"{source_key or 'all'}::{kw.lower()}"
    cached = _lru_get(_search_cache, sck, 300)
    if cached is not None:
        return cached
    sources = [s for s in list_sources(base_dir) if s.get("enabled", True)]
    if source_key and source_key != "all":
        targets = [s for s in sources if s["key"] == source_key]
    else:
        targets = sources[:5]  # Top 5 sources (includes giriGiriLove + Modu + Baofeng + Liangzi + Jisu)

    def _search_one(src):
        if src.get("kind") == "kazumi":
            return _search_kazumi_source(src, kw, proxy_url=proxy_url)
        sep = "&" if "?" in src["api"] else "?"
        url = f"{src['api']}{sep}ac=detail&wd={quote(kw)}"
        raw = _fetch_json(url, proxy_url=proxy_url, timeout=7)
        out = []
        for x in (raw.get("list") or [])[:15]:
            if not x.get("vod_name"):
                continue
            item = _normalize_vod_item(x, src)
            lines = _parse_play_lines(x.get("vod_play_from", ""), x.get("vod_play_url", ""))
            item["has_m3u8"] = any(l["is_m3u8"] for l in lines)
            item["ep_count"] = max((len(l["episodes"]) for l in lines), default=0)
            out.append(item)
        return out

    all_items = []
    with ThreadPoolExecutor(max_workers=min(5, max(1, len(targets)))) as ex:
        futs = {ex.submit(_search_one, s): s for s in targets}
        for fut in as_completed(futs):
            try:
                all_items.extend(fut.result())
            except Exception:
                continue

    kw_low = kw.lower()
    def _rank(it):
        n = it["name"].lower()
        exact = 0 if n == kw_low else (1 if kw_low in n else 2)
        is_ani = 0 if (it["source_key"] in ("kz_giriGiriLove", "modu") or any(k in it["type_name"] for k in ("动漫", "动画", "番剧", "日漫", "国漫"))) else 1
        has_m = 0 if it.get("has_m3u8") else 1
        return (is_ani, exact, has_m, -int(it.get("ep_count") or 0))

    all_items.sort(key=_rank)
    result = {"keyword": kw, "items": all_items[:70]}
    if all_items:
        _lru_put(_search_cache, sck, result, _SEARCH_CACHE_MAX)
    return result


def get_anime_detail(base_dir: str, source_key: str, vod_id: str, proxy_url: str = "") -> dict:
    dck = f"{source_key}::{vod_id}"
    cached = _lru_get(_detail_cache, dck, 600)
    if cached is not None:
        return cached
    sources = list_sources(base_dir)
    src = next((s for s in sources if s["key"] == source_key), None)
    if not src:
        raise ValueError(f"未找到番剧源：{source_key}")
    if src.get("kind") == "kazumi":
        item = _detail_kazumi_source(src, vod_id, proxy_url=proxy_url)
        _lru_put(_detail_cache, dck, item, _DETAIL_CACHE_MAX)
        return item
    sep = "&" if "?" in src["api"] else "?"
    url = f"{src['api']}{sep}ac=detail&ids={quote(str(vod_id))}"
    raw = _fetch_json(url, proxy_url=proxy_url, timeout=9)
    lst = raw.get("list") or []
    if not lst:
        raise ValueError("未找到该番剧详情")
    v = lst[0]
    item = _normalize_vod_item(v, src)
    item["content"] = _strip_html(v.get("vod_content") or v.get("vod_blurb") or "")
    item["actor"] = str(v.get("vod_actor") or "").strip()
    item["director"] = str(v.get("vod_director") or "").strip()
    item["lines"] = _parse_play_lines(v.get("vod_play_from", ""), v.get("vod_play_url", ""))
    _lru_put(_detail_cache, dck, item, _DETAIL_CACHE_MAX)
    return item


# ================= Real-Time Danmaku Engine (Bilibili Public + Optional DanDanPlay) =================
def _clean_anime_title(title: str) -> str:
    s = re.sub(r"[【\[（(].*?[】\]）)]", "", str(title or "")).strip()
    s = re.sub(r"\s*(第[0-9一二三四五六七八九十]+[季部期]|Season\s*\d+|OVA|剧场版|完整版|高清|BD|TV).*$", "", s, flags=re.I).strip()
    return s or str(title or "").strip()


def _parse_bili_xml_danmaku(raw_bytes: bytes, max_items: int = 1600) -> list:
    try:
        xml_txt = zlib.decompress(raw_bytes, -zlib.MAX_WBITS).decode("utf-8", errors="ignore")
    except Exception:
        xml_txt = raw_bytes.decode("utf-8", errors="ignore")
    out = []
    try:
        root = ET.fromstring(xml_txt)
        for d in root.findall("d"):
            p = (d.attrib.get("p") or "").split(",")
            txt = (d.text or "").strip()
            if len(p) < 4 or not txt:
                continue
            try:
                t = round(float(p[0]), 2)
                mode = int(p[1])  # 1/2/3 scroll, 4 bottom, 5 top
                color_int = int(p[3])
                color_hex = f"#{color_int & 0xFFFFFF:06x}"
            except ValueError:
                continue
            out.append({"t": t, "m": 5 if mode == 5 else (4 if mode == 4 else 1), "c": color_hex, "s": txt[:80]})
    except Exception:
        pass
    out.sort(key=lambda x: x["t"])
    if len(out) > max_items:
        step = len(out) / max_items
        out = [out[int(i * step)] for i in range(max_items)]
    return out


def _fetch_dandan_danmaku(title: str, ep_num: int, appid: str, secret: str, proxy_url: str = "") -> dict:
    ts = int(time.time())
    def _dd_get(path_only: str, query: str = ""):
        sig_src = f"{appid}{ts}{path_only}{secret}"
        sig = base64.b64encode(hashlib.sha256(sig_src.encode("utf-8")).digest()).decode("ascii")
        url = f"https://api.dandanplay.net{path_only}" + (f"?{query}" if query else "")
        return _fetch_json(
            url,
            proxy_url=proxy_url,
            timeout=8,
            headers={"X-Auth": "1", "X-AppId": appid, "X-Timestamp": str(ts), "X-Signature": sig},
        )
    sr = _dd_get("/api/v2/search/episodes", urlencode({"anime": title}))
    animes = sr.get("animes") or []
    if not animes:
        return {"source": "弹弹play", "count": 0, "comments": []}
    eps = animes[0].get("episodes") or []
    if not eps:
        return {"source": "弹弹play", "count": 0, "comments": []}
    idx = max(0, min(ep_num - 1, len(eps) - 1))
    ep_id = eps[idx]["episodeId"]
    cm = _dd_get(f"/api/v2/comment/{ep_id}", "withRelated=true")
    out = []
    for c in (cm.get("comments") or []):
        p = str(c.get("p") or "").split(",")
        txt = str(c.get("m") or "").strip()
        if len(p) < 3 or not txt:
            continue
        try:
            t = round(float(p[0]), 2)
            m = int(p[1])
            col = f"#{int(p[2]) & 0xFFFFFF:06x}"
            out.append({"t": t, "m": m, "c": col, "s": txt[:80]})
        except ValueError:
            continue
    out.sort(key=lambda x: x["t"])
    return {"source": f"弹弹play · {animes[0].get('animeTitle', '')}", "count": len(out), "comments": out[:1600]}


def get_danmaku(base_dir: str, title: str, ep_num: int = 1, proxy_url: str = "") -> dict:
    clean_kw = _clean_anime_title(title)
    ep_i = max(1, int(ep_num or 1))
    ck = f"{clean_kw}::{ep_i}"
    now = time.time()
    with _cache_lock:
        cached = _dm_cache.get(ck)
        if cached and (now - cached["ts"]) < 1800:
            _dm_cache.move_to_end(ck)
            return cached["data"]

    cfg = load_anime_config(base_dir)
    # 1. Optional user-configured DanDanPlay
    if cfg["dandan_appid"] and cfg["dandan_secret"]:
        try:
            dd = _fetch_dandan_danmaku(clean_kw, ep_i, cfg["dandan_appid"], cfg["dandan_secret"], proxy_url=proxy_url)
            if dd.get("comments"):
                with _cache_lock:
                    _dm_cache[ck] = {"ts": now, "data": dd}
                    _dm_cache.move_to_end(ck)
                    while len(_dm_cache) > _DM_CACHE_MAX:
                        _dm_cache.popitem(last=False)
                return dd
        except Exception:
            pass

    # 2. Zero-config Bilibili public anime/ft danmaku XML (direct China IP fast)
    hdrs = {"Cookie": "buvid3=infoc;", "Referer": "https://www.bilibili.com/"}
    for stype in ("media_bangumi", "media_ft"):
        try:
            sr = _fetch_json(
                f"https://api.bilibili.com/x/web-interface/search/type?search_type={stype}&keyword={quote(clean_kw)}",
                proxy_url=proxy_url,
                timeout=7,
                headers=hdrs,
                prefer_direct=True,
            )
            results = (sr.get("data") or {}).get("result") or []
            if not results:
                continue
            top = results[0]
            sid = top.get("season_id")
            if not sid:
                continue
            sea = _fetch_json(
                f"https://api.bilibili.com/pgc/view/web/season?season_id={sid}",
                proxy_url=proxy_url,
                timeout=7,
                headers={"Referer": "https://www.bilibili.com/"},
                prefer_direct=True,
            )
            eps = (sea.get("result") or {}).get("episodes") or []
            if not eps:
                continue
            # Match episode by index or title number
            chosen = None
            for e in eps:
                et = str(e.get("title") or "").strip()
                if et == str(ep_i) or et == f"{ep_i:02d}":
                    chosen = e
                    break
            if chosen is None:
                chosen = eps[min(ep_i - 1, len(eps) - 1)]
            cid = chosen.get("cid")
            if not cid:
                continue
            xml_bytes, _ = _http_open(f"https://comment.bilibili.com/{cid}.xml", proxy_url=proxy_url, timeout=8, prefer_direct=True)
            comments = _parse_bili_xml_danmaku(xml_bytes)
            btitle = _strip_html(top.get("title") or clean_kw)
            res = {"source": f"B站弹幕 · {btitle} 第{chosen.get('title') or ep_i}话", "count": len(comments), "comments": comments}
            with _cache_lock:
                _dm_cache[ck] = {"ts": now, "data": res}
                _dm_cache.move_to_end(ck)
                while len(_dm_cache) > _DM_CACHE_MAX:
                    _dm_cache.popitem(last=False)
            return res
        except Exception:
            continue
    return {"source": "暂无匹配弹幕", "count": 0, "comments": []}


# ================= trace.moe Image-to-Anime Search =================
def trace_anime_by_image(img_bytes: bytes, content_type: str = "image/jpeg", proxy_url: str = "") -> list:
    raw = _fetch_json(
        "https://api.trace.moe/search?anilistInfo",
        proxy_url=proxy_url,
        timeout=15,
        headers={"Content-Type": content_type or "image/jpeg"},
        method="POST",
        body=img_bytes,
    )
    out = []
    for r in (raw.get("result") or [])[:6]:
        ani = r.get("anilist") if isinstance(r.get("anilist"), dict) else {}
        titles = ani.get("title") if isinstance(ani.get("title"), dict) else {}
        name = titles.get("native") or titles.get("romaji") or titles.get("english") or str(r.get("filename") or "")
        sim = round(float(r.get("similarity") or 0) * 100, 1)
        sec = int(float(r.get("from") or 0))
        out.append({
            "name": name,
            "romaji": titles.get("romaji") or "",
            "english": titles.get("english") or "",
            "episode": r.get("episode") or 1,
            "time_sec": sec,
            "time_str": f"{sec // 60:02d}:{sec % 60:02d}",
            "similarity": sim,
            "image": str(r.get("image") or ""),
            "filename": str(r.get("filename") or ""),
        })
    return out
