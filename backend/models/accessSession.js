const mongoose = require("mongoose");

/*
 * One access request (Chrome Access or Desktop Access) and, if approved, its control session.
 *
 *   pending -> approved -> active -> revoked | expired | disconnected
 *   pending -> rejected | expired | revoked (cancelled)
 *
 * "owner" is the person whose Chrome window is shared (the one who approves), "requester" the person who asked
 * and who controls after approval. The database is the source of truth: every decision, activation, check and end
 * is a conditional update on this document, so a revoked or ended session can never become valid again.
 * Only a SHA-256 hash of the session token is stored.
 */
const accessSessionSchema = new mongoose.Schema({
  _id: { type: String },
  code: { type: String, required: true, index: true },
  requesterUserId: { type: String, required: true },
  requesterPid: { type: String, required: true },
  requesterName: { type: String, default: "" },
  requesterEmail: { type: String, default: "" },
  ownerUserId: { type: String, required: true },
  ownerPid: { type: String, required: true },
  ownerName: { type: String, default: "" },
  state: { type: String, required: true, index: true },
  scope: { type: String, default: "window" },
  mode: { type: String, default: "chrome" },   // "chrome" (the Chrome extension) or "desktop" (the CloudDesk desktop app)
  tokenHash: { type: String, default: "" },
  createdAt: { type: Date, default: Date.now },
  requestExpiresAt: { type: Date, default: null },
  decidedAt: { type: Date, default: null },
  activatedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
  lastExtensionAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  endedBy: { type: String, default: "" },
  endReason: { type: String, default: "" }
}, { versionKey: false });

module.exports = mongoose.model("AccessSession", accessSessionSchema);
