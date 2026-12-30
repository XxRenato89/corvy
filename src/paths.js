/**
 * Corvy — Rutas de este PC. Todo lo que cambia de un computador a otro sale de aquí, para que el proyecto
 * funcione al clonarlo: data/config.json manda, luego variables de entorno y al final un valor por defecto.
 *   projectsDir    carpeta de proyectos (config.projectsDir, CORVY_PROJECTS_DIR, ~/Desktop/Proyectos o ~/Proyectos)
 *   backupDir      destino de respaldos (config.backupDir, "Respaldos Corvy\Proyectos" en otro disco, o ~/Respaldos Corvy)
 *   dbSnapDir      respaldos de bases de datos (config.dbSnapDir, "Respaldos\db" en otro disco, o ~/Documents/Corvy-DB-Snaps)
 *   videosDir      videos que hace Corvy (config.videosDir, CORVY_VIDEOS, "Videos Corvy" en otro disco, o ~/Videos)
 *   gpuProfilesDir perfiles XML de la GPU (config.gpuProfilesDir, "Backup" en otro disco, o data/gpu-profiles)
 *   programs(...)  un programa instalado, en cualquiera de las carpetas de programas de este Windows
 *   onDrives(...)  una carpeta que puede estar en cualquier disco (D:, E:…)
 * Autotest: node src/paths.js
 *   ffmpeg         ffmpeg para audio y video (config.ffmpeg, CORVY_FFMPEG, el de Chocolatey o el del PATH)
 *   whisperPython  Python con faster-whisper para transcribir (config.whisperPython, CORVY_WHISPER_PY o "python")
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
// Las skills llaman a los scripts con $env:CORVY_DIR: lo heredan agy, opencode y Claude al lanzarse desde Corvy.
process.env.CORVY_DIR = process.env.CORVY_DIR || ROOT;
const config = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8')); } catch { return {}; } };

function projectsDir() {
  const c = config().projectsDir || process.env.CORVY_PROJECTS_DIR;
  if (c) return c;
  const desk = path.join(os.homedir(), 'Desktop', 'Proyectos');
  return fs.existsSync(desk) ? desk : path.join(os.homedir(), 'Proyectos');
}
const firstExisting = (list) => list.find((p) => p && fs.existsSync(p));

const SYSTEM_DRIVE = process.env.SystemDrive || 'C:';
// Donde Windows instala programas: las variables cambian con el idioma, el disco y los procesos de 32 bits.
const programBases = () => [...new Set([
  process.env.ProgramW6432 || process.env.ProgramFiles || path.join(`${SYSTEM_DRIVE}\\`, 'Program Files'),
  process.env.ProgramFiles,
  process.env['ProgramFiles(x86)'] || path.join(`${SYSTEM_DRIVE}\\`, 'Program Files (x86)'),
  process.env.LOCALAPPDATA,
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')
].filter(Boolean))];
const programs = (...rel) => firstExisting(programBases().map((b) => path.join(b, ...rel))) || null;

// Discos conectados, primero los que no son el del sistema. Se calcula una vez: un disco de red caído tarda en responder.
let driveList = null;
function drives() {
  if (process.platform !== 'win32') return [];
  if (!driveList) {
    const sys = SYSTEM_DRIVE[0].toUpperCase();
    driveList = [...'DEFGHIJKLMNOPQRSTUVWXYZC'].filter((l) => l !== sys).concat(sys).map((l) => `${l}:\\`).filter((d) => fs.existsSync(d));
  }
  return driveList;
}
const onDrives = (...rel) => firstExisting(drives().map((d) => path.join(d, ...rel))) || null;

// Las skills guardan ahí con $env:CORVY_VIDEOS, igual que CORVY_DIR.
const videosDir = () => config().videosDir || process.env.CORVY_VIDEOS || onDrives('Videos Corvy') || path.join(os.homedir(), 'Videos');
process.env.CORVY_VIDEOS = videosDir();

const BROWSERS = {
  brave: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
  chrome: ['Google', 'Chrome', 'Application', 'chrome.exe'],
  edge: ['Microsoft', 'Edge', 'Application', 'msedge.exe']
};
function browserExe(order = ['brave', 'chrome', 'edge']) {
  for (const name of order) {
    const exe = programs(...BROWSERS[name]);
    if (exe) return exe;
  }
  return null;
}

// Disco secundario si existe (los respaldos no deben quedar en el mismo disco), si no la carpeta personal.
const backupDir = () => config().backupDir || onDrives('Respaldos Corvy', 'Proyectos') || path.join(os.homedir(), 'Respaldos Corvy');
const dbSnapDir = () => config().dbSnapDir || onDrives('Respaldos', 'db') || path.join(os.homedir(), 'Documents', 'Corvy-DB-Snaps');
const gpuProfilesDir = () => config().gpuProfilesDir || onDrives('Backup') || path.join(DATA_DIR, 'gpu-profiles');
// Librerías de transcripción, para que src/lib/python.js las consiga si el Python de arriba no las tiene.
const WHISPER_ENV = { deps: ['faster-whisper==1.2.1', 'numpy==2.2.6'], modules: ['faster_whisper'] };
const whisperPython = () => config().whisperPython || process.env.CORVY_WHISPER_PY
  || firstExisting([path.join(os.homedir(), '.graphify-venv', 'Scripts', 'python.exe')]) || 'python';

// Ruta absoluta de un .exe en el PATH (media.js y otros revisan fs.existsSync: el nombre suelto "ffmpeg" daba "no instalado").
const inPath = (exe) => firstExisting(String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d.replace(/"/g, ''), exe)));

// winget (Gyan.FFmpeg) lo deja en %LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_*\ffmpeg-*\bin. Sirve aunque
// Corvy se haya abierto antes de instalarlo (su PATH no se actualiza hasta reiniciar).
function wingetFfmpeg() {
  const root = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const pkg of fs.readdirSync(root).filter((n) => /^Gyan\.FFmpeg/i.test(n))) {
      for (const build of fs.readdirSync(path.join(root, pkg)).sort().reverse()) {
        const exe = path.join(root, pkg, build, 'bin', 'ffmpeg.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  } catch {}
  return null;
}

const ffmpeg = () => config().ffmpeg || process.env.CORVY_FFMPEG
  || firstExisting([path.join(process.env.ProgramData || path.join(`${SYSTEM_DRIVE}\\`, 'ProgramData'), 'chocolatey', 'bin', 'ffmpeg.exe'), path.join(ROOT, 'tools', 'ffmpeg.exe')])
  || inPath('ffmpeg.exe') || wingetFfmpeg() || 'ffmpeg';

function libreoffice() {
  const configured = config().libreoffice || process.env.CORVY_LIBREOFFICE;
  if (configured && fs.existsSync(configured)) return configured;
  return programs('LibreOffice', 'program', 'soffice.com') || programs('LibreOffice', 'program', 'soffice.exe') || 'soffice';
}

function libreofficePython() {
  const soffice = libreoffice();
  if (soffice && path.isAbsolute(soffice)) {
    const py = path.join(path.dirname(soffice), 'python.exe');
    if (fs.existsSync(py)) return py;
  }
  return null;
}

module.exports = {
  ROOT, DATA_DIR, projectsDir, backupDir, dbSnapDir, videosDir, gpuProfilesDir, whisperPython, WHISPER_ENV, ffmpeg, libreoffice, libreofficePython,
  programs, drives, onDrives, browserExe
};

if (require.main === module) {
  const assert = require('assert');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-paths-'));
  const keys = ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA'];
  const saved = keys.map((k) => process.env[k]);
  const put = (base, ...rel) => {
    const f = path.join(tmp, base, ...rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
    return f;
  };
  try {
    keys.forEach((k, i) => { process.env[k] = path.join(tmp, `p${i}`); });
    assert.strictEqual(browserExe(), null);
    const edge = put('p2', ...BROWSERS.edge);
    assert.strictEqual(browserExe(), edge, 'también en Program Files (x86)');
    const brave = put('p3', ...BROWSERS.brave);
    assert.strictEqual(browserExe(), brave, 'instalado solo para este usuario, y Brave va primero');
    assert.strictEqual(browserExe(['edge', 'brave']), edge);
    assert.strictEqual(programs('NoExiste', 'x.exe'), null);
    assert.strictEqual(onDrives('corvy-carpeta-que-no-existe'), null);
    assert.ok(path.isAbsolute(videosDir()) && process.env.CORVY_VIDEOS, 'las skills saben dónde dejar los videos');
    if (process.platform === 'win32') assert.ok(drives().includes(`${SYSTEM_DRIVE.toUpperCase()}\\`));
  } finally {
    keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('OK paths.js');
}
