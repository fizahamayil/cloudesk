process.env.MONITOR_CONSENT = process.env.MONITOR_CONSENT || "1";   // these suites cover the consent (ask-first) mode; the shipped default is office monitoring (no consent)
process.env.RECORDING_ENABLED = process.env.RECORDING_ENABLED || "1";   // 2.4.0: recording is off in CloudDesk; these checks keep covering the old backend code
// 2.3.0 Admin live meeting monitoring, recordings, sessions, audit log, system data (API level).
// Runs the REAL backend/server.js on the in-memory database stand-in (harness.js) and talks to it over HTTP like the
// pages do. The browser side (real cameras, real WebRTC video to the admin, the consent cards, mobile layout) is
// checked by e2e-admin-monitoring.js.
// Run: node admin-monitoring-test.js
const path = require("path"), http = require("http"), fs = require("fs");
process.env.PORT = process.env.PORT || "3121";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;

const harness = require("./harness.js");
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const bcrypt = require(path.resolve(__dirname, "../backend/node_modules/bcryptjs"));
const BASE_PORT = Number(process.env.PORT);
const tok = id => jwt.sign({ id }, "test-secret");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (extra !== "" ? "  [" + String(extra).slice(0, 240) + "]" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function req(method, p, { admin, user, body, raw, headers } = {}) {
  // admin API calls carry the admin account's CloudDesk login unless another one is given (user: "" = not logged in)
  if (user === undefined && p.startsWith("/api/admin/")) user = harness.adminLogin();
  return new Promise((resolve, reject) => {
    const data = raw !== undefined ? raw : body !== undefined ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const h = { ...(data.length ? { "Content-Type": raw !== undefined ? "application/octet-stream" : "application/json", "Content-Length": data.length } : {}),
      ...(admin ? { "X-Admin-Token": admin } : {}), ...(user ? { Authorization: "Bearer " + user } : {}), ...(headers || {}) };
    const r = http.request({ host: "127.0.0.1", port: BASE_PORT, path: p, method, headers: h }, res => {
      const parts = []; res.on("data", c => parts.push(c));
      res.on("end", () => { const buf = Buffer.concat(parts); let j = {}; try { j = JSON.parse(buf.toString()); } catch {} resolve({ status: res.statusCode, body: j, text: buf.toString(), buf, headers: res.headers }); });
    });
    r.on("error", reject); r.end(data);
  });
}

const OFFER_VIDEO = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\na=mid:0\r\na=recvonly\r\na=rtpmap:96 VP8/90000\r\n";
const OFFER_AUDIO = OFFER_VIDEO + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=mid:1\r\na=recvonly\r\na=rtpmap:111 opus/48000/2\r\n";
const OFFER_SENDRECV = OFFER_VIDEO.replace("a=recvonly", "a=sendrecv");
const ANSWER_VIDEO = OFFER_VIDEO.replace("a=recvonly", "a=sendonly");
const ANSWER_AUDIO = ANSWER_VIDEO + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=mid:1\r\na=sendonly\r\n";

(async () => {
  await sleep(700);
  const U1 = "d00000000000000000000001", U2 = "d00000000000000000000002", U3 = "d00000000000000000000003", U4 = "d00000000000000000000004";
  const USER_PW = "User#Pass-1234";
  const hash = await bcrypt.hash(USER_PW, 4);
  harness.userStore.push(
    { _id: U1, name: "Haram Atif", email: "haram@example.com", password: hash },
    { _id: U2, name: "Fiza Hamayil", email: "fiza@example.com", password: hash },
    { _id: U3, name: "Ali Raza", email: "ali@example.com", password: hash },
    { _id: U4, name: "Sara Khan", email: "sara@example.com", password: hash });
  harness.roomStore.push({ _id: "rm1", name: "Design review", code: "MON001", options: {}, ownerId: U1 }, { _id: "rm2", name: "Support call", code: "MON002", options: {}, ownerId: U3 });
  const T1 = tok(U1), T2 = tok(U2), T3 = tok(U3), T4 = tok(U4);
  let made = await req("POST", "/api/rooms", { user: T1, body: { name: "Created via API", code: "MONNEW", options: { browserControl: false } } });
  check("existing meeting creation still works (and is logged)", made.status === 201, made.status);

  // ---------- 1. admin authentication ----------
  const ADMIN_PW = "Str0ng#Owner-Pass";
  let r = await req("POST", "/api/admin/setup", { body: { username: "site.owner", password: ADMIN_PW, name: "Owner" } });
  const A = r.body.token;
  check("1 admin account created + signed in (server computer)", r.status === 200 && !!A, r.status);
  check("1 the admin has the Super Admin role with every permission", r.body.admin && r.body.admin.role === "superadmin" && r.body.admin.permissions.includes("monitor.view") && r.body.admin.permissions.includes("recordings.download"), JSON.stringify(r.body.admin || {}));
  r = await req("POST", "/api/admin/login", { body: { username: "site.owner", password: ADMIN_PW } });
  check("1 admin can sign in again with the same password", r.status === 200 && !!r.body.token, r.status);
  r = await req("POST", "/api/admin/login", { body: { username: "site.owner", password: "wrong-" + ADMIN_PW } });
  check("1 a wrong admin password is refused", r.status === 401, r.status);

  // ---------- 2 + 15. normal users and anonymous callers cannot use any admin API ----------
  const adminGets = ["/api/admin/monitor/meetings", "/api/admin/monitor/rtc-config", "/api/admin/recordings", "/api/admin/sessions", "/api/admin/logs", "/api/admin/system/info", "/api/admin/system/cookies", "/api/admin/system/retention", "/api/admin/users"];
  let allBlocked = true, detail = [];
  for (const p of adminGets) {
    for (const opts of [{}, { user: "" }, { user: T1 }, { user: T1, admin: A }, { admin: "forged.token.value" }, { admin: T1 }, { admin: jwt.sign({ typ: "admin", aid: "owner", jti: "x" }, "test-secret", { audience: "clouddesk-admin" }) }]) {
      const x = await req("GET", p, opts);
      if (x.status !== (opts.user ? 403 : 401)) { allBlocked = false; detail.push(p + " " + x.status); }   // a normal account: 403
    }
  }
  check("2/15 every admin GET refuses: no login / no session / a forged or wrongly signed admin token (401), a normal account, even with an admin session (403)", allBlocked, detail.join(", "));
  const adminPosts = [["POST", "/api/admin/monitor/request", { code: "MON001" }], ["POST", "/api/admin/monitor/0123456789abcdef01234567/stop", {}], ["POST", "/api/admin/monitor/0123456789abcdef01234567/signal", { to: "x", type: "offer", data: { sdp: OFFER_VIDEO } }],
    ["DELETE", "/api/admin/recordings/abc", undefined], ["POST", "/api/admin/sessions/abc/revoke", {}], ["PUT", "/api/admin/system/retention", { logsDays: 1, recordingsDays: 1 }], ["POST", "/api/admin/system/retention/purge", {}]];
  allBlocked = true; detail = [];
  for (const [m, p, b] of adminPosts) { const x = await req(m, p, { user: T1, body: b }); if (x.status !== 403) { allBlocked = false; detail.push(m + " " + p + " " + x.status); } }
  check("15 every admin change refuses a normal user login (403)", allBlocked, detail.join(", "));

  // ---------- meetings: two people join MON001, two join MON002 ----------
  const join = (T, code, pid, name) => req("POST", "/api/signal/" + code, { user: T, body: { type: "peer-join", sender: pid, data: { name, participantId: pid, role: "guest", mic: true } } });
  await join(T1, "MON001", "pA1", "Haram Atif"); await join(T2, "MON001", "pA2", "Fiza Hamayil");
  const state = (T, code, pid, media = { cam: 1, mic: 0, screen: 0 }, after = 0) => req("GET", `/api/monitor/${code}/state?me=${pid}&after=${after}&cam=${media.cam}&mic=${media.mic}&screen=${media.screen}`, { user: T });
  r = await state(T1, "MON001", "pA1", { cam: 1, mic: 1, screen: 0 });
  check("participant state poll works for a member (no monitoring yet)", r.status === 200 && r.body.monitor === null && r.body.recording === null, r.status + " " + r.text);
  await state(T2, "MON001", "pA2", { cam: 0, mic: 1, screen: 1 });
  r = await state(T3, "MON001", "pA2");
  check("2 IDOR: another user cannot read a meeting's monitoring state with someone else's participant id (403)", r.status === 403, r.status);
  r = await state(T3, "MON001", "pX");
  check("2 a user who is not in the meeting cannot read its state (403)", r.status === 403, r.status);
  await sleep(1300);

  // ---------- 3 + 4. active meetings appear, with camera / mic / screen state ----------
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  let m1 = (r.body.meetings || []).find(m => m.code === "MON001");
  check("3 the running meeting appears for the admin", r.status === 200 && !!m1 && m1.name === "Design review" && m1.participantCount === 2 && m1.status === "active", r.text.slice(0, 200));
  check("3 camera, microphone and screen-share states are shown per participant", !!m1 && m1.participants.find(p => p.name === "Haram Atif").cam === true && m1.participants.find(p => p.name === "Haram Atif").mic === true && m1.participants.find(p => p.name === "Fiza Hamayil").cam === false && m1.screenSharing === true, JSON.stringify(m1 && m1.participants));
  check("3 start time and duration are given; no monitoring / recording yet", !!m1 && !!m1.startedAt && m1.durationSeconds >= 0 && m1.monitor === null && m1.recording === null && m1.availability === "available");
  check("3 the admin's list never contains login tokens or user ids' secrets", !/test-secret|Bearer|password/i.test(r.text));
  await state(T2, "MON001", "pA2", { cam: 1, mic: 0, screen: 0 });
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  m1 = (r.body.meetings || []).find(m => m.code === "MON001");
  check("4 the status updates in real time (Fiza turned the camera on, screen share off)", !!m1 && m1.participants.find(p => p.name === "Fiza Hamayil").cam === true && m1.screenSharing === false && m1.camerasOn === 2);

  // ---------- 5. camera monitoring needs EVERY participant's consent ----------
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "NOPE01" } });
  check("5 a meeting that is not running cannot be monitored (404)", r.status === 404, r.status);
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "MON001" } });
  const MID = r.body.monitor && r.body.monitor.id;
  check("5 the admin asks to view the meeting: status pending, both participants asked", r.status === 201 && r.body.monitor.status === "pending" && r.body.monitor.participants.length === 2 && r.body.monitor.participants.every(p => p.consent === "pending"), r.text.slice(0, 200));
  r = await state(T1, "MON001", "pA1");
  check("5 each participant is informed (the request is in their state poll)", r.body.monitor && r.body.monitor.id === MID && r.body.monitor.status === "pending" && r.body.monitor.myConsent === "pending" && !!r.body.monitor.expiresAt, r.text.slice(0, 200));
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_VIDEO } } });
  check("5 before consent the admin cannot start any video connection (409)", r.status === 409, r.status);
  r = await req("POST", "/api/monitor/MON001/consent", { user: T2, body: { me: "pA1", monitorId: MID, allow: true } });
  check("5 IDOR: Fiza cannot answer for Haram (someone else's participant id: 403)", r.status === 403, r.status);
  r = await req("POST", "/api/monitor/MON001/consent", { user: T1, body: { me: "pA1", monitorId: MID, allow: true } });
  check("5 one participant allows -> still pending (the other must allow too)", r.status === 200 && r.body.status === "pending", r.text);
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_VIDEO } } });
  check("5 still no video set-up while one participant has not answered (409)", r.status === 409, r.status);
  r = await req("POST", "/api/monitor/MON001/consent", { user: T2, body: { me: "pA2", monitorId: MID, allow: true } });
  check("5 both allowed -> monitoring active", r.status === 200 && r.body.status === "active", r.text);

  // ---------- 7. microphone privacy: audio can never be sent to the admin ----------
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_AUDIO } } });
  check("7 an admin offer that asks for AUDIO is refused by the server", r.status === 400 && r.body.code === "MONITOR_MEDIA_REFUSED", r.status + " " + r.text);
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_SENDRECV } } });
  check("7 an admin offer that would SEND media to the participant is refused", r.status === 400, r.status);
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_VIDEO } } });
  check("5 a receive-only video offer is passed on", r.status === 200, r.status);
  r = await state(T1, "MON001", "pA1");
  check("5 the participant who allowed receives the offer", (r.body.signals || []).some(s => s.type === "offer" && s.data.sdp === OFFER_VIDEO), JSON.stringify(r.body.signals || []).slice(0, 120));
  r = await state(T2, "MON001", "pA2");
  check("5 the other participant does not see messages meant for someone else", !(r.body.signals || []).length);
  r = await req("POST", "/api/monitor/MON001/signal", { user: T1, body: { me: "pA1", monitorId: MID, type: "answer", data: { sdp: ANSWER_AUDIO } } });
  check("7 a participant answer that contains audio is refused by the server", r.status === 400 && r.body.code === "MONITOR_MEDIA_REFUSED", r.status);
  r = await req("POST", "/api/monitor/MON001/signal", { user: T1, body: { me: "pA1", monitorId: MID, type: "answer", data: { sdp: ANSWER_VIDEO } } });
  check("5 a video-only answer is accepted", r.status === 200, r.status);
  r = await req("POST", "/api/monitor/MON001/signal", { user: T1, body: { me: "pA1", monitorId: MID, type: "ice", data: { candidate: { candidate: "candidate:1 1 udp 1 127.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } } } });
  check("ICE candidates are passed on", r.status === 200, r.status);
  r = await req("GET", `/api/admin/monitor/${MID}?after=0`, { admin: A });
  check("the admin receives the answer + candidate", r.status === 200 && r.body.monitor.status === "active" && r.body.signals.some(s => s.type === "answer" && s.from === "pA1") && r.body.signals.some(s => s.type === "ice"), r.text.slice(0, 200));
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  m1 = (r.body.meetings || []).find(m => m.code === "MON001");
  check("3 the meeting list shows the monitoring permission status (active, everyone allowed)", !!m1 && m1.monitor && m1.monitor.status === "active" && m1.monitor.participants.every(p => p.consent === "granted"));

  // ---------- 6. withdrawing consent stops monitoring at once ----------
  r = await req("POST", "/api/monitor/MON001/consent", { user: T2, body: { me: "pA2", monitorId: MID, allow: false } });
  check("6 a participant withdraws consent -> monitoring ended immediately", r.status === 200 && r.body.status === "ended", r.text);
  r = await req("GET", `/api/admin/monitor/${MID}?after=0`, { admin: A });
  check("6 the admin sees it ended (with the reason) and gets no more set-up messages", r.body.monitor.status === "ended" && /stopped the admin view/.test(r.body.monitor.endReason) && r.body.signals.length === 0, r.text.slice(0, 200));
  r = await req("POST", `/api/admin/monitor/${MID}/signal`, { admin: A, body: { to: "pA1", type: "offer", data: { sdp: OFFER_VIDEO } } });
  const r2 = await req("POST", "/api/monitor/MON001/signal", { user: T1, body: { me: "pA1", monitorId: MID, type: "answer", data: { sdp: ANSWER_VIDEO } } });
  check("6 after the withdrawal the server refuses every further set-up message (both sides, 409)", r.status === 409 && r2.status === 409, r.status + "/" + r2.status);
  r = await state(T1, "MON001", "pA1");
  check("6 the participants' pages see that monitoring is off", r.body.monitor === null, r.text.slice(0, 120));

  // a refusal: cooldown so participants are not asked again and again
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "MON001" } });
  const MID2 = r.body.monitor.id;
  r = await req("POST", "/api/monitor/MON001/consent", { user: T1, body: { me: "pA1", monitorId: MID2, allow: false } });
  check("5 a participant does not allow -> request denied", r.body.status === "denied", r.text);
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "MON001" } });
  check("5 right after a refusal the admin cannot ask again at once (429)", r.status === 429 && r.body.code === "MONITOR_COOLDOWN", r.status);
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  m1 = (r.body.meetings || []).find(m => m.code === "MON001");
  check("3 the meeting is shown as 'unavailable' for monitoring during the wait", !!m1 && m1.availability === "unavailable", m1 && m1.availability);

  // ---------- 8. several meetings at the same time ----------
  await join(T3, "MON002", "pB1", "Ali Raza"); await join(T4, "MON002", "pB2", "Sara Khan");
  await state(T3, "MON002", "pB1"); await state(T4, "MON002", "pB2", { cam: 1, mic: 1, screen: 0 });
  await sleep(1300);
  r = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  check("8 both running meetings are listed", (r.body.meetings || []).length === 2, (r.body.meetings || []).map(m => m.code).join(","));
  r = await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: "MON002" } });
  const MB = r.body.monitor.id;
  await req("POST", "/api/monitor/MON002/consent", { user: T3, body: { me: "pB1", monitorId: MB, allow: true } });
  await req("POST", "/api/monitor/MON002/consent", { user: T4, body: { me: "pB2", monitorId: MB, allow: true } });
  r = await req("GET", `/api/admin/monitor/${MB}`, { admin: A });
  check("8 a second meeting can be monitored independently", r.body.monitor.status === "active" && r.body.monitor.roomCode === "MON002");
  r = await state(T1, "MON001", "pA1");
  check("8 monitoring meeting B is not visible in meeting A", r.body.monitor === null);
  // a participant leaving ends the monitoring of that meeting
  await req("POST", "/api/signal/MON002", { user: T4, body: { type: "peer-left", sender: "pB2", data: {} } });
  await sleep(1300);
  r = await req("GET", `/api/admin/monitor/${MB}`, { admin: A });
  check("6 a participant leaving ends the monitoring at once", r.body.monitor.status === "ended" && /left/.test(r.body.monitor.endReason), r.body.monitor.endReason);

  // ---------- 9-11. recordings ----------
  r = await req("POST", "/api/recordings/MON001/request", { user: T1, body: { me: "pA1" } });
  const RID = r.body.recording && r.body.recording.id;
  check("9 a participant asks to record: waiting for the others' consent", r.status === 201 && r.body.recording.status === "consent" && r.body.recording.iRecord === true, r.text.slice(0, 200));
  r = await state(T2, "MON001", "pA2");
  check("9 the other participant is asked (recording request in their state)", r.body.recording && r.body.recording.id === RID && r.body.recording.myConsent === "pending" && r.body.recording.requestedBy.name === "Haram Atif");
  r = await req("POST", `/api/recordings/MON001/chunk?me=pA1&rid=${RID}&seq=0`, { user: T1, raw: Buffer.from("EARLY") });
  check("9 nothing can be uploaded before everyone allowed it (409)", r.status === 409, r.status);
  r = await req("POST", "/api/recordings/MON001/request", { user: T2, body: { me: "pA2" } });
  check("9 only one recording at a time per meeting (409)", r.status === 409, r.status);
  r = await req("POST", "/api/recordings/MON001/consent", { user: T2, body: { me: "pA2", recordingId: RID, allow: true } });
  check("9 everyone allowed -> recording", r.body.status === "recording", r.text);
  r = await state(T2, "MON001", "pA2");
  check("9 recording status is shown to all participants", r.body.recording && r.body.recording.status === "recording" && r.body.recording.iRecord === false);
  r = await req("POST", `/api/recordings/MON001/chunk?me=pA2&rid=${RID}&seq=0`, { user: T2, raw: Buffer.from("X") });
  check("11 only the recording page can upload (403 for the other participant)", r.status === 403, r.status);
  const partA = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]), partB = Buffer.alloc(3000, 7);
  r = await req("POST", `/api/recordings/MON001/chunk?me=pA1&rid=${RID}&seq=0`, { user: T1, raw: partA });
  const rB = await req("POST", `/api/recordings/MON001/chunk?me=pA1&rid=${RID}&seq=1`, { user: T1, raw: partB });
  check("10 the recording parts are stored", r.status === 200 && rB.status === 200 && rB.body.bytes === partA.length + partB.length, rB.text);
  r = await req("GET", "/api/admin/recordings", { admin: A });
  let rec = (r.body.recordings || []).find(x => x.id === RID);
  check("10 the admin sees the running recording (meeting, participants, status)", !!rec && rec.status === "recording" && rec.roomCode === "MON001" && rec.participants.length === 2 && !rec.playable);
  r = await req("GET", `/api/admin/recordings/${RID}/file`, { admin: A });
  check("11 a recording cannot be opened while it is still running (403)", r.status === 403, r.status);
  r = await req("POST", "/api/recordings/MON001/stop", { user: T1, body: { me: "pA1", recordingId: RID } });
  check("10 the recording participant stops it -> complete", r.body.status === "complete", r.text);
  r = await req("GET", "/api/admin/recordings", { admin: A });
  rec = (r.body.recordings || []).find(x => x.id === RID);
  check("10 the list shows meeting ID, date, duration, participants, status, size", !!rec && rec.status === "complete" && rec.consentComplete && rec.playable && rec.bytes === partA.length + partB.length && !!rec.startedAt && rec.durationSeconds >= 0 && rec.participants.every(p => p.consent === "granted"), JSON.stringify(rec || {}).slice(0, 200));
  r = await req("GET", `/api/admin/recordings/${RID}/file`, { admin: A });
  check("10 playback: the admin gets exactly the recorded video", r.status === 200 && Buffer.compare(r.buf, Buffer.concat([partA, partB])) === 0 && /video\/webm/.test(r.headers["content-type"]) && /inline/.test(r.headers["content-disposition"]) && r.headers["cache-control"] === "no-store", r.status + " " + r.buf.length);
  r = await req("GET", `/api/admin/recordings/${RID}/file?download=1`, { admin: A });
  check("10 download comes as a file (attachment)", r.status === 200 && /attachment; filename="CloudDesk-recording-MON001-/.test(r.headers["content-disposition"] || ""), r.headers["content-disposition"]);
  // 11. access restrictions
  r = await req("GET", `/api/admin/recordings/${RID}/file`, { user: T1 });
  const rAnon = await req("GET", `/api/admin/recordings/${RID}/file`, { user: "" });
  check("11 a user login (403) or no login (401) cannot open a recording", r.status === 403 && rAnon.status === 401, r.status + "/" + rAnon.status);
  r = await req("GET", `/api/admin/recordings/..%2F..%2Fserver.js/file`, { admin: A });
  check("11 path tricks in the recording id are refused", r.status === 400 || r.status === 404, r.status);
  for (const p of ["/backend/data/recordings/" + RID + ".webm", "/data/recordings/" + RID + ".webm", "/recordings/" + RID + ".webm"]) {
    const x = await req("GET", p);
    check("11 no public URL serves the recording file: " + p, x.status === 404 && Buffer.compare(x.buf, Buffer.concat([partA, partB])) !== 0, x.status);
  }
  check("10 the file is stored in its own recordings folder (separate from meeting data)", fs.existsSync(path.join(process.env.RECORDINGS_DIR, RID + ".webm")) && harness.recordingStore.length >= 1 && !harness.meetingStore.some(m => m.recording));

  // withdrawal during a recording stops it; a refused recording is never available
  r = await req("POST", "/api/recordings/MON001/request", { user: T1, body: { me: "pA1" } });
  const RID2 = r.body.recording.id;
  await req("POST", "/api/recordings/MON001/consent", { user: T2, body: { me: "pA2", recordingId: RID2, allow: true } });
  await req("POST", `/api/recordings/MON001/chunk?me=pA1&rid=${RID2}&seq=0`, { user: T1, raw: partA });
  r = await req("POST", "/api/recordings/MON001/consent", { user: T2, body: { me: "pA2", recordingId: RID2, allow: false } });
  check("9 withdrawing consent during a recording stops it at once", r.body.status === "stopped", r.text);
  r = await req("POST", `/api/recordings/MON001/chunk?me=pA1&rid=${RID2}&seq=1`, { user: T1, raw: partB });
  check("9 after the withdrawal no further video is accepted (409)", r.status === 409, r.status);
  r = await req("POST", "/api/recordings/MON001/request", { user: T1, body: { me: "pA1" } });
  const RID3 = r.body.recording.id;
  r = await req("POST", "/api/recordings/MON001/consent", { user: T2, body: { me: "pA2", recordingId: RID3, allow: false } });
  check("9 a refused recording request never starts (denied)", r.body.status === "denied", r.text);
  r = await req("GET", `/api/admin/recordings/${RID3}/file`, { admin: A });
  check("11 a recording without everyone's consent cannot be opened (403)", r.status === 403 && r.body.code === "RECORDING_NOT_PERMITTED", r.status);

  // ---------- 12. sessions ----------
  r = await req("POST", "/api/auth/login", { body: { email: "fiza@example.com", password: USER_PW } });
  const S1 = r.body.token;
  check("12 user login works and returns a session token", r.status === 200 && !!S1 && !!jwt.decode(S1).sid, r.status);
  r = await req("GET", "/api/auth/me", { user: S1 });
  check("12 the session token works", r.status === 200, r.status);
  await sleep(300);
  r = await req("GET", "/api/admin/sessions", { admin: A });
  const sess = (r.body.sessions || []).find(s => s.email === "fiza@example.com");
  check("12 the admin sees the active session (user, login time, last used, IP, browser)", r.status === 200 && !!sess && sess.status === "active" && !!sess.createdAt && !!sess.lastSeenAt && "ip" in sess, r.text.slice(0, 200));
  const sid = jwt.decode(S1).sid;
  check("12 the session list never contains the token, the session id or its hash", !r.text.includes(S1) && !r.text.includes(sid) && !/sidHash/.test(r.text) && !r.text.includes(harness.userSessionStore[0].sidHash));
  check("12 the database keeps only a hash of the session id (never the token)", harness.userSessionStore.every(s => !JSON.stringify(s).includes(S1) && !JSON.stringify(s).includes(sid)));
  r = await req("POST", `/api/admin/sessions/${sess.id}/revoke`, { admin: A });
  check("12 the admin revokes the session", r.status === 200, r.status);
  const meAfter = await req("GET", "/api/auth/me", { user: S1 });
  const sigAfter = await req("GET", "/api/signal/MON001/latest", { user: S1 });
  const rtcAfter = await req("GET", "/api/rtc-config", { user: S1 });
  check("12 a revoked session is refused at once everywhere (me / signaling / rtc-config: 401)", meAfter.status === 401 && sigAfter.status === 401 && rtcAfter.status === 401, [meAfter.status, sigAfter.status, rtcAfter.status].join("/"));
  r = await req("GET", "/api/admin/sessions?status=all", { admin: A });
  check("12 the revoked session is shown as revoked", (r.body.sessions || []).some(s => s.id === sess.id && s.status === "revoked"));
  r = await req("POST", "/api/auth/login", { body: { email: "haram@example.com", password: USER_PW } });
  const S2 = r.body.token;
  r = await req("POST", "/api/auth/logout", { user: S2 });
  const afterLogout = await req("GET", "/api/auth/me", { user: S2 });
  check("12 logging out closes the session on the server (token refused afterwards)", r.status === 200 && afterLogout.status === 401, afterLogout.status);
  r = await req("GET", "/api/auth/me", { user: T1 });
  check("12 older logins (made before 2.3.0, no session id) keep working", r.status === 200, r.status);

  // ---------- 13. cookies ----------
  const lr = await req("POST", "/api/auth/login", { body: { email: "ali@example.com", password: USER_PW } });
  const ar = await req("POST", "/api/admin/login", { body: { username: "site.owner", password: ADMIN_PW } });
  const pages = await Promise.all(["/", "/admin", "/api/health"].map(p => req("GET", p)));
  check("13 no response sets a cookie (logins use a header token, not cookies)", !lr.headers["set-cookie"] && !ar.headers["set-cookie"] && pages.every(p => !p.headers["set-cookie"]));
  r = await req("GET", "/api/admin/system/cookies", { admin: A });
  check("13 the admin's cookie page lists names and settings only, never values", r.status === 200 && Array.isArray(r.body.cookies) && Array.isArray(r.body.browserStorage) && !r.text.includes(lr.body.token) && !r.text.includes(A) && r.body.browserStorage.every(c => c.visibleToAdmin === false));
  const cookiesLib = require(path.resolve(__dirname, "../backend/lib/cookies"));
  let setArgs = null;
  cookiesLib.COOKIES.push({ name: "cd-test", purpose: "test", maxAgeDays: 1 });
  cookiesLib.setAppCookie({ secure: true }, { cookie: (...a) => { setArgs = a; } }, "cd-test", "v");
  cookiesLib.COOKIES.pop();
  check("13 a cookie set through the app helper is always HttpOnly + Secure (https) + SameSite=Strict + expiring", !!setArgs && setArgs[2].httpOnly === true && setArgs[2].secure === true && setArgs[2].sameSite === "strict" && setArgs[2].maxAge > 0);
  let threw = false; try { cookiesLib.setAppCookie({}, { cookie() {} }, "undeclared", "v"); } catch { threw = true; }
  check("13 an undeclared cookie cannot be set", threw);

  // ---------- 14. audit log ----------
  await req("POST", "/api/auth/login", { body: { email: "ali@example.com", password: "Wrong#Pass-0000" } });
  await sleep(300);
  r = await req("GET", "/api/admin/logs?limit=1000", { admin: A });
  const acts = new Set((r.body.logs || []).map(l => l.action));
  const need = ["meeting.create", "admin.login", "admin.login_failed", "user.login", "user.login_failed", "user.logout", "meeting.started", "monitor.request", "monitor.consent_granted", "monitor.started", "monitor.view", "monitor.consent_withdrawn", "monitor.consent_denied", "monitor.ended", "monitor.media_refused", "recording.request", "recording.started", "recording.view", "recording.download", "recording.consent_withdrawn", "session.revoke"];
  const missing = need.filter(a => !acts.has(a));
  check("14 every important event is in the log (logins, meetings, monitoring, consent, recordings, revocation)", missing.length === 0, "missing: " + missing.join(", "));
  const viewLine = (r.body.logs || []).find(l => l.action === "monitor.request" && l.targetId === "MON001");
  check("14 a monitoring line says who (admin), which meeting and when", !!viewLine && viewLine.actorType === "admin" && viewLine.targetId === "MON001" && !!viewLine.at && viewLine.category === "admin");
  const dl = (r.body.logs || []).find(l => l.action === "recording.download");
  check("14 recording downloads are logged with the admin and the recording", !!dl && dl.actorType === "admin" && dl.targetId === RID);
  const allText = JSON.stringify(harness.auditStore);
  check("14 the log never contains passwords, tokens, session ids or SDP", !allText.includes(USER_PW) && !allText.includes(ADMIN_PW) && !allText.includes("Wrong#Pass-0000") && !allText.includes(S1) && !allText.includes(A) && !allText.includes(sid) && !/v=0\\r\\n|a=recvonly/.test(allText), "");
  r = await req("GET", "/api/admin/logs?category=admin", { admin: A });
  check("14 the Audit Logs view filters admin actions", (r.body.logs || []).length > 0 && r.body.logs.every(l => l.category === "admin"));
  r = await req("GET", "/api/admin/logs?q=MON002", { admin: A });
  check("14 the log can be searched", (r.body.logs || []).length > 0 && r.body.logs.every(l => JSON.stringify(l).includes("MON002")));

  // ---------- system information + retention ----------
  r = await req("GET", "/api/admin/system/info", { admin: A });
  check("system info: backend health, database, active meetings, storage", r.status === 200 && r.body.health.backend === "ok" && r.body.health.database.ok === true && r.body.meetings.active >= 1 && r.body.recordings.storage.files >= 1, r.text.slice(0, 200));
  r = await req("PUT", "/api/admin/system/retention", { admin: A, body: { logsDays: 0, recordingsDays: 99999 } });
  check("retention: invalid values refused (400)", r.status === 400, r.status);
  r = await req("PUT", "/api/admin/system/retention", { admin: A, body: { logsDays: 30, recordingsDays: 7 } });
  check("retention: policy saved", r.status === 200 && r.body.retention.logsDays === 30 && r.body.retention.recordingsDays === 7, r.text);
  harness.auditStore.push({ _id: "oldlog1", at: new Date(Date.now() - 40 * 86400000), category: "system", action: "old.event", details: {} });
  harness.recordingStore.push({ _id: "oldrec1", roomCode: "OLD001", status: "complete", consentComplete: true, bytes: 4, createdAt: new Date(Date.now() - 10 * 86400000), participants: [] });
  fs.writeFileSync(path.join(process.env.RECORDINGS_DIR, "oldrec1.webm"), "abcd");
  r = await req("POST", "/api/admin/system/retention/purge", { admin: A });
  check("retention: older logs and recordings are deleted (file too), newer kept", r.status === 200 && !harness.auditStore.some(l => l._id === "oldlog1") && !harness.recordingStore.some(x => x._id === "oldrec1") && !fs.existsSync(path.join(process.env.RECORDINGS_DIR, "oldrec1.webm")) && harness.recordingStore.some(x => String(x._id) === RID), r.text);
  r = await req("DELETE", `/api/admin/recordings/${RID}`, { admin: A });
  check("recordings can be deleted by the admin (record + file)", r.status === 200 && !fs.existsSync(path.join(process.env.RECORDINGS_DIR, RID + ".webm")) && !harness.recordingStore.some(x => String(x._id) === RID));

  // ---------- role-based permissions are checked on the server ----------
  harness.adminStore[0].role = "auditor";
  const rm = await req("GET", "/api/admin/monitor/meetings", { admin: A });
  const rr = await req("GET", "/api/admin/recordings", { admin: A });
  const rv = await req("POST", "/api/admin/sessions/abc/revoke", { admin: A });
  const rl = await req("GET", "/api/admin/logs", { admin: A });
  check("roles: an 'auditor' admin cannot monitor, open recordings or revoke sessions (403), but can read logs", rm.status === 403 && rr.status === 403 && rv.status === 403 && rl.status === 200, [rm.status, rr.status, rv.status, rl.status].join("/"));
  harness.adminStore[0].role = "monitor";
  const rd = await req("DELETE", `/api/admin/recordings/${RID2}`, { admin: A });
  const rs = await req("GET", "/api/admin/sessions", { admin: A });
  check("roles: a 'monitor' admin cannot delete recordings or see sessions (403)", rd.status === 403 && rs.status === 403, rd.status + "/" + rs.status);
  harness.adminStore[0].role = "owner";
  await sleep(200);
  r = await req("GET", "/api/admin/logs?q=admin.denied", { admin: A });
  check("roles: refused admin actions are logged", (r.body.logs || []).some(l => l.action === "admin.denied"));

  // ---------- 15. request validation ----------
  const bad = [
    await req("POST", "/api/admin/monitor/request", { admin: A, body: { code: { $ne: null } } }),
    await req("GET", "/api/admin/monitor/not-an-id", { admin: A }),
    await req("POST", "/api/monitor/MON001/consent", { user: T1, body: { me: { $gt: "" }, monitorId: MID, allow: true } }),
    await req("POST", "/api/recordings/MON001/request", { user: T1, body: { me: "../../x" } }),
    await req("GET", "/api/admin/sessions/../users", { admin: A })
  ];
  check("15 malformed / injected values are refused (400 / 404)", bad.every(x => x.status >= 400 && x.status < 500), bad.map(x => x.status).join(","));

  // ---------- 17. existing user list still works for the admin ----------
  r = await req("GET", "/api/admin/users", { admin: A });
  check("17 the existing admin users list still works", r.status === 200 && r.body.users.length === 5, r.status);

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
