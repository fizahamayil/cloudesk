#!/usr/bin/env node
/*
 * Forgot the admin username / password and no email code arrives? Run on the SERVER computer, in the backend folder:
 *
 *     npm run reset-admin
 *
 * then start the server again (npm start). The admin account is deleted at start-up, and
 * http://localhost:3000/admin (or "Admin authorities" in the website footer) shows "Create the admin account" again.
 * User accounts, meetings and everything else stay as they are.
 */
const fs = require("fs"), path = require("path");
const data = path.join(__dirname, "..", "data");
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, "reset-admin.flag"), new Date().toISOString() + "\n");
for (const f of ["admin-credentials.json", "admin-credentials.json.migrated"]) {        // the earlier test build's file
  const p = path.join(data, f);
  if (fs.existsSync(p)) fs.renameSync(p, p.replace(/\.json(\.migrated)?$/, ".old.json"));
}
console.log("OK - the admin account will be removed when the server starts.");
console.log("1. If the server is running: stop it (Ctrl+C in its window).");
console.log("2. Start it again:  npm start");
console.log("3. Open http://localhost:3000/admin on THIS computer and create the new admin account.");
