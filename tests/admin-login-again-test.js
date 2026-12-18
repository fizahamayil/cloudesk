// 2.2.2: the admin can sign in AGAIN after creating the account (the reported problem), with the username or the
// recovery email, any letter case, a password copied with spaces around it; the session survives a page reload
// (sessionStorage) and signing out; a lock from wrong tries is cleared by a correct reset code.
const path = require("path"), http = require("http");
process.env.PORT = process.env.PORT || "3119";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const harness = require("./harness.js");
const mailer = require(path.resolve(__dirname, "../backend/lib/mailer"));
const sent = []; mailer.isConfigured = () => true; mailer.send = async m => { sent.push(m); return { ok: true }; };
let pass = 0, fail = 0;
const check = (n, ok, x = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + n + (x !== "" ? "  [" + String(x).slice(0, 200) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const req = (method, p, { admin, body, xff } = {}) => new Promise((resolve, reject) => {
  const data = body !== undefined ? JSON.stringify(body) : "";
  const h = { ...(p.startsWith("/api/admin/") ? { Authorization: "Bearer " + harness.adminLogin() } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...(admin ? { "X-Admin-Token": admin } : {}), ...(xff ? { "X-Forwarded-For": xff } : {}) };
  const r = http.request({ host: "127.0.0.1", port: Number(process.env.PORT), path: p, method, headers: { Host: "localhost:" + process.env.PORT, ...h } }, res => {
    let t = ""; res.on("data", c => (t += c)); res.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, body: j }); });
  });
  r.on("error", reject); r.end(data);
});
(async () => {
  await sleep(700);
  const PW = "Haram#Admin2026!";
  const s = await req("POST", "/api/admin/setup", { body: { username: "HaramAdmin", email: "owner@example.com", password: PW } });
  check("create the admin account", s.status === 200 && !!s.body.token, JSON.stringify(s.body));
  check("the password is stored in the database (only as a hash)", harness.adminStore.length === 1 && /^scrypt\$/.test(harness.adminStore[0].passwordHash) && !JSON.stringify(harness.adminStore).includes(PW));
  await req("POST", "/api/admin/logout", { admin: s.body.token });
  const login = (u, p) => req("POST", "/api/admin/login", { body: { username: u, password: p } });
  let r = await login("HaramAdmin", PW); check("sign in again with the username", r.status === 200 && !!r.body.token);
  r = await login("haramadmin", PW); check("username in any letter case", r.status === 200);
  r = await login("owner@example.com", PW); check("sign in with the recovery EMAIL", r.status === 200 && r.body.admin.username === "HaramAdmin");
  r = await login("OWNER@Example.com", PW); check("email in any letter case", r.status === 200);
  r = await login("HaramAdmin", " " + PW + " "); check("password copied with spaces around it", r.status === 200);
  const tokenNow = r.body.token;
  r = await req("GET", "/api/admin/me", { admin: tokenNow }); check("the session works (page reload keeps it)", r.status === 200);
  r = await login("someone-else", PW); check("a wrong username is still refused", r.status === 401);
  r = await login("HaramAdmin", "Wrong#Pass12345"); check("a wrong password is still refused", r.status === 401);
  r = await login("HaramAdmin", PW); check("a correct sign-in after wrong tries clears them", r.status === 200);
  r = await req("POST", "/api/admin/setup", { body: { username: "x2admin", password: "  Spaced#Pass99  " } });
  check("setup refuses a second admin (already exists)", r.status === 403);
  // lock with 5 wrong tries, then a reset code unlocks
  for (let i = 0; i < 5; i++) await login("HaramAdmin", "Wrong#Pass12345" + i);
  r = await login("HaramAdmin", PW); check("5 wrong tries lock sign-in", r.status === 429);
  await req("POST", "/api/admin/forgot", { body: { who: "owner@example.com" } });
  const code = ((sent[sent.length - 1] || {}).text || "").match(/\b(\d{6})\b/);
  r = await req("POST", "/api/admin/reset", { body: { code: code && code[1], newPassword: "NewHaram#Admin26" } });
  check("the emailed code works even while sign-in is locked", r.status === 200, JSON.stringify(r.body));
  r = await login("HaramAdmin", "NewHaram#Admin26"); check("after the reset: sign in at once with the new password (lock gone)", r.status === 200, JSON.stringify(r.body));
  r = await login("HaramAdmin", PW); check("the old password no longer works", r.status === 401);
  r = await req("POST", "/api/admin/reset-here", { body: { newPassword: " Bad space#Pass1" } });
  check("a new password starting with a space is refused with a clear message", r.status === 400 && /space/.test(r.body.message), r.body.message);
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
