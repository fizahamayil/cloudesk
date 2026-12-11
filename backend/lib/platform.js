/*
 * 2.3.0 Platform-wide rules set by the Super Admin, checked on every request without a database call:
 *  - suspended accounts: refused by every API (lib/user-sessions.js) and at login
 *  - account roles: "user" (default) or "restricted" (may join meetings, but not create meetings, ask for
 *    Chrome / Desktop Access or record)
 *  - meetings ended by an administrator, locked meetings and people removed from a meeting (Room.options) are
 *    enforced by server.js (joining) and routes/rooms.js
 */
const suspended = new Set();      // user ids
const roles = new Map();          // user id -> role (only non-default roles are kept)
const USER_ROLES = ["user", "restricted"];

async function load() {
  const User = require("../models/user");
  const list = await User.find({});
  suspended.clear(); roles.clear();
  for (const u of list) { if (u.suspended) suspended.add(String(u._id)); if (u.role && u.role !== "user") roles.set(String(u._id), u.role); }
}
const isSuspended = id => suspended.has(String(id));
function setSuspended(id, on) { on ? suspended.add(String(id)) : suspended.delete(String(id)); }
const roleOf = id => roles.get(String(id)) || "user";
function setRole(id, role) { role === "user" ? roles.delete(String(id)) : roles.set(String(id), role); }
const isRestricted = id => roleOf(id) === "restricted";

// Can this user join meeting `roomDoc`? -> "" (yes) or { status, code, message }
function joinRefusal(roomDoc, userId) {
  const o = (roomDoc && roomDoc.options) || {};
  if (o.endedByAdmin) return { status: 410, code: "ENDED_BY_ADMIN", message: "This meeting was ended by an administrator." };
  if (Array.isArray(o.blockedUsers) && o.blockedUsers.map(String).includes(String(userId))) return { status: 403, code: "REMOVED_BY_ADMIN", message: "An administrator removed you from this meeting." };
  if (o.endedByPlan) return { status: 410, code: "PLAN_LIMIT_REACHED", message: `This meeting reached the ${Number(o.endedByPlanMinutes) || 60}-minute limit of CloudDesk Basic and has ended. Start a new meeting, or upgrade to Premium for longer meetings.` };   // 2.6.0
  if (o.locked) return { status: 423, code: "MEETING_LOCKED", message: "An administrator locked this meeting: nobody new can join." };
  return "";
}

module.exports = { load, isSuspended, setSuspended, roleOf, setRole, isRestricted, joinRefusal, USER_ROLES };
