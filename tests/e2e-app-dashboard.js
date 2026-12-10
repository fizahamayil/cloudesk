// Dashboard "Open Desktop App" (session 4 feature, test written in session 5): Chrome dashboard -> CloudDesk desktop app.
// Emily is signed in on the dashboard in Google Chrome and presses "Open Desktop App". The page gets a one-time code
// and hands clouddesk://open?url=<server>/dashboard.html?handoff=<code> to the operating system.
// Checked:
//   A) app ALREADY RUNNING and signed out: the link goes to the running app (the new copy exits at once, still one
//      window), the app shows the dashboard signed in as Emily, the code is removed from the address and cannot be
//      used a second time.
//   B) app CLOSED: the link starts it and it opens the dashboard signed in.
//   C) app IN A MEETING: the dashboard link never pulls it out of the meeting (same page, same room, still connected,
//      still signed in).
//   D) bare clouddesk://open (no code could be made) only brings the running app forward.
//   E) a dashboard link without a code, or with a wrong code, never signs anybody in.
// The browser's own "Open CloudDesk?" box is replaced by starting the app with the link, exactly what Windows does.
// Needs CHROME_PATH and ELECTRON_PATH, plus `npm install` in backend and tests. Linux: run under xvfb-run.
process.env.PORT = "3000";
const path = require("path"), fs = require("fs"), os = require("os");
const { spawn } = require("child_process");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
const BASE = "http://localhost:3000";
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-dash-"));
const token = id => jwt.sign({ id }, "test-secret");
const appEnv = label => ({ ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, label), CLOUDDESK_SERVER: BASE, CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_TEST_AUTO_ALLOW: "1" });
async function launchApp(label, extraArgs = []) {
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP, ...extraArgs], env: appEnv(label) });
  const page = await app.firstWindow();
  return { app, page };
}
// what Windows does when the browser opens a clouddesk:// link: start CloudDesk.exe "<link>"
function osOpensLink(label, link) {
  return new Promise(res => {
    const t0 = Date.now();
    const p = spawn(ELECTRON, ["--no-sandbox", APP, link], { env: appEnv(label), stdio: "ignore" });
    p.on("exit", code => res({ code, ms: Date.now() - t0 }));
    setTimeout(() => { try { p.kill(); } catch {} res({ code: "still running", ms: Date.now() - t0 }); }, 15000);
  });
}
async function chromeAs(label, id, name) {
  const ctx = await chromium.launchPersistentContext(path.join(TMP, label), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  await ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } }, [token(id), name]);
  await ctx.addInitScript(() => { window.__launched = []; window.CloudDeskLaunchApp = url => { window.__launched.push(url); }; });
  return ctx;
}
const signedInAs = page => page.evaluate(async () => {
  const t = sessionStorage.getItem("clouddesk-token") || localStorage.getItem("clouddesk-token");
  if (!t) return "";
  const r = await fetch("/api/auth/me", { headers: { Authorization: "Bearer " + t } });
  return r.ok ? ((await r.json()).user || {}).name || "?" : "";
});
async function pressOpenDesktop(page) {
  const n = await page.evaluate(() => window.__launched.length);
  await page.click("#desktopLaunchBtn");
  return waitFor(() => page.evaluate(k => window.__launched[k] || "", n), 8000);
}
const codeOf = link => { try { return new URL(new URL(link).searchParams.get("url")).searchParams.get("handoff") || ""; } catch { return ""; } };

(async () => {
  const E = "f00000000000000000000d01";
  harness.userStore.push({ _id: E, name: "Emily Carter", email: "emilydash@gmail.com" });
  const ectx = await chromeAs("emily", E, "Emily Carter");
  const e = await ectx.newPage();
  await e.goto(BASE + "/dashboard.html");
  await e.waitForSelector("#desktopLaunchBtn");
  const layout = await e.evaluate(() => ({ above: document.getElementById("desktopSection").getBoundingClientRect().bottom <= document.querySelector("[data-ext-status]").getBoundingClientRect().top + 1, buttons: [...document.querySelectorAll("button,a")].filter(b => b.offsetParent && /open desktop app/i.test(b.textContent)).length }));
  check("Chrome dashboard (real server): one Open Desktop App button, Desktop section above the extension section", layout.above && layout.buttons === 1, JSON.stringify(layout));

  // A) app running, signed out
  const { app, page: w } = await launchApp("app-a");
  await w.waitForLoadState("load");
  check("A: the app starts signed out (fresh profile)", (await signedInAs(w)) === "");
  const link = await pressOpenDesktop(e);
  const code = codeOf(link);
  check("A: Chrome hands clouddesk://open?url=<server>/dashboard.html?handoff=<code> to the system", /^clouddesk:\/\/open\?url=/.test(link || "") && !!code && new URL(new URL(link).searchParams.get("url")).pathname === "/dashboard.html", (link || "none").slice(0, 100));
  const r = await osOpensLink("app-a", link);
  check("A: the link goes to the RUNNING app (the new copy exits at once)", r.code === 0 && r.ms < 10000, JSON.stringify(r));
  check("A: still one app window (no duplicate instance)", app.windows().length === 1, app.windows().length);
  const onDash = await waitFor(() => (/\/dashboard\.html$/.test(w.url()) ? w.url() : ""), 20000);
  check("A: the app shows the dashboard, the one-time code removed from the address", !!onDash, w.url());
  check("A: the app is signed in as the same account", (await waitFor(() => signedInAs(w).then(n => n === "Emily Carter" ? n : ""), 10000)) === "Emily Carter");
  const reuse = await fetch(BASE + "/api/auth/handoff/redeem", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  check("A: the one-time code cannot be used a second time", reuse.status >= 400, reuse.status);

  // D) bare link: only to the front
  const before = w.url();
  const r2 = await osOpensLink("app-a", "clouddesk://open");
  await sleep(800);
  check("D: bare clouddesk://open goes to the running app and changes nothing", r2.code === 0 && w.url() === before && app.windows().length === 1, w.url());

  // E) no code / wrong code: nobody is signed in
  const { app: app2, page: w2 } = await launchApp("app-e");
  await w2.waitForLoadState("load");
  await osOpensLink("app-e", "clouddesk://open?url=" + encodeURIComponent(BASE + "/dashboard.html"));
  await sleep(1000);
  check("E: a dashboard link without a code is ignored", !/dashboard/.test(w2.url()) && (await signedInAs(w2)) === "", w2.url());
  await osOpensLink("app-e", "clouddesk://open?url=" + encodeURIComponent(BASE + "/dashboard.html?handoff=not-a-real-code"));
  const expired = await waitFor(() => w2.evaluate(() => /expired|not valid|invalid/i.test(document.body.textContent) ? document.body.textContent.trim().slice(0, 90) : ""), 15000);
  check("E: a wrong code shows an error and signs nobody in", !!expired && (await signedInAs(w2)) === "", expired || w2.url());
  await app2.close().catch(() => {});

  // C) app in a meeting: the dashboard link must not take it out
  await w.goto(BASE + "/create.html");
  await w.fill("#meetingName", "Dash test");
  await waitFor(async () => !(await w.isDisabled("#createSubmit")), 8000);
  await w.click("#createSubmit");
  await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const room = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const meetUrl = w.url();
  const link3 = await pressOpenDesktop(e);
  const r3 = await osOpensLink("app-a", link3);
  await sleep(2000);
  check("C: app in a meeting: the dashboard link reaches the running app (no second copy)", r3.code === 0 && app.windows().length === 1, JSON.stringify(r3));
  check("C: the meeting stays open (same page, same room)", w.url() === meetUrl && (await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"))) === room, w.url());
  check("C: still signed in as the same account", (await signedInAs(w)) === "Emily Carter");
  await app.close().catch(() => {});

  // B) app closed: the link starts it
  const link4 = await pressOpenDesktop(e);
  const { app: app3, page: w3 } = await launchApp("app-b", [link4]);
  const onDash3 = await waitFor(() => (/\/dashboard\.html$/.test(w3.url()) ? w3.url() : ""), 25000);
  check("B: app closed: the link starts CloudDesk on the dashboard", !!onDash3, w3.url());
  check("B: signed in as the same account", (await waitFor(() => signedInAs(w3).then(n => n === "Emily Carter" ? n : ""), 10000)) === "Emily Carter");
  await app3.close().catch(() => {});

  await ectx.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
