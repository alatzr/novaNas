"""Pure-stdlib Z-Library EAPI client: login, search, popular, cover proxy, & background book downloader to /Books."""

import http.cookiejar
import json
import mimetypes
import os
import re
import secrets
import socket
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from ..core.config import DATA_DIR, PICA_CONFIG_PATH
from . import ebook_service

ZLIB_DEFAULT_DOMAIN = "https://z-lib.gd"
ZLIB_FALLBACK_DOMAINS = (
    "https://z-lib.gd",
    "https://zh.z-library.sk",
    "https://z-library.sk",
    "https://1lib.sk",
)
ZLIB_CONFIG_NAME = "zlib_config.json"

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_cfg_lock = threading.RLock()
_cookie_jar = http.cookiejar.CookieJar()
_cookie_lock = threading.Lock()
_domain_cookies: Dict[str, Dict[str, str]] = {}
_warmed_domains: Dict[str, float] = {}
_profile_cache: Dict[str, Any] = {"ts": 0.0, "data": None}

_jobs_lock = threading.RLock()
_jobs: Dict[str, Dict[str, Any]] = {}
_JOB_MAX_HISTORY = 40

# Allowed cover CDN host suffixes to prevent arbitrary SSRF through /api/books/zlib/cover
_COVER_HOST_SUFFIXES = (
    "z-library.sk",
    "1lib.sk",
    "z-lib.gd",
    "z-lib.fm",
    "z-lib.gs",
    "z-lib.id",
    "z-lib.org",
    "cdn-zlib.sk",
    "cdn-zlib.se",
    "cdn-zlib.com",
    "cdn-zlib.org",
    "cdn-zlib.gd",
    "zlibcdn.com",
    "zlibcdn2.com",
    "singlelogin.re",
    "singlelogin.rs",
    "b-ok.cc",
    "booksc.org",
)


def _get_data_dir() -> str:
    env_d = os.environ.get("NOVANAS_DATA_DIR")
    return os.path.realpath(env_d) if env_d else DATA_DIR


def _config_path() -> str:
    return os.path.join(_get_data_dir(), ZLIB_CONFIG_NAME)


def _normalize_domain(domain: str) -> str:
    d = str(domain or "").strip().rstrip("/")
    if not d:
        return ZLIB_DEFAULT_DOMAIN
    if not d.startswith(("http://", "https://")):
        d = "https://" + d
    parsed = urllib.parse.urlparse(d)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ZLIB_DEFAULT_DOMAIN
    return f"{parsed.scheme}://{parsed.netloc}"


def _load_config() -> Dict[str, Any]:
    with _cfg_lock:
        path = _config_path()
        if not os.path.isfile(path):
            return {"domain": ZLIB_DEFAULT_DOMAIN}
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                data.setdefault("domain", ZLIB_DEFAULT_DOMAIN)
                return data
        except Exception:
            pass
        return {"domain": ZLIB_DEFAULT_DOMAIN}


def _save_config(cfg: Dict[str, Any]) -> None:
    with _cfg_lock:
        path = _config_path()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{secrets.token_hex(4)}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, path)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass


def _detect_proxy() -> str:
    """Resolve NovaNAS global proxy (pica_config.json -> env -> local Mihomo 127.0.0.1:7890)."""
    pica_path = os.path.join(_get_data_dir(), "pica_config.json")
    for p in (pica_path, PICA_CONFIG_PATH):
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    d = json.load(f)
                px = str(d.get("proxy") or "").strip()
                if px:
                    return px
            except Exception:
                pass
    for env_k in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        v = os.environ.get(env_k, "").strip()
        if v:
            return v
    # Probe local Mihomo mixed port 7890 silently
    try:
        with socket.create_connection(("127.0.0.1", 7890), timeout=0.15):
            return "http://127.0.0.1:7890"
    except OSError:
        return ""


class _No307AutoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Stop on HTTP 307/308 so our caller can capture Set-Cookie (DiamWall) and rebuild Cookie headers cleanly."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if code in (307, 308):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _build_opener(proxy_url: Optional[str] = None, auto_307: bool = False) -> urllib.request.OpenerDirector:
    px = _detect_proxy() if proxy_url is None else proxy_url
    handlers: List[Any] = [
        urllib.request.HTTPCookieProcessor(_cookie_jar),
        urllib.request.HTTPSHandler(context=ssl.create_default_context()),
    ]
    if not auto_307:
        handlers.insert(0, _No307AutoRedirectHandler())
    if px:
        handlers.insert(0, urllib.request.ProxyHandler({"http": px, "https": px}))
    else:
        handlers.insert(0, urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


def _capture_set_cookies(domain: str, hdrs) -> None:
    if not hdrs:
        return
    host = (urllib.parse.urlparse(domain).hostname or "").lower()
    if not host:
        return
    raw_list = hdrs.get_all("Set-Cookie") if hasattr(hdrs, "get_all") else []
    if not raw_list:
        single = hdrs.get("Set-Cookie")
        if single:
            raw_list = [single]
    if not raw_list:
        return
    bucket = _domain_cookies.setdefault(host, {})
    for sc in raw_list:
        first = str(sc).split(";", 1)[0].strip()
        if "=" in first:
            k, v = first.split("=", 1)
            k = k.strip()
            if k and k not in ("remix_userid", "remix_userkey"):
                bucket[k] = v.strip()


def _warm_domain(domain: str, opener: urllib.request.OpenerDirector) -> None:
    now = time.time()
    if now - _warmed_domains.get(domain, 0.0) < 180:
        return
    req = urllib.request.Request(
        f"{domain}/eapi/info/ok",
        headers={"User-Agent": _UA, "Accept": "application/json"},
    )
    try:
        with opener.open(req, timeout=8) as resp:
            hdrs = resp.headers
            resp.read(256)
        with _cookie_lock:
            _capture_set_cookies(domain, hdrs)
        _warmed_domains[domain] = now
    except urllib.error.HTTPError as e:
        with _cookie_lock:
            _capture_set_cookies(domain, e.headers)
    except Exception:
        pass


def _auth_headers(cfg: Dict[str, Any], domain: str) -> Dict[str, str]:
    headers = {
        "User-Agent": _UA,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Referer": f"{domain}/",
        "Origin": domain,
    }
    host = (urllib.parse.urlparse(domain).hostname or "").lower()
    jar_map: Dict[str, str] = {"siteLanguage": "zh"}
    for ck in _cookie_jar:
        cd = (ck.domain or "").lstrip(".").lower()
        if cd and (host == cd or host.endswith("." + cd)):
            jar_map[ck.name] = ck.value
    for k, v in (_domain_cookies.get(host) or {}).items():
        jar_map[k] = v

    uid = str(cfg.get("remix_userid") or "").strip()
    ukey = str(cfg.get("remix_userkey") or "").strip()
    if uid and ukey:
        jar_map["remix_userid"] = uid
        jar_map["remix_userkey"] = ukey
        headers["remix-userid"] = uid
        headers["remix-userkey"] = ukey
    headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in jar_map.items())
    return headers


def _eapi_request_single(
    domain: str,
    path: str,
    method: str,
    form_fields: Optional[List[Tuple[str, str]]],
    conf: Dict[str, Any],
    timeout: float,
) -> Dict[str, Any]:
    opener = _build_opener()
    _warm_domain(domain, opener)

    url = f"{domain}{path}"
    data = urllib.parse.urlencode(form_fields).encode("utf-8") if form_fields is not None else None

    last_err: Optional[Exception] = None
    for attempt in range(3):
        with _cookie_lock:
            headers = _auth_headers(conf, domain)
        if data is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with opener.open(req, timeout=timeout) as resp:
                hdrs = resp.headers
                raw = resp.read()
            with _cookie_lock:
                _capture_set_cookies(domain, hdrs)
            payload = json.loads(raw.decode("utf-8", "replace"))
            if isinstance(payload, dict):
                return payload
            raise RuntimeError("Z-Library 返回了非 JSON 数据")
        except urllib.error.HTTPError as e:
            with _cookie_lock:
                _capture_set_cookies(domain, e.headers)
            body_raw = b""
            try:
                body_raw = e.read()
            except Exception:
                pass
            if e.code in (307, 308) and attempt < 2:
                _warmed_domains.pop(domain, None)
                continue
            try:
                err_json = json.loads(body_raw.decode("utf-8", "replace"))
                if isinstance(err_json, dict) and err_json.get("error"):
                    raise RuntimeError(str(err_json["error"]))
            except json.JSONDecodeError:
                pass
            last_err = RuntimeError(f"Z-Library HTTP {e.code}")
            break
        except Exception as e:
            last_err = e
            break
    raise last_err or RuntimeError("Z-Library 请求失败")


def _eapi_request(
    path: str,
    method: str = "GET",
    form_fields: Optional[List[Tuple[str, str]]] = None,
    cfg: Optional[Dict[str, Any]] = None,
    domain_override: Optional[str] = None,
    timeout: float = 15.0,
) -> Dict[str, Any]:
    conf = cfg if cfg is not None else _load_config()
    primary = _normalize_domain(domain_override or conf.get("domain") or ZLIB_DEFAULT_DOMAIN)
    candidates = [primary]
    if not domain_override:
        for fb in ZLIB_FALLBACK_DOMAINS:
            if fb not in candidates:
                candidates.append(fb)

    last_err: Optional[Exception] = None
    for idx, dom in enumerate(candidates):
        try:
            return _eapi_request_single(dom, path, method, form_fields, conf, timeout)
        except Exception as e:
            last_err = e
            msg = str(e)
            # Only fail over on edge/DiamWall/gateway/network errors, not user auth/quota errors
            if any(code in msg for code in ("HTTP 513", "HTTP 517", "HTTP 502", "HTTP 503", "HTTP 504", "HTTP 307", "timed out", "SSL", "EOF")):
                if idx + 1 < len(candidates):
                    continue
            raise
    raise last_err or RuntimeError("Z-Library 请求失败")


def _extract_quota(user: Dict[str, Any]) -> Tuple[int, int, int]:
    today = int(user.get("downloads_today") or 0)
    limit = int(user.get("downloads_limit") or 10)
    left = user.get("downloads_today_left")
    if left is None:
        left = max(0, limit - today)
    return today, limit, int(left)


def get_status(refresh_profile: bool = False) -> Dict[str, Any]:
    cfg = _load_config()
    uid = str(cfg.get("remix_userid") or "").strip()
    ukey = str(cfg.get("remix_userkey") or "").strip()
    domain = _normalize_domain(cfg.get("domain") or ZLIB_DEFAULT_DOMAIN)
    proxy = _detect_proxy()

    base = {
        "ok": True,
        "logged_in": bool(uid and ukey),
        "domain": domain,
        "domains": list(ZLIB_FALLBACK_DOMAINS),
        "email": str(cfg.get("email") or ""),
        "name": str(cfg.get("name") or ""),
        "userid": uid,
        "proxy_active": bool(proxy),
        "downloads_today": int(cfg.get("downloads_today") or 0),
        "downloads_limit": int(cfg.get("downloads_limit") or 10),
        "downloads_left": int(cfg.get("downloads_left") if cfg.get("downloads_left") is not None else 10),
    }

    if not base["logged_in"]:
        return base

    now = time.time()
    cached = _profile_cache.get("data")
    if not refresh_profile and cached and (now - _profile_cache.get("ts", 0.0) < 60):
        base.update(cached)
        return base

    try:
        res = _eapi_request("/eapi/user/profile", method="GET", cfg=cfg, timeout=10.0)
        if res.get("success") == 1 and isinstance(res.get("user"), dict):
            user = res["user"]
            today, limit, left = _extract_quota(user)
            upd = {
                "email": str(user.get("email") or base["email"]),
                "name": str(user.get("name") or base["name"]),
                "downloads_today": today,
                "downloads_limit": limit,
                "downloads_left": left,
            }
            _profile_cache["ts"] = now
            _profile_cache["data"] = upd
            base.update(upd)
            # Persist fresh display metadata (without touching tokens)
            cfg.update(upd)
            _save_config(cfg)
    except Exception as e:
        base["profile_warning"] = str(e)
    return base


def login_with_credentials(email: str, password: str, domain: str = "") -> Dict[str, Any]:
    em = str(email or "").strip()
    pw = str(password or "")
    if not em or not pw:
        raise ValueError("请输入 Z-Library 邮箱和密码")

    dom = _normalize_domain(domain or _load_config().get("domain") or ZLIB_DEFAULT_DOMAIN)
    res = _eapi_request(
        "/eapi/user/login",
        method="POST",
        form_fields=[("email", em), ("password", pw)],
        cfg={"domain": dom},
        domain_override=dom,
        timeout=15.0,
    )
    if res.get("success") != 1 or not isinstance(res.get("user"), dict):
        raise ValueError(str(res.get("error") or "登录失败，请检查邮箱密码或代理连接"))

    user = res["user"]
    uid = str(user.get("id") or "").strip()
    ukey = str(user.get("remix_userkey") or "").strip()
    if not uid or not ukey:
        raise ValueError("登录响应缺少账号凭证 (remix_userkey)")

    today, limit, left = _extract_quota(user)
    new_cfg = {
        "domain": dom,
        "remix_userid": uid,
        "remix_userkey": ukey,
        "email": str(user.get("email") or em),
        "name": str(user.get("name") or ""),
        "downloads_today": today,
        "downloads_limit": limit,
        "downloads_left": left,
        "updated_at": int(time.time()),
    }
    _save_config(new_cfg)
    _profile_cache["ts"] = time.time()
    _profile_cache["data"] = {
        "email": new_cfg["email"],
        "name": new_cfg["name"],
        "downloads_today": today,
        "downloads_limit": limit,
        "downloads_left": left,
    }
    return get_status(refresh_profile=False)


def login_with_tokens(remix_userid: str, remix_userkey: str, domain: str = "") -> Dict[str, Any]:
    uid = str(remix_userid or "").strip()
    ukey = str(remix_userkey or "").strip()
    if not uid or not ukey:
        raise ValueError("请填写 remix_userid 与 remix_userkey")
    dom = _normalize_domain(domain or _load_config().get("domain") or ZLIB_DEFAULT_DOMAIN)
    test_cfg = {"domain": dom, "remix_userid": uid, "remix_userkey": ukey}
    res = _eapi_request("/eapi/user/profile", method="GET", cfg=test_cfg, domain_override=dom, timeout=12.0)
    if res.get("success") != 1 or not isinstance(res.get("user"), dict):
        raise ValueError(str(res.get("error") or "凭证验证失败，请检查 remix_userid / remix_userkey"))
    user = res["user"]
    today, limit, left = _extract_quota(user)
    new_cfg = {
        "domain": dom,
        "remix_userid": uid,
        "remix_userkey": ukey,
        "email": str(user.get("email") or ""),
        "name": str(user.get("name") or ""),
        "downloads_today": today,
        "downloads_limit": limit,
        "downloads_left": left,
        "updated_at": int(time.time()),
    }
    _save_config(new_cfg)
    _profile_cache["ts"] = time.time()
    _profile_cache["data"] = {
        "email": new_cfg["email"],
        "name": new_cfg["name"],
        "downloads_today": today,
        "downloads_limit": limit,
        "downloads_left": left,
    }
    return get_status(refresh_profile=False)


def update_domain(domain: str) -> Dict[str, Any]:
    cfg = _load_config()
    cfg["domain"] = _normalize_domain(domain)
    _save_config(cfg)
    _profile_cache["ts"] = 0.0
    return get_status(refresh_profile=True)


def logout() -> Dict[str, Any]:
    cfg = _load_config()
    _save_config({"domain": _normalize_domain(cfg.get("domain") or ZLIB_DEFAULT_DOMAIN)})
    _profile_cache["ts"] = 0.0
    _profile_cache["data"] = None
    return get_status(refresh_profile=False)


def _normalize_book_item(raw: Dict[str, Any]) -> Dict[str, Any]:
    cover = str(raw.get("cover") or "").strip()
    cover_proxy = ""
    if cover.startswith(("http://", "https://")) and "cover-not-exists" not in cover:
        cover_proxy = f"/api/books/zlib/cover?url={urllib.parse.quote(cover, safe='')}"
    ext = str(raw.get("extension") or "").strip().lower()
    desc = re.sub(r"<[^>]+>", " ", str(raw.get("description") or "")).strip()
    desc = re.sub(r"\s+", " ", desc)[:280]
    return {
        "id": str(raw.get("id") or ""),
        "hash": str(raw.get("hash") or ""),
        "title": str(raw.get("title") or "未命名书籍").strip(),
        "author": str(raw.get("author") or "").strip(),
        "year": str(raw.get("year") or "").strip(),
        "language": str(raw.get("language") or "").strip(),
        "publisher": str(raw.get("publisher") or "").strip(),
        "extension": ext,
        "filesize": int(raw.get("filesize") or 0),
        "filesize_str": str(raw.get("filesizeString") or "").strip(),
        "pages": str(raw.get("pages") or "").strip(),
        "cover_url": cover_proxy,
        "quality_score": str(raw.get("qualityScore") or "").strip(),
        "interest_score": str(raw.get("interestScore") or "").strip(),
        "description": desc,
        "supported": ext in ("epub", "pdf", "mobi", "azw", "azw3", "prc", "txt"),
    }


def search_books(
    query: str,
    page: int = 1,
    limit: int = 24,
    extensions: Optional[List[str]] = None,
    languages: Optional[List[str]] = None,
    order: str = "",
) -> Dict[str, Any]:
    cfg = _load_config()
    if not (cfg.get("remix_userid") and cfg.get("remix_userkey")):
        raise PermissionError("请先登录 Z-Library 账号")

    q = str(query or "").strip()
    if not q:
        return get_popular_books()

    pg = max(1, int(page or 1))
    lim = max(1, min(50, int(limit or 24)))
    fields: List[Tuple[str, str]] = [
        ("message", q),
        ("page", str(pg)),
        ("limit", str(lim)),
    ]
    if order and order in ("popular", "bestmatch", "year", "filesize", "date", "titleA", "titleZ"):
        fields.append(("order", order))
    for ext in (extensions or []):
        e = str(ext).strip().lower()
        if e:
            fields.append(("extensions[]", e))
    for lang in (languages or []):
        lg = str(lang).strip().lower()
        if lg:
            fields.append(("languages[]", lg))

    res = _eapi_request("/eapi/book/search", method="POST", form_fields=fields, cfg=cfg, timeout=18.0)
    if res.get("success") != 1:
        raise RuntimeError(str(res.get("error") or "Z-Library 搜索失败"))

    raw_books = res.get("books") or []
    books = [_normalize_book_item(b) for b in raw_books if isinstance(b, dict)]
    pag = res.get("pagination") if isinstance(res.get("pagination"), dict) else {}
    return {
        "ok": True,
        "mode": "search",
        "query": q,
        "page": int(pag.get("current") or pg),
        "total_pages": int(pag.get("total_pages") or (pg + 1 if len(books) >= lim else pg)),
        "total_items": int(pag.get("total_items") or len(books)),
        "books": books,
    }


def get_popular_books(
    feed: str = "recommended",
    page: int = 1,
    limit: int = 24,
    extensions: Optional[List[str]] = None,
) -> Dict[str, Any]:
    cfg = _load_config()
    if not (cfg.get("remix_userid") and cfg.get("remix_userkey")):
        raise PermissionError("请先登录 Z-Library 账号")

    kind = str(feed or "recommended").strip().lower()
    pg = max(1, int(page or 1))
    lim = max(1, min(50, int(limit or 24)))

    if kind == "recommended":
        try:
            res = _eapi_request("/eapi/user/book/recommended", method="GET", cfg=cfg, timeout=15.0)
            raw_books = res.get("books") or []
            if res.get("success") == 1 and raw_books:
                books = [_normalize_book_item(b) for b in raw_books if isinstance(b, dict)]
                if extensions:
                    ext_set = {e.lower() for e in extensions if e}
                    filtered = [b for b in books if b["extension"] in ext_set]
                    if filtered:
                        books = filtered
                return {
                    "ok": True,
                    "mode": "recommended",
                    "feed": "recommended",
                    "query": "",
                    "page": 1,
                    "total_pages": 1,
                    "total_items": len(books),
                    "books": books,
                }
        except Exception:
            pass
        kind = "chinese"

    if kind == "chinese":
        fields: List[Tuple[str, str]] = [
            ("message", ""),
            ("languages[]", "chinese"),
            ("order", "popular"),
            ("page", str(pg)),
            ("limit", str(lim)),
        ]
        for ext in (extensions or []):
            e = str(ext).strip().lower()
            if e:
                fields.append(("extensions[]", e))
        res = _eapi_request("/eapi/book/search", method="POST", form_fields=fields, cfg=cfg, timeout=18.0)
        if res.get("success") != 1:
            raise RuntimeError(str(res.get("error") or "获取中文热门榜失败"))
        raw_books = res.get("books") or []
        books = [_normalize_book_item(b) for b in raw_books if isinstance(b, dict)]
        pag = res.get("pagination") if isinstance(res.get("pagination"), dict) else {}
        return {
            "ok": True,
            "mode": "chinese",
            "feed": "chinese",
            "query": "",
            "page": int(pag.get("current") or pg),
            "total_pages": int(pag.get("total_pages") or (pg + 1 if len(books) >= lim else pg)),
            "total_items": int(pag.get("total_items") or len(books)),
            "books": books,
        }

    res = _eapi_request("/eapi/book/most-popular", method="GET", cfg=cfg, timeout=15.0)
    if res.get("success") != 1:
        raise RuntimeError(str(res.get("error") or "获取热门榜单失败"))
    raw_books = res.get("books") or []
    books = [_normalize_book_item(b) for b in raw_books if isinstance(b, dict)]
    if extensions:
        ext_set = {e.lower() for e in extensions if e}
        books = [b for b in books if b["extension"] in ext_set]
    return {
        "ok": True,
        "mode": "global",
        "feed": "global",
        "query": "",
        "page": 1,
        "total_pages": 1,
        "total_items": len(books),
        "books": books,
    }


def _is_allowed_cover_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            return False
        host = p.hostname.lower()
        if re.search(r"(?:^|\.)cdn-zlib\.[a-z]{2,4}$", host):
            return True
        return any(host == suf or host.endswith("." + suf) for suf in _COVER_HOST_SUFFIXES)
    except Exception:
        return False


def fetch_cover(url: str) -> Optional[Tuple[bytes, str]]:
    u = str(url or "").strip()
    if not _is_allowed_cover_url(u):
        return None
    opener = _build_opener()
    req = urllib.request.Request(u, headers={"User-Agent": _UA, "Accept": "image/*,*/*;q=0.8"})
    try:
        with opener.open(req, timeout=10) as resp:
            ct = resp.headers.get("Content-Type") or mimetypes.guess_type(u)[0] or "image/jpeg"
            data = resp.read(5 * 1024 * 1024)
            if not data:
                return None
            return data, ct.split(";", 1)[0].strip()
    except Exception:
        return None


def _truncate_utf8_bytes(text: str, max_bytes: int) -> str:
    """Safely truncate a string so its UTF-8 byte length never exceeds max_bytes (Linux NAME_MAX=255)."""
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    # Decode with ignore to avoid splitting a multi-byte UTF-8 sequence
    return raw[:max_bytes].decode("utf-8", errors="ignore").rstrip(" _-.,;([（【")


def clean_zlib_filename(title: str, author: str, extension: str, server_name: str = "") -> str:
    """Produce a crisp, filesystem-safe filename (<= 180 UTF-8 bytes) without noisy blurbs."""
    ext = str(extension or "").strip().lower().lstrip(".")
    if not ext and server_name:
        ext = os.path.splitext(server_name)[1].lower().lstrip(".")
    if ext == "azw3":
        ext = "azw"
    if not ext:
        ext = "epub"

    base = str(title or "").strip()
    if not base and server_name:
        base = os.path.splitext(server_name)[0]
    # Strip common Z-Library mirror suffixes
    base = re.sub(r"\s*\((?:Z-Library|z-lib\.org|1lib\.[^)]+|z-library\.[^)]+)\)\s*", " ", base, flags=re.I)
    base = re.sub(r"[_\s]*(?:y_sk|1lib_sk|z_lib_sk|z-lib\.org|z-library\.sk)[,_\s]*", " ", base, flags=re.I)
    # Strip overly long promotional blurbs inside 【...】 when a real title precedes/follows them
    stripped_blurb = re.sub(r"【[^】]{16,}】", " ", base).strip()
    if stripped_blurb and len(stripped_blurb) >= 2:
        base = stripped_blurb
    base = re.sub(r"\s+", " ", base).strip(" _-.,;")

    au = str(author or "").strip()
    au = re.sub(r"\s+", " ", au).strip(" _-.,;")
    if au and len(au) <= 28 and au.lower() not in base.lower():
        stem = f"{base} - {au}"
    else:
        stem = base or "ebook"

    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", stem).strip(" .")
    # Cap strictly by UTF-8 BYTES (160 bytes leaves generous headroom for _bookid + .ext + temp suffix << 255)
    stem = _truncate_utf8_bytes(stem, 160) or "ebook"
    return f"{stem}.{ext}"


def _prune_old_jobs() -> None:
    if len(_jobs) <= _JOB_MAX_HISTORY:
        return
    ordered = sorted(_jobs.values(), key=lambda j: j.get("created_at", 0))
    for old in ordered[: len(_jobs) - _JOB_MAX_HISTORY]:
        if old.get("status") in ("done", "error"):
            _jobs.pop(old["job_id"], None)


def _run_download_job(
    job_id: str,
    book_id: str,
    book_hash: str,
    title: str,
    author: str,
    extension: str,
    cover_url: str = "",
) -> None:
    def _upd(**kw):
        with _jobs_lock:
            j = _jobs.get(job_id)
            if j is not None:
                j.update(kw)
                j["updated_at"] = int(time.time())

    cfg = _load_config()
    domain = _normalize_domain(cfg.get("domain") or ZLIB_DEFAULT_DOMAIN)
    tmp_path = ""
    try:
        _upd(status="fetching_link", message="正在向 Z-Library 获取直链…")
        res = _eapi_request(
            f"/eapi/book/{urllib.parse.quote(book_id)}/{urllib.parse.quote(book_hash)}/file",
            method="GET",
            cfg=cfg,
            timeout=20.0,
        )
        if res.get("success") != 1 or not isinstance(res.get("file"), dict):
            raise RuntimeError(str(res.get("error") or "无法获取下载链接（可能今日额度已用完）"))

        finfo = res["file"]
        if finfo.get("allowDownload") is False:
            raise RuntimeError(str(finfo.get("disallowDownloadMessage") or "当前账号暂不允许下载此书（请检查今日剩余额度）"))
        dl_link = str(finfo.get("downloadLink") or "").strip()
        if not dl_link:
            raise RuntimeError("Z-Library 未返回有效下载链接")

        real_ext = str(finfo.get("extension") or extension or "epub").strip().lower()
        real_title = str(title or finfo.get("description") or f"book_{book_id}").strip()
        real_author = str(author or finfo.get("author") or "").strip()

        _upd(status="downloading", message="正在通过 NAS 代理高速下载…")
        opener = _build_opener(auto_307=True)
        dl_headers = _auth_headers(cfg, domain)
        dl_headers["Accept"] = "*/*"
        req = urllib.request.Request(dl_link, headers=dl_headers, method="GET")

        books_dir = ebook_service.get_books_dir()
        os.makedirs(books_dir, exist_ok=True)
        t0 = time.monotonic()

        with opener.open(req, timeout=180) as resp:
            # Try to get server filename from Content-Disposition if needed
            cd = resp.headers.get("Content-Disposition") or ""
            srv_name = ""
            m_star = re.search(r"filename\*\s*=\s*UTF-8''([^;\r\n]+)", cd, re.I)
            if m_star:
                srv_name = urllib.parse.unquote(m_star.group(1)).strip('" ')
            else:
                m_fn = re.search(r'filename\s*=\s*"?([^";\r\n]+)"?', cd, re.I)
                if m_fn:
                    srv_name = m_fn.group(1).strip()

            clean_name = clean_zlib_filename(real_title, real_author, real_ext, srv_name)
            dest = os.path.join(books_dir, clean_name)
            if os.path.exists(dest):
                stem, e = os.path.splitext(clean_name)
                dest = os.path.join(books_dir, f"{stem}_{book_id}{e}")

            try:
                total_bytes = int(resp.headers.get("Content-Length") or "0")
            except ValueError:
                total_bytes = 0
            _upd(filename=os.path.basename(dest), total_bytes=total_bytes)

            tmp_path = os.path.join(books_dir, f".zlib_{job_id}_{secrets.token_hex(3)}.part")
            done_bytes = 0
            last_report = 0.0
            with open(tmp_path, "wb") as out:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    out.write(chunk)
                    done_bytes += len(chunk)
                    now_m = time.monotonic()
                    if now_m - last_report >= 0.25:
                        elapsed = max(0.1, now_m - t0)
                        bps = int(done_bytes / elapsed)
                        pct = round((done_bytes / total_bytes) * 100.0, 1) if total_bytes > 0 else 0.0
                        _upd(downloaded_bytes=done_bytes, percent=min(99.0, pct), speed_bps=bps)
                        last_report = now_m

            if done_bytes <= 0:
                raise RuntimeError("下载文件内容为空")
            os.replace(tmp_path, dest)
            tmp_path = ""

        ebook_service.invalidate_library_cache()
        rel_path = "/" + os.path.relpath(os.path.realpath(dest), ebook_service.get_nas_root()).replace("\\", "/")
        nas_book_id = ebook_service._book_id_from_rel(rel_path)

        # Save official Z-Library cover into book_covers/<nas_book_id>.jpg so PDF/TXT/MOBI books have crisp covers immediately!
        if cover_url:
            raw_cov_u = cover_url
            if "/api/books/zlib/cover?" in cover_url:
                qs_cov = urllib.parse.parse_qs(urllib.parse.urlparse(cover_url).query)
                raw_cov_u = (qs_cov.get("url") or [""])[0]
            if raw_cov_u:
                try:
                    cov_res = fetch_cover(raw_cov_u)
                    if cov_res and cov_res[0]:
                        ebook_service.save_book_cover_cache(nas_book_id, cov_res[0])
                except Exception:
                    pass

        # Invalidate cached quota so UI refreshes remaining downloads count
        _profile_cache["ts"] = 0.0
        _upd(
            status="done",
            percent=100.0,
            downloaded_bytes=done_bytes,
            total_bytes=max(total_bytes, done_bytes),
            filename=os.path.basename(dest),
            path=rel_path,
            nas_book_id=nas_book_id,
            message="已入库私人书房",
        )
    except Exception as e:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        _upd(status="error", error=str(e), message=str(e))


def start_download_job(
    book_id: str,
    book_hash: str,
    title: str = "",
    author: str = "",
    extension: str = "",
    cover_url: str = "",
) -> Dict[str, Any]:
    cfg = _load_config()
    if not (cfg.get("remix_userid") and cfg.get("remix_userkey")):
        raise PermissionError("请先登录 Z-Library 账号")

    bid = str(book_id or "").strip()
    bh = str(book_hash or "").strip()
    if not bid or not bh:
        raise ValueError("缺少书籍 id 或 hash")

    job_id = "zdl_" + secrets.token_hex(6)
    now = int(time.time())
    job = {
        "job_id": job_id,
        "zlib_id": bid,
        "zlib_hash": bh,
        "title": str(title or "").strip(),
        "author": str(author or "").strip(),
        "extension": str(extension or "").strip().lower(),
        "filename": "",
        "status": "queued",
        "percent": 0.0,
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bps": 0,
        "nas_book_id": "",
        "path": "",
        "message": "排队准备下载…",
        "error": "",
        "created_at": now,
        "updated_at": now,
    }
    with _jobs_lock:
        _jobs[job_id] = job
        _prune_old_jobs()

    th = threading.Thread(
        target=_run_download_job,
        args=(job_id, bid, bh, title, author, extension, cover_url),
        daemon=True,
        name=f"zlib-dl-{bid}",
    )
    th.start()
    return {"ok": True, "job": dict(job)}


def get_download_job(job_id: str) -> Optional[Dict[str, Any]]:
    with _jobs_lock:
        j = _jobs.get(str(job_id or ""))
        return dict(j) if j else None


def list_download_jobs() -> List[Dict[str, Any]]:
    with _jobs_lock:
        return [dict(j) for j in sorted(_jobs.values(), key=lambda x: x.get("created_at", 0), reverse=True)[:20]]
