const mongoose = require("mongoose");

/*
 * 2.3.0 One user login (a "session"). The login token carries a random session id; only its SHA-256 is stored here,
 * so this collection can never be used to log in. Admins see when it started, when it was last used, from where,
 * and can revoke it (the token stops working at once on every CloudDesk API).
 */
const userSessionSchema = new mongoose.Schema({
  sidHash: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true },
  method: { type: String, default: "password" },     // "password" | "signup" | "google" | "handoff"
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  ip: { type: String, default: "" },
  userAgent: { type: String, default: "" },
  endedAt: { type: Date, default: null },            // the user logged out
  revokedAt: { type: Date, default: null },          // an admin revoked it
  revokedBy: { type: String, default: "" }
}, { collection: "usersessions" });

module.exports = mongoose.models.UserSession || mongoose.model("UserSession", userSessionSchema);
