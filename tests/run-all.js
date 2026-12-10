// Runs EVERY CloudDesk test suite one after another and writes TEST-RESULTS-<date>.md in the project folder,
// so the real results (pass / fail / could not start, with the reason) can be brought to the next session as they are.
//   Windows:  double-click RUN-ALL-TESTS.bat in the project folder (it installs what is needed first)
//   Linux:    cd tests && node run-all.js          (uses xvfb-run automatically when there is no screen)
//   Only some: node run-all.js app-dashboard app-handoff
// Needs Google Chrome and, for the desktop-app suites, Electron (desktop/node_modules after `npm install` in desktop).
// Set CHROME_PATH / ELECTRON_PATH to override what is found. Each suite gets SUITE_TIMEOUT_MIN minutes (default 15).
// It never edits a test or the app; it only runs them and records what they printed.
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const TESTS = __dirname, ROOT = path.join(__dirname, "..");
const WIN = process.platform === "win32";
const exists = f => { try { return !!f && fs.statSync(f).isFile(); } catch { return false; } };
const pick = list => list.find(exists) || "";

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (WIN) return pick([process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map(d => path.join(d, "Google", "Chrome", "Application", "chrome.exe")));
  if (process.platform === "darwin") return pick(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
  return pick(["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]);
}
function findElectron() {
  if (process.env.ELECTRON_PATH) return process.env.ELECTRON_PATH;
  const dist = path.join(ROOT, "desktop", "node_modules", "electron", "dist");
  return pick([path.join(dist, "electron.exe"), path.join(dist, "electron"), path.join(dist, "Electron.app", "Contents", "MacOS", "Electron")]);
}

const pkg = JSON.parse(fs.readFileSync(path.join(TESTS, "package.json"), "utf8"));
const all = Object.entries(pkg.scripts).filter(([k]) => k.startsWith("test:")).map(([k, v]) => ({ name: k.slice(5), file: v.replace(/^node\s+/, "").trim() }));
const wanted = process.argv.slice(2);
const suites = wanted.length ? all.filter(s => wanted.includes(s.name)) : all;
const CHROME = findChrome(), ELECTRON = findElectron();
const useXvfb = !WIN && process.platform !== "darwin" && !process.env.DISPLAY && spawnSync("which", ["xvfb-run"]).status === 0;
const LIMIT = (Number(process.env.SUITE_TIMEOUT_MIN) || 15) * 60 * 1000;

// what is missing before anything runs (so a missing install is reported as such, not as a test failure)
const pre = [];
if (!fs.existsSync(path.join(TESTS, "node_modules", "playwright-core"))) pre.push("tests/node_modules missing: run `npm install` in tests");
if (!fs.existsSync(path.join(ROOT, "backend", "node_modules", "express"))) pre.push("backend/node_modules missing: run `npm install` in backend");
if (!exists(CHROME)) pre.push("Google Chrome not found (set CHROME_PATH)");
if (!exists(ELECTRON)) pre.push("Electron not found: run `npm install` in desktop, or set ELECTRON_PATH (the desktop-app suites need it)");

function runOne(s) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const env = { ...process.env, CHROME_PATH: CHROME, ELECTRON_PATH: ELECTRON };
    const cmd = useXvfb ? "xvfb-run" : process.execPath;
    const args = useXvfb ? ["-a", process.execPath, s.file] : [s.file];
    const p = spawn(cmd, args, { cwd: TESTS, env, windowsHide: true });
    let out = "";
    const keep = d => { out += d.toString(); if (out.length > 400000) out = out.slice(-300000); };
    p.stdout.on("data", d => { keep(d); process.stdout.write(d); });
    p.stderr.on("data", d => { keep(d); process.stderr.write(d); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { p.kill("SIGKILL"); } catch {} }, LIMIT);
    p.on("close", code => {
      clearTimeout(timer);
      const lines = out.split(/\r?\n/);
      // check lines: "PASS …" / "FAIL …" (most suites), "ok  …" / "ERR …" (page-errors.js, which always exits 0)
      const passLines = lines.filter(l => l.startsWith("PASS ") || l.startsWith("ok  ")).length;
      const failLines = lines.filter(l => l.startsWith("FAIL ") || l.startsWith("ERR "));
      // the suites end with "N/M passed", "N/M checks passed", "N/M tunnel checks passed" or "N passed, M failed"
      const sum = [...lines].reverse().find(l => /^\s*\d+\/\d+ (?:[\w-]+ )*passed\s*$|^\s*\d+ passed, \d+ failed\s*$/.test(l)) || "";
      const startErr = !passLines && !failLines.length ? (lines.find(l => /Error:|Cannot find module|ECONNREFUSED|EADDRINUSE/.test(l)) || "").trim() : "";
      let status;
      if (timedOut) status = "TIMED OUT";
      else if (startErr || (!passLines && !failLines.length && code !== 0)) status = "DID NOT RUN";
      else if (code === 0 && !failLines.length && (passLines || sum)) status = "PASS";
      else if (!passLines && !failLines.length && !sum) status = "DID NOT RUN";
      else status = "FAIL";
      resolve({ ...s, status, code, summary: sum.trim() || `${passLines} passed, ${failLines.length} failed (check lines)`, fails: failLines, startErr, seconds: Math.round((Date.now() - t0) / 1000), tail: lines.filter(Boolean).slice(-15) });
    });
  });
}

(async () => {
  const started = new Date();
  console.log(`CloudDesk test run: ${suites.length} suites\nChrome: ${CHROME || "NOT FOUND"}\nElectron: ${ELECTRON || "NOT FOUND"}\nxvfb-run: ${useXvfb}\n`);
  if (pre.length) console.log("Before running, note:\n- " + pre.join("\n- ") + "\n");
  const results = [];
  for (const s of suites) {
    const leftovers = WIN ? "" : String(spawnSync("sh", ["-c", "ps -eo comm | grep -cE 'chrome|electron' || true"]).stdout || "").trim();
    console.log(`\n========== ${s.name} (${s.file}) ==========\n[runner] load ${require("os").loadavg().map(x => x.toFixed(2)).join(" ")}${leftovers ? ", browser processes still running: " + leftovers : ""}`);
    results.push(await runOne(s));
    await new Promise(r => setTimeout(r, 1500));          // ports 3000 / 4000 free again before the next suite
  }
  const n = st => results.filter(r => r.status === st).length;
  const os = require("os");
  const md = [
    `# CloudDesk test results — ${started.toISOString().slice(0, 16).replace("T", " ")} UTC`,
    "",
    `- Machine: ${os.type()} ${os.release()} (${process.platform}/${process.arch}), Node ${process.version}`,
    `- Chrome: ${CHROME ? path.basename(CHROME) + " found" : "NOT FOUND"} · Electron: ${ELECTRON ? "found" : "NOT FOUND"} · xvfb-run: ${useXvfb}`,
    `- Totals: **${n("PASS")} pass**, **${n("FAIL")} fail**, **${n("DID NOT RUN")} did not run**, **${n("TIMED OUT")} timed out** (of ${results.length})`,
    ...(pre.length ? ["", "Missing before the run:", ...pre.map(p => "- " + p)] : []),
    "",
    "| Suite | Status | Result line | Time |",
    "|---|---|---|---|",
    ...results.map(r => `| ${r.name} | ${r.status} | ${r.summary.replace(/\|/g, "/")} | ${r.seconds}s |`),
    "",
    "## Details of everything that did not pass",
    ...results.filter(r => r.status !== "PASS").flatMap(r => [
      "", `### ${r.name} — ${r.status} (exit code ${r.code})`,
      ...(r.startErr ? ["Could not start: `" + r.startErr.slice(0, 300) + "`"] : []),
      ...(r.fails.length ? ["Failed checks:", ...r.fails.slice(0, 40).map(f => "- " + f.slice(0, 300))] : []),
      "Last lines:", "```", ...r.tail.map(l => l.slice(0, 300)), "```"
    ]),
    "",
    "_Written by tests/run-all.js. Paste this file into the next Claude session as it is._"
  ].join("\n");
  const file = path.join(ROOT, `TEST-RESULTS-${started.toISOString().slice(0, 10)}.md`);
  fs.writeFileSync(file, md);
  console.log(`\n\nResults: ${n("PASS")} pass, ${n("FAIL")} fail, ${n("DID NOT RUN")} did not run, ${n("TIMED OUT")} timed out\nWritten to ${file}`);
  process.exit(n("PASS") === results.length ? 0 : 1);
})();
