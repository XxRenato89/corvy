using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace CorvyPcDaemon {
  public class Program {
    private static readonly DateTime StartUtc = DateTime.UtcNow;
    private static readonly object StdoutLock = new object();

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

    private const uint WM_CLOSE = 0x0010;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    private const uint MOUSEEVENTF_LEFTUP = 0x0004;
    private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    private const uint MOUSEEVENTF_WHEEL = 0x0800;

    private static readonly HashSet<string> IgnoredProcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
      "shellexperiencehost", "searchhost", "lockapp", "dwm", "textinputhost", "applicationframehost"
    };

    private static readonly Dictionary<string, byte> MediaVk = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase) {
      { "play_pause", 0xB3 },
      { "next", 0xB0 },
      { "prev", 0xB1 },
      { "stop", 0xB2 },
      { "vol_up", 0xAF },
      { "volume_up", 0xAF },
      { "vol_down", 0xAE },
      { "volume_down", 0xAE },
      { "mute", 0xAD },
      { "volume_mute", 0xAD }
    };

    private static JavaScriptSerializer NewSer() {
      return new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    }

    private static string ToJson(object obj) {
      return NewSer().Serialize(obj);
    }

    private static Dictionary<string, object> FromJson(string line) {
      return NewSer().Deserialize<Dictionary<string, object>>(line);
    }

    private static string GetStr(Dictionary<string, object> d, string k, string def = "") {
      if (d == null || !d.ContainsKey(k) || d[k] == null) return def;
      return Convert.ToString(d[k]);
    }

    private static int GetInt(Dictionary<string, object> d, string k, int def = 0) {
      if (d == null || !d.ContainsKey(k) || d[k] == null) return def;
      int v;
      return int.TryParse(Convert.ToString(d[k]), out v) ? v : def;
    }

    private static long GetLong(Dictionary<string, object> d, string k, long def = 0) {
      if (d == null || !d.ContainsKey(k) || d[k] == null) return def;
      long v;
      return long.TryParse(Convert.ToString(d[k]), out v) ? v : def;
    }

    private static bool GetBool(Dictionary<string, object> d, string k, bool def = false) {
      if (d == null || !d.ContainsKey(k) || d[k] == null) return def;
      bool v;
      return bool.TryParse(Convert.ToString(d[k]), out v) ? v : def;
    }

    private static Screen[] OrderedScreens() {
      return Screen.AllScreens
        .OrderBy(s => s.Primary ? 0 : 1)
        .ThenBy(s => s.Bounds.X)
        .ToArray();
    }

    private static List<Dictionary<string, object>> ListWindowsInternal() {
      var screens = OrderedScreens();
      var procNames = new Dictionary<int, string>();
      foreach (var p in Process.GetProcesses()) {
        try { procNames[p.Id] = p.ProcessName; } catch { }
      }
      var list = new List<Dictionary<string, object>>();
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h)) return true;
        var sb = new StringBuilder(256);
        if (GetWindowText(h, sb, 256) <= 0) return true;
        RECT r;
        GetWindowRect(h, out r);
        int w = r.Right - r.Left;
        int hh = r.Bottom - r.Top;
        if (w < 60 || hh < 40) return true;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        int ipid = (int)pid;
        string pname = procNames.ContainsKey(ipid) ? procNames[ipid] : "";
        if (IgnoredProcs.Contains(pname)) return true;
        int cx = r.Left + w / 2;
        int cy = r.Top + hh / 2;
        int mon = 1;
        for (int i = 0; i < screens.Length; i++) {
          if (screens[i].Bounds.Contains(cx, cy)) { mon = i + 1; break; }
        }
        list.Add(new Dictionary<string, object> {
          { "pid", ipid },
          { "hwnd", h.ToInt64() },
          { "process", pname },
          { "title", sb.ToString() },
          { "monitor", mon },
          { "x", r.Left },
          { "y", r.Top },
          { "w", w },
          { "h", hh }
        });
        return true;
      }, IntPtr.Zero);
      return list;
    }

    private static List<Dictionary<string, object>> ListProcessesInternal() {
      var list = new List<Dictionary<string, object>>();
      foreach (var p in Process.GetProcesses()) {
        try {
          if (IgnoredProcs.Contains(p.ProcessName)) continue;
          list.Add(new Dictionary<string, object> {
            { "pid", p.Id },
            { "process", p.ProcessName },
            { "title", p.MainWindowTitle ?? "" },
            { "hwnd", p.MainWindowHandle.ToInt64() },
            { "ramMB", (int)Math.Round(p.WorkingSet64 / (1024.0 * 1024.0)) }
          });
        } catch { }
      }
      return list;
    }

    private static IntPtr ResolveHandle(Dictionary<string, object> args, out int resolvedPid, out string resolvedTitle, out string resolvedProc) {
      resolvedPid = GetInt(args, "pid", 0);
      resolvedTitle = "";
      resolvedProc = "";
      long hwndVal = GetLong(args, "hwnd", 0);
      string query = GetStr(args, "query", "").Trim().ToLowerInvariant();
      if (string.IsNullOrEmpty(query)) query = GetStr(args, "title", "").Trim().ToLowerInvariant();

      var wins = ListWindowsInternal();
      Dictionary<string, object> hit = null;

      if (hwndVal > 0) {
        hit = wins.FirstOrDefault(w => Convert.ToInt64(w["hwnd"]) == hwndVal);
      }
      if (hit == null && resolvedPid > 0) {
        int targetPid = resolvedPid;
        hit = wins.FirstOrDefault(w => Convert.ToInt32(w["pid"]) == targetPid);
      }
      if (hit == null && !string.IsNullOrEmpty(query)) {
        hit = wins.FirstOrDefault(w => Convert.ToString(w["process"]).ToLowerInvariant() == query)
           ?? wins.FirstOrDefault(w => Convert.ToString(w["process"]).ToLowerInvariant().Contains(query))
           ?? wins.FirstOrDefault(w => Convert.ToString(w["title"]).ToLowerInvariant().Contains(query));
      }

      if (hit != null) {
        resolvedPid = Convert.ToInt32(hit["pid"]);
        resolvedTitle = Convert.ToString(hit["title"]);
        resolvedProc = Convert.ToString(hit["process"]);
        return new IntPtr(Convert.ToInt64(hit["hwnd"]));
      }

      if (hwndVal > 0) return new IntPtr(hwndVal);
      if (resolvedPid > 0) {
        try {
          var p = Process.GetProcessById(resolvedPid);
          resolvedProc = p.ProcessName;
          resolvedTitle = p.MainWindowTitle;
          return p.MainWindowHandle;
        } catch { }
      }
      return IntPtr.Zero;
    }

    private static object CmdPing() {
      return new Dictionary<string, object> {
        { "ok", true },
        { "pid", Process.GetCurrentProcess().Id },
        { "uptimeMs", (long)(DateTime.UtcNow - StartUtc).TotalMilliseconds }
      };
    }

    private static object CmdFocus(Dictionary<string, object> args) {
      int pid; string title, proc;
      IntPtr h = ResolveHandle(args, out pid, out title, out proc);
      if (h == IntPtr.Zero) return new Dictionary<string, object> { { "ok", false }, { "notFound", true }, { "error", "Ventana no encontrada" } };
      keybd_event(0x12, 0, 0, 0);
      keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
      ShowWindowAsync(h, 9);
      SetForegroundWindow(h);
      return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title } };
    }

    private static object CmdClose(Dictionary<string, object> args) {
      int pid; string title, proc;
      IntPtr h = ResolveHandle(args, out pid, out title, out proc);
      bool force = GetBool(args, "force", false);
      string query = GetStr(args, "query", "").Trim().ToLowerInvariant();
      if (string.IsNullOrEmpty(query)) query = GetStr(args, "title", "").Trim().ToLowerInvariant();

      if (h != IntPtr.Zero) {
        PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        if (force && pid > 0) {
          try {
            var p = Process.GetProcessById(pid);
            if (!p.WaitForExit(350)) p.Kill();
          } catch { }
        }
        return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title } };
      }

      if (!string.IsNullOrEmpty(query)) {
        var killed = 0;
        string matchedName = "";
        foreach (var p in Process.GetProcesses()) {
          try {
            string pn = p.ProcessName.ToLowerInvariant();
            if (pn == query || pn.Contains(query)) {
              matchedName = p.ProcessName;
              if (p.MainWindowHandle != IntPtr.Zero) {
                PostMessage(p.MainWindowHandle, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                if (force && !p.WaitForExit(350)) p.Kill();
              } else if (force) {
                p.Kill();
              }
              killed++;
            }
          } catch { }
        }
        if (killed > 0) {
          return new Dictionary<string, object> { { "ok", true }, { "process", matchedName }, { "count", killed } };
        }
      }

      return new Dictionary<string, object> { { "ok", false }, { "notFound", true }, { "error", "Ventana o proceso no encontrado" } };
    }

    private static object CmdMove(Dictionary<string, object> args) {
      int pid; string title, proc;
      IntPtr h = ResolveHandle(args, out pid, out title, out proc);
      if (h == IntPtr.Zero) return new Dictionary<string, object> { { "ok", false }, { "notFound", true }, { "error", "Ventana no encontrada" } };
      string mode = GetStr(args, "mode", "monitor1").Trim().ToLowerInvariant();

      if (mode == "min" || mode == "minimize") {
        ShowWindowAsync(h, 6);
        return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title }, { "mode", mode } };
      }
      if (mode == "max" || mode == "maximize") {
        ShowWindowAsync(h, 3);
        return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title }, { "mode", mode } };
      }

      var screens = OrderedScreens();
      bool wasMax = IsZoomed(h);
      ShowWindow(h, 9);

      var parts = mode.Split(',');
      if (parts.Length == 4) {
        int cx, cy, cw, ch;
        if (int.TryParse(parts[0], out cx) && int.TryParse(parts[1], out cy) && int.TryParse(parts[2], out cw) && int.TryParse(parts[3], out ch)) {
          MoveWindow(h, cx, cy, cw, ch, true);
          keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
          SetForegroundWindow(h);
          return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title }, { "mode", mode } };
        }
      }

      int monIdx = 0;
      if (mode == "monitor2" || mode == "m2" || mode == "2") monIdx = 1;
      else if (mode == "monitor3" || mode == "m3" || mode == "3") monIdx = 2;
      if (monIdx >= screens.Length) {
        return new Dictionary<string, object> { { "ok", false }, { "error", string.Format("Solo hay {0} monitor(es).", screens.Length) } };
      }

      Rectangle wa = screens[monIdx].WorkingArea;
      if (mode == "left") {
        MoveWindow(h, wa.X, wa.Y, wa.Width / 2, wa.Height, true);
      } else if (mode == "right") {
        MoveWindow(h, wa.X + wa.Width / 2, wa.Y, wa.Width / 2, wa.Height, true);
      } else if (mode == "center") {
        int w = (int)(wa.Width * 0.72), hh = (int)(wa.Height * 0.80);
        MoveWindow(h, wa.X + (wa.Width - w) / 2, wa.Y + (wa.Height - hh) / 2, w, hh, true);
      } else {
        RECT r;
        GetWindowRect(h, out r);
        int w = Math.Min(Math.Max(r.Right - r.Left, (int)(wa.Width * 0.75)), wa.Width);
        int hh = Math.Min(Math.Max(r.Bottom - r.Top, (int)(wa.Height * 0.75)), wa.Height);
        MoveWindow(h, wa.X + (wa.Width - w) / 2, wa.Y + (wa.Height - hh) / 2, w, hh, true);
        if (wasMax) ShowWindow(h, 3);
      }

      keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
      SetForegroundWindow(h);
      return new Dictionary<string, object> { { "ok", true }, { "pid", pid }, { "hwnd", h.ToInt64() }, { "process", proc }, { "title", title }, { "mode", mode } };
    }

    private static object CmdMedia(Dictionary<string, object> args) {
      string key = GetStr(args, "key", "play_pause").Trim();
      byte vk;
      if (!MediaVk.TryGetValue(key, out vk)) {
        return new Dictionary<string, object> { { "ok", false }, { "error", "Accion multimedia no reconocida: " + key } };
      }
      int steps = Math.Max(1, Math.Min(25, GetInt(args, "steps", 1)));
      for (int i = 0; i < steps; i++) {
        keybd_event(vk, 0, 0, 0);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
        if (steps > 1) Thread.Sleep(15);
      }
      return new Dictionary<string, object> { { "ok", true }, { "action", key }, { "steps", steps } };
    }

    private static object CmdMouseMove(Dictionary<string, object> args) {
      int x = GetInt(args, "x", 0);
      int y = GetInt(args, "y", 0);
      SetCursorPos(x, y);
      return new Dictionary<string, object> { { "ok", true }, { "x", x }, { "y", y } };
    }

    private static object CmdMouseClick(Dictionary<string, object> args) {
      int x = GetInt(args, "x", 0);
      int y = GetInt(args, "y", 0);
      string btn = GetStr(args, "button", "left").ToLowerInvariant();
      bool dbl = GetBool(args, "double", false);
      uint down = btn == "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
      uint up = btn == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;

      SetCursorPos(x, y);
      ShowActionOverlay(x, y, dbl ? "Doble clic" : (btn == "right" ? "Clic derecho" : "Clic"));
      Thread.Sleep(20);
      mouse_event(down, 0, 0, 0, UIntPtr.Zero);
      mouse_event(up, 0, 0, 0, UIntPtr.Zero);
      if (dbl) {
        Thread.Sleep(50);
        mouse_event(down, 0, 0, 0, UIntPtr.Zero);
        mouse_event(up, 0, 0, 0, UIntPtr.Zero);
      }
      return new Dictionary<string, object> { { "ok", true }, { "x", x }, { "y", y }, { "button", btn }, { "double", dbl } };
    }

    private static object CmdMouseDrag(Dictionary<string, object> args) {
      int x1 = GetInt(args, "x1", 0), y1 = GetInt(args, "y1", 0);
      int x2 = GetInt(args, "x2", 0), y2 = GetInt(args, "y2", 0);
      ShowActionOverlay(x1, y1, "Arrastrar");
      SetCursorPos(x1, y1);
      Thread.Sleep(40);
      mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
      Thread.Sleep(60);
      SetCursorPos(x2, y2);
      Thread.Sleep(60);
      mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
      return new Dictionary<string, object> { { "ok", true }, { "from", new[] { x1, y1 } }, { "to", new[] { x2, y2 } } };
    }

    private static object CmdMouseScroll(Dictionary<string, object> args) {
      int delta = GetInt(args, "delta", -3);
      mouse_event(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)(delta * 120)), UIntPtr.Zero);
      return new Dictionary<string, object> { { "ok", true }, { "delta", delta } };
    }

    private static object CmdKeyType(Dictionary<string, object> args) {
      string text = GetStr(args, "text", "");
      bool raw = GetBool(args, "raw", false);
      bool enter = GetBool(args, "enter", false);
      string payload = raw ? text : EscapeSendKeys(text);
      if (!string.IsNullOrEmpty(payload)) SendKeys.SendWait(payload);
      if (enter) SendKeys.SendWait("{ENTER}");
      return new Dictionary<string, object> { { "ok", true }, { "length", text.Length } };
    }

    private static string EscapeSendKeys(string s) {
      var sb = new StringBuilder(s.Length * 2);
      foreach (char c in s) {
        if ("+^%~(){}".IndexOf(c) >= 0) sb.Append('{').Append(c).Append('}');
        else if (c == '[') sb.Append("{[}");
        else if (c == ']') sb.Append("{]}");
        else if (c == '\n') sb.Append("{ENTER}");
        else if (c == '\r') { }
        else sb.Append(c);
      }
      return sb.ToString();
    }

    private static object CmdHotkey(Dictionary<string, object> args) {
      if (!args.ContainsKey("vks") || !(args["vks"] is System.Collections.IEnumerable)) {
        return new Dictionary<string, object> { { "ok", false }, { "error", "Faltan vks" } };
      }
      var vks = new List<byte>();
      foreach (var item in (System.Collections.IEnumerable)args["vks"]) {
        vks.Add(Convert.ToByte(item));
      }
      if (vks.Count == 0) return new Dictionary<string, object> { { "ok", false }, { "error", "Lista de teclas vacia" } };
      foreach (byte vk in vks) keybd_event(vk, 0, 0, 0);
      Thread.Sleep(25);
      for (int i = vks.Count - 1; i >= 0; i--) keybd_event(vks[i], 0, KEYEVENTF_KEYUP, 0);
      return new Dictionary<string, object> { { "ok", true }, { "count", vks.Count } };
    }

    private static object CmdSnapshotUi(Dictionary<string, object> args) {
      int pid; string title, proc;
      IntPtr h = ResolveHandle(args, out pid, out title, out proc);
      if (h == IntPtr.Zero) h = GetForegroundWindow();
      if (h == IntPtr.Zero) return new Dictionary<string, object> { { "ok", false }, { "error", "Sin ventana accesible" } };

      var root = AutomationElement.FromHandle(h);
      if (root == null) return new Dictionary<string, object> { { "ok", false }, { "error", "UI Automation no disponible para esta ventana" } };

      var wanted = new HashSet<string> { "Button", "Edit", "TabItem", "MenuItem", "ListItem", "CheckBox", "RadioButton", "ComboBox", "Hyperlink" };
      var cond = new PropertyCondition(AutomationElement.IsOffscreenProperty, false);
      var all = root.FindAll(TreeScope.Descendants, cond);
      var items = new List<Dictionary<string, object>>();
      for (int i = 0; i < all.Count && items.Count < 70; i++) {
        var el = all[i];
        string ct = el.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
        if (!wanted.Contains(ct)) continue;
        string name = (el.Current.Name ?? "").Trim();
        if (string.IsNullOrEmpty(name) && ct != "Edit") continue;
        var r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width < 4 || r.Height < 4) continue;
        if (name.Length > 80) name = name.Substring(0, 80);
        items.Add(new Dictionary<string, object> {
          { "ref", "u" + (items.Count + 1) },
          { "type", ct },
          { "name", name },
          { "x", (int)(r.Left + r.Width / 2) },
          { "y", (int)(r.Top + r.Height / 2) },
          { "w", (int)r.Width },
          { "h", (int)r.Height }
        });
      }
      return new Dictionary<string, object> { { "ok", true }, { "window", root.Current.Name }, { "items", items } };
    }

    private static object CmdScreenshot(Dictionary<string, object> args) {
      string outPath = GetStr(args, "path", "");
      if (string.IsNullOrEmpty(outPath)) {
        string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "Corvy", "Capturas");
        Directory.CreateDirectory(dir);
        outPath = Path.Combine(dir, "pc-" + DateTime.Now.ToString("yyyy-MM-ddTHH-mm-ss") + ".png");
      } else {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outPath)));
      }
      Rectangle bounds = SystemInformation.VirtualScreen;
      int x = GetInt(args, "x", bounds.X);
      int y = GetInt(args, "y", bounds.Y);
      int w = GetInt(args, "w", bounds.Width);
      int h = GetInt(args, "h", bounds.Height);
      using (var bmp = new Bitmap(w, h))
      using (var g = Graphics.FromImage(bmp)) {
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
        bmp.Save(outPath, ImageFormat.Png);
      }
      return new Dictionary<string, object> { { "ok", true }, { "path", outPath }, { "w", w }, { "h", h } };
    }

    private static object CmdLaunch(Dictionary<string, object> args) {
      string target = GetStr(args, "target", "").Trim();
      string launchArgs = GetStr(args, "args", "").Trim();
      if (string.IsNullOrEmpty(target)) return new Dictionary<string, object> { { "ok", false }, { "error", "Falta target" } };
      var psi = new ProcessStartInfo {
        FileName = target,
        Arguments = launchArgs,
        UseShellExecute = true
      };
      var p = Process.Start(psi);
      return new Dictionary<string, object> { { "ok", true }, { "target", target }, { "pid", p != null ? p.Id : 0 } };
    }

    private static Rectangle ResolveCaptureRegion(Dictionary<string, object> args) {
      int pid; string title, proc;
      if (GetInt(args, "pid", 0) > 0 || GetLong(args, "hwnd", 0) > 0 || !string.IsNullOrEmpty(GetStr(args, "target", ""))) {
        var subArgs = new Dictionary<string, object>(args);
        if (!subArgs.ContainsKey("query") && subArgs.ContainsKey("target")) subArgs["query"] = subArgs["target"];
        IntPtr h = ResolveHandle(subArgs, out pid, out title, out proc);
        if (h != IntPtr.Zero) {
          RECT r;
          if (GetWindowRect(h, out r) && (r.Right - r.Left) > 20 && (r.Bottom - r.Top) > 20) {
            return new Rectangle(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top);
          }
        }
      }
      int mon = GetInt(args, "monitor", 0);
      if (mon > 0) {
        var screens = OrderedScreens();
        if (mon <= screens.Length) return screens[mon - 1].Bounds;
      }
      return SystemInformation.VirtualScreen;
    }

    private static T AwaitOp<T>(Windows.Foundation.IAsyncOperation<T> op) {
      var m = typeof(System.WindowsRuntimeSystemExtensions).GetMethods()
        .First(x => x.Name == "AsTask" && x.GetParameters().Length == 1 && x.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
      var task = (Task<T>)m.MakeGenericMethod(typeof(T)).Invoke(null, new object[] { op });
      return task.GetAwaiter().GetResult();
    }

    private static Dictionary<string, object> RunOcrInternal(Dictionary<string, object> args) {
      var engine = OcrEngine.TryCreateFromUserProfileLanguages();
      if (engine == null) {
        return new Dictionary<string, object> { { "ok", false }, { "error", "Windows no tiene un idioma de OCR instalado." } };
      }

      Rectangle region = ResolveCaptureRegion(args);
      byte[] pngBytes;
      using (var bmp = new Bitmap(region.Width, region.Height, PixelFormat.Format32bppArgb))
      using (var g = Graphics.FromImage(bmp))
      using (var ms = new MemoryStream()) {
        g.CopyFromScreen(region.X, region.Y, 0, 0, region.Size);
        bmp.Save(ms, ImageFormat.Png);
        pngBytes = ms.ToArray();
      }

      OcrResult ocrResult;
      using (var ras = new InMemoryRandomAccessStream()) {
        var dw = new DataWriter(ras.GetOutputStreamAt(0));
        dw.WriteBytes(pngBytes);
        AwaitOp(dw.StoreAsync());
        dw.DetachStream();
        ras.Seek(0);
        var decoder = AwaitOp(BitmapDecoder.CreateAsync(ras));
        var softBmp = AwaitOp(decoder.GetSoftwareBitmapAsync());
        ocrResult = AwaitOp(engine.RecognizeAsync(softBmp));
      }

      var lines = new List<Dictionary<string, object>>();
      var words = new List<Dictionary<string, object>>();

      foreach (var line in ocrResult.Lines) {
        double minX = double.MaxValue, minY = double.MaxValue, maxX = 0, maxY = 0;
        foreach (var w in line.Words) {
          var br = w.BoundingRect;
          if (br.X < minX) minX = br.X;
          if (br.Y < minY) minY = br.Y;
          if (br.X + br.Width > maxX) maxX = br.X + br.Width;
          if (br.Y + br.Height > maxY) maxY = br.Y + br.Height;

          int wx = region.X + (int)Math.Round(br.X);
          int wy = region.Y + (int)Math.Round(br.Y);
          int ww = (int)Math.Round(br.Width);
          int wh = (int)Math.Round(br.Height);
          words.Add(new Dictionary<string, object> {
            { "text", w.Text },
            { "x", wx }, { "y", wy }, { "w", ww }, { "h", wh },
            { "cx", wx + ww / 2 }, { "cy", wy + wh / 2 }
          });
        }
        int lx = region.X + (int)Math.Round(minX);
        int ly = region.Y + (int)Math.Round(minY);
        int lw = (int)Math.Round(Math.Max(1, maxX - minX));
        int lh = (int)Math.Round(Math.Max(1, maxY - minY));
        lines.Add(new Dictionary<string, object> {
          { "text", line.Text },
          { "x", lx }, { "y", ly }, { "w", lw }, { "h", lh },
          { "cx", lx + lw / 2 }, { "cy", ly + lh / 2 }
        });
      }

      string query = GetStr(args, "query", "").Trim().ToLowerInvariant();
      Dictionary<string, object> match = null;
      if (!string.IsNullOrEmpty(query)) {
        match = words.FirstOrDefault(w => Convert.ToString(w["text"]).ToLowerInvariant() == query)
             ?? lines.FirstOrDefault(l => Convert.ToString(l["text"]).ToLowerInvariant() == query)
             ?? lines.FirstOrDefault(l => Convert.ToString(l["text"]).ToLowerInvariant().Contains(query))
             ?? words.FirstOrDefault(w => Convert.ToString(w["text"]).ToLowerInvariant().Contains(query));
      }

      var res = new Dictionary<string, object> {
        { "ok", true },
        { "region", new Dictionary<string, object> { { "x", region.X }, { "y", region.Y }, { "w", region.Width }, { "h", region.Height } } },
        { "lines", lines },
        { "match", match }
      };
      return res;
    }

    private static object CmdOcrClick(Dictionary<string, object> args) {
      string query = GetStr(args, "query", "").Trim();
      if (string.IsNullOrEmpty(query)) return new Dictionary<string, object> { { "ok", false }, { "error", "Falta query de texto para OCR" } };
      var ocr = RunOcrInternal(args);
      if (!Convert.ToBoolean(ocr["ok"])) return ocr;
      var match = ocr["match"] as Dictionary<string, object>;
      if (match == null) {
        return new Dictionary<string, object> { { "ok", false }, { "notFound", true }, { "error", "No encontré el texto \"" + query + "\" en pantalla." } };
      }
      int cx = Convert.ToInt32(match["cx"]);
      int cy = Convert.ToInt32(match["cy"]);
      CmdMouseClick(new Dictionary<string, object> {
        { "x", cx }, { "y", cy },
        { "button", GetStr(args, "button", "left") },
        { "double", GetBool(args, "double", false) }
      });
      return new Dictionary<string, object> {
        { "ok", true },
        { "matched", match["text"] },
        { "x", cx },
        { "y", cy }
      };
    }

    private sealed class OverlayForm : Form {
      private readonly string _label;
      private readonly System.Windows.Forms.Timer _timer;
      private const int WS_EX_TRANSPARENT = 0x20;
      private const int WS_EX_LAYERED = 0x80000;
      private const int WS_EX_NOACTIVATE = 0x08000000;
      private const int WS_EX_TOOLWINDOW = 0x80;

      public OverlayForm(int x, int y, string label, int durationMs) {
        _label = label ?? "";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.Magenta;
        TransparencyKey = Color.Magenta;
        int w = string.IsNullOrEmpty(_label) ? 72 : 180;
        int h = 72;
        Bounds = new Rectangle(x - 36, y - 36, w, h);
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
        _timer = new System.Windows.Forms.Timer { Interval = Math.Max(150, Math.Min(5000, durationMs)) };
        _timer.Tick += (s, e) => { _timer.Stop(); Close(); };
        Shown += (s, e) => _timer.Start();
      }

      protected override CreateParams CreateParams {
        get {
          CreateParams cp = base.CreateParams;
          cp.ExStyle |= WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
          return cp;
        }
      }

      protected override bool ShowWithoutActivation { get { return true; } }

      protected override void OnPaint(PaintEventArgs e) {
        e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        using (var penOuter = new Pen(Color.FromArgb(255, 59, 48), 4f))
        using (var penInner = new Pen(Color.White, 2f))
        using (var dotBrush = new SolidBrush(Color.FromArgb(255, 59, 48))) {
          e.Graphics.DrawEllipse(penOuter, 14, 14, 44, 44);
          e.Graphics.DrawEllipse(penInner, 18, 18, 36, 36);
          e.Graphics.FillEllipse(dotBrush, 32, 32, 8, 8);
        }
        if (!string.IsNullOrEmpty(_label)) {
          using (var font = new Font("Segoe UI", 9f, FontStyle.Bold))
          using (var bgBrush = new SolidBrush(Color.FromArgb(28, 28, 30)))
          using (var fgBrush = new SolidBrush(Color.White)) {
            SizeF sz = e.Graphics.MeasureString(_label, font);
            var rect = new RectangleF(64, 24, Math.Min(110, sz.Width + 12), sz.Height + 6);
            e.Graphics.FillRectangle(bgBrush, rect);
            e.Graphics.DrawString(_label, font, fgBrush, rect.X + 6, rect.Y + 3);
          }
        }
      }
    }

    private static void ShowActionOverlay(int x, int y, string label, int durationMs = 750) {
      try {
        var t = new Thread(() => {
          try {
            using (var f = new OverlayForm(x, y, label, durationMs)) {
              Application.Run(f);
            }
          } catch { }
        });
        t.IsBackground = true;
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
      } catch { }
    }

    private static object CmdOverlayMark(Dictionary<string, object> args) {
      int x = GetInt(args, "x", 0);
      int y = GetInt(args, "y", 0);
      string label = GetStr(args, "label", "Corvy");
      int durationMs = GetInt(args, "durationMs", 900);
      ShowActionOverlay(x, y, label, durationMs);
      return new Dictionary<string, object> { { "ok", true }, { "x", x }, { "y", y }, { "label", label }, { "durationMs", durationMs } };
    }

    private static Dictionary<string, object> Dispatch(string cmd, Dictionary<string, object> args) {
      switch (cmd) {
        case "ping": return (Dictionary<string, object>)CmdPing();
        case "windows": return new Dictionary<string, object> { { "ok", true }, { "windows", ListWindowsInternal() } };
        case "processes": return new Dictionary<string, object> { { "ok", true }, { "processes", ListProcessesInternal() } };
        case "focus": return (Dictionary<string, object>)CmdFocus(args);
        case "close": return (Dictionary<string, object>)CmdClose(args);
        case "move": return (Dictionary<string, object>)CmdMove(args);
        case "media": return (Dictionary<string, object>)CmdMedia(args);
        case "mouse_move": return (Dictionary<string, object>)CmdMouseMove(args);
        case "mouse_click": return (Dictionary<string, object>)CmdMouseClick(args);
        case "mouse_drag": return (Dictionary<string, object>)CmdMouseDrag(args);
        case "mouse_scroll": return (Dictionary<string, object>)CmdMouseScroll(args);
        case "key_type": return (Dictionary<string, object>)CmdKeyType(args);
        case "hotkey": return (Dictionary<string, object>)CmdHotkey(args);
        case "snapshot_ui": return (Dictionary<string, object>)CmdSnapshotUi(args);
        case "screenshot": return (Dictionary<string, object>)CmdScreenshot(args);
        case "launch": return (Dictionary<string, object>)CmdLaunch(args);
        case "ocr_screen": return RunOcrInternal(args);
        case "ocr_click": return (Dictionary<string, object>)CmdOcrClick(args);
        case "overlay_mark": return (Dictionary<string, object>)CmdOverlayMark(args);
        default: return new Dictionary<string, object> { { "ok", false }, { "error", "Comando desconocido: " + cmd } };
      }
    }

    private static string HandleLine(string line) {
      string id = "";
      try {
        var req = FromJson(line);
        id = GetStr(req, "id", "");
        string cmd = GetStr(req, "cmd", "");
        var args = req.ContainsKey("args") && req["args"] is Dictionary<string, object>
          ? (Dictionary<string, object>)req["args"]
          : new Dictionary<string, object>();
        var result = Dispatch(cmd, args);
        result["id"] = id;
        return ToJson(result);
      } catch (Exception ex) {
        return ToJson(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", ex.Message } });
      }
    }

    private static void StartTcpServer(int port) {
      var listener = new TcpListener(IPAddress.Loopback, port);
      listener.Start();
      Task.Run(async () => {
        while (true) {
          try {
            var client = await listener.AcceptTcpClientAsync();
            var _ = Task.Run(() => {
              using (client)
              using (var stream = client.GetStream())
              using (var reader = new StreamReader(stream, Encoding.UTF8))
              using (var writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true }) {
                string line;
                while ((line = reader.ReadLine()) != null) {
                  if (string.IsNullOrWhiteSpace(line)) continue;
                  writer.WriteLine(HandleLine(line));
                }
              }
            });
          } catch {
            Thread.Sleep(50);
          }
        }
      });
    }

    public static int Main(string[] argv) {
      try { SetProcessDPIAware(); } catch { }
      Console.InputEncoding = Encoding.UTF8;
      Console.OutputEncoding = new UTF8Encoding(false);

      int port = 0;
      bool stdio = false;
      for (int i = 0; i < argv.Length; i++) {
        if (argv[i] == "--stdio") stdio = true;
        else if (argv[i] == "--port" && i + 1 < argv.Length) int.TryParse(argv[++i], out port);
      }
      if (!stdio && port == 0) stdio = true;

      if (port > 0) {
        try { StartTcpServer(port); } catch { }
      }

      if (stdio) {
        string line;
        while ((line = Console.ReadLine()) != null) {
          if (string.IsNullOrWhiteSpace(line)) continue;
          string resp = HandleLine(line);
          lock (StdoutLock) {
            Console.WriteLine(resp);
            Console.Out.Flush();
          }
        }
        return 0;
      }

      Thread.Sleep(Timeout.Infinite);
      return 0;
    }
  }
}
