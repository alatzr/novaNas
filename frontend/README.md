# NovaNAS Frontend Engineering (`novanas/frontend/`)

Zero-dependency, offline-safe modular frontend source and bundler for NovaNAS, preserving the unified **Obsidian Smoked Glass + Warm Champagne (`#d4b483`) / Pearl White** design system across desktop and mobile.

## Why Zero-Dependency?
- Phone NAS (Huawei nova 2s / Termux) serves pre-built files from `novanas/static/` via pure Python stdlib HTTP — **no Node runtime is required on the phone**.
- Local builds on PC run in `< 300ms` using Node.js v22 built-ins only (`npm install` is never needed).

## Directory Structure
- `src/html/shell.html` + `src/html/partials/` — Modular HTML layout (`login.html`, `sidebar.html`, `topbar.html`, `mini-player.html`, `mobile-tabbar.html`), 19 page sections (`partials/pages/*.html`), and 8 modal groups (`partials/modals/*.html`), assembled via `<!-- @include partials/... -->` directives.
- `src/styles/` + `src/styles/manifest.json` — Layered & domain-separated stylesheets (tokens, base, layout, Obsidian theme, PC control hub, Mihomo proxy, AI workbench, memos, fitness, image studio, media/music/drama, mobile responsive) bundled in deterministic cascade order.
- `src/js/` + `src/js/manifest.json` — Layered `core/` (`dom.js`, `state.js`, `api.js`, `wallpaper.js`, `router.js`, `events.js`), domain `modules/*.js`, and `bootstrap.js`, validated individually via `node --check` and bundled into the shared IIFE scope in `novanas/static/app.js`.
- `build.mjs` — Validates manifests, runs `node --check` on every JS module and the assembled bundle, checks CSS brace balance, expands HTML includes, injects deterministic `?v=<sha256>` cache-busting hashes, writes `novanas/static/{style.css,app.js,index.html}` and `novanas/static/dist/manifest.json`, and optionally emits a standalone static mirror to `frontend/dist/`.

## Commands
Run from `novanas/frontend/` (or pass the path from repo root):

```bash
# Build novanas/static/{index.html,style.css,app.js} + static/dist/manifest.json
node novanas/frontend/build.mjs

# Validate all modular sources, manifests, syntax, and confirm static/ is up to date
node novanas/frontend/build.mjs --check

# Build static/ AND generate standalone CDN/Nginx mirror in novanas/frontend/dist/
node novanas/frontend/build.mjs --dist
```
