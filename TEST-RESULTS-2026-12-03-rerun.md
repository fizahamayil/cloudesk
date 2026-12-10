# CloudDesk test results — 2026-12-03 14:11 UTC

- Machine: Linux 6.18.44-fc-v1157 (linux/x64), Node v22.23.5
- Chrome: chrome found · Electron: found · xvfb-run: true
- Totals: **6 pass**, **0 fail**, **1 did not run**, **0 timed out** (of 7)

| Suite | Status | Result line | Time |
|---|---|---|---|
| meeting | PASS | 75/75 checks passed | 53s |
| audit | PASS | 42/42 checks passed | 62s |
| multi | PASS | 23/23 checks passed | 36s |
| network | PASS | 38/38 checks passed | 20s |
| desktop-app | PASS | 42/42 checks passed | 58s |
| app-features | PASS | 43 passed, 0 failed | 53s |
| input-pipeline | DID NOT RUN | 0 passed, 0 failed (check lines) | 0s |

## Details of everything that did not pass

### input-pipeline — DID NOT RUN (exit code 0)
Last lines:
```
SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._