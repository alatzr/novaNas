  // =========================================================================
  // NovaNAS 家庭监控 v3 (硬件 H.264 fMP4 MSE 24FPS 低延迟流 + 数码变焦 + 双向语音)
  // =========================================================================

  // Precomputed G.711 u-law -> Float32 lookup table
  const _ULAW_LUT = (() => {
    const t = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      let u = ~i & 0xff;
      const sign = u & 0x80;
      const exp = (u >> 4) & 0x07;
      const man = u & 0x0f;
      let sample = ((man << 3) + 0x84) << exp;
      sample -= 0x84;
      if (sign) sample = -sample;
      t[i] = sample / 32768.0;
    }
    return t;
  })();

  // Fast ITU-T G.711 u-law encoder (Float32 [-1, 1] -> uint8)
  const _ULAW_SEG_END = [0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff, 0x3fff, 0x7fff];
  function _floatToUlawByte(f) {
    let s = Math.max(-1, Math.min(1, f));
    let sample = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    let sign = 0;
    if (sample < 0) {
      sample = -sample;
      sign = 0x80;
    }
    if (sample > 32635) sample = 32635;
    sample += 0x84;
    let seg = 0;
    while (seg < 8 && sample > _ULAW_SEG_END[seg]) seg++;
    if (seg >= 8) return (0x7f ^ sign) & 0xff;
    return (~((seg << 4) | ((sample >> (seg + 3)) & 0x0f) | sign)) & 0xff;
  }

  const camState = {
    watching: false,
    pausedByHidden: false,
    sleptByIdle: false,
    videoGen: 0,
    videoAbort: null,
    mediaSource: null,
    sourceBuffer: null,
    mediaUrl: "",
    sbQueue: [],
    lastChunkTs: 0,
    lastVideoTime: 0,
    lastAdvanceTs: 0,

    // Client telemetry
    rxBytes: 0,
    rxStatTs: 0,
    rxKbps: 0,
    prevDecodedFrames: 0,
    rxFps: 0,

    // Digital zoom & pan
    zoom: 1,
    panX: 0,
    panY: 0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginX: 0,
    dragOriginY: 0,

    // Full-duplex audio WebSocket
    audioWs: null,
    audioWsReady: false,
    audioWsFails: 0,
    audioWsRetryTimer: null,
    audioWsPingTimer: null,
    audioRttMs: 0,

    // Real-time audio listen (pull-based adaptive jitter ring buffer)
    audioOn: false,
    audioAbort: null,
    audioGen: 0,
    audioCtx: null,
    audioGain: null,
    audioPlayerNode: null,
    audioWorkletLoaded: false,
    audioRing: null,
    audioVol: 1.0,

    // Two-way voice talkback (AudioWorklet u-law -> binary WS)
    talking: false,
    talkStream: null,
    talkCtx: null,
    talkProc: null,
    talkQueue: [],
    talkSending: false,
    talkUlawBuf: [],
    talkUlawLen: 0,
    talkSilentGain: null,

    // Lifecycle & UI
    pollTimer: null,
    watchdogTimer: null,
    lastActivityTs: Date.now(),
    mediaTab: "snapshots",
    media: { alerts: [], snapshots: [], recordings: [] },
    status: null,
  };

  function _fmtRecTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec || 0)));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function _touchCamActivity() {
    camState.lastActivityTs = Date.now();
  }

  function _isSecureForMic() {
    return Boolean(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  function _getMseCtor() {
    return window.MediaSource || window.ManagedMediaSource || null;
  }

  function _updateTalkHint() {
    const lbl = $("#cam-talk-lbl");
    const hint = $("#cam-talk-hint");
    const canMic = _isSecureForMic();
    if (lbl) lbl.textContent = camState.talking ? "结束" : (canMic ? "对讲" : "喊话");
    if (hint) {
      if (camState.talking) {
        const rttTxt = camState.audioRttMs > 0 ? ` · 往返 ${camState.audioRttMs}ms` : "";
        hint.textContent = camState.audioWsReady
          ? `实时低延迟对讲通道已连接（G.711 μ-law）${rttTxt}`
          : "正在建立低延迟对讲通道…";
      } else {
        hint.textContent = canMic
          ? "安全连接：支持低延迟实时语音对讲与文字喊话"
          : "HTTP 连接：可用文字喊话，请用 HTTPS 打开 NovaNAS 后再开麦";
      }
    }
  }

  function _applyZoomTransform() {
    const vid = $("#cam-live-video");
    const vp = $("#cam-viewport");
    const zBtn = $("#btn-cam-zoom");
    const rot = Number(camState.status?.config?.rotation ?? 90);
    if (vid) {
      let fitScale = 1;
      if ((rot === 90 || rot === 270) && vp && vp.clientWidth > 0 && vp.clientHeight > 0) {
        const vw = vid.videoWidth || 640;
        const vh = vid.videoHeight || 480;
        const cw = vp.clientWidth;
        const ch = vp.clientHeight;
        // Displayed box of unrotated object-fit:contain video inside (cw, ch):
        const s0 = Math.min(cw / vw, ch / vh);
        const dispW = vw * s0;
        const dispH = vh * s0;
        // After 90/270 deg rotation, displayed W becomes height & H becomes width -> scale to fit (cw, ch)
        fitScale = Math.min(ch / Math.max(1, dispW), cw / Math.max(1, dispH));
        if (!Number.isFinite(fitScale) || fitScale < 0.5 || fitScale > 2.5) fitScale = 1;
      }
      const totalScale = fitScale * camState.zoom;
      if (camState.zoom <= 1) {
        camState.panX = 0;
        camState.panY = 0;
        vid.style.transform = rot ? `scale(${totalScale.toFixed(3)}) rotate(${rot}deg)` : "";
      } else {
        const maxPan = (camState.zoom - 1) * 42;
        camState.panX = Math.max(-maxPan, Math.min(maxPan, camState.panX));
        camState.panY = Math.max(-maxPan, Math.min(maxPan, camState.panY));
        vid.style.transform = `translate(${camState.panX}%, ${camState.panY}%) scale(${totalScale.toFixed(3)}) rotate(${rot}deg)`;
      }
    }
    if (zBtn) {
      zBtn.textContent = `${camState.zoom}×`;
      zBtn.classList.toggle("hidden", !camState.watching);
    }
  }

  function _cycleZoom() {
    _touchCamActivity();
    if (!camState.watching) return;
    camState.zoom = camState.zoom === 1 ? 2 : (camState.zoom === 2 ? 3 : 1);
    camState.panX = 0;
    camState.panY = 0;
    _applyZoomTransform();
  }

  function _renderBattery(batt, thermalThrottled) {
    const pill = $("#cam-batt-pill");
    const txt = $("#cam-batt-text");
    const pMeta = $("#cam-power-meta");
    if (!batt || !batt.available) {
      pill?.classList.add("hidden");
      return;
    }
    const lvl = batt.level != null ? `${batt.level}%` : "--%";
    const tmpShort = batt.temp_c != null ? `${Math.round(batt.temp_c)}°` : "";
    const tmpFull = batt.temp_c != null ? `${batt.temp_c.toFixed(1)}°C` : "";
    const chg = batt.charging ? "⚡" : "";
    const cur = batt.current_ma != null ? ` · ${batt.current_ma > 0 ? "+" : ""}${batt.current_ma}mA` : "";

    if (pill && txt) {
      pill.classList.remove("hidden", "is-charging", "is-warm", "is-hot");
      txt.textContent = `${chg}${lvl}${tmpShort ? ` · ${tmpShort}` : ""}`;
      if (thermalThrottled || (batt.temp_c != null && batt.temp_c >= 43)) pill.classList.add("is-hot");
      else if (batt.temp_c != null && batt.temp_c >= 39) pill.classList.add("is-warm");
      else if (batt.charging) pill.classList.add("is-charging");
    }
    if (pMeta) {
      const th = thermalThrottled ? " · 高温省电保护中" : "";
      pMeta.textContent = `电量 ${lvl}${tmpFull ? ` · 温度 ${tmpFull}` : ""}${cur}${th}`;
    }
  }

  function _renderCameraStatus(st) {
    if (!st) return;
    camState.status = st;
    const cfg = st.config || {};
    _renderBattery(st.battery, Boolean(st.thermal_throttled));

    // Top status pill
    const pill = $("#cam-status-pill");
    const txt = $("#cam-status-text");
    if (pill && txt) {
      pill.classList.remove("is-idle", "is-live", "is-rec");
      if (st.recording) {
        pill.classList.add("is-rec");
        txt.textContent = `录像中 ${_fmtRecTime(st.recording_seconds)}`;
      } else if (camState.watching) {
        pill.classList.add("is-live");
        const fpsVal = Math.round(camState.rxFps > 0 ? camState.rxFps : (st.fps || 0));
        const bwVal = camState.rxKbps > 0 ? camState.rxKbps : Math.round(st.kbps || 0);
        txt.textContent = `${fpsVal} FPS · ${bwVal}K/s`;
      } else if (st.running) {
        pill.classList.add("is-live");
        txt.textContent = cfg.motion_enabled ? "移动侦测布防中" : "释放硬件中…";
      } else {
        pill.classList.add("is-idle");
        txt.textContent = camState.sleptByIdle ? "已省电休眠" : "待机省电";
      }
    }

    // Alert banner
    const banner = $("#cam-alert-banner");
    const alertText = $("#cam-alert-text");
    if (banner && alertText) {
      if (st.last_error) {
        alertText.textContent = st.last_error;
        banner.classList.remove("hidden");
      } else if (st.thermal_throttled) {
        alertText.textContent = "手机温度偏高或电量偏低，已自动切换至低温省电码率保护。";
        banner.classList.remove("hidden");
      } else {
        banner.classList.add("hidden");
      }
    }

    // HUD & Dock states
    const liveOn = camState.watching;
    const rot = Number(cfg.rotation != null ? cfg.rotation : 90);
    const isPort = rot === 90 || rot === 270;
    $("#cam-viewport")?.classList.toggle("is-portrait", isPort);
    _applyZoomTransform();
    $("#cam-live-badge")?.classList.toggle("hidden", !liveOn);
    $("#cam-osd-clock")?.classList.toggle("hidden", !liveOn);
    $("#btn-cam-zoom")?.classList.toggle("hidden", !liveOn);
    $("#cam-rec-badge")?.classList.toggle("hidden", !st.recording);
    $("#cam-talk-badge")?.classList.toggle("hidden", !(camState.talking || st.talk_active));
    if ($("#cam-rec-timer")) $("#cam-rec-timer").textContent = _fmtRecTime(st.recording_seconds);

    $("#cam-play-ico")?.classList.toggle("hidden", liveOn);
    $("#cam-pause-ico")?.classList.toggle("hidden", !liveOn);
    if ($("#cam-play-lbl")) $("#cam-play-lbl").textContent = liveOn ? "暂停" : "开启";

    $("#btn-cam-torch")?.classList.toggle("is-amber", Boolean(st.torch));
    $("#btn-cam-record")?.classList.toggle("is-recording", Boolean(st.recording));
    if ($("#cam-rec-btn-lbl")) $("#cam-rec-btn-lbl").textContent = st.recording ? "停止" : "录像";
    if ($("#cam-lens-lbl")) $("#cam-lens-lbl").textContent = cfg.camera_id === "1" ? "前置" : "后置";
    if ($("#cam-rot-lbl")) $("#cam-rot-lbl").textContent = `${rot}°`;

    const preset = cfg.preset || "smooth";
    $$("#cam-preset-seg .cam-preset-btn").forEach((b) => b.classList.toggle("active", b.dataset.cpreset === preset));

    // Settings
    const ecoBtn = $("#btn-cam-eco");
    if (ecoBtn) {
      ecoBtn.classList.toggle("active", Boolean(cfg.eco_mode));
      ecoBtn.textContent = cfg.eco_mode ? "低码率省电 · 开" : "低码率省电";
    }
    if ($("#cam-auto-sleep")) $("#cam-auto-sleep").value = String(cfg.auto_sleep_min != null ? cfg.auto_sleep_min : 10);
    if ($("#cam-mic-gain")) $("#cam-mic-gain").value = String(cfg.mic_gain || 220);
    const spkVol = cfg.speaker_volume != null ? cfg.speaker_volume : 10;
    const spkInp = $("#cam-spk-vol");
    if (spkInp && !spkInp.matches(":focus")) spkInp.value = String(spkVol);
    if ($("#cam-spk-vol-val")) $("#cam-spk-vol-val").textContent = `${spkVol}/15`;

    const armBtn = $("#btn-cam-motion");
    if (armBtn) {
      armBtn.classList.toggle("armed", Boolean(cfg.motion_enabled));
      armBtn.textContent = cfg.motion_enabled ? "已布防" : "未布防";
    }
    const sensInp = $("#cam-motion-sens");
    if (sensInp && !sensInp.matches(":focus")) sensInp.value = String(cfg.motion_sensitivity || 60);
    if ($("#cam-motion-sens-val")) $("#cam-motion-sens-val").textContent = String(cfg.motion_sensitivity || 60);
    const mScore = Number(st.motion_score || 0);
    if ($("#cam-motion-val")) $("#cam-motion-val").textContent = `${mScore.toFixed(1)}%`;
    if ($("#cam-meter-fill")) $("#cam-meter-fill").style.width = `${Math.min(100, mScore * 6)}%`;
    if ($("#cam-watermark")) $("#cam-watermark").checked = cfg.watermark !== false;

    const stor = st.storage || {};
    const cnts = stor.counts || {};
    if ($("#cam-cnt-alerts")) $("#cam-cnt-alerts").textContent = String(cnts.alerts || 0);
    if ($("#cam-cnt-snapshots")) $("#cam-cnt-snapshots").textContent = String(cnts.snapshots || 0);
    if ($("#cam-cnt-recordings")) $("#cam-cnt-recordings").textContent = String(cnts.recordings || 0);
    const totalMedia = (cnts.alerts || 0) + (cnts.snapshots || 0) + (cnts.recordings || 0);
    if ($("#cam-total-media-cnt")) $("#cam-total-media-cnt").textContent = String(totalMedia);
    if ($("#cam-storage-meta")) {
      $("#cam-storage-meta").textContent = `已用 ${fmtBytes(stor.total_bytes || 0)} / ${cfg.max_storage_mb || 1024} MB`;
    }
  }

  async function refreshCameraStatus() {
    try {
      const st = await api("/api/camera/status");
      _renderCameraStatus(st);
      return st;
    } catch (_) {
      return null;
    }
  }

  function _tickCamClock() {
    const el = $("#cam-osd-clock");
    if (!el || el.classList.contains("hidden")) return;
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    el.textContent = `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  }

  // =========================================================================
  // Ultra-Low-Latency Hardware H.264 fMP4 MSE Player (3 Mbps JD Cloud Native)
  // =========================================================================
  function _teardownMse() {
    if (camState.videoAbort) {
      try { camState.videoAbort.abort(); } catch (_) {}
      camState.videoAbort = null;
    }
    camState.sbQueue = [];
    camState.sourceBuffer = null;
    if (camState.mediaSource) {
      try {
        if (camState.mediaSource.readyState === "open") camState.mediaSource.endOfStream();
      } catch (_) {}
      camState.mediaSource = null;
    }
    if (camState.mediaUrl) {
      try { URL.revokeObjectURL(camState.mediaUrl); } catch (_) {}
      camState.mediaUrl = "";
    }
  }

  function _pumpSourceBuffer() {
    const sb = camState.sourceBuffer;
    const ms = camState.mediaSource;
    const vid = $("#cam-live-video");
    if (!sb || !ms || ms.readyState !== "open" || sb.updating) return;

    // Trim old buffered video (> 6s behind playhead) so memory stays tiny forever
    if (vid && sb.buffered && sb.buffered.length > 0) {
      const start = sb.buffered.start(0);
      const end = sb.buffered.end(sb.buffered.length - 1);
      const trimTo = Math.min(vid.currentTime - 3.5, end - 5.0);
      if (trimTo > start + 2.0) {
        try {
          sb.remove(start, trimTo);
          return;
        } catch (_) {}
      }
    }

    if (!camState.sbQueue.length) return;
    // Coalesce queued fragments into one appendBuffer call for minimal MSE overhead
    let payload;
    if (camState.sbQueue.length === 1) {
      payload = camState.sbQueue.shift();
    } else {
      let total = 0;
      for (const c of camState.sbQueue) total += c.byteLength;
      payload = new Uint8Array(total);
      let off = 0;
      for (const c of camState.sbQueue) {
        payload.set(c, off);
        off += c.byteLength;
      }
      camState.sbQueue = [];
    }
    try {
      sb.appendBuffer(payload);
    } catch (err) {
      // QuotaExceededError or decode hiccup -> clean MSE reset on next watchdog tick
      camState.sbQueue = [];
      if (camState.videoAbort) {
        try { camState.videoAbort.abort(); } catch (_) {}
      }
    }
  }

  function _openMseSession(vid, codecMime) {
    return new Promise((resolve, reject) => {
      const MSECtor = _getMseCtor();
      if (!MSECtor) return reject(new Error("浏览器不支持 MSE 硬解"));
      const ms = new MSECtor();
      const url = URL.createObjectURL(ms);
      camState.mediaSource = ms;
      camState.mediaUrl = url;
      camState.sbQueue = [];

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ms.removeEventListener("sourceopen", onOpen);
          reject(new Error("MSE sourceopen timeout"));
        }
      }, 5000);

      const onOpen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ms.removeEventListener("sourceopen", onOpen);
        try {
          const candidates = [
            codecMime,
            'video/mp4; codecs="avc1.42C01E"',
            'video/mp4; codecs="avc1.42E01F"',
            'video/mp4; codecs="avc1.42001E"',
            'video/mp4; codecs="avc1.4D401F"',
          ].filter(Boolean);
          const mime = candidates.find((m) => MSECtor.isTypeSupported(m)) || candidates[0];
          const sb = ms.addSourceBuffer(mime);
          try { sb.mode = "segments"; } catch (_) {}
          sb.addEventListener("updateend", () => _pumpSourceBuffer());
          sb.addEventListener("error", () => {
            if (camState.videoAbort) {
              try { camState.videoAbort.abort(); } catch (_) {}
            }
          });
          camState.sourceBuffer = sb;
          resolve({ ms, sb });
        } catch (err) {
          reject(err);
        }
      };

      // CRITICAL for iOS Safari ManagedMediaSource: disableRemotePlayback MUST be true BEFORE setting src!
      try { vid.disableRemotePlayback = true; } catch (_) {}
      vid.setAttribute("disableRemotePlayback", "");
      vid.setAttribute("playsinline", "");
      vid.setAttribute("webkit-playsinline", "");
      vid.muted = true;
      ms.addEventListener("sourceopen", onOpen);
      vid.src = url;
      vid.play().catch(() => {});
    });
  }

  async function _runH264MseLoop(gen) {
    const vid = $("#cam-live-video");
    if (!vid) return;
    let retryDelay = 150;

    while (camState.watching && camState.videoGen === gen) {
      _teardownMse();
      const ctrl = new AbortController();
      camState.videoAbort = ctrl;
      camState.lastChunkTs = Date.now();
      camState.lastAdvanceTs = Date.now();
      camState.lastVideoTime = 0;

      const reconnPill = $("#cam-reconn-pill");
      const reconnTxt = $("#cam-reconn-text");
      if (reconnPill && reconnTxt) {
        reconnTxt.textContent = retryDelay > 150 ? "网络波动，正在自动重连…" : "正在建立 H.264 实时流…";
        reconnPill.classList.remove("hidden");
      }

      try {
        const codecStr = camState.status?.codec || "avc1.42E01F";
        await _openMseSession(vid, `video/mp4; codecs="${codecStr}"`);
        if (!camState.watching || camState.videoGen !== gen) break;

        const resp = await fetch(`/api/camera/stream/fmp4?t=${Date.now()}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);

        retryDelay = 150;
        const reader = resp.body.getReader();
        while (camState.watching && camState.videoGen === gen) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;

          const now = Date.now();
          camState.lastChunkTs = now;
          camState.rxBytes += value.byteLength;
          if (!camState.rxStatTs) camState.rxStatTs = now;
          const dt = now - camState.rxStatTs;
          if (dt >= 1000) {
            camState.rxKbps = Math.round((camState.rxBytes / 1024) / (dt / 1000));
            camState.rxBytes = 0;
            camState.rxStatTs = now;
            if (typeof vid.getVideoPlaybackQuality === "function") {
              const totalDecoded = vid.getVideoPlaybackQuality().totalVideoFrames || 0;
              const df = Math.max(0, totalDecoded - camState.prevDecodedFrames);
              camState.prevDecodedFrames = totalDecoded;
              camState.rxFps = Math.round((df * 10000) / dt) / 10;
            }
            const stEl = $("#cam-status-text");
            if (stEl && !camState.status?.recording) {
              const fpsShow = Math.round(camState.rxFps > 0 ? camState.rxFps : (camState.status?.fps || 0));
              stEl.textContent = `${fpsShow} FPS · ${camState.rxKbps}K/s`;
            }
          }

          camState.sbQueue.push(value);
          _pumpSourceBuffer();
          if (vid.paused && vid.readyState >= 2) {
            vid.play().catch(() => {
              if (reconnPill && reconnTxt) {
                reconnTxt.textContent = "轻触画面开始播放";
                reconnPill.classList.remove("hidden");
              }
            });
          }
          if (vid.readyState >= 2 && !vid.paused) {
            reconnPill?.classList.add("hidden");
          }
        }
        try { reader.releaseLock(); } catch (_) {}
      } catch (_) {
        // Seamless reconnect below
      }

      if (!camState.watching || camState.videoGen !== gen) break;
      await new Promise((r) => setTimeout(r, retryDelay));
      retryDelay = Math.min(1800, retryDelay + 250);
    }
  }

  function startWatchingCamera() {
    if (document.hidden || state.activePage !== "camera") return;
    camState.sleptByIdle = false;
    camState.pausedByHidden = false;
    _touchCamActivity();
    if (camState.watching) return;

    if (!_getMseCtor()) {
      toast("当前浏览器版本过旧，不支持硬件 H.264 直播流，请升级浏览器");
      return;
    }

    camState.watching = true;
    camState.videoGen++;
    camState.rxBytes = 0;
    camState.rxStatTs = Date.now();
    camState.rxKbps = 0;
    camState.rxFps = 0;
    camState.prevDecodedFrames = 0;
    camState.zoom = 1;
    camState.panX = 0;
    camState.panY = 0;

    $("#cam-placeholder")?.classList.add("hidden");
    $("#cam-live-video")?.classList.remove("hidden");
    _applyZoomTransform();
    _tickCamClock();
    _runH264MseLoop(camState.videoGen);
    refreshCameraStatus();
  }

  function stopWatchingCamera(opts = {}) {
    ++micRequest;
    camState.watching = false;
    camState.videoGen++;
    _teardownMse();
    if (camState.audioOn) stopAudioListen();
    if (camState.talking) stopMicTalk();

    const vid = $("#cam-live-video");
    if (vid) {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
      vid.classList.add("hidden");
    }
    $("#cam-reconn-pill")?.classList.add("hidden");
    const ph = $("#cam-placeholder");
    if (ph) {
      ph.classList.remove("hidden");
      const t = $("#cam-ph-title");
      const s = $("#cam-ph-sub");
      if (opts.slept) {
        if (t) t.textContent = "已自动省电休眠（镜头硬件已关闭）";
        if (s) s.textContent = "轻触播放键即可 1 秒内无缝唤醒 24 FPS 实时画面";
      } else {
        if (t) t.textContent = "监控待机中（零耗电）";
        if (s) s.textContent = "轻触开启 24 FPS 硬件 H.264 实时画面 · 切后台 4 秒自动释放镜头";
      }
    }
    if (!opts.leaving && !document.hidden) refreshCameraStatus();
  }

  // =========================================================================
  // Live-Edge Latency Lock (<= 300ms) + Stall Watchdog + Auto-Sleep
  // =========================================================================
  function _startWatchdog() {
    clearInterval(camState.watchdogTimer);
    camState.watchdogTimer = setInterval(() => {
      if (state.activePage !== "camera") return;
      _tickCamClock();
      if (!camState.watching) return;

      const now = Date.now();
      const vid = $("#cam-live-video");

      // 1. Live-edge catch-up: keep latency locked under ~250ms forever!
      if (vid && vid.buffered && vid.buffered.length > 0) {
        const end = vid.buffered.end(vid.buffered.length - 1);
        const lag = end - vid.currentTime;
        if (lag > 0.85) {
          try { vid.currentTime = Math.max(0, end - 0.14); } catch (_) {}
          vid.playbackRate = 1.0;
        } else if (lag > 0.38) {
          vid.playbackRate = 1.08;
        } else if (vid.playbackRate !== 1.0) {
          vid.playbackRate = 1.0;
        }
        if (vid.currentTime > camState.lastVideoTime + 0.01) {
          camState.lastVideoTime = vid.currentTime;
          camState.lastAdvanceTs = now;
        }
      }

      // 2. Freeze watchdog: if no bytes for 2.8s OR video playhead frozen > 3.6s -> auto-reconnect!
      const chunkAge = now - camState.lastChunkTs;
      const playAge = now - camState.lastAdvanceTs;
      if ((chunkAge > 2800 || (playAge > 3800 && chunkAge > 1200)) && camState.videoAbort) {
        camState.lastChunkTs = now;
        camState.lastAdvanceTs = now;
        try { camState.videoAbort.abort(); } catch (_) {}
      }

      // 3. Unattended auto-sleep
      const sleepMin = Number(camState.status?.config?.auto_sleep_min ?? 10);
      if (sleepMin > 0 && !camState.status?.recording && (now - camState.lastActivityTs) >= sleepMin * 60 * 1000) {
        camState.sleptByIdle = true;
        stopWatchingCamera({ slept: true });
        toast(`已无操作满 ${sleepMin} 分钟，监控自动休眠省电`);
      }
    }, 400);
  }

  // =========================================================================
  // Full-Duplex Low-Latency Audio WebSocket + Adaptive Jitter Ring Buffer
  // =========================================================================
  const _PLAYER_WORKLET_CODE = `
    class NovaUlawPlayer extends AudioWorkletProcessor {
      constructor() {
        super();
        this.cap = 16384;
        this.mask = 16383;
        this.ring = new Float32Array(this.cap);
        this.rPos = 0;
        this.wPos = 0;
        this.frac = 0;
        this.primed = false;
        this.target = 1280; // 80ms @ 16kHz initial jitter cushion
        this.lastOut = 0;
        this.stableTicks = 0;
        this.vuAcc = 0;
        this.vuCnt = 0;
        this.lut = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          let u = ~i & 0xff;
          const sign = u & 0x80;
          const exp = (u >> 4) & 0x07;
          const man = u & 0x0f;
          let s = (((man << 3) + 0x84) << exp) - 0x84;
          if (sign) s = -s;
          this.lut[i] = s / 32768.0;
        }
        this.port.onmessage = (ev) => {
          const d = ev.data;
          if (d === "reset") {
            this.rPos = 0; this.wPos = 0; this.frac = 0;
            this.primed = false; this.target = 1280; this.lastOut = 0;
            return;
          }
          if (!(d instanceof Uint8Array)) return;
          const n = d.length;
          for (let i = 0; i < n; i++) {
            this.ring[this.wPos & this.mask] = this.lut[d[i]];
            this.wPos++;
          }
          const avail = this.wPos - this.rPos;
          if (avail > 6400) { // >400ms burst -> skip stale audio cleanly
            this.rPos = this.wPos - this.target;
            this.frac = 0;
          }
        };
      }
      process(inputs, outputs) {
        const out = outputs[0] && outputs[0][0];
        if (!out) return true;
        let avail = this.wPos - this.rPos;
        if (!this.primed) {
          if (avail < this.target) {
            out.fill(0);
            return true;
          }
          this.primed = true;
        }
        const baseRatio = 16000 / sampleRate;
        let step = baseRatio;
        if (avail > this.target + 1600) {
          step = baseRatio * 1.028; // Gentle inaudible catch-up
        } else if (avail < Math.max(320, this.target - 640)) {
          step = baseRatio * 0.985; // Gentle cushion recovery
        }
        let underrun = false;
        for (let i = 0; i < out.length; i++) {
          avail = this.wPos - this.rPos;
          if (avail < 2) {
            underrun = true;
            this.lastOut *= 0.92;
            out[i] = this.lastOut;
            continue;
          }
          const s0 = this.ring[this.rPos & this.mask];
          const s1 = this.ring[(this.rPos + 1) & this.mask];
          const val = s0 + (s1 - s0) * this.frac;
          out[i] = val;
          this.lastOut = val;
          this.vuAcc += val * val;
          this.vuCnt++;
          this.frac += step;
          const adv = Math.floor(this.frac);
          if (adv > 0) {
            this.rPos += adv;
            this.frac -= adv;
          }
        }
        if (underrun) {
          this.primed = false;
          this.stableTicks = 0;
          this.target = Math.min(3200, this.target + 240); // Adapt up to 200ms on jittery WAN
        } else {
          this.stableTicks++;
          if (this.stableTicks > 1800 && this.target > 1120) {
            this.target = Math.max(1120, this.target - 160);
            this.stableTicks = 0;
          }
        }
        if (this.vuCnt >= 3840) {
          this.port.postMessage(Math.sqrt(this.vuAcc / this.vuCnt));
          this.vuAcc = 0;
          this.vuCnt = 0;
        }
        return true;
      }
    }
    registerProcessor("nova-ulaw-player", NovaUlawPlayer);
  `;

  const _MIC_WORKLET_CODE = `
    class NovaMicUlawEnc extends AudioWorkletProcessor {
      constructor() {
        super();
        this.segEnd = [0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff, 0x3fff, 0x7fff];
        this.ratio = sampleRate / 16000;
        this.phase = 0;
        this.prev = 0;
        this.outBuf = new Uint8Array(640); // 40ms @ 16kHz u-law
        this.outPos = 0;
      }
      enc(f) {
        let s = f > 1 ? 1 : (f < -1 ? -1 : f);
        let sample = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        let sign = 0;
        if (sample < 0) { sample = -sample; sign = 0x80; }
        if (sample > 32635) sample = 32635;
        sample += 0x84;
        let seg = 0;
        while (seg < 8 && sample > this.segEnd[seg]) seg++;
        if (seg >= 8) return (0x7f ^ sign) & 0xff;
        return (~((seg << 4) | ((sample >> (seg + 3)) & 0x0f) | sign)) & 0xff;
      }
      process(inputs) {
        const inp = inputs[0] && inputs[0][0];
        if (!inp || !inp.length) return true;
        const r = this.ratio;
        let pos = this.phase;
        while (pos < inp.length) {
          const idx = Math.floor(pos);
          const frac = pos - idx;
          const s0 = idx === 0 ? this.prev : inp[idx - 1];
          const s1 = inp[idx];
          const val = s0 + (s1 - s0) * frac;
          this.outBuf[this.outPos++] = this.enc(val);
          if (this.outPos >= 640) {
            const pkt = this.outBuf.slice(0, 640);
            this.port.postMessage(pkt, [pkt.buffer]);
            this.outPos = 0;
          }
          pos += r;
        }
        this.prev = inp[inp.length - 1];
        this.phase = pos - inp.length;
        return true;
      }
    }
    registerProcessor("nova-mic-ulaw-enc", NovaMicUlawEnc);
  `;

  function _setAudioUi(on) {
    $("#btn-cam-audio")?.classList.toggle("active", on);
    $("#cam-audio-ico-off")?.classList.toggle("hidden", on);
    $("#cam-audio-ico-on")?.classList.toggle("hidden", !on);
    $("#cam-vu-bars")?.classList.toggle("hidden", !on);
    if ($("#cam-audio-lbl")) $("#cam-audio-lbl").textContent = on ? "监听中" : "声音";
  }

  function _animateVu(rms) {
    const bars = $$("#cam-vu-bars i");
    if (!bars.length) return;
    const norm = Math.min(1, rms * 5.5);
    const heights = [
      Math.max(3, Math.round(3 + norm * 7)),
      Math.max(3, Math.round(3 + norm * 10)),
      Math.max(3, Math.round(3 + norm * 6)),
    ];
    bars.forEach((b, idx) => { b.style.height = `${heights[idx]}px`; });
  }

  function _pushListenUlaw(bytes) {
    if (!camState.audioOn || !bytes || !bytes.length) return;
    if (camState.audioCtx && camState.audioCtx.state === "suspended") {
      camState.audioCtx.resume().catch(() => {});
    }
    if (camState.audioPlayerNode && camState.audioPlayerNode.port) {
      camState.audioPlayerNode.port.postMessage(bytes);
      return;
    }
    // Fallback pull-based ring buffer (for non-secure HTTP contexts without AudioWorklet)
    const st = camState.audioRing;
    if (!st) return;
    for (let i = 0; i < bytes.length; i++) {
      st.buf[st.wPos & st.mask] = _ULAW_LUT[bytes[i]];
      st.wPos++;
    }
    if (st.wPos - st.rPos > 6400) {
      st.rPos = st.wPos - st.target;
      st.frac = 0;
    }
  }

  async function _ensureListenAudioGraph() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("当前浏览器不支持 Web Audio 播放");
    if (!camState.audioCtx) {
      camState.audioCtx = new AC();
      camState.audioGain = camState.audioCtx.createGain();
      camState.audioGain.gain.value = camState.talking ? camState.audioVol * 0.06 : camState.audioVol;
      camState.audioGain.connect(camState.audioCtx.destination);
    }
    const ctx = camState.audioCtx;
    ctx.resume().catch(() => {});

    if (camState.audioPlayerNode) {
      if (camState.audioPlayerNode.port) {
        camState.audioPlayerNode.port.postMessage("reset");
      } else if (camState.audioRing) {
        camState.audioRing.rPos = 0;
        camState.audioRing.wPos = 0;
        camState.audioRing.frac = 0;
        camState.audioRing.primed = false;
        camState.audioRing.target = 1280;
      }
      return;
    }

    // Prefer real-time AudioWorkletNode on HTTPS / localhost
    if (ctx.audioWorklet && typeof AudioWorkletNode === "function") {
      try {
        if (!camState.audioWorkletLoaded) {
          const url = URL.createObjectURL(new Blob([_PLAYER_WORKLET_CODE], { type: "application/javascript" }));
          try {
            await ctx.audioWorklet.addModule(url);
            camState.audioWorkletLoaded = true;
          } finally {
            URL.revokeObjectURL(url);
          }
        }
        const node = new AudioWorkletNode(ctx, "nova-ulaw-player", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
        node.port.onmessage = (ev) => {
          if (typeof ev.data === "number") _animateVu(ev.data);
        };
        node.connect(camState.audioGain);
        camState.audioPlayerNode = node;
        return;
      } catch (_) {}
    }

    // Pull-based ScriptProcessorNode fallback (HTTP LAN / JD Cloud) — zero clicks, smooth catch-up
    const st = {
      cap: 16384, mask: 16383, buf: new Float32Array(16384),
      rPos: 0, wPos: 0, frac: 0, primed: false, target: 1440,
      lastOut: 0, stableTicks: 0,
    };
    camState.audioRing = st;
    const sp = ctx.createScriptProcessor(1024, 0, 1);
    sp.onaudioprocess = (ev) => {
      const out = ev.outputBuffer.getChannelData(0);
      if (!camState.audioOn) {
        out.fill(0);
        return;
      }
      let avail = st.wPos - st.rPos;
      if (!st.primed) {
        if (avail < st.target) { out.fill(0); return; }
        st.primed = true;
      }
      const baseRatio = 16000 / ctx.sampleRate;
      let step = baseRatio;
      if (avail > st.target + 1600) step = baseRatio * 1.028;
      else if (avail < Math.max(320, st.target - 640)) step = baseRatio * 0.985;
      let sumSq = 0;
      let underrun = false;
      for (let i = 0; i < out.length; i++) {
        avail = st.wPos - st.rPos;
        if (avail < 2) {
          underrun = true;
          st.lastOut *= 0.92;
          out[i] = st.lastOut;
          continue;
        }
        const s0 = st.buf[st.rPos & st.mask];
        const s1 = st.buf[(st.rPos + 1) & st.mask];
        const val = s0 + (s1 - s0) * st.frac;
        out[i] = val;
        st.lastOut = val;
        sumSq += val * val;
        st.frac += step;
        const adv = Math.floor(st.frac);
        if (adv > 0) { st.rPos += adv; st.frac -= adv; }
      }
      if (underrun) {
        st.primed = false;
        st.stableTicks = 0;
        st.target = Math.min(3200, st.target + 240);
      } else {
        st.stableTicks++;
        if (st.stableTicks > 220 && st.target > 1280) {
          st.target = Math.max(1280, st.target - 160);
          st.stableTicks = 0;
        }
      }
      _animateVu(Math.sqrt(sumSq / out.length));
    };
    sp.connect(camState.audioGain);
    camState.audioPlayerNode = sp;
  }

  function _wsSendJson(obj) {
    const ws = camState.audioWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify(obj)); return true; } catch (_) {}
    }
    return false;
  }

  function _closeAudioWs() {
    clearTimeout(camState.audioWsRetryTimer);
    camState.audioWsRetryTimer = null;
    clearInterval(camState.audioWsPingTimer);
    camState.audioWsPingTimer = null;
    camState.audioWsReady = false;
    camState.audioRttMs = 0;
    const ws = camState.audioWs;
    camState.audioWs = null;
    if (ws) {
      try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch (_) {}
    }
  }

  function _maybeCloseAudioWs() {
    if (!camState.audioOn && !camState.talking) {
      _closeAudioWs();
    }
  }

  function _ensureAudioWs() {
    if (camState.audioWs && (camState.audioWs.readyState === WebSocket.OPEN || camState.audioWs.readyState === WebSocket.CONNECTING)) {
      return;
    }
    clearTimeout(camState.audioWsRetryTimer);
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${location.host}/api/camera/audio/ws`;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (_) {
      camState.audioWsFails++;
      if (camState.audioOn) _runAudioListenHttpFallback(camState.audioGen);
      return;
    }
    ws.binaryType = "arraybuffer";
    camState.audioWs = ws;
    camState.audioWsReady = false;

    ws.onopen = () => {
      if (camState.audioWs !== ws) return;
      camState.audioWsReady = true;
      camState.audioWsFails = 0;
      if (camState.audioOn) _wsSendJson({ cmd: "listen", on: true });
      if (camState.talking) _wsSendJson({ cmd: "talk_start" });
      _wsSendJson({ cmd: "ping", t: Date.now() });
      clearInterval(camState.audioWsPingTimer);
      camState.audioWsPingTimer = setInterval(() => {
        if (camState.audioWs === ws && ws.readyState === WebSocket.OPEN) {
          _wsSendJson({ cmd: "ping", t: Date.now() });
        }
      }, 4000);
      _updateTalkHint();
    };

    ws.onmessage = (ev) => {
      if (camState.audioWs !== ws) return;
      if (ev.data instanceof ArrayBuffer) {
        if (camState.audioOn) _pushListenUlaw(new Uint8Array(ev.data));
        return;
      }
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "pong" && msg.t) {
            camState.audioRttMs = Math.max(1, Math.round(Date.now() - Number(msg.t)));
            if (camState.talking) _updateTalkHint();
          } else if (msg.type === "talk_error" && msg.error) {
            toast(`对讲异常：${msg.error}`);
          }
        } catch (_) {}
      }
    };

    ws.onerror = () => {};

    ws.onclose = () => {
      if (camState.audioWs !== ws) return;
      camState.audioWs = null;
      camState.audioWsReady = false;
      clearInterval(camState.audioWsPingTimer);
      camState.audioWsPingTimer = null;
      if (!camState.audioOn && !camState.talking) return;
      camState.audioWsFails++;
      if (camState.audioWsFails >= 3 && camState.audioOn && !camState.audioAbort) {
        _runAudioListenHttpFallback(camState.audioGen);
      }
      const delay = Math.min(2000, 250 * camState.audioWsFails);
      camState.audioWsRetryTimer = setTimeout(() => {
        if (camState.audioOn || camState.talking) _ensureAudioWs();
      }, delay);
    };
  }

  async function _runAudioListenHttpFallback(gen) {
    let retryDelay = 250;
    while (camState.audioOn && camState.audioGen === gen && !camState.audioWsReady) {
      const ctrl = new AbortController();
      camState.audioAbort = ctrl;
      try {
        const resp = await fetch(`/api/camera/audio/stream?t=${Date.now()}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
        retryDelay = 250;
        const reader = resp.body.getReader();
        while (camState.audioOn && camState.audioGen === gen && !camState.audioWsReady) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length) _pushListenUlaw(value);
        }
        try { reader.releaseLock(); } catch (_) {}
      } catch (_) {}
      if (!camState.audioOn || camState.audioGen !== gen || camState.audioWsReady) break;
      await new Promise((r) => setTimeout(r, retryDelay));
      retryDelay = Math.min(1800, retryDelay + 300);
    }
    camState.audioAbort = null;
  }

  async function startAudioListen() {
    _touchCamActivity();
    if (camState.audioOn) return;
    camState.audioOn = true;
    const gen = ++camState.audioGen;
    _setAudioUi(true);
    try {
      await _ensureListenAudioGraph();
    } catch (err) {
      if (camState.audioGen === gen) {
        camState.audioOn = false;
        _setAudioUi(false);
      }
      return toast(err.message || "当前浏览器不支持 Web Audio 播放");
    }
    if (!camState.audioOn || camState.audioGen !== gen) return;
    _ensureAudioWs();
    if (camState.audioWsReady) _wsSendJson({ cmd: "listen", on: true });
  }

  function stopAudioListen() {
    camState.audioOn = false;
    camState.audioGen++;
    if (camState.audioAbort) {
      try { camState.audioAbort.abort(); } catch (_) {}
      camState.audioAbort = null;
    }
    _wsSendJson({ cmd: "listen", on: false });
    if (camState.audioPlayerNode && camState.audioPlayerNode.port) {
      try { camState.audioPlayerNode.port.postMessage("reset"); } catch (_) {}
    } else if (camState.audioRing) {
      camState.audioRing.rPos = 0;
      camState.audioRing.wPos = 0;
      camState.audioRing.primed = false;
    }
    _setAudioUi(false);
    _maybeCloseAudioWs();
  }

  // =========================================================================
  // Two-Way Voice Talkback (Real-Time AudioWorklet u-law -> Binary WebSocket)
  // =========================================================================
  function _sendTalkUlawPacket(ulawBytes) {
    if (!camState.talking || !ulawBytes || !ulawBytes.length) return;
    const ws = camState.audioWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Backpressure guard: skip stale packet if TCP send buffer > ~800ms (12.8 KB)
      if (ws.bufferedAmount < 12800) {
        try { ws.send(ulawBytes); } catch (_) {}
      }
      return;
    }
    // HTTP u-law fallback if WS is temporarily reconnecting
    camState.talkQueue.push(ulawBytes.buffer.slice(ulawBytes.byteOffset, ulawBytes.byteOffset + ulawBytes.byteLength));
    _drainTalkQueueFallback();
  }

  async function _drainTalkQueueFallback() {
    if (camState.talkSending) return;
    camState.talkSending = true;
    try {
      while (camState.talkQueue.length && camState.talking) {
        if (camState.audioWs && camState.audioWs.readyState === WebSocket.OPEN) {
          camState.talkQueue = [];
          break;
        }
        if (camState.talkQueue.length > 3) {
          camState.talkQueue.splice(0, camState.talkQueue.length - 1);
        }
        const buf = camState.talkQueue.shift();
        if (!buf) continue;
        await fetch("/api/camera/talk/ulaw", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        }).catch(() => {});
      }
    } finally {
      camState.talkSending = false;
    }
  }

  let micRequest = 0;
  async function startMicTalk() {
    _touchCamActivity();
    if (!_isSecureForMic()) {
      $("#cam-tts-drawer")?.classList.remove("hidden");
      $("#cam-tts-input")?.focus();
      toast("HTTP 下已展开「文字喊话」；请用 HTTPS 打开 NovaNAS 后再开麦");
      return;
    }
    if (camState.talking) return;
    const request = ++micRequest;

    // Pre-warm full-duplex WebSocket & phone speaker daemon in parallel with mic permission!
    camState.talking = true;
    _ensureAudioWs();
    if (camState.audioWsReady) {
      _wsSendJson({ cmd: "talk_start" });
    } else {
      fetch("/api/camera/talk/start", { method: "POST", credentials: "same-origin", body: "{}" }).catch(() => {});
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      if (request !== micRequest || !camState.talking || document.hidden || state.activePage !== "camera") {
        stream.getTracks().forEach((track) => track.stop());
        if (camState.talking) stopMicTalk();
        return;
      }
      camState.talkStream = stream;
      const AC = window.AudioContext || window.webkitAudioContext;
      const tCtx = new AC({ latencyHint: "interactive" });
      camState.talkCtx = tCtx;
      tCtx.resume().catch(() => {});
      const src = tCtx.createMediaStreamSource(stream);

      // Zero-gain sink so AudioWorklet/ScriptProcessor runs without playing mic back to user's own speaker
      const silentGain = tCtx.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(tCtx.destination);
      camState.talkSilentGain = silentGain;

      camState.talkQueue = [];
      camState.talkUlawBuf = [];
      camState.talkUlawLen = 0;

      // Smoothly duck listen volume while speaking to prevent acoustic howling
      if (camState.audioGain && camState.audioCtx) {
        camState.audioGain.gain.setTargetAtTime(camState.audioVol * 0.06, camState.audioCtx.currentTime, 0.04);
      }

      let attachedWorklet = false;
      if (tCtx.audioWorklet && typeof AudioWorkletNode === "function") {
        try {
          const url = URL.createObjectURL(new Blob([_MIC_WORKLET_CODE], { type: "application/javascript" }));
          try {
            await tCtx.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          if (request !== micRequest || !camState.talking) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          const node = new AudioWorkletNode(tCtx, "nova-mic-ulaw-enc", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
          node.port.onmessage = (ev) => {
            if (!camState.talking) return;
            if (ev.data instanceof Uint8Array) _sendTalkUlawPacket(ev.data);
          };
          src.connect(node);
          node.connect(silentGain);
          camState.talkProc = node;
          attachedWorklet = true;
        } catch (_) {}
      }

      if (!attachedWorklet) {
        // Fallback ScriptProcessorNode (1024 samples ~21ms @ 48kHz) -> 40ms (640B) u-law packets
        const proc = tCtx.createScriptProcessor(1024, 1, 1);
        const ratio = tCtx.sampleRate / 16000;
        let phase = 0;
        let prev = 0;
        const pkt = new Uint8Array(640);
        let pktPos = 0;
        proc.onaudioprocess = (ev) => {
          if (!camState.talking) return;
          const inp = ev.inputBuffer.getChannelData(0);
          let pos = phase;
          while (pos < inp.length) {
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const s0 = idx === 0 ? prev : inp[idx - 1];
            const s1 = inp[idx];
            pkt[pktPos++] = _floatToUlawByte(s0 + (s1 - s0) * frac);
            if (pktPos >= 640) {
              _sendTalkUlawPacket(pkt.slice(0, 640));
              pktPos = 0;
            }
            pos += ratio;
          }
          prev = inp[inp.length - 1];
          phase = pos - inp.length;
        };
        src.connect(proc);
        proc.connect(silentGain);
        camState.talkProc = proc;
      }

      $("#btn-cam-talk")?.classList.add("is-talking");
      $("#cam-talk-badge")?.classList.remove("hidden");
      _updateTalkHint();
      toast("实时对讲已开启");
    } catch (err) {
      if (request !== micRequest) return;
      stopMicTalk();
      toast(`麦克风打开失败：${err.message || err}`);
    }
  }

  function stopMicTalk() {
    ++micRequest;
    const wasTalking = camState.talking;
    camState.talking = false;
    if (camState.talkProc) { try { camState.talkProc.disconnect(); } catch (_) {} camState.talkProc = null; }
    if (camState.talkSilentGain) { try { camState.talkSilentGain.disconnect(); } catch (_) {} camState.talkSilentGain = null; }
    if (camState.talkCtx) { try { camState.talkCtx.close(); } catch (_) {} camState.talkCtx = null; }
    if (camState.talkStream) { try { camState.talkStream.getTracks().forEach((t) => t.stop()); } catch (_) {} camState.talkStream = null; }
    camState.talkQueue = [];
    camState.talkUlawBuf = [];
    camState.talkUlawLen = 0;
    if (camState.audioGain && camState.audioCtx) {
      camState.audioGain.gain.setTargetAtTime(camState.audioVol, camState.audioCtx.currentTime, 0.05);
    }
    $("#btn-cam-talk")?.classList.remove("is-talking");
    $("#cam-talk-badge")?.classList.add("hidden");
    _updateTalkHint();
    if (wasTalking) {
      if (!_wsSendJson({ cmd: "talk_stop" })) {
        api("/api/camera/talk/stop", { method: "POST", body: "{}" }).catch(() => {});
      }
    }
    _maybeCloseAudioWs();
  }

  async function sendTtsBroadcast(text) {
    const msg = String(text || "").trim();
    if (!msg) return toast("请输入要喊话的内容");
    _touchCamActivity();
    const voice = $("#cam-tts-voice")?.value || "zh-CN-XiaoxiaoNeural";
    try {
      await api("/api/camera/talk/tts", { method: "POST", body: JSON.stringify({ text: msg, voice }) });
      toast(`已播报：「${msg.slice(0, 18)}${msg.length > 18 ? "…" : ""}」`);
    } catch (err) {
      toast(`播报失败：${err.message}`);
    }
  }

  // =========================================================================
  // Media Gallery
  // =========================================================================
  async function loadCameraMedia() {
    try {
      const res = await api("/api/camera/media");
      camState.media = res.media || { alerts: [], snapshots: [], recordings: [] };
      const cnts = res.storage?.counts || {};
      if ($("#cam-cnt-alerts")) $("#cam-cnt-alerts").textContent = String(cnts.alerts || 0);
      if ($("#cam-cnt-snapshots")) $("#cam-cnt-snapshots").textContent = String(cnts.snapshots || 0);
      if ($("#cam-cnt-recordings")) $("#cam-cnt-recordings").textContent = String(cnts.recordings || 0);
      if ($("#cam-total-media-cnt")) $("#cam-total-media-cnt").textContent = String((cnts.alerts || 0) + (cnts.snapshots || 0) + (cnts.recordings || 0));
      renderCameraMedia();
    } catch (_) {}
  }

  function renderCameraMedia() {
    const grid = $("#cam-media-grid");
    if (!grid) return;
    const list = camState.media[camState.mediaTab] || [];
    if (!list.length) {
      const label = { alerts: "移动告警记录", snapshots: "抓拍快照", recordings: "MP4 录像" }[camState.mediaTab] || "记录";
      grid.innerHTML = `<div class="cam-empty">暂无${label}</div>`;
      return;
    }
    const isRec = camState.mediaTab === "recordings";
    grid.innerHTML = list.map((it) => `
      <div class="cam-media-item" data-ckind="${esc(it.kind)}" data-cname="${esc(it.name)}" data-curl="${esc(it.url)}">
        <div class="cam-thumb-box">
          ${isRec
            ? `<span class="cam-vid-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg></span>`
            : `<img src="${esc(it.url)}" alt="${esc(it.name)}" loading="lazy" />`}
        </div>
        <div class="cam-media-meta">
          <div style="min-width:0;">
            <div class="cam-media-time">${esc(it.time_str || it.name)}</div>
            <div class="cam-media-sub">${fmtBytes(it.size || 0)}</div>
          </div>
          <button type="button" class="cam-del-btn" data-cdel="1" title="删除">✕</button>
        </div>
      </div>`).join("");

    grid.querySelectorAll(".cam-media-item").forEach((card, idx) => {
      card.addEventListener("click", async (e) => {
        const { ckind: kind, cname: name } = card.dataset;
        if (e.target.closest("[data-cdel]")) {
          e.stopPropagation();
          try {
            await api("/api/camera/delete", { method: "POST", body: JSON.stringify({ kind, name }) });
            await loadCameraMedia();
            toast("已删除");
          } catch (err) {
            toast(`删除失败：${err.message}`);
          }
          return;
        }
        openCamLightbox(list, idx);
      });
    });
  }

  // =========================================================================
  // Phone-Album Gallery Lightbox (Pinch-Zoom + Double-Tap + Swipe + Pull-Down)
  // =========================================================================
  const camLb = {
    open: false,
    items: [],
    index: 0,
    scale: 1,
    tx: 0,
    ty: 0,
    // Gesture tracking
    mode: "", // "pan" | "swipe" | "dismiss" | "pinch"
    startX: 0,
    startY: 0,
    startTx: 0,
    startTy: 0,
    startDist: 0,
    startScale: 1,
    startTs: 0,
    lastTapTs: 0,
    lastTapX: 0,
    lastTapY: 0,
    mouseDown: false,
  };

  function _lbClampPan(tx, ty, scale) {
    if (scale <= 1.01) return { tx: 0, ty: 0 };
    const stage = $("#cam-preview-stage");
    const media = $("#cam-preview-body .cam-lb-media");
    const sw = stage?.clientWidth || window.innerWidth;
    const sh = stage?.clientHeight || window.innerHeight;
    const mw = (media?.clientWidth || sw) * scale;
    const mh = (media?.clientHeight || sh) * scale;
    const maxX = Math.max(0, (mw - sw) / 2);
    const maxY = Math.max(0, (mh - sh) / 2);
    return {
      tx: Math.max(-maxX, Math.min(maxX, tx)),
      ty: Math.max(-maxY, Math.min(maxY, ty)),
    };
  }

  function _lbApplyTransform(animate = false) {
    const media = $("#cam-preview-body .cam-lb-media");
    const zBtn = $("#btn-cam-preview-zoom");
    if (media && media.tagName === "IMG") {
      media.classList.toggle("is-anim", animate);
      const clamped = _lbClampPan(camLb.tx, camLb.ty, camLb.scale);
      camLb.tx = clamped.tx;
      camLb.ty = clamped.ty;
      media.style.transform = camLb.scale > 1.005
        ? `translate3d(${camLb.tx.toFixed(1)}px, ${camLb.ty.toFixed(1)}px, 0) scale(${camLb.scale.toFixed(3)})`
        : "";
    }
    if (zBtn) {
      const show = camLb.scale > 1.04;
      zBtn.classList.toggle("hidden", !show);
      if (show) zBtn.textContent = `${camLb.scale.toFixed(1)}×`;
    }
  }

  function _lbResetZoom(animate = false) {
    camLb.scale = 1;
    camLb.tx = 0;
    camLb.ty = 0;
    _lbApplyTransform(animate);
  }

  function _lbPreloadNeighbors() {
    [camLb.index - 1, camLb.index + 1].forEach((i) => {
      const it = camLb.items[i];
      if (it && it.kind !== "recordings" && it.url) {
        const pre = new Image();
        pre.src = it.url;
      }
    });
  }

  function _lbRenderStrip() {
    const strip = $("#cam-preview-strip");
    if (!strip) return;
    if (camLb.items.length <= 1) {
      strip.innerHTML = "";
      return;
    }
    strip.innerHTML = camLb.items.map((it, i) => `
      <button type="button" class="cam-lb-thumb${i === camLb.index ? " active" : ""}" data-lbi="${i}" title="${esc(it.time_str || it.name)}">
        ${it.kind === "recordings"
          ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="8,5 19,12 8,19"/></svg>`
          : `<img src="${esc(it.url)}" alt="" loading="lazy" />`}
      </button>`).join("");
    strip.querySelectorAll(".cam-lb-thumb").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        _lbGoTo(Number(btn.dataset.lbi || 0));
      });
    });
    const act = strip.querySelector(".cam-lb-thumb.active");
    act?.scrollIntoView?.({ behavior: "smooth", inline: "center", block: "nearest" });
  }

  function _lbRenderCurrent() {
    const it = camLb.items[camLb.index];
    const body = $("#cam-preview-body");
    if (!it || !body) return;
    camLb.scale = 1;
    camLb.tx = 0;
    camLb.ty = 0;
    body.classList.remove("is-anim");
    body.style.transform = "";
    body.style.opacity = "";

    const isRec = it.kind === "recordings";
    body.innerHTML = isRec
      ? `<video class="cam-lb-media" src="${esc(it.url)}" controls autoplay playsinline></video>`
      : `<img class="cam-lb-media" src="${esc(it.url)}" alt="${esc(it.name)}" draggable="false" />`;

    if ($("#cam-preview-counter")) {
      $("#cam-preview-counter").textContent = `${camLb.index + 1} / ${camLb.items.length}`;
    }
    if ($("#cam-preview-title")) {
      $("#cam-preview-title").textContent = `${it.time_str || it.name} · ${fmtBytes(it.size || 0)}`;
    }
    if ($("#btn-cam-preview-dl")) {
      $("#btn-cam-preview-dl").href = `${it.url}&download=1`;
    }
    if ($("#cam-preview-sub")) {
      $("#cam-preview-sub").textContent = isRec
        ? "左右滑动切换录像 · 下拉关闭"
        : "双指捏合或双击缩放 · 左右滑动切换 · 下拉关闭";
    }
    const prevBtn = $("#btn-cam-preview-prev");
    const nextBtn = $("#btn-cam-preview-next");
    if (prevBtn) prevBtn.disabled = camLb.index <= 0;
    if (nextBtn) nextBtn.disabled = camLb.index >= camLb.items.length - 1;
    _lbApplyTransform(false);

    // Sync active thumb highlight
    const strip = $("#cam-preview-strip");
    if (strip) {
      strip.querySelectorAll(".cam-lb-thumb").forEach((b, i) => b.classList.toggle("active", i === camLb.index));
      strip.querySelector(".cam-lb-thumb.active")?.scrollIntoView?.({ behavior: "smooth", inline: "center", block: "nearest" });
    }
    _lbPreloadNeighbors();
  }

  function _lbGoTo(nextIdx) {
    if (!camLb.items.length) return;
    const clamped = Math.max(0, Math.min(camLb.items.length - 1, nextIdx));
    if (clamped === camLb.index) {
      const track = $("#cam-preview-body");
      if (track) {
        track.classList.add("is-anim");
        track.style.transform = "";
      }
      return;
    }
    camLb.index = clamped;
    _lbRenderCurrent();
  }

  function openCamLightbox(items, startIdx = 0) {
    const modal = $("#cam-preview-modal");
    if (!modal || !items?.length) return;
    camLb.items = items.slice();
    camLb.index = Math.max(0, Math.min(camLb.items.length - 1, startIdx));
    camLb.open = true;
    modal.classList.remove("hidden", "is-hud-hidden");
    modal.style.background = "";
    _lbRenderStrip();
    _lbRenderCurrent();
  }

  function closeCamLightbox() {
    const modal = $("#cam-preview-modal");
    camLb.open = false;
    camLb.mode = "";
    if (modal) {
      modal.classList.add("hidden");
      modal.classList.remove("is-hud-hidden");
      modal.style.background = "";
    }
    if ($("#cam-preview-body")) $("#cam-preview-body").innerHTML = "";
  }

  // =========================================================================
  // Page Lifecycle
  // =========================================================================
  let cameraPageGen = 0;
  async function loadCameraPage() {
    const gen = ++cameraPageGen;
    const videoGen = camState.videoGen;
    _updateTalkHint();
    await Promise.all([refreshCameraStatus(), loadCameraMedia()]);
    if (gen !== cameraPageGen || state.activePage !== "camera") return;
    if (videoGen === camState.videoGen && !camState.watching && !document.hidden) {
      startWatchingCamera();
    }
    _startWatchdog();
    clearInterval(camState.pollTimer);
    camState.pollTimer = setInterval(() => {
      if (state.activePage !== "camera" || document.hidden) return;
      refreshCameraStatus();
    }, 3000);
  }

  function stopCameraPage() {
    ++cameraPageGen;
    ++micRequest;
    camState.pausedByHidden = false;
    clearInterval(camState.pollTimer);
    camState.pollTimer = null;
    clearInterval(camState.watchdogTimer);
    camState.watchdogTimer = null;
    if (camState.watching || camState.audioOn || camState.talking) {
      stopWatchingCamera({ leaving: true });
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (state.activePage !== "camera") return;
    if (document.hidden) {
      ++micRequest;
      if (camState.watching) camState.pausedByHidden = true;
      if (camState.watching || camState.audioOn || camState.talking) stopWatchingCamera({ leaving: true });
    } else if (camState.pausedByHidden && !camState.sleptByIdle) {
      camState.pausedByHidden = false;
      startWatchingCamera();
    }
  });

  window.addEventListener("pagehide", () => {
    if (state.activePage !== "camera") return;
    ++micRequest;
    if (camState.watching) camState.pausedByHidden = true;
    if (camState.watching || camState.audioOn || camState.talking) stopWatchingCamera({ leaving: true });
  });

  // =========================================================================
  // Event Bindings (Zoom/Pan, Dock, Drawers, Settings)
  // =========================================================================
  const vpEl = $("#cam-viewport");
  if (vpEl) {
    vpEl.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      _cycleZoom();
    });
    vpEl.addEventListener("pointerdown", (e) => {
      _touchCamActivity();
      if (e.target.closest("button") || camState.zoom <= 1) return;
      camState.dragging = true;
      camState.dragStartX = e.clientX;
      camState.dragStartY = e.clientY;
      camState.dragOriginX = camState.panX;
      camState.dragOriginY = camState.panY;
      $("#cam-live-video")?.classList.add("is-panning");
      vpEl.setPointerCapture?.(e.pointerId);
    });
    vpEl.addEventListener("pointermove", (e) => {
      if (!camState.dragging || camState.zoom <= 1) return;
      const rect = vpEl.getBoundingClientRect();
      const dxPct = ((e.clientX - camState.dragStartX) / Math.max(1, rect.width)) * 100;
      const dyPct = ((e.clientY - camState.dragStartY) / Math.max(1, rect.height)) * 100;
      camState.panX = camState.dragOriginX + dxPct;
      camState.panY = camState.dragOriginY + dyPct;
      _applyZoomTransform();
    });
    const endDrag = () => {
      if (!camState.dragging) return;
      camState.dragging = false;
      $("#cam-live-video")?.classList.remove("is-panning");
    };
    vpEl.addEventListener("pointerup", endDrag);
    vpEl.addEventListener("pointercancel", endDrag);
  }

  $("#btn-cam-zoom")?.addEventListener("click", () => _cycleZoom());
  $("#btn-cam-toggle-live")?.addEventListener("click", () => {
    if (camState.watching) stopWatchingCamera();
    else startWatchingCamera();
  });
  $("#btn-cam-wake")?.addEventListener("click", () => startWatchingCamera());

  // Quick Catlink Feed linkage right from live camera view
  $("#btn-cam-quick-feed")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    const oldTxt = btn.textContent;
    btn.textContent = "出粮中…";
    try {
      const res = await api("/api/pets/catlink/feed", {
        method: "POST",
        body: JSON.stringify({ portions: 1 }),
      });
      toast(`已为猫猫出粮 ${res.portions || 1} 份 🐱`);
    } catch (err) {
      const msg = err?.message || "出粮失败";
      if (msg.includes("绑定")) {
        toast("请先在「萌宠管家」绑定 CATLINK 喂粮机");
        switchPage("pets");
      } else {
        toast(msg);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  });

  // Audio Listen & Volume
  $("#btn-cam-audio")?.addEventListener("click", () => {
    if (camState.audioOn) stopAudioListen();
    else {
      if (!camState.watching) startWatchingCamera();
      startAudioListen();
    }
  });
  $("#cam-listen-vol")?.addEventListener("input", (e) => {
    camState.audioVol = Math.max(0, Math.min(1.5, Number(e.target.value) / 100));
    if (camState.audioGain && !camState.talking) camState.audioGain.gain.value = camState.audioVol;
  });

  // Voice Talkback & TTS
  $("#btn-cam-talk")?.addEventListener("click", () => {
    if (camState.talking) stopMicTalk();
    else startMicTalk();
  });
  $$(".cam-tts-chip").forEach((chip) => chip.addEventListener("click", () => sendTtsBroadcast(chip.dataset.ctts)));
  $("#btn-cam-tts-send")?.addEventListener("click", () => {
    const inp = $("#cam-tts-input");
    if (!inp) return;
    sendTtsBroadcast(inp.value);
    inp.value = "";
  });
  $("#cam-tts-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("#btn-cam-tts-send")?.click(); }
  });
  $("#cam-spk-vol")?.addEventListener("input", (e) => {
    if ($("#cam-spk-vol-val")) $("#cam-spk-vol-val").textContent = `${e.target.value}/15`;
  });
  $("#cam-spk-vol")?.addEventListener("change", async (e) => {
    try {
      await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "speaker_volume", volume: Number(e.target.value) }) });
    } catch (_) {}
  });

  // Collapsible inline drawers (喊话 / 设置) inside stage card
  $("#btn-cam-drawer-voice")?.addEventListener("click", () => {
    _touchCamActivity();
    const d = $("#cam-tts-drawer");
    if (!d) return;
    const willOpen = d.classList.contains("hidden");
    $("#cam-pane-settings")?.classList.add("hidden");
    $("#btn-cam-drawer-settings")?.classList.remove("active");
    d.classList.toggle("hidden", !willOpen);
    $("#btn-cam-drawer-voice")?.classList.toggle("active", willOpen);
    if (willOpen) $("#cam-tts-input")?.focus();
  });
  $("#btn-cam-drawer-settings")?.addEventListener("click", () => {
    _touchCamActivity();
    const d = $("#cam-pane-settings");
    if (!d) return;
    const willOpen = d.classList.contains("hidden");
    $("#cam-tts-drawer")?.classList.add("hidden");
    $("#btn-cam-drawer-voice")?.classList.remove("active");
    d.classList.toggle("hidden", !willOpen);
    $("#btn-cam-drawer-settings")?.classList.toggle("active", willOpen);
  });

  // Hardware Controls
  $("#btn-cam-snap")?.addEventListener("click", async () => {
    _touchCamActivity();
    try {
      await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "snapshot" }) });
      toast("已保存高清抓拍");
      loadCameraMedia();
    } catch (err) {
      toast(`抓拍失败：${err.message}`);
    }
  });
  $("#btn-cam-record")?.addEventListener("click", async () => {
    _touchCamActivity();
    const isRec = Boolean(camState.status?.recording);
    try {
      const res = await api("/api/camera/control", {
        method: "POST",
        body: JSON.stringify({ action: isRec ? "record_stop" : "record_start" }),
      });
      toast(isRec ? (res.file ? `录像已保存：${res.file}` : "已停止录像") : "开始硬件 H.264 录像");
      await refreshCameraStatus();
      if (isRec) loadCameraMedia();
    } catch (err) {
      toast(`录像失败：${err.message}`);
    }
  });
  $("#btn-cam-torch")?.addEventListener("click", async () => {
    _touchCamActivity();
    const nextOn = !Boolean(camState.status?.torch);
    try {
      await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "torch", on: nextOn }) });
      await refreshCameraStatus();
      toast(nextOn ? "补光灯已开启" : "补光灯已关闭");
    } catch (err) {
      toast(`补光灯控制失败：${err.message}`);
    }
  });
  $("#btn-cam-flip")?.addEventListener("click", async () => {
    _touchCamActivity();
    try {
      const st = await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "switch_camera" }) });
      _renderCameraStatus(st);
      toast(st.config?.camera_id === "1" ? "已切至前置镜头" : "已切至后置镜头");
    } catch (err) {
      toast(`切换镜头失败：${err.message}`);
    }
  });
  $("#btn-cam-rotate")?.addEventListener("click", async () => {
    _touchCamActivity();
    try {
      const st = await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "rotate" }) });
      _renderCameraStatus(st);
    } catch (err) {
      toast(`旋转失败：${err.message}`);
    }
  });
  $("#btn-cam-fs")?.addEventListener("click", () => {
    _touchCamActivity();
    const vp = $("#cam-viewport");
    if (!vp) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else vp.requestFullscreen?.().catch(() => {});
  });

  // Quality presets (流畅 / 高清 / 超清)
  $$("#cam-preset-seg .cam-preset-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      _touchCamActivity();
      const preset = btn.dataset.cpreset;
      try {
        const st = await api("/api/camera/config", { method: "POST", body: JSON.stringify({ preset }) });
        _renderCameraStatus(st);
        const label = { smooth: "流畅档 (24 FPS · ~50 KB/s)", hd: "高清 720p (~100 KB/s)", ultra: "超清 720p+ (~175 KB/s)" }[preset] || preset;
        toast(`已切换至 ${label}`);
      } catch (err) {
        toast(`切换失败：${err.message}`);
      }
    });
  });

  // Power & Motion Settings
  $("#btn-cam-eco")?.addEventListener("click", async () => {
    _touchCamActivity();
    const nextEco = !Boolean(camState.status?.config?.eco_mode);
    try {
      const st = await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "eco", enabled: nextEco }) });
      _renderCameraStatus(st);
      toast(nextEco ? "已开启低码率省电模式" : "已恢复标准流畅码率");
    } catch (err) {
      toast(`切换失败：${err.message}`);
    }
  });
  $("#cam-auto-sleep")?.addEventListener("change", async (e) => {
    try { _renderCameraStatus(await api("/api/camera/config", { method: "POST", body: JSON.stringify({ auto_sleep_min: Number(e.target.value) }) })); } catch (_) {}
  });
  $("#cam-mic-gain")?.addEventListener("change", async (e) => {
    try { _renderCameraStatus(await api("/api/camera/config", { method: "POST", body: JSON.stringify({ mic_gain: Number(e.target.value) }) })); toast("拾音增益已更新"); } catch (_) {}
  });
  $("#btn-cam-motion")?.addEventListener("click", async () => {
    _touchCamActivity();
    const nextEn = !Boolean(camState.status?.config?.motion_enabled);
    try {
      const st = await api("/api/camera/control", { method: "POST", body: JSON.stringify({ action: "motion", enabled: nextEn }) });
      _renderCameraStatus(st);
      toast(nextEn ? "已开启移动侦测布防" : "已撤防");
    } catch (err) {
      toast(`布防切换失败：${err.message}`);
    }
  });
  $("#cam-motion-sens")?.addEventListener("input", (e) => {
    if ($("#cam-motion-sens-val")) $("#cam-motion-sens-val").textContent = e.target.value;
  });
  $("#cam-motion-sens")?.addEventListener("change", async (e) => {
    try { _renderCameraStatus(await api("/api/camera/config", { method: "POST", body: JSON.stringify({ motion_sensitivity: Number(e.target.value) }) })); } catch (_) {}
  });
  $("#cam-watermark")?.addEventListener("change", async (e) => {
    try { _renderCameraStatus(await api("/api/camera/config", { method: "POST", body: JSON.stringify({ watermark: e.target.checked }) })); } catch (_) {}
  });

  // Media tabs & lightbox
  $$("#cam-media-tabs .cam-mtab").forEach((tab) => {
    tab.addEventListener("click", () => {
      camState.mediaTab = tab.dataset.cmk || "snapshots";
      $$("#cam-media-tabs .cam-mtab").forEach((t) => t.classList.toggle("active", t === tab));
      renderCameraMedia();
    });
  });
  $("#btn-cam-media-refresh")?.addEventListener("click", () => loadCameraMedia());
  $("#btn-cam-preview-close")?.addEventListener("click", closeCamLightbox);
  $("#btn-cam-preview-zoom")?.addEventListener("click", () => _lbResetZoom(true));
  $("#btn-cam-preview-prev")?.addEventListener("click", (e) => { e.stopPropagation(); _lbGoTo(camLb.index - 1); });
  $("#btn-cam-preview-next")?.addEventListener("click", (e) => { e.stopPropagation(); _lbGoTo(camLb.index + 1); });
  $("#btn-cam-preview-del")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const it = camLb.items[camLb.index];
    if (!it) return;
    try {
      await api("/api/camera/delete", { method: "POST", body: JSON.stringify({ kind: it.kind, name: it.name }) });
      camLb.items.splice(camLb.index, 1);
      toast("已删除");
      loadCameraMedia();
      if (!camLb.items.length) {
        closeCamLightbox();
      } else {
        if (camLb.index >= camLb.items.length) camLb.index = camLb.items.length - 1;
        _lbRenderStrip();
        _lbRenderCurrent();
      }
    } catch (err) {
      toast(`删除失败：${err.message}`);
    }
  });

  // Lightbox touch gestures: pinch-to-zoom, double-tap zoom, pan, swipe left/right, pull-down dismiss
  (() => {
    const stage = $("#cam-preview-stage");
    const modal = $("#cam-preview-modal");
    if (!stage || !modal) return;

    const _touchDist = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    const _isImg = () => Boolean($("#cam-preview-body img.cam-lb-media"));

    const _toggleDoubleTapZoom = (clientX, clientY) => {
      if (!_isImg()) return;
      if (camLb.scale > 1.08) {
        _lbResetZoom(true);
      } else {
        const rect = stage.getBoundingClientRect();
        const cx = clientX - (rect.left + rect.width / 2);
        const cy = clientY - (rect.top + rect.height / 2);
        const target = 2.5;
        camLb.scale = target;
        camLb.tx = -cx * (target - 1);
        camLb.ty = -cy * (target - 1);
        _lbApplyTransform(true);
      }
    };

    let tapTimer = null;
    stage.addEventListener("touchstart", (e) => {
      if (!camLb.open) return;
      if (e.target.closest("button, a, video")) return;
      const track = $("#cam-preview-body");
      track?.classList.remove("is-anim");
      if (e.touches.length === 2 && _isImg()) {
        e.preventDefault();
        clearTimeout(tapTimer);
        camLb.mode = "pinch";
        camLb.startDist = Math.max(1, _touchDist(e.touches[0], e.touches[1]));
        camLb.startScale = camLb.scale;
        camLb.startTx = camLb.tx;
        camLb.startTy = camLb.ty;
        camLb.startX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        camLb.startY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        return;
      }
      if (e.touches.length === 1) {
        const t = e.touches[0];
        camLb.startX = t.clientX;
        camLb.startY = t.clientY;
        camLb.startTx = camLb.tx;
        camLb.startTy = camLb.ty;
        camLb.startTs = Date.now();
        camLb.mode = camLb.scale > 1.04 ? "pan" : "decide";
      }
    }, { passive: false });

    stage.addEventListener("touchmove", (e) => {
      if (!camLb.open || !camLb.mode) return;
      if (camLb.mode === "pinch" && e.touches.length === 2) {
        e.preventDefault();
        const dist = _touchDist(e.touches[0], e.touches[1]);
        const nextScale = Math.max(0.85, Math.min(5.0, camLb.startScale * (dist / camLb.startDist)));
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const rect = stage.getBoundingClientRect();
        const ratio = nextScale / Math.max(0.1, camLb.startScale);
        const relX = camLb.startX - (rect.left + rect.width / 2);
        const relY = camLb.startY - (rect.top + rect.height / 2);
        camLb.scale = nextScale;
        camLb.tx = camLb.startTx * ratio + (midX - camLb.startX) - relX * (ratio - 1);
        camLb.ty = camLb.startTy * ratio + (midY - camLb.startY) - relY * (ratio - 1);
        _lbApplyTransform(false);
        return;
      }
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - camLb.startX;
      const dy = t.clientY - camLb.startY;
      if (camLb.mode === "pan") {
        e.preventDefault();
        camLb.tx = camLb.startTx + dx;
        camLb.ty = camLb.startTy + dy;
        _lbApplyTransform(false);
        return;
      }
      if (camLb.mode === "decide" && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
        camLb.mode = Math.abs(dx) >= Math.abs(dy) ? "swipe" : (dy > 0 ? "dismiss" : "");
      }
      const track = $("#cam-preview-body");
      if (camLb.mode === "swipe" && track) {
        e.preventDefault();
        const atEdge = (dx > 0 && camLb.index === 0) || (dx < 0 && camLb.index === camLb.items.length - 1);
        const dampDx = atEdge ? dx * 0.28 : dx;
        track.style.transform = `translate3d(${dampDx.toFixed(1)}px, 0, 0)`;
      } else if (camLb.mode === "dismiss" && track) {
        e.preventDefault();
        const pull = Math.max(0, dy);
        const s = Math.max(0.76, 1 - pull / 900);
        const alpha = Math.max(0.2, 0.96 - pull / 380);
        track.style.transform = `translate3d(${(dx * 0.35).toFixed(1)}px, ${pull.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
        modal.style.background = `rgba(4, 5, 8, ${alpha.toFixed(2)})`;
      }
    }, { passive: false });

    stage.addEventListener("touchend", (e) => {
      if (!camLb.open) return;
      const track = $("#cam-preview-body");
      if (camLb.mode === "pinch") {
        if (e.touches.length < 2) {
          camLb.mode = "";
          if (camLb.scale < 1.06) _lbResetZoom(true);
          else _lbApplyTransform(true);
        }
        return;
      }
      if (e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - camLb.startX;
      const dy = t.clientY - camLb.startY;
      const dt = Math.max(1, Date.now() - camLb.startTs);
      const mode = camLb.mode;
      camLb.mode = "";

      if (mode === "swipe" && track) {
        const vx = Math.abs(dx) / dt;
        if ((Math.abs(dx) > 54 || (vx > 0.45 && Math.abs(dx) > 22)) && camLb.items.length > 1) {
          const dir = dx < 0 ? 1 : -1;
          const next = camLb.index + dir;
          if (next >= 0 && next < camLb.items.length) {
            _lbGoTo(next);
            return;
          }
        }
        track.classList.add("is-anim");
        track.style.transform = "";
        return;
      }
      if (mode === "dismiss" && track) {
        if (dy > 95 || (dy > 45 && dy / dt > 0.55)) {
          closeCamLightbox();
          return;
        }
        track.classList.add("is-anim");
        track.style.transform = "";
        modal.style.background = "";
        return;
      }
      if (mode === "decide" && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        const now = Date.now();
        const isDbl = (now - camLb.lastTapTs < 280) && Math.hypot(t.clientX - camLb.lastTapX, t.clientY - camLb.lastTapY) < 40;
        camLb.lastTapTs = now;
        camLb.lastTapX = t.clientX;
        camLb.lastTapY = t.clientY;
        if (isDbl) {
          clearTimeout(tapTimer);
          camLb.lastTapTs = 0;
          _toggleDoubleTapZoom(t.clientX, t.clientY);
        } else {
          clearTimeout(tapTimer);
          tapTimer = setTimeout(() => {
            if (camLb.open) modal.classList.toggle("is-hud-hidden");
          }, 260);
        }
      }
    }, { passive: true });

    // Desktop mouse wheel zoom, double-click zoom, and click-drag pan
    stage.addEventListener("wheel", (e) => {
      if (!camLb.open || !_isImg()) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      const nextScale = Math.max(1, Math.min(5, camLb.scale * factor));
      if (nextScale <= 1.03) {
        _lbResetZoom(false);
        return;
      }
      const rect = stage.getBoundingClientRect();
      const relX = e.clientX - (rect.left + rect.width / 2);
      const relY = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / camLb.scale;
      camLb.scale = nextScale;
      camLb.tx = camLb.tx * ratio - relX * (ratio - 1);
      camLb.ty = camLb.ty * ratio - relY * (ratio - 1);
      _lbApplyTransform(false);
    }, { passive: false });

    stage.addEventListener("dblclick", (e) => {
      if (!camLb.open || e.target.closest("button, a, video")) return;
      _toggleDoubleTapZoom(e.clientX, e.clientY);
    });

    stage.addEventListener("mousedown", (e) => {
      if (!camLb.open || e.button !== 0 || camLb.scale <= 1.04 || e.target.closest("button, a, video")) return;
      e.preventDefault();
      camLb.mouseDown = true;
      camLb.startX = e.clientX;
      camLb.startY = e.clientY;
      camLb.startTx = camLb.tx;
      camLb.startTy = camLb.ty;
    });
    window.addEventListener("mousemove", (e) => {
      if (!camLb.mouseDown || !camLb.open) return;
      camLb.tx = camLb.startTx + (e.clientX - camLb.startX);
      camLb.ty = camLb.startTy + (e.clientY - camLb.startY);
      _lbApplyTransform(false);
    });
    window.addEventListener("mouseup", () => { camLb.mouseDown = false; });

    window.addEventListener("keydown", (e) => {
      if (!camLb.open) return;
      if (e.key === "Escape") { e.preventDefault(); closeCamLightbox(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); _lbGoTo(camLb.index - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); _lbGoTo(camLb.index + 1); }
    });
  })();
