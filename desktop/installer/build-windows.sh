#!/usr/bin/env bash
# Builds desktop/dist/CloudDesk-Setup-2.2.0.exe (Windows 64-bit) WITHOUT npm: the app uses only Electron's own APIs
# (Windows mouse/keyboard go through the built-in PowerShell, see src/input/win32ps.js).
# Needs an Electron Windows zip (github.com/electron/electron/releases, electron-vX-win32-x64.zip) and NSIS
# (makensis; the electron-builder-binaries "nsis" package contains a Linux makensis).
#   ELECTRON_WIN_ZIP=/path/electron-v37.2.6-win32-x64.zip NSIS_DIR=/path/nsis ./build-windows.sh
#
# Optional code signing (only when CERT_PFX is set; see INSTALL-WINDOWS.md, "Code signing"):
#   CERT_PFX=/path/cert.pfx CERT_PASSWORD='...' ELECTRON_WIN_ZIP=... NSIS_DIR=... ./build-windows.sh
# Signs CloudDesk.exe (before it is packed into the installer) and CloudDesk-Setup-2.2.0.exe.
# On Linux this uses osslsigncode (sudo apt install osslsigncode). On Windows, BUILD-INSTALLER.bat signs
# with the certificate instead (electron-builder, CERT_PFX + CERT_PASSWORD).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DESK="$(cd "$HERE/.." && pwd)"
WORK="$(mktemp -d)"
TIMESTAMP_URL="${TIMESTAMP_URL:-http://timestamp.digicert.com}"

# sign_file <in> <out>: signs a Windows .exe with the PFX certificate (SHA-256 + timestamp).
sign_file() {
  command -v osslsigncode >/dev/null 2>&1 || { echo "CERT_PFX is set but osslsigncode is not installed." >&2; exit 1; }
  local pass_args=()
  if [ -n "${CERT_PASSWORD:-}" ]; then pass_args=(-pass "$CERT_PASSWORD"); fi
  osslsigncode sign -pkcs12 "$CERT_PFX" "${pass_args[@]}" -n "CloudDesk" -h sha256 \
    -ts "$TIMESTAMP_URL" -in "$1" -out "$2.signed"
  mv -f "$2.signed" "$2"
  echo "Signed: $2"
}

mkdir -p "$WORK/CloudDesk" "$DESK/dist"
unzip -q "$ELECTRON_WIN_ZIP" -d "$WORK/CloudDesk"
mv "$WORK/CloudDesk/electron.exe" "$WORK/CloudDesk/CloudDesk.exe"
rm -f "$WORK/CloudDesk/resources/default_app.asar"
APPDIR="$WORK/CloudDesk/resources/app"
mkdir -p "$APPDIR/build"
cp -r "$DESK/src" "$DESK/ui" "$APPDIR/"
cp "$DESK/package.json" "$DESK/config.json" "$APPDIR/"
# CLOUDDESK_SERVER_URL=https://your-live-site builds the server address into the app (live hosting)
if [ -n "${CLOUDDESK_SERVER_URL:-}" ]; then printf '{ "server": "%s" }\n' "$CLOUDDESK_SERVER_URL" > "$APPDIR/config.json"; fi
cp "$DESK/build/icon.png" "$DESK/build/icon.ico" "$APPDIR/build/"
rm -f "$DESK"/dist/CloudDesk-Setup-*.exe
if [ -n "${CERT_PFX:-}" ]; then
  sign_file "$WORK/CloudDesk/CloudDesk.exe" "$WORK/CloudDesk/CloudDesk.exe"
fi
cd "$HERE"
NSISDIR="$NSIS_DIR" "$NSIS_DIR/linux/makensis" -V2 -DSRCDIR="$WORK/CloudDesk" -DOUTFILE="$DESK/dist/CloudDesk-Setup-2.2.0.exe" installer.nsi
if [ -n "${CERT_PFX:-}" ]; then
  sign_file "$DESK/dist/CloudDesk-Setup-2.2.0.exe" "$DESK/dist/CloudDesk-Setup-2.2.0.exe"
else
  echo "Note: not signed (CERT_PFX not set). SmartScreen will warn until the installer is signed."
fi
rm -rf "$WORK"
ls -la "$DESK/dist/"
