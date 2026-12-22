  // ================= Multi-Source Media Hub (影视中心多源库 · 2.0) =================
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
    history: [],
    detail: null,
    fallbackCard: null,
    epIdx: -1,
    epRangeStart: 0,
    epReversed: false,
    variants: [],
    varIdx: 0,
    hls: null,
    playSeq: 0,
    lastSaveTs: 0,
    nextPromptCancelled: false,
    pendingResumeSec: 0,
    categoriesCache: new Map(),
    catalogCache: new Map(),
    resolveCache: new Map(),
  };

  const SRC_PROXY_COVER_IDS = new Set([
    "ikanbot", "hanime1", "missav", "huangguoai", "huangguo-video",
    "jinguoduanju", "huangju", "dsd", "yeguo", "heitao", "beabox", "sorani",
  ]);
  const SRC_CATALOG_TTL = 2 * 60 * 1000;

  function destroySourcesHls() {
    if (srcHub.hls) {
      try { srcHub.hls.destroy(); } catch (_) {}
      srcHub.hls = null;
    }
  }

  function hideSrcStageOverlay() {
    const ov = $("#sp-stage-overlay");
    if (ov) { ov.classList.add("hidden"); ov.replaceChildren(); }
  }

  function showSrcStageError(msg, onRetry) {
    const ov = $("#sp-stage-overlay");
    if (!ov) return;
    ov.replaceChildren();
    const txt = document.createElement("div");
    txt.textContent = msg;
    const actions = document.createElement("div");
    actions.className = "cinema-stage-overlay-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-xs btn-primary cinema-stage-retry-btn";
    btn.textContent = "↻ 重试当前集";
    btn.addEventListener("click", () => { hideSrcStageOverlay(); onRetry(); });
    actions.appendChild(btn);
    ov.appendChild(txt);
    ov.appendChild(actions);
    ov.classList.remove("hidden");
  }

  function hideSrcNextOverlay() {
    const ov = $("#sp-next-overlay");
    if (ov) { ov.classList.add("hidden"); ov.replaceChildren(); }
  }

  function saveSourceProgressNow() {
    const det = srcHub.detail;
    const v = $("#src-video");
    if (!det || !v || !v.currentSrc || !v.readyState || srcHub.epIdx < 0) return;
    const ch = (det.chapters || [])[srcHub.epIdx];
    const source = det.source || "";
    const sourceId = (det.drama && det.drama.sourceId) || (srcHub.fallbackCard && srcHub.fallbackCard.sourceId) || "";
    if (!source || !sourceId) return;
    const pos = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    api("/api/sources/history", {
      method: "POST",
      body: JSON.stringify({
        action: "save",
        source,
        sourceId,
        source_name: det.source_name || (srcHub.fallbackCard && srcHub.fallbackCard.source_name) || source,
        title: (det.drama && det.drama.title) || (srcHub.fallbackCard && srcHub.fallbackCard.title) || sourceId,
        cover: (det.drama && det.drama.cover) || (srcHub.fallbackCard && srcHub.fallbackCard.cover) || "",
        ep_index: srcHub.epIdx,
        ep_title: (ch && ch.title) || `第 ${srcHub.epIdx + 1} 集`,
        position: pos,
        duration: dur,
      }),
    }).then((res) => {
      if (res && Array.isArray(res.history)) {
        srcHub.history = res.history;
        if (typeof renderContinueWatchingRail === "function") renderContinueWatchingRail();
      }
    }).catch(() => {});
  }

  function stopSourcesPlayer(restorePosition = false) {
    saveSourceProgressNow();
    ++srcHub.playSeq;
    hideSrcStageOverlay();
    hideSrcNextOverlay();
    $("#src-player-view")?.classList.add("hidden");
    $("#src-lobby-view")?.classList.remove("hidden");
    destroySourcesHls();
    const v = $("#src-video");
    if (v) {
      v.onloadedmetadata = v.oncanplay = v.onerror = null;
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch (_) {}
    }
    const position = srcHub.catalogPosition;
    srcHub.catalogPosition = null;
    if (restorePosition && position) {
      const shift = position.card.isConnected ? position.card.offsetTop - position.cardTop : 0;
      const scroller = $(".content-scroll");
      if (scroller) scroller.scrollTop = position.scrollTop + shift;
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
      sourceFavoriteKeys = new Set((data.sources || []).map((x) => JSON.stringify([x.source, x.sourceId])));
      sourceFavoritesReady = true;
      syncSourceFavoriteButtons();
    } catch (err) { toast(`读取收藏失败：${err.message}`); }
  }

  async function loadSourceHistory() {
    try {
      const data = await api("/api/sources/history");
      if (data && Array.isArray(data.history)) {
        srcHub.history = data.history;
      }
    } catch (_) {}
  }

  function bindSourceFavorite(btn, item) {
    if (!btn) return;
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
    const frag = document.createDocumentFragment();
    srcHub.sources.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-chip ${s.adult ? "src-ext-chip" : ""} ${srcHub.activeSource === s.id ? "active" : ""}`;
      btn.textContent = s.name;
      btn.title = s.adult ? `${s.name}（扩展源）` : s.name;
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
      frag.appendChild(btn);
    });
    box.replaceChildren(frag);
  }

  function renderSourceCards(list, append = false) {
    const grid = $("#src-grid");
    if (!grid) return;
    if (!list || !list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">暂无内容 · 可切换分类/片源或点击「↻ 刷新」</div>`;
      return;
    }
    const histMap = new Map();
    for (const h of srcHub.history) {
      histMap.set(`${h.source}:${h.sourceId}`, h);
    }
    const frag = document.createDocumentFragment();
    const missingCover = '<div class="drama-poster-fallback" title="暂无封面">🎬</div>';
    list.forEach((it) => {
      const card = document.createElement("div");
      card.className = "drama-card";
      const cov = srcCoverUrl(it.cover, it.source);
      const sub = (it.tags && it.tags.length) ? it.tags.join(" · ") : (it.desc || it.source_name || "");
      const hEntry = histMap.get(`${it.source}:${it.sourceId}`);
      const prog = hEntry ? cinemaFormatProgress(hEntry.position, hEntry.duration) : { pct: 0 };
      card.innerHTML = `
        <div class="drama-poster-wrap">
          ${cov ? `<img src="${escapeHtml(cov)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : missingCover}
          <span class="cinema-card-play-overlay" aria-hidden="true">▶</span>
          <button type="button" class="source-favorite-star"></button>
          <span class="drama-badge-src">${escapeHtml(it.source_name || it.source)}</span>
          ${it.remark ? `<div class="drama-badge-ep"><span>${escapeHtml(it.remark)}</span></div>` : ""}
          ${prog.pct > 0 ? `<div class="cinema-card-progress"><span style="width:${prog.pct}%"></span></div>` : ""}
        </div>
        <div class="drama-card-body">
          <div class="drama-card-title">${escapeHtml(it.title)}</div>
          <div class="drama-card-sub">${escapeHtml(sub)}</div>
        </div>
      `;
      const img = card.querySelector("img");
      if (img) {
        img.dataset.retrySrc = cov;
        cinemaAttachImgFade(img, "🎬");
        img.addEventListener("error", () => {
          const curSrc = img.getAttribute("src") || "";
          if (!curSrc.startsWith("/api/sources/img?") && it.cover) {
            img.src = `/api/sources/img?${new URLSearchParams({ url: it.cover, source: it.source })}`;
          } else {
            img.outerHTML = missingCover;
          }
        }, { once: true });
      }
      card.addEventListener("click", () => openSourceDetail(it.source, it.sourceId, it, card));
      bindSourceFavorite(card.querySelector(".source-favorite-star"), it);
      frag.appendChild(card);
    });
    if (!append) grid.replaceChildren(frag);
    else grid.appendChild(frag);
    syncSourceFavoriteButtons();
  }

  async function loadSourcesList() {
    try {
      const d = await api("/api/sources/list");
      srcHub.sources = d.sources || [];
      const pill = $("#src-count-pill");
      if (pill) pill.textContent = `${srcHub.sources.length} 个可选源`;
      if (!srcHub.sources.some((s) => s.id === srcHub.activeSource) && srcHub.sources.length) {
        srcHub.activeSource = srcHub.sources[0].id;
      }
      renderSourcePills();
    } catch (err) {
      toast(`加载多源列表失败：${err.message}`);
    }
  }

  function _renderSourceCatPills(cats, catBox) {
    if (!cats.length || !catBox) return;
    if (!cats.some((c) => c.id === srcHub.activeCategory)) {
      srcHub.activeCategory = cats[0].id;
    }
    catBox.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    cats.slice(0, 48).forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-sub-chip ${srcHub.activeCategory === c.id ? "active" : ""}`;
      btn.dataset.scat = c.id;
      btn.textContent = c.name;
      btn.addEventListener("click", () => {
        srcHub.activeCategory = c.id || "";
        srcHub.page = 1;
        srcHub.searchQuery = "";
        $("#btn-src-clear-search")?.classList.add("hidden");
        catBox.querySelectorAll("[data-scat]").forEach((b) => b.classList.toggle("active", b === btn));
        loadSourceCatalog(false);
      });
      frag.appendChild(btn);
    });
    catBox.replaceChildren(frag);
  }

  async function loadSourceCategoriesAndCatalog() {
    const source = srcHub.activeSource;
    const seq = ++srcHub.catalogSeq;
    srcHub.hasMore = false;
    $("#src-more-wrap")?.classList.add("hidden");
    const catBox = $("#src-cat-pills");
    const grid = $("#src-grid");
    const meta = $("#src-meta-text");
    if (catBox && !srcHub.categoriesCache.has(source)) {
      catBox.replaceChildren();
      catBox.classList.add("hidden");
    }
    if (grid) cinemaRenderSkeletons(grid, 10);
    if (meta) meta.textContent = "加载中...";

    let cats = srcHub.categoriesCache.get(source) || [];
    if (!cats.length) {
      try {
        const cd = await api(`/api/sources/categories?source=${encodeURIComponent(source)}`);
        cats = cd.categories || [];
        if (cats.length) srcHub.categoriesCache.set(source, cats);
      } catch (_) {}
    }

    if (seq !== srcHub.catalogSeq) return;
    _renderSourceCatPills(cats, catBox);
    await loadSourceCatalog(false);
  }

  let sourcePageObserver;
  async function loadSourceCatalog(append = false, forceFresh = false) {
    if (append && (srcHub.catalogLoading || !srcHub.hasMore)) return;
    const page = append ? srcHub.page + 1 : 1;
    const cacheKey = `${srcHub.activeSource}|${srcHub.activeCategory}|${srcHub.searchQuery}|${page}`;
    srcHub.catalogLoading = true;
    const grid = $("#src-grid");
    const meta = $("#src-meta-text");
    const moreWrap = $("#src-more-wrap");
    const moreButton = $("#btn-src-more");
    if (moreButton) { moreButton.disabled = true; moreButton.textContent = "加载中…"; }
    const seq = ++srcHub.catalogSeq;

    const cached = !forceFresh && !append ? srcHub.catalogCache.get(cacheKey) : null;
    if (cached && Date.now() - cached.ts < SRC_CATALOG_TTL) {
      const d = cached.data;
      srcHub.page = page;
      srcHub.items = d.items || [];
      srcHub.hasMore = !!d.has_more && srcHub.items.length > 0;
      renderSourceCards(srcHub.items, false);
      const sObj = srcHub.sources.find((s) => s.id === srcHub.activeSource);
      if (meta) {
        meta.textContent = srcHub.searchQuery
          ? `${(sObj && sObj.name) || srcHub.activeSource} · 搜索「${srcHub.searchQuery}」共 ${srcHub.items.length} 条`
          : `${(sObj && sObj.name) || srcHub.activeSource} · 已加载 ${srcHub.items.length} 部（第 ${srcHub.page} 页）`;
      }
      moreWrap?.classList.toggle("hidden", !srcHub.hasMore);
      if (moreButton) { moreButton.disabled = false; moreButton.textContent = "加载下一页"; }
      srcHub.catalogLoading = false;
      return;
    }

    if (!append && grid) {
      srcHub.hasMore = false;
      moreWrap?.classList.add("hidden");
      cinemaRenderSkeletons(grid, 10);
    }
    try {
      const endpoint = srcHub.searchQuery
        ? `/api/sources/search?source=${encodeURIComponent(srcHub.activeSource)}&q=${encodeURIComponent(srcHub.searchQuery)}&page=${page}`
        : `/api/sources/catalog?source=${encodeURIComponent(srcHub.activeSource)}&category=${encodeURIComponent(srcHub.activeCategory)}&page=${page}`;
      const d = await api(endpoint);
      if (seq !== srcHub.catalogSeq) return;
      if (!append) {
        srcHub.catalogCache.set(cacheKey, { ts: Date.now(), data: d });
        if (srcHub.catalogCache.size > 32) {
          srcHub.catalogCache.delete(srcHub.catalogCache.keys().next().value);
        }
      }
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
      if (moreButton) moreButton.textContent = "加载下一页";
      const sObj = srcHub.sources.find((s) => s.id === srcHub.activeSource);
      if (meta) {
        meta.textContent = srcHub.searchQuery
          ? `${(sObj && sObj.name) || srcHub.activeSource} · 搜索「${srcHub.searchQuery}」共 ${srcHub.items.length} 条`
          : `${(sObj && sObj.name) || srcHub.activeSource} · 已加载 ${srcHub.items.length} 部（第 ${srcHub.page} 页）`;
      }
      moreWrap?.classList.toggle("hidden", !srcHub.hasMore);
      if (srcHub.hasMore && sourcePageObserver && moreWrap) {
        sourcePageObserver.unobserve(moreWrap);
        sourcePageObserver.observe(moreWrap);
      }
    } catch (err) {
      if (seq !== srcHub.catalogSeq) return;
      if (meta) meta.textContent = `加载失败：${err.message}`;
      if (!append && grid) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:42px 16px;">${escapeHtml(err.message)}</div>`;
      }
      moreWrap?.classList.toggle("hidden", !append);
      if (moreButton) moreButton.textContent = "重试加载下一页";
    } finally {
      if (seq === srcHub.catalogSeq) {
        srcHub.catalogLoading = false;
        if (moreButton) moreButton.disabled = false;
      }
    }
  }

  function renderSourceEpisodes() {
    const det = srcHub.detail;
    const rangesBox = $("#sp-ep-ranges");
    const grid = $("#sp-ep-grid");
    if (!det || !grid || !rangesBox) return;
    const chs = det.chapters || [];
    const sortBtn = $("#btn-sp-ep-sort");
    if (sortBtn) sortBtn.textContent = srcHub.epReversed ? "⇅ 倒序" : "⇅ 正序";
    const chunk = 40;
    const totalChunks = Math.max(1, Math.ceil(chs.length / chunk));
    if (srcHub.epRangeStart >= chs.length) srcHub.epRangeStart = 0;

    if (totalChunks > 1) {
      rangesBox.innerHTML = Array.from({ length: totalChunks }, (_, ci) => {
        const a = ci * chunk;
        const b = Math.min(chs.length, a + chunk);
        return `<button type="button" class="cinema-ep-range-btn ${srcHub.epRangeStart === a ? "active" : ""}" data-sr="${a}">${a + 1}-${b}</button>`;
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

    const indexed = chs.map((ch, idx) => ({ ch, idx }));
    if (srcHub.epReversed) indexed.reverse();
    const slice = indexed.slice(srcHub.epRangeStart, srcHub.epRangeStart + chunk);
    const frag = document.createDocumentFragment();
    slice.forEach(({ ch, idx }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-ep-btn ${idx === srcHub.epIdx ? "active" : ""}`;
      btn.textContent = ch.title || String(ch.currentEpisode || idx + 1);
      btn.title = ch.title || `第 ${idx + 1} 集`;
      btn.addEventListener("click", () => playSourceChapter(idx, 0));
      frag.appendChild(btn);
    });
    grid.replaceChildren(frag);
  }

  function renderSourceVariants() {
    const bar = $("#sp-variants");
    if (!bar) return;
    if (!srcHub.variants || srcHub.variants.length <= 1) {
      bar.classList.add("hidden");
      bar.replaceChildren();
      return;
    }
    bar.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    const lbl = document.createElement("span");
    lbl.className = "muted-text";
    lbl.style.fontSize = "12px";
    lbl.textContent = "线路/清晰度：";
    frag.appendChild(lbl);
    srcHub.variants.forEach((v, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-sub-chip ${i === srcHub.varIdx ? "active" : ""}`;
      btn.textContent = v.label || `线路 ${i + 1}`;
      btn.addEventListener("click", () => playSourceVariant(i, srcHub.pendingResumeSec));
      frag.appendChild(btn);
    });
    bar.replaceChildren(frag);
  }

  function _resolveSrcChapterCached(det, idx) {
    const ch = (det.chapters || [])[idx];
    if (!ch) return Promise.reject(new Error("无效集数"));
    const dramaId = (det.drama && det.drama.id) || `${det.source}:${(det.drama && det.drama.sourceId) || ""}`;
    const ck = `${det.source}|${dramaId}|${idx}`;
    const hit = srcHub.resolveCache.get(ck);
    if (hit && Date.now() - hit.ts < 8 * 60 * 1000) return Promise.resolve(hit.data);
    return api("/api/sources/resolve", {
      method: "POST",
      body: JSON.stringify({
        source: det.source,
        dramaId,
        chapter: ch,
        index: idx,
      }),
    }).then((med) => {
      srcHub.resolveCache.set(ck, { ts: Date.now(), data: med });
      if (srcHub.resolveCache.size > 32) {
        srcHub.resolveCache.delete(srcHub.resolveCache.keys().next().value);
      }
      return med;
    });
  }

  function _prefetchNextSourceChapter(det, curIdx) {
    if (!det || !det.chapters || curIdx + 1 >= det.chapters.length) return;
    _resolveSrcChapterCached(det, curIdx + 1).catch(() => {});
  }

  async function playSourceVariant(vi, resumeSec = 0) {
    const vObj = srcHub.variants[vi];
    const video = $("#src-video");
    const loadEl = $("#sp-loading");
    if (!vObj || !video) return;
    video.onloadedmetadata = video.oncanplay = video.onerror = null;
    srcHub.varIdx = vi;
    srcHub.pendingResumeSec = resumeSec || 0;
    renderSourceVariants();
    destroySourcesHls();
    hideSrcStageOverlay();
    hideSrcNextOverlay();

    const q = new URLSearchParams({ url: vObj.url });
    if (srcHub.detail && srcHub.detail.source === "beabox") q.set("source", "beabox");
    if (vObj.referer) q.set("referer", vObj.referer);
    if (vObj.userAgent) q.set("ua", vObj.userAgent);
    if (srcHub.credentials && srcHub.credentials.cookie) q.set("cookie", srcHub.credentials.cookie);
    const streamUrl = `/api/sources/stream?${q.toString()}`;
    const isHls = vObj.format === "hls" || /\.m3u8(?:$|\?)/i.test(vObj.url);
    const speed = Number(($("#sp-speed") && $("#sp-speed").value) || loadCinemaPrefs().speed || 1);
    const seq = srcHub.playSeq;

    if (loadEl) loadEl.classList.remove("hidden");
    const onReady = () => {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      video.playbackRate = speed;
      if (resumeSec > 3 && (!Number.isFinite(video.duration) || resumeSec < video.duration - 8)) {
        try { video.currentTime = resumeSec; } catch (_) {}
      }
      video.play().catch(() => {});
      _prefetchNextSourceChapter(srcHub.detail, srcHub.epIdx);
    };

    if (isHls) await loadHls();
    if (seq !== srcHub.playSeq || srcHub.varIdx !== vi) return;
    if (isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
      srcHub.hls = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(window.Hls.Events.ERROR, (_, errData) => {
        if (errData && errData.fatal) {
          if (loadEl) loadEl.classList.add("hidden");
          if (srcHub.varIdx + 1 < srcHub.variants.length) {
            toast("当前线路失败，自动切换下一条线路...");
            playSourceVariant(srcHub.varIdx + 1, video.currentTime || resumeSec);
          } else {
            showSrcStageError("播放流加载失败，可点击重试或切换片源", () => playSourceChapter(srcHub.epIdx, video.currentTime || resumeSec));
          }
        }
      });
    } else {
      video.onloadedmetadata = onReady;
      video.oncanplay = () => { if (seq === srcHub.playSeq && loadEl) loadEl.classList.add("hidden"); };
      video.onerror = () => {
        if (seq !== srcHub.playSeq || srcHub.varIdx !== vi) return;
        if (vi + 1 < srcHub.variants.length) return playSourceVariant(vi + 1, resumeSec);
        if (loadEl) loadEl.classList.add("hidden");
        showSrcStageError("当前线路无法起播，可点击重试或切换片源", () => playSourceChapter(srcHub.epIdx, resumeSec));
      };
      video.src = streamUrl;
      video.load();
    }
  }

  function _updateSrcNextOverlay() {
    const v = $("#src-video");
    const ov = $("#sp-next-overlay");
    const det = srcHub.detail;
    if (!v || !ov || !det || !det.chapters) return;
    const autoOn = !$("#sp-autonext") || $("#sp-autonext").checked;
    const hasNext = srcHub.epIdx + 1 < det.chapters.length;
    const rem = Number.isFinite(v.duration) ? v.duration - v.currentTime : 999;
    if (autoOn && hasNext && !srcHub.nextPromptCancelled && v.duration > 30 && rem > 0 && rem <= 12) {
      const nextCh = det.chapters[srcHub.epIdx + 1];
      const nextLabel = (nextCh && nextCh.title) || `第 ${srcHub.epIdx + 2} 集`;
      ov.replaceChildren();
      const txt = document.createElement("span");
      txt.className = "cinema-next-overlay-txt";
      txt.innerHTML = `即将连播 <strong>${escapeHtml(nextLabel)}</strong> · ${Math.ceil(rem)}s`;
      const goBtn = document.createElement("button");
      goBtn.type = "button";
      goBtn.className = "btn btn-xs btn-primary";
      goBtn.textContent = "立即播放";
      goBtn.addEventListener("click", () => playSourceChapter(srcHub.epIdx + 1, 0));
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn btn-xs btn-soft";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => { srcHub.nextPromptCancelled = true; hideSrcNextOverlay(); });
      ov.appendChild(txt);
      ov.appendChild(goBtn);
      ov.appendChild(cancelBtn);
      ov.classList.remove("hidden");
    } else if (rem > 14 || !hasNext) {
      hideSrcNextOverlay();
    }
  }

  async function playSourceChapter(idx, resumeSec = 0) {
    const det = srcHub.detail;
    if (!det || !det.chapters || !det.chapters.length) return;
    const safeIdx = Math.max(0, Math.min(det.chapters.length - 1, idx));
    const ch = det.chapters[safeIdx];
    const seq = ++srcHub.playSeq;
    srcHub.epIdx = safeIdx;
    srcHub.nextPromptCancelled = false;
    const dispPos = srcHub.epReversed ? (det.chapters.length - 1 - safeIdx) : safeIdx;
    srcHub.epRangeStart = Math.floor(dispPos / 40) * 40;
    hideSrcStageOverlay();
    hideSrcNextOverlay();
    renderSourceEpisodes();

    if ($("#sp-ep-badge")) $("#sp-ep-badge").textContent = ch.title || `第 ${safeIdx + 1} 集`;
    const loadEl = $("#sp-loading");
    const loadTxt = $("#sp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = `正在解析「${ch.title || `第 ${safeIdx + 1} 集`}」播放地址...`;

    try {
      const med = await _resolveSrcChapterCached(det, safeIdx);
      if (seq !== srcHub.playSeq) return;
      srcHub.credentials = med.credentials || null;
      srcHub.variants = med.variants || (med.url ? [{ url: med.url, format: med.format, referer: med.referer, userAgent: med.userAgent, label: "默认线路" }] : []);
      if (!srcHub.variants.length) throw new Error("未解析到有效播放线路");
      playSourceVariant(0, resumeSec);
    } catch (err) {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      showSrcStageError(`解析失败：${err.message}`, () => playSourceChapter(safeIdx, resumeSec));
    }
  }

  async function openSourceDetail(srcId, sourceId, fallbackCard, card = null, opts = null) {
    const scroller = $(".content-scroll");
    srcHub.catalogPosition = card && scroller ? { card, cardTop: card.offsetTop, scrollTop: scroller.scrollTop } : null;
    srcHub.fallbackCard = Object.assign({}, fallbackCard || {}, { source: srcId, sourceId });
    bindSourceFavorite($("#btn-sp-favorite"), srcHub.fallbackCard);
    syncSourceFavoriteButtons();
    $("#src-lobby-view")?.classList.add("hidden");
    $("#src-player-view")?.classList.remove("hidden");
    if (scroller) scroller.scrollTop = 0;
    const amb = $("#sp-ambient");
    if (amb) {
      const cov = srcCoverUrl((fallbackCard && fallbackCard.cover) || "", srcId);
      amb.style.backgroundImage = cov ? `url("${cov.replace(/"/g, "")}")` : "none";
    }
    const loadEl = $("#sp-loading");
    const loadTxt = $("#sp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = "正在拉取剧集详情与分集...";
    if ($("#sp-title")) $("#sp-title").textContent = (fallbackCard && fallbackCard.title) || "加载中...";
    if ($("#sp-src-badge")) $("#sp-src-badge").textContent = (fallbackCard && fallbackCard.source_name) || srcId;

    const seq = ++srcHub.playSeq;
    try {
      const det = await api(`/api/sources/detail?source=${encodeURIComponent(srcId)}&id=${encodeURIComponent(sourceId)}`);
      if (seq !== srcHub.playSeq) return;
      srcHub.detail = det;
      if ($("#sp-title")) $("#sp-title").textContent = (det.drama && det.drama.title) || (fallbackCard && fallbackCard.title) || sourceId;
      if ($("#sp-src-badge")) $("#sp-src-badge").textContent = det.source_name || srcId;
      if ($("#sp-desc")) $("#sp-desc").textContent = (det.drama && det.drama.desc) || (fallbackCard && fallbackCard.desc) || "";
      if (amb && det.drama && det.drama.cover) {
        const cov = srcCoverUrl(det.drama.cover, srcId);
        amb.style.backgroundImage = cov ? `url("${cov.replace(/"/g, "")}")` : "none";
      }
      if (!det.chapters || !det.chapters.length) throw new Error("该片暂无可播分集");

      let startEp = opts && Number.isFinite(opts.startEp) ? Math.max(0, opts.startEp) : -1;
      let resumeSec = opts && Number.isFinite(opts.resumeSec) ? Math.max(0, opts.resumeSec) : 0;
      if (startEp < 0) {
        const hist = srcHub.history.find((h) => h.source === srcId && h.sourceId === sourceId);
        if (hist) {
          startEp = Math.max(0, Math.min(det.chapters.length - 1, Number(hist.ep_index) || 0));
          resumeSec = Number(hist.position) || 0;
          if (resumeSec > 5) toast(`已续播上次进度：${cinemaFormatSec(resumeSec)}`);
        } else {
          startEp = 0;
        }
      }
      await playSourceChapter(startEp, resumeSec);
    } catch (err) {
      if (seq !== srcHub.playSeq) return;
      if (loadEl) loadEl.classList.add("hidden");
      toast(`加载详情失败：${err.message}`);
      stopSourcesPlayer(true);
    }
  }

  async function searchInSourcesHub(keyword) {
    const kw = String(keyword || "").trim();
    if (!kw) return;
    setMediaHubMode("sources");
    if (!srcHub.sources.length) await loadSourcesList();
    srcHub.searchQuery = kw;
    srcHub.page = 1;
    const inp = $("#src-search-input");
    if (inp) inp.value = kw;
    $("#btn-src-clear-search")?.classList.remove("hidden");
    await loadSourceCatalog(false, true);
  }

  async function initSourcesHub() {
    Promise.all([loadSourceFavorites(), loadSourceHistory()]).catch(() => {});
    if (!srcHub.inited) {
      srcHub.inited = true;
      const prefs = loadCinemaPrefs();
      if ($("#sp-speed") && prefs.speed) $("#sp-speed").value = String(prefs.speed);
      if ($("#sp-autonext")) $("#sp-autonext").checked = prefs.autonext !== false;

      const cols = $("#src-grid-columns");
      const grid = $("#src-grid");
      try {
        const saved = localStorage.getItem("novanas.sourceGridColumns");
        if (cols && ["2", "3", "4"].includes(saved)) cols.value = saved;
      } catch (_) {}
      if (grid && cols) {
        grid.style.setProperty("--source-columns", cols.value);
        cols.addEventListener("change", () => {
          grid.style.setProperty("--source-columns", cols.value);
          try { localStorage.setItem("novanas.sourceGridColumns", cols.value); } catch (_) {}
        });
      }
      $("#src-search-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const kw = ($("#src-search-input")?.value || "").trim();
        if (!kw) return;
        cinemaAddRecentSearch(kw);
        srcHub.searchQuery = kw;
        srcHub.page = 1;
        $("#btn-src-clear-search")?.classList.remove("hidden");
        loadSourceCatalog(false, true);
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
        loadSourceCatalog(false, true);
      });

      $("#btn-src-more")?.addEventListener("click", () => loadSourceCatalog(true));
      const more = $("#src-more-wrap");
      if (more && "IntersectionObserver" in window) {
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
        if (srcHub.epIdx > 0) playSourceChapter(srcHub.epIdx - 1, 0);
        else toast("已经是第 1 集了");
      });

      $("#btn-sp-next")?.addEventListener("click", () => {
        const tot = (srcHub.detail && srcHub.detail.chapters && srcHub.detail.chapters.length) || 0;
        if (srcHub.epIdx + 1 < tot) playSourceChapter(srcHub.epIdx + 1, 0);
        else toast("已经是最后一集了");
      });

      $("#btn-sp-skip-intro")?.addEventListener("click", () => {
        const v = $("#src-video");
        if (!v || !v.readyState) return;
        const cap = Number.isFinite(v.duration) ? v.duration - 2 : v.currentTime + 85;
        v.currentTime = Math.min(cap, v.currentTime + 85);
        cinemaShowOsd($("#sp-osd"), `跳过片头 +85s · ${cinemaFormatSec(v.currentTime)}`);
      });

      $("#btn-sp-ep-sort")?.addEventListener("click", () => {
        srcHub.epReversed = !srcHub.epReversed;
        srcHub.epRangeStart = 0;
        renderSourceEpisodes();
      });

      $("#sp-speed")?.addEventListener("change", (e) => {
        const val = Number(e.target.value || 1);
        saveCinemaPrefs({ speed: val });
        const v = $("#src-video");
        if (v) v.playbackRate = val;
        cinemaShowOsd($("#sp-osd"), `倍速 ${val}x`);
      });

      $("#sp-autonext")?.addEventListener("change", (e) => {
        saveCinemaPrefs({ autonext: !!e.target.checked });
      });

      $("#btn-sp-reload")?.addEventListener("click", () => {
        const v = $("#src-video");
        const cur = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
        if (srcHub.epIdx >= 0) playSourceChapter(srcHub.epIdx, cur);
      });

      const sv = $("#src-video");
      if (sv) {
        sv.addEventListener("timeupdate", () => {
          _updateSrcNextOverlay();
          const now = Date.now();
          if (now - srcHub.lastSaveTs > 10000 && !sv.paused && sv.currentTime > 3) {
            srcHub.lastSaveTs = now;
            saveSourceProgressNow();
          }
        });
        sv.addEventListener("pause", () => saveSourceProgressNow());
        sv.addEventListener("ended", () => {
          hideSrcNextOverlay();
          if ((!$("#sp-autonext") || $("#sp-autonext").checked) && !srcHub.nextPromptCancelled) {
            const tot = (srcHub.detail && srcHub.detail.chapters && srcHub.detail.chapters.length) || 0;
            if (srcHub.epIdx + 1 < tot) playSourceChapter(srcHub.epIdx + 1, 0);
          }
        });
        cinemaAttachDoubleTap(sv, $("#sp-osd"));
      }
    }

    if (!srcHub.sources.length) {
      await loadSourcesList();
      await loadSourceCategoriesAndCatalog();
    }
  }
