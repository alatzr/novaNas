  // Expose clean internal bridge for lazy-loaded page chunks
  window.__novanasBridge = {
    helpers: {
      $,
      $$,
      state,
      api,
      toast,
      fmtBytes,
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
