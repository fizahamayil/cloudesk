/*
 * 2.3.0 MEETING RECORDINGS - only with every participant's consent.
 *
 *  1. A participant presses "Record" (POST /api/recordings/:code/request). Pressing it is that person's consent.
 *  2. Every other participant sees "<name> wants to record this meeting" with Allow / Don't allow.
 *  3. Only when ALL allowed, the status becomes "recording": every participant sees a red "Recording" bar, and the page
 *     of the person who asked records the meeting in the browser (both videos + both voices) and uploads it in small
 *     parts (POST /chunk). The server accepts parts ONLY while the status is "recording" and only from that page.
 *  4. Anyone can stop it at any moment ("Stop recording"), which also counts as withdrawing consent. A refusal, a new
 *     person joining (not asked), or the recording person leaving ends it too.
 *
 * Storage: separate from meeting data - collection "recordings" + files in backend/data/recordings (RECORDINGS_DIR),
 * a folder the web server never serves. Admins (permission recordings.view / recordings.download) watch or download
 * a recording only through the admin API with their admin session (no public link exists); every view, download and
 * deletion is audit-logged. Old recordings are deleted by the retention policy (routes/admin-system.js).
 *
 * Participant API (user login + own participant id `me`):
 *   POST /api/recordings/:code/request  { me }
 *   POST /api/recordings/:code/consent  { me, recordingId, allow }
 *   POST /api/recordings/:code/stop     { me, recordingId }
 *   POST /api/recordings/:code/chunk?me=&rid=&seq=   (body: the next part of the WebM file)
 * Admin API, mounted at /api/admin/recordings:
 *   GET    /                    list (search ?q=)
 *   GET    /:id/file            the video (?download=1 -> as a file); admin session header required
 *   DELETE /:id
 */
require("../lib/config");
const express = require("express");
const fs = require("fs");
const path = require("path");
const Recording = require("../models/recording");
const live = require("../lib/live-rooms");
const audit = require("../lib/audit");
const userSessions = require("../lib/user-sessions");
const { requireAdmin } = require("../lib/admin");
const { requirePerm } = require("../lib/admin-roles");

const DIR = () => process.env.RECORDINGS_DIR || path.join(__dirname, "..", "data", "recordings");
const CONSENT_MS = Number(process.env.RECORDING_CONSENT_SECONDS || 120) * 1000;
const MAX_BYTES = (Number(process.env.RECORDING_MAX_MB) || 1024) * 1024 * 1024;
const CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const live_ = new Map();            // recordingId -> live state for consent / recording (doc mirror)

const isOpen = r => r && (r.status === "consent" || r.status === "recording");
const openFor = code => [...live_.values()].find(r => r.roomCode === code && isOpen(r)) || null;
const fileOf = id => path.join(DIR(), id + ".webm");

function persist(r) {
  const { id, saved, ...doc } = r;
  return Promise.resolve(Recording.updateOne({ _id: id }, { $set: doc })).catch(err => console.error("[recordings] save:", err.message));
}

function finish(r, status, reason, actor) {
  if (!isOpen(r)) return;
  const wasRecording = r.status === "recording";
  r.endedAt = new Date();
  if (wasRecording) {
    r.durationSeconds = Math.max(0, Math.round((r.endedAt - new Date(r.startedAt)) / 1000));
    r.status = r.bytes > 0 ? status : "failed";
    if (!r.bytes) reason = (reason ? reason + " - " : "") + "no video was received";
  } else r.status = status;
  r.stopReason = reason || "";
  persist(r);
  console.log(`[recordings] ${r.id} ${r.roomCode} -> ${r.status} (${r.stopReason})`);
  audit.log({ action: wasRecording ? "recording.stopped" : "recording." + r.status, actor: actor || { type: "system" }, target: { type: "recording", id: r.id }, details: { meeting: r.roomCode, reason: r.stopReason, durationSeconds: r.durationSeconds, bytes: r.bytes } });
}

function viewForParticipant(code, pid) {
  const r = openFor(code);
  if (!r) return null;
  const me = r.participants.find(p => p.pid === pid);
  return {
    id: r.id, status: r.status, requestedAt: r.requestedAt, startedAt: r.startedAt,
    requestedBy: { name: r.requestedBy.name, me: r.requestedBy.pid === pid },
    iRecord: r.requestedBy.pid === pid,
    myConsent: me ? me.consent : "not-asked",
    expiresAt: r.status === "consent" ? new Date(new Date(r.requestedAt).getTime() + CONSENT_MS) : null,
    participants: r.participants.map(p => ({ name: p.name, consent: p.consent, me: p.pid === pid }))
  };
}
const liveForAdmin = code => { const r = openFor(code); return r ? { id: r.id, status: r.status, startedAt: r.startedAt } : null; };

function sweep() {
  const now = Date.now();
  for (const r of live_.values()) {
    if (!isOpen(r)) { if (r.endedAt && now - new Date(r.endedAt).getTime() > 30 * 60 * 1000) live_.delete(r.id); continue; }
    if (r.status === "consent" && now - new Date(r.requestedAt).getTime() > CONSENT_MS) { finish(r, "expired", "Not everyone answered in time"); continue; }
    const active = live.activePids(r.roomCode);
    const asked = new Set(r.participants.map(p => p.pid));
    if (!active.includes(r.requestedBy.pid)) { finish(r, "complete", "The recording participant left the meeting"); continue; }
    if (active.some(pid => !asked.has(pid))) { finish(r, r.status === "recording" ? "stopped" : "denied", "A new participant joined (they were not asked)"); continue; }
    if (r.status === "recording" && r.lastChunkAt && now - r.lastChunkAt > 60000) { finish(r, "complete", "The recording page stopped sending video"); continue; }
  }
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

// 2.4.0: recording was removed from CloudDesk (no Record button, no admin page). A new recording can no longer be
// started; old recordings already on the server are left untouched and still follow the retention policy.
const RECORDING_ENABLED = process.env.RECORDING_ENABLED === "1";
participantRouter.post("/:code/request", (req, res, next) => {
  if (RECORDING_ENABLED) return next();
  res.status(410).json({ message: "Recording is not part of CloudDesk any more.", code: "RECORDING_REMOVED" });
});
participantRouter.post("/:code/request", async (req, res) => {
  const m = member(req, res, (req.body || {}).me);
  if (!m) return;
  if (openFor(m.code)) return res.status(409).json({ message: "A recording is already being set up or running in this meeting.", code: "RECORDING_EXISTS" });
  if (require("../lib/platform").isRestricted(m.userId)) return res.status(403).json({ message: "Your account cannot record meetings. Ask the administrator.", code: "ACCOUNT_RESTRICTED" });
  const roomDoc = await Promise.resolve(require("../models/room").findOne({ code: m.code })).catch(() => null);
  if (roomDoc && roomDoc.options && roomDoc.options.recordingDisabled) return res.status(403).json({ message: "An administrator turned recording off for this meeting.", code: "RECORDING_DISABLED" });
  const people = live.participants(m.code);
  const mine = people.find(p => p.pid === m.me) || { name: "Participant" };
  const doc = await Recording.create({
    roomCode: m.code, meetingName: live.nameOf(m.code), status: "consent",
    requestedBy: { userId: m.userId, pid: m.me, name: mine.name },
    participants: people.map(p => ({ pid: p.pid, userId: p.userId, name: p.name, consent: p.pid === m.me ? "granted" : "pending", decidedAt: p.pid === m.me ? new Date() : null })),
    requestedAt: new Date(), createdAt: new Date()
  });
  const r = { id: String(doc._id), roomCode: doc.roomCode, meetingName: doc.meetingName, status: "consent", requestedBy: doc.requestedBy, participants: doc.participants, consentComplete: false,
    requestedAt: doc.requestedAt, startedAt: null, endedAt: null, durationSeconds: 0, stopReason: "", bytes: 0, chunks: 0, mimeType: "video/webm", file: "", createdAt: doc.createdAt };
  live_.set(r.id, r);
  audit.log({ action: "recording.request", req, actor: { type: "user", id: m.userId, name: mine.name }, target: { type: "recording", id: r.id }, details: { meeting: m.code, participants: r.participants.map(p => p.name) } });
  if (r.participants.every(p => p.consent === "granted")) start(r);       // alone in the meeting: only their own consent is needed
  res.status(201).json({ ok: true, recording: viewForParticipant(m.code, m.me) });
});

function start(r) {
  r.status = "recording"; r.consentComplete = true; r.startedAt = new Date(); r.file = r.id + ".webm"; r.lastChunkAt = Date.now();
  fs.mkdirSync(DIR(), { recursive: true });
  fs.writeFileSync(fileOf(r.id), Buffer.alloc(0));
  persist(r);
  console.log(`[recordings] ${r.id} ${r.roomCode} -> recording (everyone allowed it)`);
  audit.log({ action: "recording.started", target: { type: "recording", id: r.id }, details: { meeting: r.roomCode, participants: r.participants.map(p => p.name) } });
}

participantRouter.post("/:code/consent", (req, res) => {
  const b = req.body || {};
  const m = member(req, res, b.me);
  if (!m) return;
  const r = live_.get(String(b.recordingId || ""));
  if (!r || r.roomCode !== m.code || !isOpen(r)) return res.status(409).json({ message: "This recording request is no longer open.", code: "RECORDING_CLOSED" });
  const p = r.participants.find(x => x.pid === m.me);
  if (!p) return res.status(403).json({ message: "You were not asked for this recording." });
  if (b.allow === true) {
    if (r.status === "consent" && p.consent === "pending") {
      p.consent = "granted"; p.decidedAt = new Date();
      audit.log({ action: "recording.consent_granted", req, actor: { type: "user", id: m.userId, name: p.name }, target: { type: "recording", id: r.id } });
      if (r.participants.every(x => x.consent === "granted")) start(r); else persist(r);
    }
  } else {
    const was = r.status;
    p.consent = was === "recording" ? "withdrawn" : "denied"; p.decidedAt = new Date();
    audit.log({ action: was === "recording" ? "recording.consent_withdrawn" : "recording.consent_denied", req, actor: { type: "user", id: m.userId, name: p.name }, target: { type: "recording", id: r.id } });
    finish(r, was === "recording" ? "stopped" : "denied", was === "recording" ? `${p.name} stopped the recording` : `${p.name} did not allow it`);
  }
  res.json({ ok: true, recording: viewForParticipant(m.code, m.me), status: r.status });
});

participantRouter.post("/:code/stop", (req, res) => {
  const b = req.body || {};
  const m = member(req, res, b.me);
  if (!m) return;
  const r = live_.get(String(b.recordingId || ""));
  if (!r || r.roomCode !== m.code || !isOpen(r)) return res.json({ ok: true });
  const p = r.participants.find(x => x.pid === m.me);
  if (!p) return res.status(403).json({ message: "Not your recording." });
  const name = p.name;
  finish(r, r.status === "recording" ? (r.requestedBy.pid === m.me ? "complete" : "stopped") : "denied", r.requestedBy.pid === m.me ? `${name} stopped the recording` : `${name} stopped the recording`, { type: "user", id: m.userId, name });
  res.json({ ok: true, status: r.status });
});

participantRouter.post("/:code/chunk", express.raw({ type: () => true, limit: "16mb" }), (req, res) => {
  const m = member(req, res, String(req.query.me || ""));
  if (!m) return;
  const r = live_.get(String(req.query.rid || ""));
  // parts are accepted only while everyone's consent stands, and only from the page that records
  if (!r || r.roomCode !== m.code || r.status !== "recording") return res.status(409).json({ message: "Recording is not running (stopped or consent withdrawn).", code: "RECORDING_CLOSED", status: r ? r.status : "" });
  if (r.requestedBy.pid !== m.me || r.requestedBy.userId !== m.userId) return res.status(403).json({ message: "Only the recording page can upload." });
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return res.json({ ok: true, bytes: r.bytes });
  if (r.bytes + buf.length > MAX_BYTES) { finish(r, "complete", "The recording reached its size limit"); return res.status(413).json({ message: "Size limit reached", code: "RECORDING_CLOSED" }); }
  const seq = Number(req.query.seq);
  if (Number.isInteger(seq) && seq !== r.chunks) return res.status(409).json({ message: "Parts must arrive in order", expected: r.chunks });
  fs.appendFileSync(fileOf(r.id), buf);
  r.bytes += buf.length; r.chunks += 1; r.lastChunkAt = Date.now();
  if (r.chunks % 5 === 1) persist(r);
  res.json({ ok: true, bytes: r.bytes, chunks: r.chunks });
});

/* ======================= admin API ======================= */
const adminRouter = express.Router();
adminRouter.use(requireAdmin, requirePerm("recordings.view"));
const view = d => ({
  id: String(d._id || d.id), roomCode: d.roomCode, meetingName: d.meetingName || "", status: d.status, consentComplete: !!d.consentComplete,
  requestedBy: (d.requestedBy && d.requestedBy.name) || "", participants: (d.participants || []).map(p => ({ name: p.name, consent: p.consent })),
  requestedAt: d.requestedAt, startedAt: d.startedAt, endedAt: d.endedAt, durationSeconds: d.durationSeconds || 0, bytes: d.bytes || 0,
  stopReason: d.stopReason || "", playable: !!d.consentComplete && (d.bytes || 0) > 0 && !isOpen(d) && fs.existsSync(fileOf(String(d._id || d.id))),
  createdAt: d.createdAt
});

adminRouter.get("/", async (req, res) => {
  try {
    const docs = await Recording.find({}).sort({ createdAt: -1 }).limit(500);
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
    let list = docs.map(d => { const lv = live_.get(String(d._id)); return view(lv ? { ...d.toObject ? d.toObject() : d, ...lv, _id: d._id } : (d.toObject ? d.toObject() : d)); });
    if (q) list = list.filter(x => [x.roomCode, x.meetingName, x.requestedBy, ...x.participants.map(p => p.name)].some(v => String(v || "").toLowerCase().includes(q)));
    list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const totalBytes = list.reduce((n, x) => n + (x.bytes || 0), 0);
    res.json({ recordings: list, totalBytes });
  } catch (err) {
    console.error("[recordings] list:", err.message);
    res.status(500).json({ message: "Could not load the recordings" });
  }
});

adminRouter.get("/:id/file", async (req, res) => {
  const id = String(req.params.id);
  if (!ID_RE.test(id)) return res.status(400).json({ message: "Invalid recording" });
  const download = req.query.download === "1";
  if (download && !require("../lib/admin-roles").can(req.admin, "recordings.download")) {
    audit.log({ action: "recording.download_denied", req, actor: audit.adminActor(req), target: { type: "recording", id } });
    return res.status(403).json({ message: "Your admin role does not allow downloads.", code: "ADMIN_FORBIDDEN" });
  }
  const d = await Promise.resolve(Recording.findOne({ _id: id })).catch(() => null);
  if (!d) return res.status(404).json({ message: "Recording not found" });
  const lv = live_.get(id);
  if (!d.consentComplete || (lv && isOpen(lv)) || isOpen(d)) return res.status(403).json({ message: "This recording is not available (no complete consent, or still running).", code: "RECORDING_NOT_PERMITTED" });
  const file = fileOf(id);
  if (!fs.existsSync(file)) return res.status(404).json({ message: "The recording file is missing." });
  audit.log({ action: download ? "recording.download" : "recording.view", req, actor: audit.adminActor(req), target: { type: "recording", id }, details: { meeting: d.roomCode } });
  res.set("Cache-Control", "no-store");
  res.set("Content-Type", "video/webm");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Disposition", (download ? "attachment" : "inline") + `; filename="CloudDesk-recording-${d.roomCode}-${new Date(d.startedAt || d.createdAt || Date.now()).toISOString().slice(0, 10)}.webm"`);
  fs.createReadStream(file).pipe(res);
});

adminRouter.delete("/:id", requirePerm("recordings.delete"), async (req, res) => {
  const id = String(req.params.id);
  if (!ID_RE.test(id)) return res.status(400).json({ message: "Invalid recording" });
  const lv = live_.get(id);
  if (lv && isOpen(lv)) return res.status(409).json({ message: "Stop the recording in the meeting first." });
  const d = await Promise.resolve(Recording.findOne({ _id: id })).catch(() => null);
  if (!d) return res.status(404).json({ message: "Recording not found" });
  try { fs.unlinkSync(fileOf(id)); } catch {}
  await Recording.deleteMany({ _id: id });
  live_.delete(id);
  audit.log({ action: "recording.delete", req, actor: audit.adminActor(req), target: { type: "recording", id }, details: { meeting: d.roomCode } });
  res.json({ ok: true });
});

// retention: delete recordings (files + records) older than `days`
async function purgeOlderThan(days) {
  const cutoff = new Date(Date.now() - days * 86400000);
  const old = await Recording.find({ createdAt: { $lt: cutoff } });
  let n = 0;
  for (const d of old) {
    const id = String(d._id);
    const lv = live_.get(id);
    if (lv && isOpen(lv)) continue;
    try { fs.unlinkSync(fileOf(id)); } catch {}
    await Recording.deleteMany({ _id: id });
    n++;
  }
  return n;
}
function storage() {
  let files = 0, bytes = 0;
  try { for (const f of fs.readdirSync(DIR())) { if (!/\.webm$/.test(f)) continue; files++; bytes += fs.statSync(path.join(DIR(), f)).size; } } catch {}
  return { dir: "backend/data/recordings" + (process.env.RECORDINGS_DIR ? " (RECORDINGS_DIR)" : ""), files, bytes };
}
const counts = () => ({ recording: [...live_.values()].filter(r => r.status === "recording").length, consent: [...live_.values()].filter(r => r.status === "consent").length });

// after a restart nothing can still be recording: close what was left open
async function closeLeftovers() {
  const open = await Recording.find({ status: { $in: ["consent", "recording"] } });
  for (const d of open) {
    const st = d.status === "recording" && d.bytes > 0 ? "complete" : d.status === "recording" ? "failed" : "expired";
    await Recording.updateOne({ _id: d._id }, { $set: { status: st, endedAt: new Date(), stopReason: "The server restarted" } });
  }
}

module.exports = { participantRouter, adminRouter, sweep, viewForParticipant, liveForAdmin, purgeOlderThan, storage, counts, closeLeftovers, DIR };
