/**
 * Mini-Corvy — Agente portátil unilateral sin dependencias para pendrive.
 * 1) Instala y conecta Tailscale automáticamente y levanta el puente remoto.
 * 2) Se conecta por HTTPS/HTTP al corvyOS principal con token aislado (solo recibe órdenes/archivos;
 *    desde este PC no se puede acceder al corvyOS principal).
 * Uso: node mini-agent.js [--remote] [--url=...]
 * Autotest: node mini-agent.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const ROOT = __dirname;
const IS_SEA = (() => {
  try { return require('node:sea').isSea(); } catch { return false; }
})();
const BASE_DIR = IS_SEA ? path.dirname(process.execPath) : ROOT;
const INSTALL_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Mini-Corvy');
const INSTALLED_EXE = path.join(INSTALL_DIR, 'Mini-Corvy.exe');
const WORK_DIR = IS_SEA ? INSTALL_DIR : BASE_DIR;
const CONFIG_PATH = path.join(WORK_DIR, 'config.json');
const LOCAL_CONFIG_PATH = path.join(BASE_DIR, 'config.json');
const PROFILES_DIR = path.join(WORK_DIR, 'profiles');
const FILES_DIR = path.join(WORK_DIR, 'archivos');
const PID_PATH = path.join(WORK_DIR, 'mini-corvy.pid');
const ALLOWED_PROFILES = new Set(['kiosco', 'presentacion', 'remoto']);

function getSeaAsset(name) {
  try {
    const sea = require('node:sea');
    if (sea.isSea()) return sea.getAsset(name, 'utf8');
  } catch {}
  return null;
}

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq === -1) out[a.slice(2)] = true;
    else out[a.slice(2, eq)] = a.slice(eq + 1);
  }
  return out;
}

function loadConfig(file = CONFIG_PATH) {
  const candidates = [file, LOCAL_CONFIG_PATH].filter(Boolean);
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (cfg.serverUrl && cfg.token) return cfg;
    }
  }
  const embedded = getSeaAsset('config.json');
  if (embedded) {
    const cfg = JSON.parse(embedded);
    if (cfg.serverUrl && cfg.token) return cfg;
  }
  throw new Error(`Falta config.json en ${WORK_DIR}. Genera el .exe o paquete desde corvyOS.`);
}

function sanitizeName(name, fallback = 'archivo') {
  const base = path.basename(String(name || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return (base && base !== '.' && base !== '..') ? base.slice(0, 140) : fallback;
}

function requestJson(baseUrl, pathname, token, body) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(pathname, baseUrl); } catch (e) { return reject(e); }
    const mod = url.protocol === 'https:' ? https : http;
    const data = body ? JSON.stringify(body) : null;
    const req = mod.request(url, {
      method: body ? 'POST' : 'GET',
      timeout: 8000,
      headers: {
        'x-mini-token': token,
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
      },
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw || '{}');
          if (res.statusCode >= 400) return reject(new Error(parsed.message || `HTTP ${res.statusCode}`));
          resolve(parsed);
        } catch {
          reject(new Error(`Respuesta inválida (${res.statusCode})`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Timeout de conexión')); });
    if (data) req.write(data);
    req.end();
  });
}

function uploadBinary(baseUrl, pathname, token, buffer, contentType = 'application/octet-stream') {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(pathname, baseUrl); } catch (e) { return reject(e); }
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method: 'POST',
      timeout: 30000,
      headers: {
        'x-mini-token': token,
        'Content-Type': contentType,
        'Content-Length': buffer.length,
      },
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw || '{}');
          if (res.statusCode >= 400) return reject(new Error(parsed.message || `HTTP ${res.statusCode}`));
          resolve(parsed);
        } catch {
          reject(new Error(`Respuesta inválida (${res.statusCode})`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Timeout subiendo archivo')); });
    req.write(buffer);
    req.end();
  });
}

function downloadFile(baseUrl, pathname, token, destPath) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(pathname, baseUrl); } catch (e) { return reject(e); }
    const mod = url.protocol === 'https:' ? https : http;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const req = mod.request(url, {
      method: 'GET',
      timeout: 120000,
      headers: { 'x-mini-token': token },
    }, (res) => {
      if (res.statusCode >= 400) {
        let errTxt = '';
        res.on('data', (c) => { errTxt += c; });
        res.on('end', () => reject(new Error(`Descarga falló (${res.statusCode}): ${errTxt.slice(0, 120)}`)));
        return;
      }
      const out = fs.createWriteStream(destPath);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(destPath)));
      out.on('error', (err) => {
        try { fs.unlinkSync(destPath); } catch {}
        reject(err);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Timeout descargando archivo')); });
    req.end();
  });
}

function extractZipSafe(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(destDir, { recursive: true });
    const script = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$zip = [System.IO.Compression.ZipFile]::OpenRead(${JSON.stringify(path.resolve(zipPath))})`,
      `$base = [System.IO.Path]::GetFullPath(${JSON.stringify(path.resolve(destDir))})`,
      'if (-not $base.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $base += [System.IO.Path]::DirectorySeparatorChar }',
      'try {',
      '  foreach ($entry in $zip.Entries) {',
      '    $target = [System.IO.Path]::GetFullPath((Join-Path $base $entry.FullName))',
      '    if (-not $target.StartsWith($base, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Entrada ZIP insegura: $($entry.FullName)" }',
      '    if ($entry.FullName.EndsWith("/") -or $entry.FullName.EndsWith("\\")) {',
      '      New-Item -ItemType Directory -Path $target -Force | Out-Null',
      '    } else {',
      '      $dir = [System.IO.Path]::GetDirectoryName($target)',
      '      if ($dir) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }',
      '      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)',
      '    }',
      '  }',
      '} finally { $zip.Dispose() }',
    ].join('\n');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 60000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'Error al descomprimir ZIP').trim()));
        resolve(destDir);
      }
    );
  });
}

function showScreenNotice(title, message, durationSec = 10) {
  const durMs = Math.max(2000, Math.min(60000, (Number(durationSec) || 10) * 1000));
  const safeTitle = String(title || 'Aviso de Corvy').slice(0, 120);
  const safeMsg = String(message || '').slice(0, 600);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Windows.Forms;
public class MiniNoticeForm : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= 0x08000000 | 0x00000008 | 0x00000080;
      return cp;
    }
  }
}
"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing

$W = 420
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form = New-Object MiniNoticeForm
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$form.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$form.TopMost = $true
$form.ShowInTaskbar = $false

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = ${JSON.stringify(safeTitle)}
$lblTitle.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 11)
$lblTitle.ForeColor = [System.Drawing.Color]::FromArgb(129, 140, 248)
$lblTitle.Location = New-Object System.Drawing.Point(16, 12)
$lblTitle.Size = New-Object System.Drawing.Size(($W - 32), 24)

$lblBody = New-Object System.Windows.Forms.Label
$lblBody.Text = ${JSON.stringify(safeMsg)}
$lblBody.Font = New-Object System.Drawing.Font("Segoe UI", 10)
$lblBody.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$lblBody.Location = New-Object System.Drawing.Point(16, 40)
$lblBody.MaximumSize = New-Object System.Drawing.Size(($W - 32), 320)
$lblBody.AutoSize = $true

$form.Controls.Add($lblTitle)
$form.Controls.Add($lblBody)
$bodyH = [Math]::Max(28, $lblBody.PreferredHeight)
$H = 56 + $bodyH
$form.Size = New-Object System.Drawing.Size($W, $H)
$form.Location = New-Object System.Drawing.Point(($screen.Right - $W - 20), ($screen.Top + 20))

$form.Add_Paint({
  param($s, $e)
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(71, 85, 105), 1)
  $e.Graphics.DrawRectangle($pen, 0, 0, $W - 1, $H - 1)
  $pen.Dispose()
})
$form.Add_Click({ $form.Close() })
$lblTitle.Add_Click({ $form.Close() })
$lblBody.Add_Click({ $form.Close() })

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = ${durMs}
$timer.Add_Tick({ $timer.Stop(); $form.Close() })
$form.Add_Shown({ $timer.Start() })
[System.Windows.Forms.Application]::Run($form)
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();
}

function openLocalPath(targetPath) {
  const script = `Start-Process -FilePath ${JSON.stringify(path.resolve(targetPath))}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();
}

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

function runPsFile(scriptPath, args = []) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args], {
      cwd: WORK_DIR,
      timeout: 10 * 60 * 1000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || (err && err.message) || '').trim(),
      });
    });
  });
}

function runShell(command) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', String(command || '')], {
      cwd: WORK_DIR,
      timeout: 60 * 1000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || (err && err.message) || '').trim(),
      });
    });
  });
}

const KEY_VK = {
  enter: 0x0D, return: 0x0D, esc: 0x1B, escape: 0x1B, tab: 0x09,
  space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
};

const MEDIA_VK = {
  play_pause: 0xB3, next: 0xB0, prev: 0xB1, stop: 0xB2,
  vol_up: 0xAF, vol_down: 0xAE, mute: 0xAD,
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

async function pcMouseMove(x, y) {
  const nx = Math.round(Number(x));
  const ny = Math.round(Number(y));
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return { ok: false, stderr: 'Coordenadas inválidas' };
  const script = `
$sig = '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);'
$t = Add-Type -MemberDefinition $sig -Name "MiniMove_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SetCursorPos(${nx}, ${ny})
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Cursor movido a (${nx}, ${ny})` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMouseClick(x, y, button = 'left', doubleClick = false) {
  const hasCoords = x !== undefined && x !== null && y !== undefined && y !== null;
  const nx = hasCoords ? Math.round(Number(x)) : null;
  const ny = hasCoords ? Math.round(Number(y)) : null;
  if (hasCoords && (!Number.isFinite(nx) || !Number.isFinite(ny))) return { ok: false, stderr: 'Coordenadas inválidas' };
  const btn = String(button || 'left').toLowerCase();
  const flags = btn === 'right' ? [0x08, 0x10] : btn === 'middle' ? [0x20, 0x40] : [0x02, 0x04];
  const clicks = doubleClick ? 2 : 1;
  const moveLine = hasCoords ? `[void]$t::SetCursorPos(${nx}, ${ny})\nStart-Sleep -Milliseconds 30` : '';
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniClick_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
${moveLine}
for ($i = 0; $i -lt ${clicks}; $i++) {
  $t::mouse_event(${flags[0]}, 0, 0, 0, 0)
  $t::mouse_event(${flags[1]}, 0, 0, 0, 0)
  if (${clicks} -gt 1 -and $i -eq 0) { Start-Sleep -Milliseconds 60 }
}
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Clic ${btn}${doubleClick ? ' doble' : ''}${hasCoords ? ` en (${nx}, ${ny})` : ''}` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMouseScroll(delta = -3) {
  const steps = Number(delta);
  if (!Number.isFinite(steps) || steps === 0) return { ok: false, stderr: 'Delta de scroll inválido' };
  const wheelData = Math.round(steps * 120);
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);'
$t = Add-Type -MemberDefinition $sig -Name "MiniScroll_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$t::mouse_event(0x0800, 0, 0, ${wheelData}, 0)
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Scroll ${steps}` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcKeyType(text, raw = false) {
  const str = String(text ?? '');
  if (!str) return { ok: false, stderr: 'Falta el texto a escribir' };
  const payload = raw ? str : str.replace(/([+^%~(){}[\]])/g, '{$1}');
  const escaped = payload.replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${escaped}')
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: `Texto escrito (${str.length} chars)` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcKeyPress(keys) {
  const parts = String(keys || '').split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, stderr: 'Falta la tecla o combinación' };
  const vks = parts.map(resolveVk);
  if (vks.some((v) => v === null)) return { ok: false, stderr: `Tecla no reconocida en "${keys}"` };
  const downs = vks.map((v) => `$t::keybd_event(${v}, 0, 0, 0)`).join('\n');
  const ups = [...vks].reverse().map((v) => `$t::keybd_event(${v}, 0, 2, 0)`).join('\n');
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);'
$t = Add-Type -MemberDefinition $sig -Name "MiniKey_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
${downs}
Start-Sleep -Milliseconds 30
${ups}
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Tecla ${parts.join('+')}` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcScreenshot(activeUrl, token, nodeId, cmdId) {
  const tmpFile = path.join(os.tmpdir(), `mini-shot-${Date.now()}.png`);
  const escaped = tmpFile.replace(/'/g, "''");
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
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 12000);
    if (!out.includes('OK') || !fs.existsSync(tmpFile)) {
      return { ok: false, stderr: 'No se pudo capturar la pantalla.' };
    }
    const buf = fs.readFileSync(tmpFile);
    const q = `nodeId=${encodeURIComponent(nodeId)}&cmdId=${encodeURIComponent(cmdId || '')}`;
    const uploaded = await uploadBinary(activeUrl, `/api/mini/agent/screenshot?${q}`, token, buf, 'image/png');
    return {
      ok: true,
      message: `Captura enviada (${uploaded.filename})`,
      stdout: uploaded.path || '',
      data: { path: uploaded.path, filename: uploaded.filename, size: buf.length },
    };
  } catch (e) {
    return { ok: false, stderr: e.message };
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
  }
}

async function pcWindowsList() {
  const script = `
Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.ProcessName -notmatch '^(explorer|shellexperiencehost|searchhost|lockapp|dwm)$' } |
  Select-Object Id, ProcessName, MainWindowTitle |
  ConvertTo-Json -Compress`;
  try {
    const out = await runPsEncoded(script, 8000);
    if (!out) return { ok: true, message: 'Sin ventanas visibles.', stdout: '[]' };
    let parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) parsed = [parsed];
    const list = parsed.map((p) => ({ pid: p.Id, process: p.ProcessName, title: p.MainWindowTitle }));
    const summary = list.map((w) => `[${w.pid}] ${w.process}: ${w.title}`).join('\n');
    return { ok: true, message: `${list.length} ventanas visibles`, stdout: summary, data: { windows: list } };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function resolveTargetPid(payload = {}) {
  if (Number(payload.pid) > 0) return Number(payload.pid);
  const q = String(payload.title || '').toLowerCase().trim();
  if (!q) return null;
  const r = await pcWindowsList();
  const list = r.data?.windows || [];
  const hit = list.find((w) => `${w.title} ${w.process}`.toLowerCase().includes(q));
  return hit ? hit.pid : null;
}

async function pcWindowAction(action, payload = {}) {
  const pid = await resolveTargetPid(payload);
  if (!pid) return { ok: false, stderr: 'No encontré la ventana indicada.' };
  if (action === 'focus') {
    const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniFocus_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  $t::keybd_event(0x12, 0, 0, 0); $t::keybd_event(0x12, 0, 2, 0)
  [void]$t::ShowWindowAsync($p.MainWindowHandle, 9)
  [void]$t::SetForegroundWindow($p.MainWindowHandle)
  Write-Output "OK"
} else { Write-Output "NOT_FOUND" }`;
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: out.includes('OK') ? `Ventana ${pid} enfocada` : 'Ventana no encontrada' };
  }
  if (action === 'close') {
    const script = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow(); Write-Output "OK" } else { Write-Output "NOT_FOUND" }`;
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: out.includes('OK') ? `Ventana ${pid} cerrada` : 'Ventana no encontrada' };
  }
  if (action === 'move') {
    const n = Number(payload.monitor || 1);
    if (!Number.isInteger(n) || n < 1) return { ok: false, stderr: 'Monitor inválido' };
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MiniMover {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool repaint);
}
'@
$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { Write-Output "NOT_FOUND"; exit }
$screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{e={ -not $_.Primary }}, @{e={ $_.Bounds.X }})
if (${n} -gt $screens.Count) { Write-Output "NO_MONITOR"; exit }
$a = $screens[${n} - 1].WorkingArea
$h = $p.MainWindowHandle
$max = [MiniMover]::IsZoomed($h)
[void][MiniMover]::ShowWindow($h, 9)
$r = New-Object MiniMover+RECT
[void][MiniMover]::GetWindowRect($h, [ref]$r)
$w = [Math]::Min($r.Right - $r.Left, $a.Width); $hh = [Math]::Min($r.Bottom - $r.Top, $a.Height)
[void][MiniMover]::MoveWindow($h, $a.X + [int](($a.Width - $w) / 2), $a.Y + [int](($a.Height - $hh) / 2), $w, $hh, $true)
if ($max) { [void][MiniMover]::ShowWindow($h, 3) }
Write-Output "OK"`;
    const out = await runPsEncoded(script, 10000);
    return { ok: out.includes('OK'), message: out.includes('OK') ? `Ventana ${pid} movida a monitor ${n}` : out };
  }
  return { ok: false, stderr: 'Acción de ventana desconocida' };
}

async function pcClipboardGet() {
  try {
    const out = await runPsEncoded('Get-Clipboard -Raw', 5000);
    return { ok: true, message: 'Portapapeles leído', stdout: out };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcClipboardSet(text) {
  const escaped = String(text || '').replace(/'/g, "''");
  try {
    await runPsEncoded(`Set-Clipboard -Value '${escaped}'`, 5000);
    return { ok: true, message: 'Portapapeles actualizado' };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMediaKey(key) {
  const vk = MEDIA_VK[String(key || '').toLowerCase()];
  if (!vk) return { ok: false, stderr: `Tecla multimedia no válida: ${key}` };
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);'
$t = Add-Type -MemberDefinition $sig -Name "MiniMedia_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$t::keybd_event(${vk}, 0, 0, 0)
$t::keybd_event(${vk}, 0, 2, 0)
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 5000);
    return { ok: out.includes('OK'), message: `Media ${key}` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcPower(action) {
  const act = String(action || '').toLowerCase();
  if (act === 'lock') {
    await runPsEncoded('rundll32.exe user32.dll,LockWorkStation', 5000);
    return { ok: true, message: 'Equipo bloqueado' };
  }
  if (act === 'screenoff') {
    const script = `
$sig = '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int Msg, IntPtr wParam, IntPtr lParam);'
$t = Add-Type -MemberDefinition $sig -Name "MiniScr_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SendMessage([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr]2)
Write-Output "OK"`;
    await runPsEncoded(script, 5000);
    return { ok: true, message: 'Pantalla apagada' };
  }
  if (act === 'sleep') {
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', 'Add-Type -Assembly System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)'], { detached: true, windowsHide: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, message: 'Suspensión iniciada' };
  }
  if (act === 'shutdown') {
    execFile('shutdown.exe', ['/s', '/t', '5'], { windowsHide: true }, () => {});
    return { ok: true, message: 'Apagado en 5 segundos' };
  }
  if (act === 'restart') {
    execFile('shutdown.exe', ['/r', '/t', '5'], { windowsHide: true }, () => {});
    return { ok: true, message: 'Reinicio en 5 segundos' };
  }
  return { ok: false, stderr: `Acción de energía no válida: ${action}` };
}

function getTailscaleIp() {
  return new Promise((resolve) => {
    const exe = fs.existsSync('C:\\Program Files\\Tailscale\\tailscale.exe')
      ? 'C:\\Program Files\\Tailscale\\tailscale.exe'
      : 'tailscale';
    execFile(exe, ['ip', '-4'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const ip = String(stdout || '').trim().split(/\r?\n/)[0];
      resolve(/^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null);
    });
  });
}

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function openBrowserUrl(url, kiosk = false) {
  const exe = findBrowserExe();
  if (!exe) return { ok: false, stderr: 'No encontré Chrome, Brave ni Edge instalado.' };
  const args = kiosk ? ['--kiosk', '--autoplay-policy=no-user-gesture-required', url] : ['--start-fullscreen', url];
  const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true, stdout: `Abierto en navegador: ${url}` };
}

async function executeProfile(name, cfg, extra = {}) {
  const clean = String(name || '').toLowerCase().trim();
  if (!ALLOWED_PROFILES.has(clean)) {
    return { ok: false, stderr: `Perfil desconocido: ${name}` };
  }
  const script = path.join(PROFILES_DIR, `${clean}.ps1`);
  if (!fs.existsSync(script)) {
    const asset = getSeaAsset(`profiles/${clean}.ps1`);
    if (asset) {
      fs.mkdirSync(PROFILES_DIR, { recursive: true });
      fs.writeFileSync(script, asset, 'utf8');
    }
  }
  if (!fs.existsSync(script)) {
    return { ok: false, stderr: `No existe ${script}` };
  }
  const args = [];
  const targetUrl = extra.url || cfg.kioskUrl;
  if (clean === 'kiosco' && targetUrl) args.push('-Url', String(targetUrl));
  if (clean === 'presentacion' && cfg.presentationDisplay) args.push('-DisplayMode', String(cfg.presentationDisplay));
  console.log(`[Mini-Corvy] Aplicando perfil "${clean}"...`);
  const res = await runPsFile(script, args);
  if (res.stdout) console.log(res.stdout);
  if (res.stderr) console.error(res.stderr);
  return res;
}

async function handleCommand(cmd, cfg, state, activeUrl) {
  const p = cmd.payload || {};
  if (cmd.type === 'run_profile') {
    const profileName = p.profile || cfg.defaultProfile || 'remoto';
    const r = await executeProfile(profileName, cfg, p);
    if (r.ok) state.profile = profileName;
    return { ...r, profile: state.profile, message: r.ok ? `Perfil ${profileName} ejecutado.` : `Error en perfil ${profileName}` };
  }
  if (cmd.type === 'shell') {
    const r = await runShell(p.command || '');
    return { ...r, message: r.ok ? 'Comando ejecutado.' : 'Comando falló.' };
  }
  if (cmd.type === 'open_url') {
    const r = openBrowserUrl(String(p.url || ''), !!p.kiosk);
    return { ...r, message: r.ok ? 'URL abierta.' : r.stderr };
  }
  if (cmd.type === 'notify') {
    showScreenNotice(p.title || 'Aviso de Corvy', p.message || '', p.durationSec || 10);
    return { ok: true, message: 'Aviso mostrado en pantalla.' };
  }
  if (cmd.type === 'receive_file') {
    const transferId = String(p.transferId || '').trim();
    if (!transferId) return { ok: false, stderr: 'Falta transferId.' };
    fs.mkdirSync(FILES_DIR, { recursive: true });
    const safeName = sanitizeName(p.filename || 'archivo');
    const tempZip = path.join(os.tmpdir(), `mini-tr-${transferId}.zip`);
    try {
      if (p.extract) {
        await downloadFile(activeUrl, `/api/mini/agent/transfer/${encodeURIComponent(transferId)}`, cfg.token, tempZip);
        const folderName = sanitizeName(p.folderName || path.parse(safeName).name || 'proyecto');
        const destFolder = path.join(FILES_DIR, folderName);
        await extractZipSafe(tempZip, destFolder);
        try { fs.unlinkSync(tempZip); } catch {}
        if (p.open) openLocalPath(destFolder);
        return { ok: true, message: `Carpeta guardada en archivos/${folderName}`, stdout: destFolder };
      }
      const destFile = path.join(FILES_DIR, safeName);
      await downloadFile(activeUrl, `/api/mini/agent/transfer/${encodeURIComponent(transferId)}`, cfg.token, destFile);
      if (p.open) openLocalPath(destFile);
      return { ok: true, message: `Archivo guardado en archivos/${safeName}`, stdout: destFile };
    } catch (e) {
      try { if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip); } catch {}
      return { ok: false, message: `No pude bajar ${safeName}`, stderr: e.message };
    }
  }
  if (cmd.type === 'mouse_move') return pcMouseMove(p.x, p.y);
  if (cmd.type === 'mouse_click') return pcMouseClick(p.x, p.y, p.button, p.double);
  if (cmd.type === 'mouse_drag') return pcMouseDrag(p.x1, p.y1, p.x2, p.y2);
  if (cmd.type === 'mouse_scroll') return pcMouseScroll(p.delta);
  if (cmd.type === 'key_type') return pcKeyType(p.text, p.raw);
  if (cmd.type === 'key_press') return pcKeyPress(p.keys || p.key);
  if (cmd.type === 'ui_snapshot') return pcUiSnapshot(p.pid);
  if (cmd.type === 'screenshot') return pcScreenshot(activeUrl, cfg.token, state.id, cmd.id);
  if (cmd.type === 'windows_list') return pcWindowsList();
  if (cmd.type === 'window_focus') return pcWindowAction('focus', p);
  if (cmd.type === 'window_close') return pcWindowAction('close', p);
  if (cmd.type === 'window_move') return pcWindowAction('move', p);
  if (cmd.type === 'remote_tunnel') {
    const bridge = await startRemoteBridge(cfg, state, activeUrl);
    return { ok: true, message: `Puente remoto activo: ${bridge.url || bridge.localUrl}`, stdout: JSON.stringify(bridge) };
  }
  if (cmd.type === 'clipboard_get') return pcClipboardGet();
  if (cmd.type === 'clipboard_set') return pcClipboardSet(p.text);
  if (cmd.type === 'media_key') return pcMediaKey(p.key);
  if (cmd.type === 'power') return pcPower(p.action);
  if (cmd.type === 'status') {
    const freeMb = Math.round(os.freemem() / 1024 / 1024);
    const totalMb = Math.round(os.totalmem() / 1024 / 1024);
    const tsIp = await getTailscaleIp();
    return {
      ok: true,
      message: `RAM libre ${freeMb}/${totalMb} MB · Perfil: ${state.profile}${tsIp ? ` · Tailscale: ${tsIp}` : ''}`,
      stdout: JSON.stringify({ freeMb, totalMb, profile: state.profile, tailscaleIp: tsIp }),
    };
  }
  if (cmd.type === 'stop') {
    state.stopping = true;
    return { ok: true, message: 'Mini-Corvy detenido remotamente.' };
  }
  return { ok: false, stderr: `Comando no soportado: ${cmd.type}` };
}

async function pcMouseDrag(x1, y1, x2, y2) {
  const [a, b, c, d] = [Number(x1), Number(y1), Number(x2), Number(y2)].map(Math.round);
  if ([a, b, c, d].some(Number.isNaN)) return { ok: false, stderr: 'Coordenadas inválidas para drag.' };
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MiniDrag {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
[void][MiniDrag]::SetCursorPos(${a}, ${b})
Start-Sleep -Milliseconds 40
[MiniDrag]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
for ($i = 1; $i -le 12; $i++) {
  $nx = [int](${a} + (${c} - ${a}) * $i / 12)
  $ny = [int](${b} + (${d} - ${b}) * $i / 12)
  [void][MiniDrag]::SetCursorPos($nx, $ny)
  Start-Sleep -Milliseconds 18
}
[MiniDrag]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Write-Output "OK"
`;
  try {
    await runPsEncoded(ps, 10000);
    return { ok: true, message: `Arrastrado de (${a},${b}) a (${c},${d})` };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcUiSnapshot(pid) {
  const pNum = Number(pid) || 0;
  const ps = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MiniFg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }
"@
$root = $null
${pNum > 0
  ? `$p = Get-Process -Id ${pNum} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle) }`
  : `$fg = [MiniFg]::GetForegroundWindow(); if ($fg -ne [IntPtr]::Zero) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg) }`
}
if (-not $root) { Write-Output '{"items":[]}'; exit 0 }
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$wanted = @('Button','Edit','TabItem','MenuItem','ListItem','CheckBox','ComboBox','Hyperlink')
$items = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt $all.Count -and $items.Count -lt 50; $i++) {
  $el = $all.Item($i)
  $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.',''
  if ($wanted -notcontains $ct) { continue }
  $name = ($el.Current.Name -replace '\\s+',' ').Trim()
  if (-not $name -and $ct -ne 'Edit') { continue }
  $r = $el.Current.BoundingRectangle
  if ($r.IsEmpty -or $r.Width -lt 4 -or $r.Height -lt 4) { continue }
  [void]$items.Add([pscustomobject]@{ ref = 'u' + ($items.Count + 1); type = $ct; name = $name.Substring(0, [Math]::Min(70, $name.Length)); x = [int]($r.Left + $r.Width / 2); y = [int]($r.Top + $r.Height / 2) })
}
[pscustomobject]@{ window = $root.Current.Name; items = $items } | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = await runPsEncoded(ps, 15000);
    return { ok: true, message: 'Snapshot UI listo', stdout: out };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

let remoteBridgeState = null;

function findCloudflaredExe() {
  const candidates = [
    path.join(BASE_DIR, 'cloudflared.exe'),
    path.join(WORK_DIR, 'cloudflared.exe'),
    path.join(ROOT, '..', 'tools', 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/**
 * Levanta un puente HTTP remoto directo en este PC con token aislado y túnel Cloudflare automático si está disponible.
 */
async function startRemoteBridge(cfg, state, activeUrl) {
  if (remoteBridgeState) return remoteBridgeState.info;
  const port = Number(cfg.remotePort) || 4329;
  const remoteToken = String(cfg.remoteToken || crypto.randomBytes(18).toString('hex'));
  const server = http.createServer((req, res) => {
    const tok = String(req.headers['x-mini-token'] || '');
    if (!tok || tok !== remoteToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, message: 'Token inválido' }));
    }
    if (req.method === 'GET' && req.url === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, id: state.id, hostname: state.hostname, user: state.user, os: state.os }));
    }
    if (req.method === 'POST' && req.url === '/api/exec') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', async () => {
        try {
          const cmd = JSON.parse(raw || '{}');
          const out = await handleCommand(cmd, cfg, state, activeUrl);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(out));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, stderr: e.message }));
        }
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: 'Ruta no encontrada' }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  const info = { localUrl: `http://127.0.0.1:${port}`, url: '', token: remoteToken, startedAt: new Date().toISOString() };
  let tunnelProc = null;
  const cfExe = findCloudflaredExe();
  if (cfExe) {
    tunnelProc = spawn(cfExe, ['tunnel', '--url', info.localUrl, '--no-autoupdate'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const urlFound = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(''), 12000);
      const onChunk = (buf) => {
        const m = String(buf || '').match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m) { clearTimeout(timer); resolve(m[0]); }
      };
      tunnelProc.stdout?.on('data', onChunk);
      tunnelProc.stderr?.on('data', onChunk);
      tunnelProc.once('exit', () => { clearTimeout(timer); resolve(''); });
    });
    if (urlFound) info.url = urlFound;
  }

  try {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    fs.writeFileSync(path.join(WORK_DIR, 'remote-link.json'), JSON.stringify(info, null, 2), 'utf8');
  } catch {}
  remoteBridgeState = { server, tunnelProc, info };
  state.remoteUrl = info.url || info.localUrl;
  console.log(`[Mini-Corvy] Puente remoto listo: ${state.remoteUrl} (guardado en remote-link.json)`);
  return info;
}

async function findTailscaleExe() {
  const candidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return new Promise((resolve) => {
    execFile('where.exe', ['tailscale'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      resolve(first || null);
    });
  });
}

async function ensureTailscale(authKey) {
  if (!authKey || process.platform !== 'win32') return { ok: false, reason: 'skip' };
  let tsExe = await findTailscaleExe();
  if (!tsExe) {
    const msiPath = path.join(os.tmpdir(), 'tailscale-setup-latest-amd64.msi');
    const psInstall = [
      `$ProgressPreference = 'SilentlyContinue'`,
      `Invoke-WebRequest -Uri 'https://pkgs.tailscale.com/stable/tailscale-setup-latest-amd64.msi' -OutFile ${JSON.stringify(msiPath)} -UseBasicParsing`,
      `Start-Process msiexec.exe -ArgumentList '/i', ${JSON.stringify(msiPath)}, '/quiet', '/norestart' -Wait -NoNewWindow`,
      `Remove-Item -Path ${JSON.stringify(msiPath)} -Force -ErrorAction SilentlyContinue`,
    ].join('; ');
    await runPsEncoded(psInstall, 180000).catch(() => {});
    tsExe = await findTailscaleExe();
    if (!tsExe) return { ok: false, reason: 'install_failed' };
  }
  const isRunning = await new Promise((resolve) => {
    execFile(tsExe, ['status', '--json'], { timeout: 6000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(false);
      try {
        const st = JSON.parse(stdout);
        resolve(st.BackendState === 'Running');
      } catch {
        resolve(false);
      }
    });
  });
  if (isRunning) return { ok: true, alreadyConnected: true };
  return new Promise((resolve) => {
    execFile(tsExe, ['up', `--auth-key=${authKey}`, '--unattended'], { timeout: 30000, windowsHide: true }, (err) => {
      resolve({ ok: !err, connected: !err });
    });
  });
}

async function selfInstallAndLaunchDaemon() {
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  const currentExe = path.resolve(process.execPath);
  const targetExe = path.resolve(INSTALLED_EXE);
  const isDifferentLocation = currentExe.toLowerCase() !== targetExe.toLowerCase();

  // Detener instancia previa instalada si vamos a actualizar el binario
  if (isDifferentLocation && fs.existsSync(targetExe)) {
    try {
      await runPsEncoded(`Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq ${JSON.stringify(targetExe)} } | Stop-Process -Force`, 6000);
      await new Promise((r) => setTimeout(r, 400));
    } catch {}
  }

  if (isDifferentLocation || !fs.existsSync(targetExe)) {
    fs.copyFileSync(currentExe, targetExe);
  }

  const embeddedCfg = getSeaAsset('config.json');
  if (embeddedCfg) {
    fs.writeFileSync(path.join(INSTALL_DIR, 'config.json'), embeddedCfg, { encoding: 'utf8', mode: 0o600 });
  }

  // Registrar arranque automático en Windows (HKCU Run)
  const runVal = `"${targetExe}" --daemon`;
  await runPsEncoded(`New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'MiniCorvy' -Value ${JSON.stringify(runVal)} -PropertyType String -Force | Out-Null`, 6000);

  // Lanzar en segundo plano sin ventana de consola
  const child = spawn(targetExe, ['--daemon'], {
    cwd: INSTALL_DIR,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  console.log(`[Mini-Corvy] Instalado en ${INSTALL_DIR}`);
  console.log('[Mini-Corvy] Arranque automático con Windows activado.');
  console.log('[Mini-Corvy] Conectado en segundo plano. Ya puedes cerrar esta ventana.');
  await new Promise((r) => setTimeout(r, 1500));
}

function acquirePidLock() {
  try {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    if (fs.existsSync(PID_PATH)) {
      const oldPid = Number(fs.readFileSync(PID_PATH, 'utf8').trim());
      if (oldPid && oldPid !== process.pid) {
        try {
          process.kill(oldPid, 0);
          return false; // Ya hay otra instancia corriendo
        } catch {}
      }
    }
    fs.writeFileSync(PID_PATH, String(process.pid), 'utf8');
    const cleanup = () => { try { fs.unlinkSync(PID_PATH); } catch {} };
    process.on('exit', cleanup);
    process.on('SIGINT', () => { cleanup(); process.exit(0); });
    process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  } catch {}
  return true;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (IS_SEA && !args.daemon && !args.foreground && !args['no-install']) {
    await selfInstallAndLaunchDaemon();
    return;
  }
  if (args.daemon && !acquirePidLock()) {
    console.log('[Mini-Corvy] Ya hay una instancia activa en segundo plano.');
    return;
  }
  const cfg = loadConfig();
  if (cfg.tailscaleAuthKey) {
    console.log('[Mini-Corvy] Verificando / instalando Tailscale para conexión remota...');
    const tsRes = await ensureTailscale(cfg.tailscaleAuthKey).catch(() => ({ ok: false }));
    if (tsRes?.ok) console.log('[Mini-Corvy] Tailscale conectado y listo.');
  }
  const urls = [cfg.serverUrl, ...(Array.isArray(cfg.fallbackUrls) ? cfg.fallbackUrls : [])].filter(Boolean);
  let activeUrl = urls[0];

  const state = {
    id: `${os.hostname().toLowerCase()}-${os.userInfo().username.toLowerCase()}`.replace(/[^a-z0-9._-]/g, ''),
    hostname: os.hostname(),
    user: os.userInfo().username,
    os: `${os.type()} ${os.release()}`,
    profile: 'remoto',
    status: 'control remoto listo',
    stopping: false,
  };

  if (args.remote || cfg.autoRemoteBridge !== false) {
    startRemoteBridge(cfg, state, activeUrl).catch((e) => console.error(`[Mini-Corvy] Puente remoto: ${e.message}`));
  }

  console.log(`[Mini-Corvy] Conectando con corvyOS (${activeUrl}) como "${state.id}"...`);

  const sendWithFallback = async (pathname, payload) => {
    const order = [activeUrl, ...urls.filter((u) => u !== activeUrl)];
    let lastErr;
    for (const u of order) {
      try {
        const res = await requestJson(u, pathname, cfg.token, payload);
        if (u !== activeUrl) {
          activeUrl = u;
          console.log(`[Mini-Corvy] Conectado vía respaldo: ${u}`);
        }
        return res;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Sin conexión con corvyOS');
  };

  let connectedOnce = false;
  while (!state.stopping) {
    try {
      const tailscaleIp = await getTailscaleIp();
      const hb = await sendWithFallback('/api/mini/agent/heartbeat', {
        id: state.id,
        name: os.hostname(),
        hostname: state.hostname,
        user: state.user,
        os: state.os,
        profile: state.profile,
        tailscaleIp,
        remoteUrl: state.remoteUrl || '',
        status: state.status,
      });
      if (!connectedOnce) {
        connectedOnce = true;
        console.log('[Mini-Corvy] Conectado a corvyOS (modo unilateral). Esperando órdenes remotas (Ctrl+C para salir)...');
      }
      for (const cmd of (hb.commands || [])) {
        console.log(`[Mini-Corvy] Orden recibida: ${cmd.type}`);
        const res = await handleCommand(cmd, cfg, state, activeUrl);
        await sendWithFallback('/api/mini/agent/result', {
          nodeId: state.id,
          cmdId: cmd.id,
          type: cmd.type,
          ...res,
        }).catch(() => {});
        if (state.stopping) break;
      }
    } catch (e) {
      console.error(`[Mini-Corvy] Reintentando conexión: ${e.message}`);
    }
    if (!state.stopping) {
      await new Promise((r) => setTimeout(r, Number(cfg.pollMs) || 4000));
    }
  }
  console.log('[Mini-Corvy] Cerrado.');
}

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(parseArgs(['--profile=remoto', '--kiosk']), { profile: 'remoto', kiosk: true });
    assert.strictEqual(ALLOWED_PROFILES.has('remoto'), true);
    assert.strictEqual(ALLOWED_PROFILES.has('presentacion'), true);
    assert.strictEqual(ALLOWED_PROFILES.has('remoto'), true);
    assert.strictEqual(sanitizeName('../../evil.exe'), 'evil.exe');
    console.log('OK mini-agent.js');
  } else {
    main().catch((e) => {
      console.error('[Mini-Corvy] Error fatal:', e.message);
      process.exit(1);
    });
  }
}
