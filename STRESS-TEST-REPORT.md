# STRESS & STABILITY TEST REPORT — CloudX 2.3 (2026-12-03)

Machine: Intel Xeon 2.1 GHz, 2 vCPU, 7.8 GB RAM, no GPU, Ubuntu 24.04, Node.js 22, Chromium 1243 (fake camera + mic).
Server: the real `backend/server.js` in its own process with the in-memory test database (MongoDB could not be
installed here). Scripts: `tests/perf/stress.js`, `tests/perf/soak.js`, `tests/perf/load.js`.

## 1. Stress tests with real browsers (tests/perf/stress.js, ≈ 15 min)
| Test | Result | Details |
|---|---|---|
| A. Join / leave 20 times (guest leaves to the dashboard and comes back) | **20 / 20 OK** | call back with video both ways in 2.8 s on average (max 4.1 s); server memory 103 → 110 MB |
| B. Browser refresh during the meeting (host, 5 times) | **5 / 5 OK** | video both ways again after 3.3 s on average (max 4.2 s) |
| C. Network disconnection (guest offline 15 s, 3 times) | **3 / 3 OK** | meeting working again 2.4 s after the network came back. Note: the browsers' direct WebRTC path on one machine may survive "offline" mode; what was cut is the page's traffic to the server |
| D. Server restart during the meeting | **OK** | video kept flowing (it never goes through the server); both pages re-joined by themselves; signaling back after ≈ 4 s |
| E. Recording start / stop 8 times in a row | **8 / 8 OK** | 8 recordings stored; meeting still fine afterwards |
| F. Super Admin ends the meeting | **OK** | API answered in 3 ms; both participants' pages left the meeting within 3.8 s |
| G. Concurrent logins (real password check, bcrypt cost 10) | **25 / 50 / 100 / 200 all OK** | 200 at once: done in 15.6 s, ≈ 12.9 logins / s, p50 7.6 s, p95 14.8 s — the password check blocks the server meanwhile (see findings) |
| JavaScript errors on the pages during A-G | **none** | |

## 2. High load (tests/perf/load.js, simulated participants, 40 s per step)
| Participants | Failed requests | Slowest 1 % of signaling | Verdict |
|---|---|---|---|
| up to 300 | 0-2 (≤ 0.01 %) | ≤ 21 ms | stable |
| 500 | 8-9 (0.01 %) | 33-68 ms (max 0.4 s) | stable, starting to slow |
| 800 | 148 (0.15 %) | 269 ms (max 8 s) | server core saturated; works but delayed |
| 1,000 | 778 (0.72 %) | 549 ms (max 20 s) | **overloaded**: participants whose polls were delayed > 20 s were treated as "left" (106 × "join the meeting first") |
After every load test all participants left; within 70 s the server was back to ≈ 0 % CPU (no runaway timers).

## 3. Long meeting (soak) — tests/perf/soak.js
Setup: one REAL meeting (2 Chromium browsers, camera + microphone ON) + the Super Admin console open on Live Meeting
Monitoring (refreshing every 3 s) + **100 simulated participants in 50 other meetings**, all at the same time.
Planned 60 minutes; **stopped after 30 minutes** to finish within the session time (the request asked for 30 min at least).

Duration: 30.1 minutes, 59 samples (each = 20 s of measurement every ≈ 33 s).
| Program | RAM first 3 samples (avg) | RAM last 3 samples (avg) | Change | CPU avg over the whole run | CPU peak |
|---|---|---|---|---|---|
| server | 196 MB | 233 MB | +37 MB | 17.0 % | 31.8 % |
| host | 354 MB | 373 MB | +18 MB | 35.2 % | 49.6 % |
| guest | 322 MB | 340 MB | +19 MB | 35.4 % | 51.3 % |
| admin | 375 MB | 417 MB | +42 MB | 6.5 % | 34.7 % |

Meeting connected with video arriving on both sides: **59 of 59 checks**. Simulated participants: 560060 requests, **0 errors**. Free system memory: 6414 → 6232 MB.

| Minute | Server RAM | Host RAM | Guest RAM | Admin RAM | Server CPU | Host CPU | Meeting OK |
|---|---|---|---|---|---|---|---|
| 0.3 | 176 | 359 | 326 | 342 | 18.8 % | 38 % | yes |
| 5 | 228 | 357 | 325 | 395 | 17.4 % | 36.8 % | yes |
| 10.1 | 229 | 359 | 327 | 400 | 14.9 % | 32.3 % | yes |
| 15.2 | 231 | 362 | 331 | 406 | 17 % | 34.4 % | yes |
| 20.4 | 232 | 366 | 336 | 410 | 18.3 % | 35.4 % | yes |
| 25 | 232 | 367 | 338 | 413 | 16.1 % | 36.1 % | yes |
| 30.1 | 233 | 372 | 340 | 418 | 16.4 % | 33.6 % | yes |


Reading the trend
- **Server:** grew during the first 5 minutes (the 100 participants' records), then only 228 → 233 MB in 25 minutes
  (≈ 0.2 MB/min = the meeting / connection / log records stored by the in-memory test database). **No leak seen.**
- **Meeting browsers:** +18-19 MB in 30 minutes (≈ 0.6 MB/min). **Admin console:** 395 → 418 MB from minute 5 to 30
  (≈ 0.9 MB/min). Small and steady; 30 minutes is too short to say whether it levels off — **worth a longer test** (e.g.
  8 hours) before leaving an admin console open for days.
- The call never dropped (59/59 checks with video arriving on both sides), 560,060 server requests with **0 errors**.
- Not done: the 60-minute and longer runs (time).

## 4. Checked for
| Problem | Found? | Evidence |
|---|---|---|
| Memory leaks | **No server leak found**; browsers / admin console grew slowly (0.6-0.9 MB/min) in 30 min — needs a longer run | load tests + soak §3 |
| CPU spikes | only under overload (≥ 800 participants) or login bursts | §2, test G |
| Unexpected crashes | **none** (server, browsers, desktop app) | all runs |
| Audio / video disconnections | none in A-F and the soak; after refresh / network loss the call came back in 2-4 s | §1, §3 |
| Socket.IO problems | **not applicable — CloudX does not use Socket.IO** (HTTP polling every 400 ms) | code |
| Database bottlenecks | not measurable here (no MongoDB); the heaviest query patterns are listed in COMPLETE-FEATURE-AUDIT.md §5 | code |
| Delayed notifications | up to ≈ 0.4 s normally (poll interval); 0.2-0.5 s extra at ≥ 800 participants | §2 |
| Failed requests | 0 % up to 300, 0.01 % at 500, 0.15 % at 800, 0.72 % at 1,000 participants | §2 |

## 5. Findings (not fixed — audit only)
1. **Ghost participants for 20 s**: a page that closes without saying goodbye stays "in the meeting" for up to 20 s
   (`ACTIVE_MS`). Live-view and recording requests made in that window also wait for the ghost's consent. Found when
   test scenarios followed each other quickly; the measuring script now waits 25 s between scenarios.
2. **Login bursts block the server** (bcryptjs on the main thread, ≈ 80 ms each).
3. **Overload behaviour**: above ≈ 800 participants on one core, slow polls make the server drop participants.

## Not tested (and why)
- Meetings longer than 30 minutes (the planned 60-minute soak was stopped at 30 minutes for time).
- Real network faults between different machines / TURN; real MongoDB restarts.
- The Windows desktop app on Windows (Electron ran on Linux here; its automated suites passed, see TEST-REPORT.md).
