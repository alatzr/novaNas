  // ================= Android TV / TCL 72" Full-Width Remote & Spatial Engine =================
  (function initNovaNASTvRemote() {
    // 1. Always wire the 4 explicit Media Center fullscreen buttons (Desktop, Mobile & TV)
    let tvFsMediaEl = null;

    function exitTvFullscreen() {
      if (tvFsMediaEl) {
        tvFsMediaEl.classList.remove("tv-fs-active");
        tvFsMediaEl = null;
      }
      document.documentElement.classList.remove("tv-video-fs");
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {}
      }
    }

    function requestMediaFullscreen(targetEl) {
      if (!targetEl) return false;
      if (document.documentElement.classList.contains("tv-mode")) {
        if (tvFsMediaEl && tvFsMediaEl !== targetEl) {
          tvFsMediaEl.classList.remove("tv-fs-active");
        }
        tvFsMediaEl = targetEl;
        targetEl.classList.add("tv-fs-active");
        document.documentElement.classList.add("tv-video-fs");
        try { window.NovaNASTV && window.NovaNASTV.setKeepScreenOn(true); } catch {}
        if (targetEl.tagName === "VIDEO") {
          try { if (targetEl.paused) targetEl.play().catch(() => {}); } catch {}
        }
        showVideoOsd("⛶", "已进入全屏 · 返回键退出", targetEl.tagName === "VIDEO" ? targetEl : null);
        return true;
      }
      const fn = targetEl.requestFullscreen
        || targetEl.webkitRequestFullscreen
        || targetEl.webkitEnterFullscreen
        || targetEl.mozRequestFullScreen;
      if (fn) {
        try {
          const p = fn.call(targetEl);
          if (p && typeof p.catch === "function") p.catch(() => {});
          return true;
        } catch {}
      }
      return false;
    }

    function fullscreenForPlayerButton(btnId) {
      if (btnId === "btn-dp-fullscreen") return requestMediaFullscreen(document.getElementById("drama-video"));
      if (btnId === "btn-sp-fullscreen") return requestMediaFullscreen(document.getElementById("src-video"));
      if (btnId === "btn-iptv-fullscreen") return requestMediaFullscreen(document.getElementById("iptv-video"));
      if (btnId === "btn-ap-fullscreen") {
        const ifr = document.getElementById("anime-iframe");
        const vid = document.getElementById("anime-video");
        if (ifr && !ifr.classList.contains("hidden") && ifr.offsetWidth > 0) return requestMediaFullscreen(ifr);
        return requestMediaFullscreen(vid);
      }
      return false;
    }

    document.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".tv-fs-btn");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (!fullscreenForPlayerButton(btn.id)) {
        toast("请先开始播放视频后再全屏");
      }
    });

    // 2. Detect TV Mode
    const params = new URLSearchParams(location.search || "");
    if (params.get("tv") === "1") {
      try { sessionStorage.setItem("novanas_tv_mode", "1"); } catch {}
    } else if (params.get("tv") === "0") {
      try { sessionStorage.removeItem("novanas_tv_mode"); } catch {}
    }

    const isTvEnv = (() => {
      if (params.get("tv") === "0") return false;
      if (typeof window.NovaNASTV !== "undefined") return true;
      if (/NovaNASTV|Android\s+TV|SmartTV|TCL|AFT[A-Z]/i.test(navigator.userAgent || "")) return true;
      if (params.get("tv") === "1") return true;
      try { if (sessionStorage.getItem("novanas_tv_mode") === "1") return true; } catch {}
      return false;
    })();

    if (!isTvEnv) return;

    document.documentElement.classList.add("tv-mode");

    const tvState = {
      focused: null,
      pointerMode: false,
      lastBackTs: 0,
      lastPageFocus: new Map(),
      osdTimer: null,
      hintTimer: null,
      menuOpen: false,
      cacheScope: null,
      cacheTs: 0,
      cacheItems: [],
      lastMusicTrackEl: null,
      lastMusicCtrlEl: null,
      homeBootFocused: false,
    };

    const FOCUS_SELECTOR = [
      "button:not([disabled]):not(.tile-pin-btn):not(.nav-group-toggle):not(.ym-dl-btn):not(.ym-row-like):not(.wp-del)",
      "a[href]",
      "input:not([type='hidden']):not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "[role='button']",
      "[role='tab']",
      ".launch-tile",
      ".metric-card-clickable",
      ".tv-top-back",
      ".tv-top-btn",
      ".tv-home-wp-btn",
      ".ym-pl-card",
      ".ym-track",
      ".wp-card",
      ".drama-video-stage",
      ".anime-stage",
      ".src-video-wrap",
      ".iptv-video-box",
      ".cinema-hero-cta",
      ".cinema-hero-arrow",
      ".cinema-continue-card",
      ".cinema-recent-chip",
      ".cinema-ep-range-btn",
      ".cinema-stage-retry-btn",
      ".fav-poster-card",
      ".iptv-recent-pill",
      ".drama-card",
      ".drama-ep-btn",
      ".drama-range-btn",
      ".drama-side-tab",
      ".anime-card",
      ".anime-ep-btn",
      ".file-row",
      ".fg-card",
      ".comic-card",
      ".game-card",
      ".game-recent-item",
      ".game-pill",
      ".iptv-ch-btn",
      ".iptv-ch-item",
      ".media-card",
      ".tv-qm-item",
    ].join(",");

    function invalidateCache() {
      tvState.cacheTs = 0;
      tvState.cacheItems = [];
      tvState.cacheScope = null;
    }

    // Inject slim TV Subpage Return Bar + Home Background/Settings shortcut pill (replaces removed sidebar!)
    function ensureTvChrome() {
      const ws = document.querySelector(".workspace");
      if (ws && !document.getElementById("tv-top-bar")) {
        const bar = document.createElement("div");
        bar.id = "tv-top-bar";
        bar.className = "tv-top-bar";
        bar.innerHTML = `
          <div class="tv-top-left">
            <button type="button" id="tv-top-back" class="tv-top-back">← 返回主页</button>
            <span id="tv-top-title" class="tv-top-title">NovaNAS TV</span>
          </div>
          <div class="tv-top-right">
            <button type="button" id="tv-top-wp" class="tv-top-btn">🎨 壁纸设置</button>
            <button type="button" id="tv-top-menu" class="tv-top-btn">☰ 遥控面板</button>
          </div>
        `;
        ws.insertBefore(bar, ws.firstChild);
        bar.querySelector("#tv-top-back").addEventListener("click", () => {
          if (typeof switchPage === "function") switchPage("home");
          syncTvTopBar();
          invalidateCache();
          setTimeout(() => ensureInitialFocus(), 100);
        });
        bar.querySelector("#tv-top-wp").addEventListener("click", () => {
          if (typeof switchPage === "function") switchPage("settings");
          syncTvTopBar();
          invalidateCache();
          setTimeout(() => ensureInitialFocus(), 140);
        });
        bar.querySelector("#tv-top-menu").addEventListener("click", () => openQuickMenu());
      }

      // Add a sleek "🎨 壁纸 / 设置" button in Home header so background settings stay 1 click away!
      const headMeta = document.querySelector("#page-home .head-meta");
      if (headMeta && !document.getElementById("tv-home-wp-btn")) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.id = "tv-home-wp-btn";
        btn.className = "tv-home-wp-btn";
        btn.textContent = "🎨 背景与设置";
        btn.addEventListener("click", () => {
          if (typeof switchPage === "function") switchPage("settings");
          syncTvTopBar();
          invalidateCache();
          setTimeout(() => ensureInitialFocus(), 150);
        });
        headMeta.insertBefore(btn, headMeta.firstChild);
      }
      syncTvTopBar();
    }

    function syncTvTopBar() {
      // Ensure all 8 core TV tiles are never left with .hidden from desktop "pinned" category filter
      const tvCoreIds = ["anime", "media", "music", "comics", "games", "files", "ai", "pc"];
      for (let i = 0; i < tvCoreIds.length; i++) {
        const tile = document.querySelector(`#home-app-launcher .launch-tile[data-app-id="${tvCoreIds[i]}"]`);
        if (tile && tile.classList.contains("hidden")) tile.classList.remove("hidden");
      }
      const bar = document.getElementById("tv-top-bar");
      if (!bar) return;
      const curPage = (state && state.activePage) || "home";
      const show = curPage !== "home";
      bar.classList.toggle("visible", show);
      const t = bar.querySelector("#tv-top-title");
      if (t) t.textContent = (typeof PAGE_TITLES !== "undefined" && PAGE_TITLES[curPage]) || "NovaNAS TV";
      const wpBtn = bar.querySelector("#tv-top-wp");
      if (wpBtn) wpBtn.style.display = curPage === "settings" ? "none" : "";
    }

    // Strict visibility check: prune cheap class flags BEFORE touching layout properties
    function isActuallyVisible(el) {
      if (!el || !el.isConnected || el.disabled) return false;
      if (el.classList.contains("hidden")) return false;
      let cur = el.parentElement;
      let hops = 0;
      while (cur && cur !== document.body && hops < 12) {
        if (cur.classList.contains("hidden")) return false;
        if (cur.classList.contains("page") && !cur.classList.contains("active")) return false;
        cur = cur.parentElement;
        hops++;
      }
      if (el.offsetWidth < 8 || el.offsetHeight < 8) return false;
      return true;
    }

    function getTopVisibleOverlay() {
      const priorityIds = [
        "#tv-quick-menu",
        "#pc-cast-overlay",
        "#cmdk-modal",
        "#ncm-qr-box",
        "#book-reader-overlay",
        "#reader-toc-drawer",
        "#comic-reader",
        "#comic-detail-modal",
        "#player-modal",
      ];
      for (let i = 0; i < priorityIds.length; i++) {
        const el = document.querySelector(priorityIds[i]);
        if (el && !el.classList.contains("hidden") && el.offsetWidth > 0) return el;
      }
      const openNativeDialogs = document.querySelectorAll("dialog[open]");
      if (openNativeDialogs.length) return openNativeDialogs[openNativeDialogs.length - 1];
      const overlays = document.querySelectorAll(".dialog-overlay:not(.hidden), .dialog-backdrop:not(.hidden)");
      for (let i = overlays.length - 1; i >= 0; i--) {
        if (overlays[i].offsetWidth > 0) return overlays[i];
      }
      const loginEl = document.querySelector("#login-view");
      if (loginEl && !loginEl.classList.contains("hidden") && loginEl.offsetWidth > 0) return loginEl;
      return null;
    }

    function getActiveScope() {
      const ov = getTopVisibleOverlay();
      if (ov) return { id: ov.id || "", overlay: true, roots: [ov], key: ov };
      const roots = [];
      const bar = document.getElementById("tv-top-bar");
      if (bar && bar.classList.contains("visible")) roots.push(bar);
      const activePage = document.querySelector(".page.active");
      if (activePage) roots.push(activePage);
      if (!roots.length) {
        const fallback = document.querySelector("#app-view") || document.body;
        return { id: fallback.id || "", overlay: false, roots: [fallback], key: fallback };
      }
      return { id: activePage ? activePage.id : "", overlay: false, roots, key: activePage || roots[0] };
    }

    function scopeContains(scope, el) {
      if (!scope || !el) return false;
      for (let i = 0; i < scope.roots.length; i++) {
        if (scope.roots[i].contains(el)) return true;
      }
      return false;
    }

    function scopeQuery(scope, sel) {
      if (!scope) return null;
      for (let i = 0; i < scope.roots.length; i++) {
        const found = scope.roots[i].querySelector(sel);
        if (found) return found;
      }
      return null;
    }

    function getCachedCandidates(scope) {
      const now = performance.now();
      const cacheKey = scope.key || scope;
      if (tvState.cacheScope === cacheKey && now - tvState.cacheTs < 220 && tvState.cacheItems.length) {
        return tvState.cacheItems;
      }
      const items = [];
      const seen = new Set();
      for (let rIdx = 0; rIdx < scope.roots.length; rIdx++) {
        const raw = scope.roots[rIdx].querySelectorAll(FOCUS_SELECTOR);
        for (let i = 0; i < raw.length; i++) {
          const el = raw[i];
          if (seen.has(el) || !isActuallyVisible(el)) continue;
          const parentUnit = el.parentElement && el.parentElement.closest(".launch-tile, .ym-track, .ym-pl-card, .wp-card, .game-card, .game-recent-item");
          if (parentUnit && parentUnit !== el) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          seen.add(el);
          items.push({
            el,
            l: r.left,
            r: r.right,
            t: r.top,
            b: r.bottom,
            w: r.width,
            h: r.height,
            cx: r.left + r.width * 0.5,
            cy: r.top + r.height * 0.5,
          });
        }
      }
      tvState.cacheScope = cacheKey;
      tvState.cacheTs = now;
      tvState.cacheItems = items;
      return items;
    }

    function ensureElementInViewport(el) {
      if (!el || !el.isConnected) return;
      // Batch all reads first before applying scroll writes to avoid layout thrashing
      const ops = [];
      const er0 = el.getBoundingClientRect();
      let offY = 0;
      let offX = 0;
      let cur = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const canScrollY = cur.scrollHeight > cur.clientHeight + 4;
        const canScrollX = cur.scrollWidth > cur.clientWidth + 4;
        if (canScrollY || canScrollX) {
          const sr = cur.getBoundingClientRect();
          const curTop = er0.top + offY;
          const curBot = er0.bottom + offY;
          const curLeft = er0.left + offX;
          const curRight = er0.right + offX;
          let nextTop = null;
          let nextLeft = null;
          if (canScrollY && sr.height > 40) {
            const padY = Math.min(72, Math.floor(sr.height * 0.18));
            if (curTop < sr.top + padY) {
              const cand = Math.max(0, cur.scrollTop - (sr.top + padY - curTop));
              offY += (cur.scrollTop - cand);
              nextTop = cand;
            } else if (curBot > sr.bottom - padY) {
              const delta = curBot - (sr.bottom - padY);
              offY -= delta;
              nextTop = cur.scrollTop + delta;
            }
          }
          if (canScrollX && sr.width > 60) {
            const padX = Math.min(54, Math.floor(sr.width * 0.14));
            if (curLeft < sr.left + padX) {
              const cand = Math.max(0, cur.scrollLeft - (sr.left + padX - curLeft));
              offX += (cur.scrollLeft - cand);
              nextLeft = cand;
            } else if (curRight > sr.right - padX) {
              const delta = curRight - (sr.right - padX);
              offX -= delta;
              nextLeft = cur.scrollLeft + delta;
            }
          }
          if (nextTop !== null || nextLeft !== null) {
            ops.push({ el: cur, top: nextTop, left: nextLeft });
          }
        }
        cur = cur.parentElement;
      }
      let scrolled = false;
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].top !== null) { ops[i].el.scrollTop = ops[i].top; scrolled = true; }
        if (ops[i].left !== null) { ops[i].el.scrollLeft = ops[i].left; scrolled = true; }
      }
      const fr = scrolled ? el.getBoundingClientRect() : er0;
      if (fr.bottom > window.innerHeight - 16 || fr.top < 16) {
        try { el.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" }); } catch {}
        scrolled = true;
      }
      if (scrolled) invalidateCache();
    }

    function setFocus(el, opts) {
      if (!el || !isActuallyVisible(el)) return false;
      const scroll = !opts || opts.scroll !== false;
      if (tvState.focused && tvState.focused !== el) {
        tvState.focused.classList.remove("tv-focus");
      }
      tvState.focused = el;
      el.classList.add("tv-focus");
      if (scroll) ensureElementInViewport(el);

      if (state && state.activePage && !getTopVisibleOverlay()) {
        if (!el.closest("#tv-top-bar")) {
          tvState.lastPageFocus.set(state.activePage, el);
        }
        if (state.activePage === "music") {
          if (el.matches(".ym-track, .ym-pl-card")) tvState.lastMusicTrackEl = el;
          else if (el.closest("#ym-stage")) tvState.lastMusicCtrlEl = el;
        }
      }
      return true;
    }

    function isInVisibleViewport(el) {
      if (!isActuallyVisible(el)) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 8 && r.top < window.innerHeight - 8 && r.right > 8 && r.left < window.innerWidth - 8;
    }

    function ensureInitialFocus() {
      syncTvTopBar();
      const scope = getActiveScope();
      if (tvState.focused && scopeContains(scope, tvState.focused) && isActuallyVisible(tvState.focused)) {
        if (!isInVisibleViewport(tvState.focused)) ensureElementInViewport(tvState.focused);
        return tvState.focused;
      }
      invalidateCache();
      const items = getCachedCandidates(scope);
      if (!items.length) return null;

      if (scope.id === "login-view") {
        const pw = scopeQuery(scope, "#login-password");
        if (pw && isActuallyVisible(pw)) { setFocus(pw, { scroll: false }); return pw; }
      }
      if (!scope.overlay && state && state.activePage) {
        if (state.activePage === "home") {
          const heroTile = scopeQuery(scope, '#home-app-launcher .launch-tile[data-app-id="anime"]')
            || scopeQuery(scope, "#home-app-launcher .launch-tile");
          if (heroTile && isActuallyVisible(heroTile)) { setFocus(heroTile); return heroTile; }
        }
        if (state.activePage === "music") {
          const firstTrack = scopeQuery(scope, "#music-list .ym-track")
            || scopeQuery(scope, "#ym-playlist-shelf .ym-pl-card")
            || scopeQuery(scope, "#ym-btn-play");
          if (firstTrack && isActuallyVisible(firstTrack)) { setFocus(firstTrack); return firstTrack; }
        }
        const fsBtns = ["#btn-dp-fullscreen", "#btn-ap-fullscreen", "#btn-sp-fullscreen"];
        for (let i = 0; i < fsBtns.length; i++) {
          const fb = scopeQuery(scope, fsBtns[i]);
          if (fb && isActuallyVisible(fb)) { setFocus(fb); return fb; }
        }
        const prev = tvState.lastPageFocus.get(state.activePage);
        if (prev && scopeContains(scope, prev) && isActuallyVisible(prev)) {
          setFocus(prev);
          return prev;
        }
        for (let i = 0; i < items.length; i++) {
          if (items[i].el.closest(".page.active") && isInVisibleViewport(items[i].el)) {
            setFocus(items[i].el);
            return items[i].el;
          }
        }
      }
      const onScreen = items.find((it) => isInVisibleViewport(it.el));
      setFocus((onScreen || items[0]).el);
      return (onScreen || items[0]).el;
    }

    // ---- Specialized Music Page (#page-music) Deterministic Navigation (O(1) sibling stepping) ----
    function handleMusicNavigation(current, dir) {
      if (!state || state.activePage !== "music" || getTopVisibleOverlay()) return null;
      if (current.classList.contains("ym-pl-card")) {
        if (dir === "right") {
          let n = current.nextElementSibling;
          while (n && (!n.classList.contains("ym-pl-card") || !isActuallyVisible(n))) n = n.nextElementSibling;
          return n || current;
        }
        if (dir === "left") {
          let p = current.previousElementSibling;
          while (p && (!p.classList.contains("ym-pl-card") || !isActuallyVisible(p))) p = p.previousElementSibling;
          if (p) return p;
          return tvState.lastMusicCtrlEl && isActuallyVisible(tvState.lastMusicCtrlEl)
            ? tvState.lastMusicCtrlEl
            : document.querySelector("#ym-btn-play");
        }
        if (dir === "down") {
          const firstSong = document.querySelector("#music-list .ym-track.playing") || document.querySelector("#music-list .ym-track");
          if (firstSong && isActuallyVisible(firstSong)) return firstSong;
        }
        if (dir === "up") {
          return document.querySelector("#music-search") || document.querySelector("#tv-top-back");
        }
      }
      if (current.classList.contains("ym-track")) {
        if (dir === "down") {
          let n = current.nextElementSibling;
          while (n && (!n.classList.contains("ym-track") || !isActuallyVisible(n))) n = n.nextElementSibling;
          return n || current;
        }
        if (dir === "up") {
          let p = current.previousElementSibling;
          while (p && (!p.classList.contains("ym-track") || !isActuallyVisible(p))) p = p.previousElementSibling;
          if (p) return p;
          return document.querySelector("#ym-playlist-shelf .ym-pl-card.active")
            || document.querySelector("#ym-playlist-shelf .ym-pl-card")
            || document.querySelector("#music-search");
        }
        if (dir === "left") {
          return tvState.lastMusicCtrlEl && isActuallyVisible(tvState.lastMusicCtrlEl)
            ? tvState.lastMusicCtrlEl
            : document.querySelector("#ym-btn-play");
        }
        if (dir === "right") return current;
      }
      if (current.closest("#ym-stage")) {
        if (dir === "right" && (current.id === "ym-btn-like" || current.id === "ym-seek" || current.id === "ym-volume")) {
          if (current.matches("input[type='range']")) return null;
          return tvState.lastMusicTrackEl && isActuallyVisible(tvState.lastMusicTrackEl)
            ? tvState.lastMusicTrackEl
            : (document.querySelector("#music-list .ym-track") || document.querySelector("#ym-playlist-shelf .ym-pl-card"));
        }
      }
      return null;
    }

    // ---- Row-First Deterministic W3C / Android TV Spatial Navigation ----
    function findSpatialNext(current, dir, items) {
      if (!current || !items.length) return items[0] ? items[0].el : null;

      // Dedicated deterministic navigation for Music page's 3-zone layout
      const musicTarget = handleMusicNavigation(current, dir);
      if (musicTarget) return musicTarget;

      if (!isInVisibleViewport(current)) {
        ensureElementInViewport(current);
        invalidateCache();
        items = getCachedCandidates(getActiveScope());
      }
      const cr = current.getBoundingClientRect();
      const cx = cr.left + cr.width * 0.5;
      const cy = cr.top + cr.height * 0.5;

      // Horizontal movement: strictly stay in the same row band!
      if (dir === "left" || dir === "right") {
        let sameRow = [];
        let nearBand = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.el === current) continue;
          const gapX = dir === "right" ? (it.l - cr.right) : (cr.left - it.r);
          const centerStep = dir === "right" ? (it.cx - cx) : (cx - it.cx);
          if (centerStep <= 8 || gapX < -Math.min(cr.width, it.w) * 0.45) continue;
          const overlapY = Math.min(cr.bottom, it.b) - Math.max(cr.top, it.t);
          const dy = Math.abs(it.cy - cy);
          const adjGapX = Math.max(0, gapX);
          if (overlapY > 4) {
            sameRow.push({ el: it.el, score: adjGapX * 3.0 + dy * 0.5 });
          } else if (dy <= 85 && it.b > 0 && it.t < window.innerHeight) {
            nearBand.push({ el: it.el, score: adjGapX * 2.0 + dy * 2.5 });
          }
        }
        const pool = sameRow.length ? sameRow : nearBand;
        if (!pool.length) return null;
        pool.sort((a, b) => a.score - b.score);
        return pool[0].el;
      }

      // Vertical movement: strictly pick the IMMEDIATELY NEXT ROW first, then nearest X!
      const maxJumpY = Math.max(window.innerHeight * 0.85, 580);
      const aligned = [];
      const fallback = [];

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.el === current) continue;
        const gapY = dir === "down" ? (it.t - cr.bottom) : (cr.top - it.b);
        const centerStep = dir === "down" ? (it.cy - cy) : (cy - it.cy);
        if (centerStep <= 8 || gapY < -Math.min(cr.height, it.h) * 0.4) continue;
        const adjGapY = Math.max(0, gapY);
        if (adjGapY > maxJumpY) continue;

        const overlapX = Math.min(cr.right, it.r) - Math.max(cr.left, it.l);
        const dx = Math.abs(it.cx - cx);
        if (overlapX > 4) {
          aligned.push({ el: it.el, gapY: adjGapY, dx, overlapX });
        } else {
          fallback.push({ el: it.el, gapY: adjGapY, dx });
        }
      }

      // Prefer the strictly closest vertical row (whether aligned or fallback) so we NEVER skip an entire row!
      const allVert = aligned.concat(fallback);
      if (!allVert.length) return null;
      let minGap = Infinity;
      for (let i = 0; i < allVert.length; i++) {
        if (allVert[i].gapY < minGap) minGap = allVert[i].gapY;
      }
      // Take all candidates sitting in that immediate next visual row (within 36px of minGap)
      const nextRowAligned = aligned.filter((c) => c.gapY <= minGap + 36);
      if (nextRowAligned.length) {
        nextRowAligned.sort((a, b) => (a.dx - a.overlapX * 0.35) - (b.dx - b.overlapX * 0.35));
        return nextRowAligned[0].el;
      }
      const nextRowAny = allVert.filter((c) => c.gapY <= minGap + 40);
      nextRowAny.sort((a, b) => a.dx - b.dx);
      return nextRowAny[0].el;
    }

    // ---- Video Fullscreen & Media Controls ----
    function getActiveVideo() {
      if (tvFsMediaEl && tvFsMediaEl.isConnected && tvFsMediaEl.tagName === "VIDEO") return tvFsMediaEl;
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) {
        if (fsEl.tagName === "VIDEO") return fsEl;
        const inner = fsEl.querySelector && fsEl.querySelector("video");
        if (inner) return inner;
      }
      const sels = [
        "#player-modal:not(.hidden) video",
        "#drama-player-view:not(.hidden) #drama-video",
        "#anime-player-view:not(.hidden) #anime-video",
        "#src-player-view:not(.hidden) #src-video",
        "#page-iptv.active #iptv-video",
        "#page-anime.active #iptv-video",
      ];
      for (let i = 0; i < sels.length; i++) {
        const v = document.querySelector(sels[i]);
        if (v && isActuallyVisible(v)) return v;
      }
      return null;
    }

    function isVideoFullscreenActive() {
      if (tvFsMediaEl && tvFsMediaEl.isConnected) return true;
      if (document.fullscreenElement || document.webkitFullscreenElement) return true;
      const modal = document.querySelector("#player-modal");
      return Boolean(modal && !modal.classList.contains("hidden") && modal.querySelector("video"));
    }

    function fmtClock(sec) {
      if (!isFinite(sec) || sec < 0) return "00:00";
      const s = Math.floor(sec);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      const pad = (n) => (n < 10 ? "0" + n : String(n));
      return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
    }

    function showVideoOsd(icon, label, video) {
      let el = document.getElementById("tv-video-osd");
      if (!el) {
        el = document.createElement("div");
        el.id = "tv-video-osd";
        el.className = "tv-video-osd";
        el.innerHTML = `
          <div class="tv-osd-head">
            <div class="tv-osd-badge"><span class="tv-osd-icon" id="tv-osd-icon">▶</span><span id="tv-osd-label"></span></div>
            <div class="tv-osd-time" id="tv-osd-time">00:00 / 00:00</div>
          </div>
          <div class="tv-osd-bar"><div class="tv-osd-fill" id="tv-osd-fill"></div></div>
          <div class="tv-osd-hints">OK 播放/暂停 · ←→ 快进/快退10秒 · ↑↓ 上/下一集 · 菜单 快捷面板 · 返回 退出</div>
        `;
        document.body.appendChild(el);
      }
      el.querySelector("#tv-osd-icon").textContent = icon || "▶";
      el.querySelector("#tv-osd-label").textContent = label || "";
      const tm = el.querySelector("#tv-osd-time");
      const fl = el.querySelector("#tv-osd-fill");
      if (video && isFinite(video.duration) && video.duration > 0) {
        const pct = Math.max(0, Math.min(100, (video.currentTime / video.duration) * 100));
        tm.textContent = `${fmtClock(video.currentTime)} / ${fmtClock(video.duration)}`;
        fl.style.width = `${pct.toFixed(1)}%`;
      } else {
        tm.textContent = "LIVE";
        fl.style.width = "100%";
      }
      el.classList.add("visible");
      clearTimeout(tvState.osdTimer);
      tvState.osdTimer = setTimeout(() => el.classList.remove("visible"), 2200);
    }

    function triggerEpisodeStep(delta) {
      const pairs = [
        ["#drama-player-view:not(.hidden)", "#btn-dp-prev", "#btn-dp-next"],
        ["#anime-player-view:not(.hidden)", "#btn-ap-prev", "#btn-ap-next"],
        ["#src-player-view:not(.hidden)", "#btn-sp-prev", "#btn-sp-next"],
        ["#player-modal:not(.hidden)", "#modal-prev", "#modal-next"],
      ];
      for (let i = 0; i < pairs.length; i++) {
        const wrap = document.querySelector(pairs[i][0]);
        if (wrap && isActuallyVisible(wrap)) {
          const btn = document.querySelector(delta > 0 ? pairs[i][2] : pairs[i][1]);
          if (btn && isActuallyVisible(btn)) { btn.click(); return true; }
        }
      }
      return false;
    }

    function showHintPill(html, ms) {
      let pill = document.getElementById("tv-hint-pill");
      if (!pill) {
        pill = document.createElement("div");
        pill.id = "tv-hint-pill";
        pill.className = "tv-hint-pill";
        document.body.appendChild(pill);
      }
      pill.innerHTML = html;
      pill.classList.add("visible");
      clearTimeout(tvState.hintTimer);
      tvState.hintTimer = setTimeout(() => pill.classList.remove("visible"), ms || 4200);
    }

    function ensureQuickMenu() {
      let el = document.getElementById("tv-quick-menu");
      if (el) return el;
      el = document.createElement("div");
      el.id = "tv-quick-menu";
      el.className = "tv-quick-menu-backdrop hidden";
      el.innerHTML = `
        <div class="tv-quick-menu-card" role="dialog" aria-modal="true" aria-label="TV 遥控快捷菜单">
          <div class="tv-qm-header">
            <div class="tv-qm-title">NovaNAS TV 遥控面板</div>
            <div class="tv-qm-sub" id="tv-qm-mode-tag">当前：方向键选焦模式</div>
          </div>
          <div class="tv-qm-list">
            <button type="button" class="tv-qm-item tv-qm-wide" data-tv-qm="pointer">
              <span class="tv-qm-ic">🖱️</span>
              <span class="tv-qm-meta">
                <strong id="tv-qm-pointer-label">切换为「遥控器虚拟鼠标模式」</strong>
                <span class="tv-qm-desc">方向键移动金色光标，适合复杂页面与精细点击</span>
              </span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="home">
              <span class="tv-qm-ic">🏠</span>
              <span class="tv-qm-meta"><strong>回到桌面</strong><span class="tv-qm-desc">NovaNAS TV 主桌面</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="settings">
              <span class="tv-qm-ic">🎨</span>
              <span class="tv-qm-meta"><strong>背景与设置</strong><span class="tv-qm-desc">更换壁纸与系统设置</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="pccast">
              <span class="tv-qm-ic">🖥️</span>
              <span class="tv-qm-meta"><strong>电脑原画投屏</strong><span class="tv-qm-desc">1080p60 声音+手柄直连</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="cinema">
              <span class="tv-qm-ic">🎬</span>
              <span class="tv-qm-meta"><strong>客厅影院模式</strong><span class="tv-qm-desc">极简大屏直播/影视</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="fullscreen">
              <span class="tv-qm-ic">📺</span>
              <span class="tv-qm-meta"><strong>视频全屏切换</strong><span class="tv-qm-desc">当前播放画面全屏</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="server">
              <span class="tv-qm-ic">🌐</span>
              <span class="tv-qm-meta"><strong>服务器设置</strong><span class="tv-qm-desc">切换局域网/公网入口</span></span>
            </button>
            <button type="button" class="tv-qm-item" data-tv-qm="exit">
              <span class="tv-qm-ic">✕</span>
              <span class="tv-qm-meta"><strong>退出应用</strong><span class="tv-qm-desc">返回电视系统桌面</span></span>
            </button>
          </div>
          <div class="tv-qm-footer">按 菜单键 / 长按 OK 键可随时呼出 · 返回键关闭</div>
        </div>
      `;
      el.addEventListener("click", (e) => {
        if (e.target === el) { closeQuickMenu(); return; }
        const btn = e.target.closest("[data-tv-qm]");
        if (!btn) return;
        const act = btn.dataset.tvQm;
        closeQuickMenu();
        if (act === "pointer") {
          tvState.pointerMode = !tvState.pointerMode;
          try { window.NovaNASTV && window.NovaNASTV.setPointerMode(tvState.pointerMode); } catch {}
          toast(tvState.pointerMode ? "已切换：遥控器虚拟鼠标模式（菜单键切回）" : "已切换：遥控器方向键选焦模式");
        } else if (act === "home") {
          if (typeof switchPage === "function") switchPage("home");
          syncTvTopBar();
          invalidateCache();
          setTimeout(() => ensureInitialFocus(), 100);
        } else if (act === "settings") {
          if (typeof switchPage === "function") switchPage("settings");
          syncTvTopBar();
          invalidateCache();
          setTimeout(() => ensureInitialFocus(), 140);
        } else if (act === "pccast") {
          if (typeof window.__novanasStartPcCast === "function") {
            window.__novanasStartPcCast();
          } else {
            if (typeof switchPage === "function") switchPage("pc");
            syncTvTopBar();
          }
        } else if (act === "cinema") {
          location.href = "/tv.html";
        } else if (act === "fullscreen") {
          const v = getActiveVideo();
          if (tvFsMediaEl || document.fullscreenElement || document.webkitFullscreenElement) {
            exitTvFullscreen();
          } else if (v) {
            requestMediaFullscreen(v);
          } else {
            toast("当前页面没有可全屏的视频");
          }
        } else if (act === "server") {
          if (window.NovaNASTV && window.NovaNASTV.openServerSettings) window.NovaNASTV.openServerSettings();
          else toast("仅在 NovaNAS TV 客户端内支持切换服务器地址");
        } else if (act === "exit") {
          if (window.NovaNASTV && window.NovaNASTV.exitApp) window.NovaNASTV.exitApp();
        }
      });
      document.body.appendChild(el);
      return el;
    }

    function openQuickMenu() {
      const el = ensureQuickMenu();
      const tag = el.querySelector("#tv-qm-mode-tag");
      const pl = el.querySelector("#tv-qm-pointer-label");
      if (tag) tag.textContent = tvState.pointerMode ? "当前：虚拟鼠标模式" : "当前：方向键选焦模式";
      if (pl) pl.textContent = tvState.pointerMode ? "切换回「方向键选焦模式」" : "切换为「遥控器虚拟鼠标模式」";
      el.classList.remove("hidden");
      tvState.menuOpen = true;
      invalidateCache();
      const first = el.querySelector(".tv-qm-item");
      if (first) setFocus(first, { scroll: false });
    }

    function closeQuickMenu() {
      const el = document.getElementById("tv-quick-menu");
      if (el) el.classList.add("hidden");
      tvState.menuOpen = false;
      invalidateCache();
      setTimeout(() => ensureInitialFocus(), 30);
    }

    function handleTvBack() {
      invalidateCache();
      if (tvState.menuOpen) { closeQuickMenu(); return "handled"; }
      if (tvFsMediaEl || document.fullscreenElement || document.webkitFullscreenElement) {
        exitTvFullscreen();
        setTimeout(() => ensureInitialFocus(), 40);
        return "handled";
      }
      const castOv = document.querySelector("#pc-cast-overlay");
      if (castOv && !castOv.classList.contains("hidden")) {
        if (typeof window.__novanasStopPcCast === "function") window.__novanasStopPcCast();
        else castOv.classList.add("hidden");
        setTimeout(() => ensureInitialFocus(), 80);
        return "handled";
      }
      const active = document.activeElement;
      if (active && active.matches("input, textarea") && active.id !== "login-password") {
        active.blur();
        return "handled";
      }
      const ncmQr = document.querySelector("#ncm-qr-box");
      if (ncmQr && !ncmQr.classList.contains("hidden")) {
        document.querySelector("#btn-ncm-qr-cancel")?.click();
        setTimeout(() => ensureInitialFocus(), 60);
        return "handled";
      }
      const subBacks = [
        ["#drama-player-view:not(.hidden)", "#btn-drama-back"],
        ["#anime-player-view:not(.hidden)", "#btn-anime-back"],
        ["#src-player-view:not(.hidden)", "#btn-src-back"],
        ["#anime-bgm-view:not(.hidden)", "#btn-bgm-back"],
      ];
      for (let i = 0; i < subBacks.length; i++) {
        const vw = document.querySelector(subBacks[i][0]);
        if (vw && isActuallyVisible(vw)) {
          const btn = document.querySelector(subBacks[i][1]);
          if (btn) { btn.click(); setTimeout(() => ensureInitialFocus(), 120); return "handled"; }
        }
      }
      if (document.querySelector("#book-reader-overlay:not(.hidden)")) {
        window.__novanasBridge?.chunks?.books?.closeBookReader?.();
        setTimeout(() => ensureInitialFocus(), 80);
        return "handled";
      }
      if (document.querySelector("#cmdk-modal:not(.hidden)")) {
        if (typeof closeCmdk === "function") closeCmdk();
        setTimeout(() => ensureInitialFocus(), 60);
        return "handled";
      }
      if (document.querySelector("#player-modal:not(.hidden)")) {
        if (typeof closePreview === "function") closePreview();
        else document.querySelector("#modal-close")?.click();
        setTimeout(() => ensureInitialFocus(), 60);
        return "handled";
      }
      if (document.querySelector("#comic-reader:not(.hidden)")) {
        window.__novanasBridge?.chunks?.comics?.closeComicReader?.();
        setTimeout(() => ensureInitialFocus(), 80);
        return "handled";
      }
      const openNativeDialogs = document.querySelectorAll("dialog[open]");
      if (openNativeDialogs.length) {
        try { openNativeDialogs[openNativeDialogs.length - 1].close(); } catch {}
        setTimeout(() => ensureInitialFocus(), 60);
        return "handled";
      }
      const overlays = document.querySelectorAll(".dialog-overlay:not(.hidden), .dialog-backdrop:not(.hidden)");
      if (overlays.length) {
        overlays[overlays.length - 1].classList.add("hidden");
        setTimeout(() => ensureInitialFocus(), 60);
        return "handled";
      }
      if (state && state.activePage === "files" && state.currentDir && state.currentDir !== "/") {
        const parts = state.currentDir.split("/").filter(Boolean);
        parts.pop();
        if (typeof loadFiles === "function") loadFiles("/" + parts.join("/"));
        setTimeout(() => ensureInitialFocus(), 140);
        return "handled";
      }
      if (state && state.activePage && state.activePage !== "home") {
        if (typeof switchPage === "function") switchPage("home");
        syncTvTopBar();
        setTimeout(() => ensureInitialFocus(), 100);
        return "handled";
      }
      const now = Date.now();
      if (now - tvState.lastBackTs < 2200) {
        if (window.NovaNASTV && window.NovaNASTV.exitApp) {
          window.NovaNASTV.exitApp();
          return "exit";
        }
      }
      tvState.lastBackTs = now;
      toast("再按一次返回键退出 NovaNAS TV（菜单键打开快捷面板）");
      return "handled";
    }

    function dispatchTvAction(action) {
      if (action === "menu") {
        if (tvState.menuOpen) closeQuickMenu(); else openQuickMenu();
        return "handled";
      }
      if (action === "home") {
        if (tvState.menuOpen) closeQuickMenu();
        if (typeof switchPage === "function") switchPage("home");
        syncTvTopBar();
        invalidateCache();
        setTimeout(() => ensureInitialFocus(), 100);
        return "handled";
      }
      if (action === "back") return handleTvBack();

      const activeEl = document.activeElement;
      const editingText = activeEl && activeEl.matches("input:not([type='checkbox']):not([type='radio']):not([type='range']), textarea");
      if (editingText && (action === "left" || action === "right")) return "input";

      // Media key & fullscreen video controls
      const video = getActiveVideo();
      const inFsVideo = isVideoFullscreenActive();
      if (video && (inFsVideo || action === "play_pause" || action === "ff" || action === "rw" || action === "ch_up" || action === "ch_down")) {
        if (action === "play_pause" || (inFsVideo && action === "ok")) {
          if (video.paused) { video.play().catch(() => {}); showVideoOsd("▶", "继续播放", video); }
          else { video.pause(); showVideoOsd("⏸", "已暂停", video); }
          return "handled";
        }
        if (action === "ff" || (inFsVideo && action === "right")) {
          if (isFinite(video.duration) && video.duration > 0) {
            video.currentTime = Math.min(video.duration - 1, video.currentTime + 10);
            showVideoOsd("⏩", "快进 +10 秒", video);
          }
          return "handled";
        }
        if (action === "rw" || (inFsVideo && action === "left")) {
          if (isFinite(video.duration) && video.duration > 0) {
            video.currentTime = Math.max(0, video.currentTime - 10);
            showVideoOsd("⏪", "快退 -10 秒", video);
          }
          return "handled";
        }
        if (action === "ch_up" || (inFsVideo && action === "up")) {
          if (triggerEpisodeStep(-1)) showVideoOsd("⏮", "上一集 / 上一台", video);
          else { video.volume = Math.min(1, (video.volume || 1) + 0.1); showVideoOsd("🔊", `音量 ${Math.round(video.volume * 100)}%`, video); }
          return "handled";
        }
        if (action === "ch_down" || (inFsVideo && action === "down")) {
          if (triggerEpisodeStep(1)) showVideoOsd("⏭", "下一集 / 下一台", video);
          else { video.volume = Math.max(0, (video.volume || 1) - 0.1); showVideoOsd("🔉", `音量 ${Math.round(video.volume * 100)}%`, video); }
          return "handled";
        }
      }

      // Music remote media keys when on music page
      if (state && state.activePage === "music" && !video) {
        if (action === "play_pause") { document.querySelector("#ym-btn-play")?.click(); return "handled"; }
        if (action === "ch_up" || action === "rw") { document.querySelector("#ym-btn-prev")?.click(); return "handled"; }
        if (action === "ch_down" || action === "ff") { document.querySelector("#ym-btn-next")?.click(); return "handled"; }
      }

      if (action === "up" || action === "down" || action === "left" || action === "right") {
        if (editingText && (action === "up" || action === "down")) activeEl.blur();
        const scope = getActiveScope();
        const current = ensureInitialFocus();
        // Smooth range slider stepping on Left/Right (e.g. Music seek & volume)
        if (current && current.matches("input[type='range']") && (action === "left" || action === "right")) {
          const min = Number(current.min || 0);
          const max = Number(current.max || 100);
          const step = Math.max((max - min) * 0.05, Number(current.step) || 1);
          const curVal = Number(current.value || 0);
          const nextVal = Math.max(min, Math.min(max, curVal + (action === "right" ? step : -step)));
          current.value = String(Math.round(nextVal));
          current.dispatchEvent(new Event("input", { bubbles: true }));
          current.dispatchEvent(new Event("change", { bubbles: true }));
          return "handled";
        }

        const musicFast = handleMusicNavigation(current, action);
        if (musicFast && musicFast !== current) {
          setFocus(musicFast);
          return "handled";
        }
        const items = getCachedCandidates(scope);
        if (!items.length) return "handled";

        const next = findSpatialNext(current, action, items);
        if (next && next !== current) {
          setFocus(next);
        } else if (action === "down" || action === "up") {
          const scroller = (current && current.closest(".ym-track-list, .content-scroll, .drama-side-panel, .iptv-channel-list, .dialog-body")) || document.querySelector(".content-scroll");
          if (scroller && scroller.scrollHeight > scroller.clientHeight + 4) {
            const oldTop = scroller.scrollTop;
            scroller.scrollTop += (action === "down" ? 260 : -260);
            if (scroller.scrollTop !== oldTop) {
              invalidateCache();
              const fresh = getCachedCandidates(scope);
              const afterScroll = findSpatialNext(current, action, fresh);
              if (afterScroll && afterScroll !== current) setFocus(afterScroll);
            }
          }
        }
        return "handled";
      }

      if (action === "ok") {
        // When PC Cast overlay is open and HUD is hidden, pressing OK reveals the HUD controls
        const castOv = document.querySelector("#pc-cast-overlay");
        const castHud = document.querySelector("#pc-cast-hud");
        if (castOv && !castOv.classList.contains("hidden") && castHud && castHud.classList.contains("hud-hidden")) {
          if (typeof window.__novanasTogglePcCastHud === "function") window.__novanasTogglePcCastHud();
          invalidateCache();
          const closeBtn = document.querySelector("#btn-cast-close");
          if (closeBtn) setFocus(closeBtn, { scroll: false });
          return "handled";
        }
        invalidateCache();
        const current = ensureInitialFocus();
        if (!current) return "handled";
        if (current.matches(".drama-video-stage, .anime-stage, .src-video-wrap, .iptv-video-box")) {
          const ifr = current.querySelector("iframe:not(.hidden)");
          const vid = current.querySelector("video");
          if (ifr && isActuallyVisible(ifr)) requestMediaFullscreen(ifr);
          else if (vid) requestMediaFullscreen(vid);
          return "handled";
        }
        if (current.matches("input:not([type='checkbox']):not([type='radio']):not([type='range']), textarea")) {
          current.focus();
          return "input";
        }
        if (current.matches("select")) {
          const opts = current.options;
          if (opts && opts.length) {
            current.selectedIndex = (current.selectedIndex + 1) % opts.length;
            current.dispatchEvent(new Event("change", { bubbles: true }));
            toast(`${current.title || "选项"}: ${opts[current.selectedIndex].text}`);
          }
          return "handled";
        }
        if (current.matches("video")) {
          requestMediaFullscreen(current);
          return "handled";
        }
        const wasPlayerVisible = Boolean(
          document.querySelector("#drama-player-view:not(.hidden), #anime-player-view:not(.hidden), #src-player-view:not(.hidden)")
        );
        current.click();
        setTimeout(() => { syncTvTopBar(); invalidateCache(); ensureInitialFocus(); }, 220);
        setTimeout(() => {
          syncTvTopBar();
          invalidateCache();
          // Only auto-focus fullscreen button when transitioning INTO a player view from hub/list
          if (!wasPlayerVisible) {
            const fsBtns = ["#btn-dp-fullscreen", "#btn-ap-fullscreen", "#btn-sp-fullscreen"];
            for (let i = 0; i < fsBtns.length; i++) {
              const fb = document.querySelector(fsBtns[i]);
              if (fb && isActuallyVisible(fb)) { setFocus(fb); return; }
            }
          }
          ensureInitialFocus();
        }, 580);
        return "handled";
      }
      return "ignored";
    }

    window.__novanasTvKey = dispatchTvAction;
    window.__novanasTvSetPointerMode = (enabled) => {
      tvState.pointerMode = Boolean(enabled);
    };
    window.__novanasTvInvalidate = invalidateCache;

    document.addEventListener("keydown", (e) => {
      if (tvState.pointerMode) return;
      const map = {
        ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
        Enter: "ok", NumpadEnter: "ok",
        Escape: "back", BrowserBack: "back", GoBack: "back",
        ContextMenu: "menu", F2: "menu",
        MediaPlayPause: "play_pause", MediaFastForward: "ff", MediaRewind: "rw",
        ChannelUp: "ch_up", ChannelDown: "ch_down",
      };
      const act = map[e.key];
      if (!act) return;
      const active = document.activeElement;
      if (act === "ok" && active && active.matches("input, textarea")) return;
      if ((act === "left" || act === "right") && active && active.matches("input:not([type='checkbox']):not([type='radio']):not([type='range']), textarea")) return;
      const res = dispatchTvAction(act);
      if (res === "handled" || res === "exit") {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    document.addEventListener("play", (e) => {
      if (e.target && e.target.tagName === "VIDEO") {
        try { window.NovaNASTV && window.NovaNASTV.setKeepScreenOn(true); } catch {}
      }
    }, true);
    document.addEventListener("pause", (e) => {
      if (e.target && e.target.tagName === "VIDEO") {
        try { window.NovaNASTV && window.NovaNASTV.setKeepScreenOn(false); } catch {}
      }
    }, true);

    let bootChecks = 0;
    const bootTimer = setInterval(() => {
      bootChecks++;
      const appVis = document.querySelector("#app-view:not(.hidden)");
      const loginVis = document.querySelector("#login-view:not(.hidden)");
      if (appVis) {
        ensureTvChrome();
        if (!tvState.homeBootFocused) {
          const heroTile = document.querySelector('#home-app-launcher .launch-tile[data-app-id="anime"]');
          if (heroTile && isActuallyVisible(heroTile)) {
            tvState.homeBootFocused = true;
            invalidateCache();
            setFocus(heroTile, { scroll: false });
            clearInterval(bootTimer);
            return;
          }
        }
        invalidateCache();
        ensureInitialFocus();
        if (bootChecks > 20) clearInterval(bootTimer);
      } else if (loginVis) {
        invalidateCache();
        ensureInitialFocus();
      }
      if (bootChecks > 30) clearInterval(bootTimer);
    }, 250);

    window.addEventListener("load", () => {
      setTimeout(() => {
        ensureTvChrome();
        invalidateCache();
        ensureInitialFocus();
        showHintPill('<kbd>方向键</kbd> 选焦 · <kbd>OK</kbd> 确认/全屏 · <kbd>菜单 / 长按OK</kbd> 快捷面板', 5000);
      }, 400);
    });
  })();
