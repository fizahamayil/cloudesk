# CloudDesk – certification and verification evidence

Genuine reports, receipts and verification results only. Nothing here is a placeholder for an approval that has not
happened: where a step is still open, its folder says so. Last updated 2026-12-11.

| Folder | Contents |
|---|---|
| `ssl-labs/` | SSL Labs scan of clouddesksite.com (raw JSON + summary) |
| `mozilla-observatory/` | Mozilla HTTP Observatory scan (raw JSON + summary) |
| `code-signing/` | Authenticode verification of the installers |
| `installers/SHA256SUMS.txt` | SHA-256 of the production installer (hashed from the live download) |
| `wack/` | Windows App Certification Kit run on the test-signed MSIX (pre-submission check) |
| `microsoft-store/` | Store submission receipt, certification report and listing URL (not submitted yet) |
| `openssf/` | OpenSSF Best Practices badge: project 17999, in progress (82 %) + prepared answers |

## Checklist

### Completed (verified)

| Item | Result | Verify at |
|---|---|---|
| SSL Labs grade | **A+** (2026-12-11; TLS 1.2/1.3, Let's Encrypt ECDSA certificate valid to 2027-03-10) | https://www.ssllabs.com/ssltest/analyze.html?d=clouddesksite.com |
| Production installer SHA-256 | `41e5730f…c997` (CloudDesk-Setup-2.5.0.exe), matches the download page | `installers/SHA256SUMS.txt` |
| Code-signing check | Done: the installers are **not signed** (recorded as is) | `code-signing/code-signing-report.md` |
| MSIX package builds and installs | Test-signed package: install, update, uninstall, reinstall, EXE side-by-side: 18/18 passed | `desktop/store/STORE-SUBMISSION.md` |
| WACK pre-check | **Overall PASS** (23/24; the optional "Blocked executables" test explained) on the test-signed MSIX | `wack/README.md` |
| Store listing material | Text, screenshots (real app), tile icon, capability justifications | `desktop/store/` |
| OpenSSF documentation | LICENSE (MIT), README sections, CONTRIBUTING.md, SECURITY.md, docs/API.md | repository root |

### Pending (prepared, waiting for a deployment or a third party)

| Item | Waiting for |
|---|---|
| Mozilla Observatory A+ | Live grade is **B+ (80)**. The CSP fix is ready and tested; it needs your approval to deploy, then a re-scan |
| CI and CodeQL results | The workflows run after the next push; their first results go here |
| Microsoft Store certification | Your submission, then Microsoft's review (up to about 3 business days) |
| Microsoft signature on the MSIX | Comes automatically with Store certification |

### Requires your action

| Item | What you need | Where |
|---|---|---|
| Microsoft Store developer account | Your Microsoft account; Individual: government ID + selfie (free). Company: D-U-N-S / business documents | https://storedeveloper.microsoft.com |
| Reserve the app name, get the package identity | Partner Center (signed in as you) | Partner Center → Apps and games → New product → MSIX or PWA app |
| Approve the privacy-policy addition (activity reports) | Your approval of the wording in STORE-SUBMISSION.md | – |
| Approve a reviewer test account for Microsoft | Your approval | – |
| Submit to the Store | You press Submit in Partner Center (I prepare the package with your identity) | Partner Center |
| Signed EXE for direct download | A paid, publicly trusted code-signing certificate (your decision + payment + identity check) | See CERTIFICATIONS.md |
| OpenSSF badge | Finish the questionnaire of project 17999 (82 % now) with the repository owner's GitHub account; `openssf/criteria-draft.md` has the answers | https://www.bestpractices.dev/projects/17999 |
| Deploy the CSP change and the website verification section | Your approval to deploy to production | – |
| GitHub private vulnerability reporting | Turn it on: repository Settings → Code security → Private vulnerability reporting | GitHub |
