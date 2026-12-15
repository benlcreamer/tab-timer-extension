#!/bin/bash
# Double-click to start Final Third on a Mac. Keep this window open while you play.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Final Third needs Node.js (free). Opening the download page..."
  echo "Install the LTS version, then double-click this file again."
  open "https://nodejs.org/en/download"
  read -r -p "Press Enter to close."
  exit 1
fi
if [ ! -d node_modules/ws ]; then
  echo "First run: installing the game server (takes a few seconds)..."
  npm install --omit=dev --no-audit --no-fund || { read -r -p "Install failed. Press Enter to close."; exit 1; }
fi
node server/index.js --open
read -r -p "The server stopped. Press Enter to close."
