@echo off
REM Double-click this file to start the Restaurant Operations Command Center.
REM Keep this window open while you use the app.

cd /d "%~dp0"

echo.
echo   Restaurant Operations Command Center
echo   ------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed on this computer.
  echo.
  echo   This app needs it to run. Opening nodejs.org for you now - download
  echo   the LTS version, install it, then double-click this file again.
  start "" "https://nodejs.org/en/download"
  echo.
  pause
  exit /b 1
)

node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22||(a===22&&b>=5)?0:1)"
if errorlevel 1 (
  echo   The installed Node.js is older than v22.5, which this app needs.
  echo.
  echo   Opening nodejs.org - install the LTS version, then try again.
  start "" "https://nodejs.org/en/download"
  echo.
  pause
  exit /b 1
)

REM --ensure rebuilds only when the data is missing or was left half-built, so an
REM interrupted first run repairs itself on the next launch.
if not exist "data\ops.db" echo   First run: building ten weeks of restaurant data ^(about two seconds^)...
node --no-warnings src\db\seed.js --ensure
if errorlevel 1 (
  echo.
  echo   Could not build the restaurant data. The message above says why.
  pause
  exit /b 1
)

for /f %%p in ('node -e "const net=require('net');const free=(p)=>new Promise(r=>{const s=net.createServer();s.once('error',()=>r(false));s.once('listening',()=>s.close(()=>r(true)));s.listen(p,'127.0.0.1')});(async()=>{for(let p=3000;p<3010;p+=1)if(await free(p))return console.log(p);console.log(3000)})()"') do set PORT=%%p

echo   Opening http://localhost:%PORT% in your browser.
echo   Leave this window open. Close it ^(or press Ctrl+C^) to stop the app.
echo.

start "" "http://localhost:%PORT%"
node --no-warnings server.js
pause
