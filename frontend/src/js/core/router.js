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

  window.addEventListener("popstate", async () => {
    if (!hasBackTarget()) return;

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

  async function switchPage(name) {
    if (state.activePage === "memo" && memoState.dirty && !await saveCurrentMemoNow()) return;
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
    syncSystemPolling();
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
      if (typeof applySystemData === "function") applySystemData(d);
    } catch (_) {}
  }
