// CloudDesk 2.1 features, with the REAL desktop app (Electron) and Google Chrome:
//   A) Remember me: the login survives closing the app (like a Windows restart), logout clears it, an expired login
//      is sent to the login page, recent email suggestions
//   B) Google sign-in: website (account chooser in the same browser) and desktop app (sign-in in the normal browser,
//      the app continues by itself). A stand-in for Google's two endpoints is used; everything else is real.
//   C) Chrome Access requested from someone whose meeting is in the APP: "Accept in Chrome" opens the meeting in their
//      Chrome (already logged in, one-time link), the request moves there, and is accepted there
//   D) Chrome Access controlled FROM the app, with "My IP" (the app makes the requests on its own connection)
//   E) Desktop Access "My IP" (both in the app): the shared computer's connections go out through the controller
// Needs CHROME_PATH and ELECTRON_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-secret-value";
process.env.GOOGLE_AUTH_URL = "http://127.0.0.1:4700/auth";
process.env.GOOGLE_TOKEN_URL = "http://127.0.0.1:4700/token";
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), net = require("net");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const harness = require(path.join(__dirname, "harness.js"));
const APP = path.resolve(__dirname, "..", "desktop");
const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
const ONLY = process.env.PARTS ? process.env.PARTS.split(",") : null;
const want = p => !ONLY || ONLY.includes(p);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-feat-"));
const token = id => jwt.sign({ id }, "test-secret");
const recorder = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
const connected = p => waitFor(() => p.evaluate(() => (window.__pcs || []).some(pc => pc.connectionState === "connected")), 30000, 300);
const NET_ARGS = ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"];

async function launchApp(label, env = {}) {
  const app = await _electron.launch({ executablePath: ELECTRON, args: ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: path.join(TMP, label), CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_TEST_FAKE_MEDIA: "1", CLOUDDESK_INPUT_LOG: path.join(TMP, label + "-input.log"), CLOUDDESK_TEST_AUTO_ALLOW: "1", ...env } });
  await app.context().addInitScript(recorder);
  await app.context().addInitScript(require("./consent-accepted"));   // 2.3.1: this user accepted the cookie banner (remembered emails need it)
  const page = await app.firstWindow();
  await page.waitForLoadState("load");
  return { app, page };
}
async function chrome(label, extraArgs = [], withExt = true) {
  const ctx = await chromium.launchPersistentContext(path.join(TMP, label), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 },
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", ...(withExt ? [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] : []), ...extraArgs] });
  await ctx.addInitScript(recorder);
  await ctx.addInitScript(require("./consent-accepted"));
  return ctx;
}
const loginAs = (page, id, name) => page.evaluate(([t, n]) => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); }, [token(id), name]);
const ctxLogin = (ctx, id, name) => ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000" && !new URLSearchParams(location.search).get("handoff")) { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } }, [token(id), name]);
async function createMeeting(page, name) {
  await page.goto("http://localhost:3000/create.html");
  await page.fill("#meetingName", name);
  await waitFor(async () => !(await page.isDisabled("#createSubmit")), 8000);
  await page.click("#createSubmit");
  await page.waitForURL(/meeting\.html/, { timeout: 15000 });
  return page.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
}
async function joinMeeting(page, code) {
  await page.goto("http://localhost:3000/join.html");
  await page.fill("#joinCode", code);
  await page.click("#joinForm button[type=submit]");
  await page.waitForURL(/meeting\.html/, { timeout: 15000 });
}

/* ---------- a website that reports which address the request came from (127.0.0.1 = owner, 127.0.0.2 = controller) */
const seen = [];
const echo = http.createServer((req, res) => {
  const from = req.socket.remoteAddress.replace(/^::ffff:/, "");
  seen.push({ path: req.url, from, at: Date.now() });
  if (req.url.startsWith("/json")) { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify({ from })); }
  res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  res.end(`<!doctype html><title>IP Check</title><h1 id="from">${from}</h1>`);
});
const lastFrom = p => ([...seen].reverse().find(s => s.path.startsWith(p)) || {}).from;

/* ---------- stand-in for Google's sign-in page and token endpoint */
const codes = new Map();
const google = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:4700");
  if (u.pathname === "/auth") {
    const back = u.searchParams.get("redirect_uri"), st = u.searchParams.get("state");
    google.lastAuth = Object.fromEntries(u.searchParams);
    const code = "code-" + Math.random().toString(36).slice(2);
    codes.set(code, { email: "googleuser@gmail.com", name: "Google User" });
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>Choose an account</title><h1>Choose an account</h1>
      <a id="acct" href="${back}?code=${code}&state=${encodeURIComponent(st)}">Google User · googleuser@gmail.com</a><br>
      <a id="cancel" href="${back}?error=access_denied&state=${encodeURIComponent(st)}">Cancel</a>`);
  }
  if (u.pathname === "/token" && req.method === "POST") {
    let body = ""; req.on("data", c => body += c); req.on("end", () => {
      const q = new URLSearchParams(body); const who = codes.get(q.get("code")); codes.delete(q.get("code"));
      if (!who || q.get("client_secret") !== process.env.GOOGLE_CLIENT_SECRET) { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "invalid_grant" })); }
      const b = o => Buffer.from(JSON.stringify(o)).toString("base64url");
      const idt = b({ alg: "RS256" }) + "." + b({ iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email: who.email, email_verified: true, name: who.name }) + ".sig";
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ access_token: "x", id_token: idt }));
    });
    return;
  }
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise(r => echo.listen(4600, "127.0.0.1", r));
  await new Promise(r => google.listen(4700, "127.0.0.1", r));
  const U = { emily: "e00000000000000000000001", jake: "e00000000000000000000002", sara: "e00000000000000000000003", omar: "e00000000000000000000004" };
  harness.userStore.push(
    { _id: U.emily, name: "Emily Carter", email: "emilycarter@gmail.com", password: await bcrypt.hash("Secret123!", 8) },
    { _id: U.jake, name: "Jake Miller", email: "jakemiller@gmail.com", password: await bcrypt.hash("Secret123!", 8) },
    { _id: U.sara, name: "Sara Khan", email: "sarakhan@gmail.com", password: "x" },
    { _id: U.omar, name: "Omar Ali", email: "omarali@gmail.com", password: "x" });
  // 2.6.0: "My IP" is CloudDesk Premium. The controller's account gets Premium as after an approved payment.
  const givePremium = id => {
    Object.assign(harness.userStore.find(x => String(x._id) === id), { subscriptionStatus: "active", premiumSince: new Date(), premiumUntil: new Date(Date.now() + 30 * 86400000) });
    require(path.resolve(__dirname, "../backend/lib/subscription")).forget(id);
  };

  /* ================= A) Remember me ================= */
  if (want("A")) {
    let { app, page } = await launchApp("remember");
    await page.goto("http://localhost:3000/login.html");
    check("A app login: 'Remember me' is ticked by default in the app", await page.isChecked("#remember"));
    await page.fill("#lEmail", "emilycarter@gmail.com"); await page.fill("#lPass", "Secret123!");
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(/dashboard\.html/, { timeout: 10000 });
    const stored = await page.evaluate(() => ({ local: !!localStorage.getItem("clouddesk-token"), session: !!sessionStorage.getItem("clouddesk-token"), t: localStorage.getItem("clouddesk-token") }));
    const days = stored.t ? (jwt.decode(stored.t).exp - Date.now() / 1000) / 86400 : 0;
    check("A remembered login is kept on disk (localStorage), for 30 days", stored.local && !stored.session && days > 29, `${JSON.stringify({ local: stored.local, session: stored.session })} ${days.toFixed(1)} days`);
    await app.close();
    ({ app, page } = await launchApp("remember"));                           // closing the app = like a Windows restart
    await page.goto("http://localhost:3000/dashboard.html");
    await sleep(1500);
    check("A after closing and reopening the app: still logged in (no login page)", /dashboard\.html/.test(page.url()) && /Emily/.test(await page.textContent("body")), page.url());
    await page.click("#userMenuBtn").catch(() => {});
    await page.click('[data-action="logout"]');
    await sleep(800);
    const gone = await page.evaluate(() => !localStorage.getItem("clouddesk-token") && !sessionStorage.getItem("clouddesk-token"));
    await page.goto("http://localhost:3000/dashboard.html"); await sleep(1200);
    check("A Log out removes the login; the dashboard asks to log in again", gone && /login\.html/.test(page.url()), page.url());
    const pre = await page.evaluate(() => ({ v: document.getElementById("lEmail").value, list: [...document.querySelectorAll("#recentEmails option")].map(o => o.value) }));
    check("A the email used before is suggested (never the password)", pre.v === "emilycarter@gmail.com" && pre.list.includes("emilycarter@gmail.com") && !(await page.inputValue("#lPass")), JSON.stringify(pre));
    // without Remember me
    await page.uncheck("#remember");
    await page.fill("#lPass", "Secret123!");
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(/dashboard\.html/, { timeout: 10000 });
    const t1 = await page.evaluate(() => sessionStorage.getItem("clouddesk-token"));
    check("A without Remember me: a 1-day login, only for this session", !!t1 && (jwt.decode(t1).exp - Date.now() / 1000) / 3600 < 25 && !(await page.evaluate(() => localStorage.getItem("clouddesk-token"))));
    await app.close();
    ({ app, page } = await launchApp("remember"));
    await page.goto("http://localhost:3000/dashboard.html"); await sleep(1200);
    check("A without Remember me: after reopening the app, the login page is shown", /login\.html/.test(page.url()), page.url());
    // expired login
    await page.evaluate(t => { localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Emily Carter"); localStorage.setItem("clouddesk-remember", "1"); }, jwt.sign({ id: U.emily, exp: Math.floor(Date.now() / 1000) - 60 }, "test-secret"));
    await page.goto("http://localhost:3000/dashboard.html"); await sleep(1500);
    check("A an expired login goes to the login page with a clear message", /login\.html\?expired=1/.test(page.url()) && /expired/i.test(await page.textContent("#toasts")) && !(await page.evaluate(() => localStorage.getItem("clouddesk-token"))), page.url());
    // a login the server no longer accepts (account deleted / secret changed) -> /api/auth/me 401
    await page.evaluate(t => { localStorage.setItem("clouddesk-token", t); localStorage.setItem("clouddesk-user", "Ghost"); }, jwt.sign({ id: "f00000000000000000000099" }, "test-secret", { expiresIn: "1d" }));
    await page.goto("http://localhost:3000/dashboard.html");
    await waitFor(() => /login\.html/.test(page.url()), 6000);
    check("A a login the server refuses (unknown account) is removed too", /login\.html/.test(page.url()), page.url());
    await app.close();
  }

  /* ================= B) Google sign-in ================= */
  if (want("B")) {
    const ctx = await chrome("google-web", [], false);
    const p = await ctx.newPage();
    await p.goto("http://localhost:3000/login.html");
    const shown = await waitFor(() => p.evaluate(() => { const b = document.querySelector("[data-google-login]"); return b && b.offsetParent !== null; }), 5000);
    check("B website: 'Continue with Google' is shown (server has Google sign-in configured)", !!shown);
    await p.check("#remember");
    await p.click("[data-google-login]");
    await p.waitForURL(/127\.0\.0\.1:4700\/auth/, { timeout: 8000 });
    check("B Google's own account chooser is asked for (prompt=select_account), with the right return address", google.lastAuth.prompt === "select_account" && google.lastAuth.redirect_uri === "http://localhost:3000/api/auth/google/callback" && /openid/.test(google.lastAuth.scope), JSON.stringify(google.lastAuth).slice(0, 160));
    await p.click("#acct");
    await p.waitForURL(/dashboard\.html/, { timeout: 10000 });
    const g = await p.evaluate(() => ({ t: localStorage.getItem("clouddesk-token"), u: localStorage.getItem("clouddesk-user"), hash: location.hash }));
    const gu = harness.userStore.find(x => x.email === "googleuser@gmail.com");
    check("B website: signed in with the chosen Google account (account created, remembered, token not left in the address bar)", !!g.t && g.u === "Google User" && !!gu && jwt.decode(g.t).id === String(gu._id) && !g.hash, JSON.stringify({ u: g.u, hash: g.hash }));
    // cancel
    await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await p.goto("http://localhost:3000/login.html");
    await waitFor(() => p.evaluate(() => document.querySelector("[data-google-login]").offsetParent !== null), 5000);
    await p.click("[data-google-login]");
    await p.waitForURL(/4700\/auth/);
    await p.click("#cancel");
    await p.waitForURL(/google-done\.html/);
    await sleep(500);
    check("B cancelling at Google shows a clear message and logs nobody in", /cancelled/i.test(await p.textContent("#googleMsg")) && !(await p.evaluate(() => localStorage.getItem("clouddesk-token") || sessionStorage.getItem("clouddesk-token"))));
    // desktop app: the sign-in happens in the normal browser
    const extLog = path.join(TMP, "external.log");
    const { app, page } = await launchApp("google-app", { CLOUDDESK_TEST_EXTERNAL_LOG: extLog });
    await page.goto("http://localhost:3000/login.html");
    await waitFor(() => page.evaluate(() => document.querySelector("[data-google-login]").offsetParent !== null), 5000);
    await page.click("[data-google-login]");
    const opened = await waitFor(() => { try { return fs.readFileSync(extLog, "utf8").trim().split("\n").pop(); } catch { return ""; } }, 5000);
    check("B app: Google sign-in opens in the normal browser (not inside the app window)", !!opened && /\/api\/auth\/google\/start\?desktop=1/.test(opened) && /localhost:3000\/login\.html/.test(page.url()), opened || "nothing opened");
    await p.goto(opened);
    await p.waitForURL(/4700\/auth/);
    await p.click("#acct");
    await p.waitForURL(/google-done\.html/);
    await sleep(400);
    check("B browser: says 'go back to the CloudDesk app' (no login in the browser itself)", /back to the CloudDesk app/i.test(await p.textContent("#googleMsg")) && !(await p.evaluate(() => localStorage.getItem("clouddesk-token") || sessionStorage.getItem("clouddesk-token"))));
    await page.waitForURL(/dashboard\.html/, { timeout: 10000 }).catch(() => {});
    check("B app: continues by itself and is signed in with the Google account (remembered)", /dashboard\.html/.test(page.url()) && (await page.evaluate(() => localStorage.getItem("clouddesk-user"))) === "Google User", page.url());
    const replay = await page.evaluate(async n => (await fetch("/api/auth/google/desktop-poll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nonce: n }) })).status, new URL(opened).searchParams.get("nonce"));
    check("B app: the sign-in result can be collected only once", replay === 202, String(replay));
    await app.close(); await ctx.close();
  }

  /* ================= C) Chrome Access requested from the app -> accepted in Chrome ================= */
  if (want("C")) {
    const chromeLog = path.join(TMP, "chrome.log");
    const { app, page: w } = await launchApp("handoff-app", { CLOUDDESK_TEST_CHROME_LOG: chromeLog });
    await loginAs(w, U.emily, "Emily Carter");
    const code = await createMeeting(w, "Handoff Test");
    const jctx = await chrome("handoff-jake"); await ctxLogin(jctx, U.jake, "Jake Miller");
    const j = await jctx.newPage();
    await joinMeeting(j, code);
    check("C meeting connected (app <-> Chrome)", !!(await connected(j)) && !!(await connected(w)));
    await sleep(800);
    await j.click('[data-action="request-access"]');
    const card = await waitFor(() => w.evaluate(() => { const c = document.getElementById("accessCard"); const b = c.querySelector('[data-action="accept"]'); return !c.hidden && b.textContent === "Accept in Chrome" && !b.disabled ? c.textContent : ""; }), 15000);
    check("C app: the Chrome Access request shows 'Accept in Chrome' (enabled) with an explanation", !!card && /opens this meeting in your Google Chrome/.test(card), card ? "" : await w.textContent("#accessCard"));
    const startPid = (harness.accessStore.find(s => s.code === code) || {}).ownerPid;
    await w.click('#accessCard [data-action="accept"]');
    const url = await waitFor(() => { try { return fs.readFileSync(chromeLog, "utf8").trim().split("\n").pop(); } catch { return ""; } }, 8000);
    check("C app: opens the meeting in Google Chrome with a one-time login link", !!url && /\/meeting\.html\?room=/.test(url) && /handoff=/.test(url) && /takeover=/.test(url), url || "nothing");
    // Emily's own Chrome (with the extension, NOT logged in to CloudDesk)
    const ectx = await chrome("handoff-emily");
    const e = await ectx.newPage();
    await e.goto(url);
    await e.waitForURL(u => /meeting\.html/.test(u.href) && !/handoff=/.test(u.href), { timeout: 10000 });
    check("C Chrome: logged in by the link (no login page) and the code is gone from the address bar", /meeting\.html$/.test(e.url().split("?")[0]) && !/handoff|takeover/.test(e.url()), e.url());
    const moved = await waitFor(() => w.evaluate(() => { const m = document.getElementById("movedAway"); return m && m.getBoundingClientRect().width > 0 ? m.textContent : ""; }), 15000);
    check("C app: shows that the meeting continues in Google Chrome (camera/mic off there)", !!moved && /continues in Google Chrome/.test(moved));
    check("C Jake stays in the meeting, now connected to Emily's Chrome", !!(await connected(e)) && !!(await waitFor(() => j.evaluate(() => (window.__pcs || []).slice(-1)[0]?.connectionState === "connected"), 20000)));
    const ecard = await waitFor(() => e.evaluate(() => { const c = document.getElementById("accessCard"); const b = c.querySelector('[data-action="accept"]'); return !c.hidden && !b.disabled && b.textContent === "Accept" ? { t: c.textContent, att: c.classList.contains("access-attention") } : null; }), 20000);
    check("C Chrome: the SAME request is waiting there, highlighted, ready to Accept", !!ecard && ecard.att && /You chose Accept in the CloudDesk app|asks to control your Chrome/.test(ecard.t), ecard ? "" : await e.textContent("#accessCard"));
    const sess = harness.accessStore.find(s => s.code === code);
    check("C server: the same request (still pending) now belongs to Emily's Chrome window", !!sess && sess.state === "pending" && sess.ownerUserId === U.emily && sess.ownerPid !== startPid, sess ? sess.state + " " + sess.ownerPid : "none");
    await e.click('#accessCard [data-action="accept"]');
    const live = await waitFor(() => j.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 30000, 300);
    check("C accepted in Chrome: Jake controls Emily's Chrome window (Chrome Access active)", !!live && harness.accessStore.some(s => s.code === code && s.state === "active"));
    const again = await e.evaluate(async c => (await fetch("/api/auth/handoff/redeem", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: c }) })).status, new URL(url).searchParams.get("handoff"));
    check("C the one-time link cannot be used again", again === 400, String(again));
    await j.click('[data-action="close-remote-browser"]').catch(() => {});
    await app.close(); await jctx.close(); await ectx.close();
  }

  /* ================= D) Chrome Access controlled FROM the app, with My IP ================= */
  if (want("D")) {
    const octx = await chrome("myip-owner", ["--host-resolver-rules=MAP shop.nettest 127.0.0.1", ...NET_ARGS]); await ctxLogin(octx, U.sara, "Sara Khan");
    const o = await octx.newPage();
    const code = await createMeeting(o, "My IP from the app");
    const { app, page: c } = await launchApp("myip-ctrl", { CLOUDDESK_TEST_RESOLVE: "shop.nettest=127.0.0.1", CLOUDDESK_TEST_BIND: "127.0.0.2", CLOUDDESK_ALLOW_LOCAL: "1" });
    await loginAs(c, U.omar, "Omar Ali");
    await joinMeeting(c, code);
    await connected(c); await connected(o);
    const sw = octx.serviceWorkers()[0] || await octx.waitForEvent("serviceworker");
    const win = await sw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
    await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://shop.nettest:4600/page", active: false }), win);
    const shop = await waitFor(() => octx.pages().find(p => p.url().includes("shop.nettest")), 8000);
    await shop.waitForLoadState("load").catch(() => {});
    await o.bringToFront();
    await sleep(800);
    await c.click('[data-action="request-access"]');
    await waitFor(() => o.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
    await o.click('#accessCard [data-action="accept"]');
    const ready = await waitFor(() => c.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 30000, 300);
    check("D the app controls the owner's Chrome (Chrome Access)", !!ready);
    seen.length = 0;
    await shop.reload(); await shop.waitForLoadState("load").catch(() => {});
    check("D Owner's IP: the website sees the owner's address", lastFrom("/page") === "127.0.0.1", String(lastFrom("/page")));
    // Basic: the upgrade dialog, nothing goes through the app
    seen.length = 0;
    await c.click('[data-action="rb-net"][data-mode="participant"]');
    const dlg = await waitFor(() => c.evaluate(() => { const d = document.querySelector(".premium-modal"); return d ? d.textContent : null; }), 8000, 200);
    check("D Basic account: 'My IP' opens the 'Unlock with CloudDesk Premium' dialog", !!dlg && /Unlock with CloudDesk Premium/.test(dlg), String(dlg));
    await c.click('.premium-modal [data-premium="later"]');
    check("D Basic account: the route stays on the owner's IP", await c.evaluate(() => document.getElementById("rbNet").dataset.mode === "owner"));
    givePremium(U.omar);
    seen.length = 0;
    await c.click('[data-action="rb-net"][data-mode="participant"]');
    const via = await waitFor(() => lastFrom("/page"), 20000);
    check("D My IP from the app: the page is loaded through the APP's connection (the website sees the controller)", via === "127.0.0.2", String(via));
    const info = await c.textContent("#rbNetInfo");
    check("D the app shows 'Websites see your IP'", /your IP/.test(info), info);
    seen.length = 0;
    await c.click('[data-action="rb-net"][data-mode="owner"]');
    await waitFor(() => c.evaluate(() => document.getElementById("rbNet").dataset.mode === "owner"), 15000);
    await shop.reload(); await shop.waitForLoadState("load").catch(() => {});
    check("D back to Owner's IP: the owner's own connection again", lastFrom("/page") === "127.0.0.1", String(lastFrom("/page")));
    await c.click('[data-action="close-remote-browser"]').catch(() => {});
    await app.close(); await octx.close();
  }

  /* ================= E) Desktop Access "My IP" (both people in the app) ================= */
  if (want("E")) {
    const { app: oa, page: o } = await launchApp("dnet-owner", { CLOUDDESK_TEST_PROXY: "1", CLOUDDESK_ALLOW_LOCAL: "1" });
    const { app: ca, page: c } = await launchApp("dnet-ctrl", { CLOUDDESK_TEST_BIND: "127.0.0.2", CLOUDDESK_ALLOW_LOCAL: "1" });
    givePremium(U.omar);                                   // 2.6.0: "My IP" is CloudDesk Premium
    await loginAs(o, U.sara, "Sara Khan"); await loginAs(c, U.omar, "Omar Ali");
    const code = await createMeeting(o, "Desktop IP");
    await joinMeeting(c, code);
    await connected(c); await connected(o);
    await sleep(800);
    await c.click('[data-action="request-desktop"]');
    await waitFor(() => o.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
    await o.click('#accessCard [data-action="accept"]');
    const ready = await waitFor(() => c.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "ready"), 30000, 300);
    check("E Desktop Access running (app -> app)", !!ready);
    const n0 = await waitFor(() => c.evaluate(() => { const b = document.querySelector('[data-action="rd-net"][data-mode="participant"]'); return b && !b.disabled ? document.getElementById("rdNetInfo").textContent : ""; }), 10000);
    check("E controller: a Network switch (Owner's IP / My IP) is shown, My IP available", !!n0 && /own IP/.test(n0), n0 || await c.textContent("#rdNetInfo"));
    check("E owner: the red bar says the computer uses its own IP", /your IP/.test(await o.textContent("#rdHostNet")));
    await c.click('[data-action="rd-net"][data-mode="participant"]');
    const st = await waitFor(async () => { const s = await o.evaluate(() => window.CloudDeskDesktop.net.state()); return s.mode === "participant" && s.active && s.port ? s : null; }, 15000);
    check("E owner's app: the network route is on (local proxy running, Windows proxy set)", !!st && st.systemProxy, JSON.stringify(st));
    const viaProxy = (target) => new Promise(res => {
      const r = http.request({ host: "127.0.0.1", port: st.port, method: "GET", path: target, headers: { host: new URL(target).host } }, rr => { let b = ""; rr.on("data", d => b += d); rr.on("end", () => { try { res(JSON.parse(b).from); } catch { res("bad:" + b.slice(0, 80)); } }); });
      r.on("error", e => res("error:" + e.message)); r.end();
    });
    const viaConnect = () => new Promise(res => {
      const s = net.connect(st.port, "127.0.0.1", () => s.write("CONNECT 127.0.0.1:4600 HTTP/1.1\r\nHost: 127.0.0.1:4600\r\n\r\n"));
      let buf = "", sent = false;
      s.on("data", d => {
        buf += d;
        if (!sent && /200 Connection Established\r\n\r\n/.test(buf)) { sent = true; buf = ""; s.write("GET /json HTTP/1.1\r\nHost: 127.0.0.1:4600\r\nConnection: close\r\n\r\n"); }
      });
      s.on("end", () => { const m = buf.match(/\{"from":"([^"]+)"\}/); res(m ? m[1] : "none:" + buf.slice(0, 80)); });
      s.on("error", e => res("error:" + e.message));
    });
    check("E My IP: a program on the shared computer (HTTP) is seen with the CONTROLLER's address", (await viaProxy("http://127.0.0.1:4600/json")) === "127.0.0.2");
    check("E My IP: an HTTPS-style tunnel (CONNECT) also goes out through the controller", (await viaConnect()) === "127.0.0.2");
    const ownerBar = await o.textContent("#rdHostNet");
    check("E owner: the red bar says the computer goes online through the controller's connection", /Omar Ali's IP/.test(ownerBar), ownerBar);
    await o.click('[data-action="rd-pause"]');
    await sleep(800);
    check("E owner takes back control: the owner's own connection is used meanwhile", (await viaProxy("http://127.0.0.1:4600/json")) === "127.0.0.1");
    await o.click('[data-action="rd-pause"]');
    await sleep(800);
    check("E control given back: through the controller again", (await viaProxy("http://127.0.0.1:4600/json")) === "127.0.0.2");
    await c.click('[data-action="rd-net"][data-mode="owner"]');
    const off = await waitFor(async () => { const s = await o.evaluate(() => window.CloudDeskDesktop.net.state()); return s.mode === "owner" && !s.port ? s : null; }, 15000);
    check("E back to Owner's IP: the route and the Windows proxy are switched off", !!off && !off.systemProxy, JSON.stringify(off));
    await c.click('[data-action="rd-net"][data-mode="participant"]');
    await waitFor(async () => (await o.evaluate(() => window.CloudDeskDesktop.net.state())).mode === "participant", 15000);
    await c.click('[data-action="rd-end"]');
    const ended = await waitFor(async () => { const s = await o.evaluate(() => window.CloudDeskDesktop.net.state()); return s.mode === "owner" && !s.systemProxy ? s : null; }, 15000);
    check("E ending Desktop Access always switches the route off (owner's own settings back)", !!ended, JSON.stringify(ended));
    // a website controller (no app) cannot pick My IP for Desktop Access, and is told why
    await oa.close(); await ca.close();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
