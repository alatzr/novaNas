  // ================= v2.0 Features: Storage, Notes, Text Editor, ZIP Download, Global Search, Ops =================
  function showThumbStats(data) {
    const el = $("#thumb-cache-info");
    if (el) el.textContent = `缩略图缓存：${data.thumb_count || 0} 个文件 · ${fmtBytes(data.thumb_bytes || 0)}`;
  }

  async function loadThumbStats() {
    try { showThumbStats(await api("/api/ops/thumb_stats")); } catch {}
  }

  async function loadStorageBreakdown() {
    const box = $("#storage-breakdown");
    if (!box) return;
    try {
      const data = await api("/api/ops/storage");
      const cats = data.categories || [];
      const total = cats.reduce((s, c) => s + (c.size || 0), 0) || 1;
      box.innerHTML = cats.map((c) => {
        const pct = Math.max(2, Math.round((c.size / total) * 100));
        return `<div class="storage-row">
          <div class="storage-head"><span>${escapeHtml(c.name)} <code style="font-size:11px;">/${escapeHtml(c.folder)}</code></span><strong>${fmtBytes(c.size)}</strong></div>
          <div class="storage-track"><div class="storage-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join("");
      showThumbStats(data);
    } catch (_) {}
  }

  const notesLive = {
    es: null,
    pollTimer: null,
    version: 0,
    renderSig: "",
    loading: null,
  };

  function notesSignature(notes) {
    return (notes || []).map((n) => `${n.id || ""}|${n.type || "text"}|${n.created || 0}|${n.expires_at || 0}|${n.stored_name || ""}|${n.size || 0}|${n.text || ""}`).join("\n");
  }

  function applyNotesPayload(data, opts = {}) {
    if (!data || typeof data !== "object") return;
    if (typeof data.version === "number" && data.version < notesLive.version) return;
    if (typeof data.version === "number") {
      notesLive.version = data.version;
    }
    renderNotes(data.notes || [], opts);
  }

  function isNotesLiveEligible() {
    const appView = $("#app-view");
    return !document.hidden && appView && !appView.classList.contains("hidden") && (state.activePage || "home") === "home";
  }

  function startNotesFallbackPoll() {
    if (notesLive.pollTimer) return;
    notesLive.pollTimer = setInterval(() => {
      if (!isNotesLiveEligible()) {
        stopNotesLive();
        return;
      }
      loadNotes();
    }, 4000);
  }

  function stopNotesFallbackPoll() {
    if (notesLive.pollTimer) {
      clearInterval(notesLive.pollTimer);
      notesLive.pollTimer = null;
    }
  }

  function stopNotesLive() {
    if (notesLive.es) {
      try { notesLive.es.close(); } catch (_) {}
      notesLive.es = null;
    }
    stopNotesFallbackPoll();
  }

  function syncNotesLive() {
    if (!isNotesLiveEligible()) {
      stopNotesLive();
      return;
    }
    loadNotes();
    if (typeof EventSource === "undefined") {
      startNotesFallbackPoll();
      return;
    }
    if (notesLive.es && notesLive.es.readyState !== EventSource.CLOSED) return;
    stopNotesLive();
    try {
      const es = new EventSource(`/api/notes/stream?since=${encodeURIComponent(notesLive.version)}`);
      notesLive.es = es;
      es.addEventListener("open", () => {
        stopNotesFallbackPoll();
      });
      es.addEventListener("notes", (ev) => {
        try {
          const data = JSON.parse(ev.data || "{}");
          applyNotesPayload(data);
        } catch (_) {}
      });
      es.addEventListener("error", () => {
        if (!isNotesLiveEligible()) {
          stopNotesLive();
          return;
        }
        startNotesFallbackPoll();
        if (es.readyState === EventSource.CLOSED) {
          notesLive.es = null;
        }
      });
    } catch (_) {
      notesLive.es = null;
      startNotesFallbackPoll();
    }
  }

  document.addEventListener("visibilitychange", syncNotesLive);
  window.addEventListener("focus", () => {
    if (isNotesLiveEligible()) loadNotes();
  });
  window.addEventListener("pagehide", stopNotesLive);

  async function loadNotes() {
    const box = $("#notes-list");
    if (!box) return;
    if (notesLive.loading) return notesLive.loading;
    notesLive.loading = (async () => {
      try {
        const data = await api("/api/notes");
        applyNotesPayload(data);
      } catch (_) {}
      finally {
        notesLive.loading = null;
      }
    })();
    return notesLive.loading;
  }

  function fmtRemainTtl(n) {
    const exp = n.expires_at || ((n.created || 0) + 86400);
    const left = Math.max(0, exp - Math.floor(Date.now() / 1000));
    if (left >= 3600) return `剩余 ${Math.ceil(left / 3600)}h`;
    return `剩余 ${Math.max(1, Math.ceil(left / 60))}m`;
  }

  async function uploadNoteFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const MAX = 50 * 1024 * 1024;
    for (const file of files) {
      if (file.size > MAX) {
        toast(`「${file.name}」超过 50 MB 限制，已跳过`);
        continue;
      }
      toast(`正在上传临时文件：${file.name}...`);
      try {
        const res = await fetch("/api/notes/upload", {
          method: "POST",
          headers: { "X-Filename": encodeURIComponent(file.name || "paste.png") },
          body: file,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "上传失败");
        applyNotesPayload(data, { force: true });
        toast(`已同步「${file.name}」（24小时后自动释放）`);
      } catch (e) {
        toast(e.message || "上传失败");
      }
    }
  }

  function renderNotes(notes, opts = {}) {
    const box = $("#notes-list");
    if (!box) return;
    const list = Array.isArray(notes) ? notes : [];
    const sig = notesSignature(list);
    if (!opts.force && sig === notesLive.renderSig && box.children.length > 0) return;
    notesLive.renderSig = sig;
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="padding:10px 0;">暂无临时剪贴板内容，支持文字、截图和 ≤50MB 文件（24小时自动释放）</div>`;
      return;
    }
    box.innerHTML = "";
    for (const n of list) {
      const row = document.createElement("div");
      row.className = "note-item";
      const ntype = n.type || "text";
      const ttlBadge = `<span class="note-ttl">${fmtRemainTtl(n)}</span>`;

      if (ntype === "image" && n.stored_name) {
        const imgUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}`;
        const dlUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}&download=1`;
        const main = document.createElement("div");
        main.className = "note-media";
        main.innerHTML = `
          <img class="note-thumb" src="${imgUrl}" loading="lazy" alt="" />
          <div class="note-file-meta">
            <div class="note-file-name">${escapeHtml(n.filename || "图片")}</div>
            <div class="note-file-sub">${fmtBytes(n.size || 0)} · ${ttlBadge}</div>
          </div>
        `;
        main.querySelector(".note-thumb").onclick = () => {
          $("#modal-title").textContent = n.filename || "临时图片";
          $("#modal-download").href = dlUrl;
          $("#modal-body").innerHTML = `<img class="lightbox-img" src="${imgUrl}" alt="" />`;
          $("#modal-prev").classList.add("hidden");
          $("#modal-next").classList.add("hidden");
          $("#player-modal").classList.remove("hidden");
          syncNavGuard();
        };
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bDl = document.createElement("a");
        bDl.className = "btn btn-xs btn-soft";
        bDl.href = dlUrl;
        bDl.download = n.filename || "image";
        bDl.textContent = "下载";
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          applyNotesPayload(res, { force: true });
        };
        ops.append(bDl, bDel);
        row.append(main, ops);
      } else if (ntype === "file" && n.stored_name) {
        const dlUrl = `/api/notes/file?id=${encodeURIComponent(n.id)}&download=1`;
        const main = document.createElement("div");
        main.className = "note-media";
        main.innerHTML = `
          <div class="note-file-icon">📄</div>
          <div class="note-file-meta">
            <div class="note-file-name">${escapeHtml(n.filename || "文件")}</div>
            <div class="note-file-sub">${fmtBytes(n.size || 0)} · ${ttlBadge}</div>
          </div>
        `;
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bDl = document.createElement("a");
        bDl.className = "btn btn-xs btn-soft";
        bDl.href = dlUrl;
        bDl.download = n.filename || "file";
        bDl.textContent = "下载";
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          applyNotesPayload(res, { force: true });
        };
        ops.append(bDl, bDel);
        row.append(main, ops);
      } else {
        const txtWrap = document.createElement("div");
        txtWrap.className = "note-text";
        txtWrap.innerHTML = `${escapeHtml(n.text || "")} ${ttlBadge}`;
        const ops = document.createElement("div");
        ops.className = "note-ops";
        const bCopy = document.createElement("button");
        bCopy.className = "btn btn-xs btn-soft";
        bCopy.textContent = "复制";
        bCopy.onclick = () => copyText(n.text || "");
        const bDel = document.createElement("button");
        bDel.className = "btn btn-xs btn-ghost";
        bDel.textContent = "删";
        bDel.onclick = async () => {
          const res = await api("/api/notes", { method: "POST", body: JSON.stringify({ action: "delete", id: n.id }) });
          applyNotesPayload(res, { force: true });
        };
        ops.append(bCopy, bDel);
        row.append(txtWrap, ops);
      }
      box.appendChild(row);
    }
  }

  let editingFilePath = "";
  async function openTextEditor(path) {
    try {
      const data = await api(`/api/files/text?path=${encodeURIComponent(path)}`);
      editingFilePath = data.path;
      $("#editor-title").textContent = data.name;
      $("#editor-textarea").value = data.content || "";
      $("#text-editor-modal").classList.remove("hidden");
    } catch (e) { toast(`无法打开：${e.message}`); }
  }

  function closeTextEditor() {
    $("#text-editor-modal").classList.add("hidden");
    editingFilePath = "";
  }

  async function runGlobalFileSearch() {
    const q = $("#file-search").value.trim();
    if (!q) { loadFiles(state.currentDir); return; }
    toast(`正在全盘搜索 "${q}"...`);
    try {
      const data = await api(`/api/files/search?q=${encodeURIComponent(q)}`);
      state.rawItems = data.items || [];
      state.selected.clear();
      $("#file-breadcrumbs").innerHTML = `<button class="crumb-btn" id="exit-search-btn">← 返回目录 (${escapeHtml(state.currentDir)})</button><span class="crumb-sep">·</span><span class="muted-text">全盘搜索 "${escapeHtml(q)}" (${state.rawItems.length} 项)</span>`;
      const ex = $("#exit-search-btn");
      if (ex) ex.onclick = () => { $("#file-search").value = ""; state.fileSearch = ""; loadFiles(state.currentDir); };
      state.viewItems = state.rawItems.slice();
      renderFileViews();
    } catch (e) { toast(`搜索失败：${e.message}`); }
  }

  async function downloadSelectedAsZip(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    toast(`正在打包 ${list.length} 项为 ZIP...`);
    try {
      const res = await fetch("/api/files/zip_download", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: list }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = list.length === 1 ? `${list[0].split("/").pop()}.zip` : "NovaNAS_Files.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast("打包下载已开始");
    } catch (e) { toast(`打包失败：${e.message}`); }
  }
