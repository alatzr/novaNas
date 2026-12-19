  // ============================================================
  // 全网热榜 (Hot Trends)
  // ============================================================
  let currentHotSource = "bilibili";
  let currentXRegion = "zh";
  async function loadHotTrends(source = currentHotSource, force = false, region = currentXRegion) {
    currentHotSource = source;
    if (source === "x" && region) currentXRegion = region;
    const box = $("#hot-list");
    if (!box) return;
    $$("#hot-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.hot === source));
    const xRegBar = $("#hot-x-regions");
    if (xRegBar) {
      xRegBar.classList.toggle("hidden", source !== "x");
      $$("#hot-x-regions .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.xreg === currentXRegion));
    }
    box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">正在拉取实时热榜...</div>`;
    try {
      const regQ = source === "x" ? `&region=${encodeURIComponent(currentXRegion)}` : "";
      const data = await api(`/api/hot?source=${encodeURIComponent(source)}${regQ}&force=${force ? 1 : 0}`);
      const meta = $("#hot-meta");
      if (meta && data.updated) {
        const dt = new Date(data.updated * 1000).toLocaleTimeString();
        meta.textContent = `更新时间：${dt}${data.cached ? "（本地缓存）" : "（实时拉取）"} · 共 ${(data.items || []).length} 条`;
      }
      const items = data.items || [];
      if (!items.length) {
        box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">暂无热榜数据</div>`;
        return;
      }
      box.innerHTML = items.map((it) => {
        const rCls = it.rank === 1 ? "top1" : it.rank === 2 ? "top2" : it.rank === 3 ? "top3" : "";
        return `
          <a class="lt-hot-item" href="${esc(it.url || "#")}" target="_blank" rel="noopener">
            <span class="lt-hot-rank ${rCls}">${it.rank}</span>
            <div class="lt-rec-main">
              <div class="lt-rec-title">
                <span>${esc(it.title)}</span>
                ${it.tag ? `<span class="lt-pill">${esc(it.tag)}</span>` : ""}
              </div>
              ${it.desc ? `<div class="lt-rec-sub">${esc(it.desc)}</div>` : ""}
            </div>
            <span class="muted-text" style="font-size:12px;flex-shrink:0;">${esc(it.hot || "")}</span>
          </a>
        `;
      }).join("");
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">加载失败：${esc(err.message || "")}</div>`;
    }
  }
  $$("#hot-tabs .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => loadHotTrends(btn.dataset.hot, false));
  });
  $$("#hot-x-regions .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => loadHotTrends("x", false, btn.dataset.xreg || "world"));
  });
  $("#btn-hot-refresh")?.addEventListener("click", () => loadHotTrends(currentHotSource, true));

  // ============================================================
  // 网络与隐私中心 (LAN Scan / Speedtest / AES-256-GCM Vault + 2FA)
  // ============================================================
  let vaultMaster = "";
  let vaultEntries = [];
  let vaultTimer = null;

  function initPrivacyPage() {
    checkVaultStatus();
  }

  $$("#privacy-tabs .lt-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.ptab;
      $$("#privacy-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.ptab === t));
      $$(".lt-ptab-panel").forEach((p) => p.classList.toggle("hidden", p.id !== "ptab-" + t));
      if (t === "vault") checkVaultStatus();
    });
  });

  function renderLanDevices(data) {
    const sum = $("#lan-summary");
    const box = $("#lan-list");
    if (!data || !box) return;
    const devs = data.devices || [];
    const unknownCnt = devs.filter((d) => !d.trusted).length;
    if (sum) {
      sum.innerHTML = `网段 <b>${esc(data.subnet || "")}</b> · 在线 <b>${devs.length}</b> 台`
        + (unknownCnt > 0 ? ` · <span class="lt-red">发现 ${unknownCnt} 台未标记设备</span>` : ` · <span class="lt-green">全部为已知设备</span>`);
    }
    box.innerHTML = devs.map((d) => `
      <div class="lt-rec-item">
        <div class="lt-rec-main">
          <div class="lt-rec-title">
            <span>${esc(d.ip)}</span>
            ${d.label ? `<span class="lt-pill lt-pill-ok">${esc(d.label)}</span>` : ""}
            ${!d.trusted ? `<span class="lt-pill lt-pill-warn">⚠️ 陌生设备</span>` : ""}
          </div>
          <div class="lt-rec-sub">
            ${esc(d.hostname || "")}
            ${d.latency_ms != null ? ` · ${d.latency_ms}ms` : ""}
            ${(d.ports || []).length ? ` · 开放端口: ${d.ports.join(", ")}` : ""}
          </div>
        </div>
        ${d.is_self ? "" : `<button class="btn btn-xs btn-soft" data-lan-ip="${esc(d.ip)}" data-lan-lbl="${esc(d.label || "")}">备注/信任</button>`}
      </div>
    `).join("");
    box.querySelectorAll("[data-lan-ip]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const lbl = prompt(`给 ${btn.dataset.lanIp} 添加设备备注（如：我的电脑 / 客厅电视）：`, btn.dataset.lanLbl || "");
        if (lbl === null) return;
        try {
          const res = await api("/api/privacy/lan/label", {
            method: "POST",
            body: JSON.stringify({ ip: btn.dataset.lanIp, label: lbl, trusted: true }),
          });
          renderLanDevices(res.lan);
          toast("已标记为信任设备");
        } catch (err) { toast(err.message || "保存失败"); }
      });
    });
  }

  $("#btn-lan-scan")?.addEventListener("click", async () => {
    const btn = $("#btn-lan-scan");
    const box = $("#lan-list");
    btn.disabled = true;
    btn.textContent = "📡 正在并发扫描 254 个 IP...";
    if (box) box.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">正在扫描局域网设备（约 3~5 秒）...</div>`;
    try {
      const data = await api("/api/privacy/lan?force=1");
      renderLanDevices(data);
    } catch (err) {
      toast(err.message || "扫描失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "📡 立即扫描网段";
    }
  });

  $("#btn-speed-run")?.addEventListener("click", async () => {
    const btn = $("#btn-speed-run");
    const st = $("#spd-status");
    btn.disabled = true;
    try {
      if (st) st.textContent = "1/3 测试网络延迟...";
      const tp0 = performance.now();
      await fetch("/api/privacy/vault/status", { cache: "no-store" });
      const pingMs = (performance.now() - tp0).toFixed(1);
      if ($("#spd-ping")) $("#spd-ping").textContent = `${pingMs} ms`;

      if (st) st.textContent = "2/3 测试下载吞吐（6 MB）...";
      const td0 = performance.now();
      const resp = await fetch("/api/privacy/speedtest/down?mb=6&t=" + Date.now(), { cache: "no-store" });
      const buf = await resp.arrayBuffer();
      const dSec = Math.max(0.01, (performance.now() - td0) / 1000);
      const dMBs = (buf.byteLength / 1048576 / dSec).toFixed(2);
      const dMbps = (Number(dMBs) * 8).toFixed(1);
      if ($("#spd-down")) $("#spd-down").textContent = `${dMBs} MB/s (${dMbps} Mbps)`;

      if (st) st.textContent = "3/3 测试上传吞吐（4 MB）...";
      const payload = new Uint8Array(4 * 1024 * 1024);
      const tu0 = performance.now();
      await fetch("/api/privacy/speedtest/up", { method: "POST", body: payload });
      const uSec = Math.max(0.01, (performance.now() - tu0) / 1000);
      const uMBs = (payload.byteLength / 1048576 / uSec).toFixed(2);
      const uMbps = (Number(uMBs) * 8).toFixed(1);
      if ($("#spd-up")) $("#spd-up").textContent = `${uMBs} MB/s (${uMbps} Mbps)`;
      if (st) st.textContent = `测速完成 · 当前访问路径：${location.host}`;
    } catch (err) {
      toast(err.message || "测速失败");
    } finally {
      btn.disabled = false;
    }
  });

  let vaultInitialized = false;
  async function checkVaultStatus() {
    if (vaultMaster) return;
    try {
      const st = await api("/api/privacy/vault/status");
      vaultInitialized = !!st.initialized;
      if ($("#vault-lock-title")) $("#vault-lock-title").textContent = vaultInitialized ? "🔐 解锁私有密码箱" : "🆕 首次初始化私有密码箱";
      if ($("#btn-vault-unlock")) $("#btn-vault-unlock").textContent = vaultInitialized ? "解锁" : "创建并进入";
    } catch (_) {}
  }

  function renderVaultList() {
    const box = $("#vault-list");
    if (!box) return;
    const kw = ($("#vault-search")?.value || "").trim().toLowerCase();
    const list = vaultEntries.filter((e) => !kw || (e.title + " " + e.username + " " + e.note).toLowerCase().includes(kw));
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="padding:14px 0;text-align:center;">密码箱暂无匹配条目</div>`;
      return;
    }
    box.innerHTML = list.map((e) => `
      <div class="lt-rec-item" style="align-items:flex-start;">
        <div class="lt-rec-main">
          <div class="lt-rec-title">
            <span>${esc(e.title)}</span>
            ${e.username ? `<span class="lt-pill">${esc(e.username)}</span>` : ""}
          </div>
          ${e.note ? `<div class="lt-rec-sub">${esc(e.note)}</div>` : ""}
          ${e.totp_code ? `<div style="margin-top:4px;display:flex;align-items:center;gap:8px;">
            <span class="lt-totp-code" data-copy-txt="${esc(e.totp_code)}" title="点击复制 2FA 验证码">${esc(e.totp_code)}</span>
            <span class="muted-text" style="font-size:11.5px;">2FA (${e.totp_remaining}s)</span>
          </div>` : ""}
        </div>
        <div class="btn-group" style="flex-shrink:0;">
          ${e.password ? `<button class="btn btn-xs btn-soft" data-copy-txt="${esc(e.password)}">复制密码</button>` : ""}
          <button class="btn btn-xs btn-ghost" data-del-vault="${esc(e.id)}">✕</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-copy-txt]").forEach((el) => {
      el.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(el.dataset.copyTxt);
          toast("已复制到剪贴板");
        } catch (_) { toast("复制失败，请手动复制"); }
      });
    });
    box.querySelectorAll("[data-del-vault]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("确定删除该条加密记录？")) return;
        try {
          const res = await api("/api/privacy/vault/delete", {
            method: "POST",
            body: JSON.stringify({ master: vaultMaster, id: btn.dataset.delVault }),
          });
          vaultEntries = res.entries || [];
          renderVaultList();
          toast("已删除");
        } catch (err) { toast(err.message || "删除失败"); }
      });
    });
  }

  function startVaultTotpTimer() {
    if (vaultTimer) clearInterval(vaultTimer);
    vaultTimer = setInterval(async () => {
      if (document.hidden || state.activePage !== "privacy") return;
      if (!vaultMaster || $("#ptab-vault")?.classList.contains("hidden")) return;
      if (!vaultEntries.some((e) => e.totp_secret)) return;
      try {
        const res = await api("/api/privacy/vault/unlock", {
          method: "POST",
          body: JSON.stringify({ master: vaultMaster }),
        });
        vaultEntries = res.entries || [];
        renderVaultList();
      } catch (_) {}
    }, 5000);
  }

  $("#vault-unlock-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mp = ($("#vault-master-input")?.value || "").trim();
    if (mp.length < 4) return toast("主密码至少 4 位");
    try {
      const endpoint = vaultInitialized ? "/api/privacy/vault/unlock" : "/api/privacy/vault/init";
      const res = await api(endpoint, { method: "POST", body: JSON.stringify({ master: mp }) });
      vaultMaster = mp;
      vaultInitialized = true;
      vaultEntries = res.entries || [];
      $("#vault-master-input").value = "";
      $("#vault-lock-box")?.classList.add("hidden");
      $("#vault-open-box")?.classList.remove("hidden");
      renderVaultList();
      startVaultTotpTimer();
      toast("密码箱已解锁");
    } catch (err) { toast(err.message || "解锁失败"); }
  });

  $("#btn-vault-lock")?.addEventListener("click", () => {
    vaultMaster = "";
    vaultEntries = [];
    if (vaultTimer) { clearInterval(vaultTimer); vaultTimer = null; }
    $("#vault-open-box")?.classList.add("hidden");
    $("#vault-lock-box")?.classList.remove("hidden");
    toast("密码箱已锁定");
  });

  $("#vault-search")?.addEventListener("input", renderVaultList);

  $("#btn-vault-genpw")?.addEventListener("click", () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-";
    const arr = new Uint32Array(18);
    crypto.getRandomValues(arr);
    const pw = Array.from(arr, (n) => chars[n % chars.length]).join("");
    if ($("#v-pass")) $("#v-pass").value = pw;
    toast("已生成 18 位强密码");
  });

  $("#vault-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!vaultMaster) return toast("请先解锁密码箱");
    try {
      const res = await api("/api/privacy/vault/save", {
        method: "POST",
        body: JSON.stringify({
          master: vaultMaster,
          entry: {
            title: ($("#v-title")?.value || "").trim(),
            username: ($("#v-user")?.value || "").trim(),
            password: $("#v-pass")?.value || "",
            totp_secret: ($("#v-totp")?.value || "").trim(),
            note: ($("#v-note")?.value || "").trim(),
          },
        }),
      });
      vaultEntries = res.entries || [];
      $("#v-title").value = "";
      $("#v-user").value = "";
      $("#v-pass").value = "";
      $("#v-totp").value = "";
      $("#v-note").value = "";
      renderVaultList();
      toast("已 AES-256-GCM 加密保存");
    } catch (err) { toast(err.message || "保存失败"); }
  });

  // ================= 4. Wake-on-LAN (WOL) =================
  async function loadWolDevices() {
    const box = $("#wol-list");
    if (!box) return;
    try {
      const data = await api("/api/wol/devices");
      const devs = data.devices || [];
      if (!devs.length) {
        box.innerHTML = `<div class="muted-text">尚未添加设备，输入家里电脑的名称和网卡 MAC 地址即可随时远程开机</div>`;
        return;
      }
      box.innerHTML = "";
      for (const d of devs) {
        const card = document.createElement("div");
        card.className = "ai-item-card";
        const lastStr = d.last_wake ? `上次唤醒：${new Date(d.last_wake * 1000).toLocaleString()}` : "尚未唤醒";
        card.innerHTML = `
          <div class="ai-item-head">
            <div>
              <span class="ai-item-title">🖥️ ${escapeHtml(d.name)}</span>
              <span class="note-ttl">${escapeHtml(d.mac)}</span>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary wol-wake-btn">⚡ 一键开机</button>
              <button type="button" class="btn btn-xs btn-ghost wol-del-btn">删</button>
            </div>
          </div>
          <div class="muted-text" style="font-size:11.5px;">${lastStr}</div>
        `;
        card.querySelector(".wol-wake-btn").onclick = async () => {
          try {
            const r = await api("/api/wol/wake", { method: "POST", body: JSON.stringify({ id: d.id }) });
            toast(`⚡ 已向 ${d.name} (${r.mac}) 发送魔术包！`);
            loadWolDevices();
          } catch (ex) { toast(ex.message); }
        };
        card.querySelector(".wol-del-btn").onclick = async () => {
          if (!confirm(`确定删除设备「${d.name}」吗？`)) return;
          await api("/api/wol/devices", { method: "POST", body: JSON.stringify({ action: "delete", id: d.id }) });
          loadWolDevices();
        };
        box.appendChild(card);
      }
    } catch {}
  }
  $("#wol-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/wol/devices", {
        method: "POST",
        body: JSON.stringify({
          action: "add",
          name: $("#wol-name").value.trim(),
          mac: $("#wol-mac").value.trim(),
        }),
      });
      $("#wol-name").value = "";
      $("#wol-mac").value = "";
      toast("已添加 WOL 远程开机设备");
      loadWolDevices();
    } catch (ex) { toast(ex.message); }
  });
