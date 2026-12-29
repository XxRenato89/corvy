/**
 * Corvy — «Deshaz lo último» y el botón Deshacer: devuelven todo lo que cambió un pedido, también lo que hizo por
 * PowerShell y los archivos nuevos. Las fotos las saca checkpoint.js; a qué pedido pertenece cada acción lo dice
 * request-log.js. Fuera de un pedido del chat (rutinas, ayudantes sueltos) no se respalda.
 *   backup(toolCall, order, cwd)  antes de cada acción (lo llama src/ai/guard.js)
 *   undoLast()                    deshace el pedido más reciente que cambió archivos y devuelve el texto para el chat
 *   matchIntent(text)             "deshaz lo último", "revierte eso"…
 * Autotest: node src/ai/undo.js test
 */
const checkpoint = require('./checkpoint');
const requests = require('./request-log');

function backup(toolCall, order, cwd) {
  const active = requests.findActive(order);
  if (active) checkpoint.beforeTool(active.id, toolCall, cwd);
  return active?.id || null;
}

async function undoLast() {
  const id = checkpoint.latest();
  if (!id) return 'No tengo cambios guardados para deshacer (guardo los de los últimos 7 días).';
  const title = requests.read(id)?.title;
  const r = await checkpoint.applyAsync(id, 'undo');
  if (r?.ok) requests.add(id, { type: 'undo', text: `Deshecho: ${r.done.length} archivo(s)` });
  return [title ? `Pedido: «${title.slice(0, 120)}».` : '', r?.message || 'No pude deshacer ese pedido.'].filter(Boolean).join('\n');
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!.]/g, '').trim();
const matchIntent = (text) => (/^(deshaz|deshacer|revierte|revertir|vuelve atras)( (lo ultimo|el ultimo (cambio|pedido)|todo el pedido|eso|los cambios))?$/.test(norm(text)) ? { type: 'undo' } : null);

module.exports = { backup, undoLast, matchIntent };

if (require.main === module && process.argv[2] === 'test') (async () => {
  const assert = require('assert');
  const fs = require('fs');
  const path = require('path');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-undo-')));
  requests._setDir(path.join(tmp, 'requests'));
  checkpoint._setTest(path.join(tmp, 'undo'), path.join(tmp, 'Proyectos'));
  const f = path.join(tmp, 'a.txt');
  fs.writeFileSync(f, 'v1');
  const edit = { name: 'edit_file', args: { TargetFile: f } };
  assert.strictEqual(backup(edit, 'pedido 1'), null, 'sin un pedido en curso no se respalda');
  requests.start({ id: 'j1', title: 'pedido 1' });
  assert.strictEqual(backup(edit, 'pedido 1'), 'j1');
  fs.writeFileSync(f, 'v2');
  backup(edit, 'pedido 1');
  fs.writeFileSync(f, 'v3');
  requests.finish('j1');
  assert.deepStrictEqual(checkpoint.after('j1').map((c) => c.status), ['edited']);
  const r = checkpoint.apply('j1');
  assert.ok(r.ok, r.message);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'v1', 'vuelve a como estaba antes del pedido, no al paso anterior');
  assert.ok(/No tengo cambios/.test(await undoLast()));
  assert.deepStrictEqual(matchIntent('¡Deshaz lo último!'), { type: 'undo' });
  assert.deepStrictEqual(matchIntent('deshaz el último pedido'), { type: 'undo' });
  assert.strictEqual(matchIntent('deshaz la maleta'), null);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK undo.js');
})();
