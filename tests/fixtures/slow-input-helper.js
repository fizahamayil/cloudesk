// Stand-in for the Windows PowerShell input helper (desktop/src/input/win32ps.js), same line protocol, for tests only.
// Applies each command one after another, SLOWLY (MOVE_MS per pointer move, like PowerShell on a busy CPU), records
// "<time> <line>" in HELPER_LOG and answers "k" after every move, exactly like the real helper.
const fs = require("fs");
const MOVE_MS = Number(process.env.HELPER_MOVE_MS || 15), LOG = process.env.HELPER_LOG;
let queue = [], busy = false, buf = "";
process.stdout.write("ready\n");
const next = () => {
  if (busy || !queue.length) return;
  const line = queue.shift(); busy = true;
  const done = () => { if (LOG) fs.appendFileSync(LOG, Date.now() + " " + line + "\n"); if (line.startsWith("M ")) process.stdout.write("k"); busy = false; next(); };
  if (line === "Q") process.exit(0);
  if (line.startsWith("M ")) setTimeout(done, MOVE_MS); else done();
};
process.stdin.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { queue.push(buf.slice(0, i)); buf = buf.slice(i + 1); } next(); });
