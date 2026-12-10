const mongoose = require("mongoose");

/*
 * The Activity Report of one access session (2.2.1). _id = the access session id (one report per session).
 * What was done is recorded on the owner's computer and uploaded during the session (backend/data/reports/<id>/);
 * when the session ends the server builds the PDF (backend/data/reports/<id>.pdf) and both participants see it.
 */
const activityReportSchema = new mongoose.Schema({
  _id: { type: String },
  code: { type: String, required: true, index: true },
  meetingName: { type: String, default: "" },
  mode: { type: String, default: "chrome" },
  ownerUserId: { type: String, required: true, index: true },
  ownerName: { type: String, default: "" },
  requesterUserId: { type: String, required: true, index: true },
  requesterName: { type: String, default: "" },
  startedAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  endedBy: { type: String, default: "" },
  endReason: { type: String, default: "" },
  status: { type: String, default: "building" },        // "building" | "ready" | "failed"
  pages: { type: Number, default: 0 },
  bytes: { type: Number, default: 0 },
  counts: { type: Object, default: {} },
  hasThumb: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  readyAt: { type: Date, default: null },
  version: { type: Number, default: 0 }
}, { versionKey: false, collection: "activityreports" });

module.exports = mongoose.model("ActivityReport", activityReportSchema);
