// Desktop Access pointer: how long does it take from the controller's mouse move reaching the owner's app until the
// Windows input helper has APPLIED that position? Runs the REAL helper script (desktop/src/input/win32ps.js) in a real
// PowerShell (pwsh on Linux: CLOUDDESK_TEST_POWERSHELL) with only the Windows calls replaced
// (CLOUDDESK_TEST_INPUT_DRYRUN), so the script's own reading / parsing / answering is what is measured.
//   CLOUDDESK_TEST_POWERSHELL=/path/pwsh [WIN32PS_MODULE=<other win32ps.js>] [BUSY=2] node input-pipeline-bench.js
// BUSY=n keeps n CPU cores 100 % busy meanwhile (like screen capture + video encoding on the owner's computer).
// Prints JSON and is a test: exit 1 when the 95th-percentile delay is above LIMIT_P95_MS (default 10 ms; 0 = only measure).
// On Windows it uses the built-in powershell.exe by itself.
const path = require("path");
const cp = require("child_process");
if (!process.env.CLOUDDESK_TEST_POWERSHELL && process.platform === "win32") process.env.CLOUDDESK_TEST_POWERSHELL = "powershell.exe";
if (!process.env.CLOUDDESK_TEST_POWERSHELL) { console.log("SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)"); process.exit(0); }
process.env.CLOUDDESK_TEST_INPUT_DRYRUN = "1";
const sleep = ms => new Promise(r => setTimeout(r, ms));

// record every line written to the helper and every "k" (one per applied pointer move)
const writes = [], acks = [];
const realSpawn = cp.spawn;
cp.spawn = (...a) => {
  const p = realSpawn(...a);
  const w = p.stdin.write.bind(p.stdin);
  p.stdin.write = (chunk, ...rest) => { const s = String(chunk); if (s.startsWith("M ")) writes.push({ t: performance.now(), line: s.trim() }); return w(chunk, ...rest); };
  p.stdout.on("data", d => { for (const ch of String(d)) if (ch === "k") acks.push(performance.now()); });
  return p;
};
const ps = require(process.env.WIN32PS_MODULE || path.join(__dirname, "../desktop/src/input/win32ps.js"));

(async () => {
  const busy = [];
  for (let i = 0; i < Number(process.env.BUSY || 0); i++) busy.push(realSpawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }));
  const t0 = performance.now();
  const err = await ps.ready(60000);
  if (err) { console.log("FAIL helper did not start: " + err); busy.forEach(b => b.kill()); process.exit(1); }
  const startMs = Math.round(performance.now() - t0);
  const be = ps.createWin32PsBackend(() => ({ x: 0, y: 0, width: 1920, height: 1080 }));
  await sleep(500);
  // a person moving the mouse quickly for 4 s: one position every 8 ms (125 Hz, a normal mouse)
  const requests = [];
  const N = 500;
  for (let i = 0; i < N; i++) {
    const x = (i % 250) / 250, y = 0.5 + 0.3 * Math.sin(i / 20);
    requests.push({ t: performance.now() });
    be.move(x, y);
    await sleep(8);
  }
  const burstEnd = performance.now();
  // wait until the last position is applied
  for (let k = 0; k < 600 && !(ps._state().moveInFlight === false && !ps._state().pendingMove); k++) await sleep(10);
  await sleep(200);
  // delay of each request = time until a move written at or after it was applied
  const applied = writes.slice(0, acks.length).map((w, i) => ({ written: w.t, applied: acks[i] }));
  const lat = [];
  for (const r of requests) {
    const a = applied.find(x => x.written >= r.t - 0.01);
    lat.push(a ? a.applied - r.t : Infinity);
  }
  const fin = lat.filter(Number.isFinite).sort((a, b) => a - b);
  const pct = q => fin.length ? Math.round(fin[Math.min(fin.length - 1, Math.floor(q * fin.length))] * 10) / 10 : null;
  const lastApplied = applied.length ? applied[applied.length - 1].applied : NaN;
  const res = {
    module: process.env.WIN32PS_MODULE ? "other" : "current", busyCores: busy.length, helperStartMs: startMs,
    movesRequested: N, movesApplied: acks.length, notApplied: lat.length - fin.length,
    delayMs: { median: pct(0.5), p95: pct(0.95), max: pct(0.999) },
    settleAfterLastMoveMs: Math.round(lastApplied - burstEnd)
  };
  console.log(JSON.stringify(res));
  ps.stop(); busy.forEach(b => b.kill());
  const limit = Number(process.env.LIMIT_P95_MS ?? (process.env.WIN32PS_MODULE ? 0 : 10));
  if (limit) { const ok = res.delayMs.p95 !== null && res.delayMs.p95 <= limit && res.notApplied === 0; console.log((ok ? "PASS" : "FAIL") + ` pointer delay p95 ${res.delayMs.p95} ms <= ${limit} ms, all moves reach their position`); console.log(`\n${ok ? 1 : 0}/1 passed`); process.exit(ok ? 0 : 1); }
  setTimeout(() => process.exit(0), 300);
})().catch(e => { console.error(e); process.exit(2); });
