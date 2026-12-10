# NETWORK & BANDWIDTH REPORT — CloudX 2.3 (measured 2026-12-03)

Machine and method: see CPU-RAM-ANALYSIS.md (2 vCPU Xeon VM, Chromium with fake 640×480 camera + test-tone microphone).
Media numbers come from WebRTC `getStats()` inside each browser (bytes sent / received over 20 s); server numbers are
the exact TCP bytes of every HTTP request in the server load test. All browsers ran on one machine (loopback network),
so these are the bit-rates CloudX *sends*, not limited by a real internet line.

## 1. Media between participants (peer-to-peer, never through the server)
| What | Upload per participant | Download per participant | Measured in |
|---|---|---|---|
| Camera + microphone (1:1 meeting) | **531 kbit/s** (video 507 + audio 24) | 531 kbit/s | browser scenario 3 |
| Microphone only (camera off) | ≈ 25-30 kbit/s (audio part of every scenario) | same | scenarios 3-11 |
| Camera off + mic off | 0 kbit/s | 0 kbit/s | scenario 2 |
| + Screen sharing (sharer) | **≈ 997 kbit/s** (+ ≈ 460 kbit/s for the screen) | receiver downloads ≈ 997 kbit/s | scenario 4 |
| + Super Admin live view (each participant who allowed it) | **+ ≈ 175 kbit/s** (706 vs 531; capped at 250 kbit/s, half resolution) | — | scenario 6 |
| Super Admin watching one meeting (2 cameras) | — | **≈ 350 kbit/s** | scenario 6 |
| Super Admin watching two meetings (4 cameras) | — | **≈ 698 kbit/s** | scenario 9 |
| Admin live view: sound | **0** (no audio part exists; the server refuses one) | 0 | scenario 6, test suites |

Meetings hold at most 2 people, so a participant never sends more than one copy of its camera (plus one small copy per
admin viewer). Real webcams with more detail / movement can use more: WebRTC raises or lowers the rate with the line.

## 2. Recording
| What | Measured | Per hour |
|---|---|---|
| One recording (both videos side by side + both voices, WebM, upload from the recording browser to the server) | **563 kbit/s** (2.17 MB in 30.9 s) | **≈ 250 MB** |
| Two recordings at the same time (2 meetings) on this 2-core machine | 506 kbit/s together (≈ 253 each) | ≈ 115 MB each |
The second line is lower because both recording browsers were short of CPU on this small machine (the recorder then
produces fewer frames) — the upper limit set in the code is 900 kbit/s per recording (≈ 405 MB per hour).

## 3. Traffic to and from the CloudX server (HTTP only)
| Per user | To the server | From the server | Requests |
|---|---|---|---|
| Meeting participant | **≈ 10 kbit/s** (1.29 KB/s) | **≈ 18 kbit/s** (2.22 KB/s) | ≈ 3.1 per second |
| Dashboard open | ≈ 1.2 kbit/s | ≈ 3.7 kbit/s | ≈ 0.38 per second |
| Super Admin console (live meetings list every 3 s + overview + users every 8 s) | small | grows with the number of users / meetings listed | ≈ 0.6 per second |

Server totals (measured, scale in a straight line with participants):
| Participants | Into the server | Out of the server |
|---|---|---|
| 100 | 129 KB/s (≈ 1.0 Mbit/s) | 222 KB/s (≈ 1.8 Mbit/s) |
| 300 | 390 KB/s (≈ 3.1 Mbit/s) | 667 KB/s (≈ 5.3 Mbit/s) |
| 500 | 654 KB/s (≈ 5.2 Mbit/s) | 1,116 KB/s (≈ 8.9 Mbit/s) |
Plus recordings: each running recording adds ≈ 0.56 Mbit/s INTO the server.
Activity-report screenshots during Chrome / Desktop Access are uploaded too (JPEG, at most 150 per session, at most
1.5 MB each); their bandwidth was not measured separately (reports in the test runs were 11-224 KB in total).

## 4. Internet needed per participant (from the measurements above)
| Use | Upload | Download |
|---|---|---|
| Meeting, camera + mic | ≈ 0.55 Mbit/s | ≈ 0.55 Mbit/s |
| + sharing my screen | ≈ 1.0 Mbit/s | ≈ 0.55 Mbit/s |
| + the other person shares | ≈ 0.55 Mbit/s | ≈ 1.0 Mbit/s |
| + an admin views my camera | + 0.18-0.25 Mbit/s | — |
| + I record the meeting | + 0.56-0.9 Mbit/s | — |
| Super Admin watching N meetings | — | ≈ 0.35 Mbit/s × N |
A 2 Mbit/s up / 2 Mbit/s down line covers every combination measured here for one participant.

## 5. How it changes with more users and meetings
- **Media does not touch the server**: 10 or 500 meetings make no difference to the server's media traffic (zero).
  Each participant's line only carries its own meeting.
- **Server traffic grows in a straight line**: ≈ 28 kbit/s per meeting participant (both directions together), mainly
  the signaling poll every 400 ms. 1,000 participants ≈ 2 Mbit/s in + 3.6 Mbit/s out.
- **Exception — TURN relay**: when two participants cannot connect directly (strict company / mobile networks) and a
  TURN server is set (`TURN_URLS`), their media goes through the TURN server: ≈ 0.55-1 Mbit/s each way per
  participant through it. Not tested here (no TURN server was available).
- **Admin viewing** adds download only to the admin, ≈ 0.35 Mbit/s per watched meeting.
- **Recordings** add upload into the server, ≈ 0.56 Mbit/s each.

## Not measured (and why)
- Real internet lines, packet loss, high latency, mobile networks: everything ran on one machine.
- Chrome Access (shared tab picture) and Desktop Access (shared screen) bit-rates: they run in the automated suites
  (measured for CPU / RAM in COMPLETE-FEATURE-AUDIT.md) but their WebRTC traffic was not separated.
- TURN relay traffic: no TURN server available.
