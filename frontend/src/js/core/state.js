  const state = {
    ip: location.hostname,
    activePage: "home",
    currentDir: "/",
    rawItems: [],
    viewItems: [],
    selected: new Set(),
    lastSelectedIndex: -1,
    clipboard: { mode: null, paths: [] },
    fileSearch: "",
    fileViewMode: "list",
    sortBy: "name",
    sortAsc: true,
    moveTargetDir: "/",
    movePendingPaths: [],
    mediaData: { videos: [], photos: [] },
    mediaTab: "all-video",
    mediaSearch: "",
    pollTimer: null,
    activeModalLink: "",
    previewList: [],
    previewIndex: -1,
    comicProvider: "pica", // 'pica' | 'jm' | 'mangadex' | 'venera:<key>'
    comicPage: 1,
    comicHasMore: false,
    comicCategory: "all",
    picaCategories: [],
    picaCatsLoaded: false,
    comicLoadingMore: false,
    comicTab: "popular",
    comicBooks: [],
    comicFavs: [],
    veneraSourcesLoaded: false,
    picaLoggedIn: false,
    comicDlTimer: null,
    comicDetail: null, // { source, id, title, cover, desc, tags, chapters, progress }
    reader: {
      open: false,
      mode: "strip", // 'strip' | 'page'
      chapterIndex: 0,
      pages: [],
      pageIndex: 0,
      tocReverse: (() => { try { return localStorage.getItem("novanas_ch_reverse") === "1"; } catch { return false; } })(),
    },
    iptv: {
      loaded: false,
      activeSource: "vbskycn_v4",
      customUrl: "",
      groups: [],
      channels: [],
      favorites: [],
      activeGroup: "ALL",
      currentChannel: null,
      lineIndex: 0,
      hls: null,
    },
  };

  function fmtBytes(n) {
    if (!n || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function fmtTime(ts) {
    if (!ts) return "--";
    const d = new Date(ts * 1000);
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtShortDate(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    const pad = (x) => String(x).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return d > 0 ? `${d}天 ${h}小时 ${m}分` : `${h}小时 ${m}分`;
  }

  function setRing(el, pct) {
    if (!el) return;
    const p = Math.max(0, Math.min(100, pct || 0));
    el.style.strokeDashoffset = String(RING_CIRC * (1 - p / 100));
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
  }
