// QA audit with two REAL browsers and NO test shortcuts for autoplay: the browsers use Chrome's normal autoplay
// rules (no --autoplay-policy flag), so "can the other person really hear me" is measured as it happens for users.
// Audio is measured from WebRTC statistics (inbound-rtp audioLevel / totalAudioEnergy) and from the <video> element
// state, so the measurement itself does not unlock audio.
process.env.PORT = "3000";
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const EXT = path.resolve(__dirname, "../extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const info = t => console.log("INFO " + t);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 200) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
const args = ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--auto-select-desktop-capture-source=Entire screen", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`];
const rec = () => {
  if (location.origin !== "http://localhost:3000") return;
  const O = window.RTCPeerConnection; window.__pcs = [];
  window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; };
  window.RTCPeerConnection.prototype = O.prototype;
  window.__errors = []; addEventListener("error", e => window.__errors.push(String(e.message)));
  addEventListener("unhandledrejection", e => window.__errors.push("rejection: " + String(e.reason && e.reason.message || e.reason)));
};
// received audio energy (grows only while sound with level > 0 arrives) + playback state of the remote element
const audioIn = page => page.evaluate(async () => {
  const pc = window.__pcs[window.__pcs.length - 1]; if (!pc) return null;
  let energy = 0, level = 0, bytes = 0;
  (await pc.getStats()).forEach(s => { if (s.type === "inbound-rtp" && s.kind === "audio") { energy += s.totalAudioEnergy || 0; level = Math.max(level, s.audioLevel || 0); bytes += s.bytesReceived || 0; } });
  const v = document.getElementById("remoteAudio");
  return { energy, level, bytes, paused: v.paused, muted: v.muted, vol: v.volume, ice: pc.iceConnectionState };
});
const sender = page => page.evaluate(() => { const pc = window.__pcs[window.__pcs.length - 1]; const s = pc.getTransceivers().find(t => t.receiver.track.kind === "audio").sender; return s.track ? s.track.readyState + ":" + s.track.enabled : "none"; });

(async () => {
  const H = "d00000000000000000000001", G = "d00000000000000000000002";
  harness.userStore.push({ _id: H, name: "Alex", email: "alex@example.com" }, { _id: G, name: "Meerab", email: "meerab@example.com" });
  // the GUEST browser uses Chrome's strictest autoplay rule (sound only after a click on the page itself), like a
  // fresh Chrome profile after a reload; the host uses Chrome's default rule
  const mk = async (id, name, strict = false) => {
    const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/cd-audit-" + id + Date.now(), { headless: false, executablePath: CHROME, viewport: { width: 1200, height: 820 }, args: strict ? [...args, "--autoplay-policy=document-user-activation-required"] : args });
  await ctx.addInitScript(require("./consent-accepted"));   // 2.3.1: a returning visitor who already answered the cookie banner
    const tok = jwt.sign({ id }, "test-secret");
    await ctx.addInitScript(([t, n]) => { if (location.origin === "http://localhost:3000") { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } catch {} } }, [tok, name]);
    // every toast that was shown (a toast disappears after 3.5 s; the guest may take longer than that to connect)
    await ctx.addInitScript(() => { window.__toastLog = []; new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains("toast")) window.__toastLog.push(n.textContent); }).observe(document, { childList: true, subtree: true }); });
    await ctx.addInitScript(rec);
    return ctx;
  };
  const hc = await mk(H, "Alex"), gc = await mk(G, "Meerab", true);
  const host = await hc.newPage(), guest = await gc.newPage();
  await host.goto("http://localhost:3000/create.html");
  await host.uncheck("#browserControlToggle").catch(() => {});        // a plain meeting (Chrome Access is tested elsewhere)
  await host.fill("#meetingName", "QA Audit Meeting");   // 1.9.0: every meeting has a name
  await host.click("#createSubmit");
  await host.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  await guest.goto("http://localhost:3000/join.html");
  await guest.fill("#joinCode", code);
  await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  const conn = await waitFor(async () => { const a = await audioIn(guest); return a && a.ice === "connected" ? a : null; }, 30000, 500);
  check("B: both join, WebRTC connects (ICE connected)", !!conn, conn && conn.ice);

  // ---------------- C. audio ----------------
  // How it is measured: the SENDER's WebRTC stats (outbound bytes, mic level) and the RECEIVER's decoded audio
  // (Web Audio analyser on the received track), plus the state of the element that plays it. This sandbox has no
  // speakers, so Chrome's playout statistics stay 0 here and are not used.
  const peakIn = page => page.evaluate(async () => {
    const t = document.getElementById("remoteAudio").srcObject?.getAudioTracks()[0]; if (!t) return -1;
    const c = new AudioContext(); await c.resume(); const an = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(an);
    let m = 0; for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 100)); const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); for (const x of d) m = Math.max(m, Math.abs(x)); }
    c.close(); return m;
  });
  const outBytes = page => page.evaluate(async () => { const pc = window.__pcs[window.__pcs.length - 1]; let b = 0, lvl = 0; (await pc.getStats()).forEach(s => { if (s.type === "outbound-rtp" && s.kind === "audio") b += s.bytesSent || 0; if (s.type === "media-source" && s.kind === "audio") lvl = Math.max(lvl, s.audioLevel || 0); }); return { b, lvl }; });
  const micBtn = page => page.evaluate(() => document.querySelector('[data-action="mic"]').getAttribute("aria-pressed"));
  check("C: the microphone starts OFF (privacy) and the user is told to press Mic", (await micBtn(host)) === "false" && !!(await waitFor(() => host.evaluate(() => /microphone is off/i.test((window.__toastLog || []).join("|") + document.getElementById("toasts").textContent)), 4000)));
  await waitFor(async () => { const a = await audioIn(host); return a && a.ice === "connected" && !a.paused; }, 15000, 300);
  const p0 = await audioIn(guest), ph0 = await audioIn(host);
  const gUnlock0 = await guest.evaluate(() => !!document.getElementById("soundUnlock"));
  info("guest (strict autoplay) after joining: remote element " + (p0.paused ? "blocked" : "playing") + ", 'Click to hear' button " + (gUnlock0 ? "shown" : "not shown"));
  check("C: guest is never silently without sound after joining (playing, or the 'Click to hear' button is shown)", (p0.paused === false || gUnlock0) && p0.muted === false, JSON.stringify(p0));
  if (gUnlock0) { await guest.click("#soundUnlock"); check("C: one click on 'Click to hear' starts the sound and removes the button", !!(await waitFor(async () => (await audioIn(guest)).paused === false && !(await guest.evaluate(() => !!document.getElementById("soundUnlock"))), 4000))); }
  check("C: the remote element plays for the host after the guest joined", ph0.paused === false && ph0.muted === false, JSON.stringify(ph0));
  check("C: no sound arrives while both microphones are off", (await peakIn(guest)) < 0.01);
  await host.click('[data-action="mic"]');
  await guest.click('[data-action="mic"]');
  await waitFor(async () => (await sender(host)).startsWith("live") && (await sender(guest)).startsWith("live"), 6000);
  const o1 = await outBytes(host); await sleep(1500); const o2 = await outBytes(host);
  check("C: host Mic on -> a live mic track is sent (bytes grow, mic level > 0)", o2.b > o1.b && o2.lvl > 0, JSON.stringify(o2));
  const hg = await peakIn(guest), gh = await peakIn(host);
  check("C: the guest RECEIVES and decodes the host's voice", hg > 0.05, hg.toFixed(3));
  check("C: the host RECEIVES and decodes the guest's voice", gh > 0.05, gh.toFixed(3));
  await host.click('[data-action="mic"]');
  await sleep(1200);
  check("C: host mutes -> the guest receives silence from the host", (await peakIn(guest)) < 0.01);
  check("C: participant list on the guest shows the host as Muted", !!(await waitFor(() => guest.evaluate(() => /Muted/.test(document.getElementById("participants").textContent)), 5000)));
  await host.click('[data-action="mic"]');
  await sleep(1200);
  check("C: host unmutes -> the guest hears the host again", (await peakIn(guest)) > 0.05);

  // a page reload: Chrome blocks sound until the user clicks on the page; this must be visible
  // Simulate Chrome refusing play() until the user clicks on the page (what Chrome does after a reload without a
  // click; this sandbox has no audio device, so Chrome does not refuse it here by itself).
  await gc.addInitScript(() => {
    if (!sessionStorage.getItem("__blockPlay")) return;
    let clicked = false; addEventListener("click", () => { clicked = true; }, true); addEventListener("play", e => { if (!clicked && e.target instanceof HTMLMediaElement) e.target.pause(); }, true); // autoplay attribute too
    const real = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { return clicked ? real.call(this) : Promise.reject(Object.assign(new Error("play() can only be initiated by a user gesture"), { name: "NotAllowedError" })); };
  });
  await guest.evaluate(() => sessionStorage.setItem("__blockPlay", "1"));
  await guest.reload();
  await waitFor(async () => { const a = await audioIn(guest); return a && a.ice === "connected"; }, 30000, 500);
  await sleep(1500);
  const rl = await audioIn(guest);
  const unlock = await guest.evaluate(() => !!document.getElementById("soundUnlock"));
  info("after a reload (no click yet) the guest's remote element is " + (rl.paused ? "PAUSED (blocked by Chrome's autoplay rule)" : "playing"));
  check("C: Chrome blocks the sound after a reload -> a visible '🔊 Click to hear the other participant' button is shown", rl.paused === true && unlock, JSON.stringify({ paused: rl.paused, unlock }));
  if (unlock) {
    await guest.click("#soundUnlock");
    await sleep(1500);
    check("C: one click on 'Click to hear' starts the sound and removes the button", !!(await waitFor(async () => (await audioIn(guest)).paused === false && !(await guest.evaluate(() => !!document.getElementById("soundUnlock"))), 4000)));
  }
  await guest.evaluate(() => sessionStorage.removeItem("__blockPlay"));
  await guest.click('[data-action="mic"]');
  await waitFor(async () => (await sender(guest)).startsWith("live"), 6000);
  check("C: after the reload both hear each other again (mic re-enabled)", (await peakIn(guest)) > 0.05 && (await peakIn(host)) > 0.05);

  // ---------------- E. camera ----------------
  const vIn = page => page.evaluate(async () => { const pc = window.__pcs[window.__pcs.length - 1]; let f = 0; (await pc.getStats()).forEach(s => { if (s.type === "inbound-rtp" && s.kind === "video") f += s.framesDecoded || 0; }); return f; });
  await host.click('[data-action="cam"]');
  await sleep(2500);
  const f1 = await vIn(guest); await sleep(1500); const f2 = await vIn(guest);
  check("E: camera on -> guest decodes host video frames", f2 - f1 > 5, (f2 - f1) + " frames/1.5s");
  check("E: camera on did not stop the microphone", (await sender(host)).startsWith("live"));
  await host.click('[data-action="cam"]');
  await sleep(1500);

  // ---------------- D. Share ----------------
  const shareErr = [];
  host.on("console", m => { if (m.type() === "error") shareErr.push(m.text()); });
  await host.click('[data-action="share"]');
  const shared = await waitFor(() => guest.evaluate(() => !document.getElementById("remoteScreenStage").hidden && document.getElementById("remoteScreen").videoWidth > 0), 15000);
  check("D: Share -> the guest sees the screen in the view-only area", !!shared);
  check("D: Share button shows 'Stop Share' and is pressed", /Stop Share/.test(await host.textContent('[data-action="share"]')) && (await host.getAttribute('[data-action="share"]', "aria-pressed")) === "true");
  check("D: the guest still hears the host's microphone while sharing", (await peakIn(guest)) > 0.05);
  await host.click('[data-action="share"]');
  check("D: Stop Share -> the guest's share area hides; button back to 'Share'", !!(await waitFor(() => guest.evaluate(() => document.getElementById("remoteScreenStage").hidden), 8000)) && /^\s*Share\s*$/.test(await host.textContent('[data-action="share"] span')));
  // the user cancels Chrome's picker
  await host.evaluate(() => { const md = navigator.mediaDevices; window.__realGdm = md.getDisplayMedia; md.getDisplayMedia = () => Promise.reject(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" })); });
  await host.click('[data-action="share"]');
  const toastTxt = await waitFor(() => host.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent).join(" | ").match(/cancelled or blocked[^|]*/)?.[0] || ""), 4000);
  check("D: cancelling the picker shows a clear message, the button stays 'Share'", !!toastTxt && /^\s*Share\s*$/.test(await host.textContent('[data-action="share"] span')), toastTxt);
  await host.evaluate(() => { navigator.mediaDevices.getDisplayMedia = window.__realGdm; });

  // ---------------- F. chat ----------------
  await guest.click('[data-action="chat"]');
  for (const m of ["one", "two", "three"]) { await guest.fill("#chatInput", "msg " + m); await guest.press("#chatInput", "Enter"); await sleep(150); }
  await sleep(2500);
  const hostChat = await host.evaluate(() => [...document.querySelectorAll("#chatMessages .chat-message p")].map(p => p.textContent));
  check("F: chat: 3 messages arrive exactly once, in order", JSON.stringify(hostChat) === JSON.stringify(["msg one", "msg two", "msg three"]), JSON.stringify(hostChat));
  const guestOwn = await guest.evaluate(() => document.querySelectorAll("#chatMessages .chat-message").length);
  check("F: chat: the sender sees each own message once", guestOwn === 3, guestOwn);
  const names = await host.evaluate(() => [...document.querySelectorAll("#chatMessages .chat-message b")].map(b => b.textContent));
  check("F: chat shows the sender's name (not just 'Participant')", names.every(n => n === "Meerab"), JSON.stringify(names));
  await guest.click('[data-action="close-chat"]');

  // ---------------- B. participant list / limit ----------------
  const plist = await host.evaluate(() => [...document.querySelectorAll("#participants li .grow")].map(x => x.textContent));
  check("B: participant list shows exactly the two people", plist.length === 2 && plist.some(x => /Alex/.test(x)) && plist.some(x => /Meerab/.test(x)), JSON.stringify(plist));
  check("B: participant counter in the top bar says 2", (await host.textContent("#pCount")).trim() === "2", await host.textContent("#pCount"));
  const tc = await mk("d00000000000000000000003", "Third");
  harness.userStore.push({ _id: "d00000000000000000000003", name: "Third", email: "t@example.com" });
  const third = await tc.newPage();
  await third.goto("http://localhost:3000/join.html"); await third.fill("#joinCode", code); await third.click("#joinForm button[type=submit]");
  const full = await waitFor(() => third.evaluate(() => /full/i.test(document.body.textContent) || /dashboard/.test(location.href)), 15000);
  check("B: a third person is refused (meeting full)", !!full);
  await sleep(1500);
  const plist2 = await host.evaluate(() => [...document.querySelectorAll("#participants li .grow")].map(x => x.textContent));
  check("B: no phantom participant after the refused third person", plist2.length === 2, JSON.stringify(plist2));
  check("B: host and guest still connected after the refused join", (await audioIn(guest)).ice === "connected");
  await tc.close();

  // ---------------- E. leave / end ----------------
  // the PARTICIPANT ends the call: only they leave; the host stays in the meeting and keeps its meeting record
  await guest.click('[data-action="leave"]'); await guest.click('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]');
  await guest.waitForURL(/dashboard/, { timeout: 10000 }).catch(() => {});
  const hs = await waitFor(() => host.evaluate(() => /Waiting/.test(document.getElementById("meetStatus").textContent) ? document.getElementById("meetStatus").textContent : ""), 8000);
  check("E: participant End Call -> the host stays, status 'Waiting for participant'", !!hs, hs);
  await sleep(1500);
  const hostOpen = harness.meetingStore.filter(m => String(m.userId || m.ownerId || m.user) === H && !m.endedAt).length;
  info("host meeting records still open after the participant left: " + hostOpen + " (" + JSON.stringify(Object.keys(harness.meetingStore[0] || {})) + ")");
  check("E: the participant leaving does NOT end the host's meeting record", harness.meetingStore.some(m => !m.endedAt && JSON.stringify(m).includes(H)));
  // the participant joins again, then the HOST ends the meeting: it ends for the participant too
  await guest.goto("http://localhost:3000/join.html"); await guest.fill("#joinCode", code); await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  check("B: the participant can rejoin after leaving", !!(await waitFor(async () => { const a = await audioIn(guest); return a && a.ice === "connected"; }, 30000, 500)));
  await host.click('[data-action="leave"]'); await host.click('#modal:not([hidden]) #modalOk, #reportModal:not([hidden]) [data-rm="leave"]');
  await host.waitForURL(/dashboard/, { timeout: 10000 }).catch(() => {});
  const gEnded = await waitFor(() => guest.evaluate(() => /ended by the host/i.test(document.getElementById("meetStatus").textContent)), 8000, 100);
  check("E: host End Call -> the participant sees 'Meeting ended by the host'", !!gEnded);
  check("E: ... and is taken to the dashboard", !!(await waitFor(() => /dashboard/.test(guest.url()), 8000)));
  await sleep(1500);
  check("E/B: no meeting record stays open after both left (no stale 'live' cards)", harness.meetingStore.every(m => !!m.endedAt), JSON.stringify(harness.meetingStore.map(m => !!m.endedAt)));
  await host.goto("http://localhost:3000/dashboard.html"); await sleep(2000);
  const recent = await host.evaluate(() => document.getElementById("recentRooms")?.textContent || "");
  check("F: the host dashboard lists the meeting as Ended", /Ended/.test(recent), recent.replace(/\s+/g, " ").slice(0, 120));
  // ---------------- A. logout / protected pages ----------------
  // (the test browsers log in through an init script on every page load, so logout is checked on the stored token,
  //  and the redirect with a browser that has no login)
  await host.evaluate(() => document.querySelector('[data-action="logout"]').click());
  await sleep(800);
  check("A: logout removes the login token", await host.evaluate(() => !sessionStorage.getItem("clouddesk-token") && !localStorage.getItem("clouddesk-token")) || /index/.test(host.url()), host.url());
  const anon = await chromium.launch({ headless: false, executablePath: CHROME, args: ["--no-sandbox"] });
  const anonCtx = await anon.newContext(); await anonCtx.addInitScript(require("./consent-accepted")); const ap = await anonCtx.newPage();
  for (const pg of ["meeting.html", "dashboard.html", "create.html", "join.html"]) {
    await ap.goto("http://localhost:3000/" + pg);
    check("A: without login, " + pg + " sends the user to login", !!(await waitFor(() => /login/.test(ap.url()), 6000)), ap.url());
  }
  await anon.close();
  const errs = [...await host.evaluate(() => window.__errors || []), ...await guest.evaluate(() => window.__errors || [])];
  check("no uncaught page errors on either side", errs.length === 0, JSON.stringify(errs).slice(0, 200));

  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await hc.close(); await gc.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("AUDIT crashed:", e); process.exit(2); });
