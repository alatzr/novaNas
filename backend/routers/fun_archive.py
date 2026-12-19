"""Domain routes for Retro Games / Fun Features (/api/games/*)."""

import gzip
import os
import tempfile
import threading
from urllib.parse import unquote

from ..core.config import NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import staged_upload
from ..services import comics_service, domain

router = Router()

_EJS_GZIP_EXTS = {".js", ".mjs", ".css", ".json", ".svg", ".wasm", ".html"}
_EJS_GZ_CACHE: dict[tuple[str, int, int], bytes] = {}
_EJS_GZ_LOCK = threading.Lock()


@router.get("/api/games/list")
def games_list(ctx: RequestContext):
    fun_features = domain.fun_features()
    force = ctx.q("refresh", "0") == "1"
    games = fun_features.scan_games(NAS_ROOT, force_refresh=force)
    ejs_stats = fun_features.get_ejs_cache_stats(NAS_ROOT)
    bios = fun_features.game_bios(NAS_ROOT)
    rev = fun_features.get_games_cache_rev(NAS_ROOT)
    bios_cnt = sum(len(v) for v in bios.values())
    etag = f'W/"games-{rev}-{len(games)}-{ejs_stats.get("files", 0)}-{ejs_stats.get("size", 0)}-{bios_cnt}"'
    inm = (ctx.handler.headers.get("If-None-Match") or "").strip()
    if not force and inm and (inm == etag or etag in inm):
        ctx.handler.send_response(304)
        ctx.handler.send_header("ETag", etag)
        ctx.handler.send_header("Cache-Control", "private, no-cache")
        ctx.handler.end_headers()
        return
    meta = fun_features.load_games_meta(NAS_ROOT)
    ctx.send_json(
        {
            "games": games,
            "settings": meta.get("settings", {}),
            "ejs_cache": ejs_stats,
            "cores": fun_features.CORE_LABELS,
            'engines': fun_features.GAME_ENGINES,
            'folders': {v[1]: v[0] for v in fun_features.PLATFORM_FORMATS.values()},
            'bios': bios,
            'bios_names': fun_features.BIOS_FILES,
        },
        extra_headers=[("ETag", etag), ("Cache-Control", "private, no-cache")],
    )


@router.get("/api/games/saves")
def games_saves(ctx: RequestContext):
    gid = ctx.q("id", "")
    ctx.send_json({"saves": domain.fun_features().list_game_saves(NAS_ROOT, gid)})


@router.get("/api/games/save")
def games_save_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    fun = domain.fun_features()
    try:
        with fun._games_lock:
            sp = fun.check_version(NAS_ROOT, gid, slot, ctx.q('version', ''))
            raw = open(sp, 'rb')
    except ValueError as e:
        return ctx.send_json({'error': str(e)}, 409)
    except FileNotFoundError:
        return ctx.handler.send_error(404)
    with raw as f:
        raw = f.read()
    ctx.send_bytes(raw, "application/octet-stream", 200, extra_headers=[("Cache-Control", "no-store")])


@router.post("/api/games/save")
def games_save_post(ctx: RequestContext):
    h = ctx.handler
    fun_features = domain.fun_features()
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 48 * 1024 * 1024:
        h.close_connection = True
        ctx.send_json({"error": "存档大小异常（最大 48MB）"}, 400)
        return
    try:
        sp = fun_features.get_game_save_path(NAS_ROOT, gid, slot, for_read=False)
        with staged_upload(h.rfile, length, os.path.dirname(sp)) as tmp:
            version = fun_features.publish_save(NAS_ROOT, gid, slot, tmp, ctx.q('version', ''))
        ctx.send_json({'ok': True, 'size': length, 'slot': slot, 'version': version})
    except fun_features.SaveConflict as e:
        ctx.send_json({'error': str(e)}, 409)
    except (EOFError, ValueError) as e:
        ctx.send_json({"error": str(e)}, 400)
    except OSError as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get("/api/games/save_thumb")
def games_save_thumb_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    try:
        tp = domain.fun_features().get_game_save_thumb_path(NAS_ROOT, gid, slot)
    except ValueError as e:
        return ctx.send_json({'error': str(e)}, 400)
    if not os.path.isfile(tp):
        ctx.handler.send_error(404)
        return
    with open(tp, "rb") as f:
        raw = f.read()
    ctype = (
        "image/webp" if (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP")
        else ("image/png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg")
    )
    ctx.send_bytes(raw, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=60")])


@router.post("/api/games/save_thumb")
def games_save_thumb_post(ctx: RequestContext):
    h = ctx.handler
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 2 * 1024 * 1024:
        ctx.send_json({"error": "截图大小异常"}, 400)
        return
    try:
        tp = domain.fun_features().get_game_save_thumb_path(NAS_ROOT, gid, slot)
        with staged_upload(h.rfile, length, os.path.dirname(tp)) as tmp:
            fun = domain.fun_features()
            with fun._games_lock:
                fun.check_version(NAS_ROOT, gid, slot, ctx.q('version', ''))
                os.replace(tmp, tp)
        ctx.send_json({"ok": True, "size": length})
    except (EOFError, ValueError) as e:
        ctx.send_json({"error": str(e)}, 400)
    except OSError as e:
        ctx.send_json({"error": str(e)}, 500)


@router.post("/api/games/save_delete")
def games_save_delete(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    gid = str(body.get("id") or "")
    slot = str(body.get("slot", "1"))
    try:
        with fun_features._games_lock:
            fun_features.check_version(NAS_ROOT, gid, slot, body.get('version'))
            removed = fun_features.delete_game_save(NAS_ROOT, gid, slot)
            saves = fun_features.list_game_saves(NAS_ROOT, gid)
        ctx.send_json({'ok': True, 'removed': removed, 'saves': saves})
    except ValueError as e:
        ctx.send_json({'error': str(e)}, 409)


@router.post('/api/games/restore')
def games_restore(ctx: RequestContext):
    body = ctx.read_json()
    fun = domain.fun_features()
    try:
        gid, slot = body['id'], body['slot']
        path = fun.get_game_save_path(NAS_ROOT, gid, slot)
        with tempfile.NamedTemporaryFile(dir=os.path.dirname(path), delete=False) as tmp:
            try:
                version = fun.publish_save(NAS_ROOT, gid, slot, tmp.name, body['version'], str(body['revision']))
            finally:
                if os.path.exists(tmp.name):
                    os.unlink(tmp.name)
        ctx.send_json({'ok': True, 'version': version})
    except (ValueError, KeyError) as e:
        ctx.send_json({'error': str(e)}, 409)


@router.post("/api/games/meta")
def games_meta(ctx: RequestContext):
    try:
        ctx.send_json(domain.fun_features().update_game_meta(NAS_ROOT, ctx.read_json()))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/cover")
def games_cover(ctx: RequestContext):
    h = ctx.handler
    gid = ctx.q("id", "")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 8 * 1024 * 1024:
        ctx.send_json({"error": "封面图片大小异常（最大 8MB）"}, 400)
        return
    data = h.rfile.read(length)
    if len(data) != length:
        ctx.send_json({"error": "上传中断，文件未完整接收"}, 400)
        return
    try:
        cover_url = domain.fun_features().save_game_cover(
            NAS_ROOT, gid, data, h.headers.get("Content-Type", "")
        )
        ctx.send_json({"ok": True, "cover": cover_url})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/delete")
def games_delete(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    try:
        ids = body.get("ids")
        del_saves = body.get("delete_saves") is True
        if isinstance(ids, list) and ids:
            res = fun_features.delete_games_batch(NAS_ROOT, ids, delete_saves=del_saves)
        else:
            res = fun_features.delete_game(
                NAS_ROOT,
                str(body.get("id") or ""),
                delete_saves=del_saves,
            )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/upload")
def games_upload(ctx: RequestContext):
    h = ctx.handler
    fun_features = domain.fun_features()
    raw_name = ctx.q("name", "")
    req_folder = ctx.q("folder", "auto")
    fname = os.path.basename(raw_name.strip())
    if not fname or fname in (".", ".."):
        ctx.send_json({"error": "文件名无效"}, 400)
        return
    try:
        length = int(h.headers.get("Content-Length", "-1"))
    except ValueError:
        length = -1
    if length <= 0:
        ctx.send_json({"error": "缺少 Content-Length 或文件为空"}, 400)
        return
    try:
        sub = fun_features.resolve_upload_folder(fname, req_folder)
        target_dir = os.path.join(NAS_ROOT, "Games", sub) if sub else os.path.join(NAS_ROOT, "Games")
        os.makedirs(target_dir, exist_ok=True)
        dst = os.path.join(target_dir, fname)
        with staged_upload(h.rfile, length, target_dir) as tmp:
            fun_features.install_rom(tmp, dst)
        rel = "/" + os.path.relpath(dst, NAS_ROOT).replace("\\", "/")
        ctx.send_json({"ok": True, "path": rel, "folder": sub or "Games", "size": length})
    except ValueError as e:
        ctx.send_json({"error": str(e)}, 400)
    except FileExistsError as e:
        ctx.send_json({"error": str(e)}, 409)
    except EOFError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get_prefix('/api/games/bios/')
def game_bios_file(ctx: RequestContext):
    name = ctx.path.rsplit('/', 1)[-1]
    if not any(name in names for names in domain.fun_features().BIOS_FILES.values()):
        return ctx.handler.send_error(404)
    ctx.handler._serve_raw_file('/Games/.bios/' + name, False, '')


@router.get_prefix('/api/games/rom/')
def game_rom(ctx: RequestContext):
    game = domain.fun_features().find_game_by_id(NAS_ROOT, ctx.q('id', ''))
    if not game:
        return ctx.handler.send_error(404)
    ctx.handler._serve_raw_file(game['path'], False, '')


@router.get_prefix("/api/games/ejs/")
def games_ejs_asset(ctx: RequestContext):
    h = ctx.handler
    rel_asset = unquote(ctx.path[len("/api/games/ejs/"):])
    try:
        def proxy_url():
            return (comics_service.load_pica_config().get("proxy") or "").strip()
        fp, ctype, hit = domain.fun_features().fetch_ejs_asset(NAS_ROOT, rel_asset, proxy_url=proxy_url)
        st = os.stat(fp)
        fsize = st.st_size
        etag = f'W/"{fsize:x}-{st.st_mtime_ns:x}"'
        inm = (h.headers.get("If-None-Match") or "").strip()
        if inm and (inm == etag or etag in inm):
            h.send_response(304)
            h.send_header("ETag", etag)
            h.send_header("Cache-Control", "public, max-age=2592000")
            h.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
            h.end_headers()
            return

        ext = os.path.splitext(fp)[1].lower()
        ae = (h.headers.get("Accept-Encoding") or "").lower()
        can_gzip = (ext in _EJS_GZIP_EXTS) and (1024 <= fsize <= 6 * 1024 * 1024)
        use_gzip = can_gzip and ("gzip" in ae)

        if use_gzip:
            ckey = (fp, fsize, st.st_mtime_ns)
            with _EJS_GZ_LOCK:
                gz_bytes = _EJS_GZ_CACHE.get(ckey)
            if gz_bytes is None:
                with open(fp, "rb") as f:
                    gz_bytes = gzip.compress(f.read(), compresslevel=5)
                with _EJS_GZ_LOCK:
                    if len(_EJS_GZ_CACHE) >= 24:
                        _EJS_GZ_CACHE.clear()
                    _EJS_GZ_CACHE[ckey] = gz_bytes
            h.send_response(200)
            h.send_header("Content-Type", ctype)
            h.send_header("Content-Encoding", "gzip")
            h.send_header("Vary", "Accept-Encoding")
            h.send_header("Content-Length", str(len(gz_bytes)))
            h.send_header("ETag", etag)
            h.send_header("Cache-Control", "public, max-age=2592000")
            h.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
            h.end_headers()
            if h.command != "HEAD":
                h.wfile.write(gz_bytes)
            return

        h.send_response(200)
        h.send_header("Content-Type", ctype)
        if can_gzip:
            h.send_header("Vary", "Accept-Encoding")
        h.send_header("Content-Length", str(fsize))
        h.send_header("ETag", etag)
        h.send_header("Cache-Control", "public, max-age=2592000")
        h.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
        h.end_headers()
        headers_sent = True
        if h.command == "HEAD":
            return
        with open(fp, "rb") as f:
            while True:
                chunk = f.read(131072)
                if not chunk:
                    break
                h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    except ValueError as e:
        if 'headers_sent' in locals() and headers_sent:
            h.close_connection = True
        else:
            ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        if 'headers_sent' in locals() and headers_sent:
            h.close_connection = True
        else:
            ctx.send_json({"error": str(e)}, 502)


@router.post("/api/games/ejs/clear")
def games_ejs_clear(ctx: RequestContext):
    stats = domain.fun_features().clear_ejs_cache(NAS_ROOT)
    ctx.send_json({"ok": True, "ejs_cache": stats})


def register_routes(target_router: Router) -> Router:
    """Register Retro Games / Fun Features routes on target_router."""
    target_router.include_router(router)
    return target_router
