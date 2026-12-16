#!/usr/bin/env python3
"""NovaNAS JD Cloud Edge Accelerator (6-Lane Striped Range Fetcher + SSD LRU Cache).

Runs on JD Cloud loopback (127.0.0.1:18890) behind Nginx:
  - /api/games/ejs/* : Direct SSD cache for EmulatorJS cores & JS/WASM assets (0 tunnel traffic on hit).
  - /api/games/rom/* : Authenticated 6-lane parallel Range striped fetcher + 4 GB SSD LRU cache.

Zero external dependencies (Python 3 stdlib only).
"""

import hashlib
import http.client
import json
import mimetypes
import os
import re
import shutil
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 18890
UPSTREAM_PORTS = [18888, 18881, 18882, 18883, 18884, 18885]
CACHE_ROOT = "/var/cache/novanas_edge"
EJS_CACHE_DIR = os.path.join(CACHE_ROOT, "ejs")
ROM_CACHE_DIR = os.path.join(CACHE_ROOT, "roms")
MAX_ROM_CACHE_BYTES = 4 * 1024 * 1024 * 1024  # 4 GB LRU on JD Cloud SSD
CHUNK_SIZE = 262144  # 256 KB per stripe chunk
MAX_PREFETCH_WINDOW = 12  # Limit in-flight RAM per download (~3 MB)
AUTH_CACHE_TTL = 45.0

os.makedirs(EJS_CACHE_DIR, exist_ok=True)
os.makedirs(ROM_CACHE_DIR, exist_ok=True)

_auth_cache_lock = threading.Lock()
_auth_cache: dict[str, float] = {}  # cookie_hash -> expire_ts
_rr_lock = threading.Lock()
_rr_idx = 0
_trim_lock = threading.Lock()


def _next_port() -> int:
    global _rr_idx
    with _rr_lock:
        p = UPSTREAM_PORTS[_rr_idx % len(UPSTREAM_PORTS)]
        _rr_idx += 1
        return p


def _extract_session_key(cookie_hdr: str) -> str:
    if not cookie_hdr:
        return ""
    m = re.search(r"(?:^|;\s*)novanas_session=([^;\s]+)", cookie_hdr)
    if not m:
        return ""
    return hashlib.sha256(m.group(1).encode("utf-8", "ignore")).hexdigest()


def _verify_auth(cookie_hdr: str, auth_hdr: str = "", real_ip: str = "0.0.0.0") -> bool:
    """Verify NovaNAS session via upstream /api/auth/verify (fallback /api/auth/status)."""
    key = _extract_session_key(cookie_hdr)
    now = time.monotonic()
    if key:
        with _auth_cache_lock:
            exp = _auth_cache.get(key, 0.0)
            if exp > now:
                return True
    if not cookie_hdr and not auth_hdr:
        return False

    hdrs = {"Connection": "close", "X-Real-IP": real_ip or "0.0.0.0"}
    if cookie_hdr:
        hdrs["Cookie"] = cookie_hdr
    if auth_hdr:
        hdrs["Authorization"] = auth_hdr

    for attempt in range(len(UPSTREAM_PORTS)):
        port = UPSTREAM_PORTS[(attempt + _next_port()) % len(UPSTREAM_PORTS)]
        conn = None
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=6)
            conn.request("GET", "/api/auth/verify", headers=hdrs)
            resp = conn.getresponse()
            body = resp.read()
            if resp.status in (200, 204):
                if key:
                    with _auth_cache_lock:
                        _auth_cache[key] = now + AUTH_CACHE_TTL
                        if len(_auth_cache) > 256:
                            for k in [k for k, v in _auth_cache.items() if v <= now]:
                                _auth_cache.pop(k, None)
                return True
            if resp.status == 401:
                return False
            if resp.status == 404:
                # Backward-compatible fallback before phone NAS adds /api/auth/verify
                conn.close()
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=6)
                conn.request("GET", "/api/auth/status", headers=hdrs)
                resp2 = conn.getresponse()
                data = json.loads(resp2.read().decode("utf-8", "ignore") or "{}")
                ok = bool(data.get("authenticated"))
                if ok and key:
                    with _auth_cache_lock:
                        _auth_cache[key] = now + AUTH_CACHE_TTL
                return ok
        except Exception:
            continue
        finally:
            if conn:
                try:
                    conn.close()
                except Exception:
                    pass
    return False


def _guess_ctype(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    custom = {
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".wasm": "application/wasm",
        ".data": "application/octet-stream",
        ".svg": "image/svg+xml",
        ".zip": "application/zip",
    }
    if ext in custom:
        return custom[ext]
    ctype, _ = mimetypes.guess_type(path)
    return ctype or "application/octet-stream"


def _make_etag(st: os.stat_result) -> str:
    return f'W/"{st.st_size:x}-{st.st_mtime_ns:x}"'


def _safe_join(root: str, rel: str) -> str | None:
    rel = rel.lstrip("/")
    if not rel or "\x00" in rel:
        return None
    full = os.path.realpath(os.path.join(root, rel))
    root_real = os.path.realpath(root)
    if full != root_real and not full.startswith(root_real + os.sep):
        return None
    return full


def _trim_rom_cache_async():
    if not _trim_lock.acquire(blocking=False):
        return

    def _run():
        try:
            entries = []
            total = 0
            for name in os.listdir(ROM_CACHE_DIR):
                if not name.endswith(".bin"):
                    continue
                fp = os.path.join(ROM_CACHE_DIR, name)
                try:
                    st = os.stat(fp)
                    entries.append((st.st_mtime, st.st_size, fp))
                    total += st.st_size
                except OSError:
                    continue
            if total <= MAX_ROM_CACHE_BYTES:
                return
            entries.sort(key=lambda x: x[0])  # oldest first
            target = int(MAX_ROM_CACHE_BYTES * 0.85)
            for _, sz, fp in entries:
                if total <= target:
                    break
                try:
                    os.unlink(fp)
                    meta = fp[:-4] + ".meta.json"
                    if os.path.exists(meta):
                        os.unlink(meta)
                    total -= sz
                except OSError:
                    pass
        finally:
            _trim_lock.release()

    threading.Thread(target=_run, daemon=True).start()


def _upstream_request(method: str, target_path: str, headers: dict, timeout: float = 20.0, preferred_port: int | None = None):
    ports = list(UPSTREAM_PORTS)
    if preferred_port in ports:
        ports.remove(preferred_port)
        ports.insert(0, preferred_port)
    else:
        start = _next_port()
        if start in ports:
            idx = ports.index(start)
            ports = ports[idx:] + ports[:idx]

    last_err = None
    for port in ports:
        conn = None
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
            req_hdrs = dict(headers)
            req_hdrs["Connection"] = "close"
            conn.request(method, target_path, headers=req_hdrs)
            resp = conn.getresponse()
            return conn, resp, port
        except Exception as e:
            last_err = e
            if conn:
                try:
                    conn.close()
                except Exception:
                    pass
    raise RuntimeError(f"All upstream lanes failed: {last_err}")


class EdgeCacheHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        # Quiet unless debugging; Nginx already logs every access.
        pass

    def _send_json(self, obj: dict, status: int = 200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def _serve_local_file(
        self,
        fp: str,
        ctype: str,
        cache_control: str,
        edge_tag: str,
        etag_override: str = "",
        send_body: bool = True,
    ):
        st = os.stat(fp)
        file_size = st.st_size
        etag = etag_override or _make_etag(st)

        inm = (self.headers.get("If-None-Match") or "").strip()
        if inm and (inm == etag or inm == "*"):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Edge-Cache", edge_tag)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        range_hdr = self.headers.get("Range") or ""
        start, end, status = 0, max(0, file_size - 1), 200
        if range_hdr.startswith("bytes=") and file_size > 0:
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

        length = (end - start + 1) if file_size > 0 else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Edge-Cache", edge_tag)
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.end_headers()

        if not send_body or length == 0:
            return
        try:
            with open(fp, "rb") as f:
                if start:
                    f.seek(start)
                rem = length
                while rem > 0:
                    buf = f.read(min(131072, rem))
                    if not buf:
                        break
                    self.wfile.write(buf)
                    rem -= len(buf)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _require_auth(self) -> bool:
        real_ip = self.headers.get("X-Real-IP") or "0.0.0.0"
        if _verify_auth(self.headers.get("Cookie", ""), self.headers.get("Authorization", ""), real_ip=real_ip):
            return True
        self._send_json({"error": "Unauthorized"}, 401)
        return False

    def _base_upstream_headers(self) -> dict:
        hdrs = {
            "Accept-Encoding": "identity",
            "X-Real-IP": self.headers.get("X-Real-IP") or "0.0.0.0",
        }
        if self.headers.get("Cookie"):
            hdrs["Cookie"] = self.headers["Cookie"]
        if self.headers.get("Authorization"):
            hdrs["Authorization"] = self.headers["Authorization"]
        return hdrs

    def _handle_ejs(self, send_body: bool):
        if not self._require_auth():
            return
        parsed = urllib.parse.urlsplit(self.path)
        rel = urllib.parse.unquote(parsed.path[len("/api/games/ejs/"):])
        local_fp = _safe_join(EJS_CACHE_DIR, rel)
        if not local_fp:
            self._send_json({"error": "Invalid asset path"}, 400)
            return

        if os.path.isfile(local_fp):
            self._serve_local_file(
                local_fp,
                _guess_ctype(local_fp),
                "public, max-age=2592000",
                "HIT-EJS",
                send_body=send_body,
            )
            return

        # Cache miss: fetch uncompressed from phone NAS and cache atomically on SSD
        hdrs = self._base_upstream_headers()
        try:
            conn, resp, _ = _upstream_request("GET", self.path, hdrs, timeout=45.0)
        except Exception as e:
            self._send_json({"error": str(e)}, 502)
            return
        try:
            data = resp.read()
            ctype = resp.getheader("Content-Type") or _guess_ctype(local_fp)
            if resp.status == 200 and data:
                os.makedirs(os.path.dirname(local_fp), exist_ok=True)
                tmp = f"{local_fp}.tmp.{threading.get_ident()}"
                with open(tmp, "wb") as f:
                    f.write(data)
                os.replace(tmp, local_fp)
                self._serve_local_file(
                    local_fp,
                    ctype,
                    "public, max-age=2592000",
                    "MISS-EJS-CACHED",
                    send_body=send_body,
                )
            else:
                self.send_response(resp.status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if send_body and data:
                    self.wfile.write(data)
        finally:
            conn.close()

    def _handle_rom(self, send_body: bool):
        if not self._require_auth():
            return
        parsed = urllib.parse.urlsplit(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        game_id = (qs.get("id") or [""])[0]
        rev = (qs.get("rev") or [""])[0]
        cache_key = hashlib.sha256(f"{parsed.path}|{game_id}|{rev}".encode("utf-8")).hexdigest()
        bin_fp = os.path.join(ROM_CACHE_DIR, f"{cache_key}.bin")
        meta_fp = os.path.join(ROM_CACHE_DIR, f"{cache_key}.meta.json")

        if os.path.isfile(bin_fp):
            try:
                os.utime(bin_fp, None)  # Refresh LRU timestamp
            except OSError:
                pass
            ctype = _guess_ctype(parsed.path)
            etag = ""
            try:
                with open(meta_fp, "r", encoding="utf-8") as mf:
                    meta = json.load(mf)
                    ctype = meta.get("content_type") or ctype
                    etag = meta.get("etag") or ""
            except Exception:
                pass
            self._serve_local_file(
                bin_fp,
                ctype,
                "private, max-age=604800",
                "HIT-ROM-SSD",
                etag_override=etag,
                send_body=send_body,
            )
            return

        # Cache miss: HEAD first to inspect total size, Content-Type, Accept-Ranges
        base_hdrs = self._base_upstream_headers()

        try:
            h_conn, h_resp, _ = _upstream_request("HEAD", self.path, base_hdrs, timeout=15.0)
        except Exception as e:
            self._send_json({"error": str(e)}, 502)
            return
        try:
            h_resp.read()
            status = h_resp.status
            ctype = h_resp.getheader("Content-Type") or _guess_ctype(parsed.path)
            clen_str = h_resp.getheader("Content-Length") or ""
            etag = h_resp.getheader("ETag") or ""
            accept_ranges = (h_resp.getheader("Accept-Ranges") or "").lower()
        finally:
            h_conn.close()

        if status != 200:
            self._send_json({"error": f"Upstream returned {status}"}, status)
            return

        total_size = int(clen_str) if clen_str.isdigit() else 0
        if not send_body:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(total_size))
            self.send_header("Accept-Ranges", "bytes")
            if etag:
                self.send_header("ETag", etag)
            self.send_header("Cache-Control", "private, max-age=604800")
            self.send_header("X-Edge-Cache", "HEAD-ROM")
            self.end_headers()
            return

        client_range = self.headers.get("Range")
        # Direct single-lane pass-through for small files (<= 256 KB), explicit Range on uncached, or non-rangeable
        if client_range or total_size <= CHUNK_SIZE or "bytes" not in accept_ranges:
            req_hdrs = dict(base_hdrs)
            if client_range:
                req_hdrs["Range"] = client_range
            try:
                conn, resp, _ = _upstream_request("GET", self.path, req_hdrs, timeout=60.0)
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
                return
            try:
                data = resp.read()
                self.send_response(resp.status)
                for hname in ("Content-Type", "Content-Range", "Accept-Ranges", "ETag"):
                    hv = resp.getheader(hname)
                    if hv:
                        self.send_header(hname, hv)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "private, max-age=604800")
                self.send_header("X-Edge-Cache", "MISS-ROM-DIRECT")
                self.end_headers()
                self.wfile.write(data)
                if resp.status == 200 and not client_range and total_size > 0 and len(data) == total_size:
                    tmp = f"{bin_fp}.part.{threading.get_ident()}"
                    with open(tmp, "wb") as f:
                        f.write(data)
                    os.replace(tmp, bin_fp)
                    with open(meta_fp, "w", encoding="utf-8") as mf:
                        json.dump({"content_type": ctype, "etag": etag, "size": total_size}, mf)
                    _trim_rom_cache_async()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                conn.close()
            return

        # 6-Lane Parallel Striped Range Download + Real-Time Stream-Through + Atomic SSD Cache!
        num_chunks = (total_size + CHUNK_SIZE - 1) // CHUNK_SIZE
        num_workers = min(len(UPSTREAM_PORTS), num_chunks)

        cond = threading.Condition()
        chunks: dict[int, bytes] = {}
        next_assign = [0]
        next_write = [0]
        aborted = [False]
        worker_err: list[Exception] = []

        def fetch_chunk(idx: int, preferred_port: int) -> bytes:
            start = idx * CHUNK_SIZE
            end = min(total_size - 1, start + CHUNK_SIZE - 1)
            expected = end - start + 1
            req_hdrs = dict(base_hdrs)
            req_hdrs["Range"] = f"bytes={start}-{end}"
            last_exc = None
            for attempt in range(3):
                if aborted[0]:
                    return b""
                port = preferred_port if attempt == 0 else None
                conn = None
                try:
                    conn, resp, _ = _upstream_request("GET", self.path, req_hdrs, timeout=40.0, preferred_port=port)
                    if resp.status not in (200, 206):
                        raise RuntimeError(f"Chunk {idx} status {resp.status}")
                    buf = resp.read()
                    if len(buf) != expected:
                        raise RuntimeError(f"Chunk {idx} short read {len(buf)}/{expected}")
                    return buf
                except Exception as e:
                    last_exc = e
                    time.sleep(0.2 * (attempt + 1))
                finally:
                    if conn:
                        try:
                            conn.close()
                        except Exception:
                            pass
            raise RuntimeError(f"Chunk {idx} failed after retries: {last_exc}")

        def worker(lane_idx: int):
            my_port = UPSTREAM_PORTS[lane_idx % len(UPSTREAM_PORTS)]
            while True:
                with cond:
                    while not aborted[0] and (next_assign[0] - next_write[0]) >= MAX_PREFETCH_WINDOW:
                        cond.wait(timeout=0.5)
                    if aborted[0] or next_assign[0] >= num_chunks:
                        return
                    idx = next_assign[0]
                    next_assign[0] += 1
                try:
                    data = fetch_chunk(idx, my_port)
                except Exception as e:
                    with cond:
                        worker_err.append(e)
                        aborted[0] = True
                        cond.notify_all()
                    return
                with cond:
                    if aborted[0]:
                        return
                    chunks[idx] = data
                    cond.notify_all()

        threads = [threading.Thread(target=worker, args=(i,), daemon=True) for i in range(num_workers)]
        for t in threads:
            t.start()

        # Wait for chunk 0 before sending 200 headers so upstream failures return clean 502
        with cond:
            while 0 not in chunks and not aborted[0]:
                cond.wait(timeout=1.0)
            if aborted[0] or 0 not in chunks:
                err_msg = str(worker_err[0]) if worker_err else "Striped fetch failed"
                self._send_json({"error": err_msg}, 502)
                return

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(total_size))
        self.send_header("Accept-Ranges", "bytes")
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Cache-Control", "private, max-age=604800")
        self.send_header("X-Edge-Cache", f"MISS-STRIPED-{num_workers}X")
        self.end_headers()

        tmp_fp = f"{bin_fp}.part.{threading.get_ident()}"
        completed = False
        try:
            with open(tmp_fp, "wb") as out_f:
                while next_write[0] < num_chunks:
                    with cond:
                        while next_write[0] not in chunks and not aborted[0]:
                            cond.wait(timeout=1.0)
                        if aborted[0] and next_write[0] not in chunks:
                            raise RuntimeError("Worker aborted mid-stream")
                        buf = chunks.pop(next_write[0])
                        next_write[0] += 1
                        cond.notify_all()
                    out_f.write(buf)
                    self.wfile.write(buf)
            completed = True
        except (BrokenPipeError, ConnectionResetError, Exception):
            with cond:
                aborted[0] = True
                cond.notify_all()
        finally:
            for t in threads:
                t.join(timeout=2.0)
            if completed and os.path.exists(tmp_fp) and os.path.getsize(tmp_fp) == total_size:
                os.replace(tmp_fp, bin_fp)
                with open(meta_fp, "w", encoding="utf-8") as mf:
                    json.dump({"content_type": ctype, "etag": etag, "size": total_size}, mf)
                _trim_rom_cache_async()
            else:
                try:
                    if os.path.exists(tmp_fp):
                        os.unlink(tmp_fp)
                except OSError:
                    pass

    def do_HEAD(self):
        if self.path.startswith("/api/games/ejs/"):
            self._handle_ejs(send_body=False)
        elif self.path.startswith("/api/games/rom/"):
            self._handle_rom(send_body=False)
        else:
            self._send_json({"error": "Not found"}, 404)

    def do_GET(self):
        if self.path == "/_edge/health":
            ejs_cnt = sum(len(fs) for _, _, fs in os.walk(EJS_CACHE_DIR))
            rom_files = [f for f in os.listdir(ROM_CACHE_DIR) if f.endswith(".bin")]
            rom_bytes = sum(os.path.getsize(os.path.join(ROM_CACHE_DIR, f)) for f in rom_files)
            self._send_json({
                "ok": True,
                "lanes": len(UPSTREAM_PORTS),
                "ejs_cached_files": ejs_cnt,
                "rom_cached_files": len(rom_files),
                "rom_cached_mb": round(rom_bytes / 1048576, 2),
            })
            return
        if self.path.startswith("/api/games/ejs/"):
            self._handle_ejs(send_body=True)
        elif self.path.startswith("/api/games/rom/"):
            self._handle_rom(send_body=True)
        else:
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self):
        if self.path == "/api/games/ejs/clear":
            if not self._require_auth():
                return
            # Forward to phone NAS and clear local EJS edge cache too
            hdrs = self._base_upstream_headers()
            try:
                conn, resp, _ = _upstream_request("POST", self.path, hdrs, timeout=15.0)
                body = resp.read()
                status = resp.status
                conn.close()
            except Exception as e:
                self._send_json({"error": str(e)}, 502)
                return
            try:
                for name in os.listdir(EJS_CACHE_DIR):
                    p = os.path.join(EJS_CACHE_DIR, name)
                    if os.path.isdir(p):
                        shutil.rmtree(p, ignore_errors=True)
                    else:
                        os.unlink(p)
            except Exception:
                pass
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._send_json({"error": "Method not allowed"}, 405)


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    srv = ReusableThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), EdgeCacheHandler)
    print(f"novanas_edge_cache listening on {LISTEN_HOST}:{LISTEN_PORT} ({len(UPSTREAM_PORTS)} lanes)", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
