/*
 * Admin access (2.2.0): every admin API call needs a valid admin session (X-Admin-Token header) from the admin
 * account's own sign-in (lib/admin-auth.js). User accounts and user logins never give admin access.
 */
require("./config");
const adminAuth = require("./admin-auth");

const adminTokenOf = req => String(req.get("x-admin-token") || "");

async function requireAdmin(req, res, next) {
  res.set("Cache-Control", "no-store");
  try {
    const admin = await adminAuth.checkSession(adminTokenOf(req));
    if (!admin) return res.status(401).json({ message: "Please sign in as admin.", code: "ADMIN_LOGIN_REQUIRED" });
    req.admin = admin;
    next();
  } catch (err) {
    res.status(500).json({ message: "Could not check the admin session" });
  }
}

module.exports = { requireAdmin, adminTokenOf };
