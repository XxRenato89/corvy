@echo off
cd /d "%~dp0"

:: Verificar permisos de Administrador
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Solicitando permisos de Administrador...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo Iniciando instalacion de Mini-Corvy...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup-MiniCorvy.ps1"
if %errorlevel% neq 0 (
    echo.
    echo Hubo un error al ejecutar Setup-MiniCorvy.ps1.
    pause
)
