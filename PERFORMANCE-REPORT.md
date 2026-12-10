# PERFORMANCE REPORT — CloudX 2.3 (complete system audit, 2026-12-03)

This audit measured CloudX 2.3 **as delivered**: no application code was changed for it. All tools are in
`tests/perf/` and only start the app and read `/proc`. Details:
CPU-RAM-ANALYSIS.md · CONCURRENT-USER-CAPACITY.md · NETWORK-BANDWIDTH-REPORT.md · STRESS-TEST-REPORT.md ·
HARDWARE-COMPATIBILITY.md · COMPLETE-FEATURE-AUDIT.md.

## Test conditions
| | |
|---|---|
| Machine (the only one available) | Intel Xeon @ 2.10 GHz, **2 vCPU**, 7.8 GB RAM, **no GPU** (software video + drawing), Ubuntu 24.04.5 |
| Software | Node.js 22.23.5, Chromium 1243, Electron 37.2.0 (the desktop app's version), Xvfb virtual screen |
| Camera / microphone | Chromium fake devices (640×480 video, test tone) |
| Database | **in-memory test database (tests/harness.js), NOT MongoDB** — MongoDB's download was blocked by this machine's network policy, so database RAM / CPU could not be measured |
| Memory | PSS — shared Chrome memory is divided between its processes, never counted twice |
| CPU | % of one core (this machine = 200 % maximum) |
| Durations | 11 browser scenarios × 30 s; server load: 10 + 5 + 5 steps × 40 s (30 s dashboard); stress tests ≈ 15 min; soak 30 min (planned 60, stopped for time); 4 automated suites sampled |

## Key results (measured)
| Question | Answer |
|---|---|
| Server alone | 58-93 MB RAM, 0.3-0.7 % CPU |
| Database alone | **not measured** (could not install MongoDB here) |
| One user logged in | browser ≈ 400 MB, ≈ 1 % CPU; server + ≈ 0 |
| Two users in a meeting, camera + mic | each browser ≈ 355-390 MB, ≈ 38 % of a core; server 96 MB, 1.3 %; each sends + receives ≈ 0.53 Mbit/s |
| All major features at once (cam + mic + screen share + admin live view + recording) | **1.65 GB total RAM, 153 % CPU (≈ 77 % of the 2-core machine)**; the recording participant alone ≈ 0.9 GB / ≈ 93 % (peak 109 %) |
| Server per meeting participant | ≈ 0.18 % of a core, ≈ 0.3 MB RAM, ≈ 3.1 requests / s, ≈ 28 kbit/s |
| Concurrent participants (server) | **500 stable** (250 meetings) · 800 degraded · 1,000 failing |
| Users with only the dashboard open | 400 tested OK (74 % of a core) |
| Participants per meeting | **2 (design limit, enforced by the server)** |
| Real meetings with video on ONE 2-core computer | 3 (6 browsers) |
| Simultaneous recordings | 2 tested OK |
| Simultaneous logins | 200 OK (≈ 12.5 / s; slow while it runs) |
| Biggest bottleneck | client: **recording** (+ ≈ 0.5 GB, up to a full core); server: **one Node.js core** filled by the **400 ms signaling poll**, plus password checks during login bursts |

## Stability
Join/leave 20×, refresh 5×, network loss 3×, server restart, recording 8×, admin ending the meeting, 200 concurrent
logins: **all passed, no crash, no JavaScript error**. **30-minute soak** (real meeting + admin console + 100 simulated participants): call never dropped, 560,060 requests with 0 errors, server memory flat after the first 5 minutes; browsers / admin console grew slowly (0.6-0.9 MB per minute) — a longer run is recommended.

## Security / privacy checks during admin operations
The admin features were exercised by 98 + 41 + 66 automated checks (admin-monitoring, super-admin, e2e-admin-monitoring)
and the cookie suite: no admin answer or log contains passwords, password hashes, tokens, session ids or cookie
values; the admin live view never contains audio (the server refuses it); a participant's camera is never switched on
by monitoring; nothing is shown without every participant's consent. Resource impact of admin features: dashboard
≈ 1 % client CPU, live view ≈ 10-12 % on the admin's PC and + ≈ 175 kbit/s upload per watched participant, Super Admin
actions < 10 ms on the server, audit logging ≈ 0.3 KB per event.

## FINAL SUMMARY — answers
1. **RAM in normal use:** per participant ≈ 0.35-0.4 GB (browser, camera + mic on); the server ≈ 0.1-0.2 GB (+ MongoDB,
   not measured, typically 0.3-1 GB). A normal 1:1 meeting incl. server measured **0.84 GB in total** on one machine.
2. **RAM with all major features:** **≈ 1.65 GB** for a meeting with screen share + admin live view + recording + the
   admin console (server + 3 browsers); two meetings both recording: ≈ 2.5 GB.
3. **CPU:** a participant with camera + mic averages ≈ 38 % of one core (peak ≈ 48 %), ≈ 75-93 % while recording
   (peak 109 %); the server averages 1-3 % in real meetings and ≈ 0.18 % per participant under load (peak 111 % of its
   core at 1,000 participants). All numbers are from a machine without graphics hardware — real PCs use less.
4. **Simultaneous users:** **≈ 500 meeting participants** on one server core without real degradation (tested with
   simulated participants); 800 work with delays; 1,000 fail. 200 simultaneous logins succeeded.
5. **Simultaneous meetings:** **≈ 250** (2 people each) stable on the server; 400 degraded. Real video meetings were
   tested 3 at once on one 2-core computer (each participant normally uses their own computer).
6. **Maximum participants in one meeting:** **2** — a design limit of CloudX (the server refuses a third person).
7. **Maximum tested simultaneous recordings:** **2** (both stored correctly). More were not tested.
8. **Biggest bottleneck:** on participants' computers, **recording** (canvas composition + video encoding in the
   browser); on the server, **HTTP polling** (2.5 requests / s per participant, one Node.js core) and **blocking
   password checks** during login bursts.
9. **Low-end computers:** **usable for meetings** (≈ 0.4 GB, ≈ 40 % of one core even without graphics hardware);
   **not recommended for recording** or for watching several meetings as admin. 8 GB RAM is enough.
10. **Production ready?** **Ready for small to medium use** (a class, a company team, up to a few hundred people at a
    time) on a single server **after** testing with a real MongoDB, real networks and TURN. **Not yet ready for large
    scale** (> ≈ 500 simultaneous participants or several server processes): replace polling with push
    (WebSocket / SSE), move password hashing off the main thread, clean up activity reports / history, and fix the
    20-second "ghost participant" behaviour (see COMPLETE-FEATURE-AUDIT.md §5). These were not changed in this audit.
