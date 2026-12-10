require("./config");
const jwt = require("jsonwebtoken");

// Returns the logged-in user's id from "Authorization: Bearer <token>" (or ?token= for beacons), or null.
function userIdFromRequest(req) {
  let token = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null;
  if (!token && req.query && req.query.token) token = String(req.query.token);
  if (!token) return null;
  return require("./user-sessions").userIdFromToken(token);   // 2.3.0: also refuses revoked / logged-out sessions
}

module.exports = { userIdFromRequest };
