"""Local media, TV portal, /play, TVBox VOD/Photos/Live, and IPTV routes."""

import os
import ssl
import urllib.request
from urllib.parse import urlparse

from ..core.auth import verify_media_token
from ..core.config import IPTV_FAVS_PATH, NAS_ROOT, PORT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import load_json_file, safe_nas_path, save_json_file
from ..services import iptv_tvbox_service as iptv
from ..services import media_service

router = Router()


@router.get("/tv", auth="public", wan_guard=True)
@router.get("/tv/", auth="public", wan_guard=True)
def tv_page(ctx: RequestContext):
    ctx.handler._serve_static("tv.html")


@router.get("/play", auth="custom")
@router.get("/play/", auth="custom")
def play_page(ctx: RequestContext):
    if not ctx.handler._is_authenticated():
        ctx.send_redirect("/")
        return
    ctx.handler._serve_static("play.html")


@router.get("/tvbox", auth="public", wan_guard=True)
@router.get("/tvbox/", auth="public", wan_guard=True)
@router.get("/api/tvbox/config.json", auth="public", wan_guard=True)
def tvbox_config(ctx: RequestContext):
    host = ctx.handler.headers.get("Host") or f"127.0.0.1:{PORT}"
    ctx.send_json(iptv.build_tvbox_config(f"http://{host}"))


@router.get("/api/tvbox/vod", auth="public", wan_guard=True)
def tvbox_vod(ctx: RequestContext):
    host = ctx.handler.headers.get("Host") or f"127.0.0.1:{PORT}"
    ctx.send_json(iptv.build_tvbox_vod(f"http://{host}", ctx.qs))


@router.get("/api/tvbox/photos", auth="public", wan_guard=True)
def tvbox_photos(ctx: RequestContext):
    host = ctx.handler.headers.get("Host") or f"127.0.0.1:{PORT}"
    ctx.send_json(iptv.build_tvbox_photos(f"http://{host}", ctx.qs))


@router.get("/api/tvbox/photo_video", auth="custom", wan_guard=True)
def tvbox_photo_video(ctx: RequestContext):
    h = ctx.handler
    rel = ctx.q("path", "")
    tok = ctx.q("token", "")
    if not h._is_authenticated() and not verify_media_token(rel, tok):
        ctx.send_json({"error": "Unauthorized"}, 401)
        return
    try:
        full = safe_nas_path(rel)
    except ValueError:
        h.send_error(403)
        return
    if not os.path.isfile(full):
        h.send_error(404)
        return
    mp4_path = iptv.get_or_create_photo_mp4(full, duration=10)
    if not mp4_path or not os.path.isfile(mp4_path):
        h.send_error(500, "Failed to render photo frame")
        return
    file_size = os.path.getsize(mp4_path)
    range_hdr = h.headers.get("Range")
    start = 0
    end = file_size - 1
    status = 200
    if range_hdr and range_hdr.startswith("bytes="):
        spec = range_hdr[6:].split(",")[0].strip()
        if "-" in spec:
            a, b = spec.split("-", 1)
            if a.strip().isdigit():
                start = int(a.strip())
            if b.strip().isdigit():
                end = min(int(b.strip()), file_size - 1)
            if start > end or start >= file_size:
                h.send_error(416)
                return
            status = 206
    length = end - start + 1
    h.send_response(status)
    h.send_header("Content-Type", "video/mp4")
    h.send_header("Accept-Ranges", "bytes")
    h.send_header("Content-Length", str(length))
    h.send_header("Cache-Control", "public, max-age=86400")
    if status == 206:
        h.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
    h.end_headers()
    if h.command == "HEAD":
        return
    try:
        with open(mp4_path, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                h.wfile.write(chunk)
                remaining -= len(chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass


@router.get("/api/tvbox/live.txt", auth="public", wan_guard=True)
def tvbox_live_txt(ctx: RequestContext):
    h = ctx.handler
    host = h.headers.get("Host") or f"127.0.0.1:{PORT}"
    use_proxy = ctx.q("proxy", "0") == "1"
    try:
        txt = iptv.build_tvbox_live_txt(f"http://{host}", use_proxy=use_proxy)
        data = txt.encode("utf-8")
        h.send_response(200)
        h.send_header("Content-Type", "text/plain; charset=utf-8")
        h.send_header("Content-Length", str(len(data)))
        h.send_header("Cache-Control", "no-store")
        h.end_headers()
        if h.command != "HEAD":
            h.wfile.write(data)
    except Exception as e:
        h.send_error(502, str(e))


@router.get("/api/tv/home", auth="public", wan_guard=True)
def tv_home(ctx: RequestContext):
    media = media_service.scan_media()
    iptv_data = {"groups": [], "channels": [], "favorites": load_json_file(IPTV_FAVS_PATH, [])}
    try:
        _, txt = iptv.get_iptv_playlist_text("", False)
        parsed_ch = iptv.parse_m3u_channels(txt)
        iptv_data["groups"] = parsed_ch["groups"]
        iptv_data["channels"] = parsed_ch["channels"]
    except Exception:
        pass
    ctx.send_json({
        "videos": media.get("videos", []),
        "photos": media.get("photos", []),
        "iptv": iptv_data,
    })


@router.get("/api/iptv/playlist.m3u", auth="public", wan_guard=True)
def iptv_playlist_m3u(ctx: RequestContext):
    h = ctx.handler
    try:
        _, text = iptv.get_iptv_playlist_text("", False)
        data = text.encode("utf-8")
        h.send_response(200)
        h.send_header("Content-Type", "audio/x-mpegurl; charset=utf-8")
        h.send_header("Content-Length", str(len(data)))
        h.end_headers()
        if h.command != "HEAD":
            h.wfile.write(data)
    except Exception as e:
        h.send_error(502, str(e))


@router.get("/api/iptv/stream", auth="public", wan_guard=True)
def iptv_stream(ctx: RequestContext):
    h = ctx.handler
    target_url = ctx.q("url", "")
    parsed_t = urlparse(target_url)
    if parsed_t.scheme not in ("http", "https"):
        h.send_error(400)
        return
    ssl_ctx = ssl._create_unverified_context()
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl_ctx))
    req = urllib.request.Request(
        target_url,
        headers={
            "User-Agent": "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/124.0.0.0",
            "Accept": "*/*",
        },
    )
    try:
        resp = opener.open(req, timeout=15)
        final_url = resp.geturl() or target_url
        ctype = resp.headers.get("Content-Type", "application/octet-stream")
        is_m3u = (
            "mpegurl" in ctype.lower()
            or final_url.split("?")[0].lower().endswith(".m3u8")
            or final_url.split("?")[0].lower().endswith(".m3u")
        )
        first_chunk = resp.read(65536)
        if is_m3u or first_chunk.lstrip().startswith(b"#EXTM3U"):
            rest = resp.read()
            resp.close()
            text = (first_chunk + rest).decode("utf-8", errors="replace")
            rewritten = iptv.rewrite_m3u8_content(text, final_url)
            h.send_response(200)
            h.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
            h.send_header("Content-Length", str(len(rewritten)))
            h.send_header("Access-Control-Allow-Origin", "*")
            h.send_header("Cache-Control", "no-store")
            h.end_headers()
            if h.command != "HEAD":
                h.wfile.write(rewritten)
            return

        h.send_response(200)
        h.send_header("Content-Type", ctype)
        h.send_header("Access-Control-Allow-Origin", "*")
        h.send_header("Cache-Control", "no-store")
        clen = resp.headers.get("Content-Length")
        if clen:
            h.send_header("Content-Length", clen)
        else:
            h.send_header("Connection", "close")
            h.close_connection = True
        h.end_headers()
        if h.command == "HEAD":
            resp.close()
            return
        headers_sent = True
        try:
            if first_chunk:
                h.wfile.write(first_chunk)
            while True:
                buf = resp.read(65536)
                if not buf:
                    break
                h.wfile.write(buf)
        except (BrokenPipeError, ConnectionResetError, OSError):
            h.close_connection = True
        finally:
            resp.close()
    except Exception:
        if 'headers_sent' in locals() and headers_sent:
            h.close_connection = True
        else:
            h.send_error(502)


@router.get("/api/media")
def media_scan(ctx: RequestContext):
    ctx.send_json(media_service.scan_media())


@router.get("/api/media/timeline", auth="session")
def media_timeline(ctx: RequestContext):
    rel_dir = ctx.q("dir", "")
    try:
        limit = int(ctx.q("limit", "200"))
    except ValueError:
        limit = 200
    try:
        offset = int(ctx.q("offset", "0"))
    except ValueError:
        offset = 0
    try:
        data = media_service.get_photo_timeline(
            NAS_ROOT, rel_dir=rel_dir, limit=limit, offset=offset,
            query=ctx.q("q", ""), refresh=ctx.q("refresh", "") == "1",
        )
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 403)
        return
    ctx.send_json(data)


@router.post("/api/media/thumbs/warm", auth="session")
def media_thumbs_warm(ctx: RequestContext):
    body = ctx.read_json() or {}
    if not isinstance(body, dict):
        body = {}
    rel_dir = str(body.get("dir", "") or "")
    try:
        res = media_service.enqueue_thumb_warm(NAS_ROOT, rel_dir=rel_dir)
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 403)
        return
    ctx.send_json(res)


@router.get("/api/media/thumbs/status", auth="session")
def media_thumbs_status(ctx: RequestContext):
    ctx.send_json(media_service.get_thumb_warm_status())


@router.get("/api/iptv/channels")
def iptv_channels(ctx: RequestContext):
    sid = ctx.q("source", "")
    refresh = ctx.q("refresh", "0") == "1"
    try:
        active_sid, text = iptv.get_iptv_playlist_text(sid, refresh)
        parsed_ch = iptv.parse_m3u_channels(text)
        cfg = iptv.load_iptv_config()
        favs = load_json_file(IPTV_FAVS_PATH, [])
        ctx.send_json({
            "active_source": active_sid,
            "custom_url": cfg.get("custom_url", ""),
            "sources": iptv.IPTV_BUILTIN_SOURCES,
            "groups": parsed_ch["groups"],
            "channels": parsed_ch["channels"],
            "favorites": favs,
        })
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/iptv/config")
def iptv_config_save(ctx: RequestContext):
    body = ctx.read_json()
    cfg = iptv.load_iptv_config()
    if "active_source" in body:
        cfg["active_source"] = str(body["active_source"])
    if "custom_url" in body:
        cfg["custom_url"] = str(body["custom_url"]).strip()
    iptv.save_iptv_config(cfg)
    ctx.send_json({"ok": True, "config": cfg})


@router.post("/api/iptv/favorites")
def iptv_favorites_toggle(ctx: RequestContext):
    body = ctx.read_json()
    cid = str(body.get("id", "")).strip()
    if not cid:
        ctx.send_json({"error": "缺少频道 ID"}, 400)
        return
    with iptv._iptv_favorites_lock:
        favs = load_json_file(IPTV_FAVS_PATH, [])
        faved = cid not in favs and body.get("favorite") is not False
        favs = [cid, *favs] if faved else [x for x in favs if x != cid]
        save_json_file(IPTV_FAVS_PATH, favs)
    ctx.send_json({"ok": True, "favorited": faved, "favorites": favs})
