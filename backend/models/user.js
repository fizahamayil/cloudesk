
const mongoose = require("mongoose");

// lastLocation: approximate place of lastIp ("Local network" for addresses inside a home / office network).
// source: "gps" (the person allowed the device location) or "ip" (worked out from the IP address, approximate).
const locationSchema = new mongoose.Schema({ city: { type: String, default: "" }, region: { type: String, default: "" }, country: { type: String, default: "" }, source: { type: String, default: "" } }, { _id: false });

const userSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true
    },
    password: {
        type: String,
        required: true
    },
    // 2.2.0 presence (see routes/presence.js). Shown only on the admin page, never to other users.
    online: { type: Boolean, default: false, index: true },
    lastSeenAt: { type: Date, default: null },
    lastClient: { type: String, default: "" },           // "desktop-app" | "chrome" | "edge" | "firefox" | ... (lower case browser name)
    lastIp: { type: String, default: "" },
    lastLocation: { type: locationSchema, default: () => ({}) },
    lastMac: { type: String, default: "" },              // desktop app only
    lastComputerName: { type: String, default: "" },     // desktop app only
    // 2.3.0 Super Admin account management (routes/admin-platform.js)
    role: { type: String, default: "user" },             // "user" | "restricted" (can join meetings only)
    suspended: { type: Boolean, default: false },        // a suspended account cannot log in or use any API
    suspendedAt: { type: Date, default: null },
    suspendReason: { type: String, default: "" },
    // 2.3.1 cookie consent of this account (synced between the website and the desktop app): { version, functional,
    // analytics, marketing, at, source } - choices only, never personal data
    consent: { type: Object, default: null },
    // 2.6.0 subscription (lib/subscription.js). Without these fields (all existing accounts) the account is Basic.
    // Set ONLY by an administrator's approval of a verified payment (routes/subscription.js), never by the user.
    subscriptionStatus: { type: String, default: "" },   // "" (never Premium) | "active" | "expired" | "cancelled"
    premiumSince: { type: Date, default: null },
    premiumUntil: { type: Date, default: null, index: true },
    // 2.6.0: distinct meeting codes this account entered while on Basic (at most BASIC_MEETING_ACCESS)
    meetingAccessCodes: { type: [String], default: undefined }
}, {
    timestamps: true
});

module.exports = mongoose.model("User", userSchema);
