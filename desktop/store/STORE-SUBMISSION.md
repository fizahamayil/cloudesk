# CloudDesk — Microsoft Store submission pack (prepared 2026-12-11)

Status: **prepared, not submitted.** No developer account has been created, nothing has been uploaded or published,
and the website download page is unchanged. Everything below that needs the owner is marked **OWNER**.

## 1. Developer account (OWNER)

- Start only at **https://storedeveloper.microsoft.com/** ("the only supported entry point for the new flow"; other
  entry points may show the old paid flow). Registration is **free** for Individual and Company accounts.
- Sign in with **your own Microsoft account** (personal account). Never share its password or codes with anyone.
- **Individual:** identity check with a government ID + selfie (taken on a phone, original document, good light).
- **Company:** a 9-digit **D-U-N-S number** (or official registration documents → manual review, 2–5 business days)
  and a **work email on the company domain** (e.g. `support@clouddesksite.com`; Gmail is not accepted).
- **Which one?** Store Policy 10.14: Company accounts must be used for businesses and "if a reasonable consumer would
  interpret your application or publisher name to be that of a business entity". An Individual account cannot be
  converted to Company later.
  - CloudDesk is a registered business → **Company** account (needs D-U-N-S + domain email first).
  - CloudDesk is not registered → **Individual** account; the publisher shown in the Store is then **your own name**,
    the app is still called "CloudDesk". Do not invent company details.
- **Country:** Microsoft does not publish a clear country list for the new flow. Pakistan could not be confirmed (or
  ruled out) from Microsoft's pages; the registration page itself will say so.

After the account exists: **Apps and games → New product → MSIX or PWA app → reserve the name "CloudDesk"**, then copy
**Product management → Product identity**: `Package/Identity/Name`, `Package/Identity/Publisher` (CN=…),
`Package/Properties/PublisherDisplayName`. These three values go into `build-msix.ps1` (or the GitHub variables
`MSIX_IDENTITY_NAME`, `MSIX_PUBLISHER`, `MSIX_PUBLISHER_DISPLAY_NAME`).

## 2. Package (done, tested where possible)

| Item | Value |
|---|---|
| Method | electron-builder `dir` build → `store/build-msix.ps1` (makeappx from the Windows SDK). Same app files as the website installer |
| Package | `CloudDesk-2.5.0.msix`, version **2.5.0.0** (last part must be 0), x64, Windows 10 2004 (19041) or newer |
| Entry | `CloudDesk.exe`, `Windows.FullTrustApplication`, Start-menu tile "CloudDesk", icons from `build/icon.png` |
| Capabilities | `internetClient`, `microphone`, `webcam`, `runFullTrust` (restricted), `unvirtualizedResources` (restricted) |
| Data | `FileSystemWriteVirtualization` and `RegistryWriteVirtualization` **disabled**: the Store app uses the same `%APPDATA%\CloudDesk` as the website app (settings kept) and "My IP" can change the real Windows proxy setting |
| Protocol | `clouddesk://` declared in the manifest; the app no longer writes it to the registry when it runs from the Store (`process.windowsStore`) |
| Updates | Store updates (no self-updater exists in the app) |
| Admin rights | None (per-user package) |
| Signing | Store upload is unsigned; **Microsoft signs it after certification**. Local tests use a throw-away self-signed certificate "CN=CloudDesk Test" that is never distributed |

Restricted-capability justifications (paste into "Submission options"):
- **runFullTrust:** "CloudDesk is an Electron (Win32) desktop application packaged as MSIX with the Desktop Bridge."
- **unvirtualizedResources:** "CloudDesk is also distributed as a classic installer. Disabling write virtualization keeps
  one settings folder (%APPDATA%\CloudDesk) for both, so users who move to the Store version keep their settings. The
  'My IP' feature changes the user's Internet proxy setting (HKCU Internet Settings) only during a remote session the
  user has approved, and restores it when the session ends; with virtualization this setting would not take effect."

## 3. Store listing draft

- **Name:** CloudDesk
- **Category:** Productivity (alternative: Business)
- **Price:** Free. **Markets:** all available.
- **Short description (≤ 100):** Video meetings with remote help: control a Chrome window or a whole Windows PC, only after the owner approves.
- **Description:**

  CloudDesk puts a video meeting and remote help in one place. Talk face to face, chat and share your screen, and when
  the other person agrees, take over their Chrome window or their whole Windows desktop to fix a problem together.

  • Video and audio meetings – camera and microphone switch on and off separately; you join with the microphone off.
  • Chat and screen sharing – share your screen for the other person to watch (view only).
  • Desktop Access – see the whole screen of a Windows PC and use its mouse and keyboard, after the owner accepts.
  • Chrome Access – control the tabs of one Chrome window through the CloudDesk Browser Control extension.
  • My IP – choose whose internet connection the shared computer uses during a session: the owner's or yours.
  • Always with consent – every session starts with a request the owner accepts or rejects. The owner can pause or
    revoke at any time, and Ctrl+Alt+Shift+X stops Desktop Access instantly.
  • Activity report – every access session ends with a PDF report for both people.
  • Works with the website – meetings are shared with https://clouddesksite.com, so people in Google Chrome and people
    in the app can join the same meeting with a 6-character code.

  A free CloudDesk account (Gmail address) is required.

- **Features (short lines):** Video and audio meetings · Chat · View-only screen sharing · Desktop Access to a Windows PC with approval · Chrome Access with the CloudDesk extension · My IP network choice · Pause, revoke and emergency hotkey · PDF activity report after every session · Meetings shared with the CloudDesk website
- **Keywords (max 7):** remote desktop, remote support, screen sharing, video meeting, remote control, remote help, CloudDesk
- **Screenshots (1366 × 768, from the real app, `store/screenshots/`):**
  1. `01-login.png` – "Sign in with your CloudDesk account"
  2. `02-dashboard.png` – "Start or join a meeting from your dashboard"
  3. `03-create-meeting.png` – "Name a meeting and share its 6-character code"
  4. `04-meeting.png` – "Video meeting between the app and Chrome"
  5. `05-meeting-chat.png` – "Chat during the meeting"
  6. `06-desktop-access-request.png` – "Nothing is shared until the owner accepts"

  The camera tiles show Chromium's built-in test picture (the screenshots were taken automatically). For a nicer
  listing, retake 04–06 with real cameras (`node tests/store-screenshots.js`, see the file header).
- **App tile icon (300 × 300) / Store logo:** `store/listing/StoreIcon-300x300.png` (made from the app icon `build/icon.png`).
- **Privacy policy URL:** https://clouddesksite.com/cookie-policy.html (public "Privacy & Cookie Policy").
- **Website:** https://clouddesksite.com · **Support:** https://clouddesksite.com/desktop-app.html and clouddesksite@gmail.com
  (the Contact page needs a login, so it is not used as the support URL).
- **System requirements:** Windows 10 version 2004 or newer / Windows 11, 64-bit; internet connection; camera and
  microphone optional.
- **Age rating (IARC questionnaire) – suggested answers:** no violence, sexual content, gambling, drugs or bad language
  from the developer; **users can communicate with each other** (video, audio, chat) – answer Yes; **shares the user's
  location** – CloudDesk stores IP address and approximate place for security (shown to administrators only) – answer
  accordingly; digital purchases: none. Expected result: a low age rating with "Users Interact" notice.

## 4. Notes for certification (paste into "Notes for certification")

"CloudDesk needs a free account. Test account: <create a dedicated reviewer account on clouddesksite.com and put its
email/password here; OWNER>. To test a meeting: sign in, Create meeting, then open https://clouddesksite.com in Google
Chrome with a second account, Join with the 6-character code. Desktop Access: in Chrome press Request Desktop Access;
in the app press Accept and then Allow. Ctrl+Alt+Shift+X ends Desktop Access."

## 5. Review risks found (decisions for the OWNER, nothing changed)

1. **Privacy policy completeness (Policy 10.5.1).** The public policy does not yet mention that the activity report
   records the pages, clicks, typed text and screenshots of each access session. Suggested sentence for
   `cookie-policy.html` → Privacy: "**Activity reports:** after every Chrome Access or Desktop Access session CloudDesk
   creates a PDF for both participants with the pages and tabs opened, clicks, keys and typed text, and screenshots,
   in the order they happened. It is shown in the meeting, in the chat and on both participants' dashboards."
   (Privacy text – not changed without your approval.)
2. **Administrator monitoring without notice.** The policy discloses it truthfully; the Store has no specific rule
   against it, but a reviewer may question silent viewing. No behaviour change made.
3. **Policy 10.2.8 (changing Windows settings):** "My IP" changes the proxy setting via `reg.exe`. It happens only in a
   session the owner approved and is restored afterwards; a reviewer may ask for this to use the documented WinINet
   API and an explicit consent line. Proposal if rejected: switch to `InternetSetOption`/WinINet and show a one-line
   consent before the change.
4. **Restricted capabilities** (`runFullTrust`, `unvirtualizedResources`) need approval; new accounts are sometimes
   asked for more detail. Fallback: remove `unvirtualizedResources` (settings would then not be shared with the
   website app, and "My IP" in the Store app must be re-tested).
5. **Both versions on one PC:** Store app and website app are separate installs with two Start-menu entries but one
   settings folder; only one runs at a time (the second start hands over to the running one). Recommend users keep one.

## 6. Exact next steps

| # | Step | Who | Time |
|---|---|---|---|
| 1 | Approve one UAC prompt so the local test certificate is trusted (install tests) | OWNER (10 s) | **done** |
| 2 | Run the MSIX install/launch/update/uninstall/reinstall/side-by-side tests | Claude | **done: 18/18** |
| 3 | Create the Store account at storedeveloper.microsoft.com (Individual or Company, see §1) | OWNER | 15–30 min + Microsoft's check (minutes to 5 business days) |
| 4 | Reserve the name "CloudDesk", copy the three identity values | OWNER (or Claude with you watching) | 5 min |
| 5 | Rebuild the MSIX with the real identity, re-run tests, run the Windows App Certification Kit (needs admin) | Claude + one UAC prompt | ~1 h |
| 6 | Approve privacy sentence (§5.1), create the reviewer test account | OWNER approval | 10 min |
| 7 | Fill the listing (§3), upload package, answer age rating, submit | OWNER clicks Submit (Claude prepares every field) | ~1 h |
| 8 | Microsoft certification | Microsoft | usually up to 3 business days |
| 9 | Set `MSSTORE_URL` on the server → "Get it from Microsoft Store" button appears on the Download page | Claude after your approval | 10 min |

## 7. Submission readiness (checked 2026-12-11)

| Check | Result |
|---|---|
| Package builds from the current app (Electron 37.10.3, app 2.5.0) | Yes: `CloudDesk-2.5.0.msix`, version 2.5.0.0, x64, full-trust desktop app, Windows 10 2004 (19041) or later |
| Manifest | Display name CloudDesk; Application Id CloudDesk → CloudDesk.exe; capabilities internetClient, runFullTrust, unvirtualizedResources, microphone, webcam; `clouddesk://` protocol |
| Logos in the package | StoreLogo 50x50, Square44x44 (+ unplated), Square150x150, Wide310x150 – all present, generated from build/icon.png |
| Listing images | 6 screenshots 1366x768 (real app), Store icon 300x300 |
| Install / start | The rebuilt package installs and starts from WindowsApps (window "CloudDesk"); MSIX lifecycle tests 18/18 |
| Windows App Certification Kit | Overall **PASS** (`certification-evidence/wack/`); only the optional S-mode test "Blocked executables" reports Electron binaries and the Desktop Access helpers |
| **Identity** | **Not final:** `CloudDesk.CloudDesk.Test` / `CN=CloudDesk Test` (test values). The upload package must be rebuilt with the Partner Center values (step 4–5), then WACK re-run |
| Privacy policy | **Needs the owner's approval** of the activity-report / admin-monitoring wording (§5) |

**Verdict:** technically ready; the package is not uploadable until it is rebuilt with your Partner Center identity
(a 10-minute step once you give me the three values), and the privacy wording is approved.

