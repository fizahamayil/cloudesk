/*
 * Who is calling (2.2.0): which kind of CloudDesk client, from which public IP address, and - for the Windows desktop
 * app only - the device details it sends with its heartbeat.
 *
 *  - Desktop app or browser: the desktop app is Electron, whose User-Agent contains "Electron/<version>" (and
 *    "CloudDesk/<version>"). A page may also say it is the app (body.client = "desktop-app"), but that claim is only
 *    believed together with that User-Agent, so a normal browser can never appear as the app.
 *  - IP address: req.ip. Express takes it from X-Forwarded-For only when the connection comes from a proxy we trust
 *    (server.js: "trust proxy" = loopback by default, so a Microsoft dev tunnel or a local reverse proxy on THIS computer
 *    is trusted, while a visitor cannot invent an address by sending the header directly). TRUST_PROXY in .env can
 *    widen it for a proxy on another machine.
 *  - Device details are validated strictly (format, length) before anything is stored.
 */

function browserName(ua) {
  ua = String(ua || "");
  if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
  if (/CriOS\/|Chrome\/|Chromium\/|HeadlessChrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return "Safari";
  return ua ? "Browser" : "Unknown";
}

function isDesktopAppUA(ua) { return /\bElectron\/\d|\bCloudDesk\/\d/.test(String(ua || "")); }

// { client: "desktop-app" | "browser", browserName: "Chrome" | ... , label: "Desktop app" | "Chrome" }
function detectClient(req) {
  const ua = String((req.headers && req.headers["user-agent"]) || "");
  if (isDesktopAppUA(ua)) return { client: "desktop-app", browserName: "", label: "Desktop app" };
  const name = browserName(ua);
  return { client: "browser", browserName: name, label: name };
}

function normalizeIp(ip) {
  ip = String(ip || "").trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip.startsWith("[") && ip.includes("]")) ip = ip.slice(1, ip.indexOf("]"));
  return ip.slice(0, 64);
}

function clientIp(req) { return normalizeIp(req.ip || (req.socket && req.socket.remoteAddress) || ""); }

// loopback, private networks, link-local, carrier-grade NAT, IPv6 unique-local: no city can be found for these
function isLocalIp(ip) {
  ip = normalizeIp(ip).toLowerCase();
  if (!ip) return true;
  if (ip === "::1" || ip === "::" || ip === "localhost") return true;
  const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ||
           (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(ip);
}

/* ---------- desktop app device details ---------- */
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
const cleanMac = v => {
  const s = String(v || "").trim();
  if (!MAC.test(s)) return "";
  const mac = s.toLowerCase().replace(/-/g, ":");
  return mac === "00:00:00:00:00:00" ? "" : mac;
};
const cleanText = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/, IPV6 = /^[0-9a-f:]{2,45}$/i;
const cleanIp = v => { const s = String(v || "").trim(); return IPV4.test(s) || IPV6.test(s) ? s : ""; };

// Returns the validated details, or null when nothing usable was sent.
function validateDevice(d) {
  if (!d || typeof d !== "object") return null;
  const out = {
    mac: cleanMac(d.mac),
    otherMacs: Array.isArray(d.otherMacs) ? [...new Set(d.otherMacs.slice(0, 16).map(x => {
      const mac = cleanMac(x && typeof x === "object" ? x.mac : x);
      const name = x && typeof x === "object" ? cleanText(x.name, 60) : "";
      return mac ? (name ? `${mac} (${name})` : mac) : "";
    }).filter(Boolean))] : [],
    adapter: cleanText(d.adapter, 60),
    localIp: cleanIp(d.localIp),
    computerName: cleanText(d.computerName, 64),
    windowsVersion: cleanText(d.windowsVersion, 80),
    appVersion: cleanText(d.appVersion, 20),
    randomMac: d.randomMac === true
  };
  return out.mac || out.computerName || out.localIp ? out : null;
}

module.exports = { browserName, isDesktopAppUA, detectClient, normalizeIp, clientIp, isLocalIp, validateDevice, cleanText };
