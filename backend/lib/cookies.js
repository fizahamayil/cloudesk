/*
 * Application cookies. CloudX keeps logins in browser storage (a token sent in the Authorization header), never in
 * cookies. Since 2.3.1 the server sets exactly ONE cookie: "cloudx_consent" (the visitor's cookie choice, strictly
 * necessary, no personal data). Any cookie must be declared in COOKIES and set with setAppCookie(), which:
 *  - always applies HttpOnly, Secure (on https), SameSite=Strict and an expiry
 *  - refuses an OPTIONAL cookie (functional / analytics / marketing) unless the visitor's saved consent allows that
 *    category (checked on the server from the consent cookie - not only in the page)
 * The admin page lists the declared cookies and their settings - never a cookie value.
 */
const consent = require("./consent");
const COOKIES = [
  { name: consent.COOKIE, category: "necessary", purpose: "Your cookie choice, the policy version and when you chose (no personal data)", maxAgeDays: consent.MAX_AGE_DAYS }
];

function setAppCookie(req, res, name, value) {
  const def = COOKIES.find(c => c.name === name);
  if (!def) throw new Error("Undeclared cookie: " + name);
  const category = def.category || "necessary";
  if (category !== "necessary" && !consent.allows(req, category)) return false;      // no consent -> not set
  res.cookie(name, value, { httpOnly: true, secure: !!req.secure, sameSite: "strict", maxAge: def.maxAgeDays * 86400000, path: "/" });
  return true;
}

const list = () => COOKIES.map(c => ({ name: c.name, category: c.category || "necessary", purpose: c.purpose, httpOnly: true, secure: "on https", sameSite: "Strict", maxAgeDays: c.maxAgeDays }));

const BROWSER_STORAGE = [
  { name: "clouddesk-token", where: "browser storage (this device)", purpose: "user login token; sent only in the Authorization header", visibleToAdmin: false },
  { name: "clouddesk-admin-token", where: "session storage (this tab)", purpose: "admin session; ends after 2 hours or on Sign out", visibleToAdmin: false },
  { name: "cloudx-consent", where: "browser storage", purpose: "the visitor's cookie choice (strictly necessary)", visibleToAdmin: false },
  { name: "clouddesk-theme, clouddesk-theme-set", where: "browser storage", purpose: "the dark / light mode the visitor chose with the theme button (strictly necessary display setting; never sent to the server)", visibleToAdmin: false }
];

module.exports = { COOKIES, setAppCookie, list, BROWSER_STORAGE };
