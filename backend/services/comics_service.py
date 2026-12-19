"""Comics engine: Local CBZ/ZIP, MangaDex, Pica, JMComic, and Venera plugin runner."""

import hashlib
import hmac
import io
import json
import os
import re
import shutil
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlencode, urlparse

from ..core.db import file_generation
from ..core.config import (
    BASE_DIR,
    COMIC_ARCHIVE_EXTS,
    COMIC_PROGRESS_PATH,
    COMICS_ROOT,
    HAS_PIL,
    IMAGE_EXTS,
    MANGADEX_API,
    PICA_API_BASE,
    PICA_API_KEY,
    PICA_CONFIG_PATH,
    PICA_NONCE,
    PICA_SECRET_KEY,
    VENERA_RUNNER,
    VENERA_SOURCES_DIR,
    Image,
)
from ..core.storage import _nat_key, load_json_file, safe_nas_path, save_json_file, to_rel_path

_dl_lock = threading.Lock()
_dl_tasks = []


def _list_zip_images(zip_path: str):
    imgs = []
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                name = info.filename
                if os.path.basename(name).startswith(".") or "__MACOSX" in name:
                    continue
                if os.path.splitext(name)[1].lower() in IMAGE_EXTS:
                    imgs.append(name)
    except Exception:
        return []
    imgs.sort(key=_nat_key)
    return imgs


_LOCAL_COMICS_LOCK = threading.Lock()
_LOCAL_COMICS_CACHE = {"ts": 0.0, "gen": -1, "data": None}


def scan_local_comics(force: bool = False):
    cur_gen = file_generation()
    now_m = time.monotonic()
    if not force:
        with _LOCAL_COMICS_LOCK:
            if (
                _LOCAL_COMICS_CACHE["data"] is not None
                and _LOCAL_COMICS_CACHE["gen"] == cur_gen
                and (now_m - _LOCAL_COMICS_CACHE["ts"]) < 60.0
            ):
                # Refresh progress overlay cheaply without re-walking CBZ archives
                progress = load_json_file(COMIC_PROGRESS_PATH, {})
                return [
                    {**b, "progress": progress.get(f"local:{b['id']}")}
                    for b in _LOCAL_COMICS_CACHE["data"]
                ]
    os.makedirs(COMICS_ROOT, exist_ok=True)
    progress = load_json_file(COMIC_PROGRESS_PATH, {})
    books = []
    for entry in sorted(os.scandir(COMICS_ROOT), key=lambda e: _nat_key(e.name)):
        if entry.name.startswith("."):
            continue
        rel = to_rel_path(entry.path)
        if entry.is_dir():
            chapters = []
            direct_imgs = []
            for sub in sorted(os.scandir(entry.path), key=lambda e: _nat_key(e.name)):
                if sub.name.startswith("."):
                    continue
                if sub.is_dir():
                    imgs = [
                        to_rel_path(os.path.join(sub.path, f))
                        for f in sorted(os.listdir(sub.path), key=_nat_key)
                        if not f.startswith(".") and os.path.splitext(f)[1].lower() in IMAGE_EXTS
                    ]
                    if imgs:
                        chapters.append({"id": to_rel_path(sub.path), "title": sub.name, "count": len(imgs), "cover": imgs[0]})
                elif os.path.splitext(sub.name)[1].lower() in COMIC_ARCHIVE_EXTS:
                    zimgs = _list_zip_images(sub.path)
                    if zimgs:
                        zrel = to_rel_path(sub.path)
                        chapters.append({
                            "id": zrel,
                            "title": os.path.splitext(sub.name)[0],
                            "count": len(zimgs),
                            "zip": True,
                            "cover_zip": (zrel, zimgs[0]),
                        })
                elif os.path.splitext(sub.name)[1].lower() in IMAGE_EXTS:
                    direct_imgs.append(to_rel_path(sub.path))
            if direct_imgs:
                chapters.insert(0, {"id": rel, "title": "正篇", "count": len(direct_imgs), "cover": direct_imgs[0]})
            if not chapters:
                continue
            first = chapters[0]
            if first.get("zip"):
                zr, ze = first["cover_zip"]
                cover_url = f"/api/comics/zip_img?path={quote(zr)}&entry={quote(ze)}"
            else:
                cover_url = f"/api/files/thumb?path={quote(first['cover'])}"
            books.append({
                "id": rel,
                "title": entry.name,
                "chapters_count": len(chapters),
                "cover": cover_url,
                "progress": progress.get(f"local:{rel}"),
            })
        elif os.path.splitext(entry.name)[1].lower() in COMIC_ARCHIVE_EXTS:
            zimgs = _list_zip_images(entry.path)
            if not zimgs:
                continue
            books.append({
                "id": rel,
                "title": os.path.splitext(entry.name)[0],
                "chapters_count": 1,
                "cover": f"/api/comics/zip_img?path={quote(rel)}&entry={quote(zimgs[0])}",
                "progress": progress.get(f"local:{rel}"),
            })
    with _LOCAL_COMICS_LOCK:
        _LOCAL_COMICS_CACHE["ts"] = time.monotonic()
        _LOCAL_COMICS_CACHE["gen"] = cur_gen
        _LOCAL_COMICS_CACHE["data"] = books
    return books


def get_local_comic_detail(rel_id: str):
    full = safe_nas_path(rel_id)
    chapters = []
    if os.path.isfile(full) and os.path.splitext(full)[1].lower() in COMIC_ARCHIVE_EXTS:
        zimgs = _list_zip_images(full)
        pages = [f"/api/comics/zip_img?path={quote(rel_id)}&entry={quote(e)}" for e in zimgs]
        chapters.append({"id": rel_id, "title": os.path.splitext(os.path.basename(full))[0], "pages": pages})
    elif os.path.isdir(full):
        direct_imgs = []
        for sub in sorted(os.scandir(full), key=lambda e: _nat_key(e.name)):
            if sub.name.startswith("."):
                continue
            if sub.is_dir():
                imgs = [
                    f"/api/files/raw?path={quote(to_rel_path(os.path.join(sub.path, f)))}"
                    for f in sorted(os.listdir(sub.path), key=_nat_key)
                    if not f.startswith(".") and os.path.splitext(f)[1].lower() in IMAGE_EXTS
                ]
                if imgs:
                    chapters.append({"id": to_rel_path(sub.path), "title": sub.name, "pages": imgs})
            elif os.path.splitext(sub.name)[1].lower() in COMIC_ARCHIVE_EXTS:
                zrel = to_rel_path(sub.path)
                zimgs = _list_zip_images(sub.path)
                if zimgs:
                    pages = [f"/api/comics/zip_img?path={quote(zrel)}&entry={quote(e)}" for e in zimgs]
                    chapters.append({"id": zrel, "title": os.path.splitext(sub.name)[0], "pages": pages})
            elif os.path.splitext(sub.name)[1].lower() in IMAGE_EXTS:
                direct_imgs.append(f"/api/files/raw?path={quote(to_rel_path(sub.path))}")
        if direct_imgs:
            chapters.insert(0, {"id": rel_id, "title": "正篇", "pages": direct_imgs})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"local:{rel_id}")
    return {"id": rel_id, "title": os.path.basename(full), "chapters": chapters, "progress": progress}


def _http_get_json(url: str, timeout: int = 12):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "NovaNAS/1.0 (Personal NAS Reader)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _pick_localized(obj, prefer=("zh", "zh-hk", "zh-ro", "en", "ja-ro", "ja")):
    if not isinstance(obj, dict) or not obj:
        return ""
    for k in prefer:
        if obj.get(k):
            return obj[k]
    return next(iter(obj.values()), "")


def mangadex_search(query: str, lang: str = "zh", sort: str = "popular", page: int = 1, tag: str = ""):
    limit = 40
    offset = max(0, (max(1, page) - 1) * limit)
    params = [
        ("limit", str(limit)),
        ("offset", str(offset)),
        ("includes[]", "cover_art"),
        ("contentRating[]", "safe"),
        ("contentRating[]", "suggestive"),
    ]
    if query.strip():
        params.append(("title", query.strip()))
    elif sort == "latest":
        params.append(("order[latestUploadedChapter]", "desc"))
    else:
        params.append(("order[followedCount]", "desc"))
    if tag and tag != "all":
        params.append(("includedTags[]", tag))
    if lang and lang != "all":
        params.append(("availableTranslatedLanguage[]", lang))
        if lang == "zh":
            params.append(("availableTranslatedLanguage[]", "zh-hk"))
    url = f"{MANGADEX_API}/manga?{urlencode(params)}"
    raw = _http_get_json(url)
    results = []
    for item in raw.get("data", []):
        mid = item.get("id", "")
        attr = item.get("attributes", {})
        title = _pick_localized(attr.get("title", {}))
        for alt in attr.get("altTitles", []):
            if isinstance(alt, dict) and (alt.get("zh") or alt.get("zh-hk")):
                title = alt.get("zh") or alt.get("zh-hk")
                break
        desc = _pick_localized(attr.get("description", {}))
        cover_file = ""
        for rel in item.get("relationships", []):
            if rel.get("type") == "cover_art" and rel.get("attributes", {}).get("fileName"):
                cover_file = rel["attributes"]["fileName"]
                break
        cover_url = ""
        if cover_file:
            raw_cover = f"https://uploads.mangadex.org/covers/{mid}/{cover_file}.256.jpg"
            cover_url = f"/api/comics/proxy?url={quote(raw_cover)}"
        tags = [
            _pick_localized(t.get("attributes", {}).get("name", {}))
            for t in (attr.get("tags") or [])[:4]
        ]
        results.append({
            "id": mid,
            "title": title or "未命名漫画",
            "desc": desc[:200],
            "cover": cover_url,
            "status": attr.get("status", ""),
            "year": attr.get("year") or "",
            "tags": [t for t in tags if t],
        })
    return results


def mangadex_chapters(manga_id: str, lang: str = "zh"):
    def _fetch(langs):
        params = [
            ("limit", "100"),
            ("order[chapter]", "asc"),
            ("contentRating[]", "safe"),
            ("contentRating[]", "suggestive"),
        ]
        for lg in langs:
            params.append(("translatedLanguage[]", lg))
        url = f"{MANGADEX_API}/manga/{quote(manga_id)}/feed?{urlencode(params)}"
        return _http_get_json(url).get("data", [])

    items = _fetch(["zh", "zh-hk"] if lang == "zh" else ([] if lang == "all" else [lang]))
    if not items and lang == "zh":
        items = _fetch(["en", "ja"])
    chapters = []
    seen = set()
    for ch in items:
        cid = ch.get("id", "")
        attr = ch.get("attributes", {})
        if attr.get("externalUrl"):
            continue
        num = attr.get("chapter") or ""
        t = attr.get("title") or ""
        lg = attr.get("translatedLanguage") or ""
        pages_cnt = attr.get("pages") or 0
        if pages_cnt <= 0:
            continue
        label = f"第 {num} 话" + (f" · {t}" if t else "") if num else (t or "单话")
        key = f"{num}:{lg}"
        if num and key in seen:
            continue
        seen.add(key)
        chapters.append({"id": cid, "title": label, "lang": lg, "pages_count": pages_cnt})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"online:{manga_id}")
    return {"chapters": chapters, "progress": progress}


def mangadex_pages(chapter_id: str, quality: str = "data-saver"):
    raw = _http_get_json(f"{MANGADEX_API}/at-home/server/{quote(chapter_id)}")
    base_url = raw.get("baseUrl", "")
    ch = raw.get("chapter", {})
    ch_hash = ch.get("hash", "")
    use_saver = quality != "data" and ch.get("dataSaver")
    folder = "data-saver" if use_saver else "data"
    files = ch.get("dataSaver") if use_saver else ch.get("data", [])
    pages = [
        f"/api/comics/proxy?url={quote(f'{base_url}/{folder}/{ch_hash}/{fn}')}"
        for fn in (files or [])
    ]
    return {"pages": pages}


def _parallel_download_images(jobs: list, max_workers: int = 8, proxy_url: str = "") -> int:
    """Download list of (url, out_path, headers_dict) concurrently with HTTP Keep-Alive and retries."""
    try:
        import requests as _req_lib
    except Exception:
        _req_lib = None

    pending = []
    saved = 0
    for url, out_path, hdrs in jobs:
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            saved += 1
        elif url:
            pending.append((url, out_path, hdrs))
    if not pending:
        return saved

    proxies = {"http": proxy_url, "https": proxy_url} if proxy_url else None
    tls = threading.local()

    def _get_session():
        s = getattr(tls, "session", None)
        if s is None:
            if _req_lib is not None:
                s = _req_lib.Session()
                s.verify = False
                if proxies:
                    s.proxies.update(proxies)
                tls.session = s
            else:
                s = _build_pica_opener(proxy_url)
                tls.session = s
        return s

    def _fetch_one(item):
        url, out_path, hdrs = item
        tmp_path = out_path + ".part"
        for attempt in range(3):
            try:
                sess = _get_session()
                if _req_lib is not None:
                    r = sess.get(url, headers=hdrs, timeout=20)
                    r.raise_for_status()
                    data = r.content
                else:
                    req = urllib.request.Request(url, headers=hdrs)
                    with sess.open(req, timeout=20) as resp:
                        data = resp.read()
                if data:
                    with open(tmp_path, "wb") as f:
                        f.write(data)
                    os.replace(tmp_path, out_path)
                    return True
            except Exception:
                time.sleep(0.3 * (attempt + 1))
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        return False

    workers = min(max_workers, len(pending))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for ok in pool.map(_fetch_one, pending):
            if ok:
                saved += 1
    return saved


def download_online_chapter(manga_title: str, chapter_title: str, chapter_id: str, pack_cbz: bool = False):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or "OnlineComic"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or chapter_id[:8]
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    raw = _http_get_json(f"{MANGADEX_API}/at-home/server/{quote(chapter_id)}")
    base_url = raw.get("baseUrl", "")
    ch = raw.get("chapter", {})
    ch_hash = ch.get("hash", "")
    files = ch.get("dataSaver") or ch.get("data") or []
    folder = "data-saver" if ch.get("dataSaver") else "data"
    cfg = load_pica_config()
    jobs = []
    for idx, fn in enumerate(files, 1):
        ext = os.path.splitext(fn)[1] or ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        url = f"{base_url}/{folder}/{ch_hash}/{fn}"
        jobs.append((url, out_path, {"User-Agent": "NovaNAS/1.0"}))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}

    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_comic_download(manga_title: str, chapters: list, pack_cbz: bool):
    task_id = f"dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            cid = str(ch.get("id", ""))
            ctitle = str(ch.get("title", cid[:8]))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_online_chapter(manga_title, ctitle, cid, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= Pica (pica-cli compatible SDK) =================
def load_pica_config():
    return load_json_file(
        PICA_CONFIG_PATH,
        {
            "account": "",
            "password": "",
            "token": "",
            "proxy": "",
            "channel": 2,
            "image_quality": "original",
        },
    )


def save_pica_config(cfg):
    save_json_file(PICA_CONFIG_PATH, cfg)


def _build_pica_opener(proxy_url: str):
    ctx = ssl._create_unverified_context()
    handlers = [urllib.request.HTTPSHandler(context=ctx)]
    if proxy_url and proxy_url.strip():
        p = proxy_url.strip()
        handlers.append(urllib.request.ProxyHandler({"http": p, "https": p}))
    return urllib.request.build_opener(*handlers)


def _pica_request(method: str, path: str, body=None, cfg=None, retry_auth: bool = True):
    if cfg is None:
        cfg = load_pica_config()
    clean_path = path.strip("/")
    ts = str(int(time.time()))
    raw = (clean_path + ts + PICA_NONCE + method + PICA_API_KEY).lower()
    sig = hmac.new(PICA_SECRET_KEY.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()

    headers = {
        "api-key": PICA_API_KEY,
        "accept": "application/vnd.picacomic.com.v1+json",
        "app-channel": str(cfg.get("channel", 2)),
        "nonce": PICA_NONCE,
        "app-version": "2.2.1.2.3.3",
        "app-uuid": "defaultUuid",
        "app-platform": "android",
        "app-build-version": "45",
        "Content-Type": "application/json; charset=UTF-8",
        "User-Agent": "okhttp/3.8.1",
        "image-quality": str(cfg.get("image_quality", "original")),
        "signature": sig,
        "time": ts,
    }
    if cfg.get("token") and clean_path != "auth/sign-in":
        headers["authorization"] = cfg["token"]

    data_bytes = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(PICA_API_BASE + clean_path, data=data_bytes, headers=headers, method=method.upper())
    opener = _build_pica_opener(cfg.get("proxy", ""))
    try:
        with opener.open(req, timeout=18) as resp:
            res = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 401 and retry_auth and cfg.get("account") and cfg.get("password") and clean_path != "auth/sign-in":
            pica_login(cfg["account"], cfg["password"], cfg.get("proxy", ""), cfg.get("channel", 2), cfg.get("image_quality", "original"))
            return _pica_request(method, path, body, load_pica_config(), retry_auth=False)
        err_text = ""
        try:
            err_text = e.read().decode("utf-8", errors="ignore")[:200]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code} {err_text}")
    if res.get("code") != 200:
        raise RuntimeError(res.get("message") or f"Pica error code {res.get('code')}")
    return res.get("data", {})


def pica_login(account: str, password: str, proxy: str = "", channel: int = 2, image_quality: str = "original"):
    cfg = load_pica_config()
    cfg["account"] = account.strip()
    cfg["password"] = password
    cfg["proxy"] = proxy.strip()
    cfg["channel"] = int(channel or 2)
    cfg["image_quality"] = image_quality or "original"
    cfg["token"] = ""
    data = _pica_request("POST", "auth/sign-in", {"email": cfg["account"], "password": cfg["password"]}, cfg=cfg, retry_auth=False)
    token = data.get("token", "")
    if not token:
        raise RuntimeError("登录失败：未获取到 token")
    cfg["token"] = token
    save_pica_config(cfg)
    return cfg


def _pica_media_url(media: dict) -> str:
    if not isinstance(media, dict):
        return ""
    fs = str(media.get("fileServer", "")).rstrip("/")
    p = str(media.get("path", "")).lstrip("/")
    if not fs or not p:
        return ""
    return f"{fs}/static/{p}"


def _pica_format_comic(c: dict) -> dict:
    cid = c.get("_id") or c.get("id") or ""
    cover_raw = _pica_media_url(c.get("thumb", {}))
    cover = f"/api/comics/proxy?pica=1&url={quote(cover_raw)}" if cover_raw else ""
    tags = list(c.get("categories") or [])[:4]
    return {
        "id": cid,
        "source": "pica",
        "title": c.get("title") or "未命名",
        "author": c.get("author") or "",
        "desc": (c.get("description") or (f"作者：{c.get('author')}" if c.get("author") else ""))[:200],
        "cover": cover,
        "tags": tags,
        "pagesCount": c.get("pagesCount") or 0,
        "epsCount": c.get("epsCount") or 0,
        "finished": bool(c.get("finished", False)),
        "status": "完结" if c.get("finished") else "连载",
    }


_PICA_CATS_CACHE = {"ts": 0, "items": []}


def pica_categories():
    now = time.time()
    if _PICA_CATS_CACHE["items"] and now - _PICA_CATS_CACHE["ts"] < 3600:
        return _PICA_CATS_CACHE["items"]
    data = _pica_request("GET", "categories")
    cats = []
    for c in data.get("categories", []):
        if c.get("isWeb"):
            continue
        title = str(c.get("title") or "").strip()
        if title and title not in cats:
            cats.append(title)
    _PICA_CATS_CACHE["items"] = cats
    _PICA_CATS_CACHE["ts"] = now
    return cats


def pica_comics(category: str = "", sort: str = "dd", page: int = 1):
    if sort not in ("dd", "da", "ld", "vd"):
        sort = "dd"
    q = f"comics?page={max(1, page)}&s={sort}"
    if category and category != "all":
        q += f"&c={quote(category, safe='')}"
    data = _pica_request("GET", q)
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": int(comics.get("page", page) or page),
        "pages": int(comics.get("pages", 1) or 1),
        "total": int(comics.get("total", 0) or 0),
    }


def pica_leaderboard(tt: str = "H24"):
    if tt not in ("H24", "D7", "D30"):
        tt = "H24"
    data = _pica_request("GET", f"comics/leaderboard?tt={tt}&ct=VC")
    return [_pica_format_comic(c) for c in data.get("comics", [])]


def pica_favorites(page: int = 1, sort: str = "dd"):
    data = _pica_request("GET", f"users/favourite?page={page}&s={sort}")
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": comics.get("page", page),
        "pages": comics.get("pages", 1),
        "total": comics.get("total", 0),
    }


def pica_search(keyword: str, page: int = 1, sort: str = "ld"):
    kw = keyword.strip()
    if not kw:
        return {"books": pica_leaderboard("H24"), "page": 1, "pages": 1}
    parts = [p.strip() for p in kw.split("#") if p.strip()]
    if parts and all(re.fullmatch(r"[0-9a-fA-F]{24}", p) for p in parts):
        books = []
        for bid in parts:
            try:
                info = _pica_request("GET", f"comics/{bid}")
                if info.get("comic"):
                    books.append(_pica_format_comic(info["comic"]))
            except Exception:
                pass
        return {"books": books, "page": 1, "pages": 1}
    data = _pica_request("POST", f"comics/advanced-search?page={page}", {"keyword": kw, "sort": sort})
    comics = data.get("comics", {})
    return {
        "books": [_pica_format_comic(c) for c in comics.get("docs", [])],
        "page": comics.get("page", page),
        "pages": comics.get("pages", 1),
        "total": comics.get("total", 0),
    }


def pica_chapters(book_id: str):
    first = _pica_request("GET", f"comics/{quote(book_id)}/eps?page=1").get("eps", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 20)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/eps?page={p}").get("eps", {})
        docs.extend(nxt.get("docs", []))
    docs.sort(key=lambda x: x.get("order", 0))
    chapters = [
        {
            "id": f"{book_id}::{ep.get('order', 1)}",
            "order": ep.get("order", 1),
            "title": ep.get("title") or f"第 {ep.get('order', 1)} 话",
        }
        for ep in docs
    ]
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"pica:{book_id}")
    return {"chapters": chapters, "progress": progress}


def pica_pages(book_id: str, order_id: str):
    first = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page=1").get("pages", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 30)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page={p}").get("pages", {})
        docs.extend(nxt.get("docs", []))
    pages = []
    for d in docs:
        raw_url = _pica_media_url(d.get("media", {}))
        if raw_url:
            pages.append(f"/api/comics/proxy?pica=1&url={quote(raw_url)}")
    return {"pages": pages}


def download_pica_chapter(manga_title: str, chapter_title: str, book_id: str, order_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or "PicaComic"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or f"ep_{order_id}"
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    cfg = load_pica_config()

    first = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page=1", cfg=cfg).get("pages", {})
    docs = list(first.get("docs", []))
    total_pages = int(first.get("pages", 1) or 1)
    for p in range(2, min(total_pages + 1, 30)):
        nxt = _pica_request("GET", f"comics/{quote(book_id)}/order/{quote(str(order_id))}/pages?page={p}", cfg=cfg).get("pages", {})
        docs.extend(nxt.get("docs", []))

    jobs = []
    for idx, d in enumerate(docs, 1):
        raw_url = _pica_media_url(d.get("media", {}))
        if not raw_url:
            continue
        ext = os.path.splitext(urlparse(raw_url).path)[1] or ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        jobs.append((raw_url, out_path, {"User-Agent": "okhttp/3.8.1"}))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}

    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_pica_download(manga_title: str, book_id: str, chapters: list, pack_cbz: bool):
    task_id = f"pica_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            order_id = str(ch.get("order", ""))
            ctitle = str(ch.get("title", f"ep_{order_id}"))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_pica_chapter(manga_title, ctitle, book_id, order_id, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= JMComic (hect0x7/JMComic-Crawler-Python) =================
JM_DOMAINS = ["www.cdngwc.net", "www.cdngwc.club", "www.cdnhjk.net", "www.cdngwc.cc"]
JM_IMG_HOST = "https://cdn-msp2.jmapiproxy2.cc"
_jm_lock = threading.Lock()
_jm_client_cache = {"proxy": None, "client": None}


def get_jm_client():
    import jmcomic
    jmcomic.disable_jm_log()
    jmcomic.JmMagicConstants.APP_VERSION = "2.1.13"
    jmcomic.JmModuleConfig.DOMAIN_API_LIST = list(JM_DOMAINS)
    proxy = load_pica_config().get("proxy", "").strip()
    with _jm_lock:
        if _jm_client_cache["client"] is not None and _jm_client_cache["proxy"] == proxy:
            return _jm_client_cache["client"]
        opt = jmcomic.JmOption.default()
        opt.client.postman.type = "requests"
        opt.client.retry_times = 2
        opt.client.domain = list(JM_DOMAINS)
        if proxy:
            opt.client.postman.meta_data["proxies"] = {"http": proxy, "https": proxy}
        else:
            opt.client.postman.meta_data.pop("proxies", None)
        client = opt.new_jm_client()
        _jm_client_cache["proxy"] = proxy
        _jm_client_cache["client"] = client
        return client


def _jm_format_item(aid: str, title: str, tags=None, desc: str = ""):
    aid_s = str(aid)
    return {
        "id": aid_s,
        "source": "jm",
        "title": title or f"JM{aid_s}",
        "desc": desc[:200] if desc else f"JM 编号：{aid_s}",
        "cover": f"/api/jm/cover?id={quote(aid_s)}",
        "tags": list(tags or [])[:4],
        "status": f"JM{aid_s}",
    }


def jm_rank(time_key: str = "week", order_key: str = "view", page: int = 1, category: str = "all"):
    import jmcomic
    client = get_jm_client()
    t_map = {
        "day": jmcomic.JmMagicConstants.TIME_TODAY,
        "week": jmcomic.JmMagicConstants.TIME_WEEK,
        "month": jmcomic.JmMagicConstants.TIME_MONTH,
        "all": jmcomic.JmMagicConstants.TIME_ALL,
    }
    o_map = {
        "view": jmcomic.JmMagicConstants.ORDER_BY_VIEW,
        "latest": jmcomic.JmMagicConstants.ORDER_BY_LATEST,
        "like": jmcomic.JmMagicConstants.ORDER_BY_LIKE,
        "picture": getattr(jmcomic.JmMagicConstants, "ORDER_BY_PICTURE", jmcomic.JmMagicConstants.ORDER_BY_VIEW),
    }
    c_map = {
        "all": jmcomic.JmMagicConstants.CATEGORY_ALL,
        "doujin": getattr(jmcomic.JmMagicConstants, "CATEGORY_DOUJIN", "doujin"),
        "single": getattr(jmcomic.JmMagicConstants, "CATEGORY_SINGLE", "single"),
        "short": getattr(jmcomic.JmMagicConstants, "CATEGORY_SHORT", "short"),
        "another": getattr(jmcomic.JmMagicConstants, "CATEGORY_ANOTHER", "another"),
        "hanman": getattr(jmcomic.JmMagicConstants, "CATEGORY_HANMAN", "hanman"),
        "meiman": getattr(jmcomic.JmMagicConstants, "CATEGORY_MEIMAN", "meiman"),
        "cosplay": getattr(jmcomic.JmMagicConstants, "CATEGORY_DOUJIN_COSPLAY", "doujin_cosplay"),
    }
    res = client.categories_filter(
        page=max(1, page),
        time=t_map.get(time_key, jmcomic.JmMagicConstants.TIME_WEEK),
        category=c_map.get(category, jmcomic.JmMagicConstants.CATEGORY_ALL),
        order_by=o_map.get(order_key, jmcomic.JmMagicConstants.ORDER_BY_VIEW),
    )
    books = []
    for aid, title in res.iter_id_title():
        books.append(_jm_format_item(aid, title))
    return books


def jm_search(query: str, page: int = 1):
    client = get_jm_client()
    kw = query.strip()
    if not kw:
        return jm_rank("week", "view", page)
    parts = [re.sub(r"^jm", "", p.strip(), flags=re.I) for p in kw.split("#") if p.strip()]
    if parts and all(p.isdigit() for p in parts):
        books = []
        for aid in parts:
            try:
                album = client.get_album_detail(aid)
                books.append(_jm_format_item(album.album_id, album.name, album.tags, getattr(album, "description", "")))
            except Exception:
                pass
        return books
    res = client.search_site(search_query=kw, page=page)
    books = []
    for aid, title in res.iter_id_title():
        books.append(_jm_format_item(aid, title))
    return books[:40]


def jm_chapters(album_id: str):
    client = get_jm_client()
    album = client.get_album_detail(str(album_id))
    eps = album.episode_list or []
    chapters = []
    if eps:
        for idx, ep in enumerate(eps, 1):
            pid = str(ep[0])
            ep_title = (ep[2] if len(ep) > 2 and ep[2] else f"第 {idx} 话")
            chapters.append({"id": pid, "order": idx, "title": ep_title})
    else:
        chapters.append({"id": str(album.album_id), "order": 1, "title": "正篇"})
    progress = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"jm:{album_id}")
    return {
        "title": album.name,
        "desc": getattr(album, "description", "") or f"作者：{getattr(album, 'author', '')}",
        "tags": list(getattr(album, "tags", []) or [])[:6],
        "chapters": chapters,
        "progress": progress,
    }


def jm_pages(photo_id: str):
    client = get_jm_client()
    photo = client.get_photo_detail(str(photo_id), fetch_album=False)
    scramble_id = str(getattr(photo, "scramble_id", 220980) or 220980)
    pages = []
    for img in photo:
        pages.append(
            f"/api/jm/img?url={quote(img.img_url)}&pid={quote(str(photo_id))}&scramble_id={quote(scramble_id)}&fname={quote(img.filename)}"
        )
    return {"pages": pages}


def jm_fetch_decoded_image(img_url: str, photo_id: str, scramble_id: str, fname: str):
    import jmcomic
    cfg = load_pica_config()
    opener = _build_pica_opener(cfg.get("proxy", ""))
    req = urllib.request.Request(img_url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://18comic.vip/"})
    with opener.open(req, timeout=22) as resp:
        raw = resp.read()
        ctype = resp.headers.get("Content-Type", "image/webp")

    if not HAS_PIL:
        return raw, ctype
    try:
        num = jmcomic.JmImageTool.get_num(int(scramble_id), int(photo_id), os.path.splitext(fname)[0])
        if num <= 0:
            return raw, ctype
        with Image.open(io.BytesIO(raw)) as img_src:
            w, h = img_src.size
            img_decode = Image.new("RGB", (w, h))
            over = h % num
            for i in range(num):
                move = h // num
                y_src = h - (move * (i + 1)) - over
                y_dst = move * i
                if i == 0:
                    move += over
                else:
                    y_dst += over
                img_decode.paste(img_src.crop((0, y_src, w, y_src + move)), (0, y_dst))
            buf = io.BytesIO()
            img_decode.save(buf, format="WEBP", quality=85)
            return buf.getvalue(), "image/webp"
    except Exception:
        return raw, ctype


def download_jm_chapter(manga_title: str, chapter_title: str, photo_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or f"JM_{photo_id}"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or f"ep_{photo_id}"
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    client = get_jm_client()
    photo = client.get_photo_detail(str(photo_id), fetch_album=False)
    scramble_id = str(getattr(photo, "scramble_id", 220980) or 220980)

    saved = 0
    pending_jm = []
    for idx, img in enumerate(photo, 1):
        out_path = os.path.join(target_dir, f"{idx:03d}.webp")
        if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
            saved += 1
        else:
            pending_jm.append((img.img_url, img.filename, out_path))

    def _fetch_jm_one(item):
        iurl, fname, out_path = item
        for attempt in range(3):
            try:
                data, _ = jm_fetch_decoded_image(iurl, str(photo_id), scramble_id, fname)
                if data:
                    tmp_path = out_path + ".part"
                    with open(tmp_path, "wb") as out:
                        out.write(data)
                    os.replace(tmp_path, out_path)
                    return True
            except Exception:
                time.sleep(0.3 * (attempt + 1))
        return False

    if pending_jm:
        with ThreadPoolExecutor(max_workers=min(6, len(pending_jm))) as pool:
            for ok in pool.map(_fetch_jm_one, pending_jm):
                if ok:
                    saved += 1

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}
    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_jm_download(manga_title: str, chapters: list, pack_cbz: bool):
    task_id = f"jm_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            pid = str(ch.get("id", ""))
            ctitle = str(ch.get("title", f"ep_{pid}"))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_jm_chapter(manga_title, ctitle, pid, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task


# ================= Venera Plugin Engine (64+ JS Comic Sources) =================
def list_venera_sources():
    idx_path = os.path.join(VENERA_SOURCES_DIR, "index.json")
    data = load_json_file(idx_path, [])
    return [
        {"key": x.get("key", ""), "name": x.get("name", ""), "version": x.get("version", "")}
        for x in data
        if x.get("key") and x.get("name")
    ]


def _run_venera(action: str, key: str, *args, timeout: int = 35):
    if not os.path.isfile(VENERA_RUNNER):
        raise RuntimeError("venera_runner.mjs 未安装")
    env = os.environ.copy()
    env["VENERA_SOURCES_DIR"] = VENERA_SOURCES_DIR
    env["VENERA_RT_DIR"] = os.path.join(BASE_DIR, "venera_rt")
    proxy = load_pica_config().get("proxy", "").strip()
    if proxy:
        env["VENERA_PROXY"] = proxy
    cmd = ["node", VENERA_RUNNER, action, str(key)] + [str(a) for a in args]
    res = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=timeout)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "Venera 插件执行失败").strip().splitlines()
        raise RuntimeError(err[-1][:220] if err else "Venera 插件执行失败")
    return json.loads(res.stdout)


def _proxy_venera_url(url: str, referer: str = "") -> str:
    if not url:
        return ""
    if url.startswith("/api/"):
        return url
    q = f"/api/comics/proxy?pica=1&url={quote(url)}"
    if referer:
        q += f"&ref={quote(referer)}"
    return q


def venera_explore(key: str, page: int = 1):
    data = _run_venera("explore", key, str(page))
    books = data.get("books", [])
    for b in books:
        b["cover"] = _proxy_venera_url(b.get("cover", ""))
    return books


def venera_search(key: str, query: str, page: int = 1):
    if not query.strip():
        return venera_explore(key, page)
    data = _run_venera("search", key, query.strip(), str(page))
    books = data.get("books", [])
    for b in books:
        b["cover"] = _proxy_venera_url(b.get("cover", ""))
    return books


def venera_detail(key: str, comic_id: str):
    data = _run_venera("detail", key, comic_id)
    data["cover"] = _proxy_venera_url(data.get("cover", ""))
    data["progress"] = load_json_file(COMIC_PROGRESS_PATH, {}).get(f"venera:{key}:{comic_id}")
    return data


def venera_pages(key: str, comic_id: str, ep_id: str):
    data = _run_venera("pages", key, comic_id, ep_id)
    pages = []
    for item in data.get("images", []):
        url = item.get("url", "")
        hdrs = item.get("headers") or {}
        ref = hdrs.get("Referer") or hdrs.get("referer") or ""
        if url:
            pages.append(_proxy_venera_url(url, ref))
    return {"pages": pages}


def download_venera_chapter(key: str, manga_title: str, chapter_title: str, comic_id: str, ep_id: str, pack_cbz: bool = True):
    safe_manga = re.sub(r'[\\/:*?"<>|]+', "_", manga_title).strip() or f"Comic_{comic_id[:8]}"
    safe_ch = re.sub(r'[\\/:*?"<>|]+', "_", chapter_title).strip() or ep_id[:8]
    manga_dir = os.path.join(COMICS_ROOT, safe_manga)
    os.makedirs(manga_dir, exist_ok=True)
    cbz_path = os.path.join(manga_dir, f"{safe_ch}.cbz")
    if pack_cbz and os.path.isfile(cbz_path) and os.path.getsize(cbz_path) > 0:
        return {"saved": 0, "skipped": True, "dir": to_rel_path(cbz_path)}

    target_dir = os.path.join(manga_dir, safe_ch)
    os.makedirs(target_dir, exist_ok=True)
    raw = _run_venera("pages", key, comic_id, ep_id)
    cfg = load_pica_config()
    jobs = []
    for idx, item in enumerate(raw.get("images", []), 1):
        url = item.get("url", "")
        if not url:
            continue
        ext = os.path.splitext(urlparse(url).path)[1] or ".jpg"
        if len(ext) > 5:
            ext = ".jpg"
        out_path = os.path.join(target_dir, f"{idx:03d}{ext}")
        hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"}
        hdrs.update(item.get("headers") or {})
        jobs.append((url, out_path, hdrs))
    saved = _parallel_download_images(jobs, max_workers=8, proxy_url=cfg.get("proxy", ""))

    if pack_cbz and saved > 0:
        tmp_cbz = cbz_path + ".tmp"
        with zipfile.ZipFile(tmp_cbz, "w", compression=zipfile.ZIP_STORED) as zf:
            for fn in sorted(os.listdir(target_dir), key=_nat_key):
                fp = os.path.join(target_dir, fn)
                if os.path.isfile(fp):
                    zf.write(fp, arcname=fn)
        os.replace(tmp_cbz, cbz_path)
        shutil.rmtree(target_dir, ignore_errors=True)
        return {"saved": saved, "skipped": False, "dir": to_rel_path(cbz_path)}
    return {"saved": saved, "skipped": False, "dir": to_rel_path(target_dir)}


def start_batch_venera_download(key: str, manga_title: str, comic_id: str, chapters: list, pack_cbz: bool):
    task_id = f"ven_dl_{int(time.time() * 1000)}"
    task = {
        "id": task_id,
        "manga_title": manga_title,
        "total": len(chapters),
        "done": 0,
        "skipped": 0,
        "failed": 0,
        "current": "",
        "pack_cbz": bool(pack_cbz),
        "status": "running",
        "created": int(time.time()),
    }
    with _dl_lock:
        _dl_tasks.insert(0, task)
        del _dl_tasks[15:]

    def _worker():
        for ch in chapters:
            ep_id = str(ch.get("id", ""))
            ctitle = str(ch.get("title", ep_id[:8]))
            with _dl_lock:
                task["current"] = ctitle
            try:
                res = download_venera_chapter(key, manga_title, ctitle, comic_id, ep_id, pack_cbz=pack_cbz)
                with _dl_lock:
                    if res.get("skipped"):
                        task["skipped"] += 1
                    task["done"] += 1
            except Exception:
                with _dl_lock:
                    task["failed"] += 1
        with _dl_lock:
            task["current"] = ""
            task["status"] = "completed"

    threading.Thread(target=_worker, daemon=True).start()
    return task
