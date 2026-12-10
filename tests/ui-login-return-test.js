// 2.2.0: opening a protected page (e.g. join.html) while logged out goes to Login, and after logging in the person
// lands back on THAT page (not always the dashboard). Real backend (harness.js) + real Chrome.
// Run: CHROME_PATH=... node ui-login-return-test.js
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
const path = require("path"), os = require("os");
let chromium;
try { ({ chromium } = require(path.join(__dirname, "node_modules/playwright-core"))); } catch { ({ chromium } = require("playwright-core")); }
const harness = require("./harness.js");
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 200) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await sleep(600);
  harness.userStore.push({ _id: "f00000000000000000000001", name: "Owner Person", email: "owner.test@gmail.com", password: await bcrypt.hash("Owner-pass-123", 10), verified: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const p = await ctx.newPage();

  await p.goto("http://localhost:3000/join.html");
  await p.waitForURL(/login\.html/, { timeout: 10000 }).catch(() => {});
  check("join.html while logged out -> the login page", /login\.html/.test(p.url()), p.url());
  await p.fill("#lEmail", "owner.test@gmail.com");
  await p.fill("#lPass", "Owner-pass-123");
  await p.click('#loginForm button[type="submit"]');
  await p.waitForURL(/join\.html/, { timeout: 10000 }).catch(() => {});
  check("after logging in -> back on join.html (not the dashboard)", /join\.html/.test(p.url()), p.url());
  await p.goto("http://localhost:3000/desktop-app.html");
  const menu = await p.waitForFunction(() => { const m = document.getElementById("userMenu"), g = document.getElementById("guestActions"); return m && !m.hidden && g && g.hidden; }, null, { timeout: 8000 }).then(() => true).catch(() => false);
  check("Download page while logged in: the user menu shows, no 'Log in' / 'Get started' buttons", menu);

  // a normal login (no return page) still goes to the dashboard
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto("http://localhost:3000/login.html");
  await p2.fill("#lEmail", "owner.test@gmail.com");
  await p2.fill("#lPass", "Owner-pass-123");
  await p2.click('#loginForm button[type="submit"]');
  await p2.waitForURL(/dashboard\.html/, { timeout: 10000 }).catch(() => {});
  check("a normal login still opens the dashboard", /dashboard\.html/.test(p2.url()), p2.url());

  await browser.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
