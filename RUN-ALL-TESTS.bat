@echo off
title CloudDesk - run all automated tests
setlocal
cd /d "%~dp0"
rem Runs every CloudDesk test suite and writes TEST-RESULTS-<date>.md in this folder.
rem Needs Node.js (nodejs.org) and Google Chrome. Close any CloudDesk server first: the tests start their own on port 3000.
where npm >nul 2>&1
if errorlevel 1 (
  echo Node.js is needed to run the tests. Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
echo [1/4] Installing the backend packages...
pushd backend & call npm install --no-audit --no-fund & popd
echo [2/4] Installing the test packages...
pushd tests & call npm install --no-audit --no-fund & popd
echo [3/4] Installing Electron for the desktop-app tests (about 100 MB the first time)...
pushd desktop & call npm install --no-audit --no-fund & popd
echo [4/4] Running all suites. This takes a while; windows of Chrome and CloudDesk will open and close by themselves.
pushd tests & node run-all.js %* & popd
echo.
echo Done. Open the TEST-RESULTS-*.md file in this folder and bring it to the next Claude session.
pause
