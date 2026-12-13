#!/usr/bin/env python3
"""
NovaNAS Modular Refactor & Platform Upgrade Integration Test Suite.

Pure Python standard library unittest suite (zero external dependencies).
Validates:
  1. Backend compilation & import of backend/** (incl. split domain routers, ops, event_bus, db, search) and server.py shim
  2. Frontend build verification (frontend/build.mjs --check), JS syntax, lazy chunks (static/chunks/*.js + .gz),
     PWA shell (manifest.webmanifest, sw.js), extracted share template (static/share/memo-share.html),
     .gz pre-compression (>60% savings), upgrade DOM IDs, and root safe_deploy.sh shim (--check-only)
  3. Infrastructure artifacts (pc-agent/, deploy/, docs/)
  4. Domain route inventory completeness (295+ routes across all NovaNAS subsystems)
  5. Live isolated ephemeral-port HTTP server boot & end-to-end checks:
     - Static Gzip pre-compression, weak ETag, 304 Not Modified, immutable ?v= cache, JSON Gzip, PWA & lazy chunks
     - Auth & WAN guard, protected APIs, extracted public memo share template (zero {{...}}, inline JS node --check)
     - Real-time SSE (/api/system/stream & /m/<token>/stream), HTTP Range 206, /api/docs, /api/diagnostics/health
     - Resumable chunked uploads (/api/files/upload/{init,chunk,status,complete} + SHA-256 + disk verify)
     - SQLite WAL + Global FTS5 Search (/api/db/status, /api/search/reindex, /api/search across memos/files/apps)
     - Memo Version History & Restore (/api/memos/history, /api/memos/restore)
     - Automated Backups & Self-Heal (/api/ops/backups/run, /api/ops/backups, /api/ops/self-heal)
     - Pure-stdlib EXIF Photo Timeline & Background Thumbnail Pre-Warmer (/api/media/timeline, /api/media/thumbs/{warm,status})
"""

import base64
import gzip
import hashlib
import http.cookiejar
import importlib
import json
import os
import py_compile
import re
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


NOVANAS_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = NOVANAS_DIR / "backend"
FRONTEND_DIR = NOVANAS_DIR / "frontend"
STATIC_DIR = NOVANAS_DIR / "static"
PC_AGENT_DIR = NOVANAS_DIR / "pc-agent"
DEPLOY_DIR = NOVANAS_DIR / "deploy"
DOCS_DIR = NOVANAS_DIR / "docs"

# Critical domain endpoints that MUST exist in the live modular Router.
CRITICAL_ROUTES = [
    # Auth
    "/api/auth/status",
    "/api/login",
    "/api/logout",
    "/api/change_password",
    # System, SSE, Diagnostics, Docs & Ops
    "/api/system",
    "/api/system/stream",
    "/api/docs",
    "/api/diagnostics/health",
    "/api/service",
    "/api/ops/storage",
    "/api/ops/backups",
    "/api/ops/backups/run",
    "/api/ops/self-heal",
    "/api/ui/prefs",
    "/api/wallpapers",
    # Global Search & SQLite WAL Core
    "/api/search",
    "/api/search/reindex",
    "/api/db/status",
    # Files, Resumable Chunked Upload & Downloads
    "/api/files/list",
    "/api/files/raw",
    "/api/files/upload",
    "/api/files/upload/init",
    "/api/files/upload/chunk",
    "/api/files/upload/status",
    "/api/files/upload/complete",
    "/api/files/mkdir",
    "/api/files/archive/list",
    "/api/ytdlp/tasks",
    # Memos, Version History & Life Tools
    "/api/memos",
    "/api/memos/save",
    "/api/memos/share",
    "/api/memos/stream",
    "/api/memos/history",
    "/api/memos/restore",
    "/m/",
    "/api/notes",
    "/api/bills",
    "/api/privacy/vault/status",
    # Proxy, PC & WOL
    "/api/proxy/status",
    "/api/proxy/mode",
    "/api/proxy/select",
    "/api/pc/status",
    "/api/pc/action",
    "/api/pc/checkin",
    "/api/pc/rdp/mint",
    "/api/wol/devices",
    # AI Assistant
    "/api/ai/config",
    "/api/ai/chat",
    "/api/ai/chat/stream",
    "/api/ai/sessions",
    "/api/ai/skills",
    "/api/ai/cron",
    # Rootctl
    "/api/rootctl/status",
    # E-Book Studio (私人书房 + 内置 Z-Library)
    "/api/books/list",
    "/api/books/detail",
    "/api/books/chapter",
    "/api/books/chapters",
    "/api/books/search",
    "/api/books/upload",
    "/api/books/progress",
    "/api/books/prefs",
    "/api/books/zlib/status",
    "/api/books/zlib/login",
    "/api/books/zlib/search",
    "/api/books/zlib/popular",
    "/api/books/zlib/cover",
    "/api/books/zlib/download",
    "/api/books/zlib/jobs",
    "/api/books/tts/voices",
    "/api/books/tts/speak",
    # Music & NetEase Cloud Music
    "/api/music/list",
    "/api/music/lrc",
    "/api/ncm/status",
    "/api/ncm/search",
    # Media & Comics
    "/api/media",
    "/api/media/timeline",
    "/api/media/thumbs/warm",
    "/api/media/thumbs/status",
    "/api/comics/local",
    "/api/pica/config",
    "/api/jm/rank",
    "/api/venera/sources",
    # Extras (Image Studio, Fitness, Anime, Drama, Games, IPTV/TVBox)
    "/api/imgstudio/caps",
    "/api/imgstudio/process",
    "/api/fitness/dashboard",
    "/api/anime/home",
    "/api/drama/status",
    "/api/games/list",
    "/api/iptv/channels",
    "/api/tv/home",
    "/api/tvbox/",
]


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _norm_headers(headers: dict) -> dict:
    return {k.lower(): v for k, v in headers.items()}


# Minimal valid 4x4 Warm Champagne (#d4b483) baseline JPEG (zero external deps)
_BASE_4X4_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwg"
    "JC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIy"
    "MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QA"
    "HwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIh"
    "MUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVW"
    "V1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG"
    "x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQF"
    "BgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAV"
    "YnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOE"
    "hYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq"
    "8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDuKKKK8Q9I/9k="
)


def _build_jpeg_with_exif(dt_str: str = "2024:08:15 09:10:11", endian: str = "II") -> bytes:
    """Synthesize a real decodable JPEG with an EXIF APP1 DateTimeOriginal (0x9003) tag."""
    bo = "<" if endian == "II" else ">"
    dt_bytes = dt_str.encode("ascii") + b"\x00"
    tiff = (
        endian.encode("ascii")
        + struct.pack(bo + "HI", 42, 8)
        + struct.pack(bo + "H", 1)
        + struct.pack(bo + "HHII", 0x8769, 4, 1, 26)
        + struct.pack(bo + "I", 0)
        + struct.pack(bo + "H", 1)
        + struct.pack(bo + "HHII", 0x9003, 2, len(dt_bytes), 44)
        + struct.pack(bo + "I", 0)
        + dt_bytes
    )
    app1 = b"Exif\x00\x00" + tiff
    seg = b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1
    return b"\xff\xd8" + seg + _BASE_4X4_JPEG[2:]


def _extract_inline_scripts(html_text: str) -> list:
    """Return bodies of inline <script> blocks (excluding external src= scripts)."""
    scripts = []
    for m in re.finditer(r"<script([^>]*)>(.*?)</script>", html_text, flags=re.IGNORECASE | re.DOTALL):
        attrs, body = m.group(1), m.group(2)
        if re.search(r"\bsrc\s*=", attrs, flags=re.IGNORECASE):
            continue
        if body.strip():
            scripts.append(body)
    return scripts


def _http_request(
    opener: urllib.request.OpenerDirector,
    url: str,
    method: str = "GET",
    json_body=None,
    raw_body: bytes = None,
    headers=None,
    timeout: float = 8.0,
):
    req_headers = dict(headers or {})
    data = raw_body
    if json_body is not None:
        data = json.dumps(json_body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            return resp.status, dict(resp.headers.items()), resp.read()
    except urllib.error.HTTPError as e:
        try:
            body = e.read()
            hdrs = dict(e.headers.items())
            code = e.code
        finally:
            e.close()
        return code, hdrs, body


class TestBackendStructureAndImports(unittest.TestCase):
    """Compile and import server.py and every module inside backend/."""

    def test_backend_directory_layout_exists(self):
        self.assertTrue(BACKEND_DIR.is_dir(), f"Missing backend/ directory: {BACKEND_DIR}")
        self.assertTrue((BACKEND_DIR / "__init__.py").is_file(), "Missing backend/__init__.py")
        self.assertTrue((BACKEND_DIR / "app.py").is_file(), "Missing backend/app.py")
        self.assertTrue((BACKEND_DIR / "core").is_dir(), "Missing backend/core/")
        self.assertTrue((BACKEND_DIR / "core" / "event_bus.py").is_file(), "Missing backend/core/event_bus.py")
        self.assertTrue((BACKEND_DIR / "core" / "db.py").is_file(), "Missing backend/core/db.py")
        self.assertTrue((BACKEND_DIR / "routers").is_dir(), "Missing backend/routers/")
        self.assertTrue((BACKEND_DIR / "routers" / "search.py").is_file(), "Missing backend/routers/search.py")

    def test_server_py_is_thin_compatibility_entrypoint(self):
        server_py = NOVANAS_DIR / "server.py"
        self.assertTrue(server_py.is_file(), "Missing server.py")
        line_count = len(server_py.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            line_count,
            300,
            f"server.py should be a thin compatibility entrypoint (got {line_count} lines)",
        )

    def test_py_compile_all_backend_and_server_files(self):
        py_files = [NOVANAS_DIR / "server.py"]
        for p in sorted(BACKEND_DIR.rglob("*.py")):
            if "__pycache__" not in p.parts:
                py_files.append(p)
        self.assertGreaterEqual(len(py_files), 10, "Expected modular backend files under backend/")
        for py_file in py_files:
            with self.subTest(file=str(py_file.relative_to(NOVANAS_DIR))):
                py_compile.compile(str(py_file), doraise=True)

    def test_import_all_backend_modules_and_server(self):
        repo_str = str(NOVANAS_DIR)
        if repo_str not in sys.path:
            sys.path.insert(0, repo_str)

        modules = ["backend", "backend.app", "server"]
        for p in sorted(BACKEND_DIR.rglob("*.py")):
            if "__pycache__" in p.parts or p.name == "__init__.py":
                continue
            rel = p.relative_to(NOVANAS_DIR).with_suffix("")
            mod_name = ".".join(rel.parts)
            if mod_name not in modules:
                modules.append(mod_name)

        for mod_name in modules:
            with self.subTest(module=mod_name):
                mod = importlib.import_module(mod_name)
                self.assertIsNotNone(mod)

        server_mod = importlib.import_module("server")
        for sym in ("BASE_DIR", "STATIC_DIR", "read_battery", "_rootctl_req"):
            self.assertTrue(
                hasattr(server_mod, sym),
                f"server.py compatibility shim missing expected export: {sym}",
            )

    def test_round2_split_routers_and_ops_modules(self):
        repo_str = str(NOVANAS_DIR)
        if repo_str not in sys.path:
            sys.path.insert(0, repo_str)

        split_routers = (
            "image_studio",
            "fitness",
            "anime_drama",
            "iptv",
            "fun_archive",
            "ops",
        )
        for name in split_routers:
            r_path = BACKEND_DIR / "routers" / f"{name}.py"
            with self.subTest(router=name):
                self.assertTrue(r_path.is_file(), f"Missing split router: backend/routers/{name}.py")
                mod = importlib.import_module(f"backend.routers.{name}")
                self.assertTrue(
                    hasattr(mod, "register_routes") or hasattr(mod, "router"),
                    f"backend.routers.{name} must export register_routes or router",
                )

        extras_lines = len((BACKEND_DIR / "routers" / "extras.py").read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            extras_lines,
            60,
            f"backend/routers/extras.py should be a thin aggregator after split (got {extras_lines} lines)",
        )

        backup_svc_path = BACKEND_DIR / "services" / "backup_service.py"
        self.assertTrue(backup_svc_path.is_file(), "Missing backend/services/backup_service.py")
        backup_svc = importlib.import_module("backend.services.backup_service")
        for fn in ("run_backup", "list_backups", "start_backup_scheduler"):
            self.assertTrue(hasattr(backup_svc, fn), f"backup_service missing {fn}")


class TestFrontendBuildAndAssets(unittest.TestCase):
    """Verify modular frontend build integrity, .gz pre-compression, DOM IDs, JS syntax, and deploy preflight."""

    def test_frontend_build_check(self):
        build_script = FRONTEND_DIR / "build.mjs"
        pkg_json = FRONTEND_DIR / "package.json"
        self.assertTrue(build_script.is_file(), f"Missing {build_script}")
        self.assertTrue(pkg_json.is_file(), f"Missing {pkg_json}")
        proc = subprocess.run(
            ["node", str(build_script), "--check"],
            cwd=str(NOVANAS_DIR),
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"frontend/build.mjs --check failed (rc={proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )

    def test_static_js_syntax(self):
        for js_name in ("app.js", "tv.js"):
            js_path = STATIC_DIR / js_name
            self.assertTrue(js_path.is_file(), f"Missing {js_path}")
            with self.subTest(js=js_name):
                proc = subprocess.run(
                    ["node", "--check", str(js_path)],
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(
                    proc.returncode,
                    0,
                    f"node --check {js_name} failed:\n{proc.stderr}",
                )

    def test_static_html_and_obsidian_theme_assets(self):
        index_html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
        style_css = (STATIC_DIR / "style.css").read_text(encoding="utf-8")

        self.assertIn("<!DOCTYPE html>", index_html)
        self.assertRegex(
            index_html,
            r'style\.css\?v=[^"\'\s>]+',
            "index.html must include cache-busted style.css?v=...",
        )
        self.assertRegex(
            index_html,
            r'app\.js\?v=[^"\'\s>]+',
            "index.html must include cache-busted app.js?v=...",
        )
        self.assertIn(
            "#d4b483",
            style_css.lower(),
            "style.css must preserve Warm Champagne (#d4b483) Obsidian theme accent",
        )

    def test_gzip_precompressed_static_artifacts(self):
        expected_assets = (
            "index.html",
            "style.css",
            "app.js",
            "tv.js",
            "pc-desktop.html",
        )
        total_raw = 0
        total_gz = 0
        for name in expected_assets:
            raw_path = STATIC_DIR / name
            gz_path = STATIC_DIR / f"{name}.gz"
            with self.subTest(asset=name):
                self.assertTrue(raw_path.is_file(), f"Missing static/{name}")
                self.assertTrue(gz_path.is_file(), f"Missing pre-compressed static/{name}.gz")
                raw_bytes = raw_path.read_bytes()
                gz_bytes = gz_path.read_bytes()
                self.assertGreater(len(gz_bytes), 0, f"static/{name}.gz is empty")
                self.assertEqual(
                    gzip.decompress(gz_bytes),
                    raw_bytes,
                    f"static/{name}.gz decompressed bytes do not match static/{name}",
                )
                total_raw += len(raw_bytes)
                total_gz += len(gz_bytes)

        reduction_pct = (1.0 - (total_gz / total_raw)) * 100.0 if total_raw else 0.0
        self.assertGreater(
            reduction_pct,
            60.0,
            f"Expected >60% gzip size reduction across static bundles, got {reduction_pct:.1f}% "
            f"(raw={total_raw}B, gz={total_gz}B)",
        )

    def test_upgrade_dom_ids_present_in_index_html(self):
        index_html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
        for dom_id in (
            "cmdk-modal",
            "diag-modal",
            "memo-rich-editor",
            "memo-history-modal",
            "btn-memo-history",
            "btn-open-cmdk",
        ):
            with self.subTest(dom_id=dom_id):
                self.assertRegex(
                    index_html,
                    rf'id=["\']{re.escape(dom_id)}["\']',
                    f"Built static/index.html missing required upgrade DOM ID #{dom_id}",
                )

    def test_lazy_chunks_and_pwa_assets(self):
        chunks_dir = STATIC_DIR / "chunks"
        self.assertTrue(chunks_dir.is_dir(), f"Missing lazy chunks directory: {chunks_dir}")
        chunk_files = sorted(p for p in chunks_dir.glob("*.js") if p.is_file())
        self.assertGreaterEqual(
            len(chunk_files),
            3,
            f"Expected >= 3 lazy-loaded JS chunks under static/chunks/, found {len(chunk_files)}",
        )
        for chunk_path in chunk_files:
            with self.subTest(chunk=chunk_path.name):
                gz_path = chunk_path.with_name(f"{chunk_path.name}.gz")
                self.assertTrue(gz_path.is_file(), f"Missing pre-compressed chunk: {gz_path.name}")
                self.assertEqual(
                    gzip.decompress(gz_path.read_bytes()),
                    chunk_path.read_bytes(),
                    f"{gz_path.name} bytes do not match {chunk_path.name}",
                )
                proc = subprocess.run(
                    ["node", "--check", str(chunk_path)],
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(proc.returncode, 0, f"node --check {chunk_path.name} failed:\n{proc.stderr}")

        manifest_path = STATIC_DIR / "manifest.webmanifest"
        self.assertTrue(manifest_path.is_file(), "Missing static/manifest.webmanifest")
        manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertTrue(manifest_data.get("name"), "manifest.webmanifest missing name")
        self.assertTrue(manifest_data.get("display"), "manifest.webmanifest missing display")
        self.assertTrue(manifest_data.get("icons"), "manifest.webmanifest missing icons")

        sw_path = STATIC_DIR / "sw.js"
        self.assertTrue(sw_path.is_file(), "Missing static/sw.js")
        proc_sw = subprocess.run(
            ["node", "--check", str(sw_path)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc_sw.returncode, 0, f"node --check static/sw.js failed:\n{proc_sw.stderr}")

        for pwa_file in (manifest_path, sw_path):
            gz_pwa = pwa_file.with_name(f"{pwa_file.name}.gz")
            if gz_pwa.is_file():
                self.assertEqual(
                    gzip.decompress(gz_pwa.read_bytes()),
                    pwa_file.read_bytes(),
                    f"{gz_pwa.name} bytes mismatch",
                )

    def test_extracted_share_template_artifact(self):
        tpl_path = STATIC_DIR / "share" / "memo-share.html"
        self.assertTrue(tpl_path.is_file(), f"Missing extracted share template: {tpl_path}")
        tpl_text = tpl_path.read_text(encoding="utf-8")
        for token in ("{{PAGE_TITLE}}", "{{SHARE_BOOT_JSON}}", "{{BODY_HTML}}", "{{EDIT_AREA_HTML}}"):
            self.assertIn(token, tpl_text, f"static/share/memo-share.html missing placeholder {token}")

        src_share_dir = FRONTEND_DIR / "src" / "share"
        self.assertTrue(src_share_dir.is_dir(), f"Missing frontend/src/share/ source dir")
        share_js = src_share_dir / "memo-share.js"
        self.assertTrue(share_js.is_file(), "Missing frontend/src/share/memo-share.js")
        proc = subprocess.run(
            ["node", "--check", str(share_js)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"node --check frontend/src/share/memo-share.js failed:\n{proc.stderr}")

    def test_safe_deploy_check_only_passes(self):
        deploy_script = DEPLOY_DIR / "safe_deploy.sh"
        self.assertTrue(deploy_script.is_file(), f"Missing {deploy_script}")
        proc = subprocess.run(
            ["bash", str(deploy_script), "--check-only"],
            cwd=str(NOVANAS_DIR),
            capture_output=True,
            text=True,
            timeout=45,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"deploy/safe_deploy.sh --check-only failed (rc={proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )

        # Verify root safe_deploy.sh is a thin delegating shim and passes --check-only
        root_shim = NOVANAS_DIR / "safe_deploy.sh"
        self.assertTrue(root_shim.is_file(), "Missing root safe_deploy.sh shim")
        self.assertTrue(os.access(root_shim, os.X_OK), "Root safe_deploy.sh must be executable")
        shim_text = root_shim.read_text(encoding="utf-8")
        self.assertLessEqual(
            len(shim_text.splitlines()),
            25,
            f"Root safe_deploy.sh should be a thin shim to deploy/safe_deploy.sh (got {len(shim_text.splitlines())} lines)",
        )
        self.assertIn("deploy/safe_deploy.sh", shim_text)
        proc_shim = subprocess.run(
            ["bash", str(root_shim), "--check-only"],
            cwd=str(NOVANAS_DIR),
            capture_output=True,
            text=True,
            timeout=45,
        )
        self.assertEqual(
            proc_shim.returncode,
            0,
            f"root safe_deploy.sh --check-only failed (rc={proc_shim.returncode}):\nSTDOUT:\n{proc_shim.stdout}\nSTDERR:\n{proc_shim.stderr}",
        )


class TestInfraAndDeployArtifacts(unittest.TestCase):
    """Verify pc-agent/, deploy/, and docs/ deliverables."""

    def test_pc_agent_subproject(self):
        for fname in ("pc_agent.py", "pc_rdp_bridge.js", "rdp_scaler.py", "README.md"):
            self.assertTrue((PC_AGENT_DIR / fname).is_file(), f"Missing pc-agent/{fname}")
        py_compile.compile(str(PC_AGENT_DIR / "pc_agent.py"), doraise=True)
        py_compile.compile(str(PC_AGENT_DIR / "rdp_scaler.py"), doraise=True)
        proc = subprocess.run(
            ["node", "--check", str(PC_AGENT_DIR / "pc_rdp_bridge.js")],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_deploy_scripts_syntax_and_permissions(self):
        for script_name in ("safe_deploy.sh", "sync_to_nas.sh"):
            script_path = DEPLOY_DIR / script_name
            self.assertTrue(script_path.is_file(), f"Missing deploy/{script_name}")
            self.assertTrue(os.access(script_path, os.X_OK), f"deploy/{script_name} must be executable")
            proc = subprocess.run(
                ["bash", "-n", str(script_path)],
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(proc.returncode, 0, f"bash -n {script_name} failed:\n{proc.stderr}")

    def test_architecture_doc_exists(self):
        arch_doc = DOCS_DIR / "ARCHITECTURE.md"
        self.assertTrue(arch_doc.is_file(), "Missing docs/ARCHITECTURE.md")
        content = arch_doc.read_text(encoding="utf-8")
        self.assertGreater(len(content), 2000, "docs/ARCHITECTURE.md looks unexpectedly short")
        for keyword in ("EventBus", "WAL", "FTS5", "ETag", "WYSIWYG", "Command Palette", "PWA", "chunks", "memo-share", "backup", "EXIF"):
            with self.subTest(keyword=keyword):
                self.assertIn(keyword, content, f"docs/ARCHITECTURE.md should document {keyword}")


class TestRouteInventoryCompleteness(unittest.TestCase):
    """Ensure critical routes across all NovaNAS domains are registered in the live Router."""

    def _collect_live_router_routes(self):
        repo_str = str(NOVANAS_DIR)
        if repo_str not in sys.path:
            sys.path.insert(0, repo_str)
        app_mod = importlib.import_module("backend.app")
        router = app_mod.create_router()
        self.assertTrue(hasattr(router, "describe_routes"), "Router must expose describe_routes()")
        return router.describe_routes()

    def test_all_critical_domain_routes_registered(self):
        route_entries = self._collect_live_router_routes()
        self.assertGreaterEqual(
            len(route_entries),
            295,
            f"Expected >= 295 routes in live Router, found only {len(route_entries)}",
        )
        registered = {entry["pattern"] for entry in route_entries if "pattern" in entry}
        missing = []
        for route in CRITICAL_ROUTES:
            matched = any(
                r == route
                or r.rstrip("/") == route.rstrip("/")
                or (route.endswith("/") and r.startswith(route))
                or (route in r)
                for r in registered
            )
            if not matched:
                missing.append(route)
        self.assertEqual(
            missing,
            [],
            f"Missing critical routes in live Router: {missing}",
        )


class TestPersistenceAndSampling(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if str(NOVANAS_DIR) not in sys.path:
            sys.path.insert(0, str(NOVANAS_DIR))

    def test_json_parallel_and_failed_save(self):
        from concurrent.futures import ThreadPoolExecutor
        from backend.atomic_io import save_json_file
        with tempfile.TemporaryDirectory() as d:
            target = Path(d) / 'state.json'
            records = [{'i': i, 'text': str(i) * 4096} for i in range(32)]
            with ThreadPoolExecutor(8) as pool:
                list(pool.map(lambda row: save_json_file(target, row), records))
            with self.assertRaises(TypeError):
                save_json_file(target, {'broken': object()})
            self.assertIn(json.loads(target.read_bytes()), records)
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            self.assertEqual(list(Path(d).iterdir()), [target])

    def test_timeline_paging_search_and_invalidation(self):
        from unittest.mock import patch
        from backend.services import media_service as media
        from backend.core.db import invalidate_file_cache
        with tempfile.TemporaryDirectory() as d, patch.object(media, '_scan_timeline', wraps=media._scan_timeline) as scan:
            album = Path(d) / 'album'
            album.mkdir()
            for i in range(315):
                path = album / f'photo{i:03}.png'
                path.touch()
                os.utime(path, (1700000000, 1700000000))
            first = media.get_photo_timeline(d, limit=120)
            last = media.get_photo_timeline(d, limit=120, offset=240)
            self.assertTrue(first['has_more'])
            self.assertFalse(last['has_more'])
            self.assertEqual(last['groups'][0]['count'], 75)
            hit = media.get_photo_timeline(d, query='PHOTO314')
            self.assertEqual(hit['groups'][0]['items'][0]['path'], '/album/photo314.png')
            self.assertEqual(scan.call_count, 1)
            (album / 'photo314.png').unlink()
            invalidate_file_cache()
            self.assertEqual(media.get_photo_timeline(d, query='photo314')['total'], 0)
            self.assertEqual(scan.call_count, 2)

    def test_subtitles_after_long_seek(self):
        from backend.services.media_service import subtitle_to_vtt
        raw = b'WEBVTT\n\n1\n00:00:01.000 --> 00:00:05.000\nold\n\n2\n00:59:59.000 --> 01:00:03.000\nactive\n'
        result = subtitle_to_vtt(raw, '.vtt', -3600)
        self.assertNotIn('old', result)
        self.assertIn('00:00:00.000 --> 00:00:03.000\nactive', result)

    def test_shared_telemetry(self):
        from concurrent.futures import ThreadPoolExecutor
        from backend.core.event_bus import EventBus
        calls = []
        def sample():
            calls.append(1)
            time.sleep(0.03)
            return {'value': len(calls)}
        bus = EventBus(stats_provider=sample)
        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(lambda _: bus.get_system_snapshot(), range(16)))
        self.assertEqual(len(calls), 1)
        self.assertEqual(results, [{'value': 1}] * 16)

    def test_restore_validates_before_writing_and_handles_retention(self):
        from unittest.mock import patch
        from backend.services import backup_service as bk
        with tempfile.TemporaryDirectory() as d, patch.object(bk, 'get_data_dir', return_value=d), \
                patch.object(bk, 'get_nas_root', return_value=d), patch('backend.core.db.sync_search_index'):
            memo, notes = Path(d) / 'memos_data.json', Path(d) / 'notes.json'
            memo.write_text('{"old": true}')
            notes.write_text('[')
            broken = bk.run_backup()['filename']
            notes.write_text('[]')
            memo.write_text('{}')
            with self.assertRaises(ValueError):
                bk.restore_backup(broken)
            self.assertEqual(memo.read_text(), '{}')
            self.assertEqual(len(list((Path(d) / 'Backups').iterdir())), 1)
            first = bk.run_backup()['filename']
            memo.write_text('{"latest": true}')
            for _ in range(bk.DEFAULT_KEEP_COUNT - 1):
                bk.run_backup()
            result = bk.restore_backup(first)
            self.assertEqual(memo.read_text(), '{}')
            self.assertTrue((Path(d) / 'Backups' / result['safety_backup']).is_file())


class TestGames(unittest.TestCase):
    def test_clean_cache_preserves_verified_offline_runtime(self):
        import fun_features as fun
        from unittest.mock import patch
        digest = hashlib.sha256(b'known').hexdigest()
        with tempfile.TemporaryDirectory() as root, patch.dict(fun.GAME_ASSETS, {'loader.js': digest}), patch.object(fun, 'EJS_UPSTREAMS', []):
            cache = Path(root, 'Games/.ejs_cache')
            cache.mkdir(parents=True)
            loader = cache / 'loader.js'
            loader.write_bytes(b'known')
            (cache / 'extra.data').write_bytes(b'extra')
            self.assertEqual(fun.clear_ejs_cache(root), {'files': 1, 'builtin': 1, 'size': 5})
            self.assertTrue(fun.fetch_ejs_asset(root, 'loader.js')[2])
            loader.write_bytes(b'corrupt')
            with self.assertRaises(RuntimeError):
                fun.fetch_ejs_asset(root, 'loader.js')

    def test_delete_preserves_sidecars_and_rejects_overwrite(self):
        import fun_features as fun
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root, 'Games/GBA/Category/Demo')
            folder.mkdir(parents=True)
            for name in ('demo.gba', 'demo.sav', 'notes.txt', 'demo.png'):
                (folder / name).write_bytes(b'original')
            game, = fun.scan_games(root)
            with self.assertRaises(FileExistsError):
                fun.install_rom(str(folder/'notes.txt'), str(folder/'demo.gba'))
            fun.delete_game(root, game['id'])
            self.assertEqual(sorted(p.name for p in folder.iterdir()), ['demo.png','demo.sav','notes.txt'])

    def test_slot_history_conflict_and_cache(self):
        import fun_features as fun
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root, 'Games')
            folder.mkdir()
            (folder / 'test.gba').write_bytes(b'rom')
            game, = fun.scan_games(root)
            gid = game['id']
            slot = Path(fun.get_game_save_path(root, gid))
            legacy = slot.with_name(gid+'.state')
            legacy.write_bytes(b'old')
            tmp = folder / 'incoming'
            tmp.write_bytes(b'new')
            v = fun.publish_save(root,gid,'1',tmp,fun.save_version(legacy))
            self.assertTrue(fun.scan_games(root)[0]['has_save'])
            with self.assertRaises(fun.SaveConflict):
                fun.publish_save(root,gid,'1',tmp,'0')
            fun.publish_save(root,gid,'1',tmp,v,fun.save_history(slot)[0])
            self.assertEqual(slot.read_bytes(),b'old')
            with self.assertRaises(ValueError):
                fun.delete_game_save(root,gid,'unknown')
            fun.delete_game_save(root,gid,'1')
            self.assertFalse(fun.scan_games(root)[0]['has_save'])
            self.assertFalse(fun.save_history(slot))

    def test_platform_detection_and_engine_separation(self):
        import fun_features as fun
        with tempfile.TemporaryDirectory() as root:
            games = Path(root,'Games')
            examples = {'PSP/a.iso':'psp','Saturn/b.chd':'segaSaturn','PS1/c.chd':'psx',
                        'MAME/d.zip':'mame','Arcade/e.zip':'arcade','WSC/f.wsc':'ws',
                        'NDS/g.nds':'nds','GBA/h.gba':'gba','SegaCD/i.bin':'segaCD'}
            for name in examples:
                rom = games / name
                rom.parent.mkdir(parents=True, exist_ok=True)
                rom.write_bytes(b'sample')
            catalog = fun.scan_games(root)
            self.assertEqual({g['path'][7:]:g['core'] for g in catalog}, examples)
            for game in catalog:
                if game['core'] not in ('nds','gba','mame'):
                    continue
                gid = game['id']
                tmp = games/'incoming'
                tmp.write_bytes(b'first')
                fun.publish_save(root, game['save_id'], 'auto', tmp, '0')
                engine = fun.GAME_ENGINES[game['core']][-1]
                fun.update_game_meta(root, dict(id=gid,engine=engine))
                second = fun.find_game_by_id(root,gid)
                self.assertFalse(second['has_save'])
                self.assertEqual(second['core'],game['core'])
                tmp.write_bytes(b'second')
                fun.publish_save(root, second['save_id'], 'auto', tmp, '0')
                self.assertTrue(fun.find_game_by_id(root,gid)['has_save'])
                with self.assertRaises(ValueError):
                    fun.update_game_meta(root,dict(id=gid,engine='invalid'))
                fun.update_game_meta(root,dict(id=gid,engine=''))
                first = fun.find_game_by_id(root,gid)
                self.assertEqual(first['save_id'],game['save_id'])
                self.assertEqual(Path(fun.get_game_save_path(root,first['save_id'],'auto')).read_bytes(),b'first')
                fun.delete_game(root,gid,delete_saves=True)
                self.assertFalse(Path(fun.get_game_save_path(root,second['save_id'],'auto')).exists())

    def test_game_backup(self):
        from unittest.mock import patch
        from backend.services import backup_service as bk
        with tempfile.TemporaryDirectory() as root, patch.object(bk, 'get_data_dir', return_value=root),                 patch.object(bk, 'get_nas_root', return_value=root), patch('backend.core.db.sync_search_index'):
            slot = Path(root,'Games/.saves/demo__auto.state')
            slot.parent.mkdir(parents=True)
            slot.write_bytes(b'test')
            Path(root,'Games/demo.gba').write_bytes(b'rom')
            Path(root,'Games/.games_meta.json').write_text('{}')
            archive = bk.run_backup()['filename']
            with tarfile.open(Path(root,'Backups',archive)) as tf:
                self.assertNotIn('Games/demo.gba',tf.getnames())
                self.assertIn('Games/.games_meta.json',tf.getnames())
            slot.write_bytes(b'new')
            bk.restore_backup(archive)
            self.assertEqual(slot.read_bytes(),b'test')


class TestLiveIsolatedServerIntegration(unittest.TestCase):
    """Boot the upgraded server in an isolated temp sandbox and verify live HTTP behavior."""

    TEST_PASSWORD = "refactor_test_pass_2026"

    @classmethod
    def setUpClass(cls):
        cls._tmpdir_obj = tempfile.TemporaryDirectory(prefix="novanas_test_")
        cls.sandbox_dir = Path(cls._tmpdir_obj.name)
        cls.nas_root = cls.sandbox_dir / "nas_data"
        cls.nas_root.mkdir(parents=True, exist_ok=True)
        (cls.nas_root / "hello.txt").write_text("novanas integration test\n", encoding="utf-8")
        (cls.nas_root / "quantum_report_2026.txt").write_text(
            "searchable file artifact for global search verification\n",
            encoding="utf-8",
        )
        # Seed synthetic EXIF JPEGs (little-endian II & big-endian MM) for photo timeline & thumb warmer tests
        photos_dir = cls.nas_root / "Photos"
        photos_dir.mkdir(parents=True, exist_ok=True)
        (photos_dir / "exif_test_2024.jpg").write_bytes(
            _build_jpeg_with_exif("2024:08:15 09:10:11", endian="II")
        )
        (photos_dir / "exif_test_2024_mm.jpg").write_bytes(
            _build_jpeg_with_exif("2024:08:15 11:22:33", endian="MM")
        )

        # Copy Python/JS code into isolated sandbox so real novanas/ data is NEVER mutated
        for item in NOVANAS_DIR.iterdir():
            name = item.name
            if name == "backend" and item.is_dir():
                shutil.copytree(
                    item,
                    cls.sandbox_dir / "backend",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
                )
            elif name in ("static", "pc-agent") and item.is_dir():
                os.symlink(item, cls.sandbox_dir / name)
            elif item.is_file() and item.suffix in (".py", ".js", ".mjs"):
                shutil.copy2(item, cls.sandbox_dir / name)

        # Seed isolated memos_data.json with one read-only and one writable shared memo
        now_ts = int(time.time())
        cls.ro_token = "test_ro_memo_token_abc123"
        cls.rw_token = "test_rw_memo_token_xyz789"
        memos_seed = {
            "folders": ["测试"],
            "memos": [
                {
                    "id": "memo_ro_1",
                    "title": "只读测试备忘录",
                    "content": "这是只读分享内容",
                    "folder": "测试",
                    "tags": ["test"],
                    "pinned": False,
                    "trashed": False,
                    "created_at": now_ts,
                    "updated_at": now_ts,
                    "rev": 1,
                    "share_token": cls.ro_token,
                    "share_expires_at": 0,
                    "share_writable": False,
                },
                {
                    "id": "memo_rw_2",
                    "title": "可编辑测试备忘录",
                    "content": "初始可写内容",
                    "folder": "测试",
                    "tags": ["collab"],
                    "pinned": False,
                    "trashed": False,
                    "created_at": now_ts,
                    "updated_at": now_ts,
                    "rev": 1,
                    "share_token": cls.rw_token,
                    "share_expires_at": 0,
                    "share_writable": True,
                },
            ],
        }
        (cls.sandbox_dir / "memos_data.json").write_text(
            json.dumps(memos_seed, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        cls.port = _pick_free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        env = os.environ.copy()
        env["NOVANAS_HOST"] = "127.0.0.1"
        env["NOVANAS_PORT"] = str(cls.port)
        env["NOVANAS_ROOT"] = str(cls.nas_root)
        env["NOVANAS_DATA_DIR"] = str(cls.sandbox_dir)
        env["NOVANAS_INIT_PASS"] = cls.TEST_PASSWORD
        env["PYTHONUNBUFFERED"] = "1"
        env.pop("HTTP_PROXY", None)
        env.pop("HTTPS_PROXY", None)
        env.pop("http_proxy", None)
        env.pop("https_proxy", None)

        cls.server_log = cls.sandbox_dir / "test_server.log"
        cls._log_fp = open(cls.server_log, "wb")
        cls.proc = subprocess.Popen(
            [sys.executable, str(cls.sandbox_dir / "server.py")],
            cwd=str(cls.sandbox_dir),
            env=env,
            stdout=cls._log_fp,
            stderr=subprocess.STDOUT,
        )

        # Wait up to 10s for server readiness
        cls.anon_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        ready = False
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            if cls.proc.poll() is not None:
                break
            try:
                status, _, _ = _http_request(cls.anon_opener, f"{cls.base_url}/api/auth/status", timeout=1.5)
                if status == 200:
                    ready = True
                    break
            except Exception:
                time.sleep(0.2)

        if not ready:
            log_tail = ""
            if cls.server_log.is_file():
                log_tail = cls.server_log.read_text(encoding="utf-8", errors="replace")[-2000:]
            cls.tearDownClass()
            raise RuntimeError(f"Upgraded NovaNAS server failed to start on :{cls.port}\n{log_tail}")

        # Prepare authenticated cookie opener
        cls.cookie_jar = http.cookiejar.CookieJar()
        cls.auth_opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(cls.cookie_jar),
        )
        status, _, body = _http_request(
            cls.auth_opener,
            f"{cls.base_url}/api/login",
            method="POST",
            json_body={"password": cls.TEST_PASSWORD},
        )
        if status != 200:
            cls.tearDownClass()
            raise RuntimeError(f"Failed to login during test setup: HTTP {status} {body!r}")

    @classmethod
    def tearDownClass(cls):
        proc = getattr(cls, "proc", None)
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=3)
        log_fp = getattr(cls, "_log_fp", None)
        if log_fp is not None:
            try:
                log_fp.close()
            except Exception:
                pass
        tmpdir = getattr(cls, "_tmpdir_obj", None)
        if tmpdir is not None:
            tmpdir.cleanup()

    def test_root_and_static_assets(self):
        status, headers, body = _http_request(self.anon_opener, f"{self.base_url}/")
        self.assertEqual(status, 200)
        hdrs = _norm_headers(headers)
        self.assertIn("no-cache", hdrs.get("cache-control", "").lower())
        html = body.decode("utf-8")
        self.assertIn("<!DOCTYPE html>", html)
        self.assertRegex(html, r'style\.css\?v=[^"\'\s>]+')
        self.assertRegex(html, r'app\.js\?v=[^"\'\s>]+')

        css_status, _, css_body = _http_request(self.anon_opener, f"{self.base_url}/static/style.css")
        self.assertEqual(css_status, 200)
        self.assertIn("#d4b483", css_body.decode("utf-8", errors="ignore").lower())

        js_status, _, js_body = _http_request(self.anon_opener, f"{self.base_url}/static/app.js")
        self.assertEqual(js_status, 200)
        self.assertGreater(len(js_body), 1000)

    def test_gzip_etag_304_and_json_compression(self):
        # Extract versioned app.js URL from root HTML
        st_root, _, root_body = _http_request(self.anon_opener, f"{self.base_url}/")
        self.assertEqual(st_root, 200)
        m = re.search(r'(?:/static/)?(app\.js\?v=[^"\'\s>]+)', root_body.decode("utf-8"))
        self.assertIsNotNone(m, "Could not locate versioned app.js?v=... in index.html")
        app_js_url = f"{self.base_url}/static/{m.group(1)}"

        # 1. Versioned static asset with Accept-Encoding: gzip -> 200, gzip, ETag, immutable
        st_gz, raw_hdrs, gz_body = _http_request(
            self.anon_opener,
            app_js_url,
            headers={"Accept-Encoding": "gzip, deflate"},
        )
        self.assertEqual(st_gz, 200)
        hdrs = _norm_headers(raw_hdrs)
        self.assertEqual(hdrs.get("content-encoding", "").lower(), "gzip", f"Missing gzip header: {hdrs}")
        self.assertIn("accept-encoding", hdrs.get("vary", "").lower())
        etag = hdrs.get("etag", "")
        self.assertTrue(etag, f"Missing ETag header on static asset: {hdrs}")
        self.assertIn("immutable", hdrs.get("cache-control", "").lower(), f"Expected immutable cache: {hdrs}")

        raw_app_js = (STATIC_DIR / "app.js").read_bytes()
        decompressed = gzip.decompress(gz_body)
        self.assertEqual(decompressed, raw_app_js, "Decompressed /static/app.js payload mismatch")
        self.assertLess(len(gz_body), len(raw_app_js), "Gzipped static payload should be smaller than raw")

        # 2. Conditional GET with matching If-None-Match -> 304 Not Modified
        st_304, _, body_304 = _http_request(
            self.anon_opener,
            app_js_url,
            headers={"Accept-Encoding": "gzip", "If-None-Match": etag},
        )
        self.assertEqual(st_304, 304, f"Expected 304 Not Modified for matching ETag {etag}, got {st_304}")
        self.assertEqual(body_304, b"")

        # 3. Large JSON API (>1024B) with Accept-Encoding: gzip -> valid gzip JSON
        st_json, json_raw_hdrs, json_gz_body = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/docs",
            headers={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_json, 200)
        json_hdrs = _norm_headers(json_raw_hdrs)
        self.assertEqual(
            json_hdrs.get("content-encoding", "").lower(),
            "gzip",
            f"Expected gzip Content-Encoding on large JSON response /api/docs, got headers: {json_hdrs}",
        )
        self.assertIn("accept-encoding", json_hdrs.get("vary", "").lower())
        json_raw = gzip.decompress(json_gz_body)
        self.assertGreater(len(json_raw), 1024)
        parsed_docs = json.loads(json_raw.decode("utf-8"))
        self.assertIsInstance(parsed_docs, (dict, list))

    def test_auth_status_and_login_enforcement(self):
        # Unauthenticated status
        st, _, raw = _http_request(self.anon_opener, f"{self.base_url}/api/auth/status")
        self.assertEqual(st, 200)
        data = json.loads(raw.decode("utf-8"))
        self.assertIs(data.get("authenticated"), False)

        # Wrong password rejected
        bad_st, _, _ = _http_request(
            self.anon_opener,
            f"{self.base_url}/api/login",
            method="POST",
            json_body={"password": "definitely_wrong_password"},
        )
        self.assertEqual(bad_st, 401)

        # Authenticated status
        st2, _, raw2 = _http_request(self.auth_opener, f"{self.base_url}/api/auth/status")
        self.assertEqual(st2, 200)
        data2 = json.loads(raw2.decode("utf-8"))
        self.assertIs(data2.get("authenticated"), True)
        self.assertIn("lan_url", data2)
        self.assertIn("via_wan", data2)

    def test_protected_routes_require_auth(self):
        protected = [
            "/api/system",
            "/api/system/stream",
            "/api/docs",
            "/api/diagnostics/health",
            "/api/ops/backups",
            "/api/ops/self-heal",
            "/api/media/timeline",
            "/api/media/thumbs/status",
            "/api/search?q=test",
            "/api/db/status",
            "/api/files/list?path=/",
            "/api/memos",
            "/api/memos/history?id=memo_ro_1",
            "/api/proxy/status",
            "/api/pc/status",
            "/api/ai/config",
            "/api/music/list",
            "/api/imgstudio/caps",
        ]
        for ep in protected:
            with self.subTest(endpoint=ep, mode="unauthenticated"):
                st, _, _ = _http_request(self.anon_opener, f"{self.base_url}{ep}")
                self.assertEqual(st, 401, f"Protected endpoint {ep} should return 401 when unauthenticated")

        for ep in (
            "/api/system",
            "/api/files/list?path=/",
            "/api/memos",
            "/api/ai/config",
            "/api/music/list",
            "/api/imgstudio/caps",
            "/api/db/status",
        ):
            with self.subTest(endpoint=ep, mode="authenticated"):
                st, _, raw = _http_request(self.auth_opener, f"{self.base_url}{ep}")
                self.assertEqual(st, 200, f"Authenticated GET {ep} failed: HTTP {st} {raw[:200]!r}")
                parsed = json.loads(raw.decode("utf-8"))
                self.assertIsInstance(parsed, (dict, list))

    def test_wan_guard_blocks_unauthenticated_lan_only_routes(self):
        st_tv, _, _ = _http_request(
            self.anon_opener,
            f"{self.base_url}/api/tv/home",
            headers={"CF-Connecting-IP": "203.0.113.42"},
        )
        self.assertEqual(st_tv, 401, "WAN-proxied unauthenticated /api/tv/home must be blocked with 401")

        st_checkin, _, _ = _http_request(
            self.anon_opener,
            f"{self.base_url}/api/pc/checkin",
            method="POST",
            json_body={"ip": "192.168.1.221"},
            headers={"X-Real-IP": "203.0.113.42"},
        )
        self.assertEqual(st_checkin, 403, "WAN-proxied /api/pc/checkin must be rejected with 403")

    def test_system_sse_docs_and_diagnostics(self):
        # 1. GET /api/system/stream -> text/event-stream, X-Accel-Buffering: no, initial system event
        req = urllib.request.Request(f"{self.base_url}/api/system/stream")
        with self.auth_opener.open(req, timeout=6) as resp:
            self.assertEqual(resp.status, 200)
            hdrs = _norm_headers(dict(resp.headers.items()))
            self.assertIn("text/event-stream", hdrs.get("content-type", "").lower())
            self.assertEqual(hdrs.get("x-accel-buffering"), "no")

            event_name = None
            data_payload = None
            for _ in range(12):
                line = resp.readline().decode("utf-8", errors="replace").strip()
                if line.startswith("event:"):
                    event_name = line.split(":", 1)[1].strip()
                elif line.startswith("data:"):
                    data_payload = json.loads(line.split(":", 1)[1].strip())
                    break
            self.assertEqual(event_name, "system", f"Expected initial SSE 'event: system', got {event_name!r}")
            self.assertIsInstance(data_payload, dict, "Expected JSON object payload in system SSE event")
            self.assertTrue(len(data_payload) > 0, "Initial system SSE payload should not be empty")

        # 2. GET /api/docs -> JSON route catalog with 295+ routes
        st_docs, _, raw_docs = _http_request(self.auth_opener, f"{self.base_url}/api/docs")
        self.assertEqual(st_docs, 200)
        docs_data = json.loads(raw_docs.decode("utf-8"))
        routes_list = docs_data if isinstance(docs_data, list) else docs_data.get("routes", [])
        self.assertIsInstance(routes_list, list)
        self.assertGreaterEqual(
            len(routes_list),
            295,
            f"Expected >= 295 routes in /api/docs catalog, got {len(routes_list)}",
        )

        # HTML route explorer view
        st_docs_html, html_hdrs, docs_html_body = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/docs?format=html",
        )
        self.assertEqual(st_docs_html, 200)
        self.assertIn("text/html", _norm_headers(html_hdrs).get("content-type", "").lower())
        self.assertIn("/api/docs", docs_html_body.decode("utf-8", errors="ignore"))

        # 3. GET /api/diagnostics/health -> structured checks JSON
        st_diag, _, raw_diag = _http_request(self.auth_opener, f"{self.base_url}/api/diagnostics/health", timeout=10)
        self.assertEqual(st_diag, 200, f"/api/diagnostics/health failed: HTTP {st_diag} {raw_diag[:300]!r}")
        diag = json.loads(raw_diag.decode("utf-8"))
        self.assertIsInstance(diag, dict)
        self.assertIn("healthy", diag)
        self.assertIsInstance(diag["healthy"], bool)
        self.assertIn("checks", diag)
        self.assertIsInstance(diag["checks"], list)
        self.assertGreaterEqual(len(diag["checks"]), 4, f"Expected >=4 health checks, got {diag['checks']}")
        for item in diag["checks"]:
            self.assertIsInstance(item, dict)
            self.assertTrue("name" in item or "id" in item or "key" in item, f"Malformed health check item: {item}")

    def test_resumable_chunked_upload_end_to_end(self):
        chunk0 = (b"NovaNAS-Chunk-0-" * 4096) + b"TAIL0"
        chunk1 = (b"NovaNAS-Chunk-1-" * 2048) + b"TAIL1"
        expected_bytes = chunk0 + chunk1
        expected_sha256 = hashlib.sha256(expected_bytes).hexdigest()
        target_name = "resumable_verified.bin"

        # 1. Init session
        st_init, _, raw_init = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/init",
            method="POST",
            json_body={
                "dir": "/",
                "filename": target_name,
                "size": len(expected_bytes),
                "chunk_size": len(chunk0),
                "sha256": expected_sha256,
            },
        )
        self.assertEqual(st_init, 200, f"upload/init failed: HTTP {st_init} {raw_init!r}")
        init_res = json.loads(raw_init.decode("utf-8"))
        self.assertTrue(init_res.get("ok"), f"upload/init not ok: {init_res}")
        upload_id = init_res["upload_id"]
        self.assertTrue(upload_id)
        self.assertEqual(init_res.get("uploaded_chunks"), [])

        # 2. Upload chunk 0
        st_c0, _, raw_c0 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/chunk?upload_id={urllib.parse.quote(upload_id)}&index=0",
            method="POST",
            raw_body=chunk0,
            headers={"Content-Type": "application/octet-stream"},
        )
        self.assertEqual(st_c0, 200, f"upload/chunk 0 failed: HTTP {st_c0} {raw_c0!r}")
        c0_res = json.loads(raw_c0.decode("utf-8"))
        self.assertTrue(c0_res.get("ok"))
        self.assertEqual(c0_res.get("received"), len(chunk0))

        # 3. Verify partial status after chunk 0
        st_mid, _, raw_mid = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/status?upload_id={urllib.parse.quote(upload_id)}",
        )
        self.assertEqual(st_mid, 200, f"upload/status mid failed: HTTP {st_mid} {raw_mid!r}")
        mid_res = json.loads(raw_mid.decode("utf-8"))
        self.assertTrue(mid_res.get("ok"))
        self.assertIn(0, mid_res.get("uploaded_chunks", []))
        self.assertNotIn(1, mid_res.get("uploaded_chunks", []))

        # 4. Upload chunk 1
        st_c1, _, raw_c1 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/chunk?upload_id={urllib.parse.quote(upload_id)}&index=1",
            method="POST",
            raw_body=chunk1,
            headers={"Content-Type": "application/octet-stream"},
        )
        self.assertEqual(st_c1, 200, f"upload/chunk 1 failed: HTTP {st_c1} {raw_c1!r}")
        c1_res = json.loads(raw_c1.decode("utf-8"))
        self.assertTrue(c1_res.get("ok"))
        self.assertEqual(c1_res.get("received"), len(chunk1))

        # 5. Verify status shows both chunks
        st_all, _, raw_all = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/status?upload_id={urllib.parse.quote(upload_id)}",
        )
        self.assertEqual(st_all, 200)
        all_res = json.loads(raw_all.decode("utf-8"))
        self.assertEqual(sorted(all_res.get("uploaded_chunks", [])), [0, 1])

        # 6. Complete upload with SHA-256 verification
        st_done, _, raw_done = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/upload/complete",
            method="POST",
            json_body={"upload_id": upload_id, "total_chunks": 2},
        )
        self.assertEqual(st_done, 200, f"upload/complete failed: HTTP {st_done} {raw_done!r}")
        done_res = json.loads(raw_done.decode("utf-8"))
        self.assertTrue(done_res.get("ok"), f"upload/complete not ok: {done_res}")
        self.assertEqual(done_res.get("size"), len(expected_bytes))
        self.assertEqual(done_res.get("sha256"), expected_sha256)

        # 7. Verify assembled file bytes on disk inside isolated NAS_ROOT
        assembled_path = self.nas_root / target_name
        self.assertTrue(assembled_path.is_file(), f"Assembled file missing on disk: {assembled_path}")
        self.assertEqual(assembled_path.read_bytes(), expected_bytes, "Assembled file bytes mismatch!")

    def test_search_after_nested_rename(self):
        def hits():
            status, _, raw = _http_request(self.auth_opener, f'{self.base_url}/api/search?scope=files&q=rename_probe')
            self.assertEqual(status, 200)
            return [r['path'] for r in json.loads(raw)['results']]
        old = '/Photos/rename_probe_a.txt'
        (self.nas_root / old[1:]).write_text('probe')
        status, _, _ = _http_request(self.auth_opener, f'{self.base_url}/api/files/text', method='POST',
                                     json_body={'path': old, 'content': 'sample'})
        self.assertEqual(status, 200)
        self.assertEqual(hits(), [old])
        status, _, _ = _http_request(self.auth_opener, f'{self.base_url}/api/files/rename', method='POST',
                                     json_body={'path': old, 'new_name': 'rename_probe_b.txt'})
        self.assertEqual(status, 200)
        self.assertEqual(hits(), ['/Photos/rename_probe_b.txt'])

    def test_sqlite_wal_and_global_search(self):
        # 1. Verify SQLite WAL mode via /api/db/status
        st_db, _, raw_db = _http_request(self.auth_opener, f"{self.base_url}/api/db/status")
        self.assertEqual(st_db, 200, f"/api/db/status failed: HTTP {st_db} {raw_db!r}")
        db_stat = json.loads(raw_db.decode("utf-8"))
        self.assertTrue(db_stat.get("ok"), f"/api/db/status not ok: {db_stat}")
        self.assertIs(db_stat.get("wal_mode"), True, f"SQLite WAL mode must be enabled: {db_stat}")

        # 2. Save a memo with a unique searchable token
        unique_token = "nebula_fts5_token_9421"
        st_save, _, raw_save = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/save",
            method="POST",
            json_body={
                "title": "星云搜索验证备忘录",
                "content": f"这是一篇包含唯一关键字 {unique_token} 的测试文档。",
                "folder": "测试",
                "tags": ["search"],
            },
        )
        self.assertEqual(st_save, 200, f"/api/memos/save failed: HTTP {st_save} {raw_save!r}")
        save_data = json.loads(raw_save.decode("utf-8"))
        saved_memo = save_data.get("memo") or save_data
        saved_id = saved_memo.get("id")
        self.assertTrue(saved_id, f"Saved memo missing id: {save_data}")

        # 3. Search finds the newly saved memo
        st_s_memo, _, raw_s_memo = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/search?q={urllib.parse.quote(unique_token)}",
        )
        self.assertEqual(st_s_memo, 200, f"/api/search memo failed: HTTP {st_s_memo} {raw_s_memo!r}")
        s_memo = json.loads(raw_s_memo.decode("utf-8"))
        self.assertTrue(s_memo.get("ok"))
        memo_hits = [r for r in s_memo.get("results", []) if r.get("scope") == "memos"]
        self.assertTrue(
            any(r.get("id") == saved_id or "星云搜索验证备忘录" in r.get("title", "") for r in memo_hits),
            f"Expected saved memo in /api/search results, got: {s_memo}",
        )

        # 4. Search finds seeded file in NAS_ROOT
        st_s_file, _, raw_s_file = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/search?q=quantum_report_2026",
        )
        self.assertEqual(st_s_file, 200)
        s_file = json.loads(raw_s_file.decode("utf-8"))
        file_hits = [r for r in s_file.get("results", []) if r.get("scope") == "files"]
        self.assertTrue(
            any("quantum_report_2026.txt" in (r.get("title", "") + r.get("path", "")) for r in file_hits),
            f"Expected quantum_report_2026.txt in /api/search results, got: {s_file}",
        )

        # 5. Search finds built-in NovaNAS apps
        st_s_app, _, raw_s_app = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/search?q={urllib.parse.quote('备忘录')}",
        )
        self.assertEqual(st_s_app, 200)
        s_app = json.loads(raw_s_app.decode("utf-8"))
        app_hits = [r for r in s_app.get("results", []) if r.get("scope") == "apps"]
        self.assertTrue(
            len(app_hits) >= 1,
            f"Expected built-in app hit for '备忘录', got: {s_app}",
        )

        # 6. Manual reindex works cleanly
        st_reidx, _, raw_reidx = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/search/reindex",
            method="POST",
            json_body={},
        )
        self.assertEqual(st_reidx, 200, f"/api/search/reindex failed: HTTP {st_reidx} {raw_reidx!r}")
        reidx = json.loads(raw_reidx.decode("utf-8"))
        self.assertTrue(reidx.get("ok"))
        self.assertGreaterEqual(reidx.get("indexed_docs", 0), 1)

    def test_memo_version_history_and_restore(self):
        # 1. Create memo v1
        st1, _, raw1 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/save",
            method="POST",
            json_body={
                "title": "版本历史测试 v1",
                "content": "初始版本内容 alpha_rev_one",
                "folder": "测试",
            },
        )
        self.assertEqual(st1, 200, f"Save v1 failed: HTTP {st1} {raw1!r}")
        d1 = json.loads(raw1.decode("utf-8"))
        memo1 = d1.get("memo") or d1
        memo_id = memo1["id"]
        rev1 = memo1.get("rev", 1)

        # 2. Update memo to v2
        st2, _, raw2 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/save",
            method="POST",
            json_body={
                "id": memo_id,
                "title": "版本历史测试 v2",
                "content": "第二次保存内容 beta_rev_two",
                "folder": "测试",
            },
        )
        self.assertEqual(st2, 200, f"Save v2 failed: HTTP {st2} {raw2!r}")
        d2 = json.loads(raw2.decode("utf-8"))
        memo2 = d2.get("memo") or d2
        rev2 = memo2.get("rev", 2)
        self.assertGreater(rev2, rev1, f"Expected rev2 ({rev2}) > rev1 ({rev1})")

        # 3. List revision history
        st_hist, _, raw_hist = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/history?id={urllib.parse.quote(memo_id)}&limit=25",
        )
        self.assertEqual(st_hist, 200, f"/api/memos/history failed: HTTP {st_hist} {raw_hist!r}")
        hist = json.loads(raw_hist.decode("utf-8"))
        self.assertTrue(hist.get("ok"), f"/api/memos/history not ok: {hist}")
        revisions = hist.get("revisions", [])
        self.assertGreaterEqual(len(revisions), 2, f"Expected >=2 revisions after 2 saves, got: {revisions}")

        # Find the v1 revision
        v1_entry = None
        for r in revisions:
            if "v1" in r.get("title", "") or "alpha_rev_one" in r.get("preview", ""):
                v1_entry = r
                break
        if v1_entry is None:
            v1_entry = revisions[-1]
        v1_rev_id = v1_entry["id"]

        # 4. Fetch full snapshot for v1
        st_snap, _, raw_snap = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/history?id={urllib.parse.quote(memo_id)}&rev_id={v1_rev_id}",
        )
        self.assertEqual(st_snap, 200, f"/api/memos/history?rev_id failed: HTTP {st_snap} {raw_snap!r}")
        snap = json.loads(raw_snap.decode("utf-8"))
        self.assertTrue(snap.get("ok"), f"Snapshot response not ok: {snap}")
        revision = snap.get("revision", {})
        self.assertIn("alpha_rev_one", revision.get("content", ""), f"Unexpected snapshot content: {revision}")

        # 5. Restore v1 and verify content restored & rev incremented
        st_rest, _, raw_rest = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/restore",
            method="POST",
            json_body={"id": memo_id, "revision_id": v1_rev_id},
        )
        self.assertEqual(st_rest, 200, f"/api/memos/restore failed: HTTP {st_rest} {raw_rest!r}")
        rest = json.loads(raw_rest.decode("utf-8"))
        self.assertTrue(rest.get("ok"), f"/api/memos/restore not ok: {rest}")
        restored_memo = rest.get("memo", {})
        self.assertIn("alpha_rev_one", restored_memo.get("content", ""), f"Restored content mismatch: {restored_memo}")
        self.assertGreater(
            restored_memo.get("rev", 0),
            rev2,
            f"Restoring a revision must increment memo rev beyond {rev2}: {restored_memo}",
        )

    def test_public_memo_share_readonly_and_writable(self):
        # 1. Invalid share token -> 404
        st_404, _, _ = _http_request(self.anon_opener, f"{self.base_url}/m/invalid_nonexistent_token_000")
        self.assertEqual(st_404, 404)

        st_save_404, _, _ = _http_request(
            self.anon_opener,
            f"{self.base_url}/m/invalid_nonexistent_token_000/save",
            method="POST",
            json_body={"title": "x", "content": "y"},
        )
        self.assertEqual(st_save_404, 404)

        # 2. Valid read-only share -> GET 200, POST /save -> 403
        st_ro, _, body_ro = _http_request(self.anon_opener, f"{self.base_url}/m/{self.ro_token}")
        self.assertEqual(st_ro, 200)
        self.assertIn("只读测试备忘录", body_ro.decode("utf-8"))

        st_ro_save, _, _ = _http_request(
            self.anon_opener,
            f"{self.base_url}/m/{self.ro_token}/save",
            method="POST",
            json_body={"title": "篡改标题", "content": "不应允许写入"},
        )
        self.assertEqual(st_ro_save, 403, "Read-only shared memo /save must reject edits with 403")

        # 3. Valid writable share -> GET 200, POST /save -> 200 & persists
        st_rw, _, body_rw = _http_request(self.anon_opener, f"{self.base_url}/m/{self.rw_token}")
        self.assertEqual(st_rw, 200)
        self.assertIn("可编辑测试备忘录", body_rw.decode("utf-8"))

        updated_content = "协同编辑保存成功_ver2"
        st_rw_save, _, raw_rw_save = _http_request(
            self.anon_opener,
            f"{self.base_url}/m/{self.rw_token}/save",
            method="POST",
            json_body={"title": "已更新协同备忘录", "content": updated_content},
        )
        self.assertEqual(st_rw_save, 200, f"Writable memo /save failed: {raw_rw_save!r}")
        save_res = json.loads(raw_rw_save.decode("utf-8"))
        self.assertTrue(save_res.get("ok") or save_res.get("rev", 0) >= 2)

        st_rw_after, _, body_rw_after = _http_request(self.anon_opener, f"{self.base_url}/m/{self.rw_token}")
        self.assertEqual(st_rw_after, 200)
        self.assertIn("已更新协同备忘录", body_rw_after.decode("utf-8"))
        self.assertIn(updated_content, body_rw_after.decode("utf-8"))

    def test_sse_memo_stream_and_file_range_streaming(self):
        # 1. Public memo SSE stream emits hello event with unbuffered headers
        req = urllib.request.Request(f"{self.base_url}/m/{self.rw_token}/stream")
        with self.anon_opener.open(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
            self.assertEqual(resp.headers.get("X-Accel-Buffering"), "no")
            first_line = resp.readline().decode("utf-8").strip()
            self.assertTrue(first_line.startswith("data: "), f"Unexpected SSE line: {first_line!r}")
            ev = json.loads(first_line[6:])
            self.assertEqual(ev.get("type"), "hello")
            self.assertEqual(ev.get("id"), "memo_rw_2")
            self.assertIs(ev.get("share_writable"), True)

        # 2. HTTP Range 206 streaming on authenticated file download (must never be gzipped)
        st_range, hdrs_range, body_range = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/files/raw?path=/hello.txt",
            headers={"Range": "bytes=0-6", "Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_range, 206, f"Expected 206 Partial Content, got {st_range}")
        self.assertEqual(body_range, b"novanas")
        norm_range = _norm_headers(hdrs_range)
        self.assertIn("bytes 0-6/", norm_range.get("content-range", ""))
        self.assertNotEqual(norm_range.get("content-encoding", "").lower(), "gzip")

    def test_pwa_and_lazy_chunks_http_serving(self):
        # 1. PWA manifest
        st_m, _, raw_m = _http_request(self.anon_opener, f"{self.base_url}/static/manifest.webmanifest")
        self.assertEqual(st_m, 200, f"GET /static/manifest.webmanifest failed: HTTP {st_m}")
        manifest = json.loads(raw_m.decode("utf-8"))
        self.assertTrue(manifest.get("name"), f"Manifest missing name: {manifest}")
        self.assertTrue(manifest.get("display"), f"Manifest missing display: {manifest}")

        # 2. Service Worker
        st_sw, _, raw_sw = _http_request(self.anon_opener, f"{self.base_url}/static/sw.js")
        self.assertEqual(st_sw, 200, f"GET /static/sw.js failed: HTTP {st_sw}")
        self.assertGreater(len(raw_sw), 50)

        # 3. At least one lazy chunk served with pre-compressed gzip
        chunks_dir = STATIC_DIR / "chunks"
        chunk_files = sorted(p for p in chunks_dir.glob("*.js") if p.is_file())
        self.assertTrue(chunk_files, "No static/chunks/*.js found")
        first_chunk = chunk_files[0]
        st_c, raw_hdrs, gz_body = _http_request(
            self.anon_opener,
            f"{self.base_url}/static/chunks/{first_chunk.name}",
            headers={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_c, 200, f"GET /static/chunks/{first_chunk.name} failed: HTTP {st_c}")
        hdrs = _norm_headers(raw_hdrs)
        self.assertEqual(hdrs.get("content-encoding", "").lower(), "gzip")
        self.assertEqual(gzip.decompress(gz_body), first_chunk.read_bytes())

    def test_extracted_share_template_zero_placeholders_and_valid_js(self):
        for label, token in (("readonly", self.ro_token), ("writable", self.rw_token)):
            with self.subTest(mode=label):
                st, _, body = _http_request(self.anon_opener, f"{self.base_url}/m/{token}")
                self.assertEqual(st, 200, f"GET /m/{token} failed: HTTP {st}")
                html = body.decode("utf-8")
                leftover = re.findall(r"\{\{[A-Z0-9_]+\}\}", html)
                self.assertEqual(
                    leftover,
                    [],
                    f"Rendered /m/{token} still has unreplaced placeholders: {leftover}",
                )
                self.assertIn("__SHARE_BOOT__", html, "Rendered share HTML missing __SHARE_BOOT__ payload")
                scripts = _extract_inline_scripts(html)
                self.assertGreaterEqual(len(scripts), 1, "Expected inline <script> in rendered share page")
                for idx, script_src in enumerate(scripts):
                    tmp_js = self.sandbox_dir / f"_share_check_{label}_{idx}.js"
                    tmp_js.write_text(script_src, encoding="utf-8")
                    proc = subprocess.run(
                        ["node", "--check", str(tmp_js)],
                        capture_output=True,
                        text=True,
                        timeout=15,
                    )
                    self.assertEqual(
                        proc.returncode,
                        0,
                        f"Inline script #{idx} in /m/{token} failed node --check:\n{proc.stderr}",
                    )

    def test_game_upload_and_versioned_save_roundtrip(self):
        def request(path, body=None, expected=200):
            kwargs = {'raw_body':body} if isinstance(body, bytes) else {'json_body':body}
            code, _, data = _http_request(self.auth_opener, self.base_url + '/api/' + path,
                                          method='GET' if body is None else 'POST', **kwargs)
            self.assertEqual(code, expected, data[:150])
            return json.loads(data) if data.startswith(b'{') else data
        init = dict(filename='sample.gba',size=6,chunk_size=3,game_folder='auto')
        uid = request('files/upload/init', init)['upload_id']
        request(f'files/upload/chunk?upload_id={uid}&index=0', b'abc')
        self.assertEqual(request('files/upload/status?upload_id='+uid)['uploaded_chunks'], [0])
        request(f'files/upload/chunk?upload_id={uid}&index=1', b'def')
        request('files/upload/complete',dict(upload_id=uid,total_chunks=2))
        request('games/upload?name=sample.gba', b'other', 409)
        request('files/upload/init',init,409)
        game = next(g for g in request('games/list')['games'] if g['filename']=='sample.gba')
        gid = game['id']
        endpoint = 'games/save?id='+gid+'&slot=auto'
        v1 = request(endpoint+'&version=0', b'one')['version']
        v2 = request(endpoint+'&version='+v1, b'two')['version']
        request(endpoint+'&version='+v1, b'stale',409)
        slot = request('games/saves?id='+gid)['saves'][0]
        request('games/restore',dict(id=gid,slot='auto',version=v2,revision=slot['history'][0]))
        self.assertEqual(request(endpoint), b'one')
        request('games/delete',dict(id=gid))
        self.assertEqual(request(endpoint), b'one')

    def test_game_named_resources(self):
        def call(path, data=None, status=200):
            code, _, raw = _http_request(self.auth_opener, self.base_url + '/api/games/' + path,
                                          method='GET' if data is None else 'POST', raw_body=data)
            self.assertEqual(code,status)
            return raw
        call('upload?folder=.bios&name=unknown.bin',b'system',400)
        call('upload?folder=.bios&name=scph5501.bin',b'system')
        call('upload?folder=PSP&name=demo.iso',b'disc')
        data = json.loads(call('list'))
        self.assertIn('scph5501.bin', data['bios']['psx'])
        self.assertEqual(call('bios/scph5501.bin'),b'system')
        game = next(g for g in data['games'] if g['filename']=='demo.iso')
        self.assertEqual(game['core'],'psp')
        self.assertEqual(call('rom/demo.iso?id='+game['id']),b'disc')

    def test_ops_automated_backups_and_self_heal(self):
        # Ensure SQLite DB exists in isolated sandbox before backup
        st_db, _, _ = _http_request(self.auth_opener, f"{self.base_url}/api/db/status")
        self.assertEqual(st_db, 200)

        # 1. Trigger manual backup -> real .tar.gz inside <temp_NAS_ROOT>/Backups/
        st_run, _, raw_run = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/ops/backups/run",
            method="POST",
            json_body={},
            timeout=15,
        )
        self.assertEqual(st_run, 200, f"POST /api/ops/backups/run failed: HTTP {st_run} {raw_run!r}")
        run_res = json.loads(raw_run.decode("utf-8"))
        self.assertTrue(run_res.get("ok"), f"Backup run not ok: {run_res}")
        filename = run_res.get("filename", "")
        self.assertTrue(filename.endswith(".tar.gz"), f"Unexpected backup filename: {run_res}")

        archive_path = self.nas_root / "Backups" / filename
        self.assertTrue(archive_path.is_file(), f"Backup archive missing on disk: {archive_path}")

        # Inspect archive contents: manifest.json + user JSON + valid SQLite DB snapshot (no config.json secret)
        with tarfile.open(archive_path, "r:gz") as tf:
            names = tf.getnames()
            basenames = {os.path.basename(n) for n in names}
            self.assertIn("manifest.json", basenames, f"Backup missing manifest.json: {names}")
            self.assertIn("memos_data.json", basenames, f"Backup missing memos_data.json: {names}")
            self.assertNotIn("config.json", basenames, f"Backup MUST exclude config.json secret: {names}")

            db_member = next((m for m in tf.getmembers() if os.path.basename(m.name) == "novanas_core.db"), None)
            self.assertIsNotNone(db_member, f"Backup missing novanas_core.db SQLite snapshot: {names}")
            extracted_db = self.sandbox_dir / "_verify_backup_core.db"
            with tf.extractfile(db_member) as src_fp:
                extracted_db.write_bytes(src_fp.read())

            conn = sqlite3.connect(str(extracted_db))
            try:
                chk = conn.execute("PRAGMA quick_check").fetchall()
                self.assertEqual(chk, [("ok",)], f"Backed-up SQLite snapshot failed quick_check: {chk}")
            finally:
                conn.close()

        # 2. List backups -> includes newly created archive
        st_list, _, raw_list = _http_request(self.auth_opener, f"{self.base_url}/api/ops/backups")
        self.assertEqual(st_list, 200, f"GET /api/ops/backups failed: HTTP {st_list} {raw_list!r}")
        list_res = json.loads(raw_list.decode("utf-8"))
        self.assertTrue(list_res.get("ok"), f"List backups not ok: {list_res}")
        listed_names = [b.get("filename") for b in list_res.get("backups", [])]
        self.assertIn(filename, listed_names, f"Newly created backup {filename} missing from list: {list_res}")

        # 3. Self-heal check & remediation
        st_heal, _, raw_heal = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/ops/self-heal",
            method="POST",
            json_body={"fix": True},
            timeout=15,
        )
        self.assertEqual(st_heal, 200, f"POST /api/ops/self-heal failed: HTTP {st_heal} {raw_heal!r}")
        heal_res = json.loads(raw_heal.decode("utf-8"))
        self.assertTrue(heal_res.get("ok"), f"Self-heal not ok: {heal_res}")
        actions = heal_res.get("actions", [])
        self.assertIsInstance(actions, list)
        self.assertGreaterEqual(len(actions), 2, f"Expected structured self-heal actions, got: {heal_res}")
        for act in actions:
            self.assertIsInstance(act, dict)
            self.assertIn("name", act)
            self.assertIn("status", act)

    def test_exif_photo_timeline_and_thumb_prewarmer(self):
        # 1. GET /api/media/timeline -> groups synthetic EXIF JPEGs under 2024-08-15 with date_source == "exif"
        st_tl, _, raw_tl = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/media/timeline?dir=Photos&limit=50&offset=0",
        )
        self.assertEqual(st_tl, 200, f"GET /api/media/timeline failed: HTTP {st_tl} {raw_tl!r}")
        tl = json.loads(raw_tl.decode("utf-8"))
        self.assertTrue(tl.get("ok"), f"Timeline response not ok: {tl}")
        groups = tl.get("groups", [])
        self.assertIsInstance(groups, list)

        target_group = next((g for g in groups if g.get("date") == "2024-08-15"), None)
        self.assertIsNotNone(target_group, f"Expected EXIF date group '2024-08-15' in timeline: {tl}")
        self.assertEqual(target_group.get("month"), "2024-08")
        items = target_group.get("items", [])
        by_name = {it.get("name"): it for it in items}
        for fname in ("exif_test_2024.jpg", "exif_test_2024_mm.jpg"):
            self.assertIn(fname, by_name, f"Expected {fname} in 2024-08-15 group: {items}")
            self.assertEqual(
                by_name[fname].get("date_source"),
                "exif",
                f"Expected date_source=='exif' for {fname}: {by_name[fname]}",
            )
            self.assertTrue(by_name[fname].get("thumb_url"), f"Missing thumb_url: {by_name[fname]}")
            self.assertTrue(by_name[fname].get("raw_url"), f"Missing raw_url: {by_name[fname]}")

        # 2. POST /api/media/thumbs/warm -> enqueues background thumbnail pre-warmer cleanly
        st_warm, _, raw_warm = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/media/thumbs/warm",
            method="POST",
            json_body={"dir": "Photos"},
        )
        self.assertEqual(st_warm, 200, f"POST /api/media/thumbs/warm failed: HTTP {st_warm} {raw_warm!r}")
        warm_res = json.loads(raw_warm.decode("utf-8"))
        self.assertTrue(warm_res.get("ok"), f"thumbs/warm not ok: {warm_res}")

        # 3. GET /api/media/thumbs/status -> structured worker telemetry
        time.sleep(0.25)
        st_stat, _, raw_stat = _http_request(self.auth_opener, f"{self.base_url}/api/media/thumbs/status")
        self.assertEqual(st_stat, 200, f"GET /api/media/thumbs/status failed: HTTP {st_stat} {raw_stat!r}")
        stat_res = json.loads(raw_stat.decode("utf-8"))
        self.assertTrue(stat_res.get("ok"), f"thumbs/status not ok: {stat_res}")
        for key in ("running", "queued", "processed", "skipped", "errors"):
            self.assertIn(key, stat_res, f"thumbs/status missing key '{key}': {stat_res}")

    def test_backup_restore_and_polish_guards(self):
        # 1. Verify PWA SW has stamped build hash (no raw placeholder) & #diag-backups-wrap exists
        sw_path = os.path.join(NOVANAS_DIR, "static", "sw.js")
        with open(sw_path, encoding="utf-8") as f:
            sw_txt = f.read()
        self.assertNotIn("__BUILD_HASH__", sw_txt)
        with open(os.path.join(NOVANAS_DIR, "static", "index.html"), encoding="utf-8") as f:
            html_txt = f.read()
        self.assertIn('id="diag-backups-wrap"', html_txt)

        # 2. Save memo v1 -> run backup -> mutate memo to v2 -> restore v1 -> verify rollback + pre-restore safety backup
        st_m1, _, raw_m1 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/save",
            method="POST",
            json_body={"title": "BackupRestoreTest", "content": "STATE_V1_ORIGINAL", "folder": "默认"},
        )
        self.assertEqual(st_m1, 200)
        memo_id = json.loads(raw_m1.decode("utf-8"))["memo"]["id"]

        st_bk, _, raw_bk = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/ops/backups/run",
            method="POST",
            json_body={"reason": "restore-test"},
        )
        self.assertEqual(st_bk, 200)
        bk_file = json.loads(raw_bk.decode("utf-8"))["filename"]

        st_m2, _, _ = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/memos/save",
            method="POST",
            json_body={"id": memo_id, "title": "BackupRestoreTest", "content": "STATE_V2_MUTATED", "folder": "默认"},
        )
        self.assertEqual(st_m2, 200)

        # Path traversal must be rejected with 400
        st_bad, _, _ = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/ops/backups/restore",
            method="POST",
            json_body={"filename": "../../config.json"},
        )
        self.assertEqual(st_bad, 400)

        # Valid restore rolls back memo to V1 and produces a safety backup
        st_rs, _, raw_rs = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/ops/backups/restore",
            method="POST",
            json_body={"filename": bk_file},
        )
        self.assertEqual(st_rs, 200, f"Backup restore failed: HTTP {st_rs} {raw_rs!r}")
        rs_data = json.loads(raw_rs.decode("utf-8"))
        self.assertTrue(rs_data.get("ok"))
        self.assertTrue(rs_data.get("safety_backup"))
        self.assertGreaterEqual(rs_data.get("restored_count", 0), 1)

        st_list, _, raw_list = _http_request(self.auth_opener, f"{self.base_url}/api/memos")
        self.assertEqual(st_list, 200)
        memos = json.loads(raw_list.decode("utf-8")).get("memos", [])
        target = next((m for m in memos if m.get("id") == memo_id), None)
        self.assertIsNotNone(target)
        self.assertEqual(target.get("content"), "STATE_V1_ORIGINAL")

    def test_ebook_reader_all_formats_end_to_end(self):
        import io
        import zipfile
        from urllib.parse import quote

        # 0. Unauthenticated guard + frontend assets present
        st_unauth, _, _ = _http_request(self.anon_opener, f"{self.base_url}/api/books/list")
        self.assertEqual(st_unauth, 401)
        st_chunk, _, raw_chunk = _http_request(self.anon_opener, f"{self.base_url}/static/chunks/books.js")
        self.assertEqual(st_chunk, 200)
        self.assertIn(b"openBookByPath", raw_chunk)
        st_pdfjs, _, _ = _http_request(self.anon_opener, f"{self.base_url}/static/vendor/pdf.min.js")
        self.assertEqual(st_pdfjs, 200)
        st_pdfw, _, _ = _http_request(self.anon_opener, f"{self.base_url}/static/vendor/pdf.worker.min.js")
        self.assertEqual(st_pdfw, 200)

        # Helper: 1x1 PNG
        tiny_png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
        )

        # 1. Build a real synthetic EPUB (2 chapters + cover + inline image + script tag to verify sanitization)
        epub_buf = io.BytesIO()
        with zipfile.ZipFile(epub_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
            zf.writestr(
                "META-INF/container.xml",
                '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
            )
            zf.writestr(
                "OEBPS/content.opf",
                '<?xml version="1.0" encoding="utf-8"?>'
                '<package xmlns="http://www.idpf.org/2007/opf" version="2.0">'
                '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
                '<dc:title>三体测试版</dc:title><dc:creator>刘慈欣</dc:creator>'
                '<meta name="cover" content="cover-img"/></metadata>'
                '<manifest>'
                '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
                '<item id="cover-img" href="images/cover.png" media-type="image/png"/>'
                '<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>'
                '<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>'
                '</manifest>'
                '<spine toc="ncx"><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>',
            )
            zf.writestr(
                "OEBPS/toc.ncx",
                '<?xml version="1.0" encoding="utf-8"?>'
                '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>'
                '<navPoint id="n1" playOrder="1"><navLabel><text>第一章 科学边界</text></navLabel><content src="text/ch1.xhtml"/></navPoint>'
                '<navPoint id="n2" playOrder="2"><navLabel><text>第二章 射手与农场主</text></navLabel><content src="text/ch2.xhtml"/></navPoint>'
                '</navMap></ncx>',
            )
            zf.writestr("OEBPS/images/cover.png", tiny_png)
            zf.writestr(
                "OEBPS/text/ch1.xhtml",
                '<html><body><h1>第一章 科学边界</h1><script>alert(1)</script>'
                '<p>不要回答！不要回答！星际电波穿越黑暗森林。<a href="ch2.xhtml#sec2">跳转到第二章</a></p>'
                '<img src="../images/cover.png" alt="cover"/></body></html>',
            )
            zf.writestr(
                "OEBPS/text/ch2.xhtml",
                '<html><body><h1 id="sec2">第二章 射手与农场主</h1><p>物理学从来就没有存在过，宇宙为你闪烁。</p></body></html>',
            )
        epub_bytes = epub_buf.getvalue()

        # 2. Build a real synthetic MOBI (PalmDB + PalmDOC + MOBI + EXTH author/title + uncompressed text record)
        mobi_html = (
            "<html><body><h1>第一章 银河漫游</h1>"
            "<p>不要惊慌，带上毛巾踏上星际旅程。生命宇宙以及任何事情的终极答案是42。</p>"
            "<h1>第二章 宇宙尽头的餐馆</h1><p>在星云边缘享用一杯泛银河系含漱爆破液。</p></body></html>"
        ).encode("utf-8")
        full_title = "银河系漫游测试".encode("utf-8")
        author_b = "道格拉斯·亚当斯".encode("utf-8")
        exth_rec = struct.pack(">II", 100, 8 + len(author_b)) + author_b
        exth_pad = (4 - ((12 + len(exth_rec)) % 4)) % 4
        exth_block = b"EXTH" + struct.pack(">II", 12 + len(exth_rec) + exth_pad, 1) + exth_rec + (b"\x00" * exth_pad)
        mobi_hdr_len = 232
        full_title_off = 16 + mobi_hdr_len + len(exth_block)
        palmdoc_hdr = struct.pack(">HHIHHHH", 1, 0, len(mobi_html), 1, 4096, 0, 0)
        mobi_hdr = bytearray(mobi_hdr_len)
        mobi_hdr[0:4] = b"MOBI"
        struct.pack_into(">I", mobi_hdr, 4, mobi_hdr_len)
        struct.pack_into(">I", mobi_hdr, 8, 2)  # Mobipocket book
        struct.pack_into(">I", mobi_hdr, 12, 65001)  # UTF-8
        struct.pack_into(">I", mobi_hdr, 68, full_title_off)
        struct.pack_into(">I", mobi_hdr, 72, len(full_title))
        struct.pack_into(">I", mobi_hdr, 92, 0xFFFFFFFF)  # first_image_index none
        struct.pack_into(">I", mobi_hdr, 112, 0x40)  # EXTH flag
        rec0 = palmdoc_hdr + bytes(mobi_hdr) + exth_block + full_title + b"\x00\x00"
        num_recs = 2
        pdb_hdr = bytearray(78)
        pdb_hdr[0:10] = b"TestMobiDB"
        pdb_hdr[60:68] = b"BOOKMOBI"
        struct.pack_into(">H", pdb_hdr, 76, num_recs)
        off0 = 78 + num_recs * 8 + 2
        off1 = off0 + len(rec0)
        rec_tbl = struct.pack(">II", off0, 0) + struct.pack(">II", off1, 1) + b"\x00\x00"
        mobi_bytes = bytes(pdb_hdr) + rec_tbl + rec0 + mobi_html

        # 3. Build a multi-chapter TXT
        txt_bytes = (
            "序章 引子\n这是书房阅读器测试小说的开篇。\n\n"
            "第一章 初入书房\n窗外微风拂过，案头一盏暖光台灯照亮纸页。\n\n"
            "第二章 墨香雅韵\n沉浸阅读时可以随时划线做笔记并导出到备忘录。\n"
        ).encode("utf-8")

        # 4. Build a minimal valid PDF with 2 /Type /Page markers & Title
        pdf_bytes = (
            b"%PDF-1.4\n"
            b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
            b"2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n"
            b"3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n"
            b"4 0 obj << /Type /Page /Parent 2 0 R >> endobj\n"
            b"5 0 obj << /Title (NovaNAS PDF Guide) /Author (Tester) >> endobj\n"
            b"%%EOF\n"
        )

        # Upload all 4 formats
        uploaded_ids = {}
        for fname, payload in (
            ("three_body_test.epub", epub_bytes),
            ("hitchhiker_test.mobi", mobi_bytes),
            ("shufang_novel_test.txt", txt_bytes),
            ("novanas_guide_test.pdf", pdf_bytes),
        ):
            st_u, _, raw_u = _http_request(
                self.auth_opener,
                f"{self.base_url}/api/books/upload?name={quote(fname)}",
                method="POST",
                raw_body=payload,
                headers={"Content-Type": "application/octet-stream"},
            )
            self.assertEqual(st_u, 200, f"Upload {fname} failed: HTTP {st_u} {raw_u!r}")
            u_data = json.loads(raw_u.decode("utf-8"))
            self.assertTrue(u_data.get("ok"), u_data)
            self.assertTrue(u_data.get("id"), u_data)
            uploaded_ids[fname] = u_data["id"]

        # Verify library listing returns all 4 books
        st_l, _, raw_l = _http_request(self.auth_opener, f"{self.base_url}/api/books/list?force=1")
        self.assertEqual(st_l, 200)
        l_data = json.loads(raw_l.decode("utf-8"))
        by_id = {b["id"]: b for b in l_data.get("books", [])}
        uploaded = {}
        for fname, bid in uploaded_ids.items():
            self.assertIn(bid, by_id, f"Missing {fname} ({bid}) in library: {list(by_id.keys())}")
            uploaded[fname] = by_id[bid]

        # --- EPUB verification ---
        ep = uploaded["three_body_test.epub"]
        self.assertEqual(ep["format"], "epub")
        self.assertEqual(ep["title"], "三体测试版")
        self.assertEqual(ep["author"], "刘慈欣")
        self.assertTrue(ep["has_cover"])

        st_cov, _, raw_cov = _http_request(self.auth_opener, f"{self.base_url}{ep['cover_url']}")
        self.assertEqual(st_cov, 200)
        self.assertTrue(raw_cov.startswith(b"\x89PNG"))

        st_det, _, raw_det = _http_request(self.auth_opener, f"{self.base_url}/api/books/detail?id={ep['id']}")
        self.assertEqual(st_det, 200)
        det = json.loads(raw_det.decode("utf-8"))
        self.assertEqual(det["book"]["chapter_count"], 2)
        self.assertEqual(det["toc"][0]["title"], "第一章 科学边界")
        self.assertEqual(len(det.get("initial_chapters") or []), 2)

        # Verify batch chapters endpoint
        st_bch, _, raw_bch = _http_request(self.auth_opener, f"{self.base_url}/api/books/chapters?id={ep['id']}&start=0&count=10")
        self.assertEqual(st_bch, 200)
        bch = json.loads(raw_bch.decode("utf-8"))
        self.assertEqual(len(bch.get("chapters") or []), 2)

        st_ch, _, raw_ch = _http_request(self.auth_opener, f"{self.base_url}/api/books/chapter?id={ep['id']}&index=0")
        self.assertEqual(st_ch, 200)
        ch0 = json.loads(raw_ch.decode("utf-8"))
        self.assertIn("黑暗森林", ch0["html"])
        self.assertNotIn("<script", ch0["html"].lower(), "XSS script tag must be stripped")
        self.assertIn("/api/books/asset?", ch0["html"], "Inline EPUB image should be rewritten to /api/books/asset")
        self.assertIn('data-bk-ch="1"', ch0["html"], "Internal EPUB TOC/chapter link must be rewritten to data-bk-ch")
        self.assertIn('data-bk-anchor="sec2"', ch0["html"], "Internal EPUB anchor fragment must be preserved")
        self.assertNotIn('href="ch2.xhtml', ch0["html"], "Raw relative EPUB href must never leak")

        # Verify inline asset fetch
        m_asset = re.search(r'src="(/api/books/asset\?[^"]+)"', ch0["html"])
        self.assertIsNotNone(m_asset, ch0["html"])
        st_as, _, raw_as = _http_request(self.auth_opener, f"{self.base_url}{m_asset.group(1).replace('&amp;', '&')}")
        self.assertEqual(st_as, 200)
        self.assertTrue(raw_as.startswith(b"\x89PNG"))

        # Verify EPUB in-book search
        st_sr, _, raw_sr = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/search?id={ep['id']}&q={quote('闪烁')}",
        )
        self.assertEqual(st_sr, 200)
        sr = json.loads(raw_sr.decode("utf-8"))
        self.assertGreaterEqual(sr["total"], 1)
        self.assertEqual(sr["matches"][0]["chapter"], 1)

        # --- MOBI verification ---
        mb = uploaded["hitchhiker_test.mobi"]
        self.assertEqual(mb["format"], "mobi")
        self.assertEqual(mb["title"], "银河系漫游测试")
        self.assertEqual(mb["author"], "道格拉斯·亚当斯")
        st_mch, _, raw_mch = _http_request(self.auth_opener, f"{self.base_url}/api/books/chapter?id={mb['id']}&index=0")
        self.assertEqual(st_mch, 200)
        self.assertIn("终极答案是42", json.loads(raw_mch.decode("utf-8"))["html"])

        # --- TXT verification ---
        tx = uploaded["shufang_novel_test.txt"]
        self.assertEqual(tx["format"], "txt")
        st_tdet, _, raw_tdet = _http_request(self.auth_opener, f"{self.base_url}/api/books/detail?id={tx['id']}")
        self.assertEqual(st_tdet, 200)
        tdet = json.loads(raw_tdet.decode("utf-8"))
        self.assertGreaterEqual(tdet["book"]["chapter_count"], 2)
        st_tsr, _, raw_tsr = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/search?id={tx['id']}&q={quote('墨香雅韵')}",
        )
        self.assertEqual(st_tsr, 200)
        self.assertGreaterEqual(json.loads(raw_tsr.decode("utf-8"))["total"], 1)

        # --- PDF Range 206 streaming + resolve by path ---
        pf = uploaded["novanas_guide_test.pdf"]
        self.assertEqual(pf["format"], "pdf")
        st_res, _, raw_res = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/resolve?path={quote(pf['path'])}",
        )
        self.assertEqual(st_res, 200)
        self.assertEqual(json.loads(raw_res.decode("utf-8"))["book"]["id"], pf["id"])

        st_rng, _, raw_rng = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/file?id={pf['id']}",
            headers={"Range": "bytes=0-15"},
        )
        self.assertEqual(st_rng, 206, f"Expected HTTP 206 Range response for PDF, got {st_rng}")
        self.assertEqual(raw_rng, pdf_bytes[:16])

        # --- Progress, Favorite, Bookmark, Highlight, Reader Prefs & Delete ---
        st_p, _, raw_p = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/progress",
            method="POST",
            json_body={"id": ep["id"], "chapter": 1, "chapter_title": "第二章 射手与农场主", "scroll_pct": 45.0, "percent": 72.5, "add_seconds": 30},
        )
        self.assertEqual(st_p, 200)
        self.assertGreaterEqual(json.loads(raw_p.decode("utf-8"))["read_seconds"], 30)

        st_fav, _, raw_fav = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/meta",
            method="POST",
            json_body={"id": ep["id"], "favorite": True},
        )
        self.assertEqual(st_fav, 200)
        self.assertTrue(json.loads(raw_fav.decode("utf-8"))["favorite"])

        st_bm, _, raw_bm = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/bookmark",
            method="POST",
            json_body={"id": ep["id"], "action": "add", "chapter": 1, "chapter_title": "第二章", "excerpt": "宇宙为你闪烁"},
        )
        self.assertEqual(st_bm, 200)
        bm_id = json.loads(raw_bm.decode("utf-8"))["bookmarks"][0]["id"]

        st_hl, _, raw_hl = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/highlight",
            method="POST",
            json_body={"id": ep["id"], "action": "add", "chapter": 0, "quote": "黑暗森林", "note": "核心法则", "color": "gold"},
        )
        self.assertEqual(st_hl, 200)
        hl_id = json.loads(raw_hl.decode("utf-8"))["highlights"][0]["id"]

        # Verify Book -> Memo excerpt auto-create & append + deep-link
        st_me1, _, raw_me1 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/memo-excerpt",
            method="POST",
            json_body={
                "id": ep["id"],
                "book_title": ep["title"],
                "author": ep["author"],
                "format": "epub",
                "chapter": 0,
                "chapter_title": "第一章 科学边界",
                "page_label": "页 1/3",
                "scroll_pct": 12.5,
                "quote": "给岁月以文明，而不是给文明以岁月。",
            },
        )
        self.assertEqual(st_me1, 200, f"memo-excerpt create failed: {st_me1} {raw_me1!r}")
        me1 = json.loads(raw_me1.decode("utf-8"))
        self.assertTrue(me1.get("ok") and me1.get("created"))
        self.assertEqual(me1.get("folder"), "读书")
        self.assertEqual(me1.get("memo_title"), "三体测试版-读书摘要")
        self.assertIn("#novanas-book?", me1["memo"]["content"])

        st_me2, _, raw_me2 = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/memo-excerpt",
            method="POST",
            json_body={
                "id": ep["id"],
                "book_title": ep["title"],
                "format": "epub",
                "chapter": 1,
                "chapter_title": "第二章 射手与农场主",
                "quote": "弱小和无知不是生存的障碍，傲慢才是。",
            },
        )
        self.assertEqual(st_me2, 200)
        me2 = json.loads(raw_me2.decode("utf-8"))
        self.assertFalse(me2.get("created"), "Second excerpt for same book must append to existing memo")
        self.assertIn("给岁月以文明", me2["memo"]["content"])
        self.assertIn("傲慢才是", me2["memo"]["content"])

        # Verify Bookshelf custom categories & batch assignment
        st_cat, _, raw_cat = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/category",
            method="POST",
            json_body={"action": "create", "name": "科幻"},
        )
        self.assertEqual(st_cat, 200)
        self.assertIn("科幻", json.loads(raw_cat.decode("utf-8")).get("categories", []))
        st_asg, _, raw_asg = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/category/assign",
            method="POST",
            json_body={"ids": [ep["id"]], "category": "科幻"},
        )
        self.assertEqual(st_asg, 200)
        self.assertEqual(json.loads(raw_asg.decode("utf-8")).get("category"), "科幻")

        st_pr, _, raw_pr = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/prefs",
            method="POST",
            json_body={"theme": "parchment", "font_size": 21, "reading_mode": "paginated"},
        )
        self.assertEqual(st_pr, 200)
        pr_res = json.loads(raw_pr.decode("utf-8"))["prefs"]
        self.assertEqual(pr_res["theme"], "parchment")
        self.assertEqual(pr_res["font_size"], 21)
        self.assertEqual(pr_res["reading_mode"], "paginated")

        # Delete bookmark, highlight, and test books
        st_bmd, _, raw_bmd = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/bookmark",
            method="POST",
            json_body={"id": ep["id"], "action": "delete", "bookmark_id": bm_id},
        )
        self.assertEqual(st_bmd, 200)
        self.assertEqual(len(json.loads(raw_bmd.decode("utf-8"))["bookmarks"]), 0)

        st_hld, _, raw_hld = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/highlight",
            method="POST",
            json_body={"id": ep["id"], "action": "delete", "highlight_id": hl_id},
        )
        self.assertEqual(st_hld, 200)
        self.assertEqual(len(json.loads(raw_hld.decode("utf-8"))["highlights"]), 0)

        for b in uploaded.values():
            st_del, _, _ = _http_request(
                self.auth_opener,
                f"{self.base_url}/api/books/delete",
                method="POST",
                json_body={"id": b["id"]},
            )
            self.assertEqual(st_del, 200)

        # --- Z-Library status, SSRF cover guard, filename cleaner & auth guard ---
        st_zu, _, _ = _http_request(self.anon_opener, f"{self.base_url}/api/books/zlib/status")
        self.assertEqual(st_zu, 401)
        st_zs, _, raw_zs = _http_request(self.auth_opener, f"{self.base_url}/api/books/zlib/status")
        self.assertEqual(st_zs, 200)
        zs = json.loads(raw_zs.decode("utf-8"))
        self.assertTrue(zs.get("ok"))
        self.assertFalse(zs.get("logged_in"))
        # Cover proxy must reject non-Z-Library hosts (SSRF protection)
        st_ssrf, _, _ = _http_request(
            self.auth_opener,
            f"{self.base_url}/api/books/zlib/cover?url={quote('http://127.0.0.1:8888/api/system', safe='')}",
        )
        self.assertEqual(st_ssrf, 404)
        # Filename cleaner strips noisy mirror suffixes
        from backend.services import zlib_service
        cleaned = zlib_service.clean_zlib_filename("明朝那些事儿 (Z-Library) y_sk,_1lib_sk,_z_lib_sk", "当年明月", "epub")
        self.assertEqual(cleaned, "明朝那些事儿 - 当年明月.epub")


if __name__ == "__main__":
    unittest.main(verbosity=2)
