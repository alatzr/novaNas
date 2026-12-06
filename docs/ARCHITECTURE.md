# NovaNAS System Architecture

NovaNAS is a zero-dependency, self-hosted Personal NAS Web OS running 24/7 on a Huawei nova 2s Android phone (Termux `aarch64`, Python 3.14 stdlib), paired with a Fedora Linux desktop companion stack and outbound-only WAN relays.

This document describes the modularized layered architecture (`backend/`, `frontend/`, `pc-agent/`, `deploy/`, `tests/`), transport acceleration (Gzip/ETag/304), unified EventBus SSE streaming, SQLite WAL + FTS5 search & revision engine, resumable chunked uploads, `Ctrl+K` Command Palette, Memos Pro WYSIWYG editor, and zero-downtime deployment protocol.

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
├── backend/                   # Modular Python stdlib HTTP backend (zero pip deps)
│   ├── __init__.py
│   ├── app.py                 # Router assembly (incl. search), middleware, static serving, server boot
│   ├── core/
│   │   ├── config.py          # Paths, runtime config load/save, env overrides (NOVANAS_DATA_DIR, etc.)
│   │   ├── auth.py            # PBKDF2/HMAC password hashing, signed session cookies, WAN guard
│   │   ├── router.py          # Declarative HTTP router (exact, prefix, regex) + route catalog metadata
│   │   ├── http.py            # Shared RequestHandler: pre-gzip static, ETag/304, immutable cache, JSON gzip, Range
│   │   ├── event_bus.py       # Thread-safe pub/sub EventBus + lazy 3s system telemetry broadcaster
│   │   ├── db.py              # SQLite WAL + FTS5 (w/ LIKE fallback): search_index & memo_revisions
│   │   ├── telemetry.py       # CPU, RAM, disk, network, battery, Termux service probes
│   │   └── storage.py         # Safe path canonicalization, atomic JSON & staged upload I/O
│   ├── routers/               # Domain-scoped HTTP route modules (280+ routes)
│   │   ├── auth.py            # /api/login, /api/logout, /api/auth/status, /api/change_password
│   │   ├── system.py          # /api/system, /api/system/stream, /api/docs, /api/diagnostics/health, /api/ops/*
│   │   ├── search.py          # /api/search, /api/search/reindex, /api/db/status
│   │   ├── files.py           # /api/files/*, /api/files/upload/{init,chunk,status,complete}, /api/ytdlp/*
│   │   ├── media.py           # /api/media*, /api/comics/*, /api/pica/*, /api/jm/*, /api/venera/*
│   │   ├── music.py           # /api/music/*, /api/ncm/*
│   │   ├── memos_life.py      # /api/memos*, /api/memos/{history,restore}, /m/<token>*, /api/notes*, /api/bills*
│   │   ├── pc_proxy.py        # /api/pc/*, /api/wol/*, /api/proxy/*
│   │   ├── ai.py              # /api/ai/*
│   │   ├── rootctl.py         # /api/rootctl/*
│   │   └── extras.py          # /api/imgstudio/*, /api/fitness/*, /api/anime/*, /api/drama/*,
│   │                          # /api/games/*, /api/sources/*, /api/iptv/*, /api/tv*, /api/tvbox/*
│   └── services/              # Thin facades wrapping top-level domain engines
├── frontend/                  # Modular frontend source tree (PC-side zero-dep Node v22 build)
│   ├── package.json           # "build" & "check" scripts
│   ├── build.mjs              # Validates modules, bundles static/*, bumps ?v=, emits level-9 .gz siblings
│   └── src/
│       ├── html/              # Shell + partials (topbar, pages/memo.html, modals/command-palette.html)
│       ├── styles/            # Obsidian Smoked Glass layers (37-memos-pro-canvas.css, 38-upgrades.css, etc.)
│       └── js/                # Modular runtime (modules/memos.js, command_palette.js, overview-nav.js, files.js, etc.)
├── static/                    # Production runtime assets served directly by Python stdlib HTTP
│   ├── index.html (.gz)       # Generated SPA shell with ?v= cache-busted asset links
│   ├── style.css (.gz)        # Generated Obsidian Smoked Glass + Warm Champagne (#d4b483) CSS
│   ├── app.js (.gz)           # Generated SPA runtime bundle
│   ├── pc-desktop.html (.gz)  # Self-hosted HTML5 Guacamole remote desktop client
│   ├── tv.js (.gz)            # TV lean-back runtime
│   └── play.html / tv.html / guac.min.js / hls.min.js / wallpapers/
├── pc-agent/                  # Canonical Fedora companion subproject (see pc-agent/README.md)
│   ├── pc_agent.py
│   ├── pc_rdp_bridge.js
│   ├── rdp_scaler.py
│   └── README.md
├── deploy/                    # Deployment & PC->NAS sync automation
│   ├── safe_deploy.sh         # Preflight checks + git snapshot + detached watchdog + auto-rollback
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

## 6. Frontend Engineering, Command Palette & Memos Pro WYSIWYG

Because the phone NAS runs Termux without Node toolchains, frontend modularity uses a **build-on-PC, serve-static-on-NAS** architecture:

```
novanas/frontend/src/                 (Modular HTML partials, CSS theme layers, JS modules)
        │
        ▼  [PC: node frontend/build.mjs]   (Zero external npm deps; Node v22 native + zlib)
novanas/static/
  ├── index.html + index.html.gz      (Assembled SPA shell; ?v=<hash> cache-busted links)
  ├── style.css  + style.css.gz       (Obsidian Smoked Glass + #d4b483 Warm Champagne)
  ├── app.js     + app.js.gz          (Validated & bundled client runtime)
  └── tv.js.gz / pc-desktop.html.gz   (Pre-compressed auxiliary bundles)
        │
        ▼  [sync_to_nas.sh -> Phone NAS :8888]
Python stdlib HTTP + zero-CPU .gz + ETag/304 + immutable cache
```

- **Verification Mode (`node frontend/build.mjs --check`)**: Validates module syntax, ensures `static/` bundles match `frontend/src/`, and verifies `.gz` pre-compressed artifacts are present and fresh.
- **Global `Ctrl+K` / `Cmd+K` Command Palette (`#cmdk-modal`) & Diagnostics Modal (`#diag-modal`)**:
  - Accessible via `Ctrl+K` / `Cmd+K` anywhere or topbar `#btn-open-cmdk`, providing debounced `/api/search` queries across memos, files, and apps with full keyboard navigation (`↑`/`↓`/`Enter`/`Esc`) and direct jump actions.
  - `#diag-modal` (topbar `#btn-open-diag` or via Command Palette) renders live health pills from `/api/diagnostics/health` and links directly to `/api/docs?format=html`.
- **Memos Pro Continuous WYSIWYG & Version History (`memos.js`, `memo.html`, `37-memos-pro-canvas.css`)**:
  - Adds a Tencent-Docs-style continuous `contenteditable="true"` rich-text editor (`#memo-rich-editor`, `data-mode="wysiwyg"`) alongside `edit / split / preview` with lossless DOM <-> Markdown serialization, fenced code blocks with language badges, interactive checkboxes, clickable inline/display KaTeX `$...$`/`$$...$$`, Obsidian `![alt|width](url)` images, smart multi-line Markdown paste, clipboard image upload, and live Markdown shortcuts.
  - Keeps `memo-content-inp`, auto-save, and SSE live sync coherent across mode switches and remote edits.
  - `#btn-memo-history` opens `#memo-history-modal` to browse snapshots, preview full historical text, and restore any prior revision in one click.
- **Aesthetic Invariant**: All views preserve the Obsidian Smoked Glass (`#090b10` base, translucent smoked cards) + Warm Champagne (`#d4b483`) + Pearl White palette across desktop and mobile.

---

## 7. Zero-Downtime Deployment & Dual-AI Collaboration Protocol

### 7.1 Safe Deploy Pipeline (`deploy/safe_deploy.sh`)
Every deployment on the phone NAS follows a transactional four-stage pipeline:
1. **Preflight Validation**:
   - `python3 -m py_compile` across `server.py`, top-level `*.py`, and all `backend/**/*.py`.
   - Python import smoke test across `backend.app`, every `backend/**` submodule, `server`, and top-level domain modules.
   - `node frontend/build.mjs --check` (on PC, including `.gz` freshness) and `node --check` on `static/app.js` and `static/tv.js`.
2. **Deploy Lock & Git Snapshot**:
   - Acquires atomic `.deploy_lock` (auto-clearing locks stale >120s).
   - Records `PREV_REV` and commits a recovery snapshot on the phone's local-only `nas-live` branch (`[pc-agy]` or `[nas-ai]`).
3. **Detached Watchdog Restart**:
   - Launches `--internal-watchdog` detached via `setsid` so even an in-app AI self-restart completes safely after HTTP response teardown.
   - Stops `server.py` strictly via `ps -ef | awk '/novanas\/server\.py/ && !/awk/'` (never `pkill -f`, which self-matches SSH subshells).
4. **Health Check & Auto-Rollback**:
   - Polls `GET http://127.0.0.1:8888/` AND `GET http://127.0.0.1:8888/api/auth/status` for HTTP `200`.
   - On success, records `.last_good_rev`; on failure, logs `~/novanas.log`, runs `git reset --hard "$PREV_REV"`, and restarts the previous known-good version.

### 7.2 PC-to-NAS Sync (`deploy/sync_to_nas.sh`)
- Builds frontend assets locally (including `.gz` siblings), runs `deploy/safe_deploy.sh --check-only`, enforces the **Dual-AI Anti-Overwrite Guard** against remote `[nas-ai]` commits, syncs code artifacts excluding all secret/runtime files, and triggers remote `deploy/safe_deploy.sh`.

### 7.3 Secrets & GitHub Policy
- Runtime configs (`config.json`, `pc_agent_config.json`, `mihomo_meta.json`, `ai_config.json`, `vault_data.json`, `novanas_core.db`, cookies, tokens) are gitignored and stored exclusively on the phone NAS with `chmod 600`.
- `DEV_HANDOFF.md` and `nas-live` track local dual-AI collaboration and stay out of public git commits.

---

## 8. Automated Verification (`tests/test_refactor_suite.py`)

Run locally with zero external dependencies:

```bash
python3 -W default novanas/tests/test_refactor_suite.py
bash novanas/deploy/safe_deploy.sh --check-only
```

Coverage includes:
1. Full bytecode compilation (`py_compile`) and dynamic import of `server.py` and every module under `backend/` (including `event_bus`, `db`, and `routers.search`).
2. Frontend integrity: `node frontend/build.mjs --check`, JS syntax (`node --check`), `.gz` pre-compressed artifacts achieving >60% size reduction, presence of upgrade DOM IDs (`#cmdk-modal`, `#diag-modal`, `#memo-rich-editor`, `#memo-history-modal`), and `deploy/safe_deploy.sh --check-only`.
3. Router completeness audit verifying 280+ routes and all critical endpoints across every NovaNAS domain.
4. Isolated ephemeral-port HTTP server boot (in a temporary `NOVANAS_DATA_DIR` + `NOVANAS_ROOT` sandbox so zero real user data is mutated) testing:
   - Static Gzip pre-compression, weak `ETag`, `304 Not Modified`, `immutable` caching on `?v=` assets, `no-cache` on `/`, and dynamic JSON Gzip compression.
   - Auth enforcement (`401` vs `200`), WAN guard (`CF-Connecting-IP` / `X-Real-IP`), and public read-only vs writable memo sharing.
   - Real-time SSE (`GET /api/system/stream` and `GET /m/<token>/stream`), HTTP `Range 206` streaming, `GET /api/docs` (JSON & HTML), and `GET /api/diagnostics/health`.
   - Resumable chunked upload lifecycle (`init` -> `chunk` x2 -> `status` -> `complete` + SHA-256 verification + assembled disk bytes).
   - SQLite WAL status (`GET /api/db/status`), global FTS5/ranked search (`GET /api/search` across memos, files, and built-in apps), and memo version history + restore (`GET /api/memos/history`, `POST /api/memos/restore`).
