// Full-page screenshots of every website page (light, dark, mobile) for UI review.
// Same stand-in API as ui-pages-smoke-test.js, so no database is needed.
// Run: CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node ui-screenshots.js <label>
//   -> screenshots/<label>/<page>[-dark|-mobile].png
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.UI_TEST_PORT) || 3011;
const LABEL = process.argv[2] || "current";
const ONLY = process.argv[3] ? process.argv[3].split(",") : null;
const OUT = process.env.SHOT_DIR ? path.join(process.env.SHOT_DIR, LABEL) : path.join(ROOT, "screenshots", LABEL);   // SHOT_DIR: keep review shots outside the repo
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const PAGES = fs.readdirSync(ROOT).filter(f => f.endsWith(".html") && (!ONLY || ONLY.includes(f.replace(".html", "")))).sort();

function server() {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      const p = decodeURIComponent(req.url.split("?")[0]);
      const json = (code, body) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); };
      if (p === "/api/auth/me") return /Bearer .+\..+\./.test(req.headers.authorization || "") ? json(200, { user: { name: "Test User", email: "test@gmail.com" } }) : json(401, {});
      if (p === "/api/desktop/available") return json(200, { windows: true, mac: false, file: "CloudDesk-Setup-2.5.0.exe", size: 98000000, version: "2.5.0", sha256: "0".repeat(64) });
      if (p === "/api/rtc-config") return json(200, { iceServers: [] });
      if (p.startsWith("/api/signal")) return json(200, { messages: [], cursor: 0 });
      if (p.startsWith("/api/")) return json(200, {});
      const f = path.join(ROOT, p === "/" ? "index.html" : p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(PORT, "127.0.0.1", () => res(s));
  });
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = b64({ alg: "none" }) + "." + b64({ id: "u1", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";
const SIGNED_OUT = new Set(["login.html", "signup.html", "forgot-password.html", "verify-code.html", "reset-password.html", "index.html", "admin.html"]);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await server();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  try {
    for (const page of PAGES) {
      for (const [suffix, vp, theme] of [["", { width: 1440, height: 900 }, "light"], ["-dark", { width: 1440, height: 900 }, "dark"], ["-mobile", { width: 390, height: 844 }, "light"]]) {
        const ctx = await browser.newContext({ viewport: vp, permissions: ["camera", "microphone"], reducedMotion: "reduce" });   // full-page shots: show the scroll-reveal sections
        const tab = await ctx.newPage();
        await tab.addInitScript(([t, signedIn, theme]) => {
          try {
            localStorage.setItem("clouddesk-theme", theme); localStorage.setItem("clouddesk-theme-set", "1");
            localStorage.setItem("cloudx-consent", JSON.stringify({ version: "2026-12-03", necessary: true, functional: true, analytics: false, marketing: false, at: new Date().toISOString(), source: "web" }));
            if (signedIn) { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Test User"); }
            // the reset flow pages need a started reset
            sessionStorage.setItem("clouddesk-reset-email", "test@gmail.com"); sessionStorage.setItem("clouddesk-reset-code", "123456");
            sessionStorage.setItem("clouddesk-room-code", "ABC234"); sessionStorage.setItem("clouddesk-room-role", "host"); sessionStorage.setItem("clouddesk-room-name", "Design review");
          } catch {}
          window.CloudDeskLaunchApp = () => {};
        }, [TOKEN, !SIGNED_OUT.has(page), theme]);
        await tab.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
        await tab.goto(`http://127.0.0.1:${PORT}/${page}${page === "meeting.html" ? "?code=ABC234" : ""}`, { waitUntil: "load" }).catch(() => {});
        await tab.waitForTimeout(1200);
        await tab.screenshot({ path: path.join(OUT, page.replace(".html", "") + suffix + ".png"), fullPage: page !== "meeting.html" });
        await ctx.close();
      }
      console.log("shot", page);
    }
  } finally { await browser.close(); srv.close(); }
})().catch(e => { console.error(e); process.exit(1); });
