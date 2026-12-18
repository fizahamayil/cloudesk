// 2.6.0 Basic / Premium in the browser: subscription.html (current plan, plans, card-checkout status, history), admin approval,
// dashboard plan card, the upgrade dialog and the CloudDesk Basic meeting time limit (warning, then a clean end).
// REAL server (harness, in-memory data, LOCAL port 3000). Test data only: no real payment, no Easypaisa call.
// Screenshots (light/dark, desktop/mobile) go to SHOTS_DIR when it is set.
process.env.PORT = "3000";
const path = require("path"), fs = require("fs");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const limits = require(path.resolve(__dirname, "../backend/lib/meeting-limits"));
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH.");
const SHOTS = process.env.SHOTS_DIR || "";
const BASE = "http://localhost:3000";
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name + (detail !== undefined ? "  [" + String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300) + "]" : "")); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 10000, step = 200) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const U = { basic: "f20000000000000000000001", buyer: "f20000000000000000000002" };
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const errors = [];

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  // scroll through once so the sections that fade in on scroll are shown in the full-page picture
  await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 300) { scrollTo({ top: y, behavior: "instant" }); await new Promise(r => setTimeout(r, 80)); } scrollTo({ top: 0, behavior: "instant" }); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: true });
}
async function ctxFor(browser, { user, name, theme = "light", mobile = false, admin } = {}) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(require("./consent-accepted"));
  await ctx.addInitScript(({ token, name, theme, admin }) => {
    try {
      localStorage.setItem("clouddesk-theme", theme); localStorage.setItem("clouddesk-theme-set", "1");
      if (token) { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", name); }
      if (admin) sessionStorage.setItem("clouddesk-admin-token", admin);
    } catch {}
  }, { token: user ? jwt.sign({ id: user }, "test-secret") : "", name: name || "", theme, admin: admin || "" });
  return ctx;
}
async function open(ctx, url) {
  const p = await ctx.newPage();
  p.on("pageerror", e => errors.push(url + ": " + e.message));
  p.on("console", m => { if (m.type() === "error" && !/favicon|Failed to load resource|net::ERR/.test(m.text())) errors.push(url + " console: " + m.text()); });
  await p.goto(BASE + "/" + url, { waitUntil: "load" });
  return p;
}
async function api(method, p, { user, admin, body } = {}) {
  const h = {};
  if (user) h.Authorization = "Bearer " + jwt.sign({ id: user }, "test-secret");
  else if (p.startsWith("/api/admin/")) h.Authorization = "Bearer " + harness.adminLogin();   // admin APIs also need the admin account's CloudDesk login
  if (admin) h["X-Admin-Token"] = admin;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  let b = {}; try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}

(async () => {
  harness.userStore.push({ _id: U.basic, name: "Hina Basic", email: "hina@example.com", password: "x" }, { _id: U.buyer, name: "Bilal Buyer", email: "bilal@example.com", password: "x" });
  await sleep(2500);
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

  /* ---------- 1. guest: subscription page ---------- */
  for (const theme of ["light", "dark"]) for (const mobile of [false, true]) {
    const ctx = await ctxFor(browser, { theme, mobile });
    const p = await open(ctx, "subscription.html");
    await p.waitForTimeout(700);
    const v = await p.evaluate(() => ({
      cards: document.querySelectorAll(".plan-card").length, basic: document.getElementById("planBasic").textContent, premium: document.getElementById("planPremium").textContent,
      rows: document.querySelectorAll(".plan-compare tbody tr").length, guest: !document.getElementById("subGuest").hidden && !document.getElementById("checkoutGuest").hidden,
      sections: ["current", "plans", "pay", "history", "faq"].every(id => !!document.getElementById(id)), faq: document.querySelectorAll(".sub-faq details").length,
      easypaisaForm: !!document.querySelector("#payTid, #payNumber, #payForm"), badges: document.querySelectorAll(".trust-badge").length, theme: document.documentElement.dataset.theme,
      overflow: document.documentElement.scrollWidth > innerWidth + 1, title: document.title, css: [...document.styleSheets].some(x => /subscription\.css/.test(x.href || ""))
    }));
    const tag = `${theme}/${mobile ? "mobile" : "desktop"}`;
    check(`guest ${tag}: subscription.html with its own CSS, sections current/plans/subscribe/history/FAQ`, v.css && v.sections && v.faq >= 5 && /Plans &amp; Billing|Plans & Billing/.test(v.title), v);
    check(`guest ${tag}: Basic $0 and Premium $1 cards + comparison`, v.cards === 2 && /\$0/.test(v.basic) && /\$1/.test(v.premium) && v.rows >= 7, v);
    check(`guest ${tag}: asks to log in; no manual Easypaisa payment form on the page`, v.guest && !v.easypaisaForm, v);
    check(`guest ${tag}: all 8 trust badges, theme applied, no sideways scrolling`, v.badges === 8 && v.theme === theme && !v.overflow, v);
    await shot(p, `subscription-guest-${theme}-${mobile ? "mobile" : "desktop"}`);
    if (theme === "light" && !mobile) {
      await p.click("#loginToManage");
      await p.waitForURL(/login\.html/, { timeout: 8000 }).catch(() => {});
      check("guest: 'Log in' goes to the login page and remembers to come back to subscription.html", /login\.html/.test(p.url()) && await p.evaluate(() => sessionStorage.getItem("clouddesk-after-login")) === "subscription.html", p.url());
    }
    await ctx.close();
  }

  /* ---------- 2. Basic account ---------- */
  const facts = pg => pg.evaluate(() => ({ plan: document.getElementById("subPlan").textContent, status: document.getElementById("subStatus").textContent, start: document.getElementById("subStart").textContent, end: document.getElementById("subEnd").textContent, days: document.getElementById("subDays").textContent, rows: document.getElementById("payRows").textContent, history: !document.getElementById("historyTable").hidden }));
  {
    const ctx = await ctxFor(browser, { user: U.basic, name: "Hina Basic" });
    const p = await open(ctx, "subscription.html");
    await waitFor(() => p.evaluate(() => !document.getElementById("subDetails").hidden), 8000);
    const f = await facts(p);
    const c = await p.evaluate(() => ({ cur: !document.querySelector('[data-current="basic"]').hidden, btn: document.getElementById("subscribeBtn").disabled, msg: document.getElementById("cardUnavailableText").textContent, shown: !document.getElementById("cardUnavailable").hidden, acct: document.getElementById("payAccount").textContent }));
    check("Basic: current subscription says Basic (free), status 'Free plan', no dates", /Basic/.test(f.plan) && f.status === "Free plan" && f.end === "—" && f.days === "—", f);
    check("Basic: the Basic card is marked current", c.cur);
    check("card checkout: 'Subscribe to Premium' is disabled and the page says card checkout is not available (from the server)", c.btn && c.shown && /not available yet/.test(c.msg) && /hina@example\.com/.test(c.acct), c);
    await shot(p, "subscription-basic-light-desktop");
    await ctx.close();
  }

  /* ---------- 3. Premium after an authorised approval (test data through the existing backend) ---------- */
  const setup = await api("POST", "/api/admin/setup", { body: { username: "ui.owner", password: "Ui-Test#Pay-2026x", name: "Site Owner" } });
  const ADMIN = setup.body.token;
  check("(setup) Super Admin session", setup.status === 200 && !!ADMIN, setup);
  await api("PUT", "/api/admin/billing/settings", { admin: ADMIN, body: { pkrPrice: 560, acceptingPayments: true } });
  const sub1 = await api("POST", "/api/subscription/payments", { user: U.buyer, body: { transactionId: "UITEST55501", amountPkr: 560, receipt: { data: PNG.toString("base64") } } });
  check("(setup) a payment record for the buyer (pending)", sub1.status === 201 && sub1.body.payment.status === "pending", sub1.body);
  const ctxB = await ctxFor(browser, { user: U.buyer, name: "Bilal Buyer" });
  let p = await open(ctxB, "subscription.html");
  await waitFor(() => p.evaluate(() => !document.getElementById("historyTable").hidden), 8000);
  let f = await facts(p);
  check("history: 'Pending Verification' with TID, amount and date; plan still Basic", /Pending Verification/.test(f.rows) && /UITEST55501/.test(f.rows) && /PKR 560/.test(f.rows) && /Basic/.test(f.plan), f);
  await p.evaluate(() => { try { localStorage.setItem("clouddesk-plan", "premium"); sessionStorage.setItem("plan", "premium"); } catch {} });
  await p.reload({ waitUntil: "load" }); await p.waitForTimeout(800);
  check("bypass: browser storage does not change the plan (page + server still Basic)", /Basic/.test((await facts(p)).plan) && (await api("GET", "/api/subscription/me", { user: U.buyer })).body.plan === "basic");
  // admin panel: approve
  {
    const ctx = await ctxFor(browser, { admin: ADMIN, user: harness.ADMIN_USER_ID, name: "Site Admin" });
    const a = await open(ctx, "admin.html#payments");
    await waitFor(() => a.evaluate(() => /UITEST55501/.test(document.getElementById("payPanel").textContent)), 10000);
    a.once("dialog", d => d.accept());
    await a.fill("[data-note]", "Checked (UI test)");
    await a.click('[data-pact="approve"]');
    check("admin: approve -> 'Approved: Premium until …'", !!await waitFor(() => a.evaluate(() => /Approved: Premium until/.test(document.getElementById("toasts").textContent)), 8000));
    await shot(a, "admin-payments-light-desktop");
    await ctx.close();
  }
  await p.reload({ waitUntil: "load" });
  await waitFor(() => p.evaluate(() => /Premium/.test(document.getElementById("subPlan").textContent)), 8000);
  f = await facts(p);
  const exp = new Date(Date.now()); exp.setUTCMonth(exp.getUTCMonth() + 1);
  check("Premium: plan, status Active, start date, expiry, days remaining (about one month)", /Premium/.test(f.plan) && f.status === "Active" && f.start !== "—" && f.end !== "—" && /^(2[89]|3[01]) days$/.test(f.days), f);
  check("history: the payment is 'Approved' with its Premium period", /Approved/.test(f.rows) && / – /.test(f.rows), f.rows);
  await shot(p, "subscription-premium-light-desktop");
  // a second payment rejected -> 'Rejected' in history
  const sub2 = await api("POST", "/api/subscription/payments", { user: U.buyer, body: { transactionId: "UITEST55502", amountPkr: 560 } });
  const rej = await api("POST", `/api/admin/billing/payments/${sub2.body.payment.id}/reject`, { admin: ADMIN, body: { note: "Not found (UI test)" } });
  await p.reload({ waitUntil: "load" });
  await waitFor(() => p.evaluate(() => /Rejected/.test(document.getElementById("payRows").textContent)), 8000);
  check("history: a rejected payment shows 'Rejected'; Premium unchanged", rej.status === 200 && /Rejected/.test((await facts(p)).rows) && /Premium/.test((await facts(p)).plan));
  for (const theme of ["light", "dark"]) for (const mobile of [false, true]) {
    const ctx = await ctxFor(browser, { user: U.buyer, name: "Bilal Buyer", theme, mobile });
    const q = await open(ctx, "subscription.html");
    await waitFor(() => q.evaluate(() => /Premium/.test(document.getElementById("subPlan").textContent)), 8000);
    const v = await q.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, badges: document.querySelectorAll(".trust-badge").length }));
    check(`Premium ${theme}/${mobile ? "mobile" : "desktop"}: fits the screen, 8 trust badges`, !v.overflow && v.badges === 8, v);
    await shot(q, `subscription-premium-${theme}-${mobile ? "mobile" : "desktop"}`);
    await ctx.close();
  }
  // expiry: the server returns the account to Basic
  const buyerDoc = harness.userStore.find(u => String(u._id) === U.buyer);
  const keepUntil = buyerDoc.premiumUntil;
  buyerDoc.premiumUntil = new Date(Date.now() - 60000);
  require(path.resolve(__dirname, "../backend/lib/subscription")).forget(U.buyer);
  await p.reload({ waitUntil: "load" });
  await waitFor(() => p.evaluate(() => /Basic/.test(document.getElementById("subPlan").textContent)), 8000);
  f = await facts(p);
  check("expiry: after the end date the page shows Basic, status Expired, 'Ended …', and offers Renew Premium", /Basic/.test(f.plan) && f.status === "Expired" && /^Ended /.test(f.end) && /Renew Premium/.test(await p.textContent("#subActions")), f);
  buyerDoc.premiumUntil = keepUntil;
  require(path.resolve(__dirname, "../backend/lib/subscription")).forget(U.buyer);

  /* ---------- 4. dashboard: compact card -> Manage Subscription opens subscription.html ---------- */
  for (const theme of ["light", "dark"]) {
    const ctx = await ctxFor(browser, { user: U.buyer, name: "Bilal Buyer", theme, mobile: theme === "dark" });
    const d = await open(ctx, "dashboard.html");
    const card = await waitFor(() => d.evaluate(() => { const c = document.getElementById("dashPlan"); return c && !c.hidden ? c.textContent : null; }), 8000);
    const big = await d.evaluate(() => !!document.querySelector(".plan-card, .plan-compare, #payForm, #subscribeBtn"));
    check(`dashboard ${theme}: compact card (Premium, days left, Manage Subscription), no pricing cards or payment forms`, !!card && /Premium/.test(card) && /days? left/.test(card) && /Manage Subscription/.test(card) && !big, card);
    await shot(d, `dashboard-premium-${theme}-${theme === "dark" ? "mobile" : "desktop"}`);
    if (theme === "light") {
      await d.click('#dashPlan a[href="subscription.html"]');
      await d.waitForURL(/subscription\.html/, { timeout: 8000 }).catch(() => {});
      check("dashboard: 'Manage Subscription' opens subscription.html", /subscription\.html/.test(d.url()), d.url());
    }
    await ctx.close();
  }
  {
    const ctx = await ctxFor(browser, { user: U.basic, name: "Hina Basic" });
    const d = await open(ctx, "dashboard.html");
    const card = await waitFor(() => d.evaluate(() => { const c = document.getElementById("dashPlan"); return c && !c.hidden ? c.textContent : null; }), 8000);
    check("dashboard (Basic): Basic, Manage Subscription and a small 'Upgrade to Premium' link", !!card && /Basic/.test(card) && /Manage Subscription/.test(card) && !!(await d.$("#dashPlan .dash-plan-upgrade")), card);
    await d.click("#userMenuBtn").catch(() => {});
    const menu = await d.evaluate(() => { const a = document.querySelector('#userMenuList a[href="subscription.html"]'); return a ? a.textContent : null; });
    check("navigation: 'Plans & Billing' in the account menu and a footer link go to subscription.html", /Plans & Billing/.test(menu || "") && !!(await d.$('footer a[href="subscription.html"]')), menu);
    await ctx.close();
  }
  await ctxB.close();

  /* ---------- 6. Basic meeting: time shown, warning, then a clean end with the upgrade dialog ---------- */
  const room = await api("POST", "/api/rooms", { user: U.basic, body: { name: "Basic limit UI", code: "UILIM1", options: { browserControl: false } } });
  const room2 = await api("POST", "/api/rooms", { user: U.basic, body: { name: "Basic limit UI 2", code: "UILIM2", options: { browserControl: false } } });
  check("(setup) two meetings of a Basic account", [200, 201].includes(room.status) && [200, 201].includes(room2.status), [room, room2]);
  for (const theme of ["light", "dark"]) {
    const ctx = await ctxFor(browser, { user: U.basic, name: "Hina Basic", theme, mobile: theme === "dark" });
    await ctx.grantPermissions(["camera", "microphone"], { origin: BASE });
    const planResp = []; ctx.on("response", rr => { if (rr.url().includes("/api/subscription/meeting/")) planResp.push(rr.status()); }); ctx.on("requestfailed", rq => { if (rq.url().includes("/api/subscription/meeting/")) planResp.push("failed:" + (rq.failure() || {}).errorText); });
    const m = await open(ctx, "meeting.html?room=" + (theme === "light" ? "UILIM1" : "UILIM2"));
    const code = theme === "light" ? "UILIM1" : "UILIM2";
    const banner = await waitFor(() => m.evaluate(() => { const b = document.getElementById("planBanner"); return b ? b.textContent : null; }), 15000);
    if (!banner) console.log("DIAG planResp", JSON.stringify(planResp), "DIAG meeting", JSON.stringify(await m.evaluate(async c => ({ status: document.getElementById("meetStatus").textContent, toasts: document.getElementById("toasts").textContent.slice(0, 300), plan: await fetch("/api/subscription/meeting/" + c, { headers: { Authorization: "Bearer " + sessionStorage.getItem("clouddesk-token") } }).then(r => r.json()).catch(e => String(e)), intro: sessionStorage.getItem("clouddesk-plan-intro-" + c) }), code)));
    check(`meeting ${theme}: at the start a notice says "This meeting has a 60-minute limit. You'll be warned before it ends."`, !!banner && banner.includes("This meeting has a 60-minute limit. You'll be warned before it ends."), banner);
    const geo = await m.evaluate(() => { const b = document.getElementById("planBanner").getBoundingClientRect(), g = document.querySelector(".meet-grid").getBoundingClientRect(); return { h: b.height, gap: g.top - b.bottom, w: b.width }; });
    check(`meeting ${theme}: the notice is compact and above the video/controls (does not cover them)`, geo.h <= (theme === "dark" ? 64 : 48) && geo.gap >= 0, geo);
    await shot(m, `meeting-intro-${theme}-${theme === "dark" ? "mobile" : "desktop"}`);
    const gone = await waitFor(() => m.evaluate(() => document.getElementById("planBanner").hidden), 12000, 300);
    check(`meeting ${theme}: the start notice hides itself after a few seconds`, !!gone);
    const chip = await m.evaluate(() => [...document.querySelectorAll('[data-action="rb-net"][data-mode="participant"],[data-action="rd-net"][data-mode="participant"]')].every(b => !!b.querySelector(".premium-chip")));
    check(`meeting ${theme}: the 'My IP' buttons carry a Premium chip for Basic`, chip);
    await sleep(2500);
    if (theme === "light") {
      await m.reload({ waitUntil: "load" }); await sleep(3000);
      check("meeting: after a reload the start notice is NOT shown again", await m.evaluate(() => { const b = document.getElementById("planBanner"); return !b || b.hidden; }));
    }
    const warnText = () => m.evaluate(() => { const b = document.getElementById("planBanner"); return b && !b.hidden && b.classList.contains("warn") ? b.textContent : null; });
    limits._addUsed(code, 3600 - 115 - (await limits.status(code)).usedSeconds);   // 58 minutes
    const w2 = await waitFor(async () => { const t = await warnText(); return t && t.includes("Your meeting will end in 2 minutes.") ? t : null; }, 12000);
    check(`meeting ${theme}: at 58 minutes a compact banner says "Your meeting will end in 2 minutes."; the meeting continues`, !!w2 && await m.evaluate(() => !/Ended/.test(document.getElementById("meetStatus").textContent)), w2);
    await shot(m, `meeting-58min-${theme}-${theme === "dark" ? "mobile" : "desktop"}`);
    if (theme === "light") {
      const before = (await limits.status(code)).usedSeconds;
      await m.reload({ waitUntil: "load" });
      const again = await waitFor(async () => { const t = await warnText(); return t && t.includes("Your meeting will end in 2 minutes.") ? t : null; }, 15000);
      check("meeting: after a reload at 58 minutes the 2-minute warning is shown again from the SERVER's time (timer not reset)", !!again && (await limits.status(code)).usedSeconds >= before, { again, before, now: (await limits.status(code)).usedSeconds });
    }
    limits._addUsed(code, 60);                                // 59 minutes
    const w1 = await waitFor(async () => { const t = await warnText(); return t && t.includes("Your meeting will end in 1 minute.") ? t : null; }, 12000);
    check(`meeting ${theme}: at 59 minutes "Your meeting will end in 1 minute."`, !!w1, w1);
    await shot(m, `meeting-59min-${theme}-${theme === "dark" ? "mobile" : "desktop"}`);
    limits._addUsed(code, 600);                               // 60 minutes
    const dlg = await waitFor(() => m.evaluate(() => { const d = document.querySelector(".premium-modal"); return d ? d.textContent : null; }), 12000);
    const status = await m.textContent("#meetStatus");
    check(`meeting ${theme}: at 60 minutes the meeting ends cleanly ('Ended: time limit') with 'Unlock with CloudDesk Premium'`, !!dlg && /Unlock with CloudDesk Premium/.test(dlg) && /Upgrade to Premium/.test(dlg) && /Maybe Later/.test(dlg) && /time limit/.test(status), { dlg, status });
    await shot(m, `meeting-limit-dialog-${theme}-${theme === "dark" ? "mobile" : "desktop"}`);
    if (theme === "light") {
      await m.keyboard.press("Tab");
      check("dialog: the keyboard stays inside it", await m.evaluate(() => !!document.activeElement.closest(".premium-modal")));
      await m.click('.premium-modal [data-premium="later"]');
      await m.waitForURL(/dashboard\.html/, { timeout: 8000 }).catch(() => {});
      check("dialog: 'Maybe Later' goes to the dashboard", /dashboard\.html/.test(m.url()), m.url());
    }
    await ctx.close();
  }

  /* ---------- 7. "Subscription" in the main navigation of every page ---------- */
  {
    const PAGES = ["index", "about", "contact", "cookie-policy", "create", "dashboard", "desktop-app", "extension-install", "forgot-password", "google-done", "join", "login", "meeting", "reset-password", "signup", "subscription", "verify-code"];
    const bad = [];
    for (const theme of ["light", "dark"]) {
      const ctx = await ctxFor(browser, { user: U.basic, name: "Hina Basic", theme });
      const pg = await ctx.newPage();
      for (const name of PAGES) {
        await pg.goto(BASE + "/" + name + ".html" + (name === "meeting" ? "?room=UILIM1" : ""), { waitUntil: "load" }).catch(() => {});
        await pg.waitForTimeout(250);
        const v = await pg.evaluate(() => {
          const links = [...document.querySelectorAll('#topLinks a[href="subscription.html"]')];
          const a = links[0];
          const r = a ? a.getBoundingClientRect() : null;
          const cs = a ? getComputedStyle(a) : null;
          return { count: links.length, text: a && a.textContent.trim(), visible: !!r && r.width > 0 && r.height > 0 && cs.visibility !== "hidden", color: cs && cs.color, active: !!a && a.classList.contains("active") && a.getAttribute("aria-current") === "page", minimal: document.body.classList.contains("min") };
        });
        const expectVisible = !v.minimal;               // the meeting room keeps its minimal header (only the logo / Home)
        if (v.count !== 1 || v.text !== "Subscription" || (expectVisible && !v.visible) || (name === "subscription") !== v.active) bad.push({ theme, name, ...v });
      }
      await ctx.close();
    }
    check("navigation: exactly one 'Subscription' link in the main nav of all 17 pages (light + dark), visible, active only on subscription.html", bad.length === 0, bad);
    const ctx = await ctxFor(browser, { user: U.basic, name: "Hina Basic", mobile: true });
    const pg = await open(ctx, "dashboard.html");
    await pg.click("#menuBtn");
    await pg.waitForTimeout(300);
    const vis = await pg.evaluate(() => { const r = document.querySelector('#topLinks a[href="subscription.html"]').getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    await pg.click('#topLinks a[href="subscription.html"]');
    await pg.waitForURL(/subscription\.html/, { timeout: 8000 }).catch(() => {});
    check("navigation (mobile menu): 'Subscription' is in the opened menu and opens subscription.html", vis && /subscription\.html/.test(pg.url()), pg.url());
    await shot(pg, "nav-subscription-active-mobile");
    await ctx.close();
    const ctx2 = await ctxFor(browser, { user: U.basic, name: "Hina Basic", theme: "dark" });
    const p2 = await open(ctx2, "index.html");
    await p2.click('#topLinks a[href="subscription.html"]');
    await p2.waitForURL(/subscription\.html/, { timeout: 8000 }).catch(() => {});
    check("navigation (desktop, dark): clicking 'Subscription' opens subscription.html and it is highlighted", /subscription\.html/.test(p2.url()) && await p2.evaluate(() => document.querySelector('#topLinks a[href="subscription.html"]').classList.contains("active")));
    await shot(p2, "nav-subscription-active-dark-desktop");
    await ctx2.close();
  }

  const real = errors.filter(e => !/getUserMedia|NotAllowedError|Permission|camera|microphone|WebSocket|ERR_/i.test(e));
  check("no script errors on the tested pages", real.length === 0, real.slice(0, 5));
  await browser.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
