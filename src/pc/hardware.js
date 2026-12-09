/**
 * Corvy — Control de hardware local:
 *   1. GPU AMD Radeon RX 570 vía data/gpu-ctl.exe (atiadlxx.dll OverdriveN): Default / ZeroRPM o perfil XML.
 *   2. Luces Corsair iCUE vía tools/iCUESDK/.../icue-rgb.exe (iCUESDK v4): apagar LEDs (blackout) o restaurar.
 * Autotest: node src/pc/hardware.js
 */
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GPU_EXE = path.join(ROOT, 'data', 'gpu-ctl.exe');
const ICUE_EXE = path.join(ROOT, 'tools', 'iCUESDK', 'iCUESDK', 'redist', 'x64', 'icue-rgb.exe');
const GPU_BACKUP_DIR = 'D:\\Backup';
const DEFAULT_XML = 'gpu_settings.xml';

function execJson(exe, args, timeout = 12000) {
  return new Promise((resolve) => {
    if (!fs.existsSync(exe)) return resolve({ ok: false, error: `Falta ejecutable: ${path.basename(exe)}` });
    execFile(exe, args, { encoding: 'utf8', windowsHide: true, timeout }, (err, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
      try {
        const parsed = JSON.parse(line);
        return resolve(parsed);
      } catch {
        return resolve({ ok: false, error: err ? err.message : 'Salida inválida del helper' });
      }
    });
  });
}

function listGpuProfiles() {
  try {
    return fs.readdirSync(GPU_BACKUP_DIR)
      .filter((f) => /^gpu.*\.xml$/i.test(f))
      .sort()
      .map((name) => ({ name, path: path.join(GPU_BACKUP_DIR, name) }));
  } catch {
    return [];
  }
}

function resolveGpuXml(nameOrPath) {
  const base = path.basename(String(nameOrPath || DEFAULT_XML));
  if (!/\.xml$/i.test(base)) return null;
  const full = path.join(GPU_BACKUP_DIR, base);
  return fs.existsSync(full) ? full : null;
}

function hasIcueInstalled() {
  if (!fs.existsSync(ICUE_EXE)) return false;
  const dirs = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Corsair'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Corsair')
  ];
  return dirs.some((d) => fs.existsSync(d));
}

async function gpuStatus() {
  const installed = fs.existsSync(GPU_EXE);
  if (!installed) return { ok: false, installed: false, error: 'Sin helper GPU AMD', profiles: [] };
  const r = await execJson(GPU_EXE, ['status']);
  return { ...r, installed: true, profiles: listGpuProfiles() };
}

async function gpuSetDefault() {
  const r = await execJson(GPU_EXE, ['default']);
  if (!r.ok) return { ok: false, message: r.error || 'No pude restablecer la GPU a valores de fábrica.', raw: r };
  return { ok: true, mode: 'default', message: 'GPU restablecida a valores de fábrica (Zero RPM / stock).', raw: r };
}

async function gpuApplyXml(nameOrPath = DEFAULT_XML) {
  const xmlPath = resolveGpuXml(nameOrPath);
  if (!xmlPath) return { ok: false, message: `No encontré el perfil XML "${nameOrPath}" en ${GPU_BACKUP_DIR}.` };
  const r = await execJson(GPU_EXE, ['apply', xmlPath]);
  if (!r.ok) return { ok: false, message: r.error || `No pude aplicar ${path.basename(xmlPath)}.`, raw: r };
  return { ok: true, mode: 'xml', file: path.basename(xmlPath), message: `Perfil GPU aplicado: ${path.basename(xmlPath)}.`, raw: r };
}

// Estado persistente de blackout iCUE: mientras el proceso siga vivo con stdin abierto,
// mantiene control exclusivo de los LEDs en RGB(0,0,0). Al cerrarse, iCUE restaura el perfil solo.
let rgbProc = null;
let rgbDevices = [];

function cleanupRgb() {
  if (!rgbProc) return;
  const p = rgbProc;
  rgbProc = null;
  try { p.stdin.write('on\n'); p.stdin.end(); } catch {}
  setTimeout(() => { try { p.kill(); } catch {} }, 1200).unref();
}
process.on('exit', cleanupRgb);

async function rgbStatus() {
  if (rgbProc) return { ok: true, installed: true, off: true, state: 'Connected', devices: rgbDevices };
  const installed = hasIcueInstalled();
  if (!installed) return { ok: false, installed: false, off: false, error: 'iCUE no instalado' };
  const r = await execJson(ICUE_EXE, ['status']);
  if (r.ok && Array.isArray(r.devices)) rgbDevices = r.devices.map((d) => d.model || d);
  return { ...r, installed: true, off: false };
}

function rgbOff() {
  if (rgbProc) {
    return Promise.resolve({ ok: true, off: true, devices: rgbDevices, message: 'Las luces de iCUE ya estaban apagadas.' });
  }
  if (!fs.existsSync(ICUE_EXE)) {
    return Promise.resolve({ ok: false, off: false, message: 'Falta el helper de iCUE SDK (icue-rgb.exe).' });
  }
  return new Promise((resolve) => {
    const child = spawn(ICUE_EXE, ['blackout'], {
      cwd: path.dirname(ICUE_EXE),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    });
    let settled = false;
    let buf = '';
    const done = (res) => { if (!settled) { settled = true; resolve(res); } };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      done({ ok: false, off: false, message: 'Tiempo agotado conectando con iCUE SDK.' });
    }, 6500);

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl < 0 || settled) return;
      clearTimeout(timer);
      const line = buf.slice(0, nl).trim();
      try {
        const parsed = JSON.parse(line);
        if (parsed.ok) {
          rgbProc = child;
          rgbDevices = Array.isArray(parsed.devices) ? parsed.devices : [];
          return done({
            ok: true,
            off: true,
            devices: rgbDevices,
            leds: parsed.leds || 0,
            message: rgbDevices.length ? `Luces iCUE apagadas (${rgbDevices.join(', ')}).` : 'Luces iCUE apagadas.'
          });
        }
        try { child.kill(); } catch {}
        return done({ ok: false, off: false, message: parsed.error || 'No pude apagar las luces en iCUE.' });
      } catch {
        try { child.kill(); } catch {}
        return done({ ok: false, off: false, message: 'Respuesta inválida de iCUE SDK.' });
      }
    });

    child.on('exit', () => {
      clearTimeout(timer);
      if (rgbProc === child) rgbProc = null;
      done({ ok: false, off: false, message: 'iCUE SDK cerró la conexión.' });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      if (rgbProc === child) rgbProc = null;
      done({ ok: false, off: false, message: `Error lanzando iCUE SDK: ${e.message}` });
    });
  });
}

function rgbOn() {
  if (!rgbProc) {
    return Promise.resolve({ ok: true, off: false, message: 'Las luces de iCUE ya estaban encendidas.' });
  }
  return new Promise((resolve) => {
    const child = rgbProc;
    rgbProc = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve({ ok: true, off: false, message: 'Luces iCUE restauradas.' });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish();
    }, 1500);
    child.once('exit', () => { clearTimeout(timer); finish(); });
    try { child.stdin.write('on\n'); child.stdin.end(); } catch { try { child.kill(); } catch {} finish(); }
  });
}

const isRgbOff = () => !!rgbProc;

module.exports = {
  GPU_BACKUP_DIR, DEFAULT_XML,
  listGpuProfiles, resolveGpuXml,
  gpuStatus, gpuSetDefault, gpuApplyXml,
  rgbStatus, rgbOff, rgbOn, isRgbOff
};

if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(resolveGpuXml('../secret.txt'), null, 'rechaza rutas fuera de .xml');
  Promise.all([gpuStatus(), rgbStatus()]).then(([g, r]) => {
    // Los ayudantes de GPU AMD e iCUE son opcionales y no se publican: sin ellos (o con iCUE cerrado) solo se exige que no revienten.
    if (fs.existsSync(GPU_EXE)) assert.strictEqual(g.ok, true, 'gpuStatus debe responder ok');
    if (fs.existsSync(ICUE_EXE) && r.ok) assert.ok(Array.isArray(r.devices), 'rgbStatus debe devolver lista de dispositivos');
    console.log(`OK hardware.js — GPU: ${g.name} (default=${g.isDefault}), iCUE: ${r.ok ? (r.devices || []).map((d) => d.model).join(', ') || 'conectado' : 'cerrado'}`);
    process.exit(0);
  }).catch((e) => { console.error('FALLO:', e); process.exit(1); });
}
