/*
 * 2.3.1 COOKIE CONSENT API (website + desktop app; both use the same pages)
 *   GET  /api/consent   -> { policyVersion, categories, items, record, accountRecord, needsConsent }
 *        record = the choice saved for this device (cookie), accountRecord = the one saved for the logged-in account
 *   POST /api/consent   { functional, analytics, marketing, source: "web" | "desktop" }
 *        validates on the server, sets the consent cookie, and - when logged in - saves it to the account so the
 *        website and the desktop app of the same account agree. Withdrawing = all false.
 * Never stores passwords, tokens or personal data in the cookie. Every change is in the system log (category only).
 */
const express = require("express");
const consent = require("../lib/consent");
const cookies = require("../lib/cookies");
const User = require("../models/user");
const userSessions = require("../lib/user-sessions");
const audit = require("../lib/audit");

const router = express.Router();
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const userOf = req => { const h = req.headers.authorization || ""; return h.startsWith("Bearer ") ? userSessions.userIdFromToken(h.slice(7)) : null; };
const clean = r => (r ? { version: r.version, necessary: true, functional: !!r.functional, analytics: !!r.analytics, marketing: !!r.marketing, at: r.at, source: r.source || "web" } : null);

router.get("/", async (req, res) => {
  const device = consent.fromCookie(req.headers.cookie);
  let account = null;
  const uid = userOf(req);
  if (uid) { try { const u = await User.findOne({ _id: uid }); account = u && u.consent ? clean(u.consent) : null; } catch {} }
  res.json({
    policyVersion: consent.policyVersion(), categories: consent.CATEGORIES, items: consent.ITEMS,
    record: clean(device), accountRecord: account,
    needsConsent: !consent.current(device) && !consent.current(account)
  });
});

router.post("/", async (req, res) => {
  const b = req.body || {};
  for (const k of consent.OPTIONAL) if (b[k] !== undefined && typeof b[k] !== "boolean") return res.status(400).json({ message: "Invalid choice for " + k });
  const record = consent.normalize(b, b.source);
  cookies.setAppCookie(req, res, consent.COOKIE, consent.toCookie(record));
  const uid = userOf(req);
  if (uid) { try { await User.updateOne({ _id: uid }, { $set: { consent: record } }); } catch {} }
  audit.log({ action: "consent.updated", req, actor: uid ? { type: "user", id: uid } : { type: "visitor" }, details: { functional: record.functional, analytics: record.analytics, marketing: record.marketing, version: record.version, source: record.source } });
  res.json({ ok: true, record, savedToAccount: !!uid });
});

module.exports = router;
