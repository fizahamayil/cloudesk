// Session 8, Issue 1: Desktop Access pointer lag on Windows (PowerShell input route, desktop/src/input/win32ps.js).
// A stand-in helper (tests/fixtures/slow-input-helper.js) takes 15 ms per pointer move, like PowerShell on a busy CPU.
// The controller's mouse sends a fast burst; the pointer must end where the mouse ended almost at once (only the newest
// position is kept while the helper is busy), not replay every old position seconds late. Clicks must still land at the
// latest position, and keys / wheel / text must still arrive in order.
const fs = require("fs"), path = require("path"), os = require("os");
const LOG = path.join(os.tmpdir(), "cd-input-lag-" + Date.now() + ".log");
process.env.CLOUDDESK_TEST_INPUT_HELPER = path.join(__dirname, "fixtures", "slow-input-helper.js");
process.env.HELPER_LOG = LOG; process.env.HELPER_MOVE_MS = "15";
const MOD = process.env.WIN32PS_MODULE || path.join(__dirname, "../desktop/src/input/win32ps.js");
const ps = require(MOD);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lines = () => { try { return fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map(l => { const i = l.indexOf(" "); return { t: +l.slice(0, i), cmd: l.slice(i + 1) }; }); } catch { return []; } };
(async () => {
  const err = await ps.ready(10000);
  check("the input helper starts", err === "", err);
  const be = ps.createWin32PsBackend(() => ({ x: 0, y: 0, width: 1001, height: 1001 }));
  // a fast mouse: 300 moves, one every 4 ms (1.2 s), from the left edge to x = 0.9
  for (let i = 0; i < 300; i++) { be.move(i / 300 * 0.9, 0.5); await sleep(4); }
  const sentAt = Date.now();
  const end = "M " + Math.round(299 / 300 * 0.9 * 1000) + " 500";   // the last move sent
  let applied = null;
  for (let k = 0; k < 400 && !applied; k++) { applied = lines().find(l => l.cmd === end); if (!applied) await sleep(10); }
  const lag = applied ? applied.t - sentAt : Infinity;
  const moves = lines().filter(l => l.cmd.startsWith("M ")).length;
  check("after a fast burst the pointer reaches the LAST position within 100 ms (no backlog)", lag <= 100, lag === Infinity ? "never within 4 s" : lag + " ms");
  check("stale positions are skipped while the helper is busy (far fewer than 300 applied)", moves < 150, moves + " of 300 moves applied");
  // click right after moving: lands at the newest position, in order
  be.move(0.25, 0.25); be.move(0.3, 0.3); be.button(0, true); be.button(0, false);
  be.wheel(0, 100); be.key("KeyA", true); be.key("KeyA", false); be.text("hi");
  await sleep(400);
  const tail = lines().map(l => l.cmd);
  const iDown = tail.lastIndexOf("B 2"), iUp = tail.lastIndexOf("B 4");
  const before = tail.slice(0, iDown).filter(c => c.startsWith("M ")).pop();
  check("a click lands at the newest pointer position", before === "M 300 300", String(before));
  check("button down/up, wheel, key, text arrive in order after the move", iDown >= 0 && iUp > iDown && tail.indexOf("W -120 0") > iUp && tail.lastIndexOf("T " + Buffer.from("hi").toString("base64")) > tail.indexOf("W -120 0"), tail.slice(-6).join(" | "));
  ps.stop();
  fs.rmSync(LOG, { force: true });
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
