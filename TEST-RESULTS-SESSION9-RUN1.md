# CloudDesk test results — 2026-11-10 21:12 UTC

- Machine: Linux 6.18.44-fc-v338 (linux/x64), Node v22.23.4
- Chrome: google-chrome found · Electron: found · xvfb-run: true
- Totals: **28 pass**, **1 fail**, **0 did not run**, **0 timed out** (of 29)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 2s |
| email | PASS | 34/34 passed | 18s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | PASS | 75/75 checks passed | 49s |
| old-extension | PASS | 5/5 checks passed | 8s |
| background | PASS | 10/10 checks passed | 13s |
| tunnel | PASS | 13/13 tunnel checks passed | 5s |
| signup-ui | PASS | 10/10 checks passed | 10s |
| pages | PASS | 13 passed, 0 failed (check lines) | 28s |
| audit | PASS | 42/42 checks passed | 63s |
| multi | FAIL | 22/23 checks passed | 40s |
| network | PASS | 38/38 checks passed | 25s |
| desktop-api | PASS | 59/59 passed | 16s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 39/39 passed | 35s |
| desktop-app | PASS | 35/35 checks passed | 45s |
| app-handoff | PASS | 26 passed, 0 failed | 30s |
| app-features | PASS | 43 passed, 0 failed | 60s |
| audio | PASS | 32 passed, 0 failed | 82s |
| ip-info | PASS | 15/15 passed | 0s |
| ui-dashboard-ip | PASS | 31/31 passed | 6s |
| app-dashboard | PASS | 16 passed, 0 failed | 14s |
| cache | PASS | 6/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 6s |
| pages-smoke | PASS | 76/76 passed | 51s |
| clock-skew | PASS | 12/12 checks passed | 19s |
| zoom-scroll | PASS | 17/17 checks passed | 12s |
| input-lag | PASS | 5/5 passed | 2s |

## Details of everything that did not pass

### multi — FAIL (exit code 1)
Failed checks:
- FAIL ... and meeting A's audio still works
Last lines:
```
[access] 24620985 chrome requested in EXLW7Z
[access] 24620985 pending -> approved
PASS a SECOND session in the same Chrome profile is refused ('already active'); meeting B is not disturbed  [Chrome Access is already active. Stop it first.]
PASS the meeting page explains: one Chrome profile per meeting
[access] 2f234557 chrome requested in PY67V7
[access] 2f234557 pending -> approved
[access] 2f234557 approved -> active
PASS meeting A: a new request + Accept gives Sister One control again
[access] 513567b0 active -> disconnected (The meeting ended)
PASS meeting B ends: Sister Two is told and leaves
PASS meeting B ends: profile B's extension stops
PASS ... while Sister One keeps controlling meeting A
FAIL ... and meeting A's audio still works
22/23 checks passed
[access] 2f234557 active -> revoked (The CloudDesk meeting tab was closed.)
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._