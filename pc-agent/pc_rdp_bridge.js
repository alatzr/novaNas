#!/usr/bin/env node
/**
 * NovaNAS PC RDP-to-WebSocket Bridge (Fedora 44)
 * - Runs alongside guacd (127.0.0.1:4822)
 * - POST /mint (requires X-Agent-Token): mints short-lived encrypted guacamole-lite token
 * - WS / (requires ?token=<minted>): proxies Guacamole protocol over WebSocket to guacd -> RDP
 * - Supports 3 quality tiers with WebP + audio-off + server-side true resolution downscaling:
 *   - high:   native resolution (WebP, no audio)
 *   - smooth: 0.5x true downscale (~1280x720) + WebP q45 + congestion frame-merging
 *   - lite:   0.333x true downscale (~854x480) + WebP q32 + congestion frame-merging
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const readline = require("readline");
const { spawn } = require("child_process");
const GuacamoleLite = require("guacamole-lite");

const PORT = parseInt(process.env.RDP_BRIDGE_PORT || "9877", 10);
const GUACD_HOST = process.env.GUACD_HOST || "127.0.0.1";
const GUACD_PORT = parseInt(process.env.GUACD_PORT || "4822", 10);
const SCALER_SCRIPT = path.join(__dirname, "rdp_scaler.py");
const TOKEN_FILE =
  process.env.AGENT_TOKEN_FILE ||
  path.join(os.homedir(), ".local", "share", "novanas-agent", "token");

const AGENT_TOKEN = (
  process.env.AGENT_TOKEN ||
  (fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, "utf8").trim() : "")
).trim();

if (!AGENT_TOKEN) {
  console.error("[pc_rdp_bridge] Missing AGENT_TOKEN or token file:", TOKEN_FILE);
  process.exit(1);
}

const CRYPT_KEY = crypto.createHash("sha256").update(AGENT_TOKEN).digest();
const CIPHER = "AES-256-CBC";

const QUALITY_PROFILES = {
  high: { scale: 1.0, webpQ: 75, minInterval: 0.025 },
  smooth: { scale: 0.5, webpQ: 45, minInterval: 0.045 },
  lite: { scale: 0.333333, webpQ: 32, minInterval: 0.065 },
};

function encryptToken(payloadObj) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(CIPHER, CRYPT_KEY, iv);
  let encoded = cipher.update(JSON.stringify(payloadObj), "utf8", "base64");
  encoded += cipher.final("base64");
  const data = { iv: iv.toString("base64"), value: encoded };
  return Buffer.from(JSON.stringify(data)).toString("base64");
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 65536) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function parseGuacInstruction(str) {
  const parts = [];
  let i = 0;
  const n = str.length;
  while (i < n) {
    const dot = str.indexOf(".", i);
    if (dot < 0) break;
    const len = parseInt(str.slice(i, dot), 10);
    if (Number.isNaN(len)) break;
    const start = dot + 1;
    const end = start + len;
    parts.push(str.slice(start, end));
    i = end;
    if (i < n) {
      const sep = str[i];
      i += 1;
      if (sep === ";") break;
    }
  }
  return parts;
}

function formatGuacInstruction(parts) {
  return parts.map((p) => {
    const s = String(p);
    return `${s.length}.${s}`;
  }).join(",") + ";";
}

// Scale incoming client mouse coordinates from downscaled space back to native guacd pixels
function rescaleClientMessage(messageStr, scale, srcW, srcH, outW, outH) {
  if (!messageStr || !messageStr.includes("5.mouse,")) return messageStr;
  // Split multiple concatenated Guacamole instructions safely
  let out = "";
  let i = 0;
  const n = messageStr.length;
  while (i < n) {
    const start = i;
    const parts = [];
    while (i < n) {
      const dot = messageStr.indexOf(".", i);
      if (dot < 0) { i = n; break; }
      const len = parseInt(messageStr.slice(i, dot), 10);
      if (Number.isNaN(len)) { i = n; break; }
      const s = dot + 1;
      const e = s + len;
      parts.push(messageStr.slice(s, e));
      i = e;
      if (i < n) {
        const sep = messageStr[i];
        i += 1;
        if (sep === ";") break;
      }
    }
    if (parts[0] === "mouse" && parts.length >= 4) {
      const mx = parseInt(parts[1], 10) || 0;
      const my = parseInt(parts[2], 10) || 0;
      const rx = srcW > 0 && outW > 0
        ? Math.max(0, Math.min(srcW - 1, Math.round((mx * srcW) / outW)))
        : Math.max(0, Math.round(mx / scale));
      const ry = srcH > 0 && outH > 0
        ? Math.max(0, Math.min(srcH - 1, Math.round((my * srcH) / outH)))
        : Math.max(0, Math.round(my / scale));
      out += formatGuacInstruction(["mouse", rx, ry, parts[3]]);
    } else {
      out += messageStr.slice(start, i);
    }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, guacd: `${GUACD_HOST}:${GUACD_PORT}`, scaler: fs.existsSync(SCALER_SCRIPT) }));
    return;
  }

  if (req.method === "POST" && req.url === "/mint") {
    const provided = (req.headers["x-agent-token"] || "").toString().trim();
    const a = Buffer.from(provided);
    const b = Buffer.from(AGENT_TOKEN);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
      return;
    }

    try {
      const body = await readJsonBody(req);
      const rdpPort = parseInt(body.port || "3390", 10);
      if (!Number.isInteger(rdpPort) || rdpPort < 1024 || rdpPort > 65535) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Invalid RDP port" }));
        return;
      }

      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const width = Math.max(640, Math.min(3840, parseInt(body.width || "1280", 10) || 1280));
      const height = Math.max(480, Math.min(2160, parseInt(body.height || "800", 10) || 800));
      const dpi = Math.max(72, Math.min(300, parseInt(body.dpi || "96", 10) || 96));
      const rawQ = String(body.quality || "high").toLowerCase();
      const quality = QUALITY_PROFILES[rawQ] ? rawQ : "high";
      const isHigh = quality === "high";

      const settings = {
        hostname: "127.0.0.1",
        port: String(rdpPort),
        "ignore-cert": "true",
        security: String(body.security || "any"),
        width: String(width),
        height: String(height),
        dpi: String(dpi),
        "resize-method": "display-update",
        // Disable raw 44.1kHz PCM audio (saves ~1.41 Mbps over WAN!)
        "disable-audio": "true",
        audio: [],
        image: ["image/webp", "image/jpeg", "image/png"],
        "enable-wallpaper": isHigh ? "true" : "false",
        "enable-font-smoothing": "true",
        "enable-desktop-composition": isHigh ? "true" : "false",
        "enable-theming": isHigh ? "true" : "false",
        "enable-menu-animations": "false",
        "enable-full-window-drag": "false",
        // Custom metadata used by our bridge scaler (ignored by guacd)
        novanas_quality: quality,
      };
      if (username) settings.username = username;
      if (password) settings.password = password;

      const token = encryptToken({
        connection: {
          type: "rdp",
          settings,
        },
      });

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, token, quality }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

const guacServer = new GuacamoleLite(
  { server },
  { host: GUACD_HOST, port: GUACD_PORT },
  {
    crypt: {
      cypher: CIPHER,
      key: CRYPT_KEY,
    },
    log: {
      level: "ERRORS",
    },
    connectionDefaultSettings: {
      rdp: {
        audio: [],
        video: null,
        image: ["image/webp", "image/jpeg", "image/png"],
      },
    },
    allowedUnencryptedConnectionSettings: {
      rdp: ["width", "height", "dpi"],
    },
  }
);

// Attach server-side true resolution downscaler + WebP compressor BEFORE guacd TCP handshake completes
function attachScalerToConnection(conn) {
  try {
    const connCfg = (conn.connectionSettings && conn.connectionSettings.connection) || {};
    const quality = String(connCfg.novanas_quality || "high").toLowerCase();
    const profile = QUALITY_PROFILES[quality] || QUALITY_PROFILES.high;
    if (profile.scale >= 0.99 || !fs.existsSync(SCALER_SCRIPT)) return;

    const proc = spawn("python3", [
      "-u",
      SCALER_SCRIPT,
      String(profile.scale),
      String(profile.webpQ),
      String(profile.minInterval),
    ], { stdio: ["pipe", "pipe", "pipe"] });

    let srcW = 0, srcH = 0, outW = 0, outH = 0;
    let flushTimer = null;
    let alive = true;

    const origSend = conn.send.bind(conn);
    const origSendToGuacd = conn.sendMessageToGuacd.bind(conn);

    proc.stderr.on("data", (d) => {
      console.error("[rdp_scaler]", d.toString().trim());
    });
    proc.on("exit", () => { alive = false; });

    const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      if (!line || conn.state === conn.STATE_CLOSED) return;
      try {
        const inst = JSON.parse(line);
        origSend(inst);
      } catch {}
    });

    // A burst's last frame only needs to wait one scaler interval.
    const flushDelay = Math.ceil(profile.minInterval * 1000);
    function scheduleFinalFlush(delay = flushDelay) {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(() => {
        flushTimer = null;
        if (!alive || !proc.stdin.writable || conn.state === conn.STATE_CLOSED) return;
        const buffered = (conn.webSocket && conn.webSocket.bufferedAmount) || 0;
        if (buffered > 65536) {
          scheduleFinalFlush(90);
          return;
        }
        try { proc.stdin.write('{"cmd":"flush"}\n'); } catch {}
      }, delay);
    }

    conn.send = (message) => {
      if (!alive || !proc.stdin.writable) {
        origSend(message);
        return;
      }
      const str = typeof message === "string" ? message : message.toString("utf8");
      if (str.startsWith("4.size,1.0,")) {
        const parts = parseGuacInstruction(str);
        if (parts[0] === "size" && parts[1] === "0" && parts.length >= 4) {
          srcW = parseInt(parts[2], 10) || 0;
          srcH = parseInt(parts[3], 10) || 0;
          outW = Math.max(1, Math.round(srcW * profile.scale));
          outH = Math.max(1, Math.round(srcH * profile.scale));
          console.log(`[pc_rdp_bridge] Conn #${conn.connectionId} scaling ${srcW}x${srcH} -> ${outW}x${outH} (${quality})`);
        }
      }
      const buffered = (conn.webSocket && conn.webSocket.bufferedAmount) || 0;
      const congested = buffered > 65536;
      if (str.startsWith("4.sync,")) {
        scheduleFinalFlush();
      }
      try {
        proc.stdin.write(JSON.stringify([str, congested ? 1 : 0]) + "\n");
      } catch {
        origSend(message);
      }
    };

    conn.sendMessageToGuacd = (message) => {
      const str = typeof message === "string" ? message : message.toString("utf8");
      const mapped = rescaleClientMessage(str, profile.scale, srcW, srcH, outW, outH);
      origSendToGuacd(mapped);
    };

    conn.on("close", () => {
      alive = false;
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      try { rl.close(); } catch {}
      try { proc.kill("SIGTERM"); } catch {}
    });

    console.log(`[pc_rdp_bridge] Attached scaler (${quality}: scale=${profile.scale}, webpQ=${profile.webpQ}) for conn #${conn.connectionId}`);
  } catch (e) {
    console.error("[pc_rdp_bridge] Failed to attach scaler:", e.message);
  }
}

guacServer.webSocketServer.removeAllListeners("connection");
guacServer.webSocketServer.on("connection", async (webSocketConnection, request) => {
  await guacServer.newConnection(webSocketConnection, request);
  for (const conn of guacServer.activeConnections.values()) {
    if (conn.webSocket === webSocketConnection) {
      attachScalerToConnection(conn);
      break;
    }
  }
});

guacServer.on("error", (clientConnection, error) => {
  console.error("[guacServer error]", error && error.message ? error.message : error);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[pc_rdp_bridge] Listening on 0.0.0.0:${PORT} -> guacd ${GUACD_HOST}:${GUACD_PORT}`);
});

function shutdown() {
  try { server.close(); } catch {}
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
