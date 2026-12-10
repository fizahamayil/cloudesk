/*
 * CloudDesk Browser Control - network route (version 1.9.0)
 *
 * During Chrome Access the participant chooses which internet connection the controlled tab uses:
 *
 *   "owner"        (default) the owner's Chrome loads every page itself: websites see the OWNER's IP address.
 *   "participant"  the owner's Chrome still shows and runs the page, but every web request of the controlled tab is
 *                  sent through the meeting's data channel to the PARTICIPANT's Chrome, which makes the request on its
 *                  own internet connection and sends the answer back. Websites see the PARTICIPANT's IP address
 *                  (for example a US address while the owner's laptop is in Pakistan).
 *
 * This file has both halves:
 *   - OWNER side (the Chrome that is shared): pauses each request of the controlled tab with chrome.debugger
 *     (Fetch domain), hands it to the owner's meeting page, and answers it with the response that comes back.
 *     The page, its frames and its workers are covered; the tab's service worker is bypassed so its requests are
 *     covered too. Requests to local addresses (localhost, 192.168.x.x, ...) always stay on the owner's computer.
 *   - PARTICIPANT side (the Chrome that controls): makes the request with fetch() from this extension (no cookies
 *     of the participant are ever used or stored; the owner's cookies for that site travel with the request) and
 *     returns status, headers and body.
 *
 * Safety:
 *   - The owner's side relays only while a Chrome Access session is active, the participant chose "participant" and
 *     the owner has not taken back control. Taking back control switches the route back to the owner's own
 *     connection at once, so what the owner types is never sent through the participant.
 *   - The participant's side relays only for the CloudDesk meeting tab that switched it on (the participant's own
 *     click), never to local / private network addresses, and stops when that tab closes or reloads.
 *   - Nothing is stored. No request or response content is logged.
 *
 * Page reloads: when the participant switches the route, the controlled page is loaded again at once, so the
 *   website sees the new address immediately. With "My IP" on, a tab that was opened on the owner's connection is
 *   loaded again ONCE, the first time the participant controls it, so that page too comes through the participant
 *   (tabs already loaded through the participant are not reloaded again; nothing typed is lost by switching tabs).
 *   Taking back control never reloads: every request simply goes out on the owner's own connection meanwhile.
 */

const NET_TIMEOUT_MS = 60000;                     // owner side: a request with no answer by then fails
const NET_FETCH_TIMEOUT_MS = 55000;               // participant side: fetch limit (shorter, so the error arrives first)
const NET_MAX_PENDING = 300;                      // requests waiting for the participant at the same time
const NET_MAX_UPLOAD_B64 = 28 * 1024 * 1024;      // ~20 MB request body
const NET_MAX_RESPONSE = 25 * 1024 * 1024;        // 25 MB response body
const NET_CHILD_TYPES = new Set(["iframe", "worker", "shared_worker"]);
const FETCH_ALL = { patterns: [{ urlPattern: "*", requestStage: "Request" }] };
const FAIL_REASONS = { timeout: "TimedOut", dns: "NameNotResolved", blocked: "BlockedByClient", offline: "InternetDisconnected", aborted: "Aborted", refused: "ConnectionRefused" };

const cdpOn = (target, method, params = {}) => chromeCall(cb => chrome.debugger.sendCommand(target, method, params, cb));

/* ------------------------------------------------------------------ shared helpers */

// Addresses that belong to a local network. They are never relayed (owner side) and never fetched (participant side).
function isLocalAddress(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ""); } catch { return true; }
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "0.0.0.0") return true;
  if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:") || h.startsWith("::ffff:")) return /:/.test(h);
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

// "Site" of a host name for the cookie rules (example.com for www.example.com, example.com.pk for a.example.com.pk).
const TWO_PART_SUFFIXES = /\.(co|com|net|org|edu|gov|ac|gob|or|ne|go)\.[a-z]{2}$/;
function siteOf(host) {
  host = String(host || "").toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) return host;
  const parts = host.split(".");
  return parts.slice(TWO_PART_SUFFIXES.test(host) ? -3 : -2).join(".");
}

/* ================================================================== OWNER side (the shared Chrome) */

function netState(s) {
  return { mode: s.net.mode, active: s.net.mode === "participant" && !s.paused && !!s.tabId && s.net.onTab === s.tabId, paused: !!s.paused, pending: s.net.pending.size };
}
const netOn = s => s.net.mode === "participant";               // the controlled tab is intercepted
const netWanted = s => s.net.mode === "participant" && !s.paused;   // ... and its requests go to the participant now
function pushNet(s) { pushToHost(s, { type: "netstate", ...netState(s) }); }

async function netEnableOn(s, tabId) {
  await cdpTo(tabId, "Fetch.enable", FETCH_ALL);
  s.net.onTab = tabId;
  if (!s.net.relayed.has(tabId)) {                              // first time with "My IP": load the open page again
    s.net.relayed.add(tabId);
    const t = await getTab(tabId);
    if (t && isWebUrl(tabUrl(t))) s.net.reloadTab = tabId;
  }
  await cdpTo(tabId, "Network.setBypassServiceWorker", { bypass: true }).catch(err => log("service worker bypass not available:", err.message));
  await cdpTo(tabId, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }).catch(err => log("frames / workers not covered:", err.message));
}
async function netDisableOn(s, tabId) {
  if (!tabId) return;
  for (const sessionId of s.net.children.get(tabId) || []) await cdpOn({ tabId, sessionId }, "Fetch.disable").catch(() => {});
  s.net.children.delete(tabId);
  if (s.net.onTab === tabId) s.net.onTab = null;
  await cdpTo(tabId, "Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
  await cdpTo(tabId, "Network.setBypassServiceWorker", { bypass: false }).catch(() => {});
  await cdpTo(tabId, "Fetch.disable").catch(() => {});
}

// Makes the controlled tab use the chosen route. Safe to call at any time (does nothing when already right).
async function netApply(s) {
  if (session !== s) return;
  const tabId = s.tabId;
  if (s.net.onTab && s.net.onTab !== tabId) await netDisableOn(s, s.net.onTab);
  if (!tabId) return;
  if (netOn(s)) { if (s.net.onTab !== tabId) await netEnableOn(s, tabId); }
  else if (s.net.onTab === tabId) await netDisableOn(s, tabId);
}
// A tab whose route just changed is loaded again (see "Page reloads" above).
async function netReloadIfPending(s) {
  const tabId = s.net.reloadTab;
  s.net.reloadTab = null;
  if (tabId && session === s && tabId === s.tabId && s.net.onTab === tabId) await cdpTo(tabId, "Page.reload", {}).catch(() => {});
}
// The participant picked a route. The page is loaded again so the website sees the new address right away.
async function netSetMode(s, mode) {
  if (mode !== "owner" && mode !== "participant") throw new Error("Unknown network route.");
  const changed = s.net.mode !== mode;
  s.net.mode = mode;
  await enqueue(s, () => netApply(s));
  if (changed && session === s) {
    if (mode === "owner") { netFailAll(s, "aborted"); s.net.relayed.clear(); }
    s.net.reloadTab = null;
    if (s.tabId) await cdpTo(s.tabId, "Page.reload", { ignoreCache: true }).catch(() => {});
  }
  log("network route:", mode);
  pushNet(s);
  return netState(s);
}

function netFailAll(s, reason) {
  for (const id of [...s.net.pending.keys()]) netAnswer(s, id, { error: "stopped", reason });
}

// Cookies of the owner's Chrome that this request would carry (the same rules Chrome applies, simplified).
async function netCookieHeader(s, source, params) {
  const url = params.request.url;
  let list;
  try { list = (await cdpTo(source.tabId, "Network.getCookies", { urls: [url] })).cookies || []; } catch { return ""; }
  if (!list.length) return "";
  const u = new URL(url);
  const topNav = params.resourceType === "Document" && !source.sessionId && (!s.mainFrameId || params.frameId === s.mainFrameId);
  let topHost = u.hostname;
  if (!topNav) { const t = await getTab(source.tabId); try { topHost = new URL(tabUrl(t || {})).hostname; } catch {} }
  const sameSite = siteOf(u.hostname) === siteOf(topHost);
  const secureCtx = u.protocol === "https:";
  return list.filter(c => {
    if (c.secure && !secureCtx) return false;
    if (!sameSite && c.sameSite !== "None") return false;
    if (c.partitionKey) {
      const key = typeof c.partitionKey === "string" ? c.partitionKey : c.partitionKey.topLevelSite;
      try { if (siteOf(new URL(key).hostname) !== siteOf(topHost)) return false; } catch { return false; }
    }
    return true;
  }).map(c => c.name + "=" + c.value).join("; ");
}

function netOnPaused(s, source, params) {
  const target = source.sessionId ? { tabId: source.tabId, sessionId: source.sessionId } : { tabId: source.tabId };
  const requestId = params.requestId;
  const direct = () => cdpOn(target, "Fetch.continueRequest", { requestId }).catch(() => {});
  const req = params.request || {};
  if (!s || session !== s || source.tabId !== s.net.onTab || !netWanted(s)) return void direct();
  if (!isWebUrl(req.url) || isLocalAddress(req.url) || isCloudDeskTab(req.url, s.hostUrl) || isCloudDeskTab(req.url, s.server)) return void direct();
  const fail = reason => cdpOn(target, "Fetch.failRequest", { requestId, errorReason: FAIL_REASONS[reason] || "Failed" }).catch(() => {});
  if (s.net.pending.size >= NET_MAX_PENDING) return void fail("refused");
  const body = Array.isArray(req.postDataEntries) ? req.postDataEntries.map(e => (e && e.bytes) || "").filter(Boolean)
    : (typeof req.postData === "string" && req.postData ? [btoa(unescape(encodeURIComponent(req.postData)))] : []);
  if (body.reduce((n, b) => n + b.length, 0) > NET_MAX_UPLOAD_B64) return void fail("blocked");
  const id = "n" + (++s.net.seq);
  s.net.pending.set(id, { target, requestId, at: Date.now() });
  netCookieHeader(s, source, params).then(cookie => {
    if (session !== s || !s.net.pending.has(id)) return;
    pushToHost(s, { type: "net", id, req: { url: req.url, method: req.method || "GET", headers: req.headers || {}, cookie, body, kind: params.resourceType || "" } });
  });
}

// The answer from the participant (through the owner's meeting page).
async function netAnswer(s, id, res) {
  const p = s.net.pending.get(id);
  if (!p) return { known: false };
  s.net.pending.delete(id);
  const status = Number(res && res.status);
  if (!res || res.error || !Number.isInteger(status) || status < 200 || status > 599) {
    await cdpOn(p.target, "Fetch.failRequest", { requestId: p.requestId, errorReason: FAIL_REASONS[res && res.reason] || "ConnectionFailed" }).catch(() => {});
    return { known: true, ok: false };
  }
  const headers = (Array.isArray(res.headers) ? res.headers : [])
    .filter(h => h && typeof h.name === "string" && typeof h.value === "string" && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(h.name))
    .filter(h => !/^(content-encoding|content-length|transfer-encoding|connection|keep-alive)$/i.test(h.name))
    .slice(0, 200)
    .map(h => ({ name: h.name, value: h.value.replace(/[\r\n]+/g, " ") }));
  try {
    await cdpOn(p.target, "Fetch.fulfillRequest", { requestId: p.requestId, responseCode: status, responseHeaders: headers, body: typeof res.body === "string" ? res.body : "" });
    return { known: true, ok: true };
  } catch (err) {
    await cdpOn(p.target, "Fetch.failRequest", { requestId: p.requestId, errorReason: "Failed" }).catch(() => {});
    return { known: true, ok: false };
  }
}

// chrome.debugger events of the network route. Returns true when the event was handled here.
function netEvent(source, method, params) {
  const s = session;
  if (method === "Fetch.requestPaused") { netOnPaused(s, source, params); return true; }
  if (method === "Target.attachedToTarget") {
    // A frame from another site or a worker of the controlled page started (paused until we let it run).
    const child = { tabId: source.tabId, sessionId: params.sessionId };
    (async () => {
      if (s && session === s && source.tabId === s.net.onTab && netOn(s) && NET_CHILD_TYPES.has(params.targetInfo && params.targetInfo.type)) {
        try {
          await cdpOn(child, "Fetch.enable", FETCH_ALL);
          if (!s.net.children.has(source.tabId)) s.net.children.set(source.tabId, new Set());
          s.net.children.get(source.tabId).add(params.sessionId);
          await cdpOn(child, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }).catch(() => {});
        } catch (err) { log("could not cover a frame / worker:", err.message); }
      }
      cdpOn(child, "Runtime.runIfWaitingForDebugger").catch(() => {});
    })();
    return true;
  }
  if (method === "Target.detachedFromTarget") {
    if (s) { const set = s.net.children.get(source.tabId); if (set) set.delete(params.sessionId); }
    return true;
  }
  return false;
}

// Called when Chrome detached from a tab: its interception is gone with it.
function netDetached(s, tabId) {
  if (!s) return;
  s.net.children.delete(tabId);
  if (s.net.onTab === tabId) s.net.onTab = null;
}

// Requests nobody answered in time fail (never silently fall back to the owner's connection).
setInterval(() => {
  const s = session;
  if (!s || !s.net.pending.size) return;
  const now = Date.now();
  for (const [id, p] of [...s.net.pending]) if (now - p.at > NET_TIMEOUT_MS) netAnswer(s, id, { error: "timeout", reason: "timeout" });
}, 5000);

/* ================================================================== PARTICIPANT side (the Chrome in control) */

let relay = null;                                 // { tabId } = the CloudDesk meeting tab that switched relaying on
let relayRuleId = 1;
const headerWaiters = new Map();                  // url -> [{ resolve }] (one request per URL at a time)
const urlChains = new Map();                      // url -> promise (serialises requests to the same URL)

function setRelay(on, tab) {
  relay = on ? { tabId: tab.id } : null;
  log("participant relay", on ? "on" : "off");
  return { relay: !!relay, version: VERSION };
}
function requireRelay(sender) {
  if (!relay || !sender.tab || sender.tab.id !== relay.tabId) throw new Error("\"My IP\" is not switched on in this meeting tab.");
}
chrome.tabs.onRemoved.addListener(tabId => { if (relay && relay.tabId === tabId) relay = null; });

// Start clean: no header rule of an earlier run may stay behind.
try {
  chrome.declarativeNetRequest.getSessionRules(rules => {
    const ids = (rules || []).map(r => r.id);
    if (ids.length) chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids }, () => void chrome.runtime.lastError);
  });
} catch {}

// The real status line and headers (incl. Set-Cookie and redirect Location), which fetch() does not expose.
try {
  chrome.webRequest.onHeadersReceived.addListener(d => {
    const list = headerWaiters.get(d.url);
    if (list && list.length && !list[0].got) { list[0].got = true; list[0].resolve({ status: d.statusCode, headers: d.responseHeaders || [] }); }
  }, { urls: ["<all_urls>"], tabId: -1 }, ["responseHeaders", "extraHeaders"]);
} catch (err) { console.warn("[CloudDesk] response headers are not available:", err.message); }

const b64FromBytes = bytes => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(s);
};
function bytesFromB64List(list) {
  const parts = list.map(b => Uint8Array.from(atob(b), c => c.charCodeAt(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let k = 0;
  for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Headers fetch() may not set itself; a short-lived rule sets them on exactly this request.
const RULE_HEADERS = ["cookie", "origin", "referer", "user-agent", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"];
async function addHeaderRule(url, set) {
  if (!set.length) return 0;
  const id = relayRuleId++;
  const base = { id, priority: 1, action: { type: "modifyHeaders", requestHeaders: set } };
  const tries = [
    { regexFilter: "^" + escapeRe(url) + "$", tabIds: [chrome.tabs.TAB_ID_NONE] },
    { urlFilter: "|" + url.slice(0, 1500).replace(/[|^*]/g, "*"), tabIds: [chrome.tabs.TAB_ID_NONE] }
  ];
  for (const condition of tries) {
    try { await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ ...base, condition }] }); return id; } catch {}
  }
  // A header Chrome does not allow to change: try again with the ones it always allows.
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ ...base, action: { ...base.action, requestHeaders: set.filter(h => !h.header.startsWith("sec-")) }, condition: tries[1] }] });
    return id;
  } catch (err) { log("request headers could not be set:", err.message); return 0; }
}

async function relayFetch(q) {
  let url;
  try { url = new URL(String(q.url)).href; } catch { return { error: "bad url", reason: "blocked" }; }
  if (!isWebUrl(url)) return { error: "Only web addresses can be loaded.", reason: "blocked" };
  if (isLocalAddress(url)) return { error: "Local network addresses are not loaded through the participant.", reason: "blocked" };
  const prev = urlChains.get(url) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => relayFetchNow(url, q));
  urlChains.set(url, run);
  run.finally(() => { if (urlChains.get(url) === run) urlChains.delete(url); });
  return run;
}

async function relayFetchNow(url, q) {
  const method = String(q.method || "GET").toUpperCase().slice(0, 16);
  const given = {};
  for (const [k, v] of Object.entries(q.headers || {})) if (typeof v === "string") given[k.toLowerCase()] = v;
  if (q.cookie) given.cookie = String(q.cookie);
  const set = RULE_HEADERS.filter(h => given[h]).map(h => ({ header: h, operation: "set", value: given[h] }));
  const headers = {};
  for (const [k, v] of Object.entries(given)) {
    if (RULE_HEADERS.includes(k) || k.startsWith("sec-") || k.startsWith("proxy-")) continue;
    if (/^(host|connection|content-length|accept-encoding|keep-alive|transfer-encoding|te|trailer|upgrade|expect|via|date|if-none-match|if-modified-since|cookie2|dnt)$/.test(k)) continue;
    headers[k] = v;
  }
  const ruleId = await addHeaderRule(url, set);
  const waiter = {};
  const gotHeaders = new Promise(resolve => { waiter.resolve = resolve; });
  if (!headerWaiters.has(url)) headerWaiters.set(url, []);
  headerWaiters.get(url).push(waiter);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NET_FETCH_TIMEOUT_MS);
  try {
    const hasBody = Array.isArray(q.body) && q.body.length && !/^(GET|HEAD)$/.test(method);
    const r = await fetch(url, { method, headers, body: hasBody ? bytesFromB64List(q.body) : undefined, credentials: "omit", redirect: "manual", cache: "no-store", signal: ctrl.signal, referrerPolicy: "no-referrer" });
    let bytes = new Uint8Array(0);
    if (r.type !== "opaqueredirect" && r.body) {
      const reader = r.body.getReader();
      const chunks = []; let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > NET_MAX_RESPONSE) { ctrl.abort(); return { error: "The response is larger than 25 MB.", reason: "blocked" }; }
        chunks.push(value);
      }
      bytes = new Uint8Array(n); let k = 0;
      for (const c of chunks) { bytes.set(c, k); k += c.length; }
    }
    const raw = await Promise.race([gotHeaders, new Promise(res => setTimeout(() => res(null), 2000))]);
    if (!raw && r.type === "opaqueredirect") return { error: "The redirect could not be read.", reason: "failed" };
    const status = raw ? raw.status : r.status;
    const list = raw ? raw.headers.map(h => ({ name: h.name, value: h.value || "" })) : [...r.headers].map(([name, value]) => ({ name, value }));
    return { status, headers: list.filter(h => !/^(content-encoding|content-length|transfer-encoding)$/i.test(h.name)), body: b64FromBytes(bytes) };
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    return { error: aborted ? "The website did not answer in time." : "The website could not be reached from the participant's connection.", reason: aborted ? "timeout" : "failed" };
  } finally {
    clearTimeout(timer);
    const list = headerWaiters.get(url);
    if (list) { const i = list.indexOf(waiter); if (i >= 0) list.splice(i, 1); if (!list.length) headerWaiters.delete(url); }
    if (ruleId) chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
  }
}
