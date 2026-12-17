@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.18+ is required. Install Node.js LTS and run START.bat again.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a<22 || (a===22 && b<18) ? 1 : 0)"
if errorlevel 1 (
  echo Update Node.js to 22.18 or newer, then run START.bat again.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 goto failed
if not exist "node_modules\.package-lock.json" (
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
call npm run build
if errorlevel 1 goto failed
echo Open the URL printed by OVERLOAD after the server starts.
echo Press Ctrl+C to stop the server.
call npm start
if errorlevel 1 goto failed
exit /b 0

:failed
echo OVERLOAD could not start. See the error above. Check npm access and the server port.
pause
exit /b 1
