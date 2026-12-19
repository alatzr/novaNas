  // ================= NovaNAS 备忘录 / 记事本 (Memos Studio) =================
  const _initialMemoMode = (() => {
    try {
      const saved = localStorage.getItem("novanas_memo_mode");
      if (saved === "wysiwyg" || saved === "edit" || saved === "split" || saved === "preview") return saved;
    } catch (_) {}
    return "wysiwyg";
  })();

  const memoState = {
    memos: [],
    folders: ["生活", "工作", "灵感", "清单"],
    stats: { total: 0, pinned: 0, todo: 0, trashed: 0 },
    filter: "all", // all | pinned | todo | trash | folder:<name>
    search: "",
    activeId: "",
    mode: _initialMemoMode, // wysiwyg | edit | split | preview
    dirty: false,
    editVersion: 0,
    savePromise: null,
    saveTimer: null,
    draftTags: [],
    draftColor: "default",
    draftPinned: false,
    draftKind: "doc",
    draftCanvas: { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] },
    selectedNodeId: "",
    editingNodeId: "",
    clientId: "nas_" + Math.random().toString(36).slice(2, 10),
    streamEs: null,
    streamMemoId: "",
    onlineCount: 1,
    composing: false,
    pendingRemoteEv: null,
    shareFastUrl: "",
    shareWanUrl: "",
    shareRoute: "fast",
  };

  function _memoEsc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _memoRelTime(ts) {
    if (!ts) return "";
    const now = Math.floor(Date.now() / 1000);
    const diff = Math.max(0, now - Number(ts));
    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
    const d = new Date(Number(ts) * 1000);
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${m}-${day}`;
  }

  let memoMathLoad;
  function loadMemoMath() {
    if (memoMathLoad) return;
    const base = "https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/";
    memoMathLoad = Promise.all([
      loadResource(base + "katex.min.css", true),
      loadResource(base + "katex.min.js"),
    ]).then(() => {
      document.querySelectorAll("[data-memo-math]").forEach((el) => {
        window.katex.render(el.dataset.memoMath, el, {
          displayMode: el.dataset.display === "block", throwOnError: false, strict: false,
        });
        el.removeAttribute("data-memo-math");
      });
      upgradeMemoRichMath($("#memo-rich-editor"));
      upgradeMemoRichMath($("#memo-history-preview-content"));
    }).catch(() => { memoMathLoad = null; });
  }

  function _memoRenderLatex(expr, displayMode) {
    const clean = String(expr || "").trim();
    if (!clean) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        const html = window.katex.renderToString(clean, { displayMode: !!displayMode, throwOnError: false, strict: false });
        return displayMode
          ? `<div class="memo-math-block">${html}</div>`
          : `<span class="memo-math-inline">${html}</span>`;
      } catch (_) {}
    }
    loadMemoMath();
    const tag = displayMode ? "div" : "span";
    const mode = displayMode ? "block" : "inline";
    return `<${tag} class="memo-math-${mode}" data-display="${mode}" data-memo-math="${_memoEsc(clean)}"><code>${_memoEsc(clean)}</code></${tag}>`;
  }

  function _memoInlineMd(s, imgCounter) {
    const parts = String(s || "").split(/(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\$\$[^$]+\$\$|\$(?!\s)(?:\\.|[^$\\])+(?<!\s)\$)/g);
    return parts.map((part) => {
      if (!part) return "";
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        return `<code>${_memoEsc(part.slice(1, -1))}</code>`;
      }
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        return _memoRenderLatex(part.slice(2, -2), true);
      }
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        return _memoRenderLatex(part.slice(1, -1), false);
      }
      const mImg = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (mImg) {
        const rawAltAll = mImg[1] || "";
        const rawUrl = mImg[2].trim();
        if (rawUrl.startsWith("/api/files/raw?path=") || /^https?:\/\//i.test(rawUrl)) {
          let altText = rawAltAll;
          let widthAttr = "";
          const mW = rawAltAll.trim().match(/^(.*?)\|(\d{2,4}%?)$/);
          if (mW) {
            altText = mW[1].trim();
            const wv = mW[2];
            widthAttr = ` style="width:${wv.endsWith("%") ? wv : wv + "px"};"`;
          }
          const idx = imgCounter ? imgCounter.n++ : 0;
          const safeUrl = _memoEsc(rawUrl);
          const safeAlt = _memoEsc(altText);
          return `<span class="memo-img-box" data-img-idx="${idx}" data-img-url="${safeUrl}">` +
            `<img class="memo-preview-img" src="${safeUrl}" alt="${safeAlt}"${widthAttr} loading="lazy" />` +
            `<span class="memo-img-tools">` +
              `<button type="button" class="memo-img-tbtn" data-img-w="25%">25%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="50%">50%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="75%">75%</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-w="100%">原宽</button>` +
              `<button type="button" class="memo-img-tbtn" data-img-zoom="1" title="全屏放大">🔍</button>` +
            `</span>` +
            `<span class="memo-img-resizer" title="拖拽右下角缩放图片"></span>` +
            `<span class="memo-img-size-tip"></span>` +
          `</span>`;
        }
      }
      let h = _memoEsc(part);
      h = h.replace(/\\\$/g, "$");
      h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
      h = h.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
      h = h.replace(/\[([^\]]+)\]\((#novanas-book\?[^\s)]+)\)/g, '<a href="$2" class="memo-book-link" contenteditable="false">$1</a>');
      h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return h;
    }).join("");
  }

  async function openMemoBookDeepLink(href) {
    if (!href || !href.startsWith("#novanas-book?")) return;
    const qs = new URLSearchParams(href.slice("#novanas-book?".length));
    const id = (qs.get("id") || "").trim();
    if (!id) {
      toast("书籍链接缺少书籍 ID");
      return;
    }
    const jumpOpts = {};
    if (qs.has("ch") && qs.get("ch") !== "") jumpOpts.chapter = Number(qs.get("ch"));
    if (qs.has("page") && qs.get("page") !== "") jumpOpts.page = Number(qs.get("page"));
    if (qs.has("sp") && qs.get("sp") !== "") jumpOpts.scrollPct = Number(qs.get("sp"));
    if (qs.has("q")) jumpOpts.quote = qs.get("q") || "";
    try {
      await switchPage("books");
      const ch = await loadPageChunk("books");
      if (ch?.openBook) {
        await ch.openBook(id, jumpOpts);
      }
    } catch (err) {
      toast(`跳转书房失败：${err.message || err}`);
    }
  }

  function renderMemoMarkdown(md) {
    const lines = String(md || "").split("\n");
    const out = [];
    const imgCounter = { n: 0 };
    let inCode = false;
    let codeBuf = [];
    let inMath = false;
    let mathBuf = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (inOl) { out.push("</ol>"); inOl = false; }
    };

    lines.forEach((rawLine, idx) => {
      if (!inMath && rawLine.trim().startsWith("```")) {
        closeLists();
        if (!inCode) {
          inCode = true;
          codeBuf = [];
        } else {
          out.push(`<pre><code>${_memoEsc(codeBuf.join("\n"))}</code></pre>`);
          inCode = false;
        }
        return;
      }
      if (inCode) {
        codeBuf.push(rawLine);
        return;
      }
      const trimmed = rawLine.trim();
      if (trimmed === "$$") {
        closeLists();
        if (!inMath) {
          inMath = true;
          mathBuf = [];
        } else {
          out.push(_memoRenderLatex(mathBuf.join("\n"), true));
          inMath = false;
        }
        return;
      }
      if (inMath) {
        mathBuf.push(rawLine);
        return;
      }
      if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
        closeLists();
        out.push(_memoRenderLatex(trimmed.slice(2, -2), true));
        return;
      }
      if (!trimmed) {
        closeLists();
        return;
      }
      if (/^([-*_]){3,}$/.test(trimmed)) {
        closeLists();
        out.push("<hr/>");
        return;
      }
      const mH = rawLine.match(/^(#{1,3})\s+(.+)$/);
      if (mH) {
        closeLists();
        const lv = mH[1].length;
        out.push(`<h${lv}>${_memoInlineMd(mH[2], imgCounter)}</h${lv}>`);
        return;
      }
      const mQ = rawLine.match(/^>\s?(.*)$/);
      if (mQ) {
        closeLists();
        out.push(`<blockquote>${_memoInlineMd(mQ[1], imgCounter)}</blockquote>`);
        return;
      }
      const mTodo = rawLine.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
      if (mTodo) {
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        const checked = mTodo[1].toLowerCase() === "x";
        out.push(
          `<li class="memo-todo-line ${checked ? "done" : ""}">` +
          `<input type="checkbox" class="memo-todo-cb" data-line="${idx}" ${checked ? "checked" : ""} />` +
          `<span>${_memoInlineMd(mTodo[2] || "", imgCounter)}</span></li>`
        );
        return;
      }
      const mUl = rawLine.match(/^\s*[-*+]\s+(.+)$/);
      if (mUl) {
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${_memoInlineMd(mUl[1], imgCounter)}</li>`);
        return;
      }
      const mOl = rawLine.match(/^\s*\d+\.\s+(.+)$/);
      if (mOl) {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (!inOl) { out.push("<ol>"); inOl = true; }
        out.push(`<li>${_memoInlineMd(mOl[1], imgCounter)}</li>`);
        return;
      }
      closeLists();
      out.push(`<p>${_memoInlineMd(rawLine, imgCounter)}</p>`);
    });

    if (inCode) {
      out.push(`<pre><code>${_memoEsc(codeBuf.join("\n"))}</code></pre>`);
    }
    closeLists();
    return out.join("") || '<p style="opacity:.45;">暂无内容</p>';
  }

  // --- Memo Pro: Tencent-Docs-Style Continuous WYSIWYG Engine ---
  function _memoRenderKatexRaw(expr, displayMode) {
    const clean = String(expr || "").trim();
    if (!clean) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(clean, {
          displayMode: !!displayMode, throwOnError: false, strict: false,
        });
      } catch (_) {}
    }
    loadMemoMath();
    return `<span class="k-raw">${_memoEsc(displayMode ? `$$${clean}$$` : `$${clean}$`)}</span>`;
  }

  function _makeMemoMathSpanHtml(tex, displayMode) {
    const t = String(tex || "").trim();
    return `<span class="ed-math${displayMode ? " is-disp" : ""}" contenteditable="false" data-tex="${_memoEsc(t)}"${displayMode ? ' data-disp="1"' : ""} title="点击编辑公式">${_memoRenderKatexRaw(t, displayMode)}</span>`;
  }

  function _buildMemoRichImgHtml(rawAlt, rawUrl) {
    let alt = String(rawAlt || "");
    let widthStyle = "";
    const mw = alt.trim().match(/^(.*?)\|(\d{2,4}%?)$/);
    if (mw) {
      alt = mw[1].trim();
      const wv = mw[2];
      widthStyle = ` style="width:${wv.endsWith("%") ? wv : `${wv}px`};max-width:100%;"`;
    }
    const safeUrl = _memoEsc(rawUrl);
    const safeRawAlt = _memoEsc(rawAlt || "");
    const safeAlt = _memoEsc(alt);
    return (
      `<span class="memo-rich-img-wrap" contenteditable="false" data-raw-src="${safeUrl}" data-raw-alt="${safeRawAlt}">` +
        `<img class="memo-rich-img" src="${safeUrl}" data-raw-src="${safeUrl}" data-raw-alt="${safeRawAlt}" alt="${safeAlt}"${widthStyle} loading="lazy" />` +
        `<span class="memo-img-tools">` +
          `<button type="button" class="memo-img-tbtn" data-img-w="25%">25%</button>` +
          `<button type="button" class="memo-img-tbtn" data-img-w="50%">50%</button>` +
          `<button type="button" class="memo-img-tbtn" data-img-w="75%">75%</button>` +
          `<button type="button" class="memo-img-tbtn" data-img-w="100%">原宽</button>` +
          `<button type="button" class="memo-img-tbtn" data-img-zoom="1" title="全屏放大">🔍</button>` +
          `<button type="button" class="memo-img-tbtn" data-img-del="1" title="移除图片">✕</button>` +
        `</span>` +
        `<span class="memo-img-resizer" title="拖拽右下角缩放图片"></span>` +
        `<span class="memo-img-size-tip"></span>` +
      `</span>`
    );
  }

  function _memoRichInlineMd(s) {
    const parts = String(s || "").split(/(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\$\$[^$]+\$\$|\$(?!\s)(?:\\.|[^$\\])+(?<!\s)\$)/g);
    return parts.map((part) => {
      if (!part) return "";
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        return `<code>${_memoEsc(part.slice(1, -1))}</code>`;
      }
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        return _makeMemoMathSpanHtml(part.slice(2, -2), true);
      }
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        return _makeMemoMathSpanHtml(part.slice(1, -1), false);
      }
      const mi = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (mi) {
        const rawAlt = mi[1] || "";
        const rawUrl = mi[2].trim();
        if (rawUrl.startsWith("/api/files/raw?path=") || rawUrl.startsWith("/m/") || /^https?:\/\//i.test(rawUrl)) {
          return _buildMemoRichImgHtml(rawAlt, rawUrl);
        }
      }
      let h = _memoEsc(part);
      h = h.replace(/\\\$/g, "$");
      h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
      h = h.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
      h = h.replace(/\[([^\]]+)\]\((#novanas-book\?[^\s)]+)\)/g, '<a href="$2" class="memo-book-link" contenteditable="false">$1</a>');
      h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return h;
    }).join("");
  }

  function mdToEditableHtml(md) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const ln = lines[i];
      const tr = ln.trim();
      // Fenced code block ```lang
      const mf = ln.match(/^```([^`]*)$/);
      if (mf) {
        const lang = mf[1].trim();
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const codeStr = codeLines.join("\n");
        out.push(`<pre class="ed-pre" data-lang="${_memoEsc(lang)}"><code>${codeStr ? _memoEsc(codeStr) : "<br>"}</code></pre>`);
        continue;
      }
      // Multi-line display math $$ ... $$
      if (tr === "$$") {
        const mLines = [];
        i++;
        while (i < lines.length && lines[i].trim() !== "$$") {
          mLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const tex = mLines.join("\n").trim();
        out.push(`<div class="ed-math-blk" contenteditable="false" data-tex="${_memoEsc(tex)}" title="点击编辑公式">${_memoRenderKatexRaw(tex, true)}</div>`);
        continue;
      }
      if (tr.startsWith("$$") && tr.endsWith("$$") && tr.length > 4) {
        const tex = tr.slice(2, -2).trim();
        out.push(`<div class="ed-math-blk" contenteditable="false" data-tex="${_memoEsc(tex)}" title="点击编辑公式">${_memoRenderKatexRaw(tex, true)}</div>`);
        i++;
        continue;
      }
      if (!tr) {
        out.push("<p><br></p>");
        i++;
        continue;
      }
      if (/^([-*_]){3,}$/.test(tr)) {
        out.push("<hr/>");
        i++;
        continue;
      }
      const mh = ln.match(/^(#{1,3})\s+(.*)$/);
      if (mh) {
        out.push(`<h${mh[1].length}>${_memoRichInlineMd(mh[2]) || "<br>"}</h${mh[1].length}>`);
        i++;
        continue;
      }
      const mq = ln.match(/^>\s?(.*)$/);
      if (mq) {
        out.push(`<blockquote>${_memoRichInlineMd(mq[1]) || "<br>"}</blockquote>`);
        i++;
        continue;
      }
      const mtd = ln.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
      if (mtd) {
        const dn = mtd[1].toLowerCase() === "x";
        out.push(
          `<div class="ed-todo${dn ? " done" : ""}">` +
          `<input type="checkbox" class="ed-cb" contenteditable="false"${dn ? " checked" : ""} />` +
          `<span class="ed-todo-txt">${_memoRichInlineMd(mtd[2]) || "<br>"}</span></div>`
        );
        i++;
        continue;
      }
      if (/^\s*[-*+]\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[[ xX]\]/.test(lines[i])) {
          items.push(`<li>${_memoRichInlineMd(lines[i].replace(/^\s*[-*+]\s+/, "")) || "<br>"}</li>`);
          i++;
        }
        out.push(`<ul>${items.join("")}</ul>`);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${_memoRichInlineMd(lines[i].replace(/^\s*\d+\.\s+/, "")) || "<br>"}</li>`);
          i++;
        }
        out.push(`<ol>${items.join("")}</ol>`);
        continue;
      }
      out.push(`<p>${_memoRichInlineMd(ln)}</p>`);
      i++;
    }
    return out.length ? out.join("") : "<p><br></p>";
  }

  function _serializeMemoRichInline(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
    if (node.nodeType !== 1) return "";
    const tag = node.tagName;
    if (tag === "BR") return "";
    if (node.classList.contains("ed-math")) {
      const tex = node.dataset.tex || "";
      return node.dataset.disp === "1" ? `$$${tex}$$` : `$${tex}$`;
    }
    if (node.classList.contains("memo-rich-img-wrap")) {
      const img = node.querySelector("img");
      const rawSrc = node.dataset.rawSrc || img?.dataset.rawSrc || img?.getAttribute("src") || "";
      const rawAlt = node.dataset.rawAlt ?? img?.dataset.rawAlt ?? img?.getAttribute("alt") ?? "";
      return rawSrc ? `![${rawAlt}](${rawSrc})` : "";
    }
    if (tag === "IMG") {
      const rawSrc = node.dataset.rawSrc || node.getAttribute("src") || "";
      const rawAlt = node.dataset.rawAlt ?? node.getAttribute("alt") ?? "";
      return rawSrc ? `![${rawAlt}](${rawSrc})` : "";
    }
    let inner = "";
    node.childNodes.forEach((c) => { inner += _serializeMemoRichInline(c); });
    if (tag === "CODE") return `\`${inner}\``;
    if (tag === "STRONG" || tag === "B") return inner ? `**${inner}**` : "";
    if (tag === "EM" || tag === "I") return inner ? `*${inner}*` : "";
    if (tag === "DEL" || tag === "S") return inner ? `~~${inner}~~` : "";
    if (tag === "A") {
      const href = node.getAttribute("href") || "";
      return href ? `[${inner || href}](${href})` : inner;
    }
    return inner;
  }

  function domToMarkdown(root) {
    if (!root) return "";
    const out = [];
    const walkBlock = (node) => {
      if (node.nodeType === 3) {
        const t = node.nodeValue.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
        if (t.trim()) out.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "PRE") {
        const lang = (node.dataset.lang || "").trim();
        const codeEl = node.querySelector("code") || node;
        const raw = codeEl.innerText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
        out.push(`\`\`\`${lang}\n${raw}\n\`\`\``);
        return;
      }
      if (node.classList.contains("ed-math-blk")) {
        out.push(`$$${node.dataset.tex || ""}$$`);
        return;
      }
      if (tag === "HR") { out.push("---"); return; }
      if (tag === "H1") { out.push(`# ${_serializeMemoRichInline(node)}`); return; }
      if (tag === "H2") { out.push(`## ${_serializeMemoRichInline(node)}`); return; }
      if (tag === "H3") { out.push(`### ${_serializeMemoRichInline(node)}`); return; }
      if (tag === "BLOCKQUOTE") { out.push(`> ${_serializeMemoRichInline(node)}`); return; }
      if (node.classList.contains("ed-todo")) {
        const cb = node.querySelector(".ed-cb");
        const txt = node.querySelector(".ed-todo-txt");
        out.push(`- [${cb && cb.checked ? "x" : " "}] ${_serializeMemoRichInline(txt || node)}`);
        return;
      }
      if (tag === "UL") {
        node.querySelectorAll(":scope > li").forEach((li) => out.push(`- ${_serializeMemoRichInline(li)}`));
        return;
      }
      if (tag === "OL") {
        let n = 1;
        node.querySelectorAll(":scope > li").forEach((li) => { out.push(`${n++}. ${_serializeMemoRichInline(li)}`); });
        return;
      }
      // P or generic DIV
      out.push(_serializeMemoRichInline(node));
    };
    root.childNodes.forEach(walkBlock);
    return out.join("\n");
  }

  function upgradeMemoRichMath(container) {
    if (!container || !window.katex) return;
    container.querySelectorAll(".ed-math, .ed-math-blk").forEach((el) => {
      const tex = el.dataset.tex || "";
      const disp = el.classList.contains("ed-math-blk") || el.dataset.disp === "1";
      el.innerHTML = _memoRenderKatexRaw(tex, disp);
    });
  }

  function _getMemoRichBlock(ed) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !ed) return null;
    let node = sel.anchorNode;
    if (!ed.contains(node)) return null;
    if (node === ed) return null;
    while (node && node.parentNode !== ed) node = node.parentNode;
    return node && node.nodeType === 1 ? node : null;
  }

  function _setMemoRichCaretAt(el, toEnd = false) {
    if (!el) return;
    const range = document.createRange();
    const sel = window.getSelection();
    range.selectNodeContents(el);
    range.collapse(!toEnd);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function _tryMemoRichBlockTransform(ed) {
    const blk = _getMemoRichBlock(ed);
    if (!blk || blk.tagName === "PRE" || blk.tagName === "UL" || blk.tagName === "OL") return false;
    if (blk.tagName !== "P" && blk.tagName !== "DIV") return false;
    if (blk.classList.contains("ed-todo") || blk.classList.contains("ed-math-blk")) return false;
    const raw = (blk.textContent || "").replace(/\u00A0/g, " ");
    let newEl = null;
    let rest = "";
    const mh = raw.match(/^(#{1,3})\s(.*)$/);
    if (mh) {
      newEl = document.createElement(`h${mh[1].length}`);
      rest = mh[2];
    } else if (/^>\s/.test(raw)) {
      newEl = document.createElement("blockquote");
      rest = raw.replace(/^>\s/, "");
    } else if (/^[-*]\s\[[ xX]\]\s/.test(raw)) {
      const dn = /^[-*]\s\[[xX]\]\s/.test(raw);
      newEl = document.createElement("div");
      newEl.className = `ed-todo${dn ? " done" : ""}`;
      rest = raw.replace(/^[-*]\s\[[ xX]\]\s/, "");
      newEl.innerHTML = `<input type="checkbox" class="ed-cb" contenteditable="false"${dn ? " checked" : ""} /><span class="ed-todo-txt">${rest ? _memoEsc(rest) : "<br>"}</span>`;
      blk.replaceWith(newEl);
      _setMemoRichCaretAt(newEl.querySelector(".ed-todo-txt"), true);
      return true;
    } else if (/^[-*+]\s/.test(raw)) {
      const ul = document.createElement("ul");
      const li = document.createElement("li");
      rest = raw.replace(/^[-*+]\s/, "");
      li.innerHTML = rest ? _memoEsc(rest) : "<br>";
      ul.appendChild(li);
      blk.replaceWith(ul);
      _setMemoRichCaretAt(li, true);
      return true;
    } else if (/^\d+\.\s/.test(raw)) {
      const ol = document.createElement("ol");
      const li = document.createElement("li");
      rest = raw.replace(/^\d+\.\s/, "");
      li.innerHTML = rest ? _memoEsc(rest) : "<br>";
      ol.appendChild(li);
      blk.replaceWith(ol);
      _setMemoRichCaretAt(li, true);
      return true;
    }
    if (newEl) {
      newEl.innerHTML = rest ? _memoEsc(rest) : "<br>";
      blk.replaceWith(newEl);
      _setMemoRichCaretAt(newEl, true);
      return true;
    }
    return false;
  }

  function _tryMemoRichInlineTransform(ed) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3 || !ed?.contains(node)) return false;
    if (node.parentElement?.closest("pre, code")) return false;
    const pos = sel.anchorOffset;
    const before = node.nodeValue.slice(0, pos);
    const after = node.nodeValue.slice(pos);

    const replaceToken = (prefix, newNode) => {
      const afterNode = document.createTextNode(after || "\u200B");
      const parent = node.parentNode;
      if (prefix) parent.insertBefore(document.createTextNode(prefix), node);
      parent.insertBefore(newNode, node);
      parent.insertBefore(afterNode, node);
      parent.removeChild(node);
      const r = document.createRange();
      r.setStart(afterNode, after ? 0 : 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    };

    // Inline math $expr$
    const mm = before.match(/(.*?)\$([^$\n]+)\$$/);
    if (mm && mm[2].trim()) {
      const tex = mm[2].trim();
      const span = document.createElement("span");
      span.className = "ed-math";
      span.contentEditable = "false";
      span.dataset.tex = tex;
      span.title = "点击编辑公式";
      span.innerHTML = _memoRenderKatexRaw(tex, false);
      return replaceToken(mm[1], span);
    }
    // Inline bold **text**
    const mb = before.match(/(.*?)\*\*([^*\n]+)\*\*$/);
    if (mb && mb[2]) {
      const st = document.createElement("strong");
      st.textContent = mb[2];
      return replaceToken(mb[1], st);
    }
    // Inline strike ~~text~~
    const ms = before.match(/(.*?)~~([^~\n]+)~~$/);
    if (ms && ms[2]) {
      const del = document.createElement("del");
      del.textContent = ms[2];
      return replaceToken(ms[1], del);
    }
    // Inline code `code`
    const mc = before.match(/(.*?)`([^`\n]+)`$/);
    if (mc && mc[2]) {
      const cd = document.createElement("code");
      cd.textContent = mc[2];
      return replaceToken(mc[1], cd);
    }
    return false;
  }

  function _updateMemoRichEmptyState() {
    const ed = $("#memo-rich-editor");
    if (!ed) return;
    const isEmpty = !(ed.textContent || "").replace(/\u200B/g, "").trim()
      && !ed.querySelector("img, pre, hr, .ed-math, .ed-math-blk, .ed-todo, .memo-rich-img-wrap");
    ed.classList.toggle("is-empty", isEmpty);
  }

  function syncMemoRichToTextarea() {
    const ed = $("#memo-rich-editor");
    const ta = $("#memo-content-input");
    if (!ed || !ta || memoState.draftKind === "canvas" || memoState.mode !== "wysiwyg") return;
    if (ed.classList.contains("hidden")) return;
    _updateMemoRichEmptyState();
    const md = domToMarkdown(ed);
    if (ta.value !== md) ta.value = md;
  }

  function renderMemoRichEditor() {
    const ed = $("#memo-rich-editor");
    const ta = $("#memo-content-input");
    if (!ed || !ta) return;
    ed.innerHTML = mdToEditableHtml(ta.value || "");
    upgradeMemoRichMath(ed);
    _updateMemoRichEmptyState();
  }

  function _insertHtmlInMemoRich(html, appendTrailingPara = false) {
    const ed = $("#memo-rich-editor");
    if (!ed) return;
    const blk = _getMemoRichBlock(ed);
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const lastInserted = tpl.content.lastElementChild;
    if (blk && (blk.tagName === "P" || blk.tagName === "DIV") && !blk.textContent.trim() && !blk.querySelector("img, .ed-math, .memo-rich-img-wrap")) {
      blk.replaceWith(tpl.content);
    } else if (blk) {
      blk.after(tpl.content);
    } else {
      ed.appendChild(tpl.content);
    }
    if (appendTrailingPara) {
      const p = document.createElement("p");
      p.innerHTML = "<br>";
      if (lastInserted && lastInserted.parentNode === ed) {
        lastInserted.after(p);
      } else {
        ed.appendChild(p);
      }
      _setMemoRichCaretAt(p, false);
    } else if (lastInserted) {
      _setMemoRichCaretAt(lastInserted, true);
    }
    upgradeMemoRichMath(ed);
  }

  function _applyMemoRichFormat(fmt) {
    const ed = $("#memo-rich-editor");
    if (!ed) return;
    ed.focus();
    const sel = window.getSelection();
    const selText = sel && !sel.isCollapsed ? sel.toString() : "";
    const blk = _getMemoRichBlock(ed);

    if (fmt === "h1" || fmt === "h2") {
      const tag = fmt;
      const el = document.createElement(tag);
      el.innerHTML = (blk && (blk.tagName === "P" || blk.tagName === "DIV" || /^H[1-3]$/.test(blk.tagName)) && blk.textContent.trim())
        ? blk.innerHTML
        : (selText ? _memoEsc(selText) : (fmt === "h1" ? "标题" : "小标题"));
      if (blk && (blk.tagName === "P" || blk.tagName === "DIV" || /^H[1-3]$/.test(blk.tagName))) {
        blk.replaceWith(el);
      } else {
        ed.appendChild(el);
      }
      _setMemoRichCaretAt(el, true);
    } else if (fmt === "bold") {
      if (selText) {
        document.execCommand("bold", false);
      } else {
        document.execCommand("insertHTML", false, "<strong>加粗文字</strong>\u200B");
      }
    } else if (fmt === "italic") {
      if (selText) {
        document.execCommand("italic", false);
      } else {
        document.execCommand("insertHTML", false, "<em>斜体文字</em>\u200B");
      }
    } else if (fmt === "todo") {
      const div = document.createElement("div");
      div.className = "ed-todo";
      div.innerHTML = `<input type="checkbox" class="ed-cb" contenteditable="false" /><span class="ed-todo-txt">${selText ? _memoEsc(selText) : "<br>"}</span>`;
      if (blk && blk.tagName === "P" && !blk.textContent.trim()) blk.replaceWith(div);
      else if (blk) blk.after(div);
      else ed.appendChild(div);
      _setMemoRichCaretAt(div.querySelector(".ed-todo-txt"), true);
    } else if (fmt === "ul") {
      const ul = document.createElement("ul");
      const li = document.createElement("li");
      li.innerHTML = selText ? _memoEsc(selText) : "<br>";
      ul.appendChild(li);
      if (blk && blk.tagName === "P" && !blk.textContent.trim()) blk.replaceWith(ul);
      else if (blk) blk.after(ul);
      else ed.appendChild(ul);
      _setMemoRichCaretAt(li, true);
    } else if (fmt === "quote") {
      const bq = document.createElement("blockquote");
      bq.innerHTML = (blk && blk.tagName === "P" && blk.textContent.trim()) ? blk.innerHTML : (selText ? _memoEsc(selText) : "<br>");
      if (blk && blk.tagName === "P") blk.replaceWith(bq);
      else if (blk) blk.after(bq);
      else ed.appendChild(bq);
      _setMemoRichCaretAt(bq, true);
    } else if (fmt === "code") {
      if (selText && !selText.includes("\n")) {
        document.execCommand("insertHTML", false, `<code>${_memoEsc(selText)}</code>\u200B`);
      } else {
        const pre = document.createElement("pre");
        pre.className = "ed-pre";
        pre.dataset.lang = "";
        const cd = document.createElement("code");
        cd.innerHTML = selText ? _memoEsc(selText) : "<br>";
        pre.appendChild(cd);
        if (blk && blk.tagName === "P" && !blk.textContent.trim()) blk.replaceWith(pre);
        else if (blk) blk.after(pre);
        else ed.appendChild(pre);
        _setMemoRichCaretAt(cd, true);
      }
    } else if (fmt === "math") {
      const defTex = selText.trim() || "E = mc^2";
      const inputTex = window.prompt("输入 LaTeX 公式（行内或块级）：", defTex);
      if (inputTex === null || !inputTex.trim()) return;
      const clean = inputTex.trim();
      const isDisp = clean.includes("\n") || !selText;
      if (isDisp) {
        const div = document.createElement("div");
        div.className = "ed-math-blk";
        div.contentEditable = "false";
        div.dataset.tex = clean;
        div.title = "点击编辑公式";
        div.innerHTML = _memoRenderKatexRaw(clean, true);
        const p = document.createElement("p");
        p.innerHTML = "<br>";
        if (blk && blk.tagName === "P" && !blk.textContent.trim()) {
          blk.replaceWith(div);
        } else if (blk) {
          blk.after(div);
        } else {
          ed.appendChild(div);
        }
        div.after(p);
        _setMemoRichCaretAt(p, false);
      } else {
        document.execCommand("insertHTML", false, `${_makeMemoMathSpanHtml(clean, false)}\u200B`);
      }
      upgradeMemoRichMath(ed);
    } else if (fmt === "hr") {
      const hr = document.createElement("hr");
      const p = document.createElement("p");
      p.innerHTML = "<br>";
      if (blk && blk.tagName === "P" && !blk.textContent.trim()) blk.replaceWith(hr);
      else if (blk) blk.after(hr);
      else ed.appendChild(hr);
      hr.after(p);
      _setMemoRichCaretAt(p, false);
    } else if (fmt === "time") {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      document.execCommand("insertText", false, ts);
    }

    syncMemoRichToTextarea();
    scheduleMemoSave();
  }

  function _getActiveMemo() {
    return memoState.memos.find((m) => m.id === memoState.activeId) || null;
  }

  function _getFilteredMemos() {
    const q = (memoState.search || "").trim().toLowerCase();
    return memoState.memos.filter((m) => {
      if (memoState.filter === "trash") {
        if (!m.trashed) return false;
      } else {
        if (m.trashed) return false;
        if (memoState.filter === "pinned" && !m.pinned) return false;
        if (memoState.filter === "todo" && !(m.todo_total > 0 && m.todo_done < m.todo_total)) return false;
        if (memoState.filter.startsWith("folder:")) {
          const fld = memoState.filter.slice(7);
          if (m.folder !== fld) return false;
        }
      }
      if (q) {
        const hay = `${m.title || ""}\n${m.content || ""}\n${(m.tags || []).join(" ")}\n${m.folder || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function _updateMemoMetaInfo() {
    const content = $("#memo-content-input")?.value || "";
    const chars = content.replace(/\s/g, "").length;
    const lines = content ? content.split("\n").length : 0;
    let todoDone = 0, todoTotal = 0;
    for (const ln of content.split("\n")) {
      const s = ln.trimStart();
      if (/^[-*]\s+\[\s\]/.test(s)) todoTotal++;
      else if (/^[-*]\s+\[[xX]\]/.test(s)) { todoTotal++; todoDone++; }
    }
    const m = _getActiveMemo();
    const parts = [`${chars} 字`, `${lines} 行`];
    if (todoTotal > 0) parts.push(`待办 ${todoDone}/${todoTotal}`);
    if (m?.updated_at) parts.push(`更新于 ${_memoRelTime(m.updated_at)}`);
    if ($("#memo-meta-info")) $("#memo-meta-info").textContent = parts.join(" · ");
  }

  function renderMemoFilterBar() {
    const bar = $("#memo-filter-bar");
    if (!bar) return;
    const st = memoState.stats || {};
    const pills = [
      { key: "all", label: `全部 ${st.total || 0}` },
      { key: "pinned", label: `📌 置顶${st.pinned ? ` ${st.pinned}` : ""}` },
      { key: "todo", label: `☑ 待办${st.todo ? ` ${st.todo}` : ""}` },
    ];
    for (const f of memoState.folders) {
      pills.push({ key: `folder:${f}`, label: f });
    }
    pills.push({ key: "trash", label: `🗑 回收站${st.trashed ? ` ${st.trashed}` : ""}` });

    bar.innerHTML = pills.map((p) =>
      `<button type="button" class="memo-fpill ${memoState.filter === p.key ? "active" : ""}" data-mfilter="${_memoEsc(p.key)}">${_memoEsc(p.label)}</button>`
    ).join("") + `<button type="button" class="memo-fpill memo-fpill-add" id="btn-memo-add-folder" title="新建分类">+ 分类</button>`;

    bar.querySelectorAll("button[data-mfilter]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (memoState.dirty && !await saveCurrentMemoNow()) return;
        memoState.filter = btn.dataset.mfilter;
        renderMemoFilterBar();
        renderMemoList();
        const visible = _getFilteredMemos();
        if (visible.length && !visible.some((x) => x.id === memoState.activeId)) {
          selectMemo(visible[0].id, false);
        } else if (!visible.length) {
          memoState.activeId = "";
          renderMemoEditor();
        }
      });
    });

    $("#btn-memo-add-folder")?.addEventListener("click", async () => {
      const name = prompt("输入新分类名称（如：学习、旅行、读书）：");
      if (!name || !name.trim()) return;
      try {
        const res = await api("/api/memos/folder", {
          method: "POST",
          body: JSON.stringify({ action: "add", name: name.trim() }),
        });
        _applyMemosResponse(res);
        memoState.filter = `folder:${name.trim()}`;
        renderMemoAll();
        toast(`已新增分类「${name.trim()}」`);
      } catch (e) { toast(e.message || "添加分类失败"); }
    });
  }

  function renderMemoFolderSelect() {
    const sel = $("#memo-folder-select");
    if (!sel) return;
    const m = _getActiveMemo();
    const cur = m?.folder || memoState.folders[0] || "生活";
    sel.innerHTML = memoState.folders.map((f) =>
      `<option value="${_memoEsc(f)}" ${f === cur ? "selected" : ""}>📁 ${_memoEsc(f)}</option>`
    ).join("");
  }

  function renderMemoTags() {
    const box = $("#memo-tags-list");
    if (!box) return;
    box.innerHTML = (memoState.draftTags || []).map((t) =>
      `<span class="memo-tag-chip">#${_memoEsc(t)}<button type="button" data-rm-tag="${_memoEsc(t)}" title="移除标签">×</button></span>`
    ).join("");
    box.querySelectorAll("button[data-rm-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tg = btn.dataset.rmTag;
        memoState.draftTags = memoState.draftTags.filter((x) => x !== tg);
        renderMemoTags();
        scheduleMemoSave();
      });
    });
  }

  function renderMemoList() {
    const list = $("#memo-list");
    if (!list) return;
    const items = _getFilteredMemos();
    if ($("#memo-total-badge")) $("#memo-total-badge").textContent = String(memoState.stats?.total || 0);
    if ($("#memo-trash-bar")) $("#memo-trash-bar").classList.toggle("hidden", memoState.filter !== "trash" || !items.length);

    if (!items.length) {
      list.innerHTML = `<div class="memo-list-empty">${memoState.filter === "trash" ? "回收站空空如也" : (memoState.search ? "没有匹配的备忘录" : "还没有备忘录，点击上方「新建」开始记录")}</div>`;
      return;
    }

    list.innerHTML = items.map((m) => {
      const isCv = m.kind === "canvas";
      const cvNodes = (m.canvas && Array.isArray(m.canvas.nodes)) ? m.canvas.nodes : [];
      const excerpt = isCv
        ? `自由白板画布 · ${cvNodes.length} 个元素（可自由拖拽与缩放）`
        : ((m.content || "")
          .replace(/^#+\s*/gm, "")
          .replace(/[-*]\s+\[[ xX]\]\s*/g, "☑ ")
          .replace(/[*`>_~]/g, "")
          .trim()
          .slice(0, 90) || "无正文内容");
      const badges = [];
      if (isCv) badges.push(`<span class="memo-mini-badge tag">🎨 白板</span>`);
      if (m.folder) badges.push(`<span class="memo-mini-badge">${_memoEsc(m.folder)}</span>`);
      if (m.todo_total > 0) badges.push(`<span class="memo-mini-badge todo">☑ ${m.todo_done}/${m.todo_total}</span>`);
      (m.tags || []).slice(0, 2).forEach((t) => badges.push(`<span class="memo-mini-badge tag">#${_memoEsc(t)}</span>`));
      return `
        <button type="button" class="memo-item ${m.id === memoState.activeId ? "active" : ""}" data-mid="${_memoEsc(m.id)}" data-color="${_memoEsc(m.color || "default")}">
          <div class="memo-item-top">
            <div class="memo-item-title">${_memoEsc(m.title || "无标题备忘录")}</div>
            ${m.pinned && !m.trashed ? '<span class="memo-item-pin" title="已置顶">📌</span>' : ""}
          </div>
          <div class="memo-item-excerpt">${_memoEsc(excerpt)}</div>
          <div class="memo-item-foot">
            <div class="memo-item-badges">${badges.join("")}</div>
            <span>${_memoRelTime(m.updated_at)}</span>
          </div>
        </button>
      `;
    }).join("");

    list.querySelectorAll(".memo-item").forEach((el) => {
      el.addEventListener("click", () => selectMemo(el.dataset.mid, true));
    });
  }

  function renderMemoEditor() {
    if (memoState.dirty) return;
    const m = _getActiveMemo();
    const emptyEl = $("#memo-empty-state");
    const wrapEl = $("#memo-editor-wrap");
    if (!m) {
      if (emptyEl) emptyEl.classList.remove("hidden");
      if (wrapEl) wrapEl.classList.add("hidden");
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");
    if (wrapEl) wrapEl.classList.remove("hidden");

    memoState.draftTags = Array.isArray(m.tags) ? [...m.tags] : [];
    memoState.draftColor = m.color || "default";
    memoState.draftPinned = !!m.pinned;
    memoState.draftKind = m.kind === "canvas" ? "canvas" : "doc";
    memoState.draftCanvas = (m.canvas && typeof m.canvas === "object")
      ? JSON.parse(JSON.stringify({ viewport: m.canvas.viewport || { x: 0, y: 0, zoom: 1 }, nodes: Array.isArray(m.canvas.nodes) ? m.canvas.nodes : [] }))
      : { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    memoState.selectedNodeId = "";
    memoState.editingNodeId = "";
    memoState.dirty = false;

    if ($("#memo-title-input")) $("#memo-title-input").value = m.title || "";
    if ($("#memo-content-input")) $("#memo-content-input").value = m.content || "";
    renderMemoFolderSelect();
    renderMemoTags();
    _updateMemoMetaInfo();

    $$("#memo-color-dots .memo-cdot").forEach((dot) => {
      dot.classList.toggle("active", dot.dataset.color === memoState.draftColor);
    });
    if ($("#btn-memo-pin")) $("#btn-memo-pin").classList.toggle("active", memoState.draftPinned);
    renderMemoShareUI(m);
    $("#memo-ai-result-wrap")?.classList.add("hidden");
    if ($("#btn-memo-restore")) $("#btn-memo-restore").classList.toggle("hidden", !m.trashed);
    if ($("#btn-memo-trash")) $("#btn-memo-trash").title = m.trashed ? "彻底永久删除" : "移入回收站";
    if ($("#memo-save-state")) {
      $("#memo-save-state").textContent = "已保存";
      $("#memo-save-state").classList.remove("saving");
    }

    const isCanvas = memoState.draftKind === "canvas";
    $(".memo-mode-seg")?.classList.toggle("hidden", isCanvas);
    $("#memo-fmt-bar")?.classList.toggle("hidden", isCanvas || memoState.mode === "preview");
    $("#memo-editor-body")?.classList.toggle("hidden", isCanvas);
    $("#memo-board-wrap")?.classList.toggle("hidden", !isCanvas);
    if (isCanvas) {
      renderCanvasBoard();
    } else {
      applyMemoMode(memoState.mode, { syncFromRich: false });
    }
    openMemoStream(m.id);
  }

  let _memoLivePreviewTimer = null;
  function refreshMemoLivePreview() {
    const prev = $("#memo-preview-body");
    if (!prev || prev.classList.contains("hidden")) return;
    prev.innerHTML = renderMemoMarkdown($("#memo-content-input")?.value || "");
  }

  function applyMemoMode(mode, { syncFromRich = true } = {}) {
    if (syncFromRich && memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
      syncMemoRichToTextarea();
    }
    let m = (mode === "wysiwyg" || mode === "preview" || mode === "split" || mode === "edit") ? mode : "wysiwyg";
    if (m === "split" && window.innerWidth <= 820) m = "edit";
    memoState.mode = m;
    try { localStorage.setItem("novanas_memo_mode", m); } catch (_) {}
    const isWysiwyg = m === "wysiwyg";
    const isEdit = m === "edit";
    const isSplit = m === "split";
    const isPreview = m === "preview";
    $("#btn-memo-mode-wysiwyg")?.classList.toggle("active", isWysiwyg);
    $("#btn-memo-mode-edit")?.classList.toggle("active", isEdit);
    $("#btn-memo-mode-split")?.classList.toggle("active", isSplit);
    $("#btn-memo-mode-preview")?.classList.toggle("active", isPreview);
    $("#memo-fmt-bar")?.classList.toggle("hidden", isPreview);
    $("#memo-editor-body")?.classList.toggle("is-split", isSplit);
    $("#memo-editor-body")?.classList.toggle("is-wysiwyg", isWysiwyg);
    $("#memo-rich-editor")?.classList.toggle("hidden", !isWysiwyg);
    $("#memo-content-input")?.classList.toggle("hidden", isPreview || isWysiwyg);
    if (isWysiwyg) {
      renderMemoRichEditor();
    }
    const prev = $("#memo-preview-body");
    if (prev) {
      prev.classList.toggle("hidden", isEdit || isWysiwyg);
      if (isSplit || isPreview) {
        prev.innerHTML = renderMemoMarkdown($("#memo-content-input")?.value || "");
      }
    }
  }

  function renderMemoAll() {
    renderMemoFilterBar();
    renderMemoList();
    renderMemoEditor();
  }

  function _applyMemosResponse(res) {
    if (!res) return;
    if (Array.isArray(res.memos)) memoState.memos = res.memos;
    if (Array.isArray(res.folders)) memoState.folders = res.folders;
    if (res.stats) memoState.stats = res.stats;
    if (typeof res.share_fast_url === "string") memoState.shareFastUrl = res.share_fast_url.replace(/\/+$/, "");
    if (typeof res.share_wan_url === "string") memoState.shareWanUrl = res.share_wan_url.replace(/\/+$/, "");
    if (typeof res.share_base_url === "string" && res.share_base_url) {
      memoState.shareBaseUrl = res.share_base_url.replace(/\/+$/, "");
    }
    if (!memoState.shareFastUrl && memoState.shareWanUrl) memoState.shareRoute = "wan";
  }

  function closeMemoStream() {
    if (memoState.streamEs) {
      try { memoState.streamEs.close(); } catch (_) {}
      memoState.streamEs = null;
    }
    memoState.streamMemoId = "";
    memoState.onlineCount = 1;
    $("#memo-online-badge")?.classList.add("hidden");
  }

  function _applyRemoteMemoEvent(ev) {
    if (!ev || ev.id !== memoState.activeId) return;
    if (memoState.composing) {
      memoState.pendingRemoteEv = ev;
      return;
    }
    const m = _getActiveMemo();
    if (m) {
      if (typeof ev.title === "string") m.title = ev.title;
      if (typeof ev.content === "string") m.content = ev.content;
      if (ev.updated_at) m.updated_at = ev.updated_at;
    }
    if (typeof ev.title === "string") {
      const ti = $("#memo-title-input");
      if (ti && document.activeElement !== ti && ti.value !== ev.title) ti.value = ev.title;
    }
    if (typeof ev.content === "string") {
      const ta = $("#memo-content-input");
      if (ta && ta.value !== ev.content) {
        const prevLen = ta.value.length;
        const focused = document.activeElement === ta;
        const s = ta.selectionStart || 0;
        const e = ta.selectionEnd || 0;
        ta.value = ev.content;
        if (focused) {
          const delta = ev.content.length - prevLen;
          const ns = Math.max(0, Math.min(ev.content.length, s + (s === prevLen ? delta : 0)));
          const ne = Math.max(ns, Math.min(ev.content.length, e + (e === prevLen ? delta : 0)));
          ta.setSelectionRange(ns, ne);
        }
      }
      if (memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
        const ed = $("#memo-rich-editor");
        if (ed && domToMarkdown(ed) !== ev.content) {
          renderMemoRichEditor();
        }
      }
    }
    refreshMemoLivePreview();
    _updateMemoMetaInfo();
    renderMemoList();
    const st = $("#memo-save-state");
    if (st) {
      const d = new Date();
      st.textContent = `⚡ 已实时同步 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
      st.classList.remove("saving");
    }
  }

  function openMemoStream(mid) {
    if (!mid || document.hidden || state.activePage !== "memo") { closeMemoStream(); return; }
    if (memoState.streamMemoId === mid && memoState.streamEs) return;
    closeMemoStream();
    memoState.streamMemoId = mid;
    try {
      const es = new EventSource(`/api/memos/stream?id=${encodeURIComponent(mid)}`);
      memoState.streamEs = es;
      es.onmessage = (msg) => {
        try {
          const ev = JSON.parse(msg.data);
          if (typeof ev.online === "number") {
            memoState.onlineCount = ev.online;
            const ob = $("#memo-online-badge");
            if (ob) {
              ob.classList.toggle("hidden", ev.online < 2);
              ob.textContent = `🟢 ${ev.online} 人协作`;
            }
          }
          if (ev.type === "update") {
            if (ev.client_id && ev.client_id === memoState.clientId) return;
            _applyRemoteMemoEvent(ev);
          }
        } catch (_) {}
      };
    } catch (_) {}
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      closeMemoStream();
    } else if (state.activePage === "memo" && memoState.activeId) {
      openMemoStream(memoState.activeId);
    }
  });
  window.addEventListener("pagehide", closeMemoStream);

  async function selectMemo(id, openMobileEditor = false) {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    memoState.activeId = id;
    renderMemoList();
    renderMemoEditor();
    if (openMobileEditor && window.innerWidth <= 820) {
      $("#memo-studio")?.classList.add("mobile-editing");
      syncNavGuard();
    }
  }

  async function loadMemos() {
    if (!$("#memo-studio")) return;
    try {
      const version = memoState.editVersion;
      const res = await api("/api/memos");
      if (version !== memoState.editVersion || memoState.dirty) return;
      _applyMemosResponse(res);
      const visible = _getFilteredMemos();
      if (!memoState.activeId || !memoState.memos.some((m) => m.id === memoState.activeId)) {
        memoState.activeId = visible[0]?.id || "";
      }
      renderMemoAll();
    } catch (e) {
      toast(e.message || "加载备忘录失败");
    }
  }

  function scheduleMemoSave() {
    if (!memoState.activeId) return;
    memoState.editVersion++;
    memoState.dirty = true;
    const st = $("#memo-save-state");
    if (st) { st.textContent = "编辑中..."; st.classList.add("saving"); }
    _updateMemoMetaInfo();
    if (memoState.mode === "split") {
      clearTimeout(_memoLivePreviewTimer);
      _memoLivePreviewTimer = setTimeout(refreshMemoLivePreview, 60);
    }
    clearTimeout(memoState.saveTimer);
    const delayMs = memoState.onlineCount > 1 ? 260 : 650;
    memoState.saveTimer = setTimeout(() => { saveCurrentMemoNow(); }, delayMs);
  }

  function saveCurrentMemoNow() {
    clearTimeout(memoState.saveTimer);
    if (!memoState.activeId || !memoState.dirty) return Promise.resolve(true);
    if (!memoState.savePromise) {
      memoState.savePromise = flushMemoEdits().finally(() => { memoState.savePromise = null; });
    }
    return memoState.savePromise;
  }

  async function flushMemoEdits() {
    const st = $("#memo-save-state");
    if (st) { st.textContent = "保存中..."; st.classList.add("saving"); }
    try {
      while (memoState.dirty) {
        if (memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
          syncMemoRichToTextarea();
        }
        const version = memoState.editVersion;
        const payload = {
          id: memoState.activeId,
          client_id: memoState.clientId,
          kind: memoState.draftKind || "doc",
          title: $("#memo-title-input")?.value || "",
          content: $("#memo-content-input")?.value || "",
          folder: $("#memo-folder-select")?.value || memoState.folders[0] || "生活",
          tags: memoState.draftTags || [],
          color: memoState.draftColor || "default",
          pinned: memoState.draftPinned,
        };
        if (memoState.draftKind === "canvas") {
          payload.canvas = memoState.draftCanvas;
        }
        const res = await api("/api/memos/save", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        _applyMemosResponse(res);
        if (version !== memoState.editVersion) continue;
        if (res.memo?.tags) memoState.draftTags = [...res.memo.tags];
        memoState.dirty = false;
      }
      renderMemoFilterBar();
      renderMemoList();
      renderMemoTags();
      _updateMemoMetaInfo();
      if (st) {
        const d = new Date();
        st.textContent = `已保存 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        st.classList.remove("saving");
      }
      return true;
    } catch (e) {
      if (st) { st.textContent = "保存失败 · 点击重试"; }
      toast(e.message || "保存备忘录失败");
      return false;
    }
  }

  async function createNewMemo(kind = "doc") {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    const isCanvas = kind === "canvas";
    const defaultFolder = memoState.filter.startsWith("folder:")
      ? memoState.filter.slice(7)
      : (memoState.folders[0] || "生活");
    if (memoState.filter === "trash") memoState.filter = "all";
    const payload = {
      kind: isCanvas ? "canvas" : "doc",
      title: isCanvas ? "新建自由白板" : "",
      content: "",
      folder: defaultFolder,
      tags: isCanvas ? ["白板"] : [],
      color: isCanvas ? "gold" : "default",
      pinned: memoState.filter === "pinned",
    };
    if (isCanvas) {
      payload.canvas = {
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [
          {
            id: `n_${Date.now()}_intro`,
            type: "text",
            x: 40,
            y: 36,
            w: 300,
            h: 150,
            z: 1,
            color: "gold",
            text: "### 🎨 自由白板\n- 按住卡片顶栏或图片**任意拖动**\n- 拖右下角圆点或 **Alt+滚轮** 缩放\n- 直接 **`Ctrl+V`** 或拖入图片贴图",
          },
        ],
      };
    }
    try {
      const res = await api("/api/memos/save", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      _applyMemosResponse(res);
      memoState.activeId = res.memo?.id || "";
      if (!isCanvas && memoState.mode === "preview") {
        memoState.mode = "wysiwyg";
      }
      renderMemoAll();
      if (window.innerWidth <= 820) {
        $("#memo-studio")?.classList.add("mobile-editing");
        syncNavGuard();
      }
      setTimeout(() => {
        const ti = $("#memo-title-input");
        if (ti) {
          if (!isCanvas) ti.value = "";
          else ti.select();
          ti.focus();
        }
      }, 40);
    } catch (e) {
      toast(e.message || "新建备忘录失败");
    }
  }

  function applyMemoFormat(fmt) {
    if (memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
      _applyMemoRichFormat(fmt);
      return;
    }
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    const start = ta.selectionStart || 0;
    const end = ta.selectionEnd || 0;
    const val = ta.value;
    const sel = val.slice(start, end);
    let insert = "";
    let cursorOffset = 0;

    if (fmt === "h1") { insert = `# ${sel || "标题"}`; cursorOffset = insert.length; }
    else if (fmt === "h2") { insert = `## ${sel || "小标题"}`; cursorOffset = insert.length; }
    else if (fmt === "bold") { insert = `**${sel || "加粗文字"}**`; cursorOffset = sel ? insert.length : 6; }
    else if (fmt === "italic") { insert = `*${sel || "斜体文字"}*`; cursorOffset = sel ? insert.length : 5; }
    else if (fmt === "todo") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}- [ ] ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "ul") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}- ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "quote") {
      const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}> ${sel}`;
      cursorOffset = insert.length;
    } else if (fmt === "code") {
      insert = sel.includes("\n") ? `\`\`\`\n${sel}\n\`\`\`` : `\`${sel || "code"}\``;
      cursorOffset = insert.length;
    } else if (fmt === "math") {
      insert = sel ? (sel.includes("\n") ? `$$\n${sel}\n$$` : `$${sel}$`) : `$$\nE = mc^2\n$$`;
      cursorOffset = insert.length;
    } else if (fmt === "hr") {
      insert = `\n---\n`;
      cursorOffset = insert.length;
    } else if (fmt === "time") {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      insert = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      cursorOffset = insert.length;
    }

    ta.value = val.slice(0, start) + insert + val.slice(end);
    ta.focus();
    ta.setSelectionRange(start + cursorOffset, start + cursorOffset);
    scheduleMemoSave();
  }

  window.addEventListener("beforeunload", (event) => {
    if (memoState.dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  $("#memo-save-state")?.addEventListener("click", () => {
    if (memoState.dirty) saveCurrentMemoNow();
  });

  // Bind Memo Events
  $("#btn-memo-new")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-new-canvas")?.addEventListener("click", () => createNewMemo("canvas"));
  $("#btn-memo-empty-new")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-fab")?.addEventListener("click", () => createNewMemo("doc"));
  $("#btn-memo-back")?.addEventListener("click", async () => {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    $("#memo-studio")?.classList.remove("mobile-editing");
  });
  function applyMemoSideCollapsed(collapsed) {
    $("#memo-studio")?.classList.toggle("side-collapsed", !!collapsed);
    $("#btn-memo-toggle-side")?.classList.toggle("active", !!collapsed);
    try { localStorage.setItem("novanas_memo_side_collapsed", collapsed ? "1" : "0"); } catch (_) {}
  }
  if (localStorage.getItem("novanas_memo_side_collapsed") === "1") {
    applyMemoSideCollapsed(true);
  }
  $("#btn-memo-toggle-side")?.addEventListener("click", () => {
    const cur = $("#memo-studio")?.classList.contains("side-collapsed");
    applyMemoSideCollapsed(!cur);
  });
  $("#memo-search-input")?.addEventListener("input", (e) => {
    memoState.search = e.target.value || "";
    renderMemoList();
  });
  $("#memo-title-input")?.addEventListener("input", scheduleMemoSave);
  $("#memo-content-input")?.addEventListener("compositionstart", () => { memoState.composing = true; });
  $("#memo-content-input")?.addEventListener("compositionend", () => {
    memoState.composing = false;
    scheduleMemoSave();
    if (memoState.pendingRemoteEv) {
      const ev = memoState.pendingRemoteEv;
      memoState.pendingRemoteEv = null;
      _applyRemoteMemoEvent(ev);
    }
  });
  $("#memo-content-input")?.addEventListener("input", () => {
    if (!memoState.composing) scheduleMemoSave();
  });
  $("#memo-content-input")?.addEventListener("keydown", (e) => {
    const ta = e.target;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentMemoNow();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const s = ta.selectionStart, end = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(end);
      ta.setSelectionRange(s + 2, s + 2);
      scheduleMemoSave();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const lineStart = before.lastIndexOf("\n") + 1;
      const curLine = before.slice(lineStart);
      const mTodo = curLine.match(/^(\s*[-*]\s+)\[[ xX]\]\s+(.*)$/);
      const mUl = !mTodo && curLine.match(/^(\s*[-*+]\s+)(.*)$/);
      const mOl = !mTodo && !mUl && curLine.match(/^(\s*)(\d+)\.\s+(.*)$/);
      if (mTodo) {
        e.preventDefault();
        if (!mTodo[2].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mTodo[1]}[ ] `;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      } else if (mUl) {
        e.preventDefault();
        if (!mUl[2].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mUl[1]}`;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      } else if (mOl) {
        e.preventDefault();
        if (!mOl[3].trim()) {
          ta.value = ta.value.slice(0, lineStart) + "\n" + ta.value.slice(pos);
          ta.setSelectionRange(lineStart + 1, lineStart + 1);
        } else {
          const ins = `\n${mOl[1]}${Number(mOl[2]) + 1}. `;
          ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
          ta.setSelectionRange(pos + ins.length, pos + ins.length);
        }
        scheduleMemoSave();
      }
    }
  });
  $("#memo-title-input")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentMemoNow();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
        const ed = $("#memo-rich-editor");
        if (ed) {
          ed.focus();
          if (ed.firstElementChild) _setMemoRichCaretAt(ed.firstElementChild, false);
        }
      } else {
        $("#memo-content-input")?.focus();
      }
    }
  });
  $("#memo-folder-select")?.addEventListener("change", () => scheduleMemoSave());
  $$("#memo-color-dots .memo-cdot").forEach((dot) => {
    dot.addEventListener("click", () => {
      memoState.draftColor = dot.dataset.color || "default";
      $$("#memo-color-dots .memo-cdot").forEach((d) => d.classList.toggle("active", d === dot));
      scheduleMemoSave();
    });
  });
  $("#btn-memo-mode-wysiwyg")?.addEventListener("click", () => applyMemoMode("wysiwyg"));
  $("#btn-memo-mode-edit")?.addEventListener("click", () => applyMemoMode("edit"));
  $("#btn-memo-mode-split")?.addEventListener("click", () => applyMemoMode("split"));
  $("#btn-memo-mode-preview")?.addEventListener("click", () => applyMemoMode("preview"));

  // --- Memo Pro: Rich WYSIWYG Editor Event Wiring ---
  const _memoRichEl = $("#memo-rich-editor");
  if (_memoRichEl) {
    _memoRichEl.addEventListener("compositionstart", () => { memoState.composing = true; });
    _memoRichEl.addEventListener("compositionend", () => {
      memoState.composing = false;
      _tryMemoRichBlockTransform(_memoRichEl);
      syncMemoRichToTextarea();
      scheduleMemoSave();
      if (memoState.pendingRemoteEv) {
        const ev = memoState.pendingRemoteEv;
        memoState.pendingRemoteEv = null;
        _applyRemoteMemoEvent(ev);
      }
    });

    _memoRichEl.addEventListener("input", () => {
      if (memoState.composing) return;
      _tryMemoRichBlockTransform(_memoRichEl);
      _tryMemoRichInlineTransform(_memoRichEl);
      if (!_memoRichEl.firstChild) _memoRichEl.innerHTML = "<p><br></p>";
      syncMemoRichToTextarea();
      scheduleMemoSave();
    });

    _memoRichEl.addEventListener("click", (e) => {
      const bookLink = e.target.closest('a.memo-book-link, a[href^="#novanas-book?"]');
      if (bookLink) {
        e.preventDefault();
        e.stopPropagation();
        openMemoBookDeepLink(bookLink.getAttribute("href") || "");
        return;
      }
      const cb = e.target.closest(".ed-cb");
      if (cb) {
        const row = cb.closest(".ed-todo");
        if (row) row.classList.toggle("done", cb.checked);
        syncMemoRichToTextarea();
        scheduleMemoSave();
        return;
      }
      const mathEl = e.target.closest(".ed-math, .ed-math-blk");
      if (mathEl) {
        e.preventDefault();
        const oldTex = mathEl.dataset.tex || "";
        const nextTex = window.prompt("编辑 LaTeX 公式（留空删除）：", oldTex);
        if (nextTex === null) return;
        const clean = nextTex.trim();
        if (!clean) {
          mathEl.remove();
        } else {
          mathEl.dataset.tex = clean;
          const disp = mathEl.classList.contains("ed-math-blk") || mathEl.dataset.disp === "1";
          mathEl.innerHTML = _memoRenderKatexRaw(clean, disp);
        }
        syncMemoRichToTextarea();
        scheduleMemoSave();
        return;
      }
      const tbtn = e.target.closest(".memo-img-tbtn");
      if (tbtn) {
        e.preventDefault();
        e.stopPropagation();
        const wrap = tbtn.closest(".memo-rich-img-wrap");
        const img = wrap?.querySelector(".memo-rich-img");
        if (!wrap || !img) return;
        if (tbtn.dataset.imgZoom) {
          openMemoImgLightbox(wrap.dataset.rawSrc || img.src);
          return;
        }
        if (tbtn.dataset.imgDel) {
          wrap.remove();
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
        if (tbtn.dataset.imgW) {
          const spec = tbtn.dataset.imgW;
          const baseAlt = (wrap.dataset.rawAlt || img.getAttribute("alt") || "img").trim().replace(/\|\d{2,4}%?$/, "").trim() || "img";
          if (spec === "100%") {
            img.style.width = "";
            wrap.dataset.rawAlt = baseAlt;
            img.dataset.rawAlt = baseAlt;
          } else {
            img.style.width = spec.endsWith("%") ? spec : `${spec}px`;
            wrap.dataset.rawAlt = `${baseAlt}|${spec}`;
            img.dataset.rawAlt = `${baseAlt}|${spec}`;
          }
          syncMemoRichToTextarea();
          scheduleMemoSave();
        }
        return;
      }
      const img = e.target.closest(".memo-rich-img");
      if (img) {
        const wrap = img.closest(".memo-rich-img-wrap");
        if (wrap && !wrap.classList.contains("resizing")) {
          openMemoImgLightbox(wrap.dataset.rawSrc || img.src);
        }
      }
    });

    _memoRichEl.addEventListener("pointerdown", (e) => {
      const handle = e.target.closest(".memo-img-resizer");
      if (!handle) return;
      e.preventDefault();
      const wrap = handle.closest(".memo-rich-img-wrap");
      const img = wrap?.querySelector(".memo-rich-img");
      const tip = wrap?.querySelector(".memo-img-size-tip");
      if (!wrap || !img) return;
      const startX = e.clientX;
      const startW = img.getBoundingClientRect().width || 300;
      const maxW = Math.max(240, (_memoRichEl.clientWidth || 720) - 24);
      let curW = Math.round(startW);
      wrap.classList.add("resizing");
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}

      const onMove = (mv) => {
        curW = Math.max(100, Math.min(maxW, Math.round(startW + (mv.clientX - startX))));
        img.style.width = `${curW}px`;
        if (tip) tip.textContent = `${curW}px`;
      };
      const onUp = (up) => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        try { handle.releasePointerCapture(up.pointerId); } catch (_) {}
        setTimeout(() => wrap.classList.remove("resizing"), 60);
        if (Math.abs(curW - startW) >= 4) {
          const baseAlt = (wrap.dataset.rawAlt || img.getAttribute("alt") || "img").trim().replace(/\|\d{2,4}%?$/, "").trim() || "img";
          const nextAlt = `${baseAlt}|${curW}`;
          wrap.dataset.rawAlt = nextAlt;
          img.dataset.rawAlt = nextAlt;
          syncMemoRichToTextarea();
          scheduleMemoSave();
        }
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });

    _memoRichEl.addEventListener("paste", (e) => {
      // 1. Clipboard image paste -> upload via /api/memos/upload-img
      const items = Array.from(e.clipboardData?.items || []);
      const imgs = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
      if (imgs.length) {
        e.preventDefault();
        memoUploadImages(imgs);
        return;
      }
      // 2. Text / Markdown paste
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      const sel = window.getSelection();
      const inPre = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest("pre");
      if (inPre) {
        e.preventDefault();
        document.execCommand("insertText", false, text);
        syncMemoRichToTextarea();
        scheduleMemoSave();
        return;
      }
      const looksLikeMd = /\n/.test(text) || /^#{1,3}\s|```|\$[^$\n]+\$|\[[^\]]+\]\(https?:\/\/|\*\*[^*]+\*\*|!\[[^\]]*\]\(/.test(text);
      if (!looksLikeMd) return;
      e.preventDefault();
      const html = mdToEditableHtml(text);
      const blk = _getMemoRichBlock(_memoRichEl);
      if (blk && (blk.tagName === "P" || blk.tagName === "DIV") && !blk.textContent.trim() && !blk.querySelector("img, .ed-math, .memo-rich-img-wrap")) {
        const tpl = document.createElement("template");
        tpl.innerHTML = html;
        const lastInserted = tpl.content.lastElementChild;
        blk.replaceWith(tpl.content);
        if (lastInserted) _setMemoRichCaretAt(lastInserted, true);
      } else {
        document.execCommand("insertHTML", false, html);
      }
      upgradeMemoRichMath(_memoRichEl);
      syncMemoRichToTextarea();
      scheduleMemoSave();
    });

    _memoRichEl.addEventListener("keydown", (e) => {
      if (memoState.composing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        syncMemoRichToTextarea();
        saveCurrentMemoNow();
        return;
      }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const blk = _getMemoRichBlock(_memoRichEl);
      const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;

      // Inside <pre> code block: Enter inserts newline, Shift+Enter exits, Tab inserts 2 spaces
      const pre = blk && blk.tagName === "PRE" ? blk : anchorEl?.closest("pre");
      if (pre) {
        if (e.key === "Tab") {
          e.preventDefault();
          document.execCommand("insertText", false, "  ");
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          if (e.shiftKey) {
            const p = document.createElement("p");
            p.innerHTML = "<br>";
            pre.after(p);
            _setMemoRichCaretAt(p, false);
          } else {
            document.execCommand("insertText", false, "\n");
          }
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
      }

      // Inside .ed-todo: Enter continues or exits todo; Backspace at start converts to <p>
      if (blk && blk.classList.contains("ed-todo")) {
        const txtSpan = blk.querySelector(".ed-todo-txt");
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          if (!txtSpan || !txtSpan.textContent.trim()) {
            const p = document.createElement("p");
            p.innerHTML = "<br>";
            blk.replaceWith(p);
            _setMemoRichCaretAt(p, false);
          } else {
            const nextTodo = document.createElement("div");
            nextTodo.className = "ed-todo";
            nextTodo.innerHTML = '<input type="checkbox" class="ed-cb" contenteditable="false" /><span class="ed-todo-txt"><br></span>';
            blk.after(nextTodo);
            _setMemoRichCaretAt(nextTodo.querySelector(".ed-todo-txt"), false);
          }
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
        if (e.key === "Backspace" && sel.isCollapsed && txtSpan) {
          const r = sel.getRangeAt(0).cloneRange();
          r.selectNodeContents(txtSpan);
          r.setEnd(sel.anchorNode, sel.anchorOffset);
          if (r.toString().length === 0) {
            e.preventDefault();
            const p = document.createElement("p");
            p.innerHTML = txtSpan.innerHTML || "<br>";
            blk.replaceWith(p);
            _setMemoRichCaretAt(p, false);
            syncMemoRichToTextarea();
            scheduleMemoSave();
            return;
          }
        }
      }

      // Fenced code block ```lang + Enter, --- + Enter, or $$ + Enter
      if (e.key === "Enter" && !e.shiftKey && blk && (blk.tagName === "P" || blk.tagName === "DIV") && !blk.classList.contains("ed-todo")) {
        const raw = (blk.textContent || "").trim();
        const mf = raw.match(/^```([^`]*)$/);
        if (mf) {
          e.preventDefault();
          const newPre = document.createElement("pre");
          newPre.className = "ed-pre";
          newPre.dataset.lang = mf[1].trim();
          const cd = document.createElement("code");
          cd.innerHTML = "<br>";
          newPre.appendChild(cd);
          blk.replaceWith(newPre);
          _setMemoRichCaretAt(cd, false);
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
        if (/^([-*_]){3,}$/.test(raw)) {
          e.preventDefault();
          const hr = document.createElement("hr");
          const p = document.createElement("p");
          p.innerHTML = "<br>";
          blk.replaceWith(hr);
          hr.after(p);
          _setMemoRichCaretAt(p, false);
          syncMemoRichToTextarea();
          scheduleMemoSave();
          return;
        }
        if (raw === "$$") {
          e.preventDefault();
          const tex = window.prompt("输入块级 LaTeX 公式：", "E = mc^2");
          if (tex && tex.trim()) {
            const div = document.createElement("div");
            div.className = "ed-math-blk";
            div.contentEditable = "false";
            div.dataset.tex = tex.trim();
            div.title = "点击编辑公式";
            div.innerHTML = _memoRenderKatexRaw(tex.trim(), true);
            const p = document.createElement("p");
            p.innerHTML = "<br>";
            blk.replaceWith(div);
            div.after(p);
            _setMemoRichCaretAt(p, false);
            upgradeMemoRichMath(_memoRichEl);
            syncMemoRichToTextarea();
            scheduleMemoSave();
          }
          return;
        }
      }

      // Backspace at start of H1/H2/H3/Blockquote converts back to normal paragraph
      if (e.key === "Backspace" && sel.isCollapsed && blk && ["H1", "H2", "H3", "BLOCKQUOTE"].includes(blk.tagName)) {
        const r = sel.getRangeAt(0).cloneRange();
        r.selectNodeContents(blk);
        r.setEnd(sel.anchorNode, sel.anchorOffset);
        if (r.toString().length === 0) {
          e.preventDefault();
          const p = document.createElement("p");
          p.innerHTML = blk.innerHTML || "<br>";
          blk.replaceWith(p);
          _setMemoRichCaretAt(p, false);
          syncMemoRichToTextarea();
          scheduleMemoSave();
        }
      }
    });
  }

  // Interactive image resizing (drag corner handle + quick % buttons) & zoom lightbox
  function updateMemoImageWidth(imgIdx, widthSpec) {
    const ta = $("#memo-content-input");
    if (!ta) return;
    let seen = 0;
    const updated = ta.value.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, rawAlt, rawUrl) => {
      const u = rawUrl.trim();
      if (!(u.startsWith("/api/files/raw?path=") || /^https?:\/\//i.test(u))) return full;
      if (seen++ !== imgIdx) return full;
      const baseAlt = rawAlt.trim().replace(/\|\d{2,4}%?$/, "").trim() || "img";
      if (!widthSpec || widthSpec === "100%") return `![${baseAlt}](${u})`;
      return `![${baseAlt}|${widthSpec}](${u})`;
    });
    if (updated !== ta.value) {
      ta.value = updated;
      refreshMemoLivePreview();
      scheduleMemoSave();
    }
  }

  function openMemoImgLightbox(src) {
    const ov = document.createElement("div");
    ov.className = "memo-img-lightbox";
    ov.innerHTML = `<img src="${_memoEsc(src)}" alt="" />`;
    let scale = 1;
    const img = ov.querySelector("img");
    ov.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      scale = Math.max(0.4, Math.min(4, scale + (ev.deltaY < 0 ? 0.15 : -0.15)));
      if (img) img.style.transform = `scale(${scale.toFixed(2)})`;
    }, { passive: false });
    const close = () => { ov.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    ov.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(ov);
  }

  $("#memo-preview-body")?.addEventListener("click", (e) => {
    const bookLink = e.target.closest('a.memo-book-link, a[href^="#novanas-book?"]');
    if (bookLink) {
      e.preventDefault();
      e.stopPropagation();
      openMemoBookDeepLink(bookLink.getAttribute("href") || "");
      return;
    }
    const tbtn = e.target.closest(".memo-img-tbtn");
    if (tbtn) {
      e.preventDefault();
      e.stopPropagation();
      const box = tbtn.closest(".memo-img-box");
      if (!box) return;
      if (tbtn.dataset.imgZoom) {
        openMemoImgLightbox(box.dataset.imgUrl);
      } else if (tbtn.dataset.imgW) {
        updateMemoImageWidth(parseInt(box.dataset.imgIdx, 10), tbtn.dataset.imgW);
      }
      return;
    }
    const img = e.target.closest(".memo-preview-img");
    if (img) {
      const box = img.closest(".memo-img-box");
      if (box && !box.classList.contains("resizing")) {
        openMemoImgLightbox(box.dataset.imgUrl || img.src);
      }
    }
  });

  $("#memo-preview-body")?.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".memo-img-resizer");
    if (!handle) return;
    e.preventDefault();
    const box = handle.closest(".memo-img-box");
    const img = box?.querySelector(".memo-preview-img");
    const tip = box?.querySelector(".memo-img-size-tip");
    if (!box || !img) return;
    const imgIdx = parseInt(box.dataset.imgIdx, 10);
    const startX = e.clientX;
    const startW = img.getBoundingClientRect().width || 300;
    const maxW = Math.max(240, ($("#memo-preview-body")?.clientWidth || 720) - 24);
    let curW = Math.round(startW);
    box.classList.add("resizing");
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}

    const onMove = (mv) => {
      curW = Math.max(100, Math.min(maxW, Math.round(startW + (mv.clientX - startX))));
      img.style.width = `${curW}px`;
      if (tip) tip.textContent = `${curW}px`;
    };
    const onUp = (up) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      try { handle.releasePointerCapture(up.pointerId); } catch (_) {}
      setTimeout(() => box.classList.remove("resizing"), 60);
      if (Math.abs(curW - startW) >= 4) {
        updateMemoImageWidth(imgIdx, String(curW));
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
  $$("#memo-fmt-bar .memo-fmt-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyMemoFormat(btn.dataset.fmt));
  });
  // Interactive checkbox toggling in Preview mode
  $("#memo-preview-body")?.addEventListener("change", (e) => {
    const cb = e.target.closest(".memo-todo-cb");
    if (!cb) return;
    const lineIdx = parseInt(cb.dataset.line, 10);
    const ta = $("#memo-content-input");
    if (!ta || Number.isNaN(lineIdx)) return;
    const lines = ta.value.split("\n");
    if (lineIdx >= 0 && lineIdx < lines.length) {
      lines[lineIdx] = cb.checked
        ? lines[lineIdx].replace(/\[ \]/, "[x]")
        : lines[lineIdx].replace(/\[[xX]\]/, "[ ]");
      ta.value = lines.join("\n");
      cb.closest(".memo-todo-line")?.classList.toggle("done", cb.checked);
      scheduleMemoSave();
    }
  });
  $("#memo-tag-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const raw = (e.target.value || "").trim().replace(/^#+/, "");
      if (raw && !memoState.draftTags.includes(raw)) {
        memoState.draftTags.push(raw.slice(0, 20));
        renderMemoTags();
        scheduleMemoSave();
      }
      e.target.value = "";
    }
  });
  $("#btn-memo-pin")?.addEventListener("click", async () => {
    if (!memoState.activeId) return;
    memoState.draftPinned = !memoState.draftPinned;
    $("#btn-memo-pin")?.classList.toggle("active", memoState.draftPinned);
    scheduleMemoSave();
    if (!await saveCurrentMemoNow()) return;
    toast(memoState.draftPinned ? "已置顶该备忘录" : "已取消置顶");
  });
  $("#btn-memo-copy")?.addEventListener("click", () => {
    syncMemoRichToTextarea();
    const t = $("#memo-title-input")?.value || "";
    const c = $("#memo-content-input")?.value || "";
    copyText(t ? `# ${t}\n\n${c}` : c);
  });
  $("#btn-memo-export")?.addEventListener("click", () => {
    syncMemoRichToTextarea();
    const t = ($("#memo-title-input")?.value || "memo").replace(/[\\/:*?"<>|]/g, "_");
    const c = $("#memo-content-input")?.value || "";
    const blob = new Blob([`# ${t}\n\n${c}\n`], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${t}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`已导出 ${t}.md`);
  });
  $("#btn-memo-trash")?.addEventListener("click", async () => {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    const m = _getActiveMemo();
    if (!m) return;
    const isTrashed = !!m.trashed;
    if (isTrashed && !confirm(`确认彻底删除「${m.title || "无标题备忘录"}」？此操作不可恢复。`)) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: isTrashed ? "delete" : "trash" }),
      });
      _applyMemosResponse(res);
      const visible = _getFilteredMemos();
      memoState.activeId = visible[0]?.id || "";
      renderMemoAll();
      if (window.innerWidth <= 820) $("#memo-studio")?.classList.remove("mobile-editing");
      toast(isTrashed ? "已彻底删除" : "已移入回收站（可随时恢复）");
    } catch (e) { toast(e.message || "操作失败"); }
  });
  $("#btn-memo-restore")?.addEventListener("click", async () => {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    const m = _getActiveMemo();
    if (!m) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "restore" }),
      });
      _applyMemosResponse(res);
      memoState.filter = "all";
      memoState.activeId = m.id;
      renderMemoAll();
      toast("已从回收站恢复");
    } catch (e) { toast(e.message || "恢复失败"); }
  });
  $("#btn-memo-empty-trash")?.addEventListener("click", async () => {
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    if (!confirm("确认永久清空回收站中的所有备忘录？")) return;
    try {
      const res = await api("/api/memos/action", {
        method: "POST",
        body: JSON.stringify({ action: "empty_trash" }),
      });
      _applyMemosResponse(res);
      memoState.activeId = "";
      renderMemoAll();
      toast("回收站已清空");
    } catch (e) { toast(e.message || "清空失败"); }
  });

  // --- Memo Pro: Image Upload (Click / Paste / Drag & Drop) ---
  function memoInsertTextAtCursor(text) {
    if (memoState.mode === "wysiwyg" && memoState.draftKind !== "canvas") {
      const ed = $("#memo-rich-editor");
      if (ed) {
        _insertHtmlInMemoRich(mdToEditableHtml(text), true);
        syncMemoRichToTextarea();
        scheduleMemoSave();
        return;
      }
    }
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("edit");
    const s = ta.selectionStart || 0;
    const e = ta.selectionEnd || 0;
    const v = ta.value;
    const needLead = s > 0 && v[s - 1] !== "\n" ? "\n" : "";
    const ins = `${needLead}${text}\n`;
    ta.value = v.slice(0, s) + ins + v.slice(e);
    const np = s + ins.length;
    ta.focus();
    ta.setSelectionRange(np, np);
    scheduleMemoSave();
  }

  async function memoUploadImages(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith("image/"));
    if (!files.length) return;
    if (!memoState.activeId) await createNewMemo();
    toast(`正在上传 ${files.length} 张插图...`);
    let okCount = 0;
    for (const file of files) {
      const fname = file.name || `paste_${Date.now()}.png`;
      try {
        const resp = await fetch(`/api/memos/upload-img?name=${encodeURIComponent(fname)}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `上传失败 (${resp.status})`);
        if (memoState.draftKind === "canvas") {
          addCanvasImageNode(data.url, okCount);
        } else {
          memoInsertTextAtCursor(data.markdown);
        }
        okCount++;
      } catch (err) {
        toast(err.message || "插图上传失败");
      }
    }
    if (okCount) {
      await saveCurrentMemoNow();
      toast(`已插入 ${okCount} 张图片（已自动优化为 WebP 存至 /Photos/Memos）`);
    }
  }

  $("#btn-memo-insert-img")?.addEventListener("click", () => $("#memo-img-file")?.click());
  $("#memo-img-file")?.addEventListener("change", (e) => {
    if (e.target.files?.length) memoUploadImages(e.target.files);
    e.target.value = "";
  });
  $("#memo-content-input")?.addEventListener("paste", (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    if (imgs.length) {
      e.preventDefault();
      memoUploadImages(imgs);
    }
  });
  const _memoCanvasEl = $("#memo-canvas");
  if (_memoCanvasEl) {
    _memoCanvasEl.addEventListener("dragover", (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
        e.preventDefault();
        _memoCanvasEl.classList.add("drag-over");
      }
    });
    _memoCanvasEl.addEventListener("dragleave", () => _memoCanvasEl.classList.remove("drag-over"));
    _memoCanvasEl.addEventListener("drop", (e) => {
      _memoCanvasEl.classList.remove("drag-over");
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        memoUploadImages(files);
      }
    });
  }

  // --- Memo Pro: AI Writing Assistant ---
  let _memoLastAiResult = "";
  $("#btn-memo-ai-toggle")?.addEventListener("click", () => {
    $("#memo-share-bar")?.classList.add("hidden");
    $("#memo-ai-bar")?.classList.toggle("hidden");
  });
  $("#btn-memo-ai-close")?.addEventListener("click", () => $("#memo-ai-bar")?.classList.add("hidden"));
  $$("#memo-ai-bar button[data-memo-ai]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      syncMemoRichToTextarea();
      const mode = btn.dataset.memoAi;
      const title = $("#memo-title-input")?.value || "";
      const content = $("#memo-content-input")?.value || "";
      if (!title.trim() && !content.trim()) return toast("请先写一点内容再召唤 AI 助手");
      const outWrap = $("#memo-ai-result-wrap");
      const outEl = $("#memo-ai-output");
      if (outWrap) outWrap.classList.remove("hidden");
      if (outEl) outEl.textContent = "✨ AI 正在思考中...";
      btn.disabled = true;
      try {
        const res = await api("/api/memos/ai", {
          method: "POST",
          body: JSON.stringify({ mode, title, content }),
        });
        _memoLastAiResult = res.result || "";
        if (outEl) outEl.textContent = _memoLastAiResult || "（AI 未返回内容）";
      } catch (err) {
        if (outEl) outEl.textContent = `调用失败：${err.message || "请检查 AI 助手配置"}`;
      } finally {
        btn.disabled = false;
      }
    });
  });
  $("#btn-memo-ai-append")?.addEventListener("click", () => {
    if (!_memoLastAiResult) return;
    syncMemoRichToTextarea();
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("wysiwyg");
    ta.value = (ta.value ? ta.value.trimEnd() + "\n\n" : "") + _memoLastAiResult;
    if (memoState.mode === "wysiwyg") renderMemoRichEditor();
    scheduleMemoSave();
    toast("已追加 AI 结果到正文末尾");
  });
  $("#btn-memo-ai-replace")?.addEventListener("click", () => {
    if (!_memoLastAiResult) return;
    const ta = $("#memo-content-input");
    if (!ta) return;
    if (memoState.mode === "preview") applyMemoMode("wysiwyg");
    ta.value = _memoLastAiResult;
    if (memoState.mode === "wysiwyg") renderMemoRichEditor();
    scheduleMemoSave();
    toast("已用 AI 结果替换正文");
  });
  $("#btn-memo-ai-copy")?.addEventListener("click", () => {
    if (_memoLastAiResult) copyText(_memoLastAiResult);
  });

  // --- Memo Pro: Public Share Link (JD Cloud Fast + Cloudflare HTTPS) ---
  function _memoShareUrl(tok) {
    const route = $("#memo-share-route")?.value || memoState.shareRoute || "fast";
    let base = "";
    if (route === "fast") base = memoState.shareFastUrl || memoState.shareWanUrl || memoState.shareBaseUrl || location.origin;
    else base = memoState.shareWanUrl || memoState.shareFastUrl || memoState.shareBaseUrl || location.origin;
    return `${base.replace(/\/+$/, "")}/m/${encodeURIComponent(tok)}`;
  }
  function renderMemoShareUI(m) {
    const tok = m?.share_token || "";
    const exp = Number(m?.share_expires_at || 0);
    const active = !!tok && (exp === 0 || exp * 1000 > Date.now());
    const writable = !!m?.share_writable;
    const isCanvas = m?.kind === "canvas";
    $("#btn-memo-share")?.classList.toggle("active", active);
    $("#btn-memo-share-revoke")?.classList.toggle("hidden", !active);
    const routeSel = $("#memo-share-route");
    if (routeSel) {
      if (!memoState.shareFastUrl && memoState.shareWanUrl) routeSel.value = "wan";
      else routeSel.value = memoState.shareRoute || "fast";
    }
    const wWrap = $("#memo-share-writable-wrap");
    if (wWrap) wWrap.classList.toggle("hidden", isCanvas);
    if ($("#memo-share-writable")) $("#memo-share-writable").checked = active ? writable : false;
    const permBadge = $("#memo-share-perm-badge");
    if (permBadge) {
      permBadge.textContent = active ? (writable && !isCanvas ? "可写入协作" : "仅只读") : "默认只读";
    }
    const linkRow = $("#memo-share-link-row");
    if (linkRow) linkRow.classList.toggle("hidden", !active);
    if (active) {
      const url = _memoShareUrl(tok);
      if ($("#memo-share-url-input")) $("#memo-share-url-input").value = url;
      if ($("#btn-memo-share-open")) $("#btn-memo-share-open").href = url;
    }
  }
  $("#memo-share-route")?.addEventListener("change", (e) => {
    memoState.shareRoute = e.target.value || "fast";
    renderMemoShareUI(_getActiveMemo());
  });
  $("#btn-memo-share")?.addEventListener("click", () => {
    $("#memo-ai-bar")?.classList.add("hidden");
    $("#memo-share-bar")?.classList.toggle("hidden");
    renderMemoShareUI(_getActiveMemo());
  });
  $("#btn-memo-share-close")?.addEventListener("click", () => $("#memo-share-bar")?.classList.add("hidden"));
  $("#memo-share-writable")?.addEventListener("change", async (e) => {
    const m = _getActiveMemo();
    if (!m || !m.share_token) return;
    const hours = parseInt($("#memo-share-hours")?.value || "168", 10);
    const writable = !!e.target.checked;
    try {
      const res = await api("/api/memos/share", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "create", hours, writable }),
      });
      _applyMemosResponse(res);
      renderMemoShareUI(res.memo);
      toast(writable ? "已开启该分享链接的写入编辑权限" : "已切回只读模式（禁止外部修改）");
    } catch (err) {
      e.target.checked = !writable;
      toast(err.message || "更新权限失败");
    }
  });
  $("#btn-memo-share-create")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    if (memoState.dirty && !await saveCurrentMemoNow()) return;
    const hours = parseInt($("#memo-share-hours")?.value || "168", 10);
    const writable = m.kind !== "canvas" && !!$("#memo-share-writable")?.checked;
    try {
      const res = await api("/api/memos/share", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "create", hours, writable }),
      });
      _applyMemosResponse(res);
      renderMemoShareUI(res.memo);
      const url = _memoShareUrl(res.memo.share_token);
      copyText(url);
      toast(writable ? "已生成可协作写入分享链接并复制" : "已生成公网只读分享链接并复制");
    } catch (e) { toast(e.message || "生成分享失败"); }
  });
  $("#btn-memo-share-copy")?.addEventListener("click", () => {
    const v = $("#memo-share-url-input")?.value;
    if (v) copyText(v);
  });
  $("#btn-memo-share-revoke")?.addEventListener("click", async () => {
    const m = _getActiveMemo();
    if (!m) return;
    try {
      const res = await api("/api/memos/share", {
        method: "POST",
        body: JSON.stringify({ id: m.id, action: "revoke" }),
      });
      _applyMemosResponse(res);
      renderMemoShareUI(res.memo);
      toast("已撤销该备忘录的公开分享链接");
    } catch (e) { toast(e.message || "撤销失败"); }
  });

  // --- Memo Pro: Version History Snapshot Drawer / Modal ---
  const memoHistoryState = {
    open: false,
    memoId: "",
    revisions: [],
    selectedRevId: null,
    selectedRevision: null,
    showRaw: false,
  };

  function _memoFormatFullTime(ts) {
    if (!ts) return "--";
    const num = Number(ts);
    const ms = num > 1e12 ? num : num * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function closeMemoHistoryModal() {
    memoHistoryState.open = false;
    $("#memo-history-modal")?.classList.add("hidden");
  }

  function renderMemoHistoryList() {
    const listEl = $("#memo-history-list");
    if (!listEl) return;
    const revs = memoHistoryState.revisions || [];
    if (!revs.length) {
      listEl.innerHTML = `<div class="memo-history-empty">暂无历史快照<br>每次保存备忘录都会自动归档一个快照</div>`;
      return;
    }
    listEl.innerHTML = revs.map((r, idx) => {
      const isActive = String(r.id) === String(memoHistoryState.selectedRevId);
      const revTag = r.rev != null ? `#${r.rev}` : `#${revs.length - idx}`;
      const author = r.author || "本地用户";
      const chars = Number.isFinite(Number(r.char_count)) ? `${r.char_count} 字` : "";
      const rel = _memoRelTime(r.created_at);
      const fullTs = _memoFormatFullTime(r.created_at);
      const snippet = (r.preview || "").trim() || "（空内容）";
      return `
        <button type="button" class="memo-history-item${isActive ? " active" : ""}" data-rev-id="${_memoEsc(r.id)}">
          <div class="memo-history-item-top">
            <span class="memo-history-rev-badge">${_memoEsc(revTag)}</span>
            <span class="memo-history-time" title="${_memoEsc(fullTs)}">${_memoEsc(rel || fullTs)}</span>
          </div>
          <div class="memo-history-item-title">${_memoEsc(r.title || "无标题备忘录")}</div>
          <div class="memo-history-item-preview">${_memoEsc(snippet)}</div>
          <div class="memo-history-item-foot">
            <span>${_memoEsc(author)}</span>
            <span>${_memoEsc(chars)}</span>
          </div>
        </button>
      `;
    }).join("");

    listEl.querySelectorAll(".memo-history-item").forEach((btn) => {
      btn.addEventListener("click", () => selectMemoHistoryRevision(btn.dataset.revId));
    });
  }

  function renderMemoHistoryPreview() {
    const metaEl = $("#memo-history-preview-meta");
    const contentEl = $("#memo-history-preview-content");
    const rawBtn = $("#btn-memo-history-raw");
    const restoreBtn = $("#btn-memo-history-restore");
    const rev = memoHistoryState.selectedRevision;
    if (!rev) {
      if (metaEl) metaEl.textContent = "请选择左侧历史快照以预览内容";
      if (contentEl) contentEl.innerHTML = `<div class="memo-history-empty">点击左侧快照查看完整内容，支持一键恢复到此版本</div>`;
      rawBtn?.classList.add("hidden");
      restoreBtn?.classList.add("hidden");
      return;
    }
    const summary = memoHistoryState.revisions.find((x) => String(x.id) === String(rev.id));
    const revNum = rev.rev != null ? `#${rev.rev}` : "";
    const tsStr = _memoFormatFullTime(rev.created_at || summary?.created_at);
    const author = rev.author || summary?.author || "";
    const contentStr = String(rev.content ?? "");
    const charCount = contentStr.replace(/\s/g, "").length;
    if (metaEl) {
      const metaParts = [`版本 ${revNum}`.trim(), tsStr, author, `${charCount} 字`].filter(Boolean);
      metaEl.textContent = metaParts.join(" · ");
    }
    if (rawBtn) {
      rawBtn.classList.remove("hidden");
      rawBtn.textContent = memoHistoryState.showRaw ? "排版预览" : "源码";
    }
    if (restoreBtn) {
      restoreBtn.classList.remove("hidden");
      restoreBtn.disabled = false;
      restoreBtn.textContent = "恢复此版本";
    }
    if (contentEl) {
      const titleHtml = `<h2 class="memo-history-doc-title">${_memoEsc(rev.title || "无标题备忘录")}</h2>`;
      if (memoHistoryState.showRaw) {
        contentEl.innerHTML = `${titleHtml}<pre class="memo-history-raw">${_memoEsc(contentStr || "（空内容）")}</pre>`;
      } else {
        contentEl.innerHTML = `${titleHtml}<div class="memo-preview-body memo-history-rendered">${renderMemoMarkdown(contentStr)}</div>`;
        upgradeMemoRichMath(contentEl);
      }
    }
  }

  async function selectMemoHistoryRevision(revId) {
    if (!memoHistoryState.memoId || revId == null) return;
    memoHistoryState.selectedRevId = revId;
    renderMemoHistoryList();
    const contentEl = $("#memo-history-preview-content");
    const metaEl = $("#memo-history-preview-meta");
    if (metaEl) metaEl.textContent = "正在加载快照内容...";
    if (contentEl) contentEl.innerHTML = `<div class="memo-history-empty">正在读取版本详情...</div>`;
    try {
      const res = await api(`/api/memos/history?id=${encodeURIComponent(memoHistoryState.memoId)}&rev_id=${encodeURIComponent(revId)}`);
      if (!res || !res.ok || !res.revision) throw new Error(res?.error || "未找到该版本快照");
      if (String(memoHistoryState.selectedRevId) !== String(revId)) return;
      memoHistoryState.selectedRevision = res.revision;
      renderMemoHistoryPreview();
    } catch (err) {
      if (metaEl) metaEl.textContent = "加载版本详情失败";
      if (contentEl) contentEl.innerHTML = `<div class="memo-history-empty">${_memoEsc(err.message || "加载失败")}</div>`;
    }
  }

  async function loadMemoHistory(memoId) {
    const listEl = $("#memo-history-list");
    const contentEl = $("#memo-history-preview-content");
    const metaEl = $("#memo-history-preview-meta");
    memoHistoryState.memoId = memoId;
    memoHistoryState.revisions = [];
    memoHistoryState.selectedRevId = null;
    memoHistoryState.selectedRevision = null;
    if (listEl) listEl.innerHTML = `<div class="memo-history-empty">加载历史记录中...</div>`;
    if (metaEl) metaEl.textContent = "正在读取版本列表...";
    if (contentEl) contentEl.innerHTML = `<div class="memo-history-empty">正在加载...</div>`;
    $("#btn-memo-history-raw")?.classList.add("hidden");
    $("#btn-memo-history-restore")?.classList.add("hidden");
    try {
      const res = await api(`/api/memos/history?id=${encodeURIComponent(memoId)}&limit=25`);
      if (!res || !res.ok) throw new Error(res?.error || "获取历史记录失败");
      memoHistoryState.revisions = Array.isArray(res.revisions) ? res.revisions : [];
      const m = _getActiveMemo();
      const subEl = $("#memo-history-sub");
      if (subEl) {
        subEl.textContent = `${m?.title || "无标题备忘录"} · 共 ${memoHistoryState.revisions.length} 个历史快照`;
      }
      renderMemoHistoryList();
      if (memoHistoryState.revisions.length > 0) {
        await selectMemoHistoryRevision(memoHistoryState.revisions[0].id);
      } else {
        renderMemoHistoryPreview();
      }
    } catch (err) {
      if (listEl) listEl.innerHTML = `<div class="memo-history-empty">${_memoEsc(err.message || "读取历史记录失败")}</div>`;
      if (metaEl) metaEl.textContent = "无法读取历史快照";
      if (contentEl) contentEl.innerHTML = `<div class="memo-history-empty">请稍后重试</div>`;
    }
  }

  async function openMemoHistoryModal() {
    const m = _getActiveMemo();
    if (!m) {
      toast("请先选择一条备忘录");
      return;
    }
    if (memoState.dirty) {
      await saveCurrentMemoNow();
    }
    const modal = $("#memo-history-modal");
    if (!modal) return;
    if (modal.parentElement !== document.body) {
      document.body.appendChild(modal);
    }
    memoHistoryState.open = true;
    memoHistoryState.showRaw = false;
    modal.classList.remove("hidden");
    await loadMemoHistory(m.id);
  }

  async function restoreSelectedMemoRevision() {
    const rev = memoHistoryState.selectedRevision;
    if (!rev || !memoHistoryState.memoId) return;
    const revLabel = rev.rev != null ? `#${rev.rev}` : `#${rev.id}`;
    if (!confirm(`确认将当前备忘录恢复到版本 ${revLabel}？当前内容会自动保留为一个新快照。`)) return;
    const btn = $("#btn-memo-history-restore");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "恢复中...";
    }
    try {
      const res = await api("/api/memos/restore", {
        method: "POST",
        body: JSON.stringify({ id: memoHistoryState.memoId, revision_id: rev.id }),
      });
      if (!res || !res.ok) throw new Error(res?.error || "恢复失败");
      if (Array.isArray(res.memos)) {
        _applyMemosResponse(res);
      }
      if (res.memo && res.memo.id) {
        const idx = memoState.memos.findIndex((x) => x.id === res.memo.id);
        if (idx >= 0) memoState.memos[idx] = { ...memoState.memos[idx], ...res.memo };
        else memoState.memos.unshift(res.memo);
      }
      memoState.dirty = false;
      renderMemoList();
      renderMemoEditor();
      closeMemoHistoryModal();
      toast(`已恢复至版本 ${revLabel}`);
    } catch (err) {
      toast(err.message || "恢复版本失败");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "恢复此版本";
      }
    }
  }

  $("#btn-memo-history")?.addEventListener("click", openMemoHistoryModal);
  $("#btn-memo-history-close")?.addEventListener("click", closeMemoHistoryModal);
  $("#btn-memo-history-refresh")?.addEventListener("click", () => {
    if (memoHistoryState.memoId) loadMemoHistory(memoHistoryState.memoId);
  });
  $("#btn-memo-history-raw")?.addEventListener("click", () => {
    memoHistoryState.showRaw = !memoHistoryState.showRaw;
    renderMemoHistoryPreview();
  });
  $("#btn-memo-history-restore")?.addEventListener("click", restoreSelectedMemoRevision);
  $("#memo-history-modal")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "memo-history-modal") closeMemoHistoryModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && memoHistoryState.open) {
      closeMemoHistoryModal();
    }
  });

  // ================= Memo Pro: Freeform Canvas Board Engine =================
  const _cvColorCycle = ["default", "gold", "rose", "emerald", "sky", "violet"];

  function _cvMaxZ() {
    const nodes = memoState.draftCanvas?.nodes || [];
    return nodes.reduce((mx, n) => Math.max(mx, Number(n.z || 1)), 1);
  }

  function _cvApplyViewport() {
    const vp = memoState.draftCanvas?.viewport || { x: 0, y: 0, zoom: 1 };
    const stage = $("#memo-board-stage");
    const box = $("#memo-board-viewport");
    if (stage) {
      stage.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
    }
    if (box) {
      const step = Math.max(10, 24 * vp.zoom);
      box.style.backgroundSize = `${step}px ${step}px`;
      box.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
    }
    if ($("#btn-cv-zoom-reset")) {
      $("#btn-cv-zoom-reset").textContent = `${Math.round((vp.zoom || 1) * 100)}%`;
    }
  }

  function _cvCenterWorld(offsetIdx = 0) {
    const vp = memoState.draftCanvas?.viewport || { x: 0, y: 0, zoom: 1 };
    const box = $("#memo-board-viewport");
    const bw = box ? box.clientWidth : 700;
    const bh = box ? box.clientHeight : 460;
    const cx = (bw * 0.35 - vp.x) / (vp.zoom || 1) + offsetIdx * 28;
    const cy = (bh * 0.25 - vp.y) / (vp.zoom || 1) + offsetIdx * 28;
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function addCanvasImageNode(url, offsetIdx = 0) {
    if (!memoState.draftCanvas) memoState.draftCanvas = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    const pos = _cvCenterWorld(offsetIdx);
    const node = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: "image",
      x: pos.x,
      y: pos.y,
      w: 320,
      h: 220,
      z: _cvMaxZ() + 1,
      url,
    };
    memoState.draftCanvas.nodes.push(node);
    memoState.selectedNodeId = node.id;
    renderCanvasBoard();
    scheduleMemoSave();
  }

  function addCanvasTextNode() {
    if (!memoState.draftCanvas) memoState.draftCanvas = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [] };
    const pos = _cvCenterWorld(memoState.draftCanvas.nodes.length % 5);
    const node = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: "text",
      x: pos.x,
      y: pos.y,
      w: 280,
      h: 160,
      z: _cvMaxZ() + 1,
      color: "default",
      text: "双击编辑内容...\n支持 Markdown 与 $LaTeX$",
    };
    memoState.draftCanvas.nodes.push(node);
    memoState.selectedNodeId = node.id;
    memoState.editingNodeId = node.id;
    renderCanvasBoard();
    scheduleMemoSave();
    setTimeout(() => {
      const ta = $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`);
      if (ta) { ta.select(); ta.focus(); }
    }, 30);
  }

  function renderCanvasBoard() {
    const stage = $("#memo-board-stage");
    if (!stage) return;
    _cvApplyViewport();
    const nodes = memoState.draftCanvas?.nodes || [];
    stage.innerHTML = nodes.map((n) => {
      const sel = n.id === memoState.selectedNodeId ? "selected" : "";
      if (n.type === "image") {
        return `
          <div class="cv-node cv-node-image ${sel}" data-nid="${_memoEsc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;z-index:${n.z || 1};">
            <img src="${_memoEsc(n.url)}" alt="" loading="lazy" />
            <div class="cv-img-floatbar">
              <button type="button" class="cv-act-btn" data-cv-act="front" title="置于顶层">↑</button>
              <button type="button" class="cv-act-btn" data-cv-act="zoom" title="全屏灯箱">🔍</button>
              <button type="button" class="cv-act-btn danger" data-cv-act="del" title="删除">✕</button>
            </div>
            <div class="cv-node-resizer" title="拖拽缩放（也可悬停 Alt+滚轮）"></div>
          </div>
        `;
      }
      const isEditing = n.id === memoState.editingNodeId;
      const bodyHtml = isEditing
        ? `<textarea class="cv-node-ta" data-cv-ta="${_memoEsc(n.id)}">${_memoEsc(n.text || "")}</textarea>`
        : `<div class="memo-preview-body" style="font-size:13.5px;">${renderMemoMarkdown(n.text || "")}</div>`;
      return `
        <div class="cv-node cv-node-text ${sel}" data-nid="${_memoEsc(n.id)}" data-color="${_memoEsc(n.color || "default")}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;min-height:${n.h || 140}px;z-index:${n.z || 1};">
          <div class="cv-node-head">
            <span class="cv-node-grip">⋮⋮</span>
            <div class="cv-node-acts">
              <button type="button" class="cv-act-btn" data-cv-act="color" title="切换卡片色">🎨</button>
              <button type="button" class="cv-act-btn" data-cv-act="edit" title="${isEditing ? "完成编辑" : "编辑文字"}">${isEditing ? "✓" : "✎"}</button>
              <button type="button" class="cv-act-btn" data-cv-act="front" title="置于顶层">↑</button>
              <button type="button" class="cv-act-btn danger" data-cv-act="del" title="删除">✕</button>
            </div>
          </div>
          <div class="cv-node-body">${bodyHtml}</div>
          <div class="cv-node-resizer" title="拖拽缩放"></div>
        </div>
      `;
    }).join("");

    if ($("#memo-meta-info")) {
      const m = _getActiveMemo();
      $("#memo-meta-info").textContent = `自由白板 · ${nodes.length} 个元素${m?.updated_at ? ` · 更新于 ${_memoRelTime(m.updated_at)}` : ""}`;
    }
  }

  function _findCvNode(nid) {
    return (memoState.draftCanvas?.nodes || []).find((x) => x.id === nid) || null;
  }

  $("#btn-cv-add-text")?.addEventListener("click", addCanvasTextNode);
  $("#btn-cv-add-img")?.addEventListener("click", () => $("#memo-img-file")?.click());
  $("#btn-cv-zoom-in")?.addEventListener("click", () => {
    const vp = memoState.draftCanvas.viewport;
    vp.zoom = Math.min(2.2, Math.round((vp.zoom + 0.15) * 100) / 100);
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-zoom-out")?.addEventListener("click", () => {
    const vp = memoState.draftCanvas.viewport;
    vp.zoom = Math.max(0.35, Math.round((vp.zoom - 0.15) * 100) / 100);
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-zoom-reset")?.addEventListener("click", () => {
    memoState.draftCanvas.viewport = { x: 0, y: 0, zoom: 1 };
    _cvApplyViewport();
    scheduleMemoSave();
  });
  $("#btn-cv-fit")?.addEventListener("click", () => {
    const nodes = memoState.draftCanvas?.nodes || [];
    const box = $("#memo-board-viewport");
    if (!nodes.length || !box) return;
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + (n.w || 280)));
    const maxY = Math.max(...nodes.map((n) => n.y + (n.h || 200)));
    const cw = Math.max(200, maxX - minX + 80);
    const ch = Math.max(200, maxY - minY + 80);
    const zoom = Math.max(0.35, Math.min(1.2, Math.min(box.clientWidth / cw, box.clientHeight / ch)));
    memoState.draftCanvas.viewport = {
      x: Math.round((box.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom),
      y: Math.round((box.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom),
      zoom: Math.round(zoom * 100) / 100,
    };
    _cvApplyViewport();
    scheduleMemoSave();
  });

  // Global paste into Canvas when active memo is a canvas
  document.addEventListener("paste", (e) => {
    if (state.activePage !== "memo" || memoState.draftKind !== "canvas") return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    if (imgs.length) {
      e.preventDefault();
      memoUploadImages(imgs);
    }
  });

  const _cvViewportEl = $("#memo-board-viewport");
  if (_cvViewportEl) {
    // Wheel: Ctrl+wheel zooms board; Alt+wheel over a node resizes that node smoothly!
    _cvViewportEl.addEventListener("wheel", (e) => {
      const nodeEl = e.target.closest(".cv-node");
      if (e.altKey && nodeEl) {
        e.preventDefault();
        const node = _findCvNode(nodeEl.dataset.nid);
        if (!node) return;
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        node.w = Math.max(100, Math.min(1400, Math.round((node.w || 280) * factor)));
        nodeEl.style.width = `${node.w}px`;
        if (node.type === "text" && node.h) {
          node.h = Math.max(80, Math.min(1000, Math.round(node.h * factor)));
          nodeEl.style.minHeight = `${node.h}px`;
        }
        scheduleMemoSave();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const vp = memoState.draftCanvas.viewport;
        const rect = _cvViewportEl.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const oldZ = vp.zoom || 1;
        const newZ = Math.max(0.35, Math.min(2.2, Math.round(oldZ * (e.deltaY < 0 ? 1.1 : 0.9) * 100) / 100));
        vp.x = Math.round(mx - ((mx - vp.x) / oldZ) * newZ);
        vp.y = Math.round(my - ((my - vp.y) / oldZ) * newZ);
        vp.zoom = newZ;
        _cvApplyViewport();
        scheduleMemoSave();
      }
    }, { passive: false });

    // Click actions on node buttons
    _cvViewportEl.addEventListener("click", (e) => {
      const actBtn = e.target.closest("[data-cv-act]");
      if (!actBtn) return;
      e.stopPropagation();
      const nodeEl = actBtn.closest(".cv-node");
      const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
      if (!node) return;
      const act = actBtn.dataset.cvAct;
      if (act === "del") {
        memoState.draftCanvas.nodes = memoState.draftCanvas.nodes.filter((x) => x.id !== node.id);
        if (memoState.selectedNodeId === node.id) memoState.selectedNodeId = "";
        if (memoState.editingNodeId === node.id) memoState.editingNodeId = "";
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "front") {
        node.z = _cvMaxZ() + 1;
        memoState.selectedNodeId = node.id;
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "zoom" && node.url) {
        openMemoImgLightbox(node.url);
      } else if (act === "color") {
        const idx = _cvColorCycle.indexOf(node.color || "default");
        node.color = _cvColorCycle[(idx + 1) % _cvColorCycle.length];
        renderCanvasBoard();
        scheduleMemoSave();
      } else if (act === "edit") {
        memoState.editingNodeId = memoState.editingNodeId === node.id ? "" : node.id;
        renderCanvasBoard();
        if (memoState.editingNodeId === node.id) {
          setTimeout(() => $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`)?.focus(), 20);
        }
      }
    });

    // Double click text card body -> edit
    _cvViewportEl.addEventListener("dblclick", (e) => {
      const body = e.target.closest(".cv-node-body");
      if (!body) return;
      const nodeEl = body.closest(".cv-node");
      const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
      if (!node || node.type !== "text") return;
      memoState.selectedNodeId = node.id;
      memoState.editingNodeId = node.id;
      renderCanvasBoard();
      setTimeout(() => $(`#memo-board-stage .cv-node[data-nid="${node.id}"] .cv-node-ta`)?.focus(), 20);
    });

    // Textarea live input & blur inside text card
    _cvViewportEl.addEventListener("input", (e) => {
      const ta = e.target.closest(".cv-node-ta");
      if (!ta) return;
      const node = _findCvNode(ta.dataset.cvTa);
      if (node) {
        node.text = ta.value;
        scheduleMemoSave();
      }
    });

    // PointerDown: Resize node | Drag node | Pan viewport
    _cvViewportEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest("button, textarea, input, a")) return;

      const resizer = e.target.closest(".cv-node-resizer");
      if (resizer) {
        e.preventDefault();
        e.stopPropagation();
        const nodeEl = resizer.closest(".cv-node");
        const node = nodeEl ? _findCvNode(nodeEl.dataset.nid) : null;
        if (!node) return;
        const z = memoState.draftCanvas.viewport.zoom || 1;
        const startX = e.clientX, startY = e.clientY;
        const startW = node.w || 280;
        const startH = node.h || nodeEl.offsetHeight || 160;
        try { resizer.setPointerCapture(e.pointerId); } catch (_) {}
        const onMove = (mv) => {
          node.w = Math.max(100, Math.min(1600, Math.round(startW + (mv.clientX - startX) / z)));
          nodeEl.style.width = `${node.w}px`;
          if (node.type === "text") {
            node.h = Math.max(80, Math.min(1200, Math.round(startH + (mv.clientY - startY) / z)));
            nodeEl.style.minHeight = `${node.h}px`;
          }
        };
        const onUp = (up) => {
          resizer.removeEventListener("pointermove", onMove);
          resizer.removeEventListener("pointerup", onUp);
          resizer.removeEventListener("pointercancel", onUp);
          try { resizer.releasePointerCapture(up.pointerId); } catch (_) {}
          scheduleMemoSave();
        };
        resizer.addEventListener("pointermove", onMove);
        resizer.addEventListener("pointerup", onUp);
        resizer.addEventListener("pointercancel", onUp);
        return;
      }

      const nodeEl = e.target.closest(".cv-node");
      if (nodeEl) {
        const isImg = nodeEl.classList.contains("cv-node-image");
        const onHead = !!e.target.closest(".cv-node-head");
        if (isImg || onHead) {
          e.preventDefault();
          const node = _findCvNode(nodeEl.dataset.nid);
          if (!node) return;
          if (memoState.editingNodeId && memoState.editingNodeId !== node.id) {
            memoState.editingNodeId = "";
            renderCanvasBoard();
          }
          memoState.selectedNodeId = node.id;
          node.z = _cvMaxZ() + 1;
          nodeEl.style.zIndex = String(node.z);
          $$("#memo-board-stage .cv-node").forEach((el) => el.classList.toggle("selected", el.dataset.nid === node.id));
          const z = memoState.draftCanvas.viewport.zoom || 1;
          const startX = e.clientX, startY = e.clientY;
          const origX = node.x, origY = node.y;
          try { nodeEl.setPointerCapture(e.pointerId); } catch (_) {}
          const onMove = (mv) => {
            node.x = Math.round(origX + (mv.clientX - startX) / z);
            node.y = Math.round(origY + (mv.clientY - startY) / z);
            nodeEl.style.left = `${node.x}px`;
            nodeEl.style.top = `${node.y}px`;
          };
          const onUp = (up) => {
            nodeEl.removeEventListener("pointermove", onMove);
            nodeEl.removeEventListener("pointerup", onUp);
            nodeEl.removeEventListener("pointercancel", onUp);
            try { nodeEl.releasePointerCapture(up.pointerId); } catch (_) {}
            scheduleMemoSave();
          };
          nodeEl.addEventListener("pointermove", onMove);
          nodeEl.addEventListener("pointerup", onUp);
          nodeEl.addEventListener("pointercancel", onUp);
          return;
        }
        return;
      }

      // Clicked empty canvas -> exit editing & pan viewport
      if (memoState.editingNodeId) {
        memoState.editingNodeId = "";
        renderCanvasBoard();
      }
      memoState.selectedNodeId = "";
      $$("#memo-board-stage .cv-node").forEach((el) => el.classList.remove("selected"));
      const vp = memoState.draftCanvas.viewport;
      const startX = e.clientX, startY = e.clientY;
      const origX = vp.x, origY = vp.y;
      _cvViewportEl.classList.add("panning");
      try { _cvViewportEl.setPointerCapture(e.pointerId); } catch (_) {}
      const onMove = (mv) => {
        vp.x = Math.round(origX + (mv.clientX - startX));
        vp.y = Math.round(origY + (mv.clientY - startY));
        _cvApplyViewport();
      };
      const onUp = (up) => {
        _cvViewportEl.classList.remove("panning");
        _cvViewportEl.removeEventListener("pointermove", onMove);
        _cvViewportEl.removeEventListener("pointerup", onUp);
        _cvViewportEl.removeEventListener("pointercancel", onUp);
        try { _cvViewportEl.releasePointerCapture(up.pointerId); } catch (_) {}
        scheduleMemoSave();
      };
      _cvViewportEl.addEventListener("pointermove", onMove);
      _cvViewportEl.addEventListener("pointerup", onUp);
      _cvViewportEl.addEventListener("pointercancel", onUp);
    });
  }

  async function loadOpsPanel() {
    loadThumbStats();
    loadBuiltinProxy();
    try {
      const p = await api("/api/ops/proxy");
      if ($("#global-proxy-input")) $("#global-proxy-input").value = p.proxy || "";
    } catch (_) {}
    loadServiceLog();
  }

  async function loadServiceLog() {
    const name = $("#log-service-select").value || "novanas";
    const viewer = $("#ops-log-viewer");
    if (!viewer) return;
    viewer.textContent = "加载中...";
    try {
      const data = await api(`/api/ops/logs?name=${encodeURIComponent(name)}`);
      viewer.textContent = data.content || "(无日志)";
      viewer.scrollTop = viewer.scrollHeight;
    } catch (e) { viewer.textContent = `读取失败: ${e.message}`; }
  }
