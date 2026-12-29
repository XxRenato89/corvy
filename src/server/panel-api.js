const fs = require('fs');
const LOCALE = require('../locale');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const zlib = require('zlib');
const power = require('../pc/power');
const docTool = require('../documents/doc');
const visionTools = require('../media/vision-tools');
const fcm = require('../notifications/fcm');
const { buildChatPush } = require('../notifications/chat-push');
// Al terminar una tarea del chat: aviso al teléfono con opciones para responder desde la notificación.
// IP del PC en la red de la casa (192.168.x, 10.x o 172.16-31.x); la de Tailscale (100.x) no cuenta.
function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
    }
  }
  return null;
}
// Aviso al celular de un mensaje terminado: no si lo pediste desde el PC, sigues ahí (≤ 2 min sin tocar nada)
// y la respuesta llegó rápido (< 2 min), porque ya la estás viendo en el panel.
async function pushChatDone(chatId, chatTitle, reply, { fromPc = false, ms = 0 } = {}) {
  if (fromPc && ms < 120000 && (await power.idleSeconds().catch(() => 9999)) < 120) return;
  fcm.sendPushToAll({ ...buildChatPush({ chatId, chatTitle, reply }), dataOnly: true }).catch(() => {});
}
const downloadsWatcher = require('../pc/downloads-watcher');
const office = require('../documents/office');
const meeting = require('../meetings/meeting');
const { matchWebIntent } = require('../browser/web-intents');
const watcher = require('../pc/watch');
const forja = require('../projects/forja');
const recipes = require('../ai/recipes');
const fastPath = require('../ai/fast-path');
const launcher = require('../pc/launcher');
const uiPrefs = require('../ui-prefs');
const tasks = require('../agenda/tasks');
const devices = require('../pc/devices');
const scanner = require('../documents/scan');
const docIndex = require('../documents/doc-index');
const radar = require('../projects/radar');
const voiceNote = require('../meetings/voice-note');
const dictationPipeline = require('../meetings/dictation-pipeline');
const vocabulary = require('../meetings/vocabulary');
const audioIndex = require('../meetings/audio-index');
const practica = require('../academic/practica');
const backup = require('../projects/backup');
const github = require('../projects/github');
const undo = require('../ai/undo');
const agenda = require('../agenda/agenda');
const calendar = require('../agenda/calendar');
const gui = require('../pc/gui');
const learn = require('../ai/learn');
const opencode = require('../ai/opencode');
const geminiApi = require('../ai/gemini');
const ladder = require('../ai/ladder');
const tailscale = require('../pc/tailscale');
const setup = require('./setup');
const profile = require('../ai/profile');
const pcs = require('./pcs');
const mini = require('./mini');
const corvyInstall = require('./corvy-install');
const notifyCenter = require('../notifications/notify');
const exportMini = require('../../scripts/export-mini');
const actions = require('./actions');
const waAuto = require('../browser/wa-auto');
const waDirect = require('../browser/wa-direct');
const emulators = require('../pc/emulators');
const prodHealth = require('../tools/prod-health');
const planner = require('../ai/planner');
const selfReview = require('../ai/self-review');
const pcCtl = require('../pc/pc-ctl');
const activity = require('./activity');
const { cleanChatText } = require('./reply-text');

// MAC y broadcast de la tarjeta Ethernet: la APK los guarda para encender el PC con Wake-on-LAN cuando está apagado.
function wolInfo() {
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/tailscale|vethernet|loopback|virtual/i.test(name)) continue;
    const n = (list || []).find((x) => x.family === 'IPv4' && !x.internal && x.mac && x.mac !== '00:00:00:00:00:00');
    if (!n) continue;
    const ip = n.address.split('.').map(Number);
    const mask = n.netmask.split('.').map(Number);
    return { mac: n.mac, broadcast: ip.map((b, i) => (b | (~mask[i] & 255))).join('.'), iface: name };
  }
  return null;
}

async function readRaw(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > maxBytes) throw new Error(`Archivo mayor a ${Math.round(maxBytes / 1048576)} MB.`);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const ASSETS_DIR = path.join(__dirname, '..', '..', 'assets');
const monitors = require('../pc/monitors');
const WEB_DIST_DIR = path.join(__dirname, '..', '..', 'web', 'dist');
const CLOUDFLARED_BIN = path.join(__dirname, '..', '..', 'tools', 'cloudflared.exe');
const LOCAL_HOSTS = new Set(['127.0.0.1:4322', 'localhost:4322']);
const PUBLIC_ASSETS = new Set(['/assets/corvy.jpg', '/assets/corvy.ico', '/manifest.webmanifest']);
const MAX_SHELL_OUT = 14000;

function signToken(token) {
  return crypto.createHmac('sha256', String(token)).update('corvy-session-v1').digest('hex');
}

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isExtOrigin(origin) {
  return /^(chrome|moz|edge)-extension:\/\/[a-z0-9-]+$/i.test(String(origin || ''));
}

function isLocalDesktop(req) {
  const addr = req.socket?.remoteAddress || '';
  const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  if (!isLoopback || req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return false;
  if (!LOCAL_HOSTS.has(req.headers.host)) return false;
  const origin = req.headers.origin;
  return !origin || LOCAL_HOSTS.has(origin.replace(/^https?:\/\//, ''));
}

const authGuard = require('./auth-guard');

function isAuthorizedPanelRequest(req, panelToken) {
  if (isLocalDesktop(req)) return true;
  const host = String(req.headers.host || '');
  const origin = req.headers.origin;
  if (origin) {
    if (isExtOrigin(origin)) {
      const addr = req.socket?.remoteAddress || '';
      const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
      if (!isLoopback || !LOCAL_HOSTS.has(host)) return false;
    } else if (origin.replace(/^https?:\/\//, '') !== host) {
      return false;
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const hdrToken = req.headers['x-corvy-token'] || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  // Sesiones de dispositivos vinculados por código (revocables, no exponen el token fijo).
  const ip = authGuard.clientIp(req);
  if (cookies.corvy_sess && authGuard.checkSession(cookies.corvy_sess, ip)) return true;
  if (hdrToken && String(hdrToken).startsWith('cs_') && authGuard.checkSession(hdrToken, ip)) return true;
  if (!panelToken) return false;
  if (cookies.corvy_auth && safeEq(cookies.corvy_auth, signToken(panelToken))) return true;
  if (hdrToken && safeEq(hdrToken, panelToken)) return true;
  return false;
}

/** ¿La petición trae alguna credencial? (para contar intentos fallidos, no visitas sin sesión). */
function carriesCredentials(req) {
  const cookies = parseCookies(req.headers.cookie);
  return Boolean(cookies.corvy_auth || cookies.corvy_sess || req.headers['x-corvy-token'] || req.headers.authorization);
}

function startCloudflareTunnel(port = 4322, onReady = null) {
  const bin = fs.existsSync(CLOUDFLARED_BIN) ? CLOUDFLARED_BIN : 'cloudflared';
  let resolved = false;
  const state = { url: null, proc: null };
  try {
    const proc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    state.proc = proc;
    const onData = (chunk) => {
      const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !state.url) {
        state.url = m[0];
        if (!resolved && onReady) { resolved = true; onReady(state.url); }
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', () => {});
  } catch {}
  return state;
}

const SHELLS = {
  powershell: {
    bin: 'powershell.exe',
    args: (cmd) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')]
  },
  cmd: {
    bin: 'cmd.exe',
    args: (cmd) => ['/d', '/s', '/c', cmd]
  },
  bash: {
    bin: require('../paths').programs('Git', 'bin', 'bash.exe') || 'bash.exe',
    args: (cmd) => ['-lc', cmd]
  },
  wsl: {
    bin: 'wsl.exe',
    args: (cmd) => ['bash', '-lc', cmd]
  }
};

function runPsEncoded(script, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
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

// Reutiliza COM IAudioEndpointVolume de Windows sin depender de binarios externos.
const WIN_AUDIO_CS = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  [PreserveSig] int f0(); [PreserveSig] int f1(); [PreserveSig] int f2(); [PreserveSig] int f3();
  [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
  [PreserveSig] int f5();
  [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
  [PreserveSig] int f7(); [PreserveSig] int f8();
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
  [PreserveSig] int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { [PreserveSig] int f0(); [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
public class CorvyAudio {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int n);
  public static string Fg() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "||0";
    var sb = new System.Text.StringBuilder(256);
    GetWindowText(h, sb, sb.Capacity);
    int pid = 0; GetWindowThreadProcessId(h, out pid);
    string proc = "";
    try { proc = System.Diagnostics.Process.GetProcessById(pid).ProcessName; } catch {}
    RECT r; bool fs = false;
    if (GetWindowRect(h, out r)) fs = (r.R - r.L) >= GetSystemMetrics(0) - 2 && (r.B - r.T) >= GetSystemMetrics(1) - 2;
    return proc.Replace("|", " ") + "|" + sb.ToString().Replace("|", " ") + "|" + (fs ? "1" : "0");
  }
  static IAudioEndpointVolume Ep() {
    var en = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var iid = typeof(IAudioEndpointVolume).GUID; object o;
    dev.Activate(ref iid, 23, IntPtr.Zero, out o);
    return (IAudioEndpointVolume)o;
  }
  public static string State() {
    float v; bool m; var e = Ep();
    e.GetMasterVolumeLevelScalar(out v); e.GetMute(out m);
    return ((int)Math.Round(v * 100)) + "|" + (m ? "1" : "0");
  }
  public static string Set(int pct, int muteFlag) {
    var e = Ep(); var g = Guid.Empty;
    if (pct >= 0) {
      float s = Math.Max(0f, Math.Min(1f, pct / 100f));
      e.SetMasterVolumeLevelScalar(s, ref g);
      if (pct > 0) e.SetMute(false, ref g);
    }
    if (muteFlag == 1) e.SetMute(true, ref g);
    else if (muteFlag == 0) e.SetMute(false, ref g);
    else if (muteFlag == 2) { bool m; e.GetMute(out m); e.SetMute(!m, ref g); }
    return State();
  }
  public static void MediaKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
}
"@
`;

let audioWorker = null;
let audioQueue = Promise.resolve();

function startAudioWorker() {
  const script = `${WIN_AUDIO_CS}
Write-Output "__READY__"
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Trim().Split(" ")
  try {
    if ($p[0] -eq "state") {
      Write-Output ("OK:" + [CorvyAudio]::State())
    } elseif ($p[0] -eq "fg") {
      Write-Output ("OK:" + [CorvyAudio]::Fg())
    } elseif ($p[0] -eq "set") {
      Write-Output ("OK:" + [CorvyAudio]::Set([int]$p[1], [int]$p[2]))
    } elseif ($p[0] -eq "media") {
      [CorvyAudio]::MediaKey([byte]$p[1])
      Write-Output ("OK:" + [CorvyAudio]::State())
    } else {
      Write-Output "ERR:cmd"
    }
  } catch {
    Write-Output ("ERR:" + $_.Exception.Message)
  }
}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const proc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const state = { proc, ready: false, buf: '', waiter: null };
  const failWaiter = (msg) => {
    if (state.waiter) { const w = state.waiter; state.waiter = null; w.reject(new Error(msg)); }
  };
  proc.stdout.on('data', (d) => {
    state.buf += d.toString();
    let idx;
    while ((idx = state.buf.indexOf('\n')) >= 0) {
      const line = state.buf.slice(0, idx).trim();
      state.buf = state.buf.slice(idx + 1);
      if (!line) continue;
      if (line === '__READY__') {
        state.ready = true;
        if (state.waiter && state.waiter.onReady) state.waiter.onReady();
        continue;
      }
      if (state.waiter && state.waiter.resolve) {
        const w = state.waiter;
        state.waiter = null;
        if (line.startsWith('OK:')) w.resolve(line.slice(3));
        else w.reject(new Error(line.replace(/^ERR:/, '') || 'Audio error'));
      }
    }
  });
  proc.on('exit', () => {
    if (audioWorker === state) audioWorker = null;
    failWaiter('Worker de audio cerrado');
  });
  proc.on('error', (e) => {
    if (audioWorker === state) audioWorker = null;
    failWaiter(e.message);
  });
  audioWorker = state;
  return state;
}
process.on('exit', () => { try { audioWorker?.proc?.kill(); } catch {} });

function runAudioWorker(cmdLine) {
  const run = () => new Promise((resolve, reject) => {
    const w = audioWorker || startAudioWorker();
    const timer = setTimeout(() => {
      if (w.waiter) { w.waiter = null; try { w.proc.kill(); } catch {} audioWorker = null; reject(new Error('Audio timeout')); }
    }, 10000);
    const send = () => {
      try { w.proc.stdin.write(cmdLine + '\n'); }
      catch (e) { clearTimeout(timer); w.waiter = null; reject(e); }
    };
    w.waiter = {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
      onReady: send
    };
    if (w.ready) send();
  });
  const next = audioQueue.then(run, run);
  audioQueue = next.catch(() => {});
  return next;
}

async function getAudioState() {
  const out = await runAudioWorker('state');
  const [lvl, m] = out.split('|');
  return { level: Number(lvl) || 0, muted: m === '1' };
}

async function getForegroundContext() {
  try {
    const out = await Promise.race([
      runAudioWorker('fg'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('fg timeout')), 300))
    ]);
    const [processName, title, fsFlag] = String(out || '').split('|');
    if (!processName && !title) return null;
    return { process: processName || '', title: title || '', fullscreen: fsFlag === '1' };
  } catch { return null; }
}

async function setAudioAction(payload = {}) {
  if (payload.action === 'media') {
    const keys = { playpause: 0xB3, next: 0xB0, prev: 0xB1, mute: 0xAD };
    const vk = keys[payload.cmd];
    if (!vk) throw new Error('Tecla multimedia desconocida');
    const out = await runAudioWorker(`media ${vk}`);
    const [lvl, m] = out.split('|');
    return { level: Number(lvl) || 0, muted: m === '1' };
  }
  const pct = typeof payload.level === 'number' ? Math.max(0, Math.min(100, Math.round(payload.level))) : -1;
  const muteFlag = payload.action === 'toggle_mute' ? 2 : (typeof payload.muted === 'boolean' ? (payload.muted ? 1 : 0) : -1);
  const out = await runAudioWorker(`set ${pct} ${muteFlag}`);
  const [lvl, m] = out.split('|');
  return { level: Number(lvl) || 0, muted: m === '1' };
}

async function captureScreen(destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fullPath = path.join(destDir, `captura-${stamp}.png`);
  const b64 = await runPsEncoded(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$g.Dispose()
$bmp.Save('${fullPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
$bmp.Dispose()
[Convert]::ToBase64String($ms.ToArray())
  `, 15000);
  return { path: fullPath, filename: path.basename(fullPath), image: `data:image/jpeg;base64,${b64}` };
}

function runShell({ shell = 'powershell', command = '', cwd }) {
  const spec = SHELLS[shell] || SHELLS.powershell;
  const workDir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  const trimmed = String(command || '').trim();
  if (!trimmed) return Promise.resolve({ ok: true, stdout: '', stderr: '', cwd: workDir, code: 0, durationMs: 0 });

  // Manejo directo de `cd <ruta>` para conservar el directorio entre comandos.
  const cdMatch = trimmed.match(/^cd(?:\s+["']?(.+?)["']?)?$/i);
  if (cdMatch) {
    const target = cdMatch[1] ? path.resolve(workDir, cdMatch[1].replace(/^~(?=$|[\\/])/, os.homedir())) : os.homedir();
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      return Promise.resolve({ ok: true, stdout: target, stderr: '', cwd: target, code: 0, durationMs: 1 });
    }
    return Promise.resolve({ ok: false, stdout: '', stderr: `Directorio no encontrado: ${target}`, cwd: workDir, code: 1, durationMs: 1 });
  }

  const started = Date.now();
  return new Promise((resolve) => {
    execFile(spec.bin, spec.args(trimmed), { cwd: workDir, timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').slice(0, MAX_SHELL_OUT),
        stderr: String(stderr || (err && !stderr ? err.message : '') || '').slice(0, MAX_SHELL_OUT),
        cwd: workDir,
        code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0),
        durationMs: Date.now() - started
      });
    });
  });
}

function isAllowedPath(targetPath, allowedRoots) {
  const resolved = path.resolve(targetPath).toLowerCase();
  return allowedRoots.some((root) => {
    const r = path.resolve(root).toLowerCase();
    return resolved === r || resolved.startsWith(r + path.sep);
  });
}

function listDirectoryEntries(dirPath, mediaTools) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  return entries
    .filter((e) => !e.name.startsWith('.git') && e.name !== 'node_modules')
    .slice(0, 80)
    .map((e) => {
      const full = path.join(dirPath, e.name);
      let size = 0;
      let mtime = 0;
      try {
        const st = fs.statSync(full);
        size = st.size;
        mtime = st.mtimeMs;
      } catch {}
      const kind = e.isDirectory() ? 'dir' : mediaTools.kindOf(e.name);
      const formats = e.isDirectory() ? [] : (mediaTools.TOOLS[kind] || []).filter(([k]) => mediaTools.FORMATS[k]).map(([k, label]) => ({ id: k, label }));
      return { name: e.name, path: full, isDir: e.isDirectory(), size, mtime, kind, formats };
    })
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || b.mtime - a.mtime);
}

const BOOT_ID = crypto.randomBytes(4).toString('hex');
function getAppVersion() {
  try {
    const st = fs.statSync(path.join(WEB_DIST_DIR, 'index.html'));
    return `${BOOT_ID}:${Math.round(st.mtimeMs)}`;
  } catch { return BOOT_ID; }
}

function createPanelHandler(deps) {
  const {
    config, saveConfig, PROYECTOS_DIR, ROOT_SHORTCUTS,
    ENGINE_LABELS, EXTRA_ENGINES, setDefaultModel, refreshEngines, agy, INSTRUCTIONS_PATH, router, routeRequest, FILE_ROOTS, engineLabel, syncAgent, quickSnapshot, gpu,
    getUsageSnapshot, getPlans, notify,
    doPowerAction, POWER_ACTIONS, detectRequestedEngine, executeWithEngine, ollamaModels,
    enqueueTask, buildChatPrompt, cleanPlainText, scanAppsAndLinks,
    queue, taskQueue, activeTasks, toolbox, brain, mediaTools, sendJson, readBody,
    getTunnelUrl, restartBot, browserBridge, getGamingState, getPerfState, meetingManager, events, hardware, gaming, gameToast, voice
  } = deps;

  const AUDIO_DIRS = () => [config.downloadDir, path.join(os.homedir(), 'Downloads')];
  const allowedRoots = [PROYECTOS_DIR, config.downloadDir, path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents')];
  const BLOCKED_FILES = /(\\|\/)(config\.json|\.env(\..*)?|.*\.pem|.*\.key|.*service-account.*\.json|fcm-tokens\.json|google-services\.json|local-config\.js|tunnel\.json|pcs\.json|.*\.keystore)$/i;
  const pendingPhoneActions = [];
  let chatDictateArmedUntil = 0;

  function queuePhoneAction(act, params = {}) {
    if (act === 'ring') {
      pendingPhoneActions.push({ id: Date.now(), action: 'ring' });
      fcm.sendPushToAll({ title: '🔔 Buscando teléfono', body: 'Corvy está haciendo sonar tu teléfono', data: { action: 'ring', time: String(Date.now()) } }).catch(() => {});
      return { ok: true, message: 'Señal de sonido enviada al teléfono.' };
    }
    if (act === 'open_url') {
      if (!params.url) return { ok: false, message: 'Falta url' };
      pendingPhoneActions.push({ id: Date.now(), action: 'open_url', url: params.url });
      fcm.sendPushToAll({ title: '🔗 Enlace de Corvy', body: params.url, data: { action: 'open_url', url: params.url } }).catch(() => {});
      return { ok: true, message: 'Enlace enviado al teléfono.' };
    }
    if (act === 'clipboard') {
      if (params.text) gui.setClipboard(params.text, 'phone');
      pendingPhoneActions.push({ id: Date.now(), action: 'clipboard', text: params.text });
      fcm.sendPushToAll({ title: '📋 Portapapeles sincronizado', body: String(params.text || '').slice(0, 80), data: { action: 'clipboard', text: params.text } }).catch(() => {});
      return { ok: true, message: 'Texto enviado al portapapeles del teléfono.' };
    }
    return { ok: false, message: 'Acción remota desconocida' };
  }

  // Abrir o enfocar mientras juegas o ves algo a pantalla completa: se hace de fondo, sin robar el foco.
  async function quietIfBusy(action, params) {
    if ((action !== 'open' && action !== 'focus' && action !== 'play_video') || params.forceFocus) return params;
    const gs = typeof getGamingState === 'function' ? getGamingState() : null;
    const fg = gs?.active ? null : await getForegroundContext();
    if (gs?.active || fg?.fullscreen || /league of legends|valorant|cs2|overwatch|elden ring|fortnite/i.test(`${fg?.process || ''} ${fg?.title || ''}`)) {
      params.silent = true;
      if (action === 'open') params.active = false;
    }
    return params;
  }

  // Los sitios se abren en el navegador conectado, sin robar el foco si estás jugando; sin extensión, en el predeterminado.
  const launchUrl = launcher.openWithWindows;
  launcher.configure({
    projectsDir: () => PROYECTOS_DIR,
    restartCorvy: restartBot,
    openUrl: async (url) => {
      if (!browserBridge?.status().connected) return launchUrl(url);
      try { await browserBridge.exec('open', await quietIfBusy('open', { url })); return { ok: true }; } catch { return launchUrl(url); }
    }
  });

  const optionLine = (v, chosen = false) =>
    `[OPCION${chosen ? '*' : ''}] ${v.title.replace(/\|/g, '/')} | ${v.url} | ${v.thumb} | ${[v.channel, v.duration].filter(Boolean).join(' · ').replace(/\|/g, '/')}`;

  // Órdenes de navegador sin IA (src/web-intents.js). Devuelve el texto de respuesta, ya verificado contra la extensión.
  async function runWebIntent(intent) {
    if (!browserBridge?.status().connected) return 'La extensión de Corvy no está conectada al navegador. Revisa que el ícono diga ON.';
    if (intent.type === 'open') {
      const d = await browserBridge.exec('open', await quietIfBusy('open', { url: intent.url }));
      const name = intent.site.charAt(0).toUpperCase() + intent.site.slice(1);
      return d?.reused ? `Listo, usé la pestaña de ${name} que ya tenías abierta.` : `Listo, abrí ${name}.`;
    }
    if (intent.type === 'fullscreen') {
      const d = await browserBridge.exec('fullscreen', { exit: intent.exit }, 15000);
      if (intent.exit) return d?.exited ? 'Listo, salí de pantalla completa.' : 'No pude salir de pantalla completa; prueba con Esc.';
      if (d?.fullscreen) return `Listo, ${d.title ? `«${d.title.replace(/ - YouTube$/, '')}» quedó` : 'quedó'} en pantalla completa.`;
      if (d?.windowFullscreen) return 'No pude poner el video en pantalla completa. Dejé la ventana del navegador en pantalla completa (F11 para salir).';
      return 'No pude ponerlo en pantalla completa.';
    }
    if (intent.type === 'yt_videos') {
      const d = await browserBridge.exec('yt_videos', await quietIfBusy('open', { limit: 8, query: intent.query }), 25000);
      const items = d?.items || [];
      if (!items.length) return 'No encontré videos en YouTube ahora mismo. ¿Lo intento de nuevo?';
      if (intent.random) {
        const i = Math.floor(Math.random() * items.length);
        const rest = items.filter((_, j) => j !== i);
        return ['Elegí este al azar. Tócalo para reproducirlo, o elige otro:', optionLine(items[i], true), ...rest.map((v) => optionLine(v))].join('\n');
      }
      return [intent.query ? `Videos de «${intent.query}». Toca uno para reproducirlo:` : 'Esto hay en tu portada de YouTube. Toca uno para reproducirlo:', ...items.map((v) => optionLine(v))].join('\n');
    }
    return null;
  }
  const chatJobs = new Map();
  let chatJobSeq = 1;

  function pruneJobs() {
    const cutoff = Date.now() - 3600000;
    for (const [k, v] of chatJobs.entries()) {
      if (v.status !== 'queued' && v.status !== 'running' && v.createdAt < cutoff) chatJobs.delete(k);
    }
  }

  function serializeJob(j) {
    const queuePos = j.status === 'queued' && queue ? queue.positionOf(j.taskId) : 0;
    return {
      ...j,
      ctl: undefined,
      queuePos,
      partial: j.status === 'done' || j.status === 'cancelled' ? '' : cleanChatText(j.partial || '').replace(/^Listo\.$/, '')
    };
  }

  // Barra de actividad: una foto por segundo a los paneles conectados, solo mientras haya algo en curso.
  const activityClients = new Set();
  let activityTimer = null;
  let activityWasBusy = false;
  const activitySnapshot = () => activity.build({
    jobs: [...chatJobs.values()],
    active: [...activeTasks],
    pending: taskQueue,
    positionOf: queue?.positionOf,
    meeting: meetingManager?.status?.() || null,
    maxParallel: queue?.maxParallel || 2
  });
  function startActivityStream() {
    if (activityTimer) return;
    activityTimer = setInterval(() => {
      if (!activityClients.size) { clearInterval(activityTimer); activityTimer = null; return; }
      const snap = activitySnapshot();
      const busy = snap.items.length > 0;
      if (!busy && !activityWasBusy) return;
      activityWasBusy = busy;
      const msg = `event: activity\ndata: ${JSON.stringify(snap)}\n\n`;
      for (const client of activityClients) { try { client.write(msg); } catch {} }
    }, 1000);
    activityTimer.unref?.();
  }
  const signal = (job) => { job.lastSignalAt = Date.now(); };

  function cancelChatQueuedJobs(chatId) {
    queue?.cancelByChat?.(chatId);
    for (const [k, v] of chatJobs.entries()) {
      if (v.chatId === chatId && v.status !== 'running') chatJobs.delete(k);
    }
  }

  const gzipCache = new Map();
  function serveStatic(res, filePath, contentType, req = null) {
    let stat;
    try { stat = fs.statSync(filePath); } catch { res.writeHead(404); return res.end(); }
    const isHtml = contentType.includes('text/html');
    const isCompressible = isHtml || contentType.includes('javascript') || contentType.includes('text/css');
    // Los archivos de dist/app llevan un hash en el nombre: si cambian, cambia la URL.
    const isHashed = filePath.includes(`${path.sep}dist${path.sep}app${path.sep}`);
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': isHtml ? 'no-cache' : isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'
    };
    let body;
    if (isCompressible && /\bgzip\b/.test(String(req?.headers['accept-encoding'] || ''))) {
      let hit = gzipCache.get(filePath);
      if (!hit || hit.mtime !== stat.mtimeMs) {
        if (gzipCache.size >= 20) gzipCache.clear();
        hit = { mtime: stat.mtimeMs, body: zlib.gzipSync(fs.readFileSync(filePath)) };
        gzipCache.set(filePath, hit);
      }
      body = hit.body;
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    } else {
      body = fs.readFileSync(filePath);
    }
    res.writeHead(200, headers);
    return res.end(body);
  }

  function authCookieHeader(req, token) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];
    return `corvy_auth=${signToken(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${isHttps ? '; Secure' : ''}`;
  }
  function sessionCookieHeader(req, sessToken) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];
    return `corvy_sess=${sessToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
  }
  const tooMany = (res, secs) => {
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(secs), 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: false, message: `Demasiados intentos fallidos. Espera ${Math.ceil(secs / 60)} min.` }));
  };

  return async function handlePanelRequest(req, res) {
    const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1:4322'}`);
    const pathname = urlObj.pathname;

    // CORS exclusivo para la extensión local en Chromium/Edge/Firefox
    const reqOrigin = req.headers.origin;
    if (reqOrigin && isExtOrigin(reqOrigin) && LOCAL_HOSTS.has(String(req.headers.host || ''))) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-corvy-token, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }

    // Estáticos de marca públicos para icono/PWA y shell Vue
    if (req.method === 'GET' && pathname === '/assets/corvy.jpg') {
      return serveStatic(res, path.join(ASSETS_DIR, 'corvy.jpg'), 'image/jpeg');
    }
    if (req.method === 'GET' && pathname === '/assets/corvy.ico') {
      return serveStatic(res, path.join(ASSETS_DIR, 'corvy.ico'), 'image/x-icon');
    }
    if (req.method === 'GET' && pathname === '/manifest.webmanifest') {
      return sendJson(res, 200, {
        name: 'corvyOS',
        short_name: 'corvyOS',
        start_url: '/',
        display: 'standalone',
        background_color: '#0a0d16',
        theme_color: '#0a0d16',
        icons: [{ src: '/assets/corvy.jpg', sizes: '1024x1024', type: 'image/jpeg' }]
      });
    }
    if (req.method === 'GET' && pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(`
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('/');
  }));
});
      `.trim());
    }

    // Límite de intentos: una IP con muchos fallos (o un ataque repartido) recibe 429 un rato. El PC local nunca se bloquea.
    const clientIp = authGuard.clientIp(req);
    const localDesk = isLocalDesktop(req);
    const lockSecs = localDesk ? 0 : authGuard.lockedFor(clientIp);
    const isAuthAttempt = urlObj.searchParams.has('token') || urlObj.searchParams.has('pair') || pathname === '/api/auth/login' || pathname === '/api/pair/redeem';
    if (lockSecs && (isAuthAttempt || pathname.startsWith('/api/'))) return tooMany(res, lockSecs);

    // Vinculación por código de un solo uso (?pair=CODE del QR): se canjea por una sesión revocable en cookie HttpOnly.
    const pairParam = urlObj.searchParams.get('pair');
    if (req.method === 'GET' && pairParam !== null) {
      const sess = authGuard.redeemPairCode(pairParam, { device: String(req.headers['user-agent'] || '').slice(0, 60), ip: clientIp });
      if (sess) {
        authGuard.recordSuccess(clientIp);
        res.writeHead(302, { 'Set-Cookie': sessionCookieHeader(req, sess.token), 'Location': '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      authGuard.recordFailure(clientIp, 'código de vinculación inválido o usado');
      res.writeHead(302, { 'Location': '/?auth_error=1' });
      return res.end();
    }

    // Canje de ?token= por cookie HttpOnly segura y limpieza de barra URL.
    // Compatibilidad con la app Android y enlaces antiguos; con "strictAuth": true en la config se rechaza (usar ?pair=).
    const tokenParam = urlObj.searchParams.get('token');
    if (req.method === 'GET' && tokenParam !== null) {
      if (config.strictAuth === true && !localDesk) {
        authGuard.recordFailure(clientIp, 'token en la URL rechazado (strictAuth)');
        res.writeHead(302, { 'Location': '/?auth_error=url_token' });
        return res.end();
      }
      if (config.panelToken && safeEq(tokenParam.trim(), config.panelToken)) {
        authGuard.recordSuccess(clientIp);
        res.writeHead(302, {
          'Set-Cookie': authCookieHeader(req, config.panelToken),
          'Location': pathname === '/' ? '/' : pathname,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer'
        });
        return res.end();
      }
      authGuard.recordFailure(clientIp, 'token inválido en la URL');
      res.writeHead(302, { 'Location': '/?auth_error=1' });
      return res.end();
    }

    // Login desde Vue AuthGate (token) o desde la app con un código de vinculación ({ code }).
    if (req.method === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/pair/redeem')) {
      try {
        const { token, code, device } = JSON.parse(await readBody(req) || '{}');
        if (code) {
          const sess = authGuard.redeemPairCode(code, { device: device || String(req.headers['user-agent'] || '').slice(0, 60), ip: clientIp });
          if (sess) {
            authGuard.recordSuccess(clientIp);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookieHeader(req, sess.token) });
            return res.end(JSON.stringify({ ok: true, token: sess.token, sessionId: sess.id }));
          }
        } else if (config.panelToken && safeEq(String(token || '').trim(), config.panelToken)) {
          authGuard.recordSuccess(clientIp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Set-Cookie': authCookieHeader(req, config.panelToken)
          });
          return res.end(JSON.stringify({ ok: true }));
        }
      } catch {}
      if (!localDesk) authGuard.recordFailure(clientIp, pathname === '/api/pair/redeem' ? 'código inválido' : 'login inválido');
      return sendJson(res, 401, { ok: false, message: 'Token o código inválido' });
    }

    // Shell SPA en Vue (sin datos privados; los endpoints /api/* exigen autenticación)
    if (req.method === 'GET' && pathname === '/') {
      const distHtml = path.join(WEB_DIST_DIR, 'index.html');
      if (!fs.existsSync(distHtml)) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Panel web no compilado. Ejecuta: npm run web:build');
      }
      return serveStatic(res, distHtml, 'text/html; charset=utf-8', req);
    }
    if (req.method === 'GET' && pathname.startsWith('/app/')) {
      const rel = path.normalize(pathname).replace(/^[/\\]+/, '');
      const target = path.resolve(WEB_DIST_DIR, rel);
      if (!target.startsWith(path.resolve(WEB_DIST_DIR) + path.sep) || !fs.existsSync(target)) {
        res.writeHead(404); return res.end();
      }
      const ext = path.extname(target).toLowerCase();
      const mime = ext === '.js' ? 'application/javascript; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : 'application/octet-stream';
      return serveStatic(res, target, mime, req);
    }

    // Descarga temporal de Mini-Corvy por enlace con expiración (sin acceso al panel)
    if (req.method === 'GET' && pathname === '/api/mini/download') {
      const invite = mini.verifyInvite(urlObj.searchParams.get('invite'));
      if (!invite) return sendJson(res, 401, { ok: false, message: 'Enlace de descarga inválido o expirado.' });
      const format = String(urlObj.searchParams.get('format') || 'zip').toLowerCase();
      try {
        if (format === 'exe') {
          const exeBuf = await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
            'Content-Length': exeBuf.length,
            'Cache-Control': 'no-store',
          });
          return res.end(exeBuf);
        }
        const zipBuf = await exportMini.buildMiniZipBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.zip"',
          'Content-Length': zipBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(zipBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar el paquete: ${e.message}` });
      }
    }

    // Endpoints unilaterales para el agente Mini-Corvy (solo token de agente, sin acceso al panel)
    if (pathname.startsWith('/api/mini/agent/')) {
      const dataDir = path.join(__dirname, '..', '..', 'data');
      const agentTok = req.headers['x-mini-token'] || req.headers['x-corvy-token'];
      if (!mini.isValidAgentToken(agentTok, dataDir)) {
        return sendJson(res, 401, { ok: false, message: 'Token de agente Mini-Corvy inválido.' });
      }
      if (req.method === 'GET' && pathname === '/api/mini/agent/version') {
        try {
          const crypto = require('crypto');
          const exePath = path.join(os.homedir(), 'Downloads', 'Corvy', 'Mini-Corvy.exe');
          if (!fs.existsSync(exePath)) {
            return sendJson(res, 200, { ok: true, available: false });
          }
          const st = fs.statSync(exePath);
          const hash = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
          return sendJson(res, 200, { ok: true, available: true, sha256: hash, size: st.size, mtimeMs: st.mtimeMs });
        } catch (e) {
          return sendJson(res, 500, { ok: false, message: e.message });
        }
      }
      if (req.method === 'GET' && pathname === '/api/mini/agent/update.exe') {
        try {
          const exePath = path.join(os.homedir(), 'Downloads', 'Corvy', 'Mini-Corvy.exe');
          const exeBuf = fs.existsSync(exePath)
            ? fs.readFileSync(exePath)
            : await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
            'Content-Length': exeBuf.length,
            'Cache-Control': 'no-store',
          });
          return res.end(exeBuf);
        } catch (e) {
          return sendJson(res, 500, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/corvy-installed') {
        // Aviso del script de instalación remota (src/server/corvy-install.js): al quedar listo, vincula el PC.
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const st = corvyInstall.report(body, {
            onLinked: ({ name, link }) => {
              pcs.add({ name, link });
              notifyCenter.add('system', `Corvy quedó instalado en ${name}`, 'Ya puedes pedirle cosas: «en ' + name + ', …». Falta iniciar sesión en los modelos desde su panel.');
            }
          });
          if (st.stage === 'error') notifyCenter.add('system', `No se pudo instalar Corvy en ${st.nodeName || 'el otro PC'}`, st.error || 'Revisa corvy-instalacion.log en ese PC.');
          return sendJson(res, 200, { ok: true, stage: st.stage });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/heartbeat') {
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const r = mini.heartbeat(body);
          return sendJson(res, 200, { ok: true, node: r.node, commands: r.commands });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/result') {
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const entry = mini.reportResult(body.nodeId, body.cmdId, body);
          return sendJson(res, 200, { ok: true, entry });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/screenshot') {
        try {
          const nodeId = urlObj.searchParams.get('nodeId') || '';
          const cmdId = urlObj.searchParams.get('cmdId') || '';
          const buf = await readRaw(req, 25 * 1024 * 1024);
          const capDir = path.join(config.downloadDir || path.join(os.homedir(), 'Downloads', 'Corvy'), 'Capturas');
          const saved = mini.saveScreenshot(capDir, nodeId, cmdId, buf);
          return sendJson(res, 200, { ok: true, ...saved });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/stream') {
        const nodeId = urlObj.searchParams.get('nodeId') || '';
        if (!nodeId) return sendJson(res, 400, { ok: false, message: 'nodeId requerido.' });
        let acc = Buffer.alloc(0);
        req.on('data', (chunk) => {
          acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
          while (acc.length > 4) {
            const soi = acc.indexOf(Buffer.from([0xff, 0xd8]));
            if (soi === -1) { acc = Buffer.alloc(0); break; }
            if (soi > 0) acc = acc.subarray(soi);
            const eoi = acc.indexOf(Buffer.from([0xff, 0xd9]), 2);
            if (eoi === -1) break;
            const frame = acc.subarray(0, eoi + 2);
            mini.pushStreamFrame(nodeId, frame);
            acc = acc.subarray(eoi + 2);
          }
          if (acc.length > 8 * 1024 * 1024) acc = Buffer.alloc(0);
        });
        req.on('end', () => {
          if (!res.writableEnded) sendJson(res, 200, { ok: true });
        });
        req.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        return;
      }
      if (req.method === 'GET' && pathname.startsWith('/api/mini/agent/transfer/')) {
        const trId = pathname.slice('/api/mini/agent/transfer/'.length);
        const tr = mini.getTransfer(trId);
        if (!tr) return sendJson(res, 404, { ok: false, message: 'Transferencia no encontrada o expirada.' });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': tr.size,
          'Cache-Control': 'no-store',
        });
        return fs.createReadStream(tr.filePath).pipe(res);
      }
      return sendJson(res, 404, { ok: false, message: 'Ruta de agente no válida.' });
    }

    if (!isAuthorizedPanelRequest(req, config.panelToken)) {
      const dlSig = urlObj.searchParams.get('dl');
      const validDl = req.method === 'GET' && (pathname === '/api/download' || pathname === '/api/office/preview') && dlSig && safeEq(dlSig, signToken(config.panelToken));
      if (!validDl) {
        if (carriesCredentials(req) && !localDesk) authGuard.recordFailure(clientIp, `credencial inválida en ${pathname.slice(0, 40)}`);
        return sendJson(res, 401, { ok: false, message: 'No autorizado' });
      }
    }

    // Vinculación y dispositivos: código de un solo uso para el QR, lista de sesiones, revocar y rotar el token.
    if (req.method === 'POST' && pathname === '/api/pair/code') {
      const body = JSON.parse(await readBody(req) || '{}');
      const pc = authGuard.createPairCode({ label: body.label || 'Dispositivo' });
      const base = typeof getTunnelUrl === 'function' && body.via === 'tunnel' ? getTunnelUrl() : '';
      return sendJson(res, 200, { ok: true, ...pc, link: base ? `${base}/?pair=${pc.code}` : `/?pair=${pc.code}` });
    }
    if (req.method === 'GET' && pathname === '/api/sessions') {
      return sendJson(res, 200, { ok: true, sessions: authGuard.listSessions(), strictAuth: config.strictAuth === true });
    }
    if (req.method === 'POST' && pathname === '/api/sessions') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'revoke' && body.id) return sendJson(res, 200, { ok: authGuard.revokeSession(String(body.id)) });
      if (body.action === 'revoke_all') return sendJson(res, 200, { ok: true, revoked: authGuard.revokeAll(), message: 'Cerré todas las sesiones de dispositivos vinculados.' });
      if (body.action === 'rotate') {
        if (!localDesk) return sendJson(res, 403, { ok: false, message: 'Rota el token desde el PC, no de forma remota.' });
        config.panelToken = crypto.randomBytes(24).toString('hex');
        saveConfig(config);
        authGuard.revokeAll();
        return sendJson(res, 200, { ok: true, message: 'Token del panel rotado y sesiones cerradas. Vuelve a vincular la app y la extensión.' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }
    // Asistente de Tailscale (acceso desde el teléfono): estado, instalación y enlace para iniciar sesión.
    // Asistente de primera vez: detecta agy, opencode, Ollama y la extensión, y guarda nombre y fin del asistente.
    // "Lo que sé de ti": memoria, reglas, atajos, rutinas, nombre y usos, visibles y corregibles.
    if (req.method === 'GET' && pathname === '/api/profile') {
      return sendJson(res, 200, { ok: true, ...profile.read(config), ideas: brain.ideas() });
    }
    if (req.method === 'GET' && pathname === '/api/profile/export') {
      const name = `perfil-corvy-${new Date().toISOString().slice(0, 10)}.json`;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
      return res.end(JSON.stringify(profile.exportProfile(config), null, 2));
    }
    if (req.method === 'POST' && pathname === '/api/profile') {
      const body = JSON.parse(await readBody(req, 2000000) || '{}');
      try {
        if (body.action === 'identity') {
          const name = String(body.ownerName || '').trim().slice(0, 40);
          if (!name) throw new Error('Tu nombre o alias no puede quedar vacío.');
          config.ownerName = name;
          config.uses = profile.cleanUses(body.uses);
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Guardado. Lo uso desde tu próximo mensaje.' });
        }
        if (body.action === 'features') {
          config.features = profile.cleanFeatures(body.features);
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Listo, ya quedó así.' });
        }
        if (body.action === 'edit') { profile.editLine(body.kind, Number(body.line), body.old, body.text); syncAgent?.(); return sendJson(res, 200, { ok: true, message: body.text ? 'Corregido.' : 'Olvidado.' }); }
        if (body.action === 'add') { profile.addFact(body.text); return sendJson(res, 200, { ok: true, message: 'Lo voy a recordar.' }); }
        if (body.action === 'delete_shortcut') { brain.deleteShortcut(String(body.trigger || '')); return sendJson(res, 200, { ok: true, message: 'Atajo borrado.' }); }
        if (body.action === 'delete_routine') {
          const list = brain.loadRoutines().filter((_, i) => i !== Number(body.index));
          fs.writeFileSync(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
          return sendJson(res, 200, { ok: true, message: 'Rutina borrada.' });
        }
        if (body.action === 'import') {
          const who = profile.importProfile(body.profile);
          if (who.ownerName) config.ownerName = who.ownerName;
          config.uses = who.uses;
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Perfil importado. Tu perfil anterior quedó respaldado.' });
        }
        if (body.action === 'reset') {
          if (body.confirm !== 'olvidar') throw new Error('Escribe "olvidar" para confirmar.');
          profile.reset(); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Olvidé todo lo aprendido. Quedó un respaldo en data/memory-backups.' });
        }
        throw new Error('Acción desconocida.');
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/setup') {
      const engines = urlObj.searchParams.get('detect') === '1' ? await setup.status({ agy, opencode, browserBridge }) : null;
      return sendJson(res, 200, { ok: true, done: !!config.setupDone, ownerName: config.ownerName || '', uses: profile.cleanUses(config.uses), usesCatalog: profile.USES, engines });
    }
    if (req.method === 'POST' && pathname === '/api/setup') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action) {
        // Instalar o abrir ventanas solo desde este PC, nunca desde el teléfono o el túnel.
        if (!isLocalDesktop(req)) return sendJson(res, 403, { ok: false, message: 'Esto se hace desde el PC donde corre Corvy.' });
        return sendJson(res, 200, await setup.act(body.action, { agy }));
      }
      if (typeof body.ownerName === 'string') config.ownerName = body.ownerName.trim().slice(0, 40);
      if (Array.isArray(body.uses)) config.uses = profile.cleanUses(body.uses);
      if (body.done && !config.ownerName) return sendJson(res, 400, { ok: false, message: 'Falta tu nombre o alias.' });
      if (body.done) { config.setupDone = true; refreshEngines?.().catch?.(() => {}); syncAgent?.(); }
      saveConfig(config);
      return sendJson(res, 200, { ok: true, message: body.done ? 'Corvy quedó listo.' : 'Guardado.' });
    }
    if (req.method === 'GET' && pathname === '/api/tailscale') {
      return sendJson(res, 200, { ok: true, ...(await tailscale.status()) });
    }
    if (req.method === 'POST' && pathname === '/api/tailscale') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'install') return sendJson(res, 200, await tailscale.install());
      if (body.action === 'login') return sendJson(res, 200, await tailscale.login());
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }
    /*
     * Otros PC con Corvy (src/server/pcs.js). El acceso es en un sentido: este PC guarda los que puede abrir;
     * un PC que no está en la lista no se puede abrir desde aquí. El "enlace de vinculación" de este PC
     * (Tailscale + token) es lo que se pega en otro PC para que este aparezca en su selector.
     */
    if (req.method === 'GET' && pathname === '/api/pcs') {
      const tailscaleIp = await tailscale.ip();
      return sendJson(res, 200, {
        ok: true,
        self: { name: config.pcName || os.hostname() },
        pairLink: tailscaleIp && config.panelToken ? `http://${tailscaleIp}:4322/?token=${config.panelToken}` : null,
        pcs: pcs.list()
      });
    }
    if (req.method === 'POST' && pathname === '/api/pcs') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'add') return sendJson(res, 200, { ok: true, pc: pcs.add({ name: body.name, link: body.link }), pcs: pcs.list() });
        if (body.action === 'remove') { pcs.remove(String(body.id || '')); return sendJson(res, 200, { ok: true, pcs: pcs.list() }); }
        return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/mini') {
      return sendJson(res, 200, { ok: true, nodes: mini.list(), installs: corvyInstall.statusByNode() });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/mini/stream/')) {
      const nodeId = decodeURIComponent(pathname.slice('/api/mini/stream/'.length));
      if (!nodeId) return sendJson(res, 400, { ok: false, message: 'nodeId requerido.' });
      res.writeHead(200, {
        'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
        'Connection': 'keep-alive',
      });
      mini.subscribeStream(nodeId, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/mini/package.exe') {
      try {
        const exeBuf = await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
          'Content-Length': exeBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(exeBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar Mini-Corvy.exe: ${e.message}` });
      }
    }
    if (req.method === 'GET' && pathname === '/api/mini/package.zip') {
      try {
        const zipBuf = await exportMini.buildMiniZipBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.zip"',
          'Content-Length': zipBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(zipBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar el ZIP: ${e.message}` });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/invite') {
      const body = JSON.parse(await readBody(req) || '{}');
      const inv = mini.createInvite(body.ttlMinutes || 30);
      const { candidates } = await exportMini.resolveUrls(typeof getTunnelUrl === 'function' ? getTunnelUrl() : null);
      return sendJson(res, 200, {
        ok: true,
        token: inv.token,
        expiresAt: inv.expiresAt,
        ttlMinutes: inv.ttlMinutes,
        urls: candidates.map((u) => `${u}/api/mini/download?invite=${inv.token}`),
        exeUrls: candidates.map((u) => `${u}/api/mini/download?invite=${inv.token}&format=exe`),
      });
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-file') {
      try {
        const nodeId = urlObj.searchParams.get('nodeId') || '';
        const filename = urlObj.searchParams.get('name') || `archivo-${Date.now()}`;
        const extract = urlObj.searchParams.get('extract') === '1';
        const open = urlObj.searchParams.get('open') === '1';
        const buf = await readRaw(req, 100 * 1024 * 1024);
        const stagingDir = path.join(__dirname, '..', '..', 'data', 'mini-staging');
        const tr = mini.stageFile(stagingDir, nodeId, { filename, buffer: buf, extract, open });
        const cmd = mini.enqueue(nodeId, {
          type: 'receive_file',
          payload: { transferId: tr.id, filename: tr.filename, size: tr.size, extract: tr.extract, open: tr.open },
        });
        return sendJson(res, 200, { ok: true, transfer: { id: tr.id, filename: tr.filename, size: tr.size }, command: cmd, nodes: mini.list() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/start') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const stagingDir = path.join(__dirname, '..', '..', 'data', 'mini-staging');
        const batch = mini.createBatch(stagingDir, body.nodeId, body.folderName || 'proyecto');
        return sendJson(res, 200, { ok: true, batchId: batch.id, folderName: batch.folderName });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/file') {
      try {
        const batchId = urlObj.searchParams.get('batchId') || '';
        const relPath = urlObj.searchParams.get('relPath') || '';
        const buf = await readRaw(req, 50 * 1024 * 1024);
        const info = mini.addBatchFile(batchId, relPath, buf);
        return sendJson(res, 200, { ok: true, ...info });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/commit') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const stagingDir = path.join(__dirname, '..', '..', 'data', 'mini-staging');
        const tr = await mini.commitBatch(stagingDir, body.batchId, { open: !!body.open });
        const cmd = mini.enqueue(tr.nodeId, {
          type: 'receive_file',
          payload: { transferId: tr.id, filename: tr.filename, folderName: tr.folderName, size: tr.size, extract: true, open: tr.open },
        });
        return sendJson(res, 200, { ok: true, transfer: { id: tr.id, filename: tr.filename, size: tr.size }, command: cmd, nodes: mini.list() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'exec') {
          const cmd = mini.enqueue(body.nodeId, { type: body.type, payload: body.payload });
          const result = body.wait ? await mini.waitForResult(body.nodeId, cmd.id, body.timeoutMs || 15000) : null;
          return sendJson(res, 200, { ok: true, command: cmd, result, nodes: mini.list() });
        }
        if (body.action === 'install_corvy') {
          const node = mini.list().find((n) => n.id === body.nodeId);
          if (!node) throw new Error('Ese Mini-Corvy ya no está en la lista.');
          if (!node.online) throw new Error(`${node.name || node.id} no está conectado ahora.`);
          const ip = await tailscale.ip();
          let repoUrl = '';
          try { repoUrl = require('child_process').execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8', windowsHide: true }).trim(); } catch {}
          const { command } = corvyInstall.start({
            nodeId: node.id,
            nodeName: node.name || node.hostname || node.id,
            mainUrl: ip ? `http://${ip}:4322` : '',
            repoUrl,
            agentToken: mini.getOrCreateAgentToken(path.join(__dirname, '..', '..', 'data'))
          });
          mini.enqueue(node.id, { type: 'shell', payload: { command } });
          return sendJson(res, 200, { ok: true, message: `Instalando Corvy en ${node.name || node.id}. Tarda unos minutos; te aviso cuando quede listo.`, nodes: mini.list(), installs: corvyInstall.statusByNode() });
        }
        if (body.action === 'remove') {
          mini.remove(body.nodeId);
          return sendJson(res, 200, { ok: true, nodes: mini.list() });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/tunnel') {
      const tUrl = typeof getTunnelUrl === 'function' ? getTunnelUrl() : null;
      const tailscaleIp = await tailscale.ip();
      const lanIp = lanAddress();
      return sendJson(res, 200, {
        ok: true,
        tunnelUrl: tUrl,
        tailscaleUrl: tailscaleIp ? `http://${tailscaleIp}:4322` : null,
        lanUrl: lanIp ? `http://${lanIp}:4322` : null,
        token: config.panelToken
      });
    }

    if (req.method === 'GET' && pathname === '/api/status') {
      const [usage, plans] = await Promise.all([getUsageSnapshot(), getPlans().catch(() => [])]);
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      let diskFreeGb = 0;
      let diskTotalGb = 0;
      try {
        const s = fs.statfsSync('C:');
        diskTotalGb = Math.round((s.bsize * s.blocks) / (1024 ** 3));
        diskFreeGb = Math.round((s.bsize * s.bfree) / (1024 ** 3));
      } catch {}
      return sendJson(res, 200, {
        ...usage,
        ownerName: config.ownerName || '',
        features: profile.features(config),
        ui: uiPrefs.load(),
        queued: taskQueue.length,
        maxParallel: queue?.maxParallel || 2,
        activeTasks: [...activeTasks].map((t) => ({ id: t.id, title: t.title, engine: t.engine, chatId: t.chatId || null })),
        queuedTasks: taskQueue.map((t, i) => ({ id: t.id, title: t.title, engine: t.engine, chatId: t.chatId || null, pos: queue?.positionOf?.(t.id) || i + 1 })),
        model: config.defaultModel,
        modelLabel: engineLabel(config.defaultModel),
        models: ENGINE_LABELS,
        plans,
        away: !!config.away,
        autoEcoMinutes: config.autoEcoMinutes || 0,
        host: os.hostname(),
        uptimeHours: Number((os.uptime() / 3600).toFixed(1)),
        cpuModel: (os.cpus()[0]?.model || 'CPU').replace(/\(R\)|\(TM\)|Processor/g, '').trim(),
        ramUsedGb: Number(((totalMem - freeMem) / (1024 ** 3)).toFixed(1)),
        ramTotalGb: Number((totalMem / (1024 ** 3)).toFixed(1)),
        diskFreeGb,
        diskTotalGb,
        historyCount: brain.historyCount(),
        unread: notify.unread(),
        gaming: typeof getGamingState === 'function' ? getGamingState() : { active: false },
        perf: typeof getPerfState === 'function' ? getPerfState() : { mode: 'normal' },
        meeting: meetingManager ? meetingManager.status() : { recording: false },
        dlToken: config.panelToken ? signToken(config.panelToken) : '',
        appVersion: getAppVersion()
      });
    }

    if (req.method === 'GET' && pathname === '/api/models') {
      if (urlObj.searchParams.get('refresh') === '1') await refreshEngines();
      return sendJson(res, 200, {
        ok: true,
        current: config.defaultModel,
        agy: agy.catalogView(),
        extras: Object.entries(EXTRA_ENGINES).map(([id, label]) => ({ id, label })),
        warm: agy.poolInfo(),
        updatedAt: agy.loadCatalog().updatedAt
      });
    }

    if (req.method === 'GET' && pathname === '/api/router') {
      const spent = agy.corvySpentToday();
      return sendJson(res, 200, {
        ok: true,
        auto: config.defaultModel === 'auto',
        tasks: Object.entries(router.TASKS).map(([id, t]) => ({ id, label: t.label, fallback: t.model, model: (config.routing || {})[id] || t.model, today: spent.byTask[id] || { tokens: 0, calls: 0 } })),
        budget: config.dailyBudget || {},
        spent: spent.byModel,
        sessionMaxTurns: config.sessionMaxTurns || 5,
        cheap: router.CHEAP
      });
    }
    if (req.method === 'POST' && pathname === '/api/router') {
      const body = JSON.parse(await readBody(req) || '{}');
      const valid = (id) => typeof id === 'string' && !!ENGINE_LABELS[id];
      if (body.routing && typeof body.routing === 'object') {
        config.routing = Object.fromEntries(Object.entries(body.routing).filter(([k, v]) => router.TASKS[k] && valid(v)));
      }
      if (body.dailyBudget && typeof body.dailyBudget === 'object') {
        config.dailyBudget = Object.fromEntries(Object.entries(body.dailyBudget).map(([k, v]) => [k, Math.max(0, Math.round(Number(v) || 0))]).filter(([k, v]) => valid(k) && v > 0));
      }
      if (body.sessionMaxTurns) {
        config.sessionMaxTurns = Math.max(2, Math.min(60, Number(body.sessionMaxTurns) || 8));
        agy.setSessionMaxTurns(config.sessionMaxTurns);
      }
      saveConfig(config);
      if (typeof body.auto === 'boolean') setDefaultModel(body.auto ? 'auto' : (ENGINE_LABELS[config.lastFixedModel] ? config.lastFixedModel : router.CHEAP));
      return sendJson(res, 200, { ok: true, message: 'Orquestador guardado.' });
    }

    // Proveedores de modelos externos (opencode): claves, modelos disponibles y orden de respaldo.
    // Las claves se guardan en el archivo de opencode y nunca se devuelven.
    if (req.method === 'GET' && pathname === '/api/llm') {
      const models = await opencode.listModels(urlObj.searchParams.get('refresh') === '1');
      return sendJson(res, 200, {
        ok: true,
        providers: opencode.providers(),
        fallback: opencode.configuredModels(),
        defaults: opencode.DEFAULT_MODELS,
        models: models.list,
        modelsError: models.error || null,
        modelsAt: models.at
      });
    }
    if (req.method === 'POST' && pathname === '/api/llm/key') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.remove) opencode.removeKey(body.provider);
        else opencode.setKey(body.provider, body.key);
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
      return sendJson(res, 200, { ok: true, message: body.remove ? 'Clave quitada.' : 'Clave guardada.' });
    }
    if (req.method === 'POST' && pathname === '/api/llm/fallback') {
      const body = JSON.parse(await readBody(req) || '{}');
      const models = Array.isArray(body.models) ? [...new Set(body.models.filter(opencode.isExternalModel))].slice(0, 20) : [];
      opencode.saveSettings({ fallbackModels: models });
      return sendJson(res, 200, { ok: true, fallback: opencode.configuredModels(), message: 'Orden de respaldo guardado.' });
    }
    // Escalera de modelos: orden de familias, mínimo de cuota y qué familias usan el navegador.
    if (req.method === 'GET' && pathname === '/api/ladder') {
      const [quota, ollama] = await Promise.all([agy.fetchQuota().catch(() => null), ollamaModels()]);
      const available = Object.keys(ENGINE_LABELS).filter((id) => !EXTRA_ENGINES[id]);
      return sendJson(res, 200, { ok: true, tiers: ladder.load().tiers, status: ladder.status({ quota, available, externalModels: opencode.fallbackModels(), ollamaModels: ollama }), ollamaModels: ollama });
    }
    if (req.method === 'POST' && pathname === '/api/ladder') {
      const body = JSON.parse(await readBody(req) || '{}');
      const current = Object.fromEntries(ladder.load().tiers.map((t) => [t.id, t]));
      const pct = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
      // Solo se aceptan cambios de orden, encendido, navegador y mínimos de cuota de familias que ya existen.
      const tiers = (Array.isArray(body.tiers) ? body.tiers : []).filter((t) => current[t?.id]).map((t) => ({
        ...current[t.id],
        enabled: t.enabled !== false,
        browser: current[t.id].kind === 'agy' ? !!t.browser : false,
        ...(t.minPct ? { minPct: { weekly: pct(t.minPct.weekly), '5h': pct(t.minPct['5h']) } } : {})
      }));
      if (!tiers.length) return sendJson(res, 400, { ok: false, message: 'Orden no válido.' });
      for (const id of Object.keys(current)) if (!tiers.some((t) => t.id === id)) tiers.push(current[id]);
      return sendJson(res, 200, { ok: true, tiers: ladder.save({ tiers }).tiers, message: 'Escalera guardada.' });
    }
    if (req.method === 'POST' && pathname === '/api/llm/test') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (!opencode.isExternalModel(body.model)) return sendJson(res, 400, { ok: false, message: 'Modelo no válido.' });
      const r = await opencode.run(body.model, 'Responde solo con la palabra: listo', { timeoutMs: 90000 });
      return sendJson(res, 200, { ok: true, works: r.ok, ms: r.ms, reply: (r.text || '').slice(0, 120), error: r.ok ? null : (r.error || '').slice(0, 300) });
    }

    // Mismo pedido a varios modelos en paralelo (proceso frío, sin historial): para decidir el ruteo.
    if (req.method === 'POST' && pathname === '/api/compare') {
      const body = JSON.parse(await readBody(req, 20000) || '{}');
      const prompt = String(body.prompt || '').trim().slice(0, 4000);
      const models = [...new Set(Array.isArray(body.models) ? body.models : [])].filter((m) => ENGINE_LABELS[m] && !EXTRA_ENGINES[m]).slice(0, 4);
      if (!prompt || !models.length) return sendJson(res, 400, { ok: false, message: 'Escribe un pedido y elige de 1 a 4 modelos.' });
      const results = await Promise.all(models.map(async (model) => {
        const r = await agy.run(model, { message: prompt, cwd: PROYECTOS_DIR, addDirs: [PROYECTOS_DIR], warm: false, task: 'prueba' });
        const u = r.usage || {};
        return { model, label: ENGINE_LABELS[model], ok: r.ok, ms: r.ms, in: u.input_tokens || 0, out: u.output_tokens || 0, think: u.thinking_tokens || 0, text: cleanPlainText(r.text || r.error || '') };
      }));
      return sendJson(res, 200, { ok: true, results });
    }

    // API directa de Gemini (@google/genai): estado, consulta multimodal/búsqueda, generación de imágenes y voz (TTS).
    if (req.method === 'GET' && pathname === '/api/gemini/status') {
      return sendJson(res, 200, { ok: true, ...geminiApi.status() });
    }
    if (req.method === 'POST' && pathname === '/api/gemini/ask') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.ask(body.prompt, {
          model: body.model,
          systemInstruction: body.systemInstruction,
          googleSearch: Boolean(body.googleSearch),
          files: Array.isArray(body.files) ? body.files : undefined,
          previousInteractionId: body.previousInteractionId,
        });
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/gemini/image') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.generateImage(body.prompt, {
          model: body.model,
          inputImages: Array.isArray(body.inputImages) ? body.inputImages : undefined,
        });
        return sendJson(res, 200, {
          ...result,
          downloadUrl: `/api/download?path=${encodeURIComponent(result.path)}&dl=${encodeURIComponent(signToken(config.panelToken))}`,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/gemini/tts') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.textToSpeech(body.text, {
          voice: body.voice,
          style: body.style,
          fast: Boolean(body.fast),
          model: body.model,
        });
        return sendJson(res, 200, {
          ...result,
          downloadUrl: `/api/download?path=${encodeURIComponent(result.path)}&dl=${encodeURIComponent(signToken(config.panelToken))}`,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    // Voz local del PC ("Oye Corvy"): src/voice/voice.js.
    if (voice && pathname.startsWith('/api/voice/')) {
      const act = pathname.slice('/api/voice/'.length);
      if (req.method === 'GET' && act === 'status') return sendJson(res, 200, { ok: true, ...voice.status() });
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: 'Método no permitido.' });
      // El teléfono oyó "Oye Corvy" y manda esa frase: aquí se transcribe mejor que allá. Devuelve solo la orden.
      if (act === 'order') {
        if (!voice.installed()) return sendJson(res, 409, { ok: false, message: 'La voz local no está instalada en el PC.' });
        const tmp = path.join(os.tmpdir(), `corvy-orden-${crypto.randomBytes(6).toString('hex')}.wav`);
        try {
          fs.writeFileSync(tmp, await readRaw(req, 2 * 1024 * 1024));
          const skip = Math.min(20, Math.max(0, Number(urlObj.searchParams.get('skip')) || 0));
          return sendJson(res, 200, { ok: true, text: await voice.transcribe(tmp, { skip }) });
        } catch (e) { return sendJson(res, 409, { ok: false, message: e.message }); } finally { fs.rmSync(tmp, { force: true }); }
      }
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        if (act === 'tts') {
          const wav = await voice.synth(body.text, { voice: body.voice, speed: body.speed });
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
          return res.end(wav);
        }
        if (act === 'stop') { voice.stop(); return sendJson(res, 200, { ok: true }); }
        if (act === 'devices') return sendJson(res, 200, { ok: true, mics: await voice.devices() });
        // Abrir el micrófono, grabar la huella o instalar programas solo se decide sentado frente al PC.
        if (!isLocalDesktop(req)) return sendJson(res, 403, { ok: false, message: 'Esto se cambia desde el PC donde corre Corvy.' });
        if (act === 'config') return sendJson(res, 200, { ok: true, ...voice.configure(body) });
        if (act === 'install') { voice.install(String(body.voice || '')); return sendJson(res, 200, { ok: true, ...voice.status() }); }
        if (act === 'train') { await voice.train(body.kind === 'voz' ? 'voz' : 'palabra', body.on !== false); return sendJson(res, 200, { ok: true }); }
        if (act === 'forget') { await voice.forget(); return sendJson(res, 200, { ok: true, message: 'Borré tu huella de voz.' }); }
      } catch (e) { return sendJson(res, 400, { ok: false, message: e.message }); }
      return sendJson(res, 404, { ok: false, message: 'Acción de voz desconocida.' });
    }

    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
      });
      res.write(`event: version\ndata: ${JSON.stringify({ v: getAppVersion() })}\n\n`);
      res.write(`event: activity\ndata: ${JSON.stringify(activitySnapshot())}\n\n`);
      activityClients.add(res);
      startActivityStream();
      const off = notify.onAdd((item) => {
        const gs = typeof getGamingState === 'function' ? getGamingState() : null;
        if (gs?.active && item.kind !== 'alert') return;
        try { res.write(`event: notify\ndata: ${JSON.stringify(item)}\n\n`); } catch {}
      });
      const sendVoice = (s) => { try { res.write(`event: voice\ndata: ${JSON.stringify(s)}\n\n`); } catch {} };
      const offVoice = voice ? voice.onState(sendVoice) : () => {};
      if (voice) sendVoice(voice.status());
      const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clearInterval(ping); off(); offVoice(); activityClients.delete(res); });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/activity') {
      return sendJson(res, 200, { ok: true, ...activitySnapshot() });
    }
    if (req.method === 'POST' && pathname === '/api/activity/stop') {
      const body = JSON.parse(await readBody(req) || '{}');
      const id = String(body.id || '');
      if (id === 'meeting') {
        return meetingManager?.cancelProcessing?.()
          ? sendJson(res, 200, { ok: true, message: 'Transcripción detenida. El audio quedó guardado.' })
          : sendJson(res, 409, { ok: false, message: 'La transcripción ya no está corriendo.' });
      }
      const job = chatJobs.get(id);
      if (!job) return sendJson(res, 404, { ok: false, message: 'Esa tarea ya terminó.' });
      if (job.status === 'queued') {
        return queue?.cancel(job.taskId)
          ? sendJson(res, 200, { ok: true, message: 'Quitada de la cola.' })
          : sendJson(res, 409, { ok: false, message: 'Esa tarea ya empezó.' });
      }
      if (job.status !== 'running') return sendJson(res, 409, { ok: false, message: 'Esa tarea ya terminó.' });
      job.stopped = true;
      const stopped = job.engine === 'Modo Reunión' ? meetingManager?.cancelProcessing?.() : job.engine === 'Fast-Path' ? job.ctl?.stop?.() : agy.stopChat(job.chatId) || opencode.stop(job.chatId);
      if (!stopped) {
        job.stopped = false;
        return sendJson(res, 409, { ok: false, message: 'Todavía no se puede detener: intenta en unos segundos.' });
      }
      job.step = 'Deteniendo';
      job.stepDetail = '';
      signal(job);
      return sendJson(res, 200, { ok: true, message: 'Deteniendo la tarea.' });
    }

    const detectActiveAgent = (cmdText = '') => {
      const s = String(cmdText || '');
      const ag = s.match(/agents\.js["']?\s+([a-z0-9_-]+)/i);
      if (ag) {
        const slug = ag[1].toLowerCase();
        return { slug, title: planner.ownerLabel(slug) };
      }
      if (/ask\.js["']?\s/i.test(s)) return { slug: 'ask', title: 'Modelo rápido' };
      if (/browser-ctl\.js/i.test(s)) return { slug: 'browser', title: 'Corvy Navegador' };
      if (/pc-ctl\.js/i.test(s)) return { slug: 'pc', title: 'Corvy Escritorio' };
      return null;
    };

    // Reanuda una misión en segundo plano; al terminar o pausarse deja el informe en su chat (sin botones ni chat nuevo).
    const runMissionBg = (missionId, { q = '' } = {}) => {
      const corvyRunner = async (stepPrompt, stepDir) => {
        const r = routeRequest(stepPrompt);
        return executeWithEngine(r.model, buildChatPrompt(stepPrompt, [], ''), stepDir || PROYECTOS_DIR, { warm: false, task: r.task });
      };
      return planner.runMission(missionId, { projectsDir: PROYECTOS_DIR, runCorvyStep: corvyRunner, notify })
        .then((m) => {
          if (m?.chatId && brain.getChat(m.chatId) && ['done', 'paused', 'waiting_approval'].includes(m.status)) {
            brain.appendChatTurn(m.chatId, { q: q || `(continuación del plan "${m.title}")`, a: m.summary || planner.formatSummary(m), engine: 'Planificador', task: 'plan', actions: ['planner'], missionId: m.id });
          }
          return m;
        })
        .catch((e) => console.error('planner:', e.message));
    };

    // Ruta rápida: latencias (A8), fallos que podrían ser atajos (A7) y atajos aprendidos.
    if (req.method === 'GET' && pathname === '/api/fast-path') {
      return sendJson(res, 200, { ok: true, stats: fastPath.getStats(), misses: fastPath.listMisses(20), aliases: fastPath.loadAliases() });
    }
    if (req.method === 'POST' && pathname === '/api/fast-path') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'alias') return sendJson(res, 200, fastPath.saveAlias(String(body.phrase || ''), String(body.order || '')));
      if (body.action === 'unalias') return sendJson(res, 200, fastPath.removeAlias(String(body.phrase || '')));
      // Órdenes desde la terminal (launcher.js "abre X"). Lo que pide confirmación solo lo acepta el usuario en su chat.
      if (body.action === 'run') {
        const m = fastPath.matchFastPath(String(body.text || ''));
        if (!m) return sendJson(res, 200, { ok: false, message: 'No es una orden rápida. Pide "qué órdenes rápidas tienes" para ver la lista.' });
        if (m.intent === 'close_all' || ['power', 'restart_corvy'].includes(m.kind)) return sendJson(res, 200, { ok: false, message: `Eso lo tiene que pedir el usuario en el chat: «${String(body.text).trim()}».` });
        let r = await fastPath.executeFastPath(m).catch((e) => ({ ok: false, message: e.message }));
        if (r?.slow) r = await r.slow({}).catch((e) => ({ ok: false, message: e.message }));
        return sendJson(res, 200, r ? { ok: !!r.ok, message: r.message } : { ok: false, message: 'No encontré esa app, carpeta o proyecto en este PC.' });
      }
      if (body.action === 'warm') return sendJson(res, 200, { ok: await fastPath.warmLocalModel() });
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }

    // Estudio nocturno (src/ai/study.js): cola de fuentes, reglas candidatas/validadas, aprobar, descartar y revertir lotes.
    if (req.method === 'GET' && pathname === '/api/study') {
      const study = require('../ai/study');
      return sendJson(res, 200, { ok: true, status: study.status(), queue: study.loadQueue().slice(-50), rules: study.loadRules().filter((r) => r.estado !== 'descartada').slice(-100), report: study.morningReport() });
    }
    if (req.method === 'POST' && pathname === '/api/study') {
      const study = require('../ai/study');
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add') return sendJson(res, 200, study.addSource(body.url, { tema: body.tema, prioridad: body.prioridad, nota: body.nota }));
      if (body.action === 'approve') return sendJson(res, 200, study.setState(String(body.id || 'all'), 'validada'));
      if (body.action === 'discard') return sendJson(res, 200, study.setState(String(body.id || 'all'), 'descartada', String(body.reason || '')));
      if (body.action === 'revert') return sendJson(res, 200, study.revertBatch(String(body.batch || '')));
      if (body.action === 'feedback') return sendJson(res, 200, { ok: true, summary: study.feedbackSummary() });
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }

    if (req.method === 'GET' && pathname === '/api/missions') {
      const id = urlObj.searchParams.get('id');
      if (id) {
        const m = planner.getMission(id);
        return sendJson(res, m ? 200 : 404, m ? { ok: true, mission: m } : { ok: false, message: 'Misión no encontrada.' });
      }
      return sendJson(res, 200, { ok: true, missions: planner.loadMissions().slice(0, 15) });
    }
    if (req.method === 'POST' && pathname === '/api/missions') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        let m = null;
        if (body.action === 'approve') { m = planner.approveStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'pause') { m = planner.pauseMission(body.id, body.reason); }
        else if (body.action === 'resume') { m = planner.resumeMission(body.id); runMissionBg(m.id); }
        else if (body.action === 'skip') { m = planner.skipStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'retry') { m = planner.retryStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'cancel') { m = planner.cancelMission(body.id); }
        else if (body.action === 'rate') {
          const r = planner.rateMission(body.id, body.rating, body.note);
          m = r.mission;
          // El turno del chat ya lleva missionId: la calificación también queda en feedback.jsonl.
          const chat = m.chatId ? brain.getChat(m.chatId) : null;
          const turn = chat?.turns.slice().reverse().find((t) => t.missionId === m.id);
          if (turn) brain.rateTurn(m.chatId, turn.seq, body.rating === 'up' || body.rating === 'down' ? body.rating : null, body.note || '');
          return sendJson(res, 200, { ok: true, mission: m, template: Boolean(r.template) });
        }
        else return sendJson(res, 400, { ok: false, message: 'Acción de misión desconocida.' });
        return sendJson(res, 200, { ok: true, mission: m });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/pc/ctl') {
      const body = JSON.parse(await readBody(req) || '{}');
      const p = body.params || {};
      try {
        let data = null;
        if (body.action === 'windows') data = await pcCtl.listWindows();
        else if (body.action === 'focus') data = await pcCtl.focusWindow(p.target);
        else if (body.action === 'move') data = await pcCtl.moveWindow(p.target, p.mode);
        else if (body.action === 'snapshot') data = await pcCtl.snapshotUi(p.target);
        else if (body.action === 'click') data = await pcCtl.clickAt(p.target, { right: p.right, doubleClick: p.doubleClick });
        else if (body.action === 'drag') data = await pcCtl.dragFromTo(p.from, p.to);
        else if (body.action === 'type') data = await pcCtl.typeText(p.text, { pressEnter: p.pressEnter });
        else if (body.action === 'hotkey') data = await pcCtl.sendHotkey(p.combo);
        else if (body.action === 'scroll') data = await pcCtl.scrollWheel(p.dir, p.steps);
        else return sendJson(res, 400, { ok: false, message: 'Acción pc/ctl desconocida.' });
        return sendJson(res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/emulators') {
      return sendJson(res, 200, { ok: true, ...emulators.status() });
    }
    if (req.method === 'POST' && pathname === '/api/emulators') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'launch') {
          const r = emulators.launch(body.avd, { freeRam: Boolean(body.freeRam) });
          return sendJson(res, 200, { ...r, ...emulators.status(), message: r.already ? `El emulador ${r.avd} ya estaba abierto.` : `Emulador ${r.avd} iniciado${r.closed.length ? ` (cerrado: ${r.closed.join(', ')})` : ''}. Tarda ~1 min en arrancar.` });
        }
        if (body.action === 'kill') {
          const r = emulators.killAll();
          return sendJson(res, 200, { ...r, ...emulators.status(), message: 'Emuladores detenidos con adb emu kill.' });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/prod-health') {
      return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
    }
    if (req.method === 'POST' && pathname === '/api/prod-health') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'toggle_keep_warm') {
        prodHealth.toggleKeepWarm(body.keepWarm);
        return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
      }
      if (body.action === 'check') {
        await prodHealth.checkAll({ forceAll: true });
        return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }
    if (req.method === 'GET' && pathname === '/api/wa-auto') {
      return sendJson(res, 200, { ok: true, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
    }
    if (req.method === 'POST' && pathname === '/api/wa-auto') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'toggle_enabled') waAuto.toggleEnabled(body.enabled);
        else if (body.action === 'set_chat_mode') waAuto.setChatMode(body.chat, body.mode);
        else if (body.action === 'resolve_chat') waAuto.markResolved(body.chat);
        else if (body.action === 'pause_chat') waAuto.pauseChat(body.chat, body.minutes || 15);
        else if (body.action === 'update_budget') waAuto.updateBudget(body);
        else if (body.action === 'force_reply') {
          const r = await waAuto.forceReply(body.chat, { browserBridge, notify, projectsDir: PROYECTOS_DIR, ownerName: config.ownerName || 'Usuario' });
          return sendJson(res, r.ok ? 200 : 400, { ...r, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
        }
        return sendJson(res, 200, { ok: true, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/notifications') {
      return sendJson(res, 200, { ok: true, unread: notify.unread(), items: notify.list(60), ntfyUrl: config.ntfyUrl || '', fcm: fcm.status() });
    }
    if (req.method === 'POST' && pathname === '/api/push/register') {
      const body = JSON.parse(await readBody(req) || '{}');
      const tok = typeof body.token === 'string' ? body.token.trim() : '';
      if (!tok || tok === '[object Object]' || tok.length < 20) {
        return sendJson(res, 400, { ok: false, message: 'Token FCM inválido.' });
      }
      const list = fcm.registerToken(tok, { platform: body.platform, name: body.name });
      return sendJson(res, 200, { ok: true, total: list.length, message: 'Dispositivo registrado para notificaciones push.' });
    }
    if (req.method === 'GET' && pathname === '/api/download-rules') {
      return sendJson(res, 200, { ok: true, rules: downloadsWatcher.normalizeRules(config.downloadRules) });
    }
    if (req.method === 'POST' && pathname === '/api/download-rules') {
      const body = JSON.parse(await readBody(req) || '{}');
      config.downloadRules = downloadsWatcher.normalizeRules(body);
      saveConfig(config);
      return sendJson(res, 200, { ok: true, rules: config.downloadRules, message: 'Reglas automáticas de Descargas guardadas.' });
    }
    if (req.method === 'POST' && pathname === '/api/notifications') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'clear') notify.clear();
      else if (body.action === 'delete') {
        if (!Array.isArray(body.ids) || !body.ids.length) return sendJson(res, 400, { ok: false, message: 'Falta el aviso a borrar.' });
        notify.remove(body.ids.slice(0, 100));
      }
      else if (body.action === 'test') notify.add('system', 'Alerta de prueba corvyOS', 'Las notificaciones push en tiempo real están activas.');
      else if (body.action === 'save_push') {
        const raw = String(body.ntfyUrl || '').trim();
        if (raw && !/^https?:\/\/[^\s]+$/i.test(raw)) return sendJson(res, 400, { ok: false, message: 'URL ntfy inválida (debe iniciar con https:// o http://).' });
        config.ntfyUrl = raw;
        saveConfig(config);
        return sendJson(res, 200, { ok: true, ntfyUrl: config.ntfyUrl, message: raw ? 'Canal ntfy guardado.' : 'Canal ntfy desactivado.' });
      }
      else notify.markRead(Array.isArray(body.ids) ? body.ids : null);
      return sendJson(res, 200, { ok: true, unread: notify.unread() });
    }

    if (req.method === 'GET' && pathname === '/api/gpu') {
      return sendJson(res, 200, { ok: true, available: gpu.isAvailable(), latest: gpu.latest(), history: gpu.history(), sensors: gpu.hasSensors(), alertC: config.gpuAlertC || 0 });
    }
    if (req.method === 'POST' && pathname === '/api/gpu') {
      const { alertC } = JSON.parse(await readBody(req) || '{}');
      config.gpuAlertC = Math.max(0, Math.min(110, Math.round(Number(alertC) || 0)));
      saveConfig(config);
      return sendJson(res, 200, { ok: true, message: config.gpuAlertC ? `Aviso en el buzón si la GPU pasa de ${config.gpuAlertC} °C.` : 'Alerta de temperatura apagada.' });
    }

    if (req.method === 'GET' && pathname === '/api/usage') {
      return sendJson(res, 200, { ok: true, ...agy.usageStats() });
    }
    if (req.method === 'GET' && pathname === '/api/usage/week') {
      return sendJson(res, 200, { ok: true, ...agy.usageByWeek() });
    }
    if (req.method === 'GET' && pathname === '/api/quota') {
      const force = urlObj.searchParams.get('refresh') === '1';
      return sendJson(res, 200, { ok: true, ...(await agy.fetchQuota(force)) });
    }

    if (req.method === 'GET' && pathname === '/api/audio') {
      return sendJson(res, 200, { ok: true, ...(await getAudioState()) });
    }
    if (req.method === 'POST' && pathname === '/api/audio') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, { ok: true, ...(await setAudioAction(body)) });
    }

    if (req.method === 'GET' && pathname === '/api/procs') {
      const json = await runPsEncoded(`
Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 16 Id, ProcessName, MainWindowTitle, @{N='memMb';E={[math]::Round($_.WorkingSet64/1MB)}} | ConvertTo-Json -Compress
      `, 8000).catch(() => '[]');
      let list = [];
      try { list = JSON.parse(json || '[]'); } catch {}
      if (!Array.isArray(list)) list = list ? [list] : [];
      return sendJson(res, 200, { ok: true, procs: list });
    }

    if (req.method === 'GET' && pathname === '/api/overview') {
      // Al abrir la app solo hace falta la carpeta: no escanear proyectos ni procesos por eso.
      if (urlObj.searchParams.get('lite') === '1') return sendJson(res, 200, { ok: true, projectsDir: PROYECTOS_DIR });
      const [links, runningApps] = await Promise.all([
        Promise.resolve(scanAppsAndLinks()),
        toolbox.getRunningApps().catch(() => [])
      ]);
      let memory = '';
      try { memory = fs.readFileSync(brain.MEMORY_PATH, 'utf8').trim(); } catch {}
      return sendJson(res, 200, {
        ok: true,
        history: brain.recentTurns(20),
        memory,
        routines: brain.loadRoutines(),
        runningApps: Array.isArray(runningApps) ? runningApps : [],
        links,
        roots: ROOT_SHORTCUTS,
        projectsDir: PROYECTOS_DIR
      });
    }

    if (req.method === 'GET' && pathname === '/api/brain') {
      let memory = '';
      try { memory = fs.readFileSync(brain.MEMORY_PATH, 'utf8').trim(); } catch {}
      let instructions = '';
      try { instructions = fs.readFileSync(INSTRUCTIONS_PATH, 'utf8'); } catch {}
      return sendJson(res, 200, { ok: true, history: brain.recentTurns(30), memory, instructions, routines: brain.loadRoutines(), shortcuts: brain.loadShortcuts() });
    }
    // Lo que Corvy aprendió: ideas de atajos/rutinas y lo que sueles hacer a esta hora (0 tokens).
    if (req.method === 'GET' && pathname === '/api/brain/suggest') {
      return sendJson(res, 200, { ok: true, ideas: brain.ideas(), forNow: brain.forNow() });
    }
    if (req.method === 'POST' && pathname === '/api/brain') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add_routine') {
        const time = String(body.time || '').trim();
        const prompt = String(body.prompt || '').trim();
        if (!/^\d{2}:\d{2}$/.test(time) || !prompt) {
          return sendJson(res, 400, { ok: false, message: 'Formato requerido: HH:MM y descripción.' });
        }
        const list = brain.loadRoutines();
        list.push({ time, days: Array.isArray(body.days) && body.days.length ? body.days : [0, 1, 2, 3, 4, 5, 6], prompt });
        fs.writeFileSync(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
        return sendJson(res, 200, { ok: true, routines: list });
      }
      if (body.action === 'delete_routine') {
        const list = brain.loadRoutines().filter((_, idx) => idx !== Number(body.index));
        fs.writeFileSync(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
        return sendJson(res, 200, { ok: true, routines: list });
      }
      if (body.action === 'save_instructions') {
        fs.writeFileSync(INSTRUCTIONS_PATH, String(body.instructions || '').slice(0, 8000), 'utf8');
        // Las sesiones tibias ya recibieron el preámbulo viejo: se reinician para que el próximo mensaje lo lleve nuevo.
        syncAgent();
        setDefaultModel(config.defaultModel);
        return sendJson(res, 200, { ok: true, message: 'Instrucciones guardadas. Corvy las usa desde el próximo mensaje.' });
      }
      if (body.action === 'accept_idea') {
        const message = brain.acceptIdea(String(body.id || ''));
        if (!message) return sendJson(res, 404, { ok: false, message: 'Esa sugerencia ya no aplica.' });
        return sendJson(res, 200, { ok: true, message });
      }
      if (body.action === 'dismiss_idea') {
        brain.dismissIdea(String(body.id || ''));
        return sendJson(res, 200, { ok: true, message: 'No te lo vuelvo a sugerir.' });
      }
      if (body.action === 'delete_shortcut') {
        brain.deleteShortcut(String(body.trigger || ''));
        return sendJson(res, 200, { ok: true, shortcuts: brain.loadShortcuts() });
      }
      if (body.action === 'save_memory') {
        fs.writeFileSync(brain.MEMORY_PATH, String(body.memory || ''), 'utf8');
        return sendJson(res, 200, { ok: true, message: 'Memoria actualizada.' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción brain desconocida.' });
    }

    if (req.method === 'GET' && pathname === '/api/gmail') {
      // ?limit=0 solo cuenta los no leídos (la tarjeta "Hoy" no necesita los detalles de cada correo).
      const lim = urlObj.searchParams.has('limit') ? Math.max(0, Math.min(8, Number(urlObj.searchParams.get('limit')) || 0)) : 8;
      const g = await toolbox.getGmailSummary(lim);
      return sendJson(res, 200, { ok: true, count: g.count || 0, items: g.items || [], error: g.error || null });
    }

    if (req.method === 'GET' && pathname === '/api/cloud') {
      const links = scanAppsAndLinks();
      const withRender = urlObj.searchParams.get('render') === '1';
      const render = withRender ? await toolbox.getRenderServices() : null;
      return sendJson(res, 200, { ok: true, ...links, render });
    }
    if (req.method === 'POST' && pathname === '/api/deploy') {
      const { dir } = JSON.parse(await readBody(req) || '{}');
      if (!dir || !isAllowedPath(dir, [PROYECTOS_DIR])) {
        return sendJson(res, 400, { ok: false, message: 'Carpeta fuera de Proyectos.' });
      }
      const r = await toolbox.deployVercel(dir);
      return sendJson(res, r.ok ? 200 : 500, r);
    }

    if (req.method === 'GET' && pathname === '/api/files') {
      const rawDir = urlObj.searchParams.get('dir') || ROOT_SHORTCUTS.corvy;
      const target = ROOT_SHORTCUTS[rawDir] || path.resolve(rawDir);
      if (!isAllowedPath(target, allowedRoots) || !fs.existsSync(target)) {
        return sendJson(res, 400, { ok: false, message: 'Ruta no permitida o inexistente.' });
      }
      return sendJson(res, 200, { ok: true, dir: target, entries: listDirectoryEntries(target, mediaTools) });
    }

    // Peso de los archivos que el chat entrega como tarjeta. Lo bloqueado o inexistente se responde igual: sin datos.
    if (req.method === 'POST' && pathname === '/api/files/info') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      const files = {};
      for (const p of (Array.isArray(body.paths) ? body.paths : []).slice(0, 40)) {
        if (typeof p !== 'string') continue;
        files[p] = null;
        try {
          const full = path.resolve(p);
          if (!isAllowedPath(full, allowedRoots) || BLOCKED_FILES.test(full)) continue;
          const st = fs.statSync(full);
          if (st.isFile()) files[p] = { size: st.size };
        } catch {}
      }
      return sendJson(res, 200, { ok: true, files });
    }

    if (req.method === 'GET' && pathname === '/api/download') {
      const filePath = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendJson(res, 403, { ok: false, message: 'Archivo no disponible o bloqueado.' });
      }
      const name = path.basename(filePath);
      const ext = path.extname(name).toLowerCase();
      const mimes = {
        '.pdf': 'application/pdf',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif',
        '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip', '.rtf': 'application/rtf',
        '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.odt': 'application/vnd.oasis.opendocument.text',
        '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.odp': 'application/vnd.oasis.opendocument.presentation',
        '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
        '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
        '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska'
      };
      const mime = mimes[ext] || 'application/octet-stream';
      const size = fs.statSync(filePath).size;
      const canInline = /^(image|audio|video)\//.test(mime) || mime === 'application/pdf';
      const headers = {
        'Content-Type': mime,
        'Content-Disposition': `${urlObj.searchParams.get('inline') === '1' && canInline ? 'inline' : 'attachment'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Accept-Ranges': 'bytes'
      };
      // Rangos: el reproductor de audio del chat los pide para adelantar o retroceder.
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(filePath, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Content-Length': size });
      return fs.createReadStream(filePath).pipe(res);
    }

    if (req.method === 'GET' && pathname === '/api/office/preview') {
      const filePath = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendJson(res, 403, { ok: false, message: 'Archivo no disponible o bloqueado.' });
      }
      try {
        const pdfPath = await office.previewPdf(filePath);
        const size = fs.statSync(pdfPath).size;
        const pdfName = path.basename(filePath, path.extname(filePath)) + '.pdf';
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${pdfName}"; filename*=UTF-8''${encodeURIComponent(pdfName)}`,
          'Content-Length': size
        });
        return fs.createReadStream(pdfPath).pipe(res);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: e.message || 'No se pudo generar la vista PDF con LibreOffice.' });
      }
    }

    if (req.method === 'POST' && pathname === '/api/upload') {
      const rawName = path.basename(urlObj.searchParams.get('name') || `archivo-${Date.now()}`).replace(/[<>:"/\\|?*]/g, '_');
      const maxBytes = 30 * 1024 * 1024;
      let total = 0;
      const chunks = [];
      for await (const c of req) {
        total += c.length;
        if (total > maxBytes) return sendJson(res, 413, { ok: false, message: 'Archivo mayor a 30 MB.' });
        chunks.push(c);
      }
      const uploadDir = path.join(config.downloadDir, 'Subidas');
      fs.mkdirSync(uploadDir, { recursive: true });
      let destPath = path.join(uploadDir, rawName);
      if (fs.existsSync(destPath)) {
        const parsed = path.parse(rawName);
        destPath = path.join(uploadDir, `${parsed.name}-${Date.now().toString().slice(-4)}${parsed.ext}`);
      }
      fs.writeFileSync(destPath, Buffer.concat(chunks));
      brain.recordRecentFile?.(destPath, 'subido');
      return sendJson(res, 200, { ok: true, path: destPath, name: path.basename(destPath), size: total, kind: mediaTools.kindOf(destPath) });
    }

    // ---- Transcripción de un audio para la tarjeta del chat (del índice; si no está, se transcribe ahora) ----
    if (req.method === 'GET' && pathname === '/api/audio/text') {
      const p = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(p, allowedRoots) || !fs.existsSync(p) || !/\.(ogg|oga|opus|m4a|mp3|wav|aac)$/i.test(p)) return sendJson(res, 400, { ok: false, message: 'Audio no disponible.' });
      let text = audioIndex.textOf(p);
      if (text == null) {
        try { text = await voiceNote.transcribe(p); audioIndex.put(p, text); } catch (e) { return sendJson(res, 500, { ok: false, message: `No pude transcribirlo: ${e.message}` }); }
      }
      return sendJson(res, 200, { ok: true, text });
    }

    // ---- Índice de documentos y Radar de proyectos (0 tokens) ----
    if (req.method === 'GET' && pathname === '/api/docs/search') {
      const q = urlObj.searchParams.get('q') || '';
      const limit = Math.min(20, Math.max(1, Number(urlObj.searchParams.get('limit')) || 8));
      return sendJson(res, 200, { ok: true, results: docIndex.search(q, { limit }) });
    }
    if (req.method === 'GET' && pathname === '/api/radar') {
      const snap = await radar.snapshot({ projectsDirs: [PROYECTOS_DIR, path.join(os.homedir(), 'Desktop')] });
      return sendJson(res, 200, { ok: true, ...snap });
    }

    // ---- WhatsApp independiente del navegador (Baileys en segundo plano) ----
    if (req.method === 'GET' && pathname === '/api/wa-direct') {
      return sendJson(res, 200, { ok: true, ...waDirect.status(), recent: waDirect.getRecent(10) });
    }
    if (req.method === 'POST' && pathname === '/api/wa-direct') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'connect') return sendJson(res, 200, { ok: true, ...(await waDirect.connect()) });
        if (body.action === 'disconnect') return sendJson(res, 200, { ok: true, ...(await waDirect.disconnect({ logout: false })) });
        if (body.action === 'logout') return sendJson(res, 200, { ok: true, ...(await waDirect.disconnect({ logout: true })) });
        if (body.action === 'chats') return sendJson(res, 200, { ok: true, chats: waDirect.listChats() });
        if (body.action === 'send') {
          const r = await waDirect.sendText(body.chat, body.text);
          return sendJson(res, 200, { ok: true, ...r });
        }
        if (body.action === 'send_file') {
          const filePath = path.resolve(String(body.path || ''));
          if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath)) {
            return sendJson(res, 403, { ok: false, message: 'Archivo bloqueado o fuera de rutas permitidas.' });
          }
          const r = await waDirect.sendFile(body.chat, filePath, body.caption || '');
          return sendJson(res, 200, { ok: true, ...r });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción wa-direct desconocida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    // ---- Pendientes y recordatorios ----
    if (req.method === 'GET' && pathname === '/api/tasks') {
      return sendJson(res, 200, { ok: true, tasks: tasks.open().map((t) => ({ ...t, when: t.due ? tasks.fmtDue(t.due) : '' })) });
    }
    if (req.method === 'POST' && pathname === '/api/tasks') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add') {
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, message: 'Escribe el pendiente.' });
        // "recuérdame…" escrito en la caja de pendientes también vale.
        const intent = tasks.matchIntent(text);
        const message = intent ? tasks.apply(intent) : tasks.apply({ type: 'add', text: text.charAt(0).toUpperCase() + text.slice(1) });
        return sendJson(res, 200, { ok: true, message });
      }
      if (body.action === 'done') { tasks.complete(String(body.id)); return sendJson(res, 200, { ok: true, message: 'Hecho.' }); }
      if (body.action === 'delete') { tasks.remove(String(body.id)); return sendJson(res, 200, { ok: true, message: 'Borrado.' }); }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }

    // ---- Agenda unificada (Google Calendar + Tareas) ----
    if (req.method === 'GET' && pathname === '/api/agenda') {
      const days = Number(urlObj.searchParams.get('days')) || 14;
      const resAgenda = await agenda.getUnifiedAgenda({ days, config });
      return sendJson(res, 200, resAgenda);
    }
    if (req.method === 'POST' && pathname === '/api/calendar/add') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await calendar.createEvent(body);
      if (!r.ok) return sendJson(res, 400, { ok: false, message: r.error });
      return sendJson(res, 200, { ok: true, event: r.event });
    }

    // ---- Manos para el PC: Ventanas, Multimedia y Portapapeles ----
    if (req.method === 'GET' && pathname === '/api/monitors') {
      const r = await monitors.status();
      return sendJson(res, r.ok ? 200 : 500, r);
    }
    if (req.method === 'GET' && pathname === '/api/pc/windows') {
      const windows = await gui.listWindows();
      return sendJson(res, 200, { ok: true, windows });
    }
    if (req.method === 'POST' && pathname === '/api/pc/windows') {
      const body = JSON.parse(await readBody(req) || '{}');
      const pid = await gui.findWindowPid({ id: body.pid ?? body.id, title: body.title });
      if (body.action === 'focus') {
        const r = await gui.focusWindow(pid);
        return sendJson(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: r.error || (r.notFound ? 'Ventana no encontrada' : 'No se pudo enfocar la ventana') });
      }
      if (body.action === 'close') {
        const r = await gui.closeWindow(pid);
        return sendJson(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: r.error || 'No se pudo cerrar la ventana' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción de ventana desconocida' });
    }
    if (req.method === 'POST' && pathname === '/api/pc/media') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await gui.sendMediaKey(body.action);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'GET' && pathname === '/api/clipboard') {
      brain.logEvent('clipboard');
      const clip = await gui.getClipboard();
      const history = gui.getClipboardHistory(15);
      return sendJson(res, 200, { ok: true, text: clip.text, history });
    }
    if (req.method === 'POST' && pathname === '/api/clipboard') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await gui.setClipboard(body.text, body.source || 'pc');
      return sendJson(res, r.ok ? 200 : 400, r);
    }

    // ---- Manos para el Celular: acciones remotas ----
    if (req.method === 'POST' && pathname === '/api/phone/action') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = queuePhoneAction(body.action, body);
      return sendJson(res, r.ok ? 200 : 400, r);
    }

    // ---- Tool Gateway (acciones atómicas) & Bus de eventos ----
    if (req.method === 'GET' && pathname === '/api/actions') {
      return sendJson(res, 200, { ok: true, catalog: actions.CATALOG, recentEvents: events?.getRecentEvents?.(20) || [] });
    }
    if (req.method === 'POST' && pathname === '/api/actions') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (!body.action) return sendJson(res, 400, { ok: false, message: 'Falta action' });
      const r = await actions.runAction(body.action, body.params || {}, { doPowerAction, queuePhoneAction, config });
      return sendJson(res, r.ok === false ? 400 : 200, r);
    }

    if (req.method === 'GET' && pathname === '/api/phone/pending') {
      const actions = pendingPhoneActions.splice(0, pendingPhoneActions.length);
      return sendJson(res, 200, { ok: true, actions });
    }

    // ---- Hardware directo: GPU RX 570 (Default / XML) + Corsair iCUE SDK RGB + Modo Apagado Simulado ----
    if (req.method === 'GET' && pathname === '/api/hardware') {
      const [gpuCtl, rgb] = await Promise.all([
        hardware.gpuStatus().catch((e) => ({ ok: false, error: e.message })),
        hardware.rgbStatus().catch((e) => ({ ok: false, error: e.message }))
      ]);
      return sendJson(res, 200, { ok: true, gpu: gpuCtl, rgb, away: !!config.away });
    }
    if (req.method === 'POST' && pathname === '/api/hardware') {
      const body = JSON.parse(await readBody(req) || '{}');
      const act = String(body.action || '');
      let r;
      if (act === 'gpu_default') r = await hardware.gpuSetDefault();
      else if (act === 'gpu_apply') r = await hardware.gpuApplyXml(body.file || hardware.DEFAULT_XML);
      else if (act === 'rgb_off') r = await hardware.rgbOff();
      else if (act === 'rgb_on') r = await hardware.rgbOn();
      else if (act === 'stealth_on') r = { ok: true, message: await doPowerAction('away') };
      else if (act === 'stealth_off') r = { ok: true, message: await doPowerAction('back') };
      else return sendJson(res, 400, { ok: false, message: `Acción de hardware desconocida: ${act}` });
      return sendJson(res, r.ok === false ? 400 : 200, r);
    }

    // ---- Modo Juego: juegos añadidos, Steam, perfil GPU/energía y toast estilo Steam ----
    if (req.method === 'GET' && pathname === '/api/gaming') {
      if (!gaming) return sendJson(res, 501, { ok: false, message: 'Módulo gaming no disponible.' });
      return sendJson(res, 200, {
        ok: true,
        state: typeof getGamingState === 'function' ? getGamingState() : { active: false },
        config: gaming.loadConfig(),
        gpuProfiles: hardware?.listGpuProfiles ? hardware.listGpuProfiles() : [],
        steamInstalled: typeof gaming.findSteamPath === 'function' ? Boolean(gaming.findSteamPath()) : false
      });
    }
    if (req.method === 'POST' && pathname === '/api/gaming') {
      if (!gaming) return sendJson(res, 501, { ok: false, message: 'Módulo gaming no disponible.' });
      const body = JSON.parse(await readBody(req) || '{}');
      const act = String(body.action || '');
      try {
        if (act === 'config') {
          const cfg = gaming.saveConfig(body.config || {});
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'toggle') {
          const cfg = gaming.toggleGame(String(body.id || ''), body.enabled !== false);
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'add') {
          const cfg = gaming.addGame({ name: body.name, process: body.process });
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'remove') {
          const cfg = gaming.removeGame(String(body.id || ''));
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'scan_steam') {
          const r = gaming.scanSteamGames();
          return sendJson(res, r.ok ? 200 : 404, r);
        }
        if (act === 'test_toast') {
          const cfg = gaming.loadConfig();
          const r = gameToast?.show
            ? gameToast.show({ title: '1 mensaje nuevo', subtitle: 'WhatsApp', corner: cfg.toastCorner })
            : { ok: false, message: 'Toast no disponible.' };
          return sendJson(res, r.ok ? 200 : 500, r);
        }
        return sendJson(res, 400, { ok: false, message: `Acción gaming desconocida: ${act}` });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    // ---- Nota de voz y Dictado Google Speech (idioma del sistema) + respaldo Whisper local ----
    if (req.method === 'POST' && pathname === '/api/voice-note/arm-chat') {
      chatDictateArmedUntil = Date.now() + 90000;
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/api/vocabulario') {
      return sendJson(res, 200, { ok: true, entries: vocabulary.autoEntries() });
    }

    if (req.method === 'POST' && pathname === '/api/dictation/format') {
      const body = JSON.parse(await readBody(req) || '{}');
      const raw = String(body.text || '').trim();
      if (!raw) return sendJson(res, 200, { ok: true, text: '', stage: 1, intent: 'chat', mode: 'clean', model: '', ms: 0 });
      try {
        const result = await dictationPipeline.processDictation(raw, {
          allowLlm: body.allowLlm !== false,
          forceLlm: Boolean(body.force)
        });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        const fallback = dictationPipeline.cleanDeterministic(raw);
        return sendJson(res, 200, { ok: true, text: fallback.text, raw, stage: 1, intent: dictationPipeline.classifyDictationIntent(fallback.text), mode: 'clean', model: '', ms: 0 });
      }
    }

    if (req.method === 'POST' && pathname === '/api/voice-note') {
      const isDictate = urlObj.searchParams.get('mode') === 'dictate' || Date.now() < chatDictateArmedUntil;
      chatDictateArmedUntil = 0;
      const ext = (path.extname(urlObj.searchParams.get('name') || '') || '.m4a').replace(/[^.a-z0-9]/gi, '').slice(0, 6);
      const dir = path.join(config.downloadDir, 'Notas de voz');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `nota-${Date.now()}${ext}`);
      try { fs.writeFileSync(file, await readRaw(req, 25 * 1024 * 1024)); } catch (e) { return sendJson(res, 413, { ok: false, message: e.message }); }
      let text = '';
      // Los tramos de 3,5 s del dictado en vivo del PC son pedazos de frase: sin puntuación propia.
      const isChunk = /^tramo\./.test(urlObj.searchParams.get('name') || '');
      try { text = await voiceNote.transcribe(file, { punctuation: !isChunk }); } catch (e) { return sendJson(res, 500, { ok: false, message: `No pude transcribir: ${e.message}` }); }
      if (isDictate) {
        try { fs.unlinkSync(file); } catch {}
        if (!text) return sendJson(res, 200, { ok: true, mode: 'dictate', text: '', stage: 1, message: 'No escuché voz clara.' });
        // Tramos en vivo: solo Etapa 1 determinista (0 ms, 0 tokens). Dictado completo: pipeline híbrido 2 etapas (0 cuota principal).
        if (isChunk) {
          const clean = dictationPipeline.cleanDeterministic(text).text;
          return sendJson(res, 200, { ok: true, mode: 'dictate', text: clean, stage: 1, message: clean || 'No escuché voz clara.' });
        }
        const processed = await dictationPipeline.processDictation(text);
        return sendJson(res, 200, {
          ok: true,
          mode: 'dictate',
          text: processed.text,
          raw: text,
          stage: processed.stage,
          intent: processed.intent,
          model: processed.model,
          ms: processed.ms,
          message: processed.text || 'No escuché voz clara.'
        });
      }
      if (!text) return sendJson(res, 200, { ok: true, text: '', message: 'No escuché nada en la nota.' });
      text = dictationPipeline.cleanDeterministic(text).text || text;
      // "Bitácora: hoy configuré…" dictado va directo a la bitácora de práctica.
      const prac = practica.matchIntent(text);
      if (prac?.type === 'log') {
        practica.add(prac.text);
        brain.logTurn(`(nota de voz) ${text}`, 'bitácora', { task: 'chat', engine: 'Whisper local' });
        return sendJson(res, 200, { ok: true, text, message: `Anotado en la bitácora: ${prac.text}` });
      }
      // Whisper a veces escribe "Recuerda mañana…" en vez de "Recuérdame…": se prueba también como recordatorio.
      const intent = tasks.matchIntent(text) || tasks.matchIntent(`recuérdame ${text.replace(/^(recu[eé]rda(me)?|an[oó]ta(me)?|ap[uú]nta(me)?)\s+(que\s+)?/i, '')}`);
      const teach = intent ? null : brain.matchTeach(text);
      const message = intent ? tasks.apply(intent) : teach ? brain.applyTeach(teach) : tasks.apply({ type: 'add', text: text.replace(/[.\s]+$/, '') });
      brain.logTurn(`(nota de voz) ${text}`, message, { task: 'chat', engine: 'Whisper local' });
      return sendJson(res, 200, { ok: true, text, message });
    }

    // ---- Escáner: imágenes ya subidas con /api/upload -> PDF + OCR en DescargasCorvy/Escaneos ----
    if (req.method === 'POST' && pathname === '/api/scan') {
      const body = JSON.parse(await readBody(req) || '{}');
      const imgs = (Array.isArray(body.paths) ? body.paths : []).filter((p) => typeof p === 'string' && isAllowedPath(p, allowedRoots) && fs.existsSync(p) && /\.(jpe?g|png|webp|heic)$/i.test(p));
      if (!imgs.length) return sendJson(res, 400, { ok: false, message: 'No llegaron imágenes.' });
      try {
        const r = await scanner.scan(imgs, path.join(config.downloadDir, 'Escaneos'));
        for (const p of imgs) { try { fs.unlinkSync(p); } catch {} }
        brain.recordRecentFile?.(r.pdf, 'escaneado');
        return sendJson(res, 200, { ok: true, pdf: r.pdf, txt: r.txt, name: path.basename(r.pdf), pages: r.pages, preview: r.text.slice(0, 400) });
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude armar el PDF: ${e.message}` });
      }
    }

    // ---- Baterías (audífono por USB, celular desde la APK) ----
    if (req.method === 'GET' && pathname === '/api/devices') {
      return sendJson(res, 200, { ok: true, ...devices.snapshot() });
    }
    if (req.method === 'POST' && pathname === '/api/phone') {
      const body = JSON.parse(await readBody(req) || '{}');
      const p = devices.setPhone(body);
      if (!p) return sendJson(res, 400, { ok: false, message: 'Nivel inválido.' });
      const low = devices.checkLow('phone', 'Celular');
      // Al panel del PC, no al celular: el propio teléfono ya avisa su batería baja.
      if (low) notify.add('system', low.title, low.body);
      return sendJson(res, 200, { ok: true });
    }

    // ---- Llegar / salir de casa (geocerca de la APK) ----
    if (req.method === 'POST' && pathname === '/api/presence') {
      const { state } = JSON.parse(await readBody(req) || '{}');
      if (state !== 'away' && state !== 'home') return sendJson(res, 400, { ok: false, message: 'Estado inválido.' });
      let note;
      try { note = await doPowerAction(state === 'away' ? 'away' : 'back'); } catch (e) { note = e.message; }
      if (state === 'away') await doPowerAction('lock').catch(() => {});
      brain.logEvent(`presence:${state}`);
      events?.emitEvent?.(`presence:${state}`, { notify: true });
      return sendJson(res, 200, { ok: true, message: note });
    }
    if (req.method === 'GET' && pathname === '/api/wol') {
      const info = wolInfo();
      return sendJson(res, info ? 200 : 404, info ? { ok: true, ...info } : { ok: false, message: 'No encontré la tarjeta de red.' });
    }

    if (req.method === 'GET' && pathname === '/api/chats') {
      const counts = new Map();
      for (const j of chatJobs.values()) {
        if (j.status !== 'running' && j.status !== 'queued') continue;
        const c = counts.get(j.chatId) || { running: 0, queued: 0 };
        c[j.status]++;
        counts.set(j.chatId, c);
      }
      const chats = brain.listChats().map((c) => ({ ...c, ...(counts.get(c.id) || { running: 0, queued: 0 }) }));
      return sendJson(res, 200, { ok: true, chats, running: activeTasks.size, queued: taskQueue.length });
    }

    if (req.method === 'GET' && pathname === '/api/chat/thread') {
      const id = urlObj.searchParams.get('id') || '';
      const chat = brain.getChat(id);
      if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
      // Respaldo para turnos antiguos del Planificador guardados antes de persistir missionId.
      const needsMission = (chat.turns || []).some((t) => !t.missionId && (t.task === 'plan' || (t.actions || []).includes('planner')));
      if (needsMission) {
        const chatMissions = planner.loadMissions().filter((m) => m.chatId === id);
        for (const t of chat.turns || []) {
          if (t.missionId || !(t.task === 'plan' || (t.actions || []).includes('planner'))) continue;
          const hit = chatMissions.find((m) => (m.title && (t.a || '').includes(m.title)) || (m.goal && t.q === m.goal));
          if (hit) t.missionId = hit.id;
        }
      }
      const jobs = [...chatJobs.values()]
        .filter((j) => j.chatId === id && (j.status === 'queued' || j.status === 'running'))
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(serializeJob);
      return sendJson(res, 200, { ok: true, chat, jobs });
    }

    if (req.method === 'POST' && pathname === '/api/chat/thread') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'create') {
        const chat = brain.createChat(body.title);
        return sendJson(res, 200, { ok: true, chat });
      }
      if (body.action === 'rename') {
        const chat = brain.renameChat(body.id, body.title);
        if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
        return sendJson(res, 200, { ok: true, chat });
      }
      if (body.action === 'delete') {
        cancelChatQueuedJobs(body.id);
        agy.dropChatSessions(body.id);
        brain.deleteChat(body.id);
        return sendJson(res, 200, { ok: true, chats: brain.listChats() });
      }
      if (body.action === 'rate') {
        const r = brain.rateTurn(body.id, Number(body.seq), body.rating, body.note);
        if (!r) return sendJson(res, 404, { ok: false, message: 'Respuesta no encontrada.' });
        // Solo una nota escrita por el usuario se vuelve corrección; el pulgar solo queda registrado.
        const saved = r.rating === 'down' && r.note ? learn.saveFeedback({ mistake: `Respuesta a "${r.q.slice(0, 160)}"`, correction: r.note }) : null;
        return sendJson(res, 200, { ok: true, rating: r.rating, message: saved ? saved.message : 'Gracias, quedó registrado.' });
      }
      if (body.action === 'clear') {
        cancelChatQueuedJobs(body.id);
        agy.dropChatSessions(body.id);
        const chat = brain.clearChat(body.id);
        if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
        return sendJson(res, 200, { ok: true, chat });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción de hilo desconocida.' });
    }

    if (req.method === 'POST' && pathname === '/api/chat/send') {
      pruneJobs();
      const body = JSON.parse(await readBody(req, 200000) || '{}');
      // Atajo enseñado ("cuando diga X haz Y"): se procesa lo que representa, por las mismas vías que si lo escribiera.
      let typed = String(body.value || '').trim();
      let attachments = Array.isArray(body.attachments) ? body.attachments.filter(p => typeof p === 'string' && isAllowedPath(p, allowedRoots) && fs.existsSync(p)) : [];
      if (!typed && !attachments.length) return sendJson(res, 400, { ok: false, message: 'Escribe un mensaje o adjunta un archivo.' });

      // Comandos de voz (app móvil / notas de voz): transcribir primero en el servidor para que router,
      // acciones rápidas, planificador y guardia reciban la orden real en vez de "Transcribe este mensaje de voz...".
      const isVoiceOrder = attachments.length === 1
        && /\.(m4a|ogg|oga|opus|mp3|wav|webm|aac)$/i.test(attachments[0])
        && (body.voiceCommand === true || !typed || /^transcribe este mensaje de voz/i.test(typed));
      let voiceAudioPath = '';
      if (isVoiceOrder) {
        voiceAudioPath = attachments[0];
        let heard = '';
        try { heard = await voiceNote.transcribe(voiceAudioPath, { punctuation: true, preferWhisper: true }); } catch {}
        if (!heard) {
          const chat0 = brain.ensureChat(body.chatId);
          const job0 = `j${chatJobSeq++}-${Date.now().toString(36)}`;
          const msg = 'No pude escuchar una instrucción clara en el audio. Intenta hablar un poco más cerca del micrófono.';
          brain.appendChatTurn(chat0.id, { q: '(mensaje de voz sin audio claro)', a: msg, engine: 'Voz', task: 'chat', actions: ['voice:empty'] });
          chatJobs.set(job0, { id: job0, chatId: chat0.id, chatTitle: chat0.title, status: 'done', engine: 'Voz', task: 'chat', reason: '0 tokens', text: '(mensaje de voz)', message: msg, actions: ['voice:empty'], partial: '', step: '', ms: 0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId: job0, chatId: chat0.id, chatTitle: chat0.title, engine: 'Voz', task: 'chat' });
        }
        typed = heard;
        attachments = [];
      }

      const shortcut = brain.findShortcut(typed);
      const text = shortcut?.prompt || typed;
      const targetNode = typeof body.target === 'string' ? body.target.trim() : '';
      const rawPrompt = text || 'Analiza los archivos adjuntos y dime qué contienen o qué puedo hacer con ellos.';
      const promptText = targetNode ? `[Ejecutar en el equipo remoto Mini-Corvy: "${targetNode}"]\n${rawPrompt}` : rawPrompt;
      const chat = brain.ensureChat(body.chatId);
      const chatId = chat.id;
      const jobId = `j${chatJobSeq++}-${Date.now().toString(36)}`;
      const localReply = (note, engine, task, action) => {
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine, task, actions: [action] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine, task, reason: '0 tokens', text: promptText, message: note, actions: [action], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine, task });
      };
      const plain = !attachments.length && !body.engine;
      // Con otro equipo elegido, nada de esto se hace aquí: el pedido va al modelo, que lo pasa a ese equipo.
      const here = plain && !targetNode;

      // "Sí" / "no" a una confirmación pendiente de este chat ("cierra todo"): va antes que "dale = continúa".
      if (here) {
        const conf = await fastPath.resolvePendingConfirm(chatId, text).catch(() => null);
        if (conf) return localReply(conf.message, 'Fast-Path', 'pc', conf.action);
      }

      // Atajo con receta: repite los comandos de la última vez, sin IA. Si algo falla, sigue al modelo como siempre.
      if (here && shortcut?.run?.length) {
        const out = await recipes.run(shortcut.run).catch(() => null);
        if (out !== null) return localReply(out || 'Listo.', 'Atajo', 'chat', `atajo:${shortcut.trigger}`);
      }

      // Enseñanzas ("recuerda que…", "cuando diga X haz Y", "qué sabes de mí"): memoria y atajos sin IA.
      const teach = plain ? brain.matchTeach(text) : null;
      if (teach) return localReply(brain.applyTeach(teach), 'Memoria', 'chat', `brain:${teach.type}`);

      // "Continúa", "sigue", "dale", "ya, y ahora X": retoma la misión pendiente de este chat sin botones ni modelo.
      const cont = plain ? planner.matchContinuation(text) : null;
      if (cont) {
        const pendingMission = planner.findResumableMission(chatId);
        if (pendingMission) {
          let m = pendingMission.status === 'waiting_approval' ? planner.approveStep(pendingMission.id) : planner.resumeMission(pendingMission.id);
          if (cont.extra) {
            const fresh = planner.getMission(m.id);
            planner.appendSteps(fresh, [cont.extra]);
            fresh.status = 'pending';
            m = planner.upsertMission(fresh);
          }
          runMissionBg(m.id, { q: promptText });
          return localReply(`Retomo el plan "${m.title}"${cont.extra ? ` y agrego: ${cont.extra}` : ''}. Te dejo el informe aquí al terminar.`, 'Planificador', 'plan', 'mission:resume');
        }
        const lastTurn = chat.turns[chat.turns.length - 1];
        const lastA = String(lastTurn?.a || '');
        const capped = /Lo detuve a los 10 minutos|escribe "contin[uú]a"/i.test(lastA) || planner.isIncompleteTail(lastA);
        const askedQuestion = /\[PREGUNTA\]|\?\s*$/.test(lastA.trim());
        if (!cont.extra && !capped && !askedQuestion && (!lastTurn || Date.now() - Date.parse(lastTurn.t || 0) > 6 * 3600 * 1000 || /^(?:Fast-Path|Acción rápida|Memoria|Avisos|búsqueda local)$/.test(lastTurn.engine || ''))) {
          return localReply('No hay nada pendiente en este chat.', 'Planificador', 'chat', 'continue:none');
        }
        // Turno cortado por el tope o a medias: sigue por el flujo normal con el contexto de lo que quedó.
      }

      // Botón de un aviso del celular ("Listo", "En 1 hora"): se resuelve sin IA con las acciones del aviso más reciente que lo tenga.
      const noticeAction = plain && chatId === 'c-avisos'
        ? notify.list(30).find((n) => n.actions?.[text] && Date.now() - Date.parse(n.t) < 2 * 86400000)?.actions[text]
        : null;
      if (noticeAction) {
        let note = 'Ese aviso ya no tiene esa opción.';
        if (noticeAction.type === 'wa.resolve' && noticeAction.chat) {
          waAuto.markResolved(noticeAction.chat);
          note = `Listo, marqué "${noticeAction.chat}" como resuelto.`;
        } else if (noticeAction.type === 'wa.pause' && noticeAction.chat) {
          const p = waAuto.pauseChat(noticeAction.chat, noticeAction.min || 15);
          note = p ? `Pausé el auto-responder en "${p.chat}" por ${p.minutes} min.` : `No encontré "${noticeAction.chat}" en los chats vigilados.`;
        } else if (noticeAction.type === 'wa.force_reply' && noticeAction.chat) {
          const r = await waAuto.forceReply(noticeAction.chat, { browserBridge, notify, projectsDir: PROYECTOS_DIR, ownerName: config.ownerName || 'Usuario' });
          note = r.message;
        } else if (noticeAction.type === 'mission.approve' && noticeAction.missionId) {
          const m = planner.approveStep(noticeAction.missionId);
          runMissionBg(m.id);
          note = `Aprobado. Continuando el plan "${m.title}"…`;
        } else if (noticeAction.type === 'mission.cancel' && noticeAction.missionId) {
          const m = planner.cancelMission(noticeAction.missionId);
          note = `Plan "${m.title}" cancelado.`;
        } else if (noticeAction.type === 'chat.continue') {
          const targetChat = noticeAction.chatId || chatId;
          const engine = routeRequest('Continua', { task: 'chat' }).model;
          enqueueTask({
            title: 'Continuar tarea',
            chatId: targetChat,
            engine,
            runFn: () => executeWithEngine(engine, buildChatPrompt('Continua exactamente donde quedaste.'), PROYECTOS_DIR, { chatId: targetChat, warm: true, task: 'chat' }),
            onDone: (reply) => notify.add('system', 'Tarea continuada', cleanPlainText(reply).slice(0, 300))
          });
          note = 'Reanudando la tarea en segundo plano…';
        } else {
          // Solo pendientes abiertos: tras "En 1 hora" el original queda cerrado y el nuevo trae su propio aviso.
          const it = tasks.open().find((x) => x.id === noticeAction.id);
          if (noticeAction.type === 'task.done') note = it && tasks.complete(it.id) ? `Listo, marqué "${it.text}" como hecho.` : 'Ese pendiente ya estaba cerrado o lo pospusiste.';
          if (noticeAction.type === 'task.snooze' && it) {
            tasks.complete(it.id);
            const again = tasks.add(it.text, Date.now() + (noticeAction.min || 60) * 60000);
            note = `Te lo vuelvo a recordar ${tasks.fmtDue(again.due)}: ${it.text}.`;
          }
        }
        return localReply(note, 'Avisos', 'chat', `aviso:${noticeAction.type}`);
      }

      // «Deshaz lo último»: devuelve los archivos que editó el último pedido (copias de src/ai/undo.js).
      if (here && undo.matchIntent(text)) return localReply(undo.undoLast(), 'Deshacer', 'files', 'undo:last');

      // Pendientes y recordatorios ("recuérdame en 20 min…", "anota pendiente…", "mis pendientes", "listo 2").
      const taskIntent = plain ? tasks.matchIntent(text) : null;
      if (taskIntent) return localReply(tasks.apply(taskIntent), 'Pendientes', 'chat', `tasks:${taskIntent.type}`);

      // "busca el documento que habla de X": índice automático de descargas/documentos (0 tokens).
      const docIntent = here ? docIndex.matchIntent(text) : null;
      if (docIntent) {
        const hits = docIndex.search(docIntent.query, { limit: 6 }).filter((h) => isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
        if (hits.length) {
          const lines = hits.map((h) => `• ${h.name}${h.tags?.length ? ` [${h.tags.slice(0, 3).join(', ')}]` : ''}\n[ARCHIVO: ${h.path}]`);
          const reply = `Encontré ${hits.length} documento(s) para "${docIntent.query}":\n${lines.join('\n')}`;
          const files = hits.map((h) => h.path);
          const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: reply, engine: 'Índice docs', task: 'files', actions: ['doc:search'], files });
          chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Índice docs', task: 'files', reason: '0 tokens', text: promptText, message: reply, actions: ['doc:search'], partial: '', step: '', ms: 0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Índice docs', task: 'files' });
        }
      }

      // "radar de proyectos" / "qué servidores están corriendo" (0 tokens).
      if (here && radar.matchIntent(text)) {
        const snap = await radar.snapshot({ projectsDirs: [PROYECTOS_DIR, path.join(os.homedir(), 'Desktop')] });
        return localReply(radar.formatSummary(snap), 'Radar', 'pc', 'radar:snapshot');
      }

      // "busca el audio que habla del cesfam": índice de transcripciones locales.
      const audioIntent = here ? audioIndex.matchIntent(text) : null;
      if (audioIntent) {
        const reply = audioIndex.answer(audioIntent, undefined, AUDIO_DIRS());
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: reply, engine: 'Audios', task: 'files', actions: ['audio:search'] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Audios', task: 'files', reason: '0 tokens', text: promptText, message: reply, actions: ['audio:search'], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Audios', task: 'files' });
      }

      // Bitácora de práctica ("bitácora: …", "informe de práctica").
      const pracIntent = plain ? practica.matchIntent(text) : null;
      if (pracIntent) {
        if (pracIntent.type === 'log') { practica.add(pracIntent.text); return localReply(`Anotado en la bitácora: ${pracIntent.text}`, 'Bitácora', 'chat', 'practica:log'); }
        const out = await practica.weeklyReport({ outDir: path.join(config.downloadDir, 'Práctica'), place: config.practicaLugar || '' }).catch((e) => ({ error: e.message }));
        const note = !out ? 'Esta semana no hay registros en la bitácora. Escribe "bitácora: …" o dicta una nota de voz que empiece con "bitácora".' : out.error ? `No pude crear el Word: ${out.error}` : `Informe de la semana listo.\n[ARCHIVO: ${out}]`;
        return localReply(note, 'Bitácora', 'files', 'practica:report');
      }

      // Respaldo y GitHub (solo lectura; "ordena mi github" sí va a la IA).
      const backupIntent = here ? backup.matchIntent(text) : null;
      if (backupIntent) {
        if (backupIntent.type === 'status') {
          const s = backup.loadState();
          return localReply(s.lastOk ? `Último respaldo bien: ${new Date(s.lastOk).toLocaleString(LOCALE)} en ${s.dest}.` : 'Todavía no hay un respaldo completo.', 'Respaldo', 'pc', 'backup:status');
        }
        backup.backup({ dest: config.backupDir || backup.DEFAULT_DEST }).then((r) => notify.add(r.ok ? 'system' : 'alert', 'Respaldo de proyectos', r.message));
        return localReply('Respaldando tus proyectos en segundo plano; te aviso al terminar.', 'Respaldo', 'pc', 'backup:run');
      }
      const ghIntent = plain ? github.matchIntent(text) : null;
      if (ghIntent?.type === 'publish') return localReply(github.publishCheck(ghIntent.name), 'GitHub', 'code', 'github:publish');
      if (ghIntent) return localReply(github.format(await github.report()), 'GitHub', 'code', 'github:report');

      // Forja Studio ("abre forja", "cierra forja").
      const forjaIntent = here ? forja.matchIntent(text) : null;
      if (forjaIntent) {
        let note;
        try { note = forjaIntent.type === 'start' ? forja.describe(await forja.start()) : (forja.stop() ? 'Forge Studio cerrado.' : 'Forge Studio no estaba abierto.'); } catch (e) { note = `No pude abrir Forge Studio: ${e.message}`; }
        return localReply(note, 'Forja', 'code', `forja:${forjaIntent.type}`);
      }

      // "Avísame cuando termine la descarga / se cierre X": vigila y manda push al terminar.
      const watchIntent = here ? watcher.matchIntent(text) : null;
      if (watchIntent) {
        let note;
        try {
          note = await watcher.start(watchIntent, {
            downloadDirs: [path.join(os.homedir(), 'Downloads'), config.downloadDir],
            gpuTemp: async () => (await gpu.once().catch(() => null))?.tempC ?? null,
            onDone: (title, bodyText) => notify.add(watchIntent.then === 'shutdown' ? 'alert' : 'done', title, bodyText)
          });
        } catch (e) { note = `No pude vigilarlo: ${e.message}`; }
        return localReply(note, 'PC', 'pc', `watch:${watchIntent.kind}`);
      }

      // Órdenes de energía ("modo ahorro", "me voy", "apaga la pantalla"): directo, sin IA.
      const intent = here ? power.matchIntent(text) : null;
      if (intent) {
        let note;
        try { note = await doPowerAction(intent.type, intent.value); } catch (e) { note = `No pude hacerlo: ${e.message}`; }
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'PC', task: 'pc', actions: [`power:${intent.type}`] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'PC', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [`power:${intent.type}`], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'PC', task: 'pc' });
      }

      // Modo Reunión ("iniciar reunión", "terminar reunión", "estado de la reunión"): captura WASAPI + Whisper + resumen.
      const meetIntent = here && meetingManager ? meeting.matchIntent(text) : null;
      if (meetIntent) {
        if (meetIntent.type === 'start' || meetIntent.type === 'status') {
          let note;
          try {
            if (meetIntent.type === 'start') {
              const r = await meetingManager.startRecording(meetIntent.label);
              note = r.message;
            } else {
              const st = meetingManager.status();
              note = st.recording
                ? `Modo Reunión activo: grabando desde hace ${meeting.formatDuration(st.elapsedSec)}${st.label ? ` («${st.label}»)` : ''}.`
                : st.processing
                  ? `Procesando y transcribiendo: ${st.processing}.`
                  : 'No hay ninguna reunión grabándose en este momento. Escribe "iniciar reunión" para comenzar.';
            }
          } catch (e) { note = `No pude iniciar el Modo Reunión: ${e.message}`; }
          const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Modo Reunión', task: 'media', actions: [`meeting:${meetIntent.type}`] });
          chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Modo Reunión', task: 'media', reason: '0 tokens', text: promptText, message: note, actions: [`meeting:${meetIntent.type}`], partial: '', step: '', ms: 0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Modo Reunión', task: 'media' });
        }
        if (meetIntent.type === 'stop' || meetIntent.type === 'process_latest' || meetIntent.type === 'resume') {
          const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine: 'Modo Reunión', task: 'media', reason: 'Whisper + IA', text: promptText, message: '', actions: [`meeting:${meetIntent.type}`], partial: '', step: 'Preparando audio de la reunión', createdAt: Date.now() };
          chatJobs.set(jobId, job);
          job.taskId = enqueueTask({
            title: meetIntent.type === 'stop' ? 'Modo Reunión: transcribir y resumir' : meetIntent.type === 'resume' ? 'Modo Reunión: retomar transcripción' : 'Modo Reunión: última grabación',
            engine: 'Modo Reunión',
            chatId,
            onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
            runFn: async () => {
              job.status = 'running';
              job.startedAt = Date.now();
              signal(job);
              const onStep = (s) => { job.step = s; signal(job); };
              const fn = meetIntent.type === 'stop'
                ? () => meetingManager.stopRecording({ onStep })
                : meetIntent.type === 'resume'
                  ? () => meetingManager.resumePending({ onStep })
                  : () => meetingManager.processLatestVideo({ onStep });
              const r = await fn().catch((e) => ({ ok: false, message: `Error: ${e.message}` }));
              if (!r.ok) return { text: r.message || 'No se pudo procesar la reunión.', files: [] };
              const lines = [
                `Reunión procesada (${r.durationFormatted}). Guardé la transcripción con tiempos en Transcripciones y el resumen ejecutivo en Resumenes:`,
                ``,
                r.summaryText,
                ``,
                `[ARCHIVO: ${r.transcriptPath}]`,
                `[ARCHIVO: ${r.summaryPath}]`
              ];
              return { text: lines.join('\n'), files: [r.transcriptPath, r.summaryPath] };
            },
            onDone: (out) => {
              if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return; }
              const replyText = typeof out === 'object' && out ? out.text : String(out || '');
              const files = typeof out === 'object' && out && Array.isArray(out.files) ? out.files : [];
              const clean = job.stopped ? 'Detuve la transcripción. El audio quedó guardado para retomarla.' : cleanPlainText(replyText);
              const { chat: updated } = brain.appendChatTurn(chatId, {
                q: promptText, a: clean, engine: 'Modo Reunión', task: 'media', actions: [`meeting:${meetIntent.type}`], files
              });
              job.chatTitle = updated.title;
              job.message = clean;
              job.ms = Date.now() - (job.startedAt || job.createdAt);
              job.step = '';
              job.status = 'done';
              if (!job.stopped) pushChatDone(chatId, updated.title, clean, { fromPc: isLocalDesktop(req), ms: job.ms });
            }
          });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Modo Reunión', task: 'media' });
        }
      }

      // Navegador: abrir sitios, pantalla completa y elegir videos, sin IA y verificado en la página.
      const webIntent = here ? matchWebIntent(text) : null;
      if (webIntent) {
        const t0 = Date.now();
        let note;
        try { note = await runWebIntent(webIntent); } catch (e) { note = `No pude hacerlo en el navegador: ${e.message}`; }
        if (note) {
          const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Navegador', task: 'pc', actions: [`web:${webIntent.type}`] });
          chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Navegador', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [`web:${webIntent.type}`], partial: '', step: '', ms: Date.now() - t0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Navegador', task: 'pc' });
        }
      }

      let instant = null;
      let instantEngine = 'PC';
      if (here) {
        if (router.isGpuQuestion(text)) instant = gpu.describe(await gpu.once());
        else if (router.isQuotaQuestion(text)) {
          instantEngine = 'Cuota';
          const q = await agy.fetchQuota().catch(() => null);
          const lines = (q?.groups || []).map((g) => {
            const bs = (g.buckets || []).map((b) => `${b.label}: ${b.pct}%${b.resetIn ? ` (${b.resetIn})` : ''}`).join(' · ');
            return `• ${g.name}: ${bs}`;
          });
          instant = lines.length ? `Estado actual de cuota:\n${lines.join('\n')}` : 'No pude consultar la cuota en este momento.';
        } else if (router.isBatteryQuestion(text)) {
          instantEngine = 'Dispositivos';
          const snap = devices.snapshot();
          const parts = [];
          if (snap.phone) parts.push(`• Celular: ${snap.phone.pct}%${snap.phone.charging ? ' (cargando)' : ''}`);
          if (snap.headset) parts.push(`• Audífonos: ${snap.headset.pct}%`);
          instant = parts.length ? parts.join('\n') : 'No hay lecturas recientes de batería.';
        } else if (router.isMissionQuestion(text)) {
          instantEngine = 'Planificador';
          const ms = planner.loadMissions().slice(0, 3);
          instant = ms.length
            ? ms.map((m) => `• ${m.title}: ${m.status} (${(m.steps || []).filter((s) => s.status === 'done' || s.status === 'skipped').length}/${(m.steps || []).length})`).join('\n')
            : 'No hay planes registrados.';
        } else {
          instant = router.instantAnswer(text, await quickSnapshot());
        }
      }
      if (instant) {
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: instant, engine: instantEngine, task: 'pc' });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: instantEngine, task: 'pc', reason: '0 tokens', text: promptText, message: instant, actions: [], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: instantEngine, task: 'pc' });
      }

      if (here) {
        const fp = await fastPath.tryFastPath(text, { useLocalFallback: true, chatId }).catch(() => null);
        // Levantar un servidor o correr pruebas tarda: queda como tarea en curso, con su botón de detener.
        if (fp?.slow) {
          const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine: 'Fast-Path', task: 'pc', reason: '0 tokens', text: promptText, message: '', actions: [fp.action], partial: '', step: fp.message, createdAt: Date.now() };
          chatJobs.set(jobId, job);
          job.taskId = enqueueTask({
            title: fp.message, engine: 'Fast-Path', chatId,
            onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
            runFn: async () => {
              job.status = 'running';
              job.startedAt = Date.now();
              job.ctl = {};
              signal(job);
              return fp.slow(job.ctl).catch((e) => ({ ok: false, message: `No pude hacerlo: ${e.message}` }));
            },
            onDone: (r) => {
              if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return; }
              const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: r.message, engine: 'Fast-Path', task: 'pc', actions: [fp.action] });
              Object.assign(job, { chatTitle: updated.title, message: r.message, ms: Date.now() - job.startedAt, step: '', status: 'done' });
              if (!job.stopped) pushChatDone(chatId, updated.title, r.message, { fromPc: isLocalDesktop(req), ms: job.ms });
            }
          });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Fast-Path', task: 'pc' });
        }
        if (fp) {
          const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: fp.message, engine: 'Fast-Path', task: 'pc', actions: [fp.action] });
          chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Fast-Path', task: 'pc', reason: '0 tokens (<1s)', text: promptText, message: fp.message, actions: [fp.action], partial: '', step: '', ms: fp.ms, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Fast-Path', task: 'pc', ms: fp.ms });
        }
      }

      const quickAct = here ? actions.matchQuickAction(text) : null;
      if (quickAct) {
        const t0 = Date.now();
        let note;
        try {
          const r = await actions.runAction(quickAct.action, quickAct.params, { doPowerAction, queuePhoneAction, config });
          note = r.message || (r.ok ? 'Listo.' : r.error || 'No se pudo ejecutar.');
        } catch (e) { note = `No pude ejecutar ${quickAct.action}: ${e.message}`; }
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Acción rápida', task: 'pc', actions: [quickAct.action] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Acción rápida', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [quickAct.action], partial: '', step: '', ms: Date.now() - t0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Acción rápida', task: 'pc' });
      }

      // "Pásame el documento X": se resuelve buscando en disco, sin gastar tokens.
      if (here && router.isPlainFileRequest(text)) {
        const hits = router.findFiles(text, FILE_ROOTS()).filter((h) => isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
        if (hits.length) {
          const best = hits.length === 1 || hits[0].score > hits[1].score ? [hits[0]] : hits.slice(0, 6);
          const message = `${best.length === 1 ? 'Aquí está.' : `Encontré ${best.length}:`}\n${best.map((h) => `[ARCHIVO: ${h.path}]`).join('\n')}`;
          const files = best.map((h) => h.path);
          const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: message, engine: 'búsqueda local', task: 'files', actions: ['findFiles'], files });
          chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'búsqueda local', task: 'files', reason: '0 tokens', text: promptText, message, actions: ['findFiles'], partial: '', step: '', ms: 0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'búsqueda local', task: 'files' });
        }
      }

      // "Resúmeme el documento X" sin adjuntar: se ubica en disco y se adjunta solo (1 turno en vez de 5-6 pasos de búsqueda).
      if (!attachments.length && !targetNode && router.classify(promptText) === 'summary') {
        const docHits = router.findFiles(promptText, FILE_ROOTS())
          .filter((h) => /[.](pdf|docx?|pptx?|xlsx?|csv|txt|md)$/i.test(h.path) && isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
        if (docHits.length === 1 || (docHits.length > 1 && docHits[0].score > docHits[1].score)) attachments.push(docHits[0].path);
      }

      // Auto-Planificador (Modo JARVIS): /plan <pedido> o tarea multi-paso -> arma plan barato y delega a especialistas.
      const planCheck = !attachments.length ? planner.shouldPlan(promptText) : { plan: false };
      if (planCheck.plan) {
        const job = {
          id: jobId, chatId, chatTitle: chat.title, status: 'running',
          engine: 'Planificador', task: 'plan', reason: planCheck.waitApproval ? '/plan' : 'auto-plan',
          text: promptText, attachments: [], message: '', actions: ['planner'], partial: '',
          step: 'Armando plan y asignando especialistas…', mission: null, createdAt: Date.now()
        };
        chatJobs.set(jobId, job);
        (async () => {
          try {
            const plan = await planner.generatePlan(planCheck.goal, { projectsDir: PROYECTOS_DIR });
            const corvyRunner = async (stepPrompt, stepDir) => {
              const r = routeRequest(stepPrompt);
              return executeWithEngine(r.model, buildChatPrompt(stepPrompt, [], chatId), stepDir || PROYECTOS_DIR, { warm: false, task: r.task });
            };
            // Nunca crear una tarjeta "1/1 misión" en auto-plan: si solo hay 1 paso real, se ejecuta directo como respuesta normal.
            if (!planCheck.waitApproval && (!plan.steps || plan.steps.length < 2)) {
              const r = routeRequest(planCheck.goal);
              job.engine = r.model;
              job.task = r.task;
              job.step = 'Ejecutando…';
              signal(job);
              let out = await executeWithEngine(r.model, buildChatPrompt(planCheck.goal, [], chatId), PROYECTOS_DIR, {
                chatId,
                task: r.task,
                userText: planCheck.goal,
                onDelta: (t) => { job.partial = t; job.step = ''; signal(job); }
              });
              if (!job.stopped && planner.isIncompleteTail(out)) {
                job.step = 'Completando verificación final…';
                signal(job);
                const cont = await executeWithEngine(r.model, buildChatPrompt(`Tu respuesta anterior quedó en curso:\n${String(out).slice(-400)}\n\nTermina lo que quedó pendiente ahora mismo y entrega el resultado final ya completado, sin pedir confirmación.`, [], chatId), PROYECTOS_DIR, { chatId, task: r.task });
                if (cont && !/^Error:/i.test(cont)) out = `${out}\n\n${cont}`.trim();
              }
              const clean = job.stopped ? 'Detuve esta tarea a tu pedido.' : cleanChatText(out);
              job.step = '';
              job.status = 'done';
              job.message = clean;
              job.ms = Date.now() - job.createdAt;
              brain.appendChatTurn(chatId, { q: promptText, a: clean, engine: job.engine, task: r.task, actions: [] });
              signal(job);
              return;
            }
            let mission = planner.createMission({ goal: planCheck.goal, chatId, plan, waitApproval: planCheck.waitApproval });
            job.mission = mission;
            signal(job);
            mission = await planner.runMission(mission.id, {
              projectsDir: PROYECTOS_DIR,
              runCorvyStep: corvyRunner,
              notify,
              onUpdate: (m) => {
                job.mission = m;
                const cur = m.steps.find((s) => s.id === m.currentStepId);
                job.activeAgent = m.status === 'running' && cur
                  ? { slug: cur.owner, title: planner.ownerLabel(cur.owner) }
                  : { slug: 'planner', title: 'Planificador' };
                job.step = m.status === 'running' && cur
                  ? `Paso ${m.steps.indexOf(cur) + 1}/${m.steps.length}: ${cur.title}`
                  : '';
                signal(job);
              }
            });
            job.mission = mission;
            job.step = '';
            job.status = 'done';
            job.message = mission.status === 'waiting_approval' && !mission.steps.some((st) => st.status === 'done')
              ? `Plan listo: ${mission.title}. Revisa los pasos y aprueba para continuar (o escribe "continúa").`
              : (mission.summary || planner.formatSummary(mission));
            job.ms = Date.now() - job.createdAt;
            brain.appendChatTurn(chatId, { q: promptText, a: job.message, engine: 'Planificador', task: 'plan', actions: ['planner'], missionId: mission.id });
            signal(job);
          } catch (err) {
            job.status = 'error';
            job.step = '';
            job.message = `No pude armar el plan: ${err.message}`;
            signal(job);
          }
        })();
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Planificador', task: 'plan' });
      }

      // Mismo pedido en <15 min que ya fue a la IA: la respuesta no le sirvió. Va al modelo de tareas pesadas
      // (salvo que eligiera uno a mano) y con la respuesta anterior a la vista para que cambie de enfoque.
      const retry = brain.findRetry(chatId, promptText, (e) => !!ENGINE_LABELS[e], Date.now(), attachments);
      // "Sí", "continúa": sigue la tarea que estaba en curso, con el modelo de esa tarea y no el de charla.
      const going = !attachments.length && brain.isGoOn(promptText) ? brain.getChat(chatId)?.turns.at(-1) : null;
      const goingTask = going && ['code', 'heavy', 'web', 'pc'].includes(going.task) && Date.now() - Date.parse(going.t) < 3600000 ? going.task : null;
      let route = body.engine && ENGINE_LABELS[body.engine]
        ? { model: body.engine, task: router.classify(promptText, { attachments }), reason: 'elegido en el chat' }
        : routeRequest(promptText, { attachments, task: goingTask });
      if (retry && !(body.engine && ENGINE_LABELS[body.engine])) {
        const strong = routeRequest(promptText, { attachments, task: 'heavy' });
        route = { ...route, model: strong.model, reason: `${retry.correction ? 'corrección' : 'reintento'}: ${retry.engine === strong.model ? 'mismo modelo, otro enfoque' : 'modelo más fuerte'}` };
      }
      const engine = route.model;
      const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine, task: route.task, reason: route.reason, text: promptText, attachments, message: '', actions: [], partial: '', step: '', createdAt: Date.now() };
      chatJobs.set(jobId, job);
      const turnActions = [];
      job.taskId = enqueueTask({
        title: `corvyOS: ${promptText.slice(0, 30)}`,
        engine,
        chatId,
        onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
        runFn: async () => {
          job.status = 'running';
          job.startedAt = Date.now();
          signal(job);
          const prompt = buildChatPrompt(promptText, attachments, chatId);
          if (retry) {
            const mins = Math.max(1, Math.round((Date.now() - Date.parse(retry.t)) / 60000));
            prompt.message = retry.correction
              ? `[CORRECCIÓN: el usuario dice que tu respuesta anterior (hace ${mins} min) está mal o no se hizo. Su pedido era: «${String(retry.q).slice(0, 600)}». Le respondiste: «${String(retry.a).slice(0, 1200)}». No lo defiendas ni lo repitas: comprueba primero el estado real (abre, lista, captura o ejecuta) para ver qué falló, corrígelo y vuelve a comprobarlo. Di "listo" solo con la prueba a la vista (captura, salida del comando o archivo). Empieza con una línea corta: qué estaba mal y qué hiciste distinto.]\n\n${prompt.message}`
              : `[REINTENTO: el usuario pidió esto mismo hace ${mins} min y tu respuesta no le sirvió. Tu respuesta anterior fue: «${String(retry.a).slice(0, 1200)}». Averigua qué faltó o falló, hazlo de otra forma y verifica el resultado. Si de verdad no se puede, explica exactamente por qué en una frase. Empieza tu respuesta con una línea corta diciendo qué cambiaste esta vez.]\n\n${prompt.message}`;
            turnActions.push(retry.correction ? 'corrección' : 'reintento');
          }
          const fg = await getForegroundContext();
          const extTab = browserBridge?.status()?.activeTab;
          if (fg || extTab) {
            const parts = [];
            if (fg) parts.push(`ventana="${fg.title || fg.process}" (${fg.process})${fg.fullscreen ? ' [PANTALLA COMPLETA]' : ''}`);
            if (extTab) parts.push(`pestaña navegador="${extTab.title}" (${extTab.url})`);
            prompt.message = `[Contexto actual de pantalla: ${parts.join(' | ')}]\n\n${prompt.message}`;
          }
          // Documentos adjuntos: se pasan ya como texto (MarkItDown local) para que el modelo no gaste pasos abriéndolos.
          const docs = attachments.filter((p) => /[.](pdf|docx?|pptx?|xlsx?|csv|txt|md|html?)$/i.test(p));
          if (docs.length) {
            job.step = 'Leyendo documento';
            const per = Math.floor(24000 / docs.length);
            const parts = await Promise.all(docs.map((p) => docTool.excerpt(p, { max: per }).then((r) => `--- ${path.basename(p)} (${r.total} letras${r.truncated ? ', recortado' : ''}) ---\n${r.text}`).catch((e) => `--- ${path.basename(p)}: no se pudo leer (${e.message}) ---`)));
            prompt.message = `${prompt.message}\n\nContenido de los documentos (ya convertido a texto; no vuelvas a abrirlos salvo que falte una parte):\n${parts.join('\n\n')}`;
            turnActions.push(`read_docs: ${docs.map((d) => path.basename(d)).join(', ')}`);
            job.step = '';
          }
          const tracker = selfReview.createTracker();
          const execHooks = {
            chatId,
            task: route.task,
            userText: promptText,
            explicitEngine: Boolean(body.engine && ENGINE_LABELS[body.engine]),
            onSwitch: (model, why) => { job.engine = model; job.reason = why; signal(job); },
            getDelta: (sinceSeq) => brain.deltaChatContext(chatId, sinceSeq),
            onDelta: (t) => { job.partial = t; job.step = ''; signal(job); },
            onTool: (name, state, detail, fullCmd, file) => {
              signal(job);
              if (state === 'DONE') tracker.tool(name, file, fullCmd);
              if (state === 'DONE' && fullCmd) (job.commands ||= []).push(fullCmd);
              job.step = state === 'ACTIVE' ? name : '';
              job.stepDetail = state === 'ACTIVE' ? detail : '';
              job.activeAgent = state === 'ACTIVE'
                ? (detectActiveAgent(`${fullCmd || ''} ${detail || ''}`) || { slug: 'corvy', title: 'Corvy' })
                : { slug: 'corvy', title: 'Corvy' };
              if (state === 'DONE') job.tools = (job.tools || 0) + 1;
              if (turnActions.length < 14 && (detail || state === 'DONE')) {
                const entry = detail ? `${name}: ${detail}` : name;
                if (!turnActions.includes(entry)) turnActions.push(entry);
              }
            }
          };
          let firstReply = await executeWithEngine(engine, prompt, PROYECTOS_DIR, execHooks).catch((e) => `Error: ${e.message}`);
          // Si cerró diciendo "apenas termine te muestro" o anunció "First, let me load..." sin ejecutar herramientas, continúa automáticamente (escalando a Gemini si venía de un modelo externo que no actuó).
          if (!job.stopped && planner.isIncompleteTail(firstReply)) {
            job.step = 'Completando lo pendiente…';
            signal(job);
            const stalledNoTools = turnActions.length === 0;
            const strongEngine = stalledNoTools ? routeRequest(promptText, { task: 'code' }).model : (job.engine || engine);
            const contPrompt = buildChatPrompt(
              stalledNoTools
                ? `Pedido original: "${promptText}"\n\nNo te detengas anunciando lo que vas a hacer ni cargues introducciones: EJECUTA los cambios, pruebas y capturas directamente ahora mismo y entrega el resultado final ya completado en español.`
                : `Tu respuesta anterior quedó a medias:\n${String(firstReply).slice(-420)}\n\nTermina exactamente lo que dejaste en curso ahora mismo y entrega el resultado final completo (incluyendo capturas/archivos si corresponden), sin pedir permiso ni decir "apenas termine".`,
              [],
              chatId
            );
            const contReply = await executeWithEngine(strongEngine, contPrompt, PROYECTOS_DIR, {
              ...execHooks,
              task: stalledNoTools ? 'code' : execHooks.task,
              noCheap: stalledNoTools,
              userText: stalledNoTools ? promptText : 'continua y termina'
            }).catch(() => '');
            if (contReply && !/^Error:/i.test(contReply)) {
              firstReply = stalledNoTools ? contReply : `${firstReply}\n\n${contReply}`.trim();
            }
          }
          // Cambió archivos y no los comprobó: una vuelta de revisión antes de entregar. Si ya lo hizo, no se agrega nada.
          const gap = job.stopped ? null : selfReview.missing(tracker, firstReply);
          if (gap) {
            job.step = 'Revisando mi trabajo…';
            job.partial = '';
            signal(job);
            turnActions.push('revisión propia');
            const prompt2 = buildChatPrompt(promptText, [], chatId);
            prompt2.message = selfReview.reviewPrompt({ request: promptText, reply: firstReply, gap });
            const reviewed = await executeWithEngine(job.engine || engine, prompt2, PROYECTOS_DIR, execHooks).catch(() => '');
            // Si la revisión falla o se corta, vale la primera respuesta, avisando que quedó sin comprobar.
            const usable = reviewed && !/^(?:Error\b|No pude completar|Listo\.$|Lo detuve a los)/i.test(reviewed.trim());
            firstReply = usable ? reviewed : `${firstReply}\n\nNo alcancé a comprobar el resultado.`;
          }
          return firstReply;
        },
        onDone: (reply) => {
          if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return; }
          const clean = job.stopped ? 'Detuve esta tarea a tu pedido.' : cleanChatText(reply);
          const { chat: updated, turn } = brain.appendChatTurn(chatId, {
            q: promptText, a: clean, attachments, engine: job.engine, task: route.task, actions: turnActions
          });
          agy.markSessionSeq(job.engine, chatId, turn.seq);
          brain.maybeSummarizeChat(chatId).catch(() => {});
          // Si se resolvió solo con comandos seguros, queda la receta para repetirlo sin IA cuando sea atajo.
          if (!job.stopped && !/^(Error|No pude)/.test(clean)) { try { recipes.record(promptText, job.commands || []); } catch {} }
          job.actions = turn.actions;
          job.chatTitle = updated.title;
          job.message = clean;
          job.ms = Date.now() - (job.startedAt || job.createdAt);
          job.status = 'done';
          if (!job.stopped) pushChatDone(chatId, updated.title, clean, { fromPc: isLocalDesktop(req), ms: job.ms });
        }
      });
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine, task: route.task, reason: route.reason });
    }

    if (req.method === 'GET' && pathname === '/api/chat/job') {
      const id = urlObj.searchParams.get('id') || '';
      const job = chatJobs.get(id);
      if (!job) return sendJson(res, 404, { ok: false, message: 'Tarea no encontrada.' });
      // Mientras corre, el parcial ya limpio: el panel lo pinta en streaming.
      return sendJson(res, 200, { ok: true, ...serializeJob(job) });
    }

    if (req.method === 'POST' && pathname === '/api/chat/warm') {
      agy.touch();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/api/chat/jobs') {
      pruneJobs();
      const ids = new Set((urlObj.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean));
      const list = [...chatJobs.values()]
        .filter((j) => j.status === 'queued' || j.status === 'running' || ids.has(j.id))
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(serializeJob);
      return sendJson(res, 200, { ok: true, jobs: list, running: activeTasks.size, queued: taskQueue.length });
    }

    if (req.method === 'POST' && pathname === '/api/chat/job/cancel') {
      const body = JSON.parse(await readBody(req) || '{}');
      const job = chatJobs.get(String(body.id || ''));
      if (!job || job.status !== 'queued' || !queue?.cancel(job.taskId)) {
        return sendJson(res, 409, { ok: false, message: 'Solo se pueden cancelar tareas que siguen en cola.' });
      }
      return sendJson(res, 200, { ok: true, job: serializeJob(job) });
    }

    if (req.method === 'GET' && pathname === '/api/ext/status') {
      const st = browserBridge ? browserBridge.status() : { connected: false };
      return sendJson(res, 200, { ok: true, ...st });
    }
    if (req.method === 'POST' && pathname === '/api/ext/exec') {
      if (!browserBridge) return sendJson(res, 503, { ok: false, message: 'Puente de navegador no inicializado.' });
      const body = JSON.parse(await readBody(req, 200000) || '{}');
      const action = String(body.action || '').trim();
      const params = body.params && typeof body.params === 'object' ? body.params : {};
      if (!action) return sendJson(res, 400, { ok: false, message: 'Falta action.' });
      try {
        const imgDir = path.join(config.downloadDir, 'Imagenes');
        if (action === 'images') {
          const scraped = await browserBridge.exec('images_scrape', params, 20000);
          const sheet = await visionTools.buildImagesSheet(scraped.candidates, imgDir);
          brain.recordRecentFile?.(sheet.sheetPath, 'hoja-imagenes');
          return sendJson(res, 200, { ok: true, data: { url: scraped.url, title: scraped.title, sheetPath: sheet.sheetPath, items: sheet.items } });
        }
        if (action === 'save_image') {
          const indices = Array.isArray(params.indices) ? params.indices : [];
          const resList = await visionTools.saveChosenImages(indices, imgDir, params.prefix || 'img');
          for (const item of resList) {
            if (item.path) brain.recordRecentFile?.(item.path, 'descargado');
            if (item.error && item.url) {
              try {
                const dl = await browserBridge.exec('download', { url: item.url }, 15000);
                item.browserDownloadId = dl.downloadId;
                delete item.error;
              } catch {}
            }
          }
          return sendJson(res, 200, { ok: true, data: resList });
        }
        if (action === 'video_list') {
          let tabId = params.tabId;
          if (params.url) {
            const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
            tabId = opened?.id || tabId;
            await new Promise((r) => setTimeout(r, 2500));
          }
          const data = await browserBridge.exec('video_list', { ...params, tabId }, 35000);
          return sendJson(res, 200, { ok: true, data });
        }
        if (action === 'video') {
          // 1. Intento 100% en segundo plano con yt-dlp + ffmpeg (no requiere que Brave sea visible ni roba foco).
          if (params.url && params.offline !== false) {
            const off = await visionTools.analyzeVideoOffline(params.url, imgDir).catch(() => null);
            if (off && (off.framesSheet || off.audioTranscript || off.ocrText)) {
              if (off.framesSheet) brain.recordRecentFile?.(off.framesSheet, 'frames-video');
              return sendJson(res, 200, { ok: true, data: off });
            }
          }
          // 2. Respaldo usando la sesión autenticada del navegador (Instagram privado, cursos, etc.).
          let tabId = params.tabId;
          if (params.url) {
            const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
            tabId = opened?.id || tabId;
            await new Promise((r) => setTimeout(r, 2200));
          }
          const v = await browserBridge.exec('video_inspect', { ...params, tabId }, 55000);
          // Si Brave estaba minimizado y captureVisibleTab no sacó frames, pero sí obtuvimos el stream MP4 en memoria:
          if ((!v.frames || !v.frames.length) && v.audioDataUrl) {
            const offMem = await visionTools.analyzeVideoOffline(v.url || params.url, imgDir, { audioDataUrl: v.audioDataUrl }).catch(() => null);
            if (offMem) {
              if (offMem.framesSheet) brain.recordRecentFile?.(offMem.framesSheet, 'frames-video');
              return sendJson(res, 200, { ok: true, data: { ...offMem, tabId: v.tabId, title: v.title || offMem.title, caption: v.caption || offMem.caption } });
            }
          }
          let framesSheet = null;
          let ocrText = '';
          const [sheetRes, audioTranscript] = await Promise.all([
            Array.isArray(v.frames) && v.frames.length
              ? visionTools.saveVideoFramesSheet(v.frames, imgDir, v.rect).catch(() => null)
              : Promise.resolve(null),
            !v.transcript
              ? visionTools.transcribeVideoAudio({ url: v.url || params.url, audioDataUrl: v.audioDataUrl }).catch(() => '')
              : Promise.resolve('')
          ]);
          if (sheetRes) {
            framesSheet = typeof sheetRes === 'object' ? sheetRes.sheetPath : sheetRes;
            ocrText = typeof sheetRes === 'object' ? (sheetRes.ocrText || '') : '';
            if (framesSheet) brain.recordRecentFile?.(framesSheet, 'frames-video');
          }
          return sendJson(res, 200, {
            ok: true,
            data: {
              tabId: v.tabId,
              url: v.url,
              title: v.title,
              caption: v.caption || '',
              duration: v.duration,
              transcript: v.transcript || '',
              audioTranscript: audioTranscript || '',
              ocrText,
              framesSheet
            }
          });
        }
        if (action === 'compare_before' || action === 'compare_after') {
          const capDir = path.join(config.downloadDir, 'Capturas');
          fs.mkdirSync(capDir, { recursive: true });
          const beforeStateFile = path.join(__dirname, '..', '..', 'data', 'last-before.json');
          const probeCode = `(() => {
            const vw = window.innerWidth || 1280;
            const overflowX = document.documentElement.scrollWidth > vw + 2;
            const brokenImages = [...document.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).length;
            let tinyText = 0, smallTargets = 0, unlabeledButtons = 0;
            for (const el of document.querySelectorAll('button, a, input, select, p, span, td, th, label')) {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) continue;
              const fs = parseFloat(getComputedStyle(el).fontSize || '14');
              if (fs > 0 && fs < 11.5 && (el.innerText || '').trim().length > 1) tinyText++;
              if (el.tagName === 'BUTTON') {
                if (r.height < 30 && r.width < 30) smallTargets++;
                if (!(el.innerText || '').trim() && !el.getAttribute('aria-label') && !el.getAttribute('title')) unlabeledButtons++;
              }
            }
            return { overflowX, brokenImages, tinyText, smallTargets, unlabeledButtons, textLen: (document.body?.innerText || '').trim().length };
          })()`;

          if (action === 'compare_before') {
            let tabId = params.tabId;
            if (params.url) {
              const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
              tabId = opened?.id || tabId;
              await new Promise((r) => setTimeout(r, 1500));
            }
            const shot = await browserBridge.exec('screenshot', { tabId }, 20000);
            const m = String(shot?.dataUrl || '').match(/^data:image\/png;base64,(.+)$/);
            if (!m) throw new Error('No se pudo capturar la imagen ANTES.');
            const beforePath = path.join(capDir, `antes-${Date.now().toString(36)}.png`);
            fs.writeFileSync(beforePath, Buffer.from(m[1], 'base64'));
            const ev = await browserBridge.exec('eval', { tabId: shot.tabId || tabId, code: probeCode }, 15000).catch(() => ({ value: {} }));
            const state = { at: new Date().toISOString(), tabId: shot.tabId || tabId, url: shot.url, title: shot.title, beforePath, metrics: ev?.value || {} };
            fs.writeFileSync(beforeStateFile, JSON.stringify(state, null, 2), 'utf8');
            return sendJson(res, 200, { ok: true, data: state });
          }

          let prev = null;
          try { prev = JSON.parse(fs.readFileSync(beforeStateFile, 'utf8')); } catch {}
          if (!prev || !prev.beforePath || !fs.existsSync(prev.beforePath)) {
            throw new Error('Primero ejecuta "before" para guardar la captura ANTES.');
          }
          const tabId = params.tabId || prev.tabId;
          if (params.reload !== false) {
            await browserBridge.exec('reload', { tabId }, 15000).catch(() => {});
            await new Promise((r) => setTimeout(r, 1400));
          }
          const shot = await browserBridge.exec('screenshot', { tabId }, 20000);
          const m = String(shot?.dataUrl || '').match(/^data:image\/png;base64,(.+)$/);
          if (!m) throw new Error('No se pudo capturar la imagen DESPUÉS.');
          const afterPath = path.join(capDir, `despues-${Date.now().toString(36)}.png`);
          fs.writeFileSync(afterPath, Buffer.from(m[1], 'base64'));
          const ev = await browserBridge.exec('eval', { tabId: shot.tabId || tabId, code: probeCode }, 15000).catch(() => ({ value: {} }));
          const cur = ev?.value || {};
          const pm = prev.metrics || {};

          const comparePath = path.join(capDir, `antes-despues-${Date.now().toString(36)}.jpg`);
          await visionTools.stitchContactSheet([prev.beforePath, afterPath], comparePath, {
            cols: 2, cellW: 640, cellH: 400, labels: ['ANTES', 'DESPUES']
          });
          brain.recordRecentFile?.(comparePath, 'antes-despues');

          const issues = [];
          if (cur.textLen === 0 && (pm.textLen || 0) > 0) issues.push('La pantalla quedó en blanco tras el cambio (posible error de JS/compilación)');
          if (cur.overflowX && !pm.overflowX) issues.push('Se introdujo desborde horizontal (overflow-x)');
          if ((cur.brokenImages || 0) > (pm.brokenImages || 0)) issues.push(`Imágenes rotas nuevas: ${cur.brokenImages}`);
          if ((cur.unlabeledButtons || 0) > (pm.unlabeledButtons || 0)) issues.push(`Botones nuevos sin texto ni aria-label: ${cur.unlabeledButtons}`);
          if ((cur.tinyText || 0) > (pm.tinyText || 0)) issues.push(`Texto nuevo menor a 12px detectado (${cur.tinyText} elementos)`);

          return sendJson(res, 200, {
            ok: true,
            data: {
              tabId: shot.tabId || tabId,
              url: shot.url,
              title: shot.title,
              beforePath: prev.beforePath,
              afterPath,
              comparePath,
              beforeMetrics: pm,
              afterMetrics: cur,
              issues,
              status: issues.length ? 'AUTO_CORREGIR' : 'OK'
            }
          });
        }
        await quietIfBusy(action, params);
        const data = await browserBridge.exec(action, params, action === 'wa_get_audios' ? 60000 : action === 'yt_videos' ? 25000 : action === 'fullscreen' ? 15000 : action === 'views' ? 60000 : 20000);
        if (action === 'wa_get_audios' && Array.isArray(data?.audios)) {
          const audios = visionTools.saveWaAudios(data.audios, path.join(config.downloadDir, 'WhatsApp'));
          for (const a of audios) if (a.path) brain.recordRecentFile?.(a.path, 'descargado');
          return sendJson(res, 200, { ok: true, data: { tabId: data.tabId, audios } });
        }
        if (action === 'views' && Array.isArray(data?.views)) {
          const capDir = path.join(config.downloadDir, 'Capturas');
          fs.mkdirSync(capDir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          for (const v of data.views) {
            v.files = v.parts.map((b64, i) => {
              const file = path.join(capDir, `vista-${stamp}-${v.width}-${i + 1}.png`);
              fs.writeFileSync(file, Buffer.from(b64, 'base64'));
              return file;
            });
            delete v.parts;
          }
          return sendJson(res, 200, { ok: true, data });
        }
        if (action === 'screenshot' && data?.dataUrl) {
          const m = String(data.dataUrl).match(/^data:image\/png;base64,(.+)$/);
          if (m) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const capDir = path.join(config.downloadDir, 'Capturas');
            fs.mkdirSync(capDir, { recursive: true });
            const fullPath = path.join(capDir, `web-${stamp}.png`);
            fs.writeFileSync(fullPath, Buffer.from(m[1], 'base64'));
            brain.recordRecentFile?.(fullPath, 'captura-web');
            return sendJson(res, 200, { ok: true, data: { path: fullPath, title: data.title, url: data.url } });
          }
        }
        return sendJson(res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(res, 502, { ok: false, message: e.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/shell') {
      const body = JSON.parse(await readBody(req, 50000) || '{}');
      const remote = !localDesk;
      // Desde fuera del PC, los comandos peligrosos (borrar recursivo, git push, formatear…) piden confirmación explícita.
      if (remote && authGuard.isDangerousShell(body.command) && body.confirm !== true) {
        authGuard.auditShell({ ip: clientIp, remote, shell: body.shell, command: body.command, cwd: body.cwd, outcome: 'needs_confirm' });
        return sendJson(res, 409, { ok: false, needsConfirm: true, message: 'Ese comando es peligroso y viene de fuera del PC. Reenvíalo con confirmación explícita si de verdad quieres ejecutarlo.' });
      }
      const out = await runShell(body);
      authGuard.auditShell({ ip: clientIp, remote, shell: body.shell, command: body.command, cwd: out.cwd, outcome: out.ok ? 'ok' : `code ${out.code}` });
      return sendJson(res, 200, out);
    }

    if (req.method === 'POST' && pathname === '/api/action') {
      const body = JSON.parse(await readBody(req) || '{}');
      const { type, value } = body;
      if (type !== 'ask' && type !== 'model') brain.logEvent(type, value);

      if (type === 'model') {
        if (!setDefaultModel(value)) return sendJson(res, 400, { ok: false, message: 'Ese modelo no está disponible ahora.' });
        return sendJson(res, 200, { ok: true, message: `Motor activo: ${ENGINE_LABELS[value]}` });
      }
      if (type === 'ask') {
        const text = String(value || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, message: 'Escribe un mensaje.' });
        const engine = body.engine && ENGINE_LABELS[body.engine] ? body.engine : detectRequestedEngine(text);
        const reply = await new Promise((resolve) => enqueueTask({
          title: `corvyOS: ${text.slice(0, 30)}`,
          engine,
          runFn: () => executeWithEngine(engine, buildChatPrompt(text), PROYECTOS_DIR).catch((e) => `Error: ${e.message}`),
          onDone: resolve
        }));
        const clean = cleanPlainText(reply);
        brain.logTurn(text, clean);
        return sendJson(res, 200, { ok: true, engine, message: clean });
      }
      if (type === 'clear_queue') {
        const cleared = queue ? queue.clear() : taskQueue.splice(0, taskQueue.length).length;
        return sendJson(res, 200, { ok: true, message: `Cola limpiada (${cleared} tareas removidas).` });
      }
      if (type === 'screenshot') {
        const shot = await captureScreen(path.join(config.downloadDir, 'Capturas'));
        brain.recordRecentFile?.(shot.path, 'captura-pc');
        return sendJson(res, 200, { ok: true, message: `Captura guardada: ${shot.filename}`, ...shot });
      }
      if (type === 'open_folder') {
        const target = ROOT_SHORTCUTS[value] || value;
        if (!target || !isAllowedPath(target, allowedRoots) || !fs.existsSync(target)) {
          return sendJson(res, 400, { ok: false, message: 'Carpeta inválida.' });
        }
        execFile('explorer.exe', [target], { windowsHide: false }, () => {});
        return sendJson(res, 200, { ok: true, message: `Abierto en Explorador: ${path.basename(target)}` });
      }
      if (type === 'media_convert') {
        const filePath = String(body.path || '');
        const fmt = String(body.format || '');
        if (!isAllowedPath(filePath, allowedRoots) || !fs.existsSync(filePath)) {
          return sendJson(res, 400, { ok: false, message: 'Archivo inválido o fuera de rutas permitidas.' });
        }
        const outPath = await mediaTools.convert(filePath, fmt);
        brain.recordRecentFile?.(outPath, `convertido-${fmt}`);
        return sendJson(res, 200, { ok: true, message: `Convertido: ${path.basename(outPath)}`, path: outPath });
      }
      if (type === 'kill_app') {
        const pid = Number(value);
        if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) {
          return sendJson(res, 400, { ok: false, message: 'PID protegido o inválido.' });
        }
        await new Promise((resolve, reject) => {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
        });
        return sendJson(res, 200, { ok: true, message: `Proceso #${pid} detenido.` });
      }
      if (POWER_ACTIONS.has(type)) {
        return sendJson(res, 200, { ok: true, message: await doPowerAction(type, value) });
      }
      if (type === 'meeting_start' && meetingManager) {
        const r = await meetingManager.startRecording(value);
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (type === 'meeting_stop' && meetingManager) {
        const r = await meetingManager.stopRecording();
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (type === 'restart_bot') {
        if (typeof restartBot === 'function') restartBot();
        return sendJson(res, 200, { ok: true, message: 'Reiniciando servidor Corvy… vuelve a cargar en 5 s.' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }

    res.writeHead(404);
    res.end();
  };
}

module.exports = {
  carriesCredentials,
  createPanelHandler,
  isAuthorizedPanelRequest,
  startCloudflareTunnel,
  getAudioState,
  setAudioAction,
  getForegroundContext,
  captureScreen,
  runShell
};
