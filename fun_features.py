#!/usr/bin/env python3
"""
NovaNAS Fun & Utility Suite:
1. Retro Cloud Gaming (/Games + EmulatorJS + Cloud Saves)
2. Wake-on-LAN (WOL Magic Packet sender + saved devices)
3. Private Music Station (/Music + LRC lyrics + cover discovery)
4. yt-dlp Media Downloader (Video MP4 -> /Movies, Audio MP3 -> /Music)
"""
import hashlib
import io
import zipfile
import functools
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
import urllib.error
from urllib.parse import quote

from backend.atomic_io import save_json_file as _save_json

GAME_EXT_CORE = {
    ".gba": "gba",
    ".gbc": "gb",
    ".gb": "gb",
    ".nes": "nes",
    ".fc": "nes",
    ".sfc": "snes",
    ".smc": "snes",
    ".nds": "nds",
    ".n64": "n64",
    ".z64": "n64",
    ".v64": "n64",
    ".md": "segaMD",
    ".gen": "segaMD",
    ".sms": "segaMS",
    ".gg": "segaGG",
    ".pce": "pce",
    ".a26": "atari2600",
    ".pbp": "psx",
    ".psx": "psx",
    ".chd": "psx",
}

FOLDER_CORE_HINTS = {
    "ps1": "psx",
    "psx": "psx",
    "arcade": "arcade",
    "mame": "arcade",
    "fba": "arcade",
    "nds": "nds",
    "gba": "gba",
    "gb": "gb",
    "gbc": "gb",
    "nes": "nes",
    "fc": "nes",
    "snes": "snes",
    "sfc": "snes",
    "n64": "n64",
    "md": "segaMD",
    "megadrive": "segaMD",
    "pce": "pce",
    "atari": "atari2600",
}

CORE_LABELS = {
    "gba": "GBA",
    "gb": "GB/GBC",
    "nes": "NES/FC",
    "snes": "SFC/SNES",
    "nds": "NDS",
    "n64": "N64",
    "segaMD": "MD",
    "segaMS": "SMS",
    "segaGG": "GG",
    "pce": "PCE",
    "atari2600": "Atari",
    "psx": "PS1",
    "arcade": "街机",
}

EXT_DEFAULT_FOLDER = {
    ".gba": "GBA",
    ".gb": "GB",
    ".gbc": "GB",
    ".nes": "NES",
    ".fc": "NES",
    ".sfc": "SFC",
    ".smc": "SFC",
    ".nds": "NDS",
    ".n64": "N64",
    ".z64": "N64",
    ".v64": "N64",
    ".md": "MD",
    ".gen": "MD",
    ".sms": "MD",
    ".gg": "MD",
    ".pce": "PCE",
    ".a26": "Atari",
    ".iso": "PS1",
    ".pbp": "PS1",
    ".psx": "PS1",
    ".chd": "PS1",
    ".bin": "PS1",
    ".zip": "Arcade",
}

# Platform IDs and core names match the loader deployed on the NAS.
# A blank engine keeps the old loader choice and the original five slots.
GAME_ENGINES = {
    'nes': ['fceumm', 'nestopia'], 'nds': ['melonds', 'desmume', 'desmume2015'],
    'n64': ['mupen64plus_next', 'parallel_n64'], 'gba': ['mgba', 'nova_mgba'],
    'psx': ['pcsx_rearmed', 'mednafen_psx_hw'],
    'arcade': ['fbneo', 'fbalpha2012_cps1', 'fbalpha2012_cps2'],
    'mame': ['mame2003_plus', 'mame2003'], 'segaMD': ['genesis_plus_gx', 'picodrive'],
    'segaMS': ['smsplus', 'genesis_plus_gx', 'picodrive'],
    'segaCD': ['genesis_plus_gx', 'picodrive'],
}
# Use unambiguous extensions for auto-classification. Disc images and
# archives are interpreted in their platform folder before applying defaults.
PLATFORM_FORMATS = {
    'psp': ('PSP · 实验', 'PSP', 'cso'),
    'mame': ('MAME 街机', 'MAME', ''),
    'segaSaturn': ('世嘉土星', 'Saturn', ''),
    'segaCD': ('世嘉 CD', 'SegaCD', ''),
    'sega32x': ('世嘉 32X', '32X', '32x'),
    'ws': ('WonderSwan / Color', 'WS', 'ws wsc'),
    'ngp': ('Neo Geo Pocket / Color', 'NGP', 'ngp ngc ngpc'),
    'vb': ('Virtual Boy', 'VB', 'vb'),
    '3do': ('3DO', '3DO', '3do'),
    'pcfx': ('PC-FX', 'PCFX', ''),
    'atari5200': ('Atari 5200', 'A5200', 'a52'),
    'atari7800': ('Atari 7800', 'A7800', 'a78'),
    'lynx': ('Atari Lynx', 'Lynx', 'lnx'),
    'jaguar': ('Atari Jaguar', 'Jaguar', 'j64 jag'),
    'coleco': ('ColecoVision', 'Coleco', 'col'),
    'amiga': ('Amiga', 'Amiga', 'adf adz'),
    'c64': ('Commodore 64', 'C64', 'd64 crt t64'),
    'dos': ('DOS · 实验', 'DOS', 'dosz'),
}
for _platform, (_label, _folder, _exts) in PLATFORM_FORMATS.items():
    CORE_LABELS[_platform] = _label
    FOLDER_CORE_HINTS[_folder.lower()] = _platform
    FOLDER_CORE_HINTS[_platform.lower()] = _platform
    for _ext in _exts.split():
        GAME_EXT_CORE['.' + _ext] = _platform
        EXT_DEFAULT_FOLDER['.' + _ext] = _folder
FOLDER_CORE_HINTS.update(sms='segaMS', gg='segaGG', wsc='ws', ngpc='ngp',
                         neogeo='arcade', cps1='arcade', cps2='arcade')
EXT_DEFAULT_FOLDER.update({'.gg': 'GG', '.sms': 'SMS'})
DISC_SYSTEMS = {'psx', 'psp', 'segaSaturn', 'segaCD', '3do', 'pcfx', 'pce'}
BIOS_FILES = {
    'psx': ('scph5501.bin', 'scph5500.bin', 'scph5502.bin'),
    'segaSaturn': ('saturn_bios.bin',), 'segaCD': ('bios_CD_U.bin', 'bios_CD_J.bin', 'bios_CD_E.bin'),
    '3do': ('panafz1.bin',), 'pcfx': ('pcfx.rom',), 'coleco': ('coleco.rom',),
    'atari5200': ('5200.rom',), 'lynx': ('lynxboot.img',),
}


_bios_cache = {"folder": "", "ts": 0.0, "data": None}
_bios_lock = threading.Lock()


def invalidate_game_bios_cache():
    with _bios_lock:
        _bios_cache["ts"] = 0.0
        _bios_cache["data"] = None


def game_bios(nas_root):
    folder = os.path.join(_games_root(nas_root), '.bios')
    now = time.monotonic()
    with _bios_lock:
        if (_bios_cache["data"] is not None and _bios_cache["folder"] == folder
                and now < _bios_cache["ts"]):
            return _bios_cache["data"]
    data = {core: [name for name in names if os.path.isfile(os.path.join(folder, name))]
            for core, names in BIOS_FILES.items()}
    with _bios_lock:
        _bios_cache["folder"] = folder
        _bios_cache["ts"] = now + 60.0
        _bios_cache["data"] = data
    return data


def save_profile(gid, engine):
    return gid + '-' + engine if engine else gid


GAME_SLOTS = ("auto", "1", "2", "3", "4")
EJS_UPSTREAMS = [
    "https://cdn.emulatorjs.org/stable/data/",
    "https://cdn.jsdelivr.net/gh/EmulatorJS/EmulatorJS@latest/data/",
    "https://fastly.jsdelivr.net/gh/EmulatorJS/EmulatorJS@latest/data/",
]

MUSIC_EXTS = {".mp3", ".flac", ".m4a", ".wav", ".ogg", ".aac", ".opus"}
COVER_NAMES = ("cover.jpg", "cover.png", "cover.webp", "folder.jpg", "folder.png", "front.jpg")

_games_lock = threading.RLock()


def game_locked(fn):
    @functools.wraps(fn)
    def locked(*args, **kwargs):
        with _games_lock:
            return fn(*args, **kwargs)
    return locked

_games_scan_cache = {"root": "", "ts": 0.0, "items": None, "rev": 0}
_ejs_locks_guard = threading.Lock()
_ejs_file_locks = {}
_wol_lock = threading.Lock()
_yt_lock = threading.Lock()
_yt_tasks = []


def _load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


# ================= 1. Retro Games & Cloud Saves =================
def _games_root(nas_root: str) -> str:
    root = os.path.join(nas_root, "Games")
    os.makedirs(root, exist_ok=True)
    return root


def _games_meta_path(nas_root: str) -> str:
    return os.path.join(_games_root(nas_root), ".games_meta.json")


def _default_games_meta() -> dict:
    return {
        "games": {},
        "settings": {
            "cdn_source": "local",
            "auto_save_interval": 120,
        },
    }


def load_games_meta(nas_root: str) -> dict:
    data = _load_json(_games_meta_path(nas_root), None)
    if not isinstance(data, dict):
        return _default_games_meta()
    games = data.get("games")
    if not isinstance(games, dict):
        games = {}
    settings = data.get("settings")
    if not isinstance(settings, dict):
        settings = {}
    merged_settings = {
        "cdn_source": str(settings.get("cdn_source") or "local"),
        "auto_save_interval": int(settings.get("auto_save_interval") if settings.get("auto_save_interval") is not None else 120),
    }
    if merged_settings["cdn_source"] not in ("local", "jsdelivr", "fastly", "official"):
        merged_settings["cdn_source"] = "local"
    merged_settings["auto_save_interval"] = max(0, min(1800, merged_settings["auto_save_interval"]))
    return {"games": games, "settings": merged_settings}


def _normalize_slot(slot: str) -> str:
    s = str(slot).strip().lower()
    if s in GAME_SLOTS:
        return s
    raise ValueError("无效存档槽")


def get_game_save_path(nas_root: str, game_id: str, slot: str = "1", for_read: bool = False) -> str:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", game_id or "")[:32]
    s = _normalize_slot(slot)
    saves_root = os.path.join(_games_root(nas_root), ".saves")
    os.makedirs(saves_root, exist_ok=True)
    slotted = os.path.join(saves_root, f"{safe_id}__{s}.state")
    if for_read and s == "1" and not os.path.isfile(slotted):
        legacy = os.path.join(saves_root, f"{safe_id}.state")
        if os.path.isfile(legacy):
            return legacy
    return slotted


def get_game_save_thumb_path(nas_root: str, game_id: str, slot: str = "1") -> str:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", game_id or "")[:32]
    s = _normalize_slot(slot)
    saves_root = os.path.join(_games_root(nas_root), ".saves")
    os.makedirs(saves_root, exist_ok=True)
    return os.path.join(saves_root, f"{safe_id}__{s}.jpg")


class SaveConflict(ValueError):
    pass


def save_version(path):
    try:
        st = os.stat(path)
        return f'{st.st_mtime_ns}-{st.st_ino}-{st.st_size}' if st.st_size else '0'
    except FileNotFoundError:
        return '0'


def save_history(path):
    folder = os.path.join(os.path.dirname(path), '.history')
    prefix = os.path.basename(path) + '.'
    if not os.path.isdir(folder):
        return []
    return sorted((name[len(prefix):] for name in os.listdir(folder)
                   if name.startswith(prefix) and name[len(prefix):].isdigit()), reverse=True)


def check_version(root, gid, slot, expected):
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,32}', gid):
        raise ValueError('游戏 ID 无效')
    old = get_game_save_path(root, gid, slot, True)
    if expected and expected != save_version(old):
        raise SaveConflict('该槽已在其他设备更新，请先核对云端存档')
    return old


@game_locked
def publish_save(root, gid, slot, tmp, expected, revision=None):
    old = check_version(root, gid, slot, expected)
    path = get_game_save_path(root, gid, slot)
    folder = os.path.join(os.path.dirname(path), '.history')
    def history_path(key):
        return os.path.join(folder, os.path.basename(path) + '.' + key)
    if revision is not None:
        if revision not in save_history(path):
            raise ValueError('历史版本不存在')
        shutil.copyfile(history_path(revision), tmp)
    if save_version(old) != '0':
        os.makedirs(folder, exist_ok=True)
        dest = history_path(str(time.time_ns()))
        try:
            shutil.copyfile(old, dest + '.tmp')
            os.replace(dest + '.tmp', dest)
        finally:
            if os.path.exists(dest + '.tmp'):
                os.unlink(dest + '.tmp')
    os.replace(tmp, path)
    thumb = get_game_save_thumb_path(root, gid, slot)
    for obsolete in [thumb] + ([old] if old != path else []) + [history_path(k) for k in save_history(path)[3:]]:
        try:
            os.unlink(obsolete)
        except OSError:
            pass
    refresh_save_cache(root, gid)
    return save_version(path)


def patch_game(root, gid, changes):
    if _games_scan_cache['root'] == root and _games_scan_cache['items'] is not None:
        items = _games_scan_cache['items']
        for i, item in enumerate(items):
            if item['id'] == gid:
                items[i] = {**item, **changes}
                _games_scan_cache['rev'] += 1
                break


def refresh_save_cache(root, gid):
    if _games_scan_cache['root'] != root:
        return
    for item in _games_scan_cache['items'] or []:
        if item['save_id'] == gid:
            saves = [v for v in list_game_saves(root, gid) if v['exists']]
            item.update(has_save=bool(saves), save_count=len(saves),
                        save_mtime=max((v['mtime'] for v in saves), default=0))
            _games_scan_cache['rev'] += 1
            break


@game_locked
def list_game_saves(nas_root: str, game_id: str) -> list:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", game_id or "")[:32]
    saves_root = os.path.join(_games_root(nas_root), ".saves")
    os.makedirs(saves_root, exist_ok=True)
    out = []
    for s in GAME_SLOTS:
        sp = get_game_save_path(nas_root, safe_id, s, for_read=True)
        exists = os.path.isfile(sp) and os.path.getsize(sp) > 0
        sz = os.path.getsize(sp) if exists else 0
        mtime = os.path.getmtime(sp) if exists else 0
        tp = get_game_save_thumb_path(nas_root, safe_id, s)
        has_thumb = exists and os.path.isfile(tp) and os.path.getsize(tp) > 0
        thumb_url = (
            f"/api/games/save_thumb?id={quote(safe_id, safe='')}&slot={quote(s, safe='')}&t={int(os.path.getmtime(tp))}"
            if has_thumb
            else ""
        )
        out.append({
            "slot": s,
            "version": save_version(sp),
            "history": save_history(get_game_save_path(nas_root, safe_id, s)),
            "label": "自动存档" if s == "auto" else f"存档槽 {s}",
            "exists": exists,
            "size": sz,
            "mtime": mtime,
            "has_thumb": has_thumb,
            "thumb_url": thumb_url,
        })
    return out


@game_locked
def delete_game_save(nas_root: str, game_id: str, slot: str = "1") -> bool:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", game_id or "")[:32]
    s = _normalize_slot(slot)
    saves_root = os.path.join(_games_root(nas_root), ".saves")
    removed = False
    candidates = [
        os.path.join(saves_root, f"{safe_id}__{s}.state"),
        os.path.join(saves_root, f"{safe_id}__{s}.jpg"),
    ]
    if s == "1":
        candidates.append(os.path.join(saves_root, f"{safe_id}.state"))
    for rev in save_history(candidates[0]):
        candidates.append(os.path.join(saves_root, '.history', os.path.basename(candidates[0]) + '.' + rev))
    for p in candidates:
        if os.path.isfile(p):
            os.remove(p)
            removed = True
    refresh_save_cache(nas_root, safe_id)
    return removed


def invalidate_games_cache():
    with _games_lock:
        _games_scan_cache["items"] = None
        _games_scan_cache["ts"] = 0.0
        _games_scan_cache["rev"] += 1


def get_games_cache_rev(nas_root: str) -> int:
    with _games_lock:
        if _games_scan_cache["items"] is not None and _games_scan_cache["root"] == nas_root and (time.time() - _games_scan_cache["ts"]) < 300.0:
            return int(_games_scan_cache["rev"])
        return 0


@game_locked
def scan_games(nas_root: str, force_refresh: bool = False) -> list:
    now = time.time()
    if not force_refresh:
        with _games_lock:
            if (
                _games_scan_cache["items"] is not None
                and _games_scan_cache["root"] == nas_root
                and (now - _games_scan_cache["ts"]) < 300.0
            ):
                return _games_scan_cache["items"]
    games_root = _games_root(nas_root)
    saves_root = os.path.join(games_root, ".saves")
    os.makedirs(saves_root, exist_ok=True)
    meta = load_games_meta(nas_root)
    meta_games = meta.get("games", {})

    # Pre-index saves once for O(1) lookup (fast even with 1000+ ROMs)
    save_stats = {}  # gid -> [count, max_mtime]
    try:
        seen_slots = set()
        with os.scandir(saves_root) as it:
            for ent in it:
                if not ent.is_file() or not ent.name.endswith(".state"):
                    continue
                try:
                    st = ent.stat()
                    if st.st_size <= 0:
                        continue
                    mt = int(st.st_mtime)
                except OSError:
                    continue
                stem = ent.name[:-6]
                gid_key, marker, slot = stem.partition('__')
                slot = slot if marker else '1'
                if slot not in GAME_SLOTS or (gid_key, slot) in seen_slots:
                    continue
                seen_slots.add((gid_key, slot))
                cur = save_stats.get(gid_key)
                if cur is None:
                    save_stats[gid_key] = [1, mt]
                else:
                    cur[0] += 1
                    if mt > cur[1]:
                        cur[1] = mt
    except OSError:
        pass

    img_exts = (".jpg", ".jpeg", ".png", ".webp")
    items = []
    for root, dirs, files in os.walk(games_root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        if not files:
            continue

        rel_dir = os.path.relpath(root, games_root)
        dir_parts = [] if rel_dir == "." else rel_dir.replace("\\", "/").split("/")
        folder_name = dir_parts[-1] if dir_parts else ""
        # Check any ancestor folder under /Games for platform hint (e.g. /Games/GBA/06角色扮演/黄金太阳)
        folder_hint = ""
        hint_idx = -1
        for idx, part in enumerate(dir_parts):
            h = FOLDER_CORE_HINTS.get(part.lower(), "")
            if h:
                folder_hint = h
                hint_idx = idx
                break
        # Optional category (e.g. /Games/GBA/06角色扮演/<GameDir>/rom.zip -> "06角色扮演")
        category = ""
        if hint_idx >= 0 and len(dir_parts) > hint_idx + 1:
            # If there is a game folder below category (len >= hint_idx + 3), dir_parts[hint_idx+1] is category;
            # if roms sit directly in /Games/GBA/06角色扮演/, dir_parts[hint_idx+1] is still category.
            category = dir_parts[hint_idx + 1]

        # Pre-scan images in current directory for fast cover lookup (exact match or folder fallback)
        dir_images = {}
        fallback_img = ""
        for fn in sorted(files, key=lambda x: x.lower()):
            if fn.startswith("."):
                continue
            low = fn.lower()
            for iext in img_exts:
                if low.endswith(iext):
                    stem_low = fn[:-len(iext)].lower()
                    dir_images.setdefault(stem_low, fn)
                    if not fallback_img:
                        fallback_img = fn
                    break

        for fn in sorted(files, key=lambda x: x.lower()):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            detected_core = GAME_EXT_CORE.get(ext)
            if ext == ".zip" and folder_hint:
                detected_core = folder_hint
            elif ext in ('.iso', '.bin', '.chd', '.pbp') and folder_hint in DISC_SYSTEMS:
                detected_core = folder_hint
            if not detected_core:
                continue
            full = os.path.join(root, fn)
            rel = "/" + os.path.relpath(full, nas_root).replace("\\", "/")
            gid = hashlib.md5(rel.encode("utf-8")).hexdigest()[:12]
            gm = meta_games.get(gid) or {}
            core_override = str(gm.get("core_override") or "").strip()
            core = core_override if core_override in CORE_LABELS else detected_core
            if detected_core == 'mame' and gid in save_stats:
                detected_core = 'arcade'  # pre-upgrade MAME folders launched FBNeo
                if not core_override:
                    core = detected_core
            engine = gm.get('engine', '')
            if engine not in GAME_ENGINES.get(core, ()):
                engine = ''
            if core == 'mame' and not engine:
                engine = 'mame2003_plus'
            profile = save_profile(gid, engine)
            sc_info = save_stats.get(profile)
            save_count = sc_info[0] if sc_info else 0
            save_mtime = sc_info[1] if sc_info else 0
            try:
                stat = os.stat(full)
                sz, rom_rev = stat.st_size, str(stat.st_mtime_ns)
            except OSError:
                sz, rom_rev = 0, ""
            # Cover lookup: exact matching basename first, then folder image fallback (when in subfolder)
            raw_name = os.path.splitext(fn)[0]
            cover_fn = dir_images.get(raw_name.lower()) or (fallback_img if root != games_root else "")
            cover = ""
            if cover_fn:
                cp = os.path.join(root, cover_fn)
                cover_rel = "/" + os.path.relpath(cp, nas_root).replace("\\", "/")
                try:
                    cmt = int(os.path.getmtime(cp))
                except OSError:
                    cmt = 0
                cover = f"/api/files/thumb?path={quote(cover_rel, safe='')}&t={cmt}"
            display_name = str(gm.get("display_name") or "").strip() or raw_name
            items.append({
                "id": gid,
                "name": display_name,
                "raw_name": raw_name,
                "filename": fn,
                "path": rel,
                "folder": folder_name,
                "category": gm.get("category") or category,
                "collection": gm.get("collection", ""),
                "tags": gm.get("tags", ""),
                "core": core,
                "detected_core": detected_core,
                'engine': engine, 'save_id': profile,
                'bios': gm.get('bios', ''),
                "platform": CORE_LABELS.get(core, core.upper()),
                "ext": ext.lstrip(".").upper(),
                "size": sz,
                "rom_rev": rom_rev,
                "cover": cover,
                "has_save": save_count > 0,
                "save_count": save_count,
                "save_mtime": save_mtime,
                "favorite": bool(gm.get("favorite")),
                "last_played": int(gm.get("last_played") or 0),
                "play_count": int(gm.get("play_count") or 0),
                "play_seconds": int(gm.get("play_seconds") or 0),
            })
    with _games_lock:
        _games_scan_cache["root"] = nas_root
        _games_scan_cache["ts"] = time.time()
        _games_scan_cache["items"] = items
        _games_scan_cache["rev"] += 1
    return items


def find_game_by_id(nas_root: str, game_id: str):
    gid = str(game_id or "").strip()
    if not gid:
        return None
    for g in scan_games(nas_root):
        if g["id"] == gid:
            return g
    return None


def update_game_meta(nas_root: str, payload: dict) -> dict:
    action = str(payload.get("action") or "update").strip()
    with _games_lock:
        meta = load_games_meta(nas_root)
        if action == "settings":
            st = meta["settings"]
            if "cdn_source" in payload:
                src = str(payload.get("cdn_source") or "local").strip()
                if src in ("local", "jsdelivr", "fastly", "official"):
                    st["cdn_source"] = src
            if "auto_save_interval" in payload:
                try:
                    iv = int(payload.get("auto_save_interval"))
                    st["auto_save_interval"] = max(0, min(1800, iv))
                except (ValueError, TypeError):
                    pass
            _save_json(_games_meta_path(nas_root), meta)
            _games_scan_cache["rev"] += 1
            return {"ok": True, "settings": st}

        gid = re.sub(r"[^a-zA-Z0-9_-]+", "", str(payload.get("id") or ""))[:32]
        if not gid:
            raise ValueError("缺少游戏 ID")
        gm = meta["games"].setdefault(gid, {})
        now = int(time.time())
        if action == "start":
            gm["last_played"] = now
            gm["play_count"] = int(gm.get("play_count") or 0) + 1
        elif action == "ping":
            delta = 0
            try:
                delta = int(payload.get("seconds") or 0)
            except (ValueError, TypeError):
                delta = 0
            delta = max(0, min(600, delta))
            gm["last_played"] = now
            gm["play_seconds"] = int(gm.get("play_seconds") or 0) + delta
        else:
            if "favorite" in payload:
                gm["favorite"] = bool(payload.get("favorite"))
            if "display_name" in payload:
                gm["display_name"] = str(payload.get("display_name") or "").strip()[:80]
            if "core_override" in payload:
                co = str(payload.get("core_override") or "").strip()
                gm["core_override"] = co if (not co or co in CORE_LABELS) else ""
            if 'engine' in payload or 'bios' in payload:
                game = find_game_by_id(nas_root, gid)
                if not game:
                    raise ValueError('找不到游戏，请刷新列表')
                platform = gm.get('core_override') or game['detected_core']
                engine = str(payload.get('engine') or '')
                bios = str(payload.get('bios') or '')
                if engine == 'nova_mgba' and game['ext'] != 'GBA':
                    raise ValueError('备用播放器仅支持解压后的 .gba 文件')
                if engine and engine not in GAME_ENGINES.get(platform, ()):
                    raise ValueError('当前平台不支持此核心')
                if bios and bios not in game_bios(nas_root).get(platform, ()):
                    raise ValueError('未找到对应 BIOS')
                gm.update(engine=engine, bios=bios)
            for field in ('collection', 'tags', 'category'):
                if field in payload:
                    gm[field] = str(payload[field]).strip()[:100]
        _save_json(_games_meta_path(nas_root), meta)
        if action in ('start', 'ping') or set(payload) <= {'id', 'action', 'favorite'}:
            patch_game(nas_root, gid, {k: gm[k] for k in ('favorite', 'last_played', 'play_count', 'play_seconds') if k in gm})
        else:
            invalidate_games_cache()
        return {"ok": True, "game_meta": gm}


@game_locked
def install_rom(tmp, dst):
    if os.path.lexists(dst):
        raise FileExistsError('同名游戏已存在，请改名后重试')
    os.replace(tmp, dst)
    invalidate_games_cache()


def resolve_upload_folder(filename: str, requested_folder: str = "auto") -> str:
    req = (requested_folder or "auto").strip()
    if req == '.bios':
        if not any(filename in names for names in BIOS_FILES.values()):
            raise ValueError('BIOS 文件名不在支持列表中，请检查游戏设置中的提示')
        return '.bios'
    if req and req.lower() != "auto":
        safe_folder = re.sub(r"[^a-zA-Z0-9_-]+", "", req)[:24]
        if safe_folder:
            return safe_folder
    ext = os.path.splitext(filename)[1].lower()
    return EXT_DEFAULT_FOLDER.get(ext, "")


def save_game_cover(nas_root: str, game_id: str, data: bytes, content_type: str = "") -> str:
    g = find_game_by_id(nas_root, game_id)
    if not g:
        raise ValueError("未找到对应游戏")
    full = os.path.join(nas_root, g["path"].lstrip("/"))
    if not os.path.isfile(full):
        raise ValueError("ROM 文件不存在")
    base_no_ext = os.path.splitext(full)[0]
    ext = ".jpg"
    ct = (content_type or "").lower()
    if "png" in ct or data[:8] == b"\x89PNG\r\n\x1a\n":
        ext = ".png"
    elif "webp" in ct or (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
        ext = ".webp"
    for old_ext in (".jpg", ".jpeg", ".png", ".webp"):
        op = base_no_ext + old_ext
        if os.path.isfile(op):
            try:
                os.remove(op)
            except OSError:
                pass
    dst = base_no_ext + ext
    tmp = dst + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, dst)
    cover_rel = "/" + os.path.relpath(dst, nas_root).replace("\\", "/")
    invalidate_games_cache()
    return f"/api/files/thumb?path={quote(cover_rel, safe='')}&t={int(time.time())}"


def _is_rom_filename(fn: str) -> bool:
    ext = os.path.splitext(fn)[1].lower()
    return ext in GAME_EXT_CORE or ext in (".zip", ".bin")


def _cleanup_empty_game_dir(nas_root: str, rom_dir: str):
    """Remove leaf per-game folder (depth >= 3 under /Games, e.g. /Games/GBA/Cat/GameDir) if no ROMs remain."""
    games_root = os.path.realpath(_games_root(nas_root))
    cur = os.path.realpath(rom_dir)
    if not cur.startswith(games_root + os.sep):
        return
    rel_parts = os.path.relpath(cur, games_root).replace("\\", "/").split("/")
    if len(rel_parts) < 3:
        return
    try:
        os.rmdir(cur)
    except OSError:
        pass


@game_locked
def delete_games_batch(nas_root: str, game_ids: list, delete_saves: bool = False) -> dict:
    ids = [str(x).strip() for x in (game_ids or []) if str(x).strip()]
    if not ids:
        raise ValueError("未指定要删除的游戏")
    id_set = set(ids)
    all_games = scan_games(nas_root)
    targets = [g for g in all_games if g["id"] in id_set]
    if not targets:
        raise ValueError("未找到对应游戏")

    deleted_names = []
    touched_dirs = set()
    for g in targets:
        gid = g["id"]
        full = os.path.join(nas_root, g["path"].lstrip("/"))
        parent = os.path.dirname(full)
        if not os.path.isfile(full):
            continue
        os.remove(full)
        invalidate_games_cache()
        touched_dirs.add(parent)
        if delete_saves:
            stem = os.path.splitext(full)[0]
            shared = any(_is_rom_filename(f) and os.path.splitext(f)[0].casefold() == os.path.basename(stem).casefold()
                         for f in os.listdir(parent))
            if not shared:
                for ext in ('.sav', '.srm', '.sgm', '.state'):
                    if os.path.isfile(stem + ext):
                        os.remove(stem + ext)
            profiles = {gid, gid+'-battery'}
            for engines in GAME_ENGINES.values():
                profiles.update(save_profile(gid, e) for e in engines)
            folder = os.path.join(nas_root, 'Games', '.saves')
            existing = {name.split('__')[0] for name in os.listdir(folder) if name.startswith(gid+'-')}
            for profile in {gid} | (profiles & existing):
                for slot in GAME_SLOTS:
                    delete_game_save(nas_root, profile, slot)
        deleted_names.append(g["name"])

    for d in touched_dirs:
        _cleanup_empty_game_dir(nas_root, d)

    with _games_lock:
        meta = load_games_meta(nas_root)
        changed = False
        for g in targets:
            if delete_saves and g["id"] in meta["games"]:
                meta["games"].pop(g["id"], None)
                changed = True
        if changed:
            _save_json(_games_meta_path(nas_root), meta)
        _games_scan_cache["items"] = None

    return {
        "ok": True,
        "count": len(deleted_names),
        "deleted": deleted_names[0] if len(deleted_names) == 1 else deleted_names,
    }


def delete_game(nas_root: str, game_id: str, delete_saves: bool = False) -> dict:
    return delete_games_batch(nas_root, [game_id], delete_saves=delete_saves)


_ejs_stats_cache = {"root": "", "ts": 0.0, "val": None}
_music_scan_cache = {"root": "", "ts": 0.0, "val": None}


def _ejs_cache_root(nas_root: str) -> str:
    root = os.path.join(_games_root(nas_root), ".ejs_cache")
    os.makedirs(root, exist_ok=True)
    return root


def get_ejs_cache_stats(nas_root: str, force: bool = False) -> dict:
    now_m = time.monotonic()
    if not force and _ejs_stats_cache["root"] == nas_root and _ejs_stats_cache["val"] is not None and (now_m - _ejs_stats_cache["ts"]) < 60.0:
        return _ejs_stats_cache["val"]
    root = _ejs_cache_root(nas_root)
    files_cnt = pinned = 0
    total_size = 0
    for r, _, files in os.walk(root):
        for fn in files:
            if fn.endswith(".tmp"):
                continue
            p = os.path.join(r, fn)
            try:
                total_size += os.path.getsize(p)
                files_cnt += 1
                pinned += os.path.relpath(p, root) in GAME_ASSETS
            except OSError:
                pass
    val = {"files": files_cnt, "size": total_size, "builtin": pinned}
    _ejs_stats_cache.update(root=nas_root, ts=now_m, val=val)
    return val


def clear_ejs_cache(nas_root: str) -> dict:
    _ejs_stats_cache["ts"] = 0.0
    root = _ejs_cache_root(nas_root)
    for directory, _, files in os.walk(root):
        for name in files:
            path = os.path.join(directory, name)
            rel = os.path.relpath(path, root)
            if rel in GAME_ASSETS or name.endswith('.tmp'):
                continue
            with _get_ejs_file_lock(rel):
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass
    return get_ejs_cache_stats(nas_root)


def _get_ejs_file_lock(rel_path: str) -> threading.Lock:
    with _ejs_locks_guard:
        lk = _ejs_file_locks.get(rel_path)
        if lk is None:
            lk = threading.Lock()
            _ejs_file_locks[rel_path] = lk
        return lk


# Pin both the player and the exact compiled mGBA core; unpack only the requested member.
_MGBA_BUILD = 'arianrhodsandlot/retroarch-emscripten-build'
_MGBA_REV = 'dd441319a61ba53560509c2d91c7903af719ca31'
_PLAYER_FILES = {
    'nostalgist.umd.js': '37ad8729399fa8164cf818932dc856c9cbcb243613866518d48020fe5025d9e1',
    'mgba_libretro.js': '4d4d2dc2d55f9cb4a09389c6df1915a727256daeb26daf265e6fa7254ab1c353',
    'mgba_libretro.wasm': 'e83885d857ce8cfb353a2139d8b00f467c9122c0cb3889813f736f140b6deb84',
}


# Stable runtime and common handheld/console cores; no binary blobs in git.
with open(os.path.join(os.path.dirname(__file__), 'backend', 'game_assets.json'), encoding='utf-8') as _manifest:
    GAME_ASSETS = json.load(_manifest)
GAME_ASSETS.update({'nova-v1/' + name: digest for name, digest in _PLAYER_FILES.items()})


@functools.lru_cache(maxsize=128)
def _verified_asset(path, digest, mtime_ns, size, inode):
    with open(path, 'rb') as stream:
        return hashlib.sha256(stream.read()).hexdigest() == digest


def _fetch_player(clean, target, proxy_url):
    name = clean.split('/', 1)[1]
    if name not in _PLAYER_FILES:
        raise ValueError('未知的播放器文件')
    if name.startswith('mgba'):
        urls = [f'https://raw.githubusercontent.com/{_MGBA_BUILD}/{_MGBA_REV}/retroarch/mgba_libretro.zip',
                f'https://cdn.jsdelivr.net/gh/{_MGBA_BUILD}@{_MGBA_REV}/retroarch/mgba_libretro.zip']
    else:
        urls = [f'https://{host}/nostalgist@0.23.0/dist/{name}' for host in ('cdn.jsdelivr.net/npm', 'unpkg.com')]
    for px in dict.fromkeys([proxy_url, '']):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({'https': px} if px else {}))
        for url in urls:
            try:
                with opener.open(url, timeout=15) as resp:
                    data = resp.read(2 * 1024 * 1024)
                if name.startswith('mgba'):
                    if hashlib.sha256(data).hexdigest() != 'e2fc20e2a01f3d1473a57bbb6f288a6a1f6a21708f6c083ff4afb59bc8c51898':
                        continue
                    with zipfile.ZipFile(io.BytesIO(data)) as bundle:
                        data = bundle.read(name)
                if hashlib.sha256(data).hexdigest() != _PLAYER_FILES[name]:
                    continue
            except OSError:
                continue
            with open(target + '.tmp', 'wb') as stream:
                stream.write(data)
            os.replace(target + '.tmp', target)
            return
    raise RuntimeError('备用播放器下载或校验失败，请切回原版')


def fetch_ejs_asset(nas_root: str, rel_path: str, proxy_url: str = "") -> tuple:
    clean = (rel_path or "").strip().lstrip("/")
    if not clean or ".." in clean or "\\" in clean or "\x00" in clean:
        raise ValueError("非法的资源路径")
    if not re.match(r"^[a-zA-Z0-9._/@+-]+$", clean):
        raise ValueError("资源路径包含非法字符")
    cache_root = os.path.realpath(_ejs_cache_root(nas_root))
    target = os.path.realpath(os.path.join(cache_root, clean))
    if not (target == cache_root or target.startswith(cache_root + os.sep)):
        raise ValueError("越界路径")

    ctype = mimetypes.guess_type(clean)[0] or "application/octet-stream"
    if clean.endswith(".wasm"):
        ctype = "application/wasm"
    elif clean.endswith(".js") or clean.endswith(".mjs"):
        ctype = "application/javascript; charset=utf-8"
    elif clean.endswith(".css"):
        ctype = "text/css; charset=utf-8"
    elif clean.endswith(".json"):
        ctype = "application/json; charset=utf-8"

    digest = GAME_ASSETS.get(clean)
    lk = _get_ejs_file_lock(clean)
    with lk:
        try:
            st = os.stat(target)
        except FileNotFoundError:
            st = None
        if st and st.st_size and os.path.isfile(target) and (not digest or _verified_asset(
                target, digest, st.st_mtime_ns, st.st_size, st.st_ino)):
            return target, ctype, True
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if callable(proxy_url):
            proxy_url = proxy_url()
        if clean.startswith('nova-v1/'):
            _fetch_player(clean, target, proxy_url)
            return target, ctype, False
        last_err = None
        # Try configured proxy first (if any), then direct
        proxy_modes = []
        if proxy_url:
            proxy_modes.append(proxy_url)
        proxy_modes.append("")

        for base_url in EJS_UPSTREAMS:
            url = base_url + quote(clean, safe="/._-@+")
            for px in proxy_modes:
                try:
                    handlers = [urllib.request.ProxyHandler({"http": px, "https": px})] if px else [urllib.request.ProxyHandler({})]
                    opener = urllib.request.build_opener(*handlers)
                    req = urllib.request.Request(
                        url,
                        headers={"User-Agent": "Mozilla/5.0 NovaNAS-EJS-Cache/1.0"},
                    )
                    with opener.open(req, timeout=25) as resp:
                        if getattr(resp, "status", 200) != 200:
                            continue
                        tmp = target + f".{threading.get_ident()}.tmp"
                        with open(tmp, "wb") as out:
                            while True:
                                chunk = resp.read(131072)
                                if not chunk:
                                    break
                                out.write(chunk)
                        expected = int(resp.headers.get('Content-Length') or 0)
                        if resp.headers.get_content_type() == 'text/html' or (expected and expected != os.path.getsize(tmp)):
                            os.unlink(tmp)
                            raise ValueError('模拟器资源不完整')
                        if digest:
                            with open(tmp, 'rb') as downloaded:
                                if hashlib.sha256(downloaded.read()).hexdigest() != digest:
                                    os.unlink(tmp)
                                    raise ValueError('内置模拟器资源版本不匹配')
                        if os.path.getsize(tmp) > 0:
                            os.replace(tmp, target)
                            return target, ctype, False
                        try:
                            os.remove(tmp)
                        except OSError:
                            pass
                except Exception as e:
                    last_err = e
                    continue
        raise RuntimeError(f"下载 EmulatorJS 资源失败 ({clean}): {last_err}")


# ================= 2. Wake-on-LAN (WOL) =================
def _wol_path(base_dir: str) -> str:
    return os.path.join(base_dir, "wol_devices.json")


def list_wol_devices(base_dir: str) -> list:
    return _load_json(_wol_path(base_dir), [])


def normalize_mac(mac: str) -> str:
    clean = re.sub(r"[^0-9a-fA-F]", "", (mac or "").strip())
    if len(clean) != 12:
        raise ValueError("MAC 地址格式无效，应为 12 位十六进制（如 AA:BB:CC:DD:EE:FF）")
    return ":".join(clean[i : i + 2].upper() for i in range(0, 12, 2))


def save_wol_device(base_dir: str, name: str, mac: str, broadcast: str = "255.255.255.255") -> list:
    norm_mac = normalize_mac(mac)
    dev_name = (name or norm_mac).strip()[:50]
    bcast = (broadcast or "255.255.255.255").strip()
    with _wol_lock:
        devs = list_wol_devices(base_dir)
        devs.insert(0, {
            "id": f"wol_{int(time.time() * 1000)}",
            "name": dev_name,
            "mac": norm_mac,
            "broadcast": bcast,
            "last_wake": 0,
        })
        _save_json(_wol_path(base_dir), devs[:20])
    return list_wol_devices(base_dir)


def delete_wol_device(base_dir: str, dev_id: str) -> list:
    with _wol_lock:
        devs = [d for d in list_wol_devices(base_dir) if d.get("id") != dev_id]
        _save_json(_wol_path(base_dir), devs)
    return devs


def send_wol_packet(mac: str, broadcast: str = "255.255.255.255", lan_ip: str = "") -> dict:
    norm_mac = normalize_mac(mac)
    mac_bytes = bytes.fromhex(norm_mac.replace(":", ""))
    packet = b"\xff" * 6 + mac_bytes * 16

    targets = []
    if broadcast:
        targets.append(broadcast.strip())
    if "255.255.255.255" not in targets:
        targets.append("255.255.255.255")
    if lan_ip and lan_ip.count(".") == 3:
        sub_bcast = ".".join(lan_ip.split(".")[:3]) + ".255"
        if sub_bcast not in targets:
            targets.append(sub_bcast)

    sent_to = []
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for tgt in targets:
            for port in (9, 7):
                try:
                    sock.sendto(packet, (tgt, port))
                    if tgt not in sent_to:
                        sent_to.append(tgt)
                except OSError:
                    pass
    finally:
        sock.close()
    return {"ok": True, "mac": norm_mac, "sent_to": sent_to}


def wake_wol_device(base_dir: str, dev_id: str = "", mac: str = "", lan_ip: str = "") -> dict:
    target_mac = mac
    target_bcast = "255.255.255.255"
    target_name = mac
    if dev_id:
        devs = list_wol_devices(base_dir)
        found = next((d for d in devs if d.get("id") == dev_id or d.get("name") == dev_id), None)
        if not found:
            raise ValueError(f"未找到设备：{dev_id}")
        target_mac = found["mac"]
        target_bcast = found.get("broadcast") or "255.255.255.255"
        target_name = found.get("name") or target_mac
    res = send_wol_packet(target_mac, target_bcast, lan_ip=lan_ip)
    if dev_id:
        with _wol_lock:
            devs = list_wol_devices(base_dir)
            for d in devs:
                if d.get("id") == dev_id or d.get("name") == dev_id:
                    d["last_wake"] = int(time.time())
            _save_json(_wol_path(base_dir), devs)
    res["name"] = target_name
    return res


# ================= 3. Private Music Station =================
def scan_music(nas_root: str, force: bool = False) -> list:
    now_m = time.monotonic()
    if not force and _music_scan_cache["root"] == nas_root and _music_scan_cache["val"] is not None and (now_m - _music_scan_cache["ts"]) < 30.0:
        return _music_scan_cache["val"]
    music_root = os.path.join(nas_root, "Music")
    os.makedirs(music_root, exist_ok=True)
    tracks = []
    for root, dirs, files in os.walk(music_root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        folder_cover = ""
        files_lower = {f.lower(): f for f in files}
        for cname in COVER_NAMES:
            if cname in files_lower:
                crel = "/" + os.path.relpath(os.path.join(root, files_lower[cname]), nas_root).replace("\\", "/")
                folder_cover = f"/api/files/thumb?path={quote(crel, safe='')}"
                break

        for fn in sorted(files, key=lambda x: x.lower()):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in MUSIC_EXTS:
                continue
            full = os.path.join(root, fn)
            rel = "/" + os.path.relpath(full, nas_root).replace("\\", "/")
            stem = os.path.splitext(fn)[0]
            # Parse "Artist - Title" if present
            if " - " in stem:
                artist, title = [x.strip() for x in stem.split(" - ", 1)]
            else:
                artist, title = (os.path.basename(root) if root != music_root else "本地音乐"), stem
            # Check matching .lrc & image cover using in-memory files_lower (zero extra FUSE stats)
            stem_low = stem.lower()
            lrc_fn = files_lower.get(stem_low + ".lrc")
            lrc_rel = ("/" + os.path.relpath(os.path.join(root, lrc_fn), nas_root).replace("\\", "/")) if lrc_fn else ""
            cover = folder_cover
            for cext in (".jpg", ".png", ".webp"):
                cfn = files_lower.get(stem_low + cext)
                if cfn:
                    crel = "/" + os.path.relpath(os.path.join(root, cfn), nas_root).replace("\\", "/")
                    cover = f"/api/files/thumb?path={quote(crel, safe='')}"
                    break
            try:
                st = os.stat(full)
                sz, mtime = st.st_size, int(st.st_mtime)
            except OSError:
                sz, mtime = 0, 0
            tracks.append({
                "id": hashlib.md5(rel.encode("utf-8")).hexdigest()[:12],
                "title": title,
                "artist": artist,
                "album": os.path.basename(root) if root != music_root else "默认歌单",
                "path": rel,
                "ext": ext.lstrip(".").upper(),
                "size": sz,
                "mtime": mtime,
                "cover": cover,
                "lrc": lrc_rel,
            })
    tracks.sort(key=lambda x: x["mtime"], reverse=True)
    _music_scan_cache.update(root=nas_root, ts=now_m, val=tracks)
    return tracks


def parse_lrc_file(full_path: str) -> list:
    if not os.path.isfile(full_path):
        return []
    raw = ""
    for enc in ("utf-8", "gb18030", "utf-16"):
        try:
            raw = open(full_path, encoding=enc).read()
            break
        except Exception:
            continue
    lines = []
    pat = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")
    for row in raw.splitlines():
        tags = pat.findall(row)
        text = pat.sub("", row).strip()
        if not tags or not text:
            continue
        for mm, ss in tags:
            sec = int(mm) * 60 + float(ss)
            lines.append({"time": round(sec, 2), "text": text})
    lines.sort(key=lambda x: x["time"])
    return lines


# ================= 4. yt-dlp Online Video/Audio Downloader =================
def list_ytdlp_tasks() -> list:
    with _yt_lock:
        return list(_yt_tasks[:30])


OVERSEAS_DOMAINS = (
    "youtube.com", "youtu.be", "x.com", "twitter.com",
    "instagram.com", "tiktok.com", "twitch.tv", "reddit.com", "vimeo.com",
)


def _ytdlp_cookies_path(base_dir: str) -> str:
    return os.path.join(base_dir, "ytdlp_cookies.txt")


def get_ytdlp_cookies_info(base_dir: str) -> dict:
    p = _ytdlp_cookies_path(base_dir)
    if os.path.isfile(p) and os.path.getsize(p) > 0:
        lines = [l for l in open(p, encoding="utf-8", errors="ignore").read().splitlines() if l.strip() and not l.startswith("#")]
        return {"has_cookies": True, "count": len(lines)}
    return {"has_cookies": False, "count": 0}


def save_ytdlp_cookies(base_dir: str, content: str) -> dict:
    p = _ytdlp_cookies_path(base_dir)
    txt = (content or "").strip()
    if not txt:
        if os.path.isfile(p):
            os.remove(p)
        return {"has_cookies": False, "count": 0}
    with open(p, "w", encoding="utf-8") as f:
        f.write(txt + "\n")
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return get_ytdlp_cookies_info(base_dir)


def _load_douyin_cookies(cookies_file: str) -> dict:
    cookies = {}
    if not cookies_file or not os.path.isfile(cookies_file):
        return cookies
    try:
        with open(cookies_file, "r", encoding="utf-8", errors="ignore") as f:
            for raw in f:
                line = raw.rstrip("\r\n")
                if not line:
                    continue
                if line.startswith("#HttpOnly_"):
                    line = line[len("#HttpOnly_"):]
                elif line.startswith("#"):
                    continue
                parts = line.split("\t")
                if len(parts) >= 7 and "douyin" in parts[0].lower():
                    cookies[parts[5]] = parts[6]
    except Exception:
        pass
    return cookies


def _download_douyin_native(target_url: str, out_dir: str, is_audio: bool, cookies_file: str, task: dict) -> None:
    from curl_cffi import requests as creq

    ua_ios = (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1"
    )
    cookies = _load_douyin_cookies(cookies_file)

    # 1. Resolve short link (v.douyin.com) if needed to obtain numeric aweme_id
    m_vid = re.search(r"/(?:video|note)/(\d{15,22})", target_url)
    if not m_vid:
        task["progress"] = "正在解析抖音短链..."
        r_red = creq.get(target_url, headers={"User-Agent": ua_ios}, allow_redirects=True, timeout=20)
        m_vid = re.search(r"/(?:video|note)/(\d{15,22})", r_red.url) or re.search(r"modal_id=(\d{15,22})", r_red.url)
    if not m_vid:
        raise RuntimeError("无法从抖音链接中提取视频 ID")
    vid = m_vid.group(1)

    # 2. Fetch iesdouyin mobile share page with Douyin cookies
    task["progress"] = f"正在获取抖音视频信息 ({vid})..."
    share_url = f"https://www.iesdouyin.com/share/video/{vid}/"
    r_page = creq.get(share_url, cookies=cookies, headers={"User-Agent": ua_ios}, timeout=20)
    m_data = re.search(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})</script>", r_page.text, re.S)
    if not m_data:
        raise RuntimeError("未获取到抖音页面数据，请检查抖音 Cookies 是否有效")

    data = json.loads(m_data.group(1))
    item = None
    for v in (data.get("loaderData") or {}).values():
        if isinstance(v, dict) and "videoInfoRes" in v:
            items = (v.get("videoInfoRes") or {}).get("item_list") or []
            if items:
                item = items[0]
                break
    if not item:
        raise RuntimeError("抖音未返回视频详情，可能需要更新抖音 Cookies")

    author = (item.get("author") or {}).get("nickname") or "douyin"
    desc = (item.get("desc") or "").strip().replace("\n", " ")
    safe_base = re.sub(r'[\\/:*?"<>|\r\n]+', "_", f"{author}_{desc}" if desc else f"{author}_{vid}").strip(" ._")
    if len(safe_base) > 80:
        safe_base = safe_base[:80].rstrip(" ._")
    if not safe_base:
        safe_base = f"douyin_{vid}"

    urls = ((item.get("video") or {}).get("play_addr") or {}).get("url_list") or []
    if not urls:
        raise RuntimeError("未找到抖音视频播放地址（可能是图文笔记而非视频）")
    play_url = urls[0].replace("/playwm/", "/play/")

    mp4_name = f"{safe_base}_{vid[-6:]}.mp4"
    mp4_path = os.path.join(out_dir, mp4_name)
    task["title"] = mp4_name
    task["progress"] = "开始下载高清无水印视频..."

    r_dl = creq.get(play_url, headers={"User-Agent": ua_ios, "Referer": "https://www.iesdouyin.com/"}, allow_redirects=True, stream=True, timeout=60)
    if r_dl.status_code >= 400:
        raise RuntimeError(f"抖音视频流下载失败: HTTP {r_dl.status_code}")

    total = int(r_dl.headers.get("content-length") or 0)
    downloaded = 0
    tmp_path = mp4_path + ".part"
    with open(tmp_path, "wb") as f:
        for chunk in r_dl.iter_content(chunk_size=131072):
            if not chunk:
                continue
            f.write(chunk)
            downloaded += len(chunk)
            if total > 0:
                pct = min(100.0, downloaded * 100.0 / total)
                task["progress"] = f"{pct:.1f}% ({downloaded / 1048576:.1f}/{total / 1048576:.1f} MB)"
            else:
                task["progress"] = f"已下载 {downloaded / 1048576:.1f} MB"
    os.replace(tmp_path, mp4_path)

    if is_audio:
        ffmpeg_bin = shutil.which("ffmpeg")
        if not ffmpeg_bin:
            raise RuntimeError("未找到 ffmpeg，无法转换为 MP3")
        task["progress"] = "正在提取 MP3 音频..."
        mp3_name = os.path.splitext(mp4_name)[0] + ".mp3"
        mp3_path = os.path.join(out_dir, mp3_name)
        proc = subprocess.run([ffmpeg_bin, "-y", "-i", mp4_path, "-vn", "-ab", "192k", mp3_path], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
        if proc.returncode != 0:
            raise RuntimeError("ffmpeg 提取音频失败")
        try:
            os.remove(mp4_path)
        except OSError:
            pass
        task["title"] = mp3_name

    task["status"] = "done"
    task["progress"] = "已完成（无水印高清），已保存到 " + task["output_dir"]


def start_ytdlp_download(nas_root: str, url: str, mode: str = "video", proxy_url: str = "", base_dir: str = "", default_proxy: str = "") -> dict:
    raw_text = (url or "").strip()
    m_url = re.search(r"https?://[^\s<>\"'\u4e00-\u9fff]+", raw_text)
    target_url = m_url.group(0).rstrip(".,;!?)]}，。！？") if m_url else raw_text
    if not target_url.startswith(("http://", "https://")):
        raise ValueError("未识别到有效的 http:// 或 https:// 链接")

    # Normalize Douyin desktop modal_id links -> /video/<id>, and reject homepage feed URLs with a clear hint
    is_douyin = ("douyin.com" in target_url.lower() or "iesdouyin.com" in target_url.lower())
    if is_douyin:
        m_mid = re.search(r"[?&]modal_id=(\d{15,22})", target_url)
        if m_mid:
            target_url = f"https://www.douyin.com/video/{m_mid.group(1)}"
        elif not re.search(r"v\.douyin\.com/|/video/\d+|/note/\d+|iesdouyin\.com/", target_url):
            raise ValueError("这是抖音首页/列表页链接，不含具体视频 ID。请点击视频右下角「分享 → 复制链接」（支持直接粘贴整段抖音分享文案）再下载。")

    # Auto-apply global proxy for overseas sites (YouTube / X / IG / TikTok etc.)
    effective_proxy = (proxy_url or "").strip()
    if not effective_proxy and default_proxy:
        low_u = target_url.lower()
        if any(dom in low_u for dom in OVERSEAS_DOMAINS):
            effective_proxy = default_proxy.strip()

    yt_bin = shutil.which("yt-dlp")
    if not yt_bin and not is_douyin:
        raise RuntimeError("手机尚未安装 yt-dlp")

    is_audio = (mode == "audio")
    out_dir = os.path.join(nas_root, "Music" if is_audio else "Movies")
    os.makedirs(out_dir, exist_ok=True)

    tid = f"yt_{int(time.time() * 1000)}"
    task = {
        "id": tid,
        "url": target_url,
        "mode": "audio" if is_audio else "video",
        "title": target_url[:60],
        "status": "running",
        "progress": "准备解析链接" + ("（已自动启用代理）..." if effective_proxy else "..."),
        "output_dir": "/Music" if is_audio else "/Movies",
        "error": "",
        "created": int(time.time()),
    }
    with _yt_lock:
        _yt_tasks.insert(0, task)
        del _yt_tasks[30:]

    cookies_file = _ytdlp_cookies_path(base_dir) if base_dir else ""

    def _worker():
        if is_douyin:
            try:
                _download_douyin_native(target_url, out_dir, is_audio, cookies_file, task)
            except Exception as e:
                task["status"] = "failed"
                task["error"] = str(e)[:240]
                task["progress"] = "下载失败"
            return

        out_tmpl = os.path.join(out_dir, "%(title).120s.%(ext)s")
        cmd = [
            yt_bin,
            "--no-playlist",
            "--newline",
            "--no-warnings",
            "--restrict-filenames",
            "-o", out_tmpl,
        ]
        if shutil.which("node"):
            cmd += ["--js-runtimes", "node", "--remote-components", "ejs:github"]
        if effective_proxy:
            cmd += ["--proxy", effective_proxy]
        if cookies_file and os.path.isfile(cookies_file) and os.path.getsize(cookies_file) > 0:
            cmd += ["--cookies", cookies_file]
        if is_audio:
            cmd += ["-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0"]
        else:
            cmd += [
                "-f", "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best",
                "--merge-output-format", "mp4",
            ]
        cmd.append(target_url)

        # Make sure ffmpeg is discoverable if needed (fallback to Termux/Alpine)
        env = os.environ.copy()
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
            last_line = ""
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                last_line = line
                if "[download] Destination:" in line:
                    fname = os.path.basename(line.split("Destination:", 1)[1].strip())
                    task["title"] = fname
                elif "[download]" in line and "%" in line:
                    task["progress"] = line.replace("[download]", "").strip()[:80]
                elif "[ExtractAudio]" in line or "[Merger]" in line:
                    task["progress"] = "正在封装/转码..."
            rc = proc.wait()
            if rc == 0:
                task["status"] = "done"
                task["progress"] = "已完成，已保存到 " + task["output_dir"]
            else:
                task["status"] = "failed"
                task["error"] = last_line[:240] or f"yt-dlp 退出码 {rc}"
                task["progress"] = "下载失败"
        except Exception as e:
            task["status"] = "failed"
            task["error"] = str(e)[:240]
            task["progress"] = "下载异常"

    threading.Thread(target=_worker, daemon=True).start()
    return task
