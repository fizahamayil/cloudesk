# CloudDesk REST API reference

This is the HTTP API of the CloudDesk backend (`backend/server.js` and `backend/routes/*.js`). The website, the desktop
app and the Chrome extension all use it. All paths are relative to the server, e.g. `https://clouddesksite.com`.

## Conventions

- **Format:** requests and responses are JSON (`Content-Type: application/json`) unless noted.
- **Errors:** an error answer is `{ "message": "...", "code": "SOME_CODE" }` (`code` is present when the client needs
  to react to a specific case). Usual status codes: `400` invalid input, `401` not signed in, `403` not allowed,
  `404` not found, `409` conflict, `410` removed feature, `412` precondition (e.g. extension required), `429` rate
  limited, `503` database or email not ready.
- **User authentication:** `Authorization: Bearer <token>`, where the token comes from `POST /api/auth/login`
  (or the hand-off / Google flows). A few endpoints called with `navigator.sendBeacon` also accept `?token=`.
- **Admin authentication:** `X-Admin-Token: <session token>` from `POST /api/admin/login`. Admin endpoints also check a
  permission (shown as *perm:* below); the Super Admin has all of them.
- **Rate limits:** every `/api` route has a per-visitor limit per minute (signalling has a higher one); login, sign-up,
  codes and access requests have stricter limits of their own.
- **Database:** while MongoDB is not connected, most `/api` routes answer `503` (not `/api/health`,
  `/api/desktop/available`, `/api/access/key`, `/api/rtc-config` and `/api/signal`).

Auth column: **public** = no login, **user** = user Bearer token, **member** = user token and a participant of the
meeting, **admin** = admin session token.

---

## Server and downloads (`server.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/api/health` | public | – | `{ ok, database, loginSecret, mailConfigured, mail, accessKey }` |
| GET | `/api/rtc-config` | user | – | WebRTC ICE servers (STUN/TURN) for `RTCPeerConnection` |
| GET | `/api/desktop/available` | public | – | `{ windows, mac, file?, size?, sha256?, version?, store? }` (`store` only when a real Microsoft Store URL is configured) |
| GET | `/downloads/desktop/:platform` | public | `platform` = `windows` | The installer file as `CloudDesk-Setup.exe`; `404` if not built |
| GET | `/downloads/clouddesk-browser-control.zip` | public | – | The Chrome extension as a ZIP |

## Meeting signalling (`server.js`)

WebRTC offers/answers/ICE candidates and in-meeting messages travel over plain HTTP polling (no WebSocket).

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/api/signal/:code` | user | body `{ type, data, sender }` (`sender` = this tab's participant id) | `{ ok }`; `400` invalid signal, `403` for server-only types, `410` for retired types |
| GET | `/api/signal/:code` | user | query `me` (participant id), `after` (last message id) | `{ messages }` – new messages for this participant since `after`; `403` if not in the meeting |
| GET | `/api/signal/:code/latest` | user | – | `{ latestId }` – where to start polling from |

## Accounts – `/api/auth` (`routes/auth.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/register` | public | `{ name, email, password }` (Gmail address, password 8–128 chars) | `{ ok, expiresIn, resendIn }` – a 6-digit code is emailed; `409 EMAIL_TAKEN` |
| POST | `/register/resend` | public | `{ email }` | `{ ok, expiresIn, resendIn }`; `404 NO_PENDING`, `429 RESEND_LIMIT` |
| POST | `/register/verify` | public | `{ email, code }` | Creates the account and signs in: `201 { message, token, user }`; `CODE_EXPIRED`, `CODE_WRONG`, `TOO_MANY_ATTEMPTS` |
| POST | `/send-code` | public | `{ email, purpose: "reset" }` | `{ ok, resendIn }` (same answer whether or not the account exists) |
| POST | `/verify-code` | public | `{ email, code, purpose: "reset" }` | `{ ok, verifyToken }` |
| POST | `/reset-password` | public | `{ email, password, verifyToken }` | `{ ok, message }` |
| POST | `/contact` | public | `{ name, email, message }` | `{ ok }` – emails the site owner; `503` if email is not set up |
| POST | `/login` | public | `{ email, password, remember? }` | `{ message, token, remember, user }`; `401` wrong details, `403 ACCOUNT_SUSPENDED` |
| GET | `/me` | user | – | `{ user }`; `401 SESSION_EXPIRED` |
| POST | `/logout` | user | – | `{ ok }` – the token is revoked |
| POST | `/handoff` | user | `{ remember? }` | `{ code, expiresIn: 120 }` – one-time code to sign the desktop app in |
| POST | `/handoff/redeem` | public | `{ code }` | `{ token, remember, user }`; `400 HANDOFF_EXPIRED` |
| GET | `/google/config` | public | – | `{ enabled }` |
| GET | `/google/start` | public | query `remember=1`, `desktop=1`, `nonce` | Redirect to Google sign-in; `503` when not configured |
| GET | `/google/callback` | public | query `code`, `state` (from Google) | Redirect / page that finishes the sign-in |
| POST | `/google/desktop-poll` | public | `{ nonce }` | `202 { pending: true }` or `{ token, user, remember }` |
| GET | `/ping` | public | – | `{ ok, routes }` |

## Meetings – `/api/rooms` and `/api/meetings` (`routes/rooms.js`, `routes/meetings.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/api/rooms` | user | `{ name?, code?, options?, extensionProof? }` | `201 { message, room }`; `403 ACCOUNT_RESTRICTED`, `409` code in use, `412 EXTENSION_REQUIRED` |
| GET | `/api/rooms/:code` | user | – | `{ room }`; `404` unknown code |
| POST | `/api/meetings/start` | user | `{ roomCode, extensionProof? }` | `{ sessionId }` (`201` new, `200` existing) |
| POST | `/api/meetings/heartbeat` | user | `{ sessionId }` | `{ ok }` |
| POST | `/api/meetings/end` | user (`?token=` allowed) | `{ sessionId }` | `{ ok, durationSeconds? }` |
| GET | `/api/meetings/stats` | user | – | `{ totalMeetings, totalSeconds, activeCount, activeSessions, recent }` |

## Chrome Access and Desktop Access – `/api/access` (`routes/access.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/request` | member | `{ code, me, to, mode: "chrome" \| "desktop" }` | The new access session (pending); `BAD_MODE`, `BAD_TARGET`, `NOT_IN_MEETING`, `SAME_ACCOUNT`, `ACCOUNT_RESTRICTED` |
| POST | `/:id/decision` | member (owner) | `{ code, me, accept, extensionProof? \| desktopApp? }` | The session, approved or rejected |
| POST | `/:id/end` | member | `{ code, me, reason? }` | The ended session |
| GET | `/current` | member | query `code`, `me` | `{ sessions }` – this participant's recent sessions |
| POST | `/ext/activate` | public (signed) | `{ sid, token, nonce }` | Signed `{ valid, state, ... }` – the Chrome extension starts an approved session |
| POST | `/ext/check` | public (signed) | `{ sid, token, nonce }` | Signed `{ valid, state }` – whether the session is still allowed |
| POST | `/ext/end` | public (signed) | `{ sid, token, kind?, reason? }` | Signed `{ valid: false, state }` – ends the session from the extension |
| GET | `/key` | public | – | `{ kid }` – id of the server's access-signing key |

## Activity reports – `/api/reports` (`routes/reports.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/:sid/events` | member of the session | `{ events: [...], tz }` (max 500 events) | `{ ok }` |
| POST | `/:sid/shot` | member of the session | JPEG body (`image/jpeg`), query `t`, `reason`, `where` | `{ ok }` |
| GET | `/` | user | query `code` (meeting code) | `{ reports }` – reports where the user took part |
| GET | `/:id/pdf` | user or `?t=` ticket | query `dl=1` to download | The PDF report |
| GET | `/:id/thumb` | user or `?t=` ticket | – | A JPEG thumbnail |

## Online status – `/api/presence` (`routes/presence.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| POST | `/heartbeat` | user | `{ connId?, page, meetingCode?, geo?, device? }` (`device` only from the desktop app) | `{ connId, interval, timeout, client, browserName, ... }` |
| POST | `/bye` | user (`?token=` allowed) | `{ connId, reason? }` | `{ ok, online }` |

## Cookie consent – `/api/consent` (`routes/consent.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/api/consent` | public | – | Policy version, categories and the list of cookies / storage items |
| POST | `/api/consent` | public (user optional) | `{ functional?, analytics?, marketing?, source? }` (booleans) | `{ ok, record, savedToAccount }` |

## Live monitoring, participant side – `/api/monitor` (`routes/monitor.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/:code/state` | member | query `me`, `after`, media state `cam`, `mic`, `screen`, `sys` | `{ monitor, recording, signals }` |
| POST | `/:code/consent` | member | `{ me, monitorId, allow }` | `{ ok, monitor }` |
| POST | `/:code/signal` | member | `{ me, monitorId, type, data }` | `{ ok }` |

## Recording (removed) – `/api/recordings` (`routes/recordings.js`)

Recording was removed in 2.4.0. `POST /api/recordings/:code/request` answers `410 RECORDING_REMOVED`. The remaining
participant routes (`/:code/consent`, `/:code/stop`, `/:code/chunk`) only act on a recording that was started, so
they are unused.

## Admin – `/api/admin`

All routes below need `X-Admin-Token`, except the sign-in routes marked **public**.

### Admin account (`routes/admin.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/status` | public | – | `{ adminExists, canSetup, onServerComputer, canResetHere, mailReady }` |
| POST | `/setup` | public (server computer only) | `{ username, password, name?, email? }` | `{ ok, admin, token ... }`; `403 ADMIN_EXISTS` |
| POST | `/login` | public | `{ username, password }` (username or recovery email) | `{ ok, admin, token ... }` |
| POST | `/forgot` | public | `{ who }` (username or email) | `{ ok }` – a code is emailed |
| POST | `/reset` | public | `{ code, newPassword }` | `{ ok }` |
| POST | `/reset-here` | public (server computer only) | `{ newPassword }` | `{ ok, admin, token ... }` |
| POST | `/logout` | admin | – | `{ ok }` |
| GET | `/me` | admin | – | `{ ok, admin }` |
| POST | `/account` | admin | `{ currentPassword, username?, email?, newPassword?, name? }` | `{ ok, admin }` |
| GET | `/users` | admin, perm: users.view | – | `{ users, stats, now }` |
| GET | `/users/:id` | admin, perm: users.view | – | The user with connections (current + history) |
| DELETE | `/users/:id` | admin, perm: users.delete | – | `{ ok }` |

### Platform control (`routes/admin-platform.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/overview` | perm: users.view | – | Dashboard counts and recent activity |
| GET | `/meetings` | perm: meetings.view | query `q` | `{ meetings, total }` |
| GET | `/meetings/:code` | perm: meetings.view | – | Meeting details and history |
| POST | `/meetings/:code/end` | perm: meetings.manage | `{ reason? }` | `{ ok }` |
| POST | `/meetings/:code/reopen` | perm: meetings.manage | – | `{ ok }` |
| POST | `/meetings/:code/remove` | perm: meetings.manage | `{ pid, name?, block? }` | `{ ok }` – removes a participant |
| POST | `/meetings/:code/unblock` | perm: meetings.manage | `{ userId }` | `{ ok }` |
| PUT | `/meetings/:code/settings` | perm: meetings.manage | `{ locked?, remoteAccess?, recordingAllowed? }` | `{ ok, ... }` |
| GET | `/users/:id/activity` | perm: users.view | – | The user's meetings and sessions |
| POST | `/users/:id/suspend` | perm: users.manage | `{ reason? }` | `{ ok }` |
| POST | `/users/:id/reactivate` | perm: users.manage | – | `{ ok }` |
| PUT | `/users/:id/role` | perm: users.roles | `{ role }` (`user` or `restricted`) | `{ ok }` |
| POST | `/users/:id/revoke-sessions` | perm: sessions.revoke | – | `{ ok }` – signs the user out everywhere |

### System, sessions and logs (`routes/admin-system.js`)

| Method | Path | Auth | Input | Output |
|---|---|---|---|---|
| GET | `/sessions` | perm: sessions.view | query `status=all`, `q` | `{ sessions, activeCount }` |
| POST | `/sessions/:id/revoke` | perm: sessions.revoke | – | `{ ok }` |
| GET | `/logs` | perm: logs.view | query `category` (`admin`/`system`), `action`, `q`, `limit` (≤1000) | Audit log entries |
| GET | `/system/info` | perm: system.view | – | Server and database health |
| GET | `/system/cookies` | perm: system.view | – | The cookie list |
| GET | `/system/retention` | perm: system.view | – | The data-retention settings |
| PUT | `/system/retention` | perm: retention.manage | `{ logsDays?, recordingsDays? }` (1–3650) | `{ ok, retention }` |
| POST | `/system/retention/purge` | perm: retention.manage | – | `{ ok, deleted }` |

### Live monitoring, admin side – `/api/admin/monitor` (`routes/monitor.js`, perm: monitor.view)

| Method | Path | Input | Output |
|---|---|---|---|
| GET | `/rtc-config` | – | WebRTC ICE servers |
| GET | `/meetings` | query `q`, `status` (`active`/`ended`/`all`/`unavailable`), `page`, `pageSize` (≤100) | Paged meeting list |
| POST | `/request` | `{ code }` | `{ ok, monitor }` – asks every participant for consent; `404 MEETING_NOT_ACTIVE`, `429 MONITOR_COOLDOWN` |
| GET | `/:id` | query `after` | The monitoring session and new signals |
| POST | `/:id/signal` | `{ to, type, data }` | `{ ok }` |
| POST | `/:id/stop` | – | `{ ok }` |

### Old recordings – `/api/admin/recordings` (`routes/recordings.js`, perm: recordings.view)

| Method | Path | Input | Output |
|---|---|---|---|
| GET | `/` | query `q` | Recordings made before 2.4.0 |
| GET | `/:id/file` | query `download=1` | The recording file |
| DELETE | `/:id` | perm: recordings.delete | `{ ok }` |
