// 2.3.1 Cookie consent - website (Chromium) AND the Windows desktop app (Electron), real backend (harness.js).
// First visit, Accept All, Reject Optional, Customize + save, refresh, logout / login, change, withdraw, policy version
// update, dark / light mode, server-side validation, account sync website <-> desktop app, cookie security settings.
// Needs CHROME_PATH and ELECTRON_PATH (the desktop part is skipped with a clear NOT RUN line without Electron).
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
delete process.env.COOKIE_POLICY_VERSION;
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const harness = require("./harness.js");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
const BASE = "http://localhost:3000", TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cx-consent-"));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 260) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, t = 10000) { const end = Date.now() + t; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); } return null; }
function req(method, p, body, headers = {}) { return new Promise(res => { const d = body ? Buffer.from(JSON.stringify(body)) : null; const r = http.request({ host: "127.0.0.1", port: 3000, path: p, method, headers: { ...(d ? { "Content-Type": "application/json", "Content-Length": d.length } : {}), ...headers } }, x => { let t = ""; x.on("data", c => t += c); x.on("end", () => { let j = {}; try { j = JSON.parse(t); } catch {} res({ status: x.statusCode, body: j, headers: x.headers }); }); }); r.end(d || undefined); }); }
const errors = [];
async function browser(label, init) {
  const ctx = await chromium.launchPersistentContext(path.join(TMP, label), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 }, args: ["--no-sandbox"] });
  if (init) await ctx.addInitScript(init.fn, init.arg);
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on("pageerror", e => errors.push(label + ": " + e.message));
  return { ctx, page };
}
const record = page => page.evaluate(() => JSON.parse(localStorage.getItem("cloudx-consent") || "null"));
const bannerShown = page => page.isVisible("#cxConsent");
const consentCookie = async ctx => (await ctx.cookies(BASE)).find(c => c.name === "cloudx_consent");

(async () => {
  await sleep(700);
  const U = "c10000000000000000000001", W = "c10000000000000000000002";
  const hash = await bcrypt.hash("User#Pass-1234", 4);
  harness.userStore.push({ _id: U, name: "Cookie User", email: "cookie.user@gmail.com", password: hash }, { _id: W, name: "App User", email: "app@example.com", password: hash });

  // ---------- server side ----------
  let r = await req("GET", "/api/consent");
  check("API: the policy lists 4 categories, only 'necessary' is required", r.status === 200 && r.body.categories.map(c => c.id).join() === "necessary,functional,analytics,marketing" && r.body.categories.filter(c => c.required).length === 1 && r.body.needsConsent === true, JSON.stringify(r.body.categories.map(c => c.id)));
  check("API: the stored-items list contains only things CloudX really stores (no analytics / marketing items)", r.body.items.length > 0 && !r.body.items.some(i => i.category === "analytics" || i.category === "marketing") && r.body.items.some(i => i.name === "cloudx_consent"));
  r = await req("POST", "/api/consent", { functional: "yes" });
  check("server validation: a non-boolean choice is refused (400)", r.status === 400, r.status);
  r = await req("POST", "/api/consent", { functional: true, analytics: false, marketing: false });
  const sc = String((r.headers["set-cookie"] || [])[0] || "");
  check("the consent cookie is HttpOnly + SameSite=Strict + expiring (Secure is added on https)", r.status === 200 && /^cloudx_consent=/.test(sc) && /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc) && /Max-Age=15552000/i.test(sc), sc);
  check("the consent cookie holds only the choice, version and time (no personal data)", /v%3D[\d-]+%26f%3D1%26a%3D0%26m%3D0%26t%3D\d+%26s%3Dweb/.test(sc), sc.slice(0, 120));
  r = await req("GET", "/api/auth/me", { Authorization: "Bearer " + jwt.sign({ id: U }, "test-secret") });
  check("login responses still set no cookie (sign-in is not a cookie)", !r.headers["set-cookie"]);
  const consentLib = require(path.resolve(__dirname, "../backend/lib/consent")), cookiesLib = require(path.resolve(__dirname, "../backend/lib/cookies"));
  cookiesLib.COOKIES.push({ name: "cx-test-analytics", category: "analytics", purpose: "test", maxAgeDays: 1 });
  let set = null; const fakeRes = { cookie: (...a) => { set = a; } };
  const refused = cookiesLib.setAppCookie({ headers: {} }, fakeRes, "cx-test-analytics", "1") === false && set === null;
  const allowedReq = { headers: { cookie: "cloudx_consent=" + encodeURIComponent(consentLib.toCookie(consentLib.normalize({ analytics: true }))) } };
  const allowed = cookiesLib.setAppCookie(allowedReq, fakeRes, "cx-test-analytics", "1") === true && !!set;
  cookiesLib.COOKIES.pop();
  check("server-side enforcement: an optional cookie is refused without consent and allowed with it", refused && allowed);

  // ---------- 1. first-time visitor ----------
  const a = await browser("visitor");
  await a.page.goto(BASE + "/index.html");
  check("1 first visit: the 'We Value Your Privacy' banner is shown", !!(await waitFor(() => bannerShown(a.page))) && /We Value Your Privacy/.test(await a.page.innerText("#cxConsent")));
  const btns = await a.page.$$eval("#cxConsent button", b => b.map(x => x.textContent.trim()));
  const links = await a.page.$$eval("#cxConsent a", b => b.map(x => x.textContent.trim() + ">" + x.getAttribute("href")));
  check("1 banner: Accept All, Reject Optional Cookies, Customize Preferences + Privacy / Cookie Policy links", btns.join("|") === "Accept All|Reject Optional Cookies|Customize Preferences" && links.some(l => /^Privacy Policy>/.test(l)) && links.some(l => /^Cookie Policy>cookie-policy.html/.test(l)), btns.join("|") + " " + links.join(" "));
  await a.page.click("#themeToggle");
  // 2.6.0: the dark / light choice is a strictly necessary display setting - kept for everyone, with or without consent
  check("1 before any choice, the chosen theme is remembered (strictly necessary) and no consent is recorded", (await a.page.evaluate(() => localStorage.getItem("clouddesk-theme"))) === "light" && !(await consentCookie(a.ctx)));
  check("1 no analytics / marketing script can be loaded before consent", (await a.page.evaluate(() => CloudXConsent.loadScript("analytics", "/js/none.js"))) === false);
  // dark / light mode: the banner follows the theme
  await sleep(450);                                         // css/styles.css fades colours over .3s
  const bgLight = await a.page.evaluate(() => getComputedStyle(document.getElementById("cxConsent")).backgroundColor);
  await a.page.click("#themeToggle"); await sleep(450);
  const bgDark = await a.page.evaluate(() => getComputedStyle(document.getElementById("cxConsent")).backgroundColor);
  check("dark / light: the banner uses the site's colours in both modes", bgDark !== bgLight && /rgb/.test(bgDark), bgDark + " / " + bgLight);
  await a.page.click("#themeToggle"); await sleep(450);      // light again for the screenshot below
  await a.page.screenshot({ path: path.join(TMP, "banner-light.png") });

  // ---------- 2. reject optional ----------
  await a.page.click('#cxConsent [data-cx="reject"]');
  await a.page.waitForSelector("#cxConsent", { state: "hidden", timeout: 5000 }).catch(() => {});   // the banner closes after the server saved the choice
  const rj = await record(a.page), ck = await consentCookie(a.ctx);
  check("2 Reject Optional Cookies: banner closes, only necessary allowed", !(await bannerShown(a.page)) && rj && rj.necessary && !rj.functional && !rj.analytics && !rj.marketing);
  check("2 the server set the consent cookie: HttpOnly, SameSite=Strict, ~180 days", !!ck && ck.httpOnly === true && ck.sameSite === "Strict" && ck.expires * 1000 > Date.now() + 170 * 86400000, JSON.stringify(ck));
  await a.page.click("#themeToggle");
  check("2 with optional cookies rejected, the theme is still remembered (strictly necessary)", (await a.page.evaluate(() => localStorage.getItem("clouddesk-theme"))) === "dark");

  // ---------- 3. refresh ----------
  await a.page.reload(); await sleep(1200);
  check("3 after a refresh the choice is remembered (no banner)", !(await bannerShown(a.page)));

  // ---------- 4. customize + save ----------
  await a.page.click(".site-footer-bottom [data-cookie-settings]");
  await a.page.waitForSelector("#cxPrefs:not([hidden])");
  const cats = await a.page.$$eval("#cxCats .cx-cat", c => c.map(x => ({ name: x.querySelector("b").textContent, disabled: x.querySelector("input").disabled, checked: x.querySelector("input").checked })));
  check("4 preferences: 4 categories; Strictly necessary always on (locked), optional ones off", cats.length === 4 && cats[0].disabled && cats[0].checked && cats.slice(1).every(c => !c.checked && !c.disabled), JSON.stringify(cats));
  const pbtn = await a.page.$$eval("#cxPrefs button", b => b.map(x => x.textContent.trim() || x.getAttribute("aria-label")));
  check("4 preferences: Save My Preferences, Accept All, Reject Optional Cookies, Close", ["Save My Preferences", "Accept All", "Reject Optional Cookies", "Close"].every(t => pbtn.includes(t)), pbtn.join("|"));
  check("4 every category explains what it does", (await a.page.$$eval("#cxCats .cx-cat > p", p => p.every(x => x.textContent.length > 40))));
  await a.page.check('#cxPrefs [data-cat="functional"]');
  await a.page.click('#cxPrefs [data-cxp="save"]');
  const cu = await record(a.page);
  check("4 customize: only Functional allowed, saved with time + policy version", cu.functional && !cu.analytics && !cu.marketing && !!cu.at && !!cu.version);
  await a.page.click("#themeToggle");
  const th = await a.page.evaluate(() => document.documentElement.dataset.theme);
  check("4 with Functional allowed the theme is remembered on the device", (await a.page.evaluate(() => localStorage.getItem("clouddesk-theme"))) === th, th);
  await a.page.reload(); await sleep(800);
  check("3 after refresh the remembered theme is used", (await a.page.evaluate(() => document.documentElement.dataset.theme)) === th);
  check("cookie server copy matches (functional on)", /f%3D1/.test((await consentCookie(a.ctx)).value) || /f=1/.test(decodeURIComponent((await consentCookie(a.ctx)).value)));

  // ---------- 7. withdraw ----------
  await a.page.evaluate(() => localStorage.setItem("clouddesk-recent-emails", '["withdraw@example.com"]'));
  await a.page.click(".site-footer-bottom [data-cookie-settings]");
  await a.page.uncheck('#cxPrefs [data-cat="functional"]');
  await a.page.click('#cxPrefs [data-cxp="save"]');
  check("7 withdrawing Functional deletes what it remembered (recent emails removed)", (await a.page.evaluate(() => localStorage.getItem("clouddesk-recent-emails"))) === null && !(await record(a.page)).functional);
  check("7 ...the theme stays (strictly necessary display setting)", (await a.page.evaluate(() => localStorage.getItem("clouddesk-theme"))) === th, th);

  // ---------- 5. accept all ----------
  const b2 = await browser("accept");
  await b2.page.goto(BASE + "/index.html");
  await waitFor(() => bannerShown(b2.page));
  await b2.page.click('#cxConsent [data-cx="accept"]');
  await b2.page.waitForSelector("#cxConsent", { state: "hidden", timeout: 5000 }).catch(() => {});   // the banner closes after the server saved the choice
  const ac = await record(b2.page);
  check("5 Accept All: every optional category on", ac.functional && ac.analytics && ac.marketing && !(await bannerShown(b2.page)));
  check("5 after consent the (only) gate for optional scripts opens", (await b2.page.evaluate(() => CloudXConsent.allows("analytics"))) === true);
  await b2.ctx.close();

  // ---------- 6. logout / login + sync to the account ----------
  const tokU = jwt.sign({ id: U }, "test-secret");
  const c = await browser("user-device-1", { fn: t => { if (location.port === "3000" && !sessionStorage.getItem("cx-test-init")) { sessionStorage.setItem("cx-test-init", "1"); sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Cookie User"); } }, arg: tokU });
  await c.page.goto(BASE + "/dashboard.html");
  await waitFor(() => bannerShown(c.page));
  check("6 the account menu has 'Cookie settings'", (await c.page.$$eval("#userMenuList [data-cookie-settings]", x => x.length)) === 1);
  await c.page.click('#cxConsent [data-cx="customize"]');
  await c.page.check('#cxPrefs [data-cat="functional"]');
  await c.page.click('#cxPrefs [data-cxp="save"]');
  await waitFor(() => harness.userStore.find(u => u._id === U).consent);
  const saved = harness.userStore.find(u => u._id === U).consent;
  check("6 logged in: the choice is saved to the account too", !!saved && saved.functional === true && saved.analytics === false && saved.source === "web", JSON.stringify(saved));
  await c.page.click("#userMenuBtn"); await c.page.click('#userMenuList [data-action="logout"]');
  await c.page.waitForURL(/index\.html/, { timeout: 10000 }).catch(() => {});
  await sleep(800);
  check("6 after logout the device keeps the choice (no banner)", !(await bannerShown(c.page)) && (await record(c.page)).functional === true);
  await c.page.goto(BASE + "/login.html");
  await c.page.fill("#lEmail", "cookie.user@gmail.com");
  await c.page.fill('input[type="password"]', "User#Pass-1234");
  await c.page.click('#loginForm button[type="submit"]');
  await c.page.waitForURL(/dashboard\.html/, { timeout: 15000 }).catch(() => {});
  check("6 login works while the cookie banner / consent script is on the page", /dashboard\.html/.test(c.page.url()), c.page.url());
  check("6 after login: still no banner, choice unchanged", !(await bannerShown(c.page)) && (await record(c.page)).functional === true);
  check("6 the email is remembered for quick sign-in because Functional is allowed", (await c.page.evaluate(() => localStorage.getItem("clouddesk-recent-emails") || "")).includes("cookie.user@gmail.com"));
  // a second device of the same account adopts the account's choice (no banner)
  const d2 = await browser("user-device-2", { fn: t => { if (location.port === "3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Cookie User"); } }, arg: tokU });
  await d2.page.goto(BASE + "/dashboard.html"); await sleep(1500);
  check("sync: another device signed in to the same account uses the account's choice (no banner)", !(await bannerShown(d2.page)) && (await record(d2.page) || {}).functional === true);
  await d2.ctx.close();

  // ---------- 8. change preferences (account updated) ----------
  await c.page.click("#userMenuBtn"); await c.page.click("#userMenuList [data-cookie-settings]");
  await c.page.click('#cxPrefs [data-cxp="reject"]');
  await waitFor(() => harness.userStore.find(u => u._id === U).consent.functional === false);
  check("8 changing the preferences updates device + account", (await record(c.page)).functional === false && harness.userStore.find(u => u._id === U).consent.functional === false);
  check("7 withdrawing Functional also forgets the recent sign-in emails", (await c.page.evaluate(() => localStorage.getItem("clouddesk-recent-emails"))) === null);

  // ---------- policy version update ----------
  process.env.COOKIE_POLICY_VERSION = "2026-12-04-test";
  await a.page.reload();
  check("a new cookie policy version shows the banner again", !!(await waitFor(() => bannerShown(a.page))));
  await a.page.click('#cxConsent [data-cx="reject"]');
  check("... and the new choice is stored with the new version", (await record(a.page)).version === "2026-12-04-test");
  delete process.env.COOKIE_POLICY_VERSION;

  // ---------- cookie policy + footer + admin page ----------
  await a.page.goto(BASE + "/cookie-policy.html"); await sleep(1500);
  check("cookie policy page (public) lists the real items from the server", /cloudx_consent/.test(await a.page.innerText("#cpCats")) && /clouddesk-token/.test(await a.page.innerText("#cpCats")) && /Nothing in this category is used/.test(await a.page.innerText("#cpCats")));
  check("footer 'Cookie settings' is on public pages", (await a.page.$$eval(".site-footer-bottom [data-cookie-settings]", x => x.length)) === 1);
  // /admin opens only for the admin account's CloudDesk login; anyone else is sent away
  const ad = await browser("admin", { fn: t => { if (location.port === "3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Site Admin"); } }, arg: harness.adminLogin() });
  await ad.page.goto(BASE + "/admin"); await waitFor(() => ad.page.$(".admin-footer [data-cookie-settings]"));
  check("the admin page also has 'Cookie settings' in its footer", (await ad.page.$$eval(".admin-footer [data-cookie-settings]", x => x.length)) === 1, ad.page.url());
  await ad.ctx.close();
  // mobile
  const m = await browser("mobile"); await m.page.setViewportSize({ width: 375, height: 760 }); await m.page.goto(BASE + "/index.html"); await waitFor(() => bannerShown(m.page));
  const mb = await m.page.evaluate(() => { const r = document.getElementById("cxConsent").getBoundingClientRect(); return { w: r.width, right: r.right, vw: innerWidth, sw: document.documentElement.scrollWidth }; });
  check("mobile: the banner fits the screen", mb.right <= mb.vw && mb.sw <= mb.vw + 1, JSON.stringify(mb));
  await m.ctx.close();

  // ---------- desktop app (Electron) ----------
  if (!ELECTRON || !fs.existsSync(ELECTRON)) console.log("NOT RUN desktop app part: ELECTRON_PATH not set");
  else {
    const tokW = jwt.sign({ id: W }, "test-secret");
    const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", path.resolve(__dirname, "..", "desktop")], env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, "app"), CLOUDDESK_SERVER: BASE, CLOUDDESK_TEST_FAKE_MEDIA: "1" } });
    const w = await app.firstWindow();
    await w.waitForLoadState("load");
    await waitFor(() => /localhost:3000/.test(w.url()), 15000);
    check("desktop app: the banner appears in the app on first start", !!(await waitFor(() => w.isVisible("#cxConsent"), 15000)));
    await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "App User"); }, tokW);
    await w.reload(); await waitFor(() => w.isVisible("#cxConsent"), 10000);
    await w.click('#cxConsent [data-cx="customize"]');
    await w.check('#cxPrefs [data-cat="functional"]'); await w.check('#cxPrefs [data-cat="analytics"]');
    await w.click('#cxPrefs [data-cxp="save"]');
    await waitFor(() => harness.userStore.find(u => u._id === W).consent);
    const ws = harness.userStore.find(u => u._id === W).consent;
    check("desktop app: the choice is saved (source = desktop) to the account", !!ws && ws.source === "desktop" && ws.functional && ws.analytics && !ws.marketing, JSON.stringify(ws));
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("cookie-settings").click());
    check("desktop app: 'Cookie settings…' in the app menu opens the preferences", !!(await waitFor(() => w.isVisible("#cxPrefs"), 5000)));
    await w.click('#cxPrefs [data-cxp="close"]');
    await w.reload(); await sleep(1500);
    check("desktop app: the choice is remembered after a reload", !(await w.isVisible("#cxConsent")));
    await app.close();
    const web = await browser("web-of-app-user", { fn: t => { if (location.port === "3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "App User"); } }, arg: tokW });
    await web.page.goto(BASE + "/dashboard.html"); await sleep(1500);
    const wr = await record(web.page);
    check("sync: the same account on the WEBSITE gets the choice made in the desktop app (no banner)", !(await bannerShown(web.page)) && wr && wr.functional && wr.analytics && !wr.marketing, JSON.stringify(wr));
    await web.ctx.close();
  }

  check("no JavaScript errors on any page", errors.length === 0, errors.join(" | "));
  console.log(`\n${pass}/${pass + fail} checks passed`);
  await a.ctx.close().catch(() => {}); await c.ctx.close().catch(() => {});
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
