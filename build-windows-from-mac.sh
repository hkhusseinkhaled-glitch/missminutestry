#!/usr/bin/env bash
# Builds the Windows installer + portable exe from a Mac (no Windows PC needed).
# Note: without Wine the .exe keeps Electron's default file icon (the app itself still shows Miss Minutes).
set -e
cd "$(dirname "$0")"
npm install
npm run dist:win:from-mac
echo; echo "Done. Look in ./dist"
open dist
