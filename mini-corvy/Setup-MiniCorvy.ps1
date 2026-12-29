# Setup-MiniCorvy.ps1 - Instalacion limpia, modo Sandbox, acceso completo y baja latencia
param([string]$TargetDir = "")
$ErrorActionPreference = "Continue"
$ScriptDir = if ($TargetDir -and (Test-Path $TargetDir)) {
    $TargetDir
} elseif ($PSScriptRoot) {
    $PSScriptRoot
} elseif ($MyInvocation.MyCommand.Path) {
    Split-Path -Parent $MyInvocation.MyCommand.Path
} else {
    (Get-Location).Path
}
Set-Location $ScriptDir

# Auto-elevacion a Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "Solicitando permisos de Administrador..." -ForegroundColor Yellow
    Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -TargetDir `"$ScriptDir`"" -Verb RunAs
    exit
}

$logFile = Join-Path $ScriptDir "Setup-MiniCorvy.log"
try { Start-Transcript -Path $logFile -Force | Out-Null } catch {}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  SETUP MINI-CORVY | Acceso Completo + Sandbox + Baja Latencia" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# 0. Limpieza previa (instalacion limpia)
Write-Host "[0/10] Limpiando instalacion previa de Mini-Corvy..." -ForegroundColor White
Get-Process -Name "Mini-Corvy" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'mini-agent\.js' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
@("MiniCorvySiempreActivo", "MiniCorvySesionGrafica") | ForEach-Object {
    schtasks /end /tn $_ 2>$null | Out-Null
    schtasks /delete /tn $_ /f 2>$null | Out-Null
}
@(
    "MiniCorvy-Port-4322",
    "MiniCorvy-Port-4329",
    "MiniCorvy-Bridge-4323",
    "MiniCorvy-Tailscale-Subnet",
    "MiniCorvy-Tailscale-UDP-41641",
    "MiniCorvy-SSH-Tailscale",
    "MiniCorvy-RDP-Tailscale"
) | ForEach-Object {
    if (Get-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue) {
        Remove-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue
    }
}
Write-Host "  OK: Procesos, tareas programadas y reglas previas limpiadas." -ForegroundColor Green
Write-Host ""

# 1. Punto de restauracion de Windows (red de seguridad)
Write-Host "[1/10] Creando punto de restauracion de Windows..." -ForegroundColor White
try {
    Enable-ComputerRestore -Drive "$env:SystemDrive\" -ErrorAction SilentlyContinue
    $rpReg = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\SystemRestore"
    if (Test-Path $rpReg) {
        Set-ItemProperty -Path $rpReg -Name "SystemRestorePointCreationFrequency" -Value 0 -Type DWord -ErrorAction SilentlyContinue
    }
    Checkpoint-Computer -Description "Antes-MiniCorvy-Sandbox" -RestorePointType "MODIFY_SETTINGS" -ErrorAction Stop
    Write-Host "  OK: Punto de restauracion 'Antes-MiniCorvy-Sandbox' creado." -ForegroundColor Green
} catch {
    Write-Host "  AVISO: No se pudo crear punto de restauracion ($($_.Exception.Message)). Continuando..." -ForegroundColor Yellow
}

# 2. Verificar/Instalar Node.js
Write-Host "[2/10] Verificando Node.js..." -ForegroundColor White
$nodeExe = $null
if (Test-Path "$ScriptDir\bin\node.exe") { $nodeExe = "$ScriptDir\bin\node.exe" }
elseif (Get-Command node -ErrorAction SilentlyContinue) { $nodeExe = (Get-Command node).Source }
elseif (Test-Path "$env:ProgramFiles\nodejs\node.exe") { $nodeExe = "$env:ProgramFiles\nodejs\node.exe" }

if (-not $nodeExe) {
    Write-Host "  Node.js no encontrado. Instalando con winget..." -ForegroundColor Yellow
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
    if (Test-Path "$env:ProgramFiles\nodejs\node.exe") { $nodeExe = "$env:ProgramFiles\nodejs\node.exe" }
}
if ($nodeExe) {
    $nodeVer = & $nodeExe -v 2>$null
    Write-Host "  OK: Node.js $nodeVer ($nodeExe)" -ForegroundColor Green
} else {
    Write-Host "  ERROR: No se pudo encontrar ni instalar Node.js." -ForegroundColor Red
}

# 3. Verificar/Instalar Tailscale + modo desatendido (unattended)
Write-Host "[3/10] Verificando Tailscale y modo desatendido..." -ForegroundColor White
$tsExe = $null
if (Get-Command tailscale -ErrorAction SilentlyContinue) { $tsExe = (Get-Command tailscale).Source }
elseif (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe") { $tsExe = "$env:ProgramFiles\Tailscale\tailscale.exe" }

if (-not $tsExe) {
    Write-Host "  Tailscale no encontrado. Instalando con winget..." -ForegroundColor Yellow
    winget install --id Tailscale.Tailscale -e --silent --accept-package-agreements --accept-source-agreements
    if (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe") { $tsExe = "$env:ProgramFiles\Tailscale\tailscale.exe" }
}

$tsIp = "No conectado"
$tsDns = ""
if ($tsExe) {
    try {
        Set-Service -Name "Tailscale" -StartupType Automatic -ErrorAction SilentlyContinue
        Start-Service -Name "Tailscale" -ErrorAction SilentlyContinue
        & $tsExe set --unattended 2>$null | Out-Null
    } catch {}
    try {
        $tsJson = & $tsExe status --json 2>$null | ConvertFrom-Json
        if ($tsJson.Self -and $tsJson.Self.TailscaleIPs) {
            $tsIp = $tsJson.Self.TailscaleIPs[0]
            $tsDns = if ($tsJson.Self.DNSName) { $tsJson.Self.DNSName.TrimEnd('.') } else { "" }
            $dnsText = if ($tsDns) { " ($tsDns)" } else { "" }
            Write-Host "  OK: Tailscale conectado en modo desatendido -> IP: $tsIp$dnsText" -ForegroundColor Green
        } else {
            Write-Host "  AVISO: Tailscale instalado pero no conectado. Inicia sesion en Tailscale." -ForegroundColor Yellow
        }
    } catch {
        Write-Host "  AVISO: No se pudo leer el estado de Tailscale." -ForegroundColor Yellow
    }
} else {
    Write-Host "  ERROR: Tailscale no disponible." -ForegroundColor Red
}

# 4. Kit base de Sandbox (Git, uv/Python, C:\Sandbox, exclusion Defender, script de limpieza)
Write-Host "[4/10] Configurando kit Sandbox (Git, uv, carpeta y limpieza rapida)..." -ForegroundColor White
if (-not (Get-Command git -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\Git\cmd\git.exe")) {
    Write-Host "  Instalando Git..." -ForegroundColor Yellow
    winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
}
if (-not (Get-Command uv -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:USERPROFILE\.local\bin\uv.exe")) {
    Write-Host "  Instalando uv (gestor Python rapido)..." -ForegroundColor Yellow
    winget install --id astral-sh.uv -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
}

$sandboxDir = "C:\Sandbox"
if (-not (Test-Path $sandboxDir)) {
    New-Item -ItemType Directory -Path $sandboxDir -Force | Out-Null
}
try {
    Add-MpPreference -ExclusionPath $sandboxDir -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionPath $ScriptDir -ErrorAction SilentlyContinue
    Write-Host "  OK: $sandboxDir listo y excluido de Windows Defender." -ForegroundColor Green
} catch {
    Write-Host "  OK: $sandboxDir creado (exclusion Defender omitida)." -ForegroundColor Yellow
}

$cleanScript = @'
@echo off
title Limpiar Sandbox
echo Deteniendo procesos de prueba dentro de C:\Sandbox...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine -match 'C:\\Sandbox' -or $_.ExecutablePath -match 'C:\\Sandbox') -and ($_.CommandLine -notmatch 'mini-agent\.js') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo Vaciando C:\Sandbox...
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Test-Path 'C:\Sandbox') { Get-ChildItem 'C:\Sandbox' -Force | Where-Object { $_.Name -ne 'Clean-Sandbox.bat' } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }"
echo Listo. Sandbox limpio.
pause
'@
Set-Content -Path (Join-Path $ScriptDir "Clean-Sandbox.bat") -Value $cleanScript -Encoding ASCII
Set-Content -Path (Join-Path $sandboxDir "Clean-Sandbox.bat") -Value $cleanScript -Encoding ASCII
Write-Host "  OK: Script Clean-Sandbox.bat creado." -ForegroundColor Green

# 5. Acceso de respaldo: OpenSSH Server (solo si ya viene instalado) + Escritorio Remoto (RDP) solo por Tailscale
Write-Host "[5/10] Configurando respaldo SSH (si existe) y RDP (restringidos a Tailscale)..." -ForegroundColor White
try {
    if (Get-Service -Name sshd -ErrorAction SilentlyContinue) {
        Set-Service -Name sshd -StartupType Automatic -ErrorAction SilentlyContinue
        Start-Service -Name sshd -ErrorAction SilentlyContinue
        Write-Host "  OK: OpenSSH Server activo (puerto 22)." -ForegroundColor Green
    } else {
        Write-Host "  OK: OpenSSH Server no preinstalado (se omite para no demorar; RDP y Mini-Corvy activos)." -ForegroundColor Gray
    }
} catch {
    Write-Host "  AVISO: No se pudo configurar OpenSSH ($($_.Exception.Message))." -ForegroundColor Yellow
}

try {
    Set-ItemProperty -Path "HKLM:\System\CurrentControlSet\Control\Terminal Server" -Name "fDenyTSConnections" -Value 0 -ErrorAction Stop
    Set-ItemProperty -Path "HKLM:\System\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp" -Name "UserAuthentication" -Value 1 -ErrorAction SilentlyContinue
    Write-Host "  OK: Escritorio Remoto (RDP) habilitado con NLA (puerto 3389)." -ForegroundColor Green
} catch {
    Write-Host "  AVISO: No se pudo habilitar RDP ($($_.Exception.Message))." -ForegroundColor Yellow
}

# 6. Firewall: puertos Mini-Corvy, SSH/RDP solo Tailscale y UDP 41641 (conexion directa P2P)
Write-Host "[6/10] Configurando Firewall (Mini-Corvy, Tailscale P2P, SSH/RDP)..." -ForegroundColor White
New-NetFirewallRule -DisplayName "MiniCorvy-Port-4329" -Direction Inbound -Protocol TCP -LocalPort 4329 -RemoteAddress "100.64.0.0/10","LocalSubnet" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Port-4322" -Direction Inbound -Protocol TCP -LocalPort 4322 -RemoteAddress "100.64.0.0/10","LocalSubnet" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Bridge-4323" -Direction Inbound -Protocol TCP -LocalPort 4323 -RemoteAddress "127.0.0.1","100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Tailscale-Subnet" -Direction Inbound -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Tailscale-UDP-41641" -Direction Inbound -Protocol UDP -LocalPort 41641 -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-SSH-Tailscale" -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-RDP-Tailscale" -Direction Inbound -Protocol TCP -LocalPort 3389 -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
Write-Host "  OK: Reglas de firewall creadas (incluye UDP 41641 para tunel directo sin relay)." -ForegroundColor Green

# 7. Optimizacion de red para minima latencia (TCPNoDelay, sin throttling, sin ahorro en NIC)
Write-Host "[7/10] Optimizando red y TCP/IP para minima latencia..." -ForegroundColor White
try {
    # Desactivar Nagle y Delayed ACK en todas las interfaces de red
    $ifacesPath = "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces"
    Get-ChildItem $ifacesPath -ErrorAction SilentlyContinue | ForEach-Object {
        Set-ItemProperty -Path $_.PSPath -Name "TcpAckFrequency" -Value 1 -Type DWord -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $_.PSPath -Name "TCPNoDelay" -Value 1 -Type DWord -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $_.PSPath -Name "TcpDelAckTicks" -Value 0 -Type DWord -ErrorAction SilentlyContinue
    }
    # Desactivar Network Throttling de Windows (para que no frene paquetes en segundo plano)
    $mmPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile"
    if (Test-Path $mmPath) {
        Set-ItemProperty -Path $mmPath -Name "NetworkThrottlingIndex" -Value 0xffffffff -Type DWord -ErrorAction SilentlyContinue
        Set-ItemProperty -Path $mmPath -Name "SystemResponsiveness" -Value 0 -Type DWord -ErrorAction SilentlyContinue
    }
    # Tuning stack TCP
    netsh int tcp set global autotuninglevel=normal 2>$null | Out-Null
    netsh int tcp set global rss=enabled 2>$null | Out-Null
    netsh int tcp set global timestamps=disabled 2>$null | Out-Null
    netsh int tcp set global initialRto=1000 2>$null | Out-Null
    netsh int tcp set global nonsackrttresiliency=disabled 2>$null | Out-Null
    # Evitar ahorro de energia en adaptadores de red activos
    Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
        Disable-NetAdapterPowerManagement -Name $_.Name -ErrorAction SilentlyContinue
        Set-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword "*EEE" -RegistryValue 0 -ErrorAction SilentlyContinue
        Set-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword "EEE" -RegistryValue 0 -ErrorAction SilentlyContinue
    }
    Write-Host "  OK: TCPNoDelay, TcpAckFrequency=1, sin throttling y NIC sin ahorro de energia." -ForegroundColor Green
} catch {
    Write-Host "  AVISO: Algunos ajustes de red no aplicaron ($($_.Exception.Message))." -ForegroundColor Yellow
}

# 8. Verificar archivos de Mini-Corvy
Write-Host "[8/10] Verificando archivos de Mini-Corvy..." -ForegroundColor White
$hasExe = Test-Path "$ScriptDir\Mini-Corvy.exe"
$hasAgent = Test-Path "$ScriptDir\mini-agent.js"
$hasConfig = Test-Path "$ScriptDir\config.json"

if ($hasExe -or ($hasAgent -and $hasConfig)) {
    Write-Host "  OK: Archivos principales listos (EXE=$hasExe, Agent=$hasAgent, Config=$hasConfig)" -ForegroundColor Green
} else {
    Write-Host "  ERROR: Falta config.json o mini-agent.js en $ScriptDir." -ForegroundColor Red
    Write-Host "         Descomprime el paquete completo Mini-Corvy-Kit.zip en la misma carpeta antes de ejecutar Setup-MiniCorvy.bat." -ForegroundColor Yellow
}

# 9. Energia (sin suspension ni apagado de pantalla) + Doble tarea (SYSTEM + Sesion Grafica con Watchdog)
Write-Host "[9/10] Configurando energia y arranque dual (bloqueado + sesion grafica + watchdog)..." -ForegroundColor White
powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c 2>$null
powercfg /change standby-timeout-ac 0
powercfg /change standby-timeout-dc 0
powercfg /change hibernate-timeout-ac 0
powercfg /change hibernate-timeout-dc 0
powercfg /change monitor-timeout-ac 0
powercfg /change monitor-timeout-dc 0
powercfg /change disk-timeout-ac 0
powercfg /hibernate off 2>$null

# Crear lanzador grafico con watchdog (auto-reinicio en 3s) y navegador listo
$graphicLauncher = Join-Path $ScriptDir "Lanzar-MiniCorvy-Grafico.ps1"
$graphicBody = @"
# Detener instancia previa en Session 0 para tomar el control en la sesion grafica del usuario
Stop-ScheduledTask -TaskName "MiniCorvySiempreActivo" -ErrorAction SilentlyContinue
Get-Process -Name "Mini-Corvy" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { `$_.CommandLine -match 'mini-agent\.js' } |
    ForEach-Object { Stop-Process -Id `$_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
Set-Location "$ScriptDir"

# Abrir Brave o Chrome minimizado si no esta corriendo para que la extension de Corvy conecte sola
`$browserRunning = Get-Process -Name "brave","chrome" -ErrorAction SilentlyContinue
if (-not `$browserRunning) {
    `$browserPaths = @(
        "`$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
        "`${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe",
        "`$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application\brave.exe",
        "`$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "`${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "`$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )
    `$browserExe = `$browserPaths | Where-Object { Test-Path `$_ } | Select-Object -First 1
    if (`$browserExe) {
        Start-Process -FilePath `$browserExe -WindowStyle Minimized -ErrorAction SilentlyContinue
    }
}

# Watchdog: mantiene Mini-Corvy vivo y lo reinicia en 3s si se cae
while (`$true) {
    `$nodeRun = `$null
    if (Test-Path "$ScriptDir\bin\node.exe") { `$nodeRun = "$ScriptDir\bin\node.exe" }
    elseif (Get-Command node -ErrorAction SilentlyContinue) { `$nodeRun = (Get-Command node).Source }
    elseif (Test-Path "`$env:ProgramFiles\nodejs\node.exe") { `$nodeRun = "`$env:ProgramFiles\nodejs\node.exe" }

    if (Test-Path "$ScriptDir\Mini-Corvy.exe") {
        `$p = Start-Process -FilePath "$ScriptDir\Mini-Corvy.exe" -ArgumentList "--remote" -WindowStyle Hidden -PassThru
        if (`$p) { `$p.WaitForExit() }
    } elseif (`$nodeRun -and (Test-Path "$ScriptDir\mini-agent.js") -and (Test-Path "$ScriptDir\config.json")) {
        `$p = Start-Process -FilePath `$nodeRun -ArgumentList ('"{0}\mini-agent.js"' -f "$ScriptDir"), "--remote" -WorkingDirectory "$ScriptDir" -WindowStyle Hidden -RedirectStandardOutput "$ScriptDir\mini-agent.log" -RedirectStandardError "$ScriptDir\mini-agent.err.log" -PassThru
        if (`$p) { `$p.WaitForExit() }
    } elseif (Test-Path "$ScriptDir\Start-MiniCorvy.bat") {
        `$p = Start-Process -FilePath "$ScriptDir\Start-MiniCorvy.bat" -WindowStyle Minimized -PassThru
        if (`$p) { `$p.WaitForExit() }
    } else {
        break
    }
    Start-Sleep -Seconds 3
}
"@
Set-Content -Path $graphicLauncher -Value $graphicBody -Encoding UTF8

# Crear desinstalador rapido en un clic
$uninstallBat = Join-Path $ScriptDir "Uninstall-MiniCorvy.bat"
$uninstallBody = @'
@echo off
title Desinstalar Mini-Corvy
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)
echo Deteniendo procesos y tareas de Mini-Corvy...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Stop-ScheduledTask -TaskName 'MiniCorvySiempreActivo' -ErrorAction SilentlyContinue; Stop-ScheduledTask -TaskName 'MiniCorvySesionGrafica' -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'MiniCorvySiempreActivo' -Confirm:$false -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'MiniCorvySesionGrafica' -Confirm:$false -ErrorAction SilentlyContinue; Get-Process -Name 'Mini-Corvy' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'mini-agent\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Get-CimInstance Win32_Process -Filter \"Name = 'powershell.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'Lanzar-MiniCorvy-Grafico\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; @('MiniCorvy-Port-4322','MiniCorvy-Port-4329','MiniCorvy-Bridge-4323','MiniCorvy-Tailscale-Subnet','MiniCorvy-Tailscale-UDP-41641','MiniCorvy-SSH-Tailscale','MiniCorvy-RDP-Tailscale') | ForEach-Object { Remove-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue }"
echo Listo. Tareas programadas, reglas de firewall y procesos de Mini-Corvy eliminados.
pause
'@
Set-Content -Path $uninstallBat -Value $uninstallBody -Encoding ASCII

# Tarea 1: SYSTEM al prender Windows (garantiza acceso incluso antes de iniciar sesion)
if ($hasExe) {
    $sysExe = "$ScriptDir\Mini-Corvy.exe"
    $sysArg = "--remote"
} elseif ($nodeExe -and $hasAgent) {
    $sysExe = $nodeExe
    $sysArg = "`"$ScriptDir\mini-agent.js`" --remote"
} else {
    $sysExe = "$ScriptDir\Start-MiniCorvy.bat"
    $sysArg = $null
}
$sysAction = if ($sysArg) {
    New-ScheduledTaskAction -Execute $sysExe -Argument $sysArg -WorkingDirectory $ScriptDir
} else {
    New-ScheduledTaskAction -Execute $sysExe -WorkingDirectory $ScriptDir
}
$sysTrigger = New-ScheduledTaskTrigger -AtStartup
$sysPrincipal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$sysSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0)
Register-ScheduledTask -TaskName "MiniCorvySiempreActivo" -Action $sysAction -Trigger $sysTrigger -Principal $sysPrincipal -Settings $sysSettings -Force | Out-Null

# Tarea 2: Usuario interactivo al iniciar sesion (permite mostrar apps, navegador y pantalla en este PC)
$interactiveUser = (Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue).UserName
if (-not $interactiveUser) { $interactiveUser = "$env:USERDOMAIN\$env:USERNAME" }
try {
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$graphicLauncher`"" -WorkingDirectory $ScriptDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $interactiveUser
    $principal = New-ScheduledTaskPrincipal -UserId $interactiveUser -LogonType Interactive -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName "MiniCorvySesionGrafica" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName "MiniCorvySesionGrafica" -ErrorAction SilentlyContinue
    Write-Host "  OK: Tarea SYSTEM (arranque) + Tarea Grafica ($interactiveUser) activas." -ForegroundColor Green
} catch {
    schtasks /run /tn "MiniCorvySiempreActivo" 2>$null | Out-Null
    Write-Host "  AVISO: No se pudo crear tarea grafica ($($_.Exception.Message)). Usando SYSTEM." -ForegroundColor Yellow
}

# 10. Healthcheck puerto 4329 (puente Mini-Corvy)
Write-Host "[10/10] Verificando respuesta de Mini-Corvy en puerto 4329..." -ForegroundColor White
$portOk = $false
for ($i = 1; $i -le 15; $i++) {
    $tcp = $null
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $ar = $tcp.BeginConnect("127.0.0.1", 4329, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne(800, $false) -and $tcp.Connected) {
            $portOk = $true
            break
        }
    } catch {}
    finally { if ($tcp) { $tcp.Dispose() } }
    Start-Sleep -Milliseconds 1000
}
if ($portOk) {
    Write-Host "  OK: Mini-Corvy respondiendo en 127.0.0.1:4329." -ForegroundColor Green
} else {
    Write-Host "  AVISO: El puerto 4329 no respondio aun. Revisa mini-agent.err.log o config.json." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  LISTO: ACCESO COMPLETO + SANDBOX + BAJA LATENCIA" -ForegroundColor Green
Write-Host "  Tailscale IP:  $tsIp" -ForegroundColor White
Write-Host "  Puerto 4329:   $(if ($portOk) { 'RESPONDIENDO' } else { 'SIN RESPUESTA (revisar)' })" -ForegroundColor $(if ($portOk) { 'Green' } else { 'Yellow' })
Write-Host "  Respaldo:      RDP (:3389) solo via Tailscale" -ForegroundColor White
Write-Host "  Baja latencia: UDP 41641 P2P + TCPNoDelay + NIC sin ahorro" -ForegroundColor White
Write-Host "  Sesion grafica: Activa para $interactiveUser (puede mostrar en pantalla)" -ForegroundColor White
Write-Host "  Sandbox:       C:\Sandbox (excluido de Defender + Clean-Sandbox.bat)" -ForegroundColor White
Write-Host "  Log guardado:  $logFile" -ForegroundColor Gray
Write-Host "  NOTA NAVEGADOR: Abre Chrome o Brave con la extension de Corvy conectada" -ForegroundColor Yellow
Write-Host "                  para controlar pestanas y mostrar sitios en pantalla." -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan
try { Stop-Transcript | Out-Null } catch {}
Read-Host "Presiona Enter para salir"
