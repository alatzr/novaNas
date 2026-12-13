"""Home Security Camera (家庭监控) v3 HTTP routes: Hardware H.264 fMP4 stream, live audio, voice talkback & controls."""

import socket

from ..core.config import NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..services import camera_service

router = Router()


def _tune_stream_socket(ctx: RequestContext, sndbuf: int = 32768, timeout_sec: float = 5.0) -> None:
    """Prevent TCP bufferbloat on 3 Mbps WAN & detect stalled client sockets promptly."""
    conn = ctx.handler.connection
    try:
        conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass
    try:
        conn.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, sndbuf)
    except Exception:
        pass
    try:
        conn.settimeout(timeout_sec)
    except Exception:
        pass


@router.get("/api/camera/status")
def camera_status(ctx: RequestContext):
    try:
        ctx.send_json(camera_service.get_status())
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 500)


@router.get("/api/camera/stream/fmp4")
def camera_stream_fmp4(ctx: RequestContext):
    """Hardware H.264 Fragmented MP4 live stream for MSE / ManagedMediaSource <video>."""
    _tune_stream_socket(ctx, sndbuf=32768, timeout_sec=5.0)
    try:
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", "video/mp4")
        ctx.handler.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        ctx.handler.send_header("Pragma", "no-cache")
        ctx.handler.send_header("X-Accel-Buffering", "no")
        ctx.handler.end_headers()
        for chunk in camera_service.fmp4_stream_generator():
            ctx.handler.wfile.write(chunk)
            ctx.handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout, OSError):
        pass


@router.get("/api/camera/audio/stream")
def camera_audio_stream(ctx: RequestContext):
    """On-demand live microphone audio stream (16 kHz G.711 u-law, ~16 KB/s)."""
    _tune_stream_socket(ctx, sndbuf=16384, timeout_sec=6.0)
    try:
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", "audio/basic")
        ctx.handler.send_header("X-Audio-Format", "ulaw-16000-mono")
        ctx.handler.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        ctx.handler.send_header("Pragma", "no-cache")
        ctx.handler.send_header("X-Accel-Buffering", "no")
        ctx.handler.end_headers()
        for chunk in camera_service.audio_ulaw_generator():
            ctx.handler.wfile.write(chunk)
            ctx.handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout, OSError):
        pass


@router.post("/api/camera/talk/pcm")
def camera_talk_pcm(ctx: RequestContext):
    """Ingest raw 16 kHz 16-bit mono LE PCM voice chunk and play on phone loudspeaker."""
    try:
        length = int(ctx.handler.headers.get("Content-Length", "0"))
        if length <= 0 or length > 512 * 1024:
            ctx.send_json({"ok": False, "error": "语音分片长度异常"}, 400)
            return
        raw = ctx.handler.rfile.read(length)
        ctx.send_json(camera_service.push_talk_pcm(raw))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/camera/talk/stop")
def camera_talk_stop(ctx: RequestContext):
    try:
        ctx.send_json(camera_service.stop_talk())
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/camera/talk/tts")
def camera_talk_tts(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = camera_service.speak_tts(
            text=str(body.get("text") or ""),
            voice=str(body.get("voice") or "zh-CN-XiaoxiaoNeural"),
        )
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.get("/api/camera/snapshot")
def camera_snapshot_raw(ctx: RequestContext):
    jpg, err = camera_service.get_latest_snapshot_bytes()
    if not jpg:
        ctx.send_json({"ok": False, "error": err or "暂无画面"}, 503)
        return
    ctx.handler.send_response(200)
    ctx.handler.send_header("Content-Type", "image/jpeg")
    ctx.handler.send_header("Content-Length", str(len(jpg)))
    ctx.handler.send_header("Cache-Control", "no-store")
    ctx.handler.end_headers()
    ctx.handler.wfile.write(jpg)


@router.post("/api/camera/control")
def camera_control(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(camera_service.handle_control(body))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/camera/config")
def camera_config(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(camera_service.update_config(body))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.get("/api/camera/media")
def camera_media_list(ctx: RequestContext):
    kind = ctx.q("kind", "all").strip() or "all"
    try:
        ctx.send_json(camera_service.list_media(kind=kind))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.get("/api/camera/file")
def camera_media_file(ctx: RequestContext):
    kind = ctx.q("kind", "snapshots").strip()
    name = ctx.q("name", "").strip()
    dl = ctx.q("download", "0") in ("1", "true")
    try:
        fp = camera_service.resolve_media_file(kind, name)
        rel = "/" + fp[len(NAS_ROOT):].lstrip("/") if fp.startswith(NAS_ROOT) else ""
        if rel:
            ctx.handler._serve_raw_file(rel, dl, "")
            return
        ctx.send_json({"ok": False, "error": "文件不存在"}, 404)
    except FileNotFoundError:
        ctx.send_json({"ok": False, "error": "文件不存在"}, 404)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/camera/delete")
def camera_media_delete(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(camera_service.delete_media_file(str(body.get("kind") or ""), str(body.get("name") or "")))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


def register_routes(root: Router) -> None:
    root.include_router(router)
