  // Chromium 83+ (Android TV WebView) lightweight polyfills
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, "at", {
      value(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return (n < 0 || n >= this.length) ? undefined : this[n]; },
      writable: true, enumerable: false, configurable: true,
    });
  }
  if (!String.prototype.at) {
    Object.defineProperty(String.prototype, "at", {
      value(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return (n < 0 || n >= this.length) ? undefined : this.charAt(n); },
      writable: true, enumerable: false, configurable: true,
    });
  }
  if (!String.prototype.replaceAll) {
    Object.defineProperty(String.prototype, "replaceAll", {
      value(search, replacement) { return search instanceof RegExp ? this.replace(search, replacement) : this.split(String(search)).join(String(replacement)); },
      writable: true, enumerable: false, configurable: true,
    });
  }
  if (!Object.hasOwn) {
    Object.hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  }

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const RING_CIRC = 2 * Math.PI * 26; // 163.36
  const PAGE_TITLES = {
    home: "NovaNAS",
    files: "文件管理",
    media: "相册与影音",
    comics: "漫画书架",
    books: "私人书房",
    camera: "家庭监控",
    anime: "影视中心",
    drama: "短剧剧场",
    iptv: "影视中心",
    ai: "AI 助手",
    music: "私人音乐",
    games: "云游戏厅",
    ytdlp: "全网下载",
    memo: "备忘录",
    bills: "账单统计",
    pets: "萌宠管家",
    fitness: "健身与饮食",
    imgstudio: "图片工坊",
    hot: "全网热榜",
    privacy: "网络隐私",
    pc: "我的电脑",
    connect: "电视与挂载",
    settings: "系统设置",
  };

  const ICON_GRID = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
  const ICON_LIST = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" stroke-linecap="round"/></svg>`;
  const ICON_MORE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>`;
  const ICON_PLAY_SM = `<svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>`;
  const ICON_PLAY_LG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`;

  function svgFileIcon(cat, size = 22) {
    if (cat === "dir") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M3 7a2.5 2.5 0 0 1 2.5-2.5h3.7a2 2 0 0 1 1.4.58l1.32 1.34a2 2 0 0 0 1.41.58H18.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5V7z" fill="#3b82f6" fill-opacity="0.22" stroke="#60a5fa" stroke-width="1.6"/></svg>`;
    }
    if (cat === "video") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" fill="#f43f5e" fill-opacity="0.2" stroke="#fb7185" stroke-width="1.6"/><polygon points="10,8.5 16,12 10,15.5" fill="#fb7185"/></svg>`;
    }
    if (cat === "image") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" fill="#10b981" fill-opacity="0.18" stroke="#34d399" stroke-width="1.6"/><circle cx="8.5" cy="9" r="1.5" fill="#34d399"/><path d="M4 17l5-5 4 4 3-3 4 4" stroke="#34d399" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    if (cat === "audio") {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M9 18V6l11-2v12" stroke="#a78bfa" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="#a78bfa" fill-opacity="0.25" stroke="#a78bfa" stroke-width="1.6"/><circle cx="17.5" cy="16" r="2.5" fill="#a78bfa" fill-opacity="0.25" stroke="#a78bfa" stroke-width="1.6"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" fill="#94a3b8" fill-opacity="0.14" stroke="#94a3b8" stroke-width="1.6"/><path d="M14 3v5h5" stroke="#94a3b8" stroke-width="1.6"/></svg>`;
  }

  const esc = (s) => escapeHtml(s);

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("已复制");
    }
  }
