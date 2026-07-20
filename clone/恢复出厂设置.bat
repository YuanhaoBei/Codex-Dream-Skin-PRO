@echo off
setlocal
title Codex Dream Skin - Reset
echo ============================================
echo   Codex Dream Skin - 恢复出厂设置
echo ============================================
echo.
echo 此操作将删除所有皮肤数据：
echo   - 已保存的所有主题
echo   - 导入过的全部背景图
echo   - 当前主题、引擎、日志
echo.
echo 不会删除：Codex 应用本体、登录态、对话记录
echo.
echo 删除后需重新运行安装器才能再次使用皮肤。
echo.
choice /c YN /n /m "确认清空全部皮肤数据？按 Y 继续，按 N 取消："
if errorlevel 2 goto cancel

echo.
echo [1/3] 正在关闭 Codex 和托盘...
taskkill /f /im codex.exe >nul 2>&1
timeout /t 2 /nobreak >nul

echo [2/3] 正在清空数据目录...
set "TARGET=%LOCALAPPDATA%\CodexDreamSkin"
if exist "%TARGET%" (
  rmdir /s /q "%TARGET%"
  if exist "%TARGET%" (
    echo.
    echo 警告：部分文件未能删除，可能仍被占用。
    echo 请手动关闭所有 Codex 窗口后重试。
    echo 目标：%TARGET%
    echo.
    pause
    exit /b 1
  )
)

echo [3/3] 完成。皮肤已恢复出厂设置。
echo 如需重新使用，请双击 安装并启动皮肤.bat 重新安装。
echo.
pause
exit /b 0

:cancel
echo.
echo 已取消，未做任何改动。
echo.
pause
exit /b 0
