  // ================= File Manager =================
  function openItem(item) {
    const rawUrl = `/api/files/raw?path=${encodeURIComponent(item.path)}`;
    const dlUrl = `${rawUrl}&download=1`;
    if (item.is_dir) {
      loadFiles(item.path);
    } else if (item.category === "video" || item.category === "image" || item.category === "audio") {
      const siblings = state.viewItems.filter((x) => !x.is_dir && (x.category === "video" || x.category === "image" || x.category === "audio"));
      const idx = siblings.findIndex((x) => x.path === item.path);
      openPreviewList(siblings.length ? siblings : [item], idx >= 0 ? idx : 0);
    } else if (/\.(epub|mobi|azw|azw3|prc|pdf)$/i.test(item.name || item.path || "")) {
      (async () => {
        try {
          const ch = await window.__novanasLoadChunk?.("books");
          if (ch?.openBookByPath) {
            await ch.openBookByPath(item.path);
            return;
          }
        } catch (_) {}
        if (/\.pdf$/i.test(item.name || item.path || "")) openPreviewList([item], 0);
        else window.open(dlUrl, "_blank");
      })();
    } else if (item.category === "text") {
      openTextEditor(item.path);
    } else {
      window.open(dlUrl, "_blank");
    }
  }

  const _fileNameCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
  let fileListRequest = 0;
  let fileListAbort = null;
  async function loadFiles(dirPath) {
    const request = ++fileListRequest;
    if (fileListAbort) {
      try { fileListAbort.abort(); } catch {}
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    fileListAbort = ctrl;
    state.currentDir = dirPath || "/";
    state.selected.clear();
    state.lastSelectedIndex = -1;
    hideContextMenu();
    try {
      const data = await api(`/api/files/list?path=${encodeURIComponent(state.currentDir)}`, ctrl ? { signal: ctrl.signal } : undefined);
      if (request !== fileListRequest) return;
      state.currentDir = data.path;
      syncNavGuard();
      state.rawItems = data.items || [];
      renderBreadcrumbs(data.path);
      $("#btn-parent-dir").disabled = state.currentDir === "/";
      $$(".dir-pill").forEach((p) => p.classList.toggle("active", p.dataset.dir === state.currentDir));
      applyFilterAndSort();
      updateBars();
    } catch (e) {
      if (e && e.name === "AbortError") return;
      if (request === fileListRequest) toast(`加载失败：${e.message}`);
    } finally {
      if (fileListAbort === ctrl) fileListAbort = null;
    }
  }

  function applyFilterAndSort() {
    const q = state.fileSearch.trim().toLowerCase();
    let list = state.rawItems.slice();
    if (q) list = list.filter((x) => x.name.toLowerCase().includes(q));
    list.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      let cmp = 0;
      if (state.sortBy === "size") cmp = a.size - b.size;
      else if (state.sortBy === "mtime") cmp = a.mtime - b.mtime;
      else cmp = _fileNameCollator.compare(a.name || "", b.name || "");
      return state.sortAsc ? cmp : -cmp;
    });
    state.viewItems = list;
    // Prune selections hidden by active search filter
    if (state.selected.size > 0) {
      const visibleSet = new Set(list.map((x) => x.path));
      for (const p of Array.from(state.selected)) {
        if (!visibleSet.has(p)) state.selected.delete(p);
      }
    }

    $$(".sortable").forEach((th) => {
      const ind = th.querySelector(".sort-ind");
      if (ind) ind.textContent = th.dataset.sort === state.sortBy ? (state.sortAsc ? "▲" : "▼") : "";
    });
    renderFileViews();
  }

  function renderBreadcrumbs(path) {
    const box = $("#file-breadcrumbs");
    box.innerHTML = "";
    const parts = path === "/" ? [] : path.replace(/^\/+/, "").split("/");
    const addCrumb = (label, target) => {
      const btn = document.createElement("button");
      btn.className = "crumb-btn";
      btn.textContent = label;
      btn.onclick = () => loadFiles(target);
      box.appendChild(btn);
    };
    addCrumb("NAS", "/");
    let acc = "";
    for (const p of parts) {
      acc += "/" + p;
      const sep = document.createElement("span");
      sep.textContent = "/";
      sep.className = "crumb-sep";
      box.appendChild(sep);
      addCrumb(p, acc);
    }
    try { box.scrollLeft = box.scrollWidth; } catch {}
  }

  function isCutPath(p) {
    return state.clipboard.mode === "cut" && state.clipboard.paths.includes(p);
  }

  function handleSelectClick(idx, item, e) {
    if (e.shiftKey && state.lastSelectedIndex >= 0) {
      const start = Math.min(state.lastSelectedIndex, idx);
      const end = Math.max(state.lastSelectedIndex, idx);
      if (!e.ctrlKey && !e.metaKey) state.selected.clear();
      for (let i = start; i <= end; i++) {
        if (state.viewItems[i]) state.selected.add(state.viewItems[i].path);
      }
    } else if (e.ctrlKey || e.metaKey || state.selected.size > 0) {
      if (state.selected.has(item.path)) state.selected.delete(item.path);
      else state.selected.add(item.path);
      state.lastSelectedIndex = idx;
    } else {
      state.selected.clear();
      state.selected.add(item.path);
      state.lastSelectedIndex = idx;
    }
    updateSelectionVisuals();
  }

  function updateSelectionVisuals() {
    const allChecked = state.viewItems.length > 0 && state.viewItems.every((x) => state.selected.has(x.path));
    $("#check-all-files").checked = allChecked;

    $$("#file-list-body .file-row[data-path]").forEach((row) => {
      const p = row.dataset.path;
      const sel = state.selected.has(p);
      row.classList.toggle("selected", sel);
      row.classList.toggle("is-cut", isCutPath(p));
      const cb = row.querySelector(".row-check");
      if (cb) cb.checked = sel;
    });

    $$("#file-grid-wrap .fg-card[data-path]").forEach((card) => {
      const p = card.dataset.path;
      const sel = state.selected.has(p);
      card.classList.toggle("selected", sel);
      card.classList.toggle("is-cut", isCutPath(p));
      const cb = card.querySelector(".grid-check");
      if (cb) cb.checked = sel;
    });
    updateBars();
  }

  function updateBars() {
    const count = state.selected.size;
    $("#selection-bar").classList.toggle("hidden", count === 0);
    if (count > 0) {
      $("#selection-count").textContent = `已选 ${count} 项`;
      $("#act-rename").classList.toggle("hidden", count !== 1);
    }
    const clipCount = state.clipboard.paths.length;
    $("#clipboard-bar").classList.toggle("hidden", clipCount === 0);
    if (clipCount > 0) {
      const label = state.clipboard.mode === "cut" ? "已剪切" : "已复制";
      $("#clipboard-info").textContent = `${label} ${clipCount} 项`;
    }
  }

  function renderFileViews() {
    const isGrid = state.fileViewMode === "grid";
    $("#file-table-wrap").classList.toggle("hidden", isGrid);
    $("#file-grid-wrap").classList.toggle("hidden", !isGrid);
    $("#file-zoom-wrap").classList.toggle("hidden", !isGrid);
    $("#btn-view-mode").innerHTML = isGrid ? ICON_LIST : ICON_GRID;
    $("#btn-view-mode").title = isGrid ? "切换到列表视图" : "切换到网格视图";

    if (isGrid) renderFileGrid();
    else renderFileTable();
    updateSelectionVisuals();
  }

  function makeThumbNode(item, className, iconSize) {
    const wrap = document.createElement("div");
    wrap.className = className;
    if (item.category === "image" || item.category === "video") {
      const img = document.createElement("img");
      img.src = `/api/files/thumb?path=${encodeURIComponent(item.path)}&v=${item.mtime}`;
      img.loading = "lazy";
      img.decoding = "async";
      img.onerror = () => { img.remove(); wrap.innerHTML = svgFileIcon(item.category, iconSize); };
      wrap.appendChild(img);
      if (item.category === "video") {
        const badge = document.createElement("span");
        badge.className = "mini-play";
        badge.innerHTML = ICON_PLAY_SM;
        wrap.appendChild(badge);
      }
    } else {
      wrap.innerHTML = svgFileIcon(item.category, iconSize);
    }
    return wrap;
  }

  function renderFileTable() {
    const body = $("#file-list-body");
    body.innerHTML = "";
    if (!state.viewItems.length) {
      body.innerHTML = `<div class="empty-state">此目录为空，点击右上角上传文件或新建文件夹</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    state.viewItems.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "file-row";
      row.dataset.path = item.path;

      const checkBoxWrap = document.createElement("div");
      checkBoxWrap.className = "fr-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "row-check";
      cb.checked = state.selected.has(item.path);
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) state.selected.add(item.path);
        else state.selected.delete(item.path);
        state.lastSelectedIndex = idx;
        updateSelectionVisuals();
      };
      checkBoxWrap.appendChild(cb);

      const main = document.createElement("div");
      main.className = "fr-main";
      main.appendChild(makeThumbNode(item, "fr-thumb", 22));
      const text = document.createElement("div");
      text.className = "fr-text";
      text.innerHTML = `<div class="fr-name">${escapeHtml(item.name)}</div><div class="fr-mobile-sub">${item.is_dir ? "文件夹" : fmtBytes(item.size)} · ${fmtShortDate(item.mtime)}</div>`;
      main.appendChild(text);

      const sizeEl = document.createElement("div");
      sizeEl.className = "fr-size";
      sizeEl.textContent = item.is_dir ? "--" : fmtBytes(item.size);

      const timeEl = document.createElement("div");
      timeEl.className = "fr-time";
      timeEl.textContent = fmtTime(item.mtime);

      const opsEl = document.createElement("div");
      opsEl.className = "fr-ops";
      const btnMore = document.createElement("button");
      btnMore.className = "icon-btn";
      btnMore.innerHTML = ICON_MORE;
      btnMore.title = "更多操作";
      btnMore.onclick = (e) => {
        e.stopPropagation();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          updateSelectionVisuals();
        }
        const rect = btnMore.getBoundingClientRect();
        showContextMenu(rect.left - 140, rect.bottom + 4, item);
      };
      opsEl.appendChild(btnMore);

      row.append(checkBoxWrap, main, sizeEl, timeEl, opsEl);
      row.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || state.selected.size > 0) {
          handleSelectClick(idx, item, e);
        } else {
          openItem(item);
        }
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          state.lastSelectedIndex = idx;
          updateSelectionVisuals();
        }
        showContextMenu(e.clientX, e.clientY, item);
      };
      frag.appendChild(row);
    });
    body.appendChild(frag);
  }

  function renderFileGrid() {
    const grid = $("#file-grid-wrap");
    grid.innerHTML = "";
    if (!state.viewItems.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">此目录为空</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    state.viewItems.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "fg-card";
      card.dataset.path = item.path;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "grid-check";
      cb.checked = state.selected.has(item.path);
      cb.onclick = (e) => {
        e.stopPropagation();
        if (cb.checked) state.selected.add(item.path);
        else state.selected.delete(item.path);
        state.lastSelectedIndex = idx;
        updateSelectionVisuals();
      };

      const thumb = makeThumbNode(item, "fg-thumb", 34);
      const name = document.createElement("div");
      name.className = "fg-name";
      name.title = item.name;
      name.textContent = item.name;
      const meta = document.createElement("div");
      meta.className = "fg-meta";
      meta.textContent = item.is_dir ? "文件夹" : fmtBytes(item.size);

      card.append(cb, thumb, name, meta);
      card.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || state.selected.size > 0) {
          handleSelectClick(idx, item, e);
        } else {
          openItem(item);
        }
      };
      card.oncontextmenu = (e) => {
        e.preventDefault();
        if (!state.selected.has(item.path)) {
          state.selected.clear();
          state.selected.add(item.path);
          state.lastSelectedIndex = idx;
          updateSelectionVisuals();
        }
        showContextMenu(e.clientX, e.clientY, item);
      };
      frag.appendChild(card);
    });
    grid.appendChild(frag);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Clipboard & Batch Actions
  function setClipboard(mode, paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    state.clipboard = { mode, paths: list };
    state.selected.clear();
    updateSelectionVisuals();
    toast(mode === "cut" ? `已剪切 ${list.length} 项，前往目标目录粘贴` : `已复制 ${list.length} 项，前往目标目录粘贴`);
  }

  async function pasteClipboard(targetDir) {
    const dest = targetDir || state.currentDir;
    const { mode, paths } = state.clipboard;
    if (!mode || !paths.length) return;
    const endpoint = mode === "cut" ? "/api/files/move" : "/api/files/copy";
    toast(mode === "cut" ? "正在移动..." : "正在复制...");
    try {
      const res = await api(endpoint, { method: "POST", body: JSON.stringify({ paths, dest_dir: dest }) });
      if (mode === "cut") {
        state.clipboard = { mode: null, paths: [] };
        toast(`已移动 ${res.moved ?? paths.length} 项`);
      } else {
        toast(`已复制 ${res.copied ?? paths.length} 项`);
      }
      loadFiles(state.currentDir);
    } catch (e) { toast(`失败：${e.message}`); }
  }

  async function renameSingle(path) {
    const targetPath = path || Array.from(state.selected)[0];
    if (!targetPath) return;
    const oldName = targetPath.split("/").pop();
    const nn = prompt("输入新名称：", oldName);
    if (!nn || nn === oldName) return;
    try {
      await api("/api/files/rename", { method: "POST", body: JSON.stringify({ path: targetPath, new_name: nn }) });
      toast("重命名成功");
      loadFiles(state.currentDir);
    } catch (e) { toast(e.message); }
  }

  async function deleteSelected(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    const label = list.length === 1 ? `"${list[0].split("/").pop()}"` : `选中的 ${list.length} 个项目`;
    if (!confirm(`确定删除 ${label} 吗？`)) return;
    try {
      await api("/api/files/batch_delete", { method: "POST", body: JSON.stringify({ paths: list }) });
      if (state.clipboard.paths.length) {
        state.clipboard.paths = state.clipboard.paths.filter((p) => !list.includes(p));
        if (!state.clipboard.paths.length) state.clipboard.mode = null;
      }
      toast(`已删除 ${list.length} 项`);
      loadFiles(state.currentDir);
    } catch (e) { toast(`删除失败：${e.message}`); }
  }

  // Move / Copy Directory Modal
  async function openMoveModal(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    state.movePendingPaths = list;
    state.moveTargetDir = state.currentDir;
    $("#move-modal-title").textContent = `移动 / 复制 ${list.length} 项`;
    $("#move-target-preview").textContent = `目标：${state.moveTargetDir}`;
    const box = $("#move-dir-list");
    box.innerHTML = `<div class="empty-state">加载目录树...</div>`;
    $("#move-modal").classList.remove("hidden");

    try {
      const data = await api("/api/files/dirs");
      box.innerHTML = "";
      for (const d of data.dirs || ["/"]) {
        const btn = document.createElement("button");
        btn.className = `dir-pick ${d === state.moveTargetDir ? "active" : ""}`;
        const depth = d === "/" ? 0 : d.replace(/^\/+/, "").split("/").length;
        btn.style.paddingLeft = `${12 + depth * 16}px`;
        btn.innerHTML = `${svgFileIcon("dir", 18)}<span>${d === "/" ? "NAS 根目录 (/)" : escapeHtml(d)}</span>`;
        btn.onclick = () => {
          state.moveTargetDir = d;
          $("#move-target-preview").textContent = `目标：${d}`;
          $$("#move-dir-list .dir-pick").forEach((x) => x.classList.remove("active"));
          btn.classList.add("active");
        };
        box.appendChild(btn);
      }
    } catch (e) {
      box.innerHTML = `<div class="form-error" style="padding:16px;">${e.message}</div>`;
    }
  }

  function closeMoveModal() { $("#move-modal").classList.add("hidden"); }

  async function executeModalTransfer(mode) {
    const endpoint = mode === "move" ? "/api/files/move" : "/api/files/copy";
    closeMoveModal();
    toast(mode === "move" ? "正在移动..." : "正在复制...");
    try {
      await api(endpoint, { method: "POST", body: JSON.stringify({ paths: state.movePendingPaths, dest_dir: state.moveTargetDir }) });
      toast(mode === "move" ? `已移动到 ${state.moveTargetDir}` : `已复制到 ${state.moveTargetDir}`);
      loadFiles(state.currentDir);
    } catch (e) { toast(`操作失败：${e.message}`); }
  }

  // ===== 归档：解压 / 压缩 / 内容预览 =====
  const ARCHIVE_RE = /\.(tar\.gz|tar\.bz2|tar\.xz|tgz|tbz2|tbz|txz|tar|zip|cbz|7z|rar|gz|bz2|xz)$/i;
  const isArchiveName = (n) => ARCHIVE_RE.test(n || "");
  const ARCH_PWD_RE = /(密码|password|encrypt)/i;
  let archOverlay = null;

  function archProgressShow(label) {
    if (!archOverlay) {
      archOverlay = document.createElement("div");
      archOverlay.id = "arch-progress";
      archOverlay.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:9998;min-width:min(360px,90vw);max-width:92vw;padding:14px 16px;border-radius:16px;background:rgba(18,18,20,.94);border:1px solid rgba(212,180,131,.35);box-shadow:0 14px 44px rgba(0,0,0,.6);color:#f2efe9;font-size:13px;display:none";
      archOverlay.innerHTML = '<div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:9px"><span class="arch-label"></span><span class="arch-pct" style="color:#d4b483;flex:0 0 auto"></span></div><div style="height:6px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden"><div class="arch-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#d4b483,#f0d9ab);transition:width .25s"></div></div><div class="arch-sub" style="margin-top:7px;font-size:11px;color:#a9a49c"></div>';
      document.body.appendChild(archOverlay);
    }
    archOverlay.querySelector(".arch-label").textContent = label;
    archOverlay.querySelector(".arch-pct").textContent = "";
    archOverlay.querySelector(".arch-sub").textContent = "";
    archOverlay.querySelector(".arch-fill").style.width = "0%";
    archOverlay.style.display = "block";
  }

  function archProgressUpdate(pct, sub) {
    if (!archOverlay) return;
    const fill = archOverlay.querySelector(".arch-fill");
    if (pct != null) {
      fill.style.width = pct + "%";
      archOverlay.querySelector(".arch-pct").textContent = pct + "%";
    } else {
      archOverlay.querySelector(".arch-pct").textContent = "…";
    }
    if (sub) archOverlay.querySelector(".arch-sub").textContent = sub;
  }

  function archProgressHide() {
    if (archOverlay) archOverlay.style.display = "none";
  }

  async function pollArchiveJob(jobId, onDone) {
    for (let i = 0; i < 5000; i++) {
      let j = null;
      try {
        const r = await api("/api/files/archive/job", { method: "POST", body: JSON.stringify({ id: jobId }) });
        j = r.job;
      } catch (e) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!j) break;
      const byFile = j.total ? Math.round(((j.done || 0) / j.total) * 100) : null;
      const byByte = j.bytes_total ? Math.round(((j.bytes_done || 0) / j.bytes_total) * 100) : null;
      const pct = Math.min(99, Math.max(byByte || 0, byFile || 0)) || null;
      const subText = j.total
        ? `${j.done || 0} / ${j.total} 项 · ${fmtBytes(j.bytes_done || 0)}`
        : (j.message || "");
      archProgressUpdate(pct, subText);
      if (j.status === "done") { archProgressHide(); onDone(j, null); return; }
      if (j.status === "error") { archProgressHide(); onDone(j, j.error || j.message || "任务失败"); return; }
      await new Promise((r) => setTimeout(r, 700));
    }
    archProgressHide();
    toast("任务状态查询超时，请刷新列表确认结果");
  }

  async function startExtractJob(item, intoFolder, password, attempt = 0) {
    const parts = item.path.split("/");
    const dirOfItem = parts.slice(0, -1).join("/") || "/";
    const baseName = item.name.replace(ARCHIVE_RE, "");
    const destDir = intoFolder
      ? `${dirOfItem === "/" ? "" : dirOfItem}/${baseName || item.name}`
      : dirOfItem;
    const payload = { path: item.path, dest_dir: destDir };
    if (password) payload.password = password;
    const res = await api("/api/files/archive/extract", { method: "POST", body: JSON.stringify(payload) });
    pollArchiveJob(res.job_id, async (j, err) => {
      if (err && ARCH_PWD_RE.test(err) && attempt < 3) {
        const tip = attempt === 0
          ? `「${item.name}」已加密，请输入解压密码：`
          : `密码错误，请重新输入「${item.name}」的解压密码（第 ${attempt + 1}/3 次）：`;
        const pw = prompt(tip);
        if (pw) {
          archProgressShow(`正在解压 ${item.name}（带密码）…`);
          try { await startExtractJob(item, intoFolder, pw, attempt + 1); }
          catch (e) { archProgressHide(); toast(`解压失败：${e.message}`); }
          return;
        }
        toast("已取消（未提供密码）");
        return;
      }
      if (err) { toast(`解压失败：${err}`); return; }
      toast(`已解压到 ${res.dest_dir}`);
      loadFiles(state.currentDir);
    });
  }

  async function archiveExtract(item, intoFolder, presetPassword = "") {
    if (!item) return;
    archProgressShow(`正在解压 ${item.name}…`);
    try { await startExtractJob(item, intoFolder, presetPassword, 0); }
    catch (e) { archProgressHide(); toast(`解压失败：${e.message}`); }
  }

  function archiveCompress(paths) {
    const list = paths || Array.from(state.selected);
    if (!list.length) return;
    const cur = state.currentDir;
    const defBase = list.length === 1
      ? (list[0].split("/").pop() || "archive")
      : (cur === "/" ? "NAS打包" : cur.split("/").pop());

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.64);backdrop-filter:blur(8px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(440px,94vw);border-radius:18px;background:rgba(18,20,27,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.72);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:14px";
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:15.5px;font-weight:600;color:#f0d9ab">压缩为压缩包</div>
          <div style="font-size:12px;color:#a9a49c;margin-top:2px">已选择 ${list.length} 个项目 · 输出至 ${escapeHtml(cur)}</div>
        </div>
        <button type="button" class="arch-close icon-btn" title="关闭">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩包名称</label>
        <input type="text" class="input-field arch-name-inp" value="${escapeHtml(defBase)}.zip" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩格式</label>
          <select class="input-field arch-fmt-sel">
            <option value="zip" selected>ZIP（通用兼容）</option>
            <option value="7z">7Z（高压缩 / 可加密）</option>
            <option value="tar.gz">TAR.GZ（Linux 归档）</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="font-size:12px;color:rgba(245,242,235,.72)">压缩等级</label>
          <select class="input-field arch-lvl-sel">
            <option value="1">极速 (1)</option>
            <option value="6" selected>均衡 (6)</option>
            <option value="9">极限压缩 (9)</option>
          </select>
        </div>
      </div>
      <div class="arch-pwd-row hidden" style="display:flex;flex-direction:column;gap:6px">
        <label style="font-size:12px;color:rgba(245,242,235,.72)">加密密码（可选，7z AES-256 含文件名加密）</label>
        <input type="password" class="input-field arch-pwd-inp" placeholder="留空则不加密" autocomplete="new-password" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:2px">
        <button type="button" class="btn btn-sm btn-soft arch-cancel">取消</button>
        <button type="button" class="btn btn-sm btn-primary arch-submit">开始压缩</button>
      </div>`;

    const nameInp = panel.querySelector(".arch-name-inp");
    const fmtSel = panel.querySelector(".arch-fmt-sel");
    const lvlSel = panel.querySelector(".arch-lvl-sel");
    const pwdRow = panel.querySelector(".arch-pwd-row");
    const pwdInp = panel.querySelector(".arch-pwd-inp");

    const syncExt = () => {
      const fmt = fmtSel.value;
      pwdRow.classList.toggle("hidden", fmt !== "7z");
      const ext = fmt === "tar.gz" ? ".tar.gz" : (fmt === "7z" ? ".7z" : ".zip");
      const stripped = nameInp.value.trim().replace(/\.(tar\.gz|zip|7z)$/i, "") || defBase;
      nameInp.value = stripped + ext;
    };
    fmtSel.addEventListener("change", syncExt);

    const close = () => {
      document.removeEventListener("keydown", onEsc);
      box.remove();
    };
    const onEsc = (ev) => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", onEsc);
    panel.querySelector(".arch-close").onclick = close;
    panel.querySelector(".arch-cancel").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };

    panel.querySelector(".arch-submit").onclick = async () => {
      const name = nameInp.value.trim();
      if (!name) return toast("请输入压缩包名称");
      const fmt = fmtSel.value;
      const level = parseInt(lvlSel.value, 10) || 6;
      const password = fmt === "7z" ? pwdInp.value : "";
      close();
      archProgressShow(`正在压缩 ${name}…`);
      try {
        const res = await api("/api/files/archive/compress", {
          method: "POST",
          body: JSON.stringify({ paths: list, dest_dir: cur, name, format: fmt, password, level }),
        });
        pollArchiveJob(res.job_id, (j, err) => {
          if (err) { toast(`压缩失败：${err}`); return; }
          const r = j.result || {};
          toast(`已生成 ${res.name}${r.size ? " (" + fmtBytes(r.size) + ")" : ""}`);
          loadFiles(state.currentDir);
        });
      } catch (e) {
        archProgressHide();
        toast(`压缩失败：${e.message}`);
      }
    };

    box.appendChild(panel);
    document.body.appendChild(box);
    nameInp.focus();
    nameInp.select();
  }

  async function archivePreview(item, password = "", attempt = 0) {
    if (!item) return;
    let info;
    try {
      const payload = { path: item.path };
      if (password) payload.password = password;
      info = await api("/api/files/archive/list", { method: "POST", body: JSON.stringify(payload) });
    } catch (e) {
      if (ARCH_PWD_RE.test(e.message || "") && attempt < 3) {
        const tip = attempt === 0
          ? `「${item.name}」目录已加密，请输入密码查看内容：`
          : `密码错误，请重新输入「${item.name}」的密码（第 ${attempt + 1}/3 次）：`;
        const pw = prompt(tip);
        if (pw) return archivePreview(item, pw, attempt + 1);
        return;
      }
      toast(`读取失败：${e.message}`);
      return;
    }

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.62);backdrop-filter:blur(6px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(560px,96vw);max-height:84vh;display:flex;flex-direction:column;border-radius:18px;background:rgba(20,20,22,.97);border:1px solid rgba(212,180,131,.3);box-shadow:0 24px 70px rgba(0,0,0,.7);color:#f2efe9;overflow:hidden";
    const head = document.createElement("div");
    head.style.cssText = "padding:15px 18px;border-bottom:1px solid rgba(255,255,255,.08)";
    head.innerHTML = `<div style="font-size:15px;font-weight:600;color:#f0d9ab;word-break:break-all">${escapeHtml(info.name)}</div>`
      + `<div style="margin-top:6px;font-size:12px;color:#a9a49c">${escapeHtml((info.format || "").toUpperCase())} · ${info.total_entries} 个条目 · ${fmtBytes(info.total_bytes || 0)}${info.encrypted ? ' · <span style="color:#e0a86b">已加密</span>' : ""}</div>`;
    const list = document.createElement("div");
    list.style.cssText = "flex:1;overflow:auto;padding:8px 10px;font-size:12.5px";
    const entriesArr = info.entries || [];
    const rowsHtml = entriesArr.length
      ? entriesArr.map((e) =>
        `<div style="display:flex;gap:10px;padding:5px 8px;border-radius:6px;color:${e.dir ? "#d4b483" : "#e8e4dd"}">
           <span style="flex:1;word-break:break-all">${escapeHtml(e.name)}</span>
           <span style="flex:0 0 auto;color:#8d887f">${e.dir ? "" : fmtBytes(e.size || 0)}</span>
         </div>`).join("")
      : '<div style="padding:14px;color:#8d887f">（空归档）</div>';
    const moreHtml = info.total_entries > entriesArr.length
      ? `<div style="padding:8px;color:#8d887f">…仅显示前 ${entriesArr.length} 项（共 ${info.total_entries} 项）</div>`
      : "";
    list.innerHTML = rowsHtml + moreHtml;

    const foot = document.createElement("div");
    foot.style.cssText = "padding:12px 14px;border-top:1px solid rgba(255,255,255,.08);display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end";
    const mk = (label, primary) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = `padding:9px 14px;border-radius:10px;font-size:13px;cursor:pointer;border:1px solid ${primary ? "transparent" : "rgba(255,255,255,.16)"};background:${primary ? "linear-gradient(135deg,#d4b483,#f0d9ab)" : "transparent"};color:${primary ? "#1a1a1c" : "#e8e4dd"};font-weight:${primary ? "600" : "400"}`;
      foot.appendChild(b);
      return b;
    };
    const close = () => box.remove();
    mk("关闭").onclick = close;
    mk("解压到当前目录", true).onclick = () => { close(); archiveExtract(item, false, password); };
    mk("解压到同名文件夹").onclick = () => { close(); archiveExtract(item, true, password); };
    panel.appendChild(head); panel.appendChild(list); panel.appendChild(foot);
    box.appendChild(panel);
    box.onclick = (e) => { if (e.target === box) close(); };
    document.body.appendChild(box);
  }

  // Context Menu (Desktop) / Bottom Action Sheet (Mobile)
  function hideContextMenu() {
    $("#context-menu").classList.add("hidden");
    $("#ctx-backdrop").classList.add("hidden");
  }

  function showContextMenu(x, y, item) {
    const menu = $("#context-menu");
    menu.innerHTML = "";

    const selCount = state.selected.size;
    const hdr = document.createElement("div");
    hdr.className = "ctx-header";
    hdr.textContent = item ? (selCount > 1 ? `已选 ${selCount} 个项目` : item.name) : "当前目录操作";
    menu.appendChild(hdr);

    const addBtn = (label, shortcut, handler, isDanger = false) => {
      const b = document.createElement("button");
      b.className = `ctx-item ${isDanger ? "danger" : ""}`;
      b.innerHTML = `<span>${label}</span>${shortcut ? `<span class="ctx-kbd">${shortcut}</span>` : ""}`;
      b.onclick = () => { hideContextMenu(); handler(); };
      menu.appendChild(b);
    };
    const addSep = () => {
      const s = document.createElement("div");
      s.className = "ctx-sep";
      menu.appendChild(s);
    };

    if (item) {
      if (selCount === 1) {
        addBtn(item.is_dir ? "打开文件夹" : "打开 / 预览", "", () => openItem(item));
        if (!item.is_dir && /\.(epub|mobi|azw|azw3|prc|pdf|txt)$/i.test(item.name || "")) {
          addBtn("📖 用私人书房阅读", "", async () => {
            try {
              const ch = await window.__novanasLoadChunk?.("books");
              if (ch?.openBookByPath) await ch.openBookByPath(item.path);
            } catch (e) { toast(`打开阅读器失败：${e.message || e}`); }
          });
        }
        if (!item.is_dir) {
          addBtn("下载原文件", "", () => window.open(`/api/files/raw?path=${encodeURIComponent(item.path)}&download=1`, "_blank"));
        }
        if (selCount === 1 && !item.is_dir && isArchiveName(item.name)) {
          addBtn("查看压缩包内容", "", () => archivePreview(item));
          addBtn("解压到当前目录", "", () => archiveExtract(item, false));
          addBtn("解压到同名文件夹", "", () => archiveExtract(item, true));
        }
        addSep();
      }
      addBtn(selCount > 1 ? `复制 (${selCount}项)` : "复制", "Ctrl+C", () => setClipboard("copy"));
      addBtn(selCount > 1 ? `剪切 (${selCount}项)` : "剪切", "Ctrl+X", () => setClipboard("cut"));
      addBtn("移动到...", "", () => openMoveModal());
      if (state.clipboard.paths.length) {
        addBtn("粘贴到此目录", "Ctrl+V", () => pasteClipboard());
      }
      addSep();
      if (selCount === 1) addBtn("重命名", "F2", () => renameSingle(item.path));
      addBtn(selCount > 1 ? `压缩为压缩包 (${selCount}项)` : "压缩为压缩包", "", () => archiveCompress());
      addBtn(selCount > 1 ? `删除 (${selCount}项)` : "删除", "Del", () => deleteSelected(), true);
    } else {
      if (state.clipboard.paths.length) {
        addBtn(`粘贴 (${state.clipboard.paths.length}项)`, "Ctrl+V", () => pasteClipboard());
        addSep();
      }
      addBtn("新建文件夹", "", () => $("#btn-mkdir").click());
      addBtn("刷新列表", "", () => loadFiles(state.currentDir));
    }

    const isMobile = window.innerWidth <= 768;
    if (isMobile) $("#ctx-backdrop").classList.remove("hidden");
    menu.classList.remove("hidden");
    if (!isMobile) {
      const mw = menu.offsetWidth || 190;
      const mh = menu.offsetHeight || 220;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - mw - 10))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - mh - 10))}px`;
    }
  }

  const CHUNK_UPLOAD_THRESHOLD = 8 * 1024 * 1024; // 8 MB
  const CHUNK_UPLOAD_SIZE = 2 * 1024 * 1024; // 2 MB
  const CHUNK_MAX_RETRIES = 3;

  function _fmtTransferSpeed(bytesPerSec) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "-- MB/s";
    if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
    if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${Math.round(bytesPerSec)} B/s`;
  }

  function _sendChunkXhr(url, blob, onProgress, onXhr) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (onXhr) onXhr(xhr);
      xhr.open("POST", url);
      xhr.withCredentials = true;
      xhr.timeout = 60000;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) onProgress(ev.loaded);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let data = {};
          try { data = JSON.parse(xhr.responseText || "{}"); } catch (_) {}
          resolve(data);
        } else {
          let reason = "";
          try { reason = JSON.parse(xhr.responseText || "{}").error || ""; } catch (_) {}
          const err = new Error(reason || `HTTP ${xhr.status}`);
          err.status = xhr.status;
          reject(err);
        }
      };
      xhr.onabort = () => {
        const err = new Error("已取消上传");
        err.aborted = true;
        reject(err);
      };
      xhr.onerror = () => reject(new Error("网络中断"));
      xhr.ontimeout = () => reject(new Error("分片上传超时"));
      xhr.send(blob);
    });
  }

  async function uploadFileChunked(file, targetDir, pctEl, barEl, subLeftEl, subRightEl, gameFolder, ctrl) {
    const resumeKey = "nas-upload:" + JSON.stringify([targetDir || "/", gameFolder || "", file.name, file.size, file.lastModified]);
    let resumed;
    if (resumeKey) {
      try {
        const id = localStorage.getItem(resumeKey);
        if (id) {
          const status = await api(`/api/files/upload/status?upload_id=${encodeURIComponent(id)}`);
          if (status.filename === file.name && status.size === file.size && status.game_folder === gameFolder) resumed = status;
        }
      } catch {}
    }
    const initRes = resumed || await api("/api/files/upload/init", {
      method: "POST",
      body: JSON.stringify({
        dir: targetDir,
        game_folder: gameFolder,
        filename: file.name,
        size: file.size,
        chunk_size: CHUNK_UPLOAD_SIZE,
      }),
    });
    const uploadId = initRes.upload_id;
    const chunkSize = Number(initRes.chunk_size) || CHUNK_UPLOAD_SIZE;
    if (!uploadId) throw new Error("分片初始化失败");

    if (resumeKey) try { localStorage.setItem(resumeKey,uploadId); } catch {}
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const doneSet = new Set(Array.isArray(initRes.uploaded_chunks) ? initRes.uploaded_chunks : []);
    let committedBytes = 0;
    for (const idx of doneSet) {
      const s = idx * chunkSize;
      const e = Math.min(file.size, s + chunkSize);
      if (e > s) committedBytes += (e - s);
    }

    const startedAt = performance.now();
    const initialCommitted = committedBytes;
    const updateProgress = (extraLoaded, chunkIdx, note = "") => {
      const uploaded = Math.min(file.size, committedBytes + extraLoaded);
      const pct = Math.min(99, Math.round((uploaded / file.size) * 100));
      const elapsedSec = Math.max(0.15, (performance.now() - startedAt) / 1000);
      const bps = Math.max(0, (uploaded - initialCommitted) / elapsedSec);
      const speedStr = _fmtTransferSpeed(bps);
      pctEl.textContent = `${pct}% · ${speedStr}`;
      barEl.style.width = `${pct}%`;
      if (subLeftEl) {
        subLeftEl.textContent = note || `分片 ${Math.min(chunkIdx + 1, totalChunks)} / ${totalChunks}`;
      }
      if (subRightEl) {
        subRightEl.textContent = `${fmtBytes(uploaded)} / ${fmtBytes(file.size)}`;
      }
    };

    updateProgress(0, doneSet.size);

    for (let index = 0; index < totalChunks; index++) {
      if (ctrl?.aborted) {
        const ae = new Error("已取消上传");
        ae.aborted = true;
        throw ae;
      }
      if (doneSet.has(index)) continue;
      const start = index * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const slice = file.slice(start, end);
      const chunkUrl = `/api/files/upload/chunk?upload_id=${encodeURIComponent(uploadId)}&index=${index}`;

      let chunkUploaded = false;
      let lastErr = null;
      for (let attempt = 1; attempt <= CHUNK_MAX_RETRIES; attempt++) {
        if (ctrl?.aborted) {
          const ae = new Error("已取消上传");
          ae.aborted = true;
          throw ae;
        }
        try {
          if (attempt > 1) {
            updateProgress(0, index, `分片 ${index + 1}/${totalChunks} 重试中 (${attempt}/${CHUNK_MAX_RETRIES})…`);
          }
          await _sendChunkXhr(chunkUrl, slice, (loaded) => updateProgress(loaded, index), (xhr) => {
            if (ctrl) ctrl.xhr = xhr;
          });
          chunkUploaded = true;
          break;
        } catch (err) {
          lastErr = err;
          if (err && (err.aborted || (err.status && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429))) {
            throw err;
          }
          if (attempt < CHUNK_MAX_RETRIES) {
            await new Promise((r) => setTimeout(r, 600 * attempt));
          }
        }
      }
      if (!chunkUploaded) {
        throw lastErr || new Error(`分片 ${index + 1} 上传失败`);
      }
      committedBytes += (end - start);
      updateProgress(0, index);
    }

    pctEl.textContent = "99% · 合并中…";
    if (subLeftEl) subLeftEl.textContent = `全部 ${totalChunks} 分片已送达，正在合并文件…`;
    await api("/api/files/upload/complete", {
      method: "POST",
      body: JSON.stringify({ upload_id: uploadId, total_chunks: totalChunks }),
    });
    if (resumeKey) try { localStorage.removeItem(resumeKey); } catch {}
    const totalSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
    const avgSpeed = _fmtTransferSpeed(Math.max(0, file.size - initialCommitted) / totalSec);
    pctEl.textContent = `完成 · ${avgSpeed}`;
    barEl.style.width = "100%";
    if (subLeftEl) subLeftEl.textContent = `断点续传完成 (${totalChunks} 分片)`;
    if (subRightEl) subRightEl.textContent = fmtBytes(file.size);
  }

  function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const targetDir = state.currentDir;
    let failed = 0;
    const queue = $("#upload-queue");
    queue.classList.remove("hidden");
    if (!queue.querySelector(".upload-queue-head")) {
      const head = document.createElement("div");
      head.className = "upload-queue-head";
      head.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;font-size:12px;opacity:.82;";
      head.innerHTML = `<span>上传任务</span><button type="button" class="btn btn-xs btn-ghost upload-clear-done">清除已完成</button>`;
      head.querySelector(".upload-clear-done").onclick = () => {
        queue.querySelectorAll(".upload-item.is-done, .upload-item.is-aborted").forEach((el) => el.remove());
        if (!queue.querySelector(".upload-item")) queue.classList.add("hidden");
      };
      queue.prepend(head);
    }

    (async () => {
      for (const file of files) {
        const useChunked = file.size > CHUNK_UPLOAD_THRESHOLD;
        const ctrl = { aborted: false, xhr: null };
        const row = document.createElement("div");
        row.className = useChunked ? "upload-item upload-chunked" : "upload-item";
        if (useChunked) {
          row.innerHTML =
            `<div class="upload-row">` +
              `<span class="upload-name-wrap"><span class="upload-name-text">${escapeHtml(file.name)} (${fmtBytes(file.size)})</span><span class="upload-chunk-badge">分片续传</span></span>` +
              `<span class="up-right-ops" style="display:flex;align-items:center;gap:6px;"><span class="up-pct">0%</span><button type="button" class="btn btn-xs btn-ghost up-cancel-btn" title="取消上传">✕</button></span>` +
            `</div>` +
            `<div class="upload-track"><div class="upload-fill"></div></div>` +
            `<div class="upload-sub-meta"><span class="up-sub-left">初始化分片会话…</span><span class="up-sub-right">0 B / ${fmtBytes(file.size)}</span></div>`;
        } else {
          row.innerHTML = `<div class="upload-row"><span>${escapeHtml(file.name)} (${fmtBytes(file.size)})</span><span class="up-right-ops" style="display:flex;align-items:center;gap:6px;"><span class="up-pct">0%</span><button type="button" class="btn btn-xs btn-ghost up-cancel-btn" title="取消上传">✕</button></span></div><div class="upload-track"><div class="upload-fill"></div></div>`;
        }
        const cancelBtn = row.querySelector(".up-cancel-btn");
        if (cancelBtn) {
          cancelBtn.onclick = () => {
            ctrl.aborted = true;
            try { ctrl.xhr?.abort(); } catch {}
            cancelBtn.disabled = true;
          };
        }
        const headEl = queue.querySelector(".upload-queue-head");
        if (headEl && headEl.nextSibling) queue.insertBefore(row, headEl.nextSibling);
        else queue.appendChild(row);
        const pctEl = row.querySelector(".up-pct");
        const barEl = row.querySelector(".upload-fill");
        const subLeftEl = row.querySelector(".up-sub-left");
        const subRightEl = row.querySelector(".up-sub-right");

        try {
          if (useChunked) {
            await uploadFileChunked(file, targetDir, pctEl, barEl, subLeftEl, subRightEl, undefined, ctrl);
          } else {
            await new Promise((resolve, reject) => {
              const xhr = new XMLHttpRequest();
              ctrl.xhr = xhr;
              xhr.open("POST", `/api/files/upload?dir=${encodeURIComponent(targetDir)}&name=${encodeURIComponent(file.name)}`);
              xhr.withCredentials = true;
              xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                  const p = Math.round((ev.loaded / ev.total) * 100);
                  pctEl.textContent = `${p}%`;
                  barEl.style.width = `${p}%`;
                }
              };
              xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 300) {
                  pctEl.textContent = "完成";
                  barEl.style.width = "100%";
                  resolve();
                } else {
                  let reason;
                  try { reason = JSON.parse(xhr.responseText).error; } catch {}
                  reject(new Error(reason || `HTTP ${xhr.status}`));
                }
              };
              xhr.onabort = () => {
                const ae = new Error("已取消上传");
                ae.aborted = true;
                reject(ae);
              };
              xhr.onerror = () => reject(new Error("网络中断"));
              xhr.send(file);
            });
          }
          row.classList.add("is-done");
          if (cancelBtn) cancelBtn.remove();
        } catch (e) {
          failed++;
          if (e && e.aborted) {
            row.classList.add("is-aborted");
            pctEl.textContent = "已取消";
            barEl.style.background = "rgba(245,242,235,0.28)";
            if (subLeftEl) subLeftEl.textContent = "已取消上传";
          } else {
            pctEl.textContent = `失败：${e.message}`;
            barEl.style.background = "#f43f5e";
            if (subLeftEl) subLeftEl.textContent = `错误：${e.message}`;
          }
          if (cancelBtn) cancelBtn.remove();
        }
      }
      toast(failed ? `上传成功 ${files.length - failed} 个，失败 ${failed} 个` : "上传完成");
      if (state.currentDir === targetDir && failed < files.length) loadFiles(targetDir);
    })();
  }
