"""E-Book Reader routes: library scan, upload, EPUB/MOBI/TXT chapter streaming, PDF Range streaming, search, bookmarks, highlights, & prefs."""

import os
import urllib.parse

from ..core.http import RequestContext
from ..core.router import Router
from ..services import ebook_service, tts_service, zlib_service

router = Router()


@router.get("/api/books/list")
def books_list(ctx: RequestContext):
    force = ctx.q("force", "0") in ("1", "true", "yes")
    try:
        ctx.send_json(ebook_service.list_library(force=force))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 500)


@router.get("/api/books/resolve")
def books_resolve(ctx: RequestContext):
    rel_path = ctx.q("path", "")
    if not rel_path:
        ctx.send_json({"ok": False, "error": "缺少 path 参数"}, 400)
        return
    try:
        entry = ebook_service.find_book_by_rel_path(rel_path)
        if not entry:
            ctx.send_json({"ok": False, "error": "未找到支持的电子书文件"}, 404)
            return
        ctx.send_json(ebook_service.get_book_detail(entry["id"]))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/books/detail")
def books_detail(ctx: RequestContext):
    bid = ctx.q("id", "")
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.get_book_detail(bid))
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/books/chapter")
def books_chapter(ctx: RequestContext):
    bid = ctx.q("id", "")
    try:
        idx = int(ctx.q("index", "0") or 0)
    except ValueError:
        idx = 0
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.get_book_chapter(bid, idx))
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/books/chapters")
def books_chapters_batch(ctx: RequestContext):
    bid = ctx.q("id", "")
    try:
        start = int(ctx.q("start", "0") or 0)
        count = int(ctx.q("count", "10") or 10)
    except ValueError:
        start, count = 0, 10
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.get_book_chapters_batch(bid, start, count=count))
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/books/font")
def books_custom_font(ctx: RequestContext):
    """Serve optional user-provided custom font files from /Books/fonts (e.g. FZKTJW.ttf / FZKai.woff2)."""
    name = (ctx.q("name", "") or "").strip().lower()
    if name not in ("fzkai", "xingkai", "zhuque", "kai"):
        ctx.handler.send_error(404)
        return
    patterns = {
        "fzkai": ("fzkai", "fzkt", "方正楷"),
        "xingkai": ("xingkai", "stxingka", "行楷"),
        "zhuque": ("zhuque", "朱雀"),
        "kai": ("wenkai", "霞鹜"),
    }[name]
    from ..core.config import NAS_ROOT
    fonts_dirs = [
        os.path.join(NAS_ROOT, ebook_service.BOOKS_DEFAULT_DIR, "fonts"),
        os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "static", "fonts"),
    ]
    found = None
    for d in fonts_dirs:
        if not os.path.isdir(d):
            continue
        try:
            for fn in sorted(os.listdir(d)):
                low = fn.lower()
                if not low.endswith((".woff2", ".ttf", ".otf")):
                    continue
                if any(p in low for p in patterns):
                    found = os.path.join(d, fn)
                    break
        except OSError:
            pass
        if found:
            break
    if not found or not os.path.isfile(found):
        ctx.handler.send_error(404)
        return
    ext = os.path.splitext(found)[1].lower()
    mime = {".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf"}.get(ext, "application/octet-stream")
    try:
        with open(found, "rb") as fh:
            data = fh.read()
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", mime)
        ctx.handler.send_header("Content-Length", str(len(data)))
        ctx.handler.send_header("Cache-Control", "public, max-age=2592000")
        ctx.handler.end_headers()
        ctx.handler.wfile.write(data)
    except OSError:
        ctx.handler.send_error(500)


@router.get("/api/books/cover")
def books_cover(ctx: RequestContext):
    bid = ctx.q("id", "")
    if not bid:
        ctx.handler.send_error(400, "Missing book id")
        return
    try:
        res = ebook_service.get_book_cover(bid)
        if not res:
            ctx.handler.send_error(404, "No cover")
            return
        data, ct = res
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", ct)
        ctx.handler.send_header("Content-Length", str(len(data)))
        ctx.handler.send_header("Cache-Control", "public, max-age=86400")
        ctx.handler.end_headers()
        ctx.handler.wfile.write(data)
    except Exception:
        ctx.handler.send_error(500, "Cover error")


@router.post("/api/books/cover")
def books_cover_upload(ctx: RequestContext):
    bid = ctx.q("id", "")
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        length = int(ctx.handler.headers.get("Content-Length") or "0")
    except ValueError:
        length = 0
    if length < 256 or length > 2 * 1024 * 1024:
        ctx.send_json({"ok": False, "error": "封面大小无效"}, 400)
        return
    raw = ctx.handler.rfile.read(length)
    ok = ebook_service.save_book_cover_cache(bid, raw)
    ctx.send_json({"ok": ok}, 200 if ok else 400)


@router.get("/api/books/asset")
def books_asset(ctx: RequestContext):
    bid = ctx.q("id", "")
    asset_path = ctx.q("path", "")
    if not bid or not asset_path:
        ctx.handler.send_error(400, "Missing params")
        return
    try:
        res = ebook_service.get_book_asset(bid, asset_path)
        if not res:
            ctx.handler.send_error(404, "Asset not found")
            return
        data, ct = res
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", ct)
        ctx.handler.send_header("Content-Length", str(len(data)))
        ctx.handler.send_header("Cache-Control", "public, max-age=86400")
        ctx.handler.end_headers()
        ctx.handler.wfile.write(data)
    except Exception:
        ctx.handler.send_error(500, "Asset error")


@router.get("/api/books/file")
def books_file(ctx: RequestContext):
    """Stream raw book file with full HTTP Range (206) support (ideal for fast PDF.js loading)."""
    bid = ctx.q("id", "")
    if not bid:
        ctx.handler.send_error(400, "Missing book id")
        return
    entry = ebook_service._find_book_entry(bid)
    if not entry or not os.path.isfile(entry["abs_path"]):
        ctx.handler.send_error(404, "Book not found")
        return
    dl = ctx.q("download", "0") in ("1", "true")
    ctx.handler._serve_raw_file(entry["path"], dl, "")


@router.get("/api/books/search")
def books_search(ctx: RequestContext):
    bid = ctx.q("id", "")
    q = ctx.q("q", "")
    try:
        limit = int(ctx.q("limit", "40") or 40)
    except ValueError:
        limit = 40
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.search_in_book(bid, q, limit=limit))
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/upload")
def books_upload(ctx: RequestContext):
    filename = urllib.parse.unquote(ctx.q("name", "") or ctx.handler.headers.get("X-Filename", "") or "")
    try:
        length = int(ctx.handler.headers.get("Content-Length") or "0")
    except ValueError:
        length = 0
    if length <= 0 or length > 250 * 1024 * 1024:
        ctx.handler.close_connection = True
        ctx.send_json({"ok": False, "error": "文件大小无效（支持 1B ~ 250MB）"}, 400)
        return
    try:
        from ..core.storage import staged_upload
        books_dir = ebook_service.get_books_dir()
        with staged_upload(ctx.handler.rfile, length, books_dir) as tmp_path:
            ctx.send_json(ebook_service.save_uploaded_book_from_file(filename, tmp_path, length))
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 500)


@router.post("/api/books/progress")
def books_progress(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.save_reading_progress(bid, body))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/meta")
def books_meta(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.update_book_meta(bid, body))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/category")
def books_category_manage(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(
            ebook_service.manage_category(
                action=str(body.get("action") or "create"),
                name=str(body.get("name") or ""),
                new_name=str(body.get("new_name") or ""),
            )
        )
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/category/assign")
def books_category_assign(ctx: RequestContext):
    body = ctx.read_json()
    ids = body.get("ids")
    if not isinstance(ids, list):
        bid = str(body.get("id") or "").strip()
        ids = [bid] if bid else []
    try:
        ctx.send_json(ebook_service.assign_books_category(ids, str(body.get("category") or "")))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/bookmark")
def books_bookmark(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    action = str(body.get("action") or "add").strip()
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.manage_bookmark(bid, action, body))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/highlight")
def books_highlight(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    action = str(body.get("action") or "add").strip()
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.manage_highlight(bid, action, body))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/memo-excerpt")
def books_memo_excerpt(ctx: RequestContext):
    from ..core.config import DATA_DIR
    from ..services import domain
    from .memos_life import _record_memo_history_and_index

    body = ctx.read_json()
    if not isinstance(body, dict) or not str(body.get("quote") or "").strip():
        ctx.send_json({"ok": False, "error": "缺少选中内容"}, 400)
        return
    try:
        res = domain.life_tools().append_book_memo_excerpt(DATA_DIR, body)
        _record_memo_history_and_index(res.get("memo"), author="owner")
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/prefs")
def books_prefs(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(ebook_service.save_reader_prefs(body))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.post("/api/books/delete")
def books_delete(ctx: RequestContext):
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    if not bid:
        ctx.send_json({"ok": False, "error": "缺少书籍 id"}, 400)
        return
    try:
        ctx.send_json(ebook_service.delete_book(bid))
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


# ============================================================
# Z-Library Built-in Online Bookstore Routes (/api/books/zlib/*)
# ============================================================

@router.get("/api/books/zlib/status")
def books_zlib_status(ctx: RequestContext):
    refresh = ctx.q("refresh", "0") in ("1", "true", "yes")
    try:
        ctx.send_json(zlib_service.get_status(refresh_profile=refresh))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 500)


@router.post("/api/books/zlib/login")
def books_zlib_login(ctx: RequestContext):
    body = ctx.read_json()
    domain = str(body.get("domain") or "").strip()
    try:
        if body.get("remix_userid") and body.get("remix_userkey"):
            res = zlib_service.login_with_tokens(body["remix_userid"], body["remix_userkey"], domain=domain)
        else:
            res = zlib_service.login_with_credentials(body.get("email", ""), body.get("password", ""), domain=domain)
        ctx.send_json(res)
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 502)


@router.post("/api/books/zlib/logout")
def books_zlib_logout(ctx: RequestContext):
    try:
        ctx.send_json(zlib_service.logout())
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 500)


@router.post("/api/books/zlib/domain")
def books_zlib_domain(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(zlib_service.update_domain(body.get("domain", "")))
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)


@router.get("/api/books/zlib/search")
def books_zlib_search(ctx: RequestContext):
    q = ctx.q("q", "")
    ext = ctx.q("ext", "").strip()
    lang = ctx.q("lang", "").strip()
    order = ctx.q("order", "").strip()
    try:
        page = int(ctx.q("page", "1") or 1)
    except ValueError:
        page = 1
    try:
        exts = [x.strip() for x in ext.split(",") if x.strip()] if ext else None
        langs = [x.strip() for x in lang.split(",") if x.strip()] if lang else None
        ctx.send_json(zlib_service.search_books(q, page=page, extensions=exts, languages=langs, order=order))
    except PermissionError as e:
        ctx.send_json({"ok": False, "need_login": True, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 502)


@router.get("/api/books/zlib/popular")
def books_zlib_popular(ctx: RequestContext):
    feed = ctx.q("feed", "recommended").strip() or "recommended"
    ext = ctx.q("ext", "").strip()
    try:
        page = int(ctx.q("page", "1") or 1)
    except ValueError:
        page = 1
    try:
        exts = [x.strip() for x in ext.split(",") if x.strip()] if ext else None
        ctx.send_json(zlib_service.get_popular_books(feed=feed, page=page, extensions=exts))
    except PermissionError as e:
        ctx.send_json({"ok": False, "need_login": True, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 502)


@router.get("/api/books/zlib/cover")
def books_zlib_cover(ctx: RequestContext):
    url = ctx.q("url", "")
    if not url:
        ctx.handler.send_error(400, "Missing url")
        return
    res = zlib_service.fetch_cover(url)
    if not res:
        ctx.handler.send_error(404, "Cover unavailable")
        return
    data, ct = res
    ctx.handler.send_response(200)
    ctx.handler.send_header("Content-Type", ct)
    ctx.handler.send_header("Content-Length", str(len(data)))
    ctx.handler.send_header("Cache-Control", "public, max-age=86400")
    ctx.handler.end_headers()
    if ctx.handler.command != "HEAD":
        ctx.handler.wfile.write(data)


@router.post("/api/books/zlib/download")
def books_zlib_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = zlib_service.start_download_job(
            book_id=body.get("id", ""),
            book_hash=body.get("hash", ""),
            title=body.get("title", ""),
            author=body.get("author", ""),
            extension=body.get("extension", ""),
            cover_url=body.get("cover_url", ""),
        )
        ctx.send_json(res)
    except PermissionError as e:
        ctx.send_json({"ok": False, "need_login": True, "error": str(e)}, 400)
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 502)


@router.get("/api/books/zlib/jobs")
def books_zlib_jobs(ctx: RequestContext):
    jid = ctx.q("id", "").strip()
    if jid:
        job = zlib_service.get_download_job(jid)
        if not job:
            ctx.send_json({"ok": False, "error": "任务不存在"}, 404)
            return
        ctx.send_json({"ok": True, "job": job})
        return
    ctx.send_json({"ok": True, "jobs": zlib_service.list_download_jobs()})


@router.get("/api/books/tts/voices")
def books_tts_voices(ctx: RequestContext):
    ctx.send_json(tts_service.list_voices())


@router.post("/api/books/tts/speak")
def books_tts_speak(ctx: RequestContext):
    body = ctx.read_json()
    text = str(body.get("text") or "").strip()
    voice = str(body.get("voice") or tts_service.DEFAULT_VOICE).strip()
    try:
        rate = float(body.get("rate") or 1.0)
    except (TypeError, ValueError):
        rate = 1.0
    if not text:
        ctx.send_json({"ok": False, "error": "朗读文本不能为空"}, 400)
        return
    try:
        mp3 = tts_service.synthesize_mp3(text, voice=voice, rate=rate)
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", "audio/mpeg")
        ctx.handler.send_header("Content-Length", str(len(mp3)))
        ctx.handler.send_header("Cache-Control", "private, max-age=3600")
        ctx.handler.end_headers()
        if ctx.handler.command != "HEAD":
            ctx.handler.wfile.write(mp3)
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e)}, 502)


def register_routes(target_router: Router) -> Router:
    target_router.include_router(router)
    return target_router
