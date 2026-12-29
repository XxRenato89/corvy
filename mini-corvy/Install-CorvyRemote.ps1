param(
    [Parameter(Mandatory=$true)][string]$BatPath
)
$ErrorActionPreference = "Continue"
$InstallDir = "C:\Mini-Corvy"
$SandboxDir = "C:\Sandbox"
$LogFile = Join-Path $InstallDir "Setup-Corvy-Remoto.log"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "ERROR: Debe ejecutarse como Administrador." -ForegroundColor Red
    Read-Host "Presiona Enter para salir"
    exit 1
}

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
try { Start-Transcript -Path $LogFile -Force | Out-Null } catch {}

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "  CORVY REMOTO | Instalacion Limpia y Acceso Completo (Todo en 1)" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host ""

# [1/9] Limpieza total de instalaciones previas
Write-Host "[1/9] Limpiando instalaciones, procesos y tareas previas..." -ForegroundColor White
Get-Process -Name "Mini-Corvy","mini-corvy" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'mini-agent\.js' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'Lanzar-(MiniCorvy|Sesion-Grafica)' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

@("MiniCorvy", "Mini-Corvy", "CorvyMini", "MiniCorvySiempreActivo", "MiniCorvySesionGrafica", "CorvyRemotoSystem", "CorvyRemotoGrafico") | ForEach-Object {
    schtasks /end /tn $_ 2>$null | Out-Null
    schtasks /delete /tn $_ /f 2>$null | Out-Null
}

Get-ChildItem "C:\Users" -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    $vbs = Join-Path $_.FullName "AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\mini-corvy.vbs"
    if (Test-Path $vbs) { Remove-Item $vbs -Force -ErrorAction SilentlyContinue }
}

@(
    "MiniCorvy-Port-4322", "MiniCorvy-Port-4329", "MiniCorvy-Bridge-4323",
    "MiniCorvy-Tailscale-Subnet", "MiniCorvy-Tailscale-UDP-41641",
    "MiniCorvy-SSH-Tailscale", "MiniCorvy-RDP-Tailscale"
) | ForEach-Object {
    if (Get-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue) {
        Remove-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue
    }
}
Write-Host "  OK: Limpieza completada." -ForegroundColor Green

# [2/9] Extraer kit embebido a C:\Mini-Corvy
Write-Host "[2/9] Extrayendo archivos de Mini-Corvy y extension a $InstallDir..." -ForegroundColor White
try {
    $allLines = [System.IO.File]::ReadAllLines($BatPath)
    $startIdx = -1
    for ($i = 0; $i -lt $allLines.Length; $i++) {
        if ($allLines[$i] -eq "::===BEGIN_ZIP_B64===") { $startIdx = $i + 1; break }
    }
    if ($startIdx -lt 0) { throw "No se encontro el paquete embebido dentro del .bat." }
    $sb = New-Object System.Text.StringBuilder
    for ($i = $startIdx; $i -lt $allLines.Length; $i++) {
        $line = $allLines[$i].Trim()
        if ($line -eq "::===END_ZIP_B64===") { break }
        if ($line.Length -gt 0) { [void]$sb.Append($line) }
    }
    $zipBytes = [Convert]::FromBase64String($sb.ToString())
    $tmpZip = Join-Path $env:TEMP "corvy-remoto-payload.zip"
    [System.IO.File]::WriteAllBytes($tmpZip, $zipBytes)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path "$InstallDir\extension") { Remove-Item "$InstallDir\extension" -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path "$InstallDir\profiles") { Remove-Item "$InstallDir\profiles" -Recurse -Force -ErrorAction SilentlyContinue }
    $zip = [System.IO.Compression.ZipFile]::OpenRead($tmpZip)
    foreach ($entry in $zip.Entries) {
        $destPath = Join-Path $InstallDir $entry.FullName
        if ($entry.FullName.EndsWith("/") -or $entry.FullName.EndsWith("\")) {
            New-Item -ItemType Directory -Path $destPath -Force | Out-Null
        } else {
            New-Item -ItemType Directory -Path (Split-Path -Parent $destPath) -Force | Out-Null
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
        }
    }
    $zip.Dispose()
    Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue
    icacls $InstallDir /grant "*S-1-5-32-545:(OI)(CI)F" /T /Q 2>$null | Out-Null
    Write-Host "  OK: Kit extraido en $InstallDir (agente + configuracion + extension)." -ForegroundColor Green
} catch {
    Write-Host "  ERROR al extraer paquete: $($_.Exception.Message)" -ForegroundColor Red
    Read-Host "Presiona Enter para salir"
    exit 1
}

# [3/9] Verificar o instalar Node.js LTS
Write-Host "[3/9] Verificando Node.js..." -ForegroundColor White
function Find-NodeExe {
    if (Get-Command node -ErrorAction SilentlyContinue) { return (Get-Command node).Source }
    if (Test-Path "$env:ProgramFiles\nodejs\node.exe") { return "$env:ProgramFiles\nodejs\node.exe" }
    $pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
    if ($pf86 -and (Test-Path "$pf86\nodejs\node.exe")) { return "$pf86\nodejs\node.exe" }
    return $null
}
$nodeExe = Find-NodeExe
if (-not $nodeExe) {
    Write-Host "  Instalando Node.js LTS con winget..." -ForegroundColor Yellow
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    $nodeExe = Find-NodeExe
}
if ($nodeExe) {
    $nv = & $nodeExe -v 2>$null
    Write-Host "  OK: Node.js $nv ($nodeExe)" -ForegroundColor Green
} else {
    Write-Host "  ERROR: No se pudo instalar Node.js automaticamente. Instalalo desde nodejs.org y vuelve a correr este script." -ForegroundColor Red
    Read-Host "Presiona Enter para salir"
    exit 1
}

# [4/9] Verificar o instalar Tailscale + modo desatendido
Write-Host "[4/9] Verificando Tailscale..." -ForegroundColor White
function Find-TailscaleExe {
    if (Get-Command tailscale -ErrorAction SilentlyContinue) { return (Get-Command tailscale).Source }
    if (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe") { return "$env:ProgramFiles\Tailscale\tailscale.exe" }
    return $null
}
$tsExe = Find-TailscaleExe
if (-not $tsExe) {
    Write-Host "  Instalando Tailscale con winget..." -ForegroundColor Yellow
    winget install --id Tailscale.Tailscale -e --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    $tsExe = Find-TailscaleExe
}
$tsIp = "No conectado"
$tsDns = ""
if ($tsExe) {
    Set-Service -Name "Tailscale" -StartupType Automatic -ErrorAction SilentlyContinue
    Start-Service -Name "Tailscale" -ErrorAction SilentlyContinue
    & $tsExe set --unattended 2>$null | Out-Null
    $tsJson = $null
    try { $tsJson = & $tsExe status --json 2>$null | ConvertFrom-Json } catch {}
    if (-not ($tsJson -and $tsJson.Self -and $tsJson.Self.TailscaleIPs)) {
        $cfgObj = $null
        try { $cfgObj = Get-Content (Join-Path $InstallDir "config.json") -Raw | ConvertFrom-Json } catch {}
        if ($cfgObj -and $cfgObj.tailscaleAuthKey) {
            Write-Host "  Conectando Tailscale automaticamente..." -ForegroundColor Yellow
            & $tsExe up "--auth-key=$($cfgObj.tailscaleAuthKey)" --unattended 2>$null | Out-Null
        } else {
            Write-Host "  AVISO: Tailscale no tiene sesion iniciada. Abriendo login en el navegador..." -ForegroundColor Yellow
            Start-Process -FilePath $tsExe -ArgumentList "up --unattended" -WindowStyle Normal
            Start-Sleep -Seconds 3
        }
        try { $tsJson = & $tsExe status --json 2>$null | ConvertFrom-Json } catch {}
    }
    if ($tsJson -and $tsJson.Self -and $tsJson.Self.TailscaleIPs) {
        $tsIp = $tsJson.Self.TailscaleIPs[0]
        if ($tsJson.Self.DNSName) { $tsDns = $tsJson.Self.DNSName.TrimEnd('.') }
        Write-Host "  OK: Tailscale conectado -> $tsIp $(if ($tsDns) { "($tsDns)" })" -ForegroundColor Green
    } else {
        Write-Host "  AVISO: Inicia sesion en Tailscale cuando se abra la ventana; luego quedara en modo desatendido." -ForegroundColor Yellow
    }
} else {
    Write-Host "  AVISO: No se pudo instalar Tailscale automaticamente." -ForegroundColor Yellow
}

# [5/9] Acceso de respaldo (RDP + SSH si existe) solo via Tailscale
Write-Host "[5/9] Habilitando respaldo RDP (:3389) y SSH si existe..." -ForegroundColor White
try {
    Set-ItemProperty -Path "HKLM:\System\CurrentControlSet\Control\Terminal Server" -Name "fDenyTSConnections" -Value 0 -ErrorAction Stop
    Set-ItemProperty -Path "HKLM:\System\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp" -Name "UserAuthentication" -Value 1 -ErrorAction SilentlyContinue
    Write-Host "  OK: Escritorio Remoto (RDP) activo con NLA." -ForegroundColor Green
} catch {
    Write-Host "  AVISO: No se pudo habilitar RDP ($($_.Exception.Message))." -ForegroundColor Yellow
}
if (Get-Service -Name sshd -ErrorAction SilentlyContinue) {
    Set-Service -Name sshd -StartupType Automatic -ErrorAction SilentlyContinue
    Start-Service -Name sshd -ErrorAction SilentlyContinue
    Write-Host "  OK: OpenSSH Server activo (:22)." -ForegroundColor Green
}

# [6/9] Firewall + Exclusiones Defender + C:\Sandbox
Write-Host "[6/9] Configurando Firewall (solo Tailscale/LAN) y exclusiones..." -ForegroundColor White
New-Item -ItemType Directory -Path $SandboxDir -Force | Out-Null
try {
    Add-MpPreference -ExclusionPath $InstallDir -ErrorAction SilentlyContinue
    Add-MpPreference -ExclusionPath $SandboxDir -ErrorAction SilentlyContinue
} catch {}
New-NetFirewallRule -DisplayName "MiniCorvy-Port-4329" -Direction Inbound -Protocol TCP -LocalPort 4329 -RemoteAddress "100.64.0.0/10","LocalSubnet" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Port-4322" -Direction Inbound -Protocol TCP -LocalPort 4322 -RemoteAddress "100.64.0.0/10","LocalSubnet" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Bridge-4323" -Direction Inbound -Protocol TCP -LocalPort 4323 -RemoteAddress "127.0.0.1","100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Tailscale-Subnet" -Direction Inbound -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-Tailscale-UDP-41641" -Direction Inbound -Protocol UDP -LocalPort 41641 -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-SSH-Tailscale" -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName "MiniCorvy-RDP-Tailscale" -Direction Inbound -Protocol TCP -LocalPort 3389 -RemoteAddress "100.64.0.0/10" -Action Allow -Profile Any | Out-Null
Write-Host "  OK: Reglas de firewall y exclusiones listas." -ForegroundColor Green

# [7/9] Energia (evitar suspension e hibernacion)
Write-Host "[7/9] Desactivando suspension e hibernacion..." -ForegroundColor White
powercfg /change standby-timeout-ac 0 2>$null
powercfg /change standby-timeout-dc 0 2>$null
powercfg /change hibernate-timeout-ac 0 2>$null
powercfg /change hibernate-timeout-dc 0 2>$null
powercfg /change monitor-timeout-ac 0 2>$null
powercfg /change disk-timeout-ac 0 2>$null
powercfg /hibernate off 2>$null
Write-Host "  OK: Energia configurada." -ForegroundColor Green

# [8/9] Arranque dual limpio: SYSTEM (antes de login) + Sesion Grafica interactiva (nivel usuario normal, SIN SW_HIDE)
Write-Host "[8/9] Configurando arranque dual (SYSTEM + Sesion Grafica visible)..." -ForegroundColor White

$launcherPs1 = Join-Path $InstallDir "Lanzar-Sesion-Grafica.ps1"
$launcherCode = @"
`$ErrorActionPreference = "SilentlyContinue"
`$InstallDir = "$InstallDir"
`$NodeExe = "$nodeExe"
Set-Location `$InstallDir

# Si CorvyRemotoSystem (Session 0) tomo el puerto 4329 al prender el PC, pedirle apagado limpio por API
# (un usuario Limited no puede matar procesos SYSTEM con Stop-Process, pero si pedirle stop autenticado).
try {
    `$cfg = Get-Content (Join-Path `$InstallDir "config.json") -Raw | ConvertFrom-Json
    if (`$cfg -and `$cfg.remoteToken) {
        Invoke-RestMethod -Uri "http://127.0.0.1:4329/api/exec" -Method Post -Headers @{ "x-mini-token" = `$cfg.remoteToken } -ContentType "application/json" -Body '{"type":"stop"}' -TimeoutSec 3 -ErrorAction SilentlyContinue | Out-Null
    }
} catch {}
Stop-ScheduledTask -TaskName "CorvyRemotoSystem" -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { `$_.CommandLine -match 'mini-agent\.js' } |
    ForEach-Object { Stop-Process -Id `$_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 1200

while (`$true) {
    `$psi = New-Object System.Diagnostics.ProcessStartInfo
    `$psi.FileName = `$NodeExe
    `$psi.Arguments = "`"`$InstallDir\mini-agent.js`" --remote"
    `$psi.WorkingDirectory = `$InstallDir
    `$psi.UseShellExecute = `$false
    `$psi.CreateNoWindow = `$true
    `$psi.RedirectStandardOutput = `$true
    `$psi.RedirectStandardError = `$true
    try {
        `$p = [System.Diagnostics.Process]::Start(`$psi)
        if (`$p) {
            `$outTask = `$p.StandardOutput.ReadToEndAsync()
            `$errTask = `$p.StandardError.ReadToEndAsync()
            `$p.WaitForExit()
            if (`$errTask.Result) {
                Add-Content -Path (Join-Path `$InstallDir "mini-agent.err.log") -Value ("[" + (Get-Date -Format "s") + "] " + `$errTask.Result)
            }
        }
    } catch {
        Add-Content -Path (Join-Path `$InstallDir "mini-agent.err.log") -Value ("[" + (Get-Date -Format "s") + "] " + `$_.Exception.Message)
    }
    Start-Sleep -Seconds 3
}
"@
Set-Content -Path $launcherPs1 -Value $launcherCode -Encoding UTF8

$uninstallBat = Join-Path $InstallDir "Uninstall-Corvy-Remote.bat"
$uninstallCode = @'
@echo off
title Desinstalar Corvy Remoto
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "
@('CorvyRemotoSystem','CorvyRemotoGrafico','MiniCorvySiempreActivo','MiniCorvySesionGrafica') | ForEach-Object {
    Stop-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $_ -Confirm:$false -ErrorAction SilentlyContinue
}
Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -match 'mini-agent\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter \"Name = 'powershell.exe'\" | Where-Object { $_.CommandLine -match 'Lanzar-Sesion-Grafica\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
@('MiniCorvy-Port-4322','MiniCorvy-Port-4329','MiniCorvy-Bridge-4323','MiniCorvy-Tailscale-Subnet','MiniCorvy-Tailscale-UDP-41641','MiniCorvy-SSH-Tailscale','MiniCorvy-RDP-Tailscale') | ForEach-Object { Remove-NetFirewallRule -DisplayName $_ -ErrorAction SilentlyContinue }
"
echo Listo. Corvy Remoto fue detenido y desinstalado.
pause
'@
Set-Content -Path $uninstallBat -Value $uninstallCode -Encoding ASCII

# Tarea 1: SYSTEM al prender Windows (acceso antes de iniciar sesion)
$sysAction = New-ScheduledTaskAction -Execute $nodeExe -Argument "`"$InstallDir\mini-agent.js`" --remote" -WorkingDirectory $InstallDir
$sysTrigger = New-ScheduledTaskTrigger -AtStartup
$sysPrincipal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$sysSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0)
Register-ScheduledTask -TaskName "CorvyRemotoSystem" -Action $sysAction -Trigger $sysTrigger -Principal $sysPrincipal -Settings $sysSettings -Force | Out-Null

# Tarea 2: Usuario interactivo al iniciar sesion (RunLevel Limited = sesion normal visible, abre Chrome/Brave/apps sin bloqueos)
$interactiveUser = (Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue).UserName
if (-not $interactiveUser) { $interactiveUser = "$env:USERDOMAIN\$env:USERNAME" }

$gfxAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcherPs1`"" -WorkingDirectory $InstallDir
$gfxTrigger = New-ScheduledTaskTrigger -AtLogOn -User $interactiveUser
$gfxPrincipal = New-ScheduledTaskPrincipal -UserId $interactiveUser -LogonType Interactive -RunLevel Limited
$gfxSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "CorvyRemotoGrafico" -Action $gfxAction -Trigger $gfxTrigger -Principal $gfxPrincipal -Settings $gfxSettings -Force | Out-Null

Start-ScheduledTask -TaskName "CorvyRemotoGrafico" -ErrorAction SilentlyContinue
Write-Host "  OK: Tareas CorvyRemotoSystem + CorvyRemotoGrafico ($interactiveUser) creadas e iniciadas." -ForegroundColor Green

# [9/9] Verificacion real HTTP en puerto 4329
Write-Host "[9/9] Verificando respuesta de Mini-Corvy en http://127.0.0.1:4329..." -ForegroundColor White
$healthOk = $false
$cfgObj = $null
try { $cfgObj = Get-Content (Join-Path $InstallDir "config.json") -Raw | ConvertFrom-Json } catch {}
for ($i = 1; $i -le 15; $i++) {
    try {
        $h = Invoke-RestMethod -Uri "http://127.0.0.1:4329/api/health" -TimeoutSec 2 -ErrorAction Stop
        if ($h -and $h.ok) {
            $healthOk = $true
            break
        }
    } catch {}
    Start-Sleep -Seconds 1
}

Write-Host ""
Write-Host "=================================================================" -ForegroundColor Cyan
if ($healthOk) {
    Write-Host "  LISTO! ACCESO COMPLETO REMOTO ACTIVO Y VERIFICADO" -ForegroundColor Green
} else {
    Write-Host "  INSTALADO (puerto 4329 aun iniciando; revisa mini-agent.err.log)" -ForegroundColor Yellow
}
Write-Host "  Equipo:          $env:COMPUTERNAME ($interactiveUser)" -ForegroundColor White
Write-Host "  Tailscale IP:    $tsIp$(if ($tsDns) { " ($tsDns)" })" -ForegroundColor White
Write-Host ("  URL Remota:      http://" + $tsIp + ":4329") -ForegroundColor White
Write-Host "  Puerto 4329:     $(if ($healthOk) { 'RESPONDIENDO OK' } else { 'SIN RESPUESTA' })" -ForegroundColor $(if ($healthOk) { 'Green' } else { 'Yellow' })
Write-Host "  Sesion grafica:  Interactiva normal (abre navegador, apps y alertas)" -ForegroundColor White
Write-Host "  Respaldo RDP:    Activo en :3389 (solo Tailscale)" -ForegroundColor White
Write-Host "  Carpeta kit:     $InstallDir" -ForegroundColor Gray
Write-Host "  Extension web:   $InstallDir\extension" -ForegroundColor Yellow
Write-Host "                   (Opcional: cargala descomprimida en chrome://extensions o brave://extensions" -ForegroundColor Yellow
Write-Host "                    con Modo desarrollador activado para controlar pestanas por dentro)" -ForegroundColor Yellow
Write-Host "=================================================================" -ForegroundColor Cyan
try { Stop-Transcript | Out-Null } catch {}
Read-Host "Presiona Enter para cerrar"
