Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RootDir   = Split-Path -Parent $ScriptDir
$BotScript = Join-Path $RootDir "src\server\bot.js"
$IconPath  = Join-Path $RootDir "assets\corvy.ico"
$PidFile   = Join-Path $RootDir "data\bot.pid"
$TrayPid   = Join-Path $RootDir "data\tray.pid"
$DownDir   = Join-Path $RootDir "files"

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
  $psi.FileName = "C:\Program Files\nodejs\node.exe"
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

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
if (Test-Path $IconPath) {
  $notifyIcon.Icon = New-Object System.Drawing.Icon($IconPath)
} else {
  $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}
$notifyIcon.Text = "corvyOS - Activo"
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$itemToggle = $menu.Items.Add("corvyOS Activo (Clic para pausar)")
$menu.Items.Add("-") | Out-Null
$itemQuick   = $menu.Items.Add("Comando rapido (Ctrl+Alt+K)")
$itemPanel   = $menu.Items.Add("Abrir corvyOS")
$itemRestart = $menu.Items.Add("Reiniciar Corvy")
$itemFolder  = $menu.Items.Add("Abrir Carpeta Corvy")
$itemForja   = $menu.Items.Add("Abrir Forja Studio")
$menu.Items.Add("-") | Out-Null
$itemExit    = $menu.Items.Add("Cerrar Corvy")

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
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
"@ -ReferencedAssemblies System.Windows.Forms

$script:QuickForm = $null
function Show-QuickCommandBox {
  if ($script:QuickForm -and -not $script:QuickForm.IsDisposed) {
    $script:QuickForm.Show()
    $script:QuickForm.Activate()
    $script:QuickInput.Focus()
    return
  }
  $bg = [System.Drawing.Color]::FromArgb(8, 18, 22)
  $sf = [System.Drawing.Color]::FromArgb(18, 41, 48)
  $acc = [System.Drawing.Color]::FromArgb(249, 212, 186)
  $fg = [System.Drawing.Color]::FromArgb(244, 239, 230)

  $f = New-Object System.Windows.Forms.Form
  $f.Text = "Corvy · Comando rapido"
  $f.Size = New-Object System.Drawing.Size(520, 210)
  $f.StartPosition = "CenterScreen"
  $f.FormBorderStyle = "FixedDialog"
  $f.MaximizeBox = $false; $f.MinimizeBox = $false
  $f.TopMost = $true
  $f.BackColor = $bg; $f.ForeColor = $fg
  $f.KeyPreview = $true

  $inp = New-Object System.Windows.Forms.TextBox
  $inp.Location = New-Object System.Drawing.Point(14, 14)
  $inp.Size = New-Object System.Drawing.Size(392, 28)
  $inp.Font = New-Object System.Drawing.Font("Segoe UI", 10.5)
  $inp.BackColor = $sf; $inp.ForeColor = $fg
  $inp.BorderStyle = "FixedSingle"

  $btn = New-Object System.Windows.Forms.Button
  $btn.Text = "Enviar"
  $btn.Location = New-Object System.Drawing.Point(414, 13)
  $btn.Size = New-Object System.Drawing.Size(78, 28)
  $btn.FlatStyle = "Flat"
  $btn.BackColor = $acc; $btn.ForeColor = $bg
  $btn.Font = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)

  $out = New-Object System.Windows.Forms.TextBox
  $out.Location = New-Object System.Drawing.Point(14, 52)
  $out.Size = New-Object System.Drawing.Size(478, 108)
  $out.Multiline = $true; $out.ReadOnly = $true; $out.ScrollBars = "Vertical"
  $out.BackColor = $sf; $out.ForeColor = $fg
  $out.BorderStyle = "FixedSingle"
  $out.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)
  $out.Text = "Escribe una orden (Enter para enviar, Esc para ocultar)..."

  $pollTimer = New-Object System.Windows.Forms.Timer
  $pollTimer.Interval = 450
  $script:QuickJobId = $null
  $pollTimer.Add_Tick({
    if (-not $script:QuickJobId) { $pollTimer.Stop(); return }
    try {
      $j = Invoke-RestMethod -Uri "http://127.0.0.1:4322/api/chat/job?id=$($script:QuickJobId)" -TimeoutSec 3
      if ($j.status -eq "done") {
        $pollTimer.Stop()
        $script:QuickJobId = $null
        $out.Text = [string]$j.message
        $btn.Enabled = $true
      } elseif ($j.partial) {
        $out.Text = [string]$j.partial
      } elseif ($j.step) {
        $out.Text = "Ejecutando: $($j.step)..."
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
    $out.Text = "Enviando a Corvy..."
    try {
      $payload = (@{ value = $q } | ConvertTo-Json -Compress)
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:4322/api/chat/send" -Method Post -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 5
      $inp.Text = ""
      $script:QuickJobId = $r.jobId
      $pollTimer.Start()
    } catch {
      $out.Text = "Corvy no responde en :4322. Activa el bot primero."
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

function Update-TrayUI {
  if ($script:Enabled) {
    $itemToggle.Text = "Corvy Activo (Clic para pausar)"
    $notifyIcon.Text = "Corvy - Activo"
  } else {
    $itemToggle.Text = "Corvy Pausado (Clic para activar)"
    $notifyIcon.Text = "Corvy - Pausado"
  }
}

$itemToggle.Add_Click({
  $script:Enabled = -not $script:Enabled
  if ($script:Enabled) {
    Start-CorvyBot
    $notifyIcon.ShowBalloonTip(2000, "Corvy Activado", "Corvy esta escuchando en segundo plano.", [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    Stop-CorvyBot
    $notifyIcon.ShowBalloonTip(2000, "Corvy Pausado", "Proceso detenido para ahorrar recursos.", [System.Windows.Forms.ToolTipIcon]::Warning)
  }
  Update-TrayUI
})

$itemRestart.Add_Click({
  $script:Enabled = $true
  Stop-CorvyBot
  Start-Sleep -Milliseconds 400
  Start-CorvyBot
  Update-TrayUI
  $notifyIcon.ShowBalloonTip(2000, "Corvy Reiniciado", "Demonio reiniciado correctamente.", [System.Windows.Forms.ToolTipIcon]::Info)
})

$itemPanel.Add_Click({
  # Ventana tipo app (sin barra del navegador); si no hay Chrome se abre en el navegador por defecto.
  try { Start-Process "chrome.exe" -ArgumentList "--app=http://127.0.0.1:4322" -ErrorAction Stop }
  catch { Start-Process "http://127.0.0.1:4322" }
})

$itemFolder.Add_Click({
  Start-Process "explorer.exe" -ArgumentList "`"$DownDir`""
})

$itemForja.Add_Click({
  Start-Process "http://localhost:4321"
})

$itemExit.Add_Click({
  $script:Enabled = $false
  if ($hotkeyHost) { $hotkeyHost.Cleanup(); $hotkeyHost.Dispose() }
  Stop-CorvyBot
  $notifyIcon.Visible = $false
  $notifyIcon.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

$notifyIcon.Add_DoubleClick({
  $itemToggle.PerformClick()
})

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
})
$timer.Start()

Start-CorvyBot
Update-TrayUI
[System.Windows.Forms.Application]::Run()
