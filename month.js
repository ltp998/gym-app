// Missed-day reasons and the monthly rundown (Progress > Month).
// Uses the globals from app.js and session.js (state, save, render, app, esc, program, game, ...).

const SKIP_REASONS = [
  ["sick", "🤒", "Sick"],
  ["injury", "🩹", "Pain or injury"],
  ["tired", "😴", "Tired"],
  ["work", "💼", "Work or school"],
  ["time", "⏰", "No time"],
  ["travel", "✈️", "Travel"],
  ["social", "🎉", "Plans with others"],
  ["motivation", "😶", "No motivation"],
  ["moved", "🔁", "Doing it another day"],
  ["other", "✏️", "Other"],
];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

let monthCursor = null; // "YYYY-MM" shown in Progress > Month
let missedNudgeHidden = false; // "Later" on the Today card, until the app is reopened

function reasonOf(id) {
  return SKIP_REASONS.find(r => r[0] === id) || ["", "·", "No reason given"];
}

function skipFor(date) {
  return (state.skips || []).find(s => s.date === date) || null;
}

function setSkip(date, reason, note) {
  state.skips = (state.skips || []).filter(s => s.date !== date);
  if (reason !== null) state.skips.push({ date, reason, note: note || "" });
  state.skips.sort((a, b) => a.date.localeCompare(b.date));
  save();
}

// Days before the first logged workout (or before this feature arrived) never count as missed.
function trackSince() {
  if (!state.trackSince) {
    state.trackSince = state.history.length ? state.history[0].date : todayISO();
    save();
  }
  const first = state.history.length ? state.history[0].date : state.trackSince;
  return first < state.trackSince ? first : state.trackSince;
}

function monthKey(iso) {
  return iso.slice(0, 7);
}

function shiftMonth(key, n) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key) {
  const [y, m] = key.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function weekdayOf(iso) {
  return (new Date(iso + "T12:00:00").getDay() + 6) % 7;
}

// The planned workout id for a date, after any change made by hand for that date.
function plannedOn(iso, base, today) {
  if (iso === todayISO()) return today.week[todayIndex()].workoutId;
  const c = dayChange(iso);
  return c !== undefined ? c : base.week[weekdayOf(iso)].workoutId;
}

// Status of every day from `from` to `to`, plus the data the month view needs.
function dayStatuses(from, to) {
  const base = buildProgram(state.profile);
  const today = program();
  const names = Object.fromEntries(today.workouts.map(w => [w.id, w.name]));
  const since = trackSince();
  const now = todayISO();
  const byDate = {};
  state.history.forEach((e, i) => (byDate[e.date] = byDate[e.date] || []).push({ e, i }));

  // A missed day counts as moved when that week still got all its planned gym workouts.
  const weekOk = {};
  const weekDone = monday => {
    if (monday in weekOk) return weekOk[monday];
    let planned = 0, done = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      if (d >= since && plannedOn(d, base, today)) planned++;
      done += (byDate[d] || []).filter(x => !x.e.outdoor).length;
    }
    return (weekOk[monday] = planned > 0 && done >= planned);
  };

  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const entries = byDate[d] || [];
    const gym = entries.filter(x => !x.e.outdoor);
    const outdoor = entries.filter(x => x.e.outdoor);
    const plan = d >= since ? plannedOn(d, base, today) : null;
    const skip = skipFor(d);
    let status = "rest";
    if (gym.length) status = "gym";
    else if (outdoor.length) status = "outdoor";
    else if (d > now) status = plan ? "planned" : "rest";
    else if (plan || skip) {
      if (d === now && !skip) status = "planned"; // today is not over yet
      else if (skip && skip.reason === "moved") status = "moved";
      else if (!skip && weekDone(mondayOf(d))) status = "moved";
      else status = "missed";
    }
    days.push({ date: d, status, plan, planName: plan ? names[plan] : null, skip, entries, gym, outdoor });
  }
  return days;
}

// Planned gym days in the last 7 days (not today) with no workout and no reason yet.
function unexplainedMissed() {
  const now = todayISO();
  return dayStatuses(addDays(now, -7), addDays(now, -1)).filter(d => d.status === "missed" && !d.skip).reverse();
}

// ---------- Logging a reason ----------

function openSkip(date, onDone) {
  const cur = skipFor(date);
  const pick = { reason: cur ? cur.reason : "" };
  const planned = dayStatuses(date, date)[0];
  openSheet(`
    <h3>${date === todayISO() ? "Not going today?" : `Missed ${planned.planName ? esc(planned.planName) : "workout"} · ${fmtDate(date)}`}</h3>
    <p class="muted small">Log why. The monthly rundown shows what gets in the way most often.</p>
    <div class="chips" data-chips="reason">
      ${SKIP_REASONS.map(([id, icon, label]) => `<button type="button" class="chip" data-value="${id}" aria-pressed="${pick.reason === id}">${icon} ${esc(label)}</button>`).join("")}
    </div>
    <label for="skip-note">Note (optional)</label>
    <input id="skip-note" maxlength="80" value="${esc(cur ? cur.note : "")}" placeholder="For example: exam week">
    <p class="muted small" id="skip-err"></p>
    <button class="btn" id="skip-save">Save</button>
    ${cur ? `<button class="btn danger" id="skip-del">Remove reason</button>` : ""}
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    bindChipGroup(wrap, "reason", v => (pick.reason = v));
    wrap.querySelector("#skip-save").onclick = () => {
      if (!pick.reason) return (wrap.querySelector("#skip-err").textContent = "Pick a reason.");
      setSkip(date, pick.reason, wrap.querySelector("#skip-note").value.trim());
      wrap.remove();
      onDone ? onDone() : render();
    };
    const del = wrap.querySelector("#skip-del");
    if (del) del.onclick = () => {
      setSkip(date, null);
      wrap.remove();
      onDone ? onDone() : render();
    };
  });
}

// ---------- Today tab cards ----------

function missedNudge() {
  if (missedNudgeHidden) return "";
  const list = unexplainedMissed();
  if (!list.length) return "";
  const d = list[0];
  return `<div class="card nudge" id="missed-card">
      <b>Missed ${esc(d.planName)} on ${fmtDate(d.date)}</b>
      <p class="muted small">Log why, so the monthly rundown can show what gets in the way.${list.length > 1 ? ` ${list.length} days this week have no reason yet.` : ""}</p>
      <div class="btn-row" style="margin-top: 10px">
        <button class="btn" id="missed-log" data-date="${d.date}">Log why</button>
        <button class="btn secondary" id="missed-later">Later</button>
      </div>
    </div>`;
}

// First week of a month: point to last month's rundown until it is opened.
function recapNudge() {
  const now = todayISO();
  const prev = shiftMonth(monthKey(now), -1);
  if (Number(now.slice(8)) > 7 || state.recapSeen === prev) return "";
  if (`${prev}-31` < trackSince()) return "";
  const days = dayStatuses(`${prev}-01`, addDays(`${monthKey(now)}-01`, -1));
  const gym = days.filter(d => d.status === "gym").length;
  return `<button class="card quest-mini recap" id="recap-card">
      <div class="top"><b>📅 Your ${MONTH_NAMES[Number(prev.slice(5)) - 1]} rundown</b><span>›</span></div>
      <div class="muted small">${gym} gym ${gym === 1 ? "day" : "days"} · calendar, records and missed days</div>
    </button>`;
}

function bindTodayMonthCards() {
  const log = document.getElementById("missed-log");
  if (log) log.onclick = () => openSkip(log.dataset.date);
  const later = document.getElementById("missed-later");
  if (later) later.onclick = () => { missedNudgeHidden = true; render(); };
  const rc = document.getElementById("recap-card");
  if (rc) rc.onclick = () => {
    const prev = shiftMonth(monthKey(todayISO()), -1);
    state.recapSeen = prev;
    save();
    monthCursor = prev;
    tab = "progress";
    progressView = "month";
    render();
  };
}

// ---------- Progress > Month ----------

function monthStats(key) {
  const first = `${key}-01`;
  const last = addDays(`${shiftMonth(key, 1)}-01`, -1);
  const days = dayStatuses(first, last);
  const inMonth = state.history.filter(e => monthKey(e.date) === key);
  const gymE = inMonth.filter(e => !e.outdoor);
  const outE = inMonth.filter(e => e.outdoor);
  const now = todayISO();
  const plannedSoFar = days.filter(d => d.plan && d.date <= now && (d.date < now || d.gym.length || d.skip)).length;
  const missed = days.filter(d => d.status === "missed");
  const sets = gymE.reduce((n, e) => n + e.exercises.reduce((m, x) => m + x.sets.length, 0), 0);
  const volume = gymE.reduce((n, e) => n + sessionVolume(e), 0);
  const minutes = inMonth.reduce((n, e) => n + (e.minutes || 0), 0);
  const cardio = gymE.reduce((n, e) => n + (e.cardio ? e.cardio.min : 0), 0);
  const km = Math.round(outE.reduce((n, e) => n + (e.outdoor.km || 0), 0) * 10) / 10;
  const climb = outE.reduce((n, e) => n + (e.outdoor.elev || 0), 0);
  // XP and records earned inside the month: game state at month end minus the day before it started.
  const upTo = date => gamify(state.history.filter(e => e.date <= date), state.weights.filter(w => w.date <= date), state.profile, date, (state.skips || []).filter(k => k.date <= date));
  const end = upTo(last < now ? last : now), start = upTo(addDays(first, -1));
  const prs = end.prList.filter(p => monthKey(p.date) === key);
  const rated = gymE.filter(e => e.feel && e.feel.effort);
  const effort = rated.length ? rated.reduce((n, e) => n + e.feel.effort, 0) / rated.length : 0;
  return { key, days, gym: gymE.length, outdoor: outE.length, plannedSoFar, missed, sets, volume, minutes, cardio, km, climb, xp: Math.max(0, end.xp - start.xp), prs, effort, rated: rated.length };
}

// Patterns over the last 3 months: the weekday missed most and the most common reason.
function missInsights(cur) {
  const now = todayISO();
  const days = dayStatuses(addDays(now, -90), addDays(now, -1)).filter(d => d.plan);
  const tips = [];
  const byDay = {};
  for (const d of days) {
    const w = weekdayOf(d.date);
    byDay[w] = byDay[w] || { planned: 0, missed: 0, name: d.planName };
    byDay[w].planned++;
    if (d.status === "missed") byDay[w].missed++;
  }
  const worst = Object.entries(byDay).sort((a, b) => b[1].missed - a[1].missed)[0];
  if (worst && worst[1].missed >= 2 && worst[1].missed / worst[1].planned >= 0.4) {
    tips.push(`You miss ${DAY_NAMES_LONG[worst[0]]}s most often (${worst[1].missed} of ${worst[1].planned} in 3 months). If that day keeps clashing with something, move ${esc(worst[1].name)} to a flexible day in Profile > Edit, or do a short version that day.`);
  }
  const counts = {};
  for (const d of days) if (d.skip && d.skip.reason && d.status === "missed") counts[d.skip.reason] = (counts[d.skip.reason] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const advice = {
    sick: "Missing gym while sick is the right call. Start back one step lighter.",
    injury: "If the same pain keeps returning, get it checked and swap the exercise that hurts.",
    tired: "Tiredness is the top reason. Sleep of 7–9 h does more than any program change; on low days do a light day instead of skipping.",
    work: "Busy days are the top reason. On those days do only the first 2–3 main lifts: 30 minutes keeps the habit and most of the progress.",
    time: "Lack of time is the top reason. On those days do only the first 2–3 main lifts: 30 minutes keeps the habit and most of the progress.",
    travel: "On trips, a hotel gym or 20 minutes of push-ups, squats and lunges keeps the rhythm.",
    social: "Plans with others are the top reason. Move that workout to another day of the same week rather than dropping it.",
    motivation: "Low motivation is the top reason. Set the goal to just showing up and doing the first exercise; most days the rest follows.",
  };
  if (top && top[1] >= 2 && advice[top[0]]) tips.push(advice[top[0]]);
  if (!tips.length && cur.plannedSoFar && cur.gym >= cur.plannedSoFar) tips.push("Every planned gym day done this month. Keep it up.");
  return tips;
}

function monthView() {
  const now = todayISO();
  if (!monthCursor) monthCursor = monthKey(now);
  const key = monthCursor;
  const s = monthStats(key);
  const p = monthStats(shiftMonth(key, -1));
  const canNext = key < monthKey(now);
  const canPrev = `${shiftMonth(key, -1)}-31` >= trackSince();

  // Calendar grid, Monday first.
  const lead = weekdayOf(`${key}-01`);
  const cell = d => {
    const n = Number(d.date.slice(8));
    const mark = d.status === "missed" ? `<i>${d.skip && d.skip.reason ? reasonOf(d.skip.reason)[1] : "?"}</i>`
      : d.status === "gym" && d.outdoor.length ? `<i>⛰️</i>` : "";
    return `<button class="cal-day ${d.status}${d.date === now ? " today" : ""}" data-cal="${d.date}">${n}${mark}</button>`;
  };
  const grid = `<div class="cal">${DAY_NAMES.map(n => `<span class="cal-head">${n.slice(0, 2)}</span>`).join("")}${"<span></span>".repeat(lead)}${s.days.map(cell).join("")}</div>`;

  const pct = s.plannedSoFar ? Math.min(100, Math.round((s.gym / s.plannedSoFar) * 100)) : 0;
  const diff = s.gym - p.gym;
  const compare = p.gym || p.outdoor
    ? `${diff === 0 ? "Same number of gym workouts as" : `${Math.abs(diff)} ${diff > 0 ? "more" : "fewer"} gym ${Math.abs(diff) === 1 ? "workout" : "workouts"} than`} ${MONTH_NAMES[Number(p.key.slice(5)) - 1]}${p.volume ? ` · volume ${s.volume >= p.volume ? "+" : "−"}${Math.abs(Math.round(((s.volume - p.volume) / p.volume) * 100))} %` : ""}.`
    : "";

  // Missed days grouped by reason.
  const reasons = {};
  for (const d of s.missed) {
    const r = d.skip ? d.skip.reason : "?";
    reasons[r] = (reasons[r] || 0) + 1;
  }
  const reasonRows = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => {
    const [, icon, label] = r === "?" ? ["", "❔", "No reason yet"] : reasonOf(r);
    return `<div class="reason-row"><span>${icon} ${esc(label)}</span><span class="reason-bar"><i style="width:${Math.round((n / s.missed.length) * 100)}%"></i></span><b>${n}</b></div>`;
  }).join("");
  const tips = key === monthKey(now) || key === shiftMonth(monthKey(now), -1) ? missInsights(s) : [];
  const hours = Math.round(s.minutes / 6) / 10;

  return `
    <div class="month-nav">
      <button id="m-prev" ${canPrev ? "" : "disabled"} aria-label="Previous month">‹</button>
      <b>${monthLabel(key)}</b>
      <button id="m-next" ${canNext ? "" : "disabled"} aria-label="Next month">›</button>
    </div>
    <div class="card">
      ${grid}
      <div class="cal-legend muted"><span class="gym">Gym</span><span class="outdoor">Outdoor</span><span class="missed">Missed</span><span class="moved">Moved</span><span class="planned">Planned</span></div>
      <p class="muted small" style="margin-top: 8px">Tap a day to see it or log why you missed it.</p>
    </div>
    <div class="card">
      <h3>${key === monthKey(now) ? "So far this month" : "Rundown"}</h3>
      <div class="stats">
        <div class="stat"><b>${s.gym}${s.plannedSoFar ? ` / ${s.plannedSoFar}` : ""}</b><span>gym workouts${s.plannedSoFar ? ` · ${pct} % of plan` : ""}</span></div>
        <div class="stat"><b>${hours} h</b><span>trained in total</span></div>
        <div class="stat"><b>${s.sets}</b><span>sets · ${(s.volume / 1000).toFixed(1)} t lifted</span></div>
        <div class="stat"><b>+${s.xp}</b><span>XP earned</span></div>
        ${s.outdoor || s.cardio ? `<div class="stat"><b>${s.outdoor ? `${s.km} km` : `${s.cardio} min`}</b><span>${s.outdoor ? `outdoors · ${s.climb} m up` : "gym cardio"}</span></div>` : ""}
        <div class="stat"><b>${s.prs.length}</b><span>${s.prs.length === 1 ? "record" : "records"}</span></div>
      </div>
      ${compare ? `<p class="muted small">${compare}</p>` : ""}
      ${s.rated ? `<p class="muted small">Average effort: ${EFFORT[Math.round(s.effort)].toLowerCase()} (${s.rated} rated).</p>` : ""}
      ${s.prs.length ? `<h3 class="sub">Records</h3>` + s.prs.slice(-5).reverse().map(r => `<div class="muted small">📈 ${fmtDate(r.date)} · ${fmtRecord(r)}</div>`).join("") : ""}
    </div>
    ${s.missed.length ? `<div class="card">
      <h3>Missed · ${s.missed.length} ${s.missed.length === 1 ? "day" : "days"}</h3>
      ${reasonRows}
    </div>` : ""}
    ${tips.length ? `<div class="card">${tips.map(t => `<p class="tip small">${t}</p>`).join("")}</div>` : ""}`;
}

function bindMonthView() {
  const prev = document.getElementById("m-prev");
  if (prev) prev.onclick = () => { monthCursor = shiftMonth(monthCursor, -1); render(); };
  const next = document.getElementById("m-next");
  if (next) next.onclick = () => { monthCursor = shiftMonth(monthCursor, 1); render(); };
  app.querySelectorAll("[data-cal]").forEach(b => b.onclick = () => openCalDay(b.dataset.cal));
}

// One day from the calendar: what was done, or the reason it was missed.
function openCalDay(date) {
  const d = dayStatuses(date, date)[0];
  const now = todayISO();
  const keepScroll = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };
  if (d.entries.length) {
    const wrap = openSheet(`
      <h3>${fmtDate(date)}</h3>
      ${d.entries.map(({ e, i }) => `<button class="lift entry" data-entry="${i}"><div><div class="name">${esc(e.name)}</div><div class="muted small">${entrySummary(e)}</div></div><span class="muted">›</span></button>`).join("")}
      <button class="btn secondary" data-close>Close</button>`, () => {});
    wrap.querySelectorAll("[data-entry]").forEach(b => b.onclick = () => { wrap.remove(); openEntryEditor(Number(b.dataset.entry)); });
    return;
  }
  if (date > now) {
    openSheet(`<h3>${fmtDate(date)}</h3><p class="muted small">${d.planName ? `Planned: ${esc(d.planName)}.` : "Rest or flexible day."}</p><button class="btn secondary" data-close>Close</button>`, () => {});
    return;
  }
  if (d.plan || d.skip) {
    const wrap = openSheet(`
      <h3>${fmtDate(date)}</h3>
      <p class="muted small">${d.planName ? `Planned: ${esc(d.planName)}. ` : ""}${d.status === "moved" && !d.skip ? "You still did all your gym workouts that week, so it counts as moved." : d.skip ? `Reason: ${reasonOf(d.skip.reason)[1]} ${esc(reasonOf(d.skip.reason)[2])}${d.skip.note ? ` · ${esc(d.skip.note)}` : ""}` : "No workout logged."}</p>
      <button class="btn" id="cal-reason">${d.skip ? "Change reason" : "Log why I missed it"}</button>
      <button class="btn secondary" id="cal-past">I did train: add the workout</button>
      <button class="btn secondary" data-close>Close</button>`, () => {});
    wrap.querySelector("#cal-reason").onclick = () => { wrap.remove(); openSkip(date, keepScroll); };
    wrap.querySelector("#cal-past").onclick = () => { wrap.remove(); openAddPast(date); };
    return;
  }
  openSheet(`<h3>${fmtDate(date)}</h3><p class="muted small">Rest or flexible day. Nothing logged.</p><button class="btn secondary" data-close>Close</button>`, () => {});
}
