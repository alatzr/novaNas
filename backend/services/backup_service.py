"""Pure-stdlib automated data backup, atomic SQLite snapshot, retention & daily scheduler."""

import gzip
import shutil
import io
import json
import os
import re
import secrets
import sqlite3
import tarfile
import tempfile
import threading
import time
from contextlib import closing
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from ..core import config as _config

# Snapshot initial config values at import time so we can honor BOTH
# dynamic os.environ overrides AND direct monkeypatching of config.NAS_ROOT / config.DATA_DIR.
_INITIAL_CONFIG_NAS_ROOT = _config.NAS_ROOT
_INITIAL_CONFIG_DATA_DIR = _config.DATA_DIR

BACKUP_INTERVAL_HOURS = 24
DEFAULT_KEEP_COUNT = 14
_CHECK_INTERVAL_SECONDS = 3600.0
_INITIAL_DELAY_SECONDS = 60.0

# Strict allowlist of runtime user data JSON files under DATA_DIR.
BACKUP_JSON_FILES: Tuple[str, ...] = (
    "memos_data.json",
    "books_data.json",
    "bills_data.json",
    "vault_data.json",
    "fitness_data.json",
    "notes.json",
    "known_devices.json",
    "wallpaper_config.json",
    "iptv_favs.json",
    "comic_favs.json",
    "comic_progress.json",
    "anime_userdata.json",
    "wol_devices.json",
)

# Defense-in-depth exclusion set: never archive auth/proxy/cookie secrets.
EXCLUDED_SECRET_FILES = frozenset(
    {
        "config.json",
        "mihomo_meta.json",
        "rootctl_token.txt",
        "ncm_cookie.txt",
        "ytdlp_cookies.txt",
        "ai_config.json",
        "pc_agent_config.json",
        "pica_config.json",
        "ai_mcp.json",
        ".env",
    }
)

GAME_DATA = re.compile(r'Games/(?:\.games_meta\.json|\.saves/[a-zA-Z0-9_-]{1,32}(?:__(?:auto|[1-4]))?\.(?:state|jpg))')


def _game_sources():
    root = get_nas_root()
    folder = os.path.join(root, 'Games/.saves')
    names = ['Games/.games_meta.json']
    if os.path.isdir(folder):
        names.extend('Games/.saves/' + name for name in os.listdir(folder))
    for name in names:
        path = os.path.join(root, name)
        if GAME_DATA.fullmatch(name) and os.path.realpath(path) == path and os.path.isfile(path):
            yield name, path


SQLITE_DB_FILENAME = "novanas_core.db"

_BACKUP_FILE_RE = re.compile(
    r"^novanas-backup-(\d{8})-(\d{6})(?:-(\d+))?\.tar\.gz$"
)

_backup_lock = threading.RLock()
_scheduler_lock = threading.Lock()
_scheduler_thread: Optional[threading.Thread] = None
_scheduler_stop = threading.Event()
_scheduler_running = False
_last_run_at: Optional[str] = None


def get_data_dir() -> str:
    """Resolve DATA_DIR dynamically to respect test sandboxes and env overrides."""
    if _config.DATA_DIR != _INITIAL_CONFIG_DATA_DIR:
        return os.path.realpath(_config.DATA_DIR)
    env_dir = os.environ.get("NOVANAS_DATA_DIR")
    if env_dir:
        return os.path.realpath(env_dir)
    return os.path.realpath(_config.DATA_DIR)


def get_nas_root() -> str:
    """Resolve NAS_ROOT dynamically to respect test sandboxes and env overrides."""
    if _config.NAS_ROOT != _INITIAL_CONFIG_NAS_ROOT:
        return os.path.realpath(_config.NAS_ROOT)
    env_root = os.environ.get("NOVANAS_ROOT")
    if env_root:
        return os.path.realpath(env_root)
    return os.path.realpath(_config.NAS_ROOT)


def get_backup_dir() -> str:
    """Return the active backup directory: <NAS_ROOT>/Backups."""
    return os.path.join(get_nas_root(), "Backups")


def _iso_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts).astimezone().isoformat(timespec="seconds")


def _parse_archive_sort_key(filename: str, mtime_ns: int) -> Tuple[int, str, str, int]:
    """Sort key ordering archives chronologically (newest first when reversed)."""
    mo = _BACKUP_FILE_RE.match(filename)
    if mo:
        day, hms, seq = mo.group(1), mo.group(2), int(mo.group(3) or 0)
    else:
        day, hms, seq = "", "", 0
    return (mtime_ns, day, hms, seq)


def _scan_backup_archives(backup_dir: str) -> List[Dict[str, Any]]:
    """Scan backup_dir for novanas-backup-*.tar.gz archives, sorted newest-first."""
    if not os.path.isdir(backup_dir):
        return []
    entries: List[Dict[str, Any]] = []
    try:
        with os.scandir(backup_dir) as it:
            for entry in it:
                if not entry.is_file():
                    continue
                if not _BACKUP_FILE_RE.match(entry.name):
                    continue
                try:
                    st = entry.stat()
                except OSError:
                    continue
                entries.append(
                    {
                        "filename": entry.name,
                        "path": entry.path,
                        "size_bytes": int(st.st_size),
                        "mtime": float(st.st_mtime),
                        "mtime_ns": int(st.st_mtime_ns),
                        "created_at": _iso_from_ts(st.st_mtime),
                    }
                )
    except OSError:
        return []
    entries.sort(
        key=lambda e: _parse_archive_sort_key(e["filename"], e["mtime_ns"]),
        reverse=True,
    )
    return entries


def _cleanup_stale_tmp_archives(backup_dir: str) -> None:
    """Remove abandoned temporary backup archives older than 1 hour."""
    if not os.path.isdir(backup_dir):
        return
    cutoff = time.time() - 3600.0
    try:
        with os.scandir(backup_dir) as it:
            for entry in it:
                if entry.is_file() and entry.name.startswith(".tmp-novanas-backup-"):
                    try:
                        if entry.stat().st_mtime < cutoff:
                            os.remove(entry.path)
                    except OSError:
                        pass
    except OSError:
        pass


def _prune_old_backups(backup_dir: str, keep_count: int = DEFAULT_KEEP_COUNT) -> int:
    """Keep the newest keep_count backup archives and delete older ones."""
    keep = max(1, int(keep_count))
    archives = _scan_backup_archives(backup_dir)
    pruned = 0
    for old in archives[keep:]:
        try:
            os.remove(old["path"])
            pruned += 1
        except OSError:
            pass
    return pruned


def _snapshot_sqlite_db(src_db_path: str, dst_db_path: str) -> int:
    """Create a 100% consistent online snapshot of a WAL SQLite database."""
    src_conn: Optional[sqlite3.Connection] = None
    dst_conn: Optional[sqlite3.Connection] = None
    try:
        src_conn = sqlite3.connect(src_db_path, timeout=10.0)
        dst_conn = sqlite3.connect(dst_db_path, timeout=10.0)
        src_conn.backup(dst_conn)
        dst_conn.commit()
    finally:
        if dst_conn is not None:
            try:
                dst_conn.close()
            except Exception:
                pass
        if src_conn is not None:
            try:
                src_conn.close()
            except Exception:
                pass
    return int(os.path.getsize(dst_db_path))


def _allocate_backup_filename(backup_dir: str, now_dt: datetime) -> str:
    """Build novanas-backup-YYYYMMDD-HHMMSS.tar.gz, avoiding same-second collisions."""
    base = now_dt.strftime("novanas-backup-%Y%m%d-%H%M%S")
    candidate = f"{base}.tar.gz"
    if not os.path.exists(os.path.join(backup_dir, candidate)):
        return candidate
    for seq in range(1, 1000):
        candidate = f"{base}-{seq:02d}.tar.gz"
        if not os.path.exists(os.path.join(backup_dir, candidate)):
            return candidate
    return f"{base}-{secrets.token_hex(3)}.tar.gz"


def run_backup(
    reason: str = "manual", *, keep_count: int = DEFAULT_KEEP_COUNT
) -> Dict[str, Any]:
    """Create an atomic .tar.gz backup of user JSON data + online SQLite snapshot and prune old archives."""
    global _last_run_at
    clean_reason = str(reason or "manual").strip()[:64] or "manual"

    with _backup_lock:
        data_dir = get_data_dir()
        backup_dir = get_backup_dir()
        os.makedirs(backup_dir, exist_ok=True)
        _cleanup_stale_tmp_archives(backup_dir)

        now_ts = time.time()
        now_dt = datetime.fromtimestamp(now_ts).astimezone()
        created_at = now_dt.isoformat(timespec="seconds")
        filename = _allocate_backup_filename(backup_dir, now_dt)
        final_path = os.path.join(backup_dir, filename)
        tmp_path = os.path.join(
            backup_dir, f".tmp-novanas-backup-{secrets.token_hex(6)}.tar.gz"
        )

        included_files: List[Dict[str, Any]] = []

        try:
            with tempfile.TemporaryDirectory(prefix="novanas_bk_") as work_dir:
                # 1. Collect allowlisted user data JSON files (excluding sensitive secrets)
                json_sources: List[Tuple[str, str, int]] = []
                for name in BACKUP_JSON_FILES:
                    if name in EXCLUDED_SECRET_FILES:
                        continue
                    src = os.path.join(data_dir, name)
                    if os.path.isfile(src):
                        try:
                            sz = int(os.path.getsize(src))
                        except OSError:
                            continue
                        json_sources.append((name, src, sz))

                # 2. Online atomic SQLite snapshot of novanas_core.db (if present)
                db_src = os.path.join(data_dir, SQLITE_DB_FILENAME)
                db_snap_path: Optional[str] = None
                db_snap_size = 0
                if os.path.isfile(db_src):
                    snap_target = os.path.join(work_dir, SQLITE_DB_FILENAME)
                    db_snap_size = _snapshot_sqlite_db(db_src, snap_target)
                    db_snap_path = snap_target

                # 3. Assemble atomic .tar.gz with manifest.json
                with tarfile.open(tmp_path, "w:gz", compresslevel=6) as tf:
                    for name, src, sz in json_sources:
                        tf.add(src, arcname=name, recursive=False)
                        included_files.append(
                            {"name": name, "size_bytes": sz, "type": "json"}
                        )

                    for name, path in _game_sources():
                        try:
                            stream = open(path, 'rb')
                        except FileNotFoundError:
                            continue
                        with stream:
                            info = tf.gettarinfo(fileobj=stream, arcname=name)
                            if info.size:
                                tf.addfile(info, stream)
                                included_files.append(dict(name=name, size_bytes=info.size, type='game'))

                    if db_snap_path is not None:
                        tf.add(db_snap_path, arcname=SQLITE_DB_FILENAME, recursive=False)
                        included_files.append(
                            {
                                "name": SQLITE_DB_FILENAME,
                                "size_bytes": db_snap_size,
                                "type": "sqlite",
                            }
                        )

                    manifest = {
                        "version": 1,
                        "timestamp": int(now_ts),
                        "created_at": created_at,
                        "reason": clean_reason,
                        "files_count": len(included_files),
                        "files": included_files,
                    }
                    manifest_bytes = json.dumps(
                        manifest, ensure_ascii=False, indent=2
                    ).encode("utf-8")
                    ti = tarfile.TarInfo(name="manifest.json")
                    ti.size = len(manifest_bytes)
                    ti.mtime = int(now_ts)
                    ti.mode = 0o644
                    tf.addfile(ti, io.BytesIO(manifest_bytes))

            try:
                os.chmod(tmp_path, 0o600)
            except OSError:
                pass

            os.replace(tmp_path, final_path)
            size_bytes = int(os.path.getsize(final_path))
            pruned = _prune_old_backups(backup_dir, keep_count=keep_count)
            _last_run_at = created_at

            return {
                "ok": True,
                "filename": filename,
                "path": final_path,
                "size_bytes": size_bytes,
                "files_count": len(included_files),
                "reason": clean_reason,
                "created_at": created_at,
                "pruned": pruned,
            }
        except Exception:
            try:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
            except OSError:
                pass
            raise


def get_latest_backup_age_seconds() -> Tuple[Optional[float], Optional[Dict[str, Any]]]:
    """Return (age_seconds, latest_archive_dict) or (None, None) if no backups exist."""
    archives = _scan_backup_archives(get_backup_dir())
    if not archives:
        return None, None
    latest = archives[0]
    age = max(0.0, time.time() - latest["mtime"])
    return age, latest


def list_backups(limit: int = 30) -> Dict[str, Any]:
    """List available backup archives with aggregate stats and scheduler status."""
    try:
        lim = max(1, min(200, int(limit)))
    except (TypeError, ValueError):
        lim = 30

    backup_dir = get_backup_dir()
    archives = _scan_backup_archives(backup_dir)
    total_bytes = sum(a["size_bytes"] for a in archives)
    items = [
        {
            "filename": a["filename"],
            "size_bytes": a["size_bytes"],
            "created_at": a["created_at"],
        }
        for a in archives[:lim]
    ]
    effective_last_run = _last_run_at or (archives[0]["created_at"] if archives else None)

    return {
        "ok": True,
        "backup_dir": backup_dir,
        "count": len(archives),
        "total_bytes": total_bytes,
        "backups": items,
        "scheduler": {
            "running": _scheduler_running,
            "last_run_at": effective_last_run,
            "interval_hours": BACKUP_INTERVAL_HOURS,
            "keep_count": DEFAULT_KEEP_COUNT,
        },
    }


def restore_backup(filename: str) -> Dict[str, Any]:
    """Safely restore allowlisted user JSON files & SQLite DB from a backup archive.

    Always takes a ``pre-restore`` safety snapshot first, strictly validates archive
    members (preventing tar-slip & secret overwrites), restores JSON files atomically,
    and restores ``novanas_core.db`` via online ``sqlite3.Connection.backup()``.
    """
    clean_name = os.path.basename(str(filename or "").strip())
    if not clean_name or not _BACKUP_FILE_RE.match(clean_name):
        raise ValueError("无效的备份文件名")

    backup_dir = get_backup_dir()
    archive_path = os.path.realpath(os.path.join(backup_dir, clean_name))
    real_backup_dir = os.path.realpath(backup_dir)
    if not archive_path.startswith(real_backup_dir + os.sep) or not os.path.isfile(archive_path):
        raise FileNotFoundError(f"备份文件不存在: {clean_name}")

    allow_json = frozenset(BACKUP_JSON_FILES)
    data_dir = get_data_dir()
    os.makedirs(data_dir, exist_ok=True)
    restored_files: List[str] = []

    # Stage on the destination filesystem before the safety snapshot can prune the source.
    with _backup_lock, tempfile.TemporaryDirectory(dir=data_dir, prefix=".restore-") as work_dir:
        staged = {}
        manifest = None
        with gzip.open(archive_path, "rb") as stream:
            with tarfile.open(fileobj=stream, mode="r:") as tf:
                for m in tf:
                    if not m.isfile():
                        continue
                    arc = m.name.removeprefix("./")
                    if arc == "manifest.json":
                        with tf.extractfile(m) as src:
                            manifest = json.load(src)
                        continue
                    if arc not in allow_json and arc != SQLITE_DB_FILENAME and not GAME_DATA.fullmatch(arc):
                        continue
                    if arc in staged or not m.size:
                        raise ValueError(f"备份中存在重复或空文件: {arc}")
                    extracted = os.path.join(work_dir, arc)
                    if GAME_DATA.fullmatch(arc):
                        dest = os.path.join(get_nas_root(), arc)
                        if os.path.realpath(dest) != dest or m.size > 48 * 1024 * 1024:
                            raise ValueError('游戏备份路径或大小无效')
                        os.makedirs(os.path.dirname(extracted), exist_ok=True)
                    with tf.extractfile(m) as src_f, open(extracted, "xb") as out_f:
                        os.chmod(extracted, 0o600)
                        while True:
                            chunk = src_f.read(65536)
                            if not chunk:
                                break
                            out_f.write(chunk)

                    staged[arc] = extracted
                    if arc in allow_json or arc == "Games/.games_meta.json":
                        with open(extracted, "rb") as vf:
                            json.load(vf)
            # tar stops at its end marker; drain gzip to verify the CRC and trailer.
            while stream.read(65536):
                pass
        if not staged:
            raise ValueError("备份中没有可恢复的数据")
        if manifest is not None:
            names = [item['name'] for item in manifest['files']]
            if len(names) != manifest['files_count'] or sorted(names) != sorted(staged):
                raise ValueError("备份内容与清单不一致")
        db_path = staged.pop(SQLITE_DB_FILENAME, None)
        if db_path:
            with closing(sqlite3.connect(db_path, timeout=10.0)) as conn:
                if conn.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise ValueError("备份中的 SQLite 数据库校验未通过")

        safety_backup = run_backup(reason="pre-restore")
        if db_path:
            dest_db = os.path.join(data_dir, SQLITE_DB_FILENAME)
            with closing(sqlite3.connect(db_path)) as src, closing(sqlite3.connect(dest_db, timeout=15.0)) as dst:
                src.backup(dst)
            os.chmod(dest_db, 0o600)
            restored_files.append(SQLITE_DB_FILENAME)
        for arc, extracted in staged.items():
            if GAME_DATA.fullmatch(arc):
                from ..services import domain
                fun = domain.fun_features()
                dest = os.path.join(get_nas_root(), arc)
                folder = os.path.dirname(dest)
                os.makedirs(folder, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
                    try:
                        with open(extracted, 'rb') as src:
                            shutil.copyfileobj(src, tmp)
                        tmp.close()
                        with fun._games_lock:
                            os.replace(tmp.name, dest)
                            fun.invalidate_games_cache()
                    finally:
                        if os.path.exists(tmp.name):
                            os.unlink(tmp.name)
            else:
                os.replace(extracted, os.path.join(data_dir, arc))
            restored_files.append(arc)

    # Best-effort FTS5 search index resync
    try:
        from ..core import db as _db
        _db.sync_search_index(force=True)
    except Exception:
        pass

    return {
        "ok": True,
        "filename": clean_name,
        "restored_count": len(restored_files),
        "restored_files": restored_files,
        "safety_backup": safety_backup.get("filename"),
    }


def _maybe_run_daily_backup() -> Optional[Dict[str, Any]]:
    """Run a daily backup only if no archive exists or newest archive is >= 24h old."""
    age_sec, _ = get_latest_backup_age_seconds()
    if age_sec is None or age_sec >= BACKUP_INTERVAL_HOURS * 3600.0:
        return run_backup(reason="daily")
    return None


def start_backup_scheduler(
    *,
    initial_delay: float = _INITIAL_DELAY_SECONDS,
    check_interval: float = _CHECK_INTERVAL_SECONDS,
) -> bool:
    """Start the single lightweight daily backup daemon thread (idempotent)."""
    global _scheduler_thread, _scheduler_running
    with _scheduler_lock:
        if _scheduler_thread is not None and _scheduler_thread.is_alive():
            _scheduler_running = True
            return False
        _scheduler_stop.clear()
        _scheduler_running = True

        def _worker():
            global _scheduler_running
            try:
                if initial_delay > 0 and _scheduler_stop.wait(initial_delay):
                    return
                while not _scheduler_stop.is_set():
                    try:
                        _maybe_run_daily_backup()
                    except Exception:
                        pass
                    if _scheduler_stop.wait(max(1.0, float(check_interval))):
                        break
            finally:
                _scheduler_running = False

        _scheduler_thread = threading.Thread(
            target=_worker,
            name="novanas-backup-scheduler",
            daemon=True,
        )
        _scheduler_thread.start()
        return True


def stop_backup_scheduler(timeout: float = 2.0) -> None:
    """Signal the backup scheduler daemon to stop (primarily for tests/clean shutdown)."""
    global _scheduler_thread, _scheduler_running
    with _scheduler_lock:
        _scheduler_stop.set()
        t = _scheduler_thread
        _scheduler_thread = None
        _scheduler_running = False
    if t is not None and t.is_alive():
        t.join(timeout=timeout)
