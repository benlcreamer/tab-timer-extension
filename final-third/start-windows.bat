@echo off
rem Double-click to start Final Third on Windows. Keep this window open while you play.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Final Third needs Node.js ^(free^). Opening the download page...
  echo Install the LTS version, then double-click this file again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
if not exist node_modules\ws (
  echo First run: installing the game server ^(takes a few seconds^)...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo Install failed.
    pause
    exit /b 1
  )
)
node server\index.js --open
pause
