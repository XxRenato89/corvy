# Corvy — Muestreador de GPU. Imprime una línea JSON cada -Interval segundos.
#   Uso y VRAM: contadores de Windows (sin instalar nada).
#   Temperatura, ventiladores, relojes y consumo: LibreHardwareMonitorLib.dll si existe en tools\LibreHardwareMonitor.
param([int]$Interval = 2, [switch]$Once)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$lhmDll = Join-Path $root 'tools\LibreHardwareMonitor\LibreHardwareMonitorLib.dll'
$computer = $null
if (Test-Path $lhmDll) {
  try {
    Get-ChildItem (Split-Path $lhmDll) -Filter *.dll | ForEach-Object { try { [Reflection.Assembly]::LoadFrom($_.FullName) | Out-Null } catch {} }
    $computer = New-Object LibreHardwareMonitor.Hardware.Computer
    $computer.IsGpuEnabled = $true
    $computer.Open()
  } catch { $computer = $null }
}

$name = (Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual' } | Select-Object -First 1).Name
if (-not $name) {
  [ordered]@{
    t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    available = $false
    name = $null
    load = 0
    engines = @{}
    vramUsedMb = 0
    vramTotalMb = 0
    top = @()
    sensors = $false
  } | ConvertTo-Json -Compress -Depth 4
  exit 0
}
# AdapterRAM es de 32 bits (tope 4 GB): el tamaño real está en el registro del driver.
$vramTotal = 0
Get-ChildItem 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.'HardwareInformation.qwMemorySize' -and $p.DriverDesc -eq $name) { $vramTotal = [math]::Round([double]$p.'HardwareInformation.qwMemorySize' / 1MB) }
}

$procNames = @{}
while ($true) {
  $engines = (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples
  $byType = @{}
  $byPid = @{}
  foreach ($s in $engines) {
    if ($s.InstanceName -match 'pid_(\d+)_.*engtype_(.+)$') {
      $t = $matches[2]; $procId = [int]$matches[1]
      $byType[$t] = [double]$byType[$t] + $s.CookedValue
      $byPid[$procId] = [double]$byPid[$procId] + $s.CookedValue
    }
  }
  $load = 0
  foreach ($v in $byType.Values) { if ($v -gt $load) { $load = $v } }
  $vramUsed = 0
  foreach ($m in (Get-Counter '\GPU Adapter Memory(*)\Dedicated Usage').CounterSamples) { if ($m.CookedValue -gt $vramUsed) { $vramUsed = $m.CookedValue } }

  $top = @()
  foreach ($kv in ($byPid.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 5)) {
    if ($kv.Value -lt 0.5) { continue }
    if (-not $procNames.ContainsKey($kv.Key)) { $procNames[$kv.Key] = (Get-Process -Id $kv.Key).ProcessName }
    $top += @{ pid = $kv.Key; name = $procNames[$kv.Key]; pct = [math]::Round([math]::Min(100, $kv.Value), 1) }
  }

  $out = [ordered]@{
    t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    available = $true
    name = $name
    load = [math]::Round([math]::Min(100, $load), 1)
    engines = @{}
    vramUsedMb = [math]::Round($vramUsed / 1MB)
    vramTotalMb = $vramTotal
    top = $top
    sensors = $false
  }
  foreach ($k in $byType.Keys) { $out.engines[$k] = [math]::Round([math]::Min(100, $byType[$k]), 1) }

  if ($computer) {
    foreach ($hw in $computer.Hardware) {
      if ($hw.HardwareType -notmatch 'Gpu') { continue }
      $hw.Update()
      $out.sensors = $true
      foreach ($s in $hw.Sensors) {
        if ($null -eq $s.Value) { continue }
        $v = [math]::Round([double]$s.Value, 1)
        switch ($s.SensorType.ToString()) {
          'Temperature' { if ($s.Name -match 'Hot ?Spot|Junction') { $out.hotspotC = $v } elseif (-not $out.Contains('tempC') -or $s.Name -match 'Core') { $out.tempC = $v } }
          'Fan' { $out.fanRpm = $v }
          'Control' { if ($s.Name -match 'Fan') { $out.fanPct = $v } }
          'Clock' { if ($s.Name -match 'Core') { $out.coreMhz = $v } elseif ($s.Name -match 'Memory') { $out.memMhz = $v } }
          'Power' { if (-not $out.Contains('powerW') -or $s.Name -match 'Package|Total|Core') { $out.powerW = $v } }
        }
      }
    }
  }

  $out | ConvertTo-Json -Compress -Depth 4
  if ($Once) { break }
  Start-Sleep -Seconds $Interval
}
