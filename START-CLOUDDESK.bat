@echo off
setlocal
cd /d "%~dp0"
title CloudDesk Server

echo ========================================
echo          CloudDesk Starting...
echo ========================================
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the current Node.js LTS version first.
  pause
  exit /b 1
)

cd /d "%~dp0backend"
if not exist node_modules\express (
  echo Installing backend packages (first run only, needs internet)...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)
start "CloudDesk Backend" /D "%~dp0backend" cmd /k "node server.js"
timeout /t 3 /nobreak >nul
start "" "http://localhost:3000/login.html"
echo.
echo CloudDesk local site: http://localhost:3000/login.html
echo If login says "Database is not connected yet", wait until the Backend window shows "MongoDB Connected" (first run can take a few minutes).
echo Problem with login? Open http://localhost:3000/api/health - it shows what is missing.
echo Keep the Backend window open. Chrome Access needs the CloudDesk Browser Control extension 1.9.0, downloaded from THIS server (Dashboard - Install Chrome Extension), in Chrome on every computer whose Chrome may be shared.
echo Sign-up needs email settings in backend\.env (SMTP_* or GMAIL_*). Test them with: node test-mail.js you@gmail.com  (in the backend folder)
