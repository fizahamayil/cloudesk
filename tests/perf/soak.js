// LONG-RUN SOAK: one real meeting (2 Chromium browsers, camera + mic ON) + the Super Admin console open + SIM_USERS
// simulated participants in other meetings, for SOAK_MIN minutes. Every 30 s it records memory (PSS) + CPU of the
// server and each browser, whether the real meeting is still connected, whether video frames still arrive on both
// sides, and the server's request errors. Used to look for memory leaks, CPU growth and dropped calls.
// Usage: SOAK_MIN=60 SIM_USERS=100 node soak.js   (needs CHROME_PATH and xvfb-run)
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), { fork } = require("child_process");
const { chromium } = require(path.join(__dirname, "..", "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../../backend/node_modules/jsonwebtoken"));
const { sample, processes, machine } = require("./lib");
const MIN = Number(process.env.SOAK_MIN || 30), SIM = Number(process.env.SIM_USERS || 100), PORT = 3000, BASE = "http://localhost:3000";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = i => "a" + String(i).padStart(23, "0");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cx-soak-"));
function req(method, p, body, headers = {}) { return new Promise(res => { const d = body ? Buffer.from(JSON.stringify(body)) : null; const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { ...(d ? { "Content-Type": "application/json", "Content-Length": d.length } : {}), ...headers } }, x => { let t = ""; x.on("data", c => t += c); x.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} res({ status: x.statusCode, body: j }); }); }); r.on("error", () => res({ status: 0, body: {} })); r.setTimeout(15000, () => r.destroy()); r.end(d || undefined); }); }
const spy = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
let errors = 0, requests = 0;
(async () => {
  const srv = fork(path.join(__dirname, "server-proc.js"), [], { env: { ...process.env, PORT: String(PORT), PERF_USERS: String(SIM + 10), PERF_ROOMS: String(SIM / 2 + 10) }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await new Promise(r => srv.on("message", m => m.ready && r()));
  console.log("MACHINE " + JSON.stringify(machine()));
  await req("POST", "/api/admin/setup", { username: "perf.admin", password: "Perf#Admin-Pass1" });
  const A = (await req("POST", "/api/admin/login", { username: "perf.admin", password: "Perf#Admin-Pass1" })).body.token;
  // simulated participants (signaling poll 400 ms, state 2 s, heartbeats) in meetings PERF0005...
  const sims = [];
  for (let i = 10; i < 10 + SIM; i++) {
    const code = "PERF" + String(5 + Math.floor((i - 10) / 2)).padStart(4, "0"), pid = "sim-" + i, h = { Authorization: "Bearer " + jwt.sign({ id: uid(i) }, "test-secret"), "X-Forwarded-For": "10.9." + (i >> 8) + "." + (i & 255) };
    const s = await req("POST", "/api/meetings/start", { roomCode: code }, h);
    await req("POST", "/api/signal/" + code, { type: "peer-join", sender: pid, data: { name: "Sim " + i, participantId: pid, role: i % 2 ? "guest" : "host" } }, h);
    let cur = 0;
    sims.push(setInterval(async () => { requests++; const r = await req("GET", `/api/signal/${code}?after=${cur}&me=${pid}`, null, h); if (r.status !== 200) errors++; for (const m of r.body.messages || []) cur = Math.max(cur, m.id); }, 400));
    sims.push(setInterval(async () => { requests++; const r = await req("GET", `/api/monitor/${code}/state?me=${pid}&cam=1&mic=1&screen=0`, null, h); if (r.status !== 200) errors++; }, 2000));
    sims.push(setInterval(async () => { requests++; const r = await req("POST", "/api/meetings/heartbeat", { sessionId: s.body.sessionId }, h); if (r.status !== 200) errors++; }, 10000));
  }
  const launch = async (label, init) => {
    const dir = path.join(TMP, label);
    const ctx = await chromium.launchPersistentContext(dir, { headless: false, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 800 }, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
    await ctx.addInitScript(spy); await ctx.addInitScript(init.fn, init.arg);
    return { label, dir, ctx, page: ctx.pages()[0] || await ctx.newPage() };
  };
  const part = (i, role) => ({ fn: ([t, r]) => { if (location.port !== "3000") return; sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Soak " + r); sessionStorage.setItem("clouddesk-room-code", "PERF0001"); sessionStorage.setItem("clouddesk-room-role", r); sessionStorage.setItem("clouddesk-room-browser-control", "0"); }, arg: [jwt.sign({ id: uid(i) }, "test-secret"), role] });
  const host = await launch("host", part(2, "host")), guest = await launch("guest", part(3, "guest"));
  const adm = await launch("admin", { fn: t => { if (location.port === "3000") sessionStorage.setItem("clouddesk-admin-token", t); }, arg: A });
  const pageErrors = [];
  for (const b of [host, guest, adm]) b.page.on("pageerror", e => pageErrors.push(b.label + ": " + e.message));
  await host.page.goto(BASE + "/meeting.html"); await guest.page.goto(BASE + "/meeting.html");
  for (const b of [host, guest]) { await b.page.waitForSelector('[data-action="cam"]'); await b.page.click('[data-action="cam"]'); await b.page.click('[data-action="mic"]'); }
  await adm.page.goto(BASE + "/admin#monitoring");
  await sleep(15000);
  const frames = b => b.page.evaluate(() => { const v = document.getElementById("remoteVideo"); const q = v && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null; return { frames: q ? q.totalVideoFrames : 0, connected: (window.__pcs || []).some(pc => pc.connectionState === "connected"), heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }; }).catch(() => ({ frames: 0, connected: false }));
  const t0 = Date.now(); let lastH = await frames(host), lastG = await frames(guest), drops = 0;
  while (Date.now() - t0 < MIN * 60000) {
    const list = processes();
    const tree = dir => { const roots = list.filter(p => p.args.includes("--user-data-dir=" + dir)).map(p => p.pid); const kids = new Map(); for (const p of list) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p.pid); } const s = new Set(); const st = [...roots]; while (st.length) { const x = st.pop(); if (s.has(x)) continue; s.add(x); for (const c of kids.get(x) || []) st.push(c); } return s; };
    const sets = { host: tree(host.dir), guest: tree(guest.dir), admin: tree(adm.dir) };
    const res = await sample({ server: p => p.pid === srv.pid, host: p => sets.host.has(p.pid), guest: p => sets.guest.has(p.pid), admin: p => sets.admin.has(p.pid) }, 20);
    const fh = await frames(host), fg = await frames(guest);
    const ok = fh.connected && fg.connected && fh.frames > lastH.frames && fg.frames > lastG.frames;
    if (!ok) drops++;
    console.log("SOAK " + JSON.stringify({ minute: +((Date.now() - t0) / 60000).toFixed(1), server: res.server, host: res.host, guest: res.guest, admin: res.admin, meetingOk: ok, hostHeapMB: fh.heap, guestHeapMB: fg.heap, simRequests: requests, simErrors: errors, freeMB: Math.round(os.freemem() / 1048576) }));
    lastH = fh; lastG = fg;
    await sleep(10000);
  }
  console.log("SOAK-END " + JSON.stringify({ minutes: MIN, checksWithMeetingProblem: drops, simRequests: requests, simErrors: errors, pageErrors }));
  sims.forEach(clearInterval);
  for (const b of [host, guest, adm]) await b.ctx.close().catch(() => {});
  srv.kill(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
