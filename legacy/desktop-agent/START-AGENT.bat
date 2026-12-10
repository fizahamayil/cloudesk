@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0agent"
title CloudDesk Agent

echo ========================================
echo        CloudDesk Agent Starting...
echo ========================================
echo This Agent controls THIS computer only, after you accept Browser Access.
echo It listens on 127.0.0.1 only; do not expose port 8765 to the internet.
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the current Node.js LTS version first.
  pause
  exit /b 1
)

set "ORIGIN_FILE=%~dp0agent-origin.txt"
set "CLOUDDESK_ORIGIN="
if exist "%ORIGIN_FILE%" set /p "CLOUDDESK_ORIGIN="<"%ORIGIN_FILE%"
if "!CLOUDDESK_ORIGIN!"=="" (
  set /p "CLOUDDESK_ORIGIN=Paste CloudDesk website origin (Enter for http://localhost:3000): "
  if "!CLOUDDESK_ORIGIN!"=="" set "CLOUDDESK_ORIGIN=http://localhost:3000"
  >"%ORIGIN_FILE%" echo !CLOUDDESK_ORIGIN!
)
set "ALLOWED_ORIGINS=!CLOUDDESK_ORIGIN!"
echo.
echo Allowed website origin: !ALLOWED_ORIGINS!
echo Origin is saved in agent-origin.txt; it will not ask again unless that file is deleted.
echo Do not include /login.html or any other path. Keep this window open during Browser Access.
echo.
if not exist node_modules\ws (
  echo Installing Agent packages for the first time. Internet is required...
  call npm install
  if errorlevel 1 (
    echo Agent package installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)
if not exist node_modules\@nut-tree-fork\nut-js (
  echo Installing missing desktop-control dependency...
  call npm install
  if errorlevel 1 (
    echo Agent dependency installation failed.
    pause
    exit /b 1
  )
)
node agent.js
pause
