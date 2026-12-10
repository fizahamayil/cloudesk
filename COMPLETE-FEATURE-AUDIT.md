# COMPLETE FEATURE & RESOURCE AUDIT — CloudX 2.3 (2026-12-03)

Independent of, and in addition to, PERFORMANCE-REPORT.md. **No application code was changed for this audit**; the
measuring tools are in `tests/perf/` (they only start the app and read `/proc`).
Machine: Intel Xeon 2.1 GHz, 2 vCPU, 7.8 GB RAM, no GPU, Ubuntu 24.04, Node.js 22, Chromium 1243, Electron 37.2.0.
Memory = PSS (shared memory not double-counted), CPU = % of one core. Database = in-memory test stand-in
(MongoDB could not be downloaded here), so **database CPU / RAM is not measured**; database *operations* are counted
from the code and *data sizes* are measured from the stored records.

Sources of the numbers: **[B#]** browser scenario # (CPU-RAM-ANALYSIS.md), **[L]** server load test, **[D]** dashboard
load test, **[S-x]** stress test x, **[T]** an existing automated suite sampled from outside, **[code]** code review.

## 1. Feature by feature
| # | Feature | Client RAM / CPU | Server CPU / RAM | Network | Database operations | Storage |
|---|---|---|---|---|---|---|
| 1 | Login / registration / authentication | login page ≈ 400 MB browser, ≈ 1 % [B1] | **≈ 80 ms of CPU per password check** (bcryptjs, pure JS, main thread): max ≈ 12.5 logins / s; 200 simultaneous logins took 15.6 s, all OK [S-G] | ≈ 1 KB per login | 1 user lookup + 1 session insert + 1 audit line | session ≈ 0.3 KB; audit ≈ 0.3 KB per login |
| 2 | User dashboard | ≈ 400 MB / ≈ 1 % [B1] | **≈ 0.19 % of a core per open dashboard** (stats every 3 s, ≈ 7 ms each) [D] | ≈ 1.2 kbit/s up, 3.7 down [D] | **≈ 13 queries per refresh** (global stale-meeting check, last 20 meetings, ALL meetings of the user, 5 rooms, 5 report lookups) [code] | none |
| 3 | Meeting creation / joining | — | create: 1 insert + audit; join: in memory | < 10 KB | Room insert, Meeting insert | room ≈ 0.2 KB, meeting record ≈ 0.2 KB [L] |
| 4 | Meeting itself (signaling, presence, heartbeats) | ≈ 295-330 MB, ≈ 5.5 % without media [B2] | **≈ 0.18 % CPU and ≈ 0.3 MB per participant** [L] | ≈ 10 kbit/s up + 18 kbit/s down to the server [L] | heartbeat 10 s: 2 ops; presence 25 s: ≈ 3-4 ops; signaling: none (memory) | connection record ≈ 0.56 KB per page opened |
| 5 | Camera + microphone | **+ ≈ 60 MB and + ≈ 32 % CPU** per participant (≈ 355-390 MB, ≈ 38 %) [B3] | none | **≈ 531 kbit/s each way** (video 507 + audio 24) [B3] | none | none |
| 6 | Screen sharing | sharer + ≈ 45 MB / + ≈ 10 %, viewer + ≈ 25 MB / + ≈ 6 % [B4] | none | sharer up ≈ 1.0 Mbit/s [B4] | none | none |
| 7 | Chrome Access (Browser Access) + extension | 2 browsers with extension ≈ 886 MB / ≈ 69 % together during the access test; the extension process ≈ 42 MB / ≈ 1 % [T e2e-meeting] | access API + sweep (see §4) | live tab picture via WebRTC (not separated) | 1 query every 1.5 s server-wide (access sweep) + per request | activity report: PDF + screenshots, 11-224 KB per session in tests, at most 150 shots × 1.5 MB |
| 8 | Desktop Access (desktop app) | app ≈ 416 MB avg / 547 MB peak, ≈ 43 % avg during the test [T e2e-desktop-app] | as Chrome Access | screen picture via WebRTC (not separated) | as Chrome Access | activity report as above |
| 9 | Chat and notifications | negligible | one signaling message each | < 1 KB per message | none (memory, last 200 messages per meeting) | not stored |
| 10 | File sharing | **does not exist in CloudX** | — | — | — | — |
| 11 | Socket.IO | **not used** — CloudX uses HTTP polling (see §5) | — | — | — | — |
| 12 | Activity reports (PDF) | download / view only | PDF built once per access session | 11-224 KB per report (tests) | 1 report record | **never deleted automatically** (see §3, §5) |
| 13 | Admin dashboard (users, overview) | admin browser ≈ 240 MB, ≈ 1 % [B5] | small: 2-38 ms per admin request up to 300 users; user list 0.4 s at 800 users [L] | small | users list: **whole users + open-connections collections every 8 s**; overview: users + connections + rooms count + 3,000 log lines every 8 s [code] | none |
| 14 | Super Admin controls (end meeting, remove, lock, settings, suspend, roles) | — | end meeting API 3 ms; pages leave within ≈ 3.8 s [S-F] | tiny | 1-3 ops each + audit line | audit ≈ 0.3 KB each |
| 15 | Live meeting monitoring | admin + ≈ 20 MB, ≈ 10-12 % while watching [B6, B9]; each watched participant + ≈ 175 kbit/s upload | 1 % (signaling only) | admin ≈ 350 kbit/s per meeting watched [B6] | in memory + 1 record per request | monitor record ≈ 0.5 KB |
| 16 | Recording | **recording browser ≈ 880-930 MB (+ ≈ 520 MB) and ≈ 61-93 % CPU (+ ≈ 25-55 %)** [B7, B8, B11] | ≈ 1 % + disk writes | **≈ 0.56 Mbit/s upload** per recording [B7] | 1 record, updated every 5 chunks | **≈ 250 MB per recording hour** (measured), up to ≈ 405 MB (code cap 900 kbit/s) |
| 17 | Meeting history | part of the dashboard | see #2 | — | see #2 | ≈ 0.2 KB per meeting per participant |
| 18 | Account suspension / restrictions | — | in-memory check on every request (no DB cost) | — | 1 update | — |
| 19 | Sessions, audit log, system data, retention | admin page only | audit insert ≈ fire-and-forget; log search loads ≤ 5,000 lines | — | 1 insert per event | audit line ≈ 0.32 KB; session ≈ 0.3 KB |
| 20 | Windows desktop application (Electron) | ≈ 260-416 MB avg in the app suites [T] | same as a browser user | same as a browser user | — | settings.json (< 1 KB) |
| 21 | Website + desktop app at the same time | app ≈ 262 MB / 19 % + Chrome ≈ 550 MB / 36 % during the hand-off test [T e2e-app-handoff] | — | — | — | — |
| 22 | Online presence (admin users list) | — | heartbeat every 25 s per open page | < 1 kbit/s | ≈ 3-4 ops per heartbeat; sweep every 10 s | connection records, deleted after 30 days |
| 23 | Cookie settings (2.3.1, see COOKIE-CONSENT-*.md) | negligible | 1 request per page view | ≈ 2 KB per page view | 1 update when the choice changes | one 90-byte cookie + one localStorage entry |

## 2. Combined features (real browsers, one machine) [B#]
| Combination | Total RAM (server + all browsers) | Total CPU (all) | Heaviest single program |
|---|---|---|---|
| Meeting + camera + microphone | 840 MB | 79 % | each participant ≈ 389 MB / 38 % |
| Meeting + screen sharing | 909 MB | 94 % | sharer 431 MB / 49 % |
| Meeting + Browser Access (Chrome Access suite, 2 browsers + extension, whole run) | ≈ 1,013 MB (886 + 127 server+driver) | ≈ 75 % avg (browsers peak 146 %) | browsers together |
| Meeting + admin dashboard | 1,051 MB | 70 % | admin 240 MB / 1 % |
| Meeting + live monitoring | 1,088 MB | 87 % | admin 261 MB / 10 % |
| Meeting + recording | 1,379 MB | 118 % | **recording browser 883 MB / 75 %** |
| Meeting + live monitoring + recording (+ screen share + admin) | **1,649 MB** | **153 %** | **recording browser 898 MB / 93 %** |
| 2 meetings + Super Admin watching both | 1,613 MB | 162 % | admin 248 MB / 12 % |
| 2 meetings, both recording | **2,500 MB** | 190 % (machine saturated) | 2 recording browsers ≈ 820-930 MB / 61-68 % each |
| Website + desktop app (hand-off test) | ≈ 950 MB (app 262 + Chrome 550 + server/driver 139) | ≈ 61 % | Chrome |

**Most resource-consuming combination: meeting + recording** (alone it adds ≈ 520 MB and ≈ 40 % of a core to one
browser); with everything on (screen share + live monitoring + recording) one browser reaches ≈ 0.9 GB and ≈ 1 core.

## 3. Storage
Measured record sizes (stored JSON in the test database ≈ MongoDB BSON size, without indexes) [L]:
| Data | Size |
|---|---|
| User account | ≈ 0.17 KB |
| Meeting record (per participant per meeting) | ≈ 0.21 KB |
| Online-status connection record (per page opened) | ≈ 0.56 KB |
| Audit / system log line | ≈ 0.32 KB |
| Login session | ≈ 0.3 KB (estimate from the fields) |
| Recording | **≈ 250 MB per hour** (measured: 2.17 MB in 30.9 s) |
| Activity report (PDF + screenshots) | 11-224 KB per access session in tests (avg ≈ 66 KB, 58 reports); worst case 150 × 1.5 MB |
| Temporary files | none found: recordings are written straight into their final file; report screenshots stay in the report folder |
| Cache | none on the server (pages are sent with ETag + no-cache: browsers re-check and get "304 Not Modified") |

**Growth projection** (NOT measured — calculated from the sizes above) for 50 active users, each 2 meetings of 30 min
a day, 10 page openings, 10 log lines, 5 Chrome/Desktop Access sessions a day across all users, and 1 hour of recording a day:
| Data | 1 day | 1 week | 1 month | Cleaned up automatically? |
|---|---|---|---|---|
| Meetings history | 21 KB | 0.15 MB | 0.6 MB | **no** (kept forever) |
| Connection records | 280 KB | 2 MB | 8.4 MB | **yes**, after 30 days (tested) |
| Logs | 160 KB | 1.1 MB | 4.8 MB (kept 90 days by default) | **yes**, retention policy (tested) |
| Sessions | 15 KB | 0.1 MB | 0.45 MB | **yes**, 7 days after expiry |
| Activity reports | 0.33 MB | 2.3 MB | 10 MB | **no** (never deleted) |
| Recordings | 250 MB | 1.75 GB | 7.5 GB (kept 30 days by default) | **yes**, retention policy (tested: record + file deleted) |
Recordings dominate storage by far (≈ 99 %).

Clean-up checks: retention deleted old log lines and old recordings including their files (admin-monitoring test,
98/98); admin "Delete" removes record + file (tested); refused / unanswered recordings create no file; a recording that
fails with no video leaves an empty 0-byte file until retention removes it [code]; connection history older than 30 days
is deleted hourly [code + existing presence tests]; **activity reports and meeting history are never cleaned up** [code].

## 4. Background processes and timers
Processes (measured averages, per process of that type):
| Process | Purpose | RAM | CPU | Essential? | Safe optimisation? |
|---|---|---|---|---|---|
| node (backend/server.js) | the whole CloudX server | 58-302 MB (idle → 1,000 users) | 0.3 % idle; ≈ 0.18 % per participant | yes | see §5 |
| mongod | database | not measured (est. 0.3-1 GB) | not measured | yes | — |
| Chrome "browser" process | browser shell | ≈ 70-110 MB | 1-4 % | yes | — |
| Chrome renderer (the CloudX page) | page + WebRTC + recording composition | ≈ 50 MB (meeting) → ≈ 220 MB (recording) | 6-7 % → ≈ 23 % avg / 83 % peak while recording | yes | recording composition (§5) |
| Chrome GPU process | drawing / video (software here) | ≈ 31 MB | ≈ 10 % | yes | hardware graphics lower it |
| Chrome AudioService / VideoCaptureService / NetworkService / StorageService | mic, camera, network, storage | ≈ 25 / 24 / 26 / 7 MB | ≈ 4.5 / 1 / 2 / 0 % | yes during meetings | — |
| Chrome extension process (CloudDesk extension) | Chrome Access | ≈ 35-46 MB | ≈ 1 % | only for Chrome Access | — |
| Electron (desktop app): main, renderer, GPU, utility, input worker | the desktop app | ≈ 260-416 MB together | ≈ 19-43 % during tests | yes for desktop users | — |

Server timers [code]:
| Timer | Every | Work | Essential? | Optimisable? |
|---|---|---|---|---|
| access sweep | **1.5 s** | 1 database query of open access sessions — even with nobody online | yes (expiry of requests) | yes: only run while a session is open |
| live / monitoring / recording sweep | 1 s | memory only | yes | — |
| presence sweep | 10 s | 1 query for silent connections | yes | — |
| stale meeting clean-up | 15 s | 1 query; **the same clean-up also runs inside every dashboard refresh** | yes, once | remove the duplicate (§5) |
| API rate-limit / auth / session caches clean-up | 1-10 min | memory | yes | — |
| retention + connection history clean-up | 1 h | delete queries | yes | — |
| forget unused signaling rooms | 10 min | memory | yes | — |
Page timers: meeting page polls signaling every **400 ms** and monitoring / recording state every **2 s**, meeting
heartbeat 10 s, presence 25 s; dashboard statistics every **3 s**; admin console 1-8 s (only while open). Chrome Access
sync (5 s), echo-guard (50 ms) and the admin live-view track sync (500 ms) only run while that feature is in use.

## 5. Bottlenecks and optimisations (NOT changed — proposals only)
| # | Problem | Evidence | Impact | Recommended solution | Expected improvement |
|---|---|---|---|---|---|
| 1 | Signaling by HTTP polling every 400 ms (+ state poll 2 s), no WebSocket / Socket.IO | 3.1 requests / s per participant, ≈ 96 % of all server requests [L]; server core full at ≈ 800 participants | server CPU, mobile battery, delay of notifications (up to 400 ms + queue) | push messages with WebSocket or Server-Sent Events, keep a slow poll as fallback | requests per participant from ≈ 3.1 / s to ≈ 0.1 / s (heartbeats); server capacity several times higher (not measured) |
| 2 | Password hashing blocks the server | ≈ 12.5 logins / s; 200 logins = 15.6 s; other requests wait meanwhile [S-G] | login storms freeze meetings for seconds | use native `bcrypt` or run hashing in a worker thread | other requests no longer wait (not measured) |
| 3 | Dashboard statistics every 3 s with ≈ 13 queries, loading ALL of a user's meetings, + duplicate global stale-meeting clean-up | ≈ 7 ms per call, 0.19 % CPU per open dashboard [D] | dashboards cost as much as meetings | refresh every 15-30 s or on change; aggregate in the database; remove the duplicate clean-up | ≈ 5-10× less dashboard load (arithmetic: 3 s → 15-30 s) |
| 4 | Closed pages count as "in the meeting" for 20 s | found in this audit: live view / recording requests waited for a "ghost" participant; 1,000-user test dropped slow participants | consent requests may not start for up to 20 s after someone reloads | send `peer-left` on page close (sendBeacon) and leave consent lists to people who answered recently | requests start at once (not measured) |
| 5 | One admin viewer per meeting | code: a second admin's video offer replaces the first's | two admins cannot watch the same meeting | allow one connection per admin on the participant page | — |
| 6 | Admin users list / overview load whole collections every 8 s; logs search loads ≤ 5,000 lines and filters in JavaScript | user list 0.4-7.5 s at 800 users [L] | admin page slow on big installations | paginate / filter in the database, indexes | — |
| 7 | Activity reports and meeting history are never deleted | code (no retention for them) | slow disk growth | add them to the retention policy | bounded storage |
| 8 | Recording composition in the browser (canvas 15 fps + WebM) | + ≈ 520 MB and + 25-55 % CPU on the recording PC [B7] | weak PCs struggle; two recordings on one 2-core PC lowered the bit-rate | lower to 10 fps / 960×360, or record each stream separately | — |
| 9 | Access sweep queries the database every 1.5 s even when idle | code | constant small DB load | run only while an access session is open | — |
| 10 | Memory leaks | server: **none found** (back to ≈ 0 % CPU after everyone left; flat in the 30-min soak). Browsers / admin console: slow growth 0.6-0.9 MB/min in 30 min | admin console left open for days may grow | run an 8-hour soak; check the admin console re-rendering every 3 s | — |

## 6. Final comparison table
| Feature | RAM | CPU | Network | Storage | Status |
|---|---|---|---|---|---|
| Server (idle) | 58-93 MB | 0.3-0.7 % | — | — | Measured |
| Login / authentication | — | ≈ 80 ms per login (blocking) | ≈ 1 KB | 0.6 KB per login | Measured — bottleneck under bursts |
| User dashboard | ≈ 400 MB (browser) | ≈ 1 % client, 0.19 % server per user | ≈ 5 kbit/s | — | Measured — inefficient polling |
| Meeting (no media) | ≈ 300 MB per participant | ≈ 5.5 % client, 0.18 % server | ≈ 28 kbit/s to server | ≈ 0.8 KB per participant | Measured |
| Camera + microphone | + ≈ 60 MB | + ≈ 32 % | ≈ 531 kbit/s each way | — | Measured |
| Screen sharing | + ≈ 45 MB | + ≈ 10 % | ≈ 1 Mbit/s up | — | Measured (1 at a time) |
| Chrome Access + extension | ≈ 886 MB (2 browsers) | ≈ 69 % (2 browsers) | not separated | 11-224 KB report | Measured (suite) |
| Desktop app / Desktop Access | ≈ 260-416 MB | ≈ 19-43 % | not separated | report | Measured (suite) |
| Chat / notifications | negligible | negligible | < 1 KB / message | none | Code review |
| File sharing | — | — | — | — | Not a feature |
| Socket.IO | — | — | — | — | Not used (HTTP polling) |
| Admin dashboard | ≈ 240 MB | ≈ 1 % | small | — | Measured |
| Super Admin controls | — | < 10 ms per action | tiny | 0.3 KB per log line | Measured |
| Live monitoring | + ≈ 20 MB admin | ≈ 10-12 % admin | 0.35 Mbit/s per meeting (admin), + 0.18 up per participant | 0.5 KB | Measured |
| Recording | **+ ≈ 520 MB** | **+ 25-55 %** | 0.56 Mbit/s up | **≈ 250 MB / hour** | Measured — biggest consumer |
| Meeting history | — | in dashboard | — | 0.2 KB per meeting | Measured — never cleaned |
| Suspension / restrictions | — | ≈ 0 (memory check) | — | — | Measured (tests) |
| Audit / sessions / retention | — | small | — | 0.3 KB per line | Measured |
| Activity reports | — | once per session | — | 11-224 KB each | Measured — never cleaned |
| Cookie consent (2.3.1) | negligible | negligible | ≈ 2 KB per page | 1 cookie | Measured (tests) |
| Database (MongoDB) | not measured | not measured | — | see §3 | **Not tested** (could not install) |

## 7. Overall assessment
CloudX 2.3 is light on the **server** (≈ 100-200 MB and a few % CPU for normal use; ≈ 500 people in 250 meetings on one
core before it slows down) because video and sound go directly between participants. The **participant's computer**
carries the real cost: ≈ 0.35-0.4 GB and ≈ 40 % of one (software-only) core per meeting with camera + mic.
**Biggest resource consumers:** (1) **recording** (≈ +0.5 GB and up to a full core on the recording PC, ≈ 250 MB of
disk per hour), (2) **camera + microphone** (video coding on each participant's PC, ≈ 0.53 Mbit/s each way),
(3) on the server, the **400 ms signaling poll** and the **3-second dashboard statistics**, and **password checks**
during login bursts. No memory leak and no crash were found in the tests; the database itself could not be measured here.
