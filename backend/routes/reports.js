/*
 * Activity Reports (2.2.1): one PDF per Chrome Access / Desktop Access session, for BOTH participants.
 *
 *   During the session the owner's meeting page (the computer being controlled) uploads what reaches it:
 *     POST /api/reports/:sid/events   JSON { events: [...], tz }        pages, tabs, clicks, typed text, keys ...
 *     POST /api/reports/:sid/shot     image/jpeg (?t=&reason=&where=)   screenshots of the shared tab / screen
 *   When the session ends (revoked, ended, expired, disconnected) the server builds the PDF and sends
 *   "report-ready" to both participants' meeting pages. Late uploads (the last screenshot) rebuild it once more.
 *
 *   GET /api/reports?code=CODE                 the reports of a meeting the caller took part in
 *   GET /api/reports/:id/pdf?t=TICKET[&dl=1]   the PDF (view in the browser, or download)
 *   GET /api/reports/:id/thumb?t=TICKET        the first screenshot (small preview on the meeting page)
 *
 * Only the two people of the session can read its report: page calls use the login (Bearer), links use a ticket
 * (signed, for one report and one account, 12 hours) because a link opened in a new tab carries no login header.
 */
require("../lib/config");
const express = require("express");
const fs = require("fs");
const path = require("path");
const jwt = require("jsonwebtoken");
const AccessSession = require("../models/accessSession");
const ActivityReport = require("../models/activityReport");
const Room = require("../models/room");
const User = require("../models/user");
const { buildReportPdf } = require("../lib/report-pdf");

const DIR = process.env.REPORTS_DIR || path.join(__dirname, "..", "data", "reports");
const BUILD_DELAY_MS = Number(process.env.REPORT_BUILD_DELAY_MS) || 3500;   // the page's last upload arrives first
const LATE_MS = 3 * 60 * 1000;            // uploads accepted this long after the end (then the report is final)
const MAX_EVENTS = 25000, MAX_SHOTS = 150, MAX_SHOT_BYTES = 1.5 * 1024 * 1024;
const KINDS = new Set(["start", "page", "tabopen", "tabclose", "tabswitch", "nav", "click", "type", "paste", "key", "scroll", "pause", "resume", "shot", "end"]);
const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B-\u001F]/g, "").slice(0, n);
const okId = id => /^[A-Za-z0-9_-]{8,64}$/.test(String(id || ""));
const dirOf = id => path.join(DIR, id);

function userOf(req) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return null;
  return require("../lib/user-sessions").userIdFromToken(token);
}
const ticketFor = (id, userId) => jwt.sign({ rid: id, uid: String(userId), typ: "report" }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "12h" });
function ticketUser(t, id) {
  try { const p = jwt.verify(String(t || ""), process.env.JWT_SECRET, { algorithms: ["HS256"] }); return p.typ === "report" && p.rid === id ? String(p.uid) : null; } catch { return null; }
}
const isParty = (r, userId) => !!r && !!userId && (String(r.ownerUserId) === String(userId) || String(r.requesterUserId) === String(userId));

function fileName(r) {
  const d = new Date(r.startedAt || r.createdAt || Date.now()), p = n => String(n).padStart(2, "0");
  return `CloudDesk-Activity-Report-${r.code}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.pdf`;
}
// What a page sees about a report (with links for this account).
function publicView(r, userId) {
  const t = ticketFor(r._id, userId), base = `/api/reports/${encodeURIComponent(r._id)}`;
  return {
    id: r._id, code: r.code, meetingName: r.meetingName || "Meeting", mode: r.mode || "chrome",
    ownerName: r.ownerName, requesterName: r.requesterName,
    role: String(r.ownerUserId) === String(userId) ? "owner" : "requester",
    startedAt: r.startedAt, endedAt: r.endedAt, status: r.status, pages: r.pages || 0, bytes: r.bytes || 0, counts: r.counts || {},
    version: r.version || 0, fileName: fileName(r),
    viewUrl: `${base}/pdf?t=${t}`, downloadUrl: `${base}/pdf?t=${t}&dl=1`, thumbUrl: r.hasThumb ? `${base}/thumb?t=${t}` : ""
  };
}
// The ready reports of one account in one meeting (optionally between two times): used by the dashboard.
async function reportsFor(userId, code, from, to) {
  const list = await ActivityReport.find({ code, $or: [{ ownerUserId: String(userId) }, { requesterUserId: String(userId) }] }).lean();
  return list
    .filter(r => r.status === "ready" && isParty(r, userId))
    .filter(r => { const t = new Date(r.startedAt || r.createdAt).getTime(); return (!from || t >= from) && (!to || t <= to); })
    .sort((a, b) => new Date(a.startedAt || a.createdAt) - new Date(b.startedAt || b.createdAt))
    .map(r => publicView(r, userId));
}

function createReportsRouter({ pushServerMessage }) {
  const router = express.Router();
  const timers = new Map();          // id -> build timer
  const counts = new Map();          // id -> { events, shots }   (upload limits)
  try { fs.mkdirSync(DIR, { recursive: true }); } catch {}

  // ---------------------------------------------------------------- uploads from the owner's page
  async function ownerSession(req, res) {
    const userId = userOf(req);
    if (!userId) { res.status(401).json({ message: "Login required" }); return null; }
    const sid = clip(req.params.sid, 64);
    if (!okId(sid)) { res.status(400).json({ message: "Invalid session" }); return null; }
    const s = await AccessSession.findOne({ _id: sid }).lean();
    if (!s || String(s.ownerUserId) !== userId) { res.status(403).json({ message: "Only the computer that is shared records its report" }); return null; }
    const open = s.state === "approved" || s.state === "active";
    if (!open && !(s.endedAt && Date.now() - new Date(s.endedAt).getTime() < LATE_MS)) { res.status(409).json({ message: "This session has ended" }); return null; }
    return s;
  }
  const usage = id => { let c = counts.get(id); if (!c) { c = { events: 0, shots: 0, n: 0 }; counts.set(id, c); try { c.n = c.shots = fs.readdirSync(path.join(dirOf(id), "shots")).length; } catch {} } return c; };
  const afterUpload = s => { if (s.state !== "approved" && s.state !== "active") schedule(s._id, 2500); };   // a late upload: rebuild

  function cleanEvent(e) {
    if (!e || typeof e !== "object" || !KINDS.has(e.k)) return null;
    const t = Number(e.t);
    if (!Number.isFinite(t)) return null;
    const o = { t: Math.round(t), k: e.k };
    for (const [key, max] of [["url", 600], ["title", 200], ["where", 200], ["text", 2000], ["q", 600], ["op", 20], ["combo", 60], ["reason", 200], ["button", 10], ["dir", 8]]) if (e[key] != null && e[key] !== "") o[key] = clip(e[key], max);
    for (const key of ["x", "y"]) if (Number.isFinite(Number(e[key]))) o[key] = Math.min(1, Math.max(0, Number(e[key])));
    for (const key of ["n", "tabId"]) if (Number.isFinite(Number(e[key]))) o[key] = Math.round(Number(e[key]));
    if (e.enter) o.enter = true;
    if (e.dbl) o.dbl = true;
    return o;
  }

  router.post("/:sid/events", async (req, res) => {
    const s = await ownerSession(req, res);
    if (!s) return;
    const list = Array.isArray(req.body && req.body.events) ? req.body.events.slice(0, 500) : [];
    const c = usage(s._id);
    const clean = list.map(cleanEvent).filter(Boolean).slice(0, Math.max(0, MAX_EVENTS - c.events));
    c.events += clean.length;
    try {
      fs.mkdirSync(dirOf(s._id), { recursive: true });
      const tz = Number(req.body && req.body.tz);
      if (Number.isFinite(tz)) fs.writeFileSync(path.join(dirOf(s._id), "tz"), String(Math.round(tz)));
      if (clean.length) fs.appendFileSync(path.join(dirOf(s._id), "events.jsonl"), clean.map(e => JSON.stringify(e)).join("\n") + "\n");
    } catch (err) { return res.status(500).json({ message: "Could not save the activity" }); }
    afterUpload(s);
    res.json({ ok: true, saved: clean.length });
  });

  router.post("/:sid/shot", express.raw({ type: "image/jpeg", limit: MAX_SHOT_BYTES }), async (req, res) => {
    const s = await ownerSession(req, res);
    if (!s) return;
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100 || buf[0] !== 0xFF || buf[1] !== 0xD8) return res.status(400).json({ message: "A JPEG picture is expected" });
    const c = usage(s._id);
    if (c.shots >= MAX_SHOTS) return res.json({ ok: false, message: "Screenshot limit reached" });
    c.shots++; const n = ++c.n;
    const meta = { n, t: Math.round(Number(req.query.t)) || Date.now(), reason: clip(req.query.reason, 120), where: clip(req.query.where, 200), file: `${String(n).padStart(4, "0")}.jpg` };
    try {
      fs.mkdirSync(path.join(dirOf(s._id), "shots"), { recursive: true });
      fs.writeFileSync(path.join(dirOf(s._id), "shots", meta.file), buf);
      fs.appendFileSync(path.join(dirOf(s._id), "shots.jsonl"), JSON.stringify(meta) + "\n");
    } catch { return res.status(500).json({ message: "Could not save the screenshot" }); }
    afterUpload(s);
    res.json({ ok: true, n });
  });

  // ---------------------------------------------------------------- building the PDF
  const readLines = f => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  function schedule(id, delay = BUILD_DELAY_MS) {
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => { timers.delete(id); build(id).catch(err => console.error("[reports] build:", err.message)); }, delay));
  }
  async function accountEmail(userId) { try { const u = await User.findOne({ _id: userId }).lean(); return u ? String(u.email || "") : ""; } catch { return ""; } }
  async function build(id) {
    const r = await ActivityReport.findOne({ _id: id }).lean();
    const s = await AccessSession.findOne({ _id: id }).lean();
    if (!r || !s) return;
    const events = readLines(path.join(dirOf(id), "events.jsonl"));
    const shotMeta = readLines(path.join(dirOf(id), "shots.jsonl")).sort((a, b) => a.t - b.t);
    const shots = [];
    for (const m of shotMeta) { try { shots.push({ ...m, buf: fs.readFileSync(path.join(dirOf(id), "shots", path.basename(m.file))) }); } catch {} }
    let tz = 0; try { tz = Number(fs.readFileSync(path.join(dirOf(id), "tz"), "utf8")) || 0; } catch {}
    const [ownerEmail, requesterEmail] = await Promise.all([accountEmail(s.ownerUserId), Promise.resolve(s.requesterEmail || accountEmail(s.requesterUserId))]);
    let out;
    try {
      out = buildReportPdf({ meta: { id, code: r.code, meetingName: r.meetingName, mode: r.mode, ownerName: r.ownerName, ownerEmail, requesterName: r.requesterName, requesterEmail: await requesterEmail,
        startedAt: new Date(r.startedAt).getTime(), endedAt: new Date(r.endedAt).getTime(), endedBy: r.endedBy, endReason: r.endReason, tz }, events, shots });
      fs.writeFileSync(path.join(DIR, id + ".pdf"), out.buffer);
      if (shots.length) fs.copyFileSync(path.join(dirOf(id), "shots", path.basename(shots[0].file)), path.join(dirOf(id), "thumb.jpg"));
    } catch (err) {
      await ActivityReport.updateOne({ _id: id }, { $set: { status: "failed" } });
      throw err;
    }
    const set = { status: "ready", pages: out.pages, bytes: out.buffer.length, counts: out.counts, hasThumb: shots.length > 0, readyAt: new Date(), version: (r.version || 0) + 1 };
    await ActivityReport.updateOne({ _id: id }, { $set: set });
    const next = { ...r, ...set };
    console.log(`[reports] ${id.slice(0, 8)} ready: ${out.pages} page(s), ${events.length} event(s), ${shots.length} screenshot(s)`);
    for (const [pid, uid] of [[s.ownerPid, s.ownerUserId], [s.requesterPid, s.requesterUserId]]) {
      pushServerMessage(s.code, "report-ready", { to: pid, report: publicView(next, uid) });
    }
  }

  // Called by the access code when a session that really ran (it was active) ends, in any way.
  async function sessionEnded(s) {
    try {
      if (!s || !s.activatedAt) return;
      let room = null; try { room = await Room.findOne({ code: s.code }).lean(); } catch {}
      const doc = { code: s.code, meetingName: (room && room.name) || "Meeting", mode: s.mode || "chrome", ownerUserId: String(s.ownerUserId), ownerName: s.ownerName || "Owner",
        requesterUserId: String(s.requesterUserId), requesterName: s.requesterName || "Participant", startedAt: s.activatedAt, endedAt: s.endedAt || new Date(), endedBy: s.endedBy || "", endReason: s.endReason || "" };
      const have = await ActivityReport.findOne({ _id: s._id }).lean();
      if (have) await ActivityReport.updateOne({ _id: s._id }, { $set: doc });
      else await ActivityReport.create({ _id: s._id, ...doc, status: "building", createdAt: new Date() });
      schedule(s._id);
    } catch (err) { console.error("[reports] session end:", err.message); }
  }

  // ---------------------------------------------------------------- reading
  router.get("/", async (req, res) => {
    const userId = userOf(req);
    if (!userId) return res.status(401).json({ message: "Login required" });
    const code = clip(req.query.code, 40).toUpperCase();
    if (!code) return res.status(400).json({ message: "Meeting code required" });
    const list = await ActivityReport.find({ code, $or: [{ ownerUserId: userId }, { requesterUserId: userId }] }).lean();
    res.json({ reports: list.filter(r => isParty(r, userId) && r.status !== "failed").sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt)).map(r => publicView(r, userId)) });
  });

  async function readable(req, res) {
    const id = clip(req.params.id, 64);
    if (!okId(id)) { res.status(400).send("Invalid report"); return null; }
    const userId = userOf(req) || ticketUser(req.query.t, id);
    if (!userId) { res.status(401).send("This link has expired. Open the report again from CloudDesk."); return null; }
    const r = await ActivityReport.findOne({ _id: id }).lean();
    if (!r || !isParty(r, userId)) { res.status(404).send("Report not found"); return null; }
    return r;
  }
  router.get("/:id/pdf", async (req, res) => {
    const r = await readable(req, res);
    if (!r) return;
    if (r.status !== "ready") return res.status(409).send("The report is still being prepared. Try again in a few seconds.");
    const file = path.join(DIR, r._id + ".pdf");
    if (!fs.existsSync(file)) return res.status(404).send("The report file is missing on the server.");
    res.removeHeader("Content-Security-Policy");               // Chrome's PDF viewer needs its own page
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; object-src 'self'; frame-ancestors 'self'");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${req.query.dl ? "attachment" : "inline"}; filename="${fileName(r)}"`);
    fs.createReadStream(file).pipe(res);
  });
  router.get("/:id/thumb", async (req, res) => {
    const r = await readable(req, res);
    if (!r) return;
    const file = path.join(dirOf(r._id), "thumb.jpg");
    if (!fs.existsSync(file)) return res.status(404).end();
    res.setHeader("Cache-Control", "private, max-age=600");
    res.setHeader("Content-Type", "image/jpeg");
    fs.createReadStream(file).pipe(res);
  });

  return { router, sessionEnded, build };
}

module.exports = createReportsRouter;
module.exports.reportsFor = reportsFor;
module.exports.publicView = publicView;
