# CloudDesk test results — 2026-12-03 16:10 UTC

- Machine: Linux 6.18.44-fc-v1157 (linux/x64), Node v22.23.5
- Chrome: google-chrome found · Electron: found · xvfb-run: true
- Totals: **44 pass**, **1 fail**, **1 did not run**, **0 timed out** (of 46)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 2s |
| email | PASS | 34/34 passed | 18s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | PASS | 75/75 checks passed | 58s |
| old-extension | PASS | 5/5 checks passed | 8s |
| background | PASS | 10/10 checks passed | 13s |
| tunnel | PASS | 13/13 tunnel checks passed | 5s |
| signup-ui | PASS | 10/10 checks passed | 9s |
| pages | PASS | 13 passed, 0 failed (check lines) | 25s |
| audit | PASS | 42/42 checks passed | 62s |
| multi | PASS | 23/23 checks passed | 36s |
| network | PASS | 38/38 checks passed | 23s |
| desktop-api | PASS | 59/59 passed | 17s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 40/40 passed | 37s |
| desktop-app | PASS | 42/42 checks passed | 56s |
| app-handoff | PASS | 26 passed, 0 failed | 31s |
| app-features | PASS | 43 passed, 0 failed | 52s |
| audio | PASS | 32 passed, 0 failed | 86s |
| ip-info | PASS | 15/15 passed | 0s |
| ui-dashboard-ip | PASS | 31/31 passed | 7s |
| app-dashboard | PASS | 16 passed, 0 failed | 14s |
| cache | PASS | 6/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 6s |
| pages-smoke | PASS | 86/86 passed | 62s |
| clock-skew | PASS | 12/12 checks passed | 16s |
| zoom-scroll | PASS | 17/17 checks passed | 12s |
| input-lag | PASS | 5/5 passed | 2s |
| input-pipeline | DID NOT RUN | 0 passed, 0 failed (check lines) | 0s |
| desktop-audio | PASS | 18/18 checks passed | 18s |
| desktop-soak | FAIL | 9/10 checks passed | 613s |
| presence | PASS | 65/65 passed | 4s |
| ui-presence | PASS | 43/43 checks passed | 26s |
| admin-auth | PASS | 74/74 passed | 14s |
| login-return | PASS | 4/4 passed | 3s |
| report-api | PASS | 22/22 passed | 7s |
| report | PASS | 31/31 passed | 40s |
| admin-login-again | PASS | 17/17 passed | 8s |
| admin-monitoring | PASS | 98/98 passed | 7s |
| e2e-admin-monitoring | PASS | 67/67 checks passed | 64s |
| super-admin | PASS | 41/41 passed | 5s |
| cookie-consent | PASS | 47/47 checks passed | 24s |
| monitor-discovery | PASS | 35/35 passed | 10s |
| e2e-three-views-desktop | PASS | 17/17 checks passed | 26s |
| e2e-admin-discovery | PASS | 12/12 checks passed | 54s |

## Details of everything that did not pass

### input-pipeline — DID NOT RUN (exit code 0)
Last lines:
```
SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)
```

### desktop-soak — FAIL (exit code 1)
Failed checks:
- FAIL pointer delay does not grow over the session (last minute p95 <= first minute p95 + 15 ms)  [30 -> 46 ms]
Last lines:
```
MINUTE {"minute":7,"probes":64,"delayMedianMs":16,"delayP95Ms":33,"delayMaxMs":49,"pictureFps":54,"ownerRssMb":886}
MINUTE {"minute":8,"probes":62,"delayMedianMs":16,"delayP95Ms":32,"delayMaxMs":34,"pictureFps":52,"ownerRssMb":913}
MINUTE {"minute":9,"probes":65,"delayMedianMs":13,"delayP95Ms":29,"delayMaxMs":50,"pictureFps":53,"ownerRssMb":914}
MINUTE {"minute":10,"probes":59,"delayMedianMs":14,"delayP95Ms":46,"delayMaxMs":57,"pictureFps":54,"ownerRssMb":897}
session: 10 min, 24547 moves sent, 637 sweeps, 23 click rounds
PASS pointer delay stays low for the whole 10-minute session (every minute p95 <= 60 ms)  [30,30,30,34,27,27,33,32,29,46]
FAIL pointer delay does not grow over the session (last minute p95 <= first minute p95 + 15 ms)  [30 -> 46 ms]
PASS no pointer position lost (every probe reached the right spot of the owner's screen)  [0 lost]
PASS after continuous movement the pointer stops exactly where the controller's mouse stopped  [last M 1151 563, want ~1151 563]
PASS every click, right click, double click and scroll arrived during the whole session  [23/23 rounds]
PASS the picture keeps coming the whole time while the screen changes (>= 15 fps every minute)  [54,55,55,52,52,55,54,52,53,54]
PASS the owner app's memory does not keep growing (growth after minute 2 < 150 MB)  [820 -> 897 MB]
PASS Desktop Access and Share audio are still on at the end
[access] 9588ecc0 active -> revoked (The owner closed CloudDesk.)
9/10 checks passed
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._