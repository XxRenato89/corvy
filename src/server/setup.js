/**
 * Corvy — Asistente de primera vez. Detecta lo que ya hay en este PC para dejar todo conectado sin editar
 * archivos: agy (Antigravity) con su sesión y modelos, opencode, Ollama, Claude Code y la extensión del navegador.
 *   status(deps)          -> { agy, opencode, ollama, claude, extension, ready }
 *   act(action, deps)     -> abre el inicio de sesión de agy, instala opencode, abre descargas o la carpeta de la extensión
 * Autotest: node src/server/setup.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HOME = os.homedir();
const ROOT = path.join(__dirname, '..', '..');
const CLAUDE_CMD = path.join(HOME, 'AppData', 'Roaming', 'npm', 'claude.cmd');
const LINKS = {
  agy: 'https://antigravity.google/download',
  ollama: 'https://ollama.com/download/windows'
};

// Abre algo en el escritorio del usuario (URL, carpeta o ventana nueva), sin esperar a que se cierre.
function openOnDesktop(args) {
  spawn('cmd.exe', ['/c', 'start', '""', ...args], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

async function ollamaList() {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) });
    return { running: true, models: ((await r.json()).models || []).map((m) => m.name) };
  } catch {
    return { running: false, models: [] };
  }
}

function opencodeInstalled(opencode) {
  const bin = opencode.binary();
  return bin !== 'opencode' || process.env.PATH.split(path.delimiter).some((d) => fs.existsSync(path.join(d, 'opencode.cmd')) || fs.existsSync(path.join(d, 'opencode.exe')));
}

/** Resumen de motores para el asistente. `ready` = hay al menos un motor que puede responder. */
async function status({ agy, opencode, browserBridge }) {
  const agyInstalled = fs.existsSync(agy.AGY_BIN);
  const ocInstalled = opencodeInstalled(opencode);
  const [catalog, oc, ollama] = await Promise.all([
    agyInstalled ? withTimeout(agy.refreshModels(), 50000, agy.loadCatalog()) : null,
    ocInstalled ? withTimeout(opencode.listModels(), 25000, { list: [] }) : { list: [] },
    ollamaList()
  ]);
  const agyModels = catalog ? Object.values(catalog.models || {}).filter((m) => m.available).map((m) => m.label) : [];
  const out = {
    // agy sin modelos listados = instalado pero sin sesión iniciada con la cuenta de Google.
    agy: { installed: agyInstalled, ready: agyModels.length > 0, models: agyModels.length, sample: agyModels.slice(0, 4) },
    opencode: { installed: ocInstalled, ready: oc.list.length > 0, models: oc.list.length },
    ollama: { installed: ollama.running, ready: ollama.models.length > 0, models: ollama.models.length, sample: ollama.models.slice(0, 4) },
    claude: { installed: fs.existsSync(CLAUDE_CMD) },
    extension: { connected: !!browserBridge?.status?.().connected, folder: path.join(ROOT, 'extension') }
  };
  out.ready = out.agy.ready || out.opencode.ready || out.ollama.ready;
  return out;
}

function installOpencode() {
  return new Promise((resolve) => {
    const child = spawn('cmd.exe', ['/c', 'npm', 'install', '-g', 'opencode-ai'], { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    const timer = setTimeout(() => { child.kill(); resolve({ ok: false, message: 'La instalación de opencode tardó demasiado. Prueba en una terminal: npm install -g opencode-ai' }); }, 4 * 60 * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0
        ? { ok: true, message: 'opencode instalado. Ya puedes usar sus modelos gratuitos.' }
        : { ok: false, message: `No se pudo instalar opencode (código ${code}). ${err.trim().split('\n').pop() || ''}`.trim() });
    });
  });
}

async function act(action, { agy }) {
  if (action === 'agy-login') {
    if (!fs.existsSync(agy.AGY_BIN)) {
      // Intenta instalar Antigravity automáticamente con winget antes de abrir la web de descarga.
      const installed = await new Promise((resolve) => {
        const child = spawn('winget', ['install', '--id', 'Google.Antigravity', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { windowsHide: true });
        const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(false); }, 6 * 60 * 1000);
        child.on('error', () => { clearTimeout(timer); resolve(false); });
        child.on('close', () => { clearTimeout(timer); resolve(fs.existsSync(agy.AGY_BIN)); });
      });
      if (!installed) {
        openOnDesktop([LINKS.agy]);
        return { ok: true, message: 'No pude instalarlo automático por winget; abrí la descarga oficial de Antigravity.' };
      }
    }
    // Ventana visible con agy: la primera vez pide entrar con la cuenta de Google en el navegador.
    openOnDesktop(['powershell', '-NoExit', '-Command', `& '${agy.AGY_BIN}' models`]);
    return { ok: true, message: 'Abrí una ventana con agy. Si pide iniciar sesión, entra con tu cuenta de Google y vuelve aquí.' };
  }
  if (action === 'opencode-install') return installOpencode();
  if (action === 'ollama-install') { openOnDesktop([LINKS.ollama]); return { ok: true, message: 'Abrí la descarga de Ollama. Instálalo, baja un modelo (ollama pull qwen3:8b) y vuelve aquí.' }; }
  if (action === 'extension-folder') { openOnDesktop([path.join(ROOT, 'extension')]); return { ok: true, message: 'Abrí la carpeta de la extensión.' }; }
  return { ok: false, message: `Acción desconocida: ${action}` };
}

module.exports = { status, act, LINKS };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  (async () => {
    const fakeAgy = (installed, models) => ({
      AGY_BIN: installed ? __filename : path.join(ROOT, 'no-existe.exe'),
      refreshModels: async () => ({ models }),
      loadCatalog: () => ({ models: {} })
    });
    const fakeOc = { binary: () => __filename, listModels: async () => ({ list: [] }) };
    const s1 = await status({ agy: fakeAgy(true, { a: { label: 'Gemini', available: true }, b: { label: 'Viejo', available: false } }), opencode: fakeOc });
    assert.deepStrictEqual([s1.agy.installed, s1.agy.ready, s1.agy.models], [true, true, 1]);
    assert.strictEqual(s1.ready, true);
    const s2 = await status({ agy: fakeAgy(true, {}), opencode: fakeOc });
    assert.deepStrictEqual([s2.agy.installed, s2.agy.ready], [true, false], 'instalado sin sesión');
    const s3 = await status({ agy: fakeAgy(false, {}), opencode: fakeOc });
    assert.strictEqual(s3.agy.installed, false);
    assert.strictEqual(s3.extension.connected, false);
    assert.strictEqual((await act('otra', { agy: fakeAgy(false, {}) })).ok, false);
    console.log('OK setup.js');
  })();
}
