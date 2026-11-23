@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title SuitLab - 单套做墩训练

echo.
echo   SuitLab - 单套做墩训练器
echo   ------------------------------------
echo.

rem --- 1. 检查 Node.js -------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo   [X] 未找到 Node.js。
  echo       请先安装 LTS 版本: https://nodejs.org/
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do set "NODE_VERSION=%%v"
echo   [1/3] Node.js %NODE_VERSION%

rem --- 2. 首次运行自动安装依赖 ----------------------------------------------
if exist "node_modules\vite\package.json" goto deps_ok
echo   [2/3] 首次运行，正在安装依赖（可能需要一两分钟）...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo   [X] 依赖安装失败，请检查网络后重新运行本脚本。
  pause
  exit /b 1
)
goto deps_done

:deps_ok
echo   [2/3] 依赖已就绪

:deps_done

rem --- 3. 启动并打开浏览器 ---------------------------------------------------
set "OPEN_FLAG=--open"
if "%SUITLAB_NO_OPEN%"=="1" set "OPEN_FLAG="

echo   [3/3] 启动开发服务器...
echo.
echo   默认地址: http://127.0.0.1:5173
echo   端口被占用时 Vite 会自动换端口，并自动打开正确地址。
echo   关闭本窗口即可停止服务。
echo.
call npm run dev -- %OPEN_FLAG%
if errorlevel 1 (
  echo.
  echo   [X] 服务异常退出。
  pause
  exit /b 1
)
