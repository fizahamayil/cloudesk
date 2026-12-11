// Server rules for Desktop Access, one session at a time across both modes, and the security hardening.
process.env.ACCESS_REQUEST_SECONDS = "30";
const harness = require("./harness.js");
const path = require("path");
const crypto = require("crypto");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const { HostSession } = require("../desktop/src/host-session");
const BASE = "http://127.0.0.1:" + (process.env.PORT || "3100");
const PROOF = { extensionId: "omakekhcanddbmndagcibjkgpialjihc", version: "1.8.0" };
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + extra + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(method, p, token, body, headers = {}) {
  const r = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
}
const U = n => "c0000000000000000000000" + n;
const running = [];
async function meeting(a, b, opts = { browserControl: true }) {
  const code = "DK" + crypto.randomBytes(3).toString("hex").toUpperCase();
  const c = await call("POST", "/api/rooms", tok(a), { name: "Test", code, options: opts, extensionProof: { desktopApp: true } });
  if (c.status !== 201) throw new Error("room " + c.status);
  const ap = "p-a-" + code, bp = "p-b-" + code;
  await call("POST", "/api/signal/" + code, tok(a), { type: "peer-join", sender: ap, data: {} });
  await call("POST", "/api/signal/" + code, tok(b), { type: "peer-join", sender: bp, data: {} });
  const keep = setInterval(() => { call("GET", `/api/signal/${code}?after=0&me=${ap}`, tok(a)); call("GET", `/api/signal/${code}?after=0&me=${bp}`, tok(b)); }, 1000);
  running.push(keep);
  const ask = (who, mode) => call("POST", "/api/access/request", tok(who === "a" ? a : b), { code, me: who === "a" ? ap : bp, to: who === "a" ? bp : ap, ...(mode === undefined ? {} : { mode }) });
  const decide = (who, id, body) => call("POST", `/api/access/${id}/decision`, tok(who === "a" ? a : b), { code, me: who === "a" ? ap : bp, ...body });
  const end = (who, id) => call("POST", `/api/access/${id}/end`, tok(who === "a" ? a : b), { code, me: who === "a" ? ap : bp });
  return { code, ap, bp, ask, decide, end };
}
const askRetry = async (m, who, mode) => { let r = await m.ask(who, mode); for (let i = 0; i < 24 && r.status === 429; i++) { await sleep(250); r = await m.ask(who, mode); } return r; };
const session = (sid, token, onEnded = () => {}) => new HostSession({ server: BASE, sid, token, fetchImpl: fetch, onEnded });

(async () => {
  await sleep(600);
  harness.userStore.push(...[1, 2, 3, 4].map(n => ({ _id: U(n), name: "User " + n, email: `u${n}@example.com`,
    // 2.6.0: these accounts take part in many meetings in this test; Basic allows 5 per account, so they have Premium
    // (as after an approved payment). The 5-meeting rule itself is tested in subscription-test.js.
    subscriptionStatus: "active", premiumSince: new Date(), premiumUntil: new Date(Date.now() + 30 * 86400000) })));

  // ---- secrets and server code can never be downloaded
  for (const p of ["/%62ackend/data/jwt-secret.txt", "/backend%2fdata/jwt-secret.txt", "/%62ackend/data/access-signing-key.pem", "/%62ackend/server.js", "/%62ackend/.env", "/backend/.env", "/CHANGES%2emd", "/README.md", "/%74ests/harness.js", "/%6cegacy/desktop-agent/START-AGENT%2ebat", "/desktop/package.json", "/%64esktop/src/main.js", "/.env", "/START-CLOUDDESK.bat", "/js/../backend/server.js", "/js/%2e%2e/backend/server.js", "/css/..%2fbackend%2fserver.js"]) {
    const r = await fetch(BASE + p, { redirect: "manual" });
    check("not served: " + p, r.status === 404 || r.status === 403, r.status);
  }
  for (const p of ["/", "/index.html", "/meeting.html", "/desktop-app.html", "/css/styles.css", "/js/app.js", "/js/extension.js", "/extension/manifest.json", "/extension/icons/icon48.png", "/downloads/clouddesk-browser-control.zip"]) {
    const r = await fetch(BASE + p);
    check("still served: " + p, r.status === 200, r.status);
  }
  let h = await fetch(BASE + "/index.html");
  check("security headers present", h.headers.get("x-content-type-options") === "nosniff" && h.headers.get("x-frame-options") === "DENY" && /frame-ancestors 'none'/.test(h.headers.get("content-security-policy") || "") && !h.headers.get("x-powered-by"));
  let c = await call("GET", "/api/health", null, null, { Origin: "https://evil.example" });
  check("CORS: another website gets no permission", !c.headers.get("access-control-allow-origin"), c.headers.get("access-control-allow-origin"));
  c = await call("GET", "/api/health", null, null, { Origin: "chrome-extension://omakekhcanddbmndagcibjkgpialjihc" });
  check("CORS: the Chrome extension still works", !!c.headers.get("access-control-allow-origin"));
  c = await call("POST", "/api/rooms", tok(U(1)), { name: "x", code: { $ne: null } });
  check("a query object as meeting code is refused", c.status === 400, c.status);
  c = await call("POST", "/api/meetings/heartbeat", tok(U(1)), { sessionId: { $ne: null } });
  check("a query object as meeting session is refused", c.status === 401, c.status);
  c = await call("POST", "/api/signal/NOPE99", tok(U(1)), { type: "chat", sender: "x", data: {} });
  check("signaling for a meeting nobody joined does not open it", c.status === 403, c.status);
  const forged = jwt.sign({ id: U(1) }, "", { algorithm: "none" });
  c = await call("POST", "/api/rooms", forged, { name: "x", code: "ABCDEF" });
  check("an unsigned login token is refused", c.status === 401, c.status);

  // ---- requests
  const m = await meeting(U(1), U(2));
  c = await m.ask("b", "root-access");
  check("an unknown access type is refused", c.status === 400 && c.body.code === "BAD_MODE", c.status);
  c = await call("POST", "/api/access/request", null, { code: m.code, me: m.bp, to: m.ap, mode: "desktop" });
  check("a request needs login", c.status === 401, c.status);
  c = await call("POST", "/api/access/request", tok(U(3)), { code: m.code, me: m.bp, to: m.ap, mode: "desktop" });
  check("someone outside the meeting cannot ask", c.status === 403, c.status);
  c = await askRetry(m, "b");
  check("no type given -> Chrome Access (older pages keep working)", c.status === 201 && c.body.session.mode === "chrome", c.body.session?.mode);
  await m.end("b", c.body.session.id);
  c = await askRetry(m, "b", "desktop");
  check("Desktop Access request created", c.status === 201 && c.body.session.mode === "desktop" && c.body.session.state === "pending");
  const sid = c.body.session.id;
  let d = await m.decide("b", sid, { accept: true, desktopApp: true });
  check("the requester cannot accept their own request", d.status === 403, d.status);
  d = await m.decide("a", sid, { accept: true });
  check("Accept outside the desktop app is refused", d.status === 412 && d.body.code === "DESKTOP_APP_REQUIRED", d.status);
  d = await m.decide("a", sid, { accept: true, desktopApp: true });
  check("the owner in the app can accept; session token only in that answer", d.status === 200 && !!d.body.token && d.body.session.state === "approved" && d.body.session.mode === "desktop");
  check("a token never appears in the session view", !JSON.stringify(d.body.session).includes(d.body.token) && !("tokenHash" in d.body.session));

  // ---- the app's own session against the real server
  let bad = await session(sid, "wrong-token-wrong-token").activate();
  check("a wrong token cannot activate", !bad.ok, bad.message);
  let ended = "";
  const hs = session(sid, d.body.token, r => { ended = r; });
  let a = await hs.activate();
  check("the app activates with the server", a.ok && hs.active, a.message);
  await hs.check();
  check("check keeps the session valid", hs.active && !ended);
  c = await askRetry(m, "a", "chrome");
  check("Chrome Access refused while Desktop Access runs", c.status === 409 && c.body.code === "SESSION_ACTIVE", c.body.message);
  c = await askRetry(m, "b", "chrome");
  check("the controller cannot start Chrome Access next to it", c.status === 409 && c.body.code === "SESSION_ACTIVE", c.body.message);
  const other = await meeting(U(1), U(3));
  c = await askRetry(other, "b", "chrome");
  check("the same computer's owner is busy in other meetings too", c.status === 409 && c.body.code === "SESSION_ACTIVE", c.body.message);
  c = await askRetry(other, "b", "desktop");
  check("a second Desktop Access on the same owner is refused", c.status === 409, c.body.message);
  await m.end("a", sid);
  await sleep(3100);
  await hs.check();
  check("after Revoke the app's next check stops it, with the reason", !hs.active && /revoked/i.test(ended), ended);
  a = await session(sid, d.body.token).activate();
  check("an ended session can never be activated again", !a.ok, a.message);

  // ---- Chrome active -> Desktop refused
  const m2 = await meeting(U(1), U(2));
  c = await askRetry(m2, "b", "chrome");
  d = await m2.decide("a", c.body.session.id, { accept: true, extensionProof: PROOF });
  check("Chrome Access still accepted with the extension", d.status === 200 && !!d.body.grant, d.status);
  const chromeOnly = await m2.decide("a", c.body.session.id, { accept: true, desktopApp: true });
  check("the desktop flag cannot replace the extension for Chrome Access", chromeOnly.status === 409 || chromeOnly.status === 412, chromeOnly.status);
  const r1 = await askRetry(m2, "b", "desktop");
  check("Desktop Access refused while Chrome Access runs", r1.status === 409 && r1.body.code === "SESSION_ACTIVE", r1.body.message);
  await m2.end("a", c.body.session.id);

  // ---- a Chrome session without the extension proof is refused
  const m3 = await meeting(U(1), U(2));
  c = await askRetry(m3, "b", "chrome");
  d = await m3.decide("a", c.body.session.id, { accept: true, desktopApp: true });
  check("Chrome Access needs the real extension proof", d.status === 412 && d.body.code === "EXTENSION_REQUIRED", d.status);
  await m3.end("b", c.body.session.id);

  // ---- two pending requests, both accepted at the same moment: only one can win
  const m4 = await meeting(U(1), U(2));
  const q1 = await askRetry(m4, "b", "desktop");
  const q2 = await askRetry(m4, "a", "desktop");
  const [w1, w2] = await Promise.all([m4.decide("a", q1.body.session.id, { accept: true, desktopApp: true }), m4.decide("b", q2.body.session.id, { accept: true, desktopApp: true })]);
  check("two Accepts at once: exactly one session wins", [w1.status, w2.status].sort().join() === "200,409", [w1.status, w2.status].join());
  for (const s of [q1, q2]) await m4.end("a", s.body.session.id).catch(() => {});

  // ---- two owners at once, Chrome + Chrome in separate meetings stays possible
  const m5 = await meeting(U(1), U(2)), m6 = await meeting(U(1), U(3));
  const c5 = await askRetry(m5, "b", "chrome"), c6 = await askRetry(m6, "b", "chrome");
  const d5 = await m5.decide("a", c5.body.session.id, { accept: true, extensionProof: PROOF }), d6 = await m6.decide("a", c6.body.session.id, { accept: true, extensionProof: PROOF });
  check("existing feature: two Chrome Access sessions in two separate meetings", d5.status === 200 && d6.status === 200, [d5.status, d6.status].join());
  await m5.end("a", c5.body.session.id); await m6.end("a", c6.body.session.id);

  // ---- a meeting with control turned off
  const m7 = await meeting(U(1), U(2), { browserControl: false });
  c = await askRetry(m7, "b", "desktop");
  check("a meeting with remote control off refuses Desktop Access too", c.status === 403 && c.body.code === "DISABLED", c.status);

  running.forEach(clearInterval);
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
