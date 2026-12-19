"""Pure-stdlib E-Book Reader engine for NovaNAS (EPUB, PDF, MOBI/AZW, TXT).

Provides:
- Fast cached library scanning across <NAS_ROOT>/Books (and optional full NAS scan)
- Native stdlib parsers for:
  * EPUB (container.xml -> OPF metadata, cover image, NCX/EPUB3 NAV TOC, sanitized chapters, embedded assets)
  * MOBI / AZW / PRC (PalmDB + PalmDOC LZ77 decompressor, EXTH metadata, embedded cover/images, smart chapter split)
  * TXT (CJK encoding auto-detection, smart chapter regex + 12KB paragraph-boundary chunking)
  * PDF (lightweight metadata & page-count extraction; raw file streamed with HTTP Range 206 for PDF.js)
- Fast server-side full-text in-book search with context snippets
- Atomic persistence (books_data.json) for reading progress, reading time, bookmarks, highlights, shelves, & preferences
"""

import hashlib
import html as _html
import io
import json
import mimetypes
import os
import posixpath
import re
import secrets
import struct
import threading
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from collections import OrderedDict
from typing import Any, Dict, List, Optional, Tuple

from ..core import config as _config

_INITIAL_CONFIG_NAS_ROOT = _config.NAS_ROOT
_INITIAL_CONFIG_DATA_DIR = _config.DATA_DIR

BOOK_EXTS = (".epub", ".pdf", ".mobi", ".azw", ".prc", ".txt")
BOOKS_DATA_FILENAME = "books_data.json"
BOOKS_DEFAULT_DIR = "Books"

_state_lock = threading.RLock()
_parsed_cache_lock = threading.RLock()
_parsed_cache: "OrderedDict[Tuple[str, int, int], Dict[str, Any]]" = OrderedDict()
_PARSED_CACHE_MAX = 6

# Persistent LRU ZipFile handle pool (avoids re-parsing 38MB+ EPUB central directories on every chapter/image!)
_zip_pool_lock = threading.RLock()
_zip_pool: "OrderedDict[Tuple[str, int, int], Tuple[zipfile.ZipFile, threading.Lock]]" = OrderedDict()
_ZIP_POOL_MAX = 6

# LRU cache for sanitized chapter HTML + char_count (gives <0.05ms hot chapter reads!)
_ch_cache_lock = threading.RLock()
_ch_cache: "OrderedDict[Tuple[str, int, int, int], Tuple[str, str, int]]" = OrderedDict()
_CH_CACHE_MAX = 256

_library_cache_lock = threading.Lock()
_library_cache: Dict[str, Any] = {"ts": 0.0, "nas_root": "", "books": []}
_LIBRARY_CACHE_TTL = 15.0

_SKIP_SCAN_DIRS = frozenset(
    {
        "Backups",
        "thumbs",
        ".git",
        "__pycache__",
        "node_modules",
        "Comics",
        "Games",
        "Music",
        "Photos",
        "Movies",
    }
)

DEFAULT_READER_PREFS: Dict[str, Any] = {
    "theme": "obsidian",      # obsidian | amoled | parchment | porcelain | sage
    "font_family": "kai",     # kai (霞鹜文楷) | zhuque (朱雀仿宋) | fzkai (方正楷体) | xingkai (行楷)
    "font_size": 19,          # 14..28
    "line_height": 1.88,      # 1.4..2.4
    "page_width": 780,        # 600..1120
    "para_spacing": 14,       # 6..28
    "reading_mode": "scroll", # scroll | paginated
    "brightness": 100,        # 35..100 (software eye-care dimmer)
    "indent": True,           # Chinese 2em first-line indent
    "pdf_scale": "fit-width", # fit-width | fit-page | numeric
    "pdf_night": True,
    "tts_rate": 1.15,
    "tts_voice": "zh-CN-XiaoxiaoNeural",
}


def _get_pooled_zip(abs_path: str) -> Tuple[zipfile.ZipFile, threading.Lock, Tuple[str, int, int]]:
    st = os.stat(abs_path)
    key = (abs_path, int(st.st_size), int(st.st_mtime_ns))
    with _zip_pool_lock:
        hit = _zip_pool.get(key)
        if hit is not None:
            _zip_pool.move_to_end(key)
            return hit[0], hit[1], key
        zf = zipfile.ZipFile(abs_path, "r")
        zlock = threading.Lock()
        _zip_pool[key] = (zf, zlock)
        _zip_pool.move_to_end(key)
        while len(_zip_pool) > _ZIP_POOL_MAX:
            _, (old_zf, old_lock) = _zip_pool.popitem(last=False)
            try:
                with old_lock:
                    old_zf.close()
            except Exception:
                pass
        return zf, zlock, key


def _evict_book_caches(abs_path: str) -> None:
    with _zip_pool_lock:
        for k in [k for k in _zip_pool if k[0] == abs_path]:
            old_zf, old_lock = _zip_pool.pop(k)
            try:
                with old_lock:
                    old_zf.close()
            except Exception:
                pass
    with _ch_cache_lock:
        for k in [k for k in _ch_cache if k[0] == abs_path]:
            _ch_cache.pop(k, None)
    with _parsed_cache_lock:
        for k in [k for k in _parsed_cache if k[0] == abs_path]:
            _parsed_cache.pop(k, None)


def get_data_dir() -> str:
    if _config.DATA_DIR != _INITIAL_CONFIG_DATA_DIR:
        return os.path.realpath(_config.DATA_DIR)
    env_dir = os.environ.get("NOVANAS_DATA_DIR")
    if env_dir:
        return os.path.realpath(env_dir)
    return os.path.realpath(_config.DATA_DIR)


def get_nas_root() -> str:
    if _config.NAS_ROOT != _INITIAL_CONFIG_NAS_ROOT:
        return os.path.realpath(_config.NAS_ROOT)
    env_root = os.environ.get("NOVANAS_ROOT")
    if env_root:
        return os.path.realpath(env_root)
    return os.path.realpath(_config.NAS_ROOT)


def get_books_dir() -> str:
    d = os.path.join(get_nas_root(), BOOKS_DEFAULT_DIR)
    os.makedirs(d, exist_ok=True)
    return d


def get_covers_dir() -> str:
    d = os.path.join(get_data_dir(), "book_covers")
    os.makedirs(d, exist_ok=True)
    return d


def _cached_cover_path(book_id: str) -> str:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(book_id or ""))
    return os.path.join(get_covers_dir(), f"{safe_id}.jpg")


def save_book_cover_cache(book_id: str, img_bytes: bytes) -> bool:
    if not book_id or not img_bytes or len(img_bytes) < 256 or len(img_bytes) > 4 * 1024 * 1024:
        return False
    if not img_bytes.startswith((b"\xff\xd8\xff", b"\x89PNG", b"RIFF", b"GIF8")):
        return False
    dest = _cached_cover_path(book_id)
    tmp = f"{dest}.{secrets.token_hex(3)}.tmp"
    with open(tmp, "wb") as f:
        f.write(img_bytes)
    os.replace(tmp, dest)
    try:
        store = _load_books_data()
        rec = store.setdefault("books", {}).setdefault(book_id, {})
        rec["has_cover"] = True
        _save_books_data(store)
    except Exception:
        pass
    invalidate_library_cache()
    with _parsed_cache_lock:
        for k in [k for k, v in _parsed_cache.items() if v.get("book_id") == book_id]:
            _parsed_cache.pop(k, None)
    return True


def _jpeg_dimensions(data: bytes) -> Tuple[int, int]:
    i = 2
    n = len(data)
    while i + 9 < n:
        if data[i] != 0xFF:
            break
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            break
        m = data[i]
        i += 1
        if m in (0xC0, 0xC1, 0xC2):
            if i + 7 <= n:
                h, w = struct.unpack(">HH", data[i + 3:i + 7])
                return w, h
            break
        if m in (0xD8, 0xD9, 0xDA) or (0xD0 <= m <= 0xD7):
            if m in (0xD9, 0xDA):
                break
            continue
        if i + 2 > n:
            break
        ln = struct.unpack(">H", data[i:i + 2])[0]
        if ln < 2:
            break
        i += ln
    return 0, 0


def _extract_pdf_embedded_cover(abs_path: str, book_id: str) -> bool:
    """Fast pure-stdlib extractor for embedded cover JPEGs in the first 4MB of a PDF."""
    try:
        with open(abs_path, "rb") as f:
            head = f.read(4 * 1024 * 1024)
    except OSError:
        return False
    pos = 0
    best_portrait: Optional[bytes] = None
    best_fallback: Optional[bytes] = None
    scanned = 0
    while scanned < 12:
        s = head.find(b"\xff\xd8\xff", pos)
        if s < 0:
            break
        es = head.find(b"endstream", s + 4)
        lim = es if (es > s and es - s <= 3 * 1024 * 1024) else min(len(head), s + 2 * 1024 * 1024)
        e = head.rfind(b"\xff\xd9", s + 4, lim)
        if e < 0:
            e = head.find(b"\xff\xd9", s + 4, lim)
        if e < 0:
            pos = s + 4
            continue
        blob = head[s:e + 2]
        pos = e + 2
        if len(blob) < 4096 or len(blob) > 3 * 1024 * 1024:
            continue
        scanned += 1
        w, h = _jpeg_dimensions(blob)
        if w >= 160 and h >= 200 and h >= int(w * 1.05):
            best_portrait = blob
            break
        if w >= 200 and h >= 200 and (best_fallback is None or len(blob) > len(best_fallback)):
            best_fallback = blob
    chosen = best_portrait or best_fallback
    if not chosen:
        return False
    return save_book_cover_cache(book_id, chosen)


def _books_data_path() -> str:
    return os.path.join(get_data_dir(), BOOKS_DATA_FILENAME)


def _book_id_from_rel(rel_path: str) -> str:
    norm = "/" + rel_path.replace("\\", "/").lstrip("/")
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:16]


def _load_books_data_unlocked() -> Dict[str, Any]:
    path = _books_data_path()
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                d.setdefault("books", {})
                d.setdefault("prefs", dict(DEFAULT_READER_PREFS))
                return d
        except Exception:
            pass
    return {"books": {}, "prefs": dict(DEFAULT_READER_PREFS)}


def _save_books_data_unlocked(data: Dict[str, Any]) -> None:
    path = _books_data_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    from ..atomic_io import save_json_file
    save_json_file(path, data, indent=2)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _load_books_data() -> Dict[str, Any]:
    with _state_lock:
        return _load_books_data_unlocked()


def _save_books_data(data: Dict[str, Any]) -> None:
    with _state_lock:
        _save_books_data_unlocked(data)


def invalidate_library_cache() -> None:
    with _library_cache_lock:
        _library_cache["ts"] = 0.0


def _safe_resolve_rel(rel_path: str) -> Optional[str]:
    nas_root = get_nas_root()
    clean = str(rel_path or "").replace("\\", "/").lstrip("/")
    if not clean or ".." in clean.split("/"):
        return None
    full = os.path.realpath(os.path.join(nas_root, clean))
    if not (full == nas_root or full.startswith(nas_root + os.sep)):
        return None
    return full


# ============================================================
# HTML Sanitization & Asset URL Rewriting
# ============================================================

_DANGEROUS_TAG_RE = re.compile(
    r"<(script|iframe|object|embed|form|input|button|meta|link|base)\b[^>]*>.*?</\1>|"
    r"<(script|iframe|object|embed|meta|link|base)\b[^>]*?/?>",
    re.I | re.S,
)
_STYLE_TAG_RE = re.compile(r"<style\b[^>]*>.*?</style>", re.I | re.S)
_EVENT_ATTR_RE = re.compile(r'\s+on[a-z]+\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s>]+)', re.I)
_INLINE_COLOR_BG_RE = re.compile(
    r"(?:^|;)\s*(?:background(?:-color)?|color|font-family|font-size|line-height|margin-left|margin-right|padding-left|padding-right)\s*:[^;\"']*",
    re.I,
)


def _clean_inline_style(m: re.Match) -> str:
    quote = m.group(1)
    css = m.group(2)
    cleaned = _INLINE_COLOR_BG_RE.sub("", css).strip(" ;")
    return f' style={quote}{cleaned}{quote}' if cleaned else ""


def _sanitize_chapter_html(
    raw_html: str,
    book_id: str,
    base_dir: str = "",
    spine_map: Optional[Dict[str, int]] = None,
) -> str:
    if not raw_html:
        return "<p></p>"
    # Extract <body> content if full HTML document
    m_body = re.search(r"<body\b[^>]*>(.*)</body>", raw_html, re.I | re.S)
    body = m_body.group(1) if m_body else raw_html

    body = _DANGEROUS_TAG_RE.sub("", body)
    body = _STYLE_TAG_RE.sub("", body)
    body = _EVENT_ATTR_RE.sub("", body)
    body = re.sub(r'\s+style=(["\'])(.*?)\1', _clean_inline_style, body, flags=re.I | re.S)
    body = re.sub(r'(?:href|src)\s*=\s*(["\'])\s*javascript:[^"\']*\1', 'href="#"', body, flags=re.I)

    def _rewrite_asset_url(src_val: str) -> str:
        s = _html.unescape(src_val or "").strip()
        if not s or s.startswith(("http://", "https://", "data:", "/api/", "#")):
            return s
        s_clean = s.split("#", 1)[0].split("?", 1)[0]
        joined = posixpath.normpath(posixpath.join(base_dir, s_clean)) if base_dir else posixpath.normpath(s_clean)
        joined = joined.lstrip("/")
        if joined.startswith(".."):
            return ""
        return f"/api/books/asset?id={urllib.parse.quote(book_id)}&path={urllib.parse.quote(joined)}"

    # Rewrite <img src="..."> and SVG <image xlink:href="..." / href="...">
    body = re.sub(
        r'(<img\b[^>]*?\bsrc=)(["\'])([^"\']+)\2',
        lambda m: f'{m.group(1)}{m.group(2)}{_rewrite_asset_url(m.group(3))}{m.group(2)}',
        body,
        flags=re.I,
    )
    body = re.sub(
        r'(<image\b[^>]*?\b(?:xlink:)?href=)(["\'])([^"\']+)\2',
        lambda m: f'{m.group(1)}{m.group(2)}{_rewrite_asset_url(m.group(3))}{m.group(2)}',
        body,
        flags=re.I,
    )

    # Rewrite internal EPUB/MOBI <a href="..."> so in-book TOC & footnote links jump cleanly instead of HTTP 404!
    def _rewrite_anchor(m: re.Match) -> str:
        open_pre, q, raw_href, rest = m.group(1), m.group(2), m.group(3), m.group(4)
        href = _html.unescape(raw_href or "").strip()
        if not href:
            return m.group(0)
        low = href.lower()
        if low.startswith(("http://", "https://", "mailto:")):
            extra = "" if "target=" in (open_pre + rest).lower() else ' target="_blank" rel="noopener noreferrer"'
            return f'{open_pre}{q}{raw_href}{q}{rest}{extra}>'
        if href.startswith("#"):
            frag = urllib.parse.unquote(href[1:]).strip()
            return f'{open_pre}"#bk-jump" data-bk-anchor="{_html.escape(frag, quote=True)}"{rest}>'
        # Relative chapter link like "../Text/part0007.html#11613"
        path_part, _, frag_part = href.partition("#")
        path_clean = urllib.parse.unquote(path_part.split("?", 1)[0]).strip()
        frag = urllib.parse.unquote(frag_part).strip()
        ch_idx = None
        if spine_map and path_clean:
            joined = posixpath.normpath(posixpath.join(base_dir, path_clean)) if base_dir else posixpath.normpath(path_clean)
            joined = joined.lstrip("/")
            ch_idx = spine_map.get(joined)
            if ch_idx is None:
                ch_idx = spine_map.get(joined.lower())
            if ch_idx is None:
                ch_idx = spine_map.get("base:" + posixpath.basename(joined).lower())
        attrs = []
        if ch_idx is not None:
            attrs.append(f'data-bk-ch="{ch_idx}"')
        if frag:
            attrs.append(f'data-bk-anchor="{_html.escape(frag, quote=True)}"')
        attr_str = (" " + " ".join(attrs)) if attrs else ""
        return f'{open_pre}"#bk-jump"{attr_str}{rest}>'

    body = re.sub(
        r'(<a\b[^>]*?\bhref=)(["\'])([^"\']*)\2([^>]*)>',
        _rewrite_anchor,
        body,
        flags=re.I,
    )
    return body.strip() or "<p></p>"


def _html_to_plain(html_str: str) -> str:
    txt = re.sub(r"<(br|p|div|h[1-6]|li|tr)\b[^>]*>", "\n", html_str or "", flags=re.I)
    txt = re.sub(r"<[^>]+>", "", txt)
    txt = _html.unescape(txt)
    return re.sub(r"[ \t\r]+", " ", txt).strip()


# ============================================================
# 1. EPUB Parser (Pure stdlib zipfile + ElementTree)
# ============================================================

def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def _parse_epub(abs_path: str, book_id: str) -> Dict[str, Any]:
    title = os.path.splitext(os.path.basename(abs_path))[0]
    author = ""
    description = ""
    cover_zip_path = ""
    spine_items: List[Dict[str, Any]] = []
    toc_map: Dict[str, str] = {}

    with zipfile.ZipFile(abs_path, "r") as zf:
        names = set(zf.namelist())
        opf_path = ""
        if "META-INF/container.xml" in names:
            try:
                croot = ET.fromstring(zf.read("META-INF/container.xml"))
                for el in croot.iter():
                    if _strip_ns(el.tag) == "rootfile" and el.attrib.get("full-path"):
                        opf_path = el.attrib["full-path"]
                        break
            except Exception:
                pass
        if not opf_path:
            for n in names:
                if n.lower().endswith(".opf"):
                    opf_path = n
                    break

        opf_dir = posixpath.dirname(opf_path) if opf_path else ""
        manifest: Dict[str, Tuple[str, str, str]] = {}  # id -> (zip_path, media_type, properties)
        spine_ids: List[str] = []
        cover_id = ""
        ncx_id = ""
        nav_path = ""

        if opf_path and opf_path in names:
            try:
                oroot = ET.fromstring(zf.read(opf_path))
                for el in oroot.iter():
                    t = _strip_ns(el.tag)
                    if t == "title" and (el.text or "").strip() and title == os.path.splitext(os.path.basename(abs_path))[0]:
                        title = el.text.strip()
                    elif t == "creator" and (el.text or "").strip() and not author:
                        author = el.text.strip()
                    elif t == "description" and (el.text or "").strip() and not description:
                        description = re.sub(r"<[^>]+>", "", el.text).strip()[:240]
                    elif t == "meta":
                        if el.attrib.get("name") == "cover" and el.attrib.get("content"):
                            cover_id = el.attrib["content"]
                    elif t == "item":
                        iid = el.attrib.get("id", "")
                        href = urllib.parse.unquote(el.attrib.get("href", ""))
                        mt = el.attrib.get("media-type", "")
                        props = el.attrib.get("properties", "")
                        full_p = posixpath.normpath(posixpath.join(opf_dir, href)) if opf_dir else posixpath.normpath(href)
                        full_p = full_p.lstrip("/")
                        if iid:
                            manifest[iid] = (full_p, mt, props)
                        if "cover-image" in props.split():
                            cover_zip_path = full_p
                        if "nav" in props.split():
                            nav_path = full_p
                    elif t == "spine":
                        ncx_id = el.attrib.get("toc", "")
                    elif t == "itemref":
                        ref = el.attrib.get("idref", "")
                        if ref:
                            spine_ids.append(ref)
            except Exception:
                pass

        if not cover_zip_path and cover_id and cover_id in manifest:
            cover_zip_path = manifest[cover_id][0]
        if not cover_zip_path:
            for iid, (zp, mt, _) in manifest.items():
                if mt.startswith("image/") and ("cover" in iid.lower() or "cover" in zp.lower()):
                    cover_zip_path = zp
                    break

        # Parse NCX TOC
        ncx_path = manifest[ncx_id][0] if (ncx_id and ncx_id in manifest) else ""
        if not ncx_path:
            for _, (zp, mt, _) in manifest.items():
                if mt == "application/x-dtbncx+xml" or zp.lower().endswith(".ncx"):
                    ncx_path = zp
                    break
        if ncx_path and ncx_path in names:
            ncx_dir = posixpath.dirname(ncx_path)
            try:
                nroot = ET.fromstring(zf.read(ncx_path))
                for np in nroot.iter():
                    if _strip_ns(np.tag) != "navPoint":
                        continue
                    lbl = ""
                    src = ""
                    for ch in np:
                        ct = _strip_ns(ch.tag)
                        if ct == "navLabel":
                            for sub in ch.iter():
                                if _strip_ns(sub.tag) == "text" and (sub.text or "").strip():
                                    lbl = sub.text.strip()
                                    break
                        elif ct == "content":
                            src = urllib.parse.unquote(ch.attrib.get("src", ""))
                    if lbl and src:
                        s_no_frag = src.split("#", 1)[0]
                        zp = posixpath.normpath(posixpath.join(ncx_dir, s_no_frag)).lstrip("/")
                        toc_map.setdefault(zp, lbl)
            except Exception:
                pass

        # Parse EPUB3 NAV TOC if needed
        if nav_path and nav_path in names:
            nav_dir = posixpath.dirname(nav_path)
            try:
                nav_txt = zf.read(nav_path).decode("utf-8", "ignore")
                for m in re.finditer(r'<a\b[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', nav_txt, re.I | re.S):
                    href = urllib.parse.unquote(m.group(1)).split("#", 1)[0]
                    lbl = _html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip()
                    if href and lbl:
                        zp = posixpath.normpath(posixpath.join(nav_dir, href)).lstrip("/")
                        toc_map.setdefault(zp, lbl)
            except Exception:
                pass

        # Build spine chapters
        if spine_ids:
            for sid in spine_ids:
                if sid not in manifest:
                    continue
                zp, mt, _ = manifest[sid]
                if zp in names:
                    ch_title = toc_map.get(zp, "")
                    if not ch_title:
                        # Peek first heading or title
                        try:
                            raw_head = zf.read(zp)[:4096].decode("utf-8", "ignore")
                            mh = re.search(r"<h[1-3]\b[^>]*>(.*?)</h[1-3]>", raw_head, re.I | re.S)
                            if mh:
                                ch_title = _html.unescape(re.sub(r"<[^>]+>", "", mh.group(1))).strip()[:80]
                            if not ch_title:
                                mt_el = re.search(r"<title\b[^>]*>(.*?)</title>", raw_head, re.I | re.S)
                                if mt_el:
                                    ch_title = _html.unescape(re.sub(r"<[^>]+>", "", mt_el.group(1))).strip()[:80]
                        except Exception:
                            pass
                    spine_items.append({
                        "index": len(spine_items),
                        "title": ch_title or f"第 {len(spine_items) + 1} 节",
                        "zip_path": zp,
                    })
        else:
            # Fallback: all xhtml/html files sorted
            html_files = sorted(n for n in names if n.lower().endswith((".xhtml", ".html", ".htm")))
            for zp in html_files:
                spine_items.append({
                    "index": len(spine_items),
                    "title": toc_map.get(zp) or f"第 {len(spine_items) + 1} 节",
                    "zip_path": zp,
                })

    spine_map: Dict[str, int] = {}
    for ch in spine_items:
        zp = ch["zip_path"]
        idx_c = ch["index"]
        spine_map.setdefault(zp, idx_c)
        spine_map.setdefault(zp.lower(), idx_c)
        spine_map.setdefault("base:" + posixpath.basename(zp).lower(), idx_c)

    return {
        "format": "epub",
        "title": title,
        "author": author,
        "description": description,
        "has_cover": bool(cover_zip_path),
        "cover_zip_path": cover_zip_path,
        "chapters": spine_items,
        "spine_map": spine_map,
        "chapter_count": len(spine_items),
        "book_id": book_id,
    }


def _read_epub_chapter_html(abs_path: str, parsed: Dict[str, Any], index: int) -> Tuple[str, str]:
    chapters = parsed.get("chapters") or []
    if index < 0 or index >= len(chapters):
        raise IndexError("章节索引超出范围")
    ch = chapters[index]
    zp = ch["zip_path"]
    zf, zlock, zkey = _get_pooled_zip(abs_path)
    ckey = (zkey[0], zkey[1], zkey[2], index)
    with _ch_cache_lock:
        hit = _ch_cache.get(ckey)
        if hit is not None:
            _ch_cache.move_to_end(ckey)
            return hit[0], hit[1]
    with zlock:
        raw = zf.read(zp).decode("utf-8", "ignore")
    clean = _sanitize_chapter_html(
        raw,
        parsed["book_id"],
        posixpath.dirname(zp),
        spine_map=parsed.get("spine_map"),
    )
    char_cnt = len(re.sub(r"\s+", "", _html_to_plain(clean)))
    with _ch_cache_lock:
        _ch_cache[ckey] = (ch["title"], clean, char_cnt)
        _ch_cache.move_to_end(ckey)
        while len(_ch_cache) > _CH_CACHE_MAX:
            _ch_cache.popitem(last=False)
    return ch["title"], clean


# ============================================================
# 2. MOBI / AZW / PRC Parser (Pure-Python PalmDOC LZ77)
# ============================================================

def _palmdoc_decompress(data: bytes) -> bytes:
    """Fast pure-Python PalmDOC LZ77 decompressor."""
    out = bytearray()
    i = 0
    n = len(data)
    while i < n:
        c = data[i]
        i += 1
        if c == 0:
            out.append(0)
        elif 1 <= c <= 8:
            out.extend(data[i:i + c])
            i += c
        elif c <= 0x7F:
            out.append(c)
        elif c >= 0xC0:
            out.append(0x20)
            out.append(c ^ 0x80)
        else:
            # 0x80..0xBF: 2-byte back-reference
            if i >= n:
                break
            pair = (c << 8) | data[i]
            i += 1
            dist = (pair >> 3) & 0x07FF
            length = (pair & 0x07) + 3
            if dist == 0 or dist > len(out):
                continue
            start = len(out) - dist
            for k in range(length):
                out.append(out[start + k])
    return bytes(out)


def _strip_mobi_trailing(record: bytes, extra_flags: int) -> bytes:
    if not extra_flags or not record:
        return record
    data = record
    flags = extra_flags >> 1
    while flags:
        if flags & 1:
            # Variable-width trailing size
            size = 0
            shift = 0
            pos = len(data) - 1
            while pos >= 0 and shift < 28:
                b = data[pos]
                pos -= 1
                size |= (b & 0x7F) << shift
                shift += 7
                if b & 0x80:
                    break
            if size > 0 and size <= len(data):
                data = data[:-size]
        flags >>= 1
    if extra_flags & 1:
        if data:
            mb_size = (data[-1] & 0x03) + 1
            if mb_size <= len(data):
                data = data[:-mb_size]
    return data


def _split_html_into_chapters(full_html: str, book_id: str) -> List[Dict[str, str]]:
    """Split decompressed MOBI HTML into crisp navigable chapters."""
    # Try <mbp:pagebreak> first
    raw_parts = re.split(r"<mbp:pagebreak\s*/?>", full_html, flags=re.I)
    if len(raw_parts) < 3:
        # Try splitting on <h1> / <h2>
        h_parts = re.split(r"(?=<h[12]\b[^>]*>)", full_html, flags=re.I)
        if len(h_parts) >= 3:
            raw_parts = h_parts

    # Merge tiny fragments and split huge chunks (>22KB) on paragraph boundaries
    chunks: List[str] = []
    buf = ""
    for part in raw_parts:
        part = part.strip()
        if not part:
            continue
        if len(buf) + len(part) < 1200:
            buf = (buf + "\n" + part) if buf else part
            continue
        if buf:
            chunks.append(buf)
            buf = ""
        if len(part) <= 26000:
            chunks.append(part)
        else:
            # Sub-split large section on </p> or <br>
            paras = re.split(r"(?<=</p>)|(?<=</div>)|(?<=<br/>)|(?<=<br>)", part, flags=re.I)
            cur = ""
            for p in paras:
                if len(cur) + len(p) > 20000 and cur:
                    chunks.append(cur)
                    cur = p
                else:
                    cur += p
            if cur.strip():
                chunks.append(cur)
    if buf.strip():
        chunks.append(buf)

    if not chunks:
        chunks = [full_html or "<p>（空文档）</p>"]

    chapters: List[Dict[str, str]] = []
    for idx, ch_html in enumerate(chunks):
        # Rewrite MOBI recindex images -> /api/books/asset?id=...&path=rec:<N>
        ch_html = re.sub(
            r'(<img\b[^>]*?)\brecindex=["\']?(\d+)["\']?([^>]*>)',
            lambda m: f'{m.group(1)}src="/api/books/asset?id={urllib.parse.quote(book_id)}&path=rec:{int(m.group(2))}"{m.group(3)}',
            ch_html,
            flags=re.I,
        )
        mh = re.search(r"<h[1-4]\b[^>]*>(.*?)</h[1-4]>", ch_html, re.I | re.S)
        ch_title = ""
        if mh:
            ch_title = _html.unescape(re.sub(r"<[^>]+>", "", mh.group(1))).strip()[:70]
        if not ch_title:
            plain = _html_to_plain(ch_html)
            first_line = next((ln.strip() for ln in plain.splitlines() if ln.strip()), "")
            ch_title = first_line[:36] if first_line else f"第 {idx + 1} 节"
        chapters.append({
            "index": idx,
            "title": ch_title,
            "html": _sanitize_chapter_html(ch_html, book_id),
        })
    return chapters


def _parse_mobi(abs_path: str, book_id: str) -> Dict[str, Any]:
    with open(abs_path, "rb") as f:
        raw = f.read()

    if len(raw) < 96:
        raise ValueError("MOBI 文件过小或已损坏")

    pdb_name = raw[:32].split(b"\x00", 1)[0].decode("utf-8", "ignore").strip()
    num_records = struct.unpack(">H", raw[76:78])[0]
    if num_records < 2 or 78 + num_records * 8 > len(raw):
        raise ValueError("无效的 PalmDB 记录表")

    offsets = []
    for i in range(num_records):
        off = struct.unpack(">I", raw[78 + i * 8:82 + i * 8])[0]
        offsets.append(off)
    offsets.append(len(raw))

    def get_rec(idx: int) -> bytes:
        if 0 <= idx < num_records:
            return raw[offsets[idx]:offsets[idx + 1]]
        return b""

    rec0 = get_rec(0)
    if len(rec0) < 16:
        raise ValueError("MOBI Header 不完整")

    compression, _, text_len, text_rec_count, _ = struct.unpack(">HHIHH", rec0[:12])
    title = pdb_name or os.path.splitext(os.path.basename(abs_path))[0]
    author = ""
    description = ""
    encoding = "utf-8"
    first_image_idx = -1
    cover_offset = -1
    extra_flags = 0

    if len(rec0) >= 132 and rec0[16:20] == b"MOBI":
        mobi_hdr_len = struct.unpack(">I", rec0[20:24])[0]
        text_enc = struct.unpack(">I", rec0[28:32])[0]
        encoding = "cp1252" if text_enc == 1252 else "utf-8"
        full_name_off, full_name_len = struct.unpack(">II", rec0[84:92])
        if full_name_len > 0 and full_name_off + full_name_len <= len(rec0):
            fn = rec0[full_name_off:full_name_off + full_name_len].decode(encoding, "ignore").strip()
            if fn:
                title = fn
        if len(rec0) >= 112:
            first_image_idx = struct.unpack(">I", rec0[108:112])[0]
        exth_flags = struct.unpack(">I", rec0[128:132])[0]
        if mobi_hdr_len >= 228 and len(rec0) >= 244:
            extra_flags = struct.unpack(">H", rec0[242:244])[0]

        if exth_flags & 0x40:
            exth_off = 16 + mobi_hdr_len
            if exth_off + 12 <= len(rec0) and rec0[exth_off:exth_off + 4] == b"EXTH":
                exth_count = struct.unpack(">I", rec0[exth_off + 8:exth_off + 12])[0]
                pos = exth_off + 12
                for _ in range(exth_count):
                    if pos + 8 > len(rec0):
                        break
                    rtype, rlen = struct.unpack(">II", rec0[pos:pos + 8])
                    if rlen < 8 or pos + rlen > len(rec0):
                        break
                    val = rec0[pos + 8:pos + rlen]
                    pos += rlen
                    if rtype == 100 and not author:
                        author = val.decode(encoding, "ignore").strip()
                    elif rtype == 503:
                        t503 = val.decode(encoding, "ignore").strip()
                        if t503:
                            title = t503
                    elif rtype == 103 and not description:
                        description = re.sub(r"<[^>]+>", "", val.decode(encoding, "ignore")).strip()[:240]
                    elif rtype == 201 and len(val) == 4:
                        cover_offset = struct.unpack(">I", val)[0]

    # Decompress text records
    if compression not in (1, 2):
        raise ValueError(f"暂不支持该 MOBI 压缩编码 (compression={compression})，建议转为 EPUB")

    parts = []
    max_rec = min(text_rec_count, num_records - 1)
    for ridx in range(1, max_rec + 1):
        rec = _strip_mobi_trailing(get_rec(ridx), extra_flags)
        if compression == 1:
            parts.append(rec)
        elif compression == 2:
            parts.append(_palmdoc_decompress(rec))
    text_bytes = b"".join(parts)
    if text_len > 0 and len(text_bytes) > text_len:
        text_bytes = text_bytes[:text_len]

    try:
        full_html = text_bytes.decode(encoding)
    except UnicodeDecodeError:
        full_html = text_bytes.decode("gb18030", "ignore")

    chapters = _split_html_into_chapters(full_html, book_id)

    # Check cover record validity
    cover_rec_idx = -1
    if first_image_idx >= 0 and cover_offset >= 0:
        cand = first_image_idx + cover_offset
        if 0 < cand < num_records:
            cbytes = get_rec(cand)
            if cbytes.startswith((b"\xff\xd8\xff", b"\x89PNG", b"GIF8", b"RIFF")):
                cover_rec_idx = cand

    return {
        "format": "mobi",
        "title": title,
        "author": author,
        "description": description,
        "has_cover": cover_rec_idx > 0,
        "cover_rec_idx": cover_rec_idx,
        "first_image_idx": first_image_idx,
        "chapters": [{"index": c["index"], "title": c["title"]} for c in chapters],
        "_chapter_htmls": [c["html"] for c in chapters],
        "chapter_count": len(chapters),
        "book_id": book_id,
    }


def _read_mobi_image_record(abs_path: str, rec_idx: int) -> Optional[Tuple[bytes, str]]:
    with open(abs_path, "rb") as f:
        f.seek(76)
        hdr = f.read(2)
        if len(hdr) < 2:
            return None
        num_records = struct.unpack(">H", hdr)[0]
        if rec_idx <= 0 or rec_idx >= num_records:
            return None
        f.seek(78 + rec_idx * 8)
        off_bytes = f.read(4)
        if len(off_bytes) < 4:
            return None
        off = struct.unpack(">I", off_bytes)[0]
        if rec_idx + 1 < num_records:
            f.seek(78 + (rec_idx + 1) * 8)
            end_bytes = f.read(4)
            if len(end_bytes) < 4:
                return None
            end = struct.unpack(">I", end_bytes)[0]
        else:
            f.seek(0, os.SEEK_END)
            end = f.tell()
        if end <= off or (end - off) > 32 * 1024 * 1024:
            return None
        f.seek(off)
        data = f.read(end - off)
    if data.startswith(b"\xff\xd8\xff"):
        return data, "image/jpeg"
    if data.startswith(b"\x89PNG"):
        return data, "image/png"
    if data.startswith(b"GIF8"):
        return data, "image/gif"
    if data.startswith(b"RIFF") and b"WEBP" in data[:16]:
        return data, "image/webp"
    return None


# ============================================================
# 3. TXT Parser (Auto CJK Encoding + Smart Chapter Splitter)
# ============================================================

_TXT_CHAPTER_RE = re.compile(
    r"^\s*(?:"
    r"第[零一二三四五六七八九十百千万两〇0-9]{1,8}[章回节卷集部篇幕話话](?:\s*[^\n]{0,40})?|"
    r"(?:Chapter|CHAPTER|Part|PART|Prologue|Epilogue)\s+[0-9IVXLC]+(?:\s*[:：\-—.]?\s*[^\n]{0,40})?|"
    r"(?:序章|序言|前言|楔子|引子|尾声|后记|番外(?:\s*[^\n]{0,30})?)"
    r")\s*$"
)


def _decode_txt_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk", "big5", "utf-16"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "ignore")


def _txt_lines_to_html(title: str, lines: List[str]) -> str:
    out = [f"<h2>{_html.escape(title)}</h2>"]
    for ln in lines:
        s = ln.strip()
        if not s:
            continue
        out.append(f"<p>{_html.escape(s)}</p>")
    return "\n".join(out)


def _parse_txt(abs_path: str, book_id: str) -> Dict[str, Any]:
    with open(abs_path, "rb") as f:
        raw = f.read()
    text = _decode_txt_bytes(raw).replace("\r\n", "\n").replace("\r", "\n")
    lines = text.split("\n")
    base_title = os.path.splitext(os.path.basename(abs_path))[0]

    # Detect chapter headings
    headings: List[Tuple[int, str]] = []
    for idx, ln in enumerate(lines):
        if 1 <= len(ln.strip()) <= 52 and _TXT_CHAPTER_RE.match(ln):
            headings.append((idx, ln.strip()))

    chapters_meta: List[Dict[str, Any]] = []
    chapter_htmls: List[str] = []

    if len(headings) >= 2:
        # Include preface if substantial text before first heading
        if headings[0][0] > 0:
            pre_lines = [l for l in lines[:headings[0][0]] if l.strip()]
            if pre_lines:
                chapters_meta.append({"index": 0, "title": "前言 / 简介"})
                chapter_htmls.append(_txt_lines_to_html("前言 / 简介", pre_lines))
        for i, (line_no, h_title) in enumerate(headings):
            end_no = headings[i + 1][0] if i + 1 < len(headings) else len(lines)
            body_lines = lines[line_no + 1:end_no]
            # Split very huge chapters (> 30k chars) into sub-parts so mobile scroll stays butter-smooth
            cur_lines: List[str] = []
            cur_chars = 0
            part_no = 0
            for bl in body_lines:
                cur_lines.append(bl)
                cur_chars += len(bl) + 1
                if cur_chars >= 28000:
                    part_no += 1
                    t = f"{h_title} ({part_no})" if part_no > 1 else h_title
                    chapters_meta.append({"index": len(chapters_meta), "title": t})
                    chapter_htmls.append(_txt_lines_to_html(t, cur_lines))
                    cur_lines = []
                    cur_chars = 0
            if cur_lines or part_no == 0:
                t = f"{h_title} ({part_no + 1})" if part_no > 0 else h_title
                chapters_meta.append({"index": len(chapters_meta), "title": t})
                chapter_htmls.append(_txt_lines_to_html(t, cur_lines))
    else:
        # Smart ~12KB paragraph-boundary chunking
        cur_lines = []
        cur_chars = 0
        for ln in lines:
            cur_lines.append(ln)
            cur_chars += len(ln) + 1
            if cur_chars >= 12000 and not ln.strip():
                idx_c = len(chapters_meta)
                t = f"第 {idx_c + 1} 部分"
                chapters_meta.append({"index": idx_c, "title": t})
                chapter_htmls.append(_txt_lines_to_html(t, cur_lines))
                cur_lines = []
                cur_chars = 0
        if cur_lines or not chapters_meta:
            idx_c = len(chapters_meta)
            t = base_title if idx_c == 0 else f"第 {idx_c + 1} 部分"
            chapters_meta.append({"index": idx_c, "title": t})
            chapter_htmls.append(_txt_lines_to_html(t, cur_lines))

    return {
        "format": "txt",
        "title": base_title,
        "author": "",
        "description": f"共 {len(text):,} 字 · {len(chapters_meta)} 章节",
        "has_cover": False,
        "chapters": chapters_meta,
        "_chapter_htmls": chapter_htmls,
        "chapter_count": len(chapters_meta),
        "char_count": len(text),
        "book_id": book_id,
    }


# ============================================================
# 4. PDF Lightweight Metadata Parser (Raw streamed for PDF.js)
# ============================================================

def _parse_pdf_meta(abs_path: str, book_id: str) -> Dict[str, Any]:
    title = os.path.splitext(os.path.basename(abs_path))[0]
    author = ""
    pages = 0
    try:
        sz = os.path.getsize(abs_path)
        with open(abs_path, "rb") as f:
            head = f.read(min(sz, 131072))
            tail = b""
            if sz > 131072:
                f.seek(max(0, sz - 131072))
                tail = f.read(131072)
        blob = head + b"\n" + tail
        # Estimate page count from /Type /Pages /Count N
        counts = [int(m.group(1)) for m in re.finditer(rb"/Type\s*/Pages\b[^>]{0,200}?/Count\s+(\d+)", blob)]
        if counts:
            pages = max(counts)
        if not pages:
            pages = len(re.findall(rb"/Type\s*/Page\b(?!s)", blob))

        def _extract_pdf_str(key: bytes) -> str:
            m = re.search(rb"/" + key + rb"\s*\(([^()\\]{1,180})\)", blob)
            if not m:
                return ""
            raw_v = m.group(1)
            if raw_v.startswith(b"\xfe\xff"):
                return raw_v[2:].decode("utf-16-be", "ignore").strip()
            return raw_v.decode("utf-8", "ignore").strip()

        t_meta = _extract_pdf_str(b"Title")
        a_meta = _extract_pdf_str(b"Author")
        if t_meta and len(t_meta) >= 2:
            title = t_meta
        if a_meta:
            author = a_meta
    except Exception:
        pass

    has_cov = os.path.isfile(_cached_cover_path(book_id))
    if not has_cov:
        has_cov = _extract_pdf_embedded_cover(abs_path, book_id)

    return {
        "format": "pdf",
        "title": title,
        "author": author,
        "description": f"PDF 文档 · {pages} 页" if pages else "PDF 文档",
        "has_cover": has_cov,
        "chapters": [],
        "chapter_count": pages,
        "book_id": book_id,
    }


# ============================================================
# Cached Book Parsing & Library Scanning
# ============================================================

def _get_parsed_book(abs_path: str, book_id: str) -> Dict[str, Any]:
    st = os.stat(abs_path)
    key = (abs_path, int(st.st_size), int(st.st_mtime_ns))
    with _parsed_cache_lock:
        hit = _parsed_cache.get(key)
        if hit is not None:
            _parsed_cache.move_to_end(key)
            return hit

    ext = os.path.splitext(abs_path)[1].lower()
    if ext == ".epub":
        parsed = _parse_epub(abs_path, book_id)
    elif ext in (".mobi", ".azw", ".prc"):
        parsed = _parse_mobi(abs_path, book_id)
    elif ext == ".txt":
        parsed = _parse_txt(abs_path, book_id)
    elif ext == ".pdf":
        parsed = _parse_pdf_meta(abs_path, book_id)
    else:
        raise ValueError(f"不支持的电子书格式: {ext}")

    with _parsed_cache_lock:
        _parsed_cache[key] = parsed
        _parsed_cache.move_to_end(key)
        while len(_parsed_cache) > _PARSED_CACHE_MAX:
            _parsed_cache.popitem(last=False)
    return parsed


def _scan_book_files(nas_root: str) -> List[Dict[str, Any]]:
    books_dir = os.path.join(nas_root, BOOKS_DEFAULT_DIR)
    os.makedirs(books_dir, exist_ok=True)
    found: List[Dict[str, Any]] = []
    seen_real = set()

    # Scan /Books thoroughly + other common dirs (depth <= 3) so user's existing ebooks in /Downloads or /Files appear too!
    scan_roots = [books_dir, nas_root]
    for sr in scan_roots:
        if not os.path.isdir(sr):
            continue
        is_primary = (sr == books_dir)
        for cur_root, dirs, files in os.walk(sr):
            rel_dir = os.path.relpath(cur_root, nas_root)
            depth = 0 if rel_dir == "." else rel_dir.count(os.sep) + 1
            if not is_primary:
                dirs[:] = [
                    d for d in dirs
                    if not d.startswith(".") and d not in _SKIP_SCAN_DIRS and d != BOOKS_DEFAULT_DIR and depth < 3
                ]
            else:
                dirs[:] = [d for d in dirs if not d.startswith(".") and depth < 5]

            for fn in files:
                if fn.startswith("."):
                    continue
                ext = os.path.splitext(fn)[1].lower()
                if ext not in BOOK_EXTS:
                    continue
                # For non-/Books folders, ignore tiny random .txt files (< 8KB) like readme/notes
                abs_p = os.path.join(cur_root, fn)
                try:
                    real_p = os.path.realpath(abs_p)
                    if real_p in seen_real:
                        continue
                    st = os.stat(real_p)
                    if not is_primary and ext == ".txt" and st.st_size < 8192:
                        continue
                    seen_real.add(real_p)
                    rel_p = "/" + os.path.relpath(real_p, nas_root).replace("\\", "/")
                    bid = _book_id_from_rel(rel_p)
                    fmt = "mobi" if ext in (".mobi", ".azw", ".prc") else ext.lstrip(".")
                    found.append({
                        "id": bid,
                        "path": rel_p,
                        "abs_path": real_p,
                        "filename": fn,
                        "format": fmt,
                        "size": int(st.st_size),
                        "mtime": int(st.st_mtime),
                        "in_books_dir": is_primary,
                    })
                except OSError:
                    continue
    return found


def _find_book_entry(book_id: str) -> Optional[Dict[str, Any]]:
    nas_root = get_nas_root()
    with _library_cache_lock:
        if _library_cache["nas_root"] == nas_root and (time.time() - _library_cache["ts"]) < _LIBRARY_CACHE_TTL:
            for b in _library_cache["books"]:
                if b["id"] == book_id:
                    if os.path.isfile(b["abs_path"]):
                        return b
                    break
    books = _scan_book_files(nas_root)
    with _library_cache_lock:
        _library_cache["ts"] = time.time()
        _library_cache["nas_root"] = nas_root
        _library_cache["books"] = books
    for b in books:
        if b["id"] == book_id:
            return b
    return None


def find_book_by_rel_path(rel_path: str) -> Optional[Dict[str, Any]]:
    """Lookup (or resolve directly) a book entry by NAS relative path (for File Manager integration)."""
    full = _safe_resolve_rel(rel_path)
    if not full or not os.path.isfile(full):
        return None
    nas_root = get_nas_root()
    norm_rel = "/" + os.path.relpath(full, nas_root).replace("\\", "/")
    bid = _book_id_from_rel(norm_rel)
    ext = os.path.splitext(full)[1].lower()
    if ext not in BOOK_EXTS:
        return None
    st = os.stat(full)
    fmt = "mobi" if ext in (".mobi", ".azw", ".prc") else ext.lstrip(".")
    entry = {
        "id": bid,
        "path": norm_rel,
        "abs_path": full,
        "filename": os.path.basename(full),
        "format": fmt,
        "size": int(st.st_size),
        "mtime": int(st.st_mtime),
        "in_books_dir": norm_rel.startswith(f"/{BOOKS_DEFAULT_DIR}/"),
    }
    invalidate_library_cache()
    return entry


# ============================================================
# Public Service API
# ============================================================

def list_library(force: bool = False) -> Dict[str, Any]:
    nas_root = get_nas_root()
    books_raw: Optional[List[Dict[str, Any]]] = None
    if not force:
        with _library_cache_lock:
            if _library_cache["nas_root"] == nas_root and (time.time() - _library_cache["ts"]) < _LIBRARY_CACHE_TTL:
                books_raw = list(_library_cache["books"])
    if books_raw is None:
        books_raw = _scan_book_files(nas_root)
        with _library_cache_lock:
            _library_cache["ts"] = time.time()
            _library_cache["nas_root"] = nas_root
            _library_cache["books"] = books_raw

    store = _load_books_data()
    saved_map = store.get("books") or {}
    prefs = {**DEFAULT_READER_PREFS, **(store.get("prefs") or {})}

    items: List[Dict[str, Any]] = []
    for b in books_raw:
        bid = b["id"]
        saved = saved_map.get(bid) or {}
        # Fast lightweight metadata: parse EPUB/PDF/MOBI lazily or reuse cached meta
        title = saved.get("title") or os.path.splitext(b["filename"])[0]
        author = saved.get("author") or ""
        description = saved.get("description") or ""
        has_cover = bool(saved.get("has_cover", False))
        chapter_count = int(saved.get("chapter_count") or 0)

        if not has_cover and os.path.isfile(_cached_cover_path(bid)):
            has_cover = True
        elif not has_cover and b["format"] == "pdf" and not saved.get("_pdf_cov_checked"):
            has_cover = _extract_pdf_embedded_cover(b["abs_path"], bid)
            rec = store.setdefault("books", {}).setdefault(bid, {})
            rec["_pdf_cov_checked"] = True
            if has_cover:
                rec["has_cover"] = True
            _save_books_data(store)

        if not saved.get("_meta_mtime") or saved.get("_meta_mtime") != b["mtime"]:
            try:
                # Parse fast metadata for EPUB & PDF & small MOBI/TXT
                if b["format"] in ("epub", "pdf") or b["size"] <= 8 * 1024 * 1024:
                    parsed = _get_parsed_book(b["abs_path"], bid)
                    title = parsed.get("title") or title
                    author = parsed.get("author") or ""
                    description = parsed.get("description") or ""
                    has_cover = bool(parsed.get("has_cover", False))
                    chapter_count = int(parsed.get("chapter_count") or 0)
                    saved_map[bid] = {
                        **saved,
                        "title": title,
                        "author": author,
                        "description": description,
                        "has_cover": has_cover,
                        "chapter_count": chapter_count,
                        "_meta_mtime": b["mtime"],
                    }
            except Exception:
                pass

        progress = saved.get("progress") or {}
        pct = float(progress.get("percent") or 0.0)
        last_read = int(progress.get("updated_at") or 0)
        read_sec = int(saved.get("read_seconds") or 0)
        status = "finished" if pct >= 98.5 else ("reading" if (pct > 0 or last_read > 0) else "unread")

        items.append({
            "id": bid,
            "path": b["path"],
            "filename": b["filename"],
            "format": b["format"],
            "size": b["size"],
            "mtime": b["mtime"],
            "title": title,
            "author": author,
            "description": description,
            "has_cover": has_cover,
            "cover_url": f"/api/books/cover?id={bid}&v={b['mtime']}" if has_cover else "",
            "chapter_count": chapter_count,
            "favorite": bool(saved.get("favorite", False)),
            "shelf": str(saved.get("shelf") or ""),
            "status": status,
            "progress": {
                "chapter": int(progress.get("chapter") or 0),
                "page": int(progress.get("page") or 1),
                "scroll_pct": float(progress.get("scroll_pct") or 0.0),
                "percent": round(pct, 1),
                "chapter_title": str(progress.get("chapter_title") or ""),
                "updated_at": last_read,
            },
            "read_seconds": read_sec,
            "bookmarks_count": len(saved.get("bookmarks") or []),
            "highlights_count": len(saved.get("highlights") or []),
        })

    # Persist newly cached book metadata safely without clobbering concurrent user progress/bookmarks/highlights
    try:
        with _state_lock:
            fresh = _load_books_data_unlocked()
            fresh_books = fresh.setdefault("books", {})
            dirty = False
            for bid, entry_meta in saved_map.items():
                if not isinstance(entry_meta, dict):
                    continue
                target = fresh_books.setdefault(bid, {})
                for mk in ("title", "author", "chapters_count", "total_chars", "cover_cached", "mtime", "size", "format", "rel_path", "meta_sig"):
                    if mk in entry_meta and target.get(mk) != entry_meta[mk]:
                        target[mk] = entry_meta[mk]
                        dirty = True
            if dirty:
                _save_books_data_unlocked(fresh)
    except Exception:
        pass

    items.sort(key=lambda x: (x["progress"]["updated_at"], x["mtime"]), reverse=True)
    return {
        "ok": True,
        "books_dir": f"/{BOOKS_DEFAULT_DIR}",
        "total": len(items),
        "books": items,
        "categories": _clean_categories(store.get("categories")),
        "prefs": prefs,
    }


def get_book_detail(book_id: str) -> Dict[str, Any]:
    entry = _find_book_entry(book_id)
    if not entry:
        raise FileNotFoundError("未找到该电子书文件")
    parsed = _get_parsed_book(entry["abs_path"], book_id)
    store = _load_books_data()
    saved = (store.get("books") or {}).get(book_id) or {}
    prefs = {**DEFAULT_READER_PREFS, **(store.get("prefs") or {})}
    toc = [{"index": c["index"], "title": c["title"]} for c in (parsed.get("chapters") or [])]

    progress = saved.get("progress") or {"chapter": 0, "page": 1, "scroll_pct": 0.0, "percent": 0.0}
    initial_chapters: List[Dict[str, Any]] = []
    if parsed["format"] != "pdf" and len(toc) > 0:
        start_idx = max(0, min(len(toc) - 1, int(progress.get("chapter") or 0)))
        try:
            batch = get_book_chapters_batch(book_id, start_idx, count=5, _entry=entry, _parsed=parsed)
            initial_chapters = batch.get("chapters") or []
        except Exception:
            initial_chapters = []

    return {
        "ok": True,
        "book": {
            "id": book_id,
            "path": entry["path"],
            "filename": entry["filename"],
            "format": parsed["format"],
            "size": entry["size"],
            "mtime": entry["mtime"],
            "title": parsed.get("title") or os.path.splitext(entry["filename"])[0],
            "author": parsed.get("author") or "",
            "description": parsed.get("description") or "",
            "has_cover": bool(parsed.get("has_cover", False)),
            "cover_url": f"/api/books/cover?id={book_id}&v={entry['mtime']}" if parsed.get("has_cover") else "",
            "chapter_count": int(parsed.get("chapter_count") or len(toc)),
            "file_url": f"/api/books/file?id={book_id}",
            "favorite": bool(saved.get("favorite", False)),
            "shelf": str(saved.get("shelf") or ""),
            "read_seconds": int(saved.get("read_seconds") or 0),
            "progress": progress,
            "bookmarks": saved.get("bookmarks") or [],
            "highlights": saved.get("highlights") or [],
        },
        "toc": toc,
        "prefs": prefs,
        "initial_chapters": initial_chapters,
    }


def _read_single_chapter_obj(abs_path: str, parsed: Dict[str, Any], idx: int) -> Dict[str, Any]:
    fmt = parsed["format"]
    chapters = parsed.get("chapters") or []
    total = len(chapters)
    if total == 0:
        return {"index": 0, "total": 1, "title": parsed.get("title", ""), "html": "<p>（空文档）</p>", "char_count": 0}
    idx = max(0, min(total - 1, int(idx)))
    if fmt == "epub":
        ch_title, ch_html = _read_epub_chapter_html(abs_path, parsed, idx)
    else:
        ch_title = chapters[idx]["title"]
        ch_html = (parsed.get("_chapter_htmls") or [])[idx]
    char_cnt = len(re.sub(r"\s+", "", _html_to_plain(ch_html)))
    return {
        "index": idx,
        "total": total,
        "title": ch_title,
        "html": ch_html,
        "char_count": char_cnt,
    }


def get_book_chapter(book_id: str, index: int) -> Dict[str, Any]:
    entry = _find_book_entry(book_id)
    if not entry:
        raise FileNotFoundError("未找到该电子书文件")
    parsed = _get_parsed_book(entry["abs_path"], book_id)
    if parsed["format"] == "pdf":
        raise ValueError("PDF 请通过 /api/books/file 流式渲染")
    obj = _read_single_chapter_obj(entry["abs_path"], parsed, index)
    return {"ok": True, "id": book_id, **obj}


def get_book_chapters_batch(
    book_id: str,
    start: int,
    count: int = 10,
    _entry: Optional[Dict[str, Any]] = None,
    _parsed: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    entry = _entry or _find_book_entry(book_id)
    if not entry:
        raise FileNotFoundError("未找到该电子书文件")
    parsed = _parsed or _get_parsed_book(entry["abs_path"], book_id)
    if parsed["format"] == "pdf":
        raise ValueError("PDF 请通过 /api/books/file 流式渲染")
    chapters = parsed.get("chapters") or []
    total = len(chapters)
    if total == 0:
        return {"ok": True, "id": book_id, "total": 0, "chapters": []}
    s = max(0, min(total - 1, int(start or 0)))
    cnt = max(1, min(16, int(count or 10)))
    end = min(total, s + cnt)
    out: List[Dict[str, Any]] = []
    byte_budget = 0
    for i in range(s, end):
        item = _read_single_chapter_obj(entry["abs_path"], parsed, i)
        out.append(item)
        byte_budget += len(item["html"])
        # Cap single batch payload around ~450KB raw (~90KB gzip) so mobile stays snappy
        if len(out) >= 3 and byte_budget >= 450_000:
            break
    return {"ok": True, "id": book_id, "total": total, "chapters": out}


def get_book_cover(book_id: str) -> Optional[Tuple[bytes, str]]:
    cp = _cached_cover_path(book_id)
    if os.path.isfile(cp):
        try:
            with open(cp, "rb") as f:
                data = f.read()
            if data.startswith(b"\x89PNG"):
                return data, "image/png"
            if data.startswith(b"RIFF"):
                return data, "image/webp"
            return data, "image/jpeg"
        except OSError:
            pass
    entry = _find_book_entry(book_id)
    if not entry:
        return None
    parsed = _get_parsed_book(entry["abs_path"], book_id)
    if not parsed.get("has_cover"):
        return None
    fmt = parsed["format"]
    if fmt == "epub" and parsed.get("cover_zip_path"):
        zp = parsed["cover_zip_path"]
        zf, zlock, _ = _get_pooled_zip(entry["abs_path"])
        with zlock:
            if zp in zf.namelist():
                data = zf.read(zp)
                ct = mimetypes.guess_type(zp)[0] or "image/jpeg"
                return data, ct
    elif fmt == "mobi" and parsed.get("cover_rec_idx", -1) > 0:
        return _read_mobi_image_record(entry["abs_path"], parsed["cover_rec_idx"])
    return None


def get_book_asset(book_id: str, asset_path: str) -> Optional[Tuple[bytes, str]]:
    entry = _find_book_entry(book_id)
    if not entry:
        return None
    parsed = _get_parsed_book(entry["abs_path"], book_id)
    fmt = parsed["format"]
    clean = str(asset_path or "").lstrip("/")
    if not clean or ".." in clean.split("/"):
        return None

    if fmt == "epub":
        zf, zlock, _ = _get_pooled_zip(entry["abs_path"])
        with zlock:
            if clean in zf.namelist():
                data = zf.read(clean)
                ct = mimetypes.guess_type(clean)[0] or "application/octet-stream"
                return data, ct
    elif fmt == "mobi" and clean.startswith("rec:"):
        try:
            rec_off = int(clean.split(":", 1)[1])
            first_img = int(parsed.get("first_image_idx", -1))
            if first_img >= 0 and rec_off >= 1:
                return _read_mobi_image_record(entry["abs_path"], first_img + rec_off - 1)
        except Exception:
            return None
    return None


def search_in_book(book_id: str, query: str, limit: int = 40) -> Dict[str, Any]:
    q = str(query or "").strip()
    if not q:
        return {"ok": True, "query": "", "total": 0, "matches": []}
    entry = _find_book_entry(book_id)
    if not entry:
        raise FileNotFoundError("未找到该电子书文件")
    parsed = _get_parsed_book(entry["abs_path"], book_id)
    fmt = parsed["format"]
    if fmt == "pdf":
        return {"ok": True, "query": q, "total": 0, "matches": [], "note": "PDF 请使用页内搜索"}

    q_low = q.lower()
    chapters = parsed.get("chapters") or []
    matches: List[Dict[str, Any]] = []
    cap = max(1, min(100, int(limit or 40)))

    for idx, ch in enumerate(chapters):
        if len(matches) >= cap:
            break
        try:
            if fmt == "epub":
                _, ch_html = _read_epub_chapter_html(entry["abs_path"], parsed, idx)
            else:
                ch_html = (parsed.get("_chapter_htmls") or [])[idx]
            plain = _html_to_plain(ch_html)
            plain_low = plain.lower()
            start = 0
            per_ch = 0
            while per_ch < 4 and len(matches) < cap:
                pos = plain_low.find(q_low, start)
                if pos < 0:
                    break
                s0 = max(0, pos - 36)
                s1 = min(len(plain), pos + len(q) + 56)
                snippet = ("…" if s0 > 0 else "") + plain[s0:s1].replace("\n", " ") + ("…" if s1 < len(plain) else "")
                matches.append({
                    "chapter": idx,
                    "chapter_title": ch.get("title") or f"第 {idx + 1} 节",
                    "snippet": snippet,
                    "offset": pos,
                })
                start = pos + len(q)
                per_ch += 1
        except Exception:
            continue

    return {"ok": True, "query": q, "total": len(matches), "matches": matches}


def save_reading_progress(book_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    with _state_lock:
        store = _load_books_data_unlocked()
        books = store.setdefault("books", {})
        rec = books.setdefault(book_id, {})
        prog = rec.setdefault("progress", {})

        if "chapter" in payload:
            prog["chapter"] = max(0, int(payload.get("chapter") or 0))
        if "page" in payload:
            prog["page"] = max(1, int(payload.get("page") or 1))
        if "scroll_pct" in payload:
            prog["scroll_pct"] = max(0.0, min(100.0, float(payload.get("scroll_pct") or 0.0)))
        if "percent" in payload:
            prog["percent"] = max(0.0, min(100.0, round(float(payload.get("percent") or 0.0), 1)))
        if "chapter_title" in payload:
            prog["chapter_title"] = str(payload.get("chapter_title") or "")[:120]
        prog["updated_at"] = int(time.time())

        add_sec = int(payload.get("add_seconds") or 0)
        if 0 < add_sec <= 600:
            rec["read_seconds"] = int(rec.get("read_seconds") or 0) + add_sec

        _save_books_data_unlocked(store)
        return {"ok": True, "progress": dict(prog), "read_seconds": int(rec.get("read_seconds") or 0)}


def _clean_categories(raw: Any) -> List[str]:
    out: List[str] = []
    seen = set()
    if isinstance(raw, list):
        for x in raw:
            s = str(x or "").strip()[:24]
            if s and s not in ("全部", "未分类") and s not in seen:
                seen.add(s)
                out.append(s)
    return out


def manage_category(action: str, name: str = "", new_name: str = "") -> Dict[str, Any]:
    act = str(action or "").strip().lower()
    cat = str(name or "").strip()[:24]
    nxt = str(new_name or "").strip()[:24]
    with _state_lock:
        store = _load_books_data_unlocked()
        cats = _clean_categories(store.get("categories"))
        books_map = store.setdefault("books", {})

        if act == "create":
            if not cat or cat in ("全部", "未分类"):
                raise ValueError("分类名称无效（不能使用「全部」或「未分类」）")
            if cat not in cats:
                cats.append(cat)
        elif act == "rename":
            if not cat or cat not in cats:
                raise ValueError("未找到原分类")
            if not nxt or nxt in ("全部", "未分类"):
                raise ValueError("新分类名称无效")
            if nxt != cat:
                if nxt in cats:
                    cats = [c for c in cats if c != cat]
                else:
                    cats = [nxt if c == cat else c for c in cats]
                for rec in books_map.values():
                    if isinstance(rec, dict) and str(rec.get("shelf") or "").strip() == cat:
                        rec["shelf"] = nxt
        elif act == "delete":
            if cat in cats:
                cats = [c for c in cats if c != cat]
            for rec in books_map.values():
                if isinstance(rec, dict) and str(rec.get("shelf") or "").strip() == cat:
                    rec["shelf"] = ""
        else:
            raise ValueError(f"不支持的操作: {act}")

        store["categories"] = cats
        _save_books_data_unlocked(store)
        return {"ok": True, "categories": list(cats)}


def assign_books_category(book_ids: List[str], category: str = "") -> Dict[str, Any]:
    ids = [str(x or "").strip() for x in (book_ids or []) if str(x or "").strip()]
    if not ids:
        raise ValueError("请先选择至少一本书籍")
    cat = str(category or "").strip()[:24]
    if cat in ("全部", "未分类"):
        cat = ""
    with _state_lock:
        store = _load_books_data_unlocked()
        cats = _clean_categories(store.get("categories"))
        if cat and cat not in cats:
            cats.append(cat)
            store["categories"] = cats
        books_map = store.setdefault("books", {})
        for bid in ids:
            rec = books_map.setdefault(bid, {})
            rec["shelf"] = cat
        _save_books_data_unlocked(store)
        return {"ok": True, "updated": len(ids), "category": cat, "categories": list(cats)}


def update_book_meta(book_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    with _state_lock:
        store = _load_books_data_unlocked()
        rec = store.setdefault("books", {}).setdefault(book_id, {})
        if "favorite" in payload:
            rec["favorite"] = bool(payload["favorite"])
        if "shelf" in payload:
            cat = str(payload.get("shelf") or "").strip()[:24]
            if cat in ("全部", "未分类"):
                cat = ""
            rec["shelf"] = cat
            if cat:
                cats = _clean_categories(store.get("categories"))
                if cat not in cats:
                    cats.append(cat)
                    store["categories"] = cats
        _save_books_data_unlocked(store)
        return {"ok": True, "favorite": bool(rec.get("favorite")), "shelf": str(rec.get("shelf") or "")}


def manage_bookmark(book_id: str, action: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    with _state_lock:
        store = _load_books_data_unlocked()
        rec = store.setdefault("books", {}).setdefault(book_id, {})
        bms: List[Dict[str, Any]] = rec.setdefault("bookmarks", [])

        if action == "add":
            bm = {
                "id": "bm_" + secrets.token_hex(5),
                "chapter": max(0, int(payload.get("chapter") or 0)),
                "page": max(1, int(payload.get("page") or 1)),
                "scroll_pct": round(float(payload.get("scroll_pct") or 0.0), 1),
                "chapter_title": str(payload.get("chapter_title") or "")[:100],
                "excerpt": str(payload.get("excerpt") or "").strip()[:140],
                "created_at": int(time.time()),
            }
            bms.insert(0, bm)
            del bms[200:]
        elif action == "delete":
            bm_id = str(payload.get("bookmark_id") or "")
            bms[:] = [x for x in bms if x.get("id") != bm_id]
        else:
            raise ValueError("不支持的书签操作")

        _save_books_data_unlocked(store)
        return {"ok": True, "bookmarks": list(bms)}


def manage_highlight(book_id: str, action: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    with _state_lock:
        store = _load_books_data_unlocked()
        rec = store.setdefault("books", {}).setdefault(book_id, {})
        hls: List[Dict[str, Any]] = rec.setdefault("highlights", [])

        if action == "add":
            quote = str(payload.get("quote") or "").strip()[:800]
            if not quote:
                raise ValueError("划线内容不能为空")
            color = str(payload.get("color") or "gold").strip().lower()
            if color not in ("gold", "sage", "rose", "sky"):
                color = "gold"
            hl = {
                "id": "hl_" + secrets.token_hex(5),
                "chapter": max(0, int(payload.get("chapter") or 0)),
                "chapter_title": str(payload.get("chapter_title") or "")[:100],
                "quote": quote,
                "note": str(payload.get("note") or "").strip()[:500],
                "color": color,
                "created_at": int(time.time()),
            }
            hls.insert(0, hl)
            del hls[500:]
        elif action == "delete":
            hl_id = str(payload.get("highlight_id") or "")
            hls[:] = [x for x in hls if x.get("id") != hl_id]
        else:
            raise ValueError("不支持的划线操作")

        _save_books_data_unlocked(store)
        return {"ok": True, "highlights": list(hls)}


def save_reader_prefs(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _state_lock:
        store = _load_books_data_unlocked()
        prefs = {**DEFAULT_READER_PREFS, **(store.get("prefs") or {})}
        if payload.get("theme") in ("obsidian", "amoled", "parchment", "porcelain", "sage"):
            prefs["theme"] = payload["theme"]
        if payload.get("font_family") in ("kai", "zhuque", "fzkai", "xingkai"):
            prefs["font_family"] = payload["font_family"]
        if "font_size" in payload:
            prefs["font_size"] = max(14, min(28, int(payload["font_size"])))
        if "line_height" in payload:
            prefs["line_height"] = max(1.4, min(2.4, round(float(payload["line_height"]), 2)))
        if "page_width" in payload:
            prefs["page_width"] = max(580, min(1160, int(payload["page_width"])))
        if "para_spacing" in payload:
            prefs["para_spacing"] = max(4, min(30, int(payload["para_spacing"])))
        if payload.get("reading_mode") in ("scroll", "paginated"):
            prefs["reading_mode"] = payload["reading_mode"]
        if "brightness" in payload:
            prefs["brightness"] = max(35, min(100, int(payload["brightness"])))
        if "indent" in payload:
            prefs["indent"] = bool(payload["indent"])
        if "pdf_night" in payload:
            prefs["pdf_night"] = bool(payload["pdf_night"])
        if "tts_rate" in payload:
            prefs["tts_rate"] = max(0.6, min(2.2, round(float(payload["tts_rate"]), 2)))
        if isinstance(payload.get("tts_voice"), str) and payload["tts_voice"].strip():
            prefs["tts_voice"] = payload["tts_voice"].strip()[:64]
        store["prefs"] = prefs
        _save_books_data_unlocked(store)
        return {"ok": True, "prefs": dict(prefs)}


def save_uploaded_book_from_file(filename: str, tmp_path: str, file_size: int) -> Dict[str, Any]:
    base = os.path.basename(str(filename or "").replace("\\", "/")).strip()
    ext = os.path.splitext(base)[1].lower()
    if not base or ext not in BOOK_EXTS:
        raise ValueError(f"仅支持上传以下电子书格式: {', '.join(BOOK_EXTS)}")
    if file_size <= 0:
        raise ValueError("上传文件为空")

    books_dir = get_books_dir()
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base).strip(" .")
    stem, e = os.path.splitext(safe_name)
    raw_stem = stem.encode("utf-8")
    if len(raw_stem) > 160:
        stem = raw_stem[:160].decode("utf-8", errors="ignore").rstrip(" _-.,;") or "ebook"
    safe_name = f"{stem}{e}"
    dest = os.path.join(books_dir, safe_name)
    if os.path.exists(dest):
        dest = os.path.join(books_dir, f"{stem}_{secrets.token_hex(2)}{e}")
    os.replace(tmp_path, dest)

    invalidate_library_cache()
    rel = "/" + os.path.relpath(os.path.realpath(dest), get_nas_root()).replace("\\", "/")
    bid = _book_id_from_rel(rel)
    return {"ok": True, "id": bid, "path": rel, "filename": os.path.basename(dest), "size": file_size}


def save_uploaded_book(filename: str, raw_bytes: bytes) -> Dict[str, Any]:
    base = os.path.basename(str(filename or "").replace("\\", "/")).strip()
    ext = os.path.splitext(base)[1].lower()
    if not base or ext not in BOOK_EXTS:
        raise ValueError(f"仅支持上传以下电子书格式: {', '.join(BOOK_EXTS)}")
    if not raw_bytes:
        raise ValueError("上传文件为空")

    books_dir = get_books_dir()
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base).strip(" .")
    stem, e = os.path.splitext(safe_name)
    raw_stem = stem.encode("utf-8")
    if len(raw_stem) > 160:
        stem = raw_stem[:160].decode("utf-8", errors="ignore").rstrip(" _-.,;") or "ebook"
    safe_name = f"{stem}{e}"
    dest = os.path.join(books_dir, safe_name)
    if os.path.exists(dest):
        dest = os.path.join(books_dir, f"{stem}_{secrets.token_hex(2)}{e}")
    tmp = os.path.join(books_dir, f".upload_{secrets.token_hex(6)}.tmp")
    with open(tmp, "wb") as f:
        f.write(raw_bytes)
    os.replace(tmp, dest)

    invalidate_library_cache()
    rel = "/" + os.path.relpath(os.path.realpath(dest), get_nas_root()).replace("\\", "/")
    bid = _book_id_from_rel(rel)
    return {"ok": True, "id": bid, "path": rel, "filename": os.path.basename(dest), "size": len(raw_bytes)}


def delete_book(book_id: str) -> Dict[str, Any]:
    entry = _find_book_entry(book_id)
    if not entry:
        raise FileNotFoundError("未找到该电子书")
    _evict_book_caches(entry["abs_path"])
    cp = _cached_cover_path(book_id)
    if os.path.isfile(cp):
        try:
            os.remove(cp)
        except OSError:
            pass
    os.remove(entry["abs_path"])
    store = _load_books_data()
    (store.get("books") or {}).pop(book_id, None)
    _save_books_data(store)
    invalidate_library_cache()
    return {"ok": True, "deleted": entry["path"]}
