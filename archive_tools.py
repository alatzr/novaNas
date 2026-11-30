"""archive_tools.py — NovaNAS 归档解压 / 压缩引擎（零第三方 Python 依赖）。

安全设计（按优先级）：
 1. **路径穿越 (zip-slip / tar-slip / 7z-slip / rar-slip)**：
    - zip/tar：所有成员名归一化，拒绝绝对路径与 `..` 段；落盘前 realpath 校验必须位于目标目录内。
    - 7z/rar：解压前强制先用 `7z l -slt` / `unrar lt` 预检全部成员路径与体积，发现越界路径立即拒绝；
      解压完成后再扫一次越界符号链接。
 2. **链接与特殊文件**：zip 跳过 symlink 条目；tar 只接受普通文件与目录，FIFO/设备/硬链接/符号链接一律跳过。
 3. **解压炸弹**：限制总解压体积 (8 GiB)、文件数 (20000)、压缩比 (400x)；对 zip/tar/7z/rar 均做预检，
    流式写入过程中实时累计，超限立即中止并清理本次已产生文件。
 4. **覆盖保护**：默认同名自动改名不覆盖（zip/tar 用 `_unique`，7z 用 `-aou`，unrar 用 `-or`）；
    仅显式 `overwrite=True` 时覆盖。
 5. **磁盘空间**：解压前按声明体积校验磁盘余量。
 6. **中文编码兼容**：未置 UTF-8 标志位的 Windows ZIP 自动尝试 UTF-8 / GB18030 / Big5 解码，避免乱码。
 7. **加密包防卡死**：所有外部命令传 `stdin=DEVNULL` 与 `-p""`/`-p-`，密码错误统一返回含「密码」的中文提示。

对外 API（server.py 调用）：
    detect_format(path) / is_archive(path)
    list_archive(path, password="") -> dict
    start_extract(src, dest_root, password="", overwrite=False) -> job_id
    start_compress(entries, dest_root, out_name, fmt, password="", level=6) -> (job_id, out_name)
    job_status(job_id) -> dict | None
"""

import bz2
import gzip
import lzma
import os
import re
import shutil
import subprocess
import tarfile
import threading
import time
import uuid
import zipfile
import zlib

MAX_TOTAL_BYTES = 8 * 1024 ** 3     # 单次解压总量上限 8 GiB
MAX_FILES = 20000                    # 单次解压文件数上限
MAX_RATIO = 400                      # 压缩比上限（防炸弹）
RATIO_FLOOR = 256 * 1024 ** 2        # 压缩比判定下界，小包不触发
CHUNK = 262144
JOB_TTL = 3600.0

_FORMATS = (
    (".tar.gz", "tar.gz"), (".tgz", "tar.gz"),
    (".tar.bz2", "tar.bz2"), (".tbz2", "tar.bz2"), (".tbz", "tar.bz2"),
    (".tar.xz", "tar.xz"), (".txz", "tar.xz"),
    (".tar", "tar"),
    (".zip", "zip"), (".cbz", "zip"),
    (".7z", "7z"),
    (".rar", "rar"),
    (".gz", "gz"), (".bz2", "bz2"), (".xz", "xz"),
)

_SKIP_NOISE_FILES = {".ds_store", "thumbs.db", "desktop.ini"}
_PWD_ERR_RE = re.compile(
    r"(wrong password|bad password|encrypted|password required|missing password|incorrect password|密码)",
    re.IGNORECASE,
)


def detect_format(path: str):
    n = os.path.basename(path or "").lower()
    for suf, fmt in _FORMATS:
        if n.endswith(suf):
            return fmt
    return None


def is_archive(path: str) -> bool:
    return detect_format(path) is not None


def _zip_decode_name(info: zipfile.ZipInfo) -> str:
    """兼容 Windows GBK/GB18030 与无标志位 UTF-8 的 ZIP 文件名。"""
    raw_name = info.filename
    if info.flag_bits & 0x800:
        return raw_name
    try:
        raw = raw_name.encode("cp437")
    except UnicodeEncodeError:
        return raw_name
    for enc in ("utf-8", "gb18030", "big5"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_name


# ---------------------------------------------------------------- 任务状态

_JOBS = {}
_LOCK = threading.Lock()


def _prune_locked():
    now = time.time()
    for k in [k for k, v in _JOBS.items() if now - v.get("created", now) > JOB_TTL]:
        _JOBS.pop(k, None)


def _job_new(kind, label):
    jid = uuid.uuid4().hex[:12]
    with _LOCK:
        _prune_locked()
        _JOBS[jid] = {
            "id": jid, "kind": kind, "label": label, "status": "running",
            "done": 0, "total": 0, "bytes_done": 0, "bytes_total": 0,
            "message": "准备中…", "result": None, "error": None,
            "created": time.time(), "finished": None,
        }
    return jid


def _job_update(jid, **kw):
    with _LOCK:
        j = _JOBS.get(jid)
        if j:
            j.update(kw)


def _job_done(jid, result, message="完成"):
    _job_update(jid, status="done", result=result, message=message,
                finished=time.time())


def _job_fail(jid, msg):
    _job_update(jid, status="error", error=str(msg), message=str(msg),
                finished=time.time())


def job_status(jid):
    with _LOCK:
        j = _JOBS.get(jid or "")
        return dict(j) if j else None


# ---------------------------------------------------------------- 路径与安全校验

def _member_rel(name, *, reject_abs=False):
    """归一化归档成员名；返回安全相对路径，非法（含 .. / 盘符 / 可选绝对路径）返回 None。"""
    raw = (name or "").replace("\\", "/").strip()
    if not raw or "\x00" in raw:
        return None
    if reject_abs and (raw.startswith("/") or re.match(r"^[A-Za-z]:/", raw)):
        return None
    n = re.sub(r"^[A-Za-z]:", "", raw).lstrip("/")
    if not n:
        return None
    parts = []
    for p in n.split("/"):
        if p in ("", "."):
            continue
        if p == "..":
            return None
        parts.append(p)
    if not parts:
        return None
    return os.path.join(*parts)


def _inside(root, path) -> bool:
    r = os.path.realpath(root)
    p = os.path.realpath(path)
    return p == r or p.startswith(r + os.sep)


def _unique(path):
    if not os.path.lexists(path):
        return path
    base, ext = os.path.splitext(path)
    # 保留 .tar.gz / .tar.bz2 / .tar.xz 双后缀
    low = path.lower()
    for dsuf in (".tar.gz", ".tar.bz2", ".tar.xz"):
        if low.endswith(dsuf):
            base = path[: -len(dsuf)]
            ext = path[-len(dsuf):]
            break
    i = 1
    while True:
        cand = f"{base} ({i}){ext}"
        if not os.path.lexists(cand):
            return cand
        i += 1


def _target(dest_root, rel, overwrite):
    t = os.path.join(dest_root, rel)
    if not _inside(dest_root, t):
        return None
    return t if overwrite else _unique(t)


def _check_budget(declared_bytes, count, packed_bytes):
    if count > MAX_FILES:
        raise ValueError(f"文件数超限（{count} > {MAX_FILES}），疑似解压炸弹")
    if declared_bytes > MAX_TOTAL_BYTES:
        raise ValueError(
            f"解压体积 {declared_bytes / 1048576:.0f}MB 超出上限 "
            f"{MAX_TOTAL_BYTES / 1073741824:.0f}GB"
        )
    if packed_bytes and declared_bytes > RATIO_FLOOR and declared_bytes > packed_bytes * MAX_RATIO:
        raise ValueError("压缩比异常（疑似解压炸弹），已拒绝解压")


def _disk_guard(dest_root, need_bytes):
    try:
        free = shutil.disk_usage(dest_root).free
    except OSError:
        return
    if need_bytes and free < need_bytes:
        raise ValueError(
            f"目标磁盘余量不足（需 {need_bytes / 1048576:.0f}MB，"
            f"可用 {free / 1048576:.0f}MB）"
        )


def _format_ext_error(proc, fallback_prefix="操作失败"):
    text = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()
    if _PWD_ERR_RE.search(text):
        return "压缩包已加密，密码错误或未提供"
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    err_lines = [ln for ln in lines if ln.upper().startswith("ERROR") or "error" in ln.lower()]
    tail = err_lines[-1] if err_lines else (lines[-1] if lines else f"退出码 {proc.returncode}")
    return f"{fallback_prefix}：{tail}"


# ---------------------------------------------------------------- 外部归档探查 (7z / unrar)

def _which_7z():
    return shutil.which("7z") or shutil.which("7zz") or shutil.which("7za")


def _which_unrar():
    return shutil.which("unrar") or shutil.which("rar")


def _list_7z(path, password=""):
    exe = _which_7z()
    if not exe:
        raise ValueError("未安装 7z 工具，请执行：pkg install p7zip")
    cmd = [exe, "l", "-slt", "-sccUTF-8", f"-p{password}" if password else "-p", path]
    proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise ValueError(_format_ext_error(proc, "读取 7z 失败"))
    stdout = proc.stdout or ""
    sep = "\n----------\n"
    idx = stdout.find(sep)
    body = stdout[idx + len(sep):] if idx >= 0 else ""
    entries = []
    encrypted = False
    for block in body.split("\n\n"):
        kv = {}
        for line in block.splitlines():
            if " = " in line:
                k, v = line.split(" = ", 1)
                kv[k.strip()] = v.strip()
        p = kv.get("Path")
        if not p:
            continue
        attr = kv.get("Attributes", "")
        is_dir = kv.get("Folder") == "+" or attr.startswith("D") or " d" in attr
        is_link = "l" in attr.split()[-1][:1] if attr else False
        try:
            size = int(kv.get("Size") or 0)
        except ValueError:
            size = 0
        if kv.get("Encrypted") == "+":
            encrypted = True
        entries.append({"name": p, "size": size, "dir": is_dir, "link": is_link})
    return entries, encrypted


def _list_rar(path, password=""):
    exe = _which_unrar()
    if not exe:
        raise ValueError("未安装 unrar，请执行：pkg install unrar")
    cmd = [exe, "lt", f"-p{password}" if password else "-p-", path]
    proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise ValueError(_format_ext_error(proc, "读取 RAR 失败"))
    entries = []
    encrypted = False
    cur = {}

    def flush():
        nonlocal encrypted
        if cur.get("Name"):
            typ = (cur.get("Type") or "").lower()
            flags = (cur.get("Flags") or "").lower()
            if "encrypted" in flags:
                encrypted = True
            try:
                sz = int((cur.get("Size") or "0").split()[0])
            except ValueError:
                sz = 0
            entries.append({
                "name": cur["Name"],
                "size": sz,
                "dir": "dir" in typ,
                "link": "sym" in typ or "link" in typ,
            })

    for line in (proc.stdout or "").splitlines():
        s = line.strip()
        if not s:
            flush()
            cur = {}
            continue
        if ":" in s:
            k, v = s.split(":", 1)
            k = k.strip()
            if k in ("Name", "Type", "Size", "Flags"):
                if k == "Name" and cur.get("Name"):
                    flush()
                    cur = {}
                cur[k] = v.strip()
    flush()
    return entries, encrypted


# ---------------------------------------------------------------- 流式写入

def _write_stream(src, target, jid, created):
    """按块写入，累计体积超限即中止。"""
    parent = os.path.dirname(target)
    os.makedirs(parent, exist_ok=True)
    tmp = target + ".novapart"
    written_here = 0
    try:
        with open(tmp, "wb") as out:
            while True:
                chunk = src.read(CHUNK)
                if not chunk:
                    break
                out.write(chunk)
                written_here += len(chunk)
                with _LOCK:
                    j = _JOBS.get(jid)
                    if j:
                        j["bytes_done"] = j.get("bytes_done", 0) + len(chunk)
                        total = j["bytes_done"]
                    else:
                        total = written_here
                if total > MAX_TOTAL_BYTES:
                    raise ValueError("解压体积超出安全上限，已中止")
        os.replace(tmp, target)
        created.append(target)
    except BaseException:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass
        raise


def _sweep_links(dest_root):
    """外部解压器产物兜底：删除越界符号链接。"""
    if not os.path.isdir(dest_root):
        return
    root_real = os.path.realpath(dest_root)
    for root, dirs, files in os.walk(dest_root):
        for n in list(dirs) + list(files):
            p = os.path.join(root, n)
            if os.path.islink(p):
                real = os.path.realpath(p)
                if not (real == root_real or real.startswith(root_real + os.sep)):
                    try:
                        os.remove(p)
                    except OSError:
                        pass


# ---------------------------------------------------------------- 解压

def start_extract(src, dest_root, password="", overwrite=False):
    fmt = detect_format(src)
    if not fmt:
        raise ValueError("不支持的压缩格式")
    if not os.path.isfile(src):
        raise ValueError("压缩包不存在")
    jid = _job_new("extract", os.path.basename(src))
    _job_update(jid, message="解压中…")
    t = threading.Thread(
        target=_extract_worker,
        args=(jid, src, dest_root, fmt, password or "", bool(overwrite)),
        daemon=True,
    )
    t.start()
    return jid


def _extract_worker(jid, src, dest_root, fmt, password, overwrite):
    created = []
    try:
        os.makedirs(dest_root, exist_ok=True)
        _disk_guard(dest_root, os.path.getsize(src))
        if fmt == "zip":
            _extract_zip(jid, src, dest_root, password, overwrite, created)
        elif fmt in ("tar", "tar.gz", "tar.bz2", "tar.xz"):
            _extract_tar(jid, src, dest_root, fmt, overwrite, created)
        elif fmt in ("gz", "bz2", "xz"):
            _extract_single(jid, src, dest_root, fmt, overwrite, created)
        else:
            _extract_external(jid, src, dest_root, fmt, password, overwrite)
        _job_done(jid, {"files": len(created)} if created else {"files": None},
                  "解压完成")
    except BaseException as e:
        for p in reversed(created):
            try:
                if os.path.isfile(p):
                    os.remove(p)
            except OSError:
                pass
        _job_fail(jid, str(e) or e.__class__.__name__)


def _extract_zip(jid, src, dest_root, password, overwrite, created):
    with zipfile.ZipFile(src) as zf:
        infos = [i for i in zf.infolist() if not i.is_dir()]
        declared = sum(i.file_size for i in infos)
        _check_budget(declared, len(infos), os.path.getsize(src))
        _disk_guard(dest_root, declared)
        _job_update(jid, total=len(infos), bytes_total=declared, message="解压中…")
        pwd = password.encode("utf-8") if password else None
        for idx, info in enumerate(infos, 1):
            decoded_name = _zip_decode_name(info)
            rel = _member_rel(decoded_name)
            mode = (info.external_attr >> 16) & 0o170000
            if rel is None or mode == 0o120000:      # 跳过越界名与符号链接
                _job_update(jid, done=idx)
                continue
            target = _target(dest_root, rel, overwrite)
            if target is None:
                _job_update(jid, done=idx)
                continue
            try:
                with zf.open(info, pwd=pwd) as sf:
                    _write_stream(sf, target, jid, created)
            except (RuntimeError, zipfile.BadZipFile, zlib.error) as e:
                low = str(e).lower()
                if (info.flag_bits & 0x1) or "password" in low or "encrypted" in low:
                    raise ValueError("压缩包已加密，密码错误或未提供")
                raise
            _job_update(jid, done=idx)


def _extract_tar(jid, src, dest_root, fmt, overwrite, created):
    mode = {"tar": "r:", "tar.gz": "r:gz",
            "tar.bz2": "r:bz2", "tar.xz": "r:xz"}[fmt]
    _job_update(jid, message="扫描归档目录…")
    with tarfile.open(src, mode) as tf:
        members = [m for m in tf.getmembers() if m.isreg()]   # 仅普通文件
        declared = sum(m.size for m in members)
        _check_budget(declared, len(members), os.path.getsize(src))
        _disk_guard(dest_root, declared)
        _job_update(jid, total=len(members), bytes_total=declared, message="解压中…")
        for idx, m in enumerate(members, 1):
            rel = _member_rel(m.name)
            if rel is None:
                _job_update(jid, done=idx)
                continue
            target = _target(dest_root, rel, overwrite)
            if target is None:
                _job_update(jid, done=idx)
                continue
            sf = tf.extractfile(m)
            if sf is None:
                _job_update(jid, done=idx)
                continue
            _write_stream(sf, target, jid, created)
            _job_update(jid, done=idx)


def _extract_single(jid, src, dest_root, fmt, overwrite, created):
    name = os.path.basename(src)
    for suf in (".gz", ".bz2", ".xz"):
        if name.lower().endswith(suf):
            name = name[: -len(suf)]
            break
    if not name:
        name = "extracted"
    opener = {"gz": gzip.open, "bz2": bz2.open, "xz": lzma.open}[fmt]
    target = _target(dest_root, name, overwrite)
    if target is None:
        raise ValueError("目标路径非法")
    _job_update(jid, total=1, message="解压中…")
    with opener(src, "rb") as sf:
        _write_stream(sf, target, jid, created)
    _job_update(jid, done=1)


def _extract_external(jid, src, dest_root, fmt, password, overwrite):
    _job_update(jid, message="安全预检中…")
    entries, encrypted = _list_7z(src, password) if fmt == "7z" else _list_rar(src, password)
    if encrypted and not password:
        raise ValueError("压缩包已加密，密码错误或未提供")

    file_count = 0
    total_bytes = 0
    for e in entries:
        if e.get("link"):
            raise ValueError(f"压缩包含可疑符号链接（{e.get('name')}），已拒绝解压")
        if _member_rel(e.get("name"), reject_abs=True) is None:
            raise ValueError(f"压缩包含越界路径（{e.get('name')}），已拒绝解压")
        if not e.get("dir"):
            file_count += 1
            total_bytes += int(e.get("size") or 0)

    _check_budget(total_bytes, file_count, os.path.getsize(src))
    _disk_guard(dest_root, total_bytes)
    _job_update(jid, total=max(1, file_count), bytes_total=total_bytes, message="调用外部解压器…")

    if fmt == "7z":
        exe = _which_7z()
        if not exe:
            raise ValueError("未安装 7z 解压器，请执行：pkg install p7zip")
        ov_flag = "-aoa" if overwrite else "-aou"
        cmd = [exe, "x", "-y", ov_flag, "-sccUTF-8", f"-p{password}" if password else "-p", f"-o{dest_root}", src]
    else:
        exe = _which_unrar()
        if not exe:
            raise ValueError("未安装 unrar，请执行：pkg install unrar")
        ov_flag = "-o+" if overwrite else "-or"
        cmd = [exe, "x", "-y", ov_flag, f"-p{password}" if password else "-p-", src, dest_root + os.sep]

    proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=1800)
    if proc.returncode != 0:
        raise ValueError(_format_ext_error(proc, "解压失败"))
    _sweep_links(dest_root)
    _job_update(jid, done=max(1, file_count), bytes_done=total_bytes)


# ---------------------------------------------------------------- 预览

def list_archive(path, password=""):
    fmt = detect_format(path)
    if not fmt:
        raise ValueError("不支持的压缩格式")
    if not os.path.isfile(path):
        raise ValueError("压缩包不存在")
    entries, total, total_bytes, encrypted = [], 0, 0, False
    if fmt == "zip":
        with zipfile.ZipFile(path) as zf:
            infos = zf.infolist()
            total = len(infos)
            for i in infos:
                total_bytes += i.file_size
                if len(entries) < 400:
                    entries.append({
                        "name": _zip_decode_name(i), "size": i.file_size,
                        "dir": i.is_dir(),
                    })
            encrypted = any(i.flag_bits & 0x1 for i in infos)
    elif fmt in ("tar", "tar.gz", "tar.bz2", "tar.xz"):
        mode = {"tar": "r:", "tar.gz": "r:gz",
                "tar.bz2": "r:bz2", "tar.xz": "r:xz"}[fmt]
        with tarfile.open(path, mode) as tf:
            for m in tf:
                total += 1
                total_bytes += m.size
                if len(entries) < 400:
                    entries.append({"name": m.name, "size": m.size, "dir": m.isdir()})
    elif fmt in ("7z", "rar"):
        raw_entries, encrypted = _list_7z(path, password) if fmt == "7z" else _list_rar(path, password)
        total = len(raw_entries)
        for e in raw_entries:
            total_bytes += int(e.get("size") or 0)
            if len(entries) < 400:
                entries.append({"name": e["name"], "size": int(e.get("size") or 0), "dir": bool(e.get("dir"))})
    else:
        entries.append({"name": os.path.basename(path), "size": os.path.getsize(path), "dir": False})
        total = 1
        total_bytes = os.path.getsize(path)
    return {
        "format": fmt, "entries": entries, "total_entries": total,
        "total_bytes": total_bytes, "encrypted": encrypted,
        "packed_bytes": os.path.getsize(path),
    }


# ---------------------------------------------------------------- 压缩

def build_entries(paths):
    """构建 (绝对路径, 归档内基名) 列表，剔除被选中目录包含的子项。"""
    items = [os.path.abspath(p) for p in paths if p]
    dirs = [p for p in items if os.path.isdir(p)]
    kept = []
    for p in items:
        if any(d != p and (p + os.sep).startswith(d + os.sep) for d in dirs):
            continue
        kept.append(p)
    return [(p, os.path.basename(p.rstrip(os.sep)) or "item") for p in kept]


def start_compress(entries, dest_root, out_name, fmt, password="", level=6):
    if not entries:
        raise ValueError("没有可压缩的项目")
    fmt = (fmt or "zip").lower()
    if fmt not in ("zip", "tar.gz", "7z"):
        raise ValueError("不支持的输出格式")
    if password and fmt == "zip":
        raise ValueError("ZIP 加密写入不支持，请改用 7z 格式")
    if password and fmt == "tar.gz":
        raise ValueError("tar.gz 不支持加密，请改用 7z 格式")
    name = os.path.basename(out_name or "archive").strip().replace("\x00", "") or "archive"
    ext = {"zip": ".zip", "tar.gz": ".tar.gz", "7z": ".7z"}[fmt]
    if not name.lower().endswith(ext):
        name += ext
    jid = _job_new("compress", name)
    out_path = _unique(os.path.join(dest_root, name))
    _job_update(jid, message="压缩中…")
    threading.Thread(
        target=_compress_worker,
        args=(jid, entries, dest_root, out_path, fmt, password or "", int(level)),
        daemon=True,
    ).start()
    return jid, os.path.basename(out_path)


def _walk_items(entries):
    """返回 [(绝对路径, 归档内相对路径, is_dir)]，保留隐藏文件与空目录，忽略系统垃圾文件。"""
    items = []
    for p, arc in entries:
        if os.path.isfile(p):
            items.append((p, arc, False))
        elif os.path.isdir(p):
            has_child = False
            for root, dirs, fns in os.walk(p):
                dirs[:] = sorted(d for d in dirs if d.lower() != "__pycache__")
                kept_fns = sorted(
                    fn for fn in fns
                    if fn.lower() not in _SKIP_NOISE_FILES and not fn.endswith(".novapart")
                )
                rel_dir = os.path.relpath(root, p)
                arc_dir = arc if rel_dir == "." else os.path.join(arc, rel_dir)
                if not dirs and not kept_fns:
                    items.append((root, arc_dir, True))
                    has_child = True
                for fn in kept_fns:
                    fp = os.path.join(root, fn)
                    if os.path.islink(fp):
                        continue
                    items.append((fp, os.path.join(arc_dir, fn), False))
                    has_child = True
            if not has_child:
                items.append((p, arc, True))
    return items


def _compress_worker(jid, entries, dest_root, out_path, fmt, password, level):
    tmp = out_path + ".novapart"
    try:
        os.makedirs(dest_root, exist_ok=True)
        items = _walk_items(entries)
        if not items:
            raise ValueError("选中项目内没有可压缩的文件或目录")
        total_bytes = sum(os.path.getsize(f) for f, _, is_d in items if not is_d)
        _job_update(jid, total=len(items), bytes_total=total_bytes)
        if fmt == "zip":
            _compress_zip(jid, items, tmp, level)
        elif fmt == "tar.gz":
            _compress_tar(jid, items, tmp, level)
        else:
            _compress_7z(entries, tmp, password, level)
            _job_update(jid, done=len(items), bytes_done=total_bytes)
        os.replace(tmp, out_path)
        _job_done(jid, {
            "name": os.path.basename(out_path),
            "size": os.path.getsize(out_path),
            "path": out_path,
            "files": sum(1 for _, _, is_d in items if not is_d),
        }, "压缩完成")
    except BaseException as e:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass
        _job_fail(jid, str(e) or e.__class__.__name__)


def _compress_zip(jid, items, tmp, level):
    bytes_done = 0
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED,
                         compresslevel=max(1, min(9, level))) as zf:
        for idx, (fp, arc, is_dir) in enumerate(items, 1):
            if is_dir:
                arc_dir = arc.replace("\\", "/").rstrip("/") + "/"
                zf.writestr(arc_dir, b"")
            else:
                zf.write(fp, arcname=arc)
                bytes_done += os.path.getsize(fp)
            _job_update(jid, done=idx, bytes_done=bytes_done)


def _compress_tar(jid, items, tmp, level):
    bytes_done = 0
    with tarfile.open(tmp, "w:gz", compresslevel=max(1, min(9, level))) as tf:
        for idx, (fp, arc, is_dir) in enumerate(items, 1):
            tf.add(fp, arcname=arc, recursive=False)
            if not is_dir:
                bytes_done += os.path.getsize(fp)
            _job_update(jid, done=idx, bytes_done=bytes_done)


def _compress_7z(entries, tmp, password, level):
    exe = _which_7z()
    if not exe:
        raise ValueError("未安装 7z 压缩器，请执行：pkg install p7zip")
    parents = {os.path.dirname(p) for p, _ in entries}
    if len(parents) != 1:
        raise ValueError("7z 压缩要求所选项目位于同一目录")
    cwd = parents.pop()
    rels = [arc for _, arc in entries]
    cmd = [exe, "a", "-t7z", f"-mx={max(0, min(9, level))}", "-sccUTF-8", "-y"]
    if password:
        cmd.extend([f"-p{password}", "-mhe=on"])
    cmd.extend([tmp] + rels)
    proc = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=1800)
    if proc.returncode != 0:
        raise ValueError(_format_ext_error(proc, "压缩失败"))
