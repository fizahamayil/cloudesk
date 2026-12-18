/*
 * ONLINE / OFFLINE (2.2.0)
 *
 *   POST /api/presence/heartbeat   (Bearer)  { connId?, page, meetingCode, device? }  -> { connId, interval, timeout, client }
 *   POST /api/presence/bye         (Bearer or ?token=, sendBeacon)  { connId, reason }
 *
 * Every open CloudDesk page (website tab or desktop app window) sends a heartbeat every 25 s. Each page is its own
 * connection (see models/connection.js), so the same account open in the app AND in Chrome is two live connections.
 * A connection without a heartbeat for 60 s is closed; a user without any open connection is offline. Closing the
 * page or logging out closes the connection at once (navigator.sendBeacon -> /bye).
 * The client type and IP address come from the request itself (lib/client-info.js); device details (MAC address,
 * computer name, ...) are accepted only from the desktop app and validated first.
 *
 *   PRESENCE_TIMEOUT_MS      no heartbeat for this long = closed (default 60000)
 *   CONNECTION_HISTORY_DAYS  closed connection records are deleted after this many days (default 30)
 */
require("../lib/config");
const express = require("express");
const crypto = require("crypto");
const User = require("../models/user");
const Connection = require("../models/connection");
const { userIdFromRequest } = require("../lib/auth");
const { detectClient, clientIp, validateDevice, cleanText } = require("../lib/client-info");
const geoip = require("../lib/geoip");

const HEARTBEAT_MS = 25000;
const timeoutMs = () => Math.max(1000, Number(process.env.PRESENCE_TIMEOUT_MS) || 60000);
const historyDays = () => { const n = Number(process.env.CONNECTION_HISTORY_DAYS); return n > 0 ? n : 30; };
const CONN_ID = /^[A-Za-z0-9_-]{16,64}$/;
const newId = () => "c" + crypto.randomBytes(15).toString("base64url");

// Pages that already said goodbye. The goodbye of a page closed right after opening can overtake its own first
// heartbeat; that late heartbeat must not put the person online again. pageId is new for every opening of a page.
const closedPages = new Map();              // userId + pageId -> time
const CLOSED_PAGE_MS = 2 * 60 * 1000;
const pageKey = (userId, body) => (typeof body.pageId === "string" && CONN_ID.test(body.pageId) ? userId + ":" + body.pageId : "");
function rememberClosed(key) {
  const now = Date.now();
  for (const [k, t] of closedPages) { if (now - t < CLOSED_PAGE_MS) break; closedPages.delete(k); }   // oldest first
  closedPages.set(key, now);
}

const router = express.Router();
// sendBeacon posts text/plain unless a Blob type is given; accept both
router.use(express.text({ type: ["text/plain", "text/*"], limit: "4kb" }));
const bodyOf = req => {
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  return req.body && typeof req.body === "object" ? req.body : {};
};

const clientKey = c => (c.client === "desktop-app" ? "desktop-app" : String(c.browserName || "browser").toLowerCase());

async function refreshUser(userId) {
  const open = await Connection.find({ userId: String(userId), disconnectedAt: null });
  await User.updateOne({ _id: userId }, { $set: { online: open.length > 0 } });
  return open.length;
}

async function closeConnection(conn, reason) {
  const now = new Date();
  await Connection.updateOne({ _id: conn._id, disconnectedAt: null }, { $set: { disconnectedAt: now, endReason: reason } });
  await User.updateOne({ _id: conn.userId }, { $set: { lastSeenAt: now } });
  return refreshUser(conn.userId);
}

// Fill in the place for this connection (and the user's last place) without delaying the heartbeat:
// device location (precise) when the person allowed it, else the IP address (approximate). A connection from the
// server's own network gets the server's public IP address and its place.
const { isLocalIp } = require("../lib/client-info");
function locateLater(connId, userId, ip, geo) {
  return (async () => {
    let set = null, userIp = null;
    if (geo) {
      const loc = await geoip.reverse(geo.lat, geo.lon);
      if (loc) set = { ...loc, locSource: "gps", locAccuracy: geo.acc || 0 };
    }
    let pub = ip;
    if (isLocalIp(ip)) {
      const self = await geoip.selfLocate();
      if (self) { pub = self.ip; userIp = self.ip; }
      const base = { ip: self ? self.ip : ip, sameNetworkAsServer: true };
      if (!set) set = self ? { city: self.city, region: self.region, country: self.country, locSource: "ip", locAccuracy: 0 } : { city: "", region: "", country: "Local network", locSource: "", locAccuracy: 0 };
      Object.assign(set, base);
    } else if (!set) {
      const loc = await geoip.locate(ip);
      if (loc) set = { ...loc, locSource: "ip", locAccuracy: 0 };
    }
    if (!set) return;
    await Connection.updateOne({ _id: connId }, { $set: set });
    const user = await User.findOne({ _id: userId });
    if (!user) return;
    const u = { lastLocation: { city: set.city || "", region: set.region || "", country: set.country || "", source: set.locSource || "" } };
    if (userIp) u.lastIp = userIp;
    if (user.lastIp === ip || user.lastIp === pub || userIp) await User.updateOne({ _id: userId }, { $set: u });
  })().catch(() => {});
}

// { lat, lon, acc } from the page / app, or null. Coordinates are only used to find the place name.
function geoOf(g) {
  if (!g || typeof g !== "object") return null;
  const lat = Number(g.lat), lon = Number(g.lon), acc = Number(g.acc);
  if (!geoip.okCoord(lat, lon)) return null;
  return { lat, lon, acc: Number.isFinite(acc) && acc > 0 ? Math.min(Math.round(acc), 100000) : 0 };
}

router.post("/heartbeat", async (req, res) => {
  const userId = userIdFromRequest(req);
  if (!userId) return res.status(401).json({ message: "Login required", code: "SESSION_EXPIRED" });
  try {
    const user = await User.findOne({ _id: userId });
    if (!user) return res.status(401).json({ message: "This account no longer exists.", code: "SESSION_EXPIRED" });
    const body = bodyOf(req);
    const pageK = pageKey(userId, body);
    if (pageK && closedPages.has(pageK)) return res.json({ connId: "", interval: HEARTBEAT_MS, timeout: timeoutMs(), closed: true });
    const who = detectClient(req);
    const ip = clientIp(req);
    // Device details: only from the desktop app. The page sends them, and the app itself also adds them as the
    // X-CloudDesk-Device header (so they arrive even when the page could not ask for them). Browsers cannot send them.
    let rawDevice = body.device;
    if (who.client === "desktop-app" && (!rawDevice || typeof rawDevice !== "object") && req.get("x-clouddesk-device")) {
      try { rawDevice = JSON.parse(Buffer.from(String(req.get("x-clouddesk-device")).slice(0, 8000), "base64").toString("utf8")); } catch { rawDevice = null; }
    }
    if (who.client === "desktop-app") body.device = rawDevice;
    const device = who.client === "desktop-app" ? validateDevice(rawDevice) : null;
    const geo = geoOf(body.geo) || (who.client === "desktop-app" && body.device ? geoOf(body.device.geo) : null);
    const now = new Date();
    const fields = {
      page: cleanText(body.page, 60).replace(/[^A-Za-z0-9_.\-/]/g, ""),
      meetingCode: cleanText(body.meetingCode, 12).toUpperCase().replace(/[^A-Z0-9]/g, ""),
      lastSeenAt: now, reportedIp: ip, client: who.client, browserName: who.browserName,
      userAgent: cleanText(req.headers["user-agent"], 300)
    };
    if (device) Object.assign(fields, device);

    let conn = null, freshId = "";
    const asked = typeof body.connId === "string" && CONN_ID.test(body.connId) ? body.connId : "";
    if (asked) {
      const found = await Connection.findOne({ _id: asked });
      if (!found) freshId = asked;                           // the page's own new id; an id in use or closed is never reused
      // the same tab / app window after a reload or another page: continue its connection (closed less than 30 s ago)
      const resumable = found && found.disconnectedAt && found.endReason === "closed" && Date.now() - new Date(found.disconnectedAt).getTime() < 30000;
      if (found && String(found.userId) === String(userId) && (!found.disconnectedAt || resumable)) {
        conn = found;
        if (resumable) { fields.disconnectedAt = null; fields.endReason = ""; conn.disconnectedAt = null; }
      }
    }
    let relocate = true;
    if (conn) {
      const sameIp = (conn.reportedIp || conn.ip) === ip;
      relocate = !sameIp || !(conn.country || conn.city) || (!!geo && conn.locSource !== "gps");
      if (!sameIp || !conn.sameNetworkAsServer) fields.ip = ip;            // keep the server's public IP for its own network
      await Connection.updateOne({ _id: conn._id }, { $set: fields });
    } else {
      conn = await Connection.create({ _id: freshId || newId(), userId: String(userId), connectedAt: now, disconnectedAt: null, ip, ...fields });
    }

    const userSet = { online: true, lastSeenAt: now, lastClient: clientKey(who) };
    if (!isLocalIp(ip) || !user.lastIp) userSet.lastIp = ip;
    if (device) { userSet.lastMac = device.mac || ""; userSet.lastComputerName = device.computerName || ""; }
    if (userSet.lastIp && user.lastIp !== ip) userSet.lastLocation = { city: "", region: "", country: "", source: "" };
    await User.updateOne({ _id: userId }, { $set: userSet });
    if (pageK && closedPages.has(pageK)) await closeConnection(conn, "closed");   // the goodbye arrived while this was being saved
    if (relocate) locateLater(conn._id, userId, ip, geo);

    res.json({ connId: conn._id, interval: HEARTBEAT_MS, timeout: timeoutMs(), client: who.client, browserName: who.browserName });
  } catch (err) {
    console.error("[presence] heartbeat:", err.message);
    res.status(500).json({ message: "Could not save the online status" });
  }
});

router.post("/bye", async (req, res) => {
  const userId = userIdFromRequest(req);
  if (!userId) return res.status(401).json({ message: "Login required" });
  try {
    const body = bodyOf(req);
    const reason = body.reason === "logout" ? "logout" : "closed";
    const pageK = pageKey(userId, body);
    if (pageK) rememberClosed(pageK);
    const id = typeof body.connId === "string" && CONN_ID.test(body.connId) ? body.connId : "";
    // only the user's own connection can be closed; other open pages (another tab, the app) stay online
    let left = null;
    if (id) {
      const conn = await Connection.findOne({ _id: id });
      if (conn && String(conn.userId) === String(userId) && !conn.disconnectedAt) left = await closeConnection(conn, reason);
    }
    if (left === null) left = await refreshUser(userId);
    res.json({ ok: true, online: left > 0 });
  } catch (err) {
    console.error("[presence] bye:", err.message);
    res.status(500).json({ message: "Could not save the online status" });
  }
});

// Connections that stopped sending heartbeats are closed; users without an open connection become offline.
async function sweep() {
  const limit = new Date(Date.now() - timeoutMs());
  const stale = await Connection.find({ disconnectedAt: null, lastSeenAt: { $lt: limit } });
  const users = new Set();
  for (const c of stale) {
    await Connection.updateOne({ _id: c._id, disconnectedAt: null }, { $set: { disconnectedAt: new Date(new Date(c.lastSeenAt).getTime() + HEARTBEAT_MS), endReason: "timeout" } });
    users.add(String(c.userId));
  }
  for (const u of users) await refreshUser(u);
  return stale.length;
}

// Old closed connection records are removed after CONNECTION_HISTORY_DAYS.
async function cleanupHistory() {
  const cutoff = new Date(Date.now() - historyDays() * 24 * 60 * 60 * 1000);
  const r = await Connection.deleteMany({ disconnectedAt: { $ne: null, $lt: cutoff } });   // open connections are never deleted
  return (r && r.deletedCount) || 0;
}

// After a server restart nobody's page is known to be open until it sends its next heartbeat (within 25 s).
async function resetOnStart() {
  const open = await Connection.find({ disconnectedAt: null });
  for (const c of open) await Connection.updateOne({ _id: c._id }, { $set: { disconnectedAt: new Date(), endReason: "server-restart" } });
  await User.updateMany({ online: true }, { $set: { online: false } });
}

// What the meeting page may know about a participant's client (never IP or MAC): from the signaling request itself.
function publicClient(req) {
  const who = detectClient(req);
  return { client: who.client, browserName: who.browserName, label: who.label };
}

module.exports = { router, sweep, cleanupHistory, resetOnStart, refreshUser, publicClient, HEARTBEAT_MS, timeoutMs };
