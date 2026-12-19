  const resourceLoads = new Map();
  function loadResource(url, stylesheet = false) {
    if (resourceLoads.has(url)) return resourceLoads.get(url);
    const pending = new Promise((resolve, reject) => {
      const el = document.createElement(stylesheet ? "link" : "script");
      if (stylesheet) {
        el.rel = "stylesheet";
        el.href = url;
      } else {
        el.src = url;
      }
      el.onload = resolve;
      el.onerror = () => {
        resourceLoads.delete(url);
        el.remove();
        reject(new Error("资源加载失败"));
      };
      document.head.appendChild(el);
    });
    resourceLoads.set(url, pending);
    return pending;
  }

  async function loadHls() {
    if (!window.Hls) {
      try { await loadResource("/hls.min.js?v=484054e8cd03"); } catch {}
    }
  }

  function watchMediaQueue(anchor, isPending) {
    const label = document.createElement("span");
    label.className = "muted-text";
    label.setAttribute("role", "status");
    anchor.after(label);
    let timer;
    let stopped = false;
    function stop() {
      stopped = true;
      clearTimeout(timer);
      label.remove();
    }
    async function poll() {
      if (!isPending()) return stop();
      try {
        const { waiting } = await api("/api/media/jobs");
        if (!stopped) label.textContent = waiting ? `媒体排队中 · ${waiting} 个任务等待` : "";
      } catch {}
      if (!stopped) timer = setTimeout(poll, 1500);
    }
    timer = setTimeout(poll, 700);
    return stop;
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      ...opts,
    });
    if (res.status === 401 && url !== "/api/login") {
      showLogin();
      throw new Error("Unauthorized");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function showLogin() {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    if (typeof stopSystemSse === "function") stopSystemSse();
    if (typeof stopNotesLive === "function") stopNotesLive();
    if (typeof closeMemoStream === "function") closeMemoStream();
    $("#app-view").classList.add("hidden");
    $("#login-view").classList.remove("hidden");
    setTimeout(() => $("#login-password").focus(), 50);
  }
