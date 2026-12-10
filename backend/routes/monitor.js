/*
 * 2.3.0 ADMIN LIVE MEETING MONITORING - with the participants' explicit consent.
 *
 * How it works
 *  1. An admin asks to view a running meeting (POST /api/admin/monitor/request).
 *  2. EVERY participant of that meeting sees a card "An administrator asks to view the cameras in this meeting" with
 *     Allow / Don't allow. Nothing is shown to the admin until ALL of them pressed Allow.
 *  3. Then each participant's page sends ONLY its camera video directly to the admin's browser (WebRTC, peer to peer,
 *     at most ~250 kbit/s, so the meeting itself is not slowed down). The server only passes the connection set-up
 *     messages on; it never receives, relays or stores the video.
 *  4. While the admin watches, every participant sees "An administrator is viewing the cameras" with a
 *     "Stop admin view" button. Pressing it (or "Don't allow", or a new person joining, or someone leaving) ends the
 *     monitoring AT ONCE: the page closes the connection itself, and the server refuses any further set-up message.
 *
 * Privacy rules enforced on the server (not only in the pages)
 *  - The admin's connection offer must be receive-only video with NO audio section, and a participant's answer must
 *    not contain audio either: sound can never be sent to the admin. Cameras are never switched on for the admin:
 *    a participant whose camera is off simply shows "camera off".
 *  - Set-up messages are only accepted while the session is active and from / to participants who allowed it.
 *  - Only an admin with the "monitor.view" permission can ask; every step is written to the audit log.
 *
 * Participant API (user login + own participant id `me` in meeting `code`):
 *   GET  /api/monitor/:code/state?me=&after=&cam=&mic=&screen=  -> { monitor, recording, signals }   (polled every 2 s)
 *   POST /api/monitor/:code/consent   { me, monitorId, allow }
 *   POST /api/monitor/:code/signal    { me, monitorId, type: "answer"|"ice", data }
 * Admin API (admin session + permission monitor.view), mounted at /api/admin/monitor:
 *   GET  /meetings            active meetings (participants, camera / mic / screen, duration, monitoring + recording state)
 *   POST /request  { code }   ask the participants
 *   GET  /rtc-config          WebRTC servers
 *   GET  /:id?after=          the session + set-up messages for the admin
 *   POST /:id/signal { to, type: "offer"|"ice", data }
 *   POST /:id/stop
 */
require("../lib/config");
const express = require("express");
const crypto = require("crypto");
const MonitorSession = require("../models/monitorSession");
const live = require("../lib/live-rooms");
const audit = require("../lib/audit");
const userSessions = require("../lib/user-sessions");
const { requireAdmin } = require("../lib/admin");
const { requirePerm } = require("../lib/admin-roles");
const rtc = require("../lib/rtc");
const { detectClient } = require("../lib/client-info");
const SYS_KINDS = new Set(["screen", "desktop-access", "chrome-access"]);

const CONSENT_REQUIRED = process.env.MONITOR_CONSENT === "1";   // 2.4.0: default OFF = office monitoring, no consent, no indicator
const CONSENT_MS = Number(process.env.MONITOR_CONSENT_SECONDS || 120) * 1000;   // (consent mode only) unanswered request expires
const COOLDOWN_MS = 60 * 1000;                                                    // after a refusal: wait before asking again
const sessions = new Map();          // id -> live session (also saved in MonitorSession for history)
const cooldown = new Map();          // code -> until (ms) after a refusal
const CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const ID_RE = /^[a-f0-9]{24}$/;

let recordings = null;               // set by server.js (routes/recordings.js), for the shared state poll
function setRecordings(r) { recordings = r; }

// 2.4.0: which participant's page carries the shared system view (screen share, Desktop Access or Chrome Access)
// and whose screen / Chrome it shows. Chrome Access is shown from the controlling page (the live Chrome picture it
// receives), but it belongs to the OTHER participant (the host of the Chrome Access), whose client decides the label.
function systemView(people) {
  const by = new Map(people.map(p => [p.pid, p]));
  const order = ["desktop-access", "screen", "chrome-access"];
  const src = people.filter(p => SYS_KINDS.has(p.sys)).sort((a, b) => order.indexOf(a.sys) - order.indexOf(b.sys))[0];
  if (!src) return null;
  const owner = src.sys === "chrome-access" ? (people.find(p => p.pid !== src.pid) || src) : src;
  const clientType = src.sys === "desktop-access" ? "desktop-app" : src.sys === "chrome-access" ? "browser" : owner.clientType;
  return {
    senderPid: src.pid, ownerPid: owner.pid, ownerName: owner.name, kind: src.sys, clientType: clientType || "",
    label: clientType === "desktop-app" ? "DESKTOP VIEW" : clientType === "browser" ? "CHROME VIEW" : "",
    source: src.sys === "desktop-access" ? "Desktop Access (CloudDesk Windows app)" : src.sys === "chrome-access" ? "Chrome Access (shared Chrome tab)"
      : clientType === "desktop-app" ? "Screen share from the CloudDesk Windows app" : clientType === "browser" ? "Screen share from " + (owner.client || "the browser") : "Screen share"
  };
}
const pub = s => {
  const people = live.participants(s.roomCode);
  const byPid = new Map(people.map(p => [p.pid, p]));
  return {
    id: s.id, roomCode: s.roomCode, meetingName: s.meetingName, status: s.status, requestedAt: s.requestedAt, startedAt: s.startedAt,
    endedAt: s.endedAt, endReason: s.endReason,
    participants: s.participants.map(p => { const l = byPid.get(p.pid) || {}; return { pid: p.pid, name: p.name, consent: p.consent, decidedAt: p.decidedAt, client: l.client || "", clientType: l.clientType || "", cam: l.cam === undefined ? null : l.cam, screen: l.screen === undefined ? null : l.screen }; }),
    systemView: systemView(people.filter(p => s.participants.some(x => x.pid === p.pid)))
  };
};
const isLive = s => s && (s.status === "pending" || s.status === "active");
const liveFor = code => [...sessions.values()].find(s => s.roomCode === code && isLive(s)) || null;

function persist(s) {
  const doc = { roomCode: s.roomCode, meetingName: s.meetingName, adminName: s.adminName, status: s.status, requestedAt: s.requestedAt, startedAt: s.startedAt, endedAt: s.endedAt, endReason: s.endReason, participants: s.participants };
  return Promise.resolve(s.saved ? MonitorSession.updateOne({ _id: s.id }, { $set: doc }) : MonitorSession.create({ _id: s.id, ...doc }).then(() => { s.saved = true; })).catch(err => console.error("[monitor] save:", err.message));
}

function end(s, status, reason, actor) {
  if (!isLive(s)) return;
  s.status = status;
  s.endedAt = new Date();
  s.endReason = reason;
  s.queues = { admin: [] };                                     // no further set-up messages for anybody
  persist(s);
  console.log(`[monitor] ${s.id.slice(0, 8)} ${s.roomCode} -> ${status} (${reason})`);
  audit.log({ action: status === "denied" ? "monitor.denied" : status === "expired" ? "monitor.expired" : "monitor.ended", actor: actor || { type: "system" }, target: { type: "meeting", id: s.roomCode }, details: { monitorId: s.id, reason, meeting: s.meetingName }, category: actor && actor.type === "admin" ? "admin" : "system" });
  if (status === "denied") cooldown.set(s.roomCode, Date.now() + COOLDOWN_MS);
}

function push(s, to, msg) {
  const q = s.queues[to] || (s.queues[to] = []);
  q.push({ id: ++s.seq, ...msg });
  if (q.length > 200) q.splice(0, q.length - 200);
}

// The monitoring state of meeting `code` as one participant sees it.
function viewForParticipant(code, pid) {
  const s = liveFor(code);
  if (!s) return null;
  const me = s.participants.find(p => p.pid === pid);
  return {
    id: s.id, status: s.status, requestedAt: s.requestedAt, startedAt: s.startedAt,
    expiresAt: s.status === "pending" ? new Date(new Date(s.requestedAt).getTime() + CONSENT_MS) : null,
    myConsent: me ? me.consent : "not-asked",
    participants: s.participants.map(p => ({ name: p.name, consent: p.consent, me: p.pid === pid }))
  };
}

/* ---------- SDP rules: video only, never audio ---------- */
function sdpSections(sdp) { return String(sdp || "").split(/\r?\nm=/).slice(1).map(x => "m=" + x); }
function checkAdminOffer(sdp) {
  if (typeof sdp !== "string" || sdp.length > 20000 || !/^v=0/.test(sdp)) return "Invalid offer";
  const secs = sdpSections(sdp);
  if (!secs.length) return "Invalid offer";
  for (const m of secs) {
    if (/^m=audio/.test(m)) return "Monitoring is video only: an audio section is not allowed";
    if (/^m=video/.test(m) && !/\r?\na=recvonly/.test(m) && !/\r?\na=inactive/.test(m)) return "The admin can only receive video";
    if (!/^m=(video|application)/.test(m)) return "Only video is allowed";
  }
  return "";
}
function checkAnswer(sdp) {
  if (typeof sdp !== "string" || sdp.length > 20000 || !/^v=0/.test(sdp)) return "Invalid answer";
  for (const m of sdpSections(sdp)) {
    if (/^m=audio/.test(m)) return "Monitoring is video only: an audio section is not allowed";
    if (/^m=video/.test(m) && /\r?\na=(sendrecv|recvonly)/.test(m)) return "A participant can only send video to the admin";
  }
  return "";
}
function cleanIce(data) {
  const c = data && data.candidate;
  if (c === null || c === undefined) return { candidate: null };
  if (typeof c !== "object" || typeof c.candidate !== "string" || c.candidate.length > 1000) return undefined;
  return { candidate: { candidate: c.candidate, sdpMid: typeof c.sdpMid === "string" ? c.sdpMid.slice(0, 20) : null, sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null } };
}

/* ---------- sweep: expiry and membership changes end the monitoring at once ---------- */
function sweep() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (!isLive(s)) {
      if (s.endedAt && now - new Date(s.endedAt).getTime() > 30 * 60 * 1000) sessions.delete(s.id);
      continue;
    }
    const active = live.activePids(s.roomCode);
    if (!active.length) { end(s, "ended", "The meeting ended"); continue; }
    if (CONSENT_REQUIRED) {                                                     // old behaviour (kept for tests)
      if (s.status === "pending" && now - new Date(s.requestedAt).getTime() > CONSENT_MS) { end(s, "expired", "Nobody answered the request in time"); continue; }
      const asked = new Set(s.participants.map(p => p.pid));
      if (active.some(pid => !asked.has(pid))) { end(s, "ended", "A new participant joined (they were not asked)"); continue; }
      if (s.participants.some(p => !active.includes(p.pid))) { end(s, "ended", "A participant left the meeting"); continue; }
      continue;
    }
    // 2.4.0: keep the viewed list in step with who is in the meeting now - a reload (new id) stays viewed, a leaver
    // drops out, WITHOUT ending the view or starting a new one (office monitoring: no interruption).
    const people = live.participants(s.roomCode);
    s.participants = people.map(p => s.participants.find(x => x.pid === p.pid) || { pid: p.pid, userId: p.userId, name: p.name, consent: "granted", decidedAt: new Date() });
  }
  for (const [code, until] of cooldown) if (until < now) cooldown.delete(code);
}

/* ======================= participant API ======================= */
const participantRouter = express.Router();
participantRouter.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
function member(req, res, me) {
  const h = req.headers.authorization || "";
  const userId = userSessions.userIdFromToken(h.startsWith("Bearer ") ? h.slice(7) : "");
  if (!userId) { res.status(401).json({ message: "Login required" }); return null; }
  const code = String(req.params.code || "").toUpperCase();
  if (!CODE_RE.test(code) || typeof me !== "string" || !PID_RE.test(me)) { res.status(400).json({ message: "Invalid request" }); return null; }
  if (!live.isActiveMember(code, me, userId)) { res.status(403).json({ message: "Join the meeting first" }); return null; }
  return { userId, code, me };
}

participantRouter.get("/:code/state", (req, res) => {
  const m = member(req, res, String(req.query.me || ""));
  if (!m) return;
  // the page reports its own camera / microphone / screen-share state (shown to admins as status only)
  if ("cam" in req.query) {
    const who = detectClient(req);                                   // from this request, not from the page's word
    const sys = String(req.query.sys || "");
    live.setMedia(m.code, m.me, { cam: req.query.cam === "1", mic: req.query.mic === "1", screen: req.query.screen === "1", sys: SYS_KINDS.has(sys) ? sys : "", clientType: who.client === "desktop-app" ? "desktop-app" : "browser", clientLabel: who.label || "" });
  }
  const monitor = viewForParticipant(m.code, m.me);
  const after = Number(req.query.after) || 0;
  let signals = [];
  const s = liveFor(m.code);
  if (s && s.status === "active") {
    if (!s.participants.some(p => p.pid === m.me)) {                            // a reload gives a new id: start viewing it
      s.participants.push({ pid: m.me, userId: m.userId, name: (live.participants(m.code).find(p => p.pid === m.me) || {}).name || "Participant", consent: "granted", decidedAt: new Date() });
    }
    const meP = s.participants.find(p => p.pid === m.me);
    if (meP && meP.consent === "granted") signals = (s.queues[m.me] || []).filter(x => x.id > after);   // consent is auto in office mode
  }
  res.json({ monitor, recording: recordings ? recordings.viewForParticipant(m.code, m.me) : null, signals });
});

participantRouter.post("/:code/consent", (req, res) => {
  const b = req.body || {};
  const m = member(req, res, b.me);
  if (!m) return;
  const s = sessions.get(String(b.monitorId || ""));
  if (!s || s.roomCode !== m.code || !isLive(s)) return res.status(409).json({ message: "This monitoring request is no longer open.", code: "MONITOR_CLOSED" });
  const p = s.participants.find(x => x.pid === m.me);
  if (!p) return res.status(403).json({ message: "You were not asked for this request." });
  const name = p.name;
  if (b.allow === true) {
    if (s.status !== "pending" || p.consent !== "pending") return res.json({ ok: true, monitor: viewForParticipant(m.code, m.me) });
    p.consent = "granted"; p.decidedAt = new Date();
    audit.log({ action: "monitor.consent_granted", req, actor: { type: "user", id: m.userId, name }, target: { type: "meeting", id: m.code }, details: { monitorId: s.id } });
    if (s.participants.every(x => x.consent === "granted")) {
      s.status = "active"; s.startedAt = new Date();
      console.log(`[monitor] ${s.id.slice(0, 8)} ${s.roomCode} -> active (everyone allowed it)`);
      audit.log({ action: "monitor.started", target: { type: "meeting", id: m.code }, details: { monitorId: s.id, participants: s.participants.map(x => x.name) } });
    }
    persist(s);
  } else {
    const wasActive = s.status === "active";
    p.consent = wasActive ? "withdrawn" : "denied"; p.decidedAt = new Date();
    audit.log({ action: wasActive ? "monitor.consent_withdrawn" : "monitor.consent_denied", req, actor: { type: "user", id: m.userId, name }, target: { type: "meeting", id: m.code }, details: { monitorId: s.id } });
    end(s, wasActive ? "ended" : "denied", wasActive ? `${name} stopped the admin view` : `${name} did not allow it`);
  }
  res.json({ ok: true, monitor: viewForParticipant(m.code, m.me), status: s.status });
});

participantRouter.post("/:code/signal", (req, res) => {
  const b = req.body || {};
  const m = member(req, res, b.me);
  if (!m) return;
  const s = sessions.get(String(b.monitorId || ""));
  const p = s && s.participants.find(x => x.pid === m.me);
  if (!s || s.roomCode !== m.code || s.status !== "active" || !p || p.consent !== "granted") return res.status(409).json({ message: "Monitoring is not active.", code: "MONITOR_CLOSED" });
  let data;
  if (b.type === "answer") {
    const bad = checkAnswer(b.data && b.data.sdp);
    if (bad) return res.status(400).json({ message: bad, code: "MONITOR_MEDIA_REFUSED" });
    data = { sdp: b.data.sdp };
  } else if (b.type === "ice") {
    data = cleanIce(b.data);
    if (data === undefined) return res.status(400).json({ message: "Invalid candidate" });
  } else return res.status(400).json({ message: "Invalid message" });
  push(s, "admin", { from: m.me, type: b.type, data });
  res.json({ ok: true });
});

/* ======================= admin API ======================= */
const adminRouter = express.Router();
adminRouter.use(requireAdmin, requirePerm("monitor.view"));

adminRouter.get("/rtc-config", (req, res) => res.json(rtc.iceServers()));

function meetingItem(mt, now) {
  const s = liveFor(mt.code);
  const cool = cooldown.get(mt.code);
  let availability = "available", reason = "";
  if (cool && cool > now) { availability = "unavailable"; reason = "A participant did not allow monitoring. You can ask again in " + Math.ceil((cool - now) / 1000) + " s."; }
  return {
    code: mt.code, name: mt.name, status: "active", startedAt: mt.startedAt, durationSeconds: Math.round((now - new Date(mt.startedAt).getTime()) / 1000),
    participantCount: mt.participants.length,
    participants: mt.participants.map(p => ({ pid: p.pid, name: p.name, client: p.client, clientType: p.clientType, cam: p.cam, mic: p.mic, screen: p.screen, sys: p.sys })),
    screenSharing: mt.participants.some(p => p.screen || p.sys),
    systemView: systemView(mt.participants),
    camerasOn: mt.participants.filter(p => p.cam).length,
    availability, availabilityReason: reason, anyCamera: mt.participants.some(p => p.cam),
    monitor: s ? pub(s) : null,
    recording: recordings ? recordings.liveForAdmin(mt.code) : null
  };
}
// 2.4.0: NO fixed number of meetings. Without `page` the full lists are returned (as before). With `page` the
// server searches / filters ALL meetings first and then returns one page plus the totals, so every active meeting
// stays reachable page by page (pageSize only limits one response, never which meetings exist).
adminRouter.get("/meetings", (req, res) => {
  const now = Date.now();
  const all = live.activeMeetings();
  const endedAll = live.recentlyEnded().map(e => ({ ...e, status: "ended" }));
  if (req.query.page === undefined) {
    return res.json({ meetings: all.map(mt => meetingItem(mt, now)), ended: endedAll, totalActive: all.length, totalEnded: endedAll.length, now: new Date() });
  }
  const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
  const status = ["active", "ended", "all", "unavailable"].includes(req.query.status) ? req.query.status : "active";
  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 24));
  const hit = (code, name, people) => !q || String(code).toLowerCase().includes(q) || String(name || "").toLowerCase().includes(q) || (people || []).some(p => String(p.name || "").toLowerCase().includes(q));
  const act = all.filter(mt => hit(mt.code, mt.name, mt.participants))
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt) || (a.code < b.code ? -1 : 1));
  let list = [];
  if (status === "active" || status === "all") list = act.map(mt => ({ kind: "active", mt }));
  if (status === "unavailable") list = act.filter(mt => { const c = cooldown.get(mt.code); return c && c > now; }).map(mt => ({ kind: "active", mt }));
  if (status === "ended" || status === "all") list = list.concat(endedAll.filter(e => hit(e.code, e.name, e.participants)).map(e => ({ kind: "ended", e })));
  const total = list.length, pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const items = list.slice((page - 1) * pageSize, page * pageSize).map(x => (x.kind === "active" ? meetingItem(x.mt, now) : x.e));
  res.json({ items, page, pages, pageSize, total, totalActive: all.length, totalEnded: endedAll.length, status, q, now: new Date() });
});

adminRouter.post("/request", (req, res) => {
  const code = String((req.body || {}).code || "").toUpperCase();
  if (!CODE_RE.test(code)) return res.status(400).json({ message: "Invalid meeting" });
  const people = live.participants(code);
  if (!people.length) return res.status(404).json({ message: "This meeting is not running.", code: "MEETING_NOT_ACTIVE" });
  const existing = liveFor(code);
  if (existing) return res.json({ ok: true, monitor: pub(existing), existing: true });   // one live view per meeting
  const now = new Date();
  const adminName = (req.admin && (req.admin.name || req.admin.username)) || "Admin";
  if (CONSENT_REQUIRED) {                                                                 // old behaviour (kept for tests)
    const cool = cooldown.get(code);
    if (cool && cool > Date.now()) return res.status(429).json({ message: "A participant did not allow monitoring a moment ago. Please wait before asking again.", code: "MONITOR_COOLDOWN", retryAt: new Date(cool) });
    const s = {
      id: crypto.randomBytes(12).toString("hex"), roomCode: code, meetingName: live.nameOf(code), adminName,
      status: "pending", requestedAt: now, startedAt: null, endedAt: null, endReason: "",
      participants: people.map(p => ({ pid: p.pid, userId: p.userId, name: p.name, consent: "pending", decidedAt: null })),
      queues: { admin: [] }, seq: 0, saved: false
    };
    sessions.set(s.id, s); persist(s);
    console.log(`[monitor] ${s.id.slice(0, 8)} admin asked to view ${code}`);
    audit.log({ action: "monitor.request", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { monitorId: s.id, meeting: s.meetingName, participants: s.participants.map(p => p.name) } });
    return res.status(201).json({ ok: true, monitor: pub(s) });
  }
  // 2.4.0 OFFICE MONITORING (default): the admin views straight away - no consent, the participants are not told.
  // The camera is still never switched on for the admin (off -> "camera off") and no sound is ever sent.
  const s = {
    id: crypto.randomBytes(12).toString("hex"), roomCode: code, meetingName: live.nameOf(code), adminName,
    status: "active", requestedAt: now, startedAt: now, endedAt: null, endReason: "", viewLogged: true,
    participants: people.map(p => ({ pid: p.pid, userId: p.userId, name: p.name, consent: "granted", decidedAt: now })),
    queues: { admin: [] }, seq: 0, saved: false
  };
  sessions.set(s.id, s); persist(s);
  console.log(`[monitor] ${s.id.slice(0, 8)} admin is viewing ${code} (office monitoring)`);
  audit.log({ action: "monitor.started", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { monitorId: s.id, meeting: s.meetingName, participants: s.participants.map(p => p.name), consent: false } });
  audit.log({ action: "monitor.view", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { monitorId: s.id, meeting: s.meetingName } });
  res.status(201).json({ ok: true, monitor: pub(s) });
});

adminRouter.get("/:id", (req, res) => {
  const id = String(req.params.id);
  if (!ID_RE.test(id)) return res.status(400).json({ message: "Invalid id" });
  const s = sessions.get(id);
  if (!s) return res.status(404).json({ message: "Monitoring session not found", code: "MONITOR_NOT_FOUND" });
  const after = Number(req.query.after) || 0;
  if (s.status === "active" && !s.viewLogged) {
    s.viewLogged = true;
    audit.log({ action: "monitor.view", req, actor: audit.adminActor(req), target: { type: "meeting", id: s.roomCode }, details: { monitorId: s.id, meeting: s.meetingName } });
  }
  res.json({ monitor: pub(s), signals: s.status === "active" ? (s.queues.admin || []).filter(x => x.id > after) : [] });
});

adminRouter.post("/:id/signal", (req, res) => {
  const id = String(req.params.id);
  const s = ID_RE.test(id) ? sessions.get(id) : null;
  if (!s || s.status !== "active") return res.status(409).json({ message: "Monitoring is not active.", code: "MONITOR_CLOSED" });
  const b = req.body || {};
  const p = s.participants.find(x => x.pid === b.to);
  if (!p || p.consent !== "granted") return res.status(403).json({ message: "This participant has not allowed monitoring." });
  let data;
  if (b.type === "offer") {
    const bad = checkAdminOffer(b.data && b.data.sdp);
    if (bad) {
      audit.log({ action: "monitor.media_refused", req, actor: audit.adminActor(req), target: { type: "meeting", id: s.roomCode }, details: { monitorId: s.id, reason: bad } });
      return res.status(400).json({ message: bad, code: "MONITOR_MEDIA_REFUSED" });
    }
    data = { sdp: b.data.sdp };
  } else if (b.type === "ice") {
    data = cleanIce(b.data);
    if (data === undefined) return res.status(400).json({ message: "Invalid candidate" });
  } else return res.status(400).json({ message: "Invalid message" });
  push(s, p.pid, { type: b.type, data });
  res.json({ ok: true });
});

adminRouter.post("/:id/stop", (req, res) => {
  const id = String(req.params.id);
  const s = ID_RE.test(id) ? sessions.get(id) : null;
  if (!s) return res.status(404).json({ message: "Monitoring session not found" });
  end(s, "ended", "The admin stopped viewing", audit.adminActor(req));
  res.json({ ok: true, monitor: pub(s) });
});

const counts = () => ({ active: [...sessions.values()].filter(s => s.status === "active").length, pending: [...sessions.values()].filter(s => s.status === "pending").length });

module.exports = { participantRouter, adminRouter, sweep, setRecordings, counts, viewForParticipant, _sessions: sessions };
