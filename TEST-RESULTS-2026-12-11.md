# CloudDesk test results — 2026-12-11 07:11 UTC

- Machine: Windows_NT 10.0.19045 (win32/x64), Node v26.13.0
- Chrome: chrome.exe found · Electron: found · xvfb-run: false
- Totals: **0 pass**, **1 fail**, **0 did not run**, **0 timed out** (of 1)

| Suite | Status | Result line | Time |
|---|---|---|---|
| multi | FAIL | 22/23 checks passed | 59s |

## Details of everything that did not pass

### multi — FAIL (exit code 1)
Failed checks:
- FAIL ... and meeting A's audio still works
Last lines:
```
[access] 3b2f8d7c pending -> approved
PASS a SECOND session in the same Chrome profile is refused ('already active'); meeting B is not disturbed  [Chrome Access is already active. Stop it first.]
PASS the meeting page explains: one Chrome profile per meeting
[access] f23844f1 chrome requested in ZWH2C6
[access] f23844f1 pending -> approved
[access] f23844f1 approved -> active
PASS meeting A: a new request + Accept gives Sister One control again
[access] f345356d active -> revoked (The owner ended the call)
[reports] f345356d ready: 4 page(s), 13 event(s), 4 screenshot(s)
PASS meeting B ends: Sister Two is told and leaves
PASS meeting B ends: profile B's extension stops
PASS ... while Sister One keeps controlling meeting A
FAIL ... and meeting A's audio still works
22/23 checks passed
[access] f23844f1 active -> revoked (The CloudDesk meeting tab was closed.)
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._