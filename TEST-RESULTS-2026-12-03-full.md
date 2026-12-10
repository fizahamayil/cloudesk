# CloudDesk test results — 2026-12-03 13:44 UTC

- Machine: Linux 6.18.44-fc-v1157 (linux/x64), Node v22.23.5
- Chrome: chrome found · Electron: found · xvfb-run: true
- Totals: **36 pass**, **6 fail**, **1 did not run**, **0 timed out** (of 43)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 2s |
| email | PASS | 34/34 passed | 18s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | FAIL | 12 passed, 0 failed (check lines) | 38s |
| old-extension | PASS | 5/5 checks passed | 8s |
| background | PASS | 10/10 checks passed | 13s |
| tunnel | PASS | 13/13 tunnel checks passed | 5s |
| signup-ui | PASS | 10/10 checks passed | 9s |
| pages | PASS | 13 passed, 0 failed (check lines) | 26s |
| audit | FAIL | 19 passed, 0 failed (check lines) | 72s |
| multi | FAIL | 1 passed, 0 failed (check lines) | 41s |
| network | FAIL | 9 passed, 0 failed (check lines) | 36s |
| desktop-api | PASS | 59/59 passed | 17s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 40/40 passed | 36s |
| desktop-app | FAIL | 41/42 checks passed | 57s |
| app-handoff | PASS | 26 passed, 0 failed | 29s |
| app-features | FAIL | 4 passed, 1 failed (check lines) | 17s |
| audio | PASS | 32 passed, 0 failed | 86s |
| ip-info | PASS | 15/15 passed | 0s |
| ui-dashboard-ip | PASS | 31/31 passed | 7s |
| app-dashboard | PASS | 16 passed, 0 failed | 14s |
| cache | PASS | 6/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 6s |
| pages-smoke | PASS | 86/86 passed | 62s |
| clock-skew | PASS | 12/12 checks passed | 19s |
| zoom-scroll | PASS | 17/17 checks passed | 12s |
| input-lag | PASS | 5/5 passed | 2s |
| input-pipeline | DID NOT RUN | 0 passed, 0 failed (check lines) | 0s |
| desktop-audio | PASS | 18/18 checks passed | 20s |
| desktop-soak | PASS | 10/10 checks passed | 613s |
| presence | PASS | 65/65 passed | 4s |
| ui-presence | PASS | 43/43 checks passed | 26s |
| admin-auth | PASS | 74/74 passed | 14s |
| login-return | PASS | 4/4 passed | 3s |
| report-api | PASS | 22/22 passed | 7s |
| report | PASS | 31/31 passed | 56s |
| admin-login-again | PASS | 17/17 passed | 8s |
| admin-monitoring | PASS | 98/98 passed | 7s |
| e2e-admin-monitoring | PASS | 66/66 checks passed | 69s |
| super-admin | PASS | 41/41 passed | 5s |
| cookie-consent | PASS | 47/47 checks passed | 25s |

## Details of everything that did not pass

### meeting — FAIL (exit code 2)
Last lines:
```
    '    - scrolling into view if needed',
    '    - done scrolling',
    '    - <p>CloudX uses strictly necessary storage to sign yo…</p> from <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> subtree intercepts pointer events',
    '  - retrying click action',
    '    - waiting 500ms',
    '    - waiting for element to be visible, enabled and stable',
    '    - element is visible, enabled and stable',
    '    - scrolling into view if needed',
    '    - done scrolling',
    '    - <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> intercepts pointer events',
    '  - retrying click action',
    '    - waiting 500ms'
  ],
  name: 'TimeoutError'
}
```

### audit — FAIL (exit code 2)
Last lines:
```
    '      - scrolling into view if needed',
    '      - done scrolling',
    '      - <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> intercepts pointer events',
    '    - retrying click action',
    '      - waiting 100ms',
    '    58 × waiting for element to be visible, enabled and stable',
    '       - element is visible, enabled and stable',
    '       - scrolling into view if needed',
    '       - done scrolling',
    '       - <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> intercepts pointer events',
    '     - retrying click action',
    '       - waiting 500ms'
  ],
  name: 'TimeoutError'
}
```

### multi — FAIL (exit code 2)
Last lines:
```
    '      - scrolling into view if needed',
    '      - done scrolling',
    '      - <button type="button" data-cx="reject" class="btn btn-outline btn-sm">Reject Optional Cookies</button> from <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> subtree intercepts pointer events',
    '    - retrying click action',
    '      - waiting 100ms',
    '    58 × waiting for element to be visible, enabled and stable',
    '       - element is visible, enabled and stable',
    '       - scrolling into view if needed',
    '       - done scrolling',
    '       - <button type="button" data-cx="reject" class="btn btn-outline btn-sm">Reject Optional Cookies</button> from <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> subtree intercepts pointer events',
    '     - retrying click action',
    '       - waiting 500ms'
  ],
  name: 'TimeoutError'
}
```

### network — FAIL (exit code 1)
Last lines:
```
    '      - scrolling into view if needed',
    '      - done scrolling',
    '      - <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> intercepts pointer events',
    '    - retrying click action',
    '      - waiting 100ms',
    '    58 × waiting for element to be visible, enabled and stable',
    '       - element is visible, enabled and stable',
    '       - scrolling into view if needed',
    '       - done scrolling',
    '       - <section role="dialog" id="cxConsent" class="cx-consent" aria-live="polite" aria-labelledby="cxConsentTitle">…</section> intercepts pointer events',
    '     - retrying click action',
    '       - waiting 500ms'
  ],
  name: 'TimeoutError'
}
```

### desktop-app — FAIL (exit code 1)
Failed checks:
- FAIL My pointer off: only the owner's pointer in the picture (own pointer hidden), remembered
Last lines:
```
PASS left click arrives (down + up) quickly  [18 ms incl. test overhead]
PASS right click arrives
PASS double click (opening folders) arrives as two quick clicks
PASS scrolling arrives
PASS keys arrive (A, Ctrl+C)
PASS typed text box sends text
PASS owner takes back control -> controller sees Paused
PASS while paused nothing reaches the owner's computer
PASS given back -> the pointer works again
[access] 7661880b active -> revoked (The owner stopped Desktop Access.)
[reports] 7661880b ready: 4 page(s), 14 event(s), 3 screenshot(s)
PASS Stop ends Desktop Access on both sides
PASS after Stop nothing reaches the owner's computer
PASS after Desktop Access the meeting audio continues
41/42 checks passed
```

### app-features — FAIL (exit code 1)
Failed checks:
- FAIL A the email used before is suggested (never the password)  [{"v":"","list":[]}]
Last lines:
```
Server running on http://localhost:3000
MongoDB Connected: mongodb://127.0.0.1:1/none
PASS A app login: 'Remember me' is ticked by default in the app
PASS A remembered login is kept on disk (localStorage), for 30 days  [{"local":true,"session":false} 30.0 days]
PASS A after closing and reopening the app: still logged in (no login page)  [http://localhost:3000/dashboard.html]
PASS A Log out removes the login; the dashboard asks to log in again  [http://localhost:3000/login.html]
FAIL A the email used before is suggested (never the password)  [{"v":"","list":[]}]
page.waitForURL: Timeout 10000ms exceeded.
=========================== logs ===========================
waiting for navigation until "load"
============================================================
    at /root/cx3/CloudX-final/tests/e2e-app-features.js:145:16 {
  log: [],
  name: 'TimeoutError'
}
```

### input-pipeline — DID NOT RUN (exit code 0)
Last lines:
```
SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._