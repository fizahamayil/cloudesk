// STRESS TESTS with real browsers + the real backend (separate process):
//  A join / leave 20 times   B browser refresh 5 times   C network off 15 s and back (3 times)
//  D server restart during the meeting   E recording start / stop 8 times   F admin ends the meeting
//  G concurrent logins (real bcrypt, cost 10): 25, 50, 100, 200 at the same moment
// For each: does the call come back (connected + video frames), how long it takes, failures, server memory.
// Usage: node stress.js   (needs CHROME_PATH and xvfb-run)
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), { fork } = require("child_process");
const { chromium } = require(path.join(__dirname, "..", "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../../backend/node_modules/jsonwebtoken"));
const { pssMB, machine } = require("./lib");
const PORT = 3000, BASE = "http://localhost:3000";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = i => "a" + String(i).padStart(23, "0");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cx-stress-"));
async function waitFor(fn, t = 30000) { const end = Date.now() + t; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(250); } return null; }
function req(method, p, body, headers = {}) { return new Promise(res => { const d = body ? Buffer.from(JSON.stringify(body)) : null; const t0 = Date.now(); const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { ...(d ? { "Content-Type": "application/json", "Content-Length": d.length } : {}), ...headers } }, x => { let t = ""; x.on("data", c => t += c); x.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} res({ status: x.statusCode, body: j, ms: Date.now() - t0 }); }); }); r.on("error", () => res({ status: 0, body: {}, ms: Date.now() - t0 })); r.setTimeout(60000, () => r.destroy()); r.end(d || undefined); }); }
const spy = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
let srv;
function startServer() { return new Promise(r => { srv = fork(path.join(__dirname, "server-proc.js"), [], { env: { ...process.env, PORT: String(PORT), PERF_USERS: "260", PERF_ROOMS: "20" }, stdio: ["ignore", "ignore", "inherit", "ipc"] }); srv.on("message", m => m.ready && r()); }); }
const result = (test, ok, data) => console.log("STRESS " + JSON.stringify({ test, ok, ...data }));
const flowing = async page => page.evaluate(async () => { const v = document.getElementById("remoteVideo"); const q = () => (v && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0); const a = q(); await new Promise(r => setTimeout(r, 1200)); return (window.__pcs || []).some(pc => pc.connectionState === "connected") && q() > a; }).catch(() => false);

(async () => {
  await startServer();
  console.log("MACHINE " + JSON.stringify(machine()));
  await req("POST", "/api/admin/setup", { username: "perf.admin", password: "Perf#Admin-Pass1" });
  const launch = async (label, i, role) => {
    const dir = path.join(TMP, label);
    const ctx = await chromium.launchPersistentContext(dir, { headless: false, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 800 }, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
    await ctx.addInitScript(spy);
    await ctx.addInitScript(([t, r]) => { if (location.port !== "3000") return; sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Stress " + r); sessionStorage.setItem("clouddesk-room-code", "PERF0001"); sessionStorage.setItem("clouddesk-room-role", r); sessionStorage.setItem("clouddesk-room-browser-control", "0"); }, [jwt.sign({ id: uid(i) }, "test-secret"), role]);
    return { ctx, page: ctx.pages()[0] || await ctx.newPage() };
  };
  const host = await launch("host", 2, "host"), guest = await launch("guest", 3, "guest");
  const errors = [];
  for (const [n, b] of [["host", host], ["guest", guest]]) b.page.on("pageerror", e => errors.push(n + ": " + e.message));
  const enter = async b => { await b.page.goto(BASE + "/meeting.html"); await b.page.waitForSelector('[data-action="cam"]'); if ((await b.page.getAttribute('[data-action="cam"]', "aria-pressed")) !== "true") await b.page.click('[data-action="cam"]'); };
  await enter(host); await enter(guest);
  await waitFor(() => flowing(guest.page), 40000);
  const mem0 = pssMB(srv.pid);

  // A. join / leave 20 times
  let okA = 0; const tA = [];
  for (let k = 0; k < 20; k++) {
    await guest.page.goto(BASE + "/dashboard.html"); await sleep(1500);
    const t0 = Date.now(); await enter(guest);
    if (await waitFor(async () => (await flowing(guest.page)) && (await flowing(host.page)), 30000)) { okA++; tA.push(Date.now() - t0); }
  }
  result("A join/leave x20", okA === 20, { succeeded: okA, of: 20, reconnectMsAvg: Math.round(tA.reduce((a, b) => a + b, 0) / (tA.length || 1)), reconnectMsMax: Math.max(0, ...tA), serverMemMB: Math.round(pssMB(srv.pid)), serverMemStartMB: Math.round(mem0) });

  // B. refresh during the meeting
  let okB = 0; const tB = [];
  for (let k = 0; k < 5; k++) { const t0 = Date.now(); await host.page.reload(); await host.page.waitForSelector('[data-action="cam"]'); if ((await host.page.getAttribute('[data-action="cam"]', "aria-pressed")) !== "true") await host.page.click('[data-action="cam"]'); if (await waitFor(async () => (await flowing(guest.page)) && (await flowing(host.page)), 30000)) { okB++; tB.push(Date.now() - t0); } }
  result("B host refresh x5", okB === 5, { succeeded: okB, of: 5, reconnectMsAvg: Math.round(tB.reduce((a, b) => a + b, 0) / (tB.length || 1)), reconnectMsMax: Math.max(0, ...tB) });

  // C. network off 15 s and back
  let okC = 0; const tC = [];
  for (let k = 0; k < 3; k++) { await guest.ctx.setOffline(true); await sleep(15000); await guest.ctx.setOffline(false); const t0 = Date.now(); if (await waitFor(async () => (await flowing(guest.page)) && (await flowing(host.page)), 45000)) { okC++; tC.push(Date.now() - t0); } }
  result("C guest network off 15 s, then on (x3)", okC === 3, { succeeded: okC, of: 3, recoverMsAvg: Math.round(tC.reduce((a, b) => a + b, 0) / (tC.length || 1)), recoverMsMax: Math.max(0, ...tC), note: "Playwright offline mode blocks the page's HTTP requests; an already-open WebRTC path between the two browsers may keep running" });

  // D. server restart during the meeting
  srv.kill(); await sleep(2000); const tD0 = Date.now(); await startServer();
  await req("POST", "/api/admin/setup", { username: "perf.admin", password: "Perf#Admin-Pass1" });
  const backD = await waitFor(async () => (await flowing(guest.page)) && (await flowing(host.page)), 60000);
  const signalingD = await waitFor(async () => (await req("GET", "/api/signal/PERF0001/latest", null, { Authorization: "Bearer " + jwt.sign({ id: uid(2) }, "test-secret") })).status === 200, 10000);
  const rejoinedD = await waitFor(async () => (await host.page.evaluate(() => document.getElementById("meetStatus").innerText)).match(/Ready|Connected/), 30000);
  result("D server restart during the meeting", !!backD && !!rejoinedD, { mediaKeptFlowing: !!backD, pageRejoinedAutomatically: !!rejoinedD, signalingBack: !!signalingD, secondsUntilOk: Math.round((Date.now() - tD0) / 1000), note: "the test database is in memory: after the restart it is seeded again, like a real MongoDB keeping its data" });

  // E. recording start / stop x8
  let okE = 0;
  for (let k = 0; k < 8; k++) {
    await host.page.click("#recBtn"); await guest.page.waitForSelector("#recAllow:visible", { timeout: 15000 }).catch(() => {}); await guest.page.click("#recAllow").catch(() => {});
    const on = await waitFor(() => host.page.isVisible("#recBar"), 10000); await sleep(4000);
    await host.page.click("#recStop").catch(() => {});
    const off = await waitFor(async () => !(await host.page.isVisible("#recBar")) && !(await guest.page.isVisible("#recBar")), 10000);
    if (on && off) okE++; await sleep(2500);
  }
  const recs = await new Promise(r => { srv.once("message", m => r(m.dbsize.recordingStore)); srv.send("dbsize"); });
  result("E recording start/stop x8", okE === 8, { succeeded: okE, of: 8, recordingsStored: recs.docs, meetingStillOk: await flowing(guest.page) });

  // F. admin ends the meeting
  const A = (await req("POST", "/api/admin/login", { username: "perf.admin", password: "Perf#Admin-Pass1" })).body.token;
  const tF = Date.now();
  const end = await req("POST", "/api/admin/meetings/PERF0001/end", { reason: "stress test" }, { "X-Admin-Token": A });
  const leftF = await waitFor(async () => /dashboard\.html/.test(host.page.url()) && /dashboard\.html/.test(guest.page.url()), 20000);
  result("F admin ends the meeting", end.status === 200 && !!leftF, { apiMs: end.ms, bothPagesLeftWithinMs: leftF ? Date.now() - tF : null });

  // G. concurrent logins (real password check, bcrypt cost 10)
  for (const n of [25, 50, 100, 200]) {
    const t0 = Date.now();
    const rs = await Promise.all(Array.from({ length: n }, (_, k) => req("POST", "/api/auth/login", { email: `perf${10 + k}@example.test`, password: "Perf#Pass-1234" }, { "X-Forwarded-For": "10.77." + (k >> 8) + "." + (k & 255) })));
    const ms = rs.map(r => r.ms).sort((a, b) => a - b);
    result(`G ${n} logins at the same moment`, rs.every(r => r.status === 200), { ok: rs.filter(r => r.status === 200).length, failed: rs.filter(r => r.status !== 200).map(r => r.status).slice(0, 5), totalSeconds: +((Date.now() - t0) / 1000).toFixed(1), p50ms: ms[Math.floor(n / 2)], p95ms: ms[Math.floor(n * 0.95)], maxMs: ms[n - 1], loginsPerSecond: +(n / ((Date.now() - t0) / 1000)).toFixed(1), serverMemMB: Math.round(pssMB(srv.pid)) });
    await sleep(3000);
  }
  result("page errors during all stress tests", errors.length === 0, { errors: errors.slice(0, 10) });
  await host.ctx.close(); await guest.ctx.close(); srv.kill(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
