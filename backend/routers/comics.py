"""Comics routes: Local CBZ/ZIP, MangaDex, Pica, JMComic, and Venera plugins."""

import mimetypes
import os
import shutil
import threading
import time
import urllib.request
import zipfile
from urllib.parse import quote, urlparse

from ..core.config import (
    COMIC_FAVS_PATH,
    COMIC_PROGRESS_PATH,
    COMIC_SOURCES_PATH,
    COMICS_ROOT,
    MANGADEX_API,
)
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import load_json_file, safe_nas_path, save_json_file
from ..services import comics_service as cs

router = Router()
_comic_state_lock = threading.Lock()
_COMIC_PROXY_MAX_BYTES = 16 * 1024 * 1024


# ---- Local & MangaDex Comics ----
@router.get("/api/comics/local")
def comics_local(ctx: RequestContext):
    ctx.send_json({"books": cs.scan_local_comics()})


@router.get("/api/comics/local/detail")
def comics_local_detail(ctx: RequestContext):
    cid = ctx.q("id", "")
    try:
        ctx.send_json(cs.get_local_comic_detail(cid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/comics/local/delete")
def comics_local_delete(ctx: RequestContext):
    body = ctx.read_json()
    rel_id = str(body.get("id", "")).strip()
    if not rel_id:
        ctx.send_json({"error": "缺少漫画路径"}, 400)
        return
    try:
        full = safe_nas_path(rel_id)
    except ValueError:
        ctx.send_json({"error": "非法路径"}, 403)
        return
    comics_root = os.path.realpath(COMICS_ROOT)
    real_target = os.path.realpath(full)
    if real_target == comics_root or not real_target.startswith(comics_root + os.sep):
        ctx.send_json({"error": "仅允许删除 Comics 目录内的本地漫画"}, 403)
        return
    if not os.path.exists(real_target):
        ctx.send_json({"error": "漫画不存在或已被删除"}, 404)
        return
    try:
        if os.path.isdir(real_target):
            shutil.rmtree(real_target)
        else:
            os.remove(real_target)
        prog = load_json_file(COMIC_PROGRESS_PATH, {})
        if f"local:{rel_id}" in prog:
            prog.pop(f"local:{rel_id}", None)
            save_json_file(COMIC_PROGRESS_PATH, prog)
        favs = load_json_file(COMIC_FAVS_PATH, [])
        new_favs = [f for f in favs if not (f.get("id") == rel_id and f.get("source") == "local")]
        if len(new_favs) != len(favs):
            save_json_file(COMIC_FAVS_PATH, new_favs)
        ctx.send_json({"ok": True})
    except Exception as e:
        ctx.send_json({"error": f"删除失败：{e}"}, 500)


@router.get("/api/comics/zip_img")
def comics_zip_img(ctx: RequestContext):
    zrel = ctx.q("path", "")
    entry = ctx.q("entry", "")
    try:
        zfull = safe_nas_path(zrel)
        with zipfile.ZipFile(zfull, "r") as zf:
            data = zf.read(entry)
        ctype, _ = mimetypes.guess_type(entry)
        ctx.send_bytes(data, ctype or "image/jpeg", 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
    except Exception:
        ctx.handler.send_error(404)


@router.get("/api/comics/online/search")
def comics_online_search(ctx: RequestContext):
    q = ctx.q("q", "")
    lang = ctx.q("lang", "zh")
    sort = ctx.q("sort", "popular")
    pg = int(ctx.q("page", "1") or "1")
    tag = ctx.q("tag", "")
    try:
        ctx.send_json({"books": cs.mangadex_search(q, lang, sort, pg, tag), "page": pg})
    except Exception as e:
        ctx.send_json({"error": f"在线接口请求失败：{e}"}, 502)


@router.get("/api/comics/favorites")
def comics_favorites_get(ctx: RequestContext):
    ctx.send_json({"books": load_json_file(COMIC_FAVS_PATH, [])})


@router.post("/api/comics/favorites")
def comics_favorites_mutate(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action", "toggle"))
    book = body.get("book") or {}
    bid = str(book.get("id", ""))
    source = str(book.get("source", "online"))
    if not bid:
        ctx.send_json({"error": "缺少漫画 ID"}, 400)
        return
    with _comic_state_lock:
        favs = load_json_file(COMIC_FAVS_PATH, [])
        exists = any(f.get("id") == bid and f.get("source") == source for f in favs)
        if action == "remove" or (action == "toggle" and exists):
            favs = [f for f in favs if not (f.get("id") == bid and f.get("source") == source)]
            faved = False
        else:
            if not exists:
                favs.insert(0, {
                    "id": bid,
                    "source": source,
                    "title": book.get("title", ""),
                    "cover": book.get("cover", ""),
                    "desc": book.get("desc", ""),
                    "tags": book.get("tags", []),
                    "year": book.get("year", ""),
                    "status": book.get("status", ""),
                })
            faved = True
        save_json_file(COMIC_FAVS_PATH, favs)
    ctx.send_json({"ok": True, "favorited": faved, "books": favs})


@router.get("/api/comics/downloads")
def comics_downloads(ctx: RequestContext):
    with cs._dl_lock:
        ctx.send_json({"tasks": list(cs._dl_tasks)})


@router.get("/api/comics/online/chapters")
def comics_online_chapters(ctx: RequestContext):
    mid = ctx.q("id", "")
    lang = ctx.q("lang", "zh")
    try:
        ctx.send_json(cs.mangadex_chapters(mid, lang))
    except Exception as e:
        ctx.send_json({"error": f"获取章节失败：{e}"}, 502)


@router.get("/api/comics/online/pages")
def comics_online_pages(ctx: RequestContext):
    cid = ctx.q("chapter_id", "")
    quality = ctx.q("quality", "data-saver")
    try:
        ctx.send_json(cs.mangadex_pages(cid, quality))
    except Exception as e:
        ctx.send_json({"error": f"获取图片列表失败：{e}"}, 502)


@router.get("/api/comics/proxy")
def comics_proxy(ctx: RequestContext):
    h = ctx.handler
    target_url = ctx.q("url", "")
    is_pica = ctx.q("pica", "0") == "1"
    ref = ctx.q("ref", "")
    parsed_t = urlparse(target_url)
    if parsed_t.scheme not in ("http", "https"):
        h.send_error(400)
        return
    try:
        if is_pica:
            cfg = cs.load_pica_config()
            opener = cs._build_pica_opener(cfg.get("proxy", ""))
            hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36"}
            if ref:
                hdrs["Referer"] = ref
            req = urllib.request.Request(target_url, headers=hdrs)
            with opener.open(req, timeout=22) as resp:
                data = resp.read(_COMIC_PROXY_MAX_BYTES + 1)
                if len(data) > _COMIC_PROXY_MAX_BYTES:
                    h.send_error(413)
                    return
                ctype = resp.headers.get("Content-Type", "image/jpeg")
        else:
            req = urllib.request.Request(
                target_url,
                headers={"User-Agent": "NovaNAS/1.0", "Referer": "https://mangadex.org/"},
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read(_COMIC_PROXY_MAX_BYTES + 1)
                if len(data) > _COMIC_PROXY_MAX_BYTES:
                    h.send_error(413)
                    return
                ctype = resp.headers.get("Content-Type", "image/jpeg")
        ctx.send_bytes(data, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
    except Exception:
        h.send_error(502)


@router.post("/api/comics/progress")
def comics_progress(ctx: RequestContext):
    body = ctx.read_json()
    key = str(body.get("key", "")).strip()
    if key:
        with _comic_state_lock:
            prog = load_json_file(COMIC_PROGRESS_PATH, {})
            prog[key] = {
                "chapter_id": body.get("chapter_id", ""),
                "chapter_title": body.get("chapter_title", ""),
                "page": int(body.get("page", 0)),
                "updated": int(time.time()),
            }
            save_json_file(COMIC_PROGRESS_PATH, prog)
    ctx.send_json({"ok": True})


@router.post("/api/comics/online/download")
def comics_online_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = cs.download_online_chapter(
            str(body.get("manga_title", "OnlineComic")),
            str(body.get("chapter_title", "Chapter")),
            str(body.get("chapter_id", "")),
            pack_cbz=bool(body.get("pack_cbz", True)),
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": f"缓存失败：{e}"}, 500)


@router.post("/api/comics/online/batch_download")
def comics_online_batch_download(ctx: RequestContext):
    body = ctx.read_json()
    chapters = body.get("chapters") or []
    if not isinstance(chapters, list) or not chapters:
        ctx.send_json({"error": "未选择章节"}, 400)
        return
    task = cs.start_batch_comic_download(
        str(body.get("manga_title", "OnlineComic")),
        chapters,
        bool(body.get("pack_cbz", True)),
    )
    ctx.send_json({"ok": True, "task": task})


@router.get("/api/comics/sources")
def comics_sources_get(ctx: RequestContext):
    sources = load_json_file(
        COMIC_SOURCES_PATH,
        [{"name": "MangaDex 官方开放 API", "type": "mangadex", "url": MANGADEX_API, "builtin": True}],
    )
    ctx.send_json({"sources": sources})


@router.post("/api/comics/sources")
def comics_sources_save(ctx: RequestContext):
    body = ctx.read_json()
    sources = body.get("sources")
    if isinstance(sources, list):
        save_json_file(COMIC_SOURCES_PATH, sources)
    ctx.send_json({"ok": True})


# ---- Pica ----
@router.get("/api/pica/config")
def pica_config_get(ctx: RequestContext):
    cfg = cs.load_pica_config()
    ctx.send_json({
        "logged_in": bool(cfg.get("token")),
        "account": cfg.get("account", ""),
        "proxy": cfg.get("proxy", ""),
        "channel": cfg.get("channel", 2),
        "image_quality": cfg.get("image_quality", "original"),
    })


@router.post("/api/pica/config")
def pica_config_save(ctx: RequestContext):
    body = ctx.read_json()
    account = str(body.get("account", "")).strip()
    password = str(body.get("password", ""))
    proxy = str(body.get("proxy", "")).strip()
    channel = int(body.get("channel", 2) or 2)
    quality = str(body.get("image_quality", "original") or "original")
    old = cs.load_pica_config()
    if not password and account == old.get("account"):
        password = old.get("password", "")
    if not account or not password:
        ctx.send_json({"error": "请输入哔咔账号和密码"}, 400)
        return
    try:
        cs.pica_login(account, password, proxy, channel, quality)
        ctx.send_json({"ok": True})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/pica/categories")
def pica_categories_get(ctx: RequestContext):
    try:
        ctx.send_json({"categories": cs.pica_categories()})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/comics")
def pica_comics_get(ctx: RequestContext):
    c = ctx.q("c", "")
    s = ctx.q("s", "dd")
    pg = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json(cs.pica_comics(c, s, pg))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/leaderboard")
def pica_leaderboard_get(ctx: RequestContext):
    tt = ctx.q("tt", "H24")
    try:
        ctx.send_json({"books": cs.pica_leaderboard(tt)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/favorites")
def pica_favorites_get(ctx: RequestContext):
    page = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json(cs.pica_favorites(page))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/search")
def pica_search_get(ctx: RequestContext):
    q = ctx.q("q", "")
    page = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json(cs.pica_search(q, page))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/chapters")
def pica_chapters_get(ctx: RequestContext):
    bid = ctx.q("id", "")
    try:
        ctx.send_json(cs.pica_chapters(bid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/pica/pages")
def pica_pages_get(ctx: RequestContext):
    bid = ctx.q("id", "")
    order_id = ctx.q("order", "1")
    try:
        ctx.send_json(cs.pica_pages(bid, order_id))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/pica/punch")
def pica_punch(ctx: RequestContext):
    try:
        res = cs._pica_request("POST", "users/punch-in")
        ctx.send_json({"ok": True, "res": res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/pica/fav")
def pica_fav(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id", ""))
    try:
        res = cs._pica_request("POST", f"comics/{quote(bid)}/favourite")
        ctx.send_json({"ok": True, "action": res.get("action", "")})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/pica/download")
def pica_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = cs.download_pica_chapter(
            str(body.get("manga_title", "PicaComic")),
            str(body.get("chapter_title", "Chapter")),
            str(body.get("book_id", "")),
            str(body.get("order", "1")),
            pack_cbz=bool(body.get("pack_cbz", True)),
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": f"缓存失败：{e}"}, 500)


@router.post("/api/pica/batch_download")
def pica_batch_download(ctx: RequestContext):
    body = ctx.read_json()
    chapters = body.get("chapters") or []
    if not isinstance(chapters, list) or not chapters:
        ctx.send_json({"error": "未选择章节"}, 400)
        return
    task = cs.start_batch_pica_download(
        str(body.get("manga_title", "PicaComic")),
        str(body.get("book_id", "")),
        chapters,
        bool(body.get("pack_cbz", True)),
    )
    ctx.send_json({"ok": True, "task": task})


# ---- JMComic ----
@router.get("/api/jm/rank")
def jm_rank_get(ctx: RequestContext):
    t = ctx.q("time", "week")
    o = ctx.q("order", "view")
    pg = int(ctx.q("page", "1") or "1")
    cat = ctx.q("category", "all")
    try:
        ctx.send_json({"books": cs.jm_rank(t, o, pg, cat), "page": pg})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/jm/search")
def jm_search_get(ctx: RequestContext):
    q = ctx.q("q", "")
    pg = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json({"books": cs.jm_search(q, pg)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/jm/chapters")
def jm_chapters_get(ctx: RequestContext):
    aid = ctx.q("id", "")
    try:
        ctx.send_json(cs.jm_chapters(aid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/jm/pages")
def jm_pages_get(ctx: RequestContext):
    pid = ctx.q("pid", "")
    try:
        ctx.send_json(cs.jm_pages(pid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/jm/cover")
def jm_cover_get(ctx: RequestContext):
    aid = ctx.q("id", "")
    try:
        cfg = cs.load_pica_config()
        opener = cs._build_pica_opener(cfg.get("proxy", ""))
        url = f"{cs.JM_IMG_HOST}/media/albums/{quote(aid)}_3x4.jpg"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://18comic.vip/"})
        with opener.open(req, timeout=18) as resp:
            data = resp.read()
            ctype = resp.headers.get("Content-Type", "image/jpeg")
        ctx.send_bytes(data, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
    except Exception:
        ctx.handler.send_error(502)


@router.get("/api/jm/img")
def jm_img_get(ctx: RequestContext):
    img_url = ctx.q("url", "")
    pid = ctx.q("pid", "0")
    sid = ctx.q("scramble_id", "220980")
    fname = ctx.q("fname", "00001.webp")
    try:
        data, ctype = cs.jm_fetch_decoded_image(img_url, pid, sid, fname)
        ctx.send_bytes(data, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
    except Exception:
        ctx.handler.send_error(502)


@router.post("/api/jm/download")
def jm_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = cs.download_jm_chapter(
            str(body.get("manga_title", "JMComic")),
            str(body.get("chapter_title", "Chapter")),
            str(body.get("photo_id", "")),
            pack_cbz=bool(body.get("pack_cbz", True)),
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": f"缓存失败：{e}"}, 500)


@router.post("/api/jm/batch_download")
def jm_batch_download(ctx: RequestContext):
    body = ctx.read_json()
    chapters = body.get("chapters") or []
    if not isinstance(chapters, list) or not chapters:
        ctx.send_json({"error": "未选择章节"}, 400)
        return
    task = cs.start_batch_jm_download(
        str(body.get("manga_title", "JMComic")),
        chapters,
        bool(body.get("pack_cbz", True)),
    )
    ctx.send_json({"ok": True, "task": task})


# ---- Venera Plugin Sources ----
@router.get("/api/venera/sources")
def venera_sources_get(ctx: RequestContext):
    ctx.send_json({"sources": cs.list_venera_sources()})


@router.get("/api/venera/explore")
def venera_explore_get(ctx: RequestContext):
    key = ctx.q("key", "")
    pg = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json({"books": cs.venera_explore(key, pg)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/venera/search")
def venera_search_get(ctx: RequestContext):
    key = ctx.q("key", "")
    q = ctx.q("q", "")
    pg = int(ctx.q("page", "1") or "1")
    try:
        ctx.send_json({"books": cs.venera_search(key, q, pg)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/venera/detail")
def venera_detail_get(ctx: RequestContext):
    key = ctx.q("key", "")
    cid = ctx.q("id", "")
    try:
        ctx.send_json(cs.venera_detail(key, cid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/venera/pages")
def venera_pages_get(ctx: RequestContext):
    key = ctx.q("key", "")
    cid = ctx.q("id", "")
    ep = ctx.q("ep", "")
    try:
        ctx.send_json(cs.venera_pages(key, cid, ep))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/venera/download")
def venera_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = cs.download_venera_chapter(
            str(body.get("key", "")),
            str(body.get("manga_title", "Comic")),
            str(body.get("chapter_title", "Chapter")),
            str(body.get("comic_id", "")),
            str(body.get("ep_id", "")),
            pack_cbz=bool(body.get("pack_cbz", True)),
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": f"缓存失败：{e}"}, 500)


@router.post("/api/venera/batch_download")
def venera_batch_download(ctx: RequestContext):
    body = ctx.read_json()
    chapters = body.get("chapters") or []
    if not isinstance(chapters, list) or not chapters:
        ctx.send_json({"error": "未选择章节"}, 400)
        return
    task = cs.start_batch_venera_download(
        str(body.get("key", "")),
        str(body.get("manga_title", "Comic")),
        str(body.get("comic_id", "")),
        chapters,
        bool(body.get("pack_cbz", True)),
    )
    ctx.send_json({"ok": True, "task": task})
