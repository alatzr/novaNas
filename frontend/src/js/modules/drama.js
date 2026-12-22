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
    epReversed: false,
    hls: null,
    playSeq: 0,
    lastSaveTs: 0,
    commentsLoadedVid: "",
    playinfoCache: new Map(),
    hevcSupport: null,
  };

  function canBrowserPlayHevc() {
    if (dramaState.hevcSupport !== null) return dramaState.hevcSupport;
    try {
      const saved = sessionStorage.getItem("novanas_hevc_ok");
      if (saved === "0") { dramaState.hevcSupport = false; return false; }
      if (saved === "1") { dramaState.hevcSupport = true; return true; }
    } catch (_) {}
    try {
      const v = document.createElement("video");
      const ok = !!(
        v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') ||
        v.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"') ||
        v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')
      );
      dramaState.hevcSupport = ok;
      return ok;
    } catch (_) {
      dramaState.hevcSupport = false;
      return false;
    }
  }

  function markHevcUnsupported() {
    dramaState.hevcSupport = false;
    try { sessionStorage.setItem("novanas_hevc_ok", "0"); } catch (_) {}
    dramaState.playinfoCache.clear();
  }

  async function fetchDramaPlayinfoCached(sid, vid, quality, wantCompat, fresh = false) {
    const key = `${sid}:${vid}:${quality}:${wantCompat ? 1 : 0}`;
    const hit = dramaState.playinfoCache.get(key);
    if (!fresh && hit && Date.now() - hit.ts < 8 * 60 * 1000) {
      return hit.data;
    }
    const pi = await api(`/api/drama/playinfo?sid=${encodeURIComponent(sid)}&vid=${encodeURIComponent(vid)}&quality=${encodeURIComponent(quality)}&compat=${wantCompat ? "1" : "0"}&fresh=${fresh ? "1" : "0"}`);
    dramaState.playinfoCache.set(key, { ts: Date.now(), data: pi });
    if (dramaState.playinfoCache.size > 40) {
      dramaState.playinfoCache.delete(dramaState.playinfoCache.keys().next().value);
    }
    return pi;
  }

  function prefetchNextDramaEpisodes(s, safeIdx, quality, useCompat) {
    if (!s || String(s.series_id || "").startsWith("cms:")) return;
    const nextList = [s.episodes[safeIdx + 1], s.episodes[safeIdx + 2]].filter(Boolean);
    if (!nextList.length) return;
    const vids = nextList.map((e) => e.vid).filter(Boolean).join(",");
    if (vids) {
      api(`/api/drama/prefetch?sid=${encodeURIComponent(s.series_id)}&vids=${encodeURIComponent(vids)}&quality=${encodeURIComponent(quality)}&compat=${useCompat ? "1" : "0"}`).catch(() => {});
    }
    // Also warm playinfo for immediate next episode so switching skips /playinfo RTT completely
    const ep1 = nextList[0];
    if (ep1?.vid) {
      fetchDramaPlayinfoCached(s.series_id, ep1.vid, quality, useCompat, false).catch(() => {});
    }
  }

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
      if (r?.history) {
        dramaState.history = r.history;
        if (typeof renderContinueWatchingRail === "function") renderContinueWatchingRail();
      }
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
    const frag = document.createDocumentFragment();
    list.forEach((it, idx) => {
      const card = document.createElement("div");
      card.className = "drama-card";
      const rankNum = it.rank || (dramaState.view === "discover" && dramaState.source === "hongguo" && dramaState.category.startsWith("hot-") && idx < 10 ? idx + 1 : 0);
      const prog = mode === "history" ? cinemaFormatProgress(it.position, it.duration) : { pct: 0, text: "" };
      const epText = mode === "history"
        ? `看到第 ${it.ep_index || 1} 集${it.position > 5 ? ` · ${fmtTime(it.position)}` : ""}`
        : (it.episode_label || (it.total_episodes ? `全 ${it.total_episodes} 集` : ""));
      const subText = mode === "history"
        ? (it.total_episodes ? `共 ${it.total_episodes} 集` : (it.source_label || ""))
        : ((it.tags && it.tags.length) ? it.tags.join(" · ") : (it.heat || it.intro || it.source_label || ""));
      card.innerHTML = `
        <div class="drama-poster-wrap">
          ${it.cover ? `<img src="${escapeHtml(it.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : `<div class="drama-poster-fallback">🎬</div>`}
          <span class="cinema-card-play-overlay" aria-hidden="true">▶</span>
          ${rankNum ? `<span class="drama-badge-rank">#${rankNum}</span>` : ""}
          <span class="drama-badge-src">${escapeHtml(it.source_label || it.source || "短剧")}</span>
          ${epText ? `<div class="drama-badge-ep"><span>${escapeHtml(epText)}</span></div>` : ""}
          ${prog.pct > 0 ? `<div class="cinema-card-progress"><span style="width:${prog.pct}%"></span></div>` : ""}
        </div>
        <div class="drama-card-body">
          <div class="drama-card-title">${escapeHtml(it.title)}</div>
          <div class="drama-card-sub">${escapeHtml(subText)}</div>
        </div>
      `;
      const img = card.querySelector("img");
      if (img) cinemaAttachImgFade(img, "🎬");
      card.addEventListener("click", () => {
        const startEp = mode === "history" ? Math.max(0, (Number(it.ep_index) || 1) - 1) : 0;
        const resumeSec = mode === "history" ? (Number(it.position) || 0) : 0;
        openDramaSeries(it.id, { fallbackCard: it, startEp, resumeSec });
      });
      frag.appendChild(card);
    });
    grid.replaceChildren(frag);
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

  let _dramaBrowseSeq = 0;
  let _dramaSearchSeq = 0;
  async function loadDramaBrowse(append = false, refresh = false) {
    const seq = ++_dramaBrowseSeq;
    const grid = $("#drama-grid");
    const meta = $("#drama-result-meta");
    const moreWrap = $("#drama-more-wrap");
    $("#drama-hg-cats")?.classList.toggle("hidden", dramaState.source !== "hongguo");
    if (!append && grid) {
      cinemaRenderSkeletons(grid, 10);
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
      if (seq !== _dramaBrowseSeq) return;
      const list = d.items || [];
      dramaState.items = append ? dramaState.items.concat(list) : list;
      dramaState.hasMore = !!d.has_more;
      if (!append) renderDramaGenres(d.genres || []);
      renderDramaCards(dramaState.items, "discover");
      if (meta) meta.textContent = `已加载 ${dramaState.items.length} 部短剧 · 当前页 ${dramaState.page}`;
      moreWrap?.classList.toggle("hidden", !dramaState.hasMore);
    } catch (err) {
      if (seq !== _dramaBrowseSeq) return;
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
    const seq = ++_dramaSearchSeq;
    dramaState.view = "search";
    $$("#drama-view-tabs .drama-tab").forEach((b) => b.classList.remove("active"));
    $("#drama-discover-controls")?.classList.add("hidden");
    $("#btn-drama-clear-hist")?.classList.add("hidden");
    $("#drama-more-wrap")?.classList.add("hidden");
    const src = $("#drama-search-source")?.value || "all";
    const grid = $("#drama-grid");
    const meta = $("#drama-result-meta");
    if (grid) cinemaRenderSkeletons(grid, 10);
    if (meta) meta.textContent = `正在检索「${kw}」...`;
    try {
      const d = await api(`/api/drama/search?q=${encodeURIComponent(kw)}&source=${encodeURIComponent(src)}`);
      if (seq !== _dramaSearchSeq) return;
      const rows = d.results || [];
      dramaState.items = rows;
      renderDramaCards(rows, "search");
      if (meta) meta.textContent = `搜索「${kw}」找到 ${rows.length} 部短剧`;
      if (d.resolved_id && rows.length === 1) {
        openDramaSeries(d.resolved_id, { fallbackCard: rows[0] });
      }
    } catch (err) {
      if (seq !== _dramaSearchSeq) return;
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

    const sortBtn = $("#btn-dp-ep-sort");
    if (sortBtn) sortBtn.textContent = dramaState.epReversed ? "⇅ 倒序" : "⇅ 正序";
    const indexed = eps.map((ep, idx) => ({ ep, idx }));
    if (dramaState.epReversed) indexed.reverse();
    const slice = indexed.slice(dramaState.epRangeStart, dramaState.epRangeStart + chunk);
    const frag = document.createDocumentFragment();
    slice.forEach(({ ep, idx }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `drama-ep-btn ${idx === dramaState.epIdx ? "active" : ""} ${ep.locked ? "locked" : ""}`;
      btn.textContent = String(ep.vid_index || idx + 1);
      btn.title = ep.title || `第 ${idx + 1} 集`;
      btn.addEventListener("click", () => playDramaEpisode(idx, 0));
      frag.appendChild(btn);
    });
    grid.replaceChildren(frag);
  }

  let _dramaCommentsSeq = 0;
  async function loadDramaComments() {
    const box = $("#dp-comments-list");
    const s = dramaState.series;
    if (!box || !s || dramaState.epIdx < 0) return;
    const ep = s.episodes[dramaState.epIdx];
    if (!ep) return;
    const seq = ++_dramaCommentsSeq;
    box.innerHTML = `<div class="muted-text" style="font-size:12px;">加载评论中...</div>`;
    try {
      const d = await api(`/api/drama/comments?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}`);
      if (seq !== _dramaCommentsSeq) return;
      dramaState.commentsLoadedVid = ep.vid;
      const items = d.items || [];
      if (!items.length) {
        box.innerHTML = `<div class="muted-text" style="font-size:12px;">${escapeHtml(d.notice || "暂无公开剧评")}</div>`;
        return;
      }
      box.innerHTML = items.map((c) => `<div class="drama-comment-item">${escapeHtml(c.content)}</div>`).join("");
    } catch (err) {
      if (seq !== _dramaCommentsSeq) return;
      box.innerHTML = `<div class="muted-text" style="font-size:12px;">评论加载失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function playDramaEpisode(idx, resumeSec = 0, fresh = false, forceCompat = false) {
    const s = dramaState.series;
    if (!s || !s.episodes?.length) return;
    const safeIdx = Math.max(0, Math.min(s.episodes.length - 1, idx));
    const ep = s.episodes[safeIdx];
    if (!ep) return;
    const seq = ++dramaState.playSeq;
    dramaState.epIdx = safeIdx;
    const dispPos = dramaState.epReversed ? (s.episodes.length - 1 - safeIdx) : safeIdx;
    dramaState.epRangeStart = Math.floor(dispPos / 30) * 30;
    renderDramaEpisodes();

    if ($("#dp-ep-badge")) $("#dp-ep-badge").textContent = `第 ${ep.vid_index || safeIdx + 1} / ${s.episodes.length} 集`;
    const loadEl = $("#dp-loading");
    const loadTxt = $("#dp-loading-text");
    if (loadEl) loadEl.classList.remove("hidden");
    if (loadTxt) loadTxt.textContent = `正在加载第 ${ep.vid_index || safeIdx + 1} 集...`;

    destroyDramaHls();
    const video = $("#drama-video");
    if (!video) return;
    video.onloadedmetadata = video.oncanplay = video.onerror = null;
    const quality = $("#dp-quality")?.value || "auto";
    const speed = Number($("#dp-speed")?.value || 1);
    const wantCompat = forceCompat || !canBrowserPlayHevc();
    let tryingDirectHevc = false;
    let usingCompat = false;

    const fallbackToCompat = () => {
      if (seq !== dramaState.playSeq || !tryingDirectHevc) return false;
      markHevcUnsupported();
      toast("当前浏览器暂不支持 HEVC 硬解，已自动切换 H.264 极速兼容流");
      playDramaEpisode(safeIdx, resumeSec, false, true);
      return true;
    };

    const onReady = () => {
      if (seq !== dramaState.playSeq) return;
      if (tryingDirectHevc && video.videoWidth === 0) {
        // Guard against audio-only black screen on browsers with broken HEVC decode
        setTimeout(() => {
          if (seq === dramaState.playSeq && video.videoWidth === 0) {
            fallbackToCompat();
          }
        }, 350);
        return;
      }
      if (tryingDirectHevc && video.videoWidth > 0) {
        try { sessionStorage.setItem("novanas_hevc_ok", "1"); } catch (_) {}
      }
      if (loadEl) loadEl.classList.add("hidden");
      video.playbackRate = speed;
      if (resumeSec > 3 && (!video.duration || resumeSec < video.duration - 6)) {
        try { video.currentTime = resumeSec; } catch {}
      }
      video.play().catch(() => {});
      saveDramaProgressNow();
      // Auto-prefetch next 2 episodes (decrypted MP4 + playinfo) for instant switching!
      prefetchNextDramaEpisodes(s, safeIdx, quality, usingCompat);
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
        const pi = await fetchDramaPlayinfoCached(s.series_id, ep.vid, quality, wantCompat, fresh);
        if (seq !== dramaState.playSeq) return;
        const resLabel = pi.height ? `${Math.min(pi.width || pi.height, pi.height)}p` : (pi.quality || "");
        const useCompat = Boolean(pi.compatibility && wantCompat);
        usingCompat = useCompat;
        tryingDirectHevc = Boolean(pi.compatibility && !useCompat);
        metaText = [s.source_label || "红果", resLabel, pi.codec ? pi.codec.toUpperCase() : "", pi.encrypted ? "原画直出" : ""].filter(Boolean).join(" · ");
        if (useCompat) {
          mediaUrl = `/api/drama/compat?sid=${encodeURIComponent(s.series_id)}&vid=${encodeURIComponent(ep.vid)}&quality=${encodeURIComponent(quality)}`;
          isHls = true;
          metaText = "红果 · H.264 极速兼容";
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
      if (loadTxt && !s.series_id.startsWith("cms:")) {
        loadTxt.textContent = usingCompat
          ? `正在转码第 ${ep.vid_index || safeIdx + 1} 集首段...`
          : `正在缓冲第 ${ep.vid_index || safeIdx + 1} 集...`;
      }

      if (isHls) {
        const proxied = mediaUrl.startsWith("/api/") ? mediaUrl : `/api/sources/stream?url=${encodeURIComponent(mediaUrl)}`;
        await loadHls();
        if (seq !== dramaState.playSeq) return;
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
        video.oncanplay = () => {
          if (seq !== dramaState.playSeq) return;
          if (tryingDirectHevc && video.videoWidth === 0) return;
          if (loadEl) loadEl.classList.add("hidden");
        };
        video.onerror = () => {
          if (seq !== dramaState.playSeq) return;
          if (fallbackToCompat()) return;
          if (loadEl) loadEl.classList.add("hidden");
          toast("该集起播失败，可尝试切换清晰度或点击重试");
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
        const val = Number(e.target.value || 1);
        saveCinemaPrefs({ speed: val });
        const v = $("#drama-video");
        if (v) v.playbackRate = val;
        cinemaShowOsd($("#dp-osd"), `倍速 ${val}x`);
      });

      $("#btn-dp-ep-sort")?.addEventListener("click", () => {
        dramaState.epReversed = !dramaState.epReversed;
        dramaState.epRangeStart = 0;
        renderDramaEpisodes();
      });

      const dpPrefs = loadCinemaPrefs();
      if ($("#dp-speed") && dpPrefs.speed) $("#dp-speed").value = String(dpPrefs.speed);
      if ($("#dp-autonext")) $("#dp-autonext").checked = dpPrefs.autonext !== false;
      $("#dp-autonext")?.addEventListener("change", (e) => {
        saveCinemaPrefs({ autonext: !!e.target.checked });
      });
      cinemaAttachDoubleTap($("#drama-video"), $("#dp-osd"));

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
          cinemaShowOsd($("#dp-osd"), "⏭ 下一集");
        } else if (e.key === "ArrowUp" || e.key === "PageUp") {
          e.preventDefault();
          $("#btn-dp-prev")?.click();
          cinemaShowOsd($("#dp-osd"), "⏮ 上一集");
        } else if (e.key === " " && v) {
          e.preventDefault();
          if (v.paused) { v.play().catch(() => {}); cinemaShowOsd($("#dp-osd"), "▶ 播放"); }
          else { v.pause(); cinemaShowOsd($("#dp-osd"), "⏸ 暂停"); }
        } else if (e.key === "ArrowRight" && v) {
          e.preventDefault();
          v.currentTime = Math.min(v.duration || v.currentTime + 5, v.currentTime + 5);
          cinemaShowOsd($("#dp-osd"), `快进 +5s · ${cinemaFormatSec(v.currentTime)}`);
        } else if (e.key === "ArrowLeft" && v) {
          e.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - 5);
          cinemaShowOsd($("#dp-osd"), `快退 -5s · ${cinemaFormatSec(v.currentTime)}`);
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
