const mongoose = require("mongoose");

const meetingSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  roomCode: { type: String, required: true, index: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
  durationSeconds: { type: Number, default: 0 },
  lastSeenAt: { type: Date, default: null, index: true }
}, { timestamps: true });

module.exports = mongoose.model("Meeting", meetingSchema);
