# CloudDesk 2.1.0 — Rebuild the Windows installer, then check it for real

Tick each box only after you have done it on a real Windows PC. **Status after session 9 (final): no box is ticked —
nothing has been tested on Windows yet.** A FRESH installer exists now (section 1 is done for you: see below). Write what happened next to each "FAILED".

## 0a. Session 8 installer (already built)
`desktop\dist\CloudDesk-Setup-2.1.0.exe`, **88,931,956 bytes, SHA-256
`2f005e25072842c1e1ae6aacda6c26c5546221ec1ce113161c778b5a70bddd1a`** (PowerShell: `Get-FileHash <file>`).
Built in session 9 from the final source (sessions 4-9, including the Issue 4 minimize fix). Earlier builds are replaced. Install it on BOTH PCs. The Chrome extension changed to 1.9.1: on both PCs open
chrome://extensions and press Reload on CloudDesk Browser Control (or download it again from the dashboard).

## 0. Why a rebuild is needed (history)
The `CloudDesk-Setup-2.1.0.exe` you have was built BEFORE session 4. It does not contain:
- `desktop/src/net/ip-info.js` (the app's own IPv4 + IPv6 + local network detector),
- the new `clouddesk://open` handling (dashboard "Open Desktop App"),
- the `cd:ip-info` link between the page and the app (`desktop/src/preload.js`, `desktop/src/main.js`).
The version number stays 2.1.0. Installing the new build over the old one replaces the program files.

## 0b. Put the installer where the website finds it
The source ZIP has no installer. Copy `CloudDesk-Setup-2.1.0.exe` to `desktop\dist\CloudDesk-Setup-2.1.0.exe`
(exact name). The dashboard then shows **Download for Windows** with the file name, size and SHA-256.
- [ ] Live site: Download for Windows saves `CloudDesk-Setup-2.1.0.exe`; its SHA-256 (PowerShell:
      `Get-FileHash .\CloudDesk-Setup-2.1.0.exe`) equals the one shown on the dashboard.
- [ ] Open Desktop App opens the app and downloads nothing.

## 1. Build the installer (on Windows, easiest)
1. Install Node.js LTS from nodejs.org (only on the PC that builds).
2. Unzip `CloudDesk-2.1.0-UPDATED.zip`.
3. Double-click `BUILD-INSTALLER.bat` → allow administrator → type the server address (for example
   `http://localhost:3000`, or your https Dev Tunnel address), or leave it empty.
4. Result: `desktop\dist\CloudDesk-Setup-2.1.0.exe` (about 90 MB).
   - Optional signing: set `CERT_PFX` and `CERT_PASSWORD` first (INSTALL-WINDOWS.md section 8).
5. The website offers the download only when the file in `desktop\dist` is named exactly
   `CloudDesk-Setup-2.1.0.exe`. (An uploaded or browser-renamed copy such as `CloudDesk-Setup-2_1_0__1_.exe` is not
   picked up.) Then restart the server.

Linux alternative (no npm): `ELECTRON_WIN_ZIP=electron-v37.x-win32-x64.zip NSIS_DIR=<nsis> desktop/installer/build-windows.sh`.

- [ ] Installer built — file name and size: ______________

## 2. Install and start
- [ ] Old CloudDesk closed. Run the new installer (SmartScreen: "More info → Run anyway" only because it is unsigned;
      do not turn SmartScreen off).
- [ ] CloudDesk icon on the desktop and in the Start menu; the app opens the server.
- [ ] Close it, open it again → same window, no installer runs.
- [ ] **Restart Windows**, open CloudDesk → it opens normally (no black/empty window). Signed in if "Remember me" was ticked.

## 3. `clouddesk://` registration
- [ ] `Win+R` → `clouddesk://open` → Enter: CloudDesk starts (closed) or comes to the front (open). Only ONE CloudDesk
      in Task Manager.
- [ ] (Optional) `reg query HKCU\Software\Classes\clouddesk\shell\open\command` shows the installed CloudDesk.exe.

## 4. Dashboard "Open Desktop App" (Chrome)
- [ ] Chrome dashboard: the purple Desktop section is ABOVE "Browser control extension". Only one "Open Desktop App".
- [ ] App closed → press it → Chrome asks "Open CloudDesk?" → Open → the app starts on the Dashboard, signed in as you.
- [ ] App open on another page → press it → the app comes to the front on the Dashboard, still one CloudDesk.
- [ ] App in a meeting → press it → the app comes to the front and STAYS in the meeting.
- [ ] Without the app installed (or on a PC without it): the dashboard says it is probably not installed + install link.
- [ ] Inside the app, the dashboard shows no Desktop section and no extension section.

## 5. Desktop Access hand-off (needs 2 people, Chrome + app)
- [ ] Chrome → app: owner in Chrome gets a Desktop Access request → "Accept in the CloudDesk app" → the app opens the
      SAME meeting signed in, Chrome says "The meeting continues in the CloudDesk app".
- [ ] Nothing is controlled until the owner presses **Accept** and then **Allow** in the app.
- [ ] Same test with the app closed first (the link starts it). No app installed → after 40 s Chrome says how to install.
- [ ] App → Chrome: Chrome Access request in the app → "Accept in Chrome" → Chrome opens the same meeting signed in.
- [ ] Ctrl+Alt+Shift+X stops Desktop Access at once.

## 6. IP addresses — two real PCs (ideally different networks, one with IPv6)
Check first which addresses each PC really has: open https://api4.ipify.org and https://api6.ipify.org in a browser
(an IPv6-only line or no IPv6 is normal; then that one fails), and `ipconfig` for the local addresses.
- [ ] Chrome Access, controller's Network panel: "Websites see <owner>'s IP:" lists the owner's IPv4 AND IPv6 (if the
      owner has IPv6) with country. They match what the owner saw on ipify.
- [ ] Desktop Access, controller's Network panel: the same, for the shared computer.
- [ ] Owner's red bar (app): "Network: your IP (…)" with the same addresses + "Local network: 192.168.x.x (Wi-Fi)".
      The local address does NOT appear on the other person's screen.
- [ ] "My IP" switched on (both in the app): the controller's panel shows the CONTROLLER's addresses; the owner's red
      bar still shows the owner's OWN addresses (not the controller's).
- [ ] ↻ on either panel: "looking up…" then the addresses again (on both screens).
- [ ] Pull the network cable / Wi-Fi off on one PC, press ↻: "IP address not available — …", no old or invented address.
- [ ] Turn it back on, ↻: addresses come back.

## 7. Google sign-in (needs GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in backend/.env)
- [ ] Website: "Sign in with Google" → account chooser → dashboard.
- [ ] App: "Sign in with Google" opens the normal browser → after choosing the account the app is signed in.

## 8. Regression (both sides)
- [ ] Sign up with a Gmail code, log in, log out, Remember me.
- [ ] Meeting: camera on/off, microphone both ways (also with cameras off), screen share, chat.
- [ ] Chrome extension: Dashboard shows "Installed"; Chrome Access works (control tabs, Take back control, End Access).
- [ ] Hard reload is NOT needed after updating the server (pages now load `?v=2.1.0.5`, and the server sends
      `no-cache, must-revalidate`).

## 9. Automated suites (on a PC with internet)
Easiest: double-click **`RUN-ALL-TESTS.bat`** in the project folder. It installs everything, runs all suites and
writes `TEST-RESULTS-<date>.md` — bring that file to the next Claude session. Manual alternative:
```
cd backend && npm install
cd ../tests && npm install
set CHROME_PATH / ELECTRON_PATH   (ELECTRON_PATH = desktop\node_modules\electron\dist\electron.exe after npm install in desktop)
npm run test:api            npm run test:app-handoff     npm run test:app-dashboard (NEW)
npm run test:desktop        npm run test:desktop-app     npm run test:app-features
npm run test:meeting        npm run test:network         npm run test:audio
npm run test:extension      npm run test:audit           npm run test:multi
npm run test:login  test:email  test:signup-ui  test:pages  test:background  test:tunnel  test:old-extension  test:desktop-api
npm run test:desktop-unit   npm run test:ip-info         npm run test:ui-dashboard-ip   npm run test:cache
```


## 10. Session 8 issues — check on two real PCs (needs your friend's PC)
- [ ] **Issue 3 (clock):** on the friend's PC set the clock 3 minutes wrong (Settings > Time > turn off "Set time
      automatically"). Both directions: you control the friend's Chrome, the friend controls yours → both start;
      the request card's "expires at" matches each PC's own clock. Put the clock back afterwards.
- [ ] **Issue 2 (picture + scroll):** Chrome Access in full window on a laptop screen: the whole remote window is
      visible (nothing cut at the bottom). Scroll up and down on a normal page AND inside a side list (e.g. a web app
      library). Repeat with the owner's tab zoomed (Ctrl +, Ctrl -).
- [ ] **Issue 1 (mouse lag):** Desktop Access, move the mouse in circles for 10 s: the remote pointer follows without
      drifting behind; clicks land where you click.
- [ ] **Issue 4 (minimize) - FIXED in session 9, confirm on Windows:** during Desktop Access, with YOUR mouse click
      Minimize on the owner's CloudDesk meeting window → it minimizes. Click its taskbar icon → it comes back. Repeat
      3 times. Also try Maximize/Restore and dragging its title bar. Desktop Access must stay connected every time
      (picture live, red bar still on the owner's screen, your clicks still work).
## 11. CloudDesk 2.1.1 — smooth mouse + Share audio (two real Windows PCs, both with 2.1.1 installed)
Mouse (you control the friend's PC through Desktop Access):
- [ ] Your own pointer is visible over the remote picture at once ("🖱 My pointer" pressed); the friend's real pointer
      follows it. Move slowly, fast, and in circles for 30 s: no freezing, no jumping, no drifting behind.
- [ ] Left click, right click (menu opens), double click (a folder opens), scroll a long page — all land where you
      point. Drag a window by its title bar.
- [ ] Same while a video plays full screen on the friend's PC (screen updating), and after 10+ minutes.
- [ ] Press "🖱 My pointer" off: only the friend's pointer in the picture (old view); press again to get it back.
Share audio:
- [ ] Press **🔊 Share audio**: the friend's red bar says "🔊 Your computer's sound is shared with …". Play a YouTube
      video in the friend's browser and a sound in another app (e.g. Windows Media Player / Spotify / a Windows
      notification sound) → you hear them on your PC, roughly in sync with the picture.
- [ ] Press **🔇 Stop audio** → the sound stops within ~1 s; Desktop Access stays connected (picture + mouse work).
- [ ] Press **🔊 Share audio** again → the sound is back. The friend presses **🔇 Stop sharing sound** on the red bar →
      it stops and you see "… stopped sharing the computer's sound."
- [ ] Talk while the sound is shared: you do not hear your own voice back loudly (it is turned down while you talk).
- [ ] Friend's PC with all speakers/headphones disabled (Sound settings) → you get "No sound could be captured…",
      Desktop Access continues.
