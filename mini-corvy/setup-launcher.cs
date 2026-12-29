// Corvy — Lanzador de Setup-MiniCorvy.ps1 en un solo .exe: lleva el script adentro, lo copia a temporales y lo corre
// sobre la carpeta del kit. Se compila con: node scripts/build-setup-exe.js
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

class Program {
  static int Main() {
    try {
      string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
      string script = Path.Combine(Path.GetTempPath(), "Setup-MiniCorvy.ps1");
      using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream("Setup-MiniCorvy.ps1")) {
        if (source == null) { Console.WriteLine("Error interno: no se encontro el script embebido."); return 1; }
        using (FileStream target = new FileStream(script, FileMode.Create, FileAccess.Write)) source.CopyTo(target);
      }
      ProcessStartInfo info = new ProcessStartInfo();
      info.FileName = "powershell.exe";
      info.Arguments = string.Format("-NoProfile -ExecutionPolicy Bypass -File \"{0}\" -TargetDir \"{1}\"", script, dir);
      info.UseShellExecute = true;
      info.Verb = "runas";
      using (Process p = Process.Start(info)) { p.WaitForExit(); return p.ExitCode; }
    } catch (Exception e) {
      Console.WriteLine("Error: " + e.Message);
      return 1;
    }
  }
}
