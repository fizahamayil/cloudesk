#!/bin/sh
# Builds the Mac app. Run on a Mac: Apple's disk-image tools exist only there.
cd "$(dirname "$0")" || exit 1
npm install --no-audit --no-fund && npx electron-builder --mac --publish never && open dist
