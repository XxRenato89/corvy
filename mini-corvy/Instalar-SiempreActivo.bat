@echo off
setlocal EnableExtensions
title Mini-Corvy - Instalar Siempre Activo

:: Auto-elevacion a Administrador
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"

echo [1/3] Desactivando suspension e hibernacion...
powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c >nul 2>&1
powercfg /change standby-timeout-ac 0
powercfg /change standby-timeout-dc 0
powercfg /change hibernate-timeout-ac 0
powercfg /change hibernate-timeout-dc 0
powercfg /change disk-timeout-ac 0
powercfg /hibernate off >nul 2>&1

echo [2/3] Creando tarea programada MiniCorvySiempreActivo...
schtasks /delete /tn "MiniCorvySiempreActivo" /f >nul 2>&1
schtasks /create /tn "MiniCorvySiempreActivo" /tr "\"%~dp0Iniciar-MiniCorvy.bat\"" /sc ONSTART /ru SYSTEM /rl HIGHEST /f

echo [3/3] Iniciando tarea ahora...
schtasks /run /tn "MiniCorvySiempreActivo"

echo.
echo Listo. Mini-Corvy quedara siempre activo al iniciar Windows y sin suspension.
pause
