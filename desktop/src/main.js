/*
 * CloudDesk desktop app.
 *
 * An installed application: the window shows the CloudDesk website from the configured server, and this process adds
 * the one thing a website cannot do, which is control the whole computer once its owner has allowed it.
 * Runs as a single instance. Closing, minimizing or reopening it never involves the installer.
 */
const { app, BrowserWindow, WebContentsView, Menu, desktopCapturer, dialog, globalShortcut, ipcMain, nativeTheme, net, powerSaveBlocker, screen, session, shell, systemPreferences } = require("electron");
const fs = require("fs");
const path = require("path");
const { HostSession } = require("./host-session");
// Desktop Access input runs in a separate utility process (input/worker.js), not on this UI thread: CloudDesk's own
// window buttons (Minimize etc.) start a Windows modal loop on this thread, which blocked the next remote event.
const inputApi = require("./input/remote");
const netproxy = require("./net/netproxy");         // Desktop Access "My IP", owner side (Windows proxy -> data channel)
const tunnel = require("./net/tunnel");             // Desktop Access "My IP", controller side (real connections here)
const relay = require("./net/relay-fetch");         // Chrome Access "My IP" when the controller uses this app
const ipInfo = require("./net/ip-info");            // this computer's IP addresses (IPv4 + IPv6 public, local network)
const deviceInfo = require("./net/device-info");    // 2.2.0: MAC address, computer name, Windows version for the online status
const { spawn, execFile } = require("child_process");

if (process.env.CLOUDDESK_USER_DATA) app.setPath("userData", process.env.CLOUDDESK_USER_DATA);                // automated tests only
if (process.env.CLOUDDESK_TEST_FAKE_MEDIA) app.commandLine.appendSwitch("use-fake-device-for-media-stream");   // automated tests only (camera/mic)
if (process.env.CLOUDDESK_TEST_FAKE_AUDIO_FILE) app.commandLine.appendSwitch("use-file-for-fake-audio-capture", process.env.CLOUDDESK_TEST_FAKE_AUDIO_FILE);   // automated tests only: a steady tone as the microphone

const STOP_HOTKEY = "Control+Alt+Shift+X";
const LOAD_TIMEOUT_MS = Number(process.env.CLOUDDESK_LOAD_TIMEOUT_MS) || 25000;   // the server must answer by then
const CONSENT_VALID_MS = 120000;
const UI = name => path.join(__dirname, "..", "ui", name);
const ICON = path.join(__dirname, "..", "build", "icon.png");
const PRELOAD = path.join(__dirname, "preload.js"), UI_PRELOAD = path.join(__dirname, "ui-preload.js");
// 2.6.0 Slate & Sage: window backgrounds = the page background of the current theme (website css/theme.css --bg), so the
// first frame never flashes another colour. Dark is the default; the overlay bar is always dark slate.
const THEME_BG = { dark: "#0f1418", light: "#eef0ef" };
const OVERLAY_BG = "#0f1418";

if (!app.requestSingleInstanceLock()) {
  app.quit();                                    // already running: the first instance comes to the front (second-instance below)
} else {
  start();
}

function start() {
  let win = null, overlay = null, picker = null, pickerState = null;
  let prepared = null;                           // the owner's native "Allow" and chosen screen, waiting for the server's approval
  let host = null;                               // { session, engine, backend, blocker }
  let settings = loadSettings();
  let setupMessage = "";
  // Dark / light mode of the app's own screens (loading, setup, picker, menus, title bar): the one chosen on the website
  // (sent by preload.js, saved in settings.json as a strictly necessary display setting); dark until one was chosen.
  const appTheme = () => (settings.theme === "light" ? "light" : "dark");
  const appBg = () => THEME_BG[appTheme()];
  nativeTheme.themeSource = appTheme();   // the screens' CSS follows it with prefers-color-scheme
  // Some laptops' graphics drivers show only an empty dark window. After that was detected once (see checkBlank),
  // CloudDesk starts without graphics acceleration; the menu can switch it back.
  if (settings.disableGpu || process.env.CLOUDDESK_DISABLE_GPU === "1") app.disableHardwareAcceleration();
  let loadTimer = null, pageLoaded = false, blankChecked = false, crashes = [];

  /* ---------- settings ---------- */
  function settingsFile() { return path.join(app.getPath("userData"), "settings.json"); }
  // Which server? 1. the address saved in this app; 2. the website the installer was downloaded from (the installer
  // reads Windows' download note and writes download-server.txt next to CloudDesk.exe - a NEWER download wins, so
  // installing from another website switches the app to it); 3. config.json (built in: BUILD-INSTALLER asks for it).
  function downloadServer() {
    try {
      const file = path.join(path.dirname(process.execPath), "download-server.txt");
      const st = fs.statSync(file);
      const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\s+/)[0];
      const u = new URL(text);
      if (!/^https?:$/.test(u.protocol)) return null;
      return { origin: u.origin, at: st.mtimeMs };
    } catch { return null; }
  }
  // The address built into this copy (config.json). Automated tests may give another one (they never use the real site).
  function builtInServer() {
    if (process.env.CLOUDDESK_USER_DATA && process.env.CLOUDDESK_TEST_BUILTIN_SERVER) return process.env.CLOUDDESK_TEST_BUILTIN_SERVER;
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config.json"), "utf8")).server || ""; } catch { return ""; }
  }
  function loadSettings() {
    if (process.env.CLOUDDESK_SERVER) return { server: process.env.CLOUDDESK_SERVER };
    let s = null;
    try { s = JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch {}
    const builtIn = { server: builtInServer() };
    s = s || { ...builtIn };
    const dl = downloadServer();
    if (dl && dl.at > (s.downloadServerAt || 0)) {
      s = { ...s, server: dl.origin, downloadServerAt: dl.at };
      try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); } catch {}
    }
    if (!s.server) s.server = builtIn.server || "";
    return s;
  }
  function saveSettings() {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  }
  const isLocalHost = h => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  const isPrivateHost = h => isLocalHost(h) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
  // https everywhere; plain http only inside this computer or the local network.
  function cleanServer(text) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text); } catch { return ""; }
    if (u.protocol === "http:" && !isPrivateHost(u.hostname)) return "";
    return u.origin;
  }
  const serverOrigin = () => cleanServer(settings.server || "");
  // 2.5.1: the installed app always reaches the CloudDesk website. An old saved address that no longer answers (a
  // dev tunnel, localhost, a test server...) is replaced by the built-in https address instead of asking for one.
  // Dev mode (not installed, or CLOUDDESK_SERVER set) keeps the address page exactly as before.
  const BUILT_IN = (() => { const o = cleanServer(builtInServer()); return o.startsWith("https:") || process.env.CLOUDDESK_USER_DATA ? o : ""; })();
  const AUTO_SERVER = !!BUILT_IN && !process.env.CLOUDDESK_SERVER && (process.env.CLOUDDESK_USER_DATA ? !!process.env.CLOUDDESK_TEST_BUILTIN_SERVER : app.isPackaged);
  const onBuiltIn = () => AUTO_SERVER && serverOrigin() === BUILT_IN;
  const fromServer = url => { try { return !!serverOrigin() && new URL(url).origin === serverOrigin(); } catch { return false; } };
  const fromAppFile = url => String(url || "").startsWith("file:") && decodeURI(url).replace(/\\/g, "/").includes("/ui/");

  /* ---------- clouddesk:// links: "Accept in the CloudDesk app" from Chrome ----------
     clouddesk://open?url=<https://server/meeting.html?room=..&handoff=..&takeover=..&accept=..>
     The installer registers the clouddesk:// scheme for this app. A running CloudDesk receives the link through
     "second-instance" (no second copy starts); a closed one starts with it on its command line. Only a meeting page
     with a one-time hand-off code is opened, and only on the configured server unless the person agrees to switch. */
  const PROTOCOL = "clouddesk";
  let pendingLink = "";
  const linkFrom = argv => (argv || []).find(a => typeof a === "string" && a.toLowerCase().startsWith(PROTOCOL + "://")) || "";
  // clouddesk://open                                   -> start / bring CloudDesk to the front (dashboard "Open Desktop App")
  // clouddesk://open?url=<server>/meeting.html?handoff= -> open that meeting, signed in (Chrome -> app hand-off)
  // clouddesk://open?url=<server>/dashboard.html?handoff= -> open the dashboard, signed in (dashboard "Open Desktop App")
  // Anything else is ignored. A page link always needs a one-time hand-off code.
  function targetFromLink(link) {
    let outer, target;
    try { outer = new URL(link); } catch { return null; }
    if (outer.protocol !== PROTOCOL + ":") return null;
    const raw = outer.searchParams.get("url");
    if (outer.hostname === "connect" || /^\/\/connect\/?$/.test(outer.pathname)) {      // "Open in the app" on the website
      const origin = cleanServer(String(outer.searchParams.get("server") || ""));
      return origin ? { connect: origin } : null;
    }
    if (raw === null) return (outer.hostname === "open" || /^\/\/open\/?$/.test(outer.pathname)) ? { launchOnly: true } : null;
    try { target = new URL(raw); } catch { return null; }
    if (!/^https?:$/.test(target.protocol) || !["/meeting.html", "/dashboard.html"].includes(target.pathname) || !target.searchParams.get("handoff")) return null;
    const origin = cleanServer(target.origin);
    return origin && origin === target.origin ? { url: target } : null;
  }
  const meetingFromLink = link => { const t = targetFromLink(link); return t && t.url ? t.url : null; };
  async function openDeepLink(link) {
    const t = targetFromLink(link);
    if (!t) return;
    if (!win) { pendingLink = link; return; }
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    if (t.launchOnly) return;                                // just brought to the front
    if (t.connect) {
      if (t.connect === serverOrigin() && pageLoaded) return;
      if (host) { dialog.showMessageBox(win, { type: "info", title: "CloudDesk", message: "Desktop Access is running right now. End it first." }); return; }
      if (serverOrigin() && t.connect !== serverOrigin()) {
        const ok = process.env.CLOUDDESK_TEST_AUTO_ALLOW === "1" ? 0 : dialog.showMessageBoxSync(win, { type: "question", buttons: ["Connect", "Cancel"], defaultId: 0, cancelId: 1, title: "CloudDesk",
          message: "Connect CloudDesk to " + t.connect + "?", detail: "CloudDesk is set to " + serverOrigin() + " now. It will use the new address from now on." });
        if (ok !== 0) return;
      }
      settings = { ...settings, server: t.connect };
      saveSettings();
      if (t.connect.startsWith("http:") && !isLocalHost(new URL(t.connect).hostname) && t.connect !== firstServer) { app.relaunch(); app.exit(0); return; }
      pageLoaded = false;
      win.loadURL(t.connect + "/");
      return;
    }
    const target = t.url;
    if (target.pathname === "/dashboard.html") {
      // the dashboard asked for the app: never leave a meeting that is open in it right now
      const cur = win.webContents.getURL();
      if (fromServer(cur) && new URL(cur).pathname === "/meeting.html") return;
    }
    if (host) { dialog.showMessageBox(win, { type: "info", title: "CloudDesk", message: "Desktop Access is running right now. End it first, then accept the new request again." }); return; }
    if (target.origin !== serverOrigin()) {
      const ok = process.env.CLOUDDESK_TEST_AUTO_ALLOW === "1" ? 0 : dialog.showMessageBoxSync(win, { type: "question", buttons: ["Open", "Cancel"], defaultId: 0, cancelId: 1, title: "CloudDesk",
        message: (target.pathname === "/meeting.html" ? "Open the meeting from " : "Open CloudDesk from ") + target.origin + "?", detail: serverOrigin() ? "CloudDesk is set to " + serverOrigin() + ". Opening this switches CloudDesk to the new server address." : "CloudDesk will use this server address from now on." });
      if (ok !== 0) return;
      settings = { ...settings, server: target.origin };
      saveSettings();
    }
    pageLoaded = false;
    win.loadURL(target.href);
  }

  // A plain-http address on the local network: camera and screen APIs need this origin to count as secure.
  const firstServer = serverOrigin();
  if (firstServer.startsWith("http:") && !isLocalHost(new URL(firstServer).hostname)) app.commandLine.appendSwitch("unsafely-treat-insecure-origin-as-secure", firstServer);

  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");   // a covered window keeps running normally
  // 2.5.1: HTTP/1.1 only. The CloudDesk server (nginx) does not offer HTTP/2 anyway, but on some networks the TLS
  // handshake of this Chromium (138) that ASKS for h2 is reset (ERR_CONNECTION_RESET on every request, so the app
  // stayed on the server-address page although the website was up). Without the h2 offer the same request works.
  app.commandLine.appendSwitch("disable-http2");
  // 2.1.1 (Desktop Access smoothness): while the owner's CloudDesk window is minimized or behind other programs - the
  // normal case while someone controls the desktop - Chromium would otherwise lower the priority of the CloudDesk page,
  // which captures and encodes the screen and passes the controller's mouse on. Keep it at normal priority.
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

  /* ---------- windows ---------- */
  function createWindow() {
    win = new BrowserWindow({
      width: 1360, height: 880, minWidth: 900, minHeight: 620, show: false, icon: ICON, autoHideMenuBar: true, backgroundColor: appBg(), title: "CloudDesk",
      webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false,
                        backgroundThrottling: false }   // keeps the meeting and picture live while other apps are in front
    });
    win.once("ready-to-show", () => win.show());
    setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); }, 6000);   // never stay invisible
    const wc = win.webContents;
    showStartupScreen(win, wc);
    wc.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
    // Another website in this window: before the CloudDesk page has loaded it means the address is not a CloudDesk
    // server (or a private dev tunnel that wants a Microsoft / GitHub sign-in) -> explain instead of an empty window.
    const offSite = (e, url) => {
      if (fromServer(url) || fromAppFile(url)) return;
      e.preventDefault();
      if (!pageLoaded) { showSetup("The address " + serverOrigin() + " sent CloudDesk to another website (" + safeHost(url) + "). A dev tunnel must allow anonymous access (devtunnel host --allow-anonymous), or enter another address."); return; }
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    };
    wc.on("will-navigate", offSite);
    wc.on("will-redirect", offSite);
    wc.on("did-start-navigation", d => {
      if (!d.isMainFrame || d.isSameDocument || !fromServer(d.url)) return;
      clearTimeout(loadTimer);
      loadTimer = setTimeout(() => {
        if (!win || win.isDestroyed() || pageLoaded) return;
        wc.stop();
        showSetup("The server " + serverOrigin() + " did not answer within " + Math.round(LOAD_TIMEOUT_MS / 1000) + " seconds. Check that it is running (and that the tunnel address has not changed), then press Connect.");
      }, LOAD_TIMEOUT_MS);
    });
    wc.on("did-navigate", (_e, url, code) => {
      if (!fromServer(url)) return;
      // A dev tunnel that is gone answers 404/502 for the whole site: the address has changed or the server is off.
      if (code >= 500 || (code === 404 && new URL(url).pathname === "/")) {
        clearTimeout(loadTimer);
        showSetup("The address " + serverOrigin() + " answered with an error (" + code + "). A dev tunnel gets a NEW address each time it starts: enter the current one, or start the server.");
      }
    });
    wc.on("did-finish-load", () => {
      const url = wc.getURL();
      if (!fromServer(url)) return;
      clearTimeout(loadTimer);
      pageLoaded = true;
      if (!blankChecked) { blankChecked = true; setTimeout(checkBlank, 5000); }
    });
    wc.on("render-process-gone", (_e, d) => {
      if (d.reason === "clean-exit") return;
      const now = Date.now();
      crashes = crashes.filter(t => now - t < 60000).concat(now);
      if (crashes.length <= 3) setTimeout(() => { if (win && !win.isDestroyed()) wc.reload(); }, 800);
      else showSetup("The CloudDesk page stopped several times. Press Connect to try again.");
    });
    wc.on("did-start-navigation", d => { if (d.isMainFrame && !d.isSameDocument && host) endHost("The owner left the meeting page.", true); });
    wc.on("render-process-gone", () => { if (host) endHost("The CloudDesk window stopped.", true); });
    wc.on("did-fail-load", (_e, code, desc, url, isMain) => {
      if (!isMain || code === -3 || !fromServer(url)) return;
      showSetup("Could not reach " + serverOrigin() + " (" + desc + "). Check that the server is running, or change the address.");
    });
    win.on("close", e => {
      if (!host) return;
      const choice = dialog.showMessageBoxSync(win, { type: "warning", buttons: ["End access and close", "Keep open"], defaultId: 1, cancelId: 1, title: "CloudDesk", message: "Someone is controlling this computer. Closing CloudDesk ends their access." });
      if (choice === 1) e.preventDefault(); else endHost("The owner closed CloudDesk.", true);
    });
    // 2.2.0 online status: before the window closes, the page tells the server it is gone (offline at once). A quit
    // can end the page before its own goodbye request leaves, so the window waits for it (at most 1.5 s).
    let presenceBye = false;
    win.on("close", e => {
      if (presenceBye || e.defaultPrevented || !win || win.isDestroyed() || !pageLoaded) return;
      presenceBye = true;
      e.preventDefault();
      const target = win;
      const done = () => { clearTimeout(t); if (target && !target.isDestroyed()) target.close(); };
      const t = setTimeout(done, 1500);
      target.webContents.executeJavaScript("window.CloudDesk && CloudDesk.presence ? CloudDesk.presence.bye('closed') : null", true).then(done, done);
    });
    win.on("closed", () => { win = null; });
    openStartPage();
  }
  /* ---------- startup screen (display only) ----------
     The window opens at once with ui/loading.html (the current design) drawn ON TOP of it, while the CloudDesk page
     loads underneath exactly as before. It goes away when the first page in the window has finished loading (the
     website, or the server-address page if the server cannot be reached). It never navigates, has no preload and no
     IPC, so connecting, hand-off and Desktop / Chrome Access are untouched. Automated tests run without it, so they
     still see exactly one page. */
  function showStartupScreen(target, mainWc) {
    if (process.env.CLOUDDESK_USER_DATA || !WebContentsView) return;
    let view;
    try {
      view = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, javascript: false, spellcheck: false } });
      view.setBackgroundColor(appBg());
      target.contentView.addChildView(view);
    } catch { return; }
    const fit = () => { try { const [width, height] = target.getContentSize(); view.setBounds({ x: 0, y: 0, width, height }); } catch {} };
    fit();
    target.on("resize", fit);
    view.webContents.loadFile(UI("loading.html")).catch(() => {});
    view.webContents.once("did-finish-load", () => { if (!target.isDestroyed() && !target.isVisible()) target.show(); });
    let done = false;
    const remove = () => {
      if (done) return; done = true;
      clearTimeout(failSafe);
      if (target.isDestroyed()) return;
      target.removeListener("resize", fit);
      try { target.contentView.removeChildView(view); } catch {}
      try { view.webContents.close(); } catch {}
    };
    const failSafe = setTimeout(remove, LOAD_TIMEOUT_MS + 10000);   // never stays up longer than the load timeout
    mainWc.once("did-finish-load", () => setTimeout(remove, 120));  // one more frame so the page is painted first
    target.once("closed", remove);
  }
  function openStartPage() {
    const link = pendingLink; pendingLink = "";
    if (link && meetingFromLink(link)) { openDeepLink(link); return; }   // a bare clouddesk://open just starts normally
    if (link) { const t = targetFromLink(link); if (t && t.connect) { setTimeout(() => openDeepLink(link), 0); } }
    if (serverOrigin()) win.loadURL(serverOrigin() + "/");
    else showSetup("");
  }
  function showSetup(message) {
    clearTimeout(loadTimer); pageLoaded = false;
    if (AUTO_SERVER && serverOrigin() !== BUILT_IN && !host) {
      settings = { ...settings, server: BUILT_IN, previousServer: serverOrigin() || settings.server || "" };
      saveSettings();
      if (win && !win.isDestroyed()) win.loadURL(BUILT_IN + "/");
      return;
    }
    if (onBuiltIn()) message = "CloudDesk cannot reach " + new URL(BUILT_IN).host + " right now. Check your internet connection - CloudDesk connects by itself as soon as it can.";
    setupMessage = message;
    if (win && !win.isDestroyed()) win.loadFile(UI("setup.html"));
    waitForServer();
  }
  // The server is not running yet / not reachable: keep checking quietly every 5 s and open it as soon as it answers,
  // so nobody has to type the address again (e.g. CloudDesk was opened before the server was started).
  let waitTimer = null;
  function waitForServer() {
    clearTimeout(waitTimer);
    const origin = serverOrigin();
    if (!origin) return;
    waitTimer = setTimeout(async () => {
      // only while the address page is showing (a failed load can briefly look "loaded", so pageLoaded is not used)
      const onSetup = () => win && !win.isDestroyed() && serverOrigin() === origin && fromAppFile(win.webContents.getURL());
      if (!onSetup()) return;
      let up = false;
      try { const r = await net.fetch(origin + "/api/health", { cache: "no-store" }); up = r.ok; } catch {}
      if (up && onSetup()) { pageLoaded = false; win.loadURL(origin + "/"); }
      else waitForServer();
    }, 5000);
  }
  const safeHost = u => { try { return new URL(u).host; } catch { return "another address"; } };
  // The page loaded but the window shows nothing at all: the graphics driver cannot draw it. Restart once without
  // graphics acceleration (remembered), instead of leaving an empty dark window.
  async function checkBlank() {
    if (!win || win.isDestroyed() || settings.disableGpu || !win.isVisible() || win.isMinimized()) return;
    let img;
    try { img = await win.webContents.capturePage(); } catch { return; }
    const blank = img.isEmpty() || (() => {
      const { width, height } = img.getSize();
      if (width < 50 || height < 50) return false;
      const bmp = img.toBitmap(); const first = bmp.readUInt32LE(0);
      for (let i = 0; i < bmp.length; i += 4 * 97) if (bmp.readUInt32LE(i) !== first) return false;
      return true;
    })();
    if (!blank) return;
    console.warn("[app] the window stays empty: restarting without graphics acceleration");
    settings = { ...settings, disableGpu: true }; saveSettings();
    app.relaunch(); app.exit(0);
  }

  function buildMenu() {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { label: "CloudDesk", submenu: [
        { label: "Change server address…", click: () => showSetup("") },
        // 2.3.1: cookie / storage choices (the same "Cookie settings" panel as the website, shown in the app window)
        { id: "cookie-settings", label: "Cookie settings…", click: () => { if (win && !win.isDestroyed()) win.webContents.executeJavaScript("window.CloudXConsent ? (window.CloudXConsent.open(), true) : false").catch(() => {}); } },
        { label: settings.disableGpu ? "Use graphics acceleration again (restarts)" : "Window empty? Restart without graphics acceleration", click: () => { settings = { ...settings, disableGpu: !settings.disableGpu }; saveSettings(); app.relaunch(); app.exit(0); } },
        { type: "separator" },
        { role: "reload" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "quit" }
      ] },
      { role: "editMenu" }
    ]));
  }

  // This computer's network identity + (when Windows allows it) its location; the location is looked up in the
  // background and cached, so a heartbeat never waits for it.
  function deviceDetails() {
    const info = deviceInfo.collect({ appVersion: app.getVersion() });
    const geo = deviceInfo.cachedLocation();
    if (geo) info.geo = geo;
    return info;
  }

  /* ---------- permissions: only the CloudDesk server, only what a meeting needs ---------- */
  function setupSession() {
    const ALLOWED = new Set(["media", "display-capture", "fullscreen", "clipboard-sanitized-write", "keyboardLock", "pointerLock", "speaker-selection"]);
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
      const ok = ALLOWED.has(permission) && fromServer(details.requestingUrl);
      if (ok && permission === "media" && process.platform === "darwin" && !prepared) {   // not for the screen capture of Desktop Access
        for (const type of details.mediaTypes || []) { try { await systemPreferences.askForMediaAccess(type === "video" ? "camera" : "microphone"); } catch {} }
      }
      callback(ok);
    });
    ses.setPermissionCheckHandler((_wc, permission, origin) => ALLOWED.has(permission) && fromServer(origin));
    // Microsoft dev tunnels show a "you are about to connect to a dev tunnel" page to browsers; the app is the
    // owner's own client, so it asks the tunnel to skip that page (documented header) for the configured server only.
    // 2.2.0: the heartbeat to the configured server also carries this computer's device details in a header added
    // here by the app itself, so the admin page gets the MAC address / computer name even if the page did not send them.
    // (One listener per session: Electron keeps only the last one.)
    ses.webRequest.onBeforeSendHeaders({ urls: ["http://*/*", "https://*/*"] }, (d, cb) => {
      const h = d.requestHeaders;
      if (fromServer(d.url)) {
        if (/\.devtunnels\.ms$/i.test(new URL(d.url).hostname)) h["X-Tunnel-Skip-AntiPhishing-Page"] = "true";
        if (/\/api\/presence\/heartbeat$/.test(new URL(d.url).pathname)) {
          try { h["X-CloudDesk-Device"] = Buffer.from(JSON.stringify(deviceDetails())).toString("base64"); } catch {}
        }
      }
      cb({ requestHeaders: h });
    });
    // The meeting's normal "Share" button.
    ses.setDisplayMediaRequestHandler(async (request, callback) => {
      let source = null;
      if (fromServer(request.securityOrigin || (request.frame && request.frame.url))) { try { source = await pickSource(["screen", "window"], "Choose what to share"); } catch {} }
      try {
        if (source) callback(process.platform === "win32" && request.audioRequested ? { video: source, audio: "loopback" } : { video: source });
        else callback({});
      } catch { /* an empty answer is how the request is refused */ }
    });
  }

  function pickSource(types, title) {
    return desktopCapturer.getSources({ types, thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false }).then(sources => new Promise(resolve => {
      if (!sources.length) return resolve(null);
      if (sources.length === 1) return resolve(sources[0]);
      if (picker) { picker.close(); }
      pickerState = { title, sources, resolve, items: sources.map(s => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL() })) };
      picker = new BrowserWindow({ width: 760, height: 560, parent: win || undefined, modal: !!win, autoHideMenuBar: true, minimizable: false, maximizable: false, title: "CloudDesk", icon: ICON,
        backgroundColor: appBg(), webPreferences: { preload: UI_PRELOAD, contextIsolation: true, sandbox: true } });
      picker.setMenu(null);
      picker.loadFile(UI("picker.html"));
      picker.on("closed", () => { picker = null; if (pickerState) { pickerState.resolve(null); pickerState = null; } });
    }));
  }

  function showOverlay(display, name) {
    closeOverlay();
    const width = 520, height = 46;
    overlay = new BrowserWindow({ width, height, x: Math.round(display.bounds.x + (display.bounds.width - width) / 2), y: display.bounds.y + 8,
      frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true, transparent: false, focusable: false, show: false, backgroundColor: OVERLAY_BG,
      webPreferences: { preload: UI_PRELOAD, contextIsolation: true, sandbox: true } });
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.loadFile(UI("overlay.html"));
    overlay.webContents.once("did-finish-load", () => { pushOverlay(name); overlay && overlay.showInactive(); });
    overlay.on("closed", () => { overlay = null; });
  }
  function pushOverlay(name) { if (overlay && host) overlay.webContents.send("ui:overlay-state", { name: name || host.name, paused: host.session.paused }); }
  function closeOverlay() { if (overlay) { overlay.destroy(); overlay = null; } }

  /* ---------- Desktop Access, owner side ---------- */
  const trusted = e => e.senderFrame && !e.senderFrame.parent && fromServer(e.senderFrame.url);
  const trustedUi = e => e.senderFrame && fromAppFile(e.senderFrame.url);
  const sendEvent = data => { if (win && !win.isDestroyed()) win.webContents.send("cd:event", data); };

  function displayRect(display) {
    return process.platform === "win32" ? screen.dipToScreenRect(null, display.bounds) : display.bounds;
  }
  function onDisplaysChanged() { if (host) { try { host.backend.refreshDisplay(); } catch {} } }

  function endHost(reason, notify) {
    const h = host;
    if (!h) return;
    host = null;
    try { h.engine.releaseAll(); } catch {}                 // nothing stays pressed on the owner's computer
    try { if (h.engine.stop) h.engine.stop(); } catch {}    // the input worker stops applying anything
    try { if (win && !win.isDestroyed()) win.webContents.send("cd:input-port-close"); } catch {}
    globalShortcut.unregister(STOP_HOTKEY);
    if (powerSaveBlocker.isStarted(h.blocker)) powerSaveBlocker.stop(h.blocker);
    closeOverlay();
    try { netproxy.setMode("owner"); } catch {}           // "My IP" ends with the session: Windows' own settings come back
    if (!h.session.ended) h.session.finish(reason, notify);
    sendEvent({ type: "stopped", reason: reason || "Desktop Access ended" });
  }
  function setPaused(paused) {
    if (!host) return false;
    host.session.paused = !!paused;
    if (paused) host.engine.releaseAll();
    if (host.engine.setPaused) host.engine.setPaused(!!paused);   // the input worker ignores input while paused
    netproxy.setPaused(!!paused);                          // while the owner has control, the owner's own connection is used
    pushOverlay();
    sendEvent({ type: "paused", paused: !!paused });
    return true;
  }

  async function macPermissionProblem() {
    if (process.platform !== "darwin") return "";
    await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});   // makes macOS list this app
    const screenOk = systemPreferences.getMediaAccessStatus("screen") === "granted";
    const inputOk = systemPreferences.isTrustedAccessibilityClient(true);                                              // true = macOS shows its own prompt
    if (screenOk && inputOk) return "";
    if (!screenOk) shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    return "macOS needs your permission first. In System Settings > Privacy & Security, turn on CloudDesk under " +
      [!screenOk && "Screen Recording", !inputOk && "Accessibility"].filter(Boolean).join(" and ") + ", restart CloudDesk, and ask them to request again.";
  }

  ipcMain.handle("cd:prepare", async (e, details) => {
    if (!trusted(e)) return { ok: false, message: "Not allowed" };
    if (host) return { ok: false, message: "Desktop Access is already running on this computer." };
    const probeError = await inputApi.probe(displayRect(screen.getPrimaryDisplay()));
    if (probeError) return { ok: false, message: probeError };
    const notReady = await inputApi.inputReady();                   // Windows: the mouse/keyboard helper must be running first
    if (notReady) return { ok: false, message: notReady };
    const problem = await macPermissionProblem();
    if (problem) return { ok: false, message: problem };

    const clip = (v, n) => String(v == null ? "" : v).replace(/[\r\n\t]+/g, " ").slice(0, n);
    const name = clip(details && details.requesterName, 80) || "A participant", email = clip(details && details.requesterEmail, 120);
    const { response } = process.env.CLOUDDESK_TEST_AUTO_ALLOW === "1" ? { response: 0 } : await dialog.showMessageBox(win, {
      type: "warning", buttons: ["Allow", "Deny"], defaultId: 1, cancelId: 1, noLink: true, title: "CloudDesk Desktop Access",
      message: name + " wants to control your entire desktop.",
      detail: (email ? email + "\n\n" : "") + "They will see your whole screen and can use your mouse and keyboard in every application. They can also ask to hear your computer's sound (you see it in the red bar and can stop it there).\n\nPress " + STOP_HOTKEY.replace(/\+/g, " + ") + " at any time to stop."
    });
    if (response !== 0) return { ok: false, denied: true };

    const source = await pickSource(["screen"], "Choose which screen to share");
    if (!source) return { ok: false, denied: true };
    const displays = screen.getAllDisplays();
    const display = displays.find(d => String(d.id) === String(source.display_id)) || screen.getPrimaryDisplay();
    const physicalWidth = Math.round(display.bounds.width * display.scaleFactor), physicalHeight = Math.round(display.bounds.height * display.scaleFactor);
    const maxWidth = Math.min(1920, physicalWidth);
    prepared = { at: Date.now(), display, name, sourceId: source.id };
    return { ok: true, sourceId: source.id, maxWidth, maxHeight: Math.round(maxWidth * physicalHeight / physicalWidth) };
  });
  ipcMain.handle("cd:cancel-prepare", e => { if (trusted(e)) prepared = null; });

  ipcMain.handle("cd:start", async (e, details) => {
    if (!trusted(e)) return { ok: false, message: "Not allowed" };
    const p = prepared; prepared = null;
    if (!p || Date.now() - p.at > CONSENT_VALID_MS) return { ok: false, message: "The owner's confirmation is missing or too old. Ask them to request again." };
    if (host) return { ok: false, message: "Desktop Access is already running on this computer." };
    const sid = String(details && details.sid || "").slice(0, 64), token = String(details && details.token || "").slice(0, 200);
    if (!sid || !token) return { ok: false, message: "Invalid session" };

    const input = await inputApi.startInput(() => displayRect(p.display));
    if (input.error) return { ok: false, message: input.error };
    const hs = new HostSession({ server: serverOrigin(), sid, token, fetchImpl: (u, o) => net.fetch(u, o), onEnded: reason => endHost(reason, false) });
    const result = await hs.activate();
    if (!result.ok) { try { if (input.engine.stop) input.engine.stop(); } catch {} return result; }
    host = { session: hs, engine: input.engine, backend: input.backend, name: p.name, sourceId: p.sourceId, blocker: powerSaveBlocker.start("prevent-display-sleep") };
    globalShortcut.register(STOP_HOTKEY, () => endHost("The owner stopped Desktop Access.", true));
    showOverlay(p.display, p.name);
    // the private input channel goes to the CloudDesk page only (this window, on the configured server)
    if (input.rendererPort && win && !win.isDestroyed() && fromServer(win.webContents.getURL())) win.webContents.postMessage("cd:input-port", null, [input.rendererPort]);
    return { ok: true };
  });

  ipcMain.handle("cd:stop", (e, details) => {
    if (!trusted(e) || !host) return;
    const reason = String(details && details.reason || "Desktop Access ended").slice(0, 200);
    const h = host;
    endHost(reason, !!(details && details.notify));
    return h ? { ok: true } : undefined;
  });
  ipcMain.handle("cd:pause", (e, paused) => (trusted(e) ? setPaused(paused) : false));
  // Desktop Access "Share audio" (2.1.1): only while an approved Desktop Access session runs on this computer. The page
  // then captures the system sound (Windows loopback) together with the shared screen's id.
  ipcMain.handle("cd:system-audio", e => {
    if (!trusted(e)) return { ok: false, message: "Not allowed" };
    if (!host || !host.session.active) return { ok: false, message: "Desktop Access is not running on that computer." };
    if (process.platform !== "win32" && !process.env.CLOUDDESK_TEST_FAKE_MEDIA)   // tests: Chromium's fake audio device stands in for the sound card
      return { ok: false, message: "Sharing the computer's sound works when the shared computer runs Windows. This one runs " + (process.platform === "darwin" ? "macOS" : process.platform) + "." };
    return { ok: true, sourceId: host.sourceId };
  });

  // Input is applied here, the moment it arrives, and only while the server-approved session is running.
  ipcMain.on("cd:input", (e, message) => {
    if (!host || !host.session.active || host.session.paused || !trusted(e)) return;
    try { host.engine.apply(message); } catch (err) { console.error("[input]", err.message); }
  });


  /* ---------- Desktop Access "My IP" (both people in the app) ---------- */
  const sendTo = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
  netproxy.onEvent(ev => sendTo("cd:net-event", ev));       // owner: a program here opens a connection -> to the controller
  tunnel.onEvent(ev => sendTo("cd:tun-event", ev));         // controller: answers from the internet -> to the owner
  ipcMain.handle("cd:net-mode", async (e, mode) => {
    if (!trusted(e)) return null;
    if (mode === "participant" && (!host || !host.session.active)) return { ...netproxy.state(), error: "Desktop Access is not running." };
    const st = await netproxy.setMode(mode === "participant" ? "participant" : "owner");
    if (host) netproxy.setPaused(host.session.paused);
    if (overlay && host) pushOverlay();
    return netproxy.state();
  });
  ipcMain.handle("cd:net-state", e => (trusted(e) ? netproxy.state() : null));
  ipcMain.on("cd:net-opened", (e, id, ok, err) => { if (trusted(e)) netproxy.opened(String(id), !!ok, String(err || "")); });
  ipcMain.on("cd:net-data", (e, id, data) => { if (trusted(e)) netproxy.data(String(id), String(data || "")); });
  ipcMain.on("cd:net-close", (e, id) => { if (trusted(e)) netproxy.close(String(id)); });
  ipcMain.on("cd:net-flow", (e, go) => { if (trusted(e)) netproxy.flow(!!go); });
  ipcMain.handle("cd:tun-enable", (e, on) => (trusted(e) ? tunnel.enable(!!on) : null));
  ipcMain.on("cd:tun-open", (e, id, h, port) => { if (trusted(e)) tunnel.open(String(id), String(h || ""), Number(port)); });
  ipcMain.on("cd:tun-data", (e, id, data) => { if (trusted(e)) tunnel.data(String(id), String(data || "")); });
  ipcMain.on("cd:tun-close", (e, id) => { if (trusted(e)) tunnel.close(String(id)); });
  ipcMain.on("cd:tun-flow", (e, go) => { if (trusted(e)) tunnel.flow(!!go); });

  /* ---------- Chrome Access "My IP" when the person in control uses this app ---------- */
  ipcMain.handle("cd:relay-enable", (e, on) => (trusted(e) ? relay.enable(!!on) : null));
  ipcMain.handle("cd:relay-fetch", (e, req) => (trusted(e) ? relay.relayFetch(req || {}) : { error: "Not allowed", reason: "blocked" }));

  /* ---------- this computer's IP addresses (the "Network" panels of the meeting) ---------- */
  ipcMain.handle("cd:ip-info", async (e, force) => {
    if (!trusted(e)) return null;
    try { return await ipInfo.lookup({ force: !!force }); }
    catch (err) { return { ok: false, at: Date.now(), public: [], local: [], error: "The IP addresses could not be read: " + String(err && err.message || err).slice(0, 120) }; }
  });

  /* ---------- 2.2.0 online status: this computer's network identity, and the one-time privacy notice ---------- */
  // Sent only with the heartbeat to the CloudDesk server this window shows (trusted pages only); admins see it.
  ipcMain.handle("cd:device-info", e => {
    if (!trusted(e)) return null;
    try { return deviceDetails(); } catch { return null; }
  });
  // 2.6.0: the website's dark / light mode (preload.js reports it on every page load and when the theme button is pressed)
  ipcMain.on("cd:theme", (e, theme) => {
    if (!trusted(e) || (theme !== "dark" && theme !== "light") || theme === appTheme()) return;
    settings = { ...settings, theme };
    try { saveSettings(); } catch {}
    nativeTheme.themeSource = theme;
    for (const w of [win, picker]) { try { if (w && !w.isDestroyed()) w.setBackgroundColor(appBg()); } catch {} }
  });
  ipcMain.handle("cd:notice-state", e => (trusted(e) ? { shown: !!settings.privacyNoticeShown } : null));
  ipcMain.handle("cd:notice-ack", e => {
    if (!trusted(e)) return false;
    settings = { ...settings, privacyNoticeShown: true };
    try { saveSettings(); } catch {}
    return true;
  });

  /* ---------- Google sign-in and Chrome Access hand-off ---------- */
  const testLog = (name, line) => { const f = process.env["CLOUDDESK_TEST_" + name]; if (!f) return false; try { fs.appendFileSync(f, line + "\n"); } catch {} return true; };
  // Google's sign-in opens in the normal browser: that is where the Google accounts are signed in, and Google does
  // not allow its sign-in page inside app windows.
  ipcMain.handle("cd:open-signin", async (e, url) => {
    if (!trusted(e)) return { ok: false };
    let u; try { u = new URL(String(url)); } catch { return { ok: false }; }
    if (u.origin !== serverOrigin() || u.pathname !== "/api/auth/google/start") return { ok: false, message: "Not allowed" };
    if (testLog("EXTERNAL_LOG", u.href)) return { ok: true };
    try { await shell.openExternal(u.href); return { ok: true }; } catch (err) { return { ok: false, message: "Your browser could not be opened: " + err.message }; }
  });
  ipcMain.handle("cd:focus", e => { if (trusted(e) && win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  function findChrome() {
    return new Promise(resolve => {
      if (process.env.CLOUDDESK_CHROME_PATH) return resolve(process.env.CLOUDDESK_CHROME_PATH);
      const tryFiles = list => list.find(f => { try { return f && fs.statSync(f).isFile(); } catch { return false; } }) || "";
      if (process.platform === "win32") {
        const rel = "\\Google\\Chrome\\Application\\chrome.exe";
        const found = tryFiles([process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map(d => d + rel));
        if (found) return resolve(found);
        // a Chrome installed somewhere else is registered here by its installer
        execFile("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe", "/ve"], { windowsHide: true }, (err, out) => {
          const m = !err && String(out).match(/REG_SZ\s+(.+chrome\.exe)/i);
          if (m) return resolve(tryFiles([m[1].trim().replace(/^"|"$/g, "")]));
          execFile("reg", ["query", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe", "/ve"], { windowsHide: true }, (err2, out2) => {
            const m2 = !err2 && String(out2).match(/REG_SZ\s+(.+chrome\.exe)/i);
            resolve(m2 ? tryFiles([m2[1].trim().replace(/^"|"$/g, "")]) : "");
          });
        });
        return;
      }
      if (process.platform === "darwin") return resolve(tryFiles(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]));
      resolve(tryFiles(["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]));
    });
  }
  // Chrome Access is accepted in Google Chrome (its extension shares the Chrome window). This opens the meeting in
  // the person's Chrome: a running Chrome opens it as a new tab in its current window, otherwise Chrome starts.
  ipcMain.handle("cd:open-chrome", async (e, url) => {
    if (!trusted(e)) return { ok: false };
    let u; try { u = new URL(String(url)); } catch { return { ok: false }; }
    if (u.origin !== serverOrigin() || u.pathname !== "/meeting.html") return { ok: false, message: "Not allowed" };
    if (testLog("CHROME_LOG", u.href)) return { ok: true, browser: "test" };
    const chrome = await findChrome();
    if (!chrome) return { ok: false, notFound: true, message: "Google Chrome is not installed on this computer. Chrome Access shares Google Chrome: install Chrome (google.com/chrome) and the CloudDesk extension, or press Reject." };
    try {
      const child = spawn(chrome, [u.href], { detached: true, stdio: "ignore", windowsHide: false });
      child.on("error", () => {});
      child.unref();
      return { ok: true, browser: "chrome" };
    } catch (err) { return { ok: false, message: "Google Chrome could not be opened: " + err.message }; }
  });

  /* ---------- the app's own small windows ---------- */
  ipcMain.handle("ui:setup-info", e => (trustedUi(e) ? { server: settings.server || "", message: setupMessage, builtIn: onBuiltIn() } : null));
  ipcMain.handle("ui:retry", e => {                    // "Try again" on the reconnecting page
    if (!trustedUi(e) || !serverOrigin()) return { ok: false };
    openStartPage();
    return { ok: true };
  });
  ipcMain.handle("ui:save-server", (e, text) => {
    if (!trustedUi(e)) return { ok: false };
    const origin = cleanServer(String(text || "").trim());
    if (!origin) return { ok: false, message: "Enter a valid address. Use https://, or http:// only for this computer or your local network." };
    const hadFlag = firstServer;
    settings = { ...settings, server: origin };
    saveSettings();
    if (origin.startsWith("http:") && !isLocalHost(new URL(origin).hostname) && origin !== hadFlag) { app.relaunch(); app.exit(0); return { ok: true }; }
    openStartPage();
    return { ok: true };
  });
  ipcMain.handle("ui:picker-info", e => (trustedUi(e) && pickerState ? { title: pickerState.title, items: pickerState.items } : null));
  ipcMain.handle("ui:picked", (e, id) => {
    if (!trustedUi(e) || !pickerState) return;
    const st = pickerState; pickerState = null;
    st.resolve(st.sources.find(s => s.id === id) || null);
    if (picker) picker.close();
  });
  ipcMain.handle("ui:overlay-pause", e => { if (trustedUi(e) && host) setPaused(!host.session.paused); });
  ipcMain.handle("ui:overlay-stop", e => { if (trustedUi(e)) endHost("The owner stopped Desktop Access.", true); });

  /* ---------- lifecycle ---------- */
  pendingLink = linkFrom(process.argv);                     // started BY a clouddesk:// link
  app.on("open-url", (e, url) => { e.preventDefault(); openDeepLink(url); });   // macOS
  app.on("second-instance", (_e, argv) => {
    const link = linkFrom(argv);
    if (link) { openDeepLink(link); return; }               // the running app opens the meeting; no second copy
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
  });
  app.on("web-contents-created", (_e, contents) => { contents.on("will-attach-webview", ev => ev.preventDefault()); });
  app.on("before-quit", () => { if (host) endHost("The owner closed CloudDesk.", true); try { netproxy.shutdown(); } catch {} tunnel.enable(false); relay.enable(false); });
  app.on("will-quit", () => { globalShortcut.unregisterAll(); inputApi.stopInput(); });
  process.on("exit", () => { try { netproxy.shutdown(); } catch {} });
  // The graphics process crashing again and again also ends in an empty window: next start without acceleration.
  let gpuCrashes = 0;
  app.on("child-process-gone", (_e, d) => {
    if (d.type !== "GPU" || d.reason === "clean-exit" || settings.disableGpu) return;
    if (++gpuCrashes >= 2) { settings = { ...settings, disableGpu: true }; saveSettings(); app.relaunch(); app.exit(0); }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => { if (!win && app.isReady()) createWindow(); });

  // Register clouddesk:// for this app (the installer also writes it, for every start of Windows).
  try {
    if (process.env.CLOUDDESK_USER_DATA) { /* automated tests: never touch the system */ }
    else if (process.windowsStore) { /* Microsoft Store (MSIX): the package manifest registers clouddesk:// */ }
    else if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
    else app.setAsDefaultProtocolClient(PROTOCOL);
  } catch {}
  app.whenReady().then(() => {
    netproxy.init(app.getPath("userData"));                // puts Windows' proxy setting back if CloudDesk was closed by force during "My IP"
    buildMenu();
    setupSession();
    inputApi.warmUpInput();                                // Windows: start the mouse/keyboard helper now, so Allow is instant
    screen.on("display-metrics-changed", onDisplaysChanged);
    screen.on("display-added", onDisplaysChanged);
    screen.on("display-removed", onDisplaysChanged);
    createWindow();
  });
}
