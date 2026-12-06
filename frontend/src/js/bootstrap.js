
  (async () => {
    try {
      const st = await api("/api/auth/status");
      setupNetSwitch(st);
      if (st.authenticated) showApp();
      else showLogin();
    } catch { showLogin(); }
  })();
