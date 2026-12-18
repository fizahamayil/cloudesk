// Two-way meeting audio, measured where it matters: is the other person's voice actually PLAYING on each side?
// (A track that arrives but never plays is silence for the listener.)
// Every combination: website<->website, app->website, website->app, app<->app. Both cameras stay OFF (the case that
// used to be silent: the voice was attached to the camera picture, which never started without a camera), then the
// guest's camera is switched on and off again.
// Chrome runs WITHOUT the "no gesture needed" autoplay flag, like a normal Chrome. Needs CHROME_PATH and ELECTRON_PATH.
process.env.PORT = "3000";
const path = require("path"), fs = require("fs"), os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-audio-"));
const token = id => jwt.sign({ id }, "test-secret");

// What the listener's page is playing: an unmuted, playing media element whose stream holds the other person's
// live audio track, and whose clock advances.
const hearing = page => page.evaluate(async () => {
  const els = [...document.querySelectorAll("audio,video")].filter(e => !e.muted && e.srcObject && e.srcObject.getAudioTracks().some(t => t.readyState === "live"));
  if (!els.length) return { ok: false, why: "no unmuted element with the remote voice" };
  const e = els[0], t0 = e.currentTime;
  await new Promise(r => setTimeout(r, 900));
  return { ok: !e.paused && e.currentTime > t0 + 0.4, why: `${e.tagName} paused=${e.paused} t ${t0.toFixed(2)}->${e.currentTime.toFixed(2)} ready=${e.readyState}` };
});
// The voice that arrives over WebRTC is not silent (the fake microphone plays a tone).
const level = page => page.evaluate(async () => {
  const pc = (window.__pcs || []).slice(-1)[0];
  const tr = pc && pc.getReceivers().find(r => r.track.kind === "audio");
  if (!tr) return -1;
  const ctx = new AudioContext(); const src = ctx.createMediaStreamSource(new MediaStream([tr.track])); const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an);
  const buf = new Float32Array(an.fftSize); let max = 0;
  for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 40)); an.getFloatTimeDomainData(buf); for (const v of buf) max = Math.max(max, Math.abs(v)); }
  ctx.close(); return max;
});
const recorder = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };

async function open(kind, label, userId, name) {
  if (kind === "web") {
    const ctx = await chromium.launchPersistentContext(path.join(TMP, label.replace(/[^\w-]/g, "_")), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 },
      args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
    await ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } }, [token(userId), name]);
    await ctx.addInitScript(require("./consent-accepted"));   // 2.5.0: the cookie banner was answered before (it can cover the meeting controls)
    await ctx.addInitScript(recorder);
    const page = await ctx.newPage();
    return { page, close: () => ctx.close() };
  }
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, label.replace(/[^\w-]/g, "_")), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_INPUT_LOG: path.join(TMP, label.replace(/[^\w-]/g, "_") + ".log") } });
  await app.context().addInitScript(require("./consent-accepted"));
  await app.context().addInitScript(recorder);
  const page = await app.firstWindow();
  await page.waitForLoadState("load");
  await page.evaluate(([t, n]) => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); }, [token(userId), name]);
  return { page, close: () => app.close() };
}
const micOn = async p => { if ((await p.getAttribute('[data-action="mic"]', "aria-pressed")) !== "true") await p.click('[data-action="mic"]'); };

async function scenario(hostKind, guestKind) {
  const tag = `${hostKind}->${guestKind}`;
  const H = "c0000000000000000000000a", G = "c0000000000000000000000b";
  const host = await open(hostKind, tag + "-host", H, "Host"), guest = await open(guestKind, tag + "-guest", G, "Guest");
  try {
    const h = host.page, g = guest.page;
    await h.goto("http://localhost:3000/create.html");
    await h.fill("#meetingName", "Audio " + tag);
    await sleep(1200);
    await h.click("#createSubmit");
    await h.waitForURL(/meeting\.html/, { timeout: 15000 });
    const code = await h.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
    await g.goto("http://localhost:3000/join.html");
    await g.fill("#joinCode", code);
    await g.click("#joinForm button[type=submit]");
    await g.waitForURL(/meeting\.html/, { timeout: 15000 });
    const up = await waitFor(() => g.evaluate(() => (window.__pcs || []).some(pc => pc.connectionState === "connected")), 30000);
    check(`[${tag}] meeting connected`, !!up);
    await micOn(h); await micOn(g);                               // a real click on each side (also the user's gesture)
    await sleep(1500);
    const lg = await waitFor(async () => { const l = await level(g); return l > 0.02 ? l : null; }, 10000, 300);
    const lh = await waitFor(async () => { const l = await level(h); return l > 0.02 ? l : null; }, 10000, 300);
    check(`[${tag}] the host's voice reaches the guest (cameras off)`, !!lg, lg ? lg.toFixed(2) : "silent");
    check(`[${tag}] the guest's voice reaches the host (cameras off)`, !!lh, lh ? lh.toFixed(2) : "silent");
    let a = await waitFor(async () => { const r = await hearing(g); return r.ok ? r : null; }, 8000, 300) || await hearing(g);
    check(`[${tag}] the guest's page PLAYS the host's voice (cameras off)`, a.ok, a.why);
    a = await waitFor(async () => { const r = await hearing(h); return r.ok ? r : null; }, 8000, 300) || await hearing(h);
    check(`[${tag}] the host's page PLAYS the guest's voice (cameras off)`, a.ok, a.why);
    // camera on, then off: the voice keeps playing throughout
    await g.click('[data-action="cam"]'); await sleep(2500);
    a = await hearing(h);
    check(`[${tag}] still playing while the guest's camera is on`, a.ok, a.why);
    await g.click('[data-action="cam"]'); await sleep(2000);
    a = await hearing(h);
    check(`[${tag}] still playing after the guest's camera is off again`, a.ok, a.why);
    const doubled = await h.evaluate(() => [...document.querySelectorAll("audio,video")].filter(e => !e.muted && !e.paused && e.srcObject && e.srcObject.getAudioTracks().length).length);
    check(`[${tag}] the voice plays once (no echo from two elements)`, doubled === 1, String(doubled));
  } finally { await host.close().catch(() => {}); await guest.close().catch(() => {}); }
}

(async () => {
  // four meetings with the same two accounts: more than CloudDesk Basic allows (3), so they are Premium
  harness.userStore.push({ _id: "c0000000000000000000000a", name: "Host", email: "host@example.com", subscriptionStatus: "active", premiumUntil: new Date(Date.now() + 30 * 86400e3) }, { _id: "c0000000000000000000000b", name: "Guest", email: "guest@example.com", subscriptionStatus: "active", premiumUntil: new Date(Date.now() + 30 * 86400e3) });
  const only = process.env.AUDIO_ONLY ? process.env.AUDIO_ONLY.split(",") : null;
  for (const [a, b] of [["web", "web"], ["app", "web"], ["web", "app"], ["app", "app"]]) {
    if (only && !only.includes(a + "-" + b)) continue;
    try { await scenario(a, b); } catch (err) { check(`[${a}->${b}] ran without errors`, false, err.message.split("\n")[0]); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
