  // ================= Comics Shelf & Reader =================
  const ICON_DL_SM = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`;

  async function openPicaConfigModal() {
    try {
      const cfg = await api("/api/pica/config");
      state.picaLoggedIn = !!cfg.logged_in;
      $("#pica-account").value = cfg.account || "";
      $("#pica-password").value = "";
      $("#pica-proxy").value = cfg.proxy || "";
      $("#pica-channel").value = String(cfg.channel || 2);
      $("#pica-quality").value = cfg.image_quality || "original";
    } catch (_) {}
    $("#pica-config-modal").classList.remove("hidden");
  }

  function closePicaConfigModal() {
    $("#pica-config-modal").classList.add("hidden");
  }

  async function ensureVeneraSources() {
    if (state.veneraSourcesLoaded) return;
    try {
      const data = await api("/api/venera/sources");
      const list = data.sources || [];
      const grp = $("#venera-optgroup");
      if (grp) {
        grp.label = `Venera 精选高速源 (${list.length})`;
        grp.replaceChildren();
        for (const s of list) {
          const opt = document.createElement("option");
          opt.value = `venera:${s.key}`;
          opt.textContent = s.name;
          grp.appendChild(opt);
        }
      }
      state.veneraSourcesLoaded = true;
    } catch (_) {}
  }

  const JM_CATEGORIES = [
    { id: "all", name: "全部" },
    { id: "doujin", name: "同人" },
    { id: "single", name: "单本" },
    { id: "short", name: "短篇" },
    { id: "hanman", name: "韩漫" },
    { id: "meiman", name: "美漫" },
    { id: "cosplay", name: "Cosplay" },
    { id: "another", name: "其他" },
  ];

  const MD_CATEGORIES = [
    { id: "all", name: "全部" },
    { id: "391b0423-d847-456f-aff0-8b0cfc03066b", name: "动作" },
    { id: "423e2eae-a7a2-4a8b-ac03-a8351462d71d", name: "恋爱" },
    { id: "4d32cc48-9f00-4cca-9b5a-a839f0764984", name: "搞笑" },
    { id: "cdc58593-87dd-415e-bbc0-2ec27bf404cc", name: "奇幻" },
    { id: "ace04997-f6bd-436e-b261-779182193d3d", name: "异世界" },
    { id: "256c8bd9-4904-4360-bf4f-508a76d67183", name: "科幻" },
    { id: "e5301a23-ebd9-49dd-a0cb-2add944c7fe9", name: "日常" },
    { id: "87cc87cd-a395-47af-b27a-93258283bbc6", name: "冒险" },
    { id: "ee968100-4191-4968-93d3-f82d72be7e46", name: "悬疑" },
    { id: "cdad7e68-1419-41dd-bdce-27753074a640", name: "恐怖" },
    { id: "caaa44eb-cd40-4177-b930-79d3ef2afe87", name: "校园" },
  ];

  async function ensurePicaCategories() {
    if (state.picaCatsLoaded) return;
    try {
      const data = await api("/api/pica/categories");
      state.picaCategories = (data.categories || []).map((c) => ({ id: c, name: c }));
      state.picaCatsLoaded = true;
    } catch { /* ignore */ }
  }

  function renderComicCategoryBar(provider, isLocal, isFav) {
    const bar = $("#comic-cat-bar");
    if (!bar) return;
    if (isLocal || isFav || provider.startsWith("venera:")) {
      bar.classList.add("hidden");
      return;
    }
    let cats = [];
    if (provider === "pica") {
      cats = [{ id: "all", name: "全部排行" }, ...state.picaCategories];
    } else if (provider === "jm") {
      cats = JM_CATEGORIES;
    } else if (provider === "mangadex") {
      cats = MD_CATEGORIES;
    }
    if (cats.length <= 1) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = cats.map((c) =>
      `<button class="comic-cat-chip${state.comicCategory === c.id ? " active" : ""}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`
    ).join("");
    bar.querySelectorAll(".comic-cat-chip").forEach((btn) => {
      btn.onclick = () => {
        const nextCat = btn.dataset.cat || "all";
        if (nextCat === state.comicCategory) return;
        state.comicCategory = nextCat;
        loadComics(false);
      };
    });
  }

  function updateLoadMoreUI() {
    const wrap = $("#comic-more-wrap");
    const btn = $("#btn-comic-more");
    if (!wrap || !btn) return;
    if (!state.comicHasMore || !state.comicBooks.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    btn.disabled = state.comicLoadingMore;
    btn.textContent = state.comicLoadingMore ? "正在加载更多..." : `加载更多（当前已显示 ${state.comicBooks.length} 本）`;
  }

  function mergeBooks(existing, incoming) {
    const seen = new Set(existing.map((b) => `${b.source || ""}:${b.id}`));
    const merged = [...existing];
    let added = 0;
    for (const b of incoming) {
      const k = `${b.source || ""}:${b.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(b);
        added++;
      }
    }
    return { merged, added };
  }

  let comicLoadSeq = 0;
  async function loadComics(append = false) {
    const seq = append ? comicLoadSeq : ++comicLoadSeq;
    await ensureVeneraSources();
    if (seq !== comicLoadSeq) return;
    const shelf = $("#comic-shelf");
    const provider = $("#comic-provider").value || "pica";
    state.comicProvider = provider;
    const isLocal = state.comicTab === "local";
    const isFav = state.comicTab === "favorites";
    const isPica = provider === "pica" && !isLocal;
    const isJM = provider === "jm" && !isLocal;
    const isMD = provider === "mangadex" && !isLocal;
    const isVenera = provider.startsWith("venera:") && !isLocal;

    const picaHasCat = isPica && state.comicCategory !== "all";
    $("#comic-lang").classList.toggle("hidden", !isMD);
    $("#pica-tt").classList.toggle("hidden", !(isPica && state.comicTab === "popular" && !picaHasCat));
    $("#pica-sort").classList.toggle("hidden", !(isPica && !isFav && (picaHasCat || state.comicTab === "latest")));
    $("#jm-time").classList.toggle("hidden", !(isJM && state.comicTab === "popular"));
    $("#btn-pica-config").classList.toggle("hidden", isLocal);
    $("#btn-pica-punch").classList.toggle("hidden", provider !== "pica");

    if (append) {
      if (state.comicLoadingMore || !state.comicHasMore) return;
      state.comicLoadingMore = true;
      state.comicPage += 1;
      updateLoadMoreUI();
    } else {
      state.comicPage = 1;
      state.comicHasMore = false;
      state.comicLoadingMore = false;
      shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载书架...</div>`;
      $("#comic-more-wrap").classList.add("hidden");
    }
    refreshComicDownloads();

    const page = state.comicPage;
    try {
      if (isLocal) {
        renderComicCategoryBar(provider, true, false);
        const data = await api("/api/comics/local");
        if (seq !== comicLoadSeq) return;
        const q = $("#comic-search").value.trim().toLowerCase();
        state.comicBooks = (data.books || [])
          .filter((b) => !q || b.title.toLowerCase().includes(q))
          .map((b) => ({ ...b, source: "local" }));
        state.comicHasMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isVenera) {
        renderComicCategoryBar(provider, false, isFav);
        const vKey = provider.slice("venera:".length);
        const favPromise = !append
          ? api("/api/comics/favorites").catch(() => ({ books: [] }))
          : Promise.resolve(null);
        const q = $("#comic-search").value.trim();
        const listPromise = q
          ? api(`/api/venera/search?key=${encodeURIComponent(vKey)}&q=${encodeURIComponent(q)}&page=${page}`)
          : (isFav ? Promise.resolve(null) : api(`/api/venera/explore?key=${encodeURIComponent(vKey)}&page=${page}`));
        const [favData, data] = await Promise.all([favPromise, listPromise]);
        if (seq !== comicLoadSeq) return;
        if (favData) state.comicFavs = favData.books || [];
        let incoming = [];
        if (q) {
          incoming = (data && data.books) || [];
          state.comicHasMore = incoming.length >= 10;
        } else if (isFav) {
          incoming = state.comicFavs.filter((b) => b.source === provider);
          state.comicHasMore = false;
        } else {
          incoming = (data && data.books) || [];
          state.comicHasMore = incoming.length >= 10;
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isPica) {
        if (!append) {
          const cfg = await api("/api/pica/config");
          state.picaLoggedIn = !!cfg.logged_in;
          if (!state.picaLoggedIn) {
            renderComicCategoryBar(provider, false, true);
            shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">尚未登录 Pica (哔咔) 账号。<div style="margin-top:12px;"><button class="btn btn-primary btn-sm" id="inline-pica-login">配置账号并登录</button></div></div>`;
            const btn = $("#inline-pica-login");
            if (btn) btn.onclick = openPicaConfigModal;
            return;
          }
          await ensurePicaCategories();
        }
        renderComicCategoryBar(provider, false, isFav);
        const q = $("#comic-search").value.trim();
        const cat = state.comicCategory;
        const sort = $("#pica-sort").value || (state.comicTab === "latest" ? "dd" : "ld");
        let incoming = [];
        if (q) {
          const data = await api(`/api/pica/search?q=${encodeURIComponent(q)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (isFav) {
          const data = await api(`/api/pica/favorites?page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (cat !== "all") {
          const data = await api(`/api/pica/comics?c=${encodeURIComponent(cat)}&s=${encodeURIComponent(sort)}&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else if (state.comicTab === "latest") {
          const data = await api(`/api/pica/comics?s=dd&page=${page}`);
          incoming = data.books || [];
          state.comicHasMore = page < (data.pages || 1);
        } else {
          // Popular: page 1 shows official leaderboard, Load More continues into paginated most-liked comics
          if (page === 1) {
            const tt = $("#pica-tt").value || "H24";
            const data = await api(`/api/pica/leaderboard?tt=${encodeURIComponent(tt)}`);
            incoming = data.books || [];
            state.comicHasMore = true;
          } else {
            const data = await api(`/api/pica/comics?s=ld&page=${page - 1}`);
            incoming = data.books || [];
            state.comicHasMore = (page - 1) < (data.pages || 1);
          }
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      if (isJM) {
        renderComicCategoryBar(provider, false, isFav);
        const favPromise = !append
          ? api("/api/comics/favorites").catch(() => ({ books: [] }))
          : Promise.resolve(null);
        const q = $("#comic-search").value.trim();
        const cat = state.comicCategory || "all";
        let listPromise = Promise.resolve(null);
        if (q) {
          listPromise = api(`/api/jm/search?q=${encodeURIComponent(q)}&page=${page}`);
        } else if (!isFav) {
          if (state.comicTab === "latest") {
            listPromise = api(`/api/jm/rank?time=all&order=latest&category=${encodeURIComponent(cat)}&page=${page}`);
          } else {
            const t = $("#jm-time").value || "week";
            listPromise = api(`/api/jm/rank?time=${encodeURIComponent(t)}&order=view&category=${encodeURIComponent(cat)}&page=${page}`);
          }
        }
        const [favData, data] = await Promise.all([favPromise, listPromise]);
        if (seq !== comicLoadSeq) return;
        if (favData) state.comicFavs = favData.books || [];
        let incoming = [];
        if (isFav && !q) {
          incoming = state.comicFavs.filter((b) => b.source === "jm");
          state.comicHasMore = false;
        } else {
          incoming = (data && data.books) || [];
          state.comicHasMore = incoming.length >= 20;
        }
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicLoadingMore = false;
        renderComicShelf();
        updateLoadMoreUI();
        return;
      }

      // MangaDex
      renderComicCategoryBar(provider, false, isFav);
      const favPromise = !append
        ? api("/api/comics/favorites").catch(() => ({ books: [] }))
        : Promise.resolve(null);
      const listPromise = isFav
        ? Promise.resolve(null)
        : (() => {
            const q = $("#comic-search").value.trim();
            const lang = $("#comic-lang").value;
            const tag = state.comicCategory || "all";
            return api(`/api/comics/online/search?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}&sort=${encodeURIComponent(state.comicTab)}&tag=${encodeURIComponent(tag)}&page=${page}`);
          })();
      const [favData, data] = await Promise.all([favPromise, listPromise]);
      if (seq !== comicLoadSeq) return;
      if (favData) state.comicFavs = favData.books || [];
      if (isFav) {
        const q = $("#comic-search").value.trim().toLowerCase();
        state.comicBooks = state.comicFavs.filter((b) => b.source !== "jm" && (!q || (b.title || "").toLowerCase().includes(q)));
        state.comicHasMore = false;
      } else {
        const incoming = ((data && data.books) || []).map((b) => ({ ...b, source: "online" }));
        state.comicBooks = append ? mergeBooks(state.comicBooks, incoming).merged : incoming;
        state.comicHasMore = incoming.length >= 30;
      }
      state.comicLoadingMore = false;
      renderComicShelf();
      updateLoadMoreUI();
    } catch (e) {
      if (seq !== comicLoadSeq) return;
      state.comicLoadingMore = false;
      if (append) {
        state.comicPage = Math.max(1, state.comicPage - 1);
        toast(`加载更多失败：${e.message}`);
        updateLoadMoreUI();
      } else {
        shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载失败：${escapeHtml(e.message)}<div style="margin-top:12px;"><button type="button" class="btn btn-sm btn-primary" id="btn-comic-retry">↻ 重试</button></div></div>`;
        const retryBtn = $("#btn-comic-retry");
        if (retryBtn) retryBtn.onclick = () => loadComics(false);
      }
    }
  }

  async function refreshComicDownloads() {
    try {
      const data = await api("/api/comics/downloads");
      const tasks = data.tasks || [];
      const banner = $("#comic-dl-banner");
      const active = tasks.filter((t) => t.status === "running");
      const recent = tasks.slice(0, 2);
      if (!recent.length) {
        banner.classList.add("hidden");
        clearInterval(state.comicDlTimer);
        state.comicDlTimer = null;
        return;
      }
      banner.classList.remove("hidden");
      banner.innerHTML = recent.map((t) => {
        const pct = t.total ? Math.round((t.done / t.total) * 100) : 0;
        const st = t.status === "running"
          ? `正在缓存 ${t.current || ""} (${t.done}/${t.total})`
          : `已完成 ${t.done}/${t.total}` + (t.skipped ? ` · 跳过重复 ${t.skipped}` : "") + (t.failed ? ` · 失败 ${t.failed}` : "");
        return `<div class="comic-dl-row"><span><strong>${escapeHtml(t.manga_title)}</strong> ${t.pack_cbz ? "[CBZ]" : ""}</span><span>${escapeHtml(st)} (${pct}%)</span></div>`;
      }).join("");
      if (active.length && !state.comicDlTimer) {
        state.comicDlTimer = setInterval(() => {
          if (document.hidden || state.activePage !== "comics") return;
          refreshComicDownloads();
        }, 2500);
      } else if (!active.length && state.comicDlTimer) {
        clearInterval(state.comicDlTimer);
        state.comicDlTimer = null;
      }
    } catch (_) {}
  }

  function renderComicShelf() {
    const shelf = $("#comic-shelf");
    shelf.innerHTML = "";
    const tab = state.comicTab;
    if (!state.comicBooks.length) {
      const emptyMsg = tab === "favorites"
        ? "收藏夹为空，点开任意漫画点击「收藏」即可追更"
        : tab === "local"
          ? "本地书架为空。可在「热门排行」批量缓存漫画，或把文件夹 / .cbz / .zip 放入 /sdcard/NAS/Comics"
          : "未找到相关漫画，试试换个关键词或切换「全部语言」";
      shelf.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${emptyMsg}</div>`;
      return;
    }

    async function deleteLocalComic(book, closeModal = false) {
      if (!confirm(`确定永久删除本地漫画「${book.title}」吗？\n路径：${book.id}`)) return;
      try {
        await api("/api/comics/local/delete", {
          method: "POST",
          body: JSON.stringify({ id: book.id }),
        });
        toast(`已删除「${book.title}」`);
        if (closeModal) $("#comic-detail-modal").classList.add("hidden");
        loadComics();
      } catch (e) {
        toast(e.message || "删除失败");
      }
    }

    const frag = document.createDocumentFragment();
    for (const book of state.comicBooks) {
      const src = book.source || (tab === "local" ? "local" : "online");
      const card = document.createElement("button");
      card.className = "comic-card";
      const badge = src === "online"
        ? (book.year || book.status || "在线")
        : (book.progress ? `读至 ${book.progress.chapter_title || ""}` : `${book.chapters_count || 1} 话`);
      card.innerHTML = `
        <img src="${book.cover || ""}" loading="lazy" decoding="async" alt="" onerror="this.style.opacity='0'" />
        ${src === "local" ? `<span class="comic-card-del" title="删除本地漫画">✕</span>` : ""}
        ${badge ? `<span class="comic-card-badge">${escapeHtml(String(badge))}</span>` : ""}
        <div class="comic-card-overlay">
          <div class="comic-card-title">${escapeHtml(book.title)}</div>
        </div>
      `;
      if (src === "local") {
        const delEl = card.querySelector(".comic-card-del");
        if (delEl) {
          delEl.onclick = (e) => {
            e.stopPropagation();
            deleteLocalComic(book, false);
          };
        }
      }
      card.onclick = () => openComicDetail(book, src);
      frag.appendChild(card);
    }
    shelf.replaceChildren(frag);
  }

  function isBookFavorited(id, source) {
    return state.comicFavs.some((f) => f.id === id && f.source === source);
  }

  async function openComicDetail(book, source) {
    const isPica = source === "pica";
    const isJM = source === "jm";
    const isVenera = String(source || "").startsWith("venera:");
    const vKey = isVenera ? source.slice("venera:".length) : "";
    const isOnline = source === "online" || isPica || isJM || isVenera;
    $("#comic-detail-title").textContent = isPica ? "Pica (哔咔)" : isJM ? `JMComic · JM${book.id}` : isVenera ? `Venera · ${vKey}` : source === "online" ? "在线漫画 · MangaDex" : "本地漫画";
    $("#comic-detail-name").textContent = book.title;
    $("#comic-detail-cover").src = book.cover || "";
    $("#comic-detail-desc").textContent = book.desc || (source === "local" ? `本地路径：${book.id}` : "暂无简介");
    const tagsEl = $("#comic-detail-tags");
    tagsEl.innerHTML = (book.tags || []).map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");

    const favBtn = $("#btn-comic-fav");
    if (isPica) {
      favBtn.textContent = "★ 切换哔咔收藏";
      favBtn.className = "btn btn-sm btn-soft";
      favBtn.onclick = async () => {
        try {
          const res = await api("/api/pica/fav", { method: "POST", body: JSON.stringify({ id: book.id }) });
          toast(res.action === "favourite" ? "已加入哔咔收藏夹" : "已从哔咔收藏夹移除");
        } catch (e) { toast(e.message); }
      };
    } else {
      const updateFavBtn = () => {
        const f = isBookFavorited(book.id, source);
        favBtn.textContent = f ? "★ 已收藏" : "☆ 收藏";
        favBtn.className = `btn btn-sm ${f ? "btn-primary" : "btn-soft"}`;
      };
      updateFavBtn();
      favBtn.onclick = async () => {
        try {
          const res = await api("/api/comics/favorites", {
            method: "POST",
            body: JSON.stringify({ action: "toggle", book: { ...book, source } }),
          });
          state.comicFavs = res.books || [];
          updateFavBtn();
          toast(res.favorited ? "已加入收藏夹" : "已取消收藏");
          if (state.comicTab === "favorites") loadComics();
        } catch (e) { toast(e.message); }
      };
    }

    $("#btn-comic-batch-dl").classList.toggle("hidden", !isOnline);
    $("#comic-cbz-wrap").classList.toggle("hidden", !isOnline);
    const delBtn = $("#btn-comic-delete");
    if (delBtn) {
      delBtn.classList.toggle("hidden", source !== "local");
      delBtn.onclick = async () => {
        if (!confirm(`确定永久删除本地漫画「${book.title}」吗？\n路径：${book.id}`)) return;
        try {
          await api("/api/comics/local/delete", {
            method: "POST",
            body: JSON.stringify({ id: book.id }),
          });
          toast(`已删除「${book.title}」`);
          $("#comic-detail-modal").classList.add("hidden");
          loadComics();
        } catch (e) {
          toast(e.message || "删除失败");
        }
      };
    }

    const chBox = $("#comic-chapter-list");
    chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">正在加载章节列表...</div>`;
    $("#comic-detail-modal").classList.remove("hidden");
    syncNavGuard();

    try {
      let chapters = [];
      let progress = null;
      if (isPica) {
        const data = await api(`/api/pica/chapters?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      } else if (isJM) {
        const data = await api(`/api/jm/chapters?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
        if (data.desc) $("#comic-detail-desc").textContent = data.desc;
        if (data.tags && data.tags.length) {
          tagsEl.innerHTML = data.tags.map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");
        }
      } else if (isVenera) {
        const data = await api(`/api/venera/detail?key=${encodeURIComponent(vKey)}&id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
        if (data.cover) $("#comic-detail-cover").src = data.cover;
        if (data.desc) $("#comic-detail-desc").textContent = data.desc;
        if (data.tags && data.tags.length) {
          tagsEl.innerHTML = data.tags.map((t) => `<span class="comic-tag">${escapeHtml(t)}</span>`).join("");
        }
      } else if (source === "online") {
        const lang = $("#comic-lang").value;
        const data = await api(`/api/comics/online/chapters?id=${encodeURIComponent(book.id)}&lang=${encodeURIComponent(lang)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      } else {
        const data = await api(`/api/comics/local/detail?id=${encodeURIComponent(book.id)}`);
        chapters = data.chapters || [];
        progress = data.progress || null;
      }
      state.comicDetail = { source, id: book.id, title: book.title, cover: book.cover, desc: book.desc, tags: book.tags, chapters, progress };
      renderComicChapters();

      $("#btn-comic-batch-dl").onclick = async () => {
        if (!chapters.length) return;
        const packCbz = $("#comic-pack-cbz").checked;
        if (!confirm(`确定在后台批量缓存《${book.title}》共 ${chapters.length} 话到本地 /Comics${packCbz ? "（自动打包 CBZ 并跳过已下载章节）" : ""}吗？`)) return;
        try {
          if (isPica) {
            await api("/api/pica/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                book_id: book.id,
                chapters: chapters.map((c) => ({ order: c.order, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else if (isJM) {
            await api("/api/jm/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else if (isVenera) {
            await api("/api/venera/batch_download", {
              method: "POST",
              body: JSON.stringify({
                key: vKey,
                manga_title: book.title,
                comic_id: book.id,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          } else {
            await api("/api/comics/online/batch_download", {
              method: "POST",
              body: JSON.stringify({
                manga_title: book.title,
                chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
                pack_cbz: packCbz,
              }),
            });
          }
          toast("已加入后台批量下载队列");
          closeComicDetail();
          refreshComicDownloads();
        } catch (ex) { toast(ex.message); }
      };
    } catch (e) {
      chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">加载章节失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function renderComicChapters() {
    const d = state.comicDetail;
    const chBox = $("#comic-chapter-list");
    chBox.innerHTML = "";
    const btnCont = $("#btn-comic-continue");

    if (!d || !d.chapters.length) {
      chBox.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">暂无可用章节（可尝试切换语言为「全部语言」）</div>`;
      btnCont.disabled = true;
      return;
    }

    btnCont.disabled = false;
    let resumeIdx = 0;
    let resumePage = 0;
    if (d.progress && d.progress.chapter_id != null) {
      const found = d.chapters.findIndex((c) => String(c.id) === String(d.progress.chapter_id));
      if (found >= 0) {
        resumeIdx = found;
        resumePage = Math.max(0, parseInt(d.progress.page, 10) || 0);
        btnCont.textContent = `继续阅读 (${d.chapters[found].title} · 第${resumePage + 1}页)`;
      } else {
        btnCont.textContent = "开始阅读";
      }
    } else {
      btnCont.textContent = "开始阅读";
    }
    btnCont.onclick = () => openComicReader(resumeIdx, resumePage);

    const countEl = $("#comic-ch-count");
    if (countEl) countEl.textContent = `章节列表（共 ${d.chapters.length} 话）`;
    const sortBtn = $("#btn-comic-ch-sort");
    if (sortBtn) {
      sortBtn.textContent = state.reader.tocReverse ? "倒序 ↓" : "正序 ↑";
      sortBtn.onclick = () => {
        state.reader.tocReverse = !state.reader.tocReverse;
        try { localStorage.setItem("novanas_ch_reverse", state.reader.tocReverse ? "1" : "0"); } catch {}
        renderComicChapters();
      };
    }

    let indexed = d.chapters.map((ch, idx) => ({ ch, idx }));
    if (state.reader.tocReverse) indexed.reverse();

    indexed.forEach(({ ch, idx }) => {
      const isLastCh = d.progress && d.progress.chapter_id != null && String(d.progress.chapter_id) === String(ch.id);
      const row = document.createElement("div");
      row.className = `ch-row ${isLastCh ? "active" : ""}`;
      const btn = document.createElement("button");
      btn.className = "ch-btn";
      btn.textContent = isLastCh && resumePage > 0 ? `${ch.title} (第${resumePage + 1}页)` : ch.title;
      btn.title = ch.title;
      btn.onclick = () => openComicReader(idx, isLastCh ? resumePage : 0);
      row.appendChild(btn);

      if (d.source === "online" || d.source === "pica" || d.source === "jm" || String(d.source || "").startsWith("venera:")) {
        const dlBtn = document.createElement("button");
        dlBtn.className = "ch-dl-btn";
        dlBtn.innerHTML = ICON_DL_SM;
        dlBtn.title = "离线缓存到手机 NAS";
        dlBtn.onclick = async (e) => {
          e.stopPropagation();
          const packCbz = $("#comic-pack-cbz").checked;
          toast(`正在缓存 ${ch.title} 到 /Comics...`);
          try {
            let res;
            if (d.source === "pica") {
              res = await api("/api/pica/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, book_id: d.id, order: ch.order, pack_cbz: packCbz }),
              });
            } else if (d.source === "jm") {
              res = await api("/api/jm/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, photo_id: ch.id, pack_cbz: packCbz }),
              });
            } else if (String(d.source).startsWith("venera:")) {
              res = await api("/api/venera/download", {
                method: "POST",
                body: JSON.stringify({ key: d.source.slice("venera:".length), manga_title: d.title, chapter_title: ch.title, comic_id: d.id, ep_id: ch.id, pack_cbz: packCbz }),
              });
            } else {
              res = await api("/api/comics/online/download", {
                method: "POST",
                body: JSON.stringify({ manga_title: d.title, chapter_title: ch.title, chapter_id: ch.id, pack_cbz: packCbz }),
              });
            }
            toast(res.skipped ? `${ch.title} 已存在，自动跳过` : `已缓存 ${res.saved} 页${packCbz ? " (CBZ)" : ""}`);
          } catch (ex) { toast(ex.message); }
        };
        row.appendChild(dlBtn);
      }
      chBox.appendChild(row);
    });
  }

  function closeComicDetail() {
    $("#comic-detail-modal").classList.add("hidden");
  }

  async function openComicReader(chapterIndex, startPage = 0) {
    const d = state.comicDetail;
    if (!d || !d.chapters[chapterIndex]) return;
    closeComicDetail();
    const ch = d.chapters[chapterIndex];
    state.reader.open = true;
    syncNavGuard();
    state.reader.chapterIndex = chapterIndex;
    state.reader.pageIndex = startPage;
    $("#comic-reader").classList.remove("hidden", "bars-hidden");
    $("#reader-title").textContent = `${d.title} · ${ch.title}`;
    $("#reader-prev-ch").disabled = chapterIndex <= 0;
    $("#reader-next-ch").disabled = chapterIndex >= d.chapters.length - 1;

    const stage = $("#reader-stage");
    stage.innerHTML = `<div class="empty-state">正在加载漫画页面...</div>`;

    try {
      let pages = [];
      if (d.source === "local") {
        pages = ch.pages || [];
      } else if (d.source === "pica") {
        const data = await api(`/api/pica/pages?id=${encodeURIComponent(d.id)}&order=${encodeURIComponent(ch.order)}`);
        pages = data.pages || [];
      } else if (d.source === "jm") {
        const data = await api(`/api/jm/pages?pid=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      } else if (String(d.source || "").startsWith("venera:")) {
        const vKey = d.source.slice("venera:".length);
        const data = await api(`/api/venera/pages?key=${encodeURIComponent(vKey)}&id=${encodeURIComponent(d.id)}&ep=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      } else {
        const data = await api(`/api/comics/online/pages?chapter_id=${encodeURIComponent(ch.id)}`);
        pages = data.pages || [];
      }
      state.reader.pages = pages;
      state.reader.pageIndex = Math.max(0, Math.min(startPage, Math.max(0, pages.length - 1)));
      renderReaderStage();
      saveComicProgress();
    } catch (e) {
      stage.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  let _restoringStrip = false;
  let _restoreStripTimer = null;

  function saveComicProgress() {
    const d = state.comicDetail;
    if (!d || !state.reader.open) return;
    const ch = d.chapters[state.reader.chapterIndex];
    if (!ch) return;
    const prog = {
      chapter_id: ch.id,
      chapter_title: ch.title,
      page: state.reader.pageIndex,
      updated: Math.floor(Date.now() / 1000),
    };
    d.progress = prog;
    const key = `${d.source}:${d.id}`;
    fetch("/api/comics/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, chapter_id: ch.id, chapter_title: ch.title, page: state.reader.pageIndex }),
      keepalive: true,
    }).catch(() => {});
  }

  function updateReaderBarUI() {
    const total = Math.max(1, state.reader.pages.length);
    const cur = state.reader.pageIndex + 1;
    $("#reader-slider").max = String(total);
    $("#reader-slider").value = String(cur);
    $("#reader-page-num").textContent = `${cur} / ${total}`;
    $("#reader-mode-btn").textContent = state.reader.mode === "strip" ? "条漫模式" : "翻页模式";
  }

  function renderReaderStage() {
    const stage = $("#reader-stage");
    const pages = state.reader.pages;
    const isStrip = state.reader.mode === "strip";
    stage.className = `reader-stage ${isStrip ? "strip-mode" : "page-mode"}`;
    stage.innerHTML = "";
    updateReaderBarUI();

    if (!pages.length) {
      stage.innerHTML = `<div class="empty-state">此章节暂无图片</div>`;
      return;
    }

    if (isStrip) {
      const targetIdx = state.reader.pageIndex || 0;
      _restoringStrip = targetIdx > 0;
      clearTimeout(_restoreStripTimer);
      let userTouched = false;
      const onUserInteract = () => { userTouched = true; _restoringStrip = false; };
      stage.addEventListener("touchstart", onUserInteract, { once: true, passive: true });
      stage.addEventListener("wheel", onUserInteract, { once: true, passive: true });

      const scrollToTarget = () => {
        if (userTouched || !state.reader.open || state.reader.mode !== "strip") return;
        const t = stage.querySelector(`img[data-page-idx="${targetIdx}"]`);
        if (t) t.scrollIntoView({ behavior: "auto", block: "start" });
      };

      pages.forEach((url, idx) => {
        const img = document.createElement("img");
        img.src = url;
        img.loading = (idx >= targetIdx - 2 && idx <= targetIdx + 5) || idx < 4 ? "eager" : "lazy";
        img.decoding = "async";
        img.dataset.pageIdx = String(idx);
        if (targetIdx > 0 && idx <= targetIdx) {
          img.addEventListener("load", () => { if (_restoringStrip) scrollToTarget(); }, { once: true });
        }
        stage.appendChild(img);
      });
      const d = state.comicDetail;
      if (d && state.reader.chapterIndex < d.chapters.length - 1) {
        const foot = document.createElement("div");
        foot.className = "reader-next-footer";
        const nextCh = d.chapters[state.reader.chapterIndex + 1];
        const btn = document.createElement("button");
        btn.className = "btn btn-primary btn-lg";
        btn.textContent = `下一话：${nextCh.title}`;
        btn.onclick = (e) => { e.stopPropagation(); openComicReader(state.reader.chapterIndex + 1, 0); };
        foot.appendChild(btn);
        stage.appendChild(foot);
      }
      if (targetIdx > 0) {
        requestAnimationFrame(() => {
          scrollToTarget();
          setTimeout(scrollToTarget, 220);
          setTimeout(scrollToTarget, 650);
        });
        _restoreStripTimer = setTimeout(() => { _restoringStrip = false; }, 2200);
        toast(`已恢复至第 ${targetIdx + 1} 页`);
      } else {
        stage.scrollTop = 0;
      }
    } else {
      const img = document.createElement("img");
      img.src = pages[state.reader.pageIndex];
      stage.appendChild(img);
      // Preload next 3 pages silently for zero-latency turning
      for (let off = 1; off <= 3; off++) {
        const nu = pages[state.reader.pageIndex + off];
        if (nu) { const pre = new Image(); pre.decoding = "async"; pre.src = nu; }
      }
    }
  }

  function stepReaderPage(delta) {
    if (!state.reader.open || state.reader.mode !== "page") return;
    const next = state.reader.pageIndex + delta;
    if (next < 0) {
      if (state.reader.chapterIndex > 0) openComicReader(state.reader.chapterIndex - 1, 0);
      else toast("已经是第一页");
      return;
    }
    if (next >= state.reader.pages.length) {
      const d = state.comicDetail;
      if (d && state.reader.chapterIndex < d.chapters.length - 1) openComicReader(state.reader.chapterIndex + 1, 0);
      else toast("已经是最后一页");
      return;
    }
    state.reader.pageIndex = next;
    renderReaderStage();
    saveComicProgress();
  }

  function closeComicReader() {
    closeReaderToc();
    _restoringStrip = false;
    clearTimeout(_restoreStripTimer);
    saveComicProgress();
    state.reader.open = false;
    $("#reader-stage").innerHTML = "";
    $("#comic-reader").classList.add("hidden");
    if (state.comicDetail) renderComicChapters();
  }

  function openReaderToc() {
    const d = state.comicDetail;
    if (!d || !d.chapters) return;
    $("#toc-manga-title").textContent = d.title || "章节目录";
    $("#toc-count").textContent = `共 ${d.chapters.length} 话`;
    $("#toc-search").value = "";
    renderReaderTocList();
    $("#reader-toc-backdrop").classList.remove("hidden");
    $("#reader-toc-drawer").classList.remove("hidden");
    syncNavGuard();
    setTimeout(() => {
      const cur = $("#toc-list .toc-item.current");
      if (cur) cur.scrollIntoView({ block: "center", behavior: "auto" });
    }, 30);
  }

  function closeReaderToc() {
    $("#reader-toc-backdrop").classList.add("hidden");
    $("#reader-toc-drawer").classList.add("hidden");
  }

  function renderReaderTocList() {
    const d = state.comicDetail;
    const box = $("#toc-list");
    if (!d || !box) return;
    const q = ($("#toc-search").value || "").trim().toLowerCase();
    $("#toc-sort-btn").textContent = state.reader.tocReverse ? "倒序 ↓" : "正序 ↑";

    let indexed = d.chapters.map((ch, idx) => ({ ch, idx }));
    if (state.reader.tocReverse) indexed.reverse();
    if (q) indexed = indexed.filter((x) => (x.ch.title || "").toLowerCase().includes(q));

    box.innerHTML = "";
    if (!indexed.length) {
      box.innerHTML = `<div class="empty-state">未找到匹配章节</div>`;
      return;
    }

    for (const { ch, idx } of indexed) {
      const isCur = idx === state.reader.chapterIndex;
      const btn = document.createElement("button");
      btn.className = `toc-item ${isCur ? "current" : ""}`;
      btn.innerHTML = `<span class="toc-item-name">${escapeHtml(ch.title)}</span>${isCur ? `<span class="toc-now-tag">正在阅读</span>` : ""}`;
      btn.onclick = () => {
        closeReaderToc();
        if (idx !== state.reader.chapterIndex) {
          openComicReader(idx, 0);
        }
      };
      box.appendChild(btn);
    }
  }

  // Strip-mode comic scroll auto-tracks current page & saves progress
  let stripScrollTimer = null;
  $("#reader-stage")?.addEventListener("scroll", () => {
    if (!state.reader.open || state.reader.mode !== "strip" || _restoringStrip) return;
    clearTimeout(stripScrollTimer);
    stripScrollTimer = setTimeout(() => {
      if (_restoringStrip) return;
      const imgs = $$("#reader-stage img[data-page-idx]");
      const mid = window.innerHeight * 0.35;
      for (const im of imgs) {
        const r = im.getBoundingClientRect();
        if (r.bottom >= mid) {
          const idx = parseInt(im.dataset.pageIdx, 10) || 0;
          if (idx !== state.reader.pageIndex) {
            state.reader.pageIndex = idx;
            updateReaderBarUI();
            saveComicProgress();
          }
          break;
        }
      }
    }, 250);
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.reader.open) saveComicProgress();
  });
  window.addEventListener("pagehide", () => {
    if (state.reader.open) saveComicProgress();
  });

  // Comics event bindings (bound lazily when comics chunk loads)
  $$(".comic-tab").forEach((b) => {
    b.addEventListener("click", () => {
      $$(".comic-tab").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state.comicTab = b.dataset.comicTab;
      loadComics();
    });
  });
  $("#comic-provider")?.addEventListener("change", () => {
    state.comicCategory = "all";
    loadComics(false);
  });
  $("#pica-tt")?.addEventListener("change", () => loadComics(false));
  $("#pica-sort")?.addEventListener("change", () => loadComics(false));
  $("#jm-time")?.addEventListener("change", () => loadComics(false));
  $("#btn-comic-more")?.addEventListener("click", () => loadComics(true));
  $("#btn-pica-config")?.addEventListener("click", openPicaConfigModal);
  $("#pica-config-close")?.addEventListener("click", closePicaConfigModal);
  $("#pica-config-modal")?.addEventListener("click", (e) => { if (e.target.id === "pica-config-modal") closePicaConfigModal(); });
  $("#pica-config-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    toast("正在登录 Pica...");
    try {
      await api("/api/pica/config", {
        method: "POST",
        body: JSON.stringify({
          account: $("#pica-account").value,
          password: $("#pica-password").value,
          proxy: $("#pica-proxy").value,
          channel: parseInt($("#pica-channel").value, 10),
          image_quality: $("#pica-quality").value,
        }),
      });
      toast("Pica 登录成功");
      closePicaConfigModal();
      loadComics();
    } catch (ex) { toast(`登录失败：${ex.message}`); }
  });
  $("#btn-pica-punch")?.addEventListener("click", async () => {
    try {
      await api("/api/pica/punch", { method: "POST", body: "{}" });
      toast("哔咔打卡成功");
    } catch (ex) { toast(`打卡失败：${ex.message}`); }
  });

  $("#comic-lang")?.addEventListener("change", () => { if (state.comicTab === "popular" || state.comicTab === "latest") loadComics(); });
  $("#btn-comic-search")?.addEventListener("click", loadComics);
  $("#comic-search")?.addEventListener("keydown", (e) => { if (e.key === "Enter") loadComics(); });
  $("#comic-detail-close")?.addEventListener("click", closeComicDetail);
  $("#comic-detail-modal")?.addEventListener("click", (e) => { if (e.target.id === "comic-detail-modal") closeComicDetail(); });

  $("#reader-close")?.addEventListener("click", closeComicReader);
  $("#reader-toc-btn")?.addEventListener("click", openReaderToc);
  $("#toc-close-btn")?.addEventListener("click", closeReaderToc);
  $("#reader-toc-backdrop")?.addEventListener("click", closeReaderToc);
  $("#toc-sort-btn")?.addEventListener("click", () => {
    state.reader.tocReverse = !state.reader.tocReverse;
    try { localStorage.setItem("novanas_ch_reverse", state.reader.tocReverse ? "1" : "0"); } catch {}
    renderComicChapters();
    renderReaderTocList();
  });
  $("#toc-search")?.addEventListener("input", renderReaderTocList);
  $("#reader-mode-btn")?.addEventListener("click", () => {
    state.reader.mode = state.reader.mode === "strip" ? "page" : "strip";
    renderReaderStage();
  });
  $("#reader-prev-ch")?.addEventListener("click", () => {
    if (state.reader.chapterIndex > 0) openComicReader(state.reader.chapterIndex - 1, 0);
  });
  $("#reader-next-ch")?.addEventListener("click", () => {
    const d = state.comicDetail;
    if (d && state.reader.chapterIndex < d.chapters.length - 1) openComicReader(state.reader.chapterIndex + 1, 0);
  });
  $("#reader-slider")?.addEventListener("input", (e) => {
    const idx = Math.max(0, parseInt(e.target.value, 10) - 1);
    state.reader.pageIndex = idx;
    updateReaderBarUI();
    if (state.reader.mode === "page") {
      renderReaderStage();
    } else {
      const targetImg = $(`#reader-stage img[data-page-idx="${idx}"]`);
      if (targetImg) targetImg.scrollIntoView({ behavior: "auto", block: "start" });
    }
  });
  $("#reader-stage")?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    if (state.reader.mode === "page") {
      const x = e.clientX / window.innerWidth;
      if (x < 0.28) { stepReaderPage(-1); return; }
      if (x > 0.72) { stepReaderPage(1); return; }
    }
    $("#comic-reader").classList.toggle("bars-hidden");
  });
  // Swipe in page mode of comic reader
  (() => {
    const stage = $("#reader-stage");
    if (!stage) return;
    let sx = 0, sy = 0, dx = 0, on = false;
    stage.addEventListener("touchstart", (e) => {
      if (state.reader.mode !== "page" || e.touches.length !== 1) { on = false; return; }
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; on = true;
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (!on || e.touches.length !== 1) return;
      const cx = e.touches[0].clientX - sx;
      const cy = e.touches[0].clientY - sy;
      if (Math.abs(cx) > Math.abs(cy) && Math.abs(cx) > 10) { e.preventDefault(); dx = cx; }
    }, { passive: false });
    stage.addEventListener("touchend", () => {
      if (!on) return;
      on = false;
      if (Math.abs(dx) >= 44) stepReaderPage(dx < 0 ? 1 : -1);
      dx = 0;
    }, { passive: true });
  })();
