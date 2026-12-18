// CloudDesk 1.9.0 - two real participants, both with the CloudDesk Browser Control extension 1.9.0:
//   * the host names the meeting; the name and the meeting code are shown at the top of the meeting (copy works);
//     the dashboard lists the meeting under its name
//   * Chrome Access network route: the participant chooses "Owner's IP" or "My IP".
//     The two computers are simulated with two different source addresses: the host's Chrome reaches the test
//     websites at 127.0.0.1, the participant's Chrome reaches the SAME host names at 127.0.0.2. The test websites
//     report the address each request arrived on, so the test sees exactly whose connection a website saw.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path");
const http = require("http");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary (for example /usr/bin/google-chrome).");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = (page, name) => process.env.SCREENSHOT_DIR ? page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + ".png") }).catch(() => {}) : null;
async function waitFor(fn, timeout = 15000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

/* ---------- the test websites (shop.nettest + cdn.nettest), reachable on 127.0.0.1 AND 127.0.0.2 ---------- */
const hits = [];
function site(req, res) {
  const via = req.socket.localAddress.replace(/^::ffff:/, "");
  const host = String(req.headers.host || "").split(":")[0];
  const p = req.url.split("?")[0];
  let body = "";
  req.on("data", c => { body += c; });
  req.on("end", () => {
    hits.push({ host, path: p, via, method: req.method, cookie: req.headers.cookie || "", body: body.slice(0, 200), at: Date.now() });
    const html = (title, inner) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:20px sans-serif;margin:30px">${inner}</body></html>`); };
    if (host === "cdn.nettest") return html("Frame", `<p id="via">frame via ${via}</p>`);
    if (p === "/login") { res.writeHead(200, { "content-type": "text/html", "set-cookie": "session=owner-secret-123; Path=/; HttpOnly; SameSite=Lax", "cache-control": "no-store" }); return res.end("<title>Logged in</title><p>logged in</p>"); }
    if (p === "/pref") { res.writeHead(200, { "content-type": "text/plain", "set-cookie": "pref=dark; Path=/", "cache-control": "no-store" }); return res.end("saved"); }
    if (p === "/echo") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify({ via, method: req.method, body, cookie: req.headers.cookie || "" })); }
    if (p === "/go") { res.writeHead(302, { location: "/landed" }); return res.end(); }
    if (p === "/landed") return html("Landed", `<p id="via">landed via ${via}</p>`);
    if (p === "/big") { res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store" }); return res.end(Buffer.alloc(3 * 1024 * 1024, 7)); }
    return html("Net Shop", `<h1>Net Shop</h1><p id="via">page via ${via}</p><p id="ck">cookie: ${(req.headers.cookie || "").replace(/</g, "")}</p>
<iframe src="http://cdn.nettest:4500/frame" width="400" height="120"></iframe>`);
  });
}
const listen = ip => new Promise(r => { const s = http.createServer(site); s.listen(4500, ip, () => r(s)); });
const lastHit = (pathName, host = "shop.nettest") => [...hits].reverse().find(h => h.path === pathName && h.host === host);

// The test websites run on 127.0.0.x. Chrome's Local Network Access protection treats a page that was answered by the
// extension as a public page and would block its own later requests to 127.0.0.x; real websites have public addresses,
// so the protection is switched off here to make the local test websites behave like real ones.
const args = ip => [`--host-resolver-rules=MAP shop.nettest ${ip}, MAP cdn.nettest ${ip}`, "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights", "--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`];
function loginInit(ctx, user, name) {
  const token = jwt.sign({ id: user }, "test-secret");
  return ctx.addInitScript(({ token, name }) => {
    if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", name); } catch {} }
  }, { token, name });
}

(async () => {
  await listen("127.0.0.1");
  await listen("127.0.0.2");
  const base = require("os").tmpdir() + "/clouddesk-net-" + Date.now();
  const hostCtx = await chromium.launchPersistentContext(base + "-host", { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 }, args: args("127.0.0.1") });
  await hostCtx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
  const guestCtx = await chromium.launchPersistentContext(base + "-guest", { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 }, args: args("127.0.0.2") });
  await guestCtx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
  await hostCtx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://localhost:3000" });
  const HOST_ID = "c00000000000000000000001", GUEST_ID = "c00000000000000000000002";
  harness.userStore.push({ _id: HOST_ID, name: "Emily Carter", email: "emily@example.com" }, { _id: GUEST_ID, name: "Jake Miller", email: "jake@example.com" });
  await loginInit(hostCtx, HOST_ID, "Emily Carter");
  await loginInit(guestCtx, GUEST_ID, "Jake Miller");
  const sw = hostCtx.serviceWorkers()[0] || await hostCtx.waitForEvent("serviceworker");

  /* ---------- meeting name ---------- */
  const host = await hostCtx.newPage();
  await host.goto("http://localhost:3000/create.html");
  await waitFor(async () => !(await host.isDisabled("#createSubmit")));
  check("create page: a 'Meeting name' field is shown first", await host.evaluate(() => { const f = document.getElementById("meetingName"); const c = document.getElementById("roomCode"); return !!f && !!(f.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  await host.click("#createSubmit");
  await sleep(500);
  const blocked = await host.evaluate(() => ({ url: location.pathname, err: document.getElementById("meetingNameErr").textContent, invalid: document.getElementById("meetingName").classList.contains("invalid") }));
  check("create: an empty name is refused with a clear message (no meeting is created)", /create\.html/.test(blocked.url) && /name/i.test(blocked.err) && blocked.invalid, JSON.stringify(blocked));
  await host.fill("#meetingName", "  Final   Project Demo  ");
  check("create: the error disappears while typing", await host.evaluate(() => document.getElementById("meetingNameErr").textContent === ""));
  await host.click("#createSubmit");
  await host.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  check("meeting created with the chosen name (spaces tidied)", harness.roomStore.some(r => r.code === code && r.name === "Final Project Demo"), code);

  /* ---------- name + code at the top of the meeting ---------- */
  const head = page => page.evaluate(() => ({ title: document.getElementById("meetTitle").textContent, code: document.getElementById("meetCode").textContent, shown: !document.getElementById("meetCodeBox").hidden, doc: document.title }));
  const hh = await waitFor(async () => { const h = await head(host); return h.title === "Final Project Demo" ? h : null; }, 6000);
  check("host: the meeting name is the heading of the meeting room", !!hh && /Final Project Demo/.test(hh.doc), JSON.stringify(hh));
  check("host: the meeting code is shown at the top (no need to go back)", !!hh && hh.shown && hh.code === code, JSON.stringify(hh));
  await host.click('[data-action="copy-meet-code"]');
  // read it like a person: paste into a text box (the site's Permissions-Policy has clipboard-read=(), so a page cannot read it)
  await sleep(500);
  await host.evaluate(() => { const t = document.createElement("textarea"); t.id = "pasteHere"; t.style.cssText = "position:fixed;top:0;left:0;z-index:99999"; document.body.append(t); t.focus(); });
  await host.keyboard.press("Control+V");
  const copied = await waitFor(() => host.evaluate(() => document.getElementById("pasteHere").value), 4000);
  await host.evaluate(() => document.getElementById("pasteHere").remove());
  check("host: Copy puts the meeting code on the clipboard", copied === code, String(copied));
  await shot(host, "net-1-meeting-header");

  const guest = await guestCtx.newPage();
  await guest.goto("http://localhost:3000/join.html");
  await guest.fill("#joinCode", code);
  await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  const gh = await waitFor(async () => { const h = await head(guest); return h.title === "Final Project Demo" ? h : null; }, 6000);
  check("participant: sees the same meeting name and code", !!gh && gh.code === code && gh.shown, JSON.stringify(gh));
  await waitFor(() => guest.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 30000, 500);

  /* ---------- the owner's window: a website where the owner is logged in (cookie set on the owner's own IP) ---------- */
  const hostWin = await sw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
  await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://shop.nettest:4500/login", active: false }), hostWin);
  const shop = await waitFor(() => hostCtx.pages().find(p => p.url().includes("shop.nettest:4500")), 8000);
  await shop.waitForLoadState("load").catch(() => {});
  check("owner logged in to the website on the owner's own connection", lastHit("/login").via === "127.0.0.1");
  await shop.goto("http://shop.nettest:4500/");
  await host.bringToFront();

  /* ---------- Chrome Access ---------- */
  await guest.click('[data-action="request-access"]');
  // if the meeting connection was renegotiating at that instant, the page says "Meeting connection is not ready yet"
  // and sends nothing (correct): a person clicks again - so does the test (logged; at most 3 times)
  for (let i = 0; i < 3; i++) {
    const notReady = await waitFor(() => guest.evaluate(() => [...document.querySelectorAll("#toasts *")].some(t => /connection is not ready yet/.test(t.textContent))), 2500, 200);
    if (!notReady) break;
    console.log("INFO the meeting connection was not ready when Request was clicked; clicking again (as a person would)");
    await guest.evaluate(() => document.querySelectorAll("#toasts > *").forEach(t => t.remove()));
    await sleep(2000);
    await guest.click('[data-action="request-access"]');
  }
  const acceptReady = await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
  if (!acceptReady) console.log("DIAG guest notices", JSON.stringify(await guest.evaluate(() => [...document.querySelectorAll("#toasts *")].map(t => t.textContent.trim()).filter(Boolean).slice(-4))));
  if (!acceptReady) console.log("DIAG owner card", JSON.stringify(await host.evaluate(() => ({ hidden: document.getElementById("accessCard").hidden, discovery: document.getElementById("accessCard").dataset.discovery, status: (document.getElementById("accessStatus") || {}).textContent, ext: !!window.CloudDeskExtension, marker: window.CloudDeskExtension && window.CloudDeskExtension.isInstalledMarker && window.CloudDeskExtension.isInstalledMarker() }))), "load", require("os").loadavg().map(x => x.toFixed(2)).join(" "));
  const card = await host.textContent("#accessCard");
  check("request card tells the owner about the network choice (their IP / your IP)", /their own IP/.test(card) && /your cookies/.test(card));
  await host.click('#accessCard [data-action="accept"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 25000, 300);
  const net = page => page.evaluate(() => ({ mode: document.getElementById("rbNet").dataset.mode, info: document.getElementById("rbNetInfo").textContent, pressed: [...document.querySelectorAll('[data-action="rb-net"]')].filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.dataset.mode).join(",") }));
  const n0 = await net(guest);
  check("participant: a Network switch is shown, 'Owner's IP' is the default", n0.mode === "owner" && n0.pressed === "owner" && /Emily Carter's IP/.test(n0.info), JSON.stringify(n0));
  check("owner: the Chrome Access bar says the websites see the owner's own IP", /your IP/.test(await host.textContent("#rbHostNet")));

  // default route: the owner's connection
  hits.length = 0;
  await shop.reload();
  await shop.waitForLoadState("load").catch(() => {});
  check("Owner's IP: the website sees the OWNER's address", (lastHit("/") || {}).via === "127.0.0.1", JSON.stringify(lastHit("/")));

  /* ---------- 2.6.0: My IP is CloudDesk Premium ---------- */
  // a) Basic account: the upgrade dialog, nothing changes
  await guest.click('[data-action="rb-net"][data-mode="participant"]');
  const dlg = await waitFor(() => guest.evaluate(() => { const d = document.querySelector(".premium-modal"); return d ? d.textContent : null; }), 8000, 200);
  check("Basic: 'My IP' opens the 'Unlock with CloudDesk Premium' dialog", !!dlg && /Unlock with CloudDesk Premium/.test(dlg) && /Upgrade to Premium/.test(dlg) && /Maybe Later/.test(dlg), dlg);
  await guest.click('.premium-modal [data-premium="later"]');
  check("Basic: the route stays on the owner's IP", (await net(guest)).mode === "owner");
  // b) a page that LIES about its plan (tampered script): the OWNER's page asks the server and refuses
  await guest.evaluate(() => { const P = window.CloudDeskPremium; window.__realPremium = P; window.CloudDeskPremium = Object.freeze({ ...P, me: async () => ({ plan: "premium" }) }); });
  hits.length = 0;
  await guest.click('[data-action="rb-net"][data-mode="participant"]');
  const dlg2 = await waitFor(() => guest.evaluate(() => !!document.querySelector(".premium-modal")), 15000, 200);
  check("tampered Basic page: the owner's page refuses after asking the server (dialog shown, route unchanged)", !!dlg2 && (await net(guest)).mode === "owner", JSON.stringify(await net(guest)));
  check("tampered Basic page: no request went through the participant", !hits.some(h => h.via === "127.0.0.2"));
  await guest.click('.premium-modal [data-premium="later"]');
  await guest.evaluate(() => { window.CloudDeskPremium = window.__realPremium; });   // undo the tampering
  // c) the controller's account gets Premium (as after an approved payment)
  const g = harness.userStore.find(u => String(u._id) === GUEST_ID);
  Object.assign(g, { subscriptionStatus: "active", premiumSince: new Date(), premiumUntil: new Date(Date.now() + 30 * 86400000) });
  require(path.resolve(__dirname, "../backend/lib/subscription")).forget(GUEST_ID);

  /* ---------- My IP ---------- */
  hits.length = 0;
  await guest.click('[data-action="rb-net"][data-mode="participant"]');
  const n1 = await waitFor(async () => { const n = await net(guest); return n.mode === "participant" && !/Switching/.test(n.info) ? n : null; }, 20000, 250);
  check("participant: 'My IP' is switched on (confirmed by the owner's Chrome)", !!n1 && n1.pressed === "participant" && /your IP/.test(n1.info), JSON.stringify(n1));
  const reloaded = await waitFor(() => lastHit("/"), 15000);
  check("My IP: the page is reloaded through the participant and the website sees the PARTICIPANT's address", !!reloaded && reloaded.via === "127.0.0.2", JSON.stringify(reloaded));
  await shop.waitForLoadState("load").catch(() => {});
  await waitFor(() => shop.evaluate(() => document.getElementById("via") && /127\.0\.0\.2/.test(document.getElementById("via").textContent)), 10000);
  check("My IP: the page in the OWNER's Chrome shows the answer the participant's connection got", /127\.0\.0\.2/.test(await shop.textContent("#via")));
  check("My IP: the owner's login cookie travels with the request (the owner stays logged in)", /session=owner-secret-123/.test(reloaded ? reloaded.cookie : ""), reloaded ? reloaded.cookie : "");
  const frameHit = await waitFor(() => lastHit("/frame", "cdn.nettest"), 8000);
  check("My IP: a frame from another site inside the page also goes through the participant", !!frameHit && frameHit.via === "127.0.0.2", JSON.stringify(frameHit));
  check("owner: the bar says the pages load through Jake Miller's connection", /Jake Miller's IP/.test(await host.textContent("#rbHostNet")));

  const post = await shop.evaluate(() => fetch("/echo", { method: "POST", body: "name=Emily&city=Faisalabad" }).then(r => r.json()));
  check("My IP: a form POST (body) is sent through the participant", post.via === "127.0.0.2" && post.method === "POST" && post.body === "name=Emily&city=Faisalabad", JSON.stringify(post));
  const pref = await shop.evaluate(() => fetch("/pref").then(r => r.text()).then(() => document.cookie));
  check("My IP: a cookie set by the website is saved in the OWNER's Chrome", /pref=dark/.test(pref), pref);
  const echo2 = await shop.evaluate(() => fetch("/echo").then(r => r.json()));
  check("My IP: the new cookie is sent on the next request", /pref=dark/.test(echo2.cookie) && echo2.via === "127.0.0.2", JSON.stringify(echo2));
  await shop.evaluate(() => { location.href = "/go"; });
  await waitFor(() => shop.url().includes("/landed"), 10000);
  await shop.waitForLoadState("load").catch(() => {});
  check("My IP: redirects work (302 -> the new page), both through the participant", (lastHit("/go") || {}).via === "127.0.0.2" && (lastHit("/landed") || {}).via === "127.0.0.2");
  const big = await shop.evaluate(() => fetch("/big").then(r => r.arrayBuffer()).then(b => b.byteLength));
  check("My IP: a large download (3 MB) arrives complete", big === 3 * 1024 * 1024, String(big));
  check("participant: the controlled tab is still live (picture keeps working)", await guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"));
  await shot(guest, "net-2-participant-my-ip"); await shot(host, "net-3-owner-bar-my-ip");

  /* ---------- a new tab and switching tabs while "My IP" is on ---------- */
  hits.length = 0;
  await guest.click("[data-rb-new]");
  await waitFor(async () => (await guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state)) === "ready" && (await sw.evaluate(() => chrome.tabs.query({ url: "about:blank" }).then(t => t.length))) > 0, 10000);
  await sleep(600);
  await guest.fill("#rbUrl", "http://shop.nettest:4500/echo?tab=new");
  await guest.press("#rbUrl", "Enter");
  const nt = await waitFor(() => hits.find(h => h.path === "/echo"), 10000);
  check("My IP: a NEW tab opened by the participant loads through the participant", !!nt && nt.via === "127.0.0.2", JSON.stringify(nt));
  await shop.evaluate(() => { window.__notReloaded = true; });
  const shopTabId = await sw.evaluate(() => chrome.tabs.query({ url: "http://shop.nettest:4500/landed" }).then(t => t[0].id));
  await waitFor(() => guest.evaluate(id => !!document.querySelector(`[data-rb-tab="${id}"]`), shopTabId), 8000);
  await guest.click(`[data-rb-tab="${shopTabId}"]`);
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 10000);
  await sleep(800);
  const back2 = await shop.evaluate(() => fetch("/echo").then(r => r.json()).then(r => ({ ...r, kept: window.__notReloaded === true })));
  check("My IP: switching back to a tab keeps it as it was (no reload) and it still uses the participant", back2.via === "127.0.0.2" && back2.kept, JSON.stringify(back2));

  /* ---------- the owner takes back control: the owner's own connection is used ---------- */
  await host.click('#rbHostBar [data-action="rb-pause"]');
  await waitFor(() => host.evaluate(() => /paused while you have control/.test(document.getElementById("rbHostNet").textContent)), 8000);
  const paused = await shop.evaluate(() => fetch("/echo").then(r => r.json()));
  check("take back control: the owner's own connection is used at once", paused.via === "127.0.0.1", JSON.stringify(paused));
  check("participant: sees that 'My IP' is paused while the owner has control", !!(await waitFor(async () => /paused/.test((await net(guest)).info), 8000)));
  await host.click('#rbHostBar [data-action="rb-pause"]');
  const resumed = await waitFor(async () => { const r = await shop.evaluate(() => fetch("/echo").then(x => x.json())); return r.via === "127.0.0.2" ? r : null; }, 10000, 500);
  check("give control back: the participant's connection is used again", !!resumed);

  /* ---------- the participant's extension only works for its own meeting tab, never for local addresses ---------- */
  const other = await guestCtx.newPage();
  await other.goto("http://localhost:3000/dashboard.html");
  const misuse = await other.evaluate(() => CloudDeskExtension.call("netFetch", { req: { url: "http://shop.nettest:4500/echo", method: "GET", headers: {} } }, 5000).then(() => "fetched", e => e.message));
  check("participant's extension refuses requests from any other page", /not switched on/.test(misuse), misuse);
  await other.close();
  const local = await guest.evaluate(() => CloudDeskExtension.call("netFetch", { req: { url: "http://192.168.1.1/admin", method: "GET", headers: {} } }, 5000));
  check("participant's extension never loads local network addresses", !!local.error && local.reason === "blocked", JSON.stringify(local));

  /* ---------- back to the owner's IP ---------- */
  hits.length = 0;
  await guest.click('[data-action="rb-net"][data-mode="owner"]');
  const n2 = await waitFor(async () => { const n = await net(guest); return n.mode === "owner" && !/Switching/.test(n.info) ? n : null; }, 20000, 250);
  check("participant: back to 'Owner's IP'", !!n2 && n2.pressed === "owner", JSON.stringify(n2));
  const back = await waitFor(() => lastHit("/landed") || lastHit("/"), 15000);
  check("Owner's IP again: the reloaded page reaches the website from the OWNER's address", !!back && back.via === "127.0.0.1", JSON.stringify(back));
  // switching the route reloads the shop page; read it only once that reload has finished (reading during the reload
  // raced with it: "Execution context was destroyed")
  await shop.waitForLoadState("load").catch(() => {});
  const after = await waitFor(() => shop.evaluate(() => fetch("/echo").then(r => r.json())), 10000, 300);
  check("Owner's IP again: later requests use the owner's connection", !!after && after.via === "127.0.0.1", JSON.stringify(after));

  /* ---------- My IP again, then revoke: nothing is relayed afterwards ---------- */
  await guest.click('[data-action="rb-net"][data-mode="participant"]');
  await waitFor(async () => (await net(guest)).mode === "participant", 20000, 250);
  await host.click('#rbHostBar [data-action="rb-stop-hosting"]');
  await waitFor(() => host.evaluate(() => document.getElementById("rbHostBar").hidden), 8000);
  // the tabs that used the participant are loaded again on the owner's connection and keep working
  const ended = await waitFor(async () => { const r = await shop.evaluate(() => fetch("/echo").then(x => x.json())); return r && r.via ? r : null; }, 10000, 500);
  check("after Revoke Access the owner's tabs work and use only the owner's own connection", !!ended && ended.via === "127.0.0.1", JSON.stringify(ended));
  const gNet = await guest.evaluate(() => CloudDeskExtension.call("netFetch", { req: { url: "http://shop.nettest:4500/echo", method: "GET", headers: {} } }, 5000).then(() => "fetched", e => e.message));
  check("after the session the participant's extension stops relaying", /not switched on/.test(gNet), gNet);

  /* ---------- the dashboard lists the meeting under its name ---------- */
  await host.click('[data-action="leave"]').catch(() => {});
  await sleep(500);
  await host.waitForSelector('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]', { timeout: 8000 }).catch(() => {}); const ok = await host.$('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]'); if (ok && await ok.isVisible()) await ok.click();
  const dash = await hostCtx.newPage();
  await dash.goto("http://localhost:3000/dashboard.html");
  const listed = await waitFor(() => dash.evaluate(() => document.getElementById("recentRooms").textContent), 10000);
  check("dashboard: 'Recent meetings' shows the meeting's name (not 'My Meeting')", /Final Project Demo/.test(listed || "") && !/My Meeting/.test(listed || ""), (listed || "").slice(0, 120));

  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await hostCtx.close(); await guestCtx.close();
  process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
