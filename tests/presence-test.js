// 2.2.0 online status, IP / place, desktop-app device details, the admin API and the meeting's client badges
// (server side). Runs the REAL backend/server.js on the in-memory stand-in (harness.js). Short timeouts so
// "offline after 60 s" can be checked in seconds (PRESENCE_TIMEOUT_MS is the documented .env setting).
// The place lookup goes to a local stand-in (GEOIP_URL); the addresses are documentation ranges (RFC 5737).
// Run: node presence-test.js
const http = require("http");
process.env.PORT = process.env.PORT || "3107";
process.env.PRESENCE_TIMEOUT_MS = "1500";
process.env.PRESENCE_SWEEP_MS = "250";
const GEO_PORT = 3197;
process.env.GEOIP_URL = `http://127.0.0.1:${GEO_PORT}/{ip}`;
// The server's own public IP is "unknown" until the 2.2.0 section below (no lookup ever leaves this computer: the
// default self lookup is a real internet service, which made this test depend on the network).
process.env.GEOIP_SELF_URL = `http://127.0.0.1:${GEO_PORT}/self-unknown`;
const geoHits = [];
const geo = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  if (req.url === "/self-unknown") return res.end(JSON.stringify({ success: false, message: "unknown" }));
  if (req.url === "/self") return res.end(JSON.stringify({ success: true, ip: "203.0.113.77", city: "Faisalabad", region: "Punjab", country: "Pakistan" }));
  if (req.url.startsWith("/rev?")) {
    const q = new URL(req.url, "http://x").searchParams;
    geoHits.push("rev:" + q.get("lat") + "," + q.get("lon"));
    return res.end(JSON.stringify({ city: "Faisalabad", principalSubdivision: "Punjab", countryName: "Pakistan" }));
  }
  const ip = decodeURIComponent(req.url.slice(1));
  geoHits.push(ip);
  res.end(JSON.stringify(ip.startsWith("203.0.113.") ? { success: true, ip, city: "Lahore", country: "Pakistan" } : { success: false, message: "reserved range" }));
}).listen(GEO_PORT, "127.0.0.1");

const harness = require("./harness.js");
const path = require("path");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const presence = require(path.resolve(__dirname, "../backend/routes/presence"));
const BASE = "http://127.0.0.1:" + process.env.PORT;
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 300) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = {
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
  app: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) CloudDesk/2.2.0 Chrome/138.0.7204.97 Electron/37.2.0 Safari/537.36"
};
let ADMIN_TOKEN = "";
async function req(method, p, { token, body, ua = UA.chrome, xff, raw, type, admin } = {}) {
  if (token === undefined && p.startsWith("/api/admin/")) token = tok("b00000000000000000000003");
  const headers = { "User-Agent": ua, "Content-Type": type || "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...(xff ? { "X-Forwarded-For": xff } : {}), ...(admin ? { "X-Admin-Token": admin } : {}) };
  const r = await fetch(BASE + p, { method, headers, body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
const user = id => harness.userStore.find(u => String(u._id) === id);
const conn = id => harness.connectionStore.find(c => c._id === id);
const openOf = id => harness.connectionStore.filter(c => c.userId === id && !c.disconnectedAt);

(async () => {
  await sleep(600);
  const A = "b00000000000000000000001", B = "b00000000000000000000002", ADM = "b00000000000000000000003", C = "b00000000000000000000004";
  harness.userStore.push({ _id: A, name: "Jake Doe", email: "jake@example.com" }, { _id: B, name: "Sara Lee", email: "sara@example.com" },
    { _id: ADM, name: "Admin Person", email: require("../backend/lib/config").ADMIN_EMAILS[0] }, { _id: C, name: "Carl Kim", email: "carl@example.com" });

  // ---------- heartbeat -> online ----------
  let r = await req("POST", "/api/presence/heartbeat", { body: { page: "dashboard.html" } });
  check("heartbeat without a login is refused (401)", r.status === 401, r.status);
  r = await req("POST", "/api/presence/heartbeat", { token: tok(A), body: { page: "dashboard.html" }, xff: "198.51.100.9, 203.0.113.5" });
  const c1 = r.body.connId;
  check("Chrome heartbeat: accepted, a connection id and the 25 s interval come back", r.status === 200 && /^c[\w-]{16,}$/.test(c1) && r.body.interval === 25000, JSON.stringify(r.body));
  check("Chrome heartbeat: detected as a browser named Chrome", r.body.client === "browser" && r.body.browserName === "Chrome", JSON.stringify(r.body));
  check("heartbeat -> the user is online", user(A).online === true && !!user(A).lastSeenAt, JSON.stringify({ online: user(A).online }));
  check("lastClient is 'chrome'", user(A).lastClient === "chrome", user(A).lastClient);
  // ---------- IP and place ----------
  check("IP from X-Forwarded-For behind the local proxy / dev tunnel (the address nearest the proxy)", conn(c1).ip === "203.0.113.5" && user(A).lastIp === "203.0.113.5", conn(c1).ip);
  const located = await waitFor(() => conn(c1).city === "Lahore" && user(A).lastLocation && user(A).lastLocation.country === "Pakistan");
  check("approximate city / country looked up from the IP and stored (connection + user)", !!located, JSON.stringify({ city: conn(c1).city, country: conn(c1).country, user: user(A).lastLocation }));
  r = await req("POST", "/api/presence/heartbeat", { token: tok(A), body: { connId: c1, page: "dashboard.html" }, xff: "203.0.113.5" });
  check("the same page keeps its connection on the next heartbeat (no duplicate)", r.body.connId === c1 && openOf(A).length === 1, openOf(A).length);
  check("the place of a known IP is cached (looked up once)", geoHits.filter(x => x === "203.0.113.5").length === 1, JSON.stringify(geoHits));
  const lb = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { page: "index.html" } });
  await waitFor(() => conn(lb.body.connId).country);
  check("a local address is shown as 'Local network' (never sent to the lookup service)", conn(lb.body.connId).country === "Local network" && !geoHits.includes("127.0.0.1"), JSON.stringify({ ip: conn(lb.body.connId).ip, country: conn(lb.body.connId).country }));
  const bad = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { page: "x" }, xff: "198.51.100.77" });
  await sleep(300);
  check("a failed place lookup stores the IP only", conn(bad.body.connId).ip === "198.51.100.77" && !conn(bad.body.connId).country, JSON.stringify(conn(bad.body.connId)));

  // ---------- no MAC from Chrome ----------
  const device = { mac: "A4-B1-C2-D3-E4-F5", otherMacs: [{ name: "Ethernet", mac: "10:20:30:40:50:60" }, "bad-mac"], adapter: "Wi-Fi", localIp: "192.168.1.23", computerName: "DESKTOP-JAKE", windowsVersion: "Windows 11 (build 22631)", appVersion: "2.2.0", randomMac: false };
  r = await req("POST", "/api/presence/heartbeat", { token: tok(A), body: { connId: c1, page: "dashboard.html", client: "desktop-app", device }, xff: "203.0.113.5" });
  check("Chrome cannot send a MAC address or computer name (even when it claims to be the app)", !conn(c1).mac && !conn(c1).computerName && !user(A).lastMac && conn(c1).client === "browser", JSON.stringify({ mac: conn(c1).mac, cn: conn(c1).computerName, client: conn(c1).client }));

  // ---------- desktop app vs Chrome, MAC / computer name ----------
  r = await req("POST", "/api/presence/heartbeat", { token: tok(A), ua: UA.app, body: { page: "meeting.html", meetingCode: "abc234", client: "desktop-app", device }, xff: "203.0.113.5" });
  const c2 = r.body.connId;
  check("desktop app heartbeat: detected as the desktop app", r.status === 200 && r.body.client === "desktop-app" && conn(c2).client === "desktop-app", JSON.stringify(r.body));
  check("desktop app: MAC address stored (normalized) with the computer name", conn(c2).mac === "a4:b1:c2:d3:e4:f5" && conn(c2).computerName === "DESKTOP-JAKE" && conn(c2).localIp === "192.168.1.23", JSON.stringify(conn(c2)));
  check("desktop app: the other adapters' MACs are kept, invalid ones dropped", JSON.stringify(conn(c2).otherMacs) === JSON.stringify(["10:20:30:40:50:60 (Ethernet)"]), JSON.stringify(conn(c2).otherMacs));
  check("desktop app: Windows and app version stored", conn(c2).windowsVersion === "Windows 11 (build 22631)" && conn(c2).appVersion === "2.2.0");
  check("desktop app: the user's lastMac / lastComputerName / lastClient", user(A).lastMac === "a4:b1:c2:d3:e4:f5" && user(A).lastComputerName === "DESKTOP-JAKE" && user(A).lastClient === "desktop-app", JSON.stringify({ m: user(A).lastMac, n: user(A).lastComputerName, c: user(A).lastClient }));
  check("the current page and meeting code are stored", conn(c2).page === "meeting.html" && conn(c2).meetingCode === "ABC234", conn(c2).meetingCode);
  check("same user in the app AND in Chrome = two live connections", openOf(A).length === 2, openOf(A).length);
  r = await req("POST", "/api/presence/heartbeat", { token: tok(B), ua: UA.app, body: { page: "dashboard.html", device: { mac: "zz:zz", computerName: "<script>x</script>PC\u0007", localIp: "not-an-ip" } } });
  check("invalid device details are cleaned (bad MAC / IP dropped, markup removed)", !conn(r.body.connId).mac && conn(r.body.connId).computerName === "scriptx/scriptPC" && !conn(r.body.connId).localIp, JSON.stringify(conn(r.body.connId)));
  r = await req("POST", "/api/presence/heartbeat", { token: tok(B), ua: UA.edge, body: { page: "dashboard.html" } });
  check("Edge is recognized as Edge", r.body.browserName === "Edge" && user(B).lastClient === "edge", r.body.browserName);
  r = await req("POST", "/api/presence/heartbeat", { token: tok(B), ua: UA.firefox, body: { page: "dashboard.html" } });
  check("Firefox is recognized as Firefox", r.body.browserName === "Firefox", r.body.browserName);
  r = await req("POST", "/api/presence/heartbeat", { token: tok(B), body: { connId: c1, page: "dashboard.html" } });
  check("another user's connection id is never taken over (a new one is made)", r.body.connId !== c1 && conn(c1).userId === A, r.body.connId);

  // ---------- goodbye / offline ----------
  r = await req("POST", "/api/presence/bye", { token: tok(A), raw: JSON.stringify({ connId: c1, reason: "closed" }), type: "text/plain;charset=UTF-8" });
  check("closing the page (beacon, text/plain) closes that connection at once", r.status === 200 && !!conn(c1).disconnectedAt && conn(c1).endReason === "closed", JSON.stringify(r.body));
  check("...and the user stays online while the app is still open", user(A).online === true && r.body.online === true);
  r = await req("POST", "/api/presence/bye", { token: tok(B), body: { connId: c2, reason: "logout" } });
  check("nobody can close another user's connection", !conn(c2).disconnectedAt);
  r = await req("POST", "/api/presence/bye", { token: tok(A), ua: UA.app, body: { connId: c2, reason: "logout" } });
  check("log out: the last connection closes and the user is offline immediately", conn(c2).endReason === "logout" && user(A).online === false, JSON.stringify({ online: user(A).online, reason: conn(c2).endReason }));

  // ---------- offline after the timeout (60 s in production, 1.5 s here) ----------
  r = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { page: "dashboard.html" } });
  const c3 = r.body.connId;
  check("before the timeout the user is online", user(C).online === true);
  const off = await waitFor(() => user(C).online === false && openOf(C).length === 0, 5000);
  check("no heartbeat for the timeout -> connection closed ('timeout') and the user offline", !!off && conn(c3).endReason === "timeout", JSON.stringify({ online: user(C).online, reason: conn(c3).endReason }));
  r = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { connId: c3, page: "dashboard.html" } });
  check("a heartbeat after the timeout starts a new connection (the closed one stays closed)", r.body.connId !== c3 && user(C).online === true && !!conn(c3).disconnectedAt);

  // ---------- old history removed after CONNECTION_HISTORY_DAYS ----------
  const day = 24 * 60 * 60 * 1000;
  harness.connectionStore.push({ _id: "cOLD0000000000000000001", userId: C, client: "browser", disconnectedAt: new Date(Date.now() - 40 * day), lastSeenAt: new Date(Date.now() - 40 * day) },
    { _id: "cNEW0000000000000000001", userId: C, client: "browser", disconnectedAt: new Date(Date.now() - 5 * day), lastSeenAt: new Date(Date.now() - 5 * day) });
  const removed = await presence.cleanupHistory();
  check("closed connections older than 30 days are deleted, newer history stays", removed === 1 && !conn("cOLD0000000000000000001") && !!conn("cNEW0000000000000000001"), removed);

  // ---------- admin page / API: only with the separate admin account ----------
  r = await req("GET", "/api/admin/users");
  check("admin API without an admin session -> 401", r.status === 401, r.status);
  for (const p of ["/api/admin/me", "/api/admin/users", "/api/admin/users/" + A]) {
    r = await req("GET", p, { token: tok(B) });
    check(`admin API with a user login -> 403, no data (${p.replace(A, ":id")})`, r.status === 403 && !JSON.stringify(r.body).includes("203.0.113"), r.status);
  }
  const meB = await req("GET", "/api/auth/me", { token: tok(B) });
  r = await req("GET", "/api/auth/me", { token: tok(ADM) });
  check("/api/auth/me: isAdmin only for an admin account (decided by the server)", r.status === 200 && r.body.user.isAdmin === true && meB.body.user.isAdmin === false, JSON.stringify([r.body.user.isAdmin, meB.body.user]));
  const adminAuth = require(path.resolve(__dirname, "../backend/lib/admin-auth"));
  const adminDoc = await adminAuth.createAdmin({ username: "site-admin", password: "Very$ecret-Admin-2026" });
  r = await req("POST", "/api/admin/login", { body: { username: "site-admin", password: "Very$ecret-Admin-2026" } });
  ADMIN_TOKEN = r.body.token || "";
  check("admin: the admin account signs in with its own username + password", r.status === 200 && !!ADMIN_TOKEN && !!adminDoc, r.status);
  r = await req("GET", "/api/admin/me", { admin: ADMIN_TOKEN });
  check("admin: /api/admin/me -> 200", r.status === 200 && r.body.ok === true);
  await req("POST", "/api/presence/heartbeat", { token: tok(A), ua: UA.app, body: { page: "meeting.html", meetingCode: "ROOM42", device }, xff: "203.0.113.5" });
  await req("POST", "/api/presence/heartbeat", { token: tok(A), body: { page: "meeting.html", meetingCode: "ROOM42" }, xff: "203.0.113.5" });
  r = await req("GET", "/api/admin/users", { admin: ADMIN_TOKEN });
  const row = (r.body.users || []).find(u => u.id === A);
  check("admin: the user list has everyone, with status, client, IP, place, MAC, computer and meeting", r.status === 200 && r.body.users.length === 4 && row && row.online && row.ip === "203.0.113.5" && row.mac === "a4:b1:c2:d3:e4:f5" && row.computerName === "DESKTOP-JAKE" && row.meetingCode === "ROOM42" && row.city === "Lahore", JSON.stringify(row));
  check("admin: both clients of the user are listed (app + Chrome)", row && row.clients.includes("Desktop app") && row.clients.includes("Chrome") && row.connections === 2, row && JSON.stringify(row.clients));
  check("admin: online users come first", r.body.users[0].online === true);
  check("admin: no passwords in the list", !JSON.stringify(r.body).includes("password"));
  check("admin: counts (online / desktop / browser)", r.body.stats && r.body.stats.online >= 1 && r.body.stats.desktop === 1 && r.body.stats.browser >= 1 && r.body.stats.total === 4, JSON.stringify(r.body.stats));
  r = await req("GET", "/api/admin/users/" + A, { admin: ADMIN_TOKEN });
  const list = r.body.connections || [];
  check("admin detail: current AND past connections of one user", r.status === 200 && list.filter(c => c.open).length === 2 && list.filter(c => !c.open).length >= 2 && list[0].open, list.map(c => c.clientLabel + (c.open ? "*" : "")).join(","));
  check("admin detail: a Chrome connection never has a MAC address", list.filter(c => c.client === "browser").every(c => !c.mac));
  r = await req("GET", "/api/admin/users/nope", { admin: ADMIN_TOKEN });
  check("admin detail: unknown user -> 404", r.status === 404, r.status);

  // ---------- meeting: the server adds the participant's client to peer-join / peer-info ----------
  const code = "PR" + Math.random().toString(36).slice(2, 6).toUpperCase();
  r = await req("POST", "/api/rooms", { token: tok(A), body: { name: "Badges", code, options: { browserControl: false } } });
  check("meeting created for the badge check", r.status === 200 || r.status === 201, r.status);
  await req("POST", "/api/signal/" + code, { token: tok(A), ua: UA.app, body: { type: "peer-join", sender: "pidA", data: { name: "Jake Doe", client: { client: "browser", browserName: "Fake" } } } });
  await req("POST", "/api/signal/" + code, { token: tok(B), ua: UA.chrome, body: { type: "peer-join", sender: "pidB", data: { name: "Sara Lee" } } });
  await req("POST", "/api/signal/" + code, { token: tok(B), ua: UA.chrome, body: { type: "peer-info", sender: "pidB", data: { to: "pidA", name: "Sara Lee" } } });
  r = await req("GET", `/api/signal/${code}?after=0&me=pidA`, { token: tok(A), ua: UA.app });
  const msgs = r.body.messages || [];
  const joinA = msgs.find(m => m.type === "peer-join" && m.sender === "pidA"), joinB = msgs.find(m => m.type === "peer-join" && m.sender === "pidB"), infoB = msgs.find(m => m.type === "peer-info" && m.sender === "pidB");
  check("peer-join from the desktop app carries client 'desktop-app' (the page's own claim is ignored)", joinA && joinA.data.client.client === "desktop-app" && joinA.data.client.label === "Desktop app", joinA && JSON.stringify(joinA.data.client));
  check("peer-join from Chrome carries client 'browser' / Chrome", joinB && joinB.data.client.client === "browser" && joinB.data.client.browserName === "Chrome", joinB && JSON.stringify(joinB.data.client));
  check("peer-info carries the client too", infoB && infoB.data.client.browserName === "Chrome");
  check("meeting messages never contain an IP or MAC address", !/203\.0\.113|a4:b1|192\.168/.test(JSON.stringify(msgs)));

  // ---------- 2.2.0 places: the server's own network, precise device location ----------
  const geoip = require(path.resolve(__dirname, "../backend/lib/geoip"));
  process.env.GEOIP_SELF_URL = `http://127.0.0.1:${GEO_PORT}/self`;
  process.env.REVERSE_GEO_URL = `http://127.0.0.1:${GEO_PORT}/rev?lat={lat}&lon={lon}`;
  geoip._cache.clear();
  r = await req("POST", "/api/presence/heartbeat", { token: tok(C), ua: UA.app, body: { page: "dashboard.html", device } });
  const localConn = r.body.connId;
  const mapped = await waitFor(() => conn(localConn) && conn(localConn).ip === "203.0.113.77" && conn(localConn));
  check("a connection from the server's own computer / network shows the server's PUBLIC IP and its place (not '::1 / Local network')", !!mapped && mapped.sameNetworkAsServer === true && mapped.city === "Faisalabad" && mapped.locSource === "ip", JSON.stringify(mapped && { ip: mapped.ip, city: mapped.city, src: mapped.locSource }));
  await req("POST", "/api/presence/heartbeat", { token: tok(C), ua: UA.app, body: { connId: localConn, page: "dashboard.html", device } });
  check("...and the next heartbeat keeps that public IP (the local address is kept separately)", conn(localConn).ip === "203.0.113.77" && conn(localConn).reportedIp !== "203.0.113.77" && conn(localConn).mac === "a4:b1:c2:d3:e4:f5");
  r = await req("POST", "/api/presence/heartbeat", { token: tok(B), body: { page: "dashboard.html", geo: { lat: 31.4504, lon: 73.135, acc: 35 } }, xff: "203.0.113.200" });
  const gpsConn = await waitFor(() => conn(r.body.connId) && conn(r.body.connId).locSource === "gps" && conn(r.body.connId));
  check("precise place: the person's allowed device location gives the right city (shown as 'precise')", !!gpsConn && gpsConn.city === "Faisalabad" && gpsConn.region === "Punjab" && gpsConn.locAccuracy === 35, JSON.stringify(gpsConn && { city: gpsConn.city, src: gpsConn.locSource }));
  check("precise place: the coordinates themselves are never stored", gpsConn && !JSON.stringify(gpsConn).includes("31.45") && !JSON.stringify(gpsConn).includes("73.13"));
  await req("POST", "/api/presence/heartbeat", { token: tok(B), body: { connId: r.body.connId, page: "dashboard.html" }, xff: "203.0.113.200" });
  await sleep(300);
  check("precise place: a later heartbeat without location does not replace it with the IP guess", conn(r.body.connId).locSource === "gps" && conn(r.body.connId).city === "Faisalabad");
  const before = geoHits.filter(h => h.startsWith("rev:")).length;
  for (const bad of [{ lat: 999, lon: 0 }, { lat: "x", lon: 2 }, { lat: 0, lon: 0 }]) await req("POST", "/api/presence/heartbeat", { token: tok(B), body: { page: "dashboard.html", geo: bad }, xff: "203.0.113.201" });
  await sleep(300);
  check("invalid coordinates are ignored", geoHits.filter(h => h.startsWith("rev:")).length === before);
  r = await req("GET", "/api/admin/users/" + B, { admin: ADMIN_TOKEN });
  check("admin detail shows the place source (precise / approx.)", (r.body.connections || []).some(c => c.locSource === "gps" && c.city === "Faisalabad"));
  process.env.GEOIP_SELF_URL = `http://127.0.0.1:${GEO_PORT}/self-unknown`; delete process.env.REVERSE_GEO_URL;
  const hdr = Buffer.from(JSON.stringify({ ...device, mac: "a4:b1:c2:d3:e4:99", computerName: "HEADER-PC" })).toString("base64");
  let rr = await fetch(BASE + "/api/presence/heartbeat", { method: "POST", headers: { "User-Agent": UA.app, "Content-Type": "application/json", Authorization: "Bearer " + tok(C), "X-CloudDesk-Device": hdr }, body: JSON.stringify({ page: "dashboard.html" }) }).then(x => x.json());
  check("desktop app: the device details also arrive in the app's own X-CloudDesk-Device header (page sent none)", conn(rr.connId) && conn(rr.connId).mac === "a4:b1:c2:d3:e4:99" && conn(rr.connId).computerName === "HEADER-PC");
  rr = await fetch(BASE + "/api/presence/heartbeat", { method: "POST", headers: { "User-Agent": UA.chrome, "Content-Type": "application/json", Authorization: "Bearer " + tok(C), "X-CloudDesk-Device": hdr }, body: JSON.stringify({ page: "dashboard.html" }) }).then(x => x.json());
  check("...but a browser sending that header is ignored (no MAC from Chrome)", conn(rr.connId) && !conn(rr.connId).mac);

  // ---------- one connection per tab / app window (reload / another page continues it) ----------
  let t1 = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { page: "dashboard.html" }, xff: "203.0.113.50" });
  await req("POST", "/api/presence/bye", { token: tok(C), body: { connId: t1.body.connId, reason: "closed" } });
  check("closing / reloading the page closes the connection at once", !!conn(t1.body.connId).disconnectedAt);
  let t2 = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { connId: t1.body.connId, page: "meeting.html" }, xff: "203.0.113.50" });
  check("the same tab's next page continues the SAME connection (no new session in the history)", t2.body.connId === t1.body.connId && !conn(t1.body.connId).disconnectedAt && conn(t1.body.connId).page === "meeting.html", t2.body.connId + " / " + t1.body.connId);
  await req("POST", "/api/presence/bye", { token: tok(C), body: { connId: t1.body.connId, reason: "logout" } });
  t2 = await req("POST", "/api/presence/heartbeat", { token: tok(C), body: { connId: t1.body.connId, page: "dashboard.html" }, xff: "203.0.113.50" });
  check("after log out a new login starts a new connection", t2.body.connId !== t1.body.connId);
  const otherUser = await req("POST", "/api/presence/heartbeat", { token: tok(B), body: { connId: t1.body.connId, page: "dashboard.html" } });
  check("nobody can continue another user's connection", otherUser.body.connId !== t1.body.connId);

  // ---------- a page closed right after opening (before the server answered its first heartbeat) ----------
  const hb = (u, body) => req("POST", "/api/presence/heartbeat", { token: tok(u), body: { page: "index.html", ...body }, xff: "203.0.113.50" });
  const bye = (u, body) => req("POST", "/api/presence/bye", { token: tok(u), body: { reason: "closed", ...body } });
  for (const c of openOf(C)) await bye(C, { connId: c._id });
  const own = n => "c" + String(n).padStart(32, "0"), E1 = own(1), P1 = own(101), P2 = own(102);
  let e = await hb(C, { connId: E1, pageId: P1 });
  check("early close: the page's own new connection id is used", e.body.connId === E1 && openOf(C).length === 1 && conn(E1).userId === C, e.body.connId);
  e = await bye(C, { connId: E1, pageId: P1 });
  check("early close: goodbye with that id -> offline at once", e.body.online === false && openOf(C).length === 0 && user(C).online === false);
  e = await hb(C, { connId: E1, pageId: P1 });
  check("early close: a late heartbeat of the closed page does not put the person online again", openOf(C).length === 0 && user(C).online === false);
  e = await hb(C, { connId: E1, pageId: P2 });
  check("early close: the same tab's next page is online again with the same connection", e.body.connId === E1 && openOf(C).length === 1 && user(C).online === true);
  await bye(C, { connId: E1, pageId: P2 });
  const E2 = own(2), P3 = own(103);
  await bye(C, { connId: E2, pageId: P3 }); await hb(C, { connId: E2, pageId: P3 });
  check("early close: goodbye arriving BEFORE the first heartbeat -> stays offline", openOf(C).length === 0 && user(C).online === false);
  let left = 0;
  for (let i = 0; i < 20; i++) { const id = { connId: own(1000 + i), pageId: own(2000 + i) }; await Promise.all([hb(C, id), bye(C, id)]); left += openOf(C).length; }
  check("early close: heartbeat and goodbye at the same moment (20 times) -> never left online", left === 0 && user(C).online === false, left);
  await hb(B, { connId: own(3), pageId: P1 });
  check("early close: a page id of one user never affects another user", openOf(B).some(c => c._id === own(3)));
  e = await hb(C, { connId: own(3), pageId: own(104) });
  check("early close: an id that belongs to another user is not taken over", e.body.connId !== own(3) && conn(own(3)).userId === B);

  // ---------- server restart: nobody stays 'online' forever ----------
  await presence.resetOnStart();
  check("after a server restart every open connection is closed and everyone is offline until their next heartbeat", harness.connectionStore.every(c => c.disconnectedAt) && harness.userStore.every(u => !u.online));

  geo.close();
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
