// UI for the gym app. State lives in localStorage on the phone.

const STORE_KEY = "gymapp.v1";
const app = document.getElementById("app");
const tabbar = document.getElementById("tabbar");
const title = document.getElementById("screen-title");

const GOALS = [
  ["muscle", "Build muscle"],
  ["strength", "Get stronger"],
  ["fatloss", "Lose fat"],
  ["general", "General fitness"],
];
const LEVEL_LABELS = [
  ["new", "New to the gym"],
  ["returning", "Getting back into it"],
  ["experienced", "Training regularly"],
];

let state = load();
let tab = "today";
let draft = null; // profile being edited during setup
let setupStep = 0;
let selectedDay = todayIndex(); // weekday shown under the week strip
const DAY_NAMES_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function emptyState() {
  return { profile: null, swaps: {}, history: [], weights: [], skips: [], active: null, restEnd: null };
}

function load() {
  try {
    return migrate({ ...emptyState(), ...JSON.parse(localStorage.getItem(STORE_KEY)) });
  } catch {
    return emptyState();
  }
}

// Older versions kept one day change in dayOverride; it now lives in dayPlans by date.
function migrate(s) {
  if (s.dayOverride) {
    s.dayPlans = { ...(s.dayPlans || {}), [s.dayOverride.date]: s.dayOverride.workoutId };
    delete s.dayOverride;
  }
  return s;
}

// A day's workout changed by hand: a workout id, null when the workout was removed, undefined when unchanged.
function dayChange(iso) {
  const dp = state.dayPlans || {};
  return iso in dp ? dp[iso] : undefined;
}

function setDayChange(iso, workoutId) {
  state.dayPlans = { ...(state.dayPlans || {}) };
  if (workoutId === undefined) delete state.dayPlans[iso];
  else state.dayPlans[iso] = workoutId;
  save();
}

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Monday = 0 ... Sunday = 6
function todayIndex() {
  return (new Date().getDay() + 6) % 7;
}

function program() {
  const p = buildProgram(state.profile);
  // A day's workout can be changed or removed by hand; the change only applies to that date.
  const monday = mondayOf(todayISO());
  for (const d of p.week) {
    const c = dayChange(addDays(monday, d.day));
    if (c === undefined) continue;
    d.workoutId = c;
    d.hike = false;
    d.changed = true;
  }
  for (const w of p.workouts) {
    for (const ex of w.exercises) {
      // A saved swap only applies while it still fits the slot (templates can change between versions).
      const swap = state.swaps[ex.key];
      if (swap && PATTERNS[ex.pattern].options.includes(swap)) ex.name = swap;
      applyName(ex);
    }
  }
  return p;
}

function render() {
  if (!state.profile || draft) {
    tabbar.hidden = true;
    renderSetup();
    return;
  }
  tabbar.hidden = false;
  for (const b of tabbar.querySelectorAll(".tab")) b.classList.toggle("active", b.dataset.tab === tab);
  if (tab === "today") state.active ? renderSession() : renderToday();
  if (tab === "program") renderProgram();
  if (tab === "progress") renderProgress();
  if (tab === "profile") renderProfile();
  updateRestBar();
  syncWakeLock();
  window.scrollTo(0, 0);
}

// ---------- Setup ----------

function startSetup(fromProfile) {
  draft = fromProfile
    ? { split: "auto", ...structuredClone(fromProfile) }
    : { name: "", age: "", heightCm: "", weightKg: "", goal: "muscle", level: "returning", split: "auto", trainDays: [0, 2, 4], sessionMin: 60, hikeDays: [6] };
  setupStep = 0;
  render();
}

function chips(name, options, selected, multi) {
  return `<div class="chips" data-chips="${name}" data-multi="${multi ? 1 : 0}">` +
    options.map(([v, label]) => {
      const on = multi ? selected.includes(v) : selected === v;
      return `<button type="button" class="chip" data-value="${v}" aria-pressed="${on}">${esc(label)}</button>`;
    }).join("") + `</div>`;
}

function renderSetup() {
  const d = draft;
  title.textContent = state.profile ? "Edit profile" : "Welcome";
  const bar = `<div class="steps">${[0, 1, 2].map(i => `<i class="${i <= setupStep ? "on" : ""}"></i>`).join("")}</div>`;
  const dayOpts = DAY_NAMES.map((n, i) => [i, n]);
  let body = "";

  if (setupStep === 0) {
    body = `
      <div class="card">
        <h2>About you</h2>
        <p class="muted small">Used to set up your program. It stays on this phone.</p>
        <label for="f-name">Name</label>
        <input id="f-name" value="${esc(d.name)}" autocomplete="given-name">
        <div class="row">
          <div><label for="f-age">Age</label><input id="f-age" type="number" inputmode="numeric" value="${esc(d.age)}"></div>
          <div><label for="f-h">Height (cm)</label><input id="f-h" type="text" inputmode="decimal" value="${esc(d.heightCm)}"></div>
        </div>
        <label for="f-w">Weight (kg)</label>
        <input id="f-w" type="text" inputmode="decimal" value="${esc(d.weightKg)}">
      </div>`;
  } else if (setupStep === 1) {
    body = `
      <div class="card">
        <h2>Your goal</h2>
        <label>Main goal</label>
        ${chips("goal", GOALS, d.goal)}
        <label>Experience</label>
        ${chips("level", LEVEL_LABELS, d.level)}
      </div>`;
  } else {
    body = `
      <div class="card">
        <h2>Your week</h2>
        <label>Split</label>
        ${chips("split", Object.entries(SPLITS), d.split)}
        <label>Gym days (${d.split === "ppl_fb" ? "pick 4" : "pick 2 to 5"})</label>
        ${chips("trainDays", dayOpts, d.trainDays, true)}
        <label>Time per session</label>
        ${chips("sessionMin", [[45, "45 min"], [60, "60 min"], [75, "75 min"]], d.sessionMin)}
        <label>Flexible days: hike, cardio or gym (optional)</label>
        ${chips("hikeDays", dayOpts, d.hikeDays, true)}
      </div>`;
  }

  const back = setupStep > 0 || state.profile
    ? `<button class="btn secondary" id="back">${setupStep === 0 ? "Cancel" : "Back"}</button>` : "";
  app.innerHTML = `${bar}${body}<p class="muted small" id="err"></p>
    <button class="btn" id="next">${setupStep === 2 ? "Build my program" : "Next"}</button>${back}`;

  app.querySelectorAll("[data-chips]").forEach(group => {
    group.addEventListener("click", e => {
      const b = e.target.closest(".chip");
      if (!b) return;
      const key = group.dataset.chips;
      const raw = b.dataset.value;
      const v = isNaN(raw) ? raw : Number(raw);
      if (group.dataset.multi === "1") {
        const set = new Set(d[key]);
        set.has(v) ? set.delete(v) : set.add(v);
        d[key] = [...set].sort((a, b) => a - b);
      } else {
        d[key] = v;
      }
      if (key === "split") {
        // Push, Pull, Legs, rest, Full body, flexible Saturday, rest Sunday.
        if (v === "ppl_fb") { d.trainDays = [0, 1, 2, 4]; d.hikeDays = [5]; }
        return render();
      }
      group.querySelectorAll(".chip").forEach(c => {
        const cv = isNaN(c.dataset.value) ? c.dataset.value : Number(c.dataset.value);
        c.setAttribute("aria-pressed", group.dataset.multi === "1" ? d[key].includes(cv) : d[key] === cv);
      });
    });
  });

  document.getElementById("next").onclick = () => {
    const err = document.getElementById("err");
    if (setupStep === 0) {
      d.name = document.getElementById("f-name").value.trim();
      d.age = Number(document.getElementById("f-age").value);
      d.heightCm = toNum(document.getElementById("f-h").value);
      d.weightKg = toNum(document.getElementById("f-w").value);
      if (!(d.age >= 13 && d.age <= 99)) return (err.textContent = "Enter an age between 13 and 99.");
      if (!(d.heightCm >= 120 && d.heightCm <= 230)) return (err.textContent = "Enter your height in cm, for example 180.");
      if (!(d.weightKg >= 35 && d.weightKg <= 250)) return (err.textContent = "Enter your weight in kg, for example 80.");
    }
    if (setupStep === 2) {
      if (d.trainDays.length < 2 || d.trainDays.length > 5) return (err.textContent = "Pick between 2 and 5 gym days.");
      if (d.split === "ppl_fb" && d.trainDays.length !== 4) return (err.textContent = "Push, Pull, Legs + Full body needs 4 gym days.");
      const changedPlan = state.profile && (state.profile.trainDays.length !== d.trainDays.length || state.profile.level !== d.level || state.profile.sessionMin !== d.sessionMin || (state.profile.split || "auto") !== d.split);
      if (changedPlan) state.swaps = {}; // workouts were rebuilt, so old swaps no longer line up
      state.profile = d;
      draft = null;
      tab = "program";
      save();
      render();
      return;
    }
    setupStep++;
    render();
  };
  const backBtn = document.getElementById("back");
  if (backBtn) backBtn.onclick = () => {
    if (setupStep === 0) { draft = null; } else { setupStep--; }
    render();
  };
}

// ---------- Tabs ----------

// The gym workout actually logged on a day of this week (up to today), or null.
// A changed workout only stays in the plan for its own day, so past days read it from history.
function doneWorkoutId(p, d) {
  if (d > todayIndex()) return null;
  const iso = addDays(mondayOf(todayISO()), d);
  const ids = new Set(p.workouts.map(w => w.id));
  const e = state.history.filter(x => x.date === iso && x.exercises.length && ids.has(x.workoutId)).pop();
  return e ? e.workoutId : null;
}

function weekStrip(p, selected) {
  const t = todayIndex();
  const byId = Object.fromEntries(p.workouts.map(w => [w.id, w]));
  // Days of this week that already have a workout or outdoor entry get a tick.
  const monday = mondayOf(todayISO());
  const did = new Set(state.history.map(e => e.date));
  return `<div class="week">` + p.week.map(d => {
    const w = byId[doneWorkoutId(p, d.day) || d.workoutId];
    const cls = ["day", w ? "train" : d.hike ? "hike" : "", d.day === selected ? "today" : "", did.has(addDays(monday, d.day)) ? "did" : ""].join(" ");
    const label = w ? w.name.replace("Full body", "FB").replace("Upper", "Up").replace("Lower", "Low") : d.hike ? "Flex" : "Rest";
    return `<button class="${cls}" data-day="${d.day}">${d.day === t ? "Today" : d.name}<b>${esc(label)}</b></button>`;
  }).join("") + `</div>`;
}

function fmtRest(s) {
  return s >= 120 ? s / 60 + " min" : s + " s";
}

// One line per exercise. The Program tab adds rest, role and a swap button.
function exRows(w, withSwap) {
  return `<div class="exlist">${w.exercises.map(ex => `
      <div class="exercise">
        <div>
          <div class="name">${esc(ex.name)}</div>
          ${withSwap ? `<div class="sub">Rest ${fmtRest(ex.rest)} · ${ex.main ? "main lift" : "accessory"}</div>` : ""}
        </div>
        <div class="right">
          <span class="dose">${ex.sets} × ${esc(ex.reps)}</span>
          ${withSwap ? `<button class="icon-btn swap" data-key="${ex.key}" data-pattern="${ex.pattern}" aria-label="Swap ${esc(ex.name)}">⇄</button>` : ""}
        </div>
      </div>`).join("")}</div>`;
}

function workoutCard(w, withSwap, startBtn, foot) {
  return `<div class="card hero">
      <h2>${esc(w.name)}</h2>
      <div class="meta">${w.exercises.length} exercises · about ${state.profile.sessionMin} min</div>
      ${startBtn || ""}
      ${exRows(w, withSwap)}
      ${foot || ""}
    </div>`;
}

// The plan for one weekday: its workout, or the flexible / rest day card.
function dayPlan(p, d, withSwap) {
  const t = todayIndex();
  const day = p.week[d];
  const byId = Object.fromEntries(p.workouts.map(w => [w.id, w]));
  const when = d === t ? `Today · ${DAY_NAMES_LONG[d]}` : DAY_NAMES_LONG[d];

  // On the Today tab each workout gets a start button; the Program tab is for planning and swaps.
  const start = (id, label) => withSwap ? "" : `<button class="btn" data-start="${id}">${label}</button>`;
  const isToday = !withSwap && d === t;
  const changed = day.changed ? " · changed" : "";

  // Earlier this week: show the workout that was done, even if it was changed on the day.
  const doneId = d < t && doneWorkoutId(p, d);
  if (doneId) {
    const e = state.history.filter(x => x.date === addDays(mondayOf(todayISO()), d) && x.workoutId === doneId && x.exercises.length).pop();
    return dayHead(when + (doneId !== day.workoutId ? " · changed" : ""), true) + (withSwap ? workoutCard(byId[doneId], true, "", "") : doneCard(e));
  }
  if (isToday) return todayPlan(p, day, when);

  if (day.workoutId) return dayHead(when + changed) + workoutCard(byId[day.workoutId], withSwap, start(day.workoutId, "Start workout"), "");
  if (day.hike) return dayHead(when + changed) + flexCard(withSwap) + dayHead("Optional gym") + workoutCard(optionalGym(p), withSwap, start(optionalGym(p).id, "Start gym session"), "");
  return dayHead(when + changed) + restCard(p, d, "");
}

// A finished workout as it was logged, including exercises added or removed during the session.
function doneCard(e) {
  return `<div class="card hero">
      <h2>${esc(e.name)}</h2>
      <div class="meta">${e.exercises.length} ${e.exercises.length === 1 ? "exercise" : "exercises"} · ${e.minutes} min</div>
      <div class="exlist">${e.exercises.map(ex => `
        <div class="exercise"><div class="name">${esc(ex.name)}</div><div class="right"><span class="dose">${ex.sets.length} ${ex.sets.length === 1 ? "set" : "sets"}</span></div></div>`).join("")}</div>
    </div>`;
}

function dayHead(text, done, skipped) {
  return `<div class="section"><span>${text}${done ? " · done ✓" : skipped ? " · skipped" : ""}</span></div>`;
}

// Optional gym session on a flexible day: the full-body workout, or the first one if there is none.
function optionalGym(p) {
  return p.workouts.find(w => w.focus === "full") || p.workouts[0];
}

function flexCard(withSwap) {
  return `<div class="card">
      <h2>Flexible day</h2>
      <p class="muted small">Pick what fits the chance and how you feel.</p>
      <div class="options">
        <div><b>Hike</b><div class="muted small">Bring water and eat some protein afterwards.</div></div>
        <div><b>Outdoor cardio</b><div class="muted small">30–60 min of easy running, cycling or brisk walking. You should still be able to talk.</div></div>
        <div><b>Gym</b><div class="muted small">The optional session below. Go lighter if you are tired from the week.</div></div>
      </div>
      ${withSwap ? "" : `<button class="btn secondary" id="flex-outdoor">Log hike or outdoor cardio</button>`}
    </div>`;
}

function restCard(p, d, extra) {
  const byId = Object.fromEntries(p.workouts.map(w => [w.id, w]));
  let next = null;
  for (let i = 1; i <= 7 && !next; i++) {
    const nd = p.week[(d + i) % 7];
    if (nd.workoutId) next = nd;
  }
  return `<div class="card">
      <h2>Rest day</h2>
      <p class="muted small">Recovery is when you get stronger. A walk is a good idea.</p>
      ${next ? `<p class="muted small">Next workout: ${esc(byId[next.workoutId].name)} on ${DAY_NAMES_LONG[next.day]}.</p>` : ""}
      ${extra}
    </div>`;
}

// Today on the Today tab: workouts done so far, then what is still planned, with ways to change, add or remove.
function todayPlan(p, day, when) {
  const t = todayIndex();
  const iso = todayISO();
  const byId = Object.fromEntries(p.workouts.map(w => [w.id, w]));
  const doneIds = [...new Set(state.history.filter(e => e.date === iso && e.exercises.length && byId[e.workoutId]).map(e => e.workoutId))];
  const changed = day.changed ? " · changed" : "";
  const doneEntries = state.history.filter(e => e.date === iso && e.exercises.length && byId[e.workoutId]);
  let html = doneEntries.map((e, i) => dayHead(i ? "Also today" : when, true) + doneCard(e)).join("");
  const addBtn = label => `<button class="btn secondary" id="add-workout">${label}</button>`;
  const back = day.changed ? `<button class="link" id="plan-reset">Back to the plan</button>` : "";

  if (day.workoutId && !doneIds.includes(day.workoutId)) {
    // Planned workout still to do. A logged skip reason replaces the Remove link.
    const skip = doneIds.length ? null : skipFor(iso);
    const second = skip
      ? `<button class="link" id="skip-today">Skipped: ${reasonOf(skip.reason)[1]} ${esc(reasonOf(skip.reason)[2])}</button>`
      : `<button class="link" id="remove-workout">Remove</button>`;
    const foot = `<div class="card-foot split"><button class="link" id="change-day">Change workout</button>${second}</div>`;
    return html + dayHead(doneIds.length ? "Next today" + changed : when + changed, false, !!skip) +
      workoutCard(byId[day.workoutId], false, `<button class="btn" data-start="${day.workoutId}">Start workout</button>`, foot);
  }
  if (doneIds.length) return html + addBtn("+ Add another workout");
  if (day.hike) {
    const opt = optionalGym(p);
    return dayHead(when) + flexCard(false) + dayHead("Optional gym") +
      workoutCard(opt, false, `<button class="btn" data-start="${opt.id}">Start gym session</button>`,
        `<div class="card-foot"><button class="link" id="change-day">Change workout</button></div>`);
  }
  return dayHead(when + (day.changed ? " · workout removed" : "")) + restCard(p, t, addBtn("+ Add a workout") + back);
}

function bindDayTaps() {
  app.querySelectorAll(".week .day").forEach(b => b.onclick = () => {
    selectedDay = Number(b.dataset.day);
    render();
  });
  app.querySelectorAll(".swap").forEach(b => b.onclick = () => openSwap(b.dataset.key, b.dataset.pattern));
  app.querySelectorAll("[data-start]").forEach(b => b.onclick = () => startWorkout(b.dataset.start));
  const fo = document.getElementById("flex-outdoor");
  if (fo) fo.onclick = () => openOutdoor();
  const ch = document.getElementById("change-day");
  if (ch) ch.onclick = () => openChangeDay("change");
  const aw = document.getElementById("add-workout");
  if (aw) aw.onclick = () => openChangeDay(program().week[todayIndex()].workoutId === null && !state.history.some(e => e.date === todayISO() && e.exercises.length) ? "rest" : "add");
  const rw = document.getElementById("remove-workout");
  if (rw) rw.onclick = openRemoveWorkout;
  const pr = document.getElementById("plan-reset");
  if (pr) pr.onclick = () => { setDayChange(todayISO(), undefined); render(); };
  const sk = document.getElementById("skip-today");
  if (sk) sk.onclick = () => openSkip(todayISO());
}

// Pick a workout for today. mode "change" replaces today's plan, "add" starts another workout after one is done.
function openChangeDay(mode) {
  const p = program();
  const day = p.week[todayIndex()];
  const current = mode === "add" ? null : day.workoutId;
  const opt = w => `<button class="option" data-w="${w.id}">${esc(w.name)}${w.id === current ? " ✓" : ""}</button>`;
  const intro = mode === "add" ? "Starts right away. Your plan for the week stays the same."
    : mode === "rest" ? "Adds a workout to today only. The rest of your week stays as planned."
    : "Only today changes. The rest of your week stays as planned.";
  openSheet(`
    <h3>${mode === "change" ? "Today's workout" : "Add a workout"}</h3>
    <p class="muted small">${intro}</p>
    ${p.workouts.filter(w => !w.extra).map(opt).join("")}
    <div class="eyebrow">Extra workouts</div>
    ${p.workouts.filter(w => w.extra).map(opt).join("")}
    ${mode === "change" && day.changed ? `<button class="option" data-reset>Back to the plan</button>` : ""}
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    wrap.querySelector(".sheet").addEventListener("click", e => {
      const o = e.target.closest(".option");
      if (!o) return;
      wrap.remove();
      if (mode === "add") return startWorkout(o.dataset.w);
      setDayChange(todayISO(), o.hasAttribute("data-reset") ? undefined : o.dataset.w);
      render();
    });
  });
}

// Remove today's workout: either a plan change (rest day, not missed) or a skip with a reason.
function openRemoveWorkout() {
  const p = program();
  const w = p.workouts.find(x => x.id === p.week[todayIndex()].workoutId);
  openSheet(`
    <h3>Remove ${esc(w.name)} from today?</h3>
    <button class="option" id="rm-rest"><b>Make today a rest day</b><div class="muted small">A change of plan. It does not count as a missed day.</div></button>
    <button class="option" id="rm-skip"><b>I'm skipping it</b><div class="muted small">Log why. It counts as missed and shows in the monthly rundown.</div></button>
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    wrap.querySelector("#rm-rest").onclick = () => {
      wrap.remove();
      setSkip(todayISO(), null);
      setDayChange(todayISO(), null);
      render();
    };
    wrap.querySelector("#rm-skip").onclick = () => {
      wrap.remove();
      openSkip(todayISO());
    };
  });
}

function statsCard() {
  const pr = state.profile;
  const s = bodyStats(pr);
  const hours = Math.round(pr.trainDays.length * pr.sessionMin / 6) / 10;
  return `<div class="section"><span>Your numbers</span></div>
    <div class="card">
      <div class="stats">
        <div class="stat"><b>${s.bmi}</b><span>BMI · ${s.bmiLabel}</span></div>
        <div class="stat"><b>${s.protein} g</b><span>protein a day</span></div>
        <div class="stat"><b>${pr.trainDays.length}× · ${hours} h</b><span>gym a week</span></div>
        <div class="stat"><b>7–9 h</b><span>sleep a night</span></div>
      </div>
      <p class="muted small">Protein: 1.6 g per kg of body weight (${pr.weightKg} kg), for example about ${Math.round(s.protein / 4)} g in each of 4 meals. BMI does not account for muscle, so treat it as a rough guide. Sleep is when muscles recover.</p>
    </div>`;
}

// Level, streak and quest count in one small card; tap for the full list in Progress.
function questMini(g) {
  const done = g.quests.filter(q => q.done).length;
  return `<button class="card quest-mini" id="quest-card">
      <div class="top"><b>Level ${g.level} · ${esc(g.title)}</b><span class="streak">${g.streak ? `🔥 ${g.streak} ${g.streak === 1 ? "week" : "weeks"}` : ""}</span></div>
      <div class="xpbar"><i style="width:${Math.round((g.into / g.span) * 100)}%"></i></div>
      <div class="foot"><span>${g.into} / ${g.span} XP to level ${g.level + 1}</span><span>Quests ${done} of ${g.quests.length} ›</span></div>
    </button>`;
}

function renderToday() {
  const p = program();
  const t = todayIndex();
  title.textContent = state.profile.name ? `Hi, ${state.profile.name}` : "Today";
  const back = selectedDay !== t ? `<button id="to-today">Back to today</button>` : "";
  app.innerHTML = `${recapNudge()}${insightNudge()}${missedNudge()}${backupNudge()}${questMini(game())}
    <div class="section"><span>This week</span>${back}</div>
    ${weekStrip(p, selectedDay)}
    ${dayPlan(p, selectedDay, false)}`;
  bindDayTaps();
  bindTodayMonthCards();
  bindInsightNudge();
  document.getElementById("quest-card").onclick = () => { tab = "progress"; progressView = "overview"; render(); };
  const nb = document.getElementById("nudge-backup");
  if (nb) nb.onclick = exportData;
  const b = document.getElementById("to-today");
  if (b) b.onclick = () => { selectedDay = t; render(); };
}

function renderProgram() {
  const p = program();
  const goal = GOALS.find(g => g[0] === state.profile.goal)[1];
  title.textContent = "Program";
  app.innerHTML = `
    <div class="card">
      <h2>${esc(goal)}</h2>
      <div class="muted small">${p.workouts.filter(w => !w.extra).length} gym days a week · tap a day to see its plan</div>
      <div class="week-wrap">${weekStrip(p, selectedDay)}</div>
    </div>
    ${refreshCard(p)}
    ${dayPlan(p, selectedDay, true)}
    <div class="section"><span>Extra workouts</span></div>
    ${p.workouts.filter(w => w.extra).map(w => `
      <details class="card">
        <summary><h3>${esc(w.name)}</h3><span class="muted">${w.exercises.length} exercises</span></summary>
        ${exRows(w, true)}
        <button class="btn secondary" data-today="${w.id}">Do ${esc(w.name)} today</button>
      </details>`).join("")}
    <p class="muted small" style="margin: -4px 16px 0">Not part of your week. Do one on a flexible day or instead of today's workout.</p>
    <div class="section"><span>Guide</span></div>
    <details class="card">
      <summary><h3>Training tips</h3><span class="muted">${p.notes.length}</span></summary>
      ${p.notes.map(n => `<p class="note">${esc(n)}</p>`).join("")}
    </details>`;
  bindDayTaps();
  app.querySelectorAll("[data-refresh]").forEach(b => b.onclick = () => {
    state.swaps[b.dataset.refresh] = b.dataset.alt;
    save();
    render();
  });
  app.querySelectorAll("[data-today]").forEach(b => b.onclick = () => {
    setDayChange(todayISO(), b.dataset.today);
    selectedDay = todayIndex();
    tab = "today";
    save();
    render();
  });
}

function openSwap(key, pattern) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-backdrop";
  wrap.innerHTML = `<div class="sheet">
    <h3>Swap exercise</h3>
    <p class="muted small">Pick a machine or variation that is free at your gym, or one that feels better.</p>
    ${PATTERNS[pattern].options.map(o => `<button class="option" data-name="${esc(o)}">${esc(o)}</button>`).join("")}
    <button class="btn secondary" data-close>Cancel</button>
  </div>`;
  wrap.addEventListener("click", e => {
    if (e.target === wrap || e.target.hasAttribute("data-close")) return wrap.remove();
    const o = e.target.closest(".option");
    if (!o) return;
    state.swaps[key] = o.dataset.name;
    save();
    wrap.remove();
    render();
  });
  document.body.appendChild(wrap);
}

function renderProfile() {
  const pr = state.profile;
  const goal = GOALS.find(g => g[0] === pr.goal)[1];
  const level = LEVEL_LABELS.find(l => l[0] === pr.level)[1];
  title.textContent = "Profile";
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${esc(v)}</span></div>`;
  app.innerHTML = `
    <div class="section"><span>${esc(pr.name || "You")}</span><button id="edit">Edit</button></div>
    <div class="card">
      ${kv("Age", `${pr.age} years`)}
      ${kv("Height · weight", `${pr.heightCm} cm · ${pr.weightKg} kg`)}
      ${kv("Goal", goal)}
      ${kv("Experience", level)}
      ${kv("Gym days", `${pr.trainDays.map(d => DAY_NAMES[d]).join(", ")} · ${pr.sessionMin} min`)}
      ${kv("Split", SPLITS[pr.split || "auto"])}
      ${kv("Flexible days", pr.hikeDays.length ? pr.hikeDays.map(d => DAY_NAMES[d]).join(", ") : "none")}
    </div>
    ${statsCard()}
    <div class="section"><span>Backup</span></div>
    <div class="card">
      <p class="muted small">Your data lives only on this phone. If you delete the app from the home screen or clear Safari data, it is gone. Save a backup to Files or iCloud Drive once a week.</p>
      ${kv("Last backup", state.lastBackup ? fmtDate(state.lastBackup) : "never")}
      ${kv("Saved data", `${state.history.length} workouts, ${state.weights.length} weigh-ins`)}
      ${kv("Storage", storageProtected ? "protected from clean-up" : "not protected, keep backups")}
      <div class="btn-row" style="margin-top: 10px">
        <button class="btn" id="export">Save backup</button>
        <button class="btn secondary" id="import">Restore</button>
      </div>
      <input type="file" id="file" accept="application/json,.json" hidden>
    </div>
    <button class="btn danger" id="reset">Delete all data</button>`;

  document.getElementById("edit").onclick = () => startSetup(pr);
  document.getElementById("export").onclick = exportData;
  document.getElementById("import").onclick = () => document.getElementById("file").click();
  document.getElementById("file").onchange = importData;
  document.getElementById("reset").onclick = () => {
    if (!confirm("Delete your profile and all data on this phone?")) return;
    state = emptyState();
    save();
    startSetup(null);
  };
}

async function exportData() {
  const name = `gym-backup-${todayISO()}.json`;
  // Stamp the date into the file itself, so a restore can say how old it is.
  const file = new File([JSON.stringify({ ...state, active: null, lastBackup: todayISO() }, null, 2)], name, { type: "application/json" });
  // iOS: the share sheet lets you save to Files or send it to yourself.
  let shared = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Gym backup" });
      shared = true;
    } catch (err) {
      if (err.name === "AbortError") return; // closed the share sheet without saving
    }
  }
  if (!shared) {
    // No share sheet, or it failed: download the file instead.
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      return alert("The backup could not be saved. Try again.");
    }
  }
  state.lastBackup = todayISO();
  save();
  render();
}

// Nudge on the Today tab when there is training data and no backup in the last 7 days.
function backupNudge() {
  if (!state.history.length) return "";
  const days = state.lastBackup ? (Date.now() - new Date(state.lastBackup + "T12:00:00")) / 86400000 : Infinity;
  if (days < 7) return "";
  return `<div class="card nudge">
      <b>Back up your training</b>
      <p class="muted small">${state.lastBackup ? `Last backup was ${Math.floor(days)} days ago.` : "You have no backup yet."} Your ${state.history.length === 1 ? "workout lives" : `${state.history.length} workouts live`} only on this phone.</p>
      <button class="btn secondary" id="nudge-backup">Save backup now</button>
    </div>`;
}

function importData(e) {
  const f = e.target.files[0];
  if (!f) return;
  f.text().then(txt => {
    try {
      const data = JSON.parse(txt);
      if (!data.profile) throw new Error("no profile");
      const n = (data.history || []).length;
      if (!confirm(`Restore this backup with ${n} ${n === 1 ? "workout" : "workouts"}${data.lastBackup ? ` from ${fmtDate(data.lastBackup)}` : ""}? It replaces what is on this phone now.`)) return;
      state = migrate({ ...emptyState(), ...data });
      save();
      tab = "today";
      render();
    } catch {
      alert("That file is not a gym backup.");
    }
  });
}

tabbar.addEventListener("click", e => {
  const b = e.target.closest(".tab");
  if (!b) return;
  tab = b.dataset.tab;
  selectedDay = todayIndex();
  render();
});

// Ask the browser not to clear this app's data when the phone runs low on space.
let storageProtected = false;
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persisted()
    .then(done => done || navigator.storage.persist())
    .then(ok => { storageProtected = ok; })
    .catch(() => {});
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js");
}

if (state.profile) render(); else startSetup(null);
