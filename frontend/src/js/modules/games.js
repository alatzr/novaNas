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
    try {
      const last = JSON.parse(localStorage.getItem('nova-resume-game'));
      if (last && paths.includes(last.path)) {
        localStorage.removeItem('nova-resume-game');
        $('#home-resume-game')?.classList.add('hidden');
      }
    } catch {}
    if (!window.indexedDB || !paths?.length) return;
    const keys = paths.flatMap(path=>{
      const game=gamesState.all.find(g=>g.path===path);
      const base = [`raw?path=${encodeURIComponent(path)}`, `${encodeURIComponent(path.split('/').pop())}?id=${game?.id}`];
      return game?.rom_rev ? base.concat(base.map(k=>`${k}&rev=${game.rom_rev}`)) : base;
    });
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
    $('#btn-games-sel-all').disabled = !gamesState.filteredList.length;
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
    return `/play?id=${encodeURIComponent(g.id)}&path=${encodeURIComponent(g.path)}&core=${encodeURIComponent(g.core)}&name=${encodeURIComponent(g.name)}&cdn=${encodeURIComponent(cdn)}&autosave=${encodeURIComponent(autoSave)}&variant=${encodeURIComponent(g.engine||'')}&bios=${encodeURIComponent(g.bios||'')}&rev=${encodeURIComponent(g.rom_rev||'')}${g.core==='nds' && !g.has_save && !g.play_count ? '&fresh=1' : ''}`;
  }

  const TV_NATIVE_CORES = new Set(["gba", "gb", "gbc", "nds", "nes", "fc", "snes", "sfc", "psx", "ps1"]);

  function isTvNativeGames() {
    return (
      document.documentElement.classList.contains("tv-mode") &&
      typeof window.NovaNASTV !== "undefined" &&
      typeof window.NovaNASTV.launchNativeGame === "function"
    );
  }

  function launchTvNativeGame(g) {
    if (!g || !isTvNativeGames()) return false;
    try {
      window.NovaNASTV.launchNativeGame(
        JSON.stringify({
          id: g.id,
          save_id: g.save_id || g.id,
          name: g.name,
          core: g.core,
          platform: g.platform || String(g.core || "").toUpperCase(),
          path: g.path,
          filename: g.filename,
          rom_rev: g.rom_rev || "",
        })
      );
      return true;
    } catch (err) {
      toast("启动原生模拟器失败：" + (err && err.message ? err.message : err));
      return false;
    }
  }

  function renderGamesStatsAndSettings() {
    const badge = $("#games-stats-badge");
    const totalSaves = gamesState.all.reduce((acc, g) => acc + (g.save_count || 0), 0);
    if (badge) {
      badge.textContent = isTvNativeGames()
        ? `TV 原生引擎 · GBA/NDS/FC/SFC/PS1 · ${gamesState.all.length} 款 ROM · ${totalSaves} 个云存档`
        : `${gamesState.all.length} 款 ROM · ${totalSaves} 个云存档`;
    }
    const ranked = gamesState.all.filter(g=>g.play_count || g.play_seconds).sort((a,b)=>b.play_seconds-a.play_seconds);
    const total = ranked.reduce((n,g)=>n+(g.play_seconds||0),0);
    $('#game-ranking').textContent = `总时长 ${fmtPlayTime(total)||'0 分钟'} · 启动 ${ranked.reduce((n,g)=>n+(g.play_count||0),0)} 次\n` +
      ranked.slice(0,5).map((g,i)=>`${i+1}. ${g.name} · ${fmtPlayTime(g.play_seconds)||'不足一分钟'} · ${fmtRelativeTime(g.last_played)}`).join('\n');
    const cdnSel = $("#games-cdn-select");
    if (cdnSel && gamesState.settings?.cdn_source) cdnSel.value = gamesState.settings.cdn_source;
    const autoSel = $("#games-autosave-select");
    if (autoSel && gamesState.settings?.auto_save_interval !== undefined) {
      autoSel.value = String(gamesState.settings.auto_save_interval);
    }
    const cacheInfo = $("#games-cache-info");
    if (cacheInfo) {
      const c = gamesState.ejsCache || { files: 0, size: 0 };
      cacheInfo.textContent = `内置 ${c.builtin || 0} 项 · 临时 ${Math.max(0,c.files-(c.builtin||0))} 项`;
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
      ...Array.from(new Set(all.map(g=>g.collection).filter(Boolean)), v=>({id:'folder:'+v,label:'☆ '+v})),
      ...Array.from(new Set(all.flatMap(g=>(g.tags||'').split(/[，,\s]+/)).filter(Boolean)), v=>({id:'tag:'+v,label:'#'+v})),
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
    const showRecent = !gamesState.batchMode && gamesState.filter === "all" && !gamesState.search.trim();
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
            const thumb = g.cover ? `<img src="${g.cover}" alt="" loading="lazy" />` : `🕹️`;
            return `
              <a class="game-recent-item" data-gid="${escapeHtml(g.id)}" href="${buildPlayUrl(g)}${g.has_save ? "&autoload=latest" : ""}">
                <div class="game-recent-left">
                  <div class="game-recent-thumb">${thumb}</div>
                  <div class="game-recent-info">
                    <div class="game-recent-name">${escapeHtml(g.name)}</div>
                    <div class="game-recent-meta">${escapeHtml(meta)}</div>
                  </div>
                </div>
                <span class="game-recent-play">▶ 继续</span>
              </a>
            `;
          })
          .join("")}
      </div>
    `;
    if (isTvNativeGames()) {
      strip.querySelectorAll(".game-recent-item").forEach((el) => {
        el.addEventListener("click", (ev) => {
          const gid = el.getAttribute("data-gid");
          const item = gamesState.all.find((x) => x.id === gid);
          if (item && launchTvNativeGame(item)) ev.preventDefault();
        });
      });
    }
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
          <a class="btn btn-xs game-play-btn" href="${playUrl}${g.has_save ? "&autoload=latest" : ""}">▶ ${g.has_save ? "续玩" : "游玩"}</a>
          <button type="button" class="btn btn-xs btn-soft game-more-btn" aria-label="管理游戏" aria-haspopup="dialog" title="管理游戏 / 封面 / 存档">⋯</button>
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
      if (isTvNativeGames()) {
        card.addEventListener("click", (ev) => {
          ev.preventDefault();
          launchTvNativeGame(g);
        });
        card.querySelector(".game-play-btn")?.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          launchTvNativeGame(g);
        });
      }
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
      card.querySelector(".game-more-btn")?.addEventListener("click", (ev) => { ev.stopPropagation(); openGameManageModal(g); });
      card.querySelector(".game-del-btn")?.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (!confirm(`删除「${g.name}」的 ROM？存档和封面将保留。此操作不可撤销。`)) return;
        try {
          const result = await api("/api/games/delete", {
            method: "POST",
            body: JSON.stringify({ id: g.id, delete_saves: false }),
          });
          if (!result.count) { await loadGames(true); return; }
          purgeBrowserRomCache([g.path]);
          gamesState.all = gamesState.all.filter((x) => x.id !== g.id);
          toast(`已删除 ROM · ${g.name}`);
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
      if (list.length <= 24) {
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
      grid.scrollIntoView({ behavior: "smooth", block: "start" });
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
      if (gamesState.filter.startsWith('folder:') && g.collection !== gamesState.filter.slice(7)) return false;
      if (gamesState.filter.startsWith('tag:') && !(g.tags||'').split(/[，,\s]+/).includes(gamesState.filter.slice(4))) return false;
      if (kw) {
        const hay = `${g.name} ${g.raw_name || ""} ${g.filename} ${g.platform} ${g.core} ${g.category || ""} ${g.tags||""} ${g.collection||""}`.toLowerCase();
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

    gamesState.filteredList = list;
    const visible = new Set(list.map(g=>g.id));
    for (const id of gamesState.selectedIds) if (!visible.has(id)) gamesState.selectedIds.delete(id);
    updateGamesBatchUI();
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

    renderGamesPage(false);
  }

  let libraryRequest=0, detailRequest=0;
  function setListMode(enabled) {
    $('#games-grid').classList.toggle('is-list',enabled);
    $('#games-view-toggle').textContent=enabled ? '网格' : '列表';
    try { localStorage.setItem('games-list-mode',String(enabled)); } catch {}
  }
  try { setListMode(localStorage.getItem('games-list-mode')==='true'); } catch {}
  $('#games-view-toggle').onclick=()=>setListMode(!$('#games-grid').classList.contains('is-list'));
  window.addEventListener('pageshow',e=>{ if(e.persisted && $('#page-games')?.classList.contains('active')) loadGames(); });
  let gamesListEtag = "";
  window.__novanasRefreshGames = () => loadGames(true);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.activePage === "games") loadGames(true);
  });
  async function loadGames(forceRefresh = false) {
    const request=++libraryRequest;
    const grid = $("#games-grid");
    if (!grid) return;
    try {
      const url = forceRefresh ? "/api/games/list?refresh=1" : "/api/games/list";
      const headers = {};
      if (!forceRefresh && gamesListEtag && gamesState.all.length) {
        headers["If-None-Match"] = gamesListEtag;
      }
      const resp = await fetch(url, { credentials: "same-origin", headers });
      if (request !== libraryRequest) return;
      if (resp.status === 304 && gamesState.all.length) {
        renderGamesStatsAndSettings();
        renderGamesFilters();
        renderGamesView();
        return;
      }
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${resp.status}`);
      }
      const nextEtag = resp.headers.get("ETag") || "";
      if (nextEtag) gamesListEtag = nextEtag;
      const data = await resp.json();
      if (request!==libraryRequest) return;
      const rawGames = data.games || [];
      gamesState.all = isTvNativeGames()
        ? rawGames.filter((g) => TV_NATIVE_CORES.has(String(g.core || "").toLowerCase()))
        : rawGames;
      if (data.settings) gamesState.settings = data.settings;
      if (data.cores) gamesState.cores = data.cores;
      gamesState.engines = data.engines || {};
      gamesState.bios = data.bios || {};
      gamesState.biosNames = data.bios_names || {};
      const folders = $('#games-upload-folder');
      for (const [dir,label] of Object.entries(data.folders || {})) {
        if (!Array.from(folders.options).some(o => o.value === dir)) folders.add(new Option(`${label} (/${dir})`,dir));
      }
      if (data.ejs_cache) gamesState.ejsCache = data.ejs_cache;
      renderGamesStatsAndSettings();
      renderGamesFilters();
      renderGamesView();
    } catch (e) {
      if (request!==libraryRequest) return;
      gamesState.all = [];
      renderGamesFilters();
      renderGamesView();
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
    $("#gm-del-saves").checked = false;
    $("#gm-fresh").href = buildPlayUrl(g);
    for(const key of ['tags','collection','category']) $('#gm-'+key).value=g[key]||'';
    $('#gm-file-info').textContent += ` · ${fmtPlayTime(g.play_seconds)||'暂无时长'} · ${fmtRelativeTime(g.last_played)||'尚未游玩'}`;

    const coreSel = $("#gm-core-select");
    coreSel.innerHTML = `<option value="">自动识别 (${escapeHtml(gamesState.cores[g.detected_core] || g.detected_core)})</option>`;
    for (const [ck, label] of Object.entries(gamesState.cores || {})) {
      const opt = document.createElement("option");
      opt.value = ck;
      opt.textContent = `${label} (${ck})`;
      coreSel.appendChild(opt);
    }
    coreSel.value = g.core !== g.detected_core ? g.core : "";

    function refreshChoices() {
      const system = coreSel.value || g.detected_core;
      const names = {nova_mgba:'Nostalgist · mGBA（实验版，限 .gba）',mgba:'EmulatorJS · mGBA',
        melonds:'melonDS',desmume:'DeSmuME',desmume2015:'DeSmuME 2015',
        fbalpha2012_cps1:'FB Alpha · CPS1',fbalpha2012_cps2:'FB Alpha · CPS2',fbneo:'FinalBurn Neo',
        mupen64plus_next:'Mupen64Plus Next', parallel_n64:'ParaLLEl N64',pcsx_rearmed:'PCSX ReARMed'};
      const engines = (gamesState.engines[system] || []).filter(id=>id!=='nova_mgba'||/\.gba$/i.test(g.filename));
      const engine = $('#gm-engine');
      engine.replaceChildren(new Option('原版 · 自动选择',''),...engines.map(id=>new Option(names[id]||id,id)));
      if (system===g.core && engines.includes(g.engine)) engine.value=g.engine;
      $('#gm-engine-row').classList.toggle('hidden',!engines.length);
      const bios = $('#gm-bios');
      const known = gamesState.biosNames[system] || [];
      const found = gamesState.bios[system] || [];
      bios.replaceChildren(new Option('使用模拟器默认设置',''),...found.map(name=>new Option(name,name)));
      if (system===g.core && found.includes(g.bios)) bios.value=g.bios;
      $('#gm-bios-note').textContent = `如需系统文件，请在上传时选择 BIOS，支持：${known.join('、')}`;
      $('#gm-bios-row').classList.toggle('hidden', !known.length);
    }
    coreSel.onchange=refreshChoices;
    refreshChoices();
    $("#gm-status").textContent = "";
    modal.showModal();
    modal.querySelector(".gm-body").scrollTop = 0;
    await refreshManageSavesList(g.id);
  }

  async function refreshManageSavesList(gid) {
    if(gid!==gamesState.managingId) return;
    const request=++detailRequest;
    const box = $("#gm-saves-list");
    if (!box) return;
    box.innerHTML = `<div class="muted-text" style="font-size:12px;">正在读取云存档槽位...</div>`;
    try {
      const saveId = gamesState.all.find(g=>g.id===gid)?.save_id || gid;
      const data = await api(`/api/games/saves?id=${encodeURIComponent(saveId)}`);
      if(request!==detailRequest || gid!==gamesState.managingId) return;
      const saves = data.saves || [];
      const game = gamesState.all.find(g=>g.id===gid);
      box.innerHTML = "";
      for (const s of saves) {
        const row = document.createElement("div");
        row.className = "gm-save-row";
        const thumbHtml = s.has_thumb
          ? `<img class="gm-save-thumb" src="${s.thumb_url}" alt="" loading="lazy" decoding="async" />`
          : `<div class="gm-save-thumb">${s.exists ? "💾" : "—"}</div>`;
        const metaText = s.exists
          ? `${fmtBytes(s.size)} · ${fmtRelativeTime(s.mtime)} · ${s.history?.length||0} 个历史版本`
          : "空槽位";
        row.innerHTML = `
          ${thumbHtml}
          <div class="gm-save-info">
            <div class="gm-save-name">${escapeHtml(s.label)}</div>
            <div class="gm-save-meta">${escapeHtml(metaText)}</div>
          </div>
          ${s.exists && game ? `<a class="btn btn-xs btn-soft" href="${buildPlayUrl(game)}&autoload=${s.slot}">续玩</a>` : ""}
          ${s.exists ? `<button type="button" class="btn btn-xs btn-ghost gm-del-slot">删除</button>` : ""}
        `;
        row.querySelector(".gm-del-slot")?.addEventListener("click", async () => {
          if (!confirm(`确定删除「${s.label}」及其历史版本吗？`)) return;
          try {
            await api("/api/games/save_delete", {
              method: "POST",
              body: JSON.stringify({ id: saveId, slot: s.slot, version:s.version }),
            });
            manageNotice(gid, `已删除 ${s.label}`);
            if (gamesState.managingId === gid) await refreshManageSavesList(gid);
            loadGames();
          } catch (e) {
            manageNotice(gid, "删除存档失败：" + e.message);
          }
        });
        box.appendChild(row);
      }
    } catch (e) {
      if(request!==detailRequest || gid!==gamesState.managingId) return;
      box.innerHTML = `<div class="muted-text" style="font-size:12px;">读取失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function closeGameManageModal() {
    $("#game-manage-modal").close();
    detailRequest++;
    gamesState.managingId = "";
  }

  function manageNotice(gid, message) {
    if (gamesState.managingId === gid) $("#gm-status").textContent = message;
    else toast(message);
  }

  $("#game-manage-modal").addEventListener("cancel", closeGameManageModal);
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
          tags: $('#gm-tags').value, collection: $('#gm-collection').value, category: $('#gm-category').value,
          display_name: ($("#gm-name-input")?.value || "").trim(),
          engine: $('#gm-engine').value, bios: $('#gm-bios').value,
          core_override: $("#gm-core-select")?.value || "",
        }),
      });
      toast("游戏信息已保存");
      if (gamesState.managingId===gid) closeGameManageModal();
      loadGames();
    } catch (e) {
      manageNotice(gid, "保存失败：" + e.message);
    }
  });

  $("#btn-gm-cover")?.addEventListener("click", () => $("#games-cover-input")?.click());
  $("#games-cover-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const gid = gamesState.managingId;
    e.target.value = "";
    if (!file || !gid) return;
    try {
      manageNotice(gid, "正在上传游戏封面...");
      const res = await fetch(`/api/games/cover?id=${encodeURIComponent(gid)}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "上传失败");
      manageNotice(gid, "封面已更新");
      loadGames();
    } catch (err) {
      manageNotice(gid, "封面上传失败：" + err.message);
    }
  });

  $("#btn-gm-delete")?.addEventListener("click", async () => {
    const gid = gamesState.managingId;
    if (!gid) return;
    const g = gamesState.all.find((x) => x.id === gid);
    const delSaves = !!$("#gm-del-saves")?.checked;
    if (!confirm(`确定永久删除 ROM「${g?.name || gid}」${delSaves ? "及其云存档、历史和同名独立存档" : ""}吗？`)) return;
    try {
      await api("/api/games/delete", {
        method: "POST",
        body: JSON.stringify({ id: gid, delete_saves: delSaves }),
      });
      if (g?.path) purgeBrowserRomCache([g.path]);
      toast(delSaves ? "已删除游戏与存档" : "已删除 ROM，存档已保留");
      if (gamesState.managingId===gid) closeGameManageModal();
      loadGames();
    } catch (e) {
      manageNotice(gid, "删除失败：" + e.message);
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
        if (f.size >= 16*1024*1024) {
          await window.__novanasBridge.helpers.uploadFileChunked(f,'/Games',pctEl,fillEl,null,null,folder);
        } else await new Promise((resolve, reject) => {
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
        toast(`上传 ${f.name} 失败：${err.message}${f.size>=16*1024*1024 ? "，中断后可重选原文件续传" : ""}`);
      }
    }
    prog?.classList.add("hidden");
    if (okCount > 0) {
      toast(`成功上传 ${okCount} 个${folder===".bios" ? "系统文件" : " ROM"}`);
      loadGames();
    }
  }

  $("#btn-games-refresh")?.addEventListener("click", () => loadGames(true));
  $("#btn-games-batch")?.addEventListener("click", () => {
    $('#games-batch-del-saves').checked=false;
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
    if (!confirm(`确定永久删除已选中的 ${ids.length} 款 ROM${delSaves ? "及其云存档、历史和同名独立存档" : ""}吗？此操作不可撤销。`)) return;
    try {
      const delSet = new Set(ids);
      const delPaths = gamesState.all.filter((g) => delSet.has(g.id)).map((g) => g.path);
      const res = await api("/api/games/delete", {
        method: "POST",
        body: JSON.stringify({ ids, delete_saves: delSaves }),
      });
      purgeBrowserRomCache(delPaths);
      $("#games-batch-del-saves").checked=false;
      gamesState.selectedIds.clear();
      toast(`已删除 ${res.count} / ${ids.length} 款游戏`);
      updateGamesBatchUI();
      await loadGames(true);
    } catch (err) {
      loadGames(true);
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

  let _gamesSearchTimer = null;
  $("#games-search-input")?.addEventListener("input", (e) => {
    gamesState.search = e.target.value || "";
    gamesState.page = 1;
    clearTimeout(_gamesSearchTimer);
    _gamesSearchTimer = setTimeout(() => renderGamesView(), 110);
  });
  $("#btn-games-random")?.addEventListener("click", () => {
    const pool = gamesState.filteredList.length ? gamesState.filteredList : gamesState.all;
    if (!pool.length) return toast("当前筛选下暂无游戏");
    const idx = Math.floor(Math.random() * pool.length);
    const pick = pool[idx];
    const targetPage = Math.floor(idx / gamesState.pageSize) + 1;
    if (gamesState.page !== targetPage) {
      gamesState.page = targetPage;
      renderGamesView();
    }
    const card = $(`#games-grid .game-card[data-gid="${CSS.escape(pick.id)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.remove("is-picked");
      void card.offsetWidth;
      card.classList.add("is-picked");
      setTimeout(() => card.classList.remove("is-picked"), 2400);
    }
    toast(`🎲 为你挑中：${pick.name} (${pick.platform})`);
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
      renderGamesStatsAndSettings();
      toast("保存设置失败：" + e.message);
    }
  }
  $("#games-cdn-select")?.addEventListener("change", saveGamesGlobalSettings);
  $("#games-autosave-select")?.addEventListener("change", saveGamesGlobalSettings);
  $("#btn-games-clear-cache")?.addEventListener("click", async () => {
    if (!confirm("清理临时模拟器缓存？内置核心、游戏和存档都会保留。")) return;
    try {
      const res = await api("/api/games/ejs/clear", { method: "POST", body: "{}" });
      if (res.ejs_cache) gamesState.ejsCache = res.ejs_cache;
      renderGamesStatsAndSettings();
      toast("临时缓存已清理");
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
