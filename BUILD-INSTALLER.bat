@echo off
title CloudDesk - Build the Windows installer
setlocal
cd /d "%~dp0desktop"

rem electron-builder unpacks tools with symbolic links, which Windows only allows as administrator.
net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for administrator permission...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

where npm >nul 2>&1
if errorlevel 1 (
  echo Node.js is needed on THIS computer only, to build the installer. People who install CloudDesk do not need it.
  echo Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   CloudDesk - Build the Windows installer
echo ============================================================
echo.
echo Server address the app should open.
echo   Same computer only: http://localhost:3000
echo   Other computers:    your https address, for example your Dev Tunnel
echo   Leave empty: https://clouddesksite.com (the live CloudDesk website)
echo.
set "SERVER=https://clouddesksite.com"
set /p "SERVER=Server address [https://clouddesksite.com]: "
node -e "require('fs').writeFileSync('config.json', JSON.stringify({server: process.argv[1]||''})+'\n')" "%SERVER%"

echo.
echo [1/2] Downloading the build tools. A few minutes the first time...
call npm install --no-audit --no-fund
if errorlevel 1 goto :failed

rem Remove installers from older versions so only the new one is left in dist.
del /q "dist\CloudDesk-Setup-*.exe" >nul 2>&1

rem Optional code signing: set CERT_PFX (path to the .pfx file) and CERT_PASSWORD before running this file.
rem electron-builder signs CloudDesk.exe and the installer with the certificate (SHA-256, timestamped).
if defined CERT_PFX (
  echo Signing with the certificate: %CERT_PFX%
  set "CSC_LINK=%CERT_PFX%"
  set "CSC_KEY_PASSWORD=%CERT_PASSWORD%"
) else (
  echo Not signed: CERT_PFX is not set. Windows SmartScreen will warn people until the installer is signed.
)

echo.
echo [2/2] Building the installer...
call npx electron-builder --win --x64 --publish never
if errorlevel 1 (
  echo.
  echo First attempt failed. Trying again without editing the program file...
  call npx electron-builder --win --x64 --publish never -c.win.signAndEditExecutable=false
  if errorlevel 1 goto :failed
)

echo.
echo ============================================================
echo   Done. The installer is in the folder desktop\dist :
dir /b "dist\CloudDesk-Setup-*.exe"
echo.
echo   Run it ONCE. After that, open CloudDesk from its desktop icon.
echo   Users can also download it from your server: Desktop App page.
echo ============================================================
start "" "dist"
pause
exit /b 0

:failed
echo.
echo The build did not finish. Check your internet connection and run this file again.
pause
exit /b 1
