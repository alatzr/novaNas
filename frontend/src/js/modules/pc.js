  // ============================================================
  // 我的电脑 (Fedora 44 远程控制中心)
  // ============================================================
  function setPcMeter(valId, barId, pct) {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const valEl = $(valId);
    const barEl = $(barId);
    if (valEl) valEl.textContent = `${p}%`;
    if (barEl) {
      barEl.style.width = `${p}%`;
      barEl.className = "pc-metric-fill" + (p >= 85 ? " high" : p >= 65 ? " warn" : "");
    }
  }

  function syncPcVolumeUI(level, muted) {
    const lvl = Math.max(0, Math.min(100, Math.round(Number(level) || 0)));
    const slider = $("#pc-vol-slider");
    const label = $("#pc-vol-label");
    const muteBtn = $("#btn-pc-mute");
    if (slider) {
      slider.value = String(lvl);
      slider.style.setProperty("--vol-pct", `${lvl}%`);
    }
    if (label) label.textContent = muted ? `已静音 · ${lvl}%` : `${lvl}%`;
    if (muteBtn) {
      muteBtn.textContent = muted ? "取消静音" : "静音";
      muteBtn.classList.toggle("muted", !!muted);
    }
  }

  async function loadPcStatus() {
    const badge = $("#pc-online-badge");
    const dot = $("#pc-icon-dot");
    const sub = $("#pc-os-sub");
    const refBtn = $("#btn-pc-refresh");
    if (badge) { badge.textContent = "检测中..."; badge.className = "pc-status-pill"; }
    if (refBtn) refBtn.classList.add("spinning");
    try {
      const d = await api("/api/pc/status");
      if (d.online) {
        if (badge) { badge.textContent = "在线"; badge.className = "pc-status-pill on"; }
        if (dot) dot.className = "pc-icon-dot on";
        if (sub) sub.textContent = `${d.hostname || "PC"} · ${d.os || ""} · 已运行 ${fmtUptime(d.uptime || 0)}`;
        setPcMeter("#pc-kpi-cpu", "#pc-bar-cpu", d.cpu);
        setPcMeter("#pc-kpi-mem", "#pc-bar-mem", d.memory?.percent);
        if ($("#pc-kpi-mem-sub")) $("#pc-kpi-mem-sub").textContent = `${fmtBytes(d.memory?.used || 0)} / ${fmtBytes(d.memory?.total || 0)}`;
        setPcMeter("#pc-kpi-disk", "#pc-bar-disk", d.disk?.percent);
        if ($("#pc-kpi-disk-sub")) $("#pc-kpi-disk-sub").textContent = `可用 ${fmtBytes(d.disk?.free || 0)}`;
        if (d.volume) syncPcVolumeUI(d.volume.level ?? 50, !!d.volume.muted);
      } else {
        if (badge) { badge.textContent = "离线"; badge.className = "pc-status-pill off"; }
        if (dot) dot.className = "pc-icon-dot off";
        if (sub) sub.textContent = d.error || "电脑离线或已休眠（可点击 WOL 远程开机）";
      }
    } catch (err) {
      if (badge) { badge.textContent = "离线"; badge.className = "pc-status-pill off"; }
      if (dot) dot.className = "pc-icon-dot off";
      if (sub) sub.textContent = err.message || "检测失败";
    } finally {
      if (refBtn) refBtn.classList.remove("spinning");
    }
  }

  $("#btn-pc-refresh")?.addEventListener("click", loadPcStatus);
  $("#btn-pc-wol")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "wol" }) });
      toast(r.message || "已发送 WOL 唤醒包");
    } catch (err) { toast(err.message || "唤醒失败"); }
  });

  $$("[data-pc-power]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.pcPower;
      const mins = Number(btn.dataset.mins || 0);
      const label = btn.textContent.trim();
      if ((act === "reboot" || (act === "shutdown" && mins === 0) || act === "suspend") && !confirm(`确定执行「${label}」吗？`)) {
        return;
      }
      try {
        const r = await api("/api/pc/action", {
          method: "POST",
          body: JSON.stringify({ type: "power", params: { action: act, minutes: mins } }),
        });
        toast(r.message || "指令已发送");
      } catch (err) { toast(err.message || "操作失败"); }
    });
  });

  $("#pc-vol-slider")?.addEventListener("input", (e) => {
    const lvl = Number(e.target.value || 0);
    e.target.style.setProperty("--vol-pct", `${lvl}%`);
    if ($("#pc-vol-label")) $("#pc-vol-label").textContent = `${lvl}%`;
  });
  $("#pc-vol-slider")?.addEventListener("change", async (e) => {
    const lvl = Number(e.target.value || 0);
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "volume", params: { level: lvl } }) });
      if (r.volume) syncPcVolumeUI(r.volume.level, !!r.volume.muted);
    } catch (err) { toast(err.message || "调音量失败"); }
  });
  $("#btn-pc-mute")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/pc/action", { method: "POST", body: JSON.stringify({ type: "volume", params: { mute: "toggle" } }) });
      if (r.volume) syncPcVolumeUI(r.volume.level, !!r.volume.muted);
    } catch (err) { toast(err.message || "静音切换失败"); }
  });

  // Service-stopped warning modal (intercepts clicks on stopped services like qBittorrent / OpenList)
  let pendingSvcGuard = null;
  function guardExternalService(svcKey, displayName, targetUrl) {
    if (state.services && state.services[svcKey]) return true;
    pendingSvcGuard = { svcKey, displayName, targetUrl };
    if ($("#svc-warn-title")) $("#svc-warn-title").textContent = `${displayName} 未启动`;
    if ($("#svc-warn-desc")) {
      $("#svc-warn-desc").textContent = `当前「${displayName}」后台服务处于停止状态，直接跳转会无法访问。你可以一键启动该服务后自动打开，或前往系统设置手动管理。`;
    }
    const startBtn = $("#btn-svc-warn-start");
    if (startBtn) { startBtn.disabled = false; startBtn.textContent = "一键启动并打开"; }
    $("#svc-warn-modal")?.classList.remove("hidden");
    syncNavGuard();
    return false;
  }
  function closeSvcWarnModal() {
    $("#svc-warn-modal")?.classList.add("hidden");
    pendingSvcGuard = null;
  }
  $("#btn-close-svc-warn")?.addEventListener("click", closeSvcWarnModal);
  $("#btn-svc-warn-cancel")?.addEventListener("click", closeSvcWarnModal);
  $("#svc-warn-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#svc-warn-modal")) closeSvcWarnModal();
  });
  $("#btn-svc-warn-settings")?.addEventListener("click", () => {
    closeSvcWarnModal();
    switchPage("settings");
    const svcDet = document.querySelector("#page-settings details:has(#svc-summary-pill)");
    if (svcDet) svcDet.open = true;
  });
  $("#btn-svc-warn-start")?.addEventListener("click", async () => {
    if (!pendingSvcGuard) return;
    const { svcKey, displayName, targetUrl } = pendingSvcGuard;
    const btn = $("#btn-svc-warn-start");
    if (btn) { btn.disabled = true; btn.textContent = "正在启动服务..."; }
    try {
      await api("/api/service", { method: "POST", body: JSON.stringify({ service: svcKey, action: "start" }) });
      await new Promise((r) => setTimeout(r, 1400));
      await refreshSystem();
      closeSvcWarnModal();
      toast(`${displayName} 已启动`);
      if (targetUrl && targetUrl !== "#") window.open(targetUrl, "_blank", "noopener");
    } catch (err) {
      toast(`启动失败：${err.message || ""}`);
      if (btn) { btn.disabled = false; btn.textContent = "一键启动并打开"; }
    }
  });
  [
    ["#link-qb", "qbittorrent", "磁力下载 (qBittorrent)"],
    ["#side-link-qb", "qbittorrent", "磁力下载 (qBittorrent)"],
    ["#link-openlist", "openlist", "网盘聚合 (OpenList)"],
    ["#side-link-openlist", "openlist", "网盘聚合 (OpenList)"],
  ].forEach(([sel, svcKey, displayName]) => {
    $(sel)?.addEventListener("click", (e) => {
      const a = e.currentTarget;
      if (!guardExternalService(svcKey, displayName, a.href)) {
        e.preventDefault();
      }
    });
  });

  // Command Palette is managed by modules/command_palette.js

  // Mobile Dock & Full-Screen Sheet Interactions (hide dock while full-screen player is open)
  function setMobileStageOpen(open) {
    const st = $("#ym-stage");
    const dock = $("#ym-mobile-dock");
    if (open) {
      st?.classList.add("mobile-open");
      dock?.classList.add("hidden");
      syncNavGuard();
    } else {
      st?.classList.remove("mobile-open", "lyrics-expanded");
      if (musicState.idx >= 0) dock?.classList.remove("hidden");
    }
  }
  $("#ym-mobile-dock")?.addEventListener("click", (e) => {
    if (e.target.closest(".ym-dock-btn")) return;
    setMobileStageOpen(true);
  });
  $("#ym-dock-play")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMusicPlay();
  });
  $("#ym-dock-next")?.addEventListener("click", (e) => {
    e.stopPropagation();
    stepMusic(1);
  });
  $("#ym-mobile-close")?.addEventListener("click", () => setMobileStageOpen(false));
  const toggleMobileLyrics = () => {
    if (window.innerWidth <= 900) $("#ym-stage")?.classList.toggle("lyrics-expanded");
  };
  $("#ym-mobile-lrc-toggle")?.addEventListener("click", toggleMobileLyrics);
  $("#ym-cover-wrap")?.addEventListener("click", toggleMobileLyrics);
  $("#ym-seek")?.addEventListener("input", (e) => {
    if (gAudio && gAudio.duration) gAudio.currentTime = (Number(e.target.value) / 1000) * gAudio.duration;
  });

  // Music volume & mute control (persisted in localStorage)
  const SVG_VOL_ON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  const SVG_VOL_MUTE = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  let musicLastVol = 0.8;
  function applyMusicVolume(vol01, save = true) {
    const v = Math.max(0, Math.min(1, Number(vol01)));
    if (gAudio) {
      gAudio.volume = v;
      gAudio.muted = v === 0;
    }
    if (v > 0) musicLastVol = v;
    const pct = Math.round(v * 100);
    const slider = $("#ym-volume");
    const pctEl = $("#ym-vol-pct");
    const muteBtn = $("#ym-btn-mute");
    if (slider) slider.value = String(pct);
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (muteBtn) {
      muteBtn.innerHTML = pct === 0 ? SVG_VOL_MUTE : SVG_VOL_ON;
      muteBtn.classList.toggle("muted", pct === 0);
    }
    if (save) {
      try { localStorage.setItem("novanas_music_vol", String(pct)); } catch {}
    }
  }
  try {
    const savedVol = Number(localStorage.getItem("novanas_music_vol"));
    applyMusicVolume(Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100 ? savedVol / 100 : 0.8, false);
  } catch {
    applyMusicVolume(0.8, false);
  }
  $("#ym-volume")?.addEventListener("input", (e) => {
    applyMusicVolume((Number(e.target.value) || 0) / 100, true);
  });
  $("#ym-btn-mute")?.addEventListener("click", () => {
    const cur = gAudio ? (gAudio.muted ? 0 : gAudio.volume) : 0.8;
    if (cur > 0) applyMusicVolume(0, true);
    else applyMusicVolume(musicLastVol > 0 ? musicLastVol : 0.8, true);
  });
  $("#mini-m-close")?.addEventListener("click", () => {
    if (gAudio) { gAudio.pause(); gAudio.src = ""; }
    $("#music-mini-bar")?.classList.add("hidden");
  });
  $("#mini-m-jump")?.addEventListener("click", () => switchPage("music"));
  $("#mini-m-seek")?.addEventListener("input", (e) => {
    if (gAudio && gAudio.duration) gAudio.currentTime = (Number(e.target.value) / 100) * gAudio.duration;
  });
  $("#music-search")?.addEventListener("input", () => {
    if (musicState.activePl === "local") renderMusicList();
  });
  $("#music-search")?.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      const q = ($("#music-search")?.value || "").trim();
      if (!q) return;
      e.preventDefault();
      musicState.activePl = "search";
      $("#btn-music-upload")?.classList.add("hidden");
      if ($("#ym-list-title")) $("#ym-list-title").textContent = `🔍 搜索「${q}」`;
      const box = $("#music-list");
      if (box) box.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">正在网易云搜索「${escapeHtml(q)}」...</div>`;
      try {
        const d = await api(`/api/ncm/search?q=${encodeURIComponent(q)}`);
        musicState.tracks = d.tracks || [];
        musicState.idx = -1;
        renderMusicList();
      } catch (err) { toast(err.message || "搜索失败"); }
    }
  });
  $("#btn-music-refresh")?.addEventListener("click", loadMusic);
