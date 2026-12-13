  // =========================================================================
  // Global Ctrl+K / Cmd+K Command Palette + System Health Diagnostics Modal
  // =========================================================================
  const CMDK_QUICK_ITEMS = [
    { scope: "apps", id: "home", title: "系统概览", subtitle: "主页实时监控与快捷入口", kw: "home zhuye gailan overview", page: "home", icon: "◈" },
    { scope: "apps", id: "files", title: "文件管理", subtitle: "上传、整理、分片大文件与批量操作", kw: "files wenjian upload", page: "files", icon: "📁" },
    { scope: "apps", id: "memo", title: "备忘录", subtitle: "富文本 / Markdown 笔记、版本历史与云同步", kw: "memo memos note biji beiwanglu", page: "memo", icon: "📝" },
    { scope: "apps", id: "music", title: "私人音乐", subtitle: "网易云 VIP 与本地无损播放", kw: "music yinyue wangyiyun", page: "music", icon: "♫" },
    { scope: "apps", id: "ai", title: "AI 助手", subtitle: "智能对话、自动记账与控 NAS", kw: "ai chat zhushou agent", page: "ai", icon: "✦" },
    { scope: "apps", id: "pc", title: "我的电脑", subtitle: "Fedora 远控桌面、电源、音量与终端", kw: "pc computer diannao fedora rdp yuancheng", page: "pc", icon: "🖥" },
    { scope: "apps", id: "imgstudio", title: "图片工坊", subtitle: "裁剪压缩、格式互转、GIF 与拼图", kw: "image img photo compress convert gif tupian", page: "imgstudio", icon: "🎨" },
    { scope: "apps", id: "diagnostics", title: "系统自检", subtitle: "实时探测 AdGuard DNS、Mihomo、电池、存储与 SQLite WAL", kw: "diag diagnostics health zijian jiankang dns mihomo wal", action: "diagnostics", icon: "🩺" },
    { scope: "apps", id: "reload", title: "刷新页面", subtitle: "重新加载 NovaNAS 界面资源", kw: "reload refresh shuaxin chongzai", action: "reload", icon: "↻" },
  ];

  const CMDK_EXTRA_APPS = [
    { scope: "apps", id: "media", title: "相册与影音", subtitle: "照片墙与本地电影在线播", kw: "media photo video xiangce dianying", page: "media", icon: "🎬" },
    { scope: "apps", id: "comics", title: "漫画书架", subtitle: "本地 CBZ 与多源漫画阅读", kw: "comics manhua pica jm", page: "comics", icon: "📚" },
    { scope: "apps", id: "books", title: "私人书房 (电子书)", subtitle: "EPUB / PDF / MOBI / TXT 沉浸阅读器", kw: "books ebook reader epub pdf mobi txt shufang dianzishu yuedu", page: "books", icon: "📖" },
    { scope: "apps", id: "camera", title: "家庭监控 (摄像头)", subtitle: "实时画面、移动侦测告警与 MP4 录像", kw: "camera cctv jiankong shexiangtou monitor rtsp mjpeg", page: "camera", icon: "📹" },
    { scope: "apps", id: "anime", title: "影视中心", subtitle: "动漫 / 影视库 / 短剧 / 电视直播", kw: "anime drama iptv yingshi duanju zhibo", page: "anime", icon: "📺" },
    { scope: "apps", id: "games", title: "云游戏厅", subtitle: "GBA / NES / SFC 云存档", kw: "games youxi moniqi", page: "games", icon: "🎮" },
    { scope: "apps", id: "ytdlp", title: "全网下载", subtitle: "抖音 / B站 / X / YouTube 视频下载", kw: "ytdlp download xiazai douyin bilibili", page: "ytdlp", icon: "⬇" },
    { scope: "apps", id: "bills", title: "账单统计", subtitle: "AI 自动记账与收支分析", kw: "bills zhangdan jizhang", page: "bills", icon: "💳" },
    { scope: "apps", id: "fitness", title: "健身与饮食", subtitle: "居家课表、拍照识餐与 AI 私教", kw: "fitness diet jianshen yinshi", page: "fitness", icon: "🏋" },
    { scope: "apps", id: "hot", title: "全网热榜", subtitle: "B站 / 微博 / 抖音 / GitHub 热搜", kw: "hot rebang resou", page: "hot", icon: "🔥" },
    { scope: "apps", id: "privacy", title: "网络隐私", subtitle: "蹭网检测 / 测速 / 密码箱 & 2FA", kw: "privacy lan speed vault mima", page: "privacy", icon: "🛡" },
    { scope: "apps", id: "connect", title: "电视与挂载 / 远程开机", subtitle: "DLNA / WebDAV / WOL 唤醒", kw: "connect dlna wol kaiji webdav", page: "connect", icon: "⚡" },
    { scope: "apps", id: "settings", title: "系统设置 & 代理中心", subtitle: "Mihomo 代理、服务运维与壁纸配置", kw: "settings shezhi proxy mihomo ops", page: "settings", icon: "⚙" },
    { scope: "apps", id: "qb", title: "磁力下载 (qBittorrent)", subtitle: "打开外部 qBittorrent WebUI", kw: "qb qbittorrent cili bt", linkId: "link-qb", icon: "🧲" },
    { scope: "apps", id: "openlist", title: "网盘聚合 (OpenList)", subtitle: "打开外部 OpenList 网盘", kw: "openlist alist wangpan", linkId: "link-openlist", icon: "☁" },
    { scope: "apps", id: "api-docs", title: "API 路由文档", subtitle: "打开内置后端 API 接口浏览器", kw: "docs api swagger routes wendang", action: "docs", icon: "📘" },
    { scope: "apps", id: "hw-cpu", title: "处理器与系统守护", subtitle: "调频模式、唤醒锁与硬件控制浮窗", kw: "cpu chuliqi governor rootctl hw", action: "hw-cpu", icon: "⚡" },
    { scope: "apps", id: "hw-battery", title: "电池防鼓包与充电控制", subtitle: "查看旁路供电、温度与停充阈值", kw: "battery dianchi chongdian bypass fangubao", action: "hw-battery", icon: "🔋" },
    { scope: "apps", id: "hw-net", title: "旁路由与 AdGuard 去广告", subtitle: "全屋去广告统计、透明网关与 SMB", kw: "net adguard gateway pangluyou smb quguanggao", action: "hw-net", icon: "🛡" },
    { scope: "apps", id: "new-memo", title: "新建备忘录", subtitle: "立即打开备忘录创建空白文档", kw: "new memo xinjian beiwanglu note", action: "new-memo", icon: "✎" },
    { scope: "apps", id: "ops-backup", title: "一键数据备份", subtitle: "立即打包用户 JSON 与 SQLite 在线快照", kw: "backup beifen snapshot kuaizhao", action: "ops-backup", icon: "📦" },
    { scope: "apps", id: "ops-selfheal", title: "执行系统自检修复", subtitle: "校验 SQLite WAL、清理分片与探测本地 DNS", kw: "selfheal heal xiufu zijian dns", action: "ops-selfheal", icon: "🔧" },
  ];

  const CMDK_ALL_LOCAL = [...CMDK_QUICK_ITEMS, ...CMDK_EXTRA_APPS];
  const CMDK_SCOPES = ["all", "apps", "memos", "files", "bills"];
  const CMDK_SCOPE_LABELS = {
    apps: "应用",
    memos: "备忘录",
    files: "文件",
    bills: "账单",
    notes: "便签",
    action: "操作",
  };
  const CMDK_SCOPE_ICONS = {
    apps: "◈",
    memos: "📝",
    files: "📄",
    bills: "💳",
    notes: "📌",
  };

  let cmdkSel = 0;
  let cmdkScope = "all";
  let cmdkItems = [];
  let cmdkDebounceTimer = null;
  let cmdkAbortCtrl = null;
  let cmdkReqSeq = 0;

  function _highlightMatch(text, query) {
    const safe = escapeHtml(text || "");
    const q = (query || "").trim();
    if (!q) return safe;
    const escRe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      return safe.replace(new RegExp(`(${escRe})`, "ig"), "<mark>$1</mark>");
    } catch (_) {
      return safe;
    }
  }

  function _localFilterCmdk(query, scope) {
    const q = (query || "").trim().toLowerCase();
    if (scope !== "all" && scope !== "apps") return [];
    if (!q) return CMDK_QUICK_ITEMS.slice();
    return CMDK_ALL_LOCAL.filter((it) => {
      const hay = `${it.title} ${it.subtitle || ""} ${it.kw || ""} ${it.id || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function _normalizeRemoteItem(raw) {
    const scope = raw.scope || "apps";
    const isDir = !!(raw.is_dir || (scope === "files" && raw.subtitle === "文件夹"));
    let icon = raw.icon || CMDK_SCOPE_ICONS[scope] || "•";
    if (scope === "files" && isDir) icon = "📁";
    if (raw.action === "diagnostics" || raw.id === "diagnostics" || raw.page === "diagnostics") icon = "🩺";
    return {
      scope,
      id: raw.id || raw.path || raw.page || raw.title || "",
      title: raw.title || raw.name || "未命名",
      subtitle: raw.subtitle || raw.path || raw.desc || "",
      path: raw.path || "",
      page: raw.page || raw.nav || "",
      action: raw.action || "",
      is_dir: isDir,
      icon,
      score: raw.score || 0,
    };
  }

  function _setCmdkLoading(loading) {
    $("#cmdk-spinner")?.classList.toggle("hidden", !loading);
  }

  function _syncCmdkScopePills() {
    $$("#cmdk-scopes .cmdk-scope-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === cmdkScope);
    });
  }

  function renderCmdkList(query = "", metaText = "", pending = false) {
    const box = $("#cmdk-list");
    if (!box) return;
    if (cmdkSel >= cmdkItems.length) cmdkSel = 0;
    if (cmdkSel < 0) cmdkSel = Math.max(0, cmdkItems.length - 1);

    const metaEl = $("#cmdk-meta");
    if (metaEl && metaText) metaEl.textContent = metaText;

    if (!cmdkItems.length) {
      if (pending) {
        box.replaceChildren();
        return;
      }
      box.innerHTML = `<div class="muted-text" style="padding:26px 16px;text-align:center;">未找到与 “${escapeHtml(query)}” 匹配的内容</div>`;
      return;
    }

    box.innerHTML = cmdkItems.map((it, idx) => {
      const tagLabel = CMDK_SCOPE_LABELS[it.scope] || it.scope || "结果";
      const tagCls = `scope-${escapeHtml(it.scope || "apps")}`;
      return `
        <button type="button" class="cmdk-item ${idx === cmdkSel ? "active" : ""}" data-ci="${idx}" role="option" aria-selected="${idx === cmdkSel ? "true" : "false"}">
          <span class="cmdk-item-left">
            <span class="cmdk-item-ico">${escapeHtml(it.icon || "◈")}</span>
            <span class="cmdk-item-body">
              <span class="cmdk-item-title">${_highlightMatch(it.title, query)}</span>
              <span class="cmdk-item-sub">${_highlightMatch(it.subtitle, query)}</span>
            </span>
          </span>
          <span class="cmdk-item-right">
            <span class="cmdk-scope-tag ${tagCls}">${escapeHtml(tagLabel)}</span>
            <span class="cmdk-enter-hint">↵</span>
          </span>
        </button>`;
    }).join("");

    box.querySelectorAll(".cmdk-item").forEach((el) => {
      el.addEventListener("mouseenter", () => {
        const idx = Number(el.dataset.ci);
        if (!Number.isNaN(idx) && idx !== cmdkSel) {
          cmdkSel = idx;
          _updateCmdkActiveRow();
        }
      });
      el.addEventListener("click", () => executeCmdkResult(cmdkItems[Number(el.dataset.ci)]));
    });
    _updateCmdkActiveRow(true);
  }

  function _updateCmdkActiveRow(scrollIntoView = true) {
    const rows = $$("#cmdk-list .cmdk-item");
    rows.forEach((el, idx) => {
      const active = idx === cmdkSel;
      el.classList.toggle("active", active);
      el.setAttribute("aria-selected", active ? "true" : "false");
      if (active && scrollIntoView) {
        try { el.scrollIntoView({ block: "nearest" }); } catch (_) {}
      }
    });
  }

  async function executeCmdkResult(it) {
    if (!it) return;
    closeCmdk();

    if (it.action === "diagnostics" || it.id === "diagnostics" || it.page === "diagnostics") {
      openDiagnosticsModal();
      return;
    }
    if (it.action === "reload" || it.id === "reload") {
      location.reload();
      return;
    }
    if (it.action === "docs") {
      window.open("/api/docs?format=html", "_blank", "noopener");
      return;
    }
    if (it.action === "hw-cpu" || it.action === "hw-battery" || it.action === "hw-net") {
      const tab = it.action.slice(3);
      if (typeof window.__novanasOpenHwctrl === "function") {
        window.__novanasOpenHwctrl(tab);
      } else {
        const mod = await window.__novanasLoadChunk?.("rootctl");
        mod?.openHwctrlModal?.(tab);
      }
      return;
    }
    if (it.action === "new-memo") {
      await switchPage("memo");
      setTimeout(() => $("#btn-memo-new")?.click(), 120);
      return;
    }
    if (it.action === "ops-backup") {
      openDiagnosticsModal();
      setTimeout(() => $("#btn-diag-backup")?.click(), 120);
      return;
    }
    if (it.action === "ops-selfheal") {
      openDiagnosticsModal();
      setTimeout(() => $("#btn-diag-selfheal")?.click(), 120);
      return;
    }
    if (it.linkId) {
      const a = document.getElementById(it.linkId);
      if (!a || !a.href || a.href === "#") return;
      if (it.linkId === "link-qb" && typeof guardExternalService === "function" && !guardExternalService("qbittorrent", "磁力下载 (qBittorrent)", a.href)) return;
      if (it.linkId === "link-openlist" && typeof guardExternalService === "function" && !guardExternalService("openlist", "网盘聚合 (OpenList)", a.href)) return;
      window.open(a.href, "_blank", "noopener");
      return;
    }

    if (it.scope === "memos") {
      await switchPage("memo");
      if (typeof loadMemos === "function") {
        await loadMemos();
      }
      if (typeof selectMemo === "function" && it.id) {
        await selectMemo(it.id, window.innerWidth <= 820);
      }
      return;
    }

    if (it.scope === "files") {
      const rawPath = it.path || "/";
      let targetDir = "/";
      if (it.is_dir) {
        targetDir = rawPath;
      } else {
        const idx = rawPath.lastIndexOf("/");
        targetDir = idx > 0 ? rawPath.slice(0, idx) : "/";
      }
      state.currentDir = targetDir;
      await switchPage("files");
      if (typeof loadFiles === "function") {
        await loadFiles(targetDir);
      }
      if (!it.is_dir && it.title) {
        toast(`已定位到 ${targetDir} · ${it.title}`);
      }
      return;
    }

    if (it.scope === "bills") {
      await switchPage("bills");
      return;
    }

    if (it.scope === "notes") {
      await switchPage("home");
      setTimeout(() => $("#notes-list")?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      return;
    }

    const navPage = it.page || it.nav;
    if (navPage) {
      const aliasMap = { memos: "memo", proxy: "settings", rootctl: "settings", hw: "home" };
      await switchPage(aliasMap[navPage] || navPage);
    }
  }

  async function _queryCmdkRemote(query, scope, seq) {
    if (seq !== cmdkReqSeq) return;
    cmdkAbortCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    _setCmdkLoading(true);
    try {
      const url = `/api/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(scope)}&limit=30`;
      const res = await fetch(url, {
        credentials: "same-origin",
        signal: cmdkAbortCtrl ? cmdkAbortCtrl.signal : undefined,
      });
      if (seq !== cmdkReqSeq) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== cmdkReqSeq) return;

      const remoteList = Array.isArray(data.results) ? data.results.map(_normalizeRemoteItem) : [];
      const localList = _localFilterCmdk(query, scope);

      // Deduplicate apps between local quick actions & backend catalog
      const seen = new Set();
      const merged = [];
      for (const item of remoteList) {
        const key = `${item.scope}:${item.id || item.path || item.page || item.title}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(item);
        }
      }
      for (const item of localList) {
        const key = `${item.scope}:${item.id || item.page || item.title}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(item);
        }
      }
      cmdkItems = merged;
      cmdkSel = 0;
      renderCmdkList(query, `找到 ${merged.length} 条结果`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (seq !== cmdkReqSeq) return;
      // Graceful fallback to local instant matches if backend search is unavailable
      const fallback = _localFilterCmdk(query, scope);
      cmdkItems = fallback;
      cmdkSel = 0;
      renderCmdkList(query, `本地匹配 ${fallback.length} 项`);
    } finally {
      if (seq === cmdkReqSeq) {
        cmdkAbortCtrl = null;
        _setCmdkLoading(false);
      }
    }
  }

  function cancelCmdkSearch() {
    ++cmdkReqSeq;
    clearTimeout(cmdkDebounceTimer);
    if (cmdkAbortCtrl) {
      try { cmdkAbortCtrl.abort(); } catch (_) {}
      cmdkAbortCtrl = null;
    }

    _setCmdkLoading(false);
  }

  function triggerCmdkSearch(immediate = false) {
    cancelCmdkSearch();
    const seq = cmdkReqSeq;
    const query = ($("#cmdk-input")?.value || "").trim();
    $("#cmdk-clear")?.classList.toggle("hidden", !query);
    cmdkSel = 0;
    if (!query && (cmdkScope === "all" || cmdkScope === "apps")) {
      cmdkItems = CMDK_QUICK_ITEMS.slice();
      renderCmdkList("", "常用快捷入口 · 输入关键词全局搜索");
      return;
    }
    cmdkItems = query ? _localFilterCmdk(query, cmdkScope) : [];
    renderCmdkList(query, "正在检索全站索引…", true);
    cmdkDebounceTimer = setTimeout(() => _queryCmdkRemote(query, cmdkScope, seq), immediate ? 0 : query ? 140 : 80);
  }

  function openCmdk(initialQuery = "") {
    if ($("#app-view")?.classList.contains("hidden")) return;
    const modal = $("#cmdk-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    cmdkScope = "all";
    _syncCmdkScopePills();
    const inp = $("#cmdk-input");
    if (inp) {
      inp.value = initialQuery;
      setTimeout(() => { inp.focus(); inp.select(); }, 25);
    }
    cmdkSel = 0;
    triggerCmdkSearch(true);
    if (typeof syncNavGuard === "function") syncNavGuard();
  }

  function closeCmdk() {
    cancelCmdkSearch();
    $("#cmdk-modal")?.classList.add("hidden");
  }

  // Bind Command Palette triggers & controls
  $("#btn-open-cmdk")?.addEventListener("click", () => openCmdk());
  $("#btn-side-cmdk")?.addEventListener("click", () => openCmdk());
  $("#btn-home-cmdk")?.addEventListener("click", () => openCmdk());
  $("#cmdk-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#cmdk-modal")) closeCmdk();
  });
  $("#cmdk-clear")?.addEventListener("click", () => {
    const inp = $("#cmdk-input");
    if (inp) { inp.value = ""; inp.focus(); }
    triggerCmdkSearch(true);
  });
  $("#cmdk-scopes")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".cmdk-scope-pill");
    if (!btn) return;
    cmdkScope = btn.dataset.scope || "all";
    _syncCmdkScopePills();
    triggerCmdkSearch(true);
    $("#cmdk-input")?.focus();
  });
  $("#cmdk-input")?.addEventListener("compositionstart", cancelCmdkSearch);
  $("#cmdk-input")?.addEventListener("compositionend", () => triggerCmdkSearch());
  $("#cmdk-input")?.addEventListener("input", (e) => {
    if (!e.isComposing) triggerCmdkSearch();
  });
  $("#cmdk-input")?.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (cmdkItems.length) {
        cmdkSel = (cmdkSel + 1) % cmdkItems.length;
        _updateCmdkActiveRow(true);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (cmdkItems.length) {
        cmdkSel = (cmdkSel - 1 + cmdkItems.length) % cmdkItems.length;
        _updateCmdkActiveRow(true);
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      const idx = CMDK_SCOPES.indexOf(cmdkScope);
      cmdkScope = CMDK_SCOPES[(idx + (e.shiftKey ? -1 : 1) + CMDK_SCOPES.length) % CMDK_SCOPES.length];
      _syncCmdkScopePills();
      triggerCmdkSearch(true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (cmdkItems[cmdkSel]) executeCmdkResult(cmdkItems[cmdkSel]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeCmdk();
    }
  });

  // Global Ctrl+K / Cmd+K shortcut (works everywhere, including inputs/editors) + Esc fallback
  window.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
      if ($("#app-view")?.classList.contains("hidden")) return;
      e.preventDefault();
      if ($("#cmdk-modal")?.classList.contains("hidden")) openCmdk();
      else closeCmdk();
      return;
    }
    if (e.key === "Escape") {
      if ($("#cmdk-modal") && !$("#cmdk-modal").classList.contains("hidden")) {
        e.preventDefault();
        closeCmdk();
      } else if ($("#diag-modal") && !$("#diag-modal").classList.contains("hidden")) {
        e.preventDefault();
        closeDiagnosticsModal();
      }
    }
  });

  // =========================================================================
  // System Health Diagnostics Modal (#diag-modal)
  // =========================================================================
  function _statusTone(st) {
    const s = String(st || "").toLowerCase();
    if (s === "ok" || s === "healthy" || s === "pass" || s === "true") return { cls: "ok", cardCls: "is-ok", label: "正常" };
    if (s === "warn" || s === "warning" || s === "degraded") return { cls: "warn", cardCls: "is-warn", label: "警告" };
    if (s === "error" || s === "fail" || s === "critical" || s === "false") return { cls: "err", cardCls: "is-err", label: "异常" };
    return { cls: "neutral", cardCls: "", label: st || "未知" };
  }

  function _buildDiagCardsFromPayload(data) {
    const cards = [];
    if (Array.isArray(data.checks) && data.checks.length) {
      for (const c of data.checks) {
        const tone = _statusTone(c.status ?? (c.ok === true ? "ok" : c.ok === false ? "error" : "warn"));
        cards.push({
          icon: c.icon || "",
          name: c.label || c.name || c.key || "检查项",
          tone,
          badge: c.badge || tone.label,
          detail: c.detail || c.message || "",
        });
      }
      return cards;
    }

    // Fallback synthesis if only structured top-level keys are returned
    if (data.dns_local) {
      const d = data.dns_local;
      const tone = _statusTone(d.ok ? "ok" : "error");
      cards.push({
        icon: "🛡",
        name: "本地 DNS (AdGuard)",
        tone,
        badge: d.ok ? `${d.latency_ms ?? "--"} ms` : "超时/异常",
        detail: d.detail || d.message || (d.ok ? "127.0.0.1:53 解析畅通" : "本地 DNS 响应异常"),
      });
    }
    if (data.mihomo) {
      const m = data.mihomo;
      const tone = _statusTone(m.ok || m.running ? "ok" : "warn");
      cards.push({
        icon: "🌐",
        name: "Mihomo 代理 (7890/7892)",
        tone,
        badge: m.ok || m.running ? "在线" : "未运行",
        detail: m.detail || m.message || `7890: ${m.port_7890 ? "通" : "关"} · 7892: ${m.port_7892 ? "通" : "关"}`,
      });
    }
    if (data.battery) {
      const b = data.battery;
      const temp = b.temperature != null ? `${b.temperature}°C` : "--";
      const tone = _statusTone(b.temperature >= 42 ? "warn" : "ok");
      cards.push({
        icon: "🔋",
        name: "电池与供电状态",
        tone,
        badge: b.percentage != null ? `${b.percentage}%` : (b.available ? "正常" : "不可用"),
        detail: b.detail || `${b.status || "未知"} · 温度 ${temp} · ${b.plugged || "--"}`,
      });
    }
    if (data.disk) {
      const dk = data.disk;
      const pct = dk.percent ?? dk.used_pct ?? 0;
      const tone = _statusTone(pct >= 92 ? "error" : pct >= 85 ? "warn" : "ok");
      cards.push({
        icon: "💾",
        name: "NAS 存储余量",
        tone,
        badge: `已用 ${Math.round(pct)}%`,
        detail: dk.detail || `可用 ${fmtBytes(dk.free || 0)} / 共 ${fmtBytes(dk.total || 0)}`,
      });
    }
    if (data.sqlite) {
      const sq = data.sqlite;
      const tone = _statusTone(sq.wal_mode ? "ok" : "warn");
      cards.push({
        icon: "🗄",
        name: "SQLite WAL 索引",
        tone,
        badge: sq.wal_mode ? "WAL 已启用" : "非 WAL",
        detail: sq.detail || `FTS5: ${sq.fts5 ? "启用" : "回退"} · 文档 ${sq.indexed_docs ?? 0} · 历史版本 ${sq.revision_count ?? 0}`,
      });
    }
    if (data.uptime_sec != null) {
      cards.push({
        icon: "⏱",
        name: "主机运行时间",
        tone: _statusTone("ok"),
        badge: "持续运行",
        detail: `已稳定运行 ${fmtUptime(data.uptime_sec)}`,
      });
    }
    return cards;
  }

  function _updateDiagIndicators(healthy) {
    $$(".topbar-diag-dot").forEach((dot) => {
      dot.classList.remove("warn", "err");
      if (healthy === false) dot.classList.add("warn");
    });
  }

  async function loadDiagnosticsHealth() {
    const grid = $("#diag-checks-grid");
    const badge = $("#diag-overall-badge");
    const summary = $("#diag-summary");
    const recheckBtn = $("#btn-diag-recheck");
    if (!grid) return;

    if (badge) { badge.className = "diag-pill neutral"; badge.textContent = "检测中…"; }
    if (summary) summary.textContent = "正在实时探测本地 DNS、代理、电池、存储与 SQLite WAL 索引…";
    grid.innerHTML = `<div class="diag-loading">正在执行系统健康自检…</div>`;
    if (recheckBtn) recheckBtn.disabled = true;

    const t0 = performance.now();
    try {
      const data = await api("/api/diagnostics/health");
      const elapsed = Math.round(performance.now() - t0);
      const healthy = data.healthy !== false;
      const cards = _buildDiagCardsFromPayload(data);

      if (badge) {
        badge.className = `diag-pill ${healthy ? "ok" : "warn"}`;
        badge.textContent = healthy ? "系统健康" : "发现告警";
      }
      const uptimePart = data.uptime_sec != null ? ` · 已运行 ${fmtUptime(data.uptime_sec)}` : "";
      if (summary) {
        summary.textContent = `${healthy ? "所有核心链路运行正常" : "部分服务需要关注"}${uptimePart} · 检测耗时 ${elapsed}ms`;
      }
      _updateDiagIndicators(healthy);

      if (!cards.length) {
        grid.innerHTML = `<div class="diag-loading">后端未返回检查项</div>`;
      } else {
        grid.innerHTML = cards.map((c) => `
          <div class="diag-card ${c.tone.cardCls}">
            <div class="diag-card-top">
              <span class="diag-card-name">${c.icon ? `<span>${escapeHtml(c.icon)}</span>` : ""}<span>${escapeHtml(c.name)}</span></span>
              <span class="diag-pill ${c.tone.cls}">${escapeHtml(c.badge)}</span>
            </div>
            <div class="diag-card-detail">${escapeHtml(c.detail || "正常")}</div>
          </div>
        `).join("");
      }
    } catch (err) {
      if (badge) { badge.className = "diag-pill err"; badge.textContent = "检测失败"; }
      if (summary) summary.textContent = `无法连接自检接口：${err.message || "网络错误"}`;
      grid.innerHTML = `<div class="diag-loading" style="color:#fda4af;">自检请求失败：${escapeHtml(err.message || "未知错误")}</div>`;
      _updateDiagIndicators(false);
    } finally {
      if (recheckBtn) recheckBtn.disabled = false;
    }
  }

  async function loadDiagBackups() {
    const listEl = $("#diag-backups-list");
    const metaEl = $("#diag-backups-meta");
    if (!listEl) return;
    try {
      const res = await api("/api/ops/backups?limit=5");
      const items = Array.isArray(res.backups) ? res.backups : [];
      if (metaEl) {
        metaEl.textContent = `共 ${res.count || 0} 份 · ${fmtBytes(res.total_bytes || 0)} · 自动保留 ${res.scheduler?.keep_count || 14} 份`;
      }
      if (!items.length) {
        listEl.innerHTML = `<div class="diag-bk-empty">暂无备份快照，点击下方「一键备份」即可创建</div>`;
        return;
      }
      listEl.innerHTML = items.map((b) => {
        const dt = (b.created_at || "").replace("T", " ").slice(0, 19);
        return `
          <div class="diag-bk-row">
            <div class="diag-bk-info">
              <span class="diag-bk-name">${escapeHtml(b.filename)}</span>
              <span class="diag-bk-sub">${escapeHtml(dt)} · ${escapeHtml(fmtBytes(b.size_bytes || 0))}</span>
            </div>
            <button type="button" class="btn btn-sm btn-soft diag-bk-restore" data-bk-file="${escapeHtml(b.filename)}">恢复</button>
          </div>`;
      }).join("");
      listEl.querySelectorAll(".diag-bk-restore").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const fname = btn.dataset.bkFile;
          if (!fname) return;
          if (!window.confirm(`确定要从备份「${fname}」恢复用户数据吗？\n\n系统会先自动创建一个恢复前安全快照，不会丢失当前数据。`)) return;
          btn.disabled = true;
          btn.textContent = "恢复中…";
          _showDiagOpsStatus("neutral", `正在从 ${fname} 安全恢复…`);
          try {
            const r = await api("/api/ops/backups/restore", {
              method: "POST",
              body: JSON.stringify({ filename: fname }),
            });
            _showDiagOpsStatus(
              "ok",
              `已成功恢复 ${r.restored_count || 0} 个数据文件`,
              `恢复前安全快照：${escapeHtml(r.safety_backup || "已保存")}（刷新页面后全部模块生效）`
            );
            toast("数据备份已恢复，建议刷新页面");
            loadDiagBackups();
            loadDiagnosticsHealth();
          } catch (err) {
            _showDiagOpsStatus("err", "恢复备份失败", escapeHtml(err.message || "未知错误"));
            toast(`恢复失败：${err.message}`);
          } finally {
            btn.disabled = false;
            btn.textContent = "恢复";
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="diag-bk-empty">无法读取备份列表：${escapeHtml(err.message || "网络错误")}</div>`;
    }
  }

  function openDiagnosticsModal() {
    if ($("#app-view")?.classList.contains("hidden")) return;
    const modal = $("#diag-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    if (typeof syncNavGuard === "function") syncNavGuard();
    loadDiagnosticsHealth();
    loadDiagBackups();
  }

  function closeDiagnosticsModal() {
    $("#diag-modal")?.classList.add("hidden");
  }

  $("#btn-open-diag")?.addEventListener("click", openDiagnosticsModal);
  $("#diag-close")?.addEventListener("click", closeDiagnosticsModal);
  $("#diag-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#diag-modal")) closeDiagnosticsModal();
  });
  $("#btn-diag-recheck")?.addEventListener("click", loadDiagnosticsHealth);
  $("#btn-diag-reindex")?.addEventListener("click", async () => {
    const btn = $("#btn-diag-reindex");
    if (btn) btn.disabled = true;
    try {
      const res = await api("/api/search/reindex", { method: "POST", body: "{}" });
      toast(`索引已更新 · ${res.indexed_docs ?? 0} 篇文档`);
      loadDiagnosticsHealth();
    } catch (err) {
      toast(`重建索引失败：${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  function _showDiagOpsStatus(tone, title, detailHtml = "") {
    const box = $("#diag-ops-status");
    if (!box) return;
    box.className = `diag-ops-status is-${tone}`;
    box.innerHTML = `<div class="diag-ops-title">${escapeHtml(title)}</div>${detailHtml ? `<div class="diag-ops-detail">${detailHtml}</div>` : ""}`;
  }

  $("#btn-diag-backup")?.addEventListener("click", async () => {
    const btn = $("#btn-diag-backup");
    if (btn) { btn.disabled = true; btn.textContent = "备份中…"; }
    _showDiagOpsStatus("neutral", "正在执行数据快照备份…");
    try {
      const res = await api("/api/ops/backups/run", {
        method: "POST",
        body: JSON.stringify({ reason: "manual" }),
      });
      const sizeTxt = fmtBytes(res.size_bytes || 0);
      const countTxt = res.files_count != null ? `${res.files_count} 个文件` : "已完成";
      const fname = res.filename || "backup.tar.gz";
      _showDiagOpsStatus(
        "ok",
        `备份完成：${fname}`,
        `${escapeHtml(countTxt)} · ${escapeHtml(sizeTxt)}${res.pruned ? ` · 已清理 ${res.pruned} 份旧备份` : ""}`
      );
      toast(`一键备份完成 (${sizeTxt})`);
      loadDiagBackups();
    } catch (err) {
      _showDiagOpsStatus("err", "备份失败", escapeHtml(err.message || "未知错误"));
      toast(`备份失败：${err.message}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "一键备份"; }
    }
  });

  $("#btn-diag-selfheal")?.addEventListener("click", async () => {
    const btn = $("#btn-diag-selfheal");
    if (btn) { btn.disabled = true; btn.textContent = "自检修复中…"; }
    _showDiagOpsStatus("neutral", "正在执行 SQLite / 临时上传 / DNS / 备份自检修复…");
    try {
      const res = await api("/api/ops/self-heal", {
        method: "POST",
        body: JSON.stringify({ fix: true }),
      });
      const actions = Array.isArray(res.actions) ? res.actions : [];
      const fixed = Number(res.fixed_count || 0);
      const tone = res.healthy === false ? "warn" : "ok";
      const listHtml = actions
        .map((a) => {
          const badge = a.fixed ? "已修复" : (a.status === "ok" ? "正常" : (a.status || "提示"));
          return `<div class="diag-ops-row"><strong>${escapeHtml(a.name || "check")}</strong><span>[${escapeHtml(badge)}] ${escapeHtml(a.detail || "")}</span></div>`;
        })
        .join("");
      _showDiagOpsStatus(
        tone,
        `自检修复完成 · ${res.healthy === false ? "存在关注项" : "状态健康"}${fixed > 0 ? `（已自动修复 ${fixed} 项）` : ""}`,
        listHtml
      );
      toast(fixed > 0 ? `自检完成，已修复 ${fixed} 项` : "自检完成，系统健康");
      loadDiagnosticsHealth();
    } catch (err) {
      _showDiagOpsStatus("err", "自检修复失败", escapeHtml(err.message || "未知错误"));
      toast(`自检修复失败：${err.message}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "执行自检修复"; }
    }
  });
