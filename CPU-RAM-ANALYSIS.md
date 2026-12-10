# CPU & RAM ANALYSIS — CloudX 2.3 (measured 2026-12-03)

## Test machine (every number in this file comes from it)
| | |
|---|---|
| CPU | Intel Xeon @ 2.10 GHz, **2 vCPU** (cloud VM, 1 thread per core) |
| RAM | 7.8 GB |
| GPU | **none** — Chromium draws everything in software (Xvfb virtual screen); this makes browser CPU HIGHER than on a PC with a graphics chip |
| OS | Ubuntu 24.04.5, kernel 6.18 · Node.js 22.23.5 · Chromium 1243 (Playwright build) · Electron 37.2.0 (desktop app) |
| Camera / mic | Chromium's fake devices: 640×480 video (what CloudX asks for with `video:true`) + a test tone |
| Database | **NOT MongoDB** — see "Database" below |
| Code | CloudX 2.3 exactly as delivered (`CloudX-final-2.3.zip`), measuring scripts in `tests/perf/` |

## How it was measured
- **Memory = PSS** (Proportional Set Size, `/proc/<pid>/smaps_rollup`). Memory that Chrome processes or libraries share is
  divided between them, so adding the processes of one browser does **not** count shared memory twice. (The earlier
  `RESOURCE-USAGE.md` used RSS and therefore over-counted Chrome by roughly 2×; this file replaces those numbers.)
- **CPU = % of ONE core** (100 % = one core fully busy; this machine has 2 cores = 200 % maximum), computed from
  `utime+stime` with the real elapsed time between readings, sampled every second.
- Each browser scenario: 30 s of sampling after everything was connected; each server load step: 40 s (30 s for the
  dashboard test) after all simulated users had joined and settled.
- **Server** = the real `backend/server.js` (Node.js), in its own process. **Client** = each participant / the admin
  is a separate Chromium (like separate computers), measured as a whole process tree.

## Database
MongoDB could **not** be run on this machine: the built-in database (`mongodb-memory-server`) must download the MongoDB
binary from fastdl.mongodb.org, and this test machine's network policy refuses it (HTTP 403). No other MongoDB binary was
available. So all tests used the project's own in-memory test database (`tests/harness.js`): the REAL server code, but
queries answered from JavaScript arrays inside the server process. Consequences:
- **MongoDB's own RAM / CPU is NOT measured** (typical small-database figures are given as estimates in
  HARDWARE-COMPATIBILITY.md and clearly marked).
- The server RAM figures below **include** the stored data (it lives inside the server process in this setup).
- The stand-in scans arrays (no indexes), so database-heavy endpoints are, if anything, measured pessimistically.

## Server alone, one user, browser scenarios (real Chromium)
| # | Scenario | Server RAM avg (MB) | Server CPU avg / peak (%) | Browsers RAM total avg (MB) | Browsers CPU total avg (%) | Per browser: RAM avg MB / CPU avg% / CPU peak% | All RAM (MB) |
|---|---|---|---|---|---|---|---|
| 1 | One user logged in (dashboard open) | 86 | 0.3 / 4.9 | 402 | 1.1 | user: 402 / 1.1 / 10.7 | 488 |
| 2 | Two users in one meeting, camera + mic OFF | 91 | 1.2 / 1.9 | 620 | 11 | host-PERF0001: 327 / 5.5 / 13.4 ; guest-PERF0001: 293 / 5.5 / 14.4 | 711 |
| 3 | Two users, camera + microphone ON | 96 | 1.3 / 5.7 | 744 | 77.2 | host-PERF0001: 389 / 38.3 / 45.8 ; guest-PERF0001: 355 / 38.9 / 48.4 | 840 |
| 4 | Two users, camera + mic ON + host shares the screen | 98 | 1.1 / 2 | 811 | 93 | host-PERF0001: 431 / 48.5 / 55.8 ; guest-PERF0001: 380 / 44.5 / 48.6 | 909 |
| 5 | Meeting (cam+mic) + Super Admin dashboard open | 131 | 1.2 / 4.7 | 920 | 68.8 | host-PERF0001: 358 / 34.1 / 41.9 ; guest-PERF0001: 322 / 33.6 / 37.8 ; admin: 240 / 1.1 / 6.6 | 1051 |
| 6 | Meeting (cam+mic) + Super Admin live view of both cameras | 133 | 1.3 / 1.9 | 955 | 85.6 | host-PERF0001: 363 / 37.8 / 46.9 ; guest-PERF0001: 331 / 38.1 / 47.7 ; admin: 261 / 9.7 / 14.5 | 1088 |
| 7 | Meeting (cam+mic) + recording | 134 | 1.4 / 3.9 | 1245 | 116.4 | host-PERF0001: 883 / 75.3 / 89.3 ; guest-PERF0001: 362 / 41.1 / 46.9 | 1379 |
| 8 | ALL: cam+mic + screen share + live view + recording + admin | 135 | 1.6 / 3.6 | 1514 | 151.5 | host-PERF0001: 898 / 92.6 / 109.2 ; guest-PERF0001: 358 / 49.4 / 58.3 ; admin: 258 / 9.5 / 14.1 | 1649 |
| 9 | 2 meetings (4 people, cam+mic) + admin watching both | 141 | 2.6 / 4.9 | 1472 | 158.9 | host-PERF0001: 329 / 36.9 / 41.8 ; guest-PERF0001: 296 / 36.3 / 41.1 ; host-PERF0002: 300 / 37 / 43.3 ; guest-PERF0002: 299 / 36.5 / 40.4 ; admin: 248 / 12.2 / 16.3 | 1613 |
| 10 | 3 meetings at once (6 browsers, cam+mic) | 144 | 2.5 / 4.4 | 1733 | 178.8 | host-PERF0001: 318 / 30.8 / 35.4 ; guest-PERF0001: 283 / 29.4 / 32.5 ; host-PERF0002: 283 / 28.7 / 33.8 ; guest-PERF0002: 282 / 29.2 / 33.6 ; host-PERF0003: 283 / 30.9 / 36.2 ; guest-PERF0003: 284 / 29.8 / 33.7 | 1877 |
| 11 | 2 meetings, each recording at the same time | 146 | 1.5 / 2.8 | 2354 | 188.3 | host-PERF0001: 927 / 61.3 / 77.1 ; guest-PERF0001: 305 / 29 / 33.1 ; host-PERF0002: 818 / 67.8 / 87 ; guest-PERF0002: 304 / 30.2 / 35 | 2500 |

| # | Scenario | WebRTC per browser: up kbit/s (audio+video) / down kbit/s / connections |
|---|---|---|
| 1 | One user logged in (dashboard open) | — |
| 2 | Two users in one meeting, camera + mic OFF | host-PERF0001: up 0 (0+0) / down 0 / 1 |
| 3 | Two users, camera + microphone ON | host-PERF0001: up 531.5 (24.8+506.6) / down 530.2 / 1; guest-PERF0001: up 530.2 (23.7+506.5) / down 531.5 / 1 |
| 4 | Two users, camera + mic ON + host shares the screen | host-PERF0001: up 996.6 (32+964.6) / down 537.1 / 1; guest-PERF0001: up 537.1 (30.5+506.7) / down 996.6 / 1 |
| 5 | Meeting (cam+mic) + Super Admin dashboard open | host-PERF0001: up 525 (19.6+505.4) / down 527.2 / 1 |
| 6 | Meeting (cam+mic) + Super Admin live view of both cameras | host-PERF0001: up 706.4 (27.4+679.1) / down 531.8 / 2; guest-PERF0001: up 709.5 (26.1+683.4) / down 531.8 / 2; admin: up 0 (0+0) / down 351.7 / 2 |
| 7 | Meeting (cam+mic) + recording | host-PERF0001: up 533.9 (26.8+507.1) / down 529 / 1 |
| 8 | ALL: cam+mic + screen share + live view + recording + admin | host-PERF0001: up 1152.9 (32.3+1120.6) / down 525.1 / 2; guest-PERF0001: up 697.4 (28.1+669.3) / down 979.7 / 2; admin: up 0 (0+0) / down 347.5 / 2 |
| 9 | 2 meetings (4 people, cam+mic) + admin watching both | host-PERF0001: up 696.7 (27.4+669.3) / down 515.8 / 2; admin: up 0 (0+0) / down 697.6 / 4 |
| 10 | 3 meetings at once (6 browsers, cam+mic) | host-PERF0001: up 524 (25.7+498.2) / down 526.4 / 1 |
| 11 | 2 meetings, each recording at the same time | host-PERF0001: up 335.3 (28.2+307.1) / down 470.5 / 1 |

Per process type — Two users, camera + microphone ON:
| Process | RAM avg (MB) | CPU avg (%) | CPU peak (%) |
|---|---|---|---|
| host-PERF0001 / browser | 109 | 1.6 | 2.8 |
| server / node | 96 | 1.3 | 5.7 |
| guest-PERF0001 / browser | 76 | 1.6 | 3.7 |
| host-PERF0001 / renderer | 50 | 6.5 | 23.7 |
| guest-PERF0001 / renderer | 49 | 6.7 | 23.7 |
| host-PERF0001 / gpu | 31 | 9.6 | 12.8 |
| guest-PERF0001 / gpu | 31 | 9.6 | 11.8 |
| host-PERF0001 / utility:NetworkService | 26 | 2.1 | 2.8 |
| guest-PERF0001 / utility:NetworkService | 26 | 2.2 | 3 |
| host-PERF0001 / utility:AudioService | 25 | 4.4 | 5.6 |
| guest-PERF0001 / utility:AudioService | 25 | 4.5 | 5.9 |
| host-PERF0001 / utility:VideoCaptureService | 24 | 1 | 1.9 |
| guest-PERF0001 / utility:VideoCaptureService | 24 | 1 | 1.9 |
| host-PERF0001 / zygote | 10 | 0 | 0 |
| guest-PERF0001 / zygote | 10 | 0 | 0 |
| host-PERF0001 / utility:StorageService | 7 | 0 | 0 |
| guest-PERF0001 / utility:StorageService | 7 | 0 | 0 |

Per process type — ALL: cam+mic + screen share + live view + recording + admin:
| Process | RAM avg (MB) | CPU avg (%) | CPU peak (%) |
|---|---|---|---|
| host-PERF0001 / renderer | 223 | 23.4 | 83.2 |
| server / node | 135 | 1.6 | 3.6 |
| host-PERF0001 / browser | 106 | 4.1 | 5.7 |
| guest-PERF0001 / browser | 68 | 1.4 | 3.3 |
| admin / browser | 66 | 0.4 | 2.2 |
| guest-PERF0001 / renderer | 55 | 10.2 | 34.3 |
| admin / renderer | 40 | 1.9 | 8 |
| guest-PERF0001 / gpu | 32 | 10.1 | 11.5 |
| host-PERF0001 / gpu | 31 | 9.4 | 12.6 |
| admin / gpu | 27 | 2.4 | 3.7 |
| host-PERF0001 / utility:NetworkService | 23 | 2.4 | 3.6 |
| guest-PERF0001 / utility:NetworkService | 23 | 2.2 | 3.3 |
| host-PERF0001 / utility:AudioService | 23 | 5.6 | 6.9 |
| guest-PERF0001 / utility:AudioService | 23 | 4.3 | 5.8 |
| admin / utility:NetworkService | 23 | 0.8 | 1.7 |
| host-PERF0001 / utility:VideoCaptureService | 22 | 0.9 | 1.6 |
| guest-PERF0001 / utility:VideoCaptureService | 22 | 0.9 | 2 |
| host-PERF0001 / zygote | 9 | 0 | 0 |
| guest-PERF0001 / zygote | 9 | 0 | 0 |
| admin / zygote | 9 | 0 | 0 |
| host-PERF0001 / utility:StorageService | 6 | 0 | 0 |
| guest-PERF0001 / utility:StorageService | 6 | 0 | 0 |
| admin / utility:StorageService | 6 | 0 | 0 |


Notes
- "Per browser" = the whole Chromium process tree of that participant (browser, renderer, GPU, network, audio, video
  capture, storage and zygote processes).
- The per-process tables show the **average per process of that type** (a browser may have 2-3 renderers).
- With camera + mic ON, about 38 % of one core per participant is spent on capturing, encoding and decoding video and
  audio (VP8/Opus in software); the CloudX page itself (renderer) uses ~6-7 %.
- **Recording** is the single most expensive feature: the recording participant's browser goes from ~360 MB / 38 % to
  **~880-930 MB / 61-93 %** (canvas composition of both videos at 15 fps + WebM encoding + upload).
- Screen sharing adds ~45 MB and ~10 % CPU to the sharing participant and ~25 MB / ~6 % to the receiver.
- The Super Admin console costs the admin's browser ~240-260 MB; ~1 % CPU while only the dashboard is open, ~10-12 %
  while watching live cameras (decoding 2-4 small video streams).
- The server stays at **1-3 % CPU and 90-150 MB** in every real-browser scenario: video and sound never pass through it.

## Server under load (simulated participants, no browsers)
Each simulated participant sends exactly what a meeting page sends (signaling poll every 400 ms, monitoring / recording
state every 2 s, meeting heartbeat 10 s, presence heartbeat 25 s, the WebRTC set-up messages, a chat message per
minute); each has its own IP address. The load generator ran on the same 2-core machine (its CPU is shown) — on a
real server the whole machine would be available to the CloudX server, so these capacities are conservative.

### meeting users (final/load.txt)
| Users | Meetings | Server RAM avg/peak (MB) | Server CPU avg/peak (% of 1 core) | Load generator CPU avg (%) | Requests/s | Server in / out (KB/s) | Main poll p50 / p95 / p99 / max (ms) | Errors |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 58 / 66 | 0.3 / 3.9 | 0.7 | — | — / — | — / — / — / — | —  |
| 2 | 1 | 58 / 61 | 1.2 / 2 | 1.2 | 6.2 | 2.6 / 4.4 | 2.1 / 2.9 / 5.7 / 7.7 | 0 (0 %)  |
| 5 | 2.5 | 70 / 74 | 2.6 / 5.9 | 1.8 | 15.7 | 6.4 / 11.1 | 2 / 3.5 / 5.1 / 7.9 | 0 (0 %)  |
| 10 | — | 84 / 93 | 4 / 8.9 | 2.5 | 31.2 | 12.8 / 22.2 | 1.7 / 3.5 / 5.5 / 11.1 | 0 (0 %)  |
| 20 | 10 | 96 / 98 | 6 / 10.8 | 3.1 | 62.7 | 25.8 / 44.5 | 1.3 / 2.5 / 4.9 / 17.9 | 0 (0 %)  |
| 30 | 15 | 90 / 98 | 8.6 / 21.7 | 3.6 | 93.9 | 38.7 / 66.6 | 1.3 / 3.5 / 7.1 / 34.7 | 0 (0 %)  |
| 50 | — | 98 / 99 | 11.4 / 17.8 | 5 | 156.5 | 64.6 / 111 | 1.1 / 3.2 / 5.5 / 17.9 | 0 (0 %)  |
| 100 | 50 | 106 / 113 | 18.4 / 24.7 | 7 | 313.1 | 129.1 / 222 | 1.2 / 4.9 / 8.3 / 23.2 | 0 (0 %)  |
| 200 | 100 | 127 / 129 | 31 / 40.4 | 11.2 | 626.2 | 259.4 / 444.1 | 2 / 7.9 / 14.3 / 43.6 | 2 (0.01 %) {"signal.poll:network/timeout": 1, "monitor.state:network/timeout": 1} |
| 300 | 150 | 169 / 179 | 44.8 / 56 | 15.1 | 940.1 | 390.2 / 666.9 | 3.6 / 13.1 / 20.7 / 70.3 | 0 (0 %)  |
| 500 | 250 | 201 / 201 | 67.6 / 86.3 | 21.4 | 1573.3 | 654.2 / 1116.3 | 6.9 / 22.7 / 32.5 / 166.9 | 8 (0.01 %) {"signal.poll:network/timeout": 6, "monitor.state:network/timeout": 2} |
| 0 (after all left, 70 s) | 0 | 74 / 74 | 0.1 / 1 | — | — | — / — | — / — / — / — | —  |











### meeting users + Super Admin console polling (final/load-high-admin.txt)
| Users | Meetings | Server RAM avg/peak (MB) | Server CPU avg/peak (% of 1 core) | Load generator CPU avg (%) | Requests/s | Server in / out (KB/s) | Main poll p50 / p95 / p99 / max (ms) | Errors |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 93 / 101 | 0.7 / 7.8 | 0.8 | — | — / — | — / — / — / — | —  |
| 100 | 50 | 135 / 137 | 20.9 / 31.5 | 8.3 | 312.4 | 128.8 / 268.1 | 1.4 / 4.6 / 7.4 / 20.5 | 0 (0 %)  |
| 300 | 150 | 211 / 213 | 44.2 / 71.7 | 15.2 | 938.6 | 389 / 730.9 | 3.8 / 13.9 / 22.5 / 50.1 | 0 (0 %)  |
| 500 | 250 | 234 / 235 | 68.4 / 99.9 | 23 | 1575.7 | 656.5 / 1201.4 | 8.6 / 36.4 / 68 / 440.3 | 9 (0.01 %) {"monitor.state:network/timeout": 7, "signal.poll:network/timeout": 2} |
| 800 | 400 | 272 / 278 | 99 / 106.5 | 36.2 | 2406.3 | 1002.5 / 1817.1 | 53.4 / 225.4 / 269.3 / 8069.2 | 148 (0.15 %) {"signal.poll:network/timeout": 60, "monitor.state:network/timeout": 81, "meetings.heartbeat:network/timeout": 6, "signal.post:network/timeout": 1} |
| 1000 | 500 | 302 / 304 | 100.9 / 111.2 | 35.7 | 2642.3 | 1106.4 / 2016.5 | 94.3 / 346.4 / 548.8 / 20128.9 | 778 (0.72 %) {"signal.poll:network/timeout": 212, "presence.heartbeat:network/timeout": 25, "meetings.heartbeat:network/timeout": 84, "monitor.state:network/timeout": 323, "meetings.heartbeat:404": 11, "signal.post:network/timeout": 19, "monitor.state:403": 106} |
| 0 (after all left, 70 s) | 0 | 123 / 125 | 0.3 / 2 | — | — | — / — | — / — / — / — | —  |






### dashboard users (20 past meetings each) (final/load-dashboard.txt)
| Users | Meetings | Server RAM avg/peak (MB) | Server CPU avg/peak (% of 1 core) | Load generator CPU avg (%) | Requests/s | Server in / out (KB/s) | Main poll p50 / p95 / p99 / max (ms) | Errors |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 63 / 71 | 0.4 / 4.9 | 0.7 | — | — / — | — / — / — / — | —  |
| 10 | — | 74 / 77 | 2.8 / 7.9 | 1 | 3.6 | 1.4 / 4.5 | 8.6 / 13.2 / 16.3 / 21 | 0 (0 %)  |
| 50 | — | 98 / 107 | 12.1 / 20.7 | 2.2 | 18.6 | 7.4 / 23 | 7.4 / 14.3 / 20.4 / 30.5 | 0 (0 %)  |
| 100 | — | 112 / 115 | 22.1 / 31.6 | 3 | 37.9 | 15.2 / 46.6 | 7.2 / 15.4 / 24.3 / 32.7 | 0 (0 %)  |
| 200 | — | 117 / 117 | 38.8 / 51.3 | 3.7 | 75 | 29.9 / 92.4 | 7.1 / 18 / 26 / 66.9 | 0 (0 %)  |
| 400 | — | 123 / 131 | 74.4 / 96.5 | 5.3 | 150.6 | 60.2 / 185.4 | 13.3 / 57.1 / 92.3 / 310.8 | 0 (0 %)  |
| 0 (after all left, 70 s) | 0 | 76 / 76 | 0 / 0 | — | — | — / — | — / — / — / — | —  |







How to read it
- **Per meeting participant the server needs ≈ 0.18 % of one core and ≈ 0.3 MB RAM**, and receives ≈ 3.1 requests/s.
- The Node.js server uses **one CPU core**. It reached 100 % of that core at about **800 participants (400 meetings)**.
- **Dashboard users are more expensive per person than meeting participants**: the dashboard asks for its statistics
  every 3 s and each answer runs several database queries (≈ 7 ms each vs ≈ 1-2 ms for a signaling poll), so 400 open
  dashboards cost ≈ 74 % of a core — about the same as 400 meeting participants with only an eighth of the requests.
- The Super Admin console adds little at normal size (admin answers 2-38 ms up to 300 users, ≤ 234 ms at 500), but its
  user list is the slowest admin answer under heavy load (p50 0.4 s / p95 7.5 s at 800 users, p50 7 s at 1,000).
- After everyone left, the server went back to ~0 % CPU; its memory stayed ~16-30 MB higher than at the start because
  the stand-in database keeps the new meeting / connection / log records in the process (expected; with MongoDB they
  would be in the database). No growth while idle.
