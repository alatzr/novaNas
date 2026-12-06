  // =====================================================================
  // Fitness & Diet Center (Home Beginner Coach + Photo Scan + Pro Tracker)
  // =====================================================================
  const fitState = {
    date: "",
    tab: "overview",
    dash: null,
    mealType: "lunch",
    foodCat: "全部",
    aiHint: "auto",
    photoDataUrl: "",
    pendingParsed: null,
    restEndAt: 0,
    restTotalSec: 60,
    restTimer: null,
    profileOpenedOnce: false,
  };

  function fitTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function fitShiftDate(iso, deltaDays) {
    const [y, m, day] = (iso || fitTodayISO()).split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, (day || 1) + deltaDays);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  function playFitRestBeep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const now = ctx.currentTime;
      [587.3, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.16);
        g.gain.setValueAtTime(0.001, now + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.16, now + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.22);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.24);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {}
  }

  function stopFitRestTimer() {
    if (fitState.restTimer) {
      clearInterval(fitState.restTimer);
      fitState.restTimer = null;
    }
    fitState.restEndAt = 0;
    $("#fit-rest-bar")?.classList.add("hidden");
  }

  function startFitRestTimer(sec = 60, label = "组间休息倒计时") {
    const total = Math.max(10, Math.min(300, Number(sec) || 60));
    fitState.restTotalSec = total;
    fitState.restEndAt = Date.now() + total * 1000;
    if ($("#fit-rest-label")) $("#fit-rest-label").textContent = label;
    $("#fit-rest-bar")?.classList.remove("hidden");
    if (fitState.restTimer) clearInterval(fitState.restTimer);
    const tick = () => {
      const remMs = fitState.restEndAt - Date.now();
      if (remMs <= 0) {
        stopFitRestTimer();
        try { navigator.vibrate?.([180, 80, 180]); } catch {}
        playFitRestBeep();
        toast("休息结束，开始下一组！");
        return;
      }
      const remSec = Math.ceil(remMs / 1000);
      const mm = String(Math.floor(remSec / 60)).padStart(2, "0");
      const ss = String(remSec % 60).padStart(2, "0");
      if ($("#fit-rest-clock")) $("#fit-rest-clock").textContent = `${mm}:${ss}`;
      const pct = Math.max(0, Math.min(100, (remMs / (fitState.restTotalSec * 1000)) * 100));
      if ($("#fit-rest-fill")) $("#fit-rest-fill").style.width = `${pct}%`;
    };
    tick();
    fitState.restTimer = setInterval(tick, 200);
  }

  function compressMealPhoto(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("无法解码图片"));
        img.onload = () => {
          const maxSide = 1024;
          let w = img.width;
          let h = img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
            else { w = Math.round((w * maxSide) / h); h = maxSide; }
          }
          const cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          resolve({ dataUrl: cv.toDataURL("image/jpeg", 0.82), w, h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function switchFitTab(tab) {
    fitState.tab = ["overview", "diet", "workout", "trend"].includes(tab) ? tab : "overview";
    $$("#fit-tabs .lt-tab").forEach((b) => b.classList.toggle("active", b.dataset.fitTab === fitState.tab));
    $$(".fit-tab-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `fit-tab-${fitState.tab}`));
    if (fitState.tab === "trend" && fitState.dash) renderFitnessCharts(fitState.dash);
  }

  function fillFitProfileForm(prof, targets) {
    if (!prof) return;
    if ($("#fit-p-gender")) $("#fit-p-gender").value = prof.gender || "male";
    if ($("#fit-p-age")) $("#fit-p-age").value = prof.age || 25;
    if ($("#fit-p-height")) $("#fit-p-height").value = prof.height_cm || 175;
    if ($("#fit-p-weight")) $("#fit-p-weight").value = prof.weight_kg || 70;
    if ($("#fit-p-goal")) $("#fit-p-goal").value = prof.goal || "cut";
    if ($("#fit-p-activity")) $("#fit-p-activity").value = prof.activity || "light";
    if ($("#fit-p-days")) $("#fit-p-days").value = prof.weekly_days || 3;
    const isCustom = !!prof.custom_targets;
    if ($("#fit-p-custom")) $("#fit-p-custom").checked = isCustom;
    $("#fit-p-custom-row")?.classList.toggle("hidden", !isCustom);
    if (targets) {
      if ($("#fit-p-cal")) $("#fit-p-cal").value = targets.calorie_target;
      if ($("#fit-p-pro")) $("#fit-p-pro").value = targets.protein_g;
      if ($("#fit-p-carb")) $("#fit-p-carb").value = targets.carbs_g;
      if ($("#fit-p-fat")) $("#fit-p-fat").value = targets.fat_g;
      if ($("#fit-p-water")) $("#fit-p-water").value = targets.water_ml;
      if ($("#fit-p-bmr-hint")) {
        $("#fit-p-bmr-hint").textContent = `估算基础代谢 ${targets.bmr} kcal · 每日总消耗约 ${targets.tdee} kcal · 当前推荐摄入 ${targets.calorie_target} kcal`;
      }
    }
  }

  function renderFitnessFoodLib() {
    const box = $("#fit-foodlib-grid");
    const dash = fitState.dash;
    if (!box || !dash) return;
    const q = ($("#fit-food-search")?.value || "").trim().toLowerCase();
    const mult = parseFloat($("#fit-food-mult")?.value || "1") || 1;
    const list = (dash.food_library || []).filter((f) => {
      if (fitState.foodCat === "自定义") {
        if (!f.custom) return false;
      } else if (fitState.foodCat !== "全部" && f.cat !== fitState.foodCat) {
        return false;
      }
      if (q && !`${f.name} ${f.unit} ${f.cat}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!list.length) {
      box.innerHTML = `<div class="muted-text" style="grid-column:1/-1;padding:12px;text-align:center;font-size:12px;">没有匹配的食物</div>`;
      return;
    }
    box.innerHTML = list.map((f) => {
      const kcal = Math.round((f.kcal || 0) * mult);
      const pro = Math.round((f.protein || 0) * mult * 10) / 10;
      const unitTxt = mult === 1 ? f.unit : `${mult} × ${f.unit}`;
      const lt = f.light || "green";
      const ltTitle = lt === "green" ? "绿灯推荐" : (lt === "red" ? "红灯控量" : "黄灯适量");
      return `
        <button type="button" class="fit-food-tile" data-fid="${escapeHtml(f.id)}">
          <div class="fit-food-tile-name">
            <span><i class="fit-light-dot ${lt}" title="${ltTitle}"></i>${escapeHtml(f.name)}</span>
            <span style="color:#f3dfb8;">${kcal}</span>
          </div>
          <div class="fit-food-tile-sub">${escapeHtml(unitTxt)} · 蛋白 ${pro}g</div>
        </button>
      `;
    }).join("");
    box.querySelectorAll(".fit-food-tile").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const f = (dash.food_library || []).find((x) => x.id === btn.dataset.fid);
        if (!f) return;
        const m = parseFloat($("#fit-food-mult")?.value || "1") || 1;
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({
              action: "add",
              date: fitState.date,
              items: [{
                meal_type: fitState.mealType,
                name: f.name,
                portion: m === 1 ? f.unit : `${m}×${f.unit}`,
                kcal: Math.round((f.kcal || 0) * m),
                protein: Math.round((f.protein || 0) * m * 10) / 10,
                carbs: Math.round((f.carbs || 0) * m * 10) / 10,
                fat: Math.round((f.fat || 0) * m * 10) / 10,
              }],
            }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`已添加「${f.name}」`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  const fitMealLabels = [
    ["breakfast", "早餐"],
    ["lunch", "午餐"],
    ["dinner", "晚餐"],
    ["snack", "加餐 / 饮品"],
  ];

  function renderFitnessMeals(dash) {
    const box = $("#fit-meals-groups");
    if (!box) return;
    const meals = dash.meals || [];
    box.innerHTML = fitMealLabels.map(([key, title]) => {
      const items = meals.filter((m) => (m.meal_type || "lunch") === key);
      const sumKcal = Math.round(items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
      const sumPro = Math.round(items.reduce((a, x) => a + (Number(x.protein) || 0), 0) * 10) / 10;
      const rows = items.length ? items.map((m) => `
        <div class="fit-meal-row">
          <div class="fit-meal-row-l">
            <div class="fit-meal-name"><i class="fit-light-dot ${escapeHtml(m.light || "green")}"></i>${escapeHtml(m.name)} <span class="fit-dim">${escapeHtml(m.portion || "")}</span></div>
            <div class="fit-meal-meta">${Math.round(m.kcal || 0)} kcal · 蛋白 ${m.protein || 0}g · 碳水 ${m.carbs || 0}g · 脂肪 ${m.fat || 0}g</div>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-ghost fit-meal-edit" data-mid="${escapeHtml(m.id)}">改</button>
            <button type="button" class="btn btn-xs btn-ghost fit-meal-fav" data-mid="${escapeHtml(m.id)}" title="收藏到常用食物库">收藏</button>
            <button type="button" class="btn btn-xs btn-ghost fit-meal-del" data-mid="${escapeHtml(m.id)}">删</button>
          </div>
        </div>
      `).join("") : `<div class="muted-text" style="font-size:12px;padding:8px 0;">暂无记录</div>`;
      return `
        <div class="fit-meal-group">
          <div class="fit-card-head" style="margin-bottom:4px;">
            <div class="fit-card-title">${title}</div>
            <span class="ais-mono" style="font-size:11.5px;color:#f3dfb8;">${sumKcal} kcal · 蛋白 ${sumPro}g</span>
          </div>
          ${rows}
        </div>
      `;
    }).join("");

    box.querySelectorAll(".fit-meal-edit").forEach((b) => {
      b.addEventListener("click", () => {
        const m = meals.find((x) => x.id === b.dataset.mid);
        if (!m) return;
        fitState.mealType = m.meal_type || "lunch";
        $$("#fit-meal-type-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.mtype === fitState.mealType));
        if ($("#fit-mm-id")) $("#fit-mm-id").value = m.id;
        if ($("#fit-mm-title")) $("#fit-mm-title").textContent = `修改饮食条目 · ${m.name}`;
        if ($("#btn-fit-mm-submit")) $("#btn-fit-mm-submit").textContent = "保存修改";
        $("#fit-mm-name").value = m.name || "";
        $("#fit-mm-portion").value = m.portion || "1份";
        $("#fit-mm-kcal").value = m.kcal ?? 0;
        $("#fit-mm-pro").value = m.protein ?? 0;
        $("#fit-mm-carb").value = m.carbs ?? 0;
        $("#fit-mm-fat").value = m.fat ?? 0;
        $("#fit-manual-meal-form")?.classList.remove("hidden");
        $("#fit-manual-meal-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
    box.querySelectorAll(".fit-meal-del").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({ action: "delete", date: fitState.date, id: b.dataset.mid }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
        } catch (ex) { toast(ex.message); }
      });
    });
    box.querySelectorAll(".fit-meal-fav").forEach((b) => {
      b.addEventListener("click", async () => {
        const m = meals.find((x) => x.id === b.dataset.mid);
        if (!m) return;
        try {
          const res = await api("/api/fitness/meal", {
            method: "POST",
            body: JSON.stringify({ action: "save_food", food: { name: m.name, unit: m.portion || "1份", kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat } }),
          });
          if (res.food_library && fitState.dash) {
            fitState.dash.food_library = res.food_library;
            renderFitnessFoodLib();
          }
          toast(`已将「${m.name}」收藏到常用食物库`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitnessWorkouts(dash) {
    const planBox = $("#fit-plans-grid");
    const wkBox = $("#fit-workouts-list");
    const guides = dash.exercise_guides || {};
    const prs = dash.prs || {};

    if (planBox) {
      planBox.innerHTML = (dash.plans || []).map((pl) => {
        const exNames = (pl.exercises || []).map((e) => e.name).slice(0, 5).join(" · ");
        return `
          <div class="fit-plan-card">
            <div class="fit-card-head" style="margin:0;">
              <div class="fit-card-title">${escapeHtml(pl.name)}</div>
              <span class="ais-gold-tag">${escapeHtml(pl.level || "居家课表")}</span>
            </div>
            <div class="fit-card-sub" style="margin:0;">${escapeHtml(pl.desc || "")}</div>
            <div class="ais-mono-sub" style="margin:0;">约 ${pl.duration_min || 25} 分钟 · 约消耗 ${pl.est_kcal || 180} kcal</div>
            <div class="fit-meal-meta">${escapeHtml(exNames)}${(pl.exercises || []).length > 5 ? " ..." : ""}</div>
            <div class="btn-group" style="margin-top:auto;padding-top:4px;justify-content:flex-end;">
              ${pl.custom ? `<button type="button" class="btn btn-xs btn-ghost fit-plan-del" data-plid="${escapeHtml(pl.id)}">删</button>` : ""}
              <button type="button" class="btn btn-xs btn-soft fit-plan-start" data-plid="${escapeHtml(pl.id)}">加入列表</button>
              <button type="button" class="btn btn-xs btn-primary fit-plan-guided" data-plid="${escapeHtml(pl.id)}">▶ 沉浸跟练</button>
            </div>
          </div>
        `;
      }).join("");

      planBox.querySelectorAll(".fit-plan-guided").forEach((btn) => {
        btn.addEventListener("click", () => startPlanWithGuidedPlayer(btn.dataset.plid));
      });
      planBox.querySelectorAll(".fit-plan-start").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const pl = (dash.plans || []).find((x) => x.id === btn.dataset.plid);
          if (!pl) return;
          try {
            const res = await api("/api/fitness/workout", {
              method: "POST",
              body: JSON.stringify({
                action: "save",
                date: fitState.date,
                source: "plan",
                workout: {
                  title: pl.name,
                  kind: "strength",
                  duration_min: pl.duration_min || 25,
                  est_kcal: pl.est_kcal || 180,
                  exercises: JSON.parse(JSON.stringify(pl.exercises || [])),
                },
              }),
            });
            if (res.dashboard) renderFitnessDashboard(res.dashboard);
            toast(`已开启「${pl.name}」，完成每组后点 ✓ 自动倒计时休息！`);
            $("#fit-workouts-list")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          } catch (ex) { toast(ex.message); }
        });
      });
      planBox.querySelectorAll(".fit-plan-del").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("确定删除这套自定义课表吗？")) return;
          await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "delete_template", id: btn.dataset.plid }) });
          loadFitnessDashboard(fitState.date);
        });
      });
    }

    if (!wkBox) return;
    const list = dash.workouts || [];
    if ($("#fit-wk-today-meta")) {
      const s = dash.summary || {};
      $("#fit-wk-today-meta").textContent = list.length
        ? `今日 ${list.length} 次训练 · 已完成 ${s.done_sets}/${s.total_sets} 组 · 估算消耗 ${s.kcal_out} kcal${s.total_volume > 0 ? ` · 总容量 ${s.total_volume} kg` : ""}`
        : "还没有今日训练，点上方课表「一键开始跟练」或下方记录有氧即可开始";
    }
    if (!list.length) {
      wkBox.innerHTML = `<div class="ais-empty">今日尚未开始训练。小白建议先点上方「居家零器械 · 全身激活」，25 分钟即可完成全身打卡。</div>`;
      return;
    }

    wkBox.innerHTML = list.map((wk) => {
      const cardioHtml = (wk.cardio || []).length ? `
        <div class="fit-ex-block">
          <div class="fit-ex-head"><span class="fit-card-title" style="font-size:13px;">有氧 / 跟练项目</span></div>
          ${(wk.cardio || []).map((c) => `
            <div class="fit-meal-row">
              <div class="fit-meal-name">${escapeHtml(c.name)}</div>
              <span class="ais-gold-tag">${c.minutes} 分钟 · ${c.kcal || 0} kcal</span>
            </div>
          `).join("")}
        </div>
      ` : "";

      const lastMap = dash.last_exercise_map || {};
      const exHtml = (wk.exercises || []).map((ex, ei) => {
        const g = guides[ex.name] || (ex.cue ? { cue: ex.cue, breath: ex.breath || "" } : null);
        const pr = prs[ex.name];
        const prev = lastMap[ex.name];
        const prTxt = pr ? (pr.max_weight > 0 ? `PR ${pr.max_weight}kg` : `最多 ${pr.max_reps}次`) : "";
        const prevTxt = prev ? `上次 ${prev.weight > 0 ? `${prev.weight}kg×` : ""}${prev.reps}${ex.timed ? "秒" : "次"}` : "";
        const setsHtml = (ex.sets || []).map((s, si) => `
          <div class="fit-set-row" data-wkid="${escapeHtml(wk.id)}" data-ei="${ei}" data-si="${si}">
            <span class="fit-set-idx">第 ${si + 1} 组</span>
            <input type="number" step="0.5" min="0" class="field-input fit-set-inp fit-set-w" value="${s.weight || 0}" title="重量 kg（徒手为 0）" />
            <input type="number" step="1" min="0" class="field-input fit-set-inp fit-set-r" value="${s.reps || 0}" title="次数或秒数" />
            <button type="button" class="fit-set-chk ${s.done ? "done" : ""}">${s.done ? "✓ 完成" : "打勾"}</button>
          </div>
        `).join("");
        return `
          <div class="fit-ex-block">
            <div class="fit-ex-head">
              <div class="ais-card-left">
                <span class="fit-card-title" style="font-size:13px;">${escapeHtml(ex.name)}</span>
                <span class="ais-soft-tag">${escapeHtml(ex.group || "全身")}</span>
                ${prTxt ? `<span class="ais-soft-tag ok">${escapeHtml(prTxt)}</span>` : ""}
                ${prevTxt ? `<span class="fit-prev-hint">${escapeHtml(prevTxt)}</span>` : ""}
              </div>
              <div class="btn-group">
                ${g ? `<button type="button" class="btn btn-xs btn-soft fit-cue-btn" data-cue-target="cue_${escapeHtml(wk.id)}_${ei}">动作要领</button>` : ""}
                <button type="button" class="btn btn-xs btn-ghost fit-add-set-btn" data-wkid="${escapeHtml(wk.id)}" data-ei="${ei}">＋ 加一组</button>
              </div>
            </div>
            ${g ? `<div id="cue_${escapeHtml(wk.id)}_${ei}" class="fit-ex-cue hidden"><strong>要点：</strong>${escapeHtml(g.cue)}<br/><strong>呼吸：</strong>${escapeHtml(g.breath)}</div>` : ""}
            <div class="fit-set-row" style="margin-bottom:4px;opacity:0.55;font-size:10.5px;">
              <span style="text-align:center;">组次</span>
              <span style="text-align:center;">重量 (kg / 0徒手)</span>
              <span style="text-align:center;">次数 / 秒</span>
              <span style="text-align:center;">打卡</span>
            </div>
            ${setsHtml}
          </div>
        `;
      }).join("");

      return `
        <div class="fit-wk-card" data-wk-card="${escapeHtml(wk.id)}">
          <div class="fit-card-head" style="margin-bottom:4px;">
            <div>
              <div class="fit-card-title">${escapeHtml(wk.title || "居家训练")}</div>
              <div class="fit-card-sub">约 ${wk.duration_min || 0} 分钟 · 估算消耗 ${wk.est_kcal || 0} kcal</div>
            </div>
            <div class="btn-group">
              ${(wk.exercises || []).length ? `<button type="button" class="btn btn-xs btn-primary fit-wk-play" data-wkid="${escapeHtml(wk.id)}">▶ 跟练</button>` : ""}
              ${(wk.exercises || []).length ? `<button type="button" class="btn btn-xs btn-soft fit-wk-save-tpl" data-wkid="${escapeHtml(wk.id)}">存为课表</button>` : ""}
              <button type="button" class="btn btn-xs btn-ghost fit-wk-del" data-wkid="${escapeHtml(wk.id)}">删</button>
            </div>
          </div>
          ${exHtml}
          ${cardioHtml}
        </div>
      `;
    }).join("");

    const persistWorkoutMut = async (wkObj, triggerRestSec = 0, restTitle = "") => {
      try {
        const res = await api("/api/fitness/workout", {
          method: "POST",
          body: JSON.stringify({ action: "save", date: fitState.date, workout: wkObj }),
        });
        if (res.new_prs && res.new_prs.length) {
          toast(`突破个人最佳记录（PR）：${res.new_prs.join("、")}！`);
        }
        if (triggerRestSec > 0) startFitRestTimer(triggerRestSec, restTitle);
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { toast(ex.message); }
    };

    wkBox.querySelectorAll(".fit-cue-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const el = document.getElementById(b.dataset.cueTarget);
        if (el) el.classList.toggle("hidden");
      });
    });

    wkBox.querySelectorAll(".fit-set-chk").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = btn.closest(".fit-set-row");
        const wk = list.find((x) => x.id === row.dataset.wkid);
        if (!wk) return;
        const ei = Number(row.dataset.ei);
        const si = Number(row.dataset.si);
        const clone = JSON.parse(JSON.stringify(wk));
        const ex = clone.exercises[ei];
        const setObj = ex.sets[si];
        setObj.weight = parseFloat(row.querySelector(".fit-set-w").value || "0") || 0;
        setObj.reps = parseInt(row.querySelector(".fit-set-r").value || "0", 10) || 0;
        setObj.done = !setObj.done;
        persistWorkoutMut(clone, setObj.done ? (ex.rest_sec || 60) : 0, `${ex.name} · 组间休息`);
      });
    });

    wkBox.querySelectorAll(".fit-set-w, .fit-set-r").forEach((inp) => {
      inp.addEventListener("change", () => {
        const row = inp.closest(".fit-set-row");
        const wk = list.find((x) => x.id === row.dataset.wkid);
        if (!wk) return;
        const clone = JSON.parse(JSON.stringify(wk));
        const setObj = clone.exercises[Number(row.dataset.ei)].sets[Number(row.dataset.si)];
        setObj.weight = parseFloat(row.querySelector(".fit-set-w").value || "0") || 0;
        setObj.reps = parseInt(row.querySelector(".fit-set-r").value || "0", 10) || 0;
        persistWorkoutMut(clone, 0);
      });
    });

    wkBox.querySelectorAll(".fit-add-set-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (!wk) return;
        const clone = JSON.parse(JSON.stringify(wk));
        const ex = clone.exercises[Number(btn.dataset.ei)];
        const last = ex.sets[ex.sets.length - 1] || { weight: 0, reps: 12 };
        ex.sets.push({ weight: last.weight || 0, reps: last.reps || 12, done: false });
        persistWorkoutMut(clone, 0);
      });
    });

    wkBox.querySelectorAll(".fit-wk-play").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (wk) openFitGuidedPlayer(wk);
      });
    });

    wkBox.querySelectorAll(".fit-wk-save-tpl").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wk = list.find((x) => x.id === btn.dataset.wkid);
        if (!wk) return;
        const name = prompt("给这套自定义课表起个名字：", wk.title || "我的居家课表");
        if (!name || !name.trim()) return;
        try {
          await api("/api/fitness/workout", {
            method: "POST",
            body: JSON.stringify({ action: "save_template", plan: { name: name.trim(), duration_min: wk.duration_min, est_kcal: wk.est_kcal, exercises: wk.exercises } }),
          });
          toast(`已保存课表模板「${name.trim()}」`);
          loadFitnessDashboard(fitState.date);
        } catch (ex) { toast(ex.message); }
      });
    });

    wkBox.querySelectorAll(".fit-wk-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("确定删除这条训练记录吗？")) return;
        try {
          const res = await api("/api/fitness/workout", {
            method: "POST",
            body: JSON.stringify({ action: "delete", date: fitState.date, id: btn.dataset.wkid }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitnessCharts(dash) {
    const wtBox = $("#fit-weight-chart");
    const calBox = $("#fit-cal-chart");
    const trend = dash.trend || [];

    if (wtBox) {
      const pts = trend.map((t, i) => ({ i, ...t })).filter((t) => t.weight_kg !== null);
      const deltaEl = $("#fit-trend-wt-delta");
      if (pts.length >= 2 && deltaEl) {
        const diff = Math.round((pts[pts.length - 1].weight_kg - pts[0].weight_kg) * 10) / 10;
        deltaEl.textContent = `${diff > 0 ? "+" : ""}${diff} kg（${pts[0].label} → ${pts[pts.length - 1].label}）`;
      } else if (deltaEl) {
        deltaEl.textContent = pts.length === 1 ? `当前 ${pts[0].weight_kg} kg` : "记录 2 天起显示趋势";
      }
      if (!pts.length) {
        wtBox.innerHTML = `<div class="ais-empty" style="padding:24px;">还没有体重记录，在下方或「今日概览」登记一次体重即可生成趋势曲线。</div>`;
      } else {
        const W = 640, H = 180, padL = 42, padR = 16, padT = 18, padB = 26;
        const vals = pts.map((p) => p.weight_kg);
        const minV = Math.floor(Math.min(...vals) - 1);
        const maxV = Math.ceil(Math.max(...vals) + 1);
        const spanV = Math.max(2, maxV - minV);
        const xOf = (idx) => padL + (idx / Math.max(1, trend.length - 1)) * (W - padL - padR);
        const yOf = (v) => padT + ((maxV - v) / spanV) * (H - padT - padB);

        const rawPath = pts.map((p, k) => `${k === 0 ? "M" : "L"}${xOf(p.i).toFixed(1)},${yOf(p.weight_kg).toFixed(1)}`).join(" ");
        const maPts = pts.filter((p) => p.ma7 !== null);
        const maPath = maPts.map((p, k) => `${k === 0 ? "M" : "L"}${xOf(p.i).toFixed(1)},${yOf(p.ma7).toFixed(1)}`).join(" ");
        const gridLines = [0, 0.5, 1].map((r) => {
          const val = (maxV - spanV * r).toFixed(1);
          const y = (padT + (H - padT - padB) * r).toFixed(1);
          return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" fill="rgba(245,242,235,0.45)" font-size="10">${val}</text>`;
        }).join("");
        const circles = pts.map((p) => `<circle cx="${xOf(p.i).toFixed(1)}" cy="${yOf(p.weight_kg).toFixed(1)}" r="3.5" fill="#93c5fd"><title>${p.date}: ${p.weight_kg} kg</title></circle>`).join("");
        const xLabels = [0, 7, 14, 21, trend.length - 1].filter((i) => trend[i]).map((i) =>
          `<text x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="rgba(245,242,235,0.42)" font-size="10">${trend[i].label}</text>`
        ).join("");
        wtBox.innerHTML = `
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
            ${gridLines}
            <path d="${rawPath}" fill="none" stroke="rgba(147,197,253,0.45)" stroke-width="1.6"/>
            ${maPts.length >= 2 ? `<path d="${maPath}" fill="none" stroke="#d4b483" stroke-width="2.6" stroke-linecap="round"/>` : ""}
            ${circles}
            ${xLabels}
          </svg>
        `;
      }
    }

    if (calBox) {
      const slice = trend.slice(-14);
      const target = dash.targets?.calorie_target || 1950;
      const maxCal = Math.max(target * 1.25, ...slice.map((x) => x.kcal_in || 0), 1500);
      const W = 640, H = 180, padL = 44, padR = 14, padT = 18, padB = 26;
      const bw = (W - padL - padR) / Math.max(1, slice.length);
      const yOf = (v) => padT + ((maxCal - v) / maxCal) * (H - padT - padB);
      const tgtY = yOf(target).toFixed(1);
      const bars = slice.map((x, i) => {
        const cx = padL + i * bw + bw * 0.18;
        const w = Math.max(8, bw * 0.64);
        const h = Math.max(2, (H - padB) - yOf(x.kcal_in || 0));
        const y = (H - padB) - h;
        const fill = !x.kcal_in ? "rgba(255,255,255,0.06)"
          : (x.kcal_in > target * 1.1 ? "rgba(251,113,133,0.72)"
            : (x.kcal_in >= target * 0.78 ? "rgba(52,211,153,0.75)" : "rgba(212,180,131,0.72)"));
        const star = x.trained ? `<circle cx="${(cx + w / 2).toFixed(1)}" cy="${Math.max(8, y - 6).toFixed(1)}" r="3.2" fill="#f3dfb8"><title>${x.date} 已完成训练</title></circle>` : "";
        return `
          <rect x="${cx.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}"><title>${x.date}: ${x.kcal_in} kcal${x.trained ? " · 已训练" : ""}</title></rect>
          ${star}
          <text x="${(cx + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="rgba(245,242,235,0.44)" font-size="9.5">${x.label.slice(3)}</text>
        `;
      }).join("");
      calBox.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <line x1="${padL}" y1="${tgtY}" x2="${W - padR}" y2="${tgtY}" stroke="#d4b483" stroke-width="1.2" stroke-dasharray="4 4"/>
          <text x="${padL - 5}" y="${Number(tgtY) + 3}" text-anchor="end" fill="#f3dfb8" font-size="10">${target}</text>
          ${bars}
        </svg>
      `;
    }
  }

  function renderFitnessDashboard(dash) {
    fitState.dash = dash;
    fitState.date = dash.date || fitTodayISO();
    if ($("#fit-date-input")) $("#fit-date-input").value = fitState.date;

    const s = dash.summary || {};
    const t = dash.targets || {};
    const p = dash.profile || {};

    if ($("#fit-goal-pill")) $("#fit-goal-pill").textContent = t.goal_label || "减脂塑形";
    if ($("#fit-streak-badge")) $("#fit-streak-badge").textContent = `连续打卡 ${s.streak_days || 0} 天`;
    fillFitProfileForm(p, t);
    if (!p.onboarded && !fitState.profileOpenedOnce) {
      fitState.profileOpenedOnce = true;
      $("#fit-profile-card")?.classList.remove("hidden");
    }

    // Concentric 3-Ring Apple-Style Gauge (Calories / Exercise / Water)
    const C_CAL = 402.12, C_EX = 320.44, C_WA = 238.76;
    const calRatio = Math.min(1.15, (s.kcal_in || 0) / Math.max(1, t.calorie_target || 1950));
    const exRatio = Math.min(1, (s.exercise_min || 0) / Math.max(1, s.exercise_target_min || 25));
    const waRatio = Math.min(1, (s.water_ml || 0) / Math.max(1, s.water_target || 2200));
    const arc = $("#fit-ring-arc");
    if (arc) {
      arc.style.strokeDashoffset = String(Math.max(0, C_CAL * (1 - Math.min(1, calRatio))));
      arc.classList.toggle("over", (s.kcal_left || 0) < -100);
    }
    if ($("#fit-ring-ex")) $("#fit-ring-ex").style.strokeDashoffset = String(Math.max(0, C_EX * (1 - exRatio)));
    if ($("#fit-ring-water")) $("#fit-ring-water").style.strokeDashoffset = String(Math.max(0, C_WA * (1 - waRatio)));
    if ($("#fit-ring-ex-txt")) $("#fit-ring-ex-txt").textContent = `${s.exercise_min || 0}/${s.exercise_target_min || 25}分`;
    if ($("#fit-ring-wa-txt")) $("#fit-ring-wa-txt").textContent = `${Math.round(waRatio * 100)}%`;
    if ($("#fit-week-prog-pill")) $("#fit-week-prog-pill").textContent = `本周已练 ${s.week_trained_days || 0}/${p.weekly_days || 3} 天`;

    if ($("#fit-ring-lbl")) $("#fit-ring-lbl").textContent = (s.kcal_left || 0) >= 0 ? "剩余可吃" : "超出目标";
    if ($("#fit-ring-val")) $("#fit-ring-val").textContent = String(Math.abs(s.kcal_left || 0));
    if ($("#fit-stat-in")) $("#fit-stat-in").textContent = String(s.kcal_in || 0);
    if ($("#fit-stat-out")) $("#fit-stat-out").textContent = String(s.kcal_out || 0);
    if ($("#fit-stat-target")) $("#fit-stat-target").textContent = String(t.calorie_target || 1950);

    // Today's scheduled plan quick launch bar
    const todayPlan = (dash.plans || []).find((x) => x.id === dash.today_plan_id) || null;
    if ($("#fit-today-plan-name")) {
      $("#fit-today-plan-name").textContent = todayPlan ? todayPlan.name : "今日为休息恢复日（可轻度拉伸 10 分钟）";
    }
    if ($("#btn-fit-start-guided-today")) {
      $("#btn-fit-start-guided-today").textContent = todayPlan ? "▶ 沉浸语音跟练" : "▶ 15分钟体态拉伸";
      $("#btn-fit-start-guided-today").dataset.planId = todayPlan ? todayPlan.id : "home_posture_office";
    }

    const setMacro = (idTxt, idBar, val, tgt) => {
      if ($(idTxt)) $(idTxt).textContent = `${Math.round((val || 0) * 10) / 10} / ${tgt}g`;
      if ($(idBar)) $(idBar).style.width = `${Math.min(100, Math.round(((val || 0) / Math.max(1, tgt)) * 100))}%`;
    };
    setMacro("#fit-m-pro-txt", "#fit-m-pro-bar", s.protein, t.protein_g || 120);
    setMacro("#fit-m-carb-txt", "#fit-m-carb-bar", s.carbs, t.carbs_g || 200);
    setMacro("#fit-m-fat-txt", "#fit-m-fat-bar", s.fat, t.fat_g || 60);
    if ($("#fit-coach-tip")) $("#fit-coach-tip").textContent = s.coach_tip || "";

    if ($("#fit-water-txt")) $("#fit-water-txt").textContent = `${s.water_ml || 0} / ${s.water_target || 2200} ml`;
    if ($("#fit-water-bar")) $("#fit-water-bar").style.width = `${Math.min(100, Math.round(((s.water_ml || 0) / Math.max(1, s.water_target || 2200)) * 100))}%`;
    if ($("#fit-quick-wk-badge")) {
      $("#fit-quick-wk-badge").textContent = s.workout_count ? `今日已练 ${s.workout_count} 次` : "今日未训练";
      $("#fit-quick-wk-badge").className = `ais-soft-tag ${s.workout_count ? "ok" : ""}`;
    }
    const lb = dash.latest_body;
    if ($("#fit-latest-wt-txt")) {
      $("#fit-latest-wt-txt").textContent = lb ? `最近记录：${lb.weight_kg} kg（${lb.date}）` : "尚未记录体重";
    }
    if (dash.body_today) {
      if ($("#fit-b-wt")) $("#fit-b-wt").value = dash.body_today.weight_kg ?? "";
      if ($("#fit-b-fat")) $("#fit-b-fat").value = dash.body_today.body_fat ?? "";
      if ($("#fit-b-waist")) $("#fit-b-waist").value = dash.body_today.waist_cm ?? "";
      if ($("#fit-b-note")) $("#fit-b-note").value = dash.body_today.note ?? "";
    }

    const prBox = $("#fit-pr-list");
    if (prBox) {
      const entries = Object.entries(dash.prs || {});
      prBox.innerHTML = entries.length ? entries.map(([name, pr]) => `
        <div class="fit-pr-row">
          <span>${escapeHtml(name)}</span>
          <span class="ais-gold-tag">${pr.max_weight > 0 ? `${pr.max_weight}kg · 估1RM ${pr.best_e1rm}kg` : `单组最高 ${pr.max_reps} 次`}</span>
        </div>
      `).join("") : `<div class="muted-text" style="font-size:12px;">完成力量训练打卡后，这里会自动点亮你的每个动作历史最佳记录。</div>`;
    }

    if (dash.reminders) {
      if ($("#fit-rem-daily")) $("#fit-rem-daily").checked = !!dash.reminders.daily_check;
      if ($("#fit-rem-weekly")) $("#fit-rem-weekly").checked = !!dash.reminders.weekly_review;
    }

    renderFitnessFoodLib();
    renderFitnessMeals(dash);
    renderFitnessWorkouts(dash);
    renderFitFasting(dash);
    renderFitCombosAndDist(dash);
    renderFitWeekSchedule(dash);
    renderFitExLib();
    renderFitMuscleMap(dash);
    renderFitCalendarAndBadges(dash);
    if (fitState.tab === "trend") renderFitnessCharts(dash);
  }

  async function loadFitnessDashboard(dateStr = "") {
    try {
      const target = dateStr || fitState.date || fitTodayISO();
      const dash = await api(`/api/fitness/dashboard?date=${encodeURIComponent(target)}`);
      renderFitnessDashboard(dash);
    } catch (ex) { toast(`加载健身数据失败：${ex.message}`); }
  }

  $$("#fit-tabs .lt-tab").forEach((b) => b.addEventListener("click", () => switchFitTab(b.dataset.fitTab)));
  $("#btn-fit-go-workout")?.addEventListener("click", () => switchFitTab("workout"));
  $("#btn-fit-prev-day")?.addEventListener("click", () => loadFitnessDashboard(fitShiftDate(fitState.date, -1)));
  $("#btn-fit-next-day")?.addEventListener("click", () => loadFitnessDashboard(fitShiftDate(fitState.date, 1)));
  $("#btn-fit-today")?.addEventListener("click", () => loadFitnessDashboard(fitTodayISO()));
  $("#fit-date-input")?.addEventListener("change", (e) => { if (e.target.value) loadFitnessDashboard(e.target.value); });
  $("#btn-fit-export")?.addEventListener("click", () => window.open("/api/fitness/export", "_blank"));

  const toggleFitProfile = () => $("#fit-profile-card")?.classList.toggle("hidden");
  $("#btn-fit-profile-toggle")?.addEventListener("click", toggleFitProfile);
  $("#fit-goal-pill")?.addEventListener("click", toggleFitProfile);
  $("#btn-fit-profile-close")?.addEventListener("click", () => $("#fit-profile-card")?.classList.add("hidden"));
  $("#fit-p-custom")?.addEventListener("change", (e) => $("#fit-p-custom-row")?.classList.toggle("hidden", !e.target.checked));
  $("#fit-profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/fitness/profile", {
        method: "POST",
        body: JSON.stringify({
          date: fitState.date,
          gender: $("#fit-p-gender").value,
          age: $("#fit-p-age").value,
          height_cm: $("#fit-p-height").value,
          weight_kg: $("#fit-p-weight").value,
          goal: $("#fit-p-goal").value,
          activity: $("#fit-p-activity").value,
          weekly_days: $("#fit-p-days").value,
          custom_targets: $("#fit-p-custom").checked,
          calorie_target: $("#fit-p-cal").value,
          protein_g: $("#fit-p-pro").value,
          carbs_g: $("#fit-p-carb").value,
          fat_g: $("#fit-p-fat").value,
          water_ml: $("#fit-p-water").value,
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      $("#fit-profile-card")?.classList.add("hidden");
      toast("身体档案与每日目标已更新");
    } catch (ex) { toast(ex.message); }
  });

  $("#btn-fit-manual-rest")?.addEventListener("click", () => startFitRestTimer(60, "手动组间休息"));
  $("#btn-fit-rest-stop")?.addEventListener("click", stopFitRestTimer);
  $$("[data-rest-add]").forEach((b) => b.addEventListener("click", () => {
    if (!fitState.restEndAt) return;
    const add = Number(b.dataset.restAdd || 15);
    fitState.restEndAt += add * 1000;
    fitState.restTotalSec += add;
  }));
  $$("[data-rest-set]").forEach((b) => b.addEventListener("click", () => startFitRestTimer(Number(b.dataset.restSet || 60), "组间休息倒计时")));

  $$("[data-water-delta]").forEach((b) => {
    b.addEventListener("click", async () => {
      try {
        const res = await api("/api/fitness/body", {
          method: "POST",
          body: JSON.stringify({ action: "water", date: fitState.date, delta_ml: Number(b.dataset.waterDelta || 250) }),
        });
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { toast(ex.message); }
    });
  });
  $("#btn-fit-quick-weight")?.addEventListener("click", async () => {
    const wt = parseFloat($("#fit-quick-weight")?.value || "");
    if (!wt || wt < 30) { toast("请输入有效的体重数值"); return; }
    try {
      const res = await api("/api/fitness/body", {
        method: "POST",
        body: JSON.stringify({ action: "body", date: fitState.date, weight_kg: wt }),
      });
      $("#fit-quick-weight").value = "";
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已记录今日体重 ${wt} kg`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-body-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/fitness/body", {
        method: "POST",
        body: JSON.stringify({
          action: "body",
          date: fitState.date,
          weight_kg: $("#fit-b-wt").value,
          body_fat: $("#fit-b-fat").value,
          waist_cm: $("#fit-b-waist").value,
          note: $("#fit-b-note").value.trim(),
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast("体测记录已保存");
    } catch (ex) { toast(ex.message); }
  });

  $$("#fit-meal-type-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.mealType = b.dataset.mtype || "lunch";
      $$("#fit-meal-type-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  $$("#fit-food-cats .ais-preset-chip").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.foodCat = b.dataset.fcat || "全部";
      $$("#fit-food-cats .ais-preset-chip").forEach((x) => x.classList.toggle("active", x === b));
      renderFitnessFoodLib();
    });
  });
  $("#fit-food-search")?.addEventListener("input", renderFitnessFoodLib);
  $("#fit-food-mult")?.addEventListener("change", renderFitnessFoodLib);
  $("#btn-fit-toggle-foodlib")?.addEventListener("click", () => $("#fit-foodlib-box")?.classList.toggle("hidden"));
  $("#btn-fit-toggle-manual-meal")?.addEventListener("click", () => {
    const f = $("#fit-manual-meal-form");
    if (!f) return;
    if (f.classList.contains("hidden")) {
      if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
      if ($("#fit-mm-title")) $("#fit-mm-title").textContent = "手动添加饮食条目";
      if ($("#btn-fit-mm-submit")) $("#btn-fit-mm-submit").textContent = "添加到当前餐次";
      f.reset();
      $("#fit-mm-portion").value = "1份";
    }
    f.classList.toggle("hidden");
  });
  $("#btn-fit-mm-cancel")?.addEventListener("click", () => {
    if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
    $("#fit-manual-meal-form")?.classList.add("hidden");
  });
  $("#btn-fit-copy-yest")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/fitness/meal", {
        method: "POST",
        body: JSON.stringify({ action: "copy_yesterday", date: fitState.date, meal_type: fitState.mealType }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已复制昨日同餐 ${res.added?.length || 0} 项`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-manual-meal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = ($("#fit-mm-id")?.value || "").trim();
    const item = {
      meal_type: fitState.mealType,
      name: $("#fit-mm-name").value.trim(),
      portion: $("#fit-mm-portion").value.trim() || "1份",
      kcal: parseFloat($("#fit-mm-kcal").value || "0") || 0,
      protein: parseFloat($("#fit-mm-pro").value || "0") || 0,
      carbs: parseFloat($("#fit-mm-carb").value || "0") || 0,
      fat: parseFloat($("#fit-mm-fat").value || "0") || 0,
    };
    try {
      let res;
      if (editId) {
        res = await api("/api/fitness/meal", {
          method: "POST",
          body: JSON.stringify({ action: "update", date: fitState.date, id: editId, ...item }),
        });
      } else {
        res = await api("/api/fitness/meal", {
          method: "POST",
          body: JSON.stringify({ action: "add", date: fitState.date, items: [item] }),
        });
      }
      if ($("#fit-mm-fav")?.checked) {
        await api("/api/fitness/meal", { method: "POST", body: JSON.stringify({ action: "save_food", food: { ...item, unit: item.portion } }) }).catch(() => {});
      }
      if ($("#fit-mm-id")) $("#fit-mm-id").value = "";
      $("#fit-manual-meal-form").reset();
      $("#fit-mm-portion").value = "1份";
      $("#fit-manual-meal-form").classList.add("hidden");
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(editId ? `已更新「${item.name}」` : `已记录「${item.name}」`);
    } catch (ex) { toast(ex.message); }
  });

  $("#fit-cardio-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cname = $("#fit-cd-name").value;
    const mins = parseInt($("#fit-cd-min").value || "20", 10) || 20;
    try {
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          date: fitState.date,
          workout: { title: `${cname} ${mins}分钟`, kind: "cardio", duration_min: mins, cardio: [{ name: cname, minutes: mins }] },
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已记录有氧：${cname} ${mins} 分钟`);
    } catch (ex) { toast(ex.message); }
  });

  $("#fit-custom-ex-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ename = $("#fit-ex-name").value.trim();
    const w = parseFloat($("#fit-ex-weight").value || "0") || 0;
    const r = parseInt($("#fit-ex-reps").value || "12", 10) || 12;
    const cnt = Math.max(1, Math.min(12, parseInt($("#fit-ex-sets").value || "3", 10) || 3));
    const sets = Array.from({ length: cnt }, () => ({ weight: w, reps: r, done: false }));
    try {
      const curWks = fitState.dash?.workouts || [];
      const targetWk = curWks.find((x) => x.kind !== "cardio");
      let payloadWk;
      if (targetWk) {
        payloadWk = JSON.parse(JSON.stringify(targetWk));
        payloadWk.exercises = payloadWk.exercises || [];
        payloadWk.exercises.push({ name: ename, rest_sec: 60, sets });
      } else {
        payloadWk = { title: "居家自由力量训练", kind: "strength", exercises: [{ name: ename, rest_sec: 60, sets }] };
      }
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({ action: "save", date: fitState.date, workout: payloadWk }),
      });
      $("#fit-ex-name").value = "";
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(`已加入「${ename}」(${cnt} 组 × ${r})`);
    } catch (ex) { toast(ex.message); }
  });

  $$("#fit-ai-hint-seg .ais-seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      fitState.aiHint = b.dataset.fhint || "auto";
      $$("#fit-ai-hint-seg .ais-seg-btn").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  $("#btn-fit-photo")?.addEventListener("click", () => $("#fit-photo-input")?.click());
  $("#btn-fit-photo-clear")?.addEventListener("click", () => {
    fitState.photoDataUrl = "";
    if ($("#fit-photo-input")) $("#fit-photo-input").value = "";
    $("#fit-photo-preview-bar")?.classList.add("hidden");
  });
  $("#fit-photo-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl, w, h } = await compressMealPhoto(file);
      fitState.photoDataUrl = dataUrl;
      if ($("#fit-photo-thumb")) $("#fit-photo-thumb").src = dataUrl;
      if ($("#fit-photo-meta")) $("#fit-photo-meta").textContent = `已压缩至 ${w}×${h}（约 ${Math.round((dataUrl.length * 0.75) / 1024)} KB），点击「AI 智能识别并入库」预览营养估算`;
      $("#fit-photo-preview-bar")?.classList.remove("hidden");
    } catch (ex) { toast(ex.message); }
  });

  function renderFitAiConfirmBox(parsed) {
    const box = $("#fit-ai-result");
    if (!box) return;
    fitState.pendingParsed = parsed;
    box.classList.remove("hidden");
    if (parsed.kind === "meal") {
      const items = parsed.items || [];
      const sumK = Math.round(items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
      const sumP = Math.round(items.reduce((a, x) => a + (Number(x.protein) || 0), 0) * 10) / 10;
      const groups = new Map();
      items.forEach((item, index) => {
        const key = item.meal_type || parsed.meal_type || "lunch";
        item.meal_type = key;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(`
          <div class="fit-preview-item">
            <div><strong>${escapeHtml(item.name)}</strong> <span class="fit-dim">${escapeHtml(item.portion || "")}</span>
              <div class="fit-meal-meta">${Math.round(item.kcal || 0)} kcal · 蛋白 ${Number(item.protein) || 0}g · 碳水 ${Number(item.carbs) || 0}g · 脂肪 ${Number(item.fat) || 0}g</div>
            </div>
            <select class="fit-mini-sel" data-fit-meal-index="${index}" aria-label="${escapeHtml(item.name)}的餐次">
              ${fitMealLabels.map(([type, title]) => `<option value="${type}" ${type === key ? "selected" : ""}>${title}</option>`).join("")}
            </select>
          </div>`);
      });
      box.innerHTML = `
        <div class="fit-card-head" style="margin-bottom:6px;">
          <div class="fit-card-title">识别到 ${items.length} 项饮食（共 ${sumK} kcal · 蛋白 ${sumP}g）</div>
        </div>
        ${fitMealLabels.filter(([key]) => groups.has(key)).map(([key, title]) => `
          <div class="fit-meal-group"><div class="fit-card-title">${title}</div>${groups.get(key).join("")}</div>
        `).join("")}
        ${parsed.coach_note ? `<div class="fit-coach-tip" style="margin-top:8px;">${escapeHtml(parsed.coach_note)}</div>` : ""}
        <div class="ais-form-actions" style="margin-top:10px;">
          <button type="button" id="btn-fit-ai-discard" class="btn btn-xs btn-ghost">放弃</button>
          <button type="button" id="btn-fit-ai-confirm" class="btn btn-xs btn-primary">确认记入饮食</button>
        </div>
      `;
      box.querySelectorAll("[data-fit-meal-index]").forEach((select) => {
        select.onchange = () => {
          const index = Number(select.dataset.fitMealIndex);
          items[index].meal_type = select.value;
          renderFitAiConfirmBox(parsed);
          box.querySelector(`[data-fit-meal-index="${index}"]`)?.focus();
        };
      });
    } else {
      const exs = parsed.exercises || [];
      const cds = parsed.cardio || [];
      box.innerHTML = `
        <div class="fit-card-title" style="margin-bottom:6px;">识别到训练：${escapeHtml(parsed.title || "居家训练")}（约 ${parsed.duration_min || 20} 分钟 · ${parsed.est_kcal || 150} kcal）</div>
        ${exs.map((e) => `<div class="fit-preview-item"><span><strong>${escapeHtml(e.name)}</strong></span><span class="ais-soft-tag">${(e.sets || []).length} 组</span></div>`).join("")}
        ${cds.map((c) => `<div class="fit-preview-item"><span><strong>${escapeHtml(c.name)}</strong></span><span class="ais-soft-tag">${c.minutes || 15} 分钟</span></div>`).join("")}
        ${parsed.coach_note ? `<div class="fit-coach-tip" style="margin-top:8px;">${escapeHtml(parsed.coach_note)}</div>` : ""}
        <div class="ais-form-actions" style="margin-top:10px;">
          <button type="button" id="btn-fit-ai-discard" class="btn btn-xs btn-ghost">放弃</button>
          <button type="button" id="btn-fit-ai-confirm" class="btn btn-xs btn-primary">确认记入今日训练</button>
        </div>
      `;
    }
    $("#btn-fit-ai-discard")?.addEventListener("click", () => {
      fitState.pendingParsed = null;
      box.classList.add("hidden");
    });
    $("#btn-fit-ai-confirm")?.addEventListener("click", async () => {
      const p = fitState.pendingParsed;
      if (!p) return;
      const controls = box.querySelectorAll("button, select");
      controls.forEach((control) => { control.disabled = true; });
      try {
        let res;
        if (p.kind === "meal") {
          const items = p.items;
          res = await api("/api/fitness/meal", { method: "POST", body: JSON.stringify({ action: "add", date: fitState.date, items, source: fitState.photoDataUrl ? "ai_photo" : "ai_text" }) });
          toast(`已入库 ${items.length} 项饮食`);
        } else {
          res = await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "save", date: fitState.date, workout: p, source: "ai_text" }) });
          toast(`已入库训练「${p.title || "居家训练"}」`);
        }
        fitState.pendingParsed = null;
        fitState.photoDataUrl = "";
        if ($("#fit-photo-input")) $("#fit-photo-input").value = "";
        $("#fit-photo-preview-bar")?.classList.add("hidden");
        if ($("#fit-ai-input")) $("#fit-ai-input").value = "";
        box.classList.add("hidden");
        if (res.dashboard) renderFitnessDashboard(res.dashboard);
      } catch (ex) { controls.forEach((control) => { control.disabled = false; }); toast(ex.message); }
    });
  }

  $("#btn-fit-ai-parse")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const text = ($("#fit-ai-input")?.value || "").trim();
    if (!text && !fitState.photoDataUrl) { toast("请先输入饮食/训练内容或选择一张餐食照片"); return; }
    btn.disabled = true;
    btn.textContent = fitState.photoDataUrl ? "识图中..." : "解析中...";
    try {
      const res = await api("/api/fitness/ai-parse", {
        method: "POST",
        body: JSON.stringify({
          text,
          image: fitState.photoDataUrl,
          hint: fitState.aiHint,
          date: fitState.date,
          auto_save: false,
        }),
      });
      if (res.parsed) renderFitAiConfirmBox(res.parsed);
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "AI 智能识别并入库"; }
  });

  $("#btn-fit-next-meal")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#fit-ai-result");
    btn.disabled = true;
    btn.textContent = "思考搭配中...";
    try {
      const res = await api("/api/fitness/ai-suggest", { method: "POST", body: JSON.stringify({ date: fitState.date }) });
      if (box) {
        box.classList.remove("hidden");
        box.innerHTML = `<div class="fit-card-title" style="margin-bottom:6px;">下一顿推荐搭配（基于今日剩余热量与蛋白缺口）</div><div>${renderSimpleMd(res.suggestion || "")}</div>`;
      }
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "下顿吃什么？"; }
  });

  $("#btn-fit-ai-review")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#fit-review-box");
    btn.disabled = true;
    btn.textContent = "生成复盘中...";
    try {
      const res = await api("/api/fitness/ai-review", { method: "POST", body: JSON.stringify({ days: 7 }) });
      if (box) {
        box.classList.remove("hidden");
        box.innerHTML = renderSimpleMd(res.review || "");
      }
    } catch (ex) { toast(ex.message); }
    finally { btn.disabled = false; btn.textContent = "生成近 7 天 AI 复盘"; }
  });

  const bindFitReminder = (elId, kind, label) => {
    $(elId)?.addEventListener("change", async (e) => {
      try {
        await api("/api/fitness/reminders", { method: "POST", body: JSON.stringify({ kind, enabled: e.target.checked }) });
        toast(e.target.checked ? `已开启「${label}」` : `已关闭「${label}」`);
      } catch (ex) { toast(ex.message); e.target.checked = !e.target.checked; }
    });
  };
  bindFitReminder("#fit-rem-daily", "daily_check", "每日晚间营养与打卡提醒");
  bindFitReminder("#fit-rem-weekly", "weekly_review", "每周日 AI 健身周报");

  // --- v2 Flagship Features: 16:8 Fasting / Meal Combos / Weekly Schedule / ExLib / Muscle Heatmap / Guided Player ---
  let fitFastTimerHandle = null;
  let fitExCat = "全部";

  function renderFitFasting(dash) {
    const f = dash?.fasting || { active: false, start_ts: 0, plan_hours: 16, completed_count: 0 };
    if ($("#fit-fast-plan")) $("#fit-fast-plan").value = String(f.plan_hours || 16);
    const btn = $("#btn-fit-fast-toggle");
    if (btn) btn.textContent = f.active ? "结束本次断食" : "开始断食";
    if (fitFastTimerHandle) { clearInterval(fitFastTimerHandle); fitFastTimerHandle = null; }
    const updateClock = () => {
      const clk = $("#fit-fast-clock"), stg = $("#fit-fast-stage"), bar = $("#fit-fast-bar"), sub = $("#fit-fast-sub");
      if (!f.active || !f.start_ts) {
        if (clk) clk.textContent = "未开始";
        if (stg) { stg.textContent = `已完成 ${f.completed_count || 0} 次`; stg.className = "ais-soft-tag"; }
        if (bar) bar.style.width = "0%";
        if (sub) sub.textContent = "晚饭后点击开始，自动追踪燃脂生理阶段";
        return;
      }
      const elapsedSec = Math.max(0, Math.floor(Date.now() / 1000) - Number(f.start_ts));
      const targetSec = (Number(f.plan_hours) || 16) * 3600;
      const h = Math.floor(elapsedSec / 3600);
      const m = Math.floor((elapsedSec % 3600) / 60);
      const s = elapsedSec % 60;
      if (clk) clk.textContent = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
      const pct = Math.min(100, Math.round((elapsedSec / Math.max(1, targetSec)) * 100));
      if (bar) bar.style.width = `${pct}%`;
      const hrs = elapsedSec / 3600;
      let phase = "消化吸收期", cls = "ais-soft-tag";
      if (hrs >= 16) { phase = "深度燃脂 · 达标"; cls = "ais-soft-tag ok"; }
      else if (hrs >= 12) { phase = "燃脂启动期"; cls = "ais-gold-tag"; }
      else if (hrs >= 4) { phase = "血糖平稳回落"; cls = "ais-soft-tag"; }
      if (stg) { stg.textContent = phase; stg.className = cls; }
      const endDt = new Date((Number(f.start_ts) + targetSec) * 1000);
      const endStr = `${String(endDt.getHours()).padStart(2, "0")}:${String(endDt.getMinutes()).padStart(2, "0")}`;
      if (sub) sub.textContent = hrs >= (f.plan_hours || 16) ? "已达成断食目标！可以开启健康第一餐" : `预计 ${endStr} 开餐（已完成 ${pct}%）`;
    };
    updateClock();
    if (f.active && f.start_ts) fitFastTimerHandle = setInterval(updateClock, 1000);
  }

  $("#btn-fit-fast-toggle")?.addEventListener("click", async () => {
    const f = fitState.dash?.fasting || {};
    const planH = parseInt($("#fit-fast-plan")?.value || "16", 10) || 16;
    try {
      const res = await api("/api/fitness/fasting", {
        method: "POST",
        body: JSON.stringify({ action: f.active ? "stop" : "start", plan_hours: planH, date: fitState.date }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      toast(f.active ? "已结束本次轻断食" : `已开启 ${planH}:${24 - planH} 轻断食计时`);
    } catch (ex) { toast(ex.message); }
  });
  $("#fit-fast-plan")?.addEventListener("change", async (e) => {
    try {
      const res = await api("/api/fitness/fasting", {
        method: "POST",
        body: JSON.stringify({ action: "plan", plan_hours: parseInt(e.target.value, 10) || 16, date: fitState.date }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
    } catch {}
  });

  function renderFitCombosAndDist(dash) {
    const cBox = $("#fit-combos-row");
    if (cBox) {
      cBox.innerHTML = (dash.meal_combos || []).map((cb) => {
        const sumK = Math.round((cb.items || []).reduce((a, x) => a + (x.kcal || 0), 0));
        const sumP = Math.round((cb.items || []).reduce((a, x) => a + (x.protein || 0), 0));
        return `
          <button type="button" class="fit-combo-card" data-cid="${escapeHtml(cb.id)}">
            <div class="fit-food-tile-name"><span>${escapeHtml(cb.name)}</span><span style="color:#f3dfb8;">${sumK} kcal</span></div>
            <div class="fit-food-tile-sub">${escapeHtml(cb.desc)} · 蛋白 ${sumP}g</div>
          </button>
        `;
      }).join("");
      cBox.querySelectorAll(".fit-combo-card").forEach((b) => {
        b.addEventListener("click", async () => {
          const cb = (dash.meal_combos || []).find((x) => x.id === b.dataset.cid);
          if (!cb) return;
          const items = (cb.items || []).map((x) => ({ ...x, meal_type: cb.meal_type || fitState.mealType }));
          try {
            const res = await api("/api/fitness/meal", {
              method: "POST",
              body: JSON.stringify({ action: "add", date: fitState.date, items, source: "combo" }),
            });
            if (res.dashboard) renderFitnessDashboard(res.dashboard);
            toast(`已一键记入「${cb.name}」`);
          } catch (ex) { toast(ex.message); }
        });
      });
    }

    const dBar = $("#fit-meal-dist-bar"), dLeg = $("#fit-meal-dist-legend");
    if (dBar && dLeg) {
      const md = dash.summary?.meal_dist || {};
      const total = Math.max(1, (md.breakfast || 0) + (md.lunch || 0) + (md.dinner || 0) + (md.snack || 0));
      const parts = [
        ["bf", "早餐", md.breakfast || 0],
        ["lu", "午餐", md.lunch || 0],
        ["di", "晚餐", md.dinner || 0],
        ["sn", "加餐", md.snack || 0],
      ];
      dBar.innerHTML = parts.map(([cls, _, v]) => v > 0 ? `<div class="fit-dist-seg ${cls}" style="width:${(v / total) * 100}%"></div>` : "").join("");
      dLeg.innerHTML = parts.map(([_, lbl, v]) => `<span>${lbl} <b>${v}</b> kcal (${Math.round((v / total) * 100)}%)</span>`).join("");
    }
  }

  function renderFitWeekSchedule(dash) {
    const box = $("#fit-week-sched-grid");
    if (!box) return;
    const wdNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    const sched = dash.week_schedule || {};
    const plans = dash.plans || [];
    const curWd = Number(dash.weekday ?? 0);
    box.innerHTML = wdNames.map((nm, i) => {
      const pid = sched[String(i)] || "";
      const pl = plans.find((x) => x.id === pid);
      const shortName = pl ? pl.name.replace(/^居家[^·]*·\s*/, "").slice(0, 12) : "休息恢复";
      return `
        <button type="button" class="fit-wd-card ${i === curWd ? "is-today" : ""}" data-wd="${i}" title="点击切换${nm}训练安排">
          <div class="fit-wd-day">${nm}${i === curWd ? " · 今" : ""}</div>
          <div class="fit-wd-plan ${pl ? "" : "rest"}">${escapeHtml(shortName)}</div>
        </button>
      `;
    }).join("");
    box.querySelectorAll(".fit-wd-card").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wd = String(btn.dataset.wd);
        const ids = ["", ...plans.map((p) => p.id)];
        const curIdx = Math.max(0, ids.indexOf(sched[wd] || ""));
        const nextId = ids[(curIdx + 1) % ids.length];
        const nextPlan = plans.find((p) => p.id === nextId);
        try {
          const res = await api("/api/fitness/schedule", {
            method: "POST",
            body: JSON.stringify({ schedule: { [wd]: nextId }, date: fitState.date }),
          });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`${wdNames[Number(wd)]}已设为：${nextPlan ? nextPlan.name : "休息恢复日"}`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  function renderFitExLib() {
    const box = $("#fit-exlib-grid");
    const guides = fitState.dash?.exercise_guides || {};
    if (!box) return;
    const q = ($("#fit-ex-search")?.value || "").trim().toLowerCase();
    const items = Object.entries(guides).filter(([name, g]) => {
      if (fitExCat !== "全部" && g.group !== fitExCat) return false;
      if (q && !`${name} ${g.group} ${g.equip || ""} ${g.cue || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    box.innerHTML = items.map(([name, g]) => `
      <div class="fit-exlib-item">
        <div class="fit-card-head" style="margin:0;">
          <div class="ais-card-left">
            <strong style="font-size:12.5px;color:#faf6ee;">${escapeHtml(name)}</strong>
            <span class="ais-soft-tag">${escapeHtml(g.group)}</span>
            <span class="ais-soft-tag">${escapeHtml(g.equip || "徒手")}</span>
          </div>
          <button type="button" class="btn btn-xs btn-soft fit-exlib-add" data-exname="${escapeHtml(name)}">＋ 加入</button>
        </div>
        <div class="fit-card-sub" style="margin:0;">${escapeHtml(g.cue)}</div>
        <div class="fit-prev-hint">呼吸：${escapeHtml(g.breath)}</div>
      </div>
    `).join("") || `<div class="muted-text" style="grid-column:1/-1;text-align:center;padding:12px;">没有匹配的动作</div>`;

    box.querySelectorAll(".fit-exlib-add").forEach((b) => {
      b.addEventListener("click", async () => {
        const ename = b.dataset.exname;
        const g = guides[ename] || {};
        const defaultReps = g.timed ? 30 : 12;
        const sets = Array.from({ length: g.timed ? 2 : 3 }, () => ({ weight: 0, reps: defaultReps, done: false }));
        const curWks = fitState.dash?.workouts || [];
        const targetWk = curWks.find((x) => x.kind !== "cardio");
        let payloadWk;
        if (targetWk) {
          payloadWk = JSON.parse(JSON.stringify(targetWk));
          payloadWk.exercises = payloadWk.exercises || [];
          payloadWk.exercises.push({ name: ename, group: g.group || "全身", rest_sec: g.timed ? 30 : 60, timed: !!g.timed, sets });
        } else {
          payloadWk = { title: "居家自由训练", kind: "strength", exercises: [{ name: ename, group: g.group || "全身", rest_sec: g.timed ? 30 : 60, timed: !!g.timed, sets }] };
        }
        try {
          const res = await api("/api/fitness/workout", { method: "POST", body: JSON.stringify({ action: "save", date: fitState.date, workout: payloadWk }) });
          if (res.dashboard) renderFitnessDashboard(res.dashboard);
          toast(`已将「${ename}」加入今日训练`);
        } catch (ex) { toast(ex.message); }
      });
    });
  }

  $("#btn-fit-toggle-exlib")?.addEventListener("click", () => $("#fit-exlib-box")?.classList.toggle("hidden"));
  $$("#fit-ex-cats .ais-preset-chip").forEach((b) => {
    b.addEventListener("click", () => {
      fitExCat = b.dataset.ecat || "全部";
      $$("#fit-ex-cats .ais-preset-chip").forEach((x) => x.classList.toggle("active", x === b));
      renderFitExLib();
    });
  });
  $("#fit-ex-search")?.addEventListener("input", renderFitExLib);

  $("#btn-fit-toggle-ai-plan")?.addEventListener("click", () => $("#fit-ai-plan-form")?.classList.toggle("hidden"));
  $("#btn-fit-ai-plan-close")?.addEventListener("click", () => $("#fit-ai-plan-form")?.classList.add("hidden"));
  $("#fit-ai-plan-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#btn-fit-ai-plan-go");
    if (btn) { btn.disabled = true; btn.textContent = "AI 定制中..."; }
    try {
      const res = await api("/api/fitness/ai-plan", {
        method: "POST",
        body: JSON.stringify({
          equipment: $("#fit-ap-equip").value,
          minutes: parseInt($("#fit-ap-min").value, 10) || 25,
          focus: $("#fit-ap-focus").value,
          note: $("#fit-ap-note").value.trim(),
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      $("#fit-ai-plan-form")?.classList.add("hidden");
      toast(`专属课表「${res.plan?.name || "AI 定制课表"}」已生成并保存！可直接点 ▶ 沉浸跟练`);
    } catch (ex) { toast(`生成课表失败：${ex.message}`); }
    finally { if (btn) { btn.disabled = false; btn.textContent = "生成并保存专属课表"; } }
  });

  function renderFitMuscleMap(dash) {
    const box = $("#fit-muscle-map");
    if (!box) return;
    const h = dash.muscle_heat || {};
    const fillFor = (sets) => {
      if (!sets) return "rgba(255,255,255,0.08)";
      if (sets <= 3) return "rgba(212,180,131,0.34)";
      if (sets <= 7) return "rgba(212,180,131,0.62)";
      return "rgba(243,210,138,0.92)";
    };
    const fChest = fillFor(h["胸部"] || 0);
    const fShould = fillFor(h["肩部"] || 0);
    const fArm = fillFor(h["手臂"] || 0);
    const fCore = fillFor(h["核心"] || 0);
    const fLeg = fillFor(h["下肢"] || 0);
    const fBack = fillFor(h["背部"] || 0);
    const fGlute = fillFor(h["臀腿"] || 0);

    const frontSvg = `
      <svg class="fit-body-svg" viewBox="0 0 110 220" aria-label="正面肌群热力图">
        <text x="55" y="13" text-anchor="middle" fill="rgba(245,242,235,0.45)" font-size="10">正面</text>
        <circle cx="55" cy="31" r="12" fill="rgba(255,255,255,0.1)"/>
        <rect x="26" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="70" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="40" y="50" width="30" height="22" rx="7" fill="${fChest}"><title>胸部：${h["胸部"] || 0}组</title></rect>
        <rect x="23" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="76" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="41" y="75" width="28" height="38" rx="6" fill="${fCore}"><title>核心：${h["核心"] || 0}组</title></rect>
        <rect x="38" y="117" width="15" height="52" rx="7" fill="${fLeg}"><title>下肢：${h["下肢"] || 0}组</title></rect>
        <rect x="57" y="117" width="15" height="52" rx="7" fill="${fLeg}"><title>下肢：${h["下肢"] || 0}组</title></rect>
        <rect x="40" y="172" width="12" height="36" rx="5" fill="${fLeg}" opacity="0.65"/>
        <rect x="58" y="172" width="12" height="36" rx="5" fill="${fLeg}" opacity="0.65"/>
      </svg>`;
    const backSvg = `
      <svg class="fit-body-svg" viewBox="0 0 110 220" aria-label="背面肌群热力图">
        <text x="55" y="13" text-anchor="middle" fill="rgba(245,242,235,0.45)" font-size="10">背面</text>
        <circle cx="55" cy="31" r="12" fill="rgba(255,255,255,0.1)"/>
        <rect x="26" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <rect x="70" y="48" width="14" height="14" rx="6" fill="${fShould}"><title>肩部：${h["肩部"] || 0}组</title></rect>
        <path d="M39 50 H71 L67 104 H43 Z" fill="${fBack}"><title>背部：${h["背部"] || 0}组</title></path>
        <rect x="23" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="76" y="65" width="11" height="42" rx="5" fill="${fArm}"><title>手臂：${h["手臂"] || 0}组</title></rect>
        <rect x="38" y="106" width="34" height="22" rx="9" fill="${fGlute}"><title>臀腿：${h["臀腿"] || 0}组</title></rect>
        <rect x="39" y="131" width="14" height="40" rx="6" fill="${fGlute}" opacity="0.82"/>
        <rect x="57" y="131" width="14" height="40" rx="6" fill="${fGlute}" opacity="0.82"/>
        <rect x="40" y="174" width="12" height="34" rx="5" fill="${fLeg}" opacity="0.55"/>
        <rect x="58" y="174" width="12" height="34" rx="5" fill="${fLeg}" opacity="0.55"/>
      </svg>`;
    const legendHtml = Object.entries(h).map(([k, v]) => `
      <div class="fit-ml-item">
        <span>${escapeHtml(k)}</span>
        <strong class="ais-mono" style="color:${v > 0 ? "#f3dfb8" : "rgba(245,242,235,0.38)"};">${v} 组</strong>
      </div>
    `).join("");
    box.innerHTML = `<div class="fit-muscle-svgs">${frontSvg}${backSvg}</div><div class="fit-muscle-legend">${legendHtml}</div>`;
  }

  function renderFitCalendarAndBadges(dash) {
    const calBox = $("#fit-calendar-grid");
    if (calBox) {
      calBox.innerHTML = (dash.calendar || []).map((c) => `
        <button type="button" class="fit-cal-cell lv${c.level} ${c.date === fitState.date ? "is-sel" : ""}" data-cdate="${c.date}" title="${c.date}${c.trained ? " · 已训练" : ""}${c.has_meal ? " · 已记餐" : ""}">${c.day}</button>
      `).join("");
      calBox.querySelectorAll(".fit-cal-cell").forEach((b) => {
        b.addEventListener("click", () => {
          loadFitnessDashboard(b.dataset.cdate);
          toast(`已切换到 ${b.dataset.cdate}`);
        });
      });
    }
    const bBox = $("#fit-badges-grid");
    if (bBox) {
      bBox.innerHTML = (dash.achievements || []).map((a) => `
        <div class="fit-badge-tile ${a.unlocked ? "unlocked" : ""}" title="${escapeHtml(a.desc)}">
          <div class="fit-badge-name">${a.unlocked ? "✦ " : ""}${escapeHtml(a.name)}</div>
          <div class="fit-badge-desc">${escapeHtml(a.desc)}</div>
        </div>
      `).join("");
    }
  }

  // --- Keep-Style Fullscreen Guided Voice Workout Player ---
  const fitPlayer = {
    workout: null,
    exIdx: 0,
    setIdx: 0,
    phase: "exercise", // exercise | rest | done
    voiceOn: true,
    startedAt: 0,
    timerHandle: null,
    timerEndAt: 0,
    timerTotalSec: 0,
    pausedRemMs: 0,
    newPrs: [],
  };

  function speakFitZh(text) {
    if (!fitPlayer.voiceOn || !text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function clearFitPlayerTimer() {
    if (fitPlayer.timerHandle) {
      clearInterval(fitPlayer.timerHandle);
      fitPlayer.timerHandle = null;
    }
  }

  function closeFitGuidedPlayer() {
    clearFitPlayerTimer();
    try { window.speechSynthesis?.cancel(); } catch {}
    $("#fit-player-modal")?.classList.add("hidden");
    fitPlayer.workout = null;
  }

  async function saveFitPlayerWorkout() {
    if (!fitPlayer.workout) return;
    try {
      const elapsedMin = Math.max(1, Math.round((Date.now() - fitPlayer.startedAt) / 60000));
      fitPlayer.workout.duration_min = Math.max(fitPlayer.workout.duration_min || 0, elapsedMin);
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({ action: "save", date: fitState.date, workout: fitPlayer.workout, source: "guided" }),
      });
      if (res.new_prs && res.new_prs.length) {
        res.new_prs.forEach((p) => { if (!fitPlayer.newPrs.includes(p)) fitPlayer.newPrs.push(p); });
      }
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
    } catch {}
  }

  function renderFitGuidedPlayerStage() {
    const stage = $("#fit-pl-stage");
    const wk = fitPlayer.workout;
    if (!stage || !wk) return;
    clearFitPlayerTimer();

    const exs = wk.exercises || [];
    const totalSetsAll = exs.reduce((a, e) => a + (e.sets || []).length, 0) || 1;
    const doneSetsAll = exs.reduce((a, e) => a + (e.sets || []).filter((s) => s.done).length, 0);
    if ($("#fit-pl-title")) $("#fit-pl-title").textContent = wk.title || "居家跟练";
    if ($("#fit-pl-prog-fill")) $("#fit-pl-prog-fill").style.width = `${Math.round((doneSetsAll / totalSetsAll) * 100)}%`;

    if (fitPlayer.phase === "done" || fitPlayer.exIdx >= exs.length) {
      const elapsedMin = Math.max(1, Math.round((Date.now() - fitPlayer.startedAt) / 60000));
      if ($("#fit-pl-step-badge")) $("#fit-pl-step-badge").textContent = "训练完成";
      speakFitZh("恭喜完成今天的居家训练！记得多喝温水，补充优质蛋白质。");
      stage.innerHTML = `
        <span class="ais-gold-tag" style="font-size:13px;padding:4px 12px;">✦ 打卡成功</span>
        <div class="fit-pl-ex-name">今日居家训练圆满完成！</div>
        <div class="fit-card-sub" style="font-size:13px;">坚持比完美更重要，你已经比昨天更强了一步。</div>
        <div class="fit-ring-stats" style="max-width:420px;margin:8px 0;">
          <div class="fit-stat-col"><span class="fit-stat-k">完成组数</span><strong class="fit-stat-v gold">${doneSetsAll}/${totalSetsAll}</strong></div>
          <div class="fit-stat-col"><span class="fit-stat-k">跟练用时</span><strong class="fit-stat-v">${elapsedMin} 分钟</strong></div>
          <div class="fit-stat-col"><span class="fit-stat-k">估算消耗</span><strong class="fit-stat-v gold">${wk.est_kcal || 180} kcal</strong></div>
        </div>
        ${fitPlayer.newPrs.length ? `<div class="ais-gold-tag">突破新 PR：${escapeHtml(fitPlayer.newPrs.join("、"))}</div>` : ""}
        <div class="fit-pl-controls" style="margin-top:12px;">
          <button type="button" id="btn-fit-pl-finish" class="btn btn-primary fit-pl-main-btn">保存并返回看板</button>
        </div>
      `;
      $("#btn-fit-pl-finish")?.addEventListener("click", closeFitGuidedPlayer);
      return;
    }

    const ex = exs[fitPlayer.exIdx];
    const sets = ex.sets || [];
    const curSet = sets[fitPlayer.setIdx] || { weight: 0, reps: 12, done: false };
    const guides = fitState.dash?.exercise_guides || {};
    const g = guides[ex.name] || { cue: ex.cue || "保持核心稳定、动作匀速控制，切勿借力代偿。", breath: ex.breath || "发力吐气，还原吸气" };
    if ($("#fit-pl-step-badge")) $("#fit-pl-step-badge").textContent = `动作 ${fitPlayer.exIdx + 1}/${exs.length} · 第 ${fitPlayer.setIdx + 1}/${sets.length} 组`;

    if (fitPlayer.phase === "rest") {
      const restSec = Math.max(10, Number(ex.rest_sec) || 45);
      const nextLabel = fitPlayer.setIdx + 1 < sets.length
        ? `${ex.name} · 第 ${fitPlayer.setIdx + 2} 组`
        : (fitPlayer.exIdx + 1 < exs.length ? `下一动作：${exs[fitPlayer.exIdx + 1].name}` : "全部动作即将完成");
      speakFitZh(`休息 ${restSec} 秒，放松调整呼吸。接下来是 ${nextLabel}`);
      stage.innerHTML = `
        <span class="ais-soft-tag">组间休息恢复</span>
        <div class="fit-pl-big-ring">
          <svg viewBox="0 0 156 156">
            <circle class="fit-ring-bg" cx="78" cy="78" r="64" />
            <circle id="fit-pl-ring-arc" class="fit-ring-arc" cx="78" cy="78" r="64" stroke-dasharray="402.12" stroke-dashoffset="0" />
          </svg>
          <div class="fit-ring-center">
            <div class="fit-ring-lbl">休息倒计时</div>
            <div id="fit-pl-big-clock" class="fit-pl-big-val">${restSec}s</div>
          </div>
        </div>
        <div class="fit-pl-next-box">${escapeHtml(nextLabel)}</div>
        <div class="fit-pl-controls">
          <button type="button" id="btn-fit-pl-rest-add" class="btn btn-sm btn-soft">+15秒</button>
          <button type="button" id="btn-fit-pl-rest-skip" class="btn btn-primary fit-pl-main-btn">跳过休息 · 下一组 →</button>
        </div>
      `;
      const advanceAfterRest = () => {
        clearFitPlayerTimer();
        if (fitPlayer.setIdx + 1 < sets.length) {
          fitPlayer.setIdx += 1;
        } else {
          fitPlayer.exIdx += 1;
          fitPlayer.setIdx = 0;
        }
        fitPlayer.phase = fitPlayer.exIdx >= exs.length ? "done" : "exercise";
        renderFitGuidedPlayerStage();
      };
      fitPlayer.timerTotalSec = restSec;
      fitPlayer.timerEndAt = Date.now() + restSec * 1000;
      let lastSpoken = -1;
      const tick = () => {
        const remMs = fitPlayer.timerEndAt - Date.now();
        if (remMs <= 0) {
          playFitRestBeep();
          try { navigator.vibrate?.([160, 80, 160]); } catch {}
          advanceAfterRest();
          return;
        }
        const remS = Math.ceil(remMs / 1000);
        if (remS <= 3 && remS !== lastSpoken) {
          lastSpoken = remS;
          speakFitZh(String(remS));
        }
        if ($("#fit-pl-big-clock")) $("#fit-pl-big-clock").textContent = `${remS}s`;
        const pct = Math.max(0, Math.min(1, remMs / (fitPlayer.timerTotalSec * 1000)));
        if ($("#fit-pl-ring-arc")) $("#fit-pl-ring-arc").style.strokeDashoffset = String(402.12 * (1 - pct));
      };
      tick();
      fitPlayer.timerHandle = setInterval(tick, 180);
      $("#btn-fit-pl-rest-add")?.addEventListener("click", () => { fitPlayer.timerEndAt += 15000; fitPlayer.timerTotalSec += 15; });
      $("#btn-fit-pl-rest-skip")?.addEventListener("click", advanceAfterRest);
      return;
    }

    // Exercise active phase (Timed countdown OR Rep completion)
    const isTimed = !!(ex.timed || g.timed);
    const targetVal = curSet.reps || (isTimed ? 30 : 12);
    speakFitZh(`${ex.name}，第 ${fitPlayer.setIdx + 1} 组，目标 ${targetVal}${isTimed ? "秒" : "次"}。${g.breath || ""}`);

    stage.innerHTML = `
      <div class="ais-card-left" style="justify-content:center;">
        <span class="ais-gold-tag">${escapeHtml(ex.group || "居家训练")}</span>
        <span class="ais-soft-tag">第 ${fitPlayer.setIdx + 1} / ${sets.length} 组</span>
      </div>
      <div class="fit-pl-ex-name">${escapeHtml(ex.name)}</div>
      ${isTimed ? `
        <div class="fit-pl-big-ring">
          <svg viewBox="0 0 156 156">
            <circle class="fit-ring-bg" cx="78" cy="78" r="64" />
            <circle id="fit-pl-ring-arc" class="fit-ring-arc ex" cx="78" cy="78" r="64" stroke-dasharray="402.12" stroke-dashoffset="0" />
          </svg>
          <div class="fit-ring-center">
            <div class="fit-ring-lbl">计时动作</div>
            <div id="fit-pl-big-clock" class="fit-pl-big-val">${targetVal}s</div>
          </div>
        </div>
      ` : `
        <div class="fit-pl-big-val" style="font-size:44px;">${targetVal} <span style="font-size:16px;color:rgba(245,242,235,0.6);">次</span></div>
        <div class="fit-pl-inputs">
          <label>重量(kg)<input id="fit-pl-w" class="field-input fit-set-inp" type="number" step="0.5" min="0" value="${curSet.weight || 0}" /></label>
          <label>完成次数<input id="fit-pl-r" class="field-input fit-set-inp" type="number" step="1" min="1" value="${targetVal}" /></label>
        </div>
      `}
      <div class="fit-pl-cue-box">
        <div><strong>动作要领：</strong>${escapeHtml(g.cue)}</div>
        <div style="margin-top:4px;color:#f3dfb8;"><strong>呼吸节奏：</strong>${escapeHtml(g.breath)}</div>
      </div>
      <div class="fit-pl-controls">
        <button type="button" id="btn-fit-pl-prev" class="btn btn-sm btn-ghost">‹ 上一动作</button>
        ${isTimed ? `<button type="button" id="btn-fit-pl-pause" class="btn btn-sm btn-soft">暂停</button>` : ""}
        <button type="button" id="btn-fit-pl-done" class="btn btn-primary fit-pl-main-btn">✓ 完成本组</button>
        <button type="button" id="btn-fit-pl-skip" class="btn btn-sm btn-ghost">跳过 ›</button>
      </div>
    `;

    const completeCurrentSet = async () => {
      clearFitPlayerTimer();
      if (!isTimed) {
        curSet.weight = parseFloat($("#fit-pl-w")?.value || "0") || 0;
        curSet.reps = parseInt($("#fit-pl-r")?.value || String(targetVal), 10) || targetVal;
      }
      curSet.done = true;
      await saveFitPlayerWorkout();
      const isVeryLast = fitPlayer.exIdx === exs.length - 1 && fitPlayer.setIdx === sets.length - 1;
      fitPlayer.phase = isVeryLast ? "done" : "rest";
      renderFitGuidedPlayerStage();
    };

    if (isTimed) {
      fitPlayer.timerTotalSec = targetVal;
      fitPlayer.timerEndAt = Date.now() + targetVal * 1000;
      fitPlayer.pausedRemMs = 0;
      const runTick = () => {
        const remMs = fitPlayer.timerEndAt - Date.now();
        if (remMs <= 0) {
          playFitRestBeep();
          try { navigator.vibrate?.([180, 80, 180]); } catch {}
          completeCurrentSet();
          return;
        }
        const remS = Math.ceil(remMs / 1000);
        if ($("#fit-pl-big-clock")) $("#fit-pl-big-clock").textContent = `${remS}s`;
        const pct = Math.max(0, Math.min(1, remMs / (fitPlayer.timerTotalSec * 1000)));
        if ($("#fit-pl-ring-arc")) $("#fit-pl-ring-arc").style.strokeDashoffset = String(402.12 * (1 - pct));
      };
      runTick();
      fitPlayer.timerHandle = setInterval(runTick, 180);
      $("#btn-fit-pl-pause")?.addEventListener("click", (e) => {
        const b = e.currentTarget;
        if (fitPlayer.timerHandle) {
          fitPlayer.pausedRemMs = Math.max(1000, fitPlayer.timerEndAt - Date.now());
          clearFitPlayerTimer();
          b.textContent = "继续";
        } else {
          fitPlayer.timerEndAt = Date.now() + (fitPlayer.pausedRemMs || 10000);
          fitPlayer.timerHandle = setInterval(runTick, 180);
          b.textContent = "暂停";
        }
      });
    }

    $("#btn-fit-pl-done")?.addEventListener("click", completeCurrentSet);
    $("#btn-fit-pl-prev")?.addEventListener("click", () => {
      if (fitPlayer.exIdx > 0) { fitPlayer.exIdx -= 1; fitPlayer.setIdx = 0; fitPlayer.phase = "exercise"; renderFitGuidedPlayerStage(); }
    });
    $("#btn-fit-pl-skip")?.addEventListener("click", () => {
      if (fitPlayer.exIdx + 1 < exs.length) { fitPlayer.exIdx += 1; fitPlayer.setIdx = 0; fitPlayer.phase = "exercise"; }
      else { fitPlayer.phase = "done"; }
      renderFitGuidedPlayerStage();
    });
  }

  function openFitGuidedPlayer(workoutObj) {
    if (!workoutObj || !(workoutObj.exercises || []).length) {
      toast("该训练暂无动作明细，无法启动跟练播放器");
      return;
    }
    fitPlayer.workout = JSON.parse(JSON.stringify(workoutObj));
    fitPlayer.startedAt = Date.now();
    fitPlayer.newPrs = [];
    // Resume from first incomplete set automatically
    let foundEx = 0, foundSet = 0, found = false;
    (fitPlayer.workout.exercises || []).forEach((ex, ei) => {
      if (found) return;
      (ex.sets || []).forEach((s, si) => {
        if (!found && !s.done) { foundEx = ei; foundSet = si; found = true; }
      });
    });
    fitPlayer.exIdx = foundEx;
    fitPlayer.setIdx = foundSet;
    fitPlayer.phase = found ? "exercise" : "done";
    $("#fit-player-modal")?.classList.remove("hidden");
    syncNavGuard();
    renderFitGuidedPlayerStage();
  }

  async function startPlanWithGuidedPlayer(planId) {
    const dash = fitState.dash;
    if (!dash) return;
    const pl = (dash.plans || []).find((x) => x.id === planId) || (dash.plans || [])[0];
    if (!pl) return;
    try {
      const res = await api("/api/fitness/workout", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          date: fitState.date,
          source: "guided",
          workout: {
            title: pl.name,
            kind: "strength",
            duration_min: pl.duration_min || 25,
            est_kcal: pl.est_kcal || 180,
            exercises: JSON.parse(JSON.stringify(pl.exercises || [])),
          },
        }),
      });
      if (res.dashboard) renderFitnessDashboard(res.dashboard);
      if (res.workout) openFitGuidedPlayer(res.workout);
    } catch (ex) { toast(ex.message); }
  }

  $("#btn-fit-start-guided-today")?.addEventListener("click", (e) => {
    startPlanWithGuidedPlayer(e.currentTarget.dataset.planId || "home_zero_full");
  });
  $("#btn-fit-pl-close")?.addEventListener("click", closeFitGuidedPlayer);
  $("#btn-fit-pl-voice")?.addEventListener("click", (e) => {
    fitPlayer.voiceOn = !fitPlayer.voiceOn;
    e.currentTarget.textContent = fitPlayer.voiceOn ? "语音：开" : "语音：关";
    if (!fitPlayer.voiceOn) try { window.speechSynthesis?.cancel(); } catch {}
  });
  $("#btn-bills-budget")?.addEventListener("click", async () => {
    const val = prompt("请输入每月预算金额（元）：", "3000");
    if (val === null) return;
    const num = parseFloat(val);
    if (isNaN(num) || num < 0) return toast("请输入有效数字");
    try {
      const res = await api("/api/bills/budget", {
        method: "POST",
        body: JSON.stringify({ budget: num, month: billsCurrentMonth }),
      });
      renderBills(res.summary);
      toast("预算已更新");
    } catch (err) { toast(err.message || "更新失败"); }
  });
  $("#bills-manual-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = parseFloat($("#bill-amount")?.value || "0");
    if (!amount || amount <= 0) return toast("请输入有效金额");
    try {
      const res = await api("/api/bills/add", {
        method: "POST",
        body: JSON.stringify({
          type: $("#bill-type")?.value || "expense",
          amount,
          category: $("#bill-category")?.value || "其他",
          date: $("#bill-date")?.value || "",
          note: ($("#bill-note")?.value || "").trim(),
          month: billsCurrentMonth,
        }),
      });
      $("#bill-amount").value = "";
      $("#bill-note").value = "";
      renderBills(res.summary);
      toast("记账成功");
    } catch (err) { toast(err.message || "记账失败"); }
  });
  $("#btn-bills-ai-submit")?.addEventListener("click", async () => {
    const inp = $("#bills-ai-input");
    const txt = (inp?.value || "").trim();
    if (!txt) return toast("请先输入或粘贴账单内容");
    const btn = $("#btn-bills-ai-submit");
    const replyBox = $("#bills-ai-reply");
    btn.disabled = true;
    btn.textContent = "AI 整理中...";
    try {
      const res = await api("/api/bills/ai-parse", {
        method: "POST",
        body: JSON.stringify({ text: txt, month: billsCurrentMonth }),
      });
      inp.value = "";
      if (replyBox) {
        replyBox.textContent = res.reply || "已完成整理入账";
        replyBox.classList.remove("hidden");
      }
      renderBills(res.summary);
      toast("AI 已整理并写入账单");
    } catch (err) {
      toast(err.message || "AI 整理失败，请检查 AI 助手配置");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI 整理入账";
    }
  });
