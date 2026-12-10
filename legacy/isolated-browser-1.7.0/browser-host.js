/*
 * CloudDesk Browser Access - isolated browser sessions (runs inside the CloudDesk server, no extension, no agent)
 *
 * Every accepted Browser Access request gets its OWN browser:
 *   - a separate headless Chrome / Edge process with a brand-new, empty, temporary profile
 *     (no cookies, logins, saved passwords, history or extensions of anybody's real browser),
 *   - its own tabs, navigation history and cookies; nothing is shared with other meetings or sessions,
 *   - bound to: meeting code, session id, owner (user + participant), controller (user + participant), the grant,
 *   - deleted completely (process killed, profile folder removed) when the session ends.
 *
 * All web traffic of these browsers goes through a small filtering proxy in this file. It refuses private and
 * local network addresses (localhost, 127.x, 10.x, 192.168.x, ...), so a participant cannot use the session to
 * reach the CloudDesk server itself, the server computer's local services or its local network.
 * Downloads, file uploads and local files (file://) are not available inside a session.
 *
 * The participant sees the session as pictures (Page.startScreencast) and sends mouse / keyboard / navigation
 * commands; the server routes every command only to the session it was authorised for (see server.js).
 */
const { spawn, execFileSync } = require("child_process");
const { EventEmitter } = require("events");
const crypto = require("crypto");
const dns = require("dns").promises;
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

const WIDTH = 1280, HEIGHT = 800;
const MAX_TABS = 8;
const IDLE_MS = Number(process.env.BROWSER_SESSION_IDLE_MS || 90000);       // nobody connected for this long -> end
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const LEVELS = [
  { quality: 75, fps: 30 },
  { quality: 62, fps: 24 },
  { quality: 50, fps: 15 },
  { quality: 40, fps: 10 }
];
const log = (...a) => console.log("[browser]", ...a);       // never logs addresses, page content or input

/* ------------------------------------------------------------------ configuration */

function maxSessions() { return Math.max(1, Number(process.env.BROWSER_SESSION_MAX || 6)); }

// TESTING ONLY: "name:ip,name:ip" lets automated tests reach local test sites under fake public names.
function testHosts() {
  const map = new Map();
  for (const part of String(process.env.BROWSER_SESSION_TEST_HOSTS || "").split(",")) {
    const [h, ip] = part.split(":").map(s => (s || "").trim().toLowerCase());
    if (h && ip && net.isIP(ip)) map.set(h, ip);
  }
  return map;
}

function findBrowser() {
  const fromEnv = process.env.BROWSER_SESSION_CHROME;
  if (fromEnv) return fs.existsSync(fromEnv) ? fromEnv : "";
  const env = process.env;
  const candidates = process.platform === "win32" ? [
    path.join(env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe")
  ] : process.platform === "darwin" ? [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium"
  ] : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/snap/bin/chromium"];
  return candidates.find(p => p && fs.existsSync(p)) || "";
}

let versionCache = null;
function browserInfo() {
  const exe = findBrowser();
  if (!exe) return { available: false, reason: "No Google Chrome or Microsoft Edge was found on the CloudDesk server computer. Install one of them, or set BROWSER_SESSION_CHROME in backend/.env to the browser's .exe path." };
  if (!versionCache || versionCache.exe !== exe) {
    let version = "";
    if (process.platform !== "win32") { try { version = execFileSync(exe, ["--version"], { timeout: 5000 }).toString().trim(); } catch {} }
    versionCache = { exe, version };
  }
  return { available: true, browser: path.basename(exe), version: versionCache.version, active: sessions.size, max: maxSessions() };
}

/* ------------------------------------------------------------------ network filter (forward proxy) */

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

// Resolves the host ONCE here and connects to exactly that address (no DNS rebinding between check and use).
async function allowedAddress(host) {
  host = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  const test = testHosts().get(host);
  if (test) return test;
  if (process.env.BROWSER_SESSION_ALLOW_PRIVATE === "1") {
    if (net.isIP(host)) return host;
    return (await dns.lookup(host)).address;
  }
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("blocked");
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error("blocked"); return host; }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error("blocked");
  return addrs[0].address;
}

const BLOCKED_PAGE = "<!doctype html><meta charset=utf-8><title>Blocked by CloudDesk</title><body style=\"font-family:sans-serif;padding:40px;color:#333\"><h2>Blocked by CloudDesk</h2><p>Browser Access cannot open local or private network addresses (for example localhost, 127.0.0.1, 192.168.x.x). Only public websites are available in this session.</p></body>";

let proxy = null;
function startProxy() {
  if (proxy) return proxy.ready;
  const server = http.createServer(async (req, res) => {
    let u;
    try { u = new URL(req.url); } catch { res.writeHead(400); return res.end(); }
    let ip;
    try { ip = await allowedAddress(u.hostname); } catch {
      res.writeHead(403, { "content-type": "text/html; charset=utf-8" }); return res.end(BLOCKED_PAGE);
    }
    const headers = { ...req.headers };
    delete headers["proxy-connection"]; delete headers["proxy-authorization"];
    const up = http.request({ host: ip, port: u.port || 80, method: req.method, path: u.pathname + u.search, headers, setHost: false }, r => {
      res.writeHead(r.statusCode || 502, r.rawHeaders);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on("connect", async (req, client, head) => {
    const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(req.url || "");
    let ip = null;
    if (m) { try { ip = await allowedAddress(m[1]); } catch {} }
    if (!ip) { client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); return; }
    const up = net.connect(Number(m[2]), ip, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length) up.write(head);
      up.pipe(client); client.pipe(up);
    });
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  server.on("clientError", (e, s) => s.destroy());
  proxy = { server, ready: new Promise(r => server.listen(0, "127.0.0.1", () => r(server.address().port))) };
  server.unref();
  return proxy.ready;
}

/* ------------------------------------------------------------------ one browser process (CDP over a pipe) */

class ChromeProcess extends EventEmitter {
  async launch() {
    const exe = findBrowser();
    if (!exe) throw new Error(browserInfo().reason);
    const port = await startProxy();
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "clouddesk-session-"));
    const args = [
      "--headless=new", "--remote-debugging-pipe", "--user-data-dir=" + this.dir,
      "--no-first-run", "--no-default-browser-check", "--disable-default-apps", "--disable-sync", "--disable-extensions",
      "--disable-background-networking", "--disable-component-update", "--disable-domain-reliability",
      "--password-store=basic", "--use-mock-keychain", "--mute-audio", "--hide-crash-restore-bubble",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=Translate,MediaRouter,OptimizationHints",
      `--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>",
      `--window-size=${WIDTH},${HEIGHT}`, "about:blank"
    ];
    if (process.platform === "linux" && process.getuid && process.getuid() === 0) args.unshift("--no-sandbox");
    this.proc = spawn(exe, args, { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });
    this.stderr = "";
    this.proc.stderr.on("data", d => { this.stderr = (this.stderr + d).slice(-2000); });
    this.id = 0; this.pending = new Map(); this.buf = "";
    this.proc.stdio[4].on("data", d => this.onData(d));
    this.proc.stdio[3].on("error", () => {});
    this.proc.on("exit", () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error("The isolated browser stopped."));
      this.pending.clear();
      this.emit("exit");
      this.cleanup();
    });
    this.proc.on("error", err => { this.startError = err; });
    const v = await this.send("Browser.getVersion", {}, undefined, 20000).catch(err => {
      throw new Error("The isolated browser could not start (" + (this.startError ? this.startError.message : err.message) + ").");
    });
    return v.product;
  }
  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf("\0")) >= 0) {
      let m; try { m = JSON.parse(this.buf.slice(0, i)); } catch { m = null; }
      this.buf = this.buf.slice(i + 1);
      if (!m) continue;
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id); clearTimeout(p.timer);
        if (m.error) p.reject(new Error(m.error.message || "CDP error")); else p.resolve(m.result || {});
      } else if (m.method) this.emit("event", m);
    }
  }
  send(method, params = {}, sessionId, timeout = 15000) {
    if (this.closed || !this.proc) return Promise.reject(new Error("The isolated browser stopped."));
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + " timed out")); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0"); }
      catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }
  kill() {
    if (this.proc && !this.closed) { try { this.proc.kill(); } catch {} setTimeout(() => { try { this.proc.kill("SIGKILL"); } catch {} }, 3000).unref(); }
    else this.cleanup();
  }
  cleanup() {
    if (!this.dir) return;
    const dir = this.dir;
    this.dir = null;
    const rm = n => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { if (n > 0) setTimeout(() => rm(n - 1), 1000).unref(); } };
    rm(5);                                                   // Windows keeps files locked for a moment after exit
  }
}

/* ------------------------------------------------------------------ helpers shared with the old extension */

const clamp01 = n => { const v = Number(n); return Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0; };
const clampDelta = n => { const v = Number(n); return Number.isFinite(v) ? Math.max(-5000, Math.min(5000, v)) : 0; };
const MOD_MASK = m => (Number(m) || 0) & 15;
const BUTTON_BIT = { left: 1, right: 2, middle: 4 };
const DANGEROUS_SCHEME = /^(javascript|data|file|chrome|chrome-extension|edge|about|view-source|blob|vbscript|devtools|filesystem):/i;

function toSafeUrl(q) {
  let s = String(q || "").trim().slice(0, 2000);
  if (!s) throw new Error("Enter an address first.");
  if (DANGEROUS_SCHEME.test(s)) throw new Error("Only web addresses (http or https) can be opened.");
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(s)) s = "http://" + s;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    s = /^[^\s/]+\.[^\s/]+(\/.*)?$/.test(s) ? "https://" + s : "https://www.google.com/search?q=" + encodeURIComponent(s);
  }
  const u = new URL(s);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only web addresses (http or https) can be opened.");
  return u.href;
}

/* ------------------------------------------------------------------ a Browser Access session */

const sessions = new Map();      // id -> BrowserSession

class BrowserSession extends EventEmitter {
  constructor(opts) {
    super();
    this.id = crypto.randomUUID();
    this.meetingCode = opts.meetingCode;
    this.grantKey = opts.grantKey;
    this.owner = { userId: String(opts.owner.userId), pid: String(opts.owner.pid), name: String(opts.owner.name || "").slice(0, 80) };
    this.controller = { userId: String(opts.controller.userId), pid: String(opts.controller.pid), name: String(opts.controller.name || "").slice(0, 80) };
    this.startUrl = opts.startUrl || "";
    this.state = "starting";
    this.createdAt = Date.now();
    this.lastViewerAt = Date.now();
    this.tabs = new Map();         // tabId(number) -> { tabId, targetId, sid, title, url }
    this.bySid = new Map();        // cdp sessionId -> tab
    this.tabSeq = 0;
    this.active = null;
    this.viewers = new Set();
    this.frame = null;             // newest picture { seq, data, w, h }
    this.seq = 0;
    this.level = 1;
    this.lastAckAt = 0;
    this.queue = Promise.resolve();
    this.pressedKeys = new Map();
    this.pressedButtons = new Map();
    this.click = null;
    this.viewport = { w: WIDTH, h: HEIGHT };
    this.endReason = "";
  }

  get ended() { return this.state === "ended"; }

  info() {
    return { id: this.id, meetingCode: this.meetingCode, state: this.state, owner: { pid: this.owner.pid, name: this.owner.name }, controller: { pid: this.controller.pid, name: this.controller.name }, createdAt: this.createdAt };
  }

  async start() {
    try {
      this.chrome = new ChromeProcess();
      this.product = await this.chrome.launch();
      if (this.ended) { this.chrome.kill(); return; }
      this.chrome.on("event", m => this.onEvent(m));
      this.chrome.on("exit", () => { if (!this.ended) this.end("The isolated browser stopped unexpectedly.", "failed"); });
      await this.chrome.send("Target.setDiscoverTargets", { discover: true });
      await this.chrome.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {});
      const pages = (await this.chrome.send("Target.getTargets")).targetInfos.filter(t => t.type === "page");
      const first = pages[0] ? await this.adopt(pages[0].targetId) : await this.newTab();
      await this.activate(first.tabId);
      if (this.startUrl) await this.navigate("go", this.startUrl).catch(err => this.notice(err.message));
      else await this.chrome.send("Page.navigate", { url: "data:text/html,<title>New tab</title><body style='font-family:sans-serif;color:%23555;padding:40px'><h2>Private Browser Access session</h2><p>Type a web address in the address bar above.</p></body>" }, first.sid).catch(() => {});
      this.setState("live");
      log("session started", this.id.slice(0, 8), "for meeting", this.meetingCode);
    } catch (err) {
      log("session could not start:", err.message);
      this.end("The isolated browser could not start: " + err.message, "failed");
    }
  }

  setState(state, detail = "") {
    if (this.ended || this.state === state) return;
    this.state = state;
    this.broadcast("state", { state, detail });
  }

  notice(text) { this.broadcast("notice", { text: String(text || "").slice(0, 300) }); }

  /* --- viewers (owner and controller) --- */
  addViewer(v) {
    v.busy = false; v.pending = null; v.sent = 0; v.drops = 0;
    this.viewers.add(v);
    this.lastViewerAt = Date.now();
    this.write(v, "state", { state: this.state, detail: "" });
    this.write(v, "tabs", this.tabList());
    if (v.frames && this.frame) this.sendFrame(v, this.frame);
    return () => { this.viewers.delete(v); this.lastViewerAt = Date.now(); };
  }
  write(v, event, data) {
    if (v.closed) return true;
    const ok = v.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (!ok && !v.busy) {
      v.busy = true;
      v.onDrain(() => { v.busy = false; if (v.pending) { const f = v.pending; v.pending = null; this.sendFrame(v, f); } });
    }
    return ok;
  }
  sendFrame(v, f) {
    if (!v.frames) return;
    if (v.busy) { if (v.pending) v.drops++; v.pending = f; return; }     // newest picture wins on a slow connection
    v.sent++;
    this.write(v, "frame", f);
  }
  broadcast(event, data) { for (const v of this.viewers) this.write(v, event, data); }
  pushFrame(data, w, h) {
    this.frame = { seq: ++this.seq, data, w, h };
    for (const v of this.viewers) this.sendFrame(v, this.frame);
  }

  /* --- tabs --- */
  // Idempotent: the "target created" event and our own createTarget can both ask for the same tab.
  adopt(targetId) {
    for (const t of this.tabs.values()) if (t.targetId === targetId) return Promise.resolve(t);
    this.adopting = this.adopting || new Map();
    if (!this.adopting.has(targetId)) {
      const p = this.attachTab(targetId).finally(() => this.adopting.delete(targetId));
      this.adopting.set(targetId, p);
    }
    return this.adopting.get(targetId);
  }
  async attachTab(targetId) {
    if (this.tabs.size >= MAX_TABS) { this.chrome.send("Target.closeTarget", { targetId }).catch(() => {}); throw new Error("At most " + MAX_TABS + " tabs can be open in Browser Access."); }
    const { sessionId } = await this.chrome.send("Target.attachToTarget", { targetId, flatten: true });
    const tab = { tabId: ++this.tabSeq, targetId, sid: sessionId, title: "New tab", url: "" };
    this.tabs.set(tab.tabId, tab);
    this.bySid.set(sessionId, tab);
    const s = sessionId;
    await this.chrome.send("Page.enable", {}, s);
    await this.chrome.send("Inspector.enable", {}, s).catch(() => {});
    await this.chrome.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false }, s).catch(() => {});
    await this.chrome.send("Emulation.setFocusEmulationEnabled", { enabled: true }, s).catch(() => {});
    await this.chrome.send("Page.setInterceptFileChooserDialog", { enabled: true }, s).catch(() => {});
    this.pushTabs();
    return tab;
  }
  async newTab(url) {
    if (this.tabs.size >= MAX_TABS) throw new Error("At most " + MAX_TABS + " tabs can be open in Browser Access.");
    const { targetId } = await this.chrome.send("Target.createTarget", { url: "about:blank" });
    const tab = await this.adopt(targetId);
    if (url) await this.chrome.send("Page.navigate", { url }, tab.sid);
    return tab;
  }
  async activate(tabId) {
    const tab = this.tabs.get(Number(tabId));
    if (!tab) throw new Error("That tab is not part of this session.");
    if (this.active && this.active !== tab) {
      await this.chrome.send("Page.stopScreencast", {}, this.active.sid).catch(() => {});
      await this.releaseAll();
    }
    this.active = tab;
    await this.startScreencast();
    this.snapshot();
    this.pushTabs();
  }
  async startScreencast() {
    if (!this.active) return;
    const L = LEVELS[this.level];
    await this.chrome.send("Page.startScreencast", { format: "jpeg", quality: L.quality, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 }, this.active.sid).catch(() => {});
  }
  async snapshot() {
    const tab = this.active;
    if (!tab || this.ended) return;
    try {
      const r = await this.chrome.send("Page.captureScreenshot", { format: "jpeg", quality: LEVELS[this.level].quality }, tab.sid);
      if (this.active === tab) this.pushFrame(r.data, WIDTH, HEIGHT);
    } catch {}
  }
  tabList() {
    return { tabs: [...this.tabs.values()].map(t => ({ id: t.tabId, title: t.title || "New tab", url: t.url && !t.url.startsWith("data:") ? t.url : "", active: t === this.active })), activeId: this.active ? this.active.tabId : null };
  }
  pushTabs() { this.broadcast("tabs", this.tabList()); }
  async refreshTitle(tab) {
    try {
      const { targetInfo } = await this.chrome.send("Target.getTargetInfo", { targetId: tab.targetId });
      const title = String(targetInfo.title || "").slice(0, 120), url = String(targetInfo.url || "").slice(0, 500);
      if (title !== tab.title || url !== tab.url) { tab.title = title; tab.url = url; this.pushTabs(); }
    } catch {}
  }
  async closeTab(tabId) {
    const tab = this.tabs.get(Number(tabId));
    if (!tab) throw new Error("That tab is not part of this session.");
    if (this.tabs.size === 1) throw new Error("This is the last tab. Use End Access to stop.");
    await this.chrome.send("Target.closeTarget", { targetId: tab.targetId });
  }
  forgetTab(tab) {
    this.tabs.delete(tab.tabId);
    this.bySid.delete(tab.sid);
    if (this.active === tab) {
      this.active = null;
      const next = [...this.tabs.values()].pop();
      if (next) this.activate(next.tabId).catch(() => {});
      else if (!this.ended) this.newTab().then(t => this.activate(t.tabId)).catch(() => {});
    }
    this.pushTabs();
  }

  /* --- events from the browser --- */
  onEvent(m) {
    const p = m.params || {};
    if (!m.sessionId) {
      if (m.method === "Target.targetCreated" && p.targetInfo.type === "page" && this.state !== "starting") {
        // a new tab in THIS session's own browser: a popup, a target=_blank link (also "noopener"), or a tab we opened
        const known = [...this.tabs.values()].some(t => t.targetId === p.targetInfo.targetId);
        if (!known) this.adopt(p.targetInfo.targetId).then(t => this.activate(t.tabId)).catch(err => this.notice(err.message));
      } else if (m.method === "Target.targetInfoChanged" && p.targetInfo.type === "page") {
        for (const t of this.tabs.values()) if (t.targetId === p.targetInfo.targetId) {
          t.title = String(p.targetInfo.title || "").slice(0, 120); t.url = String(p.targetInfo.url || "").slice(0, 500);
          this.pushTabs();
        }
      } else if (m.method === "Target.targetDestroyed") {
        for (const t of [...this.tabs.values()]) if (t.targetId === p.targetId) this.forgetTab(t);
      }
      return;
    }
    const tab = this.bySid.get(m.sessionId);
    if (!tab) return;
    switch (m.method) {
      case "Page.screencastFrame": {
        const sid = m.sessionId;
        const now = Date.now();
        const wait = Math.max(0, Math.round(1000 / LEVELS[this.level].fps) - (now - this.lastAckAt));
        this.lastAckAt = now + wait;
        setTimeout(() => this.chrome && this.chrome.send("Page.screencastFrameAck", { sessionId: p.sessionId }, sid).catch(() => {}), wait);
        if (tab !== this.active) return;
        const md = p.metadata || {};
        if (md.deviceWidth && md.deviceHeight) this.viewport = { w: md.deviceWidth, h: md.deviceHeight };
        this.pushFrame(p.data, md.deviceWidth || WIDTH, md.deviceHeight || HEIGHT);
        break;
      }
      case "Page.frameNavigated":
        if (!p.frame.parentId && tab === this.active) setTimeout(() => this.snapshot(), 300);
        break;
      case "Page.domContentEventFired":
      case "Page.loadEventFired":
        this.refreshTitle(tab);
        break;
      case "Page.javascriptDialogOpening":
        this.chrome.send("Page.handleJavaScriptDialog", { accept: true, promptText: p.defaultPrompt || "" }, m.sessionId).catch(() => {});
        this.notice("The page showed a " + p.type + " message: " + String(p.message || "").slice(0, 200));
        break;
      case "Page.fileChooserOpened":
        this.notice("File uploads are not available in Browser Access (the session cannot see anybody's files).");
        break;
      case "Inspector.targetCrashed":
        this.notice("The page crashed and is being reloaded.");
        this.setState("reconnecting", "the page crashed");
        this.chrome.send("Page.reload", {}, m.sessionId).then(() => this.setState("live")).catch(() => this.setState("live"));
        break;
    }
  }

  /* --- input --- */
  enqueue(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }
  buttonsMask() { let mask = 0; for (const n of this.pressedButtons.keys()) mask |= BUTTON_BIT[n] || 0; return mask; }
  nextClickCount(button, x, y) {
    const now = Date.now(), c = this.click;
    const same = c && c.button === button && now - c.time < 500 && Math.abs(c.x - x) < 6 && Math.abs(c.y - y) < 6;
    const count = same ? Math.min(c.count + 1, 3) : 1;
    this.click = { button, time: now, x, y, count };
    return count;
  }
  async input(events) {
    if (this.state !== "live" || !this.active) return 0;
    let n = 0;
    for (const ev of events.slice(0, 60)) {
      try { await this.handleEvent(ev); n++; } catch {}
    }
    this.lastInputAt = Date.now();
    clearTimeout(this.afterInput);
    this.afterInput = setTimeout(() => { this.snapshot(); if (this.active) this.refreshTitle(this.active); }, 350);   // a fresh picture right after the participant acts
    return n;
  }
  async handleEvent(ev) {
    if (!ev || typeof ev !== "object") return;
    const sid = this.active.sid, send = (m, p) => this.chrome.send(m, p, sid);
    if (ev.k === "mouse") {
      const x = clamp01(ev.x) * this.viewport.w, y = clamp01(ev.y) * this.viewport.h, modifiers = MOD_MASK(ev.mods);
      if (ev.type === "move") return send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers, buttons: this.buttonsMask() });
      if (ev.type === "wheel") return send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: clampDelta(ev.dx), deltaY: clampDelta(ev.dy), modifiers });
      const button = ["left", "middle", "right"].includes(ev.button) ? ev.button : null;
      if (!button) return;
      if (ev.type === "down") {
        const clickCount = this.nextClickCount(button, x, y);
        this.pressedButtons.set(button, { x, y, clickCount });
        return send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: this.buttonsMask(), clickCount, modifiers });
      }
      if (ev.type === "up") {
        const held = this.pressedButtons.get(button);
        this.pressedButtons.delete(button);
        return send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: this.buttonsMask(), clickCount: held ? held.clickCount : 1, modifiers });
      }
      return;
    }
    if (ev.k === "key") {
      const code = String(ev.code || "").slice(0, 30), key = String(ev.key || "").slice(0, 20);
      if (!code && !key) return;
      const modifiers = MOD_MASK(ev.mods);
      const vk = Math.max(0, Math.min(255, Number(ev.keyCode) || 0));
      const id = code || key;
      const base = { key: key || code, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
      if (ev.type === "up") { this.pressedKeys.delete(id); return send("Input.dispatchKeyEvent", { ...base, type: "keyUp" }); }
      const ctrlOrMeta = modifiers & (2 | 4);
      const altGr = (modifiers & 3) === 3 && !(modifiers & 4);
      const printable = key.length === 1 && (!ctrlOrMeta || altGr);
      const text = printable ? key : (key === "Enter" && !ctrlOrMeta ? "\r" : "");
      const down = altGr && printable ? { ...base, modifiers: modifiers & ~3 } : base;
      this.pressedKeys.set(id, down);
      // Editing shortcuts are explicit commands, so they work the same on every host operating system.
      const cmd = ctrlOrMeta && !altGr && !(modifiers & 1) ? { a: "selectAll", c: "copy", x: "cut", z: (modifiers & 8) ? "redo" : "undo", y: "redo" }[key.toLowerCase()] : null;
      return send("Input.dispatchKeyEvent", { ...down, type: text ? "keyDown" : "rawKeyDown", text, unmodifiedText: text, autoRepeat: !!ev.repeat, ...(cmd ? { commands: [cmd] } : {}) });
    }
    if (ev.k === "text") {
      const text = String(ev.text || "").slice(0, 2000);
      if (text) return send("Input.insertText", { text });
      return;
    }
    if (ev.k === "release") return this.releaseAll();
  }
  async releaseAll() {
    if (!this.active) return;
    const sid = this.active.sid;
    for (const [id, p] of [...this.pressedKeys]) { this.pressedKeys.delete(id); await this.chrome.send("Input.dispatchKeyEvent", { ...p, type: "keyUp" }, sid).catch(() => {}); }
    for (const [b, p] of [...this.pressedButtons]) { this.pressedButtons.delete(b); await this.chrome.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: b, buttons: 0, clickCount: p.clickCount || 1 }, sid).catch(() => {}); }
  }

  /* --- navigation and tabs (from the controller) --- */
  async navigate(op, q, tabId) {
    if (this.state !== "live" && this.state !== "starting") throw new Error("The session is not ready.");
    if (op === "newTab") { const t = await this.newTab(q ? toSafeUrl(q) : ""); await this.activate(t.tabId); return; }
    if (op === "switchTab") return this.activate(tabId);
    if (op === "closeTab") return this.closeTab(tabId);
    if (!this.active) throw new Error("No tab is open.");
    const sid = this.active.sid;
    if (op === "back" || op === "forward") {
      const h = await this.chrome.send("Page.getNavigationHistory", {}, sid);
      const entry = h.entries[h.currentIndex + (op === "back" ? -1 : 1)];
      if (!entry) throw new Error("There is no page to go " + op + " to.");
      return this.chrome.send("Page.navigateToHistoryEntry", { entryId: entry.id }, sid);
    }
    if (op === "reload") return this.chrome.send("Page.reload", {}, sid);
    if (op === "go") {
      const r = await this.chrome.send("Page.navigate", { url: toSafeUrl(q) }, sid);
      if (r && r.errorText && !/ERR_ABORTED/.test(r.errorText)) this.notice("The page could not be opened (" + r.errorText + ").");
      return;
    }
    if (op === "refresh") return this.snapshot();
    throw new Error("Unknown navigation.");
  }

  async setLevel(level) {
    const L = Math.max(0, Math.min(LEVELS.length - 1, Number(level) | 0));
    if (L === this.level) return;
    this.level = L;
    if (this.active) { await this.chrome.send("Page.stopScreencast", {}, this.active.sid).catch(() => {}); await this.startScreencast(); }
  }

  // Lowers the picture quality when the controller's connection cannot keep up, raises it again when it can.
  adapt() {
    if (this.state !== "live") return;
    const v = [...this.viewers].find(x => x.role === "controller" && x.frames);
    if (!v) return;
    const { sent, drops } = v; v.sent = 0; v.drops = 0;
    if (drops > Math.max(2, sent)) { this.good = 0; if (this.level < LEVELS.length - 1) this.setLevel(this.level + 1); }
    else if (drops === 0 && sent > 3) { if (++this.good >= 3 && this.level > 0) { this.good = 0; this.setLevel(this.level - 1); } }
  }

  end(reason, kind = "revoked") {
    if (this.ended) return;
    this.state = "ended";
    this.endReason = reason || "Browser Access ended.";
    sessions.delete(this.id);
    for (const v of this.viewers) { this.write(v, "ended", { reason: this.endReason, kind }); try { v.end(); } catch {} }
    this.viewers.clear();
    clearTimeout(this.afterInput);
    if (this.chrome) this.chrome.kill();
    log("session ended", this.id.slice(0, 8), "(" + kind + ")");
    this.emit("ended", { reason: this.endReason, kind });
  }
}

/* ------------------------------------------------------------------ registry */

function createSession(opts) {
  const info = browserInfo();
  if (!info.available) throw Object.assign(new Error(info.reason), { status: 503 });
  if (sessions.size >= maxSessions()) throw Object.assign(new Error("The CloudDesk server is already running the maximum number of Browser Access sessions (" + maxSessions() + "). Try again when one has ended."), { status: 503 });
  const s = new BrowserSession(opts);
  sessions.set(s.id, s);
  s.start();
  return s;
}
const getSession = id => sessions.get(String(id || "")) || null;
function endWhere(pred, reason, kind) {
  for (const s of [...sessions.values()]) if (pred(s)) s.end(reason, kind);
}
function list() { return [...sessions.values()]; }

setInterval(() => {
  const now = Date.now();
  for (const s of [...sessions.values()]) {
    if (now - s.createdAt > MAX_AGE_MS) s.end("Browser Access ended: the 2-hour limit was reached.", "revoked");
    else if (!s.viewers.size && now - s.lastViewerAt > IDLE_MS) s.end("Browser Access ended: nobody was connected to the session.", "failed");
    else s.adapt();
  }
}, 2000).unref();

function shutdown() {
  for (const s of [...sessions.values()]) {
    const dir = s.chrome && s.chrome.dir;
    s.end("The CloudDesk server is shutting down.", "failed");
    if (s.chrome && s.chrome.proc) { try { s.chrome.proc.kill("SIGKILL"); } catch {} }
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  }
}

// Profiles left behind by a crash or a forced stop of an earlier run are removed when the server starts.
try {
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!name.startsWith("clouddesk-session-")) continue;
    const full = path.join(os.tmpdir(), name);
    if (Date.now() - fs.statSync(full).mtimeMs > 60 * 1000) fs.rmSync(full, { recursive: true, force: true });
  }
} catch {}
process.on("exit", shutdown);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { shutdown(); setTimeout(() => process.exit(0), 300); });

module.exports = { browserInfo, createSession, getSession, endWhere, list, toSafeUrl, isPrivateIp };
