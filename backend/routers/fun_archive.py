"""Domain routes for Retro Games / Fun Features (/api/games/*)."""

import os
from urllib.parse import unquote

from ..core.config import NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import staged_upload
from ..services import comics_service, domain

router = Router()


@router.get("/api/games/list")
def games_list(ctx: RequestContext):
    fun_features = domain.fun_features()
    force = ctx.q("refresh", "0") == "1"
    meta = fun_features.load_games_meta(NAS_ROOT)
    ctx.send_json({
        "games": fun_features.scan_games(NAS_ROOT, force_refresh=force),
        "settings": meta.get("settings", {}),
        "ejs_cache": fun_features.get_ejs_cache_stats(NAS_ROOT),
        "cores": fun_features.CORE_LABELS,
    })


@router.get("/api/games/saves")
def games_saves(ctx: RequestContext):
    gid = ctx.q("id", "")
    ctx.send_json({"saves": domain.fun_features().list_game_saves(NAS_ROOT, gid)})


@router.get("/api/games/save")
def games_save_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    sp = domain.fun_features().get_game_save_path(NAS_ROOT, gid, slot, for_read=True)
    if not os.path.isfile(sp):
        ctx.handler.send_error(404)
        return
    with open(sp, "rb") as f:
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
        ctx.send_json({"error": "存档大小异常（最大 48MB）"}, 400)
        return
    try:
        sp = fun_features.get_game_save_path(NAS_ROOT, gid, slot, for_read=False)
        with staged_upload(h.rfile, length, os.path.dirname(sp)) as tmp:
            os.replace(tmp, sp)
        ctx.send_json({"ok": True, "size": length, "slot": slot, "mtime": int(os.path.getmtime(sp))})
    except (EOFError, ValueError) as e:
        ctx.send_json({"error": str(e)}, 400)
    except OSError as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get("/api/games/save_thumb")
def games_save_thumb_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    tp = domain.fun_features().get_game_save_thumb_path(NAS_ROOT, gid, slot)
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
    slot = str(body.get("slot") or "1")
    removed = fun_features.delete_game_save(NAS_ROOT, gid, slot)
    ctx.send_json({"ok": True, "removed": removed, "saves": fun_features.list_game_saves(NAS_ROOT, gid)})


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
        del_saves = bool(body.get("delete_saves", True))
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
            os.replace(tmp, dst)
        fun_features.invalidate_games_cache()
        rel = "/" + os.path.relpath(dst, NAS_ROOT).replace("\\", "/")
        ctx.send_json({"ok": True, "path": rel, "folder": sub or "Games", "size": length})
    except EOFError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get_prefix("/api/games/ejs/")
def games_ejs_asset(ctx: RequestContext):
    h = ctx.handler
    rel_asset = unquote(ctx.path[len("/api/games/ejs/"):])
    try:
        proxy_url = (comics_service.load_pica_config().get("proxy") or "").strip()
        fp, ctype, hit = domain.fun_features().fetch_ejs_asset(NAS_ROOT, rel_asset, proxy_url=proxy_url)
        fsize = os.path.getsize(fp)
        h.send_response(200)
        h.send_header("Content-Type", ctype)
        h.send_header("Content-Length", str(fsize))
        h.send_header("Cache-Control", "public, max-age=2592000")
        h.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
        h.end_headers()
        if h.command == "HEAD":
            return
        with open(fp, "rb") as f:
            while True:
                chunk = f.read(131072)
                if not chunk:
                    break
                h.wfile.write(chunk)
    except ValueError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/games/ejs/clear")
def games_ejs_clear(ctx: RequestContext):
    stats = domain.fun_features().clear_ejs_cache(NAS_ROOT)
    ctx.send_json({"ok": True, "ejs_cache": stats})


def register_routes(target_router: Router) -> Router:
    """Register Retro Games / Fun Features routes on target_router."""
    target_router.include_router(router)
    return target_router
