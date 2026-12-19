"""Shared HTTP handler base, RequestContext, WAN guard, static/gzip, Range streaming, SSE, and RDP WS proxy."""

import gzip
import json
import mimetypes
import os
import posixpath
import re
import select
import shutil
import socket
import subprocess
import threading
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, quote, unquote, urlparse

from .auth import (
    is_authenticated_headers,
    is_wan_protected_lan_path,
    is_wan_request,
    verify_media_token,
)
from .config import (
    BASE_DIR,
    DATA_DIR,
    NAS_ROOT,
    STATIC_DIR,
    SUBTITLE_EXTS,
    SUBTITLE_MAX_BYTES,
)
from .storage import detect_external_sd, safe_nas_path, to_rel_path
from ..services import domain as _domain
from ..services.media_service import find_video_subtitles, subtitle_to_vtt

_static_gzip: Dict[str, Any] = {}
_static_gzip_lock = threading.Lock()
_COMPRESSIBLE_STATIC_NAMES = {
    "index.html",
    "style.css",
    "app.js",
    "tv.js",
    "pc-desktop.html",
    "hls.min.js",
    "guac.min.js",
}
_COMPRESSIBLE_STATIC_EXTS = {
    ".css",
    ".js",
    ".mjs",
    ".html",
    ".htm",
    ".svg",
    ".json",
}


def _is_compressible_static(rel: str) -> bool:
    name = os.path.basename(rel)
    if name in _COMPRESSIBLE_STATIC_NAMES:
        return True
    ext = os.path.splitext(name)[1].lower()
    return ext in _COMPRESSIBLE_STATIC_EXTS


def _etag_matches(inm_header: str, etag: str) -> bool:
    """RFC 7232 weak ETag comparison supporting comma-separated lists and '*'."""
    if not inm_header:
        return False
    def _norm(tag: str) -> str:
        t = tag.strip()
        if t.startswith(("W/", "w/")):
            t = t[2:].strip()
        return t
    target = _norm(etag)
    for part in inm_header.split(","):
        tok = part.strip()
        if not tok:
            continue
        if tok == "*" or _norm(tok) == target:
            return True
    return False


def accepts_gzip(header: str) -> bool:
    weights = {}
    for item in header.lower().split(","):
        name, *params = item.strip().split(";")
        weight = 1.0
        for param in params:
            key, _, value = param.strip().partition("=")
            if key.strip() == "q":
                try:
                    weight = float(value)
                except ValueError:
                    weight = 0
        weights[name.strip()] = weight
    return weights.get("gzip", weights.get("*", 0)) > 0


def prepare_static_gzip():
    for name in ("index.html", "style.css", "app.js", "tv.js", "pc-desktop.html", "hls.min.js", "guac.min.js"):
        full = os.path.join(STATIC_DIR, name)
        if not os.path.isfile(full):
            continue
        try:
            stat = os.stat(full)
        except OSError:
            continue
        # If a fresh pre-compressed sibling .gz exists on disk, stream it directly to save RAM
        gz_path = full + ".gz"
        if os.path.isfile(gz_path):
            try:
                gz_stat = os.stat(gz_path)
                if gz_stat.st_mtime_ns >= stat.st_mtime_ns and gz_stat.st_size > 0:
                    _static_gzip.pop(name, None)
                    continue
            except OSError:
                pass
        with open(full, "rb") as f:
            _static_gzip[name] = (
                (stat.st_mtime_ns, stat.st_size),
                gzip.compress(f.read(), compresslevel=5, mtime=0),
            )


@dataclass
class RequestContext:
    handler: "NovaNASHandler"
    method: str
    path: str
    qs: Dict[str, list]
    raw_query: str
    parsed: Any
    route: Any = None
    params: Dict[str, Any] = field(default_factory=dict)

    def q(self, key: str, default: str = "") -> str:
        vals = self.qs.get(key)
        return vals[0] if vals else default

    def send_json(self, data, status: int = 200, extra_headers=None):
        self.handler._send_json(data, status=status, extra_headers=extra_headers)

    def read_json(self, max_bytes: int = 2 * 1024 * 1024):
        return self.handler._read_json(max_bytes=max_bytes)

    def send_bytes(self, data: bytes, content_type: str, status: int = 200, extra_headers=None):
        self.handler._send_bytes(data, content_type, status=status, extra_headers=extra_headers)

    def send_html(self, html_str: str, status: int = 200, extra_headers=None):
        self.handler._send_bytes(
            html_str.encode("utf-8"),
            "text/html; charset=utf-8",
            status=status,
            extra_headers=extra_headers,
        )

    def send_redirect(self, location: str, status: int = 302):
        self.handler.send_response(status)
        self.handler.send_header("Location", location)
        self.handler.send_header("Content-Length", "0")
        self.handler.end_headers()

    def start_sse(self):
        self.handler.close_connection = True
        self.handler.send_response(200)
        self.handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.handler.send_header("Cache-Control", "no-cache, no-store")
        self.handler.send_header("Connection", "close")
        self.handler.send_header("X-Accel-Buffering", "no")
        self.handler.end_headers()

    def write_sse_json(self, obj):
        self.handler.wfile.write(f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode("utf-8"))
        self.handler.wfile.flush()

    def write_sse_event(self, event: str, obj):
        payload = json.dumps(obj, ensure_ascii=False)
        self.handler.wfile.write(f"event: {event}\ndata: {payload}\n\n".encode("utf-8"))
        self.handler.wfile.flush()

    def write_sse_comment(self, comment: str = "keepalive"):
        self.handler.wfile.write(f": {comment}\n\n".encode("utf-8"))
        self.handler.wfile.flush()


def wan_guard_middleware(ctx: RequestContext, next_fn):
    """Protect LAN-only unauthenticated TV/TVBox/IPTV endpoints when accessed via WAN tunnel/proxy."""
    if ctx.method in ("GET", "HEAD"):
        if ctx.handler._is_wan_request() and not ctx.handler._is_authenticated():
            if is_wan_protected_lan_path(ctx.path):
                ctx.send_json({"error": "Unauthorized"}, 401)
                return
    next_fn(ctx)


class NovaNASHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30.0
    router = None  # Bound by backend.app.create_handler_class()

    _AI_ARTIFACT_SECRET_FILES = {
        "config.json", "ai_config.json", "pc_agent_config.json", "mihomo_meta.json",
        "pica_config.json", "vault_data.json", "ncm_cookie.txt", "ai_mcp.json", "zlib_config.json", "pet_config.json", ".env",
    }

    def log_message(self, fmt, *args):
        pass

    def _send_json(self, data, status=200, extra_headers=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        extra_keys = {k.lower() for k, _ in (extra_headers or [])}
        use_gzip = (
            len(body) > 1024
            and "content-encoding" not in extra_keys
            and accepts_gzip(self.headers.get("Accept-Encoding", ""))
        )
        if use_gzip:
            body = gzip.compress(body, compresslevel=5)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            if "vary" not in extra_keys:
                self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_bytes(self, data: bytes, content_type: str, status: int = 200, extra_headers=None):
        extra_keys = {k.lower() for k, _ in (extra_headers or [])}
        ct_lower = (content_type or "").lower()
        use_gzip = (
            ct_lower.startswith("text/html")
            and len(data) > 1024
            and "content-encoding" not in extra_keys
            and accepts_gzip(self.headers.get("Accept-Encoding", ""))
        )
        payload = gzip.compress(data, compresslevel=5) if use_gzip else data
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            if "vary" not in extra_keys:
                self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(payload)))
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def _read_json(self, max_bytes: int = 2 * 1024 * 1024):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.close_connection = True
            return {}
        if length <= 0:
            return {}
        if length > max_bytes:
            self.close_connection = True
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _is_authenticated(self) -> bool:
        return is_authenticated_headers(self.headers)

    def _is_wan_request(self) -> bool:
        return is_wan_request(self.headers)

    def _serve_static(self, rel: str):
        if rel in ("", "/"):
            rel = "index.html"
        else:
            rel = rel.lstrip("/")
        static_root = os.path.realpath(STATIC_DIR)
        full = os.path.realpath(os.path.join(STATIC_DIR, rel))
        if not os.path.isfile(full) and rel.startswith("static/"):
            rel = rel[len("static/"):]
            full = os.path.realpath(os.path.join(STATIC_DIR, rel))
        if not full.startswith(static_root + os.sep) and full != static_root:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return

        stat = os.stat(full)
        etag = f'W/"{stat.st_size}-{stat.st_mtime_ns}"'
        has_v = "v" in parse_qs(urlparse(self.path).query)
        is_sw = (rel == "sw.js")
        if rel == "index.html":
            cache_control = "no-cache, must-revalidate"
        elif is_sw:
            cache_control = "no-cache"
        elif has_v or (rel.startswith("wallpapers/") and rel.endswith(".webp")) or rel == "login-bg.webp":
            cache_control = "public, max-age=31536000, immutable"
        else:
            cache_control = "no-cache"

        compressible = _is_compressible_static(rel)

        # Conditional GET / 304 Not Modified
        if _etag_matches(self.headers.get("If-None-Match", ""), etag):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            if is_sw:
                self.send_header("Service-Worker-Allowed", "/")
            if compressible:
                self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            return

        ctype, _ = mimetypes.guess_type(full)
        ext = os.path.splitext(full)[1].lower()
        if ext == ".mjs":
            ctype = "application/javascript"
        elif ext == ".svg":
            ctype = "image/svg+xml"
        elif not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"

        compressed = False
        stream_path: Optional[str] = None
        data: Optional[bytes] = None
        content_length = stat.st_size

        if compressible and accepts_gzip(self.headers.get("Accept-Encoding", "")):
            # 1. Prefer pre-compressed sibling <file>.gz when fresh
            gz_path = full + ".gz"
            if os.path.isfile(gz_path):
                try:
                    gz_stat = os.stat(gz_path)
                    if gz_stat.st_mtime_ns >= stat.st_mtime_ns and gz_stat.st_size > 0:
                        stream_path = gz_path
                        content_length = gz_stat.st_size
                        compressed = True
                except OSError:
                    pass
            # 2. Fall back to in-memory cache or on-the-fly gzip for compressible text assets
            if not compressed:
                with _static_gzip_lock:
                    cached = _static_gzip.get(rel)
                if cached and cached[0] == (stat.st_mtime_ns, stat.st_size):
                    data = cached[1]
                    content_length = len(data)
                    compressed = True
                elif stat.st_size > 0:
                    with open(full, "rb") as f:
                        raw = f.read()
                    gz_bytes = gzip.compress(raw, compresslevel=5, mtime=0)
                    if stat.st_size <= 4 * 1024 * 1024:
                        with _static_gzip_lock:
                            _static_gzip[rel] = ((stat.st_mtime_ns, stat.st_size), gz_bytes)
                    data = gz_bytes
                    content_length = len(gz_bytes)
                    compressed = True

        if not compressed:
            stream_path = full
            content_length = stat.st_size

        self.send_response(200)
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        if compressible:
            self.send_header("Vary", "Accept-Encoding")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(content_length))
        if rel == "play.html":
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        if is_sw:
            self.send_header("Service-Worker-Allowed", "/")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            if stream_path is not None:
                with open(stream_path, "rb") as f:
                    while True:
                        chunk = f.read(262144)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            elif data is not None:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _serve_raw_file(self, rel_path: str, force_download: bool, token: str):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return

        st = os.stat(full)
        file_size = st.st_size
        etag = f'W/"{file_size:x}-{st.st_mtime_ns:x}"'
        ctype, _ = mimetypes.guess_type(full)
        ext = os.path.splitext(full)[1].lower()
        if ext == ".pdf":
            ctype = "application/pdf"
        elif not ctype:
            if ext == ".mkv":
                ctype = "video/x-matroska"
            elif ext == ".mp4":
                ctype = "video/mp4"
            else:
                ctype = "application/octet-stream"

        range_hdr = self.headers.get("Range")
        is_game_rom = self.path.startswith("/api/games/rom/") or ("rev=" in self.path)
        cache_ctrl = "private, max-age=604800" if (is_game_rom and not force_download) else ""

        inm = (self.headers.get("If-None-Match") or "").strip()
        if not range_hdr and not force_download and inm and (inm == etag or etag in inm):
            self.send_response(304)
            self.send_header("ETag", etag)
            if cache_ctrl:
                self.send_header("Cache-Control", cache_ctrl)
            self.end_headers()
            return

        start = 0
        end = file_size - 1
        status = 200

        if range_hdr and range_hdr.startswith("bytes="):
            try:
                spec = range_hdr.split("=", 1)[1].split(",")[0].strip()
                s_str, e_str = spec.split("-", 1)
                if s_str:
                    start = int(s_str)
                    end = int(e_str) if e_str else file_size - 1
                else:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                    end = file_size - 1
                if start >= file_size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                status = 206
            except Exception:
                start = 0
                end = file_size - 1
                status = 200

        length = max(0, end - start + 1) if file_size > 0 else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("ETag", etag)
        if cache_ctrl:
            self.send_header("Cache-Control", cache_ctrl)
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        fname = quote(os.path.basename(full))
        if force_download:
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{fname}")
        elif ext == ".pdf":
            self.send_header("Content-Disposition", f"inline; filename*=UTF-8''{fname}")
        self.end_headers()

        if self.command == "HEAD" or length == 0:
            return
        try:
            with open(full, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(262144, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            if remaining > 0:
                self.close_connection = True
        except (BrokenPipeError, ConnectionResetError, OSError):
            self.close_connection = True

    def _serve_video_subtitles(self, rel_path: str, token: str):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self._send_json({"error": "非法路径"}, 403)
            return
        if not os.path.isfile(full):
            self._send_json({"error": "视频文件不存在"}, 404)
            return
        self._send_json(find_video_subtitles(full))

    def _serve_subtitle_vtt(self, rel_path: str, token: str, offset_str: str = "0"):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return
        ext = os.path.splitext(full)[1].lower()
        if ext not in SUBTITLE_EXTS:
            self.send_error(415, "Unsupported subtitle format")
            return
        try:
            fsize = os.path.getsize(full)
        except OSError:
            self.send_error(404)
            return
        if fsize > SUBTITLE_MAX_BYTES:
            self.send_error(413, "Subtitle file too large")
            return
        try:
            offset_sec = float(offset_str or 0.0)
            # A remuxed stream may begin hours into the source video.
            if not (-86400.0 <= offset_sec <= 600.0):
                offset_sec = 0.0
        except (TypeError, ValueError):
            offset_sec = 0.0
        try:
            with open(full, "rb") as f:
                raw = f.read()
            vtt_bytes = subtitle_to_vtt(raw, ext, offset_sec).encode("utf-8")
        except Exception as e:
            self.send_error(500, str(e))
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/vtt; charset=utf-8")
        self.send_header("Content-Length", str(len(vtt_bytes)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            self.wfile.write(vtt_bytes)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _resolve_ai_artifact(self, raw_path: str) -> str:
        p = unquote(str(raw_path or "")).strip()
        if not p:
            raise ValueError("路径为空")
        if p.startswith("file://"):
            p = p[7:]
        p = re.sub(r"#L\d+(?:-L?\d+)?$", "", p)
        p = p.replace("\\", "/")

        candidates = []
        if p.startswith("~"):
            candidates.append(os.path.expanduser(p))
        elif p.startswith("/"):
            candidates.append(p)
            try:
                candidates.append(safe_nas_path(p))
            except Exception:
                pass
        else:
            candidates.append(os.path.join(BASE_DIR, p))
            try:
                candidates.append(safe_nas_path("/" + p))
            except Exception:
                pass

        allowed_roots = [os.path.realpath(NAS_ROOT), os.path.realpath(BASE_DIR), os.path.realpath(DATA_DIR)]
        sd = detect_external_sd()
        if sd and sd.get("root_path"):
            allowed_roots.append(os.path.realpath(sd["root_path"]))
        if os.path.isdir("/tmp"):
            allowed_roots.append(os.path.realpath("/tmp"))

        chosen = ""
        for cand in candidates:
            real_c = os.path.realpath(cand)
            if os.path.isfile(real_c):
                chosen = real_c
                break
        if not chosen:
            raise FileNotFoundError("文件不存在或已被移动")

        if not any(chosen == r or chosen.startswith(r + os.sep) for r in allowed_roots):
            raise PermissionError("禁止访问该路径")
        if os.path.dirname(chosen) in (os.path.realpath(BASE_DIR), os.path.realpath(DATA_DIR)) and os.path.basename(chosen) in self._AI_ARTIFACT_SECRET_FILES:
            raise PermissionError("禁止预览敏感配置文件")
        return chosen

    @staticmethod
    def _classify_artifact_kind(full_path: str) -> str:
        ext = os.path.splitext(full_path)[1].lower()
        if ext == ".svg":
            return "svg"
        if ext in (".html", ".htm"):
            return "html"
        if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico", ".avif"):
            return "image"
        if ext in (".md", ".markdown"):
            return "markdown"
        if ext == ".pdf":
            return "pdf"
        if ext in (".mp4", ".webm", ".mov", ".mkv", ".m4v"):
            return "video"
        if ext in (".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"):
            return "audio"
        if ext in (
            ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".scss", ".less",
            ".json", ".jsonl", ".yaml", ".yml", ".toml", ".xml", ".sh", ".bash", ".zsh",
            ".txt", ".log", ".csv", ".tsv", ".ini", ".conf", ".cfg", ".sql", ".go", ".rs",
            ".c", ".cpp", ".h", ".hpp", ".java", ".kt", ".vue", ".svelte", ".dockerfile",
        ):
            return "code"
        try:
            if os.path.getsize(full_path) <= 131072:
                with open(full_path, "rb") as f:
                    sample = f.read(4096)
                if b"\x00" not in sample:
                    sample.decode("utf-8")
                    return "code"
        except Exception:
            pass
        return "other"

    def _serve_ai_artifact(self, raw_path: str, mode: str = "meta"):
        if not self._is_authenticated():
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = self._resolve_ai_artifact(raw_path)
        except FileNotFoundError as e:
            if mode == "meta":
                self._send_json({"ok": False, "exists": False, "error": str(e)}, 404)
            else:
                self.send_error(404, str(e))
            return
        except (ValueError, PermissionError) as e:
            if mode == "meta":
                self._send_json({"ok": False, "error": str(e)}, 403)
            else:
                self.send_error(403, str(e))
            return

        ext = os.path.splitext(full)[1].lower()
        name = os.path.basename(full)
        st = os.stat(full)
        kind = self._classify_artifact_kind(full)

        nas_rel = ""
        nas_dir = ""
        real_nas = os.path.realpath(NAS_ROOT)
        sd = detect_external_sd()
        sd_root = os.path.realpath(sd["root_path"]) if (sd and sd.get("root_path")) else ""
        if full.startswith(real_nas + os.sep) or (sd_root and full.startswith(sd_root + os.sep)):
            nas_rel = to_rel_path(full)
            nas_dir = posixpath.dirname(nas_rel) or "/"

        if mode == "meta":
            display_path = nas_rel or full
            real_base = os.path.realpath(BASE_DIR)
            if not nas_rel and full.startswith(real_base + os.sep):
                display_path = "~/novanas/" + os.path.relpath(full, real_base).replace(os.sep, "/")
            enc = quote(raw_path, safe="")
            content = ""
            truncated = False
            if kind in ("svg", "html", "markdown", "code"):
                try:
                    max_bytes = 262144
                    with open(full, "rb") as f:
                        raw_b = f.read(max_bytes + 1)
                    if len(raw_b) > max_bytes:
                        raw_b = raw_b[:max_bytes]
                        truncated = True
                    content = raw_b.decode("utf-8", errors="replace")
                except Exception:
                    content = ""
            self._send_json({
                "ok": True,
                "exists": True,
                "name": name,
                "ext": ext,
                "kind": kind,
                "size": st.st_size,
                "mtime": int(st.st_mtime),
                "display_path": display_path,
                "nas_rel": nas_rel,
                "nas_dir": nas_dir,
                "can_edit": bool(nas_rel and kind in ("svg", "html", "markdown", "code")),
                "raw_url": f"/api/ai/artifact?path={enc}&mode=raw&t={int(st.st_mtime)}",
                "download_url": f"/api/ai/artifact?path={enc}&mode=download",
                "content": content,
                "truncated": truncated,
            })
            return

        file_size = st.st_size
        ctype, _ = mimetypes.guess_type(full)
        if ext == ".svg":
            ctype = "image/svg+xml; charset=utf-8"
        elif ext in (".html", ".htm"):
            ctype = "text/html; charset=utf-8"
        elif ext == ".pdf":
            ctype = "application/pdf"
        elif kind in ("markdown", "code"):
            ctype = "text/plain; charset=utf-8"
        elif not ctype:
            ctype = "application/octet-stream"

        range_hdr = self.headers.get("Range")
        start = 0
        end = file_size - 1
        status = 200
        if range_hdr and range_hdr.startswith("bytes="):
            try:
                spec = range_hdr.split("=", 1)[1].split(",")[0].strip()
                s_str, e_str = spec.split("-", 1)
                if s_str:
                    start = int(s_str)
                    end = int(e_str) if e_str else file_size - 1
                else:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                    end = file_size - 1
                if start >= file_size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                status = 206
            except Exception:
                start, end, status = 0, file_size - 1, 200

        length = max(0, end - start + 1) if file_size > 0 else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        fname = quote(name)
        if mode == "download":
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{fname}")
        else:
            self.send_header("Content-Disposition", f"inline; filename*=UTF-8''{fname}")
        self.end_headers()
        if self.command == "HEAD" or length == 0:
            return
        try:
            with open(full, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(262144, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            if remaining > 0:
                self.close_connection = True
        except (BrokenPipeError, ConnectionResetError, OSError):
            self.close_connection = True

    def _serve_remux_video(self, rel_path: str, token: str, mode: str = "remux", start_sec: str = "0"):
        if not self._is_authenticated() and not verify_media_token(rel_path, token):
            self._send_json({"error": "Unauthorized"}, 401)
            return
        try:
            full = safe_nas_path(rel_path)
        except ValueError:
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return

        real_full = os.path.realpath(full)
        alpine_dir = os.path.expanduser("~/alpine")
        native_ffmpeg = shutil.which("ffmpeg")
        try:
            ss_val = max(0.0, float(start_sec or 0.0))
        except (TypeError, ValueError):
            ss_val = 0.0
        ss_args = ["-ss", f"{ss_val:.2f}"] if ss_val > 1.0 else []
        if mode == "transcode":
            ff_args = [
                "-hide_banner", "-loglevel", "error",
                "-filter_threads", "1", "-threads:v", "2", *ss_args,
                "-i", real_full,
                "-map", "0:v:0", "-map", "0:a:0?",
                "-vf", "scale='min(1280,iw)':-2",
                "-c:v", "libx264", "-threads:v", "2", "-preset", "ultrafast", "-crf", "24", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-ac", "2",
                "-movflags", "frag_keyframe+empty_moov+default_base_moof",
                "-f", "mp4", "pipe:1",
            ]
        else:
            ff_args = [
                "-hide_banner", "-loglevel", "error",
                *ss_args,
                "-i", real_full,
                "-map", "0:v:0", "-map", "0:a:0?",
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "192k", "-ac", "2",
                "-movflags", "frag_keyframe+empty_moov+default_base_moof",
                "-f", "mp4", "pipe:1",
            ]

        if native_ffmpeg:
            cmd = [native_ffmpeg] + ff_args
        elif os.path.isdir(alpine_dir):
            cmd = [
                "proot", "--link2symlink", "-0",
                "-r", alpine_dir,
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", "/sdcard:/sdcard",
                "-b", "/storage:/storage",
                "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root",
                "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "/usr/bin/ffmpeg",
            ] + ff_args
        else:
            self.send_error(500, "ffmpeg not available")
            return

        media_jobs = _domain.media_jobs()
        slots = 2 if mode == "transcode" else 1
        try:
            with media_jobs.reserve(slots, minimum=slots, timeout=15):
                self._stream_ffmpeg(cmd)
        except TimeoutError:
            self._send_json(
                {"error": "媒体任务繁忙，请稍后重试"},
                503,
                extra_headers=[("Retry-After", "3")],
            )

    def _stream_ffmpeg(self, cmd):
        env = os.environ.copy()
        env.pop("LD_PRELOAD", None)
        proc = None
        try:
            proc = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=65536)
            first = proc.stdout.read(32768)
            if not first:
                self.send_error(502, "ffmpeg produced no output")
                return
            self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            self.wfile.write(first)
            while True:
                chunk = proc.stdout.read(32768)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            pass
        finally:
            if proc is not None:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.5)
                except Exception:
                    try:
                        proc.kill()
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass

    def _proxy_pc_rdp_ws(self, query_string: str):
        life_tools = _domain.life_tools()
        cfg = life_tools.load_pc_config(DATA_DIR)
        host = (cfg.get("host") or "").strip()
        port = int(cfg.get("rdp_bridge_port") or 9877)
        if not host:
            self._send_json({"error": "PC Agent host not configured"}, 400)
            return
        if (self.headers.get("Upgrade") or "").lower() != "websocket":
            self._send_json({"error": "WebSocket upgrade required"}, 426)
            return

        up = None
        try:
            try:
                up = socket.create_connection((host, port), timeout=5)
            except OSError:
                new_host = life_tools._discover_pc_ip(DATA_DIR, cfg, failed_host=host)
                if not new_host:
                    raise
                host = new_host
                up = socket.create_connection((host, port), timeout=5)
            up.settimeout(None)
            try:
                up.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                up.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
            except Exception:
                pass

            target = f"/?{query_string}" if query_string else "/"
            req_lines = [
                f"GET {target} HTTP/1.1",
                f"Host: {host}:{port}",
                "Upgrade: websocket",
                "Connection: Upgrade",
            ]
            for h in ("Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Protocol", "Origin"):
                v = self.headers.get(h)
                if v:
                    req_lines.append(f"{h}: {v}")
            raw_req = ("\r\n".join(req_lines) + "\r\n\r\n").encode("utf-8")
            up.sendall(raw_req)

            self.close_connection = True
            client_sock = self.connection
            socks = [client_sock, up]
            idle_polls = 0
            while True:
                rlist, _, xlist = select.select(socks, [], socks, 60.0)
                if xlist:
                    break
                if not rlist:
                    idle_polls += 1
                    if idle_polls >= 15:  # 15 min idle ceiling
                        break
                    continue
                idle_polls = 0
                for s in rlist:
                    data = s.recv(65536)
                    if not data:
                        return
                    dst = up if s is client_sock else client_sock
                    dst.sendall(data)
        except Exception:
            pass
        finally:
            if up is not None:
                try:
                    up.close()
                except Exception:
                    pass

    def _dispatch(self, method: str):
        parsed = urlparse(self.path)
        ctx = RequestContext(
            handler=self,
            method=method,
            path=parsed.path,
            qs=parse_qs(parsed.query),
            raw_query=parsed.query,
            parsed=parsed,
        )

        def _fallback(c: RequestContext):
            if c.method in ("GET", "HEAD"):
                if c.path.startswith("/api/"):
                    if not c.handler._is_authenticated():
                        c.send_json({"error": "Unauthorized"}, 401)
                        return
                    c.send_json({"error": "Not found"}, 404)
                    return
                c.handler._serve_static(c.path)
                return
            if not c.handler._is_authenticated():
                c.send_json({"error": "Unauthorized"}, 401)
                return
            c.send_json({"error": "Not found"}, 404)

        self.router.dispatch(ctx, fallback=_fallback)

    def do_HEAD(self):
        self._dispatch("HEAD")

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_OPTIONS(self):
        self._dispatch("OPTIONS")
