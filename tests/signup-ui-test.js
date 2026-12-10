// The sign-up pages in a real browser: signup.html -> code emailed (local test mail server) -> verify-code.html ->
// account created and logged in. Also: wrong code message, Resend with cooldown, no password kept in the browser.
process.env.PORT = "3000";
Object.assign(process.env, {
  SMTP_HOST: "127.0.0.1", SMTP_PORT: "2527", SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false",
  SMTP_USER: "mailer", SMTP_PASS: "secret", MAIL_FROM: "CloudDesk <no-reply@clouddesk.test>", VERIFY_RESEND_WAIT_MS: "3000"
});
const path = require("path");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const sink = require("./smtp-sink.js");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
(async () => {
  const smtp = await sink.start({ port: 2527 });
  const { userStore } = require("./harness.js");
  await sleep(1000);
  const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/cd-signup-" + Date.now(), { headless: false, executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await ctx.newPage();
  const EMAIL = "ui.signup.user@gmail.com";
  await page.goto("http://localhost:3000/signup.html");
  await page.fill("#sName", "Ui User"); await page.fill("#sEmail", EMAIL); await page.fill("#sPass", "Ui-pass-123"); await page.fill("#sPass2", "Ui-pass-123");
  await page.click("#signupForm button[type=submit]");
  await page.waitForURL(/verify-code\.html/, { timeout: 10000 }).catch(() => {});
  check("signup form -> verify-code page", /verify-code\.html/.test(page.url()), page.url());
  check("the page names the address the code went to", (await page.textContent("#userEmail")) === EMAIL);
  const code = (/\b(\d{6})\b/.exec((smtp.messages.find(m => m.to === EMAIL) || {}).data || "") || [])[1];
  check("the code arrived by email at that address", /^\d{6}$/.test(code || ""));
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
  check("the password is NOT kept in the browser between the pages", !stored.includes("Ui-pass-123"), stored.slice(0, 120));
  check("no account before the code is entered", !userStore.some(u => u.email === EMAIL));

  const typeCode = async c => { const boxes = await page.$$(".otp-input"); for (let i = 0; i < 6; i++) { await boxes[i].fill(""); await boxes[i].type(c[i]); } };
  await typeCode(code === "000000" ? "111111" : "000000");
  await page.click("#verifyBtn");
  check("a wrong code shows a clear message on the page", !!(await waitFor(async () => /Incorrect code/.test(await page.textContent("#otpErr")))), await page.textContent("#otpErr"));
  await page.click("#resendLink");
  check("Resend is held back during the cooldown", /Resend in \d+s/.test(await page.textContent("#resendLink")), await page.textContent("#resendLink"));
  await sleep(3300);
  const before = smtp.messages.length;
  await page.click("#resendLink");
  const newCode = await waitFor(() => { const m = smtp.messages.slice(before).find(x => x.to === EMAIL); return m && (/\b(\d{6})\b/.exec(m.data) || [])[1]; }, 8000);
  check("Resend after the cooldown emails a new code", !!newCode && newCode !== code);
  await typeCode(newCode);
  await page.click("#verifyBtn");
  await page.waitForURL(/dashboard\.html/, { timeout: 10000 }).catch(() => {});
  check("the new code creates the account and opens the dashboard (logged in)", /dashboard\.html/.test(page.url()) && userStore.filter(u => u.email === EMAIL).length === 1 && !!(await page.evaluate(() => sessionStorage.getItem("clouddesk-token"))), page.url());

  // login page with the new account
  const p2 = await ctx.newPage();
  await p2.goto("http://localhost:3000/login.html");
  await p2.fill("#lEmail", EMAIL).catch(() => {});
  const loginIds = await p2.evaluate(() => [...document.querySelectorAll("#loginForm input")].map(i => i.id));
  await p2.fill("#" + loginIds[0], EMAIL); await p2.fill("#" + loginIds[1], "Ui-pass-123");
  await p2.click("#loginForm button[type=submit]");
  await p2.waitForURL(/dashboard\.html/, { timeout: 10000 }).catch(() => {});
  check("login with the verified account works", /dashboard\.html/.test(p2.url()), p2.url());

  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await ctx.close(); smtp.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("SIGNUP UI TEST crashed:", e); process.exit(2); });
