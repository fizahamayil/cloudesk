# CloudDesk for Android

A Capacitor 7 app that opens the live CloudDesk website (`https://clouddesksite.com`) in a hardened Android
web view. It uses the **same backend, database, accounts and meeting codes** as the website and the Windows app. There
is no separate login, server or database.

## What works on Android
- Sign up, email verification, log in, Remember me, forgot and reset password (same account everywhere)
- Dashboard, create a meeting, join with a 6-character code
- Camera and microphone (Android asks the first time), chat, participant list, End Call
- Light and dark theme, phone and tablet layouts

## What does not work on Android (hidden in the app, not shown as dead buttons)
| Feature | Why |
|---|---|
| Screen sharing (Share) | Android web views do not support `getDisplayMedia` |
| Hosting **Chrome Access** | Needs the CloudDesk Chrome extension. Chrome on Android has no extensions |
| Hosting **Desktop Access** | Needs the Windows desktop app |
| "Continue with Google" | Google blocks OAuth sign-in inside embedded web views. Use email and password |
| Desktop app download and launch, extension setup | Desktop-only |

Meetings created in the Android app are created **without browser control**, because the server refuses
browser-control meetings without the extension. Requesting access to another person's Chrome or desktop from the phone
is not tested on touch screens yet.

## Build (needs a computer with Android Studio)
Not installed on the development PC: **JDK 21** and the **Android SDK** (both come with Android Studio).
```
cd mobile
npm install
npx cap sync android
npx cap open android            # opens Android Studio, then Run on a device or emulator
npm run apk:debug               # debug APK: android/app/build/outputs/apk/debug/
npm run aab:release             # Play Store bundle: android/app/build/outputs/bundle/release/
```
Release signing: create `mobile/android/keystore.properties` (git-ignored, never commit it):
```
storeFile=C:/path/outside/the/project/clouddesk-release.jks
storePassword=...
keyAlias=clouddesk
keyPassword=...
```
Publishing on Google Play needs a Play Console account ($25 one-time fee plus identity verification). That is your decision.

## Security choices
- Only `clouddesksite.com` may load inside the app (`allowNavigation`). No cleartext http, no mixed content.
- Web debugging is off in release builds. Backups and device-transfer of app data are disabled, so the login is never
  copied off the phone.
- The website's own session rules apply (1-day login, or 30 days with Remember me, revocable by admins).
