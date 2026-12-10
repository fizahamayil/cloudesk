/*
 * IP addresses of THIS computer, for the meeting's "Network" panels (CloudDesk app only).
 *
 * Why this lives in the main process (and not in the page like in Chrome):
 *  - A page can only ask "which address did this one request come from", so it sees ONE public address. Here each
 *    lookup is forced over IPv4 and over IPv6 separately, so a computer with both gets both.
 *  - Node's https module does not use the Windows proxy. During Desktop Access "My IP" that proxy sends this
 *    computer's traffic through the other person's line; a lookup through it would report THEIR address as ours.
 *  - The local network addresses (Wi-Fi / Ethernet) come from the operating system. They are shown to this
 *    computer's own user only; the page never sends them to the other participant.
 *
 * Nothing is invented: an address appears only when a lookup service or the operating system reported it.
 * Services: api4.ipify.org (IPv4 only), api6.ipify.org (IPv6 only), ipwho.is (country of the main address).
 */
const https = require("https");
const os = require("os");
const net = require("net");

const CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 6000;
let cache = null;            // { at, value }
let running = null;          // the lookup in progress (callers share it)

function getJson(url, family, timeoutMs = TIMEOUT_MS, httpsGet = https.get) {
  return new Promise(resolve => {
    let done = false;
    let req, hard = null;
    const finish = v => { if (!done) { done = true; clearTimeout(hard); resolve(v); } };
    // hard deadline for the whole request: the socket "timeout" option does not cover a DNS lookup that never answers
    hard = setTimeout(() => { try { req && req.destroy(); } catch {} finish(null); }, timeoutMs + 1000);
    try {
      req = httpsGet(url, { family: family || undefined, agent: false, timeout: timeoutMs, headers: { Accept: "application/json" } }, res => {
        if (res.statusCode !== 200) { res.resume(); return finish(null); }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", c => { body += c; if (body.length > 65536) { req.destroy(); finish(null); } });
        res.on("end", () => { try { finish(JSON.parse(body)); } catch { finish(null); } });
        res.on("error", () => finish(null));
      });
    } catch { return finish(null); }
    req.on("timeout", () => { req.destroy(); finish(null); });
    req.on("error", () => finish(null));
  });
}

const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const familyOf = ip => (net.isIPv6(ip) ? "IPv6" : net.isIPv4(ip) ? "IPv4" : "");

// Wi-Fi / Ethernet addresses of this computer. Loopback, link-local (169.254.x / fe80::) and virtual adapters with
// internal addresses are left out: nobody can reach this computer on them.
function localAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      if (!a || a.internal || !a.address) continue;
      const ip = String(a.address).split("%")[0];
      const family = familyOf(ip);
      if (!family) continue;
      if (/^169\.254\./.test(ip) || /^fe80:/i.test(ip)) continue;
      if (out.some(x => x.ip === ip)) continue;
      out.push({ ip, family, kind: "local", iface: clip(name, 60) });
    }
  }
  return out.slice(0, 12);
}

async function lookupPublic(httpsGet) {
  const [v4, v6, geo] = await Promise.all([
    getJson("https://api4.ipify.org?format=json", 4, TIMEOUT_MS, httpsGet),
    getJson("https://api6.ipify.org?format=json", 6, TIMEOUT_MS, httpsGet),
    getJson("https://ipwho.is/", 0, TIMEOUT_MS, httpsGet)
  ]);
  const list = [];
  const add = (ip, extra) => {
    ip = clip(ip, 60);
    const family = familyOf(ip);
    if (!family || list.some(x => x.ip === ip)) return;
    list.push({ ip, family, kind: "public", country: "", flag: "", ...extra });
  };
  if (v4 && v4.ip) add(v4.ip);
  if (v6 && v6.ip) add(v6.ip);
  if (geo && geo.success !== false && geo.ip) {
    const extra = { country: clip(geo.country, 60), flag: clip(geo.flag && geo.flag.emoji, 8) };
    const same = list.find(x => x.ip === clip(geo.ip, 60));
    if (same) Object.assign(same, extra); else add(geo.ip, extra);
    list.forEach(x => { if (!x.country) Object.assign(x, extra); });   // one connection, one country
  }
  return list;
}

/** { ok, at, public: [{ip,family,kind,country,flag}], local: [{ip,family,kind,iface}], error } */
async function lookup({ force = false, httpsGet, ifaces } = {}) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  if (running) return running;
  running = (async () => {
    let pub = [], local = [];
    try { local = localAddresses(ifaces); } catch {}
    try { pub = await lookupPublic(httpsGet); } catch {}
    const value = {
      ok: pub.length > 0, at: Date.now(), public: pub, local,
      error: pub.length ? "" : (local.length ? "The public IP address could not be looked up (no internet, or the lookup was blocked)." : "This computer has no network connection.")
    };
    cache = value.ok ? { at: Date.now(), value } : null;   // a failure is never kept: the next request tries again
    return value;
  })();
  try { return await running; } finally { running = null; }
}

function clearCache() { cache = null; }

module.exports = { lookup, localAddresses, clearCache, _getJson: getJson };
