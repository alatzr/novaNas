"""Pure-stdlib SQLite WAL companion store: memo revision history & FTS5/LIKE global search."""

import json
import os
import re
import sqlite3
import threading
import time
from collections import deque
from typing import Any, Dict, List, Optional, Tuple

from . import config as _config

_MAX_REVISIONS_PER_MEMO = 30
_FILE_WALK_MAX_DEPTH = 4
_FILE_WALK_MAX_ENTRIES = 1500
_FILE_CACHE_TTL = 30.0

_db_lock = threading.RLock()
_local = threading.local()
_initialized_paths: Dict[str, Dict[str, Any]] = {}
_last_sync_sig: Dict[str, Tuple[Any, ...]] = {}

_file_cache_lock = threading.Lock()
_file_scan_lock = threading.Lock()
_file_generation = 0
_file_cache: Dict[str, Tuple[float, int, List[Dict[str, Any]]]] = {}

# Built-in NovaNAS apps & quick actions catalog for instant Command Palette search.
_BUILTIN_APPS: Tuple[Dict[str, Any], ...] = (
    {
        "id": "app_home",
        "title": "概览",
        "subtitle": "系统仪表盘 · 实时状态与快捷入口",
        "page": "home",
        "keywords": "home overview dashboard 首页 仪表盘 系统状态 概览",
    },
    {
        "id": "app_files",
        "title": "文件管理",
        "subtitle": "浏览、上传、预览与管理 NAS 文件",
        "page": "files",
        "keywords": "files explorer storage 网盘 文件 浏览 上传 下载",
    },
    {
        "id": "app_memo",
        "title": "备忘录",
        "subtitle": "Memos Pro · Markdown / 富文本 / 白板 / 实时协作",
        "page": "memo",
        "keywords": "memo memos notes markdown 备忘录 笔记 文档 白板",
    },
    {
        "id": "app_music",
        "title": "音乐",
        "subtitle": "本地无损音乐库与网易云音乐",
        "page": "music",
        "keywords": "music audio ncm 音乐 歌曲 网易云 播放器",
    },
    {
        "id": "app_ai",
        "title": "AI 助手",
        "subtitle": "内置智能助理 · 工具调用与定时任务",
        "page": "ai",
        "keywords": "ai assistant agent chat 人工智能 助手 对话",
    },
    {
        "id": "app_pc",
        "title": "我的电脑",
        "subtitle": "远程桌面 RDP · 电源控制 · 实时遥测 · WOL 唤醒",
        "page": "pc",
        "keywords": "pc computer desktop rdp wol 电脑 远程桌面 唤醒 关机",
    },
    {
        "id": "app_imgstudio",
        "title": "图片工坊",
        "subtitle": "格式转换、压缩、裁剪与水印处理",
        "page": "imgstudio",
        "keywords": "image photo studio 图片工坊 修图 压缩 转换 水印",
    },
    {
        "id": "app_media",
        "title": "影音",
        "subtitle": "本地视频影院与在线转码播放",
        "page": "media",
        "keywords": "media video movie cinema 影音 视频 电影 播放",
    },
    {
        "id": "app_comics",
        "title": "漫站",
        "subtitle": "本地与在线漫画阅读器",
        "page": "comics",
        "keywords": "comics manga pica jm 漫站 漫画 阅读",
    },
    {
        "id": "app_books",
        "title": "私人书房",
        "subtitle": "EPUB / PDF / MOBI / TXT 沉浸式电子书阅读器",
        "page": "books",
        "keywords": "books ebook reader epub pdf mobi txt 私人书房 电子书 阅读 书架",
    },
    {
        "id": "app_anime",
        "title": "番剧",
        "subtitle": "追番与剧集聚合",
        "page": "anime",
        "keywords": "anime bangumi drama 番剧 动漫 追番",
    },
    {
        "id": "app_fitness",
        "title": "健身",
        "subtitle": "训练打卡、体重与运动记录",
        "page": "fitness",
        "keywords": "fitness workout gym health 健身 锻炼 运动 打卡",
    },
    {
        "id": "app_bills",
        "title": "账单",
        "subtitle": "日常收支记账、预算分析与 AI 记账",
        "page": "bills",
        "keywords": "bills finance expense money 账单 记账 消费 预算",
    },
    {
        "id": "app_pets",
        "title": "萌宠管家",
        "subtitle": "CATLINK 自动喂粮机 · 宠有引力饮水机 2S 远程监控与喂食",
        "page": "pets",
        "keywords": "pets cat catlink petgravity feeder fountain 萌宠 猫咪 喂粮 饮水机 宠有引力",
    },
    {
        "id": "app_privacy",
        "title": "密码库",
        "subtitle": "AES-256-GCM 加密保险箱 · 局域网扫描 · 测速",
        "page": "privacy",
        "keywords": "privacy vault password totp lan speedtest 密码库 隐私 保险箱 测速 局域网",
    },
    {
        "id": "app_iptv",
        "title": "电视直播",
        "subtitle": "IPTV 频道与电视源播放",
        "page": "iptv",
        "keywords": "iptv tv live 电视 直播 频道",
    },
    {
        "id": "app_hot",
        "title": "热榜",
        "subtitle": "B站 / 微博 / 抖音 / GitHub / HN 全网热榜",
        "page": "hot",
        "keywords": "hot trends news 热榜 热搜 资讯",
    },
    {
        "id": "app_ytdlp",
        "title": "视频下载",
        "subtitle": "yt-dlp 多站点音视频离线下载",
        "page": "ytdlp",
        "keywords": "ytdlp download youtube bilibili 视频下载 离线下载",
    },
    {
        "id": "app_games",
        "title": "游戏",
        "subtitle": "休闲小游戏合集",
        "page": "games",
        "keywords": "games play 游戏 小游戏",
    },
    {
        "id": "app_connect",
        "title": "远程连接",
        "subtitle": "外网隧道、访问地址与客户端连接指引",
        "page": "connect",
        "keywords": "connect tunnel wan url 远程连接 隧道 外网",
    },
    {
        "id": "app_settings",
        "title": "设置",
        "subtitle": "账号安全、服务管理、壁纸与系统配置",
        "page": "settings",
        "keywords": "settings config system 设置 配置 系统 密码 服务",
    },
    {
        "id": "app_proxy",
        "title": "代理中心",
        "subtitle": "内置 Mihomo 代理节点切换、测速与订阅更新",
        "page": "settings",
        "action": "open_proxy",
        "keywords": "proxy mihomo clash vpn 代理中心 代理 节点 订阅 测速",
    },
    {
        "id": "app_rootctl",
        "title": "Root 硬件",
        "subtitle": "旁路供电、温控、电池保护与硬件守护",
        "page": "settings",
        "action": "open_rootctl",
        "keywords": "rootctl root hardware battery bypass Root 硬件 旁路供电 电池 温控",
    },
    {
        "id": "action_diagnostics",
        "title": "系统自检",
        "subtitle": "一键检测本地 DNS、Mihomo、磁盘、电池与 SQLite 状态",
        "action": "open_diag",
        "keywords": "diagnostics health check dns sqlite 系统自检 健康检查 诊断 自检",
    },
)


def _get_data_dir() -> str:
    env_dir = os.environ.get("NOVANAS_DATA_DIR")
    if env_dir:
        return os.path.realpath(env_dir)
    return _config.DATA_DIR


def _get_nas_root() -> str:
    env_root = os.environ.get("NOVANAS_ROOT")
    if env_root:
        return os.path.realpath(env_root)
    return _config.NAS_ROOT


def _get_db_path() -> str:
    return os.path.join(_get_data_dir(), "novanas_core.db")


def _make_preview(text: str, max_len: int = 120) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(s) <= max_len:
        return s
    return s[: max_len - 1].rstrip() + "…"


def _format_size(n: int) -> str:
    size = float(max(0, int(n or 0)))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024.0 or unit == "TB":
            return f"{int(size)} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024.0
    return f"{size:.1f} TB"


def _ensure_schema_locked(conn: sqlite3.Connection, db_path: str) -> Dict[str, Any]:
    # Enable WAL & concurrency pragmas
    jm_row = conn.execute("PRAGMA journal_mode=WAL").fetchone()
    wal_mode = bool(jm_row and str(jm_row[0]).lower() == "wal")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA temp_store=MEMORY")

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS memo_revisions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            memo_id TEXT NOT NULL,
            rev INTEGER NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            kind TEXT DEFAULT 'md',
            author TEXT DEFAULT 'owner',
            created_at INTEGER NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_memo_revisions_memo_time
        ON memo_revisions(memo_id, created_at DESC, id DESC)
        """
    )

    # Check if search_index already exists; create FTS5 virtual table or graceful LIKE fallback
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'search_index'"
    ).fetchone()
    if row is not None:
        fts5_ok = "fts5" in str(row[0] or "").lower()
    else:
        try:
            conn.execute(
                """
                CREATE VIRTUAL TABLE search_index USING fts5(
                    doc_id UNINDEXED,
                    scope UNINDEXED,
                    title,
                    body,
                    meta_json UNINDEXED,
                    updated_at UNINDEXED,
                    tokenize='unicode61'
                )
                """
            )
            fts5_ok = True
        except sqlite3.OperationalError:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS search_index (
                    doc_id TEXT NOT NULL,
                    scope TEXT NOT NULL,
                    title TEXT NOT NULL,
                    body TEXT NOT NULL,
                    meta_json TEXT DEFAULT '{}',
                    updated_at INTEGER DEFAULT 0,
                    PRIMARY KEY (scope, doc_id)
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_search_scope ON search_index(scope)"
            )
            fts5_ok = False

    conn.commit()
    try:
        os.chmod(db_path, 0o600)
    except OSError:
        pass

    meta = {"wal_mode": wal_mode, "fts5": fts5_ok}
    _initialized_paths[db_path] = meta
    return meta


def _get_conn() -> Tuple[sqlite3.Connection, str, Dict[str, Any]]:
    db_path = _get_db_path()
    os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
    conn = getattr(_local, "conn", None)
    cur_path = getattr(_local, "db_path", None)
    if conn is not None and cur_path != db_path:
        try:
            conn.close()
        except Exception:
            pass
        conn = None
        _local.conn = None
        _local.db_path = None

    if conn is None:
        conn = sqlite3.connect(db_path, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=5000")
        conn.execute("PRAGMA synchronous=NORMAL")
        _local.conn = conn
        _local.db_path = db_path

    meta = _initialized_paths.get(db_path)
    if meta is None:
        with _db_lock:
            meta = _initialized_paths.get(db_path)
            if meta is None:
                meta = _ensure_schema_locked(conn, db_path)
    return conn, db_path, meta


def close_thread_conn() -> None:
    """Close current thread's cached SQLite connection (useful in tests)."""
    conn = getattr(_local, "conn", None)
    if conn is not None:
        try:
            conn.close()
        except Exception:
            pass
        _local.conn = None
        _local.db_path = None


def init_db() -> Dict[str, Any]:
    """Ensure SQLite database, WAL mode, revision table, and search index exist."""
    with _db_lock:
        conn, db_path, _ = _get_conn()
        _ensure_schema_locked(conn, db_path)
    return get_db_status()


# ============================================================
# Memo Version History (memo_revisions)
# ============================================================

def record_memo_revision(
    memo_id: str,
    rev: int,
    title: str,
    content: str,
    kind: str = "md",
    author: str = "owner",
) -> Optional[Dict[str, Any]]:
    """Record a memo snapshot, deduplicating unchanged latest revisions and pruning to 30."""
    mid = str(memo_id or "").strip()
    if not mid:
        return None
    title_s = str(title or "")
    content_s = str(content or "")
    kind_s = str(kind or "md").strip().lower() or "md"
    author_s = str(author or "owner").strip()[:32] or "owner"
    try:
        rev_num = int(rev or 0)
    except (TypeError, ValueError):
        rev_num = 0
    now = int(time.time())

    with _db_lock:
        conn, _, _ = _get_conn()
        latest = conn.execute(
            """
            SELECT id, memo_id, rev, title, content, kind, author, created_at
            FROM memo_revisions
            WHERE memo_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (mid,),
        ).fetchone()

        if latest is not None and latest["title"] == title_s and latest["content"] == content_s:
            return {
                "id": int(latest["id"]),
                "memo_id": latest["memo_id"],
                "rev": int(latest["rev"]),
                "title": latest["title"],
                "kind": latest["kind"] or "md",
                "author": latest["author"] or "owner",
                "created_at": int(latest["created_at"]),
                "deduplicated": True,
            }

        cur = conn.execute(
            """
            INSERT INTO memo_revisions (memo_id, rev, title, content, kind, author, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (mid, rev_num, title_s, content_s, kind_s, author_s, now),
        )
        new_id = int(cur.lastrowid)

        # Keep at most _MAX_REVISIONS_PER_MEMO recent revisions per memo
        conn.execute(
            """
            DELETE FROM memo_revisions
            WHERE memo_id = ?
              AND id NOT IN (
                  SELECT id FROM memo_revisions
                  WHERE memo_id = ?
                  ORDER BY created_at DESC, id DESC
                  LIMIT ?
              )
            """,
            (mid, mid, _MAX_REVISIONS_PER_MEMO),
        )
        conn.commit()
        return {
            "id": new_id,
            "memo_id": mid,
            "rev": rev_num,
            "title": title_s,
            "kind": kind_s,
            "author": author_s,
            "created_at": now,
            "deduplicated": False,
        }


def list_memo_revisions(memo_id: str, limit: int = 25) -> List[Dict[str, Any]]:
    """Return recent revision summaries for a memo (newest first)."""
    mid = str(memo_id or "").strip()
    if not mid:
        return []
    lim = max(1, min(100, int(limit or 25)))
    conn, _, _ = _get_conn()
    rows = conn.execute(
        """
        SELECT id, memo_id, rev, title, content, kind, author, created_at
        FROM memo_revisions
        WHERE memo_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """,
        (mid, lim),
    ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "memo_id": r["memo_id"],
            "rev": int(r["rev"]),
            "title": r["title"],
            "preview": _make_preview(r["content"], 120),
            "char_count": len(r["content"] or ""),
            "author": r["author"] or "owner",
            "created_at": int(r["created_at"]),
        }
        for r in rows
    ]


def get_memo_revision(memo_id: str, revision_id: int) -> Optional[Dict[str, Any]]:
    """Return full revision payload for a specific memo and revision id."""
    mid = str(memo_id or "").strip()
    if not mid:
        return None
    try:
        rid = int(revision_id)
    except (TypeError, ValueError):
        return None
    conn, _, _ = _get_conn()
    r = conn.execute(
        """
        SELECT id, memo_id, rev, title, content, kind, author, created_at
        FROM memo_revisions
        WHERE memo_id = ? AND id = ?
        LIMIT 1
        """,
        (mid, rid),
    ).fetchone()
    if r is None:
        return None
    return {
        "id": int(r["id"]),
        "memo_id": r["memo_id"],
        "rev": int(r["rev"]),
        "title": r["title"],
        "content": r["content"],
        "kind": r["kind"] or "md",
        "author": r["author"] or "owner",
        "created_at": int(r["created_at"]),
    }


# ============================================================
# Search Index Synchronization (Memos, Bills, Notes)
# ============================================================

def _file_sig(path: str) -> Tuple[bool, int, int]:
    try:
        st = os.stat(path)
        return (True, st.st_mtime_ns, st.st_size)
    except OSError:
        return (False, 0, 0)


def _source_signature(data_dir: str) -> Tuple[Any, ...]:
    return (
        _file_sig(os.path.join(data_dir, "memos_data.json")),
        _file_sig(os.path.join(data_dir, "bills_data.json")),
        _file_sig(os.path.join(data_dir, "notes.json")),
        _file_sig(os.path.join(data_dir, "life_notes.json")),
    )


def _read_json_safe(path: str, default: Any) -> Any:
    if not os.path.isfile(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _memo_to_search_row(m: Dict[str, Any]) -> Optional[Tuple[str, str, str, str, str, int]]:
    if not isinstance(m, dict) or m.get("trashed"):
        return None
    mid = str(m.get("id") or "").strip()
    if not mid:
        return None
    title = str(m.get("title") or "无标题备忘录")
    content = str(m.get("content") or "")
    folder = str(m.get("folder") or "")
    tags = [str(t) for t in (m.get("tags") or []) if str(t).strip()]
    tags_str = " ".join(tags)
    body = f"{folder} {tags_str}\n{content}".strip()
    meta = {
        "folder": folder,
        "tags": tags,
        "pinned": bool(m.get("pinned")),
        "kind": m.get("kind") or "doc",
        "preview": _make_preview(content, 100),
        "page": "memo",
    }
    updated_at = int(m.get("updated_at") or m.get("created_at") or 0)
    return (mid, "memos", title, body, json.dumps(meta, ensure_ascii=False), updated_at)


def _collect_index_rows(data_dir: str) -> List[Tuple[str, str, str, str, str, int]]:
    rows: List[Tuple[str, str, str, str, str, int]] = []

    # 1. Memos (prefer direct JSON if present, fallback to life_tools.list_memos)
    memos_list: List[Dict[str, Any]] = []
    memos_path = os.path.join(data_dir, "memos_data.json")
    if os.path.isfile(memos_path):
        raw = _read_json_safe(memos_path, {})
        if isinstance(raw, dict) and isinstance(raw.get("memos"), list):
            memos_list = raw["memos"]
    else:
        try:
            from ..services import domain
            res = domain.life_tools().list_memos(data_dir)
            if isinstance(res, dict) and isinstance(res.get("memos"), list):
                memos_list = res["memos"]
        except Exception:
            memos_list = []

    for m in memos_list:
        row = _memo_to_search_row(m)
        if row is not None:
            rows.append(row)

    # 2. Bills (bills_data.json)
    bills_raw = _read_json_safe(os.path.join(data_dir, "bills_data.json"), {})
    if isinstance(bills_raw, dict) and isinstance(bills_raw.get("records"), list):
        for idx, rec in enumerate(bills_raw["records"]):
            if not isinstance(rec, dict):
                continue
            bid = str(rec.get("id") or f"bill_{idx}").strip()
            cat = str(rec.get("category") or "其他")
            note = str(rec.get("note") or "")
            date_s = str(rec.get("date") or "")
            btype = str(rec.get("type") or "expense")
            try:
                amt = float(rec.get("amount") or 0)
            except (TypeError, ValueError):
                amt = 0.0
            sign = "+" if btype == "income" else "-"
            title = f"{cat} {sign}¥{amt:g}" + (f" · {note}" if note else "")
            body = f"{date_s} {cat} {note} {btype} ¥{amt:g}".strip()
            meta = {
                "date": date_s,
                "category": cat,
                "amount": amt,
                "type": btype,
                "note": note,
                "page": "bills",
            }
            updated_at = int(rec.get("created") or 0)
            rows.append((bid, "bills", title, body, json.dumps(meta, ensure_ascii=False), updated_at))

    # 3. Notes (notes.json + optional life_notes.json)
    for fname in ("notes.json", "life_notes.json"):
        raw = _read_json_safe(os.path.join(data_dir, fname), None)
        if raw is None:
            continue
        items = raw.get("notes", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        for idx, n in enumerate(items):
            if not isinstance(n, dict):
                continue
            nid = str(n.get("id") or f"{fname}_{idx}").strip()
            text = str(n.get("text") or n.get("content") or n.get("filename") or "").strip()
            title = str(n.get("title") or _make_preview(text, 60) or "便签").strip()
            if not title and not text:
                continue
            meta = {
                "source": fname,
                "preview": _make_preview(text, 100),
                "page": "home",
            }
            updated_at = int(n.get("updated_at") or n.get("created") or 0)
            rows.append((nid, "notes", title, text, json.dumps(meta, ensure_ascii=False), updated_at))

    return rows


def sync_search_index(force: bool = False) -> int:
    """Sync non-deleted memos, bills, and notes from JSON files into SQLite search_index."""
    data_dir = _get_data_dir()
    with _db_lock:
        conn, db_path, _ = _get_conn()
        sig = _source_signature(data_dir)
        if not force and _last_sync_sig.get(db_path) == sig:
            row = conn.execute("SELECT COUNT(*) FROM search_index").fetchone()
            if row and int(row[0]) > 0:
                return int(row[0])

        rows = _collect_index_rows(data_dir)
        conn.execute("DELETE FROM search_index")
        if rows:
            conn.executemany(
                """
                INSERT INTO search_index (doc_id, scope, title, body, meta_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
        conn.commit()
        _last_sync_sig[db_path] = sig
        return len(rows)


def upsert_search_doc(
    doc_id: str,
    scope: str,
    title: str,
    body: str,
    meta: Optional[Dict[str, Any]] = None,
    updated_at: Optional[int] = None,
) -> None:
    """Incrementally insert or replace a single document in search_index."""
    did = str(doc_id or "").strip()
    sc = str(scope or "").strip().lower()
    if not did or not sc:
        return
    ts = int(updated_at if updated_at is not None else time.time())
    meta_s = json.dumps(meta or {}, ensure_ascii=False)
    with _db_lock:
        conn, db_path, _ = _get_conn()
        if db_path not in _last_sync_sig:
            sync_search_index(force=False)
        conn.execute(
            "DELETE FROM search_index WHERE scope = ? AND doc_id = ?",
            (sc, did),
        )
        conn.execute(
            """
            INSERT INTO search_index (doc_id, scope, title, body, meta_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (did, sc, str(title or ""), str(body or ""), meta_s, ts),
        )
        conn.commit()
        _last_sync_sig[db_path] = _source_signature(_get_data_dir())


def delete_search_doc(doc_id: str, scope: str) -> None:
    """Remove a single document from search_index."""
    did = str(doc_id or "").strip()
    sc = str(scope or "").strip().lower()
    if not did or not sc:
        return
    with _db_lock:
        conn, db_path, _ = _get_conn()
        conn.execute(
            "DELETE FROM search_index WHERE scope = ? AND doc_id = ?",
            (sc, did),
        )
        conn.commit()
        if db_path in _last_sync_sig:
            _last_sync_sig[db_path] = _source_signature(_get_data_dir())


def upsert_memo_in_search(memo: Optional[Dict[str, Any]]) -> None:
    """Incrementally sync a single memo dict into search_index (deletes if trashed)."""
    if not isinstance(memo, dict):
        return
    mid = str(memo.get("id") or "").strip()
    if not mid:
        return
    if memo.get("trashed"):
        delete_search_doc(mid, "memos")
        return
    row = _memo_to_search_row(memo)
    if row is None:
        return
    doc_id, scope, title, body, meta_json, updated_at = row
    upsert_search_doc(doc_id, scope, title, body, json.loads(meta_json), updated_at)


def invalidate_search_cache() -> None:
    """Mark search index signature stale so next query re-syncs modified JSON files."""
    with _db_lock:
        _last_sync_sig.pop(_get_db_path(), None)


# ============================================================
# Fast Cached NAS File Walk (depth <= 4, entries <= 1500, TTL 30s)
# ============================================================

def file_generation():
    with _file_cache_lock:
        return _file_generation


def invalidate_file_cache():
    global _file_generation
    with _file_cache_lock:
        _file_generation += 1
        _file_cache.clear()


def _walk_nas_files_cached(nas_root: str) -> List[Dict[str, Any]]:
    if not nas_root or not os.path.isdir(nas_root):
        return []
    # Serialize cold scans without blocking file operations during directory I/O.
    with _file_scan_lock:
        try:
            root_mtime = os.stat(nas_root).st_mtime_ns
        except OSError:
            return []
        with _file_cache_lock:
            generation = _file_generation
            cached = _file_cache.get(nas_root)
            if cached is not None:
                ts, cached_mtime, items = cached
                if time.monotonic() - ts < _FILE_CACHE_TTL and cached_mtime == root_mtime:
                    return items
        entries = _scan_nas_files(nas_root)
        with _file_cache_lock:
            if generation == _file_generation:
                _file_cache[nas_root] = (time.monotonic(), root_mtime, entries)
        return entries


def _scan_nas_files(nas_root: str) -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    queue = deque([(nas_root, "", 0)])
    real_root = os.path.realpath(nas_root)

    while queue and len(entries) < _FILE_WALK_MAX_ENTRIES:
        cur_abs, cur_rel, depth = queue.popleft()
        if depth >= _FILE_WALK_MAX_DEPTH:
            continue
        try:
            with os.scandir(cur_abs) as it:
                for de in it:
                    if len(entries) >= _FILE_WALK_MAX_ENTRIES:
                        break
                    name = de.name
                    if not name or name.startswith("."):
                        continue
                    try:
                        is_dir = de.is_dir(follow_symlinks=False)
                        st = de.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    rel_path = f"{cur_rel}/{name}" if cur_rel else f"/{name}"
                    entries.append(
                        {
                            "name": name,
                            "name_lower": name.lower(),
                            "rel_path": rel_path,
                            "rel_lower": rel_path.lower(),
                            "parent": cur_rel or "/",
                            "is_dir": is_dir,
                            "size": 0 if is_dir else int(st.st_size),
                            "mtime": int(st.st_mtime),
                        }
                    )
                    if is_dir and (depth + 1) < _FILE_WALK_MAX_DEPTH:
                        child_real = os.path.realpath(de.path)
                        if child_real == real_root or child_real.startswith(real_root + os.sep):
                            queue.append((de.path, rel_path, depth + 1))
        except OSError:
            continue

    return entries


# ============================================================
# Ranked Global Search
# ============================================================

def _build_fts5_query(query: str) -> str:
    tokens = re.findall(r"[\w\u4e00-\u9fa5]+", query)
    parts = []
    for tok in tokens[:8]:
        safe = tok.replace('"', "")
        if safe:
            parts.append(f'"{safe}"*')
    return " ".join(parts)


def _score_text_match(q_lower: str, title: str, body: str = "") -> float:
    t_lower = (title or "").lower()
    b_lower = (body or "").lower()
    score = 0.0
    if not q_lower:
        return 10.0
    if t_lower == q_lower:
        score += 120.0
    elif t_lower.startswith(q_lower):
        score += 92.0
    elif q_lower in t_lower:
        score += 72.0
    if b_lower and q_lower in b_lower:
        score += 36.0
    # Multi-term partial coverage bonus
    terms = [t for t in q_lower.split() if t]
    if len(terms) > 1:
        hit_t = sum(1 for t in terms if t in t_lower)
        hit_b = sum(1 for t in terms if t in b_lower)
        score += (hit_t / len(terms)) * 45.0 + (hit_b / len(terms)) * 22.0
    return score


def _search_apps(q_lower: str, limit: int) -> List[Dict[str, Any]]:
    hits: List[Dict[str, Any]] = []
    for idx, app in enumerate(_BUILTIN_APPS):
        title = app["title"]
        subtitle = app["subtitle"]
        kw = app["keywords"]
        if not q_lower:
            score = max(1.0, 50.0 - idx)
        else:
            score = _score_text_match(q_lower, title, f"{subtitle} {kw}")
            if score <= 0:
                continue
        item: Dict[str, Any] = {
            "scope": "apps",
            "id": app["id"],
            "title": title,
            "subtitle": subtitle,
            "score": round(score, 2),
        }
        if app.get("page"):
            item["page"] = app["page"]
        if app.get("action"):
            item["action"] = app["action"]
        hits.append(item)
    hits.sort(key=lambda x: x["score"], reverse=True)
    return hits[:limit]


def _search_files(q_lower: str, limit: int) -> List[Dict[str, Any]]:
    if not q_lower:
        return []
    entries = _walk_nas_files_cached(_get_nas_root())
    hits: List[Dict[str, Any]] = []
    terms = [t for t in q_lower.split() if t]

    for e in entries:
        name_l = e["name_lower"]
        rel_l = e["rel_lower"]
        if q_lower in name_l:
            score = 100.0 if name_l == q_lower else (82.0 if name_l.startswith(q_lower) else 65.0)
        elif q_lower in rel_l:
            score = 42.0
        elif len(terms) > 1 and all(t in rel_l for t in terms):
            score = 48.0
        else:
            continue
        if e["is_dir"]:
            score += 4.0
        subtitle = f"文件夹 · {e['parent']}" if e["is_dir"] else f"{e['parent']} · {_format_size(e['size'])}"
        hits.append(
            {
                "scope": "files",
                "id": e["rel_path"],
                "title": e["name"],
                "subtitle": subtitle,
                "path": e["rel_path"],
                "is_dir": e["is_dir"],
                "page": "files",
                "score": round(score, 2),
                "updated_at": e["mtime"],
            }
        )
    hits.sort(key=lambda x: (x["score"], x.get("updated_at", 0)), reverse=True)
    return hits[:limit]


def _search_sqlite(
    q: str,
    q_lower: str,
    scopes: Tuple[str, ...],
    limit: int,
) -> List[Dict[str, Any]]:
    if not scopes:
        return []
    sync_search_index(force=False)
    conn, _, meta_info = _get_conn()
    fts5_enabled = bool(meta_info.get("fts5"))
    placeholders = ",".join("?" for _ in scopes)

    seen: Dict[Tuple[str, str], Dict[str, Any]] = {}

    def _add_row(r: sqlite3.Row, fts_bonus: float = 0.0) -> None:
        key = (str(r["scope"]), str(r["doc_id"]))
        title = str(r["title"] or "")
        body = str(r["body"] or "")
        updated_at = int(r["updated_at"] or 0)
        try:
            m = json.loads(r["meta_json"] or "{}")
        except Exception:
            m = {}
        score = _score_text_match(q_lower, title, body) + fts_bonus
        if q_lower and score <= 0:
            score = max(10.0, fts_bonus)
        if key in seen and seen[key]["score"] >= score:
            return

        sc = key[0]
        if sc == "memos":
            folder = m.get("folder") or ""
            preview = m.get("preview") or _make_preview(body, 90)
            subtitle = f"{folder} · {preview}".strip(" ·")
            page = "memo"
        elif sc == "bills":
            subtitle = f"{m.get('date') or ''} · {m.get('category') or ''}".strip(" ·")
            page = "bills"
        else:
            subtitle = m.get("preview") or _make_preview(body, 90)
            page = m.get("page") or "home"

        seen[key] = {
            "scope": sc,
            "id": key[1],
            "title": title,
            "subtitle": subtitle,
            "page": page,
            "score": round(score, 2),
            "updated_at": updated_at,
        }

    if not q_lower:
        rows = conn.execute(
            f"""
            SELECT doc_id, scope, title, body, meta_json, updated_at
            FROM search_index
            WHERE scope IN ({placeholders})
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (*scopes, limit),
        ).fetchall()
        for idx, r in enumerate(rows):
            _add_row(r, fts_bonus=max(0.0, 20.0 - idx * 0.5))
    else:
        # 1. FTS5 fast token/prefix search when available
        if fts5_enabled:
            fts_q = _build_fts5_query(q)
            if fts_q:
                try:
                    rows = conn.execute(
                        f"""
                        SELECT doc_id, scope, title, body, meta_json, updated_at,
                               bm25(search_index) AS rank
                        FROM search_index
                        WHERE search_index MATCH ? AND scope IN ({placeholders})
                        ORDER BY rank
                        LIMIT ?
                        """,
                        (fts_q, *scopes, max(limit * 2, 40)),
                    ).fetchall()
                    for r in rows:
                        # bm25 returns negative or small numbers (smaller = better)
                        rank_val = float(r["rank"]) if r["rank"] is not None else 0.0
                        bonus = 25.0 + min(20.0, max(0.0, -rank_val))
                        _add_row(r, fts_bonus=bonus)
                except sqlite3.OperationalError:
                    pass

        # 2. Substring LIKE pass (ensures 100% recall for CJK 1-2 char substrings & non-FTS5 builds)
        like_pat = f"%{q_lower}%"
        rows = conn.execute(
            f"""
            SELECT doc_id, scope, title, body, meta_json, updated_at
            FROM search_index
            WHERE scope IN ({placeholders})
              AND (LOWER(title) LIKE ? OR LOWER(body) LIKE ?)
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (*scopes, like_pat, like_pat, max(limit * 2, 40)),
        ).fetchall()
        for r in rows:
            _add_row(r, fts_bonus=0.0)

    out = list(seen.values())
    out.sort(key=lambda x: (x["score"], x.get("updated_at", 0)), reverse=True)
    return out[:limit]


def search_all(query: str, scope: str = "all", limit: int = 30) -> Dict[str, Any]:
    """Fast ranked global search across memos, files, bills, notes, and built-in apps."""
    q = str(query or "").strip()
    q_lower = q.lower()
    sc = str(scope or "all").strip().lower()
    if sc not in ("all", "apps", "memos", "files", "bills", "notes"):
        sc = "all"
    lim = max(1, min(100, int(limit or 30)))

    results: List[Dict[str, Any]] = []

    if sc in ("all", "apps"):
        results.extend(_search_apps(q_lower, lim if sc == "apps" else min(lim, 12)))

    sqlite_scopes: Tuple[str, ...]
    if sc == "all":
        sqlite_scopes = ("memos", "bills", "notes")
    elif sc in ("memos", "bills", "notes"):
        sqlite_scopes = (sc,)
    else:
        sqlite_scopes = ()

    if sqlite_scopes:
        results.extend(_search_sqlite(q, q_lower, sqlite_scopes, lim))

    if sc in ("all", "files"):
        results.extend(_search_files(q_lower, lim))

    results.sort(key=lambda x: (x.get("score", 0), x.get("updated_at", 0)), reverse=True)
    trimmed = results[:lim]
    return {
        "ok": True,
        "query": q,
        "scope": sc,
        "total": len(results),
        "results": trimmed,
    }


def get_db_status() -> Dict[str, Any]:
    """Return SQLite health, WAL mode, FTS5 status, file size, and row counts."""
    conn, db_path, meta_info = _get_conn()
    jm_row = conn.execute("PRAGMA journal_mode").fetchone()
    wal_mode = bool(jm_row and str(jm_row[0]).lower() == "wal")
    rev_row = conn.execute("SELECT COUNT(*) FROM memo_revisions").fetchone()
    doc_row = conn.execute("SELECT COUNT(*) FROM search_index").fetchone()
    size_bytes = 0
    for suffix in ("", "-wal", "-shm"):
        p = db_path + suffix
        if os.path.isfile(p):
            try:
                size_bytes += os.path.getsize(p)
            except OSError:
                pass
    return {
        "ok": True,
        "path": db_path,
        "wal_mode": wal_mode,
        "fts5": bool(meta_info.get("fts5")),
        "size_bytes": size_bytes,
        "revision_count": int(rev_row[0]) if rev_row else 0,
        "indexed_docs": int(doc_row[0]) if doc_row else 0,
    }
