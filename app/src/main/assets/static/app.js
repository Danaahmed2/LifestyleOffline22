/* Lifestyle & Habits front end. Modern Glassmorphism + Bento Grid + Extra Features. */
"use strict";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (v) => (v == null ? "–" : Math.round(v * 100) + "%");
const n1 = (v) => (v == null ? "–" : (Math.round(v * 10) / 10).toString());
const fmtDate = (s) => (s ? new Date(s + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "–");

const state = { uid: null, user: null, health: null, ref: null };

function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; }
}

/* ----------------------------------------------------------------- Theme Toggle */
function applyTheme(mode) {
  const isLight = mode === "light";
  document.body.classList.toggle("light", isLight);
  store("lh_theme", isLight ? "light" : "dark");
  const icon = isLight ? "🌙" : "☀️";
  if ($("#themeQuickBtn")) $("#themeQuickBtn").textContent = icon;
  if ($("#themeAuthBtn")) $("#themeAuthBtn").textContent = icon;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", isLight ? "#f4f7fb" : "#090d16");
}
function toggleTheme() {
  applyTheme(document.body.classList.contains("light") ? "dark" : "light");
}
applyTheme(store("lh_theme") || "dark");
if ($("#themeQuickBtn")) $("#themeQuickBtn").addEventListener("click", toggleTheme);
if ($("#themeAuthBtn")) $("#themeAuthBtn").addEventListener("click", toggleTheme);

/* ----------------------------------------------------------------- API & Helpers */
async function api(path, opts = {}) {
  const init = { method: opts.method || "GET", headers: { "Content-Type": "application/json" } };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  let res;
  try { res = await fetch("/api" + path, init); }
  catch (e) { throw new Error("Cannot reach the server."); }
  let data = null;
  try { data = await res.json(); } catch (e) { /* ignore */ }
  if (res.status === 401 && !path.startsWith("/auth/")) { showAuth(); }
  if (!res.ok) {
    const err = new Error((data && data.error) || res.statusText);
    err.status = res.status; err.code = data && data.code;
    throw err;
  }
  return data;
}

let toastTimer;
function toast(msg, isErr) {
  const t = $("#toast");
  t.textContent = msg; t.classList.toggle("err", !!isErr); t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 6000 : 3500);
}

function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { if (v !== "") o[k] = v; });
  return o;
}

function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function todayIso() { return addDays(new Date().toISOString().slice(0, 10), 0); }
function nextLogDate(ref, days) { return days > 0 && ref ? addDays(ref, 1) : todayIso(); }

/* ----------------------------------------------------------------- Wellness Score & Smart Coach */
function computeWellnessScore(t) {
  if (!t) return { score: 0, label: "No data", desc: "Log your first check-in to unlock your daily wellness score." };
  const sleepPts = Math.min(30, (Math.min(t.sleep_hours || 0, 8) / 8) * 30);
  const habitPts = ((t.habits_done || 0) / Math.max(1, t.habits_total || 5)) * 35;
  const moodPts = ((t.mood_score || 5) / 10) * 15;
  const prodPts = ((t.productivity_rating || 5) / 10) * 20;
  const score = Math.round(sleepPts + habitPts + moodPts + prodPts);
  const label = score >= 80 ? "Peak Flow" : score >= 60 ? "Balanced" : score >= 40 ? "Needs Boost" : "Low Energy";
  const desc = score >= 80 ? "Awesome balance across sleep, habits, and focus!"
    : score >= 60 ? "Solid day! One small habit tweak can push you into Peak Flow."
    : "Take it easy and prioritize 7+ hours of sleep tonight.";
  return { score, label, desc };
}

function buildSmartCoach(series, today) {
  if (!series || !series.length) {
    return { title: "Welcome to Smart Coach", tip: "Log your daily sleep and habits in Sleep Tracker so I can analyze your 3-day trends." };
  }
  const recent = series.slice(-3);
  const avgProd = recent.reduce((a, b) => a + (b.productivity_rating || 0), 0) / recent.length;
  const avgMood = recent.reduce((a, b) => a + (b.mood_score || 0), 0) / recent.length;
  if (today && today.sleep_hours < 6.5) {
    return { title: "Recovery Priority", tip: `You slept ${n1(today.sleep_hours)}h recently. Aiming for bedtime before 11:30 PM tonight will boost tomorrow's focus.` };
  }
  if (today && today.habits_done <= 2) {
    return { title: "Quick Habit Win", tip: `You hit ${today.habits_done}/5 habits on your latest day. Focus on just two easy wins today: 7,500 steps and keeping caffeine under 200 mg.` };
  }
  if (avgProd >= 7 && avgMood >= 7) {
    return { title: "Momentum Streak", tip: `Your 3-day average productivity is ${n1(avgProd)}/10! Keep your current sleep schedule locked in.` };
  }
  return { title: "Steady Progress", tip: `Your 3-day mood average is ${n1(avgMood)}/10. Adding a 30-minute walk or workout today is your highest-leverage move.` };
}

/* ----------------------------------------------------------------- Charts (inline SVG) */
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }

function lineChart({ labels, series, min = 0, max, ref, label }) {
  const W = 640, H = 230, L = 36, R = 14, T = 14, B = 28;
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  if (!all.length) return '<div class="empty">No data yet.</div>';
  const hi = max != null ? max : niceMax(Math.max(...all));
  const x = (i) => L + (labels.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v) => T + (1 - (v - min) / (hi - min)) * (H - T - B);
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = min + ((hi - min) * k) / 4;
    g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${n1(v)}</text>`;
  }
  const step = Math.max(1, Math.ceil(labels.length / 6));
  const lastIdx = labels.length - 1, lastShown = lastIdx - (lastIdx % step);
  labels.forEach((lb, i) => {
    if (i % step === 0) g += `<text x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : "middle"}">${esc(lb)}</text>`;
  });
  if (lastIdx % step !== 0 && lastIdx - lastShown >= step * 0.7) g += `<text x="${x(lastIdx)}" y="${H - 8}" text-anchor="end">${esc(labels[lastIdx])}</text>`;
  if (ref != null) g += `<line class="ref-line" x1="${L}" x2="${W - R}" y1="${y(ref.value)}" y2="${y(ref.value)}"/><text x="${W - R}" y="${y(ref.value) - 5}" text-anchor="end" style="fill:var(--warn)">${esc(ref.label)}</text>`;
  series.forEach((s) => {
    let d = "";
    s.values.forEach((v, i) => { if (v != null) d += (d ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1); });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    s.values.forEach((v, i) => { if (v != null && (labels.length <= 16 || i === labels.length - 1)) g += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${s.color}"><title>${esc(s.name)} ${esc(labels[i])}: ${n1(v)}</title></circle>`; });
  });
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>` : "";
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${g}</svg>${legend}`;
}

function barChart({ items, max, fmt = n1, label, ref }) {
  const W = 640, H = 220, L = 44, R = 10, T = 22, B = 32;
  if (!items.length) return '<div class="empty">No data yet.</div>';
  const lstep = items.length > 8 ? Math.ceil(items.length / 6) : 1;
  const showVals = items.length <= 8;
  const hi = max != null ? max : niceMax(Math.max(...items.map((i) => i.value || 0)));
  const bw = (W - L - R) / items.length;
  const y = (v) => T + (1 - v / hi) * (H - T - B);
  let g = "";
  for (let k = 0; k <= 4; k++) { const v = (hi * k) / 4; g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 5}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`; }
  items.forEach((it, i) => {
    const x0 = L + i * bw + bw * 0.18, w = bw * 0.64, v = it.value || 0;
    g += `<rect x="${x0}" y="${y(v)}" width="${w}" height="${Math.max(0, y(0) - y(v))}" rx="6" fill="${it.color || "var(--accent)"}"><title>${esc(it.label)}: ${fmt(v)}</title></rect>`;
    if (showVals) g += `<text x="${x0 + w / 2}" y="${y(v) - 5}" text-anchor="middle" style="fill:var(--text)">${fmt(v)}</text>`;
    if (i % lstep === 0) g += `<text x="${x0 + w / 2}" y="${H - 12}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  if (ref != null) g += `<line class="ref-line" x1="${L}" x2="${W - R}" y1="${y(ref.value)}" y2="${y(ref.value)}"/><text x="${L + 6}" y="${y(ref.value) - 6}" style="fill:var(--warn);font-weight:600">${esc(ref.label)}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${g}</svg>`;
}

function progressBar(value, cls = "") { return `<div class="bar ${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(value * 100)}"><i style="width:${Math.max(0, Math.min(1, value)) * 100}%"></i></div>`; }
function dots(last7) { return `<span class="dots" aria-label="Last 7 days">${last7.map((v) => `<i class="${v === 1 ? "y" : v === 0 ? "n" : ""}"></i>`).join("")}</span>`; }
function statusPill(s) { const m = { achieved: ["good", "Achieved"], on_track: ["good", "On track"], at_risk: ["warn", "At risk"], missed: ["bad", "Missed"] }[s] || ["", s]; return `<span class="pill ${m[0]}">${m[1]}</span>`; }
function classPill(c) { const m = { High: "good", Moderate: "warn", Low: "bad" }[c] || ""; return `<span class="pill ${m}">${esc(c)}</span>`; }
function head(title, sub, extra = "") { return `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ""}</div>${extra}</div>`; }

/* ----------------------------------------------------------------- Screens */
const screens = {};

screens.dashboard = async (v) => {
  const d = await api("/dashboard?user_id=" + state.uid);
  state.ref = d.ref_date;
  const t = d.today;
  const well = computeWellnessScore(t);
  const coach = buildSmartCoach(d.series, t);
  const circ = 2 * Math.PI * 44;
  const dashOffset = circ - (well.score / 100) * circ;

  const labels = d.series.map((s) => fmtDate(s.date));
  const habitsHtml = d.habits.length ? d.habits.map((h) => `<div class="item"><div><div class="title">${esc(h.name)}</div><div class="meta">Streak ${h.current_streak} day(s) · best ${h.best_streak}</div></div>${dots(h.last7)}</div>`).join("") : '<div class="empty">No habits yet.</div>';
  const preds = d.latest_predictions || {};
  const hp = preds.habit_adherence && preds.habit_adherence.output;
  const pp = preds.productivity && preds.productivity.output;

  v.innerHTML = head("Dashboard", d.days_logged ? "Latest data: " + fmtDate(d.ref_date) + " · " + d.days_logged + " logged days" : "Add your first daily check-in in Sleep Tracker.") + `
  <div class="grid bento-hero">
    <div class="card wellness-card">
      <div class="ring-wrap">
        <svg viewBox="0 0 100 100">
          <defs><linearGradient id="wellnessGrad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#06b6d4"/></linearGradient></defs>
          <circle class="ring-bg" cx="50" cy="50" r="44"/>
          <circle class="ring-fg" cx="50" cy="50" r="44" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}"/>
        </svg>
        <div class="ring-center"><span class="ring-score">${well.score}</span><span class="ring-label">/ 100</span></div>
      </div>
      <div style="flex:1;min-width:180px">
        <span class="pill acc">Daily Wellness Score</span>
        <h2 style="margin:6px 0 4px">${esc(well.label)}</h2>
        <p class="note" style="margin:0">${esc(well.desc)}</p>
      </div>
    </div>
    <div class="card coach-card">
      <div class="coach-badge">✨ Smart Coach Insight</div>
      <h2 style="margin-bottom:6px">${esc(coach.title)}</h2>
      <p style="margin:0;font-size:0.92rem">${esc(coach.tip)}</p>
    </div>
  </div>

  <div class="grid g4" style="margin-top:16px">
    <div class="card stat"><div class="label">Sleep</div><div class="value">${t ? n1(t.sleep_hours) + " h" : "–"}</div><div class="sub">${t ? "Goal: 7 h or more" : "No check-in yet"}</div></div>
    <div class="card stat"><div class="label">Steps</div><div class="value">${t ? Number(t.steps).toLocaleString() : "–"}</div><div class="sub">Goal: 7,500</div></div>
    <div class="card stat"><div class="label">Habits done</div><div class="value">${t ? t.habits_done + " / " + t.habits_total : "–"}</div><div class="sub">on the latest day</div></div>
    <div class="card stat"><div class="label">Productivity</div><div class="value">${t ? t.productivity_rating + " / 10" : "–"}</div><div class="sub">${t ? classPill(t.productivity_class) : ""}</div></div>
  </div>

  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Mood and productivity, last 14 days</h2>${lineChart({ labels, min: 0, max: 10, label: "Mood and productivity over the last 14 days", series: [
      { name: "Productivity", color: "var(--accent)", values: d.series.map((s) => s.productivity_rating) },
      { name: "Mood", color: "var(--good)", values: d.series.map((s) => s.mood_score) }] })}</div>
    <div class="card"><h2>Habit completion by week</h2>${barChart({ label: "Habit completion by week", max: 1, fmt: (x) => Math.round(x * 100) + "%", items: d.weekly.map((w) => ({ label: fmtDate(w.week_start), value: w.habit_rate, color: w.complete ? "var(--accent)" : "var(--line)" })) })}<p class="note">Muted bars are weeks with fewer than 7 logged days.</p></div>
  </div>

  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Habits</h2><div class="list">${habitsHtml}</div></div>
    <div class="grid" style="align-content:start">
      <div class="card"><h2>Tasks</h2><p style="margin:0">${d.tasks.pending} pending${d.tasks.overdue ? ` · <span class="pill bad">${d.tasks.overdue} overdue</span>` : ""}</p>
        <div class="list" style="margin-top:10px">${d.tasks.next.map((k) => `<div class="item"><span>${esc(k.title)}</span><span class="meta">${k.due_date ? fmtDate(k.due_date) : "no date"}</span></div>`).join("") || '<div class="empty">Nothing pending.</div>'}</div></div>
      <div class="card"><h2>Goals</h2><div class="list">${d.goals.map((g) => `<div><div class="inline" style="justify-content:space-between;margin-bottom:6px"><strong>${esc(g.title)}</strong>${statusPill(g.status)}</div>${progressBar(g.progress_pct)}</div>`).join("") || '<div class="empty">No goals yet.</div>'}</div></div>
      <div class="card"><h2>Latest AI predictions</h2>
        ${hp ? `<p style="margin:0 0 6px">Next week habit completion: <strong>${pct(hp.predicted_habit_rate)}</strong> (${esc(hp.trend)})</p>` : ""}
        ${pp ? `<p style="margin:0">Productivity class: ${classPill(pp.label)}</p>` : ""}
        ${!hp && !pp ? '<p class="note" style="margin:0">Open AI Predictions to generate them.</p>' : ""}</div>
    </div>
  </div>`;
};

screens.sleep = async (v) => {
  const [logs, dash] = await Promise.all([api("/daily-log?user_id=" + state.uid + "&limit=30"), api("/dashboard?user_id=" + state.uid)]);
  state.ref = dash.ref_date;
  const rows = logs.logs;
  const last = rows.slice(-14);
  const defDate = nextLogDate(dash.ref_date, dash.days_logged);
  v.innerHTML = head("Sleep Tracker", "One daily check-in feeds your habits, analytics and AI predictions.") + `
  <div class="card"><h2>Daily check-in</h2>
    <form id="logForm" class="stack">
      <div class="formgrid">
        <label>Date<input type="date" name="log_date" value="${defDate}" required></label>
        <label>Bedtime<input type="time" name="bedtime" value="23:30" required></label>
        <label>Sleep hours<input type="number" name="sleep_hours" step="0.1" min="0" max="24" value="7" required></label>
        <label>Screen time (h)<input type="number" name="screen_time_hours" step="0.1" min="0" max="24" value="6" required></label>
        <label>Steps<input type="number" name="steps" min="0" max="100000" value="6000" required></label>
        <label>Exercise (min)<input type="number" name="exercise_minutes" min="0" max="600" value="20" required></label>
        <label>Caffeine (mg)<input type="number" name="caffeine_mg" min="0" max="2000" value="150" required></label>
        <label>Mood (1-10)<input type="number" name="mood_score" step="0.1" min="1" max="10" value="6" required></label>
        <label>Productivity (1-10)<input type="number" name="productivity_rating" min="1" max="10" value="6" required></label>
      </div>
      <div class="actions"><button class="btn" type="submit">Save check-in</button></div>
    </form>
    <p class="note">Saving a date that already exists updates it.</p>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Sleep hours, last 14 days</h2>${barChart({ label: "Sleep hours over the last 14 days", max: 12, ref: { value: 7, label: "7 h goal" }, items: last.map((r) => ({ label: fmtDate(r.log_date), value: r.sleep_hours, color: r.sleep_hours >= 7 ? "var(--good)" : "var(--accent)" })) })}</div>
    <div class="card"><h2>Bedtime, last 14 days</h2>${lineChart({ label: "Bedtime over the last 14 days", labels: last.map((r) => fmtDate(r.log_date)), min: 0, max: 12, ref: { value: 6, label: "midnight" }, series: [{ name: "Hours after 6 PM", color: "var(--accent)", values: last.map((r) => r.bedtime_num) }] })}<p class="note">Hours after 6 PM, so 6 means midnight. Lower is earlier.</p></div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Recent logs</h2>${rows.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Bedtime</th><th>Sleep</th><th>Steps</th><th>Exercise</th><th>Caffeine</th><th>Mood</th><th>Productivity</th><th>Habits</th></tr></thead><tbody>${rows.slice().reverse().map((r) => `<tr><td>${esc(r.log_date)}</td><td>${esc(r.bedtime)}</td><td>${n1(r.sleep_hours)} h</td><td>${Number(r.steps).toLocaleString()}</td><td>${r.exercise_minutes} min</td><td>${r.caffeine_mg} mg</td><td>${n1(r.mood_score)}</td><td>${r.productivity_rating} ${classPill(r.productivity_class)}</td><td>${r.habits_done}/5</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No logs yet.</div>'}</div>`;
  $("#logForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = formData(e.target); body.user_id = state.uid;
    try { const r = await api("/daily-log", { method: "POST", body }); toast("Saved. You completed " + r.habits_done + " of 5 habits. Productivity: " + r.productivity_class + "."); render(); }
    catch (err) { toast(err.message, true); }
  });
};

screens.habits = async (v) => {
  const d = await api("/habits?user_id=" + state.uid);
  state.ref = d.ref_date;
  v.innerHTML = head("Habit Tracker", "Five habits are computed from your daily check-in. Add your own and tick them by hand.") + `
  <div class="card"><h2>Add a habit</h2>
    <form id="habitForm" class="inline"><label>Name<input name="name" required maxlength="80" placeholder="Read for 30 minutes"></label><button class="btn" type="submit">Add</button></form></div>
  <div class="list" style="margin-top:16px">${d.habits.map((h) => `
    <div class="card">
      <div class="inline" style="justify-content:space-between;align-items:center">
        <div><h3>${esc(h.name)}</h3><div class="meta note">${h.kind === "auto" ? "Computed automatically" : "Manual"}</div></div>
        <div>${dots(h.last7)}</div>
      </div>
      <div class="grid g4" style="margin-top:12px">
        <div class="stat"><div class="label">Current streak</div><div class="value">${h.current_streak}</div></div>
        <div class="stat"><div class="label">Best streak</div><div class="value">${h.best_streak}</div></div>
        <div class="stat"><div class="label">Last 30 days</div><div class="value">${pct(h.adherence_30d)}</div></div>
        <div class="stat"><div class="label">Total completions</div><div class="value">${h.total_completions}</div></div>
      </div>
      ${h.kind === "manual" ? `<div class="inline" style="margin-top:12px"><label>Date<input type="date" value="${nextLogDate(d.ref_date, 1)}" data-date="${h.id}"></label><button class="btn small" data-act="tick" data-id="${h.id}" data-v="1">Done</button><button class="btn ghost small" data-act="tick" data-id="${h.id}" data-v="0">Missed</button></div>` : ""}
    </div>`).join("") || '<div class="empty">No habits yet.</div>'}</div>`;
  $("#habitForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await api("/habits", { method: "POST", body: { user_id: state.uid, name: new FormData(e.target).get("name") } }); toast("Habit added."); render(); }
    catch (err) { toast(err.message, true); }
  });
  $$("[data-act=tick]", v).forEach((b) => b.addEventListener("click", async () => {
    const date = $(`[data-date="${b.dataset.id}"]`, v).value;
    try { await api("/habits/" + b.dataset.id + "/log", { method: "POST", body: { log_date: date, completed: b.dataset.v === "1" } }); toast("Saved."); render(); }
    catch (err) { toast(err.message, true); }
  }));
};

/* ----------------------------------------------------------------- Pomodoro Focus Timer + Tasks */
let pomoInterval = null;
let pomoSeconds = 25 * 60;
let pomoMode = "Focus (25m)";

screens.tasks = async (v) => {
  const d = await api("/tasks?user_id=" + state.uid);
  state.ref = d.ref_date;
  const pending = d.tasks.filter((t) => t.status === "pending");
  const done = d.tasks.filter((t) => t.status === "done");
  const fmtPomo = (sec) => String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");

  const row = (t) => `<div class="item ${t.status === "done" ? "done" : ""}">
      <div><div class="title">${esc(t.title)}</div><div class="meta">${t.due_date ? "Due " + fmtDate(t.due_date) : "No due date"} · ${esc(t.priority)} priority${t.postponed_times ? " · postponed " + t.postponed_times + "×" : ""}</div></div>
      <div class="inline">${t.overdue ? '<span class="pill bad">Overdue</span>' : ""}${t.status === "pending" ? `<button class="btn small" data-act="done" data-id="${t.id}">Done</button><button class="btn ghost small" data-act="postpone" data-id="${t.id}" data-due="${esc(t.due_date || d.ref_date)}">Postpone</button>` : ""}<button class="btn ghost small danger" data-act="del" data-id="${t.id}">Delete</button></div></div>`;

  v.innerHTML = head("Task Manager", "Use the Pomodoro focus timer to power through your pending tasks.") + `
  <div class="card pomo-box" style="margin-bottom:16px">
    <div>
      <span class="pill acc" id="pomoLabel">${esc(pomoMode)}</span>
      <div class="pomo-time" id="pomoDisplay">${fmtPomo(pomoSeconds)}</div>
      <div class="note">Deep work sprint timer</div>
    </div>
    <div class="pomo-controls">
      <button class="btn small" id="pomoStart" type="button">Start</button>
      <button class="btn ghost small" id="pomoPause" type="button">Pause</button>
      <button class="btn ghost small" id="pomoWork" type="button">25m Focus</button>
      <button class="btn ghost small" id="pomoBreak" type="button">5m Break</button>
    </div>
  </div>
  <div class="card"><h2>New task</h2>
    <form id="taskForm" class="inline">
      <label style="flex:3 1 220px">Title<input name="title" required maxlength="120"></label>
      <label>Due date<input type="date" name="due_date"></label>
      <label>Priority<select name="priority"><option value="medium">Medium</option><option value="high">High</option><option value="low">Low</option></select></label>
      <button class="btn" type="submit">Add</button></form></div>
  <div class="card" style="margin-top:16px"><h2>Pending (${pending.length})</h2><div class="list">${pending.map(row).join("") || '<div class="empty">Nothing pending.</div>'}</div></div>
  <div class="card" style="margin-top:16px"><h2>Completed (${done.length})</h2><div class="list">${done.map(row).join("") || '<div class="empty">Nothing completed yet.</div>'}</div></div>`;

  const updatePomoUI = () => {
    if ($("#pomoDisplay")) $("#pomoDisplay").textContent = fmtPomo(pomoSeconds);
    if ($("#pomoLabel")) $("#pomoLabel").textContent = pomoMode;
  };
  $("#pomoStart").addEventListener("click", () => {
    if (pomoInterval) return;
    pomoInterval = setInterval(() => {
      if (pomoSeconds > 0) { pomoSeconds--; updatePomoUI(); }
      else { clearInterval(pomoInterval); pomoInterval = null; toast("Timer finished! Great job."); }
    }, 1000);
  });
  $("#pomoPause").addEventListener("click", () => { clearInterval(pomoInterval); pomoInterval = null; });
  $("#pomoWork").addEventListener("click", () => { clearInterval(pomoInterval); pomoInterval = null; pomoSeconds = 25 * 60; pomoMode = "Focus (25m)"; updatePomoUI(); });
  $("#pomoBreak").addEventListener("click", () => { clearInterval(pomoInterval); pomoInterval = null; pomoSeconds = 5 * 60; pomoMode = "Break (5m)"; updatePomoUI(); });

  $("#taskForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const body = formData(e.target); body.user_id = state.uid;
    try { await api("/tasks", { method: "POST", body }); toast("Task added."); render(); } catch (err) { toast(err.message, true); }
  });
  $$("[data-act]", v).forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.id;
    try {
      if (b.dataset.act === "done") { await api("/tasks/" + id + "/complete", { method: "POST", body: {} }); toast("Task completed."); }
      if (b.dataset.act === "del") { if (!confirm("Delete this task?")) return; await api("/tasks/" + id, { method: "DELETE" }); toast("Deleted."); }
      if (b.dataset.act === "postpone") { const nd = prompt("New due date (YYYY-MM-DD):", addDays(b.dataset.due, 1)); if (!nd) return; await api("/tasks/" + id + "/postpone", { method: "POST", body: { new_due_date: nd } }); toast("Postponed."); }
      render();
    } catch (err) { toast(err.message, true); }
  }));
};

screens.goals = async (v) => {
  const d = await api("/goals?user_id=" + state.uid);
  const dash = await api("/dashboard?user_id=" + state.uid); state.ref = dash.ref_date;
  const start = nextLogDate(dash.ref_date, dash.days_logged);
  v.innerHTML = head("Goal Manager", "Set a target and a deadline. The app projects whether your current pace gets you there.") + `
  <div class="card"><h2>New goal</h2>
    <form id="goalForm" class="stack"><div class="formgrid">
      <label style="grid-column:span 2">Title<input name="title" required maxlength="100" placeholder="Run 100 km"></label>
      <label>Start value<input type="number" step="any" name="start_value" value="0"></label>
      <label>Target value<input type="number" step="any" name="target_value" required></label>
      <label>Unit<input name="unit" maxlength="20" placeholder="km"></label>
      <label>Start date<input type="date" name="start_date" value="${start}"></label>
      <label>Deadline<input type="date" name="deadline" value="${addDays(start, 30)}" required></label></div>
      <div class="actions"><button class="btn" type="submit">Create goal</button></div></form></div>
  <div class="grid g2" style="margin-top:16px">${d.goals.map((g) => `
    <div class="card"><div class="inline" style="justify-content:space-between;align-items:center"><h3>${esc(g.title)}</h3>${statusPill(g.status)}</div>
      <p class="big" style="margin:8px 0 2px">${pct(g.progress_pct)}</p>
      <p class="note" style="margin:0 0 8px">${n1(g.current_value)} of ${n1(g.target_value)} ${esc(g.unit || "")} · deadline ${fmtDate(g.deadline)} (${g.days_left} days left)</p>
      ${progressBar(g.progress_pct, g.status === "at_risk" ? "warn" : g.status === "missed" ? "bad" : "good")}
      <div class="callout ${g.status === "at_risk" ? "warn" : g.status === "missed" ? "bad" : ""}" style="margin-top:12px">${esc(g.message)}
        <div class="note">Pace: ${n1(g.pace_per_day)} ${esc(g.unit || "")}/day · projected at deadline: ${n1(g.projected_at_deadline)}${g.needed_per_day != null ? " · needed: " + n1(g.needed_per_day) + "/day" : ""}</div></div>
      ${g.history.length > 1 ? lineChart({ label: "Progress of " + g.title, labels: g.history.map((h) => fmtDate(h.date)), min: Math.min(0, g.start_value), max: Math.max(g.target_value, g.current_value), ref: { value: g.target_value, label: "target" }, series: [{ name: "Progress", color: "var(--accent)", values: g.history.map((h) => h.value) }] }) : ""}
      <form class="inline" data-goal="${g.id}" style="margin-top:12px"><label>Total so far<input type="number" step="any" name="value" required></label><label>Date<input type="date" name="log_date" value="${start}"></label><button class="btn small" type="submit">Update progress</button></form>
    </div>`).join("") || '<div class="empty">No goals yet.</div>'}</div>`;
  $("#goalForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const body = formData(e.target); body.user_id = state.uid;
    try { await api("/goals", { method: "POST", body }); toast("Goal created."); render(); } catch (err) { toast(err.message, true); }
  });
  $$("form[data-goal]", v).forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await api("/goals/" + f.dataset.goal + "/progress", { method: "POST", body: formData(f) }); toast("Progress updated."); render(); } catch (err) { toast(err.message, true); }
  }));
};

screens.analytics = async (v) => {
  const [a, logs] = await Promise.all([
    api("/analytics/productivity?user_id=" + state.uid),
    api("/daily-log?user_id=" + state.uid + "&limit=14")
  ]);
  const rows = logs.logs || [];
  const thisWk = rows.slice(-7);
  const lastWk = rows.slice(-14, -7);
  const avg = (arr, k) => arr.length ? arr.reduce((s, r) => s + (r[k] || 0), 0) / arr.length : 0;

  const wowHtml = thisWk.length ? `
    <div class="grid g4">
      <div class="stat"><div class="label">Sleep (This vs Last Wk)</div><div class="value">${n1(avg(thisWk, "sleep_hours"))} h</div><div class="sub">Last wk: ${lastWk.length ? n1(avg(lastWk, "sleep_hours")) + " h" : "–"}</div></div>
      <div class="stat"><div class="label">Steps (This vs Last Wk)</div><div class="value">${Math.round(avg(thisWk, "steps")).toLocaleString()}</div><div class="sub">Last wk: ${lastWk.length ? Math.round(avg(lastWk, "steps")).toLocaleString() : "–"}</div></div>
      <div class="stat"><div class="label">Productivity (This vs Last)</div><div class="value">${n1(avg(thisWk, "productivity_rating"))}</div><div class="sub">Last wk: ${lastWk.length ? n1(avg(lastWk, "productivity_rating")) : "–"}</div></div>
      <div class="stat"><div class="label">Habits/Day (This vs Last)</div><div class="value">${n1(avg(thisWk, "habits_done"))} / 5</div><div class="sub">Last wk: ${lastWk.length ? n1(avg(lastWk, "habits_done")) + " / 5" : "–"}</div></div>
    </div>` : '<div class="empty">Log at least a few days to see Week-over-Week comparison.</div>';

  const byDay = a.by_day.map((d) => ({ label: d.day.slice(0, 3), value: d.avg_productivity, color: d.day === a.best_day ? "var(--good)" : d.day === a.weakest_day ? "var(--bad)" : "var(--accent)" }));
  const byH = a.by_habits_done.map((h) => ({ label: h.habits_done + " habit" + (h.habits_done === 1 ? "" : "s"), value: h.avg_productivity }));
  const cc = a.class_counts, tot = cc.Low + cc.Moderate + cc.High;

  v.innerHTML = head("Productivity Analytics", a.note) + `
  <div class="card" style="margin-bottom:16px"><h2>Week-over-Week Comparison</h2>${wowHtml}</div>
  <div class="grid g2">
    <div class="card"><h2>Average productivity by weekday</h2>${barChart({ label: "Average productivity by weekday", max: 10, items: byDay })}
      <p class="note">Best day: <strong>${esc(a.best_day || "–")}</strong> · weakest: <strong>${esc(a.weakest_day || "–")}</strong>. Behaviour matters more than the day itself.</p></div>
    <div class="card"><h2>Productivity by number of habits done</h2>${barChart({ label: "Average productivity by number of habits done in a day", max: 10, items: byH })}
      <p class="note">Statistical correlation, not proof of causation.</p></div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Your productivity classes</h2>${tot ? ["High", "Moderate", "Low"].map((c) => `<div class="pbar" style="margin-bottom:8px"><span>${c}</span>${progressBar(cc[c] / tot, c === "High" ? "good" : c === "Moderate" ? "warn" : "bad")}<span class="num">${cc[c]}</span></div>`).join("") : '<div class="empty">No logged days yet.</div>'}
    <p class="note">Low = rating 1 to 4, Moderate = 5 to 6, High = 7 to 10.</p></div>
  <div class="card" style="margin-top:16px"><h2>Weekday details</h2><div class="scroll"><table><thead><tr><th>Day</th><th>Avg productivity</th><th>High days</th><th>Avg sleep</th></tr></thead><tbody>${a.by_day.map((d) => `<tr><td>${esc(d.day)}</td><td>${n1(d.avg_productivity)}</td><td>${pct(d.high_share)}</td><td>${n1(d.avg_sleep)} h</td></tr>`).join("")}</tbody></table></div></div>`;
};

function probRows(p) { return ["High", "Moderate", "Low"].map((c) => `<div class="pbar" style="margin-bottom:8px"><span>${c}</span>${progressBar(p[c] || 0, c === "High" ? "good" : c === "Moderate" ? "warn" : "bad")}<span class="num">${pct(p[c])}</span></div>`).join(""); }
function suggestionRows(s) { return s && s.length ? `<h3 style="margin:14px 0 8px">What would help most</h3><div class="list">${s.map((t) => `<div class="item"><span>${esc(t.change)}</span><span class="pill good">+${Math.round(t.delta * 100)} pts chance of a High day</span></div>`).join("")}</div>` : '<p class="note">No single small change moves the prediction much.</p>'; }
function modelError(err) { return `<div class="callout bad">${esc(err.message)}</div>`; }

screens.predictions = async (v) => {
  let m1 = "", m2 = "", latest = null;
  try { const r = await api("/predict/habit-adherence?user_id=" + state.uid);
    m1 = r.available ? `<p class="big" style="margin:0">${pct(r.predicted_habit_rate)}</p><p class="note" style="margin:4px 0 12px">expected habit completion for the week of ${fmtDate(r.target_week_start)}</p>
      <div class="pbar" style="margin-bottom:8px"><span>Last week</span>${progressBar(r.last_week_rate)}<span class="num">${pct(r.last_week_rate)}</span></div>
      <div class="pbar"><span>Predicted</span>${progressBar(r.predicted_habit_rate, r.trend === "down" ? "warn" : "good")}<span class="num">${pct(r.predicted_habit_rate)}</span></div>
      <p style="margin:12px 0 0">Trend: <span class="pill ${r.trend === "up" ? "good" : r.trend === "down" ? "warn" : ""}">${esc(r.trend)}</span> <span class="note">· based on ${r.weeks_used} complete week(s)</span></p>`
      : `<div class="callout">${esc(r.reason)}</div>`;
  } catch (e) { m1 = modelError(e); }
  try { const r = await api("/predict/productivity", { method: "POST", body: { user_id: state.uid } });
    m2 = r.available ? `<p class="note" style="margin:0">Based on your latest check-in</p><p class="verdict ${r.label}" style="margin:2px 0 12px">${esc(r.label)} productivity</p>${probRows(r.probabilities)}${suggestionRows(r.suggestions)}` : `<div class="callout">${esc(r.reason)}</div>`;
  } catch (e) { m2 = modelError(e); }
  try { const l = await api("/daily-log?user_id=" + state.uid + "&limit=1"); latest = l.logs[0] || null; } catch (e) { /* optional */ }
  const f = latest || { sleep_hours: 7, screen_time_hours: 6, steps: 6000, exercise_minutes: 20, caffeine_mg: 150, bedtime: "23:30" };
  v.innerHTML = head("AI Predictions", "Two models trained on 30,212 days from 500 people.") + `
  <div class="grid g2">
    <div class="card"><h2>Next week's habit completion</h2><p class="note" style="margin-top:-6px">Model 1: Linear Regression</p>${m1}</div>
    <div class="card"><h2>Today's productivity class</h2><p class="note" style="margin-top:-6px">Model 2: XGBoost classifier</p>${m2}</div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Try a scenario</h2>
    <p class="note" style="margin-top:-6px">Change the numbers to see how the productivity prediction reacts.</p>
    <form id="whatForm" class="stack"><div class="formgrid">
      <label>Sleep hours<input type="number" step="0.1" min="0" name="sleep_hours" value="${f.sleep_hours}" required></label>
      <label>Bedtime<input type="time" name="bedtime" value="${esc(f.bedtime || "23:30")}" required></label>
      <label>Screen time (h)<input type="number" step="0.1" min="0" name="screen_time_hours" value="${f.screen_time_hours}" required></label>
      <label>Steps<input type="number" min="0" name="steps" value="${f.steps}" required></label>
      <label>Exercise (min)<input type="number" min="0" name="exercise_minutes" value="${f.exercise_minutes}" required></label>
      <label>Caffeine (mg)<input type="number" min="0" name="caffeine_mg" value="${f.caffeine_mg}" required></label></div>
      <div class="actions"><button class="btn" type="submit">Predict</button></div></form>
    <div id="whatOut" style="margin-top:14px"></div>
    <p class="note">The model deliberately ignores mood, because mood is recorded on the same day as productivity.</p></div>`;
  $("#whatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const r = await api("/predict/productivity", { method: "POST", body: { user_id: state.uid, features: formData(e.target) } });
      $("#whatOut").innerHTML = `<p class="verdict ${r.label}" style="margin:0 0 10px">${esc(r.label)} productivity</p>${probRows(r.probabilities)}${suggestionRows(r.suggestions)}`;
    } catch (err) { $("#whatOut").innerHTML = modelError(err); }
  });
};

screens.report = async (v) => {
  const run = async (weekStart) => {
    try {
      const r = await api("/reports/weekly?user_id=" + state.uid + (weekStart ? "&week_start=" + weekStart : ""));
      if (!r.available) return `<div class="empty">${esc(r.reason)}</div>`;
      return reportHtml(r);
    } catch (e) { return `<div class="callout bad">${esc(e.message)}</div>`; }
  };
  v.innerHTML = head("Weekly Report", "A summary of one week: habits, sleep, productivity, tasks, goals and advice.", `<div class="inline no-print"><label style="flex:0 0 170px">Week containing<input type="date" id="repDate"></label><button class="btn small" id="repGo" type="button">Show</button><button class="btn ghost small" id="repPrint" type="button">Print</button></div>`) + '<div id="repOut" class="loading">Building report…</div>';
  $("#repOut").classList.remove("loading");
  $("#repOut").innerHTML = await run();
  $("#repGo").addEventListener("click", async () => { const d = $("#repDate").value; $("#repOut").innerHTML = await run(d || undefined); });
  $("#repPrint").addEventListener("click", () => { if (window.Android && window.Android.printPage) window.Android.printPage(); else window.print(); });
};

function reportHtml(r) {
  const prev = r.habit_completion_prev_week;
  const diff = prev == null ? "" : (r.habit_completion_rate - prev >= 0 ? "+" : "") + Math.round((r.habit_completion_rate - prev) * 100) + " pts vs last week";
  return `<p class="note">${fmtDate(r.week_start)} to ${fmtDate(r.week_end)} · ${r.days_logged} day(s) logged${r.complete_week ? "" : " (incomplete week)"}</p>
  <div class="grid g4">
    <div class="card stat"><div class="label">Habit completion</div><div class="value">${pct(r.habit_completion_rate)}</div><div class="sub">${esc(diff)}</div></div>
    <div class="card stat"><div class="label">Avg sleep</div><div class="value">${r.avg_sleep_hours} h</div><div class="sub">goal 7 h</div></div>
    <div class="card stat"><div class="label">Avg productivity</div><div class="value">${r.avg_productivity}</div><div class="sub">${classPill(r.productivity_class)}</div></div>
    <div class="card stat"><div class="label">Avg mood</div><div class="value">${r.avg_mood}</div><div class="sub">${Number(r.avg_steps).toLocaleString()} steps/day</div></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Habits this week</h2>${r.per_habit.map((h) => `<div class="pbar" style="margin-bottom:10px;grid-template-columns:200px 1fr 44px"><span>${esc(h.habit)}</span>${progressBar(h.rate, h.rate >= 0.7 ? "good" : h.rate >= 0.4 ? "warn" : "bad")}<span class="num">${pct(h.rate)}</span></div>`).join("")}</div>
    <div class="card"><h2>Highlights</h2><div class="list">
      <div class="item"><span>Best day</span><span>${fmtDate(r.best_day.date)} · ${r.best_day.rating}/10</span></div>
      <div class="item"><span>Weakest day</span><span>${fmtDate(r.weakest_day.date)} · ${r.weakest_day.rating}/10</span></div>
      <div class="item"><span>Tasks completed</span><span>${r.tasks.completed}</span></div>
      <div class="item"><span>Tasks still pending (due this week)</span><span>${r.tasks.still_pending_due_this_week}</span></div>
      <div class="item"><span>Tasks postponed</span><span>${r.tasks.postponed}</span></div></div></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Goals</h2>${r.goals.map((g) => `<div style="margin-bottom:12px"><div class="inline" style="justify-content:space-between;margin-bottom:6px"><strong>${esc(g.title)}</strong>${statusPill(g.status)}</div>${progressBar(g.progress_pct)}</div>`).join("") || '<div class="empty">No goals.</div>'}</div>
    <div class="card"><h2>Next week</h2>${r.next_week_prediction ? `<p class="big" style="margin:0">${pct(r.next_week_prediction.predicted_habit_rate)}</p><p class="note">predicted habit completion (trend ${esc(r.next_week_prediction.trend)})</p>` : '<p class="note">No prediction for the following week yet.</p>'}</div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Suggestions</h2><div class="list">${r.suggestions.map((s) => `<div class="callout">${esc(s)}</div>`).join("")}</div></div>`;
}

/* ----------------------------------------------------------------- App Shell & Auth */
async function render() {
  const route = (location.hash || "#dashboard").slice(1);
  const name = screens[route] ? route : "dashboard";
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.route === name));
  const view = $("#view");
  if (!state.uid) { showAuth(); return; }
  view.innerHTML = '<div class="loading">Loading…</div>';
  try { await screens[name](view); }
  catch (e) { view.innerHTML = `<div class="callout bad">${esc(e.message)}</div>`; }
}

function showAuth() {
  state.uid = null; state.user = null;
  $("#auth").hidden = false; $(".shell").hidden = true;
}
function showApp(user) {
  state.user = user; state.uid = user.id;
  $("#userName").textContent = user.name || user.username;
  $("#auth").hidden = true; $(".shell").hidden = false;
}
function authTab(which) {
  const login = which === "login";
  $("#tabLogin").classList.toggle("on", login); $("#tabRegister").classList.toggle("on", !login);
  $("#loginForm").hidden = !login; $("#registerForm").hidden = login;
}
async function loadMe() {
  const r = await api("/auth/me");
  if (r.user) showApp(r.user); else showAuth();
}

async function loadHealth() {
  try {
    const h = await api("/health"); state.health = h;
    const m = h.models;
    $("#modelState").innerHTML = `<span><i class="dot ${m.habit_adherence.ready ? "ok" : "no"}"></i>Habit model ${m.habit_adherence.ready ? (m.standin ? "demo" : "ready") : "missing"}</span><span><i class="dot ${m.productivity.ready ? "ok" : "no"}"></i>Productivity model ${m.productivity.ready ? (m.standin ? "demo" : "ready") : "missing"}</span>`;
  } catch (e) { $("#modelState").textContent = "Offline engine"; }
}

$("#tabLogin").addEventListener("click", () => authTab("login"));
$("#tabRegister").addEventListener("click", () => authTab("register"));
async function submitAuth(e, path, okMsg) {
  e.preventDefault();
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    const r = await api(path, { method: "POST", body: formData(e.target) });
    e.target.reset(); showApp(r.user); location.hash = "#dashboard"; toast(okMsg); render();
  } catch (err) { toast(err.message, true); }
  finally { if (btn) btn.disabled = false; }
}
$("#loginForm").addEventListener("submit", (e) => submitAuth(e, "/auth/login", "Welcome back."));
$("#registerForm").addEventListener("submit", (e) => submitAuth(e, "/auth/register", "Account created."));
$("#logoutBtn").addEventListener("click", async () => {
  try { await api("/auth/logout", { method: "POST", body: {} }); } catch (e) { /* ignore */ }
  showAuth(); authTab("login"); $("#view").innerHTML = "";
});
window.addEventListener("hashchange", render);

(async function init() {
  await loadHealth();
  try { await loadMe(); } catch (e) { toast(e.message, true); showAuth(); }
  render();
})();