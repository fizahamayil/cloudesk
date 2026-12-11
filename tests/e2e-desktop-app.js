// The REAL CloudDesk desktop app (Electron, desktop/) on the owner's side + Google Chrome (website) on the controller's
// side, one real meeting over WebRTC. The only stand-in: mouse/keyboard commands are written to a log file
// (CLOUDDESK_INPUT_LOG) instead of moving this test machine's pointer.
// Checks: the app starts and opens the website, meeting + two-way microphone audio (also during Desktop Access),
// Request Desktop Access -> Accept -> the app's own consent -> the real screen arrives, the pointer HOVERS (moves are
// sent while just moving over the picture), clicks, right click, wheel, keys, typed text, one cursor, pause, stop.
// Needs CHROME_PATH and ELECTRON_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path");
const fs = require("fs");
const os = require("os");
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
const shot = (page, name) => process.env.SCREENSHOT_DIR ? page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + ".png") }).catch(() => {}) : null;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-app-"));
const LOG = path.join(TMP, "input.log");
const readLog = () => { try { return fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
const token = id => jwt.sign({ id }, "test-secret");
// loudness of what a page RECEIVES from the other side (the fake microphone plays a tone)
// A steady 440 Hz tone as BOTH microphones (Chrome and the app). Chromium's default fake microphone only beeps now and
// then, and under load (60 fps screen capture) it was found SILENT at its source (measured on the sender track in the
// owner's own page), which made the two-way-audio checks fail at random although the app forwarded exactly that.
// The two sides get DIFFERENT tones: with the same sound on both microphones, WebRTC's echo canceller (both run on one
// machine and each plays the other's identical sound) removes one side's microphone as "echo" - found in session 9.
const TONE = path.join(__dirname, "fixtures", "tone-440hz.wav"), TONE_APP = path.join(__dirname, "fixtures", "tone-660hz.wav");
const level = page => page.evaluate(async () => {
  const t = document.getElementById("remoteAudio").srcObject?.getAudioTracks()[0];
  if (!t) return -1;
  const c = new AudioContext(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an);
  const d = new Float32Array(an.fftSize); let m = 0;
  for (let i = 0; i < 60; i++) {                  // listen for 2.4 s (the test tone beeps about once a second)
    await new Promise(r => setTimeout(r, 40)); an.getFloatTimeDomainData(d);
    for (const x of d) m = Math.max(m, Math.abs(x));
  }
  c.close(); return m;
});
const micState = page => page.evaluate(() => document.querySelector('[data-action="mic"]').getAttribute("aria-pressed"));

(async () => {
  const OWNER = "c00000000000000000000001", CTRL = "c00000000000000000000002";
  harness.userStore.push({ _id: OWNER, name: "Alex", email: "alex@example.com" }, { _id: CTRL, name: "Jamie", email: "jamie@example.com" });

  // first start: the server address page (no address saved yet, or the saved one cannot be reached)
  {
    const ud = path.join(TMP, "ud-first");
    fs.mkdirSync(ud, { recursive: true });
    fs.writeFileSync(path.join(ud, "settings.json"), JSON.stringify({ server: "http://127.0.0.1:9" }));   // nothing listens there
    const env = { ...process.env, CLOUDDESK_USER_DATA: ud }; delete env.CLOUDDESK_SERVER;
    const a0 = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP], env });
    const s0 = await a0.firstWindow();
    await waitFor(() => /setup\.html/.test(s0.url()), 10000);
    await sleep(800);
    const first = await s0.evaluate(() => ({ value: document.getElementById("s").value, msg: document.getElementById("err").textContent }));
    check("first start: the Server address page is filled in and says why it is shown", first.value === "http://127.0.0.1:9" && /Could not reach/.test(first.msg), JSON.stringify(first));
    await s0.fill("#s", "http://localhost:3000");
    await s0.click("button[type=submit]");
    const went = await waitFor(() => /localhost:3000/.test(s0.url()) ? s0.url() : "", 10000);
    check("first start: Connect opens the CloudDesk website", !!went, went || s0.url());
    await a0.close();
    const a1 = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP], env });
    const s1 = await a1.firstWindow();
    const direct = await waitFor(() => /localhost:3000/.test(s1.url()) ? s1.url() : "", 10000);
    check("next start: the saved address opens directly (asked only once)", !!direct, s1.url());
    await a1.close();
  }

  // 2.2.0: no address to type. (a) the server is not running yet -> the app waits and opens it by itself;
  // (b) the website the installer was downloaded from (download-server.txt, written by the installer) is used;
  // (c) "Open in the app" on the website (clouddesk://connect?server=...) switches the app to that website.
  {
    const http = require("http");
    const ud = path.join(TMP, "ud-wait");
    fs.mkdirSync(ud, { recursive: true });
    fs.writeFileSync(path.join(ud, "settings.json"), JSON.stringify({ server: "http://127.0.0.1:3998" }));
    const env = { ...process.env, CLOUDDESK_USER_DATA: ud }; delete env.CLOUDDESK_SERVER;
    const a = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP], env });
    const w = await a.firstWindow();
    await waitFor(() => /setup\.html/.test(w.url()), 15000);
    const late = http.createServer((q, r) => { r.writeHead(200, { "content-type": q.url.startsWith("/api/") ? "application/json" : "text/html" }); r.end(q.url.startsWith("/api/") ? "{}" : "<!doctype html><title>late server</title><p>up</p>"); }).listen(3998, "127.0.0.1");
    const opened = await waitFor(() => /127\.0\.0\.1:3998\/$/.test(w.url()) ? w.url() : "", 20000);
    check("server not running yet: the app waits and opens it by itself when it starts (no typing)", !!opened, w.url());
    await a.close(); late.close();

    const dlFile = path.join(path.dirname(ELECTRON), "download-server.txt");
    const hadDl = fs.existsSync(dlFile);
    if (!hadDl) {
      const ud2 = path.join(TMP, "ud-dl");
      fs.mkdirSync(ud2, { recursive: true });
      fs.writeFileSync(path.join(ud2, "settings.json"), JSON.stringify({ server: "http://127.0.0.1:9" }));
      fs.writeFileSync(dlFile, "http://localhost:3000/downloads/desktop/windows\r\n");
      const env2 = { ...process.env, CLOUDDESK_USER_DATA: ud2 }; delete env2.CLOUDDESK_SERVER;
      const b = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP], env: env2 });
      const bw = await b.firstWindow();
      const went = await waitFor(() => /localhost:3000/.test(bw.url()) ? bw.url() : "", 15000);
      check("installed from a website: the app connects to that website by itself (download-server.txt)", !!went, bw.url());
      await b.close();
      fs.unlinkSync(dlFile);
      const saved = JSON.parse(fs.readFileSync(path.join(ud2, "settings.json"), "utf8"));
      check("...and remembers it", saved.server === "http://localhost:3000" && saved.downloadServerAt > 0, JSON.stringify(saved));
    }

    const ud3 = path.join(TMP, "ud-connect");
    fs.mkdirSync(ud3, { recursive: true });
    fs.writeFileSync(path.join(ud3, "settings.json"), JSON.stringify({ server: "http://127.0.0.1:9" }));
    const env3 = { ...process.env, CLOUDDESK_USER_DATA: ud3, CLOUDDESK_TEST_AUTO_ALLOW: "1" }; delete env3.CLOUDDESK_SERVER;
    const link = "clouddesk://connect?server=" + encodeURIComponent("http://localhost:3000");
    const c = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox", link] : ["--no-sandbox", APP, link], env: env3 });
    const cw = await c.firstWindow();
    const conn = await waitFor(() => /localhost:3000/.test(cw.url()) ? cw.url() : "", 15000);
    check("'Open in the app' on the website (clouddesk://connect) connects the app to that website", !!conn, cw.url());
    await c.close();
    check("...and remembers it", JSON.parse(fs.readFileSync(path.join(ud3, "settings.json"), "utf8")).server === "http://localhost:3000");
  }

  // 2.5.1: the installed app never asks for a server address. CLOUDDESK_TEST_BUILTIN_SERVER stands in for the
  // built-in https://clouddesksite.com (tests never use the real website).
  {
    const http = require("http");
    const launch = (ud, extra = {}) => { const env = { ...process.env, CLOUDDESK_USER_DATA: ud, ...extra }; delete env.CLOUDDESK_SERVER;
      return _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP], env }); };
    const B = "http://localhost:3000";
    // upgraded install: an old dev-tunnel / localhost address that no longer answers was saved by an older version
    const udOld = path.join(TMP, "ud-stale"); fs.mkdirSync(udOld, { recursive: true });
    fs.writeFileSync(path.join(udOld, "settings.json"), JSON.stringify({ server: "http://127.0.0.1:9", privacyNoticeShown: true, disableGpu: false }));
    const a1 = await launch(udOld, { CLOUDDESK_TEST_BUILTIN_SERVER: B });
    const w1 = await a1.firstWindow();
    let sawSetup = false; w1.on("framenavigated", f => { if (f === w1.mainFrame() && /setup\.html/.test(f.url())) sawSetup = true; });
    const got1 = await waitFor(() => /localhost:3000/.test(w1.url()) ? w1.url() : "", 20000);
    check("upgraded install with an old unreachable address: connects to the CloudDesk website by itself", !!got1, w1.url());
    check("...without showing the server address page", !sawSetup && !/setup\.html/.test(w1.url()));
    await a1.close();
    const s1 = JSON.parse(fs.readFileSync(path.join(udOld, "settings.json"), "utf8"));
    check("...saves the website address and keeps the other settings", s1.server === B && s1.previousServer === "http://127.0.0.1:9" && s1.privacyNoticeShown === true && s1.disableGpu === false, JSON.stringify(s1));
    const a1b = await launch(udOld, { CLOUDDESK_TEST_BUILTIN_SERVER: B });
    const w1b = await a1b.firstWindow();
    check("...and the next start opens it directly", !!(await waitFor(() => /localhost:3000/.test(w1b.url()) ? w1b.url() : "", 15000)), w1b.url());
    await a1b.close();

    // clean install: nothing saved -> the built-in website
    const udNew = path.join(TMP, "ud-clean"); fs.mkdirSync(udNew, { recursive: true });
    const a2 = await launch(udNew, { CLOUDDESK_TEST_BUILTIN_SERVER: B });
    const w2 = await a2.firstWindow();
    check("clean install: opens the CloudDesk website with no address to type", !!(await waitFor(() => /localhost:3000/.test(w2.url()) ? w2.url() : "", 15000)), w2.url());
    await a2.close();

    // existing install whose saved address works (e.g. a developer's own server): kept
    const udDev = path.join(TMP, "ud-dev"); fs.mkdirSync(udDev, { recursive: true });
    fs.writeFileSync(path.join(udDev, "settings.json"), JSON.stringify({ server: B }));
    const a3 = await launch(udDev, { CLOUDDESK_TEST_BUILTIN_SERVER: "http://127.0.0.1:3996" });
    const w3 = await a3.firstWindow();
    check("existing install with a working saved address: keeps using it", !!(await waitFor(() => /localhost:3000/.test(w3.url()) ? w3.url() : "", 15000)), w3.url());
    await a3.close();
    check("...and does not change it", JSON.parse(fs.readFileSync(path.join(udDev, "settings.json"), "utf8")).server === B);

    // the website itself cannot be reached (no internet): a "reconnecting" page, no address field, opens by itself later
    const udOff = path.join(TMP, "ud-offline"); fs.mkdirSync(udOff, { recursive: true });
    const OFF = "http://127.0.0.1:3997";
    const a4 = await launch(udOff, { CLOUDDESK_TEST_BUILTIN_SERVER: OFF });
    const w4 = await a4.firstWindow();
    await waitFor(() => /setup\.html/.test(w4.url()), 15000);
    await sleep(800);
    const off = await w4.evaluate(() => ({ title: document.getElementById("title").textContent, form: document.getElementById("s").checkVisibility(),
      retry: document.getElementById("retry").checkVisibility(), msg: document.getElementById("err").textContent, hints: [...document.querySelectorAll(".first")].some(e => e.checkVisibility()) }));
    check("website unreachable: a 'Connecting to CloudDesk' page with Try again and no server address field", off.title === "Connecting to CloudDesk" && !off.form && off.retry && !off.hints && /cannot reach 127\.0\.0\.1:3997/.test(off.msg), JSON.stringify(off));
    await shot(w4, "app-reconnecting");
    const late = http.createServer((q, r) => { r.writeHead(200, { "content-type": q.url.startsWith("/api/") ? "application/json" : "text/html" }); r.end(q.url.startsWith("/api/") ? "{}" : "<!doctype html><title>back</title><p>up</p>"); }).listen(3997, "127.0.0.1");
    check("...and opens the website by itself when it answers again", !!(await waitFor(() => /127\.0\.0\.1:3997\/$/.test(w4.url()) ? w4.url() : "", 20000)), w4.url());
    await a4.close(); late.close();
  }

  // ELECTRON_PACKAGED=1: ELECTRON_PATH is the installed app itself (resources/app inside), as the installer ships it
  const app = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: LOG, CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_TEST_FAKE_AUDIO_FILE: TONE_APP } });
  await app.context().addInitScript(require("./consent-accepted"));   // 2.5.0: the app window answered the cookie banner too (it covered the Mic button)
  await app.context().addInitScript(() => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; });
  const w = await app.firstWindow();
  await w.waitForLoadState("load");
  check("the desktop app starts and opens the CloudDesk website", /localhost:3000/.test(w.url()) && await w.evaluate(() => !!(window.CloudDeskDesktop && window.CloudDeskDesktop.isApp)), w.url());
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); }, token(OWNER));
  await w.goto("http://localhost:3000/dashboard.html");
  await sleep(2500);
  const dash = await w.evaluate(() => ({ ext: [...document.querySelectorAll("[data-ext-status]")].some(e => e.offsetParent !== null), dl: [...document.querySelectorAll("[data-desktop-download]")].some(e => e.offsetParent !== null) }));
  check("in the app, the dashboard shows no 'extension not installed' card and no download card", !dash.ext && !dash.dl, JSON.stringify(dash));
  await w.goto("http://localhost:3000/create.html");
  await w.fill("#meetingName", "Desktop Test");
  await sleep(3000);                                         // after the page's own checks have run
  const gate = await w.evaluate(() => ({ disabled: document.getElementById("createSubmit").disabled, gateShown: !document.getElementById("extGate").hidden, hint: !!document.getElementById("appCreateHint") }));
  check("in the app, Create Meeting stays usable (no extension gate)", !gate.disabled && !gate.gateShown && gate.hint, JSON.stringify(gate));
  await w.click("#createSubmit");
  await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));

  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1400, height: 900 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + TONE, "--autoplay-policy=no-user-gesture-required"] });
  await ctx.addInitScript(require("./consent-accepted"));   // 2.3.1: accepted the cookie banner ("My pointer" choice is remembered)
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(CTRL)]);
  await ctx.addInitScript(() => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; });
  // website in Chrome: login page Show password + the direct download card
  const lb = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const lp = await lb.newPage();
  await lp.goto("http://localhost:3000/login.html");
  await lp.fill("#lPass", "Secret123!");
  await lp.click("#loginForm .pw-field .eye");
  check("login: the eye button shows the password", (await lp.evaluate(() => document.getElementById("lPass").type)) === "text" && (await lp.inputValue("#lPass")) === "Secret123!");
  await lp.click("#loginForm .pw-field .eye");
  check("login: clicking again hides it", (await lp.evaluate(() => document.getElementById("lPass").type)) === "password");
  await lp.fill("#lPass", ""); await lp.fill("#lEmail", "someone@gmail.com"); await lp.click('#loginForm button[type=submit]');
  check("login: 'Password is required' still shows", /Password is required/.test(await lp.textContent("#loginForm .pw-field + .err")));
  await lb.close();
  const dpage = await ctx.newPage();
  await dpage.goto("http://localhost:3000/dashboard.html");
  const built = await dpage.evaluate(async () => (await (await fetch("/api/desktop/available")).json()).windows);
  if (built) {
    const dl = await waitFor(() => dpage.evaluate(() => { const a = document.getElementById("desktopDownloadBtn"); return a && a.offsetParent !== null ? a.getAttribute("href") : ""; }), 5000);
    check("website dashboard: a direct 'Download for Windows' button", dl === "downloads/desktop/windows");
    const [download] = await Promise.all([dpage.waitForEvent("download", { timeout: 20000 }), dpage.click("#desktopDownloadBtn")]);
    check("clicking it downloads the installer directly (no extra page, no version in the name)", download.suggestedFilename() === "CloudDesk-Setup.exe", download.suggestedFilename());
  } else {
    // No installer on this server: the button must stay hidden (a click used to show "File wasn't available")
    const state = await dpage.evaluate(() => ({ btnHidden: document.getElementById("desktopDownloadBtn").hidden, noteShown: !document.getElementById("desktopNotBuilt").hidden }));
    check("no installer on the server: the dashboard hides the download button and says so", state.btnHidden && state.noteShown, JSON.stringify(state));
  }
  // (download cancelled above when the installer exists)
  await dpage.close();
  const c = await ctx.newPage();
  await c.goto("http://localhost:3000/join.html");
  await c.fill("#joinCode", code);
  await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("Chrome joins the app's meeting (WebRTC connected)", !!(await waitFor(() => c.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject && v.srcObject.getTracks().length); }), 30000, 400)));
  await waitFor(() => w.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 20000, 400);

  // microphones on, both sides
  // 2.5.3: a press shows at once that the microphone is starting (or on); the device itself may take a few seconds
  const pressFeedback = [];
  for (const p of [w, c]) { if ((await micState(p)) !== "true") { await p.click('[data-action="mic"]'); await sleep(300); pressFeedback.push(await p.evaluate(() => { const b = document.querySelector('[data-action="mic"]'); return b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-busy") === "true"; })); } }
  check("pressing Mic shows 'starting' or 'on' at once on both sides (never a silent off button)", pressFeedback.every(Boolean), JSON.stringify(pressFeedback));
  await waitFor(async () => (await micState(w)) === "true" && (await micState(c)) === "true", 15000, 300);
  check("microphone buttons show ON on both sides", (await micState(w)) === "true" && (await micState(c)) === "true", (await micState(w)) + "/" + (await micState(c)) + " " + await c.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent).join("|")) + " || " + await w.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent).join("|")));
  const heardByCtrl = await waitFor(async () => { const l = await level(c); return l > 0.02 ? l : null; }, 12000, 300);
  const heardByOwner = await waitFor(async () => { const l = await level(w); return l > 0.02 ? l : null; }, 12000, 300);
  check("audio: Chrome hears the app user's microphone", !!heardByCtrl, heardByCtrl ? heardByCtrl.toFixed(3) : "silent");
  check("audio: the app user hears Chrome's microphone", !!heardByOwner, heardByOwner ? heardByOwner.toFixed(3) : "silent");

  // Desktop Access
  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  check("the app user sees the Desktop Access request card", /Desktop Access|desktop/i.test(await w.textContent("#accessCard")));
  await w.click('#accessCard [data-action="accept"]');
  const bar = await waitFor(() => w.evaluate(() => !document.getElementById("rdHostBar").hidden), 25000, 300);
  check("Accept (+ the app's own Allow) starts Desktop Access on the app side", !!bar, bar ? "" : String(await w.evaluate(() => document.getElementById("accessExtHint")?.textContent || "")));
  const overlay = await waitFor(() => app.windows().find(p => p.url().includes("overlay.html")), 8000);
  check("the app shows its always-on-top Pause / Stop bar", !!overlay);
  const pic = await waitFor(() => c.evaluate(() => { const v = document.getElementById("rdVideo"); return !document.getElementById("remoteDesktopCard").hidden && v.videoWidth > 0 && document.getElementById("remoteDesktopCard").dataset.state === "ready" ? v.videoWidth + "x" + v.videoHeight : ""; }), 25000, 300);
  check("Chrome sees the owner's REAL whole screen, live", !!pic, pic || "");
  await shot(c, "desktop-controller");

  // audio statistics on the controller side (inbound) during Desktop Access
  const inStats = () => c.evaluate(async () => { const pc = window.__pcs[window.__pcs.length - 1]; const r = await pc.getStats(); let o = {}; r.forEach(x => { if (x.type === "inbound-rtp" && x.kind === "audio") o = { bytes: x.bytesReceived, energy: x.totalAudioEnergy, level: x.audioLevel, conceal: x.concealedSamples, samples: x.totalSamplesReceived }; }); return o; });
  const s1 = await inStats(); await sleep(3000); const s2 = await inStats();
  console.log("DEBUG inbound audio during desktop", JSON.stringify(s1), JSON.stringify(s2));
  const vStats = () => c.evaluate(async () => { const pc = window.__pcs[window.__pcs.length - 1]; const r = await pc.getStats(); const o = []; r.forEach(x => { if (x.type === "inbound-rtp" && x.kind === "video") o.push({ fps: x.framesPerSecond, w: x.frameWidth, dec: x.framesDecoded, drop: x.framesDropped, jb: x.jitterBufferDelay && x.jitterBufferEmittedCount ? Math.round(1000 * x.jitterBufferDelay / x.jitterBufferEmittedCount) : 0 }); }); return o; });
  const oStats = () => w.evaluate(async () => { const pc = window.__pcs[window.__pcs.length - 1]; const r = await pc.getStats(); const o = []; r.forEach(x => { if (x.type === "outbound-rtp" && x.kind === "video") o.push({ fps: x.framesPerSecond, w: x.frameWidth, lim: x.qualityLimitationReason, enc: x.totalEncodeTime && x.framesEncoded ? Math.round(1000 * x.totalEncodeTime / x.framesEncoded) : 0, sent: x.framesSent }); }); return o; });
  for (let i = 0; i < 3; i++) { await sleep(2000); console.log("DEBUG video in", JSON.stringify(await vStats()), "out", JSON.stringify(await oStats().catch(e => e.message))); }
  // audio still both ways while the desktop is shared
  const l1 = await waitFor(async () => { const l = await level(c); return l > 0.02 ? l : null; }, 8000, 300);
  const l2 = await waitFor(async () => { const l = await level(w); return l > 0.02 ? l : null; }, 8000, 300);
  check("during Desktop Access both people still hear each other (two-way audio)", !!l1 && !!l2, `${l1 && l1.toFixed(3)} / ${l2 && l2.toFixed(3)}`);
  if (!l1 || !l2) {                                       // diagnostics only (no effect on the result): which track plays vs which carries sound
    const diag = p => p.evaluate(async () => {
      const el = document.getElementById("remoteAudio"); const playing = el.srcObject?.getAudioTracks()[0];
      const pc = (window.__pcs || []).slice(-1)[0];
      const lvl = async t => { const c = new AudioContext(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an); const d = new Float32Array(an.fftSize); let m = 0; for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 40)); an.getFloatTimeDomainData(d); for (const x of d) m = Math.max(m, Math.abs(x)); } const st = c.state; c.close(); return Math.round(m * 1000) / 1000 + "/" + st; };
      const rx = pc ? pc.getReceivers().filter(r => r.track && r.track.kind === "audio") : [];
      const out = { pcs: (window.__pcs || []).length, pcState: pc && pc.connectionState, playing: playing ? { id: playing.id.slice(0, 8), st: playing.readyState, muted: playing.muted, lvl: await lvl(playing) } : null, elPaused: el.paused, receivers: [] };
      for (const r of rx) out.receivers.push({ id: r.track.id.slice(0, 8), st: r.track.readyState, muted: r.track.muted, lvl: await lvl(r.track) });
      out.senders = [];
      for (const sd of pc ? pc.getSenders().filter(x => x.track && x.track.kind === "audio") : []) out.senders.push({ id: sd.track.id.slice(0, 8), label: sd.track.label.slice(0, 30), st: sd.track.readyState, enabled: sd.track.enabled, muted: sd.track.muted, lvl: await lvl(sd.track) });
      out.micButton = document.querySelector('[data-action="mic"]')?.getAttribute("aria-pressed");
      return out;
    });
    console.log("DIAG audio controller", JSON.stringify(await diag(c).catch(e => e.message)));
    console.log("DIAG audio owner", JSON.stringify(await diag(w).catch(e => e.message)));
  }
  // 2.1.1 "My pointer": the controller's own pointer is shown at once over the picture (default); the button switches
  // back to the 2.0 "picture pointer only" mode and the choice is remembered.
  check("My pointer (default): the controller's own pointer is visible over the remote picture", (await c.evaluate(() => getComputedStyle(document.getElementById("rdVideo")).cursor)) === "default");
  await c.click('[data-action="rd-pointer"]');
  check("My pointer off: only the owner's pointer in the picture (own pointer hidden), remembered", (await c.evaluate(() => getComputedStyle(document.getElementById("rdVideo")).cursor + "/" + localStorage.getItem("clouddesk-rd-pointer"))) === "none/picture");
  await c.click('[data-action="rd-pointer"]');

  // the pointer: hover, click, right click, wheel, keys, text
  const box = await c.evaluate(() => { const v = document.getElementById("rdVideo"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); return { x: r.left + (r.width - v.videoWidth * s) / 2, y: r.top + (r.height - v.videoHeight * s) / 2, w: v.videoWidth * s, h: v.videoHeight * s }; });
  // the input log is in PHYSICAL screen pixels (what Windows SendInput uses); Electron reports the display in DIPs,
  // so with display scaling (e.g. 150 %) the expected spot is converted to physical pixels the same way
  const disp = await app.evaluate(({ screen }) => { const b = screen.getPrimaryDisplay().bounds; return process.platform === "win32" ? screen.dipToScreenRect(null, b) : b; });
  fs.writeFileSync(LOG, "");
  for (let i = 0; i <= 20; i++) await c.mouse.move(box.x + box.w * (0.1 + i * 0.03), box.y + box.h * 0.4);
  await sleep(500);
  const moves = readLog().filter(l => l.startsWith("M "));
  const last = moves[moves.length - 1] || "";
  const ex = Math.round(disp.x + 0.7 * (disp.width - 1)), ey = Math.round(disp.y + 0.4 * (disp.height - 1));
  const m = last.match(/^M (\d+) (\d+)$/);
  check("hover: just moving over the picture moves the owner's real pointer (no click needed)", moves.length >= 10, moves.length + " moves");
  check("the pointer lands on the same spot of the owner's screen", !!m && Math.abs(+m[1] - ex) <= 6 && Math.abs(+m[2] - ey) <= 6, `last ${last}, want ~${ex} ${ey}`);
  // Session 9, "the owner's CloudDesk meeting window does not minimize": pressing CloudDesk's own Minimize button makes
  // Windows run a modal loop on the app's MAIN thread until the mouse button is released. The controller's release
  // must not need that thread. Here the main thread is kept busy for 4 s (like that loop) while the controller clicks.
  fs.writeFileSync(LOG, "");
  const busyMain = app.evaluate(() => { const end = Date.now() + 4000; while (Date.now() < end) {} });
  await sleep(300);
  const tb = Date.now();
  await c.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.5);
  await c.mouse.down(); await sleep(80); await c.mouse.up();
  const during = await waitFor(() => { const l = readLog(); return l.some(x => /^B 0 down/.test(x)) && l.some(x => /^B 0 up/.test(x)) ? Date.now() - tb : 0; }, 2500, 50);
  await busyMain;
  check("while the app's main thread is blocked (as by a click on CloudDesk's own Minimize button), the press AND release still reach the owner's computer", !!during, during ? during + " ms" : "not within 2.5 s: " + readLog().slice(-3).join(" | "));
  await sleep(300);
  fs.writeFileSync(LOG, "");
  const t0 = Date.now();
  await c.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
  const clickAt = await waitFor(() => readLog().includes("B 0 up") ? Date.now() : 0, 3000, 10);
  check("left click arrives (down + up) quickly", readLog().includes("B 0 down") && !!clickAt, clickAt ? (clickAt - t0) + " ms incl. test overhead" : "");
  await c.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5, { button: "right" });
  await c.mouse.dblclick(box.x + box.w * 0.3, box.y + box.h * 0.3);
  await c.mouse.wheel(0, 300);
  await c.keyboard.press("KeyA");
  await c.keyboard.press("Control+KeyC");
  await sleep(600);
  const L = readLog();
  check("right click arrives", L.includes("B 2 down") && L.includes("B 2 up"));
  check("double click (opening folders) arrives as two quick clicks", L.filter(l => l === "B 0 down").length >= 3);
  check("scrolling arrives", L.some(l => /^W 0 \d+/.test(l)));
  check("keys arrive (A, Ctrl+C)", L.includes("K KeyA down") && L.includes("K KeyA up") && L.includes("K ControlLeft down") && L.includes("K KeyC down"));
  await c.fill("#rdText", "hello").catch(() => {});
  await c.press("#rdText", "Enter").catch(() => {});
  check("typed text box sends text", !!(await waitFor(() => readLog().includes("T hello"), 3000)));

  // pause from the app's bar, then give back
  await overlay.click("text=/Pause|Take back/i").catch(async () => { await w.click('[data-action="rd-pause"]'); });
  const paused = await waitFor(() => c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "paused"), 6000);
  check("owner takes back control -> controller sees Paused", !!paused);
  fs.writeFileSync(LOG, "");
  await c.mouse.move(box.x + 10, box.y + 10); await c.mouse.click(box.x + 20, box.y + 20);
  await sleep(500);
  check("while paused nothing reaches the owner's computer", readLog().filter(l => !/ up$/.test(l)).length === 0, readLog().join("|"));
  await w.click('[data-action="rd-pause"]').catch(() => {});
  await waitFor(() => c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "ready"), 6000);
  fs.writeFileSync(LOG, "");
  await c.mouse.move(box.x + box.w * 0.6, box.y + box.h * 0.6);
  check("given back -> the pointer works again", !!(await waitFor(() => readLog().some(l => l.startsWith("M ")), 3000)));

  // stop from the app's bar
  const ov2 = app.windows().find(p => p.url().includes("overlay.html"));
  if (ov2) await ov2.click("text=/Stop/i").catch(() => {});
  else await w.click('[data-action="rd-stop"]').catch(() => {});
  check("Stop ends Desktop Access on both sides", !!(await waitFor(() => w.evaluate(() => document.getElementById("rdHostBar").hidden), 8000)) && !!(await waitFor(() => c.evaluate(() => document.getElementById("remoteDesktopCard").hidden), 8000)));
  fs.writeFileSync(LOG, "");
  await c.mouse.move(box.x + 50, box.y + 50);
  await sleep(500);
  check("after Stop nothing reaches the owner's computer", readLog().length === 0);
  const l3 = await waitFor(async () => { const l = await level(c); return l > 0.02 ? l : null; }, 8000, 300);
  check("after Desktop Access the meeting audio continues", !!l3);

  await app.close(); await ctx.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
