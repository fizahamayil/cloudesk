# CloudDesk 2.1.0 — Windows install, extension setup, email setup, and the Chrome Access test

Sections 1–6b describe the server and the Chrome extension and are still current. Section 8 (Code signing) is new in 2.1.0.

All commands are for **Windows PowerShell**. Copy one block at a time. The examples use `C:\CloudDesk`.

---

## 1. First install (the computer that runs the CloudDesk server)

```powershell
# Node.js LTS must be installed (https://nodejs.org). Check:
node -v
npm -v

# Extract the project ZIP (adjust the path of the ZIP if needed)
Expand-Archive -Path "$HOME\Downloads\Cloud-New-IP.zip" -DestinationPath "C:\CloudDesk" -Force
Test-Path "C:\CloudDesk\index.html"        # must print True

# Install the backend packages (first time only, needs internet)
Set-Location "C:\CloudDesk\backend"
npm install

# Create your settings file from the template (placeholders only)
Copy-Item .env.example .env
notepad .env
```

## 2. Start, check, stop

```powershell
Set-Location "C:\CloudDesk\backend"
npm start                                   # keep this window open
```

In a second PowerShell window:

```powershell
Invoke-RestMethod http://localhost:3000/api/health | ConvertTo-Json -Depth 4
#   database      : connected
#   mailConfigured: True        (False = fix backend\.env, Section 4)
Start-Process "http://localhost:3000/login.html"
```

## 2b. Chrome extension (after the server has started once; on EVERY computer whose Chrome may be shared)

The server creates its security key on the first start and builds the extension download with it, so the extension
must be downloaded from **your running server** (not from an older ZIP).

On the computer that runs the server (keep the server running):

```powershell
$ext = "$HOME\Documents\CloudDesk-Extension"
Remove-Item $ext -Recurse -Force -ErrorAction SilentlyContinue
Invoke-WebRequest http://localhost:3000/downloads/clouddesk-browser-control.zip -OutFile "$env:TEMP\clouddesk-ext.zip"
Expand-Archive -Path "$env:TEMP\clouddesk-ext.zip" -DestinationPath $ext -Force
(Get-Content "$ext\manifest.json" -Raw | ConvertFrom-Json).version     # must print 1.9.0
Test-Path "$ext\server-key.js"                                          # must print True
Start-Process chrome "chrome://extensions"
```

On the other computer: open the CloudDesk address (Section 3), log in, Dashboard → **Install Chrome Extension** →
**Download the extension (ZIP)**, then extract it to `Documents\CloudDesk-Extension` the same way.

In `chrome://extensions`:
1. **Remove** every older "CloudDesk Browser Control" card (1.6.0 is refused as outdated).
2. Turn **Developer mode** on, click **Load unpacked** and choose `Documents\CloudDesk-Extension`.
3. Check that the card shows version **1.9.0** and is switched on. (Updating from 1.8.0: remove the old card first, then Load unpacked the new folder.)
4. Under **Details → Site access**, choose **On all sites**.
5. Reload open CloudDesk tabs once (`Ctrl+Shift+R`). The dashboard card must say **Installed · ready**.
6. Optional: pin the extension. Its badge shows **LIVE** while someone controls your window.

If the card says **Download again**, the extension came from another server, or `backend\data` was deleted. Repeat
this section.

Stop: `Ctrl+C` in the server window. If an old server still holds port 3000:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

## 3. Two computers in different places (Dev Tunnel)

```powershell
winget install Microsoft.devtunnel          # once
devtunnel user login                         # once
devtunnel host -p 3000 --allow-anonymous     # prints https://<id>-3000.<region>.devtunnels.ms
```

Everybody opens that `https://…devtunnels.ms` address (an account is still required to use CloudDesk).

## 4. Email setup (required for sign-up and password reset)

Put ONE of these into `C:\CloudDesk\backend\.env`, save, restart the server, then test:

```powershell
Set-Location "C:\CloudDesk\backend"
node test-mail.js your-address@gmail.com
```

### Gmail (simplest)
1. Use the Gmail account that should SEND the codes. Google Account → **Security** → turn on **2-Step Verification**.
2. Google Account → search **App passwords** → create one (name: CloudDesk) → copy the 16 letters.
3. In `.env`:
   ```
   GMAIL_USER=the-sending-account@gmail.com
   GMAIL_APP_PASSWORD=abcdefghijklmnop
   ```
   (Spaces in the App Password are ignored. The normal Gmail password does NOT work.)

### Any SMTP provider (Outlook / Office 365, Brevo, SendGrid, Mailgun, Zoho, your web host)
```
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-login
SMTP_PASS=your-smtp-password-or-api-key
MAIL_FROM="CloudDesk <no-reply@your-domain.com>"
```
- Port 587 = STARTTLS (`SMTP_SECURE=false`), port 465 = TLS (`SMTP_SECURE=true`).
- `MAIL_FROM` must be an address or domain your provider lets you send from (a "verified sender").
- Examples: Brevo `smtp-relay.brevo.com:587`; SendGrid `smtp.sendgrid.net:587` with `SMTP_USER=apikey`;
  Office 365 `smtp.office365.com:587` (SMTP AUTH must be allowed for the mailbox).

### What the errors mean

| `test-mail.js` / Backend window says | Fix |
|---|---|
| email login was rejected | wrong `SMTP_USER` / `SMTP_PASS`, or for Gmail not an App Password |
| could not be reached | wrong `SMTP_HOST` / `SMTP_PORT`, no internet, or firewall / antivirus blocks the port |
| refused the sender or the recipient | `MAIL_FROM` is not a verified sender for your provider |
| TLS problem | `SMTP_PORT` and `SMTP_SECURE` do not match (465 → true, 587 → false) |
| Email is not set up | no email variables in `backend\.env` (or still the placeholders) |

Never put the password into any `.js` / `.html` file, and never share the `.env` file.

## 5. Sign-up check (one computer)

1. Open `http://localhost:3000/signup.html`, enter a name, a Gmail address you can read, and a password.
2. You land on **Verify Code**; the email arrives within a minute (check Spam once).
3. Enter a wrong code → "Incorrect code. 4 attempt(s) left."
4. Press **Resend Code** at once → it shows the countdown; after it, press again → a new email; the old code
   no longer works.
5. Enter the newest code → you are logged in on the dashboard. Log out, log in again with the password.

## 6. Manual test plan: Chrome Access (two accounts, two computers)

People: **User A** (computer A, runs the server) and **User B** (computer B, opens the Dev Tunnel address). Each
needs their own CloudDesk account. Both computers use Google Chrome with the extension (Section 2b). Open CloudDesk
at `http://localhost:3000` (A) or the `https://…devtunnels.ms` address (B), **not** VS Code Live Server (port 5500).

| # | Who | Do this | Expected |
|---|---|---|---|
| 1 | User A | In the SAME Chrome window as CloudDesk, open a tab with e.g. wikipedia.org. Create Meeting, send the code | Dashboard card "Installed · ready" |
| 2 | User B | Join Meeting | Both "Connected"; one button **Request Chrome Access**; no website field, no tab list, no Open button |
| 3 | User B | **Request Chrome Access** | User B: "Pending — waiting for User A…", button disabled |
| 4 | User A | Read the card | Shows User B's **account name and email**, what is shared and the warning; only **Accept** / **Reject** |
| 5 | User A | **Reject** | User B: "Rejected — User A declined your request"; nothing opens; User A's extension badge empty |
| 6 | User B | Request again | Pending |
| 7 | User A | **Accept** | User A: red bar "User B is controlling your Chrome window — now on Wikipedia · Connected", live view, Chrome's "debugging" bar, badge **LIVE** |
| 8 | User B | Wait | "Connecting…" → "Connected — you control the Chrome window of User A"; tab strip shows User A's window tabs (not CloudDesk) |
| 9 | User B | Click links, search (type), scroll, Back / Forward / Reload, type an address | Happens in User A's real tab (User A: press **Show in Chrome** to watch it in Chrome itself) |
| 10 | User B | **＋** new tab, type an address; then click the first tab in the strip | New tab appears in User A's window; switching works |
| 11 | User A | Open `chrome://settings` in that window | User B's strip shows it with 🔒; clicking it says it cannot be controlled |
| 11b | User A | Play a YouTube video in the shared window, press **🔊 Share tab sound**, pick that tab, keep "Also share tab audio" on | User B hears the video (her line says "Tab sound: on"); User A still hears it too. **🔇 Stop tab sound** → silent again |
| 12 | User A | **Take back control** | User B: "Paused — view only"; her clicks do nothing. **Give control back** → works again |
| 13 | User A | **Revoke Access** | User B: "Revoked"; panel closes; her input does nothing; badge empty |
| 14 | User A | Request Chrome Access → User B **Accept** | The other direction: User A controls User B's window; User B sees the bar with User A's name |
| 15 | User B | Press **F5** (reload) during access | Access ends for both (Disconnected) and does NOT come back after the reload |
| 16 | Either | Request again, accept, then the controller presses **End Access** | Ends for both |
| 17 | Either | During access, **End Call** on one side | Access ends at once on the other side |
| 18 | User A | During access, click the extension icon → **Stop Chrome Access** | Ends at once; User B sees "Revoked" |
| 19 | Both | Mic, Camera, Chat, **Share** (screen, view only) | Unchanged. Share a Chrome tab with "Also share tab audio" on: its sound is heard |
| 20 | Both | Press **Mic** (it starts OFF; a hint says so) and talk | Each hears the other (use headphones on one side to avoid echo). If a "🔊 Click to hear" button appears, click it once |
| 21 | User A | **Mic** off, then on | User B: silence and "Muted" in the list, then sound again |
| 22 | Both | **Camera** on / off | The other side sees the camera; the microphone is not affected |
| 23 | User A | **Share** → choose a Chrome tab with "Also share tab audio" on → **Stop Share** | User B sees it in a separate view-only area and hears the tab; it disappears on stop |
| 24 | User B | **End Call** | User B goes to the dashboard; User A stays: "Waiting for participant" |
| 25 | User B | Join again, then User A **End Call** | User B sees "Meeting ended by the host" and goes to the dashboard; both dashboards show the meeting as Ended |

If something does not work, send:
- the text on the screen
- the Backend window lines (`[access] … pending -> approved -> active …`)
- the browser console of both meeting pages (F12 → Console, filter `CloudDesk`)
- the extension's service-worker console (`chrome://extensions` → Details → Inspect views: service worker)

## 6a. Manual test: meeting name, meeting code, Owner's IP / My IP (1.9.0)

Both computers need the extension **1.9.0** (Section 2b). Person A = owner of the shared Chrome, Person B = in control.

1. A: **Create Meeting** → press **Enter Meeting** with an empty name → the page asks *"Enter a name for this
   meeting"*. Type a name (for example *Final Project Demo*) → **Enter Meeting**.
2. A: the meeting heading is the name; top right shows **MEETING CODE** with **Copy**. Press Copy and paste the code
   to B. B joins and sees the same name and code.
3. A: open a website tab in the meeting's Chrome window, for example `https://whatismyipaddress.com`.
4. B: **Request Chrome Access** → A: the card mentions the network choice → **Accept**.
5. B: the panel shows **🌐 Network: Owner's IP | My IP**. With **Owner's IP** the website shows **A's** IP.
6. B: press **My IP** → *"Websites in the shared tab now see YOUR IP address"*; the page reloads and the website now
   shows **B's** IP (and B's country). A's bar says *"Network: B's IP"*.
7. A: **Take back control** → A's bar says the own connection is used now; reload the website: A's IP again.
   **Give control back** → B's IP again.
8. B: **Owner's IP** → the page reloads with A's IP. **Revoke Access** / **End Access** → everything is back to A's
   own connection.
9. A: Dashboard → **Recent meetings** shows the meeting's name.

## 6b. Computers on different networks (no picture / no sound at all)

If the meeting stays at "Connecting…" or says "Connection lost", or the page says the computers could not connect
directly, the two networks need a TURN relay. Put your TURN server in `backend\.env`, then restart the server:

```
TURN_URLS=turn:your-turn-host:3478
TURN_USERNAME=your-turn-username
TURN_CREDENTIAL=your-turn-password
```

You can run your own (coturn), or sign up with a provider (choose one yourself; some are paid). Test first on the
same Wi-Fi: there no TURN is needed.

## 6c. Two meetings at the same time on ONE laptop (two sisters)

One-time setup:
1. In Chrome click your profile picture (top right) → **Add** → **Continue without an account** → name it
   **CloudDesk A**. Do the same for **CloudDesk B**. Each opens as its own Chrome window with its own icon in the
   taskbar.
2. In the **CloudDesk A** window, open `chrome://extensions` → **Developer mode** ON → **Load unpacked** → the same
   `extension` folder → **Details → Site access → On all sites**. Repeat in **CloudDesk B**.

Test (each line: expected result):

| # | Where | Do this | Expected |
|---|---|---|---|
| 1 | Profile A | Open `http://localhost:3000`, log in with email #1, open e.g. wikipedia.org in a tab of this window, Create Meeting → code A | Dashboard "Installed · ready" |
| 2 | Sister 1 (her computer) | Join with code A | Connected |
| 3 | Profile B | Log in with email #2, open e.g. example.com, Create Meeting → code B | — |
| 4 | Sister 2 | Join with code B | Connected |
| 5 | Both sisters | **Request Chrome Access**; you **Accept** in each profile's meeting tab | Each profile shows the red bar with that sister's name |
| 6 | Both sisters, at the same time | Click, type, open tabs | Sister 1 works only in profile A's window, Sister 2 only in profile B's |
| 7 | You | Use your personal Chrome, other apps, mouse and keyboard | Works normally; your mouse does not move by itself |
| 8 | All | Press **Mic** in both meetings and talk | Each sister hears you (you hear both: use headphones) |
| 9 | You (profile A) | **Revoke Access** | Sister 1 stops; Sister 2 continues working and talking |
| 10 | You (profile B) | **End Call** | Meeting B ends for Sister 2; meeting A continues |
| 11 | You | In profile A, start a second meeting in another tab and try to Accept a request | Refused with "one Chrome profile per meeting"; meeting A unaffected |

Keep both CloudDesk windows open (side by side or behind other windows). Minimizing a shared window was not tested:
if Sister's picture freezes while it is minimized, restore the window.

## 7. What a normal Chrome extension cannot do

- **Chrome's own interface:** the toolbar, menus, settings, permission prompts, file and print dialogs. The
  controller gets CloudDesk's own address bar, navigation buttons and tab strip instead.
- **Protected pages:** `chrome://` pages, the Chrome Web Store and other extensions' pages.
- **Other apps and the desktop:** a separate native program would be needed, and CloudDesk deliberately does not
  include one.
- **Partial privacy inside the window:** every site you are logged in to in the shared window is visible to the
  controller. Use a separate window or Chrome profile for meetings.

## 8. Code signing (the SmartScreen warning)

**Why people see the warning:** `CloudDesk-Setup-2.1.0.exe` is not code-signed and has no download history yet. Windows
SmartScreen warns about any unsigned program downloaded from the internet. The only proper fix is to sign the program
with a code-signing certificate (OV or EV) from a certificate authority. Do not tell users to turn SmartScreen off or to
bypass it.

**What you need:** a code-signing certificate exported as a `.pfx` file, with its password.

**Build with signing (Windows):** in the `CloudDesk` folder, set the two variables and run the build:

```
set CERT_PFX=C:\certs\clouddesk.pfx
set CERT_PASSWORD=your-password
BUILD-INSTALLER.bat
```

`BUILD-INSTALLER.bat` then signs `CloudDesk.exe` and the installer (SHA-256, with a timestamp from
`http://timestamp.digicert.com`). If `CERT_PFX` is not set, the build still works and the result is unsigned.

**Build with signing (Linux, the `desktop/installer/build-windows.sh` route):** install `osslsigncode`, then set
`CERT_PFX` and `CERT_PASSWORD` before the script. It signs `CloudDesk.exe` before it is packed into the installer, and
then the installer itself.

**Check the signature after building** (Windows, PowerShell):

```
Get-AuthenticodeSignature "desktop\dist\CloudDesk-Setup-2.1.0.exe" | Format-List Status, SignerCertificate
```

`Status` should say `Valid`. Then test on a clean computer: download the installer from the server and run it.

**Notes:**
- Keep the `.pfx` file and its password private. Do not put them in the project zip or on the server.
- A new certificate starts with little download reputation, so SmartScreen can still show a short warning for a while.
  An EV certificate builds reputation faster.
- Certificates expire. Renew before expiry, and sign each new version.
