  const wpState = { list: [], bag: [], albumPhotos: null, albumDirs: [], source: "builtin", albumDir: "", previewAlbumDir: "", src: "builtin", mode: "random", fixed: "", interval: 30, timer: null, current: "", naturalRatio: 0 };

  function getActiveWallpaperPool() {
    if (wpState.source === "album" && Array.isArray(wpState.albumPhotos) && wpState.albumPhotos.length) {
      return wpState.albumPhotos.map((p) => p.url);
    }
    return wpState.list || [];
  }

  function ensureWallpaperLayers(el) {
    if (!el) return { bg: null, fg: null, imgEl: null };
    let bg = el.querySelector(".wp-layer-bg");
    let fg = el.querySelector(".wp-layer-fg");
    let imgEl = el.querySelector(".wp-layer-fg-img");
    if (!bg) {
      bg = document.createElement("div");
      bg.className = "wp-layer-bg";
      el.appendChild(bg);
    }
    if (!fg) {
      fg = document.createElement("div");
      fg.className = "wp-layer-fg";
      el.appendChild(fg);
    }
    if (!imgEl) {
      imgEl = document.createElement("img");
      imgEl.className = "wp-layer-fg-img";
      imgEl.alt = "";
      imgEl.decoding = "async";
      fg.appendChild(imgEl);
    }
    return { bg, fg, imgEl };
  }

  function updateWallpaperFit() {
    const el = $("#app-wallpaper");
    if (!el || !wpState.naturalRatio) return;
    const screenRatio = window.innerWidth / Math.max(1, window.innerHeight);
    const ratioDiff = Math.max(wpState.naturalRatio / screenRatio, screenRatio / wpState.naturalRatio);
    el.classList.remove("wp-ambient-fit", "wp-fit-pillar", "wp-fit-letter", "wp-fit-cover");
    if (ratioDiff <= 1.38) {
      el.classList.add("wp-fit-cover");
    } else if (wpState.naturalRatio < screenRatio) {
      el.classList.add("wp-ambient-fit", "wp-fit-pillar");
    } else {
      el.classList.add("wp-ambient-fit", "wp-fit-letter");
    }
  }
  window.addEventListener("resize", updateWallpaperFit);

  function renderWallpaperUrl(url, smooth = false) {
    const el = $("#app-wallpaper");
    if (!el) return;
    const { bg, imgEl } = ensureWallpaperLayers(el);
    if (!url) {
      el.style.backgroundImage = "";
      if (bg) bg.style.backgroundImage = "";
      if (imgEl) imgEl.removeAttribute("src");
      el.style.removeProperty("--wp-url");
      el.classList.remove("loaded", "wp-ambient-fit", "wp-fit-pillar", "wp-fit-letter", "wp-fit-cover", "wp-fading");
      document.body.classList.remove("has-wallpaper");
      wpState.current = "";
      wpState.naturalRatio = 0;
      return;
    }
    const img = new Image();
    img.onload = () => {
      const sampleBrightness = () => {
        try {
          const c = document.createElement("canvas");
          c.width = 16; c.height = 16;
          const g = c.getContext("2d", { willReadFrequently: true });
          if (!g) return;
          g.drawImage(img, 0, 0, 16, 16);
          const d = g.getImageData(0, 0, 16, 16).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) {
            sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          }
          const avg = sum / 256;
          document.body.classList.toggle("wp-bright", avg > 155);
        } catch {}
      };
      const applyNow = () => {
        wpState.naturalRatio = (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
        const cssUrl = `url("${url}")`;
        el.style.setProperty("--wp-url", cssUrl);
        el.style.backgroundImage = "";
        if (bg) bg.style.backgroundImage = cssUrl;
        if (imgEl) imgEl.src = url;
        updateWallpaperFit();
        el.classList.add("loaded");
        el.classList.remove("wp-fading");
        document.body.classList.add("has-wallpaper");
        sampleBrightness();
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
        wpState._loadedAlbumDir = wpState.albumDir || "";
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
    if (!grid || state.activePage !== "settings") return;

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
    if (typeof syncSystemTelemetry === "function") {
      syncSystemTelemetry();
      return;
    }
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    if (document.hidden || $("#app-view").classList.contains("hidden")) return;
    refreshSystem();
    const dashboard = ["home", "settings"].includes(state.activePage || "home");
    state.pollTimer = setInterval(refreshSystem, dashboard ? 3000 : 30000);
  }

  document.addEventListener("visibilitychange", syncSystemPolling);

  function showApp() {
    $("#login-view").classList.add("hidden");
    $("#app-view").classList.remove("hidden");
    applyRandomWallpaper();
    syncSystemPolling();
    if (typeof syncNotesLive === "function") syncNotesLive();
    else loadNotes();
    if (typeof syncPinnedAppsFromServer === "function") syncPinnedAppsFromServer();
  }
