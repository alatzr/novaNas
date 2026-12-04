(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const RING_CIRC = 2 * Math.PI * 26; // 163.36
  const PAGE_TITLES = {
    home: "NovaNAS",
    files: "文件管理",
    media: "相册与影音",
    comics: "漫画书架",
    anime: "影视中心",
    drama: "短剧剧场",
    iptv: "影视中心",
    ai: "AI 助手",
    music: "私人音乐",
    games: "云游戏厅",
    ytdlp: "全网下载",
    memo: "备忘录",
    bills: "账单统计",
    fitness: "健身与饮食",
    imgstudio: "图片工坊",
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
    state.pollTimer = null;
    if (typeof stopNotesLive === "function") stopNotesLive();
    $("#app-view").classList.add("hidden");
    $("#login-view").classList.remove("hidden");
    setTimeout(() => $("#login-password").focus(), 50);
  }

  const wpState = { list: [], bag: [], albumPhotos: null, albumDirs: [], source: "builtin", albumDir: "", previewAlbumDir: "", src: "builtin", mode: "random", fixed: "", interval: 30, timer: null, current: "", naturalRatio: 0 };

  function getActiveWallpaperPool() {
    if (wpState.source === "album" && Array.isArray(wpState.albumPhotos) && wpState.albumPhotos.length) {
      return wpState.albumPhotos.map((p) => p.url);
    }
    return wpState.list || [];
  }

  function updateWallpaperFit() {
    const el = $("#app-wallpaper");
    if (!el || !wpState.naturalRatio) return;
    const screenRatio = window.innerWidth / Math.max(1, window.innerHeight);
    // Portrait wallpaper on landscape desktop -> activate dual-layer ambient blurred backdrop + uncropped contain
    const mismatch = (wpState.naturalRatio < 0.92 && screenRatio > 1.2) || (wpState.naturalRatio > 1.35 && screenRatio < 0.72);
    el.classList.toggle("wp-ambient-fit", mismatch);
  }
  window.addEventListener("resize", updateWallpaperFit);

  function renderWallpaperUrl(url, smooth = false) {
    const el = $("#app-wallpaper");
    if (!el) return;
    if (!url) {
      el.style.backgroundImage = "";
      el.style.removeProperty("--wp-url");
      el.classList.remove("loaded", "wp-ambient-fit", "wp-fading");
      document.body.classList.remove("has-wallpaper");
      wpState.current = "";
      wpState.naturalRatio = 0;
      return;
    }
    const img = new Image();
    img.onload = () => {
      const applyNow = () => {
        wpState.naturalRatio = (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
        el.style.setProperty("--wp-url", `url("${url}")`);
        el.style.backgroundImage = `url("${url}")`;
        updateWallpaperFit();
        el.classList.add("loaded");
        el.classList.remove("wp-fading");
        document.body.classList.add("has-wallpaper");
        wpState.current = url;
      };
      if (smooth && el.classList.contains("loaded")) {
        el.classList.add("wp-fading");
        setTimeout(applyNow, 180);
      } else {
        applyNow();
      }
    };
    img.src = url;
  }

  function pickNextRotationWallpaper() {
    const pool = getActiveWallpaperPool();
    if (!pool.length) return "";
    if (pool.length === 1) return pool[0];
    // Non-repeating shuffled bag so every wallpaper is shown before cycling again
    let bag = (wpState.bag || []).filter((u) => pool.includes(u) && u !== wpState.current);
    if (!bag.length) {
      bag = pool.filter((u) => u !== wpState.current);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
      }
    }
    const pick = bag.shift();
    wpState.bag = bag;
    return pick || pool[0];
  }

  function stopWallpaperRotation() {
    if (wpState.timer) {
      clearInterval(wpState.timer);
      wpState.timer = null;
    }
  }

  function startWallpaperRotation() {
    stopWallpaperRotation();
    const pool = getActiveWallpaperPool();
    if (wpState.mode !== "random" || pool.length < 2) return;
    const sec = Math.max(5, Math.min(86400, parseInt(wpState.interval, 10) || 30));
    wpState.interval = sec;
    wpState.timer = setInterval(() => {
      const curPool = getActiveWallpaperPool();
      if (document.hidden || wpState.mode !== "random" || curPool.length < 2) return;
      const pick = pickNextRotationWallpaper();
      if (pick) {
        try { sessionStorage.setItem("novanas_last_wp", pick); } catch {}
        renderWallpaperUrl(pick, true);
      }
    }, sec * 1000);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (wpState.mode === "random" && !wpState.timer && getActiveWallpaperPool().length > 1) {
      startWallpaperRotation();
    }
  });

  async function applyRandomWallpaper(forceRandom = false) {
    const el = $("#app-wallpaper");
    if (!el) return;
    try {
      const data = await api("/api/wallpapers");
      wpState.list = data.list || [];
      wpState.mode = data.mode || "random";
      wpState.fixed = data.fixed || "";
      wpState.interval = Math.max(5, Math.min(86400, parseInt(data.interval, 10) || 30));
      wpState.source = data.source === "album" ? "album" : "builtin";
      wpState.albumDir = data.album_dir || "";
      wpState.albumDirs = Array.isArray(data.album_dirs) ? data.album_dirs : [];
      if (!wpState.previewAlbumDir) wpState.previewAlbumDir = wpState.albumDir;
      if (Array.isArray(data.album_list) && (wpState.source === "album" || data.album_list.length)) {
        wpState.albumPhotos = data.album_list;
      }
      if (wpState.source === "album" && !forceRandom) wpState.src = "album";
      syncWallpaperManagerUI();

      if (!forceRandom && wpState.mode === "none") {
        stopWallpaperRotation();
        renderWallpaperUrl("");
        return;
      }
      if (!forceRandom && wpState.mode === "fixed" && wpState.fixed) {
        stopWallpaperRotation();
        renderWallpaperUrl(wpState.fixed);
        return;
      }
      const pool = getActiveWallpaperPool();
      if (!pool.length) {
        stopWallpaperRotation();
        return;
      }
      let last = "";
      try { last = sessionStorage.getItem("novanas_last_wp") || wpState.current || ""; } catch {}
      if (!wpState.current && last) wpState.current = last;
      const pick = pickNextRotationWallpaper();
      try { sessionStorage.setItem("novanas_last_wp", pick); } catch {}
      renderWallpaperUrl(pick, forceRandom && !!el.classList.contains("loaded"));
      startWallpaperRotation();
    } catch { /* ignore */ }
  }

  async function syncWallpaperManagerUI() {
    const badge = $("#wp-mode-badge");
    const srcTag = wpState.source === "album" ? ` · ${wpState.albumDir || "/Photos"}` : "";
    const modeLabel = wpState.mode === "fixed"
      ? "固定壁纸"
      : (wpState.mode === "none" ? "纯净暗黑" : `每 ${wpState.interval}s 轮换${srcTag}`);
    if (badge) badge.textContent = modeLabel;
    $$("#wp-mode-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.wpmode === wpState.mode));
    $$("#wp-src-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.wpsrc === wpState.src));
    const rotBar = $("#wp-rotate-bar");
    if (rotBar) rotBar.classList.toggle("hidden", wpState.mode !== "random");
    const albumBar = $("#wp-album-bar");
    if (albumBar) albumBar.classList.toggle("hidden", wpState.src !== "album");
    const backBuiltinBtn = $("#btn-wp-use-builtin");
    if (backBuiltinBtn) backBuiltinBtn.classList.toggle("hidden", wpState.source !== "album");
    const dirSel = $("#wp-album-dir-select");
    if (dirSel) {
      const dirs = wpState.albumDirs.length ? wpState.albumDirs : ["/Photos"];
      const curDir = wpState.previewAlbumDir || wpState.albumDir || "/Photos";
      const opts = dirs.includes(curDir) ? dirs : [curDir, ...dirs];
      dirSel.innerHTML = opts.map((d) => `<option value="${escapeHtml(d)}" ${d === curDir ? "selected" : ""}>${escapeHtml(d)}</option>`).join("");
    }
    const ivInp = $("#wp-interval-input");
    if (ivInp && document.activeElement !== ivInp) ivInp.value = String(wpState.interval || 30);
    $$("#wp-interval-presets .img-chip").forEach((c) => {
      c.classList.toggle("active", parseInt(c.dataset.wpiv, 10) === wpState.interval);
    });
    const grid = $("#wp-gallery");
    if (!grid) return;

    let items = [];
    if (wpState.src === "album") {
      const targetDir = wpState.previewAlbumDir || wpState.albumDir || "/Photos";
      if (wpState.albumPhotos === null || wpState._loadedAlbumDir !== targetDir) {
        grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px 0;text-align:center;">正在扫描 ${escapeHtml(targetDir)}...</div>`;
        try {
          const md = await api(`/api/wallpapers?include_album=1&album_dir=${encodeURIComponent(targetDir)}`);
          wpState.albumPhotos = md.album_list || [];
          wpState._loadedAlbumDir = targetDir;
          if (Array.isArray(md.album_dirs) && md.album_dirs.length) wpState.albumDirs = md.album_dirs;
        } catch (_) {
          wpState.albumPhotos = [];
        }
      }
      items = (wpState.albumPhotos || []).slice(0, 150).map((p) => ({
        url: p.url,
        thumb: p.thumb,
        isCustom: false,
      }));
      if (!items.length) {
        grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px 0;text-align:center;">目录 ${escapeHtml(targetDir)} 下暂无图片</div>`;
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
        stopWallpaperRotation();
        renderWallpaperUrl(url, true);
        syncWallpaperManagerUI();
        try {
          await api("/api/wallpapers/config", { method: "POST", body: JSON.stringify({ mode: "fixed", fixed: url, interval: wpState.interval }) });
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

  $("#wp-album-dir-select")?.addEventListener("change", (e) => {
    wpState.previewAlbumDir = e.target.value || "/Photos";
    wpState._loadedAlbumDir = "";
    syncWallpaperManagerUI();
  });

  $("#btn-wp-use-album")?.addEventListener("click", async () => {
    const dir = $("#wp-album-dir-select")?.value || wpState.previewAlbumDir || "/Photos";
    wpState.mode = "random";
    wpState.source = "album";
    wpState.albumDir = dir;
    wpState.previewAlbumDir = dir;
    wpState.bag = [];
    try {
      await api("/api/wallpapers/config", {
        method: "POST",
        body: JSON.stringify({ mode: "random", fixed: wpState.fixed, interval: wpState.interval, source: "album", album_dir: dir }),
      });
      await applyRandomWallpaper(true);
      toast(`已开启目录轮换：${dir}（每 ${wpState.interval}s）`);
    } catch (err) { toast(err.message || "设置轮换目录失败"); }
  });

  $("#btn-wp-use-builtin")?.addEventListener("click", async () => {
    wpState.mode = "random";
    wpState.source = "builtin";
    wpState.bag = [];
    try {
      await api("/api/wallpapers/config", {
        method: "POST",
        body: JSON.stringify({ mode: "random", fixed: wpState.fixed, interval: wpState.interval, source: "builtin", album_dir: wpState.albumDir }),
      });
      await applyRandomWallpaper(true);
      toast(`已切回内置与上传壁纸轮换（每 ${wpState.interval}s）`);
    } catch (err) { toast(err.message || "切换失败"); }
  });

  async function saveWallpaperInterval(rawSec) {
    const sec = Math.max(5, Math.min(86400, parseInt(rawSec, 10) || 30));
    wpState.interval = sec;
    if ($("#wp-interval-input")) $("#wp-interval-input").value = String(sec);
    try {
      await api("/api/wallpapers/config", {
        method: "POST",
        body: JSON.stringify({ mode: wpState.mode, fixed: wpState.fixed, interval: sec }),
      });
      syncWallpaperManagerUI();
      if (wpState.mode === "random") startWallpaperRotation();
      toast(`已设为每 ${sec} 秒自动轮换壁纸`);
    } catch (err) {
      toast(err.message || "保存失败");
    }
  }

  $("#btn-wp-interval-save")?.addEventListener("click", () => {
    saveWallpaperInterval($("#wp-interval-input")?.value);
  });
  $("#wp-interval-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveWallpaperInterval(e.target.value);
    }
  });
  $$("#wp-interval-presets .img-chip").forEach((chip) => {
    chip.addEventListener("click", () => saveWallpaperInterval(chip.dataset.wpiv));
  });

  $$("#wp-mode-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = btn.dataset.wpmode || "random";
      wpState.mode = m;
      if (m === "fixed" && !wpState.fixed) {
        wpState.fixed = wpState.current || wpState.list[0] || "";
      }
      try {
        await api("/api/wallpapers/config", {
          method: "POST",
          body: JSON.stringify({ mode: wpState.mode, fixed: wpState.fixed, interval: wpState.interval }),
        });
        syncWallpaperManagerUI();
        if (m === "none") {
          stopWallpaperRotation();
          renderWallpaperUrl("");
        } else if (m === "fixed" && wpState.fixed) {
          stopWallpaperRotation();
          renderWallpaperUrl(wpState.fixed, true);
        } else {
          await applyRandomWallpaper(true);
        }
        toast(m === "fixed" ? "已锁定当前壁纸" : (m === "none" ? "已切换为纯净暗黑" : `已开启壁纸轮换（每 ${wpState.interval}s）`));
      } catch (err) { toast(err.message || "切换失败"); }
    });
  });

  $("#btn-wp-shuffle")?.addEventListener("click", async () => {
    if (!getActiveWallpaperPool().length) await applyRandomWallpaper(true);
    else {
      const pick = pickNextRotationWallpaper();
      if (!pick) return;
      renderWallpaperUrl(pick, true);
      if (wpState.mode === "fixed") {
        wpState.fixed = pick;
        await api("/api/wallpapers/config", { method: "POST", body: JSON.stringify({ mode: "fixed", fixed: pick, interval: wpState.interval }) }).catch(() => {});
        syncWallpaperManagerUI();
      } else if (wpState.mode === "random") {
        startWallpaperRotation();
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

  function syncSystemPolling() {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    if (document.hidden || $("#app-view").classList.contains("hidden")) return;
    refreshSystem();
    state.pollTimer = setInterval(refreshSystem, 3000);
  }

  document.addEventListener("visibilitychange", syncSystemPolling);

  function showApp() {
    $("#login-view").classList.add("hidden");
    $("#app-view").classList.remove("hidden");
    applyRandomWallpaper();
    syncSystemPolling();
    loadStorageBreakdown();
    if (typeof syncNotesLive === "function") syncNotesLive();
    else loadNotes();
    if (typeof syncPinnedAppsFromServer === "function") syncPinnedAppsFromServer();
  }

  // ================= Native AI Agent Core v3 =================
  const aiState = {
    initialized: false,
    sessions: [],
    currentId: "",
    models: [],
    config: null,
    sending: false,
    mode: "auto",
    activeRunId: "",
    skillsCache: [],
  };

  const AI_TOOL_LABELS = {
    load_skill: "🧩 加载技能",
    load_toolset: "📦 挂载工具组",
    spawn_subagent: "🤖 派发子代理",
    plan_tasks: "📋 更新计划",
    code_read: "📄 读源码",
    code_grep: "🔎 搜代码",
    code_edit: "✏️ 改代码",
    code_write: "💾 写文件",
    code_deploy: "🚀 安全部署",
    run_shell: "💻 执行命令",
    get_nas_status: "📊 查 NAS 状态",
    service_control: "⚙️ 控制服务",
    proxy_control: "🌐 代理控制",
    list_or_search_files: "📁 查文件",
    read_text_file: "📖 读文档",
    write_text_file: "📝 写文档",
    memory_save: "🧠 存记忆",
    memory_search: "🗂️ 查日志",
    manage_skill: "🧩 管理技能",
    cron_manage: "⏰ 定时任务",
    notify_user: "🔔 推送通知",
    web_search: "🌍 联网搜索",
    fetch_webpage: "🕸️ 读网页",
    pc_remote_control: "🖥️ 远控电脑",
    add_bill_records: "💰 记账",
    query_bills_summary: "📈 查账单",
    fitness_log: "🏋️ 记录健身饮食",
    fitness_summary: "📊 查健身进度",
    qbittorrent_status: "🧲 磁力状态",
    qbittorrent_add_magnet: "🧲 添加磁力",
    ytdlp_download: "⬇️ 视频下载",
    wake_on_lan: "⚡ 远程开机",
    get_clipboard_notes: "📋 读剪贴板",
    add_clipboard_note: "📋 写剪贴板",
    list_local_comics: "📚 查漫画库",
  };

  const AI_FILE_LINK_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

  function isLikelyArtifactPath(p) {
    const s = String(p || "").trim();
    if (!s || s.length > 360) return false;
    if (/^(?:https?:|javascript:|data:|mailto:|#)/i.test(s)) return false;
    if (s.startsWith("/api/")) return false;
    if (s.startsWith("file://")) return true;
    const hasExt = /\.[a-zA-Z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?$/.test(s);
    if (!hasExt) return false;
    return /^(?:\/sdcard\/NAS\/|\/storage\/emulated\/0\/NAS\/|\/SDCard\/|\/(?:Files|Notes|Photos|Movies|Music|Downloads|Games|Comics)\/|~\/novanas\/|\/data\/data\/com\.termux\/files\/home\/novanas\/|\/tmp\/|static\/|agent_workspace\/)/i.test(s);
  }

  function isSafeLocalLinkTarget(t) {
    const s = String(t || "").trim();
    if (!s || s.length > 360) return false;
    if (/^(?:https?:|javascript:|data:|vbscript:|mailto:|#)/i.test(s)) return false;
    if (s.startsWith("/api/")) return false;
    return /^(?:file:\/\/|\/|~\/|static\/|agent_workspace\/|[A-Za-z0-9_.\u4e00-\u9fa5-]+\.[a-zA-Z0-9]{1,8})/.test(s);
  }

  function normalizeArtifactKey(p) {
    let s = String(p || "").trim().replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/, "");
    s = s.replace(/^\/(?:sdcard|storage\/emulated\/0)\/NAS(?=\/)/i, "");
    return s;
  }

  function classifyArtifactExt(p) {
    const clean = String(p || "").replace(/#L\d+(?:-L?\d+)?$/, "");
    const m = clean.match(/\.([a-zA-Z0-9]{1,8})$/);
    const ext = m ? m[1].toLowerCase() : "";
    if (ext === "svg") return { kind: "svg", badge: "SVG" };
    if (ext === "html" || ext === "htm") return { kind: "html", badge: "HTML" };
    if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif"].includes(ext)) return { kind: "image", badge: ext.toUpperCase() };
    if (ext === "md" || ext === "markdown") return { kind: "markdown", badge: "MD" };
    if (ext === "pdf") return { kind: "pdf", badge: "PDF" };
    if (["mp4", "webm", "mov", "mkv", "m4v"].includes(ext)) return { kind: "video", badge: ext.toUpperCase() };
    if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext)) return { kind: "audio", badge: ext.toUpperCase() };
    if (ext) return { kind: "code", badge: ext.toUpperCase().slice(0, 5) };
    return { kind: "other", badge: "FILE" };
  }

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
      // Markdown links: external http(s) OR local/NAS artifact files
      x = x.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, lbl, href) => {
        if (/^https?:\/\//i.test(href)) {
          return `<a href="${href}" target="_blank" rel="noopener">${lbl}</a>`;
        }
        if (isSafeLocalLinkTarget(href)) {
          return `<a href="#" class="ai-file-link" data-artifact-path="${href}" title="点击直接预览：${href}">${AI_FILE_LINK_ICON}<span>${lbl}</span></a>`;
        }
        return full;
      });
      // Inline code (auto-upgrade recognizable NAS/local file paths into clickable artifact links)
      x = x.replace(/`([^`\n]+)`/g, (_, inner) => {
        if (isLikelyArtifactPath(inner)) {
          return `<a href="#" class="ai-file-link" data-artifact-path="${inner}" title="点击直接预览：${inner}">${AI_FILE_LINK_ICON}<span>${inner}</span></a>`;
        }
        return `<code>${inner}</code>`;
      });
      x = x.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      x = x.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
      x = x.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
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
      await Promise.all([loadAiConfig(), loadAiSessions(), refreshAiInboxBadge()]);
      fetchAiModels(false);
    } else {
      renderAiMessages();
      refreshAiInboxBadge();
    }
    checkAndReattachAiRun();
  }

  async function refreshAiInboxBadge() {
    try {
      const d = await api("/api/ai/inbox");
      const dot = $("#ai-inbox-dot");
      if (dot) dot.classList.toggle("hidden", !(d.unread > 0));
      const badge = $("#ais-badge-notify");
      if (badge) {
        badge.textContent = d.unread > 0 ? String(d.unread) : "";
        badge.classList.toggle("alert", d.unread > 0);
      }
    } catch {}
  }

  function syncAiWorkbenchMode(mode) {
    if (!mode || !["auto", "chat", "dev", "ops"].includes(mode)) return;
    aiState.mode = mode;
    $$("#ai-mode-bar .ai-mode-pill[data-amode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.amode === mode);
    });
  }

  let _aiModeInitialized = false;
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
      const hm = $("#ai-header-model-name");
      if (hm && cfg.model) hm.textContent = cfg.model;
      if (!_aiModeInitialized && cfg.default_mode) {
        _aiModeInitialized = true;
        syncAiWorkbenchMode(cfg.default_mode);
      }
      const mb = $("#ais-badge-model");
      if (mb) mb.textContent = String((cfg.profiles || []).length || "");
      const cb = $("#ais-badge-core");
      if (cb) cb.textContent = `${cfg.max_rounds || 20}轮`;
      if (typeof renderAiModelPanel === "function") renderAiModelPanel();
    } catch {}
  }

  async function fetchAiModels(showToast = false) {
    try {
      const data = await api("/api/ai/models");
      const models = data.models || [];
      aiState.models = models;
      const sel = $("#ai-model-select");
      if (sel && models.length) {
        const cur = aiState.config?.model || sel.value || models[0];
        const merged = models.includes(cur) ? models : [cur, ...models];
        sel.innerHTML = merged.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
        sel.value = cur;
      }
      if (typeof renderAiQuickModelChips === "function") renderAiQuickModelChips();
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
      aiState.sessions = (data.sessions || []).filter((s) => s.id !== "bills_quick_session");
      if ((!aiState.currentId || aiState.currentId === "bills_quick_session") && aiState.sessions.length) {
        aiState.currentId = aiState.sessions[0].id;
      } else if (aiState.currentId === "bills_quick_session") {
        aiState.currentId = "";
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

    const bindSessionList = (container, closeModal) => {
      if (!container) return;
      if (!visibleSessions.length) {
        container.innerHTML = `<div class="muted-text" style="padding:18px 10px;text-align:center;font-size:12px;">暂无历史对话</div>`;
        return;
      }
      container.innerHTML = visibleSessions.map((s) => `
        <div class="ai-hist-item ${s.id === aiState.currentId ? "active" : ""}" data-sid="${escapeHtml(s.id)}">
          <div class="ai-hist-main">
            <div class="ai-hist-title">${escapeHtml(s.title || "未命名对话")}</div>
            <div class="ai-hist-sub">${(s.messages || []).length} 条消息</div>
          </div>
          <div class="ai-hist-btns">
            <button type="button" class="ai-hist-del ai-hist-rename" data-ren-sid="${escapeHtml(s.id)}" data-ren-title="${escapeHtml(s.title || "")}" title="重命名对话">✎</button>
            <button type="button" class="ai-hist-del" data-del-sid="${escapeHtml(s.id)}" title="删除对话">✕</button>
          </div>
        </div>
      `).join("");
      container.querySelectorAll(".ai-hist-item").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest(".ai-hist-del")) return;
          aiState.currentId = row.dataset.sid;
          if (closeModal) $("#ai-history-modal")?.classList.add("hidden");
          renderAiSessionSelect();
          renderAiMessages();
          checkAndReattachAiRun();
        });
      });
      container.querySelectorAll(".ai-hist-rename").forEach((btn) => {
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
      container.querySelectorAll(".ai-hist-del").forEach((btn) => {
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
    };

    bindSessionList($("#ai-history-list"), true);
    bindSessionList($("#ai-rail-sessions"), false);
  }

  function summarizeToolArgs(args) {
    if (!args || typeof args !== "object") return "";
    const keys = Object.keys(args);
    if (!keys.length) return "";
    const parts = [];
    for (const k of keys.slice(0, 3)) {
      const v = args[k];
      const s = typeof v === "string" ? v : JSON.stringify(v);
      parts.push(`${k}=${String(s || "").slice(0, 48)}`);
    }
    return parts.join(" ");
  }

  function getAiToolLabel(name) {
    if (!name) return "工具";
    if (AI_TOOL_LABELS[name]) return AI_TOOL_LABELS[name];
    if (name.startsWith("mcp__")) return `🔌 ${name.replace(/^mcp__/, "").replace("__", ":")}`;
    return name;
  }

  function formatToolTarget(t) {
    const a = t.args || {};
    const nm = t.name || "";
    const base = (p) => String(p || "").replace(/^.*\/novanas\//, "").replace(/^.*\//, "");
    if (nm === "code_read") {
      const range = a.start_line ? ` L${a.start_line}${a.end_line ? "-" + a.end_line : ""}` : "";
      return `${base(a.path) || a.path || ""}${range}`;
    }
    if (nm === "code_edit" || nm === "code_write") return base(a.path) || a.path || "";
    if (nm === "code_grep") return `"${String(a.pattern || "").slice(0, 32)}"${a.file_glob ? " " + a.file_glob : ""}`;
    if (nm === "code_deploy") return `${a.action || "check"}${a.msg ? " · " + String(a.msg).slice(0, 36) : ""}`;
    if (nm === "run_shell") return String(a.command || "").slice(0, 56);
    if (nm === "load_skill") return String(a.skill_id || "");
    if (nm === "load_toolset") return Array.isArray(a.toolsets) ? a.toolsets.join(", ") : String(a.toolsets || "");
    if (nm === "spawn_subagent") return `${a.role || "子代理"} (${a.profile || "research"})`;
    if (nm === "service_control") return `${a.service || ""} ${a.action || ""}`.trim();
    if (nm === "proxy_control") return `${a.action || "status"}${a.node ? " → " + a.node : (a.mode ? " → " + a.mode : "")}`;
    if (nm === "web_search") return String(a.query || "").slice(0, 40);
    if (nm === "fetch_webpage") return String(a.url || "").slice(0, 44);
    if (nm === "pc_remote_control") return `${a.type || "status"}${a.action ? " · " + a.action : ""}`;
    return summarizeToolArgs(a);
  }

  function renderColoredDiffHtml(diffText) {
    return String(diffText || "").split("\n").map((ln) => {
      const esc = escapeHtml(ln);
      if (ln.startsWith("+++") || ln.startsWith("---")) return `<div class="ai-diff-meta">${esc}</div>`;
      if (ln.startsWith("@@")) return `<div class="ai-diff-hunk">${esc}</div>`;
      if (ln.startsWith("+")) return `<div class="ai-diff-add">${esc}</div>`;
      if (ln.startsWith("-")) return `<div class="ai-diff-del">${esc}</div>`;
      return `<div class="ai-diff-ctx">${esc}</div>`;
    }).join("");
  }

  function formatToolDetailHtml(t) {
    const raw = String(t.preview || t.result || "").trim();
    if (!raw) return "";
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        if (obj.error) return `<div class="ai-step-err">⚠ ${escapeHtml(String(obj.error))}</div>`;
        if (obj.diff) return `<div class="ai-diff-block">${renderColoredDiffHtml(obj.diff)}</div>`;
        if (obj.output) return `<pre class="ai-step-code">${escapeHtml(String(obj.output))}</pre>`;
        if (obj.content) return `<pre class="ai-step-code">${escapeHtml(String(obj.content))}</pre>`;
        if (obj.report) return `<pre class="ai-step-code">${escapeHtml(String(obj.report))}</pre>`;
        if (Array.isArray(obj.matches)) return `<pre class="ai-step-code">${escapeHtml(obj.matches.join("\n") || "(无匹配)")}</pre>`;
        if (Array.isArray(obj.tools_now_available)) {
          return `<div class="ai-step-note">已动态挂载：${escapeHtml(obj.tools_now_available.join("、"))}</div>`;
        }
        return `<pre class="ai-step-code">${escapeHtml(JSON.stringify(obj, null, 2))}</pre>`;
      }
    } catch {}
    // Fallback for truncated JSON previews (common when preview is capped at 450 chars)
    const dm = raw.match(/"diff":\s*"([\s\S]+?)(?:"\s*\}|$)/);
    if (dm) {
      const unesc = dm[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
      return `<div class="ai-diff-block">${renderColoredDiffHtml(unesc)}</div>`;
    }
    const om = raw.match(/"(?:output|content|report)":\s*"([\s\S]+?)(?:"\s*[,}]|$)/);
    if (om) {
      const unesc = om[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
      return `<pre class="ai-step-code">${escapeHtml(unesc)}</pre>`;
    }
    return `<pre class="ai-step-code">${escapeHtml(raw)}</pre>`;
  }

  function renderAgentTraceHtml(m, isLive = false) {
    const skills = m.skills_loaded || [];
    const toolsets = m.toolsets_loaded || [];
    const subagents = m.subagents || [];
    const plan = m.plan || [];
    const tools = m.tools || [];
    if (!skills.length && !toolsets.length && !subagents.length && !plan.length && !tools.length) return "";
    const blocks = [];
    if (skills.length || toolsets.length) {
      const chips = [
        ...skills.map((sid) => `<span class="ai-skill-chip">🧩 ${escapeHtml(sid)}</span>`),
        ...toolsets.map((tid) => `<span class="ai-ts-chip">📦 ${escapeHtml(tid)}</span>`),
      ];
      blocks.push(`<div class="ai-skill-chips">${chips.join("")}</div>`);
    }
    if (subagents.length) {
      blocks.push(subagents.map((sa) => `
        <div class="ai-subagent-card">
          <div><strong>🤖 子代理 · ${escapeHtml(sa.role || "调研员")}</strong>（${escapeHtml(sa.profile || "research")}）${sa.done ? ` · 已完成 (${sa.steps || 0} 步)` : " · 独立上下文运行中..."}</div>
          ${sa.task ? `<div class="muted-text" style="font-size:11px;">${escapeHtml(sa.task)}</div>` : ""}
        </div>
      `).join(""));
    }
    if (plan.length) {
      const doneCnt = plan.filter((t) => t.status === "done").length;
      const pct = Math.round((doneCnt / Math.max(1, plan.length)) * 100);
      const iconMap = { done: "✓", in_progress: "●", failed: "✕", pending: "○" };
      blocks.push(`
        <div class="ai-plan-box">
          <div class="ai-plan-head">
            <span>📋 任务进度 · ${doneCnt}/${plan.length}</span>
            <span class="ai-plan-bar"><i style="width:${pct}%"></i></span>
          </div>
          ${plan.map((t) => `<div class="ai-plan-row ${escapeHtml(t.status || "pending")}"><span>${iconMap[t.status] || "○"}</span><span>${escapeHtml(t.title || "")}</span></div>`).join("")}
        </div>
      `);
    }
    if (tools.length) {
      const runningTool = tools.find((t) => t.running);
      const totalMs = tools.reduce((acc, t) => acc + (Number(t.duration_ms) || 0), 0);
      const totalStr = totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : (totalMs > 0 ? `${totalMs}ms` : "");
      const sumHtml = runningTool
        ? `<span class="ai-live-dot"></span><span>正在执行 · ${escapeHtml(getAiToolLabel(runningTool.name))}</span><span class="ai-sum-target">${escapeHtml(formatToolTarget(runningTool))}</span><span class="ai-sum-meta">第 ${tools.length} 步</span>`
        : `<span class="ai-done-star">✦</span><span>已完成 ${tools.length} 个步骤</span>${totalStr ? `<span class="ai-sum-meta">${totalStr}</span>` : ""}<span class="ai-sum-chev">▾</span>`;

      const rows = tools.map((t) => {
        const lbl = getAiToolLabel(t.name);
        const stCls = t.running ? "running" : (t.ok === false ? "err" : "ok");
        const stIcon = t.running ? "●" : (t.ok === false ? "✕" : "✓");
        const target = formatToolTarget(t);
        const durStr = t.running ? "执行中" : (t.duration_ms != null ? (t.duration_ms >= 1000 ? `${(t.duration_ms / 1000).toFixed(1)}s` : `${t.duration_ms}ms`) : "");
        const detailHtml = formatToolDetailHtml(t);
        if (!detailHtml) {
          return `
            <div class="ai-step-line ${stCls}">
              <span class="ai-step-dot ${stCls}">${stIcon}</span>
              <span class="ai-step-lbl">${escapeHtml(lbl)}</span>
              ${target ? `<code class="ai-step-target" title="${escapeHtml(target)}">${escapeHtml(target)}</code>` : ""}
              <span class="ai-step-dur">${escapeHtml(durStr)}</span>
            </div>
          `;
        }
        return `
          <details class="ai-step-item ${stCls}">
            <summary class="ai-step-line ${stCls}">
              <span class="ai-step-dot ${stCls}">${stIcon}</span>
              <span class="ai-step-lbl">${escapeHtml(lbl)}</span>
              ${target ? `<code class="ai-step-target" title="${escapeHtml(target)}">${escapeHtml(target)}</code>` : ""}
              <span class="ai-step-dur">${escapeHtml(durStr)}</span>
            </summary>
            <div class="ai-step-body">${detailHtml}</div>
          </details>
        `;
      }).join("");
      blocks.push(`
        <details class="ai-steps-details ${runningTool ? "is-running" : ""}" ${isLive ? "open" : ""}>
          <summary class="ai-steps-summary">${sumHtml}</summary>
          <div class="ai-steps-timeline">${rows}</div>
        </details>
      `);
    }
    return `<div class="ai-agent-trace">${blocks.join("")}</div>`;
  }

  async function forkAiSessionAt(msgIndex) {
    if (aiState.sending || !aiState.currentId) return;
    try {
      const res = await api("/api/ai/sessions", {
        method: "POST",
        body: JSON.stringify({ action: "fork", id: aiState.currentId, msg_index: msgIndex }),
      });
      if (res.sessions) aiState.sessions = res.sessions;
      if (res.session?.id) aiState.currentId = res.session.id;
      renderAiSessionSelect();
      renderAiMessages();
      toast("已从该节点创建分支会话 🌿（原对话完好保留）");
      $("#ai-input")?.focus();
    } catch (e) { toast(e.message || "分叉失败"); }
  }

  async function retryAiMessageAt(msgIndex) {
    if (aiState.sending || !aiState.currentId) return;
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    if (!sess || !sess.messages || !sess.messages.length) return;
    // Locate the user message for this turn
    let uIdx = msgIndex;
    if (sess.messages[uIdx]?.role !== "user") {
      while (uIdx >= 0 && sess.messages[uIdx]?.role !== "user") uIdx--;
    }
    if (uIdx < 0) return;
    const promptText = (sess.messages[uIdx]?.content || "").trim();
    if (!promptText) return;
    try {
      const res = await api("/api/ai/sessions", {
        method: "POST",
        body: JSON.stringify({ action: "rewind", id: aiState.currentId, msg_index: uIdx }),
      });
      if (res.sessions) aiState.sessions = res.sessions;
      renderAiMessages();
      sendAiMessage(promptText);
    } catch (e) { toast(e.message || "重试失败"); }
  }

  // --- Live Execution Visual Feedback Timer + Artifact Extraction & Viewer ---
  let aiLiveStartedAt = 0;
  let aiLiveTimerHandle = null;
  let currentArtifactMeta = null;
  let currentArtifactView = "preview";
  let currentArtifactLightBg = true;

  function formatElapsedClock(ms) {
    const sec = Math.max(0, ms / 1000);
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}m ${String(s).padStart(2, "0")}s`;
  }

  function startAiLiveTimer(seedElapsedSec = 0) {
    aiLiveStartedAt = Date.now() - Math.max(0, Number(seedElapsedSec) || 0) * 1000;
    if (aiLiveTimerHandle) clearInterval(aiLiveTimerHandle);
    const tick = () => {
      const txt = formatElapsedClock(Date.now() - aiLiveStartedAt);
      $$(".ai-live-timer").forEach((el) => { el.textContent = txt; });
    };
    tick();
    aiLiveTimerHandle = setInterval(tick, 120);
  }

  function stopAiLiveTimer() {
    if (aiLiveTimerHandle) {
      clearInterval(aiLiveTimerHandle);
      aiLiveTimerHandle = null;
    }
  }

  function updateAiTopbarLiveStatus(text) {
    const t = $("#ai-topbar-live-text");
    if (t && text) t.textContent = text;
  }

  function renderAiLiveCardHtml(m, hasStreamedText = false) {
    const tools = m.tools || [];
    const runningTool = tools.find((t) => t.running);
    const status = runningTool
      ? `正在执行 ${getAiToolLabel(runningTool.name)}${formatToolTarget(runningTool) ? ` · ${formatToolTarget(runningTool)}` : ""}`
      : (m.statusText || "Agent 思考与规划中...");
    updateAiTopbarLiveStatus(hasStreamedText ? "正在生成回复" : status);
    const elapsedStr = aiLiveStartedAt ? formatElapsedClock(Date.now() - aiLiveStartedAt) : "0.0s";
    if (hasStreamedText) {
      const charCnt = (m.content || "").length;
      return `
        <div class="ai-stream-bar">
          <div class="ai-stream-bar-l">
            <span class="ai-live-orb sm"></span>
            <span>正在流式输出 · ${charCnt} 字</span>
          </div>
          <span class="ai-live-timer">${elapsedStr}</span>
        </div>
      `;
    }
    const stepBadge = tools.length ? `<span class="ai-live-step-pill">第 ${tools.length} 步</span>` : "";
    return `
      <div class="ai-live-card">
        <div class="ai-live-card-l">
          <span class="ai-live-orb"></span>
          <span class="ai-live-text">${escapeHtml(status)}</span>
        </div>
        <div class="ai-live-card-r">
          ${stepBadge}
          <span class="ai-live-timer">${elapsedStr}</span>
        </div>
      </div>
    `;
  }

  function extractMessageArtifacts(m) {
    const seen = new Map();
    const addPath = (rawPath, label = "") => {
      const p = String(rawPath || "").trim().replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/, "");
      if (!p || !isSafeLocalLinkTarget(p)) return;
      const key = normalizeArtifactKey(p);
      if (!key || seen.has(key)) return;
      const name = p.split("/").filter(Boolean).pop() || p;
      const info = classifyArtifactExt(p);
      seen.set(key, { path: p, key, name, label: label || name, kind: info.kind, badge: info.badge });
    };

    // 1. Files explicitly written or modified by agent tools
    for (const t of (m.tools || [])) {
      if (!["write_file", "code_write", "code_edit"].includes(t.name)) continue;
      if (t.ok === false) continue;
      const p = t.args?.path;
      if (p) addPath(p);
    }

    // 2. Local markdown links [label](path) and backtick file paths in reply
    const text = String(m.content || "");
    const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    let lm;
    while ((lm = linkRe.exec(text)) !== null) {
      const href = lm[2];
      if (!/^https?:\/\//i.test(href) && isSafeLocalLinkTarget(href)) {
        addPath(href, lm[1]);
      }
    }
    const codeRe = /`([^`\n]+)`/g;
    let cm;
    while ((cm = codeRe.exec(text)) !== null) {
      if (isLikelyArtifactPath(cm[1])) addPath(cm[1]);
    }
    return Array.from(seen.values()).slice(0, 8);
  }

  function renderAiArtifactsHtml(m) {
    if (m.thinking) return "";
    const items = extractMessageArtifacts(m);
    if (!items.length) return "";
    const liveBlocks = [];
    const imgBlocks = [];
    const fileCards = [];

    for (const it of items) {
      const enc = encodeURIComponent(it.path);
      const rawUrl = `/api/ai/artifact?path=${enc}&mode=raw`;
      const dlUrl = `/api/ai/artifact?path=${enc}&mode=download`;
      if (it.kind === "svg" || it.kind === "html") {
        liveBlocks.push(`
          <div class="ai-art-live-card">
            <div class="ai-art-live-bar">
              <div class="ai-art-live-info">
                <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
                <span class="ai-art-live-name" title="${escapeHtml(it.path)}">${escapeHtml(it.name)}</span>
              </div>
              <div class="btn-group">
                <button type="button" class="btn btn-xs btn-primary ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview">全屏预览</button>
                <button type="button" class="btn btn-xs btn-soft ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="source">源码</button>
                <a class="btn btn-xs btn-ghost" href="${dlUrl}" download>下载</a>
              </div>
            </div>
            <div class="ai-art-live-frame-wrap">
              <iframe class="ai-art-live-frame" src="${rawUrl}" sandbox="allow-scripts" loading="lazy" title="${escapeHtml(it.name)}"></iframe>
            </div>
          </div>
        `);
      } else if (it.kind === "image") {
        imgBlocks.push(`
          <div class="ai-art-img-card ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview" title="点击查看大图">
            <img src="${rawUrl}" alt="${escapeHtml(it.name)}" loading="lazy" />
            <div class="ai-art-live-bar">
              <div class="ai-art-live-info">
                <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
                <span class="ai-art-live-name">${escapeHtml(it.name)}</span>
              </div>
              <span class="ais-soft-tag">点击放大</span>
            </div>
          </div>
        `);
      } else {
        fileCards.push(`
          <div class="ai-art-file-card ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview" title="点击直接打开查看">
            <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
            <div class="ai-art-file-meta">
              <div class="ai-art-file-name">${escapeHtml(it.name)}</div>
              <div class="ai-art-file-path">${escapeHtml(it.key)}</div>
            </div>
            <span class="ais-soft-tag">打开</span>
          </div>
        `);
      }
    }

    return `
      <div class="ai-artifacts-shelf">
        ${liveBlocks.join("")}
        ${imgBlocks.join("")}
        ${fileCards.length ? `<div class="ai-art-files-row">${fileCards.join("")}</div>` : ""}
      </div>
    `;
  }

  function renderAiArtifactModalBody() {
    const body = $("#ai-art-body");
    const meta = currentArtifactMeta;
    if (!body || !meta) return;

    const showBgBtn = (currentArtifactView === "preview") && (meta.kind === "svg" || meta.kind === "image");
    $("#btn-ai-art-bg")?.classList.toggle("hidden", !showBgBtn);
    if ($("#btn-ai-art-bg")) $("#btn-ai-art-bg").textContent = currentArtifactLightBg ? "深色画布" : "浅色画布";
    body.classList.toggle("light-canvas", showBgBtn && currentArtifactLightBg);

    $$("#ai-art-view-seg .ais-seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.artView === currentArtifactView);
    });

    if (currentArtifactView === "source" || meta.kind === "code") {
      const code = meta.content || "";
      body.innerHTML = `<pre class="ai-art-code-stage">${escapeHtml(code)}${meta.truncated ? "\n\n...（文件超过 256KB，已截断预览，可点击右上角下载完整文件）" : ""}</pre>`;
      return;
    }
    if (meta.kind === "svg" || meta.kind === "html") {
      body.innerHTML = `<iframe class="ai-art-iframe" src="${meta.raw_url}" sandbox="allow-scripts" title="${escapeHtml(meta.name)}"></iframe>`;
      return;
    }
    if (meta.kind === "image") {
      body.innerHTML = `<div class="ai-art-img-stage"><img src="${meta.raw_url}" alt="${escapeHtml(meta.name)}" /></div>`;
      return;
    }
    if (meta.kind === "markdown") {
      body.innerHTML = `<div class="ai-art-md-stage">${renderSimpleMd(meta.content || "")}</div>`;
      return;
    }
    if (meta.kind === "pdf") {
      body.innerHTML = `<iframe class="ai-art-iframe" src="${meta.raw_url}" title="${escapeHtml(meta.name)}"></iframe>`;
      return;
    }
    if (meta.kind === "video") {
      body.innerHTML = `<div class="ai-art-media-stage"><video controls playsinline src="${meta.raw_url}"></video></div>`;
      return;
    }
    if (meta.kind === "audio") {
      body.innerHTML = `<div class="ai-art-media-stage"><div class="ais-card-title">${escapeHtml(meta.name)}</div><audio controls src="${meta.raw_url}"></audio></div>`;
      return;
    }
    body.innerHTML = `
      <div class="ai-art-media-stage">
        <div class="ais-card-title">${escapeHtml(meta.name)}</div>
        <div class="muted-text" style="font-size:12.5px;">该文件类型暂不支持内嵌预览，可直接下载或跳转所在目录查看</div>
        <a class="btn btn-sm btn-primary" href="${meta.download_url}" download>下载文件</a>
      </div>
    `;
  }

  function closeAiArtifactModal() {
    $("#ai-artifact-modal")?.classList.add("hidden");
    const body = $("#ai-art-body");
    if (body) body.innerHTML = "";
    currentArtifactMeta = null;
  }

  async function openAiArtifactViewer(rawPath, preferView = "preview") {
    if (!rawPath) return;
    const modal = $("#ai-artifact-modal");
    const body = $("#ai-art-body");
    if (!modal || !body) return;
    modal.classList.remove("hidden");
    syncNavGuard();
    if ($("#ai-art-title")) $("#ai-art-title").textContent = rawPath.split("/").filter(Boolean).pop() || "产物预览";
    if ($("#ai-art-meta")) $("#ai-art-meta").textContent = "正在加载文件...";
    body.classList.remove("light-canvas");
    body.innerHTML = `<div class="ai-art-media-stage"><span class="ai-live-orb"></span><span class="muted-text" style="font-size:12.5px;">正在加载预览...</span></div>`;

    try {
      const meta = await api(`/api/ai/artifact?path=${encodeURIComponent(rawPath)}&mode=meta`);
      currentArtifactMeta = meta;
      const canDual = ["svg", "html", "markdown"].includes(meta.kind);
      currentArtifactView = (preferView === "source" && (canDual || meta.kind === "code"))
        ? "source"
        : (meta.kind === "code" ? "source" : "preview");
      currentArtifactLightBg = meta.kind === "svg";

      if ($("#ai-art-kind")) $("#ai-art-kind").textContent = (meta.ext ? meta.ext.replace(".", "") : meta.kind).toUpperCase();
      if ($("#ai-art-title")) $("#ai-art-title").textContent = meta.name || "产物预览";
      const sizeStr = meta.size >= 1048576 ? `${(meta.size / 1048576).toFixed(2)} MB`
        : (meta.size >= 1024 ? `${(meta.size / 1024).toFixed(1)} KB` : `${meta.size} B`);
      if ($("#ai-art-meta")) $("#ai-art-meta").textContent = `${meta.display_path}  ·  ${sizeStr}`;

      $("#ai-art-view-seg")?.classList.toggle("hidden", !canDual);
      $("#btn-ai-art-copy")?.classList.toggle("hidden", !["svg", "html", "markdown", "code"].includes(meta.kind));
      $("#btn-ai-art-edit")?.classList.toggle("hidden", !meta.can_edit);
      $("#btn-ai-art-locate")?.classList.toggle("hidden", !meta.nas_dir);
      if ($("#btn-ai-art-newtab")) $("#btn-ai-art-newtab").href = meta.raw_url;
      if ($("#btn-ai-art-download")) $("#btn-ai-art-download").href = meta.download_url;

      renderAiArtifactModalBody();
    } catch (ex) {
      body.innerHTML = `<div class="ai-art-media-stage"><div class="ais-status-bar err">无法打开文件：${escapeHtml(ex.message)}</div></div>`;
    }
  }

  $("#btn-close-ai-artifact")?.addEventListener("click", closeAiArtifactModal);
  $("#ai-artifact-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-artifact-modal")) closeAiArtifactModal();
  });
  $$("#ai-art-view-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      currentArtifactView = b.dataset.artView || "preview";
      renderAiArtifactModalBody();
    });
  });
  $("#btn-ai-art-bg")?.addEventListener("click", () => {
    currentArtifactLightBg = !currentArtifactLightBg;
    renderAiArtifactModalBody();
  });
  $("#btn-ai-art-copy")?.addEventListener("click", async () => {
    if (!currentArtifactMeta) return;
    try {
      await navigator.clipboard.writeText(currentArtifactMeta.content || "");
      toast("已复制内容到剪贴板");
    } catch { toast("复制失败，请手动选中复制"); }
  });
  $("#btn-ai-art-edit")?.addEventListener("click", () => {
    const rel = currentArtifactMeta?.nas_rel;
    if (!rel) return;
    closeAiArtifactModal();
    openTextEditor(rel);
  });
  $("#btn-ai-art-locate")?.addEventListener("click", () => {
    const dir = currentArtifactMeta?.nas_dir;
    if (!dir) return;
    closeAiArtifactModal();
    switchPage("files");
    loadFiles(dir);
  });

  // Event delegation inside AI chat messages & artifact markdown stage
  $("#ai-messages")?.addEventListener("click", (e) => {
    const link = e.target.closest(".ai-file-link, .ai-art-open-btn");
    if (!link) return;
    if (e.target.closest("a[download]")) return;
    e.preventDefault();
    const p = link.dataset.artifactPath;
    if (p) openAiArtifactViewer(p, link.dataset.artView || "preview");
  });
  $("#ai-art-body")?.addEventListener("click", (e) => {
    const link = e.target.closest(".ai-file-link");
    if (!link) return;
    e.preventDefault();
    if (link.dataset.artifactPath) openAiArtifactViewer(link.dataset.artifactPath, "preview");
  });
  $("#ai-topbar-live-pill")?.addEventListener("click", () => {
    const box = $("#ai-messages");
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  });

  function updateAiContextMeter(msgs = []) {
    const el = $("#ai-ctx-meter");
    if (!el) return;
    let bytes = 0;
    const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
    for (const m of (msgs || [])) {
      const txt = String(m.content || "");
      bytes += enc ? enc.encode(txt).length : txt.length * 2;
      if (Array.isArray(m.tools) && m.tools.length) bytes += m.tools.length * 90;
    }
    const maxBytes = 256 * 1024;
    const kb = bytes / 1024;
    const pct = Math.min(100, Math.round((bytes / maxBytes) * 100));
    el.textContent = `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} / 256 KB`;
    el.classList.toggle("warn", pct >= 70 && pct < 90);
    el.classList.toggle("hot", pct >= 90);
    el.title = `当前会话上下文约 ${kb.toFixed(1)} KB / 256 KB（${msgs.length} 条消息，按大小滑动窗口，不限条数）`;
  }

  function renderAiMessages() {
    const box = $("#ai-messages");
    if (!box) return;
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    const msgs = sess?.messages || [];
    updateAiContextMeter(msgs);
    if (!msgs.length) {
      box.innerHTML = `
        <div class="ai-welcome">
          <div class="ai-welcome-title">NovaNAS Agent Core</div>
          <div class="ai-welcome-sub">精简 9 核工具按需扩展 · 子代理隔离调研 · MCP 插件生态 · 产物内嵌直开 · 后台断线续跑</div>
          <div class="ai-quick-prompts">
            <button type="button" class="ai-prompt-chip" data-prompt="/status">📊 实时状态 (/status)</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我体检一下 NAS 的存储、电池、代理节点与各项服务状态">📡 系统体检</button>
            <button type="button" class="ai-prompt-chip" data-prompt="/skills">🧩 查看按需技能库</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我查看 DEV_HANDOFF.md 和最近代码提交记录">🛠️ 查看开发交接</button>
          </div>
        </div>
      `;
      box.querySelectorAll(".ai-prompt-chip").forEach((b) => {
        b.onclick = () => sendAiMessage(b.dataset.prompt || "");
      });
      return;
    }
    box.innerHTML = "";
    msgs.forEach((m, idx) => {
      const div = document.createElement("div");
      div.className = `ai-msg ${m.role === "user" ? "user" : "assistant"}`;
      const traceHtml = m.role === "assistant" ? renderAgentTraceHtml(m, !!m.thinking) : "";
      const hasRealText = !!(m.content && m.content !== "思考中...");
      let bubbleBody = "";
      if (m.role === "user") {
        bubbleBody = escapeHtml(m.content || "").replace(/\n/g, "<br>");
      } else if (m.thinking) {
        bubbleBody = hasRealText
          ? `${traceHtml}${renderSimpleMd(m.content || "")}<span class="ai-stream-caret"></span>${renderAiLiveCardHtml(m, true)}`
          : `${traceHtml}${renderAiLiveCardHtml(m, false)}`;
      } else {
        bubbleBody = `${traceHtml}${renderSimpleMd(m.content || "")}${renderAiArtifactsHtml(m)}`;
      }
      const modeTag = m.mode && m.mode !== "auto" ? ` · ${m.mode}` : "";
      const showActs = !m.thinking && !aiState.sending;
      const metaHtml = m.model && !m.thinking ? `<div class="ai-meta">${escapeHtml(m.model + modeTag)}</div>` : `<div></div>`;
      const actsHtml = showActs ? `
        <div class="ai-msg-actions">
          <button type="button" class="ai-msg-act-btn ai-btn-fork" data-midx="${idx}" title="保留原对话并从此处分叉新会话">🌿 分叉</button>
          <button type="button" class="ai-msg-act-btn ai-btn-retry" data-midx="${idx}" title="回退到这一轮并重新生成">↻ 重试</button>
        </div>
      ` : "";
      div.innerHTML = `
        <div class="ai-bubble">${bubbleBody}</div>
        ${(metaHtml || actsHtml) ? `<div class="ai-msg-footer">${metaHtml}${actsHtml}</div>` : ""}
      `;
      box.appendChild(div);
    });
    box.querySelectorAll(".ai-btn-fork").forEach((b) => {
      b.onclick = () => forkAiSessionAt(parseInt(b.dataset.midx || "0", 10));
    });
    box.querySelectorAll(".ai-btn-retry").forEach((b) => {
      b.onclick = () => retryAiMessageAt(parseInt(b.dataset.midx || "0", 10));
    });
    box.scrollTop = box.scrollHeight;
  }

  function setAiRunningUI(running, seedElapsedSec = 0) {
    aiState.sending = running;
    const sendBtn = $("#ai-send-btn");
    const stopBtn = $("#ai-stop-btn");
    if (sendBtn) {
      sendBtn.classList.toggle("hidden", running);
      sendBtn.disabled = running;
    }
    if (stopBtn) stopBtn.classList.toggle("hidden", !running);
    $("#ai-topbar-live-pill")?.classList.toggle("hidden", !running);
    $("#ai-chat-form")?.classList.toggle("is-running", running);
    if (running) {
      updateAiTopbarLiveStatus("Agent 思考中");
      startAiLiveTimer(seedElapsedSec);
    } else {
      stopAiLiveTimer();
    }
  }

  async function consumeAiEventStream(resp, sess) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let sseBuf = "";
    let streamedText = "";
    let finalSession = null;

    const getLiveMsg = () => (sess && sess.messages.length ? sess.messages[sess.messages.length - 1] : null);
    const updateLiveBubble = () => {
      const box = $("#ai-messages");
      const lastBubble = box?.querySelector(".ai-msg.assistant:last-child .ai-bubble");
      const lm = getLiveMsg();
      if (lastBubble && lm) {
        const traceHtml = renderAgentTraceHtml(lm, true);
        const bodyHtml = streamedText
          ? `${renderSimpleMd(streamedText)}<span class="ai-stream-caret"></span>${renderAiLiveCardHtml(lm, true)}`
          : renderAiLiveCardHtml(lm, false);
        lastBubble.innerHTML = `${traceHtml}${bodyHtml}`;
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
        const lm = getLiveMsg();
        if (ev.type === "run_start") {
          aiState.activeRunId = ev.run_id || "";
        } else if (ev.type === "status" && lm) {
          lm.statusText = ev.text || "";
          updateLiveBubble();
        } else if (ev.type === "skill_loaded" && lm) {
          lm.skills_loaded = lm.skills_loaded || [];
          if (ev.id && !lm.skills_loaded.includes(ev.id)) lm.skills_loaded.push(ev.id);
          updateLiveBubble();
        } else if (ev.type === "toolset_loaded" && lm) {
          lm.toolsets_loaded = lm.toolsets_loaded || [];
          if (ev.id && !lm.toolsets_loaded.includes(ev.id)) lm.toolsets_loaded.push(ev.id);
          updateLiveBubble();
        } else if (ev.type === "subagent_start" && lm) {
          lm.subagents = lm.subagents || [];
          lm.subagents.push({ sub_id: ev.sub_id, role: ev.role, profile: ev.profile, task: ev.task, done: false });
          lm.statusText = `子代理「${ev.role || "调研员"}」独立执行中...`;
          updateLiveBubble();
        } else if (ev.type === "subagent_end" && lm) {
          lm.subagents = lm.subagents || [];
          const sa = lm.subagents.find((x) => x.sub_id === ev.sub_id) || lm.subagents[lm.subagents.length - 1];
          if (sa) { sa.done = true; sa.steps = ev.steps; }
          lm.statusText = "正在汇总子代理报告...";
          updateLiveBubble();
        } else if (ev.type === "plan" && lm) {
          lm.plan = ev.tasks || [];
          updateLiveBubble();
        } else if (ev.type === "tool_start" && lm) {
          lm.tools = lm.tools || [];
          lm.tools.push({ call_id: ev.call_id, name: ev.name, args: ev.args || {}, running: true });
          lm.statusText = `正在执行 ${AI_TOOL_LABELS[ev.name] || ev.name}...`;
          updateLiveBubble();
        } else if (ev.type === "tool_end" && lm) {
          lm.tools = lm.tools || [];
          const existing = lm.tools.find((t) => t.call_id === ev.call_id) || lm.tools[lm.tools.length - 1];
          if (existing) {
            existing.running = false;
            existing.ok = ev.ok;
            existing.duration_ms = ev.duration_ms;
            existing.preview = ev.preview;
          }
          lm.statusText = "正在整合工具结果...";
          updateLiveBubble();
        } else if (ev.type === "delta" && ev.text) {
          streamedText += ev.text;
          if (lm) {
            lm.content = streamedText;
          }
          updateLiveBubble();
        } else if (ev.type === "done" && ev.session) {
          finalSession = ev.session;
        } else if (ev.type === "error") {
          throw new Error(ev.error || "流式输出异常");
        }
      }
    }
    return finalSession;
  }

  async function checkAndReattachAiRun() {
    if (aiState.sending || !aiState.currentId) return;
    try {
      const st = await api(`/api/ai/run/status?session_id=${encodeURIComponent(aiState.currentId)}`);
      const active = st.active;
      if (!active || active.status !== "running") return;
      const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
      if (!sess) return;
      aiState.activeRunId = active.run_id;
      sess.messages.push({
        role: "assistant",
        content: active.partial_reply || "",
        thinking: true,
        statusText: "已重连正在后台运行的 Agent 任务...",
        tools: active.tools || [],
        plan: active.plan || [],
        skills_loaded: active.skills_loaded || [],
      });
      renderAiMessages();
      setAiRunningUI(true, active.elapsed_sec || 0);
      try {
        const resp = await fetch(`/api/ai/run/stream?run_id=${encodeURIComponent(active.run_id)}&from=0`, { credentials: "same-origin" });
        if (resp.ok && resp.body) {
          const finalSession = await consumeAiEventStream(resp, sess);
          if (finalSession) {
            const idx = aiState.sessions.findIndex((s) => s.id === finalSession.id);
            if (idx >= 0) aiState.sessions[idx] = finalSession;
          }
        }
      } finally {
        aiState.activeRunId = "";
        setAiRunningUI(false);
        renderAiSessionSelect();
        renderAiMessages();
        refreshAiInboxBadge();
      }
    } catch {}
  }

  async function sendAiMessage(overrideText = "") {
    if (aiState.sending) return;
    const inp = $("#ai-input");
    const text = (overrideText || inp?.value || "").trim();
    if (!text) return;
    $("#ai-slash-menu")?.classList.add("hidden");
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
    setAiRunningUI(true);
    if (sess) {
      sess.messages.push({ role: "user", content: text, mode: aiState.mode });
      sess.messages.push({ role: "assistant", content: "", thinking: true, statusText: "Agent 思考与规划中...", tools: [], plan: [], skills_loaded: [] });
      renderAiMessages();
    }
    try {
      const model = $("#ai-model-select")?.value || aiState.config?.model || "";
      const resp = await fetch("/api/ai/chat/stream", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: aiState.currentId,
          message: text,
          model,
          mode: aiState.mode,
        }),
      });
      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const finalSession = await consumeAiEventStream(resp, sess);
      if (finalSession) {
        const idx = aiState.sessions.findIndex((s) => s.id === finalSession.id);
        if (idx >= 0) aiState.sessions[idx] = finalSession;
        else aiState.sessions.unshift(finalSession);
        aiState.currentId = finalSession.id;
      }
      renderAiSessionSelect();
      renderAiMessages();
      refreshAiInboxBadge();
    } catch (e) {
      if (sess && sess.messages.length) {
        sess.messages[sess.messages.length - 1] = { role: "assistant", content: `请求失败：${e.message}` };
        renderAiMessages();
      }
      toast(e.message || "AI 请求失败");
    } finally {
      aiState.activeRunId = "";
      setAiRunningUI(false);
    }
  }

  $("#ai-stop-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/ai/run/stop", {
        method: "POST",
        body: JSON.stringify({ session_id: aiState.currentId, run_id: aiState.activeRunId }),
      });
      toast("已发送中断信号");
    } catch (e) { toast(e.message); }
  });

  // Mode pills + /compact quick button
  $$("#ai-mode-bar .ai-mode-pill[data-amode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      aiState.mode = btn.dataset.amode || "auto";
      $$("#ai-mode-bar .ai-mode-pill[data-amode]").forEach((b) => b.classList.toggle("active", b === btn));
      const hints = {
        auto: "输入指令或 / 查看斜杠命令...",
        chat: "纯净对话模式（零工具负担，直接对话）...",
        dev: "系统开发模式（已预加载协同规范，直接改码+安全热部署）...",
        ops: "运维巡检模式（已预加载运维手册，排查服务/代理/硬件）...",
      };
      const inp = $("#ai-input");
      if (inp) inp.placeholder = hints[aiState.mode] || hints.auto;
    });
  });

  $("#btn-ai-compact")?.addEventListener("click", () => {
    if (!aiState.currentId) return toast("当前还没有对话记录");
    sendAiMessage("/compact");
  });

  // Slash command menu
  const AI_SLASH_CMDS = [
    { cmd: "/dev ", desc: "切至开发模式并执行代码改动与热部署" },
    { cmd: "/ops ", desc: "切至运维模式排查 NAS 服务与代理" },
    { cmd: "/chat ", desc: "纯净对话模式（不加载技能与工具）" },
    { cmd: "/skill ", desc: "按需指定加载某个技能，如 /skill novanas_dev.md ..." },
    { cmd: "/compact", desc: "压缩当前超长对话历史为高密度摘要" },
    { cmd: "/status", desc: "零 Token 秒查 NAS 实时硬件、服务与心跳状态" },
    { cmd: "/skills", desc: "列出全部按需技能及其触发条件" },
    { cmd: "/heartbeat", desc: "立刻运行一次零 Token 硬件/外网健康巡检" },
    { cmd: "/rollback", desc: "一键回滚 ~/novanas 代码至上一个正常快照" },
  ];

  function updateAiSlashMenu() {
    const inp = $("#ai-input");
    const menu = $("#ai-slash-menu");
    if (!inp || !menu) return;
    const v = inp.value;
    if (!v.startsWith("/") || v.includes("\n") || v.length > 24) {
      menu.classList.add("hidden");
      return;
    }
    const q = v.toLowerCase();
    const matched = AI_SLASH_CMDS.filter((x) => x.cmd.toLowerCase().startsWith(q));
    if (!matched.length) {
      menu.classList.add("hidden");
      return;
    }
    menu.innerHTML = matched.map((x) => `
      <button type="button" class="ai-slash-item" data-scmd="${escapeHtml(x.cmd)}">
        <span class="ai-slash-cmd">${escapeHtml(x.cmd.trim())}</span>
        <span class="ai-slash-desc">${escapeHtml(x.desc)}</span>
      </button>
    `).join("");
    menu.classList.remove("hidden");
    menu.querySelectorAll(".ai-slash-item").forEach((btn) => {
      btn.onclick = () => {
        const c = btn.dataset.scmd || "";
        menu.classList.add("hidden");
        if (c.endsWith(" ")) {
          inp.value = c;
          inp.focus();
        } else {
          inp.value = "";
          sendAiMessage(c);
        }
      };
    });
  }
  $("#ai-input")?.addEventListener("input", () => {
    const inp = $("#ai-input");
    if (inp) {
      inp.style.height = "auto";
      inp.style.height = Math.min(180, Math.max(40, inp.scrollHeight)) + "px";
    }
    updateAiSlashMenu();
  });

  $("#btn-ai-slash")?.addEventListener("click", () => {
    const inp = $("#ai-input");
    if (!inp) return;
    if (!inp.value.startsWith("/")) inp.value = "/";
    inp.focus();
    updateAiSlashMenu();
  });

  // Desktop left session rail toggle, new chat & quick dock
  $("#btn-ai-rail-toggle")?.addEventListener("click", () => {
    $(".ai-workbench")?.classList.toggle("rail-collapsed");
  });
  $("#btn-ai-rail-new")?.addEventListener("click", () => $("#btn-ai-new")?.click());
  $("#ai-header-model-btn")?.addEventListener("click", () => openAiSettingsModal("model"));
  $$(".ai-rail-dock-btn").forEach((b) => {
    b.addEventListener("click", () => openAiSettingsModal(b.dataset.railTab || "model"));
  });
  $("#ai-model-select")?.addEventListener("change", async (e) => {
    const mdl = (e.target.value || "").trim();
    if (!mdl) return;
    const hm = $("#ai-header-model-name");
    if (hm) hm.textContent = mdl;
    try {
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "set_model", model: mdl }) });
      if (res.config) aiState.config = res.config;
      renderAiModelPanel();
      renderAiQuickModelChips();
      toast(`已切换并保存默认模型：${mdl}`);
    } catch (ex) {
      toast(`保存模型失败：${ex.message}`);
    }
  });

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
      aiState.sessions = (res.sessions || []).filter((s) => s.id !== "bills_quick_session");
      aiState.currentId = aiState.sessions[0]?.id || "";
      renderAiSessionSelect();
      renderAiMessages();
    } catch (e) { toast(e.message); }
  });
  // =====================================================================
  // Agent Core v4 Settings Studio Controller (Unified 2-Column Studio)
  // =====================================================================
  let editingProfileId = "";
  let fetchedEditorModels = [];
  let aiSkillsCache = [];
  let aiCronMode = "daily";
  let aiDefaultModeSel = "auto";
  const aiProfileTestResults = {};

  const AI_PROVIDER_PRESETS = {
    deepseek: { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat", use_proxy: false },
    openai: { name: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o", use_proxy: true },
    openrouter: { name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4", use_proxy: true },
    gemini: { name: "Gemini OpenAI", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-pro", use_proxy: true },
    siliconflow: { name: "硅基流动", base_url: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3", use_proxy: false },
    ollama: { name: "本地 Ollama", base_url: "http://192.168.1.4:11434/v1", model: "qwen2.5:14b", use_proxy: false },
  };

  const AI_PROMPT_PRESETS = {
    default: "",
    engineer: "你是 NovaNAS 高级全栈与 Linux 运维工程师。回答严谨直接、用证据说话；修改源码前先核对上下文与交接日志，优先给出清晰 diff 与验证结论，不做无根据猜测。",
    concise: "回答始终保持极简干练，直击要点，优先用短列表和表格呈现，省略客套废话；能直接调用工具查证或完成的事不反问。",
  };

  function setCfgStatus(msg = "", level = "") {
    const el = $("#ai-cfg-status");
    if (!el) return;
    el.textContent = msg;
    el.className = "ais-status-bar" + (level ? ` ${level}` : "") + (msg ? "" : " hidden");
  }

  function renderAiQuickModelChips() {
    const bar = $("#ais-quick-model-bar");
    if (!bar) return;
    const models = aiState.models || [];
    const cur = aiState.config?.model || $("#ai-model-select")?.value || "";
    if (models.length <= 1) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    const top = models.slice(0, 14);
    bar.innerHTML = top.map((m) => `
      <button type="button" class="ais-model-chip ${m === cur ? "active" : ""}" data-qmodel="${escapeHtml(m)}">${escapeHtml(m)}</button>
    `).join("");
    bar.querySelectorAll(".ais-model-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sel = $("#ai-model-select");
        if (sel) {
          sel.value = btn.dataset.qmodel;
          sel.dispatchEvent(new Event("change"));
        }
      });
    });
  }

  function renderFetchedEditorChips() {
    const wrap = $("#ais-fetched-models-wrap");
    const box = $("#ais-fetched-chips");
    if (!wrap || !box) return;
    if (!fetchedEditorModels.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const q = ($("#ais-fetched-search")?.value || "").trim().toLowerCase();
    const cur = ($("#ai-cfg-model")?.value || "").trim();
    const filtered = q ? fetchedEditorModels.filter((m) => m.toLowerCase().includes(q)) : fetchedEditorModels;
    box.innerHTML = filtered.slice(0, 48).map((m) => `
      <button type="button" class="ais-model-chip ${m === cur ? "active" : ""}" data-emodel="${escapeHtml(m)}">${escapeHtml(m)}</button>
    `).join("") || `<span class="muted-text" style="font-size:11.5px;">未匹配到模型</span>`;
    box.querySelectorAll(".ais-model-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        if ($("#ai-cfg-model")) $("#ai-cfg-model").value = btn.dataset.emodel;
        renderFetchedEditorChips();
      });
    });
  }

  function openAiProfileEditor(profile = null) {
    editingProfileId = profile ? profile.id : "";
    fetchedEditorModels = [];
    if ($("#ais-pe-title")) $("#ais-pe-title").textContent = profile ? `编辑接口 · ${profile.name}` : "新增 API 接口";
    if ($("#ai-cfg-name")) $("#ai-cfg-name").value = profile ? (profile.name || "") : "";
    if ($("#ai-cfg-baseurl")) $("#ai-cfg-baseurl").value = profile ? (profile.base_url || "") : "";
    if ($("#ai-cfg-key")) {
      $("#ai-cfg-key").type = "password";
      $("#ai-cfg-key").value = "";
      $("#ai-cfg-key").placeholder = profile && profile.has_key
        ? `已加密保存 (${profile.api_key_masked})，留空保持不变`
        : "sk-...（必填）";
    }
    if ($("#ai-cfg-model")) $("#ai-cfg-model").value = profile ? (profile.model || "") : "";
    if ($("#ai-cfg-proxy")) $("#ai-cfg-proxy").checked = !!(profile && profile.use_proxy);
    if ($("#ais-fetched-search")) $("#ais-fetched-search").value = "";
    $("#ais-fetched-models-wrap")?.classList.add("hidden");
    setCfgStatus("");
    const ed = $("#ais-profile-editor");
    if (ed) {
      ed.classList.remove("hidden");
      ed.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    $("#ai-cfg-name")?.focus();
  }

  function closeAiProfileEditor() {
    $("#ais-profile-editor")?.classList.add("hidden");
    editingProfileId = "";
    fetchedEditorModels = [];
    setCfgStatus("");
  }

  function renderAiModelPanel() {
    const c = aiState.config || {};
    const list = c.profiles || [];
    const active = list.find((p) => p.id === c.active_profile) || list[0] || null;
    if ($("#ais-active-provider-badge")) $("#ais-active-provider-badge").textContent = active ? active.name : "未配置";
    if ($("#ais-active-proxy-badge")) $("#ais-active-proxy-badge").classList.toggle("hidden", !(active && active.use_proxy));
    if ($("#ais-active-url-preview")) {
      $("#ais-active-url-preview").textContent = active
        ? `${active.base_url || "—"}  ·  ${active.has_key ? `Key ${active.api_key_masked}` : "⚠ 尚未填写 API Key"}`
        : "请点击下方「＋ 新增接口」完成首次配置";
    }

    const activeTest = active ? aiProfileTestResults[active.id] : null;
    const activeTestEl = $("#ais-active-test-badge");
    if (activeTestEl) {
      if (activeTest) {
        activeTestEl.className = `ais-soft-tag ${activeTest.ok ? "ok" : "err"}`;
        activeTestEl.textContent = activeTest.ok ? `✓ ${activeTest.latency_ms}ms` : `✕ 连接失败`;
        activeTestEl.title = activeTest.ok ? (activeTest.detail || "连通正常") : (activeTest.error || "连接失败");
      } else {
        activeTestEl.className = "ais-soft-tag hidden";
        activeTestEl.textContent = "";
      }
    }

    const box = $("#ais-profiles-list");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="ais-empty">尚未添加任何 API 接口，点击右上角「＋ 新增接口」开始配置。</div>`;
      return;
    }
    box.innerHTML = list.map((p) => {
      const isAct = p.id === c.active_profile;
      const tr = aiProfileTestResults[p.id];
      const testTag = tr
        ? (tr.ok
            ? `<span class="ais-soft-tag ok" title="${escapeHtml(tr.detail || "")}">✓ ${tr.latency_ms}ms</span>`
            : `<span class="ais-soft-tag err" title="${escapeHtml(tr.error || "")}">✕ 异常</span>`)
        : "";
      return `
        <div class="ais-provider-card ${isAct ? "active" : ""}" data-pid="${escapeHtml(p.id)}">
          <div class="ais-pc-top">
            <div class="ais-pc-name">${escapeHtml(p.name)}</div>
            ${isAct ? `<span class="ais-gold-tag">● 当前启用</span>` : `<button type="button" class="btn btn-xs btn-soft ais-p-switch">切换启用</button>`}
          </div>
          <div class="ais-mono-sub" title="${escapeHtml(p.base_url || "")}">${escapeHtml(p.base_url || "—")}</div>
          <div class="ais-pc-tags">
            <span class="ais-soft-tag">${escapeHtml(p.model || "未设默认模型")}</span>
            <span class="ais-soft-tag ${p.has_key ? "ok" : "warn"}">${p.has_key ? "已配置 Key" : "缺 Key"}</span>
            ${p.use_proxy ? `<span class="ais-soft-tag">代理</span>` : ""}
            ${testTag}
          </div>
          ${tr && !tr.ok ? `<div class="ais-status-bar err" style="padding:5px 8px;font-size:11px;">${escapeHtml(tr.error || "连接失败")}</div>` : ""}
          <div class="ais-pc-foot">
            <span class="ais-mono-sub" style="margin:0;">${escapeHtml(p.api_key_masked || "未配置密钥")}</span>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-soft ais-p-test" title="测试该接口真实对话连通性与延迟">测连通</button>
              <button type="button" class="btn btn-xs btn-soft ais-p-edit">编辑</button>
              ${list.length > 1 ? `<button type="button" class="btn btn-xs btn-ghost ais-p-del">删</button>` : ""}
            </div>
          </div>
        </div>
      `;
    }).join("");

    box.querySelectorAll(".ais-provider-card").forEach((card) => {
      const pid = card.dataset.pid;
      const prof = list.find((x) => x.id === pid);
      if (!prof) return;
      card.querySelector(".ais-p-switch")?.addEventListener("click", async () => {
        try {
          const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "switch", profile_id: pid }) });
          if (res.config) aiState.config = res.config;
          await loadAiConfig();
          toast(`已切换接口：${prof.name}`);
          fetchAiModels(false);
        } catch (ex) { toast(ex.message); }
      });
      card.querySelector(".ais-p-test")?.addEventListener("click", async (ev) => {
        const b = ev.currentTarget;
        b.disabled = true;
        b.textContent = "测试中...";
        try {
          const res = await api("/api/ai/test", { method: "POST", body: JSON.stringify({ profile_id: pid }) });
          if (res.ok) {
            const detail = res.mode === "chat"
              ? `模型 ${res.model} 对话响应正常（${res.latency_ms}ms）`
              : `接口 /models 连通正常（${res.models_count || 0} 个模型，${res.latency_ms}ms）`;
            aiProfileTestResults[pid] = { ok: true, latency_ms: res.latency_ms, detail };
            toast(`✓「${prof.name}」${detail}`);
          } else {
            aiProfileTestResults[pid] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通测试失败" };
            toast(`✕「${prof.name}」连通失败：${res.error || "未知错误"}`);
          }
          renderAiModelPanel();
        } catch (ex) {
          aiProfileTestResults[pid] = { ok: false, latency_ms: 0, error: ex.message };
          toast(`✕「${prof.name}」测试出错：${ex.message}`);
          renderAiModelPanel();
        }
      });
      card.querySelector(".ais-p-edit")?.addEventListener("click", () => openAiProfileEditor(prof));
      card.querySelector(".ais-p-del")?.addEventListener("click", async () => {
        if (!confirm(`确定删除接口配置「${prof.name}」吗？`)) return;
        try {
          const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "delete_profile", profile_id: pid }) });
          if (res.config) aiState.config = res.config;
          delete aiProfileTestResults[pid];
          if (editingProfileId === pid) closeAiProfileEditor();
          await loadAiConfig();
          toast("已删除接口配置");
          fetchAiModels(false);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  $("#btn-ais-test-active")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const c = aiState.config || {};
    const pid = c.active_profile || "";
    const mdl = $("#ai-model-select")?.value || c.model || "";
    btn.disabled = true;
    btn.textContent = "测试中...";
    try {
      const res = await api("/api/ai/test", { method: "POST", body: JSON.stringify({ profile_id: pid, model: mdl }) });
      if (res.ok) {
        const detail = res.mode === "chat"
          ? `模型 ${res.model} 连通正常（${res.latency_ms}ms）`
          : `接口连通正常（${res.latency_ms}ms）`;
        if (pid) aiProfileTestResults[pid] = { ok: true, latency_ms: res.latency_ms, detail };
        toast(`✓ ${detail}`);
      } else {
        if (pid) aiProfileTestResults[pid] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通失败" };
        toast(`✕ 连通失败：${res.error || "未知错误"}`);
      }
      renderAiModelPanel();
    } catch (ex) {
      toast(`✕ 测试失败：${ex.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连通";
    }
  });

  $("#btn-ais-test-profile")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!base_url) { setCfgStatus("请先填写 Base URL", "err"); return; }
    btn.disabled = true;
    btn.textContent = "测试中...";
    setCfgStatus("正在发送最小测试请求验证 Base URL / API Key / 模型可用性...");
    try {
      const res = await api("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({
          profile_id: editingProfileId,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          model: ($("#ai-cfg-model")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
        }),
      });
      if (res.ok) {
        const msg = res.mode === "chat"
          ? `✓ 连通测试通过（${res.latency_ms}ms）· 模型 ${res.model} 响应正常${res.reply ? `：「${res.reply}」` : ""}`
          : `✓ 接口 /models 连通正常（${res.latency_ms}ms，共 ${res.models_count || 0} 个模型；填好默认模型可再测真实对话）`;
        setCfgStatus(msg, "ok");
        if (editingProfileId) {
          aiProfileTestResults[editingProfileId] = { ok: true, latency_ms: res.latency_ms, detail: msg };
          renderAiModelPanel();
        }
      } else {
        setCfgStatus(`✕ 连通测试失败（${res.latency_ms || 0}ms）：${res.error || "未知错误"}`, "err");
        if (editingProfileId) {
          aiProfileTestResults[editingProfileId] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通失败" };
          renderAiModelPanel();
        }
      }
    } catch (ex) {
      setCfgStatus(`✕ 连通测试出错：${ex.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连通性";
    }
  });

  $("#btn-ais-refresh-models")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "刷新中...";
    try {
      await fetchAiModels(true);
    } finally {
      btn.disabled = false;
      btn.textContent = "刷新列表";
    }
  });
  $("#btn-ais-add-profile")?.addEventListener("click", () => openAiProfileEditor(null));
  $("#btn-ais-cancel-profile")?.addEventListener("click", closeAiProfileEditor);
  $("#btn-ais-toggle-key")?.addEventListener("click", () => {
    const inp = $("#ai-cfg-key");
    if (!inp) return;
    inp.type = inp.type === "password" ? "text" : "password";
  });
  $$("#ais-profile-editor .ais-preset-chip[data-preset]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const p = AI_PROVIDER_PRESETS[chip.dataset.preset];
      if (!p) return;
      if (!$("#ai-cfg-name").value.trim()) $("#ai-cfg-name").value = p.name;
      $("#ai-cfg-baseurl").value = p.base_url;
      if (!$("#ai-cfg-model").value.trim()) $("#ai-cfg-model").value = p.model;
      $("#ai-cfg-proxy").checked = p.use_proxy;
      setCfgStatus(`已填充 ${p.name} 预设，填写 API Key 后可点「测试连通性」或「拉取模型」`);
    });
  });
  $("#ais-fetched-search")?.addEventListener("input", renderFetchedEditorChips);
  $("#ai-cfg-model")?.addEventListener("input", () => {
    if (fetchedEditorModels.length) renderFetchedEditorChips();
  });

  $("#btn-ai-fetch-models")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!base_url) { setCfgStatus("请先填写 Base URL", "err"); return; }
    btn.disabled = true;
    btn.textContent = "探测中...";
    setCfgStatus("正在连接接口并拉取可用模型...");
    try {
      const res = await api("/api/ai/models", {
        method: "POST",
        body: JSON.stringify({
          profile_id: editingProfileId,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
        }),
      });
      fetchedEditorModels = res.models || [];
      const ms = res.latency_ms || 0;
      if ($("#ais-fetched-meta")) {
        $("#ais-fetched-meta").textContent = `✓ 连接成功（${ms}ms）· 发现 ${fetchedEditorModels.length} 个模型，点击即可填入`;
      }
      setCfgStatus(`接口连通正常（${ms}ms），共拉取到 ${fetchedEditorModels.length} 个模型`, "ok");
      if (fetchedEditorModels.length && !$("#ai-cfg-model").value.trim()) {
        $("#ai-cfg-model").value = fetchedEditorModels[0];
      }
      renderFetchedEditorChips();
    } catch (ex) {
      fetchedEditorModels = [];
      $("#ais-fetched-models-wrap")?.classList.add("hidden");
      setCfgStatus(`探测失败：${ex.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "拉取模型";
    }
  });

  async function submitAiProfile(setActive = true) {
    const name = ($("#ai-cfg-name")?.value || "").trim();
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!name || !base_url) { setCfgStatus("配置名称和 Base URL 不能为空", "err"); return; }
    try {
      const res = await api("/api/ai/config", {
        method: "POST",
        body: JSON.stringify({
          action: "save_profile",
          profile_id: editingProfileId,
          name,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          model: ($("#ai-cfg-model")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
          set_active: setActive,
        }),
      });
      if (res.config) aiState.config = res.config;
      closeAiProfileEditor();
      await loadAiConfig();
      toast(setActive ? `已保存并启用接口「${name}」` : `已保存接口「${name}」`);
      if (setActive) fetchAiModels(false);
    } catch (ex) {
      setCfgStatus(`保存失败：${ex.message}`, "err");
    }
  }
  $("#ai-config-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitAiProfile(true);
  });
  $("#btn-ais-save-only")?.addEventListener("click", () => submitAiProfile(false));

  // --- Tab 2: Autonomy & Persona (Core) ---
  function updatePromptCounter() {
    const el = $("#ais-prompt-count");
    const ta = $("#ai-cfg-prompt");
    if (el && ta) el.textContent = `${ta.value.length} / 4000 字符`;
  }
  function setCoreDefaultModeUI(mode) {
    aiDefaultModeSel = ["auto", "chat", "dev", "ops"].includes(mode) ? mode : "auto";
    $$("#ais-default-mode-group .ais-seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === aiDefaultModeSel);
    });
  }
  $$("#ais-default-mode-group .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setCoreDefaultModeUI(b.dataset.mode));
  });
  $("#ai-core-rounds")?.addEventListener("input", (e) => {
    if ($("#ai-core-rounds-val")) $("#ai-core-rounds-val").textContent = `${e.target.value} 轮`;
  });
  $("#ai-cfg-prompt")?.addEventListener("input", updatePromptCounter);
  $$(".ais-prompt-preset").forEach((b) => {
    b.addEventListener("click", () => {
      const val = AI_PROMPT_PRESETS[b.dataset.promptPreset];
      if (val !== undefined && $("#ai-cfg-prompt")) {
        $("#ai-cfg-prompt").value = val;
        updatePromptCounter();
        toast(val ? `已套用「${b.textContent}」提示词模板` : "已清空自定义提示词（恢复默认管家）");
      }
    });
  });

  async function loadAiCoreAutonomyPanel() {
    await loadAiConfig();
    const c = aiState.config || {};
    setCoreDefaultModeUI(c.default_mode || "auto");
    if ($("#ai-cfg-tools")) $("#ai-cfg-tools").checked = c.enable_tools !== false;
    if ($("#ai-core-shell")) $("#ai-core-shell").checked = c.enable_shell !== false;
    const rounds = c.max_rounds || 20;
    if ($("#ai-core-rounds")) $("#ai-core-rounds").value = rounds;
    if ($("#ai-core-rounds-val")) $("#ai-core-rounds-val").textContent = `${rounds} 轮`;
    if ($("#ai-cfg-prompt")) $("#ai-cfg-prompt").value = c.system_prompt || "";
    updatePromptCounter();
  }

  $("#ai-core-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const rounds = parseInt($("#ai-core-rounds")?.value || "20", 10) || 20;
      const res = await api("/api/ai/config", {
        method: "POST",
        body: JSON.stringify({
          action: "save_agent_core",
          default_mode: aiDefaultModeSel,
          enable_tools: !!$("#ai-cfg-tools")?.checked,
          enable_shell: !!$("#ai-core-shell")?.checked,
          max_rounds: rounds,
          system_prompt: ($("#ai-cfg-prompt")?.value || "").trim(),
        }),
      });
      if (res.config) aiState.config = res.config;
      syncAiWorkbenchMode(aiDefaultModeSel);
      const cb = $("#ais-badge-core");
      if (cb) cb.textContent = `${rounds}轮`;
      toast("自治权限与人设配置已保存");
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 3: Progressive Skills ---
  function renderAiSkillsList() {
    const box = $("#ai-skills-list");
    if (!box) return;
    const q = ($("#ais-skill-search")?.value || "").trim().toLowerCase();
    const list = aiSkillsCache.filter((s) => {
      if (!q) return true;
      return `${s.name || ""} ${s.id || ""} ${s.description || ""}`.toLowerCase().includes(q);
    });
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = `<div class="ais-empty">${q ? "没有匹配的技能" : "暂无按需技能，点击右上角「＋ 新建技能」添加。"}</div>`;
      return;
    }
    for (const s of list) {
      const card = document.createElement("div");
      card.className = `ais-card ${s.enabled ? "" : "disabled-card"}`;
      card.innerHTML = `
        <div class="ais-card-head">
          <div class="ais-card-left">
            <label class="ais-switch" title="启用 / 停用技能"><input type="checkbox" class="ai-skill-chk" ${s.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
            <span class="ais-card-title">${escapeHtml(s.name)}</span>
            <span class="ais-soft-tag ais-mono">${escapeHtml(s.id)}</span>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-soft ai-skill-edit">编辑</button>
            <button type="button" class="btn btn-xs btn-ghost ai-skill-del">删</button>
          </div>
        </div>
        <div class="ais-card-desc gold">触发条件：${escapeHtml(s.description || (s.content || "").slice(0, 120))}</div>
      `;
      card.querySelector(".ai-skill-chk").onchange = async (ev) => {
        const enabled = ev.target.checked;
        await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "toggle", id: s.id, enabled }) });
        s.enabled = enabled;
        card.classList.toggle("disabled-card", !enabled);
        updateSkillsBadge();
        toast(enabled ? `已启用技能「${s.name}」` : `已停用技能「${s.name}」`);
      };
      card.querySelector(".ai-skill-edit").onclick = () => {
        if ($("#ai-skill-editor-title")) $("#ai-skill-editor-title").textContent = `编辑技能 · ${s.name}`;
        $("#ai-skill-id").value = s.id;
        $("#ai-skill-name").value = s.name;
        if ($("#ai-skill-desc")) $("#ai-skill-desc").value = s.description || "";
        $("#ai-skill-content").value = s.content || "";
        $("#ai-skill-form").classList.remove("hidden");
        $("#ai-skill-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
      card.querySelector(".ai-skill-del").onclick = async () => {
        if (!confirm(`确定删除技能「${s.name}」吗？`)) return;
        await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "delete", id: s.id }) });
        loadAiSkills();
      };
      box.appendChild(card);
    }
  }
  function updateSkillsBadge() {
    const el = $("#ais-badge-skills");
    if (!el) return;
    const on = aiSkillsCache.filter((s) => s.enabled).length;
    el.textContent = aiSkillsCache.length ? `${on}/${aiSkillsCache.length}` : "";
  }
  async function loadAiSkills() {
    try {
      const d = await api("/api/ai/skills");
      aiSkillsCache = d.skills || [];
      updateSkillsBadge();
      renderAiSkillsList();
    } catch (e) { toast(e.message); }
  }
  $("#ais-skill-search")?.addEventListener("input", renderAiSkillsList);
  $("#btn-ai-new-skill")?.addEventListener("click", () => {
    if ($("#ai-skill-editor-title")) $("#ai-skill-editor-title").textContent = "新建按需技能";
    $("#ai-skill-id").value = "";
    $("#ai-skill-name").value = "";
    if ($("#ai-skill-desc")) $("#ai-skill-desc").value = "";
    $("#ai-skill-content").value = "";
    $("#ai-skill-form").classList.remove("hidden");
    $("#ai-skill-name")?.focus();
  });
  $("#btn-ai-cancel-skill")?.addEventListener("click", () => $("#ai-skill-form")?.classList.add("hidden"));
  $("#ai-skill-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/ai/skills", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          id: $("#ai-skill-id").value,
          name: $("#ai-skill-name").value.trim(),
          description: $("#ai-skill-desc")?.value.trim() || "",
          content: $("#ai-skill-content").value,
          enabled: true,
        }),
      });
      $("#ai-skill-form").classList.add("hidden");
      toast("按需技能已保存并生效");
      loadAiSkills();
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 4: MCP Ecosystem ---
  function setMcpTransportUI(tp) {
    const isStdio = tp === "stdio";
    if ($("#ai-mcp-transport")) $("#ai-mcp-transport").value = isStdio ? "stdio" : "http";
    $$("#ais-mcp-tp-seg .ais-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.tp === (isStdio ? "stdio" : "http")));
    $("#ai-mcp-http-fields")?.classList.toggle("hidden", isStdio);
    $("#ai-mcp-stdio-fields")?.classList.toggle("hidden", !isStdio);
  }
  $$("#ais-mcp-tp-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setMcpTransportUI(b.dataset.tp));
  });

  async function loadAiMcpServers() {
    const box = $("#ai-mcp-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/mcp");
      const list = d.servers || [];
      const totalTools = list.filter((s) => s.enabled).reduce((acc, s) => acc + (s.tools || []).length, 0);
      const mb = $("#ais-badge-mcp");
      if (mb) mb.textContent = list.length ? (totalTools ? `${totalTools}工具` : String(list.length)) : "";

      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="ais-empty">尚未接入 MCP 插件。点击右上角「＋ 接入 MCP」即可挂载远程 HTTP/SSE 或本地 Stdio 工具生态。</div>`;
        return;
      }
      for (const s of list) {
        const tools = s.tools || [];
        const card = document.createElement("div");
        card.className = `ais-card ${s.enabled ? "" : "disabled-card"}`;
        const ep = s.transport === "stdio"
          ? `${s.command || ""} ${(s.args || []).join(" ")}`.trim()
          : (s.url || "");
        const statusBadge = s.last_error
          ? `<span class="ais-soft-tag err">探测异常</span>`
          : (tools.length ? `<span class="ais-soft-tag ok">已挂载 ${tools.length} 工具</span>` : `<span class="ais-soft-tag warn">待探测</span>`);
        card.innerHTML = `
          <div class="ais-card-head">
            <div class="ais-card-left">
              <label class="ais-switch" title="启用 / 停用 MCP"><input type="checkbox" class="ai-mcp-chk" ${s.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
              <span class="ais-card-title">${escapeHtml(s.name || s.id)}</span>
              <span class="ais-soft-tag">${escapeHtml((s.transport || "http").toUpperCase())}</span>
              ${statusBadge}
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary ai-mcp-sync">探测</button>
              <button type="button" class="btn btn-xs btn-soft ai-mcp-edit">编辑</button>
              <button type="button" class="btn btn-xs btn-ghost ai-mcp-del">删</button>
            </div>
          </div>
          <div class="ais-mono-sub" style="margin:0;">${escapeHtml(ep || "—")}</div>
          ${tools.length ? `<div class="ais-chip-row" style="margin-top:2px;">${tools.slice(0, 14).map((t) => `<span class="ais-tool-pill">${escapeHtml(t.name)}</span>`).join("")}${tools.length > 14 ? `<span class="ais-soft-tag">+${tools.length - 14}</span>` : ""}</div>` : ""}
          ${s.last_error ? `<div class="ais-status-bar err" style="padding:6px 9px;font-size:11.5px;">上次探测失败：${escapeHtml(s.last_error)}</div>` : ""}
        `;
        card.querySelector(".ai-mcp-chk").onchange = async (ev) => {
          const enabled = ev.target.checked;
          await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "toggle", id: s.id, enabled }) });
          card.classList.toggle("disabled-card", !enabled);
          toast(enabled ? `已启用 MCP「${s.name}」` : `已停用 MCP「${s.name}」`);
        };
        card.querySelector(".ai-mcp-edit").onclick = () => {
          if ($("#ai-mcp-editor-title")) $("#ai-mcp-editor-title").textContent = `编辑 MCP · ${s.name}`;
          $("#ai-mcp-id").value = s.id;
          $("#ai-mcp-name").value = s.name || "";
          setMcpTransportUI(s.transport || "http");
          $("#ai-mcp-url").value = s.url || "";
          $("#ai-mcp-auth").value = "";
          $("#ai-mcp-auth").placeholder = s.has_headers ? "已配置鉴权 Header，留空保持不变" : "Bearer xxx（可选）";
          $("#ai-mcp-cmd").value = s.command || "";
          $("#ai-mcp-args").value = (s.args || []).join(" ");
          $("#ai-mcp-form").classList.remove("hidden");
          $("#ai-mcp-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        card.querySelector(".ai-mcp-sync").onclick = async (ev) => {
          const b = ev.target;
          b.disabled = true; b.textContent = "探测中...";
          try {
            const res = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "discover", id: s.id }) });
            toast(`探测成功！发现 ${res.count || 0} 个 MCP 工具`);
            loadAiMcpServers();
          } catch (ex) {
            toast(`探测失败：${ex.message}`);
            loadAiMcpServers();
          } finally { b.disabled = false; b.textContent = "探测"; }
        };
        card.querySelector(".ai-mcp-del").onclick = async () => {
          if (!confirm(`确定移除 MCP 插件「${s.name}」吗？`)) return;
          await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "delete", id: s.id }) });
          loadAiMcpServers();
        };
        box.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }

  $("#btn-ai-new-mcp")?.addEventListener("click", () => {
    if ($("#ai-mcp-editor-title")) $("#ai-mcp-editor-title").textContent = "接入 MCP 外部插件";
    $("#ai-mcp-id").value = "";
    $("#ai-mcp-name").value = "";
    setMcpTransportUI("http");
    $("#ai-mcp-url").value = "";
    $("#ai-mcp-auth").value = "";
    $("#ai-mcp-auth").placeholder = "Bearer xxx（可选，加密存本地）";
    $("#ai-mcp-cmd").value = "";
    $("#ai-mcp-args").value = "";
    $("#ai-mcp-form").classList.remove("hidden");
    $("#ai-mcp-name")?.focus();
  });
  $("#btn-ai-cancel-mcp")?.addEventListener("click", () => $("#ai-mcp-form")?.classList.add("hidden"));
  $("#ai-mcp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const transport = $("#ai-mcp-transport").value;
    const auth = $("#ai-mcp-auth").value.trim();
    const payload = {
      action: "save",
      id: $("#ai-mcp-id").value,
      name: $("#ai-mcp-name").value.trim(),
      transport,
      url: $("#ai-mcp-url").value.trim(),
      command: $("#ai-mcp-cmd").value.trim(),
      args: $("#ai-mcp-args").value.trim(),
      enabled: true,
    };
    if (auth) payload.headers = { Authorization: auth };
    try {
      const res = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify(payload) });
      $("#ai-mcp-form").classList.add("hidden");
      const saved = (res.servers || []).find((x) => (payload.id ? x.id === payload.id : x.name === payload.name)) || (res.servers || []).slice(-1)[0];
      toast("MCP 插件已保存，正在探测工具...");
      await loadAiMcpServers();
      if (saved?.id) {
        try {
          const d = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "discover", id: saved.id }) });
          toast(`探测完成：发现 ${d.count || 0} 个 MCP 工具`);
          loadAiMcpServers();
        } catch (ex) { toast(`已保存但探测失败：${ex.message}`); loadAiMcpServers(); }
      }
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 5: Memory & Logs ---
  function updateMemoryStats() {
    const el = $("#ais-mem-stats");
    const ta = $("#ai-memory-editor");
    if (!el || !ta) return;
    const lines = ta.value ? ta.value.split("\n").length : 0;
    el.textContent = `${lines} 行 · ${ta.value.length} 字符`;
  }
  async function loadAiMemory() {
    try {
      const d = await api("/api/ai/memory");
      if ($("#ai-memory-editor")) $("#ai-memory-editor").value = d.memory || "";
      if ($("#ai-history-log")) $("#ai-history-log").textContent = d.history || "暂无事件日志";
      updateMemoryStats();
    } catch (e) { toast(e.message); }
  }
  $("#ai-memory-editor")?.addEventListener("input", updateMemoryStats);
  $("#ai-memory-editor")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      $("#btn-ai-save-mem")?.click();
    }
  });
  $("#btn-ai-save-mem")?.addEventListener("click", async () => {
    try {
      await api("/api/ai/memory", { method: "POST", body: JSON.stringify({ memory: $("#ai-memory-editor").value }) });
      toast("长期记忆 MEMORY.md 已保存");
    } catch (e) { toast(e.message); }
  });
  $("#btn-ai-refresh-mem")?.addEventListener("click", loadAiMemory);

  // --- Tab 6: Cron Automation ---
  function setCronModeUI(mode) {
    aiCronMode = ["daily", "interval", "manual"].includes(mode) ? mode : "daily";
    $$("#ais-cron-mode-seg .ais-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.cmode === aiCronMode));
    $("#ais-cron-daily-wrap")?.classList.toggle("hidden", aiCronMode !== "daily");
    $("#ais-cron-interval-wrap")?.classList.toggle("hidden", aiCronMode !== "interval");
  }
  $$("#ais-cron-mode-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setCronModeUI(b.dataset.cmode));
  });
  $$(".ais-iv-chip").forEach((b) => {
    b.addEventListener("click", () => {
      if ($("#ai-cron-interval")) $("#ai-cron-interval").value = b.dataset.iv;
    });
  });

  async function loadAiCrons() {
    const box = $("#ai-cron-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/cron");
      const list = d.crons || [];
      const cb = $("#ais-badge-cron");
      if (cb) {
        const on = list.filter((c) => c.enabled).length;
        cb.textContent = list.length ? `${on}/${list.length}` : "";
      }
      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="ais-empty">暂无定时任务。点击右上角「＋ 新建任务」，或在对话中直接让 Agent 帮你创建。</div>`;
        return;
      }
      for (const c of list) {
        const sched = c.daily_time ? `每天 ${c.daily_time}` : (c.interval_minutes >= 5 ? `每 ${c.interval_minutes} 分钟` : "仅手动触发");
        const lastStr = c.last_run ? new Date(c.last_run * 1000).toLocaleString() : "尚未运行";
        const card = document.createElement("div");
        card.className = `ais-card ${c.enabled ? "" : "disabled-card"}`;
        card.innerHTML = `
          <div class="ais-card-head">
            <div class="ais-card-left">
              <label class="ais-switch" title="启用 / 停用任务"><input type="checkbox" class="ai-cron-chk" ${c.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
              <span class="ais-card-title">${escapeHtml(c.name)}</span>
              <span class="ais-gold-tag">${escapeHtml(sched)}</span>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary ai-cron-run">▶ 运行</button>
              <button type="button" class="btn btn-xs btn-soft ai-cron-edit">编辑</button>
              <button type="button" class="btn btn-xs btn-ghost ai-cron-del">删</button>
            </div>
          </div>
          <div class="ais-card-desc">${escapeHtml(c.prompt)}</div>
          <div class="ais-mono-sub" style="margin:0;">上次执行：${escapeHtml(lastStr)}</div>
          ${c.last_result ? `<div class="ais-card-out">${escapeHtml(c.last_result)}</div>` : ""}
        `;
        card.querySelector(".ai-cron-chk").onchange = async (ev) => {
          const enabled = ev.target.checked;
          await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "toggle", id: c.id, enabled }) });
          card.classList.toggle("disabled-card", !enabled);
          toast(enabled ? `已启用定时任务「${c.name}」` : `已停用定时任务「${c.name}」`);
        };
        card.querySelector(".ai-cron-edit").onclick = () => {
          if ($("#ai-cron-editor-title")) $("#ai-cron-editor-title").textContent = `编辑任务 · ${c.name}`;
          if ($("#btn-ai-cron-submit")) $("#btn-ai-cron-submit").textContent = "保存任务修改";
          $("#ai-cron-id").value = c.id;
          $("#ai-cron-name").value = c.name || "";
          $("#ai-cron-prompt").value = c.prompt || "";
          if (c.daily_time) {
            setCronModeUI("daily");
            $("#ai-cron-time").value = c.daily_time;
          } else if (c.interval_minutes >= 5) {
            setCronModeUI("interval");
            $("#ai-cron-interval").value = c.interval_minutes;
          } else {
            setCronModeUI("manual");
          }
          $("#ai-cron-form").classList.remove("hidden");
          $("#ai-cron-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        card.querySelector(".ai-cron-run").onclick = async (ev) => {
          const b = ev.target;
          b.disabled = true; b.textContent = "执行中...";
          try {
            await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "run", id: c.id }) });
            toast(`定时任务「${c.name}」执行完成`);
            loadAiCrons();
          } catch (ex) { toast(ex.message); }
          finally { b.disabled = false; b.textContent = "▶ 运行"; }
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

  $("#btn-ai-new-cron")?.addEventListener("click", () => {
    if ($("#ai-cron-editor-title")) $("#ai-cron-editor-title").textContent = "新建定时任务";
    if ($("#btn-ai-cron-submit")) $("#btn-ai-cron-submit").textContent = "创建定时任务";
    $("#ai-cron-id").value = "";
    $("#ai-cron-name").value = "";
    $("#ai-cron-time").value = "08:30";
    $("#ai-cron-interval").value = "60";
    $("#ai-cron-prompt").value = "";
    setCronModeUI("daily");
    $("#ai-cron-form").classList.remove("hidden");
    $("#ai-cron-name")?.focus();
  });
  $("#btn-ai-cancel-cron")?.addEventListener("click", () => $("#ai-cron-form")?.classList.add("hidden"));
  $("#ai-cron-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cid = ($("#ai-cron-id")?.value || "").trim();
    const daily_time = aiCronMode === "daily" ? ($("#ai-cron-time")?.value || "").trim() : "";
    const interval_minutes = aiCronMode === "interval" ? Math.max(5, parseInt($("#ai-cron-interval")?.value || "60", 10) || 60) : 0;
    try {
      await api("/api/ai/cron", {
        method: "POST",
        body: JSON.stringify({
          action: cid ? "update" : "add",
          id: cid,
          name: $("#ai-cron-name").value.trim(),
          daily_time,
          interval_minutes,
          prompt: $("#ai-cron-prompt").value.trim(),
          enabled: true,
        }),
      });
      $("#ai-cron-form").classList.add("hidden");
      toast(cid ? "定时任务已更新" : "定时任务已创建");
      loadAiCrons();
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 7: Heartbeat Patrol, External Push & Inbox ---
  async function loadAiNotifyPanel() {
    await loadAiConfig();
    const c = aiState.config || {};
    if ($("#ai-core-hb")) $("#ai-core-hb").checked = c.heartbeat_enabled !== false;
    if ($("#ai-core-hb-min")) $("#ai-core-hb-min").value = c.heartbeat_interval_min || 30;
    if ($("#ai-core-notify-long")) $("#ai-core-notify-long").checked = c.notify_on_long_task !== false;
    if ($("#ai-core-notify-url")) {
      $("#ai-core-notify-url").value = "";
      $("#ai-core-notify-url").placeholder = c.has_notify_url
        ? `已配置 (${c.notify_url_masked})，留空保持不变`
        : "例：https://api.day.app/你的BarkKey/ 或企微/钉钉/Telegram Webhook";
    }
    $("#btn-ai-clear-notify")?.classList.toggle("hidden", !c.has_notify_url);
    if ($("#ai-hb-status-txt")) {
      $("#ai-hb-status-txt").textContent = `上次巡检：${c.heartbeat_last_status || "尚未巡检"}（无异常静默 0 Token）`;
    }
    await loadAiInbox(true);
  }

  async function loadAiInbox(markRead = false) {
    const box = $("#ai-inbox-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/inbox");
      const items = d.items || [];
      const runs = d.runs || [];
      const activeRuns = runs.filter((r) => r.status === "running");
      let html = "";
      if (activeRuns.length) {
        html += activeRuns.map((r) => `
          <div class="ais-card ais-inbox-card running">
            <div class="ais-card-head">
              <div class="ais-card-left">
                <span class="ais-live-dot"></span>
                <span class="ais-card-title">后台运行中 · ${escapeHtml(r.mode || "auto")}</span>
                <span class="ais-gold-tag">${r.elapsed_sec}s · ${(r.tools || []).length} 步</span>
              </div>
              <span class="ais-soft-tag">${escapeHtml(r.model || "")}</span>
            </div>
          </div>
        `).join("");
      }
      if (!items.length && !activeRuns.length) {
        box.innerHTML = `<div class="ais-empty">暂无后台动态或通知。定时任务结果、长任务完成与心跳告警都会汇总到这里。</div>`;
      } else {
        html += items.map((it) => `
          <div class="ais-card ais-inbox-card ${escapeHtml(it.level || "info")}">
            <div class="ais-card-head">
              <span class="ais-card-title">${escapeHtml(it.title || "通知")}</span>
              <span class="ais-mono-sub" style="margin:0;">${escapeHtml(it.time_str || "")}</span>
            </div>
            <div class="ais-card-desc" style="white-space:pre-wrap;">${escapeHtml(it.message || "")}</div>
          </div>
        `).join("");
        box.innerHTML = html;
      }
      if (markRead && d.unread > 0) {
        api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "read" }) }).catch(() => {});
        $("#ai-inbox-dot")?.classList.add("hidden");
        const badge = $("#ais-badge-notify");
        if (badge) { badge.textContent = ""; badge.classList.remove("alert"); }
      }
    } catch (e) { toast(e.message); }
  }

  $("#ai-notify-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const nu = $("#ai-core-notify-url")?.value.trim() || "";
      const payload = {
        action: "save_agent_core",
        heartbeat_enabled: !!$("#ai-core-hb")?.checked,
        heartbeat_interval_min: parseInt($("#ai-core-hb-min")?.value || "30", 10) || 30,
        notify_on_long_task: !!$("#ai-core-notify-long")?.checked,
      };
      if (nu) payload.notify_url = nu;
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify(payload) });
      if (res.config) aiState.config = res.config;
      toast("巡检与推送设置已保存");
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-clear-notify")?.addEventListener("click", async () => {
    if (!confirm("确定清除已保存的外部推送通道吗？")) return;
    try {
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "save_agent_core", clear_notify: true }) });
      if (res.config) aiState.config = res.config;
      toast("已清除外部推送通道");
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-hb-now")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = "体检中...";
    try {
      const res = await api("/api/ai/heartbeat", { method: "POST", body: JSON.stringify({ force_notify: false }) });
      toast(res.healthy ? `心跳体检正常：${res.status}` : `发现异常：${(res.alerts || []).join("；")}`);
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
    finally { b.disabled = false; b.textContent = "立即体检"; }
  });

  $("#btn-ai-test-notify")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "test_notify" }) });
      if (res.external_pushed) toast("测试通知已发送至外部推送通道！");
      else if (res.push_error) toast(`推送失败：${res.push_error}`);
      else toast("已写入本地收件箱（如需手机弹窗推送，请先填入 Bark/Webhook URL 并保存）");
      loadAiInbox(false);
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-inbox-refresh")?.addEventListener("click", () => loadAiInbox(true));
  $("#btn-ai-inbox-clear")?.addEventListener("click", async () => {
    await api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "clear" }) });
    loadAiInbox(false);
    toast("已清空收件箱");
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
  function toggleMusicPlay() {
    if (!gAudio) return;
    if (musicState.idx < 0 || !musicState.tracks[musicState.idx] || !gAudio.src) {
      if (musicState.tracks.length) {
        playMusicIndex(0);
      } else {
        toast("当前歌单暂无可播放曲目");
      }
      return;
    }
    if (gAudio.paused) gAudio.play().catch(() => {});
    else gAudio.pause();
  }
  $("#mini-m-play")?.addEventListener("click", toggleMusicPlay);
  $("#ym-btn-play")?.addEventListener("click", toggleMusicPlay);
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

  // Unified AI Settings Studio Modal (2-Column Obsidian Control Center)
  const AIS_STAGE_META = {
    model: ["模型与接口", "管理多套 OpenAI 兼容接口、一键热切服务商并持久化默认对话模型"],
    core: ["自治与人设", "配置 Agent Core v4 权限边界、默认工作模式、自主思考轮次与系统提示词"],
    skills: ["按需技能库", "渐进式技能手册（Progressive Disclosure），命中场景才加载，零上下文浪费"],
    mcp: ["MCP 外部插件", "挂载远程 HTTP/SSE 或本地 Stdio JSON-RPC 2.0 工具服务并一键探测"],
    memory: ["长期记忆与日志", "直接检视和编辑 MEMORY.md 长期事实，追溯 HISTORY.md 事件流水"],
    cron: ["后台定时任务", "按每日时间或固定间隔自动唤醒 Agent 执行任务并回报结果"],
    notify: ["心跳巡检与通知", "零 Token 健康巡检、外部手机推送通道与后台任务实时收件箱"],
  };

  function openAiSettingsModal(tab = "model") {
    $("#ai-settings-modal")?.classList.remove("hidden");
    switchAiSettingsTab(tab);
    syncNavGuard();
  }
  function closeAiSettingsModal() {
    $("#ai-settings-modal")?.classList.add("hidden");
  }
  function switchAiSettingsTab(tab) {
    const valid = AIS_STAGE_META[tab] ? tab : "model";
    $$("#ai-settings-tabs .ais-nav-item").forEach((b) => b.classList.toggle("active", b.dataset.aisTab === valid));
    $$(".ais-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `ais-panel-${valid}`));
    const [title, sub] = AIS_STAGE_META[valid];
    if ($("#ais-stage-title")) $("#ais-stage-title").textContent = title;
    if ($("#ais-stage-sub")) $("#ais-stage-sub").textContent = sub;
    if (valid === "model") { loadAiConfig(); renderAiQuickModelChips(); }
    if (valid === "core") loadAiCoreAutonomyPanel();
    if (valid === "skills") loadAiSkills();
    if (valid === "mcp") loadAiMcpServers();
    if (valid === "memory") loadAiMemory();
    if (valid === "cron") loadAiCrons();
    if (valid === "notify") loadAiNotifyPanel();
  }
  $("#btn-ai-settings")?.addEventListener("click", () => openAiSettingsModal("model"));
  $("#btn-ai-inbox")?.addEventListener("click", () => openAiSettingsModal("notify"));
  $$("[data-ais-close]").forEach((b) => b.addEventListener("click", closeAiSettingsModal));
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
  $$("#ai-settings-tabs .ais-nav-item").forEach((b) => {
    b.addEventListener("click", () => switchAiSettingsTab(b.dataset.aisTab || "model"));
  });

  // Reusable Floating Draggable Window Helper (Mouse + Touch PointerEvent)
  function resetFloatingModalPos(modalEl) {
    const card = modalEl?.querySelector(".float-modal-card");
    if (!card) return;
    card.dataset.dragX = "0";
    card.dataset.dragY = "0";
    card.style.transform = "";
  }

  function initFloatingModalDrag(modalEl) {
    const card = modalEl?.querySelector(".float-modal-card");
    const handle = modalEl?.querySelector(".float-drag-handle");
    if (!card || !handle || handle.dataset.dragBound) return;
    handle.dataset.dragBound = "1";

    let dragging = false;
    let startX = 0, startY = 0;
    let baseX = 0, baseY = 0;
    let minX = -300, maxX = 300, minY = -200, maxY = 200;

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest("button, a, input, select, textarea")) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseX = parseFloat(card.dataset.dragX || "0") || 0;
      baseY = parseFloat(card.dataset.dragY || "0") || 0;

      const rect = card.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      minX = baseX - (rect.left - pad);
      maxX = baseX + (vw - pad - rect.right);
      minY = baseY - (rect.top - pad);
      maxY = baseY + (vh - pad - rect.bottom);

      card.classList.add("dragging");
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const nx = Math.max(minX, Math.min(maxX, baseX + (e.clientX - startX)));
      const ny = Math.max(minY, Math.min(maxY, baseY + (e.clientY - startY)));
      card.dataset.dragX = String(nx);
      card.dataset.dragY = String(ny);
      card.style.transform = `translate3d(${nx}px, ${ny}px, 0)`;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove("dragging");
      try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
  }

  // NAS Storage card -> open frosted-glass Storage Breakdown floating modal (close via backdrop / X / ESC / phone Back)
  function openStorageModal() {
    const m = $("#storage-modal");
    if (!m) return;
    resetFloatingModalPos(m);
    m.classList.remove("hidden");
    initFloatingModalDrag(m);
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
  function normalizePinnedApps(ids) {
    return [...new Set(ids.map((id) => id === "drama" ? "anime" : id))];
  }

  let pinnedApps = [];
  let hasLocalPinned = false;
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_APPS_KEY) || "null");
    if (Array.isArray(raw)) {
      pinnedApps = normalizePinnedApps(raw);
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
        pinnedApps = normalizePinnedApps(res.pinned_apps);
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
    { name: "短剧剧场", desc: "红果 / 西饭 / 河马与公开短剧源", kw: "drama duanju hongguo xifan hema shua", nav: "drama" },
    { name: "电视直播", desc: "央视 / 卫视高清 IPTV", kw: "iptv tv dianshi zhibo", nav: "iptv" },
    { name: "云游戏厅", desc: "GBA / NES / SFC 云存档", kw: "games youxi moniqi", nav: "games" },
    { name: "全网下载", desc: "抖音 / B站 / X / YouTube", kw: "ytdlp download xiazai douyin bilibili", nav: "ytdlp" },
    { name: "账单统计", desc: "AI 自动记账与收支分析", kw: "bills zhangdan jizhang", nav: "bills" },
    { name: "健身与饮食", desc: "居家课表、拍照识餐与 AI 私教", kw: "fitness diet jianshen yinshi jianzhi zengji", nav: "fitness" },
    { name: "图片工坊", desc: "裁剪压缩、格式互转、GIF 与批量工具", kw: "image img photo compress convert gif watermark stitch exif tupian yasuo zhuanhuan dongtu", nav: "imgstudio" },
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
    toggleMusicPlay();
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

  // Music volume & mute control (persisted in localStorage)
  const SVG_VOL_ON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  const SVG_VOL_MUTE = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  let musicLastVol = 0.8;
  function applyMusicVolume(vol01, save = true) {
    const v = Math.max(0, Math.min(1, Number(vol01)));
    if (gAudio) {
      gAudio.volume = v;
      gAudio.muted = v === 0;
    }
    if (v > 0) musicLastVol = v;
    const pct = Math.round(v * 100);
    const slider = $("#ym-volume");
    const pctEl = $("#ym-vol-pct");
    const muteBtn = $("#ym-btn-mute");
    if (slider) slider.value = String(pct);
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (muteBtn) {
      muteBtn.innerHTML = pct === 0 ? SVG_VOL_MUTE : SVG_VOL_ON;
      muteBtn.classList.toggle("muted", pct === 0);
    }
    if (save) {
      try { localStorage.setItem("novanas_music_vol", String(pct)); } catch {}
    }
  }
  try {
    const savedVol = Number(localStorage.getItem("novanas_music_vol"));
    applyMusicVolume(Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100 ? savedVol / 100 : 0.8, false);
  } catch {
    applyMusicVolume(0.8, false);
  }
  $("#ym-volume")?.addEventListener("input", (e) => {
    applyMusicVolume((Number(e.target.value) || 0) / 100, true);
  });
  $("#ym-btn-mute")?.addEventListener("click", () => {
    const cur = gAudio ? (gAudio.muted ? 0 : gAudio.volume) : 0.8;
    if (cur > 0) applyMusicVolume(0, true);
    else applyMusicVolume(musicLastVol > 0 ? musicLastVol : 0.8, true);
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
  const gamesState = {
    all: [],
    filter: "all",
    search: "",
    sort: "recent",
    settings: { cdn_source: "local", auto_save_interval: 120 },
    cores: {},
    ejsCache: { files: 0, size: 0 },
    managingId: "",
    filteredList: [],
    page: 1,
    pageSize: 24,
    batchMode: false,
    selectedIds: new Set(),
  };

  async function purgeBrowserRomCache(paths) {
    if (!window.indexedDB || !paths?.length) return;
    const keys = paths.map((p) => `raw?path=${encodeURIComponent(p)}`);
    try {
      const req = indexedDB.open("EmulatorJS-rom");
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (db.objectStoreNames.contains("rom")) {
            const tx = db.transaction("rom", "readwrite");
            const store = tx.objectStore("rom");
            for (const k of keys) store.delete(k);
          }
        } catch {}
        db.close();
      };
    } catch {}
  }

  function updateGamesBatchUI() {
    const bar = $("#games-batch-bar");
    const cntEl = $("#games-batch-count");
    const delBtn = $("#btn-games-batch-del");
    const toggleBtn = $("#btn-games-batch");
    if (bar) bar.classList.toggle("hidden", !gamesState.batchMode);
    if (toggleBtn) toggleBtn.classList.toggle("btn-primary", gamesState.batchMode);
    const n = gamesState.selectedIds.size;
    if (cntEl) cntEl.textContent = `已选 ${n} 款`;
    if (delBtn) {
      delBtn.disabled = n === 0;
      delBtn.textContent = n > 0 ? `🗑️ 删除所选 (${n})` : "🗑️ 删除所选";
    }
  }

  function fmtPlayTime(sec) {
    const s = Number(sec || 0);
    if (s < 60) return s > 0 ? `${s}秒` : "";
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}分钟`;
    const h = (m / 60).toFixed(1).replace(/\.0$/, "");
    return `${h}小时`;
  }

  function fmtRelativeTime(ts) {
    if (!ts) return "";
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(ts));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天前`;
    const d = new Date(Number(ts) * 1000);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function buildPlayUrl(g) {
    const cdn = gamesState.settings?.cdn_source || "local";
    const autoSave = gamesState.settings?.auto_save_interval ?? 120;
    return `/play?id=${encodeURIComponent(g.id)}&path=${encodeURIComponent(g.path)}&core=${encodeURIComponent(g.core)}&name=${encodeURIComponent(g.name)}&cdn=${encodeURIComponent(cdn)}&autosave=${encodeURIComponent(autoSave)}`;
  }

  function renderGamesStatsAndSettings() {
    const badge = $("#games-stats-badge");
    const totalSaves = gamesState.all.reduce((acc, g) => acc + (g.save_count || 0), 0);
    if (badge) {
      badge.textContent = `${gamesState.all.length} 款 ROM · ${totalSaves} 个云存档`;
    }
    const cdnSel = $("#games-cdn-select");
    if (cdnSel && gamesState.settings?.cdn_source) cdnSel.value = gamesState.settings.cdn_source;
    const autoSel = $("#games-autosave-select");
    if (autoSel && gamesState.settings?.auto_save_interval !== undefined) {
      autoSel.value = String(gamesState.settings.auto_save_interval);
    }
    const cacheInfo = $("#games-cache-info");
    if (cacheInfo) {
      const c = gamesState.ejsCache || { files: 0, size: 0 };
      cacheInfo.textContent = `${c.files || 0} 个文件 · ${fmtBytes(c.size || 0)}`;
    }
  }

  function renderGamesFilters() {
    const bar = $("#games-filter-bar");
    if (!bar) return;
    const all = gamesState.all;
    const favCnt = all.filter((g) => g.favorite).length;
    const recentCnt = all.filter((g) => g.last_played > 0).length;
    const saveCnt = all.filter((g) => g.has_save).length;
    const platformMap = new Map();
    const catMap = new Map();
    for (const g of all) {
      const key = g.platform || g.core.toUpperCase();
      platformMap.set(key, (platformMap.get(key) || 0) + 1);
      if (g.category) {
        catMap.set(g.category, (catMap.get(g.category) || 0) + 1);
      }
    }

    const pills = [
      { id: "all", label: `全部 (${all.length})` },
      ...(favCnt ? [{ id: "fav", label: `★ 收藏 (${favCnt})` }] : []),
      ...(recentCnt ? [{ id: "recent", label: `🕒 最近 (${recentCnt})` }] : []),
      ...(saveCnt ? [{ id: "saved", label: `☁ 有存档 (${saveCnt})` }] : []),
      ...Array.from(platformMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([plat, cnt]) => ({ id: `plat:${plat}`, label: `${plat} (${cnt})` })),
      ...Array.from(catMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0], "zh-CN"))
        .map(([cat, cnt]) => ({ id: `cat:${cat}`, label: `📂 ${cat} (${cnt})` })),
    ];

    if (!pills.some((p) => p.id === gamesState.filter)) gamesState.filter = "all";
    bar.innerHTML = "";
    for (const p of pills) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `game-pill${gamesState.filter === p.id ? " active" : ""}`;
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        gamesState.filter = p.id;
        gamesState.page = 1;
        renderGamesFilters();
        renderGamesView();
      });
      bar.appendChild(btn);
    }
  }

  function renderGamesRecentStrip() {
    const strip = $("#games-recent-strip");
    if (!strip) return;
    const showRecent = gamesState.filter === "all" && !gamesState.search.trim();
    const recents = gamesState.all
      .filter((g) => g.last_played > 0)
      .sort((a, b) => b.last_played - a.last_played)
      .slice(0, 3);
    if (!showRecent || !recents.length) {
      strip.classList.add("hidden");
      strip.innerHTML = "";
      return;
    }
    strip.classList.remove("hidden");
    strip.innerHTML = `
      <div class="games-recent-label">🕒 继续游玩</div>
      <div class="games-recent-list">
        ${recents
          .map((g) => {
            const pt = fmtPlayTime(g.play_seconds);
            const meta = [g.platform, fmtRelativeTime(g.last_played), pt ? `已玩 ${pt}` : ""].filter(Boolean).join(" · ");
            return `
              <a class="game-recent-item" href="${buildPlayUrl(g)}">
                <div class="game-recent-info">
                  <div class="game-recent-name">${escapeHtml(g.name)}</div>
                  <div class="game-recent-meta">${escapeHtml(meta)}</div>
                </div>
                <span class="game-recent-play">▶ 继续</span>
              </a>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function createGameCardEl(g) {
    const card = document.createElement("div");
    const isSel = gamesState.batchMode && gamesState.selectedIds.has(g.id);
    card.className = `game-card${gamesState.batchMode ? " batch-mode" : ""}${isSel ? " is-selected" : ""}`;
    card.dataset.gid = g.id;
    const playUrl = buildPlayUrl(g);
    const pt = fmtPlayTime(g.play_seconds);
    const rightMeta = pt ? `⏱ ${pt}` : g.last_played ? fmtRelativeTime(g.last_played) : (g.category || g.ext);
    card.innerHTML = `
      <div class="game-cover">
        ${g.cover ? `<img src="${g.cover}" alt="" loading="lazy" />` : `🕹️<span class="game-cover-watermark">${escapeHtml(g.platform)}</span>`}
        ${
          gamesState.batchMode
            ? `<span class="game-select-check">${isSel ? "✓" : ""}</span>`
            : `<button type="button" class="game-fav-btn${g.favorite ? " is-fav" : ""}" title="${g.favorite ? "取消收藏" : "收藏"}">${g.favorite ? "★" : "☆"}</button>`
        }
        <span class="game-core-tag">${escapeHtml(g.platform)}</span>
        ${g.has_save ? `<span class="game-save-tag">☁ ${g.save_count || 1} 档</span>` : ""}
      </div>
      <div class="game-body">
        <div class="game-title" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</div>
        <div class="game-meta-row">
          <span>${fmtBytes(g.size)}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%;">${escapeHtml(rightMeta)}</span>
        </div>
        <div class="game-card-actions">
          <a class="btn btn-xs game-play-btn" href="${playUrl}">▶ 游玩</a>
          <button type="button" class="btn btn-xs btn-soft game-more-btn" title="管理游戏 / 封面 / 存档">⋯</button>
          <button type="button" class="btn btn-xs btn-soft game-del-btn" title="删除此 ROM">🗑</button>
        </div>
      </div>
    `;
    if (gamesState.batchMode) {
      card.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (gamesState.selectedIds.has(g.id)) {
          gamesState.selectedIds.delete(g.id);
          card.classList.remove("is-selected");
          const chk = card.querySelector(".game-select-check");
          if (chk) chk.textContent = "";
        } else {
          gamesState.selectedIds.add(g.id);
          card.classList.add("is-selected");
          const chk = card.querySelector(".game-select-check");
          if (chk) chk.textContent = "✓";
        }
        updateGamesBatchUI();
      });
    } else {
      card.querySelector(".game-fav-btn")?.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const nextFav = !g.favorite;
        g.favorite = nextFav;
        renderGamesFilters();
        renderGamesView();
        try {
          await api("/api/games/meta", {
            method: "POST",
            body: JSON.stringify({ id: g.id, favorite: nextFav }),
          });
        } catch (err) {
          g.favorite = !nextFav;
          toast("更新收藏失败：" + err.message);
          renderGamesFilters();
          renderGamesView();
        }
      });
      card.querySelector(".game-more-btn")?.addEventListener("click", () => openGameManageModal(g));
      card.querySelector(".game-del-btn")?.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (!confirm(`确定彻底删除「${g.name}」（包括 ROM、封面、云存档与本地缓存）吗？此操作不可撤销。`)) return;
        try {
          await api("/api/games/delete", {
            method: "POST",
            body: JSON.stringify({ id: g.id, delete_saves: true }),
          });
          purgeBrowserRomCache([g.path]);
          gamesState.all = gamesState.all.filter((x) => x.id !== g.id);
          toast(`已彻底删除 ${g.name}`);
          renderGamesStatsAndSettings();
          renderGamesFilters();
          renderGamesView();
        } catch (err) {
          toast("删除失败：" + err.message);
        }
      });
    }
    return card;
  }

  function renderGamesPage(scrollTop = false) {
    const grid = $("#games-grid");
    const pager = $("#games-pagination");
    if (!grid) return;
    const list = gamesState.filteredList;
    const totalPages = Math.max(1, Math.ceil(list.length / gamesState.pageSize));
    if (gamesState.page > totalPages) gamesState.page = totalPages;
    if (gamesState.page < 1) gamesState.page = 1;

    const start = (gamesState.page - 1) * gamesState.pageSize;
    const end = Math.min(list.length, start + gamesState.pageSize);
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      frag.appendChild(createGameCardEl(list[i]));
    }
    grid.appendChild(frag);

    if (pager) {
      if (totalPages <= 1) {
        pager.classList.add("hidden");
        pager.innerHTML = "";
      } else {
        pager.classList.remove("hidden");
        pager.innerHTML = `
          <button type="button" class="btn btn-xs btn-soft" id="gm-pg-first" ${gamesState.page <= 1 ? "disabled" : ""}>« 首页</button>
          <button type="button" class="btn btn-xs btn-soft" id="gm-pg-prev" ${gamesState.page <= 1 ? "disabled" : ""}>‹ 上一页</button>
          <span class="games-page-info">第 <strong>${gamesState.page}</strong> / ${totalPages} 页 · 共 ${list.length} 款</span>
          <button type="button" class="btn btn-xs btn-soft" id="gm-pg-next" ${gamesState.page >= totalPages ? "disabled" : ""}>下一页 ›</button>
          <button type="button" class="btn btn-xs btn-soft" id="gm-pg-last" ${gamesState.page >= totalPages ? "disabled" : ""}>末页 »</button>
          <select id="gm-pg-size" class="select-pill" style="height:28px;font-size:11.5px;">
            <option value="24" ${gamesState.pageSize === 24 ? "selected" : ""}>24 / 页</option>
            <option value="48" ${gamesState.pageSize === 48 ? "selected" : ""}>48 / 页</option>
          </select>
        `;
        $("#gm-pg-first")?.addEventListener("click", () => { gamesState.page = 1; renderGamesPage(true); });
        $("#gm-pg-prev")?.addEventListener("click", () => { gamesState.page--; renderGamesPage(true); });
        $("#gm-pg-next")?.addEventListener("click", () => { gamesState.page++; renderGamesPage(true); });
        $("#gm-pg-last")?.addEventListener("click", () => { gamesState.page = totalPages; renderGamesPage(true); });
        $("#gm-pg-size")?.addEventListener("change", (e) => {
          gamesState.pageSize = Number(e.target.value) || 24;
          gamesState.page = 1;
          renderGamesPage(true);
        });
      }
    }
    if (scrollTop) {
      $("#page-games")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function renderGamesView() {
    const grid = $("#games-grid");
    const pager = $("#games-pagination");
    if (!grid) return;
    renderGamesRecentStrip();

    const kw = gamesState.search.trim().toLowerCase();
    let list = gamesState.all.filter((g) => {
      if (gamesState.filter === "fav" && !g.favorite) return false;
      if (gamesState.filter === "recent" && !(g.last_played > 0)) return false;
      if (gamesState.filter === "saved" && !g.has_save) return false;
      if (gamesState.filter.startsWith("plat:")) {
        const plat = gamesState.filter.slice(5);
        if ((g.platform || g.core.toUpperCase()) !== plat) return false;
      }
      if (gamesState.filter.startsWith("cat:")) {
        const cat = gamesState.filter.slice(4);
        if (g.category !== cat) return false;
      }
      if (kw) {
        const hay = `${g.name} ${g.raw_name || ""} ${g.filename} ${g.platform} ${g.core} ${g.category || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const sortMode = gamesState.sort;
    list.sort((a, b) => {
      if (sortMode === "recent") {
        if ((b.last_played || 0) !== (a.last_played || 0)) return (b.last_played || 0) - (a.last_played || 0);
        if (b.favorite !== a.favorite) return b.favorite ? 1 : -1;
        return a.name.localeCompare(b.name, "zh-CN");
      }
      if (sortMode === "favorite") {
        if (b.favorite !== a.favorite) return b.favorite ? 1 : -1;
        return (b.last_played || 0) - (a.last_played || 0) || a.name.localeCompare(b.name, "zh-CN");
      }
      if (sortMode === "save") {
        return (b.save_mtime || 0) - (a.save_mtime || 0) || a.name.localeCompare(b.name, "zh-CN");
      }
      if (sortMode === "size") {
        return (b.size || 0) - (a.size || 0);
      }
      return a.name.localeCompare(b.name, "zh-CN");
    });

    if (!gamesState.all.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">/Games 目录为空。点击上方「＋ 上传 ROM」或直接拖入 .gba / .nds / .nes / .sfc / 街机 .zip 即可网页游玩与云存档</div>`;
      pager?.classList.add("hidden");
      return;
    }
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">当前筛选条件下暂无匹配游戏</div>`;
      pager?.classList.add("hidden");
      return;
    }

    gamesState.filteredList = list;
    renderGamesPage(false);
  }

  async function loadGames(forceRefresh = false) {
    const grid = $("#games-grid");
    if (!grid) return;
    try {
      const data = await api(forceRefresh ? "/api/games/list?refresh=1" : "/api/games/list");
      gamesState.all = data.games || [];
      if (data.settings) gamesState.settings = data.settings;
      if (data.cores) gamesState.cores = data.cores;
      if (data.ejs_cache) gamesState.ejsCache = data.ejs_cache;
      renderGamesStatsAndSettings();
      renderGamesFilters();
      renderGamesView();
    } catch (e) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function openGameManageModal(g) {
    gamesState.managingId = g.id;
    const modal = $("#game-manage-modal");
    if (!modal) return;
    $("#gm-modal-title").textContent = `管理 · ${g.name}`;
    $("#gm-file-info").textContent = `路径：${g.path} · 大小：${fmtBytes(g.size)}${g.play_count ? ` · 启动 ${g.play_count} 次` : ""}`;
    $("#gm-name-input").value = g.name === g.raw_name ? "" : g.name;
    $("#gm-del-saves").checked = true;

    const coreSel = $("#gm-core-select");
    coreSel.innerHTML = `<option value="">自动识别 (${escapeHtml(gamesState.cores[g.detected_core] || g.detected_core)})</option>`;
    for (const [ck, label] of Object.entries(gamesState.cores || {})) {
      const opt = document.createElement("option");
      opt.value = ck;
      opt.textContent = `${label} (${ck})`;
      coreSel.appendChild(opt);
    }
    coreSel.value = g.core !== g.detected_core ? g.core : "";

    modal.classList.remove("hidden");
    await refreshManageSavesList(g.id);
  }

  async function refreshManageSavesList(gid) {
    const box = $("#gm-saves-list");
    if (!box) return;
    box.innerHTML = `<div class="muted-text" style="font-size:12px;">正在读取云存档槽位...</div>`;
    try {
      const data = await api(`/api/games/saves?id=${encodeURIComponent(gid)}`);
      const saves = data.saves || [];
      box.innerHTML = "";
      for (const s of saves) {
        const row = document.createElement("div");
        row.className = "gm-save-row";
        const thumbHtml = s.has_thumb
          ? `<img class="gm-save-thumb" src="${s.thumb_url}" alt="" />`
          : `<div class="gm-save-thumb">${s.exists ? "💾" : "—"}</div>`;
        const metaText = s.exists
          ? `${fmtBytes(s.size)} · ${fmtRelativeTime(s.mtime)}`
          : "空槽位";
        row.innerHTML = `
          ${thumbHtml}
          <div class="gm-save-info">
            <div class="gm-save-name">${escapeHtml(s.label)}</div>
            <div class="gm-save-meta">${escapeHtml(metaText)}</div>
          </div>
          ${s.exists ? `<button type="button" class="btn btn-xs btn-ghost gm-del-slot">删除</button>` : ""}
        `;
        row.querySelector(".gm-del-slot")?.addEventListener("click", async () => {
          if (!confirm(`确定删除「${s.label}」吗？`)) return;
          try {
            await api("/api/games/save_delete", {
              method: "POST",
              body: JSON.stringify({ id: gid, slot: s.slot }),
            });
            toast(`已删除 ${s.label}`);
            await refreshManageSavesList(gid);
            loadGames();
          } catch (e) {
            toast("删除存档失败：" + e.message);
          }
        });
        box.appendChild(row);
      }
    } catch (e) {
      box.innerHTML = `<div class="muted-text" style="font-size:12px;">读取失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function closeGameManageModal() {
    $("#game-manage-modal")?.classList.add("hidden");
    gamesState.managingId = "";
  }

  $("#btn-gm-close")?.addEventListener("click", closeGameManageModal);
  $("#game-manage-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeGameManageModal();
  });

  $("#btn-gm-save-meta")?.addEventListener("click", async () => {
    const gid = gamesState.managingId;
    if (!gid) return;
    try {
      await api("/api/games/meta", {
        method: "POST",
        body: JSON.stringify({
          id: gid,
          display_name: ($("#gm-name-input")?.value || "").trim(),
          core_override: $("#gm-core-select")?.value || "",
        }),
      });
      toast("游戏信息已保存");
      closeGameManageModal();
      loadGames();
    } catch (e) {
      toast("保存失败：" + e.message);
    }
  });

  $("#btn-gm-cover")?.addEventListener("click", () => $("#games-cover-input")?.click());
  $("#games-cover-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const gid = gamesState.managingId;
    e.target.value = "";
    if (!file || !gid) return;
    try {
      toast("正在上传游戏封面...");
      const res = await fetch(`/api/games/cover?id=${encodeURIComponent(gid)}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "上传失败");
      toast("封面已更新");
      loadGames();
    } catch (err) {
      toast("封面上传失败：" + err.message);
    }
  });

  $("#btn-gm-delete")?.addEventListener("click", async () => {
    const gid = gamesState.managingId;
    if (!gid) return;
    const g = gamesState.all.find((x) => x.id === gid);
    const delSaves = !!$("#gm-del-saves")?.checked;
    if (!confirm(`确定永久删除 ROM「${g?.name || gid}」${delSaves ? "及其所有云存档" : ""}吗？`)) return;
    try {
      await api("/api/games/delete", {
        method: "POST",
        body: JSON.stringify({ id: gid, delete_saves: delSaves }),
      });
      if (g?.path) purgeBrowserRomCache([g.path]);
      toast("已彻底删除游戏");
      closeGameManageModal();
      loadGames();
    } catch (e) {
      toast("删除失败：" + e.message);
    }
  });

  async function uploadGameFiles(files) {
    const arr = Array.from(files || []);
    if (!arr.length) return;
    const panel = $("#games-upload-panel");
    const prog = $("#games-upload-progress");
    const fnameEl = $("#games-upload-fname");
    const pctEl = $("#games-upload-pct");
    const fillEl = $("#games-upload-fill");
    const folder = $("#games-upload-folder")?.value || "auto";
    panel?.classList.remove("hidden");
    prog?.classList.remove("hidden");

    let okCount = 0;
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      fnameEl.textContent = `[${i + 1}/${arr.length}] 上传 ${f.name} (${fmtBytes(f.size)})`;
      pctEl.textContent = "0%";
      fillEl.style.width = "0%";
      try {
        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", `/api/games/upload?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(f.name)}`);
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              const p = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
              pctEl.textContent = `${p}%`;
              fillEl.style.width = `${p}%`;
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else {
              try {
                const j = JSON.parse(xhr.responseText || "{}");
                reject(new Error(j.error || `HTTP ${xhr.status}`));
              } catch {
                reject(new Error(`HTTP ${xhr.status}`));
              }
            }
          };
          xhr.onerror = () => reject(new Error("网络错误"));
          xhr.send(f);
        });
        okCount++;
      } catch (err) {
        toast(`上传 ${f.name} 失败：${err.message}`);
      }
    }
    prog?.classList.add("hidden");
    if (okCount > 0) {
      toast(`成功上传 ${okCount} 个 ROM`);
      loadGames();
    }
  }

  $("#btn-games-refresh")?.addEventListener("click", () => loadGames(true));
  $("#btn-games-batch")?.addEventListener("click", () => {
    gamesState.batchMode = !gamesState.batchMode;
    if (!gamesState.batchMode) gamesState.selectedIds.clear();
    updateGamesBatchUI();
    renderGamesView();
  });
  $("#btn-games-batch-exit")?.addEventListener("click", () => {
    gamesState.batchMode = false;
    gamesState.selectedIds.clear();
    updateGamesBatchUI();
    renderGamesView();
  });
  $("#btn-games-sel-all")?.addEventListener("click", () => {
    for (const g of gamesState.filteredList) gamesState.selectedIds.add(g.id);
    updateGamesBatchUI();
    renderGamesView();
  });
  $("#btn-games-sel-none")?.addEventListener("click", () => {
    gamesState.selectedIds.clear();
    updateGamesBatchUI();
    renderGamesView();
  });
  $("#btn-games-batch-del")?.addEventListener("click", async () => {
    const ids = Array.from(gamesState.selectedIds);
    if (!ids.length) return;
    const delSaves = !!$("#games-batch-del-saves")?.checked;
    if (!confirm(`确定永久删除已选中的 ${ids.length} 款 ROM${delSaves ? "及其所有云存档" : ""}吗？此操作不可撤销。`)) return;
    try {
      const delSet = new Set(ids);
      const delPaths = gamesState.all.filter((g) => delSet.has(g.id)).map((g) => g.path);
      const res = await api("/api/games/delete", {
        method: "POST",
        body: JSON.stringify({ ids, delete_saves: delSaves }),
      });
      purgeBrowserRomCache(delPaths);
      gamesState.all = gamesState.all.filter((g) => !delSet.has(g.id));
      gamesState.selectedIds.clear();
      toast(`已彻底删除 ${res.count || ids.length} 款游戏`);
      updateGamesBatchUI();
      renderGamesStatsAndSettings();
      renderGamesFilters();
      renderGamesView();
    } catch (err) {
      toast("批量删除失败：" + err.message);
    }
  });
  $("#btn-games-upload")?.addEventListener("click", () => {
    $("#games-settings-panel")?.classList.add("hidden");
    $("#games-upload-panel")?.classList.toggle("hidden");
  });
  $("#btn-games-settings")?.addEventListener("click", () => {
    $("#games-upload-panel")?.classList.add("hidden");
    $("#games-settings-panel")?.classList.toggle("hidden");
  });
  $("#btn-games-pick-files")?.addEventListener("click", () => $("#games-upload-input")?.click());
  $("#games-upload-input")?.addEventListener("change", async (e) => {
    const files = e.target.files;
    await uploadGameFiles(files);
    e.target.value = "";
  });

  $("#games-search-input")?.addEventListener("input", (e) => {
    gamesState.search = e.target.value || "";
    gamesState.page = 1;
    renderGamesView();
  });
  $("#games-sort-select")?.addEventListener("change", (e) => {
    gamesState.sort = e.target.value || "recent";
    gamesState.page = 1;
    renderGamesView();
  });

  async function saveGamesGlobalSettings() {
    const cdn_source = $("#games-cdn-select")?.value || "local";
    const auto_save_interval = Number($("#games-autosave-select")?.value || 120);
    try {
      const res = await api("/api/games/meta", {
        method: "POST",
        body: JSON.stringify({ action: "settings", cdn_source, auto_save_interval }),
      });
      if (res.settings) gamesState.settings = res.settings;
      renderGamesView();
      toast("云游戏厅设置已保存");
    } catch (e) {
      toast("保存设置失败：" + e.message);
    }
  }
  $("#games-cdn-select")?.addEventListener("change", saveGamesGlobalSettings);
  $("#games-autosave-select")?.addEventListener("change", saveGamesGlobalSettings);
  $("#btn-games-clear-cache")?.addEventListener("click", async () => {
    if (!confirm("确定清空手机 NAS 上的 EmulatorJS 本地核心缓存吗？（下次游玩时会自动重新缓存）")) return;
    try {
      const res = await api("/api/games/ejs/clear", { method: "POST", body: "{}" });
      if (res.ejs_cache) gamesState.ejsCache = res.ejs_cache;
      renderGamesStatsAndSettings();
      toast("本地核心缓存已清空");
    } catch (e) {
      toast("清空缓存失败：" + e.message);
    }
  });

  // Drag & drop ROMs into Games hub
  const gamesDrop = $("#games-dropzone");
  if (gamesDrop) {
    gamesDrop.addEventListener("dragover", (e) => {
      e.preventDefault();
      gamesDrop.classList.add("drag-over");
    });
    gamesDrop.addEventListener("dragleave", (e) => {
      if (!gamesDrop.contains(e.relatedTarget)) gamesDrop.classList.remove("drag-over");
    });
    gamesDrop.addEventListener("drop", async (e) => {
      e.preventDefault();
      gamesDrop.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) {
        await uploadGameFiles(e.dataTransfer.files);
      }
    });
  }

  // ================= 2b. Kazumi-Powered Media & Anime Center =================
  const BGM_TAGS = ["全部", "奇幻", "科幻", "恋爱", "搞笑", "悬疑", "战斗", "日常", "治愈", "校园", "异世界", "剧场版"];
  const animeState = {
    loaded: false,
    tab: "trending", // trending | calendar | browse | latest | favorites | history | search
    sources: [],
    config: { dandan_appid: "", dandan_secret: "", danmaku_enabled: true },
    trendingItems: [],
    browseTag: "全部",
    browseSort: "rank",
    browsePage: 1,
    browsePageCount: 1,
    browseItems: [],
    latestSource: "modu",
    latestPage: 1,
    latestPageCount: 1,
    latestItems: [],
    searchItems: [],
    searchKw: "",
    calendarDays: [],
    calendarDayIdx: (new Date().getDay() + 6) % 7,
    userdata: { favorites: [], history: [] },
    curBgmSubject: null,
    curDetail: null,
    curLineIdx: 0,
    curEpIdx: 0,
    hls: null,
    progressTimer: null,
    // Danmaku engine state
    dmEnabled: true,
    dmOpacity: 0.85,
    dmComments: [],
    dmCursor: 0,
    dmLastTime: 0,
    dmTrackBusyUntil: new Array(10).fill(0),
    dmTopBusyUntil: new Array(4).fill(0),
    dmBotBusyUntil: new Array(4).fill(0),
  };

  function animeImgUrl(pic) {
    if (!pic) return "";
    return `/api/anime/img?url=${encodeURIComponent(pic)}`;
  }

  function clearDanmakuLayer() {
    const layer = $("#anime-dm-layer");
    if (layer) layer.innerHTML = "";
    animeState.dmTrackBusyUntil.fill(0);
    animeState.dmTopBusyUntil.fill(0);
    animeState.dmBotBusyUntil.fill(0);
  }

  function spawnDanmakuItem(dm) {
    const layer = $("#anime-dm-layer");
    if (!layer || !animeState.dmEnabled) return;
    const now = performance.now();
    const h = layer.clientHeight || 300;
    const rowH = window.innerWidth <= 768 ? 22 : 28;
    const maxScrollRows = Math.max(3, Math.min(10, Math.floor((h * 0.72) / rowH)));
    const el = document.createElement("span");
    el.className = "anime-dm-item";
    el.textContent = dm.s;
    el.style.color = dm.c || "#ffffff";
    el.style.opacity = String(animeState.dmOpacity);

    if (dm.m === 5 || dm.m === 4) {
      const arr = dm.m === 5 ? animeState.dmTopBusyUntil : animeState.dmBotBusyUntil;
      const track = arr.findIndex((t) => t <= now);
      if (track < 0) return;
      arr[track] = now + 3600;
      el.classList.add("dm-fixed");
      if (dm.m === 5) el.style.top = `${8 + track * rowH}px`;
      else el.style.bottom = `${10 + track * rowH}px`;
      layer.appendChild(el);
      setTimeout(() => el.remove(), 3800);
    } else {
      let track = -1;
      for (let i = 0; i < maxScrollRows; i++) {
        if (animeState.dmTrackBusyUntil[i] <= now) { track = i; break; }
      }
      if (track < 0) return;
      const dur = Math.max(6.2, Math.min(9.5, 7.6 - (dm.s.length * 0.04)));
      animeState.dmTrackBusyUntil[track] = now + Math.max(1200, dm.s.length * 140);
      el.classList.add("dm-scroll");
      el.style.top = `${8 + track * rowH}px`;
      el.style.animationDuration = `${dur}s`;
      el.addEventListener("animationend", () => el.remove());
      layer.appendChild(el);
    }
  }

  function syncDanmakuTick(curTime) {
    if (!animeState.dmEnabled || !animeState.dmComments.length) return;
    if (Math.abs(curTime - animeState.dmLastTime) > 1.8) {
      clearDanmakuLayer();
      // Binary-like jump to current playback time
      let idx = 0;
      while (idx < animeState.dmComments.length && animeState.dmComments[idx].t < curTime - 0.3) idx++;
      animeState.dmCursor = idx;
    }
    animeState.dmLastTime = curTime;
    let emitted = 0;
    while (animeState.dmCursor < animeState.dmComments.length) {
      const dm = animeState.dmComments[animeState.dmCursor];
      if (dm.t > curTime + 0.15) break;
      animeState.dmCursor++;
      if (curTime - dm.t <= 1.2 && emitted < 6) {
        spawnDanmakuItem(dm);
        emitted++;
      }
    }
  }

  async function loadDanmakuForEpisode(title, epNum) {
    animeState.dmComments = [];
    animeState.dmCursor = 0;
    clearDanmakuLayer();
    const st = $("#ap-dm-status");
    if (st) st.textContent = "💬 匹配弹幕中...";
    try {
      const res = await api(`/api/anime/danmaku?title=${encodeURIComponent(title)}&ep=${encodeURIComponent(epNum)}`);
      animeState.dmComments = res.comments || [];
      animeState.dmCursor = 0;
      animeState.dmLastTime = -99;
      if (st) {
        st.textContent = animeState.dmComments.length
          ? `💬 ${res.source || "弹幕"} (${animeState.dmComments.length} 条)`
          : "💬 暂无匹配弹幕（可点🔍换词）";
      }
    } catch {
      if (st) st.textContent = "💬 弹幕加载失败";
    }
  }

  function stopAnimePlayer() {
    clearInterval(animeState.progressTimer);
    animeState.progressTimer = null;
    clearDanmakuLayer();
    if (animeState.hls) {
      try { animeState.hls.destroy(); } catch {}
      animeState.hls = null;
    }
    const v = $("#anime-video");
    if (v) {
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
    }
    const ifr = $("#anime-iframe");
    if (ifr) {
      ifr.src = "about:blank";
      ifr.classList.add("hidden");
    }
    v?.classList.remove("hidden");
  }

  function renderAnimeSourcesUI() {
    const sel = $("#anime-source-select");
    if (sel) {
      const prev = sel.value || "all";
      sel.innerHTML = `<option value="all">🌐 全网多源聚合</option>` + animeState.sources
        .map((s) => `<option value="${escapeHtml(s.key)}">${escapeHtml(s.name)}</option>`)
        .join("");
      sel.value = Array.from(sel.options).some((o) => o.value === prev) ? prev : "all";
    }
    const list = $("#anime-sources-list");
    if (list) {
      list.innerHTML = animeState.sources.map((s) => `
        <span class="anime-src-chip" title="${escapeHtml(s.api || s.kind || "")}">
          <span>${s.kind === "kazumi" ? "🧩 " : ""}${escapeHtml(s.name)}</span>
          <button type="button" class="anime-src-del" data-del-src="${escapeHtml(s.key)}" title="删除源">✕</button>
        </span>
      `).join("");
      list.querySelectorAll(".anime-src-del").forEach((b) => {
        b.addEventListener("click", async () => {
          if (!confirm("确定删除该播放源吗？")) return;
          try {
            const res = await api("/api/anime/sources", {
              method: "POST",
              body: JSON.stringify({ action: "delete", key: b.dataset.delSrc }),
            });
            animeState.sources = res.sources || [];
            renderAnimeSourcesUI();
            toast("已删除播放源");
          } catch (e) { toast("删除失败：" + e.message); }
        });
      });
    }
    if ($("#anime-dd-appid")) $("#anime-dd-appid").value = animeState.config?.dandan_appid || "";
  }

  async function loadKazumiShop(force = false) {
    const box = $("#kazumi-shop-list");
    if (!box) return;
    box.innerHTML = `<span class="muted-text" style="font-size:12px;">正在从 GitHub Predidit/KazumiRules 同步规则...</span>`;
    try {
      const res = await api(`/api/anime/shop?refresh=${force ? "1" : "0"}`);
      const rules = res.rules || [];
      if (!rules.length) {
        box.innerHTML = `<span class="muted-text" style="font-size:12px;">规则仓库为空</span>`;
        return;
      }
      box.innerHTML = "";
      for (const r of rules) {
        const card = document.createElement("div");
        card.className = "kz-rule-card";
        card.innerHTML = `
          <div style="min-width:0;">
            <div class="kz-rule-name">${escapeHtml(r.name)} <span class="kz-rule-ver">v${escapeHtml(r.version)}</span></div>
            <div class="kz-rule-ver" style="color:${r.tier === "recommended" ? "#86efac" : (r.tier === "iframe" ? "#ebd4a8" : "rgba(246,243,236,0.48)")};">${escapeHtml(r.badge || "")}</div>
          </div>
          <button type="button" class="btn btn-xs ${r.installed ? "btn-soft" : "btn-primary"} kz-inst-btn">${r.installed ? "已安装" : "＋ 安装"}</button>
        `;
        card.querySelector(".kz-inst-btn")?.addEventListener("click", async (ev) => {
          const btn = ev.currentTarget;
          btn.disabled = true;
          btn.textContent = "安装中...";
          try {
            const ir = await api("/api/anime/shop/install", {
              method: "POST",
              body: JSON.stringify({ name: r.name }),
            });
            animeState.sources = ir.sources || [];
            renderAnimeSourcesUI();
            btn.className = "btn btn-xs btn-soft kz-inst-btn";
            btn.textContent = "已安装";
            toast(`已安装 Kazumi 规则：${r.name}`);
          } catch (err) {
            btn.textContent = "＋ 安装";
            toast("安装失败：" + err.message);
          } finally {
            btn.disabled = false;
          }
        });
        box.appendChild(card);
      }
    } catch (e) {
      box.innerHTML = `<span class="muted-text" style="font-size:12px;">同步失败：${escapeHtml(e.message)}</span>`;
    }
  }

  async function openBgmSubjectView(bgmItem) {
    animeState.curBgmSubject = bgmItem;
    $("#anime-lobby-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.add("hidden");
    $("#anime-bgm-view")?.classList.remove("hidden");
    stopAnimePlayer();

    $("#bgm-det-poster").src = bgmItem.pic ? animeImgUrl(bgmItem.pic) : "";
    $("#bgm-det-title").textContent = bgmItem.name || "加载中...";
    $("#bgm-det-sub").textContent = [bgmItem.name_jp, bgmItem.date || bgmItem.air_date || bgmItem.info].filter(Boolean).join(" · ");
    $("#bgm-rank-pill").textContent = bgmItem.score ? `★ ${Number(bgmItem.score).toFixed(1)}${bgmItem.rank ? " · #" + bgmItem.rank : ""}` : "Bangumi";
    $("#bgm-det-tags").innerHTML = "";
    $("#bgm-det-summary").textContent = "正在加载 Bangumi 详细简介...";
    const matchBox = $("#bgm-matched-sources");
    matchBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在并发搜索全网播放源（GiriGiri爱 / 魔都 / 暴风 / 量子 / 极速）...</div>`;

    // 1. Parallel fetch Bangumi subject details + multi-source playable matches
    if (bgmItem.bgm_id) {
      api(`/api/anime/subject?id=${encodeURIComponent(bgmItem.bgm_id)}`).then((sub) => {
        if (animeState.curBgmSubject?.bgm_id !== bgmItem.bgm_id) return;
        if (sub.pic) $("#bgm-det-poster").src = animeImgUrl(sub.pic);
        $("#bgm-det-title").textContent = sub.name || bgmItem.name;
        $("#bgm-det-sub").textContent = [sub.name_jp, sub.date, sub.eps ? `共 ${sub.eps} 话` : ""].filter(Boolean).join(" · ");
        $("#bgm-rank-pill").textContent = sub.score
          ? `★ ${Number(sub.score).toFixed(1)}${sub.rank ? " · Bangumi #" + sub.rank : ""}`
          : "Bangumi";
        $("#bgm-det-tags").innerHTML = (sub.tags || []).map((t) => `<span class="anime-src-chip">${escapeHtml(t)}</span>`).join("");
        $("#bgm-det-summary").textContent = sub.summary || "暂无简介";
      }).catch(() => {
        $("#bgm-det-summary").textContent = "暂无简介";
      });
    } else {
      $("#bgm-det-summary").textContent = "";
    }

    try {
      const sr = await api(`/api/anime/search?q=${encodeURIComponent(bgmItem.name)}&source=all`);
      const hits = sr.items || [];
      if (!hits.length) {
        matchBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂未自动匹配到片源，可点右上角「自定义关键词搜源」尝试简短番名</div>`;
        return;
      }
      matchBox.innerHTML = "";
      for (const it of hits.slice(0, 18)) {
        const card = document.createElement("div");
        card.className = "anime-card";
        card.innerHTML = `
          <div class="anime-poster">
            ${it.pic ? `<img src="${animeImgUrl(it.pic)}" alt="" loading="lazy" />` : (bgmItem.pic ? `<img src="${animeImgUrl(bgmItem.pic)}" alt="" loading="lazy" />` : "🎬")}
            <span class="anime-badge-tl">${escapeHtml(it.source_name || it.source_key)}</span>
            ${it.remarks ? `<span class="anime-badge-br">${escapeHtml(it.remarks)}</span>` : ""}
          </div>
          <div class="anime-card-body">
            <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="anime-card-meta">${escapeHtml([it.year, it.type_name, it.ep_count ? it.ep_count + "集" : ""].filter(Boolean).join(" · "))}</div>
          </div>
        `;
        card.addEventListener("click", () => openAnimeDetail(it.source_key, it.vod_id, it));
        matchBox.appendChild(card);
      }
    } catch (e) {
      matchBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">搜源失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderAnimeGrid() {
    const grid = $("#anime-grid");
    const wdBar = $("#anime-weekday-bar");
    const tagBar = $("#anime-tag-bar");
    const pager = $("#anime-pager");
    if (!grid) return;

    $$("#anime-tabs .game-pill").forEach((b) => b.classList.toggle("active", b.dataset.atab === animeState.tab));
    wdBar?.classList.toggle("hidden", animeState.tab !== "calendar");
    tagBar?.classList.toggle("hidden", animeState.tab !== "browse");
    pager?.classList.toggle("hidden", !["latest", "browse"].includes(animeState.tab));

    // 1. Trending (Bangumi)
    if (animeState.tab === "trending") {
      if (!animeState.trendingItems.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载 Bangumi 热门趋势榜...</div>`;
        return;
      }
      grid.innerHTML = "";
      for (const it of animeState.trendingItems) {
        const card = document.createElement("div");
        card.className = "anime-card";
        card.innerHTML = `
          <div class="anime-poster">
            ${it.pic ? `<img src="${animeImgUrl(it.pic)}" alt="" loading="lazy" />` : "🔥"}
            ${it.score ? `<span class="anime-badge-tl">★ ${Number(it.score).toFixed(1)}</span>` : ""}
            ${it.rank ? `<span class="anime-badge-br">Rank #${it.rank}</span>` : `<span class="anime-badge-br">热播</span>`}
          </div>
          <div class="anime-card-body">
            <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="anime-card-meta">${escapeHtml(it.info || it.name_jp || "")}</div>
          </div>
        `;
        card.addEventListener("click", () => openBgmSubjectView(it));
        grid.appendChild(card);
      }
      return;
    }

    // 2. Daily Calendar (Bangumi)
    if (animeState.tab === "calendar") {
      if (!animeState.calendarDays.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载 Bangumi 每日新番表...</div>`;
        return;
      }
      if (wdBar) {
        wdBar.innerHTML = "";
        animeState.calendarDays.forEach((d, idx) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `game-pill${animeState.calendarDayIdx === idx ? " active" : ""}`;
          b.textContent = `${d.weekday} (${(d.items || []).length})`;
          b.addEventListener("click", () => { animeState.calendarDayIdx = idx; renderAnimeGrid(); });
          wdBar.appendChild(b);
        });
      }
      const dayItems = animeState.calendarDays[animeState.calendarDayIdx]?.items || [];
      grid.innerHTML = "";
      for (const it of dayItems) {
        const card = document.createElement("div");
        card.className = "anime-card";
        card.innerHTML = `
          <div class="anime-poster">
            ${it.pic ? `<img src="${animeImgUrl(it.pic)}" alt="" loading="lazy" />` : "🌸"}
            ${it.score ? `<span class="anime-badge-tl">★ ${Number(it.score).toFixed(1)}</span>` : ""}
            <span class="anime-badge-br">查看与选源</span>
          </div>
          <div class="anime-card-body">
            <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="anime-card-meta">${escapeHtml(it.air_date || it.name_jp || "")}</div>
          </div>
        `;
        card.addEventListener("click", () => openBgmSubjectView(it));
        grid.appendChild(card);
      }
      return;
    }

    // 3. Browse / High-score Hall of Fame (Bangumi)
    if (animeState.tab === "browse") {
      if (tagBar) {
        tagBar.innerHTML = "";
        for (const t of BGM_TAGS) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `game-pill${animeState.browseTag === t ? " active" : ""}`;
          b.textContent = t;
          b.addEventListener("click", () => {
            animeState.browseTag = t;
            loadAnimeBrowse(1);
          });
          tagBar.appendChild(b);
        }
      }
      if (!animeState.browseItems.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载 Bangumi 高分殿堂...</div>`;
        return;
      }
      grid.innerHTML = "";
      for (const it of animeState.browseItems) {
        const card = document.createElement("div");
        card.className = "anime-card";
        card.innerHTML = `
          <div class="anime-poster">
            ${it.pic ? `<img src="${animeImgUrl(it.pic)}" alt="" loading="lazy" />` : "🏆"}
            ${it.score ? `<span class="anime-badge-tl">★ ${Number(it.score).toFixed(1)}</span>` : ""}
            ${it.rank ? `<span class="anime-badge-br">#${it.rank}</span>` : ""}
          </div>
          <div class="anime-card-body">
            <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="anime-card-meta">${escapeHtml([it.date, ...(it.tags || []).slice(0, 2)].filter(Boolean).join(" · "))}</div>
          </div>
        `;
        card.addEventListener("click", () => openBgmSubjectView(it));
        grid.appendChild(card);
      }
      if (pager) {
        pager.innerHTML = `
          <button type="button" class="btn btn-xs btn-soft" id="an-pg-prev" ${animeState.browsePage <= 1 ? "disabled" : ""}>‹ 上一页</button>
          <span class="games-page-info">第 <strong>${animeState.browsePage}</strong> / ${animeState.browsePageCount} 页</span>
          <button type="button" class="btn btn-xs btn-soft" id="an-pg-next" ${animeState.browsePage >= animeState.browsePageCount ? "disabled" : ""}>下一页 ›</button>
        `;
        $("#an-pg-prev")?.addEventListener("click", () => loadAnimeBrowse(animeState.browsePage - 1));
        $("#an-pg-next")?.addEventListener("click", () => loadAnimeBrowse(animeState.browsePage + 1));
      }
      return;
    }

    // 4. Latest / Search / Favorites / History (Playable VOD items)
    let items = [];
    if (animeState.tab === "latest") items = animeState.latestItems;
    else if (animeState.tab === "search") items = animeState.searchItems;
    else if (animeState.tab === "favorites") items = animeState.userdata.favorites || [];
    else if (animeState.tab === "history") items = animeState.userdata.history || [];

    if (!items.length) {
      const msg = animeState.tab === "favorites"
        ? "暂无追番收藏，打开任意番剧点击「☆ 追番」即可加入"
        : animeState.tab === "history"
          ? "暂无观看记录"
          : animeState.tab === "search"
            ? `未搜索到「${escapeHtml(animeState.searchKw)}」相关影视/动漫`
            : "暂无片源数据，请点击「刷新」重试";
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${msg}</div>`;
      return;
    }

    grid.innerHTML = "";
    for (const it of items) {
      const card = document.createElement("div");
      card.className = "anime-card";
      const sub = animeState.tab === "history"
        ? `看到 ${it.ep_title || "第" + (Number(it.ep_index || 0) + 1) + "集"}`
        : [it.type_name, it.year, it.area].filter(Boolean).join(" · ") || it.source_name || "";
      card.innerHTML = `
        <div class="anime-poster">
          ${it.pic ? `<img src="${animeImgUrl(it.pic)}" alt="" loading="lazy" />` : "🎬"}
          <span class="anime-badge-tl">${escapeHtml(it.source_name || it.source_key || "影视")}</span>
          ${it.remarks ? `<span class="anime-badge-br">${escapeHtml(it.remarks)}</span>` : ""}
        </div>
        <div class="anime-card-body">
          <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
          <div class="anime-card-meta">${escapeHtml(sub)}</div>
        </div>
      `;
      card.addEventListener("click", () => openAnimeDetail(it.source_key, it.vod_id, it));
      grid.appendChild(card);
    }

    if (animeState.tab === "latest" && pager) {
      pager.innerHTML = `
        <button type="button" class="btn btn-xs btn-soft" id="an-pg-prev" ${animeState.latestPage <= 1 ? "disabled" : ""}>‹ 上一页</button>
        <span class="games-page-info">第 <strong>${animeState.latestPage}</strong> / ${animeState.latestPageCount} 页</span>
        <button type="button" class="btn btn-xs btn-soft" id="an-pg-next" ${animeState.latestPage >= animeState.latestPageCount ? "disabled" : ""}>下一页 ›</button>
      `;
      $("#an-pg-prev")?.addEventListener("click", () => loadAnimeLatest(animeState.latestPage - 1));
      $("#an-pg-next")?.addEventListener("click", () => loadAnimeLatest(animeState.latestPage + 1));
    }
  }

  async function loadAnimeTrending(force = false) {
    if (animeState.trendingItems.length && !force) { renderAnimeGrid(); return; }
    const grid = $("#anime-grid");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在获取 Bangumi 实时热门番剧...</div>`;
    try {
      const data = await api("/api/anime/trending");
      animeState.trendingItems = data.items || [];
      renderAnimeGrid();
    } catch (e) {
      // Fallback to latest playable sources if Bangumi trending fails
      animeState.tab = "latest";
      loadAnimeHome(true);
    }
  }

  async function loadAnimeBrowse(page = 1) {
    animeState.browsePage = Math.max(1, page);
    const grid = $("#anime-grid");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载高分殿堂 (${escapeHtml(animeState.browseTag)})...</div>`;
    try {
      const data = await api(`/api/anime/browse?tag=${encodeURIComponent(animeState.browseTag)}&sort=${encodeURIComponent(animeState.browseSort)}&page=${animeState.browsePage}`);
      animeState.browseItems = data.items || [];
      animeState.browsePage = data.page || animeState.browsePage;
      animeState.browsePageCount = data.pagecount || 1;
      renderAnimeGrid();
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function loadAnimeHome(force = false) {
    if (animeState.loaded && !force) {
      if (animeState.tab === "trending" && !animeState.trendingItems.length) loadAnimeTrending(false);
      else renderAnimeGrid();
      return;
    }
    try {
      const data = await api(`/api/anime/home?source=${encodeURIComponent(animeState.latestSource)}&page=${animeState.latestPage}`);
      animeState.sources = data.sources || [];
      animeState.userdata = data.userdata || { favorites: [], history: [] };
      if (data.config) {
        animeState.config = data.config;
        animeState.dmEnabled = data.config.danmaku_enabled !== false;
        syncDanmakuToggleBtn();
      }
      const lt = data.latest || {};
      animeState.latestItems = lt.items || [];
      animeState.latestPage = lt.page || 1;
      animeState.latestPageCount = lt.pagecount || 1;
      animeState.loaded = true;
      renderAnimeSourcesUI();
      if (animeState.tab === "trending") await loadAnimeTrending(force);
      else renderAnimeGrid();
    } catch (e) {
      const grid = $("#anime-grid");
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function loadAnimeLatest(page = 1) {
    animeState.latestPage = Math.max(1, page);
    const grid = $("#anime-grid");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载第 ${animeState.latestPage} 页...</div>`;
    try {
      const lt = await api(`/api/anime/latest?source=${encodeURIComponent(animeState.latestSource)}&page=${animeState.latestPage}`);
      animeState.latestItems = lt.items || [];
      animeState.latestPage = lt.page || animeState.latestPage;
      animeState.latestPageCount = lt.pagecount || 1;
      renderAnimeGrid();
      $("#page-anime")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { toast("加载失败：" + e.message); }
  }

  async function loadAnimeCalendar() {
    if (animeState.calendarDays.length) { renderAnimeGrid(); return; }
    const grid = $("#anime-grid");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在获取 Bangumi 每日新番表...</div>`;
    try {
      const data = await api("/api/anime/calendar");
      animeState.calendarDays = data.days || [];
      renderAnimeGrid();
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">获取新番表失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function runAnimeSearch(kw, srcKey = "all") {
    const q = (kw || "").trim();
    if (!q) return;
    animeState.tab = "search";
    animeState.searchKw = q;
    $("#anime-bgm-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.add("hidden");
    $("#anime-lobby-view")?.classList.remove("hidden");
    stopAnimePlayer();
    const grid = $("#anime-grid");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在全网多源并发搜索「${escapeHtml(q)}」...</div>`;
    try {
      const data = await api(`/api/anime/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(srcKey)}`);
      animeState.searchItems = data.items || [];
      renderAnimeGrid();
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">搜索失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function syncAnimeFavBtn() {
    const btn = $("#btn-ap-fav");
    const d = animeState.curDetail;
    if (!btn || !d) return;
    const uid = `${d.source_key}:${d.vod_id}`;
    const isFav = (animeState.userdata.favorites || []).some((x) => `${x.source_key}:${x.vod_id}` === uid);
    btn.textContent = isFav ? "★ 已追番" : "☆ 追番";
    btn.classList.toggle("btn-primary", isFav);
  }

  function syncDanmakuToggleBtn() {
    const btn = $("#btn-ap-dm-toggle");
    if (!btn) return;
    btn.textContent = animeState.dmEnabled ? "💬 弹幕开" : "💬 弹幕关";
    btn.classList.toggle("btn-primary", animeState.dmEnabled);
    btn.classList.toggle("btn-soft", !animeState.dmEnabled);
    if (!animeState.dmEnabled) clearDanmakuLayer();
  }

  async function playAnimeEpisode(lineIdx, epIdx, resumeSec = 0) {
    const d = animeState.curDetail;
    if (!d || !d.lines || !d.lines.length) {
      toast("该番剧暂无可用播放线路");
      return;
    }
    const li = Math.max(0, Math.min(lineIdx, d.lines.length - 1));
    const line = d.lines[li];
    const eps = line.episodes || [];
    if (!eps.length) return;
    const ei = Math.max(0, Math.min(epIdx, eps.length - 1));
    animeState.curLineIdx = li;
    animeState.curEpIdx = ei;
    const ep = eps[ei];

    $("#ap-now-ep").textContent = `正在播放：${ep.title} (${line.name})`;
    $$("#ap-lines .game-pill").forEach((b, i) => b.classList.toggle("active", i === li));
    $$("#ap-episodes .anime-ep-btn").forEach((b, i) => b.classList.toggle("active", i === ei));
    if ($("#btn-ap-prev")) $("#btn-ap-prev").disabled = ei <= 0;
    if ($("#btn-ap-next")) $("#btn-ap-next").disabled = ei >= eps.length - 1;

    stopAnimePlayer();
    let mediaUrl = ep.url;
    let playMode = "direct";
    if (ep.need_resolve || (!mediaUrl.toLowerCase().includes(".m3u8") && !mediaUrl.toLowerCase().includes(".mp4"))) {
      $("#ap-now-ep").textContent = `正在解析视频地址：${ep.title}...`;
      try {
        const rr = await api(`/api/anime/resolve?url=${encodeURIComponent(ep.url)}`);
        mediaUrl = rr.url;
        playMode = rr.mode || "direct";
        $("#ap-now-ep").textContent = `正在播放：${ep.title} (${line.name}${playMode === "iframe" ? " · 网页播放器" : ""})`;
      } catch (err) {
        $("#ap-now-ep").textContent = `解析失败，请点击右上角「⇄ 换源搜索」`;
        toast(err.message || "解析失败");
        return;
      }
    }

    const epNumMatch = String(ep.title || "").match(/(\d+)/);
    const epNum = epNumMatch ? parseInt(epNumMatch[1], 10) : (ei + 1);
    const video = $("#anime-video");
    const ifr = $("#anime-iframe");
    if (playMode === "iframe" && ifr) {
      video?.classList.add("hidden");
      ifr.classList.remove("hidden");
      ifr.src = mediaUrl;
      if ($("#ap-dm-status")) $("#ap-dm-status").textContent = "💬 网页内嵌播放模式（切直链源可开实时弹幕）";
      return;
    }
    loadDanmakuForEpisode(d.name, epNum);
    if (!video) return;
    const streamUrl = `/api/anime/stream?url=${encodeURIComponent(mediaUrl)}`;
    const speed = Number($("#ap-speed")?.value || 1);

    const onReady = () => {
      video.playbackRate = speed;
      if (resumeSec > 5 && (!video.duration || resumeSec < video.duration - 10)) {
        try { video.currentTime = resumeSec; } catch {}
      }
      video.play().catch(() => {});
    };

    if (mediaUrl.toLowerCase().includes(".m3u8") && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
      animeState.hls = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(window.Hls.Events.ERROR, (_, errData) => {
        if (errData?.fatal) toast("当前线路加载异常，可切换其他线路或点「⇄ 换源搜索」");
      });
    } else {
      video.src = streamUrl;
      video.onloadedmetadata = onReady;
    }

    const dmLayer = $("#anime-dm-layer");
    video.onpause = () => dmLayer?.classList.add("paused");
    video.onplay = () => dmLayer?.classList.remove("paused");
    video.ontimeupdate = () => syncDanmakuTick(video.currentTime || 0);
    video.onended = () => {
      if (animeState.curEpIdx + 1 < eps.length) {
        toast("自动播放下一集...");
        playAnimeEpisode(li, ei + 1, 0);
      }
    };

    const saveProg = () => {
      if (!animeState.curDetail) return;
      api("/api/anime/progress", {
        method: "POST",
        body: JSON.stringify({
          source_key: d.source_key,
          source_name: d.source_name,
          vod_id: d.vod_id,
          name: d.name,
          pic: d.pic,
          ep_index: ei,
          ep_title: ep.title,
          line_index: li,
          position: video.currentTime || 0,
          duration: video.duration || 0,
        }),
      }).then((res) => {
        if (res.history) animeState.userdata.history = res.history;
      }).catch(() => {});
    };
    saveProg();
    animeState.progressTimer = setInterval(() => {
      if (!video.paused && video.currentTime > 3) saveProg();
    }, 10000);
  }

  function renderAnimeLinesAndEpisodes() {
    const d = animeState.curDetail;
    const linesBox = $("#ap-lines");
    const epsBox = $("#ap-episodes");
    if (!d || !linesBox || !epsBox) return;
    linesBox.innerHTML = "";
    (d.lines || []).forEach((ln, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `game-pill${idx === animeState.curLineIdx ? " active" : ""}`;
      b.textContent = `${ln.is_m3u8 ? "⚡ " : ""}${ln.name} (${ln.episodes.length}集)`;
      b.addEventListener("click", () => {
        animeState.curLineIdx = idx;
        renderAnimeLinesAndEpisodes();
        playAnimeEpisode(idx, Math.min(animeState.curEpIdx, ln.episodes.length - 1), 0);
      });
      linesBox.appendChild(b);
    });
    const curLine = (d.lines || [])[animeState.curLineIdx];
    epsBox.innerHTML = "";
    if (curLine) {
      curLine.episodes.forEach((ep, idx) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `anime-ep-btn${idx === animeState.curEpIdx ? " active" : ""}`;
        b.textContent = ep.title;
        b.title = ep.title;
        b.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, idx, 0));
        epsBox.appendChild(b);
      });
    }
  }

  async function openAnimeDetail(sourceKey, vodId, hintItem = null) {
    $("#anime-lobby-view")?.classList.add("hidden");
    $("#anime-bgm-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.remove("hidden");
    $("#ap-title").textContent = hintItem?.name || "正在加载详情...";
    $("#ap-source-badge").textContent = hintItem?.source_name || sourceKey;
    $("#ap-now-ep").textContent = "正在解析播放线路...";
    $("#ap-lines").innerHTML = "";
    $("#ap-episodes").innerHTML = "";
    $("#ap-desc").textContent = "";
    try {
      const detail = await api(`/api/anime/detail?source=${encodeURIComponent(sourceKey)}&id=${encodeURIComponent(vodId)}`);
      animeState.curDetail = detail;
      $("#ap-title").textContent = detail.name;
      $("#ap-source-badge").textContent = detail.source_name || sourceKey;
      $("#ap-desc").textContent = [detail.year, detail.area, detail.type_name, detail.content].filter(Boolean).join(" · ");
      syncAnimeFavBtn();
      syncDanmakuToggleBtn();

      const uid = `${detail.source_key}:${detail.vod_id}`;
      const hist = (animeState.userdata.history || []).find((x) => `${x.source_key}:${x.vod_id}` === uid);
      animeState.curLineIdx = hist ? Math.min(hist.line_index || 0, Math.max(0, (detail.lines || []).length - 1)) : 0;
      animeState.curEpIdx = hist ? (hist.ep_index || 0) : 0;
      const resumeSec = hist ? Number(hist.position || 0) : 0;

      renderAnimeLinesAndEpisodes();
      if ((detail.lines || []).length) {
        playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx, resumeSec);
      } else {
        $("#ap-now-ep").textContent = "该源暂未解析到可播线路，请点击右上角「⇄ 换源搜索」";
      }
    } catch (e) {
      toast("加载详情失败：" + e.message);
      $("#ap-now-ep").textContent = "加载失败：" + e.message;
    }
  }

  $$("#page-anime .drama-chip-row").forEach((row) => {
    let dragged = false;
    row.addEventListener("pointerdown", (down) => {
      dragged = false;
      if (down.pointerType !== "mouse" || down.button !== 0 || row.scrollWidth <= row.clientWidth) return;
      if (down.clientY >= row.getBoundingClientRect().top + row.clientHeight) return;

      const startScroll = row.scrollLeft;
      const tracking = new AbortController();
      const options = { signal: tracking.signal };
      const finish = () => {
        row.classList.remove("is-dragging");
        tracking.abort();
      };
      window.addEventListener("pointermove", (move) => {
        if (move.pointerId !== down.pointerId) return;
        if (!(move.buttons & 1)) return finish();
        const distance = move.clientX - down.clientX;
        if (!dragged) {
          if (Math.abs(distance) < 5) return;
          dragged = true;
          row.setPointerCapture(down.pointerId);
          row.classList.add("is-dragging");
        }
        row.scrollLeft = startScroll - distance;
      }, options);
      const endPointer = (event) => {
        if (event.pointerId === down.pointerId) finish();
      };
      window.addEventListener("pointerup", endPointer, options);
      window.addEventListener("pointercancel", endPointer, options);
      window.addEventListener("blur", finish, options);
    });
    row.addEventListener("click", (event) => {
      if (dragged && event.detail > 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  });

  function bindVideoTouchGestures(video) {
    const hint = document.createElement("span");
    hint.className = "video-gesture-hint";
    video.after(hint);
    let touch = null;
    let holdTimer;

    function reset() {
      clearTimeout(holdTimer);
      if (touch?.mode === "hold") video.playbackRate = touch.previousRate;
      touch = null;
      hint.textContent = "";
    }

    video.addEventListener("touchstart", (event) => {
      reset();
      if (event.touches.length !== 1 || !video.readyState) return;
      const finger = event.touches[0];
      const rect = video.getBoundingClientRect();
      // Leave the native seek bar, volume and fullscreen controls to the browser.
      if (finger.clientY >= rect.bottom - 48) return;
      touch = { x: finger.clientX, y: finger.clientY, width: rect.width,
        startTime: video.currentTime, mode: "pending" };
      if (!video.paused && !video.ended) {
        holdTimer = setTimeout(() => {
          if (video.paused || video.ended) return;
          touch.previousRate = video.playbackRate;
          touch.mode = "hold";
          video.playbackRate = 2;
          hint.textContent = "2× 播放中";
        }, 450);
      }
    }, { passive: true });

    video.addEventListener("touchmove", (event) => {
      if (!touch) return;
      if (event.touches.length !== 1) { reset(); return; }
      const dx = event.touches[0].clientX - touch.x;
      const dy = event.touches[0].clientY - touch.y;
      if (touch.mode === "pending") {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        clearTimeout(holdTimer);
        if (Math.abs(dx) <= Math.abs(dy)) { reset(); return; }
        touch.mode = "seek";
      }
      if (touch.mode === "seek") {
        let start = 0, end = video.duration;
        if (video.id === "iptv-video" || !Number.isFinite(end)) {
          const ranges = video.seekable;
          if (!ranges.length) { reset(); return; }
          start = ranges.start(ranges.length - 1);
          end = ranges.end(ranges.length - 1);
        }
        const delta = dx / touch.width * Math.min(120, end - start);
        touch.target = Math.min(end, Math.max(start, touch.startTime + delta));
        hint.textContent = `${dx >= 0 ? "快进" : "快退"} ${fmtAudioTime(touch.target)}`;
      }
      if (event.cancelable) event.preventDefault();
    }, { passive: false });

    video.addEventListener("touchend", (event) => {
      if (!touch) return;
      if (touch.mode !== "pending" && event.cancelable) event.preventDefault();
      if (touch.mode === "seek" && Number.isFinite(touch.target)) video.currentTime = touch.target;
      reset();
    }, { passive: false });
    video.addEventListener("contextmenu", (event) => { if (touch) event.preventDefault(); });
    for (const name of ["touchcancel", "loadstart", "emptied", "ended", "error"]) video.addEventListener(name, reset);
    video.addEventListener("pause", () => { if (touch?.mode === "hold") reset(); });
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });
  }

  $$("#anime-video, #src-video, #drama-video, #iptv-video").forEach(bindVideoTouchGestures);

  let mediaHubMode = "vod";
  let favoriteViewSeq = 0;
  function setMediaHubMode(mode, liveFavorite = null) {
    mediaHubMode = mode;
    ++favoriteViewSeq;
    $$(".media-hub-tab").forEach((b) => b.classList.toggle("active", b.dataset.hubMode === mode));
    $("#anime-vod-slot").classList.toggle("hidden", mode !== "vod");
    $("#anime-sources-slot").classList.toggle("hidden", mode !== "sources");
    $("#anime-drama-slot").classList.toggle("hidden", mode !== "drama");
    $("#media-favorites-slot").classList.toggle("hidden", mode !== "favorites");
    const liveSlot = $("#anime-iptv-slot");
    liveSlot.classList.toggle("hidden", mode !== "live");

    if (mode !== "live") stopIptvPlayer();
    if (mode !== "vod") stopAnimePlayer();
    if (mode !== "drama") stopDramaPlayer();
    if (mode !== "sources") stopSourcesPlayer();
    if (mode === "live") {
      const card = $("#page-iptv > .surface-card");
      if (card) liveSlot.appendChild(card);
      loadIptv(false, liveFavorite?.source || "", liveFavorite?.id);
    } else if (mode === "favorites") {
      loadMediaFavorites();
    } else if (mode === "sources") {
      initSourcesHub();
    } else if (mode === "drama") {
      initDramaPage();
    } else {
      $("#anime-player-view")?.classList.add("hidden");
      $("#anime-bgm-view")?.classList.add("hidden");
      $("#anime-lobby-view")?.classList.remove("hidden");
      loadAnimeHome();
    }
  }
  $$(".media-hub-tab").forEach((b) => b.addEventListener("click", () => setMediaHubMode(b.dataset.hubMode)));

  const favoriteGroups = {
    sources: ["多源影视库", "/api/sources/favorites"],
    vod: ["动漫与影视", "/api/anime/favorite"],
    drama: ["短剧剧场", "/api/drama/favorite"],
    live: ["电视直播", "/api/iptv/favorites"],
  };

  async function loadMediaFavorites() {
    const seq = ++favoriteViewSeq;
    const box = $("#media-favorites-list");
    box.textContent = "正在读取收藏…";
    try {
      const data = await api("/api/media/favorites");
      if (seq !== favoriteViewSeq) return;
      box.replaceChildren();
      animeState.userdata.favorites = data.vod;
      dramaState.favorites = data.drama;
      for (const [mode, [label, endpoint]] of Object.entries(favoriteGroups)) {
        const items = data[mode];
        if (!items.length) continue;
        const section = document.createElement("section");
        section.className = "favorite-section";
        section.innerHTML = `<h3>${label} · ${items.length}</h3><div class="favorite-grid"></div>`;
        const grid = section.lastElementChild;
        for (const item of items) {
          const title = item.title || item.name;
          const sub = item.source_name || item.source_label || "";
          const cover = mode === "sources" ? srcCoverUrl(item.cover, item.source)
            : mode === "vod" ? animeImgUrl(item.pic) : item.cover || item.logo;
          const row = document.createElement("div");
          row.className = "favorite-row";
          row.innerHTML = `<button type="button" class="favorite-open">
            <span class="favorite-cover" aria-hidden="true">${cover ? `<img loading="lazy" referrerpolicy="no-referrer" alt="" src="${escapeHtml(cover)}">` : "🎬"}</span>
            <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(sub)}</small></span></button>
            <button type="button" class="btn ghost sm" aria-label="移出收藏：${escapeHtml(title)}">移出</button>`;
          const img = row.querySelector("img");
          if (img) img.onerror = () => { img.parentElement.textContent = "🎬"; };
          row.firstElementChild.onclick = () => {
            setMediaHubMode(mode, mode === "live" ? item : null);
            if (mode === "sources") openSourceDetail(item.source, item.sourceId, item);
            if (mode === "vod") openAnimeDetail(item.source_key, item.vod_id, item);
            if (mode === "drama") openDramaSeries(item.id, { fallbackCard: item });
          };
          const remove = row.lastElementChild;
          remove.onclick = async () => {
            remove.disabled = true;
            try {
              await api(endpoint, { method: "POST", body: JSON.stringify({ ...item, favorite: false }) });
              if (mediaHubMode === "favorites") await loadMediaFavorites();
            } catch (err) { toast(err.message); remove.disabled = false; }
          };
          grid.appendChild(row);
        }
        box.appendChild(section);
      }
      if (!box.childElementCount) box.textContent = "还没有收藏。在影片上点「☆ 收藏」，或在播放页追番、追剧、收藏频道。";
    } catch (err) {
      if (seq === favoriteViewSeq) box.textContent = `读取收藏失败：${err.message}。点击「收藏夹」重试。`;
    }
  }

  // Bind Kazumi Media Center events
  $$("#anime-tabs .game-pill").forEach((b) => {
    b.addEventListener("click", () => {
      animeState.tab = b.dataset.atab;
      if (animeState.tab === "trending") loadAnimeTrending(false);
      else if (animeState.tab === "calendar") loadAnimeCalendar();
      else if (animeState.tab === "browse") loadAnimeBrowse(1);
      else renderAnimeGrid();
    });
  });
  $("#anime-search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    runAnimeSearch($("#anime-search-input")?.value || "", $("#anime-source-select")?.value || "all");
  });
  $("#btn-anime-refresh")?.addEventListener("click", () => {
    if (animeState.tab === "trending") loadAnimeTrending(true);
    else if (animeState.tab === "calendar") { animeState.calendarDays = []; loadAnimeCalendar(); }
    else if (animeState.tab === "browse") loadAnimeBrowse(animeState.browsePage);
    else loadAnimeHome(true);
  });
  $("#btn-anime-sources")?.addEventListener("click", () => {
    $("#anime-trace-panel")?.classList.add("hidden");
    $("#anime-sources-panel")?.classList.toggle("hidden");
  });
  $("#btn-kazumi-shop-load")?.addEventListener("click", () => loadKazumiShop(true));
  $("#anime-add-source-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = ($("#anime-src-name")?.value || "").trim();
    const apiUrl = ($("#anime-src-api")?.value || "").trim();
    if (!name || !apiUrl) return;
    try {
      const res = await api("/api/anime/sources", {
        method: "POST",
        body: JSON.stringify({ action: "add", name, api: apiUrl }),
      });
      animeState.sources = res.sources || [];
      renderAnimeSourcesUI();
      $("#anime-src-name").value = "";
      $("#anime-src-api").value = "";
      toast(`已添加播放源：${name}`);
    } catch (err) { toast("添加失败：" + err.message); }
  });
  $("#btn-anime-save-dd")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/anime/config", {
        method: "POST",
        body: JSON.stringify({
          dandan_appid: ($("#anime-dd-appid")?.value || "").trim(),
          dandan_secret: ($("#anime-dd-secret")?.value || "").trim(),
        }),
      });
      if (res.config) animeState.config = res.config;
      toast("弹幕源配置已保存");
    } catch (e) { toast("保存失败：" + e.message); }
  });

  // trace.moe Image-to-Anime Search
  $("#btn-anime-trace")?.addEventListener("click", () => $("#anime-trace-input")?.click());
  $("#btn-trace-close")?.addEventListener("click", () => $("#anime-trace-panel")?.classList.add("hidden"));
  $("#anime-trace-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const panel = $("#anime-trace-panel");
    const box = $("#anime-trace-results");
    $("#anime-sources-panel")?.classList.add("hidden");
    panel?.classList.remove("hidden");
    box.innerHTML = `<div class="muted-text" style="font-size:12px;">正在调用 trace.moe 识别画面，请稍候...</div>`;
    try {
      const res = await fetch("/api/anime/trace", {
        method: "POST",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "识别失败");
      const items = data.results || [];
      if (!items.length) {
        box.innerHTML = `<div class="muted-text" style="font-size:12px;">未识别到匹配番剧，请尝试更清晰的原始动画截图</div>`;
        return;
      }
      box.innerHTML = "";
      for (const r of items) {
        const card = document.createElement("div");
        card.className = "trace-card";
        card.innerHTML = `
          ${r.image ? `<img class="trace-thumb" src="${animeImgUrl(r.image)}" alt="" />` : ""}
          <div class="anime-card-title" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</div>
          <div class="anime-card-meta">相似度 ${r.similarity}% · 第 ${r.episode} 话 · ${r.time_str}</div>
        `;
        card.addEventListener("click", () => {
          const kw = r.name || r.romaji || r.english;
          if ($("#anime-search-input")) $("#anime-search-input").value = kw;
          panel.classList.add("hidden");
          runAnimeSearch(kw, "all");
        });
        box.appendChild(card);
      }
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="font-size:12px;">以图搜番失败：${escapeHtml(err.message)}</div>`;
    }
  });

  // Bangumi detail view navigation
  $("#btn-bgm-back")?.addEventListener("click", () => {
    $("#anime-bgm-view")?.classList.add("hidden");
    $("#anime-lobby-view")?.classList.remove("hidden");
    renderAnimeGrid();
  });
  $("#btn-bgm-manual-search")?.addEventListener("click", () => {
    const def = animeState.curBgmSubject?.name || "";
    const kw = prompt("输入要搜索的番剧关键词：", def);
    if (!kw || !kw.trim()) return;
    if ($("#anime-search-input")) $("#anime-search-input").value = kw.trim();
    runAnimeSearch(kw.trim(), "all");
  });

  // Player controls & danmaku controls
  $("#btn-anime-back")?.addEventListener("click", () => {
    stopAnimePlayer();
    $("#anime-player-view")?.classList.add("hidden");
    $("#anime-lobby-view")?.classList.remove("hidden");
    renderAnimeGrid();
  });
  $("#btn-ap-fav")?.addEventListener("click", async () => {
    const d = animeState.curDetail;
    if (!d) return;
    try {
      const res = await api("/api/anime/favorite", {
        method: "POST",
        body: JSON.stringify({
          source_key: d.source_key,
          source_name: d.source_name,
          vod_id: d.vod_id,
          name: d.name,
          pic: d.pic,
          remarks: d.remarks,
          year: d.year,
        }),
      });
      animeState.userdata.favorites = res.favorites || [];
      syncAnimeFavBtn();
      toast(res.is_fav ? "已加入追番列表" : "已取消追番");
    } catch (err) { toast("操作失败：" + err.message); }
  });
  $("#btn-ap-switch-src")?.addEventListener("click", () => {
    const name = animeState.curDetail?.name || "";
    if (!name) return;
    if ($("#anime-search-input")) $("#anime-search-input").value = name;
    runAnimeSearch(name, "all");
  });
  $("#btn-ap-dm-toggle")?.addEventListener("click", () => {
    animeState.dmEnabled = !animeState.dmEnabled;
    syncDanmakuToggleBtn();
    api("/api/anime/config", { method: "POST", body: JSON.stringify({ danmaku_enabled: animeState.dmEnabled }) }).catch(() => {});
  });
  $("#btn-ap-dm-search")?.addEventListener("click", () => {
    const def = animeState.curDetail?.name || "";
    const kw = prompt("输入番剧名称重新匹配弹幕：", def);
    if (!kw || !kw.trim()) return;
    const ep = animeState.curEpIdx + 1;
    loadDanmakuForEpisode(kw.trim(), ep);
  });
  $("#ap-dm-opacity")?.addEventListener("input", (e) => {
    animeState.dmOpacity = Math.max(0.2, Math.min(1, (Number(e.target.value) || 85) / 100));
    $$("#anime-dm-layer .anime-dm-item").forEach((el) => { el.style.opacity = String(animeState.dmOpacity); });
  });
  $("#btn-ap-prev")?.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx - 1, 0));
  $("#btn-ap-next")?.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx + 1, 0));
  $("#ap-speed")?.addEventListener("change", (e) => {
    const v = $("#anime-video");
    if (v) v.playbackRate = Number(e.target.value) || 1;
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
  // 账单统计系统 v2 (旗舰账本：今日汇总 / SVG 图表 / 消费日历 / 默认折叠按日分组)
  // ============================================================
  const esc = (s) => escapeHtml(s);
  let billsCurrentMonth = "";
  const billsState = {
    data: null,
    viz: "trend",
    filterDay: "",
    filterCat: "",
    filterType: "",
    search: "",
  };
  const BILL_PALETTE = ["#d4b483", "#60a5fa", "#34d399", "#f472b6", "#fbbf24", "#a78bfa", "#fb7185", "#2dd4bf", "#94a3b8"];
  const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  function billFormatDayLabel(iso, todayIso) {
    if (!iso) return "未知日期";
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const wd = WEEKDAYS_ZH[dt.getDay()] || "";
    const tag = iso === todayIso ? " · 今天" : "";
    return `${iso} ${wd}${tag}`;
  }

  function billsOpenAndFilter({ day = null, cat = null } = {}) {
    if (day !== null) billsState.filterDay = day;
    if (cat !== null) {
      billsState.filterCat = cat;
      const fc = $("#bills-filter-cat");
      if (fc) fc.value = cat;
    }
    const det = $("#bills-ledger-details");
    if (det) {
      det.open = true;
      det.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    renderBillsLedger();
  }

  function openBillEditModal(rec, allCats) {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.64);backdrop-filter:blur(8px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(420px,94vw);border-radius:18px;background:rgba(18,20,27,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.72);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:12px";
    const opts = (allCats.includes(rec.category) ? allCats : [rec.category, ...allCats])
      .map((c) => `<option value="${esc(c)}"${c === rec.category ? " selected" : ""}>${esc(c)}</option>`).join("");
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="font-size:15px;font-weight:600;color:#f0d9ab;">编辑账单记录</div>
        <button type="button" class="icon-btn be-close">✕</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">收支类型</label>
          <select class="input-field be-type">
            <option value="expense"${rec.type !== "income" ? " selected" : ""}>支出</option>
            <option value="income"${rec.type === "income" ? " selected" : ""}>收入</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">金额 (元)</label>
          <input type="number" step="0.01" min="0.01" class="input-field be-amt" value="${Number(rec.amount || 0).toFixed(2)}" />
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">分类</label>
          <select class="input-field be-cat">${opts}</select>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">日期</label>
          <input type="date" class="input-field be-date" value="${esc(rec.date || "")}" />
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        <label style="font-size:12px;color:rgba(245,242,235,.7);">备注</label>
        <input type="text" class="input-field be-note" value="${esc(rec.note || "")}" placeholder="备注内容" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
        <button type="button" class="btn btn-sm btn-soft be-cancel">取消</button>
        <button type="button" class="btn btn-sm btn-primary be-save">保存修改</button>
      </div>`;
    const close = () => box.remove();
    panel.querySelector(".be-close").onclick = close;
    panel.querySelector(".be-cancel").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };
    panel.querySelector(".be-save").onclick = async () => {
      const amt = parseFloat(panel.querySelector(".be-amt").value || "0");
      if (!amt || amt <= 0) return toast("请输入有效金额");
      try {
        const res = await api("/api/bills/update", {
          method: "POST",
          body: JSON.stringify({
            id: rec.id,
            type: panel.querySelector(".be-type").value,
            amount: amt,
            category: panel.querySelector(".be-cat").value,
            date: panel.querySelector(".be-date").value,
            note: panel.querySelector(".be-note").value,
            month: billsCurrentMonth,
          }),
        });
        close();
        renderBills(res.summary);
        toast("账单已更新");
      } catch (err) { toast(err.message || "更新失败"); }
    };
    box.appendChild(panel);
    document.body.appendChild(box);
  }

  function renderBillsDonut(cats, totalExpense) {
    const wrap = $("#bills-donut-wrap");
    if (!wrap) return;
    if (!cats.length || totalExpense <= 0) {
      wrap.innerHTML = `<div class="muted-text" style="font-size:12px;">暂无支出</div>`;
      return;
    }
    const r = 56, cx = 73, cy = 73, circ = 2 * Math.PI * r;
    let offset = 0;
    const segs = cats.map((c, idx) => {
      const frac = Math.max(0.008, (c.amount || 0) / totalExpense);
      const len = frac * circ;
      const color = BILL_PALETTE[idx % BILL_PALETTE.length];
      const svg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += len;
      return svg;
    }).join("");
    const totNum = Number(totalExpense || 0);
    const totStr = Number.isInteger(totNum) ? String(totNum) : totNum.toFixed(2);
    wrap.innerHTML = `
      <svg viewBox="0 0 146 146" width="146" height="146">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="18" />
        ${segs}
      </svg>
      <div class="bills-donut-center">
        <strong>¥${totStr}</strong>
        <span>总支出</span>
      </div>`;
  }

  function renderBillsTrend(data) {
    const box = $("#bills-viz-trend");
    if (!box) return;
    const rows = (data.daily_trend || []).filter((x) => x.expense > 0 || x.income > 0).slice(-14);
    if (!rows.length) {
      box.innerHTML = `<div class="muted-text" style="padding:36px 0;text-align:center;font-size:12.5px;">本周期暂无每日消费趋势</div>`;
      return;
    }
    const W = 460, H = 185, padL = 12, padR = 12, padT = 22, padB = 26;
    const maxV = Math.max(10, ...rows.map((r) => r.expense || 0), data.daily_avg || 0);
    const step = (W - padL - padR) / rows.length;
    const bw = Math.min(24, Math.max(10, step * 0.56));
    const plotH = H - padT - padB;
    const avgY = data.daily_avg > 0 ? (padT + plotH * (1 - data.daily_avg / maxV)) : null;

    const bars = rows.map((r, idx) => {
      const val = r.expense || 0;
      const bh = Math.max(val > 0 ? 4 : 0, (val / maxV) * plotH);
      const x = padL + idx * step + (step - bw) / 2;
      const y = padT + plotH - bh;
      const isToday = r.day === data.today_date;
      const lbl = (r.day || "").slice(5);
      return `
        <g class="bills-bar-g" data-bday="${esc(r.day)}" style="cursor:pointer;">
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${isToday ? "#f0d9ab" : "rgba(212,180,131,0.58)"}" />
          ${val > 0 ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#e6cca0" font-size="9.5">${val >= 100 ? Math.round(val) : val.toFixed(0)}</text>` : ""}
          <text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="rgba(245,242,235,0.55)" font-size="9.5">${esc(lbl)}</text>
        </g>`;
    }).join("");

    const avgLine = avgY != null
      ? `<line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="rgba(96,165,250,0.65)" stroke-dasharray="4 3" stroke-width="1.2" />
         <text x="${W - padR}" y="${(avgY - 4).toFixed(1)}" text-anchor="end" fill="#93c5fd" font-size="9.5">日均 ¥${Number(data.daily_avg).toFixed(0)}</text>`
      : "";

    box.innerHTML = `<svg class="bills-trend-svg" viewBox="0 0 ${W} ${H}">${avgLine}${bars}</svg>`;
    box.querySelectorAll(".bills-bar-g").forEach((g) => {
      g.addEventListener("click", () => billsOpenAndFilter({ day: g.dataset.bday }));
    });
  }

  function renderBillsCalendar(data) {
    const box = $("#bills-viz-calendar");
    if (!box) return;
    const monthStr = data.month && /^\d{4}-\d{2}$/.test(data.month) ? data.month : (data.today_date || "").slice(0, 7);
    if (!monthStr) {
      box.innerHTML = `<div class="muted-text" style="padding:24px 0;text-align:center;">请选择具体月份查看日历</div>`;
      return;
    }
    const [y, m] = monthStr.split("-").map(Number);
    const firstWd = new Date(y, m - 1, 1).getDay(); // 0=Sun
    const offset = (firstWd + 6) % 7; // Monday-first
    const daysTotal = new Date(y, m, 0).getDate();
    const calMap = data.calendar_days || {};
    const avg = Math.max(20, data.daily_avg || 50);

    let cells = "";
    for (let i = 0; i < offset; i++) cells += `<div class="bills-cal-cell empty"></div>`;
    for (let d = 1; d <= daysTotal; d++) {
      const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const info = calMap[iso];
      const exp = info ? (info.expense || 0) : 0;
      let lv = "";
      if (exp > 0) {
        if (exp >= avg * 2.2) lv = "lv4";
        else if (exp >= avg * 1.2) lv = "lv3";
        else if (exp >= avg * 0.5) lv = "lv2";
        else lv = "lv1";
      }
      const isToday = iso === data.today_date;
      cells += `
        <div class="bills-cal-cell ${lv} ${isToday ? "today" : ""}" data-calday="${iso}" title="${iso}${exp > 0 ? ` 支出 ¥${exp.toFixed(2)}` : " 无支出"}">
          <span class="bills-cal-day">${d}</span>
          <span class="bills-cal-amt">${exp > 0 ? (exp >= 1000 ? (exp / 1000).toFixed(1) + "k" : "¥" + Math.round(exp)) : ""}</span>
        </div>`;
    }
    box.innerHTML = `
      <div class="bills-cal-head"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
      <div class="bills-cal-grid">${cells}</div>`;
    box.querySelectorAll("[data-calday]").forEach((cell) => {
      cell.addEventListener("click", () => billsOpenAndFilter({ day: cell.dataset.calday }));
    });
  }

  function renderBillsTop(data) {
    const box = $("#bills-viz-top");
    if (!box) return;
    const tops = data.top_expenses || [];
    if (!tops.length) {
      box.innerHTML = `<div class="muted-text" style="padding:28px 0;text-align:center;font-size:12.5px;">暂无支出记录</div>`;
      return;
    }
    box.innerHTML = `<div class="bills-top-list">${tops.map((r, i) => `
      <div class="bills-top-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span class="bills-top-rank">${i + 1}</span>
          <span class="lt-pill">${esc(r.category)}</span>
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.note || r.category)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
          <span class="muted-text" style="font-size:11px;">${esc((r.date || "").slice(5))}</span>
          <b class="lt-red">¥${Number(r.amount || 0).toFixed(2)}</b>
        </div>
      </div>`).join("")}</div>`;
  }

  function renderBillsLedger() {
    const data = billsState.data;
    const listBox = $("#bills-list");
    const activeBar = $("#bills-filter-active-bar");
    const clearBtn = $("#bills-filter-clear");
    if (!data || !listBox) return;

    const allCats = (data.categories && data.categories.length)
      ? data.categories
      : ["餐饮", "零食饮品", "烟酒茶", "交通", "居住", "会员订阅", "数码云服务", "礼品鲜花", "购物", "娱乐", "运动健身", "医疗", "社交", "其他", "工资", "兼职", "理财", "退款"];
    let recs = data.records || [];
    const kw = (billsState.search || "").trim().toLowerCase();
    if (billsState.filterDay) recs = recs.filter((r) => r.date === billsState.filterDay);
    if (billsState.filterCat) recs = recs.filter((r) => r.category === billsState.filterCat);
    if (billsState.filterType) recs = recs.filter((r) => (r.type || "expense") === billsState.filterType);
    if (kw) recs = recs.filter((r) => (`${r.note || ""} ${r.category || ""} ${r.date || ""}`).toLowerCase().includes(kw));

    const hasFilter = !!(billsState.filterDay || billsState.filterCat || billsState.filterType || kw);
    clearBtn?.classList.toggle("hidden", !hasFilter);
    if (activeBar) {
      if (hasFilter) {
        const tags = [];
        if (billsState.filterDay) tags.push(`日期: ${billsState.filterDay}`);
        if (billsState.filterCat) tags.push(`分类: ${billsState.filterCat}`);
        if (billsState.filterType) tags.push(billsState.filterType === "income" ? "仅收入" : "仅支出");
        if (kw) tags.push(`搜索: ${kw}`);
        const fltExp = recs.filter((r) => r.type !== "income").reduce((s, r) => s + Number(r.amount || 0), 0);
        activeBar.innerHTML = `<span>已筛选 ${recs.length} 笔（支出 ¥${fltExp.toFixed(2)}）· ${esc(tags.join(" · "))}</span>`;
        activeBar.classList.remove("hidden");
      } else {
        activeBar.classList.add("hidden");
      }
    }

    if (!recs.length) {
      listBox.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">${hasFilter ? "当前筛选条件下没有账单记录" : "本月还没有账单记录，在上方发给 AI 或手动记一笔吧！"}</div>`;
      return;
    }

    // Group records by date
    const groups = [];
    const gmap = new Map();
    for (const r of recs) {
      const d = r.date || "未知日期";
      if (!gmap.has(d)) {
        const g = { date: d, items: [], expense: 0, income: 0 };
        gmap.set(d, g);
        groups.push(g);
      }
      const g = gmap.get(d);
      g.items.push(r);
      if (r.type === "income") g.income += Number(r.amount || 0);
      else g.expense += Number(r.amount || 0);
    }

    listBox.innerHTML = groups.map((g) => {
      const rows = g.items.map((r) => {
        const catOpts = (allCats.includes(r.category) ? allCats : [r.category, ...allCats])
          .map((c) => `<option value="${esc(c)}"${c === r.category ? " selected" : ""}>${esc(c)}</option>`).join("");
        return `
          <div class="lt-rec-item">
            <div class="lt-rec-main">
              <div class="lt-rec-title">
                <select class="lt-cat-sel" data-edit-bill-cat="${esc(r.id)}" title="点击修改分类">${catOpts}</select>
                ${r.source === "ai" ? `<span class="lt-pill lt-pill-ai">AI入账</span>` : ""}
                <span>${esc(r.note || r.category)}</span>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
              <b class="${r.type === "income" ? "lt-green" : "lt-red"}" style="font-size:14.5px;font-variant-numeric:tabular-nums;">
                ${r.type === "income" ? "+" : "-"}¥${Number(r.amount).toFixed(2)}
              </b>
              <button type="button" class="btn btn-xs btn-ghost" data-edit-bill="${esc(r.id)}" title="编辑">改</button>
              <button type="button" class="btn btn-xs btn-ghost" data-del-bill="${esc(r.id)}" title="删除">✕</button>
            </div>
          </div>`;
      }).join("");
      return `
        <div class="bills-day-group">
          <div class="bills-day-hdr">
            <span class="bills-day-date">${esc(billFormatDayLabel(g.date, data.today_date))}</span>
            <span class="bills-day-totals">
              ${g.expense > 0 ? `<span>支 <b class="lt-red">¥${g.expense.toFixed(2)}</b></span>` : ""}
              ${g.income > 0 ? `<span>收 <b class="lt-green">¥${g.income.toFixed(2)}</b></span>` : ""}
              <span>${g.items.length} 笔</span>
            </span>
          </div>
          ${rows}
        </div>`;
    }).join("");

    listBox.querySelectorAll("[data-edit-bill-cat]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        try {
          const res = await api("/api/bills/update", {
            method: "POST",
            body: JSON.stringify({ id: sel.dataset.editBillCat, category: sel.value, month: billsCurrentMonth }),
          });
          renderBills(res.summary);
          toast(`已改归类为「${sel.value}」`);
        } catch (err) { toast(err.message || "修改分类失败"); }
      });
    });
    listBox.querySelectorAll("[data-edit-bill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = (data.records || []).find((x) => x.id === btn.dataset.editBill);
        if (rec) openBillEditModal(rec, allCats);
      });
    });
    listBox.querySelectorAll("[data-del-bill]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const activeMonth = $("#bills-month-select")?.value || billsCurrentMonth || "";
        try {
          const res = await api("/api/bills/delete", {
            method: "POST",
            body: JSON.stringify({ id: btn.dataset.delBill, month: activeMonth }),
          });
          $("#bills-insight-box")?.classList.add("hidden");
          if (res && res.summary) {
            renderBills(res.summary);
          } else {
            await loadBills(activeMonth);
          }
          toast("已删除该笔账单");
        } catch (err) {
          btn.disabled = false;
          await loadBills(activeMonth);
          toast(err.message || "删除失败");
        }
      });
    });
  }

  function renderBills(data) {
    if (!data) return;
    billsState.data = data;
    billsCurrentMonth = data.month || "";
    const sel = $("#bills-month-select");
    if (sel) {
      const months = Array.isArray(data.available_months) ? [...data.available_months] : [];
      if (data.month && data.month !== "all" && !months.includes(data.month)) {
        months.unshift(data.month);
      }
      const opts = months.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("")
        + `<option value="all">全部历史</option>`;
      sel.innerHTML = opts;
      sel.value = data.month || "";
    }
    const fltCat = $("#bills-filter-cat");
    if (fltCat) {
      const cats = data.categories || [];
      const curVal = billsState.filterCat || "";
      fltCat.innerHTML = `<option value="">全部分类</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      fltCat.value = curVal;
    }

    const fmt = (n) => "¥" + Number(n || 0).toFixed(2);
    // Today & Week KPIs
    const td = data.today || { expense: 0, income: 0, count: 0, yesterday_expense: 0 };
    const wk = data.week || { expense: 0, count: 0 };
    if ($("#bills-kpi-today")) $("#bills-kpi-today").textContent = fmt(td.expense);
    if ($("#bills-today-cnt")) $("#bills-today-cnt").textContent = `${td.count || 0} 笔`;
    if ($("#bills-kpi-today-sub")) {
      const diffTxt = td.income > 0 ? `今日入账 +¥${Number(td.income).toFixed(0)} · ` : "";
      $("#bills-kpi-today-sub").textContent = `${diffTxt}昨日 ¥${Number(td.yesterday_expense || 0).toFixed(2)}`;
    }
    if ($("#bills-ledger-today-pill")) {
      $("#bills-ledger-today-pill").textContent = `今日 ${td.count || 0} 笔 · ¥${Number(td.expense || 0).toFixed(2)}`;
    }
    if ($("#bills-kpi-week")) $("#bills-kpi-week").textContent = fmt(wk.expense);
    if ($("#bills-week-cnt")) $("#bills-week-cnt").textContent = `${wk.count || 0} 笔`;

    // Month Expense / Prev Month Delta / Daily Avg
    const expCardLbl = $("#bills-kpi-expense")?.closest(".bills-kpi-card")?.querySelector(".bills-kpi-lbl");
    if (expCardLbl) expCardLbl.textContent = data.month === "all" ? "累计总支出" : "本月支出";
    if ($("#bills-kpi-expense")) $("#bills-kpi-expense").textContent = fmt(data.total_expense);
    if ($("#bills-kpi-exp-sub")) $("#bills-kpi-exp-sub").textContent = `日均 ¥${Number(data.daily_avg || 0).toFixed(2)}`;
    const prevBadge = $("#bills-prev-delta");
    if (prevBadge) {
      const dp = data.prev_month?.delta_pct;
      if (dp != null) {
        prevBadge.textContent = `${dp >= 0 ? "+" : ""}${dp}% 环比`;
        prevBadge.className = "bills-mini-pill " + (dp > 0 ? "up" : "down");
        prevBadge.classList.remove("hidden");
      } else {
        prevBadge.classList.add("hidden");
      }
    }

    // Income & Net
    if ($("#bills-kpi-income")) $("#bills-kpi-income").textContent = fmt(data.total_income);
    const netEl = $("#bills-kpi-net");
    if (netEl) {
      netEl.textContent = (data.net >= 0 ? "+" : "") + fmt(data.net);
      netEl.className = "bills-kpi-val " + (data.net >= 0 ? "lt-green" : "lt-red");
    }

    // Budget & Daily Allowance
    if ($("#bills-kpi-budget")) $("#bills-kpi-budget").textContent = `¥${Number(data.budget || 0).toFixed(0)} (${data.budget_pct || 0}%)`;
    const bar = $("#bills-budget-bar");
    if (bar) {
      bar.style.width = Math.min(100, Number(data.budget_pct || 0)) + "%";
      bar.classList.toggle("over", Number(data.budget_pct || 0) >= 90);
    }
    const allowEl = $("#bills-kpi-allow");
    if (allowEl) {
      const rem = Number(data.budget_remaining ?? (Number(data.budget || 0) - Number(data.total_expense || 0)));
      if (rem < 0) {
        allowEl.textContent = `已超支 ¥${Math.abs(rem).toFixed(0)}`;
      } else if (data.remaining_days > 0) {
        allowEl.textContent = `剩 ¥${rem.toFixed(0)} · 日均可花 ¥${Number(data.daily_allowance || 0).toFixed(0)}`;
      } else {
        allowEl.textContent = `预算结余 ¥${rem.toFixed(0)}`;
      }
    }
    if ($("#bills-count-badge")) $("#bills-count-badge").textContent = `${data.count || 0} 笔`;

    // Donut + Category bars (clickable to filter)
    const cats = data.by_category || [];
    renderBillsDonut(cats, data.total_expense || 0);
    const catBox = $("#bills-cat-chart");
    if (catBox) {
      if (!cats.length) {
        catBox.innerHTML = `<div class="muted-text" style="font-size:12.5px;">暂无支出记录</div>`;
      } else {
        catBox.innerHTML = cats.map((c, idx) => {
          const col = BILL_PALETTE[idx % BILL_PALETTE.length];
          return `
          <div class="lt-cat-row bills-cat-click" data-bcat="${esc(c.category)}" title="点击筛选「${esc(c.category)}」明细">
            <div class="lt-cat-head">
              <span><i class="bills-cat-dot" style="background:${col};"></i>${esc(c.category)} <span class="muted-text">(${c.count}笔)</span></span>
              <span><b>¥${Number(c.amount).toFixed(2)}</b> <span class="muted-text">${c.pct}%</span></span>
            </div>
            <div class="lt-bar-track" style="margin-top:2px;"><div class="lt-bar-fill" style="width:${Math.min(100, c.pct)}%;background:${col};"></div></div>
          </div>`;
        }).join("");
        catBox.querySelectorAll("[data-bcat]").forEach((row) => {
          row.addEventListener("click", () => billsOpenAndFilter({ cat: row.dataset.bcat }));
        });
      }
    }

    renderBillsTrend(data);
    renderBillsCalendar(data);
    renderBillsTop(data);
    renderBillsLedger();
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

  // Bills v2 Event Bindings
  $("#bills-month-select")?.addEventListener("change", (e) => {
    billsState.filterDay = "";
    loadBills(e.target.value);
  });
  $("#btn-bills-export")?.addEventListener("click", () => {
    window.open("/api/bills/export?month=" + encodeURIComponent(billsCurrentMonth || ""), "_blank");
  });
  $("#bills-today-card")?.addEventListener("click", () => {
    const td = billsState.data?.today_date || new Date().toISOString().slice(0, 10);
    billsOpenAndFilter({ day: td });
  });
  $$("#bills-viz-tabs .img-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      billsState.viz = btn.dataset.bviz || "trend";
      $$("#bills-viz-tabs .img-seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      $$("#page-bills .bills-viz-pane").forEach((p) => p.classList.toggle("active", p.id === `bills-viz-${billsState.viz}`));
    });
  });
  $$("#bills-quick-tpls .img-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const [tp, cat, amt, note] = (chip.dataset.btpl || "").split("|");
      if ($("#bill-type")) $("#bill-type").value = tp || "expense";
      if ($("#bill-category")) $("#bill-category").value = cat || "餐饮";
      if ($("#bill-amount")) $("#bill-amount").value = amt || "";
      if ($("#bill-note")) $("#bill-note").value = note || "";
      $("#bill-amount")?.focus();
      $("#bill-amount")?.select();
    });
  });
  $("#bill-type")?.addEventListener("change", (e) => {
    const catSel = $("#bill-category");
    if (!catSel) return;
    if (e.target.value === "income" && !["工资", "兼职", "理财", "退款"].includes(catSel.value)) {
      catSel.value = "工资";
    } else if (e.target.value === "expense" && ["工资", "兼职", "理财", "退款"].includes(catSel.value)) {
      catSel.value = "餐饮";
    }
  });
  $("#bills-search")?.addEventListener("input", (e) => {
    billsState.search = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-cat")?.addEventListener("change", (e) => {
    billsState.filterCat = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-type")?.addEventListener("change", (e) => {
    billsState.filterType = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-clear")?.addEventListener("click", () => {
    billsState.filterDay = "";
    billsState.filterCat = "";
    billsState.filterType = "";
    billsState.search = "";
    if ($("#bills-search")) $("#bills-search").value = "";
    if ($("#bills-filter-cat")) $("#bills-filter-cat").value = "";
    if ($("#bills-filter-type")) $("#bills-filter-type").value = "";
    renderBillsLedger();
  });
  $("#btn-bills-insight")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#bills-insight-box");
    btn.disabled = true;
    btn.textContent = "分析中...";
    try {
      const res = await api("/api/bills/ai-insight", {
        method: "POST",
        body: JSON.stringify({ month: billsCurrentMonth }),
      });
      if (box) {
        box.textContent = res.reply || "暂无分析结果";
        box.classList.remove("hidden");
      }
    } catch (err) {
      toast(err.message || "AI 消费分析失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI 消费分析";
    }
  });

  // =====================================================================
  // Fitness & Diet Center (Home Beginner Coach + Photo Scan + Pro Tracker)
  // =====================================================================
  const fitState = {
    date: "",
    tab: "overview",
    dash: null,
    mealType: "lunch",
    foodCat: "全部",
    aiHint: "auto",
    photoDataUrl: "",
    pendingParsed: null,
    restEndAt: 0,
    restTotalSec: 60,
    restTimer: null,
    profileOpenedOnce: false,
  };

  function fitTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function fitShiftDate(iso, deltaDays) {
    const [y, m, day] = (iso || fitTodayISO()).split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, (day || 1) + deltaDays);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  function playFitRestBeep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const now = ctx.currentTime;
      [587.3, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.16);
        g.gain.setValueAtTime(0.001, now + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.16, now + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.22);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.24);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {}
  }

  function stopFitRestTimer() {
    if (fitState.restTimer) {
      clearInterval(fitState.restTimer);
      fitState.restTimer = null;
    }
    fitState.restEndAt = 0;
    $("#fit-rest-bar")?.classList.add("hidden");
  }

  function startFitRestTimer(sec = 60, label = "组间休息倒计时") {
    const total = Math.max(10, Math.min(300, Number(sec) || 60));
    fitState.restTotalSec = total;
    fitState.restEndAt = Date.now() + total * 1000;
    if ($("#fit-rest-label")) $("#fit-rest-label").textContent = label;
    $("#fit-rest-bar")?.classList.remove("hidden");
    if (fitState.restTimer) clearInterval(fitState.restTimer);
    const tick = () => {
      const remMs = fitState.restEndAt - Date.now();
      if (remMs <= 0) {
        stopFitRestTimer();
        try { navigator.vibrate?.([180, 80, 180]); } catch {}
        playFitRestBeep();
        toast("休息结束，开始下一组！");
        return;
      }
      const remSec = Math.ceil(remMs / 1000);
      const mm = String(Math.floor(remSec / 60)).padStart(2, "0");
      const ss = String(remSec % 60).padStart(2, "0");
      if ($("#fit-rest-clock")) $("#fit-rest-clock").textContent = `${mm}:${ss}`;
      const pct = Math.max(0, Math.min(100, (remMs / (fitState.restTotalSec * 1000)) * 100));
      if ($("#fit-rest-fill")) $("#fit-rest-fill").style.width = `${pct}%`;
    };
    tick();
    fitState.restTimer = setInterval(tick, 200);
  }

  function compressMealPhoto(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("无法解码图片"));
        img.onload = () => {
          const maxSide = 1024;
          let w = img.width;
          let h = img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
            else { w = Math.round((w * maxSide) / h); h = maxSide; }
          }
          const cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          resolve({ dataUrl: cv.toDataURL("image/jpeg", 0.82), w, h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function switchFitTab(tab) {
    fitState.tab = ["overview", "diet", "workout", "trend"].includes(tab) ? tab : "overview";
    $$("#fit-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.fitTab === fitState.tab));
    $$(".fit-tab-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `fit-tab-${fitState.tab}`));
    if (fitState.tab === "trend" && fitState.dash) renderFitnessCharts(fitState.dash);
  }

  function fillFitProfileForm(prof, targets) {
    if (!prof) return;
    if ($("#fit-p-gender")) $("#fit-p-gender").value = prof.gender || "male";
    if ($("#fit-p-age")) $("#fit-p-age").value = prof.age || 25;
    if ($("#fit-p-height")) $("#fit-p-height").value = prof.height_cm || 175;
    if ($("#fit-p-weight")) $("#fit-p-weight").value = prof.weight_kg || 70;
    if ($("#fit-p-goal")) $("#fit-p-goal").value = prof.goal || "cut";
    if ($("#fit-p-activity")) $("#fit-p-activity").value = prof.activity || "light";
    if ($("#fit-p-days")) $("#fit-p-days").value = prof.weekly_days || 3;
    const isCustom = !!prof.custom_targets;
    if ($("#fit-p-custom")) $("#fit-p-custom").checked = isCustom;
    $("#fit-p-custom-row")?.classList.toggle("hidden", !isCustom);
    if (targets) {
      if ($("#fit-p-cal")) $("#fit-p-cal").value = targets.calorie_target;
      if ($("#fit-p-pro")) $("#fit-p-pro").value = targets.protein_g;
      if ($("#fit-p-carb")) $("#fit-p-carb").value = targets.carbs_g;
      if ($("#fit-p-fat")) $("#fit-p-fat").value = targets.fat_g;
      if ($("#fit-p-water")) $("#fit-p-water").value = targets.water_ml;
      if ($("#fit-p-bmr-hint")) {
        $("#fit-p-bmr-hint").textContent = `估算基础代谢 ${targets.bmr} kcal · 每日总消耗约 ${targets.tdee} kcal · 当前推荐摄入 ${targets.calorie_target} kcal`;
      }
    }
  }

  function renderFitnessFoodLib() {
    const box = $("#fit-foodlib-grid");
    const dash = fitState.dash;
    if (!box || !dash) return;
    const q = ($("#fit-food-search")?.value || "").trim().toLowerCase();
    const mult = parseFloat($("#fit-food-mult")?.value || "1") || 1;
    const list = (dash.food_library || []).filter((f) => {
      if (fitState.foodCat === "自定义") {
        if (!f.custom) return false;
      } else if (fitState.foodCat !== "全部" && f.cat !== fitState.foodCat) {
        return false;
      }
      if (q && !`${f.name} ${f.unit} ${f.cat}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px;text-align:center;font-size:12px;">没有匹配的食物</div>`;
      return;
    }
    box.innerHTML = list.map((f) => {
      const kcal = Math.round((f.kcal || 0) * mult);
      const pro = Math.round((f.protein || 0) * mult * 10) / 10;
      const unitTxt = mult === 1 ? f.unit : `${mult} × ${f.unit}`;
      const lt = f.light || "green";
      const ltTitle = lt === "green" ? "绿灯推荐" : (lt === "red" ? "红灯控量" : "黄灯适量");
      return `
        <button type="button" class="fit-food-tile" data-fid="${escapeHtml(f.id)}">
          <div class="fit-food-tile-name">
            <span><i class="fit-light-dot ${lt}" title="${ltTitle}"></i>${escapeHtml(f.name)}</span>
            <span style="color:#f3dfb8;">${kcal}</span>
          </div>
          <div class="fit-food-tile-sub">${escapeHtml(unitTxt)} · 蛋白 ${pro}g</div>
        </button>
      `;
    }).join("");
    box.querySelectorAll(".fit-food-tile").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const f = (dash.food_library || []).find((x) => x.id === btn.dataset.fid);
        if (!f) return;
        const m = parseFloat($("#fit-food-mult")?.value || "1") || 1;
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({
              action: "add",
              date: fitState.date,
              items: [{
                meal_type: fitState.mealType,
                name: f.name,
                portion: m === 1 ? f.unit : `${m}×${f.unit}`,
                kcal: Math.round((f.kcal || 0) * m),
                protein: Math.round((f.protein || 0) * m * 10) / 10,
                carbs: Math.round((f.carbs || 0) * m * 10) / 10,
                fat: Math.round((f.fat || 0) * m * 10) / 10,
              }],
            }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`已添加「${f.name}」`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  const fitMealLabels = [
    ["breakfast", "早餐"],
    ["lunch", "午餐"],
    ["dinner", "晚餐"],
    ["snack", "加餐 / 饮品"],
  ];

  function renderFitnessMeals(dash) {
    const box = $("#fit-meals-groups");
    if (!box) return;
    const meals = dash.meals || [];
    box.innerHTML = fitMealLabels.map(([key, title]) => {
      const items = meals.filter((m) => (m.meal_type || "lunch") === key);
      const sumKcal = Math.round(items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
      const sumPro = Math.round(items.reduce((a, x) => a + (Number(x.protein) || 0), 0) * 10) / 10;
      const rows = items.length ? items.map((m) => `
        <div class="fit-meal-row">
          <div class="fit-meal-row-l">
            <div class="fit-meal-name"><i class="fit-light-dot ${escapeHtml(m.light || "green")}"></i>${escapeHtml(m.name)} <span class="fit-dim">${escapeHtml(m.portion || "")}</span></div>
            <div class="fit-meal-meta">${Math.round(m.kcal || 0)} kcal · 蛋白 ${m.protein || 0}g · 碳水 ${m.carbs || 0}g · 脂肪 ${m.fat || 0}g</div>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-ghost fit-meal-edit" data-mid="${escapeHtml(m.id)}">改</button>
            <button type="button" class="btn btn-xs btn-ghost fit-meal-fav" data-mid="${escapeHtml(m.id)}" title="收藏到常用食物库">收藏</button>
            <button type="button" class="btn btn-xs btn-ghost fit-meal-del" data-mid="${escapeHtml(m.id)}">删</button>
          </div>
        </div>
      `).join("") : `<div class="muted-text" style="font-size:12px;padding:8px 0;">暂无记录</div>`;
      return `
        <div class="fit-meal-group">
          <div class="fit-card-head" style="margin-bottom:4px;">
            <div class="fit-card-title">${title}</div>
            <span class="ais-mono" style="font-size:11.5px;color:#f3dfb8;">${sumKcal} kcal · 蛋白 ${sumPro}g</span>
          </div>
          ${rows}
        </div>
      `;
    }).join("");

    box.querySelectorAll(".fit-meal-edit").forEach((b) => {
      b.addEventListener("click", () => {
        const m = meals.find((x) => x.id === b.dataset.mid);
        if (!m) return;
        fitState.mealType = m.meal_type || "lunch";
        $$("#fit-meal-type-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.mtype === fitState.mealType));
        if ($("#fit-mm-id")) $("#fit-mm-id").value = m.id;
        if ($("#fit-mm-title")) $("#fit-mm-title").textContent = `修改饮食条目 · ${m.name}`;
        if ($("#btn-fit-mm-submit")) $("#btn-fit-mm-submit").textContent = "保存修改";
        $("#fit-mm-name").value = m.name || "";
        $("#fit-mm-portion").value = m.portion || "1份";
        $("#fit-mm-kcal").value = m.kcal ?? 0;
        $("#fit-mm-pro").value = m.protein ?? 0;
        $("#fit-mm-carb").value = m.carbs ?? 0;
        $("#fit-mm-fat").value = m.fat ?? 0;
        $("#fit-manual-meal-form")?.classList.remove("hidden");
        $("#fit-manual-meal-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
    box.querySelectorAll(".fit-meal-del").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({ action: "delete", date: fitState.date, id: b.dataset.mid }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
        } catch (ex) { toast(ex.message); }
      });
    });
    box.querySelectorAll(".fit-meal-fav").forEach((b) => {
      b.addEventListener("click", async () => {
        const m = meals.find((x) => x.id === b.dataset.mid);
        if (!m) return;
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({ action: "save_food", food: { name: m.name, unit: m.portion || "1份", kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat } }),
          });
          if (res.food_library && fitState.dash) {
            fitState.dash.food_library = res.food_library;
            renderFitnessFoodLib();
          }
          toast(`已将「${m.name}」收藏到常用食物库`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitnessWorkouts(dash) {
    const planBox = $("#fit-plans-grid");
    const wkBox = $("#fit-workouts-list");
    const guides = dash.exercise_guides || {};
    const prs = dash.prs || {};

    if (planBox) {
      planBox.innerHTML = (dash.plans || []).map((pl) => {
        const exNames = (pl.exercises || []).map((e) => e.name).slice(0, 5).join(" · ");
        return `
          <div class="fit-plan-card">
            <div class="fit-card-head" style="margin:0;">
              <div class="fit-card-title">${escapeHtml(pl.name)}</div>
              <span class="ais-gold-tag">${escapeHtml(pl.level || "居家课表")}</span>
            </div>
            <div class="fit-card-sub" style="margin:0;">${escapeHtml(pl.desc || "")}</div>
            <div class="ais-mono-sub" style="margin:0;">约 ${pl.duration_min || 25} 分钟 · 约消耗 ${pl.est_kcal || 180} kcal</div>
            <div class="fit-meal-meta">${escapeHtml(exNames)}${(pl.exercises || []).length > 5 ? " ..." : ""}</div>
            <div class="btn-group" style="margin-top:auto;padding-top:4px;justify-content:flex-end;">
              ${pl.custom ? `<button type="button" class="btn btn-xs btn-ghost fit-plan-del" data-plid="${escapeHtml(pl.id)}">删</button>` : ""}
              <button type="button" class="btn btn-xs btn-soft fit-plan-start" data-plid="${escapeHtml(pl.id)}">加入列表</button>
              <button type="button" class="btn btn-xs btn-primary fit-plan-guided" data-plid="${escapeHtml(pl.id)}">▶ 沉浸跟练</button>
            </div>
          </div>
        `;
      }).join("");

      planBox.querySelectorAll(".fit-plan-guided").forEach((btn) => {
        btn.addEventListener("click", () => startPlanWithGuidedPlayer(btn.dataset.plid));
      });
      planBox.querySelectorAll(".fit-plan-start").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const pl = (dash.plans || []).find((x) => x.id === btn.dataset.plid);
          if (!pl) return;
          try {
            const res = await api("/api/fitness/workout", {
              method: "POST",
              body: JSON.stringify({
                action: "save",
                date: fitState.date,
                source: "plan",
                workout: {
                  title: pl.name,
                  kind: "strength",
                  duration_min: pl.duration_min || 25,
                  est_kcal: pl.est_kcal || 180,
                  exercises: JSON.parse(JSON.stringify(pl.exercises || [])),
                },
              }),
            });
            if (res.dashboard) renderFitnessDashboard(res.dashboard);
            toast(`已开启「${pl.name}」，完成每组后点 ✓ 自动倒计时休息！`);
            $("#fit-workouts-list")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          } catch (ex) { toast(ex.message); }
        });
      });
      planBox.querySelectorAll(".fit-plan-del").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("确定删除这套自定义课表吗？")) return;
          await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "delete_template", id: btn.dataset.plid }) });
          loadFitnessDashboard(fitState.date);
        });
      });
    }

    if (!wkBox) return;
    const list = dash.workouts || [];
    if ($("#fit-wk-today-meta")) {
      const s = dash.summary || {};
      $("#fit-wk-today-meta").textContent = list.length
        ? `今日 ${list.length} 次训练 · 已完成 ${s.done_sets}/${s.total_sets} 组 · 估算消耗 ${s.kcal_out} kcal${s.total_volume > 0 ? ` · 总容量 ${s.total_volume} kg` : ""}`
        : "还没有今日训练，点上方课表「一键开始跟练」或下方记录有氧即可开始";
    }
    if (!list.length) {
      wkBox.innerHTML = `<div class="ais-empty">今日尚未开始训练。小白建议先点上方「居家零器械 · 全身激活」，25 分钟即可完成全身打卡。</div>`;
      return;
    }

    wkBox.innerHTML = list.map((wk) => {
      const cardioHtml = (wk.cardio || []).length ? `
        <div class="fit-ex-block">
          <div class="fit-ex-head"><span class="fit-card-title" style="font-size:13px;">有氧 / 跟练项目</span></div>
          ${(wk.cardio || []).map((c) => `
            <div class="fit-meal-row">
              <div class="fit-meal-name">${escapeHtml(c.name)}</div>
              <span class="ais-gold-tag">${c.minutes} 分钟 · ${c.kcal || 0} kcal</span>
            </div>
          `).join("")}
        </div>
      ` : "";

      const lastMap = dash.last_exercise_map || {};
      const exHtml = (wk.exercises || []).map((ex, ei) => {
        const g = guides[ex.name] || (ex.cue ? { cue: ex.cue, breath: ex.breath || "" } : null);
        const pr = prs[ex.name];
        const prev = lastMap[ex.name];
        const prTxt = pr ? (pr.max_weight > 0 ? `PR ${pr.max_weight}kg` : `最多 ${pr.max_reps}次`) : "";
        const prevTxt = prev ? `上次 ${prev.weight > 0 ? `${prev.weight}kg×` : ""}${prev.reps}${ex.timed ? "秒" : "次"}` : "";
        const setsHtml = (ex.sets || []).map((s, si) => `
          <div class="fit-set-row" data-wkid="${escapeHtml(wk.id)}" data-ei="${ei}" data-si="${si}">
            <span class="fit-set-idx">第 ${si + 1} 组</span>
            <input type="number" step="0.5" min="0" class="field-input fit-set-inp fit-set-w" value="${s.weight || 0}" title="重量 kg（徒手为 0）" />
            <input type="number" step="1" min="0" class="field-input fit-set-inp fit-set-r" value="${s.reps || 0}" title="次数或秒数" />
            <button type="button" class="fit-set-chk ${s.done ? "done" : ""}">${s.done ? "✓ 完成" : "打勾"}</button>
          </div>
        `).join("");
        return `
          <div class="fit-ex-block">
            <div class="fit-ex-head">
              <div class="ais-card-left">
                <span class="fit-card-title" style="font-size:13px;">${escapeHtml(ex.name)}</span>
                <span class="ais-soft-tag">${escapeHtml(ex.group || "全身")}</span>
                ${prTxt ? `<span class="ais-soft-tag ok">${escapeHtml(prTxt)}</span>` : ""}
                ${prevTxt ? `<span class="fit-prev-hint">${escapeHtml(prevTxt)}</span>` : ""}
              </div>
              <div class="btn-group">
                ${g ? `<button type="button" class="btn btn-xs btn-soft fit-cue-btn" data-cue-target="cue_${escapeHtml(wk.id)}_${ei}">动作要领</button>` : ""}
                <button type="button" class="btn btn-xs btn-ghost fit-add-set-btn" data-wkid="${escapeHtml(wk.id)}" data-ei="${ei}">＋ 加一组</button>
              </div>
            </div>
            ${g ? `<div id="cue_${escapeHtml(wk.id)}_${ei}" class="fit-ex-cue hidden"><strong>要点：</strong>${escapeHtml(g.cue)}<br/><strong>呼吸：</strong>${escapeHtml(g.breath)}</div>` : ""}
            <div class="fit-set-row" style="margin-bottom:4px;opacity:0.55;font-size:10.5px;">
              <span style="text-align:center;">组次</span>
              <span style="text-align:center;">重量 (kg / 0徒手)</span>
              <span style="text-align:center;">次数 / 秒</span>
              <span style="text-align:center;">打卡</span>
            </div>
            ${setsHtml}
          </div>
        `;
      }).join("");

      return `
        <div class="fit-wk-card" data-wk-card="${escapeHtml(wk.id)}">
          <div class="fit-card-head" style="margin-bottom:4px;">
            <div>
              <div class="fit-card-title">${escapeHtml(wk.title || "居家训练")}</div>
              <div class="fit-card-sub">约 ${wk.duration_min || 0} 分钟 · 估算消耗 ${wk.est_kcal || 0} kcal</div>
            </div>
            <div class="btn-group">
              ${(wk.exercises || []).length ? `<button type="button" class="btn btn-xs btn-primary fit-wk-play" data-wkid="${escapeHtml(wk.id)}">▶ 跟练</button>` : ""}
              ${(wk.exercises || []).length ? `<button type="button" class="btn btn-xs btn-soft fit-wk-save-tpl" data-wkid="${escapeHtml(wk.id)}">存为课表</button>` : ""}
              <button type="button" class="btn btn-xs btn-ghost fit-wk-del" data-wkid="${escapeHtml(wk.id)}">删</button>
            </div>
          </div>
          ${exHtml}
          ${cardioHtml}
        </div>
      `;
    }).join("");

    const persistWorkoutMut = async (wkObj, triggerRestSec = 0, restTitle = "") => {
      try {
        const res = await api("/api/fitness/workout", {
          method: "POST",
          body: JSON.stringify({ action: "save", date: fitState.date, workout: wkObj }),
        });
        if (res.new_prs && res.new_prs.length) {
          toast(`突破个人最佳记录（PR）：${res.new_prs.join("、")}！`);
        }
        if (triggerRestSec > 0) startFitRestTimer(triggerRestSec, restTitle);
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { toast(ex.message); }
    };

    wkBox.querySelectorAll(".fit-cue-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const el = document.getElementById(b.dataset.cueTarget);
        if (el) el.classList.toggle("hidden");
      });
    });

    wkBox.querySelectorAll(".fit-set-chk").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = btn.closest(".fit-set-row");
        const wk = list.find((x) => x.id === row.dataset.wkid);
        if (!wk) return;
        const ei = Number(row.dataset.ei);
        const si = Number(row.dataset.si);
        const clone = JSON.parse(JSON.stringify(wk));
        const ex = clone.exercises[ei];
        const setObj = ex.sets[si];
        setObj.weight = parseFloat(row.querySelector(".fit-set-w").value || "0") || 0;
        setObj.reps = parseInt(row.querySelector(".fit-set-r").value || "0", 10) || 0;
        setObj.done = !setObj.done;
        persistWorkoutMut(clone, setObj.done ? (ex.rest_sec || 60) : 0, `${ex.name} · 组间休息`);
      });
    });

    wkBox.querySelectorAll(".fit-set-w, .fit-set-r").forEach((inp) => {
      inp.addEventListener("change", () => {
        const row = inp.closest(".fit-set-row");
        const wk = list.find((x) => x.id === row.dataset.wkid);
        if (!wk) return;
        const clone = JSON.parse(JSON.stringify(wk));
        const setObj = clone.exercises[Number(row.dataset.ei)].sets[Number(row.dataset.si)];
        setObj.weight = parseFloat(row.querySelector(".fit-set-w").value || "0") || 0;
        setObj.reps = parseInt(row.querySelector(".fit-set-r").value || "0", 10) || 0;
        persistWorkoutMut(clone, 0);
      });
    });

    wkBox.querySelectorAll(".fit-add-set-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (!wk) return;
        const clone = JSON.parse(JSON.stringify(wk));
        const ex = clone.exercises[Number(btn.dataset.ei)];
        const last = ex.sets[ex.sets.length - 1] || { weight: 0, reps: 12 };
        ex.sets.push({ weight: last.weight || 0, reps: last.reps || 12, done: false });
        persistWorkoutMut(clone, 0);
      });
    });

    wkBox.querySelectorAll(".fit-wk-play").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (wk) openFitGuidedPlayer(wk);
      });
    });

    wkBox.querySelectorAll(".fit-wk-save-tpl").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (!wk) return;
        const name = prompt("给这套自定义课表起个名字：", wk.title || "我的居家课表");
        if (!name || !name.trim()) return;
        try {
          await api("/api/fitness/workout", {
            method: "POST",
            body: JSON.stringify({ action: "save_template", plan: { name: name.trim(), duration_min: wk.duration_min, est_kcal: wk.est_kcal, exercises: wk.exercises } }),
          });
          toast(`已保存课表模板「${name.trim()}」`);
          loadFitnessDashboard(fitState.date);
        } catch (ex) { toast(ex.message); }
      });
    });

    wkBox.querySelectorAll(".fit-wk-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("确定删除这条训练记录吗？")) return;
        try {
          const res = await api("/api/fitness/workout", {
            method: "POST",
            body: JSON.stringify({ action: "delete", date: fitState.date, id: btn.dataset.wkid }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitnessCharts(dash) {
    const wtBox = $("#fit-weight-chart");
    const calBox = $("#fit-cal-chart");
    const trend = dash.trend || [];

    if (wtBox) {
      const pts = trend.map((t, i) => ({ i, ...t })).filter((t) => t.weight_kg !== null);
      const deltaEl = $("#fit-trend-wt-delta");
      if (pts.length >= 2 && deltaEl) {
        const diff = Math.round((pts[pts.length - 1].weight_kg - pts[0].weight_kg) * 10) / 10;
        deltaEl.textContent = `${diff > 0 ? "+" : ""}${diff} kg（${pts[0].label} → ${pts[pts.length - 1].label}）`;
      } else if (deltaEl) {
        deltaEl.textContent = pts.length === 1 ? `当前 ${pts[0].weight_kg} kg` : "记录 2 天起显示趋势";
      }
      if (!pts.length) {
        wtBox.innerHTML = `<div class="ais-empty" style="padding:24px;">还没有体重记录，在下方或「今日概览」登记一次体重即可生成趋势曲线。</div>`;
      } else {
        const W = 640, H = 180, padL = 42, padR = 16, padT = 18, padB = 26;
        const vals = pts.map((p) => p.weight_kg);
        const minV = Math.floor(Math.min(...vals) - 1);
        const maxV = Math.ceil(Math.max(...vals) + 1);
        const spanV = Math.max(2, maxV - minV);
        const xOf = (idx) => padL + (idx / Math.max(1, trend.length - 1)) * (W - padL - padR);
        const yOf = (v) => padT + ((maxV - v) / spanV) * (H - padT - padB);

        const rawPath = pts.map((p, k) => `${k === 0 ? "M" : "L"}${xOf(p.i).toFixed(1)},${yOf(p.weight_kg).toFixed(1)}`).join(" ");
        const maPts = pts.filter((p) => p.ma7 !== null);
        const maPath = maPts.map((p, k) => `${k === 0 ? "M" : "L"}${xOf(p.i).toFixed(1)},${yOf(p.ma7).toFixed(1)}`).join(" ");
        const gridLines = [0, 0.5, 1].map((r) => {
          const val = (maxV - spanV * r).toFixed(1);
          const y = (padT + (H - padT - padB) * r).toFixed(1);
          return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" fill="rgba(245,242,235,0.45)" font-size="10">${val}</text>`;
        }).join("");
        const circles = pts.map((p) => `<circle cx="${xOf(p.i).toFixed(1)}" cy="${yOf(p.weight_kg).toFixed(1)}" r="3.5" fill="#93c5fd"><title>${p.date}: ${p.weight_kg} kg</title></circle>`).join("");
        const xLabels = [0, 7, 14, 21, trend.length - 1].filter((i) => trend[i]).map((i) =>
          `<text x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="rgba(245,242,235,0.42)" font-size="10">${trend[i].label}</text>`
        ).join("");
        wtBox.innerHTML = `
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
            ${gridLines}
            <path d="${rawPath}" fill="none" stroke="rgba(147,197,253,0.45)" stroke-width="1.6"/>
            ${maPts.length >= 2 ? `<path d="${maPath}" fill="none" stroke="#d4b483" stroke-width="2.6" stroke-linecap="round"/>` : ""}
            ${circles}
            ${xLabels}
          </svg>
        `;
      }
    }

    if (calBox) {
      const slice = trend.slice(-14);
      const target = dash.targets?.calorie_target || 1950;
      const maxCal = Math.max(target * 1.25, ...slice.map((x) => x.kcal_in || 0), 1500);
      const W = 640, H = 180, padL = 44, padR = 14, padT = 18, padB = 26;
      const bw = (W - padL - padR) / Math.max(1, slice.length);
      const yOf = (v) => padT + ((maxCal - v) / maxCal) * (H - padT - padB);
      const tgtY = yOf(target).toFixed(1);
      const bars = slice.map((x, i) => {
        const cx = padL + i * bw + bw * 0.18;
        const w = Math.max(8, bw * 0.64);
        const h = Math.max(2, (H - padB) - yOf(x.kcal_in || 0));
        const y = (H - padB) - h;
        const fill = !x.kcal_in ? "rgba(255,255,255,0.06)"
          : (x.kcal_in > target * 1.1 ? "rgba(251,113,133,0.72)"
            : (x.kcal_in >= target * 0.78 ? "rgba(52,211,153,0.75)" : "rgba(212,180,131,0.72)"));
        const star = x.trained ? `<circle cx="${(cx + w / 2).toFixed(1)}" cy="${Math.max(8, y - 6).toFixed(1)}" r="3.2" fill="#f3dfb8"><title>${x.date} 已完成训练</title></circle>` : "";
        return `
          <rect x="${cx.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}"><title>${x.date}: ${x.kcal_in} kcal${x.trained ? " · 已训练" : ""}</title></rect>
          ${star}
          <text x="${(cx + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="rgba(245,242,235,0.44)" font-size="9.5">${x.label.slice(3)}</text>
        `;
      }).join("");
      calBox.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <line x1="${padL}" y1="${tgtY}" x2="${W - padR}" y2="${tgtY}" stroke="#d4b483" stroke-width="1.2" stroke-dasharray="4 4"/>
          <text x="${padL - 5}" y="${Number(tgtY) + 3}" text-anchor="end" fill="#f3dfb8" font-size="10">${target}</text>
          ${bars}
        </svg>
      `;
    }
  }

  function renderFitnessDashboard(dash) {
    fitState.dash = dash;
    fitState.date = dash.date || fitTodayISO();
    if ($("#fit-date-input")) $("#fit-date-input").value = fitState.date;

    const s = dash.summary || {};
    const t = dash.targets || {};
    const p = dash.profile || {};

    if ($("#fit-goal-pill")) $("#fit-goal-pill").textContent = t.goal_label || "减脂塑形";
    if ($("#fit-streak-badge")) $("#fit-streak-badge").textContent = `连续打卡 ${s.streak_days || 0} 天`;
    fillFitProfileForm(p, t);
    if (!p.onboarded && !fitState.profileOpenedOnce) {
      fitState.profileOpenedOnce = true;
      $("#fit-profile-card")?.classList.remove("hidden");
    }

    // Concentric 3-Ring Apple-Style Gauge (Calories / Exercise / Water)
    const C_CAL = 402.12, C_EX = 320.44, C_WA = 238.76;
    const calRatio = Math.min(1.15, (s.kcal_in || 0) / Math.max(1, t.calorie_target || 1950));
    const exRatio = Math.min(1, (s.exercise_min || 0) / Math.max(1, s.exercise_target_min || 25));
    const waRatio = Math.min(1, (s.water_ml || 0) / Math.max(1, s.water_target || 2200));
    const arc = $("#fit-ring-arc");
    if (arc) {
      arc.style.strokeDashoffset = String(Math.max(0, C_CAL * (1 - Math.min(1, calRatio))));
      arc.classList.toggle("over", (s.kcal_left || 0) < -100);
    }
    if ($("#fit-ring-ex")) $("#fit-ring-ex").style.strokeDashoffset = String(Math.max(0, C_EX * (1 - exRatio)));
    if ($("#fit-ring-water")) $("#fit-ring-water").style.strokeDashoffset = String(Math.max(0, C_WA * (1 - waRatio)));
    if ($("#fit-ring-ex-txt")) $("#fit-ring-ex-txt").textContent = `${s.exercise_min || 0}/${s.exercise_target_min || 25}分`;
    if ($("#fit-ring-wa-txt")) $("#fit-ring-wa-txt").textContent = `${Math.round(waRatio * 100)}%`;
    if ($("#fit-week-prog-pill")) $("#fit-week-prog-pill").textContent = `本周已练 ${s.week_trained_days || 0}/${p.weekly_days || 3} 天`;

    if ($("#fit-ring-lbl")) $("#fit-ring-lbl").textContent = (s.kcal_left || 0) >= 0 ? "剩余可吃" : "超出目标";
    if ($("#fit-ring-val")) $("#fit-ring-val").textContent = String(Math.abs(s.kcal_left || 0));
    if ($("#fit-stat-in")) $("#fit-stat-in").textContent = String(s.kcal_in || 0);
    if ($("#fit-stat-out")) $("#fit-stat-out").textContent = String(s.kcal_out || 0);
    if ($("#fit-stat-target")) $("#fit-stat-target").textContent = String(t.calorie_target || 1950);

    // Today's scheduled plan quick launch bar
    const todayPlan = (dash.plans || []).find((x) => x.id === dash.today_plan_id) || null;
    if ($("#fit-today-plan-name")) {
      $("#fit-today-plan-name").textContent = todayPlan ? todayPlan.name : "今日为休息恢复日（可轻度拉伸 10 分钟）";
    }
    if ($("#btn-fit-start-guided-today")) {
      $("#btn-fit-start-guided-today").textContent = todayPlan ? "▶ 沉浸语音跟练" : "▶ 15分钟体态拉伸";
      $("#btn-fit-start-guided-today").dataset.planId = todayPlan ? todayPlan.id : "home_posture_office";
    }

    const setMacro = (idTxt, idBar, val, tgt) => {
      if ($(idTxt)) $(idTxt).textContent = `${Math.round((val || 0) * 10) / 10} / ${tgt}g`;
      if ($(idBar)) $(idBar).style.width = `${Math.min(100, Math.round(((val || 0) / Math.max(1, tgt)) * 100))}%`;
    };
    setMacro("#fit-m-pro-txt", "#fit-m-pro-bar", s.protein, t.protein_g || 120);
    setMacro("#fit-m-carb-txt", "#fit-m-carb-bar", s.carbs, t.carbs_g || 200);
    setMacro("#fit-m-fat-txt", "#fit-m-fat-bar", s.fat, t.fat_g || 60);
    if ($("#fit-coach-tip")) $("#fit-coach-tip").textContent = s.coach_tip || "";

    if ($("#fit-water-txt")) $("#fit-water-txt").textContent = `${s.water_ml || 0} / ${s.water_target || 2200} ml`;
    if ($("#fit-water-bar")) $("#fit-water-bar").style.width = `${Math.min(100, Math.round(((s.water_ml || 0) / Math.max(1, s.water_target || 2200)) * 100))}%`;
    if ($("#fit-quick-wk-badge")) {
      $("#fit-quick-wk-badge").textContent = s.workout_count ? `今日已练 ${s.workout_count} 次` : "今日未训练";
      $("#fit-quick-wk-badge").className = `ais-soft-tag ${s.workout_count ? "ok" : ""}`;
    }
    const lb = dash.latest_body;
    if ($("#fit-latest-wt-txt")) {
      $("#fit-latest-wt-txt").textContent = lb ? `最近记录：${lb.weight_kg} kg（${lb.date}）` : "尚未记录体重";
    }
    if (dash.body_today) {
      if ($("#fit-b-wt")) $("#fit-b-wt").value = dash.body_today.weight_kg ?? "";
      if ($("#fit-b-fat")) $("#fit-b-fat").value = dash.body_today.body_fat ?? "";
      if ($("#fit-b-waist")) $("#fit-b-waist").value = dash.body_today.waist_cm ?? "";
      if ($("#fit-b-note")) $("#fit-b-note").value = dash.body_today.note ?? "";
    }

    const prBox = $("#fit-pr-list");
    if (prBox) {
      const entries = Object.entries(dash.prs || {});
      prBox.innerHTML = entries.length ? entries.map(([name, pr]) => `
        <div class="fit-pr-row">
          <span>${escapeHtml(name)}</span>
          <span class="ais-gold-tag">${pr.max_weight > 0 ? `${pr.max_weight}kg · 估1RM ${pr.best_e1rm}kg` : `单组最高 ${pr.max_reps} 次`}</span>
        </div>
      `).join("") : `<div class="muted-text" style="font-size:12px;">完成力量训练打卡后，这里会自动点亮你的每个动作历史最佳记录。</div>`;
    }

    if (dash.reminders) {
      if ($("#fit-rem-daily")) $("#fit-rem-daily").checked = !!dash.reminders.daily_check;
      if ($("#fit-rem-weekly")) $("#fit-rem-weekly").checked = !!dash.reminders.weekly_review;
    }

    renderFitnessFoodLib();
    renderFitnessMeals(dash);
    renderFitnessWorkouts(dash);
    renderFitFasting(dash);
    renderFitCombosAndDist(dash);
    renderFitWeekSchedule(dash);
    renderFitExLib();
    renderFitMuscleMap(dash);
    renderFitCalendarAndBadges(dash);
    if (fitState.tab === "trend") renderFitnessCharts(dash);
  }

  async function loadFitnessDashboard(dateStr = "") {
    try {
      const target = dateStr || fitState.date || fitTodayISO();
      const dash = await api(`/api/fitness/dashboard?date=${encodeURIComponent(target)}`);
      renderFitnessDashboard(dash);
    } catch (ex) { toast(`加载健身数据失败：${ex.message}`); }
  }

  $$("#fit-tabs .lt-tab").forEach((b) => b.addEventListener("click", () => switchFitTab(b.dataset.fitTab)));
  $("#btn-fit-go-workout")?.addEventListener("click", () => switchFitTab("workout"));
  $("#btn-fit-prev-day")?.addEventListener("click", () => loadFitnessDashboard(fitShiftDate(fitState.date, -1)));
  $("#btn-fit-next-day")?.addEventListener("click", () => loadFitnessDashboard(fitShiftDate(fitState.date, 1)));
  $("#btn-fit-today")?.addEventListener("click", () => loadFitnessDashboard(fitTodayISO()));
  $("#fit-date-input")?.addEventListener("change", (e) => { if (e.target.value) loadFitnessDashboard(e.target.value); });
  $("#btn-fit-export")?.addEventListener("click", () => window.open("/api/fitness/export", "_blank"));

  const toggleFitProfile = () => $("#fit-profile-card")?.classList.toggle("hidden");
  $("#btn-fit-profile-toggle")?.addEventListener("click", toggleFitProfile);
  $("#fit-goal-pill")?.addEventListener("click", toggleFitProfile);
  $("#btn-fit-profile-close")?.addEventListener("click", () => $("#fit-profile-card")?.classList.add("hidden"));
  $("#fit-p-custom")?.addEventListener("change", (e) => $("#fit-p-custom-row")?.classList.toggle("hidden", !e.target.checked));
  $("#fit-profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/fitness/profile", {
        method: "POST",
        body: JSON.stringify({
          date: fitState.date,
          gender: $("#fit-p-gender").value,
          age: $("#fit-p-age").value,
          height_cm: $("#fit-p-height").value,
          weight_kg: $("#fit-p-weight").value,
          goal: $("#fit-p-goal").value,
          activity: $("#fit-p-activity").value,
          weekly_days: $("#fit-p-days").value,
          custom_targets: $("#fit-p-custom").checked,
          calorie_target: $("#fit-p-cal").value,
          protein_g: $("#fit-p-pro").value,
          carbs_g: $("#fit-p-carb").value,
          fat_g: $("#fit-p-fat").value,
          water_ml: $("#fit-p-water").value,
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      $("#fit-profile-card")?.classList.add("hidden");
      toast("身体档案与每日目标已更新");
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-fit-manual-rest")?.addEventListener("click", () => startFitRestTimer(60, "手动组间休息"));
  $("#btn-fit-rest-stop")?.addEventListener("click", stopFitRestTimer);
  $$("[data-rest-add]").forEach((b) => b.addEventListener("click", () => {
    if (!fitState.restEndAt) return;
    const add = Number(b.dataset.restAdd || 15);
    fitState.restEndAt += add * 1000;
    fitState.restTotalSec += add;
  }));
  $$("[data-rest-set]").forEach((b) => b.addEventListener("click", () => startFitRestTimer(Number(b.dataset.restSet || 60), "组间休息倒计时")));

  $$("[data-water-delta]").forEach((b) => {
    b.addEventListener("click", async () => {
      try {
        const res = await api("/api/fitness/body", {
          method: "POST",
          body: JSON.stringify({ action: "water", date: fitState.date, delta_ml: Number(b.dataset.waterDelta || 250) }),
        });
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { toast(ex.message); }
    });
  });
  $("#btn-fit-quick-weight")?.addEventListener("click", async () => {
    const wt = parseFloat($("#fit-quick-weight")?.value || "");
    if (!wt || wt < 30) { toast("请输入有效的体重数值"); return; }
    try {
      const res = await api("/api/fitness/body", {
        method: "POST",
        body: JSON.stringify({ action: "body", date: fitState.date, weight_kg: wt }),
      });
      $("#fit-quick-weight").value = "";
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已记录今日体重 ${wt} kg`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-body-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/fitness/body", {
        method: "POST",
        body: JSON.stringify({
          action: "body",
          date: fitState.date,
          weight_kg: $("#fit-b-wt").value,
          body_fat: $("#fit-b-fat").value,
          waist_cm: $("#fit-b-waist").value,
          note: $("#fit-b-note").value.trim(),
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast("体测记录已保存");
    } catch (ex) { toast(ex.message); }
  });

  $$("#fit-meal-type-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.mealType = b.dataset.mtype || "lunch";
      $$("#fit-meal-type-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  $$("#fit-food-cats .ais-preset-chip").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.foodCat = b.dataset.fcat || "全部";
      $$("#fit-food-cats .ais-preset-chip").forEach((x) => x.classList.toggle("active", x === b));
      renderFitnessFoodLib();
    });
  });
  $("#fit-food-search")?.addEventListener("input", renderFitnessFoodLib);
  $("#fit-food-mult")?.addEventListener("change", renderFitnessFoodLib);
  $("#btn-fit-toggle-foodlib")?.addEventListener("click", () => $("#fit-foodlib-box")?.classList.toggle("hidden"));
  $("#btn-fit-toggle-manual-meal")?.addEventListener("click", () => {
    const f = $("#fit-manual-meal-form");
    if (!f) return;
    if (f.classList.contains("hidden")) {
      if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
      if ($("#fit-mm-title")) $("#fit-mm-title").textContent = "手动添加饮食条目";
      if ($("#btn-fit-mm-submit")) $("#btn-fit-mm-submit").textContent = "添加到当前餐次";
      f.reset();
      $("#fit-mm-portion").value = "1份";
    }
    f.classList.toggle("hidden");
  });
  $("#btn-fit-mm-cancel")?.addEventListener("click", () => {
    if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
    $("#fit-manual-meal-form")?.classList.add("hidden");
  });
  $("#btn-fit-copy-yest")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/fitness/meal", {
        method: "POST",
        body: JSON.stringify({ action: "copy_yesterday", date: fitState.date, meal_type: fitState.mealType }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已复制昨日同餐 ${res.added?.length || 0} 项`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-manual-meal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = ($("#fit-mm-id")?.value || "").trim();
    const item = {
      meal_type: fitState.mealType,
      name: $("#fit-mm-name").value.trim(),
      portion: $("#fit-mm-portion").value.trim() || "1份",
      kcal: parseFloat($("#fit-mm-kcal").value || "0") || 0,
      protein: parseFloat($("#fit-mm-pro").value || "0") || 0,
      carbs: parseFloat($("#fit-mm-carb").value || "0") || 0,
      fat: parseFloat($("#fit-mm-fat").value || "0") || 0,
    };
    try {
      let res;
      if (editId) {
        res = await api("/api/fitness/meal", {
          method: "POST",
          body: JSON.stringify({ action: "update", date: fitState.date, id: editId, ...item }),
        });
      } else {
        res = await api("/api/fitness/meal", {
          method: "POST",
          body: JSON.stringify({ action: "add", date: fitState.date, items: [item] }),
        });
      }
      if ($("#fit-mm-fav")?.checked) {
        await api("/api/fitness/meal", { method: "POST", body: JSON.stringify({ action: "save_food", food: { ...item, unit: item.portion } }) }).catch(() => {});
      }
      if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
      $("#fit-manual-meal-form").reset();
      $("#fit-mm-portion").value = "1份";
      $("#fit-manual-meal-form").classList.add("hidden");
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(editId ? `已更新「${item.name}」` : `已记录「${item.name}」`);
    } catch (ex) { toast(ex.message); }
  });

  $("#fit-cardio-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cname = $("#fit-cd-name").value;
    const mins = parseInt($("#fit-cd-min").value || "20", 10) || 20;
    try {
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          date: fitState.date,
          workout: { title: `${cname} ${mins}分钟`, kind: "cardio", duration_min: mins, cardio: [{ name: cname, minutes: mins }] },
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已记录有氧：${cname} ${mins} 分钟`);
    } catch (ex) { toast(ex.message); }
  });

  $("#fit-custom-ex-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ename = $("#fit-ex-name").value.trim();
    const w = parseFloat($("#fit-ex-weight").value || "0") || 0;
    const r = parseInt($("#fit-ex-reps").value || "12", 10) || 12;
    const cnt = Math.max(1, Math.min(12, parseInt($("#fit-ex-sets").value || "3", 10) || 3));
    const sets = Array.from({ length: cnt }, () => ({ weight: w, reps: r, done: false }));
    try {
      const curWks = fitState.dash?.workouts || [];
      const targetWk = curWks.find((x) => x.kind !== "cardio");
      let payloadWk;
      if (targetWk) {
        payloadWk = JSON.parse(JSON.stringify(targetWk));
        payloadWk.exercises = payloadWk.exercises || [];
        payloadWk.exercises.push({ name: ename, rest_sec: 60, sets });
      } else {
        payloadWk = { title: "居家自由力量训练", kind: "strength", exercises: [{ name: ename, rest_sec: 60, sets }] };
      }
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({ action: "save", date: fitState.date, workout: payloadWk }),
      });
      $("#fit-ex-name").value = "";
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已加入「${ename}」(${cnt} 组 × ${r})`);
    } catch (ex) { toast(ex.message); }
  });

  $$("#fit-ai-hint-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.aiHint = b.dataset.fhint || "auto";
      $$("#fit-ai-hint-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  $("#btn-fit-photo")?.addEventListener("click", () => $("#fit-photo-input")?.click());
  $("#btn-fit-photo-clear")?.addEventListener("click", () => {
    fitState.photoDataUrl = "";
    if ($("#fit-photo-input")) $("#fit-photo-input").value = "";
    $("#fit-photo-preview-bar")?.classList.add("hidden");
  });
  $("#fit-photo-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl, w, h } = await compressMealPhoto(file);
      fitState.photoDataUrl = dataUrl;
      if ($("#fit-photo-thumb")) $("#fit-photo-thumb").src = dataUrl;
      if ($("#fit-photo-meta")) $("#fit-photo-meta").textContent = `已压缩至 ${w}×${h}（约 ${Math.round((dataUrl.length * 0.75) / 1024)} KB），点击「AI 智能识别并入库」预览营养估算`;
      $("#fit-photo-preview-bar")?.classList.remove("hidden");
    } catch (ex) { toast(ex.message); }
  });

  function renderFitAiConfirmBox(parsed) {
    const box = $("#fit-ai-result");
    if (!box) return;
    fitState.pendingParsed = parsed;
    box.classList.remove("hidden");
    if (parsed.kind === "meal") {
      const items = parsed.items || [];
      const sumK = Math.round(items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
      const sumP = Math.round(items.reduce((a, x) => a + (Number(x.protein) || 0), 0) * 10) / 10;
      const groups = new Map();
      items.forEach((item, index) => {
        const key = item.meal_type || parsed.meal_type || "lunch";
        item.meal_type = key;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(`
          <div class="fit-preview-item">
            <div><strong>${escapeHtml(item.name)}</strong> <span class="fit-dim">${escapeHtml(item.portion || "")}</span>
              <div class="fit-meal-meta">${Math.round(item.kcal || 0)} kcal · 蛋白 ${Number(item.protein) || 0}g · 碳水 ${Number(item.carbs) || 0}g · 脂肪 ${Number(item.fat) || 0}g</div>
            </div>
            <select class="fit-mini-sel" data-fit-meal-index="${index}" aria-label="${escapeHtml(item.name)}的餐次">
              ${fitMealLabels.map(([type, title]) => `<option value="${type}" ${type === key ? "selected" : ""}>${title}</option>`).join("")}
            </select>
          </div>`);
      });
      box.innerHTML = `
        <div class="fit-card-head" style="margin-bottom:6px;">
          <div class="fit-card-title">识别到 ${items.length} 项饮食（共 ${sumK} kcal · 蛋白 ${sumP}g）</div>
        </div>
        ${fitMealLabels.filter(([key]) => groups.has(key)).map(([key, title]) => `
          <div class="fit-meal-group"><div class="fit-card-title">${title}</div>${groups.get(key).join("")}</div>
        `).join("")}
        ${parsed.coach_note ? `<div class="fit-coach-tip" style="margin-top:8px;">${escapeHtml(parsed.coach_note)}</div>` : ""}
        <div class="ais-form-actions" style="margin-top:10px;">
          <button type="button" id="btn-fit-ai-discard" class="btn btn-xs btn-ghost">放弃</button>
          <button type="button" id="btn-fit-ai-confirm" class="btn btn-xs btn-primary">确认记入饮食</button>
        </div>
      `;
      box.querySelectorAll("[data-fit-meal-index]").forEach((select) => {
        select.onchange = () => {
          const index = Number(select.dataset.fitMealIndex);
          items[index].meal_type = select.value;
          renderFitAiConfirmBox(parsed);
          box.querySelector(`[data-fit-meal-index="${index}"]`)?.focus();
        };
      });
    } else {
      const exs = parsed.exercises || [];
      const cds = parsed.cardio || [];
      box.innerHTML = `
        <div class="fit-card-title" style="margin-bottom:6px;">识别到训练：${escapeHtml(parsed.title || "居家训练")}（约 ${parsed.duration_min || 20} 分钟 · ${parsed.est_kcal || 150} kcal）</div>
        ${exs.map((e) => `<div class="fit-preview-item"><span><strong>${escapeHtml(e.name)}</strong></span><span class="ais-soft-tag">${(e.sets || []).length} 组</span></div>`).join("")}
        ${cds.map((c) => `<div class="fit-preview-item"><span><strong>${escapeHtml(c.name)}</strong></span><span class="ais-soft-tag">${c.minutes || 15} 分钟</span></div>`).join("")}
        ${parsed.coach_note ? `<div class="fit-coach-tip" style="margin-top:8px;">${escapeHtml(parsed.coach_note)}</div>` : ""}
        <div class="ais-form-actions" style="margin-top:10px;">
          <button type="button" id="btn-fit-ai-discard" class="btn btn-xs btn-ghost">放弃</button>
          <button type="button" id="btn-fit-ai-confirm" class="btn btn-xs btn-primary">确认记入今日训练</button>
        </div>
      `;
    }
    $("#btn-fit-ai-discard")?.addEventListener("click", () => {
      fitState.pendingParsed = null;
      box.classList.add("hidden");
    });
    $("#btn-fit-ai-confirm")?.addEventListener("click", async () => {
      const p = fitState.pendingParsed;
      if (!p) return;
      const controls = box.querySelectorAll("button, select");
      controls.forEach((control) => { control.disabled = true; });
      try {
        let res;
        if (p.kind === "meal") {
          const items = p.items;
          res = await api("/api/fitness/meal", { method: "POST", body: JSON.stringify({ action: "add", date: fitState.date, items, source: fitState.photoDataUrl ? "ai_photo" : "ai_text" }) });
          toast(`已入库 ${items.length} 项饮食`);
        } else {
          res = await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "save", date: fitState.date, workout: p, source: "ai_text" }) });
          toast(`已入库训练「${p.title || "居家训练"}」`);
        }
        fitState.pendingParsed = null;
        fitState.photoDataUrl = "";
        if ($("#fit-photo-input")) $("#fit-photo-input").value = "";
        $("#fit-photo-preview-bar")?.classList.add("hidden");
        if ($("#fit-ai-input")) $("#fit-ai-input").value = "";
        box.classList.add("hidden");
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { controls.forEach((control) => { control.disabled = false; }); toast(ex.message); }
    });
  }

  $("#btn-fit-ai-parse")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const text = ($("#fit-ai-input")?.value || "").trim();
    if (!text && !fitState.photoDataUrl) { toast("请先输入饮食/训练内容或选择一张餐食照片"); return; }
    btn.disabled = true;
    btn.textContent = fitState.photoDataUrl ? "识图中..." : "解析中...";
    try {
      const res = await api("/api/fitness/ai-parse", {
        method: "POST",
        body: JSON.stringify({
          text,
          image: fitState.photoDataUrl,
          hint: fitState.aiHint,
          date: fitState.date,
          auto_save: false,
        }),
      });
      if (res.parsed) renderFitAiConfirmBox(res.parsed);
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "AI 智能识别并入库"; }
  });

  $("#btn-fit-next-meal")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#fit-ai-result");
    btn.disabled = true;
    btn.textContent = "思考搭配中...";
    try {
      const res = await api("/api/fitness/ai-suggest", { method: "POST", body: JSON.stringify({ date: fitState.date }) });
      if (box) {
        box.classList.remove("hidden");
        box.innerHTML = `<div class="fit-card-title" style="margin-bottom:6px;">下一顿推荐搭配（基于今日剩余热量与蛋白缺口）</div><div>${renderSimpleMd(res.suggestion || "")}</div>`;
      }
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "下顿吃什么？"; }
  });

  $("#btn-fit-ai-review")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#fit-review-box");
    btn.disabled = true;
    btn.textContent = "生成复盘中...";
    try {
      const res = await api("/api/fitness/ai-review", { method: "POST", body: JSON.stringify({ days: 7 }) });
      if (box) {
        box.classList.remove("hidden");
        box.innerHTML = renderSimpleMd(res.review || "");
      }
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "生成近 7 天 AI 复盘"; }
  });

  const bindFitReminder = (elId, kind, label) => {
    $(elId)?.addEventListener("change", async (e) => {
      try {
        await api("/api/fitness/reminders", { method: "POST", body: JSON.stringify({ kind, enabled: e.target.checked }) });
        toast(e.target.checked ? `已开启「${label}」` : `已关闭「${label}」`);
      } catch (ex) { toast(ex.message); e.target.checked = !e.target.checked; }
    });
  };
  bindFitReminder("#fit-rem-daily", "daily_check", "每日晚间营养与打卡提醒");
  bindFitReminder("#fit-rem-weekly", "weekly_review", "每周日 AI 健身周报");

  // --- v2 Flagship Features: 16:8 Fasting / Meal Combos / Weekly Schedule / ExLib / Muscle Heatmap / Guided Player ---
  let fitFastTimerHandle = null;
  let fitExCat = "全部";

  function renderFitFasting(dash) {
    const f = dash?.fasting || { active: false, start_ts: 0, plan_hours: 16, completed_count: 0 };
    if ($("#fit-fast-plan")) $("#fit-fast-plan").value = String(f.plan_hours || 16);
    const btn = $("#btn-fit-fast-toggle");
    if (btn) btn.textContent = f.active ? "结束本次断食" : "开始断食";
    if (fitFastTimerHandle) { clearInterval(fitFastTimerHandle); fitFastTimerHandle = null; }
    const updateClock = () => {
      const clk = $("#fit-fast-clock"), stg = $("#fit-fast-stage"), bar = $("#fit-fast-bar"), sub = $("#fit-fast-sub");
      if (!f.active || !f.start_ts) {
        if (clk) clk.textContent = "未开始";
        if (stg) { stg.textContent = `已完成 ${f.completed_count || 0} 次`; stg.className = "ais-soft-tag"; }
        if (bar) bar.style.width = "0%";
        if (sub) sub.textContent = "晚饭后点击开始，自动追踪燃脂生理阶段";
        return;
      }
      const elapsedSec = Math.max(0, Math.floor(Date.now() / 1000) - Number(f.start_ts));
      const targetSec = (Number(f.plan_hours) || 16) * 3600;
      const h = Math.floor(elapsedSec / 3600);
      const m = Math.floor((elapsedSec % 3600) / 60);
      const s = elapsedSec % 60;
      if (clk) clk.textContent = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
      const pct = Math.min(100, Math.round((elapsedSec / Math.max(1, targetSec)) * 100));
      if (bar) bar.style.width = `${pct}%`;
      const hrs = elapsedSec / 3600;
      let phase = "消化吸收期", cls = "ais-soft-tag";
      if (hrs >= 16) { phase = "深度燃脂 · 达标"; cls = "ais-soft-tag ok"; }
      else if (hrs >= 12) { phase = "燃脂启动期"; cls = "ais-gold-tag"; }
      else if (hrs >= 4) { phase = "血糖平稳回落"; cls = "ais-soft-tag"; }
      if (stg) { stg.textContent = phase; stg.className = cls; }
      const endDt = new Date((Number(f.start_ts) + targetSec) * 1000);
      const endStr = `${String(endDt.getHours()).padStart(2, "0")}:${String(endDt.getMinutes()).padStart(2, "0")}`;
      if (sub) sub.textContent = hrs >= (f.plan_hours || 16) ? "已达成断食目标！可以开启健康第一餐" : `预计 ${endStr} 开餐（已完成 ${pct}%）`;
    };
    updateClock();
    if (f.active && f.start_ts) fitFastTimerHandle = setInterval(updateClock, 1000);
  }

  $("#btn-fit-fast-toggle")?.addEventListener("click", async () => {
    const f = fitState.dash?.fasting || {};
    const planH = parseInt($("#fit-fast-plan")?.value || "16", 10) || 16;
    try {
      const res = await api("/api/fitness/fasting", {
        method: "POST",
        body: JSON.stringify({ action: f.active ? "stop" : "start", plan_hours: planH, date: fitState.date }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(f.active ? "已结束本次轻断食" : `已开启 ${planH}:${24 - planH} 轻断食计时`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-fast-plan")?.addEventListener("change", async (e) => {
    try {
      const res = await api("/api/fitness/fasting", {
        method: "POST",
        body: JSON.stringify({ action: "plan", plan_hours: parseInt(e.target.value, 10) || 16, date: fitState.date }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
    } catch {}
  });

  function renderFitCombosAndDist(dash) {
    const cBox = $("#fit-combos-row");
    if (cBox) {
      cBox.innerHTML = (dash.meal_combos || []).map((cb) => {
        const sumK = Math.round((cb.items || []).reduce((a, x) => a + (x.kcal || 0), 0));
        const sumP = Math.round((cb.items || []).reduce((a, x) => a + (x.protein || 0), 0));
        return `
          <button type="button" class="fit-combo-card" data-cid="${escapeHtml(cb.id)}">
            <div class="fit-food-tile-name"><span>${escapeHtml(cb.name)}</span><span style="color:#f3dfb8;">${sumK} kcal</span></div>
            <div class="fit-food-tile-sub">${escapeHtml(cb.desc)} · 蛋白 ${sumP}g</div>
          </button>
        `;
      }).join("");
      cBox.querySelectorAll(".fit-combo-card").forEach((b) => {
        b.addEventListener("click", async () => {
          const cb = (dash.meal_combos || []).find((x) => x.id === b.dataset.cid);
          if (!cb) return;
          const items = (cb.items || []).map((x) => ({ ...x, meal_type: cb.meal_type || fitState.mealType }));
          try {
            const res = await api("/api/fitness/meal", {
              method: "POST",
              body: JSON.stringify({ action: "add", date: fitState.date, items, source: "combo" }),
            });
            if (res.dashboard) renderFitnessDashboard(res.dashboard);
            toast(`已一键记入「${cb.name}」`);
          } catch (ex) { toast(ex.message); }
        });
      });
    }

    const dBar = $("#fit-meal-dist-bar"), dLeg = $("#fit-meal-dist-legend");
    if (dBar && dLeg) {
      const md = dash.summary?.meal_dist || {};
      const total = Math.max(1, (md.breakfast || 0) + (md.lunch || 0) + (md.dinner || 0) + (md.snack || 0));
      const parts = [
        ["bf", "早餐", md.breakfast || 0],
        ["lu", "午餐", md.lunch || 0],
        ["di", "晚餐", md.dinner || 0],
        ["sn", "加餐", md.snack || 0],
      ];
      dBar.innerHTML = parts.map(([cls, _, v]) => v > 0 ? `<div class="fit-dist-seg ${cls}" style="width:${(v / total) * 100}%"></div>` : "").join("");
      dLeg.innerHTML = parts.map(([_, lbl, v]) => `<span>${lbl} <b>${v}</b> kcal (${Math.round((v / total) * 100)}%)</span>`).join("");
    }
  }

  function renderFitWeekSchedule(dash) {
    const box = $("#fit-week-sched-grid");
    if (!box) return;
    const wdNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    const sched = dash.week_schedule || {};
    const plans = dash.plans || [];
    const curWd = Number(dash.weekday ?? 0);
    box.innerHTML = wdNames.map((nm, i) => {
      const pid = sched[String(i)] || "";
      const pl = plans.find((x) => x.id === pid);
      const shortName = pl ? pl.name.replace(/^居家[^·]*·\s*/, "").slice(0, 12) : "休息恢复";
      return `
        <button type="button" class="fit-wd-card ${i === curWd ? "is-today" : ""}" data-wd="${i}" title="点击切换${nm}训练安排">
          <div class="fit-wd-day">${nm}${i === curWd ? " · 今" : ""}</div>
          <div class="fit-wd-plan ${pl ? "" : "rest"}">${escapeHtml(shortName)}</div>
        </button>
      `;
    }).join("");
    box.querySelectorAll(".fit-wd-card").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wd = String(btn.dataset.wd);
        const ids = ["", ...plans.map((p) => p.id)];
        const curIdx = Math.max(0, ids.indexOf(sched[wd] || ""));
        const nextId = ids[(curIdx + 1) % ids.length];
        const nextPlan = plans.find((p) => p.id === nextId);
        try {
          const res = await api("/api/fitness/schedule", {
            method: "POST",
            body: JSON.stringify({ schedule: { [wd]: nextId }, date: fitState.date }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`${wdNames[Number(wd)]}已设为：${nextPlan ? nextPlan.name : "休息恢复日"}`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitExLib() {
    const box = $("#fit-exlib-grid");
    const guides = fitState.dash?.exercise_guides || {};
    if (!box) return;
    const q = ($("#fit-ex-search")?.value || "").trim().toLowerCase();
    const items = Object.entries(guides).filter(([name, g]) => {
      if (fitExCat !== "全部" && g.group !== fitExCat) return false;
      if (q && !`${name} ${g.group} ${g.equip || ""} ${g.cue || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    box.innerHTML = items.map(([name, g]) => `
      <div class="fit-exlib-item">
        <div class="fit-card-head" style="margin:0;">
          <div class="ais-card-left">
            <strong style="font-size:12.5px;color:#faf6ee;">${escapeHtml(name)}</strong>
            <span class="ais-soft-tag">${escapeHtml(g.group)}</span>
            <span class="ais-soft-tag">${escapeHtml(g.equip || "徒手")}</span>
          </div>
          <button type="button" class="btn btn-xs btn-soft fit-exlib-add" data-exname="${escapeHtml(name)}">＋ 加入</button>
        </div>
        <div class="fit-card-sub" style="margin:0;">${escapeHtml(g.cue)}</div>
        <div class="fit-prev-hint">呼吸：${escapeHtml(g.breath)}</div>
      </div>
    `).join("") || `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:12px;">没有匹配的动作</div>`;

    box.querySelectorAll(".fit-exlib-add").forEach((b) => {
      b.addEventListener("click", async () => {
        const ename = b.dataset.exname;
        const g = guides[ename] || {};
        const defaultReps = g.timed ? 30 : 12;
        const sets = Array.from({ length: g.timed ? 2 : 3 }, () => ({ weight: 0, reps: defaultReps, done: false }));
        const curWks = fitState.dash?.workouts || [];
        const targetWk = curWks.find((x) => x.kind !== "cardio");
        let payloadWk;
        if (targetWk) {
          payloadWk = JSON.parse(JSON.stringify(targetWk));
          payloadWk.exercises = payloadWk.exercises || [];
          payloadWk.exercises.push({ name: ename, group: g.group || "全身", rest_sec: g.timed ? 30 : 60, timed: !!g.timed, sets });
        } else {
          payloadWk = { title: "居家自由训练", kind: "strength", exercises: [{ name: ename, group: g.group || "全身", rest_sec: g.timed ? 30 : 60, timed: !!g.timed, sets }] };
        }
        try {
          const res = await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "save", date: fitState.date, workout: payloadWk }) });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`已将「${ename}」加入今日训练`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  $("#btn-fit-toggle-exlib")?.addEventListener("click", () => $("#fit-exlib-box")?.classList.toggle("hidden"));
  $$("#fit-ex-cats .ais-preset-chip").forEach((b) => {
    b.addEventListener("click", () => {
      fitExCat = b.dataset.ecat || "全部";
      $$("#fit-ex-cats .ais-preset-chip").forEach((x) => x.classList.toggle("active", x === b));
      renderFitExLib();
    });
  });
  $("#fit-ex-search")?.addEventListener("input", renderFitExLib);

  $("#btn-fit-toggle-ai-plan")?.addEventListener("click", () => $("#fit-ai-plan-form")?.classList.toggle("hidden"));
  $("#btn-fit-ai-plan-close")?.addEventListener("click", () => $("#fit-ai-plan-form")?.classList.add("hidden"));
  $("#fit-ai-plan-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#btn-fit-ai-plan-go");
    if (btn) { btn.disabled = true; btn.textContent = "AI 定制中..."; }
    try {
      const res = await api("/api/fitness/ai-plan", {
        method: "POST",
        body: JSON.stringify({
          equipment: $("#fit-ap-equip").value,
          minutes: parseInt($("#fit-ap-min").value, 10) || 25,
          focus: $("#fit-ap-focus").value,
          note: $("#fit-ap-note").value.trim(),
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      $("#fit-ai-plan-form")?.classList.add("hidden");
      toast(`专属课表「${res.plan?.name || "AI 定制课表"}」已生成并保存！可直接点 ▶ 沉浸跟练`);
    } catch (ex) { toast(`生成课表失败：${ex.message}`); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "生成并保存专属课表"; } }
  });

  function renderFitMuscleMap(dash) {
    const box = $("#fit-muscle-map");
    if (!box) return;
    const h = dash.muscle_heat || {};
    const fillFor = (sets) => {
      if (!sets) return "rgba(255,255,255,0.08)";
      if (sets <= 3) return "rgba(212,180,131,0.34)";
      if (sets <= 7) return "rgba(212,180,131,0.62)";
      return "rgba(243,210,138,0.92)";
    };
    const fChest = fillFor(h["胸部"] || 0);
    const fShould = fillFor(h["肩部"] || 0);
    const fArm = fillFor(h["手臂"] || 0);
    const fCore = fillFor(h["核心"] || 0);
    const fLeg = fillFor(h["下肢"] || 0);
    const fBack = fillFor(h["背部"] || 0);
    const fGlute = fillFor(h["臀腿"] || 0);

    const frontSvg = `
      <svg class="fit-body-svg" viewBox="0 0 110 220" aria-label="正面肌群热力图">
        <text x="55" y="13" text-anchor="middle" fill="rgba(245,242,235,0.45)" font-size="10">正面</text>
        <circle cx="55" cy="31" r="12" fill="rgba(255,255,255,0.1)"/>
        <rect x="26" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="70" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="40" y="50" width="30" height="22" rx="7" fill="${fChest}"><title>胸部：${h["胸部"] || 0}组</title></rect>
        <rect x="23" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="76" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="41" y="75" width="28" height="38" rx="6" fill="${fCore}"><title>核心：${h["核心"] || 0}组</title></rect>
        <rect x="38" y="117" width="15" height="52" rx="7" fill="${fLeg}"><title>下肢：${h["下肢"] || 0}组</title></rect>
        <rect x="57" y="117" width="15" height="52" rx="7" fill="${fLeg}"><title>下肢：${h["下肢"] || 0}组</title></rect>
        <rect x="40" y="172" width="12" height="36" rx="5" fill="${fLeg}" opacity="0.65"/>
        <rect x="58" y="172" width="12" height="36" rx="5" fill="${fLeg}" opacity="0.65"/>
      </svg>`;
    const backSvg = `
      <svg class="fit-body-svg" viewBox="0 0 110 220" aria-label="背面肌群热力图">
        <text x="55" y="13" text-anchor="middle" fill="rgba(245,242,235,0.45)" font-size="10">背面</text>
        <circle cx="55" cy="31" r="12" fill="rgba(255,255,255,0.1)"/>
        <rect x="26" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="70" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <path d="M39 50 H71 L67 104 H43 Z" fill="${fBack}"><title>背部：${h["背部"] || 0}组</title></path>
        <rect x="23" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="76" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="38" y="106" width="34" height="22" rx="9" fill="${fGlute}"><title>臀腿：${h["臀腿"] || 0}组</title></rect>
        <rect x="39" y="131" width="14" height="40" rx="6" fill="${fGlute}" opacity="0.82"/>
        <rect x="57" y="131" width="14" height="40" rx="6" fill="${fGlute}" opacity="0.82"/>
        <rect x="40" y="174" width="12" height="34" rx="5" fill="${fLeg}" opacity="0.55"/>
        <rect x="58" y="174" width="12" height="34" rx="5" fill="${fLeg}" opacity="0.55"/>
      </svg>`;
    const legendHtml = Object.entries(h).map(([k, v]) => `
      <div class="fit-ml-item">
        <span>${escapeHtml(k)}</span>
        <strong class="ais-mono" style="color:${v > 0 ? "#f3dfb8" : "rgba(245,242,235,0.38)"};">${v} 组</strong>
      </div>
    `).join("");
    box.innerHTML = `<div class="fit-muscle-svgs">${frontSvg}${backSvg}</div><div class="fit-muscle-legend">${legendHtml}</div>`;
  }

  function renderFitCalendarAndBadges(dash) {
    const calBox = $("#fit-calendar-grid");
    if (calBox) {
      calBox.innerHTML = (dash.calendar || []).map((c) => `
        <button type="button" class="fit-cal-cell lv${c.level} ${c.date === fitState.date ? "is-sel" : ""}" data-cdate="${c.date}" title="${c.date}${c.trained ? " · 已训练" : ""}${c.has_meal ? " · 已记餐" : ""}">${c.day}</button>
      `).join("");
      calBox.querySelectorAll(".fit-cal-cell").forEach((b) => {
        b.addEventListener("click", () => {
          loadFitnessDashboard(b.dataset.cdate);
          toast(`已切换到 ${b.dataset.cdate}`);
        });
      });
    }
    const bBox = $("#fit-badges-grid");
    if (bBox) {
      bBox.innerHTML = (dash.achievements || []).map((a) => `
        <div class="fit-badge-tile ${a.unlocked ? "unlocked" : ""}" title="${escapeHtml(a.desc)}">
          <div class="fit-badge-name">${a.unlocked ? "✦ " : ""}${escapeHtml(a.name)}</div>
          <div class="fit-badge-desc">${escapeHtml(a.desc)}</div>
        </div>
      `).join("");
    }
  }

  // --- Keep-Style Fullscreen Guided Voice Workout Player ---
  const fitPlayer = {
    workout: null,
    exIdx: 0,
    setIdx: 0,
    phase: "exercise", // exercise | rest | done
    voiceOn: true,
    startedAt: 0,
    timerHandle: null,
    timerEndAt: 0,
    timerTotalSec: 0,
    pausedRemMs: 0,
    newPrs: [],
  };

  function speakFitZh(text) {
    if (!fitPlayer.voiceOn || !text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function clearFitPlayerTimer() {
    if (fitPlayer.timerHandle) {
      clearInterval(fitPlayer.timerHandle);
      fitPlayer.timerHandle = null;
    }
  }

  function closeFitGuidedPlayer() {
    clearFitPlayerTimer();
    try { window.speechSynthesis?.cancel(); } catch {}
    $("#fit-player-modal")?.classList.add("hidden");
    fitPlayer.workout = null;
  }

  async function saveFitPlayerWorkout() {
    if (!fitPlayer.workout) return;
    try {
      const elapsedMin = Math.max(1, Math.round((Date.now() - fitPlayer.startedAt) / 60000));
      fitPlayer.workout.duration_min = Math.max(fitPlayer.workout.duration_min || 0, elapsedMin);
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({ action: "save", date: fitState.date, workout: fitPlayer.workout, source: "guided" }),
      });
      if (res.new_prs && res.new_prs.length) {
        res.new_prs.forEach((p) => { if (!fitPlayer.newPrs.includes(p)) fitPlayer.newPrs.push(p); });
      }
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
    } catch {}
  }

  function renderFitGuidedPlayerStage() {
    const stage = $("#fit-pl-stage");
    const wk = fitPlayer.workout;
    if (!stage || !wk) return;
    clearFitPlayerTimer();

    const exs = wk.exercises || [];
    const totalSetsAll = exs.reduce((a, e) => a + (e.sets || []).length, 0) || 1;
    const doneSetsAll = exs.reduce((a, e) => a + (e.sets || []).filter((s) => s.done).length, 0);
    if ($("#fit-pl-title")) $("#fit-pl-title").textContent = wk.title || "居家跟练";
    if ($("#fit-pl-prog-fill")) $("#fit-pl-prog-fill").style.width = `${Math.round((doneSetsAll / totalSetsAll) * 100)}%`;

    if (fitPlayer.phase === "done" || fitPlayer.exIdx >= exs.length) {
      const elapsedMin = Math.max(1, Math.round((Date.now() - fitPlayer.startedAt) / 60000));
      if ($("#fit-pl-step-badge")) $("#fit-pl-step-badge").textContent = "训练完成";
      speakFitZh("恭喜完成今天的居家训练！记得多喝温水，补充优质蛋白质。");
      stage.innerHTML = `
        <span class="ais-gold-tag" style="font-size:13px;padding:4px 12px;">✦ 打卡成功</span>
        <div class="fit-pl-ex-name">今日居家训练圆满完成！</div>
        <div class="fit-card-sub" style="font-size:13px;">坚持比完美更重要，你已经比昨天更强了一步。</div>
        <div class="fit-ring-stats" style="max-width:420px;margin:8px 0;">
          <div class="fit-stat-col"><span class="fit-stat-k">完成组数</span><strong class="fit-stat-v gold">${doneSetsAll}/${totalSetsAll}</strong></div>
          <div class="fit-stat-col"><span class="fit-stat-k">跟练用时</span><strong class="fit-stat-v">${elapsedMin} 分钟</strong></div>
          <div class="fit-stat-col"><span class="fit-stat-k">估算消耗</span><strong class="fit-stat-v gold">${wk.est_kcal || 180} kcal</strong></div>
        </div>
        ${fitPlayer.newPrs.length ? `<div class="ais-gold-tag">突破新 PR：${escapeHtml(fitPlayer.newPrs.join("、"))}</div>` : ""}
        <div class="fit-pl-controls" style="margin-top:12px;">
          <button type="button" id="btn-fit-pl-finish" class="btn btn-primary fit-pl-main-btn">保存并返回看板</button>
        </div>
      `;
      $("#btn-fit-pl-finish")?.addEventListener("click", closeFitGuidedPlayer);
      return;
    }

    const ex = exs[fitPlayer.exIdx];
    const sets = ex.sets || [];
    const curSet = sets[fitPlayer.setIdx] || { weight: 0, reps: 12, done: false };
    const guides = fitState.dash?.exercise_guides || {};
    const g = guides[ex.name] || { cue: ex.cue || "保持核心稳定、动作匀速控制，切勿借力代偿。", breath: ex.breath || "发力吐气，还原吸气" };
    if ($("#fit-pl-step-badge")) $("#fit-pl-step-badge").textContent = `动作 ${fitPlayer.exIdx + 1}/${exs.length} · 第 ${fitPlayer.setIdx + 1}/${sets.length} 组`;

    if (fitPlayer.phase === "rest") {
      const restSec = Math.max(10, Number(ex.rest_sec) || 45);
      const nextLabel = fitPlayer.setIdx + 1 < sets.length
        ? `${ex.name} · 第 ${fitPlayer.setIdx + 2} 组`
        : (fitPlayer.exIdx + 1 < exs.length ? `下一动作：${exs[fitPlayer.exIdx + 1].name}` : "全部动作即将完成");
      speakFitZh(`休息 ${restSec} 秒，放松调整呼吸。接下来是 ${nextLabel}`);
      stage.innerHTML = `
        <span class="ais-soft-tag">组间休息恢复</span>
        <div class="fit-pl-big-ring">
          <svg viewBox="0 0 156 156">
            <circle class="fit-ring-bg" cx="78" cy="78" r="64" />
            <circle id="fit-pl-ring-arc" class="fit-ring-arc" cx="78" cy="78" r="64" stroke-dasharray="402.12" stroke-dashoffset="0" />
          </svg>
          <div class="fit-ring-center">
            <div class="fit-ring-lbl">休息倒计时</div>
            <div id="fit-pl-big-clock" class="fit-pl-big-val">${restSec}s</div>
          </div>
        </div>
        <div class="fit-pl-next-box">${escapeHtml(nextLabel)}</div>
        <div class="fit-pl-controls">
          <button type="button" id="btn-fit-pl-rest-add" class="btn btn-sm btn-soft">+15秒</button>
          <button type="button" id="btn-fit-pl-rest-skip" class="btn btn-primary fit-pl-main-btn">跳过休息 · 下一组 →</button>
        </div>
      `;
      const advanceAfterRest = () => {
        clearFitPlayerTimer();
        if (fitPlayer.setIdx + 1 < sets.length) {
          fitPlayer.setIdx += 1;
        } else {
          fitPlayer.exIdx += 1;
          fitPlayer.setIdx = 0;
        }
        fitPlayer.phase = fitPlayer.exIdx >= exs.length ? "done" : "exercise";
        renderFitGuidedPlayerStage();
      };
      fitPlayer.timerTotalSec = restSec;
      fitPlayer.timerEndAt = Date.now() + restSec * 1000;
      let lastSpoken = -1;
      const tick = () => {
        const remMs = fitPlayer.timerEndAt - Date.now();
        if (remMs <= 0) {
          playFitRestBeep();
          try { navigator.vibrate?.([160, 80, 160]); } catch {}
          advanceAfterRest();
          return;
        }
        const remS = Math.ceil(remMs / 1000);
        if (remS <= 3 && remS !== lastSpoken) {
          lastSpoken = remS;
          speakFitZh(String(remS));
        }
        if ($("#fit-pl-big-clock")) $("#fit-pl-big-clock").textContent = `${remS}s`;
        const pct = Math.max(0, Math.min(1, remMs / (fitPlayer.timerTotalSec * 1000)));
        if ($("#fit-pl-ring-arc")) $("#fit-pl-ring-arc").style.strokeDashoffset = String(402.12 * (1 - pct));
      };
      tick();
      fitPlayer.timerHandle = setInterval(tick, 180);
      $("#btn-fit-pl-rest-add")?.addEventListener("click", () => { fitPlayer.timerEndAt += 15000; fitPlayer.timerTotalSec += 15; });
      $("#btn-fit-pl-rest-skip")?.addEventListener("click", advanceAfterRest);
      return;
    }

    // Exercise active phase (Timed countdown OR Rep completion)
    const isTimed = !!(ex.timed || g.timed);
    const targetVal = curSet.reps || (isTimed ? 30 : 12);
    speakFitZh(`${ex.name}，第 ${fitPlayer.setIdx + 1} 组，目标 ${targetVal}${isTimed ? "秒" : "次"}。${g.breath || ""}`);

    stage.innerHTML = `
      <div class="ais-card-left" style="justify-content:center;">
        <span class="ais-gold-tag">${escapeHtml(ex.group || "居家训练")}</span>
        <span class="ais-soft-tag">第 ${fitPlayer.setIdx + 1} / ${sets.length} 组</span>
      </div>
      <div class="fit-pl-ex-name">${escapeHtml(ex.name)}</div>
      ${isTimed ? `
        <div class="fit-pl-big-ring">
          <svg viewBox="0 0 156 156">
            <circle class="fit-ring-bg" cx="78" cy="78" r="64" />
            <circle id="fit-pl-ring-arc" class="fit-ring-arc ex" cx="78" cy="78" r="64" stroke-dasharray="402.12" stroke-dashoffset="0" />
          </svg>
          <div class="fit-ring-center">
            <div class="fit-ring-lbl">计时动作</div>
            <div id="fit-pl-big-clock" class="fit-pl-big-val">${targetVal}s</div>
          </div>
        </div>
      ` : `
        <div class="fit-pl-big-val" style="font-size:44px;">${targetVal} <span style="font-size:16px;color:rgba(245,242,235,0.6);">次</span></div>
        <div class="fit-pl-inputs">
          <label>重量(kg)<input id="fit-pl-w" class="field-input fit-set-inp" type="number" step="0.5" min="0" value="${curSet.weight || 0}" /></label>
          <label>完成次数<input id="fit-pl-r" class="field-input fit-set-inp" type="number" step="1" min="1" value="${targetVal}" /></label>
        </div>
      `}
      <div class="fit-pl-cue-box">
        <div><strong>动作要领：</strong>${escapeHtml(g.cue)}</div>
        <div style="margin-top:4px;color:#f3dfb8;"><strong>呼吸节奏：</strong>${escapeHtml(g.breath)}</div>
      </div>
      <div class="fit-pl-controls">
        <button type="button" id="btn-fit-pl-prev" class="btn btn-sm btn-ghost">‹ 上一动作</button>
        ${isTimed ? `<button type="button" id="btn-fit-pl-pause" class="btn btn-sm btn-soft">暂停</button>` : ""}
        <button type="button" id="btn-fit-pl-done" class="btn btn-primary fit-pl-main-btn">✓ 完成本组</button>
        <button type="button" id="btn-fit-pl-skip" class="btn btn-sm btn-ghost">跳过 ›</button>
      </div>
    `;

    const completeCurrentSet = async () => {
      clearFitPlayerTimer();
      if (!isTimed) {
        curSet.weight = parseFloat($("#fit-pl-w")?.value || "0") || 0;
        curSet.reps = parseInt($("#fit-pl-r")?.value || String(targetVal), 10) || targetVal;
      }
      curSet.done = true;
      await saveFitPlayerWorkout();
      const isVeryLast = fitPlayer.exIdx === exs.length - 1 && fitPlayer.setIdx === sets.length - 1;
      fitPlayer.phase = isVeryLast ? "done" : "rest";
      renderFitGuidedPlayerStage();
    };

    if (isTimed) {
      fitPlayer.timerTotalSec = targetVal;
      fitPlayer.timerEndAt = Date.now() + targetVal * 1000;
      fitPlayer.pausedRemMs = 0;
      const runTick = () => {
        const remMs = fitPlayer.timerEndAt - Date.now();
        if (remMs <= 0) {
          playFitRestBeep();
          try { navigator.vibrate?.([180, 80, 180]); } catch {}
          completeCurrentSet();
          return;
        }
        const remS = Math.ceil(remMs / 1000);
        if ($("#fit-pl-big-clock")) $("#fit-pl-big-clock").textContent = `${remS}s`;
        const pct = Math.max(0, Math.min(1, remMs / (fitPlayer.timerTotalSec * 1000)));
        if ($("#fit-pl-ring-arc")) $("#fit-pl-ring-arc").style.strokeDashoffset = String(402.12 * (1 - pct));
      };
      runTick();
      fitPlayer.timerHandle = setInterval(runTick, 180);
      $("#btn-fit-pl-pause")?.addEventListener("click", (e) => {
        const b = e.currentTarget;
        if (fitPlayer.timerHandle) {
          fitPlayer.pausedRemMs = Math.max(1000, fitPlayer.timerEndAt - Date.now());
          clearFitPlayerTimer();
          b.textContent = "继续";
        } else {
          fitPlayer.timerEndAt = Date.now() + (fitPlayer.pausedRemMs || 10000);
          fitPlayer.timerHandle = setInterval(runTick, 180);
          b.textContent = "暂停";
        }
      });
    }

    $("#btn-fit-pl-done")?.addEventListener("click", completeCurrentSet);
    $("#btn-fit-pl-prev")?.addEventListener("click", () => {
      if (fitPlayer.exIdx > 0) { fitPlayer.exIdx -= 1; fitPlayer.setIdx = 0; fitPlayer.phase = "exercise"; renderFitGuidedPlayerStage(); }
    });
    $("#btn-fit-pl-skip")?.addEventListener("click", () => {
      if (fitPlayer.exIdx + 1 < exs.length) { fitPlayer.exIdx += 1; fitPlayer.setIdx = 0; fitPlayer.phase = "exercise"; }
      else { fitPlayer.phase = "done"; }
      renderFitGuidedPlayerStage();
    });
  }

  function openFitGuidedPlayer(workoutObj) {
    if (!workoutObj || !(workoutObj.exercises || []).length) {
      toast("该训练暂无动作明细，无法启动跟练播放器");
      return;
    }
    fitPlayer.workout = JSON.parse(JSON.stringify(workoutObj));
    fitPlayer.startedAt = Date.now();
    fitPlayer.newPrs = [];
    // Resume from first incomplete set automatically
    let foundEx = 0, foundSet = 0, found = false;
    (fitPlayer.workout.exercises || []).forEach((ex, ei) => {
      if (found) return;
      (ex.sets || []).forEach((s, si) => {
        if (!found && !s.done) { foundEx = ei; foundSet = si; found = true; }
      });
    });
    fitPlayer.exIdx = foundEx;
    fitPlayer.setIdx = foundSet;
    fitPlayer.phase = found ? "exercise" : "done";
    $("#fit-player-modal")?.classList.remove("hidden");
    syncNavGuard();
    renderFitGuidedPlayerStage();
  }

  async function startPlanWithGuidedPlayer(planId) {
    const dash = fitState.dash;
    if (!dash) return;
    const pl = (dash.plans || []).find((x) => x.id === planId) || (dash.plans || [])[0];
    if (!pl) return;
    try {
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          date: fitState.date,
          source: "guided",
          workout: {
            title: pl.name,
            kind: "strength",
            duration_min: pl.duration_min || 25,
            est_kcal: pl.est_kcal || 180,
            exercises: JSON.parse(JSON.stringify(pl.exercises || [])),
          },
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      if (res.workout) openFitGuidedPlayer(res.workout);
    } catch (ex) { toast(ex.message); }
  }

  $("#btn-fit-start-guided-today")?.addEventListener("click", (e) => {
    startPlanWithGuidedPlayer(e.currentTarget.dataset.planId || "home_zero_full");
  });
  $("#btn-fit-pl-close")?.addEventListener("click", closeFitGuidedPlayer);
  $("#btn-fit-pl-voice")?.addEventListener("click", (e) => {
    fitPlayer.voiceOn = !fitPlayer.voiceOn;
    e.currentTarget.textContent = fitPlayer.voiceOn ? "语音：开" : "语音：关";
    if (!fitPlayer.voiceOn) try { window.speechSynthesis?.cancel(); } catch {}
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
    btn.textContent = "AI 整理中...";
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
      btn.textContent = "AI 整理入账";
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
    return $$(".dialog-overlay:not(.hidden), .dialog-backdrop:not(.hidden)");
  }

  function hasBackTarget() {
    if ($("#ym-stage") && $("#ym-stage").classList.contains("mobile-open")) return true;
    if ($("#memo-studio") && $("#memo-studio").classList.contains("mobile-editing")) return true;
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
    // 0.5 Mobile memo full-screen editor -> back to memo list
    else if ($("#memo-studio") && $("#memo-studio").classList.contains("mobile-editing")) {
      if (memoState.dirty) saveCurrentMemoNow();
      $("#memo-studio").classList.remove("mobile-editing");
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
    const hubShortcut = { iptv: "live", drama: "drama" }[name];
    if (hubShortcut) name = "anime";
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
    if (name !== "anime") {
      stopIptvPlayer();
      stopAnimePlayer();
      stopSourcesPlayer();
      stopDramaPlayer();
    }
    if (name === "home") { loadStorageBreakdown(); }
    if (typeof syncNotesLive === "function") syncNotesLive();
    else if (name === "home") loadNotes();
    if (name === "files") loadFiles(state.currentDir);
    if (name === "media") loadMedia();
    if (name === "comics") loadComics();
    if (name === "anime") {
      setMediaHubMode(hubShortcut || mediaHubMode);
    }
    if (name === "iptv") loadIptv(false);
    if (name === "ai") initAiPage();
    if (name === "music") loadMusic();
    if (name === "games") loadGames();
    if (name === "ytdlp") loadYtdlpTasks();
    if (name === "memo") loadMemos();
    if (name === "bills") loadBills();
    if (name === "fitness") loadFitnessDashboard();
    if (name === "imgstudio") initImageStudio();
    if (name === "hot") loadHotTrends();
    if (name === "privacy") initPrivacyPage();
    if (name === "pc") loadPcStatus();
    if (name === "connect") loadWolDevices();
    if (name === "settings") { loadOpsPanel(); loadRootctlStatus(true); }
    syncNavGuard();
  }

  let systemRequest = null;
  function refreshSystem() {
    if (!systemRequest) {
      systemRequest = updateSystem().finally(() => { systemRequest = null; });
    }
    return systemRequest;
  }

  async function updateSystem() {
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
      const extSd = d.disk.external;
      if (extSd && extSd.mounted) {
        $("#stat-disk-free").textContent = `${fmtBytes(d.disk.free)} 可用`;
        $("#stat-disk-total").textContent = `内置 ${fmtBytes(d.disk.internal?.free || 0)} + SD ${fmtBytes(extSd.free)}${extSd.writable ? "" : " (只读)"}`;
        $("#side-disk-sub").textContent = `总余 ${fmtBytes(d.disk.free)} / ${fmtBytes(d.disk.total)} (含SD卡)`;
        $("#dir-pill-sd")?.classList.remove("hidden");
      } else {
        $("#stat-disk-free").textContent = `${fmtBytes(d.disk.free)} 可用`;
        $("#stat-disk-total").textContent = `共 ${fmtBytes(d.disk.total)}`;
        $("#side-disk-sub").textContent = `剩余 ${fmtBytes(d.disk.free)} / ${fmtBytes(d.disk.total)}`;
        $("#dir-pill-sd")?.classList.add("hidden");
      }

      $("#side-disk-pct").textContent = `${d.disk.percent}%`;
      $("#side-disk-bar").style.width = `${Math.min(100, d.disk.percent)}%`;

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
    } else if (/\.pdf$/i.test(item.name || item.path || "")) {
      openPreviewList([item], 0);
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

  // ===== 归档：解压 / 压缩 / 内容预览 =====
  const ARCHIVE_RE = /\.(tar\.gz|tar\.bz2|tar\.xz|tgz|tbz2|tbz|txz|tar|zip|cbz|7z|rar|gz|bz2|xz)$/i;
  const isArchiveName = (n) => ARCHIVE_RE.test(n || "");
  const ARCH_PWD_RE = /(密码|password|encrypt)/i;
  let archOverlay = null;

  function archProgressShow(label) {
    if (!archOverlay) {
      archOverlay = document.createElement("div");
      archOverlay.id = "arch-progress";
      archOverlay.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:9998;min-width:min(360px,90vw);max-width:92vw;padding:14px 16px;border-radius:16px;background:rgba(18,18,20,.94);border:1px solid rgba(212,180,131,.35);box-shadow:0 14px 44px rgba(0,0,0,.6);color:#f2efe9;font-size:13px;display:none";
      archOverlay.innerHTML = '<div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:9px"><span class="arch-label"></span><span class="arch-pct" style="color:#d4b483;flex:0 0 auto"></span></div><div style="height:6px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden"><div class="arch-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#d4b483,#f0d9ab);transition:width .25s"></div></div><div class="arch-sub" style="margin-top:7px;font-size:11px;color:#a9a49c"></div>';
      document.body.appendChild(archOverlay);
    }
    archOverlay.querySelector(".arch-label").textContent = label;
    archOverlay.querySelector(".arch-pct").textContent = "";
    archOverlay.querySelector(".arch-sub").textContent = "";
    archOverlay.querySelector(".arch-fill").style.width = "0%";
    archOverlay.style.display = "block";
  }

  function archProgressUpdate(pct, sub) {
    if (!archOverlay) return;
    const fill = archOverlay.querySelector(".arch-fill");
    if (pct != null) {
      fill.style.width = pct + "%";
      archOverlay.querySelector(".arch-pct").textContent = pct + "%";
    } else {
      archOverlay.querySelector(".arch-pct").textContent = "…";
    }
    if (sub) archOverlay.querySelector(".arch-sub").textContent = sub;
  }

  function archProgressHide() {
    if (archOverlay) archOverlay.style.display = "none";
  }

  async function pollArchiveJob(jobId, onDone) {
    for (let i = 0; i < 5000; i++) {
      let j = null;
      try {
        const r = await api("/api/files/archive/job", { method: "POST", body: JSON.stringify({ id: jobId }) });
        j = r.job;
      } catch (e) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!j) break;
      const byFile = j.total ? Math.round(((j.done || 0) / j.total) * 100) : null;
      const byByte = j.bytes_total ? Math.round(((j.bytes_done || 0) / j.bytes_total) * 100) : null;
      const pct = Math.min(99, Math.max(byByte || 0, byFile || 0)) || null;
      const subText = j.total
        ? `${j.done || 0} / ${j.total} 项 · ${fmtBytes(j.bytes_done || 0)}`
        : (j.message || "");
      archProgressUpdate(pct, subText);
      if (j.status === "done") { archProgressHide(); onDone(j, null); return; }
      if (j.status === "error") { archProgressHide(); onDone(j, j.error || j.message || "任务失败"); return; }
      await new Promise((r) => setTimeout(r, 700));
    }
    archProgressHide();
    toast("任务状态查询超时，请刷新列表确认结果");
  }

  async function startExtractJob(item, intoFolder, password, attempt = 0) {
    const parts = item.path.split("/");
    const dirOfItem = parts.slice(0, -1).join("/") || "/";
    const baseName = item.name.replace(ARCHIVE_RE, "");
    const destDir = intoFolder
      ? `${dirOfItem === "/" ? "" : dirOfItem}/${baseName || item.name}`
      : dirOfItem;
    const payload = { path: item.path, dest_dir: destDir };
    if (password) payload.password = password;
    const res = await api("/api/files/archive/extract", { method: "POST", body: JSON.stringify(payload) });
    pollArchiveJob(res.job_id, async (j, err) => {
      if (err && ARCH_PWD_RE.test(err) && attempt < 3) {
        const tip = attempt === 0
          ? `「${item.name}」已加密，请输入解压密码：`
          : `密码错误，请重新输入「${item.name}」的解压密码（第 ${attempt + 1}/3 次）：`;
        const pw = prompt(tip);
        if (pw) {
          archProgressShow(`正在解压 ${item.name}（带密码）…`);
          try { await startExtractJob(item, intoFolder, pw, attempt + 1); }
          catch (e) { archProgressHide(); toast(`解压失败：${e.message}`); }
          return;
        }
        toast("已取消（未提供密码）");
        return;
      }
      if (err) { toast(`解压失败：${err}`); return; }
      toast(`已解压到 ${res.dest_dir}`);
      loadFiles(state.currentDir);
    });
  }

  async function archiveExtract(item, intoFolder, presetPassword = "") {
    if (!item) return;
    archProgressShow(`正在解压 ${item.name}…`);
    try { await startExtractJob(item, intoFolder, presetPassword, 0); }
    catch (e) { archProgressHide(); toast(`解压失败：${e.message}`); }
  }

  function archiveCompress(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    const cur = state.currentDir;
    const defBase = list.length === 1
      ? (list[0].split("/").pop() || "archive")
      : (cur === "/" ? "NAS打包" : cur.split("/").pop());

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.64);backdrop-filter:blur(8px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(440px,94vw);border-radius:18px;background:rgba(18,20,27,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.72);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:14px";
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:15.5px;font-weight:600;color:#f0d9ab">压缩为压缩包</div>
          <div style="font-size:12px;color:#a9a49c;margin-top:2px">已选择 ${list.length} 个项目 · 输出至 ${escapeHtml(cur)}</div>
        </div>
        <button type="button" class="arch-close icon-btn" title="关闭">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩包名称</label>
        <input type="text" class="input-field arch-name-inp" value="${escapeHtml(defBase)}.zip" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩格式</label>
          <select class="input-field arch-fmt-sel">
            <option value="zip" selected>ZIP（通用兼容）</option>
            <option value="7z">7Z（高压缩 / 可加密）</option>
            <option value="tar.gz">TAR.GZ（Linux 归档）</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩等级</label>
          <select class="input-field arch-lvl-sel">
            <option value="1">极速 (1)</option>
            <option value="6" selected>均衡 (6)</option>
            <option value="9">极限压缩 (9)</option>
          </select>
        </div>
      </div>
      <div class="arch-pwd-row hidden" style="display:flex;flex-direction:column;gap:6px">
        <label style="font-size:12px;color:rgba(245,242,235,.72)">加密密码（可选，7z AES-256 含文件名加密）</label>
        <input type="password" class="input-field arch-pwd-inp" placeholder="留空则不加密" autocomplete="new-password" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:2px">
        <button type="button" class="btn btn-sm btn-soft arch-cancel">取消</button>
        <button type="button" class="btn btn-sm btn-primary arch-submit">开始压缩</button>
      </div>`;

    const nameInp = panel.querySelector(".arch-name-inp");
    const fmtSel = panel.querySelector(".arch-fmt-sel");
    const lvlSel = panel.querySelector(".arch-lvl-sel");
    const pwdRow = panel.querySelector(".arch-pwd-row");
    const pwdInp = panel.querySelector(".arch-pwd-inp");

    const syncExt = () => {
      const fmt = fmtSel.value;
      pwdRow.classList.toggle("hidden", fmt !== "7z");
      const ext = fmt === "tar.gz" ? ".tar.gz" : (fmt === "7z" ? ".7z" : ".zip");
      const stripped = nameInp.value.trim().replace(/\.(tar\.gz|zip|7z)$/i, "") || defBase;
      nameInp.value = stripped + ext;
    };
    fmtSel.addEventListener("change", syncExt);

    const close = () => {
      document.removeEventListener("keydown", onEsc);
      box.remove();
    };
    const onEsc = (ev) => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", onEsc);
    panel.querySelector(".arch-close").onclick = close;
    panel.querySelector(".arch-cancel").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };

    panel.querySelector(".arch-submit").onclick = async () => {
      const name = nameInp.value.trim();
      if (!name) return toast("请输入压缩包名称");
      const fmt = fmtSel.value;
      const level = parseInt(lvlSel.value, 10) || 6;
      const password = fmt === "7z" ? pwdInp.value : "";
      close();
      archProgressShow(`正在压缩 ${name}…`);
      try {
        const res = await api("/api/files/archive/compress", {
          method: "POST",
          body: JSON.stringify({ paths: list, dest_dir: cur, name, format: fmt, password, level }),
        });
        pollArchiveJob(res.job_id, (j, err) => {
          if (err) { toast(`压缩失败：${err}`); return; }
          const r = j.result || {};
          toast(`已生成 ${res.name}${r.size ? " (" + fmtBytes(r.size) + ")" : ""}`);
          loadFiles(state.currentDir);
        });
      } catch (e) {
        archProgressHide();
        toast(`压缩失败：${e.message}`);
      }
    };

    box.appendChild(panel);
    document.body.appendChild(box);
    nameInp.focus();
    nameInp.select();
  }

  async function archivePreview(item, password = "", attempt = 0) {
    if (!item) return;
    let info;
    try {
      const payload = { path: item.path };
      if (password) payload.password = password;
      info = await api("/api/files/archive/list", { method: "POST", body: JSON.stringify(payload) });
    } catch (e) {
      if (ARCH_PWD_RE.test(e.message || "") && attempt < 3) {
        const tip = attempt === 0
          ? `「${item.name}」目录已加密，请输入密码查看内容：`
          : `密码错误，请重新输入「${item.name}」的密码（第 ${attempt + 1}/3 次）：`;
        const pw = prompt(tip);
        if (pw) return archivePreview(item, pw, attempt + 1);
        return;
      }
      toast(`读取失败：${e.message}`);
      return;
    }

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.62);backdrop-filter:blur(6px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(560px,96vw);max-height:84vh;display:flex;flex-direction:column;border-radius:18px;background:rgba(20,20,22,.97);border:1px solid rgba(212,180,131,.3);box-shadow:0 24px 70px rgba(0,0,0,.7);color:#f2efe9;overflow:hidden";
    const head = document.createElement("div");
    head.style.cssText = "padding:15px 18px;border-bottom:1px solid rgba(255,255,255,.08)";
    head.innerHTML = `<div style="font-size:15px;font-weight:600;color:#f0d9ab;word-break:break-all">${escapeHtml(info.name)}</div>`
      + `<div style="margin-top:6px;font-size:12px;color:#a9a49c">${escapeHtml((info.format || "").toUpperCase())} · ${info.total_entries} 个条目 · ${fmtBytes(info.total_bytes || 0)}${info.encrypted ? ' · <span style="color:#e0a86b">已加密</span>' : ""}</div>`;
    const list = document.createElement("div");
    list.style.cssText = "flex:1;overflow:auto;padding:8px 10px;font-size:12.5px";
    const entriesArr = info.entries || [];
    const rowsHtml = entriesArr.length
      ? entriesArr.map((e) =>
        `<div style="display:flex;gap:10px;padding:5px 8px;border-radius:6px;color:${e.dir ? "#d4b483" : "#e8e4dd"}">
           <span style="flex:1;word-break:break-all">${escapeHtml(e.name)}</span>
           <span style="flex:0 0 auto;color:#8d887f">${e.dir ? "" : fmtBytes(e.size || 0)}</span>
         </div>`).join("")
      : '<div style="padding:14px;color:#8d887f">（空归档）</div>';
    const moreHtml = info.total_entries > entriesArr.length
      ? `<div style="padding:8px;color:#8d887f">…仅显示前 ${entriesArr.length} 项（共 ${info.total_entries} 项）</div>`
      : "";
    list.innerHTML = rowsHtml + moreHtml;

    const foot = document.createElement("div");
    foot.style.cssText = "padding:12px 14px;border-top:1px solid rgba(255,255,255,.08);display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end";
    const mk = (label, primary) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = `padding:9px 14px;border-radius:10px;font-size:13px;cursor:pointer;border:1px solid ${primary ? "transparent" : "rgba(255,255,255,.16)"};background:${primary ? "linear-gradient(135deg,#d4b483,#f0d9ab)" : "transparent"};color:${primary ? "#1a1a1c" : "#e8e4dd"};font-weight:${primary ? "600" : "400"}`;
      foot.appendChild(b);
      return b;
    };
    const close = () => box.remove();
    mk("关闭").onclick = close;
    mk("解压到当前目录", true).onclick = () => { close(); archiveExtract(item, false, password); };
    mk("解压到同名文件夹").onclick = () => { close(); archiveExtract(item, true, password); };
    panel.appendChild(head); panel.appendChild(list); panel.appendChild(foot);
    box.appendChild(panel);
    box.onclick = (e) => { if (e.target === box) close(); };
    document.body.appendChild(box);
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
        if (selCount === 1 && !item.is_dir && isArchiveName(item.name)) {
          addBtn("查看压缩包内容", "", () => archivePreview(item));
          addBtn("解压到当前目录", "", () => archiveExtract(item, false));
          addBtn("解压到同名文件夹", "", () => archiveExtract(item, true));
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
      addBtn(selCount > 1 ? `压缩为压缩包 (${selCount}项)` : "压缩为压缩包", "", () => archiveCompress());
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
        ${isPhoto ? "" : `${item.has_sub ? `<span class="media-sub-badge" title="含外挂字幕">CC</span>` : ""}<span class="media-ext">${escapeHtml(item.ext)}</span><div class="play-pill">${ICON_PLAY_LG}</div>`}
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

  const previewSub = {
    reqId: 0,
    videoPath: "",
    tracks: [],
    activeIdx: -1,
    offset: 0,
    size: (() => {
      try {
        const s = localStorage.getItem("novanas_sub_size");
        return ["sm", "md", "lg", "xl"].includes(s) ? s : "md";
      } catch (_) {
        return "md";
      }
    })(),
    blobUrls: [],
  };

  function clearPreviewSubBlobs() {
    while (previewSub.blobUrls.length) {
      const u = previewSub.blobUrls.pop();
      try { URL.revokeObjectURL(u); } catch (_) {}
    }
  }

  function closePreviewSubPanel() {
    $("#modal-sub-panel")?.classList.add("hidden");
  }

  function applyPreviewSubSize(sz) {
    const valid = ["sm", "md", "lg", "xl"].includes(sz) ? sz : "md";
    previewSub.size = valid;
    try { localStorage.setItem("novanas_sub_size", valid); } catch (_) {}
    const modal = $("#player-modal");
    if (modal) modal.dataset.subSize = valid;
    document.querySelectorAll("#modal-sub-sizes button[data-sub-size]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subSize === valid);
    });
  }

  function _parseSubTsSec(ts, centisec = false) {
    const m = String(ts || "").trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
    if (!m) return null;
    const h = Number(m[1] || 0);
    const mi = Number(m[2]);
    const s = Number(m[3]);
    const frac = m[4];
    let ms = 0;
    if (centisec && frac.length === 2) ms = Number(frac) * 10;
    else if (frac.length === 1) ms = Number(frac) * 100;
    else if (frac.length === 2) ms = Number(frac) * 10;
    else ms = Number(frac.slice(0, 3));
    return h * 3600 + mi * 60 + s + ms / 1000;
  }

  function _fmtVttTs(sec) {
    const totalMs = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(totalMs / 3600000);
    const mi = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
  }

  function convertLocalSubtitleToVtt(rawText, ext, offsetSec = 0) {
    const text = String(rawText || "").replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const e = String(ext || "").toLowerCase().replace(/^\./, "");
    if (e === "vtt") {
      const lines = text.split("\n");
      const out = [];
      if (!lines.length || !lines[0].startsWith("WEBVTT")) {
        out.push("WEBVTT", "");
      }
      for (const ln of lines) {
        if (ln.includes("-->")) {
          const [lpart, rpart] = ln.split("-->");
          const sSec = _parseSubTsSec(lpart);
          const rtoks = (rpart || "").trim().split(/\s+/);
          const eSec = rtoks.length ? _parseSubTsSec(rtoks[0]) : null;
          const rest = rtoks.length > 1 ? " " + rtoks.slice(1).join(" ") : "";
          if (sSec !== null && eSec !== null) {
            const ns = Math.max(0, sSec + offsetSec);
            const ne = Math.max(ns + 0.05, eSec + offsetSec);
            out.push(`${_fmtVttTs(ns)} --> ${_fmtVttTs(ne)}${rest}`);
            continue;
          }
        }
        out.push(ln);
      }
      return out.join("\n").trimEnd() + "\n";
    }

    const cues = [];
    if (e === "ass" || e === "ssa") {
      let inEvents = false;
      let cStart = 1, cEnd = 2, cText = 9, cCount = 10;
      for (const rawLn of text.split("\n")) {
        const ln = rawLn.trim();
        if (!ln || ln.startsWith(";")) continue;
        if (ln.startsWith("[") && ln.endsWith("]")) {
          inEvents = ln.toLowerCase() === "[events]";
          continue;
        }
        if (!inEvents) continue;
        const low = ln.toLowerCase();
        if (low.startsWith("format:")) {
          const cols = ln.slice(7).split(",").map((c) => c.trim().toLowerCase());
          cCount = cols.length;
          if (cols.includes("start")) cStart = cols.indexOf("start");
          if (cols.includes("end")) cEnd = cols.indexOf("end");
          if (cols.includes("text")) cText = cols.indexOf("text");
          continue;
        }
        if (low.startsWith("dialogue:")) {
          const payload = ln.slice(9).trimStart();
          const maxIdx = Math.max(cCount - 1, cText);
          const parts = [];
          let pos = 0;
          for (let k = 0; k < maxIdx; k++) {
            const idx = payload.indexOf(",", pos);
            if (idx < 0) break;
            parts.push(payload.slice(pos, idx));
            pos = idx + 1;
          }
          parts.push(payload.slice(pos));
          if (parts.length <= Math.max(cStart, cEnd, cText)) continue;
          const sSec = _parseSubTsSec(parts[cStart], true);
          const eSec = _parseSubTsSec(parts[cEnd], true);
          const rawBody = parts[cText] || "";
          if (sSec === null || eSec === null || /\{\\[^}]*\\p[1-9]|\{\\p[1-9]/.test(rawBody)) continue;
          const body = rawBody
            .replace(/\{[^}]*\}/g, "")
            .replace(/\\N|\\n/g, "\n")
            .replace(/\\h/g, "\u00a0")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean)
            .join("\n");
          if (!body) continue;
          const ns = sSec + offsetSec;
          const ne = eSec + offsetSec;
          if (ne <= 0) continue;
          cues.push([Math.max(0, ns), Math.max(Math.max(0, ns) + 0.05, ne), body]);
        }
      }
      cues.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    } else {
      const blocks = text.trim().split(/\n{2,}/);
      for (const blk of blocks) {
        const blines = blk.split("\n").filter((x) => x.trim() !== "");
        if (!blines.length) continue;
        let tsIdx = -1;
        for (let i = 0; i < Math.min(3, blines.length); i++) {
          if (blines[i].includes("-->")) { tsIdx = i; break; }
        }
        if (tsIdx < 0) continue;
        const [lpart, rpart] = blines[tsIdx].split("-->");
        const sSec = _parseSubTsSec(lpart);
        const rtoks = (rpart || "").trim().split(/\s+/);
        const eSec = rtoks.length ? _parseSubTsSec(rtoks[0]) : null;
        if (sSec === null || eSec === null) continue;
        const body = blines
          .slice(tsIdx + 1)
          .join("\n")
          .replace(/\{\\[^}]*\}/g, "")
          .replace(/<\/?font[^>]*>/gi, "")
          .trim();
        if (!body) continue;
        const ns = sSec + offsetSec;
        const ne = eSec + offsetSec;
        if (ne <= 0) continue;
        cues.push([Math.max(0, ns), Math.max(Math.max(0, ns) + 0.05, ne), body]);
      }
    }

    const out = ["WEBVTT", ""];
    for (const [s, en, body] of cues) {
      out.push(`${_fmtVttTs(s)} --> ${_fmtVttTs(en)}`, body, "");
    }
    return out.join("\n");
  }

  async function decodeSubtitleFile(file) {
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (u8.length >= 2 && ((u8[0] === 0xff && u8[1] === 0xfe) || (u8[0] === 0xfe && u8[1] === 0xff))) {
      try { return new TextDecoder("utf-16").decode(u8); } catch (_) {}
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(u8);
    } catch (_) {
      for (const enc of ["gb18030", "big5", "shift_jis"]) {
        try { return new TextDecoder(enc, { fatal: true }).decode(u8); } catch (_) {}
      }
      return new TextDecoder("utf-8").decode(u8);
    }
  }

  function syncPreviewSubUi() {
    const btn = $("#modal-sub-btn");
    const listEl = $("#modal-sub-list");
    const offsetEl = $("#modal-sub-offset-reset");
    const hasActive = previewSub.activeIdx >= 0 && previewSub.activeIdx < previewSub.tracks.length;
    if (btn) {
      btn.classList.toggle("active", hasActive);
      if (hasActive) {
        btn.textContent = "💬 字幕 · 开";
      } else if (previewSub.tracks.length > 0) {
        btn.textContent = `💬 字幕 (${previewSub.tracks.length})`;
      } else {
        btn.textContent = "💬 字幕";
      }
    }
    if (offsetEl) {
      const v = Number(previewSub.offset || 0);
      offsetEl.textContent = `${v > 0 ? "+" : ""}${v.toFixed(1)}s`;
    }
    applyPreviewSubSize(previewSub.size);
    if (!listEl) return;

    const rows = [];
    rows.push(`
      <button type="button" class="sub-track-item${!hasActive ? " active" : ""}" data-sub-idx="-1">
        <span class="sub-track-main">
          <span class="sub-track-label">关闭字幕</span>
        </span>
        <span class="sub-track-badge">${!hasActive ? "当前" : "关"}</span>
      </button>
    `);
    previewSub.tracks.forEach((tr, idx) => {
      const active = idx === previewSub.activeIdx;
      const showSubName = tr.name && tr.name !== tr.label;
      rows.push(`
        <button type="button" class="sub-track-item${active ? " active" : ""}" data-sub-idx="${idx}">
          <span class="sub-track-main">
            <span class="sub-track-label">${escapeHtml(tr.label || tr.name || "外挂字幕")}</span>
            ${showSubName ? `<span class="sub-track-name">${escapeHtml(tr.name)}</span>` : ""}
          </span>
          <span class="sub-track-badge">${escapeHtml((tr.ext || "vtt").toUpperCase())}</span>
        </button>
      `);
    });
    if (!previewSub.tracks.length) {
      rows.push(`<div class="sub-empty-hint">未在视频同目录发现同名或 Subs 外挂字幕（支持 .srt / .vtt / .ass / .ssa），可点击右上角「本地加载」。</div>`);
    }
    listEl.innerHTML = rows.join("");
    listEl.querySelectorAll("button[data-sub-idx]").forEach((el) => {
      el.onclick = () => {
        const idx = Number(el.dataset.subIdx);
        previewSub.activeIdx = Number.isFinite(idx) ? idx : -1;
        const vid = $("#modal-body video");
        if (vid) applyPreviewSubtitleTrack(vid);
        else syncPreviewSubUi();
      };
    });
  }

  function applyPreviewSubtitleTrack(videoEl) {
    if (!videoEl) {
      syncPreviewSubUi();
      return;
    }
    // Remove previous track DOM nodes and disable existing textTracks
    videoEl.querySelectorAll("track[data-novanas-sub]").forEach((t) => t.remove());
    if (videoEl.textTracks) {
      for (let i = 0; i < videoEl.textTracks.length; i++) {
        try { videoEl.textTracks[i].mode = "disabled"; } catch (_) {}
      }
    }
    clearPreviewSubBlobs();

    const tr = previewSub.activeIdx >= 0 ? previewSub.tracks[previewSub.activeIdx] : null;
    if (tr) {
      let srcUrl = "";
      if (tr.local) {
        const vttText = convertLocalSubtitleToVtt(tr.rawText, tr.ext, previewSub.offset || 0);
        const blob = new Blob([vttText], { type: "text/vtt;charset=utf-8" });
        srcUrl = URL.createObjectURL(blob);
        previewSub.blobUrls.push(srcUrl);
      } else {
        const params = new URLSearchParams();
        params.set("path", tr.path);
        if (tr.token) params.set("token", tr.token);
        if (previewSub.offset) params.set("offset", String(previewSub.offset));
        params.set("_t", String(Date.now()));
        srcUrl = `/api/files/subtitle?${params.toString()}`;
      }

      const trackEl = document.createElement("track");
      trackEl.dataset.novanasSub = "1";
      trackEl.kind = "subtitles";
      trackEl.label = tr.label || tr.name || "外挂字幕";
      trackEl.srclang = tr.lang || "zh";
      trackEl.src = srcUrl;
      trackEl.default = true;

      const enforceShowing = () => {
        if (!trackEl.isConnected) return;
        try {
          if (videoEl.textTracks) {
            for (let i = 0; i < videoEl.textTracks.length; i++) {
              const tt = videoEl.textTracks[i];
              tt.mode = tt === trackEl.track ? "showing" : "disabled";
            }
          }
          if (trackEl.track) trackEl.track.mode = "showing";
        } catch (_) {}
      };
      trackEl.addEventListener("load", enforceShowing, { once: true });
      videoEl.addEventListener("loadedmetadata", enforceShowing, { once: true });
      videoEl.appendChild(trackEl);
      enforceShowing();
      setTimeout(enforceShowing, 120);
    }
    syncPreviewSubUi();
  }

  async function loadPreviewSubtitles(item, videoEl, preserve = false) {
    if (preserve && previewSub.videoPath === item.path) {
      applyPreviewSubtitleTrack(videoEl);
      return;
    }
    const myReq = ++previewSub.reqId;
    clearPreviewSubBlobs();
    previewSub.videoPath = item.path || "";
    previewSub.tracks = [];
    previewSub.activeIdx = -1;
    previewSub.offset = 0;
    syncPreviewSubUi();

    try {
      const q = new URLSearchParams({ path: item.path || "" });
      if (item.token) q.set("token", item.token);
      const data = await api(`/api/files/subtitles?${q.toString()}`);
      if (myReq !== previewSub.reqId || !videoEl || !videoEl.isConnected) return;
      previewSub.tracks = Array.isArray(data.subtitles) ? data.subtitles : [];
      const defIdx = typeof data.default_index === "number" ? data.default_index : -1;
      previewSub.activeIdx = defIdx >= 0 && defIdx < previewSub.tracks.length ? defIdx : -1;
      applyPreviewSubtitleTrack(videoEl);
      if (previewSub.activeIdx >= 0) {
        const picked = previewSub.tracks[previewSub.activeIdx];
        toast(`已加载外挂字幕：${picked.name}`);
      }
    } catch (_) {
      if (myReq === previewSub.reqId) syncPreviewSubUi();
    }
  }

  function renderCurrentPreview(forcedVideoMode = "", opts = {}) {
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
    const subBtn = $("#modal-sub-btn");
    const body = $("#modal-body");
    closePreviewSubPanel();
    if (item.category === "video") {
      const mode = forcedVideoMode || (REMUX_DEFAULT_EXTS.test(item.path || item.name || "") ? "remux" : "raw");
      const ssParam = (mode !== "raw" && opts.resumeTime && opts.resumeTime > 1)
        ? `&ss=${encodeURIComponent(opts.resumeTime.toFixed(1))}`
        : "";
      const playUrl = mode === "raw"
        ? rawUrl
        : `/api/files/remux?path=${encodeURIComponent(item.path)}&mode=${mode}${ssParam}`;
      if (subBtn) subBtn.classList.remove("hidden");
      if (modeBtn) {
        modeBtn.classList.remove("hidden");
        modeBtn.textContent = VIDEO_MODE_META[mode].label;
        modeBtn.onclick = () => {
          const nxt = VIDEO_MODE_META[mode].next;
          const curVid = body.querySelector("video");
          const curTime = curVid && Number.isFinite(curVid.currentTime) ? curVid.currentTime : 0;
          toast(`切换为：${VIDEO_MODE_META[nxt].label}`);
          renderCurrentPreview(nxt, { preserveSub: true, resumeTime: mode === "raw" ? curTime : 0 });
        };
      }
      body.innerHTML = `<video src="${playUrl}" controls autoplay playsinline></video>`;
      const vid = body.querySelector("video");
      if (vid) {
        const savedVol = getSavedVideoVolume();
        if (savedVol !== null) {
          try { vid.volume = savedVol; } catch (_) {}
        }
        if (mode === "raw" && opts.resumeTime && opts.resumeTime > 1) {
          vid.addEventListener("loadedmetadata", () => {
            try {
              if (Number.isFinite(vid.duration) && opts.resumeTime < vid.duration - 1) {
                vid.currentTime = opts.resumeTime;
              }
            } catch (_) {}
          }, { once: true });
        }
        if (mode !== "transcode") {
          let noVideoSwitched = false;
          const checkNoVideoTrack = () => {
            if (noVideoSwitched || !vid.isConnected) return;
            if (vid.videoWidth > 0) return;
            if (!vid.paused && vid.readyState >= 2 && vid.currentTime >= 0.35) {
              noVideoSwitched = true;
              const t = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
              toast("检测到浏览器不支持该视频编码（无画面），已自动切换「🔄 兼容转码」");
              renderCurrentPreview("transcode", { preserveSub: true, resumeTime: t });
            }
          };
          vid.addEventListener("timeupdate", checkNoVideoTrack);
          vid.addEventListener("playing", () => setTimeout(checkNoVideoTrack, 550), { once: true });
        }
        vid.onerror = () => {
          if (mode === "transcode") {
            toast("兼容转码失败，请尝试切换「📦 原画直出」或下载本地播放");
          } else if (mode === "remux") {
            toast("实时转封装播放失败，可点右上角切换「🔄 兼容转码」");
          } else if (mode === "raw") {
            toast("原画格式浏览器不兼容，点右上角可切换「⚡ 实时转封装」或「🔄 兼容转码」");
          }
        };
        loadPreviewSubtitles(item, vid, !!opts.preserveSub);
      }
    } else if (/\.pdf$/i.test(item.name || item.path || "")) {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
      if (modeBtn) {
        modeBtn.classList.remove("hidden");
        modeBtn.textContent = "↗ 新标签页打开";
        modeBtn.onclick = () => window.open(rawUrl, "_blank");
      }
      body.innerHTML = `<iframe class="pdf-preview-frame" src="${rawUrl}#view=FitH" title="${escapeHtml(item.name || "PDF 预览")}"></iframe>`;
    } else if (item.category === "audio") {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
      if (modeBtn) modeBtn.classList.add("hidden");
      body.innerHTML = `<div style="text-align:center;width:100%;padding:32px;">${svgFileIcon("audio", 56)}<div style="margin-top:20px;"><audio src="${rawUrl}" controls autoplay style="width:88%;max-width:480px;"></audio></div></div>`;
    } else {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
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
    hidePreviewVideoOsd();
    previewSub.reqId++;
    previewSub.videoPath = "";
    previewSub.tracks = [];
    previewSub.activeIdx = -1;
    previewSub.offset = 0;
    clearPreviewSubBlobs();
    closePreviewSubPanel();
    $("#modal-sub-btn")?.classList.add("hidden");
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

  const notesLive = {
    es: null,
    pollTimer: null,
    version: 0,
    renderSig: "",
    loading: null,
  };

  function notesSignature(notes) {
    return (notes || []).map((n) => `${n.id || ""}|${n.type || "text"}|${n.created || 0}|${n.expires_at || 0}|${n.stored_name || ""}|${n.size || 0}|${n.text || ""}`).join("\n");
  }

  function applyNotesPayload(data, opts = {}) {
    if (!data || typeof data !== "object") return;
    if (typeof data.version === "number" && data.version > notesLive.version) {
      notesLive.version = data.version;
    }
    renderNotes(data.notes || [], opts);
  }

  function isNotesLiveEligible() {
    const appView = $("#app-view");
    return !document.hidden && appView && !appView.classList.contains("hidden") && (state.activePage || "home") === "home";
  }

  function startNotesFallbackPoll() {
    if (notesLive.pollTimer) return;
    notesLive.pollTimer = setInterval(() => {
      if (!isNotesLiveEligible()) {
        stopNotesLive();
        return;
      }
      loadNotes();
    }, 4000);
  }

  function stopNotesFallbackPoll() {
    if (notesLive.pollTimer) {
      clearInterval(notesLive.pollTimer);
      notesLive.pollTimer = null;
    }
  }

  function stopNotesLive() {
    if (notesLive.es) {
      try { notesLive.es.close(); } catch (_) {}
      notesLive.es = null;
    }
    stopNotesFallbackPoll();
  }

  function syncNotesLive() {
    if (!isNotesLiveEligible()) {
      stopNotesLive();
      return;
    }
    loadNotes();
    if (typeof EventSource === "undefined") {
      startNotesFallbackPoll();
      return;
    }
    if (notesLive.es && notesLive.es.readyState !== EventSource.CLOSED) return;
    stopNotesLive();
    try {
      const es = new EventSource(`/api/notes/stream?since=${encodeURIComponent(notesLive.version)}`);
      notesLive.es = es;
      es.addEventListener("open", () => {
        stopNotesFallbackPoll();
      });
      es.addEventListener("notes", (ev) => {
        try {
          const data = JSON.parse(ev.data || "{}");
          applyNotesPayload(data);
        } catch (_) {}
      });
      es.addEventListener("error", () => {
        if (!isNotesLiveEligible()) {
          stopNotesLive();
          return;
        }
        startNotesFallbackPoll();
        if (es.readyState === EventSource.CLOSED) {
          notesLive.es = null;
        }
      });
    } catch (_) {
      notesLive.es = null;
      startNotesFallbackPoll();
    }
  }

  document.addEventListener("visibilitychange", syncNotesLive);
  window.addEventListener("focus", () => {
    if (isNotesLiveEligible()) loadNotes();
  });
  window.addEventListener("pagehide", stopNotesLive);

  async function loadNotes() {
    const box = $("#notes-list");
    if (!box) return;
    if (notesLive.loading) return notesLive.loading;
    notesLive.loading = (async () => {
      try {
        const data = await api("/api/notes");
        applyNotesPayload(data);
      } catch (_) {}
      finally {
        notesLive.loading = null;
      }
    })();
    return notesLive.loading;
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
        applyNotesPayload(data, { force: true });
        toast(`已同步「${file.name}」（24小时后自动释放）`);
      } catch (e) {
        toast(e.message || "上传失败");
      }
    }
  }

  function renderNotes(notes, opts = {}) {
    const box = $("#notes-list");
    if (!box) return;
    const list = Array.isArray(notes) ? notes : [];
    const sig = notesSignature(list);
    if (!opts.force && sig === notesLive.renderSig && box.children.length > 0) return;
    notesLive.renderSig = sig;
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="padding:10px 0;">暂无临时剪贴板内容，支持文字、截图和 ≤50MB 文件（24小时自动释放）</div>`;
      return;
    }
    box.innerHTML = "";
    for (const n of list) {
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
          applyNotesPayload(res, { force: true });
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
          applyNotesPayload(res, { force: true });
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
          applyNotesPayload(res, { force: true });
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

    if (lanEl) lanEl.textContent = d.lan_addr || "—";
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
    const addr = pxState.data?.lan_addr;
    if (!addr) return toast("正在获取局域网代理地址");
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

  // ================= Root Hardware & Advanced Services Console =================
  let rootctlData = null;
  let _lastRootctlFetchTs = 0;

  function _fmtAghPauseText(agh) {
    if (!agh || !agh.running) return { pill: "未运行", cls: "off", btn: "已停用" };
    if (agh.protection_enabled) return { pill: "防护中", cls: "ok", btn: "暂停 5 分钟" };
    const ms = Number(agh.protection_disabled_duration || 0);
    if (ms > 0) {
      const mins = Math.max(1, Math.ceil(ms / 60000));
      return { pill: `已暂停 ${mins}m`, cls: "paused", btn: "恢复拦截" };
    }
    return { pill: "已关闭", cls: "paused", btn: "恢复拦截" };
  }

  function renderRootctl(data) {
    rootctlData = data || null;
    const badge = $("#rootctl-badge");
    const lanIp = (data && data.lan_ip) || state.ip || "192.168.1.222";
    const homeBar = $("#home-adguard-bar");
    if (!data || !data.root_active) {
      if (homeBar) homeBar.classList.add("hidden");
      if (badge) badge.textContent = "未检测到 Root 守护";
      if ($("#rc-bat-sub")) $("#rc-bat-sub").textContent = data?.error || "Root 硬件守护未运行";
      return;
    }
    const b = data.battery || {};
    const g = b.guard || {};
    const c = data.cpu || {};
    const s = data.services || {};
    const agh = data.adguard || {};
    const gw = data.gateway || {};
    if (badge) {
      badge.textContent = gw.active
        ? "Magisk Root · 旁路由在线"
        : (s.native_chroot ? "Magisk Root · 原生 chroot" : "Magisk Root 在线");
    }

    // Home dashboard AdGuard & Side-Router strip
    if (homeBar) {
      homeBar.classList.remove("hidden");
      const st = _fmtAghPauseText(agh);
      const pill = $("#home-agh-pill");
      if (pill) {
        pill.textContent = st.pill;
        pill.className = `home-netguard-pill ${st.cls}`;
      }
      const gwPill = $("#home-gw-pill");
      if (gwPill) {
        gwPill.classList.toggle("hidden", !gw.active);
        gwPill.textContent = `旁路由 ${lanIp}`;
      }
      const statsEl = $("#home-agh-stats");
      if (statsEl) {
        if (agh.running) {
          const q = Number(agh.num_queries || 0).toLocaleString();
          const blk = Number(agh.num_blocked || 0).toLocaleString();
          const ratio = Number(agh.block_ratio || 0).toFixed(1);
          const ms = Number(agh.avg_ms || 0).toFixed(1);
          statsEl.textContent = `今日拦截 ${blk} (${ratio}%) · 查询 ${q} · 响应 ${ms}ms`;
        } else {
          statsEl.textContent = "AdGuard Home 未运行 · 可在设置中一键重启";
        }
      }
      const homePauseBtn = $("#btn-home-agh-pause");
      if (homePauseBtn) {
        homePauseBtn.textContent = st.btn;
        homePauseBtn.disabled = !agh.running;
        homePauseBtn.classList.toggle("btn-primary", agh.running && !agh.protection_enabled);
        homePauseBtn.classList.toggle("btn-soft", !agh.running || !!agh.protection_enabled);
      }
      if ($("#btn-home-agh-open")) {
        $("#btn-home-agh-open").href = `http://${lanIp}:3053/`;
      }
    }
    const chgText = b.charger_enabled ? (b.status === "Charging" ? "充电中" : "已通电") : "已硬件停充";
    if ($("#rc-bat-sub")) {
      $("#rc-bat-sub").textContent = `${b.capacity ?? "--"}% · ${b.temp_c ?? "--"}°C · ${chgText}（保护 ${g.start_pct ?? 60}%–${g.stop_pct ?? 75}%）`;
    }
    if ($("#rc-bat-meta")) {
      $("#rc-bat-meta").textContent = `状态：${b.status || "--"} · 健康：${b.health || "--"} · 电压：${b.voltage_v ?? "--"}V · 电流：${b.current_ma ?? "--"}mA · 循环：${b.cycle_count ?? "--"} 次`;
    }
    if ($("#rc-stop-pct") && document.activeElement !== $("#rc-stop-pct")) $("#rc-stop-pct").value = g.stop_pct ?? 75;
    if ($("#rc-start-pct") && document.activeElement !== $("#rc-start-pct")) $("#rc-start-pct").value = g.start_pct ?? 60;
    if ($("#rc-max-temp") && document.activeElement !== $("#rc-max-temp")) $("#rc-max-temp").value = Math.round((g.max_temp ?? 420) / 10);
    const chgBtn = $("#btn-rc-chg-toggle");
    if (chgBtn) {
      chgBtn.textContent = b.charger_enabled ? "立即停充" : "恢复充电";
    }

    const govNameMap = { powersave: "节能", interactive: "均衡", performance: "性能", conservative: "保守", ondemand: "按需" };
    const curGov = c.little_governor || "--";
    if ($("#rc-cpu-sub")) {
      $("#rc-cpu-sub").textContent = `当前：${govNameMap[curGov] || curGov} (${curGov}) · 大核 ${c.big_governor || "--"}`;
    }
    $$("#rc-cpu-btns button[data-rc-gov]").forEach((btn) => {
      const active = btn.dataset.rcGov === curGov;
      btn.classList.toggle("btn-primary", active);
      btn.classList.toggle("btn-soft", !active);
    });

    const aghSt = _fmtAghPauseText(agh);
    if ($("#rc-agh-sub")) {
      if (s.adguardhome) {
        const q = Number(agh.num_queries || 0).toLocaleString();
        const blk = Number(agh.num_blocked || 0).toLocaleString();
        const ratio = Number(agh.block_ratio || 0).toFixed(1);
        $("#rc-agh-sub").textContent = `${aghSt.pill} · 今日拦截 ${blk} (${ratio}%) / 查询 ${q} · DNS ${lanIp}:53`;
      } else {
        $("#rc-agh-sub").textContent = "未运行 · 点击右侧重启";
      }
    }
    const rcPauseBtn = $("#btn-rc-agh-pause");
    if (rcPauseBtn) {
      rcPauseBtn.textContent = aghSt.btn;
      rcPauseBtn.disabled = !s.adguardhome;
      rcPauseBtn.classList.toggle("btn-primary", s.adguardhome && !agh.protection_enabled);
      rcPauseBtn.classList.toggle("btn-soft", !s.adguardhome || !!agh.protection_enabled);
    }
    if ($("#btn-rc-agh-open")) {
      $("#btn-rc-agh-open").href = `http://${lanIp}:3053/`;
    }

    if ($("#rc-gw-sub")) {
      $("#rc-gw-sub").textContent = gw.active
        ? `已开启 · 网关 ${lanIp} · redir :${gw.redir_port || 7892}${gw.dns_hijack ? " · DNS 劫持" : ""}${gw.block_quic ? " · 禁 QUIC" : ""}`
        : (gw.redir_port_up ? `未开启 · 点击展开一键启用透明网关` : `Mihomo redir :${gw.redir_port || 7892} 未监听`);
    }
    if ($("#rc-gw-guide")) {
      $("#rc-gw-guide").textContent = `在路由器 DHCP 或手机/电脑网络设置中，将「网关」和「DNS」都设为 ${lanIp}，设备无需手动填 HTTP 代理即可自动分流科学上网 + 全屋去广告。`;
    }
    if ($("#rc-gw-dns-hijack")) $("#rc-gw-dns-hijack").checked = !!gw.dns_hijack;
    if ($("#rc-gw-block-quic")) $("#rc-gw-block-quic").checked = !!gw.block_quic;
    const gwBtn = $("#btn-rc-gw-toggle");
    if (gwBtn) {
      gwBtn.textContent = gw.active ? "关闭旁路由" : "开启旁路由";
      gwBtn.classList.toggle("btn-danger", !!gw.active);
      gwBtn.classList.toggle("btn-primary", !gw.active);
    }

    if ($("#rc-smb-sub")) {
      const chrootTag = s.native_chroot ? "原生 chroot" : "proot";
      $("#rc-smb-sub").textContent = s.smb
        ? `运行中 · \\\\${lanIp}\\NovaNAS · ${chrootTag} (qB ${s.qbittorrent ? "✓" : "✕"} / DLNA ${s.minidlna ? "✓" : "✕"})`
        : `SMB 未运行 · ${chrootTag}`;
    }

    if ($("#rc-guard-sub")) {
      $("#rc-guard-sub").textContent = `电池守护 ${s.battery_guard ? "✓" : "✕"} · 网络看门狗 ${s.net_watchdog ? "✓" : "✕"} · 内核唤醒锁 ${s.kernel_wakelock ? "✓" : "✕"}`;
    }
    if ($("#rc-guard-logs")) {
      const bLogs = (data.logs?.battery_guard || []).join("\n") || "暂无电池守护记录";
      const nLogs = (data.logs?.net_watchdog || []).join("\n") || "暂无网络看门狗记录";
      const gLogs = (data.logs?.gateway || []).join("\n") || "暂无旁路由切换记录";
      $("#rc-guard-logs").textContent = `[电池防鼓包守护]\n${bLogs}\n\n[Wi-Fi 断网自愈看门狗]\n${nLogs}\n\n[旁路由透明网关]\n${gLogs}`;
    }

    // Sync Overview Hardware Control Modal (#hwctrl-modal)
    renderHwctrlModal(data);
  }

  let _hwctrlTab = "cpu";
  const _hwctrlTitles = { cpu: "处理器性能与系统守护", battery: "电池防鼓包与充电控制", net: "网络与高级服务中心" };

  function setHwctrlTab(tab) {
    _hwctrlTab = tab in _hwctrlTitles ? tab : "cpu";
    if ($("#hwctrl-title")) $("#hwctrl-title").textContent = _hwctrlTitles[_hwctrlTab];
    $$("#hwctrl-tabs .hwctrl-tab").forEach((b) => b.classList.toggle("active", b.dataset.hwtab === _hwctrlTab));
    ["cpu", "battery", "net"].forEach((k) => {
      $(`#hw-pane-${k}`)?.classList.toggle("hidden", k !== _hwctrlTab);
    });
  }

  function renderHwctrlModal(data) {
    if (!$("#hwctrl-modal")) return;
    const lanIp = (data && data.lan_ip) || state.ip || "192.168.1.222";
    const offline = $("#hwctrl-offline");
    const badge = $("#hwctrl-badge");
    if (!data || !data.root_active) {
      if (offline) offline.classList.remove("hidden");
      if (badge) badge.textContent = "Root 未在线";
      return;
    }
    if (offline) offline.classList.add("hidden");
    const b = data.battery || {};
    const g = b.guard || {};
    const c = data.cpu || {};
    const s = data.services || {};
    const agh = data.adguard || {};
    const gw = data.gateway || {};

    if (badge) badge.textContent = gw.active ? "Root · 旁路由在线" : "Magisk Root 在线";

    // CPU tab
    const govNameMap = { powersave: "节能", interactive: "均衡", performance: "性能", conservative: "保守", ondemand: "按需" };
    const curGov = c.little_governor || "--";
    if ($("#hw-cpu-sub")) $("#hw-cpu-sub").textContent = `当前：${govNameMap[curGov] || curGov} (${curGov}) · 大核 ${c.big_governor || "--"}`;
    $$("#hw-cpu-btns .hwctrl-gov-card").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.hwGov === curGov);
    });
    if ($("#hw-guard-sub")) {
      $("#hw-guard-sub").textContent = `电池守护 ${s.battery_guard ? "✓" : "✕"} · 网络看门狗 ${s.net_watchdog ? "✓" : "✕"} · 内核唤醒锁 ${s.kernel_wakelock ? "✓" : "✕"}`;
    }
    if ($("#hw-guard-logs")) {
      const bLogs = (data.logs?.battery_guard || []).join("\n") || "暂无电池守护记录";
      const nLogs = (data.logs?.net_watchdog || []).join("\n") || "暂无网络看门狗记录";
      const gLogs = (data.logs?.gateway || []).join("\n") || "暂无旁路由切换记录";
      $("#hw-guard-logs").textContent = `[电池防鼓包守护]\n${bLogs}\n\n[Wi-Fi 断网自愈看门狗]\n${nLogs}\n\n[旁路由透明网关]\n${gLogs}`;
    }

    // Battery tab
    const chgText = b.charger_enabled ? (b.status === "Charging" ? "充电中" : "已通电") : "已硬件停充";
    if ($("#hw-bat-sub")) $("#hw-bat-sub").textContent = `${b.capacity ?? "--"}% · ${b.temp_c ?? "--"}°C · ${chgText}（保护 ${g.start_pct ?? 60}%–${g.stop_pct ?? 75}%）`;
    if ($("#hw-bat-meta")) $("#hw-bat-meta").textContent = `状态：${b.status || "--"} · 健康：${b.health || "--"} · 电压：${b.voltage_v ?? "--"}V · 电流：${b.current_ma ?? "--"}mA · 循环：${b.cycle_count ?? "--"} 次`;
    if ($("#hw-stop-pct") && document.activeElement !== $("#hw-stop-pct")) $("#hw-stop-pct").value = g.stop_pct ?? 75;
    if ($("#hw-start-pct") && document.activeElement !== $("#hw-start-pct")) $("#hw-start-pct").value = g.start_pct ?? 60;
    if ($("#hw-max-temp") && document.activeElement !== $("#hw-max-temp")) $("#hw-max-temp").value = Math.round((g.max_temp ?? 420) / 10);
    if ($("#btn-hw-chg-toggle")) $("#btn-hw-chg-toggle").textContent = b.charger_enabled ? "立即停充" : "恢复充电";

    // Net tab (AdGuard + Side-Router + SMB)
    const aghSt = _fmtAghPauseText(agh);
    if ($("#hw-agh-pill")) {
      $("#hw-agh-pill").textContent = aghSt.pill;
      $("#hw-agh-pill").className = `home-netguard-pill ${aghSt.cls}`;
    }
    if ($("#hw-agh-sub")) {
      if (s.adguardhome) {
        const q = Number(agh.num_queries || 0).toLocaleString();
        const blk = Number(agh.num_blocked || 0).toLocaleString();
        const ratio = Number(agh.block_ratio || 0).toFixed(1);
        const ms = Number(agh.avg_ms || 0).toFixed(1);
        $("#hw-agh-sub").textContent = `今日拦截 ${blk} (${ratio}%) · 查询 ${q} · 响应 ${ms}ms · DNS ${lanIp}:53`;
      } else {
        $("#hw-agh-sub").textContent = "未运行 · 点击下方重启";
      }
    }
    const hwPauseBtn = $("#btn-hw-agh-pause");
    if (hwPauseBtn) {
      hwPauseBtn.textContent = aghSt.btn;
      hwPauseBtn.disabled = !s.adguardhome;
      hwPauseBtn.classList.toggle("btn-primary", s.adguardhome && !agh.protection_enabled);
      hwPauseBtn.classList.toggle("btn-soft", !s.adguardhome || !!agh.protection_enabled);
    }
    if ($("#btn-hw-agh-open")) $("#btn-hw-agh-open").href = `http://${lanIp}:3053/`;

    if ($("#hw-gw-pill")) {
      $("#hw-gw-pill").textContent = gw.active ? "已开启" : "未开启";
      $("#hw-gw-pill").className = `home-netguard-pill ${gw.active ? "gw" : "off"}`;
    }
    if ($("#hw-gw-sub")) {
      $("#hw-gw-sub").textContent = gw.active
        ? `网关 ${lanIp} · redir :${gw.redir_port || 7892}${gw.dns_hijack ? " · DNS 劫持" : ""}${gw.block_quic ? " · 禁 QUIC" : ""}`
        : (gw.redir_port_up ? "透明网关未开启" : `Mihomo redir :${gw.redir_port || 7892} 未监听`);
    }
    if ($("#hw-gw-guide")) {
      $("#hw-gw-guide").textContent = `设备网关与 DNS 设为 ${lanIp}（代理选「无」）即可自动分流 + 全屋去广告。`;
    }
    if ($("#hw-gw-dns-hijack")) $("#hw-gw-dns-hijack").checked = !!gw.dns_hijack;
    if ($("#hw-gw-block-quic")) $("#hw-gw-block-quic").checked = !!gw.block_quic;
    const hwGwBtn = $("#btn-hw-gw-toggle");
    if (hwGwBtn) {
      hwGwBtn.textContent = gw.active ? "关闭旁路由" : "开启旁路由";
      hwGwBtn.classList.toggle("btn-danger", !!gw.active);
      hwGwBtn.classList.toggle("btn-primary", !gw.active);
    }

    if ($("#hw-smb-sub")) {
      const chrootTag = s.native_chroot ? "原生 chroot" : "proot";
      $("#hw-smb-sub").textContent = s.smb
        ? `运行中 · \\\\${lanIp}\\NovaNAS · ${chrootTag} (qB ${s.qbittorrent ? "✓" : "✕"} / DLNA ${s.minidlna ? "✓" : "✕"})`
        : `SMB 未运行 · ${chrootTag}`;
    }
  }

  function openHwctrlModal(tab) {
    setHwctrlTab(tab);
    const m = $("#hwctrl-modal");
    if (!m) return;
    resetFloatingModalPos(m);
    m.classList.remove("hidden");
    initFloatingModalDrag(m);
    syncNavGuard();
    loadRootctlStatus(true);
  }

  function closeHwctrlModal() {
    $("#hwctrl-modal")?.classList.add("hidden");
  }

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("#hwctrl-modal") && !$("#hwctrl-modal").classList.contains("hidden")) {
      closeHwctrlModal();
    } else if ($("#storage-modal") && !$("#storage-modal").classList.contains("hidden")) {
      closeStorageModal();
    }
  });

  $("#card-home-cpu")?.addEventListener("click", () => openHwctrlModal("cpu"));
  $("#card-home-battery")?.addEventListener("click", () => openHwctrlModal("battery"));
  $("#card-home-net")?.addEventListener("click", () => openHwctrlModal("net"));
  $("#btn-hwctrl-close")?.addEventListener("click", closeHwctrlModal);
  $("#hwctrl-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#hwctrl-modal")) closeHwctrlModal();
  });
  $("#btn-hwctrl-refresh")?.addEventListener("click", async () => {
    await loadRootctlStatus(true);
    toast("已刷新硬件与服务状态");
  });
  $$("#hwctrl-tabs .hwctrl-tab").forEach((btn) => {
    btn.addEventListener("click", () => setHwctrlTab(btn.dataset.hwtab));
  });
  $$("#hw-cpu-btns .hwctrl-gov-card").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gov = btn.dataset.hwGov;
      try {
        const res = await api("/api/rootctl/cpu", { method: "POST", body: JSON.stringify({ governor: gov }) });
        if (res.status) renderRootctl(res.status);
        toast(`CPU 调度已切换为：${btn.querySelector(".hwctrl-gov-name")?.textContent || gov}`);
      } catch (err) { toast(err.message || "切换 CPU 调度失败"); }
    });
  });
  $("#btn-hw-bat-save")?.addEventListener("click", async () => {
    const stop_pct = parseInt($("#hw-stop-pct")?.value || "75", 10);
    const start_pct = parseInt($("#hw-start-pct")?.value || "60", 10);
    const max_temp = Math.round(parseFloat($("#hw-max-temp")?.value || "42") * 10);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ stop_pct, start_pct, max_temp }),
      });
      if (res.status) renderRootctl(res.status);
      toast(`已保存防鼓包阈值：${start_pct}%–${stop_pct}% / ${Math.round(max_temp / 10)}°C`);
    } catch (err) { toast(err.message || "保存失败"); }
  });
  $("#btn-hw-chg-toggle")?.addEventListener("click", async () => {
    const curEnabled = !!(rootctlData?.battery?.charger_enabled);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ charger_enabled: !curEnabled }),
      });
      if (res.status) renderRootctl(res.status);
      toast(!curEnabled ? "已恢复硬件充电" : "已硬件暂停充电");
    } catch (err) { toast(err.message || "切换充电开关失败"); }
  });
  $("#btn-hw-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-hw-agh-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "adguardhome", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("AdGuard Home 已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-hw-gw-toggle")?.addEventListener("click", async () => {
    const nextEnabled = !(rootctlData?.gateway?.active);
    const dns_hijack = !!$("#hw-gw-dns-hijack")?.checked;
    const block_quic = !!$("#hw-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast(nextEnabled ? "全家无感旁路由已开启" : "旁路由透明网关已关闭");
    } catch (err) { toast(err.message || "切换旁路由失败"); }
  });
  $("#btn-hw-gw-save")?.addEventListener("click", async () => {
    const enabled = !!(rootctlData?.gateway?.active ?? true);
    const dns_hijack = !!$("#hw-gw-dns-hijack")?.checked;
    const block_quic = !!$("#hw-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast("旁路由选项已保存并应用");
    } catch (err) { toast(err.message || "保存旁路由选项失败"); }
  });
  $("#btn-hw-smb-copy")?.addEventListener("click", () => {
    const ip = rootctlData?.lan_ip || state.ip || "192.168.1.222";
    copyText(`\\\\${ip}\\NovaNAS`);
  });
  $("#btn-hw-smb-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "smb", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("SMB 共享服务已重启");
    } catch (err) { toast(err.message || "重启 SMB 失败"); }
  });
  $("#btn-hw-chroot-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "chroot", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("原生 chroot 服务（qB / MiniDLNA / SMB）已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-hw-reboot-root")?.addEventListener("click", async () => {
    if (!confirm("确认立即执行「带 Root 安全重启 (reboot recovery)」？\n重启约需 40 秒，开机后所有 NAS 服务、AdGuard、SMB 与防鼓包守护将自动恢复。")) return;
    try {
      await api("/api/rootctl/reboot", { method: "POST", body: JSON.stringify({ mode: "recovery" }) });
      toast("已发送带 Root 重启指令，请等待约 40 秒后刷新页面");
    } catch (err) { toast(err.message || "重启指令发送失败"); }
  });

  async function loadRootctlStatus(force = false) {
    if (!$("#rootctl-group") && !$("#home-adguard-bar")) return;
    const now = Date.now();
    if (!force && now - _lastRootctlFetchTs < 15000) return;
    _lastRootctlFetchTs = now;
    try {
      const d = await api("/api/rootctl/status");
      renderRootctl(d);
    } catch (e) {
      renderRootctl({ root_active: false, error: e.message });
    }
  }

  async function toggleAdguardProtection() {
    const agh = rootctlData?.adguard || {};
    const action = agh.protection_enabled ? "pause" : "enable";
    try {
      const res = await api("/api/rootctl/adguard", {
        method: "POST",
        body: JSON.stringify(action === "pause" ? { action: "pause", minutes: 5 } : { action: "enable" }),
      });
      if (res.status) renderRootctl(res.status);
      toast(action === "pause" ? "已暂停全屋去广告 5 分钟（到期自动恢复）" : "已立即恢复 AdGuard Home 去广告防护");
    } catch (err) { toast(err.message || "切换去广告状态失败"); }
  }

  $("#btn-home-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-rc-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-home-gw-jump")?.addEventListener("click", () => {
    switchPage("settings");
    setTimeout(() => {
      const el = $("#rc-gw-details");
      if (el) {
        el.open = true;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 180);
  });
  $("#btn-rc-gw-toggle")?.addEventListener("click", async () => {
    const nextEnabled = !(rootctlData?.gateway?.active);
    const dns_hijack = !!$("#rc-gw-dns-hijack")?.checked;
    const block_quic = !!$("#rc-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast(nextEnabled ? "全家无感旁路由已开启" : "旁路由透明网关已关闭");
    } catch (err) { toast(err.message || "切换旁路由失败"); }
  });
  $("#btn-rc-gw-save")?.addEventListener("click", async () => {
    const enabled = !!(rootctlData?.gateway?.active ?? true);
    const dns_hijack = !!$("#rc-gw-dns-hijack")?.checked;
    const block_quic = !!$("#rc-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast("旁路由选项已保存并应用");
    } catch (err) { toast(err.message || "保存旁路由选项失败"); }
  });

  $("#btn-rc-refresh")?.addEventListener("click", async () => {
    await loadRootctlStatus(true);
    toast("已刷新 Root 硬件状态");
  });
  $("#btn-rc-bat-save")?.addEventListener("click", async () => {
    const stop_pct = parseInt($("#rc-stop-pct")?.value || "75", 10);
    const start_pct = parseInt($("#rc-start-pct")?.value || "60", 10);
    const max_temp = Math.round(parseFloat($("#rc-max-temp")?.value || "42") * 10);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ stop_pct, start_pct, max_temp }),
      });
      if (res.status) renderRootctl(res.status);
      toast(`已保存防鼓包阈值：${start_pct}%–${stop_pct}% / ${Math.round(max_temp / 10)}°C`);
    } catch (err) { toast(err.message || "保存失败"); }
  });
  $("#btn-rc-chg-toggle")?.addEventListener("click", async () => {
    const curEnabled = !!(rootctlData?.battery?.charger_enabled);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ charger_enabled: !curEnabled }),
      });
      if (res.status) renderRootctl(res.status);
      toast(!curEnabled ? "已恢复硬件充电" : "已硬件暂停充电");
    } catch (err) { toast(err.message || "切换充电开关失败"); }
  });
  $$("#rc-cpu-btns button[data-rc-gov]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gov = btn.dataset.rcGov;
      try {
        const res = await api("/api/rootctl/cpu", {
          method: "POST",
          body: JSON.stringify({ governor: gov }),
        });
        if (res.status) renderRootctl(res.status);
        toast(`CPU 调度已切换为：${btn.textContent} (${gov})`);
      } catch (err) { toast(err.message || "切换 CPU 调度失败"); }
    });
  });
  $("#btn-rc-agh-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "adguardhome", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("AdGuard Home 已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-rc-smb-copy")?.addEventListener("click", () => {
    const ip = rootctlData?.lan_ip || state.ip || "192.168.1.222";
    copyText(`\\\\${ip}\\NovaNAS`);
  });
  $("#btn-rc-smb-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "smb", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("SMB 共享服务已重启");
    } catch (err) { toast(err.message || "重启 SMB 失败"); }
  });
  $("#btn-rc-chroot-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "chroot", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("原生 chroot 服务（qB / MiniDLNA / SMB）已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-rc-reboot-root")?.addEventListener("click", async () => {
    if (!confirm("确认立即执行「带 Root 安全重启 (reboot recovery)」？\n重启约需 40 秒，开机后所有 NAS 服务、AdGuard、SMB 与防鼓包守护将自动恢复。")) return;
    try {
      await api("/api/rootctl/reboot", { method: "POST", body: JSON.stringify({ mode: "recovery" }) });
      toast("已发送带 Root 重启指令，请等待约 40 秒后刷新页面");
    } catch (err) { toast(err.message || "重启指令发送失败"); }
  });

  // ================= NovaNAS 备忘录 / 记事本 (Memos Studio) =================
  const memoState = {
    memos: [],
    folders: ["生活", "工作", "灵感", "清单"],
    stats: { total: 0, pinned: 0, todo: 0, trashed: 0 },
    filter: "all", // all | pinned | todo | trash | folder:<name>
    search: "",
    activeId: "",
    mode: window.innerWidth > 820 ? "split" : "edit", // edit | split | preview
    dirty: false,
    saving: false,
    saveTimer: null,
    draftTags: [],
    draftColor: "default",
    draftPinned: false,
    draftKind: "doc",
    draftCanvas: { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] },
    selectedNodeId: "",
    editingNodeId: "",
  };

  function _memoEsc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _memoRelTime(ts) {
    if (!ts) return "";
    const now = Math.floor(Date.now() / 1000);
    const diff = Math.max(0, now - Number(ts));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
    const d = new Date(Number(ts) * 1000);
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${m}-${day}`;
  }

  function _memoRenderLatex(expr, displayMode) {
    const clean = String(expr || "").trim();
    if (!clean) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        const html = window.katex.renderToString(clean, { displayMode: !!displayMode, throwOnError: false, strict: false });
        return displayMode
          ? `<div class="memo-math-block">${html}</div>`
          : `<span class="memo-math-inline">${html}</span>`;
      } catch (_) {}
    }
    return displayMode
      ? `<div class="memo-math-block"><code>$$${_memoEsc(clean)}$$</code></div>`
      : `<code>$${_memoEsc(clean)}$</code>`;
  }

  function _memoInlineMd(s, imgCounter) {
    const parts = String(s || "").split(/(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\$\$[^$]+\$\$|\$(?!\s)(?:\\.|[^$\\])+(?<!\s)\$)/g);
    return parts.map((part) => {
      if (!part) return "";
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        return `<code>${_memoEsc(part.slice(1, -1))}</code>`;
      }
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        return _memoRenderLatex(part.slice(2, -2), true);
      }
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        return _memoRenderLatex(part.slice(1, -1), false);
      }
      const mImg = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (mImg) {
        const rawAltAll = mImg[1] || "";
        const rawUrl = mImg[2].trim();
        if (rawUrl.startsWith("/api/files/raw?path=") || /^https?:\/\//i.test(rawUrl)) {
          let altText = rawAltAll;
          let widthAttr = "";
          const mW = rawAltAll.trim().match(/^(.*?)\|(\d{2,4}%?)$/);
          if (mW) {
            altText = mW[1].trim();
            const wv = mW[2];
            widthAttr = ` style="width:${wv.endsWith("%") ? wv : wv + "px"};"`;
          }
          const idx = imgCounter ? imgCounter.n++ : 0;
          const safeUrl = _memoEsc(rawUrl);
          const safeAlt = _memoEsc(altText);
          return `<span class="memo-img-box" data-img-idx="${idx}" data-img-url="${safeUrl}">` +
            `<img class="memo-preview-img" src="${safeUrl}" alt="${safeAlt}"${widthAttr} loading="lazy" />` +
            `<span class="memo-img-tools">` +
              `<button type="button" class="memo-img-tbtn" data-img-w="25%">25%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="50%">50%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="75%">75%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="100%">原宽</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-zoom="1" title="全屏放大">🔍</button>` +
            `</span>` +
            `<span class="memo-img-resizer" title="拖拽右下角缩放图片"></span>` +
            `<span class="memo-img-size-tip"></span>` +
          `</span>`;
        }
      }
      let h = _memoEsc(part);
      h = h.replace(/\\\$/g, "$");
      h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
      h = h.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
      h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return h;
    }).join("");
  }

  function renderMemoMarkdown(md) {
    const lines = String(md || "").split("\n");
    const out = [];
    const imgCounter = { n: 0 };
    let inCode = false;
    let codeBuf = [];
    let inMath = false;
    let mathBuf = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (inOl) { out.push("</ol>"); inOl = false; }
    };

    lines.forEach((rawLine, idx) => {
      if (!inMath && rawLine.trim().startsWith("```")) {
        closeLists();
        if (!inCode) {
          inCode = true;
          codeBuf = [];
        } else {
          out.push(`<pre><code>${_memoEsc(codeBuf.join("\n"))}</code></pre>`);
          inCode = false;
        }
        return;
      }
      if (inCode) {
        codeBuf.push(rawLine);
        return;
      }
      const trimmed = rawLine.trim();
      if (trimmed === "$$") {
        closeLists();
        if (!inMath) {
          inMath = true;
          mathBuf = [];
        } else {
          out.push(_memoRenderLatex(mathBuf.join("\n"), true));
          inMath = false;
        }
        return;
      }
      if (inMath) {
        mathBuf.push(rawLine);
        return;
      }
      if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
        closeLists();
        out.push(_memoRenderLatex(trimmed.slice(2, -2), true));
        return;
      }
      if (!trimmed) {
        closeLists();
        return;
      }
      if (/^([-*_]){3,}$/.test(trimmed)) {
        closeLists();
        out.push("<hr/>");
        return;
      }
      const mH = rawLine.match(/^(#{1,3})\s+(.+)$/);
      if (mH) {
        closeLists();
        const lv = mH[1].length;
        out.push(`<h${lv}>${_memoInlineMd(mH[2], imgCounter)}</h${lv}>`);
        return;
      }
      const mQ = rawLine.match(/^>\s?(.*)$/);
      if (mQ) {
        closeLists();
        out.push(`<blockquote>${_memoInlineMd(mQ[1], imgCounter)}</blockquote>`);
        return;
      }
      const mTodo = rawLine.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
      if (mTodo) {
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        const checked = mTodo[1].toLowerCase() === "x";
        out.push(
          `<li class="memo-todo-line ${checked ? "done" : ""}">` +
          `<input type="checkbox" class="memo-todo-cb" data-line="${idx}" ${checked ? "checked" : ""} />` +
          `<span>${_memoInlineMd(mTodo[2] || "", imgCounter)}</span></li>`
        );
        return;
      }
      const mUl = rawLine.match(/^\s*[-*+]\s+(.+)$/);
      if (mUl) {
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${_memoInlineMd(mUl[1], imgCounter)}</li>`);
        return;
      }
      const mOl = rawLine.match(/^\s*\d+\.\s+(.+)$/);
      if (mOl) {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (!inOl) { out.push("<ol>"); inOl = true; }
        out.push(`<li>${_memoInlineMd(mOl[1], imgCounter)}</li>`);
        return;
      }
      closeLists();
      out.push(`<p>${_memoInlineMd(rawLine, imgCounter)}</p>`);
    });

    if (inCode) {
      out.push(`<pre><code>${_memoEsc(codeBuf.join("\n"))}</code></pre>`);
    }
    closeLists();
    return out.join("") || '<p style="opacity:.45;">暂无内容</p>';
  }

  function _getActiveMemo() {
    return memoState.memos.find((m) => m.id === memoState.activeId) || null;
  }

  function _getFilteredMemos() {
    const q = (memoState.search || "").trim().toLowerCase();
    return memoState.memos.filter((m) => {
      if (memoState.filter === "trash") {
        if (!m.trashed) return false;
      } else {
        if (m.trashed) return false;
        if (memoState.filter === "pinned" && !m.pinned) return false;
        if (memoState.filter === "todo" && !(m.todo_total > 0 && m.todo_done < m.todo_total)) return false;
        if (memoState.filter.startsWith("folder:")) {
          const fld = memoState.filter.slice(7);
          if (m.folder !== fld) return false;
        }
      }
      if (q) {
        const hay = `${m.title || ""}\n${m.content || ""}\n${(m.tags || []).join(" ")}\n${m.folder || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function _updateMemoMetaInfo() {
    const content = $("#memo-content-input")?.value || "";
    const chars = content.replace(/\s/g, "").length;
    const lines = content ? content.split("\n").length : 0;
    let todoDone = 0, todoTotal = 0;
    for (const ln of content.split("\n")) {
      const s = ln.trimStart();
      if (/^[-*]\s+\[\s\]/.test(s)) todoTotal++;
      else if (/^[-*]\s+\[[xX]\]/.test(s)) { todoTotal++; todoDone++; }
    }
    const m = _getActiveMemo();
    const parts = [`${chars} 字`, `${lines} 行`];
    if (todoTotal > 0) parts.push(`待办 ${todoDone}/${todoTotal}`);
    if (m?.updated_at) parts.push(`更新于 ${_memoRelTime(m.updated_at)}`);
    if ($("#memo-meta-info")) $("#memo-meta-info").textContent = parts.join(" · ");
  }

  function renderMemoFilterBar() {
    const bar = $("#memo-filter-bar");
    if (!bar) return;
    const st = memoState.stats || {};
    const pills = [
      { key: "all", label: `全部 ${st.total || 0}` },
      { key: "pinned", label: `📌 置顶${st.pinned ? ` ${st.pinned}` : ""}` },
      { key: "todo", label: `☑ 待办${st.todo ? ` ${st.todo}` : ""}` },
    ];
    for (const f of memoState.folders) {
      pills.push({ key: `folder:${f}`, label: f });
    }
    pills.push({ key: "trash", label: `🗑 回收站${st.trashed ? ` ${st.trashed}` : ""}` });

    bar.innerHTML = pills.map((p) =>
      `<button type="button" class="memo-fpill ${memoState.filter === p.key ? "active" : ""}" data-mfilter="${_memoEsc(p.key)}">${_memoEsc(p.label)}</button>`
    ).join("") + `<button type="button" class="memo-fpill memo-fpill-add" id="btn-memo-add-folder" title="新建分类">+ 分类</button>`;

    bar.querySelectorAll("button[data-mfilter]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (memoState.dirty) await saveCurrentMemoNow();
        memoState.filter = btn.dataset.mfilter;
        renderMemoFilterBar();
        renderMemoList();
        const visible = _getFilteredMemos();
        if (visible.length && !visible.some((x) => x.id === memoState.activeId)) {
          selectMemo(visible[0].id, false);
        } else if (!visible.length) {
          memoState.activeId = "";
          renderMemoEditor();
        }
      });
    });

    $("#btn-memo-add-folder")?.addEventListener("click", async () => {
      const name = prompt("输入新分类名称（如：学习、旅行、读书）：");
      if (!name || !name.trim()) return;
      try {
        const res = await api("/api/memos/folder", {
          method: "POST",
          body: JSON.stringify({ action: "add", name: name.trim() }),
        });
        _applyMemosResponse(res);
        memoState.filter = `folder:${name.trim()}`;
        renderMemoAll();
        toast(`已新增分类「${name.trim()}」`);
      } catch (e) { toast(e.message || "添加分类失败"); }
    });
  }

  function renderMemoFolderSelect() {
    const sel = $("#memo-folder-select");
    if (!sel) return;
    const m = _getActiveMemo();
    const cur = m?.folder || memoState.folders[0] || "生活";
    sel.innerHTML = memoState.folders.map((f) =>
      `<option value="${_memoEsc(f)}" ${f === cur ? "selected" : ""}>📁 ${_memoEsc(f)}</option>`
    ).join("");
  }

  function renderMemoTags() {
    const box = $("#memo-tags-list");
    if (!box) return;
    box.innerHTML = (memoState.draftTags || []).map((t) =>
      `<span class="memo-tag-chip">#${_memoEsc(t)}<button type="button" data-rm-tag="${_memoEsc(t)}" title="移除标签">×</button></span>`
    ).join("");
    box.querySelectorAll("button[data-rm-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tg = btn.dataset.rmTag;
        memoState.draftTags = memoState.draftTags.filter((x) => x !== tg);
        renderMemoTags();
        scheduleMemoSave();
      });
    });
  }

  function renderMemoList() {
    const list = $("#memo-list");
    if (!list) return;
    const items = _getFilteredMemos();
    if ($("#memo-total-badge")) $("#memo-total-badge").textContent = String(memoState.stats?.total || 0);
    if ($("#memo-trash-bar")) $("#memo-trash-bar").classList.toggle("hidden", memoState.filter !== "trash" || !items.length);

    if (!items.length) {
      list.innerHTML = `<div class="memo-list-empty">${memoState.filter === "trash" ? "回收站空空如也" : (memoState.search ? "没有匹配的备忘录" : "还没有备忘录，点击上方「新建」开始记录")}</div>`;
      return;
    }

    list.innerHTML = items.map((m) => {
      const isCv = m.kind === "canvas";
      const cvNodes = (m.canvas && Array.isArray(m.canvas.nodes)) ? m.canvas.nodes : [];
      const excerpt = isCv
        ? `自由白板画布 · ${cvNodes.length} 个元素（可自由拖拽与缩放）`
        : ((m.content || "")
          .replace(/^#+\s*/gm, "")
          .replace(/[-*]\s+\[[ xX]\]\s*/g, "☑ ")
          .replace(/[*`>_~]/g, "")
          .trim()
          .slice(0, 90) || "无正文内容");
      const badges = [];
      if (isCv) badges.push(`<span class="memo-mini-badge tag">🎨 白板</span>`);
      if (m.folder) badges.push(`<span class="memo-mini-badge">${_memoEsc(m.folder)}</span>`);
      if (m.todo_total > 0) badges.push(`<span class="memo-mini-badge todo">☑ ${m.todo_done}/${m.todo_total}</span>`);
      (m.tags || []).slice(0, 2).forEach((t) => badges.push(`<span class="memo-mini-badge tag">#${_memoEsc(t)}</span>`));
      return `
        <button type="button" class="memo-item ${m.id === memoState.activeId ? "active" : ""}" data-mid="${_memoEsc(m.id)}" data-color="${_memoEsc(m.color || "default")}">
          <div class="memo-item-top">
            <div class="memo-item-title">${_memoEsc(m.title || "无标题备忘录")}</div>
            ${m.pinned && !m.trashed ? '<span class="memo-item-pin" title="已置顶">📌</span>' : ""}
          </div>
          <div class="memo-item-excerpt">${_memoEsc(excerpt)}</div>
          <div class="memo-item-foot">
            <div class="memo-item-badges">${badges.join("")}</div>
            <span>${_memoRelTime(m.updated_at)}</span>
          </div>
        </button>
      `;
    }).join("");

    list.querySelectorAll(".memo-item").forEach((el) => {
      el.addEventListener("click", () => selectMemo(el.dataset.mid, true));
    });
  }

  function renderMemoEditor() {
    const m = _getActiveMemo();
    const emptyEl = $("#memo-empty-state");
    const wrapEl = $("#memo-editor-wrap");
    if (!m) {
      if (emptyEl) emptyEl.classList.remove("hidden");
      if (wrapEl) wrapEl.classList.add("hidden");
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");
    if (wrapEl) wrapEl.classList.remove("hidden");

    memoState.draftTags = Array.isArray(m.tags) ? [...m.tags] : [];
    memoState.draftColor = m.color || "default";
    memoState.draftPinned = !!m.pinned;
    memoState.draftKind = m.kind === "canvas" ? "canvas" : "doc";
    memoState.draftCanvas = (m.canvas && typeof m.canvas === "object")
      ? JSON.parse(JSON.stringify({ viewport: m.canvas.viewport || { x: 0, y: 0, zoom: 1 }, nodes: Array.isArray(m.canvas.nodes) ? m.canvas.nodes : [] }))
      : { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    memoState.selectedNodeId = "";
    memoState.editingNodeId = "";
    memoState.dirty = false;

    if ($("#memo-title-input")) $("#memo-title-input").value = m.title || "";
    if ($("#memo-content-input")) $("#memo-content-input").value = m.content || "";
    renderMemoFolderSelect();
    renderMemoTags();
    _updateMemoMetaInfo();

    $$("#memo-color-dots .memo-cdot").forEach((dot) => {
      dot.classList.toggle("active", dot.dataset.color === memoState.draftColor);
    });
    if ($("#btn-memo-pin")) $("#btn-memo-pin").classList.toggle("active", memoState.draftPinned);
    renderMemoShareUI(m);
    $("#memo-ai-result-wrap")?.classList.add("hidden");
    if ($("#btn-memo-restore")) $("#btn-memo-restore").classList.toggle("hidden", !m.trashed);
    if ($("#btn-memo-trash")) $("#btn-memo-trash").title = m.trashed ? "彻底永久删除" : "移入回收站";
    if ($("#memo-save-state")) {
      $("#memo-save-state").textContent = "已保存";
      $("#memo-save-state").classList.remove("saving");
    }

    const isCanvas = memoState.draftKind === "canvas";
    $(".memo-mode-seg")?.classList.toggle("hidden", isCanvas);
    $("#memo-fmt-bar")?.classList.toggle("hidden", isCanvas || memoState.mode === "preview");
    $("#memo-editor-body")?.classList.toggle("hidden", isCanvas);
    $("#memo-board-wrap")?.classList.toggle("hidden", !isCanvas);
    if (isCanvas) {
      renderCanvasBoard();
    } else {
      applyMemoMode(memoState.mode);
    }
  }

  let _memoLivePreviewTimer = null;
  function refreshMemoLivePreview() {
    const prev = $("#memo-preview-body");
    if (!prev || prev.classList.contains("hidden")) return;
    prev.innerHTML = renderMemoMarkdown($("#memo-content-input")?.value || "");
  }

  function applyMemoMode(mode) {
    let m = (mode === "preview" || mode === "split") ? mode : "edit";
    if (m === "split" && window.innerWidth <= 820) m = "edit";
    memoState.mode = m;
    const isEdit = m === "edit";
    const isSplit = m === "split";
    const isPreview = m === "preview";
    $("#btn-memo-mode-edit")?.classList.toggle("active", isEdit);
    $("#btn-memo-mode-split")?.classList.toggle("active", isSplit);
    $("#btn-memo-mode-preview")?.classList.toggle("active", isPreview);
    $("#memo-fmt-bar")?.classList.toggle("hidden", isPreview);
    $("#memo-editor-body")?.classList.toggle("is-split", isSplit);
    $("#memo-content-input")?.classList.toggle("hidden", isPreview);
    const prev = $("#memo-preview-body");
    if (prev) {
      prev.classList.toggle("hidden", isEdit);
      if (isSplit || isPreview) {
        prev.innerHTML = renderMemoMarkdown($("#memo-content-input")?.value || "");
      }
    }
  }

  function renderMemoAll() {
    renderMemoFilterBar();
    renderMemoList();
    renderMemoEditor();
  }

  function _applyMemosResponse(res) {
    if (!res) return;
    if (Array.isArray(res.memos)) memoState.memos = res.memos;
    if (Array.isArray(res.folders)) memoState.folders = res.folders;
    if (res.stats) memoState.stats = res.stats;
    if (typeof res.share_base_url === "string" && res.share_base_url) {
      memoState.shareBaseUrl = res.share_base_url.replace(/\/+$/, "");
    }
  }

  async function selectMemo(id, openMobileEditor = false) {
    if (memoState.dirty && memoState.activeId && memoState.activeId !== id) {
      await saveCurrentMemoNow();
    }
    memoState.activeId = id;
    renderMemoList();
    renderMemoEditor();
    if (openMobileEditor && window.innerWidth <= 820) {
      $("#memo-studio")?.classList.add("mobile-editing");
      syncNavGuard();
    }
  }

  async function loadMemos() {
    if (!$("#memo-studio")) return;
    try {
      const res = await api("/api/memos");
      _applyMemosResponse(res);
      const visible = _getFilteredMemos();
      if (!memoState.activeId || !memoState.memos.some((m) => m.id === memoState.activeId)) {
        memoState.activeId = visible[0]?.id || "";
      }
      renderMemoAll();
    } catch (e) {
      toast(e.message || "加载备忘录失败");
    }
  }

  function scheduleMemoSave() {
    if (!memoState.activeId) return;
    memoState.dirty = true;
    const st = $("#memo-save-state");
    if (st) { st.textContent = "编辑中..."; st.classList.add("saving"); }
    _updateMemoMetaInfo();
    if (memoState.mode === "split") {
      clearTimeout(_memoLivePreviewTimer);
      _memoLivePreviewTimer = setTimeout(refreshMemoLivePreview, 60);
    }
    clearTimeout(memoState.saveTimer);
    memoState.saveTimer = setTimeout(() => { saveCurrentMemoNow(); }, 650);
  }

  async function saveCurrentMemoNow() {
    clearTimeout(memoState.saveTimer);
    if (!memoState.activeId || memoState.saving) return;
    memoState.saving = true;
    const st = $("#memo-save-state");
    if (st) { st.textContent = "保存中..."; st.classList.add("saving"); }
    const payload = {
      id: memoState.activeId,
      kind: memoState.draftKind || "doc",
      title: $("#memo-title-input")?.value || "",
      content: $("#memo-content-input")?.value || "",
      folder: $("#memo-folder-select")?.value || memoState.folders[0] || "生活",
      tags: memoState.draftTags || [],
      color: memoState.draftColor || "default",
      pinned: memoState.draftPinned,
    };
    if (memoState.draftKind === "canvas") {
      payload.canvas = memoState.draftCanvas;
    }
    try {
      const res = await api("/api/memos/save", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      _applyMemosResponse(res);
      if (res.memo?.tags) memoState.draftTags = [...res.memo.tags];
      memoState.dirty = false;
      renderMemoFilterBar();
      renderMemoList();
      renderMemoTags();
      _updateMemoMetaInfo();
      if (st) {
        const d = new Date();
        st.textContent = `已保存 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        st.classList.remove("saving");
      }
    } catch (e) {
      if (st) { st.textContent = "保存失败"; }
      toast(e.message || "保存备忘录失败");
    } finally {
      memoState.saving = false;
    }
  }

  async function createNewMemo(kind = "doc") {
    if (memoState.dirty) await saveCurrentMemoNow();
    const isCanvas = kind === "canvas";
    const defaultFolder = memoState.filter.startsWith("folder:")
      ? memoState.filter.slice(7)
      : (memoState.folders[0] || "生活");
    if (memoState.filter === "trash") memoState.filter = "all";
    const payload = {
      kind: isCanvas ? "canvas" : "doc",
      title: isCanvas ? "新建自由白板" : "",
      content: "",
      folder: defaultFolder,
      tags: isCanvas ? ["白板"] : [],
      color: isCanvas ? "gold" : "default",
      pinned: memoState.filter === "pinned",
    };
    if (isCanvas) {
      payload.canvas = {
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [
          {
            id: `n_${Date.now()}_intro`,
            type: "text",
            x: 40,
            y: 36,
            w: 300,
            h: 150,
            z: 1,
            color: "gold",
            text: "### 🎨 自由白板\n- 按住卡片顶栏或图片**任意拖动**\n- 拖右下角圆点或 **Alt+滚轮** 缩放\n- 直接 **`Ctrl+V`** 或拖入图片贴图",
          },
        ],
      };
    }
    try {
      const res = await api("/api/memos/save", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      _applyMemosResponse(res);
      memoState.activeId = res.memo?.id || "";
      if (!isCanvas) memoState.mode = window.innerWidth > 820 ? "split" : "edit";
      renderMemoAll();
      if (window.innerWidth <= 820) {
        $("#memo-studio")?.classList.add("mobile-editing");
        syncNavGuard();
      }
      setTimeout(() => {
        const ti = $("#memo-title-input");
        if (ti) {
          if (!isCanvas) ti.value = "";
          else ti.select();
          ti.focus();
        }
      }, 40);
    } catch (e) {
      toast(e.message || "新建备忘录失败");
    }
  }

  function applyMemoFormat(fmt) {
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    const start = ta.selectionStart || 0;
    const end = ta.selectionEnd || 0;
    const val = ta.value;
    const sel = val.slice(start, end);
    let insert = "";
    let cursorOffset = 0;

    if (fmt === "h1") { insert = `# ${sel || "标题"}`; cursorOffset = insert.length; }
    else if (fmt === "h2") { insert = `## ${sel || "小标题"}`; cursorOffset = insert.length; }
    else if (fmt === "bold") { insert = `**${sel || "加粗文字"}**`; cursorOffset = sel ? insert.length : 6; }
    else if (fmt === "italic") { insert = `*${sel || "斜体文字"}*`; cursorOffset = sel ? insert.length : 5; }
    else if (fmt === "todo") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}- [ ] ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "ul") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}- ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "quote") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}> ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "code") {
      insert = sel.includes("\n") ? `\`\`\`\n${sel}\n\`\`\`` : `\`${sel || "code"}\``;
      cursorOffset = insert.length;
    } else if (fmt === "math") {
      insert = sel ? (sel.includes("\n") ? `$$\n${sel}\n$$` : `$${sel}$`) : `$$\nE = mc^2\n$$`;
      cursorOffset = insert.length;
    } else if (fmt === "hr") {
      insert = `\n---\n`;
      cursorOffset = insert.length;
    } else if (fmt === "time") {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      insert = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      cursorOffset = insert.length;
    }

    ta.value = val.slice(0, start) + insert + val.slice(end);
    ta.focus();
    ta.setSelectionRange(start + cursorOffset, start + cursorOffset);
    scheduleMemoSave();
  }

  // Bind Memo Events
  $("#btn-memo-new")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-new-canvas")?.addEventListener("click", () => createNewMemo("canvas"));
  $("#btn-memo-empty-new")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-fab")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-back")?.addEventListener("click", async () => {
    if (memoState.dirty) await saveCurrentMemoNow();
    $("#memo-studio")?.classList.remove("mobile-editing");
  });
  function applyMemoSideCollapsed(collapsed) {
    $("#memo-studio")?.classList.toggle("side-collapsed", !!collapsed);
    $("#btn-memo-toggle-side")?.classList.toggle("active", !!collapsed);
    try { localStorage.setItem("novanas_memo_side_collapsed", collapsed ? "1" : "0"); } catch (_) {}
  }
  if (localStorage.getItem("novanas_memo_side_collapsed") === "1") {
    applyMemoSideCollapsed(true);
  }
  $("#btn-memo-toggle-side")?.addEventListener("click", () => {
    const cur = $("#memo-studio")?.classList.contains("side-collapsed");
    applyMemoSideCollapsed(!cur);
  });
  $("#memo-search-input")?.addEventListener("input", (e) => {
    memoState.search = e.target.value || "";
    renderMemoList();
  });
  $("#memo-title-input")?.addEventListener("input", scheduleMemoSave);
  $("#memo-content-input")?.addEventListener("input", scheduleMemoSave);
  $("#memo-content-input")?.addEventListener("keydown", (e) => {
    const ta = e.target;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentMemoNow();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const s = ta.selectionStart, end = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(end);
      ta.setSelectionRange(s + 2, s + 2);
      scheduleMemoSave();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const lineStart = before.lastIndexOf("\n") + 1;
      const curLine = before.slice(lineStart);
      const mTodo = curLine.match(/^(\s*[-*]\s+)\[[ xX]\]\s+(.*)$/);
      const mUl = !mTodo && curLine.match(/^(\s*[-*+]\s+)(.*)$/);
      const mOl = !mTodo && !mUl && curLine.match(/^(\s*)(\d+)\.\s+(.*)$/);
      if (mTodo) {
        e.preventDefault();
        if (!mTodo[2].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mTodo[1]}[ ] `;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      } else if (mUl) {
        e.preventDefault();
        if (!mUl[2].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mUl[1]}`;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      } else if (mOl) {
        e.preventDefault();
        if (!mOl[3].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mOl[1]}${Number(mOl[2]) + 1}. `;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      }
    }
  });
  $("#memo-title-input")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentMemoNow();
    } else if (e.key === "Enter") {
      e.preventDefault();
      $("#memo-content-input")?.focus();
    }
  });
  $("#memo-folder-select")?.addEventListener("change", () => scheduleMemoSave());
  $$("#memo-color-dots .memo-cdot").forEach((dot) => {
    dot.addEventListener("click", () => {
      memoState.draftColor = dot.dataset.color || "default";
      $$("#memo-color-dots .memo-cdot").forEach((d) => d.classList.toggle("active", d === dot));
      scheduleMemoSave();
    });
  });
  $("#btn-memo-mode-edit")?.addEventListener("click", () => applyMemoMode("edit"));
  $("#btn-memo-mode-split")?.addEventListener("click", () => applyMemoMode("split"));
  $("#btn-memo-mode-preview")?.addEventListener("click", () => applyMemoMode("preview"));

  // Interactive image resizing (drag corner handle + quick % buttons) & zoom lightbox
  function updateMemoImageWidth(imgIdx, widthSpec) {
    const ta = $("#memo-content-input");
    if (!ta) return;
    let seen = 0;
    const updated = ta.value.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, rawAlt, rawUrl) => {
      const u = rawUrl.trim();
      if (!(u.startsWith("/api/files/raw?path=") || /^https?:\/\//i.test(u))) return full;
      if (seen++ !== imgIdx) return full;
      const baseAlt = rawAlt.trim().replace(/\|\d{2,4}%?$/, "").trim() || "img";
      if (!widthSpec || widthSpec === "100%") return `![${baseAlt}](${u})`;
      return `![${baseAlt}|${widthSpec}](${u})`;
    });
    if (updated !== ta.value) {
      ta.value = updated;
      refreshMemoLivePreview();
      saveCurrentMemoNow();
    }
  }

  function openMemoImgLightbox(src) {
    const ov = document.createElement("div");
    ov.className = "memo-img-lightbox";
    ov.innerHTML = `<img src="${_memoEsc(src)}" alt="" />`;
    let scale = 1;
    const img = ov.querySelector("img");
    ov.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      scale = Math.max(0.4, Math.min(4, scale + (ev.deltaY < 0 ? 0.15 : -0.15)));
      if (img) img.style.transform = `scale(${scale.toFixed(2)})`;
    }, { passive: false });
    const close = () => { ov.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    ov.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(ov);
  }

  $("#memo-preview-body")?.addEventListener("click", (e) => {
    const tbtn = e.target.closest(".memo-img-tbtn");
    if (tbtn) {
      e.preventDefault();
      e.stopPropagation();
      const box = tbtn.closest(".memo-img-box");
      if (!box) return;
      if (tbtn.dataset.imgZoom) {
        openMemoImgLightbox(box.dataset.imgUrl);
      } else if (tbtn.dataset.imgW) {
        updateMemoImageWidth(parseInt(box.dataset.imgIdx, 10), tbtn.dataset.imgW);
      }
      return;
    }
    const img = e.target.closest(".memo-preview-img");
    if (img) {
      const box = img.closest(".memo-img-box");
      if (box && !box.classList.contains("resizing")) {
        openMemoImgLightbox(box.dataset.imgUrl || img.src);
      }
    }
  });

  $("#memo-preview-body")?.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".memo-img-resizer");
    if (!handle) return;
    e.preventDefault();
    const box = handle.closest(".memo-img-box");
    const img = box?.querySelector(".memo-preview-img");
    const tip = box?.querySelector(".memo-img-size-tip");
    if (!box || !img) return;
    const imgIdx = parseInt(box.dataset.imgIdx, 10);
    const startX = e.clientX;
    const startW = img.getBoundingClientRect().width || 300;
    const maxW = Math.max(240, ($("#memo-preview-body")?.clientWidth || 720) - 24);
    let curW = Math.round(startW);
    box.classList.add("resizing");
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}

    const onMove = (mv) => {
      curW = Math.max(100, Math.min(maxW, Math.round(startW + (mv.clientX - startX))));
      img.style.width = `${curW}px`;
      if (tip) tip.textContent = `${curW}px`;
    };
    const onUp = (up) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      try { handle.releasePointerCapture(up.pointerId); } catch (_) {}
      setTimeout(() => box.classList.remove("resizing"), 60);
      if (Math.abs(curW - startW) >= 4) {
        updateMemoImageWidth(imgIdx, String(curW));
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
  $$("#memo-fmt-bar .memo-fmt-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyMemoFormat(btn.dataset.fmt));
  });
  // Interactive checkbox toggling in Preview mode
  $("#memo-preview-body")?.addEventListener("change", (e) => {
    const cb = e.target.closest(".memo-todo-cb");
    if (!cb) return;
    const lineIdx = parseInt(cb.dataset.line, 10);
    const ta = $("#memo-content-input");
    if (!ta || Number.isNaN(lineIdx)) return;
    const lines = ta.value.split("\n");
    if (lineIdx >= 0 && lineIdx < lines.length) {
      lines[lineIdx] = cb.checked
        ? lines[lineIdx].replace(/\[ \]/, "[x]")
        : lines[lineIdx].replace(/\[[xX]\]/, "[ ]");
      ta.value = lines.join("\n");
      cb.closest(".memo-todo-line")?.classList.toggle("done", cb.checked);
      saveCurrentMemoNow();
    }
  });
  $("#memo-tag-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const raw = (e.target.value || "").trim().replace(/^#+/, "");
      if (raw && !memoState.draftTags.includes(raw)) {
        memoState.draftTags.push(raw.slice(0, 20));
        renderMemoTags();
        scheduleMemoSave();
      }
      e.target.value = "";
    }
  });
  $("#btn-memo-pin")?.addEventListener("click", async () => {
    if (!memoState.activeId) return;
    memoState.draftPinned = !memoState.draftPinned;
    $("#btn-memo-pin")?.classList.toggle("active", memoState.draftPinned);
    await saveCurrentMemoNow();
    toast(memoState.draftPinned ? "已置顶该备忘录" : "已取消置顶");
  });
  $("#btn-memo-copy")?.addEventListener("click", () => {
    const t = $("#memo-title-input")?.value || "";
    const c = $("#memo-content-input")?.value || "";
    copyText(t ? `# ${t}\n\n${c}` : c);
  });
  $("#btn-memo-export")?.addEventListener("click", () => {
    const t = ($("#memo-title-input")?.value || "memo").replace(/[\\/:*?"<>|]/g, "_");
    const c = $("#memo-content-input")?.value || "";
    const blob = new Blob([`# ${t}\n\n${c}\n`], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${t}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`已导出 ${t}.md`);
  });
  $("#btn-memo-trash")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    const isTrashed = !!m.trashed;
    if (isTrashed && !confirm(`确认彻底删除「${m.title || "无标题备忘录"}」？此操作不可恢复。`)) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: isTrashed ? "delete" : "trash" }),
      });
      _applyMemosResponse(res);
      const visible = _getFilteredMemos();
      memoState.activeId = visible[0]?.id || "";
      renderMemoAll();
      if (window.innerWidth <= 820) $("#memo-studio")?.classList.remove("mobile-editing");
      toast(isTrashed ? "已彻底删除" : "已移入回收站（可随时恢复）");
    } catch (e) { toast(e.message || "操作失败"); }
  });
  $("#btn-memo-restore")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "restore" }),
      });
      _applyMemosResponse(res);
      memoState.filter = "all";
      memoState.activeId = m.id;
      renderMemoAll();
      toast("已从回收站恢复");
    } catch (e) { toast(e.message || "恢复失败"); }
  });
  $("#btn-memo-empty-trash")?.addEventListener("click", async () => {
    if (!confirm("确认永久清空回收站中的所有备忘录？")) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ action: "empty_trash" }),
      });
      _applyMemosResponse(res);
      memoState.activeId = "";
      renderMemoAll();
      toast("回收站已清空");
    } catch (e) { toast(e.message || "清空失败"); }
  });

  // --- Memo Pro: Image Upload (Click / Paste / Drag & Drop) ---
  function memoInsertTextAtCursor(text) {
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    const s = ta.selectionStart || 0;
    const e = ta.selectionEnd || 0;
    const v = ta.value;
    const needLead = s > 0 && v[s - 1] !== "\n" ? "\n" : "";
    const ins = `${needLead}${text}\n`;
    ta.value = v.slice(0, s) + ins + v.slice(e);
    const np = s + ins.length;
    ta.focus();
    ta.setSelectionRange(np, np);
    scheduleMemoSave();
  }

  async function memoUploadImages(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith("image/"));
    if (!files.length) return;
    if (!memoState.activeId) await createNewMemo();
    toast(`正在上传 ${files.length} 张插图...`);
    let okCount = 0;
    for (const file of files) {
      const fname = file.name || `paste_${Date.now()}.png`;
      try {
        const resp = await fetch(`/api/memos/upload-img?name=${encodeURIComponent(fname)}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `上传失败 (${resp.status})`);
        if (memoState.draftKind === "canvas") {
          addCanvasImageNode(data.url, okCount);
        } else {
          memoInsertTextAtCursor(data.markdown);
        }
        okCount++;
      } catch (err) {
        toast(err.message || "插图上传失败");
      }
    }
    if (okCount) {
      await saveCurrentMemoNow();
      toast(`已插入 ${okCount} 张图片（已自动优化为 WebP 存至 /Photos/Memos）`);
    }
  }

  $("#btn-memo-insert-img")?.addEventListener("click", () => $("#memo-img-file")?.click());
  $("#memo-img-file")?.addEventListener("change", (e) => {
    if (e.target.files?.length) memoUploadImages(e.target.files);
    e.target.value = "";
  });
  $("#memo-content-input")?.addEventListener("paste", (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    if (imgs.length) {
      e.preventDefault();
      memoUploadImages(imgs);
    }
  });
  const _memoCanvasEl = $("#memo-canvas");
  if (_memoCanvasEl) {
    _memoCanvasEl.addEventListener("dragover", (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
        e.preventDefault();
        _memoCanvasEl.classList.add("drag-over");
      }
    });
    _memoCanvasEl.addEventListener("dragleave", () => _memoCanvasEl.classList.remove("drag-over"));
    _memoCanvasEl.addEventListener("drop", (e) => {
      _memoCanvasEl.classList.remove("drag-over");
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        memoUploadImages(files);
      }
    });
  }

  // --- Memo Pro: AI Writing Assistant ---
  let _memoLastAiResult = "";
  $("#btn-memo-ai-toggle")?.addEventListener("click", () => {
    $("#memo-share-bar")?.classList.add("hidden");
    $("#memo-ai-bar")?.classList.toggle("hidden");
  });
  $("#btn-memo-ai-close")?.addEventListener("click", () => $("#memo-ai-bar")?.classList.add("hidden"));
  $$("#memo-ai-bar button[data-memo-ai]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.memoAi;
      const title = $("#memo-title-input")?.value || "";
      const content = $("#memo-content-input")?.value || "";
      if (!title.trim() && !content.trim()) return toast("请先写一点内容再召唤 AI 助手");
      const outWrap = $("#memo-ai-result-wrap");
      const outEl = $("#memo-ai-output");
      if (outWrap) outWrap.classList.remove("hidden");
      if (outEl) outEl.textContent = "✨ AI 正在思考中...";
      btn.disabled = true;
      try {
        const res = await api("/api/memos/ai", {
          method: "POST",
          body: JSON.stringify({ mode, title, content }),
        });
        _memoLastAiResult = res.result || "";
        if (outEl) outEl.textContent = _memoLastAiResult || "（AI 未返回内容）";
      } catch (err) {
        if (outEl) outEl.textContent = `调用失败：${err.message || "请检查 AI 助手配置"}`;
      } finally {
        btn.disabled = false;
      }
    });
  });
  $("#btn-memo-ai-append")?.addEventListener("click", () => {
    if (!_memoLastAiResult) return;
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    ta.value = (ta.value ? ta.value.trimEnd() + "\n\n" : "") + _memoLastAiResult;
    saveCurrentMemoNow();
    toast("已追加 AI 结果到正文末尾");
  });
  $("#btn-memo-ai-replace")?.addEventListener("click", () => {
    if (!_memoLastAiResult) return;
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    ta.value = _memoLastAiResult;
    saveCurrentMemoNow();
    toast("已用 AI 结果替换正文");
  });
  $("#btn-memo-ai-copy")?.addEventListener("click", () => {
    if (_memoLastAiResult) copyText(_memoLastAiResult);
  });

  // --- Memo Pro: Public Read-Only Share Link ---
  function _memoShareUrl(tok) {
    const base = (memoState.shareBaseUrl || location.origin).replace(/\/+$/, "");
    return `${base}/m/${encodeURIComponent(tok)}`;
  }
  function renderMemoShareUI(m) {
    const tok = m?.share_token || "";
    const exp = Number(m?.share_expires_at || 0);
    const active = !!tok && (exp === 0 || exp * 1000 > Date.now());
    $("#btn-memo-share")?.classList.toggle("active", active);
    $("#btn-memo-share-revoke")?.classList.toggle("hidden", !active);
    const linkRow = $("#memo-share-link-row");
    if (linkRow) linkRow.classList.toggle("hidden", !active);
    if (active) {
      const url = _memoShareUrl(tok);
      if ($("#memo-share-url-input")) $("#memo-share-url-input").value = url;
      if ($("#btn-memo-share-open")) $("#btn-memo-share-open").href = url;
    }
  }
  $("#btn-memo-share")?.addEventListener("click", () => {
    $("#memo-ai-bar")?.classList.add("hidden");
    $("#memo-share-bar")?.classList.toggle("hidden");
    renderMemoShareUI(_getActiveMemo());
  });
  $("#btn-memo-share-close")?.addEventListener("click", () => $("#memo-share-bar")?.classList.add("hidden"));
  $("#btn-memo-share-create")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    if (memoState.dirty) await saveCurrentMemoNow();
    const hours = parseInt($("#memo-share-hours")?.value || "168", 10);
    try {
      const res = await api("/api/memos/share", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "create", hours }),
      });
      _applyMemosResponse(res);
      renderMemoShareUI(res.memo);
      const url = _memoShareUrl(res.memo.share_token);
      copyText(url);
      toast("已生成公网只读分享链接并复制到剪贴板");
    } catch (e) { toast(e.message || "生成分享失败"); }
  });
  $("#btn-memo-share-copy")?.addEventListener("click", () => {
    const v = $("#memo-share-url-input")?.value;
    if (v) copyText(v);
  });
  $("#btn-memo-share-revoke")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    try {
      const res = await api("/api/memos/share", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "revoke" }),
      });
      _applyMemosResponse(res);
      renderMemoShareUI(res.memo);
      toast("已撤销该备忘录的公开分享链接");
    } catch (e) { toast(e.message || "撤销失败"); }
  });

  // ================= Memo Pro: Freeform Canvas Board Engine =================
  const _cvColorCycle = ["default", "gold", "rose", "emerald", "sky", "violet"];

  function _cvMaxZ() {
    const nodes = memoState.draftCanvas?.nodes || [];
    return nodes.reduce((mx, n) => Math.max(mx, Number(n.z || 1)), 1);
  }

  function _cvApplyViewport() {
    const vp = memoState.draftCanvas?.viewport || { x: 0, y: 0, zoom: 1 };
    const stage = $("#memo-board-stage");
    const box = $("#memo-board-viewport");
    if (stage) {
      stage.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
    }
    if (box) {
      const step = Math.max(10, 24 * vp.zoom);
      box.style.backgroundSize = `${step}px ${step}px`;
      box.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
    }
    if ($("#btn-cv-zoom-reset")) {
      $("#btn-cv-zoom-reset").textContent = `${Math.round((vp.zoom || 1) * 100)}%`;
    }
  }

  function _cvCenterWorld(offsetIdx = 0) {
    const vp = memoState.draftCanvas?.viewport || { x: 0, y: 0, zoom: 1 };
    const box = $("#memo-board-viewport");
    const bw = box ? box.clientWidth : 700;
    const bh = box ? box.clientHeight : 460;
    const cx = (bw * 0.35 - vp.x) / (vp.zoom || 1) + offsetIdx * 28;
    const cy = (bh * 0.25 - vp.y) / (vp.zoom || 1) + offsetIdx * 28;
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function addCanvasImageNode(url, offsetIdx = 0) {
    if (!memoState.draftCanvas) memoState.draftCanvas = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    const pos = _cvCenterWorld(offsetIdx);
    const node = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: "image",
      x: pos.x,
      y: pos.y,
      w: 320,
      h: 220,
      z: _cvMaxZ() + 1,
      url,
    };
    memoState.draftCanvas.nodes.push(node);
    memoState.selectedNodeId = node.id;
    renderCanvasBoard();
    scheduleMemoSave();
  }

  function addCanvasTextNode() {
    if (!memoState.draftCanvas) memoState.draftCanvas = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    const pos = _cvCenterWorld(memoState.draftCanvas.nodes.length % 5);
    const node = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: "text",
      x: pos.x,
      y: pos.y,
      w: 280,
      h: 160,
      z: _cvMaxZ() + 1,
      color: "default",
      text: "双击编辑内容...\n支持 Markdown 与 $LaTeX$",
    };
    memoState.draftCanvas.nodes.push(node);
    memoState.selectedNodeId = node.id;
    memoState.editingNodeId = node.id;
    renderCanvasBoard();
    scheduleMemoSave();
    setTimeout(() => {
      const ta = $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`);
      if (ta) { ta.select(); ta.focus(); }
    }, 30);
  }

  function renderCanvasBoard() {
    const stage = $("#memo-board-stage");
    if (!stage) return;
    _cvApplyViewport();
    const nodes = memoState.draftCanvas?.nodes || [];
    stage.innerHTML = nodes.map((n) => {
      const sel = n.id === memoState.selectedNodeId ? "selected" : "";
      if (n.type === "image") {
        return `
          <div class="cv-node cv-node-image ${sel}" data-nid="${_memoEsc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;z-index:${n.z || 1};">
            <img src="${_memoEsc(n.url)}" alt="" loading="lazy" />
            <div class="cv-img-floatbar">
              <button type="button" class="cv-act-btn" data-cv-act="front" title="置于顶层">↑</button>
              <button type="button" class="cv-act-btn" data-cv-act="zoom" title="全屏灯箱">🔍</button>
              <button type="button" class="cv-act-btn danger" data-cv-act="del" title="删除">✕</button>
            </div>
            <div class="cv-node-resizer" title="拖拽缩放（也可悬停 Alt+滚轮）"></div>
          </div>
        `;
      }
      const isEditing = n.id === memoState.editingNodeId;
      const bodyHtml = isEditing
        ? `<textarea class="cv-node-ta" data-cv-ta="${_memoEsc(n.id)}">${_memoEsc(n.text || "")}</textarea>`
        : `<div class="memo-preview-body" style="font-size:13.5px;">${renderMemoMarkdown(n.text || "")}</div>`;
      return `
        <div class="cv-node cv-node-text ${sel}" data-nid="${_memoEsc(n.id)}" data-color="${_memoEsc(n.color || "default")}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;min-height:${n.h || 140}px;z-index:${n.z || 1};">
          <div class="cv-node-head">
            <span class="cv-node-grip">⋮⋮</span>
            <div class="cv-node-acts">
              <button type="button" class="cv-act-btn" data-cv-act="color" title="切换卡片色">🎨</button>
              <button type="button" class="cv-act-btn" data-cv-act="edit" title="${isEditing ? "完成编辑" : "编辑文字"}">${isEditing ? "✓" : "✎"}</button>
              <button type="button" class="cv-act-btn" data-cv-act="front" title="置于顶层">↑</button>
              <button type="button" class="cv-act-btn danger" data-cv-act="del" title="删除">✕</button>
            </div>
          </div>
          <div class="cv-node-body">${bodyHtml}</div>
          <div class="cv-node-resizer" title="拖拽缩放"></div>
        </div>
      `;
    }).join("");

    if ($("#memo-meta-info")) {
      const m = _getActiveMemo();
      $("#memo-meta-info").textContent = `自由白板 · ${nodes.length} 个元素${m?.updated_at ? ` · 更新于 ${_memoRelTime(m.updated_at)}` : ""}`;
    }
  }

  function _findCvNode(nid) {
    return (memoState.draftCanvas?.nodes || []).find((x) => x.id === nid) || null;
  }

  $("#btn-cv-add-text")?.addEventListener("click", addCanvasTextNode);
  $("#btn-cv-add-img")?.addEventListener("click", () => $("#memo-img-file")?.click());
  $("#btn-cv-zoom-in")?.addEventListener("click", () => {
    const vp = memoState.draftCanvas.viewport;
    vp.zoom = Math.min(2.2, Math.round((vp.zoom + 0.15) * 100) / 100);
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-zoom-out")?.addEventListener("click", () => {
    const vp = memoState.draftCanvas.viewport;
    vp.zoom = Math.max(0.35, Math.round((vp.zoom - 0.15) * 100) / 100);
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-zoom-reset")?.addEventListener("click", () => {
    memoState.draftCanvas.viewport = { x: 0, y: 0, zoom: 1 };
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-fit")?.addEventListener("click", () => {
    const nodes = memoState.draftCanvas?.nodes || [];
    const box = $("#memo-board-viewport");
    if (!nodes.length || !box) return;
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + (n.w || 280)));
    const maxY = Math.max(...nodes.map((n) => n.y + (n.h || 200)));
    const cw = Math.max(200, maxX - minX + 80);
    const ch = Math.max(200, maxY - minY + 80);
    const zoom = Math.max(0.35, Math.min(1.2, Math.min(box.clientWidth / cw, box.clientHeight / ch)));
    memoState.draftCanvas.viewport = {
      x: Math.round((box.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom),
      y: Math.round((box.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom),
      zoom: Math.round(zoom * 100) / 100,
    };
    _cvApplyViewport();
    scheduleMemoSave();
  });

  // Global paste into Canvas when active memo is a canvas
  document.addEventListener("paste", (e) => {
    if (state.activePage !== "memo" || memoState.draftKind !== "canvas") return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    if (imgs.length) {
      e.preventDefault();
      memoUploadImages(imgs);
    }
  });

  const _cvViewportEl = $("#memo-board-viewport");
  if (_cvViewportEl) {
    // Wheel: Ctrl+wheel zooms board; Alt+wheel over a node resizes that node smoothly!
    _cvViewportEl.addEventListener("wheel", (e) => {
      const nodeEl = e.target.closest(".cv-node");
      if (e.altKey && nodeEl) {
        e.preventDefault();
        const node = _findCvNode(nodeEl.dataset.nid);
        if (!node) return;
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        node.w = Math.max(100, Math.min(1400, Math.round((node.w || 280) * factor)));
        nodeEl.style.width = `${node.w}px`;
        if (node.type === "text" && node.h) {
          node.h = Math.max(80, Math.min(1000, Math.round(node.h * factor)));
          nodeEl.style.minHeight = `${node.h}px`;
        }
        scheduleMemoSave();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const vp = memoState.draftCanvas.viewport;
        const rect = _cvViewportEl.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const oldZ = vp.zoom || 1;
        const newZ = Math.max(0.35, Math.min(2.2, Math.round(oldZ * (e.deltaY < 0 ? 1.1 : 0.9) * 100) / 100));
        vp.x = Math.round(mx - ((mx - vp.x) / oldZ) * newZ);
        vp.y = Math.round(my - ((my - vp.y) / oldZ) * newZ);
        vp.zoom = newZ;
        _cvApplyViewport();
        scheduleMemoSave();
      }
    }, { passive: false });

    // Click actions on node buttons
    _cvViewportEl.addEventListener("click", (e) => {
      const actBtn = e.target.closest("[data-cv-act]");
      if (!actBtn) return;
      e.stopPropagation();
      const nodeEl = actBtn.closest(".cv-node");
      const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
      if (!node) return;
      const act = actBtn.dataset.cvAct;
      if (act === "del") {
        memoState.draftCanvas.nodes = memoState.draftCanvas.nodes.filter((x) => x.id !== node.id);
        if (memoState.selectedNodeId === node.id) memoState.selectedNodeId = "";
        if (memoState.editingNodeId === node.id) memoState.editingNodeId = "";
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "front") {
        node.z = _cvMaxZ() + 1;
        memoState.selectedNodeId = node.id;
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "zoom" && node.url) {
        openMemoImgLightbox(node.url);
      } else if (act === "color") {
        const idx = _cvColorCycle.indexOf(node.color || "default");
        node.color = _cvColorCycle[(idx + 1) % _cvColorCycle.length];
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "edit") {
        memoState.editingNodeId = memoState.editingNodeId === node.id ? "" : node.id;
        renderCanvasBoard();
        if (memoState.editingNodeId === node.id) {
          setTimeout(() => $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`)?.focus(), 20);
        }
      }
    });

    // Double click text card body -> edit
    _cvViewportEl.addEventListener("dblclick", (e) => {
      const body = e.target.closest(".cv-node-body");
      if (!body) return;
      const nodeEl = body.closest(".cv-node");
      const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
      if (!node || node.type !== "text") return;
      memoState.selectedNodeId = node.id;
      memoState.editingNodeId = node.id;
      renderCanvasBoard();
      setTimeout(() => $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`)?.focus(), 20);
    });

    // Textarea live input & blur inside text card
    _cvViewportEl.addEventListener("input", (e) => {
      const ta = e.target.closest(".cv-node-ta");
      if (!ta) return;
      const node = _findCvNode(ta.dataset.cvTa);
      if (node) {
        node.text = ta.value;
        scheduleMemoSave();
      }
    });

    // PointerDown: Resize node | Drag node | Pan viewport
    _cvViewportEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest("button, textarea, input, a")) return;

      const resizer = e.target.closest(".cv-node-resizer");
      if (resizer) {
        e.preventDefault();
        e.stopPropagation();
        const nodeEl = resizer.closest(".cv-node");
        const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
        if (!node) return;
        const z = memoState.draftCanvas.viewport.zoom || 1;
        const startX = e.clientX, startY = e.clientY;
        const startW = node.w || 280;
        const startH = node.h || nodeEl.offsetHeight || 160;
        try { resizer.setPointerCapture(e.pointerId); } catch (_) {}
        const onMove = (mv) => {
          node.w = Math.max(100, Math.min(1600, Math.round(startW + (mv.clientX - startX) / z)));
          nodeEl.style.width = `${node.w}px`;
          if (node.type === "text") {
            node.h = Math.max(80, Math.min(1200, Math.round(startH + (mv.clientY - startY) / z)));
            nodeEl.style.minHeight = `${node.h}px`;
          }
        };
        const onUp = (up) => {
          resizer.removeEventListener("pointermove", onMove);
          resizer.removeEventListener("pointerup", onUp);
          resizer.removeEventListener("pointercancel", onUp);
          try { resizer.releasePointerCapture(up.pointerId); } catch (_) {}
          scheduleMemoSave();
        };
        resizer.addEventListener("pointermove", onMove);
        resizer.addEventListener("pointerup", onUp);
        resizer.addEventListener("pointercancel", onUp);
        return;
      }

      const nodeEl = e.target.closest(".cv-node");
      if (nodeEl) {
        const isImg = nodeEl.classList.contains("cv-node-image");
        const onHead = !!e.target.closest(".cv-node-head");
        if (isImg || onHead) {
          e.preventDefault();
          const node = _findCvNode(nodeEl.dataset.nid);
          if (!node) return;
          if (memoState.editingNodeId && memoState.editingNodeId !== node.id) {
            memoState.editingNodeId = "";
            renderCanvasBoard();
          }
          memoState.selectedNodeId = node.id;
          node.z = _cvMaxZ() + 1;
          nodeEl.style.zIndex = String(node.z);
          $$("#memo-board-stage .cv-node").forEach((el) => el.classList.toggle("selected", el.dataset.nid === node.id));
          const z = memoState.draftCanvas.viewport.zoom || 1;
          const startX = e.clientX, startY = e.clientY;
          const origX = node.x, origY = node.y;
          try { nodeEl.setPointerCapture(e.pointerId); } catch (_) {}
          const onMove = (mv) => {
            node.x = Math.round(origX + (mv.clientX - startX) / z);
            node.y = Math.round(origY + (mv.clientY - startY) / z);
            nodeEl.style.left = `${node.x}px`;
            nodeEl.style.top = `${node.y}px`;
          };
          const onUp = (up) => {
            nodeEl.removeEventListener("pointermove", onMove);
            nodeEl.removeEventListener("pointerup", onUp);
            nodeEl.removeEventListener("pointercancel", onUp);
            try { nodeEl.releasePointerCapture(up.pointerId); } catch (_) {}
            scheduleMemoSave();
          };
          nodeEl.addEventListener("pointermove", onMove);
          nodeEl.addEventListener("pointerup", onUp);
          nodeEl.addEventListener("pointercancel", onUp);
          return;
        }
        return;
      }

      // Clicked empty canvas -> exit editing & pan viewport
      if (memoState.editingNodeId) {
        memoState.editingNodeId = "";
        renderCanvasBoard();
      }
      memoState.selectedNodeId = "";
      $$("#memo-board-stage .cv-node").forEach((el) => el.classList.remove("selected"));
      const vp = memoState.draftCanvas.viewport;
      const startX = e.clientX, startY = e.clientY;
      const origX = vp.x, origY = vp.y;
      _cvViewportEl.classList.add("panning");
      try { _cvViewportEl.setPointerCapture(e.pointerId); } catch (_) {}
      const onMove = (mv) => {
        vp.x = Math.round(origX + (mv.clientX - startX));
        vp.y = Math.round(origY + (mv.clientY - startY));
        _cvApplyViewport();
      };
      const onUp = (up) => {
        _cvViewportEl.classList.remove("panning");
        _cvViewportEl.removeEventListener("pointermove", onMove);
        _cvViewportEl.removeEventListener("pointerup", onUp);
        _cvViewportEl.removeEventListener("pointercancel", onUp);
        try { _cvViewportEl.releasePointerCapture(up.pointerId); } catch (_) {}
        scheduleMemoSave();
      };
      _cvViewportEl.addEventListener("pointermove", onMove);
      _cvViewportEl.addEventListener("pointerup", onUp);
      _cvViewportEl.addEventListener("pointercancel", onUp);
    });
  }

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

  let iptvLoadSeq = 0;
  async function loadIptv(forceRefresh = false, sourceOverride = "", favoriteId = "") {
    const seq = ++iptvLoadSeq;
    const viewSeq = favoriteViewSeq;
    const listEl = $("#iptv-channels");
    listEl.innerHTML = `<div class="empty-state">正在加载直播频道列表...</div>`;
    try {
      const sid = sourceOverride || $("#iptv-source-select").value || state.iptv.activeSource;
      const data = await api(`/api/iptv/channels?source=${encodeURIComponent(sid)}&refresh=${forceRefresh ? "1" : "0"}`);
      if (seq !== iptvLoadSeq) return;
      state.iptv.loaded = true;
      state.iptv.activeSource = data.active_source || sid;
      state.iptv.customUrl = data.custom_url || "";
      state.iptv.groups = data.groups || [];
      state.iptv.channels = data.channels || [];
      state.iptv.favorites = data.favorites || [];
      $("#iptv-source-select").value = state.iptv.activeSource;
      renderIptvGroups();
      renderIptvChannels();
      if (favoriteId && viewSeq === favoriteViewSeq && state.activePage === "anime") {
        const channel = state.iptv.channels.find((ch) => ch.id === favoriteId);
        if (channel) playIptvChannel(channel);
        else toast("当前直播源已无此收藏频道");
      }
    } catch (e) {
      if (seq !== iptvLoadSeq) return;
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
      api("/api/auth/status").then(setupNetSwitch).catch(() => {});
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
      applyNotesPayload(res, { force: true });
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
    applyNotesPayload(res, { force: true });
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
  const actArchiveBtn = $("#act-archive");
  if (actArchiveBtn) actArchiveBtn.addEventListener("click", () => archiveCompress());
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

  // External Subtitle Controls in Lightbox
  (() => {
    const subBtn = $("#modal-sub-btn");
    const panel = $("#modal-sub-panel");
    const uploadBtn = $("#modal-sub-upload-btn");
    const fileInput = $("#modal-sub-file");
    const adjustOffset = (delta) => {
      previewSub.offset = delta === null ? 0 : Math.round((previewSub.offset + delta) * 10) / 10;
      const vid = $("#modal-body video");
      if (vid && previewSub.activeIdx >= 0) applyPreviewSubtitleTrack(vid);
      else syncPreviewSubUi();
    };
    if (subBtn && panel) {
      subBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = panel.classList.contains("hidden");
        panel.classList.toggle("hidden", !willOpen);
        if (willOpen) syncPreviewSubUi();
      });
      panel.addEventListener("click", (e) => e.stopPropagation());
      $("#modal-body")?.addEventListener("click", () => closePreviewSubPanel());
    }
    if (uploadBtn && fileInput) {
      uploadBtn.addEventListener("click", () => {
        fileInput.value = "";
        fileInput.click();
      });
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const ext = (file.name.split(".").pop() || "srt").toLowerCase();
        if (!["srt", "vtt", "ass", "ssa"].includes(ext)) {
          toast("仅支持 .srt / .vtt / .ass / .ssa 字幕文件");
          return;
        }
        try {
          const rawText = await decodeSubtitleFile(file);
          previewSub.tracks.unshift({
            name: file.name,
            label: `本地 · ${file.name}`,
            ext,
            lang: "zh",
            local: true,
            rawText,
          });
          previewSub.activeIdx = 0;
          const vid = $("#modal-body video");
          applyPreviewSubtitleTrack(vid);
          toast(`已加载本地字幕：${file.name}`);
        } catch (err) {
          toast(`读取字幕失败：${err.message || err}`);
        }
      });
    }
    document.querySelectorAll("#modal-sub-sizes button[data-sub-size]").forEach((btn) => {
      btn.addEventListener("click", () => applyPreviewSubSize(btn.dataset.subSize));
    });
    $("#modal-sub-offset-minus")?.addEventListener("click", () => adjustOffset(-0.5));
    $("#modal-sub-offset-plus")?.addEventListener("click", () => adjustOffset(0.5));
    $("#modal-sub-offset-reset")?.addEventListener("click", () => adjustOffset(null));
    applyPreviewSubSize(previewSub.size);
  })();

  // Video Lightbox OSD, Volume & Seek Helpers (Keyboard + Mobile Touch)
  let _previewOsdTimer = null;
  function fmtVideoClock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  function showPreviewVideoOsd(text, persist = false) {
    const el = $("#modal-video-osd");
    if (!el) return;
    clearTimeout(_previewOsdTimer);
    el.textContent = text;
    el.classList.remove("hidden");
    if (!persist) {
      _previewOsdTimer = setTimeout(() => el.classList.add("hidden"), 850);
    }
  }
  function hidePreviewVideoOsd() {
    clearTimeout(_previewOsdTimer);
    $("#modal-video-osd")?.classList.add("hidden");
  }
  function getSavedVideoVolume() {
    try {
      const raw = localStorage.getItem("novanas_video_vol");
      if (raw === null) return null;
      const v = Number(raw);
      return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null;
    } catch (_) {
      return null;
    }
  }
  function saveVideoVolume(v) {
    try { localStorage.setItem("novanas_video_vol", String(Math.max(0, Math.min(1, v)))); } catch (_) {}
  }
  function getVideoSeekBounds(vid) {
    if (!vid) return null;
    if (Number.isFinite(vid.duration) && vid.duration > 0) {
      return { start: 0, end: vid.duration };
    }
    if (vid.seekable && vid.seekable.length > 0) {
      const idx = vid.seekable.length - 1;
      const s = vid.seekable.start(idx);
      const e = vid.seekable.end(idx);
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) return { start: s, end: e };
    }
    return null;
  }
  function seekPreviewVideo(vid, deltaSec) {
    if (!vid) return;
    const bounds = getVideoSeekBounds(vid);
    const cur = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
    const minT = bounds ? bounds.start : 0;
    const maxT = bounds ? bounds.end : Math.max(cur + Math.max(0, deltaSec), 0);
    const target = Math.max(minT, Math.min(maxT, cur + deltaSec));
    try { vid.currentTime = target; } catch (_) {}
    const sign = deltaSec >= 0 ? `⏩ +${Math.abs(deltaSec)}s` : `⏪ -${Math.abs(deltaSec)}s`;
    const durStr = bounds ? ` / ${fmtVideoClock(bounds.end)}` : "";
    showPreviewVideoOsd(`${sign} · ${fmtVideoClock(target)}${durStr}`);
  }
  function setPreviewVideoVolume(vid, targetVol, persist = false) {
    if (!vid) return;
    const next = Math.max(0, Math.min(1, Math.round(targetVol * 100) / 100));
    try {
      vid.volume = next;
      vid.muted = next <= 0;
    } catch (_) {}
    saveVideoVolume(next);
    const pct = Math.round(next * 100);
    const icon = pct <= 0 ? "🔇 静音" : (pct < 50 ? `🔉 音量 ${pct}%` : `🔊 音量 ${pct}%`);
    showPreviewVideoOsd(icon, persist);
  }
  function adjustPreviewVideoVolume(vid, delta) {
    if (!vid) return;
    const cur = vid.muted ? 0 : (Number.isFinite(vid.volume) ? vid.volume : 1);
    setPreviewVideoVolume(vid, cur + delta, false);
  }

  // Touch Pinch-to-Zoom, Pan, Double-Tap, Wheel Zoom & Swipe (Images) + Seek/Volume/2x (Videos)
  (() => {
    const body = $("#modal-body");
    let mode = "none"; // 'swipe' | 'pan' | 'pinch' | 'vpending' | 'vseek' | 'vvol' | 'vhold'
    let sx = 0, sy = 0, dx = 0;
    let startTx = 0, startTy = 0;
    let startDist = 0, startScale = 1;
    let lastTapTime = 0, lastTapX = 0, lastTapY = 0;
    let vStartTime = 0, vStartVol = 1, vPrevRate = 1, vSeekTarget = null, vHoldTimer = null;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    const clearVHold = () => {
      if (vHoldTimer) { clearTimeout(vHoldTimer); vHoldTimer = null; }
    };

    body.addEventListener("touchstart", (e) => {
      clearVHold();
      const img = body.querySelector("img");
      const vid = body.querySelector("video");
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

      // Video touch controls: horizontal swipe = seek, vertical swipe = volume, long press = 2x
      if (vid) {
        const vRect = vid.getBoundingClientRect();
        // Leave bottom native controls bar untouched
        if (t.clientY >= vRect.bottom - 60 && t.clientY <= vRect.bottom + 14) { mode = "none"; return; }
        if (t.clientY < 56) { mode = "none"; return; }
        sx = t.clientX; sy = t.clientY; dx = 0;
        vStartTime = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
        vStartVol = vid.muted ? 0 : (Number.isFinite(vid.volume) ? vid.volume : 1);
        vPrevRate = vid.playbackRate || 1;
        vSeekTarget = null;
        mode = "vpending";
        if (!vid.paused && !vid.ended) {
          vHoldTimer = setTimeout(() => {
            if (mode !== "vpending" || !vid.isConnected || vid.paused || vid.ended) return;
            mode = "vhold";
            try { vid.playbackRate = 2; } catch (_) {}
            showPreviewVideoOsd("⚡ 2× 倍速播放中", true);
          }, 450);
        }
        return;
      }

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
      if ((mode === "vpending" || mode === "vseek" || mode === "vvol" || mode === "vhold") && e.touches.length === 1) {
        const vid = body.querySelector("video");
        if (!vid) { clearVHold(); mode = "none"; return; }
        const cx = e.touches[0].clientX - sx;
        const cy = e.touches[0].clientY - sy;
        if (mode === "vpending") {
          if (Math.max(Math.abs(cx), Math.abs(cy)) < 10) return;
          clearVHold();
          mode = Math.abs(cx) >= Math.abs(cy) ? "vseek" : "vvol";
        }
        if (mode === "vseek") {
          e.preventDefault();
          const bounds = getVideoSeekBounds(vid);
          if (!bounds) return;
          const rect = body.getBoundingClientRect();
          const span = Math.min(120, Math.max(30, bounds.end - bounds.start));
          const deltaSec = (cx / Math.max(240, rect.width)) * span;
          vSeekTarget = Math.max(bounds.start, Math.min(bounds.end, vStartTime + deltaSec));
          const diff = Math.round(vSeekTarget - vStartTime);
          const sign = diff >= 0 ? `⏩ +${diff}s` : `⏪ ${diff}s`;
          showPreviewVideoOsd(`${sign} · ${fmtVideoClock(vSeekTarget)} / ${fmtVideoClock(bounds.end)}`, true);
          return;
        }
        if (mode === "vvol") {
          e.preventDefault();
          const rect = body.getBoundingClientRect();
          const vSpan = Math.max(180, Math.min(300, rect.height * 0.55));
          const nextVol = vStartVol + (-cy / vSpan);
          setPreviewVideoVolume(vid, nextVol, true);
          return;
        }
        if (mode === "vhold") {
          e.preventDefault();
          return;
        }
      }
      if (mode === "swipe" && e.touches.length === 1) {
        const cx = e.touches[0].clientX - sx;
        const cy = e.touches[0].clientY - sy;
        if (Math.abs(cx) > Math.abs(cy) && Math.abs(cx) > 10) {
          e.preventDefault();
          dx = cx;
          const el = body.querySelector("img");
          if (el) { el.style.transition = "none"; el.style.transform = `translateX(${cx * 0.45}px)`; }
        }
      }
    }, { passive: false });

    const endTouch = (e) => {
      clearVHold();
      if (mode === "vseek") {
        const vid = body.querySelector("video");
        if (vid && vSeekTarget !== null && Number.isFinite(vSeekTarget)) {
          try { vid.currentTime = vSeekTarget; } catch (_) {}
          const bounds = getVideoSeekBounds(vid);
          const diff = Math.round(vSeekTarget - vStartTime);
          const sign = diff >= 0 ? `⏩ +${diff}s` : `⏪ ${diff}s`;
          const durStr = bounds ? ` / ${fmtVideoClock(bounds.end)}` : "";
          showPreviewVideoOsd(`${sign} · ${fmtVideoClock(vSeekTarget)}${durStr}`, false);
        } else {
          hidePreviewVideoOsd();
        }
        vSeekTarget = null;
        mode = "none";
        return;
      }
      if (mode === "vvol") {
        const el = $("#modal-video-osd");
        if (el && !el.classList.contains("hidden")) {
          showPreviewVideoOsd(el.textContent, false);
        }
        mode = "none";
        return;
      }
      if (mode === "vhold") {
        const vid = body.querySelector("video");
        if (vid) {
          try { vid.playbackRate = vPrevRate || 1; } catch (_) {}
        }
        hidePreviewVideoOsd();
        mode = "none";
        return;
      }
      if (mode === "vpending") {
        mode = "none";
        return;
      }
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
        const el = body.querySelector("img");
        if (Math.abs(dx) >= 48) stepPreview(dx < 0 ? 1 : -1);
        else if (el) { el.style.transition = "transform 0.18s ease"; el.style.transform = ""; }
        dx = 0;
      }
    };
    body.addEventListener("touchend", endTouch, { passive: true });
    body.addEventListener("touchcancel", endTouch, { passive: true });
    body.addEventListener("contextmenu", (e) => {
      if (body.querySelector("video") && mode !== "none") e.preventDefault();
    });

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

  // Capture-phase keyboard controls for lightbox video (prevents native <video> double-stepping)
  document.addEventListener("keydown", (e) => {
    const modal = $("#player-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    const vid = $("#modal-body video");
    if (!vid) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) stepPreview(-1);
      else seekPreviewVideo(vid, -15);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) stepPreview(1);
      else seekPreviewVideo(vid, 15);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      adjustPreviewVideoVolume(vid, 0.05);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      adjustPreviewVideoVolume(vid, -0.05);
    } else if (e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (vid.paused) {
        vid.play().catch(() => {});
        showPreviewVideoOsd("▶ 播放");
      } else {
        vid.pause();
        showPreviewVideoOsd("⏸ 暂停");
      }
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      e.stopPropagation();
      vid.muted = !vid.muted;
      const pct = Math.round((vid.volume || 0) * 100);
      showPreviewVideoOsd(vid.muted || pct <= 0 ? "🔇 静音" : `🔊 音量 ${pct}%`);
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      e.stopPropagation();
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else if (vid.requestFullscreen) {
        vid.requestFullscreen().catch(() => {});
      } else if (vid.webkitEnterFullscreen) {
        try { vid.webkitEnterFullscreen(); } catch (_) {}
      }
    }
  }, true);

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
      if (e.key === "Escape") {
        if ($("#modal-sub-panel") && !$("#modal-sub-panel").classList.contains("hidden")) {
          closePreviewSubPanel();
          return;
        }
        closePreview();
        return;
      }
      if ($("#modal-body video")) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); stepPreview(-1); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); stepPreview(1); return; }
      return;
    }
    if (e.key === "Escape") {
      hideContextMenu();
      if ($("#fit-player-modal") && !$("#fit-player-modal").classList.contains("hidden")) { closeFitGuidedPlayer(); return; }
      if ($("#ai-artifact-modal") && !$("#ai-artifact-modal").classList.contains("hidden")) { closeAiArtifactModal(); return; }
      if ($("#ai-settings-modal") && !$("#ai-settings-modal").classList.contains("hidden")) { closeAiSettingsModal(); return; }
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

  /* ========================================================================
     Image Studio (图片工坊) — Paste / Drag / Batch / Edit / Compress / Convert / GIF / Tools
     ======================================================================== */
  const imgState = {
    inited: false,
    caps: null,
    queue: [],          // [{id, name, size, width, height, format, frames, is_video, duration, preview_url, raw_url, download_url, checked}]
    activeId: "",
    results: [],        // output items
    lastZip: null,
    tab: "edit",
    gifSub: "make",
    toolSub: "watermark",
    convFmt: "webp",
    // Interactive canvas edit state
    ctool: "view",      // view | crop | mosaic | blur
    cropRatio: 0,
    crop: null,         // {x,y,w,h} normalized 0..1
    mosaics: [],        // [{x,y,w,h,mode}] normalized 0..1
    rotate: 0,
    flipH: false,
    flipV: false,
    preset: "none",
    loadedImg: null,
    loadedId: "",
    dragging: null,
    nasDir: "/Photos",
    busy: false,
  };

  function imgActiveItem() {
    return imgState.queue.find((x) => x.id === imgState.activeId) || imgState.queue[0] || null;
  }

  function imgSelectedIds(includeVideo = false) {
    const picked = imgState.queue.filter((x) => x.checked && (includeVideo || !x.is_video));
    if (picked.length) return picked.map((x) => x.id);
    return imgState.queue.filter((x) => includeVideo || !x.is_video).map((x) => x.id);
  }

  function imgSetBusy(btn, busy, label) {
    imgState.busy = busy;
    if (!btn) return;
    if (busy) {
      btn.dataset.origText = btn.textContent;
      btn.disabled = true;
      btn.textContent = label || "处理中...";
    } else {
      btn.disabled = false;
      if (btn.dataset.origText) btn.textContent = btn.dataset.origText;
    }
  }

  async function imgUploadFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (!files.length) return;
    const prog = $("#img-upload-progress");
    if (prog) {
      prog.classList.remove("hidden");
      prog.textContent = `准备上传 ${files.length} 个文件...`;
    }
    let done = 0;
    let added = 0;
    const failedNames = [];
    let firstErr = "";
    const results = new Array(files.length).fill(null);
    const pool = 2; // Gentle concurrency for 15-20MB high-res photos on phone NAS
    let cursor = 0;

    async function uploadOne(file, fname) {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await fetch(`/api/imgstudio/upload?name=${encodeURIComponent(fname)}`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) throw new Error(data.error || `上传失败 (${resp.status})`);
          return Object.assign({ checked: true }, data.item);
        } catch (err) {
          lastErr = err;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
        }
      }
      throw lastErr || new Error("上传失败");
    }

    async function worker() {
      while (cursor < files.length) {
        const idx = cursor++;
        const file = files[idx];
        const fname = file.name || `paste_${Date.now()}_${idx}.png`;
        try {
          results[idx] = await uploadOne(file, fname);
          added++;
        } catch (err) {
          failedNames.push(fname);
          if (!firstErr) firstErr = err.message || String(err);
        } finally {
          done++;
          if (prog) prog.textContent = `上传中 ${done} / ${files.length}...`;
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(pool, files.length) }, () => worker()));
    for (const item of results) {
      if (!item) continue;
      imgState.queue.push(item);
      if (!imgState.activeId) imgState.activeId = item.id;
    }
    if (prog) prog.classList.add("hidden");
    renderImgQueue();
    imgSyncActiveToStage();
    if (added && !failedNames.length) toast(`已全部导入 ${added} 个文件`);
    else if (added && failedNames.length) toast(`已导入 ${added} 个，失败 ${failedNames.length} 个（${firstErr}）`);
    else if (failedNames.length) toast(`导入失败：${firstErr}`);
  }

  function renderImgQueue() {
    const sec = $("#img-queue-section");
    const grid = $("#img-queue-grid");
    const dz = $("#img-dropzone");
    const cnt = $("#img-queue-count");
    const logoSel = $("#img-wm-logo-sel");
    const vidHint = $("#img-vid-hint");
    if (!sec || !grid) return;

    const total = imgState.queue.length;
    sec.classList.toggle("hidden", total === 0);
    if (dz) dz.classList.toggle("compact", total > 0);
    if (cnt) {
      const selN = imgState.queue.filter((x) => x.checked).length;
      cnt.textContent = `队列 ${total} 项 · 已选 ${selN} 项`;
    }

    if (logoSel) {
      const imgs = imgState.queue.filter((x) => !x.is_video);
      logoSel.innerHTML = imgs.length
        ? imgs.map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join("")
        : `<option value="">请先上传 Logo 图片</option>`;
    }

    if (vidHint) {
      const vid = imgState.queue.find((x) => x.id === imgState.activeId && x.is_video) || imgState.queue.find((x) => x.is_video);
      vidHint.textContent = vid
        ? `当前视频：${vid.name}（${vid.width}×${vid.height}${vid.duration ? ` · ${vid.duration}s` : ""}）`
        : "请先上传或从 NAS 选取一段视频（MP4 / MOV / WebM，建议截取 15 秒以内以控制 GIF 体积）。";
    }

    grid.innerHTML = imgState.queue.map((item, idx) => {
      const isActive = item.id === imgState.activeId;
      const badge = item.is_video
        ? `视频 ${item.duration ? item.duration + "s" : ""}`
        : item.frames > 1
          ? `GIF ${item.frames}帧`
          : (item.format || "IMG");
      return `
        <div class="img-q-item ${isActive ? "active" : ""}" data-qid="${item.id}">
          <div class="img-q-thumb">
            <img src="${item.preview_url}" alt="${escapeHtml(item.name)}" loading="lazy" />
            <input type="checkbox" class="img-q-check" data-qchk="${item.id}" ${item.checked ? "checked" : ""} />
            <span class="img-q-idx">#${idx + 1}</span>
            <span class="img-q-badge">${escapeHtml(badge)}</span>
          </div>
          <div class="img-q-info">
            <div class="img-q-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
            <div class="img-q-meta">${item.width || "?"}×${item.height || "?"} · ${fmtBytes(item.size)}</div>
          </div>
          <div class="img-q-ops">
            <div>
              <button type="button" class="img-q-op" data-qmv="left" data-qid="${item.id}" title="前移">◀</button>
              <button type="button" class="img-q-op" data-qmv="right" data-qid="${item.id}" title="后移">▶</button>
            </div>
            <button type="button" class="img-q-op del" data-qdel="${item.id}" title="移除">✕</button>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll(".img-q-item").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("input,button")) return;
        imgState.activeId = card.dataset.qid;
        renderImgQueue();
        imgSyncActiveToStage();
      });
    });
    grid.querySelectorAll(".img-q-check").forEach((chk) => {
      chk.addEventListener("change", () => {
        const it = imgState.queue.find((x) => x.id === chk.dataset.qchk);
        if (it) it.checked = chk.checked;
        if (cnt) cnt.textContent = `队列 ${imgState.queue.length} 项 · 已选 ${imgState.queue.filter((x) => x.checked).length} 项`;
      });
    });
    grid.querySelectorAll("[data-qmv]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const i = imgState.queue.findIndex((x) => x.id === btn.dataset.qid);
        if (i < 0) return;
        const j = btn.dataset.qmv === "left" ? i - 1 : i + 1;
        if (j < 0 || j >= imgState.queue.length) return;
        const tmp = imgState.queue[i];
        imgState.queue[i] = imgState.queue[j];
        imgState.queue[j] = tmp;
        renderImgQueue();
      });
    });
    grid.querySelectorAll("[data-qdel]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.qdel;
        imgState.queue = imgState.queue.filter((x) => x.id !== id);
        if (imgState.activeId === id) imgState.activeId = imgState.queue[0]?.id || "";
        api("/api/imgstudio/process", { method: "POST", body: JSON.stringify({ action: "clear", ids: [id] }) }).catch(() => {});
        renderImgQueue();
        imgSyncActiveToStage();
      });
    });
  }

  /* ── Interactive Edit Canvas ── */
  function imgResetEditParams(keepImage = true) {
    imgState.crop = null;
    imgState.mosaics = [];
    imgState.rotate = 0;
    imgState.flipH = false;
    imgState.flipV = false;
    imgState.preset = "none";
    const setVal = (sel, v) => { const el = $(sel); if (el) el.value = v; };
    setVal("#img-ed-rot", 0);
    setVal("#img-ed-resize-mode", "keep");
    setVal("#img-ed-pct", 100);
    setVal("#img-ed-br", 100);
    setVal("#img-ed-co", 100);
    setVal("#img-ed-sa", 100);
    setVal("#img-ed-sh", 100);
    setVal("#img-ed-bl", 0);
    setVal("#img-ed-rad", 0);
    setVal("#img-ed-pad", 0);
    setVal("#img-ed-fmt", "keep");
    setVal("#img-ed-qual", 90);
    $$("#img-ed-presets .img-chip").forEach((b) => b.classList.toggle("active", b.dataset.preset === "none"));
    imgUpdateEditLabels();
    imgToggleResizeInputs();
    if (keepImage) imgRenderCanvas();
  }

  function imgUpdateEditLabels() {
    const pairs = [
      ["#img-ed-rot", "#img-ed-rot-val", "°"],
      ["#img-ed-pct", "#img-ed-pct-val", "%"],
      ["#img-ed-br", "#img-ed-br-val", "%"],
      ["#img-ed-co", "#img-ed-co-val", "%"],
      ["#img-ed-sa", "#img-ed-sa-val", "%"],
      ["#img-ed-sh", "#img-ed-sh-val", "%"],
      ["#img-ed-bl", "#img-ed-bl-val", ""],
      ["#img-ed-rad", "#img-ed-rad-val", "%"],
    ];
    for (const [inp, lbl, unit] of pairs) {
      const a = $(inp), b = $(lbl);
      if (a && b) b.textContent = a.value + unit;
    }
    $("#btn-img-undo-mask")?.classList.toggle("hidden", imgState.mosaics.length === 0);
    $("#btn-img-clear-crop")?.classList.toggle("hidden", !imgState.crop);
  }

  function imgToggleResizeInputs() {
    const mode = $("#img-ed-resize-mode")?.value || "keep";
    $("#img-ed-px-row")?.classList.toggle("hidden", mode !== "pixels");
    $("#img-ed-lock-wrap")?.classList.toggle("hidden", mode !== "pixels");
    $("#img-ed-pct-row")?.classList.toggle("hidden", mode !== "percent");
    $("#img-ed-max-row")?.classList.toggle("hidden", mode !== "max_side");
  }

  function imgSyncActiveToStage() {
    const item = imgActiveItem();
    const empty = $("#img-stage-empty");
    const wrap = $("#img-canvas-wrap");
    const info = $("#img-stage-info");
    if (!item || item.is_video) {
      imgState.loadedImg = null;
      imgState.loadedId = "";
      empty?.classList.remove("hidden");
      wrap?.classList.add("hidden");
      if (empty) empty.textContent = item?.is_video ? "当前选中为视频文件，请切换到「GIF 动图 → 视频转 GIF」处理" : "上传图片后将在此实时预览编辑效果";
      if (info) info.textContent = item ? `${item.name} · 视频` : "请先上传或选中一张图片";
      return;
    }
    if (info) info.textContent = `${item.name} · ${item.width}×${item.height} · ${fmtBytes(item.size)}`;
    if ($("#img-ed-w") && !$("#img-ed-w").value) $("#img-ed-w").value = item.width || "";
    if ($("#img-ed-h") && !$("#img-ed-h").value) $("#img-ed-h").value = item.height || "";

    if (imgState.loadedId === item.id && imgState.loadedImg) {
      empty?.classList.add("hidden");
      wrap?.classList.remove("hidden");
      imgRenderCanvas();
      return;
    }
    imgState.crop = null;
    imgState.mosaics = [];
    if ($("#img-ed-w")) $("#img-ed-w").value = item.width || "";
    if ($("#img-ed-h")) $("#img-ed-h").value = item.height || "";
    imgUpdateEditLabels();

    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => {
      imgState.loadedImg = im;
      imgState.loadedId = item.id;
      empty?.classList.add("hidden");
      wrap?.classList.remove("hidden");
      imgRenderCanvas();
    };
    im.src = item.raw_url;
  }

  function imgCanvasFilterString() {
    const br = (parseFloat($("#img-ed-br")?.value || "100") / 100).toFixed(2);
    const co = (parseFloat($("#img-ed-co")?.value || "100") / 100).toFixed(2);
    const sa = (parseFloat($("#img-ed-sa")?.value || "100") / 100).toFixed(2);
    const bl = parseFloat($("#img-ed-bl")?.value || "0");
    let f = `brightness(${br}) contrast(${co}) saturate(${sa})`;
    if (bl > 0) f += ` blur(${(bl * 0.6).toFixed(1)}px)`;
    if (imgState.preset === "bw") f += " grayscale(1)";
    else if (imgState.preset === "vintage") f += " sepia(0.65) contrast(1.08)";
    else if (imgState.preset === "warm") f += " sepia(0.22) saturate(1.18)";
    else if (imgState.preset === "cool") f += " hue-rotate(15deg) saturate(1.06)";
    else if (imgState.preset === "vivid") f += " saturate(1.38) contrast(1.12)";
    else if (imgState.preset === "invert") f += " invert(1)";
    return f;
  }

  function imgRenderCanvas() {
    const canvas = $("#img-edit-canvas");
    const im = imgState.loadedImg;
    if (!canvas || !im) return;
    const maxW = 780;
    const maxH = 500;
    const scale = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight);
    const cw = Math.max(20, Math.round(im.naturalWidth * scale));
    const ch = Math.max(20, Math.round(im.naturalHeight * scale));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);

    // Draw base image with live lighting/filter preview
    ctx.save();
    ctx.filter = imgCanvasFilterString();
    ctx.drawImage(im, 0, 0, cw, ch);
    ctx.restore();

    // Draw privacy mosaic/blur previews
    for (const m of imgState.mosaics) {
      const mx = Math.round(m.x * cw);
      const my = Math.round(m.y * ch);
      const mw = Math.max(4, Math.round(m.w * cw));
      const mh = Math.max(4, Math.round(m.h * ch));
      if (m.mode === "blur") {
        ctx.save();
        ctx.beginPath();
        ctx.rect(mx, my, mw, mh);
        ctx.clip();
        ctx.filter = "blur(8px)";
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      } else {
        const blk = Math.max(6, Math.round(Math.min(cw, ch) / 36));
        const off = document.createElement("canvas");
        off.width = Math.max(1, Math.round(mw / blk));
        off.height = Math.max(1, Math.round(mh / blk));
        const octx = off.getContext("2d");
        octx.drawImage(canvas, mx, my, mw, mh, 0, 0, off.width, off.height);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, 0, 0, off.width, off.height, mx, my, mw, mh);
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = "rgba(212, 180, 131, 0.7)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1);
      ctx.restore();
    }

    // Apply CSS transform & border-radius preview on canvas element itself when in view mode
    const rad = parseFloat($("#img-ed-rad")?.value || "0");
    canvas.style.borderRadius = rad > 0 ? `${rad}%` : "6px";
    const transforms = [];
    if (imgState.ctool === "view") {
      if (imgState.rotate) transforms.push(`rotate(${imgState.rotate}deg)`);
      if (imgState.flipH) transforms.push("scaleX(-1)");
      if (imgState.flipV) transforms.push("scaleY(-1)");
    }
    canvas.style.transform = transforms.join(" ");

    // Draw crop overlay
    if (imgState.crop && imgState.crop.w > 0.005 && imgState.crop.h > 0.005) {
      const cx = Math.round(imgState.crop.x * cw);
      const cy = Math.round(imgState.crop.y * ch);
      const bw = Math.round(imgState.crop.w * cw);
      const bh = Math.round(imgState.crop.h * ch);
      ctx.save();
      ctx.fillStyle = "rgba(7, 9, 14, 0.58)";
      ctx.fillRect(0, 0, cw, cy);
      ctx.fillRect(0, cy + bh, cw, ch - (cy + bh));
      ctx.fillRect(0, cy, cx, bh);
      ctx.fillRect(cx + bw, cy, cw - (cx + bw), bh);
      ctx.strokeStyle = "#d4b483";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + 1, cy + 1, Math.max(1, bw - 2), Math.max(1, bh - 2));
      // Rule of thirds lines
      ctx.strokeStyle = "rgba(245, 242, 235, 0.3)";
      ctx.lineWidth = 1;
      for (let k = 1; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(cx + (bw * k) / 3, cy);
        ctx.lineTo(cx + (bw * k) / 3, cy + bh);
        ctx.moveTo(cx, cy + (bh * k) / 3);
        ctx.lineTo(cx + bw, cy + (bh * k) / 3);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function imgCanvasNormPos(canvas, ev) {
    const r = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)));
    return { x, y };
  }

  /* ── Results Rendering & Before/After Compare ── */
  function renderImgResults(resData, summaryText = "") {
    const card = $("#img-results-card");
    const grid = $("#img-results-grid");
    const sumEl = $("#img-res-summary");
    const zipBtn = $("#btn-img-zip-dl");
    if (!card || !grid) return;

    const items = resData.items || [];
    imgState.results = items;
    imgState.lastZip = resData.zip || null;

    card.classList.toggle("hidden", items.length === 0 && !imgState.lastZip);
    if (sumEl) {
      if (summaryText) {
        sumEl.textContent = summaryText;
      } else if (resData.total_orig && resData.total_new != null) {
        sumEl.textContent = `已处理 ${items.length} 项 · 总体积 ${fmtBytes(resData.total_orig)} → ${fmtBytes(resData.total_new)}（节省 ${resData.total_saved_pct}%）`;
      } else {
        sumEl.textContent = `已生成 ${items.length} 个输出文件`;
      }
    }
    if (zipBtn) {
      if (imgState.lastZip) {
        zipBtn.href = imgState.lastZip.download_url;
        zipBtn.classList.remove("hidden");
      } else if (items.length > 1) {
        zipBtn.href = "#";
        zipBtn.classList.remove("hidden");
      } else {
        zipBtn.classList.add("hidden");
      }
    }

    grid.innerHTML = items.map((it) => {
      const isPdfOrZip = it.format === "PDF" || it.format === "ZIP" || /\.pdf$/i.test(it.name);
      const deltaHtml = (it.saved_pct != null && it.orig_size)
        ? `<span class="img-res-delta ${it.saved_pct < 0 ? "grow" : ""}">${it.saved_pct >= 0 ? `-${it.saved_pct}%` : `+${Math.abs(it.saved_pct)}%`}</span>`
        : "";
      const previewHtml = isPdfOrZip
        ? `<div style="font-size:13px;color:#e6cca0;font-weight:600;">${escapeHtml(it.format || "FILE")} · ${fmtBytes(it.size)}</div>`
        : `<img src="${it.preview_url}" alt="${escapeHtml(it.name)}" loading="lazy" />`;
      const canCompare = !!it.orig_id && !isPdfOrZip;
      return `
        <div class="img-res-item">
          <div class="img-res-preview" data-resprev="${it.id}">
            ${previewHtml}
            ${deltaHtml}
          </div>
          <div class="img-res-body">
            <div class="img-res-name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="img-res-meta">
              ${it.width ? `${it.width}×${it.height} · ` : ""}${escapeHtml(it.format || "")} · ${fmtBytes(it.size)}${it.orig_size ? ` (原 ${fmtBytes(it.orig_size)})` : ""}${it.note ? ` · ${escapeHtml(it.note)}` : ""}
            </div>
            <div class="img-res-btns">
              ${canCompare ? `<button type="button" class="btn btn-xs btn-soft" data-rescmp="${it.id}">前后对比</button>` : ""}
              <a class="btn btn-xs btn-primary" href="${it.download_url}" download>下载</a>
              <button type="button" class="btn btn-xs btn-soft" data-ressave="${it.id}">存 NAS</button>
              ${!isPdfOrZip ? `<button type="button" class="btn btn-xs btn-soft" data-resrequeue="${it.id}">继续编辑</button>` : ""}
            </div>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll("[data-resprev],[data-rescmp]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.resprev || el.dataset.rescmp;
        const it = imgState.results.find((x) => x.id === id);
        if (it && !/\.pdf$|\.zip$/i.test(it.name)) openImgCompareModal(it);
      });
    });
    grid.querySelectorAll("[data-ressave]").forEach((btn) => {
      btn.addEventListener("click", () => imgSaveToNas([btn.dataset.ressave], btn));
    });
    grid.querySelectorAll("[data-resrequeue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = imgState.results.find((x) => x.id === btn.dataset.resrequeue);
        if (!it) return;
        if (!imgState.queue.some((q) => q.id === it.id)) {
          imgState.queue.push(Object.assign({ checked: true }, it));
        }
        imgState.activeId = it.id;
        renderImgQueue();
        imgSyncActiveToStage();
        imgSwitchTab("edit");
        toast("已加入编辑队列");
      });
    });

    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function openImgCompareModal(outItem) {
    const modal = $("#img-compare-modal");
    const stage = $("#img-cmp-stage");
    const single = $("#img-cmp-single");
    const orig = imgState.queue.find((x) => x.id === outItem.orig_id);
    if (!modal) return;
    $("#img-cmp-title").textContent = outItem.name;
    $("#img-cmp-dl").href = outItem.download_url;
    $("#img-cmp-meta").textContent = orig
      ? `原图 ${orig.width}×${orig.height} (${fmtBytes(orig.size)}) → 处理后 ${outItem.width}×${outItem.height} (${fmtBytes(outItem.size)})`
      : `${outItem.width}×${outItem.height} · ${fmtBytes(outItem.size)}`;

    if (orig && !orig.is_video && outItem.format !== "GIF") {
      stage.classList.remove("hidden");
      single.classList.add("hidden");
      $("#img-cmp-before").src = orig.raw_url;
      $("#img-cmp-after").src = outItem.raw_url;
      $("#img-cmp-tag-l").textContent = `原图 · ${fmtBytes(orig.size)}`;
      $("#img-cmp-tag-r").textContent = `处理后 · ${fmtBytes(outItem.size)}`;
      const sl = $("#img-cmp-slider");
      sl.value = 50;
      $("#img-cmp-before-clip").style.clipPath = "inset(0 50% 0 0)";
      $("#img-cmp-divider").style.left = "50%";
    } else {
      stage.classList.add("hidden");
      single.classList.remove("hidden");
      $("#img-cmp-single-img").src = outItem.raw_url;
    }
    modal.classList.remove("hidden");
  }

  async function imgSaveToNas(ids, btn) {
    const folder = ($("#img-save-folder")?.value || "/Photos/ImageStudio").trim() || "/Photos/ImageStudio";
    imgSetBusy(btn, true, "保存中...");
    try {
      const res = await api("/api/imgstudio/process", {
        method: "POST",
        body: JSON.stringify({ action: "save_nas", ids, options: { folder } }),
      });
      toast(`已保存 ${res.count} 个文件到 NAS：${res.folder}`);
    } catch (err) {
      toast(err.message);
    } finally {
      imgSetBusy(btn, false);
    }
  }

  /* ── NAS File Picker ── */
  async function loadImgNasDir(dir) {
    const list = $("#img-nas-list");
    const pathEl = $("#img-nas-path");
    imgState.nasDir = dir || "/";
    if (pathEl) pathEl.textContent = imgState.nasDir;
    if (list) list.innerHTML = `<div class="muted-text" style="padding:16px;">正在读取目录...</div>`;
    try {
      const data = await api(`/api/files?path=${encodeURIComponent(imgState.nasDir)}`);
      const items = (data.items || []).filter((it) => {
        if (it.is_dir) return true;
        return /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|ico|mp4|mov|webm|mkv)$/i.test(it.name);
      });
      if (!items.length) {
        list.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">该目录下暂无图片或视频</div>`;
        return;
      }
      list.innerHTML = items.map((it) => `
        <div class="img-nas-row" data-npath="${escapeHtml(it.path)}" data-ndir="${it.is_dir ? "1" : "0"}">
          <span class="img-nas-row-name">${it.is_dir ? "[目录] " : ""}${escapeHtml(it.name)}</span>
          <span class="img-nas-row-meta">${it.is_dir ? "打开 →" : fmtBytes(it.size || 0)}</span>
        </div>`).join("");
      list.querySelectorAll(".img-nas-row").forEach((row) => {
        row.addEventListener("click", async () => {
          if (row.dataset.ndir === "1") {
            loadImgNasDir(row.dataset.npath);
            return;
          }
          row.style.opacity = "0.5";
          try {
            const res = await api("/api/imgstudio/upload", {
              method: "POST",
              body: JSON.stringify({ nas_path: row.dataset.npath }),
            });
            const item = Object.assign({ checked: true }, res.item);
            imgState.queue.push(item);
            if (!imgState.activeId) imgState.activeId = item.id;
            renderImgQueue();
            imgSyncActiveToStage();
            toast(`已从 NAS 导入：${item.name}`);
          } catch (err) {
            toast(err.message);
          } finally {
            row.style.opacity = "1";
          }
        });
      });
    } catch (err) {
      if (list) list.innerHTML = `<div class="muted-text" style="padding:16px;">读取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  function imgSwitchTab(tab) {
    imgState.tab = tab;
    $$("#img-mode-tabs .img-tab").forEach((b) => b.classList.toggle("active", b.dataset.imgtab === tab));
    $$("#page-imgstudio .img-panel").forEach((p) => p.classList.toggle("active", p.id === `img-panel-${tab}`));
    if (tab === "edit") imgSyncActiveToStage();
    if (tab === "tools" && imgState.toolSub === "inspect") imgRunInspect();
  }

  async function imgRunInspect() {
    const item = imgActiveItem();
    const box = $("#img-inspect-body");
    if (!box) return;
    if (!item) {
      box.innerHTML = `<div class="muted-text" style="font-size:12.5px;padding:10px 0;">请先上传或选中一张图片</div>`;
      return;
    }
    box.innerHTML = `<div class="muted-text" style="font-size:12.5px;padding:10px 0;">正在解析元数据与色板...</div>`;
    try {
      const res = await api("/api/imgstudio/process", {
        method: "POST",
        body: JSON.stringify({ action: "inspect", ids: [item.id], options: {} }),
      });
      const palHtml = (res.palette || []).length
        ? `<div class="img-palette-row">${res.palette.map((c) => `
            <button type="button" class="img-swatch" data-copyhex="${c.hex}" title="点击复制 ${c.hex}">
              <span class="img-swatch-dot" style="background:${c.hex};"></span>
              <span>${c.hex.toUpperCase()}</span>
              <span class="muted-text">${c.pct}%</span>
            </button>`).join("")}</div>`
        : `<div class="muted-text" style="font-size:12px;">暂无色板数据</div>`;

      const exifEntries = Object.entries(res.exif || {});
      const exifHtml = exifEntries.length
        ? `<table class="img-exif-table">${exifEntries.slice(0, 28).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(typeof v === "object" ? JSON.stringify(v) : String(v))}</td></tr>`).join("")}</table>`
        : `<div class="muted-text" style="font-size:12px;">该图片无 EXIF 拍摄隐私信息（已纯净）</div>`;

      const b64Html = res.base64
        ? `<textarea id="img-b64-out" class="input-field img-b64-ta" readonly>${escapeHtml(res.base64)}</textarea>
           <button type="button" id="btn-img-copy-b64" class="btn btn-xs btn-soft" style="margin-top:8px;">复制 Base64 DataURL</button>`
        : `<div class="muted-text" style="font-size:12px;">${res.base64_truncated ? "图片大于 2MB，已跳过 Base64 预览（可先压缩后再转）" : "不支持 Base64 转换"}</div>`;

      box.innerHTML = `
        <div class="img-inspect-grid">
          <div class="img-inspect-box"><h4>主色调色板（点击色块复制 HEX）</h4>${palHtml}</div>
          <div class="img-inspect-box"><h4>Base64 编码</h4>${b64Html}</div>
          <div class="img-inspect-box" style="grid-column:1 / -1;"><h4>EXIF 元数据 (${exifEntries.length} 项)${res.gps ? " · 含 GPS 定位" : ""}</h4>${exifHtml}</div>
        </div>`;

      box.querySelectorAll("[data-copyhex]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(btn.dataset.copyhex); toast(`已复制颜色 ${btn.dataset.copyhex}`); }
          catch { toast(btn.dataset.copyhex); }
        });
      });
      $("#btn-img-copy-b64")?.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(res.base64); toast("已复制 Base64 DataURL"); }
        catch { toast("复制失败，请手动选中文本框复制"); }
      });
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="padding:10px 0;">解析失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function initImageStudio() {
    if (!imgState.caps) {
      try {
        imgState.caps = await api("/api/imgstudio/caps");
        const b = $("#img-caps-badge");
        if (b && imgState.caps) {
          const tags = ["WebP"];
          if (imgState.caps.avif) tags.push("AVIF");
          if (imgState.caps.ffmpeg) tags.push("FFmpeg");
          b.textContent = tags.join(" · ");
        }
      } catch {}
    }
    if (imgState.inited) {
      imgSyncActiveToStage();
      return;
    }
    imgState.inited = true;

    // Upload triggers (button, dropzone, add more)
    const fileInp = $("#img-file-input");
    const openPicker = () => fileInp?.click();
    $("#btn-img-upload")?.addEventListener("click", openPicker);
    $("#btn-img-add-more")?.addEventListener("click", openPicker);
    $("#img-dropzone")?.addEventListener("click", openPicker);
    fileInp?.addEventListener("change", () => {
      if (fileInp.files?.length) imgUploadFiles(fileInp.files);
      fileInp.value = "";
    });

    // Global Drag & Drop when on Image Studio page
    let dragDepth = 0;
    const overlay = $("#img-drag-overlay");
    const dz = $("#img-dropzone");
    window.addEventListener("dragenter", (e) => {
      if (state.activePage !== "imgstudio") return;
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.remove("hidden");
      dz?.classList.add("drag-over");
    });
    window.addEventListener("dragover", (e) => {
      if (state.activePage !== "imgstudio") return;
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", () => {
      if (state.activePage !== "imgstudio") return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        overlay?.classList.add("hidden");
        dz?.classList.remove("drag-over");
      }
    });
    window.addEventListener("drop", (e) => {
      if (state.activePage !== "imgstudio") return;
      dragDepth = 0;
      overlay?.classList.add("hidden");
      dz?.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        imgUploadFiles(e.dataTransfer.files);
      }
    });

    // Global Ctrl+V / Cmd+V Paste Upload when on Image Studio page
    window.addEventListener("paste", (e) => {
      if (state.activePage !== "imgstudio") return;
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const dt = e.clipboardData;
      if (!dt) return;
      const pasted = [];
      for (const item of Array.from(dt.items || [])) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f && (f.type.startsWith("image/") || f.type.startsWith("video/"))) {
            const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
            const named = f.name && f.name !== "image.png" ? f : new File([f], `paste_${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}.${ext}`, { type: f.type });
            pasted.push(named);
          }
        }
      }
      if (pasted.length) {
        e.preventDefault();
        imgUploadFiles(pasted);
      }
    });

    // Queue top buttons
    $("#btn-img-clear-all")?.addEventListener("click", () => {
      imgState.queue = [];
      imgState.activeId = "";
      imgState.loadedImg = null;
      imgState.loadedId = "";
      api("/api/imgstudio/process", { method: "POST", body: JSON.stringify({ action: "clear", ids: [] }) }).catch(() => {});
      renderImgQueue();
      imgSyncActiveToStage();
      renderImgResults({ items: [] });
      toast("已清空队列与临时缓存");
    });
    $("#btn-img-select-all")?.addEventListener("click", () => {
      const allChecked = imgState.queue.every((x) => x.checked);
      imgState.queue.forEach((x) => { x.checked = !allChecked; });
      renderImgQueue();
    });

    // NAS Picker Modal
    $("#btn-img-nas-pick")?.addEventListener("click", () => {
      $("#img-nas-modal")?.classList.remove("hidden");
      loadImgNasDir(imgState.nasDir || "/Photos");
    });
    $("#btn-img-nas-close")?.addEventListener("click", () => $("#img-nas-modal")?.classList.add("hidden"));
    $("#img-nas-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "img-nas-modal") $("#img-nas-modal").classList.add("hidden");
    });
    $("#btn-img-nas-up")?.addEventListener("click", () => {
      const parts = (imgState.nasDir || "/").split("/").filter(Boolean);
      parts.pop();
      loadImgNasDir("/" + parts.join("/"));
    });
    $$("[data-nasdir]").forEach((b) => b.addEventListener("click", () => loadImgNasDir(b.dataset.nasdir)));

    // Compare Modal
    $("#btn-img-cmp-close")?.addEventListener("click", () => $("#img-compare-modal")?.classList.add("hidden"));
    $("#img-compare-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "img-compare-modal") $("#img-compare-modal").classList.add("hidden");
    });
    $("#img-cmp-slider")?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("#img-cmp-before-clip").style.clipPath = `inset(0 ${100 - v}% 0 0)`;
      $("#img-cmp-divider").style.left = `${v}%`;
    });

    // Main Mode Tabs
    $$("#img-mode-tabs .img-tab").forEach((b) => b.addEventListener("click", () => imgSwitchTab(b.dataset.imgtab)));

    // GIF & Tools Subtabs
    $$("#img-gif-subtabs .img-subtab").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.gifSub = b.dataset.gifsub;
        $$("#img-gif-subtabs .img-subtab").forEach((x) => x.classList.toggle("active", x === b));
        $$("#img-panel-gif .img-subpanel").forEach((p) => p.classList.toggle("active", p.id === `img-gif-sub-${imgState.gifSub}`));
      });
    });
    $$("#img-tool-subtabs .img-subtab").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.toolSub = b.dataset.toolsub;
        $$("#img-tool-subtabs .img-subtab").forEach((x) => x.classList.toggle("active", x === b));
        $$("#img-panel-tools .img-subpanel").forEach((p) => p.classList.toggle("active", p.id === `img-tool-sub-${imgState.toolSub}`));
        if (imgState.toolSub === "inspect") imgRunInspect();
      });
    });

    // Canvas Tool Mode & Pointer Dragging (Crop / Mosaic / Blur)
    $$("#img-canvas-tool .img-seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.ctool = b.dataset.ctool;
        $$("#img-canvas-tool .img-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
        $("#img-crop-ratios")?.classList.toggle("hidden", imgState.ctool !== "crop");
        const cv = $("#img-edit-canvas");
        if (cv) cv.style.cursor = imgState.ctool === "view" ? "default" : "crosshair";
        imgRenderCanvas();
      });
    });
    $$("#img-crop-ratios .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.cropRatio = parseFloat(b.dataset.ratio || "0") || 0;
        $$("#img-crop-ratios .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        if (imgState.cropRatio > 0 && imgState.loadedImg) {
          const iw = imgState.loadedImg.naturalWidth, ih = imgState.loadedImg.naturalHeight;
          const imgRatio = iw / ih;
          let w = 0.8, h = (w * imgRatio) / imgState.cropRatio;
          if (h > 0.85) { h = 0.85; w = (h * imgState.cropRatio) / imgRatio; }
          imgState.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
          imgUpdateEditLabels();
          imgRenderCanvas();
        }
      });
    });

    const cv = $("#img-edit-canvas");
    if (cv) {
      cv.addEventListener("pointerdown", (e) => {
        if (imgState.ctool === "view" || !imgState.loadedImg) return;
        e.preventDefault();
        cv.setPointerCapture(e.pointerId);
        const p = imgCanvasNormPos(cv, e);
        imgState.dragging = { startX: p.x, startY: p.y, tool: imgState.ctool };
        if (imgState.ctool === "crop") {
          imgState.crop = { x: p.x, y: p.y, w: 0.001, h: 0.001 };
        } else {
          imgState.mosaics.push({ x: p.x, y: p.y, w: 0.001, h: 0.001, mode: imgState.ctool === "blur" ? "blur" : "pixel" });
        }
      });
      cv.addEventListener("pointermove", (e) => {
        if (!imgState.dragging) return;
        const p = imgCanvasNormPos(cv, e);
        const { startX, startY, tool } = imgState.dragging;
        let x = Math.min(startX, p.x);
        let y = Math.min(startY, p.y);
        let w = Math.abs(p.x - startX);
        let h = Math.abs(p.y - startY);
        if (tool === "crop" && imgState.cropRatio > 0 && imgState.loadedImg) {
          const imgRatio = imgState.loadedImg.naturalWidth / imgState.loadedImg.naturalHeight;
          h = (w * imgRatio) / imgState.cropRatio;
          if (y + h > 1) { h = 1 - y; w = (h * imgState.cropRatio) / imgRatio; }
        }
        if (tool === "crop") {
          imgState.crop = { x, y, w, h };
        } else if (imgState.mosaics.length) {
          const last = imgState.mosaics[imgState.mosaics.length - 1];
          last.x = x; last.y = y; last.w = w; last.h = h;
        }
        imgRenderCanvas();
      });
      const endDrag = () => {
        if (!imgState.dragging) return;
        const tool = imgState.dragging.tool;
        imgState.dragging = null;
        if (tool === "crop" && imgState.crop && (imgState.crop.w < 0.015 || imgState.crop.h < 0.015)) {
          imgState.crop = null;
        }
        if (tool !== "crop" && imgState.mosaics.length) {
          const last = imgState.mosaics[imgState.mosaics.length - 1];
          if (last.w < 0.01 || last.h < 0.01) imgState.mosaics.pop();
        }
        imgUpdateEditLabels();
        imgRenderCanvas();
      };
      cv.addEventListener("pointerup", endDrag);
      cv.addEventListener("pointercancel", endDrag);
    }

    $("#btn-img-undo-mask")?.addEventListener("click", () => {
      imgState.mosaics.pop();
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-clear-crop")?.addEventListener("click", () => {
      imgState.crop = null;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });

    // Edit Controls Events
    $("#btn-img-rot-l")?.addEventListener("click", () => {
      imgState.rotate = (imgState.rotate + 270) % 360;
      $("#img-ed-rot").value = imgState.rotate;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-rot-r")?.addEventListener("click", () => {
      imgState.rotate = (imgState.rotate + 90) % 360;
      $("#img-ed-rot").value = imgState.rotate;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-flip-h")?.addEventListener("click", () => { imgState.flipH = !imgState.flipH; imgRenderCanvas(); });
    $("#btn-img-flip-v")?.addEventListener("click", () => { imgState.flipV = !imgState.flipV; imgRenderCanvas(); });
    $("#img-ed-rot")?.addEventListener("input", (e) => {
      imgState.rotate = parseInt(e.target.value, 10) || 0;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#img-ed-resize-mode")?.addEventListener("change", imgToggleResizeInputs);
    $("#img-ed-w")?.addEventListener("input", () => {
      if (!$("#img-ed-lock")?.checked || !imgState.loadedImg) return;
      const w = parseInt($("#img-ed-w").value, 10);
      if (w > 0) $("#img-ed-h").value = Math.round(w * imgState.loadedImg.naturalHeight / imgState.loadedImg.naturalWidth);
    });
    $("#img-ed-h")?.addEventListener("input", () => {
      if (!$("#img-ed-lock")?.checked || !imgState.loadedImg) return;
      const h = parseInt($("#img-ed-h").value, 10);
      if (h > 0) $("#img-ed-w").value = Math.round(h * imgState.loadedImg.naturalWidth / imgState.loadedImg.naturalHeight);
    });
    $$("#img-ed-presets .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.preset = b.dataset.preset;
        $$("#img-ed-presets .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        imgRenderCanvas();
      });
    });
    ["#img-ed-pct", "#img-ed-br", "#img-ed-co", "#img-ed-sa", "#img-ed-sh", "#img-ed-bl", "#img-ed-rad"].forEach((sel) => {
      $(sel)?.addEventListener("input", () => { imgUpdateEditLabels(); imgRenderCanvas(); });
    });
    $("#btn-img-ed-reset")?.addEventListener("click", () => imgResetEditParams(true));

    $("#btn-img-ed-apply")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选择一张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "正在生成...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "edit",
            ids: [item.id],
            options: {
              crop: imgState.crop,
              mosaics: imgState.mosaics,
              rotate: imgState.rotate,
              flip_h: imgState.flipH,
              flip_v: imgState.flipV,
              resize_mode: $("#img-ed-resize-mode").value,
              width: parseInt($("#img-ed-w").value || "0", 10),
              height: parseInt($("#img-ed-h").value || "0", 10),
              percent: parseFloat($("#img-ed-pct").value || "100"),
              max_side: parseInt($("#img-ed-max").value || "0", 10),
              preset: imgState.preset,
              brightness: parseFloat($("#img-ed-br").value || "100") / 100,
              contrast: parseFloat($("#img-ed-co").value || "100") / 100,
              saturation: parseFloat($("#img-ed-sa").value || "100") / 100,
              sharpness: parseFloat($("#img-ed-sh").value || "100") / 100,
              blur: parseFloat($("#img-ed-bl").value || "0"),
              radius_pct: parseFloat($("#img-ed-rad").value || "0"),
              pad_px: parseInt($("#img-ed-pad").value || "0", 10),
              pad_color: $("#img-ed-pad-col").value,
              format: $("#img-ed-fmt").value,
              quality: parseInt($("#img-ed-qual").value || "90", 10),
            },
          }),
        });
        renderImgResults(res, "编辑完成，可点击「前后对比」查看细节");
        toast("图片编辑完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Compress Controls
    $("#img-cmp-q")?.addEventListener("input", (e) => { $("#img-cmp-q-val").textContent = e.target.value; });
    $$("#img-cmp-presets .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        $$("#img-cmp-presets .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        const p = b.dataset.cmppreset;
        if (p === "tiny") { $("#img-cmp-q").value = 55; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "1280"; $("#img-cmp-fmt").value = "webp"; }
        else if (p === "balanced") { $("#img-cmp-q").value = 78; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "0"; $("#img-cmp-fmt").value = "keep"; }
        else if (p === "hq") { $("#img-cmp-q").value = 90; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "0"; $("#img-cmp-fmt").value = "keep"; }
        else if (p === "social") { $("#img-cmp-q").value = 80; $("#img-cmp-kb").value = 300; $("#img-cmp-max").value = "1920"; $("#img-cmp-fmt").value = "jpeg"; }
        $("#img-cmp-q-val").textContent = $("#img-cmp-q").value;
      });
    });
    $("#btn-img-run-compress")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      const baseOpts = {
        quality: parseInt($("#img-cmp-q").value || "78", 10),
        target_kb: parseInt($("#img-cmp-kb").value || "0", 10),
        max_side: parseInt($("#img-cmp-max").value || "0", 10),
        format: $("#img-cmp-fmt").value,
        strip_exif: $("#img-cmp-strip").checked,
      };
      imgSetBusy(btn, true, `压缩中 0 / ${ids.length}...`);
      try {
        let finalRes;
        if (ids.length <= 4) {
          finalRes = await api("/api/imgstudio/process", {
            method: "POST",
            body: JSON.stringify({ action: "compress", ids, options: baseOpts }),
          });
        } else {
          const allItems = [];
          let totalOrig = 0;
          let totalNew = 0;
          const chunkSize = 4;
          for (let i = 0; i < ids.length; i += chunkSize) {
            const chunk = ids.slice(i, i + chunkSize);
            btn.textContent = `压缩中 ${Math.min(i, ids.length)} / ${ids.length}...`;
            const part = await api("/api/imgstudio/process", {
              method: "POST",
              body: JSON.stringify({ action: "compress", ids: chunk, options: { ...baseOpts, skip_zip: true } }),
            });
            if (Array.isArray(part.items)) allItems.push(...part.items);
            totalOrig += Number(part.total_orig || 0);
            totalNew += Number(part.total_new || 0);
            btn.textContent = `压缩中 ${Math.min(i + chunk.length, ids.length)} / ${ids.length}...`;
          }
          let zipInfo = null;
          if (allItems.length > 1) {
            btn.textContent = `打包 ZIP (${allItems.length}张)...`;
            try {
              const zres = await api("/api/imgstudio/process", {
                method: "POST",
                body: JSON.stringify({ action: "zip", ids: allItems.map((x) => x.id), options: { name: "compressed_images.zip" } }),
              });
              zipInfo = zres.zip || null;
            } catch (zerr) {
              toast(`ZIP 打包跳过（${zerr.message || "超时"}），可直接点击「全部存入 NAS」`);
            }
          }
          finalRes = {
            ok: true,
            items: allItems,
            total_orig: totalOrig,
            total_new: totalNew,
            total_saved_pct: totalOrig > 0 ? Math.round((1 - totalNew / totalOrig) * 1000) / 10 : 0,
            zip: zipInfo,
          };
        }
        renderImgResults(finalRes);
        $("#img-results-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
        toast(`批量压缩完成（${finalRes.items?.length || 0} 张），共节省 ${finalRes.total_saved_pct}%`);
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Convert Controls
    $("#img-conv-q")?.addEventListener("input", (e) => { $("#img-conv-q-val").textContent = e.target.value; });
    $$("#img-conv-formats .img-fmt-tile").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.convFmt = b.dataset.fmt;
        $$("#img-conv-formats .img-fmt-tile").forEach((x) => x.classList.toggle("active", x === b));
      });
    });
    $$("[data-convbg]").forEach((b) => b.addEventListener("click", () => { $("#img-conv-bg").value = b.dataset.convbg; }));
    $("#btn-img-run-convert")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, `转换中 (${ids.length}张)...`);
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "convert",
            ids,
            options: {
              format: imgState.convFmt,
              quality: parseInt($("#img-conv-q").value || "88", 10),
              max_side: parseInt($("#img-conv-max").value || "0", 10),
              bg_color: $("#img-conv-bg").value,
              strip_exif: $("#img-conv-strip").checked,
            },
          }),
        });
        renderImgResults(res, `格式转换完成（目标：${imgState.convFmt.toUpperCase()}）`);
        toast("批量转换完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // GIF Controls
    $("#img-gif-delay")?.addEventListener("input", (e) => {
      const ms = parseInt(e.target.value, 10) || 350;
      $("#img-gif-delay-val").textContent = ms;
      $("#img-gif-fps-est").textContent = (1000 / ms).toFixed(1);
    });
    $("#img-vgif-fps")?.addEventListener("input", (e) => { $("#img-vgif-fps-val").textContent = e.target.value; });

    $("#btn-img-run-gif-make")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (ids.length < 2) return toast("制作 GIF 至少需要 2 张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "合成 GIF 中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "gif_make",
            ids,
            options: {
              delay_ms: parseInt($("#img-gif-delay").value || "350", 10),
              width: parseInt($("#img-gif-w").value || "480", 10),
              fit: $("#img-gif-fit").value,
              loop: parseInt($("#img-gif-loop").value || "0", 10),
              pingpong: $("#img-gif-pingpong").checked,
              reverse: $("#img-gif-reverse").checked,
              engine: $("#img-gif-ffmpeg").checked ? "ffmpeg" : "pillow",
            },
          }),
        });
        renderImgResults(res, "GIF 动图合成完成");
        toast("GIF 动图合成成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-vgif")?.addEventListener("click", async (e) => {
      const vid = imgState.queue.find((x) => x.id === imgState.activeId && x.is_video) || imgState.queue.find((x) => x.is_video);
      if (!vid) return toast("请先上传或从 NAS 选取视频文件");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "FFmpeg 转换中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "video_to_gif",
            ids: [vid.id],
            options: {
              start_sec: parseFloat($("#img-vgif-start").value || "0"),
              duration_sec: parseFloat($("#img-vgif-dur").value || "5"),
              fps: parseInt($("#img-vgif-fps").value || "12", 10),
              width: parseInt($("#img-vgif-w").value || "480", 10),
              speed: parseFloat($("#img-vgif-spd").value || "1"),
            },
          }),
        });
        renderImgResults(res, "视频转 GIF 完成");
        toast("视频转 GIF 成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-gif-split")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张 GIF 动图");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "拆帧中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "gif_split", ids: [item.id], options: { format: "png" } }),
        });
        renderImgResults(res, `已拆出 ${res.frame_count} 帧 PNG，支持一键 ZIP 打包下载`);
        toast(`拆帧完成，共 ${res.frame_count} 帧`);
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-gif-opt")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张 GIF 动图");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "优化中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "gif_optimize",
            ids: [item.id],
            options: {
              width: parseInt($("#img-gopt-w").value || "0", 10),
              speed: parseFloat($("#img-gopt-spd").value || "1"),
              frame_step: parseInt($("#img-gopt-step").value || "1", 10),
              colors: parseInt($("#img-gopt-colors").value || "128", 10),
            },
          }),
        });
        renderImgResults(res, "GIF 优化压缩完成");
        toast("GIF 优化完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Watermark Controls
    $("#img-wm-type")?.addEventListener("change", (e) => {
      const isLogo = e.target.value === "logo";
      $("#img-wm-text-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-size-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-color-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-logo-wrap")?.classList.toggle("hidden", !isLogo);
    });
    $("#img-wm-op")?.addEventListener("input", (e) => { $("#img-wm-op-val").textContent = e.target.value; });
    $$("[data-wmcol]").forEach((b) => b.addEventListener("click", () => { $("#img-wm-color").value = b.dataset.wmcol; }));

    $("#btn-img-run-wm")?.addEventListener("click", async (e) => {
      const wmType = $("#img-wm-type").value;
      const logoId = $("#img-wm-logo-sel")?.value || "";
      let ids = imgSelectedIds(false);
      if (wmType === "logo") ids = ids.filter((x) => x !== logoId);
      if (!ids.length) return toast("请先上传至少一张目标图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "添加水印中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "watermark",
            ids,
            options: {
              type: wmType,
              text: $("#img-wm-text").value,
              logo_id: logoId,
              position: $("#img-wm-pos").value,
              opacity: parseInt($("#img-wm-op").value || "45", 10),
              font_size: parseInt($("#img-wm-size").value || "0", 10),
              color: $("#img-wm-color").value,
            },
          }),
        });
        renderImgResults(res, `已为 ${res.items.length} 张图片添加水印`);
        toast("批量水印完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Stitch Controls
    $("#btn-img-run-stitch")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (ids.length < 2) return toast("拼图至少需要 2 张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "拼接中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "stitch",
            ids,
            options: {
              layout: $("#img-st-layout").value,
              cols: parseInt($("#img-st-cols").value || "3", 10),
              gap: parseInt($("#img-st-gap").value || "12", 10),
              radius_pct: parseFloat($("#img-st-rad").value || "0"),
              bg_color: $("#img-st-bg").value,
              max_width: parseInt($("#img-st-maxw").value || "1440", 10),
            },
          }),
        });
        renderImgResults(res, "拼图生成完成");
        toast("拼图生成成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Nine-Grid Split Controls
    $("#btn-img-run-grid")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张图片");
      const tpl = ($("#img-grid-tpl").value || "3x3").split("x");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "切图中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "nine_grid",
            ids: [item.id],
            options: {
              rows: parseInt(tpl[0], 10) || 3,
              cols: parseInt(tpl[1], 10) || 3,
              square: $("#img-grid-sq").checked,
            },
          }),
        });
        renderImgResults(res, `切图完成，共 ${res.items.length} 张格子图`);
        toast("切图完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Inspect & EXIF Strip
    $("#btn-img-run-inspect")?.addEventListener("click", imgRunInspect);
    $("#btn-img-strip-exif")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "清除中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "strip_exif", ids, options: {} }),
        });
        renderImgResults(res, `已批量抹除 ${res.items.length} 张图片的 EXIF / GPS 元数据`);
        toast("EXIF 隐私信息已抹除");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Results Bar Actions
    $("#btn-img-save-all-nas")?.addEventListener("click", (e) => {
      const ids = imgState.results.map((x) => x.id);
      if (!ids.length) return;
      imgSaveToNas(ids, e.currentTarget);
    });
    $("#btn-img-zip-dl")?.addEventListener("click", async (e) => {
      if (imgState.lastZip) return;
      e.preventDefault();
      const ids = imgState.results.map((x) => x.id);
      if (!ids.length) return;
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "zip", ids, options: {} }),
        });
        if (res.zip?.download_url) {
          imgState.lastZip = res.zip;
          location.href = res.zip.download_url;
        }
      } catch (err) {
        toast(err.message);
      }
    });
    $("#btn-img-clear-res")?.addEventListener("click", () => renderImgResults({ items: [] }));
  }

  // ================= Short Drama Theater (短剧剧场) =================
  const dramaState = {
    inited: false,
    view: "discover", // discover | favorites | history | search
    source: "hongguo",
    category: "hot-drama",
    genre: "",
    page: 1,
    hasMore: false,
    items: [],
    favorites: [],
    history: [],
    series: null,
    epIdx: -1,
    epRangeStart: 0,
    hls: null,
    playSeq: 0,
    lastSaveTs: 0,
    commentsLoadedVid: "",
  };

  function destroyDramaHls() {
    if (dramaState.hls) {
      try { dramaState.hls.destroy(); } catch {}
      dramaState.hls = null;
    }
  }

  function stopDramaPlayer() {
    ++dramaState.playSeq;
    saveDramaProgressNow();
    $("#drama-player-view")?.classList.add("hidden");
    $("#drama-lobby-view")?.classList.remove("hidden");
    destroyDramaHls();
    const v = $("#drama-video");
    if (v) {
      v.onloadedmetadata = v.oncanplay = v.onerror = null;
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
    }
  }

  function isDramaFav(sid) {
    return dramaState.favorites.some((f) => String(f.id) === String(sid));
  }

  function syncDramaFavBtn() {
    const btn = $("#btn-drama-fav");
    if (!btn || !dramaState.series) return;
    const on = isDramaFav(dramaState.series.series_id);
    btn.textContent = on ? "❤️ 已追剧" : "🤍 追剧";
    btn.classList.toggle("primary", on);
  }

  async function refreshDramaLibrary() {
    try {
      const d = await api("/api/drama/library");
      dramaState.favorites = d.favorites || [];
      dramaState.history = d.history || [];
      syncDramaFavBtn();
    } catch {}
  }

  function saveDramaProgressNow() {
    const s = dramaState.series;
    const v = $("#drama-video");
    if (!v?.currentSrc || !v.readyState || !s || dramaState.epIdx < 0 || !s.episodes?.[dramaState.epIdx]) return;
    const ep = s.episodes[dramaState.epIdx];
    const pos = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
    const dur = v && Number.isFinite(v.duration) ? v.duration : (ep.duration || 0);
    api("/api/drama/history", {
      method: "POST",
      body: JSON.stringify({
        action: "save",
        id: s.series_id,
        title: s.series_title,
        cover: s.cover || "",
        source: s.source || "hongguo",
        source_label: s.source_label || "红果",
        total_episodes: s.total || s.episodes.length,
        ep_index: ep.vid_index || dramaState.epIdx + 1,
        ep_title: ep.title || "",
        vid: ep.vid || "",
        position: pos,
        duration: dur,
      }),
    }).then((r) => {
      if (r?.history) dramaState.history = r.history;
    }).catch(() => {});
  }

  function renderDramaCards(list, mode = "discover") {
    const grid = $("#drama-grid");
    if (!grid) return;
    if (!list || !list.length) {
      const msg = mode === "favorites"
        ? "暂无追剧收藏 · 打开任意短剧点击右上角「🤍 追剧」即可收藏"
        : mode === "history"
          ? "暂无观看记录 · 开始刷一部短剧吧"
          : "暂未加载到剧集 · 可点击「↻ 刷新」或切换其它片源";
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">${msg}</div>`;
      return;
    }
    grid.innerHTML = "";
    list.forEach((it, idx) => {
      const card = document.createElement("div");
      card.className = "drama-card";
      const rankNum = it.rank || (dramaState.view === "discover" && dramaState.source === "hongguo" && dramaState.category.startsWith("hot-") && idx < 10 ? idx + 1 : 0);
      const epText = mode === "history"
        ? `看到第 ${it.ep_index || 1} 集${it.position > 5 ? ` · ${fmtTime(it.position)}` : ""}`
        : (it.episode_label || (it.total_episodes ? `全 ${it.total_episodes} 集` : ""));
      const subText = mode === "history"
        ? (it.total_episodes ? `共 ${it.total_episodes} 集` : (it.source_label || ""))
        : ((it.tags && it.tags.length) ? it.tags.join(" · ") : (it.heat || it.intro || it.source_label || ""));
      card.innerHTML = `
        <div class="drama-poster-wrap">
          ${it.cover ? `<img src="${escapeHtml(it.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<div class="drama-poster-fallback">🎬</div>`}
          ${rankNum ? `<span class="drama-badge-rank">#${rankNum}</span>` : ""}
          <span class="drama-badge-src">${escapeHtml(it.source_label || it.source || "短剧")}</span>
          ${epText ? `<div class="drama-badge-ep"><span>${escapeHtml(epText)}</span></div>` : ""}
        </div>
        <div class="drama-card-body">
          <div class="drama-card-title">${escapeHtml(it.title)}</div>
          <div class="drama-card-sub">${escapeHtml(subText)}</div>
        </div>
      `;
      card.addEventListener("click", () => {
        const startEp = mode === "history" ? Math.max(0, (Number(it.ep_index) || 1) - 1) : 0;
        const resumeSec = mode === "history" ? (Number(it.position) || 0) : 0;
        openDramaSeries(it.id, { fallbackCard: it, startEp, resumeSec });
      });
      grid.appendChild(card);
    });
  }

  function renderDramaGenres(genres = []) {
    const bar = $("#drama-genre-bar");
    if (!bar) return;
    if (!genres || !genres.length) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    const allChip = `<button type="button" class="drama-sub-chip ${!dramaState.genre ? "active" : ""}" data-dgenre="">全部题材</button>`;
    const itemsHtml = genres.slice(0, 36).map((g) => `
      <button type="button" class="drama-sub-chip ${dramaState.genre === g.slug ? "active" : ""}" data-dgenre="${escapeHtml(g.slug)}">${escapeHtml(g.label)}</button>
    `).join("");
    bar.innerHTML = allChip + itemsHtml;
    bar.querySelectorAll("[data-dgenre]").forEach((btn) => {
      btn.addEventListener("click", () => {
        dramaState.genre = btn.dataset.dgenre || "";
        dramaState.page = 1;
        loadDramaBrowse(false);
      });
    });
  }

  async function loadDramaBrowse(append = false, refresh = false) {
    const grid = $("#drama-grid");
    const meta = $("#drama-result-meta");
    const moreWrap = $("#drama-more-wrap");
    $("#drama-hg-cats")?.classList.toggle("hidden", dramaState.source !== "hongguo");
    if (!append && grid) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">正在拉取片单...</div>`;
    }
    if (meta) meta.textContent = "加载中...";
    try {
      const qs = new URLSearchParams({
        source: dramaState.source,
        category: dramaState.category,
        genre: dramaState.genre,
        page: String(dramaState.page),
        refresh: refresh ? "1" : "0",
      });
      const d = await api(`/api/drama/browse?${qs.toString()}`);
      const list = d.items || [];
      dramaState.items = append ? dramaState.items.concat(list) : list;
      dramaState.hasMore = !!d.has_more;
      if (!append) renderDramaGenres(d.genres || []);
      renderDramaCards(dramaState.items, "discover");
      if (meta) meta.textContent = `已加载 ${dramaState.items.length} 部短剧 · 当前页 ${dramaState.page}`;
      moreWrap?.classList.toggle("hidden", !dramaState.hasMore);
    } catch (err) {
      if (meta) meta.textContent = `加载失败：${err.message}`;
      if (!append && grid) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">${escapeHtml(err.message || "加载失败")}<br/><span style="font-size:12px;opacity:.7;">可点击「↻ 刷新」或切换其他片源</span></div>`;
      }
      moreWrap?.classList.add("hidden");
    }
  }

  async function runDramaSearch(q) {
    const kw = (q || "").trim();
    if (!kw) return;
    dramaState.view = "search";
    $$("#drama-view-tabs .drama-tab").forEach((b) => b.classList.remove("active"));
    $("#drama-discover-controls")?.classList.add("hidden");
    $("#btn-drama-clear-hist")?.classList.add("hidden");
    $("#drama-more-wrap")?.classList.add("hidden");
    const src = $("#drama-search-source")?.value || "all";
    const grid = $("#drama-grid");
    const meta = $("#drama-result-meta");
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">正在全源检索「${escapeHtml(kw)}」...</div>`;
    if (meta) meta.textContent = `正在检索「${kw}」...`;
    try {
      const d = await api(`/api/drama/search?q=${encodeURIComponent(kw)}&source=${encodeURIComponent(src)}`);
      const rows = d.results || [];
      dramaState.items = rows;
      renderDramaCards(rows, "search");
      if (meta) meta.textContent = `搜索「${kw}」找到 ${rows.length} 部短剧`;
      if (d.resolved_id && rows.length === 1) {
        openDramaSeries(d.resolved_id, { fallbackCard: rows[0] });
      }
    } catch (err) {
      if (meta) meta.textContent = `搜索失败：${err.message}`;
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">${escapeHtml(err.message)}</div>`;
    }
  }

  function setDramaView(view) {
    dramaState.view = view;
    $$("#drama-view-tabs .drama-tab").forEach((b) => b.classList.toggle("active", b.dataset.dview === view));
    $("#drama-discover-controls")?.classList.toggle("hidden", view !== "discover");
    $("#btn-drama-clear-hist")?.classList.toggle("hidden", view !== "history");
    $("#drama-more-wrap")?.classList.add("hidden");
    const meta = $("#drama-result-meta");
    if (view === "discover") {
      dramaState.page = 1;
      loadDramaBrowse(false);
    } else if (view === "favorites") {
      refreshDramaLibrary().then(() => {
        if (meta) meta.textContent = `共收藏 ${dramaState.favorites.length} 部追剧`;
        renderDramaCards(dramaState.favorites, "favorites");
      });
    } else if (view === "history") {
      refreshDramaLibrary().then(() => {
        if (meta) meta.textContent = `最近观看 ${dramaState.history.length} 部短剧（点击续播）`;
        renderDramaCards(dramaState.history, "history");
      });
    }
  }

  function renderDramaEpisodes() {
    const s = dramaState.series;
    const rangesBox = $("#dp-ep-ranges");
    const grid = $("#dp-ep-grid");
    if (!s || !grid || !rangesBox) return;
    const eps = s.episodes || [];
    if ($("#dp-ep-total")) $("#dp-ep-total").textContent = String(eps.length);
    const chunk = 30;
    const totalChunks = Math.max(1, Math.ceil(eps.length / chunk));
    if (dramaState.epRangeStart >= eps.length) dramaState.epRangeStart = 0;

    if (totalChunks > 1) {
      rangesBox.innerHTML = Array.from({ length: totalChunks }, (_, ci) => {
        const a = ci * chunk;
        const b = Math.min(eps.length, a + chunk);
        return `<button type="button" class="drama-range-btn ${dramaState.epRangeStart === a ? "active" : ""}" data-rstart="${a}">${a + 1}-${b}</button>`;
      }).join("");
      rangesBox.querySelectorAll("[data-rstart]").forEach((btn) => {
        btn.addEventListener("click", () => {
          dramaState.epRangeStart = Number(btn.dataset.rstart || 0);
          renderDramaEpisodes();
        });
      });
    } else {
      rangesBox.innerHTML = "";
    }

    const slice = eps.slice(dramaState.epRangeStart, dramaState.epRangeStart + chunk);
    grid.innerHTML = "";
    slice.forEach((ep, offset) => {
      const idx = dramaState.epRangeStart + offset;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-ep-btn ${idx === dramaState.epIdx ? "active" : ""} ${ep.locked ? "locked" : ""}`;
      btn.textContent = String(ep.vid_index || idx + 1);
      btn.title = ep.title || `第 ${idx + 1} 集`;
      btn.addEventListener("click", () => playDramaEpisode(idx, 0));
      grid.appendChild(btn);
    });
  }

  async function loadDramaComments() {
    const box = $("#dp-comments-list");
    const s = dramaState.series;
    if (!box || !s || dramaState.epIdx < 0) return;
    const ep = s.episodes[dramaState.epIdx];
    if (!ep) return;
    box.innerHTML = `<div class="muted-text" style="font-size:12px;">加载评论中...</div>`;
    try {
      const d = await api(`/api/drama/comments?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}`);
      dramaState.commentsLoadedVid = ep.vid;
      const items = d.items || [];
      if (!items.length) {
        box.innerHTML = `<div class="muted-text" style="font-size:12px;">${escapeHtml(d.notice || "暂无公开剧评")}</div>`;
        return;
      }
      box.innerHTML = items.map((c) => `<div class="drama-comment-item">${escapeHtml(c.content)}</div>`).join("");
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="font-size:12px;">评论加载失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function playDramaEpisode(idx, resumeSec = 0, fresh = false) {
    const s = dramaState.series;
    if (!s || !s.episodes?.length) return;
    const safeIdx = Math.max(0, Math.min(s.episodes.length - 1, idx));
    const ep = s.episodes[safeIdx];
    if (!ep) return;
    const seq = ++dramaState.playSeq;
    dramaState.epIdx = safeIdx;
    dramaState.epRangeStart = Math.floor(safeIdx / 30) * 30;
    renderDramaEpisodes();

    if ($("#dp-ep-badge")) $("#dp-ep-badge").textContent = `第 ${ep.vid_index || safeIdx + 1} / ${s.episodes.length} 集`;
    const loadEl = $("#dp-loading");
    const loadTxt = $("#dp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = `正在解析并缓冲第 ${ep.vid_index || safeIdx + 1} 集...`;

    destroyDramaHls();
    const video = $("#drama-video");
    if (!video) return;
    video.onloadedmetadata = video.oncanplay = video.onerror = null;
    const quality = $("#dp-quality")?.value || "auto";
    const speed = Number($("#dp-speed")?.value || 1);

    const onReady = () => {
      if (seq !== dramaState.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      video.playbackRate = speed;
      if (resumeSec > 3 && (!video.duration || resumeSec < video.duration - 6)) {
        try { video.currentTime = resumeSec; } catch {}
      }
      video.play().catch(() => {});
      saveDramaProgressNow();
      // Auto-prefetch next episode for instant 0ms switching!
      const nextEp = s.episodes[safeIdx + 1];
      if (nextEp && !s.series_id.startsWith("cms:")) {
        api(`/api/drama/prefetch?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(nextEp.vid)}&quality=${encodeURIComponent(quality)}`).catch(() => {});
      }
    };

    try {
      let mediaUrl = "";
      let isHls = false;
      let metaText = s.source_label || s.source || "短剧";

      if (s.series_id.startsWith("cms:") && ep.play_url) {
        mediaUrl = ep.play_url;
        isHls = mediaUrl.toLowerCase().includes(".m3u8");
        metaText = `${s.source_label || "公开源"}${ep.line ? ` · ${ep.line}` : ""}`;
      } else {
        const pi = await api(`/api/drama/playinfo?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}&quality=${encodeURIComponent(quality)}&fresh=${fresh ? "1" : "0"}`);
        if (seq !== dramaState.playSeq) return;
        const resLabel = pi.height ? `${Math.min(pi.width || pi.height, pi.height)}p` : (pi.quality || "");
        metaText = [s.source_label || "红果", resLabel, pi.codec ? pi.codec.toUpperCase() : "", pi.encrypted ? "已解密" : ""].filter(Boolean).join(" · ");
        if (pi.compatibility) {
          mediaUrl = `/api/drama/compat?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}&quality=${encodeURIComponent(quality)}`;
          isHls = true;
          metaText = "红果 · H.264 兼容播放";
        } else if (pi.is_hls && pi.direct_url) {
          isHls = true;
          const params = new URLSearchParams({ url: pi.direct_url });
          if (pi.referer) params.set("referer", pi.referer);
          if (pi.user_agent) params.set("ua", pi.user_agent);
          mediaUrl = "/api/sources/stream?" + params;
        } else {
          mediaUrl = `/api/drama/stream?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}&quality=${encodeURIComponent(quality)}`;
        }
      }

      if ($("#dp-meta-badge")) $("#dp-meta-badge").textContent = metaText;
      if (loadTxt && !isHls && !s.series_id.startsWith("cms:")) {
        loadTxt.textContent = `正在解密传输第 ${ep.vid_index || safeIdx + 1} 集...`;
      }

      if (isHls) {
        const proxied = mediaUrl.startsWith("/api/") ? mediaUrl : `/api/sources/stream?url=${encodeURIComponent(mediaUrl)}`;
        if (window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
          dramaState.hls = hls;
          hls.loadSource(proxied);
          hls.attachMedia(video);
          hls.on(window.Hls.Events.MANIFEST_PARSED, onReady);
          hls.on(window.Hls.Events.ERROR, (_, errData) => {
            if (errData?.fatal) {
              if (loadEl) loadEl.classList.add("hidden");
              toast("当前 HLS 片源加载失败，可点击重试或换源");
            }
          });
        } else {
          video.src = proxied;
          video.onloadedmetadata = onReady;
        }
      } else {
        video.onloadedmetadata = onReady;
        video.oncanplay = () => { if (seq === dramaState.playSeq && loadEl) loadEl.classList.add("hidden"); };
        video.onerror = () => {
          if (seq !== dramaState.playSeq) return;
          if (loadEl) loadEl.classList.add("hidden");
          toast("该集起播失败（可能为不兼容码流），可尝试切换 720p 或点击重试");
        };
        video.src = mediaUrl;
        video.load();
      }

      if (!$("#dp-panel-info")?.classList.contains("hidden")) {
        loadDramaComments();
      }
    } catch (err) {
      if (seq !== dramaState.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      toast(err.message || "解析片源失败");
    }
  }

  async function openDramaSeries(seriesId, opts = {}) {
    const lobby = $("#drama-lobby-view");
    const player = $("#drama-player-view");
    const loadEl = $("#dp-loading");
    const loadTxt = $("#dp-loading-text");
    lobby?.classList.add("hidden");
    player?.classList.remove("hidden");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = "正在加载完整剧集目录...";
    if ($("#dp-title")) $("#dp-title").textContent = opts.fallbackCard?.title || "加载中...";

    const seq = ++dramaState.playSeq;
    try {
      const s = await api(`/api/drama/series?id=${encodeURIComponent(seriesId)}`);
      if (seq !== dramaState.playSeq) return;
      if (!s.cover && opts.fallbackCard?.cover) s.cover = opts.fallbackCard.cover;
      if (!s.intro && opts.fallbackCard?.intro) s.intro = opts.fallbackCard.intro;
      dramaState.series = s;
      if ($("#dp-title")) $("#dp-title").textContent = s.series_title || seriesId;
      if ($("#dp-ambient")) $("#dp-ambient").style.backgroundImage = s.cover ? `url("${s.cover.replace(/"/g, "")}")` : "none";
      if ($("#dp-info-cover")) $("#dp-info-cover").src = s.cover || "";
      if ($("#dp-info-title")) $("#dp-info-title").textContent = s.series_title || "";
      if ($("#dp-info-sub")) $("#dp-info-sub").textContent = `${s.source_label || s.source} · 共 ${s.total || s.episodes?.length || 0} 集${s.author ? ` · ${s.author}` : ""}`;
      if ($("#dp-intro")) $("#dp-intro").textContent = s.intro || "暂无简介";
      $("#btn-drama-dl")?.classList.toggle("hidden", String(s.series_id).startsWith("cms:"));
      syncDramaFavBtn();

      let startEp = Number(opts.startEp || 0);
      let resumeSec = Number(opts.resumeSec || 0);
      if (startEp === 0 && resumeSec === 0) {
        const hist = dramaState.history.find((h) => String(h.id) === String(s.series_id));
        if (hist) {
          startEp = Math.max(0, (Number(hist.ep_index) || 1) - 1);
          resumeSec = Number(hist.position) || 0;
        }
      }
      await playDramaEpisode(startEp, resumeSec);
    } catch (err) {
      if (seq !== dramaState.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      toast(err.message || "获取剧集失败");
      player?.classList.add("hidden");
      lobby?.classList.remove("hidden");
    }
  }

  async function initDramaPage() {
    if (!dramaState.inited) {
      dramaState.inited = true;

      $("#drama-search-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        runDramaSearch($("#drama-search-input")?.value || "");
      });

      $$("#drama-view-tabs .drama-tab").forEach((btn) => {
        btn.addEventListener("click", () => setDramaView(btn.dataset.dview || "discover"));
      });

      $$("#drama-source-tabs .drama-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          dramaState.source = btn.dataset.dsrc || "hongguo";
          dramaState.genre = "";
          dramaState.page = 1;
          $$("#drama-source-tabs .drama-chip").forEach((b) => b.classList.toggle("active", b === btn));
          loadDramaBrowse(false);
        });
      });

      $$("#drama-hg-cats .drama-sub-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          dramaState.category = btn.dataset.dcat || "hot-drama";
          dramaState.genre = "";
          dramaState.page = 1;
          $$("#drama-hg-cats .drama-sub-chip").forEach((b) => b.classList.toggle("active", b === btn));
          loadDramaBrowse(false);
        });
      });

      $("#btn-drama-refresh")?.addEventListener("click", () => {
        if (dramaState.view === "discover") {
          dramaState.page = 1;
          loadDramaBrowse(false, true);
        } else if (dramaState.view === "search") {
          runDramaSearch($("#drama-search-input")?.value || "");
        } else {
          setDramaView(dramaState.view);
        }
      });

      $("#btn-drama-more")?.addEventListener("click", () => {
        dramaState.page += 1;
        loadDramaBrowse(true);
      });

      $("#btn-drama-clear-hist")?.addEventListener("click", async () => {
        if (!confirm("确定清空所有短剧观看记录吗？")) return;
        await api("/api/drama/history", { method: "POST", body: JSON.stringify({ action: "clear" }) });
        dramaState.history = [];
        renderDramaCards([], "history");
        toast("已清空观看记录");
      });

      $("#btn-drama-back")?.addEventListener("click", () => {
        stopDramaPlayer();
        $("#drama-player-view")?.classList.add("hidden");
        $("#drama-lobby-view")?.classList.remove("hidden");
        if (dramaState.view === "history" || dramaState.view === "favorites") {
          setDramaView(dramaState.view);
        }
      });

      $("#btn-drama-fav")?.addEventListener("click", async () => {
        const s = dramaState.series;
        if (!s) return;
        try {
          const r = await api("/api/drama/favorite", {
            method: "POST",
            body: JSON.stringify({
              id: s.series_id,
              title: s.series_title,
              cover: s.cover || "",
              source: s.source || "hongguo",
              source_label: s.source_label || "红果",
              total_episodes: s.total || s.episodes?.length || 0,
            }),
          });
          dramaState.favorites = r.favorites || [];
          syncDramaFavBtn();
          toast(r.favorited ? "❤️ 已加入追剧收藏" : "已取消追剧收藏");
        } catch (err) { toast(err.message); }
      });

      $("#btn-drama-dl")?.addEventListener("click", async (e) => {
        const s = dramaState.series;
        const ep = s?.episodes?.[dramaState.epIdx];
        if (!s || !ep) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "保存中...";
        try {
          const r = await api("/api/drama/download", {
            method: "POST",
            body: JSON.stringify({
              sid: s.series_id,
              vid: ep.vid,
              title: s.series_title,
              ep_index: ep.vid_index || dramaState.epIdx + 1,
              quality: $("#dp-quality")?.value || "auto",
            }),
          });
          toast(`已保存到 NAS：${r.path}`);
        } catch (err) {
          toast(`保存失败：${err.message}`);
        } finally {
          btn.disabled = false;
          btn.textContent = "⬇ 存 NAS";
        }
      });

      $("#btn-dp-prev")?.addEventListener("click", () => {
        if (dramaState.epIdx > 0) playDramaEpisode(dramaState.epIdx - 1, 0);
        else toast("已经是第 1 集了");
      });

      $("#btn-dp-next")?.addEventListener("click", () => {
        const tot = dramaState.series?.episodes?.length || 0;
        if (dramaState.epIdx + 1 < tot) playDramaEpisode(dramaState.epIdx + 1, 0);
        else toast("已经是最后一集了");
      });

      $("#dp-speed")?.addEventListener("change", (e) => {
        const v = $("#drama-video");
        if (v) v.playbackRate = Number(e.target.value || 1);
      });

      $("#dp-quality")?.addEventListener("change", () => {
        const v = $("#drama-video");
        const cur = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
        if (dramaState.epIdx >= 0) playDramaEpisode(dramaState.epIdx, cur, true);
      });

      $("#btn-dp-reload")?.addEventListener("click", () => {
        const v = $("#drama-video");
        const cur = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
        if (dramaState.epIdx >= 0) playDramaEpisode(dramaState.epIdx, cur, true);
      });

      $$("#dp-side-tabs .drama-side-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tab = btn.dataset.dside;
          $$("#dp-side-tabs .drama-side-tab").forEach((b) => b.classList.toggle("active", b === btn));
          $("#dp-panel-episodes")?.classList.toggle("hidden", tab !== "episodes");
          $("#dp-panel-info")?.classList.toggle("hidden", tab !== "info");
          if (tab === "info") loadDramaComments();
        });
      });

      $("#btn-dp-load-comments")?.addEventListener("click", loadDramaComments);

      const vidEl = $("#drama-video");
      vidEl?.addEventListener("ended", () => {
        if ($("#dp-autonext")?.checked) {
          const tot = dramaState.series?.episodes?.length || 0;
          if (dramaState.epIdx + 1 < tot) {
            playDramaEpisode(dramaState.epIdx + 1, 0);
          } else {
            toast("🎉 本剧已全部播完");
          }
        }
      });
      vidEl?.addEventListener("timeupdate", () => {
        const now = Date.now();
        if (now - dramaState.lastSaveTs > 9000) {
          dramaState.lastSaveTs = now;
          saveDramaProgressNow();
        }
      });
      vidEl?.addEventListener("pause", () => saveDramaProgressNow());

      // Keyboard shortcuts when drama player is active
      document.addEventListener("keydown", (e) => {
        if (state.activePage !== "anime" || mediaHubMode !== "drama" || $("#drama-player-view")?.classList.contains("hidden")) return;
        const tag = (e.target?.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") return;
        const v = $("#drama-video");
        if (e.key === "ArrowDown" || e.key === "PageDown") {
          e.preventDefault();
          $("#btn-dp-next")?.click();
        } else if (e.key === "ArrowUp" || e.key === "PageUp") {
          e.preventDefault();
          $("#btn-dp-prev")?.click();
        } else if (e.key === " " && v) {
          e.preventDefault();
          if (v.paused) v.play().catch(() => {}); else v.pause();
        } else if (e.key === "ArrowRight" && v) {
          e.preventDefault();
          v.currentTime = Math.min(v.duration || v.currentTime + 5, v.currentTime + 5);
        } else if (e.key === "ArrowLeft" && v) {
          e.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - 5);
        }
      });
    }

    // Check status pill & refresh library
    api("/api/drama/status").then((st) => {
      const pill = $("#drama-status-pill");
      if (!pill) return;
      pill.textContent = st.service_up ? "● 红果·西饭·河马 + 6大公开源在线" : "⚠ 原生源离线（可用6大公开源）";
    }).catch(() => {});

    await refreshDramaLibrary();
    if (!dramaState.items.length && dramaState.view === "discover") {
      loadDramaBrowse(false);
    }
  }

  // ================= Multi-Source Media Hub (影视中心多源库) =================
  const srcHub = {
    inited: false,
    catalogPosition: null,
    sources: [],
    activeSource: "ikanbot",
    catalogSeq: 0,
    catalogLoading: false,
    activeCategory: "",
    searchQuery: "",
    page: 1,
    hasMore: false,
    items: [],
    detail: null,
    epIdx: -1,
    epRangeStart: 0,
    variants: [],
    varIdx: 0,
    hls: null,
    playSeq: 0,
  };

  const SRC_PROXY_COVER_IDS = new Set([
    "ikanbot", "hanime1", "missav", "huangguoai", "huangguo-video",
    "jinguoduanju", "huangju", "dsd", "yeguo", "heitao", "beabox", "sorani",
  ]);

  function destroySourcesHls() {
    if (srcHub.hls) {
      try { srcHub.hls.destroy(); } catch {}
      srcHub.hls = null;
    }
  }

  function stopSourcesPlayer(restorePosition = false) {
    ++srcHub.playSeq;
    $("#src-player-view")?.classList.add("hidden");
    $("#src-lobby-view")?.classList.remove("hidden");
    destroySourcesHls();
    const v = $("#src-video");
    if (v) {
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
    }
    const position = srcHub.catalogPosition;
    srcHub.catalogPosition = null;
    if (restorePosition && position) {
      const shift = position.card.isConnected ? position.card.offsetTop - position.cardTop : 0;
      $(".content-scroll").scrollTop = position.scrollTop + shift;
    }
  }

  function srcCoverUrl(rawUrl, srcId) {
    if (!rawUrl) return "";
    if (SRC_PROXY_COVER_IDS.has(srcId)) {
      const params = new URLSearchParams({ url: rawUrl, source: srcId });
      return `/api/sources/img?${params}`;
    }
    return rawUrl;
  }

  let sourceFavoriteKeys = new Set();
  let sourceFavoritesReady = false;
  let sourceFavoriteRevision = 0;
  const sourceFavoritePending = new Set();

  function syncSourceFavoriteButtons() {
    for (const btn of $$("[data-source-favorite]")) {
      const key = btn.dataset.sourceFavorite;
      const saved = sourceFavoriteKeys.has(key);
      btn.disabled = !sourceFavoritesReady || sourceFavoritePending.has(key);
      btn.setAttribute("aria-pressed", String(saved));
      btn.setAttribute("aria-label", `${saved ? "取消收藏" : "收藏"}：${btn.dataset.title}`);
      btn.title = btn.getAttribute("aria-label");
      btn.textContent = btn.id === "btn-sp-favorite" ? (saved ? "★ 已收藏" : "☆ 收藏") : (saved ? "★" : "☆");
    }
  }

  async function loadSourceFavorites() {
    const revision = ++sourceFavoriteRevision;
    try {
      const data = await api("/api/sources/favorites");
      if (revision !== sourceFavoriteRevision) return;
      sourceFavoriteKeys = new Set(data.sources.map((x) => JSON.stringify([x.source, x.sourceId])));
      sourceFavoritesReady = true;
      syncSourceFavoriteButtons();
    } catch (err) { toast(`读取收藏失败：${err.message}`); }
  }

  function bindSourceFavorite(btn, item) {
    const key = JSON.stringify([item.source, item.sourceId]);
    btn.dataset.sourceFavorite = key;
    btn.dataset.title = item.title;
    btn.onclick = async (event) => {
      event.stopPropagation();
      if (!sourceFavoritesReady || sourceFavoritePending.has(key)) return;
      const favorite = !sourceFavoriteKeys.has(key);
      sourceFavoritePending.add(key);
      syncSourceFavoriteButtons();
      try {
        const { source, sourceId, source_name, title, cover } = item;
        await api("/api/sources/favorites", { method: "POST", body: JSON.stringify({ source, sourceId, source_name, title, cover, favorite }) });
        ++sourceFavoriteRevision;
        if (favorite) sourceFavoriteKeys.add(key);
        else sourceFavoriteKeys.delete(key);
        toast(favorite ? "已加入影视收藏夹" : "已移出收藏夹");
      } catch (err) { toast(err.message); }
      finally {
        sourceFavoritePending.delete(key);
        syncSourceFavoriteButtons();
      }
    };
  }

  function renderSourcePills() {
    const box = $("#src-source-pills");
    if (!box) return;
    box.innerHTML = "";
    srcHub.sources.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-chip ${s.adult ? "src-ext-chip" : ""} ${srcHub.activeSource === s.id ? "active" : ""}`;
      btn.textContent = s.name;
      btn.title = s.adult ? `${s.name}（扩展/限制级源）` : s.name;
      btn.addEventListener("click", () => {
        srcHub.activeSource = s.id;
        srcHub.activeCategory = "";
        srcHub.searchQuery = "";
        srcHub.page = 1;
        if ($("#src-search-input")) $("#src-search-input").value = "";
        $("#btn-src-clear-search")?.classList.add("hidden");
        renderSourcePills();
        loadSourceCategoriesAndCatalog();
      });
      box.appendChild(btn);
    });
  }

  function renderSourceCards(list, append = false) {
    const grid = $("#src-grid");
    if (!grid) return;
    if (!list || !list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">暂无内容 · 可切换分类/片源或点击「↻ 刷新」</div>`;
      return;
    }
    if (!append) grid.innerHTML = "";
    const missingCover = '<div class="drama-poster-fallback" title="暂无封面">🎬</div>';
    list.forEach((it) => {
      const card = document.createElement("div");
      card.className = "drama-card";
      const cov = srcCoverUrl(it.cover, it.source);
      const sub = (it.tags && it.tags.length) ? it.tags.join(" · ") : (it.desc || it.source_name || "");
      card.innerHTML = `
        <div class="drama-poster-wrap">
          ${cov ? `<img src="${escapeHtml(cov)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : missingCover}
          <button type="button" class="source-favorite-star"></button>
          <span class="drama-badge-src">${escapeHtml(it.source_name || it.source)}</span>
          ${it.remark ? `<div class="drama-badge-ep"><span>${escapeHtml(it.remark)}</span></div>` : ""}
        </div>
        <div class="drama-card-body">
          <div class="drama-card-title">${escapeHtml(it.title)}</div>
          <div class="drama-card-sub">${escapeHtml(sub)}</div>
        </div>
      `;
      const img = card.querySelector("img");
      if (img) {
        img.onerror = () => {
          if (img.getAttribute("src").startsWith("/api/sources/img?")) {
            img.outerHTML = missingCover;
          } else {
            img.src = `/api/sources/img?${new URLSearchParams({ url: it.cover, source: it.source })}`;
          }
        };
      }
      card.addEventListener("click", () => openSourceDetail(it.source, it.sourceId, it, card));
      bindSourceFavorite(card.querySelector(".source-favorite-star"), it);
      grid.appendChild(card);
    });
    syncSourceFavoriteButtons();
  }

  async function loadSourcesList() {
    try {
      const d = await api("/api/sources/list");
      srcHub.sources = d.sources || [];
      const pill = $("#src-count-pill");
      if (pill) {
        pill.textContent = `${srcHub.sources.length} 个可选源`;

      }
      if (!srcHub.sources.some((s) => s.id === srcHub.activeSource) && srcHub.sources.length) {
        srcHub.activeSource = srcHub.sources[0].id;
      }
      renderSourcePills();
    } catch (err) {
      toast(`加载多源列表失败：${err.message}`);
    }
  }

  async function loadSourceCategoriesAndCatalog() {
    const source = srcHub.activeSource;
    const seq = ++srcHub.catalogSeq;
    srcHub.hasMore = false;
    $("#src-more-wrap").classList.add("hidden");
    const catBox = $("#src-cat-pills");
    const grid = $("#src-grid");
    const meta = $("#src-meta-text");
    if (catBox) { catBox.innerHTML = ""; catBox.classList.add("hidden"); }
    if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">正在拉取片源分类与列表...</div>`;
    if (meta) meta.textContent = "加载中...";

    let cats = [];
    try {
      const cd = await api(`/api/sources/categories?source=${encodeURIComponent(srcHub.activeSource)}`);
      cats = cd.categories || [];
    } catch {}

    if (seq !== srcHub.catalogSeq) return;
    if (cats.length && catBox) {
      if (!cats.some((c) => c.id === srcHub.activeCategory)) {
        srcHub.activeCategory = cats[0].id;
      }
      catBox.classList.remove("hidden");
      catBox.innerHTML = cats.slice(0, 48).map((c) => `
        <button type="button" class="drama-sub-chip ${srcHub.activeCategory === c.id ? "active" : ""}" data-scat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>
      `).join("");
      catBox.querySelectorAll("[data-scat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          srcHub.activeCategory = btn.dataset.scat || "";
          srcHub.page = 1;
          srcHub.searchQuery = "";
          $("#btn-src-clear-search")?.classList.add("hidden");
          catBox.querySelectorAll("[data-scat]").forEach((b) => b.classList.toggle("active", b === btn));
          loadSourceCatalog(false);
        });
      });
    }
    await loadSourceCatalog(false);
  }

  let sourcePageObserver;
  async function loadSourceCatalog(append = false) {
    if (append && (srcHub.catalogLoading || !srcHub.hasMore)) return;
    const page = append ? srcHub.page + 1 : 1;
    srcHub.catalogLoading = true;
    const grid = $("#src-grid");
    const meta = $("#src-meta-text");
    const moreWrap = $("#src-more-wrap");
    const moreButton = $("#btn-src-more");
    moreButton.disabled = true;
    moreButton.textContent = "加载中…";
    const seq = ++srcHub.catalogSeq;
    if (!append && grid) {
      srcHub.hasMore = false;
      moreWrap.classList.add("hidden");
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">正在加载目录...</div>`;
    }
    try {
      const endpoint = srcHub.searchQuery
        ? `/api/sources/search?source=${encodeURIComponent(srcHub.activeSource)}&q=${encodeURIComponent(srcHub.searchQuery)}&page=${page}`
        : `/api/sources/catalog?source=${encodeURIComponent(srcHub.activeSource)}&category=${encodeURIComponent(srcHub.activeCategory)}&page=${page}`;
      const d = await api(endpoint);
      if (seq !== srcHub.catalogSeq) return;
      const seen = new Set(append ? srcHub.items.map((item) => item.sourceId) : []);
      const rows = (d.items || []).filter((item) => {
        if (seen.has(item.sourceId)) return false;
        seen.add(item.sourceId);
        return true;
      });
      srcHub.page = page;
      srcHub.items = append ? srcHub.items.concat(rows) : rows;
      srcHub.hasMore = !!d.has_more && rows.length > 0;
      if (!append || rows.length) renderSourceCards(rows, append);
      moreButton.textContent = "加载下一页";
      const sObj = srcHub.sources.find((s) => s.id === srcHub.activeSource);
      if (meta) {
        meta.textContent = srcHub.searchQuery
          ? `${sObj?.name || srcHub.activeSource} · 搜索「${srcHub.searchQuery}」共 ${srcHub.items.length} 条`
          : `${sObj?.name || srcHub.activeSource} · 已加载 ${srcHub.items.length} 部（第 ${srcHub.page} 页）`;
      }
      moreWrap?.classList.toggle("hidden", !srcHub.hasMore);
      if (srcHub.hasMore && sourcePageObserver) {
        // Recheck the footer even if a short page still fits on screen.
        sourcePageObserver.unobserve(moreWrap);
        sourcePageObserver.observe(moreWrap);
      }
    } catch (err) {
      if (seq !== srcHub.catalogSeq) return;
      if (meta) meta.textContent = `加载失败：${err.message}`;
      if (!append && grid) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">${escapeHtml(err.message)}</div>`;
      }
      moreWrap.classList.toggle("hidden", !append);
      moreButton.textContent = "重试加载下一页";
    } finally {
      if (seq === srcHub.catalogSeq) {
        srcHub.catalogLoading = false;
        moreButton.disabled = false;
      }
    }
  }

  function renderSourceEpisodes() {
    const det = srcHub.detail;
    const rangesBox = $("#sp-ep-ranges");
    const grid = $("#sp-ep-grid");
    if (!det || !grid || !rangesBox) return;
    const chs = det.chapters || [];
    const chunk = 40;
    const totalChunks = Math.max(1, Math.ceil(chs.length / chunk));
    if (srcHub.epRangeStart >= chs.length) srcHub.epRangeStart = 0;

    if (totalChunks > 1) {
      rangesBox.innerHTML = Array.from({ length: totalChunks }, (_, ci) => {
        const a = ci * chunk;
        const b = Math.min(chs.length, a + chunk);
        return `<button type="button" class="drama-range-btn ${srcHub.epRangeStart === a ? "active" : ""}" data-sr="${a}">${a + 1}-${b}</button>`;
      }).join("");
      rangesBox.querySelectorAll("[data-sr]").forEach((btn) => {
        btn.addEventListener("click", () => {
          srcHub.epRangeStart = Number(btn.dataset.sr || 0);
          renderSourceEpisodes();
        });
      });
    } else {
      rangesBox.innerHTML = "";
    }

    const slice = chs.slice(srcHub.epRangeStart, srcHub.epRangeStart + chunk);
    grid.innerHTML = "";
    slice.forEach((ch, off) => {
      const idx = srcHub.epRangeStart + off;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-ep-btn ${idx === srcHub.epIdx ? "active" : ""}`;
      btn.textContent = ch.title || String(ch.currentEpisode || idx + 1);
      btn.title = ch.title || `第 ${idx + 1} 集`;
      btn.addEventListener("click", () => playSourceChapter(idx));
      grid.appendChild(btn);
    });
  }

  function renderSourceVariants() {
    const bar = $("#sp-variants");
    if (!bar) return;
    if (!srcHub.variants || srcHub.variants.length <= 1) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = `<span class="muted-text" style="font-size:12px;">线路/清晰度：</span>` + srcHub.variants.map((v, i) => `
      <button type="button" class="drama-sub-chip ${i === srcHub.varIdx ? "active" : ""}" data-svar="${i}">${escapeHtml(v.label || `线路 ${i + 1}`)}</button>
    `).join("");
    bar.querySelectorAll("[data-svar]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vi = Number(btn.dataset.svar || 0);
        playSourceVariant(vi);
      });
    });
  }

  function playSourceVariant(vi) {
    const vObj = srcHub.variants[vi];
    const video = $("#src-video");
    const loadEl = $("#sp-loading");
    if (!vObj || !video) return;
    video.onloadedmetadata = video.oncanplay = video.onerror = null;
    srcHub.varIdx = vi;
    renderSourceVariants();
    destroySourcesHls();

    const q = new URLSearchParams({ url: vObj.url });
    if (srcHub.detail?.source === "beabox") q.set("source", "beabox");
    if (vObj.referer) q.set("referer", vObj.referer);
    if (vObj.userAgent) q.set("ua", vObj.userAgent);
    if (srcHub.credentials?.cookie) q.set("cookie", srcHub.credentials.cookie);
    const streamUrl = `/api/sources/stream?${q.toString()}`;
    const isHls = vObj.format === "hls" || /\.m3u8(?:$|\?)/i.test(vObj.url);
    const speed = Number($("#sp-speed")?.value || 1);
    const seq = srcHub.playSeq;

    if (loadEl) loadEl.classList.remove("hidden");
    const onReady = () => {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      video.playbackRate = speed;
      video.play().catch(() => {});
    };

    if (isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
      srcHub.hls = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(window.Hls.Events.ERROR, (_, errData) => {
        if (errData?.fatal) {
          if (loadEl) loadEl.classList.add("hidden");
          if (srcHub.varIdx + 1 < srcHub.variants.length) {
            toast("当前线路失败，自动切换下一条线路...");
            playSourceVariant(srcHub.varIdx + 1);
          } else {
            toast("播放流加载失败，可切换其他线路或片源");
          }
        }
      });
    } else {
      video.onloadedmetadata = onReady;
      video.oncanplay = () => { if (seq === srcHub.playSeq && loadEl) loadEl.classList.add("hidden"); };
      video.onerror = () => {
        if (seq !== srcHub.playSeq || srcHub.varIdx !== vi) return;
        if (vi + 1 < srcHub.variants.length) return playSourceVariant(vi + 1);
        if (loadEl) loadEl.classList.add("hidden");
        toast("当前线路无法起播，请切换其他片源");
      };
      video.src = streamUrl;
      video.load();
    }
  }

  async function playSourceChapter(idx) {
    const det = srcHub.detail;
    if (!det || !det.chapters?.length) return;
    const safeIdx = Math.max(0, Math.min(det.chapters.length - 1, idx));
    const ch = det.chapters[safeIdx];
    const seq = ++srcHub.playSeq;
    srcHub.epIdx = safeIdx;
    srcHub.epRangeStart = Math.floor(safeIdx / 40) * 40;
    renderSourceEpisodes();

    if ($("#sp-ep-badge")) $("#sp-ep-badge").textContent = ch.title || `第 ${safeIdx + 1} 集`;
    const loadEl = $("#sp-loading");
    const loadTxt = $("#sp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = `正在解析「${ch.title || `第 ${safeIdx + 1} 集`}」播放地址...`;

    try {
      const med = await api("/api/sources/resolve", {
        method: "POST",
        body: JSON.stringify({
          source: det.source,
          dramaId: det.drama?.id || `${det.source}:${det.drama?.sourceId || ""}`,
          chapter: ch,
          index: safeIdx,
        }),
      });
      if (seq !== srcHub.playSeq) return;
      srcHub.credentials = med.credentials || null;
      srcHub.variants = med.variants || (med.url ? [{ url: med.url, format: med.format, referer: med.referer, userAgent: med.userAgent, label: "默认线路" }] : []);
      if (!srcHub.variants.length) throw new Error("未解析到有效播放线路");
      playSourceVariant(0);
    } catch (err) {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      toast(`解析播放失败：${err.message}`);
    }
  }

  async function openSourceDetail(srcId, sourceId, fallbackCard, card = null) {
    const scroller = $(".content-scroll");
    srcHub.catalogPosition = card ? { card, cardTop: card.offsetTop, scrollTop: scroller.scrollTop } : null;
    bindSourceFavorite($("#btn-sp-favorite"), { ...fallbackCard, source: srcId, sourceId });
    syncSourceFavoriteButtons();
    $("#src-lobby-view")?.classList.add("hidden");
    $("#src-player-view")?.classList.remove("hidden");
    scroller.scrollTop = 0;
    const loadEl = $("#sp-loading");
    const loadTxt = $("#sp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = "正在拉取剧集详情与分集...";
    if ($("#sp-title")) $("#sp-title").textContent = fallbackCard?.title || "加载中...";
    if ($("#sp-src-badge")) $("#sp-src-badge").textContent = fallbackCard?.source_name || srcId;

    const seq = ++srcHub.playSeq;
    try {
      const det = await api(`/api/sources/detail?source=${encodeURIComponent(srcId)}&id=${encodeURIComponent(sourceId)}`);
      if (seq !== srcHub.playSeq) return;
      srcHub.detail = det;
      if ($("#sp-title")) $("#sp-title").textContent = det.drama?.title || fallbackCard?.title || sourceId;
      if ($("#sp-src-badge")) $("#sp-src-badge").textContent = det.source_name || srcId;
      if ($("#sp-desc")) $("#sp-desc").textContent = det.drama?.desc || fallbackCard?.desc || "";
      if (!det.chapters?.length) throw new Error("该片暂无可播分集");
      await playSourceChapter(0);
    } catch (err) {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      toast(`加载详情失败：${err.message}`);
      stopSourcesPlayer(true);
    }
  }

  async function initSourcesHub() {
    loadSourceFavorites();
    if (!srcHub.inited) {
      srcHub.inited = true;
      const cols = $("#src-grid-columns");
      const grid = $("#src-grid");
      try {
        const saved = localStorage.getItem("novanas.sourceGridColumns");
        if (["2", "3", "4"].includes(saved)) cols.value = saved;
      } catch {}
      grid.style.setProperty("--source-columns", cols.value);
      cols.addEventListener("change", () => {
        grid.style.setProperty("--source-columns", cols.value);
        try { localStorage.setItem("novanas.sourceGridColumns", cols.value); } catch {}
      });
      $("#src-search-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const kw = ($("#src-search-input")?.value || "").trim();
        if (!kw) return;
        srcHub.searchQuery = kw;
        srcHub.page = 1;
        $("#btn-src-clear-search")?.classList.remove("hidden");
        loadSourceCatalog(false);
      });

      $("#btn-src-clear-search")?.addEventListener("click", () => {
        srcHub.searchQuery = "";
        srcHub.page = 1;
        if ($("#src-search-input")) $("#src-search-input").value = "";
        $("#btn-src-clear-search")?.classList.add("hidden");
        loadSourceCatalog(false);
      });

      $("#btn-src-refresh")?.addEventListener("click", () => {
        srcHub.page = 1;
        loadSourceCatalog(false);
      });

      $("#btn-src-more").addEventListener("click", () => loadSourceCatalog(true));
      const more = $("#src-more-wrap");
      if ("IntersectionObserver" in window) {
        sourcePageObserver = new IntersectionObserver((entries) => {
          const entry = entries[entries.length - 1];
          if (entry.isIntersecting && more.getClientRects().length) loadSourceCatalog(true);
        }, { root: $(".content-scroll"), rootMargin: "0px 0px 80px 0px" });
        sourcePageObserver.observe(more);
      }

      $("#btn-src-back")?.addEventListener("click", () => {
        stopSourcesPlayer(true);
      });

      $("#btn-sp-prev")?.addEventListener("click", () => {
        if (srcHub.epIdx > 0) playSourceChapter(srcHub.epIdx - 1);
        else toast("已经是第 1 集了");
      });

      $("#btn-sp-next")?.addEventListener("click", () => {
        const tot = srcHub.detail?.chapters?.length || 0;
        if (srcHub.epIdx + 1 < tot) playSourceChapter(srcHub.epIdx + 1);
        else toast("已经是最后一集了");
      });

      $("#sp-speed")?.addEventListener("change", (e) => {
        const v = $("#src-video");
        if (v) v.playbackRate = Number(e.target.value || 1);
      });

      $("#btn-sp-reload")?.addEventListener("click", () => {
        if (srcHub.epIdx >= 0) playSourceChapter(srcHub.epIdx);
      });

      $("#src-video")?.addEventListener("ended", () => {
        if ($("#sp-autonext")?.checked) {
          const tot = srcHub.detail?.chapters?.length || 0;
          if (srcHub.epIdx + 1 < tot) playSourceChapter(srcHub.epIdx + 1);
        }
      });
    }

    if (!srcHub.sources.length) {
      await loadSourcesList();
      await loadSourceCategoriesAndCatalog();
    }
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
