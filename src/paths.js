/**
 * Corvy — Rutas de este PC. Todo lo que cambia de un computador a otro sale de aquí, para que el proyecto
 * funcione al clonarlo: data/config.json manda, luego variables de entorno y al final un valor por defecto.
 *   projectsDir    carpeta de proyectos (config.projectsDir, CORVY_PROJECTS_DIR, ~/Desktop/Proyectos o ~/Proyectos)
 *   backupDir      destino de respaldos (config.backupDir, o ~/Respaldos Corvy)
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
// Disco secundario si existe (los respaldos no deben quedar en el mismo disco), si no la carpeta personal.
const backupDir = () => config().backupDir || firstExisting(['D:\\Respaldos Corvy\\Proyectos']) || path.join(os.homedir(), 'Respaldos Corvy');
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
  || firstExisting([path.join(process.env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin', 'ffmpeg.exe'), path.join(ROOT, 'tools', 'ffmpeg.exe')])
  || inPath('ffmpeg.exe') || wingetFfmpeg() || 'ffmpeg';

function libreoffice() {
  const configured = config().libreoffice || process.env.CORVY_LIBREOFFICE;
  if (configured && fs.existsSync(configured)) return configured;
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return firstExisting([
    path.join(pf, 'LibreOffice', 'program', 'soffice.com'),
    path.join(pf, 'LibreOffice', 'program', 'soffice.exe'),
    path.join(pf86, 'LibreOffice', 'program', 'soffice.com'),
    path.join(pf86, 'LibreOffice', 'program', 'soffice.exe'),
    path.join(local, 'Programs', 'LibreOffice', 'program', 'soffice.com'),
    path.join(local, 'Programs', 'LibreOffice', 'program', 'soffice.exe')
  ]) || 'soffice';
}

function libreofficePython() {
  const soffice = libreoffice();
  if (soffice && path.isAbsolute(soffice)) {
    const py = path.join(path.dirname(soffice), 'python.exe');
    if (fs.existsSync(py)) return py;
  }
  return null;
}

module.exports = { ROOT, DATA_DIR, projectsDir, backupDir, whisperPython, ffmpeg, libreoffice, libreofficePython };
