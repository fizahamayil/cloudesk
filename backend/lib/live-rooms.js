/*
 * 2.3.0 Live view of the meetings that are running right now, for admin monitoring and recordings.
 * Reads the server's own signaling state (server.js: who joined, who is still active, their names and clients) plus
 * the camera / microphone / screen-share state each meeting page reports every 2 seconds (routes/monitor.js).
 * Also notices when a meeting starts (first person active) and ends (nobody active any more) for the system log.
 */
const Room = require("../models/room");
const audit = require("./audit");

let deps = null;                 // { signalRooms, isActive }
const running = new Map();       // code -> { startedAt }
const ended = [];                // recently ended meetings (newest first, at most 30)
const names = new Map();         // code -> meeting name (from the Room document)

function init(d) { deps = d; }
const roomOf = code => (deps ? deps.signalRooms.get(code) : null);

function activePids(code) {
  const r = roomOf(code);
  if (!r) return [];
  return [...r.members].filter(pid => deps.isActive(r, pid));
}
function participant(r, pid) {
  const m = (r.media && r.media.get(pid)) || null;
  const fresh = m && Date.now() - m.at < 8000;
  const label = (r.clients && r.clients.get(pid)) || "";
  // 2.4.0: client type decided by the SERVER from the participant's own requests (lib/client-info detectClient),
  // never by the admin page: "desktop-app" (CloudDesk Windows app) or "browser" (Chrome / Edge / ...).
  const clientType = (m && m.clientType) || (label === "Desktop app" ? "desktop-app" : label ? "browser" : "");
  return {
    pid,
    userId: String(r.owners.get(pid) || ""),
    name: (r.names && r.names.get(pid)) || "Participant",
    client: label || (m && m.clientLabel) || "",
    clientType,
    cam: fresh ? !!m.cam : null, mic: fresh ? !!m.mic : null, screen: fresh ? !!m.screen : null,   // null = not reported yet
    sys: fresh ? (m.sys || "") : ""      // what this page shares as system view: "" | screen | desktop-access | chrome-access
  };
}
function participants(code) {
  const r = roomOf(code);
  return r ? activePids(code).map(pid => participant(r, pid)) : [];
}
// true when `pid` belongs to `userId` and is active in meeting `code`
function isActiveMember(code, pid, userId) {
  const r = roomOf(code);
  return !!r && !!pid && String(r.owners.get(pid) || "") === String(userId) && r.members.has(pid) && deps.isActive(r, pid);
}
function setMedia(code, pid, media) {
  const r = roomOf(code);
  if (!r) return;
  if (!r.media) r.media = new Map();
  r.media.set(pid, { cam: !!media.cam, mic: !!media.mic, screen: !!media.screen, sys: media.sys || "", clientType: media.clientType || "", clientLabel: media.clientLabel || "", at: Date.now() });
}
function nameOf(code) {
  if (!names.has(code)) {
    names.set(code, "");
    Promise.resolve(Room.findOne({ code })).then(doc => { if (doc && doc.name) names.set(code, String(doc.name)); }).catch(() => {});
  }
  return names.get(code) || "";
}
function forgetName(code) { names.delete(code); }
function startedAt(code) { const x = running.get(code); return x ? x.startedAt : null; }

function sweep() {
  if (!deps) return;
  const now = Date.now();
  for (const code of deps.signalRooms.keys()) {
    const n = activePids(code).length;
    if (n > 0 && !running.has(code)) {
      running.set(code, { startedAt: now });
      audit.log({ action: "meeting.started", target: { type: "meeting", id: code }, details: { meeting: nameOf(code), participants: participants(code).map(p => p.name) } });
    }
  }
  for (const [code, info] of running) {
    const ps = participants(code);
    if (ps.length) { info.people = info.people || new Map(); ps.forEach(p => info.people.set(p.pid, p.name)); }
    if (activePids(code).length === 0) {
      running.delete(code);
      const item = { code, name: nameOf(code), startedAt: new Date(info.startedAt), endedAt: new Date(now), durationSeconds: Math.round((now - info.startedAt) / 1000), participants: [...(info.people || new Map()).values()].map(name => ({ name })) };
      ended.unshift(item);
      if (ended.length > 1000) ended.length = 1000;   // 2.4.0: history of ended meetings for the Ended filter (paged)
      audit.log({ action: "meeting.ended", target: { type: "meeting", id: code }, details: { meeting: item.name, durationSeconds: item.durationSeconds } });
    }
  }
}

function activeMeetings() {
  return [...running.keys()].map(code => ({ code, name: nameOf(code), startedAt: new Date(running.get(code).startedAt), participants: participants(code) }))
    .filter(m => m.participants.length > 0);
}
const recentlyEnded = () => ended.slice();

module.exports = { init, activePids, participants, isActiveMember, setMedia, nameOf, forgetName, startedAt, sweep, activeMeetings, recentlyEnded, roomOf };
