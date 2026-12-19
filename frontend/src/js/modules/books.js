  // =========================================================================
  // NovaNAS 私人书房 (E-Book Studio) — EPUB / PDF / MOBI / TXT Flagship Reader
  // =========================================================================
  const BK_FONT_STACKS = {
    kai: '"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "STKaiti", "KaiTi", serif',
    zhuque: '"Zhuque Fangsong (technical preview)", "Zhuque Fangsong", "STFangsong", "FangSong", serif',
    fzkai: '"FZKai-NAS", "FZKai-Z03S", "FZKai-Z03", "方正楷体简体", "方正楷体_GBK", "TW-Kai", "Kaiti SC", "STKaiti", "KaiTi", serif',
    xingkai: '"FZXingkai-NAS", "Liyu Shoushu R", "STXingkai", "华文行楷", "FZShuti", cursive, serif',
  };
  const BK_WEBFONT_URLS = {
    kai: "https://fontsapi.zeoseven.com/292/main/result.css?v=2",
    zhuque: "https://fontsapi.zeoseven.com/7/main/result.css?v=2",
    fzkai: "https://fontsapi.zeoseven.com/36/main/result.css?v=2",
    xingkai: "https://fontsapi.zeoseven.com/2271/main/result.css?v=2",
  };
  const _loadedBookFonts = new Set();
  function ensureBookFontLoaded(fontKey) {
    const k = BK_WEBFONT_URLS[fontKey] ? fontKey : "kai";
    if (_loadedBookFonts.has(k)) return;
    _loadedBookFonts.add(k);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.referrerPolicy = "no-referrer";
    link.crossOrigin = "anonymous";
    link.href = BK_WEBFONT_URLS[k];
    link.onload = () => {
      if (bkState.open && bkState.prefs.reading_mode === "paginated") {
        (document.fonts?.ready || Promise.resolve()).then(() => {
          if (bkState.open && bkState.prefs.reading_mode === "paginated") {
            recalcPaginatedLayout(bkState.paginatedPage);
          }
        });
      }
    };
    document.head.appendChild(link);
  }
  const PDFJS_LOCAL = "/static/vendor/pdf.min.js?v=3.11.174";
  const PDFJS_WORKER_LOCAL = "/static/vendor/pdf.worker.min.js?v=3.11.174";

  const bkState = {
    library: [],
    categories: [],
    category: "all", // all | uncategorized | <custom category name>
    selectMode: false,
    selectedIds: new Set(),
    filter: "all",
    query: "",
    sort: "recent",
    listView: false,
    prefs: {
      theme: "obsidian",
      font_family: "kai",
      font_size: 19,
      line_height: 1.88,
      page_width: 780,
      para_spacing: 14,
      reading_mode: "scroll",
      brightness: 100,
      indent: true,
      pdf_night: true,
      tts_rate: 1.15,
    },
    open: false,
    book: null,
    toc: [],
    tocFilter: "",
    tocReverse: false,
    chapter: 0,
    chapterTotal: 1,
    chapterTitle: "",
    chapterCharCount: 0,
    chapterReqSeq: 0,
    chapterCache: new Map(), // `${bookId}:${idx}` -> chapter response
    batchInFlight: new Set(),
    paginatedPage: 0,
    paginatedTotal: 1,
    paginatedStride: 0,
    fnJumpAnchor: "",
    // PDF state
    pdfDoc: null,
    pdfPage: 1,
    pdfTotal: 1,
    pdfZoomMode: "fit-width", // fit-width | fit-page | custom
    pdfScale: 1.0,
    pdfRendering: false,
    pdfPendingPage: null,
    // Reading session timer & progress debounce
    readTickTimer: null,
    pendingReadSec: 0,
    saveProgTimer: null,
    // Selection & TTS
    selText: "",
    ttsActive: false,
    ttsPaused: false,
    ttsChunks: [],
    ttsIdx: 0,
  };

  function _hashPalette(str) {
    let h = 0;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h) % 6;
  }

  function _fmtReadDuration(sec) {
    const s = Math.max(0, Number(sec || 0));
    if (s < 60) return s > 0 ? "不足 1 分钟" : "未开始";
    const mins = Math.round(s / 60);
    if (mins < 60) return `已读 ${mins} 分钟`;
    const h = (mins / 60).toFixed(1).replace(/\.0$/, "");
    return `已读 ${h} 小时`;
  }

  function _coverHtml(b) {
    if (b.has_cover && b.cover_url) {
      return `<img class="book-cover-img" src="${esc(b.cover_url)}" alt="${esc(b.title)}" loading="lazy" />`;
    }
    const pal = _hashPalette(b.id || b.title);
    const fmt = (b.format || "book").toUpperCase();
    return `
      <div class="book-typo-cover pal-${pal}">
        <span class="book-typo-kicker">NOVANAS · ${esc(fmt)}</span>
        <div class="book-typo-title">${esc(b.title || b.filename)}</div>
        <div class="book-typo-author">${esc(b.author || fmtBytes(b.size || 0))}</div>
      </div>`;
  }

  const _bookTitleCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
  function _getFilteredBooks() {
    const all = bkState.library || [];
    const q = (bkState.query || "").trim().toLowerCase();
    let list = all.filter((b) => {
      const shelf = String(b.shelf || "").trim();
      if (bkState.category === "uncategorized" && shelf) return false;
      if (bkState.category !== "all" && bkState.category !== "uncategorized" && shelf !== bkState.category) return false;
      if (bkState.filter === "reading" && b.status !== "reading") return false;
      if (bkState.filter === "favorite" && !b.favorite) return false;
      if (q) {
        const hay = `${b.title || ""} ${b.author || ""} ${b.filename || ""} ${shelf}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (bkState.sort === "added") {
      list = [...list].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    } else if (bkState.sort === "title") {
      list = [...list].sort((a, b) => _bookTitleCollator.compare(a.title || "", b.title || ""));
    } else {
      list = [...list].sort((a, b) => ((b.progress?.updated_at || 0) - (a.progress?.updated_at || 0)) || ((b.mtime || 0) - (a.mtime || 0)));
    }
    return list;
  }

  function renderCategoryBar() {
    const pillsEl = $("#books-cat-pills");
    const batchBar = $("#books-batch-bar");
    const batchTargets = $("#books-batch-targets");
    const batchCnt = $("#books-batch-count");
    const renBtn = $("#btn-books-cat-rename");
    const delBtn = $("#btn-books-cat-del");
    const selBtn = $("#btn-books-select-mode");
    const all = bkState.library || [];

    // Merge declared categories + any book shelves not yet listed
    const cats = [...(bkState.categories || [])];
    all.forEach((b) => {
      const s = String(b.shelf || "").trim();
      if (s && !cats.includes(s)) cats.push(s);
    });
    bkState.categories = cats;
    if (bkState.category !== "all" && bkState.category !== "uncategorized" && !cats.includes(bkState.category)) {
      bkState.category = "all";
    }

    const uncatCnt = all.filter((b) => !String(b.shelf || "").trim()).length;
    const countOf = (c) => all.filter((b) => String(b.shelf || "").trim() === c).length;

    if (pillsEl) {
      const items = [
        { key: "all", label: "全部", cnt: all.length },
        { key: "uncategorized", label: "未分类", cnt: uncatCnt },
        ...cats.map((c) => ({ key: c, label: c, cnt: countOf(c) })),
      ];
      pillsEl.innerHTML = items.map((it) => `
        <button type="button" class="books-cat-pill ${bkState.category === it.key ? "active" : ""}" data-bcat="${esc(it.key)}">
          <span>${esc(it.label)}</span>
          <span class="cat-cnt">${it.cnt}</span>
        </button>`).join("");
      pillsEl.querySelectorAll(".books-cat-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          bkState.category = btn.dataset.bcat || "all";
          renderBookshelf();
        });
      });
    }

    const isCustom = bkState.category !== "all" && bkState.category !== "uncategorized";
    renBtn?.classList.toggle("hidden", !isCustom);
    delBtn?.classList.toggle("hidden", !isCustom);
    if (selBtn) {
      selBtn.classList.toggle("active", bkState.selectMode);
      const lbl = $("#books-select-lbl");
      if (lbl) lbl.textContent = bkState.selectMode ? "退出整理" : "整理分类";
    }

    if (batchBar) {
      batchBar.classList.toggle("hidden", !bkState.selectMode);
      if (batchCnt) batchCnt.textContent = `已选 ${bkState.selectedIds.size} 本`;
      if (batchTargets && bkState.selectMode) {
        const targets = [
          { val: "", label: "未分类" },
          ...cats.map((c) => ({ val: c, label: c })),
        ];
        batchTargets.innerHTML = targets.map((t) =>
          `<button type="button" class="books-batch-target" data-bmove="${esc(t.val)}">${esc(t.label)}</button>`
        ).join("") + `<button type="button" class="books-batch-target is-new" data-bmove="__new__">＋ 新建并移入</button>`;
        batchTargets.querySelectorAll(".books-batch-target").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const ids = Array.from(bkState.selectedIds);
            if (!ids.length) {
              toast("请先点选至少一本书籍");
              return;
            }
            let targetCat = btn.dataset.bmove || "";
            if (targetCat === "__new__") {
              const created = window.prompt("输入新分类名称：", "");
              if (!created || !created.trim()) return;
              targetCat = created.trim();
            }
            await assignBooksToCategory(ids, targetCat);
          });
        });
      }
    }
  }

  async function createBookCategory() {
    const raw = window.prompt("新建书架分类名称：", "");
    if (!raw || !raw.trim()) return;
    const name = raw.trim();
    try {
      const res = await api("/api/books/category", {
        method: "POST",
        body: JSON.stringify({ action: "create", name }),
      });
      bkState.categories = res.categories || bkState.categories;
      bkState.category = name;
      renderBookshelf();
      toast(`已创建分类「${name}」`);
    } catch (err) {
      toast(`创建失败：${err.message}`);
    }
  }

  async function renameCurrentCategory() {
    const cur = bkState.category;
    if (cur === "all" || cur === "uncategorized") return;
    const raw = window.prompt(`重命名分类「${cur}」：`, cur);
    if (!raw || !raw.trim() || raw.trim() === cur) return;
    const nxt = raw.trim();
    try {
      const res = await api("/api/books/category", {
        method: "POST",
        body: JSON.stringify({ action: "rename", name: cur, new_name: nxt }),
      });
      bkState.categories = res.categories || bkState.categories;
      bkState.library.forEach((b) => { if (b.shelf === cur) b.shelf = nxt; });
      bkState.category = nxt;
      renderBookshelf();
      toast(`已重命名为「${nxt}」`);
    } catch (err) {
      toast(`重命名失败：${err.message}`);
    }
  }

  async function deleteCurrentCategory() {
    const cur = bkState.category;
    if (cur === "all" || cur === "uncategorized") return;
    if (!window.confirm(`确定删除分类「${cur}」吗？该分类下的书籍不会被删除，会自动回到「未分类」。`)) return;
    try {
      const res = await api("/api/books/category", {
        method: "POST",
        body: JSON.stringify({ action: "delete", name: cur }),
      });
      bkState.categories = res.categories || [];
      bkState.library.forEach((b) => { if (b.shelf === cur) b.shelf = ""; });
      bkState.category = "all";
      renderBookshelf();
      toast(`已删除分类「${cur}」，书籍已移回未分类`);
    } catch (err) {
      toast(`删除失败：${err.message}`);
    }
  }

  async function assignBooksToCategory(ids, category) {
    try {
      const res = await api("/api/books/category/assign", {
        method: "POST",
        body: JSON.stringify({ ids, category }),
      });
      const finalCat = res.category || "";
      bkState.categories = res.categories || bkState.categories;
      const idSet = new Set(ids);
      bkState.library.forEach((b) => { if (idSet.has(b.id)) b.shelf = finalCat; });
      bkState.selectedIds.clear();
      renderBookshelf();
      toast(`已将 ${ids.length} 本书移至「${finalCat || "未分类"}」`);
    } catch (err) {
      toast(`移动分类失败：${err.message}`);
    }
  }

  async function quickAssignSingleBook(bookId) {
    const book = bkState.library.find((b) => b.id === bookId);
    if (!book) return;
    const cats = bkState.categories || [];
    const hint = cats.length
      ? `已有分类：${cats.join(" / ")}\n留空则放回「未分类」，输入新名字会自动新建分类：`
      : "输入要放入的分类名称（留空则放回「未分类」）：";
    const raw = window.prompt(`为《${book.title}》设置分类\n${hint}`, book.shelf || "");
    if (raw === null) return;
    await assignBooksToCategory([bookId], raw.trim());
  }

  function renderBookshelf() {
    const grid = $("#books-grid");
    const hero = $("#books-continue-hero");
    const meta = $("#books-meta");
    if (!grid) return;

    const all = bkState.library || [];
    if (meta) {
      const readingCnt = all.filter((x) => x.status === "reading").length;
      meta.textContent = `共 ${all.length} 本藏书${readingCnt ? ` · ${readingCnt} 本在读` : ""} · 支持 EPUB / PDF / MOBI / TXT`;
    }

    renderCategoryBar();

    // Continue reading hero banner (most recently read book)
    const recent = all.find((x) => (x.progress?.updated_at || 0) > 0);
    if (hero) {
      if (recent && !bkState.selectMode) {
        const pct = Math.min(100, Math.max(0, Number(recent.progress?.percent || 0)));
        const chSub = recent.progress?.chapter_title
          ? `读至：${recent.progress.chapter_title}`
          : (recent.format === "pdf" ? `第 ${recent.progress?.page || 1} 页` : `第 ${(recent.progress?.chapter || 0) + 1} 章`);
        hero.classList.remove("hidden");
        hero.innerHTML = `
          <div class="books-hero-cover">${_coverHtml(recent)}</div>
          <div class="books-hero-body">
            <div class="books-hero-kicker">✦ 继续阅读 · ${esc((recent.format || "").toUpperCase())}</div>
            <div class="books-hero-title">${esc(recent.title)}</div>
            <div class="books-hero-sub">${esc(chSub)} · ${pct.toFixed(0)}% · ${_fmtReadDuration(recent.read_seconds)}</div>
            <div class="books-hero-bar"><div class="books-hero-fill" style="width:${pct}%"></div></div>
          </div>
          <button type="button" id="btn-hero-resume" class="btn btn-sm btn-primary books-upload-btn books-hero-cta">继续阅读 →</button>`;
        $("#btn-hero-resume")?.addEventListener("click", () => openBook(recent.id));
      } else {
        hero.classList.add("hidden");
      }
    }

    const list = _getFilteredBooks();

    grid.classList.toggle("is-list", bkState.listView);
    if (!list.length) {
      const emptyTitle = all.length
        ? (bkState.category !== "all" ? `「${bkState.category === "uncategorized" ? "未分类" : bkState.category}」下暂无书籍` : "没有匹配的书籍")
        : "私人书房还是空的";
      const emptySub = all.length
        ? "可点击上方「全部」→「整理分类」勾选书籍移入此分类"
        : "把 .epub / .pdf / .mobi / .txt 拖拽到这里，或点击右上角「导入电子书」存入 /Books 目录";
      grid.innerHTML = `
        <div class="books-empty">
          <div style="font-size:36px;">📖</div>
          <div style="font-size:15px;font-weight:600;color:#f5f2eb;">${esc(emptyTitle)}</div>
          <div class="muted-text" style="font-size:12.5px;max-width:340px;">${esc(emptySub)}</div>
          ${all.length ? "" : '<button type="button" id="btn-empty-book-up" class="btn btn-sm btn-primary books-upload-btn" style="margin-top:6px;">＋ 导入第一本书</button>'}
        </div>`;
      $("#btn-empty-book-up")?.addEventListener("click", () => $("#books-upload-inp")?.click());
      return;
    }

    grid.innerHTML = list.map((b) => {
      const pct = Math.min(100, Math.max(0, Number(b.progress?.percent || 0)));
      const subRight = pct > 0 ? `${pct.toFixed(0)}%` : fmtBytes(b.size || 0);
      const shelf = String(b.shelf || "").trim();
      const isSel = bkState.selectedIds.has(b.id);
      return `
        <div class="book-card ${bkState.selectMode ? "is-selecting" : ""} ${isSel ? "is-selected" : ""}" data-bid="${esc(b.id)}">
          <div class="book-cover-box">
            ${_coverHtml(b)}
            <span class="book-sel-check">${isSel ? "✓" : ""}</span>
            <span class="book-fmt-badge">${esc(b.format || "")}</span>
            <button type="button" class="book-del-btn" data-bdel="${esc(b.id)}" title="删除书籍">✕</button>
            <button type="button" class="book-fav-btn ${b.favorite ? "is-fav" : ""}" data-bfav="${esc(b.id)}" title="${b.favorite ? "取消收藏" : "收藏"}">${b.favorite ? "★" : "☆"}</button>
            ${pct > 0 ? `<div class="book-prog-strip"><div class="book-prog-fill" style="width:${pct}%"></div></div>` : ""}
          </div>
          <div class="book-card-meta">
            <div class="book-info-title" title="${esc(b.title)}">${esc(b.title)}</div>
            <div class="book-info-sub">
              <span>${esc(b.author || (b.format || "").toUpperCase())}</span>
              <span>${esc(subRight)}</span>
            </div>
            <button type="button" class="book-cat-chip ${shelf ? "has-cat" : ""}" data-bcat-set="${esc(b.id)}" title="点击修改分类">${esc(shelf || "未分类")}</button>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll(".book-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        const bid = card.dataset.bid;
        if (bkState.selectMode) {
          e.preventDefault();
          e.stopPropagation();
          if (bkState.selectedIds.has(bid)) bkState.selectedIds.delete(bid);
          else bkState.selectedIds.add(bid);
          renderBookshelf();
          return;
        }
        const catBtn = e.target.closest("[data-bcat-set]");
        if (catBtn) {
          e.stopPropagation();
          quickAssignSingleBook(catBtn.dataset.bcatSet);
          return;
        }
        const favBtn = e.target.closest("[data-bfav]");
        if (favBtn) {
          e.stopPropagation();
          toggleBookFavorite(favBtn.dataset.bfav);
          return;
        }
        const delBtn = e.target.closest("[data-bdel]");
        if (delBtn) {
          e.stopPropagation();
          removeBook(delBtn.dataset.bdel);
          return;
        }
        openBook(bid);
      });
    });
  }

  async function loadBooks(force = false) {
    try {
      const data = await api(`/api/books/list?force=${force ? 1 : 0}`);
      bkState.library = data.books || [];
      bkState.categories = data.categories || [];
      if (data.prefs) bkState.prefs = { ...bkState.prefs, ...data.prefs };
      renderBookshelf();
    } catch (err) {
      toast(`书房加载失败：${err.message || err}`);
    }
  }

  async function uploadBookFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.(epub|pdf|mobi|azw|prc|txt)$/i.test(f.name));
    if (!files.length) {
      toast("请选择 .epub / .pdf / .mobi / .txt 格式的电子书");
      return;
    }
    let okCnt = 0;
    for (const f of files) {
      toast(`正在导入《${f.name}》…`);
      try {
        const res = await fetch(`/api/books/upload?name=${encodeURIComponent(f.name)}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(f.name) },
          body: f,
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
        okCnt++;
      } catch (err) {
        toast(`导入《${f.name}》失败：${err.message}`);
      }
    }
    if (okCnt > 0) {
      toast(`已导入 ${okCnt} 本电子书`);
      await loadBooks(true);
    }
  }

  async function toggleBookFavorite(bid) {
    const b = bkState.library.find((x) => x.id === bid);
    if (!b) return;
    const next = !b.favorite;
    b.favorite = next;
    renderBookshelf();
    try {
      await api("/api/books/meta", { method: "POST", body: JSON.stringify({ id: bid, favorite: next }) });
      toast(next ? "★ 已加入收藏" : "已取消收藏");
    } catch (err) {
      b.favorite = !next;
      renderBookshelf();
      toast(err.message || "更新失败");
    }
  }

  async function removeBook(bid) {
    const b = bkState.library.find((x) => x.id === bid);
    if (!b) return;
    if (!window.confirm(`确定要从 NAS 永久删除《${b.title}》吗？`)) return;
    try {
      await api("/api/books/delete", { method: "POST", body: JSON.stringify({ id: bid }) });
      toast(`已删除《${b.title}》`);
      await loadBooks(true);
    } catch (err) {
      toast(`删除失败：${err.message}`);
    }
  }

  // =========================================================================
  // Reader Preferences & Typography Engine
  // =========================================================================
  function applyReaderPrefs(saveRemote = false) {
    const overlay = $("#book-reader-overlay");
    if (!overlay) return;
    const p = bkState.prefs;
    const fk = BK_FONT_STACKS[p.font_family] ? p.font_family : "kai";
    ensureBookFontLoaded(fk);
    overlay.setAttribute("data-bk-theme", p.theme || "obsidian");
    overlay.style.setProperty("--bk-font", BK_FONT_STACKS[fk]);
    overlay.style.setProperty("--bk-font-size", `${p.font_size || 19}px`);
    overlay.style.setProperty("--bk-lh", String(p.line_height || 1.88));
    overlay.style.setProperty("--bk-width", `${p.page_width || 780}px`);
    overlay.style.setProperty("--bk-para-gap", `${p.para_spacing || 14}px`);

    $$("#bk-theme-swatches .bk-swatch").forEach((b) => b.classList.toggle("active", b.dataset.bkt === p.theme));
    $$("#bk-mode-seg .bk-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.bkm === p.reading_mode));
    $$("#bk-font-seg .bk-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.bkf === fk));
    if ($("#bk-size-val")) $("#bk-size-val").textContent = `${p.font_size}px`;
    if ($("#bk-size-range")) $("#bk-size-range").value = String(p.font_size);
    if ($("#bk-lh-val")) $("#bk-lh-val").textContent = Number(p.line_height).toFixed(2);
    if ($("#bk-lh-range")) $("#bk-lh-range").value = String(p.line_height);
    if ($("#bk-width-val")) $("#bk-width-val").textContent = `${p.page_width}px`;
    if ($("#bk-width-range")) $("#bk-width-range").value = String(p.page_width);

    const bright = Math.max(35, Math.min(100, Number(p.brightness ?? 100)));
    const dimmer = $("#bk-dimmer");
    if (dimmer) dimmer.style.opacity = String(((100 - bright) / 100) * 0.72);
    if ($("#bk-bright-val")) $("#bk-bright-val").textContent = `${bright}%`;
    if ($("#bk-bright-range")) $("#bk-bright-range").value = String(bright);

    const useIndent = p.indent !== false;
    $("#bk-article")?.classList.toggle("bk-no-indent", !useIndent);
    const indBtn = $("#btn-bk-indent");
    if (indBtn) {
      indBtn.classList.toggle("active", useIndent);
      indBtn.textContent = "缩进";
    }

    // Sync bottom dock quick night/day button state
    const isDarkTheme = p.theme === "obsidian" || p.theme === "amoled";
    if (!isDarkTheme && p.theme) bkState.lastLightTheme = p.theme;
    const nightLbl = $("#bk-night-lbl");
    const nightIco = $("#bk-night-ico");
    if (nightLbl) nightLbl.textContent = isDarkTheme ? "日间" : "夜间";
    if (nightIco) {
      nightIco.innerHTML = isDarkTheme
        ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }

    const textStage = $("#bk-text-stage");
    const art = $("#bk-article");
    const wasPaginated = Boolean(textStage?.classList.contains("is-paginated"));
    const isPaginated = p.reading_mode === "paginated" && bkState.book?.format !== "pdf";

    // Preserve reading position cleanly when toggling between scroll <-> paginated
    let prevFrac = null;
    if (textStage && wasPaginated !== isPaginated) {
      if (wasPaginated) {
        prevFrac = bkState.paginatedTotal > 1 ? bkState.paginatedPage / (bkState.paginatedTotal - 1) : 0;
      } else {
        const maxS = Math.max(0, textStage.scrollHeight - textStage.clientHeight);
        prevFrac = maxS > 0 ? Math.min(1, Math.max(0, textStage.scrollTop / maxS)) : 0;
      }
    }

    textStage?.classList.toggle("is-paginated", isPaginated);
    if (isPaginated) {
      // CRITICAL: reset scrollTop/scrollLeft to 0 so previous scroll offset never clips top of paginated columns!
      if (textStage) {
        textStage.scrollTop = 0;
        textStage.scrollLeft = 0;
      }
      requestAnimationFrame(() => {
        if (textStage) {
          textStage.scrollTop = 0;
          textStage.scrollLeft = 0;
        }
        recalcPaginatedLayout(bkState.paginatedPage);
        if (prevFrac !== null) {
          goToPaginatedPage(Math.round(prevFrac * Math.max(0, bkState.paginatedTotal - 1)), true);
        }
      });
    } else if (art) {
      art.style.transform = "";
      art.style.columnWidth = "";
      art.style.columnGap = "";
      art.style.height = "";
      if (textStage && prevFrac !== null) {
        requestAnimationFrame(() => {
          const maxS = Math.max(0, textStage.scrollHeight - textStage.clientHeight);
          textStage.scrollTop = Math.round(prevFrac * maxS);
        });
      }
    }

    const pdfCanvas = $("#bk-pdf-canvas");
    if (pdfCanvas) pdfCanvas.classList.toggle("is-night", !!p.pdf_night);
    $("#btn-pdf-night")?.classList.toggle("active", !!p.pdf_night);

    if (saveRemote) {
      api("/api/books/prefs", { method: "POST", body: JSON.stringify(p) }).catch(() => {});
    }
  }

  function recalcPaginatedLayout(keepPage = 0) {
    const stage = $("#bk-text-stage");
    const art = $("#bk-article");
    if (!stage || !art || !stage.classList.contains("is-paginated")) return;
    // Always keep stage scroll anchored at (0,0) in paginated mode
    if (stage.scrollTop !== 0) stage.scrollTop = 0;
    if (stage.scrollLeft !== 0) stage.scrollLeft = 0;
    const cs = getComputedStyle(stage);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const colW = Math.max(260, Math.floor(stage.clientWidth - padX));
    const colH = Math.max(220, Math.floor(stage.clientHeight - padY));
    const gap = 48;
    art.style.height = `${colH}px`;
    art.style.columnWidth = `${colW}px`;
    art.style.columnGap = `${gap}px`;
    bkState.paginatedStride = colW + gap;
    const total = Math.max(1, Math.round((art.scrollWidth + gap) / bkState.paginatedStride));
    bkState.paginatedTotal = total;
    goToPaginatedPage(Math.max(0, Math.min(total - 1, keepPage)), true);
  }

  function goToPaginatedPage(pageIdx, instant = false) {
    const art = $("#bk-article");
    if (!art) return;
    const clamped = Math.max(0, Math.min(bkState.paginatedTotal - 1, pageIdx));
    bkState.paginatedPage = clamped;
    if (instant) {
      art.classList.add("is-dragging");
      art.style.transform = `translate3d(${-clamped * bkState.paginatedStride}px, 0, 0)`;
      art.offsetWidth; // flush style synchronously
      art.classList.remove("is-dragging");
    } else {
      art.style.transform = `translate3d(${-clamped * bkState.paginatedStride}px, 0, 0)`;
    }
    updateProgressUi();
    scheduleSaveProgress();
  }

  // =========================================================================
  // Open Book, Chapter Prefetch & Progress Sync
  // =========================================================================
  async function openBookByPath(relPath) {
    window.__novanasTryBooksFullscreen?.();
    try {
      const data = await api(`/api/books/resolve?path=${encodeURIComponent(relPath)}`);
      if (data?.book?.id) {
        await _openBookFromDetail(data);
      }
    } catch (err) {
      toast(`无法打开电子书：${err.message || err}`);
    }
  }

  async function openBook(bookId, jumpOpts = null) {
    if (!bookId) return;
    window.__novanasTryBooksFullscreen?.();
    try {
      const data = await api(`/api/books/detail?id=${encodeURIComponent(bookId)}`);
      await _openBookFromDetail(data, jumpOpts);
    } catch (err) {
      toast(`打开书籍失败：${err.message || err}`);
    }
  }

  async function _openBookFromDetail(data, jumpOpts = null) {
    stopTts();
    bkState.book = data.book;
    bkState.toc = data.toc || [];
    bkState.open = true;
    if (data.prefs) bkState.prefs = { ...bkState.prefs, ...data.prefs };

    const overlay = $("#book-reader-overlay");
    if (!overlay) return;
    overlay.classList.remove("hidden", "hud-hidden");
    $("#bk-typo-panel")?.classList.add("hidden");
    $("#bk-drawer")?.classList.add("hidden");
    $("#bk-sel-bar")?.classList.add("hidden");
    $("#bk-footnote-pop")?.classList.add("hidden");
    $("#bk-img-lightbox")?.classList.add("hidden");
    $("#bk-head-title").textContent = bkState.book.title || bkState.book.filename;
    bkState.tocFilter = "";
    bkState.tocReverse = false;
    if ($("#bk-toc-filter")) $("#bk-toc-filter").value = "";
    $("#btn-bk-toc-rev")?.classList.remove("active");
    if (typeof syncNavGuard === "function") syncNavGuard();

    // Hydrate initial_chapters immediately for 0ms first-chapter render!
    if (Array.isArray(data.initial_chapters) && data.initial_chapters.length) {
      for (const ch of data.initial_chapters) {
        _storeChapterInCache(bkState.book.id, ch);
      }
    }

    const isPdf = bkState.book.format === "pdf";
    $("#bk-text-stage")?.classList.toggle("hidden", isPdf);
    $("#bk-pdf-stage")?.classList.toggle("hidden", !isPdf);
    $("#bk-mode-row")?.classList.toggle("hidden", isPdf);
    $("#bk-font-row")?.classList.toggle("hidden", isPdf);
    $("#bk-size-row")?.classList.toggle("hidden", isPdf);
    $("#bk-lh-row")?.classList.toggle("hidden", isPdf);
    $("#bk-width-row")?.classList.toggle("hidden", isPdf);
    $("#bk-indent-row")?.classList.toggle("hidden", isPdf);
    $("#btn-bk-tts")?.classList.toggle("hidden", isPdf);
    $("#btn-bk-prev").textContent = isPdf ? "上一页" : "上一章";
    $("#btn-bk-next").textContent = isPdf ? "下一页" : "下一章";

    applyReaderPrefs(false);
    renderTocDrawer();
    renderNotesDrawer();

    // Start reading session timer (ticks every 10s, flushes cleanly & refreshes running clock)
    clearInterval(bkState.readTickTimer);
    bkState.pendingReadSec = 0;
    bkState.readTickTimer = setInterval(() => {
      if (!bkState.open || document.hidden) return;
      bkState.pendingReadSec += 10;
      updateProgressUi();
      if (bkState.pendingReadSec >= 20) flushReadingProgress();
    }, 10000);

    if (isPdf) {
      const jumpPage = jumpOpts && Number.isFinite(Number(jumpOpts.page)) ? Number(jumpOpts.page) : null;
      await openPdfBook(bkState.book, jumpPage);
    } else {
      bkState.chapterTotal = Math.max(1, bkState.book.chapter_count || bkState.toc.length || 1);
      const hasJumpCh = jumpOpts && Number.isFinite(Number(jumpOpts.chapter));
      const startCh = Math.max(0, Math.min(bkState.chapterTotal - 1, hasJumpCh ? Number(jumpOpts.chapter) : (bkState.book.progress?.chapter || 0)));
      const startScrollPct = (jumpOpts && Number.isFinite(Number(jumpOpts.scrollPct)))
        ? Number(jumpOpts.scrollPct)
        : (hasJumpCh ? 0 : Number(bkState.book.progress?.scroll_pct || 0));
      const locateQuote = (jumpOpts && typeof jumpOpts.quote === "string") ? jumpOpts.quote.trim() : "";
      await loadChapter(startCh, { scrollPct: startScrollPct, locateQuote });
    }
  }

  function closeBookReader() {
    if (!bkState.open) return;
    stopTts();
    window.__novanasExitBooksAutoFullscreen?.();
    flushReadingProgress();
    clearInterval(bkState.readTickTimer);
    bkState.readTickTimer = null;
    clearTimeout(bkState.saveProgTimer);
    bkState.open = false;
    $("#book-reader-overlay")?.classList.add("hidden");
    $("#bk-sel-bar")?.classList.add("hidden");
    $("#bk-footnote-pop")?.classList.add("hidden");
    $("#bk-img-lightbox")?.classList.add("hidden");
    $("#bk-typo-panel")?.classList.add("hidden");
    $("#bk-drawer")?.classList.add("hidden");
    if (bkState.pdfDoc) {
      try { bkState.pdfDoc.destroy(); } catch (_) {}
      bkState.pdfDoc = null;
    }
    if (state.activePage === "books") loadBooks(false);
  }

  function _storeChapterInCache(bookId, chObj) {
    if (!bookId || !chObj || typeof chObj.index !== "number") return;
    const key = `${bookId}:${chObj.index}`;
    bkState.chapterCache.set(key, chObj);
    if (bkState.chapterCache.size > 240) {
      const oldest = bkState.chapterCache.keys().next().value;
      bkState.chapterCache.delete(oldest);
    }
  }

  function _preloadChapterImages(html) {
    if (!html || !html.includes("<img")) return;
    const re = /<img\b[^>]*?\bsrc=["']([^"']+)["']/gi;
    let m;
    let cnt = 0;
    while ((m = re.exec(html)) && cnt < 4) {
      const img = new Image();
      img.decoding = "async";
      img.src = m[1];
      cnt++;
    }
  }

  async function fetchBatchChapters(bookId, startIdx, count = 12) {
    if (!bookId || startIdx < 0 || startIdx >= bkState.chapterTotal) return [];
    const batchKey = `${bookId}:${startIdx}:${count}`;
    if (bkState.batchInFlight.has(batchKey)) return [];
    bkState.batchInFlight.add(batchKey);
    try {
      const res = await api(`/api/books/chapters?id=${encodeURIComponent(bookId)}&start=${startIdx}&count=${count}`);
      const list = res.chapters || [];
      for (const ch of list) _storeChapterInCache(bookId, ch);
      return list;
    } catch (_) {
      return [];
    } finally {
      bkState.batchInFlight.delete(batchKey);
    }
  }

  async function fetchChapterCached(bookId, idx) {
    const key = `${bookId}:${idx}`;
    if (bkState.chapterCache.has(key)) return bkState.chapterCache.get(key);
    // Fetch a fast batch starting at idx (so jumping via TOC immediately warms the next 10 chapters too!)
    const batch = await fetchBatchChapters(bookId, idx, 10);
    if (bkState.chapterCache.has(key)) return bkState.chapterCache.get(key);
    const data = await api(`/api/books/chapter?id=${encodeURIComponent(bookId)}&index=${idx}`);
    _storeChapterInCache(bookId, data);
    return data;
  }

  function prefetchChapterWindow(bookId, centerIdx) {
    if (!bookId || bkState.book?.format === "pdf") return;
    // Preload next chapter's images immediately if cached
    const nextCh = bkState.chapterCache.get(`${bookId}:${centerIdx + 1}`);
    if (nextCh?.html) _preloadChapterImages(nextCh.html);

    // Find first missing chapter in forward window [centerIdx+1 .. centerIdx+12]
    const fwdEnd = Math.min(bkState.chapterTotal - 1, centerIdx + 12);
    for (let i = centerIdx + 1; i <= fwdEnd; i++) {
      if (!bkState.chapterCache.has(`${bookId}:${i}`)) {
        fetchBatchChapters(bookId, i, Math.min(12, fwdEnd - i + 1)).then((chs) => {
          if (chs[0]?.html) _preloadChapterImages(chs[0].html);
        });
        break;
      }
    }
    // Also ensure previous 2 chapters are hot for instant backward flip
    const prevStart = Math.max(0, centerIdx - 2);
    for (let i = prevStart; i < centerIdx; i++) {
      if (!bkState.chapterCache.has(`${bookId}:${i}`)) {
        fetchBatchChapters(bookId, prevStart, centerIdx - prevStart);
        break;
      }
    }
  }

  function _findAnchorElement(art, anchor) {
    if (!art || !anchor) return null;
    try {
      const byId = document.getElementById(anchor);
      if (byId && art.contains(byId)) return byId;
    } catch (_) {}
    const escAttr = anchor.replace(/["\\]/g, "\\$&");
    return art.querySelector(`[id="${escAttr}"], [name="${escAttr}"]`);
  }

  function _jumpToElementInStage(el) {
    if (!el) return;
    const stage = $("#bk-text-stage");
    const art = $("#bk-article");
    if (!stage || !art) return;
    if (bkState.prefs.reading_mode === "paginated") {
      const artRect = art.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const relX = elRect.left - artRect.left;
      if (bkState.paginatedStride > 0) {
        const pg = Math.max(0, Math.floor(relX / bkState.paginatedStride));
        goToPaginatedPage(pg, false);
      }
    } else {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function _syncTocActiveItem() {
    const listEl = $("#bk-toc-list");
    if (!listEl) return;
    const prev = listEl.querySelector(".bk-toc-item.active");
    if (prev) prev.classList.remove("active");
    const isPdf = bkState.book?.format === "pdf";
    const sel = isPdf
      ? `.bk-toc-item[data-toc-page="${bkState.pdfPage}"]`
      : `.bk-toc-item[data-toc-idx="${bkState.chapter}"]`;
    const cur = listEl.querySelector(sel);
    if (cur) cur.classList.add("active");
  }

  function _polishInlineImages(art) {
    if (!art) return;
    art.querySelectorAll("img").forEach((img) => {
      if (img.closest("a, sup, sub")) {
        img.classList.add("bk-inline-img");
        return;
      }
      const p = img.closest("p, li, blockquote");
      if (p) {
        const textLen = (p.textContent || "").replace(/\s+/g, "").length;
        if (textLen >= 4) img.classList.add("bk-inline-img");
      }
    });
  }

  function _showOrJumpAnchor(ancAttr) {
    const targetEl = _findAnchorElement($("#bk-article"), ancAttr);
    if (!targetEl) return false;
    const container = targetEl.closest("aside, li, p, dd, div") || targetEl;
    const txt = (container.innerText || "").trim();
    const rect = targetEl.getBoundingClientRect();
    const isOffscreen = rect.top < 0 || rect.top > window.innerHeight || rect.left < 0 || rect.left > window.innerWidth;
    if (txt && txt.length >= 2 && txt.length <= 700 && (isOffscreen || container.tagName === "ASIDE" || /^df-|^fn|^note/i.test(ancAttr))) {
      bkState.fnJumpAnchor = ancAttr;
      if ($("#bk-fn-body")) $("#bk-fn-body").textContent = txt;
      $("#bk-footnote-pop")?.classList.remove("hidden");
    } else {
      _jumpToElementInStage(targetEl);
    }
    return true;
  }

  function _applyHighlightsToArticle(chIdx, searchWord = "") {
    const art = $("#bk-article");
    if (!art || !bkState.book) return;
    const hls = (bkState.book.highlights || []).filter((h) => h.chapter === chIdx);
    const markWord = (quote, cls) => {
      if (!quote || quote.length < 2) return false;
      const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const pos = node.nodeValue.indexOf(quote);
        if (pos >= 0) {
          const range = document.createRange();
          range.setStart(node, pos);
          range.setEnd(node, pos + quote.length);
          const mk = document.createElement("mark");
          mk.className = cls;
          try {
            range.surroundContents(mk);
            return mk;
          } catch (_) {
            return false;
          }
        }
      }
      return false;
    };
    hls.forEach((h) => markWord(h.quote.slice(0, 80), `bk-hl-${h.color || "gold"}`));
    if (searchWord) {
      const hitEl = markWord(searchWord, "bk-search-hit");
      if (hitEl && typeof hitEl.scrollIntoView === "function") {
        setTimeout(() => hitEl.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      }
    }
  }

  function _findQuoteElementInArticle(art, quote) {
    if (!art || !quote) return null;
    const raw = quote.replace(/\s+/g, " ").trim();
    if (raw.length < 2) return null;
    const needles = [raw.slice(0, 24), raw.slice(0, 14), raw.slice(0, 8)].filter((s) => s.length >= 2);
    const blocks = Array.from(art.querySelectorAll("p, li, blockquote, h1, h2, h3, h4, dd, div"));
    for (const needle of needles) {
      for (const el of blocks) {
        if (el.children.length > 0 && el.tagName === "DIV") continue;
        const txt = (el.textContent || "").replace(/\s+/g, " ");
        if (txt.includes(needle)) return el;
      }
    }
    return null;
  }

  function _flashLocatedElement(el) {
    if (!el) return;
    el.classList.add("bk-tts-speaking");
    setTimeout(() => el.classList.remove("bk-tts-speaking"), 2800);
  }

  async function loadChapter(idx, opts = {}) {
    if (!bkState.book) return;
    const target = Math.max(0, Math.min(bkState.chapterTotal - 1, idx));
    const art = $("#bk-article");
    const stage = $("#bk-text-stage");
    if (!art || !stage) return;

    const reqSeq = ++bkState.chapterReqSeq;
    const cacheKey = `${bkState.book.id}:${target}`;
    const isHit = bkState.chapterCache.has(cacheKey);

    $("#bk-footnote-pop")?.classList.add("hidden");
    $("#bk-sel-bar")?.classList.add("hidden");

    // Zero-flicker loading: only show spinner if a cache-miss takes >120ms!
    let loadHintTimer = null;
    if (!isHit) {
      loadHintTimer = setTimeout(() => {
        if (reqSeq === bkState.chapterReqSeq) {
          art.innerHTML = `<div class="bk-empty-hint">正在极速加载章节…</div>`;
        }
      }, 120);
    }

    try {
      const data = isHit
        ? bkState.chapterCache.get(cacheKey)
        : await fetchChapterCached(bkState.book.id, target);
      if (loadHintTimer) clearTimeout(loadHintTimer);
      if (reqSeq !== bkState.chapterReqSeq) return;

      bkState.chapter = data.index;
      bkState.chapterTotal = Math.max(1, data.total || bkState.chapterTotal);
      bkState.chapterTitle = data.title || `第 ${target + 1} 章`;
      bkState.chapterCharCount = Number(data.char_count || 0);
      $("#bk-head-sub").textContent = bkState.chapterTitle;
      art.innerHTML = data.html || "<p>（空章节）</p>";
      _polishInlineImages(art);
      _applyHighlightsToArticle(target, opts.highlightWord || "");

      if ($("#btn-bk-ch-prev")) $("#btn-bk-ch-prev").disabled = target <= 0;
      if ($("#btn-bk-ch-next")) $("#btn-bk-ch-next").disabled = target >= bkState.chapterTotal - 1;

      const locatedEl = opts.locateQuote ? _findQuoteElementInArticle(art, opts.locateQuote) : null;
      if (bkState.prefs.reading_mode === "paginated") {
        // Re-measure immediately without waiting for extra frame jitter
        recalcPaginatedLayout(0);
        if (locatedEl) {
          _jumpToElementInStage(locatedEl);
          _flashLocatedElement(locatedEl);
        } else if (opts.anchor) {
          const anchorEl = _findAnchorElement(art, opts.anchor);
          if (anchorEl) _jumpToElementInStage(anchorEl);
        } else if (opts.goEnd) {
          goToPaginatedPage(bkState.paginatedTotal - 1, true);
        } else if (opts.scrollPct > 0) {
          goToPaginatedPage(Math.round((opts.scrollPct / 100) * Math.max(1, bkState.paginatedTotal - 1)), true);
        } else {
          goToPaginatedPage(0, true);
        }
        // Re-measure cleanly if chapter illustrations finish loading asynchronously
        art.querySelectorAll("img").forEach((im) => {
          if (!im.complete) {
            im.addEventListener("load", () => {
              if (bkState.open && bkState.chapter === target && bkState.prefs.reading_mode === "paginated") {
                recalcPaginatedLayout(bkState.paginatedPage);
              }
            }, { once: true });
          }
        });
      } else {
        stage.scrollTop = 0;
        if (locatedEl) {
          requestAnimationFrame(() => {
            locatedEl.scrollIntoView({ behavior: "auto", block: "center" });
            _flashLocatedElement(locatedEl);
          });
        } else if (opts.anchor) {
          requestAnimationFrame(() => {
            const anchorEl = _findAnchorElement(art, opts.anchor);
            if (anchorEl) anchorEl.scrollIntoView({ behavior: "auto", block: "start" });
          });
        } else if (opts.scrollPct > 0) {
          requestAnimationFrame(() => {
            const maxS = Math.max(0, stage.scrollHeight - stage.clientHeight);
            stage.scrollTop = Math.round((opts.scrollPct / 100) * maxS);
          });
        }
      }

      // O(1) active highlight instead of rebuilding 400+ TOC DOM nodes!
      _syncTocActiveItem();
      updateProgressUi();
      scheduleSaveProgress();
      // Sliding-window batch prefetch (+12 forward & -2 backward) for 0ms turns!
      prefetchChapterWindow(bkState.book.id, target);
    } catch (err) {
      if (loadHintTimer) clearTimeout(loadHintTimer);
      if (reqSeq === bkState.chapterReqSeq) {
        art.innerHTML = `<div class="bk-empty-hint">章节加载失败：${esc(err.message || "")}</div>`;
      }
    }
  }

  function computeOverallProgress() {
    if (!bkState.book) return { scrollPct: 0, overallPct: 0 };
    if (bkState.book.format === "pdf") {
      const pct = bkState.pdfTotal > 0 ? (bkState.pdfPage / bkState.pdfTotal) * 100 : 0;
      return { scrollPct: 0, overallPct: Math.min(100, Math.max(0, pct)) };
    }
    let chFrac = 0;
    if (bkState.prefs.reading_mode === "paginated") {
      chFrac = bkState.paginatedTotal > 1 ? bkState.paginatedPage / (bkState.paginatedTotal - 1) : 1;
    } else {
      const stage = $("#bk-text-stage");
      const maxS = stage ? Math.max(0, stage.scrollHeight - stage.clientHeight) : 0;
      chFrac = maxS > 0 ? Math.min(1, Math.max(0, stage.scrollTop / maxS)) : 1;
    }
    const overall = ((bkState.chapter + chFrac) / Math.max(1, bkState.chapterTotal)) * 100;
    return { scrollPct: chFrac * 100, overallPct: Math.min(100, Math.max(0, overall)) };
  }

  function _fmtNowClock() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function updateProgressUi() {
    const slider = $("#bk-progress-slider");
    const left = $("#bk-progress-left");
    const right = $("#bk-progress-right");
    if (!bkState.book) return;
    const { scrollPct, overallPct } = computeOverallProgress();
    const runCh = $("#bk-run-ch");
    const runLeft = $("#bk-run-left");
    const runRight = $("#bk-run-right");
    const runFill = $("#bk-run-hairfill");
    const clock = _fmtNowClock();

    if (bkState.book.format === "pdf") {
      if (slider) { slider.min = "1"; slider.max = String(Math.max(1, bkState.pdfTotal)); slider.value = String(bkState.pdfPage); }
      if (left) left.textContent = `第 ${bkState.pdfPage} / ${bkState.pdfTotal} 页`;
      if (right) right.textContent = `${overallPct.toFixed(1)}%`;
      if (runCh) runCh.textContent = bkState.book.title || "";
      if (runLeft) runLeft.textContent = `第 ${bkState.pdfPage} / ${bkState.pdfTotal} 页`;
      if (runRight) runRight.textContent = `${overallPct.toFixed(1)}% · ${clock}`;
    } else {
      if (slider) { slider.min = "0"; slider.max = String(Math.max(0, bkState.chapterTotal - 1)); slider.value = String(bkState.chapter); }
      const pageSuffix = bkState.prefs.reading_mode === "paginated" ? ` · 页 ${bkState.paginatedPage + 1}/${bkState.paginatedTotal}` : "";
      if (left) left.textContent = `第 ${bkState.chapter + 1} / ${bkState.chapterTotal} 章${pageSuffix}`;
      if (right) right.textContent = `${overallPct.toFixed(1)}%`;
      const remChars = Math.max(0, Math.round((bkState.chapterCharCount || 0) * (1 - Math.min(1, scrollPct / 100))));
      const remMin = remChars > 80 ? Math.max(1, Math.ceil(remChars / 450)) : 0;
      const etaTxt = remMin ? ` · 本章约余 ${remMin} 分钟` : "";
      if (runCh) runCh.textContent = bkState.chapterTitle || bkState.book.title || "";
      if (runLeft) {
        runLeft.textContent = bkState.prefs.reading_mode === "paginated"
          ? `页 ${bkState.paginatedPage + 1}/${bkState.paginatedTotal}${etaTxt}`
          : `第 ${bkState.chapter + 1}/${bkState.chapterTotal} 章${etaTxt}`;
      }
      if (runRight) runRight.textContent = `${overallPct.toFixed(1)}% · ${clock}`;
    }
    if (runFill) runFill.style.width = `${Math.min(100, Math.max(0, overallPct))}%`;
  }

  function scheduleSaveProgress() {
    clearTimeout(bkState.saveProgTimer);
    bkState.saveProgTimer = setTimeout(flushReadingProgress, 1800);
  }

  function flushReadingProgress() {
    if (!bkState.book) return;
    clearTimeout(bkState.saveProgTimer);
    const { scrollPct, overallPct } = computeOverallProgress();
    const addSec = bkState.pendingReadSec;
    bkState.pendingReadSec = 0;
    api("/api/books/progress", {
      method: "POST",
      body: JSON.stringify({
        id: bkState.book.id,
        chapter: bkState.chapter,
        page: bkState.pdfPage,
        scroll_pct: Math.round(scrollPct * 10) / 10,
        percent: Math.round(overallPct * 10) / 10,
        chapter_title: bkState.chapterTitle || (bkState.book.format === "pdf" ? `第 ${bkState.pdfPage} 页` : ""),
        add_seconds: addSec,
      }),
    }).catch(() => {});
  }

  // =========================================================================
  // PDF.js High-DPI Range-Streaming Engine (100% Self-Hosted, Zero CDN!)
  // =========================================================================
  async function ensurePdfJsLoaded() {
    if (window.pdfjsLib) return window.pdfjsLib;
    await loadResource(PDFJS_LOCAL, false);
    if (!window.pdfjsLib) throw new Error("本地 PDF 渲染引擎加载失败");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_LOCAL;
    return window.pdfjsLib;
  }

  async function openPdfBook(book, jumpPage = null) {
    $("#bk-head-sub").textContent = "正在流式加载 PDF（按需分片）…";
    if ($("#btn-pdf-raw")) $("#btn-pdf-raw").href = `${book.file_url}&download=1`;
    // Desktop defaults to crisp centered single-page view; mobile defaults to fit-width
    bkState.pdfZoomMode = window.innerWidth > 768 ? "fit-page" : "fit-width";
    $("#btn-pdf-fit-w")?.classList.toggle("active", bkState.pdfZoomMode === "fit-width");
    $("#btn-pdf-fit-p")?.classList.toggle("active", bkState.pdfZoomMode === "fit-page");
    const isDarkTheme = bkState.prefs.theme === "obsidian" || bkState.prefs.theme === "amoled";
    bkState.prefs.pdf_night = isDarkTheme;
    applyReaderPrefs(false);
    const wrap = $("#bk-pdf-canvas-wrap");
    if (wrap) {
      wrap.querySelector(".bk-pdf-fallback-frame")?.remove();
      $("#bk-pdf-canvas")?.classList.remove("hidden");
    }
    try {
      const pdfjsLib = await ensurePdfJsLoaded();
      const task = pdfjsLib.getDocument({
        url: book.file_url,
        withCredentials: true,
        rangeChunkSize: 262144,
        disableAutoFetch: true,
        disableStream: false,
      });
      bkState.pdfDoc = await task.promise;
      bkState.pdfTotal = bkState.pdfDoc.numPages || 1;
      const targetPage = jumpPage !== null ? jumpPage : (book.progress?.page || 1);
      bkState.pdfPage = Math.max(1, Math.min(bkState.pdfTotal, targetPage));

      // Load PDF outline into TOC drawer if available
      try {
        const outline = await bkState.pdfDoc.getOutline();
        if (Array.isArray(outline) && outline.length) {
          const toc = [];
          for (const item of outline.slice(0, 160)) {
            let pNum = 1;
            try {
              const dest = typeof item.dest === "string" ? await bkState.pdfDoc.getDestination(item.dest) : item.dest;
              if (Array.isArray(dest) && dest[0]) {
                pNum = (await bkState.pdfDoc.getPageIndex(dest[0])) + 1;
              }
            } catch (_) {}
            toc.push({ index: pNum - 1, page: pNum, title: item.title || `第 ${pNum} 页` });
          }
          bkState.toc = toc;
          renderTocDrawer();
        }
      } catch (_) {}

      await renderPdfPage(bkState.pdfPage);
    } catch (err) {
      // Graceful fallback to native browser PDF viewer so no PDF ever dead-ends!
      $("#bk-head-sub").textContent = "已切换为浏览器原生 PDF 阅读模式";
      if (wrap) {
        $("#bk-pdf-canvas")?.classList.add("hidden");
        const iframe = document.createElement("iframe");
        iframe.className = "bk-pdf-fallback-frame";
        iframe.src = book.file_url;
        iframe.title = book.title || "PDF";
        wrap.appendChild(iframe);
      }
      toast(`已切换原生 PDF 渲染（${err.message || "兼容模式"}）`);
    }
  }

  async function renderPdfPage(pageNum) {
    if (!bkState.pdfDoc) return;
    const p = Math.max(1, Math.min(bkState.pdfTotal, pageNum));
    if (bkState.pdfRendering) {
      bkState.pdfPendingPage = p;
      return;
    }
    bkState.pdfRendering = true;
    bkState.pdfPage = p;
    $("#bk-head-sub").textContent = `第 ${p} / ${bkState.pdfTotal} 页`;
    try {
      const page = await bkState.pdfDoc.getPage(p);
      const wrap = $("#bk-pdf-canvas-wrap");
      const canvas = $("#bk-pdf-canvas");
      if (!wrap || !canvas) return;
      const baseVp = page.getViewport({ scale: 1.0 });
      const availW = Math.max(280, (wrap.clientWidth || window.innerWidth) - 32);
      const availH = Math.max(300, (wrap.clientHeight || (window.innerHeight - 120)) - 24);
      let scale = bkState.pdfScale;
      if (bkState.pdfZoomMode === "fit-width") {
        scale = Math.min(2.4, availW / baseVp.width);
      } else if (bkState.pdfZoomMode === "fit-page") {
        scale = Math.min(availW / baseVp.width, availH / baseVp.height);
      }
      bkState.pdfScale = scale;
      if ($("#bk-pdf-zoom-lbl")) $("#bk-pdf-zoom-lbl").textContent = `${Math.round(scale * 100)}%`;

      const dpr = Math.min(window.devicePixelRatio || 1, 2.2);
      const vp = page.getViewport({ scale: scale * dpr });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = `${Math.floor(vp.width / dpr)}px`;
      canvas.style.height = `${Math.floor(vp.height / dpr)}px`;
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      wrap.scrollTop = 0;
      _syncTocActiveItem();
      updateProgressUi();
      scheduleSaveProgress();
      // Auto-capture Page-1 thumbnail to server if this PDF has no cached cover yet!
      if (p === 1 && bkState.book && !bkState.book.has_cover && canvas.width > 0 && canvas.height > 0) {
        try {
          const thumbW = Math.min(360, canvas.width);
          const thumbH = Math.round((canvas.height / canvas.width) * thumbW);
          const tc = document.createElement("canvas");
          tc.width = thumbW;
          tc.height = thumbH;
          const tctx = tc.getContext("2d");
          tctx.fillStyle = "#ffffff";
          tctx.fillRect(0, 0, thumbW, thumbH);
          tctx.drawImage(canvas, 0, 0, thumbW, thumbH);
          tc.toBlob((blob) => {
            if (!blob || !bkState.book) return;
            bkState.book.has_cover = true;
            fetch(`/api/books/cover?id=${encodeURIComponent(bkState.book.id)}`, {
              method: "POST",
              credentials: "same-origin",
              body: blob,
            }).catch(() => {});
          }, "image/jpeg", 0.84);
        } catch (_) {}
      }
      // Warm next PDF page in worker for instant page turns
      if (p < bkState.pdfTotal) bkState.pdfDoc.getPage(p + 1).catch(() => {});
    } catch (_) {}
    bkState.pdfRendering = false;
    if (bkState.pdfPendingPage !== null) {
      const next = bkState.pdfPendingPage;
      bkState.pdfPendingPage = null;
      renderPdfPage(next);
    }
  }

  // =========================================================================
  // Drawers: TOC, Bookmarks & Highlights, Full-Text Search, Export to Memo
  // =========================================================================
  function openDrawerTab(tab) {
    $("#bk-drawer")?.classList.remove("hidden");
    $("#bk-typo-panel")?.classList.add("hidden");
    $("#btn-bk-typo")?.classList.remove("active");
    if (!$("#bk-tts-bar")?.classList.contains("hidden")) {
      $("#bk-tts-bar")?.classList.add("hidden");
      if (bkState.ttsActive) $("#bk-tts-mini")?.classList.remove("hidden");
    }
    $$("#bk-drawer-tabs .bk-dtab").forEach((b) => b.classList.toggle("active", b.dataset.dtab === tab));
    $("#bk-pane-toc")?.classList.toggle("hidden", tab !== "toc");
    $("#bk-pane-notes")?.classList.toggle("hidden", tab !== "notes");
    $("#bk-pane-search")?.classList.toggle("hidden", tab !== "search");
    if (tab === "search") setTimeout(() => $("#bk-search-inp")?.focus(), 40);
    if (tab === "notes") renderNotesDrawer();
    if (tab === "toc") {
      _syncTocActiveItem();
      requestAnimationFrame(() => {
        $("#bk-toc-list .bk-toc-item.active")?.scrollIntoView({ block: "center", behavior: "auto" });
      });
    }
  }

  function renderTocDrawer() {
    const pane = $("#bk-toc-list") || $("#bk-pane-toc");
    if (!pane) return;
    if (!bkState.toc.length) {
      pane.innerHTML = `<div class="bk-empty-hint">${bkState.book?.format === "pdf" ? "该 PDF 未内嵌书签目录，可使用底部进度条翻页" : "本书暂无章节目录"}</div>`;
      return;
    }
    const isPdf = bkState.book?.format === "pdf";
    const q = (bkState.tocFilter || "").trim().toLowerCase();
    let items = bkState.toc;
    if (q) items = items.filter((c) => (c.title || "").toLowerCase().includes(q));
    if (bkState.tocReverse) items = [...items].reverse();
    if (!items.length) {
      pane.innerHTML = `<div class="bk-empty-hint">未找到包含「${esc(bkState.tocFilter)}」的章节</div>`;
      return;
    }
    pane.innerHTML = items.map((c) => {
      const active = isPdf ? (c.page === bkState.pdfPage) : (c.index === bkState.chapter);
      return `<button type="button" class="bk-toc-item ${active ? "active" : ""}" data-toc-idx="${c.index}" data-toc-page="${c.page || ""}">
        <span>${esc(c.title)}</span>
        <span style="opacity:.45;font-size:11px;">${isPdf ? `P.${c.page}` : c.index + 1}</span>
      </button>`;
    }).join("");
    pane.querySelectorAll(".bk-toc-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#bk-drawer")?.classList.add("hidden");
        if (isPdf) renderPdfPage(Number(btn.dataset.tocPage || 1));
        else loadChapter(Number(btn.dataset.tocIdx || 0));
      });
    });
  }

  function renderNotesDrawer() {
    const list = $("#bk-notes-list");
    const stat = $("#bk-notes-stat");
    if (!list || !bkState.book) return;
    const bms = bkState.book.bookmarks || [];
    const hls = bkState.book.highlights || [];
    if (stat) stat.textContent = `${bms.length} 书签 · ${hls.length} 划线笔记`;
    if (!bms.length && !hls.length) {
      list.innerHTML = `<div class="bk-empty-hint">暂无书签或划线<br/>阅读时选中任意文字即可高亮记笔记</div>`;
      return;
    }
    const bmHtml = bms.map((b) => `
      <div class="bk-note-card is-gold" data-jump-ch="${b.chapter}" data-jump-pg="${b.page || 1}" data-jump-sc="${b.scroll_pct || 0}">
        <div class="bk-note-top">
          <span>🔖 ${esc(b.chapter_title || (bkState.book.format === "pdf" ? `第 ${b.page} 页` : `第 ${b.chapter + 1} 章`))}</span>
          <button type="button" class="bk-note-del" data-del-bm="${esc(b.id)}">删除</button>
        </div>
        ${b.excerpt ? `<div class="bk-note-quote">${esc(b.excerpt)}</div>` : ""}
      </div>`).join("");

    const hlHtml = hls.map((h) => `
      <div class="bk-note-card is-${esc(h.color || "gold")}" data-jump-ch="${h.chapter}">
        <div class="bk-note-top">
          <span>✦ ${esc(h.chapter_title || `第 ${h.chapter + 1} 章`)}</span>
          <button type="button" class="bk-note-del" data-del-hl="${esc(h.id)}">删除</button>
        </div>
        <div class="bk-note-quote">${esc(h.quote)}</div>
        ${h.note ? `<div class="bk-note-body">✎ ${esc(h.note)}</div>` : ""}
      </div>`).join("");

    list.innerHTML = bmHtml + hlHtml;
    list.querySelectorAll(".bk-note-card").forEach((card) => {
      card.addEventListener("click", async (e) => {
        const delBm = e.target.closest("[data-del-bm]");
        if (delBm) {
          e.stopPropagation();
          const res = await api("/api/books/bookmark", { method: "POST", body: JSON.stringify({ id: bkState.book.id, action: "delete", bookmark_id: delBm.dataset.delBm }) });
          bkState.book.bookmarks = res.bookmarks || [];
          renderNotesDrawer();
          return;
        }
        const delHl = e.target.closest("[data-del-hl]");
        if (delHl) {
          e.stopPropagation();
          const res = await api("/api/books/highlight", { method: "POST", body: JSON.stringify({ id: bkState.book.id, action: "delete", highlight_id: delHl.dataset.delHl }) });
          bkState.book.highlights = res.highlights || [];
          renderNotesDrawer();
          return;
        }
        $("#bk-drawer")?.classList.add("hidden");
        if (bkState.book.format === "pdf") renderPdfPage(Number(card.dataset.jumpPg || 1));
        else loadChapter(Number(card.dataset.jumpCh || 0), { scrollPct: Number(card.dataset.jumpSc || 0) });
      });
    });
  }

  async function runInBookSearch() {
    if (!bkState.book) return;
    const q = ($("#bk-search-inp")?.value || "").trim();
    const box = $("#bk-search-results");
    if (!box) return;
    if (!q) {
      box.innerHTML = `<div class="bk-empty-hint">请输入关键词搜索</div>`;
      return;
    }
    box.innerHTML = `<div class="bk-empty-hint">正在全文检索…</div>`;
    try {
      const res = await api(`/api/books/search?id=${encodeURIComponent(bkState.book.id)}&q=${encodeURIComponent(q)}`);
      const matches = res.matches || [];
      if (!matches.length) {
        box.innerHTML = `<div class="bk-empty-hint">${esc(res.note || "未找到匹配段落")}</div>`;
        return;
      }
      const reEsc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(${reEsc})`, "ig");
      box.innerHTML = matches.map((m) => `
        <div class="bk-search-item" data-sch="${m.chapter}">
          <div class="bk-search-ch">${esc(m.chapter_title)}</div>
          <div class="bk-search-snip">${escapeHtml(m.snippet).replace(re, "<mark>$1</mark>")}</div>
        </div>`).join("");
      box.querySelectorAll(".bk-search-item").forEach((el) => {
        el.addEventListener("click", () => {
          $("#bk-drawer")?.classList.add("hidden");
          loadChapter(Number(el.dataset.sch || 0), { highlightWord: q });
        });
      });
    } catch (err) {
      box.innerHTML = `<div class="bk-empty-hint">搜索失败：${esc(err.message)}</div>`;
    }
  }

  // =========================================================================
  // Text Selection Highlights, Mobile Anti-Hijack Dock & Export to Memo
  // =========================================================================
  let _selChangeTimer = null;
  let _selBarPointerDown = false;

  function _hideSelectionBar(clearNative = false) {
    $("#bk-sel-bar")?.classList.add("hidden");
    bkState.selText = "";
    if (clearNative) {
      try { window.getSelection()?.removeAllRanges(); } catch (_) {}
    }
  }

  function checkTextSelection() {
    const bar = $("#bk-sel-bar");
    const art = $("#bk-article");
    if (!bar || !art || !bkState.open || bkState.book?.format === "pdf") return;
    if (_selBarPointerDown) return;
    const sel = window.getSelection();
    const txt = (sel?.toString() || "").trim();
    const anchorInArt = sel?.anchorNode && (art.contains(sel.anchorNode) || art.contains(sel.focusNode));
    if (!txt || txt.length < 1 || !sel?.rangeCount || !anchorInArt) {
      bar.classList.add("hidden");
      bkState.selText = "";
      return;
    }
    bkState.selText = txt.slice(0, 1200);
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const isMobile = window.innerWidth <= 768 || window.matchMedia?.("(pointer: coarse)")?.matches;
    bar.classList.remove("hidden");
    if (isMobile) {
      // Mobile: dock cleanly at top safe zone (or above Chrome bottom search bar if selecting top lines)
      // so native Android/iOS selection menus never cover our actions!
      bar.classList.add("is-mobile-dock");
      bar.classList.toggle("is-mobile-bottom", rect.top > 0 && rect.top < 120);
      bar.style.left = "";
      bar.style.top = "";
    } else {
      bar.classList.remove("is-mobile-dock", "is-mobile-bottom");
      const bw = bar.offsetWidth || 280;
      const left = Math.max(12, Math.min(window.innerWidth - bw - 12, rect.left + rect.width / 2 - bw / 2));
      const top = Math.max(58, rect.top - 50);
      bar.style.left = `${left}px`;
      bar.style.top = `${top}px`;
    }
  }

  async function saveSelectionToMemo(optionalNote = "") {
    if (!bkState.book || !bkState.selText) {
      toast("请先选中一段正文");
      return;
    }
    const quote = bkState.selText;
    const { scrollPct } = computeOverallProgress();
    const isPdf = bkState.book.format === "pdf";
    const pageLabel = isPdf
      ? `第 ${bkState.pdfPage} 页`
      : (bkState.prefs.reading_mode === "paginated"
          ? `页 ${bkState.paginatedPage + 1}/${Math.max(1, bkState.paginatedTotal)}`
          : "");
    try {
      const res = await api("/api/books/memo-excerpt", {
        method: "POST",
        body: JSON.stringify({
          id: bkState.book.id,
          book_title: bkState.book.title || bkState.book.filename,
          author: bkState.book.author || "",
          format: bkState.book.format || "epub",
          chapter: bkState.chapter,
          chapter_title: bkState.chapterTitle || `第 ${bkState.chapter + 1} 章`,
          page: bkState.pdfPage,
          page_label: pageLabel,
          scroll_pct: scrollPct,
          quote,
          note: optionalNote || "",
          folder: "读书",
        }),
      });
      _hideSelectionBar(true);
      toast(res.created
        ? `已创建备忘录「${res.memo_title}」（分类：${res.folder}）`
        : `已追加到备忘录「${res.memo_title}」`);
    } catch (err) {
      toast(`添加到备忘录失败：${err.message}`);
    }
  }

  async function saveHighlight(color = "gold", note = "") {
    if (!bkState.book || !bkState.selText) return;
    try {
      const res = await api("/api/books/highlight", {
        method: "POST",
        body: JSON.stringify({
          id: bkState.book.id,
          action: "add",
          chapter: bkState.chapter,
          chapter_title: bkState.chapterTitle,
          quote: bkState.selText,
          note,
          color,
        }),
      });
      bkState.book.highlights = res.highlights || [];
      _applyHighlightsToArticle(bkState.chapter);
      _hideSelectionBar(true);
      toast(note ? "已保存划线与笔记" : "已添加高亮划线");
    } catch (err) {
      toast(`保存失败：${err.message}`);
    }
  }

  // =========================================================================
  // Edge Neural TTS 有声书引擎（晓晓/云希/云健等真人级神经音色 + 双缓冲零间隙预取）
  // =========================================================================
  let _ttsAudio = null;
  let _ttsKeepAliveAudio = null;
  let _ttsKeepAliveUrl = "";
  let _ttsSessionId = 0;
  let _ttsPrefetch = new Map(); // idx -> Promise<string blobUrl>
  let _ttsBlobUrls = [];
  let _ttsEngine = "edge"; // edge | browser
  let _ttsSleepTimer = null;
  let _ttsSleepMins = 0;

  function _ensureSilentKeepAliveUrl() {
    if (_ttsKeepAliveUrl) return _ttsKeepAliveUrl;
    // Generate a tiny 4-second 8kHz mono 8-bit silent WAV so Android Chrome keeps
    // its Foreground Media Service alive across paragraph & chapter transitions!
    const sampleRate = 8000;
    const numSamples = sampleRate * 4;
    const buf = new ArrayBuffer(44 + numSamples);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + numSamples, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true); // 8-bit unsigned
    writeStr(36, "data");
    view.setUint32(40, numSamples, true);
    new Uint8Array(buf, 44).fill(128); // 0x80 = silence in unsigned 8-bit PCM
    _ttsKeepAliveUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    return _ttsKeepAliveUrl;
  }

  function _startTtsKeepAlive() {
    try {
      if (!_ttsKeepAliveAudio) {
        _ttsKeepAliveAudio = new Audio(_ensureSilentKeepAliveUrl());
        _ttsKeepAliveAudio.loop = true;
        _ttsKeepAliveAudio.volume = 0.01;
      }
      _ttsKeepAliveAudio.play().catch(() => {});
    } catch (_) {}
  }

  function _pauseTtsKeepAlive() {
    try { _ttsKeepAliveAudio?.pause(); } catch (_) {}
  }

  function _clearTtsHighlight() {
    $$("#bk-article .bk-tts-speaking").forEach((el) => el.classList.remove("bk-tts-speaking"));
  }

  function _revokeTtsBlobs() {
    for (const u of _ttsBlobUrls) {
      try { URL.revokeObjectURL(u); } catch (_) {}
    }
    _ttsBlobUrls = [];
    _ttsPrefetch.clear();
  }

  function _syncTtsPlayIcons() {
    const playSvg = '<polygon points="7,4 20,12 7,20"/>';
    const pauseSvg = '<rect x="6" y="4" width="4.5" height="16" rx="1.4"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.4"/>';
    const ico = $("#bk-tts-play-ico");
    if (ico) ico.innerHTML = bkState.ttsPaused ? playSvg : pauseSvg;
    const miniBtn = $("#btn-bk-tts-mini-play");
    if (miniBtn) {
      miniBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">${bkState.ttsPaused ? playSvg : pauseSvg}</svg>`;
    }
    const miniTxt = $("#btn-bk-tts-expand");
    if (miniTxt && bkState.ttsActive) {
      const total = bkState.ttsChunks.length || 0;
      const cur = Math.min(total, bkState.ttsIdx + 1);
      miniTxt.textContent = bkState.ttsPaused
        ? `已暂停 · ${cur}/${total}`
        : `听书中 · ${cur}/${total}`;
    }
  }

  function _syncTtsSheetUi() {
    const voice = bkState.prefs.tts_voice || "zh-CN-XiaoxiaoNeural";
    const rate = Number(bkState.prefs.tts_rate || 1.15);
    $$("#bk-tts-voices .bk-voice-card").forEach((b) => b.classList.toggle("active", b.dataset.tvoice === voice));
    $$("#bk-tts-rates .bk-seg-btn").forEach((b) => b.classList.toggle("active", Math.abs(Number(b.dataset.trate) - rate) < 0.04));
    $$("#bk-tts-sleeps .bk-seg-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.tsleep) === _ttsSleepMins));
    _syncTtsPlayIcons();
  }

  function _clearTtsSleep() {
    if (_ttsSleepTimer) { clearTimeout(_ttsSleepTimer); _ttsSleepTimer = null; }
    _ttsSleepMins = 0;
    $$("#bk-tts-sleeps .bk-seg-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.tsleep) === 0));
  }

  function stopTts() {
    _ttsSessionId++;
    bkState.ttsActive = false;
    bkState.ttsPaused = false;
    bkState.ttsChunks = [];
    bkState.ttsIdx = 0;
    _clearTtsHighlight();
    _clearTtsSleep();
    _pauseTtsKeepAlive();
    if (_ttsAudio) {
      try { _ttsAudio.pause(); _ttsAudio.src = ""; } catch (_) {}
    }
    _revokeTtsBlobs();
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    if ("mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "none"; } catch (_) {}
    }
    $("#bk-tts-bar")?.classList.add("hidden");
    $("#bk-tts-mini")?.classList.add("hidden");
    $("#btn-bk-tts")?.classList.remove("active");
  }

  function _findFirstVisibleRawIndex(rawSegs) {
    const stage = $("#bk-text-stage");
    if (!stage || !rawSegs.length) return 0;
    const sr = stage.getBoundingClientRect();
    const isPaged = bkState.prefs.reading_mode === "paginated";
    for (let i = 0; i < rawSegs.length; i++) {
      const el = rawSegs[i].el;
      if (!el || !el.isConnected) continue;
      if (isPaged) {
        const rects = el.getClientRects();
        const list = rects && rects.length ? rects : [el.getBoundingClientRect()];
        for (let j = 0; j < list.length; j++) {
          const r = list[j];
          if (r.width <= 0 && r.height <= 0) continue;
          if (r.right > sr.left + 10 && r.left < sr.right - 10 && r.bottom > sr.top + 6 && r.top < sr.bottom - 6) {
            return i;
          }
        }
      } else {
        const r = el.getBoundingClientRect();
        if (r.bottom > sr.top + 24 && r.top < sr.bottom - 8) {
          return i;
        }
      }
    }
    return 0;
  }

  function _collectTtsSegments(fromCurrentPage = true) {
    const art = $("#bk-article");
    if (!art) return { segs: [], startIdx: 0 };
    const nodes = Array.from(art.querySelectorAll("h1, h2, h3, h4, p, li, blockquote"));
    const rawSegs = [];
    for (const el of nodes) {
      if (el.closest("blockquote") && el.tagName === "P") continue;
      const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length < 2) continue;
      if (txt.length <= 280) {
        rawSegs.push({ text: txt, el });
      } else {
        const parts = txt.match(/[^。！？!?\n]{1,240}[。！？!?\n]?/g) || [txt];
        let cur = "";
        for (const pt of parts) {
          if (cur.length + pt.length > 240 && cur) {
            rawSegs.push({ text: cur.trim(), el });
            cur = pt;
          } else {
            cur += pt;
          }
        }
        if (cur.trim()) rawSegs.push({ text: cur.trim(), el });
      }
    }
    if (!rawSegs.length) {
      const raw = (art.innerText || "").trim();
      if (raw) {
        for (const ln of raw.split(/\n+/)) {
          if (ln.trim()) rawSegs.push({ text: ln.trim().slice(0, 260), el: null });
        }
      }
    }

    const firstRawIdx = fromCurrentPage ? _findFirstVisibleRawIndex(rawSegs) : 0;
    const mergeRange = (slice, keepFirstSnappy) => {
      const out = [];
      for (let i = 0; i < slice.length; i++) {
        const item = slice[i];
        const prev = out[out.length - 1];
        const allowMerge = prev && (!keepFirstSnappy || out.length > 1) && (prev.text.length + item.text.length + 1) <= 480;
        if (allowMerge) {
          prev.text += "。" + item.text;
          if (item.el && !prev.els.includes(item.el)) prev.els.push(item.el);
        } else {
          out.push({ text: item.text, el: item.el, els: item.el ? [item.el] : [] });
        }
      }
      return out;
    };

    const beforeSegs = firstRawIdx > 0 ? mergeRange(rawSegs.slice(0, firstRawIdx), false) : [];
    const afterSegs = mergeRange(rawSegs.slice(firstRawIdx), true);
    return {
      segs: beforeSegs.concat(afterSegs),
      startIdx: beforeSegs.length,
    };
  }

  function _fetchNeuralClip(idx, sessionId) {
    if (_ttsPrefetch.has(idx)) return _ttsPrefetch.get(idx);
    const seg = bkState.ttsChunks[idx];
    if (!seg) return Promise.resolve(null);
    const voice = bkState.prefs.tts_voice || "zh-CN-XiaoxiaoNeural";
    const p = fetch("/api/books/tts/speak", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: seg.text, voice, rate: 1.0 }),
    }).then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (sessionId !== _ttsSessionId) return null;
      const url = URL.createObjectURL(blob);
      _ttsBlobUrls.push(url);
      return url;
    });
    _ttsPrefetch.set(idx, p);
    return p;
  }

  function _highlightSpeakingSegment(seg) {
    _clearTtsHighlight();
    const els = (seg?.els && seg.els.length) ? seg.els : (seg?.el ? [seg.el] : []);
    const first = els.find((x) => x && x.isConnected);
    if (!first) return;
    els.forEach((x) => { if (x && x.isConnected) x.classList.add("bk-tts-speaking"); });
    if (bkState.prefs.reading_mode === "paginated") {
      _jumpToElementInStage(first);
    } else {
      try { first.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
    }
  }

  function _updateTtsMediaSession() {
    if (!("mediaSession" in navigator) || !bkState.book) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: bkState.chapterTitle || bkState.book.title || "私人书房有声朗读",
        artist: bkState.book.author || "NovaNAS 私人书房",
        album: bkState.book.title || "",
        artwork: bkState.book.cover_url ? [{ src: bkState.book.cover_url, sizes: "360x480", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.playbackState = bkState.ttsPaused ? "paused" : "playing";
      navigator.mediaSession.setActionHandler("play", () => { if (bkState.ttsPaused) _toggleTtsPause(); });
      navigator.mediaSession.setActionHandler("pause", () => { if (!bkState.ttsPaused) _toggleTtsPause(); });
      navigator.mediaSession.setActionHandler("previoustrack", () => $("#btn-bk-tts-prev")?.click());
      navigator.mediaSession.setActionHandler("nexttrack", () => $("#btn-bk-tts-next")?.click());
      navigator.mediaSession.setActionHandler("stop", () => stopTts());
    } catch (_) {}
  }

  async function _speakNextChunk(sessionId) {
    if (!bkState.ttsActive || sessionId !== _ttsSessionId) return;
    if (bkState.ttsIdx >= bkState.ttsChunks.length) {
      if (bkState.chapter < bkState.chapterTotal - 1) {
        await loadChapter(bkState.chapter + 1);
        if (bkState.ttsActive && sessionId === _ttsSessionId) startTts({ preserveUi: true, fromCurrentPage: false });
      } else {
        stopTts();
        toast("本书已朗读完毕");
      }
      return;
    }

    const idx = bkState.ttsIdx;
    const seg = bkState.ttsChunks[idx];
    const dot = $("#bk-tts-dot");
    const miniDot = $("#bk-tts-mini-dot");
    const statusEl = $("#bk-tts-status");
    _highlightSpeakingSegment(seg);
    _syncTtsPlayIcons();

    if (_ttsEngine === "edge") {
      dot?.classList.add("loading");
      miniDot?.classList.add("loading");
      if (statusEl) statusEl.textContent = `合成中 (${idx + 1}/${bkState.ttsChunks.length})`;
      // Deep 3-segment prefetch (~2-3 minutes buffered in RAM for rock-solid background playback)
      if (idx + 1 < bkState.ttsChunks.length) _fetchNeuralClip(idx + 1, sessionId).catch(() => {});
      if (idx + 2 < bkState.ttsChunks.length) _fetchNeuralClip(idx + 2, sessionId).catch(() => {});
      if (idx + 3 < bkState.ttsChunks.length) _fetchNeuralClip(idx + 3, sessionId).catch(() => {});

      try {
        const blobUrl = await _fetchNeuralClip(idx, sessionId);
        if (!blobUrl || !bkState.ttsActive || sessionId !== _ttsSessionId) return;
        dot?.classList.remove("loading");
        miniDot?.classList.remove("loading");
        if (statusEl) statusEl.textContent = `朗读中 (${idx + 1}/${bkState.ttsChunks.length})`;
        if (!_ttsAudio) _ttsAudio = new Audio();
        const prevBlobUrl = _ttsAudio?.dataset?.blobUrl || "";
        _ttsAudio.dataset.blobUrl = blobUrl;
        _ttsAudio.src = blobUrl;
        if (prevBlobUrl && prevBlobUrl !== blobUrl) {
          try { URL.revokeObjectURL(prevBlobUrl); } catch (_) {}
          const pIdx = _ttsBlobUrls.indexOf(prevBlobUrl);
          if (pIdx >= 0) _ttsBlobUrls.splice(pIdx, 1);
        }
        _ttsAudio.playbackRate = bkState.prefs.tts_rate || 1.15;
        _ttsAudio.onloadedmetadata = () => {
          if ("mediaSession" in navigator && typeof navigator.mediaSession.setPositionState === "function" && Number.isFinite(_ttsAudio.duration) && _ttsAudio.duration > 0) {
            try {
              navigator.mediaSession.setPositionState({
                duration: _ttsAudio.duration,
                playbackRate: _ttsAudio.playbackRate || 1,
                position: Math.min(_ttsAudio.currentTime || 0, _ttsAudio.duration),
              });
            } catch (_) {}
          }
        };
        _ttsAudio.onended = () => {
          try {
            const doneUrl = _ttsAudio.dataset.blobUrl || "";
            if (doneUrl) {
              URL.revokeObjectURL(doneUrl);
              const dIdx = _ttsBlobUrls.indexOf(doneUrl);
              if (dIdx >= 0) _ttsBlobUrls.splice(dIdx, 1);
              _ttsAudio.dataset.blobUrl = "";
            }
          } catch (_) {}
          if (!bkState.ttsActive || sessionId !== _ttsSessionId) return;
          bkState.ttsIdx++;
          _speakNextChunk(sessionId);
        };
        _ttsAudio.onerror = () => {
          if (!bkState.ttsActive || sessionId !== _ttsSessionId) return;
          bkState.ttsIdx++;
          _speakNextChunk(sessionId);
        };
        await _ttsAudio.play();
        _updateTtsMediaSession();
        return;
      } catch (err) {
        // Fallback to browser TTS if neural endpoint unavailable
        _ttsEngine = "browser";
        dot?.classList.remove("loading");
        miniDot?.classList.remove("loading");
        toast("神经语音暂不可用，已自动切回本机朗读");
      }
    }

    // Browser fallback
    if (!window.speechSynthesis) {
      stopTts();
      return;
    }
    const u = new SpeechSynthesisUtterance(seg.text);
    u.lang = /[\u4e00-\u9fff]/.test(seg.text) ? "zh-CN" : "en-US";
    u.rate = bkState.prefs.tts_rate || 1.15;
    u.onend = () => {
      if (!bkState.ttsActive || sessionId !== _ttsSessionId) return;
      bkState.ttsIdx++;
      _speakNextChunk(sessionId);
    };
    u.onerror = () => {
      if (bkState.ttsActive && sessionId === _ttsSessionId) {
        bkState.ttsIdx++;
        _speakNextChunk(sessionId);
      }
    };
    if (statusEl) statusEl.textContent = `本机朗读 (${idx + 1}/${bkState.ttsChunks.length})`;
    window.speechSynthesis.speak(u);
  }

  function startTts(opts = {}) {
    const preserveUi = typeof opts === "boolean" ? opts : Boolean(opts.preserveUi);
    const fromCurrentPage = typeof opts === "boolean" ? !opts : opts.fromCurrentPage !== false;
    const { segs, startIdx } = _collectTtsSegments(fromCurrentPage);
    if (!segs.length) {
      toast("当前章节无可朗读正文");
      return;
    }
    _ttsSessionId++;
    const sid = _ttsSessionId;
    _startTtsKeepAlive();
    if (_ttsAudio) {
      try { _ttsAudio.pause(); } catch (_) {}
    }
    _revokeTtsBlobs();
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    _ttsEngine = "edge";
    bkState.ttsChunks = segs;
    bkState.ttsIdx = Math.max(0, Math.min(segs.length - 1, startIdx));
    bkState.ttsActive = true;
    bkState.ttsPaused = false;
    if (!preserveUi) {
      $("#bk-typo-panel")?.classList.add("hidden");
      $("#btn-bk-typo")?.classList.remove("active");
      $("#bk-drawer")?.classList.add("hidden");
      $("#bk-tts-mini")?.classList.add("hidden");
      $("#bk-tts-bar")?.classList.remove("hidden");
    }
    $("#btn-bk-tts")?.classList.add("active");
    _syncTtsSheetUi();
    _updateTtsMediaSession();
    _speakNextChunk(sid);
  }

  // =========================================================================
  // Page Navigation (Prev/Next Unified for Scroll, Paginated, PDF)
  // =========================================================================
  function stepReader(dir) {
    if (!bkState.open || !bkState.book) return;
    if (bkState.book.format === "pdf") {
      renderPdfPage(bkState.pdfPage + dir);
      return;
    }
    if (bkState.prefs.reading_mode === "paginated") {
      const nextP = bkState.paginatedPage + dir;
      if (nextP >= 0 && nextP < bkState.paginatedTotal) {
        goToPaginatedPage(nextP);
      } else if (dir > 0 && bkState.chapter < bkState.chapterTotal - 1) {
        loadChapter(bkState.chapter + 1);
      } else if (dir < 0 && bkState.chapter > 0) {
        loadChapter(bkState.chapter - 1, { goEnd: true });
      }
      return;
    }
    if (dir > 0 && bkState.chapter < bkState.chapterTotal - 1) loadChapter(bkState.chapter + 1);
    else if (dir < 0 && bkState.chapter > 0) loadChapter(bkState.chapter - 1);
  }

  // =========================================================================
  // Event Listeners
  // =========================================================================
  $("#btn-books-upload")?.addEventListener("click", () => $("#books-upload-inp")?.click());
  $("#books-upload-inp")?.addEventListener("change", (e) => {
    uploadBookFiles(e.target.files);
    e.target.value = "";
  });
  $("#btn-books-refresh")?.addEventListener("click", async () => {
    await loadBooks(true);
    toast("书库已重新扫描");
  });
  $("#btn-books-view")?.addEventListener("click", () => {
    bkState.listView = !bkState.listView;
    $("#btn-books-view").textContent = bkState.listView ? "☰" : "⊞";
    renderBookshelf();
  });
  $("#btn-books-cat-add")?.addEventListener("click", createBookCategory);
  $("#btn-books-cat-rename")?.addEventListener("click", renameCurrentCategory);
  $("#btn-books-cat-del")?.addEventListener("click", deleteCurrentCategory);
  $("#btn-books-select-mode")?.addEventListener("click", () => {
    bkState.selectMode = !bkState.selectMode;
    if (!bkState.selectMode) bkState.selectedIds.clear();
    renderBookshelf();
  });
  $("#btn-books-batch-done")?.addEventListener("click", () => {
    bkState.selectMode = false;
    bkState.selectedIds.clear();
    renderBookshelf();
  });
  $("#btn-books-batch-all")?.addEventListener("click", () => {
    const visible = _getFilteredBooks();
    const allSelected = visible.length > 0 && visible.every((b) => bkState.selectedIds.has(b.id));
    if (allSelected) visible.forEach((b) => bkState.selectedIds.delete(b.id));
    else visible.forEach((b) => bkState.selectedIds.add(b.id));
    renderBookshelf();
  });
  $("#btn-books-fav-only")?.addEventListener("click", () => {
    const on = bkState.filter !== "favorite";
    bkState.filter = on ? "favorite" : "all";
    const btn = $("#btn-books-fav-only");
    btn?.classList.toggle("active", on);
    btn?.setAttribute("aria-pressed", on ? "true" : "false");
    renderBookshelf();
  });
  $("#books-search-inp")?.addEventListener("input", (e) => {
    bkState.query = e.target.value || "";
    renderBookshelf();
  });
  $("#books-sort-sel")?.addEventListener("change", (e) => {
    bkState.sort = e.target.value || "recent";
    renderBookshelf();
  });

  // Drag & drop book upload on #page-books
  const booksPageEl = $("#page-books");
  if (booksPageEl) {
    let dragDepth = 0;
    booksPageEl.addEventListener("dragenter", (e) => {
      if (bkState.open) return;
      e.preventDefault();
      dragDepth++;
      $("#books-drop-overlay")?.classList.remove("hidden");
    });
    booksPageEl.addEventListener("dragover", (e) => { if (!bkState.open) e.preventDefault(); });
    booksPageEl.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) $("#books-drop-overlay")?.classList.add("hidden");
    });
    booksPageEl.addEventListener("drop", (e) => {
      if (bkState.open) return;
      e.preventDefault();
      dragDepth = 0;
      $("#books-drop-overlay")?.classList.add("hidden");
      if (e.dataTransfer?.files?.length) uploadBookFiles(e.dataTransfer.files);
    });
  }

  // Reader HUD controls & Fullscreen sync
  function _syncMobileAutoFsBtn() {
    const btn = $("#btn-bk-autofull");
    if (!btn) return;
    const on = localStorage.getItem("novanas_books_mobile_autofull") === "1";
    btn.classList.toggle("active", on);
    btn.textContent = on ? "已开启" : "已关闭";
  }
  function _syncFullscreenButtons() {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const readerBtn = $("#btn-bk-fs");
    if (readerBtn) {
      readerBtn.classList.toggle("active", isFs);
      readerBtn.title = isFs ? "退出全屏" : "进入全屏";
    }
    _syncMobileAutoFsBtn();
    if (bkState.open && typeof syncNavGuard === "function") syncNavGuard();
  }
  $("#btn-bk-fs")?.addEventListener("click", () => window.__novanasToggleFullscreen?.());
  $("#btn-bk-autofull")?.addEventListener("click", () => {
    const next = localStorage.getItem("novanas_books_mobile_autofull") !== "1";
    try { localStorage.setItem("novanas_books_mobile_autofull", next ? "1" : "0"); } catch (_) {}
    _syncMobileAutoFsBtn();
    if (next) {
      window.__novanasTryBooksFullscreen?.();
      toast("已开启：手机打开书籍时自动全屏");
    } else {
      window.__novanasExitBooksAutoFullscreen?.();
      toast("已关闭：仅手动点击全屏按钮时全屏");
    }
  });
  document.addEventListener("fullscreenchange", _syncFullscreenButtons);
  document.addEventListener("webkitfullscreenchange", _syncFullscreenButtons);
  _syncFullscreenButtons();

  // Show iOS Safari standalone PWA fullscreen tip only on non-standalone iOS Safari
  (() => {
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    const isStandalone = window.navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)")?.matches;
    if (isIos && !isStandalone && localStorage.getItem("novanas_ios_fs_tip_dismissed") !== "1") {
      $("#books-ios-fs-tip")?.classList.remove("hidden");
    }
    $("#btn-books-ios-tip-close")?.addEventListener("click", () => {
      $("#books-ios-fs-tip")?.classList.add("hidden");
      try { localStorage.setItem("novanas_ios_fs_tip_dismissed", "1"); } catch (_) {}
    });
  })();

  function handleReaderBackStep() {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      window.__novanasBooksAutoFsActive = false;
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
      return;
    }
    closeBookReader();
  }

  $("#btn-bk-back")?.addEventListener("click", handleReaderBackStep);
  $("#btn-bk-typo")?.addEventListener("click", () => {
    $("#bk-drawer")?.classList.add("hidden");
    if (!$("#bk-tts-bar")?.classList.contains("hidden")) {
      $("#bk-tts-bar")?.classList.add("hidden");
      if (bkState.ttsActive) $("#bk-tts-mini")?.classList.remove("hidden");
    }
    const panel = $("#bk-typo-panel");
    const willOpen = panel?.classList.contains("hidden");
    panel?.classList.toggle("hidden", !willOpen);
    $("#btn-bk-typo")?.classList.toggle("active", !!willOpen);
    if (willOpen) {
      ensureBookFontLoaded("kai");
      ensureBookFontLoaded("zhuque");
      ensureBookFontLoaded("fzkai");
      ensureBookFontLoaded("xingkai");
    }
  });
  $("#btn-bk-typo-close")?.addEventListener("click", () => {
    $("#bk-typo-panel")?.classList.add("hidden");
    $("#btn-bk-typo")?.classList.remove("active");
  });
  $("#btn-bk-night-quick")?.addEventListener("click", () => {
    const isDark = bkState.prefs.theme === "obsidian" || bkState.prefs.theme === "amoled";
    bkState.prefs.theme = isDark ? (bkState.lastLightTheme || "parchment") : "obsidian";
    bkState.prefs.pdf_night = !isDark;
    applyReaderPrefs(true);
  });
  $("#btn-bk-drawer")?.addEventListener("click", () => openDrawerTab("toc"));
  $("#btn-bk-search")?.addEventListener("click", () => openDrawerTab("search"));
  $("#btn-bk-drawer-close")?.addEventListener("click", () => $("#bk-drawer")?.classList.add("hidden"));
  $$("#bk-drawer-tabs .bk-dtab").forEach((b) => b.addEventListener("click", () => openDrawerTab(b.dataset.dtab)));
  $("#btn-bk-search-go")?.addEventListener("click", runInBookSearch);
  $("#bk-search-inp")?.addEventListener("keydown", (e) => { if (e.key === "Enter") runInBookSearch(); });

  $("#btn-bk-bm")?.addEventListener("click", async () => {
    if (!bkState.book) return;
    const { scrollPct } = computeOverallProgress();
    const excerpt = bkState.book.format === "pdf"
      ? `第 ${bkState.pdfPage} 页`
      : (($("#bk-article")?.innerText || "").trim().slice(0, 72));
    try {
      const res = await api("/api/books/bookmark", {
        method: "POST",
        body: JSON.stringify({
          id: bkState.book.id,
          action: "add",
          chapter: bkState.chapter,
          page: bkState.pdfPage,
          scroll_pct: scrollPct,
          chapter_title: bkState.chapterTitle || (bkState.book.format === "pdf" ? `第 ${bkState.pdfPage} 页` : ""),
          excerpt,
        }),
      });
      bkState.book.bookmarks = res.bookmarks || [];
      toast("🔖 已添加书签");
    } catch (err) {
      toast(`添加书签失败：${err.message}`);
    }
  });

  $("#btn-bk-export-memo")?.addEventListener("click", async () => {
    if (!bkState.book) return;
    const hls = bkState.book.highlights || [];
    const bms = bkState.book.bookmarks || [];
    if (!hls.length && !bms.length) {
      toast("暂无可导出的划线或书签");
      return;
    }
    const lines = [`# ${bkState.book.title} · 读书摘要`, ""];
    if (bkState.book.author) lines.push(`> 作者：${bkState.book.author}`, "");
    if (hls.length) {
      lines.push("## 划线与批注", "");
      hls.forEach((h) => {
        const ch = Number(h.chapter || 0);
        const qSnip = String(h.quote || "").replace(/\s+/g, " ").trim().slice(0, 24);
        const link = `#novanas-book?id=${encodeURIComponent(bkState.book.id)}&ch=${ch}&q=${encodeURIComponent(qSnip)}`;
        lines.push(`### [${h.chapter_title || `第 ${ch + 1} 章`} ↗](${link})`, `> ${h.quote}`);
        if (h.note) lines.push("", `**笔记**：${h.note}`);
        lines.push("");
      });
    }
    if (bms.length) {
      lines.push("## 书签", "");
      bms.forEach((b) => {
        const link = bkState.book.format === "pdf"
          ? `#novanas-book?id=${encodeURIComponent(bkState.book.id)}&page=${Number(b.page || 1)}`
          : `#novanas-book?id=${encodeURIComponent(bkState.book.id)}&ch=${Number(b.chapter || 0)}&sp=${Number(b.scroll_pct || 0).toFixed(2)}`;
        lines.push(`- [${b.chapter_title || `第 ${b.page || 1} 页`} ↗](${link})：${b.excerpt || ""}`);
      });
    }
    try {
      await api("/api/memos/save", {
        method: "POST",
        body: JSON.stringify({ title: `${bkState.book.title}-读书摘要`, content: lines.join("\n"), folder: "读书", tags: ["读书摘要"] }),
      });
      toast("✦ 已导出到「备忘录 → 读书」");
    } catch (err) {
      toast(`导出失败：${err.message}`);
    }
  });

  // Prev/Next & Progress slider
  $("#btn-bk-prev")?.addEventListener("click", () => {
    if (bkState.book?.format === "pdf") renderPdfPage(bkState.pdfPage - 1);
    else if (bkState.chapter > 0) loadChapter(bkState.chapter - 1);
  });
  $("#btn-bk-next")?.addEventListener("click", () => {
    if (bkState.book?.format === "pdf") renderPdfPage(bkState.pdfPage + 1);
    else if (bkState.chapter < bkState.chapterTotal - 1) loadChapter(bkState.chapter + 1);
  });
  $("#btn-bk-ch-prev")?.addEventListener("click", () => { if (bkState.chapter > 0) loadChapter(bkState.chapter - 1); });
  $("#btn-bk-ch-next")?.addEventListener("click", () => { if (bkState.chapter < bkState.chapterTotal - 1) loadChapter(bkState.chapter + 1); });
  $("#bk-progress-slider")?.addEventListener("change", (e) => {
    const v = Number(e.target.value || 0);
    if (bkState.book?.format === "pdf") renderPdfPage(v);
    else loadChapter(v);
  });

  // Typography panel bindings
  $$("#bk-theme-swatches .bk-swatch").forEach((b) => b.addEventListener("click", () => {
    bkState.prefs.theme = b.dataset.bkt;
    bkState.prefs.pdf_night = (bkState.prefs.theme === "obsidian" || bkState.prefs.theme === "amoled");
    applyReaderPrefs(true);
  }));
  $$("#bk-mode-seg .bk-seg-btn").forEach((b) => b.addEventListener("click", () => { bkState.prefs.reading_mode = b.dataset.bkm; applyReaderPrefs(true); }));
  $$("#bk-font-seg .bk-seg-btn").forEach((b) => b.addEventListener("click", () => { bkState.prefs.font_family = b.dataset.bkf; applyReaderPrefs(true); }));
  $("#btn-bk-font-dec")?.addEventListener("click", () => { bkState.prefs.font_size = Math.max(14, (bkState.prefs.font_size || 19) - 1); applyReaderPrefs(true); });
  $("#btn-bk-font-inc")?.addEventListener("click", () => { bkState.prefs.font_size = Math.min(28, (bkState.prefs.font_size || 19) + 1); applyReaderPrefs(true); });
  $("#bk-size-range")?.addEventListener("input", (e) => { bkState.prefs.font_size = Number(e.target.value); applyReaderPrefs(true); });
  $("#bk-lh-range")?.addEventListener("input", (e) => { bkState.prefs.line_height = Number(e.target.value); applyReaderPrefs(true); });
  $("#bk-width-range")?.addEventListener("input", (e) => { bkState.prefs.page_width = Number(e.target.value); applyReaderPrefs(true); });
  $("#bk-bright-range")?.addEventListener("input", (e) => { bkState.prefs.brightness = Number(e.target.value); applyReaderPrefs(true); });
  $("#btn-bk-indent")?.addEventListener("click", () => { bkState.prefs.indent = bkState.prefs.indent === false; applyReaderPrefs(true); });
  $("#bk-toc-filter")?.addEventListener("input", (e) => { bkState.tocFilter = e.target.value || ""; renderTocDrawer(); });
  $("#btn-bk-toc-rev")?.addEventListener("click", () => {
    bkState.tocReverse = !bkState.tocReverse;
    $("#btn-bk-toc-rev")?.classList.toggle("active", bkState.tocReverse);
    renderTocDrawer();
  });
  $("#btn-bk-fn-close")?.addEventListener("click", () => $("#bk-footnote-pop")?.classList.add("hidden"));
  $("#btn-bk-fn-jump")?.addEventListener("click", () => {
    const anc = bkState.fnJumpAnchor;
    $("#bk-footnote-pop")?.classList.add("hidden");
    if (anc) {
      const el = _findAnchorElement($("#bk-article"), anc);
      if (el) _jumpToElementInStage(el);
    }
  });
  $("#bk-img-lightbox")?.addEventListener("click", () => $("#bk-img-lightbox")?.classList.add("hidden"));

  // Intercept EVERY internal EPUB TOC / footnote link & illustration click inside #bk-article!
  $("#bk-article")?.addEventListener("click", (e) => {
    // 1. Illustration fullscreen zoom lightbox (WeRead style)
    const img = e.target.closest("img");
    if (img && img.src && !e.target.closest("a")) {
      e.preventDefault();
      e.stopPropagation();
      const lb = $("#bk-img-lightbox");
      const pic = $("#bk-img-lightbox-pic");
      if (lb && pic) {
        pic.src = img.src;
        lb.classList.remove("hidden");
      }
      return;
    }

    // 2. Internal TOC / cross-chapter / footnote link handler (prevents 404 Error response forever!)
    const link = e.target.closest("a");
    if (!link) return;
    const rawHref = (link.getAttribute("href") || "").trim();
    if (/^https?:\/\//i.test(rawHref) || /^mailto:/i.test(rawHref)) {
      return; // allow external links in new tab
    }
    e.preventDefault();
    e.stopPropagation();

    const chAttr = link.dataset.bkCh;
    const ancAttr = link.dataset.bkAnchor || (rawHref.startsWith("#") && rawHref !== "#bk-jump" ? rawHref.slice(1) : "");
    if (chAttr !== undefined && chAttr !== "") {
      const targetCh = Number(chAttr);
      if (!Number.isNaN(targetCh) && targetCh >= 0 && targetCh < bkState.chapterTotal) {
        if (targetCh === bkState.chapter && ancAttr) {
          if (_showOrJumpAnchor(ancAttr)) return;
        } else {
          loadChapter(targetCh, { anchor: ancAttr });
          return;
        }
      }
    }
    if (ancAttr && _showOrJumpAnchor(ancAttr)) return;
    toast("该书内链接无法定位，建议使用右侧「📑 目录」跳转");
  });

  // PDF zoom & night controls
  $("#btn-pdf-zoom-out")?.addEventListener("click", () => { bkState.pdfZoomMode = "custom"; bkState.pdfScale = Math.max(0.5, bkState.pdfScale - 0.2); renderPdfPage(bkState.pdfPage); });
  $("#btn-pdf-zoom-in")?.addEventListener("click", () => { bkState.pdfZoomMode = "custom"; bkState.pdfScale = Math.min(3.0, bkState.pdfScale + 0.2); renderPdfPage(bkState.pdfPage); });
  $("#btn-pdf-fit-w")?.addEventListener("click", () => { bkState.pdfZoomMode = "fit-width"; $("#btn-pdf-fit-w")?.classList.add("active"); $("#btn-pdf-fit-p")?.classList.remove("active"); renderPdfPage(bkState.pdfPage); });
  $("#btn-pdf-fit-p")?.addEventListener("click", () => { bkState.pdfZoomMode = "fit-page"; $("#btn-pdf-fit-p")?.classList.add("active"); $("#btn-pdf-fit-w")?.classList.remove("active"); renderPdfPage(bkState.pdfPage); });
  $("#btn-pdf-night")?.addEventListener("click", () => { bkState.prefs.pdf_night = !bkState.prefs.pdf_night; applyReaderPrefs(true); });

  // =========================================================================
  // Reader Floating AI Companion (Explain / Translate / Deep Dive / Follow-up)
  // =========================================================================
  const bkAiState = {
    open: false,
    quote: "",
    context: "",
    action: "explain",
    history: [], // [{role, content}]
    lastReply: "",
    abortCtrl: null,
    streaming: false,
  };

  function _extractSelectionContext(sel) {
    try {
      const node = sel?.anchorNode;
      const el = node?.nodeType === 3 ? node.parentElement : node;
      const block = el?.closest?.("p, blockquote, li, div, h1, h2, h3, h4");
      const txt = (block?.textContent || "").replace(/\s+/g, " ").trim();
      return txt.slice(0, 1200);
    } catch (_) {
      return "";
    }
  }

  function _renderAiMiniMd(raw) {
    const safe = esc(raw || "");
    const lines = safe.split(/\r?\n/);
    const out = [];
    let inUl = false;
    for (const line of lines) {
      const trimmed = line.trim();
      const fmt = (s) => s
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      if (/^[-*•]\s+/.test(trimmed)) {
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${fmt(trimmed.replace(/^[-*•]\s+/, ""))}</li>`);
      } else {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (trimmed) out.push(`<p>${fmt(trimmed)}</p>`);
      }
    }
    if (inUl) out.push("</ul>");
    return out.join("") || `<span class="bk-ai-typing">思考中</span>`;
  }

  function _syncBkAiControls() {
    const hasReply = Boolean(bkAiState.lastReply.trim());
    $("#btn-bk-ai-save-note")?.classList.toggle("hidden", !hasReply);
    $("#btn-bk-ai-save-memo")?.classList.toggle("hidden", !hasReply);
    $("#btn-bk-ai-copy")?.classList.toggle("hidden", !hasReply);
    const sendBtn = $("#btn-bk-ai-send");
    sendBtn?.classList.toggle("is-streaming", bkAiState.streaming);
    $("#bk-ai-send-ico")?.classList.toggle("hidden", bkAiState.streaming);
    $("#bk-ai-stop-ico")?.classList.toggle("hidden", !bkAiState.streaming);
    $$("#bk-ai-float .bk-ai-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.aiAct === bkAiState.action);
    });
  }

  function _stopBkAiStream() {
    if (bkAiState.abortCtrl) {
      try { bkAiState.abortCtrl.abort(); } catch (_) {}
      bkAiState.abortCtrl = null;
    }
    bkAiState.streaming = false;
    _syncBkAiControls();
  }

  function closeReaderAiFloat() {
    _stopBkAiStream();
    bkAiState.open = false;
    $("#bk-ai-float")?.classList.add("hidden");
  }

  async function _runReaderAiStream({ action = "explain", question = "", resetHistory = false } = {}) {
    _stopBkAiStream();
    if (resetHistory) {
      bkAiState.history = [];
      bkAiState.lastReply = "";
      const box = $("#bk-ai-messages");
      if (box) box.innerHTML = "";
    }
    bkAiState.action = action;
    bkAiState.streaming = true;
    const ctrl = new AbortController();
    bkAiState.abortCtrl = ctrl;
    _syncBkAiControls();

    const box = $("#bk-ai-messages");
    if (box && question) {
      const uDiv = document.createElement("div");
      uDiv.className = "bk-ai-msg is-user";
      uDiv.textContent = question;
      box.appendChild(uDiv);
    }

    const aDiv = document.createElement("div");
    aDiv.className = "bk-ai-msg is-assistant";
    aDiv.innerHTML = `<span class="bk-ai-typing">AI 正在解析…</span>`;
    if (box) {
      box.appendChild(aDiv);
      box.scrollTop = box.scrollHeight;
    }

    let acc = "";
    try {
      const resp = await fetch("/api/ai/reader/stream", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          action,
          selected_text: bkAiState.quote,
          context: bkAiState.context,
          book_title: bkState.book?.title || bkState.book?.filename || "",
          author: bkState.book?.author || "",
          chapter_title: bkState.chapterTitle || "",
          question,
          history: bkAiState.history,
        }),
      });
      if (!resp.ok || !resp.body) {
        let msg = `HTTP ${resp.status}`;
        try {
          const j = await resp.json();
          if (j?.error) msg = j.error;
        } catch (_) {}
        throw new Error(msg);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;
          let ev = null;
          try { ev = JSON.parse(line.slice(5).trim()); } catch (_) {}
          if (!ev) continue;
          if (ev.type === "delta" && ev.text) {
            acc += ev.text;
            aDiv.innerHTML = _renderAiMiniMd(acc);
            if (box) box.scrollTop = box.scrollHeight;
          } else if (ev.type === "error") {
            throw new Error(ev.error || "AI 请求失败");
          }
        }
      }

      if (acc.trim()) {
        const promptLabel = question || ({ explain: "详解选中内容", translate: "翻译选中内容", deep: "深入赏析选中内容" }[action] || "解析");
        bkAiState.history.push({ role: "user", content: promptLabel });
        bkAiState.history.push({ role: "assistant", content: acc.trim() });
        bkAiState.lastReply = acc.trim();
      } else {
        aDiv.innerHTML = `<span style="opacity:.65">未收到回复，请重试。</span>`;
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        aDiv.classList.add("is-error");
        aDiv.textContent = `解析失败：${err.message || err}`;
      } else if (!acc.trim()) {
        aDiv.remove();
      }
    } finally {
      if (bkAiState.abortCtrl === ctrl) bkAiState.abortCtrl = null;
      bkAiState.streaming = false;
      _syncBkAiControls();
    }
  }

  function openReaderAiFloat(initialAction = "explain") {
    const sel = window.getSelection();
    const quote = (bkState.selText || sel?.toString() || "").trim().slice(0, 1200);
    if (!quote) {
      toast("请先选中一段正文");
      return;
    }
    const ctx = _extractSelectionContext(sel);
    bkAiState.quote = quote;
    bkAiState.context = ctx;
    bkAiState.open = true;
    const qEl = $("#bk-ai-quote-text");
    if (qEl) qEl.textContent = `「${quote}」`;
    $("#bk-ai-float")?.classList.remove("hidden");
    _hideSelectionBar(true);
    _runReaderAiStream({ action: initialAction, resetHistory: true });
  }

  // Selection popover actions (keep selection alive on pointerdown/touchstart)
  const selBarEl = $("#bk-sel-bar");
  selBarEl?.addEventListener("pointerdown", (e) => {
    _selBarPointerDown = true;
    e.stopPropagation();
  });
  selBarEl?.addEventListener("mousedown", (e) => {
    e.preventDefault(); // prevent clearing native selection before click fires
    e.stopPropagation();
  });
  window.addEventListener("pointerup", () => {
    if (_selBarPointerDown) setTimeout(() => { _selBarPointerDown = false; }, 120);
  });
  $$("#bk-sel-bar .bk-hl-dot").forEach((d) => d.addEventListener("click", () => saveHighlight(d.dataset.hlColor || "gold")));
  $("#btn-bk-sel-ai")?.addEventListener("click", () => openReaderAiFloat("explain"));
  $("#btn-bk-sel-memo")?.addEventListener("click", () => saveSelectionToMemo());
  $("#btn-bk-sel-note")?.addEventListener("click", () => {
    const note = window.prompt("写下你的读书笔记：", "");
    if (note !== null) saveHighlight("gold", note.trim());
  });
  $("#btn-bk-sel-copy")?.addEventListener("click", () => {
    if (bkState.selText) copyText(bkState.selText);
    _hideSelectionBar(true);
  });
  $("#btn-bk-sel-close")?.addEventListener("click", () => _hideSelectionBar(true));

  // Reader AI floating window events
  $("#bk-ai-float")?.addEventListener("click", (e) => e.stopPropagation());
  $("#btn-bk-ai-close")?.addEventListener("click", closeReaderAiFloat);
  $$("#bk-ai-float .bk-ai-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.aiAct || "explain";
      _runReaderAiStream({ action: act, resetHistory: true });
    });
  });
  $("#bk-ai-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (bkAiState.streaming) {
      _stopBkAiStream();
      return;
    }
    const inp = $("#bk-ai-input");
    const q = (inp?.value || "").trim();
    if (!q) return;
    inp.value = "";
    _runReaderAiStream({ action: "ask", question: q, resetHistory: false });
  });
  $("#btn-bk-ai-copy")?.addEventListener("click", () => {
    if (bkAiState.lastReply) copyText(bkAiState.lastReply);
  });
  $("#btn-bk-ai-save-note")?.addEventListener("click", async () => {
    if (!bkAiState.quote || !bkAiState.lastReply) return;
    bkState.selText = bkAiState.quote;
    await saveHighlight("gold", `[AI伴读] ${bkAiState.lastReply.slice(0, 600)}`);
  });
  $("#btn-bk-ai-save-memo")?.addEventListener("click", async () => {
    if (!bkAiState.quote || !bkAiState.lastReply) return;
    bkState.selText = bkAiState.quote;
    await saveSelectionToMemo(`AI解析：${bkAiState.lastReply}`);
  });

  // Suppress native Android Chrome context menu hijack on long-press inside reader text
  $("#bk-article")?.addEventListener("contextmenu", (e) => {
    if (bkState.open && bkState.book?.format !== "pdf") {
      e.preventDefault();
      setTimeout(checkTextSelection, 60);
    }
  });
  // Crucial for mobile: dragging blue selection handles fires selectionchange, NOT touchend!
  document.addEventListener("selectionchange", () => {
    if (!bkState.open || bkState.book?.format === "pdf" || _selBarPointerDown) return;
    clearTimeout(_selChangeTimer);
    _selChangeTimer = setTimeout(checkTextSelection, 140);
  });

  // TTS controls (Unified Bottom Sheet + Mini Pill + Sleep Timer + Voice Grid)
  function _toggleTtsPause() {
    if (!bkState.ttsActive) return;
    if (_ttsEngine === "edge" && _ttsAudio) {
      if (bkState.ttsPaused) {
        _startTtsKeepAlive();
        _ttsAudio.play().catch(() => {});
        bkState.ttsPaused = false;
      } else {
        _ttsAudio.pause();
        _pauseTtsKeepAlive();
        bkState.ttsPaused = true;
      }
      _syncTtsPlayIcons();
      _updateTtsMediaSession();
      return;
    }
    if (!window.speechSynthesis) return;
    if (bkState.ttsPaused) {
      _startTtsKeepAlive();
      window.speechSynthesis.resume();
      bkState.ttsPaused = false;
    } else {
      window.speechSynthesis.pause();
      _pauseTtsKeepAlive();
      bkState.ttsPaused = true;
    }
    _syncTtsPlayIcons();
    _updateTtsMediaSession();
  }

  $("#btn-bk-tts")?.addEventListener("click", () => {
    if (!bkState.ttsActive) {
      startTts();
    } else {
      const sheet = $("#bk-tts-bar");
      const opening = sheet?.classList.contains("hidden");
      if (opening) {
        $("#bk-typo-panel")?.classList.add("hidden");
        $("#btn-bk-typo")?.classList.remove("active");
        $("#bk-tts-mini")?.classList.add("hidden");
        sheet.classList.remove("hidden");
      } else {
        sheet?.classList.add("hidden");
        $("#bk-tts-mini")?.classList.remove("hidden");
      }
    }
  });
  $("#btn-bk-tts-collapse")?.addEventListener("click", () => {
    $("#bk-tts-bar")?.classList.add("hidden");
    if (bkState.ttsActive) $("#bk-tts-mini")?.classList.remove("hidden");
  });
  $("#btn-bk-tts-expand")?.addEventListener("click", () => {
    $("#bk-tts-mini")?.classList.add("hidden");
    $("#bk-typo-panel")?.classList.add("hidden");
    $("#btn-bk-typo")?.classList.remove("active");
    $("#bk-tts-bar")?.classList.remove("hidden");
  });
  $("#btn-bk-tts-stop")?.addEventListener("click", stopTts);
  $("#btn-bk-tts-play")?.addEventListener("click", _toggleTtsPause);
  $("#btn-bk-tts-mini-play")?.addEventListener("click", _toggleTtsPause);
  $("#btn-bk-tts-prev")?.addEventListener("click", () => {
    if (!bkState.ttsActive) return;
    bkState.ttsIdx = Math.max(0, bkState.ttsIdx - 1);
    bkState.ttsPaused = false;
    _ttsSessionId++;
    if (_ttsAudio) { try { _ttsAudio.pause(); } catch (_) {} }
    _syncTtsPlayIcons();
    _speakNextChunk(_ttsSessionId);
  });
  $("#btn-bk-tts-next")?.addEventListener("click", () => {
    if (!bkState.ttsActive) return;
    bkState.ttsIdx = Math.min(bkState.ttsChunks.length - 1, bkState.ttsIdx + 1);
    bkState.ttsPaused = false;
    _ttsSessionId++;
    if (_ttsAudio) { try { _ttsAudio.pause(); } catch (_) {} }
    _syncTtsPlayIcons();
    _speakNextChunk(_ttsSessionId);
  });
  $$("#bk-tts-voices .bk-voice-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      bkState.prefs.tts_voice = btn.dataset.tvoice || "zh-CN-XiaoxiaoNeural";
      applyReaderPrefs(true);
      _syncTtsSheetUi();
      if (bkState.ttsActive) {
        const keepIdx = bkState.ttsIdx;
        _ttsSessionId++;
        const sid = _ttsSessionId;
        if (_ttsAudio) { try { _ttsAudio.pause(); } catch (_) {} }
        _revokeTtsBlobs();
        _ttsEngine = "edge";
        bkState.ttsIdx = keepIdx;
        bkState.ttsPaused = false;
        _syncTtsPlayIcons();
        _speakNextChunk(sid);
      }
    });
  });
  $$("#bk-tts-rates .bk-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = Number(btn.dataset.trate || 1.15);
      bkState.prefs.tts_rate = next;
      applyReaderPrefs(true);
      _syncTtsSheetUi();
      if (_ttsEngine === "edge" && _ttsAudio) {
        _ttsAudio.playbackRate = next;
      } else if (bkState.ttsActive && window.speechSynthesis) {
        window.speechSynthesis.cancel();
        _speakNextChunk(_ttsSessionId);
      }
    });
  });
  $$("#bk-tts-sleeps .bk-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mins = Number(btn.dataset.tsleep || 0);
      _clearTtsSleep();
      if (mins > 0) {
        _ttsSleepMins = mins;
        _ttsSleepTimer = setTimeout(() => {
          stopTts();
          toast(`定时 ${mins} 分钟已到，已自动停止听书`);
        }, mins * 60 * 1000);
        toast(`已设定 ${mins} 分钟后自动停止`);
      }
      _syncTtsSheetUi();
    });
  });

  // Reading stage interactions (tap zones, scroll progress, selection, swipe)
  const textStage = $("#bk-text-stage");
  let _bkScrollRaf = null;
  textStage?.addEventListener("scroll", () => {
    if (!bkState.open || bkState.prefs.reading_mode === "paginated") return;
    if (_bkScrollRaf !== null) return;
    _bkScrollRaf = requestAnimationFrame(() => {
      _bkScrollRaf = null;
      updateProgressUi();
      scheduleSaveProgress();
    });
  }, { passive: true });
  textStage?.addEventListener("mouseup", () => setTimeout(checkTextSelection, 20));
  textStage?.addEventListener("touchend", () => setTimeout(checkTextSelection, 80));

  let touchStartX = 0, touchStartY = 0, touchDragging = false, touchMoved = false;
  $("#bk-stage")?.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchDragging = false;
      touchMoved = false;
    }
  }, { passive: true });
  $("#bk-stage")?.addEventListener("touchmove", (e) => {
    if (!bkState.open || e.touches.length !== 1) return;
    if (bkState.book?.format === "pdf" || bkState.prefs.reading_mode !== "paginated") return;
    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;
    if (!touchDragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      touchDragging = true;
      $("#bk-article")?.classList.add("is-dragging");
    }
    if (touchDragging) {
      touchMoved = true;
      const art = $("#bk-article");
      if (art) {
        const base = -bkState.paginatedPage * bkState.paginatedStride;
        art.style.transform = `translate3d(${base + dx}px, 0, 0)`;
      }
    }
  }, { passive: true });
  $("#bk-stage")?.addEventListener("touchend", (e) => {
    if (!bkState.open || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (touchDragging) {
      touchDragging = false;
      $("#bk-article")?.classList.remove("is-dragging");
      if (Math.abs(dx) > 46) {
        stepReader(dx < 0 ? 1 : -1);
      } else {
        goToPaginatedPage(bkState.paginatedPage, false);
      }
      return;
    }
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (bkState.book?.format === "pdf" || bkState.prefs.reading_mode === "paginated") {
        stepReader(dx < 0 ? 1 : -1);
      }
    }
  }, { passive: true });

  // Desktop mouse wheel / trackpad page turning (Paginated EPUB/MOBI/TXT + PDF + Ctrl-Zoom)
  let _bkLastWheelTurn = 0;
  let _bkWheelEdgeAccum = 0;
  $("#bk-stage")?.addEventListener("wheel", (e) => {
    if (!bkState.open) return;
    if (e.target.closest("#bk-drawer, #bk-typo-panel, #bk-tts-bar, #bk-tts-mini, #bk-footnote-pop, #bk-ai-float")) return;
    const isPdf = bkState.book?.format === "pdf";

    // Ctrl/Meta + Wheel zooms PDF smoothly
    if (isPdf && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      bkState.pdfZoomMode = "custom";
      bkState.pdfScale = Math.max(0.5, Math.min(3.0, bkState.pdfScale + (e.deltaY < 0 ? 0.15 : -0.15)));
      renderPdfPage(bkState.pdfPage);
      return;
    }

    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 4) return;
    const now = performance.now();

    // 1. Paginated mode: every wheel flick turns 1 page smoothly
    if (!isPdf && bkState.prefs.reading_mode === "paginated") {
      e.preventDefault();
      if (now - _bkLastWheelTurn < 220) return;
      _bkLastWheelTurn = now;
      stepReader(delta > 0 ? 1 : -1);
      return;
    }

    // 2. PDF mode: turn page directly if fits vertically, or seamlessly when wheeling past top/bottom edge
    if (isPdf) {
      const wrap = $("#bk-pdf-canvas-wrap");
      if (!wrap) return;
      const fits = wrap.scrollHeight <= wrap.clientHeight + 6;
      const atTop = wrap.scrollTop <= 2;
      const atBot = wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 4;
      if (fits || (delta > 0 && atBot) || (delta < 0 && atTop)) {
        e.preventDefault();
        if (now - _bkLastWheelTurn < 280) return;
        if (!fits) {
          _bkWheelEdgeAccum += delta;
          if (Math.abs(_bkWheelEdgeAccum) < 80) return;
          _bkWheelEdgeAccum = 0;
        }
        _bkLastWheelTurn = now;
        stepReader(delta > 0 ? 1 : -1);
      } else {
        _bkWheelEdgeAccum = 0;
      }
    }
  }, { passive: false });

  $("#bk-stage")?.addEventListener("click", (e) => {
    if (!bkState.open) return;
    if (touchMoved) { touchMoved = false; return; }
    if (e.target.closest("a, img, button, input, .bk-pdf-toolbar, .bk-sel-bar, .bk-tts-sheet, .bk-tts-mini, .bk-footnote-pop, .bk-ai-float")) return;
    if ((window.getSelection()?.toString() || "").trim()) return;
    const typoOpen = !$("#bk-typo-panel")?.classList.contains("hidden");
    const ttsOpen = !$("#bk-tts-bar")?.classList.contains("hidden");
    const fnOpen = !$("#bk-footnote-pop")?.classList.contains("hidden");
    const aiOpen = !$("#bk-ai-float")?.classList.contains("hidden");
    if (typoOpen || ttsOpen || fnOpen || aiOpen) {
      $("#bk-typo-panel")?.classList.add("hidden");
      $("#btn-bk-typo")?.classList.remove("active");
      if (ttsOpen) {
        $("#bk-tts-bar")?.classList.add("hidden");
        if (bkState.ttsActive) $("#bk-tts-mini")?.classList.remove("hidden");
      }
      $("#bk-footnote-pop")?.classList.add("hidden");
      if (aiOpen) closeReaderAiFloat();
      return;
    }
    const xRatio = e.clientX / Math.max(1, window.innerWidth);
    if (bkState.prefs.reading_mode === "paginated" || bkState.book?.format === "pdf") {
      // Both left-hand and right-hand edge taps advance forward; swipe right to go back.
      if (xRatio < 0.26 || xRatio > 0.74) { stepReader(1); return; }
    }
    $("#book-reader-overlay")?.classList.toggle("hud-hidden");
  });

  // Keyboard shortcuts while reader is open
  window.addEventListener("keydown", (e) => {
    if (!bkState.open) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea") return;
    if (e.key === "Escape") {
      if (!$("#bk-ai-float")?.classList.contains("hidden")) { closeReaderAiFloat(); return; }
      if (!$("#bk-img-lightbox")?.classList.contains("hidden")) { $("#bk-img-lightbox").classList.add("hidden"); return; }
      if (!$("#bk-footnote-pop")?.classList.contains("hidden")) { $("#bk-footnote-pop").classList.add("hidden"); return; }
      if (!$("#bk-drawer")?.classList.contains("hidden")) { $("#bk-drawer").classList.add("hidden"); return; }
      if (!$("#bk-tts-bar")?.classList.contains("hidden")) {
        $("#bk-tts-bar").classList.add("hidden");
        if (bkState.ttsActive) $("#bk-tts-mini")?.classList.remove("hidden");
        return;
      }
      if (!$("#bk-typo-panel")?.classList.contains("hidden")) {
        $("#bk-typo-panel").classList.add("hidden");
        $("#btn-bk-typo")?.classList.remove("active");
        return;
      }
      handleReaderBackStep();
      return;
    }
    if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); stepReader(-1); }
    else if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && bkState.prefs.reading_mode === "paginated")) { e.preventDefault(); stepReader(1); }
  });

  window.addEventListener("resize", () => {
    if (!bkState.open) return;
    if (bkState.book?.format === "pdf") renderPdfPage(bkState.pdfPage);
    else if (bkState.prefs.reading_mode === "paginated") recalcPaginatedLayout(bkState.paginatedPage);
  });

  // =========================================================================
  // Built-in Z-Library Online Bookstore (在线找书 + 一键直下入库)
  // =========================================================================
  const zlibState = {
    mode: "shelf", // shelf | zlib
    status: null,
    authTab: "pass", // pass | token
    feed: "recommended", // recommended | chinese | global
    query: "",
    ext: "",
    lang: "chinese",
    order: "",
    page: 1,
    totalPages: 1,
    results: [],
    loading: false,
    jobs: new Map(), // zlibId -> job obj
    pollTimer: null,
  };

  function setBooksMode(mode) {
    zlibState.mode = mode === "zlib" ? "zlib" : "shelf";
    $$("#books-mode-tabs .books-mtab").forEach((b) => {
      const act = b.dataset.bmode === zlibState.mode;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
    });
    $("#books-shelf-view")?.classList.toggle("hidden", zlibState.mode !== "shelf");
    $("#books-zlib-view")?.classList.toggle("hidden", zlibState.mode !== "zlib");
    if (zlibState.mode === "zlib") {
      initZlibView();
    }
  }

  function _renderZlibStatus() {
    const st = zlibState.status;
    const dot = $("#zlib-status-dot");
    const txt = $("#zlib-status-text");
    const quota = $("#zlib-quota-pill");
    const logoutBtn = $("#btn-zlib-logout");
    const domInp = $("#zlib-domain-inp");
    if (!st) return;

    if (domInp && st.domain && !domInp.matches(":focus")) domInp.value = st.domain;
    if (st.logged_in) {
      if (dot) dot.className = "zlib-dot ok";
      const who = st.name || st.email || `UID ${st.userid}`;
      const host = (st.domain || "").replace(/^https?:\/\//, "");
      if (txt) txt.textContent = `已连接 Z-Library · ${who} · ${host}${st.proxy_active ? " (内置代理)" : ""}`;
      if (quota) {
        quota.textContent = `今日剩余 ${st.downloads_left ?? "--"} / ${st.downloads_limit ?? 10} 本`;
        quota.classList.remove("hidden");
      }
      logoutBtn?.classList.remove("hidden");
      $("#zlib-auth-card")?.classList.add("hidden");
    } else {
      if (dot) dot.className = "zlib-dot warn";
      if (txt) txt.textContent = "尚未登录 Z-Library 账号（登录后即可搜书并一键直下入库）";
      quota?.classList.add("hidden");
      logoutBtn?.classList.add("hidden");
      $("#zlib-auth-card")?.classList.remove("hidden");
    }
  }

  async function refreshZlibStatus(force = false) {
    try {
      zlibState.status = await api(`/api/books/zlib/status${force ? "?refresh=1" : ""}`);
      _renderZlibStatus();
      return zlibState.status;
    } catch (err) {
      if ($("#zlib-status-text")) $("#zlib-status-text").textContent = `状态检测失败：${err.message}`;
      return null;
    }
  }

  async function initZlibView() {
    const st = await refreshZlibStatus(false);
    if (st?.logged_in && !zlibState.results.length && !zlibState.loading) {
      loadZlibPopular();
    }
    syncZlibJobsOnce();
  }

  function _renderZlibJobsBar() {
    const bar = $("#zlib-jobs-bar");
    if (!bar) return;
    const active = Array.from(zlibState.jobs.values()).filter((j) => j.status !== "done" || (Date.now() / 1000 - (j.updated_at || 0) < 90));
    if (!active.length) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = active.slice(0, 4).map((j) => {
      const pct = Math.min(100, Math.max(0, Number(j.percent || 0)));
      const spd = j.speed_bps > 0 && j.status === "downloading" ? ` · ${fmtBytes(j.speed_bps)}/s` : "";
      let rightHtml = `${pct.toFixed(0)}%${spd}`;
      if (j.status === "fetching_link" || j.status === "queued") rightHtml = j.message || "获取直链中…";
      else if (j.status === "done") rightHtml = `<button type="button" class="btn btn-xs btn-primary books-upload-btn" data-zread="${esc(j.nas_book_id)}">📖 立即阅读</button>`;
      else if (j.status === "error") rightHtml = `<span style="color:#fda4af;">失败：${esc(j.error || "未知错误")}</span>`;
      return `
        <div class="zlib-job-row">
          <div class="zlib-job-top">
            <span class="zlib-job-name">⬇ ${esc(j.filename || j.title || "正在下载…")}</span>
            <span class="zlib-job-meta">${rightHtml}</span>
          </div>
          <div class="zlib-job-track"><div class="zlib-job-fill" style="width:${j.status === "done" ? 100 : Math.max(4, pct)}%"></div></div>
        </div>`;
    }).join("");
    bar.querySelectorAll("[data-zread]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.zread) openBook(btn.dataset.zread);
      });
    });
  }

  function _renderZlibResults() {
    const grid = $("#zlib-results-grid");
    const meta = $("#zlib-results-meta");
    const pager = $("#zlib-pager");
    if (!grid) return;

    if (zlibState.loading) {
      grid.innerHTML = `<div class="books-empty" style="grid-column:1/-1;"><div class="books-empty-ico">✦</div><div class="books-empty-title">正在检索 Z-Library 全球书库…</div></div>`;
      pager?.classList.add("hidden");
      return;
    }

    const list = zlibState.results || [];
    if (!list.length) {
      grid.innerHTML = `
        <div class="books-empty" style="grid-column:1/-1;">
          <div class="books-empty-ico">📚</div>
          <div class="books-empty-title">${zlibState.query ? "未找到匹配的书籍" : "输入书名或点击「🔥 热门」探索 Z-Library"}</div>
          <div class="books-empty-sub">支持按 EPUB / PDF / MOBI / TXT 与语言筛选，下载后自动入库私人书房</div>
        </div>`;
      meta?.classList.add("hidden");
      pager?.classList.add("hidden");
      return;
    }

    if (meta) {
      meta.classList.remove("hidden");
      const feedLabel = { recommended: "为您推荐（按您的账号定制）", chinese: "中文热门书籍", global: "全球热门榜单" }[zlibState.feed] || "为您推荐";
      meta.textContent = zlibState.query
        ? `关键词「${zlibState.query}」 · 第 ${zlibState.page} / ${Math.max(1, zlibState.totalPages)} 页 · 本页 ${list.length} 本`
        : `${feedLabel} · 第 ${zlibState.page} 页 · 共 ${list.length} 本`;
    }

    grid.innerHTML = list.map((b) => {
      const pal = _hashPalette(b.id || b.title);
      const cov = b.cover_url
        ? `<img src="${esc(b.cover_url)}" alt="${esc(b.title)}" loading="lazy" onerror="this.remove()" />`
        : `<div class="book-typo-cover pal-${pal}" style="padding:8px;"><span class="book-typo-kicker" style="font-size:8px;">${esc((b.extension || "BOOK").toUpperCase())}</span><div class="book-typo-title" style="font-size:11px;">${esc(b.title)}</div></div>`;
      const job = zlibState.jobs.get(b.id);
      let btnCls = "zlib-dl-btn";
      let btnTxt = "⬇ 下载到书房";
      let btnDis = "";
      let readId = "";
      if (job) {
        if (job.status === "done" && job.nas_book_id) {
          btnCls += " is-done";
          btnTxt = "📖 立即阅读";
          readId = job.nas_book_id;
        } else if (job.status === "downloading") {
          btnTxt = `下载中 ${Math.round(job.percent || 0)}%`;
          btnDis = "disabled";
        } else if (job.status === "queued" || job.status === "fetching_link") {
          btnTxt = "获取直链…";
          btnDis = "disabled";
        }
      }
      return `
        <div class="zlib-card" data-zid="${esc(b.id)}">
          <div class="zlib-card-cover">${cov}</div>
          <div class="zlib-card-body">
            <div>
              <div class="zlib-card-title" title="${esc(b.title)}">${esc(b.title)}</div>
              <div class="zlib-card-author">${esc(b.author || b.publisher || "未知作者")}</div>
            </div>
            <div class="zlib-card-tags">
              ${b.extension ? `<span class="zlib-tag is-fmt">${esc(b.extension)}</span>` : ""}
              ${b.filesize_str ? `<span class="zlib-tag">${esc(b.filesize_str)}</span>` : ""}
              ${b.year && b.year !== "0" ? `<span class="zlib-tag">${esc(b.year)}</span>` : ""}
              ${b.language ? `<span class="zlib-tag">${esc(b.language)}</span>` : ""}
            </div>
            <div class="zlib-card-foot">
              <span class="muted-text" style="font-size:11px;">${b.quality_score ? `评分 ${esc(b.quality_score)}` : (b.pages && b.pages !== "0" ? `${esc(b.pages)} 页` : "")}</span>
              <button type="button" class="${btnCls}" data-zdl="${esc(b.id)}" data-zhash="${esc(b.hash)}" data-zread-btn="${esc(readId)}" ${btnDis}>${btnTxt}</button>
            </div>
          </div>
        </div>`;
    }).join("");

    grid.querySelectorAll("[data-zdl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.zreadBtn) {
          openBook(btn.dataset.zreadBtn);
          return;
        }
        const item = list.find((x) => x.id === btn.dataset.zdl);
        if (item) triggerZlibDownload(item);
      });
    });

    if (pager) {
      const showPager = (Boolean(zlibState.query) || zlibState.feed === "chinese") && (zlibState.page > 1 || zlibState.totalPages > 1);
      pager.classList.toggle("hidden", !showPager);
      if ($("#zlib-page-lbl")) $("#zlib-page-lbl").textContent = `第 ${zlibState.page} / ${Math.max(1, zlibState.totalPages)} 页`;
      if ($("#btn-zlib-prev")) $("#btn-zlib-prev").disabled = zlibState.page <= 1;
      if ($("#btn-zlib-next")) $("#btn-zlib-next").disabled = zlibState.page >= zlibState.totalPages;
    }
  }

  async function runZlibSearch(page = 1) {
    const q = ($("#zlib-search-inp")?.value || "").trim();
    zlibState.query = q;
    zlibState.page = Math.max(1, page);
    if (!q) return loadZlibPopular(zlibState.feed, zlibState.page);
    zlibState.loading = true;
    _renderZlibResults();
    try {
      const qs = new URLSearchParams({ q, page: String(zlibState.page) });
      if (zlibState.ext) qs.set("ext", zlibState.ext);
      if (zlibState.lang) qs.set("lang", zlibState.lang);
      if (zlibState.order) qs.set("order", zlibState.order);
      const res = await api(`/api/books/zlib/search?${qs.toString()}`);
      zlibState.results = res.books || [];
      zlibState.page = res.page || page;
      zlibState.totalPages = res.total_pages || 1;
    } catch (err) {
      zlibState.results = [];
      toast(`搜索失败：${err.message}`);
      if (/登录/.test(err.message || "")) $("#zlib-auth-card")?.classList.remove("hidden");
    } finally {
      zlibState.loading = false;
      _renderZlibResults();
    }
  }

  async function loadZlibPopular(feed = zlibState.feed, page = 1) {
    zlibState.feed = feed || "recommended";
    zlibState.query = "";
    zlibState.page = Math.max(1, page);
    $$("#zlib-feed-pills .books-pill").forEach((b) => b.classList.toggle("active", b.dataset.zfeed === zlibState.feed));
    zlibState.loading = true;
    _renderZlibResults();
    try {
      const qs = new URLSearchParams({ feed: zlibState.feed, page: String(zlibState.page) });
      if (zlibState.ext) qs.set("ext", zlibState.ext);
      const res = await api(`/api/books/zlib/popular?${qs.toString()}`);
      zlibState.results = res.books || [];
      zlibState.page = res.page || 1;
      zlibState.totalPages = res.total_pages || 1;
    } catch (err) {
      zlibState.results = [];
      if (/登录/.test(err.message || "")) $("#zlib-auth-card")?.classList.remove("hidden");
      else toast(`获取推荐书单失败：${err.message}`);
    } finally {
      zlibState.loading = false;
      _renderZlibResults();
    }
  }

  async function triggerZlibDownload(book) {
    try {
      const res = await api("/api/books/zlib/download", {
        method: "POST",
        body: JSON.stringify({
          id: book.id,
          hash: book.hash,
          title: book.title,
          author: book.author,
          extension: book.extension,
          cover_url: book.cover_url || "",
        }),
      });
      if (res.job) {
        zlibState.jobs.set(book.id, res.job);
        _renderZlibJobsBar();
        _renderZlibResults();
        toast(`开始后台下载《${book.title}》…`);
        startZlibJobPoller();
      }
    } catch (err) {
      toast(`下载启动失败：${err.message}`);
    }
  }

  async function syncZlibJobsOnce() {
    try {
      const res = await api("/api/books/zlib/jobs");
      let hasActive = false;
      let newlyDone = false;
      for (const j of res.jobs || []) {
        const prev = zlibState.jobs.get(j.zlib_id);
        if (prev && prev.status !== "done" && j.status === "done") newlyDone = true;
        zlibState.jobs.set(j.zlib_id, j);
        if (j.status === "queued" || j.status === "fetching_link" || j.status === "downloading") {
          hasActive = true;
        }
      }
      _renderZlibJobsBar();
      _renderZlibResults();
      if (newlyDone) {
        toast("✦ 电子书已入库「私人书房」，点击即可阅读！");
        loadBooks(true);
        refreshZlibStatus(true);
      }
      if (!hasActive && zlibState.pollTimer) {
        clearInterval(zlibState.pollTimer);
        zlibState.pollTimer = null;
      }
    } catch (_) {}
  }

  function startZlibJobPoller() {
    if (zlibState.pollTimer) return;
    zlibState.pollTimer = setInterval(syncZlibJobsOnce, 1200);
  }

  // Z-Library UI bindings
  $$("#books-mode-tabs .books-mtab").forEach((btn) => {
    btn.addEventListener("click", () => setBooksMode(btn.dataset.bmode));
  });
  $("#btn-zlib-account")?.addEventListener("click", () => {
    $("#zlib-auth-card")?.classList.toggle("hidden");
  });
  $("#btn-zlib-auth-close")?.addEventListener("click", () => {
    $("#zlib-auth-card")?.classList.add("hidden");
  });
  $$("#zlib-auth-mode .books-pill").forEach((b) => {
    b.addEventListener("click", () => {
      zlibState.authTab = b.dataset.zam || "pass";
      $$("#zlib-auth-mode .books-pill").forEach((x) => x.classList.toggle("active", x === b));
      $("#zlib-pass-fields")?.classList.toggle("hidden", zlibState.authTab !== "pass");
      $("#zlib-token-fields")?.classList.toggle("hidden", zlibState.authTab !== "token");
    });
  });
  $("#zlib-login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#btn-zlib-login-submit");
    if (btn) { btn.disabled = true; btn.textContent = "正在验证登录…"; }
    try {
      const domain = ($("#zlib-domain-inp")?.value || "").trim();
      const payload = { domain };
      if (zlibState.authTab === "token") {
        payload.remix_userid = ($("#zlib-uid-inp")?.value || "").trim();
        payload.remix_userkey = ($("#zlib-ukey-inp")?.value || "").trim();
      } else {
        payload.email = ($("#zlib-email-inp")?.value || "").trim();
        payload.password = $("#zlib-pass-inp")?.value || "";
      }
      const res = await api("/api/books/zlib/login", { method: "POST", body: JSON.stringify(payload) });
      zlibState.status = res;
      if ($("#zlib-pass-inp")) $("#zlib-pass-inp").value = "";
      _renderZlibStatus();
      toast("✦ Z-Library 登录成功！");
      loadZlibPopular();
    } catch (err) {
      toast(`登录失败：${err.message}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "登录并验证连接"; }
    }
  });
  $("#btn-zlib-logout")?.addEventListener("click", async () => {
    if (!window.confirm("确定退出当前 Z-Library 账号吗？")) return;
    try {
      zlibState.status = await api("/api/books/zlib/logout", { method: "POST", body: "{}" });
      zlibState.results = [];
      _renderZlibStatus();
      _renderZlibResults();
      toast("已退出 Z-Library 账号");
    } catch (err) {
      toast(`退出失败：${err.message}`);
    }
  });
  $("#zlib-search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    runZlibSearch(1);
  });
  $$("#zlib-feed-pills .books-pill").forEach((b) => {
    b.addEventListener("click", () => {
      if ($("#zlib-search-inp")) $("#zlib-search-inp").value = "";
      loadZlibPopular(b.dataset.zfeed || "recommended", 1);
    });
  });
  $$("#zlib-ext-pills .books-pill").forEach((b) => {
    b.addEventListener("click", () => {
      zlibState.ext = b.dataset.zext || "";
      $$("#zlib-ext-pills .books-pill").forEach((x) => x.classList.toggle("active", x === b));
      if (zlibState.query) runZlibSearch(1);
      else loadZlibPopular(zlibState.feed, 1);
    });
  });
  $("#zlib-lang-sel")?.addEventListener("change", (e) => {
    zlibState.lang = e.target.value;
    if (zlibState.query) runZlibSearch(1);
  });
  $("#zlib-order-sel")?.addEventListener("change", (e) => {
    zlibState.order = e.target.value;
    if (zlibState.query) runZlibSearch(1);
  });
  $("#btn-zlib-prev")?.addEventListener("click", () => {
    if (zlibState.page <= 1) return;
    if (zlibState.query) runZlibSearch(zlibState.page - 1);
    else loadZlibPopular(zlibState.feed, zlibState.page - 1);
  });
  $("#btn-zlib-next")?.addEventListener("click", () => {
    if (zlibState.page >= zlibState.totalPages) return;
    if (zlibState.query) runZlibSearch(zlibState.page + 1);
    else loadZlibPopular(zlibState.feed, zlibState.page + 1);
  });
