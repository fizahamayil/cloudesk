// The website as the CloudDesk Android app shows it (user agent "CloudDeskAndroid", phone screen), against the REAL
// backend/server.js. Checks: same account works, a meeting can be created (without browser control: no Chrome
// extension on Android -> no 412), camera / mic / chat stay, controls Android cannot run are hidden (screen share,
// Chrome extension, desktop download), and a normal browser still sees everything.
// Run: CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node android-ui-test.js
process.env.PORT = "3000";   // the site calls the API on :3000 when served from another port (js/app.js API_URL)
const path = require("path");
const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const { chromium } = require("playwright-core");
const BASE = "http://127.0.0.1:" + process.env.PORT;
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 CloudDeskAndroid/2.5.0";

async function contextFor(browser, ua, token, mobile) {
  const ctx = await browser.newContext({ userAgent: ua, viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 }, isMobile: mobile, hasTouch: mobile, permissions: ["camera", "microphone"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(t => { try { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Droid Person"); } catch {} }, token);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  return ctx;
}
const visible = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);

(async () => {
  await new Promise(r => setTimeout(r, 800));
  const U = "a000000000000000000000a1";
  harness.userStore.push({ _id: U, name: "Droid Person", email: "droid@example.com" });
  const token = jwt.sign({ id: U }, "test-secret");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

  const actx = await contextFor(browser, ANDROID_UA, token, true);
  const a = await actx.newPage();
  const errors = [];
  a.on("pageerror", e => errors.push(e.message));
  await a.goto(BASE + "/dashboard.html"); await a.waitForTimeout(1000);
  check("android: html marked in-android-app", await a.evaluate(() => document.documentElement.classList.contains("in-android-app")));
  check("android: signed in with the same account (dashboard)", /Welcome back/.test(await a.textContent("h1")));
  check("android: desktop download section hidden", !(await visible(a, "[data-desktop-download]")));
  check("android: Chrome extension section hidden", !(await visible(a, ".ext-status")));
  check("android: Create / Join still shown", (await visible(a, "#dashCreate")) && (await visible(a, "#dashJoin")));

  await a.goto(BASE + "/create.html"); await a.waitForTimeout(800);
  check("android: browser-control option hidden and OFF", !(await visible(a, "#browserControlToggle")) && !(await a.isChecked("#browserControlToggle")));
  check("android: Enter Meeting enabled (no extension needed)", await a.isEnabled("#createSubmit"));
  await a.fill("#meetingName", "Phone meeting");
  await Promise.all([a.waitForURL(/meeting\.html/, { timeout: 15000 }).catch(() => {}), a.click("#createSubmit")]);
  check("android: meeting created and opened", /meeting\.html/.test(a.url()), a.url());
  await a.waitForTimeout(1500);
  check("android: Mic, Camera, Chat, End Call shown", (await visible(a, '.ctrl[data-action="mic"]')) && (await visible(a, '.ctrl[data-action="cam"]')) && (await visible(a, '.ctrl[data-action="chat"]')) && (await visible(a, '.ctrl[data-action="leave"]')));
  check("android: Share (not possible on Android) hidden", !(await visible(a, '.ctrl[data-action="share"]')));
  const room = harness.roomStore.find(r => r.name === "Phone meeting");
  check("android: room saved in the shared database without browser control", !!room && room.options?.browserControl === false, JSON.stringify(room?.options));

  await a.goto(BASE + "/login.html?x=1"); await a.waitForTimeout(600);
  check("android: no Google button (Google refuses embedded web views)", !(await visible(a, "[data-google-login]")));
  check("android: no script errors", errors.length === 0, errors.join(" | ").slice(0, 200));

  const dctx = await contextFor(browser, undefined, token, false);
  const d = await dctx.newPage();
  await d.goto(BASE + "/create.html"); await d.waitForTimeout(800);
  check("browser: browser-control option still shown and ON by default", (await visible(d, "#browserControlToggle")) && (await d.isChecked("#browserControlToggle")));
  await d.goto(BASE + "/dashboard.html"); await d.waitForTimeout(800);
  check("browser: desktop download section still shown", await visible(d, "[data-desktop-download]"));
  check("browser: not marked as android", !(await d.evaluate(() => document.documentElement.classList.contains("in-android-app"))));

  await browser.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
