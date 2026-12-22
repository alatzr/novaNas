  // ================= 2b. Flagship Kazumi-Powered Media & Anime Center 2.0 =================
  const BGM_TAGS = ["全部", "奇幻", "科幻", "恋爱", "搞笑", "悬疑", "战斗", "日常", "治愈", "校园", "异世界", "剧场版"];
  const _initCinemaPrefs = loadCinemaPrefs();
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
    epRangeStart: 0,
    epReversed: false,
    hls: null,
    progressTimer: null,
    triedLines: new Set(),
    resolveCache: new Map(),
    nextPromptCancelled: false,
    // Hero carousel
    heroItems: [],
    heroIdx: 0,
    heroTimer: null,
    heroHover: false,
    // Danmaku engine state
    dmEnabled: _initCinemaPrefs.dmEnabled !== false,
    dmOpacity: Number(_initCinemaPrefs.dmOpacity) || 0.85,
    dmSize: Number(_initCinemaPrefs.dmSize) || 18,
    dmArea: Number(_initCinemaPrefs.dmArea) || 75,
    dmComments: [],
    dmCursor: 0,
    dmLastTime: 0,
    dmTrackBusyUntil: new Array(16).fill(0),
    dmTopBusyUntil: new Array(4).fill(0),
    dmBotBusyUntil: new Array(4).fill(0),
  };

  function animeImgUrl(pic) {
    if (!pic) return "";
    return `/api/anime/img?url=${encodeURIComponent(pic)}`;
  }

  function _updateHubFavBadge(count) {
    const badge = $("#hub-fav-count");
    if (!badge) return;
    const n = Number(count) || 0;
    if (n > 0) {
      badge.textContent = n > 99 ? "99+" : String(n);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  // ---------------- Hero Spotlight Carousel ----------------
  function _stopHeroTimer() {
    if (animeState.heroTimer) {
      clearInterval(animeState.heroTimer);
      animeState.heroTimer = null;
    }
  }

  function _startHeroTimer() {
    _stopHeroTimer();
    if (animeState.heroItems.length <= 1) return;
    animeState.heroTimer = setInterval(() => {
      if (document.hidden || animeState.heroHover) return;
      if (state.activePage !== "anime" || mediaHubMode !== "vod") return;
      const lobby = $("#anime-lobby-view");
      if (!lobby || lobby.classList.contains("hidden")) return;
      _paintHeroSlide((animeState.heroIdx + 1) % animeState.heroItems.length);
    }, 8000);
  }

  function _paintHeroSlide(idx) {
    const items = animeState.heroItems;
    if (!items.length) return;
    const safeIdx = ((idx % items.length) + items.length) % items.length;
    animeState.heroIdx = safeIdx;
    const it = items[safeIdx];
    const posterUrl = it.pic ? animeImgUrl(it.pic) : "";
    const bg = $("#cinema-hero-bg");
    if (bg) bg.style.backgroundImage = posterUrl ? `url("${posterUrl.replace(/"/g, "")}")` : "none";
    const posterEl = $("#cinema-hero-poster");
    if (posterEl) {
      if (posterUrl) {
        posterEl.src = posterUrl;
        posterEl.style.visibility = "visible";
      } else {
        posterEl.style.visibility = "hidden";
      }
    }
    const badge = $("#cinema-hero-badge");
    if (badge) {
      const scoreTxt = it.score ? `★ ${Number(it.score).toFixed(1)}` : "";
      const rankTxt = it.rank ? `Rank #${it.rank}` : `精选 #${safeIdx + 1}`;
      badge.textContent = [scoreTxt, rankTxt].filter(Boolean).join(" · ") || "🔥 热门精选";
    }
    const subMeta = $("#cinema-hero-sub-meta");
    if (subMeta) subMeta.textContent = it.name_jp && it.name_jp !== it.name ? it.name_jp : (it.date || "");
    const titleEl = $("#cinema-hero-title");
    if (titleEl) titleEl.textContent = it.name || "精选番剧";
    const subEl = $("#cinema-hero-sub");
    if (subEl) subEl.textContent = it.info || "Bangumi 实时热播榜单 · 一键并发匹配高清播放源与弹幕";

    $$("#cinema-hero-dots .cinema-hero-dot").forEach((d, i) => {
      d.classList.toggle("active", i === safeIdx);
    });
  }

  function renderCinemaHero(list) {
    const hero = $("#cinema-hero");
    if (!hero) return;
    const picks = (list || []).filter((x) => x && x.name).slice(0, 6);
    if (!picks.length) {
      hero.classList.add("hidden");
      _stopHeroTimer();
      return;
    }
    animeState.heroItems = picks;
    hero.classList.remove("hidden");
    const dotsBox = $("#cinema-hero-dots");
    if (dotsBox) {
      const frag = document.createDocumentFragment();
      picks.forEach((_, i) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "cinema-hero-dot" + (i === 0 ? " active" : "");
        dot.setAttribute("aria-label", `切换至第 ${i + 1} 张推荐`);
        dot.addEventListener("click", () => {
          _paintHeroSlide(i);
          _startHeroTimer();
        });
        frag.appendChild(dot);
      });
      dotsBox.replaceChildren(frag);
    }
    _paintHeroSlide(animeState.heroIdx >= picks.length ? 0 : animeState.heroIdx);
    _startHeroTimer();
  }

  // ---------------- Cross-Hub Continue Watching Rail ----------------
  function renderContinueWatchingRail() {
    const section = $("#cinema-continue-section");
    const rail = $("#cinema-continue-rail");
    if (!section || !rail) return;

    const merged = [];
    for (const h of (animeState.userdata && animeState.userdata.history) || []) {
      merged.push({
        kind: "vod",
        tag: "动漫",
        title: h.name || h.vod_id,
        cover: h.pic ? animeImgUrl(h.pic) : "",
        epText: h.ep_title || `第 ${(Number(h.ep_index) || 0) + 1} 集`,
        position: Number(h.position) || 0,
        duration: Number(h.duration) || 0,
        updated_at: Number(h.updated_at) || 0,
        raw: h,
      });
    }
    const srcHist = (typeof srcHub !== "undefined" && Array.isArray(srcHub.history)) ? srcHub.history : [];
    for (const h of srcHist) {
      merged.push({
        kind: "sources",
        tag: h.source_name || "多源",
        title: h.title || h.sourceId,
        cover: typeof srcCoverUrl === "function" ? srcCoverUrl(h.cover, h.source) : (h.cover || ""),
        epText: h.ep_title || `第 ${(Number(h.ep_index) || 0) + 1} 集`,
        position: Number(h.position) || 0,
        duration: Number(h.duration) || 0,
        updated_at: Number(h.updated_at) || 0,
        raw: h,
      });
    }
    const drHist = (typeof dramaState !== "undefined" && Array.isArray(dramaState.history)) ? dramaState.history : [];
    for (const h of drHist) {
      merged.push({
        kind: "drama",
        tag: h.source_label || "短剧",
        title: h.title || h.id,
        cover: h.cover || "",
        epText: `第 ${Number(h.ep_index) || 1} 集`,
        position: Number(h.position) || 0,
        duration: Number(h.duration) || 0,
        updated_at: Number(h.updated_at) || 0,
        raw: h,
      });
    }

    merged.sort((a, b) => b.updated_at - a.updated_at);
    const top = merged.slice(0, 15);
    if (!top.length) {
      section.classList.add("hidden");
      rail.replaceChildren();
      return;
    }
    section.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    for (const item of top) {
      const prog = cinemaFormatProgress(item.position, item.duration);
      const card = document.createElement("div");
      card.className = "cinema-continue-card";
      card.innerHTML =
        `<div class="cinema-continue-thumb">${item.cover ? `<img src="${escapeHtml(item.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : "🎬"}</div>` +
        `<div class="cinema-continue-info">` +
          `<span class="cinema-continue-tag">${escapeHtml(item.tag)}</span>` +
          `<div class="cinema-continue-title">${escapeHtml(item.title)}</div>` +
          `<div class="cinema-continue-meta">${escapeHtml([item.epText, prog.text].filter(Boolean).join(" · "))}</div>` +
        `</div>` +
        `<button type="button" class="cinema-continue-remove" aria-label="移除续播记录" title="移除">×</button>` +
        (prog.pct > 0 ? `<div class="cinema-continue-prog"><span style="width:${prog.pct}%"></span></div>` : "");
      const img = card.querySelector("img");
      if (img) cinemaAttachImgFade(img, "🎬");

      card.addEventListener("click", () => {
        if (item.kind === "vod") {
          setMediaHubMode("vod");
          openAnimeDetail(item.raw.source_key, item.raw.vod_id, item.raw);
        } else if (item.kind === "sources") {
          setMediaHubMode("sources");
          openSourceDetail(item.raw.source, item.raw.sourceId, item.raw, null, {
            startEp: Number(item.raw.ep_index) || 0,
            resumeSec: Number(item.raw.position) || 0,
          });
        } else if (item.kind === "drama") {
          setMediaHubMode("drama");
          openDramaSeries(item.raw.id, {
            fallbackCard: item.raw,
            startEp: Math.max(0, (Number(item.raw.ep_index) || 1) - 1),
            resumeSec: Number(item.raw.position) || 0,
          });
        }
      });

      card.querySelector(".cinema-continue-remove")?.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        try {
          if (item.kind === "vod") {
            const r = await api("/api/anime/progress", {
              method: "POST",
              body: JSON.stringify({ action: "delete", source_key: item.raw.source_key, vod_id: item.raw.vod_id }),
            });
            if (r && r.history) animeState.userdata.history = r.history;
          } else if (item.kind === "sources") {
            const r = await api("/api/sources/history", {
              method: "POST",
              body: JSON.stringify({ action: "delete", source: item.raw.source, sourceId: item.raw.sourceId }),
            });
            if (r && r.history && typeof srcHub !== "undefined") srcHub.history = r.history;
          } else if (item.kind === "drama") {
            const r = await api("/api/drama/history", {
              method: "POST",
              body: JSON.stringify({ action: "delete", id: item.raw.id }),
            });
            if (r && r.history && typeof dramaState !== "undefined") dramaState.history = r.history;
          }
          renderContinueWatchingRail();
        } catch (err) {
          toast("移除失败：" + err.message);
        }
      });
      frag.appendChild(card);
    }
    rail.replaceChildren(frag);
  }

  // ---------------- Enhanced Danmaku Engine ----------------
  function clearDanmakuLayer() {
    const layer = $("#anime-dm-layer");
    if (layer) layer.replaceChildren();
    animeState.dmTrackBusyUntil.fill(0);
    animeState.dmTopBusyUntil.fill(0);
    animeState.dmBotBusyUntil.fill(0);
  }

  function syncDanmakuControlsUI() {
    const op = Math.round((animeState.dmOpacity || 0.85) * 100);
    const slider = $("#ap-dm-opacity");
    const opVal = $("#ap-dm-opacity-val");
    if (slider) slider.value = String(op);
    if (opVal) opVal.textContent = `${op}%`;
    $$("#ap-dm-size-group button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.dmSize) === animeState.dmSize);
    });
    $$("#ap-dm-area-group button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.dmArea) === animeState.dmArea);
    });
  }

  function spawnDanmakuItem(dm) {
    const layer = $("#anime-dm-layer");
    if (!layer || !animeState.dmEnabled) return;
    const now = performance.now();
    const h = layer.clientHeight || 300;
    const w = layer.clientWidth || 720;
    const fontSize = window.innerWidth <= 768 ? Math.max(12, animeState.dmSize - 4) : animeState.dmSize;
    const rowH = fontSize + 10;
    const areaRatio = Math.max(0.25, Math.min(1, (animeState.dmArea || 75) / 100));
    const maxScrollRows = Math.max(2, Math.min(16, Math.floor((h * areaRatio) / rowH)));

    const el = document.createElement("span");
    el.className = "anime-dm-item";
    el.textContent = dm.s;
    el.style.color = dm.c || "#ffffff";
    el.style.opacity = String(animeState.dmOpacity);
    el.style.fontSize = `${fontSize}px`;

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
      // Uniform speed relative to actual stage width across phone, desktop, and 72" TV
      const estWidth = Math.max(60, dm.s.length * fontSize * 0.96);
      const travel = Math.ceil(w + estWidth + 48);
      const speedPx = window.innerWidth <= 768 ? 96 : 128;
      const dur = Math.max(5.5, Math.min(13, travel / speedPx));
      animeState.dmTrackBusyUntil[track] = now + Math.max(950, (estWidth / speedPx) * 1000 + 260);
      el.classList.add("dm-scroll");
      el.style.top = `${8 + track * rowH}px`;
      el.style.setProperty("--dm-travel", `-${travel}px`);
      el.style.animationDuration = `${dur.toFixed(2)}s`;
      el.addEventListener("animationend", () => el.remove());
      layer.appendChild(el);
    }
  }

  function syncDanmakuTick(curTime) {
    if (!animeState.dmEnabled || !animeState.dmComments.length) return;
    if (Math.abs(curTime - animeState.dmLastTime) > 1.8) {
      clearDanmakuLayer();
      let lo = 0;
      let hi = animeState.dmComments.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (animeState.dmComments[mid].t < curTime - 0.3) lo = mid + 1;
        else hi = mid;
      }
      animeState.dmCursor = lo;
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
    } catch (_) {
      if (seq !== _animeDmSeq) return;
      if (st) st.textContent = "💬 弹幕加载失败";
    }
  }

  // ---------------- Player Overlays ----------------
  function hideAnimeStageOverlay() {
    const ov = $("#ap-stage-overlay");
    if (ov) { ov.classList.add("hidden"); ov.replaceChildren(); }
  }

  function showAnimeStageLoading(msg) {
    const ov = $("#ap-stage-overlay");
    if (!ov) return;
    ov.innerHTML = `<div class="drama-spinner" style="margin-bottom:10px;"></div><div>${escapeHtml(msg || "正在缓冲...")}</div>`;
    ov.classList.remove("hidden");
  }

  function showAnimeStageError(msg, onRetry) {
    const ov = $("#ap-stage-overlay");
    if (!ov) return;
    ov.replaceChildren();
    const txt = document.createElement("div");
    txt.textContent = msg;
    const actions = document.createElement("div");
    actions.className = "cinema-stage-overlay-actions";
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-xs btn-primary cinema-stage-retry-btn";
    retryBtn.textContent = "↻ 重试当前线路";
    retryBtn.addEventListener("click", () => { hideAnimeStageOverlay(); onRetry(); });
    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "btn btn-xs btn-soft cinema-stage-retry-btn";
    switchBtn.textContent = "⇄ 换源搜索";
    switchBtn.addEventListener("click", () => $("#btn-ap-switch-src")?.click());
    actions.appendChild(retryBtn);
    actions.appendChild(switchBtn);
    ov.appendChild(txt);
    ov.appendChild(actions);
    ov.classList.remove("hidden");
  }

  function hideAnimeNextOverlay() {
    const ov = $("#ap-next-overlay");
    if (ov) { ov.classList.add("hidden"); ov.replaceChildren(); }
  }

  let animePlayVersion = 0;
  function stopAnimePlayer() {
    animePlayVersion++;
    clearInterval(animeState.progressTimer);
    animeState.progressTimer = null;
    clearDanmakuLayer();
    hideAnimeStageOverlay();
    hideAnimeNextOverlay();
    if (animeState.hls) {
      try { animeState.hls.destroy(); } catch (_) {}
      animeState.hls = null;
    }
    const v = $("#anime-video");
    if (v) {
      v.onloadedmetadata = v.oncanplay = v.onerror = v.onpause = v.onplay = v.ontimeupdate = v.onended = null;
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch (_) {}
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
    if ($("#anime-dd-appid")) $("#anime-dd-appid").value = (animeState.config && animeState.config.dandan_appid) || "";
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
      const frag = document.createDocumentFragment();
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
        frag.appendChild(card);
      }
      box.replaceChildren(frag);
    } catch (e) {
      box.innerHTML = `<span class="muted-text" style="font-size:12px;">同步失败：${escapeHtml(e.message)}</span>`;
    }
  }

  function _isVodFav(sourceKey, vodId) {
    const uid = `${sourceKey}:${vodId}`;
    return (animeState.userdata.favorites || []).some((x) => `${x.source_key}:${x.vod_id}` === uid);
  }

  function _createVodCard(it, opts = {}) {
    const card = document.createElement("div");
    card.className = "anime-card";
    const cover = it.pic ? animeImgUrl(it.pic) : (opts.fallbackPic ? animeImgUrl(opts.fallbackPic) : "");
    const showFav = !!opts.showFav;
    const isFav = showFav && _isVodFav(it.source_key, it.vod_id);
    const prog = opts.showProgress ? cinemaFormatProgress(it.position, it.duration) : { pct: 0 };
    const tl = opts.badgeTL || it.source_name || it.source_key || "影视";
    const br = opts.badgeBR !== undefined ? opts.badgeBR : (it.remarks || "");
    const sub = opts.sub !== undefined ? opts.sub : ([it.type_name, it.year, it.area].filter(Boolean).join(" · ") || it.source_name || "");
    card.innerHTML = `
      <div class="anime-poster">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : (opts.emoji || "🎬")}
        <span class="cinema-card-play-overlay" aria-hidden="true">▶</span>
        ${tl ? `<span class="anime-badge-tl">${escapeHtml(tl)}</span>` : ""}
        ${showFav ? `<button type="button" class="cinema-card-fav-btn${isFav ? " is-fav" : ""}" aria-label="追番">${isFav ? "★" : "☆"}</button>` : ""}
        ${br ? `<span class="anime-badge-br">${escapeHtml(br)}</span>` : ""}
        ${prog.pct > 0 ? `<div class="cinema-card-progress"><span style="width:${prog.pct}%"></span></div>` : ""}
      </div>
      <div class="anime-card-body">
        <div class="anime-card-title" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
        <div class="anime-card-meta">${escapeHtml(sub)}</div>
      </div>
    `;
    const img = card.querySelector("img");
    if (img) cinemaAttachImgFade(img, opts.emoji || "🎬");
    const favBtn = card.querySelector(".cinema-card-fav-btn");
    if (favBtn) {
      favBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        try {
          const res = await api("/api/anime/favorite", {
            method: "POST",
            body: JSON.stringify({
              source_key: it.source_key,
              source_name: it.source_name,
              vod_id: it.vod_id,
              name: it.name,
              pic: it.pic,
              remarks: it.remarks,
              year: it.year,
            }),
          });
          animeState.userdata.favorites = res.favorites || [];
          favBtn.classList.toggle("is-fav", !!res.is_fav);
          favBtn.textContent = res.is_fav ? "★" : "☆";
          toast(res.is_fav ? "已加入追番列表" : "已取消追番");
        } catch (err) { toast("操作失败：" + err.message); }
      });
    }
    card.addEventListener("click", opts.onClick);
    return card;
  }

  async function openBgmSubjectView(bgmItem) {
    animeState.curBgmSubject = bgmItem;
    $("#anime-lobby-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.add("hidden");
    $("#anime-bgm-view")?.classList.remove("hidden");
    stopAnimePlayer();

    const posterUrl = bgmItem.pic ? animeImgUrl(bgmItem.pic) : "";
    if ($("#bgm-det-poster")) $("#bgm-det-poster").src = posterUrl;
    if ($("#bgm-hero-ambient")) $("#bgm-hero-ambient").style.backgroundImage = posterUrl ? `url("${posterUrl.replace(/"/g, "")}")` : "none";
    $("#bgm-det-title").textContent = bgmItem.name || "加载中...";
    $("#bgm-det-sub").textContent = [bgmItem.name_jp, bgmItem.date || bgmItem.air_date || bgmItem.info].filter(Boolean).join(" · ");
    $("#bgm-rank-pill").textContent = bgmItem.score ? `★ ${Number(bgmItem.score).toFixed(1)}${bgmItem.rank ? " · #" + bgmItem.rank : ""}` : "Bangumi";
    $("#bgm-det-tags").innerHTML = "";
    $("#bgm-det-summary").textContent = "正在加载 Bangumi 详细简介...";
    const matchBox = $("#bgm-matched-sources");
    cinemaRenderSkeletons(matchBox, 6);

    if (bgmItem.bgm_id) {
      api(`/api/anime/subject?id=${encodeURIComponent(bgmItem.bgm_id)}`).then((sub) => {
        if (!animeState.curBgmSubject || animeState.curBgmSubject.bgm_id !== bgmItem.bgm_id) return;
        if (sub.pic) {
          const p = animeImgUrl(sub.pic);
          $("#bgm-det-poster").src = p;
          if ($("#bgm-hero-ambient")) $("#bgm-hero-ambient").style.backgroundImage = `url("${p.replace(/"/g, "")}")`;
        }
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
        matchBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂未自动匹配到片源，可点右上角「🌐 多源影视库搜索」或「自定义关键词搜源」</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      for (const it of hits.slice(0, 18)) {
        frag.appendChild(_createVodCard(it, {
          fallbackPic: bgmItem.pic,
          showFav: true,
          sub: [it.year, it.type_name, it.ep_count ? it.ep_count + "集" : ""].filter(Boolean).join(" · "),
          onClick: () => openAnimeDetail(it.source_key, it.vod_id, it),
        }));
      }
      matchBox.replaceChildren(frag);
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

    cinemaRenderRecentSearches($("#anime-recent-searches"), (kw) => {
      if ($("#anime-search-input")) $("#anime-search-input").value = kw;
      runAnimeSearch(kw, $("#anime-source-select")?.value || "all");
    });

    $$("#anime-tabs .game-pill").forEach((b) => b.classList.toggle("active", b.dataset.atab === animeState.tab));
    wdBar?.classList.toggle("hidden", animeState.tab !== "calendar");
    tagBar?.classList.toggle("hidden", animeState.tab !== "browse");
    pager?.classList.toggle("hidden", !["latest", "browse"].includes(animeState.tab));

    if (animeState.tab === "trending") {
      if (!animeState.trendingItems.length) {
        cinemaRenderSkeletons(grid, 12);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const it of animeState.trendingItems) {
        frag.appendChild(_createVodCard(it, {
          emoji: "🔥",
          badgeTL: it.score ? `★ ${Number(it.score).toFixed(1)}` : "",
          badgeBR: it.rank ? `Rank #${it.rank}` : "热播",
          sub: it.info || it.name_jp || "",
          onClick: () => openBgmSubjectView(it),
        }));
      }
      grid.replaceChildren(frag);
      return;
    }

    if (animeState.tab === "calendar") {
      if (!animeState.calendarDays.length) {
        cinemaRenderSkeletons(grid, 12);
        return;
      }
      if (wdBar) {
        const wdFrag = document.createDocumentFragment();
        animeState.calendarDays.forEach((d, idx) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `game-pill${animeState.calendarDayIdx === idx ? " active" : ""}`;
          b.textContent = `${d.weekday} (${(d.items || []).length})`;
          b.addEventListener("click", () => { animeState.calendarDayIdx = idx; renderAnimeGrid(); });
          wdFrag.appendChild(b);
        });
        wdBar.replaceChildren(wdFrag);
      }
      const dayItems = (animeState.calendarDays[animeState.calendarDayIdx] && animeState.calendarDays[animeState.calendarDayIdx].items) || [];
      const frag = document.createDocumentFragment();
      for (const it of dayItems) {
        frag.appendChild(_createVodCard(it, {
          emoji: "🌸",
          badgeTL: it.score ? `★ ${Number(it.score).toFixed(1)}` : "",
          badgeBR: "查看与选源",
          sub: it.air_date || it.name_jp || "",
          onClick: () => openBgmSubjectView(it),
        }));
      }
      grid.replaceChildren(frag);
      return;
    }

    if (animeState.tab === "browse") {
      if (tagBar) {
        const tgFrag = document.createDocumentFragment();
        for (const t of BGM_TAGS) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `game-pill${animeState.browseTag === t ? " active" : ""}`;
          b.textContent = t;
          b.addEventListener("click", () => {
            animeState.browseTag = t;
            loadAnimeBrowse(1);
          });
          tgFrag.appendChild(b);
        }
        tagBar.replaceChildren(tgFrag);
      }
      if (!animeState.browseItems.length) {
        cinemaRenderSkeletons(grid, 12);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const it of animeState.browseItems) {
        frag.appendChild(_createVodCard(it, {
          emoji: "🏆",
          badgeTL: it.score ? `★ ${Number(it.score).toFixed(1)}` : "",
          badgeBR: it.rank ? `#${it.rank}` : "",
          sub: [it.date].concat((it.tags || []).slice(0, 2)).filter(Boolean).join(" · "),
          onClick: () => openBgmSubjectView(it),
        }));
      }
      grid.replaceChildren(frag);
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

    const frag = document.createDocumentFragment();
    const isHist = animeState.tab === "history";
    for (const it of items) {
      const prog = isHist ? cinemaFormatProgress(it.position, it.duration) : { text: "" };
      frag.appendChild(_createVodCard(it, {
        showFav: true,
        showProgress: isHist,
        sub: isHist
          ? [`看到 ${it.ep_title || "第" + (Number(it.ep_index || 0) + 1) + "集"}`, prog.text].filter(Boolean).join(" · ")
          : ([it.type_name, it.year, it.area].filter(Boolean).join(" · ") || it.source_name || ""),
        onClick: () => openAnimeDetail(it.source_key, it.vod_id, it),
      }));
    }
    grid.replaceChildren(frag);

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
    if (animeState.trendingItems.length && !force) {
      renderCinemaHero(animeState.trendingItems);
      renderAnimeGrid();
      return;
    }
    cinemaRenderSkeletons($("#anime-grid"), 12);
    try {
      const data = await api("/api/anime/trending");
      animeState.trendingItems = data.items || [];
      renderCinemaHero(animeState.trendingItems);
      renderAnimeGrid();
    } catch (_) {
      animeState.tab = "latest";
      loadAnimeHome(true);
    }
  }

  async function loadAnimeBrowse(page = 1) {
    animeState.browsePage = Math.max(1, page);
    cinemaRenderSkeletons($("#anime-grid"), 12);
    try {
      const data = await api(`/api/anime/browse?tag=${encodeURIComponent(animeState.browseTag)}&sort=${encodeURIComponent(animeState.browseSort)}&page=${animeState.browsePage}`);
      animeState.browseItems = data.items || [];
      animeState.browsePage = data.page || animeState.browsePage;
      animeState.browsePageCount = data.pagecount || 1;
      renderAnimeGrid();
    } catch (e) {
      const grid = $("#anime-grid");
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function loadAnimeHome(force = false) {
    if (animeState.loaded && !force) {
      renderContinueWatchingRail();
      if (animeState.tab === "trending" && !animeState.trendingItems.length) loadAnimeTrending(false);
      else {
        if (animeState.trendingItems.length) renderCinemaHero(animeState.trendingItems);
        renderAnimeGrid();
      }
      return;
    }
    if (!animeState.trendingItems.length && !animeState.latestItems.length) {
      cinemaRenderSkeletons($("#anime-grid"), 12);
    }
    try {
      const data = await api(`/api/anime/home?source=${encodeURIComponent(animeState.latestSource)}&page=${animeState.latestPage}`);
      animeState.sources = data.sources || [];
      animeState.userdata = data.userdata || { favorites: [], history: [] };
      if (data.config) {
        animeState.config = data.config;
        animeState.dmEnabled = data.config.danmaku_enabled !== false && loadCinemaPrefs().dmEnabled !== false;
        syncDanmakuToggleBtn();
        syncDanmakuControlsUI();
      }
      const lt = data.latest || {};
      animeState.latestItems = lt.items || [];
      animeState.latestPage = lt.page || 1;
      animeState.latestPageCount = lt.pagecount || 1;
      if (Array.isArray(data.trending) && data.trending.length) {
        animeState.trendingItems = data.trending;
      }
      if (Array.isArray(data.drama_history) && typeof dramaState !== "undefined") {
        dramaState.history = data.drama_history;
      }
      if (Array.isArray(data.source_history) && typeof srcHub !== "undefined") {
        srcHub.history = data.source_history;
      }
      if (typeof data.favorites_count === "number") {
        _updateHubFavBadge(data.favorites_count);
      }
      animeState.loaded = true;
      renderAnimeSourcesUI();
      renderCinemaHero(animeState.trendingItems);
      renderContinueWatchingRail();
      if (animeState.tab === "trending" && !animeState.trendingItems.length) {
        await loadAnimeTrending(force);
      } else {
        renderAnimeGrid();
      }
      // Silent idle prefetch for daily calendar
      if (!animeState.calendarDays.length) {
        setTimeout(() => {
          if (!animeState.calendarDays.length) {
            api("/api/anime/calendar").then((cd) => {
              if (cd && Array.isArray(cd.days)) animeState.calendarDays = cd.days;
            }).catch(() => {});
          }
        }, 1200);
      }
    } catch (e) {
      const grid = $("#anime-grid");
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function loadAnimeLatest(page = 1) {
    animeState.latestPage = Math.max(1, page);
    cinemaRenderSkeletons($("#anime-grid"), 12);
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
    cinemaRenderSkeletons($("#anime-grid"), 12);
    try {
      const data = await api("/api/anime/calendar");
      animeState.calendarDays = data.days || [];
      renderAnimeGrid();
    } catch (e) {
      const grid = $("#anime-grid");
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">获取新番表失败：${escapeHtml(e.message)}</div>`;
    }
  }

  async function runAnimeSearch(kw, srcKey = "all") {
    const q = (kw || "").trim();
    if (!q) return;
    cinemaAddRecentSearch(q);
    animeState.tab = "search";
    animeState.searchKw = q;
    $("#anime-bgm-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.add("hidden");
    $("#anime-lobby-view")?.classList.remove("hidden");
    stopAnimePlayer();
    cinemaRenderSkeletons($("#anime-grid"), 12);
    try {
      const data = await api(`/api/anime/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(srcKey)}`);
      animeState.searchItems = data.items || [];
      renderAnimeGrid();
    } catch (e) {
      const grid = $("#anime-grid");
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">搜索失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function syncAnimeFavBtn() {
    const btn = $("#btn-ap-fav");
    const d = animeState.curDetail;
    if (!btn || !d) return;
    const isFav = _isVodFav(d.source_key, d.vod_id);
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

  function _resolveAnimeEpCached(rawUrl) {
    const hit = animeState.resolveCache.get(rawUrl);
    if (hit && Date.now() - hit.ts < 8 * 60 * 1000) return Promise.resolve(hit.data);
    return api(`/api/anime/resolve?url=${encodeURIComponent(rawUrl)}`).then((rr) => {
      animeState.resolveCache.set(rawUrl, { ts: Date.now(), data: rr });
      if (animeState.resolveCache.size > 32) {
        animeState.resolveCache.delete(animeState.resolveCache.keys().next().value);
      }
      return rr;
    });
  }

  function _prefetchNextAnimeEp(line, curIdx) {
    if (!line || !line.episodes || curIdx + 1 >= line.episodes.length) return;
    const nextEp = line.episodes[curIdx + 1];
    if (!nextEp || !nextEp.url) return;
    const low = nextEp.url.toLowerCase();
    if (nextEp.need_resolve || (!low.includes(".m3u8") && !low.includes(".mp4"))) {
      _resolveAnimeEpCached(nextEp.url).catch(() => {});
    }
  }

  function _tryFailoverAnimeLine(d, curLineIdx, epIdx, resumeSec) {
    if (!d || !d.lines || d.lines.length <= 1) return false;
    animeState.triedLines.add(curLineIdx);
    for (let i = 0; i < d.lines.length; i++) {
      if (!animeState.triedLines.has(i) && d.lines[i].episodes && d.lines[i].episodes.length) {
        toast(`当前线路异常，自动切换至「${d.lines[i].name}」...`);
        playAnimeEpisode(i, Math.min(epIdx, d.lines[i].episodes.length - 1), resumeSec, true);
        return true;
      }
    }
    return false;
  }

  function _updateAnimeNextOverlay(eps, li, ei) {
    const v = $("#anime-video");
    const ov = $("#ap-next-overlay");
    if (!v || !ov) return;
    const autoOn = !$("#ap-autonext") || $("#ap-autonext").checked;
    const hasNext = ei + 1 < eps.length;
    const rem = Number.isFinite(v.duration) ? v.duration - v.currentTime : 999;
    if (autoOn && hasNext && !animeState.nextPromptCancelled && v.duration > 30 && rem > 0 && rem <= 12) {
      const nextEp = eps[ei + 1];
      const label = (nextEp && nextEp.title) || `第 ${ei + 2} 集`;
      ov.replaceChildren();
      const txt = document.createElement("span");
      txt.className = "cinema-next-overlay-txt";
      txt.innerHTML = `即将连播 <strong>${escapeHtml(label)}</strong> · ${Math.ceil(rem)}s`;
      const goBtn = document.createElement("button");
      goBtn.type = "button";
      goBtn.className = "btn btn-xs btn-primary";
      goBtn.textContent = "立即播放";
      goBtn.addEventListener("click", () => playAnimeEpisode(li, ei + 1, 0));
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn btn-xs btn-soft";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => { animeState.nextPromptCancelled = true; hideAnimeNextOverlay(); });
      ov.appendChild(txt);
      ov.appendChild(goBtn);
      ov.appendChild(cancelBtn);
      ov.classList.remove("hidden");
    } else if (rem > 14 || !hasNext) {
      hideAnimeNextOverlay();
    }
  }

  async function playAnimeEpisode(lineIdx, epIdx, resumeSec = 0, isFailover = false) {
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
    if (!isFailover) animeState.triedLines = new Set([li]);
    animeState.curLineIdx = li;
    animeState.curEpIdx = ei;
    animeState.nextPromptCancelled = false;
    const dispPos = animeState.epReversed ? (eps.length - 1 - ei) : ei;
    animeState.epRangeStart = Math.floor(dispPos / 40) * 40;
    const ep = eps[ei];

    $("#ap-now-ep").textContent = `正在加载：${ep.title} (${line.name})`;
    renderAnimeLinesAndEpisodes();
    if ($("#btn-ap-prev")) $("#btn-ap-prev").disabled = ei <= 0;
    if ($("#btn-ap-next")) $("#btn-ap-next").disabled = ei >= eps.length - 1;

    stopAnimePlayer();
    showAnimeStageLoading(`正在解析 ${ep.title} ...`);
    const playVersion = animePlayVersion;
    let mediaUrl = ep.url;
    let playMode = "direct";
    if (ep.need_resolve || (!mediaUrl.toLowerCase().includes(".m3u8") && !mediaUrl.toLowerCase().includes(".mp4"))) {
      try {
        const rr = await _resolveAnimeEpCached(ep.url);
        mediaUrl = rr.url;
        playMode = rr.mode || "direct";
      } catch (err) {
        if (playVersion !== animePlayVersion) return;
        if (_tryFailoverAnimeLine(d, li, ei, resumeSec)) return;
        $("#ap-now-ep").textContent = "解析失败，请切换线路或换源搜索";
        showAnimeStageError(err.message || "未能解析视频地址", () => playAnimeEpisode(li, ei, resumeSec));
        return;
      }
    }

    if (playVersion !== animePlayVersion) return;
    $("#ap-now-ep").textContent = `正在播放：${ep.title} (${line.name}${playMode === "iframe" ? " · 网页播放器" : ""})`;
    const epNumMatch = String(ep.title || "").match(/(\d+)/);
    const epNum = epNumMatch ? parseInt(epNumMatch[1], 10) : (ei + 1);
    const video = $("#anime-video");
    const ifr = $("#anime-iframe");
    if (playMode === "iframe" && ifr) {
      hideAnimeStageOverlay();
      video?.classList.add("hidden");
      ifr.classList.remove("hidden");
      ifr.src = mediaUrl;
      if ($("#ap-dm-status")) $("#ap-dm-status").textContent = "💬 网页内嵌播放模式（切直链源可开实时弹幕）";
      _prefetchNextAnimeEp(line, ei);
      return;
    }

    loadDanmakuForEpisode(d.name, epNum);
    if (!video) return;
    const streamUrl = `/api/anime/stream?url=${encodeURIComponent(mediaUrl)}`;
    const speed = Number(($("#ap-speed") && $("#ap-speed").value) || loadCinemaPrefs().speed || 1);

    const onReady = () => {
      if (playVersion !== animePlayVersion) return;
      hideAnimeStageOverlay();
      video.playbackRate = speed;
      if (resumeSec > 5 && (!Number.isFinite(video.duration) || resumeSec < video.duration - 10)) {
        try { video.currentTime = resumeSec; } catch (_) {}
      }
      video.play().catch(() => {});
      _prefetchNextAnimeEp(line, ei);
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
        if (errData && errData.fatal && playVersion === animePlayVersion) {
          if (_tryFailoverAnimeLine(d, li, ei, video.currentTime || resumeSec)) return;
          showAnimeStageError("当前线路加载异常，可重试或换源搜索", () => playAnimeEpisode(li, ei, video.currentTime || resumeSec));
        }
      });
    } else {
      video.src = streamUrl;
      video.onloadedmetadata = onReady;
      video.oncanplay = () => { if (playVersion === animePlayVersion) hideAnimeStageOverlay(); };
      video.onerror = () => {
        if (playVersion !== animePlayVersion) return;
        if (_tryFailoverAnimeLine(d, li, ei, video.currentTime || resumeSec)) return;
        showAnimeStageError("视频无法起播，可重试或换源搜索", () => playAnimeEpisode(li, ei, resumeSec));
      };
    }

    const dmLayer = $("#anime-dm-layer");
    video.onpause = () => { dmLayer?.classList.add("paused"); saveProg(); };
    video.onplay = () => dmLayer?.classList.remove("paused");
    video.ontimeupdate = () => {
      syncDanmakuTick(video.currentTime || 0);
      _updateAnimeNextOverlay(eps, li, ei);
    };
    video.onended = () => {
      hideAnimeNextOverlay();
      const autoOn = !$("#ap-autonext") || $("#ap-autonext").checked;
      if (autoOn && !animeState.nextPromptCancelled && animeState.curEpIdx + 1 < eps.length) {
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
        if (res && res.history) {
          animeState.userdata.history = res.history;
          renderContinueWatchingRail();
        }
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
    const rangesBox = $("#ap-ep-ranges");
    const epsBox = $("#ap-episodes");
    if (!d || !linesBox || !epsBox) return;

    const lineFrag = document.createDocumentFragment();
    (d.lines || []).forEach((ln, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `game-pill${idx === animeState.curLineIdx ? " active" : ""}`;
      b.textContent = `${ln.is_m3u8 ? "⚡ " : ""}${ln.name} (${ln.episodes.length}集)`;
      b.addEventListener("click", () => {
        animeState.curLineIdx = idx;
        animeState.epRangeStart = 0;
        renderAnimeLinesAndEpisodes();
        playAnimeEpisode(idx, Math.min(animeState.curEpIdx, ln.episodes.length - 1), 0);
      });
      lineFrag.appendChild(b);
    });
    linesBox.replaceChildren(lineFrag);

    const sortBtn = $("#btn-ap-ep-sort");
    if (sortBtn) sortBtn.textContent = animeState.epReversed ? "⇅ 倒序" : "⇅ 正序";

    const curLine = (d.lines || [])[animeState.curLineIdx];
    const eps = curLine ? curLine.episodes : [];
    const chunk = 40;
    const totalChunks = Math.max(1, Math.ceil(eps.length / chunk));
    if (animeState.epRangeStart >= eps.length) animeState.epRangeStart = 0;

    if (rangesBox) {
      if (totalChunks > 1) {
        rangesBox.innerHTML = Array.from({ length: totalChunks }, (_, ci) => {
          const a = ci * chunk;
          const b = Math.min(eps.length, a + chunk);
          return `<button type="button" class="cinema-ep-range-btn ${animeState.epRangeStart === a ? "active" : ""}" data-ar="${a}">${a + 1}-${b}</button>`;
        }).join("");
        rangesBox.querySelectorAll("[data-ar]").forEach((btn) => {
          btn.addEventListener("click", () => {
            animeState.epRangeStart = Number(btn.dataset.ar || 0);
            renderAnimeLinesAndEpisodes();
          });
        });
      } else {
        rangesBox.replaceChildren();
      }
    }

    const indexed = eps.map((ep, idx) => ({ ep, idx }));
    if (animeState.epReversed) indexed.reverse();
    const slice = indexed.slice(animeState.epRangeStart, animeState.epRangeStart + chunk);
    const epFrag = document.createDocumentFragment();
    slice.forEach(({ ep, idx }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `anime-ep-btn${idx === animeState.curEpIdx ? " active" : ""}`;
      b.textContent = ep.title;
      b.title = ep.title;
      b.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, idx, 0));
      epFrag.appendChild(b);
    });
    epsBox.replaceChildren(epFrag);
  }

  let _animeDetailSeq = 0;
  async function openAnimeDetail(sourceKey, vodId, hintItem = null) {
    const seq = ++_animeDetailSeq;
    $("#anime-lobby-view")?.classList.add("hidden");
    $("#anime-bgm-view")?.classList.add("hidden");
    $("#anime-player-view")?.classList.remove("hidden");
    $("#ap-title").textContent = (hintItem && hintItem.name) || "正在加载详情...";
    $("#ap-source-badge").textContent = (hintItem && hintItem.source_name) || sourceKey;
    $("#ap-now-ep").textContent = "正在解析播放线路...";
    $("#ap-lines").replaceChildren();
    $("#ap-episodes").replaceChildren();
    $("#ap-ep-ranges")?.replaceChildren();
    $("#ap-desc").textContent = "";
    const amb = $("#ap-ambient");
    if (amb) {
      const hintPic = hintItem && hintItem.pic ? animeImgUrl(hintItem.pic) : "";
      amb.style.backgroundImage = hintPic ? `url("${hintPic.replace(/"/g, "")}")` : "none";
    }
    showAnimeStageLoading("正在拉取线路与剧集信息...");
    try {
      const detail = await api(`/api/anime/detail?source=${encodeURIComponent(sourceKey)}&id=${encodeURIComponent(vodId)}`);
      if (seq !== _animeDetailSeq) return;
      animeState.curDetail = detail;
      $("#ap-title").textContent = detail.name;
      $("#ap-source-badge").textContent = detail.source_name || sourceKey;
      $("#ap-desc").textContent = [detail.year, detail.area, detail.type_name, detail.content].filter(Boolean).join(" · ");
      if (amb && detail.pic) {
        amb.style.backgroundImage = `url("${animeImgUrl(detail.pic).replace(/"/g, "")}")`;
      }
      syncAnimeFavBtn();
      syncDanmakuToggleBtn();
      syncDanmakuControlsUI();

      const uid = `${detail.source_key}:${detail.vod_id}`;
      const hist = (animeState.userdata.history || []).find((x) => `${x.source_key}:${x.vod_id}` === uid);
      animeState.curLineIdx = hist ? Math.min(hist.line_index || 0, Math.max(0, (detail.lines || []).length - 1)) : 0;
      animeState.curEpIdx = hist ? (hist.ep_index || 0) : 0;
      const resumeSec = hist ? Number(hist.position || 0) : 0;
      if (resumeSec > 5) toast(`已续播上次进度：${cinemaFormatSec(resumeSec)}`);

      renderAnimeLinesAndEpisodes();
      if ((detail.lines || []).length) {
        playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx, resumeSec);
      } else {
        $("#ap-now-ep").textContent = "该源暂未解析到可播线路，请点击右上角「⇄ 换源搜索」";
        showAnimeStageError("该源暂未解析到可播线路", () => openAnimeDetail(sourceKey, vodId, hintItem));
      }
    } catch (e) {
      if (seq !== _animeDetailSeq) return;
      $("#ap-now-ep").textContent = `加载详情失败：${e.message}`;
      showAnimeStageError(`加载详情失败：${e.message}`, () => openAnimeDetail(sourceKey, vodId, hintItem));
    }
  }

  // Allow mouse dragging on horizontal chip rows while preserving native touch scrolling.
  $$(".drama-chip-row").forEach((row) => {
    let dragged = false;
    row.addEventListener("pointerdown", (down) => {
      if (down.pointerType !== "mouse" || down.button !== 0 || row.scrollWidth <= row.clientWidth) return;
      const startScroll = row.scrollLeft;
      const controller = new AbortController();
      const options = { signal: controller.signal };
      dragged = false;
      const finish = () => {
        controller.abort();
        row.classList.remove("is-dragging");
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
      if (touch && touch.mode === "hold") video.playbackRate = touch.previousRate;
      touch = null;
      hint.textContent = "";
    }

    video.addEventListener("touchstart", (event) => {
      reset();
      if (event.touches.length !== 1 || !video.readyState) return;
      const finger = event.touches[0];
      const rect = video.getBoundingClientRect();
      if (finger.clientY >= rect.bottom - 48) return;
      touch = {
        x: finger.clientX, y: finger.clientY, width: rect.width,
        startTime: video.currentTime, mode: "pending",
      };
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
    video.addEventListener("pause", () => { if (touch && touch.mode === "hold") reset(); });
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });
  }

  $$("#anime-video, #src-video, #drama-video, #iptv-video").forEach(bindVideoTouchGestures);
  cinemaAttachDoubleTap($("#anime-video"), $("#ap-osd"));

  // Unified Desktop Player Hotkeys (Anime + Multi-Source)
  cinemaBindPlayerHotkeys(() => {
    if (state.activePage !== "anime") return null;
    if (mediaHubMode === "vod" && !$("#anime-player-view")?.classList.contains("hidden")) {
      return {
        video: $("#anime-video"),
        osd: $("#ap-osd"),
        onFullscreen: () => $("#btn-ap-fullscreen")?.click(),
        onDanmaku: () => $("#btn-ap-dm-toggle")?.click(),
        onNext: () => $("#btn-ap-next")?.click(),
        onPrev: () => $("#btn-ap-prev")?.click(),
        onSkipIntro: () => $("#btn-ap-skip-intro")?.click(),
        onExit: () => $("#btn-anime-back")?.click(),
      };
    }
    if (mediaHubMode === "sources" && !$("#src-player-view")?.classList.contains("hidden")) {
      return {
        video: $("#src-video"),
        osd: $("#sp-osd"),
        onFullscreen: () => $("#btn-sp-fullscreen")?.click(),
        onNext: () => $("#btn-sp-next")?.click(),
        onPrev: () => $("#btn-sp-prev")?.click(),
        onSkipIntro: () => $("#btn-sp-skip-intro")?.click(),
        onExit: () => $("#btn-src-back")?.click(),
      };
    }
    return null;
  });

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
    if (mode !== "vod") { stopAnimePlayer(); _stopHeroTimer(); }
    if (mode !== "drama") stopDramaPlayer();
    if (mode !== "sources") stopSourcesPlayer();
    if (mode === "live") {
      const card = $("#page-iptv > .surface-card");
      if (card) liveSlot.appendChild(card);
      loadIptv(false, (liveFavorite && liveFavorite.source) || "", liveFavorite && liveFavorite.id);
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
    sources: ["🌐 多源影视库", "/api/sources/favorites"],
    vod: ["🎬 动漫与影视", "/api/anime/favorite"],
    drama: ["🎞️ 短剧剧场", "/api/drama/favorite"],
    live: ["📺 电视直播", "/api/iptv/favorites"],
  };

  async function loadMediaFavorites() {
    const seq = ++favoriteViewSeq;
    const box = $("#media-favorites-list");
    cinemaRenderSkeletons(box, 6);
    try {
      const data = await api("/api/media/favorites");
      if (seq !== favoriteViewSeq) return;
      const vodList = data.vod || [];
      const srcList = data.sources || [];
      const drList = data.drama || [];
      const liveList = data.live || [];
      animeState.userdata.favorites = vodList;
      if (typeof dramaState !== "undefined") dramaState.favorites = drList;
      _updateHubFavBadge(vodList.length + srcList.length + drList.length + liveList.length);

      const frag = document.createDocumentFragment();
      for (const [mode, [label, endpoint]] of Object.entries(favoriteGroups)) {
        const items = data[mode] || [];
        if (!items.length) continue;
        const section = document.createElement("section");
        section.className = "favorite-section";
        section.innerHTML = `<h3>${label} · ${items.length}</h3><div class="${mode === "live" ? "favorite-grid" : "fav-poster-grid"}"></div>`;
        const grid = section.lastElementChild;

        for (const item of items) {
          const title = item.title || item.name;
          const sub = item.source_name || item.source_label || "";
          const cover = mode === "sources" ? srcCoverUrl(item.cover, item.source)
            : mode === "vod" ? animeImgUrl(item.pic) : (item.cover || item.logo || "");

          if (mode === "live") {
            const row = document.createElement("div");
            row.className = "favorite-row";
            row.innerHTML = `<button type="button" class="favorite-open">
              <span class="favorite-cover" aria-hidden="true">${cover ? `<img loading="lazy" referrerpolicy="no-referrer" alt="" src="${escapeHtml(cover)}">` : "📺"}</span>
              <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(sub)}</small></span></button>
              <button type="button" class="btn ghost sm" aria-label="移出收藏：${escapeHtml(title)}">移出</button>`;
            const img = row.querySelector("img");
            if (img) img.onerror = () => { img.parentElement.textContent = "📺"; };
            row.firstElementChild.onclick = () => setMediaHubMode("live", item);
            const remove = row.lastElementChild;
            remove.onclick = async () => {
              remove.disabled = true;
              try {
                await api(endpoint, { method: "POST", body: JSON.stringify(Object.assign({}, item, { favorite: false })) });
                if (mediaHubMode === "favorites") await loadMediaFavorites();
              } catch (err) { toast(err.message); remove.disabled = false; }
            };
            grid.appendChild(row);
          } else {
            const card = document.createElement("div");
            card.className = "fav-poster-card";
            card.innerHTML =
              `<div class="fav-poster-wrap">` +
                (cover ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="${escapeHtml(cover)}" />` : "🎬") +
                `<span class="cinema-card-play-overlay" aria-hidden="true">▶</span>` +
                (sub ? `<span class="anime-badge-tl">${escapeHtml(sub)}</span>` : "") +
                `<button type="button" class="fav-remove-btn" aria-label="移出收藏：${escapeHtml(title)}" title="移出收藏">✕</button>` +
              `</div>` +
              `<div class="fav-poster-body">` +
                `<div class="fav-poster-title">${escapeHtml(title)}</div>` +
                `<div class="fav-poster-sub">${escapeHtml(sub)}</div>` +
              `</div>`;
            const img = card.querySelector("img");
            if (img) cinemaAttachImgFade(img, "🎬");
            card.addEventListener("click", () => {
              setMediaHubMode(mode);
              if (mode === "sources") openSourceDetail(item.source, item.sourceId, item);
              if (mode === "vod") openAnimeDetail(item.source_key, item.vod_id, item);
              if (mode === "drama") openDramaSeries(item.id, { fallbackCard: item });
            });
            const remBtn = card.querySelector(".fav-remove-btn");
            remBtn.addEventListener("click", async (ev) => {
              ev.stopPropagation();
              remBtn.disabled = true;
              try {
                await api(endpoint, { method: "POST", body: JSON.stringify(Object.assign({}, item, { favorite: false })) });
                if (mediaHubMode === "favorites") await loadMediaFavorites();
              } catch (err) { toast(err.message); remBtn.disabled = false; }
            });
            grid.appendChild(card);
          }
        }
        frag.appendChild(section);
      }
      box.replaceChildren(frag);
      if (!box.childElementCount) {
        box.innerHTML = `<div class="empty-state" style="padding:42px 16px;">还没有收藏。在影片上点「☆ 收藏」，或在播放页追番、追剧、收藏频道。</div>`;
      }
    } catch (err) {
      if (seq === favoriteViewSeq) box.textContent = `读取收藏失败：${err.message}。点击「收藏夹」重试。`;
    }
  }

  // Hero events
  $("#cinema-hero")?.addEventListener("mouseenter", () => { animeState.heroHover = true; });
  $("#cinema-hero")?.addEventListener("mouseleave", () => { animeState.heroHover = false; });
  $("#btn-hero-prev")?.addEventListener("click", () => { _paintHeroSlide(animeState.heroIdx - 1); _startHeroTimer(); });
  $("#btn-hero-next")?.addEventListener("click", () => { _paintHeroSlide(animeState.heroIdx + 1); _startHeroTimer(); });
  $("#btn-hero-play")?.addEventListener("click", () => {
    const it = animeState.heroItems[animeState.heroIdx];
    if (it) openBgmSubjectView(it);
  });
  $("#btn-hero-sources")?.addEventListener("click", () => {
    const it = animeState.heroItems[animeState.heroIdx];
    if (it && typeof searchInSourcesHub === "function") searchInSourcesHub(it.name);
  });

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
    const file = e.target.files && e.target.files[0];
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
      const frag = document.createDocumentFragment();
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
        frag.appendChild(card);
      }
      box.replaceChildren(frag);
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
  $("#btn-bgm-cross-src")?.addEventListener("click", () => {
    const kw = (animeState.curBgmSubject && animeState.curBgmSubject.name) || "";
    if (kw && typeof searchInSourcesHub === "function") searchInSourcesHub(kw);
  });
  $("#btn-bgm-manual-search")?.addEventListener("click", () => {
    const def = (animeState.curBgmSubject && animeState.curBgmSubject.name) || "";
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
    renderContinueWatchingRail();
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
    const name = (animeState.curDetail && animeState.curDetail.name) || "";
    if (!name) return;
    if ($("#anime-search-input")) $("#anime-search-input").value = name;
    runAnimeSearch(name, "all");
  });
  $("#btn-ap-dm-toggle")?.addEventListener("click", () => {
    animeState.dmEnabled = !animeState.dmEnabled;
    saveCinemaPrefs({ dmEnabled: animeState.dmEnabled });
    syncDanmakuToggleBtn();
    cinemaShowOsd($("#ap-osd"), animeState.dmEnabled ? "💬 弹幕已开启" : "💬 弹幕已关闭");
    api("/api/anime/config", { method: "POST", body: JSON.stringify({ danmaku_enabled: animeState.dmEnabled }) }).catch(() => {});
  });
  $("#btn-ap-dm-opts")?.addEventListener("click", (e) => {
    e.stopPropagation();
    $("#ap-dm-popover")?.classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    const pop = $("#ap-dm-popover");
    if (!pop || pop.classList.contains("hidden")) return;
    if (!e.target.closest(".cinema-dm-anchor")) pop.classList.add("hidden");
  });
  $("#ap-dm-opacity")?.addEventListener("input", (e) => {
    const pct = Math.max(20, Math.min(100, Number(e.target.value) || 85));
    animeState.dmOpacity = pct / 100;
    if ($("#ap-dm-opacity-val")) $("#ap-dm-opacity-val").textContent = `${pct}%`;
    saveCinemaPrefs({ dmOpacity: animeState.dmOpacity });
    $$("#anime-dm-layer .anime-dm-item").forEach((el) => { el.style.opacity = String(animeState.dmOpacity); });
  });
  $$("#ap-dm-size-group button").forEach((btn) => {
    btn.addEventListener("click", () => {
      animeState.dmSize = Number(btn.dataset.dmSize) || 18;
      saveCinemaPrefs({ dmSize: animeState.dmSize });
      syncDanmakuControlsUI();
    });
  });
  $$("#ap-dm-area-group button").forEach((btn) => {
    btn.addEventListener("click", () => {
      animeState.dmArea = Number(btn.dataset.dmArea) || 75;
      saveCinemaPrefs({ dmArea: animeState.dmArea });
      syncDanmakuControlsUI();
    });
  });
  $("#btn-ap-dm-search")?.addEventListener("click", () => {
    const def = (animeState.curDetail && animeState.curDetail.name) || "";
    const kw = prompt("输入番剧名称重新匹配弹幕：", def);
    if (!kw || !kw.trim()) return;
    loadDanmakuForEpisode(kw.trim(), animeState.curEpIdx + 1);
  });
  $("#btn-ap-skip-intro")?.addEventListener("click", () => {
    const v = $("#anime-video");
    if (!v || !v.readyState) return;
    const cap = Number.isFinite(v.duration) ? v.duration - 2 : v.currentTime + 85;
    v.currentTime = Math.min(cap, v.currentTime + 85);
    cinemaShowOsd($("#ap-osd"), `跳过片头 +85s · ${cinemaFormatSec(v.currentTime)}`);
  });
  $("#btn-ap-ep-sort")?.addEventListener("click", () => {
    animeState.epReversed = !animeState.epReversed;
    animeState.epRangeStart = 0;
    renderAnimeLinesAndEpisodes();
  });
  $("#btn-ap-prev")?.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx - 1, 0));
  $("#btn-ap-next")?.addEventListener("click", () => playAnimeEpisode(animeState.curLineIdx, animeState.curEpIdx + 1, 0));
  $("#ap-speed")?.addEventListener("change", (e) => {
    const val = Number(e.target.value) || 1;
    saveCinemaPrefs({ speed: val });
    const v = $("#anime-video");
    if (v) v.playbackRate = val;
    cinemaShowOsd($("#ap-osd"), `倍速 ${val}x`);
  });
  $("#ap-autonext")?.addEventListener("change", (e) => {
    saveCinemaPrefs({ autonext: !!e.target.checked });
  });
  if ($("#ap-speed") && _initCinemaPrefs.speed) $("#ap-speed").value = String(_initCinemaPrefs.speed);
  if ($("#ap-autonext")) $("#ap-autonext").checked = _initCinemaPrefs.autonext !== false;
  syncDanmakuControlsUI();
