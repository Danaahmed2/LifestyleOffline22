/* Lifestyle & Habits - OFFLINE "server" that lives inside the page.
 * It replaces fetch("/api/...") with JavaScript code that does exactly what app.py + logic.py + ml.py do,
 * and keeps all data in the phone (localStorage). No internet and no Python are needed.
 */
(function () {
  "use strict";

  // ------------------------------------------------------------ small helpers
  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const AUTO_HABITS = [
    ["sleep", "Healthy sleep (7 h or more)", "sleep_hours", ">=", 7],
    ["early", "Early bedtime (before 12 AM)", "bedtime_num", "<=", 6],
    ["exercise", "Exercise (30 min or more)", "exercise_minutes", ">=", 30],
    ["steps", "Walking (7,500 steps or more)", "steps", ">=", 7500],
    ["caffeine", "Moderate caffeine (200 mg or less)", "caffeine_mg", "<=", 200],
  ];
  const GLOBAL_BY_DAY = [
    { day: "Monday", avg_productivity: 5.69, high_share: 0.295, avg_sleep: 7.16 },
    { day: "Tuesday", avg_productivity: 5.98, high_share: 0.392, avg_sleep: 6.87 },
    { day: "Wednesday", avg_productivity: 5.96, high_share: 0.396, avg_sleep: 6.77 },
    { day: "Thursday", avg_productivity: 5.84, high_share: 0.372, avg_sleep: 6.74 },
    { day: "Friday", avg_productivity: 5.70, high_share: 0.332, avg_sleep: 6.71 },
    { day: "Saturday", avg_productivity: 5.72, high_share: 0.299, avg_sleep: 7.28 },
    { day: "Sunday", avg_productivity: 5.81, high_share: 0.308, avg_sleep: 7.62 },
  ];
  const GLOBAL_BY_HABITS = [
    { habits_done: 0, avg_productivity: 4.25, days: 4656 },
    { habits_done: 1, avg_productivity: 5.27, days: 5449 },
    { habits_done: 2, avg_productivity: 5.86, days: 5957 },
    { habits_done: 3, avg_productivity: 6.10, days: 7539 },
    { habits_done: 4, avg_productivity: 6.83, days: 4183 },
    { habits_done: 5, avg_productivity: 7.24, days: 2428 },
  ];
  const CLIP = {
    steps: [1534.11, 20223.79], exercise_minutes: [0.0, 90.0],
    caffeine_mg: [5.0, 800.0], screen_time_hours: [2.0, 13.5],
  };
  const SCENARIOS = [
    ["Sleep 1 more hour", "sleep_hours", 1.0],
    ["Exercise 20 more minutes", "exercise_minutes", 20.0],
    ["Walk 2,000 more steps", "steps", 2000.0],
    ["Cut caffeine by 100 mg", "caffeine_mg", -100.0],
    ["Spend 1 hour less on screens", "screen_time_hours", -1.0],
    ["Go to bed 1 hour earlier", "bedtime_num", -1.0],
  ];

  class ApiError extends Error {
    constructor(message, status, code) { super(message); this.status = status || 400; this.code = code; }
  }
  const isNone = (v) => v === undefined || v === null;

  // Python's round(): halves go to the even number
  function pyRound(x, nd) {
    nd = nd || 0;
    if (!isFinite(x)) return x;
    const full = Math.abs(x).toFixed(Math.min(100, nd + 30));        // exact decimal digits of the stored number
    const dot = full.indexOf("."), tail = full.slice(dot + 1 + nd);
    if (/^50*$/.test(tail)) {                                          // an exact tie: Python rounds to the even digit
      const down = Number(full.slice(0, dot + 1 + nd).replace(/\.$/, ""));
      const lastDigit = Number(full.charAt(dot + nd - (nd === 0 ? 1 : 0)).replace(".", "0") || 0);
      const unit = Math.pow(10, -nd);
      const keepDown = (nd === 0 ? Number(full.slice(0, dot)) % 2 === 0 : lastDigit % 2 === 0);
      const r = keepDown ? down : down + unit;
      return x < 0 ? -Number(r.toFixed(nd)) : Number(r.toFixed(nd));
    }
    return Number(x.toFixed(nd));
  }
  const pmod = (a, n) => ((a % n) + n) % n;

  // dates are handled as whole day numbers (days since 1970-01-01), so no time-zone surprises
  function parseDate(s) {
    const str = String(s).slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!m) throw new Error("bad date");
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(ms);
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error("bad date");
    return Math.round(ms / 86400000);
  }
  const iso = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const weekday = (n) => (new Date(n * 86400000).getUTCDay() + 6) % 7;      // Monday = 0
  const weekStart = (n) => n - weekday(n);
  function todayNum() { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  const nowStamp = () => new Date().toISOString().slice(0, 19).replace("T", " ");   // like SQLite CURRENT_TIMESTAMP
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  // ------------------------------------------------------------ password hashing (pure JS, works without HTTPS)
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256(bytes) {
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = bytes.length, total = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total); buf.set(bytes); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(len / 0x20000000), false); dv.setUint32(total - 4, (len << 3) >>> 0, false);
    const w = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    const out = new Uint8Array(32), o = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) o.setUint32(i * 4, h[i], false);
    return out;
  }
  function hmac(key, msg) {
    if (key.length > 64) key = sha256(key);
    const k = new Uint8Array(64); k.set(key);
    const ip = new Uint8Array(64 + msg.length), op = new Uint8Array(96);
    for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
    ip.set(msg, 64); op.set(sha256(ip), 64);
    return sha256(op);
  }
  function pbkdf2(password, salt, iterations) {
    const enc = new TextEncoder(), pw = enc.encode(password);
    const s = new Uint8Array(salt.length + 4); s.set(salt); s[salt.length + 3] = 1;
    let u = hmac(pw, s); const t = new Uint8Array(u);
    for (let i = 1; i < iterations; i++) { u = hmac(pw, u); for (let j = 0; j < 32; j++) t[j] ^= u[j]; }
    return t;
  }
  const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const fromHex = (s) => new Uint8Array((s.match(/../g) || []).map((x) => parseInt(x, 16)));
  const ITER = 20000;
  function randomBytes(n) {
    const b = new Uint8Array(n);
    try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256); }
    return b;
  }
  function makeHash(password) {
    const salt = randomBytes(16);
    return "pbkdf2$" + ITER + "$" + toHex(salt) + "$" + toHex(pbkdf2(password, salt, ITER));
  }
  function checkHash(stored, password) {
    const p = String(stored).split("$");
    if (p.length !== 4 || p[0] !== "pbkdf2") return false;
    const got = toHex(pbkdf2(password, fromHex(p[2]), parseInt(p[1], 10)));
    let diff = got.length ^ p[3].length;                     // compare without stopping at the first difference
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (p[3].charCodeAt(i) || 0);
    return diff === 0;
  }

  // ------------------------------------------------------------ the database (tables = arrays, saved in localStorage)
  const STORE_KEY = "lh_full_v1";
  const TABLES = ["lifestyle_profiles", "sleep_logs", "daily_metrics", "habits", "habit_logs", "tasks", "task_logs",
    "personal_goals", "goal_progress", "lifestyle_predictions", "productivity_reports"];
  let DB = null;
  let memoryOnly = false;
  const failedLogins = {};

  function emptyDb() {
    const d = { version: 1, uid: null, seq: {}, t: {} };
    TABLES.forEach((t) => { d.t[t] = []; d.seq[t] = 0; });
    return d;
  }
  function save() {
    if (memoryOnly) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(DB)); }
    catch (e) { memoryOnly = true; }
  }
  function seedDemo() {
    const seed = window.LH_SEED;
    if (!seed) return;
    TABLES.forEach((t) => { (seed.t[t] || []).forEach((r) => DB.t[t].push(Object.assign({}, r))); DB.seq[t] = Math.max(DB.seq[t], ...DB.t[t].map((r) => r.id || 0), 0); });
    DB.t.lifestyle_profiles.forEach((p) => { if (p.username && p.username.indexOf("demo_") === 0) p.password_hash = makeHash("demo1234"); });
    save();
  }
  function loadDb() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { memoryOnly = true; }
    if (raw) {
      try {
        const d = JSON.parse(raw);
        if (d && d.t && d.seq) { TABLES.forEach((t) => { d.t[t] = d.t[t] || []; d.seq[t] = d.seq[t] || 0; }); DB = d; return; }
      } catch (e) { /* damaged data: start again below */ }
    }
    DB = emptyDb();
    seedDemo();
  }
  function insert(table, row) {
    DB.seq[table] += 1;
    const r = Object.assign({ id: DB.seq[table] }, row);
    DB.t[table].push(r);
    return r;
  }
  const rows = (t) => DB.t[t];
  const byId = (t, id) => rows(t).find((r) => r.id === id) || null;

  // ------------------------------------------------------------ models (ml.py)
  class ModelUnavailable extends ApiError {
    constructor(msg) { super(msg, 503, "model_unavailable"); }
  }
  const MODELS = window.LH_MODELS || null;
  function modelStatus() {
    const miss = ["Model file models.js was not found in the app. Run export_models.py and rebuild."];
    const h = MODELS && MODELS.habit && Array.isArray(MODELS.habit.coef);
    const p = MODELS && MODELS.prod && Array.isArray(MODELS.prod.trees);
    const o = { habit_adherence: { ready: !!h, errors: h ? [] : miss }, productivity: { ready: !!p, errors: p ? [] : miss }, models_dir: "inside the app" };
    if (MODELS && MODELS.standin) { o.standin = true; }
    return o;
  }
  function needModel(part) {
    const st = modelStatus()[part];
    if (!st.ready) throw new ModelUnavailable("Model not loaded. Put the exported models.js file in the app's assets folder and rebuild. " + st.errors.join("; "));
  }
  function bedtimeToNum(t) {
    if (isNone(t) || t === "") return null;
    const p = String(t).split(":");
    const h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    if (isNaN(h) || isNaN(m)) throw new ApiError("bedtime must look like 23:30.");
    return pmod(h + m / 60.0 - 18, 24);
  }
  function clipInputs(feat) {
    const f = Object.assign({}, feat);
    Object.keys(CLIP).forEach((k) => {
      if (!isNone(f[k])) f[k] = Math.min(Math.max(Number(f[k]), CLIP[k][0]), CLIP[k][1]);
    });
    return f;
  }
  function treeValue(tr, x, f32) {
    let n = 0;
    const le = MODELS.prod.mode === "le";
    while (tr.f[n] >= 0) {
      let v = x[tr.f[n]];
      if (f32) v = Math.fround(v);
      const goLeft = le ? v <= tr.t[n] : v < tr.t[n];
      n = goLeft ? tr.l[n] : tr.r[n];
    }
    return tr.v[n];
  }
  function prodProba(f) {
    const P = MODELS.prod, feats = P.features;
    const x = feats.map((c) => Number(f[c]));
    const margins = P.bias.slice();
    P.trees.forEach((tr) => { margins[tr.c] += treeValue(tr, x, P.f32); });
    const mx = Math.max.apply(null, margins);
    const ex = margins.map((m) => Math.exp(m - mx)), s = sum(ex);
    const out = {};
    P.class_order.forEach((cid, i) => { out[P.classes[String(cid)]] = ex[i] / s; });
    return out;
  }
  function predictProductivity(feat) {
    needModel("productivity");
    const f = clipInputs(feat);
    const probs = prodProba(f);
    let label = null;
    Object.keys(probs).forEach((k) => { if (label === null || probs[k] > probs[label]) label = k; });
    const used = {};
    MODELS.prod.features.forEach((c) => { used[c] = f[c]; });
    return { label, probabilities: probs, features_used: used };
  }
  function whatIf(feat) {
    needModel("productivity");
    const base = clipInputs(feat), baseHigh = prodProba(base).High;
    const out = SCENARIOS.map(([text, key, delta]) => {
      let f = Object.assign({}, base);
      f[key] = f[key] + delta;
      if (key === "sleep_hours") f[key] = Math.min(f[key], 12.0);
      f = clipInputs(f);
      const nh = prodProba(f).High;
      return { change: text, high_before: pyRound(baseHigh, 3), high_after: pyRound(nh, 3), delta: pyRound(nh - baseHigh, 3) };
    });
    out.sort((a, b) => b.delta - a.delta);
    return out;
  }
  function predictHabitAdherence(feat) {
    needModel("habit_adherence");
    const H = MODELS.habit;
    let y = H.intercept;
    H.features.forEach((c, i) => { y += H.coef[i] * Number(feat[c]); });
    return Math.min(Math.max(y, 0.0), 1.0);
  }

  // ------------------------------------------------------------ logic.py
  function classify(r) { r = Number(r); return r <= 4 ? "Low" : (r <= 6 ? "Moderate" : "High"); }
  function enrich(row) {
    const r = Object.assign({}, row);
    r.bedtime_num = bedtimeToNum(r.bedtime);
    const flags = {};
    AUTO_HABITS.forEach(([key, , metric, op, thr]) => {
      const v = r[metric];
      flags[key] = isNone(v) ? 0 : (op === ">=" ? (v >= thr ? 1 : 0) : (v <= thr ? 1 : 0));
    });
    r.flags = flags;
    r.habits_done = sum(Object.values(flags));
    r.habit_rate = r.habits_done / AUTO_HABITS.length;
    r.productivity_class = classify(r.productivity_rating);
    return r;
  }
  function dailyRows(uid) {
    const mine = rows("sleep_logs").filter((s) => s.user_id === uid).sort((a, b) => (a.log_date < b.log_date ? -1 : a.log_date > b.log_date ? 1 : 0));
    const out = [];
    mine.forEach((s) => {
      const m = rows("daily_metrics").find((x) => x.user_id === uid && x.log_date === s.log_date);
      if (!m) return;
      out.push(enrich({
        log_date: s.log_date, bedtime: s.bedtime, sleep_hours: s.sleep_hours, screen_time_hours: m.screen_time_hours,
        steps: m.steps, exercise_minutes: m.exercise_minutes, caffeine_mg: m.caffeine_mg, mood_score: m.mood_score,
        productivity_rating: m.productivity_rating,
      }));
    });
    return out;
  }
  function refDateFor(uid) {
    let mx = null;
    rows("sleep_logs").forEach((s) => { if (s.user_id === uid && (mx === null || s.log_date > mx)) mx = s.log_date; });
    return mx ? parseDate(mx) : todayNum();
  }
  function createAutoHabits(uid) {
    AUTO_HABITS.forEach(([key, name]) => insert("habits", { user_id: uid, name, kind: "auto", auto_key: key, active: 1, created_at: nowStamp() }));
  }
  function upsertHabitLog(hid, uid, date, done) {
    const ex = rows("habit_logs").find((l) => l.habit_id === hid && l.log_date === date);
    if (ex) ex.completed = done; else insert("habit_logs", { habit_id: hid, user_id: uid, log_date: date, completed: done });
  }
  function syncAutoHabitLogs(uid, row) {
    const r = enrich(row);
    rows("habits").filter((h) => h.user_id === uid && h.kind === "auto").forEach((h) => {
      upsertHabitLog(h.id, uid, r.log_date, r.flags[h.auto_key] || 0);
    });
  }
  function streaks(dates, ref) {
    const days = Array.from(new Set(dates.map(parseDate))).sort((a, b) => a - b);
    let best = 0, run = 0, prev = null;
    days.forEach((d) => { run = (prev !== null && d - prev === 1) ? run + 1 : 1; best = Math.max(best, run); prev = d; });
    let current = 0; const s = new Set(days); let d = ref;
    while (s.has(d)) { current += 1; d -= 1; }
    return [current, best];
  }
  function habitOverview(uid) {
    const ref = refDateFor(uid);
    const habits = rows("habits").filter((h) => h.user_id === uid && h.active === 1).sort((a, b) => a.id - b.id);
    const out = habits.map((h) => {
      const logs = rows("habit_logs").filter((l) => l.habit_id === h.id).sort((a, b) => (a.log_date < b.log_date ? -1 : 1));
      const doneDates = logs.filter((l) => l.completed).map((l) => l.log_date);
      const [cur, best] = streaks(doneDates, ref);
      const byDate = {}; logs.forEach((l) => { byDate[l.log_date] = l.completed; });
      const window = []; for (let i = 29; i >= 0; i--) window.push(iso(ref - i));
      const logged = window.filter((d) => d in byDate);
      const rate = logged.length ? sum(logged.map((d) => byDate[d])) / logged.length : null;
      const last7 = []; for (let i = 6; i >= 0; i--) { const v = byDate[iso(ref - i)]; last7.push(v === undefined ? null : v); }
      return { id: h.id, name: h.name, kind: h.kind, auto_key: h.auto_key, current_streak: cur, best_streak: best,
        adherence_30d: rate === null ? null : pyRound(rate, 3), total_completions: doneDates.length, last7 };
    });
    return { ref_date: iso(ref), habits: out };
  }
  function weeklyStats(rs) {
    const weeks = {};
    rs.forEach((r) => { const ws = weekStart(parseDate(r.log_date)); (weeks[ws] = weeks[ws] || []).push(r); });
    return Object.keys(weeks).map(Number).sort((a, b) => a - b).map((ws) => {
      const w = weeks[ws], n = w.length, avg = (k) => sum(w.map((x) => x[k])) / n;
      return { week_start: iso(ws), days: n, complete: n === 7, habit_rate: avg("habit_rate"), avg_sleep: avg("sleep_hours"),
        avg_steps: avg("steps"), avg_exercise: avg("exercise_minutes"), avg_caffeine: avg("caffeine_mg"),
        avg_mood: avg("mood_score"), avg_productivity: avg("productivity_rating") };
    });
  }
  function savePrediction(uid, kind, input, output) {
    insert("lifestyle_predictions", { user_id: uid, kind, input_json: JSON.stringify(input), output_json: JSON.stringify(output), created_at: nowStamp() });
  }
  function predictNextWeek(uid, doSave) {
    needModel("habit_adherence");
    const weeks = weeklyStats(dailyRows(uid)).filter((w) => w.complete);
    if (!weeks.length) return { available: false, reason: "Log at least one full week (7 days, Monday to Sunday) first." };
    const last = weeks[weeks.length - 1], rates = weeks.map((w) => w.habit_rate);
    const m3 = rates.slice(-3);
    const feat = {
      prev_week_rate: last.habit_rate, prev_avg_sleep: last.avg_sleep, prev_avg_steps: last.avg_steps,
      prev_avg_exercise: last.avg_exercise, prev_avg_caffeine: last.avg_caffeine, prev_avg_mood: last.avg_mood,
      prev_avg_productivity: last.avg_productivity, prev_rate_mean3: sum(m3) / m3.length, prev_rate_mean_all: sum(rates) / rates.length,
    };
    const pred = predictHabitAdherence(feat), diff = pred - last.habit_rate;
    const features = {}; Object.keys(feat).forEach((k) => { features[k] = pyRound(feat[k], 3); });
    const result = { available: true, target_week_start: iso(parseDate(last.week_start) + 7), predicted_habit_rate: pyRound(pred, 3),
      last_week_rate: pyRound(last.habit_rate, 3), trend: diff > 0.02 ? "up" : (diff < -0.02 ? "down" : "stable"),
      weeks_used: weeks.length, features };
    if (doSave) { const o = Object.assign({}, result); delete o.features; savePrediction(uid, "habit_adherence", features, o); }
    return result;
  }
  function latestFeatures(uid) {
    const rs = dailyRows(uid);
    if (!rs.length) return null;
    const r = rs[rs.length - 1];
    return { sleep_hours: r.sleep_hours, screen_time_hours: r.screen_time_hours, steps: r.steps, exercise_minutes: r.exercise_minutes,
      caffeine_mg: r.caffeine_mg, bedtime_num: r.bedtime_num !== null ? r.bedtime_num : 6.0 };
  }
  function predictProductivityFor(uid, features, doSave) {
    let source = "manual";
    if (isNone(features)) {
      features = latestFeatures(uid); source = "latest_log";
      if (!features) return { available: false, reason: "No daily log yet. Add a check-in first." };
    }
    features = Object.assign({}, features);
    if (isNone(features.bedtime_num) && features.bedtime) features.bedtime_num = bedtimeToNum(features.bedtime);
    const pred = predictProductivity(features);
    const tips = whatIf(features).filter((t) => t.delta > 0.005).slice(0, 3);
    const probs = {}; Object.keys(pred.probabilities).forEach((k) => { probs[k] = pyRound(pred.probabilities[k], 3); });
    const used = {}; Object.keys(pred.features_used).forEach((k) => { used[k] = pyRound(pred.features_used[k], 2); });
    const result = { available: true, source, label: pred.label, probabilities: probs, features_used: used, suggestions: tips };
    if (doSave) savePrediction(uid, "productivity", used, { label: result.label, probabilities: probs });
    return result;
  }
  function analytics(uid) {
    const rs = dailyRows(uid);
    const out = { days_logged: rs.length };
    if (rs.length < 14) {
      out.source = "dataset";
      out.note = "You have fewer than 14 logged days, so these are the findings from the full dataset (30,212 days, 500 people).";
      out.by_day = GLOBAL_BY_DAY; out.by_habits_done = GLOBAL_BY_HABITS;
    } else {
      out.source = "user"; out.note = "Based on your own logged days.";
      out.by_day = [];
      DAYS.forEach((name, i) => {
        const x = rs.filter((r) => weekday(parseDate(r.log_date)) === i);
        if (x.length) out.by_day.push({ day: name, avg_productivity: pyRound(sum(x.map((r) => r.productivity_rating)) / x.length, 2),
          high_share: pyRound(x.filter((r) => r.productivity_class === "High").length / x.length, 3),
          avg_sleep: pyRound(sum(x.map((r) => r.sleep_hours)) / x.length, 2) });
      });
      out.by_habits_done = [];
      for (let k = 0; k < 6; k++) {
        const x = rs.filter((r) => r.habits_done === k);
        if (x.length) out.by_habits_done.push({ habits_done: k, avg_productivity: pyRound(sum(x.map((r) => r.productivity_rating)) / x.length, 2), days: x.length });
      }
    }
    if (out.by_day.length) {
      let best = out.by_day[0], worst = out.by_day[0];
      out.by_day.forEach((d) => { if (d.avg_productivity > best.avg_productivity) best = d; if (d.avg_productivity < worst.avg_productivity) worst = d; });
      out.best_day = best.day; out.weakest_day = worst.day;
    }
    out.class_counts = {};
    ["Low", "Moderate", "High"].forEach((c) => { out.class_counts[c] = rs.filter((r) => r.productivity_class === c).length; });
    return out;
  }
  function goalProjection(g) {
    const prog = rows("goal_progress").filter((p) => p.goal_id === g.id).sort((a, b) => (a.log_date < b.log_date ? -1 : 1));
    const startV = Number(g.start_value), target = Number(g.target_value);
    const startD = parseDate(g.start_date), deadline = parseDate(g.deadline);
    const direction = target >= startV ? 1 : -1;
    const current = prog.length ? Number(prog[prog.length - 1].value) : startV;
    const lastD = prog.length ? parseDate(prog[prog.length - 1].log_date) : startD;
    const span = target - startV;
    const pct = span === 0 ? 0.0 : Math.max(0.0, Math.min(1.0, (current - startV) / span));
    const elapsed = Math.max(1, lastD - startD);
    const rate = prog.length ? (current - startV) / elapsed : 0.0;
    const daysLeft = deadline - lastD;
    const projected = current + rate * Math.max(0, daysLeft);
    const achieved = (current - target) * direction >= 0;
    let status;
    if (achieved) status = "achieved"; else if (daysLeft < 0) status = "missed";
    else if ((projected - target) * direction >= 0) status = "on_track"; else status = "at_risk";
    const need = (!achieved && daysLeft > 0) ? (target - current) / daysLeft : null;
    const msg = { achieved: "Goal reached. Well done!", missed: "The deadline has passed before the target was reached.",
      on_track: "At your current pace you will reach the target before the deadline.",
      at_risk: "At your current pace you will fall short. Raise your daily pace or extend the deadline." }[status];
    return { id: g.id, title: g.title, unit: g.unit, start_value: startV, target_value: target, current_value: current,
      progress_pct: pyRound(pct, 3), start_date: g.start_date, deadline: g.deadline, days_left: daysLeft,
      pace_per_day: pyRound(rate, 3), projected_at_deadline: pyRound(projected, 2),
      needed_per_day: need === null ? null : pyRound(need, 3), status, message: msg,
      history: prog.map((p) => ({ date: p.log_date, value: p.value })) };
  }
  const goalsOverview = (uid) => rows("personal_goals").filter((g) => g.user_id === uid).sort((a, b) => a.id - b.id).map(goalProjection);
  function tasksOverview(uid, status) {
    const ref = refDateFor(uid);
    let ts = rows("tasks").filter((t) => t.user_id === uid && (!status || t.status === status));
    ts.sort((a, b) => {
      if (a.status !== b.status) return a.status < b.status ? 1 : -1;                    // status DESC (pending before done)
      const an = a.due_date === null ? 1 : 0, bn = b.due_date === null ? 1 : 0;
      if (an !== bn) return an - bn;
      if (a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
      return a.id - b.id;
    });
    ts = ts.map((t) => Object.assign({}, t, {
      overdue: !!(t.status === "pending" && t.due_date && parseDate(t.due_date) < ref),
      postponed_times: rows("task_logs").filter((l) => l.task_id === t.id && l.action === "postponed").length,
    }));
    return { ref_date: iso(ref), tasks: ts };
  }
  const between = (s, a, b) => s !== null && s !== undefined && s >= a && s <= b;
  function buildWeeklyReport(uid, wsStr, doSave) {
    const rs0 = dailyRows(uid);
    if (!rs0.length) return { available: false, reason: "No daily logs yet." };
    const weeks = weeklyStats(rs0);
    let ws;
    if (wsStr) ws = weekStart(parseDate(wsStr));
    else { const c = weeks.filter((w) => w.complete); ws = parseDate((c.length ? c : weeks)[(c.length ? c : weeks).length - 1].week_start); }
    const wk = weeks.find((w) => w.week_start === iso(ws));
    if (!wk) return { available: false, reason: "No logs in that week." };
    const rs = rs0.filter((r) => weekStart(parseDate(r.log_date)) === ws);
    const prev = weeks.find((w) => w.week_start === iso(ws - 7)) || null;
    const perHabit = AUTO_HABITS.map(([key, name]) => ({ habit: name, rate: pyRound(sum(rs.map((r) => r.flags[key])) / rs.length, 3) }));
    let bestDay = rs[0], worstDay = rs[0];
    rs.forEach((r) => { if (r.productivity_rating > bestDay.productivity_rating) bestDay = r; if (r.productivity_rating < worstDay.productivity_rating) worstDay = r; });
    const a = iso(ws), b = iso(ws + 6);
    const doneN = rows("tasks").filter((t) => t.user_id === uid && t.status === "done" && between(t.completed_at ? t.completed_at.slice(0, 10) : null, a, b)).length;
    const lateN = rows("tasks").filter((t) => t.user_id === uid && t.status === "pending" && between(t.due_date, a, b)).length;
    const postN = rows("task_logs").filter((l) => l.user_id === uid && l.action === "postponed" && between(l.created_at ? l.created_at.slice(0, 10) : null, a, b)).length;
    const report = {
      available: true, week_start: a, week_end: b, days_logged: wk.days, complete_week: wk.complete,
      avg_sleep_hours: pyRound(wk.avg_sleep, 2), avg_steps: pyRound(wk.avg_steps), avg_exercise_minutes: pyRound(wk.avg_exercise, 1),
      avg_caffeine_mg: pyRound(wk.avg_caffeine), avg_mood: pyRound(wk.avg_mood, 2), avg_productivity: pyRound(wk.avg_productivity, 2),
      productivity_class: classify(wk.avg_productivity), habit_completion_rate: pyRound(wk.habit_rate, 3),
      habit_completion_prev_week: prev === null ? null : pyRound(prev.habit_rate, 3), per_habit: perHabit,
      best_day: { date: bestDay.log_date, rating: bestDay.productivity_rating },
      weakest_day: { date: worstDay.log_date, rating: worstDay.productivity_rating },
      tasks: { completed: doneN, still_pending_due_this_week: lateN, postponed: postN },
      goals: goalsOverview(uid).map((g) => ({ title: g.title, progress_pct: g.progress_pct, status: g.status })),
      next_week_prediction: null, suggestions: [],
    };
    let weakest = perHabit[0]; perHabit.forEach((h) => { if (h.rate < weakest.rate) weakest = h; });
    report.suggestions.push("Your weakest habit this week was '" + weakest.habit + "' (" + pyRound(weakest.rate * 100) + "% of days). Start by improving that one.");
    if (prev !== null) {
      const d = wk.habit_rate - prev.habit_rate;
      if (d < -0.05) report.suggestions.push("Habit completion dropped compared with last week. Pick one habit to protect.");
      else if (d > 0.05) report.suggestions.push("Habit completion improved compared with last week. Keep the momentum.");
    }
    try {
      const nxt = predictNextWeek(uid, false);
      if (nxt.available && parseDate(nxt.target_week_start) === ws + 7)
        report.next_week_prediction = { target_week_start: nxt.target_week_start, predicted_habit_rate: nxt.predicted_habit_rate, trend: nxt.trend };
    } catch (e) { if (!(e instanceof ModelUnavailable)) throw e; }
    try {
      const tips = whatIf(latestFeatures(uid)).filter((t) => t.delta > 0.005).slice(0, 2);
      tips.forEach((t) => report.suggestions.push("Model insight: '" + t.change + "' raises your chance of a High-productivity day by about " + pyRound(t.delta * 100) + " points."));
    } catch (e) { if (!(e instanceof ModelUnavailable)) throw e; }
    if (doSave) {
      const ex = rows("productivity_reports").find((r) => r.user_id === uid && r.week_start === a);
      if (ex) { ex.report_json = JSON.stringify(report); ex.created_at = nowStamp(); }
      else insert("productivity_reports", { user_id: uid, week_start: a, report_json: JSON.stringify(report), created_at: nowStamp() });
    }
    return report;
  }
  function dashboard(uid) {
    const rs = dailyRows(uid), ref = refDateFor(uid);
    const habits = habitOverview(uid).habits, tasks = tasksOverview(uid).tasks;
    const pending = tasks.filter((t) => t.status === "pending");
    const last = rs.length ? rs[rs.length - 1] : null;
    const weeks = weeklyStats(rs);
    const preds = {};
    rows("lifestyle_predictions").filter((p) => p.user_id === uid).sort((a, b) => b.id - a.id).slice(0, 6).forEach((p) => {
      if (!(p.kind in preds)) preds[p.kind] = { output: JSON.parse(p.output_json), created_at: p.created_at };
    });
    return {
      ref_date: iso(ref), days_logged: rs.length,
      today: last === null ? null : { date: last.log_date, sleep_hours: last.sleep_hours, steps: last.steps, exercise_minutes: last.exercise_minutes,
        mood_score: last.mood_score, productivity_rating: last.productivity_rating, productivity_class: last.productivity_class,
        habits_done: last.habits_done, habits_total: AUTO_HABITS.length },
      series: rs.slice(-14).map((r) => ({ date: r.log_date, sleep_hours: r.sleep_hours, mood_score: r.mood_score, productivity_rating: r.productivity_rating, habit_rate: r.habit_rate })),
      habits, tasks: { pending: pending.length, overdue: pending.filter((t) => t.overdue).length, next: pending.slice(0, 4) },
      goals: goalsOverview(uid).slice(0, 4), weekly: weeks.slice(-6), latest_predictions: preds,
    };
  }

  // ------------------------------------------------------------ extra: achievements and streaks (this app only)
  function longestRun(dayNums, ok) {
    const set = new Set(dayNums.filter(ok)); let best = 0;
    set.forEach((d) => { if (!set.has(d - 1)) { let n = 0; while (set.has(d + n)) n += 1; best = Math.max(best, n); } });
    return best;
  }
  function achievements(uid) {
    const rs = dailyRows(uid), ref = refDateFor(uid);
    const days = rs.map((r) => parseDate(r.log_date));
    const daySet = new Set(days);
    let curLog = 0; for (let d = ref; daySet.has(d); d -= 1) curLog += 1;
    const bestLog = longestRun(days, () => true);
    const habits = habitOverview(uid).habits;
    const bestHabit = Math.max(0, ...habits.filter((h) => h.kind === "auto").map((h) => h.best_streak));
    const perfect = rs.filter((r) => r.habits_done === AUTO_HABITS.length).length;
    const strongWeeks = weeklyStats(rs).filter((w) => w.complete && w.habit_rate >= 0.8).length;
    const rested = longestRun(rs.filter((r) => r.sleep_hours >= 7).map((r) => parseDate(r.log_date)), () => true);
    const high = rs.filter((r) => r.productivity_class === "High").length;
    const done = rows("tasks").filter((t) => t.user_id === uid && t.status === "done").length;
    const goalsDone = goalsOverview(uid).filter((g) => g.status === "achieved").length;
    const custom = habits.filter((h) => h.kind === "manual").length;
    const B = (id, group, title, desc, current, target) => ({ id, group, title, desc, current, target,
      earned: current >= target, progress: pyRound(Math.min(1, current / target), 3) });
    const badges = [
      B("first_log", "Logging", "First step", "Save your first daily check-in.", rs.length, 1),
      B("log_7", "Logging", "One week of data", "Log 7 different days.", rs.length, 7),
      B("log_30", "Logging", "One month of data", "Log 30 different days.", rs.length, 30),
      B("log_100", "Logging", "100 days logged", "Log 100 different days.", rs.length, 100),
      B("streak_3", "Streaks", "3 days in a row", "Log 3 days in a row.", bestLog, 3),
      B("streak_7", "Streaks", "7 days in a row", "Log 7 days in a row.", bestLog, 7),
      B("streak_14", "Streaks", "14 days in a row", "Log 14 days in a row.", bestLog, 14),
      B("streak_30", "Streaks", "30 days in a row", "Log 30 days in a row.", bestLog, 30),
      B("habit_7", "Habits", "Habit streak 7", "Keep one automatic habit for 7 days in a row.", bestHabit, 7),
      B("habit_14", "Habits", "Habit streak 14", "Keep one automatic habit for 14 days in a row.", bestHabit, 14),
      B("perfect_day", "Habits", "Perfect day", "Complete all 5 habits in one day.", perfect, 1),
      B("perfect_10", "Habits", "10 perfect days", "Complete all 5 habits on 10 different days.", perfect, 10),
      B("strong_week", "Habits", "Strong week", "Finish a full week (7 days) with 80% or more of habits done.", strongWeeks, 1),
      B("own_habit", "Habits", "Your own habit", "Add a habit of your own.", custom, 1),
      B("rested_week", "Health", "Rested week", "Sleep 7 hours or more on 7 days in a row.", rested, 7),
      B("high_10", "Health", "Productive streak", "Have 10 days with High productivity.", high, 10),
      B("tasks_1", "Tasks and goals", "First task done", "Complete a task.", done, 1),
      B("tasks_10", "Tasks and goals", "10 tasks done", "Complete 10 tasks.", done, 10),
      B("tasks_25", "Tasks and goals", "25 tasks done", "Complete 25 tasks.", done, 25),
      B("goal_1", "Tasks and goals", "Goal reached", "Reach one of your goals.", goalsDone, 1),
    ];
    const earned = badges.filter((b) => b.earned).length;
    const levels = [[0, "Starter"], [5, "Builder"], [10, "Pro"], [15, "Champion"]];
    let level = levels[0], next = null;
    levels.forEach((l, i) => { if (earned >= l[0]) { level = l; next = levels[i + 1] || null; } });
    return { streaks: { logging_current: curLog, logging_best: bestLog, habit_best: bestHabit, perfect_days: perfect },
      badges, earned, total: badges.length, level: level[1], next_level: next ? next[1] : null, next_level_at: next ? next[0] : null };
  }

  // ------------------------------------------------------------ app.py (routes)
  const need = (data, fields) => {
    const missing = fields.filter((f) => isNone(data[f]) || data[f] === "");
    if (missing.length) throw new ApiError("Missing fields: " + missing.join(", "));
  };
  function num(data, field, lo, hi, integer) {
    let v = data[field];
    if (typeof v === "string") v = v.trim() === "" ? NaN : Number(v);
    else if (typeof v === "boolean") v = v ? 1 : 0;
    else if (typeof v !== "number") v = NaN;
    if (!isFinite(v)) throw new ApiError(field + " must be a number.");
    if ((!isNone(lo) && v < lo) || (!isNone(hi) && v > hi)) throw new ApiError(field + " must be between " + lo + " and " + hi + ".");
    return integer ? pyRound(v) : v;
  }
  function isoDate(value, field) {
    try { return iso(parseDate(value)); } catch (e) { throw new ApiError((field || "date") + " must look like 2025-05-20."); }
  }
  const pyStr = (v) => String(v);
  function body(b) {
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new ApiError("Send a JSON body.");
    return b;
  }
  function currentUid() {
    const uid = DB.uid;
    if (isNone(uid) || !byId("lifestyle_profiles", uid)) { DB.uid = null; save(); throw new ApiError("Please log in.", 401); }
    return uid;
  }
  function userIdArg(data, query) {
    const uid = currentUid();
    const raw = data !== null ? data.user_id : query.user_id;
    if (!isNone(raw) && raw !== "") {
      const given = Number(raw);
      if (!Number.isInteger(given)) throw new ApiError("user_id must be a number.");
      if (given !== uid) throw new ApiError("You can only open your own data.", 403);
    }
    return uid;
  }
  const publicProfile = (row) => { const o = Object.assign({}, row); delete o.password_hash; return o; };
  function cleanUsername(raw) {
    const u = (isNone(raw) ? "" : String(raw)).trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,30}$/.test(u)) throw new ApiError("Username: 3 to 30 characters, only letters, numbers, _ . -");
    return u;
  }
  function cleanPassword(raw) {
    const p = isNone(raw) ? "" : String(raw);
    if (p.length < 6) throw new ApiError("Password must be at least 6 characters.");
    if (p.length > 200) throw new ApiError("Password is too long.");
    return p;
  }
  const OPEN = new Set(["/api/health", "/api/auth/login", "/api/auth/register", "/api/auth/logout", "/api/auth/me"]);
  const J = (data, status) => ({ status: status || 200, data });

  function route(method, path, query, b) {
    if (path.indexOf("/api/") === 0 && !OPEN.has(path)) currentUid();
    let m;
    if (path === "/api/health") return J({ ok: true, models: modelStatus() });

    // ---- accounts
    if (path === "/api/auth/register" && method === "POST") {
      const d = body(b); need(d, ["name", "username", "password"]);
      const username = cleanUsername(d.username), password = cleanPassword(d.password);
      if (rows("lifestyle_profiles").some((p) => p.username === username)) throw new ApiError("That username is already taken.", 409);
      const row = insert("lifestyle_profiles", { name: String(d.name).trim().slice(0, 60), age: isNone(d.age) ? null : d.age,
        gender: isNone(d.gender) ? null : d.gender, occupation: isNone(d.occupation) ? null : d.occupation,
        chronotype: isNone(d.chronotype) ? null : d.chronotype, username, password_hash: makeHash(password), created_at: nowStamp() });
      createAutoHabits(row.id);
      DB.uid = row.id; save();
      return J({ user: publicProfile(row) }, 201);
    }
    if (path === "/api/auth/login" && method === "POST") {
      const d = body(b);
      const username = (isNone(d.username) ? "" : String(d.username)).trim().toLowerCase();
      const password = isNone(d.password) ? "" : String(d.password);
      const now = Date.now();
      const recent = (failedLogins[username] || []).filter((t) => now - t < 300000);
      failedLogins[username] = recent;
      if (recent.length >= 5) throw new ApiError("Too many wrong attempts. Wait 5 minutes and try again.", 429);
      const row = rows("lifestyle_profiles").find((p) => p.username === username) || null;
      const ok = row && row.password_hash && checkHash(row.password_hash, password);
      if (!ok) { recent.push(now); throw new ApiError("Wrong username or password.", 401); }
      delete failedLogins[username];
      DB.uid = row.id; save();
      return J({ user: publicProfile(row) });
    }
    if (path === "/api/auth/logout" && method === "POST") { DB.uid = null; save(); return J({ ok: true }); }
    if (path === "/api/auth/me") {
      const row = isNone(DB.uid) ? null : byId("lifestyle_profiles", DB.uid);
      return J({ user: row ? publicProfile(row) : null });
    }

    // ---- daily check-in
    if (path === "/api/daily-log" && method === "POST") {
      const d = body(b), uid = userIdArg(d, null);
      need(d, ["log_date", "bedtime", "sleep_hours", "screen_time_hours", "steps", "exercise_minutes", "caffeine_mg", "mood_score", "productivity_rating"]);
      const logDate = isoDate(d.log_date, "log_date");
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(pyStr(d.bedtime))) throw new ApiError("bedtime must look like 23:30.");
      const row = { log_date: logDate, bedtime: pyStr(d.bedtime), sleep_hours: num(d, "sleep_hours", 0, 24),
        screen_time_hours: num(d, "screen_time_hours", 0, 24), steps: num(d, "steps", 0, 100000, true),
        exercise_minutes: num(d, "exercise_minutes", 0, 600, true), caffeine_mg: num(d, "caffeine_mg", 0, 2000, true),
        mood_score: num(d, "mood_score", 1, 10), productivity_rating: num(d, "productivity_rating", 1, 10, true) };
      const s = rows("sleep_logs").find((x) => x.user_id === uid && x.log_date === logDate);
      if (s) { s.bedtime = row.bedtime; s.sleep_hours = row.sleep_hours; }
      else insert("sleep_logs", { user_id: uid, log_date: logDate, bedtime: row.bedtime, sleep_hours: row.sleep_hours });
      const mt = rows("daily_metrics").find((x) => x.user_id === uid && x.log_date === logDate);
      const mv = { screen_time_hours: row.screen_time_hours, steps: row.steps, exercise_minutes: row.exercise_minutes,
        caffeine_mg: row.caffeine_mg, mood_score: row.mood_score, productivity_rating: row.productivity_rating };
      if (mt) Object.assign(mt, mv); else insert("daily_metrics", Object.assign({ user_id: uid, log_date: logDate }, mv));
      syncAutoHabitLogs(uid, row);
      const saved = enrich(row);
      return J({ saved: true, habits_done: saved.habits_done, habit_flags: saved.flags, productivity_class: saved.productivity_class }, 201);
    }
    if (path === "/api/daily-log" && method === "GET") {
      const uid = userIdArg(null, query);
      let limit = query.limit === undefined ? 30 : parseInt(query.limit, 10);
      if (isNaN(limit)) throw new ApiError("Server error: invalid limit", 500);
      limit = Math.min(limit, 365);
      const all = dailyRows(uid), part = limit > 0 ? all.slice(-limit) : all.slice(0, Math.max(0, all.length + limit));
      part.forEach((r) => { delete r.flags; });
      return J({ user_id: uid, logs: part });
    }

    // ---- habits
    if (path === "/api/habits" && method === "GET") return J(habitOverview(userIdArg(null, query)));
    if (path === "/api/habits" && method === "POST") {
      const d = body(b), uid = userIdArg(d, null); need(d, ["name"]);
      const h = insert("habits", { user_id: uid, name: d.name, kind: "manual", auto_key: null, active: 1, created_at: nowStamp() });
      return J({ id: h.id, name: d.name, kind: "manual" }, 201);
    }
    if ((m = /^\/api\/habits\/(\d+)\/log$/.exec(path)) && method === "POST") {
      const d = body(b), h = byId("habits", +m[1]);
      if (!h || h.user_id !== currentUid()) throw new ApiError("Habit not found.", 404);
      if (h.kind === "auto") throw new ApiError("This habit is computed automatically from your daily check-in.");
      const logDate = isoDate(d.log_date || iso(refDateFor(h.user_id)), "log_date");
      const done = ("completed" in d ? d.completed : true) ? 1 : 0;
      upsertHabitLog(h.id, h.user_id, logDate, done); save();
      return J({ saved: true, log_date: logDate, completed: done }, 201);
    }

    // ---- tasks
    if (path === "/api/tasks" && method === "GET") return J(tasksOverview(userIdArg(null, query), query.status));
    if (path === "/api/tasks" && method === "POST") {
      const d = body(b), uid = userIdArg(d, null); need(d, ["title"]);
      const due = d.due_date ? isoDate(d.due_date, "due_date") : null;
      const priority = "priority" in d ? d.priority : "medium";
      if (["low", "medium", "high"].indexOf(priority) < 0) throw new ApiError("priority must be low, medium or high.");
      const t = insert("tasks", { user_id: uid, title: d.title, due_date: due, priority, status: "pending", created_at: nowStamp(), completed_at: null });
      insert("task_logs", { task_id: t.id, user_id: uid, action: "created", note: null, created_at: nowStamp() });
      return J({ id: t.id }, 201);
    }
    if ((m = /^\/api\/tasks\/(\d+)(\/complete|\/postpone)?$/.exec(path))) {
      const tid = +m[1], sub = m[2];
      const getTask = () => { const t = byId("tasks", tid); if (!t || t.user_id !== currentUid()) throw new ApiError("Task not found.", 404); return t; };
      if (sub === "/complete" && method === "POST") {
        const t = getTask(), when = iso(refDateFor(t.user_id));
        t.status = "done"; t.completed_at = when;
        insert("task_logs", { task_id: tid, user_id: t.user_id, action: "completed", note: null, created_at: when });
        return J({ id: tid, status: "done" });
      }
      if (sub === "/postpone" && method === "POST") {
        const d = body(b), t = getTask(); need(d, ["new_due_date"]);
        const nd = isoDate(d.new_due_date, "new_due_date"), when = iso(refDateFor(t.user_id));
        const old = t.due_date; t.due_date = nd;
        insert("task_logs", { task_id: tid, user_id: t.user_id, action: "postponed", note: (old === null ? "None" : old) + " -> " + nd, created_at: when });
        return J({ id: tid, due_date: nd });
      }
      if (!sub && method === "DELETE") {
        getTask();
        DB.t.tasks = rows("tasks").filter((t) => t.id !== tid);
        DB.t.task_logs = rows("task_logs").filter((l) => l.task_id !== tid);       // like ON DELETE CASCADE
        return J({ deleted: tid });
      }
    }

    // ---- goals
    if (path === "/api/goals" && method === "GET") return J({ goals: goalsOverview(userIdArg(null, query)) });
    if (path === "/api/goals" && method === "POST") {
      const d = body(b), uid = userIdArg(d, null); need(d, ["title", "target_value", "deadline"]);
      const startDate = isoDate(d.start_date || iso(refDateFor(uid)), "start_date");
      const deadline = isoDate(d.deadline, "deadline");
      if (deadline <= startDate) throw new ApiError("deadline must be after the start date.");
      const target = num(d, "target_value");
      const sv = "start_value" in d ? Number(d.start_value) : 0;
      if (!isFinite(sv)) throw new ApiError("Server error: invalid start_value", 500);
      const g = insert("personal_goals", { user_id: uid, title: d.title, target_value: target, unit: isNone(d.unit) ? null : d.unit,
        start_value: sv, start_date: startDate, deadline, created_at: nowStamp() });
      return J({ id: g.id }, 201);
    }
    if ((m = /^\/api\/goals\/(\d+)\/progress$/.exec(path)) && method === "POST") {
      const d = body(b), g = byId("personal_goals", +m[1]);
      if (!g || g.user_id !== currentUid()) throw new ApiError("Goal not found.", 404);
      need(d, ["value"]);
      const logDate = isoDate(d.log_date || iso(refDateFor(g.user_id)), "log_date");
      const value = num(d, "value");
      const ex = rows("goal_progress").find((p) => p.goal_id === g.id && p.log_date === logDate);
      if (ex) ex.value = value; else insert("goal_progress", { goal_id: g.id, log_date: logDate, value });
      return J(goalProjection(g), 201);
    }

    // ---- analytics / predictions / reports
    if (path === "/api/analytics/productivity") return J(analytics(userIdArg(null, query)));
    if (path === "/api/predict/habit-adherence") { const uid = userIdArg(null, query); return J(predictNextWeek(uid, true)); }
    if (path === "/api/predict/productivity" && method === "POST") {
      const d = body(b), uid = userIdArg(d, null);
      let feats = isNone(d.features) ? null : d.features;
      if (feats !== null) {
        feats = Object.assign({}, feats);
        need(feats, ["sleep_hours", "screen_time_hours", "steps", "exercise_minutes", "caffeine_mg"]);
        if ((isNone(feats.bedtime_num) || feats.bedtime_num === "") && !feats.bedtime) throw new ApiError("Send bedtime (like 23:30) or bedtime_num.");
        ["sleep_hours", "screen_time_hours", "steps", "exercise_minutes", "caffeine_mg"].forEach((k) => { feats[k] = num(feats, k, 0); });
        if (!isNone(feats.bedtime_num) && feats.bedtime_num !== "") feats.bedtime_num = num(feats, "bedtime_num", 0, 24);
        else feats.bedtime_num = null;
      }
      return J(predictProductivityFor(uid, feats, true));
    }
    if (path === "/api/reports/weekly" && (method === "GET" || method === "POST")) {
      const uid = method === "POST" ? userIdArg(body(b), null) : userIdArg(null, query);
      let ws = query.week_start;
      if (ws) { try { parseDate(ws); } catch (e) { throw new ApiError("Server error: invalid week_start", 500); } }
      return J(buildWeeklyReport(uid, ws || null, true));
    }
    if (path === "/api/reports") {
      const uid = userIdArg(null, query);
      const list = rows("productivity_reports").filter((r) => r.user_id === uid).sort((a, b) => (a.week_start < b.week_start ? 1 : -1))
        .map((r) => ({ week_start: r.week_start, created_at: r.created_at }));
      return J({ reports: list });
    }
    if (path === "/api/dashboard") return J(dashboard(userIdArg(null, query)));
    if (path === "/api/achievements") return J(achievements(userIdArg(null, query)));
    return J({ error: "Not found" }, 404);
  }

  function handle(method, url, bodyText) {
    let u;
    try { u = new URL(url, "http://local.app/"); } catch (e) { return J({ error: "Not found" }, 404); }
    const query = {}; u.searchParams.forEach((v, k) => { query[k] = v; });
    let b = null;
    if (bodyText) { try { b = JSON.parse(bodyText); } catch (e) { b = null; } }
    try {
      const res = route(method.toUpperCase(), u.pathname, query, b);
      if (method.toUpperCase() !== "GET" || u.pathname === "/api/predict/habit-adherence" || u.pathname === "/api/reports/weekly") save();
      return res;
    } catch (e) {
      if (e instanceof ApiError) return J(e.code ? { error: e.message, code: e.code } : { error: e.message }, e.status);
      return J({ error: "Server error: " + (e && e.message ? e.message : e) }, 500);
    }
  }

  // ------------------------------------------------------------ plug in: every fetch("/api/...") is answered here
  loadDb();
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.indexOf("/api/") !== -1) {
      const method = (init && init.method) || "GET";
      const res = handle(method, url.slice(url.indexOf("/api/")), init && init.body);
      return Promise.resolve(new Response(JSON.stringify(res.data), { status: res.status, headers: { "Content-Type": "application/json" } }));
    }
    return realFetch ? realFetch(input, init) : Promise.reject(new Error("offline"));
  };
  // used by the backup buttons and by tests
  function exportBackup() {
    return JSON.stringify({ app: "lifestyle-habits", version: 1, exported_at: new Date().toISOString(), data: { t: DB.t, seq: DB.seq } });
  }
  // returns { ok: true, accounts, logs } or { ok: false, error }
  function restoreBackup(text) {
    let o;
    try { o = JSON.parse(text); } catch (e) { return { ok: false, error: "This file is not a valid backup (it could not be read)." }; }
    if (!o || o.app !== "lifestyle-habits" || o.version !== 1 || !o.data || !o.data.t || !o.data.seq)
      return { ok: false, error: "This file is not a Lifestyle & Habits backup." };
    const t = {}, seq = {};
    for (const name of TABLES) {
      const rowsIn = o.data.t[name];
      if (!Array.isArray(rowsIn)) return { ok: false, error: "The backup is incomplete (missing: " + name + ")." };
      for (const r of rowsIn) {
        if (!r || typeof r !== "object" || !Number.isInteger(r.id)) return { ok: false, error: "The backup has a damaged row in " + name + "." };
      }
      t[name] = rowsIn;
      seq[name] = Math.max(Number(o.data.seq[name]) || 0, ...rowsIn.map((r) => r.id), 0);
    }
    if (!t.lifestyle_profiles.length) return { ok: false, error: "The backup has no accounts." };
    DB = { version: 1, uid: null, seq, t };
    Object.keys(failedLogins).forEach((k) => { delete failedLogins[k]; });
    save();
    return { ok: !memoryOnly, accounts: t.lifestyle_profiles.length, logs: t.sleep_logs.length, error: memoryOnly ? "Could not save on this device." : undefined };
  }
  window.LH_OFFLINE = { handle, exportAll: () => JSON.stringify(DB), exportBackup, restoreBackup, memoryOnly: () => memoryOnly, reset: () => { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } loadDb(); } };
})();
