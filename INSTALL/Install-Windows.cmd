@echo off
setlocal
powershell.exe -NoLogo -NoProfile -File "%~dp0install-windows.ps1" %*
set "INSTALL_STATUS=%ERRORLEVEL%"
if not "%INSTALL_STATUS%"=="0" (
  echo.
  echo Installation did not complete. Review the message above.
  pause
)
exit /b %INSTALL_STATUS%
