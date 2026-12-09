# Corvy: arranque automático al iniciar sesión en Windows (sesión normal de usuario, sin elevación:
# elevar a Administrador rompe la autenticación de Antigravity CLI / agy).
#   npm run autostart          crea el acceso "Corvy" en la carpeta Inicio (abre el ícono de bandeja, que levanta y vigila el servidor)
#   npm run autostart -- -Off  lo quita
param([switch]$Off)

$taskName = 'Corvy'
$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'Corvy.lnk'

if ($Off) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  if (Test-Path $link) { Remove-Item $link -Force; Write-Output 'Corvy ya no arranca solo.' } else { Write-Output 'No estaba activado.' }
  exit 0
}

$vbs = Join-Path $PSScriptRoot 'corvy-tray.vbs'
if (-not (Test-Path $vbs)) { Write-Error "No encuentro $vbs"; exit 1 }
$rootDir = Split-Path $PSScriptRoot -Parent
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

# Si existía la tarea programada elevada antigua, intenta quitarla para que no arranque como Administrador.
$oldTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($oldTask) {
  try {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction Stop
  } catch {
    Write-Warning "Existe una tarea programada elevada '$taskName'. Quítala en PowerShell como Administrador: Unregister-ScheduledTask -TaskName Corvy -Confirm:`$false"
  }
}

$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($link)
$s.TargetPath = $wscript
$s.Arguments = '"' + $vbs + '"'
$s.WorkingDirectory = $rootDir
$icon = Join-Path $rootDir 'assets\corvy.ico'
if (Test-Path $icon) { $s.IconLocation = $icon }
$s.Save()
Write-Output "Listo: Corvy arrancará al iniciar sesión sin elevación ($link)."
