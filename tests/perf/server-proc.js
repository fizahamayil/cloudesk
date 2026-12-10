// Starts the REAL backend/server.js (in-memory database stand-in, tests/harness.js) with N seeded users and M meetings.
// Used by the performance scripts as a separate process, so its CPU / memory can be measured on its own.
process.env.PORT = process.env.PORT || "3300";
process.env.GEOIP_DISABLED = "1";
delete process.env.ADMIN_USERNAME; delete process.env.ADMIN_PASSWORD;
const path = require("path");
const h = require(path.join(__dirname, "..", "harness.js"));
const bcrypt = require(path.resolve(__dirname, "../../backend/node_modules/bcryptjs"));
const N = Number(process.env.PERF_USERS || 600), M = Number(process.env.PERF_ROOMS || 300);
const hash = bcrypt.hashSync(process.env.PERF_PASSWORD || "Perf#Pass-1234", 10);   // the app's own cost factor (10)
const uid = i => "a" + String(i).padStart(23, "0");
for (let i = 0; i < N; i++) h.userStore.push({ _id: uid(i), name: "Perf User " + i, email: `perf${i}@example.test`, password: hash });
for (let i = 0; i < M; i++) h.roomStore.push({ _id: "room" + i, name: "Perf meeting " + i, code: "PERF" + String(i).padStart(4, "0"), options: { browserControl: false }, ownerId: uid(i * 2), createdAt: new Date() });
// optional past meetings per user (dashboard history), PERF_HISTORY each
const HIST = Number(process.env.PERF_HISTORY || 0);
for (let i = 0; i < N && HIST; i++) for (let k = 0; k < HIST; k++) { const st = new Date(Date.now() - (k + 1) * 86400000); h.meetingStore.push({ _id: "hist" + i + "_" + k, userId: uid(i), roomCode: "PERF" + String(k % Math.max(1, M)).padStart(4, "0"), startedAt: st, endedAt: new Date(st.getTime() + 1800000), durationSeconds: 1800, lastSeenAt: new Date(st.getTime() + 1800000) }); }
global.__perfHarness = h;
// report the stand-in "database" size on request (JSON size of every collection = what MongoDB would store, roughly)
process.on("message", m => {
  if (m === "dbsize") {
    const size = {}; for (const [k, v] of Object.entries(h)) if (Array.isArray(v)) size[k] = { docs: v.length, bytes: Buffer.byteLength(JSON.stringify(v)) };
    process.send({ dbsize: size });
  }
});
setTimeout(() => { if (process.send) process.send({ ready: true }); console.log("PERF SERVER READY"); }, 1500);
