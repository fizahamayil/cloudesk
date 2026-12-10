// Dashboard Desktop section (real Chrome): "Download for Windows" downloads the real installer from desktop/dist,
// "Open Desktop App" is a separate button that only opens the installed app, and the section layout works on a
// desktop and a phone width. The backend cannot start in every environment, so /api/desktop/available and
// /downloads/desktop/windows are served here by the SAME rules as backend/server.js (folder desktop/dist, file name
// pattern CloudDesk-Setup-X.Y.Z.exe, newest version, Content-Disposition attachment, no-store). The downloaded bytes
// are compared with the file on disk.
// Run: CHROME_PATH=/usr/bin/google-chrome node ui-dashboard-download-test.js   (SCREENSHOTS=<dir> to save pictures)
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
let chromium;
try { ({ chromium } = require("playwright-core")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node-tools/node_modules/playwright-core")); }
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "desktop", "dist");
const PORT = Number(process.env.UI_TEST_PORT) || 3000;
const SHOTS = process.env.SCREENSHOTS || "";
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

// same rules as backend/server.js (checked below against its source, so a change there makes this test fail)
const PATTERN = /^CloudDesk-Setup-(\d+)\.(\d+)\.(\d+)\.exe$/;
const serverSrc = fs.readFileSync(path.join(ROOT, "backend/server.js"), "utf8");
check("stand-in uses the same installer file pattern and folder as backend/server.js",
  serverSrc.includes("windows: /^CloudDesk-Setup-(\\d+)\\.(\\d+)\\.(\\d+)\\.exe$/") && serverSrc.includes('path.join(__dirname, "..", "desktop", "dist")') && /res\.download\(path\.join\(DESKTOP_DIST, file\), "CloudDesk-Setup\.exe"/.test(serverSrc));   // 2.2.0: no version in the downloaded name
const key = f => (f.match(PATTERN) || []).slice(1, 4).map(n => String(n).padStart(5, "0")).join(".");
let hideInstaller = false;
const installer = () => { if (hideInstaller) return ""; try { return fs.readdirSync(DIST).filter(f => PATTERN.test(f)).sort((a, b) => key(a).localeCompare(key(b))).pop() || ""; } catch { return ""; } };
const sha = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

const launched = [];
function server() {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      const p = decodeURIComponent(req.url.split("?")[0]);
      const json = (code, body) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); };
      if (p === "/api/auth/me") return json(200, { user: { name: "Test User", email: "test@gmail.com" } });
      if (p === "/api/auth/handoff" && req.method === "POST") return json(200, { code: "one-time-" + Date.now() });
      if (p === "/api/desktop/available") {
        const f = installer();
        if (!f) return json(200, { windows: false, mac: false });
        const full = path.join(DIST, f);
        return json(200, { windows: true, mac: false, file: f, size: fs.statSync(full).size, sha256: sha(full), version: (f.match(PATTERN) || []).slice(1, 4).join(".") });
      }
      if (p === "/downloads/desktop/windows") {
        const f = installer();
        if (!f) { r.writeHead(404); return r.end("This installer has not been built yet on this server."); }
        const full = path.join(DIST, f);
        r.writeHead(200, { "Content-Type": "application/vnd.microsoft.portable-executable", "Content-Disposition": 'attachment; filename="CloudDesk-Setup.exe"', "Content-Length": fs.statSync(full).size, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return fs.createReadStream(full).pipe(r);
      }
      if (p.startsWith("/api/")) return json(200, {});
      const f = path.join(ROOT, p === "/" ? "index.html" : p);
      if (!f.startsWith(ROOT) || !/\.(html|js|css|png)$/.test(f) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": TYPES[path.extname(f)] });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(PORT, "127.0.0.1", () => res(s));
  });
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = b64({ alg: "none" }) + "." + b64({ id: "u1", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".sig";

async function open(browser, viewport) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(t => { try { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Test User"); } catch {} window.__links = []; window.CloudDeskLaunchApp = u => window.__links.push(u); }, TOKEN);
  await page.route(/fonts\.(googleapis|gstatic)\.com|ipify\.org|ipwho\.is/, r => r.abort());
  await page.goto(`http://127.0.0.1:${PORT}/dashboard.html`);
  await page.waitForSelector("#desktopSection");
  await page.waitForTimeout(600);                      // /api/desktop/available answered
  return { ctx, page, errors };
}
const geometry = page => page.evaluate(() => {
  const box = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vis: el.offsetParent !== null }; };
  const q = s => document.querySelector(s);
  const h3 = q("#desktopSectionTitle"), lh = parseFloat(getComputedStyle(h3).lineHeight) || 26;
  return { section: box(q("#desktopSection")), text: box(q(".desktop-dl-text")), title: box(h3), titleLines: Math.round(h3.getBoundingClientRect().height / lh),
    icon: box(q(".desktop-dl-icon")), dl: box(q("#desktopDownloadBtn")), open: box(q("#desktopLaunchBtn")), how: box(q(".desktop-dl-ghost")),
    info: box(q("#desktopInstallerInfo")), warn: box(q("#desktopNotBuilt")), infoText: q("#desktopInstallerInfo").textContent,
    overflowX: document.documentElement.scrollWidth - window.innerWidth, vw: window.innerWidth };
});

(async () => {
  const file = installer();
  const expected = "CloudDesk-Setup-" + require("../desktop/package.json").version + ".exe";   // the current desktop version (2.5.0)
  check("installer present in desktop/dist with the name the server looks for", file === expected, (file || "none") + " expected " + expected);
  if (!file) { console.log("\nThe installer file is missing: put CloudDesk-Setup-2.2.0.exe in desktop/dist"); process.exit(1); }
  const src = path.join(DIST, file), srcSha = sha(src), srcSize = fs.statSync(src).size;
  const srv = await server();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
  try {
    // ---- desktop width, installer available
    let { ctx, page, errors } = await open(browser, { width: 1366, height: 900 });
    let g = await geometry(page);
    check("desktop: Download for Windows is visible", g.dl.vis, JSON.stringify(g.dl));
    check("desktop: Open Desktop App is visible and a different element", g.open.vis && (await page.evaluate(() => document.getElementById("desktopDownloadBtn") !== document.getElementById("desktopLaunchBtn"))));
    check("desktop: the 'installer not available' warning is gone", !g.warn.vis);
    check("desktop: size is shown, and no version number anywhere (2.2.0: no versions on the website)", /MB/.test(g.infoText) && !/version|2\.2\.0/i.test(g.infoText), g.infoText);
    const attrs = await page.evaluate(() => { const a = document.getElementById("desktopDownloadBtn"), b = document.getElementById("desktopLaunchBtn"); return { tag: a.tagName, href: a.getAttribute("href"), dl: a.getAttribute("download"), openTag: b.tagName, openHref: b.getAttribute("href"), openDl: b.hasAttribute("download") }; });
    check("Download is a link to the server's installer route; Open is a button with no download", attrs.tag === "A" && attrs.href === "downloads/desktop/windows" && attrs.dl === "CloudDesk-Setup.exe" && attrs.openTag === "BUTTON" && !attrs.openHref && !attrs.openDl, JSON.stringify(attrs));
    check("desktop: heading and description get real width (not a narrow column)", g.text.w >= 500 && g.titleLines <= 2, `text ${g.text.w}px, title ${g.titleLines} line(s)`);
    check("desktop: the three buttons sit on one row", Math.abs(g.dl.y - g.open.y) <= 2 && Math.abs(g.open.y - g.how.y) <= 2, `${g.dl.y}/${g.open.y}/${g.how.y}`);
    check("desktop: buttons are under the text, aligned with it", g.dl.y >= g.text.y + g.text.h - 1 && Math.abs(g.dl.x - g.text.x) <= 2, `text x ${g.text.x}, button x ${g.dl.x}`);
    check("desktop: icon left of the text", g.icon.x + g.icon.w <= g.text.x && g.icon.vis);
    check("desktop: no horizontal overflow", g.overflowX <= 0, g.overflowX);
    if (SHOTS) await page.locator("#desktopSection").screenshot({ path: path.join(SHOTS, "desktop-section-1366.png") });

    // the real download through the website
    const before = await page.evaluate(() => window.__links.length);
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.click("#desktopDownloadBtn")]);
    const saved = path.join(require("os").tmpdir(), "cd-dl-" + Date.now() + ".exe");
    await dl.saveAs(saved);
    const gotSha = sha(saved), gotSize = fs.statSync(saved).size;
    check("clicking Download for Windows downloads CloudDesk-Setup.exe (no version in the name)", dl.suggestedFilename() === "CloudDesk-Setup.exe", dl.suggestedFilename());
    check("the downloaded file is byte-for-byte the installer (size + SHA-256)", gotSize === srcSize && gotSha === srcSha, `${gotSize} bytes, ${gotSha.slice(0, 16)}…`);
    check("Download did not try to open the app", (await page.evaluate(() => window.__links.length)) === before);
    fs.unlinkSync(saved);

    // Open Desktop App: opens the app link, never downloads
    let downloaded = false;
    page.on("download", () => { downloaded = true; });
    await page.click("#desktopLaunchBtn");
    await page.waitForFunction(n => window.__links.length > n, before, { timeout: 5000 });
    await page.waitForTimeout(1500);
    const link = await page.evaluate(() => window.__links.at(-1));
    check("Open Desktop App hands clouddesk://open?url=…dashboard.html?handoff=… to the system", /^clouddesk:\/\/open\?url=.*dashboard\.html%3Fhandoff%3D/.test(link), link.slice(0, 80));
    check("Open Desktop App does not download anything", !downloaded);
    check("no script errors (desktop)", errors.length === 0, errors.join(" | "));
    await ctx.close();

    // ---- phone width
    ({ ctx, page, errors } = await open(browser, { width: 390, height: 844 }));
    g = await geometry(page);
    check("phone: no horizontal overflow", g.overflowX <= 0, g.overflowX);
    check("phone: buttons stacked (each on its own line)", g.open.y >= g.dl.y + g.dl.h - 1 && g.how.y >= g.open.y + g.open.h - 1, `${g.dl.y}/${g.open.y}/${g.how.y}`);
    check("phone: buttons use the width and stay inside the card", g.dl.w >= 250 && g.dl.x >= g.section.x && g.dl.x + g.dl.w <= g.section.x + g.section.w, JSON.stringify(g.dl));
    check("phone: text uses the card width", g.text.w >= g.section.w - 60, `${g.text.w} of ${g.section.w}`);
    check("no script errors (phone)", errors.length === 0, errors.join(" | "));
    if (SHOTS) await page.locator("#desktopSection").screenshot({ path: path.join(SHOTS, "desktop-section-390.png") });
    await ctx.close();

    // ---- installer missing: honest message, no download link
    hideInstaller = true;
    ({ ctx, page, errors } = await open(browser, { width: 1366, height: 900 }));
    g = await geometry(page);
    check("no installer: Download hidden (no fake link), warning shown on its own readable line", !g.dl.vis && g.warn.vis && g.warn.w >= 400 && g.warn.h <= 50, JSON.stringify(g.warn));
    check("no installer: Open Desktop App still there", g.open.vis);
    check("no installer: heading still wide", g.text.w >= 500 && g.titleLines <= 2, `${g.text.w}px`);
    if (SHOTS) await page.locator("#desktopSection").screenshot({ path: path.join(SHOTS, "desktop-section-no-installer.png") });
    await ctx.close();
    hideInstaller = false;
  } finally { await browser.close(); srv.close(); }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
