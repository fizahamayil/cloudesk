// Two real browsers on a real meeting with a real WebRTC connection. The host's desktop app is replaced by a small
// stand-in that records input and captures a test picture; its session logic is the app's real HostSession.
process.env.PORT = "3000";
const path = require("path");
const { chromium } = require(path.join(__dirname, "node_modules/playwright-core"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const harness = require(path.join(__dirname, "harness.js"));
const { HostSession } = require("../desktop/src/host-session");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 150) { const end = Date.now() + timeout; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); } return null; }
// --force-device-scale-factor=1: with Windows display scaling (e.g. 150 %) Chrome scales synthetic wheel deltas, so the
// exact "scroll arrives as 120" check would depend on the test computer
const args = ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--force-device-scale-factor=1"];
const BASE = "http://localhost:3000";
const fakeApp = () => {
  window.__inputs = []; window.__prep = []; window.__denyNext = false;
  window.CloudDeskDesktop = {
    isApp: true, platform: "win32",
    prepareHost: async d => { window.__prep.push(d); if (window.__denyNext) { window.__denyNext = false; return { ok: false, denied: true }; } return { ok: true, sourceId: "screen:1:0", maxWidth: 1280, maxHeight: 720 }; },
    cancelPrepare: async () => {},
    startHost: d => window.__startHost(d),
    stopHost: d => window.__stopHost(d),
    setPaused: async p => { window.__onHost({ type: "paused", paused: p }); return true; },
    input: m => window.__inputs.push({ ...m, at: Date.now() }),
    onHostEvent: f => { window.__onHost = f; }
  };
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = c => {
    if (c.video && c.video.mandatory && c.video.mandatory.chromeMediaSource === "desktop") {
      window.__captureAsked = c.video.mandatory;
      const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 720; const g = cv.getContext("2d"); let n = 0;
      setInterval(() => { g.fillStyle = `hsl(${n++ % 360} 70% 50%)`; g.fillRect(0, 0, 1280, 720); }, 33);
      return Promise.resolve(cv.captureStream(30));
    }
    return real(c);
  };
};

(async () => {
  const H = "e00000000000000000000001", G = "e00000000000000000000002";
  harness.userStore.push({ _id: H, name: "Alex", email: "alex@example.com" }, { _id: G, name: "Jamie", email: "jamie@example.com" });
  const mk = async (id, name, app) => {
    const ctx = await chromium.launchPersistentContext(require("os").tmpdir() + "/cd-desk-" + id + Date.now(), { headless: false, executablePath: CHROME, viewport: { width: 1280, height: 800 }, args });
    const t = jwt.sign({ id }, "test-secret");
    await ctx.addInitScript(([t, n]) => { try { sessionStorage.setItem("clouddesk-token", t); sessionStorage.setItem("clouddesk-user", n); } catch {} }, [t, name]);
    await ctx.addInitScript(() => { window.__errs = []; addEventListener("error", e => window.__errs.push(e.message)); addEventListener("unhandledrejection", e => window.__errs.push(String(e.reason && e.reason.message || e.reason))); });
    if (app) await ctx.addInitScript(fakeApp);
    return ctx;
  };
  const hc = await mk(H, "Alex", true), gc = await mk(G, "Jamie", false);
  const host = await hc.newPage(), guest = await gc.newPage();
  let hs = null, hsEnded = "";
  await host.exposeFunction("__startHost", async d => {
    hs = new HostSession({ server: BASE, sid: d.sid, token: d.token, fetchImpl: fetch, onEnded: r => { hsEnded = r; } });
    return hs.activate();
  });
  await host.exposeFunction("__stopHost", async () => { if (hs) hs.finish("stopped", false); });

  await host.goto(BASE + "/create.html");
  await sleep(1200);
  check("app: the Chrome-extension gate does not block creating a meeting", await host.evaluate(() => !document.getElementById("createSubmit").disabled && document.getElementById("extGate").hidden));
  await host.fill("#meetingName", "Desktop Test");
  await host.click("#createSubmit");
  await host.waitForURL(/meeting\.html/, { timeout: 15000 });
  const code = await host.evaluate(() => sessionStorage.getItem("clouddesk-room-code"));
  await guest.goto(BASE + "/join.html");
  await guest.fill("#joinCode", code);
  await guest.click("#joinForm button[type=submit]");
  await guest.waitForURL(/meeting\.html/, { timeout: 15000 });
  await waitFor(() => guest.evaluate(() => /Connected/.test(document.getElementById("meetStatus").textContent)), 30000);
  // both sides: the host's own connection can report "Connected" a moment after the guest's, and a request sent before
  // that is refused by the page ("Meeting connection is not ready yet")
  await waitFor(() => host.evaluate(() => /Connected/.test(document.getElementById("meetStatus").textContent)), 30000);
  await sleep(1200);

  const buttons = await guest.evaluate(() => ({ c: document.querySelector('[data-action="request-access"]').textContent.trim(), d: document.querySelector('[data-action="request-desktop"]').textContent.trim() }));
  check("the requester can choose: Chrome Access or Desktop Access", buttons.c === "Request Chrome Access" && buttons.d === "Request Desktop Access", JSON.stringify(buttons));

  // ---- a host in an ordinary browser: Desktop Access is accepted in the CloudDesk app ("Accept in the CloudDesk app"
  //      hands the meeting over to the app, see e2e-app-handoff.js); Chrome itself never shares the desktop
  await host.click('[data-action="request-desktop"]');
  await waitFor(() => guest.evaluate(() => !document.getElementById("accessCard").hidden));
  const card0 = await guest.evaluate(() => ({ title: document.getElementById("accessTitle").textContent, ok: !document.querySelector('#accessCard [data-action="accept"]').disabled && document.querySelector('#accessCard [data-action="accept"]').textContent === "Accept in the CloudDesk app", msg: document.getElementById("accessStatus").textContent, net: document.getElementById("accessNetNote").hidden }));
  check("a host in Chrome: Desktop request shown, 'Accept in the CloudDesk app' offered, says why", card0.title === "Desktop Access Request" && card0.ok && /desktop app/i.test(card0.msg) && card0.net, JSON.stringify(card0));
  await guest.click('#accessCard [data-action="reject"]');
  check("Reject works and tells the requester", !!(await waitFor(() => host.evaluate(() => /Rejected/.test(document.getElementById("rbRequestStatus").textContent)))));
  await sleep(3200);

  // ---- owner presses Deny in the app's own window
  await guest.click('[data-action="request-desktop"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden));
  if (process.env.SHOTS) await host.screenshot({ path: process.env.SHOTS + "/card.png" });
  const card1 = await host.evaluate(() => ({ title: document.getElementById("accessTitle").textContent, asks: document.getElementById("accessAsks").textContent, who: document.getElementById("accessWho").textContent, ok: document.querySelector('#accessCard [data-action="accept"]').disabled, chromeTextHidden: document.getElementById("accessNetNote").hidden }));
  check("host in the app: card names who asks and for the whole desktop", /Desktop Access/.test(card1.title) && /entire desktop/.test(card1.asks) && /Jamie/.test(card1.who) && card1.ok === false && card1.chromeTextHidden, JSON.stringify(card1));
  await host.evaluate(() => { window.__denyNext = true; });
  await host.click('#accessCard [data-action="accept"]');
  check("Deny in the app's own window rejects the request", !!(await waitFor(() => guest.evaluate(() => /Rejected/.test(document.getElementById("rbRequestStatus").textContent)))));
  check("nothing was captured after Deny", await host.evaluate(() => !window.__captureAsked));
  await sleep(3200);

  // ---- full session
  await guest.click('[data-action="request-desktop"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden));
  await host.click('#accessCard [data-action="accept"]');
  const opened = await waitFor(() => guest.evaluate(() => window.__clouddeskAccess.state().desktopControlling), 15000);
  check("Accept -> the controller's Desktop Access view opens", !!opened);
  const hostOn = await waitFor(() => host.evaluate(() => window.__clouddeskAccess.state().desktopHosting && !document.getElementById("rdHostBar").hidden));
  check("the host sees the LIVE bar", !!hostOn);
  check("the app's window was asked first, with the requester's name", (await host.evaluate(() => window.__prep.at(-1).requesterName)) === "Jamie");
  const ready = await waitFor(() => guest.evaluate(() => window.__clouddeskAccess.state().desktopReady), 20000);
  check("the controller receives the live desktop picture", !!ready);
  const pic = await guest.evaluate(() => { const v = document.getElementById("rdVideo"); return { w: v.videoWidth, h: v.videoHeight, paused: v.paused }; });
  check("picture has the screen's size and plays", pic.w > 0 && pic.h > 0 && !pic.paused, JSON.stringify(pic));
  if (process.env.SHOTS) { await guest.screenshot({ path: process.env.SHOTS + "/viewer.png" }); await host.screenshot({ path: process.env.SHOTS + "/host.png" }); }
  const t1 = await guest.evaluate(() => document.getElementById("rdVideo").currentTime); await sleep(800); const t2 = await guest.evaluate(() => document.getElementById("rdVideo").currentTime);
  check("picture keeps moving", t2 > t1, t1 + " -> " + t2);
  await waitFor(() => host.evaluate(() => { const pc = true; return pc; }));
  const box = await guest.evaluate(() => { const r = document.getElementById("rdVideo").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  // 2.1.1: the controller's own pointer is shown over the picture by default ("My pointer", like Chrome Remote
  // Desktop: no waiting for the video round trip); "My pointer" off gives the 2.0 single-cursor view.
  check("My pointer (default): the controller's own pointer is shown over the picture", (await guest.evaluate(() => getComputedStyle(document.getElementById("rdVideo")).cursor)) === "default");
  await guest.evaluate(() => document.querySelector('[data-action="rd-pointer"]').click());
  check("My pointer off: one cursor, the controller's own pointer is hidden over the picture", (await guest.evaluate(() => getComputedStyle(document.getElementById("rdVideo")).cursor)) === "none");
  await guest.evaluate(() => document.querySelector('[data-action="rd-pointer"]').click());
  check("one cursor: no extra cursor element exists in either page", !(await guest.evaluate(() => !!document.querySelector('[class*="cursor"],[id*="cursor"]'))) && !(await host.evaluate(() => !!document.querySelector('[class*="cursor"],[id*="cursor"]'))));
  const inp = () => host.evaluate(() => window.__inputs.map(({ k, x, y, b, c, dx, dy, keys, text, q }) => ({ k, x, y, b, c, dx, dy, keys, text, q })));
  const clear = () => host.evaluate(() => { window.__inputs = []; });
  const video = await guest.evaluate(() => { const v = document.getElementById("rdVideo"); return { vw: v.videoWidth, vh: v.videoHeight }; });
  const scale = Math.min(box.w / video.vw, box.h / video.vh), cw = video.vw * scale, ch = video.vh * scale, ox = box.x + (box.w - cw) / 2, oy = box.y + (box.h - ch) / 2;
  await guest.mouse.move(ox + cw / 2, oy + ch / 2);
  let got = await waitFor(async () => (await inp()).find(m => m.k === "m"));
  check("mouse move reaches the host's app at the right spot (centre)", got && Math.abs(got.x - 0.5) < 0.01 && Math.abs(got.y - 0.5) < 0.01, JSON.stringify(got));
  await clear();
  await guest.mouse.move(ox + cw * 0.25, oy + ch * 0.75);
  got = await waitFor(async () => (await inp()).find(m => m.k === "m"));
  check("letterbox bars are ignored in the position", got && Math.abs(got.x - 0.25) < 0.01 && Math.abs(got.y - 0.75) < 0.01, JSON.stringify(got));
  await clear();
  await guest.mouse.down(); await guest.mouse.move(ox + cw * 0.4, oy + ch * 0.4, { steps: 5 }); await guest.mouse.up();
  await waitFor(async () => (await inp()).some(m => m.k === "u"));
  let list = await inp();
  const dn = list.findIndex(m => m.k === "d"), upI = list.findIndex(m => m.k === "u");
  check("click and drag: press, moves, release in order", dn >= 0 && upI > dn && list.slice(dn, upI).some(m => m.k === "m") && list[dn].b === 0, list.map(m => m.k).join(""));
  await clear();
  await guest.click("#rdVideo", { button: "right", position: { x: box.w / 2, y: box.h / 2 } });
  got = await waitFor(async () => (await inp()).find(m => m.k === "d"));
  check("right click", got && got.b === 2, JSON.stringify(got));
  await clear();
  await guest.mouse.wheel(0, 120);
  got = await waitFor(async () => (await inp()).find(m => m.k === "w"));
  check("scroll", got && got.dy === 120, JSON.stringify(got));
  await clear();
  await guest.keyboard.press("a");
  await guest.keyboard.down("Control"); await guest.keyboard.press("c"); await guest.keyboard.up("Control");
  await waitFor(async () => (await inp()).filter(m => m.k === "ku").length >= 3);
  list = await inp();
  check("keyboard: physical key codes, down then up, Ctrl+C", JSON.stringify(list.filter(m => m.k === "kd" || m.k === "ku").map(m => m.k + ":" + m.c)) === JSON.stringify(["kd:KeyA", "ku:KeyA", "kd:ControlLeft", "kd:KeyC", "ku:KeyC", "ku:ControlLeft"]), list.map(m => m.c).join());
  await clear();
  await guest.fill("#rdText", "héllo"); await guest.press("#rdText", "Enter");
  got = await waitFor(async () => (await inp()).find(m => m.k === "t"));
  check("Send text (phones, tablets)", got && got.text === "héllo", JSON.stringify(got));
  await clear();
  await guest.click('[data-action="rd-alttab"]');
  got = await waitFor(async () => (await inp()).find(m => m.k === "c"));
  check("Alt+Tab button", got && got.keys.join() === "AltLeft,Tab", JSON.stringify(got));

  // speed: real time from the browser event to the host's app, over the real WebRTC channel
  await clear();
  const latency = await guest.evaluate(async () => {
    const v = document.getElementById("rdVideo"); const r = v.getBoundingClientRect(); const out = [];
    for (let i = 0; i < 120; i++) { out.push(Date.now()); v.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + 100 + i * 3, clientY: r.top + 100 + i, bubbles: true })); await new Promise(res => setTimeout(res, 16)); }
    return out;
  });
  await sleep(500);
  const arrived = await host.evaluate(() => window.__inputs.filter(m => m.k === "m").map(m => m.at));
  const lat = arrived.slice(0, latency.length).map((t, i) => t - latency[i]).sort((a, b) => a - b);
  check("smooth: 120 fast moves all arrive, none delayed behind the others", arrived.length >= 118, arrived.length + "/120");
  check("fast: median delay of a mouse move under 30 ms on this link", lat[lat.length >> 1] < 30, "median " + lat[lat.length >> 1] + " ms, worst " + lat[lat.length - 1] + " ms");
  const qs = (await inp()).filter(m => m.k === "m").map(m => m.q);
  check("the host never applies an older move after a newer one", qs.every((q, i) => !i || q > qs[i - 1]));

  // ---- one session at a time
  const dis = await guest.evaluate(() => [document.querySelector('[data-action="request-access"]').disabled, document.querySelector('[data-action="request-desktop"]').disabled]);
  check("while active, both request buttons are off for the controller", dis[0] && dis[1], dis.join());
  const dis2 = await host.evaluate(() => [document.querySelector('[data-action="request-access"]').disabled, document.querySelector('[data-action="request-desktop"]').disabled]);
  check("while active, both request buttons are off for the host", dis2[0] && dis2[1], dis2.join());

  // ---- pause
  await clear();
  await host.click('[data-action="rd-pause"]');
  check("Take back control: the controller is told", !!(await waitFor(() => guest.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "paused"))));
  await guest.keyboard.press("b");
  await sleep(500);
  check("paused: no input reaches the app", (await inp()).length === 0, JSON.stringify(await inp()));
  await host.click('[data-action="rd-pause"]');
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteDesktopCard").dataset.state === "ready"));
  await guest.focus("#rdVideo");
  await guest.keyboard.press("n");
  check("Give control back: input works again", !!(await waitFor(async () => (await inp()).some(m => m.c === "KeyN"))));

  // ---- revoke
  await sleep(3200);
  check("the app's server checks kept the session running", hs.active && !hsEnded, hsEnded);
  await host.click('[data-action="rd-stop"]');
  check("Revoke: the controller's view ends", !!(await waitFor(() => guest.evaluate(() => !window.__clouddeskAccess.state().desktopControlling))));
  check("Revoke: the host's bar goes away", await waitFor(() => host.evaluate(() => document.getElementById("rdHostBar").hidden && !window.__clouddeskAccess.state().desktopHosting)));
  await waitFor(() => guest.evaluate(() => document.getElementById("remoteDesktopCard").hidden), 5000);
  const sender = await host.evaluate(() => true);
  await clear();
  check("the buttons are available again", await waitFor(() => guest.evaluate(() => !document.querySelector('[data-action="request-desktop"]').disabled)));

  // ---- the controller ends it, and the meeting carries on
  await sleep(3200);
  await guest.click('[data-action="request-desktop"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden));
  await host.click('#accessCard [data-action="accept"]');
  await waitFor(() => guest.evaluate(() => window.__clouddeskAccess.state().desktopReady), 20000);
  await guest.click('[data-action="rd-end"]');
  check("the controller's End Access ends it on the host too", !!(await waitFor(() => host.evaluate(() => !window.__clouddeskAccess.state().desktopHosting))));
  await sleep(700);
  check("the meeting stays connected afterwards", await guest.evaluate(() => /Connected/.test(document.getElementById("meetStatus").textContent)));

  // ---- leaving the meeting ends a session
  await sleep(3200);
  await guest.click('[data-action="request-desktop"]');
  await waitFor(() => host.evaluate(() => !document.getElementById("accessCard").hidden));
  await host.click('#accessCard [data-action="accept"]');
  await waitFor(() => host.evaluate(() => window.__clouddeskAccess.state().desktopHosting), 15000);
  await guest.reload();
  check("the controller reloads: control ends on the host and needs a new approval", !!(await waitFor(() => host.evaluate(() => !window.__clouddeskAccess.state().desktopHosting), 30000)));

  const errs = [...await host.evaluate(() => window.__errs), ...await guest.evaluate(() => window.__errs)];
  check("no script errors on either page", errs.length === 0, errs.join(" | "));
  await hc.close(); await gc.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
