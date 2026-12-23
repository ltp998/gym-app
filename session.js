// Workout logging, rest timer and the Progress tab.
// Uses the globals from app.js (state, save, render, app, title, esc, program).

let restTicker = null;
let openDone = new Set(); // finished exercises opened again by hand (screen only, not saved)
let progressView = "overview"; // Progress tab segment
const CARDIO_TYPES = ["Treadmill", "Bike", "Stairs", "Rowing", "Elliptical", "Other"];
let audioCtx = null;

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isoOf(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso) {
  const d = new Date(iso + "T12:00:00");
  return `${DAY_NAMES[(d.getDay() + 6) % 7]} ${d.getDate()}. ${d.getMonth() + 1}.`;
}

function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

// ---------- Start / finish ----------

// `date` is set when adding a past workout after the fact.
function startWorkout(workoutId, date) {
  const w = program().workouts.find(x => x.id === workoutId);
  const history = date ? state.history.filter(e => e.date < date) : state.history;
  state.active = {
    workoutId: w.id,
    name: w.name,
    started: Date.now(),
    date: date || null,
    exercises: w.exercises.map(ex => sessionExercise(ex, history, date)),
  };
  state.restEnd = null;
  openDone = new Set();
  save();
  render();
}

// Minutes since the start. Over 3 hours means Finish was forgotten, so use the planned length instead.
// One exercise of a session, with its weight suggestion and empty sets.
function sessionExercise(ex, history, date) {
  const sug = suggestion(ex, history);
  if (!date && needsRefresh(performances(progressHistory(history), ex.name))) sug.text += " No progress in 6 sessions: consider a swap in the Program tab.";
  const big = !date && outgrown(ex.name, history);
  if (big) sug.text += ` You are near the heaviest dumbbells: consider ${big.alt} (swap in the Program tab).`;
  return {
    ...ex,
    tip: sug.text,
    planKg: sug.kg ?? "",
    last: sug.last ? sug.last.sets.map(s => s.kg ? `${s.kg}×${s.reps}` : `${s.reps}`).join(", ") : "",
    log: Array.from({ length: ex.sets }, () => ({ kg: sug.kg ?? "", reps: "", done: false })),
  };
}

function sessionMinutes(started) {
  const min = Math.max(1, Math.round((Date.now() - started) / 60000));
  return min > 180 ? state.profile.sessionMin : min;
}

// "30 kg × 10", "× 12" for bodyweight, "20 kg help × 8" for assisted machines.
function fmtSet(name, s) {
  if (isAssisted(name)) return `${s.kg || 0} kg help × ${s.reps}`;
  return s.kg ? `${s.kg} kg × ${s.reps}` : `× ${s.reps}`;
}

function fmtRecord(p) {
  return p.type === "reps" || isAssisted(p.name) ? `${esc(p.name)} ${fmtSet(p.name, p)}` : `${esc(p.name)} ${p.kg} kg`;
}

function game() {
  return gamify(state.history, state.weights, state.profile, todayISO(), state.skips);
}

function finishWorkout() {
  const a = state.active;
  const before = game();
  const entry = {
    // The day it started, so a workout finished after midnight keeps its real date.
    date: a.date || isoOf(a.started),
    workoutId: a.workoutId,
    name: a.name,
    minutes: a.date ? state.profile.sessionMin : sessionMinutes(a.started),
    exercises: a.exercises.map(ex => ({
      name: ex.name,
      pattern: ex.pattern,
      sets: ex.log.filter(s => s.done).map(s => ({ kg: toNum(s.kg), reps: Math.round(toNum(s.reps)) })),
    })).filter(ex => ex.sets.length),
  };
  if (a.light) entry.light = true;
  const c = a.cardio || {};
  if (toNum(c.min) > 0) entry.cardio = { type: c.type || "Cardio", min: toNum(c.min), km: toNum(c.km) };
  const hasData = entry.exercises.length || entry.cardio;
  if (!hasData) {
    if (!confirm("No sets are ticked off. End the workout without saving?")) return;
  } else {
    state.history.push(entry);
    state.history.sort((x, y) => x.date.localeCompare(y.date));
  }
  state.active = null;
  state.restEnd = null;
  save();
  render();
  if (hasData) showSummary(entry, before, game());
}

// XP gained, level-ups, new badges and records between two game states.
function rewardsHtml(before, after, date) {
  const gained = after.xp - before.xp;
  const newBadges = after.badges.filter((b, i) => b.earned && !before.badges[i].earned);
  const newPrs = after.prList.slice(before.prList.length).filter(p => !date || p.date === date);
  const questsDone = after.quests.filter((q, i) => q.done && !before.quests[i].done);
  return `
    <div class="reward">
      <b class="xp-gain">+${gained} XP</b>
      ${after.level > before.level ? `<div class="levelup">Level up! You are now level ${after.level} · ${esc(after.title)}</div>` : ""}
      ${xpBar(after)}
      ${newPrs.map(p => `<div class="reward-line">📈 New record: ${fmtRecord(p)}</div>`).join("")}
      ${questsDone.map(q => `<div class="reward-line">🎯 Quest done: ${esc(q.text)}</div>`).join("")}
      ${newBadges.map(b => `<div class="reward-line">${b.icon} Badge unlocked: ${esc(b.name)}</div>`).join("")}
    </div>`;
}

function xpBar(g) {
  return `<div class="xpbar"><i style="width:${Math.round((g.into / g.span) * 100)}%"></i></div>
    <div class="muted small">Level ${g.level} · ${esc(g.title)} · ${g.into} / ${g.span} XP to level ${g.level + 1}</div>`;
}

function showSummary(entry, before, after) {
  const sets = entry.exercises.reduce((n, e) => n + e.sets.length, 0);
  const wrap = document.createElement("div");
  wrap.className = "sheet-backdrop";
  wrap.innerHTML = `<div class="sheet">
    <div class="eyebrow">Workout saved</div>
    <h2>${esc(entry.name)} done</h2>
    ${rewardsHtml(before, after, entry.date)}
    ${compareLast(entry)}
    <div class="stats">
      <div class="stat"><b>${sets}</b><span>sets</span></div>
      <div class="stat"><b>${entry.minutes} min</b><span>time</span></div>
      <div class="stat"><b>${sessionVolume(entry).toLocaleString("en")} kg</b><span>total lifted</span></div>
      ${entry.cardio ? `<div class="stat"><b>${entry.cardio.min} min</b><span>${esc(entry.cardio.type.toLowerCase())}${entry.cardio.km ? ` · ${entry.cardio.km} km` : ""}</span></div>` : ""}
      <div class="stat"><b>${state.history.length}</b><span>workouts so far</span></div>
    </div>
    ${feelForm(entry)}
    <button class="btn" data-close>Done</button>
  </div>`;
  wrap.addEventListener("click", e => {
    if (e.target === wrap || e.target.hasAttribute("data-close")) wrap.remove();
  });
  document.body.appendChild(wrap);
  bindFeelForm(wrap, entry);
}

// One line: this workout against the last time the same workout was done.
function compareLast(entry) {
  const prev = state.history.filter(e => e !== entry && e.workoutId === entry.workoutId && e.exercises.length && e.date <= entry.date).pop();
  if (!prev) return "";
  const reps = e => e.exercises.reduce((n, x) => n + x.sets.reduce((m, s) => m + s.reps, 0), 0);
  const signed = n => (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n);
  const parts = [];
  const v0 = sessionVolume(prev), v1 = sessionVolume(entry);
  if (v0 > 0) parts.push(`${signed(Math.round(((v1 - v0) / v0) * 100))} % kg lifted`);
  parts.push(`${signed(reps(entry) - reps(prev))} reps`);
  const light = entry.light ? " (light day)" : prev.light ? " (that was a light day)" : "";
  return `<div class="reward-line">📊 Vs last ${esc(entry.name)} on ${fmtDate(prev.date)}${light}: ${parts.join(" · ")}</div>`;
}

// ---------- How it felt ----------

function feelForm(entry) {
  const f = entry.feel || {};
  return `<div class="feel">
      <h3>How did it feel?</h3>
      <p class="muted small">A few taps help the app pick your next weights. Skip it if you like.</p>
      <label>Effort</label>
      ${chips("effort", [[1, "Easy"], [2, "Good"], [3, "Hard"], [4, "Very hard"]], f.effort || "")}
      <label>Energy now</label>
      ${chips("energy", [["fresh", "Fresh"], ["ok", "Normal"], ["tired", "Drained"]], f.energy || "")}
      <label>Sleep last night</label>
      ${chips("sleep", [["good", "Good"], ["ok", "OK"], ["poor", "Poor"]], f.sleep || "")}
      <label>Pain</label>
      <div class="chips"><button type="button" class="chip" id="feel-pain" aria-pressed="${!!f.pain}">Something hurt</button></div>
      <input id="feel-note" type="text" value="${esc(f.note || "")}" placeholder="Note, for example: left shoulder on bench (optional)">
      <p class="tip small" id="feel-tip">${esc(feelTip(entry))}</p>
    </div>`;
}

// Saves each tap straight into the history entry.
function bindFeelForm(root, entry) {
  const feel = () => (entry.feel = entry.feel || {});
  const update = () => {
    save();
    root.querySelector("#feel-tip").textContent = feelTip(entry);
  };
  bindChipGroup(root, "effort", v => { feel().effort = Number(v); update(); });
  bindChipGroup(root, "energy", v => { feel().energy = v; update(); });
  bindChipGroup(root, "sleep", v => { feel().sleep = v; update(); });
  const pain = root.querySelector("#feel-pain");
  pain.onclick = () => {
    feel().pain = !feel().pain;
    pain.setAttribute("aria-pressed", feel().pain);
    update();
  };
  root.querySelector("#feel-note").oninput = e => { feel().note = e.target.value.trim(); save(); };
}

// What the rating changes, said right away.
function feelTip(entry) {
  const f = entry.feel || {};
  if (!f.effort && !f.pain) return "";
  if (f.pain) return "Noted. Next time these exercises stay at the same weight, and the app reminds you what hurt. If pain keeps coming back, get it checked.";
  if (fatigued(state.history)) return "Second tough workout in a row. Next time weights hold instead of going up, and the app offers a light day.";
  if (isStrained(f)) return "Tough one. One hard day changes nothing. If the next one is as hard, weights hold for a session.";
  if (f.effort === 1) return "Felt easy. If the next session of these exercises feels easy too, weights go up in bigger steps.";
  return "Saved. Weights keep going up as you hit your reps.";
}

// ---------- Session screen ----------

function renderSession() {
  const a = state.active;
  title.textContent = a.name;
  const firstMain = a.exercises.findIndex(ex => ex.main && !isAssisted(ex.name));
  const warm = (ex, i) => (!a.date && ex.main && !isAssisted(ex.name) ? warmup(toNum(ex.log[0] && ex.log[0].kg), i === firstMain) : "");
  const allDone = ex => ex.log.length && ex.log.every(s => s.done);
  const doneCount = a.exercises.filter(allDone).length;
  const c = a.cardio || {};
  const exCard = (ex, i) => {
    // A finished exercise folds into one line, so the next one is near the top.
    if (allDone(ex) && !openDone.has(i)) {
      const top = ex.log.reduce((m, s) => (toNum(s.kg) > toNum(m.kg) ? s : m), ex.log[0]);
      return `<div class="card" style="padding: 0"><button class="ex-done" data-open="${i}">
          <span class="tick">✓</span>
          <span><div class="name">${esc(ex.name)}</div><div class="muted">${ex.log.length} sets · ${esc(fmtSet(ex.name, { kg: toNum(top.kg), reps: top.reps }))}</div></span>
        </button></div>`;
    }
    const w = warm(ex, i);
    return `
      <div class="card">
        <div class="ex-head">
          <h3>${esc(ex.name)}</h3>
          <span class="dose">${ex.sets} × ${esc(ex.reps)}</span>
          <button class="icon-btn" data-swap="${i}" aria-label="Machine busy? Swap ${esc(ex.name)} for today">⇄</button>
        </div>
        ${ex.last ? `<div class="ex-info">Last time: ${esc(ex.last)}</div>` : ""}
        ${ex.tip ? `<div class="tip small">${esc(ex.tip)}</div>` : ""}
        ${w ? `<div class="warm small">${esc(w)}</div>` : ""}
        <div class="set-row set-head"><span>Set</span><span>${isAssisted(ex.name) ? "kg help" : "kg"}</span><span>${isTimed(ex) ? "sec" : "reps"}</span><span></span></div>
        ${ex.log.map((s, j) => `
          <div class="set-row ${s.done ? "done" : ""}">
            <span class="set-n">${j + 1}</span>
            <input type="text" inputmode="decimal" value="${esc(s.kg)}" data-ex="${i}" data-set="${j}" data-field="kg" placeholder="–">
            <input type="number" inputmode="numeric" value="${esc(s.reps)}" data-ex="${i}" data-set="${j}" data-field="reps" placeholder="${topReps(ex.reps)}">
            <button class="check" data-ex="${i}" data-set="${j}" aria-label="Set done">✓</button>
          </div>`).join("")}
        <div class="ex-foot">
          <button class="link" data-add="${i}">+ Add set</button>
          ${allDone(ex) ? `<button class="link" data-fold="${i}">Fold</button>` : `<button class="link muted" data-remove="${i}">Remove</button>`}
        </div>
      </div>`;
  };
  app.innerHTML = `
    <div class="session-meta">${a.date
      ? `<span>Adding a past workout · ${fmtDate(a.date)}</span>`
      : `<span>In progress · <span id="elapsed">${fmtClock((Date.now() - a.started) / 1000)}</span></span>`}
      <span>${doneCount} of ${a.exercises.length} done</span></div>
    ${a.date ? "" : readinessCard(a)}
    ${a.exercises.map(exCard).join("")}
    <button class="btn secondary" id="add-ex">+ Add exercise</button>
    <details class="card" id="cardio" ${c.type || c.min || openDone.has("cardio") ? "open" : ""}>
      <summary><h3>Cardio</h3><span class="muted">optional</span></summary>
      <p class="muted small">Did any cardio before or after lifting? Leave empty if not.</p>
      ${chips("cardioType", CARDIO_TYPES.map(t => [t, t]), c.type || "")}
      <div class="row">
        <div><label for="c-min">Minutes</label><input id="c-min" type="number" inputmode="numeric" value="${esc(c.min || "")}" placeholder="0"></div>
        <div><label for="c-km">Distance (km)</label><input id="c-km" type="text" inputmode="decimal" value="${esc(c.km || "")}" placeholder="optional"></div>
      </div>
    </details>
    <button class="btn" id="finish">Finish workout</button>
    <button class="btn danger" id="discard">Cancel workout</button>
    <div style="height:70px"></div>`;

  const keepScroll = () => {
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  };

  app.querySelectorAll("input[data-field]").forEach(inp => inp.oninput = () => {
    const s = a.exercises[inp.dataset.ex].log[inp.dataset.set];
    s[inp.dataset.field] = inp.value;
    // A new weight on set 1 carries over to the empty sets below it.
    if (inp.dataset.field === "kg") {
      a.exercises[inp.dataset.ex].log.slice(Number(inp.dataset.set) + 1).forEach((next, k) => {
        if (!next.done) {
          next.kg = inp.value;
          const el = app.querySelector(`input[data-ex="${inp.dataset.ex}"][data-set="${Number(inp.dataset.set) + 1 + k}"][data-field="kg"]`);
          if (el) el.value = inp.value;
        }
      });
    }
    save();
  });

  app.querySelectorAll(".check").forEach(b => b.onclick = () => {
    const ex = a.exercises[b.dataset.ex];
    const s = ex.log[b.dataset.set];
    s.done = !s.done;
    if (s.done && s.reps === "") s.reps = String(topReps(ex.reps));
    if (s.done && !a.date) startRest(ex.rest);
    save();
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  });

  app.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
    const log = a.exercises[b.dataset.add].log;
    const prev = log[log.length - 1];
    log.push({ kg: prev ? prev.kg : "", reps: "", done: false });
    save();
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  });

  app.querySelectorAll("[data-swap]").forEach(b => b.onclick = () => openSessionSwap(Number(b.dataset.swap)));
  app.querySelectorAll("[data-remove]").forEach(b => b.onclick = () => removeSessionExercise(Number(b.dataset.remove)));
  document.getElementById("add-ex").onclick = openAddExercise;
  app.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { openDone.add(Number(b.dataset.open)); keepScroll(); });
  app.querySelectorAll("[data-fold]").forEach(b => b.onclick = () => { openDone.delete(Number(b.dataset.fold)); keepScroll(); });
  const lt = document.getElementById("light-toggle");
  if (lt) lt.onclick = () => {
    toggleLight(a);
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  };
  document.getElementById("cardio").ontoggle = e => { e.target.open ? openDone.add("cardio") : openDone.delete("cardio"); };
  const cardio = () => (a.cardio = a.cardio || {});
  app.querySelector('[data-chips="cardioType"]').addEventListener("click", e => {
    const b = e.target.closest(".chip");
    if (!b) return;
    cardio().type = b.dataset.value;
    app.querySelectorAll('[data-chips="cardioType"] .chip').forEach(c => c.setAttribute("aria-pressed", c === b));
    save();
  });
  document.getElementById("c-min").oninput = e => { cardio().min = e.target.value; save(); };
  document.getElementById("c-km").oninput = e => { cardio().km = e.target.value; save(); };
  document.getElementById("finish").onclick = finishWorkout;
  document.getElementById("discard").onclick = () => {
    if (!confirm("Cancel this workout? Nothing from it will be saved.")) return;
    state.active = null;
    state.restEnd = null;
    save();
    render();
  };
  updateRestBar();
}

// Top of the session: fatigue warning, pain reminder and the light-day switch.
function readinessCard(a) {
  const h = state.history;
  const gym = h.filter(e => e.exercises.length);
  const lastFeel = gym.length ? gym[gym.length - 1].feel : null;
  const pain = lastFeel && lastFeel.pain
    ? `<p class="muted small">Last workout something hurt${lastFeel.note ? `: "${esc(lastFeel.note)}"` : ""}. Those exercises stay at the same weight. Skip any move that hurts.</p>` : "";
  if (a.light) {
    return `<div class="card">
        <b>Light day</b>
        <p class="muted small">Weights are about 10 % lower. Do the same reps and stop 3 or more reps before you fail. This workout does not count toward your weight increases.</p>
        ${pain}
        <button class="btn secondary" id="light-toggle">Back to normal weights</button>
      </div>`;
  }
  if (fatigued(h)) {
    return `<div class="card nudge">
        <b>Your last 2 workouts felt very hard</b>
        <p class="muted small">Weights that were due to go up stay the same today. If you still feel run down, a light day helps you recover and keeps the habit going.</p>
        ${pain}
        <button class="btn secondary" id="light-toggle">Make it a light day (−10 %)</button>
      </div>`;
  }
  return `${pain ? `<div class="card nudge">${pain}</div>` : ""}<button class="link" id="light-toggle">Feeling off? Make it a light day (−10&nbsp;%)</button>`;
}

// Switches the planned weights of sets not done yet between normal and about 10 % lighter.
function toggleLight(a) {
  a.light = !a.light;
  for (const ex of a.exercises) {
    const plan = toNum(ex.planKg);
    if (!(plan > 0)) continue;
    const kg = a.light ? lighter(plan, ex.name) : plan;
    ex.log.forEach(s => { if (!s.done) s.kg = String(kg); });
  }
  save();
}

// ---------- Rest timer ----------

function startRest(seconds) {
  // iOS only plays sound from an AudioContext created during a tap.
  // After the app was in the background iOS pauses the context, so wake it up on every tap.
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== "running") audioCtx.resume();
  } catch {}
  state.restEnd = Date.now() + seconds * 1000;
  save();
}

function beep() {
  if (!audioCtx) return;
  for (const t of [0, 0.25]) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.2;
    o.connect(g).connect(audioCtx.destination);
    o.start(audioCtx.currentTime + t);
    o.stop(audioCtx.currentTime + t + 0.15);
  }
}

function updateRestBar() {
  let bar = document.getElementById("restbar");
  const show = state.active && !state.active.date && tab === "today";
  if (!show) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "restbar";
    bar.className = "restbar";
    bar.innerHTML = `<span id="rest-label"></span><span class="rest-actions"><button id="rest-add">+30 s</button><button id="rest-skip">Skip</button></span>`;
    document.body.appendChild(bar);
    bar.querySelector("#rest-add").onclick = () => { state.restEnd = Math.max(Date.now(), state.restEnd || 0) + 30000; save(); updateRestBar(); };
    bar.querySelector("#rest-skip").onclick = () => { state.restEnd = null; save(); updateRestBar(); };
  }
  const left = state.restEnd ? (state.restEnd - Date.now()) / 1000 : null;
  const label = bar.querySelector("#rest-label");
  if (left !== null && left > 0) {
    bar.classList.add("resting");
    label.textContent = `Rest ${fmtClock(left)}`;
  } else {
    if (left !== null) { // just ran out
      state.restEnd = null;
      save();
      beep();
    }
    bar.classList.remove("resting");
    label.textContent = "Tick ✓ after each set to start the rest timer";
  }
  const el = document.getElementById("elapsed");
  if (el) el.textContent = fmtClock((Date.now() - state.active.started) / 1000);
}

restTicker = setInterval(updateRestBar, 500);

// ---------- Screen stays on ----------

// While a workout runs, keep the screen on so the rest timer stays visible and its beep plays
// (iPhone pauses the app when the screen locks). Works in home screen apps from iOS 18.4.
// iOS drops the lock when the app goes to the background, so it is asked for again on return.
let wakeLock = null;
async function syncWakeLock() {
  const want = !!(state.active && !state.active.date) && document.visibilityState === "visible";
  if (!("wakeLock" in navigator)) return;
  if (want && !wakeLock) {
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch { wakeLock = null; } // refused (for example low power mode): the app works as before
  } else if (!want && wakeLock) {
    const l = wakeLock;
    wakeLock = null;
    l.release().catch(() => {});
  }
}
document.addEventListener("visibilitychange", syncWakeLock);
document.addEventListener("click", syncWakeLock); // a tap also counts as permission if iOS asks for one

// ---------- Progress tab ----------

function sparkline(values) {
  if (values.length < 2) return "";
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / span) * 24}`).join(" ");
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

let showAllActivity = false;

// Every session of one lift, newest first.
function openLift(name) {
  const perf = performances(state.history, name).reverse();
  const weighted = !isAssisted(name) && perf.some(x => x.kg > 0);
  openSheet(`
    <h3>${esc(name)}</h3>
    <p class="muted small">${perf.length} ${perf.length === 1 ? "session" : "sessions"}${weighted ? " · est. 1RM is a strength estimate from weight and reps" : ""}</p>
    ${perf.map(x => `
      <div class="hist-row">
        <div><b>${fmtDate(x.date)}</b><div class="muted small">${x.sets.map(s => (s.kg ? `${s.kg}×${s.reps}` : `${s.reps}`)).join(", ")}</div></div>
        ${weighted ? `<span class="muted small">est. 1RM ${Math.round(x.e1rm)} kg</span>` : ""}
      </div>`).join("")}
    <button class="btn secondary" data-close>Close</button>`, () => {});
}

function renderProgress() {
  title.textContent = "Progress";
  const h = state.history;

  // Monday of this week, for the weekly count.
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - todayIndex());
  const weekEntries = h.filter(e => new Date(e.date + "T12:00:00") >= monday);
  const thisWeek = weekEntries.filter(e => e.exercises.length).length;
  const cardioWeek = weekEntries.reduce((m, e) => m + (e.cardio ? e.cardio.min : 0), 0);
  const outdoorWeek = weekEntries.filter(e => e.outdoor);
  const kmWeek = Math.round(outdoorWeek.reduce((m, e) => m + (e.outdoor.km || 0), 0) * 10) / 10;
  const elevWeek = outdoorWeek.reduce((m, e) => m + (e.outdoor.elev || 0), 0);
  const setsWeek = weekEntries.reduce((n, e) => n + e.exercises.reduce((m, x) => m + x.sets.length, 0), 0);
  const volWeek = weekEntries.reduce((n, e) => n + sessionVolume(e), 0);

  // Lifts grouped by the workout they belong to now; exercises no longer in the program go last.
  const logged = [...new Set(h.flatMap(e => e.exercises.map(ex => ex.name)))];
  const groups = [];
  const placed = new Set();
  for (const w of program().workouts) {
    const names = w.exercises.map(ex => ex.name).filter(n => logged.includes(n) && !placed.has(n));
    names.forEach(n => placed.add(n));
    if (names.length) groups.push({ name: w.name, names });
  }
  const rest = logged.filter(n => !placed.has(n));
  if (rest.length) groups.push({ name: "Earlier exercises", names: rest });
  const liftRow = name => {
    const perf = performances(h, name);
    const best = bestSet(name, perf.flatMap(x => x.sets));
    return `<button class="lift" data-lift="${esc(name)}">
        <div><div class="name">${esc(name)}</div><div class="muted small">Best ${fmtSet(name, best)} · ${perf.length} ${perf.length === 1 ? "session" : "sessions"} · last ${fmtDate(perf[perf.length - 1].date)}</div></div>
        ${sparkline(perf.map(x => x.e1rm))}
      </button>`;
  };
  const weights = state.weights;

  const g = game();
  const seg = [["overview", "Week"], ["month", "Month"], ["lifts", "Lifts"], ["badges", "Badges"], ["history", "History"]];
  const v = progressView;
  let body = "";
  if (v === "overview") {
    body = `
    <div class="section"><span>This week</span></div>
    <div class="card">
      <div class="stats">
        <div class="stat"><b>${thisWeek} / ${state.profile.trainDays.length}</b><span>workouts</span></div>
        <div class="stat"><b>${setsWeek}</b><span>sets</span></div>
        <div class="stat"><b>${volWeek.toLocaleString("en")} kg</b><span>lifted</span></div>
        ${cardioWeek ? `<div class="stat"><b>${cardioWeek} min</b><span>gym cardio</span></div>` : ""}
        ${kmWeek ? `<div class="stat"><b>${kmWeek} km</b><span>outdoors</span></div>` : ""}
        ${elevWeek ? `<div class="stat"><b>${elevWeek} m</b><span>climbed</span></div>` : ""}
      </div>
    </div>
    ${insightCard()}
    ${questCard(g, false)}
    ${feelCard(h)}
    <div class="card">
      <h3>Body weight</h3>
      <div class="inline-form">
        <input id="bw" type="text" inputmode="decimal" placeholder="${state.profile.weightKg}">
        <button class="btn small-btn" id="bw-save">Log kg</button>
      </div>
      ${weights.length ? `<p class="muted small">Latest ${weights[weights.length - 1].kg} kg on ${fmtDate(weights[weights.length - 1].date)}${weights.length > 1 ? ` · ${(weights[weights.length - 1].kg - weights[0].kg >= 0 ? "+" : "")}${(weights[weights.length - 1].kg - weights[0].kg).toFixed(1)} kg since ${fmtDate(weights[0].date)}` : ""}</p>` : `<p class="muted small">Weigh yourself in the morning, once a week, for a fair comparison.</p>`}
      ${sparkline(weights.map(w => w.kg))}
    </div>`;
  } else if (v === "month") {
    body = monthView();
  } else if (v === "badges") {
    body = `
    <div class="card">
      <div class="ex-head"><h3>Level ${g.level} · ${esc(g.title)}</h3><span class="streak">${g.streak ? `🔥 ${g.streak} ${g.streak === 1 ? "week" : "weeks"}` : ""}</span></div>
      ${xpBar(g)}
      <p class="muted small">XP: workout 100 + 5 per set · cardio and outdoor 1 per minute · 1 per 10 m climbed · weight record 50 · rep record 20 · quest 150. The streak counts weeks where you hit all your gym days; days missed for sickness or injury pause it instead of breaking it.</p>
    </div>
    <div class="card">
      <h3>Badges · ${g.badges.filter(b => b.earned).length} / ${g.badges.length}</h3>
      <div class="badges">
        ${g.badges.map(b => `<div class="badge ${b.earned ? "earned" : ""}"><span>${b.earned ? b.icon : "🔒"}</span>${esc(b.name)}</div>`).join("")}
      </div>
    </div>
    ${g.prList.length ? `<div class="card"><h3>Latest records</h3>` + g.prList.slice(-5).reverse().map(p => `<div class="muted small">📈 ${fmtDate(p.date)} · ${fmtRecord(p)}</div>`).join("") + `</div>` : ""}`;
  } else if (v === "lifts") {
    body = `
    <div class="card">
      ${groups.length ? `<p class="muted small">The line shows estimated strength (weight and reps together). Tap a lift for its history.</p>` + groups.map(g => `
        <div class="eyebrow group">${esc(g.name)}</div>
        ${g.names.map(liftRow).join("")}`).join("") : `<p class="muted small">Finish your first workout and your lifts show up here.</p>`}
    </div>`;
  } else {
    body = `
    <div class="btn-row">
      <button class="btn secondary" id="log-outdoor">+ Hike or outdoor</button>
      <button class="btn secondary" id="add-past">+ Past gym workout</button>
    </div>
    <div class="section"><span>Recent activity</span></div>
    <div class="card">
      ${h.length ? `<p class="muted small">Tap an entry to fix a typo or delete it.</p>` + h.map((e, i) => ({ e, i })).slice(showAllActivity ? 0 : -20).reverse().map(({ e, i }) => `
        <button class="lift entry" data-entry="${i}">
          <div><div class="name">${esc(e.name)}</div><div class="muted small">${fmtDate(e.date)} · ${entrySummary(e)}</div></div>
          <b>${e.outdoor ? `${e.outdoor.km || 0} km` : `${sessionVolume(e).toLocaleString("en")} kg`}</b>
        </button>`).join("") + (h.length > 20 && !showAllActivity ? `<button class="btn secondary" id="show-all">Show all ${h.length} entries</button>` : "") : `<p class="muted small">No workouts yet.</p>`}
    </div>`;
  }
  app.innerHTML = `
    <div class="segmented" role="tablist">${seg.map(([k, l]) => `<button role="tab" data-seg="${k}" aria-selected="${k === v}">${l}</button>`).join("")}</div>
    ${body}`;

  app.querySelectorAll("[data-seg]").forEach(b => b.onclick = () => { progressView = b.dataset.seg; render(); });
  if (v === "month") bindMonthView();
  if (v === "overview") bindInsightCard();
  const sa = document.getElementById("show-all");
  if (sa) sa.onclick = () => {
    showAllActivity = true;
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  };
  app.querySelectorAll("[data-lift]").forEach(b => b.onclick = () => openLift(b.dataset.lift));
  app.querySelectorAll("[data-entry]").forEach(b => b.onclick = () => openEntryEditor(Number(b.dataset.entry)));
  const lo = document.getElementById("log-outdoor");
  if (lo) lo.onclick = () => openOutdoor();
  const ap = document.getElementById("add-past");
  if (ap) ap.onclick = () => openAddPast();

  const bw = document.getElementById("bw-save");
  if (bw) bw.onclick = () => {
    const kg = toNum(document.getElementById("bw").value);
    if (!(kg >= 35 && kg <= 250)) return;
    const date = todayISO();
    state.weights = state.weights.filter(w => w.date !== date);
    state.weights.push({ date, kg });
    state.profile.weightKg = kg; // keeps BMI and protein up to date
    save();
    render();
  };
}

// Effort of the last 12 rated gym workouts, plus counts for the last 4 weeks.
function feelCard(h) {
  const gym = h.filter(e => e.exercises.length);
  const rated = gym.filter(e => e.feel && e.feel.effort);
  if (!rated.length) {
    return gym.length ? `<div class="card"><h3>How workouts felt</h3><p class="muted small">Rate a workout when you finish it and the trend shows up here.</p></div>` : "";
  }
  const recent = rated.slice(-12);
  const since = isoOf(Date.now() - 28 * 86400000);
  const month = rated.filter(e => e.date >= since);
  const count = n => month.filter(e => e.feel.effort === n).length;
  const drained = month.filter(e => e.feel.energy === "tired").length;
  const poorSleep = month.filter(e => e.feel.sleep === "poor").length;
  const pains = month.filter(e => e.feel.pain);
  let status = "Effort looks balanced. Weights keep going up as you hit your reps.";
  if (fatigued(h)) status = "Last 2 workouts felt very hard: weights hold next time and a light day is offered.";
  else if (recent.slice(-2).length === 2 && recent.slice(-2).every(e => e.feel.effort === 1)) status = "Last 2 felt easy: lifts where you hit all reps go up in bigger steps.";
  return `<div class="card">
      <h3>How workouts felt</h3>
      <div class="feel-bars">
        ${recent.map(e => `<span class="e${e.feel.effort}${e.light ? " light" : ""}" style="height:${e.feel.effort * 25}%" title="${fmtDate(e.date)} · ${EFFORT[e.feel.effort]}"></span>`).join("")}
      </div>
      <div class="feel-legend muted small"><span class="e1">Easy</span><span class="e2">Good</span><span class="e3">Hard</span><span class="e4">Very hard</span></div>
      <p class="muted small">Last 4 weeks: ${[1, 2, 3, 4].map(n => `${count(n)} ${EFFORT[n].toLowerCase()}`).join(" · ")}${drained ? ` · drained after ${drained}` : ""}${poorSleep ? ` · poor sleep before ${poorSleep}` : ""}</p>
      ${pains.length ? `<p class="muted small">Pain noted: ${pains.map(e => `${fmtDate(e.date)}${e.feel.note ? ` (${esc(e.feel.note)})` : ""}`).join(", ")}</p>` : ""}
      <p class="tip small">${status}</p>
    </div>`;
}

// ---------- History entries: summary, outdoor log, editing ----------

const OUTDOOR_TYPES = ["Hike", "Run", "Bike", "Walk"];

function entrySummary(e) {
  if (e.outdoor) {
    const o = e.outdoor;
    return [`${o.min} min`, o.elev ? `${o.elev} m up` : ""].filter(Boolean).join(" · ");
  }
  const sets = e.exercises.reduce((n, x) => n + x.sets.length, 0);
  const felt = e.feel && e.feel.effort ? ` · felt ${EFFORT[e.feel.effort].toLowerCase()}` : "";
  return `${e.minutes} min · ${sets} sets${e.light ? " · light day" : ""}${e.cardio ? ` · ${e.cardio.min} min ${esc(e.cardio.type.toLowerCase())}` : ""}${felt}${e.feel && e.feel.pain ? " · pain" : ""}`;
}

function openSheet(html, bind) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-backdrop";
  wrap.innerHTML = `<div class="sheet">${html}</div>`;
  wrap.addEventListener("click", e => {
    if (e.target === wrap || e.target.hasAttribute("data-close")) wrap.remove();
  });
  document.body.appendChild(wrap);
  bind(wrap);
  return wrap;
}

function bindChipGroup(root, name, onPick) {
  const g = root.querySelector(`[data-chips="${name}"]`);
  g.addEventListener("click", e => {
    const b = e.target.closest(".chip");
    if (!b) return;
    g.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", c === b));
    onPick(b.dataset.value);
  });
}

// Swap one exercise in the running session only (for example when the machine is taken).
function openSessionSwap(i) {
  const ex = state.active.exercises[i];
  openSheet(`
    <h3>Swap ${esc(ex.name)}</h3>
    <p class="muted small">Only for this workout. To change it for good, use Swap exercise in the Program tab.</p>
    ${PATTERNS[ex.pattern].options.filter(o => o !== ex.name).map(o => `<button class="option" data-name="${esc(o)}">${esc(o)}</button>`).join("")}
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    wrap.querySelectorAll("[data-name]").forEach(b => b.onclick = () => {
      ex.name = b.dataset.name;
      applyName(ex);
      const sug = suggestion(ex, state.history);
      ex.tip = sug.text;
      ex.last = sug.last ? sug.last.sets.map(s => s.kg ? `${s.kg}×${s.reps}` : `${s.reps}`).join(", ") : "";
      ex.planKg = sug.kg ?? "";
      const kg = state.active.light && sug.kg > 0 ? lighter(sug.kg, ex.name) : sug.kg;
      ex.log.forEach(s => { if (!s.done) s.kg = kg ?? ""; });
      save();
      wrap.remove();
      const y = window.scrollY;
      render();
      window.scrollTo(0, y);
    });
  });
}

// Names for each movement pattern in the Add exercise sheet.
const PATTERN_LABELS = {
  hpush: "Chest press", chestfly: "Chest fly", vpush: "Shoulder press", lateral: "Side delts", facepull: "Rear delts",
  vpull: "Pulldown", hpull: "Row", biceps: "Biceps", triceps: "Triceps", forearm: "Forearms", shrug: "Shrugs",
  squat: "Squat", hinge: "Hinge", lunge: "Lunge", legcurl: "Leg curl", legext: "Leg extension", calf: "Calves",
  abduct: "Abduction", adduct: "Adduction", core: "Core",
};

// Drop an exercise from this session only. The program stays the same.
function removeSessionExercise(i) {
  const a = state.active;
  const ex = a.exercises[i];
  const done = ex.log.filter(s => s.done).length;
  if (done && !confirm(`Remove ${ex.name}? Its ${done} ticked ${done === 1 ? "set is" : "sets are"} not saved.`)) return;
  a.exercises.splice(i, 1);
  openDone = new Set([...openDone].filter(k => k !== i).map(k => (typeof k === "number" && k > i ? k - 1 : k)));
  save();
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

// Add any exercise to this session only, with the usual sets, reps and weight suggestion.
function openAddExercise() {
  const a = state.active;
  const pick = { p: "" };
  const have = new Set(a.exercises.map(ex => ex.name));
  openSheet(`
    <h3>Add exercise</h3>
    <p class="muted small">Only for this workout. Your program stays the same.</p>
    ${chips("addPat", Object.keys(PATTERN_LABELS).map(k => [k, PATTERN_LABELS[k]]), "")}
    <div id="add-list"></div>
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    const list = wrap.querySelector("#add-list");
    bindChipGroup(wrap, "addPat", v => {
      pick.p = v;
      list.innerHTML = PATTERNS[v].options.map(o => `<button class="option" data-name="${esc(o)}"${have.has(o) ? " disabled" : ""}>${esc(o)}${have.has(o) ? " · in this workout" : ""}</button>`).join("");
    });
    list.addEventListener("click", e => {
      const b = e.target.closest("[data-name]");
      if (!b || b.disabled) return;
      const ex = applyName({ key: `add-${Date.now()}`, pattern: pick.p, name: b.dataset.name, ...dose(pick.p, state.profile), added: true });
      const history = a.date ? state.history.filter(h => h.date < a.date) : state.history;
      const se = sessionExercise(ex, history, a.date);
      if (a.light && toNum(se.planKg) > 0) se.log.forEach(s => (s.kg = String(lighter(toNum(se.planKg), se.name))));
      a.exercises.push(se);
      save();
      wrap.remove();
      render();
      const cards = app.querySelectorAll(".card");
      const last = [...cards].filter(c => c.querySelector("[data-remove]")).pop();
      if (last) last.scrollIntoView({ block: "center" });
    });
  });
}

// Log a hike or other outdoor cardio as its own history entry.
function openOutdoor() {
  const o = { type: "Hike" };
  openSheet(`
    <h3>Log outdoor activity</h3>
    ${chips("outType", OUTDOOR_TYPES.map(t => [t, t]), o.type)}
    <div class="row">
      <div><label for="o-min">Minutes</label><input id="o-min" type="number" inputmode="numeric" placeholder="120"></div>
      <div><label for="o-km">Distance (km)</label><input id="o-km" type="text" inputmode="decimal" placeholder="8"></div>
    </div>
    <div class="row">
      <div><label for="o-elev">Climbed (m)</label><input id="o-elev" type="number" inputmode="numeric" placeholder="600"></div>
      <div><label for="o-date">Date</label><input id="o-date" type="date" value="${todayISO()}" max="${todayISO()}"></div>
    </div>
    <p class="muted small" id="o-err"></p>
    <button class="btn" id="o-save">Save</button>
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    bindChipGroup(wrap, "outType", v => (o.type = v));
    wrap.querySelector("#o-save").onclick = () => {
      const min = Number(wrap.querySelector("#o-min").value);
      if (!(min > 0)) return (wrap.querySelector("#o-err").textContent = "Enter how many minutes it took.");
      const date = wrap.querySelector("#o-date").value || todayISO();
      if (date > todayISO()) return (wrap.querySelector("#o-err").textContent = "Pick today or a past date.");
      const entry = {
        date,
        name: o.type,
        minutes: min,
        exercises: [],
        outdoor: { type: o.type, min, km: toNum(wrap.querySelector("#o-km").value), elev: Number(wrap.querySelector("#o-elev").value) || 0 },
      };
      const before = game();
      state.history.push(entry);
      state.history.sort((x, y) => x.date.localeCompare(y.date)); // keep history in date order
      save();
      wrap.remove();
      render();
      openSheet(`<div class="eyebrow">Saved</div><h2>${esc(entry.name)} · ${entry.outdoor.km} km</h2>${rewardsHtml(before, game(), entry.date)}<button class="btn" data-close>Nice</button>`, () => {});
    };
  });
}

// Fix or delete a past entry.
function openEntryEditor(idx) {
  const e = structuredClone(state.history[idx]);
  const num = (v) => (v === 0 || v ? v : "");
  let body;
  if (e.outdoor) {
    body = `
      <div class="row">
        <div><label>Minutes</label><input data-f="min" type="number" inputmode="numeric" value="${num(e.outdoor.min)}"></div>
        <div><label>Distance (km)</label><input data-f="km" type="text" inputmode="decimal" value="${num(e.outdoor.km)}"></div>
      </div>
      <label>Climbed (m)</label><input data-f="elev" type="number" inputmode="numeric" value="${num(e.outdoor.elev)}">`;
  } else {
    body = e.exercises.map((ex, i) => `
      <div class="edit-ex">
        <div class="name">${esc(ex.name)}</div>
        ${ex.sets.map((s, j) => `
          <div class="set-row">
            <span class="set-n">${j + 1}</span>
            <input type="text" inputmode="decimal" value="${num(s.kg)}" data-ex="${i}" data-set="${j}" data-k="kg" placeholder="kg">
            <input type="number" inputmode="numeric" value="${num(s.reps)}" data-ex="${i}" data-set="${j}" data-k="reps" placeholder="reps">
            <button class="check del" data-del="${i}-${j}" aria-label="Remove set">✕</button>
          </div>`).join("")}
        <button class="link" data-addset="${i}">+ Add set</button>
      </div>`).join("") + (e.cardio ? `
      <div class="row">
        <div><label>${esc(e.cardio.type)} (min)</label><input data-c="min" type="number" inputmode="numeric" value="${num(e.cardio.min)}"></div>
        <div><label>Distance (km)</label><input data-c="km" type="text" inputmode="decimal" value="${num(e.cardio.km)}"></div>
      </div>` : "");
  }
  openSheet(`
    <div class="eyebrow">${fmtDate(e.date)}</div>
    <h3>Edit ${esc(e.name)}</h3>
    <label>Date</label><input id="e-date" type="date" value="${e.date}" max="${todayISO()}">
    ${e.outdoor ? "" : `<label>Duration (min)</label><input id="e-min" type="number" inputmode="numeric" value="${num(e.minutes)}">`}
    ${body}
    <button class="btn" id="e-save">Save changes</button>
    <button class="btn danger" id="e-delete">Delete this entry</button>
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    const removed = new Set();
    const counts = e.exercises.map(ex => ex.sets.length);
    wrap.querySelectorAll("[data-addset]").forEach(b => b.onclick = () => {
      const i = Number(b.dataset.addset), j = counts[i]++;
      const prev = e.exercises[i].sets[e.exercises[i].sets.length - 1] || {};
      b.insertAdjacentHTML("beforebegin", `
        <div class="set-row">
          <span class="set-n">${j + 1}</span>
          <input type="text" inputmode="decimal" value="${prev.kg ?? ""}" data-ex="${i}" data-set="${j}" data-k="kg" placeholder="kg">
          <input type="number" inputmode="numeric" data-ex="${i}" data-set="${j}" data-k="reps" placeholder="reps">
          <span></span>
        </div>`);
    });
    wrap.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      removed.add(b.dataset.del);
      b.closest(".set-row").remove();
    });
    wrap.querySelector("#e-save").onclick = () => {
      const newDate = wrap.querySelector("#e-date").value;
      if (newDate && newDate <= todayISO()) e.date = newDate;
      const minEl = wrap.querySelector("#e-min");
      if (minEl && toNum(minEl.value) > 0) e.minutes = Math.round(toNum(minEl.value));
      if (e.outdoor) {
        wrap.querySelectorAll("[data-f]").forEach(inp => (e.outdoor[inp.dataset.f] = toNum(inp.value)));
        e.minutes = e.outdoor.min;
      } else {
        wrap.querySelectorAll("[data-k]").forEach(inp => {
          const sets = e.exercises[inp.dataset.ex].sets;
          sets[inp.dataset.set] = sets[inp.dataset.set] || { kg: 0, reps: 0 }; // added rows
          sets[inp.dataset.set][inp.dataset.k] = toNum(inp.value);
        });
        e.exercises.forEach((ex, i) => (ex.sets = ex.sets.filter((s, j) => !removed.has(`${i}-${j}`) && (s.reps || s.kg))));
        e.exercises = e.exercises.filter(ex => ex.sets.length);
        if (e.cardio) {
          wrap.querySelectorAll("[data-c]").forEach(inp => (e.cardio[inp.dataset.c] = toNum(inp.value)));
          if (!e.cardio.min) delete e.cardio;
        }
      }
      state.history[idx] = e;
      if (!e.outdoor && !e.exercises.length && !e.cardio) state.history.splice(idx, 1); // nothing left
      state.history.sort((x, y) => x.date.localeCompare(y.date));
      save();
      wrap.remove();
      render();
    };
    wrap.querySelector("#e-delete").onclick = () => {
      if (!confirm(`Delete ${e.name} from ${fmtDate(e.date)}?`)) return;
      state.history.splice(idx, 1);
      save();
      wrap.remove();
      render();
    };
  });
}

// Level, streak and this week's quests. `full` adds the XP rules (Progress tab).
function questCard(g, full) {
  return `<div class="card quest-card">
      <div class="ex-head">
        <h3>Level ${g.level} · ${esc(g.title)}</h3>
        <span class="streak">${g.streak ? `🔥 ${g.streak} ${g.streak === 1 ? "week" : "weeks"}` : ""}</span>
      </div>
      <div class="xpbar"><i style="width:${Math.round((g.into / g.span) * 100)}%"></i></div>
      <div class="muted small">${g.into} / ${g.span} XP to level ${g.level + 1}</div>
      <h3 class="sub">This week's quests</h3>
      ${g.quests.map(q => `
        <div class="quest ${q.done ? "done" : ""}">
          <span class="q-check">${q.done ? "✓" : ""}</span>
          <span class="q-text">${esc(q.text)}</span>
          <span class="q-val">${q.value}${q.unit ? " " + q.unit : ""} / ${q.goal}${q.unit ? " " + q.unit : ""}</span>
        </div>`).join("")}
      ${full ? `<p class="muted small">XP: workout 100 + 5 per set · cardio and outdoor 1 per minute · 1 per 10 m climbed · weight record 50 · rep record 20 · quest 150. The streak counts weeks where you hit all your gym days; days missed for sickness or injury pause it instead of breaking it.</p>` : ""}
    </div>`;
}

// Pick a workout and a date, then fill it in on the normal session screen.
function openAddPast(date) {
  if (state.active) return alert("Finish or cancel the workout in progress first.");
  const p = program();
  const planned = date && (dayChange(date) || buildProgram(state.profile).week[weekdayOf(date)].workoutId);
  const pick = { w: planned || p.workouts[0].id };
  const yesterday = date || isoOf(Date.now() - 86400000);
  openSheet(`
    <h3>Add a past gym workout</h3>
    <p class="muted small">For a workout you forgot to start in the app.</p>
    <label>Workout</label>
    ${chips("pastW", p.workouts.map(w => [w.id, w.name]), pick.w)}
    <label for="p-date">Date</label>
    <input id="p-date" type="date" value="${yesterday}" max="${todayISO()}">
    <button class="btn" id="p-go">Fill in sets</button>
    <button class="btn secondary" data-close>Cancel</button>`, wrap => {
    bindChipGroup(wrap, "pastW", v => (pick.w = v));
    wrap.querySelector("#p-go").onclick = () => {
      const date = wrap.querySelector("#p-date").value || yesterday;
      wrap.remove();
      tab = "today";
      startWorkout(pick.w, date);
    };
  });
}

// Program tab: exercises that stopped progressing, with a suggested replacement.
function refreshCard(p) {
  const rows = [];
  for (const w of p.workouts) {
    for (const ex of w.exercises) {
      const big = outgrown(ex.name, state.history);
      if (big) {
        rows.push(`<div class="lift">
          <div><div class="name">${esc(ex.name)}</div><div class="muted small">${esc(w.name)} · near the heaviest dumbbells. Try ${esc(big.alt)}.</div></div>
          <button class="btn secondary small-btn" data-refresh="${ex.key}" data-alt="${esc(big.alt)}">Swap</button>
        </div>`);
        continue;
      }
      if (ex.pattern === "core" || !needsRefresh(performances(progressHistory(state.history), ex.name))) continue;
      const opts = PATTERNS[ex.pattern].options;
      const alt = opts[(opts.indexOf(ex.name) + 1) % opts.length];
      rows.push(`<div class="lift">
          <div><div class="name">${esc(ex.name)}</div><div class="muted small">${esc(w.name)} · no progress in 6 sessions. Try ${esc(alt)}.</div></div>
          <button class="btn secondary small-btn" data-refresh="${ex.key}" data-alt="${esc(alt)}">Swap</button>
        </div>`);
    }
  }
  if (!rows.length) return "";
  return `<div class="card nudge">
      <b>Time to switch things up</b>
      <p class="muted small">A new variation of the same movement often gets progress going again.</p>
      ${rows.join("")}
    </div>`;
}
