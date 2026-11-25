#!/usr/bin/env node
/**
 * Lightweight Venera ComicSource JS Runtime for NovaNAS.
 * Executes Venera .js plugins (explore / search / detail / pages) and outputs JSON to stdout.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const HOME = process.env.HOME || "/data/data/com.termux/files/home";
const SOURCES_DIR = process.env.VENERA_SOURCES_DIR || path.join(HOME, "novanas", "venera_sources");
const RT_DIR = process.env.VENERA_RT_DIR || path.join(HOME, "novanas", "venera_rt");
const DATA_DIR = path.join(HOME, "novanas", "venera_data");
const PROXY_URL = (process.env.VENERA_PROXY || "").trim();

const reqFromRt = createRequire(path.join(RT_DIR, "package.json"));
const cheerio = reqFromRt("cheerio");
const { fetch: undiciFetch, ProxyAgent, Agent } = reqFromRt("undici");

const dispatcher = PROXY_URL
  ? new ProxyAgent({ uri: PROXY_URL, connect: { rejectUnauthorized: false } })
  : new Agent({ connect: { rejectUnauthorized: false } });

// Redirect console.log inside plugins to stderr so stdout stays clean JSON
const realStdoutWrite = process.stdout.write.bind(process.stdout);
console.log = (...args) => process.stderr.write(args.join(" ") + "\n");
console.info = console.log;
console.warn = console.log;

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
    const found = this.$(`#${CSS.escape ? id : id}`)[0] || this.$(`[id="${id}"]`)[0];
    return found ? new HtmlElement(this.$, found) : null;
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

// ---- Network ----
const cookieJar = new Map();

async function sendRequest(method, url, headers = {}, data = undefined) {
  const hdrs = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    ...(headers || {}),
  };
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
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await undiciFetch(url, {
      method,
      headers: hdrs,
      body,
      dispatcher,
      redirect: "follow",
      signal: ctrl.signal,
    });
    const text = await res.text();
    const outHeaders = {};
    res.headers.forEach((v, k) => { outHeaders[k] = v; });
    return { status: res.status, headers: outHeaders, body: text };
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
  getCookies: async (url) => cookieJar.get(new URL(url).hostname) || [],
  setCookies: async (url, list) => cookieJar.set(new URL(url).hostname, list || []),
  deleteCookies: async (url) => cookieJar.delete(new URL(url).hostname),
};

// Mount globals for Venera plugins
Object.assign(globalThis, {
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
});

function loadPluginByKey(key) {
  const indexPath = path.join(SOURCES_DIR, "index.json");
  const list = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const meta = list.find((x) => x.key === key);
  if (!meta) throw new Error(`Unknown Venera source key: ${key}`);
  const filePath = path.join(SOURCES_DIR, meta.fileName);
  const code = fs.readFileSync(filePath, "utf8");
  const m = code.match(/class\s+([A-Za-z0-9_$]+)\s+extends\s+ComicSource/);
  if (!m) throw new Error(`Cannot find ComicSource subclass in ${meta.fileName}`);
  const clsName = m[1];
  const wrapped = `${code}\n;globalThis.__VENERA_EXPORT__ = new ${clsName}();`;
  vm.runInThisContext(wrapped, { filename: filePath });
  const inst = globalThis.__VENERA_EXPORT__;
  if (typeof inst.init === "function") inst.init();
  return { inst, meta };
}

function normalizeComic(c, key) {
  return {
    id: String(c.id ?? ""),
    source: `venera:${key}`,
    title: String(c.title ?? "未命名"),
    desc: String(c.description || c.subTitle || "").slice(0, 200),
    cover: String(c.cover || ""),
    tags: Array.isArray(c.tags) ? c.tags.slice(0, 4).map(String) : [],
    status: String(c.subTitle || ""),
  };
}

function flattenChapters(chapters) {
  const out = [];
  if (!chapters) return out;
  const entries = chapters instanceof Map ? Array.from(chapters.entries()) : Object.entries(chapters);
  for (const [k, v] of entries) {
    if (v instanceof Map || (v && typeof v === "object" && !Array.isArray(v))) {
      const subEntries = v instanceof Map ? Array.from(v.entries()) : Object.entries(v);
      for (const [sk, sv] of subEntries) {
        out.push({ id: String(sk), title: `${k} · ${sv}` });
      }
    } else {
      out.push({ id: String(k), title: String(v) });
    }
  }
  return out;
}

async function main() {
  const [, , action, key, arg1, arg2] = process.argv;
  if (!action || !key) throw new Error("Usage: venera_runner.mjs <explore|search|detail|pages> <key> [args...]");
  const { inst } = loadPluginByKey(key);

  let result;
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
        // singlePageWithMultiPart returns { "推荐": [Comic...], "热门": [Comic...] }
        for (const val of Object.values(res)) {
          if (Array.isArray(val)) rawComics.push(...val);
          else if (val && Array.isArray(val.comics)) rawComics.push(...val.comics);
        }
      }
    }
    const seen = new Set();
    const books = [];
    for (const c of rawComics) {
      const norm = normalizeComic(c, key);
      if (norm.id && !seen.has(norm.id)) {
        seen.add(norm.id);
        books.push(norm);
      }
    }
    result = { books: books.slice(0, 48) };
  } else if (action === "search") {
    const kw = arg1 || "";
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
    result = { books: rawComics.map((c) => normalizeComic(c, key)).slice(0, 48) };
  } else if (action === "detail") {
    const comicId = arg1 || "";
    const det = await inst.comic.loadInfo(comicId);
    const tags = [];
    if (det.tags instanceof Map) {
      for (const vals of det.tags.values()) {
        if (Array.isArray(vals)) tags.push(...vals);
      }
    } else if (det.tags && typeof det.tags === "object") {
      for (const vals of Object.values(det.tags)) {
        if (Array.isArray(vals)) tags.push(...vals);
      }
    }
    result = {
      id: comicId,
      title: String(det.title || ""),
      cover: String(det.cover || ""),
      desc: String(det.description || det.subTitle || "").slice(0, 300),
      tags: tags.slice(0, 6).map(String),
      chapters: flattenChapters(det.chapters),
    };
  } else if (action === "pages") {
    const comicId = arg1 || "";
    const epId = arg2 || "";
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
    result = { images };
  } else {
    throw new Error(`Unknown action: ${action}`);
  }

  realStdoutWrite(JSON.stringify(result));
}

main().catch((err) => {
  process.stderr.write((err?.stack || err?.message || String(err)) + "\n");
  process.exit(1);
});
