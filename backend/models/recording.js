const mongoose = require("mongoose");

/*
 * 2.3.0 Meeting recording. Kept apart from the normal meeting data: its own collection, and the video file in its own
 * folder (backend/data/recordings, or RECORDINGS_DIR) which is never served as a public file. A recording starts only
 * after EVERY participant allowed it, all participants see "Recording" while it runs, and anyone can stop it.
 *   status: "consent" -> "recording" -> "complete" | "stopped"; or "denied" / "expired" / "failed"
 */
const recordingSchema = new mongoose.Schema({
  roomCode: { type: String, required: true, index: true },
  meetingName: { type: String, default: "" },
  status: { type: String, default: "consent", index: true },
  requestedBy: { type: Object, default: {} },          // { userId, pid, name }
  participants: { type: Array, default: [] },          // [{ pid, userId, name, consent, decidedAt }]
  consentComplete: { type: Boolean, default: false },  // everyone allowed it before recording began
  requestedAt: { type: Date, default: Date.now },
  startedAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  durationSeconds: { type: Number, default: 0 },
  stopReason: { type: String, default: "" },
  bytes: { type: Number, default: 0 },
  chunks: { type: Number, default: 0 },
  mimeType: { type: String, default: "video/webm" },
  file: { type: String, default: "" },                 // file name inside the recordings folder
  createdAt: { type: Date, default: Date.now, index: true }
}, { collection: "recordings" });

module.exports = mongoose.models.Recording || mongoose.model("Recording", recordingSchema);
