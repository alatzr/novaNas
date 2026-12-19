  /* ========================================================================
     Image Studio (图片工坊) — Paste / Drag / Batch / Edit / Compress / Convert / GIF / Tools
     ======================================================================== */
  const imgState = {
    inited: false,
    caps: null,
    queue: [],          // [{id, name, size, width, height, format, frames, is_video, duration, preview_url, raw_url, download_url, checked}]
    activeId: "",
    results: [],        // output items
    lastZip: null,
    tab: "edit",
    gifSub: "make",
    toolSub: "watermark",
    convFmt: "webp",
    // Interactive canvas edit state
    ctool: "view",      // view | crop | mosaic | blur
    cropRatio: 0,
    crop: null,         // {x,y,w,h} normalized 0..1
    mosaics: [],        // [{x,y,w,h,mode}] normalized 0..1
    rotate: 0,
    flipH: false,
    flipV: false,
    preset: "none",
    loadedImg: null,
    loadedId: "",
    dragging: null,
    nasDir: "/Photos",
    busy: false,
  };

  function imgActiveItem() {
    return imgState.queue.find((x) => x.id === imgState.activeId) || imgState.queue[0] || null;
  }

  function imgSelectedIds(includeVideo = false) {
    const picked = imgState.queue.filter((x) => x.checked && (includeVideo || !x.is_video));
    if (picked.length) return picked.map((x) => x.id);
    return imgState.queue.filter((x) => includeVideo || !x.is_video).map((x) => x.id);
  }

  function imgSetBusy(btn, busy, label) {
    imgState.busy = busy;
    if (!btn) return;
    if (busy) {
      btn.dataset.origText = btn.textContent;
      btn.disabled = true;
      btn.textContent = label || "处理中...";
    } else {
      btn.disabled = false;
      if (btn.dataset.origText) btn.textContent = btn.dataset.origText;
    }
  }

  async function imgUploadFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (!files.length) return;
    const prog = $("#img-upload-progress");
    if (prog) {
      prog.classList.remove("hidden");
      prog.textContent = `准备上传 ${files.length} 个文件...`;
    }
    let done = 0;
    let added = 0;
    const failedNames = [];
    let firstErr = "";
    const results = new Array(files.length).fill(null);
    const pool = 2; // Gentle concurrency for 15-20MB high-res photos on phone NAS
    let cursor = 0;

    async function uploadOne(file, fname) {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await fetch(`/api/imgstudio/upload?name=${encodeURIComponent(fname)}`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) throw new Error(data.error || `上传失败 (${resp.status})`);
          return Object.assign({ checked: true }, data.item);
        } catch (err) {
          lastErr = err;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
        }
      }
      throw lastErr || new Error("上传失败");
    }

    async function worker() {
      while (cursor < files.length) {
        const idx = cursor++;
        const file = files[idx];
        const fname = file.name || `paste_${Date.now()}_${idx}.png`;
        try {
          results[idx] = await uploadOne(file, fname);
          added++;
        } catch (err) {
          failedNames.push(fname);
          if (!firstErr) firstErr = err.message || String(err);
        } finally {
          done++;
          if (prog) prog.textContent = `上传中 ${done} / ${files.length}...`;
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(pool, files.length) }, () => worker()));
    for (const item of results) {
      if (!item) continue;
      imgState.queue.push(item);
      if (!imgState.activeId) imgState.activeId = item.id;
    }
    if (prog) prog.classList.add("hidden");
    renderImgQueue();
    imgSyncActiveToStage();
    if (added && !failedNames.length) toast(`已全部导入 ${added} 个文件`);
    else if (added && failedNames.length) toast(`已导入 ${added} 个，失败 ${failedNames.length} 个（${firstErr}）`);
    else if (failedNames.length) toast(`导入失败：${firstErr}`);
  }

  function renderImgQueue() {
    const sec = $("#img-queue-section");
    const grid = $("#img-queue-grid");
    const dz = $("#img-dropzone");
    const cnt = $("#img-queue-count");
    const logoSel = $("#img-wm-logo-sel");
    const vidHint = $("#img-vid-hint");
    if (!sec || !grid) return;

    const total = imgState.queue.length;
    sec.classList.toggle("hidden", total === 0);
    if (dz) dz.classList.toggle("compact", total > 0);
    if (cnt) {
      const selN = imgState.queue.filter((x) => x.checked).length;
      cnt.textContent = `队列 ${total} 项 · 已选 ${selN} 项`;
    }

    if (logoSel) {
      const imgs = imgState.queue.filter((x) => !x.is_video);
      logoSel.innerHTML = imgs.length
        ? imgs.map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join("")
        : `<option value="">请先上传 Logo 图片</option>`;
    }

    if (vidHint) {
      const vid = imgState.queue.find((x) => x.id === imgState.activeId && x.is_video) || imgState.queue.find((x) => x.is_video);
      vidHint.textContent = vid
        ? `当前视频：${vid.name}（${vid.width}×${vid.height}${vid.duration ? ` · ${vid.duration}s` : ""}）`
        : "请先上传或从 NAS 选取一段视频（MP4 / MOV / WebM，建议截取 15 秒以内以控制 GIF 体积）。";
    }

    grid.innerHTML = imgState.queue.map((item, idx) => {
      const isActive = item.id === imgState.activeId;
      const badge = item.is_video
        ? `视频 ${item.duration ? item.duration + "s" : ""}`
        : item.frames > 1
          ? `GIF ${item.frames}帧`
          : (item.format || "IMG");
      return `
        <div class="img-q-item ${isActive ? "active" : ""}" data-qid="${item.id}">
          <div class="img-q-thumb">
            <img src="${item.preview_url}" alt="${escapeHtml(item.name)}" loading="lazy" />
            <input type="checkbox" class="img-q-check" data-qchk="${item.id}" ${item.checked ? "checked" : ""} />
            <span class="img-q-idx">#${idx + 1}</span>
            <span class="img-q-badge">${escapeHtml(badge)}</span>
          </div>
          <div class="img-q-info">
            <div class="img-q-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
            <div class="img-q-meta">${item.width || "?"}×${item.height || "?"} · ${fmtBytes(item.size)}</div>
          </div>
          <div class="img-q-ops">
            <div>
              <button type="button" class="img-q-op" data-qmv="left" data-qid="${item.id}" title="前移">◀</button>
              <button type="button" class="img-q-op" data-qmv="right" data-qid="${item.id}" title="后移">▶</button>
            </div>
            <button type="button" class="img-q-op del" data-qdel="${item.id}" title="移除">✕</button>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll(".img-q-item").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("input,button")) return;
        imgState.activeId = card.dataset.qid;
        renderImgQueue();
        imgSyncActiveToStage();
      });
    });
    grid.querySelectorAll(".img-q-check").forEach((chk) => {
      chk.addEventListener("change", () => {
        const it = imgState.queue.find((x) => x.id === chk.dataset.qchk);
        if (it) it.checked = chk.checked;
        if (cnt) cnt.textContent = `队列 ${imgState.queue.length} 项 · 已选 ${imgState.queue.filter((x) => x.checked).length} 项`;
      });
    });
    grid.querySelectorAll("[data-qmv]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const i = imgState.queue.findIndex((x) => x.id === btn.dataset.qid);
        if (i < 0) return;
        const j = btn.dataset.qmv === "left" ? i - 1 : i + 1;
        if (j < 0 || j >= imgState.queue.length) return;
        const tmp = imgState.queue[i];
        imgState.queue[i] = imgState.queue[j];
        imgState.queue[j] = tmp;
        renderImgQueue();
      });
    });
    grid.querySelectorAll("[data-qdel]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.qdel;
        imgState.queue = imgState.queue.filter((x) => x.id !== id);
        if (imgState.activeId === id) imgState.activeId = imgState.queue[0]?.id || "";
        api("/api/imgstudio/process", { method: "POST", body: JSON.stringify({ action: "clear", ids: [id] }) }).catch(() => {});
        renderImgQueue();
        imgSyncActiveToStage();
      });
    });
  }

  /* ── Interactive Edit Canvas ── */
  function imgResetEditParams(keepImage = true) {
    imgState.crop = null;
    imgState.mosaics = [];
    imgState.rotate = 0;
    imgState.flipH = false;
    imgState.flipV = false;
    imgState.preset = "none";
    const setVal = (sel, v) => { const el = $(sel); if (el) el.value = v; };
    setVal("#img-ed-rot", 0);
    setVal("#img-ed-resize-mode", "keep");
    setVal("#img-ed-pct", 100);
    setVal("#img-ed-br", 100);
    setVal("#img-ed-co", 100);
    setVal("#img-ed-sa", 100);
    setVal("#img-ed-sh", 100);
    setVal("#img-ed-bl", 0);
    setVal("#img-ed-rad", 0);
    setVal("#img-ed-pad", 0);
    setVal("#img-ed-fmt", "keep");
    setVal("#img-ed-qual", 90);
    $$("#img-ed-presets .img-chip").forEach((b) => b.classList.toggle("active", b.dataset.preset === "none"));
    imgUpdateEditLabels();
    imgToggleResizeInputs();
    if (keepImage) imgRenderCanvas();
  }

  function imgUpdateEditLabels() {
    const pairs = [
      ["#img-ed-rot", "#img-ed-rot-val", "°"],
      ["#img-ed-pct", "#img-ed-pct-val", "%"],
      ["#img-ed-br", "#img-ed-br-val", "%"],
      ["#img-ed-co", "#img-ed-co-val", "%"],
      ["#img-ed-sa", "#img-ed-sa-val", "%"],
      ["#img-ed-sh", "#img-ed-sh-val", "%"],
      ["#img-ed-bl", "#img-ed-bl-val", ""],
      ["#img-ed-rad", "#img-ed-rad-val", "%"],
    ];
    for (const [inp, lbl, unit] of pairs) {
      const a = $(inp), b = $(lbl);
      if (a && b) b.textContent = a.value + unit;
    }
    $("#btn-img-undo-mask")?.classList.toggle("hidden", imgState.mosaics.length === 0);
    $("#btn-img-clear-crop")?.classList.toggle("hidden", !imgState.crop);
  }

  function imgToggleResizeInputs() {
    const mode = $("#img-ed-resize-mode")?.value || "keep";
    $("#img-ed-px-row")?.classList.toggle("hidden", mode !== "pixels");
    $("#img-ed-lock-wrap")?.classList.toggle("hidden", mode !== "pixels");
    $("#img-ed-pct-row")?.classList.toggle("hidden", mode !== "percent");
    $("#img-ed-max-row")?.classList.toggle("hidden", mode !== "max_side");
  }

  function imgSyncActiveToStage() {
    const item = imgActiveItem();
    const empty = $("#img-stage-empty");
    const wrap = $("#img-canvas-wrap");
    const info = $("#img-stage-info");
    if (!item || item.is_video) {
      imgState.loadedImg = null;
      imgState.loadedId = "";
      empty?.classList.remove("hidden");
      wrap?.classList.add("hidden");
      if (empty) empty.textContent = item?.is_video ? "当前选中为视频文件，请切换到「GIF 动图 → 视频转 GIF」处理" : "上传图片后将在此实时预览编辑效果";
      if (info) info.textContent = item ? `${item.name} · 视频` : "请先上传或选中一张图片";
      return;
    }
    if (info) info.textContent = `${item.name} · ${item.width}×${item.height} · ${fmtBytes(item.size)}`;
    if ($("#img-ed-w") && !$("#img-ed-w").value) $("#img-ed-w").value = item.width || "";
    if ($("#img-ed-h") && !$("#img-ed-h").value) $("#img-ed-h").value = item.height || "";

    if (imgState.loadedId === item.id && imgState.loadedImg) {
      empty?.classList.add("hidden");
      wrap?.classList.remove("hidden");
      imgRenderCanvas();
      return;
    }
    imgState.crop = null;
    imgState.mosaics = [];
    if ($("#img-ed-w")) $("#img-ed-w").value = item.width || "";
    if ($("#img-ed-h")) $("#img-ed-h").value = item.height || "";
    imgUpdateEditLabels();

    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => {
      imgState.loadedImg = im;
      imgState.loadedId = item.id;
      empty?.classList.add("hidden");
      wrap?.classList.remove("hidden");
      imgRenderCanvas();
    };
    im.src = item.raw_url;
  }

  function imgCanvasFilterString() {
    const br = (parseFloat($("#img-ed-br")?.value || "100") / 100).toFixed(2);
    const co = (parseFloat($("#img-ed-co")?.value || "100") / 100).toFixed(2);
    const sa = (parseFloat($("#img-ed-sa")?.value || "100") / 100).toFixed(2);
    const bl = parseFloat($("#img-ed-bl")?.value || "0");
    let f = `brightness(${br}) contrast(${co}) saturate(${sa})`;
    if (bl > 0) f += ` blur(${(bl * 0.6).toFixed(1)}px)`;
    if (imgState.preset === "bw") f += " grayscale(1)";
    else if (imgState.preset === "vintage") f += " sepia(0.65) contrast(1.08)";
    else if (imgState.preset === "warm") f += " sepia(0.22) saturate(1.18)";
    else if (imgState.preset === "cool") f += " hue-rotate(15deg) saturate(1.06)";
    else if (imgState.preset === "vivid") f += " saturate(1.38) contrast(1.12)";
    else if (imgState.preset === "invert") f += " invert(1)";
    return f;
  }

  function imgRenderCanvas() {
    const canvas = $("#img-edit-canvas");
    const im = imgState.loadedImg;
    if (!canvas || !im) return;
    const maxW = 780;
    const maxH = 500;
    const scale = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight);
    const cw = Math.max(20, Math.round(im.naturalWidth * scale));
    const ch = Math.max(20, Math.round(im.naturalHeight * scale));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);

    // Draw base image with live lighting/filter preview
    ctx.save();
    ctx.filter = imgCanvasFilterString();
    ctx.drawImage(im, 0, 0, cw, ch);
    ctx.restore();

    // Draw privacy mosaic/blur previews
    for (const m of imgState.mosaics) {
      const mx = Math.round(m.x * cw);
      const my = Math.round(m.y * ch);
      const mw = Math.max(4, Math.round(m.w * cw));
      const mh = Math.max(4, Math.round(m.h * ch));
      if (m.mode === "blur") {
        ctx.save();
        ctx.beginPath();
        ctx.rect(mx, my, mw, mh);
        ctx.clip();
        ctx.filter = "blur(8px)";
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      } else {
        const blk = Math.max(6, Math.round(Math.min(cw, ch) / 36));
        const off = document.createElement("canvas");
        off.width = Math.max(1, Math.round(mw / blk));
        off.height = Math.max(1, Math.round(mh / blk));
        const octx = off.getContext("2d");
        octx.drawImage(canvas, mx, my, mw, mh, 0, 0, off.width, off.height);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, 0, 0, off.width, off.height, mx, my, mw, mh);
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = "rgba(212, 180, 131, 0.7)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1);
      ctx.restore();
    }

    // Apply CSS transform & border-radius preview on canvas element itself when in view mode
    const rad = parseFloat($("#img-ed-rad")?.value || "0");
    canvas.style.borderRadius = rad > 0 ? `${rad}%` : "6px";
    const transforms = [];
    if (imgState.ctool === "view") {
      if (imgState.rotate) transforms.push(`rotate(${imgState.rotate}deg)`);
      if (imgState.flipH) transforms.push("scaleX(-1)");
      if (imgState.flipV) transforms.push("scaleY(-1)");
    }
    canvas.style.transform = transforms.join(" ");

    // Draw crop overlay
    if (imgState.crop && imgState.crop.w > 0.005 && imgState.crop.h > 0.005) {
      const cx = Math.round(imgState.crop.x * cw);
      const cy = Math.round(imgState.crop.y * ch);
      const bw = Math.round(imgState.crop.w * cw);
      const bh = Math.round(imgState.crop.h * ch);
      ctx.save();
      ctx.fillStyle = "rgba(7, 9, 14, 0.58)";
      ctx.fillRect(0, 0, cw, cy);
      ctx.fillRect(0, cy + bh, cw, ch - (cy + bh));
      ctx.fillRect(0, cy, cx, bh);
      ctx.fillRect(cx + bw, cy, cw - (cx + bw), bh);
      ctx.strokeStyle = "#d4b483";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + 1, cy + 1, Math.max(1, bw - 2), Math.max(1, bh - 2));
      // Rule of thirds lines
      ctx.strokeStyle = "rgba(245, 242, 235, 0.3)";
      ctx.lineWidth = 1;
      for (let k = 1; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(cx + (bw * k) / 3, cy);
        ctx.lineTo(cx + (bw * k) / 3, cy + bh);
        ctx.moveTo(cx, cy + (bh * k) / 3);
        ctx.lineTo(cx + bw, cy + (bh * k) / 3);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function imgCanvasNormPos(canvas, ev) {
    const r = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)));
    return { x, y };
  }

  /* ── Results Rendering & Before/After Compare ── */
  function renderImgResults(resData, summaryText = "") {
    const card = $("#img-results-card");
    const grid = $("#img-results-grid");
    const sumEl = $("#img-res-summary");
    const zipBtn = $("#btn-img-zip-dl");
    if (!card || !grid) return;

    const items = resData.items || [];
    imgState.results = items;
    imgState.lastZip = resData.zip || null;

    card.classList.toggle("hidden", items.length === 0 && !imgState.lastZip);
    if (sumEl) {
      if (summaryText) {
        sumEl.textContent = summaryText;
      } else if (resData.total_orig && resData.total_new != null) {
        sumEl.textContent = `已处理 ${items.length} 项 · 总体积 ${fmtBytes(resData.total_orig)} → ${fmtBytes(resData.total_new)}（节省 ${resData.total_saved_pct}%）`;
      } else {
        sumEl.textContent = `已生成 ${items.length} 个输出文件`;
      }
    }
    if (zipBtn) {
      if (imgState.lastZip) {
        zipBtn.href = imgState.lastZip.download_url;
        zipBtn.classList.remove("hidden");
      } else if (items.length > 1) {
        zipBtn.href = "#";
        zipBtn.classList.remove("hidden");
      } else {
        zipBtn.classList.add("hidden");
      }
    }

    grid.innerHTML = items.map((it) => {
      const isPdfOrZip = it.format === "PDF" || it.format === "ZIP" || /\.pdf$/i.test(it.name);
      const deltaHtml = (it.saved_pct != null && it.orig_size)
        ? `<span class="img-res-delta ${it.saved_pct < 0 ? "grow" : ""}">${it.saved_pct >= 0 ? `-${it.saved_pct}%` : `+${Math.abs(it.saved_pct)}%`}</span>`
        : "";
      const previewHtml = isPdfOrZip
        ? `<div style="font-size:13px;color:#e6cca0;font-weight:600;">${escapeHtml(it.format || "FILE")} · ${fmtBytes(it.size)}</div>`
        : `<img src="${it.preview_url}" alt="${escapeHtml(it.name)}" loading="lazy" />`;
      const canCompare = !!it.orig_id && !isPdfOrZip;
      return `
        <div class="img-res-item">
          <div class="img-res-preview" data-resprev="${it.id}">
            ${previewHtml}
            ${deltaHtml}
          </div>
          <div class="img-res-body">
            <div class="img-res-name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
            <div class="img-res-meta">
              ${it.width ? `${it.width}×${it.height} · ` : ""}${escapeHtml(it.format || "")} · ${fmtBytes(it.size)}${it.orig_size ? ` (原 ${fmtBytes(it.orig_size)})` : ""}${it.note ? ` · ${escapeHtml(it.note)}` : ""}
            </div>
            <div class="img-res-btns">
              ${canCompare ? `<button type="button" class="btn btn-xs btn-soft" data-rescmp="${it.id}">前后对比</button>` : ""}
              <a class="btn btn-xs btn-primary" href="${it.download_url}" download>下载</a>
              <button type="button" class="btn btn-xs btn-soft" data-ressave="${it.id}">存 NAS</button>
              ${!isPdfOrZip ? `<button type="button" class="btn btn-xs btn-soft" data-resrequeue="${it.id}">继续编辑</button>` : ""}
            </div>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll("[data-resprev],[data-rescmp]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.resprev || el.dataset.rescmp;
        const it = imgState.results.find((x) => x.id === id);
        if (it && !/\.pdf$|\.zip$/i.test(it.name)) openImgCompareModal(it);
      });
    });
    grid.querySelectorAll("[data-ressave]").forEach((btn) => {
      btn.addEventListener("click", () => imgSaveToNas([btn.dataset.ressave], btn));
    });
    grid.querySelectorAll("[data-resrequeue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = imgState.results.find((x) => x.id === btn.dataset.resrequeue);
        if (!it) return;
        if (!imgState.queue.some((q) => q.id === it.id)) {
          imgState.queue.push(Object.assign({ checked: true }, it));
        }
        imgState.activeId = it.id;
        renderImgQueue();
        imgSyncActiveToStage();
        imgSwitchTab("edit");
        toast("已加入编辑队列");
      });
    });

    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function openImgCompareModal(outItem) {
    const modal = $("#img-compare-modal");
    const stage = $("#img-cmp-stage");
    const single = $("#img-cmp-single");
    const orig = imgState.queue.find((x) => x.id === outItem.orig_id);
    if (!modal) return;
    $("#img-cmp-title").textContent = outItem.name;
    $("#img-cmp-dl").href = outItem.download_url;
    $("#img-cmp-meta").textContent = orig
      ? `原图 ${orig.width}×${orig.height} (${fmtBytes(orig.size)}) → 处理后 ${outItem.width}×${outItem.height} (${fmtBytes(outItem.size)})`
      : `${outItem.width}×${outItem.height} · ${fmtBytes(outItem.size)}`;

    if (orig && !orig.is_video && outItem.format !== "GIF") {
      stage.classList.remove("hidden");
      single.classList.add("hidden");
      $("#img-cmp-before").src = orig.raw_url;
      $("#img-cmp-after").src = outItem.raw_url;
      $("#img-cmp-tag-l").textContent = `原图 · ${fmtBytes(orig.size)}`;
      $("#img-cmp-tag-r").textContent = `处理后 · ${fmtBytes(outItem.size)}`;
      const sl = $("#img-cmp-slider");
      sl.value = 50;
      $("#img-cmp-before-clip").style.clipPath = "inset(0 50% 0 0)";
      $("#img-cmp-divider").style.left = "50%";
    } else {
      stage.classList.add("hidden");
      single.classList.remove("hidden");
      $("#img-cmp-single-img").src = outItem.raw_url;
    }
    modal.classList.remove("hidden");
  }

  async function imgSaveToNas(ids, btn) {
    const folder = ($("#img-save-folder")?.value || "/Photos/ImageStudio").trim() || "/Photos/ImageStudio";
    imgSetBusy(btn, true, "保存中...");
    try {
      const res = await api("/api/imgstudio/process", {
        method: "POST",
        body: JSON.stringify({ action: "save_nas", ids, options: { folder } }),
      });
      toast(`已保存 ${res.count} 个文件到 NAS：${res.folder}`);
    } catch (err) {
      toast(err.message);
    } finally {
      imgSetBusy(btn, false);
    }
  }

  /* ── NAS File Picker ── */
  async function loadImgNasDir(dir) {
    const list = $("#img-nas-list");
    const pathEl = $("#img-nas-path");
    imgState.nasDir = dir || "/";
    if (pathEl) pathEl.textContent = imgState.nasDir;
    if (list) list.innerHTML = `<div class="muted-text" style="padding:16px;">正在读取目录...</div>`;
    try {
      const data = await api(`/api/files?path=${encodeURIComponent(imgState.nasDir)}`);
      const items = (data.items || []).filter((it) => {
        if (it.is_dir) return true;
        return /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|ico|mp4|mov|webm|mkv)$/i.test(it.name);
      });
      if (!items.length) {
        list.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">该目录下暂无图片或视频</div>`;
        return;
      }
      list.innerHTML = items.map((it) => `
        <div class="img-nas-row" data-npath="${escapeHtml(it.path)}" data-ndir="${it.is_dir ? "1" : "0"}">
          <span class="img-nas-row-name">${it.is_dir ? "[目录] " : ""}${escapeHtml(it.name)}</span>
          <span class="img-nas-row-meta">${it.is_dir ? "打开 →" : fmtBytes(it.size || 0)}</span>
        </div>`).join("");
      list.querySelectorAll(".img-nas-row").forEach((row) => {
        row.addEventListener("click", async () => {
          if (row.dataset.ndir === "1") {
            loadImgNasDir(row.dataset.npath);
            return;
          }
          row.style.opacity = "0.5";
          try {
            const res = await api("/api/imgstudio/upload", {
              method: "POST",
              body: JSON.stringify({ nas_path: row.dataset.npath }),
            });
            const item = Object.assign({ checked: true }, res.item);
            imgState.queue.push(item);
            if (!imgState.activeId) imgState.activeId = item.id;
            renderImgQueue();
            imgSyncActiveToStage();
            toast(`已从 NAS 导入：${item.name}`);
          } catch (err) {
            toast(err.message);
          } finally {
            row.style.opacity = "1";
          }
        });
      });
    } catch (err) {
      if (list) list.innerHTML = `<div class="muted-text" style="padding:16px;">读取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  function imgSwitchTab(tab) {
    imgState.tab = tab;
    $$("#img-mode-tabs .img-tab").forEach((b) => b.classList.toggle("active", b.dataset.imgtab === tab));
    $$("#page-imgstudio .img-panel").forEach((p) => p.classList.toggle("active", p.id === `img-panel-${tab}`));
    if (tab === "edit") imgSyncActiveToStage();
    if (tab === "tools" && imgState.toolSub === "inspect") imgRunInspect();
  }

  async function imgRunInspect() {
    const item = imgActiveItem();
    const box = $("#img-inspect-body");
    if (!box) return;
    if (!item) {
      box.innerHTML = `<div class="muted-text" style="font-size:12.5px;padding:10px 0;">请先上传或选中一张图片</div>`;
      return;
    }
    box.innerHTML = `<div class="muted-text" style="font-size:12.5px;padding:10px 0;">正在解析元数据与色板...</div>`;
    try {
      const res = await api("/api/imgstudio/process", {
        method: "POST",
        body: JSON.stringify({ action: "inspect", ids: [item.id], options: {} }),
      });
      const palHtml = (res.palette || []).length
        ? `<div class="img-palette-row">${res.palette.map((c) => `
            <button type="button" class="img-swatch" data-copyhex="${c.hex}" title="点击复制 ${c.hex}">
              <span class="img-swatch-dot" style="background:${c.hex};"></span>
              <span>${c.hex.toUpperCase()}</span>
              <span class="muted-text">${c.pct}%</span>
            </button>`).join("")}</div>`
        : `<div class="muted-text" style="font-size:12px;">暂无色板数据</div>`;

      const exifEntries = Object.entries(res.exif || {});
      const exifHtml = exifEntries.length
        ? `<table class="img-exif-table">${exifEntries.slice(0, 28).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(typeof v === "object" ? JSON.stringify(v) : String(v))}</td></tr>`).join("")}</table>`
        : `<div class="muted-text" style="font-size:12px;">该图片无 EXIF 拍摄隐私信息（已纯净）</div>`;

      const b64Html = res.base64
        ? `<textarea id="img-b64-out" class="input-field img-b64-ta" readonly>${escapeHtml(res.base64)}</textarea>
           <button type="button" id="btn-img-copy-b64" class="btn btn-xs btn-soft" style="margin-top:8px;">复制 Base64 DataURL</button>`
        : `<div class="muted-text" style="font-size:12px;">${res.base64_truncated ? "图片大于 2MB，已跳过 Base64 预览（可先压缩后再转）" : "不支持 Base64 转换"}</div>`;

      box.innerHTML = `
        <div class="img-inspect-grid">
          <div class="img-inspect-box"><h4>主色调色板（点击色块复制 HEX）</h4>${palHtml}</div>
          <div class="img-inspect-box"><h4>Base64 编码</h4>${b64Html}</div>
          <div class="img-inspect-box" style="grid-column:1 / -1;"><h4>EXIF 元数据 (${exifEntries.length} 项)${res.gps ? " · 含 GPS 定位" : ""}</h4>${exifHtml}</div>
        </div>`;

      box.querySelectorAll("[data-copyhex]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(btn.dataset.copyhex); toast(`已复制颜色 ${btn.dataset.copyhex}`); }
          catch { toast(btn.dataset.copyhex); }
        });
      });
      $("#btn-img-copy-b64")?.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(res.base64); toast("已复制 Base64 DataURL"); }
        catch { toast("复制失败，请手动选中文本框复制"); }
      });
    } catch (err) {
      box.innerHTML = `<div class="muted-text" style="padding:10px 0;">解析失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function initImageStudio() {
    const firstInit = !imgState.inited;
    imgState.inited = true;
    if (!imgState.caps) {
      try {
        imgState.caps = await api("/api/imgstudio/caps");
        const b = $("#img-caps-badge");
        if (b && imgState.caps) {
          const tags = ["WebP"];
          if (imgState.caps.avif) tags.push("AVIF");
          if (imgState.caps.ffmpeg) tags.push("FFmpeg");
          b.textContent = tags.join(" · ");
        }
      } catch {}
    }
    if (!firstInit) {
      imgSyncActiveToStage();
      return;
    }

    // Upload triggers (button, dropzone, add more)
    const fileInp = $("#img-file-input");
    const openPicker = () => fileInp?.click();
    $("#btn-img-upload")?.addEventListener("click", openPicker);
    $("#btn-img-add-more")?.addEventListener("click", openPicker);
    $("#img-dropzone")?.addEventListener("click", openPicker);
    fileInp?.addEventListener("change", () => {
      if (fileInp.files?.length) imgUploadFiles(fileInp.files);
      fileInp.value = "";
    });

    // Global Drag & Drop when on Image Studio page
    let dragDepth = 0;
    const overlay = $("#img-drag-overlay");
    const dz = $("#img-dropzone");
    window.addEventListener("dragenter", (e) => {
      if (state.activePage !== "imgstudio") return;
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.remove("hidden");
      dz?.classList.add("drag-over");
    });
    window.addEventListener("dragover", (e) => {
      if (state.activePage !== "imgstudio") return;
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", () => {
      if (state.activePage !== "imgstudio") return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        overlay?.classList.add("hidden");
        dz?.classList.remove("drag-over");
      }
    });
    window.addEventListener("drop", (e) => {
      if (state.activePage !== "imgstudio") return;
      dragDepth = 0;
      overlay?.classList.add("hidden");
      dz?.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        imgUploadFiles(e.dataTransfer.files);
      }
    });

    // Global Ctrl+V / Cmd+V Paste Upload when on Image Studio page
    window.addEventListener("paste", (e) => {
      if (state.activePage !== "imgstudio") return;
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const dt = e.clipboardData;
      if (!dt) return;
      const pasted = [];
      for (const item of Array.from(dt.items || [])) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f && (f.type.startsWith("image/") || f.type.startsWith("video/"))) {
            const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
            const named = f.name && f.name !== "image.png" ? f : new File([f], `paste_${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}.${ext}`, { type: f.type });
            pasted.push(named);
          }
        }
      }
      if (pasted.length) {
        e.preventDefault();
        imgUploadFiles(pasted);
      }
    });

    // Queue top buttons
    $("#btn-img-clear-all")?.addEventListener("click", () => {
      imgState.queue = [];
      imgState.activeId = "";
      imgState.loadedImg = null;
      imgState.loadedId = "";
      api("/api/imgstudio/process", { method: "POST", body: JSON.stringify({ action: "clear", ids: [] }) }).catch(() => {});
      renderImgQueue();
      imgSyncActiveToStage();
      renderImgResults({ items: [] });
      toast("已清空队列与临时缓存");
    });
    $("#btn-img-select-all")?.addEventListener("click", () => {
      const allChecked = imgState.queue.every((x) => x.checked);
      imgState.queue.forEach((x) => { x.checked = !allChecked; });
      renderImgQueue();
    });

    // NAS Picker Modal
    $("#btn-img-nas-pick")?.addEventListener("click", () => {
      $("#img-nas-modal")?.classList.remove("hidden");
      loadImgNasDir(imgState.nasDir || "/Photos");
    });
    $("#btn-img-nas-close")?.addEventListener("click", () => $("#img-nas-modal")?.classList.add("hidden"));
    $("#img-nas-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "img-nas-modal") $("#img-nas-modal").classList.add("hidden");
    });
    $("#btn-img-nas-up")?.addEventListener("click", () => {
      const parts = (imgState.nasDir || "/").split("/").filter(Boolean);
      parts.pop();
      loadImgNasDir("/" + parts.join("/"));
    });
    $$("[data-nasdir]").forEach((b) => b.addEventListener("click", () => loadImgNasDir(b.dataset.nasdir)));

    // Compare Modal
    $("#btn-img-cmp-close")?.addEventListener("click", () => $("#img-compare-modal")?.classList.add("hidden"));
    $("#img-compare-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "img-compare-modal") $("#img-compare-modal").classList.add("hidden");
    });
    $("#img-cmp-slider")?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("#img-cmp-before-clip").style.clipPath = `inset(0 ${100 - v}% 0 0)`;
      $("#img-cmp-divider").style.left = `${v}%`;
    });

    // Main Mode Tabs
    $$("#img-mode-tabs .img-tab").forEach((b) => b.addEventListener("click", () => imgSwitchTab(b.dataset.imgtab)));

    // GIF & Tools Subtabs
    $$("#img-gif-subtabs .img-subtab").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.gifSub = b.dataset.gifsub;
        $$("#img-gif-subtabs .img-subtab").forEach((x) => x.classList.toggle("active", x === b));
        $$("#img-panel-gif .img-subpanel").forEach((p) => p.classList.toggle("active", p.id === `img-gif-sub-${imgState.gifSub}`));
      });
    });
    $$("#img-tool-subtabs .img-subtab").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.toolSub = b.dataset.toolsub;
        $$("#img-tool-subtabs .img-subtab").forEach((x) => x.classList.toggle("active", x === b));
        $$("#img-panel-tools .img-subpanel").forEach((p) => p.classList.toggle("active", p.id === `img-tool-sub-${imgState.toolSub}`));
        if (imgState.toolSub === "inspect") imgRunInspect();
      });
    });

    // Canvas Tool Mode & Pointer Dragging (Crop / Mosaic / Blur)
    $$("#img-canvas-tool .img-seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.ctool = b.dataset.ctool;
        $$("#img-canvas-tool .img-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
        $("#img-crop-ratios")?.classList.toggle("hidden", imgState.ctool !== "crop");
        const cv = $("#img-edit-canvas");
        if (cv) cv.style.cursor = imgState.ctool === "view" ? "default" : "crosshair";
        imgRenderCanvas();
      });
    });
    $$("#img-crop-ratios .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.cropRatio = parseFloat(b.dataset.ratio || "0") || 0;
        $$("#img-crop-ratios .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        if (imgState.cropRatio > 0 && imgState.loadedImg) {
          const iw = imgState.loadedImg.naturalWidth, ih = imgState.loadedImg.naturalHeight;
          const imgRatio = iw / ih;
          let w = 0.8, h = (w * imgRatio) / imgState.cropRatio;
          if (h > 0.85) { h = 0.85; w = (h * imgState.cropRatio) / imgRatio; }
          imgState.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
          imgUpdateEditLabels();
          imgRenderCanvas();
        }
      });
    });

    const cv = $("#img-edit-canvas");
    if (cv) {
      cv.addEventListener("pointerdown", (e) => {
        if (imgState.ctool === "view" || !imgState.loadedImg) return;
        e.preventDefault();
        cv.setPointerCapture(e.pointerId);
        const p = imgCanvasNormPos(cv, e);
        imgState.dragging = { startX: p.x, startY: p.y, tool: imgState.ctool };
        if (imgState.ctool === "crop") {
          imgState.crop = { x: p.x, y: p.y, w: 0.001, h: 0.001 };
        } else {
          imgState.mosaics.push({ x: p.x, y: p.y, w: 0.001, h: 0.001, mode: imgState.ctool === "blur" ? "blur" : "pixel" });
        }
      });
      cv.addEventListener("pointermove", (e) => {
        if (!imgState.dragging) return;
        const p = imgCanvasNormPos(cv, e);
        const { startX, startY, tool } = imgState.dragging;
        let x = Math.min(startX, p.x);
        let y = Math.min(startY, p.y);
        let w = Math.abs(p.x - startX);
        let h = Math.abs(p.y - startY);
        if (tool === "crop" && imgState.cropRatio > 0 && imgState.loadedImg) {
          const imgRatio = imgState.loadedImg.naturalWidth / imgState.loadedImg.naturalHeight;
          h = (w * imgRatio) / imgState.cropRatio;
          if (y + h > 1) { h = 1 - y; w = (h * imgState.cropRatio) / imgRatio; }
        }
        if (tool === "crop") {
          imgState.crop = { x, y, w, h };
        } else if (imgState.mosaics.length) {
          const last = imgState.mosaics[imgState.mosaics.length - 1];
          last.x = x; last.y = y; last.w = w; last.h = h;
        }
        imgRenderCanvas();
      });
      const endDrag = () => {
        if (!imgState.dragging) return;
        const tool = imgState.dragging.tool;
        imgState.dragging = null;
        if (tool === "crop" && imgState.crop && (imgState.crop.w < 0.015 || imgState.crop.h < 0.015)) {
          imgState.crop = null;
        }
        if (tool !== "crop" && imgState.mosaics.length) {
          const last = imgState.mosaics[imgState.mosaics.length - 1];
          if (last.w < 0.01 || last.h < 0.01) imgState.mosaics.pop();
        }
        imgUpdateEditLabels();
        imgRenderCanvas();
      };
      cv.addEventListener("pointerup", endDrag);
      cv.addEventListener("pointercancel", endDrag);
    }

    $("#btn-img-undo-mask")?.addEventListener("click", () => {
      imgState.mosaics.pop();
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-clear-crop")?.addEventListener("click", () => {
      imgState.crop = null;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });

    // Edit Controls Events
    $("#btn-img-rot-l")?.addEventListener("click", () => {
      imgState.rotate = (imgState.rotate + 270) % 360;
      $("#img-ed-rot").value = imgState.rotate;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-rot-r")?.addEventListener("click", () => {
      imgState.rotate = (imgState.rotate + 90) % 360;
      $("#img-ed-rot").value = imgState.rotate;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#btn-img-flip-h")?.addEventListener("click", () => { imgState.flipH = !imgState.flipH; imgRenderCanvas(); });
    $("#btn-img-flip-v")?.addEventListener("click", () => { imgState.flipV = !imgState.flipV; imgRenderCanvas(); });
    $("#img-ed-rot")?.addEventListener("input", (e) => {
      imgState.rotate = parseInt(e.target.value, 10) || 0;
      imgUpdateEditLabels();
      imgRenderCanvas();
    });
    $("#img-ed-resize-mode")?.addEventListener("change", imgToggleResizeInputs);
    $("#img-ed-w")?.addEventListener("input", () => {
      if (!$("#img-ed-lock")?.checked || !imgState.loadedImg) return;
      const w = parseInt($("#img-ed-w").value, 10);
      if (w > 0) $("#img-ed-h").value = Math.round(w * imgState.loadedImg.naturalHeight / imgState.loadedImg.naturalWidth);
    });
    $("#img-ed-h")?.addEventListener("input", () => {
      if (!$("#img-ed-lock")?.checked || !imgState.loadedImg) return;
      const h = parseInt($("#img-ed-h").value, 10);
      if (h > 0) $("#img-ed-w").value = Math.round(h * imgState.loadedImg.naturalWidth / imgState.loadedImg.naturalHeight);
    });
    $$("#img-ed-presets .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.preset = b.dataset.preset;
        $$("#img-ed-presets .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        imgRenderCanvas();
      });
    });
    ["#img-ed-pct", "#img-ed-br", "#img-ed-co", "#img-ed-sa", "#img-ed-sh", "#img-ed-bl", "#img-ed-rad"].forEach((sel) => {
      $(sel)?.addEventListener("input", () => { imgUpdateEditLabels(); imgRenderCanvas(); });
    });
    $("#btn-img-ed-reset")?.addEventListener("click", () => imgResetEditParams(true));

    $("#btn-img-ed-apply")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选择一张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "正在生成...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "edit",
            ids: [item.id],
            options: {
              crop: imgState.crop,
              mosaics: imgState.mosaics,
              rotate: imgState.rotate,
              flip_h: imgState.flipH,
              flip_v: imgState.flipV,
              resize_mode: $("#img-ed-resize-mode").value,
              width: parseInt($("#img-ed-w").value || "0", 10),
              height: parseInt($("#img-ed-h").value || "0", 10),
              percent: parseFloat($("#img-ed-pct").value || "100"),
              max_side: parseInt($("#img-ed-max").value || "0", 10),
              preset: imgState.preset,
              brightness: parseFloat($("#img-ed-br").value || "100") / 100,
              contrast: parseFloat($("#img-ed-co").value || "100") / 100,
              saturation: parseFloat($("#img-ed-sa").value || "100") / 100,
              sharpness: parseFloat($("#img-ed-sh").value || "100") / 100,
              blur: parseFloat($("#img-ed-bl").value || "0"),
              radius_pct: parseFloat($("#img-ed-rad").value || "0"),
              pad_px: parseInt($("#img-ed-pad").value || "0", 10),
              pad_color: $("#img-ed-pad-col").value,
              format: $("#img-ed-fmt").value,
              quality: parseInt($("#img-ed-qual").value || "90", 10),
            },
          }),
        });
        renderImgResults(res, "编辑完成，可点击「前后对比」查看细节");
        toast("图片编辑完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Compress Controls
    $("#img-cmp-q")?.addEventListener("input", (e) => { $("#img-cmp-q-val").textContent = e.target.value; });
    $$("#img-cmp-presets .img-chip").forEach((b) => {
      b.addEventListener("click", () => {
        $$("#img-cmp-presets .img-chip").forEach((x) => x.classList.toggle("active", x === b));
        const p = b.dataset.cmppreset;
        if (p === "tiny") { $("#img-cmp-q").value = 55; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "1280"; $("#img-cmp-fmt").value = "webp"; }
        else if (p === "balanced") { $("#img-cmp-q").value = 78; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "0"; $("#img-cmp-fmt").value = "keep"; }
        else if (p === "hq") { $("#img-cmp-q").value = 90; $("#img-cmp-kb").value = 0; $("#img-cmp-max").value = "0"; $("#img-cmp-fmt").value = "keep"; }
        else if (p === "social") { $("#img-cmp-q").value = 80; $("#img-cmp-kb").value = 300; $("#img-cmp-max").value = "1920"; $("#img-cmp-fmt").value = "jpeg"; }
        $("#img-cmp-q-val").textContent = $("#img-cmp-q").value;
      });
    });
    $("#btn-img-run-compress")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      const baseOpts = {
        quality: parseInt($("#img-cmp-q").value || "78", 10),
        target_kb: parseInt($("#img-cmp-kb").value || "0", 10),
        max_side: parseInt($("#img-cmp-max").value || "0", 10),
        format: $("#img-cmp-fmt").value,
        strip_exif: $("#img-cmp-strip").checked,
      };
      imgSetBusy(btn, true, `压缩中 0 / ${ids.length}...`);
      const stopWatching = watchMediaQueue(btn, () => btn.disabled);
      try {
        let finalRes;
        if (ids.length <= 4) {
          finalRes = await api("/api/imgstudio/process", {
            method: "POST",
            body: JSON.stringify({ action: "compress", ids, options: baseOpts }),
          });
        } else {
          const allItems = [];
          let totalOrig = 0;
          let totalNew = 0;
          const chunkSize = 4;
          for (let i = 0; i < ids.length; i += chunkSize) {
            const chunk = ids.slice(i, i + chunkSize);
            btn.textContent = `压缩中 ${Math.min(i, ids.length)} / ${ids.length}...`;
            const part = await api("/api/imgstudio/process", {
              method: "POST",
              body: JSON.stringify({ action: "compress", ids: chunk, options: { ...baseOpts, skip_zip: true } }),
            });
            if (Array.isArray(part.items)) allItems.push(...part.items);
            totalOrig += Number(part.total_orig || 0);
            totalNew += Number(part.total_new || 0);
            btn.textContent = `压缩中 ${Math.min(i + chunk.length, ids.length)} / ${ids.length}...`;
          }
          let zipInfo = null;
          if (allItems.length > 1) {
            btn.textContent = `打包 ZIP (${allItems.length}张)...`;
            try {
              const zres = await api("/api/imgstudio/process", {
                method: "POST",
                body: JSON.stringify({ action: "zip", ids: allItems.map((x) => x.id), options: { name: "compressed_images.zip" } }),
              });
              zipInfo = zres.zip || null;
            } catch (zerr) {
              toast(`ZIP 打包跳过（${zerr.message || "超时"}），可直接点击「全部存入 NAS」`);
            }
          }
          finalRes = {
            ok: true,
            items: allItems,
            total_orig: totalOrig,
            total_new: totalNew,
            total_saved_pct: totalOrig > 0 ? Math.round((1 - totalNew / totalOrig) * 1000) / 10 : 0,
            zip: zipInfo,
          };
        }
        renderImgResults(finalRes);
        $("#img-results-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
        toast(`批量压缩完成（${finalRes.items?.length || 0} 张），共节省 ${finalRes.total_saved_pct}%`);
      } catch (err) {
        toast(err.message);
      } finally {
        stopWatching();
        imgSetBusy(btn, false);
      }
    });

    // Convert Controls
    $("#img-conv-q")?.addEventListener("input", (e) => { $("#img-conv-q-val").textContent = e.target.value; });
    $$("#img-conv-formats .img-fmt-tile").forEach((b) => {
      b.addEventListener("click", () => {
        imgState.convFmt = b.dataset.fmt;
        $$("#img-conv-formats .img-fmt-tile").forEach((x) => x.classList.toggle("active", x === b));
      });
    });
    $$("[data-convbg]").forEach((b) => b.addEventListener("click", () => { $("#img-conv-bg").value = b.dataset.convbg; }));
    $("#btn-img-run-convert")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, `转换中 (${ids.length}张)...`);
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "convert",
            ids,
            options: {
              format: imgState.convFmt,
              quality: parseInt($("#img-conv-q").value || "88", 10),
              max_side: parseInt($("#img-conv-max").value || "0", 10),
              bg_color: $("#img-conv-bg").value,
              strip_exif: $("#img-conv-strip").checked,
            },
          }),
        });
        renderImgResults(res, `格式转换完成（目标：${imgState.convFmt.toUpperCase()}）`);
        toast("批量转换完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // GIF Controls
    $("#img-gif-delay")?.addEventListener("input", (e) => {
      const ms = parseInt(e.target.value, 10) || 350;
      $("#img-gif-delay-val").textContent = ms;
      $("#img-gif-fps-est").textContent = (1000 / ms).toFixed(1);
    });
    $("#img-vgif-fps")?.addEventListener("input", (e) => { $("#img-vgif-fps-val").textContent = e.target.value; });

    $("#btn-img-run-gif-make")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (ids.length < 2) return toast("制作 GIF 至少需要 2 张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "合成 GIF 中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "gif_make",
            ids,
            options: {
              delay_ms: parseInt($("#img-gif-delay").value || "350", 10),
              width: parseInt($("#img-gif-w").value || "480", 10),
              fit: $("#img-gif-fit").value,
              loop: parseInt($("#img-gif-loop").value || "0", 10),
              pingpong: $("#img-gif-pingpong").checked,
              reverse: $("#img-gif-reverse").checked,
              engine: $("#img-gif-ffmpeg").checked ? "ffmpeg" : "pillow",
            },
          }),
        });
        renderImgResults(res, "GIF 动图合成完成");
        toast("GIF 动图合成成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-vgif")?.addEventListener("click", async (e) => {
      const vid = imgState.queue.find((x) => x.id === imgState.activeId && x.is_video) || imgState.queue.find((x) => x.is_video);
      if (!vid) return toast("请先上传或从 NAS 选取视频文件");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "FFmpeg 转换中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "video_to_gif",
            ids: [vid.id],
            options: {
              start_sec: parseFloat($("#img-vgif-start").value || "0"),
              duration_sec: parseFloat($("#img-vgif-dur").value || "5"),
              fps: parseInt($("#img-vgif-fps").value || "12", 10),
              width: parseInt($("#img-vgif-w").value || "480", 10),
              speed: parseFloat($("#img-vgif-spd").value || "1"),
            },
          }),
        });
        renderImgResults(res, "视频转 GIF 完成");
        toast("视频转 GIF 成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-gif-split")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张 GIF 动图");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "拆帧中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "gif_split", ids: [item.id], options: { format: "png" } }),
        });
        renderImgResults(res, `已拆出 ${res.frame_count} 帧 PNG，支持一键 ZIP 打包下载`);
        toast(`拆帧完成，共 ${res.frame_count} 帧`);
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    $("#btn-img-run-gif-opt")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张 GIF 动图");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "优化中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "gif_optimize",
            ids: [item.id],
            options: {
              width: parseInt($("#img-gopt-w").value || "0", 10),
              speed: parseFloat($("#img-gopt-spd").value || "1"),
              frame_step: parseInt($("#img-gopt-step").value || "1", 10),
              colors: parseInt($("#img-gopt-colors").value || "128", 10),
            },
          }),
        });
        renderImgResults(res, "GIF 优化压缩完成");
        toast("GIF 优化完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Watermark Controls
    $("#img-wm-type")?.addEventListener("change", (e) => {
      const isLogo = e.target.value === "logo";
      $("#img-wm-text-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-size-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-color-wrap")?.classList.toggle("hidden", isLogo);
      $("#img-wm-logo-wrap")?.classList.toggle("hidden", !isLogo);
    });
    $("#img-wm-op")?.addEventListener("input", (e) => { $("#img-wm-op-val").textContent = e.target.value; });
    $$("[data-wmcol]").forEach((b) => b.addEventListener("click", () => { $("#img-wm-color").value = b.dataset.wmcol; }));

    $("#btn-img-run-wm")?.addEventListener("click", async (e) => {
      const wmType = $("#img-wm-type").value;
      const logoId = $("#img-wm-logo-sel")?.value || "";
      let ids = imgSelectedIds(false);
      if (wmType === "logo") ids = ids.filter((x) => x !== logoId);
      if (!ids.length) return toast("请先上传至少一张目标图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "添加水印中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "watermark",
            ids,
            options: {
              type: wmType,
              text: $("#img-wm-text").value,
              logo_id: logoId,
              position: $("#img-wm-pos").value,
              opacity: parseInt($("#img-wm-op").value || "45", 10),
              font_size: parseInt($("#img-wm-size").value || "0", 10),
              color: $("#img-wm-color").value,
            },
          }),
        });
        renderImgResults(res, `已为 ${res.items.length} 张图片添加水印`);
        toast("批量水印完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Stitch Controls
    $("#btn-img-run-stitch")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (ids.length < 2) return toast("拼图至少需要 2 张图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "拼接中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "stitch",
            ids,
            options: {
              layout: $("#img-st-layout").value,
              cols: parseInt($("#img-st-cols").value || "3", 10),
              gap: parseInt($("#img-st-gap").value || "12", 10),
              radius_pct: parseFloat($("#img-st-rad").value || "0"),
              bg_color: $("#img-st-bg").value,
              max_width: parseInt($("#img-st-maxw").value || "1440", 10),
            },
          }),
        });
        renderImgResults(res, "拼图生成完成");
        toast("拼图生成成功");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Nine-Grid Split Controls
    $("#btn-img-run-grid")?.addEventListener("click", async (e) => {
      const item = imgActiveItem();
      if (!item || item.is_video) return toast("请先选中一张图片");
      const tpl = ($("#img-grid-tpl").value || "3x3").split("x");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "切图中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({
            action: "nine_grid",
            ids: [item.id],
            options: {
              rows: parseInt(tpl[0], 10) || 3,
              cols: parseInt(tpl[1], 10) || 3,
              square: $("#img-grid-sq").checked,
            },
          }),
        });
        renderImgResults(res, `切图完成，共 ${res.items.length} 张格子图`);
        toast("切图完成");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Inspect & EXIF Strip
    $("#btn-img-run-inspect")?.addEventListener("click", imgRunInspect);
    $("#btn-img-strip-exif")?.addEventListener("click", async (e) => {
      const ids = imgSelectedIds(false);
      if (!ids.length) return toast("请先上传图片");
      const btn = e.currentTarget;
      imgSetBusy(btn, true, "清除中...");
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "strip_exif", ids, options: {} }),
        });
        renderImgResults(res, `已批量抹除 ${res.items.length} 张图片的 EXIF / GPS 元数据`);
        toast("EXIF 隐私信息已抹除");
      } catch (err) {
        toast(err.message);
      } finally {
        imgSetBusy(btn, false);
      }
    });

    // Results Bar Actions
    $("#btn-img-save-all-nas")?.addEventListener("click", (e) => {
      const ids = imgState.results.map((x) => x.id);
      if (!ids.length) return;
      imgSaveToNas(ids, e.currentTarget);
    });
    $("#btn-img-zip-dl")?.addEventListener("click", async (e) => {
      if (imgState.lastZip) return;
      e.preventDefault();
      const ids = imgState.results.map((x) => x.id);
      if (!ids.length) return;
      try {
        const res = await api("/api/imgstudio/process", {
          method: "POST",
          body: JSON.stringify({ action: "zip", ids, options: {} }),
        });
        if (res.zip?.download_url) {
          imgState.lastZip = res.zip;
          location.href = res.zip.download_url;
        }
      } catch (err) {
        toast(err.message);
      }
    });
    $("#btn-img-clear-res")?.addEventListener("click", () => renderImgResults({ items: [] }));
  }
