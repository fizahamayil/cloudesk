// ONE laptop, TWO simultaneous meetings, TWO isolated Chrome sessions:
//   Owner profile A (Chrome profile with the extension, account #1)  <- Sister 1 controls it (meeting A)
//   Owner profile B (another Chrome profile with the extension, account #2) <- Sister 2 controls it (meeting B)
//   Owner's PERSONAL profile (no CloudDesk) must never be reached.
// Both sisters work at the same time; audio runs in both meetings; revoking / ending one leaves the other alone.
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const makeMeeting = require(path.join(__dirname, "access-helper.js"));
const EXT = path.resolve(__dirname, "../extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const base = ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", sites.HOST_RULES];
const withExt = [...base, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`];
const rec = () => { if (location.origin !== "http://localhost:3000") return; const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };
const peakIn = page => page.evaluate(async () => {
  const t = document.getElementById("remoteVideo").srcObject?.getAudioTracks()[0]; if (!t) return -1;
  const c = new AudioContext(); await c.resume(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an);
  let m = 0; for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 100)); const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); for (const x of d) m = Math.max(m, Math.abs(x)); } c.close(); return m;
});
const pointOn = (page, nx, ny) => page.evaluate(([nx, ny]) => { const v = document.getElementById("rbScreen"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.width, r.height / v.height); const cw = v.width * s, ch = v.height * s; return { x: r.left + (r.width - cw) / 2 + nx * cw, y: r.top + (r.height - ch) / 2 + ny * ch }; }, [nx, ny]);

(async () => {
  const servers = await sites.start();
  const U = { oa: "f00000000000000000000001", ob: "f00000000000000000000002", s1: "f00000000000000000000003", s2: "f00000000000000000000004" };
  harness.userStore.push({ _id: U.oa, name: "Alex A", email: "alex.a@example.com" }, { _id: U.ob, name: "Alex B", email: "alex.b@example.com" },
    { _id: U.s1, name: "Sister One", email: "sister1@example.com" }, { _id: U.s2, name: "Sister Two", email: "sister2@example.com" });
  // each participant's fake microphone plays its OWN tone: with one identical fake sound on every microphone, WebRTC's
  // echo canceller (all browsers on one machine) removed it as "echo" now and then = the old 22/23 (session 9)
  const tone = hz => "--use-file-for-fake-audio-capture=" + path.join(__dirname, "fixtures", "tone-" + hz + "hz.wav");
  const open = async (id, name, args, hz) => {
    const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/cd-multi-" + name.replace(/\s/g, "") + Date.now(), { headless: false, executablePath: CHROME, viewport: { width: 1150, height: 800 }, args: hz ? [...args, tone(hz)] : args });
  await ctx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
    const t = jwt.sign({ id }, "test-secret");
    await ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } catch {} } }, [t, name]);
    await ctx.addInitScript(rec);
    return ctx;
  };
  // four separate Chrome profiles on "one laptop" (the sandbox) + the owner's personal profile
  const pa = await open(U.oa, "Alex A", withExt, 440), pb = await open(U.ob, "Alex B", withExt, 550);
  const c1 = await open(U.s1, "Sister One", base, 660), c2 = await open(U.s2, "Sister Two", base, 770);
  const personal = await chromium.launchPersistentContext(require("os").tmpdir() + "/cd-multi-personal" + Date.now(), { headless: false, executablePath: CHROME, args: base });
  await personal.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
  const mine = await personal.newPage(); await mine.goto("http://decoy.test:4001/my-personal-tab.html");
  const swA = pa.serviceWorkers()[0] || await pa.waitForEvent("serviceworker"), swB = pb.serviceWorkers()[0] || await pb.waitForEvent("serviceworker");

  const startMeeting = async (ctx, sisterCtx, sw, siteUrl) => {
    const host = await ctx.newPage();
    await host.goto("http://localhost:3000/create.html");
    await waitFor(async () => !(await host.isDisabled("#createSubmit")), 15000);
    await host.fill("#meetingName", "Meeting " + (Math.random().toString(36).slice(2, 6)));   // 1.9.0: every meeting has a name
    await host.click("#createSubmit");
    await host.waitForURL(/meeting\.html/, { timeout: 15000 });
    const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
    const win = await sw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
    await sw.evaluate(([w, u]) => chrome.tabs.create({ windowId: w, url: u, active: false }), [win, siteUrl]);
    const sis = await sisterCtx.newPage();
    await sis.goto("http://localhost:3000/join.html"); await sis.fill("#joinCode", code); await sis.click("#joinForm button[type=submit]");
    await sis.waitForURL(/meeting\.html/, { timeout: 15000 });
    await waitFor(() => sis.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v.srcObject && v.srcObject.getTracks().length); }), 30000, 500);
    const site = await waitFor(() => ctx.pages().find(p => p.url() === siteUrl), 8000);
    await site.waitForLoadState("load").catch(() => {});
    return { host, sis, code, site };
  };
  const A = await startMeeting(pa, c1, swA, "http://alpha.test:4000/alpha.html?meeting=A");
  const B = await startMeeting(pb, c2, swB, "http://decoy.test:4001/site-b.html?meeting=B");
  check("two meetings run at the same time with different codes and accounts", A.code !== B.code, A.code + " / " + B.code);

  // both sisters ask; each owner accepts in their own profile
  const grant = async M => {
    await waitFor(() => M.sis.evaluate(() => window.__pcs.length && window.__pcs[window.__pcs.length - 1].connectionState === "connected"), 20000, 300);
    await M.sis.click('[data-action="request-access"]');
    const ok = await waitFor(() => M.host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 15000);
    if (!ok) console.log("INFO request card not shown yet", M.code, JSON.stringify(await M.sis.evaluate(() => [document.getElementById("toasts").textContent, document.getElementById("rbRequestStatus").textContent])), JSON.stringify(await M.host.evaluate(() => [document.getElementById("toasts").textContent, document.getElementById("accessCard").hidden, document.getElementById("accessCard").dataset.discovery, document.getElementById("accessStatus").textContent])));
    await M.host.click('#accessCard [data-action="accept"]');
    return waitFor(() => M.sis.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 25000, 300);
  };
  const [gA, gB] = await Promise.all([grant(A), grant(B)]);
  check("Sister One controls meeting A's Chrome session", !!gA);
  check("Sister Two controls meeting B's Chrome session AT THE SAME TIME", !!gB);
  const open2 = harness.accessStore.filter(s => s.state === "active");
  check("server: two active sessions, one per meeting, with different session ids", open2.length === 2 && new Set(open2.map(s => s.code)).size === 2 && open2[0]._id !== open2[1]._id, JSON.stringify(open2.map(s => s.code)));
  const extA = await A.host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000)), extB = await B.host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000));
  check("each Chrome profile's extension holds its OWN session (different session ids)", extA.active && extB.active && extA.sessionId !== extB.sessionId);
  const stripA = await A.sis.evaluate(() => document.getElementById("rbTabs").textContent), stripB = await B.sis.evaluate(() => document.getElementById("rbTabs").textContent);
  check("Sister One sees only profile A's tabs; Sister Two only profile B's", /Target Alpha/.test(stripA) && !/Decoy/.test(stripA) && /Decoy/.test(stripB) && !/Target Alpha/.test(stripB), stripA + " | " + stripB);

  // simultaneous work: both click / type at the same moment
  const geo = page => page.evaluate(() => { const r = document.getElementById("btn").getBoundingClientRect(), t = document.getElementById("txt").getBoundingClientRect(); return { bx: (r.left + r.width / 2) / innerWidth, by: (r.top + r.height / 2) / innerHeight, tx: (t.left + 30) / innerWidth, ty: (t.top + t.height / 2) / innerHeight }; });
  const gAg = await geo(A.site), gBg = await geo(B.site);
  const work = async (M, g, text) => { let p = await pointOn(M.sis, g.bx, g.by); await M.sis.mouse.click(p.x, p.y); p = await pointOn(M.sis, g.tx, g.ty); await M.sis.mouse.click(p.x, p.y); await sleep(300); await M.sis.keyboard.type(text); };
  await Promise.all([work(A, gAg, "from sister one"), work(B, gBg, "from sister two")]);
  // how the text arrives over time: tells "late" from "lost" when a check below fails
  const typedAt = Date.now(), arrival = { A: [], B: [] };
  const sample = (async () => { while (Date.now() - typedAt < 25000) { for (const [k, M, t] of [["A", A, "from sister one"], ["B", B, "from sister two"]]) { const v = await M.site.evaluate(() => document.getElementById("txt").value + " (" + document.visibilityState + ")").catch(() => "?"); const l = arrival[k]; if (!l.length || l[l.length - 1][1] !== v) l.push([Date.now() - typedAt, v]); } if (["A", "B"].every(k => /sister (one|two) \(/.test(arrival[k][arrival[k].length - 1][1]))) break; await sleep(200); } console.log("INFO  text arrival " + JSON.stringify(arrival)); })();
  if (process.env.MULTI_DIAG) await sample;
  check("simultaneous: Sister One's click and typing land in profile A's tab", !!(await waitFor(() => A.site.evaluate(() => window.clicks === 1 && document.getElementById("txt").value === "from sister one"), 6000)), await A.site.evaluate(() => window.clicks + " " + document.getElementById("txt").value));
  check("simultaneous: Sister Two's click and typing land in profile B's tab", !!(await waitFor(() => B.site.evaluate(() => window.clicks === 1 && document.getElementById("txt").value === "from sister two"), 6000)), await B.site.evaluate(() => window.clicks + " " + document.getElementById("txt").value));
  check("no cross-control: neither tab received the other sister's text", (await A.site.evaluate(() => document.getElementById("txt").value)) === "from sister one" && (await B.site.evaluate(() => document.getElementById("txt").value)) === "from sister two");
  check("the owner's PERSONAL Chrome profile was never touched", (await mine.evaluate(() => window.clicks || 0)) === 0 && (await mine.evaluate(() => document.getElementById("txt").value)) === "");
  await Promise.all([A.sis.fill("#rbUrl", "http://alpha.test:4000/beta.html?meeting=A"), B.sis.fill("#rbUrl", "http://decoy.test:4001/second.html?meeting=B")]);
  await Promise.all([A.sis.press("#rbUrl", "Enter"), B.sis.press("#rbUrl", "Enter")]);
  check("simultaneous navigation: each address bar drives only its own session", !!(await waitFor(() => /beta\.html\?meeting=A/.test(A.site.url()) && /second\.html\?meeting=B/.test(B.site.url()), 8000)), A.site.url() + " | " + B.site.url());

  // audio in BOTH meetings at the same time
  // (the sisters' Chrome Access panel fills the window, so their Mic button is pressed through the page)
  for (const p of [A.host, A.sis, B.host, B.sis]) await p.evaluate(() => document.querySelector('.controls [data-action="mic"]').click());
  await sleep(2500);
  const [a1, a2, b1, b2] = await Promise.all([peakIn(A.sis), peakIn(A.host), peakIn(B.sis), peakIn(B.host)]);
  check("audio meeting A: Sister One hears the owner and the owner hears her", a1 > 0.05 && a2 > 0.05, a1.toFixed(2) + " / " + a2.toFixed(2));
  check("audio meeting B (same time): Sister Two hears the owner and the owner hears her", b1 > 0.05 && b2 > 0.05, b1.toFixed(2) + " / " + b2.toFixed(2));

  // revoke A -> B continues
  await A.host.click('#rbHostBar [data-action="rb-stop-hosting"]');
  check("revoke meeting A: Sister One's control ends", !!(await waitFor(() => A.sis.evaluate(() => document.getElementById("remoteBrowserCard").hidden), 10000)));
  const cB = await B.site.evaluate(() => window.clicks);
  const pB = await pointOn(B.sis, gBg.bx, gBg.by); await B.sis.mouse.click(pB.x, pB.y);
  check("... while Sister Two keeps controlling meeting B", !!(await waitFor(async () => (await B.site.evaluate(() => window.clicks)) === cB + 1, 5000)) && (await B.host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000))).active === true);
  check("... and meeting B's audio still works", (await peakIn(B.sis)) > 0.05);

  // a second meeting in the SAME Chrome profile cannot share at the same time (clear refusal, nothing taken over)
  const m3 = await makeMeeting("http://127.0.0.1:3000", harness, { owner: "f00000000000000000000009", requester: "f0000000000000000000000a" });
  const g3 = await m3.grant();
  const r3 = await B.host.evaluate(p => CloudDeskExtension.call("startSession", p, 20000).then(r => r, e => ({ error: e.message })), { grant: g3.grant, token: g3.token });
  check("a SECOND session in the same Chrome profile is refused ('already active'); meeting B is not disturbed", /already active/.test(r3.error || "") && (await B.host.evaluate(() => CloudDeskExtension.call("ping", {}, 3000))).sessionId === extB.sessionId, r3.error);
  check("the meeting page explains: one Chrome profile per meeting", /Chrome profile/.test(require("fs").readFileSync(path.resolve(__dirname, "../js/app.js"), "utf8").match(/already running for another meeting[^"]*/)[0]));
  m3.stop();

  // A accepts again, then meeting B ENDS -> A continues
  await sleep(800);
  check("meeting A: a new request + Accept gives Sister One control again", !!(await grant(A)));
  await B.host.click('[data-action="leave"]'); await B.host.click('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]');
  check("meeting B ends: Sister Two is told and leaves", !!(await waitFor(() => /dashboard/.test(B.sis.url()), 12000)));
  const extB2 = await waitFor(async () => { const pg = pb.pages().find(p => /localhost:3000/.test(p.url())); if (!pg) return null; const r = await pg.evaluate(() => CloudDeskExtension.call("ping", {}, 3000)); return r.active === false; }, 10000);
  check("meeting B ends: profile B's extension stops", !!extB2);
  const cA = await A.site.evaluate(() => window.clicks);
  const gA2 = await geo(A.site); const pA = await pointOn(A.sis, gA2.bx, gA2.by); await A.sis.mouse.click(pA.x, pA.y);
  check("... while Sister One keeps controlling meeting A", !!(await waitFor(async () => (await A.site.evaluate(() => window.clicks)) === cA + 1, 5000)));
  check("... and meeting A's audio still works", (await peakIn(A.sis)) > 0.05 && (await peakIn(A.host)) > 0.05);

  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  for (const c of [pa, pb, c1, c2, personal]) await c.close().catch(() => {});
  Object.values(servers).forEach(s => s.close());
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("MULTI crashed:", e); process.exit(2); });
