# NovaNAS PC Companion Services (`pc-agent/`)

Canonical source directory for the desktop companion services running on the Fedora Linux workstation (GNOME Wayland) alongside the NovaNAS phone portal.

> **Legacy Compatibility**: Root-level copies (`../pc_agent.py`, `../pc_rdp_bridge.js`, `../rdp_scaler.py`) are intentionally retained for backward compatibility with existing deployment paths. Treat `novanas/pc-agent/` as the canonical source of truth for future updates.

---

## Components

| File | Runtime | Default Port | Target Install Path (`systemd --user`) | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `pc_agent.py` | Python 3 (stdlib) | `9876` | `~/.local/share/novanas-agent/pc_agent.py` | Telemetry (CPU/RAM/disk/uptime/OS), power actions (`lock`/`suspend`/`reboot`/`shutdown`), PipeWire volume (`wpctl`), Wayland clipboard (`wl-copy`), URL launch (`xdg-open`), and LAN check-in. |
| `pc_rdp_bridge.js` | Node.js (`guacamole-lite`) | `9877` | `~/.local/share/novanas-rdp-bridge/pc_rdp_bridge.js` | Mints AES-256-CBC `guacamole-lite` tokens (`POST /mint` via `X-Agent-Token`) and proxies Guacamole WebSocket sessions to `guacd` (`127.0.0.1:4822`). |
| `rdp_scaler.py` | Python 3 + Pillow | stdio pipe | `~/.local/share/novanas-rdp-bridge/rdp_scaler.py` | Composites Guacamole layer 0 onto an in-memory framebuffer, performs integer-aligned server-side downscaling + lossy WebP compression with congestion frame-merging. |

---

## Companion Service Stack (Fedora `systemd --user`)

1. **`novanas-pc-agent.service`**: Runs `pc_agent.py` on `:9876`. Reads/generates a `0600` token at `~/.local/share/novanas-agent/token` (or `PC_AGENT_TOKEN` env var).
2. **`novanas-guacd.service`**: Rootless Podman container running `docker.io/guacamole/guacd:1.6.0` with `--network=host` on `127.0.0.1:4822`.
   - **Critical**: Fedora 44 GNOME Remote Desktop (Desktop Sharing on port `3390`) requires EGFX support introduced in `guacd:1.6.0` (1.5.5 fails).
3. **`novanas-rdp-bridge.service`**: Runs `pc_rdp_bridge.js` on `:9877`, spawning `rdp_scaler.py` per downscaled session.
4. **`novanas-jd-tunnel.service`**: Outbound SSH reverse tunnel exposing Fedora `127.0.0.1:9877` to the domestic relay's `127.0.0.1:19877` so WAN remote desktop traffic bypasses the phone NAS Wi-Fi link.

---

## Quality Tiers (`pc_rdp_bridge.js` + `rdp_scaler.py`)

| Tier | Scale | WebP Quality | Min Flush Interval | Target Use |
| :--- | :--- | :--- | :--- | :--- |
| `high` | `1.0x` (native) | `75` | `25ms` | LAN / high-bandwidth crisp text |
| `smooth` | `0.5x` (~720p) | `45` | `45ms` | Balanced WAN / mobile 4G/5G |
| `lite` | `0.333x` (~480p) | `32` | `65ms` | Weak signal / low-bitrate WAN |

Audio is disabled (`disable-audio: true`) to avoid raw PCM bandwidth spikes; client mouse events are rescaled back to native `guacd` coordinates inside `pc_rdp_bridge.js`.

---

## Environment Variables

### `pc_agent.py`
- `PC_AGENT_HOST` (default: `0.0.0.0`)
- `PC_AGENT_PORT` (default: `9876`)
- `PC_AGENT_TOKEN` (optional; falls back to `~/.local/share/novanas-agent/token`)

### `pc_rdp_bridge.js`
- `RDP_BRIDGE_PORT` (default: `9877`)
- `GUACD_HOST` (default: `127.0.0.1`)
- `GUACD_PORT` (default: `4822`)
- `AGENT_TOKEN` or `AGENT_TOKEN_FILE` (default: `~/.local/share/novanas-agent/token`)

---

## Protocol Invariants (Do Not Regress)

1. **Canvas composite mask**: `rdp_scaler.py` MUST emit `img` instructions with channel mask **`14`** (`GUAC_COMP_OVER` / `source-over`). Using `12` (`copy`) clears non-dirty regions to black on partial updates.
2. **Sync timestamps**: Delayed frame flushes in `rdp_scaler.py` MUST reuse `guacd`'s exact `last_sync_ts` — never wall-clock epoch milliseconds.
3. **Hook timing**: `pc_rdp_bridge.js` MUST attach `rdp_scaler.py` synchronously on `guacServer.webSocketServer.on("connection")`, NOT on `guacServer.on("open")` (which executes after an `await` and misses the initial `size,0` instruction).

---

## Security Notes

- Never commit tokens, passwords, or private hostnames/public IPs into this repository.
- Keep `~/.local/share/novanas-agent/token` with permissions `chmod 600`.
- `POST /api/pc/checkin` on NovaNAS is strictly LAN-only and rejects requests carrying `CF-Connecting-IP` or `X-Real-IP`.
