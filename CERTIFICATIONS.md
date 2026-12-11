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

## Windows code signing (checked 2026-12-11)

**Status: no code-signing certificate exists.** Nothing was found in the Windows certificate stores, no `.pfx`/`.p12`
files, and no `CERT_PFX`/`CSC_LINK` variables. `CloudDesk-Setup-2.2.0.exe` and `CloudDesk-Setup-2.5.0.exe` are both
**NotSigned** (Get-AuthenticodeSignature). Nothing here may be described as signed or certified.

Signing is already configured and only needs a certificate: `BUILD-INSTALLER.bat` signs when `CERT_PFX` and
`CERT_PASSWORD` are set; `desktop/package.json` uses SHA-256 with an RFC 3161 timestamp (`http://timestamp.digicert.com`), so
signatures stay valid after the certificate expires.

| Option | Cost | Requirements | Notes |
|---|---|---|---|
| Microsoft Store **MSIX** | Free | Free Store account, your ID and selfie verification, Store listing | Microsoft signs the package after certification. Store users get no SmartScreen warning. Needs the Partner Center identity (package name and publisher) before it can be built |
| Azure **Artifact Signing** (formerly Trusted Signing) | about $9.99/month | Azure subscription plus identity validation. Individuals: USA/Canada only according to Microsoft Q&A (Mar 2026); organisations: USA, Canada, EU, UK | Microsoft's recommended route for direct downloads. Check that Pakistan is eligible before paying |
| OV code-signing certificate (Certum, Sectigo, DigiCert, ...) | Paid, yearly | Identity verification. Since 2023 the key must be on a hardware token or cloud HSM | Signs the EXE for direct download and for Store EXE/MSI submissions |
| EV certificate | Higher price | Company verification | **Since 2024 EV no longer gives instant SmartScreen reputation.** It is treated like OV |

### Free certificate research (2026-12-11)

Question: is there a **free, publicly trusted** Authenticode certificate that CloudDesk (closed source, `"license": "UNLICENSED"`,
publisher "CloudDesk", owner based in Pakistan) can use? **No.** Nothing was applied for, bought or signed up to.

| Option | Free? | Trusted by Windows? | Closed source OK? | EXE / MSI | Identity check | Expires | GitHub CI | CloudDesk eligible? |
|---|---|---|---|---|---|---|---|---|
| SignPath Foundation | Yes | Yes (publisher shown is "SignPath Foundation", not CloudDesk) | **No**: OSI open-source licence, public repository, "no proprietary code" | Yes | Project review + MFA for the team | Managed by SignPath | Yes (GitHub Actions) | **No**: CloudDesk is proprietary |
| Certum Open Source Code Signing | No (paid, small yearly fee) | Yes | **No** (open-source projects only) | Yes | Personal ID | 1 year | Cloud (SimplySign) is awkward in CI | No |
| SSL.com (IV / OV / EV) | No | Yes | Yes | Yes | ID / business | 1–3 years (max 459 days per certificate since 2026) | Yes (eSigner cloud) | Yes, if bought |
| DigiCert (OV / EV, KeyLocker) | No | Yes | Yes | Yes | Business validation | Same | Yes (KeyLocker) | Yes, if bought |
| GlobalSign (OV / EV) | No | Yes | Yes | Yes | Business validation | Same | Yes (cloud HSM) | Yes, if bought |
| Azure Artifact Signing | No (about $9.99/month) | Yes | Yes | Yes | Microsoft identity validation | Short-lived certificates, renewed automatically | Yes (official GitHub action) | **Not from Pakistan** according to Microsoft Q&A (individuals: USA/Canada; organisations: USA, Canada, EU, UK) |
| **Microsoft Store (MSIX)** | **Yes** | Yes (signed by Microsoft) | Yes | **MSIX only** (the Store does not sign EXE/MSI) | Store account: ID + selfie (individual) or D-U-N-S / business papers (company) | — | Upload only | **Yes**: the free route, but only for the Store package |
| Self-signed | Yes | **No** | — | — | — | — | — | Never used for distribution (local tests only) |

Result: the website `.exe` stays **unsigned** until a paid certificate is approved (cheapest realistic: an OV certificate
from SSL.com / Certum / Sectigo resellers, or Azure Artifact Signing if Microsoft opens it for your country). The free
trusted route is the Microsoft Store package. Free programs were checked on signpath.org (terms) and Microsoft Learn;
the paid vendors' price pages were not fetched in this run, so prices are not quoted here.
Sources: https://signpath.org/terms · https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/app-package-requirements ·
https://learn.microsoft.com/answers/questions/6055327/azure-artifact-signing-for-international-applicant

SmartScreen: even a signed installer can show "Windows protected your PC" until the file/certificate has built
reputation from downloads. No option guarantees zero warnings, except installs from the Microsoft Store.
Sources: https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options ·
https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation ·
https://azure.microsoft.com/pricing/details/artifact-signing/
