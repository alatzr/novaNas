  // ================= Lazy Chunk Loader & Bridge =================
  const CHUNK_URLS = /* @chunk-manifest */ {};
  const PAGE_TO_CHUNK = {
    fitness: "fitness",
    imgstudio: "imgstudio",
    anime: "anime",
    drama: "anime",
    iptv: "anime",
    comics: "comics",
    books: "books",
    camera: "camera",
    games: "games",
    bills: "bills",
    pets: "pets",
    settings: "rootctl",
    ytdlp: "ytdlp",
    hot: "hot-privacy-wol",
    privacy: "hot-privacy-wol",
    connect: "hot-privacy-wol",
  };
  const chunkPromises = new Map();
  const loadedChunks = Object.create(null);

  function loadPageChunk(nameOrPage) {
    const chunkKey = PAGE_TO_CHUNK[nameOrPage] || nameOrPage;
    if (loadedChunks[chunkKey]) return Promise.resolve(loadedChunks[chunkKey]);
    if (chunkPromises.has(chunkKey)) return chunkPromises.get(chunkKey);
    const url = CHUNK_URLS[chunkKey];
    if (!url) return Promise.resolve(null);

    let slowTimer = setTimeout(() => {
      slowTimer = null;
      toast("正在加载模块…");
    }, 180);

    const pending = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url;
      s.async = true;
      s.onload = () => {
        if (slowTimer) clearTimeout(slowTimer);
        resolve(loadedChunks[chunkKey] || {});
      };
      s.onerror = () => {
        if (slowTimer) clearTimeout(slowTimer);
        chunkPromises.delete(chunkKey);
        s.remove();
        toast(`模块 ${chunkKey} 加载失败，请重试`);
        reject(new Error(`Failed to load chunk: ${chunkKey}`));
      };
      document.head.appendChild(s);
    });
    chunkPromises.set(chunkKey, pending);
    return pending;
  }
  window.__novanasLoadChunk = loadPageChunk;
  window.__novanasChunkUrls = CHUNK_URLS;
  window.__novanasPageToChunk = PAGE_TO_CHUNK;

  // ================= Mobile Back-Button / Gesture History Guard =================
  function _openDialogs() {
    return $$(".dialog-overlay:not(.hidden), .dialog-backdrop:not(.hidden)");
  }

  const pageScrollMap = new Map();
  function hasBackTarget() {
    if ($("#pc-cast-overlay") && !$("#pc-cast-overlay").classList.contains("hidden")) return true;
    if ($("#ncm-qr-box") && !$("#ncm-qr-box").classList.contains("hidden")) return true;
    if ($("#ai-artifact-modal") && !$("#ai-artifact-modal").classList.contains("hidden")) return true;
    if ($("#hw-modal") && !$("#hw-modal").classList.contains("hidden")) return true;
    if ($("#drama-player-view") && !$("#drama-player-view").classList.contains("hidden")) return true;
    if ($("#anime-player-view") && !$("#anime-player-view").classList.contains("hidden")) return true;
    if ($("#src-player-view") && !$("#src-player-view").classList.contains("hidden")) return true;
    if ($("#anime-bgm-view") && !$("#anime-bgm-view").classList.contains("hidden")) return true;
    if ($("#cmdk-modal") && !$("#cmdk-modal").classList.contains("hidden")) return true;
    if ($("#ym-stage") && $("#ym-stage").classList.contains("mobile-open")) return true;
    if ($("#memo-studio") && $("#memo-studio").classList.contains("mobile-editing")) return true;
    if ($("#reader-toc-drawer") && !$("#reader-toc-drawer").classList.contains("hidden")) return true;
    if (state.reader.open || ($("#comic-reader") && !$("#comic-reader").classList.contains("hidden"))) return true;
    if ($("#book-reader-overlay") && !$("#book-reader-overlay").classList.contains("hidden")) return true;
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

  window.addEventListener("popstate", async () => {
    if (!hasBackTarget()) return;
    if ($("#pc-cast-overlay") && !$("#pc-cast-overlay").classList.contains("hidden")) {
      if (typeof window.__novanasStopPcCast === "function") window.__novanasStopPcCast();
      else $("#pc-cast-overlay").classList.add("hidden");
      syncNavGuard();
      return;
    }
    if ($("#ncm-qr-box") && !$("#ncm-qr-box").classList.contains("hidden")) {
      $("#btn-ncm-qr-cancel")?.click();
      syncNavGuard();
      return;
    }
    if ($("#ai-artifact-modal") && !$("#ai-artifact-modal").classList.contains("hidden")) {
      $("#ai-artifact-modal").classList.add("hidden");
      syncNavGuard();
      return;
    }
    if ($("#hw-modal") && !$("#hw-modal").classList.contains("hidden")) {
      $("#hw-modal").classList.add("hidden");
      syncNavGuard();
      return;
    }
    const subBackPairs = [
      ["#drama-player-view:not(.hidden)", "#btn-drama-back"],
      ["#anime-player-view:not(.hidden)", "#btn-anime-back"],
      ["#src-player-view:not(.hidden)", "#btn-src-back"],
      ["#anime-bgm-view:not(.hidden)", "#btn-bgm-back"],
    ];
    for (const [sel, backBtnSel] of subBackPairs) {
      if ($(sel)) {
        const b = $(backBtnSel);
        if (b) { b.click(); syncNavGuard(); return; }
      }
    }
    if ($("#cmdk-modal") && !$("#cmdk-modal").classList.contains("hidden")) {
      closeCmdk();
      syncNavGuard();
      return;
    }

    // 0. Mobile full-screen music player sheet
    if ($("#ym-stage") && $("#ym-stage").classList.contains("mobile-open")) {
      setMobileStageOpen(false);
    }
    // 0.5 Mobile memo full-screen editor -> back to memo list
    else if ($("#memo-studio") && $("#memo-studio").classList.contains("mobile-editing")) {
      syncNavGuard();
      if (memoState.dirty && !await saveCurrentMemoNow()) return;
      $("#memo-studio").classList.remove("mobile-editing");
    }
    // 1. Reader TOC drawer
    else if ($("#reader-toc-drawer") && !$("#reader-toc-drawer").classList.contains("hidden")) {
      loadedChunks.comics?.closeReaderToc?.();
    }
    // 2. Comic reader -> back to comic detail
    else if (state.reader.open || ($("#comic-reader") && !$("#comic-reader").classList.contains("hidden"))) {
      loadedChunks.comics?.closeComicReader?.();
    }
    // 2.5 E-Book Reader overlay (popups -> 全屏退为非全屏 -> 退出到书架 -> 退出书房)
    else if ($("#book-reader-overlay") && !$("#book-reader-overlay").classList.contains("hidden")) {
      if ($("#bk-img-lightbox") && !$("#bk-img-lightbox").classList.contains("hidden")) {
        $("#bk-img-lightbox").classList.add("hidden");
      } else if ($("#bk-footnote-pop") && !$("#bk-footnote-pop").classList.contains("hidden")) {
        $("#bk-footnote-pop").classList.add("hidden");
      } else if ($("#bk-drawer") && !$("#bk-drawer").classList.contains("hidden")) {
        $("#bk-drawer").classList.add("hidden");
      } else if ($("#bk-tts-bar") && !$("#bk-tts-bar").classList.contains("hidden")) {
        $("#bk-tts-bar").classList.add("hidden");
        if ($("#btn-bk-tts")?.classList.contains("active")) $("#bk-tts-mini")?.classList.remove("hidden");
      } else if ($("#bk-typo-panel") && !$("#bk-typo-panel").classList.contains("hidden")) {
        $("#bk-typo-panel").classList.add("hidden");
        $("#btn-bk-typo")?.classList.remove("active");
      } else if (document.fullscreenElement || document.webkitFullscreenElement) {
        window.__novanasBooksAutoFsActive = false;
        (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
      } else {
        loadedChunks.books?.closeBookReader?.();
      }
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

  async function switchPage(name) {
    if (state.activePage === "memo" && memoState.dirty && !await saveCurrentMemoNow()) return;
    const scroller = $(".content-scroll");
    if (scroller && state.activePage) pageScrollMap.set(state.activePage, scroller.scrollTop);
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
    if (scroller) scroller.scrollTop = pageScrollMap.get(name) || 0;
    if (name !== "anime" && loadedChunks.anime) {
      loadedChunks.anime.stopIptvPlayer?.();
      loadedChunks.anime.stopAnimePlayer?.();
      loadedChunks.anime.stopSourcesPlayer?.();
      loadedChunks.anime.stopDramaPlayer?.();
    }
    if (name !== "camera" && loadedChunks.camera) {
      loadedChunks.camera.stopCameraPage?.();
    }
    if (name !== "bills" && loadedChunks.bills) {
      loadedChunks.bills.lockBillsPage?.({ silent: true });
    }
    if (name !== "memo" && typeof closeMemoStream === "function") {
      closeMemoStream();
    }
    syncSystemPolling();
    if (typeof syncNotesLive === "function") syncNotesLive();
    else if (name === "home") loadNotes();
    if (name === "files") loadFiles(state.currentDir);
    if (name === "media") loadMedia();
    if (name === "comics") {
      try {
        const ch = await loadPageChunk("comics");
        if (state.activePage === "comics") ch?.loadComics?.();
      } catch (_) {}
    }
    if (name === "books") {
      try {
        const ch = await loadPageChunk("books");
        if (state.activePage === "books") ch?.loadBooks?.();
      } catch (_) {}
    }
    if (name === "camera") {
      try {
        const ch = await loadPageChunk("camera");
        if (state.activePage === "camera") ch?.loadCameraPage?.();
      } catch (_) {}
    }
    if (name === "anime") {
      try {
        const ch = await loadPageChunk("anime");
        if (state.activePage === "anime") ch?.setMediaHubMode?.(hubShortcut);
      } catch (_) {}
    }
    if (name === "iptv") {
      try {
        const ch = await loadPageChunk("anime");
        if (state.activePage === "iptv") ch?.loadIptv?.(false);
      } catch (_) {}
    }
    if (name === "ai") initAiPage();
    if (name === "music") loadMusic();
    if (name === "games") {
      try {
        const ch = await loadPageChunk("games");
        if (state.activePage === "games") ch?.loadGames?.();
      } catch (_) {}
    }
    if (name === "ytdlp") {
      try {
        const ch = await loadPageChunk("ytdlp");
        if (state.activePage === "ytdlp") ch?.loadYtdlpTasks?.();
      } catch (_) {}
    }
    if (name === "memo") loadMemos();
    if (name === "bills") {
      try {
        const ch = await loadPageChunk("bills");
        if (state.activePage === "bills") ch?.loadBills?.();
      } catch (_) {}
    }
    if (name === "pets") {
      try {
        const ch = await loadPageChunk("pets");
        if (state.activePage === "pets") ch?.loadPetsPage?.();
      } catch (_) {}
    }
    if (name === "fitness") {
      try {
        const ch = await loadPageChunk("fitness");
        if (state.activePage === "fitness") ch?.loadFitnessDashboard?.();
      } catch (_) {}
    }
    if (name === "imgstudio") {
      try {
        const ch = await loadPageChunk("imgstudio");
        if (state.activePage === "imgstudio") ch?.initImageStudio?.();
      } catch (_) {}
    }
    if (name === "hot") {
      try {
        const ch = await loadPageChunk("hot-privacy-wol");
        if (state.activePage === "hot") ch?.loadHotTrends?.();
      } catch (_) {}
    }
    if (name === "privacy") {
      try {
        const ch = await loadPageChunk("hot-privacy-wol");
        if (state.activePage === "privacy") ch?.initPrivacyPage?.();
      } catch (_) {}
    }
    if (name === "pc") loadPcStatus();
    if (name === "connect") {
      try {
        const ch = await loadPageChunk("hot-privacy-wol");
        if (state.activePage === "connect") ch?.loadWolDevices?.();
      } catch (_) {}
    }
    if (name === "settings") {
      loadOpsPanel();
      if (typeof syncWallpaperManagerUI === "function") syncWallpaperManagerUI();
      try {
        const ch = await loadPageChunk("rootctl");
        if (state.activePage === "settings") ch?.loadRootctlStatus?.(true);
      } catch (_) {}
    }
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
      if (typeof applySystemData === "function") applySystemData(d);
    } catch (_) {}
  }
