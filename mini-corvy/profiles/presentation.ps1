param(
  [string]$DisplayMode = "clone"
)

$ErrorActionPreference = "SilentlyContinue"
Write-Output "[Presentacion] Preparando equipo para exponer..."

# 1. Evitar suspension y apagado de pantalla durante la exposicion
powercfg /change standby-timeout-ac 0
powercfg /change monitor-timeout-ac 0
Set-ItemProperty -Path "HKCU:\Control Panel\Desktop" -Name "ScreenSaveActive" -Value "0" -Force

# 2. Asegurar volumen alto para audios/videos
try {
  $wsh = New-Object -ComObject WScript.Shell
  for ($i = 0; $i -lt 15; $i++) { $wsh.SendKeys([char]175) }
} catch {}

# 3. Modo de pantalla (clone = duplicar para proyector, extend = extender)
if ($DisplayMode -eq "extend") {
  Start-Process "DisplaySwitch.exe" -ArgumentList "/extend"
} elseif ($DisplayMode -eq "clone") {
  Start-Process "DisplaySwitch.exe" -ArgumentList "/clone"
}

# 4. Si hay carpeta 'archivos' junto al kit con un PPTX o PDF, abrir el mas reciente
$rootDir = Split-Path -Parent $PSScriptRoot
$filesDir = Join-Path $rootDir "archivos"
if (Test-Path $filesDir) {
  $doc = Get-ChildItem -Path $filesDir -Include *.pptx,*.ppt,*.pdf -File -Recurse | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($doc) {
    Write-Output "[Presentacion] Abriendo archivo: $($doc.Name)"
    Start-Process -FilePath $doc.FullName
  }
}

Write-Output "[Presentacion] Listo: pantalla continua, audio activo y proyeccion configurada ($DisplayMode)."
