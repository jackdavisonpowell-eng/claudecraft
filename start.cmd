@echo off
rem Start the Minecraft server and the bot. Needs the model endpoint from mindcraft/profiles/qwen4.json up.
cd /d "%~dp0server"
start "qwen-mc-server" /min "%~dp0runtime\java\bin\java.exe" -Xms1G -Xmx3G -jar server.jar nogui
timeout /t 15 /nobreak >nul
cd /d "%~dp0mindcraft"
start "qwen-mc-bot" /min "%~dp0runtime\node\node.exe" main.js
