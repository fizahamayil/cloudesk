/*
 * 2.3.0 User login sessions (models/userSession.js).
 * Every login token now carries a random session id ("sid"). Only the SHA-256 of the sid is stored, so the database
 * (and the admin page) never holds anything that could be used to log in. An admin can revoke a session: from then on
 * the token is refused by every CloudDesk API (all of them check it through userIdFromToken below).
 * Tokens issued before 2.3.0 have no sid: they keep working until they expire (30 days at most) but cannot be listed.
 */
require("./config");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const UserSession = require("../models/userSession");
const { clientIp } = require("./client-info");

const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const revoked = new Map();            // sidHash -> token expiry (ms): refused at once, without a database call
const touched = new Map();            // sidHash -> last time lastSeenAt was written (at most once a minute)
const TOUCH_MS = 60 * 1000;

function issue(user, { remember = false, req = null, method = "password" } = {}) {
  const sid = crypto.randomBytes(18).toString("base64url");
  const days = remember ? 30 : 1;
  const token = jwt.sign({ id: user._id, sid }, process.env.JWT_SECRET, { expiresIn: remember ? "30d" : "1d" });
  const now = new Date();
  Promise.resolve(UserSession.create({
    sidHash: sha(sid), userId: String(user._id), method, createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + days * 86400000),
    ip: req ? String(clientIp(req) || "") : "", userAgent: req ? String(req.get("user-agent") || "").slice(0, 300) : ""
  })).catch(err => console.error("[sessions] could not record a login:", err.message));
  return token;
}

// The verified token payload, or null when the token is invalid, expired or its session was revoked.
function verify(token) {
  if (!token) return null;
  let p;
  try { p = jwt.verify(String(token), process.env.JWT_SECRET, { algorithms: ["HS256"] }); } catch { return null; }
  if (!p || p.id == null) return null;
  if (require("./platform").isSuspended(p.id)) return null;            // suspended by the Super Admin
  if (p.sid) {
    const h = sha(p.sid);
    if (revoked.has(h)) return null;
    const last = touched.get(h) || 0;
    if (Date.now() - last > TOUCH_MS) {
      touched.set(h, Date.now());
      Promise.resolve(UserSession.updateOne({ sidHash: h }, { $set: { lastSeenAt: new Date() } })).catch(() => {});
    }
  }
  return p;
}
const userIdFromToken = token => { const p = verify(token); return p ? String(p.id) : null; };
const sidHashOf = token => { try { const p = jwt.decode(String(token || "")); return p && p.sid ? sha(p.sid) : ""; } catch { return ""; } };

async function loadRevoked() {
  const list = await UserSession.find({ revokedAt: { $ne: null } });
  const now = Date.now();
  for (const s of list) { const exp = new Date(s.expiresAt).getTime(); if (exp > now) revoked.set(s.sidHash, exp); }
  return revoked.size;
}

async function revoke(id, by) {
  const s = await UserSession.findOne({ _id: id });
  if (!s) return null;
  const at = new Date();
  await UserSession.updateOne({ _id: id }, { $set: { revokedAt: at, revokedBy: String(by || "admin") } });
  revoked.set(s.sidHash, new Date(s.expiresAt).getTime() || Date.now() + 31 * 86400000);
  return { ...(s.toObject ? s.toObject() : s), revokedAt: at };
}

// The user logged out: the session is closed (and its token refused from now on).
async function endByToken(token) {
  const h = sidHashOf(token);
  if (!h) return false;
  const p = jwt.decode(String(token));
  revoked.set(h, ((p && p.exp) || 0) * 1000 || Date.now() + 31 * 86400000);
  await UserSession.updateOne({ sidHash: h }, { $set: { endedAt: new Date() } });
  return true;
}

const status = (s, now = Date.now()) => s.revokedAt ? "revoked" : s.endedAt ? "logged-out" : new Date(s.expiresAt).getTime() < now ? "expired" : "active";

setInterval(() => { const now = Date.now(); for (const [k, exp] of revoked) if (exp < now) revoked.delete(k); for (const [k, t] of touched) if (now - t > 10 * TOUCH_MS) touched.delete(k); }, 10 * 60 * 1000).unref();

module.exports = { issue, verify, userIdFromToken, sidHashOf, loadRevoked, revoke, endByToken, status, sha };
