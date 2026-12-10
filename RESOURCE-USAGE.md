> **Superseded (2.3.1):** these first numbers used RSS, which counts memory shared by Chrome's processes several
> times (about 2× too high for browsers). Use PERFORMANCE-REPORT.md and CPU-RAM-ANALYSIS.md instead (PSS, many more
> scenarios, server load, stress and soak tests).

# RESOURCE USAGE — CloudDesk 2.3.0 (measured 2026-12-03)

## How it was measured
Everything was started for real on one Linux test machine (2 CPU cores, 8 GB RAM, no graphics card, so Chrome drew
everything in software), and RAM + CPU were sampled once a second for 30 seconds per step:
the CloudDesk server (Node.js), two participants (two separate Chrome browsers with camera + microphone on) and the
admin (a third Chrome). MongoDB was the in-memory test stand-in, so it is estimated separately below.

- RAM = all processes of that program added together (Chrome runs ~8 processes; adding them counts shared memory more
  than once, so real Chrome numbers are roughly 30-40 % lower than shown here).
- CPU = % of ONE core (100 % = one full core busy).

| Step | Server | Host (Chrome) | Guest (Chrome) | Admin (Chrome) | Total RAM (avg / peak) | Total CPU (avg / peak) |
|---|---|---|---|---|---|---|
| 1. Server only, idle | 75 MB, 1 % | — | — | — | 75 / 84 MB | 1 % / 4 % |
| 2. Meeting: 2 people, camera + mic | 112 MB, 1 % | 1,388 MB, 36 % | 1,326 MB, 37 % | — | 2.8 / 2.8 GB | 74 % / 101 % |
| 3. + admin console open | 116 MB, 1 % | 1,393 MB, 37 % | 1,328 MB, 37 % | 1,058 MB, 1 % | 3.9 / 3.9 GB | 76 % / 99 % |
| 4. + admin live view (2 cameras) | 118 MB, 1 % | 1,401 MB, 39 % | 1,337 MB, 40 % | 1,109 MB, 10 % | 4.0 / 4.0 GB | 90 % / 119 % |
| 5. + recording running | 121 MB, 2 % | 1,910 MB, 87 % | 1,347 MB, 44 % | 1,120 MB, 10 % | 4.5 / 4.5 GB | 143 % / 186 % |

Peak values per program: host 1,948 MB / 115 % (while recording), guest 1,349 MB / 59 %, admin 1,123 MB / 16 %,
server 121 MB / 6 %.

## Not measured here (estimates)
| Part | RAM | CPU |
|---|---|---|
| MongoDB (small database) | ~150-300 MB | under 2 % |
| CloudDesk desktop app (Electron) during Desktop Access | ~870-890 MB (measured in the 10-minute soak test of 2.1.1) | ~10-25 % while sharing the screen |

## What this means on your laptop (Intel Core Ultra 7 155H, 16 GB RAM)
Worst case, everything on ONE computer at the same time (server + MongoDB + two participants + admin live view +
recording + the desktop app): about **5.5-6 GB RAM** (about 4 GB in reality, because of the shared-memory counting) and
about **1.5-2 cores busy at peak** — your processor has 16 cores / 22 threads, so that is roughly 10 % of it.
Windows itself (~3-4 GB) + VS Code (~1 GB) on top: about **10-11 GB of 16 GB**. It fits, with some room left.

Normal use is lighter: on a real setup each person uses their own computer, so one PC carries only its own browser
(~0.5-1 GB, 30-40 % of one core during a call) and the server computer carries the server + MongoDB (~0.3-0.4 GB,
almost no CPU — video never goes through the server).

## Bottlenecks to know about
1. **Recording** is the heaviest part: the page that records draws both videos and encodes them in the browser — CPU
   of that page roughly doubled (37 % -> 87 %, peak 115 % of a core) and +500 MB RAM. Fine on your laptop; on a weak or
   old PC let the stronger computer press Record.
2. **Admin live view** costs each participant a little extra upload (max ~250 kbit/s per viewer) and the admin ~10 %
   of a core per meeting watched. Watching many meetings at once grows the admin's CPU / network linearly.
3. **Disk for recordings:** about 110-400 MB per hour of recording (depends on how much the picture moves). The
   retention policy on the admin page deletes old recordings automatically.
4. The server itself is never the bottleneck at this size (121 MB, ~2 % CPU): video and sound go directly between the
   browsers (WebRTC).
5. Scope: only CloudDesk / CloudX was measured. Your other projects (for example the Unreal Engine 5 game, which alone
   usually needs 8 GB+ RAM and a lot of GPU) were not part of this work; running them at the same time would be the
   real limit on 16 GB, not CloudDesk.
