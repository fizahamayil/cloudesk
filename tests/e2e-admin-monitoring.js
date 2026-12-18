// 2.4.0: three views per meeting (Camera 1 | Camera 2 | System view with CHROME VIEW / DESKTOP VIEW), recording removed.
// 2.3.0 Admin live meeting monitoring + recordings in REAL browsers (fake camera + microphone):
// two meetings with two people each, the admin console, the consent cards, real WebRTC video to the admin, consent
// withdrawal, microphone privacy, camera never switched on for the admin, recording with consent, playback + download,
// sessions / logs pages, and the mobile layout. Runs the real backend/server.js on the in-memory database (harness.js).
// Needs CHROME_PATH (Chrome / Chromium) and a screen (run-all.js uses xvfb-run on Linux).
process.env.PORT = "3000";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const harness = require(path.join(__dirname, "harness.js"));
const CHROME = process.env.CHROME_PATH;
if (!CHROME) throw new Error("Set CHROME_PATH.");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 20000, step = 250) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cd-admin-mon-"));
const token = id => jwt.sign({ id }, "test-secret");
const BASE = "http://localhost:3000";

function call(method, p, { admin, user, body } = {}) {
  if (user === undefined && p.startsWith("/api/admin/")) user = harness.adminLogin();
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const r = http.request({ host: "127.0.0.1", port: 3000, path: p, method, headers: { ...(data.length ? { "Content-Type": "application/json", "Content-Length": data.length } : {}), ...(admin ? { "X-Admin-Token": admin } : {}), ...(user ? { Authorization: "Bearer " + user } : {}) } }, res => {
      const parts = []; res.on("data", c => parts.push(c)); res.on("end", () => { const buf = Buffer.concat(parts); let j = {}; try { j = JSON.parse(buf); } catch {} resolve({ status: res.statusCode, body: j, buf, headers: res.headers }); });
    });
    r.on("error", reject); r.end(data);
  });
}

const errors = [];
const pcSpy = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; };

async function browser(label, viewport = { width: 1360, height: 900 }, ua) {
  const ctx = await chromium.launchPersistentContext(path.join(TMP, label), { headless: false, executablePath: CHROME, viewport, acceptDownloads: true,
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--auto-select-desktop-capture-source=Entire screen"], ...(ua ? { userAgent: ua } : {}) });
  await ctx.addInitScript(pcSpy);
  await ctx.addInitScript(require("./consent-accepted"));   // 2.4.0: a returning visitor who already answered the cookie banner
  return ctx;
}
async function participant(label, userId, name, code, role, ua) {
  const ctx = await browser(label, undefined, ua);
  await ctx.addInitScript(([t, n, c, r]) => {
    if (location.origin !== "http://localhost:3000") return;
    sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n);
    sessionStorage.setItem("clouddesk-room-code", c); sessionStorage.setItem("clouddesk-room-name", "Meeting " + c);
    sessionStorage.setItem("clouddesk-room-role", r); sessionStorage.setItem("clouddesk-room-browser-control", "0");
  }, [token(userId), name, code, role]);
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(label + ": " + e.message));
  await page.goto(BASE + "/meeting.html");
  return { ctx, page };
}
const camOn = async p => { await p.waitForSelector('[data-action="cam"]'); if ((await p.getAttribute('[data-action="cam"]', "aria-pressed")) !== "true") await p.click('[data-action="cam"]'); await waitFor(() => p.evaluate(() => document.querySelector('[data-action="cam"]').getAttribute("aria-pressed") === "true"), 8000); };
const micOn = async p => { if ((await p.getAttribute('[data-action="mic"]', "aria-pressed")) !== "true") await p.click('[data-action="mic"]'); };
const DESK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) CloudDesk/2.2.0 Chrome/138.0.0.0 Electron/37.2.0 Safari/537.36";
const sysTile = a => a.evaluate(() => { const f = document.querySelector('.mon-view .mon-tile[data-slot="sys"]'); if (!f) return null; const v = f.querySelector("video"); return { label: f.querySelector("[data-src-label]").textContent, name: f.querySelector("[data-name]").textContent, src: f.querySelector("[data-src]").textContent, off: f.classList.contains("is-off"), text: f.querySelector(".mon-tile-off").textContent, playing: !!(v.srcObject && v.videoWidth > 0 && v.srcObject.getVideoTracks().some(t => t.readyState === "live" && !t.muted)) }; });
const playingTiles = a => a.evaluate(() => [...document.querySelectorAll('.mon-tile[data-slot^="cam"] video')].filter(v => v.videoWidth > 0 && v.srcObject && v.srcObject.getVideoTracks().some(t => t.readyState === "live")).length);
const frameAdvances = (page, sel) => page.evaluate(async sel => { const v = document.querySelector(sel); if (!v) return false; const a = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0; await new Promise(r => setTimeout(r, 1200)); const b = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0; return b > a; }, sel);

(async () => {
  await sleep(800);
  const H1 = "e10000000000000000000001", G1 = "e10000000000000000000002", H2 = "e10000000000000000000003", G2 = "e10000000000000000000004";
  const hash = await bcrypt.hash("User#Pass-1234", 4);
  harness.userStore.push({ _id: H1, name: "Haram Atif", email: "haram@example.com", password: hash }, { _id: G1, name: "Fiza Hamayil", email: "fiza@example.com", password: hash },
    { _id: H2, name: "Ali Raza", email: "ali@example.com", password: hash }, { _id: G2, name: "Sara Khan", email: "sara@example.com", password: hash });
  harness.roomStore.push({ _id: "r1", name: "Design review", code: "LIVE01", options: { browserControl: false }, ownerId: H1 }, { _id: "r2", name: "Support call", code: "LIVE02", options: { browserControl: false }, ownerId: H2 });
  const setup = await call("POST", "/api/admin/setup", { body: { username: "site.owner", password: "Str0ng#Owner-Pass", name: "Site Owner" } });
  const A = setup.body.token;
  check("admin account ready", !!A, setup.status);

  const h1 = await participant("h1", H1, "Haram Atif", "LIVE01", "host");
  const g1 = await participant("g1", G1, "Fiza Hamayil", "LIVE01", "guest");
  await camOn(h1.page); await camOn(g1.page); await micOn(h1.page); await micOn(g1.page);
  const connected = await waitFor(() => g1.page.evaluate(() => (window.__pcs || []).some(pc => pc.connectionState === "connected")), 30000);
  check("17 existing meeting: the two participants are connected", !!connected);
  check("20 existing audio/video: each side plays the other's camera", !!(await waitFor(() => frameAdvances(h1.page, "#remoteVideo"), 15000)) && !!(await waitFor(() => frameAdvances(g1.page, "#remoteVideo"), 15000)));
  const ctrls = await h1.page.$$eval(".controls .ctrl", b => b.filter(x => x.offsetParent !== null).map(x => (x.querySelector("span") || x).textContent.trim()));
  check("REC the meeting toolbar has no Record button any more (Mic, Camera, Share, Chat, End)", !(await h1.page.$("#recBtn")) && !ctrls.some(t => /rec/i.test(t)) && ["Mic", "Camera", "Share", "Chat"].every(x => ctrls.includes(x)) && ctrls.some(t => /end|leave/i.test(t)), ctrls.join("|"));
  check("REC no recording card or recording bar on the meeting page", !(await h1.page.$("#recCard")) && !(await h1.page.$("#recBar")));

  // ---------- admin console ----------
  const actx = await browser("admin");
  await actx.addInitScript(([t, u]) => { if (location.origin === "http://localhost:3000") { localStorage.setItem("clouddesk-admin-token", t); sessionStorage.setItem("clouddesk-token", u); sessionStorage.setItem("clouddesk-user", "Site Admin"); } }, [A, harness.adminLogin()]);
  const a = await actx.newPage();
  a.on("pageerror", e => errors.push("admin: " + e.message));
  await a.goto(BASE + "/admin#monitoring");
  await a.waitForSelector("#adminApp:not([hidden])", { timeout: 15000 });
  const navTxt = (await a.$$eval("#adminNav [data-view]", b => b.filter(x => !x.hidden).map(x => x.querySelector("span").textContent.trim()))).join("|");
  check("1 / REC the admin sidebar has the 4 sections + Payments & Premium (2.6.0), Meeting Recordings removed", navTxt === "Dashboard Overview|Live Meeting Monitoring|System Data & Security|Audit Logs|Payments & Premium" && !/Recording/.test(navTxt), navTxt);
  const card = await waitFor(() => a.evaluate(() => { const c = document.querySelector('.mon-card[data-code="LIVE01"]'); return c && c.querySelectorAll(".mon-people li").length === 2 && c.querySelectorAll(".mstate.on").length >= 4 ? c.innerText : ""; }), 15000);
  check("3 the running meeting appears with both participants, camera + microphone on", !!card, card || await a.innerText("#monGrid"));
  check("4 the list refreshes by itself (no reload): status line says Live", /Live/.test(await a.innerText("#monUpdated")));

  // ---------- office monitoring: no consent, no participant indicator ----------
  await a.click('[data-mon-request="LIVE01"]');
  const vids = await waitFor(async () => (await playingTiles(a)) === 2, 25000);
  check("NC the admin sees BOTH live cameras at once, without the participants doing anything (no consent)", !!vids, await playingTiles(a));
  await sleep(1500);
  check("NC no consent card and no 'administrator is viewing' bar on either meeting page", !(await h1.page.$("#monCard")) && !(await g1.page.$("#monCard")) && !(await h1.page.$("#monBar")) && !(await g1.page.$("#monBar")));
  check("NC the participants are not told the admin is viewing", !(await g1.page.evaluate(() => /administrator is viewing/i.test(document.body.innerText))) && !(await h1.page.evaluate(() => /administrator is viewing/i.test(document.body.innerText))));
  const layout = await a.evaluate(() => { const v = document.querySelector(".mon-view"); const f = [...v.querySelectorAll(".mon-tile")]; const r = f.map(x => x.getBoundingClientRect()); return { slots: f.map(x => x.dataset.slot).join(","), oneRow: r.every(x => Math.abs(x.top - r[0].top) < 2), names: f.slice(0, 2).map(x => x.querySelector("[data-name]").textContent).join(",") }; });
  check("3V the view shows Camera 1 | Camera 2 | System view side by side with the right names", layout.slots === "cam1,cam2,sys" && layout.oneRow && layout.names === "Haram Atif,Fiza Hamayil", JSON.stringify(layout));
  let sv = await sysTile(a);
  check("3V nobody shares: the system view says Not sharing (no placeholder video)", sv && sv.off && !sv.playing && /NOT SHARING/.test(sv.label) && /Not sharing/.test(sv.text), JSON.stringify(sv));
  await h1.page.click('[data-action="share"]');
  sv = await waitFor(async () => { const x = await sysTile(a); return x && x.playing && x.label === "CHROME VIEW" ? x : null; }, 25000);
  check("3V/CV Haram shares the screen from Chrome: the system view plays it live, labelled CHROME VIEW, owner Haram Atif", !!sv && sv.name === "Haram Atif" && /Chrome/.test(sv.src), JSON.stringify(sv || await sysTile(a)));
  check("3V the camera views stay cameras while the screen is shown (no duplicate / replacement)", (await playingTiles(a)) === 2 && await a.evaluate(() => { const f = [...document.querySelectorAll(".mon-view .mon-tile video")]; const ids = f.map(v => v.srcObject && v.srcObject.getVideoTracks()[0] && v.srcObject.getVideoTracks()[0].id).filter(Boolean); return new Set(ids).size === ids.length && ids.length === 3; }));
  const sysW = await a.evaluate(() => document.querySelector('.mon-tile[data-slot="sys"] video').videoWidth);
  const camW = await a.evaluate(() => document.querySelector('.mon-tile[data-slot="cam1"] video').videoWidth);
  check("3V the system view is the real screen picture (different size from the camera)", sysW > 0 && sysW !== camW, `${sysW} vs ${camW}`);
  await h1.page.click('[data-action="share"]');
  sv = await waitFor(async () => { const x = await sysTile(a); return x && x.off && /Not sharing/.test(x.text) ? x : null; }, 15000);
  check("3V sharing stopped: the system view goes back to Not sharing", !!sv, JSON.stringify(await sysTile(a)));

  // ---------- 7. microphone privacy / no audio ever ----------
  const adminAudio = await a.evaluate(() => (window.__pcs || []).map(pc => pc.getTransceivers().filter(t => t.receiver.track.kind === "audio").length + (pc.remoteDescription && /m=audio/.test(pc.remoteDescription.sdp) ? 1 : 0)).reduce((x, y) => x + y, 0)
    + [...document.querySelectorAll(".mon-tile video")].reduce((n, v) => n + (v.srcObject ? v.srcObject.getAudioTracks().length : 0), 0));
  check("7 the admin's connections contain no audio at all (no audio part, no audio track)", adminAudio === 0, adminAudio);
  const partAudio = await g1.page.evaluate(() => { const pc = window.__cdPrivacy.state.pc; return pc ? { audioSenders: pc.getSenders().filter(s => s.track && s.track.kind === "audio").length, audioInSdp: /m=audio/.test(pc.localDescription.sdp), micLive: !!micStream && micStream.getAudioTracks().some(t => t.readyState === "live") } : null; });
  check("7 the participant (microphone ON in the meeting) sends NO audio to the admin", !!partAudio && partAudio.micLive && partAudio.audioSenders === 0 && !partAudio.audioInSdp, JSON.stringify(partAudio));
  check("7 the admin's video elements are muted as well", await a.evaluate(() => [...document.querySelectorAll(".mon-tile video")].every(v => v.muted)));

  // ---------- camera off -> turns black by itself (no stale frame, no refresh); never switched on for the admin ----------
  await g1.page.click('[data-action="cam"]');                            // Fiza turns her camera OFF
  const camOff = await waitFor(() => a.evaluate(() => { const f = [...document.querySelectorAll('.mon-view .mon-tile[data-slot^="cam"]')].find(t => t.classList.contains("is-off") && /Camera off/.test(t.innerText)); if (!f) return false; const v = f.querySelector("video"); return !v.srcObject || v.videoWidth === 0; }), 15000);
  check("AUTO camera off -> that tile turns black on its own, no frozen frame, no admin refresh", !!camOff);
  await waitFor(() => g1.page.evaluate(() => window.__cdPrivacy.state.sentTrack === null), 4000);
  await sleep(2000);
  const stillOff = await g1.page.evaluate(() => ({ cam: cameraStream === null, sent: window.__cdPrivacy.state.sentTrack === null, light: !(window.__pcs || []).some(pc => pc.getSenders().some(s => s.track && s.track.kind === "video" && s.track.readyState === "live")) }));
  check("the camera is never switched on for the admin (stays off, nothing sent)", stillOff.cam && stillOff.sent && stillOff.light, JSON.stringify(stillOff));
  await g1.page.click('[data-action="cam"]');                            // camera on again: the admin sees it again
  check("camera on again -> the admin sees it again by itself", !!(await waitFor(async () => (await playingTiles(a)) === 2 && !(await a.evaluate(() => [...document.querySelectorAll('.mon-tile[data-slot^="cam"]')].some(t => t.classList.contains("is-off")))), 20000)));

  // ---------- a participant reload must NOT end the view or make a second one ----------
  // the server answers the page's first question slowly, and the person presses Camera and Mic before it does
  const slowStart = async r => { await sleep(1500); await r.continue().catch(() => {}); };
  await g1.page.route("**/api/signal/*/latest", slowStart);
  await g1.page.reload();
  await g1.page.waitForSelector('[data-action="cam"]', { timeout: 15000 });
  if ((await g1.page.getAttribute('[data-action="cam"]', "aria-pressed")) !== "true") await g1.page.click('[data-action="cam"]');
  await micOn(g1.page);
  await g1.page.unroute("**/api/signal/*/latest", slowStart);
  await sleep(3500);
  const early = await g1.page.evaluate(() => ({ cam: !!cameraStream && cameraStream.getVideoTracks().some(t => t.readyState === "live"), mic: !!micStream && micStream.getAudioTracks().some(t => t.readyState === "live"), buttons: ["cam", "mic"].map(x => document.querySelector('[data-action="' + x + '"]').getAttribute("aria-pressed")).join() }));
  check("REFRESH Camera and Mic pressed while the meeting is still starting stay on", early.cam && early.mic && early.buttons === "true,true", JSON.stringify(early));
  const back = await waitFor(async () => (await playingTiles(a)) === 2, 35000);
  check("REFRESH a participant reloads: the admin view keeps running and reconnects (no admin refresh)", !!back, await playingTiles(a));
  if (!back) for (const [who, p] of [["reloaded", g1.page], ["other", h1.page]]) console.log("INFO  " + who + ": " + JSON.stringify(await p.evaluate(() => ({ pressed: document.querySelector('[data-action="cam"]').getAttribute("aria-pressed"), cam: !!cameraStream && cameraStream.getVideoTracks().map(t => t.readyState + (t.muted ? " muted" : "")), status: (document.getElementById("meetStatus") || {}).textContent, toasts: document.getElementById("toasts").textContent, pcs: (window.__pcs || []).map(pc => pc.connectionState + "/" + pc.signalingState + "/" + pc.getSenders().filter(x => x.track).map(x => x.track.kind).join("+")), remote: document.getElementById("remoteVideo").videoWidth }))));
  check("REFRESH the view did not end and no duplicate view/card appeared for the meeting", !/View ended/.test(await a.innerText(".mon-view")) && (await a.$$eval(".mon-view", v => v.length)) === 1 && (await a.$$eval('.mon-card[data-code="LIVE01"]', c => c.length)) <= 1);

  // ---------- 8. two meetings at the same time (still no consent) ----------
  const h2 = await participant("h2", H2, "Ali Raza", "LIVE02", "host");
  const g2 = await participant("g2", G2, "Sara Khan", "LIVE02", "guest", DESK_UA);   // the CloudDesk Windows app's User-Agent (Electron)
  await camOn(h2.page); await camOn(g2.page);
  await waitFor(() => a.$('.mon-card[data-code="LIVE02"] [data-mon-request]'), 20000);
  check("8 both meetings are listed", (await a.$$eval(".mon-card.is-active", c => c.length)) === 2);
  await a.click('[data-mon-request="LIVE02"]').catch(async e => { console.log("INFO  admin page " + JSON.stringify(await a.evaluate(() => ({ hash: location.hash, title: document.title, top: (document.elementFromPoint(innerWidth / 2, innerHeight / 2) || {}).outerHTML?.slice(0, 200), hiddenBy: (() => { let n = document.querySelector('[data-mon-request="LIVE02"]'); while (n && getComputedStyle(n).display !== "none") n = n.parentElement; return n && n.outerHTML.slice(0, 160); })() })))); throw e; });   // LIVE01 is already open
  const four = await waitFor(async () => (await playingTiles(a)) === 4, 30000);
  check("8 the admin watches two meetings at once (4 live pictures in 2 views), no consent", !!four && (await a.$$eval(".mon-view", v => v.length)) === 2, await playingTiles(a));
  check("17 the meeting itself keeps working while it is monitored", await frameAdvances(h1.page, "#remoteVideo"));
  await g2.page.click('[data-action="share"]');
  const dv = await waitFor(() => a.evaluate(() => { const v = document.querySelector('.mon-view[data-code="LIVE02"] .mon-tile[data-slot="sys"]'), w = document.querySelector('.mon-view[data-code="LIVE01"] .mon-tile[data-slot="sys"]'); const vid = v.querySelector("video"); return vid.videoWidth > 0 && v.querySelector("[data-src-label]").textContent === "DESKTOP VIEW" && v.querySelector("[data-name]").textContent === "Sara Khan" && w.classList.contains("is-off") ? true : null; }), 25000);
  if (!dv) {   // what exactly was missing: the picture, the label or the other panel
    console.log("INFO  admin tiles " + JSON.stringify(await a.evaluate(() => [...document.querySelectorAll('.mon-view .mon-tile[data-slot="sys"]')].map(t => { const v = t.querySelector("video"), k = v.srcObject && v.srcObject.getVideoTracks()[0]; return [t.closest(".mon-view").dataset.code, t.className, t.dataset.state, v.videoWidth, v.readyState, v.paused, k && k.readyState, k && k.muted]; }))));
    const rtp = p => p.evaluate(async () => { const out = []; for (const pc of window.__pcs || []) { const r = { pc: pc.connectionState, sig: pc.signalingState, tr: pc.getTransceivers().map(t => t.direction + "/" + t.currentDirection + "/" + (t.sender.track ? t.sender.track.readyState + (t.sender.track.muted ? "-muted" : "") : "-")), v: [] }; (await pc.getStats()).forEach(x => { if (/bound-rtp$/.test(x.type) && x.kind === "video" && !/remote/.test(x.type)) r.v.push([x.type.slice(0, 3), x.mid, x.frameWidth, x.framesEncoded || x.framesDecoded, x.bytesSent || x.bytesReceived, x.pliCount, x.keyFramesEncoded || x.keyFramesDecoded]); }); if (pc.connectionState !== "closed") out.push(r); } return out; });
    console.log("INFO  admin rtp " + JSON.stringify(await rtp(a))); console.log("INFO  sharer rtp " + JSON.stringify(await rtp(g2.page)) + " " + await g2.page.evaluate(() => document.querySelector('[data-action="share"]').getAttribute("aria-pressed") + " " + document.getElementById("toasts").textContent));
  }
  check("DV/MIX the Windows-app participant (LIVE02) shares: DESKTOP VIEW in LIVE02's panel only; LIVE01 stays Not sharing (streams not mixed)", !!dv, await a.evaluate(() => [...document.querySelectorAll(".mon-view")].map(v => v.dataset.code + ":" + v.querySelector("[data-src-label]").textContent).join(" ")));
  const mixed = await a.evaluate(() => [...document.querySelectorAll(".mon-view")].map(v => v.dataset.code + "=" + [...v.querySelectorAll('.mon-tile[data-slot^="cam"] [data-name]')].map(n => n.textContent).join("+")).join(" "));
  check("MIX each meeting's panel shows only its own participants", /LIVE01=Haram Atif\+Fiza Hamayil/.test(mixed) && /LIVE02=Ali Raza\+Sara Khan/.test(mixed), mixed);
  await g2.page.click('[data-action="share"]');
  await a.click('.mon-view[data-code="LIVE02"] [data-view-close]');
  check("the admin can stop a view (no participant indicator to clear)", !!(await waitFor(async () => (await a.$$eval(".mon-view", v => v.length)) === 1, 8000)));   // closes after the server answered
  await h2.ctx.close(); await g2.ctx.close();

  // ---------- 2. a normal user cannot use monitoring ----------
  const userTry = await h1.page.evaluate(async () => (await fetch("/api/admin/monitor/meetings", { headers: { Authorization: "Bearer " + sessionStorage.getItem("clouddesk-token") } })).status);
  check("2 a logged-in user cannot reach the monitoring API (403)", userTry === 403, userTry);
  const up = await h1.ctx.newPage();
  await up.goto(BASE + "/admin");
  const away = await waitFor(() => /\/(index\.html)?$/.test(new URL(up.url()).pathname), 8000);
  check("2 a user opening /admin is sent to the home page (no console)", !!away && !(await up.$("#adminNav")), up.url());
  await up.close();

  // ---------- 12 / 14 / system pages ----------
  const login = await call("POST", "/api/auth/login", { body: { email: "fiza@example.com", password: "User#Pass-1234" } });
  await a.click('#adminNav [data-view="system"]');
  check("D system information shows backend + database health", !!(await waitFor(async () => /Running/.test(await a.innerText("#sysInfo")) && /connected/.test(await a.innerText("#sysInfo")), 8000)));
  await a.click('[data-stab="sessions"]');
  const sessRow = await waitFor(async () => /fiza@example.com/.test(await a.innerText("#sessRows")), 8000);
  check("12 the user's login session is listed", !!sessRow);
  check("12 no token is shown on the sessions page", !(await a.content()).includes(login.body.token));
  await a.click("#sessRows [data-revoke]"); await a.click("#sessRows [data-revoke]");
  const revoked = await waitFor(async () => (await call("GET", "/api/auth/me", { user: login.body.token })).status === 401, 6000);
  check("12 revoking from the page ends that login at once", !!revoked);
  await a.click('[data-stab="cookies"]');
  check("13 the cookies page lists the one cookie (cloudx_consent, the consent choice) with its settings and shows no values", !!(await waitFor(async () => /cloudx_consent/.test(await a.innerText("#cookieBox")) && /Strict/.test(await a.innerText("#cookieBox")), 6000)));
  await a.click('[data-stab="retention"]');
  check("E retention form shows the current policy", !!(await waitFor(async () => Number(await a.inputValue("#retLogs")) > 0, 6000)));
  await a.click('#adminNav [data-view="audit"]');
  const audit = await waitFor(async () => { const t = await a.innerText("#alogRows"); return /monitor started/.test(t) && /monitor view/.test(t) && /session revoke/.test(t) ? t : ""; }, 10000);
  check("14 the Audit Logs page lists the admin starting / viewing meetings and session revocations", !!audit);

  // ---------- 16. mobile layout ----------
  await a.setViewportSize({ width: 390, height: 844 });
  for (const v of ["overview", "monitoring", "system", "audit"]) {
    await a.evaluate(v => window.__cdAdminConsole.show(v), v);
    await sleep(700);
    const o = await a.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth, nav: getComputedStyle(document.getElementById("adminNav")).display }));
    check(`16 mobile admin '${v}': no sideways scrolling of the page`, o.sw <= o.w + 1 && o.nav === "flex", JSON.stringify(o));
  }
  await a.screenshot({ path: path.join(TMP, "admin-mobile.png") });
  await h1.page.setViewportSize({ width: 390, height: 844 });
  await sleep(800);
  const mphone = await h1.page.evaluate(() => ({ card: !!document.getElementById("monCard"), bar: !!document.getElementById("monBar"), sw: document.documentElement.scrollWidth, w: innerWidth }));
  check("16 mobile meeting page: still no consent card / viewing bar, no sideways scroll", !mphone.card && !mphone.bar && mphone.sw <= mphone.w + 1, JSON.stringify(mphone));
  await h1.page.setViewportSize({ width: 1360, height: 900 });
  await a.setViewportSize({ width: 1360, height: 900 });
  await a.evaluate(() => window.__cdAdminConsole.show("monitoring"));

  // ---------- 11. Super Admin: dashboard, meeting control without the host, account control ----------
  await a.evaluate(() => window.__cdAdminConsole.show("overview"));
  const tiles = await waitFor(async () => { const t = await a.innerText("#saTiles"); return /Registered users/.test(t) && /Active meetings/.test(t) && /Server & database/.test(t) && /Security events/.test(t) ? t : ""; }, 8000);
  check("11-D the Super Admin dashboard shows users, online, meetings, health, storage, security (no recording counter)", !!tiles && !/recording/i.test(tiles), tiles || await a.innerText("#saTiles"));
  check("11-D admin activity is listed on the dashboard", /monitor (view|started)/i.test(await a.innerText("#saActivity")));
  const gPid = await g1.page.evaluate(() => window.__cdMeetingId());
  await a.evaluate(() => window.__cdAdminConsole.openMeeting("LIVE01"));
  check("11-A the meeting panel lists the participants with Remove buttons", !!(await waitFor(() => a.$(`#meetPanelBody [data-remove="${gPid}"]`), 8000)));
  await a.click(`#meetPanelBody [data-remove="${gPid}"]`); await a.click(`#meetPanelBody [data-remove="${gPid}"]`);
  const gone = await waitFor(async () => /dashboard\.html/.test(g1.page.url()), 12000);
  check("11-A 'Remove' takes the participant out of the meeting (their page leaves, no host involved)", !!gone, g1.page.url());
  check("11-A the host stays in the meeting", /meeting\.html/.test(h1.page.url()));
  await a.waitForSelector('#meetPanelBody [data-meet-act="end"]', { timeout: 8000 });
  await a.click('#meetPanelBody [data-meet-act="end"]'); await a.click('#meetPanelBody [data-meet-act="end"]');
  const hostGone = await waitFor(async () => /dashboard\.html/.test(h1.page.url()), 12000);
  check("11-B 'End meeting for everyone' ends it for the HOST too (the host cannot block it)", !!hostGone, h1.page.url());
  await a.click("#meetPanelClose");
  await a.evaluate(() => window.__cdAdminConsole.show("monitoring"));
  await a.click('[data-mtab="all"]');
  check("11-A 'All meetings & history' shows past meetings with their status", !!(await waitFor(async () => /Ended by admin/.test(await a.innerText("#allRows")) && /LIVE02/.test(await a.innerText("#allRows")), 10000)), await a.innerText("#allRows"));
  await a.click('[data-mtab="live"]');
  await a.evaluate(() => window.__cdAdminConsole.show("overview"));
  await a.waitForSelector(`#adminRows tr[data-id="${H2}"]`, { timeout: 10000 });
  await a.click(`#adminRows tr[data-id="${H2}"]`);
  await a.waitForSelector('#adminPanelMgmt [data-user-act="suspend"]', { timeout: 8000 });
  check("11-C the user panel shows account management (status, role, sessions)", /Account management/.test(await a.innerText("#adminPanelMgmt")) && !!(await a.$("#userRole")));
  await a.click('#adminPanelMgmt [data-user-act="suspend"]'); await a.click('#adminPanelMgmt [data-user-act="suspend"]');
  const susp = await waitFor(async () => (await call("GET", "/api/auth/me", { user: token(H2) })).status === 401 && /Suspended/.test(await a.innerText("#adminPanelMgmt")), 8000);
  check("11-C suspending from the page locks the account out at once", !!susp);
  await a.click('#adminPanelMgmt [data-user-act="reactivate"]');
  check("11-C reactivate works", !!(await waitFor(async () => (await call("GET", "/api/auth/me", { user: token(H2) })).status === 200, 8000)));

  check("no JavaScript errors on any page", errors.length === 0, errors.join(" | "));
  console.log(`\n${pass}/${pass + fail} checks passed`);
  for (const c of [h1.ctx, g1.ctx, actx]) await c.close().catch(() => {});
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
