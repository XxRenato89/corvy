# Corvy: apaga o enciende cada monitor por separado y responde en JSON.
# Monitor 1 (principal): energía por DDC/CI. Monitor 2: no tiene DDC, así que se quita del escritorio y queda sin señal.
param(
  [ValidateSet('status', 'off', 'on')][string]$Action = 'status',
  [ValidateSet(1, 2)][int]$Id = 1
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CorvyMonitors {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Physical { public IntPtr Handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Name; }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point p, uint flags);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr h, out uint n);
  [DllImport("dxva2.dll")] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr h, uint n, [Out] Physical[] a);
  [DllImport("dxva2.dll")] static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr h, byte code, IntPtr type, out uint current, out uint max);
  [DllImport("dxva2.dll")] static extern bool SetVCPFeature(IntPtr h, byte code, uint value);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint n, Physical[] a);
  const byte POWER_MODE = 0xD6;

  public static int Count() { return GetSystemMetrics(80); }
  public static string PrimarySize() { return GetSystemMetrics(0) + "x" + GetSystemMetrics(1); }

  static T WithPrimary<T>(Func<IntPtr, T> fn, T fallback) {
    IntPtr h = MonitorFromPoint(new Point(), 1);
    uint n;
    if (!GetNumberOfPhysicalMonitorsFromHMONITOR(h, out n) || n == 0) return fallback;
    var a = new Physical[n];
    if (!GetPhysicalMonitorsFromHMONITOR(h, n, a)) return fallback;
    try { return fn(a[0].Handle); } finally { DestroyPhysicalMonitors(n, a); }
  }
  // 1 = encendido; -1 = el monitor no respondió.
  public static int ReadPower() {
    return WithPrimary(m => { uint c, x; return GetVCPFeatureAndVCPFeatureReply(m, POWER_MODE, IntPtr.Zero, out c, out x) ? (int)c : -1; }, -1);
  }
  public static bool SetPower(uint value) {
    return WithPrimary(m => SetVCPFeature(m, POWER_MODE, value), false);
  }
}
'@

function Wait-MonitorCount([int]$Want) {
  for ($i = 0; $i -lt 32; $i++) {
    if ([CorvyMonitors]::Count() -eq $Want) { return $true }
    Start-Sleep -Milliseconds 250
  }
  return $false
}

# Monitor 2 apagado por Corvy: Windows ya no lo cuenta, así que se anota para seguir ofreciendo "Encender monitor 2".
$Mon2Flag = Join-Path $PSScriptRoot '..\..\data\monitor2-off.flag'

# Solo los monitores que existen: el 1 si responde a DDC/CI, el 2 si está conectado (o lo apagó Corvy).
function Write-Status([string]$Message = '') {
  $p = [CorvyMonitors]::ReadPower()
  $count = [CorvyMonitors]::Count()
  if ($count -ge 2 -and (Test-Path $Mon2Flag)) { Remove-Item $Mon2Flag -Force -ErrorAction SilentlyContinue }
  $list = @()
  if ($p -ge 0) { $list += [pscustomobject]@{ id = 1; on = ($p -eq 1) } }
  if ($count -ge 2 -or (Test-Path $Mon2Flag)) { $list += [pscustomobject]@{ id = 2; on = ($count -ge 2) } }
  [pscustomobject]@{
    ok = $true
    message = $Message
    monitors = $list
  } | ConvertTo-Json -Compress -Depth 4
}

try {
  if ($Action -eq 'status') { Write-Status; exit 0 }
  $turnOn = $Action -eq 'on'
  if ($Id -eq 1) {
    # 4 = reposo: a diferencia de 5, el monitor sigue escuchando la orden de encender.
    if (-not [CorvyMonitors]::SetPower($(if ($turnOn) { 1 } else { 4 }))) { throw 'El monitor 1 no aceptó la orden.' }
    Start-Sleep -Milliseconds 350
  } elseif ($turnOn) {
    if ([CorvyMonitors]::Count() -lt 2) {
      & "$env:WINDIR\System32\DisplaySwitch.exe" /extend
      if (-not (Wait-MonitorCount 2)) { throw 'Windows no volvió a activar el monitor 2.' }
    }
    Remove-Item $Mon2Flag -Force -ErrorAction SilentlyContinue
  } elseif ([CorvyMonitors]::Count() -ge 2) {
    $primary = [CorvyMonitors]::PrimarySize()
    & "$env:WINDIR\System32\DisplaySwitch.exe" /internal
    $switched = Wait-MonitorCount 1
    # Si Windows dejó activo el monitor equivocado, se revierte de inmediato.
    if (-not $switched -or [CorvyMonitors]::PrimarySize() -ne $primary) {
      & "$env:WINDIR\System32\DisplaySwitch.exe" /extend
      throw 'Windows no apagó el monitor correcto; dejé ambos encendidos.'
    }
    Set-Content -Path $Mon2Flag -Value (Get-Date -Format o) -Encoding ASCII
  }
  Write-Status "Monitor $Id $(if ($turnOn) { 'encendido' } else { 'apagado' })."
} catch {
  [pscustomobject]@{ ok = $false; message = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
