# Corvy: arranque automático al iniciar sesión en Windows.
#   npm run autostart          crea el acceso "Corvy" en la carpeta Inicio (abre el ícono de bandeja, que levanta y vigila el servidor)
#   npm run autostart -- -Off  lo quita
param([switch]$Off)

$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'Corvy.lnk'

if ($Off) {
  if (Test-Path $link) { Remove-Item $link -Force; Write-Output 'Corvy ya no arranca solo.' } else { Write-Output 'No estaba activado.' }
  exit 0
}

$vbs = Join-Path $PSScriptRoot 'corvy-tray.vbs'
if (-not (Test-Path $vbs)) { Write-Error "No encuentro $vbs"; exit 1 }

$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($link)
$s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$s.Arguments = '"' + $vbs + '"'
$s.WorkingDirectory = Split-Path $PSScriptRoot -Parent
$icon = Join-Path (Split-Path $PSScriptRoot -Parent) 'assets\corvy.ico'
if (Test-Path $icon) { $s.IconLocation = $icon }
$s.Save()
Write-Output "Listo: Corvy arrancará al iniciar sesión ($link)."
