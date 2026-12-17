// The desktop app's own code, without Windows or macOS: exact bytes for SendInput, input validation, keys, and the
// real src/main.js driven through a stand-in Electron.
const path = require("path");
const Module = require("module");
const EventEmitter = require("events");
const KEYMAP = require("../desktop/src/input/keymap");
const { createEngine } = require("../desktop/src/input/engine");
const { createWin32Backend, toAbsolute, INPUT_SIZE } = require("../desktop/src/input/win32");
const { createDarwinBackend } = require("../desktop/src/input/darwin");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };

// ---- Windows: the bytes handed to SendInput
const metrics = { 76: 0, 77: 0, 78: 1920, 79: 1080 };
const sent = [];
const fakeWin = { load: () => ({ func: (conv, name) => {
  if (name === "GetSystemMetrics") return i => metrics[i];
  if (name === "SendInput") return (n, buf, size) => { sent.push({ n, size, buf: Buffer.from(buf.subarray(0, n * size)) }); return n; };
} }) };
const win = createWin32Backend(fakeWin, () => ({ x: 0, y: 0, width: 1920, height: 1080 }));
win.move(0.5, 0.5);
let b = sent.pop();
check("INPUT structure is 40 bytes (64-bit Windows)", INPUT_SIZE === 40 && b.size === 40 && b.n === 1);
check("move: type mouse", b.buf.readUInt32LE(0) === 0);
check("move: centre of the screen maps to the middle of 0..65535", Math.abs(b.buf.readInt32LE(8) - 32767) <= 18 && Math.abs(b.buf.readInt32LE(12) - 32767) <= 31, b.buf.readInt32LE(8) + "," + b.buf.readInt32LE(12));
check("move: flags MOVE | ABSOLUTE | VIRTUALDESK", b.buf.readUInt32LE(20) === 0xC001, b.buf.readUInt32LE(20).toString(16));
win.move(1, 1); b = sent.pop();
check("move: bottom-right corner is exactly 65535", b.buf.readInt32LE(8) === 65535 && b.buf.readInt32LE(12) === 65535);
const second = toAbsolute(0, 0, { x: 1920, y: 0, width: 1920, height: 1080 }, { x: 0, y: 0, width: 3840, height: 1080 });
check("multi-monitor: the second screen starts halfway across the virtual desktop", Math.abs(second.dx - 32776) < 20, second.dx);
const left = toAbsolute(1, 0, { x: -1920, y: 0, width: 1920, height: 1080 }, { x: -1920, y: 0, width: 3840, height: 1080 });
check("multi-monitor: a screen to the left (negative coordinates) maps correctly", Math.abs(left.dx - 32750) < 25, left.dx);
win.button(0, true); b = sent.pop(); check("left button down flag", b.buf.readUInt32LE(20) === 0x0002);
win.button(0, false); b = sent.pop(); check("left button up flag", b.buf.readUInt32LE(20) === 0x0004);
win.button(2, true); b = sent.pop(); check("right button down flag", b.buf.readUInt32LE(20) === 0x0008);
win.wheel(0, 100); b = sent.pop(); check("wheel: scrolling down is negative, one notch = 120", b.buf.readInt32LE(16) === -120 && b.buf.readUInt32LE(20) === 0x0800, b.buf.readInt32LE(16));
win.key("KeyA", true); b = sent.pop();
check("key: type keyboard, scan code, SCANCODE flag", b.buf.readUInt32LE(0) === 1 && b.buf.readUInt16LE(10) === 0x1E && b.buf.readUInt32LE(12) === 0x0008);
win.key("ArrowUp", false); b = sent.pop();
check("key: arrow up released has EXTENDED and KEYUP", b.buf.readUInt16LE(10) === 0x48 && b.buf.readUInt32LE(12) === (0x0008 | 0x0001 | 0x0002));
win.text("Hi"); b = sent.pop();
check("text: down + up for each character, Unicode", b.n === 4 && b.buf.readUInt16LE(10) === 72 && b.buf.readUInt32LE(12) === 4 && b.buf.readUInt32LE(40 + 12) === 6);

// ---- the full key list a keyboard can send
const must = ["KeyA","KeyZ","Digit0","Digit9","F1","F12","Enter","Escape","Tab","Space","Backspace","Delete","ArrowLeft","Home","End","PageUp","ShiftLeft","ControlRight","AltLeft","MetaLeft","Minus","Equal","Semicolon","Quote","Comma","Period","Slash","Backquote","BracketLeft","Backslash","Numpad5","NumpadEnter"];
check("all common keys are mapped", must.every(k => KEYMAP[k]), must.filter(k => !KEYMAP[k]).join());
check("every key has Windows and macOS codes", Object.values(KEYMAP).every(k => Number.isInteger(k.scan) && Number.isInteger(k.mac)));
const pairs = Object.entries(KEYMAP).map(([c, k]) => k.scan + ":" + k.ext);
check("no two keys share a Windows scan code", new Set(pairs).size === pairs.length, pairs.length);
const macs = Object.values(KEYMAP).map(k => k.mac);
check("no two keys share a macOS code", new Set(macs).size === macs.length);

// ---- validation + nothing stays stuck
const calls = [];
const be = { move: (x, y) => calls.push(["move", x, y]), button: (b, d) => calls.push(["btn", b, d]), wheel: (x, y) => calls.push(["wheel", x, y]), key: (c, d) => calls.push(["key", c, d]), text: t => calls.push(["text", t]) };
const e = createEngine(be);
const hostile = [null, 5, "x", {}, { k: "m", x: 2, y: 0 }, { k: "m", x: "1", y: 0 }, { k: "m", x: NaN, y: 0 }, { k: "d", x: 0, y: 0, b: 9 }, { k: "kd", c: "__proto__" }, { k: "kd", c: "constructor" }, { k: "kd", c: "NotAKey" }, { k: "c", keys: "x" }, { k: "c", keys: ["KeyA", "Bad"] }, { k: "c", keys: ["KeyA", "KeyA", "KeyA", "KeyA", "KeyA"] }, { k: "t", text: 5 }, { k: "exec", cmd: "calc" }];
hostile.forEach(m => e.apply(m));
check("invalid or hostile messages do nothing", calls.length === 0, JSON.stringify(calls));
e.apply({ k: "m", x: 0.25, y: 0.75 });
check("a valid move goes to the system at once (same tick, nothing queued)", calls.length === 1 && calls[0][1] === 0.25);
calls.length = 0;
e.apply({ k: "d", b: 0, x: 0.1, y: 0.2 });
check("a click first moves to the exact spot", calls[0][0] === "move" && calls[0][1] === 0.1 && calls[1][0] === "btn" && calls[1][2] === true);
e.apply({ k: "kd", c: "ControlLeft" }); e.apply({ k: "kd", c: "KeyC" });
calls.length = 0;
e.releaseAll();
check("ending a session releases every held key and button", calls.length === 3 && calls.some(c => c[0] === "btn" && c[2] === false) && calls.filter(c => c[0] === "key" && c[2] === false).length === 2, JSON.stringify(calls));
calls.length = 0; e.releaseAll();
check("releasing twice does nothing more", calls.length === 0);
calls.length = 0; e.apply({ k: "c", keys: ["AltLeft", "Tab"] });
check("Alt+Tab: pressed in order, released in reverse", JSON.stringify(calls) === JSON.stringify([["key","AltLeft",true],["key","Tab",true],["key","Tab",false],["key","AltLeft",false]]));
calls.length = 0; for (let i = 0; i < 2600; i++) e.apply({ k: "m", x: 0, y: 0 });
check("a flood is capped", calls.length <= 2001, calls.length);

// ---- macOS: creating twice must not redefine the point type; drag events while a button is held
const posted = []; let structs = 0;
const fakeMac = { struct: () => { if (++structs > 1) throw new Error("Duplicate type name"); return "CGPoint"; }, load: () => ({ func: (name) => {
  const k = { CGEventCreateMouseEvent: (s, t, p, b) => ({ t, p, b }), CGEventCreateKeyboardEvent: (s, c, d) => ({ c, d }), CGEventCreateScrollWheelEvent: (...a) => ({ wheel: a }), CGEventPost: (tap, ev) => posted.push(ev) };
  return k[name] || (() => {});
} }) };
const mac = createDarwinBackend(fakeMac, () => ({ x: 0, y: 0, width: 1440, height: 900 }));
createDarwinBackend(fakeMac, () => ({ x: 0, y: 0, width: 1440, height: 900 }));
check("macOS backend can be created again for a second session", structs === 1, structs);
mac.move(1, 1); check("macOS move event at the far corner", posted.at(-1).t === 5 && posted.at(-1).p.x === 1439);
mac.button(0, true); mac.move(0.5, 0.5); check("macOS: moving with the button held is a drag event", posted.at(-1).t === 6, posted.at(-1).t);
mac.button(0, false); mac.move(0.2, 0.2); check("macOS: after release it is a plain move again", posted.at(-1).t === 5);

// ---- the real main.js with a stand-in Electron
const handlers = {}, listeners = {}, ipcEvents = [];
const appEvents = new EventEmitter();
let lock = true, quitCalled = 0, ready;
const whenReady = new Promise(r => { ready = r; });
class FakeContents extends EventEmitter { constructor() { super(); this.url = ""; } setWindowOpenHandler(f) { this.openHandler = f; } send(ch, d) { ipcEvents.push([ch, d]); } }
const windows = [];
class FakeWindow extends EventEmitter {
  constructor(o) { super(); this.opts = o; this.webContents = new FakeContents(); windows.push(this); }
  loadURL(u) { this.loaded = u; } loadFile(f) { this.file = f; } show() {} showInactive() {} focus() {} isMinimized() { return false; } restore() {} isDestroyed() { return false; }
  setMenu() {} setAlwaysOnTop() {} close() { this.emit("closed"); } destroy() { this.emit("closed"); } once(ev, f) { return super.once(ev, f); }
}
let dialogAnswer = 0; const dialogs = [];
const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.5 };
const session0 = { setPermissionRequestHandler(f) { this.req = f; }, setPermissionCheckHandler(f) { this.chk = f; }, setDisplayMediaRequestHandler(f) { this.dm = f; }, webRequest: { onBeforeSendHeaders(filter, f) { this.hdr = f; } } };
const os = require("os"), fs = require("fs");
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "cd-app-"));
fs.writeFileSync(path.join(userData, "settings.json"), JSON.stringify({ server: "https://clouddesk.example" }));
const fakeFetch = [];
const electron = {
  app: { requestSingleInstanceLock: () => lock, quit: () => quitCalled++, on: (e, f) => appEvents.on(e, f), whenReady: () => whenReady, getPath: () => userData, commandLine: { appendSwitch() {} }, isReady: () => true, relaunch() {}, exit() {} },
  BrowserWindow: FakeWindow, nativeTheme: { themeSource: "system" }, Menu: { setApplicationMenu() {}, buildFromTemplate: t => t },
  desktopCapturer: { getSources: async () => [{ id: "screen:1:0", name: "Screen", display_id: "1", thumbnail: { toDataURL: () => "data:," } }] },
  dialog: { showMessageBox: async (w, o) => { dialogs.push(o); return { response: dialogAnswer }; }, showMessageBoxSync: () => 0 },
  globalShortcut: { register: (k, f) => { electron.__hotkey = [k, f]; return true; }, unregister() { electron.__hotkey = null; }, unregisterAll() {} },
  ipcMain: { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } },
  net: { fetch: async (u, o) => { const body = JSON.parse(o.body); fakeFetch.push(u); const answer = { payload: Buffer.from(JSON.stringify({ typ: "check", sid: body.sid, nonce: body.nonce, valid: true, exp: Date.now() + 1e6 })).toString("base64url") }; return { status: 200, json: async () => ({ answer }) }; } },
  powerSaveBlocker: { start: () => 7, stop() {}, isStarted: () => true },
  screen: { on() {}, getAllDisplays: () => [display], getPrimaryDisplay: () => display, dipToScreenRect: (w, r) => r },
  session: { defaultSession: session0 }, shell: { openExternal() {} }, systemPreferences: {}
};
const realPlatform = Object.getOwnPropertyDescriptor(process, "platform");
Object.defineProperty(process, "platform", { value: "win32" });
const koffiCalls = [];
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === "electron") return electron;
  if (req === "koffi") return { load: () => ({ func: (conv, name) => (name === "GetSystemMetrics" ? (i => metrics[i]) : ((n, buf) => { koffiCalls.push(Buffer.from(buf)); return n; })) }) };
  return origLoad.apply(this, arguments);
};
(async () => {
  lock = false;
  require("../desktop/src/main.js");
  check("a second launch does not open a second app (single instance)", quitCalled === 1 && windows.length === 0 && !handlers["cd:start"]);
  delete require.cache[require.resolve("../desktop/src/main.js")];
  lock = true; quitCalled = 0;
  require("../desktop/src/main.js");
  ready();
  await new Promise(r => setTimeout(r, 10));
  const w = windows[0];
  check("window opens the configured server", w.loaded === "https://clouddesk.example/", w.loaded);
  const wp = w.opts.webPreferences;
  check("window: context isolation + sandbox on, Node.js off", wp.contextIsolation && wp.sandbox && wp.nodeIntegration === false && wp.webviewTag === false);
  check("window: not slowed down when other apps are in front", wp.backgroundThrottling === false);
  const quitListeners = appEvents.listeners("window-all-closed").length;
  w.emit("resize"); w.emit("minimize"); w.emit("maximize"); w.emit("restore");
  check("minimize / maximize / restore open no new window and no installer", windows.length === 1 && quitCalled === 0);
  appEvents.emit("second-instance");
  check("clicking the icon again only brings the same window forward", windows.length === 1);
  check("closing all windows quits cleanly", quitListeners === 1);
  const src = fs.readFileSync(path.join(__dirname, "../desktop/src/main.js"), "utf8") + fs.readFileSync(path.join(__dirname, "../desktop/package.json"), "utf8");
  check("the app has no installer, portable or update logic that could run on launch", !/squirrel|autoUpdater|"portable"|"target": "appx"/i.test(src));
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../desktop/package.json"), "utf8"));
  check("Windows package is one NSIS installer, per-user, with desktop + Start Menu shortcuts", pkg.build.win.target.length === 1 && pkg.build.win.target[0].target === "nsis" && pkg.build.nsis.oneClick === false && pkg.build.nsis.perMachine === false && pkg.build.nsis.createDesktopShortcut === "always" && pkg.build.nsis.createStartMenuShortcut === true);
  check("no separate agent or Node.js: only the app and one in-process library ship", Object.keys(pkg.dependencies).join() === "koffi", Object.keys(pkg.dependencies).join());

  const ok = { senderFrame: { url: "https://clouddesk.example/meeting.html", parent: null } };
  const evil = { senderFrame: { url: "https://evil.example/", parent: null } };
  const iframe = { senderFrame: { url: "https://clouddesk.example/x", parent: {} } };
  let r = await handlers["cd:prepare"](evil, {});
  check("another website cannot start the host flow", r.ok === false && !dialogs.length, r.message);
  r = await handlers["cd:prepare"](iframe, {});
  check("a frame inside the page cannot start the host flow", r.ok === false && !dialogs.length);
  r = await handlers["cd:start"](ok, { sid: "s1", token: "t1" });
  check("start without the owner's native confirmation is refused", r.ok === false, r.message);
  listeners["cd:input"](ok, { k: "m", x: 0.5, y: 0.5 });
  check("input before any session does nothing", koffiCalls.length === 0);
  dialogAnswer = 1;
  r = await handlers["cd:prepare"](ok, { requesterName: "Sister\nFake line", requesterEmail: "s@example.com" });
  check("owner presses Deny in the native window -> denied", r.ok === false && r.denied === true);
  check("the native window names who asks, on one line, with the stop key", /^Sister Fake line wants to control your entire desktop/.test(dialogs[0].message) && /Control \+ Alt \+ Shift \+ X/.test(dialogs[0].detail), dialogs[0].message);
  check("the safe default button is Deny", dialogs[0].defaultId === 1 && dialogs[0].cancelId === 1);
  dialogAnswer = 0;
  r = await handlers["cd:prepare"](ok, { requesterName: "Sister" });
  check("Allow -> chooses the screen, capped at 1920 wide, aspect kept", r.ok && r.sourceId === "screen:1:0" && r.maxWidth === 1920 && r.maxHeight === 1080, JSON.stringify(r));
  r = await handlers["cd:start"](ok, { sid: "s1", token: "t1" });
  check("start after confirmation activates with the server", r.ok && fakeFetch.at(-1).endsWith("/api/access/ext/activate"), JSON.stringify(r));
  check("stop hotkey registered", electron.__hotkey && electron.__hotkey[0] === "Control+Alt+Shift+X");
  check("a visible always-on-top bar appears on the owner's screen", windows.some(x => x.opts.alwaysOnTop && x.file === undefined || (x.opts.alwaysOnTop && /overlay/.test(x.file))));
  r = await handlers["cd:start"](ok, { sid: "s2", token: "t2" });
  check("the confirmation works once only", r.ok === false, r.message);
  koffiCalls.length = 0;
  listeners["cd:input"](evil, { k: "m", x: 0.5, y: 0.5 });
  check("input from another website is ignored", koffiCalls.length === 0);
  listeners["cd:input"](ok, { k: "m", x: 0.5, y: 0.5 });
  check("input during the session reaches SendInput", koffiCalls.length === 1, koffiCalls.length);
  await handlers["cd:pause"](ok, true);
  koffiCalls.length = 0;
  listeners["cd:input"](ok, { k: "m", x: 0.1, y: 0.1 });
  check("paused: input is blocked in the app itself", koffiCalls.length === 0);
  await handlers["cd:pause"](ok, false);
  listeners["cd:input"](ok, { k: "kd", c: "ShiftLeft" });
  koffiCalls.length = 0;
  electron.__hotkey[1]();
  check("hotkey ends it at once: held keys are released", koffiCalls.length === 1 && koffiCalls[0].readUInt32LE(12) & 0x2, koffiCalls.length);
  check("the page is told it stopped", ipcEvents.some(([c, d]) => c === "cd:event" && d.type === "stopped"));
  check("the server is told it stopped", fakeFetch.at(-1).endsWith("/api/access/ext/end"), fakeFetch.at(-1));
  koffiCalls.length = 0;
  listeners["cd:input"](ok, { k: "m", x: 0.5, y: 0.5 });
  check("input after the end does nothing", koffiCalls.length === 0);
  const perm = session0.chk;
  check("camera/mic allowed for the server only", perm(null, "media", "https://clouddesk.example") === true && perm(null, "media", "https://evil.example") === false);
  check("other permissions refused", perm(null, "geolocation", "https://clouddesk.example") === false);
  const nav = { prevented: false, preventDefault() { this.prevented = true; } };
  w.webContents.emit("will-navigate", nav, "https://evil.example/");
  check("the app window cannot be navigated to another site", nav.prevented);
  check("pop-ups never open inside the app", w.webContents.openHandler({ url: "https://x.example" }).action === "deny");
  // ---- 2.1.0 update: dashboard "Open Desktop App" links, the Chrome -> app hand-off, this computer's IP addresses
  w.webContents.getURL = () => w.loaded || "";
  const link = (u) => appEvents.emit("second-instance", null, ["CloudDesk.exe", u]);
  const enc = encodeURIComponent;
  const before = w.loaded, nWin = windows.length;
  link("clouddesk://open");
  check("dashboard: a bare clouddesk://open only brings the running app forward (no navigation, no second window)", w.loaded === before && windows.length === nWin, w.loaded + " windows " + nWin + "->" + windows.length);
  link("clouddesk://open?url=" + enc("https://clouddesk.example/dashboard.html"));
  check("dashboard: a link without a one-time code is ignored", w.loaded === before, w.loaded);
  link("clouddesk://open?url=" + enc("https://clouddesk.example/dashboard.html?handoff=abc"));
  check("dashboard: a link with a one-time code opens the dashboard signed in", w.loaded === "https://clouddesk.example/dashboard.html?handoff=abc", w.loaded);
  w.loaded = "https://clouddesk.example/meeting.html";
  link("clouddesk://open?url=" + enc("https://clouddesk.example/dashboard.html?handoff=def"));
  check("dashboard: never pulls the app out of a meeting that is open in it", w.loaded === "https://clouddesk.example/meeting.html", w.loaded);
  link("clouddesk://open?url=" + enc("https://clouddesk.example/meeting.html?room=AB&handoff=xyz"));
  check("Chrome -> app: the meeting hand-off link still opens the meeting", w.loaded === "https://clouddesk.example/meeting.html?room=AB&handoff=xyz", w.loaded);
  const kept = w.loaded;
  for (const bad of ["clouddesk://evil?url=" + enc("https://clouddesk.example/dashboard.html?handoff=1"), "clouddesk://open?url=" + enc("https://clouddesk.example/index.html?handoff=1"), "clouddesk://open?url=" + enc("file:///etc/passwd?handoff=1"), "clouddesk://open?url=" + enc("http://evil.example/dashboard.html?handoff=1")]) link(bad);
  check("other clouddesk:// links are ignored (other page, other scheme, file, plain http on the internet)", w.loaded === kept, w.loaded);
  check("cd:ip-info refuses other websites", (await handlers["cd:ip-info"](evil)) === null);
  const ipr = await handlers["cd:ip-info"](ok, true);
  const realLocal = Object.values(os.networkInterfaces()).flat().filter(a => !a.internal && !/^169\.254\.|^fe80:/i.test(a.address)).map(a => a.address.split("%")[0]);
  check("cd:ip-info answers with the expected shape", ipr && Array.isArray(ipr.public) && Array.isArray(ipr.local) && typeof ipr.ok === "boolean" && typeof ipr.error === "string", JSON.stringify(ipr && { ok: ipr.ok, pub: ipr.public.length, local: ipr.local.length }));
  check("cd:ip-info local addresses are exactly the ones the operating system reports (nothing invented)", ipr.local.every(x => realLocal.includes(x.ip)) && ipr.local.length === new Set(realLocal).size, ipr.local.map(x => x.ip).join(" "));
  check("cd:ip-info: no public address without a lookup answer -> ok=false with a reason (not a fake address)", ipr.ok ? ipr.public.length > 0 : (ipr.public.length === 0 && ipr.error.length > 0), ipr.ok ? ipr.public.map(x => x.ip).join(" ") : ipr.error);
  Object.defineProperty(process, "platform", realPlatform);
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
