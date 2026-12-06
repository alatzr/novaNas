#!/usr/bin/env python3
"""
NovaNAS Modular Refactor & Platform Upgrade Integration Test Suite.

Pure Python standard library unittest suite (zero external dependencies).
Validates:
  1. Backend compilation & import of backend/** (incl. event_bus, db, search) and server.py shim
  2. Frontend build verification (frontend/build.mjs --check), JS syntax, .gz pre-compression (>60% savings),
     upgrade DOM IDs (#cmdk-modal, #diag-modal, #memo-rich-editor, #memo-history-modal), and safe_deploy --check-only
  3. Infrastructure artifacts (pc-agent/, deploy/, docs/)
  4. Domain route inventory completeness (280+ routes across all NovaNAS subsystems)
  5. Live isolated ephemeral-port HTTP server boot & end-to-end checks:
     - Static Gzip pre-compression, weak ETag, 304 Not Modified, immutable ?v= cache, JSON Gzip
     - Auth & WAN guard, protected APIs, public read-only vs writable memo sharing
     - Real-time SSE (/api/system/stream & /m/<token>/stream), HTTP Range 206, /api/docs, /api/diagnostics/health
     - Resumable chunked uploads (/api/files/upload/{init,chunk,status,complete} + SHA-256 + disk verify)
     - SQLite WAL + Global FTS5 Search (/api/db/status, /api/search/reindex, /api/search across memos/files/apps)
     - Memo Version History & Restore (/api/memos/history, /api/memos/restore)
"""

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
import subprocess
import sys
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
    # Music & NetEase Cloud Music
    "/api/music/list",
    "/api/music/lrc",
    "/api/ncm/status",
    "/api/ncm/search",
    # Media & Comics
    "/api/media",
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
            f"safe_deploy.sh --check-only failed (rc={proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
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
        for keyword in ("EventBus", "WAL", "FTS5", "ETag", "WYSIWYG", "Command Palette"):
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
            280,
            f"Expected >= 280 routes in live Router, found only {len(route_entries)}",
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

        # Copy Python/JS code into isolated sandbox so real novanas/ data is NEVER mutated
        for item in NOVANAS_DIR.iterdir():
            name = item.name
            if name == "backend" and item.is_dir():
                shutil.copytree(
                    item,
                    cls.sandbox_dir / "backend",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
                )
            elif name == "static" and item.is_dir():
                os.symlink(item, cls.sandbox_dir / "static")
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

        # 2. GET /api/docs -> JSON route catalog with 280+ routes
        st_docs, _, raw_docs = _http_request(self.auth_opener, f"{self.base_url}/api/docs")
        self.assertEqual(st_docs, 200)
        docs_data = json.loads(raw_docs.decode("utf-8"))
        routes_list = docs_data if isinstance(docs_data, list) else docs_data.get("routes", [])
        self.assertIsInstance(routes_list, list)
        self.assertGreaterEqual(
            len(routes_list),
            280,
            f"Expected >= 280 routes in /api/docs catalog, got {len(routes_list)}",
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
