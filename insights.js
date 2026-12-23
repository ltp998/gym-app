// Weekly insights: 2–3 findings with advice, computed on the phone from the saved history.
// Pure functions first (testable in Node), UI helpers at the bottom.

if (typeof require !== "undefined" && typeof performances === "undefined") {
  ({ PATTERNS, buildProgram, performances, progressHistory, isTimed, isAssisted, topReps, sessionVolume, EFFORT } = require("./program.js"));
  ({ gamify, mondayOf, addDays } = require("./quests.js"));
}

// Muscle groups by movement pattern (main muscle only). Calves, core and hip machines are left out.
const MUSCLE_GROUPS = {
  chest: { label: "Chest", patterns: ["hpush", "chestfly"] },
  back: { label: "Back", patterns: ["hpull", "vpull"] },
  shoulders: { label: "Shoulders", patterns: ["vpush", "lateral", "facepull"] },
  quads: { label: "Quads", patterns: ["squat", "lunge", "legext"] },
  hams: { label: "Hamstrings and glutes", patterns: ["hinge", "legcurl"] },
  arms: { label: "Arms", patterns: ["biceps", "triceps"] },
};

function groupOf(pattern) {
  return Object.keys(MUSCLE_GROUPS).find(g => MUSCLE_GROUPS[g].patterns.includes(pattern)) || null;
}

function bottomReps(reps) {
  const nums = String(reps).match(/\d+/g);
  return nums ? Number(nums[0]) : 0;
}

function list(names) {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function pct(n) {
  return `${Math.round(n * 100)} %`;
}

// Did each lift in a workout beat its previous session? Light days are skipped on both sides.
// Returns [{ entry, beat, total }] for gym workouts, oldest first.
function beatRates(history) {
  const prog = progressHistory(history).filter(e => e.exercises.length);
  const lastScore = {};
  const out = [];
  for (const e of prog) {
    let beat = 0, total = 0;
    for (const ex of e.exercises) {
      const p = performances([e], ex.name)[0];
      if (!p) continue;
      if (ex.name in lastScore) {
        total++;
        if (p.e1rm > lastScore[ex.name] + 0.01) beat++;
      }
      lastScore[ex.name] = p.e1rm;
    }
    out.push({ entry: e, beat, total });
  }
  return out;
}

// Everything for the week starting `monday`. Uses history up to the end of that week (or today).
// opts: { profile, history, weights, skips, today, ranges: { exerciseName: "6–10" } }
function weeklyInsights(monday, opts) {
  const { profile, today } = opts;
  const end = addDays(monday, 6) < today ? addDays(monday, 6) : today;
  const history = opts.history.filter(e => e.date <= end);
  const weights = (opts.weights || []).filter(w => w.date <= end);
  const skips = (opts.skips || []).filter(s => s.date <= end);
  const ranges = opts.ranges || {};
  const inWeek = e => e.date >= monday && e.date <= end;
  const gym = history.filter(e => e.exercises.length);
  const weekGym = gym.filter(inWeek);
  const from4 = addDays(monday, -21); // last 4 weeks, this one included
  const gym4 = gym.filter(e => e.date >= from4);
  const out = [];
  const add = (score, tone, icon, title, text, tip) => out.push({ score, tone, icon, title, text, tip });

  if (!weekGym.length && !history.some(inWeek)) {
    return { monday, end, items: [], empty: true, workouts: 0 };
  }

  // 1. Progress: lifts that beat last time, and records.
  const rates = beatRates(history).filter(r => inWeek(r.entry));
  const beat = rates.reduce((n, r) => n + r.beat, 0);
  const total = rates.reduce((n, r) => n + r.total, 0);
  const prs = gamify(history, weights, profile, end, skips).prList.filter(p => p.date >= monday && p.date <= end);
  if (total >= 3) {
    const share = beat / total;
    const recNames = [...new Set(prs.map(p => p.name))];
    const recs = prs.length ? ` ${prs.length} ${prs.length === 1 ? "record" : "records"}, ${recNames.length > 2 ? `for example ${list(recNames.slice(0, 2))}` : `on ${list(recNames)}`}.` : "";
    if (share >= 0.5 || prs.length >= 2) {
      add(60 + Math.min(prs.length, 3) * 2, "good", "📈", `${beat} of ${total} lifts beat last time`, `More weight or more reps than the session before.${recs}`, "Keep the same rhythm: the app raises the weight when you hit the top of the range on every set.");
    } else if (share < 0.25 && total >= 5) {
      add(58, "warn", "📉", `Only ${beat} of ${total} lifts beat last time`, `Most lifts matched or fell short of the previous session.${recs}`, "One slow week is normal. If next week looks the same, sleep and food are the first things to check, then take a light day.");
    } else {
      add(25, "info", "📊", `${beat} of ${total} lifts beat last time`, recs ? recs.trim() : "Steady week: some lifts went up, the rest held.", "Aim to beat at least one number in every exercise: a rep counts too.");
    }
  }

  // 2. Pain noted more than once in 4 weeks.
  const pains = gym4.filter(e => e.feel && e.feel.pain);
  if (pains.length >= 2 && pains.some(inWeek)) {
    const names = [...new Set(pains.map(e => e.name))];
    const notes = pains.map(e => e.feel.note).filter(Boolean).slice(-2);
    add(100, "warn", "🩹", `Pain noted ${pains.length}× in 4 weeks`, `In ${list(names)}${notes.length ? ` (“${notes.join("”, “")}”)` : ""}.`, "Find the exercise that hurts and swap it in the Program tab. If the same spot keeps hurting, get it checked.");
  }

  // 3. Effort climbing: this week felt clearly harder than the 3 weeks before.
  const rated = e => e.feel && e.feel.effort;
  const weekRated = weekGym.filter(rated);
  const prevRated = gym4.filter(e => !inWeek(e) && rated(e));
  if (weekRated.length >= 2 && prevRated.length >= 3) {
    const avg = a => a.reduce((n, e) => n + e.feel.effort, 0) / a.length;
    const now = avg(weekRated), before = avg(prevRated);
    if (now >= 3 && now - before >= 0.7) {
      const poor = weekRated.filter(e => e.feel.sleep === "poor").length;
      add(80, "warn", "🥵", "Workouts felt harder", `Average effort ${EFFORT[Math.round(now)].toLowerCase()}, the 3 weeks before ${EFFORT[Math.round(before)].toLowerCase()}.${poor ? ` Poor sleep before ${poor} of ${weekRated.length}.` : ""}`, "Make the next workout a light day (offered at the start when 2 in a row feel very hard), and keep sleep at 7–9 h.");
    } else if (now <= 1.5 && weekRated.length >= 2 && total >= 3 && beat / total >= 0.5) {
      add(40, "info", "🪶", "Workouts felt easy and lifts still went up", `Average effort ${EFFORT[Math.round(now)].toLowerCase()} this week.`, "You have room to push: take the bigger weight step the app offers, and stop sets with 1–2 reps left instead of 3.");
    }
  }

  // 4. Weight out of the rep range: all sets well under the bottom, or well over the top.
  const off = [];
  for (const e of weekGym.filter(x => !x.light)) {
    for (const ex of e.exercises) {
      const range = ranges[ex.name];
      if (!range || /s$/.test(range) || isAssisted(ex.name) || !ex.sets.length || !ex.sets.every(s => s.kg > 0)) continue;
      const lo = bottomReps(range), hi = topReps(range);
      const max = Math.max(...ex.sets.map(s => s.reps)), min = Math.min(...ex.sets.map(s => s.reps));
      if (max < lo - 1) off.push({ name: ex.name, heavy: true, range, reps: `${min === max ? max : `${min}–${max}`}` });
      else if (min >= hi + 4) off.push({ name: ex.name, heavy: false, range, reps: `${min === max ? max : `${min}–${max}`}` });
    }
  }
  const heavy = [...new Map(off.filter(o => o.heavy).map(o => [o.name, o])).values()];
  const light = [...new Map(off.filter(o => !o.heavy).map(o => [o.name, o])).values()];
  if (heavy.length) {
    const o = heavy[0];
    add(70, "warn", "🏋️", `${list(heavy.slice(0, 2).map(x => x.name))}: weight too heavy`, `${o.reps} reps per set on ${o.name}, the range is ${o.range}.`, "Drop 5–10 % so every set lands in the range. Reps in the range build more muscle than grinding too few.");
  }
  if (light.length) {
    const o = light[0];
    add(50, "info", "🪶", `${list(light.slice(0, 2).map(x => x.name))}: weight too light`, `${o.reps} reps per set on ${o.name}, the range is ${o.range}.`, "Add weight in a bigger step next time (2 steps instead of 1), so you land back in the range.");
  }

  // 5. Stuck lifts: done this week, no gain over the last 3 sessions compared with the best before.
  const prog = progressHistory(history);
  const stuck = [];
  for (const name of new Set(weekGym.flatMap(e => e.exercises.map(x => x.name)))) {
    if (ranges[name] && /s$/.test(ranges[name])) continue;
    const perf = performances(prog, name);
    if (perf.length < 4) continue;
    // Sessions since the last one that beat every session before it.
    let best = perf[0].e1rm, lastGain = 0;
    perf.forEach((p, i) => { if (i && p.e1rm > best + 0.01) { best = p.e1rm; lastGain = i; } });
    const sessions = perf.length - 1 - lastGain;
    if (best > 0 && sessions >= 3) stuck.push({ name, sessions });
  }
  if (stuck.length) {
    stuck.sort((a, b) => b.sessions - a.sessions);
    const top = stuck.slice(0, 3);
    const long = top[0].sessions >= 6;
    const tired = weekRated.some(e => e.feel.effort >= 3 && (e.feel.sleep === "poor" || e.feel.energy === "tired"));
    add(62, "warn", "⏸️", `${stuck.length} ${stuck.length === 1 ? "lift has" : "lifts have"} stopped going up`, `${list(top.map(s => `${s.name} (${s.sessions} sessions)`))} without beating the earlier best.`,
      long ? "6 or more sessions stuck: swap that exercise for an alternative in the Program tab; a new movement usually restarts progress."
        : tired ? "Your ratings show poor sleep or low energy on hard days. Recovery is the likely brake, not the program."
          : "The app drops the weight about 10 % after 3 stuck sessions and builds back. Log every set honestly so it can tell.");
  }

  // 6. Muscle balance: sets done vs planned per group, day by day over the last 4 weeks.
  const base = buildProgram(profile);
  const regular = base.workouts.filter(w => !w.extra);
  const start = gym.length && gym[0].date > from4 ? gym[0].date : from4;
  const plan = {}, planTimes = {};
  let planDays = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const c = (opts.dayPlans || {})[d];
    const id = c !== undefined ? c : base.week[(new Date(d + "T12:00:00").getDay() + 6) % 7].workoutId;
    const w = id && regular.find(x => x.id === id);
    if (!w) continue;
    planDays++;
    planTimes[w.id] = (planTimes[w.id] || 0) + 1;
    for (const ex of w.exercises) {
      const g = groupOf(ex.pattern);
      if (g) plan[g] = (plan[g] || 0) + ex.sets;
    }
  }
  if (planDays >= 6 && gym4.length >= 4) {
    const done = {};
    for (const e of gym4) for (const ex of e.exercises) {
      const g = groupOf(ex.pattern);
      if (g) done[g] = (done[g] || 0) + ex.sets.length;
    }
    const rows = Object.keys(plan).map(g => ({ g, done: done[g] || 0, plan: plan[g], ratio: (done[g] || 0) / plan[g] }));
    rows.sort((a, b) => a.ratio - b.ratio);
    const low = rows[0], high = rows[rows.length - 1];
    if (low && high && low.ratio < 0.7 && high.ratio - low.ratio >= 0.25) {
      // The workout that holds most of this group's sets: was it skipped, or were sets dropped?
      const holder = regular.map(w => ({ w, n: w.exercises.filter(ex => groupOf(ex.pattern) === low.g).length })).sort((a, b) => b.n - a.n)[0];
      const plannedTimes = planTimes[holder.w.id] || 0;
      const doneTimes = gym4.filter(e => e.workoutId === holder.w.id).length;
      const why = doneTimes < plannedTimes
        ? `${holder.w.name} was done ${doneTimes} of ${plannedTimes} planned times. When a week gets busy, do that one first.`
        : "The workouts happen, but sets get dropped. Finish all sets, or swap the exercise you skip most.";
      const weeks = Math.max(1, Math.round(((new Date(end) - new Date(start)) / 86400000 + 1) / 7));
      add(55, "warn", "⚖️", `${MUSCLE_GROUPS[low.g].label}: fewer sets than planned`, `${low.done} of ${low.plan} planned sets in the last ${weeks} ${weeks === 1 ? "week" : "weeks"} (${pct(low.ratio)}). ${MUSCLE_GROUPS[high.g].label}: ${high.done} of ${high.plan} (${pct(high.ratio)}).`, why);
    }
  }

  // 7. Your own patterns over 8 weeks: poor sleep, and a hike the day before.
  const from8 = addDays(monday, -49);
  const rates8 = beatRates(history).filter(r => r.entry.date >= from8 && r.total);
  const outdoorDays = new Set(history.filter(e => e.outdoor).map(e => e.date));
  const factors = [
    { id: "sleep", test: r => r.entry.feel && r.entry.feel.sleep === "poor", base: r => r.entry.feel && r.entry.feel.sleep && r.entry.feel.sleep !== "poor",
      title: "Poor sleep costs you reps", what: "after poor sleep", other: "after good or ok sleep",
      tip: "On a night of poor sleep, take a light day instead of chasing records. 7–9 h is the target." },
    { id: "hike", test: r => outdoorDays.has(addDays(r.entry.date, -1)), base: r => !outdoorDays.has(addDays(r.entry.date, -1)),
      title: "Lifts suffer the day after a hike", what: "the day after a hike or outdoor day", other: "on other days",
      tip: "Put a rest day between a long hike and the gym, or plan the upper-body workout for that day." },
  ];
  for (const f of factors) {
    const a = rates8.filter(f.test), b = rates8.filter(f.base);
    if (a.length < 3 || b.length < 3) continue;
    const ra = a.reduce((n, r) => n + r.beat, 0) / a.reduce((n, r) => n + r.total, 0);
    const rb = b.reduce((n, r) => n + r.beat, 0) / b.reduce((n, r) => n + r.total, 0);
    if (rb - ra >= 0.25) {
      add(52, "info", f.id === "sleep" ? "😴" : "🥾", f.title, `You beat last time in ${pct(ra)} of lifts ${f.what} (${a.length} workouts), ${pct(rb)} ${f.other} (${b.length}). Last 8 weeks.`, f.tip);
    }
  }

  // 8. Body weight trend against the goal.
  const recentW = weights.filter(w => w.date >= addDays(end, -35));
  if (recentW.length >= 3) {
    const first = recentW[0], last = recentW[recentW.length - 1];
    const days = (new Date(last.date) - new Date(first.date)) / 86400000;
    if (days >= 14) {
      const perWeek = ((last.kg - first.kg) / first.kg) * 100 / (days / 7);
      const rate = `${perWeek >= 0 ? "+" : "−"}${Math.abs(perWeek).toFixed(2)} % a week (${last.kg - first.kg >= 0 ? "+" : "−"}${Math.abs(last.kg - first.kg).toFixed(1)} kg in ${Math.round(days / 7)} weeks)`;
      let w = null;
      if (profile.goal === "muscle") {
        if (perWeek < -0.1) w = ["warn", "Losing weight while building muscle", "Muscle grows best with a small surplus. Add about 200–300 kcal a day, for example an extra meal with protein."];
        else if (perWeek > 0.6) w = ["warn", "Gaining weight fast", "Above about 0.5 % a week most of the gain is fat. Eat a little less, about 200 kcal a day."];
        else if (perWeek >= 0.1) w = ["good", "Body weight is going up at a good pace", "0.25–0.5 % a week is the usual target for building muscle. Keep it there."];
      } else if (profile.goal === "fatloss") {
        if (perWeek > 0.1) w = ["warn", "Weight is going up, not down", "To lose fat, eat about 300–500 kcal a day less than now. Keep protein high so the muscle stays."];
        else if (perWeek < -1.1) w = ["warn", "Losing weight fast", "Faster than about 1 % a week costs muscle. Eat a little more."];
        else if (perWeek <= -0.4) w = ["good", "Losing weight at a good pace", "0.5–1 % a week keeps muscle while fat goes. Keep it there."];
      }
      if (w) add(w[0] === "warn" ? 45 : 35, w[0], "⚖️", w[1], `Body weight ${rate}.`, w[2]);
    }
  } else if (weekGym.length && profile.goal !== "general" && (!weights.length || weights[weights.length - 1].date < addDays(end, -21))) {
    add(15, "info", "⚖️", "No body weight in 3 weeks", "Without it the app cannot tell if your eating fits your goal.", "Weigh yourself once a week, in the morning, and log it in Progress > Week.");
  }

  // 9. Planned workouts this week (only for a finished week).
  const weekOver = addDays(monday, 6) < today;
  const planned = base.week.filter(d => d.workoutId).length;
  const excused = skips.filter(s => s.date >= monday && s.date <= end && ["sick", "injury"].includes(s.reason)).length;
  if (weekOver && planned) {
    if (weekGym.length >= planned) add(38, "good", "✅", `All ${planned} planned workouts done`, `${weekGym.length} gym workouts this week.`, "Consistency is what makes the program work. Same again next week.");
    else if (weekGym.length + excused < planned) {
      const doneIds = new Set(weekGym.map(e => e.workoutId));
      const missed = [...new Set(base.week.filter(d => d.workoutId && !doneIds.has(d.workoutId)).map(d => regular.find(w => w.id === d.workoutId).name))];
      add(planned - weekGym.length >= 2 ? 48 : 30, "warn", "📅", `${weekGym.length} of ${planned} planned workouts`, missed.length ? `Not done: ${list(missed)}.` : "Fewer gym days than planned.", "On a busy day, do only the first 2–3 exercises: 30 minutes keeps the habit and most of the progress.");
    }
  }

  // 10. Workouts take much longer than planned.
  const timed = gym4.filter(e => !e.cardio && e.minutes);
  if (timed.length >= 4) {
    const avg = timed.reduce((n, e) => n + e.minutes, 0) / timed.length;
    if (avg >= profile.sessionMin * 1.3) {
      add(28, "info", "⏱️", `Workouts take ${Math.round(avg)} min, planned ${profile.sessionMin}`, `Average of your last ${timed.length} gym workouts without cardio.`, "Start the next set when the rest timer ends. If the long sessions suit you, set the session length in Profile so the plan matches.");
    }
  }

  // Pick 3: highest scores, but keep one good-news item when there is one.
  out.sort((a, b) => b.score - a.score);
  let items = out.slice(0, 3);
  const good = out.find(x => x.tone === "good");
  if (good && !items.includes(good)) items = [...items.slice(0, 2), good];
  return { monday, end, items, workouts: weekGym.length, beat, total, prs: prs.length, sets: weekGym.reduce((n, e) => n + e.exercises.reduce((m, x) => m + x.sets.length, 0), 0) };
}

if (typeof module !== "undefined") module.exports = { weeklyInsights, beatRates, groupOf, MUSCLE_GROUPS };

// ---------- UI (browser only) ----------

let insightWeek = null; // Monday shown in Progress > Week, null = default

function insightRanges() {
  const r = {};
  for (const w of program().workouts) for (const ex of w.exercises) r[ex.name] = ex.reps;
  return r;
}

function insightsFor(monday) {
  return weeklyInsights(monday, { profile: state.profile, history: state.history, weights: state.weights, skips: state.skips, dayPlans: state.dayPlans || {}, today: todayISO(), ranges: insightRanges() });
}

// Monday to Wednesday the new week has little data, so show last week by default.
function defaultInsightWeek() {
  const now = todayISO();
  const mon = mondayOf(now);
  return todayIndex() <= 2 ? addDays(mon, -7) : mon;
}

function insightCard() {
  const now = todayISO();
  const thisMon = mondayOf(now);
  const mon = insightWeek || defaultInsightWeek();
  const r = insightsFor(mon);
  const label = mon === thisMon ? "This week so far" : mon === addDays(thisMon, -7) ? "Last week" : `Week of ${fmtDate(mon)}`;
  const first = state.history.length ? mondayOf(state.history[0].date) : thisMon;
  const canPrev = mon > first, canNext = mon < thisMon;
  const body = r.items.length
    ? r.items.map(i => `<div class="insight ${i.tone}">
        <span class="ins-icon">${i.icon}</span>
        <div><b>${esc(i.title)}</b><p class="muted small">${esc(i.text)}</p><p class="tip small">${esc(i.tip)}</p></div>
      </div>`).join("")
    : `<p class="muted small">${r.empty ? "Nothing logged this week yet." : "Not enough data yet. Insights appear after a few workouts."}</p>`;
  return `<div class="card insights">
      <div class="ins-head">
        <button id="ins-prev" ${canPrev ? "" : "disabled"} aria-label="Previous week">‹</button>
        <h3>Insights · ${label}</h3>
        <button id="ins-next" ${canNext ? "" : "disabled"} aria-label="Next week">›</button>
      </div>
      ${body}
    </div>`;
}

function bindInsightCard() {
  const nav = n => () => { insightWeek = addDays(insightWeek || defaultInsightWeek(), 7 * n); const y = window.scrollY; render(); window.scrollTo(0, y); };
  const p = document.getElementById("ins-prev");
  if (p) p.onclick = nav(-1);
  const n = document.getElementById("ins-next");
  if (n) n.onclick = nav(1);
}

// Today tab, Monday to Wednesday: last week's insights until opened.
function insightNudge() {
  if (todayIndex() > 2) return "";
  const last = addDays(mondayOf(todayISO()), -7);
  if (state.insightsSeen === last) return "";
  const r = insightsFor(last);
  if (!r.items.length) return "";
  return `<button class="card quest-mini recap" id="insight-card">
      <div class="top"><b>💡 Last week: ${r.items.length} ${r.items.length === 1 ? "insight" : "insights"}</b><span>›</span></div>
      <div class="muted small">${r.items[0].icon} ${esc(r.items[0].title)}${r.items.length > 1 ? ` and ${r.items.length - 1} more` : ""}</div>
    </button>`;
}

function bindInsightNudge() {
  const c = document.getElementById("insight-card");
  if (c) c.onclick = () => {
    const last = addDays(mondayOf(todayISO()), -7);
    state.insightsSeen = last;
    save();
    insightWeek = last;
    tab = "progress";
    progressView = "overview";
    render();
  };
}
