// Runs one existing automated test suite and measures it from outside the whole time (PSS memory + CPU, every second):
//   node process  = the real backend server + the test driver in the same process (that is how the suites run)
//   chrome        = every Chromium process the suite starts (participants; with the CloudDesk extension where the suite loads it)
//   electron      = every process of the CloudDesk desktop app (Electron) the suite starts
// Usage: node sample-suite.js ../e2e-meeting.js   (needs CHROME_PATH / ELECTRON_PATH like the suite itself)
const path = require("path"), { spawn } = require("child_process");
const { processes, pssMB, ticks, chromeType } = require("./lib");
const file = path.resolve(process.argv[2]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const child = spawn(process.execPath, [file], { cwd: path.dirname(file), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
  let done = false; child.on("exit", () => { done = true; });
  const series = []; const perType = {}; let prev = new Map(); const t0 = Date.now(); let prevAt = Date.now();
  while (!done) {
    await sleep(1000);
    const list = processes();
    const at = Date.now(), wall = Math.max(1, at - prevAt) / 1000; prevAt = at;
    const kids = new Map(); for (const p of list) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
    const tree = []; const st = [child.pid]; const seen = new Set();
    while (st.length) { const x = st.pop(); if (seen.has(x)) continue; seen.add(x); const me = list.find(p => p.pid === x); if (me) tree.push(me); for (const c of kids.get(x) || []) st.push(c.pid); }
    const now = new Map(); const g = { node: { cpu: 0, mem: 0 }, chrome: { cpu: 0, mem: 0 }, electron: { cpu: 0, mem: 0 } };
    for (const p of tree) {
      const grp = p.pid === child.pid ? "node" : /electron/i.test(p.args.split(" ")[0]) || /electron/i.test(p.comm) ? "electron" : /chrome/i.test(p.comm) || /chrom/i.test(p.args.split(" ")[0]) ? "chrome" : null;
      if (!grp) continue;
      const t = ticks(p.pid); now.set(p.pid, t);
      const cpu = prev.has(p.pid) ? Math.max(0, t - prev.get(p.pid)) / wall : 0, mem = pssMB(p.pid);
      g[grp].cpu += cpu; g[grp].mem += mem;
      if (grp !== "node") { const k = grp + " / " + chromeType(p.args); perType[k] = perType[k] || { cpu: [], mem: [] }; perType[k].cpu.push(cpu); perType[k].mem.push(mem); }
    }
    prev = now; series.push(g);
  }
  const s = series.slice(2);
  const stat = (k, f) => { const a = s.map(x => x[k][f]); return { avg: +(a.reduce((n, x) => n + x, 0) / (a.length || 1)).toFixed(1), peak: +Math.max(0, ...a).toFixed(1) }; };
  const res = { suite: path.basename(file), seconds: Math.round((Date.now() - t0) / 1000), result: (out.match(/\d+\/\d+ (checks )?passed/g) || []).pop() || "", groups: {} };
  for (const k of ["node", "chrome", "electron"]) res.groups[k] = { memMB: stat(k, "mem"), cpuPct: stat(k, "cpu") };
  res.perProcessType = {};
  for (const [k, v] of Object.entries(perType)) { const n = s.length || 1; res.perProcessType[k] = { memAvgMB: +(v.mem.reduce((a, b) => a + b, 0) / n).toFixed(0), cpuAvgPct: +(v.cpu.reduce((a, b) => a + b, 0) / n).toFixed(1) }; }
  console.log("SUITE " + JSON.stringify(res));
  process.exit(0);
})();
