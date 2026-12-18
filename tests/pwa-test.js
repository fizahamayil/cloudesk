// PWA + "Certified & Verified" checks against the REAL backend/server.js (in-memory database, see harness.js).
//  - manifest and service worker are served (right type, no stale caching), icons exist
//  - the service worker installs; its cache holds ONLY public design files + the offline page
//    (no /api answer, no page, no login token) even after a signed-in user used the dashboard
//  - offline, a page opens the offline page; back online the normal page returns
//  - the footer shows only the approved certification badges; expired / non-https entries are filtered
// Run: CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node pwa-test.js
process.env.PORT = "3000";   // the site calls the API on :3000 when served from another port (js/app.js API_URL)
const path = require("path");
const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const { chromium } = require("playwright-core");
const BASE = "http://127.0.0.1:" + process.env.PORT;
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await sleep(800);
  let r = await fetch(BASE + "/manifest.webmanifest");
  const manifest = await r.json().catch(() => null);
  check("manifest served (200, manifest JSON type)", r.status === 200 && /manifest\+json|json/.test(r.headers.get("content-type") || ""), r.status + " " + r.headers.get("content-type"));
  check("manifest: name CloudDesk, standalone, start_url inside scope", manifest?.name === "CloudDesk" && manifest.display === "standalone" && manifest.start_url.startsWith("/"));
  for (const ic of manifest?.icons || []) { const x = await fetch(BASE + "/" + ic.src); check("icon " + ic.src + " exists", x.status === 200 && x.headers.get("content-type") === "image/png", x.status); }
  check("manifest has a maskable icon", (manifest?.icons || []).some(i => i.purpose === "maskable"));
  r = await fetch(BASE + "/sw.js");
  check("sw.js served as JavaScript, revalidated every time", r.status === 200 && /javascript/.test(r.headers.get("content-type") || "") && /no-cache/.test(r.headers.get("cache-control") || ""), r.headers.get("cache-control"));
  r = await fetch(BASE + "/offline.html");
  check("offline page served", r.status === 200);
  r = await fetch(BASE + "/backend/server.js");
  check("server code still not public", r.status === 404, r.status);

  const U = "a000000000000000000000f1";
  harness.userStore.push({ _id: U, name: "Pwa Person", email: "pwa@example.com" });
  const token = jwt.sign({ id: U }, "test-secret");

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const ctx = await browser.newContext();
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(t => { try { localStorage.setItem("clouddesk-remember", "1"); localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Pwa Person"); } catch {} }, token);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, rt => rt.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(BASE + "/dashboard.html");
  const active = await page.evaluate(async () => { const reg = await navigator.serviceWorker.ready; return !!reg.active; }).catch(() => false);
  check("service worker installs and activates", active);
  await page.reload();                          // now controlled by the worker
  await page.waitForTimeout(1500);
  await page.goto(BASE + "/create.html"); await page.waitForTimeout(800);
  const keys = await page.evaluate(async () => {
    const out = [];
    for (const name of await caches.keys()) { const c = await caches.open(name); for (const k of await c.keys()) out.push(new URL(k.url).pathname); }
    return out;
  });
  check("cache holds files (precache worked)", keys.length >= 3, keys.length);
  check("cache holds NO /api answer", !keys.some(k => k.startsWith("/api")), keys.filter(k => k.startsWith("/api")).join(","));
  check("cache holds NO page except offline.html", !keys.some(k => k.endsWith(".html") && k !== "/offline.html"), keys.filter(k => k.endsWith(".html")).join(","));
  check("cache holds only css/js/img + offline page", keys.every(k => /^\/(css|js|img)\//.test(k) || k === "/offline.html"), keys.join(","));
  const tokenInCache = await page.evaluate(async t => {
    for (const name of await caches.keys()) { const c = await caches.open(name); for (const k of await c.keys()) { const body = await (await c.match(k)).text(); if (body.includes(t)) return true; } }
    return false;
  }, token);
  check("login token is not stored in any cache", !tokenInCache);

  await ctx.setOffline(true);
  await page.goto(BASE + "/dashboard.html").catch(() => {});
  const offlineText = await page.textContent("h1").catch(() => "");
  check("offline: a page opens the offline page", /offline/i.test(offlineText || ""), offlineText);
  await ctx.setOffline(false);
  await page.goto(BASE + "/dashboard.html"); await page.waitForTimeout(800);
  check("online again: the real dashboard is shown", /Welcome back/i.test(await page.textContent("h1").catch(() => "")));

  // Every page: the manifest / theme-color / touch icon are REAL elements and the favicon is intact (2.5.0 regression:
  // the tags had been written inside the favicon's data: address).
  const pages = require("fs").readdirSync(path.join(__dirname, "..")).filter(f => f.endsWith(".html") && f !== "offline.html");
  const bad = [];
  const plain = await (await browser.newContext({ javaScriptEnabled: false })).newPage();   // the page as sent: no redirect to the login page
  for (const p of pages) {
    await plain.goto(BASE + "/" + p).catch(() => {});
    const h = await plain.evaluate(() => ({
      manifest: !!document.querySelector('head link[rel="manifest"][href="manifest.webmanifest"]'),
      theme: !!document.querySelector('head meta[name="theme-color"]'),
      touch: !!document.querySelector('head link[rel="apple-touch-icon"]'),
      icon: (document.querySelector('link[rel="icon"]')?.getAttribute("href") || "")
    })).catch(() => ({}));
    if (!h.manifest || !h.theme || !h.touch || /<link|<meta|manifest/.test(h.icon) || !/^img\/clouddesk-icon\.svg(\?v=[\d.]+)?$/.test(h.icon)) bad.push(p);   // 2.5.3: the single brand icon file
  }
  check(`all ${pages.length} pages: manifest, theme-color, touch icon are real tags and the favicon is intact`, bad.length === 0, bad.join(","));
  await page.goto(BASE + "/dashboard.html"); await page.waitForTimeout(800);
  // 2.5.3: "Why trust CloudDesk": all 8 checks of js/trust.js. Each links to the issuer's own live page in a new tab;
  // checks without a verified result are worded without one; Microsoft Store has no listing yet: "Coming Soon", no link
  const shown = await page.evaluate(() => [...document.querySelectorAll(".site-trust .trust-badge")].map(a => a.querySelector("small").textContent + " | " + a.querySelector("strong").textContent + " -> " + (a.tagName === "A" ? a.href + " [" + a.target + " " + a.rel + "]" : "(no link)")));
  check("footer: 'Why trust CloudDesk' shows all 8 badges with their official links (new tab, noopener); Store 'Coming Soon' without a link", (await page.locator(".site-trust").count()) === 1 && (await page.locator(".site-trust h4").textContent()) === "Why trust CloudDesk" && JSON.stringify(shown) === JSON.stringify([
    "OpenSSF | Best Practices: Passing -> https://www.bestpractices.dev/en/projects/17999/passing [_blank noopener noreferrer]",
    "OpenSSF | Baseline Level 1 -> https://www.bestpractices.dev/en/projects/17999/baseline-1 [_blank noopener noreferrer]",
    "Qualys SSL Labs | A+ Encryption -> https://www.ssllabs.com/ssltest/analyze.html?d=clouddesksite.com [_blank noopener noreferrer]",
    "SecurityHeaders | Grade A Headers -> https://securityheaders.com/?q=clouddesksite.com&followRedirects=on [_blank noopener noreferrer]",
    "Mozilla Observatory | HTTP Security Scan -> https://developer.mozilla.org/en-US/observatory/analyze?host=clouddesksite.com [_blank noopener noreferrer]",
    "Google Safe Browsing | Site Status Lookup -> https://transparencyreport.google.com/safe-browsing/search?url=clouddesksite.com [_blank noopener noreferrer]",
    "Verisign DNSSEC | Domain Signing Check -> https://dnssec-analyzer.verisignlabs.com/clouddesksite.com [_blank noopener noreferrer]",
    "Microsoft Store | Coming Soon -> (no link)"]), JSON.stringify(shown));
  const footerText = await page.locator(".site-footer").textContent();
  check("footer: no unverified result is claimed (no 'Secure Configuration', 'No Unsafe Content', 'Signed Domain', 'Get it from Microsoft', 'certified')", !/Secure Configuration|No Unsafe Content|Signed Domain|Get it from Microsoft|certified/i.test(footerText), footerText.slice(0, 120));
  const listInfo = await page.evaluate(() => ({ total: window.CloudDeskTrust.checks.length, shown: window.CloudDeskTrust.checks.filter(c => c.show === true).length, storeUrl: window.CloudDeskTrust.checks[7].url }));
  check("trust list: one list of 8 checks, all show: true, no invented Store URL", listInfo.total === 8 && listInfo.shown === 8 && listInfo.storeUrl === "", JSON.stringify(listInfo));
  const filtered = await page.evaluate(() => window.CloudDeskTrust.visible([
    { label: "Ok", text: "t", url: "https://example.org/verify", show: true }, { label: "Hidden", text: "t", url: "https://example.org/x", show: false },
    { label: "NoFlag", text: "t", url: "https://example.org/x" }, { label: "Http", text: "t", url: "http://example.org/x", show: true },
    { label: "Js", text: "t", url: "javascript:alert(1)", show: true }, { label: "NoUrl", text: "t", url: "", show: true },
    { label: "Soon", text: "t", url: "", show: true, soon: true }, { label: "SoonWithUrl", text: "t", url: "https://example.org/x", show: true, soon: true }]).map(b => b.label).join(","));
  check("trust list keeps only show: true entries with an https link, or 'coming soon' entries with no link", filtered === "Ok,Soon", filtered);
  check("no script errors", errors.length === 0, errors.join(" | ").slice(0, 200));
  await browser.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
