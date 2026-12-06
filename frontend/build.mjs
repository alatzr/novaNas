#!/usr/bin/env node
/**
 * NovaNAS Frontend Zero-Dependency Builder & Validator (Node v22+)
 *
 * Usage:
 *   node novanas/frontend/build.mjs          # Validate sources & build novanas/static/{style.css,app.js,index.html} + static/dist/manifest.json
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

const REPO_ROOT = path.resolve(FRONTEND_DIR, "..");
const STATIC_DIR = path.join(REPO_ROOT, "static");
const STATIC_DIST_DIR = path.join(STATIC_DIR, "dist");
const FRONTEND_DIST_DIR = path.join(FRONTEND_DIR, "dist");

const args = new Set(process.argv.slice(2));
const CHECK_ONLY = args.has("--check");
const EMIT_DIST = args.has("--dist");
const QUIET = args.has("--quiet");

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
 * Run `node --check` on a JS file to guarantee every modular file and the final bundle parse cleanly.
 */
function checkJsSyntaxFile(filePath, label) {
  try {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString("utf8").trim() : err.message;
    throw new Error(`JS syntax check failed for ${label}:\n${stderr}`);
  }
}

/**
 * Load and validate a manifest.json listing ordered relative files.
 */
function loadOrderedManifest(manifestPath, baseDir, ext) {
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
  for (const rel of parsed.files) {
    if (typeof rel !== "string" || !rel.endsWith(ext)) {
      throw new Error(`Invalid entry "${rel}" in ${path.relative(REPO_ROOT, manifestPath)}`);
    }
    if (seen.has(rel)) {
      throw new Error(`Duplicate entry "${rel}" in ${path.relative(REPO_ROOT, manifestPath)}`);
    }
    seen.add(rel);
    const full = path.join(baseDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Manifest entry not found: ${path.relative(REPO_ROOT, full)}`);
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
 * Assemble modular CSS from frontend/src/styles/manifest.json.
 */
function assembleCss() {
  const manifestPath = path.join(STYLES_DIR, "manifest.json");
  const manifest = loadOrderedManifest(manifestPath, STYLES_DIR, ".css");
  const chunks = [
    "/* NovaNAS Bundled Stylesheet — Generated by novanas/frontend/build.mjs (DO NOT EDIT DIRECTLY; edit novanas/frontend/src/styles/*) */",
  ];
  const modulesMeta = [];

  for (const rel of manifest.files) {
    const full = path.join(STYLES_DIR, rel);
    const content = readUtf8(full).replace(/\r\n/g, "\n");
    validateCssBraces(content, `styles/${rel}`);
    const trimmed = content.replace(/\n+$/, "");
    chunks.push(`/* ====== [style: ${rel}] ====== */\n${trimmed}`);
    modulesMeta.push({
      file: rel,
      lines: content.split("\n").length,
      bytes: Buffer.byteLength(content, "utf8"),
    });
  }

  const output = chunks.join("\n\n") + "\n";
  return {
    output,
    hash: sha256Short(output),
    modules: modulesMeta,
  };
}

/**
 * Assemble modular JS from frontend/src/js/manifest.json inside the shared IIFE scope.
 */
function assembleJs() {
  const manifestPath = path.join(JS_DIR, "manifest.json");
  const manifest = loadOrderedManifest(manifestPath, JS_DIR, ".js");
  const chunks = [];
  const modulesMeta = [];

  for (const rel of manifest.files) {
    const full = path.join(JS_DIR, rel);
    checkJsSyntaxFile(full, `js/${rel}`);
    const content = readUtf8(full).replace(/\r\n/g, "\n");
    const trimmed = content.replace(/\n+$/, "");
    chunks.push(`  /* ====== [module: ${rel}] ====== */\n${trimmed}`);
    modulesMeta.push({
      file: rel,
      lines: content.split("\n").length,
      bytes: Buffer.byteLength(content, "utf8"),
    });
  }

  const header = "// NovaNAS Bundled Application — Generated by novanas/frontend/build.mjs (DO NOT EDIT DIRECTLY; edit novanas/frontend/src/js/*)\n";
  const output = `${header}(() => {\n${chunks.join("\n\n")}\n})();\n`;
  return {
    output,
    hash: sha256Short(output),
    modules: modulesMeta,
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

const GZIP_ASSETS = [
  "style.css",
  "app.js",
  "index.html",
  "tv.js",
  "pc-desktop.html",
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
    `  ${name.padEnd(16)} ${String(rawBytes).padStart(7)} B (${fmtSizeKb(rawBytes).padStart(8)})` +
    ` -> .gz ${String(gzBytes).padStart(7)} B (${fmtSizeKb(gzBytes).padStart(8)}) | -${savedPct}%`
  );
}

function buildManifestPayload(cssRes, jsRes, htmlRes, gzipStats = {}) {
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
        version: jsRes.hash,
        url: `/app.js?v=${jsRes.hash}`,
        bytes: Buffer.byteLength(jsRes.output, "utf8"),
        gzipBytes: gzipStats["app.js"]?.gzBytes ?? null,
        lines: jsRes.output.split("\n").length - 1,
        moduleCount: jsRes.modules.length,
        modules: jsRes.modules.map((m) => m.file),
      },
      "index.html": {
        version: htmlRes.hash,
        bytes: Buffer.byteLength(htmlRes.output, "utf8"),
        gzipBytes: gzipStats["index.html"]?.gzBytes ?? null,
        lines: htmlRes.output.split("\n").length - 1,
        partialCount: htmlRes.partials.length,
        partials: htmlRes.partials,
      },
    },
  };
}

function writeDistMirror(cssRes, jsRes, htmlRes, manifestJson, gzBuffers) {
  fs.mkdirSync(FRONTEND_DIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(FRONTEND_DIST_DIR, "style.css"), cssRes.output, "utf8");
  fs.writeFileSync(path.join(FRONTEND_DIST_DIR, "app.js"), jsRes.output, "utf8");
  fs.writeFileSync(path.join(FRONTEND_DIST_DIR, "index.html"), htmlRes.output, "utf8");
  fs.writeFileSync(path.join(FRONTEND_DIST_DIR, "build-manifest.json"), manifestJson, "utf8");

  // Copy standalone sibling static assets so frontend/dist/ is directly hostable by Nginx/CDN
  const passthroughFiles = [
    "icon.svg",
    "manifest.json",
    "login-bg.webp",
    "hls.min.js",
    "guac.min.js",
    "pc-desktop.html",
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
  for (const [name, gzBuf] of Object.entries(gzBuffers)) {
    fs.writeFileSync(path.join(FRONTEND_DIST_DIR, `${name}.gz`), gzBuf);
  }
}

function computeGzipEntries(cssRes, jsRes, htmlRes) {
  const inMemory = {
    "style.css": Buffer.from(cssRes.output, "utf8"),
    "app.js": Buffer.from(jsRes.output, "utf8"),
    "index.html": Buffer.from(htmlRes.output, "utf8"),
  };
  const entries = [];
  const statsMap = {};
  const gzBuffers = {};

  for (const name of GZIP_ASSETS) {
    const rawPath = path.join(STATIC_DIR, name);
    let rawBuf = inMemory[name];
    if (!rawBuf) {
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
  const jsRes = assembleJs();
  const htmlRes = assembleHtml(cssRes.hash, jsRes.hash);
  const { entries: gzEntries, statsMap: gzStats, gzBuffers } = computeGzipEntries(cssRes, jsRes, htmlRes);
  const manifestObj = buildManifestPayload(cssRes, jsRes, htmlRes, gzStats);
  const manifestJson = JSON.stringify(manifestObj, null, 2) + "\n";

  // Verify bundled JS syntax using Node's native parser via a temp file when in --check mode
  if (CHECK_ONLY) {
    const tmpJs = path.join(FRONTEND_DIR, ".check-bundle.tmp.js");
    try {
      fs.writeFileSync(tmpJs, jsRes.output, "utf8");
      checkJsSyntaxFile(tmpJs, "assembled static/app.js");
    } finally {
      if (fs.existsSync(tmpJs)) fs.unlinkSync(tmpJs);
    }

    // Drift check against novanas/static/
    const targets = [
      [path.join(STATIC_DIR, "style.css"), cssRes.output, "static/style.css"],
      [path.join(STATIC_DIR, "app.js"), jsRes.output, "static/app.js"],
      [path.join(STATIC_DIR, "index.html"), htmlRes.output, "static/index.html"],
      [path.join(STATIC_DIST_DIR, "manifest.json"), manifestJson, "static/dist/manifest.json"],
    ];
    const drifted = [];
    for (const [targetPath, expected, label] of targets) {
      if (!fs.existsSync(targetPath) || fs.readFileSync(targetPath, "utf8") !== expected) {
        drifted.push(label);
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
        `JS: ${jsRes.modules.length} modules (v=${jsRes.hash}) | ` +
        `HTML: ${htmlRes.partials.length} partials | ` +
        `Gzip: ${gzEntries.length} files (${fmtSizeKb(totalRaw)} -> ${fmtSizeKb(totalGz)}, -${totalSaved}%)`
    );
    return;
  }

  // Write bundles into novanas/static/
  fs.mkdirSync(STATIC_DIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(STATIC_DIR, "style.css"), cssRes.output, "utf8");
  fs.writeFileSync(path.join(STATIC_DIR, "app.js"), jsRes.output, "utf8");
  fs.writeFileSync(path.join(STATIC_DIR, "index.html"), htmlRes.output, "utf8");
  fs.writeFileSync(path.join(STATIC_DIST_DIR, "manifest.json"), manifestJson, "utf8");

  // Run final node --check on emitted static/app.js
  checkJsSyntaxFile(path.join(STATIC_DIR, "app.js"), "static/app.js");

  // Write level-9 pre-compressed .gz siblings after raw files so mtime(gz) >= mtime(raw)
  for (const entry of gzEntries) {
    fs.writeFileSync(entry.gzPath, entry.gzBuf);
  }

  if (EMIT_DIST) {
    writeDistMirror(cssRes, jsRes, htmlRes, manifestJson, gzBuffers);
  }

  const totalRaw = gzEntries.reduce((s, e) => s + e.rawBytes, 0);
  const totalGz = gzEntries.reduce((s, e) => s + e.gzBytes, 0);
  const totalSaved = totalRaw > 0 ? (((totalRaw - totalGz) / totalRaw) * 100).toFixed(1) : "0.0";
  const gzLines = gzEntries.map((e) => fmtCompressionLine(e.name, e.rawBytes, e.gzBytes)).join("\n");

  log(
    `[novanas-frontend] BUILD OK in ${Date.now() - t0}ms\n` +
      `  CSS: ${cssRes.modules.length} modules (v=${cssRes.hash}) | JS: ${jsRes.modules.length} modules (v=${jsRes.hash}) | HTML: ${htmlRes.partials.length} partials\n` +
      `${gzLines}\n` +
      `  TOTAL (${gzEntries.length} .gz)  ${String(totalRaw).padStart(7)} B (${fmtSizeKb(totalRaw).padStart(8)}) -> .gz ${String(totalGz).padStart(7)} B (${fmtSizeKb(totalGz).padStart(8)}) | -${totalSaved}%\n` +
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
