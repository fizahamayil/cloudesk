/*
 * 2.3.0 SUPER ADMIN - platform-wide control (admin session + permission; every action is in the audit log).
 * The admin acts with its own platform authority: it never joins a meeting, never needs the host, and the host
 * cannot block these actions - they are carried out by the server itself.
 *
 *   GET  /api/admin/overview                         dashboard: users, online, meetings, recordings, health, storage,
 *                                                    security events, recent admin activity
 *   GET  /api/admin/meetings?q=                      every meeting (running and past) with status and activity
 *   GET  /api/admin/meetings/:code                   one meeting: settings, participants now, who took part,
 *                                                    access sessions, recordings, monitoring, activity log
 *   POST /api/admin/meetings/:code/end      {reason} end it for everyone now (nobody can join again until reopened)
 *   POST /api/admin/meetings/:code/reopen
 *   POST /api/admin/meetings/:code/remove   {pid, block}   remove one participant (and keep them out)
 *   POST /api/admin/meetings/:code/unblock  {userId}
 *   PUT  /api/admin/meetings/:code/settings {name, locked, remoteAccess, recordingAllowed}
 *   GET  /api/admin/users/:id/activity               sessions, meetings, log lines of one account
 *   POST /api/admin/users/:id/suspend       {reason}  (the account is logged out everywhere and cannot log in)
 *   POST /api/admin/users/:id/reactivate
 *   PUT  /api/admin/users/:id/role          {role: "user" | "restricted"}
 *   POST /api/admin/users/:id/revoke-sessions
 *
 * Never exposed: passwords, password hashes, tokens, session ids, cookies. Cameras / microphones are never switched
 * on; watching and recording still need the participants' consent (routes/monitor.js, routes/recordings.js).
 */
require("../lib/config");
const express = require("express");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const Room = require("../models/room");
const Meeting = require("../models/meeting");
const User = require("../models/user");
const Connection = require("../models/connection");
const AccessSession = require("../models/accessSession");
const Recording = require("../models/recording");
const MonitorSession = require("../models/monitorSession");
const UserSession = require("../models/userSession");
const AuditLog = require("../models/auditLog");
const audit = require("../lib/audit");
const platform = require("../lib/platform");
const userSessions = require("../lib/user-sessions");
const { requireAdmin } = require("../lib/admin");
const { requirePerm } = require("../lib/admin-roles");

const SECURITY_ACTIONS = ["user.login_failed", "admin.login_failed", "admin.denied", "session.revoke", "user.suspend", "user.sessions_revoked", "monitor.media_refused", "recording.download_denied", "meeting.participant_removed", "meeting.ended_by_admin"];

module.exports = function makePlatform({ signalRooms, isActive, pushMessage, access, live, monitor, recordings }) {
  const router = express.Router();
  const guard = perm => [requireAdmin, requirePerm(perm)];
  const CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const codeOf = req => { const c = String(req.params.code || "").toUpperCase(); return CODE_RE.test(c) ? c : ""; };
  const roomDoc = async code => (await Room.findOne({ code })) || (await Room.findOne({ code: code.toLowerCase() })) || null;
  const t = d => (d ? new Date(d).getTime() : 0);
  const fail = (res, err, what) => { console.error("[admin] " + what + ":", err.message); res.status(500).json({ message: "Could not " + what }); };
  const opts = r => ({ ...((r && r.options) || {}) });
  const settingsView = r => { const o = opts(r); return { locked: !!o.locked, remoteAccess: o.browserControl !== false, recordingAllowed: !o.recordingDisabled, endedByAdmin: o.endedByAdmin || null, endedReason: o.endedReason || "", blockedUsers: (o.blockedUsers || []).map(String) }; };
  async function saveOptions(code, room, options, extra = {}) { await Room.updateOne({ _id: room._id }, { $set: { options, ...extra } }); }

  // Take one participant out of a running meeting, from the server side.
  async function kick(code, pid, message) {
    const room = signalRooms.get(code);
    if (!room || !room.members.has(pid)) return false;
    pushMessage(room, "admin-action", { action: "remove", to: pid, message }, "__server__");     // only that page reads it
    pushMessage(room, "peer-left", { name: (room.names && room.names.get(pid)) || "Participant", reason: "removed by an administrator" }, pid);   // the others see them leave
    room.left.add(pid);
    await access.participantGone(code, pid, "An administrator removed a participant").catch(() => {});
    return true;
  }

  /* ---------------- dashboard ---------------- */
  router.get("/overview", ...guard("users.view"), async (req, res) => {
    try {
      const since = new Date(Date.now() - 86400000);
      const [users, open, rooms, logs] = await Promise.all([User.find({}), Connection.find({ disconnectedAt: null }), Room.countDocuments({}), AuditLog.find({}).sort({ at: -1 }).limit(3000)]);
      const onlineUsers = new Set(open.map(c => String(c.userId)));
      const sorted = logs.slice().sort((a, b) => t(b.at) - t(a.at));
      const security = sorted.filter(l => SECURITY_ACTIONS.includes(l.action));
      const view = l => ({ at: l.at, action: l.action, actorName: l.actorName, actorType: l.actorType, targetType: l.targetType, targetId: l.targetId, ip: l.ip });
      const dirSize = d => { let n = 0; try { for (const f of fs.readdirSync(d)) { const st = fs.statSync(path.join(d, f)); n += st.isFile() ? st.size : 0; } } catch {} return n; };
      const rec = recordings.storage();
      const reportsDir = process.env.REPORTS_DIR || path.join(__dirname, "..", "data", "reports");
      let disk = null;
      try { if (fs.statfsSync) { const s = fs.statfsSync(path.join(__dirname, "..")); disk = { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize }; } } catch {}
      res.json({
        users: { total: users.length, online: onlineUsers.size, suspended: users.filter(u => u.suspended).length, restricted: users.filter(u => u.role === "restricted").length },
        meetings: { active: live.activeMeetings().length, total: rooms, participantsNow: live.activeMeetings().reduce((n, m) => n + m.participants.length, 0) },
        monitoring: monitor.counts(),
        recordings: { active: recordings.counts().recording, waiting: recordings.counts().consent, stored: rec.files },
        health: { backend: "ok", database: ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] || "unknown", databaseOk: mongoose.connection.readyState === 1, uptimeSeconds: Math.round(process.uptime()) },
        storage: { recordingsBytes: rec.bytes, reportsBytes: dirSize(reportsDir), disk },
        security: { last24h: security.filter(l => t(l.at) >= since.getTime()).length, recent: security.slice(0, 8).map(view) },
        adminActivity: sorted.filter(l => l.category === "admin").slice(0, 8).map(view)
      });
    } catch (err) { fail(res, err, "load the overview"); }
  });

  /* ---------------- meetings ---------------- */
  router.get("/meetings", ...guard("meetings.view"), async (req, res) => {
    try {
      const [rooms, meetings, users] = await Promise.all([Room.find({}).sort({ createdAt: -1 }).limit(2000), Meeting.find({}).sort({ startedAt: -1 }).limit(20000), User.find({})]);
      const names = new Map(users.map(u => [String(u._id), u.name || u.email]));
      const byCode = new Map();
      for (const m of meetings) { const k = String(m.roomCode).toUpperCase(); if (!byCode.has(k)) byCode.set(k, []); byCode.get(k).push(m); }
      const now = Date.now();
      const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
      let list = rooms.map(r => {
        const code = String(r.code).toUpperCase();
        const ms = byCode.get(code) || [];
        const people = live.participants(code);
        const first = ms.reduce((a, m) => (!a || t(m.startedAt) < a ? t(m.startedAt) : a), 0);
        const last = ms.reduce((a, m) => Math.max(a, t(m.endedAt) || t(m.lastSeenAt) || t(m.startedAt)), 0);
        const s = settingsView(r);
        const status = people.length ? "active" : s.endedByAdmin ? "ended-by-admin" : ms.length ? "ended" : "not-started";
        return {
          code, name: r.name, owner: names.get(String(r.ownerId)) || "", createdAt: r.createdAt, status,
          participantsNow: people.map(p => p.name), participantCountNow: people.length,
          people: [...new Set(ms.map(m => names.get(String(m.userId)) || "(deleted user)"))],
          sessions: ms.length, firstStartedAt: first ? new Date(first) : null, lastActivityAt: last ? new Date(last) : null,
          durationSeconds: people.length && live.startedAt(code) ? Math.round((now - live.startedAt(code)) / 1000) : (first && last ? Math.max(0, Math.round((last - first) / 1000)) : 0),
          settings: s
        };
      });
      if (q) list = list.filter(m => [m.code, m.name, m.owner, ...m.people].some(v => String(v || "").toLowerCase().includes(q)));
      list.sort((a, b) => (b.status === "active") - (a.status === "active") || t(b.lastActivityAt || b.createdAt) - t(a.lastActivityAt || a.createdAt));
      res.json({ meetings: list, total: rooms.length });
    } catch (err) { fail(res, err, "load the meetings"); }
  });

  router.get("/meetings/:code", ...guard("meetings.view"), async (req, res) => {
    const code = codeOf(req);
    if (!code) return res.status(400).json({ message: "Invalid meeting" });
    try {
      const r = await roomDoc(code);
      if (!r) return res.status(404).json({ message: "Meeting not found" });
      const [ms, users, acc, recs, mons, logs] = await Promise.all([Meeting.find({ roomCode: r.code }), User.find({}), AccessSession.find({ code }), Recording.find({ roomCode: code }), MonitorSession.find({ roomCode: code }), AuditLog.find({ targetId: code }).sort({ at: -1 }).limit(200)]);
      const names = new Map(users.map(u => [String(u._id), { name: u.name || u.email, email: u.email }]));
      const s = settingsView(r);
      res.json({
        meeting: { code, name: r.name, owner: (names.get(String(r.ownerId)) || {}).name || "", createdAt: r.createdAt, status: live.participants(code).length ? "active" : s.endedByAdmin ? "ended-by-admin" : ms.length ? "ended" : "not-started", startedAt: live.startedAt(code) ? new Date(live.startedAt(code)) : null },
        settings: { ...s, blockedUsers: s.blockedUsers.map(id => ({ id, name: (names.get(id) || {}).name || "(deleted user)" })) },
        participants: live.participants(code).map(p => ({ pid: p.pid, userId: p.userId, name: p.name, client: p.client, cam: p.cam, mic: p.mic, screen: p.screen })),
        history: ms.sort((a, b) => t(b.startedAt) - t(a.startedAt)).slice(0, 100).map(m => ({ name: (names.get(String(m.userId)) || {}).name || "(deleted user)", startedAt: m.startedAt, endedAt: m.endedAt, durationSeconds: m.durationSeconds || 0 })),
        accessSessions: acc.sort((a, b) => t(b.createdAt) - t(a.createdAt)).slice(0, 50).map(a => ({ mode: a.mode, state: a.state, requester: a.requesterName || "", owner: a.ownerName || "", createdAt: a.createdAt, endedAt: a.endedAt || null, reason: a.endReason || "" })),
        recordings: recs.map(x => ({ id: String(x._id), status: x.status, startedAt: x.startedAt, durationSeconds: x.durationSeconds || 0, bytes: x.bytes || 0 })),
        monitoring: mons.sort((a, b) => t(b.requestedAt) - t(a.requestedAt)).slice(0, 30).map(m => ({ status: m.status, requestedAt: m.requestedAt, startedAt: m.startedAt, endedAt: m.endedAt, endReason: m.endReason, participants: (m.participants || []).map(p => ({ name: p.name, consent: p.consent })) })),
        activity: logs.sort((a, b) => t(b.at) - t(a.at)).slice(0, 100).map(l => ({ at: l.at, action: l.action, actorName: l.actorName, actorType: l.actorType, details: l.details || {} }))
      });
    } catch (err) { fail(res, err, "load this meeting"); }
  });

  router.post("/meetings/:code/end", ...guard("meetings.manage"), async (req, res) => {
    const code = codeOf(req);
    const r = code ? await roomDoc(code).catch(() => null) : null;
    if (!r) return res.status(404).json({ message: "Meeting not found" });
    const reason = String((req.body || {}).reason || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
    const o = opts(r);
    o.endedByAdmin = new Date(); o.endedReason = reason;
    await saveOptions(code, r, o);
    const room = signalRooms.get(code);
    const pids = room ? [...room.members].filter(pid => isActive(room, pid)) : [];
    if (room) {
      pushMessage(room, "admin-action", { action: "end", message: reason ? "An administrator ended this meeting: " + reason : "An administrator ended this meeting." }, "__server__");
      for (const pid of pids) { room.left.add(pid); await access.participantGone(code, pid, "An administrator ended the meeting").catch(() => {}); }
    }
    console.log(`[admin] meeting ${code} ended by the admin (${pids.length} participant(s))`);
    audit.log({ action: "meeting.ended_by_admin", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { meeting: r.name, participants: pids.length, reason } });
    res.json({ ok: true, removed: pids.length, people: new Set(pids.map(pid => String(room.owners.get(pid)))).size });
  });

  router.post("/meetings/:code/reopen", ...guard("meetings.manage"), async (req, res) => {
    const code = codeOf(req);
    const r = code ? await roomDoc(code).catch(() => null) : null;
    if (!r) return res.status(404).json({ message: "Meeting not found" });
    const o = opts(r);
    delete o.endedByAdmin; delete o.endedReason;
    await saveOptions(code, r, o);
    audit.log({ action: "meeting.reopened", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { meeting: r.name } });
    res.json({ ok: true });
  });

  router.post("/meetings/:code/remove", ...guard("meetings.manage"), async (req, res) => {
    const code = codeOf(req);
    const b = req.body || {};
    const pid = typeof b.pid === "string" && b.pid.length <= 100 ? b.pid : "";
    const r = code ? await roomDoc(code).catch(() => null) : null;
    if (!r || !pid) return res.status(404).json({ message: "Meeting or participant not found" });
    const room = signalRooms.get(code);
    if (!room || !room.members.has(pid) || !isActive(room, pid)) return res.status(404).json({ message: "That participant is not in this meeting now." });
    const userId = String(room.owners.get(pid) || "");
    const name = (room.names && room.names.get(pid)) || "Participant";
    if (b.block !== false && userId) {
      const o = opts(r);
      o.blockedUsers = [...new Set([...(o.blockedUsers || []).map(String), userId])];
      await saveOptions(code, r, o);
    }
    // every other page of the same account in this meeting goes too
    for (const other of [...room.members]) if (String(room.owners.get(other)) === userId && isActive(room, other)) await kick(code, other, "An administrator removed you from this meeting.");
    audit.log({ action: "meeting.participant_removed", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { meeting: r.name, participant: name, userId, keptOut: b.block !== false } });
    res.json({ ok: true });
  });

  router.post("/meetings/:code/unblock", ...guard("meetings.manage"), async (req, res) => {
    const code = codeOf(req);
    const r = code ? await roomDoc(code).catch(() => null) : null;
    const userId = String((req.body || {}).userId || "");
    if (!r || !ID_RE.test(userId)) return res.status(404).json({ message: "Meeting not found" });
    const o = opts(r);
    o.blockedUsers = (o.blockedUsers || []).map(String).filter(x => x !== userId);
    await saveOptions(code, r, o);
    audit.log({ action: "meeting.participant_allowed_again", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { userId } });
    res.json({ ok: true });
  });

  router.put("/meetings/:code/settings", ...guard("meetings.manage"), async (req, res) => {
    const code = codeOf(req);
    const r = code ? await roomDoc(code).catch(() => null) : null;
    if (!r) return res.status(404).json({ message: "Meeting not found" });
    const b = req.body || {};
    const o = opts(r), before = settingsView(r), extra = {};
    for (const k of ["locked", "remoteAccess", "recordingAllowed"]) if (b[k] !== undefined && typeof b[k] !== "boolean") return res.status(400).json({ message: "Invalid setting " + k });
    if (typeof b.locked === "boolean") o.locked = b.locked;
    if (typeof b.remoteAccess === "boolean") o.browserControl = b.remoteAccess;
    if (typeof b.recordingAllowed === "boolean") o.recordingDisabled = !b.recordingAllowed;
    if (b.name !== undefined) {
      const name = typeof b.name === "string" ? b.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : "";
      if (!name) return res.status(400).json({ message: "The meeting name cannot be empty." });
      extra.name = name;
    }
    await saveOptions(code, r, o, extra);
    if (extra.name) live.forgetName(code);
    const after = settingsView({ options: o });
    audit.log({ action: "meeting.settings_changed", req, actor: audit.adminActor(req), target: { type: "meeting", id: code }, details: { from: { locked: before.locked, remoteAccess: before.remoteAccess, recordingAllowed: before.recordingAllowed }, to: { locked: after.locked, remoteAccess: after.remoteAccess, recordingAllowed: after.recordingAllowed }, ...(extra.name ? { name: extra.name } : {}) } });
    res.json({ ok: true, settings: after });
  });

  /* ---------------- accounts ---------------- */
  async function userOr404(req, res) {
    const id = String(req.params.id || "");
    if (!ID_RE.test(id)) { res.status(400).json({ message: "Invalid user" }); return null; }
    const u = await Promise.resolve(User.findOne({ _id: id })).catch(() => null);
    if (!u) { res.status(404).json({ message: "User not found" }); return null; }
    return u;
  }
  async function revokeAll(userId, by) {
    const list = await UserSession.find({ userId: String(userId) });
    let n = 0;
    for (const s of list) if (userSessions.status(s) === "active") { await userSessions.revoke(String(s._id), by); n++; }
    return n;
  }
  function kickEverywhere(userId, message) {
    let n = 0;
    for (const [code, room] of signalRooms) for (const pid of [...room.members]) if (String(room.owners.get(pid)) === String(userId) && isActive(room, pid)) { kick(code, pid, message); n++; }
    return n;
  }

  router.get("/users/:id/activity", ...guard("users.view"), async (req, res) => {
    const u = await userOr404(req, res); if (!u) return;
    const id = String(u._id);
    try {
      const [sess, logs, ms] = await Promise.all([UserSession.find({ userId: id }), AuditLog.find({ actorId: id }).sort({ at: -1 }).limit(100), Meeting.find({ userId: id })]);
      res.json({
        user: { id, name: u.name, email: u.email, role: u.role || "user", suspended: !!u.suspended, suspendedAt: u.suspendedAt || null, suspendReason: u.suspendReason || "", createdAt: u.createdAt || null },
        sessions: sess.sort((a, b) => t(b.lastSeenAt) - t(a.lastSeenAt)).slice(0, 50).map(s => ({ id: String(s._id), status: userSessions.status(s), createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, ip: s.ip, method: s.method })),
        meetings: ms.sort((a, b) => t(b.startedAt) - t(a.startedAt)).slice(0, 30).map(m => ({ code: m.roomCode, startedAt: m.startedAt, endedAt: m.endedAt, durationSeconds: m.durationSeconds || 0 })),
        activity: logs.sort((a, b) => t(b.at) - t(a.at)).slice(0, 50).map(l => ({ at: l.at, action: l.action, targetId: l.targetId, ip: l.ip }))
      });
    } catch (err) { fail(res, err, "load the account activity"); }
  });

  router.post("/users/:id/suspend", ...guard("users.manage"), async (req, res) => {
    const u = await userOr404(req, res); if (!u) return;
    const id = String(u._id);
    const reason = String((req.body || {}).reason || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
    await User.updateOne({ _id: id }, { $set: { suspended: true, suspendedAt: new Date(), suspendReason: reason } });
    platform.setSuspended(id, true);                                      // every token of this account is refused now
    const sessions = await revokeAll(id, (req.admin && req.admin.username) || "admin");
    const meetings = kickEverywhere(id, "Your account was suspended by an administrator.");
    audit.log({ action: "user.suspend", req, actor: audit.adminActor(req), target: { type: "user", id }, details: { email: u.email, reason, sessionsEnded: sessions, removedFromMeetings: meetings } });
    res.json({ ok: true, sessionsEnded: sessions, removedFromMeetings: meetings });
  });

  router.post("/users/:id/reactivate", ...guard("users.manage"), async (req, res) => {
    const u = await userOr404(req, res); if (!u) return;
    const id = String(u._id);
    await User.updateOne({ _id: id }, { $set: { suspended: false, suspendedAt: null, suspendReason: "" } });
    platform.setSuspended(id, false);
    audit.log({ action: "user.reactivate", req, actor: audit.adminActor(req), target: { type: "user", id }, details: { email: u.email } });
    res.json({ ok: true });
  });

  router.put("/users/:id/role", ...guard("users.roles"), async (req, res) => {
    const u = await userOr404(req, res); if (!u) return;
    const role = String((req.body || {}).role || "");
    if (!platform.USER_ROLES.includes(role)) return res.status(400).json({ message: "Unknown role" });
    const id = String(u._id), before = u.role || "user";
    await User.updateOne({ _id: id }, { $set: { role } });
    platform.setRole(id, role);
    audit.log({ action: "user.role_changed", req, actor: audit.adminActor(req), target: { type: "user", id }, details: { email: u.email, from: before, to: role } });
    res.json({ ok: true, role });
  });

  router.post("/users/:id/revoke-sessions", ...guard("sessions.revoke"), async (req, res) => {
    const u = await userOr404(req, res); if (!u) return;
    const n = await revokeAll(String(u._id), (req.admin && req.admin.username) || "admin");
    audit.log({ action: "user.sessions_revoked", req, actor: audit.adminActor(req), target: { type: "user", id: String(u._id) }, details: { email: u.email, sessions: n } });
    res.json({ ok: true, revoked: n });
  });

  return { router };
};
