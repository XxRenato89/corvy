# Corvy — Lee el reporte de estado (feature 0x2A) del adaptador USB del HyperX Cloud Jet (VID 03F0, PID 03C0).
# Imprime el reporte en hex (ej. 2A-01-00-00-04-00-17-...) o NO_DEVICE. Lo interpreta src/headset.js.
param([string]$Vid = '03F0', [string]$ProductId = '03C0', [int]$ReportId = 0x2A)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class CorvyHid {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern SafeFileHandle CreateFile(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("hid.dll")] static extern bool HidD_GetFeature(SafeFileHandle h, byte[] b, int l);
  public static string Read(string path, int id) {
    using (var h = CreateFile(path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      if (h.IsInvalid) return null;
      var b = new byte[61]; b[0] = (byte)id;
      return HidD_GetFeature(h, b, b.Length) ? BitConverter.ToString(b, 0, 16) : null;
    }
  }
}
"@
# Solo lectura (acceso 0): no envía nada al audífono.
$devs = Get-PnpDevice -PresentOnly -Class HIDClass | Where-Object { $_.InstanceId -match "^HID\\VID_$Vid&PID_$ProductId&MI_03&COL03" }
foreach ($d in $devs) {
  $p = '\\?\' + ($d.InstanceId -replace '\\', '#') + '#{4d1e55b2-f16f-11cf-88cb-001111000030}'
  $r = [CorvyHid]::Read($p, $ReportId)
  if ($r) { Write-Output $r; exit 0 }
}
Write-Output 'NO_DEVICE'
