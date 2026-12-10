const mongoose = require("mongoose");

/*
 * One open CloudDesk page (2.2.0): a browser tab or the desktop app window of a logged-in user.
 * Created by the first heartbeat (POST /api/presence/heartbeat), refreshed every 25 s, closed when the page says
 * goodbye (sendBeacon / log out) or after 60 s without a heartbeat. Closed records are deleted automatically after
 * CONNECTION_HISTORY_DAYS (backend/.env, default 30). Visible to admins only.
 */
const connectionSchema = new mongoose.Schema({
  _id: { type: String },                                   // random id, also used by the page as its connection id
  userId: { type: String, required: true, index: true },
  client: { type: String, required: true },                // "desktop-app" | "browser"
  browserName: { type: String, default: "" },              // Chrome, Edge, Firefox, ... (browser only)
  userAgent: { type: String, default: "" },
  ip: { type: String, default: "" },                       // public IP (the server's own one for its own network)
  reportedIp: { type: String, default: "" },               // the address the request really came from
  sameNetworkAsServer: { type: Boolean, default: false },  // came from the server's own network (localhost / LAN)
  city: { type: String, default: "" },
  region: { type: String, default: "" },
  country: { type: String, default: "" },
  locSource: { type: String, default: "" },                // "gps" (device location, allowed by the person) | "ip"
  locAccuracy: { type: Number, default: 0 },               // metres (gps only); coordinates are never stored
  // desktop app only (browsers cannot read these)
  mac: { type: String, default: "" },                      // adapter used for the internet
  otherMacs: { type: [String], default: [] },
  adapter: { type: String, default: "" },
  localIp: { type: String, default: "" },
  computerName: { type: String, default: "" },
  windowsVersion: { type: String, default: "" },
  appVersion: { type: String, default: "" },
  page: { type: String, default: "" },
  meetingCode: { type: String, default: "" },
  connectedAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now, index: true },
  disconnectedAt: { type: Date, default: null, index: true },
  endReason: { type: String, default: "" }                 // "closed" | "logout" | "timeout" | "server-restart"
}, { versionKey: false, collection: "connections" });

module.exports = mongoose.model("Connection", connectionSchema);
