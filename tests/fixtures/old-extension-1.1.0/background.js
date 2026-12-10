/*
 * CloudDesk Browser Control - background service worker (Manifest V3)
 *
 * What it does:
 *  - Controls exactly ONE Chrome tab that the meeting host explicitly chose (chrome.debugger / Chrome DevTools Protocol).
 *  - Streams that tab's frames back to the CloudDesk meeting page (Page.startScreencast).
 *  - Sends mouse, keyboard, scroll and navigation input to that tab only.
 *
 * What it never does:
 *  - No desktop, window, File Explorer or other-application input. Input is delivered to a tab's renderer only.
 *  - No capture of the whole screen. Only the tab's own rendered frames are read.
 *  - No commands from any page except the CloudDesk websites allowed in config.js.
 */
importScripts("config.js");

const VERSION = chrome.runtime.getManifest().version;
const MAX_SESSION_MS = 2 * 60 * 60 * 1000;   // hard limit for one browser-control session
const BEAT_TIMEOUT_MS = 20000;                // the host page must heartbeat within this window (background tabs are throttled, so this is generous)
const MAX_EVENTS_PER_BATCH = 60;
const DEBUGGER_VERSION = "1.3";

let session = null;   // { id, tabId, hostTabId, tabTitle, controllerName, startedAt, lastBeat, viewport, queue, pressedKeys, pressedButtons, click }

/* ------------------------------------------------------------------ helpers */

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

function isCloudDeskOrigin(url) {
  return self.isCloudDeskUrl(url);                       // rules live in config.js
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

function chromeCall(fn) {                                // promisify chrome callback APIs
  return new Promise((resolve, reject) => {
    fn((...results) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(results.length > 1 ? results : results[0]);
    });
  });
}

function cdpTo(tabId, method, params = {}) {
  return chromeCall(cb => chrome.debugger.sendCommand({ tabId }, method, params, cb));
}

function status() {
  if (!session) return { version: VERSION, active: false };
  return {
    version: VERSION,
    active: true,
    sessionId: session.id,
    tabId: session.tabId,
    tabTitle: session.tabTitle,
    controllerName: session.controllerName,
    startedAt: session.startedAt
  };
}

function requireSession(payload, sender) {
  if (!session || payload.sessionId !== session.id || !sender.tab || sender.tab.id !== session.hostTabId) {
    throw new Error("Browser control is not active for this CloudDesk page.");
  }
  session.lastBeat = Date.now();
  return session;
}

/* ------------------------------------------------------------ tab listing */

async function listTabs(hostTabId, hostUrl) {
  const tabs = await chromeCall(cb => chrome.tabs.query({}, cb));
  return tabs
    .filter(t => t.id !== hostTabId && isWebUrl(t.url || "") && !isCloudDeskTab(t.url || "", hostUrl))   // never offer CloudDesk pages
    .slice(0, 150)
    .map(t => ({ id: t.id, title: (t.title || t.url || "Untitled").slice(0, 200), url: (t.url || "").slice(0, 500), windowId: t.windowId, active: !!t.active }));
}

/* --------------------------------------------------------- session control */

async function startSession(payload, sender) {
  if (session) throw new Error("Browser control is already active. Stop it first.");
  const hostTabId = sender.tab.id;
  const tabId = Number(payload.tabId);
  if (!Number.isInteger(tabId)) throw new Error("Choose a browser tab first.");
  if (tabId === hostTabId) throw new Error("The CloudDesk meeting tab cannot be controlled. Choose another tab.");

  const tab = await chromeCall(cb => chrome.tabs.get(tabId, cb)).catch(() => null);
  if (!tab) throw new Error("That tab is no longer open. Refresh the list and choose again.");
  if (isCloudDeskTab(tab.url || "", sender.tab.url || sender.url || "")) throw new Error("CloudDesk pages cannot be controlled. Choose another tab.");
  if (!isWebUrl(tab.url || "")) {
    throw new Error("Chrome does not allow CloudDesk to control this page. Only normal http/https pages can be controlled.");
  }

  try {
    await chromeCall(cb => chrome.debugger.attach({ tabId }, DEBUGGER_VERSION, cb));
  } catch (err) {
    throw new Error("Chrome would not attach to this tab (" + err.message + "). Close Developer Tools for this tab and try again.");
  }

  session = {
    id: crypto.randomUUID(),
    tabId,
    hostTabId,
    tabTitle: (tab.title || tab.url || "").slice(0, 200),
    controllerName: String(payload.controllerName || "Participant").slice(0, 80),
    startedAt: Date.now(),
    lastBeat: Date.now(),
    viewport: null,
    queue: Promise.resolve(),
    pressedKeys: new Map(),
    pressedButtons: new Map(),
    click: null
  };
  const started = session;
  try {
    await cdpTo(tabId, "Page.enable");
    await cdpTo(tabId, "Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
  } catch (err) {
    if (session === started) session = null;
    chrome.debugger.detach({ tabId }, () => void chrome.runtime.lastError);
    throw new Error("Could not start the tab stream: " + err.message);
  }
  return status();
}

async function stopSession(reason, notifyHost = true) {
  const s = session;
  if (!s) return { stopped: false };
  session = null;                                        // first, so no further commands or frames are accepted
  try {
    for (const [code, p] of s.pressedKeys) await cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...p, type: "keyUp" }).catch(() => {});
    for (const [button, p] of s.pressedButtons) await cdpTo(s.tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button, buttons: 0, clickCount: p.clickCount || 1 }).catch(() => {});
    await cdpTo(s.tabId, "Page.stopScreencast").catch(() => {});
  } finally {
    chrome.debugger.detach({ tabId: s.tabId }, () => void chrome.runtime.lastError);
  }
  if (notifyHost) pushToHost(s, { type: "stopped", reason: reason || "Browser control was stopped." });
  return { stopped: true };
}

function pushToHost(s, msg) {
  chrome.tabs.sendMessage(s.hostTabId, { __cd: "push", ...msg }, () => void chrome.runtime.lastError);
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
  // Printable characters carry text; shortcuts (Ctrl/Alt/Meta combos) and control keys do not.
  const printable = key.length === 1 && !(modifiers & (2 | 4));
  const text = printable ? key : (key === "Enter" && !(modifiers & (2 | 4)) ? "\r" : "");
  s.pressedKeys.set(id, base);
  return cdpTo(s.tabId, "Input.dispatchKeyEvent", { ...base, type: text ? "keyDown" : "rawKeyDown", text, unmodifiedText: text, autoRepeat: !!ev.repeat });
}

async function handleEvent(s, ev) {
  if (!ev || typeof ev !== "object") return;
  if (ev.k === "mouse") return handleMouse(s, ev);
  if (ev.k === "key") return handleKey(s, ev);
  if (ev.k === "text") {
    const text = String(ev.text || "").slice(0, 200);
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
  if (op === "back" || op === "forward") {
    const h = await cdpTo(s.tabId, "Page.getNavigationHistory");
    const entry = h.entries[h.currentIndex + (op === "back" ? -1 : 1)];
    if (!entry) throw new Error("There is no page to go " + op + " to.");
    return cdpTo(s.tabId, "Page.navigateToHistoryEntry", { entryId: entry.id });
  }
  if (op === "reload") return cdpTo(s.tabId, "Page.reload");
  if (op === "go") return cdpTo(s.tabId, "Page.navigate", { url: toSafeUrl(q) });
  throw new Error("Unknown navigation.");
}

/* ------------------------------------------------------------- events from Chrome */

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method !== "Page.screencastFrame") return;
  const ack = () => chrome.debugger.sendCommand(source, "Page.screencastFrameAck", { sessionId: params.sessionId }, () => void chrome.runtime.lastError);
  const s = session;
  if (!s || s.tabId !== source.tabId) {                  // stale stream (e.g. after the worker restarted): switch it off
    ack();
    chrome.debugger.sendCommand(source, "Page.stopScreencast", {}, () => void chrome.runtime.lastError);
    chrome.debugger.detach(source, () => void chrome.runtime.lastError);
    return;
  }
  ack();
  const md = params.metadata || {};
  if (md.deviceWidth && md.deviceHeight) s.viewport = { w: md.deviceWidth, h: md.deviceHeight };
  pushToHost(s, { type: "frame", data: params.data, w: md.deviceWidth || 0, h: md.deviceHeight || 0 });
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (session && source.tabId === session.tabId) stopSession("Browser control ended: Chrome detached from the tab (" + reason + ").");
});

chrome.tabs.onRemoved.addListener(tabId => {
  if (!session) return;
  if (tabId === session.tabId) stopSession("The controlled tab was closed.");
  else if (tabId === session.hostTabId) stopSession("The CloudDesk meeting tab was closed.", false);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!session || tabId !== session.tabId || !changeInfo.url) return;
  if (!isWebUrl(changeInfo.url)) stopSession("Browser control stopped: the tab moved to a page Chrome does not allow CloudDesk to control.");
});

// Session watchdog: a closed or frozen CloudDesk page, a sleeping browser or a session that ran too long is stopped.
setInterval(() => {
  const s = session;
  if (!s) return;
  if (Date.now() - s.lastBeat > BEAT_TIMEOUT_MS) stopSession("Browser control stopped: the CloudDesk meeting page stopped responding.");
  else if (Date.now() - s.startedAt > MAX_SESSION_MS) stopSession("Browser control stopped: the 2-hour session limit was reached.");
}, 2000);

// After a browser restart or worker reload, detach anything this extension still holds open.
chrome.debugger.getTargets(targets => {
  for (const t of targets || []) {
    if (t.attached && t.tabId && t.extensionId === chrome.runtime.id) chrome.debugger.detach({ tabId: t.tabId }, () => void chrome.runtime.lastError);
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
chrome.runtime.onInstalled.addListener(() => { injectIntoOpenCloudDeskTabs(); });   // first install, update and "reload" in chrome://extensions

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
      return listTabs(sender.tab.id, sender.tab.url || sender.url || "");
    case "startSession":
      return startSession(payload, sender);
    case "heartbeat": {
      if (!session || payload.sessionId !== session.id || sender.tab.id !== session.hostTabId) return { active: false };
      session.lastBeat = Date.now();
      return { active: true };
    }
    case "input": {
      const s = requireSession(payload, sender);
      const events = (Array.isArray(payload.events) ? payload.events : []).slice(0, MAX_EVENTS_PER_BATCH);
      await enqueue(s, async () => {
        for (const ev of events) {
          try { await handleEvent(s, ev); } catch (err) { console.warn("CloudDesk input skipped:", err.message); }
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
