// 2.4.0 Admin console in a REAL browser with MANY running meetings (default 1500, MEETINGS=n to change):
// every active meeting is reachable (pager: first page -> last page), search by code / participant name, Ended filter,
// meetings starting / ending while the admin watches, page memory with the list refreshing, and the phone layout.
// The meetings are simulated clients (HTTP, like the pages) - no cameras: only the admin console is a real browser.
// Needs CHROME_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const CHROME = process.env.CHROME_PATH;
if (!CHROME) throw new Error("Set CHROME_PATH.");
const N = Number(process.env.MEETINGS || 1500);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 20000, step = 300) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const ipOf = t => "10.9." + (users.indexOf(t) >>> 8 & 255) + "." + (users.indexOf(t) & 255);   // one address per simulated user (as on a real network)
function call(method, p, { user, body } = {}) {
  const admin = p.startsWith("/api/admin/") ? { Authorization: "Bearer " + harness.adminLogin() } : {};   // the admin account's CloudDesk login
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const r = http.request({ host: "127.0.0.1", port: 3000, path: p, method, agent, headers: { ...admin, ...(data.length ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...(user ? { Authorization: "Bearer " + user, "X-Forwarded-For": ipOf(user) } : {}) } }, res => { const parts = []; res.on("data", c => parts.push(c)); res.on("end", () => { let j = {}; try { j = JSON.parse(Buffer.concat(parts)); } catch {} resolve({ status: res.statusCode, body: j }); }); });
    r.on("error", reject); r.end(data);
  });
}
const users = [];
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } })); }

(async () => {
  await sleep(800);
  const setup = await call("POST", "/api/admin/setup", { body: { username: "site.owner", password: "Str0ng#Owner-Pass", name: "Owner" } });
  const A = setup.body.token;
  for (let i = 0; i < 50; i++) { const id = "b" + String(i).padStart(23, "0"); harness.userStore.push({ _id: id, name: "U" + i, email: `b${i}@example.com`, subscriptionStatus: "active", premiumUntil: new Date(Date.now() + 30 * 86400e3) }); users.push(jwt.sign({ id }, "test-secret")); }
  const people = [];                                   // [token, code, pid]
  const join = async i => {
    const code = "SC" + String(i).padStart(5, "0");
    harness.roomStore.push({ _id: "sc" + i, name: "Meeting " + i, code, options: {}, ownerId: "x" });
    for (const [pid, name, t] of [["h" + i, "Host " + i, users[i % 50]], ["g" + i, "Guest " + i, users[(i + 7) % 50]]]) {
      await call("POST", "/api/signal/" + code, { user: t, body: { type: "peer-join", sender: pid, data: { name, participantId: pid, role: "guest" } } });
      people.push([t, code, pid]);
    }
  };
  const t0 = Date.now();
  await pool(Array.from({ length: N }, (_, i) => i), 48, join);
  console.log(`      ${N} meetings / ${people.length} participants joined in ${Date.now() - t0} ms`);
  let alive = true, gone = new Set();
  (async () => { while (alive) { await pool(people.filter(p => !gone.has(p[1])), 48, ([t, code, pid]) => call("GET", `/api/signal/${code}?me=${pid}&after=999999`, { user: t })); await sleep(6000); } })();   // keep everyone "in the meeting"
  await sleep(1500);

  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "cd-disc-")), { headless: false, executablePath: CHROME, viewport: { width: 1360, height: 900 }, args: ["--no-sandbox", "--enable-precise-memory-info"] });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(([t, u]) => { if (location.origin === "http://localhost:3000") { localStorage.setItem("clouddesk-admin-token", t); sessionStorage.setItem("clouddesk-token", u); sessionStorage.setItem("clouddesk-user", "Site Admin"); } }, [A, harness.adminLogin()]);
  const a = await ctx.newPage();
  const errors = []; a.on("pageerror", e => errors.push(e.message));
  await a.goto("http://localhost:3000/admin#monitoring");
  const info = await waitFor(async () => { const t = await a.innerText("#monPageInfo"); return /of \d+/.test(t) ? t : ""; }, 20000);
  check(`the admin sees ALL ${N} active meetings counted (no fixed limit)`, new RegExp(`of ${N} ·`).test(info) && new RegExp(`^${N} active`).test(await a.innerText("#monCount")), info + " / " + await a.innerText("#monCount"));
  check("only one page of cards is drawn (24), not thousands", (await a.$$eval("#monGrid .mon-card", c => c.length)) === 24);
  const pages = Math.ceil(N / 24);
  // walk every page with Next and collect every code
  const seen = new Set();
  const tw = Date.now();
  for (let p = 1; p <= pages; p++) {
    const codes = await a.$$eval("#monGrid .mon-card", c => c.map(x => x.dataset.code));
    codes.forEach(c => seen.add(c));
    if (p < pages) { const before = await a.innerText("#monPageInfo"); await a.click("#monNext"); await waitFor(async () => (await a.innerText("#monPageInfo")) !== before, 8000, 100); }
  }
  check(`walking Next through all ${pages} pages reaches every one of the ${N} meetings`, seen.size === N, `${seen.size} seen in ${Date.now() - tw} ms`);
  check("the last page is reachable and Next is disabled there", await a.$eval("#monNext", b => b.disabled) && new RegExp(`page ${pages} of ${pages}`).test(await a.innerText("#monPageInfo")), await a.innerText("#monPageInfo"));
  // page size
  await a.selectOption("#monPageSize", "96");
  check("larger pages (96 per page) work", !!(await waitFor(async () => (await a.$$eval("#monGrid .mon-card", c => c.length)) === 96, 8000)));
  // search
  const far = "SC" + String(N - 3).padStart(5, "0");
  await a.fill("#monSearch", far);
  check("search by meeting code finds a meeting from the last page", !!(await waitFor(async () => { const c = await a.$$eval("#monGrid .mon-card", x => x.map(y => y.dataset.code)); return c.length === 1 && c[0] === far; }, 8000)));
  await a.fill("#monSearch", "Guest " + (N - 10));
  check("search by participant name finds it", !!(await waitFor(async () => (await a.$$eval("#monGrid .mon-card", x => x.map(y => y.dataset.code))).includes("SC" + String(N - 10).padStart(5, "0")), 8000)));
  await a.fill("#monSearch", "");
  // meetings end + a new one starts while the admin watches
  const ending = ["SC00000", "SC00001", "SC00002"];
  for (const cd of ending) { gone.add(cd); for (const [t, code, pid] of people.filter(p => p[1] === cd)) await call("POST", "/api/signal/" + code, { user: t, body: { type: "peer-left", sender: pid, data: {} } }); }
  await join(N + 100);
  const upd = await waitFor(async () => new RegExp(`^${N - 3 + 1} active`).test(await a.innerText("#monCount")) ? await a.innerText("#monCount") : "", 15000);
  check("the list updates by itself: 3 meetings ended, 1 started (active count follows)", !!upd, await a.innerText("#monCount"));
  await a.click('[data-mfilter="ended"]');
  check("the Ended filter shows the meetings that just ended", !!(await waitFor(async () => { const c = await a.$$eval("#monGrid .mon-card.is-ended", x => x.map(y => y.dataset.code)); return ending.every(e => c.includes(e)); }, 8000)));
  await a.click('[data-mfilter="active"]');
  // memory while the list refreshes every 3 s
  await a.selectOption("#monPageSize", "24");
  const heap = () => a.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0);
  await sleep(3000);
  const h0 = await heap(); await sleep(30000); const h1 = await heap();
  console.log(`      admin page JS heap ${(h0 / 1048576).toFixed(1)} MB -> ${(h1 / 1048576).toFixed(1)} MB after 30 s of refreshing ${N} meetings`);
  check("admin page memory stays small with the large list (JS heap < 40 MB, no big growth in 30 s)", h1 > 0 && h1 < 40 * 1048576 && h1 - h0 < 8 * 1048576, `${(h0 / 1048576).toFixed(1)} -> ${(h1 / 1048576).toFixed(1)} MB`);
  const t1 = Date.now(); const r = await a.evaluate(async () => { const t = Date.now(); const x = await fetch("/api/admin/monitor/meetings?page=1&pageSize=24&status=active", { headers: { "X-Admin-Token": localStorage.getItem("clouddesk-admin-token"), Authorization: "Bearer " + sessionStorage.getItem("clouddesk-token") } }); await x.json(); return Date.now() - t; });
  console.log(`      one list refresh with ${N} meetings: ${r} ms`);
  // phone layout
  await a.setViewportSize({ width: 390, height: 844 });
  await sleep(1200);
  const o = await a.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: innerWidth, pager: !document.getElementById("monPager").hidden }));
  check("phone layout: pager visible, no sideways scrolling", o.pager && o.sw <= o.w + 1, JSON.stringify(o));
  check("no JavaScript errors", errors.length === 0, errors.join(" | "));
  alive = false;
  console.log(`\n${pass}/${pass + fail} checks passed`);
  await ctx.close().catch(() => {});
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
