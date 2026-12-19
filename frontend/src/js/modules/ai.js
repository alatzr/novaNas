  // ================= Native AI Agent Core v3 =================
  const aiState = {
    initialized: false,
    sessions: [],
    currentId: "",
    models: [],
    config: null,
    sending: false,
    mode: "auto",
    activeRunId: "",
    skillsCache: [],
  };

  const AI_TOOL_LABELS = {
    load_skill: "🧩 加载技能",
    load_toolset: "📦 挂载工具组",
    spawn_subagent: "🤖 派发子代理",
    plan_tasks: "📋 更新计划",
    code_read: "📄 读源码",
    code_grep: "🔎 搜代码",
    code_edit: "✏️ 改代码",
    code_write: "💾 写文件",
    code_deploy: "🚀 安全部署",
    run_shell: "💻 执行命令",
    get_nas_status: "📊 查 NAS 状态",
    service_control: "⚙️ 控制服务",
    proxy_control: "🌐 代理控制",
    list_or_search_files: "📁 查文件",
    read_text_file: "📖 读文档",
    write_text_file: "📝 写文档",
    memory_save: "🧠 存记忆",
    memory_search: "🗂️ 查日志",
    manage_skill: "🧩 管理技能",
    cron_manage: "⏰ 定时任务",
    notify_user: "🔔 推送通知",
    web_search: "🌍 联网搜索",
    fetch_webpage: "🕸️ 读网页",
    pc_remote_control: "🖥️ 远控电脑",
    add_bill_records: "💰 记账",
    query_bills_summary: "📈 查账单",
    fitness_log: "🏋️ 记录健身饮食",
    fitness_summary: "📊 查健身进度",
    qbittorrent_status: "🧲 磁力状态",
    qbittorrent_add_magnet: "🧲 添加磁力",
    ytdlp_download: "⬇️ 视频下载",
    wake_on_lan: "⚡ 远程开机",
    get_clipboard_notes: "📋 读剪贴板",
    add_clipboard_note: "📋 写剪贴板",
    list_local_comics: "📚 查漫画库",
  };

  const AI_FILE_LINK_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

  function extractApiFilePath(href) {
    const raw = String(href || "").trim().replace(/&amp;/g, "&");
    const m = raw.match(/^\/api\/(?:files\/(?:raw|download)|ai\/artifact)\?(.+)$/i);
    if (!m) return "";
    try {
      const sp = new URLSearchParams(m[1]);
      return (sp.get("path") || "").trim();
    } catch (_) {
      return "";
    }
  }

  function isLikelyArtifactPath(p) {
    const s = String(p || "").trim();
    if (!s || s.length > 360) return false;
    if (/^(?:https?:|javascript:|data:|mailto:|#)/i.test(s)) return false;
    if (s.startsWith("/api/")) return Boolean(extractApiFilePath(s));
    if (s.startsWith("file://")) return true;
    const hasExt = /\.[a-zA-Z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?$/.test(s);
    if (!hasExt) return false;
    return /^(?:\/sdcard\/NAS\/|\/storage\/emulated\/0\/NAS\/|\/SDCard\/|\/(?:Files|Notes|Photos|Movies|Music|Downloads|Games|Comics|projectai|Projects)\/|~\/novanas\/|\/data\/data\/com\.termux\/files\/home\/novanas\/|\/tmp\/|static\/|agent_workspace\/)/i.test(s);
  }

  function isSafeLocalLinkTarget(t) {
    const s = String(t || "").trim();
    if (!s || s.length > 360) return false;
    if (/^(?:https?:|javascript:|data:|vbscript:|mailto:|#)/i.test(s)) return false;
    if (s.startsWith("/api/")) return false;
    return /^(?:file:\/\/|\/|~\/|static\/|agent_workspace\/|[A-Za-z0-9_.\u4e00-\u9fa5-]+\.[a-zA-Z0-9]{1,8})/.test(s);
  }

  function normalizeArtifactKey(p) {
    let s = String(p || "").trim().replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/, "");
    s = s.replace(/^\/(?:sdcard|storage\/emulated\/0)\/NAS(?=\/)/i, "");
    return s;
  }

  function classifyArtifactExt(p) {
    const clean = String(p || "").replace(/#L\d+(?:-L?\d+)?$/, "");
    const m = clean.match(/\.([a-zA-Z0-9]{1,8})$/);
    const ext = m ? m[1].toLowerCase() : "";
    if (ext === "svg") return { kind: "svg", badge: "SVG" };
    if (ext === "html" || ext === "htm") return { kind: "html", badge: "HTML" };
    if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif"].includes(ext)) return { kind: "image", badge: ext.toUpperCase() };
    if (ext === "md" || ext === "markdown") return { kind: "markdown", badge: "MD" };
    if (ext === "pdf") return { kind: "pdf", badge: "PDF" };
    if (["mp4", "webm", "mov", "mkv", "m4v"].includes(ext)) return { kind: "video", badge: ext.toUpperCase() };
    if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext)) return { kind: "audio", badge: ext.toUpperCase() };
    if (ext) return { kind: "code", badge: ext.toUpperCase().slice(0, 5) };
    return { kind: "other", badge: "FILE" };
  }

  function renderSimpleMd(text) {
    const raw = String(text || "").replace(/\r\n/g, "\n");
    const codeBlocks = [];
    let s = raw.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const badge = lang ? `<div class="md-code-lang">${escapeHtml(lang)}</div>` : "";
      codeBlocks.push(`<div class="md-code-wrap">${badge}<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre></div>`);
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const fmtInline = (line) => {
      let x = escapeHtml(line);
      // 1. Markdown images ![alt](url) -> live inline SVG/HTML iframe or responsive image
      x = x.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (full, alt, rawHref) => {
        const href = rawHref.replace(/&amp;/g, "&");
        const apiPath = extractApiFilePath(href);
        const targetPath = apiPath || (isSafeLocalLinkTarget(href) ? href : "");
        if (targetPath) {
          const info = classifyArtifactExt(targetPath);
          const enc = encodeURIComponent(targetPath);
          const rawUrl = `/api/ai/artifact?path=${enc}&mode=raw`;
          const dlUrl = `/api/ai/artifact?path=${enc}&mode=download`;
          if (info.kind === "svg" || info.kind === "html") {
            return `
              <div class="ai-art-live-card ai-inline-media-card">
                <div class="ai-art-live-bar">
                  <div class="ai-art-live-info">
                    <span class="ai-art-ext-badge">${escapeHtml(info.badge)}</span>
                    <span class="ai-art-live-name" title="${escapeHtml(targetPath)}">${alt || escapeHtml(targetPath.split("/").pop() || "")}</span>
                  </div>
                  <div class="btn-group">
                    <button type="button" class="btn btn-xs btn-primary ai-art-open-btn" data-artifact-path="${escapeHtml(targetPath)}" data-art-view="preview">全屏预览</button>
                    <button type="button" class="btn btn-xs btn-soft ai-art-open-btn" data-artifact-path="${escapeHtml(targetPath)}" data-art-view="source">源码</button>
                    <a class="btn btn-xs btn-ghost" href="${dlUrl}" download>下载</a>
                  </div>
                </div>
                <div class="ai-art-live-frame-wrap">
                  <iframe class="ai-art-live-frame" src="${rawUrl}" sandbox="allow-scripts" loading="lazy" title="${alt || "预览"}"></iframe>
                </div>
              </div>`;
          }
          return `<a href="#" class="ai-md-img-wrap ai-art-open-btn" data-artifact-path="${escapeHtml(targetPath)}" data-art-view="preview" title="点击放大查看"><img class="ai-md-img" src="${rawUrl}" alt="${alt}" loading="lazy" /></a>`;
        }
        if (/^(?:https?:\/\/|\/)/i.test(href)) {
          return `<img class="ai-md-img" src="${rawHref}" alt="${alt}" loading="lazy" />`;
        }
        return full;
      });

      // 2. Markdown links [label](url): external http(s), same-origin /api/*, OR local/NAS artifact files
      x = x.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, lbl, rawHref) => {
        const href = rawHref.replace(/&amp;/g, "&");
        if (/^https?:\/\//i.test(href)) {
          return `<a href="${rawHref}" target="_blank" rel="noopener">${lbl}</a>`;
        }
        if (href.startsWith("/api/")) {
          const isDownload = /(?:[?&]download=1|[?&]mode=download)/i.test(href);
          if (isDownload) {
            return `<a href="${rawHref}" download class="ai-file-link" title="下载文件">⬇ <span>${lbl}</span></a>`;
          }
          const apiPath = extractApiFilePath(href);
          if (apiPath) {
            return `<a href="${rawHref}" class="ai-file-link" data-artifact-path="${escapeHtml(apiPath)}" title="点击直接预览：${escapeHtml(apiPath)}">${AI_FILE_LINK_ICON}<span>${lbl}</span></a>`;
          }
          return `<a href="${rawHref}" target="_blank" rel="noopener" class="ai-file-link">${AI_FILE_LINK_ICON}<span>${lbl}</span></a>`;
        }
        if (isSafeLocalLinkTarget(href)) {
          return `<a href="#" class="ai-file-link" data-artifact-path="${rawHref}" title="点击直接预览：${rawHref}">${AI_FILE_LINK_ICON}<span>${lbl}</span></a>`;
        }
        if (href.startsWith("/")) {
          return `<a href="${rawHref}" target="_blank" rel="noopener">${lbl}</a>`;
        }
        return full;
      });
      // 3. Inline code (auto-upgrade recognizable NAS/local file paths into clickable artifact links)
      x = x.replace(/`([^`\n]+)`/g, (_, inner) => {
        if (isLikelyArtifactPath(inner)) {
          const cleanP = extractApiFilePath(inner) || inner;
          return `<a href="#" class="ai-file-link" data-artifact-path="${escapeHtml(cleanP)}" title="点击直接预览：${escapeHtml(cleanP)}">${AI_FILE_LINK_ICON}<span>${inner}</span></a>`;
        }
        return `<code>${inner}</code>`;
      });
      x = x.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      x = x.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
      x = x.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
      return x;
    };

    const lines = s.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) { i++; continue; }

      if (/^\u0000CODEBLOCK_\d+\u0000$/.test(trimmed)) {
        out.push(trimmed);
        i++;
        continue;
      }

      // Headings # .. ####
      const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        out.push(`<h${lvl + 1} class="md-h md-h${lvl}">${fmtInline(hm[2])}</h${lvl + 1}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        out.push(`<hr class="md-hr" />`);
        i++;
        continue;
      }

      // GFM Table
      if (trimmed.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseCells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const headers = parseCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          rows.push(parseCells(lines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${fmtInline(h)}</th>`).join("")}</tr></thead>`;
        const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${fmtInline(r[ci] || "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
        out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Blockquote
      if (trimmed.startsWith(">")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(fmtInline(lines[i].trim().replace(/^>\s?/, "")));
          i++;
        }
        out.push(`<blockquote class="md-quote">${qLines.join("<br>")}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${fmtInline(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ul class="md-list">${items.join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${fmtInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ol class="md-list">${items.join("")}</ol>`);
        continue;
      }

      // Normal paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4})\s+/.test(lines[i].trim()) &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !lines[i].trim().startsWith(">") &&
        !/^\u0000CODEBLOCK_\d+\u0000$/.test(lines[i].trim()) &&
        !(lines[i].includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        pLines.push(fmtInline(lines[i]));
        i++;
      }
      if (pLines.length) out.push(`<p class="md-p">${pLines.join("<br>")}</p>`);
    }

    let html = out.join("");
    html = html.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || "");
    return html;
  }

  async function initAiPage() {
    if (!aiState.initialized) {
      aiState.initialized = true;
      await Promise.all([loadAiConfig(), loadAiSessions(), refreshAiInboxBadge()]);
      fetchAiModels(false);
    } else {
      renderAiMessages();
      refreshAiInboxBadge();
    }
    checkAndReattachAiRun();
  }

  async function refreshAiInboxBadge() {
    try {
      const d = await api("/api/ai/inbox");
      const dot = $("#ai-inbox-dot");
      if (dot) dot.classList.toggle("hidden", !(d.unread > 0));
      const badge = $("#ais-badge-notify");
      if (badge) {
        badge.textContent = d.unread > 0 ? String(d.unread) : "";
        badge.classList.toggle("alert", d.unread > 0);
      }
    } catch {}
  }

  const _aiModeLabels = {
    auto: "⚡ 自动",
    chat: "💬 闲聊",
    dev: "🛠️ 开发",
    ops: "📡 运维",
  };

  function syncAiWorkbenchMode(mode) {
    if (!mode || !["auto", "chat", "dev", "ops"].includes(mode)) return;
    aiState.mode = mode;
    $$("#ai-mode-bar .ai-mode-pill[data-amode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.amode === mode);
    });
    const lbl = $("#ai-quick-mode-label");
    if (lbl) lbl.textContent = _aiModeLabels[mode] || "⚡ 自动";
  }

  const _aiEffortLabels = {
    auto: "✨ 自动",
    off: "⚡ 关",
    low: "🪶 low",
    medium: "🧠 med",
    high: "🔥 high",
    xhigh: "🚀 xhigh",
    max: "💎 max",
  };

  function syncAiReasoningEffort(effort) {
    const val = effort && effort in _aiEffortLabels ? effort : "auto";
    aiState.reasoningEffort = val;
    const lbl = $("#ai-quick-effort-label");
    if (lbl) lbl.textContent = _aiEffortLabels[val];
    const btn = $("#btn-ai-quick-effort");
    if (btn) btn.classList.toggle("is-active-tier", val !== "auto");
    $$("#ai-effort-popover .ai-effort-opt").forEach((b) => {
      b.classList.toggle("active", b.dataset.effort === val);
    });
  }

  const _aiPermLabels = {
    readonly: "🔒 只读",
    ask: "🛡️ 询问审批",
    auto_edit: "✏️ 自动编辑",
    full_access: "⚡ 完全自主",
  };

  function syncAiPermissionMode(perm) {
    const val = perm && perm in _aiPermLabels ? perm : "ask";
    aiState.permissionMode = val;
    const lbl = $("#ai-quick-perm-label");
    if (lbl) lbl.textContent = _aiPermLabels[val];
    const btn = $("#btn-ai-quick-perm");
    if (btn) btn.dataset.permTier = val;
    $$("#ai-perm-popover .ai-perm-opt").forEach((b) => {
      b.classList.toggle("active", b.dataset.perm === val);
    });
  }

  function syncAiModelLabels(mdl) {
    const name = (mdl || aiState.config?.model || "未选模型").trim();
    if ($("#ai-header-model-name")) $("#ai-header-model-name").textContent = name;
    if ($("#ai-quick-model-label")) $("#ai-quick-model-label").textContent = name;
  }

  function closeAiQuickPopovers() {
    $("#ai-model-popover")?.classList.add("hidden");
    $("#ai-effort-popover")?.classList.add("hidden");
    $("#ai-perm-popover")?.classList.add("hidden");
    $("#ai-mode-popover")?.classList.add("hidden");
    $("#btn-ai-quick-model")?.classList.remove("is-open");
    $("#btn-ai-quick-effort")?.classList.remove("is-open");
    $("#btn-ai-quick-perm")?.classList.remove("is-open");
    $("#btn-ai-quick-mode")?.classList.remove("is-open");
  }

  function renderAiQuickModelPopover() {
    const profBox = $("#ai-qp-profiles");
    const listBox = $("#ai-qp-models");
    const cfg = aiState.config || {};
    const profiles = cfg.profiles || [];
    const activePid = cfg.active_profile || "";
    const curModel = ($("#ai-model-select")?.value || cfg.model || "").trim();

    if (profBox) {
      profBox.innerHTML = profiles.length > 1
        ? profiles.map((p) => `<button type="button" class="ai-qp-prof-chip${p.id === activePid ? " active" : ""}" data-qpid="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</button>`).join("")
        : "";
      profBox.querySelectorAll(".ai-qp-prof-chip").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const pid = btn.dataset.qpid;
          if (!pid || pid === activePid) return;
          try {
            const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "switch", profile_id: pid }) });
            if (res.config) {
              aiState.config = res.config;
              syncAiModelLabels(res.config.model);
              const sel = $("#ai-model-select");
              if (sel && res.config.model) sel.value = res.config.model;
            }
            aiState.models = [];
            renderAiQuickModelPopover();
            await fetchAiModels(false);
            renderAiQuickModelPopover();
            if (typeof renderAiModelPanel === "function") renderAiModelPanel();
            toast(`已切换方案：${btn.textContent}`);
          } catch (ex) {
            toast(`切换方案失败：${ex.message}`);
          }
        });
      });
    }

    if (listBox) {
      const q = ($("#ai-qp-search")?.value || "").trim().toLowerCase();
      const rawModels = Array.isArray(aiState.models) ? aiState.models : [];
      const merged = curModel && !rawModels.includes(curModel) ? [curModel, ...rawModels] : rawModels.slice();
      const filtered = q ? merged.filter((m) => m.toLowerCase().includes(q)) : merged;
      if (!filtered.length) {
        listBox.innerHTML = q
          ? `<button type="button" class="ai-qp-item" data-qmdl="${escapeHtml(q)}"><span class="ai-qp-item-name">使用自定义模型：${escapeHtml(q)}</span><span class="ai-qp-check">↵</span></button>`
          : `<div style="padding:12px;text-align:center;font-size:12px;opacity:.6;">点击右上角「↻ 刷新」拉取模型列表</div>`;
      } else {
        listBox.innerHTML = filtered.slice(0, 80).map((m) => `
          <button type="button" class="ai-qp-item${m === curModel ? " active" : ""}" data-qmdl="${escapeHtml(m)}">
            <span class="ai-qp-item-name">${escapeHtml(m)}</span>
            ${m === curModel ? `<span class="ai-qp-check">✓</span>` : ""}
          </button>`).join("");
      }
      listBox.querySelectorAll(".ai-qp-item[data-qmdl]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await applyAiModelSwitch(btn.dataset.qmdl || "");
        });
      });
    }
  }

  async function applyAiModelSwitch(mdl) {
    const name = (mdl || "").trim();
    if (!name) return;
    const sel = $("#ai-model-select");
    if (sel) {
      if (!Array.from(sel.options).some((o) => o.value === name)) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      }
      sel.value = name;
    }
    syncAiModelLabels(name);
    closeAiQuickPopovers();
    try {
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "set_model", model: name }) });
      if (res.config) aiState.config = res.config;
      if (typeof renderAiModelPanel === "function") renderAiModelPanel();
      if (typeof renderAiQuickModelChips === "function") renderAiQuickModelChips();
      toast(`已切换模型：${name}`);
    } catch (ex) {
      toast(`保存模型失败：${ex.message}`);
    }
  }

  let _aiModeInitialized = false;
  async function loadAiConfig() {
    try {
      const cfg = await api("/api/ai/config");
      aiState.config = cfg;
      const sel = $("#ai-model-select");
      if (sel && cfg.model && !Array.from(sel.options).some((o) => o.value === cfg.model)) {
        const opt = document.createElement("option");
        opt.value = cfg.model;
        opt.textContent = cfg.model;
        sel.appendChild(opt);
      }
      if (sel && cfg.model) sel.value = cfg.model;
      syncAiModelLabels(cfg.model);
      syncAiReasoningEffort(cfg.reasoning_effort || "auto");
      syncAiPermissionMode(cfg.permission_mode || "ask");
      if (!_aiModeInitialized && cfg.default_mode) {
        _aiModeInitialized = true;
        syncAiWorkbenchMode(cfg.default_mode);
      }
      const mb = $("#ais-badge-model");
      if (mb) mb.textContent = String((cfg.profiles || []).length || "");
      const cb = $("#ais-badge-core");
      if (cb) cb.textContent = `${cfg.max_rounds || 20}轮`;
      if (typeof renderAiModelPanel === "function") renderAiModelPanel();
    } catch {}
  }

  async function fetchAiModels(showToast = false) {
    try {
      const data = await api("/api/ai/models");
      const models = data.models || [];
      aiState.models = models;
      const sel = $("#ai-model-select");
      if (sel && models.length) {
        const cur = aiState.config?.model || sel.value || models[0];
        const merged = models.includes(cur) ? models : [cur, ...models];
        sel.innerHTML = merged.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
        sel.value = cur;
      }
      if (typeof renderAiQuickModelChips === "function") renderAiQuickModelChips();
      if (showToast) toast(`已拉取 ${models.length} 个可用模型`);
      return models;
    } catch (e) {
      if (showToast) toast(`拉取模型失败：${e.message}`);
      return [];
    }
  }

  function getActiveAiProject() {
    const projs = aiState.projects || [];
    if (!projs.length) return { id: "proj_novanas", name: "NovaNAS 源码", path: "~/novanas", icon: "⚡", permission_mode: "" };
    const curSess = (aiState.sessions || []).find((s) => s.id === aiState.currentId);
    const pid = (curSess && curSess.project_id) || aiState.activeProjectId || projs[0].id;
    return projs.find((p) => p.id === pid) || projs[0];
  }

  function syncActiveProjectUI() {
    const p = getActiveAiProject();
    aiState.activeProjectId = p.id;
    if ($("#ai-active-proj-icon")) $("#ai-active-proj-icon").textContent = p.icon || "📁";
    if ($("#ai-active-proj-name")) $("#ai-active-proj-name").textContent = p.name || "项目";
    const btn = $("#ai-active-proj-btn");
    if (btn) btn.title = `项目工作区：${p.name}\n目录：${p.path}\n点击编辑或切换项目`;
    if (p.permission_mode) syncAiPermissionMode(p.permission_mode);
    else if (aiState.config?.permission_mode) syncAiPermissionMode(aiState.config.permission_mode);
  }

  function createNewAiSessionInProject(projectId = "", closeModal = false) {
    const projs = aiState.projects || [];
    const targetPid = projectId || aiState.activeProjectId || (projs[0] && projs[0].id) || "proj_novanas";
    aiState.activeProjectId = targetPid;
    if (aiState.collapsedProjects) aiState.collapsedProjects.delete(targetPid);
    const sid = `s_${Date.now()}`;
    aiState.currentId = sid;
    aiState.sessions.unshift({ id: sid, title: "新对话", project_id: targetPid, messages: [] });
    if (closeModal) $("#ai-history-modal")?.classList.add("hidden");
    syncActiveProjectUI();
    renderAiSessionSelect();
    renderAiMessages();
    $("#ai-input")?.focus();
  }

  async function loadAiSessions() {
    try {
      const data = await api("/api/ai/sessions");
      aiState.projects = Array.isArray(data.projects) && data.projects.length ? data.projects : (aiState.projects || []);
      aiState.sessions = (data.sessions || []).filter((s) => s.id !== "bills_quick_session");
      if ((!aiState.currentId || aiState.currentId === "bills_quick_session") && aiState.sessions.length) {
        aiState.currentId = aiState.sessions[0].id;
      } else if (aiState.currentId === "bills_quick_session") {
        aiState.currentId = "";
      }
      syncActiveProjectUI();
      renderAiSessionSelect();
      renderAiMessages();
    } catch {}
  }

  function _shortProjPath(p) {
    if (!p) return "";
    return String(p)
      .replace(/^\/data\/data\/com\.termux\/files\/home/, "~")
      .replace(/^\/storage\/emulated\/0\/NAS/, "NAS");
  }

  function renderAiSessionSelect() {
    if (!aiState.collapsedProjects) aiState.collapsedProjects = new Set();
    const visibleSessions = (aiState.sessions || []).filter((s) => s.id !== "bills_quick_session");
    const projects = (aiState.projects && aiState.projects.length)
      ? aiState.projects
      : [{ id: "proj_novanas", name: "NovaNAS 源码", path: "~/novanas", icon: "⚡", permission_mode: "" }];
    const defaultPid = projects[0].id;
    const validPids = new Set(projects.map((p) => p.id));

    const cur = visibleSessions.find((s) => s.id === aiState.currentId);
    const titleEl = $("#ai-current-title");
    if (titleEl) titleEl.textContent = cur ? (cur.title || "未命名对话") : "新对话";
    syncActiveProjectUI();

    // Group sessions by project_id (legacy sessions without project_id cleanly fall into default project)
    const grouped = new Map();
    projects.forEach((p) => grouped.set(p.id, []));
    visibleSessions.forEach((s) => {
      const pid = (s.project_id && validPids.has(s.project_id)) ? s.project_id : defaultPid;
      grouped.get(pid).push(s);
    });

    const bindProjectTree = (container, closeModal) => {
      if (!container) return;
      container.innerHTML = projects.map((p) => {
        const list = grouped.get(p.id) || [];
        const isCollapsed = aiState.collapsedProjects.has(p.id);
        const isActiveProj = p.id === aiState.activeProjectId;
        const rowsHtml = list.length
          ? list.map((s) => `
              <div class="ai-hist-item ${s.id === aiState.currentId ? "active" : ""}" data-sid="${escapeHtml(s.id)}" data-pid="${escapeHtml(p.id)}">
                <div class="ai-hist-main">
                  <div class="ai-hist-title">${escapeHtml(s.title || "未命名对话")}</div>
                  <div class="ai-hist-sub">${(s.messages || []).length} 条消息</div>
                </div>
                <div class="ai-hist-btns">
                  <button type="button" class="ai-hist-del ai-hist-rename" data-ren-sid="${escapeHtml(s.id)}" data-ren-title="${escapeHtml(s.title || "")}" title="重命名对话">✎</button>
                  <button type="button" class="ai-hist-del" data-del-sid="${escapeHtml(s.id)}" title="删除对话">✕</button>
                </div>
              </div>`).join("")
          : `<div class="ai-proj-empty">暂无对话，点右上 ＋ 新建</div>`;
        return `
          <div class="ai-proj-group ${isCollapsed ? "is-collapsed" : ""} ${isActiveProj ? "is-active-proj" : ""}" data-proj-group="${escapeHtml(p.id)}">
            <div class="ai-proj-head" data-proj-toggle="${escapeHtml(p.id)}">
              <svg class="ai-proj-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="ai-proj-ico">${escapeHtml(p.icon || "📁")}</span>
              <div class="ai-proj-info">
                <div class="ai-proj-name">${escapeHtml(p.name)}</div>
                <div class="ai-proj-path">${escapeHtml(_shortProjPath(p.path))}</div>
              </div>
              <div class="ai-proj-acts">
                <button type="button" class="ai-proj-act" data-proj-new-chat="${escapeHtml(p.id)}" title="在「${escapeHtml(p.name)}」中新建对话">＋</button>
                <button type="button" class="ai-proj-act" data-proj-edit="${escapeHtml(p.id)}" title="项目文件夹与权限设置">⚙</button>
              </div>
            </div>
            <div class="ai-proj-children">${rowsHtml}</div>
          </div>`;
      }).join("");

      container.querySelectorAll("[data-proj-toggle]").forEach((head) => {
        head.addEventListener("click", (ev) => {
          if (ev.target.closest(".ai-proj-act")) return;
          const pid = head.dataset.projToggle;
          if (aiState.collapsedProjects.has(pid)) aiState.collapsedProjects.delete(pid);
          else aiState.collapsedProjects.add(pid);
          renderAiSessionSelect();
        });
      });
      container.querySelectorAll("[data-proj-new-chat]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          createNewAiSessionInProject(btn.dataset.projNewChat || "", closeModal);
        });
      });
      container.querySelectorAll("[data-proj-edit]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (closeModal) $("#ai-history-modal")?.classList.add("hidden");
          openAiProjectModal(btn.dataset.projEdit || "");
        });
      });
      container.querySelectorAll(".ai-hist-item").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest(".ai-hist-del")) return;
          aiState.currentId = row.dataset.sid;
          aiState.activeProjectId = row.dataset.pid || aiState.activeProjectId;
          if (closeModal) $("#ai-history-modal")?.classList.add("hidden");
          syncActiveProjectUI();
          renderAiSessionSelect();
          renderAiMessages();
          checkAndReattachAiRun();
        });
      });
      container.querySelectorAll(".ai-hist-rename").forEach((btn) => {
        btn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          const sid = btn.dataset.renSid;
          const oldTitle = btn.dataset.renTitle || "";
          const next = prompt("输入新的对话名称：", oldTitle);
          if (next === null) return;
          const title = next.trim().slice(0, 40);
          if (!title) return toast("名称不能为空");
          try {
            await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "rename", id: sid, title }) });
            const target = aiState.sessions.find((x) => x.id === sid);
            if (target) target.title = title;
            renderAiSessionSelect();
            toast("对话已重命名");
          } catch (err) { toast(err.message || "重命名失败"); }
        });
      });
      container.querySelectorAll(".ai-hist-del:not(.ai-hist-rename)").forEach((btn) => {
        btn.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          const sid = btn.dataset.delSid;
          if (!sid) return;
          if (!confirm("确定删除这条对话记录吗？")) return;
          try {
            await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "delete", id: sid }) });
            aiState.sessions = aiState.sessions.filter((x) => x.id !== sid);
            if (aiState.currentId === sid) {
              const next = aiState.sessions.find((x) => x.id !== "bills_quick_session");
              aiState.currentId = next ? next.id : "";
            }
            renderAiSessionSelect();
            renderAiMessages();
            toast("已删除对话");
          } catch (err) { toast(err.message || "删除失败"); }
        });
      });
    };

    bindProjectTree($("#ai-history-list"), true);
    bindProjectTree($("#ai-rail-sessions"), false);
  }

  function summarizeToolArgs(args) {
    if (!args || typeof args !== "object") return "";
    const keys = Object.keys(args);
    if (!keys.length) return "";
    const parts = [];
    for (const k of keys.slice(0, 3)) {
      const v = args[k];
      const s = typeof v === "string" ? v : JSON.stringify(v);
      parts.push(`${k}=${String(s || "").slice(0, 48)}`);
    }
    return parts.join(" ");
  }

  function getAiToolLabel(name) {
    if (!name) return "工具";
    if (AI_TOOL_LABELS[name]) return AI_TOOL_LABELS[name];
    if (name.startsWith("mcp__")) return `🔌 ${name.replace(/^mcp__/, "").replace("__", ":")}`;
    return name;
  }

  function formatToolTarget(t) {
    const a = t.args || {};
    const nm = t.name || "";
    const base = (p) => String(p || "").replace(/^.*\/novanas\//, "").replace(/^.*\//, "");
    if (nm === "code_read") {
      const range = a.start_line ? ` L${a.start_line}${a.end_line ? "-" + a.end_line : ""}` : "";
      return `${base(a.path) || a.path || ""}${range}`;
    }
    if (nm === "code_edit" || nm === "code_write") return base(a.path) || a.path || "";
    if (nm === "code_grep") return `"${String(a.pattern || "").slice(0, 32)}"${a.file_glob ? " " + a.file_glob : ""}`;
    if (nm === "code_deploy") return `${a.action || "check"}${a.msg ? " · " + String(a.msg).slice(0, 36) : ""}`;
    if (nm === "run_shell") return String(a.command || "").slice(0, 56);
    if (nm === "load_skill") return String(a.skill_id || "");
    if (nm === "load_toolset") return Array.isArray(a.toolsets) ? a.toolsets.join(", ") : String(a.toolsets || "");
    if (nm === "spawn_subagent") return `${a.role || "子代理"} (${a.profile || "research"})`;
    if (nm === "service_control") return `${a.service || ""} ${a.action || ""}`.trim();
    if (nm === "proxy_control") return `${a.action || "status"}${a.node ? " → " + a.node : (a.mode ? " → " + a.mode : "")}`;
    if (nm === "web_search") return String(a.query || "").slice(0, 40);
    if (nm === "fetch_webpage") return String(a.url || "").slice(0, 44);
    if (nm === "pc_remote_control") return `${a.type || "status"}${a.action ? " · " + a.action : ""}`;
    return summarizeToolArgs(a);
  }

  function renderColoredDiffHtml(diffText) {
    return String(diffText || "").split("\n").map((ln) => {
      const esc = escapeHtml(ln);
      if (ln.startsWith("+++") || ln.startsWith("---")) return `<div class="ai-diff-meta">${esc}</div>`;
      if (ln.startsWith("@@")) return `<div class="ai-diff-hunk">${esc}</div>`;
      if (ln.startsWith("+")) return `<div class="ai-diff-add">${esc}</div>`;
      if (ln.startsWith("-")) return `<div class="ai-diff-del">${esc}</div>`;
      return `<div class="ai-diff-ctx">${esc}</div>`;
    }).join("");
  }

  function formatToolDetailHtml(t) {
    const raw = String(t.preview || t.result || "").trim();
    if (!raw) return "";
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        if (obj.error) return `<div class="ai-step-err">⚠ ${escapeHtml(String(obj.error))}</div>`;
        if (obj.diff) return `<div class="ai-diff-block">${renderColoredDiffHtml(obj.diff)}</div>`;
        if (obj.output) return `<pre class="ai-step-code">${escapeHtml(String(obj.output))}</pre>`;
        if (obj.content) return `<pre class="ai-step-code">${escapeHtml(String(obj.content))}</pre>`;
        if (obj.report) return `<pre class="ai-step-code">${escapeHtml(String(obj.report))}</pre>`;
        if (Array.isArray(obj.matches)) return `<pre class="ai-step-code">${escapeHtml(obj.matches.join("\n") || "(无匹配)")}</pre>`;
        if (Array.isArray(obj.tools_now_available)) {
          return `<div class="ai-step-note">已动态挂载：${escapeHtml(obj.tools_now_available.join("、"))}</div>`;
        }
        return `<pre class="ai-step-code">${escapeHtml(JSON.stringify(obj, null, 2))}</pre>`;
      }
    } catch {}
    // Fallback for truncated JSON previews (common when preview is capped at 450 chars)
    const dm = raw.match(/"diff":\s*"([\s\S]+?)(?:"\s*\}|$)/);
    if (dm) {
      const unesc = dm[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
      return `<div class="ai-diff-block">${renderColoredDiffHtml(unesc)}</div>`;
    }
    const om = raw.match(/"(?:output|content|report)":\s*"([\s\S]+?)(?:"\s*[,}]|$)/);
    if (om) {
      const unesc = om[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
      return `<pre class="ai-step-code">${escapeHtml(unesc)}</pre>`;
    }
    return `<pre class="ai-step-code">${escapeHtml(raw)}</pre>`;
  }

  function renderAgentTraceHtml(m, isLive = false) {
    const skills = m.skills_loaded || [];
    const toolsets = m.toolsets_loaded || [];
    const subagents = m.subagents || [];
    const plan = m.plan || [];
    const tools = m.tools || [];
    if (!skills.length && !toolsets.length && !subagents.length && !plan.length && !tools.length) return "";
    const blocks = [];
    if (skills.length || toolsets.length) {
      const chips = [
        ...skills.map((sid) => `<span class="ai-skill-chip">🧩 ${escapeHtml(sid)}</span>`),
        ...toolsets.map((tid) => `<span class="ai-ts-chip">📦 ${escapeHtml(tid)}</span>`),
      ];
      blocks.push(`<div class="ai-skill-chips">${chips.join("")}</div>`);
    }
    if (subagents.length) {
      blocks.push(subagents.map((sa) => `
        <div class="ai-subagent-card">
          <div><strong>🤖 子代理 · ${escapeHtml(sa.role || "调研员")}</strong>（${escapeHtml(sa.profile || "research")}）${sa.done ? ` · 已完成 (${sa.steps || 0} 步)` : " · 独立上下文运行中..."}</div>
          ${sa.task ? `<div class="muted-text" style="font-size:11px;">${escapeHtml(sa.task)}</div>` : ""}
        </div>
      `).join(""));
    }
    if (plan.length) {
      const doneCnt = plan.filter((t) => t.status === "done").length;
      const pct = Math.round((doneCnt / Math.max(1, plan.length)) * 100);
      const iconMap = { done: "✓", in_progress: "●", failed: "✕", pending: "○" };
      blocks.push(`
        <div class="ai-plan-box">
          <div class="ai-plan-head">
            <span>📋 任务进度 · ${doneCnt}/${plan.length}</span>
            <span class="ai-plan-bar"><i style="width:${pct}%"></i></span>
          </div>
          ${plan.map((t) => `<div class="ai-plan-row ${escapeHtml(t.status || "pending")}"><span>${iconMap[t.status] || "○"}</span><span>${escapeHtml(t.title || "")}</span></div>`).join("")}
        </div>
      `);
    }
    if (tools.length) {
      const runningTool = tools.find((t) => t.running);
      const totalMs = tools.reduce((acc, t) => acc + (Number(t.duration_ms) || 0), 0);
      const totalStr = totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : (totalMs > 0 ? `${totalMs}ms` : "");
      const sumHtml = runningTool
        ? `<span class="ai-live-dot"></span><span>正在执行 · ${escapeHtml(getAiToolLabel(runningTool.name))}</span><span class="ai-sum-target">${escapeHtml(formatToolTarget(runningTool))}</span><span class="ai-sum-meta">第 ${tools.length} 步</span>`
        : `<span class="ai-done-star">✦</span><span>已完成 ${tools.length} 个步骤</span>${totalStr ? `<span class="ai-sum-meta">${totalStr}</span>` : ""}<span class="ai-sum-chev">▾</span>`;

      const rows = tools.map((t) => {
        const lbl = getAiToolLabel(t.name);
        const stCls = t.running ? "running" : (t.ok === false ? "err" : "ok");
        const stIcon = t.running ? "●" : (t.ok === false ? "✕" : "✓");
        const target = formatToolTarget(t);
        const durStr = t.running ? "执行中" : (t.duration_ms != null ? (t.duration_ms >= 1000 ? `${(t.duration_ms / 1000).toFixed(1)}s` : `${t.duration_ms}ms`) : "");
        const detailHtml = formatToolDetailHtml(t);
        if (!detailHtml) {
          return `
            <div class="ai-step-line ${stCls}">
              <span class="ai-step-dot ${stCls}">${stIcon}</span>
              <span class="ai-step-lbl">${escapeHtml(lbl)}</span>
              ${target ? `<code class="ai-step-target" title="${escapeHtml(target)}">${escapeHtml(target)}</code>` : ""}
              <span class="ai-step-dur">${escapeHtml(durStr)}</span>
            </div>
          `;
        }
        return `
          <details class="ai-step-item ${stCls}">
            <summary class="ai-step-line ${stCls}">
              <span class="ai-step-dot ${stCls}">${stIcon}</span>
              <span class="ai-step-lbl">${escapeHtml(lbl)}</span>
              ${target ? `<code class="ai-step-target" title="${escapeHtml(target)}">${escapeHtml(target)}</code>` : ""}
              <span class="ai-step-dur">${escapeHtml(durStr)}</span>
            </summary>
            <div class="ai-step-body">${detailHtml}</div>
          </details>
        `;
      }).join("");
      blocks.push(`
        <details class="ai-steps-details ${runningTool ? "is-running" : ""}" ${isLive ? "open" : ""}>
          <summary class="ai-steps-summary">${sumHtml}</summary>
          <div class="ai-steps-timeline">${rows}</div>
        </details>
      `);
    }
    return `<div class="ai-agent-trace">${blocks.join("")}</div>`;
  }

  async function forkAiSessionAt(msgIndex) {
    if (aiState.sending || !aiState.currentId) return;
    try {
      const res = await api("/api/ai/sessions", {
        method: "POST",
        body: JSON.stringify({ action: "fork", id: aiState.currentId, msg_index: msgIndex }),
      });
      if (res.sessions) aiState.sessions = res.sessions;
      if (res.session?.id) aiState.currentId = res.session.id;
      renderAiSessionSelect();
      renderAiMessages();
      toast("已从该节点创建分支会话 🌿（原对话完好保留）");
      $("#ai-input")?.focus();
    } catch (e) { toast(e.message || "分叉失败"); }
  }

  async function retryAiMessageAt(msgIndex) {
    if (aiState.sending || !aiState.currentId) return;
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    if (!sess || !sess.messages || !sess.messages.length) return;
    // Locate the user message for this turn
    let uIdx = msgIndex;
    if (sess.messages[uIdx]?.role !== "user") {
      while (uIdx >= 0 && sess.messages[uIdx]?.role !== "user") uIdx--;
    }
    if (uIdx < 0) return;
    const promptText = (sess.messages[uIdx]?.content || "").trim();
    if (!promptText) return;
    try {
      const res = await api("/api/ai/sessions", {
        method: "POST",
        body: JSON.stringify({ action: "rewind", id: aiState.currentId, msg_index: uIdx }),
      });
      if (res.sessions) aiState.sessions = res.sessions;
      renderAiMessages();
      sendAiMessage(promptText);
    } catch (e) { toast(e.message || "重试失败"); }
  }

  // --- Live Execution Visual Feedback Timer + Artifact Extraction & Viewer ---
  let aiLiveStartedAt = 0;
  let aiLiveTimerHandle = null;
  let currentArtifactMeta = null;
  let currentArtifactView = "preview";
  let currentArtifactLightBg = true;

  function formatElapsedClock(ms) {
    const sec = Math.max(0, ms / 1000);
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}m ${String(s).padStart(2, "0")}s`;
  }

  function startAiLiveTimer(seedElapsedSec = 0) {
    aiLiveStartedAt = Date.now() - Math.max(0, Number(seedElapsedSec) || 0) * 1000;
    if (aiLiveTimerHandle) clearInterval(aiLiveTimerHandle);
    const tick = () => {
      const txt = formatElapsedClock(Date.now() - aiLiveStartedAt);
      $$(".ai-live-timer").forEach((el) => { el.textContent = txt; });
    };
    tick();
    aiLiveTimerHandle = setInterval(tick, 120);
  }

  function stopAiLiveTimer() {
    if (aiLiveTimerHandle) {
      clearInterval(aiLiveTimerHandle);
      aiLiveTimerHandle = null;
    }
  }

  function updateAiTopbarLiveStatus(text) {
    const t = $("#ai-topbar-live-text");
    if (t && text) t.textContent = text;
  }

  function renderAiLiveCardHtml(m, hasStreamedText = false) {
    const tools = m.tools || [];
    const runningTool = tools.find((t) => t.running);
    const status = runningTool
      ? `正在执行 ${getAiToolLabel(runningTool.name)}${formatToolTarget(runningTool) ? ` · ${formatToolTarget(runningTool)}` : ""}`
      : (m.statusText || "Agent 思考与规划中...");
    updateAiTopbarLiveStatus(hasStreamedText ? "正在生成回复" : status);
    const elapsedStr = aiLiveStartedAt ? formatElapsedClock(Date.now() - aiLiveStartedAt) : "0.0s";
    if (hasStreamedText) {
      const charCnt = (m.content || "").length;
      return `
        <div class="ai-stream-bar">
          <div class="ai-stream-bar-l">
            <span class="ai-live-orb sm"></span>
            <span>正在流式输出 · ${charCnt} 字</span>
          </div>
          <span class="ai-live-timer">${elapsedStr}</span>
        </div>
      `;
    }
    const stepBadge = tools.length ? `<span class="ai-live-step-pill">第 ${tools.length} 步</span>` : "";
    return `
      <div class="ai-live-card">
        <div class="ai-live-card-l">
          <span class="ai-live-orb"></span>
          <span class="ai-live-text">${escapeHtml(status)}</span>
        </div>
        <div class="ai-live-card-r">
          ${stepBadge}
          <span class="ai-live-timer">${elapsedStr}</span>
        </div>
      </div>
    `;
  }

  function extractMessageArtifacts(m) {
    const seen = new Map();
    const addPath = (rawPath, label = "") => {
      const p = String(rawPath || "").trim().replace(/^file:\/\//i, "").replace(/#L\d+(?:-L?\d+)?$/, "");
      if (!p || !isSafeLocalLinkTarget(p)) return;
      const key = normalizeArtifactKey(p);
      if (!key || seen.has(key)) return;
      const name = p.split("/").filter(Boolean).pop() || p;
      const info = classifyArtifactExt(p);
      seen.set(key, { path: p, key, name, label: label || name, kind: info.kind, badge: info.badge });
    };

    // 1. Files explicitly written or modified by agent tools
    for (const t of (m.tools || [])) {
      if (!["write_file", "write_text_file", "code_write", "code_edit"].includes(t.name)) continue;
      if (t.ok === false) continue;
      const p = t.resolved_path || t.args?.path;
      if (p) addPath(p);
    }

    // 2. Track inline rendered ![alt](url) media keys so bottom shelf doesn't duplicate live frames
    const text = String(m.content || "");
    const inlineMediaKeys = new Set();
    const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    let im;
    while ((im = imgRe.exec(text)) !== null) {
      const apiP = extractApiFilePath(im[2]);
      const p = apiP || (isSafeLocalLinkTarget(im[2]) ? im[2] : "");
      if (p) inlineMediaKeys.add(normalizeArtifactKey(p));
    }

    // 3. Local markdown links [label](path), /api/files/raw?path=..., and backtick file paths in reply
    const linkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;
    let lm;
    while ((lm = linkRe.exec(text)) !== null) {
      const href = lm[2];
      const apiP = extractApiFilePath(href);
      if (apiP) {
        addPath(apiP, lm[1]);
      } else if (!/^https?:\/\//i.test(href) && isSafeLocalLinkTarget(href)) {
        addPath(href, lm[1]);
      }
    }
    const codeRe = /`([^`\n]+)`/g;
    let cm;
    while ((cm = codeRe.exec(text)) !== null) {
      if (isLikelyArtifactPath(cm[1])) addPath(extractApiFilePath(cm[1]) || cm[1]);
    }
    return Array.from(seen.values())
      .filter((it) => !inlineMediaKeys.has(it.key))
      .slice(0, 8);
  }

  function renderAiArtifactsHtml(m) {
    if (m.thinking) return "";
    const items = extractMessageArtifacts(m);
    if (!items.length) return "";
    const liveBlocks = [];
    const imgBlocks = [];
    const fileCards = [];

    for (const it of items) {
      const enc = encodeURIComponent(it.path);
      const rawUrl = `/api/ai/artifact?path=${enc}&mode=raw`;
      const dlUrl = `/api/ai/artifact?path=${enc}&mode=download`;
      if (it.kind === "svg" || it.kind === "html") {
        liveBlocks.push(`
          <div class="ai-art-live-card">
            <div class="ai-art-live-bar">
              <div class="ai-art-live-info">
                <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
                <span class="ai-art-live-name" title="${escapeHtml(it.path)}">${escapeHtml(it.name)}</span>
              </div>
              <div class="btn-group">
                <button type="button" class="btn btn-xs btn-primary ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview">全屏预览</button>
                <button type="button" class="btn btn-xs btn-soft ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="source">源码</button>
                <a class="btn btn-xs btn-ghost" href="${dlUrl}" download>下载</a>
              </div>
            </div>
            <div class="ai-art-live-frame-wrap">
              <iframe class="ai-art-live-frame" src="${rawUrl}" sandbox="allow-scripts" loading="lazy" title="${escapeHtml(it.name)}"></iframe>
            </div>
          </div>
        `);
      } else if (it.kind === "image") {
        imgBlocks.push(`
          <div class="ai-art-img-card ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview" title="点击查看大图">
            <img src="${rawUrl}" alt="${escapeHtml(it.name)}" loading="lazy" />
            <div class="ai-art-live-bar">
              <div class="ai-art-live-info">
                <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
                <span class="ai-art-live-name">${escapeHtml(it.name)}</span>
              </div>
              <span class="ais-soft-tag">点击放大</span>
            </div>
          </div>
        `);
      } else {
        fileCards.push(`
          <div class="ai-art-file-card ai-art-open-btn" data-artifact-path="${escapeHtml(it.path)}" data-art-view="preview" title="点击直接打开查看">
            <span class="ai-art-ext-badge">${escapeHtml(it.badge)}</span>
            <div class="ai-art-file-meta">
              <div class="ai-art-file-name">${escapeHtml(it.name)}</div>
              <div class="ai-art-file-path">${escapeHtml(it.key)}</div>
            </div>
            <span class="ais-soft-tag">打开</span>
          </div>
        `);
      }
    }

    return `
      <div class="ai-artifacts-shelf">
        ${liveBlocks.join("")}
        ${imgBlocks.join("")}
        ${fileCards.length ? `<div class="ai-art-files-row">${fileCards.join("")}</div>` : ""}
      </div>
    `;
  }

  function renderAiArtifactModalBody() {
    const body = $("#ai-art-body");
    const meta = currentArtifactMeta;
    if (!body || !meta) return;

    const showBgBtn = (currentArtifactView === "preview") && (meta.kind === "svg" || meta.kind === "image");
    $("#btn-ai-art-bg")?.classList.toggle("hidden", !showBgBtn);
    if ($("#btn-ai-art-bg")) $("#btn-ai-art-bg").textContent = currentArtifactLightBg ? "深色画布" : "浅色画布";
    body.classList.toggle("light-canvas", showBgBtn && currentArtifactLightBg);

    $$("#ai-art-view-seg .ais-seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.artView === currentArtifactView);
    });

    if (currentArtifactView === "source" || meta.kind === "code") {
      const code = meta.content || "";
      body.innerHTML = `<pre class="ai-art-code-stage">${escapeHtml(code)}${meta.truncated ? "\n\n...（文件超过 256KB，已截断预览，可点击右上角下载完整文件）" : ""}</pre>`;
      return;
    }
    if (meta.kind === "svg" || meta.kind === "html") {
      body.innerHTML = `<iframe class="ai-art-iframe" src="${meta.raw_url}" sandbox="allow-scripts" title="${escapeHtml(meta.name)}"></iframe>`;
      return;
    }
    if (meta.kind === "image") {
      body.innerHTML = `<div class="ai-art-img-stage"><img src="${meta.raw_url}" alt="${escapeHtml(meta.name)}" /></div>`;
      return;
    }
    if (meta.kind === "markdown") {
      body.innerHTML = `<div class="ai-art-md-stage">${renderSimpleMd(meta.content || "")}</div>`;
      return;
    }
    if (meta.kind === "pdf") {
      body.innerHTML = `<iframe class="ai-art-iframe" src="${meta.raw_url}" title="${escapeHtml(meta.name)}"></iframe>`;
      return;
    }
    if (meta.kind === "video") {
      body.innerHTML = `<div class="ai-art-media-stage"><video controls playsinline src="${meta.raw_url}"></video></div>`;
      return;
    }
    if (meta.kind === "audio") {
      body.innerHTML = `<div class="ai-art-media-stage"><div class="ais-card-title">${escapeHtml(meta.name)}</div><audio controls src="${meta.raw_url}"></audio></div>`;
      return;
    }
    body.innerHTML = `
      <div class="ai-art-media-stage">
        <div class="ais-card-title">${escapeHtml(meta.name)}</div>
        <div class="muted-text" style="font-size:12.5px;">该文件类型暂不支持内嵌预览，可直接下载或跳转所在目录查看</div>
        <a class="btn btn-sm btn-primary" href="${meta.download_url}" download>下载文件</a>
      </div>
    `;
  }

  function closeAiArtifactModal() {
    $("#ai-artifact-modal")?.classList.add("hidden");
    const body = $("#ai-art-body");
    if (body) body.innerHTML = "";
    currentArtifactMeta = null;
  }

  async function openAiArtifactViewer(rawPath, preferView = "preview") {
    if (!rawPath) return;
    const modal = $("#ai-artifact-modal");
    const body = $("#ai-art-body");
    if (!modal || !body) return;
    modal.classList.remove("hidden");
    syncNavGuard();
    if ($("#ai-art-title")) $("#ai-art-title").textContent = rawPath.split("/").filter(Boolean).pop() || "产物预览";
    if ($("#ai-art-meta")) $("#ai-art-meta").textContent = "正在加载文件...";
    body.classList.remove("light-canvas");
    body.innerHTML = `<div class="ai-art-media-stage"><span class="ai-live-orb"></span><span class="muted-text" style="font-size:12.5px;">正在加载预览...</span></div>`;

    try {
      const meta = await api(`/api/ai/artifact?path=${encodeURIComponent(rawPath)}&mode=meta`);
      currentArtifactMeta = meta;
      const canDual = ["svg", "html", "markdown"].includes(meta.kind);
      currentArtifactView = (preferView === "source" && (canDual || meta.kind === "code"))
        ? "source"
        : (meta.kind === "code" ? "source" : "preview");
      currentArtifactLightBg = meta.kind === "svg";

      if ($("#ai-art-kind")) $("#ai-art-kind").textContent = (meta.ext ? meta.ext.replace(".", "") : meta.kind).toUpperCase();
      if ($("#ai-art-title")) $("#ai-art-title").textContent = meta.name || "产物预览";
      const sizeStr = meta.size >= 1048576 ? `${(meta.size / 1048576).toFixed(2)} MB`
        : (meta.size >= 1024 ? `${(meta.size / 1024).toFixed(1)} KB` : `${meta.size} B`);
      if ($("#ai-art-meta")) $("#ai-art-meta").textContent = `${meta.display_path}  ·  ${sizeStr}`;

      $("#ai-art-view-seg")?.classList.toggle("hidden", !canDual);
      $("#btn-ai-art-copy")?.classList.toggle("hidden", !["svg", "html", "markdown", "code"].includes(meta.kind));
      $("#btn-ai-art-edit")?.classList.toggle("hidden", !meta.can_edit);
      $("#btn-ai-art-locate")?.classList.toggle("hidden", !meta.nas_dir);
      if ($("#btn-ai-art-newtab")) $("#btn-ai-art-newtab").href = meta.raw_url;
      if ($("#btn-ai-art-download")) $("#btn-ai-art-download").href = meta.download_url;

      renderAiArtifactModalBody();
    } catch (ex) {
      body.innerHTML = `<div class="ai-art-media-stage"><div class="ais-status-bar err">无法打开文件：${escapeHtml(ex.message)}</div></div>`;
    }
  }

  $("#btn-close-ai-artifact")?.addEventListener("click", closeAiArtifactModal);
  $("#ai-artifact-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-artifact-modal")) closeAiArtifactModal();
  });
  $$("#ai-art-view-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      currentArtifactView = b.dataset.artView || "preview";
      renderAiArtifactModalBody();
    });
  });
  $("#btn-ai-art-bg")?.addEventListener("click", () => {
    currentArtifactLightBg = !currentArtifactLightBg;
    renderAiArtifactModalBody();
  });
  $("#btn-ai-art-copy")?.addEventListener("click", async () => {
    if (!currentArtifactMeta) return;
    try {
      await navigator.clipboard.writeText(currentArtifactMeta.content || "");
      toast("已复制内容到剪贴板");
    } catch { toast("复制失败，请手动选中复制"); }
  });
  $("#btn-ai-art-edit")?.addEventListener("click", () => {
    const rel = currentArtifactMeta?.nas_rel;
    if (!rel) return;
    closeAiArtifactModal();
    openTextEditor(rel);
  });
  $("#btn-ai-art-locate")?.addEventListener("click", () => {
    const dir = currentArtifactMeta?.nas_dir;
    if (!dir) return;
    closeAiArtifactModal();
    switchPage("files");
    loadFiles(dir);
  });

  // Event delegation inside AI chat messages & artifact markdown stage
  $("#ai-messages")?.addEventListener("click", (e) => {
    const link = e.target.closest(".ai-file-link, .ai-art-open-btn");
    if (!link) return;
    if (e.target.closest("a[download]")) return;
    const p = link.dataset.artifactPath;
    if (!p) return;
    e.preventDefault();
    openAiArtifactViewer(p, link.dataset.artView || "preview");
  });
  $("#ai-art-body")?.addEventListener("click", (e) => {
    const link = e.target.closest(".ai-file-link");
    if (!link) return;
    e.preventDefault();
    if (link.dataset.artifactPath) openAiArtifactViewer(link.dataset.artifactPath, "preview");
  });
  $("#ai-topbar-live-pill")?.addEventListener("click", () => {
    const box = $("#ai-messages");
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  });

  function updateAiContextMeter(msgs = []) {
    const el = $("#ai-ctx-meter");
    if (!el) return;
    let bytes = 0;
    const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
    for (const m of (msgs || [])) {
      const txt = String(m.content || "");
      bytes += enc ? enc.encode(txt).length : txt.length * 2;
      if (Array.isArray(m.tools) && m.tools.length) bytes += m.tools.length * 90;
    }
    const maxBytes = 256 * 1024;
    const kb = bytes / 1024;
    const pct = Math.min(100, Math.round((bytes / maxBytes) * 100));
    el.textContent = `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} / 256 KB`;
    el.classList.toggle("warn", pct >= 70 && pct < 90);
    el.classList.toggle("hot", pct >= 90);
    el.title = `当前会话上下文约 ${kb.toFixed(1)} KB / 256 KB（${msgs.length} 条消息，按大小滑动窗口，不限条数）`;
  }

  function renderAiMessages(preserveScroll = false) {
    const box = $("#ai-messages");
    if (!box) return;
    const savedTop = preserveScroll && box.scrollHeight - box.scrollTop - box.clientHeight > 80 ? box.scrollTop : null;
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    const msgs = sess?.messages || [];
    updateAiContextMeter(msgs);
    if (!msgs.length) {
      box.innerHTML = `
        <div class="ai-welcome">
          <div class="ai-welcome-title">NovaNAS Agent Core</div>
          <div class="ai-welcome-sub">精简 9 核工具按需扩展 · 子代理隔离调研 · MCP 插件生态 · 产物内嵌直开 · 后台断线续跑</div>
          <div class="ai-quick-prompts">
            <button type="button" class="ai-prompt-chip" data-prompt="/status">📊 实时状态 (/status)</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我体检一下 NAS 的存储、电池、代理节点与各项服务状态">📡 系统体检</button>
            <button type="button" class="ai-prompt-chip" data-prompt="/skills">🧩 查看按需技能库</button>
            <button type="button" class="ai-prompt-chip" data-prompt="帮我查看 DEV_HANDOFF.md 和最近代码提交记录">🛠️ 查看开发交接</button>
          </div>
        </div>
      `;
      box.querySelectorAll(".ai-prompt-chip").forEach((b) => {
        b.onclick = () => sendAiMessage(b.dataset.prompt || "");
      });
      return;
    }
    box.innerHTML = "";
    msgs.forEach((m, idx) => {
      const div = document.createElement("div");
      div.className = `ai-msg ${m.role === "user" ? "user" : "assistant"}`;
      const traceHtml = m.role === "assistant" ? renderAgentTraceHtml(m, !!m.thinking) : "";
      const hasRealText = !!(m.content && m.content !== "思考中...");
      let bubbleBody = "";
      if (m.role === "user") {
        bubbleBody = escapeHtml(m.content || "").replace(/\n/g, "<br>");
      } else if (m.thinking) {
        const aprHtml = renderAiApprovalCardHtml(m);
        const rsnHtml = renderAiReasoningHtml(m, true);
        bubbleBody = hasRealText
          ? `${traceHtml}${rsnHtml}${renderSimpleMd(m.content || "")}<span class="ai-stream-caret"></span>${aprHtml}${renderAiLiveCardHtml(m, true)}`
          : `${traceHtml}${rsnHtml}${aprHtml}${renderAiLiveCardHtml(m, false)}`;
      } else {
        bubbleBody = `${traceHtml}${renderAiReasoningHtml(m, false)}${renderSimpleMd(m.content || "")}${renderAiArtifactsHtml(m)}`;
      }
      const modeTag = m.mode && m.mode !== "auto" ? ` · ${m.mode}` : "";
      const showActs = !m.thinking && !aiState.sending;
      const metaHtml = m.model && !m.thinking ? `<div class="ai-meta">${escapeHtml(m.model + modeTag)}</div>` : `<div></div>`;
      const actsHtml = showActs ? `
        <div class="ai-msg-actions">
          <button type="button" class="ai-msg-act-btn ai-btn-fork" data-midx="${idx}" title="保留原对话并从此处分叉新会话">🌿 分叉</button>
          <button type="button" class="ai-msg-act-btn ai-btn-retry" data-midx="${idx}" title="回退到这一轮并重新生成">↻ 重试</button>
        </div>
      ` : "";
      div.innerHTML = `
        <div class="ai-bubble">${bubbleBody}</div>
        ${(metaHtml || actsHtml) ? `<div class="ai-msg-footer">${metaHtml}${actsHtml}</div>` : ""}
      `;
      box.appendChild(div);
    });
    box.querySelectorAll(".ai-btn-fork").forEach((b) => {
      b.onclick = () => forkAiSessionAt(parseInt(b.dataset.midx || "0", 10));
    });
    box.querySelectorAll(".ai-btn-retry").forEach((b) => {
      b.onclick = () => retryAiMessageAt(parseInt(b.dataset.midx || "0", 10));
    });
    bindAiApprovalButtons(box);
    box.scrollTop = savedTop ?? box.scrollHeight;
  }

  function setAiRunningUI(running, seedElapsedSec = 0) {
    aiState.sending = running;
    const sendBtn = $("#ai-send-btn");
    const stopBtn = $("#ai-stop-btn");
    if (sendBtn) {
      sendBtn.classList.toggle("hidden", running);
      sendBtn.disabled = running;
    }
    if (stopBtn) stopBtn.classList.toggle("hidden", !running);
    $("#ai-topbar-live-pill")?.classList.toggle("hidden", !running);
    $("#ai-chat-form")?.classList.toggle("is-running", running);
    if (running) {
      updateAiTopbarLiveStatus("Agent 思考中");
      startAiLiveTimer(seedElapsedSec);
    } else {
      stopAiLiveTimer();
    }
  }

  function renderAiReasoningHtml(m, isLive = false) {
    const txt = (m && m.reasoning ? String(m.reasoning) : "").trim();
    if (!txt) return "";
    const openAttr = isLive && !(m.content && m.content.trim()) ? " open" : "";
    const label = isLive && !(m.content && m.content.trim())
      ? `💭 正在思考… (${txt.length} 字)`
      : `💭 思考过程 (${txt.length} 字)`;
    return `
      <details class="ai-reasoning-box"${openAttr}>
        <summary class="ai-reasoning-sum">${escapeHtml(label)}</summary>
        <div class="ai-reasoning-body">${escapeHtml(txt).replace(/\n/g, "<br>")}</div>
      </details>`;
  }

  function renderAiApprovalCardHtml(lm) {
    const apr = lm && lm.pendingApproval;
    if (!apr) return "";
    return `
      <div class="ai-approval-card" data-apr-id="${escapeHtml(apr.approval_id)}" data-apr-run="${escapeHtml(apr.run_id || aiState.activeRunId || "")}">
        <div class="ai-approval-head">
          <span>🛡️ 请求执行授权 · ${escapeHtml(getAiToolLabel(apr.tool))}</span>
          <span class="ai-approval-tag">${escapeHtml(apr.category_label || apr.category || "敏感操作")}</span>
        </div>
        <pre class="ai-approval-detail">${escapeHtml(apr.detail || apr.tool)}</pre>
        <div class="ai-approval-btns">
          <button type="button" class="ai-apr-btn is-allow" data-apr-dec="allow">✓ 允许本次</button>
          <button type="button" class="ai-apr-btn is-session" data-apr-dec="allow_session">✓ 本会话放行此类</button>
          <button type="button" class="ai-apr-btn is-deny" data-apr-dec="deny">✕ 拒绝</button>
        </div>
      </div>`;
  }

  function bindAiApprovalButtons(container) {
    if (!container) return;
    container.querySelectorAll(".ai-approval-card .ai-apr-btn").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", async () => {
        const card = btn.closest(".ai-approval-card");
        const approvalId = card?.dataset.aprId || "";
        const runId = card?.dataset.aprRun || aiState.activeRunId || "";
        const decision = btn.dataset.aprDec || "deny";
        card?.querySelectorAll(".ai-apr-btn").forEach((b) => { b.disabled = true; });
        try {
          await api("/api/ai/run/approve", {
            method: "POST",
            body: JSON.stringify({ run_id: runId, approval_id: approvalId, decision }),
          });
        } catch (err) {
          toast(`审批提交失败：${err.message}`);
          card?.querySelectorAll(".ai-apr-btn").forEach((b) => { b.disabled = false; });
        }
      });
    });
  }

  async function consumeAiEventStream(resp, sess) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let sseBuf = "";
    let streamedText = "";
    let finalSession = null;

    const liveMsg = sess?.messages.at(-1);
    const runSessionId = sess?.id || "";
    aiState.activeRunSessionId = runSessionId;
    let streamTimer = null;
    let lastPaintTs = 0;
    const ensureJumpPill = (box) => {
      if (!box) return null;
      let pill = document.getElementById("ai-scroll-bottom-pill");
      if (!pill && box.parentElement) {
        pill = document.createElement("button");
        pill.type = "button";
        pill.id = "ai-scroll-bottom-pill";
        pill.className = "ai-scroll-bottom-pill hidden";
        pill.textContent = "↓ 回到最新";
        pill.style.cssText = "position:sticky;bottom:10px;left:50%;transform:translateX(-50%);z-index:20;margin:0 auto;display:block;padding:6px 14px;border-radius:999px;background:rgba(212,180,131,0.92);color:#0f0e0c;font-size:12px;font-weight:600;border:none;box-shadow:0 6px 18px rgba(0,0,0,0.45);cursor:pointer;";
        pill.addEventListener("click", () => {
          box.scrollTop = box.scrollHeight;
          pill.classList.add("hidden");
        });
        box.parentElement.appendChild(pill);
        box.addEventListener("scroll", () => {
          const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight <= 80;
          if (atBottom) pill.classList.add("hidden");
        }, { passive: true });
      }
      return pill;
    };
    const updateLiveBubble = () => {
      const wait = Math.max(0, 70 - (performance.now() - lastPaintTs));
      if (streamTimer !== null) return;
      streamTimer = setTimeout(paintLiveBubble, wait);
    };
    const paintLiveBubble = () => {
      streamTimer = null;
      lastPaintTs = performance.now();
      if (!sess || sess.id !== aiState.currentId || sess.id !== aiState.activeRunSessionId || sess.messages.at(-1) !== liveMsg) return;
      const box = $("#ai-messages");
      const lastBubble = box?.querySelector(".ai-msg.assistant:last-child .ai-bubble");
      const lm = liveMsg;
      if (lastBubble && lm) {
        const follow = box.scrollHeight - box.scrollTop - box.clientHeight <= 80;
        const pill = ensureJumpPill(box);
        // Preserve open <details> state & user text selection while streaming
        const sel = window.getSelection ? window.getSelection() : null;
        const hasSelInside = Boolean(sel && !sel.isCollapsed && sel.anchorNode && lastBubble.contains(sel.anchorNode));
        if (hasSelInside) return;
        const openKeys = new Set();
        lastBubble.querySelectorAll("details[open]").forEach((d, idx) => {
          openKeys.add(d.dataset.dkey || d.className || String(idx));
        });
        let traceSlot = lastBubble.querySelector(":scope > .ai-live-trace-slot");
        let bodySlot = lastBubble.querySelector(":scope > .ai-live-body-slot");
        let auxSlot = lastBubble.querySelector(":scope > .ai-live-aux-slot");
        if (!traceSlot || !bodySlot || !auxSlot) {
          lastBubble.innerHTML = `<div class="ai-live-trace-slot"></div><div class="ai-live-body-slot"></div><div class="ai-live-aux-slot"></div>`;
          traceSlot = lastBubble.querySelector(":scope > .ai-live-trace-slot");
          bodySlot = lastBubble.querySelector(":scope > .ai-live-body-slot");
          auxSlot = lastBubble.querySelector(":scope > .ai-live-aux-slot");
        }
        const traceHtml = renderAgentTraceHtml(lm, true);
        if (traceSlot && traceSlot._lastHtml !== traceHtml) {
          traceSlot.innerHTML = traceHtml;
          traceSlot._lastHtml = traceHtml;
        }
        const rsnHtml = renderAiReasoningHtml(lm, true);
        const aprHtml = renderAiApprovalCardHtml(lm);
        const mdHtml = streamedText ? `${rsnHtml}${renderSimpleMd(streamedText)}<span class="ai-stream-caret"></span>` : rsnHtml;
        if (bodySlot && bodySlot._lastHtml !== mdHtml) {
          bodySlot.innerHTML = mdHtml;
          bodySlot._lastHtml = mdHtml;
        }
        const auxHtml = `${aprHtml}${renderAiLiveCardHtml(lm, Boolean(streamedText))}`;
        if (auxSlot && auxSlot._lastHtml !== auxHtml) {
          auxSlot.innerHTML = auxHtml;
          auxSlot._lastHtml = auxHtml;
          bindAiApprovalButtons(auxSlot);
        }
        if (openKeys.size) {
          lastBubble.querySelectorAll("details").forEach((d, idx) => {
            const k = d.dataset.dkey || d.className || String(idx);
            if (openKeys.has(k)) d.open = true;
          });
        }
        if (follow) {
          box.scrollTop = box.scrollHeight;
          pill?.classList.add("hidden");
        } else {
          pill?.classList.remove("hidden");
        }
      }
    };

    const consumeChunk = (value) => {
      sseBuf += decoder.decode(value, { stream: true });
      const parts = sseBuf.split("\n\n");
      sseBuf = parts.pop() || "";
      for (const block of parts) {
        const line = block.trim();
        if (!line.startsWith("data:")) continue;
        let ev = null;
        try { ev = JSON.parse(line.slice(5).trim()); } catch (_) { continue; }
        const lm = liveMsg;
        if (ev.type === "run_start") {
          aiState.activeRunId = ev.run_id || "";
        } else if (ev.type === "status" && lm) {
          lm.statusText = ev.text || "";
          updateLiveBubble();
        } else if (ev.type === "skill_loaded" && lm) {
          lm.skills_loaded = lm.skills_loaded || [];
          if (ev.id && !lm.skills_loaded.includes(ev.id)) lm.skills_loaded.push(ev.id);
          updateLiveBubble();
        } else if (ev.type === "toolset_loaded" && lm) {
          lm.toolsets_loaded = lm.toolsets_loaded || [];
          if (ev.id && !lm.toolsets_loaded.includes(ev.id)) lm.toolsets_loaded.push(ev.id);
          updateLiveBubble();
        } else if (ev.type === "subagent_start" && lm) {
          lm.subagents = lm.subagents || [];
          lm.subagents.push({ sub_id: ev.sub_id, role: ev.role, profile: ev.profile, task: ev.task, done: false });
          lm.statusText = `子代理「${ev.role || "调研员"}」独立执行中...`;
          updateLiveBubble();
        } else if (ev.type === "subagent_end" && lm) {
          lm.subagents = lm.subagents || [];
          const sa = lm.subagents.find((x) => x.sub_id === ev.sub_id) || lm.subagents[lm.subagents.length - 1];
          if (sa) { sa.done = true; sa.steps = ev.steps; }
          lm.statusText = "正在汇总子代理报告...";
          updateLiveBubble();
        } else if (ev.type === "plan" && lm) {
          lm.plan = ev.tasks || [];
          updateLiveBubble();
        } else if (ev.type === "tool_start" && lm) {
          lm.tools = lm.tools || [];
          lm.tools.push({ call_id: ev.call_id, name: ev.name, args: ev.args || {}, running: true });
          lm.statusText = `正在执行 ${AI_TOOL_LABELS[ev.name] || ev.name}...`;
          updateLiveBubble();
        } else if (ev.type === "tool_end" && lm) {
          lm.tools = lm.tools || [];
          const existing = lm.tools.find((t) => t.call_id === ev.call_id) || lm.tools[lm.tools.length - 1];
          if (existing) {
            existing.running = false;
            existing.ok = ev.ok;
            existing.duration_ms = ev.duration_ms;
            existing.preview = ev.preview;
          }
          lm.statusText = "正在整合工具结果...";
          updateLiveBubble();
        } else if (ev.type === "approval_required" && lm) {
          lm.pendingApproval = ev;
          lm.statusText = `等待你审批：${getAiToolLabel(ev.tool)}...`;
          updateLiveBubble();
        } else if (ev.type === "approval_resolved" && lm) {
          lm.pendingApproval = null;
          lm.statusText = ev.decision === "deny" ? "已拒绝操作，继续处理..." : "已授权，正在执行...";
          updateLiveBubble();
        } else if (ev.type === "reasoning" && ev.text) {
          if (lm) {
            lm.reasoning = (lm.reasoning || "") + ev.text;
            lm.statusText = "正在深度思考中...";
          }
          updateLiveBubble();
        } else if (ev.type === "delta" && ev.text) {
          streamedText += ev.text;
          if (lm) {
            lm.content = streamedText;
          }
          updateLiveBubble();
        } else if (ev.type === "done" && ev.session) {
          finalSession = ev.session;
        } else if (ev.type === "error") {
          throw new Error(ev.error || "流式输出异常");
        }
      }
    };
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        consumeChunk(value);
      }
      if (!finalSession) throw new Error("连接中断，请重新打开对话以恢复任务");
      return finalSession;
    } finally {
      if (streamTimer !== null) { clearTimeout(streamTimer); streamTimer = null; }
      if (aiState.activeRunSessionId === runSessionId) aiState.activeRunSessionId = "";
      reader.releaseLock();
    }
  }

  async function checkAndReattachAiRun() {
    if (aiState.sending || !aiState.currentId) return;
    try {
      const sessionId = aiState.currentId;
      const st = await api(`/api/ai/run/status?session_id=${encodeURIComponent(sessionId)}`);
      if (aiState.sending || sessionId !== aiState.currentId) return;
      const active = st.active;
      if (!active || active.status !== "running") return;
      const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
      if (!sess) return;
      aiState.activeRunId = active.run_id;
      if (sess.messages.at(-1)?.thinking) sess.messages.pop();
      sess.messages.push({
        role: "assistant",
        content: active.partial_reply || "",
        reasoning: active.partial_reasoning || "",
        thinking: true,
        statusText: active.pending_approval ? `等待你审批：${getAiToolLabel(active.pending_approval.tool)}...` : "已重连正在后台运行的 Agent 任务...",
        pendingApproval: active.pending_approval || null,
        tools: active.tools || [],
        plan: active.plan || [],
        skills_loaded: active.skills_loaded || [],
      });
      renderAiMessages();
      setAiRunningUI(true, active.elapsed_sec || 0);
      try {
        const resp = await fetch(`/api/ai/run/stream?run_id=${encodeURIComponent(active.run_id)}&from=0`, { credentials: "same-origin" });
        if (resp.ok && resp.body) {
          // Replay includes the initial reasoning and tools already shown in the snapshot.
          Object.assign(sess.messages.at(-1), { reasoning: "", tools: [], skills_loaded: [], pendingApproval: null });
          const finalSession = await consumeAiEventStream(resp, sess);
          if (finalSession) {
            const idx = aiState.sessions.findIndex((s) => s.id === finalSession.id);
            if (idx >= 0) aiState.sessions[idx] = finalSession;
          }
        } else throw new Error(`HTTP ${resp.status}`);
      } catch (err) {
        const last = sess.messages.at(-1);
        if (last?.thinking) {
          last.thinking = false;
          last.content = `${last.content || ""}\n\n${err.message}`;
        }
      } finally {
        aiState.activeRunId = "";
        setAiRunningUI(false);
        renderAiSessionSelect();
        if (aiState.currentId === sessionId) renderAiMessages(true);
        refreshAiInboxBadge();
      }
    } catch {}
  }

  async function sendAiMessage(overrideText = "") {
    if (aiState.sending) return;
    const inp = $("#ai-input");
    const text = (overrideText || inp?.value || "").trim();
    if (!text) return;
    $("#ai-slash-menu")?.classList.add("hidden");
    if (inp && !overrideText) {
      inp.value = "";
      inp.style.height = "";
    }
    const activeProj = getActiveAiProject();
    if (!aiState.currentId) {
      aiState.currentId = `s_${Date.now()}`;
      aiState.sessions.unshift({ id: aiState.currentId, title: text.slice(0, 24), project_id: activeProj.id, messages: [] });
      renderAiSessionSelect();
    }
    const sess = aiState.sessions.find((s) => s.id === aiState.currentId);
    const runProjectId = (sess && sess.project_id) || activeProj.id;
    setAiRunningUI(true);
    if (sess) {
      if (!sess.project_id) sess.project_id = runProjectId;
      sess.messages.push({ role: "user", content: text, mode: aiState.mode });
      sess.messages.push({ role: "assistant", content: "", thinking: true, statusText: "Agent 思考与规划中...", tools: [], plan: [], skills_loaded: [] });
      renderAiMessages();
    }
    try {
      const model = $("#ai-model-select")?.value || aiState.config?.model || "";
      const resp = await fetch("/api/ai/chat/stream", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: aiState.currentId,
          message: text,
          model,
          mode: aiState.mode,
          reasoning_effort: aiState.reasoningEffort || "auto",
          project_id: runProjectId,
          permission_mode: aiState.permissionMode || "ask",
        }),
      });
      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const finalSession = await consumeAiEventStream(resp, sess);
      if (finalSession) {
        const idx = aiState.sessions.findIndex((s) => s.id === finalSession.id);
        if (idx >= 0) aiState.sessions[idx] = finalSession;
        else aiState.sessions.unshift(finalSession);
        if (aiState.currentId === sess?.id) aiState.currentId = finalSession.id;
      }
      renderAiSessionSelect();
      if (aiState.currentId === finalSession.id) renderAiMessages(true);
      refreshAiInboxBadge();
    } catch (e) {
      if (sess && sess.messages.length) {
        const last = sess.messages.at(-1);
        if (last?.thinking) {
          last.thinking = false;
          last.content = `${last.content || ""}\n\n请求失败：${e.message}`;
        }
        if (aiState.currentId === sess.id) renderAiMessages(true);
      }
      toast(e.message || "AI 请求失败");
    } finally {
      aiState.activeRunId = "";
      setAiRunningUI(false);
    }
  }

  $("#ai-stop-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/ai/run/stop", {
        method: "POST",
        body: JSON.stringify({ session_id: aiState.currentId, run_id: aiState.activeRunId }),
      });
      toast("已发送中断信号");
    } catch (e) { toast(e.message); }
  });

  // Mode quick popover + /compact quick button
  $("#btn-ai-quick-mode")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("#ai-mode-popover");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    closeAiQuickPopovers();
    if (!willOpen) return;
    pop.classList.remove("hidden");
    $("#btn-ai-quick-mode")?.classList.add("is-open");
  });
  $("#ai-mode-popover")?.addEventListener("click", (e) => e.stopPropagation());
  $$("#ai-mode-bar .ai-mode-pill[data-amode]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const mode = btn.dataset.amode || "auto";
      syncAiWorkbenchMode(mode);
      closeAiQuickPopovers();
      const hints = {
        auto: "输入指令或 / 查看斜杠命令...",
        chat: "纯净对话模式（零工具负担，直接对话）...",
        dev: "系统开发模式（已预加载协同规范，直接改码+安全热部署）...",
        ops: "运维巡检模式（已预加载运维手册，排查服务/代理/硬件）...",
      };
      const inp = $("#ai-input");
      if (inp) inp.placeholder = hints[aiState.mode] || hints.auto;
    });
  });

  $("#btn-ai-compact")?.addEventListener("click", () => {
    if (!aiState.currentId) return toast("当前还没有对话记录");
    sendAiMessage("/compact");
  });

  // Slash command menu
  const AI_SLASH_CMDS = [
    { cmd: "/dev ", desc: "切至开发模式并执行代码改动与热部署" },
    { cmd: "/ops ", desc: "切至运维模式排查 NAS 服务与代理" },
    { cmd: "/chat ", desc: "纯净对话模式（不加载技能与工具）" },
    { cmd: "/skill ", desc: "按需指定加载某个技能，如 /skill novanas_dev.md ..." },
    { cmd: "/compact", desc: "压缩当前超长对话历史为高密度摘要" },
    { cmd: "/status", desc: "零 Token 秒查 NAS 实时硬件、服务与心跳状态" },
    { cmd: "/skills", desc: "列出全部按需技能及其触发条件" },
    { cmd: "/heartbeat", desc: "立刻运行一次零 Token 硬件/外网健康巡检" },
    { cmd: "/rollback", desc: "一键回滚 ~/novanas 代码至上一个正常快照" },
  ];

  function updateAiSlashMenu() {
    const inp = $("#ai-input");
    const menu = $("#ai-slash-menu");
    if (!inp || !menu) return;
    const v = inp.value;
    if (!v.startsWith("/") || v.includes("\n") || v.length > 24) {
      menu.classList.add("hidden");
      return;
    }
    const q = v.toLowerCase();
    const matched = AI_SLASH_CMDS.filter((x) => x.cmd.toLowerCase().startsWith(q));
    if (!matched.length) {
      menu.classList.add("hidden");
      return;
    }
    menu.innerHTML = matched.map((x) => `
      <button type="button" class="ai-slash-item" data-scmd="${escapeHtml(x.cmd)}">
        <span class="ai-slash-cmd">${escapeHtml(x.cmd.trim())}</span>
        <span class="ai-slash-desc">${escapeHtml(x.desc)}</span>
      </button>
    `).join("");
    menu.classList.remove("hidden");
    menu.querySelectorAll(".ai-slash-item").forEach((btn) => {
      btn.onclick = () => {
        const c = btn.dataset.scmd || "";
        menu.classList.add("hidden");
        if (c.endsWith(" ")) {
          inp.value = c;
          inp.focus();
        } else {
          inp.value = "";
          sendAiMessage(c);
        }
      };
    });
  }
  $("#ai-input")?.addEventListener("input", () => {
    const inp = $("#ai-input");
    if (inp) {
      inp.style.height = "auto";
      inp.style.height = Math.min(180, Math.max(40, inp.scrollHeight)) + "px";
    }
    updateAiSlashMenu();
  });

  $("#btn-ai-slash")?.addEventListener("click", () => {
    const inp = $("#ai-input");
    if (!inp) return;
    if (!inp.value.startsWith("/")) inp.value = "/";
    inp.focus();
    updateAiSlashMenu();
  });

  // Desktop left session rail toggle, new chat & quick dock
  $("#btn-ai-rail-toggle")?.addEventListener("click", () => {
    $(".ai-workbench")?.classList.toggle("rail-collapsed");
  });
  $("#btn-ai-rail-new")?.addEventListener("click", () => $("#btn-ai-new")?.click());

  async function toggleAiModelPopover(e) {
    e?.stopPropagation();
    const pop = $("#ai-model-popover");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    closeAiQuickPopovers();
    if (!willOpen) return;
    pop.classList.remove("hidden");
    $("#btn-ai-quick-model")?.classList.add("is-open");
    if ($("#ai-qp-search")) $("#ai-qp-search").value = "";
    renderAiQuickModelPopover();
    if (!aiState.models || !aiState.models.length) {
      await fetchAiModels(false);
      renderAiQuickModelPopover();
    }
    if (window.innerWidth > 960) $("#ai-qp-search")?.focus();
  }

  $("#btn-ai-quick-model")?.addEventListener("click", toggleAiModelPopover);
  $("#ai-header-model-btn")?.addEventListener("click", toggleAiModelPopover);
  $("#btn-ai-quick-effort")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("#ai-effort-popover");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    closeAiQuickPopovers();
    if (!willOpen) return;
    pop.classList.remove("hidden");
    $("#btn-ai-quick-effort")?.classList.add("is-open");
  });
  $("#ai-model-popover")?.addEventListener("click", (e) => e.stopPropagation());
  $("#ai-effort-popover")?.addEventListener("click", (e) => e.stopPropagation());
  $("#ai-qp-search")?.addEventListener("input", () => renderAiQuickModelPopover());
  $("#ai-qp-search")?.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const first = $("#ai-qp-models .ai-qp-item[data-qmdl]");
      if (first) first.click();
    } else if (e.key === "Escape") {
      closeAiQuickPopovers();
    }
  });
  $("#btn-ai-qp-refresh")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    await fetchAiModels(true);
    renderAiQuickModelPopover();
  });
  $("#btn-ai-qp-settings")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeAiQuickPopovers();
    openAiSettingsModal("model");
  });
  $$("#ai-effort-popover .ai-effort-opt").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const eff = btn.dataset.effort || "auto";
      syncAiReasoningEffort(eff);
      closeAiQuickPopovers();
      try {
        const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "set_reasoning", reasoning_effort: eff }) });
        if (res.config) aiState.config = res.config;
        toast(`思考强度已切换：${_aiEffortLabels[eff] || eff}`);
      } catch (ex) {
        toast(`保存思考强度失败：${ex.message}`);
      }
    });
  });
  document.addEventListener("click", () => closeAiQuickPopovers());

  $$(".ai-rail-dock-btn").forEach((b) => {
    b.addEventListener("click", () => openAiSettingsModal(b.dataset.railTab || "model"));
  });
  $("#ai-model-select")?.addEventListener("change", async (e) => {
    await applyAiModelSwitch(e.target.value || "");
  });

  $("#ai-chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendAiMessage();
  });
  $("#ai-input")?.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendAiMessage();
    }
  });
  $("#ai-session-select")?.addEventListener("change", (e) => {
    aiState.currentId = e.target.value;
    renderAiMessages();
  });
  $("#btn-ai-new")?.addEventListener("click", () => {
    createNewAiSessionInProject(aiState.activeProjectId, false);
  });
  $("#btn-ai-del")?.addEventListener("click", async () => {
    if (!aiState.currentId) return;
    if (!confirm("确定删除当前对话记录吗？")) return;
    try {
      const res = await api("/api/ai/sessions", { method: "POST", body: JSON.stringify({ action: "delete", id: aiState.currentId }) });
      aiState.sessions = (res.sessions || []).filter((s) => s.id !== "bills_quick_session");
      aiState.currentId = aiState.sessions[0]?.id || "";
      renderAiSessionSelect();
      renderAiMessages();
    } catch (e) { toast(e.message); }
  });

  // =========================================================================
  // Permission Quick Popover + Project Workspace Modal & Directory Browser
  // =========================================================================
  $("#btn-ai-quick-perm")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("#ai-perm-popover");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    closeAiQuickPopovers();
    if (!willOpen) return;
    pop.classList.remove("hidden");
    $("#btn-ai-quick-perm")?.classList.add("is-open");
  });
  $("#ai-perm-popover")?.addEventListener("click", (e) => e.stopPropagation());
  $$("#ai-perm-popover .ai-perm-opt").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const perm = btn.dataset.perm || "ask";
      syncAiPermissionMode(perm);
      closeAiQuickPopovers();
      try {
        const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "set_permission", permission_mode: perm }) });
        if (res.config) aiState.config = res.config;
        toast(`权限策略已切换：${_aiPermLabels[perm] || perm}`);
      } catch (ex) {
        toast(`保存权限策略失败：${ex.message}`);
      }
    });
  });

  let _aiBrowsePath = "";
  let _aiBrowseParent = "";
  async function loadAiProjectBrowser(path = "") {
    const listEl = $("#ai-proj-browser-list");
    const rootsEl = $("#ai-proj-browser-roots");
    const curEl = $("#ai-proj-browser-cur");
    if (!listEl) return;
    listEl.innerHTML = `<div class="ai-proj-empty">正在读取目录…</div>`;
    try {
      const res = await api(`/api/ai/projects/browse?path=${encodeURIComponent(path || "")}`);
      _aiBrowsePath = res.path || "";
      _aiBrowseParent = res.parent || "";
      if (curEl) curEl.textContent = _aiBrowsePath;
      if (rootsEl && Array.isArray(res.roots)) {
        rootsEl.innerHTML = res.roots.map((r) => `<button type="button" class="ai-qp-prof-chip${r.path === _aiBrowsePath ? " active" : ""}" data-broot="${escapeHtml(r.path)}">${escapeHtml(r.name)}</button>`).join("");
        rootsEl.querySelectorAll("[data-broot]").forEach((b) => {
          b.addEventListener("click", () => loadAiProjectBrowser(b.dataset.broot || ""));
        });
      }
      const dirs = res.dirs || [];
      if (!dirs.length) {
        listEl.innerHTML = `<div class="ai-proj-empty">此目录下暂无子文件夹</div>`;
      } else {
        listEl.innerHTML = dirs.map((d) => `<button type="button" class="ai-proj-dir-item" data-bdir="${escapeHtml(d.path)}"><span>📁</span><span>${escapeHtml(d.name)}</span></button>`).join("");
        listEl.querySelectorAll("[data-bdir]").forEach((b) => {
          b.addEventListener("click", () => loadAiProjectBrowser(b.dataset.bdir || ""));
        });
      }
    } catch (err) {
      listEl.innerHTML = `<div class="ai-proj-empty">读取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  let _selectedProjIcon = "📁";
  function openAiProjectModal(editProjectId = "") {
    const modal = $("#ai-project-modal");
    if (!modal) return;
    const proj = editProjectId ? (aiState.projects || []).find((p) => p.id === editProjectId) : null;
    $("#ai-proj-edit-id").value = proj ? proj.id : "";
    if ($("#ai-proj-modal-title")) $("#ai-proj-modal-title").textContent = proj ? `编辑项目：${proj.name}` : "新建项目工作区";
    if ($("#ai-proj-name")) $("#ai-proj-name").value = proj ? (proj.name || "") : "";
    if ($("#ai-proj-path")) $("#ai-proj-path").value = proj ? (proj.path || "") : "";
    if ($("#ai-proj-perm")) $("#ai-proj-perm").value = proj ? (proj.permission_mode || "") : "";
    if ($("#ai-proj-inst")) $("#ai-proj-inst").value = proj ? (proj.instructions || "") : "";
    if ($("#ai-proj-mkdir")) $("#ai-proj-mkdir").checked = true;
    _selectedProjIcon = proj ? (proj.icon || "📁") : "📁";
    $$("#ai-proj-icon-picker .ai-proj-ico-opt").forEach((b) => b.classList.toggle("active", b.dataset.pico === _selectedProjIcon));
    $("#btn-ai-proj-delete")?.classList.toggle("hidden", !proj || (aiState.projects || []).length <= 1);
    $("#ai-proj-browser")?.classList.add("hidden");
    modal.classList.remove("hidden");
    setTimeout(() => $("#ai-proj-name")?.focus(), 40);
  }

  $$("#ai-proj-icon-picker .ai-proj-ico-opt").forEach((b) => {
    b.addEventListener("click", () => {
      _selectedProjIcon = b.dataset.pico || "📁";
      $$("#ai-proj-icon-picker .ai-proj-ico-opt").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  $("#btn-ai-rail-new-proj")?.addEventListener("click", () => openAiProjectModal(""));
  $("#btn-ai-hist-new-proj")?.addEventListener("click", () => {
    $("#ai-history-modal")?.classList.add("hidden");
    openAiProjectModal("");
  });
  $("#ai-active-proj-btn")?.addEventListener("click", () => {
    openAiProjectModal(getActiveAiProject().id);
  });
  $("#btn-close-ai-project")?.addEventListener("click", () => $("#ai-project-modal")?.classList.add("hidden"));
  $("#btn-ai-proj-cancel")?.addEventListener("click", () => $("#ai-project-modal")?.classList.add("hidden"));
  $("#ai-project-modal")?.addEventListener("click", (e) => {
    if (e.target === $("#ai-project-modal")) $("#ai-project-modal")?.classList.add("hidden");
  });
  $("#btn-ai-proj-browse")?.addEventListener("click", () => {
    const br = $("#ai-proj-browser");
    if (!br) return;
    const opening = br.classList.contains("hidden");
    br.classList.toggle("hidden", !opening);
    if (opening) loadAiProjectBrowser($("#ai-proj-path")?.value || "");
  });
  $("#btn-ai-proj-up")?.addEventListener("click", () => {
    if (_aiBrowseParent) loadAiProjectBrowser(_aiBrowseParent);
  });
  $("#btn-ai-proj-pick-cur")?.addEventListener("click", () => {
    if (_aiBrowsePath && $("#ai-proj-path")) {
      $("#ai-proj-path").value = _aiBrowsePath;
      if ($("#ai-proj-name") && !$("#ai-proj-name").value.trim()) {
        const seg = _aiBrowsePath.split("/").filter(Boolean).pop() || "";
        if (seg) $("#ai-proj-name").value = seg;
      }
    }
    $("#ai-proj-browser")?.classList.add("hidden");
  });
  $("#ai-project-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = ($("#ai-proj-edit-id")?.value || "").trim();
    const payload = {
      action: editId ? "update" : "create",
      id: editId,
      name: ($("#ai-proj-name")?.value || "").trim(),
      path: ($("#ai-proj-path")?.value || "").trim(),
      icon: _selectedProjIcon,
      permission_mode: $("#ai-proj-perm")?.value || "",
      instructions: ($("#ai-proj-inst")?.value || "").trim(),
      mkdir: Boolean($("#ai-proj-mkdir")?.checked),
    };
    if (!payload.name) return toast("请输入项目名称");
    try {
      const res = await api("/api/ai/projects", { method: "POST", body: JSON.stringify(payload) });
      if (Array.isArray(res.projects)) aiState.projects = res.projects;
      $("#ai-project-modal")?.classList.add("hidden");
      if (!editId && res.project?.id) {
        createNewAiSessionInProject(res.project.id, false);
        toast(`已创建项目「${res.project.name}」并开启新对话`);
      } else {
        syncActiveProjectUI();
        renderAiSessionSelect();
        toast("项目配置已更新");
      }
    } catch (err) {
      toast(`保存项目失败：${err.message}`);
    }
  });
  $("#btn-ai-proj-delete")?.addEventListener("click", async () => {
    const editId = ($("#ai-proj-edit-id")?.value || "").trim();
    if (!editId) return;
    if (!confirm("确定移除此项目工作区吗？（不会删除磁盘上的实际文件夹，原对话会迁移到默认项目）")) return;
    try {
      const res = await api("/api/ai/projects", { method: "POST", body: JSON.stringify({ action: "delete", id: editId }) });
      if (Array.isArray(res.projects)) aiState.projects = res.projects;
      $("#ai-project-modal")?.classList.add("hidden");
      await loadAiSessions();
      toast("已移除项目工作区");
    } catch (err) {
      toast(`删除项目失败：${err.message}`);
    }
  });
