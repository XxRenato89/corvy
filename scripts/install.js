#!/usr/bin/env node
/**
 * Corvy — Instalación completa en un comando: npm run instalar
 * Deja todo listo automáticamente:
 *   1. Dependencias + build del panel corvyOS
 *   2. Antigravity (agy) vía winget (o abre descarga oficial) + inicio de sesión si falta
 *   3. opencode-ai (modelos gratuitos de respaldo)
 *   4. Tailscale vía winget + enlace de inicio de sesión automático para acceso remoto
 *   5. MarkItDown para documentos (si hay Python)
 *   6. Arranque con Windows + abre Corvy en la bandeja y el panel en el navegador
 *
 * Flags opcionales:
 *   --sin-inicio      no lo agrega al inicio de Windows
 *   --no-abrir        no lo deja corriendo ni abre el navegador al terminar
 *   --sin-agy         omite instalación automática de Antigravity (agy)
 *   --sin-tailscale   omite instalación automática de Tailscale
 */
const fs = require('fs');
const path = require('path');
const { execSync, execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = new Set(process.argv.slice(2));
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
const step = (t) => console.log(`\n» ${t}`);

function openOnDesktop(target) {
  spawn('cmd.exe', ['/c', 'start', '""', target], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function fail(msg) {
  console.error(`\nNo se pudo instalar: ${msg}`);
  process.exit(1);
}

if (process.platform !== 'win32') fail('Corvy funciona solo en Windows (usa PowerShell, la bandeja y APIs de Windows).');
const major = Number(process.versions.node.split('.')[0]);
const need = Number((require('../package.json').engines?.node || '>=22').replace(/\D/g, '')) || 22;
if (major < need) fail(`necesitas Node ${need} o más nuevo (tienes ${process.versions.node}). Descárgalo en https://nodejs.org`);

function hasWinget() {
  try { execFileSync('winget', ['--version'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; }
}

async function ensureAgy() {
  if (args.has('--sin-agy')) return;
  const agy = require('../src/ai/agy');
  step('Verificando Antigravity (agy)');
  if (!fs.existsSync(agy.AGY_BIN)) {
    if (hasWinget()) {
      console.log('  Instalando Antigravity (agy) con winget…');
      try {
        execFileSync('winget', ['install', '--id', 'Google.Antigravity', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { stdio: 'inherit', timeout: 10 * 60 * 1000 });
      } catch {
        console.log('  No se pudo instalar por winget; abriendo la descarga oficial…');
      }
    }
    if (!fs.existsSync(agy.AGY_BIN)) {
      console.log('  Abre https://antigravity.google/download para terminar de instalar Antigravity.');
      if (!args.has('--no-abrir')) openOnDesktop('https://antigravity.google/download');
      return;
    }
  }
  console.log('  agy encontrado. Comprobando sesión y modelos…');
  try {
    const cat = await agy.refreshModels();
    const avail = Object.values(cat?.models || {}).filter((m) => m.available).length;
    if (avail > 0) {
      console.log(`  agy listo (${avail} modelos disponibles).`);
    } else if (!args.has('--no-abrir')) {
      console.log('  agy aún no tiene sesión iniciada. Abriendo inicio de sesión con Google…');
      spawn('cmd.exe', ['/c', 'start', '""', 'powershell', '-NoExit', '-Command', `& '${agy.AGY_BIN}' models`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  } catch {
    console.log('  No se pudo consultar modelos de agy ahora; el asistente del panel te guiará.');
  }
}

function ensureOpencode() {
  step('Verificando opencode (modelos gratuitos de respaldo)');
  const oc = require('../src/ai/opencode');
  const bin = oc.binary();
  const installed = bin !== 'opencode' || (process.env.PATH || '').split(path.delimiter).some((d) => fs.existsSync(path.join(d, 'opencode.cmd')) || fs.existsSync(path.join(d, 'opencode.exe')));
  if (installed) {
    console.log('  opencode ya está instalado.');
    return;
  }
  try {
    console.log('  Instalando opencode-ai globalmente…');
    run('npm install -g opencode-ai');
    console.log('  opencode instalado.');
  } catch {
    console.log('  No se pudo instalar opencode ahora (opcional; puedes instalarlo luego desde el panel).');
  }
}

async function ensureTailscale() {
  if (args.has('--sin-tailscale')) return;
  const tailscale = require('../src/pc/tailscale');
  step('Verificando Tailscale (conexión remota segura con tu celular)');
  let st = await tailscale.status();
  if (!st.installed) {
    console.log('  Instalando Tailscale con winget…');
    const r = await tailscale.install();
    console.log(`  ${r.message}`);
    st = await tailscale.status();
  }
  if (st.installed && st.state !== 'Running') {
    console.log('  Iniciando sesión de Tailscale…');
    const lg = await tailscale.login();
    if (lg.authUrl) {
      console.log(`  Abre este enlace para conectar Tailscale: ${lg.authUrl}`);
      if (!args.has('--no-abrir')) openOnDesktop(lg.authUrl);
    } else if (lg.message) {
      console.log(`  ${lg.message}`);
    }
  } else if (st.state === 'Running') {
    console.log(`  Tailscale conectado (${st.ip || st.name || 'activo'}).`);
  }
}

(async () => {
  try {
    step('Instalando dependencias');
    run('npm install');
    run('npm install --prefix web');
    step('Armando el panel corvyOS');
    run('npm run web:build');

    await ensureAgy();
    ensureOpencode();
    await ensureTailscale();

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
      step('Abriendo Corvy (ícono en la bandeja y panel web)');
      spawn('wscript.exe', [path.join(ROOT, 'tray', 'corvy-tray.vbs')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      setTimeout(() => openOnDesktop('http://127.0.0.1:4322'), 2500);
    }
  } catch (e) {
    fail(e.message.split('\n')[0]);
  }

  const ext = path.join(ROOT, 'extension');
  console.log(`
Listo. Corvy quedó instalado y arrancando:
  1. Panel web: http://127.0.0.1:4322 (si agy o Tailscale abrieron inicio de sesión, complétalo en el navegador).
  2. Extensión del navegador (opcional): en chrome://extensions (o brave://, edge://) activa "Modo de desarrollador",
     pulsa "Cargar descomprimida" y elige la carpeta:
     ${ext}
  3. En "Sobre ti" puedes apagar las funciones que no uses para gastar menos tokens.
${fs.existsSync(path.join(ROOT, 'data', 'config.json')) ? '' : '\nTu configuración se crea sola en data/config.json la primera vez que arranca Corvy.\n'}`);
})();
