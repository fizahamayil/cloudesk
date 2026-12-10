// Session 8, Issue 3: Chrome Access must not depend on the owner's computer clock matching the server's.
// Real case: the server runs on one PC (behind the DevTunnel); the owner's Chrome runs on another PC whose clock is a
// few minutes off. Before the fix the extension compared the server's "start within 60 s" time with its own clock, so
// every approval looked expired ("The approval has expired") -> access worked in one direction only.
// Here the extension's clock (Date.now in its service worker) is moved 5 minutes ahead and 5 minutes behind; a
// server-approved session must still start, and the security checks must still hold (an approval the SERVER considers
// expired is refused, a used approval cannot start again, a forged one is refused).
// Real backend + real extension + real Chrome. Needs CHROME_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
process.env.ACCESS_REQUESTS_PER_10_MIN = "100";
process.env.ACCESS_START_SECONDS = "3";            // the server's start deadline, short so "too late" can be tested
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const makeMeeting = require(path.join(__dirname, "access-helper.js"));
const EXT = path.resolve(__dirname, "../extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }

(async () => {
  const servers = await sites.start();
  await sleep(500);
  const meeting = await makeMeeting("http://127.0.0.1:3000", harness, { owner: "c00000000000000000000001", requester: "c00000000000000000000002" });
  const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/clouddesk-skew-" + Date.now(), {
    headless: false, executablePath: CHROME, viewport: { width: 1200, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, sites.HOST_RULES, "--no-sandbox"]
  });
  const token = jwt.sign({ id: "c00000000000000000000001" }, "test-secret");
  await ctx.addInitScript(t => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Owner Person"); } catch {} } }, token);
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const host = await ctx.newPage();
  await host.goto("http://localhost:3000/dashboard.html");
  await waitFor(async () => (await host.textContent("[data-ext-pill]")).includes("Installed"), 12000);
  const win = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:3000/*" }))[0].windowId);
  await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://alpha.test:4000/alpha.html", active: false }), win);
  const call = (cmd, payload, t = 30000) => host.evaluate(([c, p, t]) => CloudDeskExtension.call(c, p, t).then(r => r, e => ({ error: e.message })), [cmd, payload, t]);
  // move the extension's clock (only Date.now in its service worker; the server keeps the real time)
  const skew = ms => sw.evaluate(ms => { if (!self.__realNow) self.__realNow = Date.now; self.__skew = ms; Date.now = () => self.__realNow() + self.__skew; }, ms);

  for (const [label, ms] of [["5 minutes AHEAD", 5 * 60e3], ["5 minutes BEHIND", -5 * 60e3]]) {
    await skew(ms);
    const g = await meeting.grant();
    const s = await call("startSession", { grant: g.grant, token: g.token, level: 1 });
    check(`owner's clock ${label}: a server-approved Chrome Access starts`, s && s.active === true && !s.error, JSON.stringify(s).slice(0, 140));
    check(`owner's clock ${label}: the server shows the session Active`, (await waitFor(async () => (await meeting.state(g.sid)) === "active", 5000)) === true || (await meeting.state(g.sid)) === "active");
    await sleep(2500);                                  // a few of the extension's own time checks run
    const st = await call("ping", {});
    check(`owner's clock ${label}: it is NOT stopped as "time limit reached" by the wrong clock`, st && st.active === true, JSON.stringify(st).slice(0, 140));
    await meeting.end(g.sid);                           // the server ends it; the extension stops by itself
    const stopped = await waitFor(async () => { const p = await call("ping", {}); return p && p.active === false; }, 20000, 400);
    check(`owner's clock ${label}: ended on the server -> the extension stops by itself`, !!stopped);
    // the same approval can never start again (server state machine)
    const again = await call("startSession", { grant: g.grant, token: g.token, level: 1 });
    check(`owner's clock ${label}: a used approval cannot start again`, !!again.error, (again.error || "").slice(0, 100));
  }

  // the server's own deadline still applies (approval used too late, judged by the SERVER clock)
  await skew(0);
  const late = await meeting.grant();
  await sleep(4500);                                    // ACCESS_START_SECONDS = 3
  const r = await call("startSession", { grant: late.grant, token: late.token, level: 1 });
  check("an approval started after the server's deadline is refused", !!r.error && r.active !== true, (r.error || JSON.stringify(r)).slice(0, 120));
  // a modified approval is still refused (signature)
  const g3 = await meeting.grant();
  const p3 = JSON.parse(Buffer.from(g3.grant.payload, "base64url").toString());
  const forged = { payload: Buffer.from(JSON.stringify({ ...p3, exp: p3.exp + 9e9 })).toString("base64url"), sig: g3.grant.sig };
  const f = await call("startSession", { grant: forged, token: g3.token, level: 1 });
  check("a forged approval is still refused", !!f.error && /verif|signature|not valid/i.test(f.error), (f.error || "").slice(0, 100));
  await meeting.end(g3.sid);

  console.log(`\n${pass}/${pass + fail} checks passed`);
  meeting.stop();
  await ctx.close();
  Object.values(servers).forEach(s => s.close());
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("CLOCK SKEW E2E crashed:", e); process.exit(2); });
