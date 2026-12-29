/**
 * Corvy — Recetas: atajos que se repiten SIN IA (0 tokens).
 * Cuando un pedido se resolvió solo con comandos seguros de Corvy (abrir una página, poner un video, ver correos
 * no leídos…), se guarda la lista de comandos. Si ese pedido pasa a ser atajo, el botón repite los comandos tal cual.
 *   record(q, commands)  guarda (o borra, si hubo algo que no es seguro repetir) la receta de un pedido
 *   get(q)               comandos guardados para ese pedido, o null
 *   run(commands)        los ejecuta en orden y devuelve su salida; falla si alguno falla
 * Autotest: node src/ai/recipes.js test
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

let FILE = path.join(__dirname, '..', '..', 'data', 'recipes.json');
const MAX = 200;

// Solo acciones que leen o abren cosas. Enviar, escribir, hacer clic, borrar o cualquier otro comando no se repite solo.
const SAFE = {
  'browser-ctl.js': new Set(['open', 'play', 'fullscreen', 'yt-videos', 'wa-unread', 'tabs', 'status', 'launch']),
  'actions.js': new Set(['gmail.unread', 'gpu.status', 'rgb.status'])
};

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** `node "...\browser-ctl.js" open https://…` -> true si el script y la acción están en la lista segura. */
function isSafe(cmd) {
  const m = String(cmd || '').trim().match(/^node(?:\.exe)?\s+"([^"]+)"\s+([\w.-]+)/i);
  if (!m) return false;
  const allowed = SAFE[path.basename(m[1]).toLowerCase()];
  // Un solo comando: nada de ; | && que encadene otra cosa.
  return !!allowed && allowed.has(m[2].toLowerCase()) && !/[;&|`]|\$\(/.test(cmd.replace(/"[^"]*"/g, ''));
}

const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };
const save = (all) => {
  const keys = Object.keys(all).sort((a, b) => String(all[b].at).localeCompare(String(all[a].at)));
  writeFileAtomic(FILE, JSON.stringify(Object.fromEntries(keys.slice(0, MAX).map((k) => [k, all[k]])), null, 2), 'utf8');
};

function record(q, commands = []) {
  const key = norm(q);
  if (!key) return false;
  const all = load();
  const ok = commands.length > 0 && commands.length <= 4 && commands.every(isSafe);
  if (ok) all[key] = { commands, at: new Date().toISOString() };
  else if (!all[key]) return false;
  else delete all[key];
  save(all);
  return ok;
}

const get = (q) => load()[norm(q)]?.commands || null;

function run(commands, { timeout = 90000 } = {}) {
  return commands.reduce((p, cmd) => p.then((outs) => new Promise((resolve, reject) => {
    if (!isSafe(cmd)) return reject(new Error('Comando no permitido en un atajo.'));
    execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n').pop())) : resolve([...outs, out.trim()])));
  })), Promise.resolve([])).then((outs) => outs.filter(Boolean).join('\n\n'));
}

module.exports = { isSafe, record, get, run, norm };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const os = require('os');
  FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-rec-')), 'r.json');
  const ctl = 'node "C:\\Corvy\\src\\browser\\browser-ctl.js"';
  assert.ok(isSafe(`${ctl} open https://youtube.com`));
  assert.ok(isSafe('node "C:\\Corvy\\src\\server\\actions.js" gmail.unread'));
  assert.ok(!isSafe(`${ctl} wa-send "Mamá" "hola"`), 'enviar nunca se repite solo');
  assert.ok(!isSafe(`${ctl} click Enviar`));
  assert.ok(!isSafe(`${ctl} open https://x.com; Remove-Item C:\\x`), 'no se encadenan comandos');
  assert.ok(isSafe(`${ctl} yt-videos 5 --query "lofi; chill"`), 'el ; dentro de comillas es texto');
  assert.ok(!isSafe('Get-ChildItem C:\\'));

  assert.strictEqual(record('Pon música lofi en YouTube', [`${ctl} open https://youtube.com/results?search_query=lofi`]), true);
  assert.deepStrictEqual(get('pon musica lofi en youtube'), [`${ctl} open https://youtube.com/results?search_query=lofi`]);
  assert.strictEqual(record('Pon música lofi en YouTube', [`${ctl} click Play`]), false);
  assert.strictEqual(get('pon musica lofi en youtube'), null, 'si la última vez hizo algo inseguro, la receta se olvida');
  assert.strictEqual(record('hola', []), false);
  console.log('OK recipes.js');
}
