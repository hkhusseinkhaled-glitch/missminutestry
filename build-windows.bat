@echo off
REM Run this on a Windows PC that has Node.js installed (https://nodejs.org).
REM Result: dist\Miss-Minutes-Buddy-Setup-1.0.0.exe  (installer)
REM         dist\Miss-Minutes-Buddy-Portable-1.0.0.exe (no install, just run)
cd /d "%~dp0"
call npm install || goto :fail
call npm run dist:win || goto :fail
echo.
echo Done. Look in the "dist" folder.
explorer dist
goto :eof
:fail
echo Build failed - see the messages above.
pause
