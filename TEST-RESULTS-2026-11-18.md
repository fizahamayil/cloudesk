# CloudDesk test results — 2026-11-18 17:50 UTC

- Machine: Linux 6.18.44-fc-v595 (linux/x64), Node v22.23.4
- Chrome: chrome found · Electron: found · xvfb-run: true
- Totals: **35 pass**, **0 fail**, **1 did not run**, **0 timed out** (of 36)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 2s |
| email | PASS | 34/34 passed | 19s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | PASS | 75/75 checks passed | 58s |
| old-extension | PASS | 5/5 checks passed | 8s |
| background | PASS | 10/10 checks passed | 13s |
| tunnel | PASS | 13/13 tunnel checks passed | 5s |
| signup-ui | PASS | 10/10 checks passed | 9s |
| pages | PASS | 13 passed, 0 failed (check lines) | 28s |
| audit | PASS | 42/42 checks passed | 65s |
| multi | PASS | 23/23 checks passed | 37s |
| network | PASS | 38/38 checks passed | 19s |
| desktop-api | PASS | 59/59 passed | 17s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 40/40 passed | 37s |
| desktop-app | PASS | 42/42 checks passed | 58s |
| app-handoff | PASS | 26 passed, 0 failed | 31s |
| app-features | PASS | 43 passed, 0 failed | 55s |
| audio | PASS | 32 passed, 0 failed | 83s |
| ip-info | PASS | 15/15 passed | 0s |
| ui-dashboard-ip | PASS | 31/31 passed | 8s |
| app-dashboard | PASS | 16 passed, 0 failed | 15s |
| cache | PASS | 6/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 7s |
| pages-smoke | PASS | 81/81 passed | 63s |
| clock-skew | PASS | 12/12 checks passed | 19s |
| zoom-scroll | PASS | 17/17 checks passed | 12s |
| input-lag | PASS | 5/5 passed | 2s |
| input-pipeline | DID NOT RUN | 0 passed, 0 failed (check lines) | 0s |
| desktop-audio | PASS | 18/18 checks passed | 20s |
| desktop-soak | PASS | 10/10 checks passed | 614s |
| presence | PASS | 61/61 passed | 4s |
| ui-presence | PASS | 43/43 checks passed | 26s |
| admin-auth | PASS | 67/67 passed | 13s |
| login-return | PASS | 4/4 passed | 5s |

## Details of everything that did not pass

### input-pipeline — DID NOT RUN (exit code 0)
Last lines:
```
SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._