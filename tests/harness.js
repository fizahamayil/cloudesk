// Runs the REAL backend/server.js. MongoDB is replaced by an in-memory stand-in that supports the simple
// queries these routes use (equality, $or, $lt, $gte, $ne, null). Auth (JWT) is the real code path.
const path = require("path");
const BACKEND = require("path").resolve(__dirname, "..", "backend");
if (!process.env.CLOUDDESK_TEST_NO_SECRET) process.env.JWT_SECRET = "test-secret";   // login-test.js leaves it unset on purpose
process.env.PORT = process.env.PORT || "3100";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/none";
const mongoose = require(path.join(BACKEND, "node_modules/mongoose"));
mongoose.connect = async () => mongoose;
Object.defineProperty(mongoose.connection, "readyState", { get: () => 1, configurable: true });

const Room = require(path.join(BACKEND, "models/room"));
const Meeting = require(path.join(BACKEND, "models/meeting"));
const User = require(path.join(BACKEND, "models/user"));

function matches(doc, q) {
  for (const [k, v] of Object.entries(q)) {
    if (k === "$or") { if (!v.some(sub => matches(doc, sub))) return false; continue; }
    const dv = doc[k];
    if (v && typeof v === "object" && !(v instanceof Date) && Object.keys(v).some(x => x.startsWith("$"))) {
      for (const [op, val] of Object.entries(v)) {
        if (op === "$lt" && !(dv < val)) return false;
        if (op === "$gte" && !(dv >= val)) return false;
        if (op === "$ne" && (dv === val || String(dv) === String(val))) return false;
        if (op === "$gt" && !(dv > val)) return false;
        if (op === "$lte" && !(dv <= val)) return false;
        if (op === "$in" && !val.some(x => x === dv || String(x) === String(dv))) return false;
      }
      continue;
    }
    if (v === null) { if (dv !== null && dv !== undefined) return false; continue; }
    if (dv !== v && String(dv) !== String(v)) return false;
  }
  return true;
}
class Q {
  constructor(fn) { this.fn = fn; }
  sort() { return this; } limit() { return this; } lean() { return this; }
  then(res, rej) { return Promise.resolve().then(() => this.fn()).then(res, rej); }
}
function fakeModel(Model, store) {
  const wrap = d => Object.assign(d, { save: async function () { const i = store.findIndex(x => x._id === this._id); if (i >= 0) store[i] = this; return this; } });
  let seq = 0;
  Model.findOne = q => new Q(() => { const d = store.find(x => matches(x, q)); return d || null; });
  Model.find = q => new Q(() => store.filter(x => matches(x, q)));
  const apply = (d, upd) => { Object.assign(d, upd && upd.$set ? upd.$set : {}); };
  Model.updateOne = async (q, upd) => { const d = store.find(x => matches(x, q)); if (d) apply(d, upd); return { matchedCount: d ? 1 : 0, modifiedCount: d ? 1 : 0 }; };
  Model.updateMany = async (q, upd) => { const ds = store.filter(x => matches(x, q)); ds.forEach(d => apply(d, upd)); return { matchedCount: ds.length, modifiedCount: ds.length }; };
  Model.deleteMany = async q => { let n = 0; for (let i = store.length - 1; i >= 0; i--) if (matches(store[i], q)) { store.splice(i, 1); n++; } return { deletedCount: n }; };
  Model.countDocuments = q => new Q(() => store.filter(x => matches(x, q)).length);
  Model.create = async doc => { const d = wrap({ _id: "id" + (++seq) + "_" + Date.now(), createdAt: new Date(), ...doc }); store.push(d); return d; };
  Model.__store = store;
}
const AccessSession = require(path.join(BACKEND, "models/accessSession"));
const Connection = require(path.join(BACKEND, "models/connection"));   // 2.2.0 online status
const Admin = require(path.join(BACKEND, "models/admin"));             // 2.2.0 admin account
const ActivityReport = require(path.join(BACKEND, "models/activityReport"));   // 2.2.1 activity reports
const roomStore = [], meetingStore = [], userStore = [], accessStore = [], connectionStore = [], adminStore = [], reportStore = [];
fakeModel(Room, roomStore);
fakeModel(Meeting, meetingStore);
fakeModel(User, userStore);
fakeModel(AccessSession, accessStore);
fakeModel(Connection, connectionStore);
fakeModel(Admin, adminStore);
fakeModel(ActivityReport, reportStore);
// 2.3.0 admin monitoring, recordings, sessions, audit log, settings
const AuditLog = require(path.join(BACKEND, "models/auditLog"));
const UserSession = require(path.join(BACKEND, "models/userSession"));
const MonitorSession = require(path.join(BACKEND, "models/monitorSession"));
const Recording = require(path.join(BACKEND, "models/recording"));
const Setting = require(path.join(BACKEND, "models/setting"));
const auditStore = [], userSessionStore = [], monitorStore = [], recordingStore = [], settingStore = [];
fakeModel(AuditLog, auditStore);
fakeModel(UserSession, userSessionStore);
fakeModel(MonitorSession, monitorStore);
fakeModel(Recording, recordingStore);
fakeModel(Setting, settingStore);
// 2.6.0 Premium payments
const Payment = require(path.join(BACKEND, "models/payment"));
const paymentStore = [];
fakeModel(Payment, paymentStore);
process.env.RECORDINGS_DIR = process.env.RECORDINGS_DIR || require("os").tmpdir() + "/clouddesk-test-recordings-" + process.pid;
process.env.REPORTS_DIR = process.env.REPORTS_DIR || require("os").tmpdir() + "/clouddesk-test-reports-" + process.pid;

// The admin pages and APIs need the CloudDesk login of one of the two admin accounts as well (backend/lib/admin.js).
// adminLogin() adds that account (the address comes from the server's own list) and returns its login token.
const ADMIN_USER_ID = "ad0000000000000000000001";
function adminLogin() {
  if (!userStore.some(u => u._id === ADMIN_USER_ID)) userStore.push({ _id: ADMIN_USER_ID, name: "Site Admin", email: require(path.join(BACKEND, "lib/config")).ADMIN_EMAILS[0], password: "x" });
  return require(path.join(BACKEND, "node_modules/jsonwebtoken")).sign({ id: ADMIN_USER_ID }, process.env.JWT_SECRET);
}

require(path.join(BACKEND, "server.js"));
module.exports = { adminLogin, ADMIN_USER_ID, roomStore, meetingStore, userStore, accessStore, connectionStore, adminStore, reportStore, auditStore, userSessionStore, monitorStore, recordingStore, settingStore, paymentStore };
