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

  async function playSourceVariant(vi) {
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

    if (isHls) await loadHls();
    if (seq !== srcHub.playSeq || srcHub.varIdx !== vi) return;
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
