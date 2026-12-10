const mongoose = require("mongoose");

/*
 * 2.3.0 Admin live monitoring of one meeting. Created when an admin asks to view a meeting; every participant of the
 * meeting is asked and must allow it before any video is shown. A refusal or a withdrawal ends it at once.
 * Only video (cameras) is ever shown to the admin, never sound. The video goes directly from each participant's
 * browser to the admin's browser (WebRTC); the server never receives or stores it.
 *   status: "pending" (waiting for consent) -> "active" -> "ended"; or "denied" / "expired"
 */
const monitorSessionSchema = new mongoose.Schema({
  roomCode: { type: String, required: true, index: true },
  meetingName: { type: String, default: "" },
  adminName: { type: String, default: "" },
  status: { type: String, default: "pending", index: true },
  requestedAt: { type: Date, default: Date.now },
  startedAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  endReason: { type: String, default: "" },
  participants: { type: Array, default: [] }          // [{ pid, userId, name, consent: pending|granted|denied|withdrawn, decidedAt }]
}, { collection: "monitorsessions" });

module.exports = mongoose.models.MonitorSession || mongoose.model("MonitorSession", monitorSessionSchema);
