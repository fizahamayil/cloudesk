// 2.2.0 online status, admin page and meeting badges - end to end: the REAL desktop app (Electron, desktop/) and
// Google Chrome (website) against the REAL backend (harness.js stand-in database).
// Checks: the one-time privacy notice in the app, heartbeat -> online from the app (with this computer's MAC address
// and name) and from Chrome (no MAC), participant badges "Desktop app" / "Chrome", the join toast, the access request
// card names the client, closing a page = offline at once, the admin page works for an admin only, log out.
// Needs CHROME_PATH and ELECTRON_PATH. Linux: run under xvfb-run.
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
const path = require("path");
const fs = require("fs");
const os = require("os");
const { chromium, _electron } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const deviceInfo = require(path.resolve(__dirname, "../desktop/src/net/device-info"));
const APP = path.resolve(__dirname, "..", "desktop");
const CHROME = process.env.CHROME_PATH, ELECTRON = process.env.ELECTRON_PATH;
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-presence-"));
const token = id => jwt.sign({ id }, "test-secret");
const OWNER = "e00000000000000000000001", GUEST = "e00000000000000000000002";
const openConns = id => harness.connectionStore.filter(c => c.userId === id && !c.disconnectedAt);
const user = id => harness.userStore.find(u => String(u._id) === id);

(async () => {
  harness.userStore.push({ _id: OWNER, name: "Alex", email: "alex@example.com" }, { _id: GUEST, name: "Jamie", email: "jamie@example.com" });
  const UD = path.join(TMP, "ud");
  const app = await _electron.launch({ executablePath: ELECTRON, args: process.env.ELECTRON_PACKAGED ? ["--no-sandbox"] : ["--no-sandbox", APP],
    env: { ...process.env, CLOUDDESK_USER_DATA: UD, CLOUDDESK_SERVER: "http://localhost:3000", CLOUDDESK_TEST_AUTO_ALLOW: "1", CLOUDDESK_TEST_FAKE_MEDIA: "1" } });
  const w = await app.firstWindow();
  await w.waitForLoadState("load");

  // ---------- one-time privacy notice (desktop app, first start) ----------
  const notice = await waitFor(() => w.evaluate(() => { const n = document.getElementById("privacyNotice"); return n && n.offsetParent !== null ? n.textContent : ""; }), 8000);
  check("app first start: a short privacy notice is shown", !!notice && /online status, IP address/.test(notice) && /computer name and MAC address/.test(notice), notice);
  await w.click("#privacyNoticeOk");
  check("the notice closes with OK", await w.evaluate(() => !document.getElementById("privacyNotice")));
  await w.reload(); await sleep(1500);
  check("...and is not shown again (remembered by the app)", await w.evaluate(() => !document.getElementById("privacyNotice")));
  // (the test server address comes from CLOUDDESK_SERVER, so the app keeps the flag in memory for this run; on a real
  // installation it is saved in settings.json next to the server address)

  // ---------- desktop app: heartbeat -> online, with MAC address and computer name ----------
  await w.evaluate(t => { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); }, token(OWNER));
  await w.goto("http://localhost:3000/dashboard.html");
  const appConn = await waitFor(() => openConns(OWNER).find(c => c.client === "desktop-app"), 10000);
  const expect = deviceInfo.collect();
  check("desktop app: a heartbeat makes the user online", !!appConn && user(OWNER).online === true, JSON.stringify(appConn && { client: appConn.client, page: appConn.page }));
  check("desktop app is detected as the desktop app (not a browser)", appConn && appConn.client === "desktop-app" && user(OWNER).lastClient === "desktop-app");
  check("desktop app sends this computer's MAC address (adapter used for the internet)", appConn && !!expect.mac && appConn.mac === expect.mac, appConn && `${appConn.mac} / expected ${expect.mac} (${expect.adapter})`);
  check("desktop app sends the computer name, local IP and app version", appConn && appConn.computerName === os.hostname().slice(0, 64) && appConn.localIp === expect.localIp && appConn.appVersion === require("../desktop/package.json").version, appConn && JSON.stringify({ n: appConn.computerName, ip: appConn.localIp, v: appConn.appVersion }));
  check("the page is stored with the connection", appConn && appConn.page === "dashboard.html", appConn && appConn.page);

  // meeting in the app
  await w.goto("http://localhost:3000/create.html");
  await w.fill("#meetingName", "Presence Test");
  await sleep(2500);
  await w.click("#createSubmit");
  await w.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await w.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const meetConn = await waitFor(() => openConns(OWNER).find(c => c.client === "desktop-app" && c.meetingCode === code), 10000);
  check("desktop app in a meeting: the meeting code is stored with its connection", !!meetConn, code);

  // ---------- Chrome guest joins ----------
  const browser = await chromium.launch({ executablePath: CHROME, headless: false, args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const gctx = await browser.newContext();
  await gctx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(GUEST)]);
  const g = await gctx.newPage();
  await g.goto("http://localhost:3000/join.html");
  await g.fill("#joinCode", code);
  await g.click("#joinForm button[type=submit]");
  await g.waitForURL(/meeting\.html/, { timeout: 15000 });
  const gConn = await waitFor(() => openConns(GUEST).find(c => c.meetingCode === code), 10000);
  check("Chrome: a heartbeat makes the guest online, detected as Chrome", !!gConn && gConn.client === "browser" && gConn.browserName === "Chrome" && user(GUEST).lastClient === "chrome", gConn && JSON.stringify({ c: gConn.client, b: gConn.browserName }));
  check("Chrome: no MAC address or computer name (browsers cannot read them)", gConn && !gConn.mac && !gConn.computerName && !user(GUEST).lastMac);
  check("same user in the app and in Chrome are separate connections (app + Chrome guest = 2 users online)", openConns(OWNER).length >= 1 && openConns(GUEST).length === 1);

  // ---------- badges and the join toast ----------
  const toast = await waitFor(() => w.evaluate(() => [...document.querySelectorAll("#toasts .toast")].map(t => t.textContent).find(t => /joined from/.test(t)) || ""), 15000);
  check("host (app) sees the toast 'Jamie joined from Chrome'", /^Jamie joined from Chrome$/.test(toast || ""), toast);
  const hostBadges = await waitFor(() => w.evaluate(() => { const li = [...document.querySelectorAll("#participants li")].find(l => /Jamie/.test(l.querySelector(".grow").textContent)); return li && li.querySelector(".client-badge") ? li.querySelector(".client-badge").textContent : ""; }), 10000);
  check("host's participant list: badge 'Chrome' next to Jamie", hostBadges === "Chrome", hostBadges);
  const guestBadge = await waitFor(() => g.evaluate(() => { const li = [...document.querySelectorAll("#participants li")].find(l => /Alex/.test(l.querySelector(".grow").textContent)); return li && li.querySelector(".client-badge") ? li.querySelector(".client-badge").textContent : ""; }), 10000);
  check("guest's participant list: badge 'Desktop app' next to the host", guestBadge === "Desktop app", guestBadge);
  const guestToast = await waitFor(() => g.evaluate(() => [...document.querySelectorAll("#toasts .toast")].map(t => t.textContent).find(t => /joined from|from the desktop app/.test(t)) || ""), 8000);
  check("guest sees 'Alex joined from the desktop app' (the host's info answer counts as joined when the host rejoins) or no toast", !guestToast || /Alex joined from the desktop app/.test(guestToast), guestToast || "no toast (host was already there)");
  const ownBadge = await g.evaluate(() => document.querySelector("#participants li.me .client-badge")?.textContent || "");
  check("each person also sees their own client badge", ownBadge === "Chrome", ownBadge);
  const leak = await g.evaluate(() => document.body.innerText);
  check("the guest's page never shows the host's IP or MAC address", !leak.includes(expect.mac) && !(appConn && appConn.ip && leak.includes(appConn.ip + " ")));

  // ---------- the access request card names the client ----------
  await g.click('[data-action="request-desktop"]');
  const from = await waitFor(() => w.evaluate(() => { const f = document.getElementById("accessFrom"); return f && !f.hidden && f.offsetParent !== null ? f.textContent : ""; }), 15000);
  check("the access request card says which client the request came from ('Sent from Chrome')", /Sent from\s*Chrome/.test(from || ""), from);
  await w.click('#accessCard [data-action="reject"]').catch(() => {});

  // ---------- Alex's Chrome tab (a user page) ----------
  const actx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // signed in once: after the log out below this tab must stay logged out
  await actx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000" && window.name !== "signed-in") { window.name = "signed-in"; sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Alex"); } }, [token(OWNER)]);
  const d = await actx.newPage();
  await d.goto("http://localhost:3000/dashboard.html");
  await waitFor(() => openConns(OWNER).some(c => c.client === "browser"), 10000);
  check("user website: a normal user sees no Admin link anywhere", await d.evaluate(() => document.querySelectorAll('a[href="admin"], a[href="/admin"], a[href="admin.html"]').length === 0));

  // ---------- the admin page: its own username + password, only for a logged-in admin account ----------
  const adctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await adctx.addInitScript(t => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Site Admin"); } }, harness.adminLogin());
  const a = await adctx.newPage();
  await a.goto("http://localhost:3000/admin");
  const view = name => a.evaluate(n => { const v = document.querySelector(`#adminAuth [data-pane="${n}"]`); return !!v && !v.hidden && !document.getElementById("adminAuth").hidden; }, name);
  const setupShown = await waitFor(() => view("setup"), 8000);
  check("admin: first start on the server computer: 'Create the admin account' (no terminal) and no data", !!setupShown && !(await a.evaluate(() => document.body.innerText)).includes(expect.mac));
  await a.fill("#setupUser", "site-admin");
  await a.fill("#setupPass", "short");
  await a.fill("#setupPass2", "short");
  await a.click("#setupBtn");
  const weakMsg = await waitFor(() => a.evaluate(() => { const e = document.getElementById("setupMsg"); return !e.hidden ? e.textContent : ""; }), 8000);
  check("admin: a weak password is refused with a clear message", /at least 12/.test(weakMsg || ""), weakMsg);
  await a.fill("#setupPass", "E2e#Admin-Pass-2026");
  check("admin: the password rules turn green while typing", await a.evaluate(() => [...document.querySelectorAll('[data-rules-for="setupPass"] li')].every(li => li.classList.contains("ok"))));
  await a.fill("#setupPass2", "E2e#Admin-Pass-2026");
  await a.fill("#setupEmail", "owner@example.com");
  await a.click("#setupBtn");
  const opened = await waitFor(() => a.evaluate(() => document.querySelectorAll("#adminRows tr[data-id]").length === 3 && document.getElementById("adminAuth").hidden), 10000);
  check("admin: after creating the account the admin page opens at once", !!opened);
  check("admin: the header shows the admin, not the user website menu", await a.evaluate(() => !document.getElementById("adminMenu").hidden && !document.getElementById("userMenu") && !document.getElementById("guestActions")));
  await a.click("#adminMenuBtn");
  await a.click("#adminSignOutBtn");
  await waitFor(() => view("login"), 8000);
  check("admin: 'Sign out' shows the admin sign-in (no table, session gone)", await a.evaluate(() => document.getElementById("adminApp").hidden && document.querySelectorAll("#adminRows tr[data-id]").length === 0 && !sessionStorage.getItem("clouddesk-admin-token") && !localStorage.getItem("clouddesk-admin-token")));
  await a.fill("#loginUser", "alex@example.com");
  await a.fill("#loginPass", "Wrong#Password-1");
  await a.click("#loginBtn");
  const wrong = await waitFor(() => a.evaluate(() => { const e = document.getElementById("loginMsg"); return !e.hidden && /Wrong/.test(e.textContent) ? e.textContent : ""; }), 8000);
  await waitFor(() => a.evaluate(() => !document.getElementById("loginBtn").disabled), 5000);
  check("admin: a user's email cannot sign in here; a wrong password shows an error and no data", /Wrong username or password/.test(wrong || "") && await a.evaluate(() => document.getElementById("adminApp").hidden), wrong);
  await a.click('[data-go="forgot"]');
  check("admin: 'Forgot password?' opens the reset (and on the server computer offers 'set a new password here')", !!(await waitFor(() => view("forgot"), 5000)) && await a.evaluate(() => !document.getElementById("resetHereBox").hidden));
  await a.click('#adminAuth [data-pane="forgot"] [data-go="login"]');
  await waitFor(() => view("login"), 5000);
  await a.fill("#loginUser", "site-admin");
  await a.fill("#loginPass", "E2e#Admin-Pass-2026");
  await a.click("#loginBtn");
  const rows = await waitFor(() => a.evaluate(() => document.querySelectorAll("#adminRows tr[data-id]").length), 10000);
  check("admin: signing in with the admin account shows the users table", rows === 3, rows);
  const alexRow = await waitFor(() => a.evaluate(() => { const r = [...document.querySelectorAll("#adminRows tr[data-id]")].find(tr => /Alex/.test(tr.textContent) && /Chrome/.test(tr.textContent)); return r ? r.innerText : ""; }), 10000);
  check("admin: Alex is online with both clients (Desktop app + Chrome), MAC and computer name", /Online/.test(alexRow) && /Desktop app/.test(alexRow) && /Chrome/.test(alexRow) && alexRow.includes(expect.mac) && alexRow.includes(os.hostname().slice(0, 64)), alexRow.replace(/\s+/g, " "));
  const jamieRow = await a.evaluate(() => [...document.querySelectorAll("#adminRows tr[data-id]")].find(tr => /Jamie/.test(tr.textContent))?.innerText || "");
  check("admin: Jamie's MAC shows '— (browser)' and the meeting code is shown", /— \(browser\)/.test(jamieRow) && jamieRow.includes(code), jamieRow.replace(/\s+/g, " "));
  await a.fill("#adminSearch", "jamie");
  check("admin: search filters the table", (await a.evaluate(() => document.querySelectorAll("#adminRows tr[data-id]").length)) === 1);
  await a.fill("#adminSearch", "");
  await a.click('.admin-filters [data-filter="desktop"]');
  check("admin: filter 'Desktop app' shows only users in the app", (await a.evaluate(() => [...document.querySelectorAll("#adminRows tr[data-id]")].map(t => t.innerText).join("|"))).match(/Alex/) && (await a.evaluate(() => document.querySelectorAll("#adminRows tr[data-id]").length)) === 1);
  await a.click('.admin-filters [data-filter="all"]');
  await a.click("#adminRows tr[data-id]:has-text('Alex')");
  const panel = await waitFor(() => a.evaluate(() => document.getElementById("adminPanel").classList.contains("open") && document.querySelectorAll("#adminPanelBody .conn").length ? document.getElementById("adminPanelBody").innerText : ""), 8000);
  check("admin: clicking a user opens the detail panel with current connections and history", !!panel && /Current connections \(\d+\)/i.test(panel) && /History \(\d+\)/i.test(panel) && panel.includes(expect.mac), (panel || "").slice(0, 160).replace(/\s+/g, " "));
  await a.click("#adminPanelClose");
  check("admin: the admin session is kept in this browser (30 days, until Sign out)", await a.evaluate(() => !!localStorage.getItem("clouddesk-admin-token") && !sessionStorage.getItem("clouddesk-admin-token")));
  // account settings
  await a.click("#adminMenuBtn");
  await a.click("#adminAccountBtn");
  await a.fill("#accName", "Owner Person");
  await a.fill("#accCurrent", "E2e#Admin-Pass-2026");
  await a.click("#accountSave");
  const named = await waitFor(() => a.evaluate(() => document.getElementById("accountModal").hidden && document.getElementById("adminMeName").textContent), 8000);
  check("admin: 'Account settings' changes the admin's name", named === "Owner Person", named);
  // a logged-in USER opening the admin page is sent to the home page
  const ga = await gctx.newPage();
  await ga.goto("http://localhost:3000/admin");
  const signin = await waitFor(() => /\/(index\.html)?$/.test(new URL(ga.url()).pathname) && ga.evaluate(() => !document.getElementById("adminApp")), 8000);
  check("a logged-in user opening /admin is sent to the home page and gets no data", !!signin && !(await ga.evaluate(() => document.body.innerText)).includes(expect.mac));
  const api401 = await ga.evaluate(async () => (await fetch("/api/admin/users", { headers: { Authorization: "Bearer " + sessionStorage.getItem("clouddesk-token") } })).status);
  check("a user login gives no admin API access (403)", api401 === 403, api401);
  await ga.waitForLoadState("load"); await sleep(1000); await ga.close();   // a tab killed while it still loads is sometimes never told by Chrome: the server then notices after 60 s
  // delete a user (Jamie, after the meeting checks are done below)

  // ---------- closing a page / logging out = offline at once ----------
  await waitFor(() => openConns(GUEST).length === 1, 5000);   // the second tab above has signed off
  const before = openConns(GUEST).length;
  await g.close();
  const gone = await waitFor(() => openConns(GUEST).length === 0 && user(GUEST).online === false, 5000);
  check("closing the guest's meeting page: offline immediately (not after 60 s)", !!gone && before === 1, `${before} -> ${openConns(GUEST).length}`);
  const adminConn = openConns(OWNER).find(c => c.client === "browser");
  await d.click("#userMenuBtn");
  await d.click('[data-action="logout"]');
  const loggedOut = await waitFor(() => adminConn && harness.connectionStore.find(c => c._id === adminConn._id).endReason === "logout", 5000);
  // a page closed the moment it opened (10 times, with a slow answer from the server): never left online
  const ectx = await browser.newContext();
  await ectx.addInitScript(([t]) => { if (location.origin === "http://localhost:3000") { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Jamie"); } }, [token(GUEST)]);
  // the SERVER answers slowly (holding the request in the browser would also hold back the page's goodbye)
  const end0 = require("http").ServerResponse.prototype.end;
  require("http").ServerResponse.prototype.end = function (...x) { if (this.req && /^\/api\/presence\/heartbeat/.test(this.req.originalUrl || this.req.url)) { setTimeout(() => end0.apply(this, x), 400); return this; } return end0.apply(this, x); };
  let reached = 0;
  for (let i = 0; i < 10; i++) { const n = harness.connectionStore.length, q = await ectx.newPage(); await q.goto("http://localhost:3000/index.html"); if (await waitFor(() => harness.connectionStore.length > n, 5000, 20)) reached++; await q.close(); }
  require("http").ServerResponse.prototype.end = end0;
  const early = await waitFor(() => openConns(GUEST).length === 0 && user(GUEST).online === false, 5000);
  check("pages closed before the server's first answer: offline at once", !!early && reached === 10, reached + " opened, " + openConns(GUEST).length + " left online");
  await ectx.close();
  check("log out closes that connection at once; the app stays online", !!loggedOut && user(OWNER).online === true && openConns(OWNER).some(c => c.client === "desktop-app"));

  // the admin deletes a user (Jamie): gone from the table and the database
  await a.click("#adminRows tr[data-id]:has-text('Jamie')");
  await waitFor(() => a.evaluate(() => document.getElementById("adminPanel").classList.contains("open")), 5000);
  await a.click("#adminDeleteBtn");
  check("admin: deleting needs typing DELETE (the button is off until then)", await a.evaluate(() => !document.getElementById("deleteModal").hidden && document.getElementById("deleteOk").disabled));
  await a.fill("#deleteConfirm", "DELETE");
  await a.click("#deleteOk");
  const deleted = await waitFor(() => !user(GUEST) && a.evaluate(() => ![...document.querySelectorAll("#adminRows tr[data-id]")].some(tr => /Jamie/.test(tr.textContent))), 8000);
  check("admin: the user is deleted from the database and disappears from the table", !!deleted && !harness.userStore.some(u => String(u._id) === GUEST));

  await actx.close(); await adctx.close(); await gctx.close(); await browser.close(); await app.close();
  const appGone = await waitFor(() => openConns(OWNER).length === 0 && user(OWNER).online === false, 5000);
  check("closing the desktop app: offline", !!appGone, openConns(OWNER).length);
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
