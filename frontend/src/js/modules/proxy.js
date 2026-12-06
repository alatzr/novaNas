  // ============================================================
  // 设置 · 内置代理中心 (Mihomo)
  // ============================================================
  const pxState = {
    data: null,
    selectedGroup: "",
  };

  function fmtPxTime(ts) {
    if (!ts) return "未记录";
    try {
      const d = new Date(ts * 1000);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } catch { return ""; }
  }

  function renderProxyNodes() {
    const grid = $("#px-node-grid");
    const sel = $("#px-group-select");
    if (!grid || !sel) return;
    const d = pxState.data;
    if (!d || !d.running) {
      grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:14px 0;">代理服务未运行，点击上方「启动」即可开启</div>`;
      return;
    }
    const groups = d.groups || [];
    if (!groups.length) {
      grid.innerHTML = `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:14px 0;">暂无可选节点分组，请先更新订阅</div>`;
      return;
    }
    const grp = groups.find((g) => g.name === pxState.selectedGroup) || groups[0];
    pxState.selectedGroup = grp.name;
    sel.value = grp.name;

    grid.innerHTML = "";
    for (const n of (grp.nodes || [])) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "px-node-item" + (n.name === grp.now ? " active" : "");
      const delay = Number(n.delay || 0);
      let dCls = "";
      let dTxt = "--";
      if (delay > 0) {
        dTxt = `${delay}ms`;
        dCls = delay < 200 ? " fast" : delay < 500 ? " mid" : " slow";
      }
      btn.innerHTML = `<span class="px-node-name" title="${escapeHtml(n.name)}">${escapeHtml(n.name)}</span><span class="px-delay${dCls}">${dTxt}</span>`;
      btn.addEventListener("click", async () => {
        if (n.name === grp.now) return;
        try {
          await api("/api/proxy/select", {
            method: "POST",
            body: JSON.stringify({ group: grp.name, node: n.name }),
          });
          grp.now = n.name;
          if (d.active_group === grp.name) d.active_node = n.name;
          renderProxySummary();
          renderProxyNodes();
          toast(`已切换节点：${n.name}`);
        } catch (err) { toast(err.message || "切换节点失败"); }
      });
      grid.appendChild(btn);
    }
  }

  function renderProxySummary() {
    const d = pxState.data;
    if (!d) return;
    const badge = $("#px-summary-badge");
    const sub = $("#px-summary-sub");
    const lanEl = $("#px-lan-addr");
    const toggleBtn = $("#btn-px-toggle");
    const nasBtn = $("#btn-px-nas-toggle");
    const subInfo = $("#px-sub-info");

    if (lanEl) lanEl.textContent = d.lan_addr || "—";
    if (badge) {
      badge.textContent = d.running ? "运行中" : "已停止";
      badge.className = "pill-state " + (d.running ? "on" : "off");
    }
    if (sub) {
      sub.textContent = d.running
        ? `${d.lan_addr} · ${d.active_node || d.mode.toUpperCase()}`
        : `已停止 · ${d.lan_addr}（点击展开启动）`;
    }
    if (toggleBtn) {
      toggleBtn.textContent = d.running ? "停止" : "启动";
      toggleBtn.className = d.running ? "btn btn-xs btn-danger" : "btn btn-xs btn-primary";
    }
    $$("#px-mode-tabs .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.pxmode === d.mode);
    });
    if (nasBtn) {
      nasBtn.textContent = d.nas_using_builtin ? "✓ NAS 走内置代理" : "NAS 流量: 未走内置";
      nasBtn.classList.toggle("on", !!d.nas_using_builtin);
    }
    if (subInfo) {
      subInfo.textContent = d.has_sub
        ? `当前订阅：${d.sub_name || "Clash 订阅"} · ${d.node_count || 0} 节点 · 更新于 ${fmtPxTime(d.updated_at)}`
        : "尚未配置订阅链接，请在下方粘贴 Clash 订阅地址";
    }
    if ($("#global-proxy-input")) {
      $("#global-proxy-input").value = d.nas_proxy || "";
    }
  }

  function applyProxyStatusData(d) {
    pxState.data = d;
    const sel = $("#px-group-select");
    if (sel) {
      const prev = pxState.selectedGroup;
      const groups = d.groups || [];
      sel.innerHTML = groups.length
        ? groups.map((g) => `<option value="${escapeHtml(g.name)}">${escapeHtml(g.name)} (${(g.nodes || []).length})</option>`).join("")
        : `<option value="">无可用分组</option>`;
      if (groups.some((g) => g.name === prev)) pxState.selectedGroup = prev;
      else if (groups.length) pxState.selectedGroup = d.active_group || groups[0].name;
      else pxState.selectedGroup = "";
    }
    renderProxySummary();
    renderProxyNodes();
  }

  async function loadBuiltinProxy() {
    try {
      const d = await api("/api/proxy/status");
      applyProxyStatusData(d);
    } catch (e) {
      const badge = $("#px-summary-badge");
      if (badge) { badge.textContent = "异常"; badge.className = "pill-state off"; }
    }
  }

  $("#px-group-select")?.addEventListener("change", (e) => {
    pxState.selectedGroup = e.target.value;
    renderProxyNodes();
  });

  $("#btn-px-copy-lan")?.addEventListener("click", async () => {
    const addr = pxState.data?.lan_addr;
    if (!addr) return toast("正在获取局域网代理地址");
    try {
      await navigator.clipboard.writeText(addr);
      toast(`已复制局域网代理地址：${addr}`);
    } catch {
      prompt("复制局域网代理地址：", addr);
    }
  });

  $("#btn-px-toggle")?.addEventListener("click", async () => {
    const running = !!pxState.data?.running;
    const btn = $("#btn-px-toggle");
    if (btn) btn.disabled = true;
    try {
      const d = await api("/api/proxy/service", {
        method: "POST",
        body: JSON.stringify({ action: running ? "stop" : "start" }),
      });
      applyProxyStatusData(d);
      toast(d.running ? "内置代理已启动" : "内置代理已停止");
    } catch (err) { toast(err.message || "操作失败"); }
    finally { if (btn) btn.disabled = false; }
  });

  $("#btn-px-restart")?.addEventListener("click", async () => {
    const btn = $("#btn-px-restart");
    if (btn) btn.disabled = true;
    try {
      const d = await api("/api/proxy/service", {
        method: "POST",
        body: JSON.stringify({ action: "restart" }),
      });
      applyProxyStatusData(d);
      toast("内置代理已重启");
    } catch (err) { toast(err.message || "重启失败"); }
    finally { if (btn) btn.disabled = false; }
  });

  $$("#px-mode-tabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.pxmode;
      if (!pxState.data?.running) { toast("请先启动内置代理"); return; }
      try {
        await api("/api/proxy/mode", { method: "POST", body: JSON.stringify({ mode }) });
        if (pxState.data) pxState.data.mode = mode;
        renderProxySummary();
        toast(`已切换：${btn.textContent}模式`);
      } catch (err) { toast(err.message || "模式切换失败"); }
    });
  });

  $("#btn-px-nas-toggle")?.addEventListener("click", async () => {
    const enable = !pxState.data?.nas_using_builtin;
    try {
      const r = await api("/api/proxy/use_builtin", {
        method: "POST",
        body: JSON.stringify({ enable }),
      });
      if (pxState.data) {
        pxState.data.nas_using_builtin = !!r.nas_using_builtin;
        pxState.data.nas_proxy = r.proxy || "";
      }
      renderProxySummary();
      toast(enable ? "NovaNAS 自身流量已接入内置代理" : "已关闭 NovaNAS 自身代理（直连）");
    } catch (err) { toast(err.message || "设置失败"); }
  });

  $("#btn-px-test")?.addEventListener("click", async () => {
    const grpName = pxState.selectedGroup;
    if (!pxState.data?.running || !grpName) { toast("代理未运行或无分组"); return; }
    const btn = $("#btn-px-test");
    if (btn) { btn.disabled = true; btn.textContent = "测速中..."; }
    try {
      const r = await api("/api/proxy/test", {
        method: "POST",
        body: JSON.stringify({ group: grpName }),
      });
      const delays = r.delays || {};
      const grp = (pxState.data.groups || []).find((g) => g.name === grpName);
      if (grp) {
        for (const n of grp.nodes) {
          n.delay = Number(delays[n.name] || 0);
        }
      }
      renderProxyNodes();
      toast(`测速完成（${Object.keys(delays).length} 个可用节点）`);
    } catch (err) { toast(err.message || "测速失败"); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "⚡ 测速"; } }
  });

  $("#px-sub-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = ($("#px-sub-url")?.value || "").trim();
    const btn = $("#btn-px-sub-update");
    if (btn) { btn.disabled = true; btn.textContent = "更新中..."; }
    try {
      const d = await api("/api/proxy/sub", {
        method: "POST",
        body: JSON.stringify({ url }),
      });
      if ($("#px-sub-url")) $("#px-sub-url").value = "";
      applyProxyStatusData(d);
      toast(`订阅更新成功（${d.node_count || 0} 个节点）`);
    } catch (err) { toast(err.message || "订阅更新失败"); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "更新订阅"; } }
  });
