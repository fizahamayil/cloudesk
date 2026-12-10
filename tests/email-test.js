// Sign-up with email verification, end to end: real CloudDesk backend -> SMTP -> a local test mail server.
// Checks delivery, code format, expiry, attempts, reuse, resend cooldown / hourly limit, duplicate accounts,
// password hashing, password reset, clear errors for broken SMTP settings, and that no code is ever logged.
process.env.PORT = process.env.PORT || "3102";
const SMTP_PORT = 2526;
Object.assign(process.env, {
  SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SMTP_PORT), SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false",
  SMTP_USER: "mailer", SMTP_PASS: "secret", MAIL_FROM: "CloudDesk <no-reply@clouddesk.test>",
  VERIFY_RESEND_WAIT_MS: "1500", VERIFY_CODE_TTL_MS: "6000"
});
process.env.GMAIL_USER = ""; process.env.GMAIL_APP_PASSWORD = "";   // empty, not deleted: dotenv never overrides a set variable, so a developer's backend/.env cannot leak in (same as login-test.js)
const logged = [];
for (const k of ["log", "warn", "error", "info"]) { const o = console[k]; console[k] = (...a) => { logged.push(a.map(String).join(" ")); o(...a); }; }
const sink = require("./smtp-sink.js");
let userStore;
const BASE = "http://127.0.0.1:" + process.env.PORT;
const results = [];
const check = (name, cond, extra = "") => { results.push([cond ? "PASS" : "FAIL", name, extra]); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, body) {
  const r = await fetch(BASE + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
(async () => {
  const smtp = await sink.start({ port: SMTP_PORT, user: "mailer", pass: "secret" });
  ({ userStore } = require("./harness.js"));            // start the backend only after the mail server is up
  await sleep(1200);
  const codeFor = to => { const m = [...smtp.messages].reverse().find(x => x.to === to); const c = m && /\b(\d{6})\b/.exec(m.data); return c ? c[1] : null; };
  const health = await (await fetch(BASE + "/api/health")).json();
  check("health: email is configured and the SMTP login check passed", health.mailConfigured === true && health.mail.ok === true, JSON.stringify(health.mail));

  // 1) register -> code is emailed to exactly that address, nothing is created yet
  const A = "verify.alice@gmail.com";
  let r = await post("/api/auth/register", { name: "Alice", email: A, password: "Alice-pass-1" });
  check("register: 200, a code is emailed", r.status === 200 && r.body.ok === true, r.status + " " + JSON.stringify(r.body));
  const msgA = smtp.messages.find(m => m.to === A);
  const codeA = codeFor(A);
  check("the email reaches the registered address, from MAIL_FROM, with a 6-digit code", !!msgA && /no-reply@clouddesk\.test/.test(msgA.from) && /^\d{6}$/.test(codeA || ""));
  check("the code is not in the subject line", !!msgA && !new RegExp("Subject:.*" + codeA).test(msgA.data));
  check("no account exists before the code is verified", !userStore.some(u => u.email === A));
  r = await post("/api/auth/login", { email: A, password: "Alice-pass-1" });
  check("login is impossible before verification (401)", r.status === 401);

  // 2) wrong code, then the right one -> account created + logged in
  r = await post("/api/auth/register/verify", { email: A, code: codeA === "000000" ? "111111" : "000000" });
  check("a wrong code is rejected and says how many attempts are left", r.status === 400 && r.body.code === "CODE_WRONG" && /4 attempt/.test(r.body.message), r.status + " " + r.body.message);
  r = await post("/api/auth/register/verify", { email: A, code: codeA });
  check("the right code creates the account and logs in (201 + token)", r.status === 201 && !!r.body.token && r.body.user?.email === A, r.status + " " + JSON.stringify(r.body).slice(0, 120));
  const userA = userStore.find(u => u.email === A);
  check("the password is stored as a bcrypt-style hash, never as plain text", !!userA && userA.password !== "Alice-pass-1" && userA.password.length > 30);
  r = await post("/api/auth/login", { email: A, password: "Alice-pass-1" });
  check("login works after verification", r.status === 200 && !!r.body.token);
  r = await post("/api/auth/register/verify", { email: A, code: codeA });
  check("a used code cannot be used again", r.status === 400 && r.body.code === "NO_PENDING", r.status);
  r = await post("/api/auth/register", { name: "Alice2", email: A, password: "Another-pass-1" });
  check("registering an existing email is refused (409), no second account", r.status === 409 && userStore.filter(u => u.email === A).length === 1, r.status);

  // 3) attempt limit
  const B = "verify.bobby@gmail.com";
  await post("/api/auth/register", { name: "Bob", email: B, password: "Bobby-pass-1" });
  const codeB = codeFor(B);
  const wrong = codeB === "123456" ? "654321" : "123456";
  let last;
  for (let i = 0; i < 5; i++) last = await post("/api/auth/register/verify", { email: B, code: wrong });
  check("5 wrong attempts lock the code (429 TOO_MANY_ATTEMPTS)", last.status === 429 && last.body.code === "TOO_MANY_ATTEMPTS", last.status);
  r = await post("/api/auth/register/verify", { email: B, code: codeB });
  check("after the lock even the right code no longer works", r.status === 400 && !userStore.some(u => u.email === B), r.status);

  // 4) resend: cooldown, old code invalid, new code works
  r = await post("/api/auth/register/resend", { email: B });
  check("resend right away is refused by the cooldown (429)", r.status === 429 && r.body.code === "RESEND_LIMIT", r.status + " " + r.body.message);
  await sleep(1600);
  r = await post("/api/auth/register/resend", { email: B });
  const codeB2 = codeFor(B);
  check("resend after the cooldown sends a NEW code (200)", r.status === 200 && codeB2 && codeB2 !== codeB, r.status);
  r = await post("/api/auth/register/verify", { email: B, code: codeB });
  check("the previous code is rejected after a resend", r.status === 400 || r.status === 429, r.status);
  r = await post("/api/auth/register/verify", { email: B, code: codeB2 });
  check("the new code verifies the account", r.status === 201, r.status);

  // 5) hourly limit per email
  const C = "verify.carol@gmail.com";
  await post("/api/auth/register", { name: "Carol", email: C, password: "Carol-pass-1" });
  let sends = 1, limited = null;
  for (let i = 0; i < 6 && !limited; i++) {
    await sleep(1550);
    const x = await post("/api/auth/register/resend", { email: C });
    if (x.status === 200) sends++; else limited = x;
  }
  check("at most 5 codes per email per hour (then 429)", sends === 5 && limited && limited.status === 429 && /Too many codes/.test(limited.body.message), sends + " sent, then " + (limited && limited.status));

  // 6) expiry
  const D = "verify.danny@gmail.com";
  await post("/api/auth/register", { name: "Danny", email: D, password: "Danny-pass-1" });
  const codeD = codeFor(D);
  await sleep(6300);
  r = await post("/api/auth/register/verify", { email: D, code: codeD });
  check("an expired code is rejected (CODE_EXPIRED)", r.status === 400 && r.body.code === "CODE_EXPIRED" && !userStore.some(u => u.email === D), r.status + " " + r.body.code);
  r = await post("/api/auth/register/resend", { email: "nobody.pending@gmail.com" });
  check("resend for an email without a sign-up -> 404", r.status === 404, r.status);

  // 7) double submit of the same right code -> exactly one account
  const E = "verify.erin1@gmail.com";
  await post("/api/auth/register", { name: "Erin", email: E, password: "Erin-pass-1" });
  const codeE = codeFor(E);
  const both = await Promise.all([post("/api/auth/register/verify", { email: E, code: codeE }), post("/api/auth/register/verify", { email: E, code: codeE })]);
  check("two simultaneous verifications create exactly ONE account", userStore.filter(u => u.email === E).length === 1 && both.filter(x => x.status === 201).length === 1, both.map(x => x.status).join(","));

  // 8) password reset by email
  r = await post("/api/auth/send-code", { email: A, purpose: "reset" });
  const resetCode = codeFor(A);
  check("password reset: a code is emailed", r.status === 200 && resetCode && resetCode !== codeA);
  r = await post("/api/auth/verify-code", { email: A, code: resetCode, purpose: "reset" });
  const token = r.body.verifyToken;
  r = await post("/api/auth/reset-password", { email: A, verifyToken: token, password: "Alice-new-pass-2" });
  check("password reset: new password set", r.status === 200);
  r = await post("/api/auth/login", { email: A, password: "Alice-new-pass-2" });
  check("password reset: login with the new password works", r.status === 200);
  r = await post("/api/auth/verify-code", { email: A, code: resetCode, purpose: "reset" });
  check("password reset: the code is single use", r.status === 400, r.status);

  // 9) broken SMTP settings -> clear errors, nothing pending
  process.env.SMTP_PASS = "wrong-password";
  const F = "verify.frank@gmail.com";
  r = await post("/api/auth/register", { name: "Frank", email: F, password: "Frank-pass-1" });
  check("wrong SMTP password -> 502 MAIL_AUTH_FAILED with a clear message", r.status === 502 && r.body.code === "MAIL_AUTH_FAILED" && /login was rejected/.test(r.body.message), r.status + " " + JSON.stringify(r.body));
  check("the owner gets the fix in the server log (SMTP_USER / SMTP_PASS)", logged.some(l => /\[mail\].*SMTP_USER \/ SMTP_PASS/.test(l)));
  r = await post("/api/auth/register/verify", { email: F, code: "123456" });
  check("a failed send leaves no usable sign-up behind", r.status === 400 && r.body.code === "NO_PENDING");
  process.env.SMTP_PASS = "secret"; process.env.SMTP_PORT = "2599";
  r = await post("/api/auth/register", { name: "Frank", email: "verify.frank2@gmail.com", password: "Frank-pass-1" });
  check("unreachable SMTP server -> 502 MAIL_UNREACHABLE", r.status === 502 && r.body.code === "MAIL_UNREACHABLE", r.status + " " + r.body.code);
  process.env.SMTP_PORT = String(SMTP_PORT);
  r = await post("/api/auth/register", { name: "Rex", email: "reject.this@gmail.com", password: "Reject-pass-1" });
  check("recipient refused by the mail server -> 502 MAIL_REJECTED", r.status === 502 && r.body.code === "MAIL_REJECTED", r.status + " " + r.body.code);
  delete process.env.SMTP_HOST;
  r = await post("/api/auth/register", { name: "Gina", email: "verify.ginag@gmail.com", password: "Gina-pass-12" });
  check("no email settings at all -> 503 MAIL_NOT_CONFIGURED", r.status === 503 && r.body.code === "MAIL_NOT_CONFIGURED", r.status);
  process.env.SMTP_HOST = "127.0.0.1";

  // 10) nothing secret in the logs
  const codes = smtp.messages.map(m => (/\b(\d{6})\b/.exec(m.data) || [])[1]).filter(Boolean);
  check("no verification code was ever written to the server log (" + codes.length + " codes checked)", codes.length > 5 && !logged.some(l => codes.some(c => l.includes(c))));
  check("the SMTP password was never written to the server log", !logged.some(l => l.includes("secret") || l.includes("wrong-password")));

  for (const [s, n, e] of results) console.log(s, n, e ? "(" + e + ")" : "");
  const failed = results.filter(x => x[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  smtp.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("EMAIL TEST crashed:", e); process.exit(2); });
