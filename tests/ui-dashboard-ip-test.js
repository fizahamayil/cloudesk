// 2.1.0 update, checked in real Google Chrome (no backend needed):
//  - Dashboard: ONE "Open Desktop App" button, in its own Desktop section ABOVE the Chrome extension section; it hands
//    a clouddesk:// link (with a one-time login code) to the operating system; hidden inside the desktop app.
//  - IP addresses: the page's real lookup code lists IPv4 + IPv6, handles a failed lookup, refreshes, never invents.
// The site's own files are served from this project; /api/* answers and the IP lookup services are stand-ins.
// Run: CHROME_PATH=/usr/bin/google-chrome node ui-dashboard-ip-test.js
const http = require("http");
const fs = require("fs");
const path = require("path");
let chromium;
try { ({ chromium } = require("playwright-core")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node-tools/node_modules/playwright-core")); }
const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.UI_TEST_PORT) || 3000;   // port 3000 = the page talks to its own origin for /api
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

const api = { handoffOk: true, handoffCalls: 0 };
function server() {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      const p = decodeURIComponent(req.url.split("?")[0]);
      const json = (code, body) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); };
      if (p === "/api/auth/me") return json(200, { user: { name: "Test User", email: "test@gmail.com" } });
      if (p === "/api/auth/handoff" && req.method === "POST") { api.handoffCalls++; return api.handoffOk ? json(200, { code: "one-time-" + api.handoffCalls }) : json(500, { message: "down" }); }
      if (p === "/api/desktop/available") return json(200, { windows: null });
      if (p.startsWith("/api/")) return json(200, {});
      const f = path.join(ROOT, p === "/" ? "index.html" : p);
      if (!f.startsWith(ROOT) || !/\.(html|js|css|png)$/.test(f) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(PORT, "127.0.0.1", () => res(s));
  });
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = b64({ alg: "none" }) + "." + b64({ id: "u1", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";

async function newPage(browser, { inApp = false, ips = {} } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(([token, inApp]) => {
    try { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", token); localStorage.setItem("clouddesk-user", "Test User"); } catch {}
    window.__links = [];
    window.CloudDeskLaunchApp = u => window.__links.push(u);           // what Chrome would hand to Windows
    if (inApp) window.CloudDeskDesktop = { isApp: true, platform: "win32" };
  }, [TOKEN, inApp]);
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  // the IP lookup services (the sandbox this runs in has no internet): answer, fail, or garbage per test
  await page.route(/^https:\/\/(api4\.ipify\.org|api6\.ipify\.org|api\.ipify\.org|ipwho\.is)\//, r => {
    const host = new URL(r.request().url()).host;
    const a = ips[host];
    if (!a) return r.abort("internetdisconnected");
    return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify(a) });
  });
  return { ctx, page, errors };
}

(async () => {
  const srv = await server();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
  try {
    // ---------------- Dashboard
    let { ctx, page, errors } = await newPage(browser);
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
    await page.waitForSelector("#desktopSection");
    check("dashboard opens (signed in) without being sent to login", page.url().endsWith("/dashboard.html"), page.url());
    const layout = await page.evaluate(() => {
      const d = document.getElementById("desktopSection"), e = document.querySelector("[data-ext-status]");
      const vis = el => el && el.offsetParent !== null;
      const launchers = [...document.querySelectorAll("button, a")].filter(x => vis(x) && /open desktop app/i.test(x.textContent));
      return {
        before: !!(d && e && (d.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)),
        above: d.getBoundingClientRect().bottom <= e.getBoundingClientRect().top + 1,
        insideExt: !!e.querySelector("[data-action='launch-desktop'], #desktopSection"),
        launchers: launchers.length, sections: document.querySelectorAll("[data-desktop-download]").length,
        launchVisible: vis(document.getElementById("desktopLaunchBtn")),
        dlButtons: document.querySelectorAll("#desktopDownloadBtn").length
      };
    });
    check("the Desktop section comes before the Chrome extension section (not underneath it)", layout.before && layout.above, JSON.stringify(layout));
    check("the Desktop button is not inside the Chrome extension card", !layout.insideExt);
    check("exactly one visible 'Open Desktop App' button and one Desktop section", layout.launchers === 1 && layout.sections === 1 && layout.launchVisible, layout.launchers + " / " + layout.sections);
    check("still exactly one Download-for-Windows link (existing tests use #desktopDownloadBtn)", layout.dlButtons === 1);
    const extOk = await page.evaluate(() => !!document.querySelector("[data-ext-check]") && !!document.getElementById("extInstallLink") && document.querySelector("[data-ext-status]").offsetParent !== null);
    check("Chrome extension section unchanged and visible in Chrome", extOk);

    await page.click("#desktopLaunchBtn");
    await page.waitForFunction(() => window.__links.length > 0, null, { timeout: 5000 });
    let link = (await page.evaluate(() => window.__links))[0];
    let inner = ""; try { inner = new URL(link).searchParams.get("url") || ""; } catch {}
    check("click hands clouddesk://open?url=<this server>/dashboard.html?handoff=<one-time code> to the system", /^clouddesk:\/\/open\?url=/.test(link) && inner === `http://127.0.0.1:${PORT}/dashboard.html?handoff=one-time-1`, link);
    check("the one-time code was asked from the server with the login", api.handoffCalls === 1);
    check("button is busy while the app opens (no double launch)", await page.evaluate(() => document.getElementById("desktopLaunchBtn").disabled));
    await page.waitForFunction(() => !document.getElementById("desktopLaunchMsg").hidden && /installed|asked to open/.test(document.getElementById("desktopLaunchMsg").textContent), null, { timeout: 8000 });
    const msg = await page.evaluate(() => document.getElementById("desktopLaunchMsg").textContent);
    check("afterwards: a clear message (app asked to open, or how to install it)", /not installed|asked to open/.test(msg), msg.slice(0, 80));
    check("button usable again afterwards", !(await page.evaluate(() => document.getElementById("desktopLaunchBtn").disabled)));

    api.handoffOk = false;
    await page.click("#desktopLaunchBtn");
    await page.waitForFunction(() => window.__links.length > 1, null, { timeout: 5000 });
    link = (await page.evaluate(() => window.__links))[1];
    check("server cannot make a code: the app is still started / brought forward (clouddesk://open, no page)", link === "clouddesk://open", link);
    api.handoffOk = true;
    check("no script errors on the dashboard", errors.length === 0, errors.join(" | ").slice(0, 200));
    await ctx.close();

    ({ ctx, page, errors } = await newPage(browser, { inApp: true }));
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
    await page.waitForSelector("#desktopSection", { state: "attached" });
    await page.waitForTimeout(300);
    const inApp = await page.evaluate(() => ({ desk: document.getElementById("desktopSection").offsetParent !== null, ext: document.querySelector("[data-ext-status]").offsetParent !== null }));
    check("inside the desktop app: no Desktop launch button (you are already in it) and no extension card", !inApp.desk && !inApp.ext, JSON.stringify(inApp));
    await ctx.close();

    // ---------------- Hand-off redeem page text on the dashboard
    ({ ctx, page, errors } = await newPage(browser));
    await page.route("**/api/auth/handoff/redeem", r => r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "This link has expired. Go back to the CloudDesk app and try again.", code: "HANDOFF_EXPIRED" }) }));   // the real server's answer (backend/routes/auth.js)
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html?handoff=expired-code`);
    await page.waitForFunction(() => /expired/i.test(document.body.textContent), null, { timeout: 5000 });
    const red = await page.evaluate(() => ({ text: document.body.textContent.trim(), url: location.href }));
    check("dashboard hand-off: the code is removed from the address bar at once", !/handoff=/.test(red.url), red.url);
    check("dashboard hand-off: an expired code says so (and does not talk about a meeting in Chrome or going back to the app)", /Open Desktop App/.test(red.text) && !/meeting in Chrome|Go back to the CloudDesk app/.test(red.text), red.text.slice(0, 90));
    await ctx.close();

    // ---------------- IP addresses (the real page code)
    ({ ctx, page, errors } = await newPage(browser, { ips: {
      "api4.ipify.org": { ip: "198.51.100.7" }, "api6.ipify.org": { ip: "2001:db8:abcd::7" },
      "ipwho.is": { success: true, ip: "2001:db8:abcd::7", country: "Pakistan", flag: { emoji: "🇵🇰" } } } }));
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
    await page.waitForFunction(() => window.CloudDesk && window.CloudDesk.ips);
    let st = await page.evaluate(() => window.CloudDesk.ips.lookup(true));
    check("Chrome: both public addresses are detected (IPv4 + IPv6)", st.state === "ok" && st.list.map(x => x.ip + "/" + x.family).join() === "198.51.100.7/IPv4,2001:db8:abcd::7/IPv6", JSON.stringify(st.list));
    let html = await page.evaluate(s => window.CloudDesk.ips.label(s), st);
    check("Chrome: the label lists every address with family and country", /198\.51\.100\.7/.test(html) && /2001:db8:abcd::7/.test(html) && /IPv4/.test(html) && /IPv6/.test(html) && /Pakistan/.test(html), html.replace(/<[^>]+>/g, "").slice(0, 120));
    check("Chrome: a browser never reports local network addresses", st.local.length === 0);
    await ctx.close();

    ({ ctx, page, errors } = await newPage(browser, { ips: {} }));                         // offline
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
    await page.waitForFunction(() => window.CloudDesk && window.CloudDesk.ips);
    st = await page.evaluate(() => window.CloudDesk.ips.lookup(true));
    html = await page.evaluate(s => window.CloudDesk.ips.label(s), st);
    check("offline: state error, no address invented", st.state === "error" && st.list.length === 0, JSON.stringify(st));
    check("offline: the panel says the address is not available and why", /not available/.test(html) && /could not be looked up/.test(html), html.replace(/<[^>]+>/g, ""));
    const loading = await page.evaluate(() => window.CloudDesk.ips.label({ state: "loading", list: [] }));
    check("while looking up: a loading text", /looking up/.test(loading));
    // refresh after the connection comes back: the failure was not cached
    await page.unroute(/^https:\/\/(api4\.ipify\.org|api6\.ipify\.org|api\.ipify\.org|ipwho\.is)\//);
    await page.route(/^https:\/\/(api4\.ipify\.org|api6\.ipify\.org|api\.ipify\.org|ipwho\.is)\//, r => {
      const host = new URL(r.request().url()).host;
      if (host === "api4.ipify.org") return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ ip: "203.0.113.9" }) });
      return r.abort("internetdisconnected");
    });
    st = await page.evaluate(() => window.CloudDesk.ips.lookup(false));
    check("refresh after a failure looks up again (IPv4 only network: no fake IPv6)", st.state === "ok" && st.list.length === 1 && st.list[0].ip === "203.0.113.9", JSON.stringify(st.list));

    // what arrives from the other person's page
    const peer = await page.evaluate(() => ({
      multi: window.CloudDesk.ips.fromPeer({ ownerIps: [{ ip: "198.51.100.7", country: "X" }, { ip: "2001:db8::1" }, { ip: "<img src=x onerror=alert(1)>" }, { ip: "999.1" }] }),
      old: window.CloudDesk.ips.fromPeer({ ownerIp: { ip: "198.51.100.8", country: "Y", flag: "" } }),
      failed: window.CloudDesk.ips.fromPeer({ ownerIps: [], ownerIpErr: "no internet" }),
      waiting: window.CloudDesk.ips.fromPeer({ ownerIps: [] }),
      none: window.CloudDesk.ips.fromPeer({})
    }));
    check("peer: all valid addresses kept, junk / script text dropped", peer.multi.list.map(x => x.ip).join() === "198.51.100.7,2001:db8::1" && peer.multi.state === "ok", JSON.stringify(peer.multi.list.map(x => x.ip)));
    check("peer: an older CloudDesk that sends one ownerIp still works", peer.old.state === "ok" && peer.old.list[0].ip === "198.51.100.8");
    check("peer: the owner's failed lookup is shown as an error, an empty list while waiting as loading", peer.failed.state === "error" && peer.failed.error === "no internet" && peer.waiting.state === "loading" && peer.none === null);
    const esc = await page.evaluate(() => window.CloudDesk.ips.label({ state: "error", list: [], error: "<b>x</b>" }));
    check("error text from the other side is escaped", !/<b>x<\/b>/.test(esc) && /&lt;b&gt;/.test(esc), esc);
    check("no script errors during the IP checks", errors.length === 0, errors.join(" | ").slice(0, 200));
    await ctx.close();

    // ---------------- in the desktop app the page uses the app's detector (desktop/src/net/ip-info.js)
    ({ ctx, page, errors } = await newPage(browser, { inApp: true, ips: { "api4.ipify.org": { ip: "198.51.100.99" } } }));
    await page.addInitScript(() => {
      window.__ipCalls = [];
      window.CloudDeskDesktop.ipInfo = force => { window.__ipCalls.push(force); return Promise.resolve({ ok: true, public: [{ ip: "198.51.100.20", family: "IPv4", country: "PK" }, { ip: "2001:db8::20", family: "IPv6" }], local: [{ ip: "192.168.1.20", family: "IPv4", iface: "Wi-Fi" }], error: "" }); };
    });
    await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
    await page.waitForFunction(() => window.CloudDesk && window.CloudDesk.ips);
    st = await page.evaluate(() => window.CloudDesk.ips.lookup(true));
    const calls = await page.evaluate(() => window.__ipCalls);
    check("app: the page asks the app (not the browser lookup) and passes refresh=force", calls.length === 1 && calls[0] === true && st.list.map(x => x.ip).join() === "198.51.100.20,2001:db8::20", JSON.stringify(calls) + " " + st.list.map(x => x.ip).join());
    check("app: local network address is listed for this computer only", st.local.length === 1 && st.local[0].ip === "192.168.1.20" && st.local[0].iface === "Wi-Fi");
    await ctx.close();

    // ---------------- meeting page markup
    const meeting = fs.readFileSync(path.join(ROOT, "meeting.html"), "utf8");
    check("meeting page: a refresh button in BOTH Network panels (Chrome Access and Desktop Access)", (meeting.match(/data-action="ip-refresh"/g) || []).length === 2 && /id="rbNet"[\s\S]*ip-refresh[\s\S]*id="rdNet"[\s\S]*ip-refresh/.test(meeting));
  } finally {
    await browser.close();
    srv.close();
  }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
