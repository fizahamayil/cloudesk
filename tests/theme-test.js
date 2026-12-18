// Dark is the default theme on every page, for new visitors and for visitors with an old saved "light".
//   node theme-test.js                                      the pages of this folder (real backend, in-memory database)
//   BASE_URL=https://clouddesksite.com node theme-test.js   a deployed website (only opens pages, signs in to nothing)
// "No flash": from the first moment of each document every value of <html data-theme> and the page background of every
// animation frame is recorded; a dark visit must never show a light one.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
const LIVE = process.env.BASE_URL;
if (!LIVE) { process.env.PORT = process.env.PORT || "3140"; require("./harness"); }
const BASE = (LIVE || "http://127.0.0.1:" + process.env.PORT).replace(/\/$/, "");
const PAGES = fs.readdirSync(path.join(__dirname, "..")).filter(f => f.endsWith(".html") && f !== "admin.html").sort().concat("admin");
let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : "  [" + JSON.stringify(extra).slice(0, 400) + "]")); };

const VIEW = { desktop: { viewport: { width: 1366, height: 900 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
const recorder = () => {
  const seen = window.__seen = { themes: [], bgs: [] };
  const add = (l, v) => { if (v && l[l.length - 1] !== v) l.push(v); };
  const look = () => { const h = document.documentElement; if (h) add(seen.themes, h.getAttribute("data-theme")); };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-theme"] });
  const frame = () => { look(); if (document.body) add(seen.bgs, getComputedStyle(document.body).backgroundColor); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
};
async function context(browser, view, { scheme = "light", local, session } = {}) {
  const ctx = await browser.newContext({ ...VIEW[view], colorScheme: scheme });      // the computer itself is set to light
  await ctx.addInitScript(recorder);
  if (local || session) await ctx.addInitScript(([l, s]) => {                        // once, like storage left by an older version
    try { if (window.name === "seeded") return; window.name = "seeded"; for (const k in l) localStorage.setItem(k, l[k]); for (const k in s) sessionStorage.setItem(k, s[k]); } catch {}
  }, [local || {}, session || {}]);
  return ctx;
}
const state = page => page.evaluate(() => {
  const c = getComputedStyle(document.body).backgroundColor, n = (c.match(/[\d.]+/g) || []).map(Number);
  return { url: location.pathname, theme: document.documentElement.dataset.theme, bg: c, lum: n.length ? Math.round((n[0] + n[1] + n[2]) / 3) : null, scheme: getComputedStyle(document.documentElement).colorScheme, seen: window.__seen,
    local: localStorage.getItem("clouddesk-theme"), mark: localStorage.getItem("clouddesk-theme-set"), session: sessionStorage.getItem("clouddesk-theme") };
});
const open = async (page, p) => { await page.goto(BASE + "/" + p, { waitUntil: "load" }); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); return state(page); };
const reload = async page => { await page.reload({ waitUntil: "load" }); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); return state(page); };
const dark = s => s.theme === "dark" && s.lum < 60 && /dark/.test(s.scheme) && s.seen.themes.every(t => t === "dark");
const light = s => s.theme === "light" && s.lum > 180 && s.seen.themes[s.seen.themes.length - 1] === "light";
const toggle = page => page.evaluate(() => document.querySelector("#themeToggle").click());

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"] });
  try {
    for (const view of ["desktop", "mobile"]) {
      for (const p of PAGES) {
        const ctx = await context(browser, view);
        const s = await open(await ctx.newPage(), p);
        check(`${view} ${p}: new visitor gets dark, no light flash (computer set to light)`, dark(s), s);
        await ctx.close();
      }
      // left by versions before 2.6.0 (cookies accepted) and by a tab that stayed open
      for (const [what, seed] of [["saved 'light' without the button marker", { local: { "clouddesk-theme": "light" } }],
        ["'light' kept in the tab", { session: { "clouddesk-theme": "light" } }],
        ["'light' in both", { local: { "clouddesk-theme": "light" }, session: { "clouddesk-theme": "light" } }]]) {
        for (const p of ["index.html", "login.html", "dashboard.html", "admin"]) {
          const ctx = await context(browser, view, seed), page = await ctx.newPage();
          const a = await open(page, p), b = await reload(page);
          check(`${view} ${p}: old ${what} -> dark, also after refresh, no flash`, dark(a) && dark(b), { a, b });
          await ctx.close();
        }
      }
      // the light option still works and is remembered
      const ctx = await context(browser, view), page = await ctx.newPage();
      await open(page, "index.html"); await toggle(page);
      let s = await state(page);
      check(`${view}: the theme button switches to light and saves it`, s.theme === "light" && s.local === "light" && s.mark === "1", s);
      s = await reload(page); check(`${view}: light stays after refresh, no dark flash`, light(s) && s.seen.themes.filter((t, i) => i && t === "dark").length === 0, s);
      for (const p of ["login.html", "signup.html", "contact.html", "cookie-policy.html", "subscription.html", "admin"]) { s = await open(page, p); check(`${view} ${p}: chosen light is kept while navigating`, light(s), s); }
      const second = await ctx.newPage();
      s = await open(second, "index.html"); check(`${view}: a new tab opens in the chosen light`, light(s), s);
      await toggle(second); s = await reload(second); check(`${view}: back to dark with the button, kept after refresh`, dark(s), s);
      await page.bringToFront(); s = await open(page, "index.html");
      check(`${view}: the first tab follows the newer choice (dark) on its next page, no flash`, dark(s), s);
      await ctx.close();
    }
    const ctx = await context(browser, "desktop", { scheme: "dark" });
    const s = await open(await ctx.newPage(), "index.html"); check("computer set to dark: dark", dark(s), s); await ctx.close();
  } finally { await browser.close(); }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
