"""System status, ops, UI preferences, wallpapers, and ephemeral clipboard notes routes."""

import html as _html
import json
import mimetypes
import os
import queue
import re
import secrets
import socket
import struct
import threading
import time
from urllib.parse import quote, unquote

from ..core.config import (
    CLIPBOARD_DIR,
    CLIPBOARD_MAX_BYTES,
    CLIPBOARD_TTL,
    CONFIG,
    DATA_DIR,
    IMAGE_EXTS,
    NAS_ROOT,
    STATIC_DIR,
    save_config,
)
from ..core.event_bus import event_bus
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import _format_size_short, load_json_file, safe_nas_path, save_json_file, staged_upload
from ..core.telemetry import (
    clear_thumb_cache,
    control_service,
    get_lan_ip,
    get_services_status,
    get_storage_breakdown,
    get_thumb_stats,
    read_battery,
    read_cpu_percent,
    read_disk,
    read_memory,
    read_net_speed,
    read_service_log,
    read_uptime,
)
from ..services import clipboard_service as cb
from ..services import comics_service, domain

router = Router()

_MAX_SYSTEM_SSE_CLIENTS = 32


@router.get("/api/system")
def system_status(ctx: RequestContext):
    ctx.send_json(event_bus.get_system_snapshot(max_age=0.5))


@router.get("/api/system/stream")
def system_stream(ctx: RequestContext):
    h = ctx.handler
    if event_bus.subscriber_count("system") >= _MAX_SYSTEM_SSE_CLIENTS:
        ctx.send_json({"error": "系统实时流连接数已满"}, 503)
        return

    h.close_connection = True
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()
    h.close_connection = True

    with event_bus.subscribe("system", maxsize=1) as sub:
        try:
            initial = event_bus.get_system_snapshot(max_age=1.5)
            ctx.write_sse_event("system", initial)
            while True:
                try:
                    ev_name, payload = sub.get(timeout=20.0)
                    ctx.write_sse_event(ev_name, payload)
                except queue.Empty:
                    ctx.write_sse_comment("heartbeat")
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass


def _render_api_docs_html(routes: list) -> str:
    rows = []
    for r in routes:
        m = _html.escape(str(r.get("method", "GET")))
        p = _html.escape(str(r.get("pattern", "")))
        mt = _html.escape(str(r.get("match_type", "exact")))
        auth = _html.escape(str(r.get("auth", "session")))
        name = _html.escape(str(r.get("name", "")))
        wg = "WAN-Guard" if r.get("wan_guard") else ""
        m_cls = m.lower()
        rows.append(
            f'<tr data-m="{m}" data-q="{_html.escape((m + " " + p + " " + name + " " + auth).lower())}">'
            f'<td><span class="m-badge m-{m_cls}">{m}</span></td>'
            f'<td class="pat"><code>{p}</code>'
            f'{f" <span class=\"tag\">{mt}</span>" if mt != "exact" else ""}</td>'
            f'<td><span class="auth-badge auth-{auth}">{auth}</span>'
            f'{f" <span class=\"tag warn\">{wg}</span>" if wg else ""}</td>'
            f'<td class="fn"><code>{name}</code></td>'
            f"</tr>"
        )
    body_rows = "\n".join(rows)
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NovaNAS API Explorer</title>
<style>
:root {{
  --bg: #0b0c10;
  --panel: rgba(22, 24, 30, 0.78);
  --border: rgba(212, 180, 131, 0.18);
  --accent: #d4b483;
  --text: #f3f1ec;
  --muted: rgba(243, 241, 236, 0.62);
}}
* {{ box-sizing: border-box; }}
body {{
  margin: 0; padding: 24px 18px 48px;
  background: radial-gradient(circle at top right, rgba(212,180,131,0.12), transparent 42%), var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}}
.wrap {{ max-width: 1080px; margin: 0 auto; }}
.head {{
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 12px; margin-bottom: 18px;
}}
h1 {{ margin: 0; font-size: 22px; font-weight: 600; color: var(--accent); letter-spacing: 0.4px; }}
.meta {{ font-size: 13px; color: var(--muted); }}
.controls {{
  display: flex; flex-wrap: wrap; gap: 10px; align-items: center;
  padding: 12px 14px; border-radius: 14px;
  background: var(--panel); border: 1px solid var(--border);
  backdrop-filter: blur(18px); margin-bottom: 16px;
}}
#q {{
  flex: 1 1 240px; padding: 9px 12px; border-radius: 10px;
  border: 1px solid rgba(255,255,255,0.12); background: rgba(0,0,0,0.35);
  color: var(--text); font-size: 14px; outline: none;
}}
#q:focus {{ border-color: var(--accent); }}
.pill {{
  padding: 6px 12px; border-radius: 999px; border: 1px solid var(--border);
  background: transparent; color: var(--muted); cursor: pointer; font-size: 12px;
}}
.pill.active {{ background: rgba(212,180,131,0.18); color: var(--accent); border-color: var(--accent); }}
.card {{
  border-radius: 16px; overflow: hidden;
  background: var(--panel); border: 1px solid var(--border);
  backdrop-filter: blur(18px);
}}
table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
th, td {{ padding: 10px 14px; text-align: left; border-bottom: 1px solid rgba(255,255,255,0.06); }}
th {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--muted); background: rgba(0,0,0,0.25); }}
tr:hover td {{ background: rgba(212,180,131,0.05); }}
.m-badge {{
  display: inline-block; min-width: 54px; text-align: center;
  padding: 2px 8px; border-radius: 6px; font-weight: 600; font-size: 11px;
}}
.m-get {{ background: rgba(74,222,128,0.16); color: #6ee7b7; }}
.m-post {{ background: rgba(212,180,131,0.2); color: #e5c89b; }}
.m-put {{ background: rgba(96,165,250,0.2); color: #93c5fd; }}
.m-delete {{ background: rgba(248,113,113,0.2); color: #fca5a5; }}
.m-options {{ background: rgba(148,163,184,0.2); color: #cbd5e1; }}
.auth-badge {{
  padding: 2px 8px; border-radius: 999px; font-size: 11px;
  border: 1px solid rgba(255,255,255,0.12); color: var(--muted);
}}
.auth-public {{ color: #6ee7b7; border-color: rgba(110,231,183,0.3); }}
.auth-custom {{ color: var(--accent); border-color: rgba(212,180,131,0.35); }}
.tag {{
  margin-left: 6px; padding: 1px 6px; border-radius: 5px; font-size: 10px;
  background: rgba(255,255,255,0.08); color: var(--muted);
}}
.tag.warn {{ background: rgba(245,158,11,0.18); color: #fcd34d; }}
.pat code {{ color: var(--text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }}
.fn code {{ color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }}
@media (max-width: 680px) {{
  .fn {{ display: none; }}
  th:last-child {{ display: none; }}
}}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <h1>NovaNAS API Explorer</h1>
    <div class="meta">共 <strong id="cnt">{len(routes)}</strong> 条路由 · <a href="/api/docs" style="color:var(--accent);text-decoration:none;">JSON</a></div>
  </div>
  <div class="controls">
    <input id="q" type="search" placeholder="搜索路径、方法或处理函数…">
    <button class="pill active" data-m="ALL">全部</button>
    <button class="pill" data-m="GET">GET</button>
    <button class="pill" data-m="POST">POST</button>
    <button class="pill" data-m="PUT">PUT</button>
    <button class="pill" data-m="DELETE">DELETE</button>
  </div>
  <div class="card">
    <table>
      <thead><tr><th>Method</th><th>Route Pattern</th><th>Auth</th><th>Handler</th></tr></thead>
      <tbody id="tb">{body_rows}</tbody>
    </table>
  </div>
</div>
<script>
const qEl = document.getElementById("q");
const cntEl = document.getElementById("cnt");
const rows = Array.from(document.querySelectorAll("#tb tr"));
let curM = "ALL";
function applyFilter() {{
  const kw = qEl.value.trim().toLowerCase();
  let shown = 0;
  for (const r of rows) {{
    const okM = curM === "ALL" || r.dataset.m === curM;
    const okQ = !kw || r.dataset.q.includes(kw);
    const vis = okM && okQ;
    r.style.display = vis ? "" : "none";
    if (vis) shown++;
  }}
  cntEl.textContent = String(shown);
}}
qEl.addEventListener("input", applyFilter);
document.querySelectorAll(".pill").forEach(btn => {{
  btn.addEventListener("click", () => {{
    document.querySelectorAll(".pill").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    curM = btn.dataset.m;
    applyFilter();
  }});
}});
</script>
</body>
</html>"""


@router.get("/api/docs")
def api_docs(ctx: RequestContext):
    root_router = ctx.handler.router
    routes = root_router.describe_routes() if root_router is not None else []
    q = ctx.q("q", "").strip().lower()
    method_filter = ctx.q("method", "").strip().upper()
    if method_filter:
        routes = [r for r in routes if r.get("method") == method_filter]
    if q:
        routes = [
            r for r in routes
            if q in str(r.get("pattern", "")).lower() or q in str(r.get("name", "")).lower()
        ]
    if ctx.q("format", "").strip().lower() == "html":
        ctx.send_html(_render_api_docs_html(routes))
        return
    groups = {}
    for r in routes:
        pat = str(r.get("pattern", ""))
        parts = [p for p in pat.split("/") if p]
        grp = "/" + "/".join(parts[:2]) if len(parts) >= 2 else ("/" + parts[0] if parts else "/")
        groups[grp] = groups.get(grp, 0) + 1
    ctx.send_json(
        {
            "ok": True,
            "total": len(routes),
            "count": len(routes),
            "groups": groups,
            "routes": routes,
        }
    )


def _probe_local_dns(host: str = "127.0.0.1", port: int = 53, domain_name: str = "baidu.com", timeout: float = 1.5):
    """Send a minimal RFC 1035 UDP DNS A-record query to detect AdGuard latency or safebrowsing stall."""
    tid = secrets.randbelow(65535)
    header = struct.pack("!HHHHHH", tid, 0x0100, 1, 0, 0, 0)
    qname = b"".join(
        bytes([len(lbl)]) + lbl.encode("ascii")
        for lbl in domain_name.strip(".").split(".")
    ) + b"\x00"
    packet = header + qname + struct.pack("!HH", 1, 1)  # QTYPE=A, QCLASS=IN
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    t0 = time.monotonic()
    try:
        sock.sendto(packet, (host, port))
        resp, _ = sock.recvfrom(512)
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        if len(resp) < 12:
            return {
                "ok": False,
                "status": "warn",
                "latency_ms": latency_ms,
                "rcode": -1,
                "answers": 0,
                "timeout": False,
                "detail": f"本机 DNS 响应格式不完整 ({latency_ms} ms)",
            }
        r_tid, flags, _, ancount, _, _ = struct.unpack("!HHHHHH", resp[:12])
        rcode = flags & 0x0F
        if r_tid == tid and rcode == 0:
            return {
                "ok": True,
                "status": "ok",
                "latency_ms": latency_ms,
                "rcode": rcode,
                "answers": ancount,
                "timeout": False,
                "detail": f"本机 DNS 正常 ({latency_ms} ms，{ancount} 条记录)",
            }
        return {
            "ok": False,
            "status": "warn",
            "latency_ms": latency_ms,
            "rcode": rcode,
            "answers": ancount,
            "timeout": False,
            "detail": f"本机 DNS 返回异常状态码 RCODE={rcode} ({latency_ms} ms)",
        }
    except socket.timeout:
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        return {
            "ok": False,
            "status": "error",
            "latency_ms": latency_ms,
            "rcode": -1,
            "answers": 0,
            "timeout": True,
            "detail": "本机 DNS 查询超时 (>1.5s)，请检查 AdGuard Home 或确认关闭 safebrowsing_enabled",
        }
    except OSError as e:
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        return {
            "ok": False,
            "status": "warn",
            "latency_ms": latency_ms,
            "rcode": -1,
            "answers": 0,
            "timeout": False,
            "detail": f"本机 127.0.0.1:53 不可达 ({e.strerror or e})",
        }
    finally:
        try:
            sock.close()
        except OSError:
            pass


def _probe_tcp_port(host: str, port: int, timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _format_uptime_cn(sec: int) -> str:
    sec = max(0, int(sec))
    days, rem = divmod(sec, 86400)
    hours, rem = divmod(rem, 3600)
    mins, _ = divmod(rem, 60)
    if days > 0:
        return f"{days} 天 {hours} 小时 {mins} 分"
    if hours > 0:
        return f"{hours} 小时 {mins} 分"
    return f"{mins} 分钟"


@router.get("/api/diagnostics/health")
def diagnostics_health(ctx: RequestContext):
    # 1. Local DNS (AdGuard Home / safebrowsing stall detection)
    dns_res = _probe_local_dns("127.0.0.1", 53, "baidu.com", timeout=1.5)

    # 2. Mihomo proxy ports (7890 mixed / 7892 tproxy)
    p7890 = _probe_tcp_port("127.0.0.1", 7890, timeout=0.45)
    p7892 = _probe_tcp_port("127.0.0.1", 7892, timeout=0.45)
    open_ports = [str(p) for p, up in ((7890, p7890), (7892, p7892)) if up]
    mihomo_ok = bool(open_ports)
    mihomo_res = {
        "ok": mihomo_ok,
        "status": "ok" if mihomo_ok else "warn",
        "ports": {"7890": p7890, "7892": p7892},
        "detail": f"代理端口监听中 ({', '.join(open_ports)})" if mihomo_ok else "Mihomo 端口 7890/7892 未监听",
    }

    # 3. Disk space
    disk = read_disk()
    disk_pct = float(disk.get("percent", 0.0) or 0.0)
    disk_free = int(disk.get("free", 0) or 0)
    disk_total = int(disk.get("total", 0) or 0)
    if disk_pct >= 95.0:
        disk_status, disk_ok = "error", False
        disk_detail = f"磁盘空间严重不足：剩余 {_format_size_short(disk_free)} ({disk_pct:.1f}% 已用)"
    elif disk_pct >= 85.0:
        disk_status, disk_ok = "warn", True
        disk_detail = f"磁盘空间偏紧：剩余 {_format_size_short(disk_free)} ({disk_pct:.1f}% 已用)"
    else:
        disk_status, disk_ok = "ok", True
        disk_detail = f"存储充足：剩余 {_format_size_short(disk_free)} / {_format_size_short(disk_total)} ({disk_pct:.1f}% 已用)"
    disk_res = {
        "ok": disk_ok,
        "status": disk_status,
        "free": disk_free,
        "total": disk_total,
        "used": int(disk.get("used", 0) or 0),
        "percent": disk_pct,
        "detail": disk_detail,
    }

    # 4. Battery
    bat = read_battery()
    if bat.get("available"):
        bpct = int(bat.get("percentage", 0) or 0)
        btemp = float(bat.get("temperature", 0.0) or 0.0)
        bstat = str(bat.get("status", "UNKNOWN"))
        bplug = str(bat.get("plugged", "UNPLUGGED"))
        if btemp >= 45.0:
            bat_status, bat_ok = "warn", True
            bat_detail = f"电池温度偏高：{btemp:.1f}°C · 电量 {bpct}% ({bstat})"
        elif bpct <= 15 and bplug == "UNPLUGGED":
            bat_status, bat_ok = "warn", False
            bat_detail = f"电量偏低：{bpct}% · {btemp:.1f}°C ({bstat})"
        else:
            bat_status, bat_ok = "ok", True
            bat_detail = f"电量 {bpct}% · {btemp:.1f}°C · {bstat} ({bplug})"
    else:
        bat_status, bat_ok = "ok", True
        bat_detail = "非 Termux 环境或无电池传感器"
    bat_res = {**bat, "ok": bat_ok, "status": bat_status, "detail": bat_detail}

    # 5. SQLite WAL + FTS5 status
    try:
        from ..core import db as core_db  # type: ignore
        db_st = core_db.get_db_status()
        wal = bool(db_st.get("wal_mode"))
        fts5 = bool(db_st.get("fts5"))
        docs = int(db_st.get("indexed_docs", 0) or 0)
        revs = int(db_st.get("revision_count", 0) or 0)
        sqlite_res = {
            **db_st,
            "ok": bool(db_st.get("ok", True)),
            "status": "ok" if (db_st.get("ok", True) and wal) else "warn",
            "detail": f"SQLite {'WAL' if wal else '非WAL'} · {'FTS5' if fts5 else 'LIKE'} · 索引 {docs} 条 · 历史 {revs} 份",
        }
    except ImportError:
        sqlite_res = {
            "ok": False,
            "status": "warn",
            "available": False,
            "detail": "SQLite 核心索引模块未启用",
        }
    except Exception as e:
        sqlite_res = {
            "ok": False,
            "status": "error",
            "available": False,
            "detail": f"SQLite 异常：{e}",
        }

    # 6. Uptime
    uptime_sec = read_uptime()
    uptime_detail = f"已连续运行 {_format_uptime_cn(uptime_sec)}"

    checks = [
        {"id": "dns_local", "name": "本机 DNS (AdGuard)", "status": dns_res["status"], "ok": dns_res["ok"], "detail": dns_res["detail"], "latency_ms": dns_res.get("latency_ms")},
        {"id": "mihomo", "name": "内置代理 (Mihomo)", "status": mihomo_res["status"], "ok": mihomo_res["ok"], "detail": mihomo_res["detail"], "ports": mihomo_res["ports"]},
        {"id": "disk", "name": "存储空间", "status": disk_res["status"], "ok": disk_res["ok"], "detail": disk_res["detail"], "percent": disk_pct},
        {"id": "battery", "name": "电池与温控", "status": bat_res["status"], "ok": bat_res["ok"], "detail": bat_res["detail"]},
        {"id": "sqlite", "name": "SQLite 索引库", "status": sqlite_res["status"], "ok": sqlite_res["ok"], "detail": sqlite_res["detail"]},
        {"id": "uptime", "name": "系统运行时长", "status": "ok", "ok": True, "detail": uptime_detail, "uptime_sec": uptime_sec},
    ]
    healthy = all(c["status"] != "error" for c in checks)

    ctx.send_json(
        {
            "ok": True,
            "healthy": healthy,
            "checked_at": int(time.time()),
            "uptime_sec": uptime_sec,
            "dns_local": dns_res,
            "mihomo": mihomo_res,
            "disk": disk_res,
            "battery": bat_res,
            "sqlite": sqlite_res,
            "checks": checks,
        }
    )


@router.post("/api/service")
def service_control(ctx: RequestContext):
    body = ctx.read_json()
    ok, msg = control_service(
        str(body.get("service", "")), str(body.get("action", ""))
    )
    ctx.send_json(
        {"ok": ok, "message": msg, "services": get_services_status(refresh=True)},
        200 if ok else 400,
    )


@router.get("/api/media/jobs")
def media_jobs_status(ctx: RequestContext):
    ctx.send_json(domain.media_jobs().status())


@router.get("/api/ops/thumb_stats")
def ops_thumb_stats(ctx: RequestContext):
    ctx.send_json(get_thumb_stats())


@router.get("/api/ops/storage")
def ops_storage(ctx: RequestContext):
    ctx.send_json(get_storage_breakdown())


@router.get("/api/ops/logs")
def ops_logs(ctx: RequestContext):
    name = ctx.q("name", "novanas")
    ctx.send_json({"name": name, "content": read_service_log(name, 100)})


@router.get("/api/ops/proxy")
def ops_proxy_get(ctx: RequestContext):
    cfg = comics_service.load_pica_config()
    ctx.send_json({"proxy": cfg.get("proxy", "")})


@router.post("/api/ops/proxy")
def ops_proxy_set(ctx: RequestContext):
    body = ctx.read_json()
    proxy = str(body.get("proxy", "")).strip()
    cfg = comics_service.load_pica_config()
    cfg["proxy"] = proxy
    comics_service.save_pica_config(cfg)
    with comics_service._jm_lock:
        comics_service._jm_client_cache["client"] = None
        comics_service._jm_client_cache["proxy"] = None
    ctx.send_json({"ok": True, "proxy": proxy})


@router.post("/api/ops/clear_thumbs")
def ops_clear_thumbs(ctx: RequestContext):
    ctx.send_json({"ok": True, **clear_thumb_cache()})


@router.get("/api/ui/prefs")
def ui_prefs_get(ctx: RequestContext):
    ctx.send_json({"pinned_apps": CONFIG.get("pinned_apps")})


@router.post("/api/ui/prefs")
def ui_prefs_set(ctx: RequestContext):
    body = ctx.read_json()
    raw = body.get("pinned_apps")
    if not isinstance(raw, list):
        ctx.send_json({"error": "Invalid pinned_apps"}, 400)
        return
    seen = set()
    clean = []
    for item in raw:
        s = str(item or "").strip()
        if s and len(s) <= 40 and s not in seen:
            seen.add(s)
            clean.append(s)
        if len(clean) >= 40:
            break
    CONFIG["pinned_apps"] = clean
    save_config(CONFIG)
    ctx.send_json({"ok": True, "pinned_apps": clean})


_WP_CACHE_LOCK = threading.Lock()
_WP_CACHE: dict = {}


# ---- Wallpapers ----
@router.get("/api/wallpapers")
def wallpapers_list(ctx: RequestContext):
    wp_dir = os.path.join(STATIC_DIR, "wallpapers")
    os.makedirs(wp_dir, exist_ok=True)
    wp_cfg_path = os.path.join(DATA_DIR, "wallpaper_config.json")
    wp_cfg = load_json_file(
        wp_cfg_path,
        {"mode": "random", "fixed": "", "interval": 30, "source": "builtin", "album_dir": ""},
    )
    try:
        interval_sec = max(5, min(86400, int(wp_cfg.get("interval", 30) or 30)))
    except (TypeError, ValueError):
        interval_sec = 30
    source = str(wp_cfg.get("source") or "builtin").strip().lower()
    if source not in ("builtin", "album"):
        source = "builtin"
    album_dir = str(wp_cfg.get("album_dir") or "").strip()
    req_album_dir = ctx.qs.get("album_dir", [None])[0]
    scan_dir = str(req_album_dir).strip() if req_album_dir is not None else album_dir
    include_album = (source == "album") or (ctx.q("include_album", "0") == "1") or (req_album_dir is not None)
    force = ctx.q("refresh", "0") == "1"
    from ..core.db import file_generation
    cur_gen = file_generation()
    cache_key = (source, scan_dir if include_album else "", include_album)
    now_m = time.monotonic()
    if not force:
        with _WP_CACHE_LOCK:
            hit = _WP_CACHE.get(cache_key)
            if hit and hit[0] == cur_gen and (now_m - hit[1]) < 60.0:
                lst, album_dirs, album_list = hit[2]
                if album_dir and album_dir not in album_dirs:
                    album_dirs = [album_dir] + list(album_dirs)
                ctx.send_json({
                    "list": lst,
                    "mode": wp_cfg.get("mode", "random"),
                    "fixed": wp_cfg.get("fixed", ""),
                    "interval": interval_sec,
                    "source": source,
                    "album_dir": album_dir,
                    "album_dirs": album_dirs,
                    "album_list": album_list,
                })
                return

    lst = []
    list_file = os.path.join(wp_dir, "list.json")
    if os.path.isfile(list_file):
        try:
            with open(list_file, "r", encoding="utf-8") as f:
                lst = json.load(f)
        except Exception:
            lst = []
    existing_set = set(lst)
    for fn in sorted(os.listdir(wp_dir)):
        if fn.lower().endswith((".webp", ".jpg", ".jpeg", ".png")):
            u = f"/wallpapers/{fn}"
            if u not in existing_set:
                lst.append(u)
                existing_set.add(u)
    lst = [u for u in lst if os.path.isfile(os.path.join(STATIC_DIR, u.lstrip("/")))]

    album_dirs = []
    try:
        photos_root = safe_nas_path("/Photos")
        if os.path.isdir(photos_root):
            album_dirs.append("/Photos")
            for root_d, dirs, _ in os.walk(photos_root):
                dirs[:] = sorted(d for d in dirs if not d.startswith("."))
                rel_root = "/" + os.path.relpath(root_d, NAS_ROOT).replace("\\", "/")
                if rel_root != "/Photos":
                    album_dirs.append(rel_root)
                if len(album_dirs) >= 30:
                    break
        for top_name in sorted(os.listdir(NAS_ROOT)):
            if top_name.startswith(".") or top_name == "Photos":
                continue
            tp = os.path.join(NAS_ROOT, top_name)
            if os.path.isdir(tp):
                album_dirs.append("/" + top_name)
    except Exception:
        pass
    if album_dir and album_dir not in album_dirs:
        album_dirs.insert(0, album_dir)

    album_list = []
    if include_album:
        try:
            target_rel = scan_dir if scan_dir else "/Photos"
            target_abs = safe_nas_path(target_rel)
            if os.path.isdir(target_abs):
                found = []
                for r_d, dirs, files in os.walk(target_abs):
                    dirs[:] = [d for d in dirs if not d.startswith(".")]
                    for fn in files:
                        if fn.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                            fp = os.path.join(r_d, fn)
                            rel_p = "/" + os.path.relpath(fp, NAS_ROOT).replace("\\", "/")
                            try:
                                mt = os.path.getmtime(fp)
                            except OSError:
                                mt = 0
                            found.append((mt, rel_p))
                    if len(found) >= 600:
                        break
                found.sort(key=lambda x: x[0], reverse=True)
                for _, rel_p in found[:300]:
                    enc = quote(rel_p, safe="")
                    album_list.append({
                        "path": rel_p,
                        "url": f"/api/files/raw?path={enc}",
                        "thumb": f"/api/files/thumb?path={enc}",
                    })
        except Exception:
            pass

    with _WP_CACHE_LOCK:
        if len(_WP_CACHE) >= 16:
            _WP_CACHE.clear()
        _WP_CACHE[cache_key] = (cur_gen, time.monotonic(), (lst, album_dirs, album_list))

    ctx.send_json({
        "list": lst,
        "mode": wp_cfg.get("mode", "random"),
        "fixed": wp_cfg.get("fixed", ""),
        "interval": interval_sec,
        "source": source,
        "album_dir": album_dir,
        "album_dirs": album_dirs,
        "album_list": album_list,
    })


@router.post("/api/wallpapers/config")
def wallpapers_config(ctx: RequestContext):
    body = ctx.read_json()
    wp_cfg_path = os.path.join(DATA_DIR, "wallpaper_config.json")
    old_cfg = load_json_file(
        wp_cfg_path,
        {"mode": "random", "fixed": "", "interval": 30, "source": "builtin", "album_dir": ""},
    )
    mode = str(body.get("mode") or old_cfg.get("mode") or "random").strip().lower()
    if mode not in ("random", "fixed", "none"):
        mode = "random"
    fixed = str(body.get("fixed") if "fixed" in body else (old_cfg.get("fixed") or "")).strip()
    raw_iv = body.get("interval") if "interval" in body else old_cfg.get("interval", 30)
    try:
        interval_sec = max(5, min(86400, int(raw_iv)))
    except (TypeError, ValueError):
        interval_sec = 30
    source = str(body.get("source") if "source" in body else (old_cfg.get("source") or "builtin")).strip().lower()
    if source not in ("builtin", "album"):
        source = "builtin"
    album_dir = str(body.get("album_dir") if "album_dir" in body else (old_cfg.get("album_dir") or "")).strip()
    if album_dir and not album_dir.startswith("/"):
        album_dir = "/" + album_dir
    new_cfg = {"mode": mode, "fixed": fixed, "interval": interval_sec, "source": source, "album_dir": album_dir}
    save_json_file(wp_cfg_path, new_cfg)
    ctx.send_json({"ok": True, **new_cfg})


@router.post("/api/wallpapers/upload")
def wallpapers_upload(ctx: RequestContext):
    h = ctx.handler
    raw_name = ctx.q("name", "wallpaper.jpg") or "wallpaper.jpg"
    ext = os.path.splitext(raw_name)[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
    try:
        clen = int(h.headers.get("Content-Length") or "0")
    except Exception:
        clen = 0
    if clen <= 0 or clen > 16 * 1024 * 1024:
        ctx.send_json({"error": "壁纸图片需在 16MB 以内"}, 400)
        return
    data = h.rfile.read(clen)
    wp_dir = os.path.join(STATIC_DIR, "wallpapers")
    os.makedirs(wp_dir, exist_ok=True)
    fname = f"custom_{int(time.time())}{ext}"
    with open(os.path.join(wp_dir, fname), "wb") as f:
        f.write(data)
    url = f"/wallpapers/{fname}"
    list_file = os.path.join(wp_dir, "list.json")
    lst = []
    if os.path.isfile(list_file):
        try:
            with open(list_file, "r", encoding="utf-8") as f:
                lst = json.load(f)
        except Exception:
            lst = []
    if url not in lst:
        lst.insert(0, url)
    save_json_file(list_file, lst)
    wp_cfg_path = os.path.join(DATA_DIR, "wallpaper_config.json")
    old_cfg = load_json_file(wp_cfg_path, {"interval": 30})
    iv = old_cfg.get("interval", 30)
    save_json_file(wp_cfg_path, {"mode": "fixed", "fixed": url, "interval": iv})
    ctx.send_json({"ok": True, "url": url, "mode": "fixed", "fixed": url, "interval": iv})


@router.post("/api/wallpapers/delete")
def wallpapers_delete(ctx: RequestContext):
    body = ctx.read_json()
    u = str(body.get("url") or "").strip()
    fn = os.path.basename(u)
    if not fn.startswith("custom_"):
        ctx.send_json({"error": "仅支持删除自定义上传的壁纸"}, 400)
        return
    wp_dir = os.path.join(STATIC_DIR, "wallpapers")
    fp = os.path.join(wp_dir, fn)
    if os.path.isfile(fp):
        os.remove(fp)
    list_file = os.path.join(wp_dir, "list.json")
    if os.path.isfile(list_file):
        try:
            with open(list_file, "r", encoding="utf-8") as f:
                lst = [x for x in json.load(f) if os.path.basename(x) != fn]
            save_json_file(list_file, lst)
        except Exception:
            pass
    wp_cfg_path = os.path.join(DATA_DIR, "wallpaper_config.json")
    cfg = load_json_file(wp_cfg_path, {"mode": "random", "fixed": ""})
    if os.path.basename(cfg.get("fixed") or "") == fn:
        cfg["mode"] = "random"
        cfg["fixed"] = ""
        save_json_file(wp_cfg_path, cfg)
    ctx.send_json({"ok": True, **cfg})


# ---- Cross-device Ephemeral Clipboard Notes ----
@router.get("/api/notes")
def notes_list(ctx: RequestContext):
    with cb._notes_lock:
        notes = cb.cleanup_expired_notes()
        ver = cb.get_notes_version()
    ctx.send_json({"notes": notes, "version": ver})


@router.get("/api/notes/stream")
def notes_stream(ctx: RequestContext):
    h = ctx.handler
    try:
        since = int(ctx.q("since", "0") or "0")
    except ValueError:
        since = 0
    with cb._notes_lock:
        if cb.get_stream_clients() >= 32:
            ctx.send_json({"error": "剪贴板实时通道连接数已满"}, 503)
            return
        cb.adjust_stream_clients(1)
    h.close_connection = True
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()
    try:
        last_sent = since
        while True:
            with cb._notes_lock:
                cur_ver = cb.get_notes_version()
            if cur_ver != last_sent:
                with cb._notes_lock:
                    notes = cb.cleanup_expired_notes()
                    cur_ver = cb.get_notes_version()
                payload = json.dumps({"version": cur_ver, "notes": notes}, ensure_ascii=False)
                h.wfile.write(f"event: notes\ndata: {payload}\n\n".encode("utf-8"))
                h.wfile.flush()
                last_sent = cur_ver
            with cb._notes_lock:
                if cb.get_notes_version() == last_sent:
                    cb._notes_cond.wait(timeout=20.0)
                changed = cb.get_notes_version() != last_sent
            if not changed:
                h.wfile.write(b": ping\n\n")
                h.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        with cb._notes_lock:
            if cb.get_stream_clients() > 0:
                cb.adjust_stream_clients(-1)


@router.get("/api/notes/file")
def notes_file(ctx: RequestContext):
    h = ctx.handler
    nid = ctx.q("id", "")
    dl = ctx.q("download", "0") == "1"
    notes = cb.cleanup_expired_notes()
    item = next((n for n in notes if n.get("id") == nid), None)
    if not item or not item.get("stored_name"):
        h.send_error(404)
        return
    fp = os.path.realpath(os.path.join(CLIPBOARD_DIR, os.path.basename(item["stored_name"])))
    root = os.path.realpath(CLIPBOARD_DIR)
    if not fp.startswith(root + os.sep) or not os.path.isfile(fp):
        h.send_error(404)
        return
    fsize = os.path.getsize(fp)
    ctype = item.get("mime") or mimetypes.guess_type(fp)[0] or "application/octet-stream"
    h.send_response(200)
    h.send_header("Content-Type", ctype)
    h.send_header("Content-Length", str(fsize))
    h.send_header("Cache-Control", "private, max-age=3600")
    if dl:
        fname = item.get("filename") or "file"
        h.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(fname)}")
    h.end_headers()
    try:
        with open(fp, "rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass


@router.post("/api/notes/upload")
def notes_upload(ctx: RequestContext):
    h = ctx.handler
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0:
        ctx.send_json({"error": "空文件"}, 400)
        return
    if length > CLIPBOARD_MAX_BYTES:
        ctx.send_json({"error": "临时剪贴板单文件不能超过 50 MB"}, 413)
        return
    raw_name = unquote(h.headers.get("X-Filename", "file.bin") or "file.bin")
    orig_name = os.path.basename(raw_name).strip() or "file.bin"
    safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", orig_name)[:120]
    ext = os.path.splitext(safe_name)[1].lower()
    nid = "nf_" + secrets.token_hex(12)
    stored_name = f"{nid}_{safe_name}"
    os.makedirs(CLIPBOARD_DIR, exist_ok=True)
    out_path = os.path.join(CLIPBOARD_DIR, stored_name)
    try:
        with staged_upload(h.rfile, length, CLIPBOARD_DIR) as tmp:
            os.replace(tmp, out_path)
        now = int(time.time())
        mime = mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
        notes, ver = cb.append_clipboard_note({
            "id": nid,
            "type": "image" if ext in IMAGE_EXTS or mime.startswith("image/") else "file",
            "filename": orig_name,
            "stored_name": stored_name,
            "size": length,
            "mime": mime,
            "created": now,
            "expires_at": now + CLIPBOARD_TTL,
        })
    except EOFError as e:
        ctx.send_json({"error": str(e)}, 400)
        return
    except Exception as e:
        cb._delete_clipboard_file(stored_name)
        ctx.send_json({"error": f"上传失败：{e}"}, 500)
        return
    ctx.send_json({"ok": True, "notes": notes, "version": ver})


@router.post("/api/notes")
def notes_mutate(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action", "add"))
    if action in ("delete", "clear"):
        with cb._notes_lock:
            previous = cb.cleanup_expired_notes()
            nid = str(body.get("id", ""))
            kept = [] if action == "clear" else [n for n in previous if n.get("id") != nid]
            notes, ver = cb._store_notes_locked(previous, kept)
    else:
        text = str(body.get("text", "")).strip()
        if not text:
            ctx.send_json({"error": "内容不能为空"}, 400)
            return
        now = int(time.time())
        notes, ver = cb.append_clipboard_note({
            "id": "n_" + secrets.token_hex(12),
            "type": "text",
            "text": text[:10000],
            "created": now,
            "expires_at": now + CLIPBOARD_TTL,
        })
    ctx.send_json({"ok": True, "notes": notes, "version": ver})
