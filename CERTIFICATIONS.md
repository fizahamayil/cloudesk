# CloudDesk: independent security checks and verification tracker

The website footer section **"Why trust CloudDesk"** (`js/trust.js`, on every page that has the shared footer)
is built from **one list** of 8 independent security checks. Since 11 Dec 2026 (owner's decision) **all 8 are shown**
(`show: true`), as equal-size badges: an icon, the issuer and a short title. Each badge opens the issuer's own live
page in a new tab, except Microsoft Store, which has no listing yet.

These are **public checks or scan results, not certifications**. Only OpenSSF Best Practices is a badge awarded to
the project (by self-assessment against the OpenSSF criteria). None of them is a government, Google, Mozilla,
Microsoft or audit certification.

Rules for the list:
- A badge title states a **result** only when that result is verified on the issuer's own page. A check without a
  verified passing result is shown with a **neutral title** that names the check, not a result.
- Never invent or round up a result, and never invent a URL.
- If a result gets worse or is withdrawn, change the title to the neutral wording (or set `show: false`) the same day.
- Generic icons only (shield / lock / search / globe / store); no issuer logos. Microsoft Store is the only
  exception: once the app is published, use Microsoft's official "Get it from Microsoft" badge artwork.

## The footer list (checked 11 Dec 2026)

| # | Issuer | Badge title (UI) | Link | `show` | Verified status | What changes the title |
|---|---|---|---|---|---|---|
| 1 | OpenSSF | Best Practices: Passing | https://www.bestpractices.dev/en/projects/17999/passing | true | **Passing**: badge awarded 11 Dec 2026 (project 17999) | – |
| 2 | OpenSSF | Baseline Level 1 | https://www.bestpractices.dev/en/projects/17999/baseline-1 | true | **Passing**: Baseline Level 1 achieved 11 Dec 2026 (100%) | – |
| 3 | Qualys SSL Labs | A+ Encryption | https://www.ssllabs.com/ssltest/analyze.html?d=clouddesksite.com | true | **Passing**: grade A+ (TLS 1.2/1.3 only, Let's Encrypt ECDSA certificate valid to 2027-03-10). A scan, not a certification | – |
| 4 | SecurityHeaders | Grade A Headers | https://securityheaders.com/?q=clouddesksite.com&followRedirects=on | true | **Passing**: grade A on the live site. The scanner still notes a missing Permissions-Policy and `unsafe-inline` in `script-src`; both are fixed in the code but **not deployed** yet | – |
| 5 | Mozilla Observatory | HTTP Security Scan *(neutral)* | https://developer.mozilla.org/en-US/observatory/analyze?host=clouddesksite.com | true | **Pending**: live grade **B+ (80/100)**; the only failed test is the CSP `script-src 'unsafe-inline'` (−20). Fixed in the code (`script-src 'self'`), not deployed. The badge does not claim a grade | After deployment **and** a new scan showing A or A+: title "Secure Configuration" |
| 6 | Google Safe Browsing | Site Status Lookup *(neutral)* | https://transparencyreport.google.com/safe-browsing/search?url=clouddesksite.com | true | Google's Transparency Report said "No unsafe content found" on 11 Dec 2026. This is a status lookup, **not** a Google certification or endorsement; the badge does not claim a result and has no Google logo | With the owner's explicit approval: title "No Unsafe Content" (never "Google certified") |
| 7 | Verisign DNSSEC | Domain Signing Check *(neutral)* | https://dnssec-analyzer.verisignlabs.com/clouddesksite.com | true | **Not enabled**: the domain is **not** DNSSEC-signed (no DS record in `.com`, checked 11 Dec 2026). The linked analyzer currently shows that; the badge does not claim a signed domain | After DNSSEC is enabled at the registrar/DNS host and the analyzer shows all checks green: title "Signed Domain" |
| 8 | Microsoft Store | Coming Soon *(not a link)* | none (no listing exists) | true | **Not submitted**: package, listing and screenshots prepared (`desktop/store/`) | After Microsoft publishes the app: real `https://apps.microsoft.com/detail/...` URL, title "Get it from Microsoft", official badge artwork, remove `soon` |

Note for visitors who click: badges 5 and 7 open live checks that currently show **B+** (Observatory) and **unsigned**
(DNSSEC). The titles are worded so that they do not claim otherwise.

## Other evidence (not in the footer)

Genuine reports are in `certification-evidence/` (see its README).

| Item | Verified status | Source / evidence |
|---|---|---|
| OpenSSF Scorecard | **3.3 / 10** (published 2026-12-11 by `.github/workflows/scorecard.yml`). A scan score; not shown in the footer | https://scorecard.dev/viewer/?uri=github.com/fizahamayil/cloudesk |
| Windows App Certification Kit | **Overall PASS** on the test-signed MSIX (23/24 tests; the optional "Blocked executables" test reports Electron/Chromium binaries and the Desktop Access input helpers, only relevant for Windows S mode). A pre-check, not a Store certification | `certification-evidence/wack/` |
| Code signing | **Not signed**: the production installer has no signature | `certification-evidence/code-signing/` |

### Microsoft Store: steps that need your account

1. Sign in at https://storedeveloper.microsoft.com with your Microsoft account and choose Individual (government ID
   + selfie, free) or Company (D-U-N-S / business documents, free) – company if the publisher name should be a business.
2. Accept the App Developer Agreement.
3. Partner Center → Apps and games → New product → **MSIX or PWA app** → reserve the name "CloudDesk".
4. Copy the identity values (Product identity page: Package/Identity/Name, Package/Identity/Publisher,
   PublisherDisplayName) – I build the final MSIX with them (`desktop/store/build-msix.ps1`).
5. Approve the privacy-policy wording about activity reports and admin monitoring, and a reviewer test account.
6. Upload the package, the listing text and screenshots (prepared), fill in age rating and pricing (free), then
   **you** press Submit. Certification takes up to about 3 business days.

## How to change a badge title to a result
1. Confirm the result on the issuer's own public page (not a screenshot, not an email).
2. In `js/trust.js`, change that entry's `text` to the result wording from the table above (for Microsoft Store also
   set the real `url` and remove `soon`). Update the table with the date checked.
3. If the result gets worse or is withdrawn, go back to the neutral title (or set `show: false`) the same day.

## Programs researched

| Program | Official URL | Genuinely free? | Does CloudDesk qualify? | What you get | Status |
|---|---|---|---|---|---|
| Microsoft Store (individual developer) | https://storedeveloper.microsoft.com · docs: https://learn.microsoft.com/windows/apps/get-started/sign-up | Yes. The $19 individual fee was removed in Sept 2025; company accounts became free in May 2026 | Yes. Win32 apps can be listed with an EXE/MSI installer | Store certification of the app, a public Store listing, and the official "Get it from Microsoft" badge | **Not started.** Needs your Microsoft account plus ID and selfie verification |
| Google OAuth brand verification | https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification | No fee is published for brand verification with basic scopes (sign-in only) | Yes, if "Continue with Google" is used in production | Your name and logo on Google's sign-in screen. No public badge | **Not started.** Needs your Google Cloud console, a public homepage and a privacy policy on the same verified domain |
| Google Search Console (domain ownership) | https://search.google.com/search-console | Yes | Yes | Proof of domain ownership (also needed for the OAuth step above). No public badge | **Not started.** Needs your Google account plus a DNS TXT record (you change DNS, not me) |
| MDN HTTP Observatory | https://developer.mozilla.org/en-US/observatory | Yes, an open scan | Any public site | A security-header **grade**. A scan result, not a certification, so it is not shown as a badge | Can be run by anyone once the site is live. Our headers (CSP, HSTS, nosniff, frame-ancestors) are already set in `backend/server.js` |
| OpenSSF Best Practices Badge | https://www.bestpractices.dev | Yes (self-certification) | **Yes, since 2026-12-11** (MIT license, public repository) | Badge | **Approved: passing (11 Dec 2026)**, project 17999. https://www.bestpractices.dev/en/projects/17999/passing |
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
