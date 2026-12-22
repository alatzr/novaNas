#!/usr/bin/env node
/**
 * High-speed Venera ComicSource JS Runtime for NovaNAS.
 * Supports both one-shot CLI mode and persistent --daemon JSON-RPC mode.
 * Fixes proxy URL normalization, CSS.escape, Network.fetchBytes, cookie jar, and onThumbnailLoad headers.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const HOME = process.env.HOME || "/data/data/com.termux/files/home";
const SOURCES_DIR = process.env.VENERA_SOURCES_DIR || path.join(HOME, "novanas", "venera_sources");
const RT_DIR = process.env.VENERA_RT_DIR || path.join(HOME, "novanas", "venera_rt");
const DATA_DIR = path.join(HOME, "novanas", "venera_data");

function normalizeProxyUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) return s;
  return `http://${s}`;
}

const PROXY_URL = normalizeProxyUrl(process.env.VENERA_PROXY || "");

const reqFromRt = createRequire(path.join(RT_DIR, "package.json"));
const cheerio = reqFromRt("cheerio");
const { fetch: undiciFetch, ProxyAgent, Agent } = reqFromRt("undici");

const directDispatcher = new Agent({ connect: { rejectUnauthorized: false } });
let dispatcher = directDispatcher;
if (PROXY_URL) {
  try {
    dispatcher = new ProxyAgent({ uri: PROXY_URL, connect: { rejectUnauthorized: false } });
  } catch (err) {
    process.stderr.write(`[venera_runner] Invalid proxy URL ignored (${PROXY_URL}): ${err?.message || err}\n`);
    dispatcher = directDispatcher;
  }
}

// Redirect console.log inside plugins to stderr so stdout stays clean JSON
const realStdoutWrite = process.stdout.write.bind(process.stdout);
console.log = (...args) => process.stderr.write(args.join(" ") + "\n");
console.info = console.log;
console.warn = console.log;

// ---- Polyfills ----
if (!globalThis.CSS || typeof globalThis.CSS.escape !== "function") {
  globalThis.CSS = {
    escape: (s) => String(s ?? "").replace(/[^a-zA-Z0-9_-]/g, "\\$&"),
  };
}

// ---- Venera Data Classes ----
class Comic {
  constructor(obj = {}) {
    Object.assign(this, obj);
  }
}

class ComicDetails {
  constructor(obj = {}) {
    Object.assign(this, obj);
  }
}

class Comment {
  constructor(obj = {}) {
    Object.assign(this, obj);
  }
}

class Cookie {
  constructor(obj = {}) {
    Object.assign(this, obj);
  }
}

class ImageLoadingConfig {
  constructor(obj = {}) {
    Object.assign(this, obj);
  }
}

class ComicSource {
  name = "";
  key = "";
  version = "1.0.0";
  minAppVersion = "1.0.0";
  url = "";
  settings = {};
  isLogged = false;

  _storePath() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    return path.join(DATA_DIR, `${this.key || "default"}.json`);
  }

  _readStore() {
    const p = this._storePath();
    if (!fs.existsSync(p)) return {};
    try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return {}; }
  }

  _writeStore(obj) {
    try { fs.writeFileSync(this._storePath(), JSON.stringify(obj, null, 2)); } catch {}
  }

  loadSetting(key) {
    const store = this._readStore();
    if (store.settings && key in store.settings) return store.settings[key];
    const def = this.settings?.[key];
    if (def && "default" in def) return def.default;
    if (def?.options?.length) return def.options[0].value ?? def.options[0];
    return undefined;
  }

  saveSetting(key, value) {
    const store = this._readStore();
    store.settings = store.settings || {};
    store.settings[key] = value;
    this._writeStore(store);
  }

  loadData(key) {
    const store = this._readStore();
    return store.data ? store.data[key] : undefined;
  }

  saveData(key, value) {
    const store = this._readStore();
    store.data = store.data || {};
    store.data[key] = value;
    this._writeStore(store);
  }

  deleteData(key) {
    const store = this._readStore();
    if (store.data) {
      delete store.data[key];
      this._writeStore(store);
    }
  }

  translate(key) {
    return key;
  }

  init() {}
}

// ---- HtmlDocument / HtmlElement (cheerio-backed) ----
class HtmlElement {
  constructor($, el) {
    this.$ = $;
    this.el = el;
    this.$el = $(el);
  }

  get text() {
    return this.$el.text() || "";
  }

  get innerHTML() {
    return this.$el.html() || "";
  }

  get attributes() {
    return this.el?.attribs ? { ...this.el.attribs } : {};
  }

  get localName() {
    return (this.el?.tagName || this.el?.name || "").toLowerCase();
  }

  get classNames() {
    const cls = this.el?.attribs?.class || "";
    return cls.split(/\s+/).filter(Boolean);
  }

  get children() {
    return this.$el.children().toArray().map((c) => new HtmlElement(this.$, c));
  }

  get parent() {
    const p = this.$el.parent()[0];
    return p ? new HtmlElement(this.$, p) : null;
  }

  get nextElementSibling() {
    const n = this.$el.next()[0];
    return n ? new HtmlElement(this.$, n) : null;
  }

  get previousElementSibling() {
    const p = this.$el.prev()[0];
    return p ? new HtmlElement(this.$, p) : null;
  }

  querySelector(selector) {
    try {
      const found = this.$el.find(selector).first()[0];
      return found ? new HtmlElement(this.$, found) : null;
    } catch { return null; }
  }

  querySelectorAll(selector) {
    try {
      return this.$el.find(selector).toArray().map((n) => new HtmlElement(this.$, n));
    } catch { return []; }
  }
}

class HtmlDocument {
  constructor(html) {
    this.$ = cheerio.load(String(html || ""));
  }

  querySelector(selector) {
    try {
      const found = this.$(selector).first()[0];
      return found ? new HtmlElement(this.$, found) : null;
    } catch { return null; }
  }

  querySelectorAll(selector) {
    try {
      return this.$(selector).toArray().map((n) => new HtmlElement(this.$, n));
    } catch { return []; }
  }

  getElementById(id) {
    const sid = String(id ?? "");
    const safe = sid.replace(/["\\]/g, "\\$&");
    try {
      const found = this.$(`[id="${safe}"]`)[0];
      return found ? new HtmlElement(this.$, found) : null;
    } catch {
      return null;
    }
  }

  dispose() {
    this.$ = null;
  }
}

// ---- Convert ----
function toBuf(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array || ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return Buffer.from(String(input ?? ""), "utf8");
}

const Convert = {
  encodeUtf8: (str) => new Uint8Array(Buffer.from(String(str ?? ""), "utf8")),
  decodeUtf8: (bytes) => toBuf(bytes).toString("utf8"),
  encodeBase64: (bytes) => toBuf(bytes).toString("base64"),
  decodeBase64: (str) => new Uint8Array(Buffer.from(String(str ?? ""), "base64")),
  md5: (bytes) => new Uint8Array(crypto.createHash("md5").update(toBuf(bytes)).digest()),
  sha1: (bytes) => new Uint8Array(crypto.createHash("sha1").update(toBuf(bytes)).digest()),
  sha256: (bytes) => new Uint8Array(crypto.createHash("sha256").update(toBuf(bytes)).digest()),
  sha512: (bytes) => new Uint8Array(crypto.createHash("sha512").update(toBuf(bytes)).digest()),
  hexEncode: (bytes) => toBuf(bytes).toString("hex"),
  hmac: (key, value, hash = "sha256") => new Uint8Array(crypto.createHmac(hash, toBuf(key)).update(toBuf(value)).digest()),
  hmacString: (key, value, hash = "sha256") => crypto.createHmac(hash, toBuf(key)).update(toBuf(value)).digest("hex"),
  decodeGbk: (bytes) => {
    try { return new TextDecoder("gbk").decode(toBuf(bytes)); } catch { return toBuf(bytes).toString("utf8"); }
  },
  decryptAesEcb: (value, key) => {
    const k = toBuf(key);
    const alg = k.length === 16 ? "aes-128-ecb" : k.length === 24 ? "aes-192-ecb" : "aes-256-ecb";
    const d = crypto.createDecipheriv(alg, k, null);
    return new Uint8Array(Buffer.concat([d.update(toBuf(value)), d.final()]));
  },
  decryptAesCbc: (value, key, iv) => {
    const k = toBuf(key);
    const alg = k.length === 16 ? "aes-128-cbc" : k.length === 24 ? "aes-192-cbc" : "aes-256-cbc";
    const d = crypto.createDecipheriv(alg, k, toBuf(iv));
    return new Uint8Array(Buffer.concat([d.update(toBuf(value)), d.final()]));
  },
  decryptAesCfb: (value, key, iv) => {
    const k = toBuf(key);
    const alg = k.length === 16 ? "aes-128-cfb" : k.length === 24 ? "aes-192-cfb" : "aes-256-cfb";
    const d = crypto.createDecipheriv(alg, k, toBuf(iv));
    return new Uint8Array(Buffer.concat([d.update(toBuf(value)), d.final()]));
  },
};

// ---- Network (with cookie jar + fetchBytes) ----
const cookieJar = new Map();

function _getCookieHeader(url) {
  try {
    const host = new URL(url).hostname;
    const list = cookieJar.get(host);
    if (!list || !list.length) return "";
    return list.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch {
    return "";
  }
}

function _storeResponseCookies(url, res) {
  try {
    const host = new URL(url).hostname;
    let rawList = [];
    if (typeof res.headers.getSetCookie === "function") {
      rawList = res.headers.getSetCookie() || [];
    } else {
      const sc = res.headers.get("set-cookie");
      if (sc) rawList = [sc];
    }
    if (!rawList.length) return;
    const cur = new Map((cookieJar.get(host) || []).map((c) => [c.name, c]));
    for (const sc of rawList) {
      const first = String(sc).split(";", 1)[0].trim();
      const eq = first.indexOf("=");
      if (eq > 0) {
        const name = first.slice(0, eq).trim();
        const value = first.slice(eq + 1).trim();
        cur.set(name, new Cookie({ name, value, domain: host }));
      }
    }
    cookieJar.set(host, Array.from(cur.values()));
  } catch {}
}

function _prepareRequest(method, url, headers = {}, data = undefined) {
  const hdrs = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    ...(headers || {}),
  };
  if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "cookie")) {
    const ck = _getCookieHeader(url);
    if (ck) hdrs["Cookie"] = ck;
  }
  let body = undefined;
  if (data !== undefined && data !== null && method !== "GET" && method !== "HEAD") {
    if (typeof data === "string" || Buffer.isBuffer(data) || data instanceof Uint8Array) {
      body = data;
    } else {
      body = JSON.stringify(data);
      if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
        hdrs["Content-Type"] = "application/json";
      }
    }
  }
  return { hdrs, body };
}

async function sendRequest(method, url, headers = {}, data = undefined) {
  const { hdrs, body } = _prepareRequest(method, url, headers, data);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 16000);
  try {
    const res = await undiciFetch(url, {
      method,
      headers: hdrs,
      body,
      dispatcher,
      redirect: "follow",
      signal: ctrl.signal,
    });
    _storeResponseCookies(res.url || url, res);
    const text = await res.text();
    const outHeaders = {};
    res.headers.forEach((v, k) => { outHeaders[k] = v; });
    return { status: res.status, headers: outHeaders, body: text };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBytes(method, url, headers = {}, data = undefined) {
  const { hdrs, body } = _prepareRequest(method, url, headers, data);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 16000);
  try {
    const res = await undiciFetch(url, {
      method,
      headers: hdrs,
      body,
      dispatcher,
      redirect: "follow",
      signal: ctrl.signal,
    });
    _storeResponseCookies(res.url || url, res);
    const ab = await res.arrayBuffer();
    const outHeaders = {};
    res.headers.forEach((v, k) => { outHeaders[k] = v; });
    return { status: res.status, headers: outHeaders, body: new Uint8Array(ab) };
  } finally {
    clearTimeout(timer);
  }
}

const Network = {
  get: (url, headers) => sendRequest("GET", url, headers),
  post: (url, headers, data) => sendRequest("POST", url, headers, data),
  put: (url, headers, data) => sendRequest("PUT", url, headers, data),
  delete: (url, headers) => sendRequest("DELETE", url, headers),
  sendRequest,
  fetchBytes,
  getCookies: async (url) => cookieJar.get(new URL(url).hostname) || [],
  setCookies: async (url, list) => cookieJar.set(new URL(url).hostname, list || []),
  deleteCookies: async (url) => cookieJar.delete(new URL(url).hostname),
};

// Shared runtime globals mounted into per-plugin sandbox contexts
const sharedGlobals = {
  ComicSource,
  Comic,
  ComicDetails,
  Comment,
  Cookie,
  ImageLoadingConfig,
  HtmlDocument,
  HtmlElement,
  Convert,
  Network,
  CSS: globalThis.CSS,
  APP: { version: "1.6.0", locale: "zh_CN" },
  UI: {
    showMessage: () => {},
    showDialog: async () => {},
    launchUrl: () => {},
    showLoading: () => 0,
    cancelLoading: () => {},
  },
  createUuid: () => crypto.randomUUID(),
  randomInt: (min, max) => Math.floor(Math.random() * (max - min + 1)) + min,
  randomDouble: (min, max) => Math.random() * (max - min) + min,
  URL,
  URLSearchParams,
  TextEncoder,
  TextDecoder,
  Buffer,
  Uint8Array,
  ArrayBuffer,
  DataView,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  console,
  atob: globalThis.atob,
  btoa: globalThis.btoa,
  fetch: undiciFetch,
};

let indexCache = { mtimeMs: 0, list: [] };
const pluginCache = new Map();

function readIndexList() {
  const indexPath = path.join(SOURCES_DIR, "index.json");
  const st = fs.statSync(indexPath);
  if (indexCache.mtimeMs !== st.mtimeMs) {
    indexCache = {
      mtimeMs: st.mtimeMs,
      list: JSON.parse(fs.readFileSync(indexPath, "utf8")),
    };
  }
  return indexCache.list;
}

function loadPluginByKey(key) {
  const list = readIndexList();
  const meta = list.find((x) => x.key === key);
  if (!meta) throw new Error(`Unknown Venera source key: ${key}`);
  const filePath = path.join(SOURCES_DIR, meta.fileName);
  const st = fs.statSync(filePath);
  const cached = pluginCache.get(key);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.filePath === filePath) {
    return { inst: cached.inst, meta };
  }
  const code = fs.readFileSync(filePath, "utf8");
  const m = code.match(/class\s+([A-Za-z0-9_$]+)\s+extends\s+ComicSource/);
  if (!m) throw new Error(`Cannot find ComicSource subclass in ${meta.fileName}`);
  const clsName = m[1];
  const sandbox = { ...sharedGlobals };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  const wrapped = `${code}\n;globalThis.__VENERA_EXPORT__ = new ${clsName}();`;
  vm.runInContext(wrapped, ctx, { filename: filePath, timeout: 5000 });
  const inst = sandbox.__VENERA_EXPORT__;
  if (typeof inst.init === "function") inst.init();
  pluginCache.set(key, { inst, mtimeMs: st.mtimeMs, filePath });
  return { inst, meta };
}

function resolveCover(inst, rawCover) {
  const cover = String(rawCover || "");
  if (!cover) return { cover: "", coverHeaders: {} };
  if (inst && inst.comic && typeof inst.comic.onThumbnailLoad === "function") {
    try {
      const cfg = inst.comic.onThumbnailLoad(cover);
      if (cfg && typeof cfg === "object") {
        return {
          cover: String(cfg.url || cover),
          coverHeaders: cfg.headers && typeof cfg.headers === "object" ? cfg.headers : {},
        };
      }
    } catch {}
  }
  return { cover, coverHeaders: {} };
}

function normalizeComic(c, key, inst) {
  const { cover, coverHeaders } = resolveCover(inst, c.cover);
  return {
    id: String(c.id ?? ""),
    source: `venera:${key}`,
    title: String(c.title ?? "未命名"),
    desc: String(c.description || c.subTitle || "").slice(0, 200),
    cover,
    coverHeaders,
    tags: Array.isArray(c.tags) ? c.tags.slice(0, 4).map(String) : [],
    status: String(c.subTitle || ""),
  };
}

function _isMapLike(obj) {
  return !!obj && (obj instanceof Map || (typeof obj.entries === "function" && typeof obj.get === "function" && typeof obj.set === "function"));
}

function _isArrayLikeReal(obj) {
  return Array.isArray(obj) || (obj && typeof obj.length === "number" && typeof obj !== "string" && typeof obj !== "function");
}

function flattenChapters(chapters) {
  const out = [];
  if (!chapters) return out;
  const entries = _isMapLike(chapters) ? Array.from(chapters.entries()) : Object.entries(chapters);
  for (const [k, v] of entries) {
    if (_isMapLike(v) || (v && typeof v === "object" && !Array.isArray(v))) {
      const subEntries = _isMapLike(v) ? Array.from(v.entries()) : Object.entries(v);
      for (const [sk, sv] of subEntries) {
        out.push({ id: String(sk), title: `${k} · ${sv}` });
      }
    } else {
      out.push({ id: String(k), title: String(v) });
    }
  }
  return out;
}

async function runAction(action, key, arg1 = "", arg2 = "") {
  if (!action || !key) throw new Error("Usage: venera_runner.mjs <explore|search|detail|pages> <key> [args...]");
  const { inst } = loadPluginByKey(key);

  if (action === "explore") {
    const page = parseInt(arg1 || "1", 10) || 1;
    const exp = (inst.explore || [])[0];
    if (!exp) throw new Error("此漫画源暂不支持首页发现，请直接搜索关键词");
    let rawComics = [];
    if (typeof exp.load === "function") {
      const res = await exp.load(page);
      if (Array.isArray(res)) {
        for (const item of res) {
          if (item && Array.isArray(item.comics)) rawComics.push(...item.comics);
          else if (item && item.id !== undefined) rawComics.push(item);
        }
      } else if (res && Array.isArray(res.comics)) {
        rawComics.push(...res.comics);
      } else if (res && typeof res === "object") {
        for (const val of Object.values(res)) {
          if (Array.isArray(val)) rawComics.push(...val);
          else if (val && Array.isArray(val.comics)) rawComics.push(...val.comics);
        }
      }
    }
    const seen = new Set();
    const books = [];
    for (const c of rawComics) {
      const norm = normalizeComic(c, key, inst);
      if (norm.id && !seen.has(norm.id)) {
        seen.add(norm.id);
        books.push(norm);
      }
    }
    return { books: books.slice(0, 48) };
  }

  if (action === "search") {
    const kw = String(arg1 || "");
    const page = parseInt(arg2 || "1", 10) || 1;
    if (!inst.search || typeof inst.search.load !== "function") {
      throw new Error("此漫画源不支持搜索");
    }
    const defaultOpts = (inst.search.optionList || []).map((o) => {
      if (o.default !== undefined) return o.default;
      const first = (o.options || [])[0];
      if (typeof first === "string") return first.split("-")[0];
      return "";
    });
    const res = await inst.search.load(kw, defaultOpts, page);
    const rawComics = Array.isArray(res) ? res : (res?.comics || []);
    return { books: rawComics.map((c) => normalizeComic(c, key, inst)).slice(0, 48) };
  }

  if (action === "detail") {
    const comicId = String(arg1 || "");
    const det = await inst.comic.loadInfo(comicId);
    const tags = [];
    if (_isMapLike(det.tags)) {
      for (const vals of det.tags.values()) {
        if (Array.isArray(vals)) tags.push(...vals);
      }
    } else if (det.tags && typeof det.tags === "object") {
      for (const vals of Object.values(det.tags)) {
        if (Array.isArray(vals)) tags.push(...vals);
      }
    }
    const { cover, coverHeaders } = resolveCover(inst, det.cover);
    return {
      id: comicId,
      title: String(det.title || ""),
      cover,
      coverHeaders,
      desc: String(det.description || det.subTitle || "").slice(0, 300),
      tags: tags.slice(0, 6).map(String),
      chapters: flattenChapters(det.chapters),
    };
  }

  if (action === "pages") {
    const comicId = String(arg1 || "");
    const epId = String(arg2 || "");
    const res = await inst.comic.loadEp(comicId, epId);
    const rawImgs = Array.isArray(res) ? res : (res?.images || []);
    const images = [];
    for (const img of rawImgs) {
      let url = typeof img === "string" ? img : (img?.url || "");
      let headers = {};
      if (typeof inst.comic.onImageLoad === "function") {
        try {
          const cfg = await inst.comic.onImageLoad(url, comicId, epId);
          if (cfg?.url) url = cfg.url;
          if (cfg?.headers) headers = cfg.headers;
        } catch {}
      }
      if (url) images.push({ url, headers });
    }
    return { images };
  }

  throw new Error(`Unknown action: ${action}`);
}

function formatError(err) {
  const msg = String(err?.message || err || "Venera 插件执行失败").replace(/\s+/g, " ").trim();
  return msg.slice(0, 260);
}

async function startDaemon() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }
    const id = req.id;
    try {
      const args = Array.isArray(req.args) ? req.args : [];
      const result = await runAction(req.action, req.key, args[0], args[1]);
      realStdoutWrite(JSON.stringify({ id, ok: true, result }) + "\n");
    } catch (err) {
      realStdoutWrite(JSON.stringify({ id, ok: false, error: formatError(err) }) + "\n");
    }
  });
  rl.on("close", () => process.exit(0));
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--daemon") {
    await startDaemon();
    return;
  }
  const [action, key, arg1, arg2] = args;
  const result = await runAction(action, key, arg1, arg2);
  realStdoutWrite(JSON.stringify(result));
}

main().catch((err) => {
  process.stderr.write(formatError(err) + "\n");
  process.exit(1);
});
