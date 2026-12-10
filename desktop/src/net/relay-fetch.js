/*
 * Chrome Access "My IP" when the person in control uses the CloudDesk APP (not Chrome).
 *
 * In Chrome this job is done by the participant's CloudDesk extension (extension/network.js, participant side).
 * The app has no extension, so its main process makes the same request on THIS computer's internet connection and
 * returns the same answer format: { status, headers: [{ name, value }], body: base64 } or { error, reason }.
 *
 *  - Only http(s) web addresses; never local / private network addresses (checked again after the name lookup).
 *  - No cookies or logins of this computer are ever added: only the headers the owner's Chrome sent travel along.
 *  - Redirects are not followed (the owner's Chrome follows them itself), nothing is stored or logged.
 */
const http = require("http");
const https = require("https");
const dns = require("dns");
// automated tests only: "name=1.2.3.4,other=5.6.7.8" stands in for DNS (test host names do not exist)
const TEST_HOSTS = new Map(String(process.env.CLOUDDESK_TEST_RESOLVE || "").split(",").filter(Boolean).map(x => x.split("=")));
const lookup = (host, cb) => (TEST_HOSTS.has(host) ? cb(null, TEST_HOSTS.get(host), 4) : dns.lookup(host, cb));
const zlib = require("zlib");
const { isLocalHost } = require("./netproxy");

const TIMEOUT_MS = 55000;
const MAX_RESPONSE = 25 * 1024 * 1024;
const MAX_UPLOAD_B64 = 28 * 1024 * 1024;
const ALLOW_LOCAL = process.env.CLOUDDESK_ALLOW_LOCAL === "1";        // automated tests only
const BIND = process.env.CLOUDDESK_TEST_BIND || undefined;             // automated tests only (simulated own address)
const DROP = /^(host|connection|content-length|accept-encoding|keep-alive|transfer-encoding|te|trailer|upgrade|expect|via|proxy-.*|sec-.*)$/i;

let enabled = false;
function enable(on) { enabled = !!on; return { relay: enabled }; }

function relayFetch(q) {
  return new Promise(resolve => {
    if (!enabled) return resolve({ error: "\"My IP\" is off.", reason: "blocked" });
    let u;
    try { u = new URL(String(q && q.url)); } catch { return resolve({ error: "bad url", reason: "blocked" }); }
    if (u.protocol !== "http:" && u.protocol !== "https:") return resolve({ error: "Only web addresses can be loaded.", reason: "blocked" });
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (!ALLOW_LOCAL && isLocalHost(host)) return resolve({ error: "Local network addresses are not loaded through the participant.", reason: "blocked" });
    const method = String(q.method || "GET").toUpperCase().slice(0, 16);
    const headers = {};
    for (const [k, v] of Object.entries(q.headers || {})) if (typeof v === "string" && !DROP.test(k)) headers[k.toLowerCase()] = v;
    if (q.cookie) headers.cookie = String(q.cookie);
    headers["accept-encoding"] = "gzip, deflate, br";
    let body = null;
    if (Array.isArray(q.body) && q.body.length && !/^(GET|HEAD)$/.test(method)) {
      if (q.body.reduce((n, b) => n + String(b).length, 0) > MAX_UPLOAD_B64) return resolve({ error: "The upload is too large.", reason: "blocked" });
      body = Buffer.concat(q.body.map(b => Buffer.from(String(b), "base64")));
    }
    lookup(host, (err, address, family) => {
      if (err) return resolve({ error: "The website could not be reached from the participant's connection.", reason: "dns" });
      if (!ALLOW_LOCAL && isLocalHost(address)) return resolve({ error: "Local network addresses are not loaded through the participant.", reason: "blocked" });
      const lib = u.protocol === "https:" ? https : http;
      const req = lib.request({ method, host: address, family, servername: net_isIp(host) ? undefined : host, port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search, headers: { host: u.host, ...headers }, localAddress: BIND, timeout: TIMEOUT_MS }, res => {
        const chunks = []; let n = 0, tooBig = false;
        const enc = String(res.headers["content-encoding"] || "").toLowerCase();
        let stream = res;
        if (enc === "gzip" || enc === "x-gzip") stream = res.pipe(zlib.createGunzip());
        else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
        else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
        stream.on("data", c => { n += c.length; if (n > MAX_RESPONSE) { tooBig = true; req.destroy(); } else chunks.push(c); });
        stream.on("error", () => resolve({ error: "The answer could not be read.", reason: "failed" }));
        stream.on("end", () => {
          if (tooBig) return resolve({ error: "The response is larger than 25 MB.", reason: "blocked" });
          const list = [];
          for (let i = 0; i < res.rawHeaders.length; i += 2) {
            const name = res.rawHeaders[i];
            if (!/^(content-encoding|content-length|transfer-encoding|connection|keep-alive)$/i.test(name)) list.push({ name, value: res.rawHeaders[i + 1] || "" });
          }
          resolve({ status: res.statusCode, headers: list, body: Buffer.concat(chunks).toString("base64") });
        });
        res.on("aborted", () => resolve({ error: tooBig ? "The response is larger than 25 MB." : "The website stopped answering.", reason: tooBig ? "blocked" : "failed" }));
      });
      req.on("timeout", () => { req.destroy(); resolve({ error: "The website did not answer in time.", reason: "timeout" }); });
      req.on("error", e => resolve({ error: "The website could not be reached from the participant's connection.", reason: e.code === "ECONNREFUSED" ? "refused" : "failed" }));
      if (body) req.write(body);
      req.end();
    });
  });
}
const net_isIp = h => require("net").isIP(h) !== 0;

module.exports = { enable, relayFetch };
