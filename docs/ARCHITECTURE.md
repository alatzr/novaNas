# NovaNAS System Architecture

NovaNAS is a zero-dependency, self-hosted Personal NAS Web OS running 24/7 on a Huawei nova 2s Android phone (Termux `aarch64`, Python 3.14 stdlib), paired with a Fedora Linux desktop companion stack and outbound-only WAN relays.

This document describes the modularized layered architecture (`backend/`, `frontend/`, `pc-agent/`, `deploy/`, `tests/`), transport acceleration (Gzip/ETag/304), lazy-loaded frontend code-splitting & lightweight PWA shell, extracted `/m/<token>` share template, unified EventBus SSE streaming, SQLite WAL + FTS5 search & revision engine, resumable chunked uploads, automated daily backup & self-healing ops, pure-stdlib EXIF photo timeline & background thumbnail pre-warmer, `Ctrl+K` Command Palette, Memos Pro WYSIWYG editor, and zero-downtime deployment protocol.

---

## 1. High-Level Topology

```
                  ┌──────────────────────────────────────────────┐
                  │               External WAN Clients           │
                  └──────────────┬───────────────┬───────────────┘
                                 │               │
                 Cloudflare Tunnel (HTTPS)    Domestic Relay (:8888 Nginx)
                   (backup / global)           ├── /api/pc/rdp/ws ─► :19877 ──┐
                                 │             └── /              ─► :18888 ──┤
                                 ▼                                            │
┌──────────────────────────────────────────────────────────────────────┐      │
│  Phone NAS — Termux aarch64 (LAN 192.168.1.222, Wi-Fi 2.4GHz)        │◄─────┘
│  ├── NovaNAS Portal (:8888) — Pure Python stdlib (server.py/backend) │
│  │   ├── Static Gzip/ETag + Dynamic JSON Gzip Transport              │
│  │   ├── Unified EventBus SSE (/api/system/stream, /api/memos/stream)│
│  │   └── SQLite WAL + FTS5 Core Store (novanas_core.db)              │
│  ├── Mihomo Proxy (:7890 LAN mixed, 127.0.0.1:9090 REST)             │
│  ├── OpenList (:5244), qBittorrent (:8080), MiniDLNA (:8200)         │
│  └── NetEase Music API (:3000), Rootctl daemon (127.0.0.1:9880)      │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Home LAN (192.168.1.0/24)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Fedora Workstation (Wired LAN 192.168.1.221, GNOME Wayland)         │
│  ├── novanas-pc-agent.service     (:9876 — pc-agent/pc_agent.py)     │
│  ├── novanas-guacd.service        (:4822 — guacd:1.6.0 EGFX Podman)  │
│  ├── novanas-rdp-bridge.service   (:9877 — pc-agent/pc_rdp_bridge.js │
│  │                                         + pc-agent/rdp_scaler.py) │
│  └── novanas-jd-tunnel.service    (outbound SSH -> relay :19877)     │
└──────────────────────────────────────────────────────────────────────┘
```

- **Zero Inbound Ports**: Both WAN paths are strictly outbound-initiated tunnels.
- **Direct RDP Fast-Path**: Remote desktop WebSocket frames route directly from the relay to Fedora (`:19877 -> :9877`), bypassing the phone NAS Wi-Fi link entirely.

---

## 2. Layered Repository Layout

```
novanas/
├── server.py                  # Thin backward-compatible entrypoint (<250 lines)
├── safe_deploy.sh             # Thin executable forwarding shim -> deploy/safe_deploy.sh
├── backend/                   # Modular Python stdlib HTTP backend (zero pip deps)
│   ├── __init__.py
│   ├── app.py                 # Router assembly (incl. search & ops), middleware, static serving, backup scheduler boot
│   ├── core/
│   │   ├── config.py          # Paths, runtime config load/save, env overrides (NOVANAS_DATA_DIR, etc.)
│   │   ├── auth.py            # PBKDF2/HMAC password hashing, signed session cookies, WAN guard
│   │   ├── router.py          # Declarative HTTP router (exact, prefix, regex) + route catalog metadata
│   │   ├── http.py            # Shared RequestHandler: pre-gzip static, ETag/304, immutable cache, JSON gzip, Range
│   │   ├── event_bus.py       # Thread-safe pub/sub EventBus + lazy 3s system telemetry broadcaster
│   │   ├── db.py              # SQLite WAL + FTS5 (w/ LIKE fallback): search_index & memo_revisions
│   │   ├── telemetry.py       # CPU, RAM, disk, network, battery, Termux service probes
│   │   └── storage.py         # Safe path canonicalization, atomic JSON & staged upload I/O
│   ├── routers/               # Domain-scoped HTTP route modules (295+ routes)
│   │   ├── auth.py            # /api/login, /api/logout, /api/auth/status, /api/change_password
│   │   ├── system.py          # /api/system, /api/system/stream, /api/docs, /api/diagnostics/health, /api/ops/storage
│   │   ├── ops.py             # /api/ops/backups, /api/ops/backups/run, /api/ops/self-heal
│   │   ├── search.py          # /api/search, /api/search/reindex, /api/db/status
│   │   ├── files.py           # /api/files/*, /api/files/upload/{init,chunk,status,complete}, /api/ytdlp/*
│   │   ├── media.py           # /api/media*, /api/media/timeline, /api/media/thumbs/{warm,status}, /api/comics/*
│   │   ├── music.py           # /api/music/*, /api/ncm/*
│   │   ├── memos_life.py      # /api/memos*, /api/memos/{history,restore}, /m/<token>*, /api/notes*, /api/bills*
│   │   ├── pc_proxy.py        # /api/pc/*, /api/wol/*, /api/proxy/*
│   │   ├── ai.py              # /api/ai/*
│   │   ├── rootctl.py         # /api/rootctl/*
│   │   ├── image_studio.py    # /api/imgstudio/*
│   │   ├── fitness.py         # /api/fitness/*
│   │   ├── anime_drama.py     # /api/anime/*, /api/drama/*, /api/sources/*
│   │   ├── iptv.py            # /api/iptv/*, /api/tv*, /api/tvbox/*
│   │   ├── fun_archive.py     # /api/games/*, /api/files/archive/*, /api/fun/*
│   │   └── extras.py          # Thin aggregator (<40 lines) wiring the 5 split domain routers
│   └── services/              # Domain service layer & facades
│       ├── backup_service.py  # Automated daily backup (.tar.gz + online SQLite snapshot + 14-archive retention)
│       ├── media_service.py   # Media scanning, pure-stdlib JPEG EXIF timeline & background thumbnail pre-warmer
│       └── ...                # Thin facades wrapping top-level domain engines
├── frontend/                  # Modular frontend source tree (PC-side zero-dep Node v22 build)
│   ├── package.json           # "build" & "check" scripts
│   ├── build.mjs              # Validates modules, builds core + lazy chunks + PWA + share template, emits level-9 .gz
│   └── src/
│       ├── html/              # Shell + partials (topbar, pages/memo.html, modals/command-palette.html)
│       ├── styles/            # Obsidian Smoked Glass layers (37-memos-pro-canvas.css, 38-upgrades.css, etc.)
│       ├── js/                # Modular runtime (core/router.js chunk loader, modules/*)
│       ├── share/             # Extracted /m/<token> share page (memo-share.html, memo-share.css, memo-share.js)
│       └── pwa/               # Lightweight PWA App Shell (manifest.webmanifest, sw.js)
├── static/                    # Production runtime assets served directly by Python stdlib HTTP
│   ├── index.html (.gz)       # Generated SPA shell with ?v= cache-busted asset links + PWA manifest/SW registration
│   ├── style.css (.gz)        # Generated Obsidian Smoked Glass + Warm Champagne (#d4b483) CSS
│   ├── app.js (.gz)           # Slimmed core SPA runtime bundle (heavy pages split into chunks/)
│   ├── chunks/*.js (.gz)      # On-demand lazy-loaded page chunks (fitness, image-studio, anime, comics, games, etc.)
│   ├── share/memo-share.html  # Compiled public /m/<token> share template (+ .gz) consumed by life_tools.py
│   ├── manifest.webmanifest   # PWA Web App Manifest (+ .gz)
│   ├── sw.js (.gz)            # Immutable-only PWA Service Worker (bypasses /api/*, /m/*, SSE, Range)
│   ├── pc-desktop.html (.gz)  # Self-hosted HTML5 Guacamole remote desktop client
│   ├── tv.js (.gz)            # TV lean-back runtime
│   └── play.html / tv.html / guac.min.js / hls.min.js / wallpapers/
├── pc-agent/                  # Canonical Fedora companion subproject (root pc_agent.py / rdp_scaler.py / pc_rdp_bridge.js delegate here)
│   ├── pc_agent.py
│   ├── pc_rdp_bridge.js
│   ├── rdp_scaler.py
│   └── README.md
├── deploy/                    # Deployment & PC->NAS sync automation
│   ├── safe_deploy.sh         # Canonical preflight checks + git snapshot + detached watchdog + auto-rollback
│   └── sync_to_nas.sh         # Local build + handoff guard + clean sync + remote safe_deploy
├── docs/
│   └── ARCHITECTURE.md        # This document
├── tests/
│   └── test_refactor_suite.py # Pure-stdlib unittest integration & regression suite
└── <domain_modules>.py        # Preserved top-level domain engines (life_tools, agent_engine, etc.)
```

> **Runtime Compatibility**: `server.py` remains the canonical process command (`python3 ~/novanas/server.py`) and re-exports shared helpers (`read_battery`, `_rootctl_req`, `BASE_DIR`, `STATIC_DIR`, etc.) so `~/nas.sh`, existing scripts, and top-level domain modules continue working without modification.

---

## 3. Transport Acceleration & HTTP Lifecycle

### 3.1 Request Dispatch & Security Guards
1. `ThreadingHTTPServer` accepts each client connection on a worker thread and instantiates the shared `NovaNASHandler`.
2. **Auth Status (`GET /api/auth/status`)**: Always accessible; returns `{"authenticated": false}` when unauthenticated, or full session + LAN/WAN topology flags (`via_wan`, `via_fast_wan`) when authenticated.
3. **WAN Guard (`CF-Connecting-IP` / `X-Real-IP`)**: Requests arriving through Cloudflare Tunnel or Nginx relay without a valid session cookie are rejected (`401`) on LAN-only unauthenticated surfaces (`/tv`, `/api/tv/home`, `/api/tvbox/*`, `/api/iptv/playlist.m3u`, `/api/iptv/stream`). Machine check-in (`POST /api/pc/checkin`) rejects any WAN proxy header with `403` and enforces LAN IPv4 + `X-Agent-Token`.
4. **Session Authentication**: Signed HMAC-SHA256 cookie (`novanas_session`, `HttpOnly; SameSite=Lax`, 7-day TTL) verified with constant-time `hmac.compare_digest`. All protected `/api/*` routes return HTTP `401` when unauthenticated.
5. **Public Share Endpoints**: `/m/<token>`, `/m/<token>/img`, `/m/<token>/stream`, and `POST /m/<token>/save` bypass session auth and authenticate strictly against constant-time memo `share_token` lookup (enforcing expiration, trash state, and `share_writable` permission).

### 3.2 Gzip Compression, Weak ETag/304 & Immutable Caching (`backend/core/http.py`)
- **Zero-CPU Pre-Compressed Static Serving**: `frontend/build.mjs` emits level-9 `.gz` siblings (`style.css.gz`, `app.js.gz`, `index.html.gz`, `tv.js.gz`, `pc-desktop.html.gz`), reducing main bundle transfer size by >65%. When a client sends `Accept-Encoding: gzip` and the sibling `.gz` exists with `mtime >= source mtime`, `http.py` streams the pre-compressed bytes directly with `Content-Encoding: gzip` and `Vary: Accept-Encoding` — zero per-request CPU overhead on the phone NAS.
- **Conditional Caching (`ETag` / `304 Not Modified`)**: Static assets emit weak ETags (`W/"<size>-<mtime_ns>"`). Matching `If-None-Match` requests short-circuit with `304 Not Modified` and empty body.
- **Immutable Cache-Busting**: Static requests carrying a `?v=<hash>` query parameter receive `Cache-Control: public, max-age=31536000, immutable`. Root `/` and `index.html` strictly retain `Cache-Control: no-cache` so browsers always fetch the latest versioned manifest.
- **Dynamic JSON Gzip**: `send_json()` payloads larger than `1024` bytes are compressed on the fly with `gzip.compress(..., compresslevel=5)` when `Accept-Encoding: gzip` is present (`Content-Encoding: gzip`, `Vary: Accept-Encoding`).
- **Media Range Isolation**: HTTP `Range` (`206 Partial Content`) streaming and binary media endpoints bypass gzip completely so video/audio seeking remains exact and zero-copy.

### 3.3 Unified EventBus & Real-Time SSE (`backend/core/event_bus.py`)
- **Thread-Safe Pub/Sub `EventBus`**: Manages per-channel subscriber queues (`queue.Queue`) with automatic unsubscribe cleanup on disconnect (`BrokenPipeError` / `ConnectionResetError`).
- **Lazy System Telemetry Broadcaster (`GET /api/system/stream`)**:
  - Starts polling `get_system_stats()` every ~3 seconds **only** while the `system` channel has `>= 1` active subscriber; pauses automatically when subscribers drop to 0 so the phone NAS incurs zero idle CPU/battery wakeups.
  - Emits `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`, an immediate initial `event: system` snapshot on connect, periodic telemetry pushes, and `: keepalive` heartbeats every 20s.
  - The frontend Overview module (`modules/overview-nav.js`) subscribes via `EventSource('/api/system/stream')` when authenticated and visible, gracefully falling back to polling if SSE errors or the tab is backgrounded.
- **Memo & AI SSE Streams**:
  - `GET /api/memos/stream` and `GET /m/<token>/stream` broadcast live `hello`, `update`, and `revoked` events across owner and shared-link tabs.
  - `POST /api/ai/chat/stream` and `GET /api/ai/run/stream` stream incremental assistant tokens and tool calls with the same unbuffered headers.

### 3.4 Diagnostics Health & Live API Docs (`backend/routers/system.py`)
- **`GET /api/diagnostics/health`**: Authenticated live probe returning `{ healthy, uptime_sec, checks: [...] }` covering local DNS (`127.0.0.1:53` UDP query with 1.5s timeout to catch AdGuard Home / safebrowsing stalls early), Mihomo proxy (`7890/7892`), disk free capacity, battery / bypass-charging telemetry, and SQLite WAL index status. Surfaced in the UI via `#diag-modal`.
- **`GET /api/docs`**: Authenticated route catalog dynamically built from `ROUTER.describe_routes()` (280+ routes) returning structured JSON by default, or an Obsidian-themed interactive route explorer HTML page via `?format=html`.

---

## 4. Data Engine: SQLite WAL + FTS5 Search & Revision Store (`backend/core/db.py`)

NovaNAS preserves 100% backward compatibility with its atomic JSON data files (`memos_data.json`, `bills_data.json`, `life_notes.json`, etc.) while layering a pure-stdlib `sqlite3` companion database (`novanas_core.db` inside `DATA_DIR` / `NOVANAS_DATA_DIR`):

- **Concurrency & Durability**: Configured with `PRAGMA journal_mode=WAL`, `PRAGMA synchronous=NORMAL`, and `PRAGMA busy_timeout=5000` under thread-safe connection management.
- **Global Ranked Search (`GET /api/search`, `POST /api/search/reindex`, `GET /api/db/status`)**:
  - `search_index` uses SQLite **FTS5** virtual tables (with automatic graceful `LIKE` fallback if a build lacks FTS5) to index memos, bills, and life notes incrementally on save and on demand via `/api/search/reindex`.
  - `search_all(query, scope, limit)` unifies results across four scopes: `memos`, `files` (bounded walk of `NAS_ROOT` up to depth 4 / 1500 entries with 30s in-memory cache for sub-5ms keystrokes), `bills`/`notes`, and built-in NovaNAS `apps` / quick actions.
- **Memo Version History (`GET /api/memos/history`, `POST /api/memos/restore`)**:
  - `memo_revisions` stores deduplicated snapshots (up to 30 recent revisions per memo, indexed by `(memo_id, created_at DESC)`) hooked safely into both owner saves (`/api/memos/save`) and collaborative public share saves (`/m/<token>/save`).
  - `GET /api/memos/history?id=<id>&limit=25` returns compact revision metadata (`id`, `rev`, `title`, `preview`, `char_count`, `author`, `created_at`); passing `&rev_id=<revision_id>` returns the full snapshot content.
  - `POST /api/memos/restore` records the current state as a safety snapshot first, restores `title` and `content` via `life_tools` (incrementing `rev`), updates the search index, and broadcasts an SSE `update` event so all open tabs refresh immediately.

---

## 5. Resumable Chunked Uploads (`backend/routers/files.py` & `modules/files.js`)

To make large uploads resilient across mobile Wi-Fi and WAN tunnels without breaking fast small uploads:

- **Small Files (`<= 8 MB`)**: Continue using the existing direct `/api/files/upload` single-request path.
- **Large Files (`> 8 MB`)**: The frontend automatically switches to the 4-step resumable chunked protocol with 2 MB chunks, 3x per-chunk retry on transient network errors, and live percentage + MB/s progress UI:
  1. `POST /api/files/upload/init` `{ dir, filename, size, chunk_size?, sha256? }` — validates safe destination inside `NAS_ROOT`, allocates an isolated session under `<tempdir>/novanas_uploads/<upload_id>`, purges stale sessions (`> 6h`), and returns `{ ok, upload_id, chunk_size, uploaded_chunks }`.
  2. `POST /api/files/upload/chunk?upload_id=...&index=...` — writes raw chunk bytes atomically to disk.
  3. `GET /api/files/upload/status?upload_id=...` — reports already-received chunk indices so interrupted uploads can resume cleanly.
  4. `POST /api/files/upload/complete` `{ upload_id, total_chunks }` — validates all chunks `0..total_chunks-1`, assembles atomically into `NAS_ROOT`, verifies optional SHA-256 checksum, cleans up temp files, and returns `{ ok, path, size, sha256 }`.

---

## 6. Automated Backups, Self-Healing Ops & EXIF Photo Timeline

### 6.1 Automated Daily Data Backups & Retention (`backend/services/backup_service.py`, `backend/routers/ops.py`)
- **Zero-Dependency Atomic Archives**: `POST /api/ops/backups/run` (and the lightweight daily scheduler started in `backend/app.py:run_server()`) writes an atomic `novanas-backup-YYYYMMDD-HHMMSS.tar.gz` under `<NAS_ROOT>/Backups/`.
- **Safe Online SQLite Snapshot**: Uses Python's native `sqlite3.Connection.backup()` into a temporary file so WAL transactions in `novanas_core.db` are captured with 100% transactional consistency alongside user JSON data (`memos_data.json`, `bills_data.json`, `vault_data.json`, `fitness_data.json`, `notes.json`, favorites/progress files) and a `manifest.json` index.
- **Secrets Hygiene**: Intentionally excludes sensitive runtime secrets (`config.json`, `mihomo_meta.json`, `rootctl_token.txt`, cookie files).
- **Retention Pruning**: Keeps the newest 14 backup archives automatically and exposes status via `GET /api/ops/backups`.

### 6.2 Self-Healing Ops Watchdog (`GET/POST /api/ops/self-heal`)
- Runs safe, non-destructive operational health checks (and optional remediation on `POST`):
  1. **SQLite WAL Checkpoint & Integrity**: Executes `PRAGMA wal_checkpoint(PASSIVE)` + `PRAGMA quick_check` on `novanas_core.db`.
  2. **Stale Upload Cleanup**: Purges abandoned chunked upload temp directories older than 6 hours under `<tempdir>/novanas_uploads/`.
  3. **Local DNS / AdGuard Watchdog**: Probes `127.0.0.1:53` with a 1.5s UDP DNS test and surfaces actionable remediation guidance (e.g., verifying `safebrowsing_enabled: false` in AdGuard Home if local DNS stalls while upstream `223.5.5.5` succeeds).
  4. **Backup Freshness Check**: Verifies the latest backup is `< 48h` old and can trigger a fresh backup when requested.

### 6.3 Pure-Stdlib EXIF Photo Timeline & Background Thumbnail Pre-Warmer (`backend/services/media_service.py`, `backend/routers/media.py`)
- **Pure-Python JPEG EXIF Parser**: `extract_photo_taken_ts()` reads at most the first 64 KB of `.jpg`/`.jpeg` files, walks JPEG APP1 `Exif\0\0` TIFF headers (handling both little-endian `II` and big-endian `MM` byte orders) to parse `DateTimeOriginal` (`0x9003`) / `DateTimeDigitized` (`0x9004`) / `DateTime` (`0x0132`), and falls back cleanly to `st_mtime` for PNG/WebP/GIF/HEIC/AVIF or EXIF-less images. Results are cached in an in-memory `(abs_path, size, mtime_ns)` LRU cache (up to 10,000 entries).
- **Date-Grouped Timeline (`GET /api/media/timeline`)**: Resolves `dir` safely inside `NAS_ROOT` (skipping hidden dirs, `Backups`, and `thumbs`), sorts descending by capture timestamp, supports pagination (`limit`, `offset`), and groups into `YYYY-MM-DD` / `YYYY-MM` buckets with `date_source` (`"exif"` | `"mtime"`), `thumb_url`, and `raw_url`.
- **Throttled Thumbnail Pre-Warmer (`POST /api/media/thumbs/warm`, `GET /api/media/thumbs/status`)**: Uses a single lazy daemon thread (`ThumbWarmQueue`, sleeping `0.06s` between items, skipping already-cached thumbnails) so the phone NAS warms gallery thumbnails smoothly without thermal throttling.

---

## 7. Frontend Engineering: Code-Splitting, PWA Shell, Extracted Share Template & Memos Pro

Because the phone NAS runs Termux without Node toolchains, frontend modularity uses a **build-on-PC, serve-static-on-NAS** architecture:

```
novanas/frontend/src/                 (HTML partials, CSS layers, JS modules, share/, pwa/)
        │
        ▼  [PC: node frontend/build.mjs]   (Zero external npm deps; Node v22 native + zlib)
novanas/static/
  ├── index.html + index.html.gz      (Assembled SPA shell; ?v=<hash> + PWA manifest/SW hooks)
  ├── style.css  + style.css.gz       (Obsidian Smoked Glass + #d4b483 Warm Champagne)
  ├── app.js     + app.js.gz          (Slimmed core runtime + __novanasBridge / __novanasLoadChunk)
  ├── chunks/*.js (+ .gz)             (On-demand lazy-loaded heavy page chunks)
  ├── share/memo-share.html (+ .gz)   (Compiled /m/<token> standalone share template)
  ├── manifest.webmanifest (+ .gz)    (PWA Web App Manifest)
  ├── sw.js (+ .gz)                   (Immutable-only Service Worker)
  └── tv.js.gz / pc-desktop.html.gz   (Pre-compressed auxiliary bundles)
        │
        ▼  [sync_to_nas.sh -> Phone NAS :8888]
Python stdlib HTTP + zero-CPU .gz + ETag/304 + immutable cache
```

- **Lazy-Loaded Page Chunks (`static/chunks/*.js` + `.gz`)**:
  - Heavy low-frequency pages (Fitness, Image Studio, Anime, Comics, Games, etc.) are compiled into standalone lazy chunks with Level-9 `.gz` siblings, significantly shrinking initial `static/app.js` download and parse time on mobile WAN.
  - Core runtime exposes a clean internal bridge (`window.__novanasBridge`) and deduplicated chunk loader (`window.__novanasLoadChunk(pageName)`) invoked transparently by `core/router.js` on page switch.
- **Lightweight PWA App Shell (`manifest.webmanifest` + `sw.js`)**:
  - Enables standalone home-screen installation on mobile and desktop browsers (`#090a0f` Obsidian theme color).
  - `sw.js` uses an ultra-safe cache-first policy strictly for immutable `?v=` static assets and **never** intercepts `/api/*`, `/m/*`, SSE streams, or `Range` media requests.
- **Extracted Public Memo Share Template (`frontend/src/share/` -> `static/share/memo-share.html`)**:
  - Separates the `/m/<token>` share page HTML, Obsidian/Ivory CSS, and continuous WYSIWYG + SSE collaboration JS out of `life_tools.py` into proper frontend source files validated by `node --check` at build time.
  - `life_tools.py:render_shared_memo_html()` loads `static/share/memo-share.html` with mtime-based caching and injects escaped template tokens + JSON-encoded `window.__SHARE_BOOT__`.
- **Verification Mode (`node frontend/build.mjs --check`)**: Validates module syntax, checks `static/` core bundles, lazy chunks, PWA files, `static/share/memo-share.html`, and all `.gz` siblings for zero drift.
- **Global `Ctrl+K` / `Cmd+K` Command Palette (`#cmdk-modal`) & Diagnostics Modal (`#diag-modal`)**:
  - Accessible via `Ctrl+K` / `Cmd+K` anywhere or topbar `#btn-open-cmdk`, providing debounced `/api/search` queries across memos, files, and apps with full keyboard navigation (`↑`/`↓`/`Enter`/`Esc`) and direct jump actions.
  - `#diag-modal` (topbar `#btn-open-diag` or via Command Palette) renders live health pills from `/api/diagnostics/health`, backup & self-heal triggers, and links directly to `/api/docs?format=html`.
- **Memos Pro Continuous WYSIWYG & Version History (`memos.js`, `memo.html`, `37-memos-pro-canvas.css`)**:
  - Adds a Tencent-Docs-style continuous `contenteditable="true"` rich-text editor (`#memo-rich-editor`, `data-mode="wysiwyg"`) alongside `edit / split / preview` with lossless DOM <-> Markdown serialization, fenced code blocks with language badges, interactive checkboxes, clickable inline/display KaTeX `$...$`/`$$...$$`, Obsidian `![alt|width](url)` images, smart multi-line Markdown paste, clipboard image upload, and live Markdown shortcuts.
  - Keeps `memo-content-inp`, auto-save, and SSE live sync coherent across mode switches and remote edits.
  - `#btn-memo-history` opens `#memo-history-modal` to browse snapshots, preview full historical text, and restore any prior revision in one click.
- **Aesthetic Invariant**: All views preserve the Obsidian Smoked Glass (`#090b10` base, translucent smoked cards) + Warm Champagne (`#d4b483`) + Pearl White palette across desktop and mobile.

---

## 8. Zero-Downtime Deployment & Dual-AI Collaboration Protocol

### 8.1 Safe Deploy Pipeline (`deploy/safe_deploy.sh` & root `safe_deploy.sh` shim)
Root `safe_deploy.sh` is a thin executable forwarding shim delegating to canonical `deploy/safe_deploy.sh` so both invocation paths stay 100% unified. Every deployment on the phone NAS follows a transactional four-stage pipeline:
1. **Preflight Validation**:
   - `python3 -m py_compile` across `server.py`, top-level `*.py`, and all `backend/**/*.py`.
   - Python import smoke test across `backend.app`, every `backend/**` submodule, `server`, and top-level domain modules.
   - `node frontend/build.mjs --check` (on PC, including lazy chunks, PWA, share template, and `.gz` freshness) and `node --check` on `static/app.js`, `static/tv.js`, and `static/chunks/*.js`.
2. **Deploy Lock & Git Snapshot**:
   - Acquires atomic `.deploy_lock` (auto-clearing locks stale >120s).
   - Records `PREV_REV` and commits a recovery snapshot on the phone's local-only `nas-live` branch (`[pc-agy]` or `[nas-ai]`).
3. **Detached Watchdog Restart**:
   - Launches `--internal-watchdog` detached via `setsid` so even an in-app AI self-restart completes safely after HTTP response teardown.
   - Stops `server.py` strictly via `ps -ef | awk '/novanas\/server\.py/ && !/awk/'` (never `pkill -f`, which self-matches SSH subshells).
4. **Health Check & Auto-Rollback**:
   - Polls `GET http://127.0.0.1:8888/` AND `GET http://127.0.0.1:8888/api/auth/status` for HTTP `200`.
   - On success, records `.last_good_rev`; on failure, logs `~/novanas.log`, runs `git reset --hard "$PREV_REV"`, and restarts the previous known-good version.

### 8.2 PC-to-NAS Sync (`deploy/sync_to_nas.sh`)
- Builds frontend assets locally (including `static/chunks/`, `static/share/`, PWA files, and `.gz` siblings), runs `deploy/safe_deploy.sh --check-only`, enforces the **Dual-AI Anti-Overwrite Guard** against remote `[nas-ai]` commits, syncs code artifacts excluding all secret/runtime files and `static/wallpapers/`, and triggers remote `deploy/safe_deploy.sh`.

### 8.3 Secrets & GitHub Policy
- Runtime configs (`config.json`, `pc_agent_config.json`, `mihomo_meta.json`, `ai_config.json`, `vault_data.json`, `novanas_core.db`, cookies, tokens) are gitignored and stored exclusively on the phone NAS with `chmod 600`.
- `DEV_HANDOFF.md` and `nas-live` track local dual-AI collaboration and stay out of public git commits.

---

## 9. Automated Verification (`tests/test_refactor_suite.py`)

Run locally with zero external dependencies:

```bash
python3 -W default novanas/tests/test_refactor_suite.py
bash novanas/safe_deploy.sh --check-only
```

Coverage includes:
1. Full bytecode compilation (`py_compile`) and dynamic import of `server.py` and every module under `backend/` (including the 5 split domain routers, `routers.ops`, `services.backup_service`, `event_bus`, `db`, and `routers.search`).
2. Frontend integrity: `node frontend/build.mjs --check`, JS syntax (`node --check`) on `app.js`, `tv.js`, `sw.js`, `frontend/src/share/memo-share.js`, and every `static/chunks/*.js`, `.gz` pre-compressed artifacts achieving >60% size reduction, PWA manifest & extracted `static/share/memo-share.html`, presence of upgrade DOM IDs, and root `safe_deploy.sh --check-only` shim delegation.
3. Router completeness audit verifying 295+ routes and all critical endpoints across every NovaNAS domain.
4. Isolated ephemeral-port HTTP server boot (in a temporary `NOVANAS_DATA_DIR` + `NOVANAS_ROOT` sandbox so zero real user data is mutated) testing:
   - Static Gzip pre-compression, weak `ETag`, `304 Not Modified`, `immutable` caching on `?v=` assets, `no-cache` on `/`, dynamic JSON Gzip compression, PWA (`manifest.webmanifest`, `sw.js`), and lazy chunk gzip serving (`static/chunks/*.js`).
   - Auth enforcement (`401` vs `200`), WAN guard (`CF-Connecting-IP` / `X-Real-IP`), public read-only vs writable memo sharing, and zero leftover `{{...}}` placeholders + valid inline JS on `/m/<token>`.
   - Real-time SSE (`GET /api/system/stream` and `GET /m/<token>/stream`), HTTP `Range 206` streaming, `GET /api/docs` (JSON & HTML), and `GET /api/diagnostics/health`.
   - Resumable chunked upload lifecycle (`init` -> `chunk` x2 -> `status` -> `complete` + SHA-256 verification + assembled disk bytes).
   - SQLite WAL status (`GET /api/db/status`), global FTS5/ranked search (`GET /api/search` across memos, files, and built-in apps), and memo version history + restore (`GET /api/memos/history`, `POST /api/memos/restore`).
   - Automated backups & self-heal (`POST /api/ops/backups/run` verifying real `.tar.gz` with `manifest.json`, user JSON, secrets excluded, and valid SQLite `quick_check` DB snapshot; `GET /api/ops/backups`; `POST /api/ops/self-heal`).
   - Pure-stdlib EXIF photo timeline (`GET /api/media/timeline` with synthetic `II` & `MM` EXIF JPEGs grouped under `2024-08-15` with `date_source == "exif"`) and background thumbnail pre-warmer (`POST /api/media/thumbs/warm`, `GET /api/media/thumbs/status`).
