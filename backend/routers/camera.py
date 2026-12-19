"""Home Security Camera (家庭监控) v3 HTTP & WebSocket routes: Hardware H.264 fMP4 stream, full-duplex WS audio/talkback & controls."""

import base64
import hashlib
import json
import socket
import struct
import threading

from ..core.config import NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..services import camera_service

router = Router()

_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            return b""
        buf.extend(chunk)
    return bytes(buf)


def _ws_send(sock: socket.socket, lock: threading.Lock, opcode: int, payload: bytes) -> bool:
    n = len(payload)
    if n < 126:
        hdr = bytes([0x80 | (opcode & 0x0F), n])
    elif n < 65536:
        hdr = struct.pack("!BBH", 0x80 | (opcode & 0x0F), 126, n)
    else:
        hdr = struct.pack("!BBQ", 0x80 | (opcode & 0x0F), 127, n)
    with lock:
        try:
            sock.sendall(hdr + payload)
            return True
        except OSError:
            return False


def _ws_recv_frame(sock: socket.socket):
    """Read one RFC 6455 frame -> (fin, opcode, payload) or (None, None, None) on EOF/error."""
    hdr = _recv_exact(sock, 2)
    if len(hdr) < 2:
        return None, None, None
    b0, b1 = hdr[0], hdr[1]
    fin = bool(b0 & 0x80)
    opcode = b0 & 0x0F
    masked = bool(b1 & 0x80)
    length = b1 & 0x7F
    if length == 126:
        ext = _recv_exact(sock, 2)
        if len(ext) < 2:
            return None, None, None
        length = struct.unpack("!H", ext)[0]
    elif length == 127:
        ext = _recv_exact(sock, 8)
        if len(ext) < 8:
            return None, None, None
        length = struct.unpack("!Q", ext)[0]
    if length > 256 * 1024:
        return None, None, None
    mask = _recv_exact(sock, 4) if masked else b""
    if masked and len(mask) < 4:
        return None, None, None
    data = _recv_exact(sock, length) if length > 0 else b""
    if length > 0 and len(data) < length:
        return None, None, None
    if masked and length > 0:
        unmasked = bytearray(length)
        m0, m1, m2, m3 = mask[0], mask[1], mask[2], mask[3]
        for i in range(0, length - 3, 4):
            unmasked[i] = data[i] ^ m0
            unmasked[i + 1] = data[i + 1] ^ m1
            unmasked[i + 2] = data[i + 2] ^ m2
            unmasked[i + 3] = data[i + 3] ^ m3
        for i in range((length // 4) * 4, length):
            unmasked[i] = data[i] ^ mask[i & 3]
        data = bytes(unmasked)
    return fin, opcode, data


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
    ctx.handler.close_connection = True
    try:
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", "video/mp4")
        ctx.handler.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        ctx.handler.send_header("Pragma", "no-cache")
        ctx.handler.send_header("X-Accel-Buffering", "no")
        ctx.handler.send_header("Connection", "close")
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
    ctx.handler.close_connection = True
    try:
        ctx.handler.send_response(200)
        ctx.handler.send_header("Content-Type", "audio/basic")
        ctx.handler.send_header("X-Audio-Format", "ulaw-16000-mono")
        ctx.handler.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        ctx.handler.send_header("Pragma", "no-cache")
        ctx.handler.send_header("X-Accel-Buffering", "no")
        ctx.handler.send_header("Connection", "close")
        ctx.handler.end_headers()
        for chunk in camera_service.audio_ulaw_generator():
            ctx.handler.wfile.write(chunk)
            ctx.handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout, OSError):
        pass


@router.get("/api/camera/audio/ws")
def camera_audio_ws(ctx: RequestContext):
    """Full-duplex low-latency binary WebSocket for live mic listen + voice talkback (16 kHz G.711 u-law)."""
    h = ctx.handler
    if (h.headers.get("Upgrade") or "").lower() != "websocket":
        ctx.send_json({"ok": False, "error": "WebSocket upgrade required"}, 426)
        return
    ws_key = (h.headers.get("Sec-WebSocket-Key") or "").strip()
    if not ws_key:
        ctx.send_json({"ok": False, "error": "Missing Sec-WebSocket-Key"}, 400)
        return

    accept = base64.b64encode(hashlib.sha1((ws_key + _WS_GUID).encode("ascii")).digest()).decode("ascii")
    sock = h.connection
    h.close_connection = True
    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 16384)
    except Exception:
        pass
    try:
        sock.settimeout(45.0)
    except Exception:
        pass

    handshake = (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept}\r\n"
        "X-Accel-Buffering: no\r\n"
        "\r\n"
    ).encode("ascii")
    try:
        sock.sendall(handshake)
    except OSError:
        return

    send_lock = threading.Lock()
    listen_stop: list[threading.Event | None] = [None]
    listen_thread: list[threading.Thread | None] = [None]
    talk_started_here = [False]

    def _stop_listen():
        ev = listen_stop[0]
        if ev is not None:
            ev.set()
            listen_stop[0] = None

    def _start_listen():
        _stop_listen()
        ev = threading.Event()
        listen_stop[0] = ev

        def _pump():
            try:
                for chunk in camera_service.audio_ulaw_generator(stop_event=ev, keepalive=False):
                    if ev.is_set():
                        break
                    if chunk and not _ws_send(sock, send_lock, 0x2, chunk):
                        ev.set()
                        break
            except Exception:
                pass

        t = threading.Thread(target=_pump, name="novanas-audio-ws-tx", daemon=True)
        listen_thread[0] = t
        t.start()

    _ws_send(sock, send_lock, 0x1, json.dumps({"type": "ready", "format": "ulaw-16000-mono"}).encode("utf-8"))

    frag_opcode = 0
    frag_buf = bytearray()
    try:
        while True:
            try:
                fin, opcode, payload = _ws_recv_frame(sock)
            except socket.timeout:
                # Send RFC 6455 ping keepalive so idle sockets stay alive through proxies/NAT
                if not _ws_send(sock, send_lock, 0x9, b"hb"):
                    break
                continue
            if opcode is None:
                break
            if opcode == 0x8:  # Close
                _ws_send(sock, send_lock, 0x8, b"")
                break
            if opcode == 0x9:  # Ping
                _ws_send(sock, send_lock, 0xA, payload[:125])
                continue
            if opcode == 0xA:  # Pong
                continue

            if opcode == 0x0:  # Continuation
                if not frag_opcode:
                    continue
                frag_buf.extend(payload)
                if not fin:
                    continue
                opcode = frag_opcode
                payload = bytes(frag_buf)
                frag_opcode = 0
                frag_buf.clear()
            elif not fin:
                frag_opcode = opcode
                frag_buf = bytearray(payload)
                continue

            if opcode == 0x2:  # Binary: raw 16 kHz G.711 u-law talkback audio
                if payload:
                    talk_started_here[0] = True
                    try:
                        camera_service.push_talk_ulaw(payload)
                    except Exception:
                        pass
            elif opcode == 0x1:  # Text: JSON control command
                try:
                    msg = json.loads(payload.decode("utf-8", "ignore"))
                except Exception:
                    continue
                cmd = str(msg.get("cmd") or "").strip().lower()
                if cmd == "listen":
                    if msg.get("on"):
                        _start_listen()
                    else:
                        _stop_listen()
                elif cmd == "talk_start":
                    talk_started_here[0] = True

                    def _warm():
                        try:
                            camera_service.start_talk()
                            _ws_send(sock, send_lock, 0x1, b'{"type":"talk_ready"}')
                        except Exception as exc:
                            _ws_send(sock, send_lock, 0x1, json.dumps({"type": "talk_error", "error": str(exc)}, ensure_ascii=False).encode("utf-8"))

                    threading.Thread(target=_warm, daemon=True).start()
                elif cmd == "talk_stop":
                    talk_started_here[0] = False
                    try:
                        camera_service.stop_talk()
                    except Exception:
                        pass
                elif cmd == "ping":
                    _ws_send(sock, send_lock, 0x1, json.dumps({"type": "pong", "t": msg.get("t", 0)}).encode("utf-8"))
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        _stop_listen()
        if talk_started_here[0]:
            try:
                camera_service.stop_talk()
            except Exception:
                pass


@router.post("/api/camera/talk/start")
def camera_talk_start(ctx: RequestContext):
    try:
        ctx.send_json(camera_service.start_talk())
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/camera/talk/ulaw")
def camera_talk_ulaw(ctx: RequestContext):
    """Ingest raw 16 kHz G.711 u-law voice chunk (fallback when WebSocket unavailable)."""
    try:
        length = int(ctx.handler.headers.get("Content-Length", "0"))
        if length <= 0 or length > 128 * 1024:
            ctx.send_json({"ok": False, "error": "语音分片长度异常"}, 400)
            return
        raw = ctx.handler.rfile.read(length)
        ctx.send_json(camera_service.push_talk_ulaw(raw))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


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
