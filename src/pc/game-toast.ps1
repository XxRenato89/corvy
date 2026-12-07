param(
  [string]$Title = "1 mensaje nuevo",
  [string]$Subtitle = "WhatsApp",
  [string]$Corner = "bottom-right",
  [string]$IconPath = "",
  [int]$DurationMs = 3600
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class CorvyToastForm : Form {
  private const int WS_EX_NOACTIVATE = 0x08000000;
  private const int WS_EX_TOPMOST    = 0x00000008;
  private const int WS_EX_TOOLWINDOW = 0x00000080;
  private const int WS_EX_TRANSPARENT = 0x00000020;

  protected override bool ShowWithoutActivation { get { return true; } }

  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT;
      return cp;
    }
  }
}
"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing

$W = 248
$H = 62
$Margin = 20

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
switch ($Corner) {
  "top-right"    { $X = $screen.Right - $W - $Margin;  $Y = $screen.Top + $Margin }
  "bottom-left"  { $X = $screen.Left + $Margin;        $Y = $screen.Bottom - $H - $Margin }
  "top-left"     { $X = $screen.Left + $Margin;        $Y = $screen.Top + $Margin }
  default        { $X = $screen.Right - $W - $Margin;  $Y = $screen.Bottom - $H - $Margin }
}

$form = New-Object CorvyToastForm
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size($W, $H)
$form.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.Opacity = 0.0

$iconImg = $null
if ($IconPath -and (Test-Path $IconPath)) {
  try {
    if ($IconPath -match '\.ico$') {
      $ico = New-Object System.Drawing.Icon($IconPath, 32, 32)
      $iconImg = $ico.ToBitmap()
    } else {
      $iconImg = [System.Drawing.Image]::FromFile($IconPath)
    }
  } catch {}
}

$form.Add_Paint({
  param($sender, $e)
  $g = $e.Graphics
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

  $rect = New-Object System.Drawing.Rectangle(0, 0, ($W - 1), ($H - 1))
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(42, 56, 80), 1)
  $g.DrawRectangle($pen, $rect)
  $pen.Dispose()

  if ($iconImg) {
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($iconImg, 14, 15, 32, 32)
  } else {
    $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(129, 140, 248))
    $g.FillEllipse($accentBrush, 16, 17, 28, 28)
    $accentBrush.Dispose()
  }

  $titleFont = New-Object System.Drawing.Font("Segoe UI Semibold", 10.5)
  $subFont   = New-Object System.Drawing.Font("Segoe UI", 8.5)
  $inkBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(241, 245, 249))
  $subBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(148, 163, 184))

  $g.DrawString($Title, $titleFont, $inkBrush, 56, 12)
  if ($Subtitle) {
    $g.DrawString($Subtitle, $subFont, $subBrush, 56, 33)
  }

  $titleFont.Dispose(); $subFont.Dispose(); $inkBrush.Dispose(); $subBrush.Dispose()
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 25
$script:elapsed = 0
$fadeInMs = 180
$fadeOutMs = 260
$totalMs = $fadeInMs + $DurationMs + $fadeOutMs

$timer.Add_Tick({
  $script:elapsed += 25
  if ($script:elapsed -lt $fadeInMs) {
    $form.Opacity = [Math]::Min(0.94, ($script:elapsed / $fadeInMs) * 0.94)
  } elseif ($script:elapsed -lt ($fadeInMs + $DurationMs)) {
    $form.Opacity = 0.94
  } elseif ($script:elapsed -lt $totalMs) {
    $rem = $totalMs - $script:elapsed
    $form.Opacity = [Math]::Max(0.0, ($rem / $fadeOutMs) * 0.94)
  } else {
    $timer.Stop()
    $form.Close()
  }
})

$form.Add_Shown({ $timer.Start() })
[System.Windows.Forms.Application]::Run($form)
if ($iconImg) { $iconImg.Dispose() }
