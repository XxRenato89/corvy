/**
 * Corvy — «Deshaz lo último»: antes de que el modelo edite o sobrescriba un archivo (write_file / edit_file),
 * la guardia guarda una copia en data/undo/. «deshaz lo último» devuelve los archivos que tocó el último pedido
 * a como estaban antes de ese pedido.
 *   backup(toolCall, turn)  copia el archivo si existe (lo llama src/ai/guard.js)
 *   undoLast()              restaura el último pedido y devuelve el texto para el chat
 *   matchIntent(text)       "deshaz lo último", "revierte eso"…
 * shortcut: solo cubre archivos que el modelo edita con sus herramientas; lo que borra o cambia por PowerShell no
 * queda respaldado (los borrados masivos ya piden confirmación). Si hace falta, sumar Remove-Item aquí.
 * Autotest: node src/ai/undo.js test
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let DIR = path.join(__dirname, '..', '..', 'data', 'undo');
const LOG = () => path.join(DIR, 'log.jsonl');
const MAX_BYTES = 20 * 1024 * 1024;
const KEEP_DAYS = 7;
const FILE_TOOLS = /write|edit|replace/i;
const SKIP = /[\\/](node_modules|\.git|dist|build)[\\/]/i;

const readLog = () => { try { return fs.readFileSync(LOG(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

function backup(toolCall, turn) {
  if (!FILE_TOOLS.test(toolCall?.name || '')) return null;
  const file = Object.entries(toolCall.args || {}).find(([k, v]) => typeof v === 'string' && /file|path/i.test(k) && !/content/i.test(k))?.[1];
  if (!file || SKIP.test(file)) return null;
  let st;
  try { st = fs.statSync(file); } catch { return null; } // archivo nuevo: no hay nada que respaldar
  if (!st.isFile() || st.size > MAX_BYTES) return null;
  const turnKey = crypto.createHash('sha1').update(String(turn || '')).digest('hex').slice(0, 12);
  const full = path.resolve(file);
  // Dentro de un mismo pedido basta la primera copia: es el estado de antes del pedido.
  if (readLog().some((e) => e.turn === turnKey && e.src === full)) return null;
  fs.mkdirSync(DIR, { recursive: true });
  const copy = path.join(DIR, `${Date.now()}-${path.basename(full)}`);
  fs.copyFileSync(full, copy);
  fs.appendFileSync(LOG(), JSON.stringify({ at: new Date().toISOString(), turn: turnKey, src: full, copy }) + '\n');
  prune();
  return copy;
}

function prune(now = Date.now()) {
  const keep = [];
  for (const e of readLog()) {
    if (now - Date.parse(e.at) < KEEP_DAYS * 864e5) keep.push(e);
    else try { fs.unlinkSync(e.copy); } catch {}
  }
  fs.writeFileSync(LOG(), keep.map((e) => JSON.stringify(e)).join('\n') + (keep.length ? '\n' : ''));
}

function undoLast() {
  const log = readLog();
  if (!log.length) return 'No tengo cambios guardados para deshacer (guardo los de los últimos 7 días).';
  const turn = log[log.length - 1].turn;
  const batch = log.filter((e) => e.turn === turn);
  const done = [];
  const failed = [];
  for (const e of batch) {
    try { fs.copyFileSync(e.copy, e.src); done.push(path.basename(e.src)); } catch (err) { failed.push(`${path.basename(e.src)} (${err.code || err.message})`); }
  }
  // Ya restaurado: sale del registro para que el próximo «deshaz» vaya al pedido anterior.
  const rest = log.filter((e) => e.turn !== turn);
  fs.writeFileSync(LOG(), rest.map((e) => JSON.stringify(e)).join('\n') + (rest.length ? '\n' : ''));
  for (const e of batch) try { fs.unlinkSync(e.copy); } catch {}
  const lines = [`Listo, dejé ${done.length} archivo(s) como estaban antes del último pedido: ${done.join(', ')}.`];
  if (failed.length) lines.push(`No pude restaurar: ${failed.join(', ')}.`);
  lines.push('Los archivos nuevos que creó ese pedido siguen ahí.');
  return lines.join('\n');
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.]/g, '').trim();
const matchIntent = (text) => (/^(deshaz|deshacer|revierte|revertir|vuelve atras)( (lo ultimo|el ultimo cambio|eso|los cambios))?$/.test(norm(text)) ? { type: 'undo' } : null);

module.exports = { backup, undoLast, matchIntent };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-undo-'));
  DIR = path.join(tmp, 'undo');
  const f = path.join(tmp, 'a.txt');
  fs.writeFileSync(f, 'v1');
  assert.ok(backup({ name: 'edit_file', args: { TargetFile: f } }, 'pedido 1'));
  fs.writeFileSync(f, 'v2');
  assert.strictEqual(backup({ name: 'edit_file', args: { TargetFile: f } }, 'pedido 1'), null, 'una copia por pedido');
  fs.writeFileSync(f, 'v3');
  assert.strictEqual(backup({ name: 'read_file', args: { AbsolutePath: f } }, 'pedido 1'), null, 'leer no respalda');
  assert.strictEqual(backup({ name: 'write_file', args: { TargetFile: path.join(tmp, 'nuevo.txt') } }, 'pedido 1'), null);
  assert.ok(/1 archivo/.test(undoLast()));
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'v1', 'vuelve a como estaba antes del pedido');
  assert.ok(/No tengo cambios/.test(undoLast()));
  assert.deepStrictEqual(matchIntent('¡Deshaz lo último!'), { type: 'undo' });
  assert.strictEqual(matchIntent('deshaz la maleta'), null);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK undo.js');
}
