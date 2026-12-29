/**
 * Corvy — Guardia: si el comando corre un script suelto (workspace, temporales o Descargas), lo lee antes.
 * Así un borrado o un envío escrito dentro de un .py o .ps1 se revisa igual que en la línea de comandos.
 * Los scripts de los proyectos no se revisan: sus pruebas borran carpetas temporales a cada rato.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_BYTES = 300 * 1024;
const EXT = '\\.(?:py|js|mjs|cjs|ps1|bat|cmd|sh)';
const SCRIPT = new RegExp(`"([^"\\n]+${EXT})"|'([^'\\n]+${EXT})'|([^\\s"';|&()]+${EXT})(?=[\\s"';|&)]|$)`, 'gi');
const RUNS = /\b(?:python[\d.]*|py|node|powershell|pwsh|cmd|bash|sh|Start-Process|blender(?:\.exe)?)\b|(?:^|[;&|]\s*)&?\s*["']?\.?[\\/\w:.-]+\.(?:ps1|bat|cmd)\b/i;
const CORVY = path.join(__dirname, '..', '..', '..');

const expand = (p) => p.replace(/\$env:(\w+)|%(\w+)%/gi, (m, a, b) => process.env[a || b] || m);
const inside = (file, dir) => path.resolve(file).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
const scratchDirs = () => [path.join(CORVY, 'workspace'), os.tmpdir(), path.join(os.homedir(), 'Downloads')];

/** Texto de los scripts sueltos que ejecuta `command` (vacío si no hay). */
function scratchScripts(command, cwd = '', dirs = scratchDirs()) {
  if (!RUNS.test(command)) return '';
  const out = [];
  for (const m of String(command).matchAll(SCRIPT)) {
    const file = path.resolve(cwd || process.cwd(), expand(m[1] || m[2] || m[3]));
    // Las skills y el código de Corvy vienen revisados.
    if (!dirs.some((d) => inside(file, d)) || /[\\/]\.agents[\\/]/.test(file) || inside(file, path.join(CORVY, 'src'))) continue;
    try { if (fs.statSync(file).size <= MAX_BYTES) out.push(fs.readFileSync(file, 'utf8')); } catch {}
  }
  return out.join('\n');
}

module.exports = { scratchScripts };
