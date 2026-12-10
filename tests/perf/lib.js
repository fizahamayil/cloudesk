// CloudX performance audit helpers (Linux only: reads /proc). Measuring only - never changes the app.
// Memory = PSS (Proportional Set Size, /proc/<pid>/smaps_rollup): memory shared between processes (Chrome's many
// processes, shared libraries) is divided between them, so adding PSS of all processes does NOT count shared memory twice.
// CPU = % of ONE core (100 % = one core fully busy), from utime+stime in /proc/<pid>/stat.
const fs = require("fs");
const { execSync } = require("child_process");
const HZ = 100;
const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const pssMB = pid => { const m = read(`/proc/${pid}/smaps_rollup`).match(/^Pss:\s+(\d+)/m); return m ? Number(m[1]) / 1024 : 0; };
const rssMB = pid => { const m = read(`/proc/${pid}/status`).match(/VmRSS:\s+(\d+)/); return m ? Number(m[1]) / 1024 : 0; };
const ticks = pid => { const s = read(`/proc/${pid}/stat`); if (!s) return 0; const f = s.slice(s.lastIndexOf(")") + 2).split(" "); return Number(f[11]) + Number(f[12]); };
function processes() {
  return execSync("ps -eo pid=,ppid=,comm=,args=", { maxBuffer: 1 << 24 }).toString().trim().split("\n").map(l => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); return m ? { pid: +m[1], ppid: +m[2], comm: m[3], args: m[4] } : null;
  }).filter(Boolean);
}
// Chrome process type from its command line
const chromeType = a => (/--type=renderer/.test(a) ? (/--extension-process/.test(a) ? "extension" : "renderer") : /--type=gpu-process/.test(a) ? "gpu" : /--type=utility/.test(a) ? ("utility:" + ((a.match(/--utility-sub-type=([\w.]+)/) || [])[1] || "?").replace(/^.*\./, "")) : /--type=zygote/.test(a) ? "zygote" : /--type=/.test(a) ? "other" : "browser");

// groups: { name: pid => boolean } ; sample every `step` ms for `secs` seconds
async function sample(groups, secs, { step = 1000, detail = false } = {}) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const series = {}; const per = {};
  let prev = new Map();
  const snap = () => { const list = processes(); const m = new Map(); for (const p of list) for (const [g, fn] of Object.entries(groups)) if (fn(p)) m.set(p.pid, { g, p, t: ticks(p.pid) }); return m; };
  prev = snap();
  let prevAt = Date.now();
  const end = Date.now() + secs * 1000;
  while (Date.now() < end) {
    await sleep(step);
    const now = snap();
    const at = Date.now(), wall = Math.max(1, at - prevAt); prevAt = at;     // the real time between two readings
    const tot = {};
    for (const g of Object.keys(groups)) tot[g] = { cpu: 0, mem: 0 };
    for (const [pid, x] of now) {
      const before = prev.get(pid);
      const cpu = before ? Math.max(0, (x.t - before.t) / HZ * 100 * 1000 / wall) : 0;
      const mem = pssMB(pid);
      tot[x.g].cpu += cpu; tot[x.g].mem += mem;
      if (detail) { const k = x.g + " / " + (x.p.comm === "chrome" || /chrome|electron/i.test(x.p.comm) ? chromeType(x.p.args) : x.p.comm); per[k] = per[k] || { cpu: [], mem: [], n: 0 }; per[k].cpu.push(cpu); per[k].mem.push(mem); }
    }
    for (const g of Object.keys(tot)) (series[g] = series[g] || []).push(tot[g]);
    prev = now;
  }
  const stat = a => ({ avg: a.reduce((n, x) => n + x, 0) / (a.length || 1), peak: Math.max(0, ...a) });
  const out = {};
  for (const [g, s] of Object.entries(series)) { const c = stat(s.map(x => x.cpu)), m = stat(s.map(x => x.mem)); out[g] = { memAvgMB: +m.avg.toFixed(0), memPeakMB: +m.peak.toFixed(0), cpuAvg: +c.avg.toFixed(1), cpuPeak: +c.peak.toFixed(1) }; }
  if (detail) { out._perProcessType = {}; for (const [k, v] of Object.entries(per)) { const c = stat(v.cpu), m = stat(v.mem); out._perProcessType[k] = { memAvgMB: +m.avg.toFixed(0), cpuAvg: +c.avg.toFixed(1), cpuPeak: +c.peak.toFixed(1) }; } }
  return out;
}
function machine() {
  const os = require("os");
  return { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: +(os.totalmem() / 1073741824).toFixed(1), os: (read("/etc/os-release").match(/PRETTY_NAME="([^"]+)"/) || [])[1] || os.platform(), kernel: os.release(), node: process.version, gpu: "none (software rendering, Xvfb)" };
}
module.exports = { sample, pssMB, rssMB, ticks, processes, chromeType, machine };
