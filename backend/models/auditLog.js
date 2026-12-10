const mongoose = require("mongoose");

/*
 * 2.3.0 Audit / system log. One line per important event: user login / logout, meeting start / end, admin sign-in,
 * monitoring requests and consent, recording consent / access / downloads, session revocations, retention changes.
 * Never holds passwords, password hashes, tokens or cookie values (lib/audit.js removes such fields before saving).
 *   category "admin"  -> something an administrator did (Audit Logs page)
 *   category "system" -> everything else (System Data & Security > System logs)
 */
const auditLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, index: true },
  category: { type: String, default: "system", index: true },   // "admin" | "system"
  action: { type: String, required: true, index: true },        // e.g. "monitor.request", "user.login"
  actorType: { type: String, default: "system" },               // "admin" | "user" | "system"
  actorId: { type: String, default: "" },
  actorName: { type: String, default: "" },
  targetType: { type: String, default: "" },                    // "meeting" | "recording" | "session" | "user" ...
  targetId: { type: String, default: "" },
  details: { type: Object, default: {} },
  ip: { type: String, default: "" }
}, { collection: "auditlogs" });

module.exports = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);
