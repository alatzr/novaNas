  // ---- 网易云音乐 VIP 接入逻辑 ----
  function stopNcmQrPoll() {
    if (ncmQrTimer) { clearInterval(ncmQrTimer); ncmQrTimer = null; }
  }

  async function startNcmQrLogin() {
    stopNcmQrPoll();
    const box = $("#ncm-qr-box");
    const img = $("#ncm-qr-img");
    const stEl = $("#ncm-qr-status");
    if (box) box.classList.remove("hidden");
    if (stEl) stEl.textContent = "正在生成登录二维码...";
    try {
      const q = await api("/api/ncm/qr/create");
      ncmQrKey = q.key;
      if (img) img.src = q.qrimg;
      if (stEl) stEl.textContent = "请用手机「网易云音乐 App」扫描二维码...";
      ncmQrTimer = setInterval(async () => {
        try {
          const chk = await api(`/api/ncm/qr/check?key=${encodeURIComponent(ncmQrKey)}&t=${Date.now()}`, { cache: "no-store" });
          if (chk.code === 800) {
            if (stEl) stEl.textContent = "二维码已过期，请点击「刷新二维码」";
            stopNcmQrPoll();
          } else if (chk.code === 801) {
            if (stEl) stEl.textContent = "等待扫码...";
          } else if (chk.code === 802) {
            if (stEl) stEl.textContent = "✅ 已扫码，请在手机上点击「确认登录」...";
          } else if (chk.code === 803) {
            stopNcmQrPoll();
            if (box) box.classList.add("hidden");
            toast("网易云 VIP 账号登录成功！");
            loadNcmStatus(true);
          }
        } catch (_) {}
      }, 2500);
    } catch (err) {
      if (stEl) stEl.textContent = "生成二维码失败：" + (err.message || "");
    }
  }

  async function renderUnifiedShelf(ncmPlaylists = []) {
    const shelf = $("#ym-playlist-shelf");
    const wrap = $("#ym-shelf-wrap");
    if (!shelf || !wrap) return;
    wrap.classList.remove("hidden");
    const todayDay = new Date().getDate();
    const localCard = `
      <div class="ym-pl-card ${musicState.activePl === "local" ? "active" : ""}" data-pl-id="local">
        <div class="ym-pl-thumb ym-pl-local">
          <div>📁</div>
          <span>本地音乐</span>
        </div>
        <div class="ym-pl-name">本地音乐</div>
      </div>
    `;
    const dailyCard = musicState.ncmLoggedIn ? `
      <div class="ym-pl-card ${musicState.activePl === "daily" ? "active" : ""}" data-pl-id="daily">
        <div class="ym-pl-thumb ym-pl-daily">
          <div>${todayDay}</div>
          <span>每日推荐</span>
        </div>
        <div class="ym-pl-name">✨ 每日推荐</div>
      </div>
    ` : "";
    const plCards = ncmPlaylists.map((p) => `
      <div class="ym-pl-card ${musicState.activePl === p.id ? "active" : ""}" data-pl-id="${escapeHtml(p.id)}" data-pl-name="${escapeHtml(p.name)}">
        <div class="ym-pl-thumb">
          ${p.cover ? `<img src="${escapeHtml(p.cover)}" alt="" loading="lazy" />` : "🎵"}
          <span class="ym-pl-cnt">${p.count}首</span>
        </div>
        <div class="ym-pl-name">${escapeHtml(p.name)}</div>
      </div>
    `).join("");

    shelf.innerHTML = localCard + dailyCard + plCards;

    shelf.querySelectorAll(".ym-pl-card").forEach((card) => {
      card.addEventListener("click", async () => {
        const pid = card.dataset.plId;
        musicState.activePl = pid;
        shelf.querySelectorAll(".ym-pl-card").forEach((c) => c.classList.toggle("active", c.dataset.plId === pid));
        if (pid === "local") {
          await loadLocalPlaylist();
        } else if (pid === "daily") {
          await loadNcmDaily();
        } else {
          $("#btn-music-upload")?.classList.add("hidden");
          if ($("#ym-list-title")) $("#ym-list-title").textContent = card.dataset.plName || "歌单";
          const box = $("#music-list");
          if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">正在加载歌单...</div>`;
          const seq = ++ncmListSeq;
          try {
            const r = await api(`/api/ncm/playlist?id=${encodeURIComponent(pid)}`);
            if (seq !== ncmListSeq) return;
            if (musicState.viewTracks) musicState.viewTracks = r.tracks || [];
            else musicState.tracks = r.tracks || [];
            renderMusicList();
          } catch (err) { if (seq === ncmListSeq) toast(err.message || "加载歌单失败"); }
        }
      });
    });
  }

  async function loadNcmPlaylists() {
    try {
      const d = await api("/api/ncm/playlists");
      await renderUnifiedShelf(d.playlists || []);
    } catch (_) {
      await renderUnifiedShelf([]);
    }
  }

  let ncmListSeq = 0;
  async function loadNcmDaily() {
    const seq = ++ncmListSeq;
    musicState.activePl = "daily";
    $("#btn-music-upload")?.classList.add("hidden");
    if ($("#ym-list-title")) $("#ym-list-title").textContent = "✨ 每日推荐";
    const box = $("#music-list");
    if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">正在加载网易云每日推荐...</div>`;
    try {
      const d = await api("/api/ncm/daily");
      if (seq !== ncmListSeq) return;
      if (musicState.viewTracks) musicState.viewTracks = d.tracks || [];
      else musicState.tracks = d.tracks || [];
      renderMusicList();
    } catch (err) {
      if (seq !== ncmListSeq) return;
      if (box) box.innerHTML = `<div class="muted-text" style="padding:24px;text-align:center;">${escapeHtml(err.message || "加载失败")}</div>`;
    }
  }

  async function loadNcmStatus(autoLoadTracks = false) {
    const box = $("#ncm-account-box");
    if (!box) return;
    try {
      const st = await api("/api/ncm/status");
      musicState.ncmLoggedIn = !!(st.service_up && st.logged_in);
      if (!st.service_up) {
        box.innerHTML = `<span class="lt-pill lt-pill-warn">离线</span>`;
        await renderUnifiedShelf([]);
        if (autoLoadTracks && !musicState.tracks.length) await loadLocalPlaylist();
        return;
      }
      if (st.logged_in) {
        box.innerHTML = `
          <div class="ym-user-chip">
            ${st.avatar ? `<img src="${escapeHtml(st.avatar)}" alt="" />` : ""}
            <span>${escapeHtml(st.nickname)}</span>
          </div>
          <button id="btn-ncm-logout" class="ym-pill-btn ym-pill-ghost" style="height:28px;padding:0 9px;font-size:11.5px;">退出</button>
        `;
        $("#btn-ncm-logout")?.addEventListener("click", async () => {
          await api("/api/ncm/cookie", { method: "POST", body: JSON.stringify({ cookie: "" }) });
          toast("已退出网易云账号");
          musicState.ncmLoggedIn = false;
          musicState.activePl = "local";
          loadNcmStatus(true);
        });
        if (!musicState.activePl) musicState.activePl = "daily";
        const tasks = [
          loadNcmPlaylists(),
          api("/api/ncm/likelist").then((ll) => {
            ncmLikedSet.clear();
            (ll.ids || []).forEach((id) => ncmLikedSet.add(String(id)));
            syncStageLikeBtn();
            renderMusicList();
          }).catch(() => {}),
        ];
        if (autoLoadTracks && !(musicState.viewTracks || musicState.tracks || []).length) {
          tasks.push(musicState.activePl === "local" ? loadLocalPlaylist() : loadNcmDaily());
        }
        await Promise.allSettled(tasks);
      } else {
        box.innerHTML = `
          <button id="btn-ncm-qr-open" class="ym-pill-btn ym-pill-accent" style="height:30px;padding:0 11px;font-size:12px;">扫码登录</button>
        `;
        $("#btn-ncm-qr-open")?.addEventListener("click", startNcmQrLogin);
        musicState.activePl = "local";
        await renderUnifiedShelf([]);
        if (autoLoadTracks) await loadLocalPlaylist();
      }
    } catch (err) {
      box.innerHTML = `<span class="lt-pill lt-pill-warn">离线</span>`;
      await renderUnifiedShelf([]);
      if (autoLoadTracks && !musicState.tracks.length) await loadLocalPlaylist();
    }
  }

  $$("#music-source-tabs .ym-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.msrc;
      musicState.mode = m;
      $$("#music-source-tabs .ym-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.msrc === m));
      $("#ncm-bar")?.classList.toggle("hidden", m !== "netease");
      $("#music-local-tools")?.classList.toggle("hidden", m !== "local");
      $("#ym-shelf-wrap")?.classList.toggle("hidden", m !== "netease");
      if (m !== "netease") stopNcmQrPoll();
      loadMusic();
    });
  });
  $("#btn-ncm-qr-refresh")?.addEventListener("click", startNcmQrLogin);
  $("#btn-ncm-qr-cancel")?.addEventListener("click", () => {
    stopNcmQrPoll();
    $("#ncm-qr-box")?.classList.add("hidden");
  });
  $("#ym-playlist-shelf")?.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      $("#ym-playlist-shelf").scrollLeft += e.deltaY;
    }
  }, { passive: false });
  $("#btn-music-upload")?.addEventListener("click", () => $("#music-upload-input")?.click());
  $("#music-upload-input")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    e.target.value = "";
    let failed = 0;
    for (const f of files) {
      try {
        const res = await fetch(`/api/files/upload?dir=/Music&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        failed++;
        toast(`${f.name} 上传失败：${err.message}`);
      }
    }
    toast(failed ? `音乐上传成功 ${files.length - failed} 个，失败 ${failed} 个` : "音乐上传完成");
    loadMusic();
  });
