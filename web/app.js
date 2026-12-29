(() => {
  const STORAGE_KEYS = {
    LEGACY_V1: "wf2027_lotto_status_overrides_v1",
    BRAND_LOTTO: "rmc_brand_lotto_v4",
    EVENT_TICKET_PREFIX: "rmc_event_ticket_v4_",
    BOOTH_EDITS_PREFIX: "rmc_booth_edits_v4_",
    CHECKLIST_PREFIX: "rmc_collected_v4_",
    SELECTED_EVENT: "rmc_selected_event_v4",
    FX_RATE: "rmc_fx_rate_thb_v4",
    TEAM_X2: "rmc_team_x2_v4",
  };
  const LOTTO_STAGES = ["Watching", "Open", "Applied", "Won", "Claimed"];
  const ACTIVE_ACTION_STAGES = new Set(["Open", "Applied", "Won"]);
  const GRADE_ORDER = { S: 0, A: 1, B: 2, Skip: 3 };
  const HALL_OPTIONS = ["TBD", "Main Hall", "Hall 1", "Hall 2", "Hall 3", "Hall 4", "Hall 5", "Hall 6", "Hall 7", "Hall 8"];
  const DEFAULT_BUY_METHODS = ["Pre-Lotto", "Queue", "Walk-in", "FCFS", "On-site Lotto", "TBD"];
  const CURRENCY_META = {
    JPY: { symbol: "¥", defaultFx: 0.22, step: "0.01", min: "0.05", max: "5" },
    USD: { symbol: "$", defaultFx: 34.5, step: "0.1", min: "10", max: "60" },
    TWD: { symbol: "NT$", defaultFx: 1.05, step: "0.01", min: "0.5", max: "3" },
    VND: { symbol: "₫", defaultFx: 0.00135, step: "0.0001", min: "0.0005", max: "0.01" },
  };
  const HOURS_48_MS = 48 * 60 * 60 * 1000;

  try { localStorage.removeItem(STORAGE_KEYS.LEGACY_V1); } catch {}

  const state = {
    brandLottoData: null,
    eventsRegistry: null,
    globalActiveEvents: [], // Global aggregation across ALL status==="ACTIVE" events for Dashboard
    primaryFeedEventId: null,
    currentEvent: null,
    watchTargets: null,
    botStatus: null,
    eventTicketsData: null,
    boothsData: null,
    milestonesData: null,
    rawDealersMeta: null,
    eventFeedData: null,
    brandLottoOverrides: loadStorage(STORAGE_KEYS.BRAND_LOTTO, {}),
    eventTicketOverrides: {},
    boothEdits: {},
    collectedMap: {},
    fxRate: loadStorage(STORAGE_KEYS.FX_RATE, 0.22),
    showAltCurrency: true,
    teamX2: loadStorage(STORAGE_KEYS.TEAM_X2, true),
    activeZone: "dashboard", // Default tab = ภาพรวม (Dashboard)
    activePhase: "phase1",
    boothFilters: { query: "", day: "ALL", grade: "ALL", risk: "ALL", category: "ALL" },
    feedFilters: { query: "", scope: "ALL" },
    phase2Filters: { day: "ALL", status: "ALL" },
    checklistFilter: { day: "ALL", method: "ALL", wristband: "ALL", hideCollected: false },
  };

  function loadStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getEventCurrency() {
    return String(state.currentEvent?.currency || "JPY").toUpperCase();
  }

  function getCurrencyMeta(code) {
    return CURRENCY_META[String(code || "JPY").toUpperCase()] || CURRENCY_META.JPY;
  }

  function getEventBuyMethods() {
    return Array.isArray(state.currentEvent?.buy_methods) && state.currentEvent.buy_methods.length > 0
      ? state.currentEvent.buy_methods
      : DEFAULT_BUY_METHODS;
  }

  function fxStorageKeyForCurrency(cur) {
    const code = String(cur || "JPY").toUpperCase();
    return code === "JPY" ? STORAGE_KEYS.FX_RATE : `${STORAGE_KEYS.FX_RATE}_${code}`;
  }

  function formatJpy(amount) {
    return `¥${Math.round(Number(amount) || 0).toLocaleString("en-US")}`;
  }

  function formatEventMoney(amount) {
    const meta = getCurrencyMeta(getEventCurrency());
    return `${meta.symbol}${Math.round(Number(amount) || 0).toLocaleString("en-US")}`;
  }

  function formatAltMoney(baseAmount) {
    const alt = state.currentEvent?.alt_currency;
    if (!alt || !state.showAltCurrency) return "";
    const val = Math.round((Number(baseAmount) || 0) * (Number(alt.per_base) || 0));
    if (val >= 1000000) {
      return `${alt.symbol}${(val / 1000000).toFixed(2).replace(/\.00$/, "")}M`;
    }
    return `${alt.symbol}${val.toLocaleString("en-US")}`;
  }

  function formatThb(baseAmount) {
    const defFx = Number(state.currentEvent?.fx_rate_thb) || getCurrencyMeta(getEventCurrency()).defaultFx;
    return `≈ ฿${Math.round((Number(baseAmount) || 0) * (Number(state.fxRate) || defFx)).toLocaleString("en-US")}`;
  }

  function formatThbDirect(thbAmount) {
    return `฿${Math.round(Number(thbAmount) || 0).toLocaleString("en-US")}`;
  }

  function formatBangkokTime(isoString, short = false) {
    if (!isoString) return "ยังไม่เคยรัน";
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return isoString;
    if (short) {
      return new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(dt);
    }
    return (
      new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(dt) + " น. (UTC+7)"
    );
  }

  function todayBangkokYmd() {
    const bkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
    return bkk.toISOString().slice(0, 10);
  }

  function daysUntil(ymd) {
    if (!ymd) return null;
    const todayMs = new Date(`${todayBangkokYmd()}T00:00:00+07:00`).getTime();
    const targetMs = new Date(`${ymd}T00:00:00+07:00`).getTime();
    if (Number.isNaN(targetMs)) return null;
    return Math.round((targetMs - todayMs) / 86400000);
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function priorityBadgeClass(p) {
    const up = String(p || "").toUpperCase();
    return up === "CRITICAL" ? "badge-critical" : up === "HIGH" ? "badge-high" : "badge-medium";
  }

  function gradeBadge(grade) {
    const g = grade || "B";
    return `<span class="badge grade-${escapeHtml(g)}">Grade ${escapeHtml(g)}</span>`;
  }

  function riskBadge(risk) {
    const r = risk || "Med";
    const labels = { Low: "ติดมือต่ำ", Med: "ติดมือกลาง", High: "เสี่ยงติดมือสูง" };
    return `<span class="badge risk-${escapeHtml(r)}">${labels[r] || escapeHtml(r)}</span>`;
  }

  function dayBadge(day) {
    const labels = { SAT: "SAT", SUN: "SUN ONLY", BOTH: "BOTH", TBD: "TBD" };
    const cls = day === "SUN" ? "badge-high" : day === "TBD" ? "badge-neutral" : "badge-medium";
    return `<span class="badge ${cls}">${labels[day] || escapeHtml(day)}</span>`;
  }

  function stageBadge(stage) {
    const cls = stage === "Open" ? "badge-high" : stage === "Applied" ? "badge-medium" : stage === "Won" ? "badge-ok" : "badge-neutral";
    return `<span class="badge ${cls}">${escapeHtml(stage)}</span>`;
  }

  function lottoCutoffBadge(cutoff) {
    if (!cutoff) return "";
    const isTbd = String(cutoff).trim().toUpperCase() === "TBD";
    return `<span class="badge ${isTbd ? "badge-cutoff-tbd" : "badge-cutoff"}">⏰ Cutoff: ${escapeHtml(cutoff)}</span>`;
  }

  function wristbandBadges(tiers) {
    if (!state.currentEvent?.has_wristband_tiers || !Array.isArray(tiers) || tiers.length === 0) return "";
    return `<span class="badge badge-tier">${escapeHtml(tiers.join("/"))}</span>`;
  }

  function getMergedBooths() {
    return (state.boothsData?.booths || []).map((b) => {
      const ed = state.boothEdits[b.id] || {};
      const mergedStatus = ed.price_status ?? b.price_status ?? "tbd";
      const mergedQty =
        ed.qty_limit_per_person !== undefined && Number(ed.qty_limit_per_person) > 0
          ? Number(ed.qty_limit_per_person)
          : Number(b.qty_limit_per_person) || 1;
      return {
        ...b,
        hall: ed.hall ?? b.hall ?? "TBD",
        booth_no: ed.booth_no ?? b.booth_no ?? "TBD",
        buy_method: ed.buy_method ?? b.buy_method ?? "TBD",
        lotto_cutoff: ed.lotto_cutoff ?? b.lotto_cutoff ?? "",
        plan_status: ed.plan_status ?? b.plan_status ?? "draft",
        price_status: mergedStatus,
        price_amount: ed.price_amount !== undefined ? ed.price_amount : (b.price_amount ?? null),
        price_jpy: ed.price_jpy !== undefined ? ed.price_jpy : (b.price_jpy ?? null),
        est_budget_amount: ed.est_budget_amount !== undefined ? ed.est_budget_amount : (b.est_budget_amount ?? null),
        est_budget_jpy: ed.est_budget_jpy !== undefined ? ed.est_budget_jpy : (b.est_budget_jpy ?? null),
        qty_limit_per_person: mergedQty,
      };
    });
  }

  function updateBoothEdit(boothId, patch) {
    state.boothEdits[boothId] = { ...(state.boothEdits[boothId] || {}), ...patch };
    saveStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + state.currentEvent.id, state.boothEdits);
    renderPhase1Watchlist();
    renderPhase2Table();
    renderPhase3();
    renderPrintSheets();
    updateCounters();
  }

  function getTeamMultiplier() {
    return state.teamX2 ? Number(state.currentEvent?.team_size) || 2 : 1;
  }

  function boothEffectiveQty(b) {
    return (Number(b.qty_limit_per_person) || 1) * getTeamMultiplier();
  }

  function isPriceConfirmed(b) {
    const val = b.price_amount ?? b.price_jpy;
    return b.price_status === "confirmed" && val !== null && val !== undefined && Number(val) > 0;
  }

  function boothUnitJpy(b) {
    if (isPriceConfirmed(b)) return Number(b.price_amount ?? b.price_jpy) || 0;
    return Number(b.est_budget_amount ?? b.est_budget_jpy ?? b.budget_jpy ?? 0) || 0;
  }

  function boothEffectiveBudgetJpy(b) {
    return boothUnitJpy(b) * boothEffectiveQty(b);
  }

  function formatBoothPriceTag(b, { showMulti = false } = {}) {
    const qty = showMulti ? boothEffectiveQty(b) : 1;
    const amt = boothUnitJpy(b) * qty;
    const altStr = formatAltMoney(amt);
    const altPart = altStr ? ` / ${altStr}` : "";
    if (isPriceConfirmed(b)) {
      return `<span class="badge badge-ok mono">${formatEventMoney(amt)}${altPart} ✓ ราคาจริง</span>`;
    }
    return `<span class="badge badge-tbd">TBD</span> <span class="small muted mono">(สำรอง ~${formatEventMoney(amt)}${altPart})</span>`;
  }

  function boothEffectiveMarginThb(b) {
    return (Number(b.est_margin_thb) || 0) * boothEffectiveQty(b);
  }

  function isBoothCollected(b) {
    return Object.prototype.hasOwnProperty.call(state.collectedMap, b.id)
      ? Boolean(state.collectedMap[b.id])
      : Boolean(b.collected);
  }

  function toggleBoothCollected(boothId, cur) {
    state.collectedMap[boothId] = !cur;
    saveStorage(STORAGE_KEYS.CHECKLIST_PREFIX + state.currentEvent.id, state.collectedMap);
    renderPhase3();
  }

  function getStageStatus(map, item) {
    const s = map[item.id];
    if (s && LOTTO_STAGES.includes(s)) return s;
    return LOTTO_STAGES.includes(item.status) ? item.status : "Watching";
  }

  function renderStagePipeline(kind, item, map) {
    const current = getStageStatus(map, item);
    const idxNow = LOTTO_STAGES.indexOf(current);
    return `
      <div class="status-pipeline" role="group">
        ${LOTTO_STAGES.map((stage, i) => {
          const cls = i === idxNow ? "current" : i < idxNow ? "passed" : "";
          return `<button type="button" class="stage-btn ${cls}" data-kind="${kind}" data-item-id="${escapeHtml(item.id)}" data-stage="${stage}">${stage}</button>`;
        }).join("")}
      </div>
    `;
  }

  async function fetchDataFile(relPath, { optional = false } = {}) {
    const bust = `t=${Date.now()}`;
    const urls = [];
    // When running live on GitHub Pages, read bot_status.json & event_feed.json directly from GitHub main raw URL
    // so live bot runs appear immediately without waiting for Pages redeploy!
    if (
      (relPath === "bot_status.json" || relPath.endsWith("/event_feed.json")) &&
      location.hostname.endsWith(".github.io")
    ) {
      const repoMatch = location.pathname.split("/").filter(Boolean)[0];
      const owner = location.hostname.split(".")[0];
      if (owner && repoMatch) {
        urls.push(`https://raw.githubusercontent.com/${owner}/${repoMatch}/main/data/${relPath}?${bust}`);
      }
    }
    urls.push(`./data/${relPath}?${bust}`, `../data/${relPath}?${bust}`);

    let lastErr = null;
    for (const u of urls) {
      try {
        const res = await fetch(u, { cache: "no-store" });
        if (res.ok) return await res.json();
        lastErr = new Error(`HTTP ${res.status} for ${u}`);
      } catch (e) {
        lastErr = e;
      }
    }
    if (optional) return null;
    throw lastErr || new Error(`Failed to fetch ${relPath}`);
  }

  function updateNetworkPill() {
    const desktopEl = document.getElementById("network-status-pill");
    const mobileEl = document.getElementById("network-status-pill-mobile");
    if (navigator.onLine) {
      if (desktopEl) { desktopEl.textContent = "● Online"; desktopEl.className = "net-pill online"; }
      if (mobileEl) { mobileEl.textContent = "●"; mobileEl.className = "net-pill online mobile-only"; }
    } else {
      if (desktopEl) { desktopEl.textContent = "✈ Offline (PWA)"; desktopEl.className = "net-pill offline"; }
      if (mobileEl) { mobileEl.textContent = "✈"; mobileEl.className = "net-pill offline mobile-only"; }
    }
  }

  /* ===========================================================
   * TAB 0 (DEFAULT): OVERVIEW DASHBOARD
   * =========================================================== */
  function renderDashboardTab() {
    const targetsCfg = state.watchTargets?.targets || [];
    const botTargets = state.botStatus?.targets || {};
    const lastRun = state.botStatus?.last_run_at;

    // Box 1: System Health & Error Detection
    const errored = targetsCfg
      .filter((t) => t.enabled !== false)
      .map((t) => ({ cfg: t, rt: botTargets[t.id] }))
      .filter((x) => x.rt && (x.rt.status === "ERROR" || x.rt.error));

    const healthBox = document.getElementById("dash-health-box");
    if (healthBox) {
      if (errored.length > 0) {
        healthBox.innerHTML = `
          <section class="health-banner-err" role="alert">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
              <strong>🚨 แจ้งเตือนระบบบอท: พบเว็บที่ดึงข้อมูลไม่ได้ ${errored.length} รายการ!</strong>
              <button class="ghost-btn" type="button" id="dash-open-bot-err">ดูรายละเอียดบอท →</button>
            </div>
            ${errored
              .map(
                (e) => `
              <div class="health-err-item">
                <strong>${escapeHtml(e.cfg.name_en)}</strong> (${escapeHtml(e.cfg.url)})<br/>
                <span class="small mono">สาเหตุ: ${escapeHtml(e.rt.error || "HTTP Error / Timeout")}</span>
              </div>
            `
              )
              .join("")}
          </section>
        `;
        document.getElementById("dash-open-bot-err")?.addEventListener("click", () => openModal("bot-modal"));
      } else {
        const enabledTotal = targetsCfg.filter((t) => t.enabled !== false).length;
        healthBox.innerHTML = `
          <div class="health-bar-ok">
            <span>🟢 ทุกระบบปกติ • เช็กล่าสุด ${escapeHtml(formatBangkokTime(lastRun))} • เฝ้าดู ${enabledTotal}/${enabledTotal} เว็บ</span>
            <button class="ghost-btn" type="button" id="dash-open-bot-ok" style="color:#a7f3d0; border-color:rgba(16,185,129,0.45);">ดูรายละเอียดบอท</button>
          </div>
        `;
        document.getElementById("dash-open-bot-ok")?.addEventListener("click", () => openModal("bot-modal"));
      }
    }

    // Box 2: Global Active Items across Brand Lotto + ALL ACTIVE Events (State != Watching) + Recent Bot Diff (48h)
    const activeBrandItems = (state.brandLottoData?.brands || [])
      .map((b) => ({
        source: "Brand Lotto (ตลอดปี)",
        zone: "brand-lotto",
        eventId: null,
        title: `${b.brand_en} — ${b.product_en}`,
        stage: getStageStatus(state.brandLottoOverrides, b),
        url: b.url,
      }))
      .filter((x) => ACTIVE_ACTION_STAGES.has(x.stage));

    const activeEventItems = [];
    for (const entry of state.globalActiveEvents || []) {
      const ev = entry.event;
      const overrides =
        ev.id === state.currentEvent?.id
          ? state.eventTicketOverrides
          : loadStorage(STORAGE_KEYS.EVENT_TICKET_PREFIX + ev.id, {});
      for (const t of entry.ticketsData?.items || []) {
        const stage = getStageStatus(overrides, t);
        if (ACTIVE_ACTION_STAGES.has(stage)) {
          activeEventItems.push({
            source: ev.short_name,
            zone: "event-planner",
            eventId: ev.id,
            title: t.brand_en,
            stage,
            url: t.url,
          });
        }
      }
    }

    const activeItems = [...activeBrandItems, ...activeEventItems];

    const nowMs = Date.now();
    const recentDiffs = (state.botStatus?.alert_history || []).filter((a) => {
      const ts = new Date(a.timestamp).getTime();
      return !Number.isNaN(ts) && nowMs - ts <= HOURS_48_MS;
    });

    const totalAlertCount = errored.length + activeItems.length + recentDiffs.length;
    document.getElementById("zone-count-alerts").textContent = String(totalAlertCount);
    document.getElementById("dash-activity-count").textContent = `${activeItems.length + recentDiffs.length} รายการ`;

    const actEl = document.getElementById("dash-activity-content");
    if (actEl) {
      if (activeItems.length === 0 && recentDiffs.length === 0) {
        actEl.innerHTML = `<div class="dash-calm-state">✅ ยังไม่มีรายการด่วนหรือรอบ Lotto เปิดใหม่</div>`;
      } else {
        const itemsHtml = activeItems
          .map(
            (it) => `
            <div class="dash-activity-row">
              <div>
                <div class="badge-row" style="margin-bottom:4px;">
                  ${stageBadge(it.stage)}
                  <span class="badge badge-ok">${escapeHtml(it.source)}</span>
                </div>
                <strong>${escapeHtml(it.title)}</strong>
              </div>
              <div class="toolbar-btn-pair">
                <a class="ghost-btn" href="${escapeHtml(it.url)}" target="_blank" rel="noopener noreferrer">เปิดเว็บ ↗</a>
                <button class="ghost-btn" type="button" data-dash-jump="${it.zone}" data-event-id="${escapeHtml(it.eventId || "")}">จัดการ →</button>
              </div>
            </div>
          `
          )
          .join("");

        const diffsHtml = recentDiffs
          .map(
            (a) => `
            <div class="alert-row">
              <div class="badge-row" style="margin-bottom:4px;">
                <span class="badge ${priorityBadgeClass(a.priority)}">ข่าวใหม่จากบอท (48 ชม.)</span>
                <strong>${escapeHtml(a.target_name)}</strong>
                <span class="small muted">${escapeHtml(formatBangkokTime(a.timestamp, true))}</span>
              </div>
              <div>${escapeHtml(a.reason)}</div>
              ${a.diff_preview ? `<pre class="diff-preview mono">${escapeHtml(a.diff_preview)}</pre>` : ""}
            </div>
          `
          )
          .join("");

        actEl.innerHTML = `<div class="dash-activity-stack">${itemsHtml}${diffsHtml}</div>`;
        actEl.querySelectorAll("[data-dash-jump]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const evId = btn.dataset.eventId;
            if (evId && evId !== state.currentEvent?.id) await loadEventData(evId);
            switchZone(btn.dataset.dashJump);
            if (btn.dataset.dashJump === "event-planner") switchPhase("phase1");
          });
        });
      }
    }

    // Box 2.5: Global Event Feed Bot #2 Summary (Across ALL ACTIVE events with has_event_feed !== false)
    renderDashboardEventFeed();

    // Box 2.75: Compact Upcoming Events & RADAR Calendar (Chronological, auto-hides past events)
    renderDashboardUpcomingEvents();

    // Box 3: Global Next Up Milestones — Nearest 3 across ALL ACTIVE events (Auto-Expire past event_date < today)
    const todayYmd = todayBangkokYmd();
    const allUpcoming = [];
    for (const entry of state.globalActiveEvents || []) {
      const ev = entry.event;
      for (const m of entry.milestonesData?.milestones || []) {
        const effectiveEnd = String(m.event_date || m.alert_date || "");
        if (effectiveEnd >= todayYmd) {
          allUpcoming.push({ ...m, _eventId: ev.id, _eventName: ev.short_name });
        }
      }
    }
    const upcoming = allUpcoming
      .sort((a, b) => {
        const cmpAlert = String(a.alert_date || "").localeCompare(String(b.alert_date || ""));
        return cmpAlert !== 0 ? cmpAlert : String(a.event_date || "").localeCompare(String(b.event_date || ""));
      })
      .slice(0, 3);

    const nextSub = document.getElementById("dash-nextup-subtitle");
    if (nextSub) {
      const activeNames = (state.globalActiveEvents || []).map((e) => e.event.short_name).join(" + ");
      nextSub.textContent = activeNames
        ? `กำหนดการใกล้ที่สุด 3 รายการแรกจากทุกงาน ACTIVE (${activeNames}) • ตัดงานที่เลยวันแล้วอัตโนมัติ`
        : "กำหนดการสำคัญที่กำลังจะมาถึง";
    }

    const nextEl = document.getElementById("dash-nextup-list");
    if (nextEl) {
      if (upcoming.length === 0) {
        nextEl.innerHTML = `<div class="empty-state">ยังไม่มีกำหนดการ Milestone ที่กำลังจะมาถึง</div>`;
      } else {
        nextEl.innerHTML = upcoming
          .map((ms) => {
            const dLeft = daysUntil(ms.alert_date);
            const countdownTxt = dLeft === null ? "" : dLeft <= 0 ? "ถึงกำหนดแล้ว!" : `อีก ${dLeft} วัน`;
            const cls = ms.priority === "CRITICAL" ? "critical" : "";
            return `
              <div class="milestone-item clickable-nextup ${cls}" role="button" tabindex="0" data-nextup-event="${escapeHtml(ms._eventId)}">
                <div class="badge-row">
                  <span class="badge badge-ok">${escapeHtml(ms._eventName)}</span>
                  <span class="badge ${priorityBadgeClass(ms.priority)}">เตือน ${escapeHtml(ms.alert_date)}</span>
                  ${countdownTxt ? `<span class="badge badge-medium">${escapeHtml(countdownTxt)}</span>` : ""}
                  <span class="badge badge-neutral">วันจริง ${escapeHtml(ms.event_date)}</span>
                </div>
                <strong style="font-size:0.93rem;">${escapeHtml(ms.title)}</strong>
                <p class="small muted">${escapeHtml(ms.notes)}</p>
              </div>
            `;
          })
          .join("");

        nextEl.querySelectorAll("[data-nextup-event]").forEach((card) => {
          const jump = async () => {
            const evId = card.dataset.nextupEvent;
            if (evId && evId !== state.currentEvent?.id) await loadEventData(evId);
            switchZone("event-planner");
            switchPhase("phase1");
          };
          card.addEventListener("click", jump);
          card.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(); }
          });
        });
      }
    }
  }

  function renderDashboardUpcomingEvents() {
    const listEl = document.getElementById("dash-calendar-list");
    const countEl = document.getElementById("dash-calendar-count");
    if (!listEl) return;

    const todayYmd = todayBangkokYmd();
    const rows = [];

    for (const ev of state.eventsRegistry?.events || []) {
      const startYmd = String(ev.start_iso || "").slice(0, 10);
      if (startYmd && startYmd < todayYmd) continue;
      rows.push({
        id: ev.id,
        kind: ev.status === "ACTIVE" ? "COMMITTED" : "PLANNED",
        priority: ev.status === "ACTIVE" ? "ACTIVE" : "PLANNED",
        short_name: ev.short_name || ev.name,
        dates: ev.dates || startYmd,
        start_date: startYmd || "9999-12-31",
        location: ev.venue || "",
        note: "",
        anchors: [],
        url: "",
      });
    }

    for (const r of state.eventsRegistry?.radar_events || []) {
      const endYmd = String(r.end_date || r.start_date || "").slice(0, 10);
      if (endYmd && endYmd < todayYmd) continue;
      rows.push({
        id: r.id,
        kind: "RADAR",
        priority: r.priority || "HIGH",
        short_name: r.short_name || r.name,
        dates: r.dates || r.start_date,
        start_date: String(r.start_date || "9999-12-31").slice(0, 10),
        location: r.city || "",
        note: r.ticket_note || "",
        anchors: Array.isArray(r.anchors) ? r.anchors : [],
        url: r.url || "",
      });
    }

    rows.sort((a, b) => a.start_date.localeCompare(b.start_date));
    if (countEl) countEl.textContent = `${rows.length} งาน`;
    const nextHintEl = document.getElementById("dash-calendar-next-hint");
    if (nextHintEl) {
      if (rows.length === 0) {
        nextHintEl.textContent = "ยังไม่มีอีเวนต์ที่กำลังจะมาถึง";
      } else {
        const first = rows[0];
        const firstLeft = first.start_date !== "9999-12-31" ? daysUntil(first.start_date) : null;
        const leftStr = firstLeft === null ? "" : firstLeft <= 0 ? " (วันนี้!)" : ` (อีก ${firstLeft} วัน)`;
        nextHintEl.textContent = `ถัดไป: ${first.short_name}${leftStr} • คลิกเพื่อกางดูทั้งหมด`;
      }
    }

    if (rows.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ยังไม่มีอีเวนต์ที่กำลังจะมาถึง</div>`;
      return;
    }

    listEl.innerHTML = rows
      .map((item) => {
        const dLeft = item.start_date !== "9999-12-31" ? daysUntil(item.start_date) : null;
        const countdownTxt = dLeft === null ? "" : dLeft <= 0 ? "วันนี้!" : `อีก ${dLeft} วัน`;
        let rowCls = "";
        let statusBadge = `<span class="badge badge-ok">🟢 ไปจริง</span>`;
        if (item.kind === "PLANNED") {
          rowCls = "is-planned";
          statusBadge = `<span class="badge badge-neutral">📋 วางแผน</span>`;
        } else if (item.kind === "RADAR") {
          rowCls = item.priority === "MUST-DO" ? "is-mustdo" : "is-radar";
          statusBadge =
            item.priority === "MUST-DO"
              ? `<span class="badge badge-mustdo">🔥 MUST-DO (RADAR)</span>`
              : `<span class="badge badge-radar">🟡 RADAR</span>`;
        }

        const anchorHtml =
          item.anchors.length > 0
            ? `<span class="badge badge-neutral">🎯 ${escapeHtml(item.anchors.join(", "))}</span>`
            : "";

        const metaParts = [item.dates, item.location, item.note].filter(Boolean);
        const actionBtn =
          item.kind !== "RADAR"
            ? `<button type="button" class="ghost-btn small-action-btn" data-cal-event="${escapeHtml(item.id)}">เปิดแผน →</button>`
            : item.url
              ? `<a class="ghost-btn small-action-btn" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">ผู้จัด ↗</a>`
              : "";

        return `
          <div class="dash-calendar-row ${rowCls}">
            <div class="dash-calendar-main">
              <div class="badge-row">
                ${statusBadge}
                ${countdownTxt ? `<span class="badge badge-medium">${escapeHtml(countdownTxt)}</span>` : ""}
                ${anchorHtml}
              </div>
              <div class="dash-calendar-title">${escapeHtml(item.short_name)}</div>
              <div class="dash-calendar-meta">${escapeHtml(metaParts.join(" • "))}</div>
            </div>
            <div class="dash-calendar-actions">${actionBtn}</div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-cal-event]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const evId = btn.dataset.calEvent;
        if (evId && evId !== state.currentEvent?.id) await loadEventData(evId);
        switchZone("event-planner");
        switchPhase("phase1");
      });
    });
  }

  function renderDashboardEventFeed() {
    const metaEl = document.getElementById("dash-feed-meta");
    const badgeEl = document.getElementById("dash-feed-badge");
    const sumEl = document.getElementById("dash-feed-summary");
    if (!sumEl) return;

    // Global Aggregation: Show ONLY ACTIVE events with Bot #2 feed enabled (has_event_feed !== false)
    const feedEntries = (state.globalActiveEvents || []).filter((e) => e.event.has_event_feed !== false);
    state.primaryFeedEventId = feedEntries[0]?.event?.id || null;

    if (feedEntries.length === 0) {
      if (metaEl) metaEl.textContent = "ยังไม่มีงาน ACTIVE ที่เปิดใช้งาน Event Feed Bot #2";
      if (badgeEl) badgeEl.textContent = "Manual JSON";
      sumEl.innerHTML = "งานที่เปิดใช้งานอยู่ทั้งหมดใช้โหมด Manual JSON (ไม่มี Bot #2)";
      return;
    }

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    let totalSources = 0;
    let totalAccum = 0;
    let totalWl = 0;
    let totalRecent7d = 0;
    let totalRecent7dWl = 0;
    let latestCol = "";
    const parts = [];

    for (const entry of feedEntries) {
      const feed = entry.eventFeedData || { meta: {}, items: [] };
      const items = feed.items || [];
      const srcCount = (feed.meta?.sources || []).length;
      const lastCol = feed.meta?.last_collected_at || "";
      if (lastCol && lastCol > latestCol) latestCol = lastCol;

      const recent7d = items.filter((it) => {
        const t = new Date(it.published_at || it.discovered_at).getTime();
        return !Number.isNaN(t) && nowMs - t <= sevenDaysMs;
      });
      const recent7dWl = recent7d.filter((it) => (it.matched_watchlist || []).length > 0);
      const wlCount = items.filter((it) => (it.matched_watchlist || []).length > 0).length;

      totalSources += srcCount;
      totalAccum += items.length;
      totalWl += wlCount;
      totalRecent7d += recent7d.length;
      totalRecent7dWl += recent7dWl.length;
      parts.push(
        `<span class="badge badge-ok" style="margin-right:6px;">${escapeHtml(entry.event.short_name)}</span>` +
        `7 วันล่าสุด <strong>+${recent7d.length} ชิ้น</strong> (ตรง Watchlist <strong>${recent7dWl.length} ชิ้น</strong>)`
      );
    }

    if (metaEl) {
      metaEl.textContent = latestCol
        ? `กวาดล่าสุด ${formatBangkokTime(latestCol, true)} • ${totalSources || 10} แหล่ง RSS/Atom • สะสม ${totalAccum} ชิ้น (ตรง Watchlist ${totalWl})`
        : "กวาดวันละ 2 รอบ (09:00 / 21:00 JST) จาก RSS/Atom ฟีดหลัก • กรองเฉพาะข่าวงาน";
    }
    if (badgeEl) {
      badgeEl.textContent = `+${totalRecent7d} ชิ้น (7 วัน)`;
    }
    sumEl.innerHTML = parts.join("<br/>");
  }

  function renderPlannerFeedTab() {
    const feed = state.eventFeedData;
    const items = feed?.items || [];
    const sources = feed?.meta?.sources || [];
    const lastCol = feed?.meta?.last_collected_at;
    const isManualOnly = !lastCol && sources.length === 0 && items.length === 0;

    const stepBadge = document.getElementById("phase-feed-badge");
    if (stepBadge) stepBadge.textContent = isManualOnly ? "Manual" : items.length > 0 ? `${items.length} ข่าว` : "Bot #2";

    const metaEl = document.getElementById("planner-feed-meta");
    if (metaEl) {
      metaEl.textContent = isManualOnly
        ? `งาน ${state.currentEvent?.short_name || ""} ใช้ Manual JSON ล้วน (ไม่เปิด Bot #2 เพื่อไม่เพิ่มภาระบอท)`
        : lastCol
          ? `กวาดล่าสุด ${formatBangkokTime(lastCol, true)} • เฝ้าดู ${sources.length || 10} แหล่ง RSS/Atom • บังคับกรองเฉพาะข่าวงาน`
          : "กวาดอัตโนมัติวันละ 2 รอบ (09:00 / 21:00 JST) • บังคับกรองเฉพาะข่าวงาน";
    }

    const srcEl = document.getElementById("planner-feed-sources");
    if (srcEl) {
      srcEl.innerHTML = sources
        .map((s) => `<span class="feed-source-pill ${s.status === "OK" ? "ok" : ""}">${s.status === "OK" ? "✓" : "!"} ${escapeHtml(s.name)} (${s.scanned ?? 0})</span>`)
        .join("");
    }

    const { query, scope } = state.feedFilters;
    const q = query.trim().toLowerCase();
    const filtered = items.filter((it) => {
      const wl = it.matched_watchlist || [];
      const dl = it.matched_dealers || [];
      if (scope === "WATCHLIST" && wl.length === 0) return false;
      if (scope === "DEALER" && dl.length === 0 && wl.length === 0) return false;
      if (q) {
        const hay = [it.title, it.summary, it.source_name, wl.map((w) => w.brand_en).join(" "), dl.join(" ")]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const countEl = document.getElementById("planner-feed-count-badge");
    if (countEl) countEl.textContent = isManualOnly ? "Manual JSON" : `${filtered.length} / ${items.length} รายการ`;

    const listEl = document.getElementById("planner-feed-list");
    if (!listEl) return;

    if (isManualOnly) {
      listEl.innerHTML = `<div class="empty-state">งาน <strong>${escapeHtml(state.currentEvent?.short_name || "")}</strong> ไม่ได้เปิด Watcher Bot แยก<br/><span class="small muted">ติดตามประกาศราคา, กติกา FCFS / On-site Lotto, และเวลาเช็กอินจาก IG ผู้จัด แล้วอัปเดตตรงในแท็บ Phase 2 หรือ booths.json</span></div>`;
      return;
    }

    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ยังไม่มีบทความของงานในฟีดล่าสุดทั้ง ${sources.length || 10} แหล่ง<br/><span class="small muted">บอท Bot #2 จะสะสมข่าวให้อัตโนมัติทุกวันเวลา 09:00 และ 21:00 JST เมื่อค่ายเริ่มปล่อยประกาศ</span></div>`;
      return;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ไม่พบข่าวที่ตรงกับตัวกรองนี้</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .slice(0, 60)
      .map((it) => {
        const wl = it.matched_watchlist || [];
        const dl = it.matched_dealers || [];
        return `
          <article class="feed-item-row ${wl.length > 0 ? "watchlist-hit" : ""}">
            <div class="badge-row">
              <span class="badge badge-medium">${escapeHtml(it.source_name)}</span>
              <span class="small muted">${escapeHtml(formatBangkokTime(it.published_at, true))}</span>
              ${wl.map((w) => `<span class="badge badge-high">⭐ Watchlist: ${escapeHtml(w.brand_en)} [${escapeHtml(w.grade)}]</span>`).join("")}
              ${wl.length === 0 && dl.length > 0 ? `<span class="badge badge-neutral">🏷️ ${escapeHtml(dl.slice(0, 2).join(", "))}</span>` : ""}
            </div>
            <div class="feed-item-title">${escapeHtml(it.title)}</div>
            ${it.summary ? `<p class="small muted">${escapeHtml(it.summary.slice(0, 180))}${it.summary.length > 180 ? "..." : ""}</p>` : ""}
            <div class="small">
              <a href="${escapeHtml(it.url)}" target="_blank" rel="noopener noreferrer">เปิดอ่านข่าวต้นทาง ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* ===========================================================
   * BOT STATUS PILL + TECHNICAL MODAL
   * =========================================================== */
  function renderBotHeaderAndModal() {
    const status = state.botStatus?.last_run_status || "NEVER_RUN";
    const lastRun = state.botStatus?.last_run_at;
    const dotEl = document.getElementById("bot-header-dot");
    const labelEl = document.getElementById("bot-header-label");
    const timeEl = document.getElementById("bot-header-time");
    const modalTimeEl = document.getElementById("bot-modal-last-run");

    if (dotEl && labelEl) {
      dotEl.className = "bot-dot";
      if (status === "OK" || status === "INITIALIZED") {
        labelEl.textContent = "ปกติ";
      } else if (status === "CHANGES_DETECTED") {
        dotEl.classList.add("alert");
        labelEl.textContent = "พบอัปเดต!";
      } else if (status === "ERROR") {
        dotEl.classList.add("warn");
        labelEl.textContent = "มี Error";
      } else {
        dotEl.classList.add("idle");
        labelEl.textContent = "รอเช็กรอบแรก";
      }
    }
    if (timeEl) timeEl.textContent = lastRun ? formatBangkokTime(lastRun, true) : "ยังไม่เคยรัน";
    if (modalTimeEl) {
      modalTimeEl.textContent = `เช็กล่าสุด: ${formatBangkokTime(lastRun)} • สถานะระบบ: ${status} • เช็กอัตโนมัติทุก 30 นาที (08:00–21:30 JST)`;
    }

    const botTargets = state.botStatus?.targets || {};
    const listEl = document.getElementById("bot-targets-list");
    if (listEl) {
      listEl.innerHTML = (state.watchTargets?.targets || [])
        .map((t) => {
          const rt = botTargets[t.id] || {};
          const kws = rt.matched_keywords || [];
          const modeLabel = t.alert_mode === "any_post" ? "📢 แจ้งทุกโพสต์ใหม่" : "🔥 เตือนเฉพาะมี Text Diff จริง";
          return `
            <div class="bot-target-item">
              <div class="bot-target-top">
                <div>
                  <strong>${escapeHtml(t.name_en)}</strong>
                  <div class="small muted">${escapeHtml(t.name_jp || "")}</div>
                </div>
                <span class="badge ${priorityBadgeClass(t.priority)}">${escapeHtml(t.priority)}</span>
              </div>
              <div class="badge-row">
                <span class="badge badge-neutral">${modeLabel}</span>
                <span class="badge badge-neutral">${escapeHtml(t.scope === "permanent" ? "ถาวรตลอดปี" : t.scope)}</span>
              </div>
              <div class="small"><a href="${escapeHtml(t.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.url)} ↗</a></div>
              <div class="small muted mono">
                Status: ${escapeHtml(rt.status || "PENDING")} | HTTP: ${rt.http_status ?? "-"} | Hash: ${rt.content_hash ? rt.content_hash.slice(0, 10) : "-"}
              </div>
              ${kws.length ? `<div class="kw-chips">${kws.map((k) => `<span class="kw-chip">${escapeHtml(k)}</span>`).join("")}</div>` : ""}
            </div>
          `;
        })
        .join("");
    }

    const alerts = state.botStatus?.alert_history || [];
    document.getElementById("alert-history-count").textContent = String(alerts.length);
    const alEl = document.getElementById("alert-history-list");
    if (alEl) {
      alEl.innerHTML =
        alerts.length === 0
          ? `<p class="small muted">ยังไม่มีประวัติแจ้งเตือนการเปลี่ยนแปลง</p>`
          : alerts
              .map(
                (a) => `
              <div class="alert-row">
                <div class="badge-row" style="margin-bottom:4px;">
                  <span class="badge ${priorityBadgeClass(a.priority)}">${escapeHtml(a.priority)}</span>
                  <strong>${escapeHtml(a.target_name)}</strong>
                  <span class="small muted">${escapeHtml(formatBangkokTime(a.timestamp))}</span>
                </div>
                <div>${escapeHtml(a.reason)}</div>
                ${a.diff_preview ? `<pre class="diff-preview mono">${escapeHtml(a.diff_preview)}</pre>` : ""}
              </div>
            `
              )
              .join("");
    }
  }

  /* ===========================================================
   * ZONE 1: BRAND LOTTO (YEAR-ROUND PERMANENT)
   * =========================================================== */
  function renderBrandLottoZone() {
    const brands = state.brandLottoData?.brands || [];
    document.getElementById("zone-count-brands").textContent = String(brands.length);
    const listEl = document.getElementById("brand-lotto-list");
    if (!listEl) return;

    const botTargets = state.botStatus?.targets || {};
    listEl.innerHTML = brands
      .map((b) => {
        const rt = botTargets[b.target_id];
        const checkedStr = rt?.last_checked_at ? formatBangkokTime(rt.last_checked_at, true) : "รอเช็กรอบแรก";
        return `
          <article class="${b.featured ? "spotlight-card" : "card"}">
            <div class="spotlight-top">
              <div>
                <div class="spotlight-kicker"><span class="pulse-dot"></span><span>YEAR-ROUND BRAND LOTTO • ${escapeHtml(b.priority)}</span></div>
                <h3 class="spotlight-title">${escapeHtml(b.brand_en)}</h3>
                <p class="jp-sub">${escapeHtml(b.brand_jp)}</p>
              </div>
              <span class="badge badge-ok">📢 ${escapeHtml(b.watch_rule)}</span>
            </div>
            <p style="margin-top:8px; font-weight:600;">${escapeHtml(b.product_en)} <span class="muted">(${escapeHtml(b.product_jp)})</span></p>
            ${renderStagePipeline("brand", b, state.brandLottoOverrides)}
            <div class="meta-grid">
              <div class="meta-box"><span class="label">ความถี่เฝ้าดู</span><span class="val">${escapeHtml(b.open_date)}</span></div>
              <div class="meta-box"><span class="label">ข้อควรระวัง</span><span class="val">${escapeHtml(b.close_date)}</span></div>
              <div class="meta-box"><span class="label">งบ/ตัว • กำไรคาดการณ์</span><span class="val mono">${formatJpy(b.estimated_jpy)} • <span style="color:#34d399;">+${formatThbDirect(b.est_margin_thb)}</span></span></div>
            </div>
            <p class="notes-text" style="margin-top:12px;">${escapeHtml(b.notes)}</p>
            <div class="spotlight-actions">
              <span class="small muted">บอทเช็กล่าสุด: <strong>${escapeHtml(checkedStr)}</strong></span>
              <div class="toolbar-btn-pair">
                ${b.home_url ? `<a class="ghost-btn" href="${escapeHtml(b.home_url)}" target="_blank" rel="noopener noreferrer">หน้าแรก ↗</a>` : ""}
                <a class="primary-btn" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">เปิดหน้าข่าว Lotto ↗</a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    listEl.querySelectorAll('.stage-btn[data-kind="brand"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        state.brandLottoOverrides[btn.dataset.itemId] = btn.dataset.stage;
        saveStorage(STORAGE_KEYS.BRAND_LOTTO, state.brandLottoOverrides);
        renderBrandLottoZone();
        renderDashboardTab();
      });
    });
  }

  /* ===========================================================
   * ZONE 2: EVENT PLANNER — PHASE 1, PHASE 2, PHASE 3
   * =========================================================== */
  function renderEventBar() {
    const ev = state.currentEvent;
    if (!ev) return;
    document.getElementById("event-meta-line").textContent = `${ev.dates} • ${ev.venue}`;
    const cdEl = document.getElementById("countdown-chip");
    if (cdEl) {
      if (!ev.start_iso) cdEl.textContent = ev.dates || "TBD";
      else {
        const dLeft = daysUntil(String(ev.start_iso).slice(0, 10));
        cdEl.textContent = dLeft === null ? ev.dates || "TBD" : dLeft <= 0 ? `🔥 LIVE!` : `อีก ${dLeft} วัน`;
      }
    }
  }

  function renderPhase1TicketsAndMilestones() {
    const tickets = state.eventTicketsData?.items || [];
    const tTitle = document.getElementById("tickets-acc-title");
    const tSub = document.getElementById("tickets-acc-sub");
    if (tTitle) tTitle.textContent = `🎟️ ตั๋วเข้างาน (${tickets.length} รายการ)`;
    if (tSub) tSub.textContent = tickets[0]?.open_date || "เช็กสถานะตั๋วและรอบเข้างาน";

    const ticketEl = document.getElementById("event-tickets-list");
    if (ticketEl) {
      ticketEl.innerHTML =
        tickets.length === 0
          ? `<div class="empty-state">ยังไม่มีข้อมูลตั๋วสำหรับงานนี้</div>`
          : tickets
              .map((item) => {
                const cls = item.priority === "CRITICAL" ? "critical" : item.priority === "MEDIUM" ? "warn" : "";
                const rawPrice = item.estimated_amount ?? item.estimated_jpy;
                const priceTxt = rawPrice > 0 ? formatEventMoney(rawPrice) : "หน้างาน / ฟรี";
                return `
                  <div class="ticket-row ${cls}">
                    <div class="booth-header">
                      <div>
                        <strong>${escapeHtml(item.brand_en)}</strong>
                        <div class="small muted">${escapeHtml(item.brand_jp)}</div>
                      </div>
                      <span class="badge badge-neutral mono">${escapeHtml(priceTxt)}</span>
                    </div>
                    <div class="small muted">กำหนดการ: <strong>${escapeHtml(item.open_date)}</strong></div>
                    ${renderStagePipeline("ticket", item, state.eventTicketOverrides)}
                    <p class="notes-text">${escapeHtml(item.notes)}</p>
                    <div class="small"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">เปิดลิงก์ทางการ ↗</a></div>
                  </div>
                `;
              })
              .join("");

      ticketEl.querySelectorAll('.stage-btn[data-kind="ticket"]').forEach((btn) => {
        btn.addEventListener("click", () => {
          state.eventTicketOverrides[btn.dataset.itemId] = btn.dataset.stage;
          saveStorage(STORAGE_KEYS.EVENT_TICKET_PREFIX + state.currentEvent.id, state.eventTicketOverrides);
          renderPhase1TicketsAndMilestones();
          renderDashboardTab();
        });
      });
    }

    const milestones = state.milestonesData?.milestones || [];
    const sentMap = state.botStatus?.sent_milestones || {};
    document.getElementById("milestones-count-badge").textContent = String(milestones.length);
    const mSub = document.getElementById("milestones-acc-sub");
    if (mSub) {
      mSub.textContent = milestones.length
        ? milestones.slice(0, 4).map((m) => m.alert_date.slice(5)).join(" / ")
        : "ยังไม่มีกำหนดการ";
    }
    const msEl = document.getElementById("milestones-list");
    if (msEl) {
      msEl.innerHTML =
        milestones.length === 0
          ? `<div class="empty-state">ยังไม่มี Milestone สำหรับงานนี้</div>`
          : milestones
              .map((ms) => {
                const key = `${state.currentEvent.id}:${ms.id}`;
                const isSent = Boolean(sentMap[key]);
                const cls = isSent ? "sent" : ms.priority === "CRITICAL" ? "critical" : "";
                return `
                  <div class="milestone-item ${cls}">
                    <div class="badge-row">
                      <span class="badge ${priorityBadgeClass(ms.priority)}">เตือน ${escapeHtml(ms.alert_date)}</span>
                      ${isSent ? `<span class="badge badge-ok">✓ แจ้งแล้ว</span>` : `<span class="badge badge-neutral">วันจริง ${escapeHtml(ms.event_date)}</span>`}
                    </div>
                    <strong style="font-size:0.88rem;">${escapeHtml(ms.title)}</strong>
                    <p class="small muted">${escapeHtml(ms.notes)}</p>
                  </div>
                `;
              })
              .join("");
    }
  }

  function renderPhase1Watchlist() {
    const all = getMergedBooths();
    document.getElementById("watchlist-count-badge").textContent = String(all.length);
    const dealerLine = document.getElementById("dealer-stats-line");
    if (dealerLine) {
      if (state.rawDealersMeta?.counts) {
        const c = state.rawDealersMeta.counts;
        const so = state.rawDealersMeta.content_code_counts?.So || 0;
        dealerLine.textContent = `คัดจาก PDF ทางการ ${c.total.toLocaleString()} ราย (Sofubi: ${so} • บริษัท: ${c.corporate}) — รอผังจริง ม.ค. 2027`;
      } else {
        dealerLine.textContent = state.boothsData?.meta?.source_note || "Manual Watchlist";
      }
    }

    const { query, day, grade, risk, category } = state.boothFilters;
    const q = query.trim().toLowerCase();
    const filtered = all
      .filter((b) => {
        if (day !== "ALL" && b.day !== day) return false;
        if (grade !== "ALL" && b.grade !== grade) return false;
        if (risk !== "ALL" && b.deadstock_risk !== risk) return false;
        if (category !== "ALL" && b.category !== category) return false;
        if (q) {
          const hay = [b.brand_en, b.brand_jp, b.category, b.notes].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9));

    document.getElementById("booth-results-count").textContent = `แสดง ${filtered.length} จาก ${all.length} บูธใน Watchlist`;

    const listEl = document.getElementById("booths-list");
    if (!listEl) return;
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ไม่พบบูธที่ตรงกับตัวกรอง</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((b) => {
        const statusLabel =
          b.plan_status === "confirmed"
            ? `<span class="badge badge-ok">✓ Confirmed</span>`
            : b.plan_status === "skip"
              ? `<span class="badge badge-critical">✕ Skip</span>`
              : `<span class="draft-pill">DRAFT</span>`;
        const hasItems = Array.isArray(b.items) && b.items.length > 0;
        const isLongNote = String(b.notes || "").length > 135 || hasItems;
        const skuHtml = hasItems
          ? `<div class="booth-sku-list">${b.items
              .map(
                (it) =>
                  `<div class="booth-sku-item"><span><strong>[${escapeHtml(it.grade)}]</strong> ${escapeHtml(it.name_en)}</span><span class="mono">${formatJpy(it.price_jpy)}</span></div>`
              )
              .join("")}</div>`
          : "";
        const noteBlock = isLongNote
          ? `
            <p class="notes-text notes-clamped">${escapeHtml(b.notes)}</p>
            <details class="booth-note-details">
              <summary>${hasItems ? `▾ ดู Multi-SKU (${b.items.length} รุ่น) & โน้ตเต็ม` : "▾ อ่านโน้ตเต็ม"}</summary>
              <div class="booth-note-full">
                <div>${escapeHtml(b.notes)}</div>
                ${skuHtml}
              </div>
            </details>
          `
          : `<p class="notes-text">${escapeHtml(b.notes)}</p>`;
        return `
          <article class="card booth-card status-${escapeHtml(b.plan_status)}">
            <div class="booth-header">
              <div>
                <h3 class="booth-title">${escapeHtml(b.brand_en)}</h3>
                <p class="jp-sub">${escapeHtml(b.brand_jp)}</p>
              </div>
              ${gradeBadge(b.grade)}
            </div>

            <div class="badge-row">
              ${state.currentEvent?.single_day ? "" : dayBadge(b.day)}
              ${riskBadge(b.deadstock_risk)}
              ${wristbandBadges(b.wristband_tiers)}
              ${lottoCutoffBadge(b.lotto_cutoff)}
              <span class="badge badge-neutral">${escapeHtml(b.category)}</span>
            </div>

            ${noteBlock}

            <div class="booth-footer">
              <div class="badge-row">${formatBoothPriceTag(b)}</div>
              ${statusLabel}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderPhase2Table() {
    const all = getMergedBooths();
    const { day, status } = state.phase2Filters;
    const rows = all
      .filter((b) => {
        if (day !== "ALL" && b.day !== day) return false;
        if (status !== "ALL" && b.plan_status !== status) return false;
        return true;
      })
      .sort((a, b) => (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9));

    const tbody = document.getElementById("phase2-table-body");
    if (!tbody) return;

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px;" class="muted">ไม่มีรายการตามตัวกรอง</td></tr>`;
      return;
    }

    const buyMethods = getEventBuyMethods();
    tbody.innerHTML = rows
      .map((b) => {
        const statusText =
          b.plan_status === "confirmed" ? "✓ Include" : b.plan_status === "skip" ? "✕ Exclude" : "● Draft";
        const methodChoices = buyMethods.includes(b.buy_method) ? buyMethods : [...buyMethods, b.buy_method];
        const unitAmt = boothUnitJpy(b);
        return `
          <tr class="row-${escapeHtml(b.plan_status)}">
            <td class="sticky-brand-col">
              <strong>${escapeHtml(b.brand_en)}</strong>
              <div class="small muted">${escapeHtml(b.brand_jp)}</div>
            </td>
            <td class="col-nowrap">
              <button type="button" class="status-toggle-btn ${escapeHtml(b.plan_status)}" data-cycle-status="${escapeHtml(b.id)}" data-current="${escapeHtml(b.plan_status)}">
                ${statusText}
              </button>
            </td>
            <td class="col-nowrap">${dayBadge(b.day)}</td>
            <td class="col-nowrap"><div class="badge-row">${gradeBadge(b.grade)} ${riskBadge(b.deadstock_risk)}</div></td>
            <td>
              <select class="inline-select" data-edit-hall="${escapeHtml(b.id)}">
                ${HALL_OPTIONS.map((h) => `<option value="${h}" ${b.hall === h ? "selected" : ""}>${h}</option>`).join("")}
              </select>
            </td>
            <td>
              <input type="text" class="inline-input booth-input" data-edit-booth="${escapeHtml(b.id)}" value="${escapeHtml(b.booth_no)}" placeholder="เช่น 4-12-03" />
            </td>
            <td class="col-nowrap">
              <select class="inline-select method-select" data-edit-method="${escapeHtml(b.id)}">
                ${methodChoices.map((m) => `<option value="${escapeHtml(m)}" ${b.buy_method === m ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")}
              </select>
            </td>
            <td class="col-nowrap">
              <input type="text" class="inline-input cutoff-input" data-edit-cutoff="${escapeHtml(b.id)}" value="${escapeHtml(b.lotto_cutoff || "")}" placeholder="เช่น 11:30" />
            </td>
            <td class="mono col-price-right">
              <div style="display:flex; align-items:center; justify-content:flex-end; gap:8px;">
                <div>
                  ${
                    isPriceConfirmed(b)
                      ? `<strong style="color:#6ee7b7;">${formatEventMoney(unitAmt)}</strong><div class="small muted">ราคาจริง (×${b.qty_limit_per_person})</div>`
                      : `<span class="badge badge-tbd">TBD</span><div class="small muted">~${formatEventMoney(unitAmt)} (×${b.qty_limit_per_person})</div>`
                  }
                </div>
                <button type="button" class="quick-edit-btn" data-open-qe="${escapeHtml(b.id)}" title="แก้ไขราคา / Confirmed / กติกา">✏️</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("[data-open-qe]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openQuickEditModal(btn.dataset.openQe);
      });
    });

    tbody.querySelectorAll("[data-cycle-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = btn.dataset.current;
        const next = cur === "draft" ? "confirmed" : cur === "confirmed" ? "skip" : "draft";
        updateBoothEdit(btn.dataset.cycleStatus, { plan_status: next });
      });
    });

    tbody.querySelectorAll("[data-edit-hall]").forEach((sel) => {
      sel.addEventListener("change", () => updateBoothEdit(sel.dataset.editHall, { hall: sel.value }));
    });
    tbody.querySelectorAll("[data-edit-booth]").forEach((inp) => {
      inp.addEventListener("change", () => updateBoothEdit(inp.dataset.editBooth, { booth_no: inp.value.trim() || "TBD" }));
    });
    tbody.querySelectorAll("[data-edit-method]").forEach((sel) => {
      sel.addEventListener("change", () => updateBoothEdit(sel.dataset.editMethod, { buy_method: sel.value }));
    });
    tbody.querySelectorAll("[data-edit-cutoff]").forEach((inp) => {
      inp.addEventListener("change", () => updateBoothEdit(inp.dataset.editCutoff, { lotto_cutoff: inp.value.trim() }));
    });
  }

  function getIncludedBooths() {
    return getMergedBooths()
      .filter((b) => b.plan_status !== "skip")
      .sort((a, b) => (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9));
  }

  function computeFieldStats() {
    const planned = getIncludedBooths();
    let confirmedJpy = 0, tbdJpy = 0, confirmedCount = 0, tbdCount = 0;
    let confirmedSpentJpy = 0, tbdSpentJpy = 0;
    let confirmedMarginTotalThb = 0, confirmedMarginCollectedThb = 0;
    let tbdMarginTotalThb = 0, tbdMarginCollectedThb = 0;
    let collectedCount = 0;
    const boxesCollected = { S: 0, M: 0, L: 0 };
    const boxesTotal = { S: 0, M: 0, L: 0 };

    planned.forEach((b) => {
      const q = boothEffectiveQty(b);
      const bud = boothEffectiveBudgetJpy(b);
      const mar = boothEffectiveMarginThb(b);
      const sz = ["S", "M", "L"].includes(b.box_size) ? b.box_size : "M";
      const conf = isPriceConfirmed(b);
      const col = isBoothCollected(b);

      if (conf) {
        confirmedJpy += bud;
        confirmedCount += 1;
        confirmedMarginTotalThb += mar;
      } else {
        tbdJpy += bud;
        tbdCount += 1;
        tbdMarginTotalThb += mar;
      }

      boxesTotal[sz] += q;
      if (col) {
        collectedCount += 1;
        if (conf) {
          confirmedSpentJpy += bud;
          confirmedMarginCollectedThb += mar;
        } else {
          tbdSpentJpy += bud;
          tbdMarginCollectedThb += mar;
        }
        boxesCollected[sz] += q;
      }
    });

    return {
      planned,
      collectedCount,
      totalCount: planned.length,
      confirmedJpy,
      confirmedCount,
      confirmedSpentJpy,
      confirmedRemainingJpy: Math.max(0, confirmedJpy - confirmedSpentJpy),
      confirmedMarginTotalThb,
      confirmedMarginCollectedThb,
      tbdJpy,
      tbdCount,
      tbdSpentJpy,
      tbdRemainingJpy: Math.max(0, tbdJpy - tbdSpentJpy),
      tbdMarginTotalThb,
      tbdMarginCollectedThb,
      boxesCollected,
      boxesTotal,
    };
  }

  function renderPhase3() {
    const stats = computeFieldStats();
    const mult = getTeamMultiplier();
    const pct = stats.totalCount > 0 ? Math.round((stats.collectedCount / stats.totalCount) * 100) : 0;

    const fieldTitle = document.getElementById("field-event-title");
    if (fieldTitle && state.currentEvent) {
      fieldTitle.textContent = `📱 หน้างาน`;
    }
    const fieldSub = document.getElementById("field-event-subtitle");
    if (fieldSub && state.currentEvent) {
      fieldSub.textContent = `${state.currentEvent.dates} • ${state.currentEvent.venue}`;
    }
    const fieldTabBadge = document.getElementById("zone-count-field-booths");
    if (fieldTabBadge) {
      fieldTabBadge.textContent = `${stats.collectedCount}/${stats.totalCount}`;
    }

    const altConf = formatAltMoney(stats.confirmedJpy);
    const altTbd = formatAltMoney(stats.tbdJpy);

    // Mobile compact 1-2 line KPI summary strip
    const mobProg = document.getElementById("mobile-kpi-progress");
    const mobConf = document.getElementById("mobile-kpi-confirmed");
    const mobTbd = document.getElementById("mobile-kpi-tbd");
    if (mobProg) mobProg.textContent = `เก็บ ${stats.collectedCount}/${stats.totalCount}`;
    if (mobConf) mobConf.textContent = `จริง ${formatEventMoney(stats.confirmedJpy)} (เหลือ ${formatEventMoney(stats.confirmedRemainingJpy)})`;
    if (mobTbd) mobTbd.textContent = `สำรอง ~${formatEventMoney(stats.tbdJpy)}${altTbd ? ` (${altTbd})` : ""}`;

    document.getElementById("kpi-collected-ratio").textContent = `${stats.collectedCount} / ${stats.totalCount}`;
    document.getElementById("kpi-progress-bar").style.width = `${pct}%`;
    document.getElementById("kpi-progress-pct").textContent = `${pct}% เสร็จสิ้น`;

    document.getElementById("kpi-confirmed-title").textContent = `งบยืนยันแล้ว (Confirmed ×${mult})`;
    document.getElementById("kpi-confirmed-jpy").textContent = formatEventMoney(stats.confirmedJpy);
    document.getElementById("kpi-confirmed-meta").textContent = `${formatThb(stats.confirmedJpy)}${altConf ? ` (${altConf})` : ""} • ${stats.confirmedCount} บูธ`;

    document.getElementById("kpi-tbd-title").textContent = `งบสำรองประมาณการ (Est. TBD ×${mult})`;
    document.getElementById("kpi-tbd-jpy").textContent = `~${formatEventMoney(stats.tbdJpy)}`;
    document.getElementById("kpi-tbd-meta").textContent = `${formatThb(stats.tbdJpy)}${altTbd ? ` (${altTbd})` : ""} • ${stats.tbdCount} บูธ`;

    // Strict Data Hygiene: KPI #4 separates Confirmed remaining from Est. TBD (never summed!)
    document.getElementById("kpi-spent-jpy").textContent = formatEventMoney(stats.confirmedSpentJpy);
    document.getElementById("kpi-spent-thb").textContent =
      stats.tbdSpentJpy > 0
        ? `เหลืองบจริง: ${formatEventMoney(stats.confirmedRemainingJpy)} • สำรองใช้ไป ~${formatEventMoney(stats.tbdSpentJpy)}`
        : `เหลืองบจริง: ${formatEventMoney(stats.confirmedRemainingJpy)}`;

    // Strict Data Hygiene: KPI #5 main headline = Confirmed booths ONLY; TBD shown separately in muted sub-text
    document.getElementById("kpi-margin-collected").textContent = `+${formatThbDirect(stats.confirmedMarginTotalThb)}`;
    document.getElementById("kpi-margin-total").textContent =
      `เก็บแล้ว +${formatThbDirect(stats.confirmedMarginCollectedThb)} • TBD ~+${formatThbDirect(stats.tbdMarginTotalThb)}`;

    document.getElementById("kpi-luggage-summary").textContent =
      `S:${stats.boxesCollected.S} M:${stats.boxesCollected.M} L:${stats.boxesCollected.L}`;
    document.getElementById("kpi-luggage-total").textContent =
      `ในแผน: S:${stats.boxesTotal.S} M:${stats.boxesTotal.M} L:${stats.boxesTotal.L}`;

    const satSunGrid = document.getElementById("sat-sun-summary-grid");
    if (satSunGrid) satSunGrid.classList.toggle("hidden", Boolean(state.currentEvent?.single_day));

    const satBooths = stats.planned.filter((b) => b.day === "SAT" || b.day === "BOTH");
    const sunBooths = stats.planned
      .filter((b) => b.day === "SUN" || b.day === "BOTH")
      .sort((a, b) => (a.day === "SUN" && b.day !== "SUN" ? -1 : b.day === "SUN" && a.day !== "SUN" ? 1 : (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9)));

    const satConfirmed = satBooths.filter(isPriceConfirmed).reduce((s, b) => s + boothEffectiveBudgetJpy(b), 0);
    const satTbd = satBooths.filter((b) => !isPriceConfirmed(b)).reduce((s, b) => s + boothEffectiveBudgetJpy(b), 0);
    const sunOnlyCount = sunBooths.filter((b) => b.day === "SUN").length;
    document.getElementById("sat-summary-meta").textContent = `${satBooths.length} บูธ • ยืนยัน ${formatEventMoney(satConfirmed)} + สำรอง ~${formatEventMoney(satTbd)}`;
    document.getElementById("sun-summary-meta").textContent = `${sunBooths.length} บูธ (เฉพาะวันอาทิตย์ ${sunOnlyCount} บูธ อยู่ด้านบนสุด)`;

    const renderMini = (arr) =>
      arr.length === 0
        ? `<div class="empty-state">ยังไม่มีบูธในวันนี้</div>`
        : arr
            .map(
              (b) => `
            <div class="mini-plan-row">
              <div>
                <strong>${escapeHtml(b.brand_en)}</strong>
                <div class="small muted">${b.day === "SUN" ? "★ เฉพาะวันอาทิตย์ • " : ""}${escapeHtml(b.hall)} / ${escapeHtml(b.booth_no)} • ${escapeHtml(b.buy_method)}${b.lotto_cutoff ? ` • Cutoff ${escapeHtml(b.lotto_cutoff)}` : ""}</div>
              </div>
              <div style="text-align:right;" class="mono small">
                ${
                  isPriceConfirmed(b)
                    ? `<div style="color:#6ee7b7;"><strong>${formatEventMoney(boothEffectiveBudgetJpy(b))} ✓</strong></div>`
                    : `<div><span class="badge badge-tbd">TBD</span></div><div class="muted">~${formatEventMoney(boothEffectiveBudgetJpy(b))}</div>`
                }
                <div class="muted">Box ${escapeHtml(b.box_size)}</div>
              </div>
            </div>
          `
            )
            .join("");

    document.getElementById("phase3-sat-list").innerHTML = renderMini(satBooths);
    document.getElementById("phase3-sun-list").innerHTML = renderMini(sunBooths);

    const { day, method, wristband, hideCollected } = state.checklistFilter;
    const rows = stats.planned.filter((b) => {
      if (!state.currentEvent?.single_day && day !== "ALL" && b.day !== day) return false;
      if (method !== "ALL" && b.buy_method !== method) return false;
      if (state.currentEvent?.has_wristband_tiers && wristband !== "ALL") {
        const tiers = Array.isArray(b.wristband_tiers) ? b.wristband_tiers : [];
        if (!tiers.includes(wristband)) return false;
      }
      if (hideCollected && isBoothCollected(b)) return false;
      return true;
    });

    const listEl = document.getElementById("checklist-items");
    if (!listEl) return;
    if (rows.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ไม่มีบูธที่แสดงตามตัวกรองนี้</div>`;
      return;
    }

    listEl.innerHTML = rows
      .map((b) => {
        const col = isBoothCollected(b);
        const qty = boothEffectiveQty(b);
        const bud = boothEffectiveBudgetJpy(b);
        const altBud = formatAltMoney(bud);
        return `
          <div class="checklist-item ${col ? "collected" : ""}" role="checkbox" aria-checked="${col}" tabindex="0" data-check-booth="${escapeHtml(b.id)}" data-collected="${col}">
            <div class="check-circle">${col ? "✓" : ""}</div>
            <div class="checklist-info">
              <div class="checklist-name">${escapeHtml(b.brand_en)} <span class="small muted">${escapeHtml(b.brand_jp)}</span></div>
              <div class="badge-row" style="margin-top:4px;">
                ${gradeBadge(b.grade)}
                ${state.currentEvent?.single_day ? "" : dayBadge(b.day)}
                ${isPriceConfirmed(b) ? `<span class="badge badge-ok">ราคาจริง</span>` : `<span class="badge badge-tbd">TBD</span>`}
                ${wristbandBadges(b.wristband_tiers)}
                ${lottoCutoffBadge(b.lotto_cutoff)}
                <span class="badge badge-neutral">×${qty} • Box ${escapeHtml(b.box_size)} • ${escapeHtml(b.buy_method)}</span>
              </div>
            </div>
            <div class="checklist-right-col">
              <div class="checklist-price">
                ${
                  isPriceConfirmed(b)
                    ? `<div class="jpy" style="color:#6ee7b7;">${formatEventMoney(bud)}</div>`
                    : `<div class="jpy" style="color:#fcd34d;">TBD</div><div class="small muted mono">~${formatEventMoney(bud)}${altBud ? ` (${altBud})` : ""}</div>`
                }
                <div class="margin">~+${formatThbDirect(boothEffectiveMarginThb(b))}</div>
              </div>
              <button type="button" class="quick-edit-btn" data-open-qe="${escapeHtml(b.id)}" aria-label="แก้ด่วน ${escapeHtml(b.brand_en)}">✏️ แก้ด่วน</button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-open-qe]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openQuickEditModal(btn.dataset.openQe);
      });
    });

    listEl.querySelectorAll("[data-check-booth]").forEach((row) => {
      const h = () => toggleBoothCollected(row.dataset.checkBooth, row.dataset.collected === "true");
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-open-qe]")) return;
        h();
      });
      row.addEventListener("keydown", (e) => {
        if (e.target.closest("[data-open-qe]")) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); h(); }
      });
    });
  }

  function buildDayPrintPage({ dayLabel, daySubtitle, booths }) {
    const ev = state.currentEvent;
    const mult = getTeamMultiplier();
    let sumConfirmed = 0, sumTbd = 0, sumMarginConfirmed = 0, sumMarginTbd = 0;
    const boxes = { S: 0, M: 0, L: 0 };
    booths.forEach((b) => {
      const q = boothEffectiveQty(b);
      const bud = boothEffectiveBudgetJpy(b);
      const mar = boothEffectiveMarginThb(b);
      if (isPriceConfirmed(b)) {
        sumConfirmed += bud;
        sumMarginConfirmed += mar;
      } else {
        sumTbd += bud;
        sumMarginTbd += mar;
      }
      const sz = ["S", "M", "L"].includes(b.box_size) ? b.box_size : "M";
      boxes[sz] += q;
    });

    const rowsHtml =
      booths.length === 0
        ? `<tr><td colspan="7" style="text-align:center; padding:14px;">ยังไม่มีบูธในแผนวันนี้</td></tr>`
        : booths
            .map((b) => {
              const qty = boothEffectiveQty(b);
              const budget = boothEffectiveBudgetJpy(b);
              const unit = boothUnitJpy(b);
              const dayMark = b.day === "SUN" ? "★ เฉพาะวันอาทิตย์" : b.day === "SAT" ? "★ เฉพาะวันเสาร์" : "ทั้ง 2 วัน";
              const riskText = b.deadstock_risk === "Low" ? "ติดมือต่ำ" : b.deadstock_risk === "High" ? "ติดมือสูง" : "ติดมือกลาง";
              const priceCell = isPriceConfirmed(b)
                ? `<strong>${formatEventMoney(budget)} ✓</strong><br/><span style="font-size:7.2pt;">(${formatEventMoney(unit)}/ตัว จริง)</span>`
                : `<strong>TBD</strong><br/><span style="font-size:7.2pt;">(สำรอง ~${formatEventMoney(budget)})</span>`;
              const extraTags = [
                b.wristband_tiers?.length ? `คิว ${b.wristband_tiers.join("/")}` : "",
                b.lotto_cutoff ? `Cutoff ${b.lotto_cutoff}` : "",
              ].filter(Boolean).join(" • ");
              return `
                <tr>
                  <td class="a4-check-cell">☐</td>
                  <td>
                    <div class="a4-brand-en">${escapeHtml(b.brand_en)}</div>
                    <div class="a4-brand-jp">${escapeHtml(b.brand_jp)}</div>
                    <div class="a4-tag-line">[Grade ${escapeHtml(b.grade)}] ${ev?.single_day ? "" : dayMark + " • "}${riskText} • ${escapeHtml(b.category)}${extraTags ? " • " + escapeHtml(extraTags) : ""}</div>
                  </td>
                  <td class="a4-center">${escapeHtml(b.hall)}<br/><strong>${escapeHtml(b.booth_no)}</strong></td>
                  <td class="a4-center">${escapeHtml(b.buy_method)}<br/><span style="font-size:7.5pt;">×${qty} ตัว</span></td>
                  <td class="a4-num">${priceCell}</td>
                  <td class="a4-center"><strong>${escapeHtml(b.box_size || "M")}</strong></td>
                  <td class="a4-notes-col"></td>
                </tr>
              `;
            })
            .join("");

    const curCode = getEventCurrency();
    return `
      <section class="a4-page">
        <div class="a4-header">
          <div>
            <h2>${escapeHtml(ev?.short_name || "Event")} — แผนเดินงาน ${escapeHtml(dayLabel)}</h2>
            <div class="a4-sub">${escapeHtml(daySubtitle)} • สถานที่: ${escapeHtml(ev?.venue || "")}</div>
          </div>
          <div style="text-align:right; font-size:8pt;">
            <div><strong>โควต้าทีม: ${mult} คน (${escapeHtml(curCode)})</strong></div>
            <div>พิมพ์เมื่อ: ${escapeHtml(formatBangkokTime(new Date().toISOString(), true))}</div>
          </div>
        </div>

        <div class="a4-summary-bar">
          <span><strong>บูธ:</strong> ${booths.length}</span>
          <span><strong>งบยืนยันแล้ว:</strong> ${formatEventMoney(sumConfirmed)}</span>
          <span><strong>งบสำรอง (TBD):</strong> ~${formatEventMoney(sumTbd)}${formatAltMoney(sumTbd) ? ` (${formatAltMoney(sumTbd)})` : ""}</span>
          <span><strong>กำไร (Confirmed):</strong> +${formatThbDirect(sumMarginConfirmed)} <span style="font-size:7.5pt;">(TBD ~+${formatThbDirect(sumMarginTbd)})</span></span>
          <span><strong>กล่อง:</strong> S=${boxes.S}, M=${boxes.M}, L=${boxes.L}</span>
        </div>

        <table class="a4-table">
          <thead>
            <tr>
              <th class="a4-check-cell">[ ]</th>
              <th>ชื่อบูธ (EN / JP)</th>
              <th class="a4-center">ฮอลล์ / บูธ</th>
              <th class="a4-center">วิธีซื้อ</th>
              <th class="a4-num">งบ ${escapeHtml(curCode)} (×${mult})</th>
              <th class="a4-center">กล่อง</th>
              <th class="a4-notes-col">โน้ต (จดด้วยปากกา)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>

        <div class="a4-footer">
          <span>Reseller Mission Control • A4 Paper Field Sheet</span>
          <span>เช็กเลขบูธและเวลา Lotto Cutoff หน้างานอีกครั้งก่อนวิ่งเข้าบูธ</span>
        </div>
      </section>
    `;
  }

  function renderPrintSheets() {
    const planned = getIncludedBooths();
    const evDates = state.boothsData?.meta?.event_dates || {};
    let html = "";
    if (state.currentEvent?.single_day) {
      html = buildDayPrintPage({
        dayLabel: state.currentEvent.short_name || "Event Day",
        daySubtitle: evDates.SAT || state.currentEvent.dates || "Event Day",
        booths: planned,
      });
    } else {
      const satBooths = planned.filter((b) => b.day === "SAT" || b.day === "BOTH");
      const sunBooths = planned
        .filter((b) => b.day === "SUN" || b.day === "BOTH")
        .sort((a, b) => (a.day === "SUN" && b.day !== "SUN" ? -1 : b.day === "SUN" && a.day !== "SUN" ? 1 : (GRADE_ORDER[a.grade] ?? 9) - (GRADE_ORDER[b.grade] ?? 9)));
      html =
        buildDayPrintPage({
          dayLabel: "วันเสาร์ (SAT)",
          daySubtitle: evDates.SAT || "Day 1 — Saturday",
          booths: satBooths,
        }) +
        buildDayPrintPage({
          dayLabel: "วันอาทิตย์ (SUN)",
          daySubtitle: evDates.SUN || "Day 2 — Sunday (เรียงบูธเฉพาะวันอาทิตย์ขึ้นบนสุด)",
          booths: sunBooths,
        });
    }

    document.getElementById("print-sheet").innerHTML = html;
    document.getElementById("print-preview-canvas").innerHTML = html;
  }

  function updateCounters() {
    const included = getIncludedBooths();
    document.getElementById("zone-count-event-booths").textContent = String(included.length);
  }

  async function copyToClipboard(text, toastMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(toastMsg);
    } catch {
      prompt("คัดลอกข้อความด้านล่าง:", text);
    }
  }

  function copyStatusSummary() {
    const ev = state.currentEvent;
    const stats = computeFieldStats();
    const mult = getTeamMultiplier();
    const collected = stats.planned.filter(isBoothCollected);
    const remaining = stats.planned.filter((b) => !isBoothCollected(b));

    const curCode = getEventCurrency();
    const lines = [
      `📊 สรุปสถานะหน้างาน — ${ev?.name || "Reseller Mission Control"} (ทีม ${mult} คน • สกุลเงิน ${curCode})`,
      `อัปเดต: ${formatBangkokTime(new Date().toISOString())}`,
      ``,
      `💰 งบประมาณ & กำไร (เรท ${state.fxRate} THB/${curCode} • แยก Confirmed / TBD):`,
      `- เก็บแล้ว: ${stats.collectedCount}/${stats.totalCount} บูธในแผน`,
      `- งบยืนยันแล้ว (Confirmed): ${formatEventMoney(stats.confirmedJpy)} (${formatThb(stats.confirmedJpy)} • ${stats.confirmedCount} บูธ) | ใช้ไป: ${formatEventMoney(stats.confirmedSpentJpy)} | เหลืองบจริง: ${formatEventMoney(stats.confirmedRemainingJpy)}`,
      `- งบสำรองประมาณการ (Est. TBD): ~${formatEventMoney(stats.tbdJpy)} (${formatThb(stats.tbdJpy)} • ${stats.tbdCount} บูธ) | สำรองใช้ไป: ~${formatEventMoney(stats.tbdSpentJpy)}`,
      `- กำไรคาดการณ์ (Confirmed): +${formatThbDirect(stats.confirmedMarginTotalThb)} (เก็บแล้ว +${formatThbDirect(stats.confirmedMarginCollectedThb)}) | ประมาณการ TBD: ~+${formatThbDirect(stats.tbdMarginTotalThb)}`,
      `- กล่องในกระเป๋า (เก็บแล้ว): S=${stats.boxesCollected.S}, M=${stats.boxesCollected.M}, L=${stats.boxesCollected.L}`,
      ``,
      `✅ เก็บครบแล้ว (${collected.length}):`,
      ...(collected.length ? collected.map((b) => `  - [${b.grade}] ${b.brand_en} (×${boothEffectiveQty(b)}, Box ${b.box_size}, ${isPriceConfirmed(b) ? formatEventMoney(boothEffectiveBudgetJpy(b)) : `TBD ~${formatEventMoney(boothEffectiveBudgetJpy(b))}`})`) : [`  - ยังไม่ได้เก็บ`]),
      ``,
      `🎯 ยังเหลือในแผน (${remaining.length}):`,
      ...(remaining.length ? remaining.map((b) => `  - [${b.grade}${ev?.single_day ? "" : " | " + b.day}] ${b.brand_en} (${b.hall}/${b.booth_no}, ${b.buy_method}${b.lotto_cutoff ? ", Cutoff " + b.lotto_cutoff : ""}, ${isPriceConfirmed(b) ? formatEventMoney(boothEffectiveBudgetJpy(b)) + " จริง" : `TBD ~${formatEventMoney(boothEffectiveBudgetJpy(b))}`})`) : [`  - เก็บครบทุกบูธแล้ว!`]),
    ];
    copyToClipboard(lines.join("\n"), "📋 คัดลอกสรุปสถานะส่ง AI เรียบร้อย!");
  }

  function copyUpdatedBoothsJson() {
    const payload = {
      meta: { ...(state.boothsData?.meta || {}), updated_at: new Date().toISOString().slice(0, 10) },
      booths: getMergedBooths(),
    };
    copyToClipboard(JSON.stringify(payload, null, 2), "📋 คัดลอก booths.json ที่อัปเดตแล้วลง Clipboard!");
  }

  /* ===========================================================
   * MOBILE QUICK EDIT MODAL (v11 — Mobile-Only After Departure)
   * =========================================================== */
  let qeActivePriceStatus = "tbd";

  function setQePriceStatus(status) {
    qeActivePriceStatus = status === "confirmed" ? "confirmed" : "tbd";
    document.querySelectorAll("#qe-price-status-group .qe-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.priceStatus === qeActivePriceStatus);
    });
    const lbl = document.getElementById("qe-price-label");
    if (lbl) {
      const cur = getEventCurrency();
      lbl.textContent = qeActivePriceStatus === "confirmed" ? `ราคาจริง / ตัว (${cur})` : `งบประมาณการ / ตัว (${cur})`;
    }
    updateQePricePreview();
  }

  function updateQePricePreview() {
    const inp = document.getElementById("qe-price-input");
    const qtyInp = document.getElementById("qe-qty-input");
    const prev = document.getElementById("qe-price-preview");
    if (!inp || !prev) return;
    const unit = Number(inp.value) || 0;
    const qty = Math.max(1, Number(qtyInp?.value) || 1) * getTeamMultiplier();
    const total = unit * qty;
    const alt = formatAltMoney(total);
    prev.textContent = `×${qty} รวม ${formatEventMoney(total)} (${formatThb(total)}${alt ? ` / ${alt}` : ""})`;
  }

  function openQuickEditModal(boothId) {
    const b = getMergedBooths().find((x) => x.id === boothId);
    if (!b) return;
    document.getElementById("qe-booth-id").value = b.id;
    document.getElementById("qe-modal-title").textContent = `✏️ ${b.brand_en}`;
    document.getElementById("qe-modal-sub").textContent = `${state.currentEvent?.short_name || ""} • Grade ${b.grade} • บันทึกลงเครื่องทันที`;

    const hallSel = document.getElementById("qe-hall-select");
    if (hallSel) {
      const halls = HALL_OPTIONS.includes(b.hall) ? HALL_OPTIONS : [...HALL_OPTIONS, b.hall];
      hallSel.innerHTML = halls.map((h) => `<option value="${escapeHtml(h)}" ${b.hall === h ? "selected" : ""}>${escapeHtml(h)}</option>`).join("");
    }
    const methodSel = document.getElementById("qe-method-select");
    if (methodSel) {
      const methods = getEventBuyMethods();
      const choices = methods.includes(b.buy_method) ? methods : [...methods, b.buy_method];
      methodSel.innerHTML = choices.map((m) => `<option value="${escapeHtml(m)}" ${b.buy_method === m ? "selected" : ""}>${escapeHtml(m)}</option>`).join("");
    }

    document.getElementById("qe-price-input").value = String(boothUnitJpy(b) || "");
    document.getElementById("qe-qty-input").value = String(b.qty_limit_per_person || 1);
    document.getElementById("qe-booth-input").value = b.booth_no || "TBD";
    document.getElementById("qe-cutoff-input").value = b.lotto_cutoff || "";

    setQePriceStatus(isPriceConfirmed(b) ? "confirmed" : "tbd");
    openModal("quick-edit-modal");
  }

  function handleQuickEditSubmit(e) {
    e.preventDefault();
    const boothId = document.getElementById("qe-booth-id").value;
    if (!boothId) return;
    const rawVal = Number(document.getElementById("qe-price-input").value);
    const val = Number.isFinite(rawVal) && rawVal >= 0 ? rawVal : 0;
    const qty = Math.max(1, Math.round(Number(document.getElementById("qe-qty-input").value) || 1));
    const hall = document.getElementById("qe-hall-select").value || "TBD";
    const boothNo = document.getElementById("qe-booth-input").value.trim() || "TBD";
    const buyMethod = document.getElementById("qe-method-select").value || "TBD";
    const lottoCutoff = document.getElementById("qe-cutoff-input").value.trim();

    if (qeActivePriceStatus === "confirmed" && val <= 0) {
      showToast("⚠️ กรุณากรอกราคาจริงมากกว่า 0 ก่อนตั้งเป็น Confirmed");
      return;
    }

    const isJpy = getEventCurrency() === "JPY";
    const patch = {
      hall,
      booth_no: boothNo,
      buy_method: buyMethod,
      lotto_cutoff: lottoCutoff,
      qty_limit_per_person: qty,
      price_status: qeActivePriceStatus,
    };

    if (qeActivePriceStatus === "confirmed") {
      patch.price_amount = val;
      patch.price_jpy = isJpy ? val : null;
      patch.est_budget_amount = null;
      patch.est_budget_jpy = null;
    } else {
      patch.price_amount = null;
      patch.price_jpy = null;
      patch.est_budget_amount = val;
      patch.est_budget_jpy = isJpy ? val : null;
    }

    updateBoothEdit(boothId, patch);
    closeModal("quick-edit-modal");
    showToast("💾 บันทึกการแก้ไขลงเครื่องเรียบร้อย!");
  }

  function resetSingleBoothEdit() {
    const boothId = document.getElementById("qe-booth-id").value;
    if (!boothId) return;
    delete state.boothEdits[boothId];
    saveStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + state.currentEvent.id, state.boothEdits);
    renderPhase1Watchlist();
    renderPhase2Table();
    renderPhase3();
    renderPrintSheets();
    updateCounters();
    closeModal("quick-edit-modal");
    showToast("↩ คืนค่าบูธนี้กลับเป็นค่าเริ่มต้นแล้ว");
  }

  /* ===========================================================
   * 2-PHONE PLAN SYNC (TMC1: Diff Only — NEVER touches collectedMap)
   * =========================================================== */
  let pendingSyncPayload = null;

  function encodeUtf8Base64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeUtf8Base64(b64url) {
    const pad = b64url.length % 4 ? "=".repeat(4 - (b64url.length % 4)) : "";
    const bin = atob(b64url.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function buildPlanSyncCode() {
    const evId = state.currentEvent?.id || "";
    const cur = getEventCurrency();
    // STRICT RULE: Export ONLY Plan Data (boothEdits + fxRate) — NEVER export collectedMap!
    const cleanEdits = {};
    for (const [id, ed] of Object.entries(state.boothEdits || {})) {
      if (ed && Object.keys(ed).length > 0) cleanEdits[id] = ed;
    }
    const payload = {
      v: 1,
      ev: evId,
      cur,
      fx: Number(state.fxRate) || getCurrencyMeta(cur).defaultFx,
      edits: cleanEdits,
    };
    return "TMC1:" + encodeUtf8Base64(JSON.stringify(payload));
  }

  function parsePlanSyncCode(rawInput) {
    const trimmed = String(rawInput || "").trim().replace(/\s+/g, "");
    if (!trimmed.startsWith("TMC1:")) {
      throw new Error("รูปแบบโค้ดไม่ถูกต้อง (ต้องขึ้นต้นด้วย TMC1:)");
    }
    let parsed;
    try {
      parsed = JSON.parse(decodeUtf8Base64(trimmed.slice(5)));
    } catch {
      throw new Error("ถอดรหัสโค้ดซิงก์ไม่สำเร็จ — กรุณาก๊อปโค้ดให้ครบทั้งข้อความ");
    }
    if (!parsed || parsed.v !== 1 || typeof parsed.ev !== "string" || typeof parsed.edits !== "object" || Array.isArray(parsed.edits)) {
      throw new Error("โครงสร้างข้อมูลซิงก์ไม่ถูกต้อง");
    }
    return parsed;
  }

  function openSyncModal() {
    pendingSyncPayload = null;
    const ev = state.currentEvent;
    const code = buildPlanSyncCode();
    const editCount = Object.keys(state.boothEdits || {}).length;
    const cur = getEventCurrency();

    document.getElementById("sync-modal-sub").textContent =
      `งาน: ${ev?.short_name || "-"} • ซิงก์เฉพาะแผน (ราคา/Confirmed/วิธีซื้อ/Cutoff/เลขบูธ/เรท FX) • ไม่ทับติ๊กเก็บของ`;
    document.getElementById("sync-export-count").textContent = `${editCount} บูธที่แก้`;
    document.getElementById("sync-export-meta").textContent =
      `เรท ${state.fxRate} ฿/${cur} • ความยาวโค้ด ${code.length} ตัวอักษร (ส่งผ่าน LINE/Messenger ได้เลย)`;
    document.getElementById("sync-export-code").value = code;

    document.getElementById("sync-import-input").value = "";
    document.getElementById("sync-confirm-box").classList.add("hidden");
    document.getElementById("sync-import-error").classList.add("hidden");
    openModal("sync-modal");
  }

  function handleSyncPreviewImport() {
    const errBox = document.getElementById("sync-import-error");
    const confirmBox = document.getElementById("sync-confirm-box");
    const summaryEl = document.getElementById("sync-confirm-summary");
    errBox.classList.add("hidden");
    confirmBox.classList.add("hidden");
    pendingSyncPayload = null;

    try {
      const payload = parsePlanSyncCode(document.getElementById("sync-import-input").value);
      const curEv = state.currentEvent?.id;
      if (payload.ev !== curEv) {
        throw new Error(
          `รหัสงานไม่ตรงกัน! โค้ดนี้เป็นของ "${payload.ev}" แต่คุณกำลังเปิดงาน "${curEv}" อยู่ — กรุณาสลับงานก่อนนำเข้า`
        );
      }
      const boothMap = new Map((state.boothsData?.booths || []).map((b) => [b.id, b.brand_en]));
      const editIds = Object.keys(payload.edits || {}).filter((id) => boothMap.has(id));
      const names = editIds.slice(0, 6).map((id) => boothMap.get(id)).join(", ");
      const more = editIds.length > 6 ? ` และอีก ${editIds.length - 6} บูธ` : "";
      pendingSyncPayload = { ...payload, validEditIds: editIds };

      summaryEl.innerHTML =
        `<strong>พร้อมอัปเดตแผนงาน ${escapeHtml(state.currentEvent?.short_name || "")}:</strong><br/>` +
        `• บูธที่จะอัปเดต: <strong>${editIds.length} บูธ</strong>${names ? ` (${escapeHtml(names)}${escapeHtml(more)})` : ""}<br/>` +
        `• เรทอัตราแลกเปลี่ยน: <strong>${escapeHtml(payload.fx)} ฿/${escapeHtml(payload.cur || getEventCurrency())}</strong><br/>` +
        `• 🔒 <strong>สถานะติ๊กเก็บของในเครื่องนี้จะไม่ถูกเขียนทับ</strong>`;
      confirmBox.classList.remove("hidden");
    } catch (err) {
      errBox.textContent = `⚠️ ${err.message}`;
      errBox.classList.remove("hidden");
    }
  }

  function handleSyncApplyImport() {
    if (!pendingSyncPayload || pendingSyncPayload.ev !== state.currentEvent?.id) return;
    // Merge ONLY Plan Data (boothEdits + fxRate) — NEVER modify state.collectedMap!
    const nextEdits = { ...state.boothEdits };
    for (const id of pendingSyncPayload.validEditIds) {
      const src = pendingSyncPayload.edits[id];
      if (!src || typeof src !== "object") continue;
      // Strip any accidental 'collected' field defensively
      const { collected: _ignored, ...safePlanPatch } = src;
      nextEdits[id] = { ...(nextEdits[id] || {}), ...safePlanPatch };
    }
    state.boothEdits = nextEdits;
    saveStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + state.currentEvent.id, state.boothEdits);

    if (Number(pendingSyncPayload.fx) > 0) {
      state.fxRate = Number(pendingSyncPayload.fx);
      saveStorage(fxStorageKeyForCurrency(getEventCurrency()), state.fxRate);
      const fxInput = document.getElementById("fx-rate-input");
      if (fxInput) fxInput.value = String(state.fxRate);
    }

    const updatedCount = pendingSyncPayload.validEditIds.length;
    pendingSyncPayload = null;
    renderPhase1Watchlist();
    renderPhase2Table();
    renderPhase3();
    renderPrintSheets();
    updateCounters();
    closeModal("sync-modal");
    showToast(`✅ ซิงก์แผนสำเร็จ ${updatedCount} บูธ (ไม่ทับติ๊กเก็บของ)`);
  }

  function handleSyncResetEventEdits() {
    if (!confirm(`ล้างค่าที่แก้เองทั้งหมดของงาน "${state.currentEvent?.short_name}" ใช่ไหม? (ไม่ล้างติ๊กเก็บของ)`)) return;
    state.boothEdits = {};
    saveStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + state.currentEvent.id, {});
    renderPhase1Watchlist();
    renderPhase2Table();
    renderPhase3();
    renderPrintSheets();
    updateCounters();
    openSyncModal();
    showToast("↩ รีเซ็ตค่าที่แก้เองของงานนี้เรียบร้อย");
  }

  /* ===========================================================
   * NAVIGATION & LOADING
   * =========================================================== */
  function switchZone(zoneName) {
    state.activeZone = zoneName;
    document.querySelectorAll(".zone-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById(`zone-${zoneName}`)?.classList.add("active");
    document.querySelectorAll(".zone-btn").forEach((b) => b.classList.toggle("active", b.dataset.zone === zoneName));
    document.querySelectorAll(".mobile-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.zone === zoneName));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function switchPhase(phaseName) {
    state.activePhase = phaseName;
    document.querySelectorAll(".phase-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById(`phase-${phaseName}`)?.classList.add("active");
    document.querySelectorAll(".phase-btn").forEach((b) => b.classList.toggle("active", b.dataset.phase === phaseName));
  }

  function bindChipGroup(id, onChange) {
    const el = document.getElementById(id);
    if (!el) return;
    el.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        el.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        onChange(chip.dataset.value);
      });
    });
  }

  function openModal(id) { document.getElementById(id)?.classList.remove("hidden"); }
  function closeModal(id) { document.getElementById(id)?.classList.add("hidden"); }

  function renderDynamicFieldControls() {
    const ev = state.currentEvent;
    const cur = getEventCurrency();
    const meta = getCurrencyMeta(cur);

    // Sync FX rate input for current event currency
    const savedFx = loadStorage(fxStorageKeyForCurrency(cur), null);
    state.fxRate = savedFx && Number(savedFx) > 0 ? Number(savedFx) : Number(ev?.fx_rate_thb) || meta.defaultFx;
    const fxLabel = document.getElementById("fx-rate-label");
    const fxInput = document.getElementById("fx-rate-input");
    if (fxLabel) fxLabel.textContent = `฿/${cur}:`;
    if (fxInput) {
      fxInput.step = meta.step;
      fxInput.min = meta.min;
      fxInput.max = meta.max;
      fxInput.value = String(state.fxRate);
    }

    // Alt currency toggle (e.g., VND on USD events)
    const altWrap = document.getElementById("alt-currency-toggle-wrap");
    const altLbl = document.getElementById("alt-currency-toggle-label");
    if (altWrap) {
      const hasAlt = Boolean(ev?.alt_currency);
      altWrap.classList.toggle("hidden", !hasAlt);
      if (hasAlt && altLbl) altLbl.textContent = `แสดง ${ev.alt_currency.symbol}${ev.alt_currency.code}`;
    }

    // Show/hide Day filters on single-day events
    const isSingle = Boolean(ev?.single_day);
    document.getElementById("filter-day")?.classList.toggle("hidden", isSingle);
    document.getElementById("phase2-day-filter")?.classList.toggle("hidden", isSingle);
    document.getElementById("checklist-day-filter")?.classList.toggle("hidden", isSingle);

    // Dynamic Buy Method filter chips in Field Ops
    const methodEl = document.getElementById("checklist-method-filter");
    if (methodEl) {
      const methods = getEventBuyMethods();
      methodEl.innerHTML = [
        `<button class="chip ${state.checklistFilter.method === "ALL" ? "active" : ""}" data-value="ALL" type="button">ทุกวิธี</button>`,
        ...methods.map(
          (m) => `<button class="chip ${state.checklistFilter.method === m ? "active" : ""}" data-value="${escapeHtml(m)}" type="button">${escapeHtml(m)}</button>`
        ),
      ].join("");
      bindChipGroup("checklist-method-filter", (v) => {
        state.checklistFilter.method = v;
        renderPhase3();
      });
    }

    // Dynamic Wristband Playbook filter bar (only for random-draw VIP events like VIETSOFVI 2026)
    const wbWrap = document.getElementById("checklist-wristband-wrap");
    const wbEl = document.getElementById("checklist-wristband-filter");
    const hasWb = Boolean(ev?.has_wristband_tiers && Array.isArray(ev.wristband_tiers) && ev.wristband_tiers.length);
    if (wbWrap) wbWrap.classList.toggle("hidden", !hasWb);
    if (hasWb && wbEl) {
      wbEl.innerHTML = [
        `<button class="chip ${state.checklistFilter.wristband === "ALL" ? "active" : ""}" data-value="ALL" type="button">ทุกคิว (1–200)</button>`,
        ...ev.wristband_tiers.map(
          (t) => `<button class="chip ${state.checklistFilter.wristband === t.id ? "active" : ""}" data-value="${escapeHtml(t.id)}" type="button">${escapeHtml(t.label)}</button>`
        ),
      ].join("");
      bindChipGroup("checklist-wristband-filter", (v) => {
        state.checklistFilter.wristband = v;
        renderPhase3();
      });
    }
  }

  async function loadEventData(eventId) {
    const events = state.eventsRegistry?.events || [];
    const ev = events.find((e) => e.id === eventId) || events[0];
    if (!ev) throw new Error("ไม่พบงานใน data/events.json");

    state.currentEvent = ev;
    saveStorage(STORAGE_KEYS.SELECTED_EVENT, ev.id);

    // Sync both Event Selectors (Event Planner + Field Ops)
    const selPlanner = document.getElementById("event-selector");
    const selField = document.getElementById("field-event-selector");
    if (selPlanner && selPlanner.value !== ev.id) selPlanner.value = ev.id;
    if (selField && selField.value !== ev.id) selField.value = ev.id;

    // Reset per-event filters safely
    state.boothFilters.day = "ALL";
    state.phase2Filters.day = "ALL";
    state.checklistFilter.day = "ALL";
    state.checklistFilter.method = "ALL";
    state.checklistFilter.wristband = "ALL";

    state.eventTicketOverrides = loadStorage(STORAGE_KEYS.EVENT_TICKET_PREFIX + ev.id, {});
    state.boothEdits = loadStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + ev.id, {});
    state.collectedMap = loadStorage(STORAGE_KEYS.CHECKLIST_PREFIX + ev.id, {});

    const dir = ev.data_dir;
    const [ticketsData, boothsData, milestonesData, rawDealers, eventFeedData] = await Promise.all([
      fetchDataFile(`${dir}/lotto_tracker.json`),
      fetchDataFile(`${dir}/booths.json`),
      fetchDataFile(`${dir}/milestones.json`, { optional: true }),
      ev.has_raw_dealers === false ? Promise.resolve(null) : fetchDataFile(`${dir}/raw_dealers.json`, { optional: true }),
      ev.has_event_feed === false ? Promise.resolve(null) : fetchDataFile(`${dir}/event_feed.json`, { optional: true }),
    ]);

    state.eventTicketsData = ticketsData;
    state.boothsData = boothsData;
    state.milestonesData = milestonesData || { milestones: [] };
    state.rawDealersMeta = rawDealers?.meta || null;
    state.eventFeedData = eventFeedData || { meta: {}, items: [] };

    renderDynamicFieldControls();
    renderDashboardTab();
    renderEventBar();
    renderPhase1TicketsAndMilestones();
    renderPhase1Watchlist();
    renderPlannerFeedTab();
    renderPhase2Table();
    renderPhase3();
    renderPrintSheets();
    updateCounters();
  }

  async function loadAllData() {
    const errEl = document.getElementById("load-error");
    if (errEl) errEl.classList.add("hidden");
    try {
      const [brandLottoData, eventsRegistry, watchTargets, botStatus] = await Promise.all([
        fetchDataFile("brand_lotto.json"),
        fetchDataFile("events.json"),
        fetchDataFile("watch_targets.json"),
        fetchDataFile("bot_status.json"),
      ]);
      state.brandLottoData = brandLottoData;
      state.eventsRegistry = eventsRegistry;
      state.watchTargets = watchTargets;
      state.botStatus = botStatus;

      // Global Dashboard Aggregation: Preload tickets, milestones, and feeds (guarded by has_event_feed !== false)
      // for ALL status==="ACTIVE" events so Dashboard is strictly Global and never emits 404s for Manual JSON events.
      const activeEvents = (eventsRegistry.events || []).filter(
        (e) => String(e.status || "").toUpperCase() === "ACTIVE"
      );
      state.globalActiveEvents = await Promise.all(
        activeEvents.map(async (ev) => {
          const dir = ev.data_dir;
          const [ticketsData, milestonesData, eventFeedData] = await Promise.all([
            fetchDataFile(`${dir}/lotto_tracker.json`, { optional: true }),
            fetchDataFile(`${dir}/milestones.json`, { optional: true }),
            ev.has_event_feed !== false
              ? fetchDataFile(`${dir}/event_feed.json`, { optional: true })
              : Promise.resolve(null),
          ]);
          return {
            event: ev,
            ticketsData: ticketsData || { items: [] },
            milestonesData: milestonesData || { milestones: [] },
            eventFeedData: eventFeedData || null,
          };
        })
      );

      renderBotHeaderAndModal();
      renderBrandLottoZone();

      const sel = document.getElementById("event-selector");
      const fieldSel = document.getElementById("field-event-selector");
      const saved = loadStorage(STORAGE_KEYS.SELECTED_EVENT, null);
      const targetId = saved && eventsRegistry.events.some((e) => e.id === saved) ? saved : eventsRegistry.default_event;
      const optionsHtml = eventsRegistry.events
        .map((e) => `<option value="${escapeHtml(e.id)}" ${e.id === targetId ? "selected" : ""}>${escapeHtml(e.short_name)} (${escapeHtml(e.status)})</option>`)
        .join("");
      if (sel) sel.innerHTML = optionsHtml;
      if (fieldSel) fieldSel.innerHTML = optionsHtml;
      await loadEventData(targetId);
    } catch (err) {
      console.error(err);
      if (errEl) {
        errEl.textContent = "โหลดข้อมูล JSON ไม่สำเร็จ — กรุณารัน `node watcher/serve.mjs` แล้วเปิด http://localhost:8080/";
        errEl.classList.remove("hidden");
      }
    }
  }

  function initEvents() {
    document.querySelectorAll(".zone-btn, .mobile-nav-btn").forEach((b) =>
      b.addEventListener("click", () => switchZone(b.dataset.zone))
    );
    document.querySelectorAll(".phase-btn").forEach((b) =>
      b.addEventListener("click", () => switchPhase(b.dataset.phase))
    );
    document.getElementById("dash-go-feed-btn")?.addEventListener("click", async () => {
      if (state.primaryFeedEventId && state.primaryFeedEventId !== state.currentEvent?.id) {
        await loadEventData(state.primaryFeedEventId);
      }
      switchZone("event-planner");
      switchPhase("feed");
    });
    document.getElementById("dash-go-planner-btn")?.addEventListener("click", () => {
      switchZone("event-planner");
      switchPhase("phase1");
    });

    // Event Feed Sub-Tab Filters
    document.getElementById("feed-search")?.addEventListener("input", (e) => {
      state.feedFilters.query = e.target.value;
      renderPlannerFeedTab();
    });
    bindChipGroup("feed-scope-filter", (v) => {
      state.feedFilters.scope = v;
      renderPlannerFeedTab();
    });

    // Keep Field KPI drawer open on Desktop (>740px), collapsed by default on Mobile (<=740px)
    const desktopMq = window.matchMedia("(min-width: 741px)");
    const syncFieldKpiDrawer = () => {
      const drawer = document.getElementById("field-kpi-drawer");
      if (!drawer) return;
      drawer.open = desktopMq.matches;
    };
    syncFieldKpiDrawer();
    if (desktopMq.addEventListener) desktopMq.addEventListener("change", syncFieldKpiDrawer);
    else if (desktopMq.addListener) desktopMq.addListener(syncFieldKpiDrawer);

    document.getElementById("event-selector")?.addEventListener("change", (e) => loadEventData(e.target.value));
    document.getElementById("field-event-selector")?.addEventListener("change", (e) => loadEventData(e.target.value));
    document.getElementById("refresh-btn")?.addEventListener("click", () => loadAllData().then(() => showToast("↻ โหลดข้อมูลล่าสุดเรียบร้อย")));

    // Modals
    document.getElementById("open-bot-modal-btn")?.addEventListener("click", () => openModal("bot-modal"));
    document.getElementById("close-bot-modal-btn")?.addEventListener("click", () => closeModal("bot-modal"));
    document.getElementById("bot-modal")?.addEventListener("click", (e) => { if (e.target.id === "bot-modal") closeModal("bot-modal"); });

    // Single Print Button in Phase 3
    document.getElementById("open-print-btn-phase3")?.addEventListener("click", () => {
      renderPrintSheets();
      openModal("print-modal");
    });
    document.getElementById("close-print-modal-btn")?.addEventListener("click", () => closeModal("print-modal"));
    document.getElementById("print-modal")?.addEventListener("click", (e) => { if (e.target.id === "print-modal") closeModal("print-modal"); });
    document.getElementById("trigger-window-print-btn")?.addEventListener("click", () => { renderPrintSheets(); window.print(); });
    // Quick Edit Modal (v11)
    document.getElementById("close-qe-modal-btn")?.addEventListener("click", () => closeModal("quick-edit-modal"));
    document.getElementById("quick-edit-modal")?.addEventListener("click", (e) => { if (e.target.id === "quick-edit-modal") closeModal("quick-edit-modal"); });
    document.querySelectorAll("#qe-price-status-group .qe-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => setQePriceStatus(btn.dataset.priceStatus));
    });
    document.getElementById("qe-price-input")?.addEventListener("input", updateQePricePreview);
    document.getElementById("qe-qty-input")?.addEventListener("input", updateQePricePreview);
    document.getElementById("qe-qty-minus")?.addEventListener("click", () => {
      const inp = document.getElementById("qe-qty-input");
      inp.value = String(Math.max(1, (Number(inp.value) || 1) - 1));
      updateQePricePreview();
    });
    document.getElementById("qe-qty-plus")?.addEventListener("click", () => {
      const inp = document.getElementById("qe-qty-input");
      inp.value = String(Math.min(20, (Number(inp.value) || 1) + 1));
      updateQePricePreview();
    });
    document.getElementById("quick-edit-form")?.addEventListener("submit", handleQuickEditSubmit);
    document.getElementById("qe-reset-single-btn")?.addEventListener("click", resetSingleBoothEdit);

    // 2-Phone Plan Sync Modal (v11)
    document.getElementById("open-sync-modal-btn")?.addEventListener("click", openSyncModal);
    document.getElementById("close-sync-modal-btn")?.addEventListener("click", () => closeModal("sync-modal"));
    document.getElementById("sync-modal")?.addEventListener("click", (e) => { if (e.target.id === "sync-modal") closeModal("sync-modal"); });
    document.getElementById("sync-copy-code-btn")?.addEventListener("click", () => {
      const code = document.getElementById("sync-export-code")?.value || buildPlanSyncCode();
      copyToClipboard(code, "📤 คัดลอกโค้ดซิงก์ TMC1 เรียบร้อย! ส่งให้แฟนวางได้เลย");
    });
    document.getElementById("sync-preview-import-btn")?.addEventListener("click", handleSyncPreviewImport);
    document.getElementById("sync-apply-import-btn")?.addEventListener("click", handleSyncApplyImport);
    document.getElementById("sync-cancel-import-btn")?.addEventListener("click", () => {
      pendingSyncPayload = null;
      document.getElementById("sync-confirm-box")?.classList.add("hidden");
    });
    document.getElementById("sync-reset-event-edits-btn")?.addEventListener("click", handleSyncResetEventEdits);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal("bot-modal");
        closeModal("print-modal");
        closeModal("quick-edit-modal");
        closeModal("sync-modal");
      }
    });

    // Phase 1 Filters
    document.getElementById("booth-search")?.addEventListener("input", (e) => { state.boothFilters.query = e.target.value; renderPhase1Watchlist(); });
    bindChipGroup("filter-day", (v) => { state.boothFilters.day = v; renderPhase1Watchlist(); });
    bindChipGroup("filter-grade", (v) => { state.boothFilters.grade = v; renderPhase1Watchlist(); });
    bindChipGroup("filter-risk", (v) => { state.boothFilters.risk = v; renderPhase1Watchlist(); });
    bindChipGroup("filter-category", (v) => { state.boothFilters.category = v; renderPhase1Watchlist(); });

    // Phase 2 Filters & Actions
    bindChipGroup("phase2-day-filter", (v) => { state.phase2Filters.day = v; renderPhase2Table(); });
    bindChipGroup("phase2-status-filter", (v) => { state.phase2Filters.status = v; renderPhase2Table(); });
    document.getElementById("copy-booths-json-btn")?.addEventListener("click", copyUpdatedBoothsJson);
    document.getElementById("reset-phase2-edits-btn")?.addEventListener("click", () => {
      if (!confirm("ต้องการรีเซ็ต Hall/Booth และสถานะ Include/Exclude กลับเป็นค่าเริ่มต้นใช่ไหม?")) return;
      state.boothEdits = {};
      saveStorage(STORAGE_KEYS.BOOTH_EDITS_PREFIX + state.currentEvent.id, {});
      renderPhase1Watchlist();
      renderPhase2Table();
      renderPhase3();
      renderPrintSheets();
      updateCounters();
    });

    // Phase 3 Controls
    bindChipGroup("checklist-day-filter", (v) => { state.checklistFilter.day = v; renderPhase3(); });
    const teamToggle = document.getElementById("team-x2-toggle");
    if (teamToggle) {
      teamToggle.checked = Boolean(state.teamX2);
      teamToggle.addEventListener("change", (e) => {
        state.teamX2 = e.target.checked;
        saveStorage(STORAGE_KEYS.TEAM_X2, state.teamX2);
        renderPhase3();
        renderPrintSheets();
      });
    }
    document.getElementById("hide-collected-toggle")?.addEventListener("change", (e) => { state.checklistFilter.hideCollected = e.target.checked; renderPhase3(); });
    document.getElementById("show-alt-currency-toggle")?.addEventListener("change", (e) => {
      state.showAltCurrency = e.target.checked;
      renderPhase1Watchlist();
      renderPhase3();
      renderPrintSheets();
    });
    const fxInput = document.getElementById("fx-rate-input");
    if (fxInput) {
      fxInput.value = String(state.fxRate);
      fxInput.addEventListener("input", (e) => {
        const val = parseFloat(e.target.value);
        if (!Number.isNaN(val) && val > 0) {
          state.fxRate = val;
          saveStorage(fxStorageKeyForCurrency(getEventCurrency()), val);
          renderPhase3();
          renderPrintSheets();
        }
      });
    }
    document.getElementById("copy-summary-btn")?.addEventListener("click", copyStatusSummary);
    document.getElementById("reset-checklist-btn")?.addEventListener("click", () => {
      if (!confirm("ต้องการล้างการติ๊กเก็บของทั้งหมดใช่ไหม?")) return;
      state.collectedMap = {};
      saveStorage(STORAGE_KEYS.CHECKLIST_PREFIX + state.currentEvent.id, {});
      renderPhase3();
    });

    document.getElementById("reset-brand-lotto-btn")?.addEventListener("click", () => {
      if (!confirm("รีเซ็ตสถานะ Brand Lotto กลับเป็น Watching ทั้งหมด?")) return;
      state.brandLottoOverrides = {};
      saveStorage(STORAGE_KEYS.BRAND_LOTTO, {});
      renderBrandLottoZone();
      renderDashboardTab();
    });
    document.getElementById("reset-event-ticket-btn")?.addEventListener("click", () => {
      if (!confirm("รีเซ็ตสถานะตั๋วงานนี้กลับเป็น Watching ทั้งหมด?")) return;
      state.eventTicketOverrides = {};
      saveStorage(STORAGE_KEYS.EVENT_TICKET_PREFIX + state.currentEvent.id, {});
      renderPhase1TicketsAndMilestones();
      renderDashboardTab();
    });

    window.addEventListener("online", updateNetworkPill);
    window.addEventListener("offline", updateNetworkPill);
  }

  document.addEventListener("DOMContentLoaded", () => {
    updateNetworkPill();
    if ("serviceWorker" in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let swReloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || swReloading) return;
        swReloading = true;
        window.location.reload();
      });
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    initEvents();
    loadAllData();
  });
})();
