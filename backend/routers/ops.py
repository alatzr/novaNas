"""Operational maintenance routes: automated data backups & non-destructive self-healing checks."""

import os
import secrets
import shutil
import socket
import sqlite3
import struct
import tempfile
import time
from typing import Any, Dict, List, Tuple

from ..core.http import RequestContext
from ..core.router import Router
from ..services import backup_service

_STALE_UPLOAD_TTL = 6 * 3600  # 6 hours
_BACKUP_FRESHNESS_TTL = 48 * 3600  # 48 hours
_DNS_TIMEOUT_SEC = 1.5
_DNS_TEST_DOMAIN = "baidu.com"
_UPSTREAM_DNS_HOST = "223.5.5.5"


def _fmt_bytes(num_bytes: int) -> str:
    size = float(max(0, int(num_bytes or 0)))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024.0 or unit == "TB":
            return f"{int(size)} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024.0
    return f"{size:.1f} TB"


def _dir_size(path: str) -> int:
    total = 0
    for root, _, files in os.walk(path):
        for fn in files:
            try:
                total += os.path.getsize(os.path.join(root, fn))
            except OSError:
                pass
    return total


def _probe_udp_dns(
    host: str,
    port: int = 53,
    domain: str = _DNS_TEST_DOMAIN,
    timeout: float = _DNS_TIMEOUT_SEC,
) -> Dict[str, Any]:
    """Send a minimal RFC 1035 UDP DNS A-record query using a connected UDP socket."""
    tid = secrets.randbelow(65535)
    header = struct.pack("!HHHHHH", tid, 0x0100, 1, 0, 0, 0)
    qname = (
        b"".join(
            bytes([len(lbl)]) + lbl.encode("ascii")
            for lbl in domain.strip(".").split(".")
            if lbl
        )
        + b"\x00"
    )
    packet = header + qname + struct.pack("!HH", 1, 1)  # QTYPE=A, QCLASS=IN

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    t0 = time.monotonic()
    try:
        sock.connect((host, port))
        sock.send(packet)
        resp = sock.recv(512)
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        if len(resp) < 12:
            return {
                "ok": False,
                "listening": True,
                "timeout": False,
                "latency_ms": latency_ms,
                "rcode": -1,
                "answers": 0,
                "error": "响应格式不完整",
            }
        r_tid, flags, _, ancount, _, _ = struct.unpack("!HHHHHH", resp[:12])
        rcode = flags & 0x0F
        if r_tid == tid and rcode == 0:
            return {
                "ok": True,
                "listening": True,
                "timeout": False,
                "latency_ms": latency_ms,
                "rcode": rcode,
                "answers": ancount,
                "error": "",
            }
        return {
            "ok": False,
            "listening": True,
            "timeout": False,
            "latency_ms": latency_ms,
            "rcode": rcode,
            "answers": ancount,
            "error": f"RCODE={rcode}",
        }
    except ConnectionRefusedError:
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        return {
            "ok": False,
            "listening": False,
            "timeout": False,
            "latency_ms": latency_ms,
            "rcode": -1,
            "answers": 0,
            "error": "connection_refused",
        }
    except socket.timeout:
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        return {
            "ok": False,
            "listening": True,
            "timeout": True,
            "latency_ms": latency_ms,
            "rcode": -1,
            "answers": 0,
            "error": "timeout",
        }
    except OSError as e:
        latency_ms = round((time.monotonic() - t0) * 1000.0, 1)
        return {
            "ok": False,
            "listening": False,
            "timeout": False,
            "latency_ms": latency_ms,
            "rcode": -1,
            "answers": 0,
            "error": str(e.strerror or e),
        }
    finally:
        try:
            sock.close()
        except OSError:
            pass


def _check_sqlite_integrity(fix: bool) -> Dict[str, Any]:
    """Run PRAGMA wal_checkpoint(PASSIVE) and PRAGMA quick_check on novanas_core.db."""
    db_path = os.path.join(
        backup_service.get_data_dir(), backup_service.SQLITE_DB_FILENAME
    )
    if not os.path.isfile(db_path):
        return {
            "name": "sqlite_integrity",
            "status": "ok",
            "detail": "核心数据库尚未初始化，将在首次写入时自动创建",
            "fixed": False,
        }

    conn = None
    try:
        conn = sqlite3.connect(db_path, timeout=5.0)
        cp_row = conn.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
        busy, log_frames, checkpointed = (
            (int(cp_row[0]), int(cp_row[1]), int(cp_row[2]))
            if cp_row and len(cp_row) >= 3
            else (0, 0, 0)
        )
        qc_rows = conn.execute("PRAGMA quick_check").fetchall()
        qc_ok = len(qc_rows) == 1 and str(qc_rows[0][0]).lower() == "ok"
        fixed = bool(fix and checkpointed > 0)
        if qc_ok:
            return {
                "name": "sqlite_integrity",
                "status": "ok",
                "detail": (
                    f"SQLite 完整性正常 (quick_check=ok, "
                    f"WAL checkpoint={checkpointed}/{log_frames}, busy={busy})"
                ),
                "fixed": fixed,
            }
        issues = "; ".join(str(r[0]) for r in qc_rows[:3]) or "unknown"
        return {
            "name": "sqlite_integrity",
            "status": "degraded",
            "detail": f"SQLite quick_check 异常: {issues}",
            "fixed": False,
        }
    except Exception as e:
        return {
            "name": "sqlite_integrity",
            "status": "degraded",
            "detail": f"SQLite 检查失败: {e}",
            "fixed": False,
        }
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _check_stale_uploads(fix: bool) -> Dict[str, Any]:
    """Inspect and optionally remove abandoned chunked upload temp dirs older than 6 hours."""
    upload_root = os.path.join(tempfile.gettempdir(), "novanas_uploads")
    if not os.path.isdir(upload_root):
        return {
            "name": "stale_uploads",
            "status": "ok",
            "detail": "无过期分片上传临时目录",
            "fixed": False,
        }

    cutoff = time.time() - _STALE_UPLOAD_TTL
    root_real = os.path.realpath(upload_root)
    stale_dirs: List[Tuple[str, int]] = []

    try:
        with os.scandir(upload_root) as it:
            for entry in it:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                try:
                    meta_path = os.path.join(entry.path, "meta.json")
                    mtime = (
                        os.path.getmtime(meta_path)
                        if os.path.isfile(meta_path)
                        else entry.stat(follow_symlinks=False).st_mtime
                    )
                    if mtime < cutoff:
                        entry_real = os.path.realpath(entry.path)
                        if entry_real.startswith(root_real + os.sep):
                            stale_dirs.append((entry_real, _dir_size(entry_real)))
                except OSError:
                    continue
    except OSError as e:
        return {
            "name": "stale_uploads",
            "status": "degraded",
            "detail": f"扫描分片上传目录失败: {e}",
            "fixed": False,
        }

    if not stale_dirs:
        return {
            "name": "stale_uploads",
            "status": "ok",
            "detail": "无超过 6 小时的残留上传临时目录",
            "fixed": False,
        }

    total_bytes = sum(sz for _, sz in stale_dirs)
    if fix:
        removed = 0
        freed = 0
        for path, sz in stale_dirs:
            try:
                shutil.rmtree(path, ignore_errors=False)
                removed += 1
                freed += sz
            except OSError:
                shutil.rmtree(path, ignore_errors=True)
        return {
            "name": "stale_uploads",
            "status": "ok",
            "detail": f"已清理 {removed} 个过期上传临时目录（释放 {_fmt_bytes(freed)}）",
            "fixed": removed > 0,
        }

    return {
        "name": "stale_uploads",
        "status": "degraded",
        "detail": (
            f"发现 {len(stale_dirs)} 个超过 6 小时的残留上传目录"
            f"（共 {_fmt_bytes(total_bytes)}），可点击自愈一键清理"
        ),
        "fixed": False,
    }


def _check_local_dns() -> Dict[str, Any]:
    """Watchdog for local 127.0.0.1:53 (AdGuard Home), detecting safebrowsing stalls."""
    local = _probe_udp_dns("127.0.0.1", 53, _DNS_TEST_DOMAIN, timeout=_DNS_TIMEOUT_SEC)

    if not local["listening"]:
        return {
            "name": "local_dns",
            "status": "ok",
            "detail": "本机 127.0.0.1:53 未监听（非本机 AdGuard 环境，跳过 DNS 探测）",
            "fixed": False,
        }

    if local["ok"]:
        return {
            "name": "local_dns",
            "status": "ok",
            "detail": (
                f"本机 DNS (127.0.0.1:53) 解析 {_DNS_TEST_DOMAIN} 正常 "
                f"({local['latency_ms']} ms，{local['answers']} 条记录)"
            ),
            "fixed": False,
        }

    if local["timeout"]:
        upstream = _probe_udp_dns(
            _UPSTREAM_DNS_HOST, 53, _DNS_TEST_DOMAIN, timeout=_DNS_TIMEOUT_SEC
        )
        if upstream["ok"]:
            return {
                "name": "local_dns",
                "status": "degraded",
                "detail": (
                    f"本机 DNS (127.0.0.1:53) 查询超时 (>1.5s)，但上游 {_UPSTREAM_DNS_HOST} 正常 "
                    f"({upstream['latency_ms']} ms)；请检查 AdGuard Home 配置并确保 safebrowsing_enabled: false！"
                ),
                "fixed": False,
            }
        return {
            "name": "local_dns",
            "status": "degraded",
            "detail": (
                f"本机 DNS (127.0.0.1:53) 与上游 {_UPSTREAM_DNS_HOST} 均查询超时，"
                "请检查网络连接或 AdGuard Home 运行状态（并确认 safebrowsing_enabled: false）"
            ),
            "fixed": False,
        }

    return {
        "name": "local_dns",
        "status": "degraded",
        "detail": (
            f"本机 DNS (127.0.0.1:53) 返回异常 ({local['error']}, {local['latency_ms']} ms)，"
            "请检查 AdGuard Home 上游解析配置"
        ),
        "fixed": False,
    }


def _check_backup_freshness(auto_backup: bool) -> Dict[str, Any]:
    """Verify latest backup archive is < 48h old; optionally trigger backup when auto_backup=True."""
    age_sec, latest = backup_service.get_latest_backup_age_seconds()
    if age_sec is not None and latest is not None and age_sec < _BACKUP_FRESHNESS_TTL:
        hours = age_sec / 3600.0
        return {
            "name": "backup_freshness",
            "status": "ok",
            "detail": f"最近备份 {latest['filename']} 距今 {hours:.1f} 小时（48 小时内有效）",
            "fixed": False,
        }

    if auto_backup:
        try:
            res = backup_service.run_backup(reason="self-heal")
            return {
                "name": "backup_freshness",
                "status": "ok",
                "detail": (
                    f"检测到备份缺失或超过 48 小时，已自动生成备份 "
                    f"{res['filename']}（{res['files_count']} 个文件，{_fmt_bytes(res['size_bytes'])}）"
                ),
                "fixed": True,
            }
        except Exception as e:
            return {
                "name": "backup_freshness",
                "status": "degraded",
                "detail": f"备份过期且自动备份失败: {e}",
                "fixed": False,
            }

    if latest is None:
        return {
            "name": "backup_freshness",
            "status": "degraded",
            "detail": "尚未生成任何数据备份，建议立即执行一次备份（或携带 auto_backup=true 自愈）",
            "fixed": False,
        }

    hours = (age_sec or 0.0) / 3600.0
    return {
        "name": "backup_freshness",
        "status": "degraded",
        "detail": f"最近备份 {latest['filename']} 已过去 {hours:.1f} 小时（超过 48 小时阈值），建议立即备份",
        "fixed": False,
    }


def run_self_heal(fix: bool = False, auto_backup: bool = False) -> Dict[str, Any]:
    """Run all non-destructive operational checks and optional remediation."""
    actions: List[Dict[str, Any]] = [
        _check_sqlite_integrity(fix=fix),
        _check_stale_uploads(fix=fix),
        _check_local_dns(),
        _check_backup_freshness(auto_backup=bool(auto_backup)),
    ]
    fixed_count = sum(1 for a in actions if a.get("fixed"))
    healthy = all(a.get("status") == "ok" for a in actions)
    return {
        "ok": True,
        "healthy": healthy,
        "fixed_count": fixed_count,
        "actions": actions,
    }


def _read_optional_json_body(ctx: RequestContext) -> Dict[str, Any]:
    try:
        body = ctx.read_json()
        return body if isinstance(body, dict) else {}
    except Exception:
        return {}


def api_ops_backups_list(ctx: RequestContext):
    try:
        limit = int(ctx.q("limit", "30") or 30)
    except (TypeError, ValueError):
        limit = 30
    try:
        ctx.send_json(backup_service.list_backups(limit=limit))
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"获取备份列表失败: {e}"}, 500)


def api_ops_backups_run(ctx: RequestContext):
    body = _read_optional_json_body(ctx)
    reason = str(body.get("reason") or "manual").strip()[:64] or "manual"
    try:
        res = backup_service.run_backup(reason=reason)
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"执行备份失败: {e}"}, 500)


def api_ops_backups_restore(ctx: RequestContext):
    body = _read_optional_json_body(ctx)
    filename = str(body.get("filename") or "").strip()
    if not filename:
        ctx.send_json({"ok": False, "error": "缺少备份文件名 filename"}, 400)
        return
    try:
        res = backup_service.restore_backup(filename)
        ctx.send_json(res)
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
    except FileNotFoundError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"恢复备份失败: {e}"}, 500)


def api_ops_self_heal_get(ctx: RequestContext):
    try:
        ctx.send_json(run_self_heal(fix=False, auto_backup=False))
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"自检失败: {e}"}, 500)


def api_ops_self_heal_post(ctx: RequestContext):
    body = _read_optional_json_body(ctx)
    fix = bool(body.get("fix", True))
    auto_backup = bool(body.get("auto_backup", False))
    try:
        ctx.send_json(run_self_heal(fix=fix, auto_backup=auto_backup))
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"自愈执行失败: {e}"}, 500)


def register_routes(target_router: Router) -> Router:
    """Register ops backup & self-healing routes on the given Router."""
    target_router.add_route(
        "GET",
        "/api/ops/backups",
        api_ops_backups_list,
        auth="session",
        name="api_ops_backups_list",
    )
    target_router.add_route(
        "POST",
        "/api/ops/backups/run",
        api_ops_backups_run,
        auth="session",
        name="api_ops_backups_run",
    )
    target_router.add_route(
        "POST",
        "/api/ops/backups/restore",
        api_ops_backups_restore,
        auth="session",
        name="api_ops_backups_restore",
    )
    target_router.add_route(
        "GET",
        "/api/ops/self-heal",
        api_ops_self_heal_get,
        auth="session",
        name="api_ops_self_heal_get",
    )
    target_router.add_route(
        "POST",
        "/api/ops/self-heal",
        api_ops_self_heal_post,
        auth="session",
        name="api_ops_self_heal_post",
    )
    return target_router


router = register_routes(Router())
