/*
 * Where is this connection? (2.2.0, admin page only)
 *
 * 1. PRECISE: when the person allows it, the page (Chrome: browser location) or the desktop app (Windows location)
 *    sends its coordinates. They are turned into city / region / country here (reverse geocoding) and only the place
 *    name + accuracy are stored, never the coordinates. Shown as "precise".
 * 2. APPROXIMATE: otherwise the place comes from the public IP address. Internet providers often route a whole area
 *    through one hub, so this can be off by a city. Several free services are tried in turn. Shown as "approx.".
 * 3. A connection from the server's own network (localhost / 192.168.x.x ...) gets the server's public IP address and
 *    its place instead of "Local network".
 *
 * Results are cached (a day for IPs, a week for places, an hour for the server's own address). Never throws.
 *   GEOIP_URL          one service for IP lookups (tests use a local stand-in); "{ip}" is replaced
 *   GEOIP_SELF_URL     the service that tells the server its own public IP (default https://ipwho.is/)
 *   REVERSE_GEO_URL    coordinates -> place; "{lat}" / "{lon}" are replaced
 *   GEOIP_DISABLED     =1 turns every lookup off (the IP address is still stored)
 */
const { isLocalIp, normalizeIp, cleanText } = require("./client-info");

const cache = new Map();                 // key -> { at, value, pending }
const OK_TTL = 24 * 60 * 60 * 1000, FAIL_TTL = 10 * 60 * 1000, PLACE_TTL = 7 * 24 * 60 * 60 * 1000, SELF_TTL = 60 * 60 * 1000, MAX = 5000;
const LOCAL = { city: "", region: "", country: "Local network" };
const T = 4000;

const getJson = async url => {
  const r = await fetch(url, { signal: AbortSignal.timeout(T), headers: { Accept: "application/json", "User-Agent": "CloudDesk-server" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
};
const place = (city, region, country) => {
  const v = { city: cleanText(city, 80), region: cleanText(region, 80), country: cleanText(country, 80) };
  if (!v.city && !v.country) throw new Error("no location");
  return v;
};

// IP -> place. Each provider returns { ip?, city, region, country } or throws.
const PROVIDERS = [
  async ip => { const b = await getJson("https://ipwho.is/" + encodeURIComponent(ip)); if (!b || b.success === false) throw new Error((b && b.message) || "no answer"); return place(b.city, b.region, b.country); },
  async ip => { const b = await getJson("https://freeipapi.com/api/json/" + encodeURIComponent(ip)); return place(b.cityName, b.regionName, b.countryName); },
  async ip => { const b = await getJson("http://ip-api.com/json/" + encodeURIComponent(ip) + "?fields=status,message,city,regionName,country"); if (!b || b.status !== "success") throw new Error((b && b.message) || "no answer"); return place(b.city, b.regionName, b.country); }
];
async function lookupRemote(ip) {
  if (process.env.GEOIP_URL) {
    const tpl = process.env.GEOIP_URL;
    const url = tpl.includes("{ip}") ? tpl.replace("{ip}", encodeURIComponent(ip)) : tpl.replace(/\/?$/, "/") + encodeURIComponent(ip);
    const b = await getJson(url);
    if (!b || b.success === false) throw new Error((b && b.message) || "no answer");
    return place(b.city, b.region || b.regionName, b.country || b.country_name);
  }
  let last;
  for (const p of PROVIDERS) { try { return await p(ip); } catch (e) { last = e; } }
  throw last || new Error("no answer");
}

function cached(key, ttlOk, work) {
  const hit = cache.get(key), now = Date.now();
  if (hit && hit.pending) return hit.pending;
  if (hit && now - hit.at < (hit.value ? ttlOk : FAIL_TTL)) return Promise.resolve(hit.value);
  const pending = work().then(v => v, () => null).then(value => {
    cache.set(key, { at: Date.now(), value });
    if (cache.size > MAX) cache.delete(cache.keys().next().value);
    return value;
  });
  cache.set(key, { at: now, value: hit ? hit.value : null, pending });
  return pending;
}

// IP -> { city, region, country } or null. Local addresses -> "Local network" (use selfLocate for those).
async function locate(ipIn) {
  const ip = normalizeIp(ipIn);
  if (isLocalIp(ip)) return { ...LOCAL };
  if (process.env.GEOIP_DISABLED === "1") return null;
  return cached("ip:" + ip, OK_TTL, () => lookupRemote(ip));
}

// The server's own public IP address and its place: used for connections from the server's own network.
async function selfLocate() {
  if (process.env.GEOIP_DISABLED === "1") return null;
  return cached("self", SELF_TTL, async () => {
    const b = await getJson(process.env.GEOIP_SELF_URL || "https://ipwho.is/");
    if (!b || b.success === false || !b.ip) throw new Error("no answer");
    const ip = normalizeIp(String(b.ip));
    if (isLocalIp(ip)) throw new Error("not public");
    let loc = null;
    try { loc = place(b.city, b.region || b.regionName, b.country || b.country_name); } catch { loc = await locate(ip); }
    return { ip, ...(loc || { city: "", region: "", country: "" }) };
  });
}

// Coordinates -> { city, region, country } or null.
const okCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
async function reverse(lat, lon) {
  lat = Number(lat); lon = Number(lon);
  if (!okCoord(lat, lon) || process.env.GEOIP_DISABLED === "1") return null;
  const key = "geo:" + lat.toFixed(3) + "," + lon.toFixed(3);
  return cached(key, PLACE_TTL, async () => {
    const tpl = process.env.REVERSE_GEO_URL || "https://api.bigdatacloud.net/data/reverse-geocode-client?latitude={lat}&longitude={lon}&localityLanguage=en";
    const b = await getJson(tpl.replace("{lat}", lat.toFixed(5)).replace("{lon}", lon.toFixed(5)));
    return place(b.city || b.locality || (b.address && (b.address.city || b.address.town || b.address.village)), b.principalSubdivision || (b.address && b.address.state), b.countryName || (b.address && b.address.country));
  });
}

const label = loc => (loc ? [...new Set([loc.city, loc.region, loc.country].filter(Boolean))].join(", ") : "");

module.exports = { locate, selfLocate, reverse, okCoord, label, _cache: cache };
