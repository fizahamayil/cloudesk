// Real background and sleeping tabs, WITHOUT Playwright (Playwright makes every tab look visible and crashes Chrome
// when a tab it drives is discarded). Chrome is started with a debugging pipe; the test talks only to the extension's
// service worker and to the CloudDesk page, never to the shared tab, so the shared tab really is hidden.
//   - the shared tab is a BACKGROUND tab (document.visibilityState = "hidden"): pictures still arrive, clicks work
//   - the shared tab is ASLEEP (discarded by Chrome, like Memory Saver on Windows): it is woken without being
//     activated, then streamed
//   - no window or tab is created, the CloudDesk page stays the active tab
// Sessions are started exactly like the meeting page does it: with a server-signed approval (access-helper.js).
process.env.PORT = "3000";
process.env.ACCESS_REQUEST_GAP_SECONDS = "0.2";
const path = require("path");
const makeMeeting = require(require("path").join(__dirname, "access-helper.js"));
const { spawn } = require("child_process");
const harness = require(path.join(__dirname, "harness.js"));
const http = require("http");
const sites = require(path.join(__dirname, "site.js"));
const EXT = path.resolve(__dirname, "..", "extension");
const CHROME = process.env.CHROME_PATH; if (!CHROME) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary.");
const results = [];
const check = (name, ok, extra = "") => { results.push([ok ? "PASS" : "FAIL", name]); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, step = 200) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}
void harness;

// a page that reports its visibility and clicks in its TITLE (readable through chrome.tabs without touching the page)
const BG = `<!doctype html><title>BG</title><style>body{margin:0}#b{position:absolute;left:0;top:0;width:100%;height:100%;font-size:40px}</style>
<button id="b">click</button><script>let c=0;const u=()=>document.title='BG '+document.visibilityState+' c'+c;
document.getElementById('b').addEventListener('click',()=>{c++;u();if(!window.anim)window.anim=setInterval(()=>{document.body.style.background='hsl('+(Date.now()/4%360)+',70%,60%)'},60)});document.addEventListener('visibilitychange',u);u();</script>`;

(async () => {
  const site = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(BG); }).listen(4010, "127.0.0.1");
  const port = 9400 + Math.floor(Math.random() * 400);
  const prof = require("os").tmpdir() + "/clouddesk-bg-" + Date.now();
  const chrome = spawn(CHROME, [`--remote-debugging-port=${port}`, "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain", "--disable-dev-shm-usage", "--window-size=1200,850",
    "--user-data-dir=" + prof, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, sites.HOST_RULES, "about:blank"], { stdio: "ignore" });
  let ver; for (let i = 0; i < 80 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); } }
  // Chrome's first window must be up before the extension is driven (otherwise window calls can wait forever)
  await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some(t => t.type === "page"), 20000, 250);
  await sleep(1000);
  const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => {
    const i = ++id;
    const timer = setTimeout(() => { pend.delete(i); j(new Error("no answer to " + method + " " + String(params.expression || "").slice(0, 80))); }, 40000);
    pend.set(i, m => { clearTimeout(timer); r(m); });
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  const evalIn = async (sessionId, fnSrc) => {
    const r = await send("Runtime.evaluate", { expression: "(" + fnSrc + ")()", awaitPromise: true, returnByValue: true }, sessionId);
    if (r.result && r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : "eval error");
    return r.result ? r.result.result.value : undefined;
  };
  let swT; for (let i = 0; i < 60 && !swT; i++) { const t = (await send("Target.getTargets")).result.targetInfos; swT = t.find(x => x.type === "service_worker" && x.url.includes("omakekhcanddbmndagcibjkgpialjihc")); if (!swT) await sleep(250); }
  const SW = (await send("Target.attachToTarget", { targetId: swT.targetId, flatten: true })).result.sessionId;
  const sw = src => evalIn(SW, src);

  // the shared website first, then the CloudDesk page in front of it (same window): the website is now hidden
  // wait for Chrome's first normal window (on a fresh profile it can take a moment), then use it explicitly
  let win = await waitFor(() => sw(`async () => { const w = await chrome.windows.getAll({ windowTypes: ["normal"] }); return w.length ? w[0].id : 0; }`), 8000, 300);
  if (!win) win = await sw(`async () => (await chrome.windows.create({ url: "about:blank", width: 1200, height: 850 })).id`);   // test setup only (some Chromium builds start without a window here)
  const target = await sw(`async () => (await chrome.tabs.create({ windowId: ${win}, url: "http://alpha.test:4010/bg.html", active: true })).id`);
  await sleep(1200);
  const hostTabId = await sw(`async () => (await chrome.tabs.create({ windowId: ${win}, url: "http://localhost:3000/extension-install.html", active: true })).id`);
  await sleep(1500);
  let hostT; for (let i = 0; i < 40 && !hostT; i++) { const t = (await send("Target.getTargets")).result.targetInfos; hostT = t.find(x => x.type === "page" && x.url.includes("localhost:3000/extension-install")); if (!hostT) await sleep(250); }
  const HOST = (await send("Target.attachToTarget", { targetId: hostT.targetId, flatten: true })).result.sessionId;
  const page = src => evalIn(HOST, src);
  await waitFor(() => page(`() => !!document.documentElement.getAttribute("data-clouddesk-extension")`), 8000);
  const title = () => sw(`async () => (await chrome.tabs.get(${target})).title`);
  check("the shared website is a real background tab (hidden)", /BG hidden/.test(await title()), await title());

  await page(`() => { window.__frames = 0; window.__last = null; CloudDeskExtension.onPush(d => { if (d.type === "frame") { window.__frames++; window.__last = d; } }); return 1; }`);
  const winsBefore = await sw(`async () => (await chrome.windows.getAll()).length`);
  const tabsBefore = await sw(`async () => (await chrome.tabs.query({})).length`);
  const meeting = await makeMeeting("http://127.0.0.1:3000", harness);
  const start = async () => { const g = await meeting.grant(); return page(`() => CloudDeskExtension.call("startSession", ${JSON.stringify({ grant: g.grant, token: g.token })}, 35000).then(r => r, e => ({ error: e.message }))`); };
  const s1 = await start();
  check("a hidden background tab of the owner's window is controlled (session live, real picture)", s1 && s1.active === true && s1.state === "live" && s1.tabId === target && (await page(`() => window.__frames`)) > 0, s1.error || JSON.stringify(s1).slice(0, 120));
  console.info("INFO  while it is being streamed, Chrome reports the shared tab as " + (await title()).split(" ")[1] + " (screen capture counts as visible, like normal tab sharing)");
  await page(`() => CloudDeskExtension.call("input", { sessionId: ${JSON.stringify(s1.sessionId)}, events: [{ k: "mouse", type: "down", x: 0.5, y: 0.5, button: "left", mods: 0 }, { k: "mouse", type: "up", x: 0.5, y: 0.5, button: "left", mods: 0 }] }, 5000)`);
  const clicked = await waitFor(async () => /c1$/.test(await title()), 4000);
  check("a click reaches the background tab", !!clicked, await title());
  await sleep(500);
  const f0 = await page(`() => window.__frames`);
  await sleep(2500);
  const f1 = await page(`() => window.__frames`);
  check("an animating background tab keeps streaming (not frozen)", f1 - f0 >= 8, (f1 - f0) + " pictures in 2.5 s");
  const activeNow = await sw(`async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id`);
  check("the CloudDesk page stays the active tab; the shared tab is not brought to front", activeNow === hostTabId);
  check("no window or tab was created", winsBefore === await sw(`async () => (await chrome.windows.getAll()).length`) && tabsBefore === await sw(`async () => (await chrome.tabs.query({})).length`));
  await page(`() => CloudDeskExtension.call("stop", { sessionId: ${JSON.stringify(s1.sessionId)} }, 5000)`);
  await sleep(600);

  // sleeping tab (what Memory Saver does to tabs that were not used for a while)
  const slept = await sw(`async () => { const t = await chrome.tabs.discard(${target}); return { id: t.id, discarded: t.discarded }; }`);
  const sleepingId = slept.id;
  check("the target tab is now asleep (discarded)", slept.discarded === true);
  await page(`() => { window.__frames = 0; return 1; }`);
  const t2 = Date.now();
  const s2 = await start();
  const woke = await sw(`async () => { const t = await chrome.tabs.get(${sleepingId}); return { discarded: t.discarded, active: t.active, status: t.status }; }`);
  console.info("INFO  start of the sleeping tab took " + (Date.now() - t2) + " ms");
  check("a sleeping tab is woken WITHOUT activating it, then streamed", s2 && s2.active === true && s2.state === "live" && s2.tabId === sleepingId && woke.discarded === false && woke.active === false && (await page(`() => window.__frames`)) > 0, s2.error || JSON.stringify(woke));
  await page(`() => CloudDeskExtension.call("input", { sessionId: ${JSON.stringify(s2.sessionId)}, events: [{ k: "mouse", type: "down", x: 0.5, y: 0.5, button: "left", mods: 0 }, { k: "mouse", type: "up", x: 0.5, y: 0.5, button: "left", mods: 0 }] }, 5000)`);
  check("a click reaches the woken tab", !!(await waitFor(async () => /c1$/.test(await title()), 4000)), await title());
  await sleep(4000);
  const still = await page(`() => CloudDeskExtension.call("ping", {}, 3000)`);
  check("the session stays live (no 'Detached while handling command' after waking)", still.active === true && still.state === "live");
  await page(`() => CloudDeskExtension.call("stop", { sessionId: ${JSON.stringify(s2.sessionId)} }, 5000)`);

  meeting.stop();
  const failed = results.filter(r => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  try { ws.close(); } catch {}
  chrome.kill("SIGKILL"); site.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("BACKGROUND E2E crashed:", e); process.exit(2); });
