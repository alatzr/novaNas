  // ================= Root Hardware & Advanced Services Console =================
  let rootctlData = null;
  let _lastRootctlFetchTs = 0;

  function _fmtAghPauseText(agh) {
    if (!agh || !agh.running) return { pill: "未运行", cls: "off", btn: "已停用" };
    if (agh.protection_enabled) return { pill: "防护中", cls: "ok", btn: "暂停 5 分钟" };
    const ms = Number(agh.protection_disabled_duration || 0);
    if (ms > 0) {
      const mins = Math.max(1, Math.ceil(ms / 60000));
      return { pill: `已暂停 ${mins}m`, cls: "paused", btn: "恢复拦截" };
    }
    return { pill: "已关闭", cls: "paused", btn: "恢复拦截" };
  }

  function renderRootctl(data) {
    rootctlData = data || null;
    const badge = $("#rootctl-badge");
    const lanIp = (data && data.lan_ip) || state.ip || "192.168.1.222";
    const homeBar = $("#home-adguard-bar");
    if (!data || !data.root_active) {
      if (homeBar) homeBar.classList.add("hidden");
      if (badge) badge.textContent = "未检测到 Root 守护";
      if ($("#rc-bat-sub")) $("#rc-bat-sub").textContent = data?.error || "Root 硬件守护未运行";
      return;
    }
    const b = data.battery || {};
    const g = b.guard || {};
    const c = data.cpu || {};
    const s = data.services || {};
    const agh = data.adguard || {};
    const gw = data.gateway || {};
    if (badge) {
      badge.textContent = gw.active
        ? "Magisk Root · 旁路由在线"
        : (s.native_chroot ? "Magisk Root · 原生 chroot" : "Magisk Root 在线");
    }

    // Home dashboard AdGuard & Side-Router strip
    if (homeBar) {
      homeBar.classList.remove("hidden");
      const st = _fmtAghPauseText(agh);
      const pill = $("#home-agh-pill");
      if (pill) {
        pill.textContent = st.pill;
        pill.className = `home-netguard-pill ${st.cls}`;
      }
      const gwPill = $("#home-gw-pill");
      if (gwPill) {
        gwPill.classList.toggle("hidden", !gw.active);
        gwPill.textContent = `旁路由 ${lanIp}`;
      }
      const statsEl = $("#home-agh-stats");
      if (statsEl) {
        if (agh.running) {
          const q = Number(agh.num_queries || 0).toLocaleString();
          const blk = Number(agh.num_blocked || 0).toLocaleString();
          const ratio = Number(agh.block_ratio || 0).toFixed(1);
          const ms = Number(agh.avg_ms || 0).toFixed(1);
          statsEl.textContent = `今日拦截 ${blk} (${ratio}%) · 查询 ${q} · 响应 ${ms}ms`;
        } else {
          statsEl.textContent = "AdGuard Home 未运行 · 可在设置中一键重启";
        }
      }
      const homePauseBtn = $("#btn-home-agh-pause");
      if (homePauseBtn) {
        homePauseBtn.textContent = st.btn;
        homePauseBtn.disabled = !agh.running;
        homePauseBtn.classList.toggle("btn-primary", agh.running && !agh.protection_enabled);
        homePauseBtn.classList.toggle("btn-soft", !agh.running || !!agh.protection_enabled);
      }
      if ($("#btn-home-agh-open")) {
        $("#btn-home-agh-open").href = `http://${lanIp}:3053/`;
      }
    }
    const chgText = b.charger_enabled ? (b.status === "Charging" ? "充电中" : "已通电") : "已硬件停充";
    if ($("#rc-bat-sub")) {
      $("#rc-bat-sub").textContent = `${b.capacity ?? "--"}% · ${b.temp_c ?? "--"}°C · ${chgText}（保护 ${g.start_pct ?? 60}%–${g.stop_pct ?? 75}%）`;
    }
    if ($("#rc-bat-meta")) {
      $("#rc-bat-meta").textContent = `状态：${b.status || "--"} · 健康：${b.health || "--"} · 电压：${b.voltage_v ?? "--"}V · 电流：${b.current_ma ?? "--"}mA · 循环：${b.cycle_count ?? "--"} 次`;
    }
    if ($("#rc-stop-pct") && document.activeElement !== $("#rc-stop-pct")) $("#rc-stop-pct").value = g.stop_pct ?? 75;
    if ($("#rc-start-pct") && document.activeElement !== $("#rc-start-pct")) $("#rc-start-pct").value = g.start_pct ?? 60;
    if ($("#rc-max-temp") && document.activeElement !== $("#rc-max-temp")) $("#rc-max-temp").value = Math.round((g.max_temp ?? 420) / 10);
    const chgBtn = $("#btn-rc-chg-toggle");
    if (chgBtn) {
      chgBtn.textContent = b.charger_enabled ? "立即停充" : "恢复充电";
    }

    const govNameMap = { powersave: "节能", interactive: "均衡", performance: "性能", conservative: "保守", ondemand: "按需" };
    const curGov = c.little_governor || "--";
    if ($("#rc-cpu-sub")) {
      $("#rc-cpu-sub").textContent = `当前：${govNameMap[curGov] || curGov} (${curGov}) · 大核 ${c.big_governor || "--"}`;
    }
    $$("#rc-cpu-btns button[data-rc-gov]").forEach((btn) => {
      const active = btn.dataset.rcGov === curGov;
      btn.classList.toggle("btn-primary", active);
      btn.classList.toggle("btn-soft", !active);
    });

    const aghSt = _fmtAghPauseText(agh);
    if ($("#rc-agh-sub")) {
      if (s.adguardhome) {
        const q = Number(agh.num_queries || 0).toLocaleString();
        const blk = Number(agh.num_blocked || 0).toLocaleString();
        const ratio = Number(agh.block_ratio || 0).toFixed(1);
        $("#rc-agh-sub").textContent = `${aghSt.pill} · 今日拦截 ${blk} (${ratio}%) / 查询 ${q} · DNS ${lanIp}:53`;
      } else {
        $("#rc-agh-sub").textContent = "未运行 · 点击右侧重启";
      }
    }
    const rcPauseBtn = $("#btn-rc-agh-pause");
    if (rcPauseBtn) {
      rcPauseBtn.textContent = aghSt.btn;
      rcPauseBtn.disabled = !s.adguardhome;
      rcPauseBtn.classList.toggle("btn-primary", s.adguardhome && !agh.protection_enabled);
      rcPauseBtn.classList.toggle("btn-soft", !s.adguardhome || !!agh.protection_enabled);
    }
    if ($("#btn-rc-agh-open")) {
      $("#btn-rc-agh-open").href = `http://${lanIp}:3053/`;
    }

    if ($("#rc-gw-sub")) {
      $("#rc-gw-sub").textContent = gw.active
        ? `已开启 · 网关 ${lanIp} · redir :${gw.redir_port || 7892}${gw.dns_hijack ? " · DNS 劫持" : ""}${gw.block_quic ? " · 禁 QUIC" : ""}`
        : (gw.redir_port_up ? `未开启 · 点击展开一键启用透明网关` : `Mihomo redir :${gw.redir_port || 7892} 未监听`);
    }
    if ($("#rc-gw-guide")) {
      $("#rc-gw-guide").textContent = `在路由器 DHCP 或手机/电脑网络设置中，将「网关」和「DNS」都设为 ${lanIp}，设备无需手动填 HTTP 代理即可自动分流科学上网 + 全屋去广告。`;
    }
    if ($("#rc-gw-dns-hijack")) $("#rc-gw-dns-hijack").checked = !!gw.dns_hijack;
    if ($("#rc-gw-block-quic")) $("#rc-gw-block-quic").checked = !!gw.block_quic;
    const gwBtn = $("#btn-rc-gw-toggle");
    if (gwBtn) {
      gwBtn.textContent = gw.active ? "关闭旁路由" : "开启旁路由";
      gwBtn.classList.toggle("btn-danger", !!gw.active);
      gwBtn.classList.toggle("btn-primary", !gw.active);
    }

    if ($("#rc-smb-sub")) {
      const chrootTag = s.native_chroot ? "原生 chroot" : "proot";
      $("#rc-smb-sub").textContent = s.smb
        ? `运行中 · \\\\${lanIp}\\NovaNAS · ${chrootTag} (qB ${s.qbittorrent ? "✓" : "✕"} / DLNA ${s.minidlna ? "✓" : "✕"})`
        : `SMB 未运行 · ${chrootTag}`;
    }

    if ($("#rc-guard-sub")) {
      $("#rc-guard-sub").textContent = `电池守护 ${s.battery_guard ? "✓" : "✕"} · 网络看门狗 ${s.net_watchdog ? "✓" : "✕"} · 内核唤醒锁 ${s.kernel_wakelock ? "✓" : "✕"}`;
    }
    if ($("#rc-guard-logs")) {
      const bLogs = (data.logs?.battery_guard || []).join("\n") || "暂无电池守护记录";
      const nLogs = (data.logs?.net_watchdog || []).join("\n") || "暂无网络看门狗记录";
      const gLogs = (data.logs?.gateway || []).join("\n") || "暂无旁路由切换记录";
      $("#rc-guard-logs").textContent = `[电池防鼓包守护]\n${bLogs}\n\n[Wi-Fi 断网自愈看门狗]\n${nLogs}\n\n[旁路由透明网关]\n${gLogs}`;
    }

    // Sync Overview Hardware Control Modal (#hwctrl-modal)
    renderHwctrlModal(data);
  }

  let _hwctrlTab = "cpu";
  const _hwctrlTitles = { cpu: "处理器性能与系统守护", battery: "电池防鼓包与充电控制", net: "网络与高级服务中心" };

  function setHwctrlTab(tab) {
    _hwctrlTab = tab in _hwctrlTitles ? tab : "cpu";
    if ($("#hwctrl-title")) $("#hwctrl-title").textContent = _hwctrlTitles[_hwctrlTab];
    $$("#hwctrl-tabs .hwctrl-tab").forEach((b) => b.classList.toggle("active", b.dataset.hwtab === _hwctrlTab));
    ["cpu", "battery", "net"].forEach((k) => {
      $(`#hw-pane-${k}`)?.classList.toggle("hidden", k !== _hwctrlTab);
    });
  }

  function renderHwctrlModal(data) {
    if (!$("#hwctrl-modal")) return;
    const lanIp = (data && data.lan_ip) || state.ip || "192.168.1.222";
    const offline = $("#hwctrl-offline");
    const badge = $("#hwctrl-badge");
    if (!data || !data.root_active) {
      if (offline) offline.classList.remove("hidden");
      if (badge) badge.textContent = "Root 未在线";
      return;
    }
    if (offline) offline.classList.add("hidden");
    const b = data.battery || {};
    const g = b.guard || {};
    const c = data.cpu || {};
    const s = data.services || {};
    const agh = data.adguard || {};
    const gw = data.gateway || {};

    if (badge) badge.textContent = gw.active ? "Root · 旁路由在线" : "Magisk Root 在线";

    // CPU tab
    const govNameMap = { powersave: "节能", interactive: "均衡", performance: "性能", conservative: "保守", ondemand: "按需" };
    const curGov = c.little_governor || "--";
    if ($("#hw-cpu-sub")) $("#hw-cpu-sub").textContent = `当前：${govNameMap[curGov] || curGov} (${curGov}) · 大核 ${c.big_governor || "--"}`;
    $$("#hw-cpu-btns .hwctrl-gov-card").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.hwGov === curGov);
    });
    if ($("#hw-guard-sub")) {
      $("#hw-guard-sub").textContent = `电池守护 ${s.battery_guard ? "✓" : "✕"} · 网络看门狗 ${s.net_watchdog ? "✓" : "✕"} · 内核唤醒锁 ${s.kernel_wakelock ? "✓" : "✕"}`;
    }
    if ($("#hw-guard-logs")) {
      const bLogs = (data.logs?.battery_guard || []).join("\n") || "暂无电池守护记录";
      const nLogs = (data.logs?.net_watchdog || []).join("\n") || "暂无网络看门狗记录";
      const gLogs = (data.logs?.gateway || []).join("\n") || "暂无旁路由切换记录";
      $("#hw-guard-logs").textContent = `[电池防鼓包守护]\n${bLogs}\n\n[Wi-Fi 断网自愈看门狗]\n${nLogs}\n\n[旁路由透明网关]\n${gLogs}`;
    }

    // Battery tab
    const chgText = b.charger_enabled ? (b.status === "Charging" ? "充电中" : "已通电") : "已硬件停充";
    if ($("#hw-bat-sub")) $("#hw-bat-sub").textContent = `${b.capacity ?? "--"}% · ${b.temp_c ?? "--"}°C · ${chgText}（保护 ${g.start_pct ?? 60}%–${g.stop_pct ?? 75}%）`;
    if ($("#hw-bat-meta")) $("#hw-bat-meta").textContent = `状态：${b.status || "--"} · 健康：${b.health || "--"} · 电压：${b.voltage_v ?? "--"}V · 电流：${b.current_ma ?? "--"}mA · 循环：${b.cycle_count ?? "--"} 次`;
    if ($("#hw-stop-pct") && document.activeElement !== $("#hw-stop-pct")) $("#hw-stop-pct").value = g.stop_pct ?? 75;
    if ($("#hw-start-pct") && document.activeElement !== $("#hw-start-pct")) $("#hw-start-pct").value = g.start_pct ?? 60;
    if ($("#hw-max-temp") && document.activeElement !== $("#hw-max-temp")) $("#hw-max-temp").value = Math.round((g.max_temp ?? 420) / 10);
    if ($("#btn-hw-chg-toggle")) $("#btn-hw-chg-toggle").textContent = b.charger_enabled ? "立即停充" : "恢复充电";

    // Net tab (AdGuard + Side-Router + SMB)
    const aghSt = _fmtAghPauseText(agh);
    if ($("#hw-agh-pill")) {
      $("#hw-agh-pill").textContent = aghSt.pill;
      $("#hw-agh-pill").className = `home-netguard-pill ${aghSt.cls}`;
    }
    if ($("#hw-agh-sub")) {
      if (s.adguardhome) {
        const q = Number(agh.num_queries || 0).toLocaleString();
        const blk = Number(agh.num_blocked || 0).toLocaleString();
        const ratio = Number(agh.block_ratio || 0).toFixed(1);
        const ms = Number(agh.avg_ms || 0).toFixed(1);
        $("#hw-agh-sub").textContent = `今日拦截 ${blk} (${ratio}%) · 查询 ${q} · 响应 ${ms}ms · DNS ${lanIp}:53`;
      } else {
        $("#hw-agh-sub").textContent = "未运行 · 点击下方重启";
      }
    }
    const hwPauseBtn = $("#btn-hw-agh-pause");
    if (hwPauseBtn) {
      hwPauseBtn.textContent = aghSt.btn;
      hwPauseBtn.disabled = !s.adguardhome;
      hwPauseBtn.classList.toggle("btn-primary", s.adguardhome && !agh.protection_enabled);
      hwPauseBtn.classList.toggle("btn-soft", !s.adguardhome || !!agh.protection_enabled);
    }
    if ($("#btn-hw-agh-open")) $("#btn-hw-agh-open").href = `http://${lanIp}:3053/`;

    if ($("#hw-gw-pill")) {
      $("#hw-gw-pill").textContent = gw.active ? "已开启" : "未开启";
      $("#hw-gw-pill").className = `home-netguard-pill ${gw.active ? "gw" : "off"}`;
    }
    if ($("#hw-gw-sub")) {
      $("#hw-gw-sub").textContent = gw.active
        ? `网关 ${lanIp} · redir :${gw.redir_port || 7892}${gw.dns_hijack ? " · DNS 劫持" : ""}${gw.block_quic ? " · 禁 QUIC" : ""}`
        : (gw.redir_port_up ? "透明网关未开启" : `Mihomo redir :${gw.redir_port || 7892} 未监听`);
    }
    if ($("#hw-gw-guide")) {
      $("#hw-gw-guide").textContent = `设备网关与 DNS 设为 ${lanIp}（代理选「无」）即可自动分流 + 全屋去广告。`;
    }
    if ($("#hw-gw-dns-hijack")) $("#hw-gw-dns-hijack").checked = !!gw.dns_hijack;
    if ($("#hw-gw-block-quic")) $("#hw-gw-block-quic").checked = !!gw.block_quic;
    const hwGwBtn = $("#btn-hw-gw-toggle");
    if (hwGwBtn) {
      hwGwBtn.textContent = gw.active ? "关闭旁路由" : "开启旁路由";
      hwGwBtn.classList.toggle("btn-danger", !!gw.active);
      hwGwBtn.classList.toggle("btn-primary", !gw.active);
    }

    if ($("#hw-smb-sub")) {
      const chrootTag = s.native_chroot ? "原生 chroot" : "proot";
      $("#hw-smb-sub").textContent = s.smb
        ? `运行中 · \\\\${lanIp}\\NovaNAS · ${chrootTag} (qB ${s.qbittorrent ? "✓" : "✕"} / DLNA ${s.minidlna ? "✓" : "✕"})`
        : `SMB 未运行 · ${chrootTag}`;
    }
  }

  function openHwctrlModal(tab) {
    setHwctrlTab(tab);
    const m = $("#hwctrl-modal");
    if (!m) return;
    resetFloatingModalPos(m);
    m.classList.remove("hidden");
    initFloatingModalDrag(m);
    syncNavGuard();
    loadRootctlStatus(true);
  }

  function closeHwctrlModal() {
    $("#hwctrl-modal")?.classList.add("hidden");
  }

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("#hwctrl-modal") && !$("#hwctrl-modal").classList.contains("hidden")) {
      closeHwctrlModal();
    } else if ($("#storage-modal") && !$("#storage-modal").classList.contains("hidden")) {
      closeStorageModal();
    }
  });

  $("#card-home-cpu")?.addEventListener("click", () => openHwctrlModal("cpu"));
  $("#card-home-battery")?.addEventListener("click", () => openHwctrlModal("battery"));
  $("#card-home-net")?.addEventListener("click", () => openHwctrlModal("net"));
  $("#btn-hwctrl-close")?.addEventListener("click", closeHwctrlModal);
  $("#hwctrl-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#hwctrl-modal")) closeHwctrlModal();
  });
  $("#btn-hwctrl-refresh")?.addEventListener("click", async () => {
    await loadRootctlStatus(true);
    toast("已刷新硬件与服务状态");
  });
  $$("#hwctrl-tabs .hwctrl-tab").forEach((btn) => {
    btn.addEventListener("click", () => setHwctrlTab(btn.dataset.hwtab));
  });
  $$("#hw-cpu-btns .hwctrl-gov-card").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gov = btn.dataset.hwGov;
      try {
        const res = await api("/api/rootctl/cpu", { method: "POST", body: JSON.stringify({ governor: gov }) });
        if (res.status) renderRootctl(res.status);
        toast(`CPU 调度已切换为：${btn.querySelector(".hwctrl-gov-name")?.textContent || gov}`);
      } catch (err) { toast(err.message || "切换 CPU 调度失败"); }
    });
  });
  $("#btn-hw-bat-save")?.addEventListener("click", async () => {
    const stop_pct = parseInt($("#hw-stop-pct")?.value || "75", 10);
    const start_pct = parseInt($("#hw-start-pct")?.value || "60", 10);
    const max_temp = Math.round(parseFloat($("#hw-max-temp")?.value || "42") * 10);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ stop_pct, start_pct, max_temp }),
      });
      if (res.status) renderRootctl(res.status);
      toast(`已保存防鼓包阈值：${start_pct}%–${stop_pct}% / ${Math.round(max_temp / 10)}°C`);
    } catch (err) { toast(err.message || "保存失败"); }
  });
  $("#btn-hw-chg-toggle")?.addEventListener("click", async () => {
    const curEnabled = !!(rootctlData?.battery?.charger_enabled);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ charger_enabled: !curEnabled }),
      });
      if (res.status) renderRootctl(res.status);
      toast(!curEnabled ? "已恢复硬件充电" : "已硬件暂停充电");
    } catch (err) { toast(err.message || "切换充电开关失败"); }
  });
  $("#btn-hw-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-hw-agh-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "adguardhome", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("AdGuard Home 已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-hw-gw-toggle")?.addEventListener("click", async () => {
    const nextEnabled = !(rootctlData?.gateway?.active);
    const dns_hijack = !!$("#hw-gw-dns-hijack")?.checked;
    const block_quic = !!$("#hw-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast(nextEnabled ? "全家无感旁路由已开启" : "旁路由透明网关已关闭");
    } catch (err) { toast(err.message || "切换旁路由失败"); }
  });
  $("#btn-hw-gw-save")?.addEventListener("click", async () => {
    const enabled = !!(rootctlData?.gateway?.active ?? true);
    const dns_hijack = !!$("#hw-gw-dns-hijack")?.checked;
    const block_quic = !!$("#hw-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast("旁路由选项已保存并应用");
    } catch (err) { toast(err.message || "保存旁路由选项失败"); }
  });
  $("#btn-hw-smb-copy")?.addEventListener("click", () => {
    const ip = rootctlData?.lan_ip || state.ip || "192.168.1.222";
    copyText(`\\\\${ip}\\NovaNAS`);
  });
  $("#btn-hw-smb-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "smb", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("SMB 共享服务已重启");
    } catch (err) { toast(err.message || "重启 SMB 失败"); }
  });
  $("#btn-hw-chroot-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "chroot", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("原生 chroot 服务（qB / MiniDLNA / SMB）已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-hw-reboot-root")?.addEventListener("click", async () => {
    if (!confirm("确认立即执行「带 Root 安全重启 (reboot recovery)」？\n重启约需 40 秒，开机后所有 NAS 服务、AdGuard、SMB 与防鼓包守护将自动恢复。")) return;
    try {
      await api("/api/rootctl/reboot", { method: "POST", body: JSON.stringify({ mode: "recovery" }) });
      toast("已发送带 Root 重启指令，请等待约 40 秒后刷新页面");
    } catch (err) { toast(err.message || "重启指令发送失败"); }
  });

  async function loadRootctlStatus(force = false) {
    if (!$("#rootctl-group") && !$("#home-adguard-bar")) return;
    const now = Date.now();
    if (!force && now - _lastRootctlFetchTs < 15000) return;
    _lastRootctlFetchTs = now;
    try {
      const d = await api("/api/rootctl/status");
      renderRootctl(d);
    } catch (e) {
      renderRootctl({ root_active: false, error: e.message });
    }
  }

  async function toggleAdguardProtection() {
    const agh = rootctlData?.adguard || {};
    const action = agh.protection_enabled ? "pause" : "enable";
    try {
      const res = await api("/api/rootctl/adguard", {
        method: "POST",
        body: JSON.stringify(action === "pause" ? { action: "pause", minutes: 5 } : { action: "enable" }),
      });
      if (res.status) renderRootctl(res.status);
      toast(action === "pause" ? "已暂停全屋去广告 5 分钟（到期自动恢复）" : "已立即恢复 AdGuard Home 去广告防护");
    } catch (err) { toast(err.message || "切换去广告状态失败"); }
  }

  $("#btn-home-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-rc-agh-pause")?.addEventListener("click", toggleAdguardProtection);
  $("#btn-home-gw-jump")?.addEventListener("click", () => {
    switchPage("settings");
    setTimeout(() => {
      const el = $("#rc-gw-details");
      if (el) {
        el.open = true;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 180);
  });
  $("#btn-rc-gw-toggle")?.addEventListener("click", async () => {
    const nextEnabled = !(rootctlData?.gateway?.active);
    const dns_hijack = !!$("#rc-gw-dns-hijack")?.checked;
    const block_quic = !!$("#rc-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast(nextEnabled ? "全家无感旁路由已开启" : "旁路由透明网关已关闭");
    } catch (err) { toast(err.message || "切换旁路由失败"); }
  });
  $("#btn-rc-gw-save")?.addEventListener("click", async () => {
    const enabled = !!(rootctlData?.gateway?.active ?? true);
    const dns_hijack = !!$("#rc-gw-dns-hijack")?.checked;
    const block_quic = !!$("#rc-gw-block-quic")?.checked;
    try {
      const res = await api("/api/rootctl/gateway", {
        method: "POST",
        body: JSON.stringify({ enabled, dns_hijack, block_quic }),
      });
      if (res.status) renderRootctl(res.status);
      toast("旁路由选项已保存并应用");
    } catch (err) { toast(err.message || "保存旁路由选项失败"); }
  });

  $("#btn-rc-refresh")?.addEventListener("click", async () => {
    await loadRootctlStatus(true);
    toast("已刷新 Root 硬件状态");
  });
  $("#btn-rc-bat-save")?.addEventListener("click", async () => {
    const stop_pct = parseInt($("#rc-stop-pct")?.value || "75", 10);
    const start_pct = parseInt($("#rc-start-pct")?.value || "60", 10);
    const max_temp = Math.round(parseFloat($("#rc-max-temp")?.value || "42") * 10);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ stop_pct, start_pct, max_temp }),
      });
      if (res.status) renderRootctl(res.status);
      toast(`已保存防鼓包阈值：${start_pct}%–${stop_pct}% / ${Math.round(max_temp / 10)}°C`);
    } catch (err) { toast(err.message || "保存失败"); }
  });
  $("#btn-rc-chg-toggle")?.addEventListener("click", async () => {
    const curEnabled = !!(rootctlData?.battery?.charger_enabled);
    try {
      const res = await api("/api/rootctl/battery", {
        method: "POST",
        body: JSON.stringify({ charger_enabled: !curEnabled }),
      });
      if (res.status) renderRootctl(res.status);
      toast(!curEnabled ? "已恢复硬件充电" : "已硬件暂停充电");
    } catch (err) { toast(err.message || "切换充电开关失败"); }
  });
  $$("#rc-cpu-btns button[data-rc-gov]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gov = btn.dataset.rcGov;
      try {
        const res = await api("/api/rootctl/cpu", {
          method: "POST",
          body: JSON.stringify({ governor: gov }),
        });
        if (res.status) renderRootctl(res.status);
        toast(`CPU 调度已切换为：${btn.textContent} (${gov})`);
      } catch (err) { toast(err.message || "切换 CPU 调度失败"); }
    });
  });
  $("#btn-rc-agh-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "adguardhome", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("AdGuard Home 已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-rc-smb-copy")?.addEventListener("click", () => {
    const ip = rootctlData?.lan_ip || state.ip || "192.168.1.222";
    copyText(`\\\\${ip}\\NovaNAS`);
  });
  $("#btn-rc-smb-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "smb", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("SMB 共享服务已重启");
    } catch (err) { toast(err.message || "重启 SMB 失败"); }
  });
  $("#btn-rc-chroot-restart")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/rootctl/service", { method: "POST", body: JSON.stringify({ service: "chroot", action: "restart" }) });
      if (res.status) renderRootctl(res.status);
      toast("原生 chroot 服务（qB / MiniDLNA / SMB）已重启");
    } catch (err) { toast(err.message || "重启失败"); }
  });
  $("#btn-rc-reboot-root")?.addEventListener("click", async () => {
    if (!confirm("确认立即执行「带 Root 安全重启 (reboot recovery)」？\n重启约需 40 秒，开机后所有 NAS 服务、AdGuard、SMB 与防鼓包守护将自动恢复。")) return;
    try {
      await api("/api/rootctl/reboot", { method: "POST", body: JSON.stringify({ mode: "recovery" }) });
      toast("已发送带 Root 重启指令，请等待约 40 秒后刷新页面");
    } catch (err) { toast(err.message || "重启指令发送失败"); }
  });
