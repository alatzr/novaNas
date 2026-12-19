  // ============================================================
  // Floating Sidebar Collapse + Collapsible Groups + Home Pin/Filter + Ctrl+K Spotlight
  // ============================================================
  const SB_COLLAPSE_KEY = "novanas_sidebar_collapsed";
  const SB_GROUPS_KEY = "novanas_sidebar_groups";
  const PINNED_APPS_KEY = "novanas_pinned_apps";
  const DEFAULT_PINNED_APPS = ["files", "music", "ai", "media", "comics", "ytdlp", "bills", "hot"];

  // 1. Sidebar collapse-to-icon-rail
  const sidebarEl = $("#app-sidebar");
  if (sidebarEl && localStorage.getItem(SB_COLLAPSE_KEY) === "1") {
    sidebarEl.classList.add("collapsed");
  }
  $("#btn-sidebar-collapse")?.addEventListener("click", () => {
    if (!sidebarEl) return;
    const isCol = sidebarEl.classList.toggle("collapsed");
    localStorage.setItem(SB_COLLAPSE_KEY, isCol ? "1" : "0");
  });

  // 2. Sidebar collapsible groups
  let savedGroups = {};
  try { savedGroups = JSON.parse(localStorage.getItem(SB_GROUPS_KEY) || "{}"); } catch (_) {}
  $$(".nav-collapsible").forEach((grp) => {
    const gid = grp.dataset.group;
    if (gid && savedGroups[gid] === true) grp.classList.add("is-collapsed");
    grp.querySelector(".nav-group-toggle")?.addEventListener("click", () => {
      const col = grp.classList.toggle("is-collapsed");
      if (gid) {
        savedGroups[gid] = col;
        localStorage.setItem(SB_GROUPS_KEY, JSON.stringify(savedGroups));
      }
    });
  });

  // 3. Home Launchpad Pin & Category Filter (Synced to NovaNAS Server)
  function normalizePinnedApps(ids) {
    return [...new Set(ids.map((id) => id === "drama" ? "anime" : id))];
  }

  let pinnedApps = [];
  let hasLocalPinned = false;
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_APPS_KEY) || "null");
    if (Array.isArray(raw)) {
      pinnedApps = normalizePinnedApps(raw);
      hasLocalPinned = true;
    } else {
      pinnedApps = [...DEFAULT_PINNED_APPS];
    }
  } catch (_) {
    pinnedApps = [...DEFAULT_PINNED_APPS];
  }
  let activeLauncherCat = "pinned";

  async function savePinnedAppsToServer() {
    try {
      await api("/api/ui/prefs", {
        method: "POST",
        body: JSON.stringify({ pinned_apps: pinnedApps }),
      });
    } catch (err) {
      toast(`常用应用同步失败：${err?.message || "请检查网络"}`);
    }
  }
  window.addEventListener("offline", () => toast("网络已断开，部分实时数据暂停更新"));
  window.addEventListener("online", () => toast("网络已恢复连接"));

  async function syncPinnedAppsFromServer() {
    try {
      const res = await api("/api/ui/prefs");
      if (res && Array.isArray(res.pinned_apps)) {
        pinnedApps = normalizePinnedApps(res.pinned_apps);
        localStorage.setItem(PINNED_APPS_KEY, JSON.stringify(pinnedApps));
        applyLauncherFilter();
      } else if (hasLocalPinned) {
        // First migration: push existing browser favorites to NAS server
        await savePinnedAppsToServer();
      }
    } catch (_) {}
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !$("#app-view")?.classList.contains("hidden")) {
      syncPinnedAppsFromServer();
    }
  });

  function applyLauncherFilter() {
    const tiles = $$("#home-app-launcher .launch-tile");
    tiles.forEach((tile) => {
      const id = tile.dataset.appId || "";
      const cat = tile.dataset.cat || "";
      const isPinned = pinnedApps.includes(id);
      const pinBtn = tile.querySelector(".tile-pin-btn");
      if (pinBtn) {
        pinBtn.classList.toggle("pinned", isPinned);
        pinBtn.textContent = isPinned ? "★" : "☆";
        pinBtn.title = isPinned ? "取消置顶常用" : "置顶到常用";
      }
      let show = true;
      if (activeLauncherCat === "pinned") show = isPinned;
      else if (activeLauncherCat !== "all") show = (cat === activeLauncherCat);
      tile.classList.toggle("hidden", !show);
    });
  }

  $$("#home-app-launcher .launch-tile").forEach((tile) => {
    const id = tile.dataset.appId;
    if (!id || tile.querySelector(".tile-pin-btn")) return;
    const pin = document.createElement("span");
    pin.className = "tile-pin-btn";
    pin.setAttribute("role", "button");
    pin.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = pinnedApps.indexOf(id);
      if (idx >= 0) {
        pinnedApps.splice(idx, 1);
        toast("已取消常用置顶（已云同步）");
      } else {
        pinnedApps.push(id);
        toast("⭐ 已置顶到常用（已云同步）");
      }
      localStorage.setItem(PINNED_APPS_KEY, JSON.stringify(pinnedApps));
      applyLauncherFilter();
      savePinnedAppsToServer();
    });
    tile.appendChild(pin);
  });

  $$("#launcher-cats .lcat-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeLauncherCat = btn.dataset.lcat || "pinned";
      $$("#launcher-cats .lcat-pill").forEach((b) => b.classList.toggle("active", b === btn));
      applyLauncherFilter();
    });
  });
  applyLauncherFilter();

  // 4. Real-Time System Telemetry SSE (/api/system/stream) + Graceful Polling Fallback + Diagnostics Trigger
  let systemSse = null;
  let systemSseActive = false;
  let systemSseRetryTimer = null;
  let systemSseWatchdog = null;
  let systemSseBackoff = 2500;

  function _ensureOverviewHeaderTools() {
    const headMeta = $("#page-home .head-meta");
    if (!headMeta) return;
    if (!$("#home-sse-badge")) {
      const sseBadge = document.createElement("span");
      sseBadge.id = "home-sse-badge";
      sseBadge.className = "home-sse-badge";
      sseBadge.title = "实时系统遥测连接状态";
      sseBadge.innerHTML = `<span class="sse-dot" aria-hidden="true"></span><span class="sse-label">连接中</span>`;
      headMeta.prepend(sseBadge);
    }
    if (!$("#btn-home-diag")) {
      const diagBtn = document.createElement("button");
      diagBtn.id = "btn-home-diag";
      diagBtn.type = "button";
      diagBtn.className = "topbar-action-pill topbar-diag-btn";
      diagBtn.title = "打开系统健康自检";
      diagBtn.innerHTML = `<span class="topbar-diag-dot" aria-hidden="true"></span><span>系统自检</span>`;
      diagBtn.addEventListener("click", () => {
        if (typeof openDiagnosticsModal === "function") openDiagnosticsModal();
      });
      headMeta.prepend(diagBtn);
    }
  }
  _ensureOverviewHeaderTools();

  function _setSseBadgeState(mode) {
    const el = $("#home-sse-badge");
    if (!el) return;
    el.classList.toggle("live", mode === "live");
    el.classList.toggle("fallback", mode === "fallback");
    const lbl = el.querySelector(".sse-label");
    if (lbl) lbl.textContent = mode === "live" ? "SSE 实时" : "轮询";
  }

  function applySystemData(d) {
    if (!d || typeof d !== "object") return;
    state.ip = d.ip || location.hostname;
    if ($("#side-ip")) $("#side-ip").textContent = "私人云主机";
    if ($("#uptime-text") && d.uptime != null) {
      $("#uptime-text").textContent = `Huawei nova 2s · 已运行 ${fmtUptime(d.uptime)}`;
    }
    if ($("#default-pw-banner") && "default_password_changed" in d) {
      $("#default-pw-banner").classList.toggle("hidden", !!d.default_password_changed);
    }

    if (d.cpu != null) {
      $("#stat-cpu").textContent = `${Math.round(d.cpu)}%`;
      setRing($("#ring-cpu"), d.cpu);
    }

    if (d.memory) {
      $("#stat-mem").textContent = `${Math.round(d.memory.percent)}%`;
      setRing($("#ring-mem"), d.memory.percent);
      $("#stat-mem-used").textContent = fmtBytes(d.memory.used);
      $("#stat-mem-total").textContent = `共 ${fmtBytes(d.memory.total)}`;
    }

    if (d.disk) {
      $("#stat-disk").textContent = `${Math.round(d.disk.percent)}%`;
      setRing($("#ring-disk"), d.disk.percent);
      const extSd = d.disk.external;
      if (extSd && extSd.mounted) {
        $("#stat-disk-free").textContent = `${fmtBytes(d.disk.free)} 可用`;
        $("#stat-disk-total").textContent = `内置 ${fmtBytes(d.disk.internal?.free || 0)} + SD ${fmtBytes(extSd.free)}${extSd.writable ? "" : " (只读)"}`;
        $("#side-disk-sub").textContent = `总余 ${fmtBytes(d.disk.free)} / ${fmtBytes(d.disk.total)} (含SD卡)`;
        $("#dir-pill-sd")?.classList.remove("hidden");
      } else {
        $("#stat-disk-free").textContent = `${fmtBytes(d.disk.free)} 可用`;
        $("#stat-disk-total").textContent = `共 ${fmtBytes(d.disk.total)}`;
        $("#side-disk-sub").textContent = `剩余 ${fmtBytes(d.disk.free)} / ${fmtBytes(d.disk.total)}`;
        $("#dir-pill-sd")?.classList.add("hidden");
      }

      $("#side-disk-pct").textContent = `${d.disk.percent}%`;
      $("#side-disk-bar").style.width = `${Math.min(100, d.disk.percent)}%`;
    }

    if (d.net) {
      $("#stat-rx").textContent = `${fmtBytes(d.net.rx_bps)}/s`;
      $("#stat-tx").textContent = `${fmtBytes(d.net.tx_bps)}/s`;
    }

    const bat = d.battery || {};
    if (bat.available) {
      const pct = bat.percentage ?? 0;
      const charging = bat.status === "CHARGING";
      const full = bat.status === "FULL";
      const plugged = bat.plugged && bat.plugged !== "UNPLUGGED";
      let stLabel = "电池供电";
      if (charging) stLabel = "充电中";
      else if (full) stLabel = "已充满";
      else if (plugged) stLabel = "电源直供";
      $("#stat-bat").textContent = `${pct}%`;
      setRing($("#ring-bat"), pct);
      $("#stat-bat-status").textContent = stLabel;
      const tempEl = $("#stat-bat-temp");
      tempEl.textContent = `温度 ${bat.temperature}°C · ${bat.health === "GOOD" ? "健康" : bat.health}`;
      tempEl.classList.toggle("temp-warn", bat.temperature >= 40);

      const mBat = $("#mobile-bat-pill");
      if (mBat) {
        mBat.textContent = `${charging || plugged ? "⚡" : ""}${pct}%`;
        mBat.classList.remove("hidden");
      }
    }

    const host = location.hostname || state.ip;
    const qbUrl = `http://${host}:8080/`;
    const olUrl = `http://${host}:5244/`;
    if ($("#link-qb")) $("#link-qb").href = qbUrl;
    if ($("#side-link-qb")) $("#side-link-qb").href = qbUrl;
    if ($("#link-openlist")) $("#link-openlist").href = olUrl;
    if ($("#side-link-openlist")) $("#side-link-openlist").href = olUrl;

    if ($("#addr-webdav")) $("#addr-webdav").textContent = `http://${state.ip}:5244/dav`;
    if ($("#addr-sftp")) $("#addr-sftp").textContent = `sftp://${state.ip}:8022/sdcard/NAS`;
    if ($("#addr-ssh")) $("#addr-ssh").textContent = `ssh -p 8022 ${state.ip}`;
    if ($("#addr-portal")) $("#addr-portal").textContent = `http://${state.ip}:${location.port || 8888}/`;
    const tvEl = $("#addr-tv-mode");
    if (tvEl) tvEl.textContent = `http://${state.ip}:${location.port || 8888}/tv`;

    const svcs = d.services || {};
    state.services = svcs;
    $("#dot-qb")?.classList.toggle("online", !!svcs.qbittorrent);
    $("#side-dot-qb")?.classList.toggle("online", !!svcs.qbittorrent);
    $("#dot-openlist")?.classList.toggle("online", !!svcs.openlist);
    $("#side-dot-openlist")?.classList.toggle("online", !!svcs.openlist);
    $("#dot-dlna")?.classList.toggle("online", !!svcs.minidlna);

    const dlnaPill = $("#connect-dlna-pill");
    if (dlnaPill) {
      dlnaPill.textContent = svcs.minidlna ? "运行中" : "已停止";
      dlnaPill.className = `pill-state ${svcs.minidlna ? "on" : "off"}`;
    }
    const svcKeys = ["openlist", "qbittorrent", "minidlna"];
    let upCnt = 0;
    for (const k of svcKeys) {
      if (svcs[k]) upCnt++;
      const tag = $(`#svc-tag-${k}`);
      if (tag) {
        tag.textContent = svcs[k] ? "运行中" : "已停止";
        tag.className = `pill-state ${svcs[k] ? "on" : "off"}`;
      }
    }
    const sumPill = $("#svc-summary-pill");
    if (sumPill) {
      sumPill.textContent = `${upCnt}/${svcKeys.length} 运行中`;
      sumPill.className = `pill-state ${upCnt === svcKeys.length ? "on" : "off"}`;
    }
  }

  function stopSystemSse() {
    clearTimeout(systemSseWatchdog);
    clearTimeout(systemSseRetryTimer);
    systemSseRetryTimer = null;
    if (systemSse) {
      try { systemSse.close(); } catch (_) {}
      systemSse = null;
    }
    systemSseActive = false;
    _setSseBadgeState("fallback");
  }

  function _startFallbackPolling(intervalMs) {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(refreshSystem, intervalMs);
  }

  function startSystemSse() {
    if (typeof EventSource === "undefined") {
      _setSseBadgeState("fallback");
      _startFallbackPolling(3000);
      return;
    }
    if (document.hidden || $("#app-view")?.classList.contains("hidden")) return;
    if (systemSse) return;

    try {
      const es = new EventSource("/api/system/stream", { withCredentials: true });
      systemSse = es;

      const armWatchdog = () => {
        clearTimeout(systemSseWatchdog);
        systemSseWatchdog = setTimeout(() => es.onerror(), 15000);
      };
      const handlePayload = (ev) => {
        if (systemSse !== es || !ev?.data) return;
        try {
          const parsed = JSON.parse(ev.data);
          applySystemData(parsed);
          armWatchdog();
          if (!systemSseActive) {
            systemSseActive = true;
            systemSseBackoff = 2500;
            clearInterval(state.pollTimer);
            state.pollTimer = null;
            _setSseBadgeState("live");
          }
        } catch (_) {}
      };

      es.addEventListener("system", handlePayload);
      es.onmessage = handlePayload;

      es.onerror = () => {
        if (systemSse !== es) return;
        stopSystemSse();

        // Graceful fallback to HTTP polling while visible
        if (!document.hidden && !$("#app-view")?.classList.contains("hidden")) {
          const isDash = ["home", "settings"].includes(state.activePage || "home");
          _startFallbackPolling(isDash ? 3000 : 30000);
          if (isDash) {
            clearTimeout(systemSseRetryTimer);
            const delay = systemSseBackoff;
            systemSseBackoff = Math.min(30000, Math.round(systemSseBackoff * 1.8));
            systemSseRetryTimer = setTimeout(() => {
              systemSseRetryTimer = null;
              if (!document.hidden && !$("#app-view")?.classList.contains("hidden") && ["home", "settings"].includes(state.activePage || "home")) {
                startSystemSse();
              }
            }, delay);
          }
        }
      };
      armWatchdog();
    } catch (_) {
      systemSse = null;
      systemSseActive = false;
      _setSseBadgeState("fallback");
      _startFallbackPolling(3000);
    }
  }

  function syncSystemTelemetry() {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    if (document.hidden || $("#app-view")?.classList.contains("hidden")) {
      stopSystemSse();
      return;
    }
    const dashboard = ["home", "settings"].includes(state.activePage || "home");
    if (dashboard) {
      if (!systemSseActive) {
        refreshSystem();
        _startFallbackPolling(3000);
      }
      startSystemSse();
    } else {
      stopSystemSse();
      refreshSystem();
      _startFallbackPolling(30000);
    }
  }

  window.addEventListener("pagehide", () => {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    stopSystemSse();
  });
  window.addEventListener("pageshow", (ev) => {
    if (ev.persisted) syncSystemTelemetry();
  });

  async function openHomeHwctrl(tab) {
    try {
      const mod = await window.__novanasLoadChunk?.("rootctl");
      if (mod && typeof mod.openHwctrlModal === "function") {
        mod.openHwctrlModal(tab);
      }
    } catch (_) {}
  }
  window.__novanasOpenHwctrl = openHomeHwctrl;
  $("#card-home-cpu")?.addEventListener("click", () => openHomeHwctrl("cpu"));
  $("#card-home-battery")?.addEventListener("click", () => openHomeHwctrl("battery"));
  $("#card-home-net")?.addEventListener("click", () => openHomeHwctrl("net"));

  // Smart idle prefetch for rootctl + pinned Launchpad app chunks (0ms click latency without hurting first paint)
  let _idlePrefetched = false;
  function scheduleIdleChunkPrefetch() {
    if (_idlePrefetched) return;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && (conn.saveData || /2g/i.test(conn.effectiveType || ""))) return;
    _idlePrefetched = true;
    const run = () => {
      if (document.hidden || $("#app-view")?.classList.contains("hidden")) return;
      const prefetchUrls = window.__novanasChunkUrls || {};
      const pageMap = window.__novanasPageToChunk || {};
      const keys = new Set(["rootctl"]);
      (pinnedApps || []).slice(0, 6).forEach((id) => {
        const ck = pageMap[id] || (id === "wol" ? "hot-privacy-wol" : null);
        if (ck) keys.add(ck);
      });
      let delay = 0;
      keys.forEach((k) => {
        const url = prefetchUrls[k];
        if (!url || document.head.querySelector(`link[rel="prefetch"][href="${url}"]`)) return;
        setTimeout(() => {
          if (document.hidden) return;
          const lk = document.createElement("link");
          lk.rel = "prefetch";
          lk.as = "script";
          lk.href = url;
          document.head.appendChild(lk);
        }, delay);
        delay += 220;
      });
    };
    setTimeout(() => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 3000 });
      else run();
    }, 2400);
  }
  window.addEventListener("load", scheduleIdleChunkPrefetch, { once: true });
