# COOKIE CONSENT — implementation (CloudX 2.3.1)

Website **and** Windows desktop app. The desktop app (Electron) shows the server's own web pages, so the same banner,
preferences panel and server checks run in both; the app adds a **Cookie settings…** item to its menu.

## 1. What CloudX really stores (inspected in the code before building anything)
CloudX never signed users in with cookies, and it has **no analytics, advertising or marketing tools**. Before this
change the server set **no cookies at all**. Nothing fake was added to the settings panel: the list below is exactly
what the code stores, and it is served by the server (`backend/lib/consent.js`) to the panel and the Cookie Policy page.

| Name | Type | Category | Purpose | Duration | Security |
|---|---|---|---|---|---|
| `cloudx_consent` (NEW, the only cookie) | Cookie set by the server | Strictly necessary | The cookie choice, policy version, time, web/desktop. No personal data | 180 days | HttpOnly · SameSite=Strict · Secure on https |
| `cloudx-consent` (NEW) | localStorage | Strictly necessary | Same choice, so the page can apply it before talking to the server | until changed / browser cleared | this site only |
| `clouddesk-token` | sessionStorage, or localStorage with "Remember me" | Strictly necessary | Sign-in token, sent only in the `Authorization` header (never a cookie) | 1 day / 30 days | revoked at Log out |
| `clouddesk-user`, `clouddesk-remember` | browser storage | Strictly necessary | Display name, "Remember me" | like the sign-in | this site only |
| `clouddesk-admin-token` | sessionStorage (admin page) | Strictly necessary | Admin session | 2 h / tab closed | this tab only |
| `clouddesk-room-*`, `clouddesk-flow`, `clouddesk-conn-id`, `clouddesk-after-login`, `clouddesk-takeover`, `clouddesk-accept-hint` | sessionStorage | Strictly necessary | Current meeting, sign-up step, online status connection, return page, app↔Chrome hand-off | until the tab / app closes | this tab only |
| `settings.json` (desktop app) | file in the app's own folder | Strictly necessary | Server address, graphics setting | until changed | this computer only |
| `clouddesk-theme` | localStorage | **Functional** | Dark / light mode | until changed | this site only |
| `clouddesk-recent-emails` | localStorage | **Functional** | Emails used to sign in on this device (quick sign-in list) | until changed | never sent to the server |
| `clouddesk-rd-pointer` | localStorage | **Functional** | Desktop Access pointer setting | until changed | this site only |
| — | — | **Analytics** | none used | — | — |
| — | — | **Marketing** | none used | — | — |

No password, password hash or raw token is ever stored in a cookie.

## 2. How it works
- **First visit / new policy version:** the banner "We Value Your Privacy" (bottom-left card, follows dark/light mode,
  full width on phones): Accept All · Reject Optional Cookies · Customize Preferences · Privacy Policy · Cookie Policy.
  Until a choice is saved, only strictly necessary storage is used (optional categories are **off by default**).
- **Customize Preferences:** one card per category with a clear explanation and the list of what it stores; Strictly
  necessary is always on (locked); Functional / Analytics / Marketing switches; Save My Preferences · Accept All ·
  Reject Optional Cookies · Close (also Esc / click outside).
- **Cookie settings, always reachable:** footer of every website page, the account (user) menu, the admin page footer,
  the desktop app menu (**CloudDesk → Cookie settings…**), and the Cookie Policy page.
- **Saving (POST `/api/consent`):** validated on the server (booleans only), stored as the `cloudx_consent` cookie
  (via `setAppCookie`, which forces HttpOnly, SameSite=Strict, Secure on https, an expiry), in localStorage, and — when
  signed in — on the account (`users.consent`). Every change is written to the system log (choices only).
- **Sync website ↔ desktop app:** on every page load the newest valid record (device, cookie, account) wins; a signed-in
  device that has an older/no record takes the account's, and an account without one gets the device's. So choosing in
  the app also applies on the website for the same account (tested), and vice versa.
- **Refresh / logout / login:** the choice stays on the device after logout; after login it is synced with the account.
- **Withdraw:** turning Functional off deletes `clouddesk-theme`, `clouddesk-recent-emails`, `clouddesk-rd-pointer`
  from the device at once; the theme then lasts only for the open tab; the Desktop Access pointer setting only for the page.
- **Policy version:** `COOKIE_POLICY_VERSION` in `backend/.env` (default `2026-12-03`). Changing it makes every visitor
  see the banner again (old records no longer count, on the device or the account).
- **Server-side enforcement:** `lib/cookies.js` refuses to set any OPTIONAL cookie unless the consent cookie allows that
  category (`consent.allows(req, category)`); only `cloudx_consent` (necessary) is declared today.
- **Optional scripts:** none exist. `CloudXConsent.loadScript(category, src)` is the only loader and refuses without
  consent — so a future analytics / marketing tool cannot run before the visitor allowed it.
- Authentication and security are unchanged: the sign-in token is still a header token, admin sessions unchanged.

## 3. Files
New: `js/consent.js`, `backend/lib/consent.js`, `backend/routes/consent.js`, `cookie-policy.html`,
`tests/cookie-consent-test.js`, this file, `COOKIE-CONSENT-TEST-REPORT.md`.
Changed: `backend/server.js` (route), `backend/lib/cookies.js` (declared consent cookie, category check),
`backend/models/user.js` (`consent`), `js/app.js` (theme / recent emails / pointer only remembered with Functional
consent), `js/admin.js` (theme), `desktop/src/main.js` (menu item), every `*.html` (loads `js/consent.js`, asset
version 2.3.1), `css/styles.css` (banner + panel styles at the end).

## 4. Settings
`COOKIE_POLICY_VERSION` (optional, backend/.env) — bump it when the cookie policy changes.
