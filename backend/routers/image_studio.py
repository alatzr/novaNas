"""Domain routes for Image Studio (/api/imgstudio/*)."""

import os
import re
from urllib.parse import quote

from ..core.config import DATA_DIR
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import safe_nas_path, staged_upload
from ..services import domain

router = Router()


@router.get("/api/imgstudio/caps")
def imgstudio_caps(ctx: RequestContext):
    ctx.send_json(domain.image_studio().get_capabilities())


@router.get("/api/imgstudio/file")
def imgstudio_file(ctx: RequestContext):
    h = ctx.handler
    iid = ctx.q("id", "")
    thumb = ctx.q("thumb", "0") in ("1", "true", "yes")
    download = ctx.q("download", "0") in ("1", "true", "yes")
    try:
        fpath, mime, fname = domain.image_studio().resolve_file_for_serving(DATA_DIR, iid, thumb=thumb)
        fsize = os.path.getsize(fpath)
        h.send_response(200)
        h.send_header("Content-Type", mime)
        h.send_header("Content-Length", str(fsize))
        h.send_header("Cache-Control", "private, max-age=3600")
        if download:
            safe_ascii = re.sub(r"[^\x20-\x7e]", "_", fname).replace('"', "_") or "image"
            h.send_header(
                "Content-Disposition",
                f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{quote(fname)}',
            )
        h.end_headers()
        if h.command != "HEAD":
            with open(fpath, "rb") as f:
                while True:
                    chunk = f.read(256 * 1024)
                    if not chunk:
                        break
                    h.wfile.write(chunk)
    except FileNotFoundError as e:
        ctx.send_json({"error": str(e)}, 404)
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/imgstudio/upload")
def imgstudio_upload(ctx: RequestContext):
    h = ctx.handler
    image_studio = domain.image_studio()
    ctype = (h.headers.get("Content-Type") or "").lower()
    if "application/json" in ctype:
        body = ctx.read_json()
        nas_rel = str(body.get("nas_path") or "").strip()
        if not nas_rel:
            ctx.send_json({"error": "缺少 nas_path"}, 400)
            return
        try:
            full = safe_nas_path(nas_rel)
            item = image_studio.import_from_nas(DATA_DIR, full)
            ctx.send_json({"ok": True, "item": item})
        except Exception as e:
            ctx.send_json({"error": str(e)}, 400)
        return
    length = int(h.headers.get("Content-Length", "0") or 0)
    if length <= 0:
        ctx.send_json({"error": "上传文件为空"}, 400)
        return
    if length > 120 * 1024 * 1024:
        ctx.send_json({"error": "单文件超过 120MB 限制"}, 413)
        return
    orig_name = ctx.q("name", "upload.png") or "upload.png"
    sdir = image_studio._studio_dir(DATA_DIR)
    try:
        with staged_upload(h.rfile, length, sdir) as tmp_path:
            item = image_studio._register_file(DATA_DIR, tmp_path, orig_name, role="input")
        ctx.send_json({"ok": True, "item": item})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/imgstudio/process")
def imgstudio_process(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action") or "")
    ids = body.get("ids") if isinstance(body.get("ids"), list) else []
    opts = body.get("options") if isinstance(body.get("options"), dict) else {}
    try:
        res = domain.image_studio().dispatch_process(
            DATA_DIR, action, [str(x) for x in ids], opts, safe_nas_path_fn=safe_nas_path
        )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


def register_routes(target_router: Router) -> Router:
    """Register Image Studio routes on target_router."""
    target_router.include_router(router)
    return target_router
