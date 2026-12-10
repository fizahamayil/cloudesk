require("../lib/config");
const express = require("express");
const jwt = require("jsonwebtoken");
const Meeting = require("../models/meeting");
const Room = require("../models/room");
const { validateMeetingClient } = require("../lib/extension");
const { reportsFor } = require("./reports");   // 2.2.1: activity reports (PDF) of the access sessions in a meeting

const router = express.Router();

function getUserId(req) {
  let token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : null;
  if (!token && req.query.token) token = String(req.query.token);
  if (!token) return null;
  return require("../lib/user-sessions").userIdFromToken(token);   // 2.3.0: revoked sessions are refused
}

router.post("/start", async (req, res) => {
  try {
    const userId = getUserId(req);
    const roomCode = String(req.body?.roomCode || "").toUpperCase();
    if (!userId || !roomCode) return res.status(401).json({ message: "Login required" });

    const room = await Room.findOne({ code: roomCode });
    if (!room) return res.status(404).json({ message: "Room not found" });

    // A browser-control meeting may only be started by its creator while the CloudDesk extension is ready.
    if (room.options?.browserControl !== false && room.ownerId && String(room.ownerId) === String(userId)) {
      const check = validateMeetingClient(req.body?.extensionProof);
      if (!check.ok) return res.status(412).json({ message: check.message, code: "EXTENSION_REQUIRED" });
    }

    // If this exact meeting is already active, reuse it instead of ending it.
    // This prevents the current meeting from disappearing when the page/session
    // initializes more than once.
    const sameRoom = await Meeting.findOne({ userId, roomCode, endedAt: null }).sort({ startedAt: -1 });
    if (sameRoom) {
      sameRoom.lastSeenAt = new Date();
      await sameRoom.save();
      return res.status(200).json({ sessionId: sameRoom._id });
    }

    // The same account may be in several meetings at once (for example Meeting A in one tab and Meeting B in
    // another). Starting Meeting B therefore does NOT end Meeting A; each meeting has its own record and heartbeat.
    const now = new Date();
    const meeting = await Meeting.create({ userId, roomCode, startedAt: now, lastSeenAt: now });
    res.status(201).json({ sessionId: meeting._id });
  } catch (err) {
    res.status(500).json({ message: "Could not start meeting session" });
  }
});

router.post("/heartbeat", async (req, res) => {
  try {
    const userId = getUserId(req);
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";   // a string only: never a query object
    if (!userId || !sessionId) return res.status(401).json({ message: "Login required" });
    const meeting = await Meeting.findOne({ _id: sessionId, userId, endedAt: null });
    if (!meeting) return res.status(404).json({ message: "Meeting session not found" });
    meeting.lastSeenAt = new Date();
    await meeting.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: "Could not update meeting session" });
  }
});

router.post("/end", async (req, res) => {
  try {
    const userId = getUserId(req);
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";   // a string only: never a query object
    if (!userId || !sessionId) return res.status(401).json({ message: "Login required" });

    const meeting = await Meeting.findOne({ _id: sessionId, userId, endedAt: null });
    if (!meeting) return res.json({ ok: true });

    const endedAt = new Date();
    const durationSeconds = Math.max(0, Math.round((endedAt - meeting.startedAt) / 1000));
    meeting.endedAt = endedAt;
    meeting.durationSeconds = durationSeconds;
    await meeting.save();

    // Only THIS meeting is ended. Other meetings of the same account keep running (stale ones are closed by the
    // heartbeat timeout below).
    res.json({ ok: true, durationSeconds });
  } catch (err) {
    res.status(500).json({ message: "Could not end meeting session" });
  }
});

async function closeStaleMeetings() {
  const now = new Date();
  const staleBefore = new Date(Date.now() - 30000);
  const stale = await Meeting.find({
    endedAt: null,
    $or: [
      { lastSeenAt: null },
      { lastSeenAt: { $lt: staleBefore } }
    ]
  });
  for (const meeting of stale) {
    meeting.endedAt = now;
    meeting.durationSeconds = Math.max(0, Math.round((now - new Date(meeting.startedAt)) / 1000));
    await meeting.save();
  }
  return stale.length;
}

router.get("/stats", async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: "Login required" });

    // IMPORTANT: every Live session must have a recent heartbeat.
    // Old records with no heartbeat are also closed, so they can never stay Live forever.
    await closeStaleMeetings();

    const meetings = await Meeting.find({ userId }).sort({ startedAt: -1 }).limit(20).lean();
    const all = await Meeting.find({ userId }).lean();
    const totalMeetings = all.length;
    const totalSeconds = all.reduce((sum, m) => {
      if (m.endedAt) return sum + Number(m.durationSeconds || 0);
      return sum + Math.max(0, Math.round((Date.now() - new Date(m.startedAt).getTime()) / 1000));
    }, 0);

    const recent = await Promise.all(meetings.slice(0, 5).map(async m => {
      const room = await Room.findOne({ code: m.roomCode }).lean();
      // the Activity Reports of the access sessions that ran while this account was in this meeting
      const from = new Date(m.startedAt).getTime() - 60000;
      const to = (m.endedAt ? new Date(m.endedAt).getTime() : Date.now()) + 5 * 60000;
      const reports = await reportsFor(userId, m.roomCode, from, to).catch(() => []);
      return {
        name: room?.name || "Meeting",
        code: m.roomCode,
        date: new Date(m.startedAt).toLocaleString(),
        status: m.endedAt ? "ended" : "live",
        reports: reports.map(r => ({ id: r.id, mode: r.mode, startedAt: r.startedAt, endedAt: r.endedAt, ownerName: r.ownerName, requesterName: r.requesterName, pages: r.pages, viewUrl: r.viewUrl, downloadUrl: r.downloadUrl, fileName: r.fileName }))
      };
    }));

    // Only sessions that are still alive after the stale cleanup can appear Live.
    const activeRows = await Meeting.find({
      endedAt: null,
      lastSeenAt: { $gte: new Date(Date.now() - 30000) }
    }).lean();
    const grouped = new Map();
    for (const row of activeRows) {
      if (!grouped.has(row.roomCode)) grouped.set(row.roomCode, new Set());
      grouped.get(row.roomCode).add(String(row.userId));
    }
    const activeSessions = await Promise.all([...grouped.entries()].map(async ([code, users]) => {
      const room = await Room.findOne({ code }).lean();
      return { name: room?.name || "Meeting", code, people: users.size };
    }));

    res.json({ totalMeetings, totalSeconds, activeCount: activeSessions.length, activeSessions, recent });
  } catch (err) {
    res.status(500).json({ message: "Could not load meeting stats" });
  }
});

module.exports = router;
