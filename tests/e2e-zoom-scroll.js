// Session 8, Issue 2: Chrome Access input must land where the controller points, also when the owner's tab is zoomed,
// and scrolling must work up and down, on the page and inside a scrollable panel (like a web app's side list).
// The page used: a right-side scrollable panel and a button near the bottom-right corner (the area that is missed when
// positions are scaled with the wrong unit). Zoom 100 %, 150 % and 75 % (chrome.tabs.setZoom on the owner's tab).
// Real backend + real extension + real Chrome. Needs CHROME_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
process.env.ACCESS_REQUESTS_PER_10_MIN = "100";
const path = require("path");
const http = require("http");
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
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Panel Page</title><style>
body{margin:0;height:3000px;font-family:sans-serif;background:linear-gradient(#fff,#ccd)}
#panel{position:fixed;left:55%;top:8%;width:40%;height:60vh;overflow:auto;border:2px solid #446;background:#eef}
#panel div{height:3000px;background:repeating-linear-gradient(#eef 0 40px,#dde 40px 80px)}
#rb{position:fixed;left:82%;top:82%;width:14%;height:10%;font-size:16px}
</style></head><body><div id="panel"><div>panel content</div></div><button id="rb">bottom-right</button>
<script>window.rbClicks=0;document.getElementById('rb').addEventListener('click',()=>window.rbClicks++)</script></body></html>`;

(async () => {
  const servers = await sites.start();
  const panelSrv = await new Promise(res => { const s = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(PAGE); }); s.listen(4002, "127.0.0.1", () => res(s)); });
  await sleep(400);
  const meeting = await makeMeeting("http://127.0.0.1:3000", harness, { owner: "d00000000000000000000001", requester: "d00000000000000000000002" });
  const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/clouddesk-zoom-" + Date.now(), {
    headless: false, executablePath: CHROME, viewport: { width: 1200, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, sites.HOST_RULES, "--no-sandbox"]
  });
  const token = jwt.sign({ id: "d00000000000000000000001" }, "test-secret");
  await ctx.addInitScript(t => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Owner Person"); } catch {} } }, token);
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const host = await ctx.newPage();
  await host.goto("http://localhost:3000/dashboard.html");
  await waitFor(async () => (await host.textContent("[data-ext-pill]")).includes("Installed"), 12000);
  const win = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:3000/*" }))[0].windowId);
  const tabId = await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://beta.test:4002/panel.html", active: false }).then(t => t.id), win);
  const page = await waitFor(() => ctx.pages().find(p => p.url().includes("beta.test:4002")), 8000);
  const call = (cmd, payload, t = 30000) => host.evaluate(([c, p, t]) => CloudDeskExtension.call(c, p, t).then(r => r, e => ({ error: e.message })), [cmd, payload, t]);
  const g = await meeting.grant();
  const s = await call("startSession", { grant: g.grant, token: g.token, level: 1 });
  check("Chrome Access session started", s && s.active === true, JSON.stringify(s).slice(0, 100));
  check("the panel page is the controlled tab", !!(await waitFor(async () => (await call("refresh", { sessionId: g.sid })).state === "live", 15000, 300)) && (await call("ping", {})).tabId === tabId);
  const send = events => call("input", { sessionId: g.sid, events });
  // what the controller sees: positions as a fraction of the picture = fraction of the tab's visible area
  const frac = sel => page.evaluate(sel => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height / 2) / innerHeight }; }, sel);

  for (const zoom of [1, 1.5, 0.75]) {
    const z = Math.round(zoom * 100) + " %";
    await sw.evaluate(([id, f]) => chrome.tabs.setZoom(id, f), [tabId, zoom]);
    await page.evaluate(() => { window.scrollTo(0, 0); document.getElementById("panel").scrollTop = 0; window.rbClicks = 0; });
    await sleep(1500);                                   // new frames at the new zoom
    await call("refresh", { sessionId: g.sid });
    await sleep(800);
    const b = await frac("#rb");
    await send([{ k: "mouse", type: "move", x: b.x, y: b.y, mods: 0 }, { k: "mouse", type: "down", x: b.x, y: b.y, button: "left", mods: 0 }, { k: "mouse", type: "up", x: b.x, y: b.y, button: "left", mods: 0 }]);
    check(`zoom ${z}: a click on the bottom-right button lands on it`, !!(await waitFor(() => page.evaluate(() => window.rbClicks === 1), 4000)), `at ${b.x.toFixed(2)},${b.y.toFixed(2)}`);
    const p = await frac("#panel");
    await send([{ k: "mouse", type: "move", x: p.x, y: p.y, mods: 0 }, { k: "mouse", type: "wheel", x: p.x, y: p.y, dx: 0, dy: 600, mods: 0 }]);
    const down = await waitFor(() => page.evaluate(() => { const t = document.getElementById("panel").scrollTop; return t > 100 ? t : 0; }), 4000);
    check(`zoom ${z}: wheel DOWN over the side panel scrolls the panel`, !!down, String(down));
    await send([{ k: "mouse", type: "wheel", x: p.x, y: p.y, dx: 0, dy: -600, mods: 0 }]);
    const up = await waitFor(() => page.evaluate(d => document.getElementById("panel").scrollTop < d - 100, down || 0), 4000);
    check(`zoom ${z}: wheel UP over the side panel scrolls it back up`, !!up);
    await send([{ k: "mouse", type: "wheel", x: 0.2, y: 0.5, dx: 0, dy: 700, mods: 0 }]);
    const pd = await waitFor(() => page.evaluate(() => (window.scrollY > 100 ? window.scrollY : 0)), 4000);
    check(`zoom ${z}: wheel DOWN on the page scrolls the page`, !!pd, String(pd));
    await send([{ k: "mouse", type: "wheel", x: 0.2, y: 0.5, dx: 0, dy: -700, mods: 0 }]);
    check(`zoom ${z}: wheel UP on the page scrolls it back`, !!(await waitFor(() => page.evaluate(y => window.scrollY < y, pd), 4000)));
  }
  await meeting.end(g.sid);
  console.log(`\n${pass}/${pass + fail} checks passed`);
  meeting.stop();
  await ctx.close();
  panelSrv.close();
  Object.values(servers).forEach(s => s.close());
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("ZOOM/SCROLL E2E crashed:", e); process.exit(2); });
