// Corvy — Control de GPU AMD Radeon vía atiadlxx.dll (ADL2 OverdriveN para Polaris / RX 570)
// Uso:
//   gpu-ctl.exe status              -> JSON con versión Overdrive, relojes, voltajes, ventilador y ZeroRPM
//   gpu-ctl.exe default             -> restablece OverdriveN a valores de fábrica (Auto + ZeroRPM)
//   gpu-ctl.exe apply <ruta.xml>    -> aplica relojes/voltajes/curva de ventilador desde XML de Adrenalin
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Xml;

class GpuCtl {
  const string ADL = "atiadlxx.dll";
  const int ODN_CURRENT = 0;
  const int ODN_DEFAULT = 1;
  const int ODN_AUTO = 2;
  const int ODN_MANUAL = 3;

  [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
  delegate IntPtr ADL_MAIN_MALLOC_CALLBACK(int size);

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  struct AdapterInfo {
    public int iSize;
    public int iAdapterIndex;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strUDID;
    public int iBusNumber;
    public int iDeviceNumber;
    public int iFunctionNumber;
    public int iVendorID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAdapterName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strDisplayName;
    public int iPresent;
    public int iExist;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strDriverPath;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strDriverPathExt;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strPNPString;
    public int iOSDisplayIndex;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNPerformanceLevel {
    public int iClock;
    public int iVddc;
    public int iEnabled;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNPerformanceLevels8 {
    public int iSize;
    public int iMode;
    public int iNumberOfPerformanceLevels;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 8)]
    public ADLODNPerformanceLevel[] aLevels;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNPerformanceLevels3 {
    public int iSize;
    public int iMode;
    public int iNumberOfPerformanceLevels;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 3)]
    public ADLODNPerformanceLevel[] aLevels;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNFanControl {
    public int iMode;
    public int iFanControlMode;
    public int iCurrentFanSpeedMode;
    public int iCurrentFanSpeed;
    public int iTargetFanSpeed;
    public int iTargetTemperature;
    public int iMinPerformanceClock;
    public int iMinFanLimit;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNPowerLimitSetting {
    public int iMode;
    public int iTDPLimit;
    public int iMaxOperatingTemperature;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNParameterRange {
    public int iMode;
    public int iMin;
    public int iMax;
    public int iStep;
    public int iDefault;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ADLODNCapabilities {
    public int iMaximumNumberOfPerformanceLevels;
    public ADLODNParameterRange sEngineClockRange;
    public ADLODNParameterRange sMemoryClockRange;
    public ADLODNParameterRange svddcRange;
    public ADLODNParameterRange power;
    public ADLODNParameterRange powerTuneTemperature;
    public ADLODNParameterRange fanTemperature;
    public ADLODNParameterRange fanSpeed;
    public ADLODNParameterRange minimumPerformanceClock;
  }

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_Main_Control_Create(ADL_MAIN_MALLOC_CALLBACK cb, int enumConnected, out IntPtr ctx);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_Main_Control_Destroy(IntPtr ctx);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_Adapter_NumberOfAdapters_Get(IntPtr ctx, out int num);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_Adapter_AdapterInfo_Get(IntPtr ctx, IntPtr info, int inputSize);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_Overdrive_Caps(IntPtr ctx, int adapterIndex, out int supported, out int enabled, out int version);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_Capabilities_Get(IntPtr ctx, int adapterIndex, out ADLODNCapabilities caps);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_SystemClocks_Get(IntPtr ctx, int adapterIndex, ref ADLODNPerformanceLevels8 levels);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_SystemClocks_Set(IntPtr ctx, int adapterIndex, ref ADLODNPerformanceLevels8 levels);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_MemoryClocks_Get(IntPtr ctx, int adapterIndex, IntPtr levels);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_MemoryClocks_Set(IntPtr ctx, int adapterIndex, IntPtr levels);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_FanControl_Get(IntPtr ctx, int adapterIndex, out ADLODNFanControl fan);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_FanControl_Set(IntPtr ctx, int adapterIndex, ref ADLODNFanControl fan);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_PowerLimit_Get(IntPtr ctx, int adapterIndex, out ADLODNPowerLimitSetting pwr);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_PowerLimit_Set(IntPtr ctx, int adapterIndex, ref ADLODNPowerLimitSetting pwr);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_ZeroRPMFan_Get(IntPtr ctx, int adapterIndex, out int support, out int current, out int defVal);

  [DllImport(ADL, CallingConvention = CallingConvention.Cdecl)]
  static extern int ADL2_OverdriveN_ZeroRPMFan_Set(IntPtr ctx, int adapterIndex, int val);

  static readonly List<IntPtr> allocs = new List<IntPtr>();
  static IntPtr Malloc(int size) {
    var p = Marshal.AllocHGlobal(size);
    allocs.Add(p);
    return p;
  }

  static string Esc(string s) {
    return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "");
  }

  static IntPtr AllocLevels(int mode, int count, out int size) {
    size = 12 + count * 12;
    IntPtr buf = Marshal.AllocHGlobal(size);
    for (int i = 0; i < size; i++) Marshal.WriteByte(buf, i, 0);
    Marshal.WriteInt32(buf, 0, size);
    Marshal.WriteInt32(buf, 4, mode);
    Marshal.WriteInt32(buf, 8, count);
    return buf;
  }

  static ADLODNPerformanceLevel[] ReadLevels(IntPtr buf, int count) {
    var arr = new ADLODNPerformanceLevel[count];
    for (int i = 0; i < count; i++) {
      int off = 12 + i * 12;
      arr[i] = new ADLODNPerformanceLevel {
        iClock = Marshal.ReadInt32(buf, off),
        iVddc = Marshal.ReadInt32(buf, off + 4),
        iEnabled = Marshal.ReadInt32(buf, off + 8)
      };
    }
    return arr;
  }

  static void WriteLevels(IntPtr buf, int mode, ADLODNPerformanceLevel[] arr) {
    Marshal.WriteInt32(buf, 4, mode);
    Marshal.WriteInt32(buf, 8, arr.Length);
    for (int i = 0; i < arr.Length; i++) {
      int off = 12 + i * 12;
      Marshal.WriteInt32(buf, off, arr[i].iClock);
      Marshal.WriteInt32(buf, off + 4, arr[i].iVddc);
      Marshal.WriteInt32(buf, off + 8, arr[i].iEnabled);
    }
  }

  // Detecta el número exacto de P-states de memoria que acepta el driver (varía según GPU/BIOS).
  static int DetectMclkLevels(IntPtr ctx, int idx) {
    for (int n = 1; n <= 8; n++) {
      int sz;
      IntPtr buf = AllocLevels(ODN_CURRENT, n, out sz);
      int rc = ADL2_OverdriveN_MemoryClocks_Get(ctx, idx, buf);
      Marshal.FreeHGlobal(buf);
      if (rc == 0) return n;
    }
    return 0;
  }

  static int GetMclk(IntPtr ctx, int idx, int count, int mode, out ADLODNPerformanceLevel[] levels) {
    levels = new ADLODNPerformanceLevel[0];
    if (count <= 0) return -8;
    int sz;
    IntPtr buf = AllocLevels(mode, count, out sz);
    int rc = ADL2_OverdriveN_MemoryClocks_Get(ctx, idx, buf);
    if (rc == 0) levels = ReadLevels(buf, count);
    Marshal.FreeHGlobal(buf);
    return rc;
  }

  static int SetMclk(IntPtr ctx, int idx, int mode, ADLODNPerformanceLevel[] levels) {
    if (levels == null || levels.Length == 0) return -8;
    int sz;
    IntPtr buf = AllocLevels(mode, levels.Length, out sz);
    WriteLevels(buf, mode, levels);
    int rc = ADL2_OverdriveN_MemoryClocks_Set(ctx, idx, buf);
    Marshal.FreeHGlobal(buf);
    return rc;
  }

  static ADLODNPerformanceLevels8 MakeLevels8(int mode, int count) {
    return new ADLODNPerformanceLevels8 {
      iSize = Marshal.SizeOf(typeof(ADLODNPerformanceLevels8)),
      iMode = mode,
      iNumberOfPerformanceLevels = count,
      aLevels = new ADLODNPerformanceLevel[8]
    };
  }

  static ADLODNPerformanceLevels3 MakeLevels3(int mode) {
    return new ADLODNPerformanceLevels3 {
      iSize = Marshal.SizeOf(typeof(ADLODNPerformanceLevels3)),
      iMode = mode,
      iNumberOfPerformanceLevels = 3,
      aLevels = new ADLODNPerformanceLevel[3]
    };
  }

  static string LevelsJson(ADLODNPerformanceLevel[] arr, int count) {
    var sb = new StringBuilder("[");
    int n = Math.Min(count, arr.Length);
    for (int i = 0; i < n; i++) {
      if (i > 0) sb.Append(",");
      sb.Append("{\"mhz\":").Append(arr[i].iClock / 100)
        .Append(",\"mv\":").Append(arr[i].iVddc)
        .Append(",\"en\":").Append(arr[i].iEnabled).Append("}");
    }
    sb.Append("]");
    return sb.ToString();
  }

  static bool SameLevels(ADLODNPerformanceLevel[] a, ADLODNPerformanceLevel[] b, int count) {
    int n = Math.Min(count, Math.Min(a.Length, b.Length));
    for (int i = 0; i < n; i++) {
      if (a[i].iClock != b[i].iClock || a[i].iVddc != b[i].iVddc) return false;
    }
    return true;
  }

  static int FindAmdAdapter(IntPtr ctx, out AdapterInfo chosen) {
    chosen = new AdapterInfo();
    int num = 0;
    if (ADL2_Adapter_NumberOfAdapters_Get(ctx, out num) != 0 || num <= 0) return -1;
    int itemSize = Marshal.SizeOf(typeof(AdapterInfo));
    int total = itemSize * num;
    IntPtr buf = Marshal.AllocHGlobal(total);
    try {
      if (ADL2_Adapter_AdapterInfo_Get(ctx, buf, total) != 0) return -1;
      for (int i = 0; i < num; i++) {
        var ai = (AdapterInfo)Marshal.PtrToStructure(IntPtr.Add(buf, i * itemSize), typeof(AdapterInfo));
        if (ai.iVendorID == 1002 && ai.iPresent != 0) {
          chosen = ai;
          return ai.iAdapterIndex;
        }
      }
      for (int i = 0; i < num; i++) {
        var ai = (AdapterInfo)Marshal.PtrToStructure(IntPtr.Add(buf, i * itemSize), typeof(AdapterInfo));
        if (ai.iVendorID == 1002) {
          chosen = ai;
          return ai.iAdapterIndex;
        }
      }
    } finally {
      Marshal.FreeHGlobal(buf);
    }
    return -1;
  }

  static int Main(string[] args) {
    Console.OutputEncoding = Encoding.UTF8;
    string cmd = args.Length > 0 ? args[0].ToLowerInvariant() : "status";
    ADL_MAIN_MALLOC_CALLBACK cb = Malloc;
    IntPtr ctx = IntPtr.Zero;
    if (ADL2_Main_Control_Create(cb, 1, out ctx) != 0 || ctx == IntPtr.Zero) {
      Console.WriteLine("{\"ok\":false,\"error\":\"No se pudo iniciar ADL2 (atiadlxx.dll)\"}");
      return 1;
    }

    try {
      AdapterInfo ai;
      int idx = FindAmdAdapter(ctx, out ai);
      if (idx < 0) {
        Console.WriteLine("{\"ok\":false,\"error\":\"No se encontró GPU AMD\"}");
        return 2;
      }
      int sup = 0, en = 0, ver = 0;
      ADL2_Overdrive_Caps(ctx, idx, out sup, out en, out ver);

      ADLODNCapabilities caps;
      int capRc = ADL2_OverdriveN_Capabilities_Get(ctx, idx, out caps);
      int maxLevels = (capRc == 0 && caps.iMaximumNumberOfPerformanceLevels > 0 && caps.iMaximumNumberOfPerformanceLevels <= 8)
        ? caps.iMaximumNumberOfPerformanceLevels : 8;

      int mclkCount = DetectMclkLevels(ctx, idx);

      if (cmd == "status") {
        var sclk = MakeLevels8(ODN_CURRENT, maxLevels);
        int sclkRc = ADL2_OverdriveN_SystemClocks_Get(ctx, idx, ref sclk);
        var sclkDef = MakeLevels8(ODN_DEFAULT, maxLevels);
        int sclkDefRc = ADL2_OverdriveN_SystemClocks_Get(ctx, idx, ref sclkDef);

        ADLODNPerformanceLevel[] mclk, mclkDef;
        int mclkRc = GetMclk(ctx, idx, mclkCount, ODN_CURRENT, out mclk);
        int mclkDefRc = GetMclk(ctx, idx, mclkCount, ODN_DEFAULT, out mclkDef);

        ADLODNFanControl fan;
        int fanRc = ADL2_OverdriveN_FanControl_Get(ctx, idx, out fan);
        ADLODNPowerLimitSetting pwr;
        int pwrRc = ADL2_OverdriveN_PowerLimit_Get(ctx, idx, out pwr);
        int zSup = 0, zCur = 0, zDef = 0;
        int zRc = ADL2_OverdriveN_ZeroRPMFan_Get(ctx, idx, out zSup, out zCur, out zDef);

        bool isDef = (sclkRc == 0 && sclkDefRc == 0 && SameLevels(sclk.aLevels, sclkDef.aLevels, maxLevels))
          && (mclkRc != 0 || mclkDefRc != 0 || SameLevels(mclk, mclkDef, mclkCount))
          && (zRc != 0 || zSup == 0 || zCur == zDef);

        var sb = new StringBuilder();
        sb.Append("{\"ok\":true,\"adapter\":").Append(idx)
          .Append(",\"name\":\"").Append(Esc(ai.strAdapterName)).Append("\"")
          .Append(",\"odVersion\":").Append(ver)
          .Append(",\"isDefault\":").Append(isDef ? "true" : "false")
          .Append(",\"sclkRc\":").Append(sclkRc)
          .Append(",\"sclk\":").Append(sclkRc == 0 ? LevelsJson(sclk.aLevels, sclk.iNumberOfPerformanceLevels) : "[]")
          .Append(",\"mclkRc\":").Append(mclkRc)
          .Append(",\"mclk\":").Append(mclkRc == 0 ? LevelsJson(mclk, mclk.Length) : "[]")
          .Append(",\"fanRc\":").Append(fanRc)
          .Append(",\"fan\":{\"mode\":").Append(fan.iMode)
            .Append(",\"curSpeed\":").Append(fan.iCurrentFanSpeed)
            .Append(",\"targetSpeed\":").Append(fan.iTargetFanSpeed)
            .Append(",\"targetTemp\":").Append(fan.iTargetTemperature)
            .Append(",\"minLimit\":").Append(fan.iMinFanLimit).Append("}")
          .Append(",\"pwrRc\":").Append(pwrRc)
          .Append(",\"pwr\":{\"mode\":").Append(pwr.iMode)
            .Append(",\"tdp\":").Append(pwr.iTDPLimit)
            .Append(",\"maxTemp\":").Append(pwr.iMaxOperatingTemperature).Append("}")
          .Append(",\"zeroRpm\":{\"rc\":").Append(zRc)
            .Append(",\"support\":").Append(zSup)
            .Append(",\"current\":").Append(zCur)
            .Append(",\"default\":").Append(zDef).Append("}}");
        Console.WriteLine(sb.ToString());
        return 0;
      }

      if (cmd == "default") {
        // Restablecer relojes, memoria, power limit, ventilador y ZeroRPM a fábrica (Auto/Default).
        var sclk = MakeLevels8(ODN_DEFAULT, maxLevels);
        ADL2_OverdriveN_SystemClocks_Get(ctx, idx, ref sclk);
        sclk.iMode = ODN_AUTO;
        int r1 = ADL2_OverdriveN_SystemClocks_Set(ctx, idx, ref sclk);

        ADLODNPerformanceLevel[] mclk;
        int r2 = GetMclk(ctx, idx, mclkCount, ODN_DEFAULT, out mclk) == 0 ? SetMclk(ctx, idx, ODN_AUTO, mclk) : 0;

        ADLODNFanControl fan;
        ADL2_OverdriveN_FanControl_Get(ctx, idx, out fan);
        fan.iMode = ODN_AUTO;
        int r3 = ADL2_OverdriveN_FanControl_Set(ctx, idx, ref fan);

        ADLODNPowerLimitSetting pwr;
        ADL2_OverdriveN_PowerLimit_Get(ctx, idx, out pwr);
        pwr.iMode = ODN_AUTO;
        int r4 = ADL2_OverdriveN_PowerLimit_Set(ctx, idx, ref pwr);

        int zSup = 0, zCur = 0, zDef = 0;
        int r5 = -1;
        if (ADL2_OverdriveN_ZeroRPMFan_Get(ctx, idx, out zSup, out zCur, out zDef) == 0 && zSup != 0) {
          r5 = ADL2_OverdriveN_ZeroRPMFan_Set(ctx, idx, zDef);
        }

        bool ok = (r1 == 0 && r2 == 0 && r3 == 0);
        Console.WriteLine("{\"ok\":" + (ok ? "true" : "false")
          + ",\"mode\":\"default\",\"rc\":{\"sclk\":" + r1 + ",\"mclk\":" + r2 + ",\"fan\":" + r3 + ",\"pwr\":" + r4 + ",\"zeroRpm\":" + r5 + "}}");
        return ok ? 0 : 3;
      }

      if (cmd == "apply") {
        if (args.Length < 2 || !File.Exists(args[1])) {
          Console.WriteLine("{\"ok\":false,\"error\":\"Falta archivo XML válido\"}");
          return 4;
        }
        var doc = new XmlDocument();
        doc.Load(args[1]);
        var features = new Dictionary<int, List<int[]>>();
        foreach (XmlNode f in doc.SelectNodes("//GPU/FEATURE")) {
          int fid = int.Parse(f.Attributes["ID"].Value, CultureInfo.InvariantCulture);
          var list = new List<int[]>();
          foreach (XmlNode st in f.SelectNodes("STATES/STATE")) {
            int sid = int.Parse(st.Attributes["ID"].Value, CultureInfo.InvariantCulture);
            int sen = string.Equals(st.Attributes["Enabled"].Value, "True", StringComparison.OrdinalIgnoreCase) ? 1 : 0;
            int val = int.Parse(st.Attributes["Value"].Value, CultureInfo.InvariantCulture);
            list.Add(new[] { sid, sen, val });
          }
          features[fid] = list;
        }

        // Core clocks (ID 4) + Core voltages (ID 12); P0 mantiene su iEnabled original del driver.
        var sclk = MakeLevels8(ODN_CURRENT, maxLevels);
        ADL2_OverdriveN_SystemClocks_Get(ctx, idx, ref sclk);
        if (features.ContainsKey(4)) {
          foreach (var st in features[4]) {
            if (st[0] >= 0 && st[0] < sclk.iNumberOfPerformanceLevels) {
              sclk.aLevels[st[0]].iClock = st[2] * 100;
              if (st[0] > 0) sclk.aLevels[st[0]].iEnabled = st[1];
            }
          }
        }
        if (features.ContainsKey(12)) {
          foreach (var st in features[12]) {
            if (st[0] >= 0 && st[0] < sclk.iNumberOfPerformanceLevels) {
              sclk.aLevels[st[0]].iVddc = st[2];
            }
          }
        }
        sclk.iMode = ODN_MANUAL;
        int r1 = ADL2_OverdriveN_SystemClocks_Set(ctx, idx, ref sclk);

        // Memory clocks (ID 5) + Memory voltages (ID 13)
        ADLODNPerformanceLevel[] mclk;
        int r2 = 0;
        if (GetMclk(ctx, idx, mclkCount, ODN_CURRENT, out mclk) == 0) {
          if (features.ContainsKey(5)) {
            foreach (var st in features[5]) {
              if (st[0] >= 0 && st[0] < mclk.Length && st[1] == 1 && st[2] > 0) {
                mclk[st[0]].iClock = st[2] * 100;
                if (st[0] > 0) mclk[st[0]].iEnabled = st[1];
              }
            }
          }
          if (features.ContainsKey(13)) {
            foreach (var st in features[13]) {
              if (st[0] >= 0 && st[0] < mclk.Length && st[1] == 1 && st[2] > 0) {
                mclk[st[0]].iVddc = st[2];
              }
            }
          }
          r2 = SetMclk(ctx, idx, ODN_MANUAL, mclk);
        }

        // Power limit (ID 8 state 2 = TDP %)
        int r4 = 0;
        if (features.ContainsKey(8)) {
          ADLODNPowerLimitSetting pwr;
          if (ADL2_OverdriveN_PowerLimit_Get(ctx, idx, out pwr) == 0) {
            foreach (var st in features[8]) if (st[0] == 2) pwr.iTDPLimit = st[2];
            pwr.iMode = ODN_MANUAL;
            r4 = ADL2_OverdriveN_PowerLimit_Set(ctx, idx, ref pwr);
          }
        }

        // ZeroRPM off (FEATURE 100 Enabled=0) + Fan manual limit (ID 9 state 2 = min RPM)
        int r5 = -1;
        int zSup = 0, zCur = 0, zDef = 0;
        if (ADL2_OverdriveN_ZeroRPMFan_Get(ctx, idx, out zSup, out zCur, out zDef) == 0 && zSup != 0) {
          r5 = ADL2_OverdriveN_ZeroRPMFan_Set(ctx, idx, 0);
        }
        int r3 = 0;
        if (features.ContainsKey(9)) {
          ADLODNFanControl fan;
          if (ADL2_OverdriveN_FanControl_Get(ctx, idx, out fan) == 0) {
            foreach (var st in features[9]) if (st[0] == 2 && st[2] > 0) fan.iMinFanLimit = st[2];
            fan.iMode = ODN_MANUAL;
            r3 = ADL2_OverdriveN_FanControl_Set(ctx, idx, ref fan);
          }
        }

        bool ok = (r1 == 0 && r2 == 0);
        Console.WriteLine("{\"ok\":" + (ok ? "true" : "false")
          + ",\"mode\":\"xml\",\"file\":\"" + Esc(Path.GetFileName(args[1]))
          + "\",\"rc\":{\"sclk\":" + r1 + ",\"mclk\":" + r2 + ",\"fan\":" + r3 + ",\"pwr\":" + r4 + ",\"zeroRpm\":" + r5 + "}}");
        return ok ? 0 : 5;
      }

      Console.WriteLine("{\"ok\":false,\"error\":\"Comando desconocido\"}");
      return 6;
    } finally {
      ADL2_Main_Control_Destroy(ctx);
      foreach (var p in allocs) Marshal.FreeHGlobal(p);
    }
  }
}
