// desktop/src/net/ip-info.js (2.1.0 update): this computer's IP addresses for the meeting's Network panels.
// The lookup services are replaced by a stand-in https.get; the addresses below are documentation ranges
// (RFC 5737 / RFC 3849), used only as test input.
const EventEmitter = require("events");
const ipInfo = require("../desktop/src/net/ip-info");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };

// answers: url-prefix -> { status, body } | "timeout" | "error"
function fakeGet(answers, log = []) {
  return (url, opts, cb) => {
    log.push({ url, family: opts.family, agent: opts.agent });
    const req = new EventEmitter();
    req.destroy = () => {};
    const key = Object.keys(answers).find(k => url.startsWith(k));
    const a = answers[key];
    setImmediate(() => {
      if (!a || a === "error") return req.emit("error", new Error("ENETUNREACH"));
      if (a === "timeout") return req.emit("timeout");
      const res = new EventEmitter();
      res.statusCode = a.status || 200;
      res.setEncoding = () => {}; res.resume = () => {};
      cb(res);
      if (res.statusCode === 200) { res.emit("data", typeof a.body === "string" ? a.body : JSON.stringify(a.body)); res.emit("end"); }
    });
    return req;
  };
}
const V4 = "https://api4.ipify.org", V6 = "https://api6.ipify.org", GEO = "https://ipwho.is/";
const IFACES = {
  "Wi-Fi": [{ address: "192.168.1.23", family: "IPv4", internal: false }, { address: "fe80::1%12", family: "IPv6", internal: false }, { address: "2001:db8::23", family: "IPv6", internal: false }],
  "Loopback": [{ address: "127.0.0.1", family: "IPv4", internal: true }],
  "APIPA": [{ address: "169.254.10.1", family: "IPv4", internal: false }]
};

(async () => {
  let log = [];
  let r = await ipInfo.lookup({ force: true, ifaces: IFACES, httpsGet: fakeGet({ [V4]: { body: { ip: "198.51.100.7" } }, [V6]: { body: { ip: "2001:db8:abcd::7" } }, [GEO]: { body: { success: true, ip: "2001:db8:abcd::7", country: "Pakistan", flag: { emoji: "🇵🇰" } } } }, log) });
  check("both public addresses are listed (IPv4 and IPv6)", r.ok && r.public.map(x => x.ip).join() === "198.51.100.7,2001:db8:abcd::7", r.public.map(x => x.ip).join());
  check("each address is labelled with its family", r.public[0].family === "IPv4" && r.public[1].family === "IPv6");
  check("country from the lookup service is attached", r.public.every(x => x.country === "Pakistan" && x.flag === "🇵🇰"));
  check("IPv4 lookup is forced over IPv4 and IPv6 over IPv6", log.find(l => l.url.startsWith(V4)).family === 4 && log.find(l => l.url.startsWith(V6)).family === 6);
  check("lookups bypass any proxy agent (agent:false) so 'My IP' never reports the other person's address", log.every(l => l.agent === false));
  check("local addresses: Wi-Fi IPv4 + global IPv6, no loopback / link-local / 169.254", r.local.map(x => x.ip).join() === "192.168.1.23,2001:db8::23", r.local.map(x => x.ip).join());
  check("local addresses carry the adapter name", r.local.every(x => x.iface === "Wi-Fi" && x.kind === "local"));

  log = [];
  const again = await ipInfo.lookup({ ifaces: IFACES, httpsGet: fakeGet({}, log) });
  check("a second request within a minute uses the cache (no new lookups)", again === r && log.length === 0);
  const forced = await ipInfo.lookup({ force: true, ifaces: IFACES, httpsGet: fakeGet({ [V4]: { body: { ip: "203.0.113.9" } } }, log) });
  check("refresh (force) looks up again and shows the new address", forced.public.map(x => x.ip).join() === "203.0.113.9" && log.length === 3, forced.public.map(x => x.ip).join());

  r = await ipInfo.lookup({ force: true, ifaces: {}, httpsGet: fakeGet({ [V4]: { body: { ip: "198.51.100.7" } }, [V6]: "timeout", [GEO]: "error" }) });
  check("IPv6 unavailable: only the IPv4 address, no invented IPv6", r.ok && r.public.length === 1 && r.public[0].ip === "198.51.100.7");

  r = await ipInfo.lookup({ force: true, ifaces: {}, httpsGet: fakeGet({ [V4]: { body: { ip: "<script>" } }, [V6]: { body: "not json" }, [GEO]: { status: 500 } }) });
  check("garbage answers are rejected (no address shown)", !r.ok && r.public.length === 0, JSON.stringify(r.public));
  check("offline with no adapters: a clear reason", r.error === "This computer has no network connection.", r.error);

  r = await ipInfo.lookup({ force: true, ifaces: IFACES, httpsGet: fakeGet({}) });
  check("offline but on a local network: the reason says the public lookup failed", !r.ok && /public IP address could not be looked up/.test(r.error) && r.local.length === 2, r.error);
  let r2 = await ipInfo.lookup({ ifaces: IFACES, httpsGet: fakeGet({ [V4]: { body: { ip: "198.51.100.8" } } }) });
  check("a failed lookup is not cached: the next request tries again", r2.ok && r2.public[0].ip === "198.51.100.8");

  const slow = fakeGet({ [V4]: { body: { ip: "198.51.100.9" } } }, log = []);
  const [a, b] = await Promise.all([ipInfo.lookup({ force: true, ifaces: {}, httpsGet: slow }), ipInfo.lookup({ force: true, ifaces: {}, httpsGet: slow })]);
  check("two requests at the same time share one lookup", a === b && log.length === 3, log.length);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
