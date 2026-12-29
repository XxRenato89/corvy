$ErrorActionPreference = "SilentlyContinue"
Write-Output "[Remoto] Configurando acceso remoto rapido (Tailscale + energia)..."

# 1. No suspender mientras este conectado a corriente
powercfg /change standby-timeout-ac 0
powercfg /change monitor-timeout-ac 15

# 2. Verificar o instalar Tailscale
$ts = "$env:ProgramFiles\Tailscale\tailscale.exe"
if (-not (Test-Path $ts)) {
  Write-Output "[Remoto] Tailscale no encontrado. Instalando con winget..."
  winget install --id Tailscale.Tailscale -e --silent --accept-package-agreements --accept-source-agreements
}

if (Test-Path $ts) {
  $statusJson = & $ts status --json 2>$null | Out-String
  if ($statusJson -match '"BackendState"\s*:\s*"Running"') {
    $ip = (& $ts ip -4 2>$null | Select-Object -First 1)
    Write-Output "[Remoto] Tailscale conectado. IP: $ip"
  } else {
    Write-Output "[Remoto] Iniciando sesion de Tailscale..."
    $proc = Start-Process -FilePath $ts -ArgumentList "up" -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 3
    $st2 = & $ts status --json 2>$null | Out-String
    if ($st2 -match '"AuthURL"\s*:\s*"([^"]+)"') {
      Write-Output "[Remoto] Abre este enlace para autorizar el PC: $($Matches[1])"
      Start-Process $Matches[1]
    }
  }
} else {
  Write-Output "[Remoto] No se pudo instalar Tailscale automaticamente. El agente Mini-Corvy igual sigue conectado."
}

Write-Output "[Remoto] Configuracion remota lista."
