const mongoose = require("mongoose");

/*
 * The CloudDesk admin account (2.2.0). Completely separate from user accounts: it has its own username + password,
 * signs in only on the admin page (/admin), and a user account can never sign in there.
 * There is one admin account; its _id is always "owner", so a second one can never be created.
 * The password is stored only as a scrypt hash ("scrypt$N$r$p$keylen$salt$hash").
 */
const adminSchema = new mongoose.Schema({
  _id: { type: String, default: "owner" },
  username: { type: String, required: true },          // as typed (shown)
  usernameKey: { type: String, required: true },       // lower case (login is not case sensitive)
  name: { type: String, default: "" },
  email: { type: String, default: "" },                // for "Forgot password" codes
  passwordHash: { type: String, required: true },
  sessionVersion: { type: String, required: true },    // changes with the password: ends every admin session
  resetCodeHash: { type: String, default: "" },
  resetExpires: { type: Date, default: null },
  resetTries: { type: Number, default: 0 },
  lastLoginAt: { type: Date, default: null },
  lastLoginIp: { type: String, default: "" },
  role: { type: String, default: "superadmin" }         // 2.3.0 role-based permissions (lib/admin-roles.js); "owner" = same as superadmin
}, { timestamps: true, collection: "admins" });

module.exports = mongoose.models.Admin || mongoose.model("Admin", adminSchema);
