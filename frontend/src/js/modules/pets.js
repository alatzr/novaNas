  // =========================================================================
  // 3.7d 萌宠管家 (CATLINK 喂粮机 + 宠有引力 2S 饮水机 · 独立双设备控制台)
  // =========================================================================
  const petsState = {
    overview: null,
    activeTab: (() => {
      try { return localStorage.getItem("novanas_pets_tab") === "fountain" ? "fountain" : "feeder"; }
      catch (_) { return "feeder"; }
    })(),
    activeFeederId: "",
    activeFeeder: null,
    pgSettings: {},
    portions: 1,
    waterVol: 100,
    loading: false,
    feeding: false,
    watering: false,
    smsTimer: null,
    smsCountdown: 0,
  };

  function switchPetsTab(tab) {
    const next = tab === "fountain" ? "fountain" : "feeder";
    petsState.activeTab = next;
    try { localStorage.setItem("novanas_pets_tab", next); } catch (_) {}
    $$(".pets-dev-tab").forEach((b) => {
      const on = b.dataset.petTab === next;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("#pets-panel-feeder")?.classList.toggle("hidden", next !== "feeder");
    $("#pets-panel-fountain")?.classList.toggle("hidden", next !== "fountain");
  }

  function renderPetsOverview(ov) {
    if (!ov) return;
    petsState.overview = ov;

    // 1. Compact Pet Pill in Topbar
    const petPill = $("#pets-pet-pill");
    const pgPets = Array.isArray(ov.petgravity?.pets) ? ov.petgravity.pets : [];
    const clCats = Array.isArray(ov.catlink?.cats) ? ov.catlink.cats : [];
    if (petPill) {
      const p0 = pgPets[0] || clCats[0];
      if (p0 && (p0.name || p0.petName)) {
        const pname = p0.name || p0.petName;
        const wt = p0.weight ? ` · ${p0.weight}kg` : "";
        const img = p0.avatar ? `<img src="${esc(p0.avatar)}" alt="">` : "";
        petPill.innerHTML = `${img}<span>${esc(pname)}${esc(wt)}</span>`;
        petPill.classList.remove("hidden");
      } else {
        petPill.classList.add("hidden");
      }
    }

    // 2. CATLINK Feeder Panel
    const cl = ov.catlink || {};
    const feeders = Array.isArray(cl.feeders) ? cl.feeders : [];
    const feeder = feeders[0] || null;
    petsState.activeFeeder = feeder;

    const clDot = $("#pets-tab-cl-dot");
    const clTabMeta = $("#pets-tab-cl-meta");
    const clBadge = $("#pets-cl-badge");
    const clErr = $("#pets-cl-err");
    const clEmpty = $("#pets-cl-empty");
    const clBody = $("#pets-cl-body");

    if (clErr) {
      clErr.textContent = cl.error || "";
      clErr.classList.toggle("hidden", !cl.error);
    }

    if (!cl.configured) {
      if (clDot) clDot.className = "pets-dot";
      if (clTabMeta) clTabMeta.textContent = "未绑定";
      clEmpty?.classList.remove("hidden");
      clBody?.classList.add("hidden");
    } else if (!feeder) {
      if (clDot) clDot.className = `pets-dot ${cl.error ? "offline" : ""}`;
      if (clTabMeta) clTabMeta.textContent = cl.error ? "同步异常" : "未检测到设备";
      if (clBadge) {
        clBadge.textContent = cl.error ? "异常" : "未发现";
        clBadge.className = `pets-status-pill ${cl.error ? "offline" : ""}`;
      }
      clEmpty?.classList.add("hidden");
      clBody?.classList.remove("hidden");
    } else {
      petsState.activeFeederId = feeder.id || "";
      clEmpty?.classList.add("hidden");
      clBody?.classList.remove("hidden");

      const online = !!feeder.online;
      if (clDot) clDot.className = `pets-dot ${online ? "online" : "offline"}`;
      if (clTabMeta) {
        const wStr = feeder.weight != null && feeder.weight !== "" ? `余粮 ${feeder.weight}g` : (online ? "在线" : "离线");
        clTabMeta.textContent = wStr;
      }
      if ($("#pets-cl-name")) $("#pets-cl-name").textContent = feeder.name || "FRESH2-Standard";
      if (clBadge) {
        clBadge.textContent = online ? "在线" : "离线";
        clBadge.className = `pets-status-pill ${online ? "online" : "offline"}`;
      }

      if ($("#pets-cl-weight")) {
        $("#pets-cl-weight").textContent = feeder.weight != null && feeder.weight !== "" ? `${feeder.weight} g` : "-- g";
      }
      if ($("#pets-cl-balance")) {
        $("#pets-cl-balance").textContent = feeder.total_balance_desc || (online ? "充足" : "离线");
      }
      if ($("#pets-cl-intake")) {
        $("#pets-cl-intake").textContent = feeder.total_food_intake != null && feeder.total_food_intake !== "" ? `${feeder.total_food_intake} g` : "-- g";
      }

      const days = feeder.desiccant_days;
      const warnPill = $("#pets-cl-warn-pill");
      const desLbl = $("#lbl-cl-desiccant");
      if (days != null) {
        const low = Number(days) <= 3;
        if (warnPill) {
          warnPill.textContent = Number(days) <= 0 ? "干燥剂已到期" : `干燥剂仅剩 ${days} 天`;
          warnPill.classList.toggle("hidden", !low);
        }
        if (desLbl) {
          desLbl.textContent = Number(days) <= 0 ? "已到期" : `剩 ${days} 天`;
          desLbl.classList.toggle("pets-warn", low);
        }
      } else {
        warnPill?.classList.add("hidden");
        if (desLbl) desLbl.textContent = "--";
      }

      const setClSw = (btnId, lblId, on) => {
        $(btnId)?.classList.toggle("is-on", !!on);
        if ($(lblId)) $(lblId).textContent = on ? "已开启" : "已关闭";
      };
      setClSw("#btn-cl-timing", "#lbl-cl-timing", !!feeder.all_timing_toggle);
      setClSw("#btn-cl-lock", "#lbl-cl-lock", !!feeder.key_lock);
      setClSw("#btn-cl-night", "#lbl-cl-night", !!feeder.night_mode);

      // Scheduled timings
      const tWrap = $("#pets-cl-timings-wrap");
      const tBox = $("#pets-cl-timings");
      const timings = Array.isArray(feeder.timings) ? feeder.timings : [];
      if (tWrap && tBox) {
        if (timings.length) {
          tBox.innerHTML = timings.map((t) => {
            const hh = String(t.hour ?? "00").padStart(2, "0");
            const mm = String(t.min ?? "00").padStart(2, "0");
            const num = t.num ?? 1;
            return `<span class="pets-plan-chip">${esc(hh)}:${esc(mm)} · ${esc(num)} 份</span>`;
          }).join("");
          tWrap.classList.remove("hidden");
        } else {
          tWrap.classList.add("hidden");
        }
      }

      // Recent logs
      const logsBox = $("#pets-cl-logs");
      if (logsBox) {
        const logs = Array.isArray(feeder.logs) ? feeder.logs.slice(0, 5) : [];
        if (!logs.length) {
          logsBox.innerHTML = `<div class="pets-muted-note">暂无进食记录</div>`;
        } else {
          logsBox.innerHTML = logs.map((l) => {
            const desc = [l.event, l.secondSection || l.firstSection].filter(Boolean).join(" · ") || "进食记录";
            return `<div class="pets-log-row"><span class="pets-log-main">${esc(desc)}</span><span class="pets-log-time">${esc(l.time || "")}</span></div>`;
          }).join("");
        }
      }
    }

    // 3. PetGravity Water Fountain 2S Panel
    const pg = ov.petgravity || {};
    const gw = pg.gateway || {};
    const ft = pg.fountain || {};
    const pgDot = $("#pets-tab-pg-dot");
    const pgTabMeta = $("#pets-tab-pg-meta");
    const pgBadge = $("#pets-pg-badge");
    const pgErr = $("#pets-pg-err");
    const pgEmpty = $("#pets-pg-empty");
    const pgBody = $("#pets-pg-body");

    const pgOnline = ft.online === true || gw.online === true;

    if (pgErr) {
      pgErr.textContent = pg.error || "";
      pgErr.classList.toggle("hidden", !pg.error);
    }

    if (!pg.logged_in) {
      if (pgDot) pgDot.className = `pets-dot ${gw.online === true ? "online" : ""}`;
      if (pgTabMeta) pgTabMeta.textContent = "待登录";
      pgEmpty?.classList.remove("hidden");
      pgBody?.classList.add("hidden");
    } else {
      pgEmpty?.classList.add("hidden");
      pgBody?.classList.remove("hidden");

      const td = ft.today || {};
      const an = ft.analysis || {};
      const vol = td.drinkVolumeTotal ?? an.todayDrinkVolume;
      const cnt = td.drinkTimeTotal ?? an.todayDrinkCount;
      const replVol = td.replVolumeTotal;

      if (pgDot) pgDot.className = `pets-dot ${pgOnline ? "online" : "offline"}`;
      if (pgTabMeta) pgTabMeta.textContent = vol != null ? `今日 ${vol} mL` : (pgOnline ? "在线" : "离线");
      if ($("#pets-pg-name")) $("#pets-pg-name").textContent = ft.name || "倾倒式智能饮水机 2S";
      if (pgBadge) {
        pgBadge.textContent = pgOnline ? "在线" : "离线";
        pgBadge.className = `pets-status-pill ${pgOnline ? "online" : "offline"}`;
      }

      if ($("#pets-pg-drink-vol")) $("#pets-pg-drink-vol").textContent = vol != null ? `${vol} mL` : "-- mL";
      if ($("#pets-pg-drink-cnt")) $("#pets-pg-drink-cnt").textContent = cnt != null ? `${cnt} 次` : "-- 次";
      if ($("#pets-pg-repl")) $("#pets-pg-repl").textContent = replVol != null ? `${replVol} mL` : "-- mL";

      const st = (ft.settings && typeof ft.settings === "object") ? ft.settings : {};
      petsState.pgSettings = st;

      // Sync remote dispense volume pills
      const cfgVol = Number(st.remoteDischarge?.volume || 0);
      if (cfgVol >= 60 && cfgVol <= 200) {
        petsState.waterVol = cfgVol;
      }
      $$("#pets-pg-vol-pills [data-pg-vol]").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.pgVol) === Number(petsState.waterVol));
      });

      const setPgSw = (btnId, lblId, on, onText = "已开启", offText = "已关闭") => {
        $(btnId)?.classList.toggle("is-on-cyan", !!on);
        if ($(lblId)) $(lblId).textContent = on ? onText : offText;
      };
      const heatOn = !!st.autoHeating?.enable;
      const heatTarget = st.autoHeating?.target ?? 35;
      setPgSw("#btn-pg-heat", "#lbl-pg-heat", heatOn, `${heatTarget}°C`, "已关闭");
      setPgSw("#btn-pg-repl", "#lbl-pg-repl", !!st.autoWaterReplenish?.enable);
      setPgSw("#btn-pg-sense", "#lbl-pg-sense", !!st.sensingWater?.enable);
      setPgSw("#btn-pg-beep", "#lbl-pg-beep", !!st.beep?.enable, "开启", "静音");
      setPgSw("#btn-pg-lock", "#lbl-pg-lock", !!st.childLock?.enable);

      $$("#pets-pg-temp-pills [data-pg-temp]").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.pgTemp) === Number(heatTarget));
      });
      const curInterval = st.timedWaterDischarge?.interval?.interval;
      $$("#pets-pg-interval-pills [data-pg-int]").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.pgInt) === Number(curInterval));
      });

      // 7-day drinking sparkline
      const trWrap = $("#pets-pg-trend-wrap");
      const trBox = $("#pets-pg-trend");
      const daily = Array.isArray(an.last7Days?.dailyList) ? an.last7Days.dailyList.slice(-7) : [];
      if (trWrap && trBox) {
        if (daily.length) {
          const maxV = Math.max(10, ...daily.map((d) => Number(d.drinkMilliliters || 0)));
          trBox.innerHTML = daily.map((d) => {
            const v = Number(d.drinkMilliliters || 0);
            const h = Math.max(5, Math.round((v / maxV) * 52));
            const dayLbl = String(d.date || "").slice(5);
            return `
              <div class="pets-spark-col" title="${esc(d.date || "")}：${v} mL（${d.drinkCount || 0} 次）">
                <span class="pets-spark-val">${v > 0 ? v : ""}</span>
                <div class="pets-spark-bar" style="height:${h}px;"></div>
                <span class="pets-spark-day">${esc(dayLbl)}</span>
              </div>`;
          }).join("");
          trWrap.classList.remove("hidden");
        } else {
          trWrap.classList.add("hidden");
        }
      }
    }
  }

  async function loadPetsPage(force = false) {
    if (petsState.loading && !force) return;
    petsState.loading = true;
    const btn = $("#btn-pets-refresh");
    if (btn) btn.disabled = true;
    try {
      const ov = await api("/api/pets/overview" + (force ? "?force=1" : ""));
      renderPetsOverview(ov);
    } catch (err) {
      toast(err.message || "加载萌宠设备失败");
    } finally {
      petsState.loading = false;
      if (btn) btn.disabled = false;
    }
  }

  async function triggerQuickFeed(portions = 1, deviceId = "") {
    if (petsState.feeding) return;
    petsState.feeding = true;
    const btn = $("#btn-pets-feed-now");
    const prevTxt = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "出粮中...";
    }
    try {
      const res = await api("/api/pets/catlink/feed", {
        method: "POST",
        body: JSON.stringify({
          device_id: deviceId || petsState.activeFeederId || "",
          portions: Math.max(1, Math.min(5, Number(portions) || 1)),
        }),
      });
      if (res.overview) renderPetsOverview(res.overview);
      toast(`已下发 ${res.portions} 份出粮指令 🐱`);
    } catch (err) {
      toast(err.message || "出粮失败，请检查设备状态");
    } finally {
      petsState.feeding = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevTxt || "立即出粮";
      }
    }
  }

  async function triggerWaterOut(mode = "pour", btnEl = null) {
    if (petsState.watering) return;
    if (mode === "tip_only" && !confirm("确定只倾倒水碗旧水、不注新水吗？")) return;
    petsState.watering = true;
    const btn = btnEl || $("#btn-pg-water-out");
    const otherBtn = mode === "pour" ? $("#btn-pg-tip-only") : $("#btn-pg-water-out");
    const prevTxt = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = mode === "tip_only" ? "倾倒中..." : "倾倒出水中...";
    }
    if (otherBtn) otherBtn.disabled = true;
    try {
      const body = mode === "pour" ? { mode: "pour", volume: petsState.waterVol } : { mode: "tip_only" };
      const res = await api("/api/pets/petgravity/water-out", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.overview) renderPetsOverview(res.overview);
      toast(mode === "tip_only" ? "已下发只倾倒指令 💧" : `已下发倾倒出水指令（${petsState.waterVol} mL）💧`);
    } catch (err) {
      toast(err.message || "倾倒出水指令下发失败");
    } finally {
      petsState.watering = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevTxt || (mode === "tip_only" ? "只倾倒" : "立即倾倒出水");
      }
      if (otherBtn) otherBtn.disabled = false;
    }
  }

  async function sendCatlinkControl(action, value, btnEl) {
    if (btnEl) btnEl.disabled = true;
    try {
      const res = await api("/api/pets/catlink/control", {
        method: "POST",
        body: JSON.stringify({
          device_id: petsState.activeFeederId || "",
          action,
          value,
        }),
      });
      if (res.overview) renderPetsOverview(res.overview);
      toast("喂粮机设置已同步");
    } catch (err) {
      toast(err.message || "喂粮机控制失败");
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  async function savePetGravityPatch(patch, btnEl, okMsg = "饮水机设置已同步") {
    if (btnEl) btnEl.disabled = true;
    try {
      const res = await api("/api/pets/petgravity/setting", {
        method: "POST",
        body: JSON.stringify({ patch }),
      });
      if (res.overview) renderPetsOverview(res.overview);
      toast(okMsg);
    } catch (err) {
      toast(err.message || "饮水机设置保存失败");
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  function openPetsBindModal() {
    const pub = petsState.overview?.config || {};
    const cl = pub.catlink || {};
    const pg = pub.petgravity || {};

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.66);backdrop-filter:blur(8px);padding:16px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(460px,95vw);max-height:88dvh;overflow-y:auto;border-radius:20px;background:rgba(16,18,25,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.74);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:14px";
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="font-size:15.5px;font-weight:700;color:#f0d9ab;">账号与设备设置</div>
        <button type="button" class="icon-btn pm-close">✕</button>
      </div>

      <div style="padding:12px;border-radius:14px;background:rgba(212,180,131,.07);border:1px solid rgba(212,180,131,.24);display:flex;flex-direction:column;gap:9px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <b style="font-size:13.5px;color:#f0d9ab;">CATLINK 自动喂粮机</b>
          ${cl.configured ? `<button type="button" class="btn btn-xs btn-soft pm-cl-unbind">解绑</button>` : ""}
        </div>
        <div style="font-size:11.5px;color:rgba(245,242,235,.62);">支持主号或共享小号登录；国内账号推荐选择「上海节点」。</div>
        <div style="display:grid;grid-template-columns:86px 1fr;gap:8px;">
          <input type="text" class="input-field pm-cl-iac" value="${esc(cl.phone_iac || "86")}" placeholder="区号 86" />
          <input type="tel" class="input-field pm-cl-phone" placeholder="${cl.phone_masked ? "当前: " + esc(cl.phone_masked) : "CATLINK 手机号"}" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 118px;gap:8px;">
          <input type="password" class="input-field pm-cl-pwd" placeholder="${cl.configured ? "留空则保留原密码" : "CATLINK 登录密码"}" autocomplete="off" />
          <select class="input-field pm-cl-region">
            <option value="china"${(cl.region || "china") === "china" ? " selected" : ""}>上海节点(推荐)</option>
            <option value="global"${cl.region === "global" ? " selected" : ""}>通用节点</option>
            <option value="singapore"${cl.region === "singapore" ? " selected" : ""}>新加坡</option>
            <option value="usa"${cl.region === "usa" ? " selected" : ""}>北美</option>
          </select>
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-sm btn-primary pm-cl-save">登录并保存</button>
        </div>
      </div>

      <div style="padding:12px;border-radius:14px;background:rgba(56,189,248,.06);border:1px solid rgba(56,189,248,.24);display:flex;flex-direction:column;gap:9px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <b style="font-size:13.5px;color:#7dd3fc;">宠有引力 饮水机 2S 与网关</b>
          ${pg.logged_in ? `<button type="button" class="btn btn-xs btn-soft pm-pg-unbind">退出账号</button>` : ""}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input type="text" class="input-field pm-pg-gwmac" value="${esc(pg.gateway_mac || "")}" placeholder="网关 MAC" />
          <input type="text" class="input-field pm-pg-gwip" value="${esc(pg.gateway_ip || "")}" placeholder="网关局域网 IP" />
        </div>
        <input type="text" class="input-field pm-pg-ftmac" value="${esc(pg.fountain_mac || "")}" placeholder="饮水机 2S MAC" />
        <input type="password" class="input-field pm-pg-tok" placeholder="${pg.logged_in ? "已登录（可留空或粘贴新 Token）" : "可选：粘贴 Token（或在饮水机页短信登录）"}" autocomplete="off" />
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-sm btn-soft pm-pg-save">保存设备信息</button>
        </div>
      </div>
    `;

    const close = () => box.remove();
    panel.querySelector(".pm-close").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };

    panel.querySelector(".pm-cl-save").onclick = async (e) => {
      const b = e.currentTarget;
      const phone = panel.querySelector(".pm-cl-phone").value.trim();
      const pwd = panel.querySelector(".pm-cl-pwd").value;
      const iac = panel.querySelector(".pm-cl-iac").value.trim() || "86";
      const region = panel.querySelector(".pm-cl-region").value;
      if (!phone) return toast("请输入 CATLINK 手机号");
      b.disabled = true;
      b.textContent = "登录中...";
      try {
        const res = await api("/api/pets/catlink/config", {
          method: "POST",
          body: JSON.stringify({ phone, password: pwd, phone_iac: iac, region, default_portions: petsState.portions }),
        });
        renderPetsOverview(res.overview);
        toast("CATLINK 登录成功");
        close();
      } catch (err) {
        toast(err.message || "CATLINK 登录失败");
      } finally {
        b.disabled = false;
        b.textContent = "登录并保存";
      }
    };

    panel.querySelector(".pm-cl-unbind")?.addEventListener("click", async () => {
      if (!confirm("确定解绑 CATLINK 账号吗？")) return;
      try {
        const res = await api("/api/pets/catlink/disconnect", { method: "POST", body: "{}" });
        renderPetsOverview(res.overview);
        toast("已解绑 CATLINK");
        close();
      } catch (err) { toast(err.message || "操作失败"); }
    });

    panel.querySelector(".pm-pg-save").onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        const res = await api("/api/pets/petgravity/config", {
          method: "POST",
          body: JSON.stringify({
            gateway_mac: panel.querySelector(".pm-pg-gwmac").value.trim(),
            gateway_ip: panel.querySelector(".pm-pg-gwip").value.trim(),
            fountain_mac: panel.querySelector(".pm-pg-ftmac").value.trim(),
            token: panel.querySelector(".pm-pg-tok").value.trim(),
          }),
        });
        renderPetsOverview(res.overview);
        toast("宠有引力设备信息已保存");
        close();
      } catch (err) {
        toast(err.message || "保存失败");
      } finally {
        b.disabled = false;
      }
    };

    panel.querySelector(".pm-pg-unbind")?.addEventListener("click", async () => {
      if (!confirm("确定退出宠有引力云账号吗？")) return;
      try {
        const res = await api("/api/pets/petgravity/disconnect", { method: "POST", body: "{}" });
        renderPetsOverview(res.overview);
        toast("已退出宠有引力云账号");
        close();
      } catch (err) { toast(err.message || "操作失败"); }
    });

    box.appendChild(panel);
    document.body.appendChild(box);
  }

  // Initialize tab state
  switchPetsTab(petsState.activeTab);

  // Device tab switching
  $$(".pets-dev-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchPetsTab(btn.dataset.petTab));
  });

  // Topbar & bind actions
  $("#btn-pets-open-cam")?.addEventListener("click", () => switchPage("camera"));
  $("#btn-pets-refresh")?.addEventListener("click", () => loadPetsPage(true));
  $("#btn-pets-bind")?.addEventListener("click", () => openPetsBindModal());
  $("#btn-pets-cl-bind-inline")?.addEventListener("click", () => openPetsBindModal());

  // Feeder portion selector & feed button
  $("#pets-portion-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-portions]");
    if (!btn) return;
    petsState.portions = Math.max(1, Math.min(5, Number(btn.dataset.portions) || 1));
    $$("#pets-portion-pills [data-portions]").forEach((b) => b.classList.toggle("active", b === btn));
  });
  $("#btn-pets-feed-now")?.addEventListener("click", () => {
    triggerQuickFeed(petsState.portions, petsState.activeFeederId);
  });

  // CATLINK switches
  $("#btn-cl-timing")?.addEventListener("click", (e) => {
    sendCatlinkControl("all_timing", !petsState.activeFeeder?.all_timing_toggle, e.currentTarget);
  });
  $("#btn-cl-lock")?.addEventListener("click", (e) => {
    sendCatlinkControl("key_lock", !petsState.activeFeeder?.key_lock, e.currentTarget);
  });
  $("#btn-cl-night")?.addEventListener("click", (e) => {
    sendCatlinkControl("night_mode", !petsState.activeFeeder?.night_mode, e.currentTarget);
  });
  $("#btn-cl-desiccant")?.addEventListener("click", (e) => {
    if (!confirm("确定已更换新干燥剂并重置倒计时吗？")) return;
    sendCatlinkControl("desiccant_reset", true, e.currentTarget);
  });

  // PetGravity water-out volume & buttons
  $("#pets-pg-vol-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pg-vol]");
    if (!btn) return;
    petsState.waterVol = Number(btn.dataset.pgVol) || 100;
    $$("#pets-pg-vol-pills [data-pg-vol]").forEach((b) => b.classList.toggle("active", b === btn));
  });
  $("#btn-pg-water-out")?.addEventListener("click", (e) => triggerWaterOut("pour", e.currentTarget));
  $("#btn-pg-tip-only")?.addEventListener("click", (e) => triggerWaterOut("tip_only", e.currentTarget));

  // PetGravity 2S switches
  $$("[data-pg-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.pgToggle;
      if (!key) return;
      const cur = !!(petsState.pgSettings[key]?.enable);
      const patch = {};
      patch[key] = { enable: !cur };
      savePetGravityPatch(patch, btn);
    });
  });

  $("#pets-pg-temp-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pg-temp]");
    if (!btn) return;
    const temp = Number(btn.dataset.pgTemp || 35);
    savePetGravityPatch({ autoHeating: { enable: true, target: temp } }, btn, `已设置加热温度 ${temp}°C`);
  });

  $("#pets-pg-interval-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pg-int]");
    if (!btn) return;
    const mins = Number(btn.dataset.pgInt || 360);
    savePetGravityPatch({ timedWaterDischarge: { mode: 1, interval: { interval: mins } } }, btn, `已设置每 ${mins / 60} 小时定时换水`);
  });

  // PetGravity SMS login
  $("#btn-pets-pg-sms")?.addEventListener("click", async (e) => {
    if (petsState.smsCountdown > 0) return;
    const phone = ($("#pets-pg-phone")?.value || "").trim();
    if (!phone) return toast("请先输入宠有引力 App 手机号");
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api("/api/pets/petgravity/sms", { method: "POST", body: JSON.stringify({ phone }) });
      toast("短信验证码已发送");
      petsState.smsCountdown = 60;
      clearInterval(petsState.smsTimer);
      btn.textContent = "60s";
      petsState.smsTimer = setInterval(() => {
        petsState.smsCountdown--;
        if (petsState.smsCountdown <= 0) {
          clearInterval(petsState.smsTimer);
          btn.disabled = false;
          btn.textContent = "发验证码";
        } else {
          btn.textContent = `${petsState.smsCountdown}s`;
        }
      }, 1000);
    } catch (err) {
      btn.disabled = false;
      toast(err.message || "验证码发送失败");
    }
  });

  $("#btn-pets-pg-login")?.addEventListener("click", async (e) => {
    const phone = ($("#pets-pg-phone")?.value || "").trim();
    const code = ($("#pets-pg-code")?.value || "").trim();
    if (!phone || !code) return toast("请输入手机号与验证码");
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "登录中...";
    try {
      const res = await api("/api/pets/petgravity/login", {
        method: "POST",
        body: JSON.stringify({ phone, code }),
      });
      if ($("#pets-pg-code")) $("#pets-pg-code").value = "";
      renderPetsOverview(res.overview);
      toast("宠有引力登录成功");
    } catch (err) {
      toast(err.message || "短信验证码登录失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "登录同步";
    }
  });

  // Expose hooks for router & camera quick-feed button
  window.loadPetsPage = loadPetsPage;
  window.triggerQuickPetFeed = triggerQuickFeed;
