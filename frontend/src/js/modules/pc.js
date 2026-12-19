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

  // ============================================================
  // 局域网原画投屏 (Intel Arc B580 WebRTC 直连 + 虚拟 Xbox 360 手柄)
  // ============================================================
  const pcCast = {
    active: false,
    pc: null,
    dc: null,
    castBase: "",
    ticket: "",
    sessionId: "",
    quality: "1080p60",
    muted: false,
    hudTimer: null,
    statsTimer: null,
    gpRaf: 0,
    prevBytes: 0,
    prevStatsTs: 0,
    prevGpKey: "",
    lastGpSendTs: 0,
    gpConnectedName: "",
  };

  function showPcCastHud(autoHide = true) {
    const hud = $("#pc-cast-hud");
    if (!hud) return;
    hud.classList.remove("hud-hidden");
    clearTimeout(pcCast.hudTimer);
    if (autoHide) {
      pcCast.hudTimer = setTimeout(() => {
        if (pcCast.active) hud.classList.add("hud-hidden");
      }, 4200);
    }
  }

  function togglePcCastHud() {
    const hud = $("#pc-cast-hud");
    if (!hud) return false;
    if (hud.classList.contains("hud-hidden")) {
      showPcCastHud(true);
      return true;
    }
    hud.classList.add("hud-hidden");
    clearTimeout(pcCast.hudTimer);
    return false;
  }

  function setPcCastStatus(title, sub, visible = true) {
    const box = $("#pc-cast-status-box");
    if (!box) return;
    box.classList.toggle("hidden", !visible);
    if ($("#pc-cast-status-title")) $("#pc-cast-status-title").textContent = title || "";
    if ($("#pc-cast-status-sub")) $("#pc-cast-status-sub").textContent = sub || "";
  }

  function syncCastQualityButtons() {
    $$("[data-cast-q]").forEach((b) => {
      b.classList.toggle("active", b.dataset.castQ === pcCast.quality);
    });
  }

  function syncCastMuteButton() {
    const btn = $("#btn-cast-mute");
    const vid = $("#pc-cast-video");
    if (vid) vid.muted = pcCast.muted;
    if (btn) btn.textContent = pcCast.muted ? "🔇 已静音" : "🔊 声音开";
  }

  function updateGamepadBadge(name) {
    if (pcCast.gpConnectedName === name) return;
    pcCast.gpConnectedName = name;
    const el = $("#pc-cast-gp-badge");
    if (!el) return;
    if (name) {
      const short = name.replace(/\s*\(.*?\)\s*/g, " ").trim().slice(0, 18) || "无线手柄";
      el.textContent = `🎮 ${short}`;
      el.classList.add("connected");
    } else {
      el.textContent = "🎮 等待手柄";
      el.classList.remove("connected");
    }
  }

  function stopGamepadPump() {
    if (pcCast.gpRaf) {
      cancelAnimationFrame(pcCast.gpRaf);
      pcCast.gpRaf = 0;
    }
    // Send neutral state before closing so no button stays held in-game
    if (pcCast.dc && pcCast.dc.readyState === "open") {
      try {
        const buf = new ArrayBuffer(14);
        pcCast.dc.send(buf);
      } catch {}
    }
    pcCast.prevGpKey = "";
  }

  function startGamepadPump() {
    stopGamepadPump();
    const deadzone = (v) => (Math.abs(v) < 0.05 ? 0 : Math.max(-1, Math.min(1, v)));
    const toI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(deadzone(v) * 32767)));
    const toU8 = (v) => Math.max(0, Math.min(255, Math.round(Math.max(0, Math.min(1, v)) * 255)));

    const pktBuf = new ArrayBuffer(14);
    const pktView = new DataView(pktBuf);

    const tick = () => {
      if (!pcCast.active) return;
      pcCast.gpRaf = requestAnimationFrame(tick);
      if (!navigator.getGamepads) return;
      const pads = navigator.getGamepads();
      let pad = null;
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i].connected) { pad = pads[i]; break; }
      }
      if (!pad) {
        updateGamepadBadge("");
        return;
      }
      updateGamepadBadge(pad.id || "Xbox Gamepad");
      if (!pcCast.dc || pcCast.dc.readyState !== "open") return;

      let mask = 0;
      const btns = pad.buttons || [];
      for (let i = 0; i < Math.min(btns.length, 17); i++) {
        if (i === 6 || i === 7) continue; // LT/RT sent as analog uint8
        if (btns[i] && (btns[i].pressed || btns[i].value > 0.5)) {
          mask |= (1 << i);
        }
      }
      const axes = pad.axes || [];
      // Some Android TV gamepads map D-Pad to axes[6]/axes[7] or axes[4]/axes[5] when buttons[12..15] empty
      if (axes.length >= 8 && !(mask & (0xF << 12))) {
        if (axes[6] < -0.5) mask |= (1 << 14);
        else if (axes[6] > 0.5) mask |= (1 << 15);
        if (axes[7] < -0.5) mask |= (1 << 12);
        else if (axes[7] > 0.5) mask |= (1 << 13);
      }

      const lx = toI16(axes[0] || 0);
      const ly = toI16(axes[1] || 0);
      const rx = toI16(axes[2] || 0);
      const ry = toI16(axes[3] || 0);
      const lt = btns[6] ? toU8(btns[6].value) : 0;
      const rt = btns[7] ? toU8(btns[7].value) : 0;

      const key = `${mask}|${lx}|${ly}|${rx}|${ry}|${lt}|${rt}`;
      const now = performance.now();
      if (key !== pcCast.prevGpKey || now - pcCast.lastGpSendTs > 250) {
        pcCast.prevGpKey = key;
        pcCast.lastGpSendTs = now;
        pktView.setUint32(0, mask >>> 0, true);
        pktView.setInt16(4, lx, true);
        pktView.setInt16(6, ly, true);
        pktView.setInt16(8, rx, true);
        pktView.setInt16(10, ry, true);
        pktView.setUint8(12, lt);
        pktView.setUint8(13, rt);
        try { pcCast.dc.send(pktBuf); } catch {}
      }
    };
    pcCast.gpRaf = requestAnimationFrame(tick);
  }

  function startCastStatsMonitor() {
    clearInterval(pcCast.statsTimer);
    pcCast.prevBytes = 0;
    pcCast.prevStatsTs = 0;
    pcCast.statsTimer = setInterval(async () => {
      if (!pcCast.active || !pcCast.pc) return;
      try {
        const stats = await pcCast.pc.getStats();
        let fps = 0, bytes = 0, ts = 0, rttMs = 0, w = 0, h = 0;
        stats.forEach((rep) => {
          if (rep.type === "inbound-rtp" && rep.kind === "video") {
            fps = Math.round(rep.framesPerSecond || 0);
            bytes = rep.bytesReceived || 0;
            ts = rep.timestamp || 0;
            w = rep.frameWidth || 0;
            h = rep.frameHeight || 0;
          } else if (rep.type === "candidate-pair" && rep.state === "succeeded" && rep.currentRoundTripTime != null) {
            rttMs = Math.round(rep.currentRoundTripTime * 1000);
          }
        });
        let mbps = "";
        if (pcCast.prevStatsTs > 0 && ts > pcCast.prevStatsTs && bytes >= pcCast.prevBytes) {
          const bps = ((bytes - pcCast.prevBytes) * 8) / ((ts - pcCast.prevStatsTs) / 1000);
          mbps = `${(bps / 1e6).toFixed(1)} Mbps`;
        }
        pcCast.prevBytes = bytes;
        pcCast.prevStatsTs = ts;
        const vid = $("#pc-cast-video");
        const rw = w || vid?.videoWidth || 0;
        const rh = h || vid?.videoHeight || 0;
        const resTxt = rw && rh ? `${rw}×${rh}` : pcCast.quality;
        const parts = [resTxt];
        if (fps > 0) parts.push(`${fps} FPS`);
        if (mbps) parts.push(mbps);
        if (rttMs > 0) parts.push(`${rttMs}ms`);
        if ($("#pc-cast-stats-text")) $("#pc-cast-stats-text").textContent = parts.join(" · ");
      } catch {}
    }, 1500);
  }

  function cleanupPcCastConnection(notifyServer = true) {
    stopGamepadPump();
    clearInterval(pcCast.statsTimer);
    clearTimeout(pcCast.hudTimer);
    if (notifyServer && pcCast.castBase && pcCast.ticket && pcCast.sessionId) {
      const url = `${pcCast.castBase}/cast/stop?ticket=${encodeURIComponent(pcCast.ticket)}`;
      const sid = pcCast.sessionId;
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sid }),
      }).catch(() => {});
    }
    try { pcCast.dc?.close(); } catch {}
    try { pcCast.pc?.close(); } catch {}
    pcCast.dc = null;
    pcCast.pc = null;
    pcCast.sessionId = "";
    const vid = $("#pc-cast-video");
    if (vid) {
      try { vid.pause(); } catch {}
      vid.srcObject = null;
    }
  }

  function stopPcLanCast() {
    pcCast.active = false;
    cleanupPcCastConnection(true);
    $("#pc-cast-overlay")?.classList.add("hidden");
    try { window.NovaNASTV?.setCastMode?.(false); } catch {}
    try { window.NovaNASTV?.setKeepScreenOn?.(false); } catch {}
    updateGamepadBadge("");
  }

  async function startPcLanCast(qualityOverride) {
    if (qualityOverride) pcCast.quality = qualityOverride;
    const overlay = $("#pc-cast-overlay");
    if (!overlay) return;
    cleanupPcCastConnection(true);
    pcCast.active = true;
    overlay.classList.remove("hidden");
    syncCastQualityButtons();
    syncCastMuteButton();
    showPcCastHud(false);
    setPcCastStatus("正在请求局域网直连凭证…", "有线局域网直连 · Intel Arc B580 硬件编码", true);
    try { window.NovaNASTV?.setCastMode?.(true); } catch {}
    try { window.NovaNASTV?.setKeepScreenOn?.(true); } catch {}
    syncNavGuard();

    try {
      const tk = await api("/api/pc/cast/ticket", { method: "POST", body: "{}" });
      if (!pcCast.active) return;
      if (!tk?.ok || !tk.ticket || !tk.cast_base) {
        throw new Error(tk?.error || "获取投屏凭证失败");
      }
      pcCast.castBase = tk.cast_base;
      pcCast.ticket = tk.ticket;

      if (!tk.has_restore_token) {
        setPcCastStatus(
          "等待电脑桌面首次授权共享…",
          "请在 Fedora 电脑屏幕上点击「共享」（勾选记住后，下次免弹窗秒连）",
          true
        );
      } else {
        setPcCastStatus("正在启动 Arc B580 硬件编码…", `直连 ${tk.cast_base} · ${pcCast.quality}`, true);
      }

      const pc = new RTCPeerConnection({ iceServers: [] });
      pcCast.pc = pc;

      // Unordered zero-retransmit DataChannel for <1ms Gamepad input
      const dc = pc.createDataChannel("input", { ordered: false, maxRetransmits: 0 });
      dc.binaryType = "arraybuffer";
      pcCast.dc = dc;

      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      const remoteStream = new MediaStream();
      pc.ontrack = (ev) => {
        try {
          if (ev.receiver && "playoutDelayHint" in ev.receiver) {
            ev.receiver.playoutDelayHint = 0;
          }
        } catch {}
        if (ev.streams && ev.streams[0]) {
          ev.streams[0].getTracks().forEach((tr) => {
            if (!remoteStream.getTrackById(tr.id)) remoteStream.addTrack(tr);
          });
        } else if (ev.track) {
          remoteStream.addTrack(ev.track);
        }
        const vid = $("#pc-cast-video");
        if (vid && vid.srcObject !== remoteStream) {
          vid.srcObject = remoteStream;
          vid.muted = pcCast.muted;
          vid.play().catch(() => {
            // Autoplay fallback: start muted if browser policy blocks unmuted autoplay
            vid.muted = true;
            pcCast.muted = true;
            syncCastMuteButton();
            vid.play().catch(() => {});
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === "connected" || st === "completed") {
          setPcCastStatus("", "", false);
          showPcCastHud(true);
          startGamepadPump();
          startCastStatsMonitor();
        } else if (st === "failed" || st === "disconnected") {
          if (pcCast.active) {
            setPcCastStatus("投屏连接已断开", "按遥控器「重连」或返回键退出", true);
            showPcCastHud(false);
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Wait briefly for local LAN ICE candidates to finish gathering
      await new Promise((resolve) => {
        if (pc.iceGatheringState === "complete") { resolve(); return; }
        const timer = setTimeout(resolve, 900);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(timer);
            resolve();
          }
        };
      });

      if (!pcCast.active) return;
      const offerUrl = `${pcCast.castBase}/cast/offer?ticket=${encodeURIComponent(pcCast.ticket)}`;
      const resp = await fetch(offerUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: pc.localDescription.sdp,
          quality: pcCast.quality,
          audio: true,
        }),
      });
      const ans = await resp.json().catch(() => ({}));
      if (!pcCast.active) return;
      if (!resp.ok || !ans.ok || !ans.sdp) {
        throw new Error(ans.error || `电脑端返回错误 (HTTP ${resp.status})`);
      }
      pcCast.sessionId = ans.session_id || "";
      await pc.setRemoteDescription({ type: "answer", sdp: ans.sdp });
      if ($("#pc-cast-stats-text")) {
        $("#pc-cast-stats-text").textContent = `${ans.width || 1920}×${ans.height || 1080} · ${ans.fps || 60} FPS`;
      }
    } catch (err) {
      if (!pcCast.active) return;
      setPcCastStatus("投屏连接失败", err?.message || String(err), true);
      showPcCastHud(false);
    }
  }

  $("#btn-pc-lan-cast")?.addEventListener("click", () => startPcLanCast());
  $("#btn-cast-close")?.addEventListener("click", stopPcLanCast);
  $("#btn-cast-reconnect")?.addEventListener("click", () => startPcLanCast());
  $("#btn-cast-mute")?.addEventListener("click", () => {
    pcCast.muted = !pcCast.muted;
    syncCastMuteButton();
    showPcCastHud(true);
  });
  $$("[data-cast-q]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.castQ;
      if (q && q !== pcCast.quality) startPcLanCast(q);
    });
  });
  $("#pc-cast-video")?.addEventListener("click", () => togglePcCastHud());
  window.addEventListener("beforeunload", () => { if (pcCast.active) cleanupPcCastConnection(true); });

  window.__novanasStartPcCast = startPcLanCast;
  window.__novanasStopPcCast = stopPcLanCast;
  window.__novanasTogglePcCastHud = togglePcCastHud;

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
    if (state.activePage !== "music" && typeof switchPage === "function") {
      switchPage("music");
    }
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
