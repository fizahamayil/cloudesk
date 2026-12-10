# CloudDesk — certification and verification tracker

Researched 2026-12-10. **Nothing below is approved yet.** The website footer section "Certified & Verified"
(`js/trust.js`) shows only entries in its `APPROVED` list, and that list is empty. It stays hidden until a program
really approves CloudDesk. Never list a pending application there.

## How to add an approved badge
1. Get the approval and a public verification URL from the issuing organization (not a screenshot, not an email).
2. Add one entry to `APPROVED` in `js/trust.js`: `{ name, issuer, url, expires }`. `url` must be the issuer's own page.
3. If the approval expires or is withdrawn, delete the entry the same day.

## Programs researched

| Program | Official URL | Genuinely free? | Does CloudDesk qualify? | What you get | Status |
|---|---|---|---|---|---|
| Microsoft Store (individual developer) | https://storedeveloper.microsoft.com · docs: https://learn.microsoft.com/windows/apps/get-started/sign-up | Yes. The $19 individual fee was removed in Sept 2025; company accounts became free in May 2026 | Yes. Win32 apps can be listed with an EXE/MSI installer | Store certification of the app, a public Store listing, and the official "Get it from Microsoft" badge | **Not started.** Needs your Microsoft account plus ID and selfie verification |
| Google OAuth brand verification | https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification | No fee is published for brand verification with basic scopes (sign-in only) | Yes, if "Continue with Google" is used in production | Your name and logo on Google's sign-in screen. No public badge | **Not started.** Needs your Google Cloud console, a public homepage and a privacy policy on the same verified domain |
| Google Search Console (domain ownership) | https://search.google.com/search-console | Yes | Yes | Proof of domain ownership (also needed for the OAuth step above). No public badge | **Not started.** Needs your Google account plus a DNS TXT record (you change DNS, not me) |
| MDN HTTP Observatory | https://developer.mozilla.org/en-US/observatory | Yes, an open scan | Any public site | A security-header **grade**. A scan result, not a certification, so it is not shown as a badge | Can be run by anyone once the site is live. Our headers (CSP, HSTS, nosniff, frame-ancestors) are already set in `backend/server.js` |
| OpenSSF Best Practices Badge | https://www.bestpractices.dev | Yes (self-certification) | **No.** It is for open-source projects with a public repository. CloudDesk is `UNLICENSED` / private | Badge | Not applicable unless CloudDesk is open-sourced |
| Chrome Web Store (publish the extension) | https://developer.chrome.com/docs/webstore/register | **No.** $5 one-time fee | Yes | Store listing and review. No badge | Paid, so not pursued without your approval |
| Google Play (Android app) | https://support.google.com/googleplay/android-developer/answer/6112435 | **No.** $25 one-time fee plus ID | Yes, once the Android build exists | Store listing | Paid, so not pursued without your approval |
| Apple Developer Program (macOS signing and notarization) | https://developer.apple.com/programs/ | **No.** $99 per year | Yes | Signed and notarized Mac app | Paid, so not pursued without your approval |
| Cloudflare | https://www.cloudflare.com/plans/free/ | The Free plan is free | Yes | CDN, TLS and DDoS protection. **Cloudflare has no certification or trust badge for customers** | Optional infrastructure, not a badge |
| SOC 2 / ISO 27001 / TRUSTe | (audit firms) | No. Paid audits | n/a | Certifications | Out of scope (cost) |

## Before applying anywhere (important)
Store and OAuth reviewers check that the privacy policy matches what the product does. CloudDesk's privacy text
(about.html#privacy) does not yet mention that administrators can view meeting cameras and shared screens (see
`backend/routes/monitor.js`, 2.4.x default with no consent and no indicator). That mismatch must be resolved by the owner before
submitting to Microsoft, Google or Chrome. Submissions with an inaccurate privacy policy are rejected or removed.

## What needs your action (I cannot do these for you)
- Microsoft Store: sign in with your personal Microsoft account, then complete ID and selfie verification and accept the agreement.
- Google: verify the domain (DNS TXT record) and submit brand verification from your Google Cloud project.
- Any paid program: your decision and your payment.
