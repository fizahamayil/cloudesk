// Server rules: rooms, membership, and the server-enforced Chrome Access flow (request -> decision -> session).
// Short time limits so expiry can be tested quickly (these are the documented .env settings).
process.env.ACCESS_REQUEST_SECONDS = "3";
process.env.ACCESS_START_SECONDS = "4";
process.env.ACCESS_EXTENSION_SILENCE_SECONDS = "4";
const harness = require("./harness.js");
const crypto = require("crypto");
const path = require("path");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const keys = require(path.resolve(__dirname, "../backend/lib/access-keys"));
const BASE = "http://127.0.0.1:" + (process.env.PORT || "3100");
const GOOD_PROOF = { extensionId: "omakekhcanddbmndagcibjkgpialjihc", version: "1.8.0" };
const tok = id => jwt.sign({ id }, "test-secret");
const results = [];
function check(name, cond, extra = "") { results.push([cond ? "PASS" : "FAIL", name, extra]); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function req(method, p, { token, body } = {}) {
  const r = await fetch(BASE + p, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
}
// verify a signed { payload, sig } with the server's PUBLIC key, exactly like the extension does
function verify(signed) {
  const pub = crypto.createPublicKey({ key: { ...keys.publicKey().jwk }, format: "jwk" });
  const ok = crypto.verify("sha256", Buffer.from(signed.payload), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(signed.sig, "base64url"));
  return ok ? JSON.parse(Buffer.from(signed.payload, "base64url").toString()) : null;
}
const nonce = () => crypto.randomBytes(12).toString("hex");

(async () => {
  // real-looking accounts: the request shows the requester's ACCOUNT name and email, not what the page claims
  const U1 = "a00000000000000000000001", U2 = "a00000000000000000000002", U3 = "a00000000000000000000003", U4 = "a00000000000000000000004";
  harness.userStore.push({ _id: U1, name: "Owner Person", email: "owner@example.com" }, { _id: U2, name: "Guest Person", email: "guest@example.com" },
    { _id: U3, name: "Third Person", email: "third@example.com" }, { _id: U4, name: "Other Host", email: "other@example.com" });
  const code = "BC" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const plainCode = "PL" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const offCode = "OF" + Math.random().toString(36).slice(2, 6).toUpperCase();

  // ---- rooms (unchanged rules, extension 1.8.0 now required for browser-control rooms)
  let r = await req("POST", "/api/rooms", { body: { name: "x", code } });
  check("create room needs login", r.status === 401, r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Meet", code, options: { browserControl: true } } });
  check("browser-control room without extension proof is refused (412)", r.status === 412 && r.body.code === "EXTENSION_REQUIRED", r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Meet", code, options: { browserControl: true }, extensionProof: { extensionId: "fake-ext", version: "9.9.9" } } });
  check("fake extension id is refused (412)", r.status === 412, r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Meet", code, options: { browserControl: true }, extensionProof: { ...GOOD_PROOF, version: "1.6.0" } } });
  check("extension 1.6.0 (no signed approvals) is refused (412)", r.status === 412, r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Meet", code, options: { browserControl: true }, extensionProof: GOOD_PROOF } });
  check("room created with valid extension proof (201)", r.status === 201 && r.body.room?.options?.browserControl === true, r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Plain", code: plainCode, options: { browserControl: false } } });
  check("meeting without browser control needs no extension (201)", r.status === 201, r.status);
  r = await req("POST", "/api/rooms", { token: tok(U1), body: { name: "Plain2", code: offCode } });
  check("room with no options defaults to browser control ON (needs proof -> 412)", r.status === 412, r.status);
  r = await req("POST", "/api/meetings/start", { token: tok(U1), body: { roomCode: code } });
  check("owner cannot start a browser-control meeting without extension (412)", r.status === 412, r.status);
  r = await req("POST", "/api/meetings/start", { token: tok(U1), body: { roomCode: code, extensionProof: GOOD_PROOF } });
  check("owner starts meeting with valid proof (201)", r.status === 201 && !!r.body.sessionId, r.status);
  const codeB = "MB" + Math.random().toString(36).slice(2, 6).toUpperCase();
  await req("POST", "/api/rooms", { token: tok(U1), body: { name: "B", code: codeB, options: { browserControl: false } } });
  const mA = await req("POST", "/api/meetings/start", { token: tok(U1), body: { roomCode: code, extensionProof: GOOD_PROOF } });
  const mB = await req("POST", "/api/meetings/start", { token: tok(U1), body: { roomCode: codeB } });
  await req("POST", "/api/meetings/end", { token: tok(U1), body: { sessionId: mB.body.sessionId } });
  r = await req("POST", "/api/meetings/heartbeat", { token: tok(U1), body: { sessionId: mA.body.sessionId } });
  check("the same account in two meetings: ending one does not end the other", r.status === 200, r.status);

  // ---- membership
  const sig = (c, token, sender, type, data) => req("POST", "/api/signal/" + c, { token, body: { type, sender, data } });
  const poll = (c, token, me) => req("GET", `/api/signal/${c}?after=0&me=${me}`, { token });
  await sig(code, tok(U1), "pA", "peer-join", { name: "Owner", role: "host" });
  await sig(code, tok(U2), "pB", "peer-join", { name: "Guest", role: "guest" });
  r = await sig(code, tok(U3), "pC", "peer-join", { name: "Third", role: "guest" });
  check("a third person is refused by the server (409 ROOM_FULL)", r.status === 409 && r.body.code === "ROOM_FULL", r.status);
  r = await poll(code, tok(U3), "pC");
  check("the refused person cannot read the meeting (403)", r.status === 403, r.status);
  r = await sig(code, tok(U3), "pA", "chat", { message: "spoof" });
  check("a participant id cannot be used by another user (403)", r.status === 403, r.status);
  r = await req("POST", "/api/signal/" + code, { body: { type: "chat", sender: "pA", data: {} } });
  check("signaling requires login (401)", r.status === 401, r.status);
  // keep both members "active" (the real pages poll every 400 ms)
  const alive = setInterval(() => { poll(code, tok(U1), "pA"); poll(code, tok(U2), "pB"); }, 1000);

  // ---- the old browser-access signals are gone (one request flow only)
  for (const t of ["access-request", "access-response", "remote-browser-close", "access-state"]) {
    r = await sig(code, tok(U2), "pB", t, { to: "pA", accepted: true });
    check(`old signal '${t}' is refused and never relayed (410)`, r.status === 410, r.status);
  }

  // ---- request: authentication, membership, identity
  const A = (p, token, body) => req("POST", "/api/access" + p, { token, body });
  r = await A("/request", null, { code, me: "pB", to: "pA" });
  check("12/11: an unauthenticated request is refused (401)", r.status === 401, r.status);
  r = await A("/request", tok(U3), { code, me: "pC", to: "pA" });
  check("someone who is not in the meeting cannot request (403)", r.status === 403, r.status);
  r = await A("/request", tok(U3), { code, me: "pB", to: "pA" });
  check("a user cannot request with another user's participant id (403)", r.status === 403, r.status);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pB" });
  check("nobody can ask themselves (400)", r.status === 400, r.status);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA", name: "Fake Name" });
  const s1 = r.body.session;
  check("2: the participant sends one Chrome Access request (201, Pending)", r.status === 201 && s1 && s1.state === "pending" && s1.role === "requester", r.status + " " + JSON.stringify(r.body).slice(0, 120));
  check("3: the request carries the requester's AUTHENTICATED account (name + email from the database)", s1 && s1.requesterName === "Guest Person" && s1.requesterEmail === "guest@example.com" && s1.ownerName === "Owner Person", JSON.stringify(s1));
  let msgs = (await poll(code, tok(U1), "pA")).body.messages || [];
  const toOwner = msgs.filter(m => m.type === "access-state" && m.data.id === s1.id);
  check("3: the owner is told by the SERVER (sender __server__) with role 'owner'", toOwner.length >= 1 && toOwner[0].sender === "__server__" && toOwner[0].data.role === "owner" && toOwner[0].data.requesterEmail === "guest@example.com");
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  check("a duplicate request while one is pending is refused cleanly (409 ALREADY_PENDING, same request)", r.status === 409 && r.body.code === "ALREADY_PENDING" && r.body.session.id === s1.id, r.status);

  // ---- decision: only the owner, with the extension
  r = await A(`/${s1.id}/decision`, tok(U2), { code, me: "pB", accept: true, extensionProof: GOOD_PROOF });
  check("4: the requester cannot approve their own request (403 NOT_OWNER)", r.status === 403 && r.body.code === "NOT_OWNER", r.status);
  r = await A(`/${s1.id}/decision`, tok(U3), { code, me: "pC", accept: true, extensionProof: GOOD_PROOF });
  check("4: an outsider cannot approve (403)", r.status === 403, r.status);
  r = await A(`/${s1.id}/decision`, tok(U1), { code, me: "pA", accept: true });
  check("approval without the extension is refused (412)", r.status === 412 && r.body.code === "EXTENSION_REQUIRED", r.status);
  r = await A(`/${s1.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: { ...GOOD_PROOF, version: "1.6.0" } });
  check("approval with the old extension 1.6.0 is refused (412)", r.status === 412, r.status);
  r = await A(`/${s1.id}/decision`, tok(U1), { code, me: "pA", accept: false });
  check("4: the owner can reject (state Rejected)", r.status === 200 && r.body.session.state === "rejected" && !r.body.grant && !r.body.token, JSON.stringify(r.body).slice(0, 100));
  msgs = (await poll(code, tok(U2), "pB")).body.messages || [];
  check("5: the requester is told 'rejected'", msgs.some(m => m.type === "access-state" && m.data.id === s1.id && m.data.state === "rejected"));
  r = await A(`/${s1.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  check("5: a rejected request can never be approved afterwards (409)", r.status === 409, r.status);

  // ---- approve -> grant (owner only) -> extension activates -> checks
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  check("rate limit: a new request right after the last one waits (429)", r.status === 429, r.status);
  await sleep(3100);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  const s2 = r.body.session;
  r = await A(`/${s2.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  const grant = r.body.grant, token = r.body.token;
  check("4: the owner approves -> Approved, with a signed grant + token for the owner's extension", r.status === 200 && r.body.session.state === "approved" && grant && token, r.status);
  const g = grant && verify(grant);
  check("the grant is signed by this server and bound to meeting, owner, requester and window scope", !!g && g.sid === s2.id && g.code === code && g.ownerPid === "pA" && g.requesterPid === "pB" && g.scope === "window" && g.exp > Date.now(), JSON.stringify(g).slice(0, 160));
  const forged = { payload: Buffer.from(JSON.stringify({ ...g, requesterPid: "pX" })).toString("base64url"), sig: grant.sig };
  check("a modified grant fails the signature check", verify(forged) === null);
  msgs = (await poll(code, tok(U2), "pB")).body.messages || [];
  const all = JSON.stringify(msgs);
  check("the requester is told 'approved' but never receives the grant or the token", msgs.some(m => m.type === "access-state" && m.data.state === "approved") && !all.includes(token) && !all.includes(grant.sig));
  r = await A("/ext/activate", null, { sid: s2.id, token: "wrong-token-wrong-token-wrong", nonce: nonce() });
  const bad = r.body.answer && verify(r.body.answer);
  check("11: a wrong session token cannot activate (403, signed 'invalid')", r.status === 403 && bad && bad.valid === false, r.status);
  const n1 = nonce();
  r = await A("/ext/activate", null, { sid: s2.id, token, nonce: n1 });
  const act = r.body.answer && verify(r.body.answer);
  check("the owner's extension activates the session (Active; signed answer echoes its challenge)", r.status === 200 && act && act.valid === true && act.state === "active" && act.nonce === n1 && act.sid === s2.id, JSON.stringify(act));
  r = await A("/ext/activate", null, { sid: s2.id, token, nonce: nonce() });
  check("an active session cannot be activated a second time (409)", r.status === 409, r.status);
  msgs = (await poll(code, tok(U2), "pB")).body.messages || [];
  check("both are told 'active'", msgs.some(m => m.type === "access-state" && m.data.id === s2.id && m.data.state === "active"));
  await sleep(320);
  const n2 = nonce();
  r = await A("/ext/check", null, { sid: s2.id, token, nonce: n2 });
  const chk = r.body.answer && verify(r.body.answer);
  check("the extension's periodic check confirms the session (signed, own challenge)", chk && chk.valid === true && chk.nonce === n2, JSON.stringify(chk));
  r = await A("/ext/check", null, { sid: s2.id, token, nonce: nonce() });
  check("checks are rate limited (429 within 300 ms)", r.status === 429, r.status);
  r = await A("/ext/check", null, { sid: s2.id, token: "x", nonce: "short" });
  check("malformed extension calls are refused (400)", r.status === 400, r.status);

  r = await A("/request", tok(U1), { code, me: "pA", to: "pB" });
  check("only one Chrome Access session per meeting (another request -> 409 SESSION_ACTIVE)", r.status === 409 && r.body.code === "SESSION_ACTIVE", r.status);

  // ---- 10: other meetings
  const code2 = "IS" + Math.random().toString(36).slice(2, 6).toUpperCase();
  r = await req("POST", "/api/rooms", { token: tok(U4), body: { name: "Other", code: code2, options: { browserControl: true }, extensionProof: GOOD_PROOF } });
  await sig(code2, tok(U4), "pZ", "peer-join", { name: "Other host", role: "host" });
  r = await A("/request", tok(U4), { code: code2, me: "pZ", to: "pA" });
  check("10: nobody can ask a participant of ANOTHER meeting (404)", r.status === 404, r.status);
  r = await A(`/${s2.id}/end`, tok(U4), { code: code2, me: "pZ" });
  check("10: a session of meeting 1 cannot be touched from meeting 2 (404)", r.status === 404, r.status);
  r = await A(`/${s2.id}/decision`, tok(U2), { code: code2, me: "pB" });
  check("10: a participant id of meeting 1 is not a member of meeting 2 (403)", r.status === 403, r.status);
  const other = await poll(code2, tok(U4), "pZ");
  check("10: no message of meeting 1 is visible in meeting 2", (other.body.messages || []).every(m => m.sender === "pZ"));

  // ---- 8/9: revoke -> invalid everywhere, can never come back
  r = await A(`/${s2.id}/end`, tok(U1), { code, me: "pA" });
  check("8: the owner revokes (Revoked, by owner)", r.status === 200 && r.body.session.state === "revoked" && r.body.session.endedBy === "owner", JSON.stringify(r.body).slice(0, 120));
  await sleep(320);
  r = await A("/ext/check", null, { sid: s2.id, token, nonce: nonce() });
  const after = r.body.answer && verify(r.body.answer);
  check("9: after revocation the extension's next check says invalid", after && after.valid === false, JSON.stringify(after));
  r = await A("/ext/activate", null, { sid: s2.id, token, nonce: nonce() });
  check("13: a revoked session cannot be activated again with the old grant and token", r.status !== 200 && !verify(r.body.answer).valid, r.status);
  msgs = (await poll(code, tok(U2), "pB")).body.messages || [];
  check("9: the requester is told 'revoked'", msgs.some(m => m.type === "access-state" && m.data.id === s2.id && m.data.state === "revoked"));

  // ---- 12: expiry
  await sleep(3100);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  const s3 = r.body.session;
  await sleep(4600);
  msgs = (await poll(code, tok(U2), "pB")).body.messages || [];
  check("12: an unanswered request expires (Expired)", msgs.some(m => m.type === "access-state" && m.data.id === s3.id && m.data.state === "expired"));
  r = await A(`/${s3.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  check("12: an expired request cannot be approved (409)", r.status === 409, r.status);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  const s4 = r.body.session;
  r = await A(`/${s4.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  await sleep(5600);
  r = await A("/ext/activate", null, { sid: s4.id, token: r.body.token, nonce: nonce() });
  check("12: an approval that Chrome did not start in time expires (activate refused)", r.status !== 200 && verify(r.body.answer).state === "expired", JSON.stringify(verify(r.body.answer)));
  // the extension stops checking in (Chrome closed, worker gone) -> disconnected
  await sleep(3100);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  const s5 = r.body.session;
  r = await A(`/${s5.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  const t5 = r.body.token;
  await A("/ext/activate", null, { sid: s5.id, token: t5, nonce: nonce() });
  await sleep(6000);
  msgs = (await poll(code, tok(U1), "pA")).body.messages || [];
  const d5 = msgs.find(m => m.type === "access-state" && m.data.id === s5.id && m.data.state === "disconnected");
  check("12: an active session whose extension stops checking in is Disconnected", !!d5, d5 ? d5.data.endReason : "");

  // ---- 12/13: a participant leaves or reconnects -> Disconnected, never restored
  await sleep(3100);
  r = await A("/request", tok(U2), { code, me: "pB", to: "pA" });
  const s6 = r.body.session;
  r = await A(`/${s6.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  const t6 = r.body.token;
  await A("/ext/activate", null, { sid: s6.id, token: t6, nonce: nonce() });
  await sig(code, tok(U2), "pB2", "peer-join", { name: "Guest again", role: "guest" });   // the requester's page reloaded (new participant id)
  await sleep(350);
  r = await A("/ext/check", null, { sid: s6.id, token: t6, nonce: nonce() });
  check("13: when the requester reconnects, the old session is Disconnected (not restored)", verify(r.body.answer).valid === false && verify(r.body.answer).state === "disconnected", JSON.stringify(verify(r.body.answer)));
  clearInterval(alive);
  const alive2 = setInterval(() => { poll(code, tok(U1), "pA"); poll(code, tok(U2), "pB2"); }, 1000);
  await sleep(3100);
  r = await A("/request", tok(U2), { code, me: "pB2", to: "pA" });
  const s7 = r.body.session;
  r = await A(`/${s7.id}/decision`, tok(U1), { code, me: "pA", accept: true, extensionProof: GOOD_PROOF });
  const t7 = r.body.token;
  await A("/ext/activate", null, { sid: s7.id, token: t7, nonce: nonce() });
  await sig(code, tok(U2), "pB2", "peer-left", {});
  await sleep(350);
  r = await A("/ext/check", null, { sid: s7.id, token: t7, nonce: nonce() });
  check("12: when a participant leaves, the session is Disconnected", verify(r.body.answer).valid === false && verify(r.body.answer).state === "disconnected", JSON.stringify(verify(r.body.answer)));

  // ---- rate limit on requests, meeting without browser control
  await sig(plainCode, tok(U1), "pX", "peer-join", { name: "Owner", role: "host" });
  await sig(plainCode, tok(U2), "pY", "peer-join", { name: "Guest", role: "guest" });
  r = await A("/request", tok(U2), { code: plainCode, me: "pY", to: "pX" });
  check("Chrome Access refused when the meeting turned it off (403)", r.status === 403, r.status);
  clearInterval(alive2);

  // the database holds only a HASH of the token
  const stored = harness.accessStore.find(s => s._id === s7.id);
  check("the database never stores the session token itself", stored && !JSON.stringify(stored).includes(t7));
  r = await req("GET", "/api/access/key");
  check("the server publishes only its key id", r.status === 200 && r.body.kid === keys.keyId() && Object.keys(r.body).length === 1, JSON.stringify(r.body));

  // ---- two meetings with ACTIVE Chrome Access at the same time; ending one leaves the other untouched
  {
    const mk = async (tag, owner, req) => {
      const c = tag + Math.random().toString(36).slice(2, 6).toUpperCase();
      harness.userStore.push({ _id: owner, name: "Owner " + tag, email: tag + "o@example.com" }, { _id: req, name: "Sister " + tag, email: tag + "s@example.com" });
      await req_("POST", "/api/rooms", { token: tok(owner), body: { name: tag, code: c, options: { browserControl: true }, extensionProof: GOOD_PROOF } });
      await sig(c, tok(owner), "o" + tag, "peer-join", { role: "host" }); await sig(c, tok(req), "s" + tag, "peer-join", { role: "guest" });
      return { c, owner, req, o: "o" + tag, s: "s" + tag };
    };
    const req_ = req;
    const MA = await mk("MA", "e00000000000000000000001", "e00000000000000000000002");
    const MB = await mk("MB", "e00000000000000000000003", "e00000000000000000000004");
    const keep = setInterval(() => { for (const m of [MA, MB]) { poll(m.c, tok(m.owner), m.o); poll(m.c, tok(m.req), m.s); } }, 1000);
    const start = async m => {
      const q = await A("/request", tok(m.req), { code: m.c, me: m.s, to: m.o });
      const d = await A(`/${q.body.session.id}/decision`, tok(m.owner), { code: m.c, me: m.o, accept: true, extensionProof: GOOD_PROOF });
      const n = nonce(); const a = await A("/ext/activate", null, { sid: q.body.session.id, token: d.body.token, nonce: n });
      return { sid: q.body.session.id, token: d.body.token, ok: verify(a.body.answer).valid === true };
    };
    const sa = await start(MA), sb = await start(MB);
    check("multi: two meetings have an ACTIVE Chrome Access session at the same time", sa.ok && sb.ok);
    check("multi: the two sessions have different ids and tokens", sa.sid !== sb.sid && sa.token !== sb.token);
    await sleep(350);
    r = await A("/ext/check", null, { sid: sb.sid, token: sa.token, nonce: nonce() });
    check("multi: meeting A's token cannot confirm meeting B's session", verify(r.body.answer).valid === false);
    r = await A(`/${sb.sid}/end`, tok(MA.owner), { code: MA.c, me: MA.o });
    check("multi: meeting A's owner cannot revoke meeting B's session (404)", r.status === 404, r.status);
    await A(`/${sa.sid}/end`, tok(MA.owner), { code: MA.c, me: MA.o });
    await sleep(700);
    const ca = verify((await A("/ext/check", null, { sid: sa.sid, token: sa.token, nonce: nonce() })).body.answer);
    const cb = verify((await A("/ext/check", null, { sid: sb.sid, token: sb.token, nonce: nonce() })).body.answer);
    check("multi: revoking meeting A ends A only; meeting B stays active", ca.valid === false && cb.valid === true, ca.state + " / " + cb.state);
    await sig(MB.c, tok(MB.owner), MB.o, "call-ended", { role: "host" });
    await sleep(350);
    const cb2 = verify((await A("/ext/check", null, { sid: sb.sid, token: sb.token, nonce: nonce() })).body.answer);
    check("multi: ending meeting B ends B's session", cb2.valid === false && cb2.state === "disconnected", cb2.state);
    clearInterval(keep);
  }

  // WebRTC config: login required; without TURN settings only STUN is returned; with them the TURN entry is added
  r = await req("GET", "/api/rtc-config");
  check("rtc-config needs login (401)", r.status === 401, r.status);
  r = await req("GET", "/api/rtc-config", { token: tok(U1) });
  check("rtc-config without TURN settings: STUN only, turn=false", r.status === 200 && r.body.turn === false && r.body.iceServers.length === 1, JSON.stringify(r.body));
  process.env.TURN_URLS = "turn:turn.example.test:3478, http://bad"; process.env.TURN_USERNAME = "u"; process.env.TURN_CREDENTIAL = "p";
  r = await req("GET", "/api/rtc-config", { token: tok(U1) });
  check("rtc-config with TURN_URLS: the TURN server is added (invalid URLs ignored)", r.body.turn === true && JSON.stringify(r.body.iceServers[1]) === JSON.stringify({ urls: ["turn:turn.example.test:3478"], username: "u", credential: "p" }), JSON.stringify(r.body));
  delete process.env.TURN_URLS;

  // the extension download carries this server's PUBLIC key; the private key is never served
  const zr = await fetch(BASE + "/downloads/clouddesk-browser-control.zip");
  const zip = Buffer.from(await zr.arrayBuffer());
  check("the extension download is built with server-key.js (public key) and manifest.json", zr.status === 200 && zip.includes(Buffer.from("server-key.js")) && zip.includes(Buffer.from("manifest.json")) && zip.readUInt32LE(0) === 0x04034b50, zr.status + " " + zip.length);
  check("the download contains no private key", !zip.includes(Buffer.from("PRIVATE KEY")));
  for (const pth of ["/backend/data/access-signing-key.pem", "/backend/data/jwt-secret.txt", "/backend/.env"]) {
    const x = await fetch(BASE + pth);
    check("not served: " + pth, x.status === 404, x.status);
  }

  // errors are short JSON answers without any server details (no stack trace, no folder names)
  const rawErr = async (p, body, method = "POST") => { const x = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json" }, body }); const t = await x.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: x.status, j, leak: /node_modules|at \w+.*\(|[\\/]backend/.test(t) }; };
  let e = await rawErr("/api/auth/login", "{bad");
  check("broken JSON -> 400 as JSON, no server details", e.status === 400 && e.j && e.j.code === "BAD_REQUEST" && !e.leak, JSON.stringify(e));
  e = await rawErr("/api/auth/login", JSON.stringify({ email: "x".repeat(200000) }));
  check("a too large request -> 413 as JSON, no server details", e.status === 413 && e.j && e.j.code === "TOO_LARGE" && !e.leak, JSON.stringify(e));
  e = await rawErr("/api/nope", undefined, "GET");
  check("an unknown API address -> 404 as JSON", e.status === 404 && e.j && e.j.code === "NOT_FOUND" && !e.leak, JSON.stringify(e));
  e = await rawErr("/%E0%A4%A", undefined, "GET");
  check("a broken address -> 4xx, no server details", e.status >= 400 && e.status < 500 && !e.leak, JSON.stringify(e));

  const failed = results.filter(x => x[0] === "FAIL");
  for (const [s, n, e] of results) console.log(s, n, e !== "" && e !== undefined ? "(" + e + ")" : "");
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
