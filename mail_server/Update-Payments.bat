@echo off
setlocal
set "UPDATER=%TEMP%\VOLMAX-Update-%RANDOM%-%RANDOM%.ps1"
copy /Y "%~dp0Update-Payments.ps1" "%UPDATER%" >nul
if errorlevel 1 (
  echo Cannot copy updater.
  pause
  exit /b 1
)
start "VOLMAX Payments Update" /D "%TEMP%" "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%UPDATER%"
