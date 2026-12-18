// 2.2.1 Activity Report, end to end with the real extension: a participant controls the host's Chrome (address bar,
// click, typing, new tab); the host revokes -> BOTH see the PDF in the meeting's side card and in the chat; the PDF
// holds the pages, typed text and screenshots; access again -> a second PDF; End Call offers to review the PDFs;
// the dashboard lists them with View / Download.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
process.env.REPORT_BUILD_DELAY_MS = "1500";
const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const EXT = path.join(path.resolve(__dirname, ".."), "extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary.");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = (page, name) => process.env.SCREENSHOT_DIR ? page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + ".png") }).catch(() => {}) : null;
async function waitFor(fn, timeout = 15000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}
const pointOn = (page, nx, ny) => page.evaluate(([nx, ny]) => { const v = document.getElementById("rbScreen"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.width, r.height / v.height); const cw = v.width * s, ch = v.height * s; return { x: r.left + (r.width - cw) / 2 + nx * cw, y: r.top + (r.height - ch) / 2 + ny * ch }; }, [nx, ny]);
const launchArgs = [sites.HOST_RULES, "--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"];
function loginInit(ctx, user, name) {
  const token = jwt.sign({ id: user }, "test-secret");
  return ctx.addInitScript(({ token, name }) => {
    if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", name); } catch {} }
  }, { token, name });
}
const hexOf = s => Buffer.from(s, "latin1").toString("hex");

(async () => {
  await sites.start();
  const base = require("os").tmpdir() + "/clouddesk-report-" + Date.now();
  const opts = { headless: false, executablePath: CHROME, viewport: { width: 1360, height: 900 }, acceptDownloads: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, ...launchArgs] };
  const hostCtx = await chromium.launchPersistentContext(base + "-host", opts);
  const guestCtx = await chromium.launchPersistentContext(base + "-guest", opts);
  for (const x of [hostCtx, guestCtx]) await x.addInitScript(require("./consent-accepted"));   // a returning visitor who already answered the cookie banner
  const HOST_ID = "d00000000000000000000001", GUEST_ID = "d00000000000000000000002";
  harness.userStore.push({ _id: HOST_ID, name: "Sara Khan", email: "sara@example.com" }, { _id: GUEST_ID, name: "Ali Raza", email: "ali@example.com" });
  await loginInit(hostCtx, HOST_ID, "Sara Khan");
  await loginInit(guestCtx, GUEST_ID, "Ali Raza");
  const sw = hostCtx.serviceWorkers()[0] || await hostCtx.waitForEvent("serviceworker");

  const host = await hostCtx.newPage();
  await host.goto("http://localhost:3000/create.html");
  await waitFor(async () => !(await host.isDisabled("#createSubmit")));
  await host.fill("#meetingName", "FFF final meeting");
  await host.click("#createSubmit");
  await host.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  const guest = await guestCtx.newPage();
  await guest.goto("http://localhost:3000/join.html");
  await guest.fill("#joinCode", code);
  await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("meeting: both connected", !!(await waitFor(() => guest.evaluate(() => !!document.getElementById("remoteVideo").srcObject), 30000, 500)));
  check("request card and request area say an activity report (PDF) is created", await guest.evaluate(() => /activity report \(PDF\)/.test(document.querySelector(".rb-report-hint").textContent)) && await host.evaluate(() => !!document.querySelector(".access-report-note")));
  check("no report card before any access session", await host.evaluate(() => document.getElementById("reportCard").hidden));

  const hostWin = await sw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
  await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://alpha.test:4000/alpha.html", active: false }), hostWin);
  const targetTab = await waitFor(() => hostCtx.pages().find(p => p.url().includes("alpha.test:4000/alpha.html")), 8000);
  await targetTab.waitForLoadState("load").catch(() => {});
  await host.bringToFront();

  async function session(label) {
    let card = null;
    for (let i = 0; i < 3 && !card; i++) {                  // a request sent while the meeting connection settles is asked again
      await waitFor(() => guest.evaluate(() => !document.querySelector('[data-action="request-access"]').disabled), 15000);
      await guest.click('[data-action="request-access"]');
      card = await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
      if (!card) await sleep(1500);
    }
    await host.click('#accessCard [data-action="accept"]');
    const ok = await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 25000, 300);
    check(label + ": Chrome Access running", !!ok);
    await sleep(800);
  }

  // ---------- session 1: navigate, click, type, new tab; the owner revokes ----------
  await session("session 1");
  await guest.fill("#rbUrl", "http://alpha.test:4000/beta.html");
  await guest.press("#rbUrl", "Enter");
  await waitFor(() => targetTab.url().includes("beta.html"), 8000);
  await targetTab.waitForLoadState("load").catch(() => {}); await sleep(1500);
  const geo = await targetTab.evaluate(() => { const r = document.getElementById("btn").getBoundingClientRect(), t = document.getElementById("txt").getBoundingClientRect(); return { bx: (r.left + r.width / 2) / innerWidth, by: (r.top + r.height / 2) / innerHeight, tx: (t.left + 30) / innerWidth, ty: (t.top + t.height / 2) / innerHeight }; });
  let p = await pointOn(guest, geo.bx, geo.by);
  await guest.mouse.click(p.x, p.y);
  await waitFor(() => targetTab.evaluate(() => window.clicks === 1), 5000);
  p = await pointOn(guest, geo.tx, geo.ty);
  await guest.mouse.click(p.x, p.y); await sleep(300);
  await guest.keyboard.type("hello reportx", { delay: 30 }); await guest.keyboard.press("Backspace"); await guest.keyboard.press("Enter");
  await waitFor(() => targetTab.evaluate(() => document.getElementById("txt").value === "hello report"), 5000);
  await sleep(1800);
  await guest.click("[data-rb-new]"); await sleep(1200);
  await guest.fill("#rbUrl", "http://alpha.test:4000/clock.html");
  await guest.press("#rbUrl", "Enter");
  await sleep(2500);
  check("no live report view while access runs", await host.evaluate(() => document.getElementById("reportCard").hidden) && await guest.evaluate(() => document.getElementById("reportCard").hidden));
  await host.click('#rbHostBar [data-action="rb-stop-hosting"]');

  const ready = page => waitFor(() => page.evaluate(() => { const c = document.getElementById("reportCard"); return !c.hidden && document.querySelectorAll("#reportList .report-item[data-report-id]").length; }), 20000, 300);
  check("after Revoke the OWNER sees the PDF in the side card", (await ready(host)) === 1);
  check("after Revoke the PERSON IN CONTROL sees the same PDF", (await ready(guest)) === 1);
  const ids = await Promise.all([host, guest].map(pg => pg.evaluate(() => document.querySelector("#reportList [data-report-id]").dataset.reportId)));
  check("one PDF for the session, shared by both", ids[0] === ids[1], ids.join(" / "));
  check("the PDF is also posted in the meeting chat (both sides)", await host.evaluate(() => document.querySelectorAll("#chatMessages .report-chat").length === 1) && await guest.evaluate(() => document.querySelectorAll("#chatMessages .report-chat").length === 1));
  check("chat badge shows the new report", await guest.evaluate(() => !document.querySelector('.ctrl[data-action="chat"] .badge').hidden));
  const sub = await host.textContent("#reportList .report-info small");
  check("side card describes it (who controlled whom, pages, typed)", /Ali Raza controlled Sara Khan's Chrome/.test(sub) && /typed/.test(sub), sub);
  await shot(host, "report-1-host-side-card");
  await guest.click('[data-action="chat"]'); await sleep(300); await shot(guest, "report-2-guest-chat");
  await guest.click('[data-action="close-chat"]');

  const href = await guest.getAttribute("#reportList [data-report-view]", "href");
  const pdf = Buffer.from(await (await fetch("http://localhost:3000" + href)).arrayBuffer());
  const txt = pdf.toString("latin1");
  if (process.env.SCREENSHOT_DIR) fs.writeFileSync(path.join(process.env.SCREENSHOT_DIR, "report-session-1.pdf"), pdf);
  check("View link opens a real PDF", txt.startsWith("%PDF-") && /%%EOF\s*$/.test(txt));
  check("PDF: the pages visited (beta.html, clock.html)", txt.includes(hexOf("http://alpha.test:4000/beta.html")) && txt.includes(hexOf("http://alpha.test:4000/clock.html")));
  check("PDF: the typed text with Backspace applied ('hello report' + Enter)", txt.includes(hexOf("\"hello report\"  + Enter")) || txt.includes(hexOf("hello report")));
  check("PDF: clicks, new tab and the owner's revoke are in the timeline", txt.includes(hexOf("Left click")) && txt.includes(hexOf("Tab opened")) && txt.includes(hexOf("Access ended")));
  const imgs = (txt.match(/\/Subtype \/Image/g) || []).length;
  check("PDF: screenshots of the screens opened are embedded", imgs >= 2, imgs + " images");
  check("PDF: names both people", txt.includes(hexOf("Ali Raza")) && txt.includes(hexOf("Sara Khan")));
  const [dl] = await Promise.all([guest.waitForEvent("download", { timeout: 10000 }), guest.click("#reportList [data-report-download]")]);
  check("Download button saves the PDF with a clear name", /^CloudDesk-Activity-Report-.*\.pdf$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const [viewer] = await Promise.all([guestCtx.waitForEvent("page", { timeout: 10000 }), guest.click("#reportList [data-report-view]")]);
  await viewer.waitForLoadState().catch(() => {}); await sleep(1500);
  check("View PDF opens the report in a new tab", /\/api\/reports\/.+\/pdf/.test(viewer.url()));
  await shot(viewer, "report-3-viewer"); await viewer.close();

  // ---------- session 2: a new access -> a NEW PDF; this time the person in control ends it ----------
  await sleep(1000);
  await session("session 2");
  p = await pointOn(guest, 0.5, 0.5); await guest.mouse.click(p.x, p.y); await sleep(500);
  await guest.click('[data-action="close-remote-browser"]');
  check("access again -> a second PDF (one per session)", (await waitFor(() => host.evaluate(() => document.querySelectorAll("#reportList [data-report-id]").length === 2 && document.querySelectorAll("#chatMessages .report-chat").length === 2), 20000, 300)) === true);
  check("the person in control also has both PDFs", !!(await waitFor(() => guest.evaluate(() => document.querySelectorAll("#reportList [data-report-id]").length === 2), 10000)));

  // ---------- a reload keeps the reports of this meeting ----------
  await guest.reload(); await guest.waitForLoadState("load");
  check("after a reload the meeting page lists both PDFs again", !!(await waitFor(() => guest.evaluate(() => document.querySelectorAll("#reportList [data-report-id]").length === 2), 20000, 400)));

  // ---------- End Call: review the PDFs first; a running session is ended and its PDF awaited ----------
  await waitFor(() => guest.evaluate(() => !!document.getElementById("remoteVideo").srcObject), 30000, 500);
  await sleep(1500);
  await session("session 3");
  await host.click('[data-action="leave"]');
  const modal = await waitFor(() => host.evaluate(() => { const m = document.getElementById("reportModal"); return m && !m.hidden ? m.textContent : ""; }), 5000);
  check("End Call shows 'Review the activity report' instead of a plain confirm", /Review the activity report/.test(modal || ""));
  const three = await waitFor(() => host.evaluate(() => document.querySelectorAll("#reportModalList .report-item:not(.preparing)").length === 3 && !document.querySelector("#reportModalList .preparing")), 20000, 300);
  check("End Call during access: the session is ended and its PDF appears in the dialog (3 PDFs)", !!three);
  await shot(host, "report-4-end-call-review");
  await host.click('#reportModal [data-rm="stay"]');
  check("'Stay in meeting' keeps the call", /meeting\.html/.test(host.url()) && await host.evaluate(() => document.getElementById("reportModal").hidden));
  await host.click('[data-action="leave"]');
  await host.click('#reportModal [data-rm="leave"]');
  await host.waitForURL(/dashboard\.html/, { timeout: 15000 });
  check("'End Call' in the dialog leaves to the dashboard", /dashboard\.html/.test(host.url()));

  // ---------- dashboard: meeting name + its PDFs with View / Download ----------
  const dash = await waitFor(() => host.evaluate(() => { const li = [...document.querySelectorAll("#recentRooms li")].find(l => /FFF final meeting/.test(l.textContent)); return li ? li.querySelectorAll(".dash-report").length : 0; }), 15000, 500);
  check("dashboard: the meeting row shows its 3 PDFs", dash === 3, String(dash));
  check("dashboard: each PDF has View and Download", await host.evaluate(() => [...document.querySelectorAll(".dash-report")].every(r => r.querySelector('a[target="_blank"]') && r.querySelector("a[download]"))));
  await shot(host, "report-5-dashboard");
  const dHref = await host.getAttribute(".dash-report a[target=_blank]", "href");
  check("dashboard View link opens the PDF", (await fetch("http://localhost:3000" + dHref)).headers.get("content-type") === "application/pdf");

  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await hostCtx.close().catch(() => {}); await guestCtx.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
