/**
 * Corvy — Manos para el PC: control de ventanas, multimedia y portapapeles compartido.
 * Autotest: node src/pc/gui.js test
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CLIPBOARD_HISTORY_PATH = path.join(DATA_DIR, 'clipboard-history.json');

function runPsEncoded(script, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}

/**
 * Lista las ventanas abiertas visibles de aplicaciones de usuario.
 */
async function listWindows() {
  const script = `
Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.ProcessName -notmatch '^(explorer|shellexperiencehost|searchhost|lockapp|dwm)$' } |
  Select-Object Id, ProcessName, MainWindowTitle |
  ConvertTo-Json -Compress
`;
  try {
    const out = await runPsEncoded(script);
    if (!out) return [];
    let parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) parsed = [parsed];
    return parsed.map((p) => ({
      pid: p.Id,
      process: p.ProcessName,
      title: p.MainWindowTitle
    }));
  } catch {
    return [];
  }
}

/**
 * Trae una ventana al frente por PID.
 */
async function focusWindow(pid) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
'@
$type = Add-Type -MemberDefinition $sig -Name "Win32Focus_${targetPid}_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$p = Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  # Windows solo deja traer ventanas al frente tras una tecla: un ALT suelto lo habilita desde un proceso en segundo plano.
  $type::keybd_event(0x12, 0, 0, 0); $type::keybd_event(0x12, 0, 2, 0)
  [void]$type::ShowWindowAsync($p.MainWindowHandle, 9)
  $res = $type::SetForegroundWindow($p.MainWindowHandle)
  Write-Output "OK"
} else {
  Write-Output "NOT_FOUND"
}
`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), notFound: out.includes('NOT_FOUND') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Cierra limpiamente una ventana por PID.
 */
async function closeWindow(pid) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  const script = `
$p = Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  [void]$p.CloseMainWindow()
  Write-Output "CLOSED"
} else {
  Write-Output "NOT_FOUND"
}
`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('CLOSED') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** PID de la ventana por PID (`id`) o por parte del título o del proceso (`title`). */
async function findWindowPid({ id, title } = {}) {
  if (Number(id) > 0) return Number(id);
  const q = String(title || '').toLowerCase().trim();
  if (!q) return null;
  const hit = (await listWindows()).find((w) => `${w.title} ${w.process}`.toLowerCase().includes(q));
  return hit ? hit.pid : null;
}

/**
 * Mueve una ventana a un monitor (1 = principal, luego de izquierda a derecha), manteniendo su tamaño
 * y volviendo a maximizarla si lo estaba.
 */
async function moveWindow(pid, monitor) {
  const targetPid = Number(pid);
  const n = Number(monitor);
  if (!Number.isInteger(targetPid) || targetPid <= 0) return { ok: false, error: 'PID inválido' };
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'Monitor inválido (1, 2…)' };
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CorvyMover {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool repaint);
}
'@
$p = Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { Write-Output "NOT_FOUND"; exit }
$screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{e={ -not $_.Primary }}, @{e={ $_.Bounds.X }})
if (${n} -gt $screens.Count) { Write-Output "NO_MONITOR $($screens.Count)"; exit }
$a = $screens[${n} - 1].WorkingArea
$h = $p.MainWindowHandle
$max = [CorvyMover]::IsZoomed($h)
[void][CorvyMover]::ShowWindow($h, 9)
$r = New-Object CorvyMover+RECT
[void][CorvyMover]::GetWindowRect($h, [ref]$r)
$w = [Math]::Min($r.Right - $r.Left, $a.Width); $hh = [Math]::Min($r.Bottom - $r.Top, $a.Height)
[void][CorvyMover]::MoveWindow($h, $a.X + [int](($a.Width - $w) / 2), $a.Y + [int](($a.Height - $hh) / 2), $w, $hh, $true)
if ($max) { [void][CorvyMover]::ShowWindow($h, 3) }
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 10000);
    if (out.startsWith('NO_MONITOR')) return { ok: false, error: `Solo hay ${out.split(' ')[1]} monitor(es).` };
    return { ok: out.includes('OK'), notFound: out.includes('NOT_FOUND') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Control multimedia de Windows (Play/Pause, Next, Prev, Stop, Mute).
 */
const MEDIA_VK = {
  play_pause: 0xB3,
  next: 0xB0,
  prev: 0xB1,
  stop: 0xB2,
  vol_up: 0xAF,
  vol_down: 0xAE,
  mute: 0xAD
};

async function sendMediaKey(action) {
  const vk = MEDIA_VK[action];
  if (!vk) return { ok: false, error: `Acción multimedia no reconocida: ${action}` };
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);'
$type = Add-Type -MemberDefinition $sig -Name "Win32Media_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$type::keybd_event(${vk}, 0, 0, 0)
$type::keybd_event(${vk}, 0, 2, 0)
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), action };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Portapapeles con historial local (0 tokens).
 */
function getClipboardHistory(limit = 15) {
  try {
    const list = JSON.parse(fs.readFileSync(CLIPBOARD_HISTORY_PATH, 'utf8'));
    return Array.isArray(list) ? list.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function recordClipboard(text, source = 'pc') {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 5000) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let list = getClipboardHistory(30);
  list = list.filter((x) => x.text !== clean);
  list.unshift({
    text: clean,
    source,
    at: new Date().toISOString()
  });
  try {
    fs.writeFileSync(CLIPBOARD_HISTORY_PATH, JSON.stringify(list.slice(0, 20), null, 2), 'utf8');
  } catch {}
}

async function getClipboard() {
  try {
    const out = await runPsEncoded('Get-Clipboard', 6000);
    return { ok: true, text: out };
  } catch (e) {
    return { ok: false, error: e.message, text: '' };
  }
}

async function setClipboard(text, source = 'pc') {
  const clean = String(text || '');
  const escaped = clean.replace(/'/g, "''");
  try {
    await runPsEncoded(`Set-Clipboard -Value '${escaped}'`, 6000);
    recordClipboard(clean, source);
    return { ok: true, text: clean };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const KEY_VK = {
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B,
  space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B
};

function resolveVk(token) {
  const k = String(token || '').trim().toLowerCase();
  if (KEY_VK[k] !== undefined) return KEY_VK[k];
  if (k.length === 1) {
    const code = k.toUpperCase().charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5A)) return code;
  }
  return null;
}

async function mouseMove(x, y) {
  const nx = Math.round(Number(x));
  const ny = Math.round(Number(y));
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return { ok: false, error: 'Coordenadas x, y inválidas' };
  }
  const script = `
$sig = '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);'
$type = Add-Type -MemberDefinition $sig -Name "Win32MouseMove_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$type::SetCursorPos(${nx}, ${ny})
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), x: nx, y: ny };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function mouseClick(x, y, button = 'left', doubleClick = false) {
  const hasCoords = x !== undefined && x !== null && y !== undefined && y !== null;
  const nx = hasCoords ? Math.round(Number(x)) : null;
  const ny = hasCoords ? Math.round(Number(y)) : null;
  if (hasCoords && (!Number.isFinite(nx) || !Number.isFinite(ny))) {
    return { ok: false, error: 'Coordenadas x, y inválidas' };
  }
  const btn = String(button || 'left').toLowerCase();
  const flags = btn === 'right' ? [0x08, 0x10] : btn === 'middle' ? [0x20, 0x40] : [0x02, 0x04];
  const clicks = doubleClick ? 2 : 1;
  const moveLine = hasCoords ? `[void]$type::SetCursorPos(${nx}, ${ny})\nStart-Sleep -Milliseconds 30` : '';
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);
'@
$type = Add-Type -MemberDefinition $sig -Name "Win32MouseClick_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
${moveLine}
for ($i = 0; $i -lt ${clicks}; $i++) {
  $type::mouse_event(${flags[0]}, 0, 0, 0, 0)
  $type::mouse_event(${flags[1]}, 0, 0, 0, 0)
  if (${clicks} -gt 1 -and $i -eq 0) { Start-Sleep -Milliseconds 60 }
}
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), button: btn, double: !!doubleClick, ...(hasCoords ? { x: nx, y: ny } : {}) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function mouseScroll(delta = -3) {
  const steps = Number(delta);
  if (!Number.isFinite(steps) || steps === 0) {
    return { ok: false, error: 'Delta de scroll inválido' };
  }
  const wheelData = Math.round(steps * 120);
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, int dwExtraInfo);'
$type = Add-Type -MemberDefinition $sig -Name "Win32MouseScroll_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$type::mouse_event(0x0800, 0, 0, ${wheelData}, 0)
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), delta: steps };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function keyType(text, raw = false) {
  const str = String(text ?? '');
  if (!str) return { ok: false, error: 'Falta el texto a escribir' };
  const payload = raw ? str : str.replace(/([+^%~(){}[\]])/g, '{$1}');
  const escaped = payload.replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${escaped}')
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), length: str.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function keyPress(keys) {
  const parts = String(keys || '').split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Falta la tecla o combinación (ej: enter, ctrl+c)' };
  const vks = parts.map(resolveVk);
  if (vks.some((v) => v === null)) {
    return { ok: false, error: `Tecla no reconocida en "${keys}"` };
  }
  const downs = vks.map((v) => `$type::keybd_event(${v}, 0, 0, 0)`).join('\n');
  const ups = [...vks].reverse().map((v) => `$type::keybd_event(${v}, 0, 2, 0)`).join('\n');
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);'
$type = Add-Type -MemberDefinition $sig -Name "Win32KeyPress_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
${downs}
Start-Sleep -Milliseconds 30
${ups}
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), keys: parts.join('+') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function screenshot(outPath) {
  const os = require('os');
  const capturesDir = path.join(os.homedir(), 'Downloads', 'Corvy', 'Capturas');
  if (!fs.existsSync(capturesDir)) fs.mkdirSync(capturesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const target = outPath ? String(outPath) : path.join(capturesDir, `pc-${stamp}.png`);
  const escaped = target.replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 10000);
    return { ok: out.includes('OK') && fs.existsSync(target), path: target };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  listWindows,
  focusWindow,
  closeWindow,
  findWindowPid,
  moveWindow,
  sendMediaKey,
  getClipboard,
  setClipboard,
  getClipboardHistory,
  mouseMove,
  mouseClick,
  mouseScroll,
  keyType,
  keyPress,
  screenshot,
  MEDIA_VK
};

if (require.main === module) {
  const assert = require('assert');
  assert.ok(MEDIA_VK.play_pause === 0xB3);
  assert.ok(MEDIA_VK.next === 0xB0);

  // Test rápido de historial de portapapeles
  const tmpHistory = path.join(DATA_DIR, 'clipboard-history-test.json');
  fs.writeFileSync(tmpHistory, JSON.stringify([{ text: 'hola', source: 'test', at: new Date().toISOString() }]), 'utf8');
  assert.ok(fs.existsSync(tmpHistory));
  fs.unlinkSync(tmpHistory);

  if (process.argv[2] === 'test') {
    listWindows().then((windows) => {
      assert.ok(Array.isArray(windows));
      console.log(`OK gui.js (detectó ${windows.length} ventanas visibles)`);
    }).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    console.log('OK gui.js');
  }
}
