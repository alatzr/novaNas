  // ============================================================
  // 账单统计系统 v2 (旗舰账本：今日汇总 / SVG 图表 / 消费日历 / 默认折叠按日分组)
  // ============================================================
  let billsCurrentMonth = "";
  const billsState = {
    unlocked: false,
    defaultPinChanged: false,
    unlocking: false,
    data: null,
    viz: "trend",
    filterDay: "",
    filterCat: "",
    filterType: "",
    search: "",
  };
  const BILL_PALETTE = ["#d4b483", "#60a5fa", "#34d399", "#f472b6", "#fbbf24", "#a78bfa", "#fb7185", "#2dd4bf", "#94a3b8"];
  const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  function billFormatDayLabel(iso, todayIso) {
    if (!iso) return "未知日期";
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const wd = WEEKDAYS_ZH[dt.getDay()] || "";
    const tag = iso === todayIso ? " · 今天" : "";
    return `${iso} ${wd}${tag}`;
  }

  function billsOpenAndFilter({ day = null, cat = null } = {}) {
    if (day !== null) billsState.filterDay = day;
    if (cat !== null) {
      billsState.filterCat = cat;
      const fc = $("#bills-filter-cat");
      if (fc) fc.value = cat;
    }
    const det = $("#bills-ledger-details");
    if (det) {
      det.open = true;
      det.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    renderBillsLedger();
  }

  function openBillEditModal(rec, allCats) {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.64);backdrop-filter:blur(8px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(420px,94vw);border-radius:18px;background:rgba(18,20,27,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.72);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:12px";
    const opts = (allCats.includes(rec.category) ? allCats : [rec.category, ...allCats])
      .map((c) => `<option value="${esc(c)}"${c === rec.category ? " selected" : ""}>${esc(c)}</option>`).join("");
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="font-size:15px;font-weight:600;color:#f0d9ab;">编辑账单记录</div>
        <button type="button" class="icon-btn be-close">✕</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">收支类型</label>
          <select class="input-field be-type">
            <option value="expense"${rec.type !== "income" ? " selected" : ""}>支出</option>
            <option value="income"${rec.type === "income" ? " selected" : ""}>收入</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">金额 (元)</label>
          <input type="number" step="0.01" min="0.01" class="input-field be-amt" value="${Number(rec.amount || 0).toFixed(2)}" />
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">分类</label>
          <select class="input-field be-cat">${opts}</select>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          <label style="font-size:12px;color:rgba(245,242,235,.7);">日期</label>
          <input type="date" class="input-field be-date" value="${esc(rec.date || "")}" />
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        <label style="font-size:12px;color:rgba(245,242,235,.7);">备注</label>
        <input type="text" class="input-field be-note" value="${esc(rec.note || "")}" placeholder="备注内容" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
        <button type="button" class="btn btn-sm btn-soft be-cancel">取消</button>
        <button type="button" class="btn btn-sm btn-primary be-save">保存修改</button>
      </div>`;
    const close = () => box.remove();
    panel.querySelector(".be-close").onclick = close;
    panel.querySelector(".be-cancel").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };
    panel.querySelector(".be-save").onclick = async () => {
      const amt = parseFloat(panel.querySelector(".be-amt").value || "0");
      if (!amt || amt <= 0) return toast("请输入有效金额");
      try {
        const res = await api("/api/bills/update", {
          method: "POST",
          body: JSON.stringify({
            id: rec.id,
            type: panel.querySelector(".be-type").value,
            amount: amt,
            category: panel.querySelector(".be-cat").value,
            date: panel.querySelector(".be-date").value,
            note: panel.querySelector(".be-note").value,
            month: billsCurrentMonth,
          }),
        });
        close();
        renderBills(res.summary);
        toast("账单已更新");
      } catch (err) { _handleBillsApiError(err, "更新失败"); }
    };
    box.appendChild(panel);
    document.body.appendChild(box);
  }

  function renderBillsDonut(cats, totalExpense) {
    const wrap = $("#bills-donut-wrap");
    if (!wrap) return;
    if (!cats.length || totalExpense <= 0) {
      wrap.innerHTML = `<div class="muted-text" style="font-size:12px;">暂无支出</div>`;
      return;
    }
    const r = 56, cx = 73, cy = 73, circ = 2 * Math.PI * r;
    let offset = 0;
    const segs = cats.map((c, idx) => {
      const frac = Math.max(0.008, (c.amount || 0) / totalExpense);
      const len = frac * circ;
      const color = BILL_PALETTE[idx % BILL_PALETTE.length];
      const svg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += len;
      return svg;
    }).join("");
    const totNum = Number(totalExpense || 0);
    const totStr = Number.isInteger(totNum) ? String(totNum) : totNum.toFixed(2);
    wrap.innerHTML = `
      <svg viewBox="0 0 146 146" width="146" height="146">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="18" />
        ${segs}
      </svg>
      <div class="bills-donut-center">
        <strong>¥${totStr}</strong>
        <span>总支出</span>
      </div>`;
  }

  function renderBillsTrend(data) {
    const box = $("#bills-viz-trend");
    if (!box) return;
    const rows = (data.daily_trend || []).filter((x) => x.expense > 0 || x.income > 0).slice(-14);
    if (!rows.length) {
      box.innerHTML = `<div class="muted-text" style="padding:36px 0;text-align:center;font-size:12.5px;">本周期暂无每日消费趋势</div>`;
      return;
    }
    const W = 460, H = 185, padL = 12, padR = 12, padT = 22, padB = 26;
    const maxV = Math.max(10, ...rows.map((r) => r.expense || 0), data.daily_avg || 0);
    const step = (W - padL - padR) / rows.length;
    const bw = Math.min(24, Math.max(10, step * 0.56));
    const plotH = H - padT - padB;
    const avgY = data.daily_avg > 0 ? (padT + plotH * (1 - data.daily_avg / maxV)) : null;

    const bars = rows.map((r, idx) => {
      const val = r.expense || 0;
      const bh = Math.max(val > 0 ? 4 : 0, (val / maxV) * plotH);
      const x = padL + idx * step + (step - bw) / 2;
      const y = padT + plotH - bh;
      const isToday = r.day === data.today_date;
      const lbl = (r.day || "").slice(5);
      return `
        <g class="bills-bar-g" data-bday="${esc(r.day)}" style="cursor:pointer;">
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${isToday ? "#f0d9ab" : "rgba(212,180,131,0.58)"}" />
          ${val > 0 ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#e6cca0" font-size="9.5">${val >= 100 ? Math.round(val) : val.toFixed(0)}</text>` : ""}
          <text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="rgba(245,242,235,0.55)" font-size="9.5">${esc(lbl)}</text>
        </g>`;
    }).join("");

    const avgLine = avgY != null
      ? `<line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="rgba(96,165,250,0.65)" stroke-dasharray="4 3" stroke-width="1.2" />
         <text x="${W - padR}" y="${(avgY - 4).toFixed(1)}" text-anchor="end" fill="#93c5fd" font-size="9.5">日均 ¥${Number(data.daily_avg).toFixed(0)}</text>`
      : "";

    box.innerHTML = `<svg class="bills-trend-svg" viewBox="0 0 ${W} ${H}">${avgLine}${bars}</svg>`;
    box.querySelectorAll(".bills-bar-g").forEach((g) => {
      g.addEventListener("click", () => billsOpenAndFilter({ day: g.dataset.bday }));
    });
  }

  function renderBillsCalendar(data) {
    const box = $("#bills-viz-calendar");
    if (!box) return;
    const monthStr = data.month && /^\d{4}-\d{2}$/.test(data.month) ? data.month : (data.today_date || "").slice(0, 7);
    if (!monthStr) {
      box.innerHTML = `<div class="muted-text" style="padding:24px 0;text-align:center;">请选择具体月份查看日历</div>`;
      return;
    }
    const [y, m] = monthStr.split("-").map(Number);
    const firstWd = new Date(y, m - 1, 1).getDay(); // 0=Sun
    const offset = (firstWd + 6) % 7; // Monday-first
    const daysTotal = new Date(y, m, 0).getDate();
    const calMap = data.calendar_days || {};
    const avg = Math.max(20, data.daily_avg || 50);

    let cells = "";
    for (let i = 0; i < offset; i++) cells += `<div class="bills-cal-cell empty"></div>`;
    for (let d = 1; d <= daysTotal; d++) {
      const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const info = calMap[iso];
      const exp = info ? (info.expense || 0) : 0;
      let lv = "";
      if (exp > 0) {
        if (exp >= avg * 2.2) lv = "lv4";
        else if (exp >= avg * 1.2) lv = "lv3";
        else if (exp >= avg * 0.5) lv = "lv2";
        else lv = "lv1";
      }
      const isToday = iso === data.today_date;
      cells += `
        <div class="bills-cal-cell ${lv} ${isToday ? "today" : ""}" data-calday="${iso}" title="${iso}${exp > 0 ? ` 支出 ¥${exp.toFixed(2)}` : " 无支出"}">
          <span class="bills-cal-day">${d}</span>
          <span class="bills-cal-amt">${exp > 0 ? (exp >= 1000 ? (exp / 1000).toFixed(1) + "k" : "¥" + Math.round(exp)) : ""}</span>
        </div>`;
    }
    box.innerHTML = `
      <div class="bills-cal-head"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
      <div class="bills-cal-grid">${cells}</div>`;
    box.querySelectorAll("[data-calday]").forEach((cell) => {
      cell.addEventListener("click", () => billsOpenAndFilter({ day: cell.dataset.calday }));
    });
  }

  function renderBillsTop(data) {
    const box = $("#bills-viz-top");
    if (!box) return;
    const tops = data.top_expenses || [];
    if (!tops.length) {
      box.innerHTML = `<div class="muted-text" style="padding:28px 0;text-align:center;font-size:12.5px;">暂无支出记录</div>`;
      return;
    }
    box.innerHTML = `<div class="bills-top-list">${tops.map((r, i) => `
      <div class="bills-top-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span class="bills-top-rank">${i + 1}</span>
          <span class="lt-pill">${esc(r.category)}</span>
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.note || r.category)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
          <span class="muted-text" style="font-size:11px;">${esc((r.date || "").slice(5))}</span>
          <b class="lt-red">¥${Number(r.amount || 0).toFixed(2)}</b>
        </div>
      </div>`).join("")}</div>`;
  }

  function renderBillsLedger() {
    const data = billsState.data;
    const listBox = $("#bills-list");
    const activeBar = $("#bills-filter-active-bar");
    const clearBtn = $("#bills-filter-clear");
    if (!data || !listBox) return;

    const allCats = (data.categories && data.categories.length)
      ? data.categories
      : ["餐饮", "零食饮品", "烟酒茶", "交通", "居住", "会员订阅", "数码云服务", "礼品鲜花", "购物", "娱乐", "运动健身", "医疗", "社交", "其他", "工资", "兼职", "理财", "退款"];
    let recs = data.records || [];
    const kw = (billsState.search || "").trim().toLowerCase();
    if (billsState.filterDay) recs = recs.filter((r) => r.date === billsState.filterDay);
    if (billsState.filterCat) recs = recs.filter((r) => r.category === billsState.filterCat);
    if (billsState.filterType) recs = recs.filter((r) => (r.type || "expense") === billsState.filterType);
    if (kw) recs = recs.filter((r) => (`${r.note || ""} ${r.category || ""} ${r.date || ""}`).toLowerCase().includes(kw));

    const hasFilter = !!(billsState.filterDay || billsState.filterCat || billsState.filterType || kw);
    clearBtn?.classList.toggle("hidden", !hasFilter);
    if (activeBar) {
      if (hasFilter) {
        const tags = [];
        if (billsState.filterDay) tags.push(`日期: ${billsState.filterDay}`);
        if (billsState.filterCat) tags.push(`分类: ${billsState.filterCat}`);
        if (billsState.filterType) tags.push(billsState.filterType === "income" ? "仅收入" : "仅支出");
        if (kw) tags.push(`搜索: ${kw}`);
        const fltExp = recs.filter((r) => r.type !== "income").reduce((s, r) => s + Number(r.amount || 0), 0);
        activeBar.innerHTML = `<span>已筛选 ${recs.length} 笔（支出 ¥${fltExp.toFixed(2)}）· ${esc(tags.join(" · "))}</span>`;
        activeBar.classList.remove("hidden");
      } else {
        activeBar.classList.add("hidden");
      }
    }

    if (!recs.length) {
      listBox.innerHTML = `<div class="muted-text" style="padding:18px 0;text-align:center;">${hasFilter ? "当前筛选条件下没有账单记录" : "本月还没有账单记录，在上方发给 AI 或手动记一笔吧！"}</div>`;
      return;
    }

    // Group records by date
    const groups = [];
    const gmap = new Map();
    for (const r of recs) {
      const d = r.date || "未知日期";
      if (!gmap.has(d)) {
        const g = { date: d, items: [], expense: 0, income: 0 };
        gmap.set(d, g);
        groups.push(g);
      }
      const g = gmap.get(d);
      g.items.push(r);
      if (r.type === "income") g.income += Number(r.amount || 0);
      else g.expense += Number(r.amount || 0);
    }

    listBox.innerHTML = groups.map((g) => {
      const rows = g.items.map((r) => {
        const catOpts = (allCats.includes(r.category) ? allCats : [r.category, ...allCats])
          .map((c) => `<option value="${esc(c)}"${c === r.category ? " selected" : ""}>${esc(c)}</option>`).join("");
        return `
          <div class="lt-rec-item">
            <div class="lt-rec-main">
              <div class="lt-rec-title">
                <select class="lt-cat-sel" data-edit-bill-cat="${esc(r.id)}" title="点击修改分类">${catOpts}</select>
                ${r.source === "ai" ? `<span class="lt-pill lt-pill-ai">AI入账</span>` : ""}
                <span>${esc(r.note || r.category)}</span>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
              <b class="${r.type === "income" ? "lt-green" : "lt-red"}" style="font-size:14.5px;font-variant-numeric:tabular-nums;">
                ${r.type === "income" ? "+" : "-"}¥${Number(r.amount).toFixed(2)}
              </b>
              <button type="button" class="btn btn-xs btn-ghost" data-edit-bill="${esc(r.id)}" title="编辑">改</button>
              <button type="button" class="btn btn-xs btn-ghost" data-del-bill="${esc(r.id)}" title="删除">✕</button>
            </div>
          </div>`;
      }).join("");
      return `
        <div class="bills-day-group">
          <div class="bills-day-hdr">
            <span class="bills-day-date">${esc(billFormatDayLabel(g.date, data.today_date))}</span>
            <span class="bills-day-totals">
              ${g.expense > 0 ? `<span>支 <b class="lt-red">¥${g.expense.toFixed(2)}</b></span>` : ""}
              ${g.income > 0 ? `<span>收 <b class="lt-green">¥${g.income.toFixed(2)}</b></span>` : ""}
              <span>${g.items.length} 笔</span>
            </span>
          </div>
          ${rows}
        </div>`;
    }).join("");

    listBox.querySelectorAll("[data-edit-bill-cat]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        try {
          const res = await api("/api/bills/update", {
            method: "POST",
            body: JSON.stringify({ id: sel.dataset.editBillCat, category: sel.value, month: billsCurrentMonth }),
          });
          renderBills(res.summary);
          toast(`已改归类为「${sel.value}」`);
        } catch (err) { toast(err.message || "修改分类失败"); }
      });
    });
    listBox.querySelectorAll("[data-edit-bill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = (data.records || []).find((x) => x.id === btn.dataset.editBill);
        if (rec) openBillEditModal(rec, allCats);
      });
    });
    listBox.querySelectorAll("[data-del-bill]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const activeMonth = $("#bills-month-select")?.value || billsCurrentMonth || "";
        try {
          const res = await api("/api/bills/delete", {
            method: "POST",
            body: JSON.stringify({ id: btn.dataset.delBill, month: activeMonth }),
          });
          $("#bills-insight-box")?.classList.add("hidden");
          if (res && res.summary) {
            renderBills(res.summary);
          } else {
            await loadBills(activeMonth);
          }
          toast("已删除该笔账单");
        } catch (err) {
          btn.disabled = false;
          await loadBills(activeMonth);
          toast(err.message || "删除失败");
        }
      });
    });
  }

  function renderBills(data) {
    if (!data) return;
    billsState.data = data;
    billsCurrentMonth = data.month || "";
    const sel = $("#bills-month-select");
    if (sel) {
      const months = Array.isArray(data.available_months) ? [...data.available_months] : [];
      if (data.month && data.month !== "all" && !months.includes(data.month)) {
        months.unshift(data.month);
      }
      const opts = months.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("")
        + `<option value="all">全部历史</option>`;
      sel.innerHTML = opts;
      sel.value = data.month || "";
    }
    const fltCat = $("#bills-filter-cat");
    if (fltCat) {
      const cats = data.categories || [];
      const curVal = billsState.filterCat || "";
      fltCat.innerHTML = `<option value="">全部分类</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      fltCat.value = curVal;
    }

    const fmt = (n) => "¥" + Number(n || 0).toFixed(2);
    // Today & Week KPIs
    const td = data.today || { expense: 0, income: 0, count: 0, yesterday_expense: 0 };
    const wk = data.week || { expense: 0, count: 0 };
    if ($("#bills-kpi-today")) $("#bills-kpi-today").textContent = fmt(td.expense);
    if ($("#bills-today-cnt")) $("#bills-today-cnt").textContent = `${td.count || 0} 笔`;
    if ($("#bills-kpi-today-sub")) {
      const diffTxt = td.income > 0 ? `今日入账 +¥${Number(td.income).toFixed(0)} · ` : "";
      $("#bills-kpi-today-sub").textContent = `${diffTxt}昨日 ¥${Number(td.yesterday_expense || 0).toFixed(2)}`;
    }
    if ($("#bills-ledger-today-pill")) {
      $("#bills-ledger-today-pill").textContent = `今日 ${td.count || 0} 笔 · ¥${Number(td.expense || 0).toFixed(2)}`;
    }
    if ($("#bills-kpi-week")) $("#bills-kpi-week").textContent = fmt(wk.expense);
    if ($("#bills-week-cnt")) $("#bills-week-cnt").textContent = `${wk.count || 0} 笔`;

    // Month Expense / Prev Month Delta / Daily Avg
    const expCardLbl = $("#bills-kpi-expense")?.closest(".bills-kpi-card")?.querySelector(".bills-kpi-lbl");
    if (expCardLbl) expCardLbl.textContent = data.month === "all" ? "累计总支出" : "本月支出";
    if ($("#bills-kpi-expense")) $("#bills-kpi-expense").textContent = fmt(data.total_expense);
    if ($("#bills-kpi-exp-sub")) $("#bills-kpi-exp-sub").textContent = `日均 ¥${Number(data.daily_avg || 0).toFixed(2)}`;
    const prevBadge = $("#bills-prev-delta");
    if (prevBadge) {
      const dp = data.prev_month?.delta_pct;
      if (dp != null) {
        prevBadge.textContent = `${dp >= 0 ? "+" : ""}${dp}% 环比`;
        prevBadge.className = "bills-mini-pill " + (dp > 0 ? "up" : "down");
        prevBadge.classList.remove("hidden");
      } else {
        prevBadge.classList.add("hidden");
      }
    }

    // Income & Net
    if ($("#bills-kpi-income")) $("#bills-kpi-income").textContent = fmt(data.total_income);
    const netEl = $("#bills-kpi-net");
    if (netEl) {
      netEl.textContent = (data.net >= 0 ? "+" : "") + fmt(data.net);
      netEl.className = "bills-kpi-val " + (data.net >= 0 ? "lt-green" : "lt-red");
    }

    // Budget & Daily Allowance
    if ($("#bills-kpi-budget")) $("#bills-kpi-budget").textContent = `¥${Number(data.budget || 0).toFixed(0)} (${data.budget_pct || 0}%)`;
    const bar = $("#bills-budget-bar");
    if (bar) {
      bar.style.width = Math.min(100, Number(data.budget_pct || 0)) + "%";
      bar.classList.toggle("over", Number(data.budget_pct || 0) >= 90);
    }
    const allowEl = $("#bills-kpi-allow");
    if (allowEl) {
      const rem = Number(data.budget_remaining ?? (Number(data.budget || 0) - Number(data.total_expense || 0)));
      if (rem < 0) {
        allowEl.textContent = `已超支 ¥${Math.abs(rem).toFixed(0)}`;
      } else if (data.remaining_days > 0) {
        allowEl.textContent = `剩 ¥${rem.toFixed(0)} · 日均可花 ¥${Number(data.daily_allowance || 0).toFixed(0)}`;
      } else {
        allowEl.textContent = `预算结余 ¥${rem.toFixed(0)}`;
      }
    }
    if ($("#bills-count-badge")) $("#bills-count-badge").textContent = `${data.count || 0} 笔`;

    // Donut + Category bars (clickable to filter)
    const cats = data.by_category || [];
    renderBillsDonut(cats, data.total_expense || 0);
    const catBox = $("#bills-cat-chart");
    if (catBox) {
      if (!cats.length) {
        catBox.innerHTML = `<div class="muted-text" style="font-size:12.5px;">暂无支出记录</div>`;
      } else {
        catBox.innerHTML = cats.map((c, idx) => {
          const col = BILL_PALETTE[idx % BILL_PALETTE.length];
          return `
          <div class="lt-cat-row bills-cat-click" data-bcat="${esc(c.category)}" title="点击筛选「${esc(c.category)}」明细">
            <div class="lt-cat-head">
              <span><i class="bills-cat-dot" style="background:${col};"></i>${esc(c.category)} <span class="muted-text">(${c.count}笔)</span></span>
              <span><b>¥${Number(c.amount).toFixed(2)}</b> <span class="muted-text">${c.pct}%</span></span>
            </div>
            <div class="lt-bar-track" style="margin-top:2px;"><div class="lt-bar-fill" style="width:${Math.min(100, c.pct)}%;background:${col};"></div></div>
          </div>`;
        }).join("");
        catBox.querySelectorAll("[data-bcat]").forEach((row) => {
          row.addEventListener("click", () => billsOpenAndFilter({ cat: row.dataset.bcat }));
        });
      }
    }

    renderBillsTrend(data);
    renderBillsCalendar(data);
    renderBillsTop(data);
    renderBillsLedger();
  }

  function _setBillsLockError(msg = "") {
    const errEl = $("#bills-lock-err");
    if (!errEl) return;
    if (msg) {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
      const card = $("#bills-lock-card");
      if (card) {
        card.classList.remove("shake");
        void card.offsetWidth;
        card.classList.add("shake");
      }
    } else {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
  }

  function _clearBillsDomSensitive() {
    billsState.data = null;
    if ($("#bills-list")) $("#bills-list").innerHTML = "";
    if ($("#bills-cat-chart")) $("#bills-cat-chart").innerHTML = "";
    if ($("#bills-donut-wrap")) $("#bills-donut-wrap").innerHTML = "";
    if ($("#bills-insight-box")) {
      $("#bills-insight-box").textContent = "";
      $("#bills-insight-box").classList.add("hidden");
    }
  }

  function showBillsLockGate({ focus = true, error = "" } = {}) {
    billsState.unlocked = false;
    $("#bills-content-shell")?.classList.add("hidden");
    $("#bills-lock-gate")?.classList.remove("hidden");
    _clearBillsDomSensitive();
    const inp = $("#bills-pin-input");
    if (inp) {
      inp.value = "";
      inp.type = "password";
      if (focus && window.matchMedia && window.matchMedia("(pointer: fine)").matches) {
        setTimeout(() => inp.focus(), 40);
      }
    }
    _setBillsLockError(error);
  }

  function _handleBillsApiError(err, fallbackMsg = "操作失败") {
    const msg = err?.message || fallbackMsg;
    if (err?.status === 403 || msg.includes("账单已锁定")) {
      showBillsLockGate({ error: "账单访问已锁定，请重新输入密码" });
      return;
    }
    toast(msg);
  }

  function lockBillsPage({ silent = false } = {}) {
    const wasUnlocked = billsState.unlocked;
    showBillsLockGate({ focus: !silent, error: "" });
    if (wasUnlocked || !silent) {
      fetch("/api/bills/lock", { method: "POST", credentials: "same-origin", body: "{}" }).catch(() => {});
    }
    if (!silent) toast("账单已锁定");
  }

  async function unlockBillsWithPin(pin) {
    if (billsState.unlocking) return;
    const raw = String(pin || "");
    if (!raw) {
      _setBillsLockError("请输入账单密码");
      return;
    }
    billsState.unlocking = true;
    const btn = $("#btn-bills-unlock");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "验证中...";
    }
    _setBillsLockError("");
    try {
      const res = await api("/api/bills/unlock", {
        method: "POST",
        body: JSON.stringify({ password: raw }),
      });
      billsState.unlocked = true;
      billsState.defaultPinChanged = !!res.default_pin_changed;
      if ($("#bills-pin-input")) $("#bills-pin-input").value = "";
      $("#bills-lock-gate")?.classList.add("hidden");
      $("#bills-content-shell")?.classList.remove("hidden");
      await loadBills(billsCurrentMonth);
    } catch (err) {
      _setBillsLockError(err?.message || "账单密码错误");
      const inp = $("#bills-pin-input");
      if (inp) {
        inp.value = "";
        if (window.matchMedia && window.matchMedia("(pointer: fine)").matches) inp.focus();
      }
    } finally {
      billsState.unlocking = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "解锁进入账单";
      }
    }
  }

  function openBillsPasswordModal() {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.64);backdrop-filter:blur(8px);padding:18px";
    const panel = document.createElement("div");
    panel.style.cssText = "width:min(390px,94vw);border-radius:18px;background:rgba(18,20,27,.97);border:1px solid rgba(212,180,131,.32);box-shadow:0 24px 70px rgba(0,0,0,.72);color:#f5f2eb;padding:18px 20px;display:flex;flex-direction:column;gap:12px";
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="font-size:15px;font-weight:600;color:#f0d9ab;">修改账单独立密码</div>
        <button type="button" class="icon-btn bp-close">✕</button>
      </div>
      <div style="font-size:12px;color:rgba(245,242,235,.62);">支持 4～32 位数字或字符；修改后其他设备需重新输入新密码。</div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        <label style="font-size:12px;color:rgba(245,242,235,.72);">当前密码</label>
        <input type="password" class="input-field bp-old" autocomplete="off" placeholder="请输入当前账单密码" />
      </div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        <label style="font-size:12px;color:rgba(245,242,235,.72);">新密码（4～32 位）</label>
        <input type="password" class="input-field bp-new" autocomplete="off" placeholder="请输入新密码" />
      </div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        <label style="font-size:12px;color:rgba(245,242,235,.72);">确认新密码</label>
        <input type="password" class="input-field bp-cfm" autocomplete="off" placeholder="请再次输入新密码" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
        <button type="button" class="btn btn-sm btn-soft bp-cancel">取消</button>
        <button type="button" class="btn btn-sm btn-primary bp-save">保存密码</button>
      </div>`;
    const close = () => box.remove();
    panel.querySelector(".bp-close").onclick = close;
    panel.querySelector(".bp-cancel").onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };
    panel.querySelector(".bp-save").onclick = async () => {
      const oldPw = panel.querySelector(".bp-old").value;
      const newPw = panel.querySelector(".bp-new").value.trim();
      const cfmPw = panel.querySelector(".bp-cfm").value.trim();
      if (!oldPw) return toast("请输入当前密码");
      if (newPw.length < 4 || newPw.length > 32) return toast("新密码长度需为 4～32 位");
      if (newPw !== cfmPw) return toast("两次输入的新密码不一致");
      try {
        await api("/api/bills/password", {
          method: "POST",
          body: JSON.stringify({ old_password: oldPw, new_password: newPw }),
        });
        billsState.defaultPinChanged = true;
        close();
        toast("账单独立密码已修改");
      } catch (err) {
        toast(err.message || "修改密码失败");
      }
    };
    box.appendChild(panel);
    document.body.appendChild(box);
    setTimeout(() => panel.querySelector(".bp-old")?.focus(), 40);
  }

  async function loadBills(month = "") {
    if (!billsState.unlocked) {
      showBillsLockGate({ focus: true, error: "" });
      return;
    }
    const dt = $("#bill-date");
    if (dt && !dt.value) dt.value = new Date().toISOString().slice(0, 10);
    try {
      const q = month || billsCurrentMonth;
      const data = await api("/api/bills" + (q ? "?month=" + encodeURIComponent(q) : ""));
      $("#bills-lock-gate")?.classList.add("hidden");
      $("#bills-content-shell")?.classList.remove("hidden");
      renderBills(data);
    } catch (err) {
      _handleBillsApiError(err, "加载账单失败");
    }
  }

  // Bills PIN Lock Event Bindings
  $("#bills-pin-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    unlockBillsWithPin($("#bills-pin-input")?.value || "");
  });
  $("#btn-bills-pin-eye")?.addEventListener("click", () => {
    const inp = $("#bills-pin-input");
    if (!inp) return;
    inp.type = inp.type === "password" ? "text" : "password";
  });
  $("#bills-keypad")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bkey]");
    if (!btn) return;
    const inp = $("#bills-pin-input");
    if (!inp) return;
    const k = btn.dataset.bkey;
    _setBillsLockError("");
    if (k === "clear") {
      inp.value = "";
    } else if (k === "back") {
      inp.value = inp.value.slice(0, -1);
    } else if (inp.value.length < 32) {
      inp.value += k;
    }
  });
  $("#btn-bills-lock")?.addEventListener("click", () => lockBillsPage({ silent: false }));
  $("#btn-bills-change-pin")?.addEventListener("click", () => openBillsPasswordModal());

  // Bills v2 Event Bindings
  $("#bills-month-select")?.addEventListener("change", (e) => {
    billsState.filterDay = "";
    loadBills(e.target.value);
  });
  $("#btn-bills-export")?.addEventListener("click", () => {
    window.open("/api/bills/export?month=" + encodeURIComponent(billsCurrentMonth || ""), "_blank");
  });
  $("#bills-today-card")?.addEventListener("click", () => {
    const td = billsState.data?.today_date || new Date().toISOString().slice(0, 10);
    billsOpenAndFilter({ day: td });
  });
  $$("#bills-viz-tabs .img-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      billsState.viz = btn.dataset.bviz || "trend";
      $$("#bills-viz-tabs .img-seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      $$("#page-bills .bills-viz-pane").forEach((p) => p.classList.toggle("active", p.id === `bills-viz-${billsState.viz}`));
    });
  });
  $$("#bills-quick-tpls .img-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const [tp, cat, amt, note] = (chip.dataset.btpl || "").split("|");
      if ($("#bill-type")) $("#bill-type").value = tp || "expense";
      if ($("#bill-category")) $("#bill-category").value = cat || "餐饮";
      if ($("#bill-amount")) $("#bill-amount").value = amt || "";
      if ($("#bill-note")) $("#bill-note").value = note || "";
      $("#bill-amount")?.focus();
      $("#bill-amount")?.select();
    });
  });
  $("#bill-type")?.addEventListener("change", (e) => {
    const catSel = $("#bill-category");
    if (!catSel) return;
    if (e.target.value === "income" && !["工资", "兼职", "理财", "退款"].includes(catSel.value)) {
      catSel.value = "工资";
    } else if (e.target.value === "expense" && ["工资", "兼职", "理财", "退款"].includes(catSel.value)) {
      catSel.value = "餐饮";
    }
  });
  $("#bills-search")?.addEventListener("input", (e) => {
    billsState.search = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-cat")?.addEventListener("change", (e) => {
    billsState.filterCat = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-type")?.addEventListener("change", (e) => {
    billsState.filterType = e.target.value;
    renderBillsLedger();
  });
  $("#bills-filter-clear")?.addEventListener("click", () => {
    billsState.filterDay = "";
    billsState.filterCat = "";
    billsState.filterType = "";
    billsState.search = "";
    if ($("#bills-search")) $("#bills-search").value = "";
    if ($("#bills-filter-cat")) $("#bills-filter-cat").value = "";
    if ($("#bills-filter-type")) $("#bills-filter-type").value = "";
    renderBillsLedger();
  });
  $("#btn-bills-insight")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = $("#bills-insight-box");
    btn.disabled = true;
    btn.textContent = "分析中...";
    try {
      const res = await api("/api/bills/ai-insight", {
        method: "POST",
        body: JSON.stringify({ month: billsCurrentMonth }),
      });
      if (box) {
        box.textContent = res.reply || "暂无分析结果";
        box.classList.remove("hidden");
      }
    } catch (err) {
      _handleBillsApiError(err, "AI 消费分析失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI 消费分析";
    }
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
    } catch (err) { _handleBillsApiError(err, "记账失败"); }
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
      _handleBillsApiError(err, "AI 整理失败，请检查 AI 助手配置");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI 整理入账";
    }
  });
