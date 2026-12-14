@echo off
setlocal
cd /d "%~dp0"
title BioBling - Publish private Drive integration
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER=wrangler.cmd"
if exist "..\..\.worker-tool-cache\_npx\d77349f55c2be1c0\node_modules\.bin\wrangler.cmd" set "WRANGLER=..\..\.worker-tool-cache\_npx\d77349f55c2be1c0\node_modules\.bin\wrangler.cmd"
if not exist "%WRANGLER%" (
  where wrangler.cmd >nul 2>&1
  if errorlevel 1 (
    echo Install wrangler 4.163.0 locally for this release.
    call npm.cmd install --prefix "%TEMP%\biobling-wrangler" --no-save wrangler@4.163.0
    if errorlevel 1 goto failed
    set "WRANGLER=%TEMP%\biobling-wrangler\node_modules\.bin\wrangler.cmd"
  )
)
if not exist wrangler.jsonc (
  echo Missing local BioBling Worker configuration. Run from the configured server folder.
  goto failed
)
echo Checking BioBling server code...
node --check src\domain.mjs
if errorlevel 1 goto failed
node --check src\worker.mjs
if errorlevel 1 goto failed
node --check src\documents.mjs
if errorlevel 1 goto failed
node --test test\drive.test.mjs test\documents.test.mjs
if errorlevel 1 goto failed
node --check src\word.mjs
if errorlevel 1 goto failed
call "%WRANGLER%" deploy --dry-run --keep-vars
if errorlevel 1 goto failed
if /i "%~1"=="--dry-run" exit /b 0
echo Updating the existing biobling-api Worker. Keep this window open during Cloudflare sign-in.
call "%WRANGLER%" whoami 2>&1 | findstr /i /c:"logged in with" >nul
if errorlevel 1 (
  echo Please sign in to Cloudflare in the browser.
  call "%WRANGLER%" login
  if errorlevel 1 goto failed
)
call "%WRANGLER%" deploy --keep-vars
if errorlevel 1 goto failed
echo Checking the live API...
node -e "fetch('https://biobling-api.biobling-secure-api.workers.dev/health',{cache:'no-store'}).then(r=>r.json()).then(r=>{if(!r.driveSync || r.maintenance)throw Error('Drive integration has not been detected yet.')}).catch(e=>{console.error(e.message);process.exitCode=1})"
if errorlevel 1 goto failed
echo SUCCESS - Drive integration is enabled. Reload BioBling.
pause
exit /b 0
:failed
echo Could not verify the release. Check the message above. Do not share credentials.
if /i "%~1"=="--dry-run" exit /b 1
pause
exit /b 1
