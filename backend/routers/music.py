"""Local music library and NetEase Cloud Music (NCM) routes."""

import urllib.request

from ..core.config import DATA_DIR, NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import safe_nas_path
from ..services import domain

router = Router()


@router.get("/api/music/list")
def music_list(ctx: RequestContext):
    fun_features = domain.fun_features()
    ctx.send_json({"tracks": fun_features.scan_music(NAS_ROOT)})


@router.get("/api/music/lrc")
def music_lrc(ctx: RequestContext):
    fun_features = domain.fun_features()
    rel = ctx.q("path", "")
    try:
        full = safe_nas_path(rel)
    except ValueError:
        ctx.send_json({"lines": []})
        return
    ctx.send_json({"lines": fun_features.parse_lrc_file(full)})


@router.get("/api/ncm/status")
def ncm_status(ctx: RequestContext):
    ctx.send_json(domain.ncm_client().get_status(DATA_DIR))


@router.get("/api/ncm/qr/create")
def ncm_qr_create(ctx: RequestContext):
    try:
        ctx.send_json(domain.ncm_client().qr_create())
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/ncm/qr/check")
def ncm_qr_check(ctx: RequestContext):
    key = ctx.q("key", "")
    try:
        ctx.send_json(domain.ncm_client().qr_check(DATA_DIR, key))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/ncm/playlists")
def ncm_playlists(ctx: RequestContext):
    try:
        ctx.send_json({"playlists": domain.ncm_client().get_user_playlists(DATA_DIR)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/ncm/playlist")
def ncm_playlist(ctx: RequestContext):
    pid = ctx.q("id", "")
    try:
        ctx.send_json({"tracks": domain.ncm_client().get_playlist_tracks(DATA_DIR, pid)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/ncm/daily")
def ncm_daily(ctx: RequestContext):
    try:
        ctx.send_json({"tracks": domain.ncm_client().get_daily_recommend(DATA_DIR)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/ncm/search")
def ncm_search(ctx: RequestContext):
    q = ctx.q("q", "")
    try:
        ctx.send_json({"tracks": domain.ncm_client().search_songs(DATA_DIR, q)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/ncm/lyric")
def ncm_lyric(ctx: RequestContext):
    sid = ctx.q("id", "")
    try:
        ctx.send_json(domain.ncm_client().get_song_lyric(DATA_DIR, sid))
    except Exception:
        ctx.send_json({"raw": "", "lines": []})


@router.get("/api/ncm/playinfo")
def ncm_playinfo(ctx: RequestContext):
    sid = ctx.q("id", "")
    lvl = ctx.q("level", "exhigh")
    try:
        ctx.send_json(domain.ncm_client().get_play_bundle(DATA_DIR, sid, level=lvl))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/ncm/likelist")
def ncm_likelist(ctx: RequestContext):
    try:
        ctx.send_json({"ids": domain.ncm_client().get_likelist(DATA_DIR)})
    except Exception:
        ctx.send_json({"ids": []})


@router.get("/api/ncm/stream")
def ncm_stream(ctx: RequestContext):
    h = ctx.handler
    ncm_client = domain.ncm_client()
    sid = ctx.q("id", "")
    lvl = ctx.q("level", "exhigh")
    headers_sent = False
    try:
        info = ncm_client.get_song_url_info(DATA_DIR, sid, level=lvl)
        hdrs = {"User-Agent": "Mozilla/5.0"}
        rng = h.headers.get("Range")
        if rng:
            hdrs["Range"] = rng
        req = urllib.request.Request(info["url"], headers=hdrs)
        with urllib.request.urlopen(req, timeout=30) as upstream:
            h.send_response(upstream.status)
            ct = upstream.headers.get("Content-Type") or ("audio/flac" if info["type"] == "flac" else "audio/mpeg")
            h.send_header("Content-Type", ct)
            has_clen = False
            for hname in ("Content-Length", "Content-Range", "Accept-Ranges"):
                hv = upstream.headers.get(hname)
                if hv:
                    if hname == "Content-Length":
                        has_clen = True
                    h.send_header(hname, hv)
            if not upstream.headers.get("Accept-Ranges"):
                h.send_header("Accept-Ranges", "bytes")
            if not has_clen:
                h.send_header("Connection", "close")
                h.close_connection = True
            h.end_headers()
            headers_sent = True
            if h.command != "HEAD":
                while True:
                    chunk = upstream.read(131072)
                    if not chunk:
                        break
                    h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    except Exception as e:
        if headers_sent:
            h.close_connection = True
        else:
            try:
                ctx.send_json({"error": str(e)}, 502)
            except Exception:
                pass


@router.post("/api/ncm/cookie")
def ncm_cookie(ctx: RequestContext):
    ncm_client = domain.ncm_client()
    body = ctx.read_json()
    ncm_client.save_cookie(DATA_DIR, str(body.get("cookie") or ""))
    ctx.send_json({"ok": True, "status": ncm_client.get_status(DATA_DIR)})


@router.post("/api/ncm/like")
def ncm_like(ctx: RequestContext):
    ncm_client = domain.ncm_client()
    body = ctx.read_json()
    try:
        res = ncm_client.toggle_like(DATA_DIR, str(body.get("id") or ""), bool(body.get("like", True)))
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/ncm/download")
def ncm_download(ctx: RequestContext):
    ncm_client = domain.ncm_client()
    body = ctx.read_json()
    try:
        res = ncm_client.download_song_to_nas(
            DATA_DIR,
            NAS_ROOT,
            str(body.get("id") or ""),
            level=str(body.get("level") or "exhigh"),
            title=str(body.get("title") or ""),
            artist=str(body.get("artist") or ""),
        )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)
