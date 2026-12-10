// Regression test for "Login failed": the server must log people in even when backend/.env has no JWT_SECRET.
process.env.CLOUDDESK_TEST_NO_SECRET = "1";
delete process.env.JWT_SECRET;
// This test checks what happens with NO email settings. Blank values win over backend/.env (dotenv never overrides them).
for (const k of ["GMAIL_USER", "GMAIL_APP_PASSWORD", "SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) process.env[k] = "";
process.env.PORT = process.env.PORT || "3101";
const path = require("path");
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const { userStore } = require("./harness.js");
const User = require(path.resolve(__dirname, "../backend/models/user"));
const BASE = "http://127.0.0.1:" + process.env.PORT;
const results = [];
const check = (name, cond, extra = "") => results.push([cond ? "PASS" : "FAIL", name, extra]);
async function post(p, body, token) {
  const r = await fetch(BASE + p, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
(async () => {
  await new Promise(r => setTimeout(r, 800));
  await User.create({ name: "Login Tester", email: "login.tester@gmail.com", password: await bcrypt.hash("Secret123!", 10) });

  check("server created its own JWT_SECRET", Boolean(process.env.JWT_SECRET));
  let r = await post("/api/auth/login", { email: "login.tester@gmail.com", password: "Secret123!" });
  check("login works without a JWT_SECRET in .env (200 + token)", r.status === 200 && !!r.body.token && r.body.user?.name === "Login Tester", r.status + " " + (r.body.message || ""));
  const token = r.body.token;
  r = await post("/api/auth/login", { email: "Login.Tester@GMAIL.com", password: "Secret123!" });
  check("email is case-insensitive (200)", r.status === 200, r.status);
  r = await post("/api/auth/login", { email: "login.tester@gmail.com", password: "wrong" });
  check("wrong password -> 401 'Invalid email or password'", r.status === 401 && /Invalid/.test(r.body.message), r.status);
  r = await post("/api/auth/login", { email: "nobody.here@gmail.com", password: "x" });
  check("unknown user -> 401", r.status === 401, r.status);
  r = await post("/api/auth/login", { email: "", password: "" });
  check("empty fields -> 400", r.status === 400, r.status);
  r = await post("/api/auth/login", { email: "not-an-email", password: "x" });
  check("malformed email -> 400", r.status === 400, r.status);

  r = await post("/api/rooms", { name: "T", code: "LGN123", options: { browserControl: false } }, token);
  check("the login token is accepted by the API (room create 201)", r.status === 201, r.status + " " + (r.body.message || ""));
  r = await post("/api/rooms", { name: "T", code: "LGN124", options: { browserControl: false } }, token + "x");
  check("a tampered token is refused (401)", r.status === 401, r.status);

  // No email settings: sign-up must say so clearly. It must NOT pretend to work, and no code may be printed.
  const logged = []; const origLog = console.log, origWarn = console.warn;
  console.log = (...a) => { logged.push(a.join(" ")); origLog(...a); }; console.warn = (...a) => { logged.push(a.join(" ")); origWarn(...a); };
  r = await post("/api/auth/register", { name: "New User", email: "brand.new.user@gmail.com", password: "Secret123!" });
  console.log = origLog; console.warn = origWarn;
  check("sign-up without email settings -> 503 MAIL_NOT_CONFIGURED (no fake success)", r.status === 503 && r.body.code === "MAIL_NOT_CONFIGURED", r.status + " " + JSON.stringify(r.body));
  check("no verification code is printed to the server log", !logged.some(l => /\b\d{6}\b/.test(l) && /code/i.test(l)));
  r = await post("/api/auth/send-code", { email: "login.tester@gmail.com", purpose: "reset" });
  check("password reset without email settings -> 503 (clear error)", r.status === 503, r.status);
  const h = await (await fetch(BASE + "/api/health")).json();
  check("/api/health answers and reports the missing email setup", h.loginSecret === true && h.database === "connected" && h.mailConfigured === false && /SMTP_HOST/.test(h.mail.problem), JSON.stringify(h).slice(0, 200));

  for (const [s, n, e] of results) console.log(s, n, e ? "(" + e + ")" : "");
  const failed = results.filter(x => x[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
