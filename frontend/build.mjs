#!/usr/bin/env node
/**
 * NovaNAS Frontend Zero-Dependency Builder & Validator (Node v22+)
 *
 * Usage:
 *   node novanas/frontend/build.mjs          # Validate sources & build static/{style.css,app.js,index.html,chunks/*,share/memo-share.html,manifest.webmanifest,sw.js} + .gz
 *   node novanas/frontend/build.mjs --check  # Validate all modular sources, manifests, syntax, CSS balance & verify static/ matches build output
 *   node novanas/frontend/build.mjs --dist   # Build static/ AND emit standalone mirror in novanas/frontend/dist/
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FRONTEND_DIR = __dirname;
const SRC_DIR = path.join(FRONTEND_DIR, "src");
const HTML_DIR = path.join(SRC_DIR, "html");
const STYLES_DIR = path.join(SRC_DIR, "styles");
const JS_DIR = path.join(SRC_DIR, "js");
const SHARE_DIR = path.join(SRC_DIR, "share");
const PWA_DIR = path.join(SRC_DIR, "pwa");

const REPO_ROOT = path.resolve(FRONTEND_DIR, "..");
const STATIC_DIR = path.join(REPO_ROOT, "static");
const STATIC_DIST_DIR = path.join(STATIC_DIR, "dist");
const STATIC_CHUNKS_DIR = path.join(STATIC_DIR, "chunks");
const STATIC_SHARE_DIR = path.join(STATIC_DIR, "share");
const FRONTEND_DIST_DIR = path.join(FRONTEND_DIR, "dist");

const args = new Set(process.argv.slice(2));
const CHECK_ONLY = args.has("--check");
const EMIT_DIST = args.has("--dist");
const QUIET = args.has("--quiet");

const REQUIRED_SHARE_PLACEHOLDERS = [
  "{{PAGE_TITLE}}",
  "{{PERM_CLS}}",
  "{{PERM_LABEL}}",
  "{{TOP_ACTIONS_HTML}}",
  "{{RO_HEADER_CLS}}",
  "{{RO_META_HTML}}",
  "{{BODY_CLS}}",
  "{{BODY_HTML}}",
  "{{EDIT_AREA_HTML}}",
  "{{SHARE_BOOT_JSON}}",
];

const CHUNK_BRIDGE_HELPERS = [
  "$",
  "$$",
  "state",
  "api",
  "toast",
  "fmtBytes",
  "fmtTime",
  "fmtShortDate",
  "fmtUptime",
  "fmtAudioTime",
  "escapeHtml",
  "esc",
  "copyText",
  "loadResource",
  "loadHls",
  "watchMediaQueue",
  "renderSimpleMd",
  "syncNavGuard",
  "switchPage",
  "resetFloatingModalPos",
  "initFloatingModalDrag",
  "closeStorageModal",
];

function log(msg) {
  if (!QUIET) console.log(msg);
}

function sha256Short(content, len = 10) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex").slice(0, len);
}

function readUtf8(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required source file: ${path.relative(REPO_ROOT, filePath)}`);
  }
  return fs.readFileSync(filePath, "utf8");
}

function listFilesRecursive(dir, ext, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, ext, baseDir));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(path.relative(baseDir, full).split(path.sep).join("/"));
    }
  }
  return results.sort();
}

/**
 * Validate CSS brace depth (ignoring strings & block comments) so no module has unclosed blocks.
 */
function validateCssBraces(cssText, relPath) {
  let depth = 0;
  let inComment = false;
  let quote = null;
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText[i];
    const next = cssText[i + 1];
    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) {
        throw new Error(`CSS syntax error: unexpected '}' in ${relPath}`);
      }
    }
  }
  if (inComment) throw new Error(`CSS syntax error: unclosed comment in ${relPath}`);
  if (depth !== 0) throw new Error(`CSS syntax error: unbalanced braces (depth=${depth}) in ${relPath}`);
}

/**
 * Run `node --check` on a JS file to guarantee every modular file and final bundle parses cleanly.
 */
function checkJsSyntaxFile(filePath, label) {
  try {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString("utf8").trim() : err.message;
    throw new Error(`JS syntax check failed for ${label}:\n${stderr}`);
  }
}

function checkJsSyntaxSource(jsCode, label) {
  const tmpFile = path.join(FRONTEND_DIR, `.check-${sha256Short(label + jsCode, 8)}.tmp.js`);
  try {
    fs.writeFileSync(tmpFile, jsCode, "utf8");
    checkJsSyntaxFile(tmpFile, label);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

/**
 * Load and validate a manifest.json listing ordered relative files (and optional chunks map).
 */
function loadOrderedManifest(manifestPath, baseDir, ext, allowChunks = false) {
  const raw = readUtf8(manifestPath);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${path.relative(REPO_ROOT, manifestPath)}: ${err.message}`);
  }
  if (!parsed || !Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new Error(`Manifest ${path.relative(REPO_ROOT, manifestPath)} must contain a non-empty "files" array`);
  }

  const seen = new Set();
  const registerEntry = (rel, contextLabel) => {
    if (typeof rel !== "string" || !rel.endsWith(ext)) {
      throw new Error(`Invalid entry "${rel}" in ${contextLabel}`);
    }
    if (seen.has(rel)) {
      throw new Error(`Duplicate entry "${rel}" in ${path.relative(REPO_ROOT, manifestPath)}`);
    }
    seen.add(rel);
    const full = path.join(baseDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Manifest entry not found: ${path.relative(REPO_ROOT, full)}`);
    }
  };

  for (const rel of parsed.files) {
    registerEntry(rel, path.relative(REPO_ROOT, manifestPath));
  }

  if (allowChunks && parsed.chunks && typeof parsed.chunks === "object") {
    for (const [chunkName, cfg] of Object.entries(parsed.chunks)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(chunkName)) {
        throw new Error(`Invalid chunk name "${chunkName}" in ${path.relative(REPO_ROOT, manifestPath)}`);
      }
      if (!cfg || !Array.isArray(cfg.files) || cfg.files.length === 0) {
        throw new Error(`Chunk "${chunkName}" must specify a non-empty "files" array`);
      }
      for (const rel of cfg.files) {
        registerEntry(rel, `chunk "${chunkName}"`);
      }
    }
  }

  // Ensure no orphaned source files were left out of the manifest
  const onDisk = listFilesRecursive(baseDir, ext);
  const orphaned = onDisk.filter((f) => !seen.has(f));
  if (orphaned.length > 0) {
    throw new Error(
      `Orphaned ${ext} source files not listed in ${path.relative(REPO_ROOT, manifestPath)}: ${orphaned.join(", ")}`
    );
  }

  return parsed;
}

/**
 * Inject lossless Chromium 83 (Android TV WebView) fallbacks for `inset:` and `dvh/svh/lvh`.
 */
function injectLegacyCssFallbacks(css) {
  // 1. Expand `inset: v1 [v2] [v3] [v4]` -> `top/right/bottom/left`
  let out = css.replace(/(^|[;{\s])inset\s*:\s*([^;{}]+);/g, (_m, lead, rawVal) => {
    const hasImp = /!important\s*$/i.test(rawVal);
    const imp = hasImp ? " !important" : "";
    const clean = rawVal.replace(/!important\s*$/i, "").trim();
    const parts = clean.split(/\s+/);
    let t, r, b, l;
    if (parts.length === 1) { t = r = b = l = parts[0]; }
    else if (parts.length === 2) { t = b = parts[0]; r = l = parts[1]; }
    else if (parts.length === 3) { t = parts[0]; r = l = parts[1]; b = parts[2]; }
    else if (parts.length === 4) { [t, r, b, l] = parts; }
    else return _m;
    return `${lead}top: ${t}${imp}; right: ${r}${imp}; bottom: ${b}${imp}; left: ${l}${imp};`;
  });

  // 2. Duplicate declarations using dvh/svh/lvh with a preceding `vh` fallback
  out = out.replace(/(^|[;{\s])([a-z-]+\s*:\s*[^;{}]*?\b\d+(?:\.\d+)?(?:dvh|svh|lvh)[^;{}]*;)/gi, (m, lead, decl) => {
    const fallback = decl.replace(/(\d+(?:\.\d+)?)(?:dvh|svh|lvh)\b/gi, "$1vh");
    return `${lead}${fallback} ${decl}`;
  });
  return out;
}

/**
 * Conservative lossless CSS minifier: strips block comments, collapses redundant whitespace
 * and trailing semicolons while strictly preserving quoted strings, url(...), and calc(...) spaces.
 */
function minifyCssSafe(cssText) {
  let out = "";
  let inComment = false;
  let quote = null;
  let urlDepth = 0;
  let calcDepth = 0;
  let len = cssText.length;

  for (let i = 0; i < len; i++) {
    const ch = cssText[i];
    const next = cssText[i + 1];
    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < len) {
        out += next;
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (urlDepth === 0 && (ch === "u" || ch === "U") && cssText.slice(i, i + 4).toLowerCase() === "url(") {
      urlDepth = 1;
      out += cssText.slice(i, i + 4);
      i += 3;
      continue;
    }
    if (urlDepth > 0) {
      if (ch === "(") urlDepth++;
      else if (ch === ")") urlDepth--;
      out += ch;
      continue;
    }
    if ((ch === "c" || ch === "C") && cssText.slice(i, i + 5).toLowerCase() === "calc(") {
      calcDepth++;
      out += cssText.slice(i, i + 5);
      i += 4;
      continue;
    }
    if (calcDepth > 0) {
      if (ch === "(") calcDepth++;
      else if (ch === ")") calcDepth--;
      if (/\s/.test(ch)) {
        if (out.length && out[out.length - 1] !== " ") out += " ";
        continue;
      }
      out += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < len && /\s/.test(cssText[j])) j++;
      i = j - 1;
      const prev = out[out.length - 1] || "";
      const nxt = cssText[j] || "";
      if (!prev || !nxt) continue;
      if ("{};:,>~".includes(prev) || "{};,>~".includes(nxt)) continue;
      if (prev === "(" || nxt === ")") continue;
      out += " ";
      continue;
    }
    if (ch === ";" && next === "}") continue;
    out += ch;
  }
  return out.replace(/;}/g, "}").trim() + "\n";
}

/**
 * Assemble modular CSS from frontend/src/styles/manifest.json.
 */
function assembleCss() {
  const manifestPath = path.join(STYLES_DIR, "manifest.json");
  const manifest = loadOrderedManifest(manifestPath, STYLES_DIR, ".css");
  const chunks = [];
  const modulesMeta = [];

  for (const rel of manifest.files) {
    const full = path.join(STYLES_DIR, rel);
    const content = readUtf8(full).replace(/\r\n/g, "\n");
    validateCssBraces(content, `styles/${rel}`);
    const trimmed = content.replace(/\n+$/, "");
    chunks.push(trimmed);
    modulesMeta.push({
      file: rel,
      lines: content.split("\n").length,
      bytes: Buffer.byteLength(content, "utf8"),
    });
  }

  const rawCombined = injectLegacyCssFallbacks(chunks.join("\n\n") + "\n");
  const output = "/* NovaNAS Bundled CSS */\n" + minifyCssSafe(rawCombined);
  validateCssBraces(output, "assembled style.css");
  return {
    output,
    hash: sha256Short(output),
    modules: modulesMeta,
  };
}

/**
 * Assemble main app.js + lazy-loaded page chunks from frontend/src/js/manifest.json.
 */
function assembleJsAndChunks() {
  const manifestPath = path.join(JS_DIR, "manifest.json");
  const manifest = loadOrderedManifest(manifestPath, JS_DIR, ".js", true);

  // 1. Build lazy chunks first so deterministic chunk URLs (?v=<hash>) can be embedded into app.js
  const builtChunks = [];
  const chunkUrlMap = {};
  const chunkDefs = manifest.chunks || {};

  for (const [chunkName, cfg] of Object.entries(chunkDefs)) {
    const parts = [];
    const mods = [];
    for (const rel of cfg.files) {
      const full = path.join(JS_DIR, rel);
      checkJsSyntaxFile(full, `js/${rel}`);
      const content = readUtf8(full).replace(/\r\n/g, "\n");
      const trimmed = content.replace(/\n+$/, "");
      parts.push(`  /* ====== [chunk-module: ${rel}] ====== */\n${trimmed}`);
      mods.push({
        file: rel,
        lines: content.split("\n").length,
        bytes: Buffer.byteLength(content, "utf8"),
      });
    }

    const exportsList = Array.isArray(cfg.exports) ? cfg.exports : [];
    const exportLines = exportsList
      .map((sym) => `    ${sym}: typeof ${sym} !== "undefined" ? ${sym} : undefined,`)
      .join("\n");

    const destructure = CHUNK_BRIDGE_HELPERS.join(", ");
    const chunkOutput =
      `// NovaNAS Lazy Chunk (${chunkName}) — Generated by novanas/frontend/build.mjs (DO NOT EDIT DIRECTLY)\n` +
      `(() => {\n` +
      `  const __b = window.__novanasBridge;\n` +
      `  if (!__b || !__b.helpers) throw new Error("NovaNAS bridge not initialized for chunk: ${chunkName}");\n` +
      `  const { ${destructure} } = __b.helpers;\n\n` +
      `${parts.join("\n\n")}\n\n` +
      `  __b.registerChunk(${JSON.stringify(chunkName)}, {\n` +
      `${exportLines}\n` +
      `  });\n` +
      `})();\n`;

    checkJsSyntaxSource(chunkOutput, `assembled static/chunks/${chunkName}.js`);
    const hash = sha256Short(chunkOutput);
    const relStatic = `chunks/${chunkName}.js`;
    const url = `/static/${relStatic}?v=${hash}`;
    chunkUrlMap[chunkName] = url;
    builtChunks.push({
      name: chunkName,
      relStatic,
      url,
      hash,
      pages: Array.isArray(cfg.pages) ? cfg.pages : [],
      exports: exportsList,
      modules: mods,
      output: chunkOutput,
    });
  }

  // 2. Assemble main app.js bundle inside shared IIFE scope
  const mainParts = [];
  const mainModulesMeta = [];
  const chunkManifestJson = JSON.stringify(chunkUrlMap);

  for (const rel of manifest.files) {
    const full = path.join(JS_DIR, rel);
    checkJsSyntaxFile(full, `js/${rel}`);
    let content = readUtf8(full).replace(/\r\n/g, "\n");
    if (content.includes("/* @chunk-manifest */ {}")) {
      content = content.replace("/* @chunk-manifest */ {}", chunkManifestJson);
    }
    const trimmed = content.replace(/\n+$/, "");
    mainParts.push(`  /* ====== [module: ${rel}] ====== */\n${trimmed}`);
    mainModulesMeta.push({
      file: rel,
      lines: content.split("\n").length,
      bytes: Buffer.byteLength(content, "utf8"),
    });
  }

  const header =
    "// NovaNAS Bundled Application — Generated by novanas/frontend/build.mjs (DO NOT EDIT DIRECTLY; edit novanas/frontend/src/js/*)\n";
  const output = `${header}(() => {\n${mainParts.join("\n\n")}\n})();\n`;
  checkJsSyntaxSource(output, "assembled static/app.js");

  return {
    main: {
      output,
      hash: sha256Short(output),
      modules: mainModulesMeta,
    },
    chunks: builtChunks,
    chunkUrlMap,
  };
}

/**
 * Recursively expand <!-- @include partials/... --> directives in shell.html.
 */
function assembleHtml(cssHash, jsHash) {
  const shellPath = path.join(HTML_DIR, "shell.html");
  const includedFiles = new Set();

  function resolveFile(filePath, stack = []) {
    const abs = path.resolve(filePath);
    if (stack.includes(abs)) {
      throw new Error(`Circular HTML @include detected: ${[...stack, abs].join(" -> ")}`);
    }
    const content = readUtf8(abs).replace(/\r\n/g, "\n");
    const includeRe = /^([ \t]*)<!--\s*@include\s+([^\s]+)\s*-->[ \t]*$/gm;

    return content.replace(includeRe, (_match, _indent, relTarget) => {
      const targetPath = path.resolve(HTML_DIR, relTarget);
      if (!targetPath.startsWith(HTML_DIR + path.sep)) {
        throw new Error(`HTML @include escapes src/html directory: ${relTarget}`);
      }
      const relFromHtml = path.relative(HTML_DIR, targetPath).split(path.sep).join("/");
      includedFiles.add(relFromHtml);
      const resolved = resolveFile(targetPath, [...stack, abs]);
      return resolved.replace(/\n+$/, "");
    });
  }

  let html = resolveFile(shellPath);

  if (/<!--\s*@include\b/.test(html)) {
    throw new Error("Unresolved <!-- @include --> directive remained in assembled HTML");
  }

  // Ensure no orphaned HTML partials exist under src/html/partials
  const partialsOnDisk = listFilesRecursive(path.join(HTML_DIR, "partials"), ".html", HTML_DIR);
  const orphanedPartials = partialsOnDisk.filter((f) => !includedFiles.has(f));
  if (orphanedPartials.length > 0) {
    throw new Error(`Orphaned HTML partials not included by shell.html: ${orphanedPartials.join(", ")}`);
  }

  // Inject deterministic content-hash cache-busting query strings
  html = html
    .replaceAll("{{CSS_HASH}}", cssHash)
    .replaceAll("{{JS_HASH}}", jsHash);

  if (!html.endsWith("\n")) html += "\n";

  // Basic structural sanity check on assembled HTML
  if (!html.includes("<!DOCTYPE html>") || !html.includes("</html>")) {
    throw new Error("Assembled HTML missing DOCTYPE or closing </html>");
  }
  if (!html.includes(`/style.css?v=${cssHash}`) || !html.includes(`/app.js?v=${jsHash}`)) {
    throw new Error("Assembled HTML missing cache-busted /style.css or /app.js references");
  }

  return {
    output: html,
    hash: sha256Short(html),
    partials: [...includedFiles].sort(),
  };
}

/**
 * Assemble public memo share template from frontend/src/share/ -> static/share/memo-share.html.
 */
function assembleShareTemplate() {
  const htmlPath = path.join(SHARE_DIR, "memo-share.html");
  const cssPath = path.join(SHARE_DIR, "memo-share.css");
  const jsPath = path.join(SHARE_DIR, "memo-share.js");

  const tpl = readUtf8(htmlPath).replace(/\r\n/g, "\n");
  const css = readUtf8(cssPath).replace(/\r\n/g, "\n");
  const js = readUtf8(jsPath).replace(/\r\n/g, "\n");

  validateCssBraces(css, "share/memo-share.css");
  checkJsSyntaxFile(jsPath, "share/memo-share.js");

  if (!tpl.includes("/* @inline memo-share.css */")) {
    throw new Error("share/memo-share.html missing /* @inline memo-share.css */ marker");
  }
  if (!tpl.includes("/* @inline memo-share.js */")) {
    throw new Error("share/memo-share.html missing /* @inline memo-share.js */ marker");
  }

  let output = tpl
    .replace("/* @inline memo-share.css */", css.replace(/\n+$/, ""))
    .replace("/* @inline memo-share.js */", js.replace(/\n+$/, ""));

  if (!output.endsWith("\n")) output += "\n";

  // Verify every required backend placeholder token is preserved intact
  const missingTokens = REQUIRED_SHARE_PLACEHOLDERS.filter((tok) => !output.includes(tok));
  if (missingTokens.length > 0) {
    throw new Error(`Assembled share/memo-share.html missing required placeholders: ${missingTokens.join(", ")}`);
  }

  return {
    relStatic: "share/memo-share.html",
    output,
    hash: sha256Short(output),
    cssBytes: Buffer.byteLength(css, "utf8"),
    jsBytes: Buffer.byteLength(js, "utf8"),
  };
}

/**
 * Validate and prepare lightweight PWA assets from frontend/src/pwa/.
 */
function assemblePwaAssets(buildHash = "v1") {
  const manifestPath = path.join(PWA_DIR, "manifest.webmanifest");
  const swPath = path.join(PWA_DIR, "sw.js");

  const manifestText = readUtf8(manifestPath).replace(/\r\n/g, "\n");
  let manifestObj;
  try {
    manifestObj = JSON.parse(manifestText);
  } catch (err) {
    throw new Error(`Invalid JSON in pwa/manifest.webmanifest: ${err.message}`);
  }
  for (const key of ["name", "short_name", "display", "theme_color", "background_color", "icons"]) {
    if (!manifestObj[key]) {
      throw new Error(`pwa/manifest.webmanifest missing required field "${key}"`);
    }
  }

  checkJsSyntaxFile(swPath, "pwa/sw.js");
  const swText = readUtf8(swPath)
    .replace(/\r\n/g, "\n")
    .replace(/__BUILD_HASH__/g, String(buildHash || "v1"));
  if (!swText.includes("/api/") || !swText.includes("/m/") || !swText.includes("text/event-stream")) {
    throw new Error("pwa/sw.js must explicitly bypass /api/*, /m/*, and text/event-stream");
  }

  return {
    manifest: {
      relStatic: "manifest.webmanifest",
      output: manifestText.endsWith("\n") ? manifestText : `${manifestText}\n`,
      hash: sha256Short(manifestText),
    },
    sw: {
      relStatic: "sw.js",
      output: swText.endsWith("\n") ? swText : `${swText}\n`,
      hash: sha256Short(swText),
    },
  };
}

const EXTRA_PASSTHROUGH_GZIP = [
  "tv.js",
  "hls.min.js",
  "guac.min.js",
  "pc-desktop.html",
  "play.html",
];

function gzipLevel9(buf) {
  return zlib.gzipSync(buf, { level: 9 });
}

function fmtSizeKb(bytes) {
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function fmtCompressionLine(name, rawBytes, gzBytes) {
  const savedPct = rawBytes > 0 ? (((rawBytes - gzBytes) / rawBytes) * 100).toFixed(1) : "0.0";
  return (
    `  ${name.padEnd(28)} ${String(rawBytes).padStart(7)} B (${fmtSizeKb(rawBytes).padStart(8)})` +
    ` -> .gz ${String(gzBytes).padStart(7)} B (${fmtSizeKb(gzBytes).padStart(8)}) | -${savedPct}%`
  );
}

function buildManifestPayload(cssRes, jsBundle, htmlRes, shareRes, pwaRes, gzipStats = {}) {
  const chunksPayload = {};
  for (const ch of jsBundle.chunks) {
    chunksPayload[ch.name] = {
      version: ch.hash,
      url: ch.url,
      file: ch.relStatic,
      bytes: Buffer.byteLength(ch.output, "utf8"),
      gzipBytes: gzipStats[ch.relStatic]?.gzBytes ?? null,
      pages: ch.pages,
      modules: ch.modules.map((m) => m.file),
    };
  }
  return {
    generator: "novanas/frontend/build.mjs",
    assets: {
      "style.css": {
        version: cssRes.hash,
        url: `/style.css?v=${cssRes.hash}`,
        bytes: Buffer.byteLength(cssRes.output, "utf8"),
        gzipBytes: gzipStats["style.css"]?.gzBytes ?? null,
        lines: cssRes.output.split("\n").length - 1,
        moduleCount: cssRes.modules.length,
        modules: cssRes.modules.map((m) => m.file),
      },
      "app.js": {
        version: jsBundle.main.hash,
        url: `/app.js?v=${jsBundle.main.hash}`,
        bytes: Buffer.byteLength(jsBundle.main.output, "utf8"),
        gzipBytes: gzipStats["app.js"]?.gzBytes ?? null,
        lines: jsBundle.main.output.split("\n").length - 1,
        moduleCount: jsBundle.main.modules.length,
        modules: jsBundle.main.modules.map((m) => m.file),
      },
      "index.html": {
        version: htmlRes.hash,
        bytes: Buffer.byteLength(htmlRes.output, "utf8"),
        gzipBytes: gzipStats["index.html"]?.gzBytes ?? null,
        lines: htmlRes.output.split("\n").length - 1,
        partialCount: htmlRes.partials.length,
        partials: htmlRes.partials,
      },
      "share/memo-share.html": {
        version: shareRes.hash,
        bytes: Buffer.byteLength(shareRes.output, "utf8"),
        gzipBytes: gzipStats[shareRes.relStatic]?.gzBytes ?? null,
        placeholders: REQUIRED_SHARE_PLACEHOLDERS,
      },
      "manifest.webmanifest": {
        version: pwaRes.manifest.hash,
        url: "/static/manifest.webmanifest",
        bytes: Buffer.byteLength(pwaRes.manifest.output, "utf8"),
        gzipBytes: gzipStats[pwaRes.manifest.relStatic]?.gzBytes ?? null,
      },
      "sw.js": {
        version: pwaRes.sw.hash,
        url: "/static/sw.js",
        bytes: Buffer.byteLength(pwaRes.sw.output, "utf8"),
        gzipBytes: gzipStats[pwaRes.sw.relStatic]?.gzBytes ?? null,
      },
    },
    chunks: chunksPayload,
  };
}

function writeDistMirror(emittedFiles, manifestJson, gzBuffers) {
  fs.mkdirSync(FRONTEND_DIST_DIR, { recursive: true });
  for (const [relPath, content] of Object.entries(emittedFiles)) {
    const dest = path.join(FRONTEND_DIST_DIR, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
  fs.writeFileSync(path.join(FRONTEND_DIST_DIR, "build-manifest.json"), manifestJson, "utf8");

  const passthroughFiles = [
    "icon.svg",
    "manifest.json",
    "login-bg.webp",
    "hls.min.js",
    "guac.min.js",
    "pc-desktop.html",
  "play.html",
    "play.html",
    "tv.html",
    "tv.css",
    "tv.js",
  ];
  for (const name of passthroughFiles) {
    const src = path.join(STATIC_DIR, name);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(FRONTEND_DIST_DIR, name));
    }
  }
  for (const [relName, gzBuf] of Object.entries(gzBuffers)) {
    const dest = path.join(FRONTEND_DIST_DIR, `${relName}.gz`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, gzBuf);
  }
}

function computeGzipEntries(emittedFiles) {
  const entries = [];
  const statsMap = {};
  const gzBuffers = {};

  const orderedNames = [...Object.keys(emittedFiles), ...EXTRA_PASSTHROUGH_GZIP];
  const seen = new Set();

  for (const name of orderedNames) {
    if (seen.has(name)) continue;
    seen.add(name);
    const rawPath = path.join(STATIC_DIR, name);
    let rawBuf;
    if (Object.prototype.hasOwnProperty.call(emittedFiles, name)) {
      rawBuf = Buffer.from(emittedFiles[name], "utf8");
    } else {
      if (!fs.existsSync(rawPath)) continue;
      rawBuf = fs.readFileSync(rawPath);
    }
    const gzBuf = gzipLevel9(rawBuf);
    const info = {
      name,
      rawPath,
      gzPath: `${rawPath}.gz`,
      rawBuf,
      gzBuf,
      rawBytes: rawBuf.length,
      gzBytes: gzBuf.length,
    };
    entries.push(info);
    statsMap[name] = info;
    gzBuffers[name] = gzBuf;
  }
  return { entries, statsMap, gzBuffers };
}

function main() {
  const t0 = Date.now();
  const cssRes = assembleCss();
  const jsBundle = assembleJsAndChunks();
  const htmlRes = assembleHtml(cssRes.hash, jsBundle.main.hash);
  const shareRes = assembleShareTemplate();
  const pwaRes = assemblePwaAssets(sha256Short(`${cssRes.hash}:${jsBundle.main.hash}:${htmlRes.hash}`));

  const emittedFiles = {
    "style.css": cssRes.output,
    "app.js": jsBundle.main.output,
    "index.html": htmlRes.output,
    [shareRes.relStatic]: shareRes.output,
    [pwaRes.manifest.relStatic]: pwaRes.manifest.output,
    [pwaRes.sw.relStatic]: pwaRes.sw.output,
  };
  for (const ch of jsBundle.chunks) {
    emittedFiles[ch.relStatic] = ch.output;
  }

  const { entries: gzEntries, statsMap: gzStats, gzBuffers } = computeGzipEntries(emittedFiles);
  const manifestObj = buildManifestPayload(cssRes, jsBundle, htmlRes, shareRes, pwaRes, gzStats);
  const manifestJson = JSON.stringify(manifestObj, null, 2) + "\n";

  if (CHECK_ONLY) {
    const targets = Object.entries(emittedFiles).map(([rel, content]) => [
      path.join(STATIC_DIR, rel),
      content,
      `static/${rel}`,
    ]);
    targets.push([
      path.join(STATIC_DIST_DIR, "manifest.json"),
      manifestJson,
      "static/dist/manifest.json",
    ]);

    const drifted = [];
    for (const [targetPath, expected, label] of targets) {
      if (!fs.existsSync(targetPath) || fs.readFileSync(targetPath, "utf8") !== expected) {
        drifted.push(label);
      }
    }

    // Ensure no stale chunk files exist under static/chunks/
    const expectedChunkFiles = new Set(jsBundle.chunks.map((c) => path.basename(c.relStatic)));
    if (fs.existsSync(STATIC_CHUNKS_DIR)) {
      for (const f of fs.readdirSync(STATIC_CHUNKS_DIR)) {
        if (f.endsWith(".js") && !expectedChunkFiles.has(f)) {
          drifted.push(`static/chunks/${f} (stale chunk)`);
        }
      }
    }

    // Verify pre-compressed .gz siblings exist, are non-empty, fresh, and match raw content
    const staleGz = [];
    for (const entry of gzEntries) {
      const gzLabel = `static/${entry.name}.gz`;
      if (!fs.existsSync(entry.gzPath)) {
        staleGz.push(`${gzLabel} (missing)`);
        continue;
      }
      const rawStat = fs.statSync(entry.rawPath);
      const gzStat = fs.statSync(entry.gzPath);
      if (gzStat.size === 0) {
        staleGz.push(`${gzLabel} (empty)`);
        continue;
      }
      if (gzStat.mtimeMs + 10 < rawStat.mtimeMs) {
        staleGz.push(`${gzLabel} (older than source)`);
        continue;
      }
      try {
        const inflated = zlib.gunzipSync(fs.readFileSync(entry.gzPath));
        if (!inflated.equals(entry.rawBuf)) {
          staleGz.push(`${gzLabel} (content mismatch)`);
        }
      } catch {
        staleGz.push(`${gzLabel} (corrupt gzip)`);
      }
    }

    if (drifted.length > 0 || staleGz.length > 0) {
      const reasons = [...drifted, ...staleGz].join(", ");
      throw new Error(
        `Built static assets are out of sync with frontend/src (${reasons}). Run: node novanas/frontend/build.mjs`
      );
    }

    const totalRaw = gzEntries.reduce((s, e) => s + e.rawBytes, 0);
    const totalGz = gzEntries.reduce((s, e) => s + e.gzBytes, 0);
    const totalSaved = totalRaw > 0 ? (((totalRaw - totalGz) / totalRaw) * 100).toFixed(1) : "0.0";
    log(
      `[novanas-frontend] CHECK OK in ${Date.now() - t0}ms | ` +
        `CSS: ${cssRes.modules.length} modules (v=${cssRes.hash}) | ` +
        `JS: ${jsBundle.main.modules.length} core + ${jsBundle.chunks.length} chunks (v=${jsBundle.main.hash}) | ` +
        `HTML: ${htmlRes.partials.length} partials | ` +
        `Share+PWA: OK | ` +
        `Gzip: ${gzEntries.length} files (${fmtSizeKb(totalRaw)} -> ${fmtSizeKb(totalGz)}, -${totalSaved}%)`
    );
    return;
  }

  // Write bundles into novanas/static/
  fs.mkdirSync(STATIC_DIST_DIR, { recursive: true });
  fs.mkdirSync(STATIC_CHUNKS_DIR, { recursive: true });
  fs.mkdirSync(STATIC_SHARE_DIR, { recursive: true });

  // Clean up any stale chunks in static/chunks/
  const expectedChunkSet = new Set();
  for (const ch of jsBundle.chunks) {
    const base = path.basename(ch.relStatic);
    expectedChunkSet.add(base);
    expectedChunkSet.add(`${base}.gz`);
  }
  for (const f of fs.readdirSync(STATIC_CHUNKS_DIR)) {
    if (!expectedChunkSet.has(f)) {
      fs.unlinkSync(path.join(STATIC_CHUNKS_DIR, f));
    }
  }

  for (const [rel, content] of Object.entries(emittedFiles)) {
    const dest = path.join(STATIC_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
  fs.writeFileSync(path.join(STATIC_DIST_DIR, "manifest.json"), manifestJson, "utf8");

  // Run final node --check on emitted static JS files
  checkJsSyntaxFile(path.join(STATIC_DIR, "app.js"), "static/app.js");
  checkJsSyntaxFile(path.join(STATIC_DIR, "sw.js"), "static/sw.js");
  for (const ch of jsBundle.chunks) {
    checkJsSyntaxFile(path.join(STATIC_DIR, ch.relStatic), `static/${ch.relStatic}`);
  }

  // Write level-9 pre-compressed .gz siblings after raw files so mtime(gz) >= mtime(raw)
  for (const entry of gzEntries) {
    fs.writeFileSync(entry.gzPath, entry.gzBuf);
  }

  if (EMIT_DIST) {
    writeDistMirror(emittedFiles, manifestJson, gzBuffers);
  }

  const totalRaw = gzEntries.reduce((s, e) => s + e.rawBytes, 0);
  const totalGz = gzEntries.reduce((s, e) => s + e.gzBytes, 0);
  const totalSaved = totalRaw > 0 ? (((totalRaw - totalGz) / totalRaw) * 100).toFixed(1) : "0.0";
  const gzLines = gzEntries.map((e) => fmtCompressionLine(e.name, e.rawBytes, e.gzBytes)).join("\n");

  log(
    `[novanas-frontend] BUILD OK in ${Date.now() - t0}ms\n` +
      `  CSS: ${cssRes.modules.length} modules (v=${cssRes.hash}) | JS: ${jsBundle.main.modules.length} core + ${jsBundle.chunks.length} lazy chunks (v=${jsBundle.main.hash}) | HTML: ${htmlRes.partials.length} partials\n` +
      `${gzLines}\n` +
      `  TOTAL (${gzEntries.length} .gz)          ${String(totalRaw).padStart(7)} B (${fmtSizeKb(totalRaw).padStart(8)}) -> .gz ${String(totalGz).padStart(7)} B (${fmtSizeKb(totalGz).padStart(8)}) | -${totalSaved}%\n` +
      `  manifest   -> static/dist/manifest.json` +
      (EMIT_DIST ? `\n  dist       -> frontend/dist/` : "")
  );
}

try {
  main();
} catch (err) {
  console.error(`[novanas-frontend] ERROR: ${err.message}`);
  process.exit(1);
}
