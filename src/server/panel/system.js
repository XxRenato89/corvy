/** Corvy — Consola, captura de pantalla, ventana activa, red y versión del PC. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { runAudioWorker, runPsEncoded } = require('./audio');
const { WEB_DIST_DIR } = require('./files');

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
const MAX_SHELL_OUT = 14000;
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
    bin: require('../../paths').programs('Git', 'bin', 'bash.exe') || 'bash.exe',
    args: (cmd) => ['-lc', cmd]
  },
  wsl: {
    bin: 'wsl.exe',
    args: (cmd) => ['bash', '-lc', cmd]
  }
};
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
const BOOT_ID = crypto.randomBytes(4).toString('hex');
function getAppVersion() {
  try {
    const st = fs.statSync(path.join(WEB_DIST_DIR, 'index.html'));
    return `${BOOT_ID}:${Math.round(st.mtimeMs)}`;
  } catch { return BOOT_ID; }
}

module.exports = { MAX_SHELL_OUT, SHELLS, runShell, captureScreen, getForegroundContext, lanAddress, wolInfo, BOOT_ID, getAppVersion };
