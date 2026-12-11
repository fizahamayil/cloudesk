# OpenSSF Best Practices – draft answers (passing level)

Prepared answers with the evidence in the repository. The owner reviews them and enters them at bestpractices.dev.
"Met" is only claimed where the evidence exists in the repository today.

| Criterion | Answer | Evidence |
|---|---|---|
| description_good | Met | README.md → "What is CloudDesk" |
| interact (how to get, give feedback, contribute) | Met | README.md → "Getting started", "Reporting bugs and requesting features", "Contributing" |
| contribution / contribution_requirements | Met | CONTRIBUTING.md (process, requirements) |
| floss_license / license_location | Met | MIT, `LICENSE` in the root; `"license": "MIT"` in package.json files |
| documentation_basics / documentation_interface | Met | README.md, `docs/API.md` (REST API reference) |
| sites_https | Met | GitHub and https://clouddesksite.com (SSL Labs A+, see ../ssl-labs) |
| discussion | Met | GitHub Issues |
| english | Met | All documentation in English |
| repo_public / repo_track / repo_interim / repo_distributed | Met | Public Git repository on GitHub with full history |
| version_unique / version_semver | Met | Versions such as 2.5.0 in package.json and installer names |
| release_notes | Met | CHANGES.md |
| report_process / report_tracker | Met | GitHub Issues (README, CONTRIBUTING.md) |
| report_responses / enhancement_responses | Owner to confirm | Needs answers to issues within 14 days in practice |
| vulnerability_report_process / vulnerability_report_private | Met | SECURITY.md (email + GitHub private vulnerability reporting) |
| vulnerability_report_response | Met (policy) | SECURITY.md: reply within 14 days |
| build / build_common_tools | Met | npm; no compile step for the website/backend; electron-builder for the desktop app |
| test / test_invocation / test_most | Met | `tests/` with `node run-all.js`; per-suite `npm run test:<name>` |
| test_continuous_integration | Met once the workflow runs | `.github/workflows/ci.yml` (lint + API, login, email tests) |
| test_policy / tests_are_added | Met | CONTRIBUTING.md → "Test policy" |
| warnings / warnings_fixed | Met | ESLint (`npm run lint`, `eslint.config.js`), run in CI |
| static_analysis | Met once the workflow runs | `.github/workflows/codeql.yml` (CodeQL, push/PR/weekly) |
| dynamic_analysis | Met | End-to-end browser and API tests in `tests/` |
| know_secure_design / know_common_errors | Owner to confirm | Developer knowledge (self-assessment) |
| crypto_published / crypto_call / crypto_floss | Met | bcryptjs, jsonwebtoken, Node crypto (ECDSA access signatures); no own cryptography |
| crypto_keylength / crypto_working | Met | ECDSA P-256 signing keys, TLS 1.2/1.3 only |
| crypto_password_storage | Met | Passwords hashed with bcrypt |
| crypto_random | Met | `crypto.randomBytes` / `crypto.randomInt` for codes and tokens |
| delivery_mitm / delivery_unsigned | Met | HTTPS only (HSTS); installer SHA-256 shown on the download page |
| vulnerabilities_fixed_60_days | Owner to confirm | `npm audit` results and fixes: see the commit history |
| no_leaked_credentials | Met | `.gitignore` excludes `.env`, `*.pem`, data; CONTRIBUTING.md forbids secrets |
