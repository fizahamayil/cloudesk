// End-to-end (2.5.3): camera, view-only screen sharing and a longer stability run between the REAL CloudDesk desktop
// app (Electron, the owner) and a real Chrome (the guest), both against this repository's server (tests/harness.js).
//  - camera: app camera on -> Chrome decodes live frames; off -> frames stop (no frozen picture sent); on again ->
//    frames again (reconnect); the same from Chrome to the app; the microphone keeps working meanwhile
//  - screen sharing from the app: the app's own picker, Chrome sees the live screen in a separate view-only stage,
//    the camera tile stays; Chrome's clicks / keys / wheel on the shared screen reach NOTHING on the owner's computer
//    (the app's input log stays empty); Stop -> the stage closes and the normal camera layout is back
//  - stability: the meeting runs STABILITY_MIN minutes (default 10) with periodic mic / camera / share changes;
//    connection state, live video, live audio, page errors and memory are checked
// Needs CHROME_PATH and ELECTRON_PATH (ELECTRON_PACKAGED=1 for an installed / unpacked build).
process.env.PORT = "3000";
const path = require("path");
const fs = require("fs");
const os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
const MINUTES = Number(process.env.STABILITY_MIN || 10);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-media-"));
const LOG = path.join(TMP, "input.log");
const readLog = () => { try { return fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
const token = id => jwt.sign({ id }, "test-secret");
const TONE = path.join(__dirname, "fixtures", "tone-440hz.wav"), TONE_APP = path.join(__dirname, "fixtures", "tone-660hz.wav");
// live video: frames actually presented by the <video> element during 2 s
const frames = (page, id) => page.evaluate(id => new Promise(res => {
  const v = document.getElementById(id);
  if (!v || !v.srcObject || !v.requestVideoFrameCallback) return res(-1);
  let n = 0; const end = performance.now() + 2000;
  const f = () => { n++; if (performance.now() < end) v.requestVideoFrameCallback(f); };
  v.requestVideoFrameCallback(f); setTimeout(() => res(n), 2300);
}), id);
const level = page => page.evaluate(async () => {
  const t = document.getElementById("remoteAudio").srcObject?.getAudioTracks()[0];
  if (!t) return -1;
  const c = new AudioContext(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an);
  const d = new Float32Array(an.fftSize); let m = 0;
  for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 40)); an.getFloatTimeDomainData(d); for (const x of d) m = Math.max(m, Math.abs(x)); }
  c.close(); return m;
});
const pressed = (page, a) => page.evaluate(a => document.querySelector(`[data-action="${a}"]`).getAttribute("aria-pressed"), a);
async function setDevice(page, a, on) {   // press until the button shows the wanted state (the device may take a moment)
  if ((await pressed(page, a)) !== String(on)) await page.click(`[data-action="${a}"]`);
  const ok = !!(await waitFor(async () => (await pressed(page, a)) === String(on), 15000));
  if (!ok) console.log("  setDevice " + a + "=" + on + " failed: " + JSON.stringify(await page.evaluate(a => ({ url: location.pathname, busy: document.querySelector(`[data-action="${a}"]`)?.getAttribute("aria-busy"), toasts: [...document.querySelectorAll(".toast")].map(t => t.textContent) }), a).catch(e => e.message)));
  return ok;
}
const pcState = page => page.evaluate(() => { const l = (window.__pcs || []).filter(p => p.connectionState !== "closed"); return l.length ? l[l.length - 1].connectionState : "none"; });
const heap = page => page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1));
const trackPcs = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };

(async () => {
  const OWNER = "c00000000000000000000011", GUEST = "c00000000000000000000012";
  harness.userStore.push({ _id: OWNER, name: "Alex", email: "alex@example.com" }, { _id: GUEST, name: "Jamie", email: "jamie@example.com" });
  await sleep(2500);
  const errors = { app: [], chrome: [] };
  const watch = (page, who) => {
    page.on("pageerror", e => errors[who].push("pageerror: " + e.message));
    page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|favicon|net::ERR/.test(m.text())) errors[who].push(m.text()); });
  };

  const app = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: LOG, CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_TEST_FAKE_AUDIO_FILE: TONE_APP } });
  await app.context().addInitScript(require("./consent-accepted"));
  await app.context().addInitScript(trackPcs);
  const w = await app.firstWindow();
  await w.waitForLoadState("load");
  watch(w, "app");
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); }, token(OWNER));
  await w.goto("http://localhost:3000/create.html");
  await w.fill("#meetingName", "Media Test");
  await sleep(2500);
  await w.click("#createSubmit");
  await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));

  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1400, height: 900 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + TONE, "--autoplay-policy=no-user-gesture-required"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(GUEST)]);
  await ctx.addInitScript(trackPcs);
  const c = await ctx.newPage();
  watch(c, "chrome");
  await c.goto("http://localhost:3000/join.html");
  await c.fill("#joinCode", code);
  await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("meeting: Chrome and the app are connected (WebRTC)", !!(await waitFor(async () => (await pcState(c)) === "connected" && (await pcState(w)) === "connected", 30000)), (await pcState(w)) + "/" + (await pcState(c)));
  check("microphones: on on both sides", (await setDevice(w, "mic", true)) && (await setDevice(c, "mic", true)));

  // ---------- camera ----------
  check("camera: the app's camera turns on", await setDevice(w, "cam", true));
  const f1 = await waitFor(async () => { const n = await frames(c, "remoteVideo"); return n > 5 ? n : null; }, 15000);
  check("camera on: Chrome plays the app's live video", !!f1, f1);
  check("camera: the app shows its own preview", await w.evaluate(() => { const v = document.getElementById("localVideo"); return !!(v && v.srcObject && v.srcObject.getVideoTracks().some(t => t.readyState === "live")); }));
  check("camera: the app's camera turns off", await setDevice(w, "cam", false));
  await sleep(1500);
  const f0 = await frames(c, "remoteVideo");
  check("camera off: no more video frames arrive in Chrome (nothing frozen is sent)", f0 <= 1, f0);
  const lv = await level(c);
  check("camera off did not stop the microphone (Chrome still hears the app)", lv > 0.02, lv.toFixed(3));
  check("camera on again (reconnect)", await setDevice(w, "cam", true));
  const f2 = await waitFor(async () => { const n = await frames(c, "remoteVideo"); return n > 5 ? n : null; }, 15000);
  check("camera on again: Chrome plays live video again", !!f2, f2);
  check("camera: Chrome's camera turns on", await setDevice(c, "cam", true));
  const f3 = await waitFor(async () => { const n = await frames(w, "remoteVideo"); return n > 5 ? n : null; }, 15000);
  check("camera: the app plays Chrome's live video", !!f3, f3);
  check("camera: Chrome's camera turns off", await setDevice(c, "cam", false));
  await sleep(1500);
  const f4 = await frames(w, "remoteVideo");
  check("camera off (Chrome): no more frames arrive in the app", f4 <= 1, f4);
  await setDevice(c, "cam", true);

  // ---------- screen sharing from the desktop app (view-only) ----------
  const before = readLog().length;
  const pickerWin = app.waitForEvent("window", { timeout: 15000 }).catch(() => null);
  await w.click('[data-action="share"]');
  const pk = await Promise.race([pickerWin, waitFor(async () => (await pressed(w, "share")) === "true", 15000).then(() => null)]);
  if (pk) { await pk.waitForLoadState("load"); await pk.click("#g button.s"); }
  check("share: the app starts sharing (its own picker, first screen)", !!(await waitFor(async () => (await pressed(w, "share")) === "true", 15000)), pk ? "picker shown" : "single source");
  const shown = await waitFor(() => c.evaluate(() => { const s = document.getElementById("remoteScreenStage"); return s && !s.hidden && s.offsetParent !== null; }), 15000);
  const sf = await waitFor(async () => { const n = await frames(c, "remoteScreen"); return n > 3 ? n : null; }, 15000);
  check("share: Chrome sees the app's live screen in its own stage", !!shown && !!sf, sf);
  check("share: Chrome still shows the app's camera next to it", (await c.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.offsetParent !== null); })) && (await frames(c, "remoteVideo")) > 5);
  check("share: Chrome gets no remote-control panel (view-only)", await c.evaluate(() => { const d = document.getElementById("remoteDesktopCard"); return !d || d.hidden || d.offsetParent === null; }));
  const box = await c.evaluate(() => { const r = document.getElementById("remoteScreen").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await c.evaluate(() => addEventListener("contextmenu", e => e.preventDefault()));   // Chrome's own right-click menu: its first entry is "Back", which left the meeting
  await c.mouse.move(box.x, box.y); await c.mouse.move(box.x + 40, box.y + 30);
  await c.mouse.click(box.x, box.y); await c.mouse.click(box.x + 10, box.y + 10, { button: "right" }); await c.mouse.dblclick(box.x, box.y);
  await c.mouse.wheel(0, 300); await c.keyboard.type("abc"); await c.keyboard.press("Enter");
  await sleep(1500);
  check("share is view-only: Chrome's mouse, clicks, wheel and keys reach nothing on the owner's computer", readLog().length === before, readLog().slice(before).join(" | ").slice(0, 160));
  await w.click('[data-action="share"]');
  check("share: the app stops sharing", !!(await waitFor(async () => (await pressed(w, "share")) === "false", 10000)));
  const closed = await waitFor(() => c.evaluate(() => { const s = document.getElementById("remoteScreenStage"); return !s || s.hidden || s.offsetParent === null; }), 10000);
  const fBack = await frames(c, "remoteVideo");
  check("after Stop: the share stage closes and the normal camera layout is back in Chrome", !!closed && fBack > 5, fBack);

  // ---------- stability ----------
  const h0 = { app: await heap(w), chrome: await heap(c) };
  const errs0 = { app: errors.app.length, chrome: errors.chrome.length };
  let drops = 0, deadVideo = 0, rounds = 0;
  const end = Date.now() + MINUTES * 60000;
  while (Date.now() < end) {
    rounds++;
    const s = [await pcState(w), await pcState(c)];
    if (s.some(x => x !== "connected")) { drops++; console.log("  stability: connection state " + s.join("/") + " at round " + rounds); }
    if ((await frames(c, "remoteVideo")) <= 5 || (await frames(w, "remoteVideo")) <= 5) { deadVideo++; console.log("  stability: a video stopped at round " + rounds); }
    if (rounds % 6 === 0) {   // about every minute: camera off/on, mic off/on, a short share
      await setDevice(w, "cam", false); await setDevice(w, "cam", true);
      await setDevice(c, "mic", false); await setDevice(c, "mic", true);
      if (rounds % 12 === 0) {
        const pw = app.waitForEvent("window", { timeout: 8000 }).catch(() => null);
        await w.click('[data-action="share"]');
        const p = await Promise.race([pw, waitFor(async () => (await pressed(w, "share")) === "true", 8000).then(() => null)]);
        if (p) { await p.waitForLoadState("load"); await p.click("#g button.s"); }
        await sleep(4000);
        if ((await pressed(w, "share")) === "true") await w.click('[data-action="share"]');
        await waitFor(async () => (await pressed(w, "share")) === "false", 8000);
      }
    }
    await sleep(5000);
  }
  const la = await level(c), lb = await level(w);
  const h1 = { app: await heap(w), chrome: await heap(c) };
  check(`stability (${MINUTES} min, ${rounds} rounds): no disconnects`, drops === 0, drops);
  check("stability: video kept playing both ways", deadVideo === 0, deadVideo);
  check("stability: audio still heard both ways at the end", la > 0.02 && lb > 0.02, la.toFixed(3) + " / " + lb.toFixed(3));
  check("stability: buttons still match the real state at the end (mic on, camera on, not sharing)",
    (await pressed(w, "mic")) === "true" && (await pressed(c, "mic")) === "true" && (await pressed(w, "cam")) === "true" && (await pressed(w, "share")) === "false");
  const newErr = errors.app.slice(errs0.app).concat(errors.chrome.slice(errs0.chrome));
  check("stability: no page errors / console errors", newErr.length === 0, newErr.slice(0, 3).join(" | ").slice(0, 300));
  const grow = who => h0[who] < 0 || h1[who] <= Math.max(h0[who] * 1.5, h0[who] + 40);
  check("stability: no memory growth beyond 50 % / 40 MB (JS heap)", grow("app") && grow("chrome"), `app ${h0.app}->${h1.app} MB, chrome ${h0.chrome}->${h1.chrome} MB`);
  check("all along: nothing reached the owner's computer (no Desktop Access was given)", readLog().length === 0, readLog().length);

  await ctx.close().catch(() => {});
  await app.close().catch(() => {});
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
