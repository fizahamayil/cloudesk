// Chrome -> CloudDesk desktop app hand-off for Desktop Access (the other direction of "Accept in Chrome").
// Emily is in the meeting in Google Chrome; Jake asks for Desktop Access. Emily presses "Accept in the CloudDesk app":
// the clouddesk:// link opens THIS meeting in her CloudDesk app (already logged in, one-time code), the request moves
// with it, and she confirms in the app. Checked with the app ALREADY RUNNING (the link goes to the running app, no
// second copy) and with the app CLOSED (the link starts it). Also: reject after the hand-off, audio after the
// hand-off, links that are not a meeting hand-off are ignored.
// The browser's own "Open CloudDesk?" step is replaced by starting the app with the link, exactly what Windows does.
// Needs CHROME_PATH and ELECTRON_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path"), fs = require("fs"), os = require("os");
const { spawn } = require("child_process");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-handoff-"));
const token = id => jwt.sign({ id }, "test-secret");
const recorder = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
const lastPc = p => p.evaluate(() => (window.__pcs || []).slice(-1)[0]?.connectionState || "");
const appEnv = label => ({ ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, label), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_INPUT_LOG: path.join(TMP, label + "-input.log"), CLOUDDESK_TEST_AUTO_ALLOW: "1" });
const readLog = label => { try { return fs.readFileSync(path.join(TMP, label + "-input.log"), "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
async function launchApp(label, extraArgs = []) {
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP, ...extraArgs], env: appEnv(label) });
  await app.context().addInitScript(require("./consent-accepted"));  // a returning visitor who already answered the cookie banner (it covers the meeting buttons until it is answered)
  await app.context().addInitScript(recorder);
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
async function chrome(label, id, name) {
  const ctx = await chromium.launchPersistentContext(path.join(TMP, label), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", `--disable-extensions-except=${path.resolve(__dirname, "../extension")}`, `--load-extension=${path.resolve(__dirname, "../extension")}`] });
  await ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } }, [token(id), name]);
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(recorder);
  // the link the page hands to the operating system is recorded instead of showing Chrome's "Open CloudDesk?" box
  await ctx.addInitScript(() => { window.CloudDeskLaunchApp = url => { window.__launched = url; }; });
  return ctx;
}
const level = page => page.evaluate(async () => {
  const pc = (window.__pcs || []).slice(-1)[0]; const tr = pc && pc.getReceivers().find(r => r.track.kind === "audio"); if (!tr) return -1;
  const ctx = new AudioContext(); const an = ctx.createAnalyser(); ctx.createMediaStreamSource(new MediaStream([tr.track])).connect(an);
  const buf = new Float32Array(2048); let max = 0;
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 40)); an.getFloatTimeDomainData(buf); for (const v of buf) max = Math.max(max, Math.abs(v)); }
  ctx.close(); return max;
});

async function scenario(tag, appRunning, finish) {
  const E = "f0000000000000000000000" + (appRunning ? "1" : "3"), J = "f0000000000000000000000" + (appRunning ? "2" : "4");
  harness.userStore.push({ _id: E, name: "Emily Carter", email: `emily${tag}@gmail.com` }, { _id: J, name: "Jake Miller", email: `jake${tag}@gmail.com` });
  const label = "app-" + tag;
  let app = null, w = null;
  if (appRunning) { ({ app, page: w } = await launchApp(label)); await w.waitForLoadState("load"); }
  const ectx = await chrome("emily-" + tag, E, "Emily Carter"), jctx = await chrome("jake-" + tag, J, "Jake Miller");
  const e = await ectx.newPage(), j = await jctx.newPage();
  await e.goto("http://localhost:3000/create.html");
  await e.fill("#meetingName", "Handoff " + tag);
  await waitFor(async () => !(await e.isDisabled("#createSubmit")), 8000);
  await e.click("#createSubmit");
  await e.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await e.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  await j.goto("http://localhost:3000/join.html"); await j.fill("#joinCode", code); await j.click("#joinForm button[type=submit]");
  await j.waitForURL(/meeting\.html/, { timeout: 15000 });
  check(`[${tag}] Chrome <-> Chrome meeting connected`, !!(await waitFor(async () => (await lastPc(j)) === "connected", 30000)));
  await sleep(800);
  await j.click('[data-action="request-desktop"]');
  const card = await waitFor(() => e.evaluate(() => { const c = document.getElementById("accessCard"); const b = c.querySelector('[data-action="accept"]'); return !c.hidden && !b.disabled && /CloudDesk app/.test(b.textContent) ? c.textContent : ""; }), 15000);
  check(`[${tag}] Chrome owner: the Desktop Access request offers "Accept in the CloudDesk app" (no dead end)`, !!card && /Accept in the app|CloudDesk opens this meeting in the app/.test(card), card ? "" : await e.textContent("#accessCard"));
  const startPid = (harness.accessStore.find(s => s.code === code) || {}).ownerPid;
  await e.click('#accessCard [data-action="accept"]');
  const link = await waitFor(() => e.evaluate(() => window.__launched || ""), 8000);
  check(`[${tag}] Chrome hands a clouddesk:// link with a one-time login to the operating system`, /^clouddesk:\/\/open\?url=/.test(link || "") && /handoff%3D/.test(link || ""), (link || "none").slice(0, 90));
  if (appRunning) {
    const r = await osOpensLink(label, link);
    check(`[${tag}] app already running: the link goes to the RUNNING app (the new copy exits at once)`, r.code === 0 && r.ms < 10000, JSON.stringify(r));
  } else {
    // app closed: Windows starts CloudDesk.exe "<link>" (here the same start, observed by the test)
    ({ app, page: w } = await launchApp(label, [link]));
    check(`[${tag}] app closed: the link starts CloudDesk`, !!w);
  }
  if (!w) { check(`[${tag}] app window available`, false); return; }
  // wait until the hand-off page has finished: it first removes the code from the address, then reloads the meeting
  // (reading the page between the two raced with that reload: "Execution context was destroyed")
  const inMeeting = await waitFor(async () => (/meeting\.html/.test(w.url()) && !/handoff/.test(w.url()) && await w.evaluate(() => !window.__cdHandoff && document.readyState === "complete") ? w.url() : ""), 20000);
  check(`[${tag}] the app opens the SAME meeting, logged in, one-time code removed from the address`, !!inMeeting && (await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"))) === code, w.url());
  const moved = await waitFor(() => e.evaluate(() => { const m = document.getElementById("movedAway"); return m && m.getBoundingClientRect().width > 0 ? m.textContent : ""; }), 20000);
  check(`[${tag}] Chrome shows "The meeting continues in the CloudDesk app"`, !!moved && /continues in the CloudDesk app/.test(moved));
  check(`[${tag}] Jake is connected to Emily's APP now`, !!(await waitFor(async () => (await lastPc(j)) === "connected" && (await lastPc(w)) === "connected", 25000)));
  const acard = await waitFor(() => w.evaluate(() => { const c = document.getElementById("accessCard"); const b = c.querySelector('[data-action="accept"]'); return !c.hidden && !b.disabled && b.textContent === "Accept" ? { t: c.textContent, att: c.classList.contains("access-attention") } : null; }), 20000);
  check(`[${tag}] app: the SAME Desktop Access request waits there (highlighted) for Emily's approval`, !!acard && acard.att, acard ? "" : await w.textContent("#accessCard").catch(() => ""));
  const sess = harness.accessStore.find(s => s.code === code);
  check(`[${tag}] server: the request is still pending and moved to the app's window`, !!sess && sess.state === "pending" && sess.ownerPid !== startPid, sess ? sess.state : "none");
  check(`[${tag}] nothing is controlled before approval`, readLog(label).length === 0 && (await j.evaluate(() => document.getElementById("remoteDesktopCard").hidden)));
  await finish({ w, j, e, code, label, sess });
  await app.close().catch(() => {}); await ectx.close(); await jctx.close();
}

(async () => {
  // 1) app already running -> accept in the app -> Jake controls the desktop; audio both ways
  await scenario("running", true, async ({ w, j, label }) => {
    await w.click('#accessCard [data-action="accept"]');
    const ready = await waitFor(() => j.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "ready"), 30000, 300);
    check("[running] approved in the app: Jake sees Emily's real screen", !!ready);
    const box = await j.evaluate(() => { const r = document.getElementById("rdVideo").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    for (let i = 0; i <= 10; i++) await j.mouse.move(box.x + box.w * (0.3 + i * 0.03), box.y + box.h * 0.5);
    await j.mouse.click(box.x + box.w * 0.6, box.y + box.h * 0.5);
    const log = await waitFor(() => { const l = readLog(label); return l.some(x => x.startsWith("B ")) ? l : null; }, 8000);
    check("[running] mouse moves and clicks reach Emily's computer", !!log && log.some(x => x.startsWith("M ")), log ? log.slice(-2).join(" | ") : "nothing");
    await j.click('[data-action="rd-end"]');
    check("[running] End Access ends it", !!(await waitFor(() => w.evaluate(() => document.getElementById("rdHostBar").hidden), 10000)));
    await sleep(3000);
    for (const p of [w, j]) if ((await p.getAttribute('[data-action="mic"]', "aria-pressed")) !== "true") await p.click('[data-action="mic"]');
    const a = await waitFor(async () => { const l = await level(j); return l > 0.02 ? l : null; }, 10000, 300);
    const b = await waitFor(async () => { const l = await level(w); return l > 0.02 ? l : null; }, 10000, 300);
    check("[running] audio after the hand-off (and after Desktop Access): both hear each other", !!a && !!b, `${a} / ${b}`);
  });
  // 2) app closed -> the link starts it -> Emily rejects in the app
  await scenario("closed", false, async ({ w, j, code }) => {
    await w.click('#accessCard [data-action="reject"]');
    const rej = await waitFor(() => harness.accessStore.find(s => s.code === code && s.state === "rejected"), 10000);
    check("[closed] Reject in the app: the request is rejected, Jake is told, nothing is shared", !!rej && /Rejected/i.test(await waitFor(() => j.evaluate(() => document.body.textContent.includes("Rejected") ? "Rejected" : ""), 8000) || ""));
  });
  // 3) links that are not a meeting hand-off do nothing
  const { app, page } = await launchApp("app-bad");
  await page.waitForLoadState("load");
  const before = page.url();
  for (const bad of ["clouddesk://open?url=" + encodeURIComponent("http://localhost:3000/dashboard.html"), "clouddesk://open?url=" + encodeURIComponent("http://localhost:3000/meeting.html?room=X"), "clouddesk://open?url=" + encodeURIComponent("file:///etc/passwd")]) await osOpensLink("app-bad", bad);
  await sleep(1000);
  check("other clouddesk:// links (not a meeting hand-off) are ignored", page.url() === before, page.url());
  await app.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
