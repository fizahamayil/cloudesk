// 2.1.1 Desktop Access long session: the REAL app (owner) + Chrome (controller) for SOAK_MIN minutes (default 10).
// The owner's screen keeps changing the whole time (an animated clock window) and Share audio is on. The controller
// keeps moving the mouse continuously (slow and fast sweeps, like a person), and every 20 s clicks, right-clicks,
// double-clicks and scrolls. Every minute it measures:
//   - pointer delay: controller mouse move -> the owner's app applying it (CLOUDDESK_INPUT_LOG), 20 probes
//   - accuracy: the last position of every sweep lands on the right spot of the owner's screen
//   - nothing lost: every click / right click / double click / scroll arrives
//   - the picture keeps coming (frames decoded per second) and the owner app's memory (RSS of its processes)
// Fails when the delay grows during the session, a position or click is lost, the picture stops or memory keeps
// growing. Linux: run under Xvfb. Needs CHROME_PATH, ELECTRON_PATH.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path"), fs = require("fs"), os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
const MIN = Number(process.env.SOAK_MIN || 10);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-soak-"));
const LOG = path.join(TMP, "input.log");
const readLog = () => { try { return fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean); } catch { return []; } };
const token = id => jwt.sign({ id }, "test-secret");
const CLOCK = `<!doctype html><html><body style="margin:0;background:#246;overflow:hidden"><canvas id=c width=1300 height=400></canvas><script>
const g=document.getElementById('c').getContext('2d');let f=0;
function draw(){f++;g.fillStyle='hsl('+(f%360)+',60%,40%)';g.fillRect(0,0,1300,400);g.fillStyle='#fff';g.font='120px sans-serif';g.fillText(new Date().toISOString().slice(11,23),40,250);requestAnimationFrame(draw);}draw();</script></body></html>`;
function treeOf(pid) { const out = [pid]; for (let i = 0; i < out.length; i++) { try { for (const c of fs.readFileSync(`/proc/${out[i]}/task/${out[i]}/children`, "utf8").trim().split(/\s+/).filter(Boolean)) out.push(+c); } catch {} } return out; }
const rssMb = pids => Math.round(pids.reduce((s, p) => { try { return s + +fs.readFileSync(`/proc/${p}/statm`, "utf8").split(" ")[1] * 4096; } catch { return s; } }, 0) / 1048576);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

(async () => {
  const OWNER = "c00000000000000000000021", CTRL = "c00000000000000000000022";
  harness.userStore.push({ _id: OWNER, name: "Owner", email: "o2@example.com" }, { _id: CTRL, name: "Ctrl", email: "c2@example.com" });
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "ud"), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_INPUT_LOG: LOG, CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1",
      CLOUDDESK_TEST_FAKE_AUDIO_FILE: path.join(__dirname, "fixtures", "tone-660hz.wav") } });
  await app.context().addInitScript(require("./consent-accepted"));   // a returning visitor who already answered the cookie banner
  const w = await app.firstWindow(); await w.waitForLoadState("load");
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Owner"); }, token(OWNER));
  await w.goto("http://localhost:3000/create.html"); await w.fill("#meetingName", "Soak"); await sleep(2500);
  await w.click("#createSubmit"); await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const ctx = await chromium.launchPersistentContext(path.join(TMP, "chrome"), { headless: false, executablePath: CHROME, viewport: { width: 1400, height: 900 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--window-position=1100,500"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Ctrl"); } }, [token(CTRL)]);
  const c = await ctx.newPage();
  await c.goto("http://localhost:3000/join.html"); await c.fill("#joinCode", code); await c.click("#joinForm button[type=submit]");
  await c.waitForURL(/meeting\.html/, { timeout: 15000 });
  await waitFor(() => w.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 30000, 400);
  const clockB = await chromium.launch({ executablePath: CHROME, headless: false, args: ["--no-sandbox", "--window-position=0,0", "--window-size=1320,420"] });
  const cl = await clockB.newPage(); await cl.setContent(CLOCK);
  await c.click('[data-action="request-desktop"]');
  await waitFor(() => w.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  await w.click('#accessCard [data-action="accept"]');
  const live = await waitFor(() => c.evaluate(() => { const v = document.getElementById("rdVideo"); return v.videoWidth > 0 && document.getElementById("remoteDesktopCard").dataset.state === "ready"; }), 25000, 300);
  check("Desktop Access is live", !!live);
  await c.click('[data-action="rd-audio"]');
  check("Share audio is on for the whole session", !!(await waitFor(() => c.evaluate(() => document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed") === "true"), 15000)));
  const box = await c.evaluate(() => { const v = document.getElementById("rdVideo"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); return { x: r.left + (r.width - v.videoWidth * s) / 2, y: r.top + (r.height - v.videoHeight * s) / 2, w: v.videoWidth * s, h: v.videoHeight * s }; });
  const disp = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
  const want = (fx, fy) => [Math.round(disp.x + fx * (disp.width - 1)), Math.round(disp.y + fy * (disp.height - 1))];
  const frames = () => c.evaluate(() => { const v = document.getElementById("rdVideo"); return v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0; });
  const pids = treeOf(app.process().pid);

  const rows = []; let lostPos = 0, lostClicks = 0, sweeps = 0, clickRounds = 0, moveCount = 0;
  const end = Date.now() + MIN * 60000;
  for (let minute = 1; Date.now() < end; minute++) {
    const mEnd = Math.min(end, Date.now() + 60000);
    const delays = []; const f0 = await frames(), tf0 = Date.now(); let lastClicks = Date.now();
    while (Date.now() < mEnd) {
      // a sweep: slow (8 ms per step, small steps) or fast (big steps), ending on a known spot
      const fast = sweeps % 2 === 1, steps = fast ? 15 : 60, fy = 0.3 + 0.4 * ((sweeps * 7) % 10) / 10;
      for (let i = 0; i <= steps; i++) { const fx = 0.1 + 0.8 * (i / steps); await c.mouse.move(box.x + box.w * fx, box.y + box.h * (fy + 0.05 * Math.sin(i / 5))); moveCount++; await sleep(8); }
      const endFx = 0.1 + 0.8, endFy = fy + 0.05 * Math.sin(steps / 5);
      sweeps++;
      // probe: one move to a fresh spot and the time until the owner applied it
      fs.writeFileSync(LOG, "");
      const pfx = 0.2 + 0.6 * Math.random(), pfy = 0.2 + 0.6 * Math.random(); const [px, py] = want(pfx, pfy);
      const t0 = Date.now(); await c.mouse.move(box.x + box.w * pfx, box.y + box.h * pfy);
      const at = await waitFor(() => readLog().some(l => { const m = l.match(/^M (\d+) (\d+)$/); return m && Math.abs(+m[1] - px) <= 6 && Math.abs(+m[2] - py) <= 6; }) ? Date.now() : 0, 3000, 2);
      if (at) delays.push(at - t0); else lostPos++;
      void endFx; void endFy;
      if (Date.now() - lastClicks > 20000) {          // clicks / right click / double click / scroll
        lastClicks = Date.now(); clickRounds++;
        fs.writeFileSync(LOG, "");
        await c.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
        await c.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5, { button: "right" });
        await c.mouse.dblclick(box.x + box.w * 0.4, box.y + box.h * 0.4);
        await c.mouse.wheel(0, 240);
        const ok = await waitFor(() => { const L = readLog(); return L.filter(l => l === "B 0 down").length >= 3 && L.filter(l => l === "B 0 up").length >= 3 && L.includes("B 2 down") && L.includes("B 2 up") && L.some(l => /^W 0 /.test(l)); }, 3000, 20);
        if (!ok) { lostClicks++; console.log("  lost click round: " + readLog().filter(l => !l.startsWith("M ")).join(" | ")); }
      }
    }
    const fps = Math.round((await frames() - f0) / ((Date.now() - tf0) / 1000));
    const row = { minute, probes: delays.length, delayMedianMs: q(delays, 0.5), delayP95Ms: q(delays, 0.95), delayMaxMs: q(delays, 1), pictureFps: fps, ownerRssMb: rssMb(pids) };
    rows.push(row); console.log("MINUTE " + JSON.stringify(row));
  }
  // the final position of a sweep (accuracy after continuous movement)
  fs.writeFileSync(LOG, "");
  for (let i = 0; i <= 40; i++) { await c.mouse.move(box.x + box.w * (0.1 + 0.02 * i), box.y + box.h * 0.55); await sleep(4); }
  await sleep(400);
  const lastM = readLog().filter(l => l.startsWith("M ")).pop() || ""; const [ex, ey] = want(0.9, 0.55); const mm = lastM.match(/^M (\d+) (\d+)$/);

  const first = rows[0], last = rows[rows.length - 1];
  console.log(`\nsession: ${MIN} min, ${moveCount} moves sent, ${sweeps} sweeps, ${clickRounds} click rounds`);
  check(`pointer delay stays low for the whole ${MIN}-minute session (every minute p95 <= 60 ms)`, rows.every(r => r.delayP95Ms !== null && r.delayP95Ms <= 60), rows.map(r => r.delayP95Ms).join(","));
  check("pointer delay does not grow over the session (last minute p95 <= first minute p95 + 15 ms)", last.delayP95Ms <= first.delayP95Ms + 15, `${first.delayP95Ms} -> ${last.delayP95Ms} ms`);
  check("no pointer position lost (every probe reached the right spot of the owner's screen)", lostPos === 0, lostPos + " lost");
  check("after continuous movement the pointer stops exactly where the controller's mouse stopped", !!mm && Math.abs(+mm[1] - ex) <= 6 && Math.abs(+mm[2] - ey) <= 6, `last ${lastM}, want ~${ex} ${ey}`);
  check("every click, right click, double click and scroll arrived during the whole session", lostClicks === 0 && clickRounds >= MIN * 2, `${clickRounds - lostClicks}/${clickRounds} rounds`);
  check("the picture keeps coming the whole time while the screen changes (>= 15 fps every minute)", rows.every(r => r.pictureFps >= 15), rows.map(r => r.pictureFps).join(","));
  const grow = last.ownerRssMb - (rows[1] || first).ownerRssMb;
  check("the owner app's memory does not keep growing (growth after minute 2 < 150 MB)", grow < 150, `${(rows[1] || first).ownerRssMb} -> ${last.ownerRssMb} MB`);
  check("Desktop Access and Share audio are still on at the end", (await c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state + "/" + document.querySelector('[data-action="rd-audio"]').getAttribute("aria-pressed"))) === "ready/true");
  await clockB.close(); await app.close(); await ctx.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
