// The CloudDesk Browser Control extension 1.8.0 in a real Chrome, against the real backend:
//   - signed approvals only (no grant / forged grant / other server's key / wrong token are refused)
//   - window scope: tabs of the owner's meeting window only; CloudDesk, Chrome pages and other windows are excluded
//   - real input, navigation, new tab, tab switching, restricted pages, pause ("take back control"), owner follow
//   - revocation on the server stops the extension by itself; a revoked grant can never be used again
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
process.env.ACCESS_REQUESTS_PER_10_MIN = "100";
const path = require("path");
const crypto = require("crypto");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const makeMeeting = require(path.join(__dirname, "access-helper.js"));
const EXT = path.resolve(__dirname, "../extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary.");
const BASE = "http://127.0.0.1:3000";
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, step = 150) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

(async () => {
  const servers = await sites.start();
  await sleep(500);
  const meeting = await makeMeeting(BASE, harness);
  const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/clouddesk-ext-" + Date.now(), {
    headless: false, executablePath: CHROME, viewport: { width: 1200, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, sites.HOST_RULES, "--no-sandbox"]
  });
  const token = jwt.sign({ id: "b00000000000000000000001" }, "test-secret");
  await ctx.addInitScript(t => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", "Owner Person"); } catch {} } }, token);
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const EXT_ID = sw.url().split("/")[2];
  check("the extension service worker starts (fixed ID)", EXT_ID === "omakekhcanddbmndagcibjkgpialjihc", EXT_ID);

  // ---- the owner's window: the CloudDesk page + a website + a Chrome page. A second window holds a private site.
  const host = await ctx.newPage();
  await host.goto("http://localhost:3000/dashboard.html");
  const ready = await waitFor(async () => (await host.textContent("[data-ext-pill]")).includes("Installed"), 12000);
  check("dashboard: Installed · ready (1.8.0 with this server's key)", !!ready, await host.textContent("[data-ext-pill]"));
  const win = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:3000/*" }))[0].windowId);
  const hostTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://localhost:3000/*" }))[0].id);
  const kid = (await (await fetch(BASE + "/api/access/key")).json()).kid;
  const ping = await host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000));
  check("the extension holds THIS server's public key (server-key.js)", ping.serverKid === kid && ping.windowScope === true && ping.tokenAuth === true, JSON.stringify(ping).slice(0, 120));
  const restrictedId = await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "chrome://version", active: false }).then(t => t.id), win);
  const alphaId = await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://alpha.test:4000/alpha.html", active: false }).then(t => t.id), win);
  const privateWin = await sw.evaluate(() => chrome.windows.create({ url: "http://decoy.test:4001/private.html", focused: false }).then(w => w.id));
  await sleep(1500);
  const alpha = await waitFor(() => ctx.pages().find(p => p.url().includes("alpha.test:4000/alpha.html")), 8000);
  const priv = await waitFor(() => ctx.pages().find(p => p.url().includes("private.html")), 8000);
  await alpha.waitForLoadState("load").catch(() => {});
  await host.bringToFront();
  await host.evaluate(() => { window.__push = []; CloudDeskExtension.onPush(d => window.__push.push({ type: d.type, state: d.state, paused: d.paused, reason: d.reason, kind: d.kind, n: d.type === "frame" ? 1 : 0, tabs: d.tabs, activeId: d.activeId })); });
  const call = (cmd, payload, t = 20000) => host.evaluate(([c, p, t]) => CloudDeskExtension.call(c, p, t).then(r => r, e => ({ error: e.message })), [cmd, payload, t]);

  // ---- 11: nothing works without a valid, signed, server-confirmed session
  const foreign = await alpha.evaluate(() => new Promise(res => {
    window.addEventListener("message", ev => { if (ev.data && ev.data.__cd === "res") res(ev.data); });
    window.postMessage({ __cd: "req", id: 1, cmd: "startSession", payload: {} }, "*");
    setTimeout(() => res({ timeout: true }), 1500);
  }));
  check("11: a non-CloudDesk website cannot talk to the extension", !!foreign.timeout, JSON.stringify(foreign));
  let r = await call("input", { sessionId: "made-up", events: [{ k: "mouse", type: "down", x: .1, y: .1, button: "left" }] });
  check("11: input without a session is refused", !!r.error && /not active/.test(r.error), r.error);
  r = await call("startSession", {});
  check("11: starting without an approval is refused", !!r.error && /could not be verified/.test(r.error), r.error);
  const g1 = await meeting.grant();
  const p = JSON.parse(Buffer.from(g1.grant.payload, "base64url").toString());
  r = await call("startSession", { grant: { payload: Buffer.from(JSON.stringify({ ...p, scope: "window", requesterName: "Mallory", exp: Date.now() + 9e9 })).toString("base64url"), sig: g1.grant.sig }, token: g1.token });
  check("11: a modified (forged) approval is refused", !!r.error && /signature/.test(r.error), r.error);
  const other = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const fakePayload = Buffer.from(JSON.stringify({ ...p })).toString("base64url");
  const fakeSig = crypto.sign("sha256", Buffer.from(fakePayload), { key: other.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  r = await call("startSession", { grant: { payload: fakePayload, sig: fakeSig }, token: g1.token });
  check("11: an approval signed by another key (fake local server) is refused", !!r.error && /signature/.test(r.error), r.error);
  r = await call("startSession", { grant: g1.grant, token: "not-the-token-not-the-token" });
  check("11: the right approval with a wrong session token is refused by the server", !!r.error && /not valid/.test(r.error), r.error);
  // our extension is attached to a tab exactly when its own attach fails with "already attached"
  const extAttached = id => sw.evaluate(id => chrome.debugger.attach({ tabId: id }, "1.3").then(() => chrome.debugger.detach({ tabId: id }).then(() => false), e => /already attached/i.test(e.message)), id);
  check("the extension attached to nothing after the refused attempts", !(await extAttached(alphaId)));
  await meeting.end(g1.sid);

  // ---- a real session: window scope
  const g2 = await meeting.grant();
  const s = await call("startSession", { grant: g2.grant, token: g2.token, level: 1 }, 40000);
  check("a server-approved session starts (Active)", s && s.active === true && !s.error && s.sessionId === g2.sid, JSON.stringify(s).slice(0, 160));
  check("server state is Active", (await meeting.state(g2.sid)) === "active");
  const live = await waitFor(async () => (await call("refresh", { sessionId: g2.sid })).state === "live", 15000, 300);
  check("the website tab of the owner's window is controlled first (live)", !!live && (await call("ping", {})).tabId === alphaId);
  const tabs = (await call("tabs", { sessionId: g2.sid })).tabs || [];
  check("scope: the window's website tab is listed", tabs.some(t => t.id === alphaId && !t.restricted));
  check("scope: the CloudDesk meeting tab is NOT listed", !tabs.some(t => t.id === hostTabId));
  check("14: scope: a Chrome page is listed as 'cannot be controlled' (no URL)", tabs.some(t => t.id === restrictedId && t.restricted && !t.url));
  check("scope: tabs of another window are NOT listed", !tabs.some(t => /private\.html|decoy/.test(t.url + t.title)));
  check("frames of the controlled tab reach the owner's page", !!(await waitFor(() => host.evaluate(() => window.__push.filter(x => x.type === "frame").length > 2), 6000)));
  check("the toolbar badge shows LIVE while access is on", (await sw.evaluate(() => chrome.action.getBadgeText({}))) === "LIVE");

  // ---- 6/7: real input on the real tab
  const click = (x, y) => call("input", { sessionId: g2.sid, events: [{ k: "mouse", type: "down", x, y, button: "left", mods: 0 }, { k: "mouse", type: "up", x, y, button: "left", mods: 0 }] });
  const geo = await alpha.evaluate(() => { const b = document.getElementById("btn").getBoundingClientRect(); return { x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height / 2) / innerHeight }; });
  await click(geo.x, geo.y);
  check("7: a click lands on the real page of the owner's tab", !!(await waitFor(() => alpha.evaluate(() => window.clicks === 1), 4000)));
  await call("input", { sessionId: g2.sid, events: [{ k: "text", text: "" }] });
  const tgeo = await alpha.evaluate(() => { const b = document.getElementById("txt").getBoundingClientRect(); return { x: (b.left + 20) / innerWidth, y: (b.top + b.height / 2) / innerHeight }; });
  await click(tgeo.x, tgeo.y); await sleep(200);
  await call("input", { sessionId: g2.sid, events: "hi".split("").flatMap(c => [{ k: "key", type: "down", key: c, code: "Key" + c.toUpperCase(), keyCode: c.toUpperCase().charCodeAt(0) }, { k: "key", type: "up", key: c, code: "Key" + c.toUpperCase(), keyCode: c.toUpperCase().charCodeAt(0) }]) });
  check("7: typing reaches the owner's tab", !!(await waitFor(() => alpha.evaluate(() => document.getElementById("txt").value === "hi"), 4000)));

  // ---- 14: restricted pages and dangerous navigation are refused with a clear message
  r = await call("switchTab", { sessionId: g2.sid, tabId: restrictedId });
  check("14: switching to a Chrome page is refused with a clear message", !!r.error && /does not allow/.test(r.error), r.error);
  r = await call("switchTab", { sessionId: g2.sid, tabId: hostTabId });
  check("14: switching to the CloudDesk meeting tab is refused", !!r.error && /not part of the shared window/.test(r.error), r.error);
  const privTabId = await sw.evaluate(w => chrome.tabs.query({ windowId: w }).then(ts => ts[0].id), privateWin);
  r = await call("switchTab", { sessionId: g2.sid, tabId: privTabId });
  check("a tab of another window cannot be reached", !!r.error && /not part of the shared window/.test(r.error), r.error);
  for (const bad of ["chrome://settings", "javascript:alert(1)", "file:///etc/passwd", "http://localhost:3000/dashboard.html"]) {
    r = await call("nav", { sessionId: g2.sid, op: "go", q: bad });
    check("14: navigation to " + bad + " is refused", !!r.error, r.error);
  }
  r = await call("nav", { sessionId: g2.sid, op: "go", q: "http://alpha.test:4000/beta.html" });
  check("the address bar navigates the owner's tab", !!(await waitFor(() => alpha.url().includes("beta.html"), 6000)));
  r = await call("nav", { sessionId: g2.sid, op: "back" });
  check("Back works", !!(await waitFor(() => alpha.url().includes("alpha.html"), 6000)));

  // ---- new tab (in the owner's window, controlled), tab switch, owner follow
  r = await call("newTab", { sessionId: g2.sid, q: "http://alpha.test:4000/clock.html" });
  const newTabId = (await call("ping", {})).tabId;
  const newTabWin = await sw.evaluate(id => chrome.tabs.get(id).then(t => t.windowId), newTabId);
  check("a new tab opens in the owner's window and becomes the controlled tab", !r.error && newTabId !== alphaId && newTabWin === win, r.error || "");
  r = await call("switchTab", { sessionId: g2.sid, tabId: alphaId });
  check("switching back to the first tab works", !r.error && (await call("ping", {})).tabId === alphaId, r.error || "");
  await sw.evaluate(id => chrome.tabs.update(id, { active: true }), newTabId);
  check("when the owner clicks a shared tab in Chrome, control follows the owner's choice", !!(await waitFor(async () => (await call("ping", {})).tabId === newTabId, 8000)));
  await sw.evaluate(id => chrome.tabs.update(id, { active: true }), hostTabId);
  await host.bringToFront();
  r = await call("show", { sessionId: g2.sid });
  check("'Show in Chrome' brings the controlled tab to the front", !r.error && (await sw.evaluate(id => chrome.tabs.get(id).then(t => t.active), newTabId)));
  await sw.evaluate(id => chrome.tabs.update(id, { active: true }), hostTabId);
  await call("switchTab", { sessionId: g2.sid, tabId: alphaId });
  r = await call("closeTab", { sessionId: g2.sid, tabId: newTabId });
  check("a tab of the shared window can be closed by the controller", !r.error && !!(await waitFor(() => sw.evaluate(id => chrome.tabs.get(id).then(() => false, () => true), newTabId), 4000)));

  // ---- 8: the owner takes back control (pause): remote input is dropped until given back
  await host.evaluate(() => { window.__push = window.__push.filter(x => x.type !== "frame"); });
  r = await call("pause", { sessionId: g2.sid, paused: true });
  check("8: take back control -> paused (badge II)", r.paused === true && (await sw.evaluate(() => chrome.action.getBadgeText({}))) === "II");
  const c0 = await alpha.evaluate(() => window.clicks);
  await click(geo.x, geo.y); await sleep(700);
  check("8: while paused, the controller's clicks do NOT reach the tab", (await alpha.evaluate(() => window.clicks)) === c0);
  r = await call("nav", { sessionId: g2.sid, op: "reload" });
  check("8: while paused, navigation is refused", !!r.error && /paused/.test(r.error), r.error);
  await call("pause", { sessionId: g2.sid, paused: false });
  await click(geo.x, geo.y);
  check("8: after giving control back, clicks work again", !!(await waitFor(async () => (await alpha.evaluate(() => window.clicks)) === c0 + 1, 4000)));

  // ---- 9/12: the server revokes; the extension stops BY ITSELF within its check interval (the page does nothing)
  const t0 = Date.now();
  await meeting.end(g2.sid, "requester");
  const stopped = await waitFor(async () => (await call("ping", {})).active === false, 6000, 100);
  check("9: revoked on the server -> the extension stops on its own (" + (Date.now() - t0) + " ms)", !!stopped);
  check("9: the owner's page is told why", await host.evaluate(() => window.__push.some(x => x.type === "stopped")));
  check("9: the extension let go of the tab and the badge is cleared", !(await extAttached(alphaId)) && (await sw.evaluate(() => chrome.action.getBadgeText({}))) === "");
  const c1 = await alpha.evaluate(() => window.clicks);
  r = await click(geo.x, geo.y); await sleep(500);
  check("9: input after revocation is refused and reaches nothing", !!r.error && (await alpha.evaluate(() => window.clicks)) === c1, r.error);
  check("the owner's tabs stay open after the session ended", !alpha.isClosed() && !priv.isClosed());

  // ---- 13: the revoked approval cannot be used again (reconnect / replay)
  r = await call("startSession", { grant: g2.grant, token: g2.token });
  check("13: restarting with the revoked approval + token is refused", !!r.error, r.error);

  // ---- the owner's own stop switches: toolbar popup, page reload
  const g3 = await meeting.grant();
  const s3 = await call("startSession", { grant: g3.grant, token: g3.token }, 40000);
  check("a new approval starts a new session", s3 && s3.active === true, JSON.stringify(s3).slice(0, 100));
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
  // (opening the popup as a tab of the shared window makes it the owner's active tab: Chrome Access follows the owner
  //  to that tab, finds a page it may not control, and waits for a tab - shown in the popup)
  check("the toolbar popup names who has access", !!(await waitFor(() => popup.evaluate(() => /Helper Person \(helper@example\.com\) has Chrome Access/.test(document.getElementById("state").textContent)), 5000)), await popup.textContent("#state"));
  await popup.click("#stop");
  check("Stop in the toolbar popup ends the session", !!(await waitFor(async () => (await call("ping", {})).active === false, 5000)));
  check("... and the server records it as Revoked", !!(await waitFor(async () => (await meeting.state(g3.sid)) === "revoked", 5000)));
  await popup.close();
  const g4 = await meeting.grant();
  await call("startSession", { grant: g4.grant, token: g4.token }, 40000);
  await host.reload();
  await waitFor(() => host.evaluate(() => !!window.CloudDeskExtension && document.documentElement.hasAttribute("data-clouddesk-extension")), 5000);
  await host.evaluate(() => CloudDeskExtension.call("pageOpened", {}, 3000)).catch(() => {});
  check("reloading the owner's meeting page ends the session (never continues silently)", !!(await waitFor(async () => (await host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000))).active === false, 5000)));

  // ---- 12: the meeting page stops responding -> the extension ends it (heartbeat)
  // (covered with the real 20 s timeout in the meeting test when a participant leaves; not repeated here)

  const failed = results.filter(x => x[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  meeting.stop();
  await ctx.close();
  Object.values(servers).forEach(s => s.close());
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("EXTENSION E2E crashed:", e); process.exit(2); });
