# CloudDesk test results — 2026-12-03 08:08 UTC

- Machine: Linux 6.18.44-fc-v1157 (linux/x64), Node v22.23.5
- Chrome: chrome found · Electron: NOT FOUND · xvfb-run: true
- Totals: **31 pass**, **1 fail**, **9 did not run**, **0 timed out** (of 41)

Missing before the run:
- Electron not found: run `npm install` in desktop, or set ELECTRON_PATH (the desktop-app suites need it)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 1s |
| email | PASS | 34/34 passed | 18s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | PASS | 75/75 checks passed | 54s |
| old-extension | PASS | 5/5 checks passed | 8s |
| background | PASS | 10/10 checks passed | 13s |
| tunnel | PASS | 13/13 tunnel checks passed | 6s |
| signup-ui | PASS | 10/10 checks passed | 9s |
| pages | PASS | 13 passed, 0 failed (check lines) | 25s |
| audit | PASS | 42/42 checks passed | 64s |
| multi | PASS | 23/23 checks passed | 37s |
| network | PASS | 38/38 checks passed | 17s |
| desktop-api | PASS | 59/59 passed | 16s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 40/40 passed | 36s |
| desktop-app | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| app-handoff | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| app-features | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| audio | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| ip-info | PASS | 15/15 passed | 0s |
| ui-dashboard-ip | PASS | 31/31 passed | 7s |
| app-dashboard | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| cache | FAIL | 5/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 6s |
| pages-smoke | PASS | 81/81 passed | 59s |
| clock-skew | PASS | 12/12 checks passed | 16s |
| zoom-scroll | PASS | 17/17 checks passed | 12s |
| input-lag | PASS | 5/5 passed | 2s |
| input-pipeline | DID NOT RUN | 0 passed, 0 failed (check lines) | 0s |
| desktop-audio | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| desktop-soak | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| presence | PASS | 65/65 passed | 4s |
| ui-presence | DID NOT RUN | 0 passed, 0 failed (check lines) | 1s |
| admin-auth | PASS | 74/74 passed | 14s |
| login-return | PASS | 4/4 passed | 3s |
| report-api | PASS | 22/22 passed | 7s |
| report | PASS | 31/31 passed | 45s |
| admin-login-again | PASS | 17/17 passed | 7s |
| admin-monitoring | PASS | 98/98 passed | 7s |
| e2e-admin-monitoring | PASS | 56/56 checks passed | 58s |

## Details of everything that did not pass

### desktop-app — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-desktop-app.js:18
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-desktop-app.js:18:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### app-handoff — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-app-handoff.js:18
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-app-handoff.js:18:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### app-features — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (on)
/root/cx3/CloudX-final/tests/e2e-app-features.js:25
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-app-features.js:25:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### audio — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-audio.js:15
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-audio.js:15:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### app-dashboard — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-app-dashboard.js:23
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-app-dashboard.js:23:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### cache — FAIL (exit code 1)
Failed checks:
- FAIL every page uses ONE asset version for its CSS/JS  [2.2.0,2.3.0]
Last lines:
```
PASS server.js serves the site with Cache-Control no-cache, must-revalidate and ETags  [no-cache, must-revalidate]
FAIL every page uses ONE asset version for its CSS/JS  [2.2.0,2.3.0]
PASS every referenced CSS/JS file exists
PASS first visit runs the current app.js
PASS unchanged file: the browser asks again and gets 304 (no stale copy, no re-download)  [/page.html 304, /js/app.js 304]
PASS after an update a NORMAL visit already runs the new app.js  [/page.html 304, /js/app.js 200]
5/6 passed
```

### input-pipeline — DID NOT RUN (exit code 0)
Last lines:
```
SKIP: set CLOUDDESK_TEST_POWERSHELL (a PowerShell 7 'pwsh' binary)
```

### desktop-audio — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-desktop-audio.js:18
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-desktop-audio.js:18:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### desktop-soak — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-desktop-soak.js:19
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-desktop-soak.js:19:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

### ui-presence — DID NOT RUN (exit code 1)
Could not start: `Error: Set CHROME_PATH and ELECTRON_PATH.`
Last lines:
```
[mail] Email is not set up: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM (or GMAIL_USER and GMAIL_APP_PASSWORD) in backend/.env, then restart the server.
[auth] routes loaded: register, register/verify, register/resend, send-code, verify-code, reset-password, contact, login, me, handoff, google (off: set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
/root/cx3/CloudX-final/tests/e2e-presence.js:18
if (!CHROME || !ELECTRON) throw new Error("Set CHROME_PATH and ELECTRON_PATH.");
                          ^
Error: Set CHROME_PATH and ELECTRON_PATH.
    at Object.<anonymous> (/root/cx3/CloudX-final/tests/e2e-presence.js:18:33)
    at Module._compile (node:internal/modules/cjs/loader:1781:14)
    at Object..js (node:internal/modules/cjs/loader:1913:10)
    at Module.load (node:internal/modules/cjs/loader:1505:32)
    at Function._load (node:internal/modules/cjs/loader:1309:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:254:19)
    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:171:5)
    at node:internal/main/run_main_module:36:49
Node.js v22.23.5
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._