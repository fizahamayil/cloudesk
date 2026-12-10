# CloudDesk test results — session 8 (2026-11-11), Linux sandbox, real Chrome + Electron 37.2.0

## 1. Final full run of all 29 suites (tests/run-all.js, one after another)

| Suite | Status | Result line |
|---|---|---|
| api | PASS | 77/77 passed |
| login | PASS | 13/13 passed |
| email | PASS | 34/34 passed |
| extension | PASS | 50/50 checks passed |
| meeting | PASS | 75/75 checks passed |
| old-extension | PASS | 5/5 checks passed |
| background | PASS | 10/10 checks passed |
| tunnel | PASS | 13/13 tunnel checks passed |
| signup-ui | PASS | 10/10 checks passed |
| pages | PASS | 13 passed, 0 failed (check lines) |
| audit | PASS | 42/42 checks passed |
| multi | PASS | 23/23 checks passed |
| network | FAIL (crashed mid-run) | 10 passed, 0 failed (check lines) |
| desktop-api | PASS | 59/59 passed |
| desktop-unit | PASS | 72/72 passed |
| desktop | PASS | 39/39 passed |
| desktop-app | PASS | 35/35 checks passed |
| app-handoff | FAIL (crashed mid-run) | 4 passed, 0 failed (check lines) |
| app-features | PASS | 43 passed, 0 failed |
| audio | PASS | 32 passed, 0 failed |
| ip-info | PASS | 15/15 passed |
| ui-dashboard-ip | PASS | 31/31 passed |
| app-dashboard | PASS | 16 passed, 0 failed |
| cache | PASS | 6/6 passed |
| ui-dashboard-download | PASS | 26/26 passed |
| pages-smoke | PASS | 76/76 passed |
| clock-skew | PASS | 12/12 checks passed |
| zoom-scroll | PASS | 17/17 checks passed |
| input-lag | PASS | 5/5 passed |

## 2. Targeted rerun after fixing the app-handoff test race (same code)

| Suite | Status | Result line |
|---|---|---|
| app-handoff | PASS | 26 passed, 0 failed |
| network | PASS | 38/38 checks passed |

network failed in both full runs at the same step (owner Accept not enabled within 15 s, right after the 5-browser multi suite) and passed both times alone: intermittent under load, not yet explained.

_Rebuilt from the full run log (the runner overwrote its own file during the targeted rerun)._
