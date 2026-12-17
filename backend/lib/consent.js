/*
 * 2.3.1 Cookie consent - the policy, the categories and the REAL list of what CloudX stores on a device.
 * Nothing here is invented: every item below exists in the code (checked when this was written). CloudX has no
 * analytics and no marketing tools today; those categories exist so that any future tool can only run after consent.
 *
 * The visitor's choice is kept:
 *  - on the device: browser storage "cloudx-consent" (website and desktop app; strictly necessary - it stores the choice)
 *  - for the server: the cookie "cloudx_consent" (HttpOnly, SameSite=Strict, Secure on https, 180 days) - only the
 *    choice, the policy version and the time, never anything about the person
 *  - for a logged-in account: users.consent, so the website and the desktop app of the same account agree
 * policyVersion() changes (COOKIE_POLICY_VERSION in backend/.env) -> everybody is asked again.
 */
const policyVersion = () => process.env.COOKIE_POLICY_VERSION || "2026-12-03";   // change it -> everybody is asked again
const COOKIE = "cloudx_consent";
const MAX_AGE_DAYS = 180;
const OPTIONAL = ["functional", "analytics", "marketing"];

const CATEGORIES = [
  { id: "necessary", name: "Strictly necessary", required: true,
    description: "Keep you signed in, keep the admin session, protect against misuse and make meetings work. Always on: CloudDesk cannot work without them." },
  { id: "functional", name: "Functional", required: false,
    description: "Remember your choices on this device: the email addresses you signed in with (for quick sign-in), and the pointer setting of Desktop Access. Off: these are forgotten when you close CloudDesk." },
  { id: "analytics", name: "Analytics", required: false,
    description: "Anonymous usage and performance statistics. CloudDesk does not use any analytics tool today, so nothing is collected even when this is on. If one is ever added, it only runs when you allowed it here." },
  { id: "marketing", name: "Marketing", required: false,
    description: "Advertising and marketing tracking, including third-party advertising cookies. CloudDesk has no advertising or marketing integrations, so nothing is collected even when this is on." }
];

// What is really stored (name, where, category, purpose, how long, security)
const ITEMS = [
  { name: "cloudx_consent", type: "Cookie (set by the server)", category: "necessary", purpose: "Your cookie choice, the policy version and when you chose. No personal data.", duration: MAX_AGE_DAYS + " days", security: "HttpOnly · SameSite=Strict · Secure on https" },
  { name: "cloudx-consent", type: "Browser storage (localStorage)", category: "necessary", purpose: "The same choice, so the page can apply it before it talks to the server.", duration: "until you change it or clear the browser", security: "this site only" },
  { name: "clouddesk-token", type: "Browser storage (sessionStorage, or localStorage with 'Remember me')", category: "necessary", purpose: "Your sign-in (a signed token sent only in the Authorization header, never as a cookie).", duration: "1 day, or 30 days with 'Remember me'", security: "this site only; revoked by Log out" },
  { name: "clouddesk-user / clouddesk-remember", type: "Browser storage", category: "necessary", purpose: "Your display name and whether 'Remember me' was chosen.", duration: "like the sign-in", security: "this site only" },
  { name: "clouddesk-admin-token", type: "Browser storage (sessionStorage, admin page only)", category: "necessary", purpose: "The admin session.", duration: "2 hours or until Sign out / the tab closes", security: "this tab only" },
  { name: "clouddesk-room-*, clouddesk-flow, clouddesk-conn-id, clouddesk-after-login, clouddesk-takeover, clouddesk-accept-hint", type: "Browser storage (sessionStorage)", category: "necessary", purpose: "The meeting you are in, the sign-up step you are at, your online-status connection, where to return after login, moving a meeting between the app and Chrome.", duration: "until the tab / app closes", security: "this tab only" },
  { name: "settings.json (desktop app)", type: "File in the app's own folder", category: "necessary", purpose: "The CloudDesk server address and the graphics setting of the desktop app.", duration: "until changed", security: "this computer only" },
  { name: "clouddesk-theme, clouddesk-theme-set", type: "Browser storage (localStorage)", category: "necessary", purpose: "The dark / light mode you chose with the theme button (dark when nothing is saved). A display setting you asked for, kept whatever your cookie choice: only the word \"dark\" or \"light\" (and \"1\" in clouddesk-theme-set, meaning you chose it with the button), never sent to the server, no tracking.", duration: "until you change it or clear the browser", security: "this site only" },
  { name: "clouddesk-recent-emails", type: "Browser storage (localStorage)", category: "functional", purpose: "Email addresses you signed in with on this device, offered on the login form.", duration: "until changed", security: "this site only; never sent to the server" },
  { name: "clouddesk-rd-pointer", type: "Browser storage (localStorage)", category: "functional", purpose: "Desktop Access: show your own pointer or the shared one.", duration: "until changed", security: "this site only" }
];

const bool = v => v === true;
function normalize(input, source) {
  const r = { version: policyVersion(), necessary: true, at: new Date().toISOString(), source: source === "desktop" ? "desktop" : "web" };
  for (const k of OPTIONAL) r[k] = bool(input && input[k]);
  return r;
}
// cookie value: v=<version>&f=1&a=0&m=0&t=<epoch ms>&s=web
const toCookie = r => `v=${encodeURIComponent(r.version)}&f=${r.functional ? 1 : 0}&a=${r.analytics ? 1 : 0}&m=${r.marketing ? 1 : 0}&t=${new Date(r.at).getTime()}&s=${r.source === "desktop" ? "desktop" : "web"}`;
function fromCookie(header) {
  const m = String(header || "").split(/;\s*/).find(c => c.startsWith(COOKIE + "="));
  if (!m) return null;
  const q = new URLSearchParams(decodeURIComponent(m.slice(COOKIE.length + 1)));
  const t = Number(q.get("t"));
  if (!q.get("v") || !Number.isFinite(t)) return null;
  return { version: q.get("v"), necessary: true, functional: q.get("f") === "1", analytics: q.get("a") === "1", marketing: q.get("m") === "1", at: new Date(t).toISOString(), source: q.get("s") === "desktop" ? "desktop" : "web" };
}
const current = r => !!r && r.version === policyVersion();
// Server-side check: may something of `category` be used for this request? (only with a current, saved choice)
function allows(req, category) {
  if (category === "necessary") return true;
  const r = fromCookie(req.headers && req.headers.cookie);
  return current(r) && r[category] === true;
}

module.exports = { policyVersion, COOKIE, MAX_AGE_DAYS, OPTIONAL, CATEGORIES, ITEMS, normalize, toCookie, fromCookie, current, allows };
