  // ================= 3. yt-dlp Online Media Downloader =================
  let ytdlpTimer = null;
  async function loadYtdlpTasks() {
    const box = $("#ytdlp-list");
    if (!box) return;
    try {
      const data = await api("/api/ytdlp/tasks");
      const badge = $("#ytdlp-cookie-badge");
      if (badge && data.cookies) {
        badge.textContent = data.cookies.has_cookies ? `已配置 (${data.cookies.count} 条)` : "未配置";
      }
      const tasks = data.tasks || [];
      if (!tasks.length) {
        box.innerHTML = `<div class="muted-text">暂无下载任务，在上方粘贴链接即可开始后台下载</div>`;
        clearInterval(ytdlpTimer); ytdlpTimer = null;
        return;
      }
      box.innerHTML = tasks.map((t) => {
        const badge = t.status === "done" ? "✅ 已完成" : t.status === "failed" ? "❌ 失败" : "⏳ 下载中";
        return `
          <div class="ai-item-card">
            <div class="ai-item-head">
              <span class="ai-item-title">${escapeHtml(t.title || t.url)}</span>
              <span class="note-ttl">${badge} · ${t.mode === "audio" ? "MP3" : "MP4"}</span>
            </div>
            <div class="ai-item-sub">${escapeHtml(t.progress || "")}${t.error ? `\n错误：${escapeHtml(t.error)}` : ""}</div>
          </div>
        `;
      }).join("");
      const running = tasks.some((t) => t.status === "running");
      if (running && !ytdlpTimer) {
        ytdlpTimer = setInterval(() => {
          if (document.hidden || state.activePage !== "ytdlp") return;
          loadYtdlpTasks();
        }, 2500);
      } else if (!running && ytdlpTimer) { clearInterval(ytdlpTimer); ytdlpTimer = null; }
    } catch {}
  }
  $("#btn-ytdlp-refresh")?.addEventListener("click", loadYtdlpTasks);
  $("#btn-ytdlp-save-cookies")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/ytdlp/cookies", {
        method: "POST",
        body: JSON.stringify({ cookies: $("#ytdlp-cookies-input").value }),
      });
      toast(res.cookies?.has_cookies ? `已保存 ${res.cookies.count} 条 Cookies` : "已清空 Cookies");
      loadYtdlpTasks();
    } catch (ex) { toast(ex.message); }
  });
  $("#btn-ytdlp-clear-cookies")?.addEventListener("click", async () => {
    $("#ytdlp-cookies-input").value = "";
    await api("/api/ytdlp/cookies", { method: "POST", body: JSON.stringify({ cookies: "" }) });
    toast("已清空 Cookies");
    loadYtdlpTasks();
  });
  $("#ytdlp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = ($("#ytdlp-url")?.value || "").trim();
    if (!url) return;
    try {
      await api("/api/ytdlp/download", {
        method: "POST",
        body: JSON.stringify({
          url,
          mode: $("#ytdlp-mode")?.value || "video",
          use_proxy: !!$("#ytdlp-proxy")?.checked,
        }),
      });
      $("#ytdlp-url").value = "";
      toast("已加入 yt-dlp 后台下载队列");
      loadYtdlpTasks();
    } catch (ex) { toast(ex.message); }
  });
