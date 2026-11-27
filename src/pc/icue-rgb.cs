// Corvy — Helper de control RGB vía Corsair iCUE SDK v4 (iCUESDK.x64_2019.dll)
// Uso:
//   icue-rgb.exe status   -> JSON con estado de conexión y dispositivos Corsair
//   icue-rgb.exe blackout -> toma control exclusivo, apaga todos los LEDs (0,0,0) y espera EOF/'on' en stdin
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

class IcueRgb {
  const string DLL = "iCUESDK.x64_2019.dll";
  const int CDT_ALL = -1;
  const int CAL_EXCLUSIVE_LIGHTING = 1;
  const int CSS_CONNECTED = 6;
  const int CSS_REFUSED = 4;

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairVersion { public int major, minor, patch; }

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairSessionDetails {
    public CorsairVersion clientVersion;
    public CorsairVersion serverVersion;
    public CorsairVersion serverHostVersion;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairSessionStateChanged {
    public int state;
    public CorsairSessionDetails details;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  struct CorsairDeviceInfo {
    public int type;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string id;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string serial;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string model;
    public int ledCount;
    public int channelCount;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairLedPosition {
    public uint id;
    public double cx;
    public double cy;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairDeviceFilter { public int deviceTypeMask; }

  [StructLayout(LayoutKind.Sequential)]
  struct CorsairLedColor {
    public uint id;
    public byte r, g, b, a;
  }

  [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
  delegate void SessionStateHandler(IntPtr ctx, IntPtr eventData);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetDllDirectory(string lpPathName);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairConnect(SessionStateHandler onStateChanged, IntPtr ctx);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairDisconnect();

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairGetDevices(ref CorsairDeviceFilter filter, int sizeMax, [Out] CorsairDeviceInfo[] devices, out int size);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairGetLedPositions([MarshalAs(UnmanagedType.LPStr)] string deviceId, int sizeMax, [Out] CorsairLedPosition[] positions, out int size);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairSetLedColors([MarshalAs(UnmanagedType.LPStr)] string deviceId, int size, [In] CorsairLedColor[] colors);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairRequestControl([MarshalAs(UnmanagedType.LPStr)] string deviceId, int accessLevel);

  [DllImport(DLL, CallingConvention = CallingConvention.Cdecl)]
  static extern int CorsairReleaseControl([MarshalAs(UnmanagedType.LPStr)] string deviceId);

  static string Esc(string s) {
    if (s == null) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "");
  }

  static string StateName(int s) {
    switch (s) {
      case 1: return "Closed";
      case 2: return "Connecting";
      case 3: return "Timeout";
      case 4: return "ConnectionRefused";
      case 5: return "ConnectionLost";
      case 6: return "Connected";
      default: return "Unknown(" + s + ")";
    }
  }

  static int Main(string[] args) {
    Console.OutputEncoding = Encoding.UTF8;
    string mode = args.Length > 0 ? args[0].ToLowerInvariant() : "status";
    string exeDir = AppDomain.CurrentDomain.BaseDirectory;
    SetDllDirectory(exeDir);

    int lastState = 0;
    var ready = new ManualResetEventSlim(false);
    SessionStateHandler handler = (ctx, ptr) => {
      if (ptr == IntPtr.Zero) return;
      var ev = (CorsairSessionStateChanged)Marshal.PtrToStructure(ptr, typeof(CorsairSessionStateChanged));
      lastState = ev.state;
      if (ev.state == CSS_CONNECTED || ev.state == CSS_REFUSED) ready.Set();
    };

    int connErr = CorsairConnect(handler, IntPtr.Zero);
    if (connErr != 0) {
      Console.WriteLine("{\"ok\":false,\"error\":\"CorsairConnect=" + connErr + "\"}");
      return 1;
    }

    ready.Wait(4500);
    if (lastState != CSS_CONNECTED) {
      CorsairDisconnect();
      string hint = lastState == CSS_REFUSED
        ? "iCUE rechazó la conexión: activa 'Habilitar SDK de iCUE' en Ajustes de iCUE."
        : "No se pudo conectar con iCUE (estado: " + StateName(lastState) + "). Verifica que iCUE esté abierto y con SDK habilitado.";
      Console.WriteLine("{\"ok\":false,\"state\":\"" + StateName(lastState) + "\",\"error\":\"" + Esc(hint) + "\"}");
      return 2;
    }

    var filter = new CorsairDeviceFilter { deviceTypeMask = CDT_ALL };
    var devs = new CorsairDeviceInfo[64];
    int count = 0;
    int derr = CorsairGetDevices(ref filter, devs.Length, devs, out count);
    if (derr != 0) {
      CorsairDisconnect();
      Console.WriteLine("{\"ok\":false,\"error\":\"CorsairGetDevices=" + derr + "\"}");
      return 3;
    }

    var devList = new List<CorsairDeviceInfo>();
    for (int i = 0; i < count; i++) devList.Add(devs[i]);

    if (mode == "status") {
      var sb = new StringBuilder();
      sb.Append("{\"ok\":true,\"state\":\"Connected\",\"devices\":[");
      for (int i = 0; i < devList.Count; i++) {
        if (i > 0) sb.Append(",");
        var d = devList[i];
        sb.Append("{\"id\":\"").Append(Esc(d.id))
          .Append("\",\"model\":\"").Append(Esc(d.model))
          .Append("\",\"type\":").Append(d.type)
          .Append(",\"leds\":").Append(d.ledCount).Append("}");
      }
      sb.Append("]}");
      Console.WriteLine(sb.ToString());
      CorsairDisconnect();
      return 0;
    }

    if (mode == "blackout") {
      int totalLeds = 0;
      var controlled = new List<string>();
      var models = new List<string>();
      foreach (var d in devList) {
        if (d.ledCount <= 0) continue;
        int rc = CorsairRequestControl(d.id, CAL_EXCLUSIVE_LIGHTING);
        if (rc == 0) controlled.Add(d.id);
        var pos = new CorsairLedPosition[512];
        int pCount = 0;
        if (CorsairGetLedPositions(d.id, pos.Length, pos, out pCount) == 0 && pCount > 0) {
          var colors = new CorsairLedColor[pCount];
          for (int i = 0; i < pCount; i++) {
            colors[i] = new CorsairLedColor { id = pos[i].id, r = 0, g = 0, b = 0, a = 255 };
          }
          if (CorsairSetLedColors(d.id, pCount, colors) == 0) {
            totalLeds += pCount;
            models.Add(d.model);
          }
        }
      }

      var sb = new StringBuilder();
      sb.Append("{\"ok\":true,\"mode\":\"off\",\"leds\":").Append(totalLeds).Append(",\"devices\":[");
      for (int i = 0; i < models.Count; i++) {
        if (i > 0) sb.Append(",");
        sb.Append("\"").Append(Esc(models[i])).Append("\"");
      }
      sb.Append("]}");
      Console.WriteLine(sb.ToString());
      Console.Out.Flush();

      // Mantiene el control exclusivo hasta recibir 'on'/'quit' o cierre de stdin.
      string line;
      while ((line = Console.ReadLine()) != null) {
        string cmd = line.Trim().ToLowerInvariant();
        if (cmd == "on" || cmd == "quit" || cmd == "exit") break;
      }

      foreach (var id in controlled) CorsairReleaseControl(id);
      CorsairDisconnect();
      Console.WriteLine("{\"ok\":true,\"mode\":\"on\"}");
      return 0;
    }

    CorsairDisconnect();
    Console.WriteLine("{\"ok\":false,\"error\":\"Modo desconocido: " + Esc(mode) + "\"}");
    return 4;
  }
}
