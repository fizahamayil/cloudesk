# CloudDesk 2.1 — kya ho gaya, kya baqi hai (aglay session ke liye prompt)

Is file ka poora text next chat mein paste karein, aur yeh zip saath attach karein.

---

## PROMPT (copy this)

This is my CloudDesk project (attached zip, version 2.1.0, work in progress). Continue from where the last
session stopped. Do NOT start a new project and do NOT remove existing features. The app name is **CloudDesk**.

### Already done and tested (do not redo)
0. **Chrome → desktop app hand-off for Desktop Access (session 3)**:
   - The Chrome request card now shows "Accept in the CloudDesk app". It opens `clouddesk://open?url=<meeting link with a one-time code>`.
   - The installer registers the `clouddesk://` scheme. A running app is reused (single instance); a closed app is started by the link.
   - The app opens the meeting already logged in, the request moves to the app, and the owner approves it there.
   - Test: `tests/e2e-app-handoff.js`, 26/26 (app running, app closed, approve and control, reject, audio afterwards, bad links ignored).
1. **Download page, Windows only**: `desktop-app.html` shows only the Windows download. The Mac and iPad cards are gone. The page shows the installer file name, size and SHA-256 (`/api/desktop/available`), and `/downloads/desktop/windows` sends the .exe directly.
2. **One-way audio fixed**:
   - **Root cause:** the other person's voice was played through the camera `<video>` element. With their camera off, no picture arrives, so the video never started and the voice was silent too.
   - **Fix:** the voice now plays from its own hidden `<audio id="remoteAudio">` element, and the video stays muted.
   - **Tested** with `tests/e2e-audio.js` in all 4 combinations (web↔web, app→web, web→app, app↔app): 32/32 pass, with cameras off, then on, then off again.
3. **Remember Me**:
   - Ticked: the token goes to localStorage with a 30-day login, so it survives closing the app or a restart.
   - Not ticked: sessionStorage with a 1-day login.
   - Logout clears both.
   - An expired or refused login goes to `login.html?expired=1` with a message (checked with `/api/auth/me`).
   - Emails used before are suggested in the email field (never passwords).
   - The box is ticked by default in the app.
4. **Google sign-in** (`backend/routes/auth.js`):
   - Uses the OAuth code flow with `prompt=select_account`, so the account chooser shows.
   - Turns on only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are in `backend/.env`. Redirect URI: `<server>/api/auth/google/callback`.
   - Website: callback → `google-done.html` → dashboard.
   - Desktop app: sign-in opens in the normal browser; the app polls `/api/auth/google/desktop-poll` with a random nonce, then logs in.
   - Tested against a stand-in for Google's endpoints. Not tested with real Google because there are no credentials.
5. **Chrome Access when the owner is in the desktop app**:
   - The request card shows **Accept in Chrome**. It makes a one-time login code (`/api/auth/handoff`) and opens `meeting.html?...&handoff=&takeover=` in Google Chrome (`findChrome()` in `desktop/src/main.js`).
   - The server moves the pending request to the Chrome tab (`access.userMoved`, `takeover` in `server.js` peer-join).
   - The app shows "meeting continues in Google Chrome", and the owner confirms in Chrome.
   - Tested end to end.
6. **IP selection**:
   - Chrome Access "My IP" now also works when the controller uses the app (`desktop/src/net/relay-fetch.js`).
   - **Desktop Access "My IP"** works when both people use the app (`desktop/src/net/netproxy.js` + `tunnel.js`, `rd-net` data channel, Windows proxy set and restored; owner pause = owner's own IP).
   - UI: the Network switch on the remote desktop card, and the network text in the red bar.
   - Tested (HTTP + CONNECT, pause, switch off, end).
7. **App startup robustness** (`desktop/src/main.js`). This targets the "black/empty window after restart" problem:
   - A 25-second load timeout, then the server address page with the reason.
   - A 404/5xx from a dead dev tunnel shows the server address page.
   - Redirects to another site are caught.
   - The dev tunnel warning page is skipped with the header.
   - A crashed page reloads.
   - If the window stays blank (or the GPU process crashes twice), the app restarts without graphics acceleration; a menu item can switch it back.
8. Version bumped to **2.1.0** (desktop/package.json, installer.nsi, cache-busting `?v=2.1.0` on css/js).

Test results in the last session:
- `e2e-app-features.js` (new): 45/45
- `e2e-audio.js` (new): 32/32
- `e2e-desktop-app.js`: 34/35. The only failure was the installer file name (2.0.0 is still in dist).

### Still TO DO
1. **Rebuild the Windows installer 2.1.0**:
   - Run `desktop/installer/build-windows.sh` (needs the Electron Windows zip + NSIS), or `BUILD-INSTALLER.bat` on Windows.
   - Delete the old `CloudDesk-Setup-2.0.0.exe` from `desktop/dist`.
   - The installer was NOT put in this zip (30 MB size limit).
2. **Installer improvements** (`desktop/installer/installer.nsi`):
   - Wait until CloudDesk.exe has really closed before copying.
   - Remove old app files (`RMDir /r $INSTDIR\resources`) before an update.
   - Remove the old "CloudX" install if present (HKCU uninstall key `CloudX`, folder `%LOCALAPPDATA%\Programs\CloudX`, desktop shortcut `CloudX.lnk`), so there are no duplicates.
   - Keep the per-user install.
3. **SmartScreen warning**: the real cause is that the .exe is not code-signed and has no download reputation. The only legitimate fix is to sign it with a code-signing certificate (OV/EV), for example `signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /f cert.pfx /p ****` on CloudDesk.exe and Setup.exe. Add an optional signing step to the build script (only if `CERT_PFX` is set) and document it in INSTALL-WINDOWS.md, section "Code signing". Never tell users to disable SmartScreen.
4. Rerun ALL old test suites after the changes:
   - api, desktop-api, desktop-unit, desktop, meeting, network, extension, audit, multi, background, tunnel, old-extension, signup-ui, pages, login.
   - Then fix anything that broke.
   - Note: app.js now stores the login through `authStore` (sessionStorage first, then localStorage). Tests that set sessionStorage still work.
5. Update `CHANGES.md` (2.1.0), `TEST-REPORT.md` and `README.md`. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (and optional `PUBLIC_URL`) to the .env example / CREATE-ENV-FILE.bat.
6. Real-Windows checks that cannot be done in the cloud (the user must do them): install → open → close → open → restart Windows → open; Desktop Access "My IP" on two real PCs; real Google login.
7. Before giving the zip to the teacher: remove `backend/.env` (it contains the Gmail app password).

### How to run tests
```
cd tests
CHROME_PATH=<chrome> ELECTRON_PATH=<electron linux binary> xvfb-run -a node e2e-app-features.js
CHROME_PATH=... ELECTRON_PATH=... xvfb-run -a node e2e-audio.js
```
(`backend/node_modules` was removed from the zip to keep it small: run `npm install` in `backend` and `tests` first.)
