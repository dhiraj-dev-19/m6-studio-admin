@echo off
cd /d "%~dp0"
node --env-file=.env.local setup.js activate
pause
exit /b

