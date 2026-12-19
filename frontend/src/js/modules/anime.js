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

  let _animeDmSeq = 0;
  async function loadDanmakuForEpisode(title, epNum) {
    const seq = ++_animeDmSeq;
    animeState.dmComments = [];
    animeState.dmCursor = 0;
    clearDanmakuLayer();
    const st = $("#ap-dm-status");
    if (st) st.textContent = "💬 匹配弹幕中...";
    try {
      const res = await api(`/api/anime/danmaku?title=${encodeURIComponent(title)}&ep=${encodeURIComponent(epNum)}`);
      if (seq !== _animeDmSeq) return;
      animeState.dmComments = res.comments || [];
      animeState.dmCursor = 0;
      animeState.dmLastTime = -99;
      if (st) {
        st.textContent = animeState.dmComments.length
          ? `💬 ${res.source || "弹幕"} (${animeState.dmComments.length} 条)`
          : "💬 暂无匹配弹幕（可点🔍换词）";
      }
    } catch {
      if (seq !== _animeDmSeq) return;
      if (st) st.textContent = "💬 弹幕加载失败";
    }
  }

  let animePlayVersion = 0;
  function stopAnimePlayer() {
    animePlayVersion++;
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
    const playVersion = animePlayVersion;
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

    if (playVersion !== animePlayVersion) return;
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

    if (mediaUrl.toLowerCase().includes(".m3u8")) await loadHls();
    if (playVersion !== animePlayVersion) return;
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

  let _animeDetailSeq = 0;
  async function openAnimeDetail(sourceKey, vodId, hintItem = null) {
    const seq = ++_animeDetailSeq;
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
      if (seq !== _animeDetailSeq) return;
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
      if (seq !== _animeDetailSeq) return;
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
    if (!mode) mode = mediaHubMode;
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
          ${r.image ? `<img class="trace-thumb" src="${animeImgUrl(r.image)}" alt="" loading="lazy" decoding="async" />` : ""}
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
