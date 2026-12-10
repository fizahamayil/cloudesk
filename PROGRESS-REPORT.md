# PROGRESS — CloudDesk 2.4.1 (2026-12-03): office monitoring (no consent) + auto camera-off + no stale session

Change on top of 2.4.0, from your screenshots:
- The admin no longer asks anyone. Clicking **Open live views** starts the three views at once; the participants are
  NOT asked and are NOT told the admin is viewing (no "Admin view request" card, no "administrator is viewing" bar).
- The camera is still never switched on for the admin and no sound is ever sent (safety kept).
- When a participant turns their camera off, the admin tile goes **black by itself** at once (no frozen frame, no
  refresh). It also clears the moment the incoming picture stops.
- A participant reload / camera-off no longer ends the view or makes a second card: **one live view per meeting**, it
  keeps running and reconnects by itself (the admin never has to refresh).
- Files changed: backend/routes/monitor.js (office mode, keeps-in-step with who is in the meeting, env MONITOR_CONSENT=1
  brings the old ask-first mode back for tests), js/meeting-privacy.js (silent, no card/bar), js/admin-monitor.js
  (camera-off = black at once, drop a reloaded id), css (opaque off state), *.html asset version 2.4.1.

Tests (this session): monitor-discovery 36/36, admin-monitoring (browser) 56/56 incl. "camera off -> black by itself"
and "reload keeps one view", e2e-three-views-desktop (REAL Windows app) 18/18, legacy admin-monitoring 98/98,
super-admin 41/41. (Discovery + full regression: the big suites were green on 2.4.0; the monitoring changes are
covered by the suites just listed.)

---

