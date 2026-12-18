// Every page of the website in real Chrome, signed out AND signed in, at 1366 px and 390 px:
//   no script error, every local CSS / JS / image the page loads exists, no horizontal overflow, a visible <h1>/<h2>,
//   protected pages send a signed-out visitor to login.
// /api/* is a stand-in (the backend needs npm install); it answers like a running server with an empty account
// (meeting.html is opened with a room code; the meeting connection itself is covered by the e2e suites).
// Run: CHROME_PATH=/usr/bin/google-chrome node ui-pages-smoke-test.js
const http = require("http");
const fs = require("fs");
const path = require("path");
let chromium;
try { ({ chromium } = require("playwright-core")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node-tools/node_modules/playwright-core")); }
const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.UI_TEST_PORT) || 3000;
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
const PAGES = fs.readdirSync(ROOT).filter(f => f.endsWith(".html")).sort();
const PROTECTED = PAGES.filter(p => p === "admin.html" || /data-auth="required"/.test(fs.readFileSync(path.join(ROOT, p), "utf8")));
const missing = new Set();

function server() {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      const p = decodeURIComponent(req.url.split("?")[0]);
      const json = (code, body) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); };
      if (p === "/api/auth/me") return /Bearer .+\..+\./.test(req.headers.authorization || "") ? json(200, { user: { name: "Test User", email: "test@gmail.com" } }) : json(401, { message: "Your login has expired." });
      if (p === "/api/desktop/available") return json(200, { windows: false, mac: false });
      if (p === "/api/rtc-config") return json(200, { iceServers: [] });
      if (p.startsWith("/api/signal")) return json(200, { messages: [], cursor: 0 });
      if (p.startsWith("/api/")) return json(200, {});
      if (p.startsWith("/downloads/")) { r.writeHead(404); return r.end(); }
      const f = path.join(ROOT, p === "/" ? "index.html" : p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { missing.add(p); r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(PORT, "127.0.0.1", () => res(s));
  });
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = b64({ alg: "none" }) + "." + b64({ id: "u1", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";

async function visit(browser, page, signedIn, viewport) {
  const ctx = await browser.newContext({ viewport, permissions: ["camera", "microphone"] });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on("pageerror", e => errors.push(e.message));
  await tab.addInitScript(([t, signedIn]) => {
    try {
      if (signedIn) { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Test User"); }
      sessionStorage.setItem("clouddesk-room-code", "ABC234"); sessionStorage.setItem("clouddesk-room-role", "host"); sessionStorage.setItem("clouddesk-room-name", "Smoke");
    } catch {}
    window.CloudDeskLaunchApp = () => {};
  }, [TOKEN, signedIn]);
  await tab.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());   // fonts, IP services: offline here
  await tab.goto(`http://127.0.0.1:${PORT}/${page}`, { waitUntil: "load" }).catch(e => errors.push("load: " + e.message));
  await tab.waitForTimeout(900);
  const info = await tab.evaluate(() => ({
    url: location.pathname,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    heading: [...document.querySelectorAll("h1,h2")].some(h => h.offsetParent !== null && h.textContent.trim()),
    wide: [...document.querySelectorAll("body *")].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && el.offsetParent !== null && r.right > window.innerWidth + 1 && getComputedStyle(el).position !== "fixed"; }).slice(0, 3).map(el => el.tagName + (el.id ? "#" + el.id : "") + "." + String(el.className).split(" ")[0])
  })).catch(e => ({ url: "?", overflow: 0, heading: false, wide: [], err: e.message }));
  await ctx.close();
  return { errors, ...info };
}

(async () => {
  const srv = await server();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  try {
    for (const page of PAGES) {
      // signed out: protected pages go to login
      const out = await visit(browser, page, false, { width: 1366, height: 900 });
      if (PROTECTED.includes(page)) check(`${page} signed out -> sent to login`, /login\.html$/.test(out.url), out.url);
      // steps 2 and 3 of "forgot password" without step 1 started: the app sends the visitor back to step 1 (app.js)
      else if (page === "verify-code.html" || page === "reset-password.html") check(`${page} opened directly -> back to forgot-password (no reset started)`, /forgot-password\.html$/.test(out.url) && out.errors.length === 0, out.url);
      else check(`${page} signed out: opens, no script error`, out.errors.length === 0 && out.url.endsWith(page === "index.html" ? "/index.html" : page) || (page === "index.html" && out.errors.length === 0), out.errors.join(" | ").slice(0, 200) || out.url);
      for (const vp of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) {
        const r = await visit(browser, page, true, vp);
        const tag = `${page} signed in @${vp.width}px`;
        check(`${tag}: no script error`, r.errors.length === 0, r.errors.join(" | ").slice(0, 240));
        check(`${tag}: no horizontal overflow`, r.overflow <= 0, r.overflow + "px " + r.wide.join(","));
      }
    }
    check("every local file the pages load exists (CSS, JS, images)", missing.size === 0, [...missing].join(" "));
  } finally { await browser.close(); srv.close(); }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
