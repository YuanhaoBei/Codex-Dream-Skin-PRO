@echo off
setlocal
cd /d "%~dp0windows"
echo ============================================
echo   Codex Dream Skin - 一键安装并启动
echo ============================================
echo.
echo [1/2] 正在安装 Dream Skin 引擎...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\install-dream-skin.ps1"
if errorlevel 1 goto fail
echo.
echo [2/2] 正在启动带皮肤的 Codex...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\start-dream-skin.ps1" -PromptRestart
echo.
echo 完成。如需更换背景图，请在开始菜单打开 Codex Dream Skin - Tray。
echo.
pause
exit /b 0
:fail
echo.
echo 安装失败，请查看上方报错信息。
echo.
pause
exit /b 1
