// 2.1.1 Desktop Access "Share audio": the REAL app on the owner's side + Chrome as the controller, one meeting.
// The owner's microphone stays OFF the whole time, so any sound the controller hears from the owner can only come from
// the shared computer's SYSTEM sound. On this Linux test machine Chromium's fake audio device stands in for the sound
// card (a steady 660 Hz tone, CLOUDDESK_TEST_FAKE_AUDIO_FILE) - everything else is the real code path: button ->
// data channel -> the app's main process (only during Desktop Access) -> desktop audio capture -> meeting audio ->
// the controller's speaker element. The controller's microphone plays 440 Hz.
// Checks: off by default; on -> the controller really receives the 660 Hz sound; owner's red bar says so; off -> the
// sound stops and Desktop Access continues (pointer still works); on again works; the owner can stop it; capture
// failure gives a clear message; echo guard; ending Desktop Access stops the sound.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path"), fs = require("fs"), os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-dau-"));
const LOG = path.join(TMP, "input.log");
const readLog = () => { try { return fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
const token = id => jwt.sign({ id }, "test-secret");
const TONE_CTRL = path.join(__dirname, "fixtures", "tone-440hz.wav"), TONE_SYS = path.join(__dirname, "fixtures", "tone-660hz.wav");
// what the controller PLAYS from the owner: loudness and main frequency
const hear = page => page.evaluate(async () => {
  const t = document.getElementById("remoteAudio")?.srcObject?.getAudioTracks()[0];
  if (!t) return { level: 0, hz: 0 };
  const c = new AudioContext(); const an = c.createAnalyser(); an.fftSize = 8192; c.createMediaStreamSource(new MediaStream([t])).connect(an);
  await new Promise(r => setTimeout(r, 1000));
  const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); let m = 0; for (const x of d) m = Math.max(m, Math.abs(x));
  const f = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(f); let bi = 1; for (let i = 2; i < f.length; i++) if (f[i] > f[bi]) bi = i;
  const hz = Math.round(bi * c.sampleRate / an.fftSize); c.close(); return { level: +m.toFixed(3), hz };
});
const sysSound = l => l.level > 0.02 && Math.abs(l.hz - 660) < 15;

(async () => {
  const OWNER = "c00000000000000000000011", CTRL = "c00000000000000000000012";
  harness.userStore.push({ _id: OWNER, name: "Alex", email: "alex@example.com" }, { _id: CTRL, name: "Jamie", email: "jamie@example.com" });
  const app = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: LOG, CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_TEST_FAKE_AUDIO_FILE: TONE_SYS } });
  await app.context().addInitScript(require("./consent-accepted"));   // a returning visitor who already answered the cookie banner
  const w = await app.firstWindow(); await w.waitForLoadState("load");
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); }, token(OWNER));
  await w.goto("http://localhost:3000/create.html"); await w.fill("#meetingName", "Audio Test"); await sleep(2500);
  await w.click("#createSubmit"); await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1400, height: 900 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + TONE_CTRL, "--autoplay-policy=no-user-gesture-required"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(CTRL)]);
  const c = await ctx.newPage();
  await c.goto("http://localhost:3000/join.html"); await c.fill("#joinCode", code); await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  await waitFor(() => w.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 30000, 400);
  check("owner's microphone is OFF (any sound from the owner can only be the shared system sound)", (await w.evaluate(() => document.querySelector('[data-action="mic"]').getAttribute("aria-pressed"))) !== "true");

  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  await w.click('#accessCard [data-action="accept"]');
  const live = await waitFor(() => c.evaluate(() => { const v = document.getElementById("rdVideo"); return v.videoWidth > 0 && document.getElementById("remoteDesktopCard").dataset.state === "ready"; }), 25000, 300);
  check("Desktop Access is live", !!live);
  const btn = await c.evaluate(() => { const b = document.querySelector('[data-action="rd-audio"]'); return b && b.offsetParent !== null ? b.textContent.trim() + "|" + b.getAttribute("aria-pressed") : ""; });
  check("the controller sees a 'Share audio' button in the Desktop Access bar, off by default", btn === "🔊 Share audio|false", btn);
  const before = await hear(c);
  check("before Share audio: no sound from the owner's computer", before.level < 0.01, JSON.stringify(before));

  // ON
  await c.click('[data-action="rd-audio"]');
  const on = await waitFor(() => c.evaluate(() => document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed") === "true" ? document.getElementById("rdAudioState").textContent : ""), 15000);
  check("Share audio ON: the owner's app confirms and the button shows 'Stop audio'", !!on && /You hear the sound of Alex/.test(on), on || await c.textContent("#rdAudioState"));
  const got = await waitFor(async () => { const l = await hear(c); return sysSound(l) ? l : null; }, 12000, 200);
  check("the controller REALLY receives the shared computer's system sound (660 Hz test tone) in real time", !!got, JSON.stringify(got || await hear(c)));
  const bar = await w.evaluate(() => ({ text: document.getElementById("rdHostBarText").textContent, stop: !document.querySelector('[data-action="rd-audio-stop"]').hidden }));
  check("the owner's red bar says the computer's sound is shared and offers 'Stop sharing sound'", /sound is shared with Jamie/.test(bar.text) && bar.stop, JSON.stringify(bar));
  // the pointer still works while sound is shared
  fs.writeFileSync(LOG, "");
  const box = await c.evaluate(() => { const v = document.getElementById("rdVideo"); const r = v.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await c.mouse.move(box.x, box.y); await c.mouse.move(box.x + 30, box.y + 10);
  check("mouse control continues while sound is shared", !!(await waitFor(() => readLog().some(l => l.startsWith("M ")), 3000)));

  // OFF
  const t0 = Date.now();
  await c.click('[data-action="rd-audio"]');
  const off = await waitFor(async () => { const l = await hear(c); return l.level < 0.01 ? l : null; }, 8000, 100);
  check("Share audio OFF: the sound stops", !!off, off ? (Date.now() - t0) + " ms" : JSON.stringify(await hear(c)));
  check("...and the button is back to 'Share audio'", (await c.evaluate(() => document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed"))) === "false");
  fs.writeFileSync(LOG, "");
  await c.mouse.move(box.x + 60, box.y + 20);
  const still = await c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state);
  check("Desktop Access is NOT disconnected by turning the sound off (still live, pointer still works)", still === "ready" && !!(await waitFor(() => readLog().some(l => l.startsWith("M ")), 3000)), still);

  // ON again
  await c.click('[data-action="rd-audio"]');
  const again = await waitFor(async () => { const l = await hear(c); return sysSound(l) ? l : null; }, 15000, 200);
  check("Share audio ON again: the sound comes back", !!again, JSON.stringify(again || await hear(c)));

  // echo guard: while the controller talks, the owner's side (which may contain the controller's own voice) is turned down
  // (the full-screen Desktop Access view covers the meeting toolbar, so the Mic button is pressed through the page)
  await c.evaluate(() => document.querySelector('[data-action="mic"]').click());
  const ducked = await waitFor(() => c.evaluate(() => document.getElementById("remoteAudio").volume < 0.5 ? document.getElementById("remoteAudio").volume : 0), 6000, 100);
  check("echo guard: while the controller speaks, the shared sound is turned down (not their own voice back at full volume)", !!ducked, String(ducked));
  await c.evaluate(() => document.querySelector('[data-action="mic"]').click());
  const restored = await waitFor(() => c.evaluate(() => document.getElementById("remoteAudio").volume === 1), 4000, 100);
  check("echo guard: when the controller stops speaking the volume returns to normal", !!restored);

  // the owner stops it from the red bar
  await w.click('[data-action="rd-audio-stop"]');
  const ownerStop = await waitFor(() => c.evaluate(() => document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed") === "false" ? document.getElementById("rdAudioState").textContent : ""), 8000);
  check("the owner can stop sharing the sound from the red bar; the controller is told", !!ownerStop && /stopped sharing/.test(ownerStop), ownerStop || "");
  check("...and the sound stops", !!(await waitFor(async () => (await hear(c)).level < 0.01, 8000, 100)));

  // capture failure (as when the computer has no active speaker/headphone device)
  await w.evaluate(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = c => { if (c && c.audio && c.audio.mandatory && c.audio.mandatory.chromeMediaSource === "desktop" && !window.__failedOnce) { window.__failedOnce = true; return Promise.reject(Object.assign(new Error("Could not start audio source"), { name: "NotReadableError" })); } return g(c); }; });
  await c.click('[data-action="rd-audio"]');
  const err = await waitFor(() => c.evaluate(() => { const e = document.getElementById("rdAudioState"); return e.dataset.error === "1" ? e.textContent : ""; }), 10000);
  check("no usable sound device: the controller gets a clear message, nothing is sent, Desktop Access continues", !!err && /No sound could be captured/.test(err) && (await c.evaluate(() => document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed"))) === "false" && (await c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state)) === "ready", err || "");

  // ending Desktop Access stops the sound
  await c.click('[data-action="rd-audio"]');
  await waitFor(async () => sysSound(await hear(c)), 12000, 200);
  await c.click('[data-action="rd-end"]');
  await waitFor(() => w.evaluate(() => document.getElementById("rdHostBar").hidden), 10000);
  const after = await waitFor(async () => { const l = await hear(c); return l.level < 0.01 ? l : null; }, 8000, 150);
  check("ending Desktop Access stops the shared sound", !!after, JSON.stringify(after || await hear(c)));

  await app.close(); await ctx.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
