/*
 * 2.3.0 Audit / system log (models/auditLog.js).
 *   audit.log({ action, req, actor: { type, id, name }, target: { type, id }, details })
 * Never throws and never blocks the request. Anything that looks like a secret (password, hash, token, cookie,
 * authorization, SDP, reset code ...) is removed from "details" before it is saved, whatever the caller passed.
 */
const AuditLog = require("../models/auditLog");
const { clientIp } = require("./client-info");

const SECRET_KEY = /pass(word)?|hash|token|secret|cookie|authori[sz]ation|credential|sdp|candidate|otp|resetcode|sid$/i;

function clean(v, depth = 0) {
  if (v == null) return v;
  if (depth > 3) return "[…]";
  if (typeof v === "string") return v.length > 300 ? v.slice(0, 300) + "…" : v;
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.slice(0, 20).map(x => clean(x, depth + 1));
  if (typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v).slice(0, 30)) {
      if (SECRET_KEY.test(k)) continue;
      out[k] = clean(val, depth + 1);
    }
    return out;
  }
  return String(v);
}

function log({ action, req = null, actor = {}, target = {}, details = {}, category } = {}) {
  try {
    const actorType = actor.type || "system";
    const doc = {
      at: new Date(),
      category: category || (actorType === "admin" ? "admin" : "system"),
      action: String(action || "event").slice(0, 60),
      actorType,
      actorId: String(actor.id || "").slice(0, 80),
      actorName: String(actor.name || "").slice(0, 120),
      targetType: String(target.type || "").slice(0, 40),
      targetId: String(target.id || "").slice(0, 80),
      details: clean(details) || {},
      ip: req ? String(clientIp(req) || "") : ""
    };
    return Promise.resolve(AuditLog.create(doc)).catch(err => { console.error("[audit] could not save:", err.message); return null; });
  } catch (err) {
    console.error("[audit]", err.message);
    return Promise.resolve(null);
  }
}

// actor object for the signed-in admin of a request
const adminActor = req => ({ type: "admin", id: (req && req.admin && req.admin._id) || "owner", name: (req && req.admin && (req.admin.name || req.admin.username)) || "Admin" });

module.exports = { log, clean, adminActor, SECRET_KEY };
