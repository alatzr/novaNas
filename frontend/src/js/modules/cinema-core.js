  // ================= Flagship Cinema Core Helpers (ES2020 / Chromium 83 safe) =================
  const CINEMA_PREFS_KEY = "novanas_cinema_prefs_v1";
  const DEFAULT_CINEMA_PREFS = {
    speed: 1,
    autonext: true,
    dmEnabled: true,
    dmOpacity: 0.85,
    dmSize: 18,
    dmArea: 75,
    recentSearches: [],
    recentIptv: [],
  };

  function loadCinemaPrefs() {
    try {
      const raw = localStorage.getItem(CINEMA_PREFS_KEY);
      if (!raw) return Object.assign({}, DEFAULT_CINEMA_PREFS);
      const parsed = JSON.parse(raw);
      return Object.assign({}, DEFAULT_CINEMA_PREFS, parsed && typeof parsed === "object" ? parsed : {});
    } catch (_) {
      return Object.assign({}, DEFAULT_CINEMA_PREFS);
    }
  }

  function saveCinemaPrefs(patch) {
    const next = Object.assign(loadCinemaPrefs(), patch || {});
    try {
      localStorage.setItem(CINEMA_PREFS_KEY, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  function cinemaRenderSkeletons(container, count = 12) {
    if (!container) return;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const card = document.createElement("div");
      card.className = "cinema-skeleton-card";
      card.innerHTML =
        '<div class="cinema-skeleton-poster"></div>' +
        '<div class="cinema-skeleton-lines">' +
        '<div class="cinema-skeleton-line"></div>' +
        '<div class="cinema-skeleton-line short"></div>' +
        '</div>';
      frag.appendChild(card);
    }
    container.replaceChildren(frag);
  }

  function cinemaAttachImgFade(img, fallbackText = "🎬") {
    if (!img) return;
    img.classList.add("cinema-poster-img");
    const markLoaded = () => img.classList.add("is-loaded");
    if (img.complete && img.naturalWidth > 0) {
      markLoaded();
      return;
    }
    img.addEventListener("load", markLoaded, { once: true });
    img.addEventListener("error", () => {
      if (img.dataset.fallbackDone === "1") {
        const parent = img.parentElement;
        if (parent) {
          const ph = document.createElement("div");
          ph.className = "drama-poster-fallback";
          ph.textContent = fallbackText;
          img.replaceWith(ph);
        }
        return;
      }
      img.dataset.fallbackDone = "1";
      const parent = img.parentElement;
      if (parent && !img.dataset.retrySrc) {
        const ph = document.createElement("div");
        ph.className = "drama-poster-fallback";
        ph.textContent = fallbackText;
        img.replaceWith(ph);
      }
    }, { once: true });
  }

  function cinemaAddRecentSearch(kw) {
    const clean = String(kw || "").trim();
    if (!clean) return;
    const prefs = loadCinemaPrefs();
    const list = Array.isArray(prefs.recentSearches) ? prefs.recentSearches.slice() : [];
    const next = [clean].concat(list.filter((x) => x !== clean)).slice(0, 10);
    saveCinemaPrefs({ recentSearches: next });
  }

  function cinemaRenderRecentSearches(box, onSelect) {
    if (!box) return;
    const prefs = loadCinemaPrefs();
    const list = Array.isArray(prefs.recentSearches) ? prefs.recentSearches : [];
    if (!list.length) {
      box.classList.add("hidden");
      box.replaceChildren();
      return;
    }
    box.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    const lbl = document.createElement("span");
    lbl.className = "cinema-recent-label";
    lbl.textContent = "最近搜索:";
    frag.appendChild(lbl);
    for (const kw of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cinema-recent-chip";
      btn.textContent = kw;
      btn.addEventListener("click", () => onSelect(kw));
      frag.appendChild(btn);
    }
    const clr = document.createElement("button");
    clr.type = "button";
    clr.className = "cinema-recent-clear";
    clr.textContent = "清空";
    clr.addEventListener("click", () => {
      saveCinemaPrefs({ recentSearches: [] });
      cinemaRenderRecentSearches(box, onSelect);
    });
    frag.appendChild(clr);
    box.replaceChildren(frag);
  }

  const _cinemaOsdTimers = new WeakMap();
  function cinemaShowOsd(osdEl, text) {
    if (!osdEl || !text) return;
    osdEl.textContent = text;
    osdEl.classList.add("visible");
    const prev = _cinemaOsdTimers.get(osdEl);
    if (prev) clearTimeout(prev);
    const tid = setTimeout(() => {
      osdEl.classList.remove("visible");
    }, 1150);
    _cinemaOsdTimers.set(osdEl, tid);
  }

  function cinemaFormatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
  }

  function cinemaFormatProgress(pos, dur) {
    const p = Math.max(0, Number(pos) || 0);
    const d = Math.max(0, Number(dur) || 0);
    const pct = d > 1 ? Math.max(2, Math.min(100, Math.round((p / d) * 100))) : 0;
    const text = d > 1
      ? `${cinemaFormatSec(p)} / ${cinemaFormatSec(d)}`
      : (p > 2 ? `已看 ${cinemaFormatSec(p)}` : "");
    return { pct, text };
  }

  function cinemaBindPlayerHotkeys(getCtx) {
    document.addEventListener("keydown", (e) => {
      if (document.documentElement.classList.contains("tv-mode")) return;
      const tag = ((e.target && e.target.tagName) || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const ctx = getCtx();
      if (!ctx || !ctx.video) return;
      const v = ctx.video;
      const osd = ctx.osd;
      const k = e.key;
      const low = k.toLowerCase();
      if (k === " " || low === "k") {
        e.preventDefault();
        if (v.paused) {
          v.play().catch(() => {});
          cinemaShowOsd(osd, "▶ 播放");
        } else {
          v.pause();
          cinemaShowOsd(osd, "⏸ 暂停");
        }
      } else if (k === "ArrowRight") {
        e.preventDefault();
        const next = Math.min(Number.isFinite(v.duration) ? v.duration : v.currentTime + 10, v.currentTime + 10);
        v.currentTime = next;
        cinemaShowOsd(osd, `快进 +10s · ${cinemaFormatSec(next)}`);
      } else if (k === "ArrowLeft") {
        e.preventDefault();
        const next = Math.max(0, v.currentTime - 10);
        v.currentTime = next;
        cinemaShowOsd(osd, `快退 -10s · ${cinemaFormatSec(next)}`);
      } else if (k === "ArrowUp") {
        e.preventDefault();
        v.volume = Math.min(1, Number((v.volume + 0.1).toFixed(2)));
        cinemaShowOsd(osd, `音量 ${Math.round(v.volume * 100)}%`);
      } else if (k === "ArrowDown") {
        e.preventDefault();
        v.volume = Math.max(0, Number((v.volume - 0.1).toFixed(2)));
        cinemaShowOsd(osd, `音量 ${Math.round(v.volume * 100)}%`);
      } else if (low === "m") {
        e.preventDefault();
        v.muted = !v.muted;
        cinemaShowOsd(osd, v.muted ? "🔇 静音" : "🔊 取消静音");
      } else if (low === "f") {
        e.preventDefault();
        if (typeof ctx.onFullscreen === "function") ctx.onFullscreen();
        else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (v.requestFullscreen) v.requestFullscreen().catch(() => {});
      } else if (low === "d" && typeof ctx.onDanmaku === "function") {
        e.preventDefault();
        ctx.onDanmaku();
      } else if (low === "n" && typeof ctx.onNext === "function") {
        e.preventDefault();
        ctx.onNext();
      } else if (low === "p" && typeof ctx.onPrev === "function") {
        e.preventDefault();
        ctx.onPrev();
      } else if (low === "s" && typeof ctx.onSkipIntro === "function") {
        e.preventDefault();
        ctx.onSkipIntro();
      } else if (k === "Escape" && typeof ctx.onExit === "function") {
        e.preventDefault();
        ctx.onExit();
      }
    });
  }

  function cinemaAttachDoubleTap(video, osdEl) {
    if (!video || video.dataset.dtapBound === "1") return;
    video.dataset.dtapBound = "1";
    let lastTapTs = 0;
    let lastTapX = 0;
    video.addEventListener("touchend", (ev) => {
      if (!ev.changedTouches || ev.changedTouches.length !== 1 || !video.readyState) return;
      const t = ev.changedTouches[0];
      const rect = video.getBoundingClientRect();
      if (t.clientY >= rect.bottom - 48) return;
      const now = Date.now();
      const dt = now - lastTapTs;
      if (dt > 40 && dt < 290 && Math.abs(t.clientX - lastTapX) < 60) {
        lastTapTs = 0;
        const rel = (t.clientX - rect.left) / Math.max(1, rect.width);
        if (rel < 0.34) {
          const next = Math.max(0, video.currentTime - 10);
          video.currentTime = next;
          cinemaShowOsd(osdEl, `↺ -10s · ${cinemaFormatSec(next)}`);
        } else if (rel > 0.66) {
          const cap = Number.isFinite(video.duration) ? video.duration : video.currentTime + 10;
          const next = Math.min(cap, video.currentTime + 10);
          video.currentTime = next;
          cinemaShowOsd(osdEl, `↻ +10s · ${cinemaFormatSec(next)}`);
        } else {
          if (video.paused) {
            video.play().catch(() => {});
            cinemaShowOsd(osdEl, "▶ 播放");
          } else {
            video.pause();
            cinemaShowOsd(osdEl, "⏸ 暂停");
          }
        }
        if (ev.cancelable) ev.preventDefault();
      } else {
        lastTapTs = now;
        lastTapX = t.clientX;
      }
    }, { passive: false });
  }
