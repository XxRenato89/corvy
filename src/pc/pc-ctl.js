#!/usr/bin/env node
/**
 * Corvy — Controlador nativo de escritorio Windows (equivalente a browser-ctl.js para apps de PC, 0 tokens).
 *
 *   node src/pc/pc-ctl.js windows
 *   node src/pc/pc-ctl.js focus <pid|nombre>
 *   node src/pc/pc-ctl.js move <pid|nombre> <monitor1|monitor2|left|right|max|min|center|x,y,w,h>
 *   node src/pc/pc-ctl.js snapshot [pid|nombre]          (UI Automation: botones/inputs con refs u1, u2…)
 *   node src/pc/pc-ctl.js click <uN|x,y> [--right|--double]
 *   node src/pc/pc-ctl.js drag <x1,y1> <x2,y2>
 *   node src/pc/pc-ctl.js type "<texto>" [--enter]
 *   node src/pc/pc-ctl.js hotkey <ctrl+s|alt+tab|win+d|...>
 *   node src/pc/pc-ctl.js scroll <up|down> [pasos]
 *   node src/pc/pc-ctl.js selftest
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const REFS_FILE = path.join(ROOT, 'data', 'pc-ui-refs.json');

function runPs(script, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 6 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}

const psQuote = (s) => `'${String(s || '').replace(/'/g, "''")}'`;

function parseCoords(raw) {
  const m = String(raw || '').trim().match(/^(-?\d+)\s*[,x]\s*(-?\d+)$/i);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

const VK_MAP = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B, meta: 0x5B,
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20,
  backspace: 0x08, delete: 0x2E, del: 0x2E, home: 0x24, end: 0x23,
  pgup: 0x21, pgdn: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B
};

function parseHotkey(combo) {
  const parts = String(combo || '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Atajo vacío. Ej: ctrl+s, alt+tab, win+d');
  return parts.map((p) => {
    if (VK_MAP[p]) return VK_MAP[p];
    if (/^[a-z0-9]$/.test(p)) return p.toUpperCase().charCodeAt(0);
    throw new Error(`Tecla desconocida en atajo: "${p}"`);
  });
}

async function listWindows() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class CorvyWin {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
}
"@
$screens = [System.Windows.Forms.Screen]::AllScreens
$list = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.ProcessName -notmatch '^(shellexperiencehost|searchhost|lockapp|dwm|textinputhost)$' } | ForEach-Object {
  $r = New-Object RECT
  [void][CorvyWin]::GetWindowRect($_.MainWindowHandle, [ref]$r)
  $cx = [int](($r.Left + $r.Right) / 2)
  $cy = [int](($r.Top + $r.Bottom) / 2)
  $mon = 1
  for ($i = 0; $i -lt $screens.Length; $i++) {
    if ($screens[$i].Bounds.Contains($cx, $cy)) { $mon = $i + 1; break }
  }
  [pscustomobject]@{
    pid = $_.Id
    process = $_.ProcessName
    title = $_.MainWindowTitle
    monitor = $mon
    x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top)
  }
}
$list | ConvertTo-Json -Compress
`;
  const out = await runPs(script);
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function resolveTargetPid(target) {
  if (!target) return null;
  if (/^\d+$/.test(String(target))) return Number(target);
  const wins = await listWindows();
  const q = String(target).toLowerCase();
  const hit = wins.find((w) => w.process.toLowerCase() === q)
    || wins.find((w) => w.title.toLowerCase().includes(q) || w.process.toLowerCase().includes(q));
  if (!hit) throw new Error(`No encontré una ventana abierta que coincida con "${target}".`);
  return hit.pid;
}

async function focusWindow(target) {
  const pid = await resolveTargetPid(target);
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
}
"@
$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { Write-Output "NOT_FOUND"; exit 0 }
[CorvyFocus]::keybd_event(0x12, 0, 0, 0); [CorvyFocus]::keybd_event(0x12, 0, 2, 0)
[void][CorvyFocus]::ShowWindowAsync($p.MainWindowHandle, 9)
[void][CorvyFocus]::SetForegroundWindow($p.MainWindowHandle)
Write-Output "OK"
`;
  const out = await runPs(script, 8000);
  if (!out.includes('OK')) throw new Error(`No pude enfocar la ventana PID ${pid}.`);
  return { ok: true, pid };
}

async function moveWindow(target, mode) {
  const pid = await resolveTargetPid(target);
  const m = String(mode || '').trim().toLowerCase();
  const custom = m.match(/^(-?\d+),(-?\d+),(\d+),(\d+)$/);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyMove {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { Write-Output "NOT_FOUND"; exit 0 }
$h = $p.MainWindowHandle
$screens = [System.Windows.Forms.Screen]::AllScreens
$prim = [System.Windows.Forms.Screen]::PrimaryScreen
$sec = if ($screens.Length -gt 1) { ($screens | Where-Object { -not $_.Primary } | Select-Object -First 1) } else { $prim }
$mode = ${psQuote(m)}
if ($mode -eq 'min') { [void][CorvyMove]::ShowWindowAsync($h, 6); Write-Output "OK"; exit 0 }
if ($mode -eq 'max') { [void][CorvyMove]::ShowWindowAsync($h, 3); Write-Output "OK"; exit 0 }
[void][CorvyMove]::ShowWindowAsync($h, 9)
${custom
  ? `[void][CorvyMove]::MoveWindow($h, ${custom[1]}, ${custom[2]}, ${custom[3]}, ${custom[4]}, $true)`
  : `
$wa = if ($mode -eq 'monitor2' -or $mode -eq 'm2') { $sec.WorkingArea } else { $prim.WorkingArea }
if ($mode -eq 'left') {
  [void][CorvyMove]::MoveWindow($h, $wa.X, $wa.Y, [int]($wa.Width / 2), $wa.Height, $true)
} elseif ($mode -eq 'right') {
  [void][CorvyMove]::MoveWindow($h, $wa.X + [int]($wa.Width / 2), $wa.Y, [int]($wa.Width / 2), $wa.Height, $true)
} elseif ($mode -eq 'center') {
  $w = [int]($wa.Width * 0.72); $hh = [int]($wa.Height * 0.8)
  [void][CorvyMove]::MoveWindow($h, $wa.X + [int](($wa.Width - $w) / 2), $wa.Y + [int](($wa.Height - $hh) / 2), $w, $hh, $true)
} else {
  $w = [int]($wa.Width * 0.85); $hh = [int]($wa.Height * 0.85)
  [void][CorvyMove]::MoveWindow($h, $wa.X + [int](($wa.Width - $w) / 2), $wa.Y + [int](($wa.Height - $hh) / 2), $w, $hh, $true)
}
`}
[void][CorvyMove]::SetForegroundWindow($h)
Write-Output "OK"
`;
  const out = await runPs(script, 10000);
  if (!out.includes('OK')) throw new Error(`No pude mover la ventana PID ${pid}.`);
  return { ok: true, pid, mode: m };
}

/**
 * Snapshot de controles accesibles (UI Automation) de la ventana activa o del PID indicado.
 * Guarda refs u1, u2... en data/pc-ui-refs.json para hacer clic sin adivinar coordenadas.
 */
async function snapshotUi(target) {
  const pid = target ? await resolveTargetPid(target) : null;
  const script = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$root = $null
${pid
  ? `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle) }`
  : `$fg = [CorvyFg]::GetForegroundWindow(); if ($fg -ne [IntPtr]::Zero) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg) }`
}
if (-not $root) { Write-Output '{"error":"Sin ventana accesible"}'; exit 0 }
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$wanted = @('Button','Edit','TabItem','MenuItem','ListItem','CheckBox','RadioButton','ComboBox','Hyperlink')
$items = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt $all.Count -and $items.Count -lt 70; $i++) {
  $el = $all.Item($i)
  $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.',''
  if ($wanted -notcontains $ct) { continue }
  $name = ($el.Current.Name -replace '\\s+',' ').Trim()
  if (-not $name -and $ct -ne 'Edit') { continue }
  $r = $el.Current.BoundingRectangle
  if ($r.IsEmpty -or $r.Width -lt 4 -or $r.Height -lt 4) { continue }
  [void]$items.Add([pscustomobject]@{
    ref = 'u' + ($items.Count + 1)
    type = $ct
    name = $name.Substring(0, [Math]::Min(80, $name.Length))
    x = [int]($r.Left + $r.Width / 2)
    y = [int]($r.Top + $r.Height / 2)
    w = [int]$r.Width
    h = [int]$r.Height
  })
}
[pscustomobject]@{ window = $root.Current.Name; items = $items } | ConvertTo-Json -Depth 4 -Compress
`;
  const out = await runPs(script, 15000);
  const data = JSON.parse(out || '{"error":"Sin respuesta"}');
  if (data.error) throw new Error(data.error);
  const items = Array.isArray(data.items) ? data.items : [];
  fs.mkdirSync(path.dirname(REFS_FILE), { recursive: true });
  fs.writeFileSync(REFS_FILE, JSON.stringify({ window: data.window, at: new Date().toISOString(), items }, null, 2));
  return { window: data.window, items };
}

async function clickAt(target, { right = false, doubleClick = false } = {}) {
  let coords = parseCoords(target);
  let label = '';
  if (!coords && /^u\d+$/i.test(String(target || ''))) {
    const saved = JSON.parse(fs.readFileSync(REFS_FILE, 'utf8'));
    const hit = (saved.items || []).find((i) => i.ref.toLowerCase() === String(target).toLowerCase());
    if (!hit) throw new Error(`Ref ${target} no encontrada. Ejecuta primero: pc-ctl.js snapshot`);
    coords = { x: hit.x, y: hit.y };
    label = `${hit.type} "${hit.name}"`;
  }
  if (!coords) throw new Error('Indica una ref (u1) o coordenadas x,y');

  const down = right ? '0x0008' : '0x0002';
  const up = right ? '0x0010' : '0x0004';
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
[void][CorvyMouse]::SetCursorPos(${coords.x}, ${coords.y})
Start-Sleep -Milliseconds 35
[CorvyMouse]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)
[CorvyMouse]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)
${doubleClick ? `Start-Sleep -Milliseconds 60; [CorvyMouse]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); [CorvyMouse]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)` : ''}
Write-Output "OK"
`;
  await runPs(script, 8000);
  return { ok: true, x: coords.x, y: coords.y, label, right, doubleClick };
}

async function dragFromTo(fromStr, toStr) {
  const a = parseCoords(fromStr);
  const b = parseCoords(toStr);
  if (!a || !b) throw new Error('Uso: drag x1,y1 x2,y2');
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyDrag {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
[void][CorvyDrag]::SetCursorPos(${a.x}, ${a.y})
Start-Sleep -Milliseconds 40
[CorvyDrag]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
$steps = 12
for ($i = 1; $i -le $steps; $i++) {
  $nx = [int](${a.x} + (${b.x} - ${a.x}) * $i / $steps)
  $ny = [int](${a.y} + (${b.y} - ${a.y}) * $i / $steps)
  [void][CorvyDrag]::SetCursorPos($nx, $ny)
  Start-Sleep -Milliseconds 18
}
[CorvyDrag]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Write-Output "OK"
`;
  await runPs(script, 8000);
  return { ok: true, from: a, to: b };
}

async function typeText(text, { pressEnter = false } = {}) {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$prev = Get-Clipboard -Raw -ErrorAction SilentlyContinue
Set-Clipboard -Value ${psQuote(text)}
Start-Sleep -Milliseconds 40
[System.Windows.Forms.SendKeys]::SendWait('^v')
${pressEnter ? `Start-Sleep -Milliseconds 60; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')` : ''}
Start-Sleep -Milliseconds 60
if ($null -ne $prev) { Set-Clipboard -Value $prev }
Write-Output "OK"
`;
  await runPs(script, 8000);
  return { ok: true, chars: String(text || '').length, pressEnter };
}

async function sendHotkey(combo) {
  const vks = parseHotkey(combo);
  const downs = vks.map((vk) => `[CorvyKey]::keybd_event(${vk}, 0, 0, 0)`).join('\n');
  const ups = [...vks].reverse().map((vk) => `[CorvyKey]::keybd_event(${vk}, 0, 2, 0)`).join('\n');
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyKey {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
}
"@
${downs}
Start-Sleep -Milliseconds 40
${ups}
Write-Output "OK"
`;
  await runPs(script, 8000);
  return { ok: true, combo };
}

async function scrollWheel(dir = 'down', steps = 4) {
  const n = Math.max(1, Math.min(30, Number(steps) || 4));
  const delta = String(dir).toLowerCase() === 'up' ? 120 * n : -120 * n;
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CorvyScroll {
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
}
"@
[CorvyScroll]::mouse_event(0x0800, 0, 0, ${delta}, [UIntPtr]::Zero)
Write-Output "OK"
`;
  await runPs(script, 6000);
  return { ok: true, dir, steps: n };
}

function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(parseCoords('120,340'), { x: 120, y: 340 });
  assert.deepStrictEqual(parseCoords('-50x200'), { x: -50, y: 200 });
  assert.strictEqual(parseCoords('u12'), null);
  assert.deepStrictEqual(parseHotkey('ctrl+s'), [0x11, 83]);
  assert.deepStrictEqual(parseHotkey('alt+f4'), [0x12, 0x73]);
  assert.deepStrictEqual(parseHotkey('win+d'), [0x5B, 68]);
  console.log('OK pc-ctl.js');
}

module.exports = {
  parseCoords,
  parseHotkey,
  listWindows,
  focusWindow,
  moveWindow,
  snapshotUi,
  clickAt,
  dragFromTo,
  typeText,
  sendHotkey,
  scrollWheel
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  (async () => {
    if (cmd === 'selftest') return selftest();
    if (cmd === 'windows') {
      const list = await listWindows();
      for (const w of list) console.log(`[${w.pid}] (M${w.monitor}) ${w.process} — ${w.title} (${w.x},${w.y} ${w.w}x${w.h})`);
      return;
    }
    if (cmd === 'focus') { console.log(JSON.stringify(await focusWindow(args[0]))); return; }
    if (cmd === 'move') { console.log(JSON.stringify(await moveWindow(args[0], args[1]))); return; }
    if (cmd === 'snapshot') {
      const s = await snapshotUi(args[0]);
      console.log(`VENTANA: ${s.window}`);
      for (const i of s.items) console.log(`[${i.ref}] ${i.type} "${i.name}" (${i.x},${i.y})`);
      return;
    }
    if (cmd === 'click') {
      const right = args.includes('--right');
      const doubleClick = args.includes('--double');
      const target = args.find((a) => !a.startsWith('--'));
      console.log(JSON.stringify(await clickAt(target, { right, doubleClick })));
      return;
    }
    if (cmd === 'drag') { console.log(JSON.stringify(await dragFromTo(args[0], args[1]))); return; }
    if (cmd === 'type') {
      const pressEnter = args.includes('--enter');
      const txt = args.filter((a) => a !== '--enter').join(' ');
      console.log(JSON.stringify(await typeText(txt, { pressEnter })));
      return;
    }
    if (cmd === 'hotkey') { console.log(JSON.stringify(await sendHotkey(args[0]))); return; }
    if (cmd === 'scroll') { console.log(JSON.stringify(await scrollWheel(args[0], args[1]))); return; }
    console.log('Uso: pc-ctl.js windows | focus | move | snapshot | click | drag | type | hotkey | scroll | selftest');
  })().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
