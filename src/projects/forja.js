/**
 * Corvy — Forge Studio (antes Forja Studio): arranca o cierra el visor de diseños de la skill forja (workspace/.agents/skills/forja).
 *   node src/projects/forja.js start ["<carpeta .designs>"] [--tunnel]   imprime LOCAL_URL y TAILSCALE_URL
 *   node src/projects/forja.js stop
 * En el chat: "abre forja" / "cierra forja" (0 tokens, ver matchIntent).
 * Autotest: node src/projects/forja.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const STUDIO = path.join(__dirname, '..', '..', 'workspace', '.agents', 'skills', 'forja', 'scripts', 'studio-server.cjs');
const DEFAULT_DIR = path.join(__dirname, '..', '..', '.designs');
const PORT = 4321;

// Tailscale usa 100.64.0.0/10: así el teléfono llega por el mismo camino que la app de Corvy.
function tailscaleIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal) continue;
      const [a, b] = n.address.split('.').map(Number);
      if (a === 100 && b >= 64 && b <= 127) return n.address;
    }
  }
  return null;
}

function links() {
  const ts = tailscaleIp();
  return { local: `http://127.0.0.1:${PORT}`, tailscale: ts ? `http://${ts}:${PORT}` : null };
}

async function isUp() {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1500) }); return r.status < 500; } catch { return false; }
}

async function start(dir = DEFAULT_DIR, { tunnel = false } = {}) {
  if (!(await isUp())) {
    fs.mkdirSync(dir, { recursive: true });
    const args = [STUDIO, '--dir', dir, '--port', String(PORT)];
    if (tunnel) args.push('--tunnel');
    if (process.platform === 'win32') {
      // Escapa del Job Object de subprocesos para no morir al cerrar la terminal invocadora
      const cmdLine = [process.execPath, ...args].map((a) => `"${String(a).replace(/"/g, '\\"')}"`).join(' ');
      // ShowWindow = 0: node arranca sin ventana de consola (antes quedaba visible en la barra de tareas).
      const ps = `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmdLine.replace(/'/g, "''")}'; ProcessStartupInformation = $si } | Out-Null`;
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { stdio: 'ignore', windowsHide: true });
    } else {
      spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    for (let i = 0; i < 16 && !(await isUp()); i++) await new Promise((r) => setTimeout(r, 500));
    if (!(await isUp())) throw new Error('Forge Studio no respondió en 8 s.');
  }
  return links();
}

// El Studio deja su pid en <carpeta>/studio-state.json; se busca en la carpeta por defecto.
function stop(dir = DEFAULT_DIR) {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'studio-state.json'), 'utf8'));
    if (st.pid) { process.kill(st.pid); return true; }
  } catch {}
  return false;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
function matchIntent(text) {
  if (!fs.existsSync(STUDIO)) return null; // Forja es una skill local opcional: sin ella, "abre forja" va al modelo
  const t = norm(text).replace(/[.!?¡¿]/g, '');
  if (/^(abre|abrir|inicia|iniciar|levanta|prende|enciende)( el)? (forja|forge)( studio)?$|^(forja|forge) studio$/.test(t)) return { type: 'start' };
  if (/^(cierra|cerrar|apaga|deten|detener|para)( el)? (forja|forge)( studio)?$/.test(t)) return { type: 'stop' };
  return null;
}

function describe(l) {
  return [
    'Forge Studio está abierto.',
    `PC: ${l.local}`,
    l.tailscale ? `Teléfono (Tailscale): ${l.tailscale}` : 'Tailscale no está activo en el PC, solo lo puedes abrir aquí.'
  ].join('\n');
}

module.exports = { start, stop, links, matchIntent, describe, isUp, DEFAULT_DIR };

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'test') {
    const assert = require('assert');
    if (fs.existsSync(STUDIO)) {
      assert.deepStrictEqual(matchIntent('Abre Forja'), { type: 'start' });
      assert.deepStrictEqual(matchIntent('cierra forja studio.'), { type: 'stop' });
      assert.strictEqual(matchIntent('abre forja y diseña una landing'), null);
      assert.deepStrictEqual(matchIntent('Abre Forge Studio'), { type: 'start' }, 'nombre nuevo');
    } else {
      assert.strictEqual(matchIntent('Abre Forja'), null, 'sin la skill forja no se intercepta el pedido');
    }
    console.log('OK forja.js');
  } else if (cmd === 'stop') {
    console.log(stop() ? 'Forge Studio cerrado.' : 'Forge Studio no estaba corriendo.');
  } else {
    const dir = rest.find((a) => !a.startsWith('--')) || DEFAULT_DIR;
    start(path.resolve(dir), { tunnel: rest.includes('--tunnel') })
      .then((l) => { console.log(`LOCAL_URL=${l.local}`); console.log(`TAILSCALE_URL=${l.tailscale || '(Tailscale apagado)'}`); })
      .catch((e) => { console.error(e.message); process.exit(1); });
  }
}
