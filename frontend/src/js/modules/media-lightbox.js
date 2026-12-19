  // ================= Media & Photos =================
  let mediaTimelineCache = null;
  let mediaTimelineRequest = 0;
  let mediaSearchTimer = null;
  let mediaWarmPollTimer = null;

  async function loadMedia() {
    if (state.mediaTab === "timeline") return loadMediaTimeline();
    try {
      state.mediaData = await api("/api/media");
      if (state.mediaTab !== "timeline") renderMedia();
    } catch (e) { toast(`扫描失败：${e.message}`); }
  }

  async function loadMediaTimeline(offset = 0, refresh = false, scroll = false) {
    clearTimeout(mediaSearchTimer);
    const req = ++mediaTimelineRequest;
    const current = () => req === mediaTimelineRequest && state.mediaTab === "timeline";
    const grid = $("#media-grid");
    if (grid && (!mediaTimelineCache || !grid.classList.contains("timeline-wall"))) {
      grid.classList.remove("photo-wall");
      grid.classList.add("timeline-wall");
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在按拍摄日期整理照片时间线…</div>`;
    }
    try {
      const params = new URLSearchParams({ limit: 120, offset, q: state.mediaSearch.trim() });
      if (refresh) params.set("refresh", "1");
      const page = await api(`/api/media/timeline?${params}`);
      if (!current()) return;
      if (offset && offset >= page.total) return loadMediaTimeline();
      mediaTimelineCache = page;
      renderMediaTimeline();
      if (scroll) grid?.scrollIntoView({ block: "start" });
    } catch (e) {
      if (!current()) return;
      toast(`时间线加载失败：${e.message}`);
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">时间线加载失败：${escapeHtml(e.message || "未知错误")}</div>`;
    }
  }

  function renderMediaTimeline() {
    const grid = $("#media-grid");
    if (!grid) return;
    grid.innerHTML = "";
    grid.classList.remove("photo-wall");
    grid.classList.add("timeline-wall");

    if (!mediaTimelineCache) {
      loadMediaTimeline();
      return;
    }
    const q = state.mediaSearch.trim().toLowerCase();
    const groups = Array.isArray(mediaTimelineCache.groups) ? mediaTimelineCache.groups : [];
    const filteredGroups = [];
    const flatPreview = [];

    for (const grp of groups) {
      const items = grp.items || [];
      if (!items.length) continue;
      filteredGroups.push({ ...grp, items });
      for (const it of items) {
        flatPreview.push({
          name: it.name,
          path: it.path,
          size: it.size || 0,
          mtime: it.taken_ts || 0,
          category: "image",
        });
      }
    }

    if (!filteredGroups.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${q ? "没有匹配的照片" : "暂无照片记录"}</div>`;
      return;
    }

    let flatIdx = 0;
    for (const grp of filteredGroups) {
      const sec = document.createElement("div");
      sec.className = "media-timeline-group";
      const exifCount = grp.items.filter((i) => i.date_source === "exif").length;
      sec.innerHTML = `
        <div class="media-timeline-head">
          <span class="media-timeline-date">${escapeHtml(grp.date || "未知日期")}</span>
          <span class="media-timeline-meta">${grp.items.length} 张${exifCount > 0 ? ` · <span class="media-exif-badge">EXIF</span>` : ""}</span>
        </div>
        <div class="media-timeline-grid"></div>
      `;
      const rowGrid = sec.querySelector(".media-timeline-grid");
      for (const item of grp.items) {
        const myIndex = flatIdx++;
        const tile = document.createElement("button");
        tile.type = "button";
        tile.className = "media-tile";
        const thumbUrl = item.thumb_url || `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.taken_ts || 0}`;
        tile.innerHTML = `
          <img src="${thumbUrl}" loading="lazy" decoding="async" alt="" onerror="this.style.opacity='0'" />
          <div class="media-caption">
            <div class="media-title">${escapeHtml(item.name)}</div>
            <div class="media-sub"><span>${item.date_source === "exif" ? "拍摄日期" : "修改日期"}</span><span>${fmtBytes(item.size || 0)}</span></div>
          </div>
        `;
        tile.onclick = () => openPreviewList(flatPreview, myIndex);
        rowGrid.appendChild(tile);
      }
      grid.appendChild(sec);
    }
    const { offset, limit, total, has_more } = mediaTimelineCache;
    if (offset || has_more) {
      const nav = document.createElement("nav");
      nav.className = "timeline-pager";
      nav.innerHTML = `<button class="btn btn-soft" type="button">上一页</button>
        <span>${offset + 1}–${offset + flatPreview.length} / ${total}</span>
        <button class="btn btn-soft" type="button">下一页</button>`;
      const [prev, next] = nav.querySelectorAll("button");
      prev.disabled = !offset;
      next.disabled = !has_more;
      prev.onclick = () => loadMediaTimeline(Math.max(0, offset - limit), false, true);
      next.onclick = () => loadMediaTimeline(offset + limit, false, true);
      grid.appendChild(nav);
    }
  }

  async function pollThumbWarmStatus() {
    const btn = $("#btn-media-warm-thumbs");
    try {
      const st = await api("/api/media/thumbs/status");
      if (btn) {
        if (st.running || (st.queued || 0) > 0) {
          btn.textContent = `预热中 ${st.processed || 0}/${(st.processed || 0) + (st.queued || 0)}`;
          btn.disabled = true;
          clearTimeout(mediaWarmPollTimer);
          mediaWarmPollTimer = setTimeout(pollThumbWarmStatus, 2500);
        } else {
          btn.textContent = "预热缩略图";
          btn.disabled = false;
        }
      }
    } catch (_) {
      if (btn) { btn.textContent = "预热缩略图"; btn.disabled = false; }
    }
  }

  $("#btn-media-warm-thumbs")?.addEventListener("click", async () => {
    const btn = $("#btn-media-warm-thumbs");
    if (btn) { btn.disabled = true; btn.textContent = "预热启动中…"; }
    try {
      const res = await api("/api/media/thumbs/warm", {
        method: "POST",
        body: JSON.stringify({ dir: "" }),
      });
      if ((res.enqueued || 0) > 0) {
        toast(`已后台排队预热 ${res.enqueued} 张缩略图`);
        pollThumbWarmStatus();
      } else {
        toast("所有照片缩略图均已就绪");
        if (btn) { btn.disabled = false; btn.textContent = "预热缩略图"; }
      }
    } catch (e) {
      toast(`缩略图预热失败：${e.message}`);
      if (btn) { btn.disabled = false; btn.textContent = "预热缩略图"; }
    }
  });

  function renderMedia() {
    const grid = $("#media-grid");
    if (state.mediaTab === "timeline") {
      renderMediaTimeline();
      return;
    }
    grid.classList.remove("timeline-wall");
    grid.innerHTML = "";
    const q = state.mediaSearch.trim().toLowerCase();
    const isPhoto = state.mediaTab === "photos";
    grid.classList.toggle("photo-wall", isPhoto);

    let list = isPhoto ? (state.mediaData.photos || []) : (state.mediaData.videos || []);
    if (!isPhoto && state.mediaTab !== "all-video") {
      list = list.filter((v) => v.folder === state.mediaTab);
    }
    if (q) list = list.filter((x) => x.name.toLowerCase().includes(q));

    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂无内容，可通过磁力下载或文件管理上传影片与照片</div>`;
      return;
    }

    for (const item of list) {
      const tile = document.createElement("button");
      tile.className = "media-tile";
      const thumbUrl = `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.mtime}`;
      tile.innerHTML = `
        <img src="${thumbUrl}" loading="lazy" decoding="async" alt="" onerror="this.style.opacity='0'" />
        ${isPhoto ? "" : `${item.has_sub ? `<span class="media-sub-badge" title="含外挂字幕">CC</span>` : ""}<span class="media-ext">${escapeHtml(item.ext)}</span><div class="play-pill">${ICON_PLAY_LG}</div>`}
        <div class="media-caption">
          <div class="media-title">${escapeHtml(item.name)}</div>
          <div class="media-sub"><span>${escapeHtml(item.folder)}</span><span>${fmtBytes(item.size)}</span></div>
        </div>
      `;
      tile.onclick = () => {
        const mapped = list.map((x) => ({ ...x, category: isPhoto ? "image" : "video" }));
        const idx = mapped.findIndex((x) => x.path === item.path);
        openPreviewList(mapped, idx >= 0 ? idx : 0);
      };
      grid.appendChild(tile);
    }
  }

  // ================= Lightbox & Swipe =================
  function openPreviewList(items, index) {
    state.previewList = items || [];
    state.previewIndex = Math.max(0, Math.min(index, state.previewList.length - 1));
    renderCurrentPreview();
  }

  const VIDEO_MODE_META = {
    raw: { label: "📦 原画直出", next: "remux" },
    remux: { label: "⚡ 实时转封装", next: "transcode" },
    transcode: { label: "🔄 兼容转码", next: "raw" },
  };
  const REMUX_DEFAULT_EXTS = /\.(mkv|mov|avi|flv|ts)$/i;

  const previewSub = {
    reqId: 0,
    videoPath: "",
    tracks: [],
    activeIdx: -1,
    offset: 0,
    size: (() => {
      try {
        const s = localStorage.getItem("novanas_sub_size");
        return ["sm", "md", "lg", "xl"].includes(s) ? s : "md";
      } catch (_) {
        return "md";
      }
    })(),
    blobUrls: [],
  };

  function clearPreviewSubBlobs() {
    while (previewSub.blobUrls.length) {
      const u = previewSub.blobUrls.pop();
      try { URL.revokeObjectURL(u); } catch (_) {}
    }
  }

  function closePreviewSubPanel() {
    $("#modal-sub-panel")?.classList.add("hidden");
  }

  function applyPreviewSubSize(sz) {
    const valid = ["sm", "md", "lg", "xl"].includes(sz) ? sz : "md";
    previewSub.size = valid;
    try { localStorage.setItem("novanas_sub_size", valid); } catch (_) {}
    const modal = $("#player-modal");
    if (modal) modal.dataset.subSize = valid;
    document.querySelectorAll("#modal-sub-sizes button[data-sub-size]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subSize === valid);
    });
  }

  function _parseSubTsSec(ts, centisec = false) {
    const m = String(ts || "").trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
    if (!m) return null;
    const h = Number(m[1] || 0);
    const mi = Number(m[2]);
    const s = Number(m[3]);
    const frac = m[4];
    let ms = 0;
    if (centisec && frac.length === 2) ms = Number(frac) * 10;
    else if (frac.length === 1) ms = Number(frac) * 100;
    else if (frac.length === 2) ms = Number(frac) * 10;
    else ms = Number(frac.slice(0, 3));
    return h * 3600 + mi * 60 + s + ms / 1000;
  }

  function _fmtVttTs(sec) {
    const totalMs = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(totalMs / 3600000);
    const mi = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
  }

  function convertLocalSubtitleToVtt(rawText, ext, offsetSec = 0) {
    const text = String(rawText || "").replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const e = String(ext || "").toLowerCase().replace(/^\./, "");
    if (e === "vtt") {
      const lines = text.split("\n");
      const out = [];
      if (!lines.length || !lines[0].startsWith("WEBVTT")) {
        out.push("WEBVTT", "");
      }
      let skipCue = false;
      for (const ln of lines) {
        if (skipCue && ln.trim()) continue;
        skipCue = false;
        if (ln.includes("-->")) {
          const [lpart, rpart] = ln.split("-->");
          const sSec = _parseSubTsSec(lpart);
          const rtoks = (rpart || "").trim().split(/\s+/);
          const eSec = rtoks.length ? _parseSubTsSec(rtoks[0]) : null;
          const rest = rtoks.length > 1 ? " " + rtoks.slice(1).join(" ") : "";
          if (sSec !== null && eSec !== null) {
            if (eSec + offsetSec <= 0) {
              if (out.at(-1)?.trim() && !out.at(-1).startsWith("WEBVTT")) out.pop();
              skipCue = true;
              continue;
            }
            const ns = Math.max(0, sSec + offsetSec);
            const ne = Math.max(ns + 0.05, eSec + offsetSec);
            out.push(`${_fmtVttTs(ns)} --> ${_fmtVttTs(ne)}${rest}`);
            continue;
          }
        }
        out.push(ln);
      }
      return out.join("\n").trimEnd() + "\n";
    }

    const cues = [];
    if (e === "ass" || e === "ssa") {
      let inEvents = false;
      let cStart = 1, cEnd = 2, cText = 9, cCount = 10;
      for (const rawLn of text.split("\n")) {
        const ln = rawLn.trim();
        if (!ln || ln.startsWith(";")) continue;
        if (ln.startsWith("[") && ln.endsWith("]")) {
          inEvents = ln.toLowerCase() === "[events]";
          continue;
        }
        if (!inEvents) continue;
        const low = ln.toLowerCase();
        if (low.startsWith("format:")) {
          const cols = ln.slice(7).split(",").map((c) => c.trim().toLowerCase());
          cCount = cols.length;
          if (cols.includes("start")) cStart = cols.indexOf("start");
          if (cols.includes("end")) cEnd = cols.indexOf("end");
          if (cols.includes("text")) cText = cols.indexOf("text");
          continue;
        }
        if (low.startsWith("dialogue:")) {
          const payload = ln.slice(9).trimStart();
          const maxIdx = Math.max(cCount - 1, cText);
          const parts = [];
          let pos = 0;
          for (let k = 0; k < maxIdx; k++) {
            const idx = payload.indexOf(",", pos);
            if (idx < 0) break;
            parts.push(payload.slice(pos, idx));
            pos = idx + 1;
          }
          parts.push(payload.slice(pos));
          if (parts.length <= Math.max(cStart, cEnd, cText)) continue;
          const sSec = _parseSubTsSec(parts[cStart], true);
          const eSec = _parseSubTsSec(parts[cEnd], true);
          const rawBody = parts[cText] || "";
          if (sSec === null || eSec === null || /\{\\[^}]*\\p[1-9]|\{\\p[1-9]/.test(rawBody)) continue;
          const body = rawBody
            .replace(/\{[^}]*\}/g, "")
            .replace(/\\N|\\n/g, "\n")
            .replace(/\\h/g, "\u00a0")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean)
            .join("\n");
          if (!body) continue;
          const ns = sSec + offsetSec;
          const ne = eSec + offsetSec;
          if (ne <= 0) continue;
          cues.push([Math.max(0, ns), Math.max(Math.max(0, ns) + 0.05, ne), body]);
        }
      }
      cues.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    } else {
      const blocks = text.trim().split(/\n{2,}/);
      for (const blk of blocks) {
        const blines = blk.split("\n").filter((x) => x.trim() !== "");
        if (!blines.length) continue;
        let tsIdx = -1;
        for (let i = 0; i < Math.min(3, blines.length); i++) {
          if (blines[i].includes("-->")) { tsIdx = i; break; }
        }
        if (tsIdx < 0) continue;
        const [lpart, rpart] = blines[tsIdx].split("-->");
        const sSec = _parseSubTsSec(lpart);
        const rtoks = (rpart || "").trim().split(/\s+/);
        const eSec = rtoks.length ? _parseSubTsSec(rtoks[0]) : null;
        if (sSec === null || eSec === null) continue;
        const body = blines
          .slice(tsIdx + 1)
          .join("\n")
          .replace(/\{\\[^}]*\}/g, "")
          .replace(/<\/?font[^>]*>/gi, "")
          .trim();
        if (!body) continue;
        const ns = sSec + offsetSec;
        const ne = eSec + offsetSec;
        if (ne <= 0) continue;
        cues.push([Math.max(0, ns), Math.max(Math.max(0, ns) + 0.05, ne), body]);
      }
    }

    const out = ["WEBVTT", ""];
    for (const [s, en, body] of cues) {
      out.push(`${_fmtVttTs(s)} --> ${_fmtVttTs(en)}`, body, "");
    }
    return out.join("\n");
  }

  async function decodeSubtitleFile(file) {
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (u8.length >= 2 && ((u8[0] === 0xff && u8[1] === 0xfe) || (u8[0] === 0xfe && u8[1] === 0xff))) {
      try { return new TextDecoder("utf-16").decode(u8); } catch (_) {}
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(u8);
    } catch (_) {
      for (const enc of ["gb18030", "big5", "shift_jis"]) {
        try { return new TextDecoder(enc, { fatal: true }).decode(u8); } catch (_) {}
      }
      return new TextDecoder("utf-8").decode(u8);
    }
  }

  function syncPreviewSubUi() {
    const btn = $("#modal-sub-btn");
    const listEl = $("#modal-sub-list");
    const offsetEl = $("#modal-sub-offset-reset");
    const hasActive = previewSub.activeIdx >= 0 && previewSub.activeIdx < previewSub.tracks.length;
    if (btn) {
      btn.classList.toggle("active", hasActive);
      if (hasActive) {
        btn.textContent = "💬 字幕 · 开";
      } else if (previewSub.tracks.length > 0) {
        btn.textContent = `💬 字幕 (${previewSub.tracks.length})`;
      } else {
        btn.textContent = "💬 字幕";
      }
    }
    if (offsetEl) {
      const v = Number(previewSub.offset || 0);
      offsetEl.textContent = `${v > 0 ? "+" : ""}${v.toFixed(1)}s`;
    }
    applyPreviewSubSize(previewSub.size);
    if (!listEl) return;

    const rows = [];
    rows.push(`
      <button type="button" class="sub-track-item${!hasActive ? " active" : ""}" data-sub-idx="-1">
        <span class="sub-track-main">
          <span class="sub-track-label">关闭字幕</span>
        </span>
        <span class="sub-track-badge">${!hasActive ? "当前" : "关"}</span>
      </button>
    `);
    previewSub.tracks.forEach((tr, idx) => {
      const active = idx === previewSub.activeIdx;
      const showSubName = tr.name && tr.name !== tr.label;
      rows.push(`
        <button type="button" class="sub-track-item${active ? " active" : ""}" data-sub-idx="${idx}">
          <span class="sub-track-main">
            <span class="sub-track-label">${escapeHtml(tr.label || tr.name || "外挂字幕")}</span>
            ${showSubName ? `<span class="sub-track-name">${escapeHtml(tr.name)}</span>` : ""}
          </span>
          <span class="sub-track-badge">${escapeHtml((tr.ext || "vtt").toUpperCase())}</span>
        </button>
      `);
    });
    if (!previewSub.tracks.length) {
      rows.push(`<div class="sub-empty-hint">未在视频同目录发现同名或 Subs 外挂字幕（支持 .srt / .vtt / .ass / .ssa），可点击右上角「本地加载」。</div>`);
    }
    listEl.innerHTML = rows.join("");
    listEl.querySelectorAll("button[data-sub-idx]").forEach((el) => {
      el.onclick = () => {
        const idx = Number(el.dataset.subIdx);
        previewSub.activeIdx = Number.isFinite(idx) ? idx : -1;
        const vid = $("#modal-body video");
        if (vid) applyPreviewSubtitleTrack(vid);
        else syncPreviewSubUi();
      };
    });
  }

  function applyPreviewSubtitleTrack(videoEl) {
    if (!videoEl) {
      syncPreviewSubUi();
      return;
    }
    // Remove previous track DOM nodes and disable existing textTracks
    videoEl.querySelectorAll("track[data-novanas-sub]").forEach((t) => t.remove());
    if (videoEl.textTracks) {
      for (let i = 0; i < videoEl.textTracks.length; i++) {
        try { videoEl.textTracks[i].mode = "disabled"; } catch (_) {}
      }
    }
    clearPreviewSubBlobs();

    const tr = previewSub.activeIdx >= 0 ? previewSub.tracks[previewSub.activeIdx] : null;
    if (tr) {
      let srcUrl = "";
      const offset = (previewSub.offset || 0) - Number(videoEl.dataset.startSec || 0);
      if (tr.local) {
        const vttText = convertLocalSubtitleToVtt(tr.rawText, tr.ext, offset);
        const blob = new Blob([vttText], { type: "text/vtt;charset=utf-8" });
        srcUrl = URL.createObjectURL(blob);
        previewSub.blobUrls.push(srcUrl);
      } else {
        const params = new URLSearchParams();
        params.set("path", tr.path);
        if (tr.token) params.set("token", tr.token);
        if (offset) params.set("offset", String(offset));
        params.set("_t", String(Date.now()));
        srcUrl = `/api/files/subtitle?${params.toString()}`;
      }

      const trackEl = document.createElement("track");
      trackEl.dataset.novanasSub = "1";
      trackEl.kind = "subtitles";
      trackEl.label = tr.label || tr.name || "外挂字幕";
      trackEl.srclang = tr.lang || "zh";
      trackEl.src = srcUrl;
      trackEl.default = true;

      const enforceShowing = () => {
        if (!trackEl.isConnected) return;
        try {
          if (videoEl.textTracks) {
            for (let i = 0; i < videoEl.textTracks.length; i++) {
              const tt = videoEl.textTracks[i];
              tt.mode = tt === trackEl.track ? "showing" : "disabled";
            }
          }
          if (trackEl.track) trackEl.track.mode = "showing";
        } catch (_) {}
      };
      trackEl.addEventListener("load", enforceShowing, { once: true });
      videoEl.addEventListener("loadedmetadata", enforceShowing, { once: true });
      videoEl.appendChild(trackEl);
      enforceShowing();
      setTimeout(enforceShowing, 120);
    }
    syncPreviewSubUi();
  }

  async function loadPreviewSubtitles(item, videoEl, preserve = false) {
    if (preserve && previewSub.videoPath === item.path && previewSub.tracks.length) {
      applyPreviewSubtitleTrack(videoEl);
      return;
    }
    const myReq = ++previewSub.reqId;
    clearPreviewSubBlobs();
    previewSub.videoPath = item.path || "";
    previewSub.tracks = [];
    previewSub.activeIdx = -1;
    previewSub.offset = 0;
    syncPreviewSubUi();

    try {
      const q = new URLSearchParams({ path: item.path || "" });
      if (item.token) q.set("token", item.token);
      const data = await api(`/api/files/subtitles?${q.toString()}`);
      if (myReq !== previewSub.reqId || !videoEl || !videoEl.isConnected) return;
      previewSub.tracks = Array.isArray(data.subtitles) ? data.subtitles : [];
      const defIdx = typeof data.default_index === "number" ? data.default_index : -1;
      previewSub.activeIdx = defIdx >= 0 && defIdx < previewSub.tracks.length ? defIdx : -1;
      applyPreviewSubtitleTrack(videoEl);
      if (previewSub.activeIdx >= 0) {
        const picked = previewSub.tracks[previewSub.activeIdx];
        toast(`已加载外挂字幕：${picked.name}`);
      }
    } catch (_) {
      if (myReq === previewSub.reqId) syncPreviewSubUi();
    }
  }

  function releasePreviewVideo() {
    const vid = $("#modal-body video");
    if (!vid) return;
    vid.onerror = null;
    vid.pause();
    vid.removeAttribute("src");
    vid.load();
  }

  function renderCurrentPreview(forcedVideoMode = "", opts = {}) {
    const item = state.previewList[state.previewIndex];
    if (!item) return;
    const rawUrl = `/api/files/raw?path=${encodeURIComponent(item.path)}`;
    const dlUrl = `${rawUrl}&download=1`;
    const shareUrl = `${location.origin}${rawUrl}&token=${encodeURIComponent(item.token || "")}`;

    state.activeModalLink = shareUrl;
    const counter = state.previewList.length > 1 ? ` · ${state.previewIndex + 1}/${state.previewList.length}` : "";
    $("#modal-title").textContent = `${item.name}${counter}`;
    $("#modal-download").href = dlUrl;
    $("#modal-prev").classList.toggle("hidden", state.previewList.length <= 1);
    $("#modal-next").classList.toggle("hidden", state.previewList.length <= 1);

    const modeBtn = $("#modal-video-mode");
    const subBtn = $("#modal-sub-btn");
    const body = $("#modal-body");
    releasePreviewVideo();
    closePreviewSubPanel();
    if (item.category === "video") {
      const mode = forcedVideoMode || (REMUX_DEFAULT_EXTS.test(item.path || item.name || "") ? "remux" : "raw");
      const startSec = mode !== "raw" && opts.resumeTime > 1 ? Number(opts.resumeTime.toFixed(2)) : 0;
      const ssParam = startSec ? `&ss=${startSec}` : "";
      const position = (video) => video?.readyState && Number.isFinite(video.currentTime)
        ? startSec + video.currentTime : opts.resumeTime || 0;
      const playUrl = mode === "raw"
        ? rawUrl
        : `/api/files/remux?path=${encodeURIComponent(item.path)}&mode=${mode}${ssParam}`;
      if (subBtn) subBtn.classList.remove("hidden");
      if (modeBtn) {
        modeBtn.classList.remove("hidden");
        modeBtn.textContent = VIDEO_MODE_META[mode].label;
        modeBtn.onclick = () => {
          const nxt = VIDEO_MODE_META[mode].next;
          const curVid = body.querySelector("video");
          const curTime = position(curVid);
          toast(`切换为：${VIDEO_MODE_META[nxt].label}`);
          renderCurrentPreview(nxt, { preserveSub: true, resumeTime: curTime });
        };
      }
      body.innerHTML = `<video src="${playUrl}" controls autoplay playsinline></video>`;
      const vid = body.querySelector("video");
      if (vid) {
        vid.dataset.startSec = String(startSec);
        if (mode !== "raw" && modeBtn) {
          watchMediaQueue(modeBtn, () => vid.isConnected && !vid.error && vid.readyState < 1);
        }
        const savedVol = getSavedVideoVolume();
        if (savedVol !== null) {
          try { vid.volume = savedVol; } catch (_) {}
        }
        if (mode === "raw" && opts.resumeTime && opts.resumeTime > 1) {
          vid.addEventListener("loadedmetadata", () => {
            try {
              if (Number.isFinite(vid.duration) && opts.resumeTime < vid.duration - 1) {
                vid.currentTime = opts.resumeTime;
              }
            } catch (_) {}
          }, { once: true });
        }
        if (mode !== "transcode") {
          let noVideoSwitched = false;
          const checkNoVideoTrack = () => {
            if (noVideoSwitched || !vid.isConnected) return;
            if (vid.videoWidth > 0) return;
            if (!vid.paused && vid.readyState >= 2 && vid.currentTime >= 0.35) {
              noVideoSwitched = true;
              const t = position(vid);
              toast("检测到浏览器不支持该视频编码（无画面），已自动切换「🔄 兼容转码」");
              renderCurrentPreview("transcode", { preserveSub: true, resumeTime: t });
            }
          };
          vid.addEventListener("timeupdate", checkNoVideoTrack);
          vid.addEventListener("playing", () => setTimeout(checkNoVideoTrack, 550), { once: true });
        }
        vid.onerror = () => {
          if (mode === "transcode") {
            toast("兼容转码失败，请尝试切换「📦 原画直出」或下载本地播放");
          } else if (mode === "remux") {
            toast("实时转封装播放失败，可点右上角切换「🔄 兼容转码」");
          } else if (mode === "raw") {
            toast("原画格式浏览器不兼容，点右上角可切换「⚡ 实时转封装」或「🔄 兼容转码」");
          }
        };
        loadPreviewSubtitles(item, vid, !!opts.preserveSub);
      }
    } else if (/\.pdf$/i.test(item.name || item.path || "")) {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
      if (modeBtn) {
        modeBtn.classList.remove("hidden");
        modeBtn.textContent = "↗ 新标签页打开";
        modeBtn.onclick = () => window.open(rawUrl, "_blank");
      }
      body.innerHTML = `<iframe class="pdf-preview-frame" src="${rawUrl}#view=FitH" title="${escapeHtml(item.name || "PDF 预览")}"></iframe>`;
    } else if (item.category === "audio") {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
      if (modeBtn) modeBtn.classList.add("hidden");
      body.innerHTML = `<div style="text-align:center;width:100%;padding:32px;">${svgFileIcon("audio", 56)}<div style="margin-top:20px;"><audio src="${rawUrl}" controls autoplay style="width:88%;max-width:480px;"></audio></div></div>`;
    } else {
      previewSub.reqId++;
      clearPreviewSubBlobs();
      if (subBtn) subBtn.classList.add("hidden");
      if (modeBtn) modeBtn.classList.add("hidden");
      body.innerHTML = `<img src="${rawUrl}" alt="" decoding="async" />`;
    }
    $("#player-modal").classList.remove("hidden");
    syncNavGuard();

    if (state.previewList.length > 1) {
      [-1, 1].forEach((offset) => {
        const nb = state.previewList[(state.previewIndex + offset + state.previewList.length) % state.previewList.length];
        if (nb && nb.category === "image") {
          const pre = new Image();
          pre.src = `/api/files/raw?path=${encodeURIComponent(nb.path)}`;
        }
      });
    }
  }

  function stepPreview(delta) {
    if (state.previewList.length <= 1) return;
    resetLbZoom(false);
    state.previewIndex = (state.previewIndex + delta + state.previewList.length) % state.previewList.length;
    renderCurrentPreview();
  }

  const lbZoom = { scale: 1, tx: 0, ty: 0 };
  function resetLbZoom(animate = false) {
    lbZoom.scale = 1;
    lbZoom.tx = 0;
    lbZoom.ty = 0;
    const img = $("#modal-body img");
    if (img) {
      img.style.transition = animate ? "transform 0.2s ease" : "none";
      img.style.transform = "";
    }
  }
  function applyLbZoom(animate = false) {
    const img = $("#modal-body img");
    if (!img) return;
    const maxPanX = Math.max(0, (img.offsetWidth * lbZoom.scale - window.innerWidth) / 2 + 80);
    const maxPanY = Math.max(0, (img.offsetHeight * lbZoom.scale - window.innerHeight) / 2 + 80);
    if (lbZoom.scale <= 1.01) {
      lbZoom.scale = 1;
      lbZoom.tx = 0;
      lbZoom.ty = 0;
    } else {
      lbZoom.tx = Math.max(-maxPanX, Math.min(maxPanX, lbZoom.tx));
      lbZoom.ty = Math.max(-maxPanY, Math.min(maxPanY, lbZoom.ty));
    }
    img.style.transition = animate ? "transform 0.2s ease" : "none";
    img.style.transform = lbZoom.scale === 1 ? "" : `translate3d(${lbZoom.tx}px, ${lbZoom.ty}px, 0) scale(${lbZoom.scale})`;
  }

  function closePreview() {
    releasePreviewVideo();
    resetLbZoom(false);
    hidePreviewVideoOsd();
    previewSub.reqId++;
    previewSub.videoPath = "";
    previewSub.tracks = [];
    previewSub.activeIdx = -1;
    previewSub.offset = 0;
    clearPreviewSubBlobs();
    closePreviewSubPanel();
    $("#modal-sub-btn")?.classList.add("hidden");
    $("#modal-body").innerHTML = "";
    $("#player-modal").classList.add("hidden");
    state.previewList = [];
    state.previewIndex = -1;
  }
