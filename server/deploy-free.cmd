@echo off
setlocal
cd /d "%~dp0"
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER_LOG_PATH=%TEMP%\biobling-free-deploy.log"
set "CLI=..\..\.worker-tool-cache\_npx\d77349f55c2be1c0\node_modules\.bin\wrangler.cmd"
if not exist "%CLI%" (
  call npm.cmd install --prefix "%TEMP%\biobling-worker-tools" --no-save wrangler@4.163.0
  if errorlevel 1 goto fail
  set "CLI=%TEMP%\biobling-worker-tools\node_modules\.bin\wrangler.cmd"
)
echo Checking BioBling Free Member and classroom permissions...
if not exist node_modules\linkedom (
  call npm.cmd ci --ignore-scripts
  if errorlevel 1 goto fail
)
node --test test/free-library.test.mjs test/free-documents.test.mjs test/free-tree.test.mjs test/security.test.mjs test/drive.test.mjs test/documents.test.mjs
if errorlevel 1 goto fail
call "%CLI%" deploy --dry-run --keep-vars
if errorlevel 1 goto fail
call "%CLI%" whoami 2>&1 | findstr /i /c:"logged in with" >nul
if errorlevel 1 (
  call "%CLI%" login
  if errorlevel 1 goto fail
)
echo Deploying biobling-api with existing Drive settings and secrets...
call "%CLI%" deploy --keep-vars
if errorlevel 1 goto fail
node -e "const base='https://biobling-api.biobling-secure-api.workers.dev';(async()=>{for(let i=0;i<10;i++){try{const h=await(await fetch(base+'/health')).json();const l=await(await fetch(base+'/free/list')).json();if(h.freeTree&&h.freeDocuments&&h.freeLibrary&&h.driveSync&&h.wordExams&&!h.maintenance&&Array.isArray(l.items))return;}catch{}await new Promise(r=>setTimeout(r,3000));}throw Error('Could not verify the release. Check the Worker before retrying.')})()"
if errorlevel 1 goto fail
echo SUCCESS - BioBling Free Library is active. Reload https://biobling.vercel.app/
pause
exit /b 0
:fail
echo Deployment was not verified. Keep this window open to review the error.
pause
exit /b 1
