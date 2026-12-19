  // ================= 1. Private Music Station & Persistent Mini Player =================
  const musicState = {
    tracks: [],
    viewTracks: [],
    queue: [],
    queueIdx: -1,
    filtered: [],
    idx: -1,
    lrc: [],
    playMode: "order",
    activePl: "",
    ncmLoggedIn: false,
  };
  let _lastPlayingRow = null;
  let _musicTimeNodes = null;
  let _lastTimeUiTs = 0;
  function _getPlayingTrack() {
    if (musicState.queue.length && musicState.queueIdx >= 0 && musicState.queueIdx < musicState.queue.length) {
      return musicState.queue[musicState.queueIdx];
    }
    return musicState.tracks[musicState.idx] || null;
  }
  function _syncPlayingRowO1() {
    const cur = _getPlayingTrack();
    const curPath = cur ? (cur.path || "") : "";
    if (_lastPlayingRow && _lastPlayingRow.isConnected) {
      _lastPlayingRow.classList.remove("playing");
      const numEl = _lastPlayingRow.querySelector(".ym-track-num");
      if (numEl && numEl.dataset.idxLabel) numEl.textContent = numEl.dataset.idxLabel;
    }
    _lastPlayingRow = null;
    if (!curPath) return;
    const rows = document.querySelectorAll("#music-list .ym-track");
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].dataset.trackPath === curPath) {
        rows[i].classList.add("playing");
        const numEl = rows[i].querySelector(".ym-track-num");
        if (numEl) numEl.innerHTML = `<span class="ym-eq"><i></i><i></i><i></i></span>`;
        _lastPlayingRow = rows[i];
        break;
      }
    }
  }
  function _updateMusicMediaSession(t) {
    if (!("mediaSession" in navigator) || !t) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "未知歌曲",
        artist: t.artist || "NovaNAS",
        album: t.album || "",
        artwork: t.cover ? [{ src: t.cover, sizes: "200x200", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => gAudio?.play().catch(() => {}));
      navigator.mediaSession.setActionHandler("pause", () => gAudio?.pause());
      navigator.mediaSession.setActionHandler("previoustrack", () => stepMusic(-1));
      navigator.mediaSession.setActionHandler("nexttrack", () => stepMusic(1));
    } catch {}
  }
  const ncmLikedSet = new Set();
  const SVG_HEART = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_REPEAT_ONE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><text x="12" y="15" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" stroke="none">1</text></svg>`;

  function syncStageLikeBtn() {
    const btn = $("#ym-btn-like");
    if (!btn) return;
    const cur = _getPlayingTrack();
    const isNcm = cur && cur.source === "netease";
    btn.style.visibility = isNcm ? "visible" : "hidden";
    btn.classList.toggle("liked", !!(isNcm && ncmLikedSet.has(String(cur.ncm_id))));
  }

  async function toggleNcmLike(ncmId) {
    const sid = String(ncmId || "");
    if (!sid) return;
    const wantLike = !ncmLikedSet.has(sid);
    try {
      await api("/api/ncm/like", { method: "POST", body: JSON.stringify({ id: sid, like: wantLike }) });
      if (wantLike) ncmLikedSet.add(sid);
      else ncmLikedSet.delete(sid);
      syncStageLikeBtn();
      document.querySelectorAll(`.ym-row-like[data-like-id="${sid}"]`).forEach((b) => b.classList.toggle("liked", wantLike));
      toast(wantLike ? "❤️ 已添加到「我喜欢的音乐」" : "已从「我喜欢的音乐」移除");
    } catch (err) {
      toast(err.message || "红心操作失败");
    }
  }
  const gAudio = $("#global-audio");
  let ncmQrTimer = null;
  let ncmQrKey = "";

  const SVG_PLAY = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;
  const SVG_PAUSE = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  const SVG_PLAY_SM = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;
  const SVG_PAUSE_SM = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  const SVG_REPEAT = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
  const SVG_SHUFFLE = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`;

  function fmtAudioTime(sec) {
    if (!sec || !isFinite(sec)) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function syncPlayStateUI(isPlaying) {
    if ($("#ym-btn-play")) $("#ym-btn-play").innerHTML = isPlaying ? SVG_PAUSE : SVG_PLAY;
    if ($("#ym-dock-play")) $("#ym-dock-play").innerHTML = isPlaying ? SVG_PAUSE_SM : SVG_PLAY_SM;
    $("#ym-cover-wrap")?.classList.toggle("is-playing", !!isPlaying);
  }

  async function loadLocalPlaylist() {
    musicState.activePl = "local";
    if ($("#ym-list-title")) $("#ym-list-title").textContent = "本地音乐";
    $("#btn-music-upload")?.classList.remove("hidden");
    const box = $("#music-list");
    if (!box) return;
    try {
      const data = await api("/api/music/list");
      musicState.viewTracks = data.tracks || [];
      musicState.tracks = musicState.viewTracks;
      renderMusicList();
    } catch (e) { box.innerHTML = `<div class="muted-text" style="padding:20px;text-align:center;">加载失败：${escapeHtml(e.message)}</div>`; }
  }

  async function loadMusic() {
    await loadNcmStatus(true);
  }

  function renderMusicList() {
    const box = $("#music-list");
    if (!box) return;
    const displaySrc = (musicState.viewTracks && musicState.viewTracks.length) ? musicState.viewTracks : musicState.tracks;
    musicState.tracks = displaySrc;
    const q = musicState.activePl === "local" ? ($("#music-search")?.value || "").trim().toLowerCase() : "";
    musicState.filtered = displaySrc.filter((t) =>
      !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)
    );
    if ($("#ym-list-count")) $("#ym-list-count").textContent = `${musicState.filtered.length} 首`;
    if (!musicState.filtered.length) {
      _lastPlayingRow = null;
      box.innerHTML = musicState.activePl === "local"
        ? `<div class="empty-state" style="padding:40px 16px;">本地曲库为空 · 点「＋ 上传」或在网易云歌曲点 ⬇ 保存到 NAS</div>`
        : `<div class="empty-state" style="padding:40px 16px;">暂无歌曲 · 点上方歌单卡片，或在搜索框输入歌名按回车</div>`;
      return;
    }
    const curPath = _getPlayingTrack()?.path || "";
    _lastPlayingRow = null;
    box.innerHTML = "";
    const frag = document.createDocumentFragment();
    musicState.filtered.forEach((t, i) => {
      const isCur = t.path === curPath;
      const idxLabel = String(i + 1).padStart(2, "0");
      const row = document.createElement("div");
      row.className = `ym-track ${isCur ? "playing" : ""}`;
      row.dataset.trackPath = t.path || "";
      row.innerHTML = `
        <div class="ym-track-num" data-idx-label="${idxLabel}">${isCur ? `<span class="ym-eq"><i></i><i></i><i></i></span>` : idxLabel}</div>
        ${t.cover ? `<img class="ym-track-cover" src="${t.cover}" alt="" loading="lazy" decoding="async" />` : `<div class="ym-track-cover">🎵</div>`}
        <div class="ym-track-info">
          <div class="ym-track-title">
            <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.title)}</span>
            ${t.fee === 1 ? `<span class="ym-tag-vip">VIP</span>` : ""}
          </div>
          <div class="ym-track-sub">${escapeHtml(t.artist)}${t.album ? " · " + escapeHtml(t.album) : ""}${t.source !== "netease" && t.ext ? " · " + escapeHtml(t.ext) : ""}</div>
        </div>
        ${t.source === "netease" ? `<div class="ym-row-actions">
          <button class="ym-row-like ym-like-btn ${ncmLikedSet.has(String(t.ncm_id)) ? "liked" : ""}" data-like-id="${escapeHtml(t.ncm_id)}" title="红心收藏到「我喜欢的音乐」">${SVG_HEART}</button>
          <button class="ym-dl-btn" title="下载无损/高音质及歌词到 NAS /Music">⬇</button>
        </div>` : ""}
      `;
      if (isCur) _lastPlayingRow = row;
      row.onclick = (ev) => {
        if (ev.target.closest(".ym-dl-btn") || ev.target.closest(".ym-row-like")) return;
        musicState.queue = displaySrc.slice();
        const realIdx = musicState.queue.findIndex((x) => x.path === t.path);
        if (realIdx >= 0) playMusicIndex(realIdx, true);
      };
      const likeBtn = row.querySelector(".ym-row-like");
      if (likeBtn) {
        likeBtn.onclick = (ev) => {
          ev.stopPropagation();
          toggleNcmLike(t.ncm_id);
        };
      }
      const dlBtn = row.querySelector(".ym-dl-btn");
      if (dlBtn) {
        dlBtn.onclick = async (ev) => {
          ev.stopPropagation();
          dlBtn.disabled = true;
          dlBtn.textContent = "…";
          try {
            const lvl = $("#ncm-quality")?.value || "exhigh";
            const r = await api("/api/ncm/download", {
              method: "POST",
              body: JSON.stringify({ id: t.ncm_id, level: lvl, title: t.title, artist: t.artist }),
            });
            toast(`已保存到 /Music/${r.filename}`);
            dlBtn.textContent = "✓";
          } catch (err) {
            toast(err.message || "下载失败");
            dlBtn.textContent = "⬇";
            dlBtn.disabled = false;
          }
        };
      }
      frag.appendChild(row);
    });
    box.appendChild(frag);
  }

  const ncmPlayCache = new Map();
  const preloadAudio = new Audio();
  preloadAudio.preload = "auto";
  let playReqSeq = 0;

  async function fetchNcmPlayInfo(ncmId, lvl) {
    const key = `${ncmId}:${lvl}`;
    const hit = ncmPlayCache.get(key);
    if (hit && Date.now() - hit.ts < 8 * 60 * 1000) return hit.data;
    const data = await api(`/api/ncm/playinfo?id=${encodeURIComponent(ncmId)}&level=${encodeURIComponent(lvl)}`);
    ncmPlayCache.set(key, { ts: Date.now(), data });
    if (ncmPlayCache.size > 60) ncmPlayCache.clear();
    return data;
  }

  function prefetchNextTrack(curIdx) {
    const q = musicState.queue.length ? musicState.queue : musicState.tracks;
    if (!q.length || q.length < 2) return;
    const nextIdx = (curIdx + 1) % q.length;
    const nt = q[nextIdx];
    if (!nt || nt.source !== "netease") return;
    const lvl = $("#ncm-quality")?.value || "exhigh";
    fetchNcmPlayInfo(nt.ncm_id, lvl).then((d) => {
      if (d?.url && preloadAudio.src !== d.url) {
        preloadAudio.src = d.url;
        preloadAudio.load();
      }
    }).catch(() => {});
  }

  function renderLyricsLines(lines) {
    musicState.lrc = lines || [];
    const lrcBox = $("#music-lrc-box");
    if (!lrcBox) return;
    if (musicState.lrc.length) {
      lrcBox.innerHTML = musicState.lrc.map((l, i) => `<div class="lrc-line" data-li="${i}" data-t="${l.time}">${escapeHtml(l.text)}</div>`).join("");
      lrcBox.querySelectorAll(".lrc-line").forEach((el) => {
        el.addEventListener("click", () => {
          const tm = parseFloat(el.dataset.t || "0");
          if (gAudio && isFinite(tm)) { gAudio.currentTime = tm; gAudio.play().catch(() => {}); }
        });
      });
    } else {
      lrcBox.innerHTML = `<div class="ym-lrc-empty">纯音乐或暂无同步歌词</div>`;
    }
  }

  async function playMusicIndex(idx, useQueue = false) {
    if (!useQueue && !musicState.queue.length && musicState.tracks.length) {
      musicState.queue = musicState.tracks.slice();
    }
    const q = musicState.queue.length ? musicState.queue : musicState.tracks;
    if (!q.length || !gAudio) return;
    idx = (idx + q.length) % q.length;
    musicState.queueIdx = idx;
    musicState.idx = idx;
    const mySeq = ++playReqSeq;
    const t = q[idx];

    // Update UI immediately for zero-latency visual feedback
    syncPlayStateUI(true);
    syncStageLikeBtn();
    _updateMusicMediaSession(t);
    const mCov = $("#mini-m-cover");
    const nCov = $("#music-now-cover");
    const ph = $("#ym-cover-placeholder");
    const amb = $("#ym-ambient-bg");
    if (t.cover) {
      const hiCover = t.cover.replace("?param=200y200", "?param=500y500");
      if (mCov) { mCov.src = t.cover; mCov.classList.remove("hidden"); }
      if (nCov) { nCov.src = hiCover; nCov.classList.remove("hidden"); }
      if (ph) ph.classList.add("hidden");
      if (amb) { amb.style.backgroundImage = `url("${hiCover}")`; amb.classList.add("has-cover"); }
    } else {
      if (mCov) mCov.classList.add("hidden");
      if (nCov) nCov.classList.add("hidden");
      if (ph) ph.classList.remove("hidden");
      if (amb) { amb.style.backgroundImage = ""; amb.classList.remove("has-cover"); }
    }
    if ($("#music-now-title")) $("#music-now-title").textContent = t.title;
    if ($("#music-now-artist")) $("#music-now-artist").textContent = `${t.artist}${t.album ? " · " + t.album : ""}`;
    // Sync mobile bottom glass dock (keep hidden if full-screen player is currently open)
    if (!$("#ym-stage")?.classList.contains("mobile-open")) {
      $("#ym-mobile-dock")?.classList.remove("hidden");
    }
    if ($("#ym-dock-title")) $("#ym-dock-title").textContent = t.title;
    if ($("#ym-dock-sub")) $("#ym-dock-sub").textContent = t.artist || "正在播放";
    if (t.cover) {
      if ($("#ym-dock-cover")) { $("#ym-dock-cover").src = t.cover; $("#ym-dock-cover").classList.remove("hidden"); }
      $("#ym-dock-ph")?.classList.add("hidden");
    } else {
      $("#ym-dock-cover")?.classList.add("hidden");
      $("#ym-dock-ph")?.classList.remove("hidden");
    }
    _syncPlayingRowO1();

    if (t.source === "netease") {
      const lvl = $("#ncm-quality")?.value || "exhigh";
      try {
        const info = await fetchNcmPlayInfo(t.ncm_id, lvl);
        if (mySeq !== playReqSeq) return;
        gAudio.onerror = () => {
          // Automatic fallback to NAS stream proxy if direct CDN fails
          gAudio.onerror = null;
          gAudio.src = `/api/ncm/stream?id=${encodeURIComponent(t.ncm_id)}&level=${encodeURIComponent(lvl)}`;
          gAudio.play().catch(() => {});
        };
        gAudio.src = info.url;
        gAudio.play().catch(() => {});
        renderLyricsLines(info.lines || []);
        prefetchNextTrack(idx);
      } catch (err) {
        if (mySeq !== playReqSeq) return;
        toast(err.message || "获取播放链接失败");
        syncPlayStateUI(false);
      }
      return;
    }

    gAudio.onerror = null;
    gAudio.src = `/api/files/raw?path=${encodeURIComponent(t.path)}`;
    gAudio.play().catch(() => {});
    if (t.lrc) {
      try {
        const d = await api(`/api/music/lrc?path=${encodeURIComponent(t.lrc)}`);
        if (mySeq === playReqSeq) renderLyricsLines(d.lines || []);
      } catch { renderLyricsLines([]); }
    } else {
      renderLyricsLines([]);
    }
  }

  function stepMusic(delta, fromEnded = false) {
    const q = musicState.queue.length ? musicState.queue : musicState.tracks;
    if (!q.length) return;
    const curIdx = musicState.queue.length ? musicState.queueIdx : musicState.idx;
    if (fromEnded && musicState.playMode === "single") {
      playMusicIndex(curIdx, true);
      return;
    }
    if (musicState.playMode === "shuffle" && q.length > 1) {
      let next = Math.floor(Math.random() * q.length);
      if (next === curIdx) next = (next + 1) % q.length;
      playMusicIndex(next, true);
    } else {
      playMusicIndex(curIdx + delta, true);
    }
  }

  if (gAudio) {
    gAudio.addEventListener("play", () => syncPlayStateUI(true));
    gAudio.addEventListener("pause", () => syncPlayStateUI(false));
    gAudio.addEventListener("ended", () => stepMusic(1, true));
    gAudio.addEventListener("timeupdate", () => {
      const now = performance.now();
      if (now - _lastTimeUiTs < 240) return;
      _lastTimeUiTs = now;
      if (!_musicTimeNodes) {
        _musicTimeNodes = {
          miniSeek: $("#mini-m-seek"),
          ymSeek: $("#ym-seek"),
          ymCur: $("#ym-cur-time"),
          ymDur: $("#ym-dur-time"),
          dockSub: $("#ym-dock-sub"),
          lrcBox: $("#music-lrc-box"),
        };
      }
      const n = _musicTimeNodes;
      if (gAudio.duration) {
        const ratio = gAudio.currentTime / gAudio.duration;
        if (n.miniSeek) n.miniSeek.value = String(Math.round(ratio * 100));
        if (n.ymSeek) n.ymSeek.value = String(Math.round(ratio * 1000));
        if (n.ymCur) n.ymCur.textContent = fmtAudioTime(gAudio.currentTime);
        if (n.ymDur) n.ymDur.textContent = fmtAudioTime(gAudio.duration);
      }
      if (musicState.lrc.length) {
        const ct = gAudio.currentTime;
        let activeIdx = -1;
        for (let i = 0; i < musicState.lrc.length; i++) {
          if (ct >= musicState.lrc[i].time) activeIdx = i;
          else break;
        }
        if (activeIdx >= 0) {
          if (n.dockSub) n.dockSub.textContent = musicState.lrc[activeIdx].text;
          const lrcBox = n.lrcBox;
          const prev = lrcBox?.querySelector(".lrc-line.active");
          const cur = lrcBox?.querySelector(`.lrc-line[data-li="${activeIdx}"]`);
          if (cur && cur !== prev) {
            if (prev) prev.classList.remove("active");
            cur.classList.add("active");
            if (lrcBox) {
              const targetTop = cur.offsetTop - lrcBox.clientHeight / 2 + cur.clientHeight / 2;
              lrcBox.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
            }
          }
        }
      }
    });
  }
  function toggleMusicPlay() {
    if (!gAudio) return;
    if (!_getPlayingTrack() || !gAudio.src) {
      if (musicState.tracks.length) {
        musicState.queue = musicState.tracks.slice();
        playMusicIndex(0, true);
      } else {
        toast("当前歌单暂无可播放曲目");
      }
      return;
    }
    if (gAudio.paused) gAudio.play().catch(() => {});
    else gAudio.pause();
  }
  $("#mini-m-play")?.addEventListener("click", toggleMusicPlay);
  $("#ym-btn-play")?.addEventListener("click", toggleMusicPlay);
  $("#mini-m-prev")?.addEventListener("click", () => stepMusic(-1));
  $("#ym-btn-prev")?.addEventListener("click", () => stepMusic(-1));
  $("#mini-m-next")?.addEventListener("click", () => stepMusic(1));
  $("#ym-btn-next")?.addEventListener("click", () => stepMusic(1));
  $("#ym-btn-like")?.addEventListener("click", () => {
    const cur = _getPlayingTrack();
    if (cur && cur.source === "netease") toggleNcmLike(cur.ncm_id);
  });
  const togglePlayMode = () => {
    const order = ["order", "shuffle", "single"];
    const next = order[(order.indexOf(musicState.playMode) + 1) % order.length];
    musicState.playMode = next;
    const icon = next === "shuffle" ? SVG_SHUFFLE : (next === "single" ? SVG_REPEAT_ONE : SVG_REPEAT);
    const label = next === "shuffle" ? "随机播放" : (next === "single" ? "单曲循环" : "顺序播放");
    const isSpecial = next !== "order";
    for (const sel of ["#ym-btn-mode", "#ym-dock-mode"]) {
      const btn = $(sel);
      if (btn) {
        btn.innerHTML = icon;
        btn.classList.toggle("mode-active", isSpecial);
        btn.title = `${label}（点击切换）`;
      }
    }
    toast(`已切换为：${label}`);
  };
  $("#mini-m-mode")?.addEventListener("click", togglePlayMode);
  $("#ym-btn-mode")?.addEventListener("click", togglePlayMode);
  $("#ym-dock-mode")?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePlayMode();
  });

  // Unified AI Settings Studio Modal (2-Column Obsidian Control Center)
  const AIS_STAGE_META = {
    model: ["模型与接口", "管理多套 OpenAI 兼容接口、一键热切服务商并持久化默认对话模型"],
    core: ["自治与人设", "配置 Agent Core v4 权限边界、默认工作模式、自主思考轮次与系统提示词"],
    skills: ["按需技能库", "渐进式技能手册（Progressive Disclosure），命中场景才加载，零上下文浪费"],
    mcp: ["MCP 外部插件", "挂载远程 HTTP/SSE 或本地 Stdio JSON-RPC 2.0 工具服务并一键探测"],
    memory: ["长期记忆与日志", "直接检视和编辑 MEMORY.md 长期事实，追溯 HISTORY.md 事件流水"],
    cron: ["后台定时任务", "按每日时间或固定间隔自动唤醒 Agent 执行任务并回报结果"],
    notify: ["心跳巡检与通知", "零 Token 健康巡检、外部手机推送通道与后台任务实时收件箱"],
  };

  function openAiSettingsModal(tab = "model") {
    $("#ai-settings-modal")?.classList.remove("hidden");
    switchAiSettingsTab(tab);
    syncNavGuard();
  }
  function closeAiSettingsModal() {
    $("#ai-settings-modal")?.classList.add("hidden");
  }
  function switchAiSettingsTab(tab) {
    const valid = AIS_STAGE_META[tab] ? tab : "model";
    $$("#ai-settings-tabs .ais-nav-item").forEach((b) => b.classList.toggle("active", b.dataset.aisTab === valid));
    $$(".ais-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `ais-panel-${valid}`));
    const [title, sub] = AIS_STAGE_META[valid];
    if ($("#ais-stage-title")) $("#ais-stage-title").textContent = title;
    if ($("#ais-stage-sub")) $("#ais-stage-sub").textContent = sub;
    if (valid === "model") { loadAiConfig(); renderAiQuickModelChips(); }
    if (valid === "core") loadAiCoreAutonomyPanel();
    if (valid === "skills") loadAiSkills();
    if (valid === "mcp") loadAiMcpServers();
    if (valid === "memory") loadAiMemory();
    if (valid === "cron") loadAiCrons();
    if (valid === "notify") loadAiNotifyPanel();
  }
  $("#btn-ai-settings")?.addEventListener("click", () => openAiSettingsModal("model"));
  $("#btn-ai-inbox")?.addEventListener("click", () => openAiSettingsModal("notify"));
  $$("[data-ais-close]").forEach((b) => b.addEventListener("click", closeAiSettingsModal));
  const openAiHistoryModal = () => {
    renderAiSessionSelect();
    $("#ai-history-modal")?.classList.remove("hidden");
    syncNavGuard();
  };
  $("#btn-ai-history")?.addEventListener("click", openAiHistoryModal);
  $("#ai-current-title-btn")?.addEventListener("click", openAiHistoryModal);
  $("#btn-close-ai-history")?.addEventListener("click", () => $("#ai-history-modal")?.classList.add("hidden"));
  $("#ai-history-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-history-modal")) $("#ai-history-modal").classList.add("hidden");
  });
  $("#btn-ai-hist-new")?.addEventListener("click", () => {
    $("#ai-history-modal")?.classList.add("hidden");
    $("#btn-ai-new")?.click();
  });
  $("#ai-settings-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-settings-modal")) closeAiSettingsModal();
  });
  $$("#ai-settings-tabs .ais-nav-item").forEach((b) => {
    b.addEventListener("click", () => switchAiSettingsTab(b.dataset.aisTab || "model"));
  });

  // Reusable Floating Draggable Window Helper (Mouse + Touch PointerEvent)
  function resetFloatingModalPos(modalEl) {
    const card = modalEl?.querySelector(".float-modal-card");
    if (!card) return;
    card.dataset.dragX = "0";
    card.dataset.dragY = "0";
    card.style.transform = "";
  }

  function initFloatingModalDrag(modalEl) {
    const card = modalEl?.querySelector(".float-modal-card");
    const handle = modalEl?.querySelector(".float-drag-handle");
    if (!card || !handle || handle.dataset.dragBound) return;
    handle.dataset.dragBound = "1";

    let dragging = false;
    let startX = 0, startY = 0;
    let baseX = 0, baseY = 0;
    let minX = -300, maxX = 300, minY = -200, maxY = 200;

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest("button, a, input, select, textarea")) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseX = parseFloat(card.dataset.dragX || "0") || 0;
      baseY = parseFloat(card.dataset.dragY || "0") || 0;

      const rect = card.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      minX = baseX - (rect.left - pad);
      maxX = baseX + (vw - pad - rect.right);
      minY = baseY - (rect.top - pad);
      maxY = baseY + (vh - pad - rect.bottom);

      card.classList.add("dragging");
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const nx = Math.max(minX, Math.min(maxX, baseX + (e.clientX - startX)));
      const ny = Math.max(minY, Math.min(maxY, baseY + (e.clientY - startY)));
      card.dataset.dragX = String(nx);
      card.dataset.dragY = String(ny);
      card.style.transform = `translate3d(${nx}px, ${ny}px, 0)`;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove("dragging");
      try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
  }

  // NAS Storage card -> open frosted-glass Storage Breakdown floating modal (close via backdrop / X / ESC / phone Back)
  function openStorageModal() {
    const m = $("#storage-modal");
    if (!m) return;
    resetFloatingModalPos(m);
    m.classList.remove("hidden");
    initFloatingModalDrag(m);
    loadStorageBreakdown();
    syncNavGuard();
  }
  function closeStorageModal() {
    $("#storage-modal")?.classList.add("hidden");
  }
  $("#card-nas-storage")?.addEventListener("click", openStorageModal);
  $(".mini-disk")?.addEventListener("click", openStorageModal);
  $("#btn-close-storage")?.addEventListener("click", closeStorageModal);
  $("#storage-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#storage-modal")) closeStorageModal();
  });
