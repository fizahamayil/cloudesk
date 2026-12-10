# CONCURRENT USER & MEETING CAPACITY — CloudX 2.3 (measured 2026-12-03)

Test machine: Intel Xeon 2.1 GHz, **2 vCPU**, 7.8 GB RAM, no GPU, Ubuntu 24.04, Node.js 22 (details: CPU-RAM-ANALYSIS.md).
Database: the in-memory test stand-in, not MongoDB (MongoDB could not be downloaded here — see CPU-RAM-ANALYSIS.md).
Every number below is **measured** unless the row says **NOT TESTED** or **design limit**.

## Two different capacities
1. **Server capacity** — how many people the CloudX server can serve at once. Measured with *simulated participants*
   that send exactly what a meeting page sends (signaling every 400 ms, state every 2 s, heartbeats, WebRTC set-up,
   chat). Video/sound are not needed for this test because they never pass through the server.
2. **Real meetings with real media** — real Chromium browsers with camera + microphone. Every participant normally
   uses their own computer, so this measures *one computer*, not the server. On this 2-core test machine 6 browsers
   (3 meetings) were the most that could run side by side.

## Summary of maximum successfully tested
| Question | Result | How it was established |
|---|---|---|
| Concurrent users in meetings (server) | **500 with no real degradation** (p95 23 ms, 0.01 % timeouts); **800 working but degraded** (p95 225 ms, 0.15 % timeouts, server core at 100 %); **1,000 failing** (0.72 % errors, some participants dropped from their meeting, delays up to 20 s) | server load test, 40 s per step |
| Users with only the dashboard open (server) | **400 tested, all OK** (p95 57 ms, 0 errors) — server core at 74 %, so ≈ 500 is the practical limit | dashboard load test |
| Simultaneous logins (real password check) | **200 at the same moment: all succeeded**, in 15.6 s (≈ 12.5 logins / s; p95 14.8 s) | stress test G |
| Participants in one meeting | **2 — design limit** (the server refuses a 3rd person with "This meeting is full"); tested | server code + existing tests |
| Simultaneous meetings (server) | **250 OK, 400 degraded, 500 failing** (2 people each) | server load test |
| Simultaneous meetings with real camera + mic, on ONE 2-core computer | **3** (6 browsers; CPU of the machine saturated: browsers 179 % of 200 %) | browser scenario 10 |
| Users with camera + mic at the same time (one computer) | **6** (3 meetings) | browser scenario 10 |
| Simultaneous screen shares | **1 tested** (one meeting, one sharer) — more were NOT TESTED | browser scenarios 4, 8 |
| Admins monitoring at the same time | **1 admin watching 2 meetings (4 cameras) tested**. Several admins watching the SAME meeting: **not possible by design today** — see finding below | browser scenario 9 + code review |
| Simultaneous recordings | **2 tested** (2 meetings, both recording; both files stored) | browser scenario 11 |
| Recording start / stop | 8 cycles in a row, all OK | stress test E |

## Server load steps (meeting participants, measured)
| Participants | Meetings | Server CPU avg / peak (% of 1 core) | Server RAM avg | Requests / s | Signaling poll p95 / p99 / max | Errors |
|---|---|---|---|---|---|---|
| 2 | 1 | 1.2 / 2 | 58 MB | 6 | 2.9 / 5.7 / 7.7 ms | 0 |
| 10 | 5 | 4 / 9 | 84 MB | 31 | 3.5 / 5.5 / 11 ms | 0 |
| 50 | 25 | 11 / 18 | 98 MB | 157 | 3.2 / 5.5 / 18 ms | 0 |
| 100 | 50 | 18 / 25 | 106 MB | 313 | 4.9 / 8.3 / 23 ms | 0 |
| 200 | 100 | 31 / 40 | 127 MB | 626 | 7.9 / 14 / 44 ms | 2 timeouts (0.01 %) |
| 300 | 150 | 45 / 56 | 169 MB | 940 | 13 / 21 / 70 ms | 0 |
| 500 | 250 | 68 / 86 | 201 MB | 1,573 | 23 / 33 / 167 ms | 8 timeouts (0.01 %) |
| 800 * | 400 | 99 / 107 | 272 MB | 2,406 | 225 / 269 / 8,069 ms | 148 (0.15 %) |
| 1,000 * | 500 | 101 / 111 | 302 MB | 2,642 | 346 / 549 / 20,129 ms | 778 (0.72 %), incl. 106 "join the meeting first" |
\* with the Super Admin console open and polling (second run; the 100-500 steps of that run matched the first run).

## Where performance starts degrading
- **≈ 500 participants**: response times start to grow (p99 33-68 ms, single requests up to 0.4 s; heartbeats p95
  up to ~0.6 s in one run), very rare timeouts (≈ 1 in 10,000).
- **≈ 800 participants**: the server's single Node.js core is full. Signaling slows to a few hundred ms (calls still
  work, but chat / notifications / access requests feel late), the admin user list takes 0.4-7.5 s.
- **≈ 1,000 participants**: some participants are dropped from their meeting: a page whose poll was delayed by more than
  20 s is treated as "left" (ACTIVE_MS in server.js), and its next requests get "join the meeting first".
- The limiting resource is **one CPU core** (Node.js runs the app on one thread). RAM is not a problem (≈ 0.3 MB per
  participant). Note that the load generator used ~25-36 % of the second core of this machine; on a dedicated server
  the numbers above are conservative.

## Findings that limit capacity (not fixed — this audit changes no code)
1. **HTTP polling**: every participant asks for signaling messages every 400 ms (2.5 requests / s = ≈ 80 % of all server
   requests) and for the monitoring / recording state every 2 s (≈ 16 %), even when nothing happens. CloudX does not use Socket.IO / WebSockets.
2. **Password checks block the server**: logins use bcryptjs (pure JavaScript) on the main thread: ≈ 80 ms of CPU per
   login, ≈ 12.5 logins / s maximum, and while a burst of logins runs every other request waits.
3. **Pages that close without saying goodbye stay "in the meeting" for up to 20 s**: during that time they are counted
   as participants, and an admin live-view or a recording request started in that window also asks the "ghost" for
   consent, so it cannot start until the ghost times out (found during these tests).
4. **One admin viewer per meeting**: a second admin opening the live view of the same meeting replaces the first
   admin's video connection (the participant page keeps one admin connection). Found in code review; not run.
5. **Dashboard statistics** (every 3 s, several queries each, ≈ 7 ms) cost per user about as much as a meeting
   participant with 8× fewer requests.

## Not tested (and why)
- More than 1,000 simulated participants: the server was already failing at 1,000 on this machine.
- More than 3 real meetings with video at once: this 2-core test machine is fully used by 6 browsers. (In real use each
  participant brings their own computer, so this is not a server limit.)
- More than 1 simultaneous screen share, more than 2 simultaneous recordings, several admins on one meeting.
- A real MongoDB, a real network, TURN relay, a 100-person real-browser test.
