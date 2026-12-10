/*
 * This computer's network identity for the online status (2.2.0, desktop app only).
 *
 * Reads Node's own os.networkInterfaces() / os.hostname() / os.release() - nothing is run, nothing leaves the computer
 * except in the heartbeat to the CloudDesk server (shown to the server's admins only; the user is told on first start).
 *
 *   mac         the adapter used for the internet: not internal, has a normal IPv4 address, and - when there is a
 *               choice - not a virtual / VPN / Hyper-V / WSL / Docker / VirtualBox / VMware / Bluetooth adapter
 *   otherMacs   the other real adapters ({ name, mac })
 *   localIp     that adapter's IPv4 address
 *   randomMac   true when the address is a "locally administered" one: Windows' "Random hardware addresses" for
 *               Wi-Fi uses those, so that MAC can change; the computer name is stored as well for that reason
 */
const os = require("os");

const VIRTUAL = /virtual|vmware|vbox|virtualbox|hyper-v|vethernet|wsl|docker|vpn|tap|tun\b|tunnel|wireguard|wg\d|tailscale|zerotier|hamachi|npcap|loopback|pseudo|teredo|isatap|bluetooth|bridge|vnic|utun|awdl|llw|anyconnect|fortinet|openvpn|nordlynx|radmin|virbr|veth|br-|cloudflare/i;
const PREFERRED = /^(wi-?fi|wlan|wireless|ethernet|eth\d|en\d|wlp|enp|eno)/i;
const ZERO = "00:00:00:00:00:00";

const isPrivateV4 = a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
const isLinkLocalV4 = a => /^169\.254\./.test(a);
// the second hex digit of the first byte has the "locally administered" bit (x2, x6, xA, xE)
const isRandomMac = mac => /^[0-9a-f][26ae]:/i.test(mac);

function windowsVersion(release, platform) {
  if (platform !== "win32") return platform === "darwin" ? "macOS " + release : (platform || "") + " " + release;
  const m = String(release || "").match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return "Windows " + release;
  const build = Number(m[3]);
  const name = Number(m[1]) === 10 ? (build >= 22000 ? "Windows 11" : "Windows 10") : "Windows " + m[1] + "." + m[2];
  return `${name} (build ${build})`;
}

// opts (tests only): { ifaces, hostname, release, platform, appVersion }
function collect(opts = {}) {
  const ifaces = opts.ifaces || os.networkInterfaces();
  const adapters = [];
  for (const [name, addrs] of Object.entries(ifaces || {})) {
    const list = Array.isArray(addrs) ? addrs : [];
    const real = list.filter(a => a && !a.internal);
    if (!real.length) continue;
    const mac = String((real.find(a => a.mac && a.mac !== ZERO) || {}).mac || "").toLowerCase();
    if (!mac || mac === ZERO) continue;
    const v4 = real.find(a => (a.family === "IPv4" || a.family === 4) && !isLinkLocalV4(a.address));
    adapters.push({ name, mac, ipv4: v4 ? v4.address : "", virtual: VIRTUAL.test(name), preferred: PREFERRED.test(name) });
  }
  const score = a => (a.ipv4 ? 8 : 0) + (a.virtual ? 0 : 4) + (a.ipv4 && isPrivateV4(a.ipv4) ? 2 : 0) + (a.preferred ? 1 : 0);
  const ranked = adapters.slice().sort((a, b) => score(b) - score(a));
  const main = ranked.find(a => a.ipv4) || null;
  const seen = new Set(main ? [main.mac] : []);
  const others = ranked.filter(a => a !== main && !seen.has(a.mac) && seen.add(a.mac)).map(a => ({ name: a.name, mac: a.mac }));
  const platform = opts.platform || process.platform;
  return {
    mac: main ? main.mac : "",
    adapter: main ? main.name : "",
    randomMac: !!(main && isRandomMac(main.mac)),
    otherMacs: others,
    localIp: main ? main.ipv4 : "",
    computerName: String(opts.hostname || os.hostname() || "").slice(0, 64),
    windowsVersion: windowsVersion(opts.release || os.release(), platform),
    appVersion: String(opts.appVersion || "")
  };
}

/* ---------- Windows location (precise place on the admin page) ----------
   Uses Windows' own location service (Settings > Privacy > Location: "Location services" and "Let desktop apps
   access your location" must be on). Asked in the background at most every 30 minutes; never blocks anything.
   Only { lat, lon, acc } is sent to the CloudDesk server, which keeps just the place name. */
const { execFile } = require("child_process");
let geoCache = null, geoAt = 0, geoBusy = false;
const PS = "Add-Type -AssemblyName System.Device; $w = New-Object System.Device.Location.GeoCoordinateWatcher('Default'); " +
  "$null = $w.TryStart($true, [TimeSpan]::FromSeconds(8)); $t = 0; while (($w.Status -ne 'Ready') -and ($t -lt 80)) { Start-Sleep -Milliseconds 100; $t++ }; " +
  "$l = $w.Position.Location; if ($l -and -not $l.IsUnknown) { [string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0};{1};{2}', $l.Latitude, $l.Longitude, $l.HorizontalAccuracy) }";
function parseLocation(out) {
  const m = String(out || "").trim().match(/^(-?\d+(?:\.\d+)?);(-?\d+(?:\.\d+)?);(\d+(?:\.\d+)?|NaN)?/);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]), acc = Number(m[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
  return { lat, lon, acc: Number.isFinite(acc) ? Math.round(acc) : 0 };
}
function refreshLocation(platform = process.platform) {
  if (platform !== "win32" || geoBusy) return;
  geoBusy = true;
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS], { timeout: 15000, windowsHide: true }, (err, out) => {
    geoBusy = false; geoAt = Date.now();
    geoCache = err ? geoCache : parseLocation(out);
  });
}
function cachedLocation() {
  if (Date.now() - geoAt > 30 * 60 * 1000) refreshLocation();
  return geoCache;
}

module.exports = { collect, windowsVersion, isRandomMac, cachedLocation, parseLocation };
