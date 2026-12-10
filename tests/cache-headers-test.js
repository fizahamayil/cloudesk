// Cache check (session 5). The site's files are served by backend/server.js with
//   express.static(..., { etag: true, setHeaders: Cache-Control "no-cache, must-revalidate" })
// This test (1) reads that line from server.js so it fails if the policy is changed, (2) serves pages with exactly that
// header + ETag in real Chrome, changes js/app.js on the server, and checks a normal reload gets the NEW file (304 when
// unchanged), and (3) checks every page references its CSS/JS with the same ?v= and that those files exist.
// It does not start the real backend (that needs npm install); run e2e suites for the real server.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
let chromium;
try { ({ chromium } = require("playwright-core")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node-tools/node_modules/playwright-core")); }
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };

const server = fs.readFileSync(path.join(ROOT, "backend/server.js"), "utf8");
const policy = (server.match(/serveWebsite = express\.static\([^;]*setHeader\("Cache-Control", "([^"]+)"\)/) || [])[1];
check("server.js serves the site with Cache-Control no-cache, must-revalidate and ETags", policy === "no-cache, must-revalidate" && /serveWebsite = express\.static\(.*etag: true/.test(server), String(policy));

const pages = fs.readdirSync(ROOT).filter(f => f.endsWith(".html"));
const versions = new Set(), missing = [];
for (const p of pages) {
  const html = fs.readFileSync(path.join(ROOT, p), "utf8");
  for (const m of html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)(\?v=([^"]+))?"/g)) {
    versions.add(m[3] || "(none)");
    if (!fs.existsSync(path.join(ROOT, m[1]))) missing.push(p + ":" + m[1]);
  }
}
check("every page uses ONE asset version for its CSS/JS", versions.size === 1, [...versions].join(","));
check("every referenced CSS/JS file exists", missing.length === 0, missing.join(" "));

let appJs = "window.__build='A';";
const hits = [];
const srv = http.createServer((req, res) => {
  const p = req.url.split("?")[0];
  const body = p === "/js/app.js" ? appJs : p === "/page.html" ? `<!doctype html><script src="js/app.js?v=${[...versions][0]}"></script>` : null;
  if (body === null) { res.writeHead(404); return res.end(); }
  const etag = '"' + crypto.createHash("sha1").update(body).digest("hex") + '"';
  res.setHeader("Cache-Control", policy || "no-cache, must-revalidate");
  res.setHeader("ETag", etag);
  res.setHeader("Content-Type", p.endsWith(".js") ? "text/javascript" : "text/html");
  if (req.headers["if-none-match"] === etag) { hits.push(p + " 304"); res.writeHead(304); return res.end(); }
  hits.push(p + " 200");
  res.end(body);
});

(async () => {
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(base + "/page.html");
    check("first visit runs the current app.js", (await page.evaluate(() => window.__build)) === "A");
    hits.length = 0;
    await page.goto(base + "/page.html");
    check("unchanged file: the browser asks again and gets 304 (no stale copy, no re-download)", hits.includes("/js/app.js 304"), hits.join(", "));
    appJs = "window.__build='B';";                         // the server is updated
    hits.length = 0;
    await page.goto(base + "/page.html");                  // a normal visit, not a hard reload
    check("after an update a NORMAL visit already runs the new app.js", (await page.evaluate(() => window.__build)) === "B", hits.join(", "));
  } finally { await browser.close(); srv.close(); }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
