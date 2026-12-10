# COOKIE CONSENT — test report (CloudX 2.3.1, 2026-12-03)

Machine: Intel Xeon 2.1 GHz, 2 vCPU, 7.8 GB, Ubuntu 24.04, Node.js 22, Chromium 1243 (website), **Electron 37.2.0
running the real CloudDesk desktop app** (`desktop/`), real backend (`backend/server.js`) on the in-memory test database.
Suite: `tests/cookie-consent-test.js` (`npm run test:cookie-consent` in `tests`).

## Result: **47 / 47 checks passed** (website + desktop app)

| Area | What was checked | Result |
|---|---|---|
| Server | 4 categories, only Strictly necessary required; the stored-items list has only real items (no analytics / marketing items) | PASS |
| Server validation | non-boolean choice refused (400) | PASS |
| Cookie security | `cloudx_consent`: HttpOnly, SameSite=Strict, Max-Age 180 days (Secure is added automatically on https); holds only version / choices / time / source — no personal data | PASS |
| Existing security | login responses still set no cookie (sign-in stays a header token) | PASS |
| Server-side enforcement | an optional cookie is refused by the server without consent and allowed with it | PASS |
| 1. First-time visitor | banner "We Value Your Privacy", Accept All / Reject Optional Cookies / Customize Preferences, Privacy Policy + Cookie Policy links; nothing optional stored before a choice; no optional script can load | PASS |
| Dark / light mode | the banner follows the site's colours in both modes | PASS |
| 2. Reject Optional Cookies | banner closes; only necessary; consent cookie set; theme not stored | PASS |
| 3. Refresh | choice remembered (no banner); remembered theme used after refresh (when Functional allowed) | PASS |
| 4. Customize + save | 4 categories, necessary locked on, optional off by default, explanations, Save / Accept All / Reject / Close; Functional only → saved with time + policy version; theme remembered | PASS |
| 5. Accept All | every optional category on; the optional-script gate opens | PASS |
| 6. Logout and login | account menu has "Cookie settings"; choice saved to the account; kept after logout; **login works with the banner on the page**; still no banner after login; remembered sign-in email (Functional) | PASS |
| 7. Withdraw consent | turning Functional off deletes the stored theme and the remembered emails at once | PASS |
| 8. Change preferences | device and account updated | PASS |
| Sync | a second device of the same account adopts the account's choice (no banner) | PASS |
| Policy version update | a new `COOKIE_POLICY_VERSION` shows the banner again; the new choice is stored with the new version | PASS |
| Entry points | public Cookie Policy page lists the real items; footer "Cookie settings" on public pages and on the admin page | PASS |
| Mobile (375 px) | the banner fits the screen | PASS |
| **Desktop app (Electron)** | banner on first start in the app; choice saved to the account with source "desktop"; **CloudDesk → Cookie settings…** in the app menu opens the preferences; remembered after reload | PASS |
| **Website ↔ desktop app** | the same account on the website gets the choice made in the desktop app (no banner) | PASS |
| Stability | no JavaScript errors on any page | PASS |

## Existing features after adding cookie consent (full regression)
- Full run of every suite (`node run-all.js`, Chromium + Electron): **36 passed, 6 failed, 1 not run** —
  `TEST-RESULTS-2026-12-03-full.md`. The 6 failures were all caused by the new banner in old tests:
  4 browser suites (meeting, audit, multi, network) could not click buttons under the banner, and 2 checked that the
  email list / Desktop Access pointer setting are remembered, which now (correctly) needs Functional consent.
- Fix in the tests only (no app change): those suites now start as a visitor who already answered the banner
  (`tests/consent-accepted.js`). Re-run: **6 / 6 passed** (meeting 75/75, audit 42/42, multi 23/23, network 38/38,
  desktop-app 42/42, app-features 43/43) — `TEST-RESULTS-2026-12-03-rerun.md`.
- `input-pipeline` did not run: it needs Windows PowerShell 7 (same as before).
- The admin cookie page now lists the one real cookie (`cloudx_consent`) — `e2e-admin-monitoring` updated accordingly.

## Not tested
- https (the `Secure` flag is only added on https; tested locally over http).
- The packaged Windows installer (the app was run from source with Electron 37.2.0 on Linux).
- Browsers other than Chromium.
