@echo off
setlocal EnableExtensions
title Mini-Corvy - Kit Portatil

:: Auto-elevacion a Administrador para poder ajustar energia, pantallas y Tailscale
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Solicitando permisos de Administrador...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"

:: Buscar Node.js (portable en .\bin\node.exe, PATH o Program Files)
set "NODE_EXE="
if exist "%~dp0bin\node.exe" set "NODE_EXE=%~dp0bin\node.exe"
if not defined NODE_EXE (
    for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"

if not defined NODE_EXE (
    echo Node.js no esta instalado en este PC. Instalando Node.js LTS con winget...
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
    if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
)

if not defined NODE_EXE (
    echo [ERROR] No se pudo encontrar ni instalar Node.js.
    pause
    exit /b 1
)

if not exist "%~dp0config.json" (
    echo [ERROR] Falta config.json en esta carpeta.
    echo Genera el pendrive desde tu PC principal ejecutando: node scripts/export-mini.js
    pause
    exit /b 1
)

cls
echo ==================================================
echo   MINI-CORVY  ^|  Acceso Remoto y Control Total
echo ==================================================
echo.
:loop
echo Instalando/configurando Tailscale y conectando con corvyOS...
"%NODE_EXE%" "%~dp0mini-agent.js" --remote
echo.
echo [!] Mini-Corvy se detuvo (codigo %errorlevel%). Reiniciando en 5 segundos...
timeout /t 5 /nobreak >nul
goto :loop
