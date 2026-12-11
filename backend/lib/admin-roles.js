/*
 * 2.3.0 Role-based admin permissions. Every admin API checks the permission it needs ON THE SERVER (requirePerm),
 * never only in the page. The admin account has a role (models/admin.js, default "owner").
 *   superadmin -> everything: the highest platform role. It does not depend on meeting host or participant roles:
 *                 it can end any meeting, remove anyone, change any meeting's settings, suspend accounts, ...
 *                 ("owner" is the older name of the same role.)
 *   monitor    -> users, meetings (view), live monitoring, recordings (view + download)
 *   auditor    -> users, meetings, sessions, logs, system information (read only)
 * There is one admin account today (role "superadmin"); the roles are ready for more accounts.
 * What NO role can do: see passwords / tokens / cookies, switch cameras or microphones on, or watch / record without
 * the participants' consent (routes/monitor.js, routes/recordings.js enforce that for everyone, the superadmin too).
 */
const audit = require("./audit");

const PERMISSIONS = [
  "users.view", "users.delete", "users.manage", "users.roles",
  "meetings.view", "meetings.manage",
  "monitor.view",
  "recordings.view", "recordings.download", "recordings.delete",
  "sessions.view", "sessions.revoke",
  "logs.view", "system.view", "retention.manage",
  "payments.view", "payments.manage", "payments.settings"     // 2.6.0 Premium payments (Super Admin only)
];
const ROLES = {
  superadmin: PERMISSIONS,
  owner: PERMISSIONS,
  monitor: ["users.view", "meetings.view", "monitor.view", "recordings.view", "recordings.download"],
  auditor: ["users.view", "meetings.view", "sessions.view", "logs.view", "system.view"]
};
const ROLE_LABEL = { superadmin: "Super Admin", owner: "Super Admin", monitor: "Monitor", auditor: "Auditor" };

const permissionsOf = admin => (admin ? ROLES[admin.role || "superadmin"] || [] : []);
const roleLabel = admin => ROLE_LABEL[(admin && admin.role) || "superadmin"] || "Admin";
const can = (admin, perm) => permissionsOf(admin).includes(perm);

function requirePerm(perm) {
  return (req, res, next) => {
    if (can(req.admin, perm)) return next();
    audit.log({ action: "admin.denied", req, actor: audit.adminActor(req), details: { permission: perm, path: req.originalUrl.split("?")[0] } });
    res.status(403).json({ message: "Your admin role does not allow this.", code: "ADMIN_FORBIDDEN", permission: perm });
  };
}

module.exports = { PERMISSIONS, ROLES, permissionsOf, can, requirePerm, roleLabel };
