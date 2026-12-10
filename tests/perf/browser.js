// REAL-BROWSER SCENARIOS - each participant / the admin is its own Chromium (like separate computers), fake camera +
// microphone (640x480, what CloudX asks for: video:true), the real backend in a separate process.
// Measures per scenario for MEASURE_S seconds: PSS memory + CPU of the server and of every browser (whole process tree),
// per Chrome process type, and WebRTC traffic from getStats (bytes sent / received per second, audio / video).
// Usage: node browser.js [scenario,scenario,...]   (needs CHROME_PATH and a screen: xvfb-run)
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), { fork } = require("child_process");
const { chromium } = require(path.join(__dirname, "..", "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../../backend/node_modules/jsonwebtoken"));
const { sample, processes, machine } = require("./lib");
const CHROME = process.env.CHROME_PATH, PORT = 3000, BASE = "http://localhost:" + PORT;
const MEASURE_S = Number(process.env.MEASURE_S || 30);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = i => "a" + String(i).padStart(23, "0");
async function waitFor(fn, t = 20000) { const end = Date.now() + t; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(250); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cx-perf-"));
let srv, browsers = [];

function post(p, body, headers = {}) { return new Promise(res => { const d = Buffer.from(JSON.stringify(body)); const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length, ...headers } }, x => { let t = ""; x.on("data", c => t += c); x.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} res(j); }); }); r.end(d); }); }
const spy = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };

async function launch(label, init, extraArgs = []) {
  const dir = path.join(TMP, label + "-" + Date.now());
  const ctx = await chromium.launchPersistentContext(dir, { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 800 }, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--auto-select-desktop-capture-source=Entire screen", ...extraArgs] });
  await ctx.addInitScript(spy);
  if (init) await ctx.addInitScript(init.fn, init.arg);
  const page = ctx.pages()[0] || await ctx.newPage();
  const b = { label, dir, ctx, page };
  browsers.push(b);
  return b;
}
const participant = (i, code, role) => ({ fn: ([t, n, c, r]) => { if (location.port !== "3000") return; sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); if (c) { sessionStorage.setItem("clouddesk-room-code", c); sessionStorage.setItem("clouddesk-room-role", r); sessionStorage.setItem("clouddesk-room-browser-control", "0"); } }, arg: [jwt.sign({ id: uid(i) }, "test-secret"), "Perf User " + i, code, role] });
async function meeting(code, a, b, { cam = true, mic = true } = {}) {
  const h = await launch("host-" + code, participant(a, code, "host")), g = await launch("guest-" + code, participant(b, code, "guest"));
  await h.page.goto(BASE + "/meeting.html"); await g.page.goto(BASE + "/meeting.html");
  for (const p of [h.page, g.page]) { await p.waitForSelector('[data-action="cam"]'); if (cam) await p.click('[data-action="cam"]'); if (mic) await p.click('[data-action="mic"]'); }
  await waitFor(() => g.page.evaluate(() => (window.__pcs || []).some(pc => pc.connectionState === "connected")), 30000);
  return { h, g };
}
async function admin() {
  const t = (await post("/api/admin/login", { username: "perf.admin", password: "Perf#Admin-Pass1" })).token;
  const a = await launch("admin", { fn: tk => { if (location.port === "3000") sessionStorage.setItem("clouddesk-admin-token", tk); }, arg: t });
  await a.page.goto(BASE + "/admin#overview");
  await a.page.waitForSelector("#adminApp:not([hidden])", { timeout: 15000 });
  return a;
}
async function liveView(a, code, people) {
  await a.page.evaluate(() => window.__cdAdminConsole.show("monitoring"));
  await a.page.waitForSelector(`[data-mon-request="${code}"]`, { timeout: 15000 });
  await a.page.click(`[data-mon-request="${code}"]`);
  for (const p of people) { await p.page.waitForSelector("#monAllow:visible", { timeout: 10000 }); await p.page.click("#monAllow"); }
  const ok = await waitFor(async () => (await a.page.evaluate(() => [...document.querySelectorAll(".mon-tile video")].filter(v => v.videoWidth > 0).length)) >= people.length, 30000);
  console.log("LIVEVIEW " + JSON.stringify({ code, connected: !!ok, view: (await a.page.innerText("#monViews").catch(() => "")).slice(0, 200) }));
  await sleep(3000);
}
async function record(m) {
  await m.h.page.click("#recBtn"); await m.g.page.waitForSelector("#recAllow:visible", { timeout: 10000 }); await m.g.page.click("#recAllow");
  const ok = await waitFor(() => m.h.page.evaluate(() => !!(window.__cdPrivacy && window.__cdPrivacy.state.rec)), 15000);
  console.log("RECORDING-START " + JSON.stringify({ started: !!ok, bar: await m.h.page.isVisible("#recBar"), hostState: await m.h.page.evaluate(() => window.__cdPrivacy.state.recording), guestState: await m.g.page.evaluate(() => window.__cdPrivacy.state.recording), toasts: await m.h.page.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent)) }));
  await sleep(4000);
}

// WebRTC bytes from getStats, per second over `secs`
async function rtcRate(b, secs) {
  const snap = () => b.page.evaluate(async () => {
    const out = { sentAudio: 0, sentVideo: 0, recvAudio: 0, recvVideo: 0, pcs: 0 };
    for (const pc of window.__pcs || []) {
      if (pc.connectionState === "closed") continue; out.pcs++;
      const st = await pc.getStats();
      st.forEach(r => { if (r.type === "outbound-rtp") out[r.kind === "audio" ? "sentAudio" : "sentVideo"] += r.bytesSent || 0; if (r.type === "inbound-rtp") out[r.kind === "audio" ? "recvAudio" : "recvVideo"] += r.bytesReceived || 0; });
    }
    return out;
  }).catch(() => null);
  const a = await snap(); await sleep(secs * 1000); const z = await snap();
  if (!a || !z) return null;
  const k = x => +((x * 8) / secs / 1000).toFixed(1);   // kbit/s
  return { upKbps: k(z.sentAudio + z.sentVideo - a.sentAudio - a.sentVideo), downKbps: k(z.recvAudio + z.recvVideo - a.recvAudio - a.recvVideo), upAudio: k(z.sentAudio - a.sentAudio), upVideo: k(z.sentVideo - a.sentVideo), downAudio: k(z.recvAudio - a.recvAudio), downVideo: k(z.recvVideo - a.recvVideo), connections: z.pcs };
}
function descendants(rootPids, list) {
  const kids = new Map(); for (const p of list) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p.pid); }
  const out = new Set(); const st = [...rootPids]; while (st.length) { const x = st.pop(); if (out.has(x)) continue; out.add(x); for (const c of kids.get(x) || []) st.push(c); }
  return out;
}
async function measure(name, notes = "", rtcPages = []) {
  const list = processes();
  const groups = { server: p => p.pid === srv.pid };
  for (const b of browsers) {
    const roots = list.filter(p => p.args.includes("--user-data-dir=" + b.dir)).map(p => p.pid);
    const set = descendants(roots, list);
    groups[b.label] = p => set.has(p.pid) || p.args.includes("--user-data-dir=" + b.dir);
  }
  const [res, ...rates] = await Promise.all([sample(groups, MEASURE_S, { detail: true }), ...rtcPages.map(b => rtcRate(b, Math.min(20, MEASURE_S - 2)))]);
  const free = Math.round(os.freemem() / 1048576), load = os.loadavg()[0];
  const clientMem = Object.entries(res).filter(([k]) => k !== "server" && k !== "_perProcessType").reduce((n, [, v]) => n + v.memAvgMB, 0);
  const clientCpu = Object.entries(res).filter(([k]) => k !== "server" && k !== "_perProcessType").reduce((n, [, v]) => n + v.cpuAvg, 0);
  const rtc = {}; rtcPages.forEach((b, i) => { rtc[b.label] = rates[i]; });
  console.log("SCENARIO " + JSON.stringify({ name, notes, seconds: MEASURE_S, server: res.server, browsers: Object.fromEntries(Object.entries(res).filter(([k]) => k !== "server" && k !== "_perProcessType")), totals: { clientMemMB: Math.round(clientMem), clientCpuAvg: +clientCpu.toFixed(1), allMemMB: Math.round(clientMem + res.server.memAvgMB), systemFreeMB: free, load1: +load.toFixed(2) }, perProcessType: res._perProcessType, rtc }));
}
// Pages that simply close stay "in the meeting" on the server for up to 20 s (ACTIVE_MS in server.js) - found by this
// audit: they would be asked for consent too. So the next scenario waits 25 s.
async function closeAll() { for (const b of browsers) await b.ctx.close().catch(() => {}); browsers = []; await sleep(25000); }
async function recBytes() { const dir = path.join(os.tmpdir(), "clouddesk-test-recordings-" + srv.pid); let n = 0, files = 0; try { for (const f of fs.readdirSync(dir)) { n += fs.statSync(path.join(dir, f)).size; files++; } } catch {} return { files, bytes: n }; }

const SCEN = {
  async "1-user-dashboard"() { const b = await launch("user", participant(10)); await b.page.goto(BASE + "/dashboard.html"); await sleep(6000); await measure("One user logged in (dashboard open)"); },
  async "2-meeting-no-media"() { await meeting("PERF0001", 2, 3, { cam: false, mic: false }); await sleep(5000); await measure("Two users in one meeting, camera + mic OFF", "", [browsers[0]]); },
  async "3-meeting-cam-mic"() { await meeting("PERF0001", 2, 3); await sleep(6000); await measure("Two users, camera + microphone ON", "", [browsers[0], browsers[1]]); },
  async "4-screen-share"() { const m = await meeting("PERF0001", 2, 3); await m.h.page.click('[data-action="share"]'); await sleep(7000); await measure("Two users, camera + mic ON + host shares the screen", "fake 'Entire screen' of the Xvfb display", [m.h, m.g]); },
  async "5-admin-dashboard"() { const m = await meeting("PERF0001", 2, 3); await admin(); await sleep(6000); await measure("Meeting (cam+mic) + Super Admin dashboard open", "", [m.h]); },
  async "6-live-monitoring"() { const m = await meeting("PERF0001", 2, 3); const a = await admin(); await liveView(a, "PERF0001", [m.h, m.g]); await measure("Meeting (cam+mic) + Super Admin live view of both cameras", "", [m.h, m.g, a]); },
  async "7-recording"() { const m = await meeting("PERF0001", 2, 3); await record(m); const r0 = await recBytes(), t0 = Date.now(); await measure("Meeting (cam+mic) + recording", "", [m.h]); const r1 = await recBytes(); console.log("RECORDING " + JSON.stringify({ name: "7-recording", bytesUploaded: r1.bytes - r0.bytes, seconds: (Date.now() - t0) / 1000, kbps: +((r1.bytes - r0.bytes) * 8 / ((Date.now() - t0) / 1000) / 1000).toFixed(1) })); },
  async "8-all-features"() { const m = await meeting("PERF0001", 2, 3); await m.h.page.click('[data-action="share"]'); const a = await admin(); await liveView(a, "PERF0001", [m.h, m.g]); await record(m); await measure("ALL: cam+mic + screen share + live view + recording + admin", "", [m.h, m.g, a]); },
  async "9-two-meetings-admin"() { const m1 = await meeting("PERF0001", 2, 3), m2 = await meeting("PERF0002", 4, 5); const a = await admin(); await liveView(a, "PERF0001", [m1.h, m1.g]); await liveView(a, "PERF0002", [m2.h, m2.g]); await measure("2 meetings (4 people, cam+mic) + admin watching both", "", [m1.h, a]); },
  async "10-three-meetings"() { const ms = []; for (let k = 0; k < 3; k++) ms.push(await meeting("PERF000" + (k + 1), 2 + 2 * k, 3 + 2 * k)); await measure("3 meetings at once (6 browsers, cam+mic)", "capacity of THIS 2-core test machine for real browsers", [ms[0].h]); },
  async "11-two-recordings"() { const m1 = await meeting("PERF0001", 2, 3), m2 = await meeting("PERF0002", 4, 5); await record(m1); await record(m2); const r0 = await recBytes(), t0 = Date.now(); await measure("2 meetings, each recording at the same time", "", [m1.h]); const r = await recBytes(); console.log("RECORDING " + JSON.stringify({ name: "11-two-recordings", files: r.files, bytesUploaded: r.bytes - r0.bytes, kbpsTotal: +((r.bytes - r0.bytes) * 8 / ((Date.now() - t0) / 1000) / 1000).toFixed(1) })); }
};

(async () => {
  srv = fork(path.join(__dirname, "server-proc.js"), [], { env: { ...process.env, PORT: String(PORT), PERF_USERS: "40", PERF_ROOMS: "20" }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await new Promise(r => srv.on("message", m => m.ready && r()));
  await post("/api/admin/setup", { username: "perf.admin", password: "Perf#Admin-Pass1", name: "Perf Admin" });
  console.log("MACHINE " + JSON.stringify(machine()));
  const want = (process.argv[2] || Object.keys(SCEN).join(",")).split(",");
  for (const name of want) {
    try { await SCEN[name](); } catch (e) { console.log("SCENARIO-FAILED " + JSON.stringify({ name, error: String(e.message).slice(0, 300) })); }
    await closeAll();
  }
  srv.kill(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
