// 2.2.0 admin account: separate from user accounts (backend/lib/admin-auth.js, routes/admin.js, models/admin.js).
// Runs the REAL backend/server.js on the in-memory stand-in (harness.js). Email is replaced by a stand-in that keeps
// the sent messages, so the "Forgot password" code can be read.
// Checks: first-time setup only on the server computer (never through a dev tunnel), strong passwords, only a hash
// stored, user logins never give admin access, guessing locks sign-in, forged / expired / old sessions refused,
// forgotten password by email code and on the server computer, account settings, deleting users, /admin address.
// Run: node admin-auth-test.js
const path = require("path"), http = require("http"), crypto = require("crypto");
process.env.PORT = process.env.PORT || "3108";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
process.env.GMAIL_USER = "site.owner.main@gmail.com";   // the site's main email (gets the security alert)

const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const adminAuth = require(path.resolve(__dirname, "../backend/lib/admin-auth"));
const mailer = require(path.resolve(__dirname, "../backend/lib/mailer"));
const sent = [];
let mailOn = true;
mailer.isConfigured = () => mailOn;
mailer.send = async m => { sent.push(m); return { ok: true }; };

const BASE = "http://127.0.0.1:" + process.env.PORT;
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 240) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// raw http so the Host header can be set (fetch would drop it)
function req(method, p, { admin, user, body, xff, host, headers } = {}) {
  // admin API calls carry the admin account's CloudDesk login unless another one is given (user: "" = not logged in)
  if (user === undefined && p.startsWith("/api/admin/")) user = harness.adminLogin();
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : "";
    const h = { ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
      ...(admin ? { "X-Admin-Token": admin } : {}), ...(user ? { Authorization: "Bearer " + user } : {}),
      ...(xff ? { "X-Forwarded-For": xff } : {}), ...(host ? { Host: host } : {}), ...(headers || {}) };
    const r = http.request({ host: "127.0.0.1", port: Number(process.env.PORT), path: p, method, headers: h }, res => {
      let t = ""; res.on("data", c => (t += c));
      res.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, body: j, text: t, headers: res.headers }); });
    });
    r.on("error", reject); r.end(data);
  });
}
const REMOTE = "198.51.100.5";
const PW = "Str0ng#Owner-Pass", NAME = "site.owner";

(async () => {
  await sleep(600);
  const U = "c00000000000000000000001", U2 = "c00000000000000000000002";
  harness.userStore.push({ _id: U, name: "Normal User", email: "user@example.com" }, { _id: U2, name: "Second User", email: "second@example.com" });
  harness.connectionStore.push({ _id: "cU2conn00000000000000001", userId: U2, client: "browser", disconnectedAt: null, lastSeenAt: new Date() });

  // ---------- the /admin address ----------
  let r = await req("GET", "/admin");
  check("/admin opens the admin page", r.status === 200 && /Admin sign in/.test(r.text) && /noindex/.test(r.headers["x-robots-tag"] || ""), r.status);
  r = await req("GET", "/admin/");
  check("/admin/ redirects to /admin", r.status === 301 && r.headers.location === "/admin", r.status + " " + r.headers.location);
  for (const f of ["index.html", "dashboard.html", "desktop-app.html", "about.html"]) {
    r = await req("GET", "/" + f);
    const links = (r.text.match(/href="(admin|admin\.html|\/admin)"/g) || []).length;
    check(`the pages everyone gets contain no admin link (js/app.js adds it for the two admin accounts) (${f})`, r.status === 200 && !/Admin authorities/.test(r.text) && links === 0, links);
  }

  // ---------- first start: setup only on the server computer ----------
  r = await req("GET", "/api/admin/status", { xff: REMOTE });
  check("status from another computer: no admin yet, cannot create one", r.status === 200 && r.body.adminExists === false && r.body.canSetup === false, JSON.stringify(r.body));
  r = await req("GET", "/api/admin/status");
  check("status on the server computer (localhost): can create the admin account", r.body.canSetup === true, JSON.stringify(r.body));
  r = await req("POST", "/api/admin/setup", { body: { username: NAME, password: PW }, xff: REMOTE });
  check("setup through a proxy / dev tunnel (X-Forwarded-For) is refused", r.status === 403 && harness.adminStore.length === 0, r.status);
  r = await req("POST", "/api/admin/setup", { body: { username: NAME, password: PW }, host: "abcd-3000.inc1.devtunnels.ms" });
  check("setup with a tunnel Host header is refused", r.status === 403 && harness.adminStore.length === 0, r.status);
  r = await req("POST", "/api/admin/setup", { body: { username: NAME, password: PW }, headers: { "X-Forwarded-Host": "abcd-3000.inc1.devtunnels.ms" } });
  check("setup with X-Forwarded-Host is refused", r.status === 403 && harness.adminStore.length === 0, r.status);
  r = await req("POST", "/api/admin/setup", { user: tok(U), body: { username: NAME, password: PW }, xff: REMOTE });
  check("a logged-in USER from another computer cannot create the admin account either", r.status === 403 && harness.adminStore.length === 0, r.status);
  const weak = [["ab", PW], [NAME, "short1A!"], [NAME, "alllowercase123!"], [NAME, "NoNumbersHere!!"], [NAME, "NoSymbols12345A"], [NAME, "Password123456!"], ["owner", "Owner#Pass-2026x"]];
  let weakOk = true;
  for (const [u, p] of weak) { r = await req("POST", "/api/admin/setup", { body: { username: u, password: p } }); if (r.status !== 400) weakOk = false; }
  check("weak passwords / bad usernames are refused (" + weak.length + " cases), nothing saved", weakOk && harness.adminStore.length === 0);
  r = await req("POST", "/api/admin/setup", { body: { username: NAME, password: PW, email: "bad-email" } });
  check("an invalid recovery email is refused", r.status === 400 && harness.adminStore.length === 0, r.body.message);
  r = await req("POST", "/api/admin/setup", { body: { username: NAME, password: PW, name: "Site Owner", email: "Owner@Example.com" } });
  const T1 = r.body.token;
  check("on the server computer the admin account is created and signed in at once", r.status === 200 && !!T1 && r.body.admin && r.body.admin.username === NAME, r.status);
  const doc = harness.adminStore[0] || {};
  check("only a scrypt hash is stored, never the password", !!doc.passwordHash && /^scrypt\$32768\$8\$1\$64\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(doc.passwordHash) && !JSON.stringify(doc).includes(PW));
  check("the recovery email is stored in lower case", doc.email === "owner@example.com");
  r = await req("POST", "/api/admin/setup", { body: { username: "second", password: "An0ther#Admin-Pass" } });
  check("a second admin account can never be created (even on the server computer)", r.status === 403 && r.body.code === "ADMIN_EXISTS" && harness.adminStore.length === 1, r.status);
  r = await req("GET", "/api/admin/status", { xff: REMOTE });
  check("status after setup: admin exists, no setup", r.body.adminExists === true && r.body.canSetup === false);

  // ---------- user accounts never give admin access ----------
  for (const p of ["/api/admin/me", "/api/admin/users", "/api/admin/users/" + U]) {
    r = await req("GET", p, { user: tok(U) });
    check(`a user login gives no admin access (${p.replace(U, ":id")}) -> 403`, r.status === 403 && !r.body.users && !r.body.user);
  }
  r = await req("GET", "/api/admin/status", { user: "" });
  check("not logged in to CloudDesk: even the admin sign-in is refused (401)", r.status === 401 && r.body.code === "ADMIN_USER_LOGIN_REQUIRED", r.status);
  r = await req("POST", "/api/admin/login", { user: tok(U), body: { username: NAME, password: PW } });
  check("the right admin password from a normal account gives no session (403)", r.status === 403 && !r.body.token, r.status);
  r = await req("GET", "/api/admin/users", { admin: T1, user: tok(U) });
  check("a valid admin session used with a normal account's login -> 403", r.status === 403 && !r.body.users, r.status);
  r = await req("GET", "/api/admin/users", { admin: T1, user: "" });
  check("a valid admin session without a CloudDesk login -> 401", r.status === 401 && !r.body.users, r.status);
  r = await req("GET", "/api/admin/users", { admin: tok(U) });
  check("a user login token used as admin token -> 401", r.status === 401);
  r = await req("POST", "/api/admin/login", { body: { username: "user@example.com", password: "whatever-123" } });
  check("a user's email + password cannot sign in as admin", r.status === 401 && !r.body.token);
  r = await req("GET", "/api/auth/me", { user: tok(U) });
  check("/api/auth/me: a normal user is not an admin", r.status === 200 && r.body.user.isAdmin === false && !("canSetupAdmin" in r.body.user), JSON.stringify(r.body.user));

  // ---------- sessions ----------
  r = await req("GET", "/api/admin/users", { admin: T1 });
  check("with the admin session the users come back", r.status === 200 && Array.isArray(r.body.users) && r.body.users.length === 3);   // the two users and the admin's own account
  check("admin answers are never cached", /no-store/.test(r.headers["cache-control"] || ""));
  r = await req("GET", "/api/admin/me", { admin: T1 });
  check("/api/admin/me shows the admin (no password data)", r.status === 200 && r.body.admin.username === NAME && r.body.admin.name === "Site Owner" && !JSON.stringify(r.body).includes("scrypt"));
  const forged = T1.slice(0, -3) + (T1.slice(-3) === "AAA" ? "BBB" : "AAA");
  check("a changed (forged) admin session -> 401", (await req("GET", "/api/admin/users", { admin: forged })).status === 401);
  const key = crypto.createHmac("sha256", "test-secret").update("clouddesk-admin-session:" + doc.sessionVersion).digest();
  const expired = jwt.sign({ typ: "admin", aid: "owner", jti: "x1", exp: Math.floor(Date.now() / 1000) - 5 }, key, { algorithm: "HS256", audience: "clouddesk-admin" });
  check("an expired admin session -> 401", (await req("GET", "/api/admin/users", { admin: expired })).status === 401);
  const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url") + "." + Buffer.from(JSON.stringify({ typ: "admin", aid: "owner", jti: "x2", aud: "clouddesk-admin" })).toString("base64url") + ".";
  check("an unsigned ('alg: none') admin session -> 401", (await req("GET", "/api/admin/users", { admin: none })).status === 401);
  const plainKey = jwt.sign({ typ: "admin", aid: "owner", jti: "x3" }, "test-secret", { algorithm: "HS256", audience: "clouddesk-admin", expiresIn: 600 });
  check("a session signed with the user-login key -> 401", (await req("GET", "/api/admin/users", { admin: plainKey })).status === 401);

  // ---------- signing in ----------
  r = await req("POST", "/api/admin/login", { body: { username: NAME.toUpperCase(), password: PW }, xff: REMOTE });
  const T2 = r.body.token;
  check("sign in from another computer with username + password (username not case sensitive)", r.status === 200 && !!T2);
  check("bad sign-in input -> 400", (await req("POST", "/api/admin/login", { body: { username: { $ne: "" }, password: { $ne: "" } } })).status === 400);
  adminAuth.resetTries();
  const ip = "203.0.113.10";
  r = await req("POST", "/api/admin/login", { body: { username: "nobody", password: PW }, xff: ip });
  const a1 = r.body;
  r = await req("POST", "/api/admin/login", { body: { username: NAME, password: "Wrong#Password1" }, xff: ip });
  check("wrong username and wrong password give the same kind of answer", a1.code === "ADMIN_LOGIN_FAILED" && r.body.code === "ADMIN_LOGIN_FAILED" && /Wrong username or password/.test(a1.message) && r.body.triesLeft === 3, a1.message);
  await req("POST", "/api/admin/login", { body: { username: NAME, password: "Wrong#Password2" }, xff: ip });
  await req("POST", "/api/admin/login", { body: { username: NAME, password: "Wrong#Password3" }, xff: ip });
  r = await req("POST", "/api/admin/login", { body: { username: NAME, password: "Wrong#Password4" }, xff: ip });
  const alerts = sent.filter(m => /security alert/i.test(m.subject || ""));
  check("2 wrong admin passwords in a row: a security alert email goes to the site's main email (with the IP)", alerts.length >= 1 && /site\.owner\.main@gmail\.com/.test(alerts[0].to) && /203\.0\.113\.10/.test(alerts[0].text), alerts.length + " " + (alerts[0] && alerts[0].to));
  check("the first wrong try only says 'try again'", /try again/i.test(a1.message), a1.message);
  check("the 5th wrong try locks admin sign-in for 15 minutes (429)", r.status === 429 && new Date(r.body.lockedUntil) - Date.now() > 14 * 60000, r.status);
  r = await req("POST", "/api/admin/login", { body: { username: NAME, password: PW }, xff: ip });
  check("while locked even the right password gives no session", r.status === 429 && !r.body.token && Number(r.headers["retry-after"]) > 800);
  r = await req("POST", "/api/admin/login", { body: { username: NAME, password: PW }, xff: "198.51.100.99" });
  check("the account is locked from other IP addresses too", r.status === 429);
  check("sessions from before the lock keep working", (await req("GET", "/api/admin/users", { admin: T2 })).status === 200);
  adminAuth.resetTries();

  // ---------- sign out ----------
  const T3 = (await req("POST", "/api/admin/login", { body: { username: NAME, password: PW } })).body.token;
  r = await req("POST", "/api/admin/logout", { admin: T3 });
  check("'Sign out' ends that admin session", r.status === 200 && (await req("GET", "/api/admin/users", { admin: T3 })).status === 401);
  check("other admin sessions stay signed in", (await req("GET", "/api/admin/users", { admin: T2 })).status === 200);

  // ---------- account settings ----------
  r = await req("POST", "/api/admin/account", { admin: T2, body: { currentPassword: "Wrong#Password9", name: "X" } });
  check("account settings need the current password", r.status === 401);
  r = await req("POST", "/api/admin/account", { admin: T2, body: { currentPassword: PW, newPassword: "weak" } });
  check("a weak new password is refused", r.status === 400);
  r = await req("POST", "/api/admin/account", { admin: T2, body: { currentPassword: PW, name: "Owner Person", email: "new@example.com" } });
  check("name and email can be changed (session stays)", r.status === 200 && r.body.admin.name === "Owner Person" && r.body.admin.email === "new@example.com" && (await req("GET", "/api/admin/me", { admin: T2 })).status === 200);
  const NEW = "N3w#Owner-Pass-27";
  r = await req("POST", "/api/admin/account", { admin: T2, body: { currentPassword: PW, username: "owner.admin", newPassword: NEW } });
  const T4 = r.body.token;
  check("username + password can be changed; the admin gets a fresh session", r.status === 200 && !!T4 && (await req("GET", "/api/admin/me", { admin: T4 })).status === 200);
  check("after a password change every OLD admin session ends", (await req("GET", "/api/admin/users", { admin: T2 })).status === 401 && (await req("GET", "/api/admin/users", { admin: T1 })).status === 401);
  check("the old password no longer works, the new one does", (await req("POST", "/api/admin/login", { body: { username: "owner.admin", password: PW } })).status === 401 && (await req("POST", "/api/admin/login", { body: { username: "owner.admin", password: NEW } })).status === 200);
  adminAuth.resetTries();

  // ---------- forgotten password: email code ----------
  sent.length = 0;
  r = await req("POST", "/api/admin/forgot", { body: { who: "someone-else" }, xff: REMOTE });
  check("forgot with a wrong username: the same answer, but no email is sent", r.status === 200 && /If you typed the admin username/.test(r.body.message) && sent.length === 0);
  r = await req("POST", "/api/admin/forgot", { body: { who: "NEW@example.com" }, xff: "198.51.100.6" });
  const code = ((sent[0] || {}).text || "").match(/\b(\d{6})\b/);
  check("forgot with the admin email: a 6-digit code is emailed to the admin email", r.status === 200 && sent.length === 1 && sent[0].to === "new@example.com" && !!code, sent[0] && sent[0].to);
  r = await req("POST", "/api/admin/reset", { body: { code: "000000", newPassword: "Res3t#Owner-Pass" }, xff: "198.51.100.6" });
  check("a wrong code is refused", r.status === 401 && r.body.code === "ADMIN_CODE_WRONG");
  r = await req("POST", "/api/admin/reset", { body: { code: code && code[1], newPassword: "weak" }, xff: "198.51.100.6" });
  check("a weak new password is refused even with the right code", r.status === 400);
  r = await req("POST", "/api/admin/reset", { body: { code: code && code[1], newPassword: "Res3t#Owner-Pass" }, xff: "198.51.100.6" });
  check("the right code + a strong password: new password saved and signed in", r.status === 200 && !!r.body.token && (await adminAuth.verifyLogin("owner.admin", "Res3t#Owner-Pass")));
  r = await req("POST", "/api/admin/reset", { body: { code: code && code[1], newPassword: "Again#Owner-Pass9" }, xff: "198.51.100.6" });
  check("a code works only once", r.status === 401);
  await req("POST", "/api/admin/forgot", { body: { who: "owner.admin" }, xff: "198.51.100.7" });
  adminAuth.resetTries();
  for (let i = 0; i < 5; i++) await req("POST", "/api/admin/reset", { body: { code: String(100000 + i), newPassword: "Again#Owner-Pass9" }, xff: "198.51.100." + (20 + i) });
  const code2 = ((sent[sent.length - 1] || {}).text || "").match(/\b(\d{6})\b/);
  adminAuth.resetTries();
  r = await req("POST", "/api/admin/reset", { body: { code: code2 && code2[1], newPassword: "Again#Owner-Pass9" }, xff: "198.51.100.30" });
  check("after 5 wrong codes the code is cancelled (even the right one stops working)", r.status === 401);
  adminAuth.resetTries();
  for (let i = 0; i < 3; i++) await req("POST", "/api/admin/forgot", { body: { who: "x" }, xff: "198.51.100.40" });
  r = await req("POST", "/api/admin/forgot", { body: { who: "x" }, xff: "198.51.100.40" });
  check("asking for codes is limited (3 per 15 minutes per IP)", r.status === 429);
  mailOn = false;
  r = await req("POST", "/api/admin/forgot", { body: { who: "owner.admin" }, xff: "198.51.100.41" });
  check("without email settings: a clear message", r.status === 503 && r.body.code === "MAIL_NOT_READY");
  mailOn = true;

  // ---------- forgotten password on the server computer ----------
  r = await req("POST", "/api/admin/reset-here", { body: { newPassword: "Here#Owner-Pass-1" }, xff: REMOTE });
  check("'set a new password here' is refused from another computer", r.status === 403);
  r = await req("GET", "/api/admin/status");
  check("on the server computer the page offers 'set a new password here'", r.body.canResetHere === true);
  r = await req("POST", "/api/admin/reset-here", { body: { newPassword: "Here#Owner-Pass-1" } });
  check("on the server computer a forgotten password can be replaced directly", r.status === 200 && !!r.body.token && (await adminAuth.verifyLogin("owner.admin", "Here#Owner-Pass-1")));
  const T5 = r.body.token;

  // ---------- deleting users ----------
  r = await req("DELETE", "/api/admin/users/" + U2, { user: tok(U) });
  check("a user login cannot delete users (403)", r.status === 403 && harness.userStore.some(u => u._id === U2));
  harness.meetingStore.push({ _id: "m1", userId: U2, name: "Old meeting" });
  harness.roomStore.push({ _id: "r1", code: "ROOMX1", ownerId: U2 });
  r = await req("DELETE", "/api/admin/users/" + U2, { admin: T5 });
  check("the admin deletes a user: account, connections, meetings history and owned rooms are gone", r.status === 200 && !harness.userStore.some(u => u._id === U2) && !harness.connectionStore.some(c => c.userId === U2) && !harness.meetingStore.some(m => m.userId === U2) && !harness.roomStore.some(x => x.ownerId === U2), JSON.stringify(r.body));
  r = await req("GET", "/api/auth/me", { user: tok(U2) });
  check("the deleted user is signed out on the next request", r.status === 401);
  r = await req("POST", "/api/presence/heartbeat", { user: tok(U2), body: { page: "dashboard.html" } });
  check("the deleted user cannot come back online with an old login", r.status === 401);
  check("deleting a user that does not exist -> 404", (await req("DELETE", "/api/admin/users/nope", { admin: T5 })).status === 404);
  check("the other users stay", harness.userStore.some(u => u._id === U));

  // ---------- live hosting: admin account from the environment settings ----------
  harness.adminStore.length = 0;
  process.env.ADMIN_USERNAME = "env.admin"; process.env.ADMIN_PASSWORD = "Env#Admin-Pass-2026"; process.env.ADMIN_EMAIL = "env@example.com";
  check("ADMIN_USERNAME / ADMIN_PASSWORD create the admin account when there is none", (await adminAuth.bootstrapFromEnv()) === true && !!(await adminAuth.verifyLogin("env.admin", "Env#Admin-Pass-2026")));
  process.env.ADMIN_PASSWORD = "Other#Admin-Pass-2027";
  check("...and never overwrite an existing admin account", (await adminAuth.bootstrapFromEnv()) === false && !!(await adminAuth.verifyLogin("env.admin", "Env#Admin-Pass-2026")));
  delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD; delete process.env.ADMIN_EMAIL;

  // ---------- an admin account without a recovery email: a clear message instead of silence ----------
  harness.adminStore[0].email = "";
  r = await req("POST", "/api/admin/forgot", { body: { who: "env.admin" }, xff: "198.51.100.60" });
  check("forgot without a saved recovery email: a clear message (no silent nothing)", r.status === 400 && r.body.code === "ADMIN_NO_EMAIL" && /Set a new password here|reset-admin/.test(r.body.message), r.body.message);
  r = await req("POST", "/api/admin/reset-here", { body: { newPassword: "Here#Again-Pass-2", username: "new.owner", email: "new.owner@gmail.com" } });
  check("on the server computer: new username + recovery email + password in one step", r.status === 200 && (await adminAuth.verifyLogin("new.owner", "Here#Again-Pass-2")) && harness.adminStore[0].email === "new.owner@gmail.com");

  // ---------- npm run reset-admin (terminal): the admin account is removed at the next start ----------
  const fs = require("fs");
  require("child_process").execFileSync(process.execPath, [path.resolve(__dirname, "../backend/scripts/reset-admin.js")]);
  const flag = path.resolve(__dirname, "../backend/data/reset-admin.flag");
  check("npm run reset-admin leaves the reset note", fs.existsSync(flag));
  check("...and at the next start the admin account is removed (users stay)", (await adminAuth.resetFromFlag()) === true && harness.adminStore.length === 0 && !fs.existsSync(flag) && harness.userStore.length > 0);
  r = await req("GET", "/api/admin/status");
  check("...so the server computer can create a new admin account again", r.body.adminExists === false && r.body.canSetup === true);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
