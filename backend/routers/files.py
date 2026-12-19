"""File manager, raw/Range/remux/subtitle/thumbnail streaming, upload, and archive routes."""

import hashlib
import json
import math
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
import zipfile

from ..core.auth import make_media_token, verify_media_token
from ..core.config import DATA_DIR, NAS_ROOT, VIDEO_EXTS
from ..core.db import invalidate_file_cache
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import (
    detect_external_sd,
    file_category,
    list_all_dirs,
    safe_nas_path,
    search_nas_files,
    staged_upload,
    to_rel_path,
    unique_dest_path,
)
from ..services import domain, media_service

router = Router()


# ---- Media-token-capable streaming endpoints (auth="custom") ----
@router.get("/api/files/raw", auth="custom")
def files_raw(ctx: RequestContext):
    rel = ctx.q("path", "")
    dl = ctx.q("download", "0") == "1"
    tok = ctx.q("token", "")
    ctx.handler._serve_raw_file(rel, dl, tok)


@router.get("/api/files/remux", auth="custom")
def files_remux(ctx: RequestContext):
    rel = ctx.q("path", "")
    tok = ctx.q("token", "")
    mode = ctx.q("mode", "remux")
    ss = ctx.q("ss", "0")
    ctx.handler._serve_remux_video(rel, tok, mode, ss)


@router.get("/api/files/subtitles", auth="custom")
def files_subtitles(ctx: RequestContext):
    rel = ctx.q("path", "")
    tok = ctx.q("token", "")
    ctx.handler._serve_video_subtitles(rel, tok)


@router.get("/api/files/subtitle", auth="custom")
def files_subtitle(ctx: RequestContext):
    rel = ctx.q("path", "")
    tok = ctx.q("token", "")
    offset = ctx.q("offset", "0")
    ctx.handler._serve_subtitle_vtt(rel, tok, offset)


@router.get("/api/files/thumb", auth="custom")
def files_thumb(ctx: RequestContext):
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
    thumb_path, ctype = media_service.get_or_create_thumb(full)
    if not thumb_path:
        if os.path.splitext(full)[1].lower() in VIDEO_EXTS:
            h.send_error(404)
        else:
            h._serve_raw_file(rel, False, tok)
        return
    etag = f'"{os.path.basename(thumb_path)}"'
    if h.headers.get("If-None-Match") == etag:
        h.send_response(304)
        h.send_header("ETag", etag)
        h.send_header("Cache-Control", "public, max-age=31536000, immutable")
        h.end_headers()
        return
    with open(thumb_path, "rb") as f:
        data = f.read()
    h.send_response(200)
    h.send_header("Content-Type", ctype)
    h.send_header("Content-Length", str(len(data)))
    h.send_header("ETag", etag)
    h.send_header("Cache-Control", "public, max-age=31536000, immutable")
    h.end_headers()
    if h.command != "HEAD":
        h.wfile.write(data)


# ---- Authenticated File Manager endpoints ----
@router.get("/api/files/list")
def files_list(ctx: RequestContext):
    rel = ctx.q("path", "/")
    try:
        full = safe_nas_path(rel)
    except ValueError:
        ctx.send_json({"error": "非法路径"}, 403)
        return
    if not os.path.isdir(full):
        ctx.send_json({"error": "目录不存在"}, 404)
        return
    items = []
    exp_ts = int(time.time()) + 86400
    cur_rel = to_rel_path(full)
    prefix = "/" if cur_rel == "/" else (cur_rel.rstrip("/") + "/")
    with os.scandir(full) as it:
        for entry in it:
            if entry.name.startswith("."):
                continue
            try:
                is_link = entry.is_symlink()
                st = entry.stat()
                is_dir = entry.is_dir()
            except OSError:
                continue
            entry_rel = to_rel_path(entry.path) if is_link else (prefix + entry.name)
            cat = file_category(entry.name, is_dir)
            item = {
                "name": entry.name,
                "path": entry_rel,
                "is_dir": is_dir,
                "category": cat,
                "size": 0 if is_dir else st.st_size,
                "mtime": int(st.st_mtime),
            }
            if not is_dir:
                item["token"] = make_media_token(entry_rel, exp_ts)
            items.append(item)
    items.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
    sd_info = detect_external_sd()
    if cur_rel == "/" and sd_info and not any(x["name"] == "SDCard" for x in items):
        items.insert(0, {
            "name": "SDCard",
            "path": "/SDCard",
            "is_dir": True,
            "category": "folder",
            "size": 0,
            "mtime": int(time.time()),
            "is_sd": True,
            "writable": bool(sd_info.get("writable")),
        })
    ctx.send_json({"path": cur_rel, "items": items, "external_sd": sd_info})


@router.get("/api/files/dirs")
def files_dirs(ctx: RequestContext):
    ctx.send_json({"dirs": list_all_dirs()})


@router.get("/api/files/search")
def files_search(ctx: RequestContext):
    q = ctx.q("q", "")
    ctx.send_json({"items": search_nas_files(q)})


@router.get("/api/files/text")
def files_text_get(ctx: RequestContext):
    rel = ctx.q("path", "")
    try:
        full = safe_nas_path(rel)
        if not os.path.isfile(full):
            ctx.send_json({"error": "文件不存在"}, 404)
            return
        if os.path.getsize(full) > 2 * 1024 * 1024:
            ctx.send_json({"error": "文件超过 2MB，暂不支持在线编辑"}, 400)
            return
        with open(full, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
        ctx.send_json({"path": to_rel_path(full), "name": os.path.basename(full), "content": content})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/text")
def files_text_save(ctx: RequestContext):
    body = ctx.read_json()
    rel = str(body.get("path", ""))
    content = str(body.get("content", ""))
    try:
        full = safe_nas_path(rel)
        if full == NAS_ROOT or os.path.isdir(full):
            ctx.send_json({"error": "非法文件目标"}, 400)
            return
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(full), prefix=".edit-")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(content)
            os.replace(tmp, full)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        invalidate_file_cache()
        ctx.send_json({"ok": True})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/mkdir")
def files_mkdir(ctx: RequestContext):
    body = ctx.read_json()
    name = os.path.basename(str(body.get("name", "")).strip())
    if not name or name in (".", ".."):
        ctx.send_json({"error": "文件夹名称无效"}, 400)
        return
    try:
        parent = safe_nas_path(str(body.get("path", "/")))
        target = os.path.join(parent, name)
        os.makedirs(target, exist_ok=False)
        invalidate_file_cache()
        ctx.send_json({"ok": True})
    except FileExistsError:
        ctx.send_json({"error": "同名文件或文件夹已存在"}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/rename")
def files_rename(ctx: RequestContext):
    body = ctx.read_json()
    new_name = os.path.basename(str(body.get("new_name", "")).strip())
    if not new_name or new_name in (".", ".."):
        ctx.send_json({"error": "新名称无效"}, 400)
        return
    try:
        src = safe_nas_path(str(body.get("path", "")))
        if src == NAS_ROOT:
            ctx.send_json({"error": "不能重命名根目录"}, 400)
            return
        dst = os.path.join(os.path.dirname(src), new_name)
        if os.path.exists(dst):
            ctx.send_json({"error": "目标名称已存在"}, 400)
            return
        os.rename(src, dst)
        invalidate_file_cache()
        ctx.send_json({"ok": True})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/delete")
def files_delete(ctx: RequestContext):
    body = ctx.read_json()
    try:
        target = safe_nas_path(str(body.get("path", "")), allow_root=False)
        if os.path.isdir(target):
            shutil.rmtree(target)
        elif os.path.exists(target):
            os.remove(target)
        invalidate_file_cache()
        ctx.send_json({"ok": True})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/batch_delete")
def files_batch_delete(ctx: RequestContext):
    body = ctx.read_json()
    paths = body.get("paths", [])
    if not isinstance(paths, list) or not paths:
        ctx.send_json({"error": "未选择文件"}, 400)
        return
    deleted = 0
    try:
        targets = [safe_nas_path(str(p), allow_root=False) for p in paths]
        for target in targets:
            if os.path.isdir(target):
                shutil.rmtree(target)
                deleted += 1
            elif os.path.exists(target):
                os.remove(target)
                deleted += 1
            invalidate_file_cache()
        ctx.send_json({"ok": True, "deleted": deleted})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/copy")
def files_copy(ctx: RequestContext):
    body = ctx.read_json()
    paths = body.get("paths", [])
    dest_rel = str(body.get("dest_dir", "/"))
    if not isinstance(paths, list) or not paths:
        ctx.send_json({"error": "未选择要复制的项目"}, 400)
        return
    try:
        dest_dir = safe_nas_path(dest_rel)
        if not os.path.isdir(dest_dir):
            ctx.send_json({"error": "目标文件夹不存在"}, 404)
            return
        copied = 0
        for p in paths:
            src = safe_nas_path(str(p))
            if src == NAS_ROOT or not os.path.exists(src):
                continue
            if os.path.isdir(src) and (dest_dir == src or dest_dir.startswith(src + os.sep)):
                ctx.send_json({"error": f"不能将文件夹 {os.path.basename(src)} 复制到自身子目录"}, 400)
                return
            dst = unique_dest_path(dest_dir, os.path.basename(src))
            if os.path.isdir(src):
                shutil.copytree(src, dst)
            else:
                shutil.copy2(src, dst)
            copied += 1
            invalidate_file_cache()
        ctx.send_json({"ok": True, "copied": copied})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.post("/api/files/move")
def files_move(ctx: RequestContext):
    body = ctx.read_json()
    paths = body.get("paths", [])
    dest_rel = str(body.get("dest_dir", "/"))
    if not isinstance(paths, list) or not paths:
        ctx.send_json({"error": "未选择要移动的项目"}, 400)
        return
    try:
        dest_dir = safe_nas_path(dest_rel)
        if not os.path.isdir(dest_dir):
            ctx.send_json({"error": "目标文件夹不存在"}, 404)
            return
        moved = 0
        for p in paths:
            src = safe_nas_path(str(p))
            if src == NAS_ROOT or not os.path.exists(src):
                continue
            if os.path.dirname(src) == dest_dir:
                continue
            if os.path.isdir(src) and (dest_dir == src or dest_dir.startswith(src + os.sep)):
                ctx.send_json({"error": f"不能将文件夹 {os.path.basename(src)} 移动到自身子目录"}, 400)
                return
            dst = unique_dest_path(dest_dir, os.path.basename(src))
            shutil.move(src, dst)
            moved += 1
            invalidate_file_cache()
        ctx.send_json({"ok": True, "moved": moved})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.post("/api/files/zip_download")
def files_zip_download(ctx: RequestContext):
    h = ctx.handler
    body = ctx.read_json()
    paths = body.get("paths", [])
    if not isinstance(paths, list) or not paths:
        ctx.send_json({"error": "未选择文件"}, 400)
        return
    tmp_zip = os.path.join(DATA_DIR, f".pack_{int(time.time() * 1000)}_{threading.get_ident()}.zip")
    try:
        with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for p in paths:
                full = safe_nas_path(str(p))
                if full == NAS_ROOT or not os.path.exists(full):
                    continue
                base_name = os.path.basename(full)
                if os.path.isfile(full):
                    zf.write(full, arcname=base_name)
                elif os.path.isdir(full):
                    for root, dirs, files in os.walk(full):
                        dirs[:] = [d for d in dirs if not d.startswith(".")]
                        for fn in files:
                            if fn.startswith("."):
                                continue
                            fp = os.path.join(root, fn)
                            arc = os.path.join(base_name, os.path.relpath(fp, full))
                            zf.write(fp, arcname=arc)
        fsize = os.path.getsize(tmp_zip)
        h.send_response(200)
        h.send_header("Content-Type", "application/zip")
        h.send_header("Content-Length", str(fsize))
        h.send_header("Content-Disposition", 'attachment; filename="NovaNAS_Files.zip"')
        h.end_headers()
        headers_sent = True
        with open(tmp_zip, "rb") as f:
            while True:
                chunk = f.read(262144)
                if not chunk:
                    break
                h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    except Exception as e:
        if 'headers_sent' in locals() and headers_sent:
            h.close_connection = True
        else:
            ctx.send_json({"error": str(e)}, 500)
    finally:
        if os.path.exists(tmp_zip):
            try:
                os.remove(tmp_zip)
            except OSError:
                pass


@router.post("/api/files/upload")
def files_upload(ctx: RequestContext):
    h = ctx.handler
    dir_rel = ctx.q("dir", "/")
    raw_name = ctx.q("name", "")
    fname = os.path.basename(raw_name.strip())
    if not fname or fname in (".", ".."):
        ctx.send_json({"error": "文件名无效"}, 400)
        return
    try:
        target_dir = safe_nas_path(dir_rel)
        if not os.path.isdir(target_dir):
            ctx.send_json({"error": "目标目录不存在"}, 404)
            return
        length = int(h.headers.get("Content-Length", "-1"))
        if length < 0:
            ctx.send_json({"error": "缺少 Content-Length"}, 411)
            return
        dst = os.path.join(target_dir, fname)
        with staged_upload(h.rfile, length, target_dir) as tmp:
            os.replace(tmp, dst)
        invalidate_file_cache()
        ctx.send_json({"ok": True, "path": to_rel_path(dst), "size": length})
    except EOFError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


# ---- Resumable Chunked Upload ----
_CHUNK_UPLOAD_ROOT = os.path.join(tempfile.gettempdir(), "novanas_uploads")
_CHUNK_SESSION_TTL = 6 * 3600  # 6 hours
_DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024  # 2 MB
_MAX_CHUNK_SIZE = 32 * 1024 * 1024  # 32 MB
_UPLOAD_ID_RE = re.compile(r"^[0-9a-f]{16,64}$")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_CHUNK_FILE_RE = re.compile(r"^chunk_(\d+)\.part$")


def _cleanup_stale_upload_sessions() -> None:
    """Remove abandoned chunked upload sessions older than 6 hours."""
    if not os.path.isdir(_CHUNK_UPLOAD_ROOT):
        return
    cutoff = time.time() - _CHUNK_SESSION_TTL
    try:
        with os.scandir(_CHUNK_UPLOAD_ROOT) as it:
            for entry in it:
                if not entry.is_dir():
                    continue
                try:
                    meta_p = os.path.join(entry.path, "meta.json")
                    mtime = os.path.getmtime(meta_p) if os.path.isfile(meta_p) else entry.stat().st_mtime
                    if mtime < cutoff:
                        shutil.rmtree(entry.path, ignore_errors=True)
                except OSError:
                    pass
    except OSError:
        pass


def _resolve_upload_session(upload_id: str):
    uid = str(upload_id or "").strip().lower()
    if not _UPLOAD_ID_RE.match(uid):
        return None, None, "无效的 upload_id"
    sdir = os.path.realpath(os.path.join(_CHUNK_UPLOAD_ROOT, uid))
    root = os.path.realpath(_CHUNK_UPLOAD_ROOT)
    if not sdir.startswith(root + os.sep) or not os.path.isdir(sdir):
        return None, None, "上传会话不存在或已过期"
    meta_path = os.path.join(sdir, "meta.json")
    if not os.path.isfile(meta_path):
        return None, None, "上传会话元数据缺失"
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    except Exception:
        return None, None, "上传会话元数据损坏"
    return sdir, meta, None


def _list_uploaded_chunks(session_dir: str):
    indices = []
    try:
        for fn in os.listdir(session_dir):
            mo = _CHUNK_FILE_RE.match(fn)
            if mo:
                indices.append(int(mo.group(1)))
    except OSError:
        pass
    indices.sort()
    return indices


@router.post("/api/files/upload/init")
def files_upload_init(ctx: RequestContext):
    body = ctx.read_json()
    dir_rel = str(body.get("dir", "/") or "/")
    raw_name = str(body.get("filename", "") or "").strip()
    if (
        not raw_name
        or raw_name in (".", "..")
        or "/" in raw_name
        or "\\" in raw_name
        or "\x00" in raw_name
        or os.path.basename(raw_name) != raw_name
    ):
        ctx.send_json({"error": "文件名无效"}, 400)
        return
    try:
        size = int(body.get("size", 0))
    except (TypeError, ValueError):
        ctx.send_json({"error": "文件大小无效"}, 400)
        return
    if size < 0:
        ctx.send_json({"error": "文件大小不能为负"}, 400)
        return
    try:
        raw_cs = body.get("chunk_size")
        chunk_size = int(raw_cs) if raw_cs is not None else _DEFAULT_CHUNK_SIZE
    except (TypeError, ValueError):
        chunk_size = _DEFAULT_CHUNK_SIZE
    if chunk_size < 1 or chunk_size > _MAX_CHUNK_SIZE:
        ctx.send_json({"error": f"分片大小需在 1B ~ {_MAX_CHUNK_SIZE}B 之间"}, 400)
        return

    sha256_expected = str(body.get("sha256") or "").strip().lower()
    if sha256_expected and not _SHA256_RE.match(sha256_expected):
        ctx.send_json({"error": "sha256 格式无效"}, 400)
        return

    try:
        if 'game_folder' in body:
            from ..services import domain
            folder = domain.fun_features().resolve_upload_folder(raw_name, body['game_folder'])
            dir_rel = '/Games/' + folder
            os.makedirs(safe_nas_path(dir_rel), exist_ok=True)
            if os.path.lexists(os.path.join(safe_nas_path(dir_rel), raw_name)):
                return ctx.send_json({'error': '同名游戏已存在，请改名后重试'}, 409)
        target_dir = safe_nas_path(dir_rel)
        if not os.path.isdir(target_dir):
            ctx.send_json({"error": "目标目录不存在"}, 404)
            return
        # Ensure combined target path also stays inside NAS_ROOT / SDCard
        safe_nas_path(os.path.join(to_rel_path(target_dir), raw_name))
    except ValueError as e:
        ctx.send_json({"error": str(e)}, 403)
        return

    os.makedirs(_CHUNK_UPLOAD_ROOT, exist_ok=True)
    _cleanup_stale_upload_sessions()

    upload_id = secrets.token_hex(16)
    session_dir = os.path.join(_CHUNK_UPLOAD_ROOT, upload_id)
    os.makedirs(session_dir, exist_ok=True)
    now = int(time.time())
    meta = {
        "upload_id": upload_id,
        "dir": to_rel_path(target_dir),
        "filename": raw_name,
        "game": "game_folder" in body,
        "game_folder": body.get("game_folder"),
        "size": size,
        "chunk_size": chunk_size,
        "sha256": sha256_expected,
        "created_at": now,
        "updated_at": now,
    }
    meta_tmp = os.path.join(session_dir, "meta.json.tmp")
    meta_dst = os.path.join(session_dir, "meta.json")
    with open(meta_tmp, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False)
    os.replace(meta_tmp, meta_dst)

    ctx.send_json(
        {
            "ok": True,
            "upload_id": upload_id,
            "chunk_size": chunk_size,
            "uploaded_chunks": [],
        }
    )


@router.post("/api/files/upload/chunk")
def files_upload_chunk(ctx: RequestContext):
    h = ctx.handler
    upload_id = ctx.q("upload_id", "")
    idx_raw = ctx.q("index", "")
    try:
        index = int(idx_raw)
        if index < 0 or index > 1_000_000:
            raise ValueError
    except (TypeError, ValueError):
        ctx.send_json({"error": "分片索引 index 无效"}, 400)
        return

    session_dir, meta, err = _resolve_upload_session(upload_id)
    if err:
        ctx.send_json({"error": err}, 404)
        return

    try:
        length = int(h.headers.get("Content-Length", "-1"))
    except ValueError:
        length = -1
    if length < 0:
        ctx.send_json({"error": "缺少 Content-Length"}, 411)
        return
    if length > _MAX_CHUNK_SIZE:
        h.close_connection = True
        ctx.send_json({"error": "分片超过最大限制"}, 413)
        return

    part_path = os.path.join(session_dir, f"chunk_{index:06d}.part")
    tmp_path = os.path.join(session_dir, f".chunk_{index:06d}_{secrets.token_hex(6)}.tmp")
    received = 0
    try:
        with open(tmp_path, "wb") as out:
            remaining = length
            while remaining > 0:
                buf = h.rfile.read(min(262144, remaining))
                if not buf:
                    raise EOFError("分片上传中断，未完整接收")
                out.write(buf)
                received += len(buf)
                remaining -= len(buf)
        os.replace(tmp_path, part_path)
        try:
            os.utime(os.path.join(session_dir, "meta.json"), None)
        except OSError:
            pass
    except EOFError as e:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        ctx.send_json({"error": str(e)}, 400)
        return
    except Exception as e:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        ctx.send_json({"error": str(e)}, 500)
        return

    ctx.send_json({"ok": True, "upload_id": meta["upload_id"], "index": index, "received": received})


@router.get("/api/files/upload/status")
def files_upload_status(ctx: RequestContext):
    upload_id = ctx.q("upload_id", "")
    session_dir, meta, err = _resolve_upload_session(upload_id)
    if err:
        ctx.send_json({"error": err}, 404)
        return
    uploaded = _list_uploaded_chunks(session_dir)
    ctx.send_json(
        {
            "ok": True,
            "upload_id": meta["upload_id"],
            "uploaded_chunks": uploaded,
            "game_folder": meta.get("game_folder"),
            "size": meta.get("size", 0),
            "chunk_size": meta.get("chunk_size", _DEFAULT_CHUNK_SIZE),
            "filename": meta.get("filename", ""),
            "dir": meta.get("dir", "/"),
        }
    )


@router.post("/api/files/upload/complete")
def files_upload_complete(ctx: RequestContext):
    body = ctx.read_json()
    upload_id = str(body.get("upload_id") or "")
    session_dir, meta, err = _resolve_upload_session(upload_id)
    if err:
        ctx.send_json({"error": err}, 404)
        return

    raw_total = body.get("total_chunks")
    if raw_total is None:
        sz = int(meta.get("size", 0) or 0)
        cs = max(1, int(meta.get("chunk_size", _DEFAULT_CHUNK_SIZE) or _DEFAULT_CHUNK_SIZE))
        total_chunks = math.ceil(sz / cs) if sz > 0 else 0
    else:
        try:
            total_chunks = int(raw_total)
            if total_chunks < 0 or total_chunks > 1_000_000:
                raise ValueError
        except (TypeError, ValueError):
            ctx.send_json({"error": "total_chunks 参数无效"}, 400)
            return

    missing = []
    part_paths = []
    for idx in range(total_chunks):
        p = os.path.join(session_dir, f"chunk_{idx:06d}.part")
        if not os.path.isfile(p):
            missing.append(idx)
        else:
            part_paths.append(p)
    if missing:
        ctx.send_json({"error": f"缺少分片: {missing[:10]}", "missing_chunks": missing}, 400)
        return

    expected_sha = str(body.get("sha256") or meta.get("sha256") or "").strip().lower()
    if expected_sha and not _SHA256_RE.match(expected_sha):
        ctx.send_json({"error": "sha256 格式无效"}, 400)
        return

    try:
        target_dir = safe_nas_path(meta.get("dir", "/"))
        if not os.path.isdir(target_dir):
            ctx.send_json({"error": "目标目录不存在"}, 404)
            return
        fname = meta["filename"]
        dst = safe_nas_path(os.path.join(to_rel_path(target_dir), fname))
    except ValueError as e:
        ctx.send_json({"error": str(e)}, 403)
        return

    tmp_dst = os.path.join(target_dir, f".chunked_assemble_{secrets.token_hex(12)}")
    hasher = hashlib.sha256()
    total_written = 0
    assembled = False
    try:
        with open(tmp_dst, "wb") as out:
            for p in part_paths:
                with open(p, "rb") as src:
                    while True:
                        buf = src.read(262144)
                        if not buf:
                            break
                        out.write(buf)
                        hasher.update(buf)
                        total_written += len(buf)
        actual_sha = hasher.hexdigest()
        if expected_sha and actual_sha != expected_sha:
            try:
                os.unlink(tmp_dst)
            except OSError:
                pass
            ctx.send_json(
                {
                    "error": "SHA-256 校验失败",
                    "expected": expected_sha,
                    "actual": actual_sha,
                },
                400,
            )
            return
        if meta.get('game'):
            from ..services import domain
            if total_written != meta['size']:
                raise ValueError('游戏文件长度不符')
            domain.fun_features().install_rom(tmp_dst, dst)
        else:
            os.replace(tmp_dst, dst)
        invalidate_file_cache()
        assembled = True
    except Exception as e:
        try:
            os.unlink(tmp_dst)
        except OSError:
            pass
        ctx.send_json({"error": f"分片合并失败: {e}"}, 409 if isinstance(e, FileExistsError) else 500)
        return
    finally:
        if assembled:
            shutil.rmtree(session_dir, ignore_errors=True)

    ctx.send_json(
        {
            "ok": True,
            "path": to_rel_path(dst),
            "size": total_written,
            "sha256": actual_sha,
        }
    )


# ---- Archive preview / extract / compress / job ----
@router.post("/api/files/archive/list")
def archive_list(ctx: RequestContext):
    archive_tools = domain.archive_tools()
    body = ctx.read_json()
    try:
        full = safe_nas_path(str(body.get("path", "")))
        if not os.path.isfile(full):
            raise ValueError("压缩包不存在")
        info = archive_tools.list_archive(full, str(body.get("password") or ""))
        info["name"] = os.path.basename(full)
        info["dir"] = to_rel_path(os.path.dirname(full))
        ctx.send_json({"ok": True, **info})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/archive/extract")
def archive_extract(ctx: RequestContext):
    archive_tools = domain.archive_tools()
    body = ctx.read_json()
    try:
        src = safe_nas_path(str(body.get("path", "")))
        if not os.path.isfile(src):
            raise ValueError("压缩包不存在")
        if not archive_tools.is_archive(src):
            raise ValueError("不支持的压缩格式")
        dest_rel = str(body.get("dest_dir") or to_rel_path(os.path.dirname(src)))
        dest_root = safe_nas_path(dest_rel, allow_root=True)
        if os.path.exists(dest_root) and not os.path.isdir(dest_root):
            raise ValueError("解压目标不是文件夹")
        job_id = archive_tools.start_extract(
            src, dest_root, str(body.get("password") or ""), bool(body.get("overwrite"))
        )
        ctx.send_json({"ok": True, "job_id": job_id, "dest_dir": to_rel_path(dest_root)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/archive/compress")
def archive_compress(ctx: RequestContext):
    archive_tools = domain.archive_tools()
    body = ctx.read_json()
    paths = body.get("paths", [])
    if not isinstance(paths, list) or not paths:
        ctx.send_json({"error": "未选择文件"}, 400)
        return
    try:
        fulls = []
        for p in paths:
            try:
                full = safe_nas_path(str(p), allow_root=False)
            except ValueError:
                continue
            if os.path.exists(full):
                fulls.append(full)
        if not fulls:
            raise ValueError("没有可压缩的项目")
        dest_rel = str(body.get("dest_dir") or to_rel_path(os.path.dirname(fulls[0])))
        dest_root = safe_nas_path(dest_rel)
        if os.path.exists(dest_root) and not os.path.isdir(dest_root):
            raise ValueError("目标不是文件夹")
        entries = archive_tools.build_entries(fulls)
        try:
            level = max(1, min(9, int(body.get("level") or 6)))
        except (TypeError, ValueError):
            level = 6
        job_id, out_name = archive_tools.start_compress(
            entries,
            dest_root,
            str(body.get("name") or "archive"),
            str(body.get("format") or "zip"),
            str(body.get("password") or ""),
            level,
        )
        ctx.send_json({"ok": True, "job_id": job_id, "name": out_name, "dest_dir": to_rel_path(dest_root)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/files/archive/job")
def archive_job(ctx: RequestContext):
    archive_tools = domain.archive_tools()
    body = ctx.read_json()
    job = archive_tools.job_status(str(body.get("id") or ""))
    if not job:
        ctx.send_json({"error": "任务不存在或已过期"}, 404)
        return
    ctx.send_json({"ok": True, "job": job})
