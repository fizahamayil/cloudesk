/*
 * 2.3.0 SYSTEM DATA & SECURITY + AUDIT LOGS (admin session + the permission named on each route).
 *
 *   GET  /api/admin/sessions?status=active|all&q=     user login sessions (never a token: only times, IP, browser)
 *   POST /api/admin/sessions/:id/revoke               the session's token stops working at once
 *   GET  /api/admin/logs?category=admin|system&action=&q=&limit=   audit / system log
 *   GET  /api/admin/system/info                       server, database, meetings, storage
 *   GET  /api/admin/system/cookies                    cookies the app sets (names + settings, never values)
 *   GET  /api/admin/system/retention                  { logsDays, recordingsDays, connectionsDays }
 *   PUT  /api/admin/system/retention                  change it (retention.manage)
 *   POST /api/admin/system/retention/purge            delete what is older than the policy now (retention.manage)
 * Retention also runs by itself every hour.
 */
require("../lib/config");
const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const UserSession = require("../models/userSession");
const AuditLog = require("../models/auditLog");
const Setting = require("../models/setting");
const User = require("../models/user");
const userSessions = require("../lib/user-sessions");
const audit = require("../lib/audit");
const cookies = require("../lib/cookies");
const { requireAdmin } = require("../lib/admin");
const { requirePerm } = require("../lib/admin-roles");
const { browserName, isDesktopAppUA } = require("../lib/client-info");

module.exports = function makeAdminSystem({ live, monitor, recordings }) {
  const router = express.Router();
  // each route checks the admin session AND its own permission (this router shares the /api/admin prefix)
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const DEFAULTS = { logsDays: Number(process.env.LOG_RETENTION_DAYS) || 90, recordingsDays: Number(process.env.RECORDING_RETENTION_DAYS) || 30 };

  /* ---------- user sessions ---------- */
  router.get("/sessions", requireAdmin, requirePerm("sessions.view"), async (req, res) => {
    try {
      const want = req.query.status === "all" ? "all" : "active";
      const [list, users] = await Promise.all([UserSession.find({}).sort({ createdAt: -1 }).limit(2000), User.find({})]);
      const byId = new Map(users.map(u => [String(u._id), u]));
      const now = Date.now();
      const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
      let rows = list.map(s => {
        const u = byId.get(String(s.userId));
        const ua = String(s.userAgent || "");
        return {
          id: String(s._id), userId: String(s.userId), name: u ? u.name : "(deleted user)", email: u ? u.email : "",
          method: s.method, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt,
          ip: s.ip || "", client: isDesktopAppUA(ua) ? "Desktop app" : browserName(ua), status: userSessions.status(s, now),
          revokedAt: s.revokedAt || null, revokedBy: s.revokedBy || "", endedAt: s.endedAt || null
        };
      });
      if (want === "active") rows = rows.filter(r => r.status === "active");
      if (q) rows = rows.filter(r => [r.name, r.email, r.ip, r.client].some(v => String(v || "").toLowerCase().includes(q)));
      rows.sort((a, b) => new Date(b.lastSeenAt || 0) - new Date(a.lastSeenAt || 0));
      res.json({ sessions: rows.slice(0, 500), activeCount: list.filter(s => userSessions.status(s, now) === "active").length });
    } catch (err) { console.error("[admin] sessions:", err.message); res.status(500).json({ message: "Could not load the sessions" }); }
  });

  router.post("/sessions/:id/revoke", requireAdmin, requirePerm("sessions.revoke"), async (req, res) => {
    const id = String(req.params.id);
    if (!ID_RE.test(id)) return res.status(400).json({ message: "Invalid session" });
    try {
      const s = await userSessions.revoke(id, (req.admin && req.admin.username) || "admin");
      if (!s) return res.status(404).json({ message: "Session not found" });
      audit.log({ action: "session.revoke", req, actor: audit.adminActor(req), target: { type: "session", id }, details: { userId: s.userId, ip: s.ip } });
      res.json({ ok: true });
    } catch (err) { console.error("[admin] revoke:", err.message); res.status(500).json({ message: "Could not revoke the session" }); }
  });

  /* ---------- logs ---------- */
  router.get("/logs", requireAdmin, requirePerm("logs.view"), async (req, res) => {
    try {
      const filter = {};
      if (req.query.category === "admin" || req.query.category === "system") filter.category = req.query.category;
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
      let list = await AuditLog.find(filter).sort({ at: -1 }).limit(5000);
      const action = String(req.query.action || "").trim().slice(0, 60);
      const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
      if (action) list = list.filter(l => String(l.action).startsWith(action));
      if (q) list = list.filter(l => [l.action, l.actorName, l.actorId, l.targetId, l.ip, JSON.stringify(l.details || {})].some(v => String(v || "").toLowerCase().includes(q)));
      list.sort((a, b) => new Date(b.at) - new Date(a.at));
      const actions = [...new Set(list.map(l => String(l.action).split(".")[0]))].sort();
      res.json({
        logs: list.slice(0, limit).map(l => ({ id: String(l._id), at: l.at, category: l.category, action: l.action, actorType: l.actorType, actorName: l.actorName, actorId: l.actorId, targetType: l.targetType, targetId: l.targetId, details: l.details || {}, ip: l.ip })),
        total: list.length, groups: actions
      });
    } catch (err) { console.error("[admin] logs:", err.message); res.status(500).json({ message: "Could not load the logs" }); }
  });

  /* ---------- system information ---------- */
  router.get("/system/info", requireAdmin, requirePerm("system.view"), async (req, res) => {
    const states = ["disconnected", "connected", "connecting", "disconnecting"];
    let db = { state: states[mongoose.connection.readyState] || "unknown", ok: mongoose.connection.readyState === 1 };
    try {
      if (mongoose.connection.db && typeof mongoose.connection.db.stats === "function") {
        const st = await mongoose.connection.db.stats();
        db = { ...db, name: st.db, collections: st.collections, objects: st.objects, dataBytes: st.dataSize, storageBytes: st.storageSize };
      }
    } catch {}
    let disk = null;
    try { if (fs.statfsSync) { const s = fs.statfsSync(path.join(__dirname, "..")); disk = { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize }; } } catch {}
    const counts = async M => { try { return await M.countDocuments({}); } catch { return null; } };
    res.json({
      app: { name: "CloudDesk", version: require("../package.json").version, node: process.version, platform: `${os.platform()} ${os.release()}`, uptimeSeconds: Math.round(process.uptime()), startedAt: new Date(Date.now() - process.uptime() * 1000) },
      health: { backend: "ok", database: db, memoryMB: Math.round(process.memoryUsage().rss / 1048576), loadAverage: os.loadavg().map(n => Math.round(n * 100) / 100) },
      meetings: { active: live.activeMeetings().length, participants: live.activeMeetings().reduce((n, m) => n + m.participants.length, 0) },
      monitoring: monitor.counts(),
      recordings: { ...recordings.counts(), storage: recordings.storage() },
      records: { users: await counts(User), sessions: await counts(UserSession), logs: await counts(AuditLog) },
      disk
    });
  });

  router.get("/system/cookies", requireAdmin, requirePerm("system.view"), (req, res) => {
    res.json({ cookies: cookies.list(), browserStorage: cookies.BROWSER_STORAGE, note: "CloudDesk does not use cookies for logins. Cookie and token values are never shown here." });
  });

  /* ---------- retention ---------- */
  async function getRetention() {
    const s = await Promise.resolve(Setting.findOne({ _id: "retention" })).catch(() => null);
    const v = (s && s.value) || {};
    return { logsDays: Number(v.logsDays) || DEFAULTS.logsDays, recordingsDays: Number(v.recordingsDays) || DEFAULTS.recordingsDays, connectionsDays: Number(process.env.CONNECTION_HISTORY_DAYS) || 30, updatedAt: s ? s.updatedAt : null, updatedBy: s ? s.updatedBy : "" };
  }
  async function purge() {
    const r = await getRetention();
    const logs = await AuditLog.deleteMany({ at: { $lt: new Date(Date.now() - r.logsDays * 86400000) } });
    const recs = await recordings.purgeOlderThan(r.recordingsDays);
    const sess = await UserSession.deleteMany({ expiresAt: { $lt: new Date(Date.now() - 7 * 86400000) } });
    return { logs: logs.deletedCount || 0, recordings: recs, sessions: sess.deletedCount || 0 };
  }

  router.get("/system/retention", requireAdmin, requirePerm("system.view"), async (req, res) => res.json(await getRetention()));

  router.put("/system/retention", requireAdmin, requirePerm("retention.manage"), async (req, res) => {
    const b = req.body || {};
    const ok = n => Number.isInteger(n) && n >= 1 && n <= 3650;
    if (!ok(b.logsDays) || !ok(b.recordingsDays)) return res.status(400).json({ message: "Use whole days between 1 and 3650." });
    const before = await getRetention();
    const value = { logsDays: b.logsDays, recordingsDays: b.recordingsDays };
    const by = (req.admin && req.admin.username) || "admin";
    const existing = await Promise.resolve(Setting.findOne({ _id: "retention" })).catch(() => null);
    if (existing) await Setting.updateOne({ _id: "retention" }, { $set: { value, updatedAt: new Date(), updatedBy: by } });
    else await Setting.create({ _id: "retention", value, updatedAt: new Date(), updatedBy: by });
    audit.log({ action: "retention.update", req, actor: audit.adminActor(req), details: { from: { logsDays: before.logsDays, recordingsDays: before.recordingsDays }, to: value } });
    res.json({ ok: true, retention: await getRetention() });
  });

  router.post("/system/retention/purge", requireAdmin, requirePerm("retention.manage"), async (req, res) => {
    try {
      const n = await purge();
      audit.log({ action: "retention.purge", req, actor: audit.adminActor(req), details: n });
      res.json({ ok: true, deleted: n });
    } catch (err) { console.error("[admin] purge:", err.message); res.status(500).json({ message: "Could not delete old data" }); }
  });

  return { router, purge };
};
