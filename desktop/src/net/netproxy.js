/*
 * CloudDesk network route - OWNER side (the computer that is shared).
 *
 * "My IP": a small proxy runs inside CloudDesk on 127.0.0.1 and Windows is told to use it (Settings > Network > Proxy,
 * the same switch every browser and most apps follow). Every connection that reaches the proxy is sent through the
 * meeting's encrypted data channel to the participant's CloudDesk app, which opens the real connection on ITS internet
 * line (tunnel.js). So websites and apps on this computer see the participant's IP address. HTTPS stays end-to-end
 * encrypted: CloudDesk only forwards the bytes (HTTP CONNECT), it cannot read them.
 *
 * Safety:
 *  - Local addresses (localhost, 192.168.x.x, 10.x.x.x, ...) are always reached directly from this computer.
 *  - While the owner has taken back control, or when the route is "Owner's IP", Windows is switched back to the
 *    owner's own settings at once.
 *  - The owner's previous proxy settings are saved first and put back when the route ends, when CloudDesk closes, and
 *    on the next start if CloudDesk was closed by force.
 */
const net = require("net");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const BYPASS = "<local>;localhost;127.*;10.*;192.168.*;172.16.*;172.17.*;172.18.*;172.19.*;172.2*;172.30.*;172.31.*;169.254.*";
const CHUNK = 32 * 1024;
const MAX_TUNNELS = 400;
const ALLOW_LOCAL = process.env.CLOUDDESK_ALLOW_LOCAL === "1";           // automated tests only

let emit = () => {};
let backupFile = "";
let server = null;
let port = 0;
let mode = "owner";
let paused = false;
let systemOn = false;
let seq = 0;
let flowing = true;
const conns = new Map();               // id -> { sock, connect: bool, opened: bool, pending: Buffer[] }

function isLocalHost(h) {
  h = String(h || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "0.0.0.0" || h === "::1") return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (!m) return /^(fc|fd|fe80:)/.test(h) && h.includes(":");
  const a = +m[1], b = +m[2];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/* ------------------------------------------------------------------ Windows proxy setting */

function systemProxySupported() { return process.platform === "win32" || process.env.CLOUDDESK_TEST_PROXY === "1"; }   // test: pretend (registry calls then fail quietly)
function reg(args) { if (process.platform !== "win32") throw new Error("no registry here"); return execFileSync("reg", args, { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
function regGet(name) {
  try {
    const out = reg(["query", KEY, "/v", name]);
    const m = out.match(new RegExp("\\s" + name + "\\s+(REG_\\w+)\\s+(.*)\\r?\\n"));
    return m ? { type: m[1], value: m[2].trim() } : null;
  } catch { return null; }
}
function regSet(name, type, value) { try { reg(["add", KEY, "/v", name, "/t", type, "/d", String(value), "/f"]); } catch { if (process.platform === "win32") console.warn("[net] could not set", name); } }
function regDel(name) { try { reg(["delete", KEY, "/v", name, "/f"]); } catch {} }
function notifyWindows() { try { require("../input/win32ps").proxyChanged(); } catch {} }

function systemOnNow() {
  if (!systemProxySupported() || systemOn || !port) return;
  const backup = { ProxyEnable: regGet("ProxyEnable"), ProxyServer: regGet("ProxyServer"), ProxyOverride: regGet("ProxyOverride"), AutoConfigURL: regGet("AutoConfigURL") };
  try { fs.writeFileSync(backupFile, JSON.stringify(backup)); } catch {}
  regSet("ProxyEnable", "REG_DWORD", 1);
  regSet("ProxyServer", "REG_SZ", "127.0.0.1:" + port);
  regSet("ProxyOverride", "REG_SZ", BYPASS);
  if (backup.AutoConfigURL) regDel("AutoConfigURL");
  systemOn = true;
  notifyWindows();
}
function restoreFrom(backup) {
  const put = (name, b, fallbackType, fallbackValue) => {
    if (b && b.value !== undefined) regSet(name, b.type, b.type === "REG_DWORD" ? parseInt(b.value, 16) || parseInt(b.value, 10) || 0 : b.value);
    else if (fallbackType) regSet(name, fallbackType, fallbackValue);
    else regDel(name);
  };
  put("ProxyEnable", backup.ProxyEnable, "REG_DWORD", 0);
  put("ProxyServer", backup.ProxyServer);
  put("ProxyOverride", backup.ProxyOverride);
  put("AutoConfigURL", backup.AutoConfigURL);
}
function systemOffNow() {
  if (!systemProxySupported() || !systemOn) return;
  let backup = null;
  try { backup = JSON.parse(fs.readFileSync(backupFile, "utf8")); } catch {}
  restoreFrom(backup || {});
  try { fs.unlinkSync(backupFile); } catch {}
  systemOn = false;
  notifyWindows();
}

/* ------------------------------------------------------------------ the local proxy */

function startServer() {
  if (server) return Promise.resolve(port);
  return new Promise((resolve, reject) => {
    const s = net.createServer(onClient);
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { server = s; port = s.address().port; resolve(port); });
  });
}
function stopServer() {
  for (const [id] of conns) dropConn(id, true);
  if (server) { try { server.close(); } catch {} }
  server = null; port = 0;
}

function relayOn() { return mode === "participant" && !paused; }

function onClient(sock) {
  sock.setNoDelay(true);
  let head = Buffer.alloc(0);
  const onData = chunk => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf("\r\n\r\n");
    if (end < 0) { if (head.length > 32768) sock.destroy(); return; }
    sock.removeListener("data", onData);
    sock.pause();
    const header = head.slice(0, end + 4).toString("latin1");
    const rest = head.slice(end + 4);
    const [line] = header.split("\r\n");
    const m = line.match(/^(\S+)\s+(\S+)\s+(HTTP\/\d\.\d)$/i);
    if (!m) return sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    let host, portNo, first;
    if (m[1].toUpperCase() === "CONNECT") {
      const hp = m[2].match(/^\[?([^\]]+?)\]?:(\d+)$/);
      if (!hp) return sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      host = hp[1]; portNo = +hp[2]; first = rest;
    } else {
      let u;
      try { u = new URL(m[2]); } catch { return sock.end("HTTP/1.1 400 Bad Request\r\n\r\n"); }
      if (u.protocol !== "http:") return sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      host = u.hostname.replace(/^\[|\]$/g, ""); portNo = +(u.port || 80);
      const lines = header.split("\r\n").slice(1).filter(l => l && !/^(proxy-connection|proxy-authorization|connection|keep-alive):/i.test(l));
      const rewritten = `${m[1]} ${u.pathname}${u.search} ${m[3]}\r\n` + lines.join("\r\n") + "\r\nConnection: close\r\n\r\n";
      first = Buffer.concat([Buffer.from(rewritten, "latin1"), rest]);
    }
    const isConnect = m[1].toUpperCase() === "CONNECT";
    if (!(portNo > 0 && portNo < 65536)) return sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    if (!relayOn() || (!ALLOW_LOCAL && isLocalHost(host))) return direct(sock, host, portNo, isConnect, first);
    if (conns.size >= MAX_TUNNELS) return sock.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    const id = "c" + (++seq);
    conns.set(id, { sock, connect: isConnect, opened: false, pending: first.length ? [first] : [] });
    sock.on("close", () => { if (conns.has(id)) { conns.delete(id); emit({ type: "close", id }); } });
    sock.on("error", () => {});
    emit({ type: "open", id, host, port: portNo });
  };
  sock.on("data", onData);
  sock.on("error", () => {});
}

// Local addresses (and everything while the route is off) are connected from this computer itself.
function direct(sock, host, portNo, isConnect, first) {
  const out = net.connect({ host, port: portNo });
  out.on("connect", () => {
    if (isConnect) sock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (first.length) out.write(first);
    sock.pipe(out); out.pipe(sock); sock.resume();
  });
  out.on("error", () => { if (!sock.destroyed) sock.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); });
  sock.on("error", () => out.destroy());
  sock.on("close", () => out.destroy());
}

function pumpSocket(id, c) {
  c.sock.on("data", chunk => {
    for (let i = 0; i < chunk.length; i += CHUNK) emit({ type: "data", id, data: chunk.slice(i, i + CHUNK).toString("base64") });
  });
  if (flowing) c.sock.resume();
}

// The participant's app answered the "open".
function opened(id, ok, err) {
  const c = conns.get(id);
  if (!c) return;
  if (!ok) {
    conns.delete(id);
    if (!c.sock.destroyed) c.sock.end(c.connect ? "HTTP/1.1 502 Bad Gateway\r\n\r\n" : "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nCloudDesk: the participant's connection could not reach this address. " + String(err || "").slice(0, 200));
    return;
  }
  c.opened = true;
  if (c.connect) c.sock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  for (const b of c.pending) emit({ type: "data", id, data: b.toString("base64") });
  c.pending = [];
  pumpSocket(id, c);
}
function data(id, b64) {
  const c = conns.get(id);
  if (c && !c.sock.destroyed) { try { c.sock.write(Buffer.from(b64, "base64")); } catch {} }
}
function close(id) {
  const c = conns.get(id);
  if (!c) return;
  conns.delete(id);
  if (!c.sock.destroyed) c.sock.end();
}
function dropConn(id, notify) {
  const c = conns.get(id);
  if (!c) return;
  conns.delete(id);
  try { c.sock.destroy(); } catch {}
  if (notify) emit({ type: "close", id });
}
// Back-pressure from the meeting connection: stop reading from local programs while it is full.
function flow(go) {
  flowing = go;
  for (const [, c] of conns) if (c.opened) { try { go ? c.sock.resume() : c.sock.pause(); } catch {} }
}

/* ------------------------------------------------------------------ public */

function state() { return { mode, paused, active: relayOn() && !!server, port, systemProxy: systemOn, systemProxySupported: systemProxySupported(), connections: conns.size }; }

async function setMode(next) {
  mode = next === "participant" ? "participant" : "owner";
  if (mode === "participant") {
    await startServer();
    if (!paused) systemOnNow();
  } else {
    systemOffNow();
    stopServer();
  }
  return state();
}
function setPaused(p) {
  paused = !!p;
  if (mode !== "participant") return;
  if (paused) { systemOffNow(); for (const [id] of conns) dropConn(id, true); }
  else systemOnNow();
}

function init(userDataDir) {
  backupFile = path.join(userDataDir, "proxy-backup.json");
  // CloudDesk was closed by force while "My IP" was on: put the owner's own settings back.
  if (systemProxySupported() && fs.existsSync(backupFile)) {
    try { restoreFrom(JSON.parse(fs.readFileSync(backupFile, "utf8"))); notifyWindows(); } catch {}
    try { fs.unlinkSync(backupFile); } catch {}
  }
}
function shutdown() { try { systemOffNow(); } catch {} stopServer(); mode = "owner"; }
function onEvent(fn) { emit = fn; }

module.exports = { init, shutdown, setMode, setPaused, state, opened, data, close, flow, onEvent, systemProxySupported, isLocalHost };
