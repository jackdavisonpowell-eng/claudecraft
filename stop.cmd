@echo off
rem Stop the Qwen4 bot and the Minecraft server (only this project's processes).
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*qwen-minecraft\runtime*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
