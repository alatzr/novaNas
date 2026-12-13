  function showHomeResume() {
    const link = $('#home-resume-game');
    if (!link) return;
    link.classList.add('hidden');
    try {
      const data = JSON.parse(localStorage.getItem('nova-resume-game'));
      if (!data?.id || !data.path) return;
      link.href = '/play?' + new URLSearchParams({...data,autoload:'latest'});
      link.textContent = '▶ 继续 · ' + data.name;
      link.classList.remove('hidden');
    } catch {}
  }
  showHomeResume();
  window.addEventListener('pageshow',showHomeResume);
  // Expose clean internal bridge for lazy-loaded page chunks
  window.__novanasBridge = {
    helpers: {
      $,
      $$,
      state,
      api,
      toast,
      fmtBytes,
      uploadFileChunked,
      fmtTime,
      fmtShortDate,
      fmtUptime,
      fmtAudioTime,
      escapeHtml,
      esc,
      copyText,
      loadResource,
      loadHls,
      watchMediaQueue,
      renderSimpleMd,
      syncNavGuard,
      switchPage,
      resetFloatingModalPos,
      initFloatingModalDrag,
      closeStorageModal,
    },
    chunks: loadedChunks,
    loadChunk: loadPageChunk,
    registerChunk(name, exportsObj) {
      loadedChunks[name] = exportsObj || {};
      return loadedChunks[name];
    },
  };

  (async () => {
    try {
      const st = await api("/api/auth/status");
      setupNetSwitch(st);
      if (st.authenticated) showApp();
      else showLogin();
    } catch { showLogin(); }
  })();
