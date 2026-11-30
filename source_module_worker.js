#!/usr/bin/env node
/**
 * Worker-thread synchronous sandbox runner for guoapp-modules / hongguo-android-cast
 * API-1 JS source modules (GPL-3.0). Runs inside Node worker_threads so synchronous
 * host.fetch / host.fetchText calls never block the main HTTP event loop.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { parentPort, workerData } = require('node:worker_threads');

const DEFAULT_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const OVERSEAS_PROXY_FIRST = new Set(['hanime1', 'missav']);

function toBuf(val) {
  if (val === undefined || val === null) return Buffer.alloc(0);
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array || ArrayBuffer.isView(val)) {
    return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  }
  if (typeof val === 'string') return Buffer.from(val, 'utf8');
  if (Array.isArray(val) || (typeof val === 'object' && typeof val.length === 'number')) {
    const out = Buffer.allocUnsafe(val.length);
    for (let i = 0; i < val.length; i++) out[i] = Number(val[i]) & 255;
    return out;
  }
  throw new Error('来源二进制参数无效');
}

function toU8(buf) {
  const u = new Uint8Array(buf.length);
  u.set(buf);
  return u;
}

function preserveIntegers(json) {
  const s = String(json || '');
  return s.replace(/"(?:\\.|[^"\\])*"|(?<![\w$])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (tok) => {
    if (tok[0] === '"') return tok;
    if (tok.length >= 16 && !tok.includes('.') && !tok.includes('e') && !tok.includes('E')) {
      if (tok.length > 17 || Math.abs(Number(tok)) > 9007199254740991) {
        return '"' + tok + '"';
      }
    }
    return tok;
  });
}

function decodeHtmlEntities(str) {
  if (!str || !str.includes('&')) return str || '';
  return str.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/g, (_, hex, dec, named) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    }
    if (named === 'amp') return '&';
    if (named === 'lt') return '<';
    if (named === 'gt') return '>';
    if (named === 'quot') return '"';
    if (named === 'apos') return "'";
    if (named === 'nbsp') return '\u00a0';
    return _;
  });
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function parseAttrs(raw) {
  const attrs = {};
  let hasAny = false;
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const k = m[1].toLowerCase();
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const v = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs[k] = decodeHtmlEntities(v);
    hasAny = true;
  }
  return hasAny ? attrs : null;
}

function parseHtmlTree(html) {
  const s = String(html || '');
  const root = { children: [] };
  const stack = [root];
  const len = s.length;
  let i = 0;
  let nodes = 0;

  const pushChild = (node) => {
    const top = stack[stack.length - 1];
    if (!top.children) top.children = [];
    top.children.push(node);
    nodes++;
  };

  while (i < len && nodes < 65000) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      const tail = s.slice(i);
      if (tail) pushChild({ text: decodeHtmlEntities(tail) });
      break;
    }
    if (lt > i) {
      pushChild({ text: decodeHtmlEntities(s.slice(i, lt)) });
    }
    // Comment
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    // Doctype / PI / CDATA
    if (s[lt + 1] === '!' || s[lt + 1] === '?') {
      const end = s.indexOf('>', lt + 2);
      i = end < 0 ? len : end + 1;
      continue;
    }
    // Closing tag
    if (s[lt + 1] === '/') {
      const end = s.indexOf('>', lt + 2);
      if (end < 0) break;
      const closeName = s.slice(lt + 2, end).trim().toLowerCase().split(/\s+/)[0];
      for (let sp = stack.length - 1; sp >= 1; sp--) {
        if (stack[sp].tag === closeName) {
          stack.length = sp;
          break;
        }
      }
      i = end + 1;
      continue;
    }
    // Opening tag
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(s.slice(lt, lt + 64));
    if (!nameMatch) {
      pushChild({ text: '<' });
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    // Find tag end respecting quotes
    let p = lt + 1 + tag.length;
    let q = '';
    while (p < len) {
      const ch = s[p];
      if (q) {
        if (ch === q) q = '';
      } else {
        if (ch === '"' || ch === "'") q = ch;
        else if (ch === '>') break;
      }
      p++;
    }
    if (p >= len) break;
    const rawInside = s.slice(lt + 1 + tag.length, p);
    const selfClose = rawInside.trimEnd().endsWith('/') || VOID_TAGS.has(tag);
    const attrStr = selfClose ? rawInside.replace(/\/\s*$/, '') : rawInside;
    const node = { tag };
    const attrs = parseAttrs(attrStr);
    if (attrs) node.attrs = attrs;
    pushChild(node);
    i = p + 1;

    // Raw text elements: script / style
    if (!selfClose && (tag === 'script' || tag === 'style')) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const cm = closeRe.exec(s.slice(i));
      if (cm) {
        const rawText = s.slice(i, i + cm.index);
        if (rawText) node.children = [{ text: rawText }];
        i = i + cm.index + cm[0].length;
      } else {
        const rawText = s.slice(i);
        if (rawText) node.children = [{ text: rawText }];
        i = len;
      }
      continue;
    }

    if (!selfClose && stack.length < 120) {
      stack.push(node);
    }
  }
  return root;
}

function parseUrlObj(raw) {
  const s = String(raw || '');
  const u = new URL(s);
  const scheme = u.protocol.replace(/:$/, '').toLowerCase();
  const hostname = u.hostname.toLowerCase();
  const port = u.port || '';
  return {
    scheme,
    hostname,
    host: port ? `${hostname}:${port}` : hostname,
    port,
    path: u.pathname || '/',
    query: u.search ? u.search.slice(1) : '',
    fragment: u.hash ? u.hash.slice(1) : '',
    userInfo: Boolean(u.username || u.password),
    href: s,
  };
}

function resolveUrlStr(base, raw) {
  const r = String(raw || '');
  if (r.startsWith('?') || r.startsWith('#')) {
    let b = String(base || '');
    const hashIdx = b.indexOf('#');
    if (hashIdx >= 0) b = b.slice(0, hashIdx);
    if (r.startsWith('?')) {
      const qIdx = b.indexOf('?');
      if (qIdx >= 0) b = b.slice(0, qIdx);
    }
    return b + r;
  }
  return new URL(r, String(base || '')).toString();
}

function curlOnce(url, opts, proxyUrl) {
  const tmpId = `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const hdrFile = path.join(os.tmpdir(), `sm_hdr_${tmpId}.txt`);
  const bodyFile = path.join(os.tmpdir(), `sm_body_${tmpId}.bin`);
  let reqBodyFile = '';

  const timeoutSec = Math.max(2, Math.min(22, Math.ceil((Number(opts.timeoutMs) || 10000) / 1000)));
  const args = [
    '-sS',
    '-4',
    '--compressed',
    '-k',
    '--max-time', String(timeoutSec),
    '--connect-timeout', String(Math.min(5, timeoutSec)),
    '-D', hdrFile,
    '-o', bodyFile,
    '-X', opts.method || 'GET',
    '-w', '%{http_code}\n%{url_effective}',
  ];
  if (opts.followRedirects) args.push('-L', '--max-redirs', '4');
  if (proxyUrl) args.push('-x', proxyUrl);
  else args.push('--noproxy', '*');

  const hdrs = opts.headers || {};
  for (const [k, v] of Object.entries(hdrs)) {
    if (v !== undefined && v !== null && String(v) !== '') {
      args.push('-H', `${k}: ${v}`);
    }
  }
  if (opts.body !== undefined && opts.body !== null && opts.method === 'POST') {
    reqBodyFile = path.join(os.tmpdir(), `sm_req_${tmpId}.bin`);
    fs.writeFileSync(reqBodyFile, String(opts.body), 'utf8');
    args.push('--data-binary', `@${reqBodyFile}`);
  }
  args.push(url);

  try {
    const meta = execFileSync('curl', args, {
      encoding: 'utf8',
      timeout: (timeoutSec + 3) * 1000,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const metaLines = meta.trim().split('\n');
    const status = parseInt(metaLines[0] || '0', 10) || 0;
    const finalUrl = metaLines[1] || url;
    const rawHdr = fs.existsSync(hdrFile) ? fs.readFileSync(hdrFile, 'utf8') : '';
    const body = fs.existsSync(bodyFile) ? fs.readFileSync(bodyFile, 'utf8') : '';

    // Parse last HTTP response header block (after redirects)
    const blocks = rawHdr.split(/\r?\n\r?\n/).filter(b => b.trim().startsWith('HTTP/'));
    const lastBlock = blocks.length ? blocks[blocks.length - 1] : rawHdr;
    const respHeaders = {};
    for (const line of lastBlock.split(/\r?\n/).slice(1)) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const rawKey = line.slice(0, idx).trim().toLowerCase();
      const titleKey = rawKey.replace(/(^|-)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
      const val = line.slice(idx + 1).trim();
      if (!respHeaders[titleKey]) respHeaders[titleKey] = [];
      respHeaders[titleKey].push(val);
    }
    return { status, url: finalUrl, body, headers: respHeaders };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || err);
    const e = new Error(msg.includes('timed out') || msg.includes('28') ? '来源请求超时' : '来源网络请求失败');
    e.sourceCode = (msg.includes('timed out') || msg.includes('28')) ? 'SOURCE_TIMEOUT' : 'SOURCE_NETWORK';
    throw e;
  } finally {
    try { fs.unlinkSync(hdrFile); } catch {}
    try { fs.unlinkSync(bodyFile); } catch {}
    if (reqBodyFile) try { fs.unlinkSync(reqBodyFile); } catch {}
  }
}

function makeHost(sourceId, stateDir, proxyUrl, sharedCache) {
  let preferred = '';
  const statePath = path.join(stateDir, `${sourceId}.json`);
  let stateObj = null;

  function readStateMap() {
    if (stateObj) return stateObj;
    try {
      stateObj = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (!stateObj || typeof stateObj !== 'object') stateObj = {};
    } catch {
      stateObj = {};
    }
    return stateObj;
  }

  function doFetch(input, isText) {
    const opts = input && typeof input === 'object' ? input : {};
    const candidates = [String(opts.url || '')].filter(Boolean);
    if (isText && Array.isArray(opts.mirrors)) {
      for (const m of opts.mirrors.slice(0, 5)) {
        if (typeof m === 'string' && m && !candidates.includes(m)) candidates.push(m);
      }
    }
    const method = String(opts.method || (opts.body ? 'POST' : 'GET')).toUpperCase();
    const headers = {
      'user-agent': DEFAULT_UA,
      accept: isText ? 'text/html,application/xml,text/xml;q=0.9,*/*;q=0.8' : 'application/json, */*',
    };
    if (opts.body !== undefined && opts.body !== null && method === 'POST') {
      headers['content-type'] = 'application/json';
    }
    if (opts.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        if (v !== undefined && v !== null) headers[k.toLowerCase()] = String(v);
      }
    }
    if (opts.userAgent) headers['user-agent'] = String(opts.userAgent);
    if (opts.referer) headers.referer = String(opts.referer);
    if (opts.cookie) headers.cookie = String(opts.cookie);

    const reqOpts = {
      method,
      body: method === 'POST' && opts.body !== undefined && opts.body !== null ? String(opts.body) : undefined,
      headers,
      followRedirects: isText || Boolean(opts.followRedirects),
      timeoutMs: Number(opts.timeoutMs) || 12000,
    };
    const acceptSet = new Set(Array.isArray(opts.acceptStatus) ? opts.acceptStatus.map(Number) : []);
    const anyStatus = Boolean(opts.anyStatus);

    // Build proxy sequence: overseas sources try proxy first; all others try direct first then proxy fallback
    const proxySeq = [];
    if (proxyUrl && OVERSEAS_PROXY_FIRST.has(sourceId)) {
      proxySeq.push(proxyUrl, '');
    } else if (proxyUrl) {
      proxySeq.push('', proxyUrl);
    } else {
      proxySeq.push('');
    }

    let lastErr = null;
    for (const targetUrl of candidates) {
      for (const px of proxySeq) {
        try {
          const r = curlOnce(targetUrl, reqOpts, px);
          const okStatus = (r.status >= 200 && r.status < 300) || anyStatus || acceptSet.has(r.status);
          if (!okStatus) {
            const err = new Error(`HTTP ${r.status}`);
            err.sourceCode = `HTTP_${r.status}`;
            err.status = r.status;
            // On 403/503/520..525 if we haven't tried proxy yet, let proxy try
            if (px === '' && proxySeq.includes(proxyUrl) && [0, 403, 451, 502, 503, 520, 521, 522, 523, 524].includes(r.status)) {
              lastErr = err;
              continue;
            }
            throw err;
          }
          try {
            const u = new URL(r.url);
            preferred = `${u.protocol}//${u.host}`;
          } catch {}
          if (isText) return { body: r.body, url: r.url };
          return {
            body: r.body,
            url: r.url,
            status: r.status,
            headers: r.headers,
            blocked: false,
            oversized: false,
          };
        } catch (err) {
          lastErr = err;
          // If network/timeout, try next proxy or mirror
          if (err.sourceCode === 'SOURCE_NETWORK' || err.sourceCode === 'SOURCE_TIMEOUT') continue;
          // If HTTP error on non-last proxy, already handled above
          break;
        }
      }
    }
    throw lastErr || new Error('来源请求失败');
  }

  function prepareMedia(input) {
    const o = input && typeof input === 'object' ? input : {};
    const raw = String(o.url || '');
    if (!raw) throw new Error('来源播放地址为空');
    let fmt = String(o.format || '').toLowerCase();
    if (fmt !== 'hls' && fmt !== 'mp4') {
      fmt = /\.m3u8(?:$|\?)/i.test(raw) ? 'hls' : 'mp4';
    }
    const out = { url: raw, format: fmt };
    for (const k of ['referer', 'userAgent', 'credentials', 'variants', 'playlist', 'durationMs', 'quality', 'width', 'height', 'mediaAuth']) {
      if (o[k] !== undefined) out[k] = o[k];
    }
    return out;
  }

  function fetchPlaylist(input) {
    const o = input && typeof input === 'object' ? input : {};
    let curUrl = String(o.url || '');
    const hdrs = {
      accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, */*',
      'user-agent': o.userAgent || DEFAULT_UA,
    };
    if (o.referer) hdrs.referer = String(o.referer);
    if (o.credentials?.cookie) hdrs.cookie = String(o.credentials.cookie);
    if (o.credentials?.referer && !hdrs.referer) hdrs.referer = String(o.credentials.referer);
    if (o.credentials?.userAgent) hdrs['user-agent'] = String(o.credentials.userAgent);

    for (let depth = 0; depth < 4; depth++) {
      const r = doFetch({ url: curUrl, headers: hdrs, followRedirects: true }, true);
      const body = String(r.body || '').replace(/^\ufeff/, '').trim();
      if (!body.startsWith('#EXTM3U')) throw new Error('来源未返回有效 HLS 清单');
      const lines = body.split(/\r?\n/);
      let isMaster = false;
      let bestBw = -1;
      let bestUri = '';
      let dur = 0;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (/^#EXT-X-STREAM-INF:/i.test(line)) {
          isMaster = true;
          const bwM = /BANDWIDTH=(\d+)/i.exec(line);
          const bw = bwM ? parseInt(bwM[1], 10) : 0;
          const next = (lines[i + 1] || '').trim();
          if (next && !next.startsWith('#') && bw >= bestBw) {
            bestBw = bw;
            bestUri = next;
          }
        } else if (line.startsWith('#EXTINF:')) {
          const val = parseFloat(line.slice(8).split(',')[0]);
          if (Number.isFinite(val) && val > 0) dur += val;
        }
      }
      if (!isMaster) {
        return { playlist: body, url: r.url, durationMs: Math.round(dur * 1000) };
      }
      if (!bestUri) throw new Error('来源 HLS 子清单缺失');
      curUrl = resolveUrlStr(r.url, bestUri);
    }
    throw new Error('来源 HLS 清单层级过深');
  }

  return Object.freeze({
    source: sourceId,
    dramaId: (id) => `${sourceId}:${String(id)}`,
    chapterId: (sid, cid) => `${sourceId}:${String(sid)}:${String(cid)}`,
    toLowerCase: (v) => String(v ?? '').toLowerCase(),
    parseUrl: parseUrlObj,
    resolveUrl: resolveUrlStr,
    fetchText: (input) => doFetch(input, true),
    fetch: (input) => doFetch(input, false),
    fetchPlaylist,
    prepareWebMedia: prepareMedia,
    finishMedia: prepareMedia,
    preferredSite: () => preferred,
    reserve: () => 1,
    retries: () => 1,
    maxPages: () => 100,
    sleep: (ms) => {
      const n = Math.max(0, Math.min(5000, Number(ms) || 0));
      if (n > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n);
    },
    exclusive: (fn) => (typeof fn === 'function' ? fn() : null),
    cacheGet: (key) => {
      const k = `${sourceId}:${String(key)}`;
      const hit = sharedCache[k];
      if (!hit) return null;
      if (hit.until > 0 && hit.until <= Date.now()) {
        delete sharedCache[k];
        return null;
      }
      return hit.value;
    },
    cacheSet: (key, val, ttl) => {
      const k = `${sourceId}:${String(key)}`;
      if (val === null || val === undefined) {
        delete sharedCache[k];
        return null;
      }
      const rawTtl = Number(ttl) || 0;
      const ms = rawTtl > 0 ? (rawTtl < 100000 ? rawTtl * 1000 : rawTtl) : 0;
      sharedCache[k] = { value: String(val), until: ms > 0 ? Date.now() + ms : 0 };
      return null;
    },
    loadState: (key) => String(readStateMap()[String(key)] || ''),
    saveState: (key, val) => {
      const st = readStateMap();
      const s = String(val ?? '');
      if (!s) delete st[String(key)];
      else st[String(key)] = s;
      try {
        fs.mkdirSync(stateDir, { recursive: true });
        fs.writeFileSync(statePath, JSON.stringify(st), { mode: 0o600 });
      } catch {}
      return null;
    },
    catalogContext: () => ({ more: false, background: false }),
    isKnown: () => false,
    reportProgress: () => null,
    log: () => null,
    parseHtml: parseHtmlTree,
    preserveIntegers,
    utf8Encode: (s) => toU8(Buffer.from(String(s ?? ''), 'utf8')),
    utf8Decode: (b) => toBuf(b).toString('utf8'),
    hexEncode: (b) => toBuf(b).toString('hex'),
    hexDecode: (s) => toU8(Buffer.from(String(s || ''), 'hex')),
    base64Encode: (b) => toBuf(b).toString('base64'),
    base64Decode: (s) => toU8(Buffer.from(String(s || ''), 'base64')),
    md5: (b) => toU8(crypto.createHash('md5').update(toBuf(b)).digest()),
    sha256: (b) => toU8(crypto.createHash('sha256').update(toBuf(b)).digest()),
    randomBytes: (n) => toU8(crypto.randomBytes(Math.max(0, Math.min(1024, Number(n) || 0)))),
    aesCbcEncrypt: (key, iv, data) => {
      const kb = toBuf(key), ivb = toBuf(iv), db = toBuf(data);
      const c = crypto.createCipheriv(`aes-${kb.length * 8}-cbc`, kb, ivb);
      c.setAutoPadding(false);
      return toU8(Buffer.concat([c.update(db), c.final()]));
    },
    aesCbcDecrypt: (key, iv, data) => {
      const kb = toBuf(key), ivb = toBuf(iv), db = toBuf(data);
      const d = crypto.createDecipheriv(`aes-${kb.length * 8}-cbc`, kb, ivb);
      d.setAutoPadding(false);
      return toU8(Buffer.concat([d.update(db), d.final()]));
    },
    aesGcmSeal: (key, iv, data, aad) => {
      const kb = toBuf(key), ivb = toBuf(iv), db = toBuf(data), aadb = toBuf(aad);
      const c = crypto.createCipheriv(`aes-${kb.length * 8}-gcm`, kb, ivb);
      if (aadb.length) c.setAAD(aadb);
      const enc = Buffer.concat([c.update(db), c.final()]);
      return toU8(Buffer.concat([enc, c.getAuthTag()]));
    },
    aesGcmOpen: (key, iv, data, aad) => {
      const kb = toBuf(key), ivb = toBuf(iv), db = toBuf(data), aadb = toBuf(aad);
      if (db.length < 16) throw new Error('GCM 密文长度不足');
      const ct = db.subarray(0, db.length - 16);
      const tag = db.subarray(db.length - 16);
      const d = crypto.createDecipheriv(`aes-${kb.length * 8}-gcm`, kb, ivb);
      d.setAuthTag(tag);
      if (aadb.length) d.setAAD(aadb);
      return toU8(Buffer.concat([d.update(ct), d.final()]));
    },
    ecdhP256KeyPair: () => {
      const e = crypto.createECDH('prime256v1');
      e.generateKeys();
      let prv = e.getPrivateKey();
      if (prv.length < 32) prv = Buffer.concat([Buffer.alloc(32 - prv.length), prv]);
      const pub = e.getPublicKey();
      return { privateKey: toU8(prv), publicKey: toU8(pub) };
    },
    ecdhP256: (prv, pub) => {
      const e = crypto.createECDH('prime256v1');
      e.setPrivateKey(toBuf(prv));
      return toU8(e.computeSecret(toBuf(pub)));
    },
    hkdfSha256: (secret, salt, info, len) => {
      const out = crypto.hkdfSync('sha256', toBuf(secret), toBuf(salt), toBuf(info), Number(len) || 32);
      return toU8(Buffer.from(out));
    },
  });
}

(function run() {
  const { sourceId, codePath, method, args, stateDir, proxyUrl, cacheSnapshot } = workerData;
  const sharedCache = Object.assign({}, cacheSnapshot || {});
  try {
    const code = fs.readFileSync(codePath, 'utf8');
    const host = makeHost(sourceId, stateDir, proxyUrl || '', sharedCache);
    const mod = { exports: {} };
    const sandbox = {
      module: mod,
      exports: mod.exports,
      host,
      console: { log: () => {}, warn: () => {}, error: () => {} },
    };
    vm.runInNewContext(`'use strict';\n${code}`, sandbox, {
      filename: `${sourceId}/main.js`,
      timeout: 22000,
    });
    const exp = mod.exports;
    if (!exp || typeof exp[method] !== 'function') {
      throw new Error(`来源 ${sourceId} 缺少接口 ${method}`);
    }
    const result = exp[method](...(Array.isArray(args) ? args : []));
    parentPort.postMessage({ ok: true, result, cacheSnapshot: sharedCache });
  } catch (err) {
    parentPort.postMessage({
      ok: false,
      error: err?.message || String(err),
      code: err?.sourceCode || 'SOURCE_ERROR',
      cacheSnapshot: sharedCache,
    });
  }
})();
