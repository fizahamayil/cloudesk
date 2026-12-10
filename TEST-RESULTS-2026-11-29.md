# CloudDesk test results — 2026-11-29 16:50 UTC

- Machine: Linux 6.18.44-fc-v880 (linux/x64), Node v22.23.5
- Chrome: chrome found · Electron: NOT FOUND · xvfb-run: true
- Totals: **23 pass**, **2 fail**, **0 did not run**, **0 timed out** (of 25)

Missing before the run:
- Electron not found: run `npm install` in desktop, or set ELECTRON_PATH (the desktop-app suites need it)

| Suite | Status | Result line | Time |
|---|---|---|---|
| api | PASS | 77/77 passed | 35s |
| login | PASS | 13/13 passed | 2s |
| email | PASS | 34/34 passed | 18s |
| extension | PASS | 50/50 checks passed | 13s |
| meeting | FAIL | 74/75 checks passed | 54s |
| signup-ui | PASS | 10/10 checks passed | 8s |
| pages | PASS | 13 passed, 0 failed (check lines) | 25s |
| audit | FAIL | 41/42 checks passed | 60s |
| multi | PASS | 23/23 checks passed | 35s |
| network | PASS | 38/38 checks passed | 18s |
| desktop-api | PASS | 59/59 passed | 16s |
| desktop-unit | PASS | 72/72 passed | 0s |
| desktop | PASS | 40/40 passed | 35s |
| ui-dashboard-ip | PASS | 31/31 passed | 7s |
| cache | PASS | 6/6 passed | 1s |
| ui-dashboard-download | PASS | 26/26 passed | 6s |
| pages-smoke | PASS | 81/81 passed | 56s |
| clock-skew | PASS | 12/12 checks passed | 19s |
| zoom-scroll | PASS | 17/17 checks passed | 11s |
| presence | PASS | 65/65 passed | 4s |
| admin-auth | PASS | 74/74 passed | 14s |
| login-return | PASS | 4/4 passed | 3s |
| report-api | PASS | 22/22 passed | 7s |
| report | PASS | 31/31 passed | 56s |
| admin-login-again | PASS | 17/17 passed | 8s |

## Details of everything that did not pass

### meeting — FAIL (exit code 1)
Failed checks:
- FAIL participant states: Connecting (controls off) -> Connected (controls on)  [[{"s":"connecting","controls":false}]]
Last lines:
```
[access] e214d04e active -> disconnected (A participant left the meeting)
[reports] 044885a6 ready: 3 page(s), 5 event(s), 2 screenshot(s)
PASS 13: the participant reloads -> the host's session ends (Disconnected), the extension stops
PASS 13: after the reload the meeting reconnects WITHOUT Chrome Access (no panel, status not Active)
[access] 990dd545 chrome requested in K4AHVK
[access] 990dd545 pending -> approved
[access] 990dd545 approved -> active
PASS access can be granted again after a reconnect (a NEW request and approval)
[access] 990dd545 active -> revoked (Ended by Guest Person)
[reports] e214d04e ready: 3 page(s), 5 event(s), 2 screenshot(s)
PASS 12: the participant leaves -> the host's bar hides and the extension stops
PASS after the call ends, no Chrome Access session exists on the host computer
PASS the server holds no open Chrome Access session at the end  [[]]
INFO  server states seen: rejected, revoked, disconnected
74/75 checks passed
```

### audit — FAIL (exit code 5)
Failed checks:
- FAIL D: the guest still hears the host's microphone while sharing
Last lines:
```
INFO host meeting records still open after the participant left: 1 (["_id","createdAt","userId","roomCode","startedAt","lastSeenAt","save"])
PASS E: the participant leaving does NOT end the host's meeting record
PASS B: the participant can rejoin after leaving
PASS E: host End Call -> the participant sees 'Meeting ended by the host'
PASS E: ... and is taken to the dashboard
PASS E/B: no meeting record stays open after both left (no stale 'live' cards)  [[true,true,true,true,true]]
PASS F: the host dashboard lists the meeting as Ended  [QA Audit Meeting11/29/2026, 9:52:50 PMEnded]
PASS A: logout removes the login token  [http://localhost:3000/index.html]
PASS A: without login, meeting.html sends the user to login  [http://localhost:3000/login.html]
PASS A: without login, dashboard.html sends the user to login  [http://localhost:3000/login.html]
PASS A: without login, create.html sends the user to login  [http://localhost:3000/login.html]
PASS A: without login, join.html sends the user to login  [http://localhost:3000/login.html]
PASS no uncaught page errors on either side  [[]]
41/42 checks passed
xvfb-run: error: problem while cleaning up temporary directory
```

_Written by tests/run-all.js. Paste this file into the next Claude session as it is._
## Re-runs (2.2.2 / CloudX final)
- meeting and audit: each failed one timing check in the full run; re-run alone twice -> 75/75 and 42/42 both times.
- admin-login-again (new): 17/17. pages-smoke after the last admin page change: 81/81.
- Suites that need Electron (desktop app) were not run here; the desktop app is unchanged.
