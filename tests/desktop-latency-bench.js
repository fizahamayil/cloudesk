// Desktop Access "glass-to-glass" picture delay and pointer-to-owner delay, measured with the REAL app (owner) and
// Chrome (controller) in one meeting on this machine.
//  - picture delay: a window on the owner's screen shows the current time as 24 black/white blocks, redrawn every
//    frame; the controller page reads the blocks from every received video frame (requestVideoFrameCallback) and
//    compares with its own clock (same machine = same clock). = capture + encode + network + jitter buffer + decode.
//  - pointer delay: time from the controller's mouse move to the owner's app applying it (CLOUDDESK_INPUT_LOG).
//  - CPU used by the owner's app while the screen keeps changing.
// Prints JSON. Linux: run under Xvfb (2560x1440). Needs CHROME_PATH, ELECTRON_PATH.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path"), fs = require("fs"), os = require("os"), cp = require("child_process");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-lat-"));
const LOG = path.join(TMP, "input.log");
const token = id => jwt.sign({ id }, "test-secret");
const CLOCK = `<!doctype html><html><body style="margin:0;background:#888;overflow:hidden"><canvas id=c width=1300 height=140></canvas><script>
const g=document.getElementById('c').getContext('2d');
function draw(){const t=Date.now()%16777216;g.fillStyle='#f00';g.fillRect(0,0,1300,20);for(let i=0;i<24;i++){g.fillStyle=(t>>(23-i))&1?'#fff':'#000';g.fillRect(4+i*54,30,50,100);}requestAnimationFrame(draw);}draw();</script></body></html>`;

const HOOK = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
function cpuOf(pids) {   // total CPU seconds of these processes (Linux /proc)
  let s = 0; for (const p of pids) { try { const f = fs.readFileSync(`/proc/${p}/stat`, "utf8").split(") ")[1].split(" "); s += (+f[11] + +f[12]) / 100; } catch {} } return s;
}
function treeOf(pid) { const out = [pid]; for (let i = 0; i < out.length; i++) { try { for (const c of fs.readFileSync(`/proc/${out[i]}/task/${out[i]}/children`, "utf8").trim().split(/\s+/).filter(Boolean)) out.push(+c); } catch {} } return out; }

(async () => {
  const OWNER = "c00000000000000000000001", CTRL = "c00000000000000000000002";
  harness.userStore.push({ _id: OWNER, name: "Owner", email: "o@example.com" }, { _id: CTRL, name: "Ctrl", email: "c@example.com" });
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: LOG, CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1" } });
  await app.context().addInitScript(HOOK);
  const w = await app.firstWindow(); await w.waitForLoadState("load");
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Owner"); }, token(OWNER));
  await w.goto("http://localhost:3000/create.html"); await w.fill("#meetingName", "Lat"); await sleep(2500);
  await w.click("#createSubmit"); await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1400, height: 900 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--window-position=1100,500"] });
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Ctrl"); } }, [token(CTRL)]);
  await ctx.addInitScript(HOOK);
  const c = await ctx.newPage();
  await c.goto("http://localhost:3000/join.html"); await c.fill("#joinCode", code); await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  await waitFor(() => w.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 30000, 400);
  // the changing clock on the owner's screen (top left)
  const clockB = await chromium.launch({ executablePath: CHROME, headless: false, args: ["--no-sandbox", "--window-position=0,0", "--window-size=1320,240"] });
  const cl = await clockB.newPage(); await cl.setContent(CLOCK);
  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  await w.click('#accessCard [data-action="accept"]');
  await waitFor(() => c.evaluate(() => { const v = document.getElementById("rdVideo"); return v.videoWidth > 0 && document.getElementById("remoteDesktopCard").dataset.state === "ready"; }), 25000, 300);
  // experiments (EXP=jb0,fps30,...) applied before measuring
  const EXP = String(process.env.EXP || "");
  if (EXP.includes("jb0")) console.log("EXP jb0", await c.evaluate(() => { const out = []; for (const pc of window.__pcs || []) for (const r of pc.getReceivers()) if (r.track && r.track.kind === "video") { try { r.jitterBufferTarget = 0; } catch (e) { out.push("jbt:" + e.message); } try { r.playoutDelayHint = 0; } catch (e) { out.push("pdh:" + e.message); } out.push(r.jitterBufferTarget + "/" + r.playoutDelayHint); } return out.join(","); }));
  if (EXP.includes("fps30")) await w.evaluate(async () => { for (const pc of window.__pcs || []) for (const s of pc.getSenders()) if (s.track && s.track.kind === "video" && /screen|desktop|:/.test(s.track.label)) { const p = s.getParameters(); if (p.encodings && p.encodings[0]) { p.encodings[0].maxFramerate = 30; await s.setParameters(p); } } });
  await sleep(3000);
  // controller: decode the clock from every received frame
  await c.evaluate(() => {
    const v = document.getElementById("rdVideo"); const cv = document.createElement("canvas"); const g = cv.getContext("2d", { willReadFrequently: true });
    window.__lat = []; let bar = null;
    const step = (now, meta) => {
      const W = v.videoWidth, H = v.videoHeight; cv.width = W; cv.height = Math.min(H, 400); g.drawImage(v, 0, 0, W, H, 0, 0, W, H);
      const px = (x, y) => g.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      if (!bar) {                                  // find the red bar once (top-left area of the owner's screen)
        for (let y = 0; y < 300 && !bar; y += 2) for (let x = 0; x < 200 && !bar; x += 2) { const d = px(x, y); if (d[0] > 200 && d[1] < 60 && d[2] < 60) bar = { x, y }; }
        if (!bar) { v.requestVideoFrameCallback(step); return; }
        const s0 = bar; let x1 = s0.x; while (x1 < W) { const d = px(x1 + 1, s0.y + 2); if (!(d[0] > 200 && d[1] < 60)) break; x1++; }
        bar.scale = (x1 - s0.x + 1) / 1300;
      }
      let t = 0;
      for (let i = 0; i < 24; i++) { const d = px(bar.x + (4 + i * 54 + 25) * bar.scale, bar.y + (80 - 0) * bar.scale); t = t * 2 + (d[0] > 128 ? 1 : 0); }
      const now2 = Date.now() % 16777216; let lat = now2 - t; if (lat < -1000) lat += 16777216;
      if (lat >= 0 && lat < 5000) window.__lat.push({ lat, at: performance.now() });
      v.requestVideoFrameCallback(step);
    };
    v.requestVideoFrameCallback(step);
  });
  // pointer delay + CPU while measuring
  const box = await c.evaluate(() => { const v = document.getElementById("rdVideo"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); return { x: r.left + (r.width - v.videoWidth * s) / 2, y: r.top + (r.height - v.videoHeight * s) / 2, w: v.videoWidth * s, h: v.videoHeight * s }; });
  const pids = treeOf(app.process().pid);
  const cpu0 = cpuOf(pids), wall0 = Date.now();
  fs.writeFileSync(LOG, "");
  const ptr = [];
  for (let i = 0; i < 60; i++) {
    const x = box.x + box.w * (0.3 + 0.4 * (i % 20) / 20), y = box.y + box.h * 0.6;
    const t0 = Date.now(); await c.mouse.move(x, y);
    const n = await waitFor(() => fs.readFileSync(LOG, "utf8").split("\n").filter(l => l.startsWith("M ")).length > i ? Date.now() : 0, 2000, 2);
    if (n) ptr.push(n - t0);
    await sleep(100);
  }
  await sleep(4000);
  const cpuPct = Math.round(100 * (cpuOf(pids) - cpu0) / ((Date.now() - wall0) / 1000));
  const lats = (await c.evaluate(() => window.__lat.map(x => x.lat))).slice(30).sort((a, b) => a - b);
  const q = (arr, p) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(p * arr.length))] : null;
  const ptrS = ptr.sort((a, b) => a - b);
  const vin = await c.evaluate(async () => { const o = []; for (const pc of window.__pcs || []) { const r = await pc.getStats(); r.forEach(x => { if (x.type === "inbound-rtp" && x.kind === "video" && x.framesDecoded > 50) o.push({ fps: x.framesPerSecond, w: x.frameWidth, jbMs: Math.round(1000 * x.jitterBufferDelay / Math.max(1, x.jitterBufferEmittedCount)), decMs: Math.round(1000 * x.totalDecodeTime / Math.max(1, x.framesDecoded) * 10) / 10, codec: x.codecId }); }); } return o; });
  const vout = await w.evaluate(async () => { const o = []; for (const pc of window.__pcs || []) { const r = await pc.getStats(); r.forEach(x => { if (x.type === "outbound-rtp" && x.kind === "video" && x.framesEncoded > 50) o.push({ fps: x.framesPerSecond, w: x.frameWidth, encMs: Math.round(1000 * x.totalEncodeTime / Math.max(1, x.framesEncoded) * 10) / 10, lim: x.qualityLimitationReason, pkt: Math.round(1000 * (x.totalPacketSendDelay || 0) / Math.max(1, x.packetsSent) * 10) / 10 }); }); } return o; });
  console.log(JSON.stringify({ label: process.env.LABEL || "", pictureDelayMs: { frames: lats.length, median: q(lats, 0.5), p95: q(lats, 0.95) }, pointerToOwnerMs: { median: q(ptrS, 0.5), p95: q(ptrS, 0.95) }, ownerAppCpuPercent: cpuPct, videoIn: vin, videoOut: vout }));
  await clockB.close(); await app.close(); await ctx.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(2); });
