# CloudDesk 2.2.0 — Report

Sab kuch isi ek ZIP mein hai:

| Kya | Kahan |
|---|---|
| Website + server + desktop app ka code | yahi folder |
| Windows installer (89 MB, code-sign nahi) | `desktop/dist/CloudDesk-Setup-2.2.0.exe` |
| Screenshots (pehle / baad, dark, mobile, admin) | `screenshots/` |
| Saari tabdeeliyan | `CHANGES.md` |
| Har test suite ka result | `TEST-RESULTS-*.md` (sab se nayi date) |

ZIP mein jaan boojh kar nahi: `node_modules`, `backend/.env`, `backend/data/jwt-secret.txt`.

## Chalana (terminal)
```
cd C:\...\CloudDesk-2.2.0\backend
npm install        (sirf pehli dafa)
npm start
```
Ya `START-CLOUDDESK.bat` par double-click. Purani `backend\.env` (aur `backend\data\jwt-secret.txt`) naye folder mein copy kar lo.

---

## 1. Admin — ab bilkul alag account (professional tareeqa)
- **Kholna:** website ke footer mein "...from anywhere." ke neeche **"Admin authorities"** par click karo
  (live website par bhi yahi). Admin sign-in khulta hai — password ke baghair kuch nahi dikhta.
- **Ghalat password:** pehli dafa "try again". **Doosri dafa ghalat** hote hi website ki main email (jis Gmail se
  server emails bhejta hai — `.env` ka `GMAIL_USER`, aur `OFFICIAL_EMAIL` agar likha ho) par **security alert**
  aata hai: waqt, IP address aur browser ke saath. 5 ghalat tries par 15 minute lock.
- Admin page ka address: **http://localhost:3000/admin** (live par: `https://aapki-website/admin`).
- Admin ka **apna username + password** hai. Koi user account wahan login **nahi** kar sakta, aur user website par
  Admin ka koi link nahi. Ek account ya user hai ya admin.
- **Pehli dafa (terminal / file nahi):** server wale computer par `http://localhost:3000/admin` kholo →
  **"Create the admin account"** form → username, password (2 dafa), recovery email → **Create**. Bas.
  Yeh form sirf server wale computer par aata hai; dev tunnel ya doosre computer se kabhi nahi.
- **Live hosting par (terminal nahi):** hosting dashboard ki *Environment variables* mein ek dafa
  `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_EMAIL` likh do — server start hote hi admin account bana deta hai.
- **Password bhool gaye:** sign-in par **"Forgot password?"** → admin email par 6-digit code → naya password.
  Server wale computer par "Set a new password here" se seedha bhi badal sakte ho.
- **Settings:** upar admin ke naam par click → **Account settings** (naam, username, email, password).
- **User delete:** table mein user par click → **Delete this user** → `DELETE` likho → user database se khatam
  (account, online history, meetings). Woh agli request par khud logout ho jata hai.
- **Hifazat:** password sirf hash (scrypt) ki shakal mein database mein; mazboot password zaroori; 5 ghalat tries =
  15 minute lock; ghalat username aur ghalat password ka ek hi jawab; session 2 ghante; "Sign out" / password badalne
  par sessions khatam; admin data kabhi cache ya Google mein nahi.

### Admin reset (password bhool gaye / naya admin banana)
- **Terminal se:** `backend` folder mein `npm run reset-admin` → server band karke dobara `npm start` →
  `http://localhost:3000/admin` par naya admin account banao. Users aur meetings ko kuch nahi hota.
- **Website se (server wale computer par):** Admin sign-in → "Forgot password?" → **"Set a new password here"**
  (naya username, recovery email aur password).
- **Email code** sirf tab aata hai jab `.env` mein Gmail settings hon, aur "Forgot" mein **admin ka username ya admin
  ki recovery email** likho — koi aur email likhne par code nahi jata. Recovery email na ho to saaf message aata hai.

## 2. IP, location aur MAC
- **Server wala computer:** pehle `::1` / "Local network" aata tha. Ab us computer (aur usi network) ka **asli public
  IP** aur shehar aata hai ("same network as the server").
- **Location sahi:** IP se shehar aksar ghalat hota hai (internet company aksar poore ilaqe ko kisi aur shehar ke hub se
  chalati hai — Sargodha bhi shayad isi wajah se aa raha tha). Ab:
  - Chrome dashboard par **ek dafa location ki ijazat** maangta hai; "Allow" karo to **asli shehar** aata hai — admin page
    par **"precise"** likha hota hai.
  - Desktop app **Windows location** use karta hai (Windows Settings → Privacy → Location on hona chahiye).
  - Ijazat na ho to IP wala andaza — **"approx."** likha hota hai.
  - Sirf shehar ka naam save hota hai, coordinates kabhi nahi.
- **Desktop app ka MAC:** app ab MAC / computer name khud bhi har heartbeat ke saath bhejta hai, is liye zaroor
  pohanchta hai. (Aap ke PC par shayad purani 2.1.1 app chal rahi thi — nayi 2.2.0 install karo.)

## 3. Desktop app — localhost link nahi daalna padega
- App **usi website** se connect hota hai jahan se installer download kiya (installer khud yaad rakhta hai).
- Server band ho to app intezar karta hai aur server chalte hi **khud** khul jata hai.
- Kabhi address poochhe to website ke **Download** page par **"Already installed? Open in the app"** dabao — app usi
  website se jud jata hai.
- **Live karne par:** website ka address jaise `https://clouddesk.example.com` hoga. `BUILD-INSTALLER.bat` chala kar
  yahi address likho — naya installer hamesha isi se connect hoga. Tafseel: `README.md` section **2b. Going live**.
  (AWS S3 sirf static files chalata hai; CloudDesk ko Node.js server chahiye — VPS / Render / Railway.)

## 4. Baaqi
- **Download page:** logged in ho to ab upar "Log in / Get started" nahi, apna user menu aata hai.
- Login ke baad wapas usi page par jaate ho jis ne login maanga tha.
- **Version kahin nahi:** website, download ka naam (`CloudDesk-Setup.exe`), installer ka title, extension — sab se hata diya.

## Test results
**35 of 36 test suites pass, 0 fail, 1 did not run** (input-pipeline needs real Windows).

| Suite | Result |
|---|---|
| api | 77/77 passed |
| login | 13/13 passed |
| email | 34/34 passed |
| extension | 50/50 checks passed |
| meeting | 75/75 checks passed |
| old-extension | 5/5 checks passed |
| background | 10/10 checks passed |
| tunnel | 13/13 tunnel checks passed |
| signup-ui | 10/10 checks passed |
| pages | 13 passed, 0 failed (check lines) |
| audit | 42/42 checks passed |
| multi | 23/23 checks passed |
| network | 38/38 checks passed |
| desktop-api | 59/59 passed |
| desktop-unit | 72/72 passed |
| desktop | 40/40 passed |
| desktop-app | 42/42 checks passed |
| app-handoff | 26 passed, 0 failed |
| app-features | 43 passed, 0 failed |
| audio | 32 passed, 0 failed |
| ip-info | 15/15 passed |
| ui-dashboard-ip | 31/31 passed |
| app-dashboard | 16 passed, 0 failed |
| cache | 6/6 passed |
| ui-dashboard-download | 26/26 passed |
| pages-smoke | 81/81 passed |
| clock-skew | 12/12 checks passed |
| zoom-scroll | 17/17 checks passed |
| input-lag | 5/5 passed |
| input-pipeline | did not run — needs Windows PowerShell 7 |
| desktop-audio | 18/18 checks passed |
| desktop-soak | 10/10 checks passed |
| presence | 65/65 passed |
| ui-presence | 43/43 checks passed |
| admin-auth | 74/74 passed |
| login-return | 4/4 passed |


## Windows par khud check karna (yahan Windows nahi hai)
1. Purani app uninstall karke `CloudDesk-Setup-2.2.0.exe` install karo — app khud website khole (address na maange).
2. Server wale PC par `http://localhost:3000/admin` → admin account banao. Doosre PC se dev tunnel link + `/admin`
   kholo — sirf **sign in** aana chahiye, "Create" nahi.
3. Admin page par apne PC ki desktop app ka **MAC + computer name** aur **public IP** dekho.
4. Chrome dashboard par location **Allow** karo → admin page par shehar **"precise"** ke saath sahi aana chahiye.
   Desktop app ke liye Windows Settings → Privacy & security → Location → "Let desktop apps access your location" on.
5. Gmail settings ke saath "Forgot password?" ka code email par aata hai ya nahi.
