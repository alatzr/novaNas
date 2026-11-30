#!/usr/bin/env node
/**
 * Non-blocking host manager for the enabled GPL-3.0 source modules
 * (from skydeadpeng/hongguo-android-cast vendor/source-modules/).
 * Spawns isolated worker_threads with timeout & shared TTL cache.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const STANDARD_ORDER = [
  'ikanbot', 'hanxiaoquan', 'guipian',
  'lzzy', 'bfzy', 'ffzy', 'jszy', 'hnzy', 'modu', 'zy360',
];
const EXTENDED_ORDER = [
  'huangguoai', 'jinguoduanju', 'huangju',
  'yeguo', 'heitao', 'beabox', 'hanime1',
];
const ALL_ORDER = [...STANDARD_ORDER, ...EXTENDED_ORDER];

class SourceModuleHost {
  constructor(modulesDir, stateDir, proxyUrl = '') {
    this.modulesDir = modulesDir;
    this.stateDir = stateDir;
    this.proxyUrl = proxyUrl;
    this.workerPath = path.join(__dirname, 'source_module_worker.js');
    this.cache = {};
    this.manifests = new Map();
    this._loadManifests();
  }

  _loadManifests() {
    if (!fs.existsSync(this.modulesDir)) return;
    for (const id of ALL_ORDER) {
      const mPath = path.join(this.modulesDir, id, 'manifest.json');
      const jPath = path.join(this.modulesDir, id, 'main.js');
      if (!fs.existsSync(mPath) || !fs.existsSync(jPath)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
        const isExtended = EXTENDED_ORDER.includes(id) || Boolean(m.adult);
        this.manifests.set(id, {
          id,
          name: String(m.name || id),
          adult: isExtended,
          group: isExtended ? 'extended' : 'standard',
          capabilities: Array.isArray(m.capabilities) ? m.capabilities : [],
          hosts: Array.isArray(m.hosts) ? m.hosts : [],
          codePath: jPath,
        });
      } catch {}
    }
  }

  listSources(includeExtended = true) {
    const out = [];
    for (const id of ALL_ORDER) {
      const m = this.manifests.get(id);
      if (!m) continue;
      if (m.adult && !includeExtended) continue;
      out.push({
        id: m.id,
        name: m.name,
        adult: m.adult,
        group: m.group,
        capabilities: m.capabilities,
      });
    }
    return out;
  }

  _pruneCache() {
    const now = Date.now();
    const keys = Object.keys(this.cache);
    for (const k of keys) {
      if (this.cache[k]?.until > 0 && this.cache[k].until <= now) {
        delete this.cache[k];
      }
    }
    const rem = Object.keys(this.cache);
    if (rem.length > 200) {
      for (const k of rem.slice(0, rem.length - 160)) delete this.cache[k];
    }
  }

  invoke(sourceId, method, args = [], timeoutMs = 24000) {
    const meta = this.manifests.get(sourceId);
    if (!meta) return Promise.reject(new Error(`未知影视来源: ${sourceId}`));
    this._pruneCache();

    // Pass only this source's cache keys to worker
    const prefix = `${sourceId}:`;
    const subCache = {};
    for (const [k, v] of Object.entries(this.cache)) {
      if (k.startsWith(prefix)) subCache[k] = v;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const worker = new Worker(this.workerPath, {
        workerData: {
          sourceId,
          codePath: meta.codePath,
          method,
          args,
          stateDir: this.stateDir,
          proxyUrl: this.proxyUrl,
          cacheSnapshot: subCache,
        },
      });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.terminate().catch(() => {});
        reject(new Error(`来源 ${meta.name} 请求超时`));
      }, timeoutMs);

      worker.on('message', (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (msg?.cacheSnapshot && typeof msg.cacheSnapshot === 'object') {
          for (const [k, v] of Object.entries(msg.cacheSnapshot)) {
            if (k.startsWith(prefix)) this.cache[k] = v;
          }
        }
        if (msg?.ok) resolve(msg.result);
        else reject(new Error(msg?.error || `来源 ${meta.name} 执行失败`));
      });
      worker.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      worker.on('exit', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`来源 ${meta.name} 工作线程异常退出 (${code})`));
      });
    });
  }
}

module.exports = { SourceModuleHost, STANDARD_ORDER, EXTENDED_ORDER, ALL_ORDER };
