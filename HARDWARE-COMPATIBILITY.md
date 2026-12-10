# HARDWARE COMPATIBILITY — CloudX 2.3

## What was actually tested
| | Tested machine |
|---|---|
| CPU | Intel Xeon (cloud VM) @ 2.10 GHz, **2 vCPU**, 1 thread per core |
| RAM | 7.8 GB |
| Graphics | **none** — everything drawn and video-coded in software (the worst case for CPU) |
| OS | Ubuntu 24.04.5 (Linux 6.18), Node.js 22.23.5, Chromium 1243, Electron 37.2.0 |
| Duration | browser scenarios 30 s each, server steps 40 s each, stress tests ≈ 15 min, soak 30 min (STRESS-TEST-REPORT.md) |

**No other hardware was available.** Every row marked *estimate* below is calculated from the measurements on this
machine and from typical published figures — it was NOT run on that hardware.

## Measured building blocks (this machine)
| Piece | RAM (PSS) | CPU (% of one core) | Source |
|---|---|---|---|
| CloudX server, idle | 58-93 MB | 0.3-0.7 % | load test step 0 |
| CloudX server per meeting participant | + ≈ 0.3 MB | + ≈ 0.18 % | load test 2-500 |
| Browser, dashboard open | ≈ 400 MB | ≈ 1 % | browser scenario 1 |
| Browser, in a meeting, camera + mic off | ≈ 295-330 MB | ≈ 5.5 % | scenario 2 |
| Browser, in a meeting, camera + mic on | **≈ 355-390 MB** | **≈ 38 %** (peak 48 %) | scenario 3 |
| ... + sharing the screen | ≈ 430 MB | ≈ 49 % | scenario 4 |
| ... + recording the meeting | **≈ 880-930 MB** | **≈ 61-93 %** (peak 109 %) | scenarios 7, 8, 11 |
| Super Admin console | ≈ 240-260 MB | ≈ 1 % (dashboard), ≈ 10-12 % (watching 1-2 meetings) | scenarios 5, 6, 9 |
| Desktop app (Electron) during its automated Desktop Access test | ≈ 416 MB avg, 547 MB peak | ≈ 43 % avg (whole run) | e2e-desktop-app sampled |
| Browser with the CloudDesk extension during the Chrome Access test (2 browsers) | ≈ 886 MB both together | ≈ 69 % both together | e2e-meeting sampled |
| MongoDB | **not measured** (could not be installed here) | — | — |

A graphics chip (integrated or dedicated) lets the browser decode / encode video and draw the page in hardware, so real
computers normally use **less CPU than measured here** for the same meeting.

## Client computer (one participant) — estimate
| Hardware | Meeting with camera + mic | + screen share | + recording | Verdict (estimate) |
|---|---|---|---|---|
| 8 GB RAM | ≈ 0.4 GB for CloudX on top of Windows (≈ 3-4 GB) + other apps | ≈ 0.45 GB | ≈ 0.9-1 GB | **OK**; with many other apps open, avoid recording on this PC |
| 16 GB RAM | plenty | plenty | plenty | **Very good** |
| 32 GB RAM | plenty | plenty | plenty | **Very good** (no gain over 16 GB for CloudX) |
| Intel Core i3 (2 cores / 4 threads) | ≈ 10-20 % of the processor | ≈ 15-25 % | ≈ 25-45 % | **OK** for meetings; recording works but heavier — let a stronger PC record |
| Intel Core i5 (4-6 cores) | ≈ 5-10 % | ≈ 8-12 % | ≈ 15-25 % | **Good** |
| Intel Core i7 / Core Ultra 7 (e.g. Core Ultra 7 155H, 16 cores / 22 threads) | ≈ 2-5 % | ≈ 3-6 % | ≈ 6-12 % | **Very good** — can also run the server + a test meeting on the same laptop |
| Integrated graphics (Intel UHD / Iris Xe / Arc) | hardware video decode / encode → lower CPU than measured | | | **Fully suitable** |
| Dedicated GPU (NVIDIA / AMD) | no extra benefit for CloudX beyond integrated graphics | | | Not needed |
| Low-end / old PC (2 cores, 4 GB RAM, no hardware video) | ≈ 40 % of one core like this test VM; RAM tight with Windows 11 | | recording not advised | **Usable for meetings, not for recording or watching many meetings** |

## Server computer — estimate from the measured load
| Server | Participants it can serve (estimate) | Notes |
|---|---|---|
| 1 vCPU, 1 GB RAM VPS + MongoDB elsewhere | ≈ 300-400 | the measured knee was ≈ 500 on one core with the load generator on the other core |
| 2 vCPU, 4 GB RAM (server + MongoDB on one machine) | ≈ 400-500 | Node.js uses one core; MongoDB (≈ 0.3-1 GB) takes the other |
| 4+ vCPU | ≈ 500 per CloudX server process | more needs several server processes, which CloudX does not support yet (meeting state is kept in one process's memory) |
| Disk | grows with recordings (≈ 250 MB per recording hour measured, up to ≈ 405 MB) and activity reports | see COMPLETE-FEATURE-AUDIT.md (storage) |

## Running everything on one laptop (development / demo)
Measured on the 2-core test VM: server + 2 participants with camera + mic + screen share + admin live view + recording
= **≈ 1.65 GB RAM and ≈ 153 % of one core (≈ 77 % of this 2-core machine)** (scenario 8). On a Core Ultra 7 155H
laptop with 16 GB the same set is ≈ 10 % of the processor and ≈ 1.7 GB of RAM (estimate), plus MongoDB (≈ 0.3 GB, estimate).
