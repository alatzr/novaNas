  // =====================================================================
  // Agent Core v4 Settings Studio Controller (Unified 2-Column Studio)
  // =====================================================================
  let editingProfileId = "";
  let fetchedEditorModels = [];
  let aiSkillsCache = [];
  let aiCronMode = "daily";
  let aiDefaultModeSel = "auto";
  const aiProfileTestResults = {};

  const AI_PROVIDER_PRESETS = {
    deepseek: { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat", use_proxy: false },
    openai: { name: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o", use_proxy: true },
    openrouter: { name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4", use_proxy: true },
    gemini: { name: "Gemini OpenAI", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-pro", use_proxy: true },
    siliconflow: { name: "硅基流动", base_url: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3", use_proxy: false },
    ollama: { name: "本地 Ollama", base_url: "http://192.168.1.4:11434/v1", model: "qwen2.5:14b", use_proxy: false },
  };

  const AI_PROMPT_PRESETS = {
    default: "",
    engineer: "你是 NovaNAS 高级全栈与 Linux 运维工程师。回答严谨直接、用证据说话；修改源码前先核对上下文与交接日志，优先给出清晰 diff 与验证结论，不做无根据猜测。",
    concise: "回答始终保持极简干练，直击要点，优先用短列表和表格呈现，省略客套废话；能直接调用工具查证或完成的事不反问。",
  };

  function setCfgStatus(msg = "", level = "") {
    const el = $("#ai-cfg-status");
    if (!el) return;
    el.textContent = msg;
    el.className = "ais-status-bar" + (level ? ` ${level}` : "") + (msg ? "" : " hidden");
  }

  function renderAiQuickModelChips() {
    const bar = $("#ais-quick-model-bar");
    if (!bar) return;
    const models = aiState.models || [];
    const cur = aiState.config?.model || $("#ai-model-select")?.value || "";
    if (models.length <= 1) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    const top = models.slice(0, 14);
    bar.innerHTML = top.map((m) => `
      <button type="button" class="ais-model-chip ${m === cur ? "active" : ""}" data-qmodel="${escapeHtml(m)}">${escapeHtml(m)}</button>
    `).join("");
    bar.querySelectorAll(".ais-model-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sel = $("#ai-model-select");
        if (sel) {
          sel.value = btn.dataset.qmodel;
          sel.dispatchEvent(new Event("change"));
        }
      });
    });
  }

  function renderFetchedEditorChips() {
    const wrap = $("#ais-fetched-models-wrap");
    const box = $("#ais-fetched-chips");
    if (!wrap || !box) return;
    if (!fetchedEditorModels.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const q = ($("#ais-fetched-search")?.value || "").trim().toLowerCase();
    const cur = ($("#ai-cfg-model")?.value || "").trim();
    const filtered = q ? fetchedEditorModels.filter((m) => m.toLowerCase().includes(q)) : fetchedEditorModels;
    box.innerHTML = filtered.slice(0, 48).map((m) => `
      <button type="button" class="ais-model-chip ${m === cur ? "active" : ""}" data-emodel="${escapeHtml(m)}">${escapeHtml(m)}</button>
    `).join("") || `<span class="muted-text" style="font-size:11.5px;">未匹配到模型</span>`;
    box.querySelectorAll(".ais-model-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        if ($("#ai-cfg-model")) $("#ai-cfg-model").value = btn.dataset.emodel;
        renderFetchedEditorChips();
      });
    });
  }

  function openAiProfileEditor(profile = null) {
    editingProfileId = profile ? profile.id : "";
    fetchedEditorModels = [];
    if ($("#ais-pe-title")) $("#ais-pe-title").textContent = profile ? `编辑接口 · ${profile.name}` : "新增 API 接口";
    if ($("#ai-cfg-name")) $("#ai-cfg-name").value = profile ? (profile.name || "") : "";
    if ($("#ai-cfg-baseurl")) $("#ai-cfg-baseurl").value = profile ? (profile.base_url || "") : "";
    if ($("#ai-cfg-key")) {
      $("#ai-cfg-key").type = "password";
      $("#ai-cfg-key").value = "";
      $("#ai-cfg-key").placeholder = profile && profile.has_key
        ? `已加密保存 (${profile.api_key_masked})，留空保持不变`
        : "sk-...（必填）";
    }
    if ($("#ai-cfg-model")) $("#ai-cfg-model").value = profile ? (profile.model || "") : "";
    if ($("#ai-cfg-proxy")) $("#ai-cfg-proxy").checked = !!(profile && profile.use_proxy);
    if ($("#ais-fetched-search")) $("#ais-fetched-search").value = "";
    $("#ais-fetched-models-wrap")?.classList.add("hidden");
    setCfgStatus("");
    const ed = $("#ais-profile-editor");
    if (ed) {
      ed.classList.remove("hidden");
      ed.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    $("#ai-cfg-name")?.focus();
  }

  function closeAiProfileEditor() {
    $("#ais-profile-editor")?.classList.add("hidden");
    editingProfileId = "";
    fetchedEditorModels = [];
    setCfgStatus("");
  }

  function renderAiModelPanel() {
    const c = aiState.config || {};
    const list = c.profiles || [];
    const active = list.find((p) => p.id === c.active_profile) || list[0] || null;
    if ($("#ais-active-provider-badge")) $("#ais-active-provider-badge").textContent = active ? active.name : "未配置";
    if ($("#ais-active-proxy-badge")) $("#ais-active-proxy-badge").classList.toggle("hidden", !(active && active.use_proxy));
    if ($("#ais-active-url-preview")) {
      $("#ais-active-url-preview").textContent = active
        ? `${active.base_url || "—"}  ·  ${active.has_key ? `Key ${active.api_key_masked}` : "⚠ 尚未填写 API Key"}`
        : "请点击下方「＋ 新增接口」完成首次配置";
    }

    const activeTest = active ? aiProfileTestResults[active.id] : null;
    const activeTestEl = $("#ais-active-test-badge");
    if (activeTestEl) {
      if (activeTest) {
        activeTestEl.className = `ais-soft-tag ${activeTest.ok ? "ok" : "err"}`;
        activeTestEl.textContent = activeTest.ok ? `✓ ${activeTest.latency_ms}ms` : `✕ 连接失败`;
        activeTestEl.title = activeTest.ok ? (activeTest.detail || "连通正常") : (activeTest.error || "连接失败");
      } else {
        activeTestEl.className = "ais-soft-tag hidden";
        activeTestEl.textContent = "";
      }
    }

    const box = $("#ais-profiles-list");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = `<div class="ais-empty">尚未添加任何 API 接口，点击右上角「＋ 新增接口」开始配置。</div>`;
      return;
    }
    box.innerHTML = list.map((p) => {
      const isAct = p.id === c.active_profile;
      const tr = aiProfileTestResults[p.id];
      const testTag = tr
        ? (tr.ok
            ? `<span class="ais-soft-tag ok" title="${escapeHtml(tr.detail || "")}">✓ ${tr.latency_ms}ms</span>`
            : `<span class="ais-soft-tag err" title="${escapeHtml(tr.error || "")}">✕ 异常</span>`)
        : "";
      return `
        <div class="ais-provider-card ${isAct ? "active" : ""}" data-pid="${escapeHtml(p.id)}">
          <div class="ais-pc-top">
            <div class="ais-pc-name">${escapeHtml(p.name)}</div>
            ${isAct ? `<span class="ais-gold-tag">● 当前启用</span>` : `<button type="button" class="btn btn-xs btn-soft ais-p-switch">切换启用</button>`}
          </div>
          <div class="ais-mono-sub" title="${escapeHtml(p.base_url || "")}">${escapeHtml(p.base_url || "—")}</div>
          <div class="ais-pc-tags">
            <span class="ais-soft-tag">${escapeHtml(p.model || "未设默认模型")}</span>
            <span class="ais-soft-tag ${p.has_key ? "ok" : "warn"}">${p.has_key ? "已配置 Key" : "缺 Key"}</span>
            ${p.use_proxy ? `<span class="ais-soft-tag">代理</span>` : ""}
            ${testTag}
          </div>
          ${tr && !tr.ok ? `<div class="ais-status-bar err" style="padding:5px 8px;font-size:11px;">${escapeHtml(tr.error || "连接失败")}</div>` : ""}
          <div class="ais-pc-foot">
            <span class="ais-mono-sub" style="margin:0;">${escapeHtml(p.api_key_masked || "未配置密钥")}</span>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-soft ais-p-test" title="测试该接口真实对话连通性与延迟">测连通</button>
              <button type="button" class="btn btn-xs btn-soft ais-p-edit">编辑</button>
              ${list.length > 1 ? `<button type="button" class="btn btn-xs btn-ghost ais-p-del">删</button>` : ""}
            </div>
          </div>
        </div>
      `;
    }).join("");

    box.querySelectorAll(".ais-provider-card").forEach((card) => {
      const pid = card.dataset.pid;
      const prof = list.find((x) => x.id === pid);
      if (!prof) return;
      card.querySelector(".ais-p-switch")?.addEventListener("click", async () => {
        try {
          const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "switch", profile_id: pid }) });
          if (res.config) aiState.config = res.config;
          await loadAiConfig();
          toast(`已切换接口：${prof.name}`);
          fetchAiModels(false);
        } catch (ex) { toast(ex.message); }
      });
      card.querySelector(".ais-p-test")?.addEventListener("click", async (ev) => {
        const b = ev.currentTarget;
        b.disabled = true;
        b.textContent = "测试中...";
        try {
          const res = await api("/api/ai/test", { method: "POST", body: JSON.stringify({ profile_id: pid }) });
          if (res.ok) {
            const detail = res.mode === "chat"
              ? `模型 ${res.model} 对话响应正常（${res.latency_ms}ms）`
              : `接口 /models 连通正常（${res.models_count || 0} 个模型，${res.latency_ms}ms）`;
            aiProfileTestResults[pid] = { ok: true, latency_ms: res.latency_ms, detail };
            toast(`✓「${prof.name}」${detail}`);
          } else {
            aiProfileTestResults[pid] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通测试失败" };
            toast(`✕「${prof.name}」连通失败：${res.error || "未知错误"}`);
          }
          renderAiModelPanel();
        } catch (ex) {
          aiProfileTestResults[pid] = { ok: false, latency_ms: 0, error: ex.message };
          toast(`✕「${prof.name}」测试出错：${ex.message}`);
          renderAiModelPanel();
        }
      });
      card.querySelector(".ais-p-edit")?.addEventListener("click", () => openAiProfileEditor(prof));
      card.querySelector(".ais-p-del")?.addEventListener("click", async () => {
        if (!confirm(`确定删除接口配置「${prof.name}」吗？`)) return;
        try {
          const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "delete_profile", profile_id: pid }) });
          if (res.config) aiState.config = res.config;
          delete aiProfileTestResults[pid];
          if (editingProfileId === pid) closeAiProfileEditor();
          await loadAiConfig();
          toast("已删除接口配置");
          fetchAiModels(false);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  $("#btn-ais-test-active")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const c = aiState.config || {};
    const pid = c.active_profile || "";
    const mdl = $("#ai-model-select")?.value || c.model || "";
    btn.disabled = true;
    btn.textContent = "测试中...";
    try {
      const res = await api("/api/ai/test", { method: "POST", body: JSON.stringify({ profile_id: pid, model: mdl }) });
      if (res.ok) {
        const detail = res.mode === "chat"
          ? `模型 ${res.model} 连通正常（${res.latency_ms}ms）`
          : `接口连通正常（${res.latency_ms}ms）`;
        if (pid) aiProfileTestResults[pid] = { ok: true, latency_ms: res.latency_ms, detail };
        toast(`✓ ${detail}`);
      } else {
        if (pid) aiProfileTestResults[pid] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通失败" };
        toast(`✕ 连通失败：${res.error || "未知错误"}`);
      }
      renderAiModelPanel();
    } catch (ex) {
      toast(`✕ 测试失败：${ex.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连通";
    }
  });

  $("#btn-ais-test-profile")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!base_url) { setCfgStatus("请先填写 Base URL", "err"); return; }
    btn.disabled = true;
    btn.textContent = "测试中...";
    setCfgStatus("正在发送最小测试请求验证 Base URL / API Key / 模型可用性...");
    try {
      const res = await api("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({
          profile_id: editingProfileId,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          model: ($("#ai-cfg-model")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
        }),
      });
      if (res.ok) {
        const msg = res.mode === "chat"
          ? `✓ 连通测试通过（${res.latency_ms}ms）· 模型 ${res.model} 响应正常${res.reply ? `：「${res.reply}」` : ""}`
          : `✓ 接口 /models 连通正常（${res.latency_ms}ms，共 ${res.models_count || 0} 个模型；填好默认模型可再测真实对话）`;
        setCfgStatus(msg, "ok");
        if (editingProfileId) {
          aiProfileTestResults[editingProfileId] = { ok: true, latency_ms: res.latency_ms, detail: msg };
          renderAiModelPanel();
        }
      } else {
        setCfgStatus(`✕ 连通测试失败（${res.latency_ms || 0}ms）：${res.error || "未知错误"}`, "err");
        if (editingProfileId) {
          aiProfileTestResults[editingProfileId] = { ok: false, latency_ms: res.latency_ms || 0, error: res.error || "连通失败" };
          renderAiModelPanel();
        }
      }
    } catch (ex) {
      setCfgStatus(`✕ 连通测试出错：${ex.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连通性";
    }
  });

  $("#btn-ais-refresh-models")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "刷新中...";
    try {
      await fetchAiModels(true);
    } finally {
      btn.disabled = false;
      btn.textContent = "刷新列表";
    }
  });
  $("#btn-ais-add-profile")?.addEventListener("click", () => openAiProfileEditor(null));
  $("#btn-ais-cancel-profile")?.addEventListener("click", closeAiProfileEditor);
  $("#btn-ais-toggle-key")?.addEventListener("click", () => {
    const inp = $("#ai-cfg-key");
    if (!inp) return;
    inp.type = inp.type === "password" ? "text" : "password";
  });
  $$("#ais-profile-editor .ais-preset-chip[data-preset]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const p = AI_PROVIDER_PRESETS[chip.dataset.preset];
      if (!p) return;
      if (!$("#ai-cfg-name").value.trim()) $("#ai-cfg-name").value = p.name;
      $("#ai-cfg-baseurl").value = p.base_url;
      if (!$("#ai-cfg-model").value.trim()) $("#ai-cfg-model").value = p.model;
      $("#ai-cfg-proxy").checked = p.use_proxy;
      setCfgStatus(`已填充 ${p.name} 预设，填写 API Key 后可点「测试连通性」或「拉取模型」`);
    });
  });
  $("#ais-fetched-search")?.addEventListener("input", renderFetchedEditorChips);
  $("#ai-cfg-model")?.addEventListener("input", () => {
    if (fetchedEditorModels.length) renderFetchedEditorChips();
  });

  $("#btn-ai-fetch-models")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!base_url) { setCfgStatus("请先填写 Base URL", "err"); return; }
    btn.disabled = true;
    btn.textContent = "探测中...";
    setCfgStatus("正在连接接口并拉取可用模型...");
    try {
      const res = await api("/api/ai/models", {
        method: "POST",
        body: JSON.stringify({
          profile_id: editingProfileId,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
        }),
      });
      fetchedEditorModels = res.models || [];
      const ms = res.latency_ms || 0;
      if ($("#ais-fetched-meta")) {
        $("#ais-fetched-meta").textContent = `✓ 连接成功（${ms}ms）· 发现 ${fetchedEditorModels.length} 个模型，点击即可填入`;
      }
      setCfgStatus(`接口连通正常（${ms}ms），共拉取到 ${fetchedEditorModels.length} 个模型`, "ok");
      if (fetchedEditorModels.length && !$("#ai-cfg-model").value.trim()) {
        $("#ai-cfg-model").value = fetchedEditorModels[0];
      }
      renderFetchedEditorChips();
    } catch (ex) {
      fetchedEditorModels = [];
      $("#ais-fetched-models-wrap")?.classList.add("hidden");
      setCfgStatus(`探测失败：${ex.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "拉取模型";
    }
  });

  async function submitAiProfile(setActive = true) {
    const name = ($("#ai-cfg-name")?.value || "").trim();
    const base_url = ($("#ai-cfg-baseurl")?.value || "").trim();
    if (!name || !base_url) { setCfgStatus("配置名称和 Base URL 不能为空", "err"); return; }
    try {
      const res = await api("/api/ai/config", {
        method: "POST",
        body: JSON.stringify({
          action: "save_profile",
          profile_id: editingProfileId,
          name,
          base_url,
          api_key: ($("#ai-cfg-key")?.value || "").trim(),
          model: ($("#ai-cfg-model")?.value || "").trim(),
          use_proxy: !!$("#ai-cfg-proxy")?.checked,
          set_active: setActive,
        }),
      });
      if (res.config) aiState.config = res.config;
      closeAiProfileEditor();
      await loadAiConfig();
      toast(setActive ? `已保存并启用接口「${name}」` : `已保存接口「${name}」`);
      if (setActive) fetchAiModels(false);
    } catch (ex) {
      setCfgStatus(`保存失败：${ex.message}`, "err");
    }
  }
  $("#ai-config-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitAiProfile(true);
  });
  $("#btn-ais-save-only")?.addEventListener("click", () => submitAiProfile(false));

  // --- Tab 2: Autonomy & Persona (Core) ---
  function updatePromptCounter() {
    const el = $("#ais-prompt-count");
    const ta = $("#ai-cfg-prompt");
    if (el && ta) el.textContent = `${ta.value.length} / 4000 字符`;
  }
  function setCoreDefaultModeUI(mode) {
    aiDefaultModeSel = ["auto", "chat", "dev", "ops"].includes(mode) ? mode : "auto";
    $$("#ais-default-mode-group .ais-seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === aiDefaultModeSel);
    });
  }
  $$("#ais-default-mode-group .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setCoreDefaultModeUI(b.dataset.mode));
  });
  $("#ai-core-rounds")?.addEventListener("input", (e) => {
    if ($("#ai-core-rounds-val")) $("#ai-core-rounds-val").textContent = `${e.target.value} 轮`;
  });
  $("#ai-cfg-prompt")?.addEventListener("input", updatePromptCounter);
  $$(".ais-prompt-preset").forEach((b) => {
    b.addEventListener("click", () => {
      const val = AI_PROMPT_PRESETS[b.dataset.promptPreset];
      if (val !== undefined && $("#ai-cfg-prompt")) {
        $("#ai-cfg-prompt").value = val;
        updatePromptCounter();
        toast(val ? `已套用「${b.textContent}」提示词模板` : "已清空自定义提示词（恢复默认管家）");
      }
    });
  });

  async function loadAiCoreAutonomyPanel() {
    await loadAiConfig();
    const c = aiState.config || {};
    setCoreDefaultModeUI(c.default_mode || "auto");
    if ($("#ai-cfg-tools")) $("#ai-cfg-tools").checked = c.enable_tools !== false;
    if ($("#ai-core-shell")) $("#ai-core-shell").checked = c.enable_shell !== false;
    const rounds = c.max_rounds || 20;
    if ($("#ai-core-rounds")) $("#ai-core-rounds").value = rounds;
    if ($("#ai-core-rounds-val")) $("#ai-core-rounds-val").textContent = `${rounds} 轮`;
    if ($("#ai-cfg-prompt")) $("#ai-cfg-prompt").value = c.system_prompt || "";
    updatePromptCounter();
  }

  $("#ai-core-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const rounds = parseInt($("#ai-core-rounds")?.value || "20", 10) || 20;
      const res = await api("/api/ai/config", {
        method: "POST",
        body: JSON.stringify({
          action: "save_agent_core",
          default_mode: aiDefaultModeSel,
          enable_tools: !!$("#ai-cfg-tools")?.checked,
          enable_shell: !!$("#ai-core-shell")?.checked,
          max_rounds: rounds,
          system_prompt: ($("#ai-cfg-prompt")?.value || "").trim(),
        }),
      });
      if (res.config) aiState.config = res.config;
      syncAiWorkbenchMode(aiDefaultModeSel);
      const cb = $("#ais-badge-core");
      if (cb) cb.textContent = `${rounds}轮`;
      toast("自治权限与人设配置已保存");
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 3: Progressive Skills ---
  function renderAiSkillsList() {
    const box = $("#ai-skills-list");
    if (!box) return;
    const q = ($("#ais-skill-search")?.value || "").trim().toLowerCase();
    const list = aiSkillsCache.filter((s) => {
      if (!q) return true;
      return `${s.name || ""} ${s.id || ""} ${s.description || ""}`.toLowerCase().includes(q);
    });
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = `<div class="ais-empty">${q ? "没有匹配的技能" : "暂无按需技能，点击右上角「＋ 新建技能」添加。"}</div>`;
      return;
    }
    for (const s of list) {
      const card = document.createElement("div");
      card.className = `ais-card ${s.enabled ? "" : "disabled-card"}`;
      card.innerHTML = `
        <div class="ais-card-head">
          <div class="ais-card-left">
            <label class="ais-switch" title="启用 / 停用技能"><input type="checkbox" class="ai-skill-chk" ${s.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
            <span class="ais-card-title">${escapeHtml(s.name)}</span>
            <span class="ais-soft-tag ais-mono">${escapeHtml(s.id)}</span>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-soft ai-skill-edit">编辑</button>
            <button type="button" class="btn btn-xs btn-ghost ai-skill-del">删</button>
          </div>
        </div>
        <div class="ais-card-desc gold">触发条件：${escapeHtml(s.description || (s.content || "").slice(0, 120))}</div>
      `;
      card.querySelector(".ai-skill-chk").onchange = async (ev) => {
        const enabled = ev.target.checked;
        await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "toggle", id: s.id, enabled }) });
        s.enabled = enabled;
        card.classList.toggle("disabled-card", !enabled);
        updateSkillsBadge();
        toast(enabled ? `已启用技能「${s.name}」` : `已停用技能「${s.name}」`);
      };
      card.querySelector(".ai-skill-edit").onclick = () => {
        if ($("#ai-skill-editor-title")) $("#ai-skill-editor-title").textContent = `编辑技能 · ${s.name}`;
        $("#ai-skill-id").value = s.id;
        $("#ai-skill-name").value = s.name;
        if ($("#ai-skill-desc")) $("#ai-skill-desc").value = s.description || "";
        $("#ai-skill-content").value = s.content || "";
        $("#ai-skill-form").classList.remove("hidden");
        $("#ai-skill-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
      card.querySelector(".ai-skill-del").onclick = async () => {
        if (!confirm(`确定删除技能「${s.name}」吗？`)) return;
        await api("/api/ai/skills", { method: "POST", body: JSON.stringify({ action: "delete", id: s.id }) });
        loadAiSkills();
      };
      box.appendChild(card);
    }
  }
  function updateSkillsBadge() {
    const el = $("#ais-badge-skills");
    if (!el) return;
    const on = aiSkillsCache.filter((s) => s.enabled).length;
    el.textContent = aiSkillsCache.length ? `${on}/${aiSkillsCache.length}` : "";
  }
  async function loadAiSkills() {
    try {
      const d = await api("/api/ai/skills");
      aiSkillsCache = d.skills || [];
      updateSkillsBadge();
      renderAiSkillsList();
    } catch (e) { toast(e.message); }
  }
  $("#ais-skill-search")?.addEventListener("input", renderAiSkillsList);
  $("#btn-ai-new-skill")?.addEventListener("click", () => {
    if ($("#ai-skill-editor-title")) $("#ai-skill-editor-title").textContent = "新建按需技能";
    $("#ai-skill-id").value = "";
    $("#ai-skill-name").value = "";
    if ($("#ai-skill-desc")) $("#ai-skill-desc").value = "";
    $("#ai-skill-content").value = "";
    $("#ai-skill-form").classList.remove("hidden");
    $("#ai-skill-name")?.focus();
  });
  $("#btn-ai-cancel-skill")?.addEventListener("click", () => $("#ai-skill-form")?.classList.add("hidden"));
  $("#ai-skill-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/ai/skills", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          id: $("#ai-skill-id").value,
          name: $("#ai-skill-name").value.trim(),
          description: $("#ai-skill-desc")?.value.trim() || "",
          content: $("#ai-skill-content").value,
          enabled: true,
        }),
      });
      $("#ai-skill-form").classList.add("hidden");
      toast("按需技能已保存并生效");
      loadAiSkills();
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 4: MCP Ecosystem ---
  function setMcpTransportUI(tp) {
    const isStdio = tp === "stdio";
    if ($("#ai-mcp-transport")) $("#ai-mcp-transport").value = isStdio ? "stdio" : "http";
    $$("#ais-mcp-tp-seg .ais-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.tp === (isStdio ? "stdio" : "http")));
    $("#ai-mcp-http-fields")?.classList.toggle("hidden", isStdio);
    $("#ai-mcp-stdio-fields")?.classList.toggle("hidden", !isStdio);
  }
  $$("#ais-mcp-tp-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setMcpTransportUI(b.dataset.tp));
  });

  async function loadAiMcpServers() {
    const box = $("#ai-mcp-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/mcp");
      const list = d.servers || [];
      const totalTools = list.filter((s) => s.enabled).reduce((acc, s) => acc + (s.tools || []).length, 0);
      const mb = $("#ais-badge-mcp");
      if (mb) mb.textContent = list.length ? (totalTools ? `${totalTools}工具` : String(list.length)) : "";

      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="ais-empty">尚未接入 MCP 插件。点击右上角「＋ 接入 MCP」即可挂载远程 HTTP/SSE 或本地 Stdio 工具生态。</div>`;
        return;
      }
      for (const s of list) {
        const tools = s.tools || [];
        const card = document.createElement("div");
        card.className = `ais-card ${s.enabled ? "" : "disabled-card"}`;
        const ep = s.transport === "stdio"
          ? `${s.command || ""} ${(s.args || []).join(" ")}`.trim()
          : (s.url || "");
        const statusBadge = s.last_error
          ? `<span class="ais-soft-tag err">探测异常</span>`
          : (tools.length ? `<span class="ais-soft-tag ok">已挂载 ${tools.length} 工具</span>` : `<span class="ais-soft-tag warn">待探测</span>`);
        card.innerHTML = `
          <div class="ais-card-head">
            <div class="ais-card-left">
              <label class="ais-switch" title="启用 / 停用 MCP"><input type="checkbox" class="ai-mcp-chk" ${s.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
              <span class="ais-card-title">${escapeHtml(s.name || s.id)}</span>
              <span class="ais-soft-tag">${escapeHtml((s.transport || "http").toUpperCase())}</span>
              ${statusBadge}
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary ai-mcp-sync">探测</button>
              <button type="button" class="btn btn-xs btn-soft ai-mcp-edit">编辑</button>
              <button type="button" class="btn btn-xs btn-ghost ai-mcp-del">删</button>
            </div>
          </div>
          <div class="ais-mono-sub" style="margin:0;">${escapeHtml(ep || "—")}</div>
          ${tools.length ? `<div class="ais-chip-row" style="margin-top:2px;">${tools.slice(0, 14).map((t) => `<span class="ais-tool-pill">${escapeHtml(t.name)}</span>`).join("")}${tools.length > 14 ? `<span class="ais-soft-tag">+${tools.length - 14}</span>` : ""}</div>` : ""}
          ${s.last_error ? `<div class="ais-status-bar err" style="padding:6px 9px;font-size:11.5px;">上次探测失败：${escapeHtml(s.last_error)}</div>` : ""}
        `;
        card.querySelector(".ai-mcp-chk").onchange = async (ev) => {
          const enabled = ev.target.checked;
          await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "toggle", id: s.id, enabled }) });
          card.classList.toggle("disabled-card", !enabled);
          toast(enabled ? `已启用 MCP「${s.name}」` : `已停用 MCP「${s.name}」`);
        };
        card.querySelector(".ai-mcp-edit").onclick = () => {
          if ($("#ai-mcp-editor-title")) $("#ai-mcp-editor-title").textContent = `编辑 MCP · ${s.name}`;
          $("#ai-mcp-id").value = s.id;
          $("#ai-mcp-name").value = s.name || "";
          setMcpTransportUI(s.transport || "http");
          $("#ai-mcp-url").value = s.url || "";
          $("#ai-mcp-auth").value = "";
          $("#ai-mcp-auth").placeholder = s.has_headers ? "已配置鉴权 Header，留空保持不变" : "Bearer xxx（可选）";
          $("#ai-mcp-cmd").value = s.command || "";
          $("#ai-mcp-args").value = (s.args || []).join(" ");
          $("#ai-mcp-form").classList.remove("hidden");
          $("#ai-mcp-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        card.querySelector(".ai-mcp-sync").onclick = async (ev) => {
          const b = ev.target;
          b.disabled = true; b.textContent = "探测中...";
          try {
            const res = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "discover", id: s.id }) });
            toast(`探测成功！发现 ${res.count || 0} 个 MCP 工具`);
            loadAiMcpServers();
          } catch (ex) {
            toast(`探测失败：${ex.message}`);
            loadAiMcpServers();
          } finally { b.disabled = false; b.textContent = "探测"; }
        };
        card.querySelector(".ai-mcp-del").onclick = async () => {
          if (!confirm(`确定移除 MCP 插件「${s.name}」吗？`)) return;
          await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "delete", id: s.id }) });
          loadAiMcpServers();
        };
        box.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }

  $("#btn-ai-new-mcp")?.addEventListener("click", () => {
    if ($("#ai-mcp-editor-title")) $("#ai-mcp-editor-title").textContent = "接入 MCP 外部插件";
    $("#ai-mcp-id").value = "";
    $("#ai-mcp-name").value = "";
    setMcpTransportUI("http");
    $("#ai-mcp-url").value = "";
    $("#ai-mcp-auth").value = "";
    $("#ai-mcp-auth").placeholder = "Bearer xxx（可选，加密存本地）";
    $("#ai-mcp-cmd").value = "";
    $("#ai-mcp-args").value = "";
    $("#ai-mcp-form").classList.remove("hidden");
    $("#ai-mcp-name")?.focus();
  });
  $("#btn-ai-cancel-mcp")?.addEventListener("click", () => $("#ai-mcp-form")?.classList.add("hidden"));
  $("#ai-mcp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const transport = $("#ai-mcp-transport").value;
    const auth = $("#ai-mcp-auth").value.trim();
    const payload = {
      action: "save",
      id: $("#ai-mcp-id").value,
      name: $("#ai-mcp-name").value.trim(),
      transport,
      url: $("#ai-mcp-url").value.trim(),
      command: $("#ai-mcp-cmd").value.trim(),
      args: $("#ai-mcp-args").value.trim(),
      enabled: true,
    };
    if (auth) payload.headers = { Authorization: auth };
    try {
      const res = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify(payload) });
      $("#ai-mcp-form").classList.add("hidden");
      const saved = (res.servers || []).find((x) => (payload.id ? x.id === payload.id : x.name === payload.name)) || (res.servers || []).slice(-1)[0];
      toast("MCP 插件已保存，正在探测工具...");
      await loadAiMcpServers();
      if (saved?.id) {
        try {
          const d = await api("/api/ai/mcp", { method: "POST", body: JSON.stringify({ action: "discover", id: saved.id }) });
          toast(`探测完成：发现 ${d.count || 0} 个 MCP 工具`);
          loadAiMcpServers();
        } catch (ex) { toast(`已保存但探测失败：${ex.message}`); loadAiMcpServers(); }
      }
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 5: Memory & Logs ---
  function updateMemoryStats() {
    const el = $("#ais-mem-stats");
    const ta = $("#ai-memory-editor");
    if (!el || !ta) return;
    const lines = ta.value ? ta.value.split("\n").length : 0;
    el.textContent = `${lines} 行 · ${ta.value.length} 字符`;
  }
  async function loadAiMemory() {
    try {
      const d = await api("/api/ai/memory");
      if ($("#ai-memory-editor")) $("#ai-memory-editor").value = d.memory || "";
      if ($("#ai-history-log")) $("#ai-history-log").textContent = d.history || "暂无事件日志";
      updateMemoryStats();
    } catch (e) { toast(e.message); }
  }
  $("#ai-memory-editor")?.addEventListener("input", updateMemoryStats);
  $("#ai-memory-editor")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      $("#btn-ai-save-mem")?.click();
    }
  });
  $("#btn-ai-save-mem")?.addEventListener("click", async () => {
    try {
      await api("/api/ai/memory", { method: "POST", body: JSON.stringify({ memory: $("#ai-memory-editor").value }) });
      toast("长期记忆 MEMORY.md 已保存");
    } catch (e) { toast(e.message); }
  });
  $("#btn-ai-refresh-mem")?.addEventListener("click", loadAiMemory);

  // --- Tab 6: Cron Automation ---
  function setCronModeUI(mode) {
    aiCronMode = ["daily", "interval", "manual"].includes(mode) ? mode : "daily";
    $$("#ais-cron-mode-seg .ais-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.cmode === aiCronMode));
    $("#ais-cron-daily-wrap")?.classList.toggle("hidden", aiCronMode !== "daily");
    $("#ais-cron-interval-wrap")?.classList.toggle("hidden", aiCronMode !== "interval");
  }
  $$("#ais-cron-mode-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => setCronModeUI(b.dataset.cmode));
  });
  $$(".ais-iv-chip").forEach((b) => {
    b.addEventListener("click", () => {
      if ($("#ai-cron-interval")) $("#ai-cron-interval").value = b.dataset.iv;
    });
  });

  async function loadAiCrons() {
    const box = $("#ai-cron-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/cron");
      const list = d.crons || [];
      const cb = $("#ais-badge-cron");
      if (cb) {
        const on = list.filter((c) => c.enabled).length;
        cb.textContent = list.length ? `${on}/${list.length}` : "";
      }
      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = `<div class="ais-empty">暂无定时任务。点击右上角「＋ 新建任务」，或在对话中直接让 Agent 帮你创建。</div>`;
        return;
      }
      for (const c of list) {
        const sched = c.daily_time ? `每天 ${c.daily_time}` : (c.interval_minutes >= 5 ? `每 ${c.interval_minutes} 分钟` : "仅手动触发");
        const lastStr = c.last_run ? new Date(c.last_run * 1000).toLocaleString() : "尚未运行";
        const card = document.createElement("div");
        card.className = `ais-card ${c.enabled ? "" : "disabled-card"}`;
        card.innerHTML = `
          <div class="ais-card-head">
            <div class="ais-card-left">
              <label class="ais-switch" title="启用 / 停用任务"><input type="checkbox" class="ai-cron-chk" ${c.enabled ? "checked" : ""} /><span class="ais-slider"></span></label>
              <span class="ais-card-title">${escapeHtml(c.name)}</span>
              <span class="ais-gold-tag">${escapeHtml(sched)}</span>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary ai-cron-run">▶ 运行</button>
              <button type="button" class="btn btn-xs btn-soft ai-cron-edit">编辑</button>
              <button type="button" class="btn btn-xs btn-ghost ai-cron-del">删</button>
            </div>
          </div>
          <div class="ais-card-desc">${escapeHtml(c.prompt)}</div>
          <div class="ais-mono-sub" style="margin:0;">上次执行：${escapeHtml(lastStr)}</div>
          ${c.last_result ? `<div class="ais-card-out">${escapeHtml(c.last_result)}</div>` : ""}
        `;
        card.querySelector(".ai-cron-chk").onchange = async (ev) => {
          const enabled = ev.target.checked;
          await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "toggle", id: c.id, enabled }) });
          card.classList.toggle("disabled-card", !enabled);
          toast(enabled ? `已启用定时任务「${c.name}」` : `已停用定时任务「${c.name}」`);
        };
        card.querySelector(".ai-cron-edit").onclick = () => {
          if ($("#ai-cron-editor-title")) $("#ai-cron-editor-title").textContent = `编辑任务 · ${c.name}`;
          if ($("#btn-ai-cron-submit")) $("#btn-ai-cron-submit").textContent = "保存任务修改";
          $("#ai-cron-id").value = c.id;
          $("#ai-cron-name").value = c.name || "";
          $("#ai-cron-prompt").value = c.prompt || "";
          if (c.daily_time) {
            setCronModeUI("daily");
            $("#ai-cron-time").value = c.daily_time;
          } else if (c.interval_minutes >= 5) {
            setCronModeUI("interval");
            $("#ai-cron-interval").value = c.interval_minutes;
          } else {
            setCronModeUI("manual");
          }
          $("#ai-cron-form").classList.remove("hidden");
          $("#ai-cron-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        card.querySelector(".ai-cron-run").onclick = async (ev) => {
          const b = ev.target;
          b.disabled = true; b.textContent = "执行中...";
          try {
            await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "run", id: c.id }) });
            toast(`定时任务「${c.name}」执行完成`);
            loadAiCrons();
          } catch (ex) { toast(ex.message); }
          finally { b.disabled = false; b.textContent = "▶ 运行"; }
        };
        card.querySelector(".ai-cron-del").onclick = async () => {
          if (!confirm(`确定删除定时任务「${c.name}」吗？`)) return;
          await api("/api/ai/cron", { method: "POST", body: JSON.stringify({ action: "delete", id: c.id }) });
          loadAiCrons();
        };
        box.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }

  $("#btn-ai-new-cron")?.addEventListener("click", () => {
    if ($("#ai-cron-editor-title")) $("#ai-cron-editor-title").textContent = "新建定时任务";
    if ($("#btn-ai-cron-submit")) $("#btn-ai-cron-submit").textContent = "创建定时任务";
    $("#ai-cron-id").value = "";
    $("#ai-cron-name").value = "";
    $("#ai-cron-time").value = "08:30";
    $("#ai-cron-interval").value = "60";
    $("#ai-cron-prompt").value = "";
    setCronModeUI("daily");
    $("#ai-cron-form").classList.remove("hidden");
    $("#ai-cron-name")?.focus();
  });
  $("#btn-ai-cancel-cron")?.addEventListener("click", () => $("#ai-cron-form")?.classList.add("hidden"));
  $("#ai-cron-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cid = ($("#ai-cron-id")?.value || "").trim();
    const daily_time = aiCronMode === "daily" ? ($("#ai-cron-time")?.value || "").trim() : "";
    const interval_minutes = aiCronMode === "interval" ? Math.max(5, parseInt($("#ai-cron-interval")?.value || "60", 10) || 60) : 0;
    try {
      await api("/api/ai/cron", {
        method: "POST",
        body: JSON.stringify({
          action: cid ? "update" : "add",
          id: cid,
          name: $("#ai-cron-name").value.trim(),
          daily_time,
          interval_minutes,
          prompt: $("#ai-cron-prompt").value.trim(),
          enabled: true,
        }),
      });
      $("#ai-cron-form").classList.add("hidden");
      toast(cid ? "定时任务已更新" : "定时任务已创建");
      loadAiCrons();
    } catch (ex) { toast(ex.message); }
  });

  // --- Tab 7: Heartbeat Patrol, External Push & Inbox ---
  async function loadAiNotifyPanel() {
    await loadAiConfig();
    const c = aiState.config || {};
    if ($("#ai-core-hb")) $("#ai-core-hb").checked = c.heartbeat_enabled !== false;
    if ($("#ai-core-hb-min")) $("#ai-core-hb-min").value = c.heartbeat_interval_min || 30;
    if ($("#ai-core-notify-long")) $("#ai-core-notify-long").checked = c.notify_on_long_task !== false;
    if ($("#ai-core-notify-url")) {
      $("#ai-core-notify-url").value = "";
      $("#ai-core-notify-url").placeholder = c.has_notify_url
        ? `已配置 (${c.notify_url_masked})，留空保持不变`
        : "例：https://api.day.app/你的BarkKey/ 或企微/钉钉/Telegram Webhook";
    }
    $("#btn-ai-clear-notify")?.classList.toggle("hidden", !c.has_notify_url);
    if ($("#ai-hb-status-txt")) {
      $("#ai-hb-status-txt").textContent = `上次巡检：${c.heartbeat_last_status || "尚未巡检"}（无异常静默 0 Token）`;
    }
    await loadAiInbox(true);
  }

  async function loadAiInbox(markRead = false) {
    const box = $("#ai-inbox-list");
    if (!box) return;
    try {
      const d = await api("/api/ai/inbox");
      const items = d.items || [];
      const runs = d.runs || [];
      const activeRuns = runs.filter((r) => r.status === "running");
      let html = "";
      if (activeRuns.length) {
        html += activeRuns.map((r) => `
          <div class="ais-card ais-inbox-card running">
            <div class="ais-card-head">
              <div class="ais-card-left">
                <span class="ais-live-dot"></span>
                <span class="ais-card-title">后台运行中 · ${escapeHtml(r.mode || "auto")}</span>
                <span class="ais-gold-tag">${r.elapsed_sec}s · ${(r.tools || []).length} 步</span>
              </div>
              <span class="ais-soft-tag">${escapeHtml(r.model || "")}</span>
            </div>
          </div>
        `).join("");
      }
      if (!items.length && !activeRuns.length) {
        box.innerHTML = `<div class="ais-empty">暂无后台动态或通知。定时任务结果、长任务完成与心跳告警都会汇总到这里。</div>`;
      } else {
        html += items.map((it) => `
          <div class="ais-card ais-inbox-card ${escapeHtml(it.level || "info")}">
            <div class="ais-card-head">
              <span class="ais-card-title">${escapeHtml(it.title || "通知")}</span>
              <span class="ais-mono-sub" style="margin:0;">${escapeHtml(it.time_str || "")}</span>
            </div>
            <div class="ais-card-desc" style="white-space:pre-wrap;">${escapeHtml(it.message || "")}</div>
          </div>
        `).join("");
        box.innerHTML = html;
      }
      if (markRead && d.unread > 0) {
        api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "read" }) }).catch(() => {});
        $("#ai-inbox-dot")?.classList.add("hidden");
        const badge = $("#ais-badge-notify");
        if (badge) { badge.textContent = ""; badge.classList.remove("alert"); }
      }
    } catch (e) { toast(e.message); }
  }

  $("#ai-notify-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const nu = $("#ai-core-notify-url")?.value.trim() || "";
      const payload = {
        action: "save_agent_core",
        heartbeat_enabled: !!$("#ai-core-hb")?.checked,
        heartbeat_interval_min: parseInt($("#ai-core-hb-min")?.value || "30", 10) || 30,
        notify_on_long_task: !!$("#ai-core-notify-long")?.checked,
      };
      if (nu) payload.notify_url = nu;
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify(payload) });
      if (res.config) aiState.config = res.config;
      toast("巡检与推送设置已保存");
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-clear-notify")?.addEventListener("click", async () => {
    if (!confirm("确定清除已保存的外部推送通道吗？")) return;
    try {
      const res = await api("/api/ai/config", { method: "POST", body: JSON.stringify({ action: "save_agent_core", clear_notify: true }) });
      if (res.config) aiState.config = res.config;
      toast("已清除外部推送通道");
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-hb-now")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = "体检中...";
    try {
      const res = await api("/api/ai/heartbeat", { method: "POST", body: JSON.stringify({ force_notify: false }) });
      toast(res.healthy ? `心跳体检正常：${res.status}` : `发现异常：${(res.alerts || []).join("；")}`);
      loadAiNotifyPanel();
    } catch (ex) { toast(ex.message); }
    finally { b.disabled = false; b.textContent = "立即体检"; }
  });

  $("#btn-ai-test-notify")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "test_notify" }) });
      if (res.external_pushed) toast("测试通知已发送至外部推送通道！");
      else if (res.push_error) toast(`推送失败：${res.push_error}`);
      else toast("已写入本地收件箱（如需手机弹窗推送，请先填入 Bark/Webhook URL 并保存）");
      loadAiInbox(false);
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-ai-inbox-refresh")?.addEventListener("click", () => loadAiInbox(true));
  $("#btn-ai-inbox-clear")?.addEventListener("click", async () => {
    await api("/api/ai/inbox", { method: "POST", body: JSON.stringify({ action: "clear" }) });
    loadAiInbox(false);
    toast("已清空收件箱");
  });
