#!/usr/bin/env node
/**
 * Corvy — Instalación en un comando: npm run instalar
 * Revisa Node y Windows, instala dependencias, arma el panel, deja Corvy arrancando con Windows y lo abre.
 *   --sin-inicio   no lo agrega al inicio de Windows
 *   --no-abrir     no lo deja corriendo al terminar
 * Lo demás (motor de IA, nombre, funciones) lo pregunta el asistente de primera vez en el panel.
 */
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = new Set(process.argv.slice(2));
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
const step = (t) => console.log(`\n» ${t}`);

function fail(msg) {
  console.error(`\nNo se pudo instalar: ${msg}`);
  process.exit(1);
}

if (process.platform !== 'win32') fail('Corvy funciona solo en Windows (usa PowerShell, la bandeja y APIs de Windows).');
const major = Number(process.versions.node.split('.')[0]);
const need = Number((require('../package.json').engines?.node || '>=22').replace(/\D/g, '')) || 22;
if (major < need) fail(`necesitas Node ${need} o más nuevo (tienes ${process.versions.node}). Descárgalo en https://nodejs.org`);

try {
  step('Instalando dependencias');
  run('npm install');
  run('npm install --prefix web');
  step('Armando el panel corvyOS');
  run('npm run web:build');
  // Leer y crear documentos (PDF, Word, Excel, PowerPoint) sin gastar tokens. Opcional: necesita Python.
  const venv = path.join(ROOT, 'tools', 'markitdown-venv');
  if (!fs.existsSync(path.join(venv, 'Scripts', 'python.exe'))) {
    let python = '';
    try { execSync('python --version', { stdio: 'ignore', windowsHide: true }); python = 'python'; } catch {}
    if (python) {
      step('Instalando MarkItDown para documentos (opcional)');
      try {
        run(`${python} -m venv "${venv}"`);
        run(`"${path.join(venv, 'Scripts', 'python.exe')}" -m pip install --disable-pip-version-check -q "markitdown[all]==0.1.9" python-docx openpyxl python-pptx`);
      } catch { console.log('  No se pudo; Corvy funciona igual, pero leerá documentos con el modelo (más tokens).'); }
    } else {
      console.log('\n  Sin Python: omito MarkItDown. Si instalas Python 3.10+ y repites "npm run instalar", Corvy leerá documentos gastando menos tokens.');
    }
  }
  if (!args.has('--sin-inicio')) {
    step('Agregando Corvy al inicio de Windows (quítalo con: npm run autostart -- -Off)');
    run('npm run autostart');
  }
  if (!args.has('--no-abrir')) {
    step('Abriendo Corvy (ícono en la bandeja, junto al reloj)');
    spawn('wscript.exe', [path.join(ROOT, 'tray', 'corvy-tray.vbs')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
} catch (e) {
  fail(e.message.split('\n')[0]);
}

const ext = path.join(ROOT, 'extension');
console.log(`
Listo. Próximos pasos:
  1. Abre http://127.0.0.1:4322 (o clic en el ícono de la bandeja): el asistente te guía para conectar un motor de IA.
  2. Extensión del navegador (opcional): en chrome://extensions (o edge://, brave://) activa "Modo de desarrollador",
     pulsa "Cargar descomprimida" y elige la carpeta:
     ${ext}
  3. En "Sobre ti" apaga las funciones que no uses (Gmail, Calendar, WhatsApp): Corvy gasta menos tokens.
${fs.existsSync(path.join(ROOT, 'data', 'config.json')) ? '' : '\nTu configuración se crea sola en data/config.json la primera vez que arranca Corvy.\n'}`);
