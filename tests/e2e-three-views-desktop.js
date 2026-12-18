// 2.4.0 Admin live monitoring with the REAL CloudDesk Windows app (Electron, desktop/) + Google Chrome in one meeting,
// and the admin console in a second Chrome. Checks the three views (Camera 1 | Camera 2 | System view), DESKTOP VIEW
// for the app's Desktop Access screen, CHROME VIEW for Chrome's screen share, Not sharing in between, the client
// labels, and that the admin's request does not create any Chrome / Desktop Access request.
// Needs CHROME_PATH and ELECTRON_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 20000, step = 300) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-3v-"));
const token = id => jwt.sign({ id }, "test-secret");
const errors = [];
function call(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const r = http.request({ host: "127.0.0.1", port: 3000, path: p, method, headers: { ...(p.startsWith("/api/admin/") ? { Authorization: "Bearer " + harness.adminLogin() } : {}), ...(data.length ? { "Content-Type": "application/json", "Content-Length": data.length } : {}) } }, res => { const parts = []; res.on("data", c => parts.push(c)); res.on("end", () => { let j = {}; try { j = JSON.parse(Buffer.concat(parts)); } catch {} resolve({ status: res.statusCode, body: j }); }); });
    r.on("error", reject); r.end(data);
  });
}
const sys = a => a.evaluate(() => { const f = document.querySelector('.mon-view .mon-tile[data-slot="sys"]'); if (!f) return null; const v = f.querySelector("video"); return { label: f.querySelector("[data-src-label]").textContent, name: f.querySelector("[data-name]").textContent, src: f.querySelector("[data-src]").textContent, text: f.querySelector(".mon-tile-off").textContent, w: v.videoWidth, playing: !!(v.srcObject && v.videoWidth > 0 && v.srcObject.getVideoTracks().some(t => t.readyState === "live" && !t.muted)) }; });

(async () => {
  await sleep(800);
  const OWNER = "c30000000000000000000001", GUEST = "c30000000000000000000002";
  harness.userStore.push({ _id: OWNER, name: "Alex App", email: "alex@example.com" }, { _id: GUEST, name: "Jamie Chrome", email: "jamie@example.com" });
  const setup = await call("POST", "/api/admin/setup", { username: "site.owner", password: "Str0ng#Owner-Pass", name: "Owner" });
  const A = setup.body.token;
  check("admin ready", !!A, setup.status);

  // the REAL desktop app creates the meeting
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: path.join(TMP, "input.log"), CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1" } });
  await app.context().addInitScript(require("./consent-accepted"));
  const w = await app.firstWindow();
  await w.waitForLoadState("load");
  w.on("pageerror", e => errors.push("app: " + e.message));
  const ua = await w.evaluate(() => navigator.userAgent);
  check("the real desktop app runs (Electron user agent)", /Electron\//.test(ua), ua);
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex App"); }, token(OWNER));
  await w.goto("http://localhost:3000/create.html");
  await w.fill("#meetingName", "Three views");
  await sleep(2500);
  await w.click("#createSubmit");
  await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));

  // Chrome joins
  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1300, height: 860 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--auto-select-desktop-capture-source=Entire screen"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie Chrome"); } }, [token(GUEST)]);
  const c = await ctx.newPage();
  c.on("pageerror", e => errors.push("chrome: " + e.message));
  await c.goto("http://localhost:3000/join.html");
  await c.fill("#joinCode", code);
  await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("Chrome joined the app's meeting", !!(await waitFor(() => c.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject && v.srcObject.getTracks().length); }), 30000)));
  for (const p of [w, c]) { await p.waitForSelector('[data-action="cam"]'); if ((await p.getAttribute('[data-action="cam"]', "aria-pressed")) !== "true") await p.click('[data-action="cam"]'); }

  // admin console
  const actx = await chromium.launchPersistentContext(path.join(TMP, "admin"), { headless: false, executablePath: CHROME, viewport: { width: 1360, height: 900 }, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  await actx.addInitScript(require("./consent-accepted"));
  await actx.addInitScript(([t, u]) => { if (location.origin === "http://localhost:3000") { localStorage.setItem("clouddesk-admin-token", t); sessionStorage.setItem("clouddesk-token", u); sessionStorage.setItem("clouddesk-user", "Site Admin"); } }, [A, harness.adminLogin()]);
  const a = await actx.newPage();
  a.on("pageerror", e => errors.push("admin: " + e.message));
  await a.goto("http://localhost:3000/admin#monitoring");
  await a.waitForSelector(`[data-mon-request="${code}"]`, { timeout: 20000 });
  const tags = await waitFor(() => a.evaluate(cd => { const t = document.querySelector(`.mon-card[data-code="${cd}"]`).innerText; return /Desktop app/.test(t) && /Chrome/.test(t) ? t : ""; }, code), 10000);
  check("the meeting card shows each participant's real client (Desktop app / Chrome)", !!tags, tags);
  await a.click(`[data-mon-request="${code}"]`);
  const cams = await waitFor(() => a.evaluate(() => [...document.querySelectorAll('.mon-tile[data-slot^="cam"] video')].filter(v => v.videoWidth > 0).length === 2), 30000);
  check("NC both cameras play live without the participants doing anything (no consent)", !!cams);
  check("NC no consent card / viewing bar in the app or in Chrome", !(await w.$("#monCard")) && !(await w.$("#monBar")) && !(await c.$("#monCard")) && !(await c.$("#monBar")));
  const names = await a.evaluate(() => [...document.querySelectorAll(".mon-view .mon-tile")].map(f => f.dataset.slot + ":" + f.querySelector("[data-name]").textContent + ":" + f.querySelector("[data-src]").textContent).join(" | "));
  check("3V names + client under each camera (app user / Chrome user)", /cam1:Alex App:Desktop app/.test(names) && /cam2:Jamie Chrome:Chrome/.test(names), names);
  check("3V system view: Not sharing", /NOT SHARING/.test((await sys(a)).label));
  check("SEC the admin request created no Chrome / Desktop Access request in the meeting", await c.evaluate(() => document.getElementById("accessCard") ? document.getElementById("accessCard").hidden : true) && await w.evaluate(() => document.getElementById("accessCard") ? document.getElementById("accessCard").hidden : true));

  // Desktop Access: Chrome asks, the app accepts -> the app's whole screen is shared -> DESKTOP VIEW
  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  await w.click('#accessCard [data-action="accept"]');
  const rd = await waitFor(() => c.evaluate(() => document.getElementById("rdVideo").videoWidth > 0), 30000);
  check("Desktop Access still works while the admin is viewing (Chrome sees the app's screen)", !!rd);
  let s = await waitFor(async () => { const x = await sys(a); return x && x.playing && x.label === "DESKTOP VIEW" ? x : null; }, 25000);
  check("DV the system view plays the app's desktop live, labelled DESKTOP VIEW, owner Alex App", !!s && s.name === "Alex App" && /Desktop Access/.test(s.src), JSON.stringify(s || await sys(a)));
  check("3V cameras still shown next to it", await a.evaluate(() => [...document.querySelectorAll('.mon-tile[data-slot^="cam"] video')].filter(v => v.videoWidth > 0).length === 2));
  await w.click('[data-action="rd-stop"]');
  s = await waitFor(async () => { const x = await sys(a); return x && !x.playing && /NOT SHARING/.test(x.label) ? x : null; }, 20000);
  check("3V Desktop Access stopped -> Not sharing", !!s, JSON.stringify(await sys(a)));

  // Chrome shares its screen -> CHROME VIEW
  await sleep(1500);
  await c.click('[data-action="share"]');
  s = await waitFor(async () => { const x = await sys(a); return x && x.playing && x.label === "CHROME VIEW" ? x : null; }, 25000);
  check("CV Chrome's screen share plays live, labelled CHROME VIEW, owner Jamie Chrome", !!s && s.name === "Jamie Chrome", JSON.stringify(s || await sys(a)));
  await c.click('[data-action="share"]');
  s = await waitFor(async () => { const x = await sys(a); return x && /NOT SHARING/.test(x.label) ? x : null; }, 15000);
  check("3V source change back to Not sharing", !!s);

  await a.click(".mon-view [data-view-close]");
  check("the admin can close the view; the indicator disappears in the app", !!(await waitFor(async () => !(await w.isVisible("#monBar")), 8000)));
  const acts = harness.auditStore.map(x => x.action);
  check("AUD monitoring is in the audit log (started, view, ended)", ["monitor.started", "monitor.view", "monitor.ended"].every(x => acts.includes(x)), acts.filter(x => /monitor/.test(x)).join(","));
  check("no JavaScript errors in the app, Chrome or the admin console", errors.length === 0, errors.join(" | "));
  console.log(`\n${pass}/${pass + fail} checks passed`);
  await app.close().catch(() => {}); await ctx.close().catch(() => {}); await actx.close().catch(() => {});
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
