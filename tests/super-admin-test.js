process.env.MONITOR_CONSENT = process.env.MONITOR_CONSENT || "1";   // these suites cover the consent (ask-first) mode; the shipped default is office monitoring (no consent)
process.env.RECORDING_ENABLED = process.env.RECORDING_ENABLED || "1";   // 2.4.0: recording is off in CloudDesk; these checks keep covering the old backend code
// 2.3.0 SUPER ADMIN - platform-wide control (API level, real backend/server.js on the in-memory database).
// Meeting control without being the host (end, remove, lock, settings, history), account control (suspend,
// reactivate, roles, sessions), the dashboard, server-side enforcement, role separation and the audit log.
// Run: node super-admin-test.js
const path = require("path"), http = require("http");
process.env.PORT = process.env.PORT || "3124";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 240) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function req(method, p, { admin, user, body } = {}) {
  // admin API calls carry the admin account's CloudDesk login unless another one is given (user: "" = not logged in)
  if (user === undefined && p.startsWith("/api/admin/")) user = harness.adminLogin();
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const r = http.request({ host: "127.0.0.1", port: Number(process.env.PORT), path: p, method, headers: { ...(data.length ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...(admin ? { "X-Admin-Token": admin } : {}), ...(user ? { Authorization: "Bearer " + user } : {}) } }, res => {
      let t = ""; res.on("data", c => (t += c)); res.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, body: j, text: t }); });
    });
    r.on("error", reject); r.end(data);
  });
}

(async () => {
  await sleep(700);
  const H = "f00000000000000000000001", G = "f00000000000000000000002", X = "f00000000000000000000003";
  const PW = "User#Pass-1234", hash = await bcrypt.hash(PW, 4);
  harness.userStore.push({ _id: H, name: "Haram Atif", email: "haram@example.com", password: hash }, { _id: G, name: "Fiza Hamayil", email: "fiza@example.com", password: hash }, { _id: X, name: "Ali Raza", email: "ali@example.com", password: hash });
  harness.roomStore.push({ _id: "rA", name: "Team sync", code: "SUP001", options: { browserControl: true }, ownerId: H }, { _id: "rB", name: "Old review", code: "SUP002", options: {}, ownerId: G });
  harness.meetingStore.push({ _id: "mOld", userId: G, roomCode: "SUP002", startedAt: new Date(Date.now() - 7200e3), endedAt: new Date(Date.now() - 3600e3), durationSeconds: 3600, lastSeenAt: new Date(Date.now() - 3600e3) });
  const TH = tok(H), TG = tok(G), TX = tok(X);
  const A = (await req("POST", "/api/admin/setup", { body: { username: "site.owner", password: "Str0ng#Owner-Pass", name: "Owner" } })).body.token;
  let r = await req("GET", "/api/admin/me", { admin: A });
  check("the admin account is a Super Admin with every permission", r.body.admin.role === "superadmin" && r.body.admin.roleLabel === "Super Admin" && ["meetings.manage", "users.manage", "users.roles", "monitor.view"].every(p => r.body.admin.permissions.includes(p)), JSON.stringify(r.body.admin));

  const join = (T, pid, name, code = "SUP001", role = "guest") => req("POST", "/api/signal/" + code, { user: T, body: { type: "peer-join", sender: pid, data: { name, participantId: pid, role } } });
  const read = (T, pid, code = "SUP001") => req("GET", `/api/signal/${code}?after=0&me=${pid}`, { user: T });
  await join(TH, "pH", "Haram Atif", "SUP001", "host"); await join(TG, "pG", "Fiza Hamayil");
  await sleep(1300);

  // ---------- D. dashboard ----------
  r = await req("GET", "/api/admin/overview", { admin: A });
  const o = r.body;
  check("D dashboard: users, meetings (active + total), recordings, server/db, storage, security, admin activity", r.status === 200 && o.users.total === 4 && o.meetings.active === 1 && o.meetings.total === 2 && "active" in o.recordings && o.health.databaseOk === true && "recordingsBytes" in o.storage && "last24h" in o.security && Array.isArray(o.adminActivity), r.text.slice(0, 200));

  // ---------- A. all meetings, past and present ----------
  r = await req("GET", "/api/admin/meetings", { admin: A });
  const m1 = (r.body.meetings || []).find(m => m.code === "SUP001"), m2 = (r.body.meetings || []).find(m => m.code === "SUP002");
  check("A active AND past meetings are listed with status, owner, participants, duration", !!m1 && m1.status === "active" && m1.participantCountNow === 2 && m1.owner === "Haram Atif" && !!m2 && m2.status === "ended" && m2.sessions === 1 && m2.people.includes("Fiza Hamayil") && m2.durationSeconds === 3600, JSON.stringify([m1, m2]).slice(0, 220));
  r = await req("GET", "/api/admin/meetings/SUP001", { admin: A });
  check("A meeting detail: participants now (ids), settings, history, access sessions, recordings, monitoring, activity", r.status === 200 && r.body.participants.length === 2 && r.body.participants.every(p => p.pid) && "locked" in r.body.settings && Array.isArray(r.body.history) && Array.isArray(r.body.accessSessions) && Array.isArray(r.body.recordings) && Array.isArray(r.body.monitoring) && Array.isArray(r.body.activity));

  // ---------- B. host independence: a client cannot fake admin actions ----------
  r = await req("POST", "/api/signal/SUP001", { user: TH, body: { type: "admin-action", sender: "pH", data: { action: "end" } } });
  check("B the host cannot send an 'admin action' itself (only the server can)", r.status === 403, r.status);

  // ---------- A. remove a participant (no host approval) ----------
  r = await req("POST", "/api/admin/meetings/SUP001/remove", { admin: A, body: { pid: "pG", block: true } });
  check("A the admin removes a participant without being host", r.status === 200, r.text);
  let gm = await read(TG, "pG"), hm = await read(TH, "pH");
  check("A the removed participant's page is told to leave (server message only for them)", (gm.body.messages || []).some(m => m.type === "admin-action" && m.sender === "__server__" && m.data.action === "remove" && m.data.to === "pG"));
  check("A the other participant sees them leave, but gets no remove order", (hm.body.messages || []).some(m => m.type === "peer-left" && m.sender === "pG") && !(hm.body.messages || []).some(m => m.type === "admin-action"));
  r = await join(TG, "pG2", "Fiza Hamayil");
  check("A/B the removed person cannot come back (server refuses, the host cannot let them in)", r.status === 403 && r.body.code === "REMOVED_BY_ADMIN", r.status + " " + r.text);
  r = await req("GET", "/api/rooms/SUP001", { user: TG });
  check("A the join page refuses them too", r.status === 403, r.status);
  r = await req("POST", "/api/admin/meetings/SUP001/unblock", { admin: A, body: { userId: G } });
  r = await join(TG, "pG3", "Fiza Hamayil");
  check("A after 'Allow again' they can join again", r.status === 200, r.status);

  // ---------- A. settings: lock, remote access, recording ----------
  r = await req("PUT", "/api/admin/meetings/SUP001/settings", { admin: A, body: { locked: true, remoteAccess: false, recordingAllowed: false, name: "Team sync (managed)" } });
  check("A meeting settings saved by the admin", r.status === 200 && r.body.settings.locked && !r.body.settings.remoteAccess && !r.body.settings.recordingAllowed, r.text);
  r = await join(TX, "pX", "Ali Raza");
  check("A locked: a new person cannot join (423)", r.status === 423 && r.body.code === "MEETING_LOCKED", r.status);
  r = await join(TH, "pH2", "Haram Atif", "SUP001", "host");
  check("A locked: someone already in the meeting can reconnect (reload)", r.status === 200, r.status);
  await sleep(300);
  r = await req("POST", "/api/access/request", { user: TG, body: { code: "SUP001", me: "pG3", to: "pH2", mode: "chrome" } });
  check("A remote access turned off by the admin: requests refused", r.status === 403 && r.body.code === "DISABLED", r.status + " " + r.text);
  r = await req("POST", "/api/recordings/SUP001/request", { user: TG, body: { me: "pG3" } });
  check("A recording turned off by the admin: refused", r.status === 403 && r.body.code === "RECORDING_DISABLED", r.status);
  r = await req("PUT", "/api/admin/meetings/SUP001/settings", { admin: A, body: { locked: "yes" } });
  check("A invalid settings are refused (400)", r.status === 400, r.status);
  await req("PUT", "/api/admin/meetings/SUP001/settings", { admin: A, body: { locked: false, remoteAccess: true, recordingAllowed: true } });
  check("A the new meeting name is used", harness.roomStore.find(x => x.code === "SUP001").name === "Team sync (managed)");

  // ---------- A. end any meeting ----------
  r = await req("POST", "/api/admin/meetings/SUP001/end", { admin: A, body: { reason: "Policy check" } });
  check("A the admin ends a running meeting (both participants)", r.status === 200 && r.body.people === 2 && r.body.removed >= 2, r.text);
  hm = await read(TH, "pH2");
  check("A every page receives the server's end order with the reason", (hm.body.messages || []).some(m => m.type === "admin-action" && m.data.action === "end" && /Policy check/.test(m.data.message)));
  r = await join(TH, "pH3", "Haram Atif", "SUP001", "host");
  check("B even the HOST cannot restart an ended meeting (410)", r.status === 410 && r.body.code === "ENDED_BY_ADMIN", r.status);
  await sleep(1300);
  r = await req("GET", "/api/admin/meetings", { admin: A });
  check("A the meeting shows as 'ended by admin'", (r.body.meetings || []).find(m => m.code === "SUP001").status === "ended-by-admin");
  await req("POST", "/api/admin/meetings/SUP001/reopen", { admin: A });
  r = await join(TH, "pH4", "Haram Atif", "SUP001", "host");
  check("A after 'Reopen' it can be used again", r.status === 200, r.status);

  // ---------- C. accounts: roles ----------
  r = await req("PUT", `/api/admin/users/${X}/role`, { admin: A, body: { role: "restricted" } });
  check("C the admin sets a user role", r.status === 200, r.status);
  r = await req("POST", "/api/rooms", { user: TX, body: { name: "Mine", code: "XMEET1", options: { browserControl: false } } });
  check("C a restricted account cannot create meetings (403)", r.status === 403 && r.body.code === "ACCOUNT_RESTRICTED", r.status);
  r = await join(TX, "pX2", "Ali Raza", "SUP001");
  check("C ... but can join one", r.status === 200, r.status);
  await sleep(300);
  r = await req("POST", "/api/recordings/SUP001/request", { user: TX, body: { me: "pX2" } });
  check("C ... and cannot record (403)", r.status === 403 && r.body.code === "ACCOUNT_RESTRICTED", r.status);
  r = await req("PUT", `/api/admin/users/${X}/role`, { admin: A, body: { role: "god" } });
  check("C unknown roles are refused", r.status === 400, r.status);
  await req("PUT", `/api/admin/users/${X}/role`, { admin: A, body: { role: "user" } });
  r = await req("GET", "/api/admin/users", { admin: A });
  check("C the users list shows role and suspension", (r.body.users || []).every(u => "role" in u && "suspended" in u));

  // ---------- C. suspend / reactivate ----------
  const login = await req("POST", "/api/auth/login", { body: { email: "ali@example.com", password: PW } });
  const S = login.body.token;
  r = await req("POST", `/api/admin/users/${X}/suspend`, { admin: A, body: { reason: "Testing" } });
  check("C the admin suspends an account (sessions ended, removed from its meeting)", r.status === 200 && r.body.sessionsEnded >= 1 && r.body.removedFromMeetings === 1, r.text);
  const a1 = await req("GET", "/api/auth/me", { user: S }), a2 = await req("GET", "/api/auth/me", { user: TX }), a3 = await req("GET", "/api/signal/SUP001/latest", { user: TX });
  check("C a suspended account is refused at once everywhere (session AND older logins: 401)", a1.status === 401 && a2.status === 401 && a3.status === 401, [a1.status, a2.status, a3.status].join("/"));
  r = await req("POST", "/api/auth/login", { body: { email: "ali@example.com", password: PW } });
  check("C a suspended account cannot log in (403, clear message)", r.status === 403 && r.body.code === "ACCOUNT_SUSPENDED", r.status);
  r = await req("GET", `/api/admin/users/${X}/activity`, { admin: A });
  check("C account activity: status, sessions, meetings, log lines (no secrets)", r.status === 200 && r.body.user.suspended === true && r.body.sessions.some(s => s.status === "revoked") && Array.isArray(r.body.meetings) && Array.isArray(r.body.activity) && !r.text.includes(S) && !r.text.includes(hash) && !/sidHash|"password":/i.test(r.text), r.text.slice(0, 200));
  r = await req("POST", `/api/admin/users/${X}/reactivate`, { admin: A });
  const back = await req("POST", "/api/auth/login", { body: { email: "ali@example.com", password: PW } });
  check("C reactivated: the account can log in again", r.status === 200 && back.status === 200, back.status);
  r = await req("POST", `/api/admin/users/${X}/revoke-sessions`, { admin: A });
  const after = await req("GET", "/api/auth/me", { user: back.body.token });
  check("C 'log out everywhere' ends the account's sessions", r.status === 200 && r.body.revoked >= 1 && after.status === 401, r.text);

  // ---------- separation of permissions ----------
  const userTry = await Promise.all([req("GET", "/api/admin/overview", { user: TH }), req("GET", "/api/admin/meetings", { user: TH }), req("POST", "/api/admin/meetings/SUP001/end", { user: TH, body: {} }), req("POST", `/api/admin/users/${G}/suspend`, { user: TH, body: {} })]);
  check("users (even a meeting host) cannot use any Super Admin API (403)", userTry.every(x => x.status === 403), userTry.map(x => x.status).join(","));
  harness.adminStore[0].role = "auditor";
  const au = await Promise.all([req("GET", "/api/admin/meetings", { admin: A }), req("POST", "/api/admin/meetings/SUP001/end", { admin: A, body: {} }), req("POST", `/api/admin/users/${G}/suspend`, { admin: A, body: {} }), req("PUT", `/api/admin/users/${G}/role`, { admin: A, body: { role: "user" } })]);
  check("roles: an auditor can view meetings but not end meetings, suspend or change roles", au[0].status === 200 && au.slice(1).every(x => x.status === 403), au.map(x => x.status).join(","));
  harness.adminStore[0].role = "owner";
  r = await req("POST", "/api/admin/meetings/SUP001/end", { admin: A, body: {} });
  check("roles: the older role name 'owner' still has Super Admin power", r.status === 200, r.status);
  await req("POST", "/api/admin/meetings/SUP001/reopen", { admin: A });
  harness.adminStore[0].role = "superadmin";

  // ---------- E. everything privileged is logged, nothing secret ----------
  await sleep(300);
  r = await req("GET", "/api/admin/logs?limit=1000", { admin: A });
  const acts = new Set((r.body.logs || []).map(l => l.action));
  const need = ["meeting.participant_removed", "meeting.participant_allowed_again", "meeting.settings_changed", "meeting.ended_by_admin", "meeting.reopened", "user.role_changed", "user.suspend", "user.reactivate", "user.sessions_revoked", "user.login_refused", "admin.denied"];
  check("E every privileged admin action is in the audit log", need.every(a => acts.has(a)), "missing: " + need.filter(a => !acts.has(a)).join(","));
  const all = JSON.stringify(harness.auditStore);
  check("E the log holds no passwords or tokens", !all.includes(PW) && !all.includes(S) && !all.includes(A));
  r = await req("GET", "/api/admin/overview", { admin: A });
  check("D security events and admin activity appear on the dashboard", r.body.security.last24h > 0 && r.body.security.recent.length > 0 && r.body.adminActivity.length > 0);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
