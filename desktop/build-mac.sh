#!/bin/sh
# Builds CloudDesk for macOS (Intel x64 + Apple Silicon arm64): DMG + ZIP in desktop/dist.
# Must run ON A MAC: Apple's disk-image and signing tools exist only there.
#
# Unsigned (default): works for testing; macOS Gatekeeper will block a normal double-click
#   (right-click > Open, or System Settings > Privacy & Security > Open Anyway).
# Signed + notarized (for distribution): needs a paid Apple Developer Program membership ($99/year) and
#   a "Developer ID Application" certificate in the Mac's keychain. Then run:
#     CSC_NAME="Developer ID Application: Your Name (TEAMID)" \
#     APPLE_ID="you@example.com" APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx" APPLE_TEAM_ID="TEAMID" \
#     ./build-mac.sh
#   Never put these values in a file in this project.
cd "$(dirname "$0")" || exit 1
npm install --no-audit --no-fund || exit 1
if [ -n "$CSC_NAME" ] && [ -n "$APPLE_ID" ] && [ -n "$APPLE_TEAM_ID" ]; then
  echo "Signing with: $CSC_NAME (hardened runtime, notarized by Apple)"
  npx electron-builder --mac --publish never \
    -c.mac.identity="${CSC_NAME#Developer ID Application: }" -c.mac.hardenedRuntime=true -c.mac.gatekeeperAssess=false -c.mac.notarize=true || exit 1
else
  echo "Not signed (CSC_NAME / APPLE_ID / APPLE_TEAM_ID not set): test build only."
  npx electron-builder --mac --publish never || exit 1
fi
open dist
