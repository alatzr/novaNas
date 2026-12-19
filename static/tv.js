(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const tv = {
    tab: "home",
    videos: [],
    photos: [],
    groups: [],
    channels: [],
    favorites: [],
    activeGroup: "ALL",
    activeFolder: "ALL",
    playerMode: null, // 'live' | 'vod'
    liveList: [],
    liveIdx: 0,
    liveLineIdx: 0,
    hls: null,
    osdTimer: null,
    slideIdx: 0,
    slideTimer: null,
    slidePaused: false,
  };

  function fmtBytes(n) {
    if (!n) return "";
    const u = ["B", "KB", "MB", "GB"];
    let i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
  }

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function mediaThumbUrl(item) {
    return `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.mtime}&token=${encodeURIComponent(item.token || "")}`;
  }

  function mediaRawUrl(item) {
    return `/api/files/raw?path=${encodeURIComponent(item.path)}&token=${encodeURIComponent(item.token || "")}`;
  }

  function switchTab(name) {
    tv.tab = name;
    $$(".tv-page").forEach((p) => p.classList.remove("active"));
    const target = $(`#tv-page-${name}`);
    if (target) target.classList.add("active");
    $$(".tv-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tvTab === name));
    $(".tv-stage").scrollTop = 0;
  }

  function makeVideoCard(v) {
    const btn = document.createElement("button");
    btn.className = "tv-poster-card focusable";
    btn.tabIndex = 0;
    btn.innerHTML = `
      <img src="${mediaThumbUrl(v)}" loading="lazy" alt="" onerror="this.style.opacity='0'" />
      <div class="tv-poster-cap">
        <div class="tv-poster-title">${esc(v.name)}</div>
        <div class="tv-poster-sub">${esc(v.folder)} · ${fmtBytes(v.size)}</div>
      </div>
    `;
    btn.onclick = () => playVod(v);
    return btn;
  }

  function makeChannelCard(ch, listRef, idxInList) {
    const btn = document.createElement("button");
    btn.className = "tv-ch-card focusable";
    btn.tabIndex = 0;
    const logo = ch.logo ? `<img class="tv-ch-logo" src="${esc(ch.logo)}" loading="lazy" alt="" onerror="this.style.display='none'" />` : "";
    btn.innerHTML = `${logo}<div class="tv-ch-info"><div class="tv-ch-name">${esc(ch.name)}</div><div class="tv-ch-grp">${esc(ch.group)} · ${ch.urls.length} 线路</div></div>`;
    btn.onclick = () => playLive(listRef, idxInList, 0);
    return btn;
  }

  function makePhotoCard(p, idx) {
    const btn = document.createElement("button");
    btn.className = "tv-photo-card focusable";
    btn.tabIndex = 0;
    btn.innerHTML = `<img src="${mediaThumbUrl(p)}" loading="lazy" alt="" />`;
    btn.onclick = () => startSlideshow(idx);
    return btn;
  }

  async function loadAll() {
    try {
      const res = await fetch("/api/tv/home");
      const data = await res.json();
      tv.videos = data.videos || [];
      tv.photos = data.photos || [];
      tv.groups = data.iptv?.groups || [];
      tv.channels = data.iptv?.channels || [];
      tv.favorites = data.iptv?.favorites || [];
      renderHome();
      renderLivePage();
      renderMoviesPage();
      renderPhotosPage();
      const first = $("#tv-hero-play");
      if (first) first.focus();
    } catch (e) {
      $("#tv-hero-title").textContent = "加载失败，请检查 NAS 网络";
      $("#tv-hero-sub").textContent = String(e);
    }
  }

  function renderHome() {
    if (tv.videos.length) {
      const v0 = tv.videos[0];
      $("#tv-hero").style.backgroundImage = `url("${mediaThumbUrl(v0)}")`;
      $("#tv-hero-title").textContent = v0.name;
      $("#tv-hero-sub").textContent = `本地影片 · ${v0.folder} · ${fmtBytes(v0.size)}`;
      $("#tv-hero-play").onclick = () => playVod(v0);
    } else if (tv.channels.length) {
      $("#tv-hero-title").textContent = "NovaNAS 家庭电视与影院";
      $("#tv-hero-play").textContent = `观看 ${tv.channels[0].name}`;
      $("#tv-hero-play").onclick = () => playLive(tv.channels, 0, 0);
    }
    $("#tv-hero-live").onclick = () => {
      switchTab("live");
      setTimeout(() => { const f = $("#tv-live-grid .focusable"); if (f) f.focus(); }, 60);
    };

    const liveRow = $("#tv-home-live");
    liveRow.innerHTML = "";
    const hotChs = tv.channels.slice(0, 14);
    hotChs.forEach((ch, idx) => liveRow.appendChild(makeChannelCard(ch, hotChs, idx)));

    const vidRow = $("#tv-home-videos");
    vidRow.innerHTML = "";
    if (!tv.videos.length) vidRow.innerHTML = `<div class="tv-tip">暂无本地影片，可通过 qBittorrent 下载或网页上传</div>`;
    else tv.videos.slice(0, 14).forEach((v) => vidRow.appendChild(makeVideoCard(v)));

    const phRow = $("#tv-home-photos");
    phRow.innerHTML = "";
    if (!tv.photos.length) phRow.innerHTML = `<div class="tv-tip">暂无家庭相册照片</div>`;
    else tv.photos.slice(0, 16).forEach((p, idx) => phRow.appendChild(makePhotoCard(p, idx)));
  }

  function renderLivePage() {
    const gBox = $("#tv-live-groups");
    gBox.innerHTML = "";
    const tabs = [
      { id: "ALL", label: `全部 (${tv.channels.length})` },
      ...(tv.favorites.length ? [{ id: "FAV", label: `★ 收藏 (${tv.favorites.length})` }] : []),
      ...tv.groups.map((g) => ({ id: g, label: g })),
    ];
    for (const t of tabs) {
      const b = document.createElement("button");
      b.className = `tv-chip focusable ${tv.activeGroup === t.id ? "active" : ""}`;
      b.tabIndex = 0;
      b.textContent = t.label;
      b.onclick = () => { tv.activeGroup = t.id; renderLivePage(); };
      gBox.appendChild(b);
    }

    const grid = $("#tv-live-grid");
    grid.innerHTML = "";
    let list = tv.channels;
    if (tv.activeGroup === "FAV") list = list.filter((c) => tv.favorites.includes(c.id));
    else if (tv.activeGroup !== "ALL") list = list.filter((c) => c.group === tv.activeGroup);
    list.slice(0, 200).forEach((ch, idx) => grid.appendChild(makeChannelCard(ch, list, idx)));
  }

  function renderMoviesPage() {
    const folders = Array.from(new Set(tv.videos.map((v) => v.folder)));
    const fBox = $("#tv-movie-folders");
    fBox.innerHTML = "";
    for (const f of ["ALL", ...folders]) {
      const b = document.createElement("button");
      b.className = `tv-chip focusable ${tv.activeFolder === f ? "active" : ""}`;
      b.tabIndex = 0;
      b.textContent = f === "ALL" ? `全部目录 (${tv.videos.length})` : f;
      b.onclick = () => { tv.activeFolder = f; renderMoviesPage(); };
      fBox.appendChild(b);
    }

    const grid = $("#tv-movie-grid");
    grid.innerHTML = "";
    const list = tv.activeFolder === "ALL" ? tv.videos : tv.videos.filter((v) => v.folder === tv.activeFolder);
    $("#tv-movies-count").textContent = `共 ${list.length} 部影片`;
    if (!list.length) grid.innerHTML = `<div class="tv-tip">暂无影片</div>`;
    else list.forEach((v) => grid.appendChild(makeVideoCard(v)));
  }

  function renderPhotosPage() {
    const grid = $("#tv-photo-grid");
    grid.innerHTML = "";
    if (!tv.photos.length) grid.innerHTML = `<div class="tv-tip">暂无照片</div>`;
    else tv.photos.forEach((p, idx) => grid.appendChild(makePhotoCard(p, idx)));
  }

  // ================= Fullscreen Video / IPTV Player =================
  function showOsd(keepOpen = false) {
    const osd = $("#tv-osd");
    osd.classList.remove("faded");
    clearTimeout(tv.osdTimer);
    if (!keepOpen) tv.osdTimer = setTimeout(() => osd.classList.add("faded"), 3500);
  }

  function stopPlayer() {
    if (tv.hls) { try { tv.hls.destroy(); } catch (_) {} tv.hls = null; }
    const v = $("#tv-video");
    v.pause();
    v.removeAttribute("src");
    v.load();
    tv.playerMode = null;
    $("#tv-player").classList.add("hidden");
  }

  function playVod(item) {
    stopPlayer();
    tv.playerMode = "vod";
    $("#tv-player").classList.remove("hidden");
    const badge = $("#tv-osd-badge");
    badge.textContent = "影片";
    badge.className = "tv-live-badge vod";
    $("#tv-osd-title").textContent = item.name;
    $("#tv-osd-sub").textContent = `${item.folder} · ${fmtBytes(item.size)}`;
    $("#tv-osd-hints").textContent = "←→ 快退/快进15秒 · OK 暂停/播放 · 返回退出";
    const v = $("#tv-video");
    v.src = mediaRawUrl(item);
    v.play().catch(() => {});
    showOsd();
  }

  function playLive(list, idx, lineIdx = 0) {
    if (!list || !list.length) return;
    stopPlayer();
    tv.playerMode = "live";
    tv.liveList = list;
    tv.liveIdx = ((idx % list.length) + list.length) % list.length;
    const ch = list[tv.liveIdx];
    tv.liveLineIdx = ((lineIdx % ch.urls.length) + ch.urls.length) % ch.urls.length;

    $("#tv-player").classList.remove("hidden");
    const badge = $("#tv-osd-badge");
    badge.textContent = "LIVE";
    badge.className = "tv-live-badge";
    $("#tv-osd-title").textContent = `${tv.liveIdx + 1}. ${ch.name}`;
    $("#tv-osd-sub").textContent = `${ch.group} · 线路 ${tv.liveLineIdx + 1}/${ch.urls.length} · 正在缓冲...`;
    $("#tv-osd-hints").textContent = "↑↓ 换台 · ←→ 切线 · OK 信息 · 返回退出";
    showOsd();

    const proxyUrl = `/api/iptv/stream?url=${encodeURIComponent(ch.urls[tv.liveLineIdx])}`;
    const video = $("#tv-video");

    const fallbackLine = () => {
      if (tv.playerMode !== "live" || tv.liveList[tv.liveIdx]?.id !== ch.id) return;
      if (tv.liveLineIdx + 1 < ch.urls.length) {
        playLive(list, tv.liveIdx, tv.liveLineIdx + 1);
      } else {
        $("#tv-osd-sub").textContent = `${ch.group} · 当前频道暂时无法播放，按 ↑↓ 换台`;
        showOsd(true);
      }
    };

    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ enableWorker: true, lowLatencyMode: true, manifestLoadingTimeOut: 10000 });
      tv.hls = hls;
      hls.loadSource(proxyUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        $("#tv-osd-sub").textContent = `${ch.group} · 线路 ${tv.liveLineIdx + 1}/${ch.urls.length} · 直播中`;
        video.play().catch(() => {});
        showOsd();
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal) {
          hls.destroy();
          tv.hls = null;
          fallbackLine();
        }
      });
    } else {
      video.src = proxyUrl;
      video.onloadedmetadata = () => {
        $("#tv-osd-sub").textContent = `${ch.group} · 直播中`;
        video.play().catch(() => {});
        showOsd();
      };
      video.onerror = fallbackLine;
    }
  }

  // ================= Slideshow =================
  function startSlideshow(startIdx = 0) {
    if (!tv.photos.length) return;
    tv.slideIdx = ((startIdx % tv.photos.length) + tv.photos.length) % tv.photos.length;
    tv.slidePaused = false;
    $("#tv-slideshow").classList.remove("hidden");
    renderSlide();
    clearInterval(tv.slideTimer);
    tv.slideTimer = setInterval(() => {
      if (!tv.slidePaused) stepSlide(1);
    }, 4500);
  }

  function renderSlide() {
    const p = tv.photos[tv.slideIdx];
    if (!p) return;
    $("#tv-slide-img").src = mediaRawUrl(p);
    $("#tv-slide-title").textContent = `${p.name} (${tv.slideIdx + 1}/${tv.photos.length})${tv.slidePaused ? " · 已暂停" : ""}`;
  }

  function stepSlide(delta) {
    if (!tv.photos.length) return;
    tv.slideIdx = (tv.slideIdx + delta + tv.photos.length) % tv.photos.length;
    renderSlide();
  }

  function stopSlideshow() {
    clearInterval(tv.slideTimer);
    tv.slideTimer = null;
    $("#tv-slideshow").classList.add("hidden");
    $("#tv-slide-img").src = "";
  }

  // ================= Spatial D-Pad Navigation =================
  function moveSpatialFocus(dir) {
    const all = $$(".focusable").filter((el) => el.offsetParent !== null);
    if (!all.length) return;
    const cur = document.activeElement;
    if (!cur || !cur.classList.contains("focusable")) {
      all[0].focus();
      return;
    }
    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let best = null;
    let bestScore = Infinity;

    for (const el of all) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      const dx = bx - cx;
      const dy = by - cy;
      if (dir === "up" && dy >= -8) continue;
      if (dir === "down" && dy <= 8) continue;
      if (dir === "left" && dx >= -8) continue;
      if (dir === "right" && dx <= 8) continue;
      const primary = (dir === "up" || dir === "down") ? Math.abs(dy) : Math.abs(dx);
      const secondary = (dir === "up" || dir === "down") ? Math.abs(dx) : Math.abs(dy);
      const score = primary + secondary * 2.2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) {
      best.focus();
      best.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }
  }

  document.addEventListener("keydown", (e) => {
    const key = e.key;
    // Fullscreen Slideshow Controls
    if (!$("#tv-slideshow").classList.contains("hidden")) {
      if (key === "Escape" || key === "Backspace") { e.preventDefault(); stopSlideshow(); }
      else if (key === "ArrowLeft") { e.preventDefault(); stepSlide(-1); }
      else if (key === "ArrowRight") { e.preventDefault(); stepSlide(1); }
      else if (key === "Enter" || key === " ") { e.preventDefault(); tv.slidePaused = !tv.slidePaused; renderSlide(); }
      return;
    }

    // Fullscreen Video / IPTV Player Controls
    if (!$("#tv-player").classList.contains("hidden")) {
      const v = $("#tv-video");
      if (key === "Escape" || key === "Backspace") { e.preventDefault(); stopPlayer(); return; }
      if (tv.playerMode === "live") {
        if (key === "ArrowUp") { e.preventDefault(); playLive(tv.liveList, tv.liveIdx - 1, 0); }
        else if (key === "ArrowDown") { e.preventDefault(); playLive(tv.liveList, tv.liveIdx + 1, 0); }
        else if (key === "ArrowLeft") { e.preventDefault(); playLive(tv.liveList, tv.liveIdx, tv.liveLineIdx - 1); }
        else if (key === "ArrowRight") { e.preventDefault(); playLive(tv.liveList, tv.liveIdx, tv.liveLineIdx + 1); }
        else if (key === "Enter" || key === " ") { e.preventDefault(); showOsd(); }
      } else {
        if (key === "ArrowLeft") { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 15); showOsd(); }
        else if (key === "ArrowRight") { e.preventDefault(); v.currentTime = Math.min(v.duration || 0, v.currentTime + 15); showOsd(); }
        else if (key === "Enter" || key === " ") { e.preventDefault(); v.paused ? v.play() : v.pause(); showOsd(); }
      }
      return;
    }

    // Spatial D-Pad Navigation
    if (key === "ArrowUp") { e.preventDefault(); moveSpatialFocus("up"); }
    else if (key === "ArrowDown") { e.preventDefault(); moveSpatialFocus("down"); }
    else if (key === "ArrowLeft") { e.preventDefault(); moveSpatialFocus("left"); }
    else if (key === "ArrowRight") { e.preventDefault(); moveSpatialFocus("right"); }
  });

  $$(".tv-nav-btn").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tvTab));
  });
  $("#tv-btn-slideshow").addEventListener("click", () => startSlideshow(0));
  $("#tv-player").addEventListener("click", () => showOsd());

  setInterval(() => {
    const d = new Date();
    const p = (x) => String(x).padStart(2, "0");
    $("#tv-clock").textContent = `${p(d.getHours())}:${p(d.getMinutes())}`;
  }, 1000);

  window.__novanasTvKey = (action) => {
    const keyMap = {
      up: "ArrowUp",
      down: "ArrowDown",
      left: "ArrowLeft",
      right: "ArrowRight",
      ok: "Enter",
      play_pause: "Enter",
      ff: "ArrowRight",
      rw: "ArrowLeft",
      ch_up: "ArrowUp",
      ch_down: "ArrowDown",
      back: "Escape",
    };
    if (action === "back") {
      if (!$("#tv-slideshow").classList.contains("hidden")) { stopSlideshow(); return "handled"; }
      if (!$("#tv-player").classList.contains("hidden")) { stopPlayer(); return "handled"; }
      location.href = "/?tv=1";
      return "handled";
    }
    if (action === "home") { location.href = "/?tv=1"; return "handled"; }
    const k = keyMap[action];
    if (!k) return "ignored";
    if (action === "ok" && $("#tv-slideshow").classList.contains("hidden") && $("#tv-player").classList.contains("hidden")) {
      const cur = document.activeElement;
      if (cur && cur.classList.contains("focusable")) { cur.click(); return "handled"; }
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    return "handled";
  };

  loadAll();
})();
