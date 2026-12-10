/*
 * CloudDesk network route - PARTICIPANT side (the computer in control, "My IP").
 *
 * Opens the connections the owner's computer asks for, on THIS computer's internet line, and passes the bytes back
 * and forth through the meeting's data channel. Only while the participant has switched "My IP" on in this app.
 * Never to local or private addresses (the owner can never reach the participant's home network), checked again
 * after the name is looked up.
 */
const net = require("net");
const dns = require("dns");
const TEST_HOSTS = new Map(String(process.env.CLOUDDESK_TEST_RESOLVE || "").split(",").filter(Boolean).map(x => x.split("=")));   // automated tests only
const lookup = (host, opts, cb) => (TEST_HOSTS.has(host) ? cb(null, TEST_HOSTS.get(host)) : dns.lookup(host, opts, cb));
const { isLocalHost } = require("./netproxy");

const CHUNK = 32 * 1024;
const MAX = 400;
const ALLOW_LOCAL = process.env.CLOUDDESK_ALLOW_LOCAL === "1";          // automated tests only
const BIND = process.env.CLOUDDESK_TEST_BIND || undefined;               // automated tests only (simulated own address)

let emit = () => {};
let on = false;
let flowing = true;
const socks = new Map();

function enable(v) {
  on = !!v;
  if (!on) for (const [id, s] of socks) { socks.delete(id); try { s.destroy(); } catch {} }
  return { enabled: on };
}

function open(id, host, port) {
  const fail = err => emit({ type: "opened", id, ok: false, err });
  if (!on) return fail("\"My IP\" is off on the participant's computer.");
  if (socks.size >= MAX) return fail("Too many connections.");
  if (!host || !(port > 0 && port < 65536) || /[\s/\\]/.test(host)) return fail("Bad address.");
  if (!ALLOW_LOCAL && isLocalHost(host)) return fail("Local network addresses are not reached through the participant.");
  lookup(host, { all: false }, (err, address) => {
    if (err) return fail("The name could not be found.");
    if (!ALLOW_LOCAL && isLocalHost(address)) return fail("Local network addresses are not reached through the participant.");
    if (!on) return fail("\"My IP\" was switched off.");
    const s = net.connect({ host: address, port, localAddress: BIND });
    s.setNoDelay(true);
    let ready = false;
    socks.set(id, s);
    s.on("connect", () => {
      ready = true;
      emit({ type: "opened", id, ok: true });
      if (!flowing) s.pause();
    });
    s.on("data", chunk => {
      for (let i = 0; i < chunk.length; i += CHUNK) emit({ type: "data", id, data: chunk.slice(i, i + CHUNK).toString("base64") });
    });
    s.on("error", e => { if (!ready) { socks.delete(id); fail(e.code === "ECONNREFUSED" ? "Connection refused." : "Could not connect."); } });
    s.on("close", () => { if (socks.get(id) === s) { socks.delete(id); if (ready) emit({ type: "close", id }); } });
  });
}
function data(id, b64) { const s = socks.get(id); if (s && !s.destroyed) { try { s.write(Buffer.from(b64, "base64")); } catch {} } }
function close(id) { const s = socks.get(id); if (s) { socks.delete(id); try { s.end(); } catch {} } }
function flow(go) { flowing = go; for (const [, s] of socks) { try { go ? s.resume() : s.pause(); } catch {} } }
function onEvent(fn) { emit = fn; }

module.exports = { enable, open, data, close, flow, onEvent };
