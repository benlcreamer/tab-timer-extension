#!/bin/bash
# Run ./start-linux.sh (or double-click and choose "Run in terminal"). Keep it open while you play.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Final Third needs Node.js 18 or newer: https://nodejs.org/en/download (or your package manager)."
  exit 1
fi
[ -d node_modules/ws ] || npm install --omit=dev --no-audit --no-fund || exit 1
exec node server/index.js --open
