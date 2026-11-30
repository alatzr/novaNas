#!/usr/bin/env node
/**
 * NovaNAS Short Drama Local Microservice (127.0.0.1:3001)
 * Powered by GPL-3.0 open-source native parsers from jackotom/hongguo-drama (v8.5):
 *   - 红果短剧 (openhongguo + App API + Web fallback + pure-JS MP4 decryption)
 *   - 西饭短剧 (xifan)
 *   - 河马剧场 (hema)
 * Zero Electron dependency; designed for Termux aarch64 (Node 20+).
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const axios = require('axios');
const execFile = require('node:util').promisify(require('node:child_process').execFile);

const HOST = process.env.DRAMA_API_HOST || '127.0.0.1';
const PORT = Number(process.env.DRAMA_API_PORT || 3001);
const NATIVE_DIR = path.join(__dirname, 'native');
const CACHE_DIR = path.join(__dirname, '.cache');
const MODULES_DIR = path.join(__dirname, 'source-modules');
const MOD_STATE_DIR = path.join(__dirname, '.mod_state');
const MAX_CACHE_FILES = 14;
const MAX_CACHE_BYTES = 160 * 1024 * 1024; // 160 MiB bounded disk cache for decrypted MP4s

function detectProxyUrl() {
  if (process.env.DRAMA_PROXY) return String(process.env.DRAMA_PROXY).trim();
  const cfgPath = path.join(process.env.HOME || '', 'novanas', 'pica_config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (cfg && typeof cfg.proxy === 'string' && cfg.proxy.trim()) return cfg.proxy.trim();
  } catch {}
  return 'http://127.0.0.1:7890';
}

let sourceHost = null;
try {
  const { SourceModuleHost } = require(path.join(__dirname, 'source_module_host.js'));
  sourceHost = new SourceModuleHost(MODULES_DIR, MOD_STATE_DIR, detectProxyUrl());
} catch {}

fs.mkdirSync(CACHE_DIR, { recursive: true });
// Clean leftover temp files from prior crash
try {
  for (const name of fs.readdirSync(CACHE_DIR)) {
    if (name.endsWith('.tmp')) {
      try { fs.unlinkSync(path.join(CACHE_DIR, name)); } catch {}
    }
  }
} catch {}

const hongguo = require(path.join(NATIVE_DIR, 'hongguo.js'));
const webCatalog = require(path.join(NATIVE_DIR, 'catalog.js'));
const appCatalog = require(path.join(NATIVE_DIR, 'hongguo-app-catalog.js'));
const { searchApp } = require(path.join(NATIVE_DIR, 'hongguo-app-search.js'));
const { searchHongguo } = require(path.join(NATIVE_DIR, 'hongguo-search.js'));
const xifan = require(path.join(NATIVE_DIR, 'xifan.js'));
const hema = require(path.join(NATIVE_DIR, 'hema.js'));
const { fetchEpisodeComments } = require(path.join(NATIVE_DIR, 'episode-comments.js'));
const { fetchDanmaku } = require(path.join(NATIVE_DIR, 'danmaku.js'));

const playInfoCache = new Map(); // key -> { ts, info }
const PLAYINFO_TTL_MS = 10 * 60 * 1000;
const inFlightDecrypt = new Map(); // cacheKey -> Promise<{ filePath, size, info }>
const searchCursors = new Map();

function sourceFromId(id) {
  const s = String(id || '');
  if (s.startsWith('xifan:')) return 'xifan';
  if (s.startsWith('hema:')) return 'hema';
  if (s.startsWith('dramabox:')) return 'dramabox';
  if (s.startsWith('reelshort:')) return 'reelshort';
  return 'hongguo';
}

function sourceLabel(src) {
  return { hongguo: '红果', xifan: '西饭', hema: '河马' }[src] || src;
}

function normCard(item, fallbackSource = 'hongguo') {
  if (!item || typeof item !== 'object') return null;
  const id = String(item.series_id || item.seriesId || item.id || '').trim();
  const title = String(item.title || item.series_title || item.name || '').trim();
  if (!id || !title) return null;
  const src = item.source || sourceFromId(id) || fallbackSource;
  let cover = String(item.cover || item.thumb_url || item.poster || '').trim();
  if (cover.startsWith('http://')) cover = 'https://' + cover.slice(7);
  const total = Number(item.total_episodes || item.episode_count || item.total || 0) || 0;
  const epLabel = String(item.episode_label || item.episode_right_text || (total ? `全${total}集` : '')).trim();
  let tags = [];
  if (Array.isArray(item.tags)) tags = item.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 5);
  else if (typeof item.category === 'string' && item.category) tags = [item.category];
  return {
    id,
    title,
    cover,
    source: src,
    source_label: sourceLabel(src),
    total_episodes: total,
    episode_label: epLabel,
    heat: String(item.heat || item.hot_text || item.play_count || '').trim(),
    rank: Number(item.rank || 0) || 0,
    score: String(item.score || '').trim(),
    tags,
    intro: String(item.intro || item.abstract || item.desc || '').trim().slice(0, 220),
    completion_status: String(item.completion_status || '').trim(),
  };
}

function pruneDiskCache() {
  try {
    const entries = fs.readdirSync(CACHE_DIR)
      .filter(f => f.endsWith('.mp4'))
      .map(f => {
        const p = path.join(CACHE_DIR, f);
        try {
          const st = fs.statSync(p);
          return { p, size: st.size, mtime: st.mtimeMs };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => a.mtime - b.mtime); // oldest first
    let totalBytes = entries.reduce((s, e) => s + e.size, 0);
    while (entries.length > MAX_CACHE_FILES || totalBytes > MAX_CACHE_BYTES) {
      const oldest = entries.shift();
      if (!oldest) break;
      try { fs.unlinkSync(oldest.p); } catch {}
      totalBytes -= oldest.size;
    }
  } catch {}
}

function isBrowserPlayableCodec(codec) {
  const c = String(codec || '').toLowerCase();
  if (!c) return true;
  if (c.includes('bytevc2') || c.includes('h266') || c.includes('vvc')) return false;
  return true;
}

function pickBestBrowserCandidate(info) {
  if (!info || typeof info !== 'object') return info;
  const cands = Array.isArray(info.candidates) ? info.candidates : [];
  if (!cands.length) return info;
  const rank = (c) => {
    const codec = String(c?.codec || '').toLowerCase();
    if (['h264', 'avc', 'avc1'].some(k => codec.includes(k))) return 0;
    if (['hevc', 'h265', 'bytevc1', 'hvc1', 'hev1'].some(k => codec.includes(k))) return 1;
    if (codec.includes('bytevc2') || codec.includes('h266')) return 9;
    return 2;
  };
  const valid = cands.filter(c => c && c.url && !c.locked);
  if (!valid.length) return info;
  valid.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (Number(b.height) || 0) - (Number(a.height) || 0);
  });
  return { ...info, ...valid[0], candidates: valid };
}

async function resolvePlayInfo(vid, sid, quality = 'auto', fresh = false) {
  const q = ['auto', '1080p', '720p', '540p', '480p'].includes(quality) ? quality : 'auto';
  const key = `${sid}:${vid}:${q}`;
  const hit = playInfoCache.get(key);
  if (!fresh && hit && Date.now() - hit.ts < PLAYINFO_TTL_MS) {
    return hit.info;
  }
  let info = await hongguo.fetchPlayUrlSingle(String(vid), String(sid || ''), {
    quality: ['480p', '540p'].includes(q) ? '720p' : q,
    allowLowerQuality: true,
    deadline: Date.now() + 20000,
  });
  info = pickBestBrowserCandidate(info);
  // If best candidate is still ByteVC2 on auto/1080p, try 720p which is almost always H.264
  if (info && info.url && !isBrowserPlayableCodec(info.codec) && q !== '720p') {
    try {
      const alt = pickBestBrowserCandidate(await hongguo.fetchPlayUrlSingle(String(vid), String(sid || ''), {
        quality: '720p',
        allowLowerQuality: true,
        deadline: Date.now() + 15000,
      }));
      if (alt && alt.url && isBrowserPlayableCodec(alt.codec)) info = alt;
    } catch {}
  }
  if (!info || !info.url) {
    throw new Error(info?.error || '未能获取该集播放地址');
  }
  if (info.locked) {
    throw new Error('该分集为锁定内容，暂不支持公开播放');
  }
  playInfoCache.set(key, { ts: Date.now(), info });
  if (playInfoCache.size > 160) {
    const firstKey = playInfoCache.keys().next().value;
    playInfoCache.delete(firstKey);
  }
  return info;
}

function getKeyBuffer(info) {
  if (info?.contentKey && /^[a-f0-9]{32}$/i.test(String(info.contentKey))) {
    return Buffer.from(String(info.contentKey), 'hex');
  }
  if (info?.spadeA) {
    const k = hongguo.deriveKey(info.spadeA);
    if (k && Buffer.isBuffer(k) && k.length === 16) return k;
  }
  return null;
}

function isHlsUrl(url) {
  return /\.m3u8(?:$|\?)/i.test(String(url || ''));
}

async function ensureDecryptedMp4(vid, sid, quality = 'auto', compatibility = false) {
  let info = await resolvePlayInfo(vid, sid, compatibility ? '720p' : quality);
  if (compatibility && info.candidates?.length) {
    // The Termux encoder can sustain playback when decoding a smaller rendition.
    const sizes = info.candidates.filter(c => c.url && !c.locked && c.height > 0 && c.width > 0);
    const edge = c => Math.min(c.height, c.width);
    const target = parseInt(quality, 10) || 480;
    sizes.sort((a, b) => Math.abs(edge(a) - target) - Math.abs(edge(b) - target));
    if (sizes.length) info = { ...info, ...sizes[0] };
  }
  const keyBuf = getKeyBuffer(info);
  if (!keyBuf && !compatibility) return { decrypted: false, info };

  const variant = compatibility ? 'browser-' + quality : quality;
  const hash = crypto.createHash('sha1').update(`${sid}|${vid}|${variant}`).digest('hex').slice(0, 16);
  const filePath = path.join(CACHE_DIR, `${hash}.mp4`);
  if (fs.existsSync(filePath)) {
    try {
      const st = fs.statSync(filePath);
      if (st.size > 4096) {
        fs.utimesSync(filePath, new Date(), new Date());
        return { decrypted: true, filePath, size: st.size, info };
      }
    } catch {}
  }

  if (inFlightDecrypt.has(hash)) {
    return inFlightDecrypt.get(hash);
  }

  const job = (async () => {
    try {
      const hdrs = {
        'User-Agent': info.userAgent || hongguo.UA,
        'Accept-Encoding': 'identity',
      };
      if (info.referer) hdrs.Referer = info.referer;
      const resp = await axios.get(info.url, {
        responseType: 'arraybuffer',
        timeout: 45000,
        maxContentLength: 260 * 1024 * 1024,
        proxy: false,
        headers: hdrs,
      });
      const rawBuf = Buffer.from(resp.data);
      if (rawBuf.length < 4096) throw new Error('上游返回的视频数据过小');
      const plainBuf = keyBuf ? hongguo.decryptMp4Buffer(rawBuf, keyBuf) : rawBuf;
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, plainBuf);
      fs.renameSync(tmp, filePath);
      pruneDiskCache();
      return { decrypted: true, filePath, size: plainBuf.length, info };
    } finally {
      inFlightDecrypt.delete(hash);
    }
  })();

  inFlightDecrypt.set(hash, job);
  return job;
}

const segmentSeconds = 4;
const segmentJobs = new Map();
const segmentCache = new Map();

function needsCompatibility(info) {
  return !isHlsUrl(info.url) && /hevc|h265|hvc1|hev1|bytevc|h266|vvc/i.test(info.codec || '');
}

async function serveCompatibility(res, q) {
  const vid = q.get('vid') || '';
  const sid = q.get('sid') || '';
  if (![vid, sid].every(id => /^\d{6,24}$/.test(id))) {
    return sendJson(res, 400, { error: '无效的红果分集' });
  }
  const part = q.get('part');
  if (part !== null && !/^\d{1,4}$/.test(part)) return sendJson(res, 400, { error: '无效的分段' });
  const quality = ['1080p', '720p', '540p'].includes(q.get('quality')) ? q.get('quality') : 'auto';
  const { filePath } = await ensureDecryptedMp4(vid, sid, quality, true);
  if (part === null) {
    const { stdout } = await execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'csv=p=0', filePath], { timeout: 8000 });
    const duration = Number(stdout.trim());
    if (!(duration > 0 && duration < 40000)) throw new Error('无法读取短剧时长');
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-PLAYLIST-TYPE:VOD',
      `#EXT-X-TARGETDURATION:${segmentSeconds}`, '#EXT-X-MEDIA-SEQUENCE:0'];
    for (let i = 0; i * segmentSeconds < duration; i++) {
      lines.push(`#EXTINF:${Math.min(segmentSeconds, duration - i * segmentSeconds).toFixed(3)},`,
        `/api/drama/compat?sid=${sid}&vid=${vid}&quality=${quality}&part=${i}`);
    }
    lines.push('#EXT-X-ENDLIST');
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
    return res.end(lines.join('\n') + '\n');
  }

  const key = filePath + ':' + part;
  let bytes = segmentCache.get(key);
  if (!bytes) {
    if (!segmentJobs.has(key)) {
      if (segmentJobs.size >= 3) return sendJson(res, 503, { error: '兼容转码繁忙，请稍后重试' });
      const start = String(Number(part) * segmentSeconds);
      const job = execFile('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '2', '-ss', start, '-i', filePath,
        '-t', String(segmentSeconds), '-map', '0:v:0', '-map', '0:a:0?',
        '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-output_ts_offset', start, '-muxdelay', '0', '-f', 'mpegts', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 6 * 1024 * 1024, timeout: 45000 })
        .then(({ stdout }) => {
          if (!stdout.length) throw new Error('分段没有画面');
          segmentCache.set(key, stdout);
          while (segmentCache.size > 8) segmentCache.delete(segmentCache.keys().next().value);
          return stdout;
        }).finally(() => segmentJobs.delete(key));
      segmentJobs.set(key, job);
    }
    bytes = await segmentJobs.get(key);
  }
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': bytes.length,
    'Cache-Control': 'private, max-age=3600' });
  res.end(bytes);
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveLocalMp4WithRange(req, res, filePath, totalSize) {
  const rangeHdr = req.headers.range;
  const baseHeaders = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };
  if (rangeHdr) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHdr).trim());
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : totalSize - 1;
    if (!m[1] && m[2]) {
      const suffix = parseInt(m[2], 10);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (isNaN(start) || isNaN(end) || start > end || start >= totalSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }
    end = Math.min(end, totalSize - 1);
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(filePath, { start, end });
    rs.on('error', () => { try { res.destroy(); } catch {} });
    return rs.pipe(res);
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Length': totalSize });
  if (req.method === 'HEAD') return res.end();
  const rs = fs.createReadStream(filePath);
  rs.on('error', () => { try { res.destroy(); } catch {} });
  return rs.pipe(res);
}

async function proxyUnencryptedMp4(req, res, info) {
  const hdrs = {
    'User-Agent': info.userAgent || hongguo.UA,
    'Accept-Encoding': 'identity',
  };
  if (info.referer) hdrs.Referer = info.referer;
  if (req.headers.range) hdrs.Range = req.headers.range;
  const controller = new AbortController();
  req.on('close', () => controller.abort());
  const resp = await axios.get(info.url, {
    responseType: 'stream',
    timeout: 30000,
    proxy: false,
    signal: controller.signal,
    headers: hdrs,
    validateStatus: s => s >= 200 && s < 400,
  });
  const outHdrs = {
    'Content-Type': resp.headers['content-type'] || 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (resp.headers['content-length']) outHdrs['Content-Length'] = resp.headers['content-length'];
  if (resp.headers['content-range']) outHdrs['Content-Range'] = resp.headers['content-range'];
  res.writeHead(resp.status, outHdrs);
  if (req.method === 'HEAD') {
    resp.data.destroy();
    return res.end();
  }
  resp.data.on('error', () => { try { res.destroy(); } catch {} });
  resp.data.pipe(res);
}

async function handleBrowse(q) {
  const source = (q.get('source') || 'hongguo').trim().toLowerCase();
  const category = (q.get('category') || 'hot-drama').trim();
  const genre = (q.get('genre') || '').trim();
  const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
  const forceRefresh = q.get('refresh') === '1';

  let raw;
  if (source === 'xifan') {
    raw = await xifan.browseList({ genre, page, forceRefresh });
  } else if (source === 'hema') {
    raw = await hema.browseList({ genre, page, forceRefresh });
  } else {
    // Hongguo: try App catalog first (richer & fresher), fallback to Web catalog
    try {
      raw = await appCatalog.browseList({ category, genre, page, forceRefresh, catalogScope: 'browse' });
      if (!raw?.success || !Array.isArray(raw.results) || !raw.results.length) {
        const webRaw = await webCatalog.browseList({ category, genre: '', page, forceRefresh });
        if (webRaw?.success && Array.isArray(webRaw.results) && webRaw.results.length) raw = webRaw;
      }
    } catch {
      raw = await webCatalog.browseList({ category, genre: '', page, forceRefresh });
    }
  }
  if (!raw || raw.success === false) {
    throw new Error(raw?.error || '目录加载失败');
  }
  const items = (raw.results || []).map(x => normCard(x, source)).filter(Boolean);
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map(g => ({ slug: String(g.slug || ''), label: String(g.label || g.name || '') })).filter(g => g.label)
    : [];
  return {
    ok: true,
    source,
    category,
    genre,
    page: Number(raw.page || page),
    has_more: Boolean(raw.hasMore),
    genres,
    items,
  };
}

async function searchHongguoSmart(kw, page) {
  const key = `${kw}:${page}`;
  const cached = searchCursors.get(key);
  try {
    const r = await searchApp(kw, { page, cursor: cached && cached.expires > Date.now() ? cached.cursor : null });
    if (r?.hasMore && r.cursor) {
      searchCursors.set(`${kw}:${page + 1}`, { cursor: r.cursor, expires: Date.now() + 300000 });
      if (searchCursors.size > 100) searchCursors.delete(searchCursors.keys().next().value);
    }
    if (r?.success && Array.isArray(r.results) && r.results.length) return r;
  } catch {}
  return searchHongguo(kw, { page });
}

async function handleSearch(q) {
  const kw = (q.get('q') || '').trim();
  const source = (q.get('source') || 'all').trim().toLowerCase();
  const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
  if (!kw) return { ok: true, results: [], errors: {} };

  // Direct link or numeric series ID resolution
  if (/^\d{10,24}$/.test(kw) || /hongguo|novelquickapp|fanqie|douyin|v\.douyin/i.test(kw)) {
    try {
      const sid = await hongguo.resolveSeriesId(kw);
      if (sid) {
        const detail = await hongguo.fetchEpisodeList(String(sid), { deadline: Date.now() + 18000 });
        if (detail && detail.episodes?.length) {
          return {
            ok: true,
            resolved_id: String(detail.series_id || sid),
            results: [normCard({
              id: String(detail.series_id || sid),
              title: detail.series_title || `短剧 ${sid}`,
              cover: detail.cover || '',
              total_episodes: detail.episodes.length,
              intro: detail.intro || '',
              source: 'hongguo',
            }, 'hongguo')],
            errors: {},
          };
        }
      }
    } catch {}
  }

  const wanted = source === 'all' ? ['hongguo', 'xifan', 'hema'] : [source];
  const deadline = Date.now() + 10000;
  const tasks = wanted.map(async (src) => {
    try {
      let r;
      if (src === 'hongguo') r = await searchHongguoSmart(kw, page);
      else if (src === 'xifan') r = await xifan.search(kw, page, { deadline });
      else if (src === 'hema') r = await hema.search(kw, page, { deadline });
      else return { src, items: [], error: '未知来源' };
      const rows = (r?.results || []).map(x => normCard(x, src)).filter(Boolean);
      return { src, items: rows, error: r?.success === false ? (r.error || '查询失败') : '' };
    } catch (e) {
      return { src, items: [], error: e.message || String(e) };
    }
  });

  const settled = await Promise.all(tasks);
  const merged = [];
  const errors = {};
  for (const s of settled) {
    if (s.error && !s.items.length) errors[s.src] = s.error;
    for (const it of s.items) merged.push(it);
  }
  return { ok: true, results: merged, errors };
}

async function handleSeries(q) {
  let id = (q.get('id') || '').trim();
  if (!id) throw new Error('缺少剧集 ID');
  if (/^https?:\/\//i.test(id)) {
    const resolved = await hongguo.resolveSeriesId(id);
    if (!resolved) throw new Error('无法从链接解析剧集 ID');
    id = String(resolved);
  }
  const res = await hongguo.fetchEpisodeList(id, { deadline: Date.now() + 24000 });
  if (!res || !Array.isArray(res.episodes) || !res.episodes.length) {
    throw new Error(res?.error || '未能获取到分集列表');
  }
  const src = sourceFromId(res.series_id || id);
  let cover = String(res.cover || '').trim();
  if (cover.startsWith('http://')) cover = 'https://' + cover.slice(7);
  return {
    ok: true,
    series_id: String(res.series_id || id),
    series_title: String(res.series_title || '未命名短剧'),
    cover,
    intro: String(res.intro || res.abstract || '').trim(),
    author: String(res.author || '').trim(),
    source: src,
    source_label: sourceLabel(src),
    total: res.episodes.length,
    episodes: res.episodes.map((ep, idx) => ({
      vid: String(ep.vid || ep.id || ''),
      vid_index: Number(ep.vid_index || idx + 1),
      title: String(ep.title || `第 ${idx + 1} 集`),
      duration: Number(ep.duration || 0) || 0,
      locked: Boolean(ep.locked),
    })),
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 256 * 1024) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function normModuleItem(raw, srcId, srcName) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceId = String(raw.sourceId || raw.id || '').trim();
  const title = String(raw.title || raw.name || '').trim();
  if (!sourceId || !title) return null;
  const cover = String(raw.coverUrl || raw.cover || '').trim();
  const tags = Array.isArray(raw.tags) ? raw.tags.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4) : [];
  return {
    id: String(raw.id || `${srcId}:${sourceId}`),
    source: srcId,
    source_name: srcName || srcId,
    sourceId,
    title,
    cover,
    desc: String(raw.desc || raw.intro || '').trim().slice(0, 260),
    remark: String(raw.remark || raw.episodeCount || raw.totalEpisode || raw.categoryName || '').trim(),
    tags,
  };
}

function normModuleMedia(med) {
  const m = med && typeof med === 'object' ? med : {};
  const rawVars = Array.isArray(m.variants) ? m.variants : [];
  const variants = [];
  const seen = new Set();
  for (let i = 0; i < rawVars.length; i++) {
    const v = rawVars[i];
    if (!v || !v.url || seen.has(v.url)) continue;
    seen.add(v.url);
    const fmt = v.format || (/\.m3u8(?:$|\?)/i.test(v.url) ? 'hls' : 'mp4');
    variants.push({
      url: String(v.url),
      format: String(fmt).toLowerCase(),
      referer: String(v.referer || m.referer || ''),
      userAgent: String(v.userAgent || m.userAgent || ''),
      label: String(v.label || v.quality || `线路 ${variants.length + 1}`),
    });
  }
  const primaryUrl = String(m.url || variants[0]?.url || '');
  const primaryFmt = String(m.format || (/\.m3u8(?:$|\?)/i.test(primaryUrl) ? 'hls' : 'mp4')).toLowerCase();
  if (primaryUrl && !variants.length) {
    variants.push({
      url: primaryUrl,
      format: primaryFmt,
      referer: String(m.referer || ''),
      userAgent: String(m.userAgent || ''),
      label: String(m.quality || (primaryFmt === 'hls' ? '默认 HLS' : '默认 MP4')),
    });
  }
  return {
    ok: true,
    url: primaryUrl,
    format: primaryFmt,
    referer: String(m.referer || ''),
    userAgent: String(m.userAgent || ''),
    credentials: m.credentials || null,
    playlist: typeof m.playlist === 'string' ? m.playlist : '',
    durationMs: Number(m.durationMs || 0) || 0,
    variants,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url, `http://${HOST}:${PORT}`);
    const p = parsed.pathname;
    const q = parsed.searchParams;

    if (p === '/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'novanas-drama-api',
        port: PORT,
        sources: ['hongguo', 'xifan', 'hema'],
        module_sources: sourceHost ? sourceHost.listSources(true).length : 0,
      });
    }

    // ---- 21-Source Module Hub endpoints ----
    if (p === '/sources/list') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const inc = q.get('extended') !== '0';
      const all = sourceHost.listSources(true);
      return sendJson(res, 200, {
        ok: true,
        sources: inc ? all : sourceHost.listSources(false),
        standard_count: all.filter(s => !s.adult).length,
        extended_count: all.filter(s => s.adult).length,
      });
    }

    if (p === '/sources/categories') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const src = (q.get('source') || '').trim();
      const cats = await sourceHost.invoke(src, 'categories', []);
      return sendJson(res, 200, {
        ok: true,
        source: src,
        categories: Array.isArray(cats) ? cats.map(c => ({ id: String(c?.id ?? ''), name: String(c?.name || c?.label || '') })).filter(c => c.name) : [],
      });
    }

    if (p === '/sources/catalog') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const src = (q.get('source') || '').trim();
      const cat = q.get('category') || '';
      const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
      const meta = sourceHost.manifests.get(src);
      const r = await sourceHost.invoke(src, 'catalogPage', [page, cat]);
      const items = (r?.items || []).map(x => normModuleItem(x, src, meta?.name)).filter(Boolean);
      return sendJson(res, 200, { ok: true, source: src, category: cat, page, has_more: Boolean(r?.hasMore), items });
    }

    if (p === '/sources/search') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const src = (q.get('source') || '').trim();
      const kw = (q.get('q') || '').trim();
      const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
      if (!kw) return sendJson(res, 200, { ok: true, source: src, items: [], has_more: false });
      const meta = sourceHost.manifests.get(src);
      const r = await sourceHost.invoke(src, 'search', [page, kw]);
      const items = (r?.items || []).map(x => normModuleItem(x, src, meta?.name)).filter(Boolean);
      return sendJson(res, 200, { ok: true, source: src, page, has_more: Boolean(r?.hasMore), items });
    }

    if (p === '/sources/detail') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const src = (q.get('source') || '').trim();
      const sid = (q.get('id') || '').trim();
      const meta = sourceHost.manifests.get(src);
      const r = await sourceHost.invoke(src, 'detail', [sid]);
      const drama = normModuleItem(r?.drama || { sourceId: sid, title: sid }, src, meta?.name);
      const chapters = Array.isArray(r?.chapters) ? r.chapters : [];
      return sendJson(res, 200, { ok: true, source: src, source_name: meta?.name || src, drama, chapters });
    }

    if (p === '/sources/resolve' && req.method === 'POST') {
      if (!sourceHost) return sendJson(res, 503, { ok: false, error: '多源影视模块未初始化' });
      const body = await readJsonBody(req);
      const src = String(body.source || '').trim();
      const task = {
        dramaId: String(body.dramaId || ''),
        chapter: body.chapter || {},
        index: Number(body.index || 0),
      };
      const med = await sourceHost.invoke(src, 'resolveMedia', [task]);
      return sendJson(res, 200, normModuleMedia(med));
    }

    if (p === '/browse') {
      return sendJson(res, 200, await handleBrowse(q));
    }

    if (p === '/search') {
      return sendJson(res, 200, await handleSearch(q));
    }

    if (p === '/series') {
      return sendJson(res, 200, await handleSeries(q));
    }

    if (p === '/playinfo') {
      const vid = (q.get('vid') || '').trim();
      const sid = (q.get('sid') || '').trim();
      const quality = (q.get('quality') || 'auto').trim();
      if (!vid) return sendJson(res, 400, { ok: false, error: '缺少 vid' });
      const info = await resolvePlayInfo(vid, sid, quality, q.get('fresh') === '1');
      const encrypted = Boolean(getKeyBuffer(info));
      const hls = isHlsUrl(info.url);
      return sendJson(res, 200, {
        ok: true,
        vid,
        sid,
        encrypted,
        is_hls: hls,
        compatibility: /^\d+$/.test(sid) && needsCompatibility(info),
        codec: String(info.codec || ''),
        width: Number(info.width || 0) || 0,
        height: Number(info.height || 0) || 0,
        duration: Number(info.duration || 0) || 0,
        quality: String(info.definition || quality),
        direct_url: hls ? info.url : '',
        referer: String(info.referer || ''),
        user_agent: String(info.userAgent || ''),
        stream_mode: hls ? 'hls' : (encrypted ? 'decrypted_mp4' : 'proxy_mp4'),
      });
    }

    if (p === '/compat') return await serveCompatibility(res, q);

    if (p === '/stream') {
      const vid = (q.get('vid') || '').trim();
      const sid = (q.get('sid') || '').trim();
      const quality = (q.get('quality') || 'auto').trim();
      if (!vid) return sendJson(res, 400, { ok: false, error: '缺少 vid' });
      const prepared = await ensureDecryptedMp4(vid, sid, quality);
      if (prepared.decrypted) {
        return serveLocalMp4WithRange(req, res, prepared.filePath, prepared.size);
      }
      if (isHlsUrl(prepared.info.url)) {
        return sendJson(res, 400, { ok: false, error: '该片源为 HLS，请走 HLS 播放通道', direct_url: prepared.info.url });
      }
      return await proxyUnencryptedMp4(req, res, prepared.info);
    }

    if (p === '/prefetch') {
      const vid = (q.get('vid') || '').trim();
      const sid = (q.get('sid') || '').trim();
      const quality = (q.get('quality') || 'auto').trim();
      if (vid) {
        ensureDecryptedMp4(vid, sid, quality).catch(() => {});
      }
      return sendJson(res, 200, { ok: true, queued: Boolean(vid) });
    }

    if (p === '/comments') {
      const vid = (q.get('vid') || '').trim();
      const sid = (q.get('sid') || '').trim();
      if (!/^\d{6,30}$/.test(sid) || !/^\d{6,30}$/.test(vid)) {
        return sendJson(res, 200, { ok: true, items: [], notice: '仅红果来源支持公开剧评' });
      }
      const r = await fetchEpisodeComments({ seriesId: sid, episodeId: vid, limit: 30 });
      return sendJson(res, 200, { ok: true, items: r?.items || [], notice: r?.notice || '' });
    }

    if (p === '/danmaku') {
      const vid = (q.get('vid') || '').trim();
      const sid = (q.get('sid') || '').trim();
      if (!/^\d{6,30}$/.test(sid) || !/^\d{6,30}$/.test(vid)) {
        return sendJson(res, 200, { ok: true, items: [] });
      }
      const r = await fetchDanmaku({ seriesId: sid, vid, limit: 200 });
      return sendJson(res, 200, { ok: true, items: r?.items || [] });
    }

    sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    sendJson(res, 502, { ok: false, error: err?.message || String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[NovaNAS Drama API] Listening on http://${HOST}:${PORT}`);
});
