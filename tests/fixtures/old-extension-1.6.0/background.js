/*
 * CloudDesk Browser Control - background service worker (Manifest V3), version 1.6.0
 *
 * What it does:
 *  - Discovers the host's normal Chrome tabs that may be shared and keeps the CloudDesk meeting page informed while
 *    an access request is open ("watchTabs": event driven, no page content is read, only title + origin).
 *  - Attaches (chrome.debugger / Chrome DevTools Protocol) to the ONE existing tab the host approved.
 *  - Streams that tab's picture back to the CloudDesk meeting page (Page.startScreencast + screenshot fallback for
 *    background tabs), with adjustable quality so slow connections stay responsive.
 *  - Sends mouse, keyboard, scroll and navigation input to that tab only.
 *  - Recovers from navigations, renderer swaps, tab replacement and short detaches (bounded attempts).
 *  - Tabs that the approved tab itself opens (links, window.open) join the session; nothing else does.
 *
 * What it never does:
 *  - It never creates a window. It opens a tab only when the host presses "Open" in the access card, and never
 *    activates a tab (the host's view is not changed).
 *  - No desktop, window, File Explorer or other-application input. Input is delivered to a tab's renderer only.
 *  - No capture of the whole screen. Incognito / private tabs are never listed or controlled.
 *  - No commands from any page except the CloudDesk websites allowed in config.js.
 */
importScripts("config.js");

const VERSION = chrome.runtime.getManifest().version;
const MAX_SESSION_MS = 2 * 60 * 60 * 1000;   // hard limit for one browser-control session
const BEAT_TIMEOUT_MS = 20000;                // the host page must heartbeat within this window
const MAX_EVENTS_PER_BATCH = 60;
const DEBUGGER_VERSION = "1.3";
const LOAD_WAIT_MS = 10000;                   // how long a loading tab is waited for before the probe decides
const START_DEADLINE_MS = 25000;              // the whole start (wake, attach, stream, first picture) must finish in this time
const ATTACH_ATTEMPTS = 4;
const MAX_SESSION_TABS = 12;
const WATCH_TTL_MS = 30000;                   // a tab watcher must renew within this time (the page renews every 10 s)
const RECOVERY_WINDOW_MS = 60000;
const MAX_RECOVERIES = 4;                     // per RECOVERY_WINDOW_MS; more means the tab is not usable -> stop clearly

// Stream quality levels. The meeting page picks one from what the participant's connection can carry.
const LEVELS = [
  { quality: 75, max: 1920, fps: 30 },
  { quality: 62, max: 1600, fps: 24 },
  { quality: 50, max: 1280, fps: 15 },
  { quality: 40, max: 1024, fps: 10 }
];
const START_LEVEL = 1;

let session = null;     // see newSession()
let starting = false;   // true while startSession runs
const watchers = new Map();   // hostTabId -> { hostUrl, until }

/* ------------------------------------------------------------------ helpers */

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log("[CloudDesk]", ...a);         // no URLs, titles or page content are logged

const clamp01 = n => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0;
};
const clampDelta = n => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(-5000, Math.min(5000, v)) : 0;
};
const MOD_MASK = m => (Number(m) || 0) & 15;            // CDP modifiers: Alt=1 Ctrl=2 Meta=4 Shift=8 (same bits the page sends)
const BUTTON_BIT = { left: 1, right: 2, middle: 4 };

function isWebUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// The address a tab shows or is about to show. A tab whose navigation has not committed yet still reports its OLD
// url (often chrome://newtab) and the new one in pendingUrl; without this such a tab was missing from the list.
function tabUrl(t) {
  if (t.url && isWebUrl(t.url)) return t.url;
  if (t.pendingUrl && isWebUrl(t.pendingUrl)) return t.pendingUrl;
  return t.url || t.pendingUrl || "";
}

// A tab that shows the CloudDesk site itself (same origin as the host's meeting page, or the same local port under
// localhost / 127.0.0.1). Those are never offered or controlled. Other local sites, such as a project on another
// port, stay controllable like any other website.
function isCloudDeskTab(url, hostUrl) {
  try {
    const u = new URL(url), h = new URL(hostUrl);
    if (u.origin === h.origin) return true;
    const local = x => x.hostname === "localhost" || x.hostname === "127.0.0.1";
    return local(u) && local(h) && u.port === h.port;
  } catch {
    return false;
  }
}

// The single rule for "may this tab be shared?". Used when listing AND again when the host accepts.
function eligibleTab(t, hostUrl) {
  if (!t || t.incognito) return false;                   // private windows are never shared
  const url = tabUrl(t);
  return isWebUrl(url) && !isCloudDeskTab(url, hostUrl);
}

function describeTab(t, hostWindowId) {
  let origin = "", host = "";
  try { const u = new URL(tabUrl(t)); origin = u.origin; host = u.hostname; } catch {}
  return {
    id: t.id,
    windowId: t.windowId,
    title: String(t.title || host || "Untitled tab").slice(0, 120),
    origin: origin.slice(0, 200),                         // origin only: paths and query strings may hold tokens
    host: host.slice(0, 200),
    active: !!t.active,                                   // the visible tab of its window
    sameWindow: t.windowId === hostWindowId,
    lastAccessed: Number(t.lastAccessed) || 0,
    loading: t.status === "loading",
    asleep: !!t.discarded || t.status === "unloaded"
  };
}

function chromeCall(fn) {                                // promisify chrome callback APIs
  return new Promise((resolve, reject) => {
    fn((...results) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(results.length > 1 ? results : results[0]);
    });
  });
}
const getTab = tabId => chromeCall(cb => chrome.tabs.get(tabId, cb)).catch(() => null);

function cdpTo(tabId, method, params = {}) {
  return chromeCall(cb => chrome.debugger.sendCommand({ tabId }, method, params, cb));
}

function detachQuietly(tabId) {
  chrome.debugger.detach({ tabId }, () => void chrome.runtime.lastError);
}

// Sorts a Chrome / CDP error into what can be done about it. The messages come from Chrome itself.
//   navigating: the page is between two documents (e.g. "Not attached to an active page" while a navigation has not
//               committed yet). Waiting for the new page and trying again helps.
//   detached:   the debugger link is gone. Attaching again helps (if the tab still exists).
//   fatal:      retrying cannot help (tab closed, page type Chrome does not allow).
function classify(err) {
  const m = String(err && err.message || err || "");
  if (/No tab with id|cannot be shared|Cannot access|not allowed|chrome:\/\/|chrome-extension:\/\/|Cannot attach to this target|was closed/i.test(m)) return "fatal";
  if (/Debugger is not attached|Detached while handling|Target closed|No target with given id|Session with given id not found|not attached to the tab/i.test(m)) return "detached";
  return "navigating";   // "Not attached to an active page", "Cannot find context", "Execution context was destroyed", timeouts, ...
}

function status() {
  if (!session) return { version: VERSION, existingTab: true, attachMode: "existing-tab", tabWatch: true, active: false };
  return {
    version: VERSION,
    existingTab: true,
    attachMode: "existing-tab",
    tabWatch: true,
    active: true,
    state: session.state,
    sessionId: session.id,
    tabId: session.tabId,
    tabTitle: session.tabTitle,
    controllerName: session.controllerName,
    startedAt: session.startedAt,
    level: session.level
  };
}

function requireSession(payload, sender) {
  if (!session || payload.sessionId !== session.id || !sender.tab || sender.tab.id !== session.hostTabId) {
    throw new Error("Browser control is not active for this CloudDesk page.");
  }
  session.lastBeat = Date.now();
  return session;
}

function pushTo(tabId, msg) {
  chrome.tabs.sendMessage(tabId, { __cd: "push", ...msg }, () => void chrome.runtime.lastError);
}
function pushToHost(s, msg) { pushTo(s.hostTabId, msg); }

/* ------------------------------------------------------------ tab discovery */

// Returns the shareable tabs plus COUNTS (never titles or addresses) of the tabs that were left out, so the meeting
// page can explain an empty list correctly ("only CloudDesk and Chrome pages are open") instead of guessing.
async function listEligibleTabs(hostUrl, hostTabId) {
  const all = await chromeCall(cb => chrome.tabs.query({ windowType: "normal" }, cb));
  const hostTab = all.find(t => t.id === hostTabId);
  const hostWindowId = hostTab ? hostTab.windowId : -1;
  const tabs = [];
  const excluded = { cloudDesk: 0, browserPages: 0 };
  for (const t of all) {
    if (t.incognito) continue;                          // not counted, not reported
    if (eligibleTab(t, hostUrl)) tabs.push(describeTab(t, hostWindowId));
    else if (isWebUrl(tabUrl(t))) excluded.cloudDesk++;
    else excluded.browserPages++;                       // chrome://, New Tab, file://, about:, extension pages
  }
  tabs.sort((a, b) => b.lastAccessed - a.lastAccessed);
  return { tabs: tabs.slice(0, 80), excluded, total: all.length, at: Date.now() };
}

let watchTimer = null;
function scheduleWatchPush() {
  if (!watchers.size || watchTimer) return;
  watchTimer = setTimeout(pushWatchers, 250);           // many tab events arrive in bursts; one update is enough
}
async function pushWatchers() {
  watchTimer = null;
  if (session) return;                                  // during a session the list is not offered
  const now = Date.now();
  for (const [hostTabId, w] of [...watchers]) {
    if (w.until < now) { watchers.delete(hostTabId); continue; }
    try {
      const r = await listEligibleTabs(w.hostUrl, hostTabId);
      pushTo(hostTabId, { type: "tabsChanged", ...r });
    } catch (err) {
      pushTo(hostTabId, { type: "tabsChanged", error: err.message, tabs: [] });
    }
  }
}

// Opens a web page in a NEW background tab of the host's own window, only when the host presses "Open" in the
// access card (for example when the participant named a website that is not open yet). Never a new window and the
// host's current tab stays in front.
async function openTabForHost(payload, sender) {
  if (session || starting) throw new Error("Browser control is already active. Stop it first.");
  const url = toSafeUrl(payload.url);
  if (isCloudDeskTab(url, sender.url)) throw new Error("A CloudDesk page cannot be shared.");
  const host = sender.tab;
  const t = await chromeCall(cb => chrome.tabs.create({ url, windowId: host.windowId, index: host.index + 1, active: false }, cb));
  log("opened a tab for sharing on the host's request");
  scheduleWatchPush();
  return { tab: describeTab({ ...t, pendingUrl: t.pendingUrl || url }, host.windowId) };
}

/* ------------------------------------------------------------ readiness + attach */

// Makes sure the tab can be attached: wakes a tab that Chrome put to sleep (Memory Saver / discarded) WITHOUT
// activating it, then waits a bounded time for the page to finish loading.
// Attaching to a sleeping tab "works" but the first picture then reloads it and Chrome drops the debugger link
// ("Detached while handling command"), so a sleeping tab is always woken first.
async function prepareTab(tabId, deadline) {
  let t = await getTab(tabId);
  if (!t) throw new Error("That Chrome tab was closed before the connection started.");
  if (t.discarded || t.status === "unloaded") {
    log("waking a sleeping tab before attaching");
    await chromeCall(cb => chrome.tabs.reload(tabId, {}, cb)).catch(() => {});
  }
  const end = Math.min(deadline, Date.now() + LOAD_WAIT_MS);
  for (;;) {
    t = await getTab(tabId);
    if (!t) throw new Error("That Chrome tab was closed before the connection started.");
    if (t.status === "complete" && !t.discarded) return t;
    if (Date.now() > end) {
      // Still loading (slow site, streaming page): go on if a web page is committed; the probe below decides.
      if (!t.discarded && isWebUrl(t.url || "")) return t;
      throw new Error("The selected tab did not finish loading. Wait until the page has loaded, then press Accept again.");
    }
    await sleep(150);
  }
}

// chrome.debugger.attach can fail transiently (tab swapping its renderer, a previous detach not finished yet).
async function attachWithRetry(tabId) {
  let lastErr = null;
  for (let attempt = 1; attempt <= ATTACH_ATTEMPTS; attempt++) {
    try {
      await chromeCall(cb => chrome.debugger.attach({ tabId }, DEBUGGER_VERSION, cb));
      return;
    } catch (err) {
      lastErr = err;
      if (/no tab with id|cannot access|not allowed|chrome:\/\//i.test(err.message)) break;   // retrying cannot help
      if (/already attached|another debugger/i.test(err.message)) {
        // Ours from an earlier session (worker restart): detach and retry. If it is someone else's (DevTools open on
        // that tab), the retry fails again and the message below explains it.
        detachQuietly(tabId);
      }
      await sleep(300 * attempt);
    }
  }
  const devtools = lastErr && /already attached|another debugger/i.test(lastErr.message);
  throw new Error(devtools
    ? "Chrome DevTools (or another debugger) is open on the selected tab. Close DevTools on that tab, then press Accept again."
    : "Chrome would not attach to the selected tab (" + (lastErr ? lastErr.message : "unknown error") + ").");
}

// Waits until the main frame of the tab has a committed document that answers commands. While a navigation is in
// flight Chrome answers Page.* commands with -32000 "Not attached to an active page".
async function waitForActivePage(s, deadline) {
  let lastErr = null;
  for (let attempt = 1; Date.now() < deadline; attempt++) {
    try {
      const r = await cdpTo(s.tabId, "Runtime.evaluate", { expression: "document.readyState", returnByValue: true });
      if (r && r.result && typeof r.result.value === "string") return;
      lastErr = new Error("the page did not report its state");
    } catch (err) {
      lastErr = err;
      if (classify(err) !== "navigating") throw err;
    }
    await sleep(Math.min(150 * attempt, 800));
  }
  throw lastErr || new Error("the page did not become active");
}

// Resolves when the first REAL picture (screencast frame or screenshot) reached the meeting page.
function waitFirstPicture(s, ms) {
  if (s.lastFrame > s.streamStartedAt) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => { s.firstPictureWaiters.delete(done); resolve(false); }, ms);
    const done = () => { clearTimeout(timer); resolve(true); };
    s.firstPictureWaiters.add(done);
  });
}
function pictureArrived(s) {
  s.lastFrame = Date.now();
  if (s.firstPictureWaiters.size) { for (const f of s.firstPictureWaiters) f(); s.firstPictureWaiters.clear(); }
}

async function startScreencast(s) {
  const L = LEVELS[s.level] || LEVELS[START_LEVEL];
  await cdpTo(s.tabId, "Page.startScreencast", { format: "jpeg", quality: L.quality, maxWidth: L.max, maxHeight: L.max, everyNthFrame: 1 });
}

// The complete, bounded start of a stream on s.tabId: active page -> Page.enable -> focus -> screencast -> a real
// picture. Navigations and short detaches during the start are retried; anything else fails with a clear reason.
async function establishStream(s, deadline) {
  let lastErr = null;
  for (let attempt = 1; ; attempt++) {
    if (session !== s && s.state !== "starting") throw new Error("the session was stopped");
    try {
      await waitForActivePage(s, deadline);
      await cdpTo(s.tabId, "Page.enable");
      await cdpTo(s.tabId, "Inspector.enable").catch(() => {});
      const tree = await cdpTo(s.tabId, "Page.getFrameTree").catch(() => null);
      s.mainFrameId = tree && tree.frameTree && tree.frameTree.frame ? tree.frameTree.frame.id : "";
      await cdpTo(s.tabId, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
      s.streamStartedAt = Date.now();
      await startScreencast(s);
      // A visible tab sends a screencast frame at once. A background tab sends none, so take one picture.
      if (!(await waitFirstPicture(s, 600))) await captureFrame(s);
      if (s.lastFrame <= s.streamStartedAt) throw new Error("no picture arrived");
      return;
    } catch (err) {
      lastErr = err;
      const kind = classify(err);
      log("stream start attempt", attempt, "failed:", kind, err.message);
      if (kind === "fatal" || Date.now() > deadline - 500) break;
      if (kind === "detached") {
        if (!(await getTab(s.tabId))) break;
        await attachWithRetry(s.tabId).catch(e => { lastErr = e; });
      } else {
        s.navPendingUntil = Date.now() + 1500;
        await waitForLoadComplete(s.tabId, Math.min(deadline, Date.now() + 4000));
      }
      await sleep(Math.min(200 * attempt, 1000));
    }
  }
  throw lastErr || new Error("the stream did not start");
}

async function waitForLoadComplete(tabId, until) {
  while (Date.now() < until) {
    const t = await getTab(tabId);
    if (!t || t.status === "complete") return;
    await sleep(150);
  }
}

/* --------------------------------------------------------- session control */

function newSession(tab, payload, sender) {
  return {
    id: crypto.randomUUID(),
    state: "starting",                     // starting -> live <-> reconnecting
    tabId: tab.id,
    windowId: tab.windowId,
    tabs: new Set([tab.id]),               // the approved tab, plus tabs it opens
    attach: new Map(),
    hostTabId: sender.tab.id,
    hostUrl: sender.url,
    url: tabUrl(tab),
    tabTitle: (tab.title || "").slice(0, 200),
    controllerName: String(payload.controllerName || "Participant").slice(0, 80),
    startedAt: Date.now(),
    lastBeat: Date.now(),
    viewport: null,
    queue: Promise.resolve(),
    pressedKeys: new Map(),
    pressedButtons: new Map(),
    click: null,
    level: Number.isInteger(payload.level) && LEVELS[payload.level] ? payload.level : START_LEVEL,
    lastFrame: 0,                          // last picture of any kind sent to the host page
    lastCast: 0,                           // last screencast frame (0 = the tab does not paint, e.g. in the background)
    lastInput: 0,
    lastAckAt: 0,
    streamStartedAt: 0,
    snapBusy: false,
    snapFails: 0,
    navPendingUntil: 0,
    mainFrameId: "",
    frameSeq: 0,
    recoveries: [],
    recovering: null,
    firstPictureWaiters: new Set()
  };
}

async function startSession(payload, sender) {
  if (session || starting) throw new Error("Browser control is already active. Stop it first.");
  starting = true;
  watchers.delete(sender.tab.id);
  const deadline = Date.now() + START_DEADLINE_MS;
  let s = null;
  try {
    const tabId = Number(payload.tabId);
    if (!Number.isInteger(tabId)) throw new Error("Choose the Chrome tab to share, then press Accept again.");

    // 1) the tab must still exist and still be allowed (the host may have changed tabs since the list was shown)
    let tab = await getTab(tabId);
    if (!tab || !eligibleTab(tab, sender.url)) {
      throw new Error("That tab cannot be shared any more (it was closed or now shows a CloudDesk, chrome:// or private page). Choose another tab.");
    }

    // 2) wake + load, attach, then a proven stream with a real first picture
    tab = await prepareTab(tabId, deadline);
    if (!eligibleTab(tab, sender.url)) throw new Error("That tab cannot be shared any more. Choose another tab.");
    await attachWithRetry(tabId);
    s = newSession(tab, payload, sender);
    session = s;
    log("session starting");
    await establishStream(s, deadline);
    s.state = "live";
    log("session live");
    return status();
  } catch (err) {
    if (s) {
      if (session === s) session = null;
      for (const t of s.tabs) detachQuietly(t);
    } else {
      detachQuietly(Number(payload.tabId));
    }
    throw new Error("Could not start the browser stream: " + err.message);
  } finally {
    starting = false;
  }
}

// One picture of the tab (fallback for tabs that do not paint: background tabs, hidden or occluded windows).
async function captureFrame(s) {
  const L = LEVELS[s.level] || LEVELS[START_LEVEL];
  const tabId = s.tabId;
  const r = await cdpTo(tabId, "Page.captureScreenshot", { format: "jpeg", quality: L.quality, optimizeForSpeed: true });
  if (session !== s && s.state !== "starting") return;
  if (s.tabId !== tabId) return;
  const m = await cdpTo(tabId, "Page.getLayoutMetrics").catch(() => null);
  const vp = m && (m.cssVisualViewport || m.visualViewport);
  if (vp && vp.clientWidth) s.viewport = { w: vp.clientWidth, h: vp.clientHeight };
  pushToHost(s, { type: "frame", data: r.data, seq: ++s.frameSeq, w: (s.viewport || {}).w || 0, h: (s.viewport || {}).h || 0 });
  pictureArrived(s);
}

async function snapshotFrame(s) {
  if (s.snapBusy || session !== s || s.state !== "live") return;
  if (Date.now() < s.navPendingUntil) return;            // between two documents: a screenshot would fail (-32000)
  s.snapBusy = true;
  try {
    await captureFrame(s);
    s.snapFails = 0;
  } catch (err) {
    const kind = classify(err);
    if (kind === "navigating") { s.navPendingUntil = Date.now() + 600; s.snapFails++; }
    else if (kind === "detached") recover(s, "the debugger link to the tab was lost");
    else s.snapFails++;
    if (s.snapFails >= 25) recover(s, "the tab stopped producing pictures");   // ~10 s of failures in a row
  } finally { s.snapBusy = false; }
}

async function stopSession(reason, notifyHost = true) {
  const s = session;
  if (!s) return { stopped: false };
  session = null;                                        // first, so no further commands or frames are accepted
  s.state = "stopped";
  for (const f of s.firstPictureWaiters) f();
  s.firstPictureWaiters.clear();
  try {
    for (const [, p] of s.pressedKeys) await cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...p, type: "keyUp" }).catch(() => {});
    for (const [button, p] of s.pressedButtons) await cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button, buttons: 0, clickCount: p.clickCount || 1 }).catch(() => {});
    await cdpTo(s.tabId, "Page.stopScreencast").catch(() => {});
    await cdpTo(s.tabId, "Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
  } finally {
    for (const t of s.tabs) detachQuietly(t);            // the host's tabs keep running as before; only the debugger link is removed
  }
  log("session stopped");
  if (notifyHost) pushToHost(s, { type: "stopped", reason: reason || "Browser control was stopped." });
  return { stopped: true };
}

/* ------------------------------------------------------------- recovery */

function setState(s, state, detail) {
  if (s.state === state) return;
  s.state = state;
  pushToHost(s, { type: "state", state, detail: detail || "" });
}

// Bounded, single-flight recovery of the stream on the CURRENT tab of the session (re-attach if needed, restart the
// screencast, wait for a real picture). Too many recoveries in a minute end the session with a clear reason.
function recover(s, why) {
  if (session !== s || s.recovering) return s.recovering;
  const now = Date.now();
  s.recoveries = s.recoveries.filter(t => now - t < RECOVERY_WINDOW_MS);
  if (s.recoveries.length >= MAX_RECOVERIES) {
    stopSession("Browser control stopped: the connection to the shared tab kept failing (" + why + ").");
    return null;
  }
  s.recoveries.push(now);
  log("recovering:", why);
  setState(s, "reconnecting", why);
  s.recovering = (async () => {
    const deadline = Date.now() + 15000;
    try {
      const t = await getTab(s.tabId);
      if (!t) throw new Error("The shared tab was closed.");
      if (!eligibleTab(t, s.hostUrl) && t.status === "complete") throw new Error("The shared tab now shows a page that cannot be controlled.");
      const attached = await isAttached(s.tabId);
      if (!attached) {
        if (t.discarded) await chromeCall(cb => chrome.tabs.reload(s.tabId, {}, cb)).catch(() => {});
        await attachWithRetry(s.tabId);
      }
      await cdpTo(s.tabId, "Page.stopScreencast").catch(() => {});
      s.state = "starting";                                // lets establishStream run for this session
      await establishStream(s, deadline);
      if (session !== s) return;
      s.snapFails = 0;
      s.state = "reconnecting";
      setState(s, "live");
      log("recovered");
    } catch (err) {
      if (session === s) stopSession("Browser control stopped: the shared tab could not be reconnected (" + err.message + ").");
    } finally {
      s.recovering = null;
    }
  })();
  return s.recovering;
}

function isAttached(tabId) {
  return new Promise(resolve => chrome.debugger.getTargets(ts => resolve((ts || []).some(t => t.tabId === tabId && t.attached))));
}

/* ------------------------------------------------------------- input (tab only) */

function viewportOf(s) {
  return s.viewport && s.viewport.w && s.viewport.h ? s.viewport : { w: 1280, h: 720 };
}

function nextClickCount(s, button, x, y) {
  const now = Date.now();
  const c = s.click;
  const same = c && c.button === button && now - c.time < 500 && Math.abs(c.x - x) < 6 && Math.abs(c.y - y) < 6;
  const count = same ? Math.min(c.count + 1, 3) : 1;
  s.click = { button, time: now, x, y, count };
  return count;
}

function buttonsMask(s) {
  let mask = 0;
  for (const name of s.pressedButtons.keys()) mask |= BUTTON_BIT[name] || 0;
  return mask;
}

async function handleMouse(s, ev) {
  const vp = viewportOf(s);
  const x = clamp01(ev.x) * vp.w;
  const y = clamp01(ev.y) * vp.h;
  const modifiers = MOD_MASK(ev.mods);
  if (ev.type === "move") {
    return cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers, buttons: buttonsMask(s) });
  }
  if (ev.type === "wheel") {
    return cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: clampDelta(ev.dx), deltaY: clampDelta(ev.dy), modifiers });
  }
  const button = ["left", "middle", "right"].includes(ev.button) ? ev.button : null;
  if (!button) return;
  if (ev.type === "down") {
    const clickCount = nextClickCount(s, button, x, y);
    s.pressedButtons.set(button, { x, y, clickCount });
    return cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: buttonsMask(s), clickCount, modifiers });
  }
  if (ev.type === "up") {
    const held = s.pressedButtons.get(button);
    s.pressedButtons.delete(button);
    return cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: buttonsMask(s), clickCount: held ? held.clickCount : 1, modifiers });
  }
}

async function handleKey(s, ev) {
  const code = String(ev.code || "").slice(0, 30);
  const key = String(ev.key || "").slice(0, 20);
  if (!code && !key) return;
  const modifiers = MOD_MASK(ev.mods);
  const vk = Math.max(0, Math.min(255, Number(ev.keyCode) || 0));
  const id = code || key;
  const base = { key: key || code, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };

  if (ev.type === "up") {
    s.pressedKeys.delete(id);
    return cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...base, type: "keyUp" });
  }
  // Printable characters carry text; shortcuts (Ctrl/Meta combos) and control keys do not.
  // Ctrl+Alt together is AltGr on Windows keyboards (@, €, { ... on many layouts): that IS a character.
  const ctrlOrMeta = modifiers & (2 | 4);
  const altGr = (modifiers & 3) === 3 && !(modifiers & 4);
  const printable = key.length === 1 && (!ctrlOrMeta || altGr);
  const text = printable ? key : (key === "Enter" && !ctrlOrMeta ? "\r" : "");
  // The participant's keyboard layout already produced the AltGr character: deliver it without Ctrl+Alt, otherwise
  // the host's Chrome would treat it as a shortcut (it does on Linux and macOS hosts).
  const down = altGr && printable ? { ...base, modifiers: modifiers & ~3 } : base;
  s.pressedKeys.set(id, down);
  return cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...down, type: text ? "keyDown" : "rawKeyDown", text, unmodifiedText: text, autoRepeat: !!ev.repeat });
}

async function handleEvent(s, ev) {
  if (!ev || typeof ev !== "object") return;
  s.lastInput = Date.now();
  if (ev.k === "mouse") return handleMouse(s, ev);
  if (ev.k === "key") return handleKey(s, ev);
  if (ev.k === "text") {
    const text = String(ev.text || "").slice(0, 2000);
    if (text) return cdpTo(s.tabId, "Input.insertText", { text });
  }
  if (ev.k === "release") return releaseAll(s);
}

async function releaseAll(s) {
  for (const [id, p] of [...s.pressedKeys]) {
    s.pressedKeys.delete(id);
    await cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...p, type: "keyUp" }).catch(() => {});
  }
  for (const [button, p] of [...s.pressedButtons]) {
    s.pressedButtons.delete(button);
    await cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button, buttons: 0, clickCount: p.clickCount || 1 }).catch(() => {});
  }
}

function enqueue(s, fn) {                                // keep the tab's input in the exact order the host received it
  const run = s.queue.then(fn);
  s.queue = run.catch(() => {});
  return run;
}

/* ------------------------------------------------------------- tabs of the session */

async function tabList(s) {
  const out = [];
  for (const id of [...s.tabs]) {
    const t = await getTab(id);
    if (t) out.push({ id, title: (t.title || tabUrl(t) || "New tab").slice(0, 120), url: tabUrl(t).slice(0, 500), active: id === s.tabId });
  }
  return out;
}
async function pushTabs(s) {
  if (session !== s) return;
  pushToHost(s, { type: "tabs", tabs: await tabList(s), activeId: s.tabId });
}
async function adoptTab(s, tabId) {                  // idempotent: onCreated and a second request may both ask for the same tab
  if (s.attach.has(tabId)) return s.attach.get(tabId);
  s.tabs.add(tabId);
  const p = attachWithRetry(tabId)
    .then(() => pushTabs(s))
    .catch(err => { s.tabs.delete(tabId); s.attach.delete(tabId); throw err; });
  s.attach.set(tabId, p);
  return p;
}
async function switchTo(s, tabId) {
  if (!s.tabs.has(tabId)) throw new Error("That tab is not part of this browser session.");
  if (tabId === s.tabId) return;
  if (s.attach.has(tabId)) await s.attach.get(tabId);
  await cdpTo(s.tabId, "Page.stopScreencast").catch(() => {});
  await cdpTo(s.tabId, "Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
  await releaseAll(s);
  s.tabId = tabId;
  s.viewport = null;
  s.lastCast = 0;
  const t = await getTab(tabId);
  if (t) { s.tabTitle = (t.title || "").slice(0, 200); s.url = tabUrl(t); }
  const prev = s.state;
  s.state = "starting";
  try {
    await establishStream(s, Date.now() + 15000);
  } finally {
    if (session === s) s.state = prev === "starting" ? "live" : prev;
  }
  await pushTabs(s);
}
async function closeSessionTab(s, tabId) {
  if (!s.tabs.has(tabId)) throw new Error("That tab is not part of this browser session.");
  if (s.tabs.size === 1) throw new Error("This is the last tab. Use End Access to stop.");
  chrome.tabs.remove(tabId, () => void chrome.runtime.lastError);
}

/* ------------------------------------------------------------- navigation (tab only) */

const DANGEROUS_SCHEME = /^(javascript|data|file|chrome|chrome-extension|about|view-source|blob|vbscript|devtools):/i;

function toSafeUrl(q) {
  let s = String(q || "").trim().slice(0, 2000);
  if (!s) throw new Error("Enter an address first.");
  if (DANGEROUS_SCHEME.test(s)) throw new Error("Only web addresses (http or https) can be opened.");
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(s)) s = "http://" + s;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    s = /^[^\s]+\.[^\s]+$/.test(s) ? "https://" + s : "https://www.google.com/search?q=" + encodeURIComponent(s);
  }
  const u = new URL(s);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only web addresses (http or https) can be opened.");
  return u.href;
}

async function navigate(s, op, q) {
  s.lastInput = Date.now();
  if (op === "back" || op === "forward") {
    const h = await cdpTo(s.tabId, "Page.getNavigationHistory");
    const entry = h.entries[h.currentIndex + (op === "back" ? -1 : 1)];
    if (!entry) throw new Error("There is no page to go " + op + " to.");
    return cdpTo(s.tabId, "Page.navigateToHistoryEntry", { entryId: entry.id });
  }
  if (op === "reload") return cdpTo(s.tabId, "Page.reload");
  if (op === "go") {
    const url = toSafeUrl(q);
    if (isCloudDeskTab(url, s.hostUrl)) throw new Error("CloudDesk pages cannot be opened in the shared tab.");
    return cdpTo(s.tabId, "Page.navigate", { url });
  }
  throw new Error("Unknown navigation.");
}

async function setLevel(s, level) {
  const L = Math.max(0, Math.min(LEVELS.length - 1, Number(level) | 0));
  if (L === s.level) return;
  s.level = L;
  if (s.state !== "live") return;
  await cdpTo(s.tabId, "Page.stopScreencast").catch(() => {});
  await startScreencast(s).catch(err => { if (classify(err) === "detached") recover(s, "the debugger link to the tab was lost"); });
}

/* ------------------------------------------------------------- events from Chrome */

chrome.debugger.onEvent.addListener((source, method, params) => {
  const s = session;
  const ours = s && s.tabs.has(source.tabId);
  if (method === "Page.screencastFrame") {
    const ack = () => chrome.debugger.sendCommand(source, "Page.screencastFrameAck", { sessionId: params.sessionId }, () => void chrome.runtime.lastError);
    if (!ours) {
      // A stream of a tab that is no longer part of any session (e.g. after the worker restarted): switch it off.
      ack();
      if (!starting) {
        chrome.debugger.sendCommand(source, "Page.stopScreencast", {}, () => void chrome.runtime.lastError);
        detachQuietly(source.tabId);
      }
      return;
    }
    if (s.tabId !== source.tabId) { ack(); return; }        // a frame of an approved tab that is not the one shown now
    const now = Date.now();
    // Frame pacing: Chrome sends the next frame only after the ack, so delaying the ack caps the frame rate
    // without dropping the newest picture.
    const L = LEVELS[s.level] || LEVELS[START_LEVEL];
    const wait = Math.max(0, Math.round(1000 / L.fps) - (now - (s.lastAckAt || 0)));
    s.lastAckAt = now + wait;
    setTimeout(ack, wait);
    s.lastCast = now;
    s.navPendingUntil = 0;
    const md = params.metadata || {};
    if (md.deviceWidth && md.deviceHeight) s.viewport = { w: md.deviceWidth, h: md.deviceHeight };
    pushToHost(s, { type: "frame", data: params.data, seq: ++s.frameSeq, w: md.deviceWidth || 0, h: md.deviceHeight || 0 });
    pictureArrived(s);
    return;
  }
  if (!ours || source.tabId !== s.tabId) return;
  const mainFrame = id => !s.mainFrameId || id === s.mainFrameId;
  if (method === "Page.frameStartedLoading" && mainFrame(params.frameId)) {
    s.navPendingUntil = Date.now() + 8000;                    // cleared again by the commit below (safety limit 8 s)
  } else if (method === "Page.frameNavigated" && params.frame && !params.frame.parentId) {
    s.mainFrameId = params.frame.id;
    s.navPendingUntil = 0;                                    // the new document is committed: pictures work again
    s.lastFrame = 0;                                          // send a fresh picture of the new page soon
  } else if (method === "Page.frameStoppedLoading" && mainFrame(params.frameId)) {
    s.navPendingUntil = 0;
  } else if (method === "Inspector.targetCrashed") {
    log("the shared tab's page crashed");
    chrome.tabs.reload(source.tabId, {}, () => void chrome.runtime.lastError);
    recover(s, "the page crashed and is being reloaded");
  } else if (method === "Inspector.detached") {
    log("inspector detached:", params && params.reason);
  }
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const s = session;
  if (!s || !s.tabs.has(source.tabId)) return;
  log("debugger detached:", reason);
  if (reason === "canceled_by_user") {
    // The host pressed "Cancel" on Chrome's "is debugging this browser" bar: that is a decision, not a glitch.
    stopSession("The host cancelled browser control in Chrome.");
    return;
  }
  if (source.tabId !== s.tabId) { s.tabs.delete(source.tabId); pushTabs(s); return; }   // a background session tab
  getTab(source.tabId).then(t => {
    if (session !== s) return;
    if (t) { recover(s, "Chrome detached from the shared tab (" + reason + ")"); return; }
    s.tabs.delete(source.tabId);
    const other = [...s.tabs][0];
    if (other) switchTo(s, other).catch(() => stopSession("The shared tab was closed."));
    else stopSession("The shared tab was closed.");
  });
});

chrome.windows.onRemoved.addListener(winId => {
  if (session && winId === session.windowId && !session.tabs.size) stopSession("The Chrome window that holds the shared tab was closed.");
  scheduleWatchPush();
});
chrome.windows.onCreated.addListener(() => scheduleWatchPush());

chrome.tabs.onRemoved.addListener(tabId => {
  watchers.delete(tabId);
  scheduleWatchPush();
  const s = session;
  if (!s) return;
  if (tabId === s.hostTabId) { stopSession("The CloudDesk meeting tab was closed.", false); return; }
  if (!s.tabs.has(tabId)) return;
  s.tabs.delete(tabId);
  if (tabId === s.tabId) {
    const other = [...s.tabs][0];
    if (other) switchTo(s, other).catch(() => stopSession("The shared tab was closed."));
    else stopSession("The shared tab was closed.");
  }
  pushTabs(s);
});

// Chrome can swap a tab for another one (prerendered page, restored tab). The approved tab keeps its role.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  scheduleWatchPush();
  const s = session;
  if (!s || !s.tabs.has(removedTabId)) return;
  s.tabs.delete(removedTabId);
  s.tabs.add(addedTabId);
  if (s.tabId === removedTabId) {
    s.tabId = addedTabId;
    log("shared tab was replaced by Chrome; re-attaching");
    recover(s, "Chrome replaced the tab's page");
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.title || changeInfo.status || "discarded" in changeInfo) scheduleWatchPush();
  const s = session;
  if (!s || !s.tabs.has(tabId)) return;
  // A session tab must never show a chrome:// / file:// page or the host's own CloudDesk site (that would hand the
  // participant the host's CloudDesk account).
  const u = changeInfo.url;
  const forbidden = u && ((!isWebUrl(u) && u !== "about:blank" && !u.startsWith("chrome-error://")) || isCloudDeskTab(u, s.hostUrl));
  if (forbidden) {
    if (tabId === s.tabId && s.tabs.size === 1) stopSession("Browser control stopped: the shared tab moved to a page that CloudDesk does not allow to be controlled.");
    else chrome.tabs.update(tabId, { url: "about:blank" }, () => void chrome.runtime.lastError);
    return;
  }
  if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") {
    if (tabId === s.tabId) { s.url = tabUrl(tab) || s.url; s.tabTitle = (tab.title || "").slice(0, 200); }
    pushTabs(s);
  }
});

// Only a tab that the approved tab itself opened (a link, target=_blank, window.open) joins the session.
// Other tabs of the host's window are NOT adopted, however they were created.
chrome.tabs.onCreated.addListener(tab => {
  scheduleWatchPush();
  const s = session;
  if (!s || s.tabs.has(tab.id) || s.tabs.size >= MAX_SESSION_TABS) return;
  if (!tab.openerTabId || !s.tabs.has(tab.openerTabId)) return;
  adoptTab(s, tab.id).catch(() => {});
});
chrome.tabs.onAttached.addListener(() => scheduleWatchPush());
chrome.tabs.onDetached.addListener(() => scheduleWatchPush());

// Picture keeper. A visible tab paints by itself (screencast). A background tab does not, so a picture is taken:
//   - often right after the participant's input (they want to see the result),
//   - about once a second while the tab does not paint (animations, loading content),
//   - rarely while the screencast is alive (only to recover a missed repaint).
setInterval(() => {
  const s = session;
  if (!s || s.state !== "live") return;
  const now = Date.now();
  const castAlive = now - s.lastCast < 3000;
  const want = now - s.lastInput < 2500 ? 300 : (castAlive ? 4000 : 1000);
  if (now - s.lastFrame > want) snapshotFrame(s);
}, 150);
setInterval(() => {
  const s = session;
  if (!s) return;
  if (Date.now() - s.lastBeat > BEAT_TIMEOUT_MS) stopSession("Browser control stopped: the CloudDesk meeting page stopped responding.");
  else if (Date.now() - s.startedAt > MAX_SESSION_MS) stopSession("Browser control stopped: the 2-hour session limit was reached.");
}, 2000);

// After a browser restart or worker reload, detach anything this extension still holds open.
chrome.debugger.getTargets(targets => {
  for (const t of targets || []) {
    if (t.attached && t.tabId && t.extensionId === chrome.runtime.id) detachQuietly(t.tabId);
  }
});

/* ------------------------------------------------------------- already-open CloudDesk pages */

// Chrome only adds a content script to pages that load AFTER the extension is installed or updated. Add it to the
// CloudDesk tabs that are already open, so the dashboard shows "Installed" without a manual page reload.
async function injectIntoOpenCloudDeskTabs() {
  try {
    const patterns = chrome.runtime.getManifest().content_scripts[0].matches;
    const tabs = await chromeCall(cb => chrome.tabs.query({ url: patterns }, cb));
    for (const t of tabs) {
      if (!t.id || !isCloudDeskOrigin(t.url || "")) continue;
      chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["content.js"] }).catch(() => {});
    }
  } catch (err) {
    console.warn("CloudDesk could not prepare open tabs:", err.message);
  }
}
function isCloudDeskOrigin(url) {
  return self.isCloudDeskUrl(url);                       // rules live in config.js
}
chrome.runtime.onInstalled.addListener(() => { injectIntoOpenCloudDeskTabs(); });   // first install, update and "reload" in chrome://extensions
// The host allowed the extension on more sites (chrome://extensions > Details > Site access): open CloudDesk pages
// start working without a reload.
if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener(() => { injectIntoOpenCloudDeskTabs(); });

/* ------------------------------------------------------------- message router */

async function handleMessage(msg, sender) {
  const cmd = msg && msg.cmd;
  const payload = (msg && msg.payload) || {};

  // Extension pages of this extension (toolbar popup): only status and stop, the host's kill switch that works
  // even if the CloudDesk page is gone.
  const ownPage = sender.id === chrome.runtime.id && (!sender.tab || (sender.url || "").startsWith(chrome.runtime.getURL("")));
  if (ownPage) {
    if (cmd === "status") return status();
    if (cmd === "stop") return stopSession("The host stopped browser control from the CloudDesk extension.");
    throw new Error("Unknown command.");
  }

  // Everything else must come from a CloudDesk page (content script on an allowed origin).
  if (!sender.tab || !sender.url || !isCloudDeskOrigin(sender.url)) {
    throw new Error("This page is not allowed to use CloudDesk Browser Control.");
  }

  switch (cmd) {
    case "ping":
      return { ...status(), extensionId: chrome.runtime.id };
    case "listTabs":
      if (session) throw new Error("Browser control is already active. Stop it first.");
      return listEligibleTabs(sender.url, sender.tab.id);
    case "watchTabs": {
      if (session) return { tabs: [], busy: true };
      watchers.set(sender.tab.id, { hostUrl: sender.url, until: Date.now() + WATCH_TTL_MS });
      return listEligibleTabs(sender.url, sender.tab.id);
    }
    case "unwatchTabs":
      watchers.delete(sender.tab.id);
      return { ok: true };
    case "openTab":
      return openTabForHost(payload, sender);
    case "startSession":
      return startSession(payload, sender);
    case "heartbeat": {
      if (!session || payload.sessionId !== session.id || sender.tab.id !== session.hostTabId) return { active: false };
      session.lastBeat = Date.now();
      return { active: true, state: session.state };
    }
    case "input": {
      const s = requireSession(payload, sender);
      const events = (Array.isArray(payload.events) ? payload.events : []).slice(0, MAX_EVENTS_PER_BATCH);
      if (s.state !== "live") return { applied: 0, state: s.state };   // never queue input into a reconnecting tab
      await enqueue(s, async () => {
        for (const ev of events) {
          try { await handleEvent(s, ev); }
          catch (err) {
            if (classify(err) === "detached") { recover(s, "the debugger link to the tab was lost"); break; }
            console.warn("[CloudDesk] input skipped:", err.message);
          }
        }
      });
      return { applied: events.length };
    }
    case "nav": {
      const s = requireSession(payload, sender);
      const op = String(payload.op || "");
      await enqueue(s, () => navigate(s, op, payload.q));
      return status();
    }
    case "stream": {
      const s = requireSession(payload, sender);
      await enqueue(s, () => setLevel(s, payload.level));
      return { level: s.level };
    }
    case "tabs": {
      const s = requireSession(payload, sender);
      return { tabs: await tabList(s), activeId: s.tabId };
    }
    case "refresh": {
      const s = requireSession(payload, sender);
      s.lastFrame = 0;
      await snapshotFrame(s);
      return { tabs: await tabList(s), activeId: s.tabId, state: s.state };
    }
    case "switchTab": {
      const s = requireSession(payload, sender);
      await enqueue(s, () => switchTo(s, Number(payload.tabId)));
      return status();
    }
    case "newTab":
      throw new Error("New tabs cannot be opened from here. Links on the shared tab open in the shared session; to share another tab, end access and choose it again.");
    case "closeTab": {
      const s = requireSession(payload, sender);
      await enqueue(s, () => closeSessionTab(s, Number(payload.tabId)));
      return { ok: true };
    }
    case "release": {
      const s = requireSession(payload, sender);
      await enqueue(s, () => releaseAll(s));
      return { ok: true };
    }
    case "stop": {
      if (!session || payload.sessionId !== session.id || sender.tab.id !== session.hostTabId) return { stopped: false };
      return stopSession(String(payload.reason || "Browser control was stopped by the host.").slice(0, 200), false);
    }
    default:
      throw new Error("Unknown command.");
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(
    result => sendResponse({ ok: true, result }),
    err => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) })
  );
  return true;                                           // async response
});

// Diagnostics only: a CloudDesk page whose content script is NOT running (Chrome site access for this extension is
// set to "On click" / restricted, or the page was opened before the extension) can still ask "are you installed?"
// through externally_connectable. Nothing else is answered here, so no control is possible over this path.
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!sender.url || !isCloudDeskOrigin(sender.url) || !msg || msg.cmd !== "ping") { sendResponse({ ok: false }); return; }
  sendResponse({ ok: true, result: { version: VERSION, extensionId: chrome.runtime.id, external: true } });
});
