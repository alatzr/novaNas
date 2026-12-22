  // ================= IPTV Live TV =================
  let iptvPlayVersion = 0;
  let iptvVisibleChannels = [];
  function stopIptvPlayer() {
    iptvPlayVersion++;
    $("#iptv-live-dot")?.classList.add("hidden");
    if (state.iptv.hls) {
      try { state.iptv.hls.destroy(); } catch (_) {}
      state.iptv.hls = null;
    }
    const v = $("#iptv-video");
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
  }

  function renderIptvRecentBar() {
    const bar = $("#iptv-recent-bar");
    if (!bar) return;
    const prefs = loadCinemaPrefs();
    const rec = Array.isArray(prefs.recentIptv) ? prefs.recentIptv : [];
    if (!rec.length) {
      bar.classList.add("hidden");
      bar.replaceChildren();
      return;
    }
    bar.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    const lbl = document.createElement("span");
    lbl.className = "iptv-recent-label";
    lbl.textContent = "最近:";
    frag.appendChild(lbl);
    for (const item of rec) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "iptv-recent-pill";
      btn.textContent = item.name;
      btn.addEventListener("click", () => {
        const ch = state.iptv.channels.find((c) => c.id === item.id);
        if (ch) playIptvChannel(ch, 0);
        else toast("当前源中暂未找到该频道");
      });
      frag.appendChild(btn);
    }
    bar.replaceChildren(frag);
  }

  function rememberIptvChannel(ch) {
    if (!ch || !ch.id) return;
    const prefs = loadCinemaPrefs();
    const rec = Array.isArray(prefs.recentIptv) ? prefs.recentIptv : [];
    const next = [{ id: ch.id, name: ch.name }].concat(rec.filter((x) => x.id !== ch.id)).slice(0, 10);
    saveCinemaPrefs({ recentIptv: next });
    renderIptvRecentBar();
  }

  function stepIptvChannel(delta) {
    const list = iptvVisibleChannels.length ? iptvVisibleChannels : state.iptv.channels;
    if (!list.length) return;
    const curId = state.iptv.currentChannel ? state.iptv.currentChannel.id : "";
    let idx = list.findIndex((c) => c.id === curId);
    if (idx < 0) idx = 0;
    else idx = (idx + delta + list.length) % list.length;
    playIptvChannel(list[idx], 0);
  }

  let iptvLoadSeq = 0;
  async function loadIptv(forceRefresh = false, sourceOverride = "", favoriteId = "") {
    const seq = ++iptvLoadSeq;
    const viewSeq = favoriteViewSeq;
    const listEl = $("#iptv-channels");
    listEl.innerHTML = `<div class="empty-state">正在加载直播频道列表...</div>`;
    try {
      const sid = sourceOverride || $("#iptv-source-select").value || state.iptv.activeSource;
      const data = await api(`/api/iptv/channels?source=${encodeURIComponent(sid)}&refresh=${forceRefresh ? "1" : "0"}`);
      if (seq !== iptvLoadSeq) return;
      state.iptv.loaded = true;
      state.iptv.activeSource = data.active_source || sid;
      state.iptv.customUrl = data.custom_url || "";
      state.iptv.groups = data.groups || [];
      state.iptv.channels = data.channels || [];
      state.iptv.favorites = data.favorites || [];
      $("#iptv-source-select").value = state.iptv.activeSource;
      renderIptvRecentBar();
      renderIptvGroups();
      renderIptvChannels();
      if (favoriteId && viewSeq === favoriteViewSeq && state.activePage === "anime") {
        const channel = state.iptv.channels.find((ch) => ch.id === favoriteId);
        if (channel) playIptvChannel(channel);
        else toast("当前直播源已无此收藏频道");
      }
    } catch (e) {
      if (seq !== iptvLoadSeq) return;
      listEl.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderIptvGroups() {
    const box = $("#iptv-groups");
    box.innerHTML = "";
    const tabs = [
      { id: "ALL", label: `全部 (${state.iptv.channels.length})` },
      { id: "FAV", label: `★ 收藏 (${state.iptv.favorites.length})` },
      ...state.iptv.groups.map((g) => ({ id: g, label: g })),
    ];
    for (const t of tabs) {
      const btn = document.createElement("button");
      btn.className = `dir-pill ${state.iptv.activeGroup === t.id ? "active" : ""}`;
      btn.textContent = t.label;
      btn.onclick = () => {
        state.iptv.activeGroup = t.id;
        renderIptvGroups();
        renderIptvChannels();
      };
      box.appendChild(btn);
    }
  }

  let _lastActiveIptvBtn = null;
  function renderIptvChannels() {
    const box = $("#iptv-channels");
    const q = ($("#iptv-search").value || "").trim().toLowerCase();
    let list = state.iptv.channels;
    if (state.iptv.activeGroup === "FAV") {
      list = list.filter((c) => state.iptv.favorites.includes(c.id));
    } else if (state.iptv.activeGroup !== "ALL") {
      list = list.filter((c) => c.group === state.iptv.activeGroup);
    }
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));
    iptvVisibleChannels = list.slice(0, 300);

    _lastActiveIptvBtn = null;
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">暂无匹配频道</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const ch of iptvVisibleChannels) {
      const isCur = state.iptv.currentChannel && state.iptv.currentChannel.id === ch.id;
      const btn = document.createElement("button");
      btn.className = `iptv-ch-btn ${isCur ? "active" : ""}`;
      btn.dataset.chId = ch.id;
      const logoHtml = ch.logo
        ? `<img class="iptv-ch-logo" src="${escapeHtml(ch.logo)}" loading="lazy" decoding="async" alt="" onerror="this.style.display='none'" />`
        : "";
      const star = state.iptv.favorites.includes(ch.id) ? "★ " : "";
      btn.innerHTML = `${logoHtml}<span class="iptv-ch-name">${star}${escapeHtml(ch.name)}</span><span class="iptv-ch-lines">${ch.urls.length} 线</span>`;
      btn.onclick = () => playIptvChannel(ch, 0);
      if (isCur) _lastActiveIptvBtn = btn;
      frag.appendChild(btn);
    }
    box.appendChild(frag);
  }

  function _syncActiveIptvChannelO1(chId) {
    if (_lastActiveIptvBtn && _lastActiveIptvBtn.isConnected) {
      _lastActiveIptvBtn.classList.remove("active");
    }
    _lastActiveIptvBtn = null;
    const btns = document.querySelectorAll("#iptv-channels .iptv-ch-btn");
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].dataset.chId === chId) {
        btns[i].classList.add("active");
        _lastActiveIptvBtn = btns[i];
        break;
      }
    }
  }

  async function playIptvChannel(ch, lineIdx = 0) {
    if (!ch || !ch.urls || !ch.urls.length) return;
    stopIptvPlayer();
    const safeIdx = ((lineIdx % ch.urls.length) + ch.urls.length) % ch.urls.length;
    state.iptv.currentChannel = ch;
    state.iptv.lineIndex = safeIdx;

    $("#iptv-placeholder").classList.add("hidden");
    $("#iptv-now-title").textContent = `${ch.name}（线路 ${safeIdx + 1}/${ch.urls.length}）`;
    $("#iptv-now-status").textContent = "正在缓冲直播流...";

    const favBtn = $("#btn-iptv-fav");
    favBtn.classList.remove("hidden");
    const isFav = state.iptv.favorites.includes(ch.id);
    favBtn.textContent = isFav ? "★ 已收藏" : "☆ 收藏";
    favBtn.className = `btn btn-xs ${isFav ? "btn-primary" : "btn-soft"}`;

    $("#btn-iptv-next-line").classList.toggle("hidden", ch.urls.length <= 1);
    const linesBar = $("#iptv-lines-bar");
    linesBar.classList.toggle("hidden", ch.urls.length <= 1);
    linesBar.innerHTML = "";
    if (ch.urls.length > 1) {
      ch.urls.forEach((_, idx) => {
        const b = document.createElement("button");
        b.className = `dir-pill ${idx === safeIdx ? "active" : ""}`;
        b.textContent = `线路 ${idx + 1}`;
        b.onclick = () => playIptvChannel(ch, idx);
        linesBar.appendChild(b);
      });
    }

    _syncActiveIptvChannelO1(ch.id);
    rememberIptvChannel(ch);

    const rawUrl = ch.urls[safeIdx];
    const proxyUrl = `/api/iptv/stream?url=${encodeURIComponent(rawUrl)}`;
    const video = $("#iptv-video");

    const markLive = () => {
      $("#iptv-now-status").textContent = `直播中 · ${ch.group}`;
      $("#iptv-live-dot")?.classList.remove("hidden");
    };

    const tryNextLine = (reason) => {
      if (state.iptv.currentChannel?.id !== ch.id || state.iptv.lineIndex !== safeIdx) return;
      $("#iptv-live-dot")?.classList.add("hidden");
      if (safeIdx + 1 < ch.urls.length) {
        $("#iptv-now-status").textContent = `线路 ${safeIdx + 1} 不可用，自动切换线路 ${safeIdx + 2}...`;
        playIptvChannel(ch, safeIdx + 1);
      } else {
        $("#iptv-now-status").textContent = `播放失败（${reason}），可尝试切换其他源或频道`;
      }
    };

    const playVersion = iptvPlayVersion;
    await loadHls();
    if (playVersion !== iptvPlayVersion) return;
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: true,
        manifestLoadingTimeOut: 12000,
        fragLoadingTimeOut: 12000,
        xhrSetup: (xhr) => { xhr.withCredentials = true; },
      });
      state.iptv.hls = hls;
      hls.loadSource(proxyUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        markLive();
        video.play().catch(() => {});
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal) {
          hls.destroy();
          state.iptv.hls = null;
          tryNextLine(data.details || "流不可用");
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = proxyUrl;
      video.onloadedmetadata = () => {
        markLive();
        video.play().catch(() => {});
      };
      video.onerror = () => tryNextLine("格式不支持或源失效");
    } else {
      video.src = proxyUrl;
      video.play().catch(() => {});
      markLive();
    }
  }

  // IPTV Event Bindings (bound lazily when anime/iptv chunk loads)
  $("#iptv-source-select")?.addEventListener("change", async (e) => {
    const sid = e.target.value;
    await api("/api/iptv/config", { method: "POST", body: JSON.stringify({ active_source: sid }) }).catch(() => {});
    loadIptv(false, sid);
  });
  $("#btn-iptv-refresh")?.addEventListener("click", () => {
    toast("正在强制刷新直播源...");
    loadIptv(true);
  });
  $("#btn-iptv-custom")?.addEventListener("click", async () => {
    const url = prompt("请输入自定义 M3U / TXT 直播源 URL：", state.iptv.customUrl || "");
    if (!url || !url.trim()) return;
    try {
      await api("/api/iptv/config", { method: "POST", body: JSON.stringify({ active_source: "custom", custom_url: url.trim() }) });
      $("#iptv-source-select").value = "custom";
      toast("已保存自定义直播源");
      loadIptv(true, "custom");
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-iptv-copy-m3u")?.addEventListener("click", () => {
    copyText(`http://${state.ip}:${location.port || 8888}/api/iptv/playlist.m3u`);
  });
  let _iptvSearchTimer = null;
  $("#iptv-search")?.addEventListener("input", () => {
    clearTimeout(_iptvSearchTimer);
    _iptvSearchTimer = setTimeout(renderIptvChannels, 150);
  });
  $("#btn-iptv-prev-ch")?.addEventListener("click", () => stepIptvChannel(-1));
  $("#btn-iptv-next-ch")?.addEventListener("click", () => stepIptvChannel(1));
  $("#btn-iptv-next-line")?.addEventListener("click", () => {
    if (state.iptv.currentChannel) playIptvChannel(state.iptv.currentChannel, state.iptv.lineIndex + 1);
  });
  $("#btn-iptv-fav")?.addEventListener("click", async () => {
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
