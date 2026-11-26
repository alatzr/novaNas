#!/usr/bin/env node
/**
 * NovaNAS PC RDP-to-WebSocket Bridge (Fedora 44)
 * - Runs alongside guacd (127.0.0.1:4822)
 * - POST /mint (requires X-Agent-Token): mints short-lived encrypted guacamole-lite token
 * - WS / (requires ?token=<minted>): proxies Guacamole protocol over WebSocket to guacd -> RDP
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const GuacamoleLite = require("guacamole-lite");

const PORT = parseInt(process.env.RDP_BRIDGE_PORT || "9877", 10);
const GUACD_HOST = process.env.GUACD_HOST || "127.0.0.1";
const GUACD_PORT = parseInt(process.env.GUACD_PORT || "4822", 10);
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

// 32-byte key for AES-256-CBC (guacamole-lite requirement)
const CRYPT_KEY = crypto.createHash("sha256").update(AGENT_TOKEN).digest();
const CIPHER = "AES-256-CBC";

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
      } catch (e) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, guacd: `${GUACD_HOST}:${GUACD_PORT}` }));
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
      const quality = String(body.quality || "high").toLowerCase();
      const isSmooth = quality === "smooth";

      const settings = {
        hostname: "127.0.0.1",
        port: String(rdpPort),
        "ignore-cert": "true",
        security: String(body.security || "any"),
        width: String(width),
        height: String(height),
        dpi: String(dpi),
        "resize-method": "display-update",
        "color-depth": isSmooth ? "16" : "24",
        "enable-wallpaper": isSmooth ? "false" : "true",
        "enable-font-smoothing": "true",
        "enable-desktop-composition": isSmooth ? "false" : "true",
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
      res.end(JSON.stringify({ ok: true, token }));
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
    allowedUnencryptedConnectionSettings: {
      rdp: ["width", "height", "dpi"],
    },
  }
);

guacServer.on("error", (clientConnection, error) => {
  console.error("[guacServer error]", error && error.message ? error.message : error);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[pc_rdp_bridge] Listening on 0.0.0.0:${PORT} -> guacd ${GUACD_HOST}:${GUACD_PORT}`);
});
