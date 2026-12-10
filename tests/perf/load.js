// SERVER LOAD TEST - many simulated meeting participants against the REAL backend (separate process).
// Each simulated participant sends exactly what a meeting page sends to the server (js/app.js, js/meeting-privacy.js):
//   join (meetings/start + peer-join + presence), signaling poll every 400 ms, monitoring/recording state poll every 2 s,
//   meeting heartbeat every 10 s, presence heartbeat every 25 s, one offer/answer + 10 ICE messages per pair, a chat
//   message every 60 s. Video/sound are NOT simulated: they go browser-to-browser (WebRTC) and never touch the server.
// Every participant has its own IP (X-Forwarded-For, trusted only from this computer) like real users on their own
// internet connection, so the per-IP limits behave as in real use.
// Usage: node load.js [steps]   e.g. node load.js 2,5,10,20,30,50,100,200,300,500
//   MODE=dashboard  users only have the dashboard open (stats every 3 s + presence), each with PERF_HISTORY past meetings
//   ADMIN=1         plus one Super Admin console polling (live meetings 3 s, overview 8 s, users 8 s)
const path = require("path"), http = require("http"), { fork } = require("child_process");
const jwt = require(path.resolve(__dirname, "../../backend/node_modules/jsonwebtoken"));
const { sample, machine } = require("./lib");
const STEPS = (process.argv[2] || "2,5,10,20,30,50,100,200,300,500").split(",").map(Number);
const MEASURE_S = Number(process.env.MEASURE_S || 40), PORT = Number(process.env.PORT || 3300);
const MAXU = Math.max(...STEPS);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = i => "a" + String(i).padStart(23, "0");

const sockets = new Set();
const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });   // like a browser: a few connections per user
const agents = [];
function agentFor(i) { if (!agents[i]) { agents[i] = new http.Agent({ keepAlive: true, maxSockets: 6 }); const orig = agents[i].createConnection.bind(agents[i]); agents[i].createConnection = (o, cb) => { const s = orig(o, cb); sockets.add(s); return s; }; } return agents[i]; }
const stats = { lat: {}, err: {}, n: 0, codes: {} };
const closedBytes = { r: 0, w: 0 };
function rec(type, ms, ok, code) { (stats.lat[type] = stats.lat[type] || []).push(ms); if (!ok) { stats.err[type] = (stats.err[type] || 0) + 1; const k = type + ":" + (code || "network/timeout"); stats.codes[k] = (stats.codes[k] || 0) + 1; } stats.n++; }
function call(i, method, p, body, type) {
  return new Promise(resolve => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const t0 = process.hrtime.bigint();
    const u = typeof i === "object" ? i : U[i];
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, agent: agentFor(typeof i === "object" ? 999999 : i), headers: { Authorization: "Bearer " + u.token, ...(u.ip ? { "X-Forwarded-For": u.ip } : {}), "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", ...(data ? { "Content-Type": "application/json", "Content-Length": data.length } : {}) } }, res => {
      const parts = []; res.on("data", c => parts.push(c));
      res.on("end", () => { const ms = Number(process.hrtime.bigint() - t0) / 1e6; rec(type, ms, res.statusCode < 400, res.statusCode); let j = {}; try { j = JSON.parse(Buffer.concat(parts)); } catch {} resolve({ status: res.statusCode, body: j }); });
    });
    r.on("error", () => { rec(type, Number(process.hrtime.bigint() - t0) / 1e6, false); resolve({ status: 0, body: {} }); });
    r.setTimeout(15000, () => r.destroy());
    r.end(data || undefined);
  });
}
const U = [];
function user(i) {
  const code = "PERF" + String(Math.floor(i / 2)).padStart(4, "0");
  return { i, code, pid: "perf-" + i, peer: "perf-" + (i % 2 ? i - 1 : i + 1), token: jwt.sign({ id: uid(i) }, "test-secret"), ip: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, cursor: 0, timers: [], sessionId: "", connId: "" };
}
async function dashboard(u) {
  const i = u.i;
  const p = await call(i, "POST", "/api/presence/heartbeat", { page: "dashboard.html", client: "browser" }, "presence.heartbeat");
  u.connId = p.body.connId || "";
  setTimeout(() => u.timers.push(setInterval(() => call(i, "GET", "/api/meetings/stats", null, "dashboard.stats"), 3000)), Math.random() * 3000);
  u.timers.push(setInterval(() => call(i, "POST", "/api/presence/heartbeat", { connId: u.connId, page: "dashboard.html", client: "browser" }, "presence.heartbeat"), 25000));
}
async function join(u) {
  if (process.env.MODE === "dashboard") return dashboard(u);
  const i = u.i;
  const s = await call(i, "POST", "/api/meetings/start", { roomCode: u.code }, "meetings.start");
  u.sessionId = s.body.sessionId || "";
  await call(i, "POST", "/api/signal/" + u.code, { type: "peer-join", sender: u.pid, data: { name: "Perf User " + i, participantId: u.pid, role: i % 2 ? "guest" : "host", mic: true } }, "signal.post");
  const p = await call(i, "POST", "/api/presence/heartbeat", { page: "meeting.html", meetingCode: u.code, client: "browser" }, "presence.heartbeat");
  u.connId = p.body.connId || "";
  if (i % 2) {   // the pair's WebRTC set-up: offer, answer and ICE candidates pass through the server once
    await call(i - 1, "POST", "/api/signal/" + u.code, { type: "offer", sender: U[i - 1].pid, data: { to: u.pid, sdp: "v=0 " + "x".repeat(4500) } }, "signal.post");
    await call(i, "POST", "/api/signal/" + u.code, { type: "answer", sender: u.pid, data: { to: U[i - 1].pid, sdp: "v=0 " + "x".repeat(4000) } }, "signal.post");
    for (let k = 0; k < 10; k++) await call(i - k % 2, "POST", "/api/signal/" + u.code, { type: "ice", sender: k % 2 ? U[i - 1].pid : u.pid, data: { to: k % 2 ? u.pid : U[i - 1].pid, candidate: { candidate: "candidate:" + k + " 1 udp 2122260223 192.168.1." + k + " 5" + k + "000 typ host", sdpMid: "0", sdpMLineIndex: 0 } } }, "signal.post");
  }
  const jitter = () => Math.random() * 400;
  setTimeout(() => u.timers.push(setInterval(async () => { if (u.busy) return; u.busy = true; const r = await call(i, "GET", `/api/signal/${u.code}?after=${u.cursor}&me=${u.pid}`, null, "signal.poll"); for (const m of r.body.messages || []) u.cursor = Math.max(u.cursor, m.id); u.busy = false; }, 400)), jitter());
  setTimeout(() => u.timers.push(setInterval(() => call(i, "GET", `/api/monitor/${u.code}/state?me=${u.pid}&after=0&cam=1&mic=1&screen=0`, null, "monitor.state"), 2000)), jitter() * 5);
  u.timers.push(setInterval(() => call(i, "POST", "/api/meetings/heartbeat", { sessionId: u.sessionId }, "meetings.heartbeat"), 10000));
  u.timers.push(setInterval(() => call(i, "POST", "/api/presence/heartbeat", { connId: u.connId, page: "meeting.html", meetingCode: u.code, client: "browser" }, "presence.heartbeat"), 25000));
  u.timers.push(setInterval(() => call(i, "POST", "/api/signal/" + u.code, { type: "chat", sender: u.pid, data: { message: "hello from " + i } }, "signal.post"), 60000 + jitter() * 20));
}
async function leave(u) {
  u.timers.forEach(clearInterval); u.timers = [];
  await call(u.i, "POST", "/api/signal/" + u.code, { type: "call-ended", sender: u.pid, data: { role: u.i % 2 ? "guest" : "host" } }, "signal.post");
  await call(u.i, "POST", "/api/meetings/end", { sessionId: u.sessionId }, "meetings.end");
  await call(u.i, "POST", "/api/presence/bye", { connId: u.connId, reason: "closed" }, "presence.bye");
}
const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };
function bytes() { let r = closedBytes.r, w = closedBytes.w; for (const s of sockets) { r += s.bytesRead || 0; w += s.bytesWritten || 0; if (s.destroyed) { closedBytes.r += s.bytesRead || 0; closedBytes.w += s.bytesWritten || 0; sockets.delete(s); } } return { r, w }; }

(async () => {
  // refuse to run when something else already answers on the port (an old test server would be measured by mistake)
  const busy = await new Promise(r => { const s = require("net").connect(PORT, "127.0.0.1"); s.on("connect", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); });
  if (busy) { console.error("Port " + PORT + " is already in use - stop the other server first."); process.exit(2); }
  const srv = fork(path.join(__dirname, "server-proc.js"), [], { env: { ...process.env, PORT: String(PORT), PERF_USERS: String(MAXU + 2), PERF_ROOMS: String(Math.ceil(MAXU / 2) + 2) }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await new Promise(r => srv.on("message", m => m.ready && r()));
  if (process.env.ADMIN === "1") {
    const ad = { token: "", ip: null };   // the admin account can only be created on the server computer itself (no proxy header)
    const setup = await call(ad, "POST", "/api/admin/setup", { username: "perf.admin", password: "Perf#Admin-Pass1" }, "admin.setup");
    const AT = setup.body.token;
    const acall = (p, type) => new Promise(resolve => { const t0 = process.hrtime.bigint(); http.get({ host: "127.0.0.1", port: PORT, path: p, agent: agentFor(999999), headers: { "X-Admin-Token": AT } }, res => { res.resume(); res.on("end", () => { rec(type, Number(process.hrtime.bigint() - t0) / 1e6, res.statusCode < 400); resolve(); }); }).on("error", () => { rec(type, 0, false); resolve(); }); });
    setInterval(() => acall("/api/admin/monitor/meetings", "admin.meetings"), 3000);
    setInterval(() => acall("/api/admin/overview", "admin.overview"), 8000);
    setInterval(() => acall("/api/admin/users", "admin.users"), 8000);
  }
  const dbsize = () => new Promise(r => { srv.once("message", m => r(m.dbsize)); srv.send("dbsize"); });
  console.log("MACHINE " + JSON.stringify(machine()));
  const groups = { server: p => p.pid === srv.pid, loadClient: p => p.pid === process.pid };
  const idle = await sample(groups, 15);
  console.log("STEP " + JSON.stringify({ users: 0, meetings: 0, server: idle.server, loadClient: idle.loadClient }));
  for (const n of STEPS) {
    while (U.length < n) { const u = user(U.length); U.push(u); }
    const joining = U.filter(u => !u.joined);
    for (let k = 0; k < joining.length; k += 20) { await Promise.all(joining.slice(k, k + 20).map(u => { u.joined = true; return join(u); })); }
    await sleep(8000);
    stats.lat = {}; stats.err = {}; stats.n = 0; stats.codes = {};
    const b0 = bytes(), t0 = Date.now();
    const res = await sample(groups, MEASURE_S);
    const b1 = bytes(), secs = (Date.now() - t0) / 1000;
    const lat = {}; let errs = 0, total = 0;
    for (const [k, a] of Object.entries(stats.lat)) { lat[k] = { n: a.length, p50: +pct(a, 50).toFixed(1), p95: +pct(a, 95).toFixed(1), p99: +pct(a, 99).toFixed(1), max: +Math.max(...a).toFixed(1), errors: stats.err[k] || 0 }; errs += stats.err[k] || 0; total += a.length; }
    console.log("STEP " + JSON.stringify({ users: n, meetings: n / 2, server: res.server, loadClient: res.loadClient, reqPerSec: +(total / secs).toFixed(1), errors: errs, errorRate: +(errs / (total || 1) * 100).toFixed(2), errorCodes: stats.codes, serverInKBps: +((b1.w - b0.w) / secs / 1024).toFixed(1), serverOutKBps: +((b1.r - b0.r) / secs / 1024).toFixed(1), latency: lat, db: await dbsize() }));
  }
  // everyone leaves: does the server give the memory back?
  await Promise.all(U.map(leave));
  await sleep(70000);
  const after = await sample(groups, 15);
  console.log("AFTER " + JSON.stringify({ users: 0, note: "70 s after all left", server: after.server, db: await dbsize() }));
  srv.kill(); process.exit(0);
})().catch(e => { console.error(e); try { require("child_process").execSync("pkill -f perf/server-proc.js"); } catch {} process.exit(1); });
