Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RootDir   = Split-Path -Parent $ScriptDir
$BotScript = Join-Path $RootDir "src\server\bot.js"
$IconPath  = Join-Path $RootDir "assets\corvy.ico"
$PidFile   = Join-Path $RootDir "data\bot.pid"
$TrayPid   = Join-Path $RootDir "data\tray.pid"
$DownDir   = Join-Path $RootDir "files"
$Api       = "http://127.0.0.1:4322"
# Node donde lo haya instalado cada usuario (PATH, nvm, Program Files...).
$NodeExe   = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $NodeExe) { $NodeExe = Join-Path $env:ProgramFiles "nodejs\node.exe" }

if (Test-Path $TrayPid) {
  $oldTray = Get-Content $TrayPid -ErrorAction SilentlyContinue
  if ($oldTray) {
    $existingTray = Get-Process -Id ([int]$oldTray) -ErrorAction SilentlyContinue
    if ($existingTray -and $existingTray.Id -ne $PID) {
      exit
    }
  }
}
$PID | Set-Content $TrayPid -Encoding ASCII

$script:Enabled = $true
$script:BotProc = $null

function Get-RunningBotProcess {
  if (Test-Path $PidFile) {
    $bpid = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($bpid) {
      $p = Get-Process -Id ([int]$bpid) -ErrorAction SilentlyContinue
      if ($p -and $p.ProcessName -match "node") { return $p }
    }
  }
  return $null
}

function Start-CorvyBot {
  $existing = Get-RunningBotProcess
  if ($existing) {
    $script:BotProc = $existing
    return
  }
  # Corvy tarda en escribir bot.pid al arrancar: sin esto el vigilante lo relanza cada 5 s.
  if ($script:BotProc -and -not $script:BotProc.HasExited) { return }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $NodeExe
  $psi.Arguments = "`"$BotScript`""
  $psi.WorkingDirectory = $RootDir
  $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
  $psi.CreateNoWindow = $true
  $psi.UseShellExecute = $false
  $script:BotProc = [System.Diagnostics.Process]::Start($psi)
}

function Stop-CorvyBot {
  $existing = Get-RunningBotProcess
  if ($existing) {
    Stop-Process -Id $existing.Id -Force -ErrorAction SilentlyContinue
  }
  if ($script:BotProc -and -not $script:BotProc.HasExited) {
    Stop-Process -Id $script:BotProc.Id -Force -ErrorAction SilentlyContinue
  }
  $script:BotProc = $null
}

# ---- Tema: mismos colores que el panel (web/src/styles/theme.css) ----
Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class CorvyTheme {
  public static readonly Color Bg      = Color.FromArgb(15, 23, 42);
  public static readonly Color Surface = Color.FromArgb(30, 41, 59);
  public static readonly Color Border  = Color.FromArgb(42, 56, 80);
  public static readonly Color Ink     = Color.FromArgb(241, 245, 249);
  public static readonly Color Sub     = Color.FromArgb(148, 163, 184);
  public static readonly Color Accent  = Color.FromArgb(129, 140, 248);
  public static readonly Color Ok      = Color.FromArgb(74, 222, 128);
  public static readonly Color Off     = Color.FromArgb(100, 116, 139);

  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);

  // Ícono de menú desde la fuente de íconos de Windows (Segoe MDL2 Assets): sin archivos de imagen extra.
  public static Bitmap Glyph(string glyph, Color color) {
    var bmp = new Bitmap(20, 20);
    using (var g = Graphics.FromImage(bmp))
    using (var font = new Font("Segoe MDL2 Assets", 10.5f))
    using (var b = new SolidBrush(color)) {
      g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
      var sz = g.MeasureString(glyph, font);
      g.DrawString(glyph, font, b, (20 - sz.Width) / 2 + 1, (20 - sz.Height) / 2 + 1);
    }
    return bmp;
  }
  public static Bitmap Dot(Color color) {
    var bmp = new Bitmap(20, 20);
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      using (var halo = new SolidBrush(Color.FromArgb(60, color))) g.FillEllipse(halo, 4, 4, 12, 12);
      using (var b = new SolidBrush(color)) g.FillEllipse(b, 7, 7, 6, 6);
    }
    return bmp;
  }
  public static Bitmap Scaled(Image img, int size) {
    var bmp = new Bitmap(size, size);
    using (var g = Graphics.FromImage(bmp)) {
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.DrawImage(img, new Rectangle(0, 0, size, size));
    }
    return bmp;
  }

  // corvy.ico trae sus tamaños en PNG, que GDI+ no dibuja bien con DrawIcon: se lee el PNG de 64 px directo.
  public static Image LoadIcoPng(string path, int want) {
    byte[] d = System.IO.File.ReadAllBytes(path);
    int n = BitConverter.ToUInt16(d, 4), best = -1, bestW = 0;
    for (int i = 0; i < n; i++) {
      int w = d[6 + 16 * i]; if (w == 0) w = 256;
      if (best < 0 || (w >= want && (bestW < want || w < bestW)) || (bestW < want && w > bestW)) { best = i; bestW = w; }
    }
    int size = BitConverter.ToInt32(d, 6 + 16 * best + 8), off = BitConverter.ToInt32(d, 6 + 16 * best + 12);
    return Image.FromStream(new System.IO.MemoryStream(d, off, size));
  }

  // Icono de la bandeja con un punto de estado abajo a la derecha.
  public static Icon WithDot(Image baseImg, Color dot) {
    using (var bmp = new Bitmap(32, 32))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.DrawImage(baseImg, new Rectangle(0, 0, 32, 32));
      using (var ring = new SolidBrush(Bg)) g.FillEllipse(ring, 17, 17, 15, 15);
      using (var b = new SolidBrush(dot)) g.FillEllipse(b, 19, 19, 11, 11);
      IntPtr h = bmp.GetHicon();
      Icon ic = (Icon)Icon.FromHandle(h).Clone();
      DestroyIcon(h);
      return ic;
    }
  }
}

public class CorvyColors : ProfessionalColorTable {
  public override Color ToolStripDropDownBackground { get { return CorvyTheme.Bg; } }
  public override Color ImageMarginGradientBegin { get { return CorvyTheme.Bg; } }
  public override Color ImageMarginGradientMiddle { get { return CorvyTheme.Bg; } }
  public override Color ImageMarginGradientEnd { get { return CorvyTheme.Bg; } }
  public override Color MenuBorder { get { return CorvyTheme.Border; } }
  public override Color MenuItemBorder { get { return CorvyTheme.Surface; } }
  public override Color MenuItemSelected { get { return CorvyTheme.Surface; } }
  public override Color MenuItemSelectedGradientBegin { get { return CorvyTheme.Surface; } }
  public override Color MenuItemSelectedGradientEnd { get { return CorvyTheme.Surface; } }
  public override Color SeparatorDark { get { return CorvyTheme.Border; } }
  public override Color SeparatorLight { get { return CorvyTheme.Bg; } }
}

public class CorvyRenderer : ToolStripProfessionalRenderer {
  public CorvyRenderer() : base(new CorvyColors()) { RoundedEdges = false; }
  protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
    string tag = e.Item.Tag as string;
    e.TextColor = tag == "sub" ? CorvyTheme.Sub : CorvyTheme.Ink;
    base.OnRenderItemText(e);
  }
  // Resaltado redondeado con franja índigo y separadores con margen (estilo del rediseño del panel).
  protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
    if (e.Item.Tag != null || !e.Item.Selected || !e.Item.Enabled) return; // la cabecera no se resalta
    var g = e.Graphics;
    g.SmoothingMode = SmoothingMode.AntiAlias;
    var r = new Rectangle(6, 1, e.Item.Width - 12, e.Item.Height - 2);
    using (var path = Rounded(r, 6))
    using (var b = new SolidBrush(CorvyTheme.Surface)) g.FillPath(b, path);
    using (var a = new SolidBrush(CorvyTheme.Accent)) g.FillRectangle(a, 8, r.Top + 6, 3, r.Height - 12);
  }
  protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
    int y = e.Item.Height / 2;
    using (var p = new Pen(CorvyTheme.Border)) e.Graphics.DrawLine(p, 14, y, e.Item.Width - 14, y);
  }
  protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
    var r = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
    using (var p = new Pen(CorvyTheme.Border)) e.Graphics.DrawRectangle(p, r);
  }
  static GraphicsPath Rounded(Rectangle r, int rad) {
    var p = new GraphicsPath();
    int d = rad * 2;
    p.AddArc(r.X, r.Y, d, d, 180, 90);
    p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
    p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    p.CloseFigure();
    return p;
  }
}

public class CorvyHotkeyHost : Form {
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  public event Action Pressed;
  public CorvyHotkeyHost() {
    this.ShowInTaskbar = false;
    this.WindowState = FormWindowState.Minimized;
    this.CreateHandle();
    RegisterHotKey(this.Handle, 9001, 0x0002 | 0x0001, 0x4B); // Ctrl+Alt+K
  }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0312 && m.WParam.ToInt32() == 9001 && Pressed != null) Pressed();
    base.WndProc(ref m);
  }
  public void Cleanup() { try { UnregisterHotKey(this.Handle, 9001); } catch {} }
}
"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing

$baseIcon = if (Test-Path $IconPath) { New-Object System.Drawing.Icon($IconPath) } else { [System.Drawing.SystemIcons]::Application }
$baseImg = if (Test-Path $IconPath) { [CorvyTheme]::LoadIcoPng($IconPath, 64) } else { $baseIcon.ToBitmap() }
$Icons = @{
  idle   = [CorvyTheme]::WithDot($baseImg, [CorvyTheme]::Ok)
  busy   = [CorvyTheme]::WithDot($baseImg, [CorvyTheme]::Accent)
  paused = [CorvyTheme]::WithDot($baseImg, [CorvyTheme]::Off)
}

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = $Icons.idle
$notifyIcon.Text = "Corvy"
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$menu.Renderer = New-Object CorvyRenderer
$menu.ShowImageMargin = $true
$menu.ImageScalingSize = New-Object System.Drawing.Size(20, 20)
$menu.Font = New-Object System.Drawing.Font("Segoe UI", 10)
$menu.Padding = New-Object System.Windows.Forms.Padding(4, 8, 4, 8)
$menu.MinimumSize = New-Object System.Drawing.Size(250, 0)

# Íconos de Segoe MDL2 Assets (códigos de la fuente de íconos de Windows).
$G = @{ panel = [string][char]0xE8A7; quick = [string][char]0xE765; folder = [string][char]0xE8B7; forge = [string][char]0xE790; pause = [string][char]0xE769; play = [string][char]0xE768; restart = [string][char]0xE72C; exit = [string][char]0xE7E8 }
function New-MenuItem([string]$text, [string]$keys = "", [string]$glyph = "") {
  $it = New-Object System.Windows.Forms.ToolStripMenuItem($text)
  if ($keys) { $it.ShortcutKeyDisplayString = $keys }
  if ($glyph) { $it.Image = [CorvyTheme]::Glyph($glyph, [CorvyTheme]::Sub) }
  $it.Padding = New-Object System.Windows.Forms.Padding(8, 6, 8, 6)
  [void]$menu.Items.Add($it)
  return $it
}

# Cabecera: logo, nombre y estado en vivo con su punto de color (no hacen nada al pulsarlas).
$itemHead = New-MenuItem "corvy"
$itemHead.Tag = "head"
$itemHead.Image = [CorvyTheme]::Scaled($baseImg, 20)
$itemHead.Font = New-Object System.Drawing.Font("Segoe UI", 12, [System.Drawing.FontStyle]::Bold)
$itemState = New-MenuItem "Iniciando..."
$itemState.Tag = "sub"
$itemState.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$StateDots = @{ idle = [CorvyTheme]::Dot([CorvyTheme]::Ok); busy = [CorvyTheme]::Dot([CorvyTheme]::Accent); paused = [CorvyTheme]::Dot([CorvyTheme]::Off) }
$itemState.Image = $StateDots.paused
$menu.Items.Add("-") | Out-Null
$itemPanel   = New-MenuItem "Abrir corvyOS"
$itemPanel.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 10)
$itemPanel.Image = [CorvyTheme]::Glyph($G.panel, [CorvyTheme]::Accent)
$itemQuick   = New-MenuItem "Comando rápido" "Ctrl+Alt+K" $G.quick
$itemFolder  = New-MenuItem "Carpeta de archivos" "" $G.folder
# Forge Studio (antes Forja Studio) es una skill local opcional: el acceso solo aparece si está instalada.
$ForjaStudio = Join-Path $RootDir "workspace\.agents\skills\forja\scripts\studio-server.js"
$itemForja = $null
if (Test-Path $ForjaStudio) { $itemForja = New-MenuItem "Forge Studio" "" $G.forge }
$menu.Items.Add("-") | Out-Null
$itemToggle  = New-MenuItem "Pausar Corvy" "" $G.pause
$itemRestart = New-MenuItem "Reiniciar Corvy" "" $G.restart
$menu.Items.Add("-") | Out-Null
$itemExit    = New-MenuItem "Salir" "" $G.exit

$script:QuickForm = $null
function Show-QuickCommandBox {
  if ($script:QuickForm -and -not $script:QuickForm.IsDisposed) {
    $script:QuickForm.Show()
    $script:QuickForm.Activate()
    $script:QuickInput.Focus()
    return
  }
  $bg = [CorvyTheme]::Bg
  $sf = [CorvyTheme]::Surface
  $acc = [CorvyTheme]::Accent
  $fg = [CorvyTheme]::Ink

  $f = New-Object System.Windows.Forms.Form
  $f.Text = "Corvy · Comando rápido"
  $f.Icon = $baseIcon
  $f.ClientSize = New-Object System.Drawing.Size(520, 190)
  $f.StartPosition = "CenterScreen"
  $f.FormBorderStyle = "FixedDialog"
  $f.MaximizeBox = $false; $f.MinimizeBox = $false
  $f.TopMost = $true
  $f.BackColor = $bg; $f.ForeColor = $fg
  $f.KeyPreview = $true

  $inp = New-Object System.Windows.Forms.TextBox
  $inp.Location = New-Object System.Drawing.Point(16, 16)
  $inp.Size = New-Object System.Drawing.Size(398, 30)
  $inp.Font = New-Object System.Drawing.Font("Segoe UI", 11)
  $inp.BackColor = $sf; $inp.ForeColor = $fg
  $inp.BorderStyle = "FixedSingle"

  $btn = New-Object System.Windows.Forms.Button
  $btn.Text = "Enviar"
  $btn.Location = New-Object System.Drawing.Point(422, 15)
  $btn.Size = New-Object System.Drawing.Size(82, 30)
  $btn.FlatStyle = "Flat"
  $btn.FlatAppearance.BorderSize = 0
  $btn.BackColor = $acc; $btn.ForeColor = $bg
  $btn.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
  $btn.Cursor = [System.Windows.Forms.Cursors]::Hand

  $out = New-Object System.Windows.Forms.TextBox
  $out.Location = New-Object System.Drawing.Point(16, 58)
  $out.Size = New-Object System.Drawing.Size(488, 116)
  $out.Multiline = $true; $out.ReadOnly = $true; $out.ScrollBars = "Vertical"
  $out.BackColor = $bg; $out.ForeColor = [CorvyTheme]::Sub
  $out.BorderStyle = "None"
  $out.Font = New-Object System.Drawing.Font("Segoe UI", 10)
  $out.Text = "Escribe una orden. Enter envía, Esc oculta."

  $pollTimer = New-Object System.Windows.Forms.Timer
  $pollTimer.Interval = 450
  $script:QuickJobId = $null
  $pollTimer.Add_Tick({
    if (-not $script:QuickJobId) { $pollTimer.Stop(); return }
    try {
      $j = Invoke-RestMethod -Uri "$Api/api/chat/job?id=$($script:QuickJobId)" -TimeoutSec 3
      if ($j.status -eq "done") {
        $pollTimer.Stop()
        $script:QuickJobId = $null
        $out.ForeColor = $fg
        $out.Text = [string]$j.message
        $btn.Enabled = $true
      } elseif ($j.partial) {
        $out.ForeColor = $fg
        $out.Text = [string]$j.partial
      } elseif ($j.step) {
        $out.Text = "Trabajando: $($j.step)..."
      }
    } catch {
      $pollTimer.Stop()
      $btn.Enabled = $true
    }
  })

  $sendAction = {
    $q = $inp.Text.Trim()
    if (-not $q) { return }
    $btn.Enabled = $false
    $out.ForeColor = [CorvyTheme]::Sub
    $out.Text = "Enviando a Corvy..."
    try {
      $payload = (@{ value = $q } | ConvertTo-Json -Compress)
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
      $r = Invoke-RestMethod -Uri "$Api/api/chat/send" -Method Post -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 5
      $inp.Text = ""
      $script:QuickJobId = $r.jobId
      $pollTimer.Start()
    } catch {
      $out.Text = "Corvy no responde. Revisa que esté activo (icono de la bandeja)."
      $btn.Enabled = $true
    }
  }

  $btn.Add_Click($sendAction)
  $inp.Add_KeyDown({
    if ($_.KeyCode -eq "Enter") { $_.SuppressKeyPress = $true; & $sendAction }
  })
  $f.Add_KeyDown({
    if ($_.KeyCode -eq "Escape") { $f.Hide() }
  })
  $f.Add_FormClosing({
    $_.Cancel = $true
    $f.Hide()
  })

  $f.Controls.AddRange(@($inp, $btn, $out))
  $script:QuickForm = $f
  $script:QuickInput = $inp
  $f.Show()
  $f.Activate()
  $inp.Focus()
}

$itemQuick.Add_Click({ Show-QuickCommandBox })
$hotkeyHost = New-Object CorvyHotkeyHost
$hotkeyHost.add_Pressed({ Show-QuickCommandBox })

function Limit-Text([string]$s, [int]$max) {
  if ($s.Length -gt $max) { return $s.Substring(0, $max - 3) + "..." }
  return $s
}

# Estado en vivo: punto del icono, tooltip y cabecera del menú.
function Update-TrayUI {
  $state = "idle"; $line = "Activo, sin tareas"
  if (-not $script:Enabled) {
    $state = "paused"; $line = "En pausa"
  } elseif (-not (Get-RunningBotProcess)) {
    $state = "paused"; $line = "Iniciando..."
  } else {
    try {
      $j = Invoke-RestMethod -Uri "$Api/api/chat/jobs" -TimeoutSec 2
      $run = @($j.jobs | Where-Object { $_.status -eq "running" })
      if ($run.Count) {
        $state = "busy"
        $what = if ($run[0].step) { [string]$run[0].step } elseif ($run[0].chatTitle) { [string]$run[0].chatTitle } else { "una tarea" }
        $line = "Trabajando: $what"
        if ($j.queued -gt 0) { $line += " (+$($j.queued) en cola)" }
      }
    } catch { $line = "Activo, el panel no responde" }
  }
  $notifyIcon.Icon = $Icons[$state]
  $notifyIcon.Text = Limit-Text "Corvy · $line" 63  # límite de Windows para el tooltip
  $itemState.Text = Limit-Text $line 48
  $itemState.Image = $StateDots[$state]
  $itemToggle.Text = if ($script:Enabled) { "Pausar Corvy" } else { "Reanudar Corvy" }
  $toggleGlyph = if ($script:Enabled) { $G.pause } else { $G.play }
  $itemToggle.Image = [CorvyTheme]::Glyph($toggleGlyph, [CorvyTheme]::Sub)
}

$itemToggle.Add_Click({
  $script:Enabled = -not $script:Enabled
  if ($script:Enabled) {
    Start-CorvyBot
    $notifyIcon.ShowBalloonTip(2000, "Corvy reanudado", "Corvy vuelve a trabajar en segundo plano.", [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    Stop-CorvyBot
    $notifyIcon.ShowBalloonTip(2000, "Corvy en pausa", "Proceso detenido para ahorrar recursos.", [System.Windows.Forms.ToolTipIcon]::Info)
  }
  Update-TrayUI
})

$itemRestart.Add_Click({
  $script:Enabled = $true
  Stop-CorvyBot
  Start-Sleep -Milliseconds 400
  Start-CorvyBot
  Update-TrayUI
  $notifyIcon.ShowBalloonTip(2000, "Corvy reiniciado", "Listo, Corvy arrancó de nuevo.", [System.Windows.Forms.ToolTipIcon]::Info)
})

$openPanel = {
  # Ventana tipo app (sin barra del navegador); si no hay Chrome se abre en el navegador por defecto.
  try { Start-Process "chrome.exe" -ArgumentList "--app=$Api" -ErrorAction Stop }
  catch { Start-Process $Api }
}
$itemPanel.Add_Click($openPanel)

$itemFolder.Add_Click({
  Start-Process "explorer.exe" -ArgumentList "`"$DownDir`""
})

if ($itemForja) {
  $itemForja.Add_Click({ Start-Process "http://localhost:4321" })
}

$itemExit.Add_Click({
  $script:Enabled = $false
  if ($hotkeyHost) { $hotkeyHost.Cleanup(); $hotkeyHost.Dispose() }
  Stop-CorvyBot
  $notifyIcon.Visible = $false
  $notifyIcon.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

# Clic izquierdo abre corvyOS; clic derecho, el menú. (Antes el doble clic pausaba a Corvy sin querer.)
$notifyIcon.Add_MouseClick({
  if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) { & $openPanel }
})
$menu.Add_Opening({ Update-TrayUI })

$notifyIcon.ContextMenuStrip = $menu

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({
  if ($script:Enabled) {
    $p = Get-RunningBotProcess
    if (-not $p) {
      Start-CorvyBot
    }
  }
  Update-TrayUI
})
$timer.Start()

Start-CorvyBot
Update-TrayUI
[System.Windows.Forms.Application]::Run()
