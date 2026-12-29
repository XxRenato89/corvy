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
const { execFile, spawn, execFileSync } = require('child_process');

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
// El identificador del perfil no cambia (lo usan equipos ya instalados); el archivo va en inglés.
const PROFILE_FILES = { kiosco: 'kiosk', presentacion: 'presentation', remoto: 'remote' };

// Programa instalado en cualquiera de las carpetas de programas (aparte de src/paths.js: el agente viaja solo en el pendrive).
function findProgram(...rel) {
  const bases = [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
  return bases.filter(Boolean).map((b) => path.join(b, ...rel)).find((p) => fs.existsSync(p)) || null;
}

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

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function isValidExtOrigin(origin) {
  if (!origin) return true;
  return /^(chrome|edge|moz)-extension:\/\/[a-z0-9-]+$/i.test(String(origin).trim());
}

function extractRequestToken(req, urlObj = null, { allowQuery = false } = {}) {
  const h = req?.headers || {};
  const direct = h['x-mini-token'] || h['x-corvy-token'];
  if (direct) return String(direct).trim();
  const auth = String(h.authorization || '');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  if (allowQuery && urlObj) {
    const qTok = urlObj.searchParams.get('token');
    if (qTok) return String(qTok).trim();
  }
  return '';
}

function isAuthorizedRemoteRequest(req, remoteToken, opts = {}) {
  const expected = String(remoteToken || '').trim();
  if (expected.length < 16) return false;
  const origin = req?.headers?.origin;
  if (origin) {
    const host = String(req.headers.host || '');
    const addr = req.socket?.remoteAddress || '';
    const hasProxy = !!(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']);
    if (isValidExtOrigin(origin)) {
      if (!isLoopbackAddr(addr) || hasProxy) return false;
    } else if (!host || origin.replace(/^https?:\/\//i, '') !== host) {
      return false;
    }
  }
  return safeEq(extractRequestToken(req, opts.urlObj, { allowQuery: !!opts.allowQuery }), expected);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.status = status;
      reject(err);
    };
    req.on('data', (c) => {
      if (settled) return;
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return fail(413, `Cuerpo demasiado grande (máx ${Math.round(maxBytes / 1024)} KB).`);
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('El cuerpo JSON debe ser un objeto.');
          err.status = 400;
          return reject(err);
        }
        resolve(parsed);
      } catch {
        const err = new Error('JSON inválido.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', (e) => fail(400, e.message));
  });
}

function getOrCreateRemoteToken(dir = WORK_DIR, configuredToken = '') {
  const fromCfg = String(configuredToken || '').trim();
  if (fromCfg.length >= 16) return fromCfg;
  const fromEnv = String(process.env.MINI_CORVY_TOKEN || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  const authFile = path.join(dir, 'remote-auth.json');
  try {
    if (fs.existsSync(authFile)) {
      const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
      if (parsed.remoteToken && String(parsed.remoteToken).trim().length >= 16) {
        return String(parsed.remoteToken).trim();
      }
    }
  } catch {}
  const remoteToken = crypto.randomBytes(24).toString('hex');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(authFile, JSON.stringify({ remoteToken, createdAt: Date.now() }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {}
  return remoteToken;
}

function loadConfig(file = CONFIG_PATH, { allowStandalone = false } = {}) {
  const candidates = [file, LOCAL_CONFIG_PATH].filter(Boolean);
  let partial = null;
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (cfg.serverUrl && cfg.token) return cfg;
      if (cfg.standalone || allowStandalone) return { ...cfg, standalone: true };
      partial = cfg;
    }
  }
  const embedded = getSeaAsset('config.json');
  if (embedded) {
    const cfg = JSON.parse(embedded);
    if (cfg.serverUrl && cfg.token) return cfg;
    if (cfg.standalone || allowStandalone) return { ...cfg, standalone: true };
  }
  if (allowStandalone) return { ...(partial || {}), standalone: true, autoRemoteBridge: true };
  throw new Error(`Falta config.json en ${WORK_DIR}. Genera el .exe o paquete desde corvyOS, o inicia con --standalone.`);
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

function showScreenNotice(title, message, durationSec = 15) {
  const durSec = Math.max(2, Math.min(60, Math.round(Number(durationSec) || 15)));
  const escXml = (s) => {
    const out = String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
      .replace(/\r?\n/g, '&#x0a;');
    return out.startsWith('{') ? '{}' + out : out;
  };
  const safeTitle = escXml(String(title || 'Aviso de Corvy').slice(0, 120));
  const safeMsg = escXml(String(message || '').slice(0, 600));
  const script = `
try {
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MiniNoticeDpi {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static void EnableDpi() {
    try { if (SetProcessDpiAwareness(2) != 0) SetProcessDPIAware(); }
    catch { try { SetProcessDPIAware(); } catch {} }
  }
}
"@
[MiniNoticeDpi]::EnableDpi()
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
$xamlStr = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" SizeToContent="Height" Width="380"
        WindowStartupLocation="Manual" WindowState="Normal" ShowActivated="False">
  <Border Background="#0F172A" BorderBrush="#6366F1" BorderThickness="1.5" CornerRadius="12" Padding="18,16">
    <Border.Effect>
      <DropShadowEffect Color="Black" BlurRadius="18" ShadowDepth="4" Opacity="0.5"/>
    </Border.Effect>
    <StackPanel>
      <TextBlock Text="${safeTitle}" Foreground="#818CF8" FontFamily="Segoe UI" FontWeight="SemiBold" FontSize="15" Margin="0,0,0,6"/>
      <TextBlock Text="${safeMsg}" Foreground="#F1F5F9" FontFamily="Segoe UI" FontSize="13" TextWrapping="Wrap" Margin="0,0,0,14"/>
      <Button x:Name="BtnOk" Content="Entendido" HorizontalAlignment="Right" Padding="16,6" Background="#4F46E5" Foreground="White" BorderThickness="0" FontFamily="Segoe UI" FontWeight="SemiBold" Cursor="Hand"/>
    </StackPanel>
  </Border>
</Window>
'@
$areas = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { $_.WorkingArea })
if (-not $areas.Count) {
  $wa0 = [System.Windows.SystemParameters]::WorkArea
  $areas = @([pscustomobject]@{ Left = $wa0.Left; Top = $wa0.Top; Right = $wa0.Right; Bottom = $wa0.Bottom })
}
$windows = New-Object System.Collections.ArrayList
$state = @{ closed = $false; timer = $null }
$closeAll = {
  if ($state.closed) { return }
  $state.closed = $true
  if ($state.timer) { $state.timer.Stop() }
  foreach ($w in $windows) {
    try { $w.Close() } catch {}
  }
  [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
}
foreach ($wa in $areas) {
  [xml]$xaml = $xamlStr
  $reader = New-Object System.Xml.XmlNodeReader $xaml
  $win = [Windows.Markup.XamlReader]::Load($reader)
  $win.Tag = $wa
  $win.Left = [double]$wa.Left + 20
  $win.Top = [double]$wa.Top + 20
  $win.Add_SourceInitialized({
    param($s, $e)
    $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($s)).Handle
    [void][MiniNoticeDpi]::SetWindowPos($hwnd, [IntPtr](-1), [int]$s.Tag.Right - 400, [int]$s.Tag.Bottom - 160, 0, 0, 0x0011)
  })
  $win.Add_ContentRendered({
    param($s, $e)
    $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($s)).Handle
    $rect = New-Object MiniNoticeDpi+RECT
    [void][MiniNoticeDpi]::GetWindowRect($hwnd, [ref]$rect)
    $w = [Math]::Max(1, $rect.Right - $rect.Left)
    $h = [Math]::Max(1, $rect.Bottom - $rect.Top)
    $x = [int]$s.Tag.Right - $w - 20
    $y = [int]$s.Tag.Bottom - $h - 20
    [void][MiniNoticeDpi]::SetWindowPos($hwnd, [IntPtr](-1), $x, $y, 0, 0, 0x0011)
  })
  $btn = $win.FindName('BtnOk')
  $btn.Add_Click($closeAll)
  $win.Add_Closed($closeAll)
  [void]$windows.Add($win)
  $win.Show()
}
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(${durSec})
$timer.Add_Tick($closeAll)
$state.timer = $timer
$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()
} catch {
  $errLog = Join-Path $env:TEMP 'corvy-notice-error.log'
  "[$(Get-Date -Format o)] $_" | Out-File -FilePath $errLog -Append -Encoding utf8
}
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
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
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, pgup: 0x21, pgdn: 0x22,
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B, meta: 0x5B,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
};

const MEDIA_VK = {
  play_pause: 0xB3, next: 0xB0, prev: 0xB1, stop: 0xB2,
  vol_up: 0xAF, volume_up: 0xAF,
  vol_down: 0xAE, volume_down: 0xAE,
  mute: 0xAD, volume_mute: 0xAD,
};

const UI_REFS_PATH = path.join(WORK_DIR, 'ui-refs.json');
let lastUiSnapshot = { window: '', at: 0, items: [] };

function parseCoordsPair(raw) {
  const m = String(raw || '').trim().match(/^(-?\d+)\s*[,x]\s*(-?\d+)$/i);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

function getUiSnapshotItems() {
  if (lastUiSnapshot.items.length) return lastUiSnapshot.items;
  try {
    if (fs.existsSync(UI_REFS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(UI_REFS_PATH, 'utf8'));
      if (Array.isArray(parsed.items)) {
        lastUiSnapshot = { window: parsed.window || '', at: parsed.at || 0, items: parsed.items };
        return lastUiSnapshot.items;
      }
    }
  } catch {}
  return [];
}

function resolveUiTarget(refOrCoords) {
  if (refOrCoords && typeof refOrCoords === 'object') {
    if (refOrCoords.x !== undefined && refOrCoords.x !== null && refOrCoords.y !== undefined && refOrCoords.y !== null) {
      const nx = Math.round(Number(refOrCoords.x));
      const ny = Math.round(Number(refOrCoords.y));
      if (Number.isFinite(nx) && Number.isFinite(ny)) return { x: nx, y: ny, label: '' };
    }
    const raw = refOrCoords.ref || refOrCoords.target;
    if (raw) return resolveUiTarget(raw);
    return null;
  }
  const str = String(refOrCoords || '').trim();
  if (!str) return null;
  const pair = parseCoordsPair(str);
  if (pair) return { ...pair, label: '' };
  if (/^u\d+$/i.test(str)) {
    const hit = getUiSnapshotItems().find((i) => String(i.ref || '').toLowerCase() === str.toLowerCase());
    if (!hit) return { error: `Ref ${str} no encontrada. Ejecuta primero ui_snapshot.` };
    return { x: Math.round(Number(hit.x)), y: Math.round(Number(hit.y)), label: `${hit.type || ''} "${hit.name || ''}"`.trim() };
  }
  return null;
}

function resolveVk(token) {
  const k = String(token || '').trim().toLowerCase();
  if (KEY_VK[k] !== undefined) return KEY_VK[k];
  if (k.length === 1) {
    const code = k.toUpperCase().charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5A)) return code;
  }
  return null;
}

async function pcCursorPos() {
  const script = `
$sig = @'
[StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool GetCursorPos(out PT lpPoint);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniCur_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SetProcessDPIAware()
$pt = New-Object Win32Util.MiniCur_$([DateTime]::Now.Ticks) -ErrorAction SilentlyContinue
`;
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MiniCurReader {
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void EnableDpi() { try { if (SetProcessDpiAwareness(2) != 0) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch {} } }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out PT pt);
  public static string Read() {
    SetProcessDPIAware();
    PT p;
    if (!GetCursorPos(out p)) return "0,0";
    return p.X + "," + p.Y;
  }
}
"@
Write-Output ([MiniCurReader]::Read())`;
  void script;
  try {
    const out = await runPsEncoded(ps, 5000);
    const pair = parseCoordsPair(out) || { x: 0, y: 0 };
    return { ok: true, message: `Cursor en (${pair.x}, ${pair.y})`, data: pair };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMouseMove(x, y, refOrTarget = null) {
  const resolved = (x !== undefined && x !== null && y !== undefined && y !== null)
    ? { x: Math.round(Number(x)), y: Math.round(Number(y)) }
    : resolveUiTarget(refOrTarget);
  if (resolved?.error) return { ok: false, stderr: resolved.error };
  const nx = resolved ? Math.round(Number(resolved.x)) : NaN;
  const ny = resolved ? Math.round(Number(resolved.y)) : NaN;
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return { ok: false, stderr: 'Coordenadas inválidas' };
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniMove_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SetProcessDPIAware()
[void]$t::SetCursorPos(${nx}, ${ny})
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Cursor movido a (${nx}, ${ny})`, data: { x: nx, y: ny } };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMouseClick(x, y, button = 'left', doubleClick = false, refOrTarget = null) {
  let resolved = null;
  if (x !== undefined && x !== null && y !== undefined && y !== null) {
    const nx = Math.round(Number(x));
    const ny = Math.round(Number(y));
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return { ok: false, stderr: 'Coordenadas inválidas' };
    resolved = { x: nx, y: ny, label: '' };
  } else if (refOrTarget) {
    resolved = resolveUiTarget(refOrTarget);
    if (!resolved) return { ok: false, stderr: 'Indica una ref (u1) o coordenadas x,y válidas.' };
    if (resolved.error) return { ok: false, stderr: resolved.error };
  }
  const hasCoords = !!resolved;
  const nx = hasCoords ? resolved.x : null;
  const ny = hasCoords ? resolved.y : null;
  const btn = String(button || 'left').toLowerCase();
  const flags = btn === 'right' ? [0x08, 0x10] : btn === 'middle' ? [0x20, 0x40] : [0x02, 0x04];
  const clicks = doubleClick ? 2 : 1;
  const moveLine = hasCoords ? `[void]$t::SetCursorPos(${nx}, ${ny})\nStart-Sleep -Milliseconds 30` : '';
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniClick_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SetProcessDPIAware()
${moveLine}
for ($i = 0; $i -lt ${clicks}; $i++) {
  $t::mouse_event(${flags[0]}, 0, 0, 0, 0)
  $t::mouse_event(${flags[1]}, 0, 0, 0, 0)
  if (${clicks} -gt 1 -and $i -eq 0) { Start-Sleep -Milliseconds 60 }
}
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return {
      ok: out.includes('OK'),
      message: `Clic ${btn}${doubleClick ? ' doble' : ''}${hasCoords ? ` en (${nx}, ${ny})` : ''}${resolved?.label ? ` [${resolved.label}]` : ''}`,
      data: { button: btn, double: !!doubleClick, ...(hasCoords ? { x: nx, y: ny } : {}), ...(resolved?.label ? { label: resolved.label } : {}) },
    };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcMouseScroll(delta = null, dir = null, stepsArg = null, x = null, y = null) {
  let steps = delta !== null && delta !== undefined ? Number(delta) : NaN;
  if (!Number.isFinite(steps) || steps === 0) {
    const n = Math.max(1, Math.min(30, Number(stepsArg) || 4));
    steps = String(dir || 'down').toLowerCase() === 'up' ? n : -n;
  }
  if (!Number.isFinite(steps) || steps === 0) return { ok: false, stderr: 'Delta de scroll inválido' };
  const hasCoords = x !== null && x !== undefined && y !== null && y !== undefined && Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  const wheelData = Math.round(steps * 120);
  const moveLine = hasCoords ? `[void]$t::SetCursorPos(${Math.round(Number(x))}, ${Math.round(Number(y))})\nStart-Sleep -Milliseconds 20` : '';
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, int dwExtraInfo);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniScroll_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
[void]$t::SetProcessDPIAware()
${moveLine}
$t::mouse_event(0x0800, 0, 0, ${wheelData}, 0)
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), message: `Scroll ${steps}`, data: { delta: steps } };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcKeyType(text, raw = false, pressEnter = false) {
  const str = String(text ?? '');
  if (!str) return { ok: false, stderr: 'Falta el texto a escribir' };
  let script;
  if (raw) {
    const escaped = str.replace(/'/g, "''");
    script = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${escaped}')
${pressEnter ? "[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : ''}
Write-Output "OK"`;
  } else {
    // Pegar vía portapapeles preserva tildes, ñ y saltos de línea con cualquier distribución de teclado.
    const escaped = str.replace(/'/g, "''");
    script = `
Add-Type -AssemblyName System.Windows.Forms
$prev = Get-Clipboard -Raw -ErrorAction SilentlyContinue
Set-Clipboard -Value '${escaped}'
Start-Sleep -Milliseconds 40
[System.Windows.Forms.SendKeys]::SendWait('^v')
${pressEnter ? "Start-Sleep -Milliseconds 60; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : ''}
Start-Sleep -Milliseconds 60
if ($null -ne $prev) { Set-Clipboard -Value $prev }
Write-Output "OK"`;
  }
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: `Texto escrito (${str.length} chars)`, data: { chars: str.length, pressEnter: !!pressEnter } };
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
    return { ok: out.includes('OK'), message: `Tecla ${parts.join('+')}`, data: { keys: parts.join('+') } };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function captureScreenPngBuffer() {
  const tmpFile = path.join(os.tmpdir(), `mini-shot-${Date.now()}-${process.pid}.png`);
  const escaped = tmpFile.replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class MiniShotDpi {
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] public struct CI { public int cbSize; public int flags; public IntPtr hCursor; public PT ptScreenPos; }
  [StructLayout(LayoutKind.Sequential)] public struct II { public bool fIcon; public int xHotspot; public int yHotspot; public IntPtr hbmMask; public IntPtr hbmColor; }
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void EnableDpi() { try { if (SetProcessDpiAwareness(2) != 0) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch {} } }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out PT pt);
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CI pci);
  [DllImport("user32.dll")] public static extern IntPtr CopyIcon(IntPtr hIcon);
  [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr hIcon);
  [DllImport("user32.dll")] public static extern bool GetIconInfo(IntPtr hIcon, out II pii);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int xLeft, int yTop, IntPtr hIcon, int cxWidth, int cyHeight, int istepIfAniCur, IntPtr hbrFlickerFreeDraw, int diFlags);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr hObject);
  public static void DrawCursor(Graphics g, Rectangle bounds) {
    PT pt;
    if (!GetCursorPos(out pt)) return;
    int rx = pt.x - bounds.X, ry = pt.y - bounds.Y;
    if (rx < -32 || ry < -32 || rx > bounds.Width + 32 || ry > bounds.Height + 32) return;
    bool drawn = false;
    var ci = new CI(); ci.cbSize = Marshal.SizeOf(typeof(CI));
    if (GetCursorInfo(ref ci) && (ci.flags & 1) != 0 && ci.hCursor != IntPtr.Zero) {
      IntPtr hi = CopyIcon(ci.hCursor);
      if (hi != IntPtr.Zero) {
        try {
          II ii; int hx = 0, hy = 0;
          if (GetIconInfo(hi, out ii)) {
            hx = ii.xHotspot; hy = ii.yHotspot;
            if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
            if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
          }
          IntPtr hdc = g.GetHdc();
          try { drawn = DrawIconEx(hdc, rx - hx, ry - hy, hi, 0, 0, 0, IntPtr.Zero, 3); }
          finally { g.ReleaseHdc(hdc); }
        } finally { DestroyIcon(hi); }
      }
    }
    if (!drawn) {
      Point[] arrow = new Point[] { new Point(rx, ry), new Point(rx, ry + 18), new Point(rx + 5, ry + 14), new Point(rx + 9, ry + 21), new Point(rx + 12, ry + 19), new Point(rx + 8, ry + 12), new Point(rx + 14, ry + 12) };
      using (var b = new SolidBrush(Color.White))
      using (var p = new Pen(Color.FromArgb(15, 23, 42), 2f)) {
        g.FillPolygon(b, arrow);
        g.DrawPolygon(p, arrow);
      }
    }
  }
}
'@
[void][MiniShotDpi]::EnableDpi()
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
[MiniShotDpi]::DrawCursor($g, $bounds)
$bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output "OK"`;
  try {
    const out = await runPsEncoded(script, 12000);
    if (!out.includes('OK') || !fs.existsSync(tmpFile)) {
      throw new Error('No se pudo capturar la pantalla.');
    }
    return fs.readFileSync(tmpFile);
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
  }
}

let activeStreamState = null;

function findFfmpegExe() {
  const candidates = [
    path.join(BASE_DIR, 'ffmpeg.exe'),
    path.join(process.env.SystemDrive || 'C:', '\\ffmpeg', 'bin', 'ffmpeg.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  try {
    const out = execFileSync('where.exe', ['ffmpeg'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }).trim();
    const first = out.split(/\r?\n/).find((l) => l.trim().endsWith('.exe'));
    if (first) return first.trim();
  } catch {}
  return null;
}

function stopScreenStream() {
  if (!activeStreamState) return { ok: true, message: 'Stream ya estaba detenido.' };
  const st = activeStreamState;
  activeStreamState = null;
  try { if (st.proc && !st.proc.killed) st.proc.kill('SIGKILL'); } catch {}
  try { if (st.req && !st.req.destroyed) st.req.destroy(); } catch {}
  return { ok: true, message: 'Stream detenido.' };
}

function startScreenStream(activeUrl, token, nodeId, opts = {}) {
  stopScreenStream();
  const ffmpegExe = findFfmpegExe();
  if (!ffmpegExe) {
    return { ok: false, stderr: 'ffmpeg no encontrado en este PC. Instálalo con: winget install Gyan.FFmpeg' };
  }
  const fps = Math.max(5, Math.min(30, Number(opts.fps) || 20));
  const width = Math.max(640, Math.min(1920, Number(opts.width) || 1280));
  const quality = Math.max(2, Math.min(20, Number(opts.quality) || 6));

  const target = new URL(`/api/mini/agent/stream?nodeId=${encodeURIComponent(nodeId)}`, activeUrl);
  const mod = target.protocol === 'https:' ? https : http;
  const req = mod.request(target, {
    method: 'POST',
    headers: {
      'x-mini-token': token,
      'Content-Type': 'application/octet-stream',
    },
  });

  const ff = spawn(ffmpegExe, [
    '-f', 'gdigrab',
    '-framerate', String(fps),
    '-i', 'desktop',
    '-vf', `scale=${width}:-2`,
    '-vcodec', 'mjpeg',
    '-q:v', String(quality),
    '-f', 'mjpeg',
    'pipe:1',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  activeStreamState = { proc: ff, req };
  ff.stdout.pipe(req);

  const cleanup = () => {
    if (activeStreamState && activeStreamState.proc === ff) activeStreamState = null;
    try { if (!ff.killed) ff.kill('SIGKILL'); } catch {}
    try { if (!req.destroyed) req.destroy(); } catch {}
  };
  req.on('error', cleanup);
  req.on('close', cleanup);
  ff.on('exit', cleanup);
  ff.on('error', cleanup);

  return { ok: true, message: `Stream iniciado (${fps} fps, ${width}px)` };
}

async function pcScreenshot(activeUrl, token, nodeId, cmdId) {
  try {
    const buf = await captureScreenPngBuffer();
    if (activeUrl && token) {
      const q = `nodeId=${encodeURIComponent(nodeId)}&cmdId=${encodeURIComponent(cmdId || '')}`;
      const uploaded = await uploadBinary(activeUrl, `/api/mini/agent/screenshot?${q}`, token, buf, 'image/png');
      return {
        ok: true,
        message: `Captura enviada (${uploaded.filename})`,
        stdout: uploaded.path || '',
        data: { path: uploaded.path, filename: uploaded.filename, size: buf.length },
      };
    }
    return {
      ok: true,
      message: `Captura lista (${Math.round(buf.length / 1024)} KB)`,
      data: { mime: 'image/png', size: buf.length, imageBase64: buf.toString('base64') },
    };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function pcWindowsList() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public struct MINI_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class MiniWinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out MINI_RECT r);
  public static List<object[]> List() {
    var outList = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256);
      if (GetWindowText(h, sb, 256) <= 0) return true;
      MINI_RECT r; GetWindowRect(h, out r);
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
$screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{e={ -not $_.Primary }}, @{e={ $_.Bounds.X }})
$list = foreach ($row in [MiniWinEnum]::List()) {
  $pidVal = [int]$row[0]
  $proc = ''
  try { $proc = (Get-Process -Id $pidVal -ErrorAction Stop).ProcessName } catch {}
  if ($proc -match '^(shellexperiencehost|searchhost|lockapp|dwm|textinputhost|applicationframehost)$') { continue }
  $cx = [int]($row[3] + $row[5] / 2)
  $cy = [int]($row[4] + $row[6] / 2)
  $mon = 1
  for ($i = 0; $i -lt $screens.Count; $i++) {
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
$list | ConvertTo-Json -Compress`;
  try {
    const out = await runPsEncoded(script, 10000);
    if (!out) return { ok: true, message: 'Sin ventanas visibles.', stdout: '[]', data: { windows: [] } };
    let parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) parsed = [parsed];
    const list = parsed.map((p) => ({
      pid: p.pid,
      hwnd: p.hwnd || 0,
      process: p.process || '',
      title: p.title || '',
      monitor: p.monitor || 1,
      x: p.x || 0,
      y: p.y || 0,
      w: p.w || 0,
      h: p.h || 0,
    }));
    const summary = list.map((w) => `[${w.pid}] (M${w.monitor}) ${w.process}: ${w.title}`).join('\n');
    return { ok: true, message: `${list.length} ventanas visibles:\n${summary}`, stdout: summary, data: { windows: list } };
  } catch (e) {
    return { ok: false, stderr: e.message };
  }
}

async function resolveTargetWindow(payload = {}) {
  const rawTarget = payload.target ?? payload.pid ?? payload.hwnd ?? payload.title;
  if (rawTarget === undefined || rawTarget === null || String(rawTarget).trim() === '') return null;
  const r = await pcWindowsList();
  const list = r.data?.windows || [];
  if (Number(payload.hwnd) > 0) {
    const h = Number(payload.hwnd);
    return list.find((w) => w.hwnd === h) || { pid: Number(payload.pid) || 0, hwnd: h };
  }
  if (/^\d+$/.test(String(rawTarget).trim())) {
    const n = Number(rawTarget);
    return list.find((w) => w.pid === n || w.hwnd === n) || { pid: n, hwnd: 0 };
  }
  const q = String(rawTarget).toLowerCase().trim();
  return list.find((w) => w.process.toLowerCase() === q)
    || list.find((w) => `${w.title} ${w.process}`.toLowerCase().includes(q))
    || null;
}

async function pcWindowAction(action, payload = {}) {
  const win = await resolveTargetWindow(payload);
  if (!win) return { ok: false, stderr: 'No encontré la ventana indicada.' };
  const pid = Number(win.pid) || 0;
  const hwnd = Number(win.hwnd) || 0;
  if (action === 'focus') {
    const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
'@
$t = Add-Type -MemberDefinition $sig -Name "MiniFocus_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$h = [IntPtr]::new(${hwnd})
if ($h -eq [IntPtr]::Zero -and ${pid} -gt 0) {
  $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
  if ($p) { $h = $p.MainWindowHandle }
}
if ($h -ne [IntPtr]::Zero) {
  $t::keybd_event(0x12, 0, 0, 0); $t::keybd_event(0x12, 0, 2, 0)
  [void]$t::ShowWindowAsync($h, 9)
  [void]$t::SetForegroundWindow($h)
  Write-Output "OK"
} else { Write-Output "NOT_FOUND" }`;
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: out.includes('OK') ? `Ventana ${pid || hwnd} enfocada` : 'Ventana no encontrada', data: { pid, hwnd } };
  }
  if (action === 'close') {
    if (!pid) return { ok: false, stderr: 'No pude resolver el PID de la ventana.' };
    const script = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow(); Write-Output "OK" } else { Write-Output "NOT_FOUND" }`;
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), message: out.includes('OK') ? `Ventana ${pid} cerrada` : 'Ventana no encontrada', data: { pid } };
  }
  if (action === 'move') {
    const rawMode = String(payload.mode ?? payload.monitor ?? 'monitor1').trim().toLowerCase();
    const numMon = /^\d+$/.test(rawMode) ? Number(rawMode) : (/^(?:monitor|m)(\d+)$/.test(rawMode) ? Number(rawMode.match(/(\d+)$/)[1]) : null);
    const custom = rawMode.match(/^(-?\d+),(-?\d+),(\d+),(\d+)$/);
    const safeMode = rawMode.replace(/'/g, "''");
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
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
$h = [IntPtr]::new(${hwnd})
if ($h -eq [IntPtr]::Zero -and ${pid} -gt 0) {
  $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
  if ($p) { $h = $p.MainWindowHandle }
}
if ($h -eq [IntPtr]::Zero) { Write-Output "NOT_FOUND"; exit }
$screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{e={ -not $_.Primary }}, @{e={ $_.Bounds.X }})
$mode = '${safeMode}'
if ($mode -eq 'min') { [void][MiniMover]::ShowWindow($h, 6); Write-Output "OK"; exit }
if ($mode -eq 'max') { [void][MiniMover]::ShowWindow($h, 3); Write-Output "OK"; exit }
$max = [MiniMover]::IsZoomed($h)
[void][MiniMover]::ShowWindow($h, 9)
Start-Sleep -Milliseconds 60
${custom
  ? `[void][MiniMover]::MoveWindow($h, ${custom[1]}, ${custom[2]}, ${custom[3]}, ${custom[4]}, $true)`
  : numMon !== null
    ? `if (${numMon} -lt 1 -or ${numMon} -gt $screens.Count) { Write-Output "NO_MONITOR"; exit }
$a = $screens[${numMon} - 1].WorkingArea
$r = New-Object MiniMover+RECT
[void][MiniMover]::GetWindowRect($h, [ref]$r)
$w = [Math]::Min([Math]::Max(300, $r.Right - $r.Left), $a.Width)
$hh = [Math]::Min([Math]::Max(200, $r.Bottom - $r.Top), $a.Height)
[void][MiniMover]::MoveWindow($h, $a.X + [int](($a.Width - $w) / 2), $a.Y + [int](($a.Height - $hh) / 2), $w, $hh, $true)
if ($max) { [void][MiniMover]::ShowWindow($h, 3) }`
    : `$a = $screens[0].WorkingArea
if ($mode -eq 'left') { [void][MiniMover]::MoveWindow($h, $a.X, $a.Y, [int]($a.Width / 2), $a.Height, $true) }
elseif ($mode -eq 'right') { [void][MiniMover]::MoveWindow($h, $a.X + [int]($a.Width / 2), $a.Y, [int]($a.Width / 2), $a.Height, $true) }
elseif ($mode -eq 'center') { $w = [int]($a.Width * 0.72); $hh = [int]($a.Height * 0.8); [void][MiniMover]::MoveWindow($h, $a.X + [int](($a.Width - $w) / 2), $a.Y + [int](($a.Height - $hh) / 2), $w, $hh, $true) }
else { Write-Output "BAD_MODE"; exit }`
}
[void][MiniMover]::SetForegroundWindow($h)
Write-Output "OK"`;
    const out = await runPsEncoded(script, 10000);
    return {
      ok: out.includes('OK'),
      message: out.includes('OK') ? `Ventana ${pid || hwnd} movida (${rawMode})` : out,
      data: { pid, hwnd, mode: rawMode },
    };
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
    const exe = findProgram('Tailscale', 'tailscale.exe') || 'tailscale';
    execFile(exe, ['ip', '-4'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const ip = String(stdout || '').trim().split(/\r?\n/)[0];
      resolve(/^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null);
    });
  });
}

function findBrowserExe(preferred = '') {
  const pref = String(preferred || '').toLowerCase().trim();
  const chrome = () => findProgram('Google', 'Chrome', 'Application', 'chrome.exe');
  const brave = () => findProgram('BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
  const edge = () => findProgram('Microsoft', 'Edge', 'Application', 'msedge.exe');
  if (pref.includes('brave')) return brave() || chrome() || edge();
  if (pref.includes('edge')) return edge() || chrome() || brave();
  if (pref.includes('chrome')) return chrome() || brave() || edge();
  return chrome() || brave() || edge();
}

function openBrowserUrl(url = '', kiosk = false, browser = '') {
  const raw = String(url || '').trim();
  const cleanUrl = raw || 'https://www.google.com';
  const exe = findBrowserExe(browser);
  if (exe) {
    try {
      const args = kiosk ? ['--kiosk', '--autoplay-policy=no-user-gesture-required', cleanUrl] : [cleanUrl];
      const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true, stdout: `Abierto en ${path.basename(exe)}: ${cleanUrl}` };
    } catch {}
  }
  try {
    const child = spawn('explorer.exe', [cleanUrl], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return { ok: true, stdout: `Abierto con explorer: ${cleanUrl}` };
  } catch (e) {
    return { ok: false, stderr: e.message || 'No pude abrir el navegador.' };
  }
}

function openLocalApp(appName = '', args = []) {
  const q = String(appName || '').trim();
  if (!q) return { ok: false, stderr: 'Falta el nombre o ruta de la aplicación.' };
  const low = q.toLowerCase();
  const known = {
    chrome: () => findBrowserExe('chrome'),
    brave: () => findBrowserExe('brave'),
    edge: () => findBrowserExe('edge'),
    navegador: () => findBrowserExe(''),
    browser: () => findBrowserExe(''),
    explorer: () => 'explorer.exe',
    explorador: () => 'explorer.exe',
    notepad: () => 'notepad.exe',
    bloc: () => 'notepad.exe',
    calc: () => 'calc.exe',
    calculadora: () => 'calc.exe',
    cmd: () => 'cmd.exe',
    powershell: () => 'powershell.exe',
    code: () => findProgram('Microsoft VS Code', 'Code.exe'),
    vscode: () => findProgram('Microsoft VS Code', 'Code.exe'),
    antigravity: () => findProgram('Antigravity', 'Antigravity.exe'),
    discord: () => findProgram('Discord', 'Update.exe'),
  };
  let target = known[low] ? known[low]() : null;
  let spawnArgs = Array.isArray(args) ? args.map(String) : [];
  if (low === 'discord' && target && target.toLowerCase().endsWith('update.exe')) {
    spawnArgs = ['--processStart', 'Discord.exe', ...spawnArgs];
  }
  if (!target) target = q;
  try {
    const child = spawn(target, spawnArgs, { detached: true, stdio: 'ignore', windowsHide: false, shell: !fs.existsSync(target) });
    child.unref();
    return { ok: true, message: `Aplicación abierta: ${q}`, stdout: target };
  } catch (e) {
    return { ok: false, stderr: e.message || `No pude abrir ${q}.` };
  }
}

async function executeProfile(name, cfg, extra = {}) {
  const clean = String(name || '').toLowerCase().trim();
  if (!ALLOWED_PROFILES.has(clean)) {
    return { ok: false, stderr: `Perfil desconocido: ${name}` };
  }
  let script = path.join(PROFILES_DIR, `${PROFILE_FILES[clean]}.ps1`);
  const previous = path.join(PROFILES_DIR, `${clean}.ps1`);
  if (!fs.existsSync(script) && fs.existsSync(previous)) script = previous; // instalado con el nombre anterior
  if (!fs.existsSync(script)) {
    const asset = getSeaAsset(`profiles/${PROFILE_FILES[clean]}.ps1`);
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

const EXT_BRIDGE_PORT = 4323;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
let miniExtBridge = null;

function isLoopbackAddr(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function encodeWsFrame(opcode, data = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

function parseWsFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b1 = buf[offset];
    const b2 = buf[offset + 1];
    const fin = (b1 & 0x80) !== 0;
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskBytes = masked ? 4 : 0;
    if (pos + maskBytes + len > buf.length) break;
    let payload = buf.subarray(pos + maskBytes, pos + maskBytes + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const out = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
      payload = out;
    }
    frames.push({ fin, opcode, payload });
    offset = pos + maskBytes + len;
  }
  return { frames, rest: buf.subarray(offset) };
}

function createMiniExtBridge(portOrOpts = EXT_BRIDGE_PORT) {
  const opts = typeof portOrOpts === 'object' && portOrOpts ? portOrOpts : { port: portOrOpts };
  const listenPort = opts.port !== undefined ? Number(opts.port) : EXT_BRIDGE_PORT;
  const extToken = String(opts.extToken || '').trim();
  const autoLaunch = opts.autoLaunch !== false;
  const quiet = !!opts.quiet;

  const clients = new Map();
  const tabOwner = new Map();
  const eventListeners = new Set();
  if (typeof opts.onEvent === 'function') eventListeners.add(opts.onEvent);
  let seq = 1;
  let connSeq = 1;
  let launchingPromise = null;

  const onEvent = (fn) => {
    if (typeof fn === 'function') eventListeners.add(fn);
    return () => eventListeners.delete(fn);
  };

  const dropConn = (conn, reason = 'Extensión desconectada') => {
    if (clients.get(conn.id) === conn) clients.delete(conn.id);
    for (const [tid, cid] of tabOwner.entries()) {
      if (cid === conn.id) tabOwner.delete(tid);
    }
    try { conn.socket.destroy(); } catch {}
    for (const [id, p] of conn.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
      conn.pending.delete(id);
    }
  };

  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'mini-corvy-ext', clients: clients.size }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    try {
      const urlObj = new URL(req.url, `http://127.0.0.1:${listenPort || EXT_BRIDGE_PORT}`);
      const addr = req.socket?.remoteAddress || '';
      const hasProxy = !!(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']);
      if (urlObj.pathname !== '/ws/ext' || !isLoopbackAddr(addr) || hasProxy || !isValidExtOrigin(req.headers.origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (extToken) {
        const provided = urlObj.searchParams.get('token') || extractRequestToken(req);
        if (!safeEq(provided, extToken)) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
      socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'));

      const rawId = urlObj.searchParams.get('clientId');
      const clientId = rawId ? String(rawId).slice(0, 64) : `mini-${connSeq++}`;
      const prev = rawId ? clients.get(clientId) : null;
      if (prev) dropConn(prev, 'Reconexión de extensión');

      const conn = {
        id: clientId,
        socket,
        browser: String(urlObj.searchParams.get('browser') || 'Chromium'),
        connectedAt: new Date().toISOString(),
        lastSeen: Date.now(),
        activeTab: null,
        pending: new Map(),
      };
      clients.set(clientId, conn);

      let acc = Buffer.alloc(0);
      let partial = null;
      socket.on('data', (chunk) => {
        acc = Buffer.concat([acc, chunk]);
        const { frames, rest } = parseWsFrames(acc);
        acc = rest;
        for (const f of frames) {
          conn.lastSeen = Date.now();
          if (f.opcode === 0x8) { dropConn(conn, 'Extensión cerrada'); return; }
          if (f.opcode === 0x9) { try { socket.write(encodeWsFrame(0xA, f.payload)); } catch {} continue; }
          let text = null;
          if (f.opcode === 0x1 && f.fin) text = f.payload;
          else if (f.opcode === 0x1) { partial = [f.payload]; continue; }
          else if (f.opcode === 0x0 && partial) {
            partial.push(f.payload);
            if (!f.fin) continue;
            text = Buffer.concat(partial);
            partial = null;
          }
          if (!text) continue;
          let msg;
          try { msg = JSON.parse(text.toString('utf8')); } catch { continue; }
          if (msg.type === 'hello' || msg.type === 'ping') {
            if (msg.browser) conn.browser = String(msg.browser);
            if (msg.activeTab) {
              conn.activeTab = msg.activeTab;
              if (msg.activeTab.id) tabOwner.set(msg.activeTab.id, conn.id);
            }
            // Responde pong para mantener activo el service worker MV3 sin depender de Corvy completo.
            try { socket.write(encodeWsFrame(0x1, JSON.stringify({ type: 'pong', t: Date.now() }))); } catch {}
          } else if (msg.type === 'event' && msg.event) {
            for (const fn of eventListeners) {
              try { fn(msg.event, msg.data || {}, conn); } catch {}
            }
          } else if (msg.type === 'res' && msg.id && conn.pending.has(msg.id)) {
            const p = conn.pending.get(msg.id);
            conn.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.ok) p.resolve(msg.data);
            else p.reject(new Error(msg.error || 'Error en extensión'));
          }
        }
      });
      socket.on('close', () => dropConn(conn));
      socket.on('error', () => dropConn(conn));
    } catch {
      try { socket.destroy(); } catch {}
    }
  });

  const ready = new Promise((resolve) => {
    server.once('listening', () => {
      const boundPort = server.address()?.port || listenPort;
      if (!quiet) console.log(`[Mini-Corvy] Puente extensión escuchando en 127.0.0.1:${boundPort}`);
      resolve({ ok: true, port: boundPort });
    });
    server.on('error', (e) => {
      if (!quiet) console.error(`[Mini-Corvy] Puente extensión (${listenPort}): ${e.message}`);
      resolve({ ok: false, error: e.message });
    });
  });
  server.listen(listenPort, '127.0.0.1');

  function execOn(conn, action, params = {}, timeoutMs = 15000) {
    const id = `m-${seq++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        reject(new Error(`Timeout esperando respuesta de la extensión (${action}).`));
      }, timeoutMs);
      conn.pending.set(id, { resolve, reject, timer });
      try {
        conn.socket.write(encodeWsFrame(0x1, JSON.stringify({ type: 'req', id, action, params })));
      } catch (e) {
        clearTimeout(timer);
        conn.pending.delete(id);
        reject(e);
      }
    }).then((res) => {
      if (res && typeof res === 'object') {
        if (res.id) tabOwner.set(res.id, conn.id);
        if (res.tabId) tabOwner.set(res.tabId, conn.id);
      }
      return res;
    });
  }

  function pickConn(params = {}) {
    const list = Array.from(clients.values());
    if (!list.length) return null;
    if (params.browser) {
      const b = String(params.browser).toLowerCase();
      const hit = list.find((c) => c.browser.toLowerCase().includes(b));
      if (hit) return hit;
    }
    if (params.tabId && tabOwner.has(Number(params.tabId))) {
      const owner = clients.get(tabOwner.get(Number(params.tabId)));
      if (owner) return owner;
    }
    return list.sort((a, b) => b.lastSeen - a.lastSeen)[0];
  }

  async function launchBrowser(initialUrl) {
    if (clients.size) return { ok: true, alreadyConnected: true };
    if (launchingPromise) return launchingPromise;
    const exe = findBrowserExe();
    if (!exe) return { ok: false, error: 'No encontré Chrome, Brave ni Edge instalado.' };
    launchingPromise = (async () => {
      try {
        const args = initialUrl ? [initialUrl] : [];
        const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
        child.unref();
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          if (clients.size > 0) return { ok: true, launched: path.basename(exe) };
          await new Promise((r) => setTimeout(r, 250));
        }
        return { ok: clients.size > 0, launched: path.basename(exe) };
      } finally {
        launchingPromise = null;
      }
    })();
    return launchingPromise;
  }

  async function sendAction(action, params = {}, timeoutMs = 15000) {
    if (!clients.size && autoLaunch) {
      await launchBrowser().catch(() => {});
    }
    if (!clients.size) {
      throw new Error('Extensión no conectada a Mini-Corvy.');
    }
    if (action === 'tabs' && !params.browser) {
      const all = await Promise.all(Array.from(clients.values()).map(async (conn) => {
        try {
          const rows = await execOn(conn, 'tabs', params, timeoutMs);
          for (const t of rows || []) {
            if (t.id) tabOwner.set(t.id, conn.id);
            t.browser = conn.browser;
          }
          return rows || [];
        } catch {
          return [];
        }
      }));
      return all.flat();
    }
    const conn = pickConn(params);
    if (!conn) throw new Error('Extensión no conectada a Mini-Corvy.');
    return execOn(conn, action, params, timeoutMs);
  }

  function reapStale(now = Date.now(), maxIdleMs = 95000) {
    for (const conn of Array.from(clients.values())) {
      if (now - conn.lastSeen > maxIdleMs) dropConn(conn, 'Sin señal de la extensión');
    }
  }
  const reapTimer = setInterval(() => reapStale(), 30000);
  reapTimer.unref();

  function status() {
    const list = Array.from(clients.values());
    const latest = list.sort((a, b) => b.lastSeen - a.lastSeen)[0] || null;
    const mapped = list.map((c) => ({ id: c.id, browser: c.browser, connectedAt: c.connectedAt, activeTab: c.activeTab }));
    return {
      connected: list.length > 0,
      browser: latest?.browser || null,
      browsers: mapped,
      clients: mapped,
      connectedAt: latest?.connectedAt || null,
      activeTab: latest?.activeTab || null,
      port: server.address()?.port || listenPort,
    };
  }

  return {
    ready,
    port: () => server.address()?.port || listenPort,
    sendAction,
    exec: sendAction,
    launchBrowser,
    reapStale,
    onEvent,
    status,
    close: () => new Promise((resolve) => {
      clearInterval(reapTimer);
      for (const c of Array.from(clients.values())) dropConn(c, 'Cerrando Mini-Corvy');
      try { server.close(() => resolve()); } catch { resolve(); }
    }),
  };
}

async function handleCommand(cmd, cfg, state, activeUrl, ctx = {}) {
  const p = cmd.payload || {};
  const extBridge = ctx.extBridge || miniExtBridge;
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
    const targetUrl = String(p.url || 'https://www.google.com').trim();
    if (!p.kiosk && extBridge && extBridge.status().connected) {
      try {
        const data = await extBridge.sendAction('open', { url: targetUrl }, 10000);
        return { ok: true, message: 'URL abierta en navegador (extensión).', stdout: JSON.stringify(data), data };
      } catch {}
    }
    const r = openBrowserUrl(targetUrl, !!p.kiosk, p.browser || '');
    return { ...r, message: r.ok ? (r.stdout || 'Navegador abierto.') : r.stderr };
  }
  if (cmd.type === 'open_app') {
    return openLocalApp(p.app || p.name || p.path || '', p.args);
  }
  if (cmd.type === 'ask') {
    return runAskCommand(p.text || p.prompt || p.message || '', cfg, state, activeUrl, { extBridge });
  }
  if (cmd.type === 'notify') {
    showScreenNotice(p.title || 'Aviso de Corvy', p.message || '', p.durationSec || 15);
    return { ok: true, message: 'Aviso mostrado en pantalla.' };
  }
  if (cmd.type === 'receive_file') {
    const transferId = String(p.transferId || '').trim();
    if (!transferId) return { ok: false, stderr: 'Falta transferId.' };
    if (!activeUrl || !cfg.token) return { ok: false, stderr: 'receive_file requiere conexión con corvyOS principal.' };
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
  if (cmd.type === 'mouse_move') return pcMouseMove(p.x, p.y, p.ref || p.target);
  if (cmd.type === 'mouse_click') return pcMouseClick(p.x, p.y, p.button || (p.right ? 'right' : 'left'), !!(p.double || p.doubleClick), p.ref || p.target);
  if (cmd.type === 'mouse_drag') return pcMouseDrag(p.x1, p.y1, p.x2, p.y2);
  if (cmd.type === 'mouse_scroll') return pcMouseScroll(p.delta, p.dir, p.steps, p.x, p.y);
  if (cmd.type === 'cursor_pos') return pcCursorPos();
  if (cmd.type === 'key_type') return pcKeyType(p.text, p.raw, !!(p.enter || p.pressEnter));
  if (cmd.type === 'key_press') return pcKeyPress(p.keys || p.key);
  if (cmd.type === 'ui_snapshot') return pcUiSnapshot(p.pid ?? p.target);
  if (cmd.type === 'screenshot') return pcScreenshot(activeUrl, cfg.token, state.id, cmd.id);
  if (cmd.type === 'stream_start') return startScreenStream(activeUrl, cfg.token, state.id, p);
  if (cmd.type === 'stream_stop') return stopScreenStream();
  if (cmd.type === 'windows_list') return pcWindowsList();
  if (cmd.type === 'window_focus') return pcWindowAction('focus', p);
  if (cmd.type === 'window_close') return pcWindowAction('close', p);
  if (cmd.type === 'window_move') return pcWindowAction('move', p);
  if (cmd.type === 'pc') return handlePcAction(p.action, p.params && typeof p.params === 'object' ? p.params : p, { activeUrl, token: cfg.token, nodeId: state.id });
  if (cmd.type === 'remote_tunnel') {
    const bridge = await startRemoteBridge(cfg, state, activeUrl, { extBridge, tunnel: true });
    return { ok: true, message: `Puente remoto activo: ${bridge.url || bridge.tailscaleUrl || bridge.localUrl}`, stdout: JSON.stringify({ url: bridge.url, tailscaleUrl: bridge.tailscaleUrl, localUrl: bridge.localUrl }) };
  }
  if (cmd.type === 'clipboard_get') return pcClipboardGet();
  if (cmd.type === 'clipboard_set') return pcClipboardSet(p.text);
  if (cmd.type === 'media_key') return pcMediaKey(p.key);
  if (cmd.type === 'power') return pcPower(p.action);
  if (cmd.type === 'browser') {
    if (!extBridge) return { ok: false, stderr: 'Puente de extensión no iniciado.' };
    if (!p.action) {
      const st = extBridge.status();
      return { ok: true, message: 'Estado extensión', stdout: JSON.stringify(st), data: st };
    }
    try {
      const data = await extBridge.sendAction(String(p.action), p.params || {}, Number(p.timeoutMs) || 15000);
      return { ok: true, message: `browser:${p.action}`, stdout: JSON.stringify(data), data };
    } catch (e) {
      return { ok: false, stderr: e.message };
    }
  }
  if (cmd.type === 'status') {
    const freeMb = Math.round(os.freemem() / 1024 / 1024);
    const totalMb = Math.round(os.totalmem() / 1024 / 1024);
    const tsIp = await getTailscaleIp();
    const ext = extBridge ? extBridge.status() : { connected: false, clients: [] };
    return {
      ok: true,
      message: `RAM libre ${freeMb}/${totalMb} MB · Perfil: ${state.profile}${tsIp ? ` · Tailscale: ${tsIp}` : ''} · Extensión: ${ext.connected ? 'conectada' : 'sin conexión'}`,
      stdout: JSON.stringify({ freeMb, totalMb, profile: state.profile, tailscaleIp: tsIp, extConnected: ext.connected, browsers: ext.browsers || [] }),
      data: { freeMb, totalMb, profile: state.profile, tailscaleIp: tsIp, ext },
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

let miniDaemonProc = null;
let miniDaemonRl = null;
let miniDaemonSeq = 0;
const miniDaemonPending = new Map();

function findMiniDaemonExe() {
  const candidates = [
    path.join(BASE_DIR, 'corvy-daemon.exe'),
    path.join(WORK_DIR, 'corvy-daemon.exe'),
    path.join(ROOT, '..', 'data', 'bin', 'corvy-daemon.exe')
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function callMiniDaemon(cmd, args = {}, timeoutMs = 10000) {
  const exe = findMiniDaemonExe();
  if (!exe) return Promise.resolve(null);
  if (!miniDaemonProc || miniDaemonProc.killed) {
    const readline = require('readline');
    miniDaemonProc = spawn(exe, ['--stdio'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    miniDaemonRl = readline.createInterface({ input: miniDaemonProc.stdout, crlfDelay: Infinity });
    miniDaemonRl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const entry = miniDaemonPending.get(msg.id);
      if (!entry) return;
      miniDaemonPending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    });
    miniDaemonProc.on('exit', () => {
      miniDaemonProc = null;
      try { miniDaemonRl?.close(); } catch {}
      for (const [, entry] of miniDaemonPending) {
        clearTimeout(entry.timer);
        entry.resolve(null);
      }
      miniDaemonPending.clear();
    });
  }
  return new Promise((resolve) => {
    const id = `m${++miniDaemonSeq}`;
    const timer = setTimeout(() => {
      miniDaemonPending.delete(id);
      resolve(null);
    }, timeoutMs);
    miniDaemonPending.set(id, { resolve, timer });
    try {
      miniDaemonProc.stdin.write(JSON.stringify({ id, cmd, args }) + '\n', 'utf8');
    } catch {
      clearTimeout(timer);
      miniDaemonPending.delete(id);
      resolve(null);
    }
  });
}

async function handlePcAction(action, params = {}, ctx = {}) {
  const act = String(action || '').trim().toLowerCase();
  const p = params && typeof params === 'object' ? params : {};
  if (!act) return { ok: false, stderr: 'Falta action de escritorio.' };

  // Ruta rápida nativa con corvy-daemon.exe (0 PowerShell) si está disponible junto a Mini-Corvy.
  const daemonMap = {
    windows: ['windows', {}],
    windows_list: ['windows', {}],
    focus: ['focus', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '' }],
    window_focus: ['focus', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '' }],
    close: ['close', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '', force: !!p.force }],
    window_close: ['close', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '', force: !!p.force }],
    move: ['move', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '', mode: p.mode || p.monitor || 'monitor1' }],
    window_move: ['move', { pid: p.pid, hwnd: p.hwnd, query: p.target || p.title || '', mode: p.mode || p.monitor || 'monitor1' }],
    snapshot: ['snapshot_ui', { pid: p.pid, hwnd: p.hwnd, query: p.target || '' }],
    ui_snapshot: ['snapshot_ui', { pid: p.pid, hwnd: p.hwnd, query: p.target || '' }],
    clipboard_get: ['clipboard_get', {}],
    clipboard_set: ['clipboard_set', { text: p.text || '' }],
    media_key: ['media', { key: p.key || 'play_pause', steps: p.steps || 1 }],
    ocr_screen: ['ocr_screen', { query: p.query || '', target: p.target || '' }],
    ocr_click: ['ocr_click', { query: p.query || '', target: p.target || '', button: p.button || 'left', double: !!p.double }],
    composite: ['composite', { steps: p.steps || [], stopOnError: p.stopOnError !== false }]
  };
  if (daemonMap[act]) {
    const [dCmd, dArgs] = daemonMap[act];
    const dr = await callMiniDaemon(dCmd, dArgs).catch(() => null);
    if (dr && dr.ok !== undefined) {
      return dr.ok ? { ok: true, data: dr } : { ok: false, stderr: dr.error || 'Error en daemon' };
    }
  }
  if (act === 'windows' || act === 'windows_list') return pcWindowsList();
  if (act === 'focus' || act === 'window_focus') return pcWindowAction('focus', p);
  if (act === 'close' || act === 'window_close') return pcWindowAction('close', p);
  if (act === 'move' || act === 'window_move') return pcWindowAction('move', p);
  if (act === 'snapshot' || act === 'ui_snapshot') return pcUiSnapshot(p.pid ?? p.target);
  if (act === 'click' || act === 'mouse_click') {
    const btn = p.button || (p.right ? 'right' : 'left');
    return pcMouseClick(p.x, p.y, btn, !!(p.double || p.doubleClick), p.ref ?? p.target);
  }
  if (act === 'move_cursor' || act === 'mouse_move') return pcMouseMove(p.x, p.y, p.ref ?? p.target);
  if (act === 'drag' || act === 'mouse_drag') {
    const c1 = p.from ? parseCoordsPair(p.from) : null;
    const c2 = p.to ? parseCoordsPair(p.to) : null;
    return pcMouseDrag(c1 ? c1.x : p.x1, c1 ? c1.y : p.y1, c2 ? c2.x : p.x2, c2 ? c2.y : p.y2);
  }
  if (act === 'type' || act === 'key_type') return pcKeyType(p.text, !!p.raw, !!(p.enter || p.pressEnter));
  if (act === 'hotkey' || act === 'key_press') return pcKeyPress(p.combo || p.keys || p.key);
  if (act === 'scroll' || act === 'mouse_scroll') return pcMouseScroll(p.delta, p.dir, p.steps, p.x, p.y);
  if (act === 'cursor_pos') return pcCursorPos();
  if (act === 'screenshot') return pcScreenshot(ctx.activeUrl || '', ctx.token || '', ctx.nodeId || '', '');
  if (act === 'clipboard_get') return pcClipboardGet();
  if (act === 'clipboard_set') return pcClipboardSet(p.text);
  if (act === 'media_key') return pcMediaKey(p.key);
  if (act === 'power') return pcPower(p.action);
  if (act === 'sleep' || act === 'wait_ms') {
    const ms = Math.min(15000, Math.max(0, Number(p.ms ?? p.duration ?? 300) || 0));
    await new Promise((r) => setTimeout(r, ms));
    return { ok: true, data: { sleptMs: ms } };
  }
  if (act === 'composite' || act === 'batch') {
    const steps = Array.isArray(p.steps) ? p.steps : [];
    const stopOnError = p.stopOnError !== false;
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i] && typeof steps[i] === 'object' ? steps[i] : {};
      const stepAction = String(step.action || '').trim();
      const stepParams = step.params && typeof step.params === 'object' ? step.params : step;
      const r = await handlePcAction(stepAction, stepParams, ctx);
      results.push({ index: i, action: stepAction, ok: r.ok !== false, data: r.data, stderr: r.stderr });
      if (r.ok === false && stopOnError) {
        return { ok: false, stderr: r.stderr || `Fallo en paso ${i} (${stepAction})`, data: { completed: i, total: steps.length, results } };
      }
    }
    return { ok: true, data: { completed: results.length, total: steps.length, results } };
  }
  return { ok: false, stderr: `Acción de escritorio no soportada: ${act}` };
}

async function pcUiSnapshot(pidOrTarget) {
  let pNum = Number(pidOrTarget) || 0;
  let hwnd = 0;
  if (!pNum && pidOrTarget !== undefined && pidOrTarget !== null && String(pidOrTarget).trim() !== '') {
    const win = await resolveTargetWindow({ target: pidOrTarget });
    if (win) {
      pNum = Number(win.pid) || 0;
      hwnd = Number(win.hwnd) || 0;
    }
  }
  const ps = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MiniFg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }
"@
$root = $null
${hwnd > 0
  ? `$root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new(${hwnd}))`
  : pNum > 0
    ? `$p = Get-Process -Id ${pNum} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle) }`
    : `$fg = [MiniFg]::GetForegroundWindow(); if ($fg -ne [IntPtr]::Zero) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg) }`
}
if (-not $root) { Write-Output '{"window":"","items":[]}'; exit 0 }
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
    let parsed = { window: '', items: [] };
    try {
      const obj = JSON.parse(out || '{}');
      parsed = { window: String(obj.window || ''), items: Array.isArray(obj.items) ? obj.items : [] };
    } catch {}
    lastUiSnapshot = { window: parsed.window, at: Date.now(), items: parsed.items };
    try {
      fs.mkdirSync(path.dirname(UI_REFS_PATH), { recursive: true });
      fs.writeFileSync(UI_REFS_PATH, JSON.stringify(lastUiSnapshot, null, 2), 'utf8');
    } catch {}
    return { ok: true, message: 'Snapshot UI listo', stdout: out, data: lastUiSnapshot };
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
  ];
  return candidates.find((p) => fs.existsSync(p)) || findProgram('cloudflared', 'cloudflared.exe');
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
    }
  }
  return null;
}

function normalizeAskText(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

async function runAskCommand(rawText, cfg, state, activeUrl, ctx = {}) {
  const text = String(rawText || '').trim();
  const norm = normalizeAskText(text);
  if (!norm) return { ok: false, message: 'Falta el pedido para Mini-Corvy.' };

  if (/\b(captura|pantallazo|screenshot|mira la pantalla|ver pantalla)\b/.test(norm)) {
    return { ok: true, action: 'screenshot', message: 'Captura solicitada.' };
  }

  if (/^(estado|status)\b|\b(cuanta ram|memoria libre|estado del pc|tailscale|extension)\b/.test(norm)) {
    return handleCommand({ type: 'status', payload: {} }, cfg, state, activeUrl, ctx);
  }

  if (/\b(lista(r)? (las )?ventanas|ventanas abiertas|que hay abierto|windows_list)\b|^ventanas$/.test(norm)) {
    return handleCommand({ type: 'windows_list', payload: {} }, cfg, state, activeUrl, ctx);
  }

  if (/\b(lista(r)? (las )?pesta[nñ]as|pesta[nñ]as abiertas|tabs)\b/i.test(norm)) {
    if (!ctx.extBridge || !ctx.extBridge.status().connected) {
      return { ok: false, message: 'La extensión del navegador no está conectada en este PC.' };
    }
    try {
      const data = await ctx.extBridge.sendAction('tabs', {}, 8000);
      const tabs = Array.isArray(data?.tabs) ? data.tabs : Array.isArray(data) ? data : [];
      if (!tabs.length) return { ok: true, message: 'Sin pestañas abiertas.', data: { tabs: [] } };
      const summary = tabs.map((t) => `${t.active ? '* ' : '  '}[${t.id}] ${t.title || '(sin título)'} — ${t.url || ''}`).join('\n');
      return { ok: true, message: `${tabs.length} pestañas:\n${summary}`, stdout: summary, data: { tabs } };
    } catch (e) {
      return { ok: false, message: `Error leyendo pestañas: ${e.message}` };
    }
  }

  const notifyMatch = text.match(/^(?:avisa|avisar|notifica|notificar|(?:muestra|mostrar)\s+(?:un\s+)?(?:aviso|alerta|notificaci[oó]n)(?:\s+en\s+pantalla)?(?:\s+que\s+diga)?)\s+(.+)$/i);
  if (notifyMatch) {
    return handleCommand({ type: 'notify', payload: { title: 'Corvy', message: notifyMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  const moveMatch = text.match(/^(?:mueve|mover)\s+(.+?)\s+(?:al?\s+)?monitor\s*(1|2)\s*$/i);
  if (moveMatch) {
    return handleCommand({ type: 'window_move', payload: { target: moveMatch[1].trim(), mode: `monitor${moveMatch[2]}` } }, cfg, state, activeUrl, ctx);
  }

  const focusMatch = text.match(/^(?:enfoca|enfocar|activa|activar|muestra|mostrar)\s+(.+)$/i);
  if (focusMatch && !/\b(navegador|browser)\b/i.test(focusMatch[1])) {
    return handleCommand({ type: 'window_focus', payload: { target: focusMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  const closeMatch = text.match(/^(?:cierra|cerrar)\s+(.+)$/i);
  if (closeMatch) {
    return handleCommand({ type: 'window_close', payload: { target: closeMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  const shellMatch = text.match(/^(?:ejecuta|ejecutar|corre|correr|powershell|cmd)\s+(.+)$/i);
  if (shellMatch) {
    return handleCommand({ type: 'shell', payload: { command: shellMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  const typeMatch = text.match(/^(?:escribe|escribir|teclea|type)\s+(.+)$/i);
  if (typeMatch && !/^(?:un|una)\s+(?:poema|carta|correo|cuento|ensayo|resumen|codigo|historia)\b/i.test(typeMatch[1].trim())) {
    return handleCommand({ type: 'key_type', payload: { text: typeMatch[1], enter: /\by\s+enter\b/i.test(text) } }, cfg, state, activeUrl, ctx);
  }

  const keyMatch = text.match(/^(?:presiona|presionar|aprieta|apretar|tecla)\s+(.+)$/i);
  if (keyMatch) {
    return handleCommand({ type: 'key_press', payload: { keys: keyMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  const copyMatch = text.match(/^(?:copia|copiar)\s+(.+)$/i);
  if (copyMatch) {
    return handleCommand({ type: 'clipboard_set', payload: { text: copyMatch[1] } }, cfg, state, activeUrl, ctx);
  }
  if (/\b(portapapeles|clipboard)\b/.test(norm)) {
    return handleCommand({ type: 'clipboard_get', payload: {} }, cfg, state, activeUrl, ctx);
  }

  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  const domainMatch = !urlMatch && text.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:cl|com|org|net|io|dev|app|ai|tv|gg)(?:\/[^\s"'<>]*)?)\b/i);
  const detectedBrowser = /\bbrave\b/i.test(norm) ? 'brave' : /\bedge\b/i.test(norm) ? 'edge' : /\bchrome\b/i.test(norm) ? 'chrome' : '';
  if (urlMatch || domainMatch || /\b(abre|abrir|lanza|inicia)\b.*\b(navegador|browser|chrome|brave|edge|google|youtube)\b/.test(norm)) {
    let targetUrl = urlMatch ? urlMatch[0] : domainMatch ? `https://${domainMatch[1]}` : 'https://www.google.com';
    if (!urlMatch && !domainMatch && /\byoutube\b/.test(norm)) targetUrl = 'https://www.youtube.com';
    return handleCommand({ type: 'open_url', payload: { url: targetUrl, browser: detectedBrowser } }, cfg, state, activeUrl, ctx);
  }

  const appMatch = text.match(/^(?:abre|abrir|lanza|lanzar|inicia|iniciar)\s+(?:el |la |un |una )?([a-z0-9._ -]+)$/i);
  if (appMatch) {
    return handleCommand({ type: 'open_app', payload: { app: appMatch[1].trim() } }, cfg, state, activeUrl, ctx);
  }

  return {
    ok: false,
    unsupported: true,
    message: 'Mini-Corvy no tiene chat IA completo; soporta órdenes directas (abrir navegador/URL/app, captura, ventanas, enfocar/cerrar/mover, teclado/mouse, estado, shell).'
  };
}

/**
 * Levanta un puente HTTP remoto directo en este PC con token aislado y túnel Cloudflare opcional.
 * Funciona de forma autónoma (sin requerir el panel completo de Corvy).
 */
async function startRemoteBridge(cfg = {}, state = {}, activeUrl = '', opts = {}) {
  const isolated = !!opts.isolated;
  if (!isolated && remoteBridgeState) return remoteBridgeState.info;
  const port = opts.port !== undefined ? Number(opts.port) : (cfg.remotePort !== undefined ? Number(cfg.remotePort) : 4329);
  const host = String(opts.host || cfg.remoteHost || '0.0.0.0');
  const authDir = opts.authDir || WORK_DIR;
  const extBridge = opts.extBridge || miniExtBridge;
  const useTunnel = opts.tunnel !== undefined ? !!opts.tunnel : (cfg.tunnel !== false);
  const quiet = !!opts.quiet;
  const remoteToken = getOrCreateRemoteToken(authDir, opts.token || cfg.remoteToken);

  const sendJson = (res, status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  };

  const server = http.createServer(async (req, res) => {
    let urlObj;
    try { urlObj = new URL(req.url, `http://127.0.0.1:${port || 4329}`); } catch {
      return sendJson(res, 400, { ok: false, message: 'URL inválida' });
    }
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/health') {
      const extSt = extBridge ? extBridge.status() : { connected: false, clients: [] };
      return sendJson(res, 200, {
        ok: true,
        service: 'mini-corvy',
        standalone: !activeUrl,
        extConnected: !!extSt.connected,
        clients: extSt.clients.length,
      });
    }

    if (!isAuthorizedRemoteRequest(req, remoteToken)) {
      return sendJson(res, 401, { ok: false, message: 'No autorizado' });
    }

    if (req.method === 'GET' && pathname === '/api/status') {
      const tailscaleIp = await getTailscaleIp();
      const extSt = extBridge ? extBridge.status() : { connected: false, browsers: [], clients: [] };
      return sendJson(res, 200, {
        ok: true,
        service: 'mini-corvy',
        standalone: !activeUrl,
        id: state.id || os.hostname().toLowerCase(),
        hostname: state.hostname || os.hostname(),
        user: state.user || os.userInfo().username,
        os: state.os || `${os.type()} ${os.release()}`,
        profile: state.profile || 'remoto',
        tailscaleIp,
        lanIp: lanAddress(),
        remoteUrl: state.remoteUrl || '',
        extPort: extSt.port || Number(cfg.extPort) || EXT_BRIDGE_PORT,
        ext: extSt,
        ramFreeMb: Math.round(os.freemem() / 1024 / 1024),
        ramTotalMb: Math.round(os.totalmem() / 1024 / 1024),
        uptimeSec: Math.round(process.uptime()),
      });
    }

    if (req.method === 'GET' && pathname === '/api/ext/status') {
      const extSt = extBridge ? extBridge.status() : { connected: false, browser: null, browsers: [], clients: [] };
      return sendJson(res, 200, { ok: true, ...extSt });
    }

    if (req.method === 'POST' && (pathname === '/api/ext/exec' || pathname === '/api/browser')) {
      if (!extBridge) return sendJson(res, 503, { ok: false, message: 'Puente de extensión no inicializado.' });
      try {
        const body = await readJsonBody(req, 512 * 1024);
        const action = String(body.action || '').trim();
        const params = body.params && typeof body.params === 'object' ? body.params : {};
        const timeoutMs = Math.max(1000, Math.min(60000, Number(body.timeoutMs) || 15000));
        if (!action) return sendJson(res, 400, { ok: false, message: 'Falta action.' });
        const data = await extBridge.sendAction(action, params, timeoutMs);
        return sendJson(res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(res, e.status || 502, { ok: false, message: e.message });
      }
    }

    if (req.method === 'POST' && (pathname === '/api/pc/exec' || pathname === '/api/pc')) {
      try {
        const body = await readJsonBody(req, 512 * 1024);
        const action = String(body.action || (Array.isArray(body.steps) ? 'composite' : '')).trim();
        const params = body.params && typeof body.params === 'object' ? body.params : body;
        if (!action) return sendJson(res, 400, { ok: false, message: 'Falta action.' });
        const out = await handlePcAction(action, params, { activeUrl, token: cfg.token, nodeId: state.id });
        const ok = out.ok !== false;
        return sendJson(res, ok ? 200 : 400, {
          ok,
          data: out.data ?? out,
          message: out.message || '',
          ...(out.stderr ? { message: out.stderr, error: out.stderr } : {}),
        });
      } catch (e) {
        return sendJson(res, e.status || 400, { ok: false, message: e.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/screenshot') {
      try {
        const buf = await captureScreenPngBuffer();
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': buf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(buf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: e.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/ask') {
      try {
        const body = await readJsonBody(req, 512 * 1024);
        const prompt = String(body.text || body.value || body.prompt || '').trim();
        if (!prompt) return sendJson(res, 400, { ok: false, message: 'Falta text.' });
        const out = await runAskCommand(prompt, cfg, state, activeUrl, { extBridge });
        return sendJson(res, out.ok === false && out.unsupported ? 422 : 200, out);
      } catch (e) {
        return sendJson(res, e.status || 400, { ok: false, message: e.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/update') {
      if (IS_SEA) return sendJson(res, 400, { ok: false, message: 'Auto-actualización de script solo disponible en modo Node.js.' });
      try {
        const body = await readJsonBody(req, 2 * 1024 * 1024);
        const b64 = String(body.codeBase64 || '').trim();
        if (!b64) return sendJson(res, 400, { ok: false, message: 'Falta codeBase64.' });
        const code = Buffer.from(b64, 'base64').toString('utf8');
        if (code.length < 1000 || !code.includes('startRemoteBridge')) {
          return sendJson(res, 400, { ok: false, message: 'Código inválido para mini-agent.js.' });
        }
        const targetFile = path.join(ROOT, 'mini-agent.js');
        const tmpFile = path.join(os.tmpdir(), `mini-agent-upd-${Date.now()}.js`);
        fs.writeFileSync(tmpFile, code, 'utf8');
        const check = await new Promise((resolve) => {
          execFile(process.execPath, ['-c', tmpFile], { timeout: 5000, windowsHide: true }, (err, _so, se) => {
            resolve(err ? (se || err.message) : null);
          });
        });
        if (check) {
          try { fs.unlinkSync(tmpFile); } catch {}
          return sendJson(res, 400, { ok: false, message: `Error de sintaxis: ${check}` });
        }
        try { fs.copyFileSync(targetFile, `${targetFile}.bak`); } catch {}
        fs.copyFileSync(tmpFile, targetFile);
        try { fs.unlinkSync(tmpFile); } catch {}
        sendJson(res, 200, { ok: true, message: 'mini-agent.js actualizado. Reiniciando...', restarted: !!body.restart });
        if (body.restart) {
          setTimeout(() => {
            try {
              const child = spawn(process.execPath, [targetFile, ...process.argv.slice(2)], {
                cwd: path.dirname(targetFile),
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
              });
              child.unref();
            } catch {}
            process.exit(0);
          }, 300);
        }
        return;
      } catch (e) {
        return sendJson(res, e.status || 400, { ok: false, message: e.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/exec') {
      try {
        const cmd = await readJsonBody(req, 1024 * 1024);
        if (!cmd.type || typeof cmd.type !== 'string') {
          return sendJson(res, 400, { ok: false, message: 'Falta el tipo de comando (type).' });
        }
        const out = await handleCommand(cmd, cfg, state, activeUrl, { extBridge });
        sendJson(res, 200, out);
        if (state.stopping && typeof opts.onStop === 'function') {
          setImmediate(() => opts.onStop());
        }
        return;
      } catch (e) {
        return sendJson(res, e.status || 400, { ok: false, stderr: e.message, message: e.message });
      }
    }

    return sendJson(res, 404, { ok: false, message: 'Ruta no encontrada' });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const actualPort = server.address()?.port || port;
  const tailscaleIp = await getTailscaleIp();
  const lanIp = lanAddress();
  const info = {
    host,
    port: actualPort,
    localUrl: `http://127.0.0.1:${actualPort}`,
    tailscaleUrl: tailscaleIp ? `http://${tailscaleIp}:${actualPort}` : '',
    lanUrl: lanIp ? `http://${lanIp}:${actualPort}` : '',
    url: '',
    extPort: extBridge ? extBridge.port() : (Number(cfg.extPort) || EXT_BRIDGE_PORT),
    token: remoteToken,
    startedAt: new Date().toISOString(),
  };

  let tunnelProc = null;
  if (useTunnel) {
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
  }

  const linkFile = opts.linkFile !== undefined ? opts.linkFile : path.join(authDir, 'remote-link.json');
  if (linkFile) {
    try {
      fs.mkdirSync(path.dirname(linkFile), { recursive: true });
      fs.writeFileSync(linkFile, JSON.stringify(info, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }

  const close = () => new Promise((resolve) => {
    try { tunnelProc?.kill(); } catch {}
    tunnelProc = null;
    if (!isolated && remoteBridgeState?.server === server) remoteBridgeState = null;
    try { server.close(() => resolve()); } catch { resolve(); }
  });

  const handle = { ...info, server, close };
  if (!isolated) remoteBridgeState = { server, tunnelProc, info: handle };
  state.remoteUrl = info.url || info.tailscaleUrl || info.lanUrl || info.localUrl;
  if (!quiet) console.log(`[Mini-Corvy] Puente remoto listo: ${state.remoteUrl} (escuchando en ${host}:${actualPort})`);
  return handle;
}

async function findTailscaleExe() {
  const installed = findProgram('Tailscale', 'tailscale.exe');
  if (installed) return installed;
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

async function configureWindowsAutostart({ enable = true, targetExe = INSTALLED_EXE, args = '--daemon', name = 'MiniCorvy', port = 4329 } = {}) {
  if (process.platform !== 'win32') return { ok: false, method: 'unsupported', message: 'Solo disponible en Windows.' };
  const resolvedExe = path.resolve(targetExe);
  const runVal = args ? `"${resolvedExe}" ${args}` : `"${resolvedExe}"`;
  const runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const safeName = String(name || 'MiniCorvy').replace(/[^a-zA-Z0-9_-]/g, '');

  if (!enable) {
    const ps = `
      Remove-ItemProperty -Path '${runKey}' -Name '${safeName}' -ErrorAction SilentlyContinue | Out-Null
      schtasks.exe /Delete /TN "${safeName}" /F 2>$null | Out-Null
      Write-Output 'UNINSTALLED'
    `;
    await runPsEncoded(ps, 8000);
    return { ok: true, enabled: false, method: 'removed' };
  }

  const ps = `
    $tr = ${JSON.stringify(runVal)}
    New-ItemProperty -Path '${runKey}' -Name '${safeName}' -Value $tr -PropertyType String -Force | Out-Null
    $method = 'registry_hkcu'
    schtasks.exe /Create /TN "${safeName}" /TR $tr /SC ONLOGON /RL HIGHEST /F 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $method = 'task_and_registry' }
    $portNum = ${Number(port) || 4329}
    if ($portNum -gt 0) {
      netsh advfirewall firewall show rule name="Mini-Corvy Remote" 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0) {
        netsh advfirewall firewall add rule name="Mini-Corvy Remote" dir=in action=allow protocol=TCP localport=$portNum 2>$null | Out-Null
      }
    }
    Write-Output $method
  `;
  const out = await runPsEncoded(ps, 10000);
  return { ok: true, enabled: true, method: out.trim() || 'registry_hkcu', command: runVal };
}

async function getWindowsAutostartStatus(name = 'MiniCorvy') {
  if (process.platform !== 'win32') return { ok: false, supported: false };
  const safeName = String(name || 'MiniCorvy').replace(/[^a-zA-Z0-9_-]/g, '');
  const ps = `
    $reg = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${safeName}' -ErrorAction SilentlyContinue).'${safeName}'
    schtasks.exe /Query /TN "${safeName}" 2>$null | Out-Null
    $task = ($LASTEXITCODE -eq 0)
    [pscustomobject]@{ registry = [string]$reg; task = $task } | ConvertTo-Json -Compress
  `;
  const out = await runPsEncoded(ps, 8000);
  try {
    const parsed = JSON.parse(out || '{}');
    return { ok: true, enabled: !!(parsed.registry || parsed.task), registry: parsed.registry || '', task: !!parsed.task };
  } catch {
    return { ok: false, enabled: false };
  }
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

  // Registrar arranque automático en Registro de Windows (HKCU Run) + Tarea Programada ONLOGON
  await configureWindowsAutostart({ enable: true, targetExe, args: '--daemon', name: 'MiniCorvy', port: 4329 });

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

let prevCpuSample = null;
let cachedDiskFreeGb = null;
let lastDiskCheckAt = 0;

function sampleCpuPercent() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times || {};
    const cpuTotal = (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + (t.idle || 0);
    idle += (t.idle || 0);
    total += cpuTotal;
  }
  if (!total) return 0;
  const prev = prevCpuSample;
  prevCpuSample = { idle, total };
  if (!prev) {
    return Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100)));
  }
  const totalDelta = total - prev.total;
  const idleDelta = idle - prev.idle;
  if (totalDelta <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)));
}

async function getDiskFreeGb() {
  const now = Date.now();
  if (cachedDiskFreeGb !== null && (now - lastDiskCheckAt) < 30000) {
    return cachedDiskFreeGb;
  }
  lastDiskCheckAt = now;
  const targetRoot = path.parse(WORK_DIR).root || `${process.env.SystemDrive || 'C:'}\\`;
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(targetRoot);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(freeBytes) && freeBytes >= 0) {
        cachedDiskFreeGb = Math.round(freeBytes / (1024 ** 3));
        return cachedDiskFreeGb;
      }
    }
  } catch {}
  try {
    const driveLetter = targetRoot.slice(0, 1).toUpperCase() || 'C';
    const out = await runPsEncoded(`(Get-PSDrive -Name '${driveLetter}' -ErrorAction SilentlyContinue).Free`, 5000);
    const freeBytes = Number(String(out || '').trim());
    if (Number.isFinite(freeBytes) && freeBytes >= 0) {
      cachedDiskFreeGb = Math.round(freeBytes / (1024 ** 3));
      return cachedDiskFreeGb;
    }
  } catch {}
  return cachedDiskFreeGb;
}

function getSessionLocked() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq LogonUI.exe', '/NH'], { timeout: 2500, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(false);
      resolve(/LogonUI\.exe/i.test(stdout));
    });
  });
}

async function collectSystemStats() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramTotalGb = Number((totalMem / (1024 ** 3)).toFixed(2));
  const ramUsedGb = Number(((totalMem - freeMem) / (1024 ** 3)).toFixed(2));
  const cpu = sampleCpuPercent();
  const [diskFreeGb, sessionLocked] = await Promise.all([
    getDiskFreeGb(),
    getSessionLocked(),
  ]);
  return {
    cpu,
    ramUsedGb,
    ramTotalGb,
    diskFreeGb,
    sessionLocked,
  };
}

function fileSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function checkAndApplySelfUpdate(urls, token, rawArgv = []) {
  if (!IS_SEA || !/\.exe$/i.test(process.execPath)) return false;
  if (!token || !Array.isArray(urls) || urls.length === 0) return false;
  const currentExe = path.resolve(process.execPath);
  let currentHash = '';
  try {
    currentHash = fileSha256(currentExe);
  } catch {
    return false;
  }

  let versionInfo = null;
  let baseUrl = '';
  for (const u of urls) {
    try {
      versionInfo = await requestJson(u, '/api/mini/agent/version', token);
      baseUrl = u;
      break;
    } catch {}
  }
  if (!versionInfo || versionInfo.available !== true || !versionInfo.sha256) return false;
  if (String(versionInfo.sha256).toLowerCase() === currentHash.toLowerCase()) return false;

  const newExePath = path.join(path.dirname(currentExe), 'Mini-Corvy.new.exe');
  try {
    await downloadFile(baseUrl, '/api/mini/agent/update.exe', token, newExePath);
    const downloadedHash = fileSha256(newExePath);
    if (downloadedHash.toLowerCase() !== String(versionInfo.sha256).toLowerCase()) {
      try { fs.unlinkSync(newExePath); } catch {}
      return false;
    }
  } catch {
    try { fs.unlinkSync(newExePath); } catch {}
    return false;
  }

  const passArgs = rawArgv
    .filter((a) => a !== '--no-update')
    .map((a) => `"${String(a).replace(/"/g, '\\"')}"`);
  passArgs.push('--no-update');

  const cmdPath = path.join(os.tmpdir(), `mini-corvy-update-${process.pid}.cmd`);
  const cmdContent = [
    '@echo off',
    'ping -n 3 127.0.0.1 >nul',
    `move /Y "${newExePath}" "${currentExe}" >nul`,
    `if exist "${currentExe}" start "" "${currentExe}" ${passArgs.join(' ')}`,
    '(goto) 2>nul & del "%~f0"',
    '',
  ].join('\r\n');
  fs.writeFileSync(cmdPath, cmdContent, 'utf8');

  const updater = spawn('cmd.exe', ['/c', cmdPath], {
    cwd: os.tmpdir(),
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  updater.unref();
  console.log('[Mini-Corvy] Actualización descargada. Reiniciando agente...');
  process.exit(0);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args['autostart-status']) {
    const st = await getWindowsAutostartStatus();
    console.log(JSON.stringify(st));
    return;
  }
  if (args['uninstall-autostart']) {
    const res = await configureWindowsAutostart({ enable: false });
    console.log(JSON.stringify(res));
    return;
  }
  if (args['install-autostart']) {
    const targetExe = IS_SEA ? INSTALLED_EXE : process.execPath;
    const scriptArgs = IS_SEA ? '--daemon' : `${JSON.stringify(path.resolve(__filename))} --remote --daemon`;
    const res = await configureWindowsAutostart({ enable: true, targetExe, args: scriptArgs, port: Number(args.port) || 4329 });
    console.log(JSON.stringify(res));
    return;
  }
  if (IS_SEA && !args.daemon && !args.foreground && !args['no-install']) {
    await selfInstallAndLaunchDaemon();
    return;
  }
  if (args.daemon && !acquirePidLock()) {
    console.log('[Mini-Corvy] Ya hay una instancia activa en segundo plano.');
    return;
  }
  const allowStandalone = !!(args.standalone || args.remote);
  const cfg = loadConfig(CONFIG_PATH, { allowStandalone });
  if (args.port) cfg.remotePort = Number(args.port);
  if (args.host) cfg.remoteHost = String(args.host);
  if (args['ext-port']) cfg.extPort = Number(args['ext-port']);
  if (args['no-tunnel']) cfg.tunnel = false;

  if (cfg.tailscaleAuthKey) {
    console.log('[Mini-Corvy] Verificando / instalando Tailscale para conexión remota...');
    const tsRes = await ensureTailscale(cfg.tailscaleAuthKey).catch(() => ({ ok: false }));
    if (tsRes?.ok) console.log('[Mini-Corvy] Tailscale conectado y listo.');
  }
  const urls = [cfg.serverUrl, ...(Array.isArray(cfg.fallbackUrls) ? cfg.fallbackUrls : [])].filter(Boolean);
  if (!args['no-update'] && !args.standalone && !cfg.standalone) {
    await checkAndApplySelfUpdate(urls, cfg.token, process.argv.slice(2));
  }
  let activeUrl = urls[0] || '';

  const state = {
    id: `${os.hostname().toLowerCase()}-${os.userInfo().username.toLowerCase()}`.replace(/[^a-z0-9._-]/g, ''),
    hostname: os.hostname(),
    user: os.userInfo().username,
    os: `${os.type()} ${os.release()}`,
    profile: 'remoto',
    status: 'control remoto listo',
    stopping: false,
  };

  miniExtBridge = createMiniExtBridge({
    port: Number(cfg.extPort) || EXT_BRIDGE_PORT,
    extToken: cfg.extToken || '',
  });
  await miniExtBridge.ready;

  let remoteHandle = null;
  const shutdown = async () => {
    state.stopping = true;
    await Promise.all([
      remoteHandle?.close?.().catch(() => {}),
      miniExtBridge?.close?.().catch(() => {}),
    ]);
  };
  process.once('SIGINT', () => { shutdown().finally(() => process.exit(0)); });
  process.once('SIGTERM', () => { shutdown().finally(() => process.exit(0)); });

  if (args.remote || args.standalone || cfg.standalone || cfg.autoRemoteBridge !== false) {
    remoteHandle = await startRemoteBridge(cfg, state, activeUrl, {
      extBridge: miniExtBridge,
      onStop: () => shutdown().finally(() => process.exit(0)),
    }).catch((e) => {
      console.error(`[Mini-Corvy] Puente remoto: ${e.message}`);
      return null;
    });
  }

  if (!activeUrl || !cfg.token || args.standalone || cfg.standalone) {
    console.log('[Mini-Corvy] Modo autónomo activo (sin Corvy completo). Esperando peticiones remotas y extensión...');
    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (state.stopping) { clearInterval(t); resolve(); }
      }, 500);
    });
    await shutdown();
    console.log('[Mini-Corvy] Cerrado.');
    return;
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
      const extSt = miniExtBridge ? miniExtBridge.status() : { connected: false, browsers: [] };
      const stats = await collectSystemStats().catch(() => null);
      const hb = await sendWithFallback('/api/mini/agent/heartbeat', {
        id: state.id,
        name: os.hostname(),
        hostname: state.hostname,
        user: state.user,
        os: state.os,
        profile: state.profile,
        tailscaleIp,
        remoteUrl: state.remoteUrl || '',
        ...(cfg.kitId ? { kitId: cfg.kitId } : {}),
        extConnected: extSt.connected,
        browsers: (extSt.browsers || []).map((b) => b.browser),
        status: state.status,
        ...(stats ? { stats } : {}),
      });
      if (!connectedOnce) {
        connectedOnce = true;
        console.log('[Mini-Corvy] Conectado a corvyOS (modo unilateral). Esperando órdenes remotas (Ctrl+C para salir)...');
      }
      for (const cmd of (hb.commands || [])) {
        console.log(`[Mini-Corvy] Orden recibida: ${cmd.type}`);
        const res = await handleCommand(cmd, cfg, state, activeUrl, { extBridge: miniExtBridge });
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
  await shutdown();
  console.log('[Mini-Corvy] Cerrado.');
}

module.exports = {
  EXT_BRIDGE_PORT,
  parseArgs,
  loadConfig,
  sanitizeName,
  safeEq,
  isLoopbackAddr,
  isValidExtOrigin,
  extractRequestToken,
  isAuthorizedRemoteRequest,
  readJsonBody,
  getOrCreateRemoteToken,
  encodeWsFrame,
  parseWsFrames,
  createMiniExtBridge,
  startRemoteBridge,
  handleCommand,
  handlePcAction,
  configureWindowsAutostart,
  getWindowsAutostartStatus,
  captureScreenPngBuffer,
  getTailscaleIp,
  lanAddress,
  findCloudflaredExe,
  findBrowserExe,
  collectSystemStats,
  checkAndApplySelfUpdate,
};

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const net = require('net');
    (async () => {
      assert.deepStrictEqual(parseArgs(['--profile=remoto', '--kiosk', '--standalone']), { profile: 'remoto', kiosk: true, standalone: true });
      assert.strictEqual(ALLOWED_PROFILES.has('remoto'), true);
      assert.strictEqual(ALLOWED_PROFILES.has('presentacion'), true);
      assert.strictEqual(sanitizeName('../../evil.exe'), 'evil.exe');
      assert.strictEqual(safeEq('abc123', 'abc123'), true);
      assert.strictEqual(safeEq('abc123', 'abc124'), false);
      assert.strictEqual(safeEq('', ''), false);
      assert.strictEqual(isValidExtOrigin('chrome-extension://abcdefghijklmnop'), true);
      assert.strictEqual(isValidExtOrigin('https://evil.example.com'), false);
      assert.strictEqual(isValidExtOrigin(''), true);

      const framed = encodeWsFrame(0x1, '{"type":"ping"}');
      const parsed = parseWsFrames(framed);
      assert.strictEqual(parsed.frames.length, 1);
      assert.strictEqual(parsed.frames[0].payload.toString('utf8'), '{"type":"ping"}');

      // Prueba real de extremo a extremo: puente WS extensión + servidor HTTP remoto autenticado (sin Corvy completo)
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-agent-test-'));
      const extBridge = createMiniExtBridge({ port: 0, autoLaunch: false, quiet: true });
      const extReady = await extBridge.ready;
      assert.strictEqual(extReady.ok, true);
      const extPort = extBridge.port();

      const state = { id: 'test-pc', hostname: 'TEST-PC', user: 'tester', os: 'Windows', profile: 'remoto', stopping: false };
      const remote = await startRemoteBridge(
        { remoteHost: '127.0.0.1', remotePort: 0, tunnel: false },
        state,
        '',
        { isolated: true, host: '127.0.0.1', port: 0, authDir: tmpDir, extBridge, tunnel: false, quiet: true }
      );

      const maskClientFrame = (text) => {
        const payload = Buffer.from(text, 'utf8');
        const mask = Buffer.from([11, 22, 33, 44]);
        const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
        const head = payload.length < 126
          ? Buffer.from([0x81, 0x80 | payload.length])
          : (() => { const b = Buffer.alloc(4); b[0] = 0x81; b[1] = 0x80 | 126; b.writeUInt16BE(payload.length, 2); return b; })();
        return Buffer.concat([head, mask, masked]);
      };

      const rawWsHandshake = (originHeader) => new Promise((resolve, reject) => {
        const sock = net.connect(extPort, '127.0.0.1', () => {
          const lines = [
            'GET /ws/ext?browser=Brave&clientId=test-ext-1 HTTP/1.1',
            `Host: 127.0.0.1:${extPort}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
            'Sec-WebSocket-Version: 13',
          ];
          if (originHeader) lines.push(`Origin: ${originHeader}`);
          sock.write(`${lines.join('\r\n')}\r\n\r\n`);
        });
        let headBuf = Buffer.alloc(0);
        sock.on('data', (chunk) => {
          headBuf = Buffer.concat([headBuf, chunk]);
          const idx = headBuf.indexOf('\r\n\r\n');
          if (idx >= 0) {
            const head = headBuf.subarray(0, idx).toString('utf8');
            const rest = headBuf.subarray(idx + 4);
            sock.removeAllListeners('data');
            resolve({ sock, head, rest });
          }
        });
        sock.on('error', reject);
      });

      try {
        // 1. Bloquea orígenes web maliciosos (CSWSH) en el WS de extensión
        const evil = await rawWsHandshake('https://sitio-malicioso.com');
        assert.ok(evil.head.includes('403 Forbidden'), 'debe rechazar origen web');
        evil.sock.destroy();

        // 2. Acepta conexión directa desde extensión Chrome/Brave y responde pong
        const extConn = await rawWsHandshake('chrome-extension://abcdef123456');
        assert.ok(extConn.head.includes('101 Switching Protocols'), 'debe aceptar chrome-extension');
        let gotPong = false;
        let wsAcc = extConn.rest;
        extConn.sock.on('data', (chunk) => {
          wsAcc = Buffer.concat([wsAcc, chunk]);
          const { frames, rest } = parseWsFrames(wsAcc);
          wsAcc = rest;
          for (const f of frames) {
            if (f.opcode !== 0x1) continue;
            const m = JSON.parse(f.payload.toString('utf8'));
            if (m.type === 'pong') gotPong = true;
            if (m.type === 'req' && m.action === 'tabs') {
              extConn.sock.write(maskClientFrame(JSON.stringify({
                type: 'res',
                id: m.id,
                ok: true,
                data: [{ id: 101, title: 'Demo', url: 'https://ejemplo.cl', active: true }],
              })));
            }
          }
        });
        extConn.sock.write(maskClientFrame(JSON.stringify({ type: 'hello', browser: 'Brave', activeTab: { id: 101, title: 'Demo', url: 'https://ejemplo.cl' } })));
        await new Promise((r) => setTimeout(r, 80));
        assert.strictEqual(gotPong, true, 'debe responder pong al hello');
        assert.strictEqual(extBridge.status().connected, true);

        // 3. Peticiones HTTP remotas: /health sin token, /api/* exige token válido
        const hRes = await fetch(`${remote.localUrl}/health`);
        assert.strictEqual(hRes.status, 200);
        const hJson = await hRes.json();
        assert.strictEqual(hJson.extConnected, true);

        const unauth = await fetch(`${remote.localUrl}/api/status`);
        assert.strictEqual(unauth.status, 401);

        const wrongTok = await fetch(`${remote.localUrl}/api/status`, { headers: { 'x-mini-token': 'token-falso-1234567890' } });
        assert.strictEqual(wrongTok.status, 401);

        const stRes = await fetch(`${remote.localUrl}/api/status`, { headers: { Authorization: `Bearer ${remote.token}` } });
        assert.strictEqual(stRes.status, 200);
        const stJson = await stRes.json();
        assert.strictEqual(stJson.standalone, true);
        assert.strictEqual(stJson.ext.connected, true);

        // 4. Control directo de extensión por /api/ext/exec y por /api/exec (browser)
        const extExec = await fetch(`${remote.localUrl}/api/ext/exec`, {
          method: 'POST',
          headers: { 'x-mini-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'tabs', params: {} }),
        });
        assert.strictEqual(extExec.status, 200);
        const extData = await extExec.json();
        assert.strictEqual(extData.ok, true);
        assert.strictEqual(extData.data[0].id, 101);
        assert.strictEqual(extData.data[0].browser, 'Brave');

        const cmdExec = await fetch(`${remote.localUrl}/api/exec`, {
          method: 'POST',
          headers: { 'x-corvy-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'browser', payload: { action: 'tabs', params: {} } }),
        });
        assert.strictEqual(cmdExec.status, 200);
        const cmdJson = await cmdExec.json();
        assert.strictEqual(cmdJson.ok, true);
        assert.strictEqual(cmdJson.data[0].title, 'Demo');

        // 4b. Control directo de escritorio por /api/pc/exec y /api/exec (pc)
        const pcBad = await fetch(`${remote.localUrl}/api/pc/exec`, {
          method: 'POST',
          headers: { 'x-mini-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'accion_inexistente' }),
        });
        assert.strictEqual(pcBad.status, 400);
        const pcBadJson = await pcBad.json();
        assert.strictEqual(pcBadJson.ok, false);

        const pcViaExec = await handleCommand({ type: 'pc', payload: { action: 'accion_inexistente' } }, {}, state, '', { extBridge });
        assert.strictEqual(pcViaExec.ok, false);

        // 4c. /api/ask interpreta órdenes directas en lenguaje natural
        const askStatus = await fetch(`${remote.localUrl}/api/ask`, {
          method: 'POST',
          headers: { 'x-mini-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'estado del pc' }),
        });
        assert.strictEqual(askStatus.status, 200);
        const askStatusJson = await askStatus.json();
        assert.strictEqual(askStatusJson.ok, true);
        assert.ok(askStatusJson.message.includes('RAM libre'));

        const askShot = await fetch(`${remote.localUrl}/api/ask`, {
          method: 'POST',
          headers: { 'x-mini-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'toma una captura de pantalla' }),
        });
        assert.strictEqual(askShot.status, 200);
        const askShotJson = await askShot.json();
        assert.strictEqual(askShotJson.action, 'screenshot');

        const askUnknown = await fetch(`${remote.localUrl}/api/ask`, {
          method: 'POST',
          headers: { 'x-mini-token': remote.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'cual es la capital de francia' }),
        });
        assert.strictEqual(askUnknown.status, 422);
        const askUnknownJson = await askUnknown.json();
        assert.strictEqual(askUnknownJson.ok, false);
        assert.strictEqual(askUnknownJson.unsupported, true);

        // 5. Persistencia del token remoto tras reinicio
        assert.strictEqual(getOrCreateRemoteToken(tmpDir), remote.token);

        // 6. Limpieza de conexiones mudas
        extBridge.reapStale(Date.now() + 96000);
        assert.strictEqual(extBridge.status().connected, false);
        extConn.sock.destroy();
      } finally {
        await remote.close();
        await extBridge.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      console.log('OK mini-agent.js');
    })().catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    main().catch((e) => {
      console.error('[Mini-Corvy] Error fatal:', e.message);
      process.exit(1);
    });
  }
}
