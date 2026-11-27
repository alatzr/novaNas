(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const RING_CIRC = 2 * Math.PI * 26; // 163.36
  const PAGE_TITLES = {
    home: "NovaNAS",
    files: "文件管理",
    media: "相册与影音",
    comics: "漫画书架",
    iptv: "电视直播",
    ai: "AI 助手",
    music: "私人音乐",
    games: "云游戏厅",
    ytdlp: "全网下载",
    bills: "账单统计",
    hot: "全网热榜",
    privacy: "网络隐私",
    pc: "我的电脑",
    connect: "电视与挂载",
    settings: "系统设置",
  };

  const ICON_GRID = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
  const ICON_LIST = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" stroke-linecap="round"/></svg>`;
  const ICON_MORE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>`;
  const ICON_PLAY_SM = `<svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>`;
  const ICON_PLAY_LG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;

  function svgFileIcon(cat, size = 22) {
    if (cat === "dir") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M3 7a2.5 2.5 0 0 1 2.5-2.5h3.7a2 2 0 0 1 1.4.58l1.32 1.34a2 2 0 0 0 1.41.58H18.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5V7z" fill="#3b82f6" fill-opacity="0.22" stroke="#60a5fa" stroke-width="1.6"/></svg>`;
    }
    if (cat === "video") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" fill="#f43f5e" fill-opacity="0.2" stroke="#fb7185" stroke-width="1.6"/><polygon points="10,8.5 16,12 10,15.5" fill="#fb7185"/></svg>`;
    }
    if (cat === "image") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" fill="#10b981" fill-opacity="0.18" stroke="#34d399" stroke-width="1.6"/><circle cx="8.5" cy="9" r="1.5" fill="#34d399"/><path d="M4 17l5-5 4 4 3-3 4 4" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    if (cat === "audio") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M9 18V6l11-2v12" stroke="#a78bfa" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="#a78bfa" fill-opacity="0.25" stroke="#a78bfa" stroke-width="1.6"/><circle cx="17.5" cy="16" r="2.5" fill="#a78bfa" fill-opacity="0.25" stroke="#a78bfa" stroke-width="1.6"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" fill="#94a3b8" fill-opacity="0.14" stroke="#94a3b8" stroke-width="1.6"/><path d="M14 3v5h5" stroke="#94a3b8" stroke-width="1.6"/></svg>`;
  }

  const state = {
    ip: location.hostname,
    activePage: "home",
    currentDir: "/",
    rawItems: [],
    viewItems: [],
    selected: new Set(),
    lastSelectedIndex: -1,
    clipboard: { mode: null, paths: [] },
    fileSearch: "",
    fileViewMode: "list",
    sortBy: "name",
    sortAsc: true,
    moveTargetDir: "/",
    movePendingPaths: [],
    mediaData: { videos: [], photos: [] },
    mediaTab: "all-video",
    mediaSearch: "",
    pollTimer: null,
    activeModalLink: "",
    previewList: [],
    previewIndex: -1,
    comicProvider: "pica", // 'pica' | 'jm' | 'mangadex' | 'venera:<key>'
    comicPage: 1,
    comicHasMore: false,
    comicCategory: "all",
    picaCategories: [],
    picaCatsLoaded: false,
    comicLoadingMore: false,
    comicTab: "popular",
    comicBooks: [],
    comicFavs: [],
    veneraSourcesLoaded: false,
    picaLoggedIn: false,
    comicDlTimer: null,
    comicDetail: null, // { source, id, title, cover, desc, tags, chapters, progress }
    reader: {
      open: false,
      mode: "strip", // 'strip' | 'page'
      chapterIndex: 0,
      pages: [],
      pageIndex: 0,
      tocReverse: (() => { try { return localStorage.getItem("novanas_ch_reverse") === "1"; } catch { return false; } })(),
    },
    iptv: {
      loaded: false,
      activeSource: "vbskycn_v4",
      customUrl: "",
      groups: [],
      channels: [],
      favorites: [],
      activeGroup: "ALL",
      currentChannel: null,
      lineIndex: 0,
      hls: null,
    },
  };

  function fmtBytes(n) {
    if (!n || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function fmtTime(ts) {
    if (!ts) return "--";
    const d = new Date(ts * 1000);
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtShortDate(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return d > 0 ? `${d}天 ${h}小时 ${m}分` : `${h}小时 ${m}分`;
  }

  function setRing(el, pct) {
    if (!el) return;
    const p = Math.max(0, Math.min(100, pct || 0));
    el.style.strokeDashoffset = String(RING_CIRC * (1 - p / 100));
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      ...opts,
    });
    if (res.status === 401 && url !== "/api/login") {
      showLogin();
      throw new Error("Unauthorized");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function showLogin() {
    clearInterval(state.pollTimer);
    $("#app-view").classList.add("hidden");
    $("#login-view").classList.remove("hidden");
    setTimeout(() => $("#login-password").focus(), 50);
  }

  const wpState = { list: [], albumPhotos: null, src: "builtin", mode: "random", fixed: "", current: "", naturalRatio: 0 };

  function updateWallpaperFit() {
    const el = $("#app-wallpaper");
    if (!el || !wpState.naturalRatio) return;
    const screenRatio = window.innerWidth / Math.max(1, window.innerHeight);
    // Portrait wallpaper on landscape desktop -> activate dual-layer ambient blurred backdrop + uncropped contain
    const mismatch = (wpState.naturalRatio < 0.92 && screenRatio > 1.2) || (wpState.naturalRatio > 1.35 && screenRatio < 0.72);
    el.classList.toggle("wp-ambient-fit", mismatch);
  }
  window.addEventListener("resize", updateWallpaperFit);

  function renderWallpaperUrl(url) {
    const el = $("#app-wallpaper");
    if (!el) return;
    if (!url) {
      el.style.backgroundImage = "";
      el.style.removeProperty("--wp-url");
      el.classList.remove("loaded", "wp-ambient-fit");
      document.body.classList.remove("has-wallpaper");
      wpState.current = "";
      wpState.naturalRatio = 0;
      return;
    }
    const img = new Image();
    img.onload = () => {
      wpState.naturalRatio = (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
      el.style.setProperty("--wp-url", `url("${url}")`);
      el.style.backgroundImage = `url("${url}")`;
      updateWallpaperFit();
      el.classList.add("loaded");
      document.body.classList.add("has-wallpaper");
      wpState.current = url;
    };
    img.src = url;
  }

  async function applyRandomWallpaper(forceRandom = false) {
    const el = $("#app-wallpaper");
    if (!el) return;
    try {
      const data = await api("/api/wallpapers");
      wpState.list = data.list || [];
      wpState.mode = data.mode || "random";
      wpState.fixed = data.fixed || "";
      syncWallpaperManagerUI();

      if (!forceRandom && wpState.mode === "none") {
        renderWallpaperUrl("");
        return;
      }
      if (!forceRandom && wpState.mode === "fixed" && wpState.fixed) {
        renderWallpaperUrl(wpState.fixed);
        return;
      }
      if (!wpState.list.length) return;
      let last = "";
      try { last = sessionStorage.getItem("novanas_last_wp") || wpState.current || ""; } catch {}
      const pool = wpState.list.length > 1 ? wpState.list.filter((u) => u !== last) : wpState.list;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      try { sessionStorage.setItem("novanas_last_wp", pick); } catch {}
      renderWallpaperUrl(pick);
    } catch { /* ignore */ }
  }

  async function syncWallpaperManagerUI() {
    const badge = $("#wp-mode-badge");
    const modeLabel = wpState.mode === "fixed" ? "固定壁纸" : (wpState.mode === "none" ? "纯净暗黑" : "刷新随机");
    if (badge) badge.textContent = modeLabel;
    $$("#wp-mode-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.wpmode === wpState.mode));
    $$("#wp-src-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.wpsrc === wpState.src));
    const grid = $("#wp-gallery");
    if (!grid) return;

    let items = [];
    if (wpState.src === "album") {
      if (wpState.albumPhotos === null) {
        grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px 0;text-align:center;">正在读取 NAS 相册...</div>`;
        try {
          const md = await api("/api/media");
          wpState.albumPhotos = (md.photos || []).slice(0, 120);
        } catch (_) {
          wpState.albumPhotos = [];
        }
      }
      items = (wpState.albumPhotos || []).map((p) => ({
        url: `/api/files/raw?path=${encodeURIComponent(p.path)}`,
        thumb: `/api/thumb?path=${encodeURIComponent(p.path)}`,
        isCustom: false,
      }));
      if (!items.length) {
        grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px 0;text-align:center;">NAS 相册暂无照片（上传图片到 /Photos 即可在这里选作壁纸）</div>`;
        return;
      }
    } else {
      items = wpState.list.map((u) => ({ url: u, thumb: u, isCustom: u.includes("/custom_") }));
      if (!items.length) {
        grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px 0;text-align:center;">暂无壁纸，点击「＋ 上传壁纸」添加</div>`;
        return;
      }
    }

    grid.innerHTML = items.map((it) => {
      const isFixed = wpState.mode === "fixed" && wpState.fixed === it.url;
      return `
        <div class="wp-card ${isFixed ? "active" : ""}" data-wp-url="${escapeHtml(it.url)}">
          <img src="${escapeHtml(it.thumb)}" alt="" loading="lazy" />
          <span class="wp-check">✓</span>
          ${it.isCustom ? `<button type="button" class="wp-del" data-wp-del="${escapeHtml(it.url)}" title="删除自定义壁纸">✕</button>` : ""}
        </div>
      `;
    }).join("");

    grid.querySelectorAll(".wp-card").forEach((card) => {
      card.addEventListener("click", async (ev) => {
        if (ev.target.closest(".wp-del")) return;
        const url = card.dataset.wpUrl;
        wpState.mode = "fixed";
        wpState.fixed = url;
        renderWallpaperUrl(url);
        syncWallpaperManagerUI();
        try {
          await api("/api/wallpapers/config", { method: "POST", body: JSON.stringify({ mode: "fixed", fixed: url }) });
          toast("已设为固定壁纸");
        } catch (err) { toast(err.message || "保存失败"); }
      });
    });

    grid.querySelectorAll(".wp-del").forEach((btn) => {
      btn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const url = btn.dataset.wpDel;
        try {
          await api("/api/wallpapers/delete", { method: "POST", body: JSON.stringify({ url }) });
          toast("已删除壁纸");
          await applyRandomWallpaper(false);
        } catch (err) { toast(err.message || "删除失败"); }
      });
    });
  }

  $$("#wp-src-tabs .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      wpState.src = btn.dataset.wpsrc || "builtin";
      syncWallpaperManagerUI();
    });
  });

  $$("#wp-mode-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = btn.dataset.wpmode || "random";
      wpState.mode = m;
      if (m === "fixed" && !wpState.fixed) {
        wpState.fixed = wpState.current || wpState.list[0] || "";
      }
      try {
        await api("/api/wallpapers/config", { method: "POST", body: JSON.stringify({ mode: wpState.mode, fixed: wpState.fixed }) });
        syncWallpaperManagerUI();
        if (m === "none") renderWallpaperUrl("");
        else if (m === "fixed" && wpState.fixed) renderWallpaperUrl(wpState.fixed);
        else await applyRandomWallpaper(true);
        toast(m === "fixed" ? "已锁定当前壁纸" : (m === "none" ? "已切换为纯净暗黑" : "已开启每次刷新随机换壁纸"));
      } catch (err) { toast(err.message || "切换失败"); }
    });
  });

  $("#btn-wp-shuffle")?.addEventListener("click", async () => {
    if (!wpState.list.length) await applyRandomWallpaper(true);
    else {
      const pool = wpState.list.length > 1 ? wpState.list.filter((u) => u !== wpState.current) : wpState.list;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      renderWallpaperUrl(pick);
      if (wpState.mode === "fixed") {
        wpState.fixed = pick;
        await api("/api/wallpapers/config", { method: "POST", body: JSON.stringify({ mode: "fixed", fixed: pick }) }).catch(() => {});
        syncWallpaperManagerUI();
      }
      toast("已切换一张新壁纸");
    }
  });

  $("#btn-wp-upload")?.addEventListener("click", () => $("#wp-upload-input")?.click());
  $("#wp-upload-input")?.addEventListener("change", async (e) => {
    const f = (e.target.files || [])[0];
    if (!f) return;
    toast("正在上传壁纸...");
    try {
      const r = await fetch(`/api/wallpapers/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "上传失败");
      await applyRandomWallpaper(false);
      toast("壁纸已上传并设为固定壁纸");
    } catch (err) {
      toast(err.message || "上传失败");
    }
    e.target.value = "";
  });

  function showApp() {
    $("#login-view").classList.add("hidden");
    $("#app-view").classList.remove("hidden");
    applyRandomWallpaper();
    refreshSystem();
    loadStorageBreakdown();
    loadNotes();
    if (typeof syncPinnedAppsFromServer === "function") syncPinnedAppsFromServer();
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(refreshSystem, 3000);
  }

  // ================= Native AI Agent Chat =================
  const aiState = {
    initialized: false,
    sessions: [],
    currentId: "",
    models: [],
    config: null,
    sending: false,
  };

  function renderSimpleMd(text) {
    const raw = String(text || "").replace(/\r\n/g, "\n");
    const codeBlocks = [];
    let s = raw.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const badge = lang ? `<div class="md-code-lang">${escapeHtml(lang)}</div>` : "";
      codeBlocks.push(`<div class="md-code-wrap">${badge}<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre></div>`);
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const fmtInline = (line) => {
      let x = escapeHtml(line);
      x = x.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      x = x.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      x = x.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
      x = x.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
      x = x.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return x;
    };

    const lines = s.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) { i++; continue; }

      if (/^\u0000CODEBLOCK_\d+\u0000$/.test(trimmed)) {
        out.push(trimmed);
        i++;
        continue;
      }

      // Headings # .. ####
      const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        out.push(`<h${lvl + 1} class="md-h md-h${lvl}">${fmtInline(hm[2])}</h${lvl + 1}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        out.push(`<hr class="md-hr" />`);
        i++;
        continue;
      }

      // GFM Table
      if (trimmed.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseCells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const headers = parseCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          rows.push(parseCells(lines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${fmtInline(h)}</th>`).join("")}</tr></thead>`;
        const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${fmtInline(r[ci] || "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
        out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Blockquote
      if (trimmed.startsWith(">")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(fmtInline(lines[i].trim().replace(/^>\s?/, "")));
          i++;
        }
        out.push(`<blockquote class="md-quote">${qLines.join("<br>")}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${fmtInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ul class="md-list">${items.join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${fmtInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ol class="md-list">${items.join("")}</ol>`);
        continue;
      }

      // Normal paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4})\s+/.test(lines[i].trim()) &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !lines[i].trim().startsWith(">") &&
        !/^\u0000CODEBLOCK_\d+\u0000$/.test(lines[i].trim()) &&
        !(lines[i].includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        pLines.push(fmtInline(lines[i]));
        i++;
      }
      if (pLines.length) out.push(`<p class="md-p">${pLines.join("<br>")}</p>`);
    }

    let html = out.join("");
    html = html.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || "");
    return html;
  }

  async function initAiPage() {
    if (!aiState.initialized) {
      aiState.initialized = true;
      await Promise.all([loadAiConfig(), loadAiSessions()]);
      fetchAiModels(false);
    } else {
      renderAiMessages();
    }
  }

  async function loadAiConfig() {
    try {
      const cfg = await api("/api/ai/config");
      aiState.config = cfg;
      const sel = $("#ai-model-select");
      if (sel && cfg.model && !Array.from(sel.options).some((o) => o.value === cfg.model)) {
        const opt = document.createElement("option");
        opt.value = cfg.model;
        opt.textContent = cfg.model;
        sel.appendChild(opt);
      }
      if (sel && cfg.model) sel.value = cfg.model;
    } catch {}
  }

  async function fetchAiModels(showToast = false) {
    try {
      const data = await api("/api/ai/models");
      const models = data.models || [];
      aiState.models = models;
      const sel = $("#ai-model-select");
      if (sel && models.length) {
        const cur = sel.value || aiState.config?.model || models[0];
        sel.innerHTML = models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
        if (models.includes(cur)) sel.value = cur;
      }
      if (showToast) toast(`已拉取 ${models.length} 个可用模型`);
      return models;
    } catch (e) {
      if (showToast) toast(`拉取模型失败：${e.message}`);
      return [];
    }
  }

  async function loadAiSessions() {
    try {
      const data = await api("/api/ai/sessions");
      aiState.sessions = data.sessions || [];
      if (!aiState.currentId && aiState.sessions.length) {
        aiState.currentId = aiState.sessions[0].id;
      }
      renderAiSessionSelect();
      renderAiMessages();
    } catch {}
  }

  function renderAiSessionSelect() {
    const visibleSessions = (aiState.sessions || []).filter((s) => s.id !== "bills_quick_session");
    const cur = visibleSessions.find((s) => s.id === aiState.currentId);
    const titleEl = $("#ai-current-title");
    if (titleEl) titleEl.textContent = cur ? (cur.title || "未命名对话") : "新对话";

    const listBox = $("#ai-history-list");
    if (listBox) {
      if (!visibleSessions.length) {
        listBox.innerHTML = `<div class="muted-text" style="padding:20px;text-align:center;">暂无历史对话</div>`;
      } else {
        listBox.innerHTML = visibleSessions.map((s) => `
          <div class="ai-hist-item ${s.id === aiState.currentId ? "active" : ""}" data-sid="${escapeHtml(s.id)}">
            <div class="ai-hist-main">
              <div class="ai-hist-title">${escapeHtml(s.title || "未命名对话")}</div>
              <div class="ai-hist-sub">${(s.messages || []).length} 条消息</div>
            </div>
            <button type="button" class="ai-hist-del ai-hist-rename" data-ren-sid="${escapeHtml(s.id)}" data-ren-title="${escapeHtml(s.title || "")}" title="重命名对话">✎</button>
            <button type="button" class="ai-hist-del" data-del-sid="${escapeHtml(s.id)}" title="删除对话">✕</button>
          </div>
        `).join("");
        listBox.querySelectorAll(".ai-hist-item").forEach((row) => {
          row.addEventListener("click", (ev) => {
            if (ev.target.closest(".ai-hist-del")) return;
            aiState.currentId = row.dataset.sid;
            $("#ai-history-modal")?.classList.add("hidden");
            renderAiSessionSelect();
            renderAiMessages();
          });
        });
        listBox.querySelectorAll(".ai-hist-rename").forEach((btn) => {
          btn.addEventListener("click", async (ev) => {
            ev.stopPropagation();
            const sid = btn.dataset.renSid;
            const oldTitle = btn.dataset.renTitle || "";
            const next = prompt("输入新的对话名称：", oldTitle);
            if (next === null) return;
            const title = next.trim().slice(0, 40);
            if (!title) return toast("名称不能为空");
            try {
              await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "rename", id: sid, title }) });
              const target = aiState.sessions.find((x) => x.id === sid);
              if (target) target.title = title;
              renderAiSessionSelect();
              toast("对话已重命名");
            } catch (err) { toast(err.message || "重命名失败"); }
          });
        });
        listBox.querySelectorAll(".ai-hist-del").forEach((btn) => {
          btn.addEventListener("click", async (ev) => {
            ev.stopPropagation();
            const sid = btn.dataset.delSid;
            try {
              await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "delete", id: sid }) });
              aiState.sessions = aiState.sessions.filter((x) => x.id !== sid);
              if (aiState.currentId === sid) {
                const next = aiState.sessions.find((x) => x.id !== "bills_quick_session");
                aiState.currentId = next ? next.id : "";
              }
              renderAiSessionSelect();
              renderAiMessages();
              toast("已删除对话");
            } catch (err) { toast(err.message || "删除失败"); }
          });
        });
      }
    }
  }

  function renderAiMessages() {
    const box = $("#ai-messages");
    if (!box) return;
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    const msgs = sess?.messages || [];
    if (!msgs.length) {
      box.innerHTML = `
        <div class="ai-welcome">
          <div class="ai-welcome-title">NovaNAS AI 管家</div>
          <div class="ai-welcome-sub">已接入你的专属 API，支持实时查看 NAS 硬件状态、搜文件、管磁力下载、读剪贴板与漫画库</div>
          <div class="ai-quick-prompts">
            <button type="button" class="ai-prompt-chip" data-prompt="帮我体检一下 NAS 当前的 CPU、内存、存储、电池温度和各项服务状态">📊 体检 NAS 状态</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我查看 qBittorrent 当前的下载进度和 DHT 连接状态">🧲 查看磁力下载</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我看看跨端剪贴板里最近有哪些内容，并简单总结一下">📋 总结剪贴板</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我看看 NAS 里目前有哪些电影和本地漫画">📁 查看电影与漫画</button>
          </div>
        </div>
      `;
      box.querySelectorAll(".ai-prompt-chip").forEach((b) => {
        b.onclick = () => sendAiMessage(b.dataset.prompt || "");
      });
      return;
    }
    box.innerHTML = "";
    for (const m of msgs) {
      const div = document.createElement("div");
      div.className = `ai-msg ${m.role === "user" ? "user" : "assistant"}`;
      const bubbleBody = m.thinking
        ? `<span class="ai-thinking">思考中...</span>`
        : (m.role === "user" ? escapeHtml(m.content || "").replace(/\n/g, "<br>") : renderSimpleMd(m.content || ""));
      div.innerHTML = `
        <div class="ai-bubble">${bubbleBody}</div>
        ${m.model && !m.thinking ? `<div class="ai-meta">${escapeHtml(m.model)}</div>` : ""}
      `;
      box.appendChild(div);
    }
    box.scrollTop = box.scrollHeight;
  }

  async function sendAiMessage(overrideText = "") {
    if (aiState.sending) return;
    const inp = $("#ai-input");
    const text = (overrideText || inp?.value || "").trim();
    if (!text) return;
    if (inp && !overrideText) {
      inp.value = "";
      inp.style.height = "";
    }
    if (!aiState.currentId) {
      aiState.currentId = `s_${Date.now()}`;
      aiState.sessions.unshift({ id: aiState.currentId, title: text.slice(0, 24), messages: [] });
      renderAiSessionSelect();
    }
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    if (sess) {
      sess.messages.push({ role: "user", content: text });
      sess.messages.push({ role: "assistant", content: "思考中...", thinking: true });
      renderAiMessages();
    }
    aiState.sending = true;
    const sendBtn = $("#ai-send-btn");
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = "思考中..."; }
    try {
      const model = $("#ai-model-select")?.value || aiState.config?.model || "";
      const resp = await fetch("/api/ai/chat/stream", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: aiState.currentId, message: text, model }),
      });
      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let sseBuf = "";
      let streamedText = "";
      let finalSession = null;

      const updateLiveBubble = () => {
        const box = $("#ai-messages");
        const lastBubble = box?.querySelector(".ai-msg.assistant:last-child .ai-bubble");
        if (lastBubble) {
          lastBubble.innerHTML = renderSimpleMd(streamedText);
          box.scrollTop = box.scrollHeight;
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        const parts = sseBuf.split("\n\n");
        sseBuf = parts.pop() || "";
        for (const block of parts) {
          const line = block.trim();
          if (!line.startsWith("data:")) continue;
          let ev = null;
          try { ev = JSON.parse(line.slice(5).trim()); } catch (_) { continue; }
          if (ev.type === "delta" && ev.text) {
            streamedText += ev.text;
            if (sess && sess.messages.length) {
              const lastMsg = sess.messages[sess.messages.length - 1];
              lastMsg.thinking = false;
              lastMsg.content = streamedText;
            }
            updateLiveBubble();
          } else if (ev.type === "done" && ev.session) {
            finalSession = ev.session;
          } else if (ev.type === "error") {
            throw new Error(ev.error || "流式输出异常");
          }
        }
      }

      if (finalSession) {
        const idx = aiState.sessions.findIndex((s) => s.id === finalSession.id);
        if (idx >= 0) aiState.sessions[idx] = finalSession;
        else aiState.sessions.unshift(finalSession);
        aiState.currentId = finalSession.id;
      }
      renderAiSessionSelect();
      renderAiMessages();
    } catch (e) {
      if (sess && sess.messages.length) {
        sess.messages[sess.messages.length - 1] = { role: "assistant", content: `请求失败：${e.message}` };
        renderAiMessages();
      }
      toast(e.message || "AI 请求失败");
    } finally {
      aiState.sending = false;
      if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "发送"; }
    }
  }

  $("#ai-chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendAiMessage();
  });
  $("#ai-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendAiMessage();
    }
  });
  $("#ai-session-select")?.addEventListener("change", (e) => {
    aiState.currentId = e.target.value;
    renderAiMessages();
  });
  $("#btn-ai-new")?.addEventListener("click", () => {
    aiState.currentId = `s_${Date.now()}`;
    aiState.sessions.unshift({ id: aiState.currentId, title: "新对话", messages: [] });
    renderAiSessionSelect();
    renderAiMessages();
    $("#ai-input")?.focus();
  });
  $("#btn-ai-del")?.addEventListener("click", async () => {
    if (!aiState.currentId) return;
    if (!confirm("确定删除当前对话记录吗？")) return;
    try {
      const res = await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "delete", id: aiState.currentId }) });
      aiState.sessions = res.sessions || [];
      aiState.currentId = aiState.sessions[0]?.id || "";
      renderAiSessionSelect();
      renderAiMessages();
    } catch (e) { toast(e.message); }
  });
  let editingProfileId = "";

  function fillAiProfileForm(p) {
    editingProfileId = p ? p.id : "";
    $("#ai-cfg-name").value = p ? (p.name || "") : "";
    $("#ai-cfg-baseurl").value = p ? (p.base_url || "") : "";
    $("#ai-cfg-key").value = "";
    $("#ai-cfg-key").placeholder = p && p.has_key ? `已保存 (${p.api_key_masked})，留空不改` : "输入 API Key (sk-...)";
    $("#ai-cfg-model").value = p ? (p.model || "") : "";
    $("#ai-cfg-proxy").checked = !!(p && p.use_proxy);
    $("#ai-cfg-status").textContent = "";
  }

  function renderAiProfileSelect() {
    const sel = $("#ai-cfg-profile-select");
    const c = aiState.config || {};
    const list = c.profiles || [];
    if (!sel) return;
    sel.innerHTML = list.map((p) => {
      const tag = p.id === c.active_profile ? " ★当前" : "";
      return `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}${tag}</option>`;
    }).join("");
    if (editingProfileId && list.some((p) => p.id === editingProfileId)) {
      sel.value = editingProfileId;
    } else if (c.active_profile) {
      sel.value = c.active_profile;
    }
  }

  $("#btn-ai-config")?.addEventListener("click", async () => {
    await loadAiConfig();
    const c = aiState.config || {};
    const list = c.profiles || [];
    const active = list.find((p) => p.id === c.active_profile) || list[0] || null;
    editingProfileId = active ? active.id : "";
    renderAiProfileSelect();
    fillAiProfileForm(active);
    $("#ai-cfg-prompt").value = c.system_prompt || "";
    $("#ai-cfg-tools").checked = c.enable_tools !== false;
    if ($("#ai-cfg-shell")) $("#ai-cfg-shell").checked = !!c.enable_shell;
    $("#ai-config-modal").classList.remove("hidden");
    syncNavGuard();
  });
  $("#ai-cfg-profile-select")?.addEventListener("change", (e) => {
    const pid = e.target.value;
    const p = (aiState.config?.profiles || []).find((x) => x.id === pid);
    if (p) fillAiProfileForm(p);
  });
  $("#btn-ai-add-profile")?.addEventListener("click", () => {
    fillAiProfileForm(null);
    $("#ai-cfg-status").textContent = "正在新建一套 API 配置，填完点下方「保存并启用」即可保留原配置";
    $("#ai-cfg-name")?.focus();
  });
  $("#btn-ai-del-profile")?.addEventListener("click", async () => {
    const list = aiState.config?.profiles || [];
    if (list.length <= 1) { toast("至少保留 1 套配置"); return; }
    if (!editingProfileId) return;
    const cur = list.find((x) => x.id === editingProfileId);
    if (!confirm(`确定删除配置「${cur?.name || editingProfileId}」吗？`)) return;
    try {
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "delete_profile", profile_id: editingProfileId }) });
      aiState.config = res.config || aiState.config;
      const next = (aiState.config.profiles || [])[0];
      editingProfileId = next ? next.id : "";
      renderAiProfileSelect();
      fillAiProfileForm(next);
      toast("已删除该配置");
      fetchAiModels(false);
    } catch (ex) { toast(ex.message); }
  });
  $("#ai-config-close")?.addEventListener("click", () => $("#ai-config-modal").classList.add("hidden"));
  $("#ai-config-modal")?.addEventListener("click", (e) => { if (e.target.id === "ai-config-modal") $("#ai-config-modal").classList.add("hidden"); });
  $("#btn-ai-fetch-models")?.addEventListener("click", async () => {
    const models = await fetchAiModels(true);
    if (models.length) {
      $("#ai-cfg-status").textContent = `可用模型（${models.length}）：${models.join("、")}`;
    }
  });
  $("#ai-config-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/ai/config", {
        method: "POST",
        body: JSON.stringify({
          action: "save_profile",
          profile_id: editingProfileId,
          name: $("#ai-cfg-name").value.trim(),
          base_url: $("#ai-cfg-baseurl").value.trim(),
          api_key: $("#ai-cfg-key").value.trim(),
          model: $("#ai-cfg-model").value.trim(),
          use_proxy: $("#ai-cfg-proxy").checked,
          set_active: true,
          system_prompt: $("#ai-cfg-prompt").value.trim(),
          enable_tools: $("#ai-cfg-tools").checked,
          enable_shell: !!$("#ai-cfg-shell")?.checked,
        }),
      });
      if (res.config) aiState.config = res.config;
      toast("已保存并切换到该 API 配置");
      $("#ai-config-modal").classList.add("hidden");
      await loadAiConfig();
      fetchAiModels(false);
    } catch (ex) { toast(ex.message); }
  });

  // --- Nanobot Sub-tabs: Chat / Memory / Skills / Cron ---
  async function loadAiMemory() {
    try {
      const d = await api("/api/ai/memory");
      if ($("#ai-memory-editor")) $("#ai-memory-editor").value = d.memory || "";
      if ($("#ai-history-log")) $("#ai-history-log").textContent = d.history || "暂无事件日志";
    } catch (e) { toast(e.message); }
  }

  async function loadAiSkills() {
    const box = $("#ai-skills-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/skills");
      const list = d.skills || [];
      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="muted-text">暂无技能，点击右上角「+ 新建技能」添加</div>`;
        return;
      }
      for (const s of list) {
        const card = document.createElement("div");
        card.className = "ai-item-card";
        card.innerHTML = `
          <div class="ai-item-head">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input type="checkbox" class="ai-skill-chk" ${s.enabled ? "checked" : ""} />
              <span class="ai-item-title">${escapeHtml(s.name)}</span>
              <span class="muted-text" style="font-size:11px;">(${escapeHtml(s.id)})</span>
            </label>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-soft ai-skill-edit">编辑</button>
              <button type="button" class="btn btn-xs btn-ghost ai-skill-del">删</button>
            </div>
          </div>
          <div class="ai-item-sub">${escapeHtml((s.content || "").slice(0, 160))}</div>
        `;
        card.querySelector(".ai-skill-chk").onchange = async (ev) => {
          await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "toggle", id: s.id, enabled: ev.target.checked }) });
          toast(ev.target.checked ? `已启用技能「${s.name}」` : `已停用技能「${s.name}」`);
        };
        card.querySelector(".ai-skill-edit").onclick = () => {
          $("#ai-skill-id").value = s.id;
          $("#ai-skill-name").value = s.name;
          $("#ai-skill-content").value = s.content;
          $("#ai-skill-form").classList.remove("hidden");
          $("#ai-skill-form").scrollIntoView({ behavior: "smooth" });
        };
        card.querySelector(".ai-skill-del").onclick = async () => {
          if (!confirm(`确定删除技能「${s.name}」吗？`)) return;
          await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "delete", id: s.id }) });
          loadAiSkills();
        };
        box.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }

  async function loadAiCrons() {
    const box = $("#ai-cron-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/cron");
      const list = d.crons || [];
      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="muted-text">暂无定时任务。你可以直接在这里新建，或在对话中让 Agent 帮你创建定时任务。</div>`;
        return;
      }
      for (const c of list) {
        const sched = c.daily_time ? `每天 ${c.daily_time}` : (c.interval_minutes >= 5 ? `每 ${c.interval_minutes} 分钟` : "仅手动触发");
        const lastStr = c.last_run ? new Date(c.last_run * 1000).toLocaleString() : "尚未运行";
        const card = document.createElement("div");
        card.className = "ai-item-card";
        card.innerHTML = `
          <div class="ai-item-head">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input type="checkbox" class="ai-cron-chk" ${c.enabled ? "checked" : ""} />
              <span class="ai-item-title">${escapeHtml(c.name)}</span>
              <span class="note-ttl">${escapeHtml(sched)}</span>
            </label>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary ai-cron-run">▶ 立即运行</button>
              <button type="button" class="btn btn-xs btn-ghost ai-cron-del">删</button>
            </div>
          </div>
          <div class="ai-item-sub">指令：${escapeHtml(c.prompt)}</div>
          <div class="muted-text" style="font-size:11px;">上次执行：${escapeHtml(lastStr)}</div>
          ${c.last_result ? `<div class="ai-item-sub" style="padding:6px 8px;border-radius:8px;background:rgba(0,0,0,0.28);">${escapeHtml(c.last_result)}</div>` : ""}
        `;
        card.querySelector(".ai-cron-chk").onchange = async (ev) => {
          await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "toggle", id: c.id, enabled: ev.target.checked }) });
        };
        card.querySelector(".ai-cron-run").onclick = async (ev) => {
          const b = ev.target;
          b.disabled = true; b.textContent = "执行中...";
          try {
            await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "run", id: c.id }) });
            toast(`定时任务「${c.name}」执行完成`);
            loadAiCrons();
          } catch (ex) { toast(ex.message); }
          finally { b.disabled = false; b.textContent = "▶ 立即运行"; }
        };
        card.querySelector(".ai-cron-del").onclick = async () => {
          if (!confirm(`确定删除定时任务「${c.name}」吗？`)) return;
          await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "delete", id: c.id }) });
          loadAiCrons();
        };
        box.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }

  $$(".ai-subtab").forEach((b) => {
    b.addEventListener("click", () => {
      const t = b.dataset.aiTab || "chat";
      $$(".ai-subtab").forEach((x) => x.classList.toggle("active", x === b));
      ["chat", "memory", "skills", "cron"].forEach((k) => {
        const el = $(`#ai-panel-${k}`);
        if (el) el.classList.toggle("hidden", k !== t);
      });
      if (t === "memory") loadAiMemory();
      if (t === "skills") loadAiSkills();
      if (t === "cron") loadAiCrons();
    });
  });

  $("#btn-ai-save-mem")?.addEventListener("click", async () => {
    try {
      await api("/api/ai/memory", { method: "POST", body: JSON.stringify({ memory: $("#ai-memory-editor").value }) });
      toast("长期记忆 MEMORY.md 已保存");
    } catch (e) { toast(e.message); }
  });
  $("#btn-ai-refresh-mem")?.addEventListener("click", loadAiMemory);

  $("#btn-ai-new-skill")?.addEventListener("click", () => {
    $("#ai-skill-id").value = "";
    $("#ai-skill-name").value = "";
    $("#ai-skill-content").value = "";
    $("#ai-skill-form").classList.remove("hidden");
  });
  $("#btn-ai-cancel-skill")?.addEventListener("click", () => $("#ai-skill-form").classList.add("hidden"));
  $("#ai-skill-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/ai/skills", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          id: $("#ai-skill-id").value,
          name: $("#ai-skill-name").value.trim(),
          content: $("#ai-skill-content").value,
          enabled: true,
        }),
      });
      $("#ai-skill-form").classList.add("hidden");
      toast("技能已保存并生效");
      loadAiSkills();
    } catch (ex) { toast(ex.message); }
  });

  $("#ai-cron-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/ai/cron", {
        method: "POST",
        body: JSON.stringify({
          action: "add",
          name: $("#ai-cron-name").value.trim(),
          daily_time: $("#ai-cron-time").value.trim(),
          interval_minutes: parseInt($("#ai-cron-interval").value || "0", 10) || 0,
          prompt: $("#ai-cron-prompt").value.trim(),
          enabled: true,
        }),
      });
      $("#ai-cron-name").value = "";
      $("#ai-cron-time").value = "";
      $("#ai-cron-interval").value = "";
      $("#ai-cron-prompt").value = "";
      toast("定时任务已创建");
      loadAiCrons();
    } catch (ex) { toast(ex.message); }
  });

  // ================= 1. Private Music Station & Persistent Mini Player =================
  const musicState = { tracks: [], filtered: [], idx: -1, lrc: [], playMode: "order", activePl: "", ncmLoggedIn: false };
  const ncmLikedSet = new Set();
  const SVG_HEART = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_REPEAT_ONE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><text x="12" y="15" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">1</text></svg>`;

  function syncStageLikeBtn() {
    const btn = $("#ym-btn-like");
    if (!btn) return;
    const cur = musicState.tracks[musicState.idx];
    const isNcm = cur && cur.source === "netease";
    btn.style.visibility = isNcm ? "visible" : "hidden";
    btn.classList.toggle("liked", !!(isNcm && ncmLikedSet.has(String(cur.ncm_id))));
  }

  async function toggleNcmLike(ncmId) {
    const sid = String(ncmId || "");
    if (!sid) return;
    const wantLike = !ncmLikedSet.has(sid);
    try {
      await api("/api/ncm/like", { method: "POST", body: JSON.stringify({ id: sid, like: wantLike }) });
      if (wantLike) ncmLikedSet.add(sid);
      else ncmLikedSet.delete(sid);
      syncStageLikeBtn();
      document.querySelectorAll(`.ym-row-like[data-like-id="${sid}"]`).forEach((b) => b.classList.toggle("liked", wantLike));
      toast(wantLike ? "❤️ 已添加到「我喜欢的音乐」" : "已从「我喜欢的音乐」移除");
    } catch (err) {
      toast(err.message || "红心操作失败");
    }
  }
  const gAudio = $("#global-audio");
  let ncmQrTimer = null;
  let ncmQrKey = "";

  const SVG_PLAY = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;
  const SVG_PAUSE = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  const SVG_PLAY_SM = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;
  const SVG_PAUSE_SM = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  const SVG_REPEAT = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
  const SVG_SHUFFLE = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`;

  function fmtAudioTime(sec) {
    if (!sec || !isFinite(sec)) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function syncPlayStateUI(isPlaying) {
    if ($("#ym-btn-play")) $("#ym-btn-play").innerHTML = isPlaying ? SVG_PAUSE : SVG_PLAY;
    if ($("#ym-dock-play")) $("#ym-dock-play").innerHTML = isPlaying ? SVG_PAUSE_SM : SVG_PLAY_SM;
    $("#ym-cover-wrap")?.classList.toggle("is-playing", !!isPlaying);
  }

  async function loadLocalPlaylist() {
    musicState.activePl = "local";
    if ($("#ym-list-title")) $("#ym-list-title").textContent = "本地音乐";
    $("#btn-music-upload")?.classList.remove("hidden");
    const box = $("#music-list");
    if (!box) return;
    try {
      const data = await api("/api/music/list");
      musicState.tracks = data.tracks || [];
      musicState.idx = -1;
      renderMusicList();
    } catch (e) { box.innerHTML = `<div class="muted-text" style="padding:20px;text-align:center;">加载失败：${escapeHtml(e.message)}</div>`; }
  }

  async function loadMusic() {
    await loadNcmStatus(true);
  }

  function renderMusicList() {
    const box = $("#music-list");
    if (!box) return;
    const q = musicState.activePl === "local" ? ($("#music-search")?.value || "").trim().toLowerCase() : "";
    musicState.filtered = musicState.tracks.filter((t) =>
      !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)
    );
    if ($("#ym-list-count")) $("#ym-list-count").textContent = `${musicState.filtered.length} 首`;
    if (!musicState.filtered.length) {
      box.innerHTML = musicState.activePl === "local"
        ? `<div class="empty-state" style="padding:40px 16px;">本地曲库为空 · 点「＋ 上传」或在网易云歌曲点 ⬇ 保存到 NAS</div>`
        : `<div class="empty-state" style="padding:40px 16px;">暂无歌曲 · 点上方歌单卡片，或在搜索框输入歌名按回车</div>`;
      return;
    }
    const curPath = musicState.tracks[musicState.idx]?.path || "";
    box.innerHTML = "";
    musicState.filtered.forEach((t, i) => {
      const isCur = t.path === curPath;
      const row = document.createElement("div");
      row.className = `ym-track ${isCur ? "playing" : ""}`;
      row.innerHTML = `
        <div class="ym-track-num">${isCur ? `<span class="ym-eq"><i></i><i></i><i></i></span>` : String(i + 1).padStart(2, "0")}</div>
        ${t.cover ? `<img class="ym-track-cover" src="${t.cover}" alt="" loading="lazy" />` : `<div class="ym-track-cover">🎵</div>`}
        <div class="ym-track-info">
          <div class="ym-track-title">
            <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.title)}</span>
            ${t.fee === 1 ? `<span class="ym-tag-vip">VIP</span>` : ""}
          </div>
          <div class="ym-track-sub">${escapeHtml(t.artist)}${t.album ? " · " + escapeHtml(t.album) : ""}${t.source !== "netease" && t.ext ? " · " + escapeHtml(t.ext) : ""}</div>
        </div>
        ${t.source === "netease" ? `<div class="ym-row-actions">
          <button class="ym-row-like ym-like-btn ${ncmLikedSet.has(String(t.ncm_id)) ? "liked" : ""}" data-like-id="${escapeHtml(t.ncm_id)}" title="红心收藏到「我喜欢的音乐」">${SVG_HEART}</button>
          <button class="ym-dl-btn" title="下载无损/高音质及歌词到 NAS /Music">⬇</button>
        </div>` : ""}
      `;
      row.onclick = (ev) => {
        if (ev.target.closest(".ym-dl-btn") || ev.target.closest(".ym-row-like")) return;
        const realIdx = musicState.tracks.findIndex((x) => x.path === t.path);
        if (realIdx >= 0) playMusicIndex(realIdx);
      };
      const likeBtn = row.querySelector(".ym-row-like");
      if (likeBtn) {
        likeBtn.onclick = (ev) => {
          ev.stopPropagation();
          toggleNcmLike(t.ncm_id);
        };
      }
      const dlBtn = row.querySelector(".ym-dl-btn");
      if (dlBtn) {
        dlBtn.onclick = async (ev) => {
          ev.stopPropagation();
          dlBtn.disabled = true;
          dlBtn.textContent = "…";
          try {
            const lvl = $("#ncm-quality")?.value || "exhigh";
            const r = await api("/api/ncm/download", {
              method: "POST",
              body: JSON.stringify({ id: t.ncm_id, level: lvl, title: t.title, artist: t.artist }),
            });
            toast(`已保存到 /Music/${r.filename}`);
            dlBtn.textContent = "✓";
          } catch (err) {
            toast(err.message || "下载失败");
            dlBtn.textContent = "⬇";
            dlBtn.disabled = false;
          }
        };
      }
      box.appendChild(row);
    });
  }

  const ncmPlayCache = new Map();
  const preloadAudio = new Audio();
  preloadAudio.preload = "auto";
  let playReqSeq = 0;

  async function fetchNcmPlayInfo(ncmId, lvl) {
    const key = `${ncmId}:${lvl}`;
    const hit = ncmPlayCache.get(key);
    if (hit && Date.now() - hit.ts < 8 * 60 * 1000) return hit.data;
    const data = await api(`/api/ncm/playinfo?id=${encodeURIComponent(ncmId)}&level=${encodeURIComponent(lvl)}`);
    ncmPlayCache.set(key, { ts: Date.now(), data });
    if (ncmPlayCache.size > 60) ncmPlayCache.clear();
    return data;
  }

  function prefetchNextTrack(curIdx) {
    if (!musicState.tracks.length || musicState.tracks.length < 2) return;
    const nextIdx = (curIdx + 1) % musicState.tracks.length;
    const nt = musicState.tracks[nextIdx];
    if (!nt || nt.source !== "netease") return;
    const lvl = $("#ncm-quality")?.value || "exhigh";
    fetchNcmPlayInfo(nt.ncm_id, lvl).then((d) => {
      if (d?.url && preloadAudio.src !== d.url) {
        preloadAudio.src = d.url;
        preloadAudio.load();
      }
    }).catch(() => {});
  }

  function renderLyricsLines(lines) {
    musicState.lrc = lines || [];
    const lrcBox = $("#music-lrc-box");
    if (!lrcBox) return;
    if (musicState.lrc.length) {
      lrcBox.innerHTML = musicState.lrc.map((l, i) => `<div class="lrc-line" data-li="${i}" data-t="${l.time}">${escapeHtml(l.text)}</div>`).join("");
      lrcBox.querySelectorAll(".lrc-line").forEach((el) => {
        el.addEventListener("click", () => {
          const tm = parseFloat(el.dataset.t || "0");
          if (gAudio && isFinite(tm)) { gAudio.currentTime = tm; gAudio.play().catch(() => {}); }
        });
      });
    } else {
      lrcBox.innerHTML = `<div class="ym-lrc-empty">纯音乐或暂无同步歌词</div>`;
    }
  }

  async function playMusicIndex(idx) {
    if (!musicState.tracks.length || !gAudio) return;
    idx = (idx + musicState.tracks.length) % musicState.tracks.length;
    musicState.idx = idx;
    const mySeq = ++playReqSeq;
    const t = musicState.tracks[idx];

    // Update UI immediately for zero-latency visual feedback
    syncPlayStateUI(true);
    syncStageLikeBtn();
    const mCov = $("#mini-m-cover");
    const nCov = $("#music-now-cover");
    const ph = $("#ym-cover-placeholder");
    const amb = $("#ym-ambient-bg");
    if (t.cover) {
      const hiCover = t.cover.replace("?param=200y200", "?param=500y500");
      if (mCov) { mCov.src = t.cover; mCov.classList.remove("hidden"); }
      if (nCov) { nCov.src = hiCover; nCov.classList.remove("hidden"); }
      if (ph) ph.classList.add("hidden");
      if (amb) { amb.style.backgroundImage = `url("${hiCover}")`; amb.classList.add("has-cover"); }
    } else {
      if (mCov) mCov.classList.add("hidden");
      if (nCov) nCov.classList.add("hidden");
      if (ph) ph.classList.remove("hidden");
      if (amb) { amb.style.backgroundImage = ""; amb.classList.remove("has-cover"); }
    }
    if ($("#music-now-title")) $("#music-now-title").textContent = t.title;
    if ($("#music-now-artist")) $("#music-now-artist").textContent = `${t.artist}${t.album ? " · " + t.album : ""}`;
    // Sync mobile bottom glass dock (keep hidden if full-screen player is currently open)
    if (!$("#ym-stage")?.classList.contains("mobile-open")) {
      $("#ym-mobile-dock")?.classList.remove("hidden");
    }
    if ($("#ym-dock-title")) $("#ym-dock-title").textContent = t.title;
    if ($("#ym-dock-sub")) $("#ym-dock-sub").textContent = t.artist || "正在播放";
    if (t.cover) {
      if ($("#ym-dock-cover")) { $("#ym-dock-cover").src = t.cover; $("#ym-dock-cover").classList.remove("hidden"); }
      $("#ym-dock-ph")?.classList.add("hidden");
    } else {
      $("#ym-dock-cover")?.classList.add("hidden");
      $("#ym-dock-ph")?.classList.remove("hidden");
    }
    renderMusicList();

    if (t.source === "netease") {
      const lvl = $("#ncm-quality")?.value || "exhigh";
      try {
        const info = await fetchNcmPlayInfo(t.ncm_id, lvl);
        if (mySeq !== playReqSeq) return;
        gAudio.onerror = () => {
          // Automatic fallback to NAS stream proxy if direct CDN fails
          gAudio.onerror = null;
          gAudio.src = `/api/ncm/stream?id=${encodeURIComponent(t.ncm_id)}&level=${encodeURIComponent(lvl)}`;
          gAudio.play().catch(() => {});
        };
        gAudio.src = info.url;
        gAudio.play().catch(() => {});
        renderLyricsLines(info.lines || []);
        prefetchNextTrack(idx);
      } catch (err) {
        if (mySeq !== playReqSeq) return;
        toast(err.message || "获取播放链接失败");
        syncPlayStateUI(false);
      }
      return;
    }

    gAudio.onerror = null;
    gAudio.src = `/api/files/raw?path=${encodeURIComponent(t.path)}`;
    gAudio.play().catch(() => {});
    if (t.lrc) {
      try {
        const d = await api(`/api/music/lrc?path=${encodeURIComponent(t.lrc)}`);
        if (mySeq === playReqSeq) renderLyricsLines(d.lines || []);
      } catch { renderLyricsLines([]); }
    } else {
      renderLyricsLines([]);
    }
  }

  function stepMusic(delta, fromEnded = false) {
    if (!musicState.tracks.length) return;
    if (fromEnded && musicState.playMode === "single") {
      playMusicIndex(musicState.idx);
      return;
    }
    if (musicState.playMode === "shuffle" && musicState.tracks.length > 1) {
      let next = Math.floor(Math.random() * musicState.tracks.length);
      if (next === musicState.idx) next = (next + 1) % musicState.tracks.length;
      playMusicIndex(next);
    } else {
      playMusicIndex(musicState.idx + delta);
    }
  }

  if (gAudio) {
    gAudio.addEventListener("play", () => syncPlayStateUI(true));
    gAudio.addEventListener("pause", () => syncPlayStateUI(false));
    gAudio.addEventListener("ended", () => stepMusic(1, true));
    gAudio.addEventListener("timeupdate", () => {
      if (gAudio.duration) {
        const ratio = gAudio.currentTime / gAudio.duration;
        if ($("#mini-m-seek")) $("#mini-m-seek").value = String(Math.round(ratio * 100));
        if ($("#ym-seek")) $("#ym-seek").value = String(Math.round(ratio * 1000));
        if ($("#ym-cur-time")) $("#ym-cur-time").textContent = fmtAudioTime(gAudio.currentTime);
        if ($("#ym-dur-time")) $("#ym-dur-time").textContent = fmtAudioTime(gAudio.duration);
      }
      if (musicState.lrc.length) {
        const ct = gAudio.currentTime;
        let activeIdx = -1;
        for (let i = 0; i < musicState.lrc.length; i++) {
          if (ct >= musicState.lrc[i].time) activeIdx = i;
          else break;
        }
        if (activeIdx >= 0) {
          if ($("#ym-dock-sub")) $("#ym-dock-sub").textContent = musicState.lrc[activeIdx].text;
          const prev = $("#music-lrc-box .lrc-line.active");
          const cur = $(`#music-lrc-box .lrc-line[data-li="${activeIdx}"]`);
          if (cur && cur !== prev) {
            if (prev) prev.classList.remove("active");
            cur.classList.add("active");
            const lrcBox = $("#music-lrc-box");
            if (lrcBox) {
              const targetTop = cur.offsetTop - lrcBox.clientHeight / 2 + cur.clientHeight / 2;
              lrcBox.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
            }
          }
        }
      }
    });
  }
  $("#mini-m-play")?.addEventListener("click", () => { if (gAudio) { if (gAudio.paused) gAudio.play(); else gAudio.pause(); } });
  $("#ym-btn-play")?.addEventListener("click", () => { if (gAudio) { if (gAudio.paused) gAudio.play(); else gAudio.pause(); } });
  $("#mini-m-prev")?.addEventListener("click", () => stepMusic(-1));
  $("#ym-btn-prev")?.addEventListener("click", () => stepMusic(-1));
  $("#mini-m-next")?.addEventListener("click", () => stepMusic(1));
  $("#ym-btn-next")?.addEventListener("click", () => stepMusic(1));
  $("#ym-btn-like")?.addEventListener("click", () => {
    const cur = musicState.tracks[musicState.idx];
    if (cur && cur.source === "netease") toggleNcmLike(cur.ncm_id);
  });
  const togglePlayMode = () => {
    const order = ["order", "shuffle", "single"];
    const next = order[(order.indexOf(musicState.playMode) + 1) % order.length];
    musicState.playMode = next;
    const icon = next === "shuffle" ? SVG_SHUFFLE : (next === "single" ? SVG_REPEAT_ONE : SVG_REPEAT);
    const label = next === "shuffle" ? "随机播放" : (next === "single" ? "单曲循环" : "顺序播放");
    const isSpecial = next !== "order";
    for (const sel of ["#ym-btn-mode", "#ym-dock-mode"]) {
      const btn = $(sel);
      if (btn) {
        btn.innerHTML = icon;
        btn.classList.toggle("mode-active", isSpecial);
        btn.title = `${label}（点击切换）`;
      }
    }
    toast(`已切换为：${label}`);
  };
  $("#mini-m-mode")?.addEventListener("click", togglePlayMode);
  $("#ym-btn-mode")?.addEventListener("click", togglePlayMode);
  $("#ym-dock-mode")?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePlayMode();
  });

  // Unified AI Settings Modal (Model/API + Memory + Skills + Cron)
  function openAiSettingsModal(tab = "model") {
    $("#ai-settings-modal")?.classList.remove("hidden");
    switchAiSettingsTab(tab);
    syncNavGuard();
  }
  function closeAiSettingsModal() {
    $("#ai-settings-modal")?.classList.add("hidden");
  }
  function switchAiSettingsTab(tab) {
    $$("#ai-settings-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.aisTab === tab));
    $$(".ais-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `ais-panel-${tab}`));
    if (tab === "memory") loadAiMemory();
    if (tab === "skills") loadAiSkills();
    if (tab === "cron") loadAiCrons();
  }
  $("#btn-ai-settings")?.addEventListener("click", () => openAiSettingsModal("model"));
  $("#btn-close-ai-settings")?.addEventListener("click", closeAiSettingsModal);
  const openAiHistoryModal = () => {
    renderAiSessionSelect();
    $("#ai-history-modal")?.classList.remove("hidden");
    syncNavGuard();
  };
  $("#btn-ai-history")?.addEventListener("click", openAiHistoryModal);
  $("#ai-current-title-btn")?.addEventListener("click", openAiHistoryModal);
  $("#btn-close-ai-history")?.addEventListener("click", () => $("#ai-history-modal")?.classList.add("hidden"));
  $("#ai-history-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-history-modal")) $("#ai-history-modal").classList.add("hidden");
  });
  $("#btn-ai-hist-new")?.addEventListener("click", () => {
    $("#ai-history-modal")?.classList.add("hidden");
    $("#btn-ai-new")?.click();
  });
  $("#ai-settings-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-settings-modal")) closeAiSettingsModal();
  });
  $$("#ai-settings-tabs .lt-tab").forEach((b) => {
    b.addEventListener("click", () => switchAiSettingsTab(b.dataset.aisTab || "model"));
  });

  // NAS Storage card -> open frosted-glass Storage Breakdown modal (close via backdrop / X / ESC / phone Back)
  function openStorageModal() {
    const m = $("#storage-modal");
    if (!m) return;
    m.classList.remove("hidden");
    loadStorageBreakdown();
    syncNavGuard();
  }
  function closeStorageModal() {
    $("#storage-modal")?.classList.add("hidden");
  }
  $("#card-nas-storage")?.addEventListener("click", openStorageModal);
  $(".mini-disk")?.addEventListener("click", openStorageModal);
  $("#btn-close-storage")?.addEventListener("click", closeStorageModal);
  $("#storage-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#storage-modal")) closeStorageModal();
  });

  // ============================================================
  // Floating Sidebar Collapse + Collapsible Groups + Home Pin/Filter + Ctrl+K Spotlight
  // ============================================================
  const SB_COLLAPSE_KEY = "novanas_sidebar_collapsed";
  const SB_GROUPS_KEY = "novanas_sidebar_groups";
  const PINNED_APPS_KEY = "novanas_pinned_apps";
  const DEFAULT_PINNED_APPS = ["files", "music", "ai", "media", "comics", "ytdlp", "bills", "hot"];

  // 1. Sidebar collapse-to-icon-rail
  const sidebarEl = $("#app-sidebar");
  if (sidebarEl && localStorage.getItem(SB_COLLAPSE_KEY) === "1") {
    sidebarEl.classList.add("collapsed");
  }
  $("#btn-sidebar-collapse")?.addEventListener("click", () => {
    if (!sidebarEl) return;
    const isCol = sidebarEl.classList.toggle("collapsed");
    localStorage.setItem(SB_COLLAPSE_KEY, isCol ? "1" : "0");
  });

  // 2. Sidebar collapsible groups
  let savedGroups = {};
  try { savedGroups = JSON.parse(localStorage.getItem(SB_GROUPS_KEY) || "{}"); } catch (_) {}
  $$(".nav-collapsible").forEach((grp) => {
    const gid = grp.dataset.group;
    if (gid && savedGroups[gid] === true) grp.classList.add("is-collapsed");
    grp.querySelector(".nav-group-toggle")?.addEventListener("click", () => {
      const col = grp.classList.toggle("is-collapsed");
      if (gid) {
        savedGroups[gid] = col;
        localStorage.setItem(SB_GROUPS_KEY, JSON.stringify(savedGroups));
      }
    });
  });

  // 3. Home Launchpad Pin & Category Filter (Synced to NovaNAS Server)
  let pinnedApps = [];
  let hasLocalPinned = false;
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_APPS_KEY) || "null");
    if (Array.isArray(raw)) {
      pinnedApps = raw;
      hasLocalPinned = true;
    } else {
      pinnedApps = [...DEFAULT_PINNED_APPS];
    }
  } catch (_) {
    pinnedApps = [...DEFAULT_PINNED_APPS];
  }
  let activeLauncherCat = "pinned";

  async function savePinnedAppsToServer() {
    try {
      await api("/api/ui/prefs", {
        method: "POST",
        body: JSON.stringify({ pinned_apps: pinnedApps }),
      });
    } catch (_) {}
  }

  async function syncPinnedAppsFromServer() {
    try {
      const res = await api("/api/ui/prefs");
      if (res && Array.isArray(res.pinned_apps)) {
        pinnedApps = res.pinned_apps;
        localStorage.setItem(PINNED_APPS_KEY, JSON.stringify(pinnedApps));
        applyLauncherFilter();
      } else if (hasLocalPinned) {
        // First migration: push existing browser favorites to NAS server
        await savePinnedAppsToServer();
      }
    } catch (_) {}
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !$("#app-view")?.classList.contains("hidden")) {
      syncPinnedAppsFromServer();
    }
  });

  function applyLauncherFilter() {
    const tiles = $$("#home-app-launcher .launch-tile");
    tiles.forEach((tile) => {
      const id = tile.dataset.appId || "";
      const cat = tile.dataset.cat || "";
      const isPinned = pinnedApps.includes(id);
      const pinBtn = tile.querySelector(".tile-pin-btn");
      if (pinBtn) {
        pinBtn.classList.toggle("pinned", isPinned);
        pinBtn.textContent = isPinned ? "★" : "☆";
        pinBtn.title = isPinned ? "取消置顶常用" : "置顶到常用";
      }
      let show = true;
      if (activeLauncherCat === "pinned") show = isPinned;
      else if (activeLauncherCat !== "all") show = (cat === activeLauncherCat);
      tile.classList.toggle("hidden", !show);
    });
  }

  $$("#home-app-launcher .launch-tile").forEach((tile) => {
    const id = tile.dataset.appId;
    if (!id || tile.querySelector(".tile-pin-btn")) return;
    const pin = document.createElement("span");
    pin.className = "tile-pin-btn";
    pin.setAttribute("role", "button");
    pin.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = pinnedApps.indexOf(id);
      if (idx >= 0) {
        pinnedApps.splice(idx, 1);
        toast("已取消常用置顶（已云同步）");
      } else {
        pinnedApps.push(id);
        toast("⭐ 已置顶到常用（已云同步）");
      }
      localStorage.setItem(PINNED_APPS_KEY, JSON.stringify(pinnedApps));
      applyLauncherFilter();
      savePinnedAppsToServer();
    });
    tile.appendChild(pin);
  });

  $$("#launcher-cats .lcat-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeLauncherCat = btn.dataset.lcat || "pinned";
      $$("#launcher-cats .lcat-pill").forEach((b) => b.classList.toggle("active", b === btn));
      applyLauncherFilter();
    });
  });
  applyLauncherFilter();

  // 4. Spotlight / Raycast Ctrl+K Command Palette
  const CMDK_ITEMS = [
    { name: "系统概览", desc: "主页状态与快捷入口", kw: "home zhuye gailan", nav: "home" },
    { name: "文件管理", desc: "上传、整理与多选操作", kw: "files wenjian", nav: "files" },
    { name: "私人音乐", desc: "网易云 VIP 与本地无损", kw: "music yinyue wangyiyun", nav: "music" },
    { name: "AI 助手", desc: "智能对话、自动记账与控 NAS", kw: "ai chat zhushou", nav: "ai" },
    { name: "相册与影音", desc: "照片墙与电影在线播", kw: "media photo video xiangce dianying", nav: "media" },
    { name: "漫画书架", desc: "本地 CBZ 与 67+ 漫画源", kw: "comics manhua pica", nav: "comics" },
    { name: "电视直播", desc: "央视 / 卫视高清 IPTV", kw: "iptv tv dianshi zhibo", nav: "iptv" },
    { name: "云游戏厅", desc: "GBA / NES / SFC 云存档", kw: "games youxi moniqi", nav: "games" },
    { name: "全网下载", desc: "抖音 / B站 / X / YouTube", kw: "ytdlp download xiazai douyin bilibili", nav: "ytdlp" },
    { name: "账单统计", desc: "AI 自动记账与收支分析", kw: "bills zhangdan jizhang", nav: "bills" },
    { name: "全网热榜", desc: "B站 / 微博 / 抖音 / GitHub", kw: "hot rebang resou", nav: "hot" },
    { name: "网络隐私", desc: "蹭网检测 / 测速 / 密码箱 & 2FA", kw: "privacy lan speed vault mima", nav: "privacy" },
    { name: "我的电脑", desc: "Fedora 远控 / 电源 / 音量 / 终端", kw: "pc computer diannao fedora yuancheng", nav: "pc" },
    { name: "电视与挂载 / 远程开机", desc: "DLNA / WebDAV / WOL", kw: "connect dlna wol kaiji", nav: "connect" },
    { name: "系统设置", desc: "服务运维、主题壁纸与配置", kw: "settings shezhi", nav: "settings" },
    { name: "磁力下载 (qBittorrent)", desc: "打开外部 qBittorrent", kw: "qb qbittorrent cili bt", linkId: "link-qb" },
    { name: "网盘聚合 (OpenList)", desc: "打开外部 OpenList", kw: "openlist alist wangpan", linkId: "link-openlist" },
  ];
  let cmdkSel = 0;
  let cmdkFiltered = [];

  function runCmdkItem(it) {
    if (!it) return;
    closeCmdk();
    if (it.nav) switchPage(it.nav);
    else if (it.linkId) {
      const a = document.getElementById(it.linkId);
      if (!a || !a.href || a.href === "#") return;
      if (it.linkId === "link-qb" && !guardExternalService("qbittorrent", "磁力下载 (qBittorrent)", a.href)) return;
      if (it.linkId === "link-openlist" && !guardExternalService("openlist", "网盘聚合 (OpenList)", a.href)) return;
      window.open(a.href, "_blank", "noopener");
    }
  }

  // ============================================================
  // 我的电脑 (Fedora 44 远程控制中心)
  // ============================================================
  function setPcMeter(valId, barId, pct) {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const valEl = $(valId);
    const barEl = $(barId);
    if (valEl) valEl.textContent = `${p}%`;
    if (barEl) {
      barEl.style.width = `${p}%`;
      barEl.className = "pc-metric-fill" + (p >= 85 ? " high" : p >= 65 ? " warn" : "");
    }
  }

  function syncPcVolumeUI(level, muted) {
    const lvl = Math.max(0, Math.min(100, Math.round(Number(level) || 0)));
    const slider = $("#pc-vol-slider");
    const label = $("#pc-vol-label");
    const muteBtn = $("#btn-pc-mute");
    if (slider) {
      slider.value = String(lvl);
      slider.style.setProperty("--vol-pct", `${lvl}%`);
    }
    if (label) label.textContent = muted ? `已静音 · ${lvl}%` : `${lvl}%`;
    if (muteBtn) {
      muteBtn.textContent = muted ? "取消静音" : "静音";
      muteBtn.classList.toggle("muted", !!muted);
    }
  }

  async function loadPcStatus() {
    const badge = $("#pc-online-badge");
    const dot = $("#pc-icon-dot");
    const sub = $("#pc-os-sub");
    const refBtn = $("#btn-pc-refresh");
    if (badge) { badge.textContent = "检测中..."; badge.className = "pc-status-pill"; }
    if (refBtn) refBtn.classList.add("spinning");
    try {
      const d = await api("/api/pc/status");
      if (d.online) {
        if (badge) { badge.textContent = "在线"; badge.className = "pc-status-pill on"; }
        if (dot) dot.className = "pc-icon-dot on";
        if (sub) sub.textContent = `${d.hostname || "PC"} · ${d.os || ""} · 已运行 ${fmtUptime(d.uptime || 0)}`;
        setPcMeter("#pc-kpi-cpu", "#pc-bar-cpu", d.cpu);
        setPcMeter("#pc-kpi-mem", "#pc-bar-mem", d.memory?.percent);
        if ($("#pc-kpi-mem-sub")) $("#pc-kpi-mem-sub").textContent = `${fmtBytes(d.memory?.used || 0)} / ${fmtBytes(d.memory?.total || 0)}`;
        setPcMeter("#pc-kpi-disk", "#pc-bar-disk", d.disk?.percent);
        if ($("#pc-kpi-disk-sub")) $("#pc-kpi-disk-sub").textContent = `可用 ${fmtBytes(d.disk?.free || 0)}`;
        if (d.volume) syncPcVolumeUI(d.volume.level ?? 50, !!d.volume.muted);
      } else {
        if (badge) { badge.textContent = "离线"; badge.className = "pc-status-pill off"; }
        if (dot) dot.className = "pc-icon-dot off";
        if (sub) sub.textContent = d.error || "电脑离线或已休眠（可点击 WOL 远程开机）";
      }
    } catch (err) {
      if (badge) { badge.textContent = "离线"; badge.className = "pc-status-pill off"; }
      if (dot) dot.className = "pc-icon-dot off";
      if (sub) sub.textContent = err.message || "检测失败";
    } finally {
      if (refBtn) refBtn.classList.remove("spinning");
    }
  }

  $("#btn-pc-refresh")?.addEventListener("click", loadPcStatus);
  $("#btn-pc-wol")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "wol" }) });
      toast(r.message || "已发送 WOL 唤醒包");
    } catch (err) { toast(err.message || "唤醒失败"); }
  });

  $$("[data-pc-power]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.pcPower;
      const mins = Number(btn.dataset.mins || 0);
      const label = btn.textContent.trim();
      if ((act === "reboot" || (act === "shutdown" && mins === 0) || act === "suspend") && !confirm(`确定执行「${label}」吗？`)) {
        return;
      }
      try {
        const r = await api("/api/pc/action", {
          method: "POST",
          body: JSON.stringify({ type: "power", params: { action: act, minutes: mins } }),
        });
        toast(r.message || "指令已发送");
      } catch (err) { toast(err.message || "操作失败"); }
    });
  });

  $("#pc-vol-slider")?.addEventListener("input", (e) => {
    const lvl = Number(e.target.value || 0);
    e.target.style.setProperty("--vol-pct", `${lvl}%`);
    if ($("#pc-vol-label")) $("#pc-vol-label").textContent = `${lvl}%`;
  });
  $("#pc-vol-slider")?.addEventListener("change", async (e) => {
    const lvl = Number(e.target.value || 0);
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "volume", params: { level: lvl } }) });
      if (r.volume) syncPcVolumeUI(r.volume.level, !!r.volume.muted);
    } catch (err) { toast(err.message || "调音量失败"); }
  });
  $("#btn-pc-mute")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "volume", params: { mute: "toggle" } }) });
      if (r.volume) syncPcVolumeUI(r.volume.level, !!r.volume.muted);
    } catch (err) { toast(err.message || "静音切换失败"); }
  });

  // Service-stopped warning modal (intercepts clicks on stopped services like qBittorrent / OpenList)
  let pendingSvcGuard = null;
  function guardExternalService(svcKey, displayName, targetUrl) {
    if (state.services && state.services[svcKey]) return true;
    pendingSvcGuard = { svcKey, displayName, targetUrl };
    if ($("#svc-warn-title")) $("#svc-warn-title").textContent = `${displayName} 未启动`;
    if ($("#svc-warn-desc")) {
      $("#svc-warn-desc").textContent = `当前「${displayName}」后台服务处于停止状态，直接跳转会无法访问。你可以一键启动该服务后自动打开，或前往系统设置手动管理。`;
    }
    const startBtn = $("#btn-svc-warn-start");
    if (startBtn) { startBtn.disabled = false; startBtn.textContent = "一键启动并打开"; }
    $("#svc-warn-modal")?.classList.remove("hidden");
    syncNavGuard();
    return false;
  }
  function closeSvcWarnModal() {
    $("#svc-warn-modal")?.classList.add("hidden");
    pendingSvcGuard = null;
  }
  $("#btn-close-svc-warn")?.addEventListener("click", closeSvcWarnModal);
  $("#btn-svc-warn-cancel")?.addEventListener("click", closeSvcWarnModal);
  $("#svc-warn-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#svc-warn-modal")) closeSvcWarnModal();
  });
  $("#btn-svc-warn-settings")?.addEventListener("click", () => {
    closeSvcWarnModal();
    switchPage("settings");
    const svcDet = document.querySelector("#page-settings details:has(#svc-summary-pill)");
    if (svcDet) svcDet.open = true;
  });
  $("#btn-svc-warn-start")?.addEventListener("click", async () => {
    if (!pendingSvcGuard) return;
    const { svcKey, displayName, targetUrl } = pendingSvcGuard;
    const btn = $("#btn-svc-warn-start");
    if (btn) { btn.disabled = true; btn.textContent = "正在启动服务..."; }
    try {
      await api("/api/service", { method: "POST", body: JSON.stringify({ service: svcKey, action: "start" }) });
      await new Promise((r) => setTimeout(r, 1400));
      await refreshSystem();
      closeSvcWarnModal();
      toast(`${displayName} 已启动`);
      if (targetUrl && targetUrl !== "#") window.open(targetUrl, "_blank", "noopener");
    } catch (err) {
      toast(`启动失败：${err.message || ""}`);
      if (btn) { btn.disabled = false; btn.textContent = "一键启动并打开"; }
    }
  });
  [
    ["#link-qb", "qbittorrent", "磁力下载 (qBittorrent)"],
    ["#side-link-qb", "qbittorrent", "磁力下载 (qBittorrent)"],
    ["#link-openlist", "openlist", "网盘聚合 (OpenList)"],
    ["#side-link-openlist", "openlist", "网盘聚合 (OpenList)"],
  ].forEach(([sel, svcKey, displayName]) => {
    $(sel)?.addEventListener("click", (e) => {
      const a = e.currentTarget;
      if (!guardExternalService(svcKey, displayName, a.href)) {
        e.preventDefault();
      }
    });
  });

  function renderCmdkList() {
    const box = $("#cmdk-list");
    if (!box) return;
    const q = ($("#cmdk-input")?.value || "").trim().toLowerCase();
    cmdkFiltered = CMDK_ITEMS.filter((it) => !q || `${it.name} ${it.desc} ${it.kw}`.toLowerCase().includes(q));
    if (cmdkSel >= cmdkFiltered.length) cmdkSel = 0;
    if (!cmdkFiltered.length) {
      box.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">未找到匹配应用</div>`;
      return;
    }
    box.innerHTML = cmdkFiltered.map((it, idx) => `
      <button type="button" class="cmdk-item ${idx === cmdkSel ? "active" : ""}" data-ci="${idx}">
        <span><b>${escapeHtml(it.name)}</b></span>
        <span class="cmdk-item-desc">${escapeHtml(it.desc)}</span>
      </button>
    `).join("");
    box.querySelectorAll(".cmdk-item").forEach((el) => {
      el.addEventListener("click", () => runCmdkItem(cmdkFiltered[Number(el.dataset.ci)]));
    });
  }

  function openCmdk() {
    const m = $("#cmdk-modal");
    if (!m) return;
    m.classList.remove("hidden");
    const inp = $("#cmdk-input");
    if (inp) { inp.value = ""; setTimeout(() => inp.focus(), 30); }
    cmdkSel = 0;
    renderCmdkList();
    syncNavGuard();
  }

  function closeCmdk() {
    $("#cmdk-modal")?.classList.add("hidden");
  }

  $("#btn-side-cmdk")?.addEventListener("click", openCmdk);
  $("#btn-home-cmdk")?.addEventListener("click", openCmdk);
  $("#cmdk-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#cmdk-modal")) closeCmdk();
  });
  $("#cmdk-input")?.addEventListener("input", () => { cmdkSel = 0; renderCmdkList(); });
  $("#cmdk-input")?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); cmdkSel = (cmdkSel + 1) % Math.max(1, cmdkFiltered.length); renderCmdkList(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cmdkSel = (cmdkSel - 1 + Math.max(1, cmdkFiltered.length)) % Math.max(1, cmdkFiltered.length); renderCmdkList(); }
    else if (e.key === "Enter") { e.preventDefault(); runCmdkItem(cmdkFiltered[cmdkSel]); }
    else if (e.key === "Escape") { e.preventDefault(); closeCmdk(); }
  });
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if ($("#cmdk-modal")?.classList.contains("hidden")) openCmdk();
      else closeCmdk();
    }
  });

  // Mobile Dock & Full-Screen Sheet Interactions (hide dock while full-screen player is open)
  function setMobileStageOpen(open) {
    const st = $("#ym-stage");
    const dock = $("#ym-mobile-dock");
    if (open) {
      st?.classList.add("mobile-open");
      dock?.classList.add("hidden");
      syncNavGuard();
    } else {
      st?.classList.remove("mobile-open", "lyrics-expanded");
      if (musicState.idx >= 0) dock?.classList.remove("hidden");
    }
  }
  $("#ym-mobile-dock")?.addEventListener("click", (e) => {
    if (e.target.closest(".ym-dock-btn")) return;
    setMobileStageOpen(true);
  });
  $("#ym-dock-play")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (gAudio) { if (gAudio.paused) gAudio.play(); else gAudio.pause(); }
  });
  $("#ym-dock-next")?.addEventListener("click", (e) => {
    e.stopPropagation();
    stepMusic(1);
  });
  $("#ym-mobile-close")?.addEventListener("click", () => setMobileStageOpen(false));
  const toggleMobileLyrics = () => {
    if (window.innerWidth <= 900) $("#ym-stage")?.classList.toggle("lyrics-expanded");
  };
  $("#ym-mobile-lrc-toggle")?.addEventListener("click", toggleMobileLyrics);
  $("#ym-cover-wrap")?.addEventListener("click", toggleMobileLyrics);
  $("#ym-seek")?.addEventListener("input", (e) => {
    if (gAudio && gAudio.duration) gAudio.currentTime = (Number(e.target.value) / 1000) * gAudio.duration;
  });
  $("#mini-m-close")?.addEventListener("click", () => {
    if (gAudio) { gAudio.pause(); gAudio.src = ""; }
    $("#music-mini-bar")?.classList.add("hidden");
  });
  $("#mini-m-jump")?.addEventListener("click", () => switchPage("music"));
  $("#mini-m-seek")?.addEventListener("input", (e) => {
    if (gAudio && gAudio.duration) gAudio.currentTime = (Number(e.target.value) / 100) * gAudio.duration;
  });
  $("#music-search")?.addEventListener("input", () => {
    if (musicState.activePl === "local") renderMusicList();
  });
  $("#music-search")?.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      const q = ($("#music-search")?.value || "").trim();
      if (!q) return;
      e.preventDefault();
      musicState.activePl = "search";
      $("#btn-music-upload")?.classList.add("hidden");
      if ($("#ym-list-title")) $("#ym-list-title").textContent = `🔍 搜索「${q}」`;
      const box = $("#music-list");
      if (box) box.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">正在网易云搜索「${escapeHtml(q)}」...</div>`;
      try {
        const d = await api(`/api/ncm/search?q=${encodeURIComponent(q)}`);
        musicState.tracks = d.tracks || [];
        musicState.idx = -1;
        renderMusicList();
      } catch (err) { toast(err.message || "搜索失败"); }
    }
  });
  $("#btn-music-refresh")?.addEventListener("click", loadMusic);

  // ---- 网易云音乐 VIP 接入逻辑 ----
  function stopNcmQrPoll() {
    if (ncmQrTimer) { clearInterval(ncmQrTimer); ncmQrTimer = null; }
  }

  async function startNcmQrLogin() {
    stopNcmQrPoll();
    const box = $("#ncm-qr-box");
    const img = $("#ncm-qr-img");
    const stEl = $("#ncm-qr-status");
    if (box) box.classList.remove("hidden");
    if (stEl) stEl.textContent = "正在生成登录二维码...";
    try {
      const q = await api("/api/ncm/qr/create");
      ncmQrKey = q.key;
      if (img) img.src = q.qrimg;
      if (stEl) stEl.textContent = "请用手机「网易云音乐 App」扫描二维码...";
      ncmQrTimer = setInterval(async () => {
        try {
          const chk = await api(`/api/ncm/qr/check?key=${encodeURIComponent(ncmQrKey)}&t=${Date.now()}`, { cache: "no-store" });
          if (chk.code === 800) {
            if (stEl) stEl.textContent = "二维码已过期，请点击「刷新二维码」";
            stopNcmQrPoll();
          } else if (chk.code === 801) {
            if (stEl) stEl.textContent = "等待扫码...";
          } else if (chk.code === 802) {
            if (stEl) stEl.textContent = "✅ 已扫码，请在手机上点击「确认登录」...";
          } else if (chk.code === 803) {
            stopNcmQrPoll();
            if (box) box.classList.add("hidden");
            toast("网易云 VIP 账号登录成功！");
            loadNcmStatus(true);
          }
        } catch (_) {}
      }, 2500);
    } catch (err) {
      if (stEl) stEl.textContent = "生成二维码失败：" + (err.message || "");
    }
  }

  async function renderUnifiedShelf(ncmPlaylists = []) {
    const shelf = $("#ym-playlist-shelf");
    const wrap = $("#ym-shelf-wrap");
    if (!shelf || !wrap) return;
    wrap.classList.remove("hidden");
    const todayDay = new Date().getDate();
    const localCard = `
      <div class="ym-pl-card ${musicState.activePl === "local" ? "active" : ""}" data-pl-id="local">
        <div class="ym-pl-thumb ym-pl-local">
          <div>📁</div>
          <span>本地音乐</span>
        </div>
        <div class="ym-pl-name">本地音乐</div>
      </div>
    `;
    const dailyCard = musicState.ncmLoggedIn ? `
      <div class="ym-pl-card ${musicState.activePl === "daily" ? "active" : ""}" data-pl-id="daily">
        <div class="ym-pl-thumb ym-pl-daily">
          <div>${todayDay}</div>
          <span>每日推荐</span>
        </div>
        <div class="ym-pl-name">✨ 每日推荐</div>
      </div>
    ` : "";
    const plCards = ncmPlaylists.map((p) => `
      <div class="ym-pl-card ${musicState.activePl === p.id ? "active" : ""}" data-pl-id="${escapeHtml(p.id)}" data-pl-name="${escapeHtml(p.name)}">
        <div class="ym-pl-thumb">
          ${p.cover ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" />` : "🎵"}
          <span class="ym-pl-cnt">${p.count}首</span>
        </div>
        <div class="ym-pl-name">${escapeHtml(p.name)}</div>
      </div>
    `).join("");

    shelf.innerHTML = localCard + dailyCard + plCards;

    shelf.querySelectorAll(".ym-pl-card").forEach((card) => {
      card.addEventListener("click", async () => {
        const pid = card.dataset.plId;
        musicState.activePl = pid;
        shelf.querySelectorAll(".ym-pl-card").forEach((c) => c.classList.toggle("active", c.dataset.plId === pid));
        if (pid === "local") {
          await loadLocalPlaylist();
        } else if (pid === "daily") {
          await loadNcmDaily();
        } else {
          $("#btn-music-upload")?.classList.add("hidden");
          if ($("#ym-list-title")) $("#ym-list-title").textContent = card.dataset.plName || "歌单";
          const box = $("#music-list");
          if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">正在加载歌单...</div>`;
          try {
            const r = await api(`/api/ncm/playlist?id=${encodeURIComponent(pid)}`);
            musicState.tracks = r.tracks || [];
            musicState.idx = -1;
            renderMusicList();
          } catch (err) { toast(err.message || "加载歌单失败"); }
        }
      });
    });
  }

  async function loadNcmPlaylists() {
    try {
      const d = await api("/api/ncm/playlists");
      await renderUnifiedShelf(d.playlists || []);
    } catch (_) {
      await renderUnifiedShelf([]);
    }
  }

  async function loadNcmDaily() {
    musicState.activePl = "daily";
    $("#btn-music-upload")?.classList.add("hidden");
    if ($("#ym-list-title")) $("#ym-list-title").textContent = "✨ 每日推荐";
    const box = $("#music-list");
    if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">正在加载网易云每日推荐...</div>`;
    try {
      const d = await api("/api/ncm/daily");
      musicState.tracks = d.tracks || [];
      musicState.idx = -1;
      renderMusicList();
    } catch (err) {
      if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">${escapeHtml(err.message || "加载失败")}</div>`;
    }
  }

  async function loadNcmStatus(autoLoadTracks = false) {
    const box = $("#ncm-account-box");
    if (!box) return;
    try {
      const st = await api("/api/ncm/status");
      musicState.ncmLoggedIn = !!(st.service_up && st.logged_in);
      if (!st.service_up) {
        box.innerHTML = `<span class="lt-pill lt-pill-warn">离线</span>`;
        await renderUnifiedShelf([]);
        if (autoLoadTracks && !musicState.tracks.length) await loadLocalPlaylist();
        return;
      }
      if (st.logged_in) {
        box.innerHTML = `
          <div class="ym-user-chip">
            ${st.avatar ? `<img src="${escapeHtml(st.avatar)}" alt="" />` : ""}
            <span>${escapeHtml(st.nickname)}</span>
          </div>
          <button id="btn-ncm-logout" class="ym-pill-btn ym-pill-ghost" style="height:28px;padding:0 9px;font-size:11.5px;">退出</button>
        `;
        $("#btn-ncm-logout")?.addEventListener("click", async () => {
          await api("/api/ncm/cookie", { method: "POST", body: JSON.stringify({ cookie: "" }) });
          toast("已退出网易云账号");
          musicState.ncmLoggedIn = false;
          musicState.activePl = "local";
          loadNcmStatus(true);
        });
        if (!musicState.activePl) musicState.activePl = "daily";
        await loadNcmPlaylists();
        api("/api/ncm/likelist").then((ll) => {
          ncmLikedSet.clear();
          (ll.ids || []).forEach((id) => ncmLikedSet.add(String(id)));
          syncStageLikeBtn();
          renderMusicList();
        }).catch(() => {});
        if (autoLoadTracks && !musicState.tracks.length) {
          if (musicState.activePl === "local") await loadLocalPlaylist();
          else await loadNcmDaily();
        }
      } else {
        box.innerHTML = `
          <button id="btn-ncm-qr-open" class="ym-pill-btn ym-pill-accent" style="height:30px;padding:0 11px;font-size:12px;">扫码登录</button>
        `;
        $("#btn-ncm-qr-open")?.addEventListener("click", startNcmQrLogin);
        musicState.activePl = "local";
        await renderUnifiedShelf([]);
        if (autoLoadTracks) await loadLocalPlaylist();
      }
    } catch (err) {
      box.innerHTML = `<span class="lt-pill lt-pill-warn">离线</span>`;
      await renderUnifiedShelf([]);
      if (autoLoadTracks && !musicState.tracks.length) await loadLocalPlaylist();
    }
  }

  $$("#music-source-tabs .ym-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.msrc;
      musicState.mode = m;
      $$("#music-source-tabs .ym-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.msrc === m));
      $("#ncm-bar")?.classList.toggle("hidden", m !== "netease");
      $("#music-local-tools")?.classList.toggle("hidden", m !== "local");
      $("#ym-shelf-wrap")?.classList.toggle("hidden", m !== "netease");
      if (m !== "netease") stopNcmQrPoll();
      loadMusic();
    });
  });
  $("#btn-ncm-qr-refresh")?.addEventListener("click", startNcmQrLogin);
  $("#btn-ncm-qr-cancel")?.addEventListener("click", () => {
    stopNcmQrPoll();
    $("#ncm-qr-box")?.classList.add("hidden");
  });
  $("#ym-playlist-shelf")?.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      $("#ym-playlist-shelf").scrollLeft += e.deltaY;
    }
  }, { passive: false });
  $("#btn-music-upload")?.addEventListener("click", () => $("#music-upload-input")?.click());
  $("#music-upload-input")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      toast(`正在上传到 /Music：${f.name}`);
      await fetch(`/api/files/upload?dir=${encodeURIComponent("/Music")}&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
    }
    e.target.value = "";
    toast("音乐上传完成");
    loadMusic();
  });

  // ================= 2. Retro Cloud Gaming (/Games + EmulatorJS) =================
  async function loadGames() {
    const grid = $("#games-grid");
    if (!grid) return;
    try {
      const data = await api("/api/games/list");
      const games = data.games || [];
      if (!games.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">/Games 目录为空。点击上方「上传 ROM」放入 .gba / .nes / .sfc / .nds / .md 游戏文件即可直接网页游玩（支持手机虚拟手柄与云存档）</div>`;
        return;
      }
      grid.innerHTML = "";
      for (const g of games) {
        const card = document.createElement("div");
        card.className = "game-card";
        const playUrl = `/play?id=${encodeURIComponent(g.id)}&path=${encodeURIComponent(g.path)}&core=${encodeURIComponent(g.core)}&name=${encodeURIComponent(g.name)}`;
        card.innerHTML = `
          <div class="game-cover">
            ${g.cover ? `<img src="${g.cover}" alt="" />` : "🕹️"}
            ${g.has_save ? `<span class="game-save-tag">☁ 有云存档</span>` : ""}
            <span class="game-core-tag">${escapeHtml(g.ext)}</span>
          </div>
          <div class="game-body">
            <div class="game-title" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</div>
            <div class="muted-text" style="font-size:11px;">${fmtBytes(g.size)}</div>
            <a class="btn btn-xs btn-primary btn-full" href="${playUrl}" style="text-decoration:none;justify-content:center;">▶ 开始游玩</a>
          </div>
        `;
        grid.appendChild(card);
      }
    } catch (e) { grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`; }
  }
  $("#btn-games-refresh")?.addEventListener("click", loadGames);
  $("#btn-games-upload")?.addEventListener("click", () => $("#games-upload-input")?.click());
  $("#games-upload-input")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      toast(`正在上传 ROM 到 /Games：${f.name}`);
      await fetch(`/api/files/upload?dir=${encodeURIComponent("/Games")}&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
    }
    e.target.value = "";
    toast("ROM 上传完成");
    loadGames();
  });

  // ================= 3. yt-dlp Online Media Downloader =================
  let ytdlpTimer = null;
  async function loadYtdlpTasks() {
    const box = $("#ytdlp-list");
    if (!box) return;
    try {
      const data = await api("/api/ytdlp/tasks");
      const badge = $("#ytdlp-cookie-badge");
      if (badge && data.cookies) {
        badge.textContent = data.cookies.has_cookies ? `已配置 (${data.cookies.count} 条)` : "未配置";
      }
      const tasks = data.tasks || [];
      if (!tasks.length) {
        box.innerHTML = `<div class="muted-text">暂无下载任务，在上方粘贴链接即可开始后台下载</div>`;
        clearInterval(ytdlpTimer); ytdlpTimer = null;
        return;
      }
      box.innerHTML = tasks.map((t) => {
        const badge = t.status === "done" ? "✅ 已完成" : t.status === "failed" ? "❌ 失败" : "⏳ 下载中";
        return `
          <div class="ai-item-card">
            <div class="ai-item-head">
              <span class="ai-item-title">${escapeHtml(t.title || t.url)}</span>
              <span class="note-ttl">${badge} · ${t.mode === "audio" ? "MP3" : "MP4"}</span>
            </div>
            <div class="ai-item-sub">${escapeHtml(t.progress || "")}${t.error ? `\n错误：${escapeHtml(t.error)}` : ""}</div>
          </div>
        `;
      }).join("");
      const running = tasks.some((t) => t.status === "running");
      if (running && !ytdlpTimer) ytdlpTimer = setInterval(loadYtdlpTasks, 2500);
      else if (!running && ytdlpTimer) { clearInterval(ytdlpTimer); ytdlpTimer = null; }
    } catch {}
  }
  $("#btn-ytdlp-refresh")?.addEventListener("click", loadYtdlpTasks);
  $("#btn-ytdlp-save-cookies")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/ytdlp/cookies", {
        method: "POST",
        body: JSON.stringify({ cookies: $("#ytdlp-cookies-input").value }),
      });
      toast(res.cookies?.has_cookies ? `已保存 ${res.cookies.count} 条 Cookies` : "已清空 Cookies");
      loadYtdlpTasks();
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-ytdlp-clear-cookies")?.addEventListener("click", async () => {
    $("#ytdlp-cookies-input").value = "";
    await api("/api/ytdlp/cookies", { method: "POST", body: JSON.stringify({ cookies: "" }) });
    toast("已清空 Cookies");
    loadYtdlpTasks();
  });
  $("#ytdlp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = ($("#ytdlp-url")?.value || "").trim();
    if (!url) return;
    try {
      await api("/api/ytdlp/download", {
        method: "POST",
        body: JSON.stringify({
          url,
          mode: $("#ytdlp-mode")?.value || "video",
          use_proxy: !!$("#ytdlp-proxy")?.checked,
        }),
      });
      $("#ytdlp-url").value = "";
      toast("已加入 yt-dlp 后台下载队列");
      loadYtdlpTasks();
    } catch (ex) { toast(ex.message); }
  });

  // ============================================================
  // 账单统计系统 (Bills & AI Auto-Bookkeeping)
  // ============================================================
  const esc = (s) => escapeHtml(s);
  let billsCurrentMonth = "";
  function renderBills(data) {
    if (!data) return;
    billsCurrentMonth = data.month || "";
    const sel = $("#bills-month-select");
    if (sel) {
      const opts = (data.available_months || []).map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("")
        + `<option value="all">全部历史</option>`;
      sel.innerHTML = opts;
      sel.value = data.month || "";
    }
    const fmt = (n) => "¥" + Number(n || 0).toFixed(2);
    if ($("#bills-kpi-expense")) $("#bills-kpi-expense").textContent = fmt(data.total_expense);
    if ($("#bills-kpi-income")) $("#bills-kpi-income").textContent = fmt(data.total_income);
    const netEl = $("#bills-kpi-net");
    if (netEl) {
      netEl.textContent = (data.net >= 0 ? "+" : "") + fmt(data.net);
      netEl.className = "lt-kpi-val " + (data.net >= 0 ? "lt-green" : "lt-red");
    }
    if ($("#bills-kpi-budget")) $("#bills-kpi-budget").textContent = `¥${Number(data.budget || 0).toFixed(0)} (${data.budget_pct || 0}%)`;
    const bar = $("#bills-budget-bar");
    if (bar) {
      bar.style.width = Math.min(100, Number(data.budget_pct || 0)) + "%";
      bar.classList.toggle("over", Number(data.budget_pct || 0) >= 90);
    }
    if ($("#bills-count-badge")) $("#bills-count-badge").textContent = `${data.count || 0} 笔`;

    const catBox = $("#bills-cat-chart");
    if (catBox) {
      const cats = data.by_category || [];
      if (!cats.length) {
        catBox.innerHTML = `<div class="muted-text" style="font-size:12.5px;">暂无支出记录</div>`;
      } else {
        catBox.innerHTML = cats.map((c) => `
          <div class="lt-cat-row">
            <div class="lt-cat-head">
              <span>${esc(c.category)} <span class="muted-text">(${c.count}笔)</span></span>
              <span><b>¥${Number(c.amount).toFixed(2)}</b> <span class="muted-text">${c.pct}%</span></span>
            </div>
            <div class="lt-bar-track" style="margin-top:2px;"><div class="lt-bar-fill" style="width:${Math.min(100, c.pct)}%"></div></div>
          </div>
        `).join("");
      }
    }

    const listBox = $("#bills-list");
    if (listBox) {
      const recs = data.records || [];
      if (!recs.length) {
        listBox.innerHTML = `<div class="muted-text" style="padding:14px 0;text-align:center;">本月还没有账单记录，在上方发给 AI 或手动记一笔吧！</div>`;
      } else {
        listBox.innerHTML = recs.map((r) => `
          <div class="lt-rec-item">
            <div class="lt-rec-main">
              <div class="lt-rec-title">
                <span class="lt-pill">${esc(r.category)}</span>
                ${r.source === "ai" ? `<span class="lt-pill lt-pill-ai">🤖 AI入账</span>` : ""}
                <span>${esc(r.note || r.category)}</span>
              </div>
              <div class="lt-rec-sub">${esc(r.date)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
              <b class="${r.type === "income" ? "lt-green" : "lt-red"}" style="font-size:15px;">
                ${r.type === "income" ? "+" : "-"}¥${Number(r.amount).toFixed(2)}
              </b>
              <button class="btn btn-xs btn-ghost" data-del-bill="${esc(r.id)}" title="删除">✕</button>
            </div>
          </div>
        `).join("");
        listBox.querySelectorAll("[data-del-bill]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            try {
              const res = await api("/api/bills/delete", {
                method: "POST",
                body: JSON.stringify({ id: btn.dataset.delBill, month: billsCurrentMonth }),
              });
              renderBills(res.summary);
              toast("已删除该笔账单");
            } catch (err) { toast(err.message || "删除失败"); }
          });
        });
      }
    }
  }

  async function loadBills(month = "") {
    const dt = $("#bill-date");
    if (dt && !dt.value) dt.value = new Date().toISOString().slice(0, 10);
    try {
      const q = month || billsCurrentMonth;
      const data = await api("/api/bills" + (q ? "?month=" + encodeURIComponent(q) : ""));
      renderBills(data);
    } catch (err) { toast(err.message || "加载账单失败"); }
  }

  $("#bills-month-select")?.addEventListener("change", (e) => loadBills(e.target.value));
  $("#btn-bills-export")?.addEventListener("click", () => {
    window.open("/api/bills/export?month=" + encodeURIComponent(billsCurrentMonth || ""), "_blank");
  });
  $("#btn-bills-budget")?.addEventListener("click", async () => {
    const val = prompt("请输入每月预算金额（元）：", "3000");
    if (val === null) return;
    const num = parseFloat(val);
    if (isNaN(num) || num < 0) return toast("请输入有效数字");
    try {
      const res = await api("/api/bills/budget", {
        method: "POST",
        body: JSON.stringify({ budget: num, month: billsCurrentMonth }),
      });
      renderBills(res.summary);
      toast("预算已更新");
    } catch (err) { toast(err.message || "更新失败"); }
  });
  $("#bills-manual-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = parseFloat($("#bill-amount")?.value || "0");
    if (!amount || amount <= 0) return toast("请输入有效金额");
    try {
      const res = await api("/api/bills/add", {
        method: "POST",
        body: JSON.stringify({
          type: $("#bill-type")?.value || "expense",
          amount,
          category: $("#bill-category")?.value || "其他",
          date: $("#bill-date")?.value || "",
          note: ($("#bill-note")?.value || "").trim(),
          month: billsCurrentMonth,
        }),
      });
      $("#bill-amount").value = "";
      $("#bill-note").value = "";
      renderBills(res.summary);
      toast("记账成功");
    } catch (err) { toast(err.message || "记账失败"); }
  });
  $("#btn-bills-ai-submit")?.addEventListener("click", async () => {
    const inp = $("#bills-ai-input");
    const txt = (inp?.value || "").trim();
    if (!txt) return toast("请先输入或粘贴账单内容");
    const btn = $("#btn-bills-ai-submit");
    const replyBox = $("#bills-ai-reply");
    btn.disabled = true;
    btn.textContent = "🤖 AI 正在整理入账...";
    try {
      const res = await api("/api/bills/ai-parse", {
        method: "POST",
        body: JSON.stringify({ text: txt, month: billsCurrentMonth }),
      });
      inp.value = "";
      if (replyBox) {
        replyBox.textContent = res.reply || "已完成整理入账";
        replyBox.classList.remove("hidden");
      }
      renderBills(res.summary);
      toast("AI 已整理并写入账单");
    } catch (err) {
      toast(err.message || "AI 整理失败，请检查 AI 助手配置");
    } finally {
      btn.disabled = false;
      btn.textContent = "🤖 AI 智能整理入账";
    }
  });

  // ============================================================
  // 全网热榜 (Hot Trends)
  // ============================================================
  let currentHotSource = "bilibili";
  async function loadHotTrends(source = currentHotSource, force = false) {
    currentHotSource = source;
    const box = $("#hot-list");
    if (!box) return;
    $$("#hot-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.hot === source));
    box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">正在拉取实时热榜...</div>`;
    try {
      const data = await api(`/api/hot?source=${encodeURIComponent(source)}&force=${force ? 1 : 0}`);
      const meta = $("#hot-meta");
      if (meta && data.updated) {
        const dt = new Date(data.updated * 1000).toLocaleTimeString();
        meta.textContent = `更新时间：${dt}${data.cached ? "（本地缓存）" : "（实时拉取）"} · 共 ${(data.items || []).length} 条`;
      }
      const items = data.items || [];
      if (!items.length) {
        box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">暂无热榜数据</div>`;
        return;
      }
      box.innerHTML = items.map((it) => {
        const rCls = it.rank === 1 ? "top1" : it.rank === 2 ? "top2" : it.rank === 3 ? "top3" : "";
        return `
          <a class="lt-hot-item" href="${esc(it.url || "#")}" target="_blank" rel="noopener">
            <span class="lt-hot-rank ${rCls}">${it.rank}</span>
            <div class="lt-rec-main">
              <div class="lt-rec-title">
                <span>${esc(it.title)}</span>
                ${it.tag ? `<span class="lt-pill">${esc(it.tag)}</span>` : ""}
              </div>
              ${it.desc ? `<div class="lt-rec-sub">${esc(it.desc)}</div>` : ""}
            </div>
            <span class="muted-text" style="font-size:12px;flex-shrink:0;">${esc(it.hot || "")}</span>
          </a>
        `;
      }).join("");
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">加载失败：${esc(err.message || "")}</div>`;
    }
  }
  $$("#hot-tabs .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => loadHotTrends(btn.dataset.hot, false));
  });
  $("#btn-hot-refresh")?.addEventListener("click", () => loadHotTrends(currentHotSource, true));

  // ============================================================
  // 网络与隐私中心 (LAN Scan / Speedtest / AES-256-GCM Vault + 2FA)
  // ============================================================
  let vaultMaster = "";
  let vaultEntries = [];
  let vaultTimer = null;

  function initPrivacyPage() {
    checkVaultStatus();
  }

  $$("#privacy-tabs .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.ptab;
      $$("#privacy-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.ptab === t));
      $$(".lt-ptab-panel").forEach((p) => p.classList.toggle("hidden", p.id !== "ptab-" + t));
      if (t === "vault") checkVaultStatus();
    });
  });

  function renderLanDevices(data) {
    const sum = $("#lan-summary");
    const box = $("#lan-list");
    if (!data || !box) return;
    const devs = data.devices || [];
    const unknownCnt = devs.filter((d) => !d.trusted).length;
    if (sum) {
      sum.innerHTML = `网段 <b>${esc(data.subnet || "")}</b> · 在线 <b>${devs.length}</b> 台`
        + (unknownCnt > 0 ? ` · <span class="lt-red">发现 ${unknownCnt} 台未标记设备</span>` : ` · <span class="lt-green">全部为已知设备</span>`);
    }
    box.innerHTML = devs.map((d) => `
      <div class="lt-rec-item">
        <div class="lt-rec-main">
          <div class="lt-rec-title">
            <span>${esc(d.ip)}</span>
            ${d.label ? `<span class="lt-pill lt-pill-ok">${esc(d.label)}</span>` : ""}
            ${!d.trusted ? `<span class="lt-pill lt-pill-warn">⚠️ 陌生设备</span>` : ""}
          </div>
          <div class="lt-rec-sub">
            ${esc(d.hostname || "")}
            ${d.latency_ms != null ? ` · ${d.latency_ms}ms` : ""}
            ${(d.ports || []).length ? ` · 开放端口: ${d.ports.join(", ")}` : ""}
          </div>
        </div>
        ${d.is_self ? "" : `<button class="btn btn-xs btn-soft" data-lan-ip="${esc(d.ip)}" data-lan-lbl="${esc(d.label || "")}">备注/信任</button>`}
      </div>
    `).join("");
    box.querySelectorAll("[data-lan-ip]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const lbl = prompt(`给 ${btn.dataset.lanIp} 添加设备备注（如：我的电脑 / 客厅电视）：`, btn.dataset.lanLbl || "");
        if (lbl === null) return;
        try {
          const res = await api("/api/privacy/lan/label", {
            method: "POST",
            body: JSON.stringify({ ip: btn.dataset.lanIp, label: lbl, trusted: true }),
          });
          renderLanDevices(res.lan);
          toast("已标记为信任设备");
        } catch (err) { toast(err.message || "保存失败"); }
      });
    });
  }

  $("#btn-lan-scan")?.addEventListener("click", async () => {
    const btn = $("#btn-lan-scan");
    const box = $("#lan-list");
    btn.disabled = true;
    btn.textContent = "📡 正在并发扫描 254 个 IP...";
    if (box) box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">正在扫描局域网设备（约 3~5 秒）...</div>`;
    try {
      const data = await api("/api/privacy/lan?force=1");
      renderLanDevices(data);
    } catch (err) {
      toast(err.message || "扫描失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "📡 立即扫描网段";
    }
  });

  $("#btn-speed-run")?.addEventListener("click", async () => {
    const btn = $("#btn-speed-run");
    const st = $("#spd-status");
    btn.disabled = true;
    try {
      if (st) st.textContent = "1/3 测试网络延迟...";
      const tp0 = performance.now();
      await fetch("/api/privacy/vault/status", { cache: "no-store" });
      const pingMs = (performance.now() - tp0).toFixed(1);
      if ($("#spd-ping")) $("#spd-ping").textContent = `${pingMs} ms`;

      if (st) st.textContent = "2/3 测试下载吞吐（6 MB）...";
      const td0 = performance.now();
      const resp = await fetch("/api/privacy/speedtest/down?mb=6&t=" + Date.now(), { cache: "no-store" });
      const buf = await resp.arrayBuffer();
      const dSec = Math.max(0.01, (performance.now() - td0) / 1000);
      const dMBs = (buf.byteLength / 1048576 / dSec).toFixed(2);
      const dMbps = (Number(dMBs) * 8).toFixed(1);
      if ($("#spd-down")) $("#spd-down").textContent = `${dMBs} MB/s (${dMbps} Mbps)`;

      if (st) st.textContent = "3/3 测试上传吞吐（4 MB）...";
      const payload = new Uint8Array(4 * 1024 * 1024);
      const tu0 = performance.now();
      await fetch("/api/privacy/speedtest/up", { method: "POST", body: payload });
      const uSec = Math.max(0.01, (performance.now() - tu0) / 1000);
      const uMBs = (payload.byteLength / 1048576 / uSec).toFixed(2);
      const uMbps = (Number(uMBs) * 8).toFixed(1);
      if ($("#spd-up")) $("#spd-up").textContent = `${uMBs} MB/s (${uMbps} Mbps)`;
      if (st) st.textContent = `测速完成 · 当前访问路径：${location.host}`;
    } catch (err) {
      toast(err.message || "测速失败");
    } finally {
      btn.disabled = false;
    }
  });

  let vaultInitialized = false;
  async function checkVaultStatus() {
    if (vaultMaster) return;
    try {
      const st = await api("/api/privacy/vault/status");
      vaultInitialized = !!st.initialized;
      if ($("#vault-lock-title")) $("#vault-lock-title").textContent = vaultInitialized ? "🔐 解锁私有密码箱" : "🆕 首次初始化私有密码箱";
      if ($("#btn-vault-unlock")) $("#btn-vault-unlock").textContent = vaultInitialized ? "解锁" : "创建并进入";
    } catch (_) {}
  }

  function renderVaultList() {
    const box = $("#vault-list");
    if (!box) return;
    const kw = ($("#vault-search")?.value || "").trim().toLowerCase();
    const list = vaultEntries.filter((e) => !kw || (e.title + " " + e.username + " " + e.note).toLowerCase().includes(kw));
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="padding:14px 0;text-align:center;">密码箱暂无匹配条目</div>`;
      return;
    }
    box.innerHTML = list.map((e) => `
      <div class="lt-rec-item" style="align-items:flex-start;">
        <div class="lt-rec-main">
          <div class="lt-rec-title">
            <span>${esc(e.title)}</span>
            ${e.username ? `<span class="lt-pill">${esc(e.username)}</span>` : ""}
          </div>
          ${e.note ? `<div class="lt-rec-sub">${esc(e.note)}</div>` : ""}
          ${e.totp_code ? `<div style="margin-top:4px;display:flex;align-items:center;gap:8px;">
            <span class="lt-totp-code" data-copy-txt="${esc(e.totp_code)}" title="点击复制 2FA 验证码">${esc(e.totp_code)}</span>
            <span class="muted-text" style="font-size:11.5px;">2FA (${e.totp_remaining}s)</span>
          </div>` : ""}
        </div>
        <div class="btn-group" style="flex-shrink:0;">
          ${e.password ? `<button class="btn btn-xs btn-soft" data-copy-txt="${esc(e.password)}">复制密码</button>` : ""}
          <button class="btn btn-xs btn-ghost" data-del-vault="${esc(e.id)}">✕</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-copy-txt]").forEach((el) => {
      el.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(el.dataset.copyTxt);
          toast("已复制到剪贴板");
        } catch (_) { toast("复制失败，请手动复制"); }
      });
    });
    box.querySelectorAll("[data-del-vault]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("确定删除该条加密记录？")) return;
        try {
          const res = await api("/api/privacy/vault/delete", {
            method: "POST",
            body: JSON.stringify({ master: vaultMaster, id: btn.dataset.delVault }),
          });
          vaultEntries = res.entries || [];
          renderVaultList();
          toast("已删除");
        } catch (err) { toast(err.message || "删除失败"); }
      });
    });
  }

  function startVaultTotpTimer() {
    if (vaultTimer) clearInterval(vaultTimer);
    vaultTimer = setInterval(async () => {
      if (!vaultMaster || $("#ptab-vault")?.classList.contains("hidden")) return;
      if (!vaultEntries.some((e) => e.totp_secret)) return;
      try {
        const res = await api("/api/privacy/vault/unlock", {
          method: "POST",
          body: JSON.stringify({ master: vaultMaster }),
        });
        vaultEntries = res.entries || [];
        renderVaultList();
      } catch (_) {}
    }, 5000);
  }

  $("#vault-unlock-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mp = ($("#vault-master-input")?.value || "").trim();
    if (mp.length < 4) return toast("主密码至少 4 位");
    try {
      const endpoint = vaultInitialized ? "/api/privacy/vault/unlock" : "/api/privacy/vault/init";
      const res = await api(endpoint, { method: "POST", body: JSON.stringify({ master: mp }) });
      vaultMaster = mp;
      vaultInitialized = true;
      vaultEntries = res.entries || [];
      $("#vault-master-input").value = "";
      $("#vault-lock-box")?.classList.add("hidden");
      $("#vault-open-box")?.classList.remove("hidden");
      renderVaultList();
      startVaultTotpTimer();
      toast("密码箱已解锁");
    } catch (err) { toast(err.message || "解锁失败"); }
  });

  $("#btn-vault-lock")?.addEventListener("click", () => {
    vaultMaster = "";
    vaultEntries = [];
    if (vaultTimer) { clearInterval(vaultTimer); vaultTimer = null; }
    $("#vault-open-box")?.classList.add("hidden");
    $("#vault-lock-box")?.classList.remove("hidden");
    toast("密码箱已锁定");
  });

  $("#vault-search")?.addEventListener("input", renderVaultList);

  $("#btn-vault-genpw")?.addEventListener("click", () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-";
    const arr = new Uint32Array(18);
    crypto.getRandomValues(arr);
    const pw = Array.from(arr, (n) => chars[n % chars.length]).join("");
    if ($("#v-pass")) $("#v-pass").value = pw;
    toast("已生成 18 位强密码");
  });

  $("#vault-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!vaultMaster) return toast("请先解锁密码箱");
    try {
      const res = await api("/api/privacy/vault/save", {
        method: "POST",
        body: JSON.stringify({
          master: vaultMaster,
          entry: {
            title: ($("#v-title")?.value || "").trim(),
            username: ($("#v-user")?.value || "").trim(),
            password: $("#v-pass")?.value || "",
            totp_secret: ($("#v-totp")?.value || "").trim(),
            note: ($("#v-note")?.value || "").trim(),
          },
        }),
      });
      vaultEntries = res.entries || [];
      $("#v-title").value = "";
      $("#v-user").value = "";
      $("#v-pass").value = "";
      $("#v-totp").value = "";
      $("#v-note").value = "";
      renderVaultList();
      toast("已 AES-256-GCM 加密保存");
    } catch (err) { toast(err.message || "保存失败"); }
  });

  // ================= 4. Wake-on-LAN (WOL) =================
  async function loadWolDevices() {
    const box = $("#wol-list");
    if (!box) return;
    try {
      const data = await api("/api/wol/devices");
      const devs = data.devices || [];
      if (!devs.length) {
        box.innerHTML = `<div class="muted-text">尚未添加设备，输入家里电脑的名称和网卡 MAC 地址即可随时远程开机</div>`;
        return;
      }
      box.innerHTML = "";
      for (const d of devs) {
        const card = document.createElement("div");
        card.className = "ai-item-card";
        const lastStr = d.last_wake ? `上次唤醒：${new Date(d.last_wake * 1000).toLocaleString()}` : "尚未唤醒";
        card.innerHTML = `
          <div class="ai-item-head">
            <div>
              <span class="ai-item-title">🖥️ ${escapeHtml(d.name)}</span>
              <span class="note-ttl">${escapeHtml(d.mac)}</span>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary wol-wake-btn">⚡ 一键开机</button>
              <button type="button" class="btn btn-xs btn-ghost wol-del-btn">删</button>
            </div>
          </div>
          <div class="muted-text" style="font-size:11.5px;">${lastStr}</div>
        `;
        card.querySelector(".wol-wake-btn").onclick = async () => {
          try {
            const r = await api("/api/wol/wake", { method: "POST", body: JSON.stringify({ id: d.id }) });
            toast(`⚡ 已向 ${d.name} (${r.mac}) 发送魔术包！`);
            loadWolDevices();
          } catch (ex) { toast(ex.message); }
        };
        card.querySelector(".wol-del-btn").onclick = async () => {
          if (!confirm(`确定删除设备「${d.name}」吗？`)) return;
          await api("/api/wol/devices", { method: "POST", body: JSON.stringify({ action: "delete", id: d.id }) });
          loadWolDevices();
        };
        box.appendChild(card);
      }
    } catch {}
  }
  $("#wol-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/wol/devices", {
        method: "POST",
        body: JSON.stringify({
          action: "add",
          name: $("#wol-name").value.trim(),
          mac: $("#wol-mac").value.trim(),
        }),
      });
      $("#wol-name").value = "";
      $("#wol-mac").value = "";
      toast("已添加 WOL 远程开机设备");
      loadWolDevices();
    } catch (ex) { toast(ex.message); }
  });

  // ================= Mobile Back-Button / Gesture History Guard =================
  function _openDialogs() {
    return $$(".dialog-overlay:not(.hidden)");
  }

  function hasBackTarget() {
    if ($("#ym-stage") && $("#ym-stage").classList.contains("mobile-open")) return true;
    if ($("#reader-toc-drawer") && !$("#reader-toc-drawer").classList.contains("hidden")) return true;
    if (state.reader.open || ($("#comic-reader") && !$("#comic-reader").classList.contains("hidden"))) return true;
    if ($("#player-modal") && !$("#player-modal").classList.contains("hidden")) return true;
    if (_openDialogs().length > 0) return true;
    if (state.activePage === "files" && state.currentDir && state.currentDir !== "/") return true;
    if (state.activePage && state.activePage !== "home") return true;
    return false;
  }

  function syncNavGuard() {
    if (hasBackTarget() && (!history.state || !history.state.novanasGuard)) {
      history.pushState({ novanasGuard: true }, "");
    }
  }

  window.addEventListener("popstate", () => {
    if (!hasBackTarget()) return;

    // 0. Mobile full-screen music player sheet
    if ($("#ym-stage") && $("#ym-stage").classList.contains("mobile-open")) {
      setMobileStageOpen(false);
    }
    // 1. Reader TOC drawer
    else if ($("#reader-toc-drawer") && !$("#reader-toc-drawer").classList.contains("hidden")) {
      closeReaderToc();
    }
    // 2. Comic reader -> back to comic detail
    else if (state.reader.open || ($("#comic-reader") && !$("#comic-reader").classList.contains("hidden"))) {
      closeComicReader();
    }
    // 3. Comic detail modal -> back to comics shelf
    else if ($("#comic-detail-modal") && !$("#comic-detail-modal").classList.contains("hidden")) {
      $("#comic-detail-modal").classList.add("hidden");
    }
    // 4. Media lightbox / video preview
    else if ($("#player-modal") && !$("#player-modal").classList.contains("hidden")) {
      closePreview();
    }
    // 5. Any other dialog overlay (text editor, move modal, pica config, iptv custom, etc.)
    else if (_openDialogs().length > 0) {
      const dialogs = _openDialogs();
      dialogs[dialogs.length - 1].classList.add("hidden");
    }
    // 6. File manager subfolder -> parent directory
    else if (state.activePage === "files" && state.currentDir && state.currentDir !== "/") {
      const parts = state.currentDir.split("/").filter(Boolean);
      parts.pop();
      const parentDir = "/" + parts.join("/");
      loadFiles(parentDir);
    }
    // 7. Any non-home page -> back to NAS home
    else if (state.activePage !== "home") {
      switchPage("home");
    }

    // Re-arm guard if we still haven't reached clean NAS home
    if (hasBackTarget() && (!history.state || !history.state.novanasGuard)) {
      history.pushState({ novanasGuard: true }, "");
    }
  });

  function switchPage(name) {
    state.activePage = name;
    hideContextMenu();
    $$(".page").forEach((p) => p.classList.remove("active"));
    const target = $(`#page-${name}`);
    if (target) target.classList.add("active");
    $$(".side-item[data-nav], .tab-item[data-nav]").forEach((b) =>
      b.classList.toggle("active", b.dataset.nav === name)
    );
    $("#mobile-page-title").textContent = PAGE_TITLES[name] || "NovaNAS";
    if ($("#net-switch-mobile")) {
      $("#net-switch-mobile").classList.toggle("hidden", name !== "home" || !$("#net-switch-mobile").dataset.ready);
    }
    if ($("#fast-switch-mobile")) {
      $("#fast-switch-mobile").classList.toggle("hidden", name !== "home" || !$("#fast-switch-mobile").dataset.ready);
    }
    $(".content-scroll").scrollTop = 0;
    if (name !== "iptv") stopIptvPlayer();
    if (name === "home") { loadStorageBreakdown(); loadNotes(); }
    if (name === "files") loadFiles(state.currentDir);
    if (name === "media") loadMedia();
    if (name === "comics") loadComics();
    if (name === "iptv") loadIptv(false);
    if (name === "ai") initAiPage();
    if (name === "music") loadMusic();
    if (name === "games") loadGames();
    if (name === "ytdlp") loadYtdlpTasks();
    if (name === "bills") loadBills();
    if (name === "hot") loadHotTrends();
    if (name === "privacy") initPrivacyPage();
    if (name === "pc") loadPcStatus();
    if (name === "connect") loadWolDevices();
    if (name === "settings") loadOpsPanel();
    syncNavGuard();
  }

  async function refreshSystem() {
    try {
      const d = await api("/api/system");
      state.ip = d.ip || location.hostname;
      if ($("#side-ip")) $("#side-ip").textContent = "私人云主机";
      $("#uptime-text").textContent = `Huawei nova 2s · 已运行 ${fmtUptime(d.uptime)}`;
      $("#default-pw-banner").classList.toggle("hidden", !!d.default_password_changed);

      $("#stat-cpu").textContent = `${Math.round(d.cpu)}%`;
      setRing($("#ring-cpu"), d.cpu);

      $("#stat-mem").textContent = `${Math.round(d.memory.percent)}%`;
      setRing($("#ring-mem"), d.memory.percent);
      $("#stat-mem-used").textContent = fmtBytes(d.memory.used);
      $("#stat-mem-total").textContent = `共 ${fmtBytes(d.memory.total)}`;

      $("#stat-disk").textContent = `${Math.round(d.disk.percent)}%`;
      setRing($("#ring-disk"), d.disk.percent);
      $("#stat-disk-free").textContent = `${fmtBytes(d.disk.free)} 可用`;
      $("#stat-disk-total").textContent = `共 ${fmtBytes(d.disk.total)}`;

      $("#side-disk-pct").textContent = `${d.disk.percent}%`;
      $("#side-disk-bar").style.width = `${Math.min(100, d.disk.percent)}%`;
      $("#side-disk-sub").textContent = `剩余 ${fmtBytes(d.disk.free)} / ${fmtBytes(d.disk.total)}`;

      $("#stat-rx").textContent = `${fmtBytes(d.net.rx_bps)}/s`;
      $("#stat-tx").textContent = `${fmtBytes(d.net.tx_bps)}/s`;

      const bat = d.battery || {};
      if (bat.available) {
        const pct = bat.percentage ?? 0;
        const charging = bat.status === "CHARGING";
        const full = bat.status === "FULL";
        const plugged = bat.plugged && bat.plugged !== "UNPLUGGED";
        let stLabel = "电池供电";
        if (charging) stLabel = "充电中";
        else if (full) stLabel = "已充满";
        else if (plugged) stLabel = "电源直供";
        $("#stat-bat").textContent = `${pct}%`;
        setRing($("#ring-bat"), pct);
        $("#stat-bat-status").textContent = stLabel;
        const tempEl = $("#stat-bat-temp");
        tempEl.textContent = `温度 ${bat.temperature}°C · ${bat.health === "GOOD" ? "健康" : bat.health}`;
        tempEl.classList.toggle("temp-warn", bat.temperature >= 40);

        const mBat = $("#mobile-bat-pill");
        if (mBat) {
          mBat.textContent = `${charging || plugged ? "⚡" : ""}${pct}%`;
          mBat.classList.remove("hidden");
        }
      }

      const host = location.hostname || state.ip;
      const qbUrl = `http://${host}:8080/`;
      const olUrl = `http://${host}:5244/`;
      if ($("#link-qb")) $("#link-qb").href = qbUrl;
      if ($("#side-link-qb")) $("#side-link-qb").href = qbUrl;
      if ($("#link-openlist")) $("#link-openlist").href = olUrl;
      if ($("#side-link-openlist")) $("#side-link-openlist").href = olUrl;

      if ($("#addr-webdav")) $("#addr-webdav").textContent = `http://${state.ip}:5244/dav`;
      if ($("#addr-sftp")) $("#addr-sftp").textContent = `sftp://${state.ip}:8022/sdcard/NAS`;
      if ($("#addr-ssh")) $("#addr-ssh").textContent = `ssh -p 8022 ${state.ip}`;
      if ($("#addr-portal")) $("#addr-portal").textContent = `http://${state.ip}:${location.port || 8888}/`;
      const tvEl = $("#addr-tv-mode");
      if (tvEl) tvEl.textContent = `http://${state.ip}:${location.port || 8888}/tv`;

      const svcs = d.services || {};
      state.services = svcs;
      $("#dot-qb")?.classList.toggle("online", !!svcs.qbittorrent);
      $("#side-dot-qb")?.classList.toggle("online", !!svcs.qbittorrent);
      $("#dot-openlist")?.classList.toggle("online", !!svcs.openlist);
      $("#side-dot-openlist")?.classList.toggle("online", !!svcs.openlist);
      $("#dot-dlna")?.classList.toggle("online", !!svcs.minidlna);

      const dlnaPill = $("#connect-dlna-pill");
      if (dlnaPill) {
        dlnaPill.textContent = svcs.minidlna ? "运行中" : "已停止";
        dlnaPill.className = `pill-state ${svcs.minidlna ? "on" : "off"}`;
      }
      const svcKeys = ["openlist", "qbittorrent", "minidlna"];
      let upCnt = 0;
      for (const k of svcKeys) {
        if (svcs[k]) upCnt++;
        const tag = $(`#svc-tag-${k}`);
        if (tag) {
          tag.textContent = svcs[k] ? "运行中" : "已停止";
          tag.className = `pill-state ${svcs[k] ? "on" : "off"}`;
        }
      }
      const sumPill = $("#svc-summary-pill");
      if (sumPill) {
        sumPill.textContent = `${upCnt}/${svcKeys.length} 运行中`;
        sumPill.className = `pill-state ${upCnt === svcKeys.length ? "on" : "off"}`;
      }
    } catch (_) {}
  }

  // ================= File Manager =================
  function openItem(item) {
    const rawUrl = `/api/files/raw?path=${encodeURIComponent(item.path)}`;
    const dlUrl = `${rawUrl}&download=1`;
    if (item.is_dir) {
      loadFiles(item.path);
    } else if (item.category === "video" || item.category === "image" || item.category === "audio") {
      const siblings = state.viewItems.filter((x) => !x.is_dir && (x.category === "video" || x.category === "image" || x.category === "audio"));
      const idx = siblings.findIndex((x) => x.path === item.path);
      openPreviewList(siblings.length ? siblings : [item], idx >= 0 ? idx : 0);
    } else if (item.category === "text") {
      openTextEditor(item.path);
    } else {
      window.open(dlUrl, "_blank");
    }
  }

  async function loadFiles(dirPath) {
    state.currentDir = dirPath || "/";
    state.selected.clear();
    state.lastSelectedIndex = -1;
    hideContextMenu();
    try {
      const data = await api(`/api/files/list?path=${encodeURIComponent(state.currentDir)}`);
      state.currentDir = data.path;
      syncNavGuard();
      state.rawItems = data.items || [];
      renderBreadcrumbs(data.path);
      $("#btn-parent-dir").disabled = state.currentDir === "/";
      $$(".dir-pill").forEach((p) => p.classList.toggle("active", p.dataset.dir === state.currentDir));
      applyFilterAndSort();
      updateBars();
    } catch (e) {
      toast(`加载失败：${e.message}`);
    }
  }

  function applyFilterAndSort() {
    const q = state.fileSearch.trim().toLowerCase();
    let list = state.rawItems.slice();
    if (q) list = list.filter((x) => x.name.toLowerCase().includes(q));
    list.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      let cmp = 0;
      if (state.sortBy === "size") cmp = a.size - b.size;
      else if (state.sortBy === "mtime") cmp = a.mtime - b.mtime;
      else cmp = a.name.localeCompare(b.name, "zh-CN", { numeric: true });
      return state.sortAsc ? cmp : -cmp;
    });
    state.viewItems = list;

    $$(".sortable").forEach((th) => {
      const ind = th.querySelector(".sort-ind");
      if (ind) ind.textContent = th.dataset.sort === state.sortBy ? (state.sortAsc ? "▲" : "▼") : "";
    });
    renderFileViews();
  }

  function renderBreadcrumbs(path) {
    const box = $("#file-breadcrumbs");
    box.innerHTML = "";
    const parts = path === "/" ? [] : path.replace(/^\/+/, "").split("/");
    const addCrumb = (label, target) => {
      const btn = document.createElement("button");
      btn.className = "crumb-btn";
      btn.textContent = label;
      btn.onclick = () => loadFiles(target);
      box.appendChild(btn);
    };
    addCrumb("NAS", "/");
    let acc = "";
    for (const p of parts) {
      acc += "/" + p;
      const sep = document.createElement("span");
      sep.textContent = "/";
      sep.className = "crumb-sep";
      box.appendChild(sep);
      addCrumb(p, acc);
    }
  }

  function isCutPath(p) {
    return state.clipboard.mode === "cut" && state.clipboard.paths.includes(p);
  }

  function handleSelectClick(idx, item, e) {
    if (e.shiftKey && state.lastSelectedIndex >= 0) {
      const start = Math.min(state.lastSelectedIndex, idx);
      const end = Math.max(state.lastSelectedIndex, idx);
      if (!e.ctrlKey && !e.metaKey) state.selected.clear();
      for (let i = start; i <= end; i++) {
        if (state.viewItems[i]) state.selected.add(state.viewItems[i].path);
      }
    } else if (e.ctrlKey || e.metaKey || state.selected.size > 0) {
      if (state.selected.has(item.path)) state.selected.delete(item.path);
      else state.selected.add(item.path);
      state.lastSelectedIndex = idx;
    } else {
      state.selected.clear();
      state.selected.add(item.path);
      state.lastSelectedIndex = idx;
    }
    updateSelectionVisuals();
  }

  function updateSelectionVisuals() {
    const allChecked = state.viewItems.length > 0 && state.viewItems.every((x) => state.selected.has(x.path));
    $("#check-all-files").checked = allChecked;

    $$("#file-list-body .file-row[data-path]").forEach((row) => {
      const p = row.dataset.path;
      const sel = state.selected.has(p);
      row.classList.toggle("selected", sel);
      row.classList.toggle("is-cut", isCutPath(p));
      const cb = row.querySelector(".row-check");
      if (cb) cb.checked = sel;
    });

    $$("#file-grid-wrap .fg-card[data-path]").forEach((card) => {
      const p = card.dataset.path;
      const sel = state.selected.has(p);
      card.classList.toggle("selected", sel);
      card.classList.toggle("is-cut", isCutPath(p));
      const cb = card.querySelector(".grid-check");
      if (cb) cb.checked = sel;
    });
    updateBars();
  }

  function updateBars() {
    const count = state.selected.size;
    $("#selection-bar").classList.toggle("hidden", count === 0);
    if (count > 0) {
      $("#selection-count").textContent = `已选 ${count} 项`;
      $("#act-rename").classList.toggle("hidden", count !== 1);
    }
    const clipCount = state.clipboard.paths.length;
    $("#clipboard-bar").classList.toggle("hidden", clipCount === 0);
    if (clipCount > 0) {
      const label = state.clipboard.mode === "cut" ? "已剪切" : "已复制";
      $("#clipboard-info").textContent = `${label} ${clipCount} 项`;
    }
  }

  function renderFileViews() {
    const isGrid = state.fileViewMode === "grid";
    $("#file-table-wrap").classList.toggle("hidden", isGrid);
    $("#file-grid-wrap").classList.toggle("hidden", !isGrid);
    $("#file-zoom-wrap").classList.toggle("hidden", !isGrid);
    $("#btn-view-mode").innerHTML = isGrid ? ICON_LIST : ICON_GRID;
    $("#btn-view-mode").title = isGrid ? "切换到列表视图" : "切换到网格视图";

    if (isGrid) renderFileGrid();
    else renderFileTable();
    updateSelectionVisuals();
  }

  function makeThumbNode(item, className, iconSize) {
    const wrap = document.createElement("div");
    wrap.className = className;
    if (item.category === "image" || item.category === "video") {
      const img = document.createElement("img");
      img.src = `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.mtime}`;
      img.loading = "lazy";
      img.decoding = "async";
      img.onerror = () => { img.remove(); wrap.innerHTML = svgFileIcon(item.category, iconSize); };
      wrap.appendChild(img);
      if (item.category === "video") {
        const badge = document.createElement("span");
        badge.className = "mini-play";
        badge.innerHTML = ICON_PLAY_SM;
        wrap.appendChild(badge);
      }
    } else {
      wrap.innerHTML = svgFileIcon(item.category, iconSize);
    }
    return wrap;
  }

  function renderFileTable() {
    const body = $("#file-list-body");
    body.innerHTML = "";
    if (!state.viewItems.length) {
      body.innerHTML = `<div class="empty-state">此目录为空，点击右上角上传文件或新建文件夹</div>`;
      return;
    }

    state.viewItems.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "file-row";
      row.dataset.path = item.path;

      const checkBoxWrap = document.createElement("div");
      checkBoxWrap.className = "fr-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "row-check";
      cb.checked = state.selected.has(item.path);
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) state.selected.add(item.path);
        else state.selected.delete(item.path);
        state.lastSelectedIndex = idx;
        updateSelectionVisuals();
      };
      checkBoxWrap.appendChild(cb);

      const main = document.createElement("div");
      main.className = "fr-main";
      main.appendChild(makeThumbNode(item, "fr-thumb", 22));
      const text = document.createElement("div");
      text.className = "fr-text";
      text.innerHTML = `<div class="fr-name">${escapeHtml(item.name)}</div><div class="fr-mobile-sub">${item.is_dir ? "文件夹" : fmtBytes(item.size)} · ${fmtShortDate(item.mtime)}</div>`;
      main.appendChild(text);

      const sizeEl = document.createElement("div");
      sizeEl.className = "fr-size";
      sizeEl.textContent = item.is_dir ? "--" : fmtBytes(item.size);

      const timeEl = document.createElement("div");
      timeEl.className = "fr-time";
      timeEl.textContent = fmtTime(item.mtime);

      const opsEl = document.createElement("div");
      opsEl.className = "fr-ops";
      const btnMore = document.createElement("button");
      btnMore.className = "icon-btn";
      btnMore.innerHTML = ICON_MORE;
      btnMore.title = "更多操作";
      btnMore.onclick = (e) => {
        e.stopPropagation();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          updateSelectionVisuals();
        }
        const rect = btnMore.getBoundingClientRect();
        showContextMenu(rect.left - 140, rect.bottom + 4, item);
      };
      opsEl.appendChild(btnMore);

      row.append(checkBoxWrap, main, sizeEl, timeEl, opsEl);
      row.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || state.selected.size > 0) {
          handleSelectClick(idx, item, e);
        } else {
          openItem(item);
        }
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          state.lastSelectedIndex = idx;
          updateSelectionVisuals();
        }
        showContextMenu(e.clientX, e.clientY, item);
      };
      body.appendChild(row);
    });
  }

  function renderFileGrid() {
    const grid = $("#file-grid-wrap");
    grid.innerHTML = "";
    if (!state.viewItems.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">此目录为空</div>`;
      return;
    }

    state.viewItems.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "fg-card";
      card.dataset.path = item.path;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "grid-check";
      cb.checked = state.selected.has(item.path);
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) state.selected.add(item.path);
        else state.selected.delete(item.path);
        state.lastSelectedIndex = idx;
        updateSelectionVisuals();
      };

      const thumb = makeThumbNode(item, "fg-thumb", 34);
      const name = document.createElement("div");
      name.className = "fg-name";
      name.title = item.name;
      name.textContent = item.name;
      const meta = document.createElement("div");
      meta.className = "fg-meta";
      meta.textContent = item.is_dir ? "文件夹" : fmtBytes(item.size);

      card.append(cb, thumb, name, meta);
      card.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || state.selected.size > 0) {
          handleSelectClick(idx, item, e);
        } else {
          openItem(item);
        }
      };
      card.oncontextmenu = (e) => {
        e.preventDefault();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          state.lastSelectedIndex = idx;
          updateSelectionVisuals();
        }
        showContextMenu(e.clientX, e.clientY, item);
      };
      grid.appendChild(card);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Clipboard & Batch Actions
  function setClipboard(mode, paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    state.clipboard = { mode, paths: list };
    state.selected.clear();
    updateSelectionVisuals();
    toast(mode === "cut" ? `已剪切 ${list.length} 项，前往目标目录粘贴` : `已复制 ${list.length} 项，前往目标目录粘贴`);
  }

  async function pasteClipboard(targetDir) {
    const dest = targetDir || state.currentDir;
    const { mode, paths } = state.clipboard;
    if (!mode || !paths.length) return;
    const endpoint = mode === "cut" ? "/api/files/move" : "/api/files/copy";
    toast(mode === "cut" ? "正在移动..." : "正在复制...");
    try {
      const res = await api(endpoint, { method: "POST", body: JSON.stringify({ paths, dest_dir: dest }) });
      if (mode === "cut") {
        state.clipboard = { mode: null, paths: [] };
        toast(`已移动 ${res.moved ?? paths.length} 项`);
      } else {
        toast(`已复制 ${res.copied ?? paths.length} 项`);
      }
      loadFiles(state.currentDir);
    } catch (e) { toast(`失败：${e.message}`); }
  }

  async function renameSingle(path) {
    const targetPath = path || Array.from(state.selected)[0];
    if (!targetPath) return;
    const oldName = targetPath.split("/").pop();
    const nn = prompt("输入新名称：", oldName);
    if (!nn || nn === oldName) return;
    try {
      await api("/api/files/rename", { method: "POST", body: JSON.stringify({ path: targetPath, new_name: nn }) });
      toast("重命名成功");
      loadFiles(state.currentDir);
    } catch (e) { toast(e.message); }
  }

  async function deleteSelected(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    const label = list.length === 1 ? `"${list[0].split("/").pop()}"` : `选中的 ${list.length} 个项目`;
    if (!confirm(`确定删除 ${label} 吗？`)) return;
    try {
      await api("/api/files/batch_delete", { method: "POST", body: JSON.stringify({ paths: list }) });
      if (state.clipboard.paths.length) {
        state.clipboard.paths = state.clipboard.paths.filter((p) => !list.includes(p));
        if (!state.clipboard.paths.length) state.clipboard.mode = null;
      }
      toast(`已删除 ${list.length} 项`);
      loadFiles(state.currentDir);
    } catch (e) { toast(`删除失败：${e.message}`); }
  }

  // Move / Copy Directory Modal
  async function openMoveModal(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    state.movePendingPaths = list;
    state.moveTargetDir = state.currentDir;
    $("#move-modal-title").textContent = `移动 / 复制 ${list.length} 项`;
    $("#move-target-preview").textContent = `目标：${state.moveTargetDir}`;
    const box = $("#move-dir-list");
    box.innerHTML = `<div class="empty-state">加载目录树...</div>`;
    $("#move-modal").classList.remove("hidden");

    try {
      const data = await api("/api/files/dirs");
      box.innerHTML = "";
      for (const d of data.dirs || ["/"]) {
        const btn = document.createElement("button");
        btn.className = `dir-pick ${d === state.moveTargetDir ? "active" : ""}`;
        const depth = d === "/" ? 0 : d.replace(/^\/+/, "").split("/").length;
        btn.style.paddingLeft = `${12 + depth * 16}px`;
        btn.innerHTML = `${svgFileIcon("dir", 18)}<span>${d === "/" ? "NAS 根目录 (/)" : escapeHtml(d)}</span>`;
        btn.onclick = () => {
          state.moveTargetDir = d;
          $("#move-target-preview").textContent = `目标：${d}`;
          $$("#move-dir-list .dir-pick").forEach((x) => x.classList.remove("active"));
          btn.classList.add("active");
        };
        box.appendChild(btn);
      }
    } catch (e) {
      box.innerHTML = `<div class="form-error" style="padding:16px;">${e.message}</div>`;
    }
  }

  function closeMoveModal() { $("#move-modal").classList.add("hidden"); }

  async function executeModalTransfer(mode) {
    const endpoint = mode === "move" ? "/api/files/move" : "/api/files/copy";
    closeMoveModal();
    toast(mode === "move" ? "正在移动..." : "正在复制...");
    try {
      await api(endpoint, { method: "POST", body: JSON.stringify({ paths: state.movePendingPaths, dest_dir: state.moveTargetDir }) });
      toast(mode === "move" ? `已移动到 ${state.moveTargetDir}` : `已复制到 ${state.moveTargetDir}`);
      loadFiles(state.currentDir);
    } catch (e) { toast(`操作失败：${e.message}`); }
  }

  // Context Menu (Desktop) / Bottom Action Sheet (Mobile)
  function hideContextMenu() {
    $("#context-menu").classList.add("hidden");
    $("#ctx-backdrop").classList.add("hidden");
  }

  function showContextMenu(x, y, item) {
    const menu = $("#context-menu");
    menu.innerHTML = "";

    const selCount = state.selected.size;
    const hdr = document.createElement("div");
    hdr.className = "ctx-header";
    hdr.textContent = item ? (selCount > 1 ? `已选 ${selCount} 个项目` : item.name) : "当前目录操作";
    menu.appendChild(hdr);

    const addBtn = (label, shortcut, handler, isDanger = false) => {
      const b = document.createElement("button");
      b.className = `ctx-item ${isDanger ? "danger" : ""}`;
      b.innerHTML = `<span>${label}</span>${shortcut ? `<span class="ctx-kbd">${shortcut}</span>` : ""}`;
      b.onclick = () => { hideContextMenu(); handler(); };
      menu.appendChild(b);
    };
    const addSep = () => {
      const s = document.createElement("div");
      s.className = "ctx-sep";
      menu.appendChild(s);
    };

    if (item) {
      if (selCount === 1) {
        addBtn(item.is_dir ? "打开文件夹" : "打开 / 预览", "", () => openItem(item));
        if (!item.is_dir) {
          addBtn("下载原文件", "", () => window.open(`/api/files/raw?path=${encodeURIComponent(item.path)}&download=1`, "_blank"));
        }
        addSep();
      }
      addBtn(selCount > 1 ? `复制 (${selCount}项)` : "复制", "Ctrl+C", () => setClipboard("copy"));
      addBtn(selCount > 1 ? `剪切 (${selCount}项)` : "剪切", "Ctrl+X", () => setClipboard("cut"));
      addBtn("移动到...", "", () => openMoveModal());
      if (state.clipboard.paths.length) {
        addBtn("粘贴到此目录", "Ctrl+V", () => pasteClipboard());
      }
      addSep();
      if (selCount === 1) addBtn("重命名", "F2", () => renameSingle(item.path));
      addBtn(selCount > 1 ? `删除 (${selCount}项)` : "删除", "Del", () => deleteSelected(), true);
    } else {
      if (state.clipboard.paths.length) {
        addBtn(`粘贴 (${state.clipboard.paths.length}项)`, "Ctrl+V", () => pasteClipboard());
        addSep();
      }
      addBtn("新建文件夹", "", () => $("#btn-mkdir").click());
      addBtn("刷新列表", "", () => loadFiles(state.currentDir));
    }

    const isMobile = window.innerWidth <= 768;
    if (isMobile) $("#ctx-backdrop").classList.remove("hidden");
    menu.classList.remove("hidden");
    if (!isMobile) {
      const mw = menu.offsetWidth || 190;
      const mh = menu.offsetHeight || 220;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - mw - 10))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - mh - 10))}px`;
    }
  }

  function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const queue = $("#upload-queue");
    queue.classList.remove("hidden");

    (async () => {
      for (const file of files) {
        const row = document.createElement("div");
        row.className = "upload-item";
        row.innerHTML = `<div class="upload-row"><span>${escapeHtml(file.name)} (${fmtBytes(file.size)})</span><span class="up-pct">0%</span></div><div class="upload-track"><div class="upload-fill"></div></div>`;
        queue.prepend(row);
        const pctEl = row.querySelector(".up-pct");
        const barEl = row.querySelector(".upload-fill");

        try {
          await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("POST", `/api/files/upload?dir=${encodeURIComponent(state.currentDir)}&name=${encodeURIComponent(file.name)}`);
            xhr.withCredentials = true;
            xhr.upload.onprogress = (ev) => {
              if (ev.lengthComputable) {
                const p = Math.round((ev.loaded / ev.total) * 100);
                pctEl.textContent = `${p}%`;
                barEl.style.width = `${p}%`;
              }
            };
            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                pctEl.textContent = "完成";
                barEl.style.width = "100%";
                resolve();
              } else reject(new Error(xhr.responseText || `HTTP ${xhr.status}`));
            };
            xhr.onerror = () => reject(new Error("网络中断"));
            xhr.send(file);
          });
        } catch (e) {
          pctEl.textContent = `失败`;
          barEl.style.background = "#f43f5e";
        }
      }
      toast("上传完成");
      loadFiles(state.currentDir);
    })();
  }

  // ================= Media & Photos =================
  async function loadMedia() {
    try {
      state.mediaData = await api("/api/media");
      renderMedia();
    } catch (e) { toast(`扫描失败：${e.message}`); }
  }

  function renderMedia() {
    const grid = $("#media-grid");
    grid.innerHTML = "";
    const q = state.mediaSearch.trim().toLowerCase();
    const isPhoto = state.mediaTab === "photos";
    grid.classList.toggle("photo-wall", isPhoto);

    let list = isPhoto ? (state.mediaData.photos || []) : (state.mediaData.videos || []);
    if (!isPhoto && state.mediaTab !== "all-video") {
      list = list.filter((v) => v.folder === state.mediaTab);
    }
    if (q) list = list.filter((x) => x.name.toLowerCase().includes(q));

    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂无内容，可通过磁力下载或文件管理上传影片与照片</div>`;
      return;
    }

    for (const item of list) {
      const tile = document.createElement("button");
      tile.className = "media-tile";
      const thumbUrl = `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.mtime}`;
      tile.innerHTML = `
        <img src="${thumbUrl}" loading="lazy" decoding="async" alt="" onerror="this.style.opacity='0'" />
        ${isPhoto ? "" : `<span class="media-ext">${escapeHtml(item.ext)}</span><div class="play-pill">${ICON_PLAY_LG}</div>`}
        <div class="media-caption">
          <div class="media-title">${escapeHtml(item.name)}</div>
          <div class="media-sub"><span>${escapeHtml(item.folder)}</span><span>${fmtBytes(item.size)}</span></div>
        </div>
      `;
      tile.onclick = () => {
        const mapped = list.map((x) => ({ ...x, category: isPhoto ? "image" : "video" }));
        const idx = mapped.findIndex((x) => x.path === item.path);
        openPreviewList(mapped, idx >= 0 ? idx : 0);
      };
      grid.appendChild(tile);
    }
  }

  // ================= Lightbox & Swipe =================
  function openPreviewList(items, index) {
    state.previewList = items || [];
    state.previewIndex = Math.max(0, Math.min(index, state.previewList.length - 1));
    renderCurrentPreview();
  }

  const VIDEO_MODE_META = {
    raw: { label: "📦 原画直出", next: "remux" },
    remux: { label: "⚡ 实时转封装", next: "transcode" },
    transcode: { label: "🔄 兼容转码", next: "raw" },
  };
  const REMUX_DEFAULT_EXTS = /\.(mkv|mov|avi|flv|ts)$/i;

  function renderCurrentPreview(forcedVideoMode = "") {
    const item = state.previewList[state.previewIndex];
    if (!item) return;
    const rawUrl = `/api/files/raw?path=${encodeURIComponent(item.path)}`;
    const dlUrl = `${rawUrl}&download=1`;
    const shareUrl = `${location.origin}${rawUrl}&token=${encodeURIComponent(item.token || "")}`;

    state.activeModalLink = shareUrl;
    const counter = state.previewList.length > 1 ? ` · ${state.previewIndex + 1}/${state.previewList.length}` : "";
    $("#modal-title").textContent = `${item.name}${counter}`;
    $("#modal-download").href = dlUrl;
    $("#modal-prev").classList.toggle("hidden", state.previewList.length <= 1);
    $("#modal-next").classList.toggle("hidden", state.previewList.length <= 1);

    const modeBtn = $("#modal-video-mode");
    const body = $("#modal-body");
    if (item.category === "video") {
      const mode = forcedVideoMode || (REMUX_DEFAULT_EXTS.test(item.path || item.name || "") ? "remux" : "raw");
      const playUrl = mode === "raw"
        ? rawUrl
        : `/api/files/remux?path=${encodeURIComponent(item.path)}&mode=${mode}`;
      if (modeBtn) {
        modeBtn.classList.remove("hidden");
        modeBtn.textContent = VIDEO_MODE_META[mode].label;
        modeBtn.onclick = () => {
          const nxt = VIDEO_MODE_META[mode].next;
          toast(`切换为：${VIDEO_MODE_META[nxt].label}`);
          renderCurrentPreview(nxt);
        };
      }
      body.innerHTML = `<video src="${playUrl}" controls autoplay playsinline></video>`;
      const vid = body.querySelector("video");
      if (vid) {
        vid.onerror = () => {
          if (mode === "remux") {
            toast("视频编码浏览器不原生支持，点右上角可切换「🔄 兼容转码」");
          } else if (mode === "raw") {
            toast("原画格式浏览器不兼容，点右上角可切换「⚡ 实时转封装」或「🔄 兼容转码」");
          }
        };
      }
    } else if (item.category === "audio") {
      if (modeBtn) modeBtn.classList.add("hidden");
      body.innerHTML = `<div style="text-align:center;width:100%;padding:32px;">${svgFileIcon("audio", 56)}<div style="margin-top:20px;"><audio src="${rawUrl}" controls autoplay style="width:88%;max-width:480px;"></audio></div></div>`;
    } else {
      if (modeBtn) modeBtn.classList.add("hidden");
      body.innerHTML = `<img src="${rawUrl}" alt="" />`;
    }
    $("#player-modal").classList.remove("hidden");
    syncNavGuard();

    if (state.previewList.length > 1) {
      [-1, 1].forEach((offset) => {
        const nb = state.previewList[(state.previewIndex + offset + state.previewList.length) % state.previewList.length];
        if (nb && nb.category === "image") {
          const pre = new Image();
          pre.src = `/api/files/raw?path=${encodeURIComponent(nb.path)}`;
        }
      });
    }
  }

  function stepPreview(delta) {
    if (state.previewList.length <= 1) return;
    resetLbZoom(false);
    state.previewIndex = (state.previewIndex + delta + state.previewList.length) % state.previewList.length;
    renderCurrentPreview();
  }

  const lbZoom = { scale: 1, tx: 0, ty: 0 };
  function resetLbZoom(animate = false) {
    lbZoom.scale = 1;
    lbZoom.tx = 0;
    lbZoom.ty = 0;
    const img = $("#modal-body img");
    if (img) {
      img.style.transition = animate ? "transform 0.2s ease" : "none";
      img.style.transform = "";
    }
  }
  function applyLbZoom(animate = false) {
    const img = $("#modal-body img");
    if (!img) return;
    const maxPanX = Math.max(0, (img.offsetWidth * lbZoom.scale - window.innerWidth) / 2 + 80);
    const maxPanY = Math.max(0, (img.offsetHeight * lbZoom.scale - window.innerHeight) / 2 + 80);
    if (lbZoom.scale <= 1.01) {
      lbZoom.scale = 1;
      lbZoom.tx = 0;
      lbZoom.ty = 0;
    } else {
      lbZoom.tx = Math.max(-maxPanX, Math.min(maxPanX, lbZoom.tx));
      lbZoom.ty = Math.max(-maxPanY, Math.min(maxPanY, lbZoom.ty));
    }
    img.style.transition = animate ? "transform 0.2s ease" : "none";
    img.style.transform = lbZoom.scale === 1 ? "" : `translate3d(${lbZoom.tx}px, ${lbZoom.ty}px, 0) scale(${lbZoom.scale})`;
  }

  function closePreview() {
    resetLbZoom(false);
    $("#modal-body").innerHTML = "";
    $("#player-modal").classList.add("hidden");
    state.previewList = [];
    state.previewIndex = -1;
  }

  // ================= Comics Shelf & Reader =================
  const ICON_DL_SM = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`;

  async function openPicaConfigModal() {
    try {
      const cfg = await api("/api/pica/config");
      state.picaLoggedIn = !!cfg.logged_in;
      $("#pica-account").value = cfg.account || "";
      $("#pica-password").value = "";
      $("#pica-proxy").value = cfg.proxy || "";
      $("#pica-channel").value = String(cfg.channel || 2);
      $("#pica-quality").value = cfg.image_quality || "original";
    } catch (_) {}
    $("#pica-config-modal").classList.remove("hidden");
  }

  function closePicaConfigModal() {
    $("#pica-config-modal").classList.add("hidden");
  }

  async function ensureVeneraSources() {
    if (state.veneraSourcesLoaded) return;
    try {
      const data = await api("/api/venera/sources");
      const list = data.sources || [];
      const grp = $("#venera-optgroup");
      if (grp) {
        grp.label = `Venera 漫画源 (${list.length})`;
        grp.innerHTML = "";
        for (const s of list) {
          const opt = document.createElement("option");
          opt.value = `venera:${s.key}`;
          opt.textContent = s.name;
          grp.appendChild(opt);
        }
      }
      state.veneraSourcesLoaded = true;
    } catch (_) {}
  }

  const JM_CATEGORIES = [
    { id: "all", name: "全部" },
    { id: "doujin", name: "同人" },
    { id: "single", name: "单本" },
    { id: "short", name: "短篇" },
    { id: "hanman", name: "韩漫" },
    { id: "meiman", name: "美漫" },
    { id: "cosplay", name: "Cosplay" },
    { id: "another", name: "其他" },
  ];

  const MD_CATEGORIES = [
    { id: "all", name: "全部" },
    { id: "391b0423-d847-456f-aff0-8b0cfc03066b", name: "动作" },
    { id: "423e2eae-a7a2-4a8b-ac03-a8351462d71d", name: "恋爱" },
    { id: "4d32cc48-9f00-4cca-9b5a-a839f0764984", name: "搞笑" },
    { id: "cdc58593-87dd-415e-bbc0-2ec27bf404cc", name: "奇幻" },
    { id: "ace04997-f6bd-436e-b261-779182193d3d", name: "异世界" },
    { id: "256c8bd9-4904-4360-bf4f-508a76d67183", name: "科幻" },
    { id: "e5301a23-ebd9-49dd-a0cb-2add944c7fe9", name: "日常" },
    { id: "87cc87cd-a395-47af-b27a-93258283bbc6", name: "冒险" },
    { id: "ee968100-4191-4968-93d3-f82d72be7e46", name: "悬疑" },
    { id: "cdad7e68-1419-41dd-bdce-27753074a640", name: "恐怖" },
    { id: "caaa44eb-cd40-4177-b930-79d3ef2afe87", name: "校园" },
  ];

  async function ensurePicaCategories() {
    if (state.picaCatsLoaded) return;
    try {
      const data = await api("/api/pica/categories");
      state.picaCategories = (data.categories || []).map((c) => ({ id: c, name: c }));
      state.picaCatsLoaded = true;
    } catch { /* ignore */ }
  }

  function renderComicCategoryBar(provider, isLocal, isFav) {
    const bar = $("#comic-cat-bar");
    if (!bar) return;
    if (isLocal || isFav || provider.startsWith("venera:")) {
      bar.classList.add("hidden");
      return;
    }
    let cats = [];
    if (provider === "pica") {
      cats = [{ id: "all", name: "全部排行" }, ...state.picaCategories];
    } else if (provider === "jm") {
      cats = JM_CATEGORIES;
    } else if (provider === "mangadex") {
      cats = MD_CATEGORIES;
    }
    if (cats.length <= 1) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = cats.map((c) =>
      `<button class="comic-cat-chip${state.comicCategory === c.id ? " active" : ""}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`
    ).join("");
    bar.querySelectorAll(".comic-cat-chip").forEach((btn) => {
      btn.onclick = () => {
        const nextCat = btn.dataset.cat || "all";
        if (nextCat === state.comicCategory) return;
        state.comicCategory = nextCat;
        loadComics(false);
      };
    });
  }

  function updateLoadMoreUI() {
    const wrap = $("#comic-more-wrap");
    const btn = $("#btn-comic-more");
    if (!wrap || !btn) return;
    if (!state.comicHasMore || !state.comicBooks.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    btn.disabled = state.comicLoadingMore;
    btn.textContent = state.comicLoadingMore ? "正在加载更多..." : `加载更多（当前已显示 ${state.comicBooks.length} 本）`;
  }

  function mergeBooks(existing, incoming) {
    const seen = new Set(existing.map((b) => `${b.source || ""}:${b.id}`));
    const merged = [...existing];
    let added = 0;
    for (const b of incoming) {
      const k = `${b.source || ""}:${b.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(b);
        added++;
      }
    }
    return { merged, added };
  }

  async function loadComics(append = false) {
    await ensureVeneraSources();
    const shelf = $("#comic-shelf");
    const provider = $("#comic-provider").value || "pica";
    state.comicProvider = provider;
    const isLocal = state.comicTab === "local";
    const isFav = state.comicTab === "favorites";
    const isPica = provider === "pica" && !isLocal;
    const isJM = provider === "jm" && !isLocal;
    const isMD = provider === "mangadex" && !isLocal;
    const isVenera = provider.startsWith("venera:") && !isLocal;

    const picaHasCat = isPica && state.comicCategory !== "all";
    $("#comic-lang").classList.toggle("hidden", !isMD);
    $("#pica-tt").classList.toggle("hidden", !(isPica && state.comicTab === "popular" && !picaHasCat));
    $("#pica-sort").classList.toggle("hidden", !(isPica && !isFav && (picaHasCat || state.comicTab === "latest")));
    $("#jm-time").classList.toggle("hidden", !(isJM && state.comicTab === "popular"));
    $("#btn-pica-config").classList.toggle("hidden", isLocal);
    $("#btn-pica-punch").classList.toggle("hidden", provider !== "pica");

    if (append) {
      if (state.comicLoadingMore || !state.comicHasMore) return;
      state.comicLoadingMore = true;
      state.comicPage += 1;
      updateLoadMoreUI();
    } else {
      state.comicPage = 1;
      state.comicHasMore = false;
      state.comicLoadingMore = false;
      shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载书架...</div>`;
      $("#comic-more-wrap").classList.add("hidden");
    }
    refreshComicDownloads();

    const page = state.comicPage;
    try {
      if (isLocal) {
        renderComicCategoryBar(provider, true, false);
        const data = await api("/api/comics/local");
        const q = $("#comic-search").value.trim().toLowerCase();
        state.comicBooks = (data.books || [])
          .filter((b) => !q || b.title.toLowerCase().includes(q))
          .map((b) => ({ ...b, source: "local" }));
        state.comicHasMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isVenera) {
        renderComicCategoryBar(provider, false, isFav);
        const vKey = provider.slice("venera:".length);
        if (!append) {
          const favData = await api("/api/comics/favorites").catch(() => ({ books: [] }));
          state.comicFavs = favData.books || [];
        }
        const q = $("#comic-search").value.trim();
        let incoming = [];
        if (q) {
          const data = await api(`/api/venera/search?key=${encodeURIComponent(vKey)}&q=${encodeURIComponent(q)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = incoming.length >= 10;
        } else if (isFav) {
          incoming = state.comicFavs.filter((b) => b.source === provider);
          state.comicHasMore = false;
        } else {
          const data = await api(`/api/venera/explore?key=${encodeURIComponent(vKey)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = incoming.length >= 10;
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isPica) {
        if (!append) {
          const cfg = await api("/api/pica/config");
          state.picaLoggedIn = !!cfg.logged_in;
          if (!state.picaLoggedIn) {
            renderComicCategoryBar(provider, false, true);
            shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">尚未登录 Pica (哔咔) 账号。<div style="margin-top:12px;"><button class="btn btn-primary btn-sm" id="inline-pica-login">配置账号并登录</button></div></div>`;
            const btn = $("#inline-pica-login");
            if (btn) btn.onclick = openPicaConfigModal;
            return;
          }
          await ensurePicaCategories();
        }
        renderComicCategoryBar(provider, false, isFav);
        const q = $("#comic-search").value.trim();
        const cat = state.comicCategory;
        const sort = $("#pica-sort").value || (state.comicTab === "latest" ? "dd" : "ld");
        let incoming = [];
        if (q) {
          const data = await api(`/api/pica/search?q=${encodeURIComponent(q)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (isFav) {
          const data = await api(`/api/pica/favorites?page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (cat !== "all") {
          const data = await api(`/api/pica/comics?c=${encodeURIComponent(cat)}&s=${encodeURIComponent(sort)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (state.comicTab === "latest") {
          const data = await api(`/api/pica/comics?s=dd&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else {
          // Popular: page 1 shows official leaderboard, Load More continues into paginated most-liked comics
          if (page === 1) {
            const tt = $("#pica-tt").value || "H24";
            const data = await api(`/api/pica/leaderboard?tt=${encodeURIComponent(tt)}`);
            incoming = data.books || [];
            state.comicHasMore = true;
          } else {
            const data = await api(`/api/pica/comics?s=ld&page=${page - 1}`);
            incoming = data.books || [];
            state.comicHasMore = (page - 1) < (data.pages || 1);
          }
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isJM) {
        renderComicCategoryBar(provider, false, isFav);
        if (!append) {
          const favData = await api("/api/comics/favorites").catch(() => ({ books: [] }));
          state.comicFavs = favData.books || [];
        }
        const q = $("#comic-search").value.trim();
        const cat = state.comicCategory || "all";
        let incoming = [];
        if (q) {
          const data = await api(`/api/jm/search?q=${encodeURIComponent(q)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = incoming.length >= 20;
        } else if (isFav) {
          incoming = state.comicFavs.filter((b) => b.source === "jm");
          state.comicHasMore = false;
        } else if (state.comicTab === "latest") {
          const data = await api(`/api/jm/rank?time=all&order=latest&category=${encodeURIComponent(cat)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = incoming.length >= 20;
        } else {
          const t = $("#jm-time").value || "week";
          const data = await api(`/api/jm/rank?time=${encodeURIComponent(t)}&order=view&category=${encodeURIComponent(cat)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = incoming.length >= 20;
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      // MangaDex
      renderComicCategoryBar(provider, false, isFav);
      if (!append) {
        const favData = await api("/api/comics/favorites").catch(() => ({ books: [] }));
        state.comicFavs = favData.books || [];
      }
      if (isFav) {
        const q = $("#comic-search").value.trim().toLowerCase();
        state.comicBooks = state.comicFavs.filter((b) => b.source !== "jm" && (!q || (b.title || "").toLowerCase().includes(q)));
        state.comicHasMore = false;
      } else {
        const q = $("#comic-search").value.trim();
        const lang = $("#comic-lang").value;
        const tag = state.comicCategory || "all";
        const data = await api(`/api/comics/online/search?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}&sort=${encodeURIComponent(state.comicTab)}&tag=${encodeURIComponent(tag)}&page=${page}`);
        const incoming = (data.books || []).map((b) => ({ ...b, source: "online" }));
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicHasMore = incoming.length >= 30;
      }
      state.comicLoadingMore = false;
      renderComicShelf();
      updateLoadMoreUI();
    } catch (e) {
      state.comicLoadingMore = false;
      if (append) {
        state.comicPage = Math.max(1, state.comicPage - 1);
        toast(`加载更多失败：${e.message}`);
        updateLoadMoreUI();
      } else {
        shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
      }
    }
  }

  async function refreshComicDownloads() {
    try {
      const data = await api("/api/comics/downloads");
      const tasks = data.tasks || [];
      const banner = $("#comic-dl-banner");
      const active = tasks.filter((t) => t.status === "running");
      const recent = tasks.slice(0, 2);
      if (!recent.length) {
        banner.classList.add("hidden");
        clearInterval(state.comicDlTimer);
        state.comicDlTimer = null;
        return;
      }
      banner.classList.remove("hidden");
      banner.innerHTML = recent.map((t) => {
        const pct = t.total ? Math.round((t.done / t.total) * 100) : 0;
        const st = t.status === "running"
          ? `正在缓存 ${t.current || ""} (${t.done}/${t.total})`
          : `已完成 ${t.done}/${t.total}` + (t.skipped ? ` · 跳过重复 ${t.skipped}` : "") + (t.failed ? ` · 失败 ${t.failed}` : "");
        return `<div class="comic-dl-row"><span><strong>${escapeHtml(t.manga_title)}</strong> ${t.pack_cbz ? "[CBZ]" : ""}</span><span>${escapeHtml(st)} (${pct}%)</span></div>`;
      }).join("");
      if (active.length && !state.comicDlTimer) {
        state.comicDlTimer = setInterval(refreshComicDownloads, 2500);
      } else if (!active.length && state.comicDlTimer) {
        clearInterval(state.comicDlTimer);
        state.comicDlTimer = null;
      }
    } catch (_) {}
  }

  function renderComicShelf() {
    const shelf = $("#comic-shelf");
    shelf.innerHTML = "";
    const tab = state.comicTab;
    if (!state.comicBooks.length) {
      const emptyMsg = tab === "favorites"
        ? "收藏夹为空，点开任意漫画点击「收藏」即可追更"
        : tab === "local"
          ? "本地书架为空。可在「热门排行」批量缓存漫画，或把文件夹 / .cbz / .zip 放入 /sdcard/NAS/Comics"
          : "未找到相关漫画，试试换个关键词或切换「全部语言」";
      shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${emptyMsg}</div>`;
      return;
    }

    async function deleteLocalComic(book, closeModal = false) {
      if (!confirm(`确定永久删除本地漫画「${book.title}」吗？\n路径：${book.id}`)) return;
      try {
        await api("/api/comics/local/delete", {
          method: "POST",
          body: JSON.stringify({ id: book.id }),
        });
        toast(`已删除「${book.title}」`);
        if (closeModal) $("#comic-detail-modal").classList.add("hidden");
        loadComics();
      } catch (e) {
        toast(e.message || "删除失败");
      }
    }

    for (const book of state.comicBooks) {
      const src = book.source || (tab === "local" ? "local" : "online");
      const card = document.createElement("button");
      card.className = "comic-card";
      const badge = src === "online"
        ? (book.year || book.status || "在线")
        : (book.progress ? `读至 ${book.progress.chapter_title || ""}` : `${book.chapters_count || 1} 话`);
      card.innerHTML = `
        <img src="${book.cover || ""}" loading="lazy" decoding="async" alt="" onerror="this.style.opacity='0'" />
        ${src === "local" ? `<span class="comic-card-del" title="删除本地漫画">✕</span>` : ""}
        ${badge ? `<span class="comic-card-badge">${escapeHtml(String(badge))}</span>` : ""}
        <div class="comic-card-overlay">
          <div class="comic-card-title">${escapeHtml(book.title)}</div>
        </div>
      `;
      if (src === "local") {
        const delEl = card.querySelector(".comic-card-del");
        if (delEl) {
          delEl.onclick = (e) => {
            e.stopPropagation();
            deleteLocalComic(book, false);
          };
        }
      }
      card.onclick = () => openComicDetail(book, src);
      shelf.appendChild(card);
    }
  }

  function isBookFavorited(id, source) {
    return state.comicFavs.some((f) => f.id === id && f.source === source);
  }

  async function openComicDetail(book, source) {
    const isPica = source === "pica";
    const isJM = source === "jm";
    const isVenera = String(source || "").startsWith("venera:");
    const vKey = isVenera ? source.slice("venera:".length) : "";
    const isOnline = source === "online" || isPica || isJM || isVenera;
    $("#comic-detail-title").textContent = isPica ? "Pica (哔咔)" : isJM ? `JMComic · JM${book.id}` : isVenera ? `Venera · ${vKey}` : source === "online" ? "在线漫画 · MangaDex" : "本地漫画";
    $("#comic-detail-name").textContent = book.title;
    $("#comic-detail-cover").src = book.cover || "";
    $("#comic-detail-desc").textContent = book.desc || (source === "local" ? `本地路径：${book.id}` : "暂无简介");
    const tagsEl = $("#comic-detail-tags");
    tagsEl.innerHTML = (book.tags || []).map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");

    const favBtn = $("#btn-comic-fav");
    if (isPica) {
      favBtn.textContent = "★ 切换哔咔收藏";
      favBtn.className = "btn btn-sm btn-soft";
      favBtn.onclick = async () => {
        try {
          const res = await api("/api/pica/fav", { method: "POST", body: JSON.stringify({ id: book.id }) });
          toast(res.action === "favourite" ? "已加入哔咔收藏夹" : "已从哔咔收藏夹移除");
        } catch (e) { toast(e.message); }
      };
    } else {
      const updateFavBtn = () => {
        const f = isBookFavorited(book.id, source);
        favBtn.textContent = f ? "★ 已收藏" : "☆ 收藏";
        favBtn.className = `btn btn-sm ${f ? "btn-primary" : "btn-soft"}`;
      };
      updateFavBtn();
      favBtn.onclick = async () => {
        try {
          const res = await api("/api/comics/favorites", {
            method: "POST",
            body: JSON.stringify({ action: "toggle", book: { ...book, source } }),
          });
          state.comicFavs = res.books || [];
          updateFavBtn();
          toast(res.favorited ? "已加入收藏夹" : "已取消收藏");
          if (state.comicTab === "favorites") loadComics();
        } catch (e) { toast(e.message); }
      };
    }

    $("#btn-comic-batch-dl").classList.toggle("hidden", !isOnline);
    $("#comic-cbz-wrap").classList.toggle("hidden", !isOnline);
    const delBtn = $("#btn-comic-delete");
    if (delBtn) {
      delBtn.classList.toggle("hidden", source !== "local");
      delBtn.onclick = async () => {
        if (!confirm(`确定永久删除本地漫画「${book.title}」吗？\n路径：${book.id}`)) return;
        try {
          await api("/api/comics/local/delete", {
            method: "POST",
            body: JSON.stringify({ id: book.id }),
          });
          toast(`已删除「${book.title}」`);
          $("#comic-detail-modal").classList.add("hidden");
          loadComics();
        } catch (e) {
          toast(e.message || "删除失败");
        }
      };
    }

    const chBox = $("#comic-chapter-list");
    chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载章节列表...</div>`;
    $("#comic-detail-modal").classList.remove("hidden");
    syncNavGuard();

    try {
      let chapters = [];
      let progress = null;
      if (isPica) {
        const data = await api(`/api/pica/chapters?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      } else if (isJM) {
        const data = await api(`/api/jm/chapters?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
        if (data.desc) $("#comic-detail-desc").textContent = data.desc;
        if (data.tags && data.tags.length) {
          tagsEl.innerHTML = data.tags.map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");
        }
      } else if (isVenera) {
        const data = await api(`/api/venera/detail?key=${encodeURIComponent(vKey)}&id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
        if (data.cover) $("#comic-detail-cover").src = data.cover;
        if (data.desc) $("#comic-detail-desc").textContent = data.desc;
        if (data.tags && data.tags.length) {
          tagsEl.innerHTML = data.tags.map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");
        }
      } else if (source === "online") {
        const lang = $("#comic-lang").value;
        const data = await api(`/api/comics/online/chapters?id=${encodeURIComponent(book.id)}&lang=${encodeURIComponent(lang)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      } else {
        const data = await api(`/api/comics/local/detail?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      }
      state.comicDetail = { source, id: book.id, title: book.title, cover: book.cover, desc: book.desc, tags: book.tags, chapters, progress };
      renderComicChapters();

      $("#btn-comic-batch-dl").onclick = async () => {
        if (!chapters.length) return;
        const packCbz = $("#comic-pack-cbz").checked;
        if (!confirm(`确定在后台批量缓存《${book.title}》共 ${chapters.length} 话到本地 /Comics${packCbz ? "（自动打包 CBZ 并跳过已下载章节）" : ""}吗？`)) return;
        try {
          if (isPica) {
            await api("/api/pica/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                book_id: book.id,
                chapters: chapters.map((c) => ({ order: c.order, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else if (isJM) {
            await api("/api/jm/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else if (isVenera) {
            await api("/api/venera/batch_download", {
              method: "POST",
              body: JSON.stringify({
                key: vKey,
                manga_title: book.title,
                comic_id: book.id,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else {
            await api("/api/comics/online/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          }
          toast("已加入后台批量下载队列");
          closeComicDetail();
          refreshComicDownloads();
        } catch (ex) { toast(ex.message); }
      };
    } catch (e) {
      chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载章节失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderComicChapters() {
    const d = state.comicDetail;
    const chBox = $("#comic-chapter-list");
    chBox.innerHTML = "";
    const btnCont = $("#btn-comic-continue");

    if (!d || !d.chapters.length) {
      chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂无可用章节（可尝试切换语言为「全部语言」）</div>`;
      btnCont.disabled = true;
      return;
    }

    btnCont.disabled = false;
    let resumeIdx = 0;
    let resumePage = 0;
    if (d.progress && d.progress.chapter_id != null) {
      const found = d.chapters.findIndex((c) => String(c.id) === String(d.progress.chapter_id));
      if (found >= 0) {
        resumeIdx = found;
        resumePage = Math.max(0, parseInt(d.progress.page, 10) || 0);
        btnCont.textContent = `继续阅读 (${d.chapters[found].title} · 第${resumePage + 1}页)`;
      } else {
        btnCont.textContent = "开始阅读";
      }
    } else {
      btnCont.textContent = "开始阅读";
    }
    btnCont.onclick = () => openComicReader(resumeIdx, resumePage);

    const countEl = $("#comic-ch-count");
    if (countEl) countEl.textContent = `章节列表（共 ${d.chapters.length} 话）`;
    const sortBtn = $("#btn-comic-ch-sort");
    if (sortBtn) {
      sortBtn.textContent = state.reader.tocReverse ? "倒序 ↓" : "正序 ↑";
      sortBtn.onclick = () => {
        state.reader.tocReverse = !state.reader.tocReverse;
        try { localStorage.setItem("novanas_ch_reverse", state.reader.tocReverse ? "1" : "0"); } catch {}
        renderComicChapters();
      };
    }

    let indexed = d.chapters.map((ch, idx) => ({ ch, idx }));
    if (state.reader.tocReverse) indexed.reverse();

    indexed.forEach(({ ch, idx }) => {
      const isLastCh = d.progress && d.progress.chapter_id != null && String(d.progress.chapter_id) === String(ch.id);
      const row = document.createElement("div");
      row.className = `ch-row ${isLastCh ? "active" : ""}`;
      const btn = document.createElement("button");
      btn.className = "ch-btn";
      btn.textContent = isLastCh && resumePage > 0 ? `${ch.title} (第${resumePage + 1}页)` : ch.title;
      btn.title = ch.title;
      btn.onclick = () => openComicReader(idx, isLastCh ? resumePage : 0);
      row.appendChild(btn);

      if (d.source === "online" || d.source === "pica" || d.source === "jm" || String(d.source || "").startsWith("venera:")) {
        const dlBtn = document.createElement("button");
        dlBtn.className = "ch-dl-btn";
        dlBtn.innerHTML = ICON_DL_SM;
        dlBtn.title = "离线缓存到手机 NAS";
        dlBtn.onclick = async (e) => {
          e.stopPropagation();
          const packCbz = $("#comic-pack-cbz").checked;
          toast(`正在缓存 ${ch.title} 到 /Comics...`);
          try {
            let res;
            if (d.source === "pica") {
              res = await api("/api/pica/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, book_id: d.id, order: ch.order, pack_cbz: packCbz }),
              });
            } else if (d.source === "jm") {
              res = await api("/api/jm/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, photo_id: ch.id, pack_cbz: packCbz }),
              });
            } else if (String(d.source).startsWith("venera:")) {
              res = await api("/api/venera/download", {
                method: "POST",
                body: JSON.stringify({ key: d.source.slice("venera:".length), manga_title: d.title, chapter_title: ch.title, comic_id: d.id, ep_id: ch.id, pack_cbz: packCbz }),
              });
            } else {
              res = await api("/api/comics/online/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, chapter_id: ch.id, pack_cbz: packCbz }),
              });
            }
            toast(res.skipped ? `${ch.title} 已存在，自动跳过` : `已缓存 ${res.saved} 页${packCbz ? " (CBZ)" : ""}`);
          } catch (ex) { toast(ex.message); }
        };
        row.appendChild(dlBtn);
      }
      chBox.appendChild(row);
    });
  }

  function closeComicDetail() {
    $("#comic-detail-modal").classList.add("hidden");
  }

  async function openComicReader(chapterIndex, startPage = 0) {
    const d = state.comicDetail;
    if (!d || !d.chapters[chapterIndex]) return;
    closeComicDetail();
    const ch = d.chapters[chapterIndex];
    state.reader.open = true;
    syncNavGuard();
    state.reader.chapterIndex = chapterIndex;
    state.reader.pageIndex = startPage;
    $("#comic-reader").classList.remove("hidden", "bars-hidden");
    $("#reader-title").textContent = `${d.title} · ${ch.title}`;
    $("#reader-prev-ch").disabled = chapterIndex <= 0;
    $("#reader-next-ch").disabled = chapterIndex >= d.chapters.length - 1;

    const stage = $("#reader-stage");
    stage.innerHTML = `<div class="empty-state">正在加载漫画页面...</div>`;

    try {
      let pages = [];
      if (d.source === "local") {
        pages = ch.pages || [];
      } else if (d.source === "pica") {
        const data = await api(`/api/pica/pages?id=${encodeURIComponent(d.id)}&order=${encodeURIComponent(ch.order)}`);
        pages = data.pages || [];
      } else if (d.source === "jm") {
        const data = await api(`/api/jm/pages?pid=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      } else if (String(d.source || "").startsWith("venera:")) {
        const vKey = d.source.slice("venera:".length);
        const data = await api(`/api/venera/pages?key=${encodeURIComponent(vKey)}&id=${encodeURIComponent(d.id)}&ep=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      } else {
        const data = await api(`/api/comics/online/pages?chapter_id=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      }
      state.reader.pages = pages;
      state.reader.pageIndex = Math.max(0, Math.min(startPage, Math.max(0, pages.length - 1)));
      renderReaderStage();
      saveComicProgress();
    } catch (e) {
      stage.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  let _restoringStrip = false;
  let _restoreStripTimer = null;

  function saveComicProgress() {
    const d = state.comicDetail;
    if (!d || !state.reader.open) return;
    const ch = d.chapters[state.reader.chapterIndex];
    if (!ch) return;
    const prog = {
      chapter_id: ch.id,
      chapter_title: ch.title,
      page: state.reader.pageIndex,
      updated: Math.floor(Date.now() / 1000),
    };
    d.progress = prog;
    const key = `${d.source}:${d.id}`;
    fetch("/api/comics/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, chapter_id: ch.id, chapter_title: ch.title, page: state.reader.pageIndex }),
      keepalive: true,
    }).catch(() => {});
  }

  function updateReaderBarUI() {
    const total = Math.max(1, state.reader.pages.length);
    const cur = state.reader.pageIndex + 1;
    $("#reader-slider").max = String(total);
    $("#reader-slider").value = String(cur);
    $("#reader-page-num").textContent = `${cur} / ${total}`;
    $("#reader-mode-btn").textContent = state.reader.mode === "strip" ? "条漫模式" : "翻页模式";
  }

  function renderReaderStage() {
    const stage = $("#reader-stage");
    const pages = state.reader.pages;
    const isStrip = state.reader.mode === "strip";
    stage.className = `reader-stage ${isStrip ? "strip-mode" : "page-mode"}`;
    stage.innerHTML = "";
    updateReaderBarUI();

    if (!pages.length) {
      stage.innerHTML = `<div class="empty-state">此章节暂无图片</div>`;
      return;
    }

    if (isStrip) {
      const targetIdx = state.reader.pageIndex || 0;
      _restoringStrip = targetIdx > 0;
      clearTimeout(_restoreStripTimer);
      let userTouched = false;
      const onUserInteract = () => { userTouched = true; _restoringStrip = false; };
      stage.addEventListener("touchstart", onUserInteract, { once: true, passive: true });
      stage.addEventListener("wheel", onUserInteract, { once: true, passive: true });

      const scrollToTarget = () => {
        if (userTouched || !state.reader.open || state.reader.mode !== "strip") return;
        const t = stage.querySelector(`img[data-page-idx="${targetIdx}"]`);
        if (t) t.scrollIntoView({ behavior: "auto", block: "start" });
      };

      pages.forEach((url, idx) => {
        const img = document.createElement("img");
        img.src = url;
        img.loading = (idx >= targetIdx - 2 && idx <= targetIdx + 5) || idx < 4 ? "eager" : "lazy";
        img.decoding = "async";
        img.dataset.pageIdx = String(idx);
        if (targetIdx > 0 && idx <= targetIdx) {
          img.addEventListener("load", () => { if (_restoringStrip) scrollToTarget(); }, { once: true });
        }
        stage.appendChild(img);
      });
      const d = state.comicDetail;
      if (d && state.reader.chapterIndex < d.chapters.length - 1) {
        const foot = document.createElement("div");
        foot.className = "reader-next-footer";
        const nextCh = d.chapters[state.reader.chapterIndex + 1];
        const btn = document.createElement("button");
        btn.className = "btn btn-primary btn-lg";
        btn.textContent = `下一话：${nextCh.title}`;
        btn.onclick = (e) => { e.stopPropagation(); openComicReader(state.reader.chapterIndex + 1, 0); };
        foot.appendChild(btn);
        stage.appendChild(foot);
      }
      if (targetIdx > 0) {
        requestAnimationFrame(() => {
          scrollToTarget();
          setTimeout(scrollToTarget, 220);
          setTimeout(scrollToTarget, 650);
        });
        _restoreStripTimer = setTimeout(() => { _restoringStrip = false; }, 2200);
        toast(`已恢复至第 ${targetIdx + 1} 页`);
      } else {
        stage.scrollTop = 0;
      }
    } else {
      const img = document.createElement("img");
      img.src = pages[state.reader.pageIndex];
      stage.appendChild(img);
      // Preload next 2 pages
      for (let off = 1; off <= 2; off++) {
        const nu = pages[state.reader.pageIndex + off];
        if (nu) { const pre = new Image(); pre.src = nu; }
      }
    }
  }

  function stepReaderPage(delta) {
    if (!state.reader.open || state.reader.mode !== "page") return;
    const next = state.reader.pageIndex + delta;
    if (next < 0) {
      if (state.reader.chapterIndex > 0) openComicReader(state.reader.chapterIndex - 1, 0);
      else toast("已经是第一页");
      return;
    }
    if (next >= state.reader.pages.length) {
      const d = state.comicDetail;
      if (d && state.reader.chapterIndex < d.chapters.length - 1) openComicReader(state.reader.chapterIndex + 1, 0);
      else toast("已经是最后一页");
      return;
    }
    state.reader.pageIndex = next;
    renderReaderStage();
    saveComicProgress();
  }

  function closeComicReader() {
    closeReaderToc();
    _restoringStrip = false;
    clearTimeout(_restoreStripTimer);
    saveComicProgress();
    state.reader.open = false;
    $("#reader-stage").innerHTML = "";
    $("#comic-reader").classList.add("hidden");
    if (state.comicDetail) renderComicChapters();
  }

  function openReaderToc() {
    const d = state.comicDetail;
    if (!d || !d.chapters) return;
    $("#toc-manga-title").textContent = d.title || "章节目录";
    $("#toc-count").textContent = `共 ${d.chapters.length} 话`;
    $("#toc-search").value = "";
    renderReaderTocList();
    $("#reader-toc-backdrop").classList.remove("hidden");
    $("#reader-toc-drawer").classList.remove("hidden");
    syncNavGuard();
    setTimeout(() => {
      const cur = $("#toc-list .toc-item.current");
      if (cur) cur.scrollIntoView({ block: "center", behavior: "auto" });
    }, 30);
  }

  function closeReaderToc() {
    $("#reader-toc-backdrop").classList.add("hidden");
    $("#reader-toc-drawer").classList.add("hidden");
  }

  function renderReaderTocList() {
    const d = state.comicDetail;
    const box = $("#toc-list");
    if (!d || !box) return;
    const q = ($("#toc-search").value || "").trim().toLowerCase();
    $("#toc-sort-btn").textContent = state.reader.tocReverse ? "倒序 ↓" : "正序 ↑";

    let indexed = d.chapters.map((ch, idx) => ({ ch, idx }));
    if (state.reader.tocReverse) indexed.reverse();
    if (q) indexed = indexed.filter((x) => (x.ch.title || "").toLowerCase().includes(q));

    box.innerHTML = "";
    if (!indexed.length) {
      box.innerHTML = `<div class="empty-state">未找到匹配章节</div>`;
      return;
    }

    for (const { ch, idx } of indexed) {
      const isCur = idx === state.reader.chapterIndex;
      const btn = document.createElement("button");
      btn.className = `toc-item ${isCur ? "current" : ""}`;
      btn.innerHTML = `<span class="toc-item-name">${escapeHtml(ch.title)}</span>${isCur ? `<span class="toc-now-tag">正在阅读</span>` : ""}`;
      btn.onclick = () => {
        closeReaderToc();
        if (idx !== state.reader.chapterIndex) {
          openComicReader(idx, 0);
        }
      };
      box.appendChild(btn);
    }
  }

  // ================= v2.0 Features: Storage, Notes, Text Editor, ZIP Download, Global Search, Ops =================
  async function loadStorageBreakdown() {
    const box = $("#storage-breakdown");
    if (!box) return;
    try {
      const data = await api("/api/ops/storage");
      const cats = data.categories || [];
      const total = cats.reduce((s, c) => s + (c.size || 0), 0) || 1;
      box.innerHTML = cats.map((c) => {
        const pct = Math.max(2, Math.round((c.size / total) * 100));
        return `<div class="storage-row">
          <div class="storage-head"><span>${escapeHtml(c.name)} <code style="font-size:11px;">/${escapeHtml(c.folder)}</code></span><strong>${fmtBytes(c.size)}</strong></div>
          <div class="storage-track"><div class="storage-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join("");
      const tc = $("#thumb-cache-info");
      if (tc) tc.textContent = `缩略图缓存：${data.thumb_count || 0} 个文件 · ${fmtBytes(data.thumb_bytes || 0)}`;
    } catch (_) {}
  }

  async function loadNotes() {
    const box = $("#notes-list");
    if (!box) return;
    try {
      const data = await api("/api/notes");
      renderNotes(data.notes || []);
    } catch (_) {}
  }

  function fmtRemainTtl(n) {
    const exp = n.expires_at || ((n.created || 0) + 86400);
    const left = Math.max(0, exp - Math.floor(Date.now() / 1000));
    if (left >= 3600) return `剩余 ${Math.ceil(left / 3600)}h`;
    return `剩余 ${Math.max(1, Math.ceil(left / 60))}m`;
  }

  async function uploadNoteFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const MAX = 50 * 1024 * 1024;
    for (const file of files) {
      if (file.size > MAX) {
        toast(`「${file.name}」超过 50 MB 限制，已跳过`);
        continue;
      }
      toast(`正在上传临时文件：${file.name}...`);
      try {
        const res = await fetch("/api/notes/upload", {
          method: "POST",
          headers: { "X-Filename": encodeURIComponent(file.name || "paste.png") },
          body: file,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "上传失败");
        renderNotes(data.notes || []);
        toast(`已同步「${file.name}」（24小时后自动释放）`);
      } catch (e) {
        toast(e.message || "上传失败");
      }
    }
  }

  function renderNotes(notes) {
    const box = $("#notes-list");
    if (!box) return;
    if (!notes.length) {
      box.innerHTML = `<div class="muted-text" style="padding:10px 0;">暂无临时剪贴板内容，支持文字、截图和 ≤50MB 文件（24小时自动释放）</div>`;
      return;
    }
    box.innerHTML = "";
    for (const n of notes) {
      const row = document.createElement("div");
      row.className = "note-item";
      const ntype = n.type || "text";
      const ttlBadge = `<span class="note-ttl">${fmtRemainTtl(n)}</span>`;

      if (ntype === "image" && n.stored_name) {
        const imgUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}`;
        const dlUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}&download=1`;
        const main = document.createElement("div");
        main.className = "note-media";
        main.innerHTML = `
          <img class="note-thumb" src="${imgUrl}" loading="lazy" alt="" />
          <div class="note-file-meta">
            <div class="note-file-name">${escapeHtml(n.filename || "图片")}</div>
            <div class="note-file-sub">${fmtBytes(n.size || 0)} · ${ttlBadge}</div>
          </div>
        `;
        main.querySelector(".note-thumb").onclick = () => {
          $("#modal-title").textContent = n.filename || "临时图片";
          $("#modal-download").href = dlUrl;
          $("#modal-body").innerHTML = `<img class="lightbox-img" src="${imgUrl}" alt="" />`;
          $("#modal-prev").classList.add("hidden");
          $("#modal-next").classList.add("hidden");
          $("#player-modal").classList.remove("hidden");
          syncNavGuard();
        };
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bDl = document.createElement("a");
        bDl.className = "btn btn-xs btn-soft";
        bDl.href = dlUrl;
        bDl.download = n.filename || "image";
        bDl.textContent = "下载";
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          renderNotes(res.notes || []);
        };
        ops.append(bDl, bDel);
        row.append(main, ops);
      } else if (ntype === "file" && n.stored_name) {
        const dlUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}&download=1`;
        const main = document.createElement("div");
        main.className = "note-media";
        main.innerHTML = `
          <div class="note-file-icon">📄</div>
          <div class="note-file-meta">
            <div class="note-file-name">${escapeHtml(n.filename || "文件")}</div>
            <div class="note-file-sub">${fmtBytes(n.size || 0)} · ${ttlBadge}</div>
          </div>
        `;
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bDl = document.createElement("a");
        bDl.className = "btn btn-xs btn-soft";
        bDl.href = dlUrl;
        bDl.download = n.filename || "file";
        bDl.textContent = "下载";
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          renderNotes(res.notes || []);
        };
        ops.append(bDl, bDel);
        row.append(main, ops);
      } else {
        const txtWrap = document.createElement("div");
        txtWrap.className = "note-text";
        txtWrap.innerHTML = `${escapeHtml(n.text || "")} ${ttlBadge}`;
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bCopy = document.createElement("button");
        bCopy.className = "btn btn-xs btn-soft";
        bCopy.textContent = "复制";
        bCopy.onclick = () => copyText(n.text || "");
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          renderNotes(res.notes || []);
        };
        ops.append(bCopy, bDel);
        row.append(txtWrap, ops);
      }
      box.appendChild(row);
    }
  }

  let editingFilePath = "";
  async function openTextEditor(path) {
    try {
      const data = await api(`/api/files/text?path=${encodeURIComponent(path)}`);
      editingFilePath = data.path;
      $("#editor-title").textContent = data.name;
      $("#editor-textarea").value = data.content || "";
      $("#text-editor-modal").classList.remove("hidden");
    } catch (e) { toast(`无法打开：${e.message}`); }
  }

  function closeTextEditor() {
    $("#text-editor-modal").classList.add("hidden");
    editingFilePath = "";
  }

  async function runGlobalFileSearch() {
    const q = $("#file-search").value.trim();
    if (!q) { loadFiles(state.currentDir); return; }
    toast(`正在全盘搜索 "${q}"...`);
    try {
      const data = await api(`/api/files/search?q=${encodeURIComponent(q)}`);
      state.rawItems = data.items || [];
      state.selected.clear();
      $("#file-breadcrumbs").innerHTML = `<button class="crumb-btn" id="exit-search-btn">← 返回目录 (${escapeHtml(state.currentDir)})</button><span class="crumb-sep">·</span><span class="muted-text">全盘搜索 "${escapeHtml(q)}" (${state.rawItems.length} 项)</span>`;
      const ex = $("#exit-search-btn");
      if (ex) ex.onclick = () => { $("#file-search").value = ""; state.fileSearch = ""; loadFiles(state.currentDir); };
      state.viewItems = state.rawItems.slice();
      renderFileViews();
    } catch (e) { toast(`搜索失败：${e.message}`); }
  }

  async function downloadSelectedAsZip(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    toast(`正在打包 ${list.length} 项为 ZIP...`);
    try {
      const res = await fetch("/api/files/zip_download", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: list }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = list.length === 1 ? `${list[0].split("/").pop()}.zip` : "NovaNAS_Files.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast("打包下载已开始");
    } catch (e) { toast(`打包失败：${e.message}`); }
  }

  // ============================================================
  // 设置 · 内置代理中心 (Mihomo)
  // ============================================================
  const pxState = {
    data: null,
    selectedGroup: "",
  };

  function fmtPxTime(ts) {
    if (!ts) return "未记录";
    try {
      const d = new Date(ts * 1000);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } catch { return ""; }
  }

  function renderProxyNodes() {
    const grid = $("#px-node-grid");
    const sel = $("#px-group-select");
    if (!grid || !sel) return;
    const d = pxState.data;
    if (!d || !d.running) {
      grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:14px 0;">代理服务未运行，点击上方「启动」即可开启</div>`;
      return;
    }
    const groups = d.groups || [];
    if (!groups.length) {
      grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:14px 0;">暂无可选节点分组，请先更新订阅</div>`;
      return;
    }
    const grp = groups.find((g) => g.name === pxState.selectedGroup) || groups[0];
    pxState.selectedGroup = grp.name;
    sel.value = grp.name;

    grid.innerHTML = "";
    for (const n of (grp.nodes || [])) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "px-node-item" + (n.name === grp.now ? " active" : "");
      const delay = Number(n.delay || 0);
      let dCls = "";
      let dTxt = "--";
      if (delay > 0) {
        dTxt = `${delay}ms`;
        dCls = delay < 200 ? " fast" : delay < 500 ? " mid" : " slow";
      }
      btn.innerHTML = `<span class="px-node-name" title="${escapeHtml(n.name)}">${escapeHtml(n.name)}</span><span class="px-delay${dCls}">${dTxt}</span>`;
      btn.addEventListener("click", async () => {
        if (n.name === grp.now) return;
        try {
          await api("/api/proxy/select", {
            method: "POST",
            body: JSON.stringify({ group: grp.name, node: n.name }),
          });
          grp.now = n.name;
          if (d.active_group === grp.name) d.active_node = n.name;
          renderProxySummary();
          renderProxyNodes();
          toast(`已切换节点：${n.name}`);
        } catch (err) { toast(err.message || "切换节点失败"); }
      });
      grid.appendChild(btn);
    }
  }

  function renderProxySummary() {
    const d = pxState.data;
    if (!d) return;
    const badge = $("#px-summary-badge");
    const sub = $("#px-summary-sub");
    const lanEl = $("#px-lan-addr");
    const toggleBtn = $("#btn-px-toggle");
    const nasBtn = $("#btn-px-nas-toggle");
    const subInfo = $("#px-sub-info");

    if (lanEl) lanEl.textContent = d.lan_addr || "192.168.1.17:7890";
    if (badge) {
      badge.textContent = d.running ? "运行中" : "已停止";
      badge.className = "pill-state " + (d.running ? "on" : "off");
    }
    if (sub) {
      sub.textContent = d.running
        ? `${d.lan_addr} · ${d.active_node || d.mode.toUpperCase()}`
        : `已停止 · ${d.lan_addr}（点击展开启动）`;
    }
    if (toggleBtn) {
      toggleBtn.textContent = d.running ? "停止" : "启动";
      toggleBtn.className = d.running ? "btn btn-xs btn-danger" : "btn btn-xs btn-primary";
    }
    $$("#px-mode-tabs .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.pxmode === d.mode);
    });
    if (nasBtn) {
      nasBtn.textContent = d.nas_using_builtin ? "✓ NAS 走内置代理" : "NAS 流量: 未走内置";
      nasBtn.classList.toggle("on", !!d.nas_using_builtin);
    }
    if (subInfo) {
      subInfo.textContent = d.has_sub
        ? `当前订阅：${d.sub_name || "Clash 订阅"} · ${d.node_count || 0} 节点 · 更新于 ${fmtPxTime(d.updated_at)}`
        : "尚未配置订阅链接，请在下方粘贴 Clash 订阅地址";
    }
    if ($("#global-proxy-input")) {
      $("#global-proxy-input").value = d.nas_proxy || "";
    }
  }

  function applyProxyStatusData(d) {
    pxState.data = d;
    const sel = $("#px-group-select");
    if (sel) {
      const prev = pxState.selectedGroup;
      const groups = d.groups || [];
      sel.innerHTML = groups.length
        ? groups.map((g) => `<option value="${escapeHtml(g.name)}">${escapeHtml(g.name)} (${(g.nodes || []).length})</option>`).join("")
        : `<option value="">无可用分组</option>`;
      if (groups.some((g) => g.name === prev)) pxState.selectedGroup = prev;
      else if (groups.length) pxState.selectedGroup = d.active_group || groups[0].name;
      else pxState.selectedGroup = "";
    }
    renderProxySummary();
    renderProxyNodes();
  }

  async function loadBuiltinProxy() {
    try {
      const d = await api("/api/proxy/status");
      applyProxyStatusData(d);
    } catch (e) {
      const badge = $("#px-summary-badge");
      if (badge) { badge.textContent = "异常"; badge.className = "pill-state off"; }
    }
  }

  $("#px-group-select")?.addEventListener("change", (e) => {
    pxState.selectedGroup = e.target.value;
    renderProxyNodes();
  });

  $("#btn-px-copy-lan")?.addEventListener("click", async () => {
    const addr = $("#px-lan-addr")?.textContent?.trim() || "192.168.1.17:7890";
    try {
      await navigator.clipboard.writeText(addr);
      toast(`已复制局域网代理地址：${addr}`);
    } catch {
      prompt("复制局域网代理地址：", addr);
    }
  });

  $("#btn-px-toggle")?.addEventListener("click", async () => {
    const running = !!pxState.data?.running;
    const btn = $("#btn-px-toggle");
    if (btn) btn.disabled = true;
    try {
      const d = await api("/api/proxy/service", {
        method: "POST",
        body: JSON.stringify({ action: running ? "stop" : "start" }),
      });
      applyProxyStatusData(d);
      toast(d.running ? "内置代理已启动" : "内置代理已停止");
    } catch (err) { toast(err.message || "操作失败"); }
    finally { if (btn) btn.disabled = false; }
  });

  $("#btn-px-restart")?.addEventListener("click", async () => {
    const btn = $("#btn-px-restart");
    if (btn) btn.disabled = true;
    try {
      const d = await api("/api/proxy/service", {
        method: "POST",
        body: JSON.stringify({ action: "restart" }),
      });
      applyProxyStatusData(d);
      toast("内置代理已重启");
    } catch (err) { toast(err.message || "重启失败"); }
    finally { if (btn) btn.disabled = false; }
  });

  $$("#px-mode-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.pxmode;
      if (!pxState.data?.running) { toast("请先启动内置代理"); return; }
      try {
        await api("/api/proxy/mode", { method: "POST", body: JSON.stringify({ mode }) });
        if (pxState.data) pxState.data.mode = mode;
        renderProxySummary();
        toast(`已切换：${btn.textContent}模式`);
      } catch (err) { toast(err.message || "模式切换失败"); }
    });
  });

  $("#btn-px-nas-toggle")?.addEventListener("click", async () => {
    const enable = !pxState.data?.nas_using_builtin;
    try {
      const r = await api("/api/proxy/use_builtin", {
        method: "POST",
        body: JSON.stringify({ enable }),
      });
      if (pxState.data) {
        pxState.data.nas_using_builtin = !!r.nas_using_builtin;
        pxState.data.nas_proxy = r.proxy || "";
      }
      renderProxySummary();
      toast(enable ? "NovaNAS 自身流量已接入内置代理" : "已关闭 NovaNAS 自身代理（直连）");
    } catch (err) { toast(err.message || "设置失败"); }
  });

  $("#btn-px-test")?.addEventListener("click", async () => {
    const grpName = pxState.selectedGroup;
    if (!pxState.data?.running || !grpName) { toast("代理未运行或无分组"); return; }
    const btn = $("#btn-px-test");
    if (btn) { btn.disabled = true; btn.textContent = "测速中..."; }
    try {
      const r = await api("/api/proxy/test", {
        method: "POST",
        body: JSON.stringify({ group: grpName }),
      });
      const delays = r.delays || {};
      const grp = (pxState.data.groups || []).find((g) => g.name === grpName);
      if (grp) {
        for (const n of grp.nodes) {
          n.delay = Number(delays[n.name] || 0);
        }
      }
      renderProxyNodes();
      toast(`测速完成（${Object.keys(delays).length} 个可用节点）`);
    } catch (err) { toast(err.message || "测速失败"); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "⚡ 测速"; } }
  });

  $("#px-sub-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = ($("#px-sub-url")?.value || "").trim();
    const btn = $("#btn-px-sub-update");
    if (btn) { btn.disabled = true; btn.textContent = "更新中..."; }
    try {
      const d = await api("/api/proxy/sub", {
        method: "POST",
        body: JSON.stringify({ url }),
      });
      if ($("#px-sub-url")) $("#px-sub-url").value = "";
      applyProxyStatusData(d);
      toast(`订阅更新成功（${d.node_count || 0} 个节点）`);
    } catch (err) { toast(err.message || "订阅更新失败"); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "更新订阅"; } }
  });

  async function loadOpsPanel() {
    loadStorageBreakdown();
    loadBuiltinProxy();
    try {
      const p = await api("/api/ops/proxy");
      if ($("#global-proxy-input")) $("#global-proxy-input").value = p.proxy || "";
    } catch (_) {}
    loadServiceLog();
  }

  async function loadServiceLog() {
    const name = $("#log-service-select").value || "novanas";
    const viewer = $("#ops-log-viewer");
    if (!viewer) return;
    viewer.textContent = "加载中...";
    try {
      const data = await api(`/api/ops/logs?name=${encodeURIComponent(name)}`);
      viewer.textContent = data.content || "(无日志)";
      viewer.scrollTop = viewer.scrollHeight;
    } catch (e) { viewer.textContent = `读取失败: ${e.message}`; }
  }

  // ================= IPTV Live TV =================
  function stopIptvPlayer() {
    if (state.iptv.hls) {
      try { state.iptv.hls.destroy(); } catch (_) {}
      state.iptv.hls = null;
    }
    const v = $("#iptv-video");
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
  }

  async function loadIptv(forceRefresh = false, sourceOverride = "") {
    const listEl = $("#iptv-channels");
    listEl.innerHTML = `<div class="empty-state">正在加载直播频道列表...</div>`;
    try {
      const sid = sourceOverride || $("#iptv-source-select").value || state.iptv.activeSource;
      const data = await api(`/api/iptv/channels?source=${encodeURIComponent(sid)}&refresh=${forceRefresh ? "1" : "0"}`);
      state.iptv.loaded = true;
      state.iptv.activeSource = data.active_source || sid;
      state.iptv.customUrl = data.custom_url || "";
      state.iptv.groups = data.groups || [];
      state.iptv.channels = data.channels || [];
      state.iptv.favorites = data.favorites || [];
      $("#iptv-source-select").value = state.iptv.activeSource;
      renderIptvGroups();
      renderIptvChannels();
    } catch (e) {
      listEl.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderIptvGroups() {
    const box = $("#iptv-groups");
    box.innerHTML = "";
    const tabs = [
      { id: "ALL", label: `全部 (${state.iptv.channels.length})` },
      { id: "FAV", label: `★ 收藏 (${state.iptv.favorites.length})` },
      ...state.iptv.groups.map((g) => ({ id: g, label: g })),
    ];
    for (const t of tabs) {
      const btn = document.createElement("button");
      btn.className = `dir-pill ${state.iptv.activeGroup === t.id ? "active" : ""}`;
      btn.textContent = t.label;
      btn.onclick = () => {
        state.iptv.activeGroup = t.id;
        renderIptvGroups();
        renderIptvChannels();
      };
      box.appendChild(btn);
    }
  }

  function renderIptvChannels() {
    const box = $("#iptv-channels");
    const q = ($("#iptv-search").value || "").trim().toLowerCase();
    let list = state.iptv.channels;
    if (state.iptv.activeGroup === "FAV") {
      list = list.filter((c) => state.iptv.favorites.includes(c.id));
    } else if (state.iptv.activeGroup !== "ALL") {
      list = list.filter((c) => c.group === state.iptv.activeGroup);
    }
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));

    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">暂无匹配频道</div>`;
      return;
    }

    for (const ch of list.slice(0, 300)) {
      const isCur = state.iptv.currentChannel && state.iptv.currentChannel.id === ch.id;
      const btn = document.createElement("button");
      btn.className = `iptv-ch-btn ${isCur ? "active" : ""}`;
      const logoHtml = ch.logo
        ? `<img class="iptv-ch-logo" src="${escapeHtml(ch.logo)}" loading="lazy" alt="" onerror="this.style.display='none'" />`
        : "";
      const star = state.iptv.favorites.includes(ch.id) ? "★ " : "";
      btn.innerHTML = `${logoHtml}<span class="iptv-ch-name">${star}${escapeHtml(ch.name)}</span><span class="iptv-ch-lines">${ch.urls.length} 线</span>`;
      btn.onclick = () => playIptvChannel(ch, 0);
      box.appendChild(btn);
    }
  }

  function playIptvChannel(ch, lineIdx = 0) {
    if (!ch || !ch.urls || !ch.urls.length) return;
    stopIptvPlayer();
    const safeIdx = ((lineIdx % ch.urls.length) + ch.urls.length) % ch.urls.length;
    state.iptv.currentChannel = ch;
    state.iptv.lineIndex = safeIdx;

    $("#iptv-placeholder").classList.add("hidden");
    $("#iptv-now-title").textContent = `${ch.name}（线路 ${safeIdx + 1}/${ch.urls.length}）`;
    $("#iptv-now-status").textContent = "正在缓冲直播流...";

    const favBtn = $("#btn-iptv-fav");
    favBtn.classList.remove("hidden");
    const isFav = state.iptv.favorites.includes(ch.id);
    favBtn.textContent = isFav ? "★ 已收藏" : "☆ 收藏";
    favBtn.className = `btn btn-xs ${isFav ? "btn-primary" : "btn-soft"}`;

    $("#btn-iptv-next-line").classList.toggle("hidden", ch.urls.length <= 1);
    const linesBar = $("#iptv-lines-bar");
    linesBar.classList.toggle("hidden", ch.urls.length <= 1);
    linesBar.innerHTML = "";
    if (ch.urls.length > 1) {
      ch.urls.forEach((_, idx) => {
        const b = document.createElement("button");
        b.className = `dir-pill ${idx === safeIdx ? "active" : ""}`;
        b.textContent = `线路 ${idx + 1}`;
        b.onclick = () => playIptvChannel(ch, idx);
        linesBar.appendChild(b);
      });
    }

    renderIptvChannels();

    const rawUrl = ch.urls[safeIdx];
    const proxyUrl = `/api/iptv/stream?url=${encodeURIComponent(rawUrl)}`;
    const video = $("#iptv-video");

    const tryNextLine = (reason) => {
      if (state.iptv.currentChannel?.id !== ch.id || state.iptv.lineIndex !== safeIdx) return;
      if (safeIdx + 1 < ch.urls.length) {
        $("#iptv-now-status").textContent = `线路 ${safeIdx + 1} 不可用，自动切换线路 ${safeIdx + 2}...`;
        playIptvChannel(ch, safeIdx + 1);
      } else {
        $("#iptv-now-status").textContent = `播放失败（${reason}），可尝试切换其他源或频道`;
      }
    };

    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: true,
        manifestLoadingTimeOut: 12000,
        fragLoadingTimeOut: 12000,
        xhrSetup: (xhr) => { xhr.withCredentials = true; },
      });
      state.iptv.hls = hls;
      hls.loadSource(proxyUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        $("#iptv-now-status").textContent = `直播中 · ${ch.group}`;
        video.play().catch(() => {});
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal) {
          hls.destroy();
          state.iptv.hls = null;
          tryNextLine(data.details || "流不可用");
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = proxyUrl;
      video.onloadedmetadata = () => {
        $("#iptv-now-status").textContent = `直播中 · ${ch.group}`;
        video.play().catch(() => {});
      };
      video.onerror = () => tryNextLine("格式不支持或源失效");
    } else {
      video.src = proxyUrl;
      video.play().catch(() => {});
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("已复制");
    }
  }

  // ================= Zoom (Slider + Pinch + Ctrl-Wheel) =================
  function applyZoom(target, sizePx) {
    const isMedia = target === "media";
    const clamped = Math.max(72, Math.min(isMedia ? 300 : 280, Math.round(sizePx)));
    const grid = isMedia ? $("#media-grid") : $("#file-grid-wrap");
    const range = isMedia ? $("#media-zoom-range") : $("#file-zoom-range");
    if (grid) {
      grid.style.setProperty("--thumb-size", `${clamped}px`);
      grid.classList.toggle("dense-mode", clamped <= 116);
    }
    if (range) range.value = String(clamped);
    try { localStorage.setItem(`novanas_zoom_${target}`, String(clamped)); } catch (_) {}
  }

  function initZoom(target) {
    const isMobile = window.innerWidth <= 768;
    const fallback = target === "media" ? (isMobile ? 112 : 184) : (isMobile ? 112 : 148);
    let saved = fallback;
    try {
      const v = parseInt(localStorage.getItem(`novanas_zoom_${target}`) || "", 10);
      if (!isNaN(v)) saved = v;
    } catch (_) {}
    applyZoom(target, saved);

    const range = target === "media" ? $("#media-zoom-range") : $("#file-zoom-range");
    const grid = target === "media" ? $("#media-grid") : $("#file-grid-wrap");
    if (range) range.addEventListener("input", () => applyZoom(target, parseInt(range.value, 10)));
    if (grid) {
      grid.addEventListener("wheel", (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        applyZoom(target, (parseInt(range.value, 10) || fallback) + (e.deltaY < 0 ? 16 : -16));
      }, { passive: false });

      let pinchDist = 0;
      let pinchSize = fallback;
      grid.addEventListener("touchstart", (e) => {
        if (e.touches.length === 2) {
          pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          pinchSize = parseInt(range.value, 10) || fallback;
        }
      }, { passive: true });
      grid.addEventListener("touchmove", (e) => {
        if (e.touches.length === 2 && pinchDist > 0) {
          e.preventDefault();
          const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          applyZoom(target, pinchSize * (dist / pinchDist));
        }
      }, { passive: false });
      grid.addEventListener("touchend", () => { pinchDist = 0; }, { passive: true });
    }
  }

  // ================= Event Bindings =================
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#login-error");
    err.classList.add("hidden");
    try {
      await api("/api/login", { method: "POST", body: JSON.stringify({ password: $("#login-password").value }) });
      $("#login-password").value = "";
      showApp();
    } catch (ex) {
      err.textContent = ex.message || "密码错误";
      err.classList.remove("hidden");
    }
  });

  const doLogout = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); showLogin(); };
  $("#btn-logout-desktop")?.addEventListener("click", doLogout);
  $("#btn-logout-mobile")?.addEventListener("click", doLogout);
  $("#btn-logout-settings")?.addEventListener("click", doLogout);

  $$("[data-nav]").forEach((el) => el.addEventListener("click", () => switchPage(el.dataset.nav)));
  $$(".dir-pill").forEach((el) => el.addEventListener("click", () => loadFiles(el.dataset.dir)));

  $("#btn-parent-dir").addEventListener("click", () => {
    if (state.currentDir === "/") return;
    const parts = state.currentDir.replace(/\/+$/, "").split("/");
    parts.pop();
    loadFiles(parts.join("/") || "/");
  });

  $("#file-search").addEventListener("input", (e) => { state.fileSearch = e.target.value; applyFilterAndSort(); });
  $("#btn-view-mode").addEventListener("click", () => {
    state.fileViewMode = state.fileViewMode === "list" ? "grid" : "list";
    renderFileViews();
  });

  $$(".sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      if (state.sortBy === k) state.sortAsc = !state.sortAsc;
      else { state.sortBy = k; state.sortAsc = true; }
      applyFilterAndSort();
    });
  });

  $("#check-all-files").addEventListener("change", (e) => {
    if (e.target.checked) state.viewItems.forEach((x) => state.selected.add(x.path));
    else state.selected.clear();
    updateSelectionVisuals();
  });

  $("#act-copy").addEventListener("click", () => setClipboard("copy"));
  $("#act-cut").addEventListener("click", () => setClipboard("cut"));
  $("#act-move-to").addEventListener("click", () => openMoveModal());
  $("#act-zip-dl").addEventListener("click", () => downloadSelectedAsZip());
  $("#act-rename").addEventListener("click", () => renameSingle());
  $("#act-delete").addEventListener("click", () => deleteSelected());

  $("#btn-global-search").addEventListener("click", runGlobalFileSearch);
  $("#file-search").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runGlobalFileSearch(); } });

  $("#btn-refresh-storage").addEventListener("click", loadStorageBreakdown);
  $("#note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const inp = $("#note-input");
    const text = inp.value.trim();
    if (!text) return;
    try {
      const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "add", text }) });
      inp.value = "";
      renderNotes(res.notes || []);
      toast("已同步到跨端剪贴板（24小时自动释放）");
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-note-upload")?.addEventListener("click", () => $("#note-file-input")?.click());
  $("#note-file-input")?.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length) {
      uploadNoteFiles(e.target.files);
      e.target.value = "";
    }
  });
  $("#note-input")?.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.kind === "file") {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      uploadNoteFiles(files);
    }
  });
  $("#btn-clear-notes").addEventListener("click", async () => {
    if (!confirm("确定清空全部跨端便签吗？")) return;
    const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "clear" }) });
    renderNotes(res.notes || []);
  });

  $("#editor-close").addEventListener("click", closeTextEditor);
  $("#text-editor-modal").addEventListener("click", (e) => { if (e.target.id === "text-editor-modal") closeTextEditor(); });
  $("#editor-save").addEventListener("click", async () => {
    if (!editingFilePath) return;
    try {
      await api("/api/files/text", { method: "POST", body: JSON.stringify({ path: editingFilePath, content: $("#editor-textarea").value }) });
      toast("文件已保存");
      closeTextEditor();
      loadFiles(state.currentDir);
    } catch (e) { toast(`保存失败：${e.message}`); }
  });

  $("#proxy-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/ops/proxy", { method: "POST", body: JSON.stringify({ proxy: $("#global-proxy-input").value }) });
      toast("全局代理已保存并立即生效");
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-clear-thumbs").addEventListener("click", async () => {
    if (!confirm("确定清空缩略图缓存吗？（下次浏览时会自动重新生成）")) return;
    try {
      const res = await api("/api/ops/clear_thumbs", { method: "POST", body: "{}" });
      toast(`已清理 ${res.removed} 个缓存，释放 ${fmtBytes(res.freed_bytes)}`);
      loadStorageBreakdown();
    } catch (ex) { toast(ex.message); }
  });
  $("#log-service-select").addEventListener("change", loadServiceLog);
  $("#btn-refresh-log").addEventListener("click", loadServiceLog);

  // IPTV Event Bindings
  $("#iptv-source-select").addEventListener("change", async (e) => {
    const sid = e.target.value;
    await api("/api/iptv/config", { method: "POST", body: JSON.stringify({ active_source: sid }) }).catch(() => {});
    loadIptv(false, sid);
  });
  $("#btn-iptv-refresh").addEventListener("click", () => {
    toast("正在强制刷新直播源...");
    loadIptv(true);
  });
  $("#btn-iptv-custom").addEventListener("click", async () => {
    const url = prompt("请输入自定义 M3U / TXT 直播源 URL：", state.iptv.customUrl || "");
    if (!url || !url.trim()) return;
    try {
      await api("/api/iptv/config", { method: "POST", body: JSON.stringify({ active_source: "custom", custom_url: url.trim() }) });
      $("#iptv-source-select").value = "custom";
      toast("已保存自定义直播源");
      loadIptv(true, "custom");
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-iptv-copy-m3u").addEventListener("click", () => {
    copyText(`http://${state.ip}:${location.port || 8888}/api/iptv/playlist.m3u`);
  });
  $("#iptv-search").addEventListener("input", renderIptvChannels);
  $("#btn-iptv-next-line").addEventListener("click", () => {
    if (state.iptv.currentChannel) playIptvChannel(state.iptv.currentChannel, state.iptv.lineIndex + 1);
  });
  $("#btn-iptv-fav").addEventListener("click", async () => {
    const ch = state.iptv.currentChannel;
    if (!ch) return;
    try {
      const res = await api("/api/iptv/favorites", { method: "POST", body: JSON.stringify({ id: ch.id }) });
      state.iptv.favorites = res.favorites || [];
      const btn = $("#btn-iptv-fav");
      btn.textContent = res.favorited ? "★ 已收藏" : "☆ 收藏";
      btn.className = `btn btn-xs ${res.favorited ? "btn-primary" : "btn-soft"}`;
      renderIptvGroups();
      renderIptvChannels();
      toast(res.favorited ? "已收藏该频道" : "已取消收藏");
    } catch (ex) { toast(ex.message); }
  });

  // Strip-mode comic scroll auto-tracks current page & saves progress
  let stripScrollTimer = null;
  $("#reader-stage").addEventListener("scroll", () => {
    if (!state.reader.open || state.reader.mode !== "strip" || _restoringStrip) return;
    clearTimeout(stripScrollTimer);
    stripScrollTimer = setTimeout(() => {
      if (_restoringStrip) return;
      const imgs = $$("#reader-stage img[data-page-idx]");
      const mid = window.innerHeight * 0.35;
      for (const im of imgs) {
        const r = im.getBoundingClientRect();
        if (r.bottom >= mid) {
          const idx = parseInt(im.dataset.pageIdx, 10) || 0;
          if (idx !== state.reader.pageIndex) {
            state.reader.pageIndex = idx;
            updateReaderBarUI();
            saveComicProgress();
          }
          break;
        }
      }
    }, 250);
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.reader.open) saveComicProgress();
  });
  window.addEventListener("pagehide", () => {
    if (state.reader.open) saveComicProgress();
  });
  $("#act-clear-sel").addEventListener("click", () => { state.selected.clear(); updateSelectionVisuals(); });
  $("#act-paste").addEventListener("click", () => pasteClipboard());
  $("#act-clear-clip").addEventListener("click", () => { state.clipboard = { mode: null, paths: [] }; updateSelectionVisuals(); });

  $("#move-modal-close").addEventListener("click", closeMoveModal);
  $("#move-confirm-move").addEventListener("click", () => executeModalTransfer("move"));
  $("#move-confirm-copy").addEventListener("click", () => executeModalTransfer("copy"));
  $("#move-modal").addEventListener("click", (e) => { if (e.target.id === "move-modal") closeMoveModal(); });

  $("#files-panel").addEventListener("contextmenu", (e) => {
    if (e.target.closest(".file-row[data-path]") || e.target.closest(".fg-card[data-path]")) return;
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, null);
  });
  $("#ctx-backdrop").addEventListener("click", hideContextMenu);
  document.addEventListener("click", (e) => { if (!e.target.closest("#context-menu")) hideContextMenu(); });

  $("#btn-refresh-files").addEventListener("click", () => loadFiles(state.currentDir));
  $("#btn-mkdir").addEventListener("click", async () => {
    const name = prompt("新建文件夹名称：");
    if (!name) return;
    try {
      await api("/api/files/mkdir", { method: "POST", body: JSON.stringify({ path: state.currentDir, name }) });
      toast("已创建");
      loadFiles(state.currentDir);
    } catch (e) { toast(e.message); }
  });

  $("#file-upload-input").addEventListener("change", (e) => { uploadFiles(e.target.files); e.target.value = ""; });
  const dz = $("#dropzone");
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("dragover"); }));
  dz.addEventListener("drop", (e) => uploadFiles(e.dataTransfer.files));

  $$(".seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      $$(".seg-btn").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state.mediaTab = b.dataset.mediaTab;
      renderMedia();
    });
  });

  $("#media-search").addEventListener("input", (e) => { state.mediaSearch = e.target.value; renderMedia(); });
  $("#btn-refresh-media").addEventListener("click", loadMedia);

  // Comics event bindings
  $$(".comic-tab").forEach((b) => {
    b.addEventListener("click", () => {
      $$(".comic-tab").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state.comicTab = b.dataset.comicTab;
      loadComics();
    });
  });
  $("#comic-provider").addEventListener("change", () => {
    state.comicCategory = "all";
    loadComics(false);
  });
  $("#pica-tt").addEventListener("change", () => loadComics(false));
  $("#pica-sort").addEventListener("change", () => loadComics(false));
  $("#jm-time").addEventListener("change", () => loadComics(false));
  $("#btn-comic-more").addEventListener("click", () => loadComics(true));
  $("#btn-pica-config").addEventListener("click", openPicaConfigModal);
  $("#pica-config-close").addEventListener("click", closePicaConfigModal);
  $("#pica-config-modal").addEventListener("click", (e) => { if (e.target.id === "pica-config-modal") closePicaConfigModal(); });
  $("#pica-config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    toast("正在登录 Pica...");
    try {
      await api("/api/pica/config", {
        method: "POST",
        body: JSON.stringify({
          account: $("#pica-account").value,
          password: $("#pica-password").value,
          proxy: $("#pica-proxy").value,
          channel: parseInt($("#pica-channel").value, 10),
          image_quality: $("#pica-quality").value,
        }),
      });
      toast("Pica 登录成功");
      closePicaConfigModal();
      loadComics();
    } catch (ex) { toast(`登录失败：${ex.message}`); }
  });
  $("#btn-pica-punch").addEventListener("click", async () => {
    try {
      await api("/api/pica/punch", { method: "POST", body: "{}" });
      toast("哔咔打卡成功");
    } catch (ex) { toast(`打卡失败：${ex.message}`); }
  });

  $("#comic-lang").addEventListener("change", () => { if (state.comicTab === "popular" || state.comicTab === "latest") loadComics(); });
  $("#btn-comic-search").addEventListener("click", loadComics);
  $("#comic-search").addEventListener("keydown", (e) => { if (e.key === "Enter") loadComics(); });
  $("#comic-detail-close").addEventListener("click", closeComicDetail);
  $("#comic-detail-modal").addEventListener("click", (e) => { if (e.target.id === "comic-detail-modal") closeComicDetail(); });

  $("#reader-close").addEventListener("click", closeComicReader);
  $("#reader-toc-btn").addEventListener("click", openReaderToc);
  $("#toc-close-btn").addEventListener("click", closeReaderToc);
  $("#reader-toc-backdrop").addEventListener("click", closeReaderToc);
  $("#toc-sort-btn").addEventListener("click", () => {
    state.reader.tocReverse = !state.reader.tocReverse;
    try { localStorage.setItem("novanas_ch_reverse", state.reader.tocReverse ? "1" : "0"); } catch {}
    renderComicChapters();
    renderReaderTocList();
  });
  $("#toc-search").addEventListener("input", renderReaderTocList);
  $("#reader-mode-btn").addEventListener("click", () => {
    state.reader.mode = state.reader.mode === "strip" ? "page" : "strip";
    renderReaderStage();
  });
  $("#reader-prev-ch").addEventListener("click", () => {
    if (state.reader.chapterIndex > 0) openComicReader(state.reader.chapterIndex - 1, 0);
  });
  $("#reader-next-ch").addEventListener("click", () => {
    const d = state.comicDetail;
    if (d && state.reader.chapterIndex < d.chapters.length - 1) openComicReader(state.reader.chapterIndex + 1, 0);
  });
  $("#reader-slider").addEventListener("input", (e) => {
    const idx = Math.max(0, parseInt(e.target.value, 10) - 1);
    state.reader.pageIndex = idx;
    updateReaderBarUI();
    if (state.reader.mode === "page") {
      renderReaderStage();
    } else {
      const targetImg = $(`#reader-stage img[data-page-idx="${idx}"]`);
      if (targetImg) targetImg.scrollIntoView({ behavior: "auto", block: "start" });
    }
  });
  $("#reader-stage").addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    if (state.reader.mode === "page") {
      const x = e.clientX / window.innerWidth;
      if (x < 0.28) { stepReaderPage(-1); return; }
      if (x > 0.72) { stepReaderPage(1); return; }
    }
    $("#comic-reader").classList.toggle("bars-hidden");
  });
  // Swipe in page mode of comic reader
  (() => {
    const stage = $("#reader-stage");
    let sx = 0, sy = 0, dx = 0, on = false;
    stage.addEventListener("touchstart", (e) => {
      if (state.reader.mode !== "page" || e.touches.length !== 1) { on = false; return; }
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; on = true;
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (!on || e.touches.length !== 1) return;
      const cx = e.touches[0].clientX - sx;
      const cy = e.touches[0].clientY - sy;
      if (Math.abs(cx) > Math.abs(cy) && Math.abs(cx) > 10) { e.preventDefault(); dx = cx; }
    }, { passive: false });
    stage.addEventListener("touchend", () => {
      if (!on) return;
      on = false;
      if (Math.abs(dx) >= 44) stepReaderPage(dx < 0 ? 1 : -1);
      dx = 0;
    }, { passive: true });
  })();

  $$(".zoom-step").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.zoomTarget;
      const delta = parseInt(btn.dataset.zoomDelta, 10) || 0;
      const range = target === "media" ? $("#media-zoom-range") : $("#file-zoom-range");
      applyZoom(target, (parseInt(range.value, 10) || 150) + delta);
    });
  });

  $$("[data-copy]").forEach((b) => {
    b.addEventListener("click", () => {
      const el = document.getElementById(b.dataset.copy);
      if (el) copyText(el.textContent);
    });
  });

  $$("[data-svc]").forEach((b) => {
    b.addEventListener("click", async () => {
      const svc = b.dataset.svc;
      const act = b.dataset.act;
      toast(`正在执行 ${svc} ${act}...`);
      try {
        await api("/api/service", { method: "POST", body: JSON.stringify({ service: svc, action: act }) });
        toast(`${svc} 操作成功`);
        refreshSystem();
      } catch (e) { toast(`失败：${e.message}`); }
    });
  });

  $("#pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#pw-new").value !== $("#pw-confirm").value) { toast("两次新密码不一致"); return; }
    try {
      await api("/api/change_password", {
        method: "POST",
        body: JSON.stringify({ old_password: $("#pw-old").value, new_password: $("#pw-new").value }),
      });
      $("#pw-form").reset();
      toast("密码已更新");
      refreshSystem();
    } catch (ex) { toast(ex.message); }
  });

  $("#modal-close").addEventListener("click", closePreview);
  $("#modal-prev").addEventListener("click", () => stepPreview(-1));
  $("#modal-next").addEventListener("click", () => stepPreview(1));
  $("#modal-copy-link").addEventListener("click", () => copyText(state.activeModalLink));

  // Touch Pinch-to-Zoom, Pan, Double-Tap, Wheel Zoom & Swipe in Lightbox
  (() => {
    const body = $("#modal-body");
    let mode = "none"; // 'swipe' | 'pan' | 'pinch'
    let sx = 0, sy = 0, dx = 0;
    let startTx = 0, startTy = 0;
    let startDist = 0, startScale = 1;
    let lastTapTime = 0, lastTapX = 0, lastTapY = 0;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    body.addEventListener("touchstart", (e) => {
      const img = body.querySelector("img");
      if (e.touches.length === 2 && img) {
        e.preventDefault();
        mode = "pinch";
        startDist = dist(e.touches[0], e.touches[1]) || 1;
        startScale = lbZoom.scale;
        startTx = lbZoom.tx;
        startTy = lbZoom.ty;
        sx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        sy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        return;
      }
      if (e.touches.length !== 1) { mode = "none"; return; }
      const t = e.touches[0];
      const rect = body.getBoundingClientRect();
      if (e.target.tagName === "VIDEO" && t.clientY > rect.bottom - 56) { mode = "none"; return; }

      // Double-tap zoom toggle for images
      if (img) {
        const now = Date.now();
        if (now - lastTapTime < 280 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 40) {
          e.preventDefault();
          lastTapTime = 0;
          if (lbZoom.scale > 1.05) {
            resetLbZoom(true);
          } else {
            lbZoom.scale = 2.5;
            lbZoom.tx = (window.innerWidth / 2 - t.clientX) * 0.8;
            lbZoom.ty = (window.innerHeight / 2 - t.clientY) * 0.8;
            applyLbZoom(true);
          }
          mode = "none";
          return;
        }
        lastTapTime = now;
        lastTapX = t.clientX;
        lastTapY = t.clientY;
      }

      sx = t.clientX; sy = t.clientY; dx = 0;
      if (img && lbZoom.scale > 1.05) {
        mode = "pan";
        startTx = lbZoom.tx;
        startTy = lbZoom.ty;
      } else if (state.previewList.length > 1) {
        mode = "swipe";
      } else {
        mode = "none";
      }
    }, { passive: false });

    body.addEventListener("touchmove", (e) => {
      if (mode === "pinch" && e.touches.length === 2) {
        e.preventDefault();
        const curDist = dist(e.touches[0], e.touches[1]) || 1;
        lbZoom.scale = Math.max(1, Math.min(5, startScale * (curDist / startDist)));
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        lbZoom.tx = startTx + (mx - sx);
        lbZoom.ty = startTy + (my - sy);
        applyLbZoom(false);
        return;
      }
      if (mode === "pan" && e.touches.length === 1) {
        e.preventDefault();
        lbZoom.tx = startTx + (e.touches[0].clientX - sx);
        lbZoom.ty = startTy + (e.touches[0].clientY - sy);
        applyLbZoom(false);
        return;
      }
      if (mode === "swipe" && e.touches.length === 1) {
        const cx = e.touches[0].clientX - sx;
        const cy = e.touches[0].clientY - sy;
        if (Math.abs(cx) > Math.abs(cy) && Math.abs(cx) > 10) {
          e.preventDefault();
          dx = cx;
          const el = body.querySelector("img, video");
          if (el) { el.style.transition = "none"; el.style.transform = `translateX(${cx * 0.45}px)`; }
        }
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (mode === "pinch") {
        if (lbZoom.scale <= 1.05) resetLbZoom(true);
        else applyLbZoom(true);
        mode = "none";
        return;
      }
      if (mode === "pan") {
        applyLbZoom(true);
        mode = "none";
        return;
      }
      if (mode === "swipe") {
        mode = "none";
        const el = body.querySelector("img, video");
        if (Math.abs(dx) >= 48) stepPreview(dx < 0 ? 1 : -1);
        else if (el) { el.style.transition = "transform 0.18s ease"; el.style.transform = ""; }
        dx = 0;
      }
    };
    body.addEventListener("touchend", endTouch, { passive: true });
    body.addEventListener("touchcancel", endTouch, { passive: true });

    // Desktop wheel zoom + double-click toggle + mouse drag pan
    body.addEventListener("wheel", (e) => {
      const img = body.querySelector("img");
      if (!img) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      lbZoom.scale = Math.max(1, Math.min(5, lbZoom.scale * factor));
      if (lbZoom.scale <= 1.02) resetLbZoom(true);
      else applyLbZoom(false);
    }, { passive: false });

    body.addEventListener("dblclick", (e) => {
      const img = body.querySelector("img");
      if (!img) return;
      if (lbZoom.scale > 1.05) resetLbZoom(true);
      else { lbZoom.scale = 2.5; lbZoom.tx = 0; lbZoom.ty = 0; applyLbZoom(true); }
    });

    let mouseDown = false;
    body.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || lbZoom.scale <= 1.05 || !body.querySelector("img")) return;
      e.preventDefault();
      mouseDown = true;
      sx = e.clientX; sy = e.clientY;
      startTx = lbZoom.tx; startTy = lbZoom.ty;
    });
    window.addEventListener("mousemove", (e) => {
      if (!mouseDown) return;
      lbZoom.tx = startTx + (e.clientX - sx);
      lbZoom.ty = startTy + (e.clientY - sy);
      applyLbZoom(false);
    });
    window.addEventListener("mouseup", () => { mouseDown = false; });
  })();

  // Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    if (state.reader.open) {
      if (e.key === "Escape") {
        if (!$("#reader-toc-drawer").classList.contains("hidden")) { closeReaderToc(); return; }
        closeComicReader();
        return;
      }
      if (!$("#reader-toc-drawer").classList.contains("hidden")) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); stepReaderPage(-1); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); stepReaderPage(1); return; }
      return;
    }
    if (!$("#player-modal").classList.contains("hidden")) {
      if (e.key === "Escape") { closePreview(); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); stepPreview(-1); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); stepPreview(1); return; }
      return;
    }
    if (e.key === "Escape") {
      hideContextMenu();
      if (!$("#move-modal").classList.contains("hidden")) { closeMoveModal(); return; }
      if (state.activePage === "files" && state.selected.size > 0) { state.selected.clear(); updateSelectionVisuals(); }
      return;
    }
    if (state.activePage !== "files") return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea") return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      state.viewItems.forEach((x) => state.selected.add(x.path));
      updateSelectionVisuals();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && state.selected.size > 0) {
      e.preventDefault(); setClipboard("copy");
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && state.selected.size > 0) {
      e.preventDefault(); setClipboard("cut");
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && state.clipboard.paths.length > 0) {
      e.preventDefault(); pasteClipboard();
    } else if (e.key === "F2" && state.selected.size === 1) {
      e.preventDefault(); renameSingle();
    } else if (e.key === "Delete" && state.selected.size > 0) {
      e.preventDefault(); deleteSelected();
    }
  });

  const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  function updateClocks() {
    const now = new Date();
    const pad = (x) => String(x).padStart(2, "0");
    const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const hms = `${hm}:${pad(now.getSeconds())}`;
    const topEl = $("#top-clock");
    if (topEl) topEl.textContent = hm;
    const cardTime = $("#card-clock-time");
    if (cardTime) cardTime.textContent = hms;
    const cardDate = $("#card-clock-date");
    if (cardDate) cardDate.textContent = `${now.getMonth() + 1}/${now.getDate()} ${WEEKDAYS[now.getDay()]}`;
  }
  updateClocks();
  setInterval(updateClocks, 1000);

  initZoom("media");
  initZoom("file");
  $("#btn-view-mode").innerHTML = ICON_GRID;

  function setupNetSwitch(st) {
    if (!st || !st.lan_url || !st.wan_url) return;
    const isWan = !!st.via_wan || (location.protocol === "https:" && !/^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\.|^127\./.test(location.hostname));
    const targetUrl = isWan ? st.lan_url : st.wan_url;
    const fullLabel = isWan ? "🏠 切局域网满速" : "🌐 切外网域名";
    const shortLabel = isWan ? "🏠 内网" : "🌐 外网";
    const tip = isWan ? "实时获取最新局域网地址并切换直连" : "切换到外网加密访问";

    async function handleSwitch(e) {
      e.preventDefault();
      if (isWan) {
        try {
          toast("正在获取最新内网地址...");
          const fresh = await fetch("/api/auth/status?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json());
          if (fresh && fresh.lan_url) {
            location.replace(fresh.lan_url);
            return;
          }
        } catch (_) {}
      }
      location.replace(targetUrl);
    }

    const loginBtn = $("#net-switch-login");
    if (loginBtn) {
      loginBtn.href = targetUrl;
      loginBtn.textContent = fullLabel;
      loginBtn.title = tip;
      loginBtn.onclick = handleSwitch;
      loginBtn.classList.remove("hidden");
    }
    const deskBtn = $("#net-switch-desktop");
    const deskLbl = $("#net-switch-desktop-label");
    if (deskBtn && deskLbl) {
      deskBtn.href = targetUrl;
      deskLbl.textContent = fullLabel;
      deskBtn.title = tip;
      deskBtn.onclick = handleSwitch;
      deskBtn.classList.remove("hidden");
    }
    const mobBtn = $("#net-switch-mobile");
    if (mobBtn) {
      mobBtn.href = targetUrl;
      mobBtn.textContent = shortLabel;
      mobBtn.title = tip;
      mobBtn.onclick = handleSwitch;
      mobBtn.dataset.ready = "1";
      mobBtn.classList.toggle("hidden", (state.activePage || "home") !== "home");
    }

    // Fast domestic JD Cloud channel (preserves Cloudflare as backup)
    const fastUrl = (st.fast_wan_url || "").trim().replace(/\/+$/, "");
    if (fastUrl) {
      let onFast = !!st.via_fast_wan;
      try {
        if (location.origin === new URL(fastUrl).origin) onFast = true;
      } catch (_) {}
      const fastTarget = onFast ? st.wan_url : fastUrl;
      const fastDeskLabel = onFast ? "🌐 切 Cloudflare 通道" : "⚡ 京东云极速入口";
      const fastMobLabel = onFast ? "🌐 CF" : "⚡ 极速";
      const fastTip = onFast ? "切换到 Cloudflare HTTPS 备用通道" : "切换到京东云国内 36ms 极速通道";

      const fDesk = $("#fast-switch-desktop");
      const fDeskLbl = $("#fast-switch-desktop-label");
      if (fDesk && fDeskLbl) {
        fDesk.href = fastTarget;
        fDeskLbl.textContent = fastDeskLabel;
        fDesk.title = fastTip;
        fDesk.classList.remove("hidden");
      }
      const fMob = $("#fast-switch-mobile");
      if (fMob) {
        fMob.href = fastTarget;
        fMob.textContent = fastMobLabel;
        fMob.title = fastTip;
        fMob.dataset.ready = "1";
        fMob.classList.toggle("hidden", (state.activePage || "home") !== "home");
      }
      const pcFastBtn = $("#btn-pc-fast-rdp");
      if (pcFastBtn) {
        pcFastBtn.href = `${fastUrl}/pc-desktop`;
        pcFastBtn.classList.toggle("hidden", onFast || !isWan);
      }
    }
  }

  const togglePwBtn = $("#btn-toggle-pw");
  if (togglePwBtn) {
    togglePwBtn.addEventListener("click", () => {
      const inp = $("#login-password");
      if (!inp) return;
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      togglePwBtn.style.color = show ? "#f472b6" : "";
    });
  }

  (async () => {
    try {
      const st = await api("/api/auth/status");
      setupNetSwitch(st);
      if (st.authenticated) showApp();
      else showLogin();
    } catch { showLogin(); }
  })();
})();
