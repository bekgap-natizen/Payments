@echo off
setlocal
cd /d "%~dp0"
title VOLMAX Payments 2.0 TEST
echo Starting the isolated Payments 2.0 test server on port 8892...
"%~dp0python\python.exe" -m payments_v2.server
if errorlevel 1 (
  echo Startup failed. Check that the archive has been extracted and this test server is not already running.
  pause
)
endlocal
