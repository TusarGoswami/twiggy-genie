@echo off
cd /d "%~dp0"

echo Starting Twiggy Genie Server (http://localhost:4000)...
start "Twiggy Genie Server" cmd /k "pnpm dev:server"

echo Starting Twiggy Genie Web (http://localhost:3000)...
start "Twiggy Genie Web" cmd /k "pnpm --filter @twiggy/web dev"

timeout /t 4 /nobreak >nul
start "" "http://localhost:3000"
