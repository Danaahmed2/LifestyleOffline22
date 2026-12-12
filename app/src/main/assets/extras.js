/* Extra screens for the Android app: Achievements and Settings (Appearance + reminder + backup). */
"use strict";

const hasAndroid = (fn) => !!(window.Android && typeof window.Android[fn] === "function");

/* ------------------------------------------------------------- Achievements */
screens.achievements = async (v) => {
  const a = await api("/achievements?user_id=" + state.uid);
  const s = a.streaks;
  const groups = [];
  a.badges.forEach((b) => { let g = groups.find((x) => x.name === b.group); if (!g) { g = { name: b.group, list: [] }; groups.push(g); } g.list.push(b); });
  const nextTxt = a.next_level ? (a.next_level_at - a.earned) + " more badge(s) to reach " + a.next_level : "Top level reached";
  v.innerHTML = head("Achievements", "Badges and streaks that grow as you log your days and finish your habits, tasks and goals.") + `
  <div class="grid g4">
    <div class="card stat"><div class="label">Logging streak</div><div class="value">${s.logging_current} day(s)</div><div class="sub">days in a row up to your latest check-in</div></div>
    <div class="card stat"><div class="label">Best logging streak</div><div class="value">${s.logging_best} day(s)</div><div class="sub">your record</div></div>
    <div class="card stat"><div class="label">Best habit streak</div><div class="value">${s.habit_best} day(s)</div><div class="sub">${s.perfect_days} perfect day(s) with 5 of 5 habits</div></div>
    <div class="card stat"><div class="label">Level</div><div class="value">${esc(a.level)}</div><div class="sub">${a.earned} of ${a.total} badges · ${esc(nextTxt)}</div></div>
  </div>
  ${groups.map((g) => `<div class="card" style="margin-top:16px"><h2>${esc(g.name)}</h2><div class="list">${g.list.map((b) => `
    <div class="item">
      <div style="flex:1 1 220px"><div class="title">${esc(b.title)}</div><div class="meta">${esc(b.desc)}</div>
        <div style="margin-top:8px">${progressBar(b.progress, b.earned ? "good" : "")}</div></div>
      <span class="pill ${b.earned ? "good" : ""}">${b.earned ? "Earned" : Math.min(b.current, b.target) + " / " + b.target}</span>
    </div>`).join("")}</div></div>`).join("")}`;
};

/* ------------------------------------------------------------- Settings */
function backupName() { return "lifestyle-habits-backup-" + new Date().toISOString().slice(0, 10) + ".json"; }
function stamp(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function setStamp(key, val) { try { localStorage.setItem(key, val); } catch (e) { /* ignore */ } }

function applyRestore(text) {
  const r = window.LH_OFFLINE.restoreBackup(text);
  if (!r.ok) { toast(r.error || "Could not restore this backup.", true); return; }
  toast("Backup restored: " + r.accounts + " account(s), " + r.logs + " logged day(s). Please log in.");
  showAuth(); authTab("login"); $("#view").innerHTML = "";
}
window.LH_onBackupSaved = (ok) => { if (ok) { setStamp("lh_last_backup", new Date().toISOString().slice(0, 10)); toast("Backup saved."); if (location.hash === "#settings") render(); } else toast("Backup was not saved.", true); };
window.LH_onBackupPicked = () => {
  let text = "";
  try { text = window.Android.takePickedBackup(); } catch (e) { /* ignore */ }
  if (!text) { toast("No file was chosen.", true); return; }
  applyRestore(text);
};

screens.settings = async (v) => {
  const native = hasAndroid("getReminder");
  let rem = { enabled: false, hour: 20, minute: 0, notifications_allowed: true };
  if (native) { try { rem = Object.assign(rem, JSON.parse(window.Android.getReminder())); } catch (e) { /* use defaults */ } }
  const d = await api("/dashboard?user_id=" + state.uid);
  const hh = String(rem.hour).padStart(2, "0") + ":" + String(rem.minute).padStart(2, "0");
  const last = stamp("lh_last_backup");
  const isLight = document.body.classList.contains("light");

  v.innerHTML = head("Settings", "Theme, daily reminder, backup and your account.") + `
  <div class="card"><h2>Appearance</h2>
    <p class="note">Switch between Modern Dark Glass and Soft Light Minimal themes.</p>
    <div class="inline" style="margin-top:10px">
      <button class="btn ${!isLight ? "" : "ghost"}" id="setDarkBtn" type="button">🌙 Dark Glass</button>
      <button class="btn ${isLight ? "" : "ghost"}" id="setLightBtn" type="button">☀️ Light Minimal</button>
    </div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Daily reminder</h2>
    ${native ? "" : '<p class="note">Reminders work in the Android app. Install the APK on your phone to use them.</p>'}
    <form id="remForm" class="inline">
      <label>Remind me at<input type="time" name="time" value="${hh}" required ${native ? "" : "disabled"}></label>
      <label>Reminder<select name="enabled" ${native ? "" : "disabled"}><option value="1" ${rem.enabled ? "selected" : ""}>On</option><option value="0" ${rem.enabled ? "selected" : ""}>Off</option></select></label>
      <button class="btn" type="submit" ${native ? "" : "disabled"}>Save</button>
      <button class="btn ghost" id="remTest" type="button" ${native ? "" : "disabled"}>Send a test</button>
    </form>
    ${native && rem.enabled && rem.notifications_allowed === false ? '<div class="callout bad" style="margin-top:12px">Notifications are blocked for this app. Allow them in the phone settings (Apps, Lifestyle &amp; Habits, Notifications) or the reminder will not show.</div>' : ""}
  </div>
  <div class="card" style="margin-top:16px"><h2>Backup and restore</h2>
    <p class="note">${last ? "Last backup: " + esc(last) + "." : "You have not saved a backup yet."} Your data lives only on this phone, so save a backup before changing phones or reinstalling the app.</p>
    <div class="inline" style="margin-top:10px"><button class="btn" id="bkSave" type="button">Save backup</button><button class="btn ghost" id="bkRestore" type="button">Restore from a backup</button></div>
    <input type="file" id="bkFile" accept=".json,application/json" hidden>
  </div>
  <div class="card" style="margin-top:16px"><h2>This account</h2>
    <div class="list"><div class="item"><span>Name</span><strong>${esc(state.user.name)}</strong></div>
    <div class="item"><span>Username</span><strong>${esc(state.user.username)}</strong></div>
    <div class="item"><span>Days logged</span><strong>${d.days_logged}</strong></div></div>
  </div>`;

  $("#setDarkBtn").addEventListener("click", () => { applyTheme("dark"); render(); });
  $("#setLightBtn").addEventListener("click", () => { applyTheme("light"); render(); });

  $("#remForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!native) return;
    const [h, m] = e.target.time.value.split(":").map(Number);
    const on = e.target.enabled.value === "1";
    window.Android.setReminder(on, h, m);
    toast(on ? "Reminder set for " + e.target.time.value + " every day." : "Reminder turned off.");
    setTimeout(render, 600);
  });
  $("#remTest").addEventListener("click", () => { if (native) { window.Android.testNotification(); toast("Test notification sent."); } });

  $("#bkSave").addEventListener("click", () => {
    const json = window.LH_OFFLINE.exportBackup();
    if (hasAndroid("saveBackup")) { window.Android.saveBackup(json, backupName()); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" })); a.download = backupName();
    document.body.appendChild(a); a.click(); a.remove(); setStamp("lh_last_backup", new Date().toISOString().slice(0, 10));
    toast("Backup downloaded."); setTimeout(render, 300);
  });
  $("#bkRestore").addEventListener("click", () => {
    if (!confirm("Restore replaces everything on this phone with the backup. Continue?")) return;
    if (hasAndroid("pickBackup")) window.Android.pickBackup(); else $("#bkFile").click();
  });
  $("#bkFile").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    applyRestore(await f.text());
  });
};