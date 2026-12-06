(() => {
  const BOOT = window.__SHARE_BOOT__ || {};
  const SAVE_URL = String(BOOT.save_url || "");
  const STREAM_URL = String(BOOT.stream_url || "");
  const TOK_ENC = String(BOOT.tok_enc || "");
  const IS_CANVAS = !!BOOT.is_canvas;
  const MY_CID = "sh_" + Math.random().toString(36).slice(2, 10);
  let writable = !!BOOT.writable;
  let curTitle = String(BOOT.title || "");
  let curContent = String(BOOT.content || "");
  let curRev = Number(BOOT.rev || 0);
  let rawMode = false;
  let composing = false;
  let pendingRemote = null;
  let timer = null;

  const brandEl = document.getElementById("sh-brand");
  const onlineEl = document.getElementById("sh-online");
  const editBar = document.getElementById("sh-edit-bar");
  const roBodyEl = document.querySelector(".body");
  const roTitleEl = document.querySelector("h1.title");
  const liveWrap = document.getElementById("sh-live-wrap");
  const editorEl = document.getElementById("sh-editor");
  const rawWrap = document.getElementById("sh-raw-wrap");
  const titleInp = document.getElementById("sh-title-inp");
  const contentInp = document.getElementById("sh-content-inp");
  const statusEl = document.getElementById("sh-status");
  const rawBtn = document.getElementById("btn-sh-raw");
  const saveBtn = document.getElementById("btn-sh-save");
  const themeBtn = document.getElementById("btn-sh-theme");
  const widthBtn = document.getElementById("btn-sh-width");
  const pageWrapEl = document.querySelector(".page-wrap");

  const ICON_SUN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const ICON_MOON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  const ICON_WIDTH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M3 12h18"/></svg>';
  function applyShareTheme(theme) {
    const isLight = theme === "light";
    if (isLight) document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("novanas_share_theme", isLight ? "light" : "dark"); } catch (_) {}
    if (themeBtn) {
      themeBtn.innerHTML = isLight ? ICON_MOON : ICON_SUN;
      themeBtn.title = isLight ? "切换暗色主题" : "切换亮色主题";
      themeBtn.setAttribute("aria-label", themeBtn.title);
    }
  }
  applyShareTheme(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
  themeBtn?.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    applyShareTheme(cur === "light" ? "dark" : "light");
  });

  // Customizable document width: preset cycle button + symmetric edge drag resize
  const WIDTH_PRESETS = [
    { w: 820, label: "标准" },
    { w: 1080, label: "宽屏" },
    { w: 1440, label: "超宽" },
  ];
  function getCurDocWidth() {
    const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--doc-w"), 10);
    return Number.isFinite(v) && v >= 560 ? v : 820;
  }
  function applyDocWidth(px) {
    const maxW = Math.max(640, Math.min(1680, window.innerWidth - 24));
    const clamped = Math.round(Math.max(560, Math.min(maxW, px)));
    document.documentElement.style.setProperty("--doc-w", clamped + "px");
    try { localStorage.setItem("novanas_share_width", String(clamped)); } catch (_) {}
    if (widthBtn) {
      const preset = WIDTH_PRESETS.find((p) => Math.abs(p.w - clamped) <= 24);
      const tag = preset ? preset.label : (clamped + "px");
      widthBtn.title = "页面宽度：" + tag + "（点击切换，或拖动纸张左右边缘微调）";
    }
  }
  if (widthBtn) {
    widthBtn.innerHTML = ICON_WIDTH;
    applyDocWidth(getCurDocWidth());
    widthBtn.addEventListener("click", () => {
      const cur = getCurDocWidth();
      const next = WIDTH_PRESETS.find((p) => p.w > cur + 30) || WIDTH_PRESETS[0];
      applyDocWidth(next.w);
    });
  }
  document.querySelectorAll(".sheet-resize-h").forEach((handle) => {
    handle.addEventListener("dblclick", () => applyDocWidth(820));
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture?.(e.pointerId);
      const dir = handle.dataset.side === "l" ? -1 : 1;
      const startX = e.clientX;
      const startW = pageWrapEl ? pageWrapEl.getBoundingClientRect().width : getCurDocWidth();
      pageWrapEl?.classList.add("is-resizing");
      const onMove = (ev) => {
        const delta = (ev.clientX - startX) * dir * 2;
        applyDocWidth(startW + delta);
      };
      const onUp = () => {
        pageWrapEl?.classList.remove("is-resizing");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  });

  function esc(s) {
    return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }
  function renderKatexStr(expr, displayMode) {
    const clean = String(expr || "").trim();
    if (window.katex && typeof window.katex.renderToString === "function") {
      try { return window.katex.renderToString(clean, { displayMode: !!displayMode, throwOnError: false, strict: false }); } catch (_) {}
    }
    return '<span class="k-raw">' + esc(displayMode ? "$$" + clean + "$$" : "$" + clean + "$") + "</span>";
  }
  function makeMathSpanHtml(tex, displayMode) {
    const t = String(tex || "").trim();
    return '<span class="ed-math' + (displayMode ? " is-disp" : "") + '" contenteditable="false" data-tex="' + esc(t) + '"' + (displayMode ? ' data-disp="1"' : '') + ' title="点击编辑公式">' + renderKatexStr(t, displayMode) + "</span>";
  }
  function inlineMd(s) {
    const parts = String(s || "").split(/(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\$\$[^$]+\$\$|\$(?!\s)(?:\\.|[^$\\])+(?<!\s)\$)/g);
    return parts.map((part) => {
      if (!part) return "";
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) return "<code>" + esc(part.slice(1, -1)) + "</code>";
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) return makeMathSpanHtml(part.slice(2, -2), true);
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) return makeMathSpanHtml(part.slice(1, -1), false);
      const mi = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (mi) {
        let rawAlt = mi[1] || "", alt = rawAlt, ws = "";
        const mw = alt.trim().match(/^(.*?)\|(\d{2,4}%?)$/);
        if (mw) { alt = mw[1].trim(); ws = ' style="width:' + (mw[2].endsWith("%") ? mw[2] : mw[2] + "px") + ';max-width:100%;"'; }
        let rawU = mi[2].trim(), u = rawU;
        if (u.startsWith("/api/files/raw?path=")) u = "/m/" + TOK_ENC + "/img?path=" + u.split("?path=", 1)[1];
        if (u.startsWith("/m/") || /^https?:\/\//i.test(u)) return '<img class="memo-img" src="' + esc(u) + '" data-raw-src="' + esc(rawU) + '" data-raw-alt="' + esc(rawAlt) + '" alt="' + esc(alt) + '"' + ws + ' loading="lazy"/>';
      }
      let h = esc(part);
      h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
      h = h.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
      h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      return h;
    }).join("");
  }

  // Full Markdown -> Rich Editable HTML (supports fenced code blocks, lists, math, headings, links, todos)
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
        out.push('<pre class="ed-pre" data-lang="' + esc(lang) + '"><code>' + (codeStr ? esc(codeStr) : "<br>") + "</code></pre>");
        continue;
      }
      // Display math block $$ ... $$
      if (tr === "$$") {
        const mLines = [];
        i++;
        while (i < lines.length && lines[i].trim() !== "$$") {
          mLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const tex = mLines.join("\n").trim();
        out.push('<div class="ed-math-blk" contenteditable="false" data-tex="' + esc(tex) + '" title="点击编辑公式">' + renderKatexStr(tex, true) + "</div>");
        continue;
      }
      if (tr.startsWith("$$") && tr.endsWith("$$") && tr.length > 4) {
        const tex = tr.slice(2, -2).trim();
        out.push('<div class="ed-math-blk" contenteditable="false" data-tex="' + esc(tex) + '" title="点击编辑公式">' + renderKatexStr(tex, true) + "</div>");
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
        out.push("<h" + mh[1].length + ">" + (inlineMd(mh[2]) || "<br>") + "</h" + mh[1].length + ">");
        i++;
        continue;
      }
      const mq = ln.match(/^>\s?(.*)$/);
      if (mq) {
        out.push("<blockquote>" + (inlineMd(mq[1]) || "<br>") + "</blockquote>");
        i++;
        continue;
      }
      const mtd = ln.match(/^\s*[-*]\s+\[([ xX])\]\s*(.*)$/);
      if (mtd) {
        const dn = mtd[1].toLowerCase() === "x";
        out.push('<div class="ed-todo' + (dn ? " done" : "") + '"><input type="checkbox" class="ed-cb" contenteditable="false"' + (dn ? " checked" : "") + '/><span class="ed-todo-txt">' + (inlineMd(mtd[2]) || "<br>") + "</span></div>");
        i++;
        continue;
      }
      if (/^\s*[-*+]\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[[ xX]\]/.test(lines[i])) {
          items.push("<li>" + (inlineMd(lines[i].replace(/^\s*[-*+]\s+/, "")) || "<br>") + "</li>");
          i++;
        }
        out.push("<ul>" + items.join("") + "</ul>");
        continue;
      }
      if (/^\s*\d+\.\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push("<li>" + (inlineMd(lines[i].replace(/^\s*\d+\.\s+/, "")) || "<br>") + "</li>");
          i++;
        }
        out.push("<ol>" + items.join("") + "</ol>");
        continue;
      }
      out.push("<p>" + inlineMd(ln) + "</p>");
      i++;
    }
    return out.length ? out.join("") : "<p><br></p>";
  }

  function serializeInline(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue.replace(/\u200B/g, "");
    if (node.nodeType !== 1) return "";
    const tag = node.tagName;
    if (tag === "BR") return "";
    if (node.classList.contains("ed-math")) {
      const tex = node.dataset.tex || "";
      return node.dataset.disp === "1" ? "$$" + tex + "$$" : "$" + tex + "$";
    }
    if (tag === "IMG") {
      const rawSrc = node.dataset.rawSrc || node.getAttribute("src") || "";
      const rawAlt = node.dataset.rawAlt || node.getAttribute("alt") || "";
      return "![" + rawAlt + "](" + rawSrc + ")";
    }
    let inner = "";
    node.childNodes.forEach((c) => { inner += serializeInline(c); });
    if (tag === "CODE") return "`" + inner + "`";
    if (tag === "STRONG" || tag === "B") return inner ? "**" + inner + "**" : "";
    if (tag === "EM" || tag === "I") return inner ? "*" + inner + "*" : "";
    if (tag === "DEL" || tag === "S") return inner ? "~~" + inner + "~~" : "";
    if (tag === "A") {
      const href = node.getAttribute("href") || "";
      return href ? "[" + (inner || href) + "](" + href + ")" : inner;
    }
    return inner;
  }

  function domToMarkdown(root) {
    if (!root) return "";
    const out = [];
    root.childNodes.forEach((node) => {
      if (node.nodeType === 3) {
        const t = node.nodeValue.replace(/\u200B/g, "");
        if (t.trim()) out.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "PRE") {
        const lang = (node.dataset.lang || "").trim();
        const codeEl = node.querySelector("code") || node;
        const raw = codeEl.innerText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
        out.push("```" + lang + "\n" + raw + "\n```");
        return;
      }
      if (node.classList.contains("ed-math-blk")) {
        out.push("$$" + (node.dataset.tex || "") + "$$");
        return;
      }
      if (tag === "HR") { out.push("---"); return; }
      if (tag === "H1") { out.push("# " + serializeInline(node)); return; }
      if (tag === "H2") { out.push("## " + serializeInline(node)); return; }
      if (tag === "H3") { out.push("### " + serializeInline(node)); return; }
      if (tag === "BLOCKQUOTE") { out.push("> " + serializeInline(node)); return; }
      if (node.classList.contains("ed-todo")) {
        const cb = node.querySelector(".ed-cb");
        const txt = node.querySelector(".ed-todo-txt");
        out.push("- [" + (cb && cb.checked ? "x" : " ") + "] " + serializeInline(txt || node));
        return;
      }
      if (tag === "UL") {
        node.querySelectorAll(":scope > li").forEach((li) => out.push("- " + serializeInline(li)));
        return;
      }
      if (tag === "OL") {
        let n = 1;
        node.querySelectorAll(":scope > li").forEach((li) => { out.push((n++) + ". " + serializeInline(li)); });
        return;
      }
      // P or DIV
      out.push(serializeInline(node));
    });
    return out.join("\n");
  }

  function upgradeMathIn(container) {
    if (!container || !window.katex) return;
    container.querySelectorAll(".ed-math, .ed-math-blk").forEach((el) => {
      const tex = el.dataset.tex || "";
      const disp = el.classList.contains("ed-math-blk") || el.dataset.disp === "1";
      el.innerHTML = renderKatexStr(tex, disp);
    });
  }

  function getCurrentBlock() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editorEl) return null;
    let node = sel.anchorNode;
    if (!editorEl.contains(node)) return null;
    while (node && node.parentNode !== editorEl) node = node.parentNode;
    return node && node.nodeType === 1 ? node : null;
  }

  function setCaretAt(el, toEnd = false) {
    if (!el) return;
    const range = document.createRange();
    const sel = window.getSelection();
    range.selectNodeContents(el);
    range.collapse(!toEnd);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function tryLiveBlockTransform() {
    const blk = getCurrentBlock();
    if (!blk || blk.tagName === "PRE" || blk.tagName === "UL" || blk.tagName === "OL") return false;
    if (blk.tagName !== "P" && blk.tagName !== "DIV") return false;
    if (blk.classList.contains("ed-todo") || blk.classList.contains("ed-math-blk")) return false;
    const raw = (blk.textContent || "").replace(/\u00A0/g, " ");
    let newEl = null, rest = "";
    const mh = raw.match(/^(#{1,3})\s(.*)$/);
    if (mh) {
      newEl = document.createElement("h" + mh[1].length);
      rest = mh[2];
    } else if (/^>\s/.test(raw)) {
      newEl = document.createElement("blockquote");
      rest = raw.replace(/^>\s/, "");
    } else if (/^[-*]\s\[[ xX]\]\s/.test(raw)) {
      const dn = /^[-*]\s\[[xX]\]\s/.test(raw);
      newEl = document.createElement("div");
      newEl.className = "ed-todo" + (dn ? " done" : "");
      rest = raw.replace(/^[-*]\s\[[ xX]\]\s/, "");
      newEl.innerHTML = '<input type="checkbox" class="ed-cb" contenteditable="false"' + (dn ? " checked" : "") + '/><span class="ed-todo-txt">' + (rest ? esc(rest) : "<br>") + "</span>";
      blk.replaceWith(newEl);
      setCaretAt(newEl.querySelector(".ed-todo-txt"), true);
      return true;
    } else if (/^[-*+]\s/.test(raw)) {
      const ul = document.createElement("ul");
      const li = document.createElement("li");
      rest = raw.replace(/^[-*+]\s/, "");
      li.innerHTML = rest ? esc(rest) : "<br>";
      ul.appendChild(li);
      blk.replaceWith(ul);
      setCaretAt(li, true);
      return true;
    } else if (/^\d+\.\s/.test(raw)) {
      const ol = document.createElement("ol");
      const li = document.createElement("li");
      rest = raw.replace(/^\d+\.\s/, "");
      li.innerHTML = rest ? esc(rest) : "<br>";
      ol.appendChild(li);
      blk.replaceWith(ol);
      setCaretAt(li, true);
      return true;
    }
    if (newEl) {
      newEl.innerHTML = rest ? esc(rest) : "<br>";
      blk.replaceWith(newEl);
      setCaretAt(newEl, true);
      return true;
    }
    return false;
  }

  function tryLiveInlineTransform() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3 || !editorEl?.contains(node)) return false;
    if (node.parentElement?.closest("pre, code")) return false;
    const pos = sel.anchorOffset;
    const before = node.nodeValue.slice(0, pos);
    const after = node.nodeValue.slice(pos);

    // Inline math $expr$
    const mm = before.match(/(.*?)\$([^$\n]+)\$$/);
    if (mm && mm[2].trim()) {
      const prefix = mm[1], tex = mm[2].trim();
      const span = document.createElement("span");
      span.className = "ed-math";
      span.contentEditable = "false";
      span.dataset.tex = tex;
      span.title = "点击编辑公式";
      span.innerHTML = renderKatexStr(tex, false);
      const afterNode = document.createTextNode(after || "\u200B");
      const parent = node.parentNode;
      if (prefix) parent.insertBefore(document.createTextNode(prefix), node);
      parent.insertBefore(span, node);
      parent.insertBefore(afterNode, node);
      parent.removeChild(node);
      const r = document.createRange();
      r.setStart(afterNode, after ? 0 : 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    // Inline bold **text**
    const mb = before.match(/(.*?)\*\*([^*\n]+)\*\*$/);
    if (mb && mb[2]) {
      const st = document.createElement("strong");
      st.textContent = mb[2];
      const afterNode = document.createTextNode(after || "\u200B");
      const parent = node.parentNode;
      if (mb[1]) parent.insertBefore(document.createTextNode(mb[1]), node);
      parent.insertBefore(st, node);
      parent.insertBefore(afterNode, node);
      parent.removeChild(node);
      const r = document.createRange();
      r.setStart(afterNode, after ? 0 : 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    // Inline code `code`
    const mc = before.match(/(.*?)`([^`\n]+)`$/);
    if (mc && mc[2]) {
      const cd = document.createElement("code");
      cd.textContent = mc[2];
      const afterNode = document.createTextNode(after || "\u200B");
      const parent = node.parentNode;
      if (mc[1]) parent.insertBefore(document.createTextNode(mc[1]), node);
      parent.insertBefore(cd, node);
      parent.insertBefore(afterNode, node);
      parent.removeChild(node);
      const r = document.createRange();
      r.setStart(afterNode, after ? 0 : 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    return false;
  }

  function renderRichEditor() {
    if (!editorEl || !writable || rawMode) return;
    editorEl.innerHTML = mdToEditableHtml(curContent);
    upgradeMathIn(editorEl);
  }

  function renderReadOnlyDOM() {
    if (IS_CANVAS || !roBodyEl) return;
    if (roTitleEl) roTitleEl.textContent = curTitle || "无标题备忘录";
    document.title = (curTitle || "备忘录") + " · NovaNAS 备忘录";
    roBodyEl.innerHTML = mdToEditableHtml(curContent);
    upgradeMathIn(roBodyEl);
  }

  function syncModeLayout() {
    if (IS_CANVAS) return;
    if (brandEl) {
      brandEl.textContent = writable ? "协作编辑" : "只读";
      brandEl.className = writable ? "perm-tag is-w" : "perm-tag";
    }
    if (editBar) editBar.classList.toggle("hidden", !writable);
    if (liveWrap) liveWrap.classList.toggle("hidden", !writable);
    const roHeader = document.getElementById("sh-ro-header");
    if (roHeader) roHeader.classList.toggle("hidden", writable);
    if (roBodyEl) roBodyEl.classList.toggle("hidden", writable);
    if (writable) {
      if (titleInp && document.activeElement !== titleInp) titleInp.value = curTitle;
      if (editorEl) editorEl.classList.toggle("hidden", rawMode);
      if (rawWrap) rawWrap.classList.toggle("hidden", !rawMode);
      if (rawBtn) rawBtn.textContent = rawMode ? "富文本" : "源码";
      if (rawMode) {
        if (contentInp) contentInp.value = curContent;
      } else {
        renderRichEditor();
      }
    } else {
      renderReadOnlyDOM();
    }
  }

  async function saveNow() {
    if (!writable) return;
    clearTimeout(timer);
    if (!rawMode && editorEl) curContent = domToMarkdown(editorEl);
    if (statusEl) statusEl.textContent = "同步中...";
    try {
      const r = await fetch(SAVE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: titleInp ? titleInp.value : curTitle, content: curContent, client_id: MY_CID })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || ("HTTP " + r.status));
      if (titleInp) curTitle = titleInp.value;
      if (d.rev) curRev = d.rev;
      if (statusEl) {
        const now = new Date();
        statusEl.textContent = "已同步 " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
      }
    } catch (e) {
      if (statusEl) statusEl.textContent = "同步失败：" + (e.message || e);
    }
  }

  function scheduleSave() {
    if (!writable) return;
    if (statusEl) statusEl.textContent = "编辑中...";
    clearTimeout(timer);
    timer = setTimeout(saveNow, 280);
  }

  function applyRemoteUpdate(ev) {
    if (composing) { pendingRemote = ev; return; }
    if (ev.rev && ev.rev < curRev) return;
    if (ev.rev) curRev = ev.rev;
    if (typeof ev.title === "string") {
      curTitle = ev.title;
      if (titleInp && document.activeElement !== titleInp) titleInp.value = curTitle;
    }
    if (typeof ev.content === "string" && ev.content !== curContent) {
      curContent = ev.content;
      if (contentInp && document.activeElement !== contentInp) contentInp.value = curContent;
      if (writable) {
        if (!rawMode) renderRichEditor();
        else if (contentInp) contentInp.value = curContent;
      } else {
        renderReadOnlyDOM();
      }
    }
    if (statusEl) {
      const now = new Date();
      statusEl.textContent = "对方已更新 " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    }
  }

  if (editorEl && !IS_CANVAS) {
    editorEl.addEventListener("compositionstart", () => { composing = true; });
    editorEl.addEventListener("compositionend", () => {
      composing = false;
      tryLiveBlockTransform();
      curContent = domToMarkdown(editorEl);
      scheduleSave();
      if (pendingRemote) { const ev = pendingRemote; pendingRemote = null; applyRemoteUpdate(ev); }
    });

    editorEl.addEventListener("input", () => {
      if (composing) return;
      tryLiveBlockTransform();
      tryLiveInlineTransform();
      if (!editorEl.firstChild) editorEl.innerHTML = "<p><br></p>";
      curContent = domToMarkdown(editorEl);
      scheduleSave();
    });

    // Click checkbox or math formula
    editorEl.addEventListener("click", (e) => {
      const cb = e.target.closest(".ed-cb");
      if (cb) {
        const row = cb.closest(".ed-todo");
        if (row) row.classList.toggle("done", cb.checked);
        curContent = domToMarkdown(editorEl);
        saveNow();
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
          mathEl.innerHTML = renderKatexStr(clean, disp);
        }
        curContent = domToMarkdown(editorEl);
        saveNow();
      }
    });

    // Smart Markdown Paste (supports pasting full Luogu/Notion/GitHub Markdown directly!)
    editorEl.addEventListener("paste", (e) => {
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      const sel = window.getSelection();
      const inPre = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest("pre");
      if (inPre) {
        e.preventDefault();
        document.execCommand("insertText", false, text);
        curContent = domToMarkdown(editorEl);
        scheduleSave();
        return;
      }
      const looksLikeMd = /\n/.test(text) || /^#{1,3}\s|```|\$[^$\n]+\$|\[[^\]]+\]\(https?:\/\/|\*\*[^*]+\*\*/.test(text);
      if (!looksLikeMd) return;
      e.preventDefault();
      const html = mdToEditableHtml(text);
      const blk = getCurrentBlock();
      // If pasting into an empty paragraph, replace that paragraph cleanly with parsed blocks
      if (blk && (blk.tagName === "P" || blk.tagName === "DIV") && !blk.textContent.trim() && !blk.querySelector("img,.ed-math")) {
        const tpl = document.createElement("template");
        tpl.innerHTML = html;
        const lastInserted = tpl.content.lastElementChild;
        blk.replaceWith(tpl.content);
        if (lastInserted) setCaretAt(lastInserted, true);
      } else {
        document.execCommand("insertHTML", false, html);
      }
      upgradeMathIn(editorEl);
      curContent = domToMarkdown(editorEl);
      scheduleSave();
    });

    editorEl.addEventListener("keydown", (e) => {
      if (composing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveNow(); return; }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const blk = getCurrentBlock();

      // Inside <pre> code block: Enter inserts newline; Shift+Enter exits code block
      const pre = blk && blk.tagName === "PRE" ? blk : (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest("pre");
      if (pre && e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) {
          const p = document.createElement("p");
          p.innerHTML = "<br>";
          pre.after(p);
          setCaretAt(p, false);
        } else {
          document.execCommand("insertText", false, "\n");
        }
        curContent = domToMarkdown(editorEl);
        scheduleSave();
        return;
      }

      // Fenced code block trigger ```lang + Enter, or --- + Enter
      if (e.key === "Enter" && !e.shiftKey && blk && (blk.tagName === "P" || blk.tagName === "DIV")) {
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
          setCaretAt(cd, false);
          curContent = domToMarkdown(editorEl);
          scheduleSave();
          return;
        }
        if (/^([-*_]){3,}$/.test(raw)) {
          e.preventDefault();
          const hr = document.createElement("hr");
          const p = document.createElement("p");
          p.innerHTML = "<br>";
          blk.replaceWith(hr);
          hr.after(p);
          setCaretAt(p, false);
          curContent = domToMarkdown(editorEl);
          scheduleSave();
          return;
        }
      }

      // Backspace at start of H1/H2/H3/Blockquote converts back to normal paragraph
      if (e.key === "Backspace" && sel.isCollapsed && blk && ["H1","H2","H3","BLOCKQUOTE"].includes(blk.tagName)) {
        const r = sel.getRangeAt(0).cloneRange();
        r.selectNodeContents(blk);
        r.setEnd(sel.anchorNode, sel.anchorOffset);
        if (r.toString().length === 0) {
          e.preventDefault();
          const p = document.createElement("p");
          p.innerHTML = blk.innerHTML || "<br>";
          blk.replaceWith(p);
          setCaretAt(p, false);
          curContent = domToMarkdown(editorEl);
          scheduleSave();
        }
      }
    });
  }

  titleInp?.addEventListener("input", () => { curTitle = titleInp.value; scheduleSave(); });
  contentInp?.addEventListener("input", () => { curContent = contentInp.value; scheduleSave(); });
  rawBtn?.addEventListener("click", () => {
    if (!rawMode && editorEl) curContent = domToMarkdown(editorEl);
    rawMode = !rawMode;
    syncModeLayout();
  });
  saveBtn?.addEventListener("click", saveNow);

  syncModeLayout();
  window.addEventListener("load", () => {
    if (writable && !rawMode) upgradeMathIn(editorEl);
    else if (!writable) upgradeMathIn(roBodyEl);
  });

  // Live SSE real-time sync stream (works for BOTH read-only & writable!)
  try {
    const es = new EventSource(STREAM_URL);
    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data);
        if (onlineEl && typeof ev.online === "number") {
          onlineEl.innerHTML = '<span class="live-dot"></span>' + ev.online;
          onlineEl.title = ev.online + " 人正在查看/协作";
        }
        if (ev.type === "revoked") {
          es.close();
          if (statusEl) statusEl.textContent = "作者已撤销该分享链接";
          writable = false;
          syncModeLayout();
          return;
        }
        if (ev.type === "perm") {
          writable = !!ev.share_writable && !IS_CANVAS;
          syncModeLayout();
          return;
        }
        if (ev.type === "update") {
          if (ev.client_id && ev.client_id === MY_CID) return;
          if (IS_CANVAS) { location.reload(); return; }
          applyRemoteUpdate(ev);
        }
      } catch (_) {}
    };
  } catch (_) {}
})();
