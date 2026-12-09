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
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class CorvyEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  public static List<object[]> List() {
    var outList = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256);
      if (GetWindowText(h, sb, 256) <= 0) return true;
      RECT r; GetWindowRect(h, out r);
      int w = r.Right - r.Left; int hh = r.Bottom - r.Top;
      if (w < 60 || hh < 40) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      outList.Add(new object[] { (int)pid, h.ToInt64(), sb.ToString(), r.Left, r.Top, w, hh });
      return true;
    }, IntPtr.Zero);
    return outList;
  }
}
"@
$screens = [System.Windows.Forms.Screen]::AllScreens
$list = foreach ($row in [CorvyEnum]::List()) {
  $pidVal = [int]$row[0]
  $proc = ''
  try { $proc = (Get-Process -Id $pidVal -ErrorAction Stop).ProcessName } catch {}
  if ($proc -match '^(shellexperiencehost|searchhost|lockapp|dwm|textinputhost|applicationframehost)$') { continue }
  $cx = [int]($row[3] + $row[5] / 2)
  $cy = [int]($row[4] + $row[6] / 2)
  $mon = 1
  for ($i = 0; $i -lt $screens.Length; $i++) {
    if ($screens[$i].Bounds.Contains($cx, $cy)) { $mon = $i + 1; break }
  }
  [pscustomobject]@{
    pid = $pidVal
    hwnd = [long]$row[1]
    process = $proc
    title = [string]$row[2]
    monitor = $mon
    x = [int]$row[3]; y = [int]$row[4]; w = [int]$row[5]; h = [int]$row[6]
  }
}
$list | ConvertTo-Json -Compress
`;
  const out = await runPs(script);
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function resolveTargetWindow(target) {
  if (!target) return null;
  const wins = await listWindows();
  if (/^\d+$/.test(String(target))) {
    const n = Number(target);
    const hit = wins.find((w) => w.pid === n || w.hwnd === n);
    if (hit) return hit;
    return { pid: n, hwnd: 0 };
  }
  const q = String(target).toLowerCase();
  const hit = wins.find((w) => w.process.toLowerCase() === q)
    || wins.find((w) => w.title.toLowerCase().includes(q) || w.process.toLowerCase().includes(q));
  if (!hit) throw new Error(`No encontré una ventana abierta que coincida con "${target}".`);
  return hit;
}

async function focusWindow(target) {
  const win = await resolveTargetWindow(target);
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
$h = [IntPtr]::new(${win.hwnd || 0})
if ($h -eq [IntPtr]::Zero) {
  $p = Get-Process -Id ${win.pid} -ErrorAction SilentlyContinue
  if ($p) { $h = $p.MainWindowHandle }
}
if ($h -eq [IntPtr]::Zero) { Write-Output "NOT_FOUND"; exit 0 }
[CorvyFocus]::keybd_event(0x12, 0, 0, 0); [CorvyFocus]::keybd_event(0x12, 0, 2, 0)
[void][CorvyFocus]::ShowWindowAsync($h, 9)
[void][CorvyFocus]::SetForegroundWindow($h)
Write-Output "OK"
`;
  const out = await runPs(script, 8000);
  if (!out.includes('OK')) throw new Error(`No pude enfocar la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd };
}

async function moveWindow(target, mode) {
  const win = await resolveTargetWindow(target);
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
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
}
"@
$h = [IntPtr]::new(${win.hwnd || 0})
if ($h -eq [IntPtr]::Zero) {
  $p = Get-Process -Id ${win.pid} -ErrorAction SilentlyContinue
  if ($p) { $h = $p.MainWindowHandle }
}
if ($h -eq [IntPtr]::Zero) { Write-Output "NOT_FOUND"; exit 0 }
$screens = [System.Windows.Forms.Screen]::AllScreens
$prim = [System.Windows.Forms.Screen]::PrimaryScreen
$sec = if ($screens.Length -gt 1) { ($screens | Where-Object { -not $_.Primary } | Select-Object -First 1) } else { $prim }
$mode = ${psQuote(m)}
if ($mode -eq 'min') { [void][CorvyMove]::ShowWindowAsync($h, 6); Write-Output "OK"; exit 0 }
if ($mode -eq 'max') { [void][CorvyMove]::ShowWindowAsync($h, 3); Write-Output "OK"; exit 0 }
[void][CorvyMove]::ShowWindowAsync($h, 9)
Start-Sleep -Milliseconds 80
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
  $w = [int]($wa.Width * 0.88); $hh = [int]($wa.Height * 0.88)
  [void][CorvyMove]::MoveWindow($h, $wa.X + [int](($wa.Width - $w) / 2), $wa.Y + [int](($wa.Height - $hh) / 2), $w, $hh, $true)
}
`}
[CorvyMove]::keybd_event(0x12, 0, 0, 0); [CorvyMove]::keybd_event(0x12, 0, 2, 0)
[void][CorvyMove]::SetForegroundWindow($h)
Write-Output "OK"
`;
  const out = await runPs(script, 10000);
  if (!out.includes('OK')) throw new Error(`No pude mover la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd, mode: m };
}

/**
 * Snapshot de controles accesibles (UI Automation) de la ventana activa o del PID indicado.
 * Guarda refs u1, u2... en data/pc-ui-refs.json para hacer clic sin adivinar coordenadas.
 */
async function snapshotUi(target) {
  const win = target ? await resolveTargetWindow(target) : null;
  const pid = win?.pid || null;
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

async function callServer(action, params = {}) {
  try {
    const r = await fetch('http://127.0.0.1:4322/api/pc/ctl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, params }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d?.ok ? d.data : null;
  } catch { return null; }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const forceLocal = args.includes('--local');
  const asJson = args.includes('--json');
  const cleanArgs = args.filter((a) => a !== '--local' && a !== '--json');
  const cmd = cleanArgs.shift();
  const emitJson = (data) => console.log(JSON.stringify({ ok: true, data, error: null }));
  (async () => {
    if (cmd === 'selftest') return selftest();
    if (cmd === 'windows') {
      const list = (!forceLocal && (await callServer('windows'))) || (await listWindows());
      if (asJson) return emitJson(list);
      for (const w of list) console.log(`[${w.pid}] (M${w.monitor}) ${w.process} — ${w.title} (${w.x},${w.y} ${w.w}x${w.h})`);
      return;
    }
    if (cmd === 'focus') {
      const r = (!forceLocal && (await callServer('focus', { target: cleanArgs[0] }))) || (await focusWindow(cleanArgs[0]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'move') {
      const r = (!forceLocal && (await callServer('move', { target: cleanArgs[0], mode: cleanArgs[1] }))) || (await moveWindow(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'snapshot') {
      const s = (!forceLocal && (await callServer('snapshot', { target: cleanArgs[0] }))) || (await snapshotUi(cleanArgs[0]));
      if (asJson) return emitJson(s);
      console.log(`VENTANA: ${s.window}`);
      for (const i of s.items) console.log(`[${i.ref}] ${i.type} "${i.name}" (${i.x},${i.y})`);
      return;
    }
    if (cmd === 'click') {
      const right = cleanArgs.includes('--right');
      const doubleClick = cleanArgs.includes('--double');
      const target = cleanArgs.find((a) => !a.startsWith('--'));
      const r = (!forceLocal && (await callServer('click', { target, right, doubleClick }))) || (await clickAt(target, { right, doubleClick }));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'drag') {
      const r = (!forceLocal && (await callServer('drag', { from: cleanArgs[0], to: cleanArgs[1] }))) || (await dragFromTo(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'type') {
      const pressEnter = cleanArgs.includes('--enter');
      const txt = cleanArgs.filter((a) => a !== '--enter').join(' ');
      const r = (!forceLocal && (await callServer('type', { text: txt, pressEnter }))) || (await typeText(txt, { pressEnter }));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'hotkey') {
      const r = (!forceLocal && (await callServer('hotkey', { combo: cleanArgs[0] }))) || (await sendHotkey(cleanArgs[0]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'scroll') {
      const r = (!forceLocal && (await callServer('scroll', { dir: cleanArgs[0], steps: cleanArgs[1] }))) || (await scrollWheel(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    console.log('Uso: pc-ctl.js windows | focus | move | snapshot | click | drag | type | hotkey | scroll | selftest [--json]');
  })().catch((e) => {
    if (asJson) console.log(JSON.stringify({ ok: false, data: null, error: e.message }));
    else console.error('ERROR:', e.message);
    process.exit(1);
  });
}
