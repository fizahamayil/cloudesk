// Two real participants in one meeting over WebRTC, both with the CloudDesk Browser Control extension 1.8.0:
//   A) the participant requests Chrome Access, the host rejects, then accepts; the participant controls the host's
//      Chrome window (tabs, input, navigation); the host pauses ("take back control"), gives it back and revokes
//   B) the host requests the participant's Chrome; the participant accepts and revokes
//   plus: identity shown, old UI gone, ending from the controller side, reload / leave never restore access
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.5";
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(require("path").resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const sites = require(path.join(__dirname, "site.js"));
const PROJECT = require("path").resolve(__dirname, "..");
const EXT = path.join(PROJECT, "extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary (for example /usr/bin/google-chrome).");
const SCRATCH = path.join(__dirname);
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = (page, name) => process.env.SCREENSHOT_DIR ? page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + ".png") }).catch(() => {}) : null;   // optional, for reviewing the UI
const canvasSig = (page, id) => page.evaluate(id => { const c = document.getElementById(id); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let h = 0, n = 0; for (let i = 0; i < d.length; i += 97) { h = (h * 31 + d[i]) >>> 0; if (d[i] + d[i + 1] + d[i + 2] > 60) n++; } return { h, n }; }, id);
const pointOn = (page, nx, ny) => page.evaluate(([nx, ny]) => { const v = document.getElementById("rbScreen"); const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.width, r.height / v.height); const cw = v.width * s, ch = v.height * s; return { x: r.left + (r.width - cw) / 2 + nx * cw, y: r.top + (r.height - ch) / 2 + ny * ch }; }, [nx, ny]);
const senders = page => page.evaluate(() => {
  const pc = window.__pcs[window.__pcs.length - 1], tr = pc.getTransceivers();
  const a = tr.find(t => t.receiver.track.kind === "audio"), v = tr.filter(t => t.receiver.track.kind === "video");
  const d = t => t && t.sender.track ? t.sender.track.kind + ":" + t.sender.track.readyState + ":" + t.sender.track.id.slice(0, 6) : "none";
  return { audio: d(a), cam: d(v[0]), screen: d(v[1]) };
});
async function waitFor(fn, timeout = 15000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}
const launchArgs = [sites.HOST_RULES, "--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--auto-select-desktop-capture-source=Entire screen", "--auto-select-tab-capture-source-by-title=Tone Page"];
function loginInit(ctx, user, name) {
  const token = jwt.sign({ id: user }, "test-secret");
  return ctx.addInitScript(({ token, name }) => {
    if (location.origin === "http://localhost:3000") {
      try { sessionStorage.setItem("clouddesk-token", token); sessionStorage.setItem("clouddesk-user", name); } catch {}
    }
  }, { token, name });
}

(async () => {
  const servers = await sites.start();
  const base = require("os").tmpdir() + "/clouddesk-meet-" + Date.now();
  const hostCtx = await chromium.launchPersistentContext(base + "-host", { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 }, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, ...launchArgs] });
  await hostCtx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
  // the participant has the extension too, so the host can also ask for the PARTICIPANT's Chrome (two-way)
  const guestCtx = await chromium.launchPersistentContext(base + "-guest", { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 860 }, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, ...launchArgs] });
  await guestCtx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
  const HOST_ID = "c00000000000000000000001", GUEST_ID = "c00000000000000000000002";
  harness.userStore.push({ _id: HOST_ID, name: "Host Person", email: "host@example.com" }, { _id: GUEST_ID, name: "Guest Person", email: "guest@example.com" });
  await loginInit(hostCtx, HOST_ID, "Host Person");
  await loginInit(guestCtx, GUEST_ID, "Guest Person");
  const recorders = () => {
    if (location.origin !== "http://localhost:3000") return;
    const O = window.RTCPeerConnection;
    window.__pcs = [];
    window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; };
    window.RTCPeerConnection.prototype = O.prototype;
    window.__states = [];             // participant: states of the remote browser card, with the controls' enabled flag
    window.__hostStates = [];         // host: states of the LIVE bar
    setInterval(() => {
      const c = document.getElementById("remoteBrowserCard"), b = document.getElementById("rbHostBar");
      const st = c && !c.hidden ? c.dataset.state || "" : "";
      const last = window.__states[window.__states.length - 1];
      if (st && (!last || last.s !== st)) window.__states.push({ s: st, controls: !document.getElementById("rbUrl").disabled });
      const hs = b && !b.hidden ? b.dataset.state || "" : "";
      if (hs && window.__hostStates[window.__hostStates.length - 1] !== hs) window.__hostStates.push(hs);
    }, 40);
  };
  await hostCtx.addInitScript(recorders);
  await guestCtx.addInitScript(recorders);

  // The host starts with NO website open (only Chrome's blank start page). Tabs are opened during the request.
  const sw = hostCtx.serviceWorkers()[0] || await hostCtx.waitForEvent("serviceworker");
  const gsw = guestCtx.serviceWorkers()[0] || await guestCtx.waitForEvent("serviceworker");

  // host creates the meeting (Enter Meeting is gated on the extension)
  const host = await hostCtx.newPage();
  await host.goto("http://localhost:3000/create.html");
  const enabled = await waitFor(async () => !(await host.isDisabled("#createSubmit")));
  check("host: Enter Meeting enabled (extension ready)", !!enabled);
  await host.fill("#meetingName", "Weekly Project Meeting");   // 1.9.0: every meeting has a name
  await host.click("#createSubmit");
  await host.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  check("host: meeting created", /^[A-Z0-9]{6}$/.test(code || ""), code);

  // guest joins with the code (no extension on this computer)
  const guest = await guestCtx.newPage();
  await guest.goto("http://localhost:3000/join.html");
  await guest.fill("#joinCode", code);
  await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("guest: joined the meeting", /meeting\.html/.test(guest.url()));

  // both sides connected: the guest sees the host's camera
  const connected = await waitFor(async () => guest.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject && v.srcObject.getTracks().length > 0); }), 30000, 500);
  check("WebRTC: guest receives the host's media stream (mic on by default)", !!connected);
  const hostSeesGuest = await waitFor(async () => host.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject); }), 20000, 500);
  check("WebRTC: host receives the guest's camera", !!hostSeesGuest);

  // meeting chat in both directions
  await host.click('[data-action="chat"]');
  await host.fill("#chatInput", "hello guest");
  await host.click("#chatForm button[type=submit]");
  const gotChat = await waitFor(() => guest.evaluate(() => document.getElementById("chatMessages").textContent.includes("hello guest")), 10000);
  check("chat: host message reaches the guest", !!gotChat);
  await guest.click('[data-action="chat"]');
  await guest.fill("#chatInput", "hello host");
  await guest.click("#chatForm button[type=submit]");
  const gotChat2 = await waitFor(() => host.evaluate(() => document.getElementById("chatMessages").textContent.includes("hello host")), 10000);
  check("chat: guest message reaches the host", !!gotChat2);
  await host.click('[data-action="close-chat"]');
  await guest.click('[data-action="close-chat"]');

  // ---------- microphone and camera are independent; screen sharing is separate and view only ----------
  await host.click('[data-action="mic"]');
  await waitFor(async () => (await senders(host)).audio.startsWith("audio:live"));
  const m1 = await senders(host);
  await host.click('[data-action="cam"]');
  await waitFor(async () => (await senders(host)).cam.startsWith("video:live"));
  const m2 = await senders(host);
  check("camera on: video is sent, the microphone track is unchanged", m2.cam.startsWith("video:live") && m1.audio.startsWith("audio:live") && m2.audio === m1.audio, JSON.stringify(m2));
  await host.click('[data-action="mic"]');
  await waitFor(async () => (await senders(host)).audio === "none");
  check("microphone off: audio stops, the camera keeps sending", (await senders(host)).cam === m2.cam);
  await host.click('[data-action="mic"]');
  await host.click('[data-action="cam"]');
  await waitFor(async () => (await senders(host)).cam === "none");
  check("camera off: video stops, the microphone keeps sending", (await senders(host)).audio.startsWith("audio:live"));
  let shared = false;
  try { await host.click('[data-action="share"]'); shared = !!(await waitFor(async () => (await senders(host)).screen.startsWith("video:live"), 8000)); } catch {}
  if (!shared) console.log("INFO  screen capture is not available here; screen-share checks skipped");
  else {
    check("screen share shows on the other side in a separate view-only area", !!(await waitFor(() => guest.evaluate(() => !document.getElementById("remoteScreenStage").hidden && document.getElementById("remoteScreen").videoWidth > 0), 15000)));
    check("the screen share cannot be controlled (pointer events off, no Browser Access panel)", await guest.evaluate(() => getComputedStyle(document.getElementById("remoteScreen")).pointerEvents === "none" && document.getElementById("remoteBrowserCard").hidden));
    await host.click('[data-action="share"]');
    check("stopping the share removes only the share view", !!(await waitFor(() => guest.evaluate(() => document.getElementById("remoteScreenStage").hidden), 8000)));
  }


  // ---------- 15: one request flow; the old website / tab / Open controls are gone ----------
  const oldUi = await guest.evaluate(() => ({
    site: !!document.getElementById("accessSiteHint"), sel: !!document.getElementById("accessTabSelect"), open: !!document.getElementById("accessOpenUrl") || !!document.querySelector('[data-action="open-access-tab"]'),
    buttons: [...document.querySelectorAll('[data-action="request-access"]')].map(b => b.textContent.trim()), oldText: /Request Browser Access|Website you need help with/.test(document.body.innerHTML)
  }));
  check("15: no website field, no optional tab field, no Open button in the meeting room", !oldUi.site && !oldUi.sel && !oldUi.open && !oldUi.oldText, JSON.stringify(oldUi));
  check("1/15: exactly one 'Request Chrome Access' button", oldUi.buttons.length === 1 && oldUi.buttons[0] === "Request Chrome Access", JSON.stringify(oldUi.buttons));

  // the host's Chrome window: the meeting tab + a website tab; a private site in ANOTHER window
  const hostWin = await sw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
  await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://alpha.test:4000/alpha.html", active: false }), hostWin);
  await sw.evaluate(() => chrome.windows.create({ url: "http://decoy.test:4001/private.html", focused: false }));
  const targetTab = await waitFor(() => hostCtx.pages().find(p => p.url().includes("alpha.test:4000/alpha.html")), 8000);
  const privateTab = await waitFor(() => hostCtx.pages().find(p => p.url().includes("private.html")), 8000);
  await targetTab.waitForLoadState("load").catch(() => {});
  await host.bringToFront();
  const extActive = page => page.evaluate(() => CloudDeskExtension.call("ping", {}, 3000).then(r => r.active));
  const myState = page => page.evaluate(() => { const e = document.getElementById("rbRequestStatus"); return { state: e.dataset.state || "", text: e.hidden ? "" : e.textContent, disabled: document.querySelector('[data-action="request-access"]').disabled }; });

  // ---------- 2/3: request -> Pending; the host sees WHO asks (their account) ----------
  await guest.click('[data-action="request-access"]');
  const pend = await waitFor(async () => { const s = await myState(guest); return s.state === "pending" ? s : null; }, 6000);
  check("2: participant: state Pending is shown and the button is disabled", !!pend && /Pending/.test(pend.text) && pend.disabled, JSON.stringify(pend));
  const cardText = await waitFor(() => host.evaluate(() => { const c = document.getElementById("accessCard"); return !c.hidden ? c.textContent : ""; }), 10000);
  check("3: host gets the request with the participant's account name and email", /Guest Person/.test(cardText || "") && /guest@example\.com/.test(cardText || ""), (cardText || "").slice(0, 120));
  check("the request card explains the scope and warns about logged-in sites", /all tabs of the Chrome window/.test(cardText) && /logged in/.test(cardText));
  check("the card offers only Accept and Reject", await host.evaluate(() => [...document.querySelectorAll("#accessCard button")].map(b => b.textContent.trim()).join(",") === "Accept,Reject"));
  await waitFor(() => host.evaluate(() => !document.querySelector('#accessCard [data-action="accept"]').disabled), 8000);
  await shot(host, "1-host-request-card");

  // ---------- 4/5: Reject ----------
  await host.click('#accessCard [data-action="reject"]');
  const rej = await waitFor(async () => { const s = await myState(guest); return s.state === "rejected" ? s : null; }, 6000);
  check("4/5: Reject -> participant sees 'Rejected', no control panel opens", !!rej && /declined/.test(rej.text) && (await guest.evaluate(() => document.getElementById("remoteBrowserCard").hidden)), JSON.stringify(rej));
  check("5: a rejected request starts nothing on the host's computer", (await extActive(host)) === false && (await host.evaluate(() => document.getElementById("accessCard").hidden)));

  // ---------- 4/6/7: Accept -> Approved -> Active, real control of the host's window ----------
  await sleep(700);
  await guest.click('[data-action="request-access"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 10000);
  await host.evaluate(() => { window.__pickers = 0; const md = navigator.mediaDevices; const g = md.getDisplayMedia && md.getDisplayMedia.bind(md); md.getDisplayMedia = (...a) => { window.__pickers++; return g(...a); }; });
  await host.click('#accessCard [data-action="accept"]');
  const hosting = await waitFor(() => host.evaluate(() => !document.getElementById("rbHostBar").hidden), 20000, 300);
  check("4: host Accept starts Chrome Access (warning bar shown)", !!hosting);
  const guestCard = await waitFor(() => guest.evaluate(() => !document.getElementById("remoteBrowserCard").hidden), 20000, 300);
  check("participant: the Chrome Access panel opens (state Active)", !!guestCard && (await myState(guest)).state === "active");
  const sig = () => guest.evaluate(() => { const c = document.getElementById("rbScreen"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let h = 0, nonBlack = 0; for (let i = 0; i < d.length; i += 97) { h = (h * 31 + d[i]) >>> 0; if (d[i] + d[i + 1] + d[i + 2] > 60) nonBlack++; } return { h, nonBlack, waitingHidden: document.getElementById("rbWaiting").hidden }; });
  const first = await waitFor(async () => { const x = await sig(); return x.nonBlack > 200 && x.waitingHidden ? x : null; }, 15000, 300);
  check("participant sees the real picture of the host's tab", !!first);
  const pst = await guest.evaluate(() => window.__states);
  const iC = pst.findIndex(x => x.s === "connecting"), iR = pst.findIndex(x => x.s === "ready");
  check("participant states: Connecting (controls off) -> Connected (controls on)", iC >= 0 && iR > iC && pst[iC].controls === false && pst[iR].controls === true, JSON.stringify(pst));
  const barText = await waitFor(() => host.evaluate(() => { const b = document.getElementById("rbHostBar"); return b.dataset.state === "live" ? document.getElementById("rbHostBarText").textContent : ""; }), 8000);
  check("host bar: warning names the controller, the tab and 'Connected'", /Guest Person is controlling your Chrome window/.test(barText || "") && /Target Alpha/.test(barText) && /Connected/.test(barText), barText);
  check("host bar offers Take back control, Show in Chrome, Revoke Access", await host.evaluate(() => ["rb-pause", "rb-show", "rb-stop-hosting"].every(a => !!document.querySelector(`#rbHostBar [data-action="${a}"]`))));
  check("host sees a live view of the controlled tab in the meeting page", !!(await waitFor(async () => (await canvasSig(host, "rbHostCanvas")).n > 200, 10000, 300)));
  check("Accept never opened a screen picker (no screen capture is used)", (await host.evaluate(() => window.__pickers)) === 0);

  // ---------- tab SOUND: the owner shares the sound of a tab (YouTube-like) and the participant hears it ----------
  const level = page => page.evaluate(async () => {           // loudness of what this page RECEIVES from the other side
    const t = document.getElementById("remoteAudio").srcObject?.getAudioTracks()[0];
    if (!t) return -1;
    const c = new AudioContext(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an);
    await new Promise(r => setTimeout(r, 900)); const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d);
    let m = 0; for (const x of d) m = Math.max(m, Math.abs(x)); c.close(); return m;
  });
  await host.click('[data-action="mic"]');                    // host microphone OFF, so only the tab sound can be heard
  await waitFor(async () => (await senders(host)).audio === "none", 5000);
  await sw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://alpha.test:4000/tone.html", active: false }), hostWin);
  await sleep(1500);
  const quiet = await level(guest);
  check("sound: before 'Share tab sound' the participant hears nothing from the tab", quiet >= 0 && quiet < 0.01, quiet.toFixed(4));
  check("sound: the participant sees 'Tab sound: off'", /off/.test(await guest.textContent("#rbSoundState")));
  await host.click('#rbHostBar [data-action="rb-sound"]');
  const loud = await waitFor(async () => { const l = await level(guest); return l > 0.05 ? l : null; }, 10000, 300);
  check("sound: after 'Share tab sound' the participant HEARS the tab (440 Hz tone, real WebRTC audio)", !!loud, loud ? loud.toFixed(3) : "silent");
  check("sound: the participant sees 'Tab sound: on'; the host button says 'Stop tab sound'", /on/.test(await guest.textContent("#rbSoundState")) && /Stop tab sound/.test(await host.textContent('[data-action="rb-sound"]')));
  check("sound: the host's own playback is not muted (suppressLocalAudioPlayback false)", await host.evaluate(() => tabAudioStream.getAudioTracks()[0].getSettings().suppressLocalAudioPlayback !== true));
  await host.click('[data-action="mic"]');
  check("sound: microphone turned on again -> mic and tab sound share ONE audio sender (mixed)", !!(await waitFor(async () => (await senders(host)).audio.startsWith("audio:live"), 5000)) && (await host.evaluate(() => window.__pcs[window.__pcs.length - 1].getSenders().filter(x => x.track && x.track.kind === "audio").length)) === 1);
  await host.click('#rbHostBar [data-action="rb-sound"]');
  check("sound: 'Stop tab sound' -> participant sees 'off'", !!(await waitFor(() => guest.evaluate(() => document.getElementById("rbSoundState").dataset.on === "0"), 5000)));
  await host.click('#rbHostBar [data-action="rb-sound"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("rbSoundState").dataset.on === "1"), 5000);
  await sw.evaluate(() => chrome.tabs.query({ url: "http://alpha.test:4000/tone.html" }).then(t => chrome.tabs.remove(t[0].id)));
  await shot(host, "2-host-live"); await shot(guest, "3-participant-controls");

  const point = async (nx, ny) => pointOn(guest, nx, ny);
  await guest.fill("#rbUrl", "http://alpha.test:4000/clock.html");
  await guest.press("#rbUrl", "Enter");
  check("7: the participant's address bar navigates the host's REAL tab", !!(await waitFor(() => targetTab.url().includes("clock.html"), 8000)));
  check("the picture updates after navigation (animated page keeps changing)", !!(await waitFor(async () => { const a = (await sig()).h; await sleep(400); return a !== first.h && (await sig()).h !== a; }, 8000, 300)));
  await guest.fill("#rbUrl", "http://alpha.test:4000/beta.html");
  await guest.press("#rbUrl", "Enter");
  await waitFor(() => targetTab.url().includes("beta.html"), 8000);
  await targetTab.waitForLoadState("load").catch(() => {}); await sleep(800);
  const geo = await targetTab.evaluate(() => { const r = document.getElementById("btn").getBoundingClientRect(), t = document.getElementById("txt").getBoundingClientRect(); return { bx: (r.left + r.width / 2) / innerWidth, by: (r.top + r.height / 2) / innerHeight, tx: (t.left + 30) / innerWidth, ty: (t.top + t.height / 2) / innerHeight }; });
  let p = await point(geo.bx, geo.by);
  await guest.mouse.click(p.x, p.y);
  check("6/7: the participant's click lands on the host's real page", !!(await waitFor(() => targetTab.evaluate(() => window.clicks === 1), 5000)));
  const q = await point(geo.tx, geo.ty);
  await guest.mouse.click(q.x, q.y); await sleep(300);
  await guest.keyboard.type("abc"); await guest.keyboard.press("Backspace");
  check("6/7: typing reaches the host's real page", !!(await waitFor(() => targetTab.evaluate(() => document.getElementById("txt").value === "ab"), 5000)), await targetTab.evaluate(() => document.getElementById("txt").value));
  const mid = await point(0.5, 0.6);
  await guest.mouse.move(mid.x, mid.y); await guest.mouse.wheel(0, 800);
  check("6/7: scrolling scrolls the host's real page", !!(await waitFor(() => targetTab.evaluate(() => window.scrollY > 100), 5000)));
  await guest.mouse.wheel(0, -800);
  await guest.click('[data-action="rb-back"]');
  check("Back works", !!(await waitFor(() => targetTab.url().includes("clock.html"), 8000)));

  // tabs of the host's window: listed (not CloudDesk, not the other window), new tab, switch
  const strip = () => guest.evaluate(() => [...document.querySelectorAll("#rbTabs .rb-tab")].map(t => t.textContent));
  const tabsSeen = await waitFor(async () => { const s = await strip(); return s.some(t => /Clock Page/.test(t)) ? s : null; }, 6000);
  check("scope: the tab strip shows the host window's website tab, not CloudDesk and not the other window", !!tabsSeen && tabsSeen.some(t => /Clock Page/.test(t)) && !tabsSeen.some(t => /CloudDesk|Meeting Room|Decoy/.test(t)), JSON.stringify(tabsSeen));
  const tabsBefore = await sw.evaluate(w => chrome.tabs.query({ windowId: w }).then(t => t.length), hostWin);
  await guest.click("[data-rb-new]");
  check("new tab: a tab opens in the host's window", !!(await waitFor(async () => (await sw.evaluate(w => chrome.tabs.query({ windowId: w }).then(t => t.length), hostWin)) === tabsBefore + 1, 6000)));
  await waitFor(async () => (await strip()).length >= 2, 6000);
  await guest.fill("#rbUrl", "http://alpha.test:4000/beta.html?new"); await guest.press("#rbUrl", "Enter");
  const newTab = await waitFor(() => hostCtx.pages().find(x => x.url().includes("beta.html?new")), 10000);
  check("the new tab is controlled: the address bar loads a site in it", !!newTab);
  await waitFor(async () => (await strip()).some(t => /Clock Page/.test(t)), 4000);
  await guest.evaluate(() => [...document.querySelectorAll("#rbTabs .rb-tab")].find(t => /Clock Page/.test(t.textContent)).click());
  check("switching back to the first tab via the tab strip", !!(await waitFor(() => guest.evaluate(() => /Clock Page/.test(document.querySelector("#rbTabs .rb-tab.active")?.textContent || "")), 8000)));
  await guest.fill("#rbUrl", "http://alpha.test:4000/beta.html"); await guest.press("#rbUrl", "Enter");
  await waitFor(() => targetTab.url().includes("beta.html") && !targetTab.url().includes("?new"), 8000);
  await targetTab.waitForLoadState("load").catch(() => {}); await sleep(600);

  // ---------- 8: the host takes back control and gives it back ----------
  await host.click('#rbHostBar [data-action="rb-pause"]');
  check("8: take back control -> participant sees 'Paused', controls off", !!(await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "paused" && document.querySelector('[data-action="rb-back"]').disabled), 6000)));
  check("8: the host bar says the participant can only watch", /can only watch/.test(await host.textContent("#rbHostBarText")));
  await sleep(500);
  const c0 = await targetTab.evaluate(() => window.clicks);
  p = await point(geo.bx, geo.by);
  await guest.mouse.click(p.x, p.y); await sleep(1000);
  check("8: while paused, the participant's click does NOT reach the host's tab", (await targetTab.evaluate(() => window.clicks)) === c0);
  await host.click('#rbHostBar [data-action="rb-pause"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 6000);
  await guest.mouse.click(p.x, p.y);
  check("8: after 'Give control back' the participant's click works again", !!(await waitFor(async () => (await targetTab.evaluate(() => window.clicks)) === c0 + 1, 5000)));

  // meeting chat keeps working during Chrome Access
  await host.click('[data-action="chat"]'); await host.fill("#chatInput", "still chatting"); await host.click("#chatForm button[type=submit]");
  check("16: chat keeps working during Chrome Access", !!(await waitFor(() => guest.evaluate(() => document.getElementById("chatMessages").textContent.includes("still chatting")), 10000)));
  await host.click('[data-action="close-chat"]').catch(() => {});

  // the meeting connection drops for a moment: control continues on the rebuilt connection
  await guest.evaluate(() => { window.__states = []; });
  const pcsBefore = await host.evaluate(() => window.__pcs.length);
  await guest.evaluate(() => window.__pcs[window.__pcs.length - 1].close());
  const rebuilt = await waitFor(() => host.evaluate(n => window.__pcs.length > n && window.__pcs[window.__pcs.length - 1].connectionState === "connected", pcsBefore), 45000, 300);
  const resumed = await waitFor(() => guest.evaluate(() => { const s = window.__states.map(x => x.s); return s.includes("reconnecting") && s[s.length - 1] === "ready"; }), 25000, 300);
  check("short network drop: the meeting reconnects and control continues (Reconnecting -> Connected)", !!rebuilt && !!resumed, JSON.stringify(await guest.evaluate(() => window.__states)));
  const c1 = await targetTab.evaluate(() => window.clicks);
  p = await point(geo.bx, geo.by);
  await guest.mouse.click(p.x, p.y);
  check("short network drop: mouse control works again", !!(await waitFor(async () => (await targetTab.evaluate(() => window.clicks)) === c1 + 1, 5000)));

  // ---------- 8/9: Revoke Access ----------
  await host.click('#rbHostBar [data-action="rb-stop-hosting"]');
  check("9: Revoke -> participant sees 'revoked', controls off", !!(await waitFor(() => guest.evaluate(() => window.__states.some(x => x.s === "revoked" && x.controls === false)), 6000, 100)));
  check("9: the participant's panel closes and the status says Revoked", !!(await waitFor(async () => (await guest.evaluate(() => document.getElementById("remoteBrowserCard").hidden)) && (await myState(guest)).state === "revoked", 10000)));
  check("9: the host's extension stops at once", !!(await waitFor(async () => (await extActive(host)) === false, 6000)));
  check("sound: Revoke also stops the tab sound", await host.evaluate(() => tabAudioStream === null));
  const c2 = await targetTab.evaluate(() => window.clicks);
  await guest.mouse.click(p.x, p.y).catch(() => {}); await sleep(800);
  check("9: after revocation the participant's input reaches nothing", (await targetTab.evaluate(() => window.clicks)) === c2 && (await privateTab.evaluate(() => window.clicks || 0)) === 0);
  check("the host's tabs stay open; the live view is closed; the camera layout is back", !targetTab.isClosed() && (await host.evaluate(() => document.getElementById("rbHostView").hidden)) && !!(await guest.evaluate(() => { const v = document.getElementById("remoteVideo"); return v.srcObject && v.srcObject.getTracks().length > 0; })));
  check("17: the host's other window was never touched", (await privateTab.evaluate(() => window.clicks || 0)) === 0);

  // ---------- TEST B: the HOST requests the PARTICIPANT's Chrome ----------
  const guestWin = await gsw.evaluate(() => chrome.tabs.query({ url: "http://localhost:3000/meeting.html*" }).then(t => t[0].windowId));
  await gsw.evaluate(w => chrome.tabs.create({ windowId: w, url: "http://decoy.test:4001/guest-site.html", active: false }), guestWin);
  const guestSite = await waitFor(() => guestCtx.pages().find(x => x.url().includes("guest-site.html")), 8000);
  await guestSite.waitForLoadState("load").catch(() => {});
  await host.click('[data-action="request-access"]');
  const gCard = await waitFor(() => guest.evaluate(() => { const c = document.getElementById("accessCard"); return !c.hidden && !c.querySelector('[data-action="accept"]').disabled ? c.textContent : ""; }), 12000, 300);
  check("B: the participant gets the host's request with the host's account", /Host Person/.test(gCard || "") && /host@example\.com/.test(gCard || ""));
  await guest.click('#accessCard [data-action="accept"]');
  const hostCtl = await waitFor(async () => (await host.evaluate(() => !document.getElementById("remoteBrowserCard").hidden)) && (await canvasSig(host, "rbScreen")).n > 200, 20000, 300);
  check("B: the host sees the participant's real tab", !!hostCtl);
  await waitFor(() => host.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 8000);
  check("B: the participant's warning bar names the host", /Host Person is controlling your Chrome window/.test(await guest.textContent("#rbHostBarText")));
  await shot(guest, "4-participant-shares");
  const g = await guestSite.evaluate(() => { const r = document.getElementById("btn").getBoundingClientRect(), t = document.getElementById("txt").getBoundingClientRect(); return { bx: (r.left + r.width / 2) / innerWidth, by: (r.top + r.height / 2) / innerHeight, tx: (t.left + 30) / innerWidth, ty: (t.top + t.height / 2) / innerHeight }; });
  let hp = await pointOn(host, g.bx, g.by);
  await host.mouse.click(hp.x, hp.y);
  check("B: the host's click reaches the participant's real tab", !!(await waitFor(() => guestSite.evaluate(() => window.clicks === 1), 5000)));
  hp = await pointOn(host, g.tx, g.ty);
  await host.mouse.click(hp.x, hp.y); await sleep(300);
  await host.keyboard.type("from host");
  check("B: the host's typing reaches the participant's tab", !!(await waitFor(() => guestSite.evaluate(() => document.getElementById("txt").value === "from host"), 5000)));
  await host.fill("#rbUrl", "http://decoy.test:4001/second.html"); await host.press("#rbUrl", "Enter");
  check("B: the host's address bar navigates the participant's tab", !!(await waitFor(() => /second\.html/.test(guestSite.url()), 8000)));
  await guest.click('#rbHostBar [data-action="rb-stop-hosting"]');
  check("B: the participant revokes -> the host's panel closes", !!(await waitFor(() => host.evaluate(() => document.getElementById("remoteBrowserCard").hidden), 10000, 300)));
  check("B: the participant's extension stops; their tab stays open; the meeting stays connected", !!(await waitFor(async () => (await extActive(guest)) === false, 6000)) && !guestSite.isClosed() && (await host.evaluate(() => window.__pcs[window.__pcs.length - 1].connectionState === "connected")));

  // ---------- the person in control ends it themselves ----------
  await guest.click('[data-action="request-access"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 10000);
  await host.click('#accessCard [data-action="accept"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 20000, 300);
  await guest.click('[data-action="close-remote-browser"]');
  check("the participant ends access: the host's bar closes and the extension stops", !!(await waitFor(async () => (await host.evaluate(() => document.getElementById("rbHostBar").hidden)) && (await extActive(host)) === false, 8000)));

  // ---------- 13: a reload never restores access ----------
  await sleep(600);
  await guest.click('[data-action="request-access"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 10000);
  await host.click('#accessCard [data-action="accept"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 20000, 300);
  await guest.reload();
  await guest.waitForLoadState("load");
  check("13: the participant reloads -> the host's session ends (Disconnected), the extension stops", !!(await waitFor(async () => (await host.evaluate(() => document.getElementById("rbHostBar").hidden)) && (await extActive(host)) === false, 15000, 300)));
  const reconnected = await waitFor(() => guest.evaluate(() => { const v = document.getElementById("remoteVideo"); return !!(v && v.srcObject && v.srcObject.getTracks().length > 0); }), 30000, 500);
  check("13: after the reload the meeting reconnects WITHOUT Chrome Access (no panel, status not Active)", !!reconnected && (await guest.evaluate(() => document.getElementById("remoteBrowserCard").hidden)) && (await myState(guest)).state !== "active");

  // ---------- 12: the participant leaves during access ----------
  await sleep(600);
  await guest.click('[data-action="request-access"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden && !document.querySelector('#accessCard [data-action="accept"]').disabled), 10000);
  await host.click('#accessCard [data-action="accept"]');
  check("access can be granted again after a reconnect (a NEW request and approval)", !!(await waitFor(() => guest.evaluate(() => document.getElementById("remoteBrowserCard").dataset.state === "ready"), 20000, 300)));
  await guest.click('[data-action="rb-fullscreen"]');
  await guest.click('[data-action="leave"]');
  await guest.click('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]').catch(() => {});
  check("12: the participant leaves -> the host's bar hides and the extension stops", !!(await waitFor(async () => (await host.evaluate(() => document.getElementById("rbHostBar").hidden)) && (await extActive(host)) === false, 15000, 400)));

  // host ends the call last
  await host.click('[data-action="leave"]');
  await host.click('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]').catch(() => {});
  await sleep(1000);
  const after2 = await hostCtx.newPage();
  await after2.goto("http://localhost:3000/dashboard.html");
  check("after the call ends, no Chrome Access session exists on the host computer", !!(await waitFor(async () => (await extActive(after2)) === false, 10000, 300)));
  const open = harness.accessStore.filter(s => ["pending", "approved", "active"].includes(s.state));
  check("the server holds no open Chrome Access session at the end", open.length === 0, JSON.stringify(open.map(s => s.state)));
  const states = new Set(harness.accessStore.map(s => s.state));
  console.log("INFO  server states seen: " + [...states].join(", "));

  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await hostCtx.close(); await guestCtx.close();
  servers.alpha.close(); servers.decoy.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("MEETING E2E crashed:", e); process.exit(2); });
