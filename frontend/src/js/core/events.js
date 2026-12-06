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
      loadThumbStats();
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
