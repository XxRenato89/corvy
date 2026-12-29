/**
 * Corvy — Revisión propia: mira qué hizo el modelo en el turno (0 tokens) y, si cambió algo sin comprobarlo,
 * pide UNA vuelta de revisión antes de entregar. Si ya lo comprobó, no agrega nada y la respuesta sale de inmediato.
 *   - Página (.html): exige haberla capturado y abierto las imágenes después del último cambio.
 *   - Pieza 3D o presentación nueva: siempre se revisa una vez, aunque ya la haya mirado (mirar no basta: hay que pensar cómo se usa).
 *   - Código e interfaz de app: exige una prueba, compilación o captura después del último cambio.
 * Autotest: node src/ai/self-review.js selftest
 */
const path = require('path');

const BROWSER_CTL = path.join(__dirname, '..', 'browser', 'browser-ctl.js');

const BLENDER = path.join(__dirname, '..', 'creative', 'blender.js');
const OFFICE = path.join(__dirname, '..', 'documents', 'office.js');

const EDIT_TOOLS = new Set(['write_file', 'edit_file']);
const PAGE_RE = /\.html?$/i;
const CODE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|s?css|py|cs|java|kt|go|rs|php|sql|ps1)$/i;
const IMAGE_RE = /\.(?:png|jpe?g|webp)$/i;
// Notas, skills y scripts temporales no son el trabajo que se entrega.
const IGNORE_RE = /[\\/](?:\.agents|\.historial|node_modules|scratch|tmp|temp)[\\/]/i;
const LOOK_RE = /browser-ctl\.js["']?\s+(?:vista|screenshot)\b|qa-web\.js|\bscreencap\b|emu\.js["']?\s+\S*(?:shot|captura)/i;
const CHECK_RE = /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|build|lint|check|typecheck|type-check)\b|\bnode\s+--(?:check|test)\b|\b(?:tsc|eslint|vitest|jest|pytest|py_compile|selftest|sloplint)\b|\bdotnet\s+(?:build|test)\b|\bgradlew\b/i;

// Lo que solo se puede juzgar mirándolo. Convertir de formato o mostrar no crea nada nuevo.
// La ruta puede ir en una variable ($office = "…office.js"; node $office create-pptx …).
const MODEL_CMD_RE = /blender\.js[\s\S]*?\srun\s+["'$\w]/i;
const DECK_CMD_RE = /office\.js[\s\S]*?\s(?:create-pptx|redesign|append-slides)\s/i;

/** Archivo que produjo un comando: --out "ruta", --out $variable (definida en el mismo comando) o la última ruta de ese tipo. */
function outputFile(cmd, extRe) {
  const out = /--out\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(cmd);
  let file = out ? out[1] || out[2] || out[3] : '';
  const variable = /^\$(\w+)$/.exec(file);
  if (variable) file = new RegExp(`\\$${variable[1]}\\s*=\\s*["']([^"']+)["']`, 'i').exec(cmd)?.[1] || '';
  return extRe.test(file) ? file : (cmd.match(/[^"'\s;]+\.\w+/g) || []).filter((f) => extRe.test(f)).pop() || '';
}

/** Anota en orden lo que hizo el modelo. tool() recibe cada herramienta terminada. */
function createTracker() {
  const log = [];
  return {
    log,
    tool(name, file = '', cmd = '') {
      const f = String(file || '').replace(/^"+|"+$/g, '');
      if (EDIT_TOOLS.has(name) && f && !IGNORE_RE.test(f)) {
        if (PAGE_RE.test(f)) log.push({ type: 'page', file: f });
        else if (CODE_RE.test(f)) log.push({ type: 'code', file: f });
      } else if (name === 'read_file' && IMAGE_RE.test(f)) log.push({ type: 'image', file: f });
      if (cmd && MODEL_CMD_RE.test(cmd)) log.push({ type: 'model', file: outputFile(cmd, /\.blend$/i) });
      if (cmd && DECK_CMD_RE.test(cmd)) log.push({ type: 'deck', file: outputFile(cmd, /\.(?:pptx|odp)$/i) });
      if (/search|fetch|browse/i.test(name)) log.push({ type: 'web' });
      if (cmd && LOOK_RE.test(cmd)) log.push({ type: 'look' });
      if (cmd && CHECK_RE.test(cmd)) log.push({ type: 'check' });
    }
  };
}

const uniq = (list) => [...new Set(list)];

/** Qué quedó sin comprobar: { look, check, model, deck } con listas de archivos, o null si no falta nada. */
function missing(tracker, reply = '') {
  const text = String(reply || '').trim();
  if (!text || /\[PREGUNTA\+?\]/.test(text) || /^(?:Error\b|No pude\b)/i.test(text)) return null;
  const { log } = tracker;
  const lastOf = (type) => log.map((e) => e.type).lastIndexOf(type);
  const filesOf = (type) => uniq(log.filter((e) => e.type === type).map((e) => e.file));
  const page = lastOf('page');
  const code = lastOf('code');
  const seen = lastOf('look') > page && lastOf('image') > lastOf('look');
  const look = page >= 0 && !seen ? filesOf('page') : [];
  const check = code >= 0 && Math.max(lastOf('check'), lastOf('look'), lastOf('model'), lastOf('deck')) < code ? filesOf('code') : [];
  const model = filesOf('model');
  const deck = filesOf('deck');
  return look.length || check.length || model.length || deck.length ? { look, check, model, deck } : null;
}

/** ¿La revisión de una pieza 3D o presentación abrió de verdad alguna imagen? from = pasos anotados antes de revisar. */
const lookedAgain = (tracker, gap, from) => !(gap.model?.length || gap.deck?.length) || tracker.log.slice(from).some((e) => e.type === 'image');

const LOOK_AGAIN = 'Todavía no abriste ninguna imagen en esta revisión, así que no puedes decir que está comprobado. Genera las vistas con el comando indicado y ábrelas ahora, antes de responder.\n\n';

/** Encargo de la vuelta de revisión. Lleva todo el contexto: puede atenderlo una sesión nueva, con ojos frescos. */
function reviewPrompt({ request, reply, gap }) {
  const { look = [], check = [], model = [], deck = [] } = gap;
  const files = uniq([...look, ...model, ...deck, ...check]).filter(Boolean).slice(0, 12);
  const steps = [
    'Compara el pedido con el resultado, punto por punto. Lo que falte, hazlo.',
    look.length ? `Mírala con node "${BROWSER_CTL}" vista "${look[look.length - 1]}" (acepta el archivo, no levantes un servidor) y abre TODAS las imágenes en un solo turno. Recorre cada sección: huecos, cosas cortadas o encimadas, fotos que no muestran lo que dice el texto, botones que no llevan a donde prometen, datos sin respaldo.` : '',
    model.length ? `Pieza 3D: corre node "${BLENDER}" preview "${model[model.length - 1] || '<archivo .blend>'}" y abre TODAS las vistas, siempre la de lado. Primero describe solo lo que se ve: qué es cada parte, hacia dónde se inclina y dónde queda respecto a las demás. Después imagina el uso real paso a paso: dónde se pone el objeto o la mano, hacia dónde empuja el peso, qué lo frena, si cabe con sus medidas reales y si se para solo. Si algo está al revés, choca, flota o no cumple su función, corrige el script y vuelve a mirarla. Medidas correctas y malla cerrada no prueban que sirva.` : '',
    deck.length ? `Presentación: corre node "${OFFICE}" verify "${deck[deck.length - 1] || '<archivo .pptx>'}" --render y abre TODAS las láminas en un solo turno. En cada una: título completo, nada tapado, cortado ni encimado, cifras en una sola línea, todo lo que ibas a contar está de verdad en la lámina, y cada cifra con fuente y año. Corrige todo lo que verify marque en "issues" como high, sobre todo enlaces que no existen.` : '',
    check.length ? 'Corre la comprobación más corta que cubra esos archivos (sintaxis, tipos o la prueba del área), no la batería completa.' : ''
  ].filter(Boolean);
  return [
    '[Revisión propia antes de entregar. El usuario todavía no ve tu respuesta.]',
    `Pedido: «${String(request).slice(0, 1500)}»`,
    `Lo que ibas a responder: «${String(reply).slice(0, 1500)}»`,
    `Archivos que cambiaste:\n${files.map((f) => `• ${f}`).join('\n')}`,
    'Revísalo como si lo hubiera hecho otra persona y quisieras encontrarle fallas:',
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    'Corrige lo que encuentres y compruébalo una vez. Una sola ronda, sin rehacer lo que está bien, sin ampliar el pedido y sin commit, push ni envíos que el pedido no incluya.',
    'Responde con el mensaje final completo para el usuario (reemplaza al anterior), agregando en una línea qué corregiste o qué no pudiste comprobar. Di que algo está verificado solo si lo comprobaste. No menciones esta nota.'
  ].filter(Boolean).join('\n');
}

module.exports = { createTracker, missing, reviewPrompt, lookedAgain, LOOK_AGAIN };

if (require.main === module) {
  const assert = require('assert');
  const run = (steps, reply = 'Listo.') => {
    const t = createTracker();
    for (const s of steps) t.tool(...s);
    return missing(t, reply);
  };
  const page = path.join('C:', 'p', 'v1.html');
  const vista = ['run_command', '', 'node "C:\\Corvy\\src\\browser\\browser-ctl.js" vista "http://127.0.0.1:4321/raw/x/v1.html"'];
  const png = ['read_file', '"C:\\Capturas\\vista-390-1.png"'];
  assert.strictEqual(run([]), null, 'una charla no agrega revisión');
  assert.strictEqual(run([['read_file', 'C:\\p\\a.js'], ['run_command', '', 'git status']]), null);
  assert.deepStrictEqual(run([['write_file', page]]).look, [page]);
  assert.ok(run([['write_file', page], vista]), 'capturar sin abrir las imágenes no es mirar');
  assert.strictEqual(run([['write_file', page], vista, png]), null);
  assert.ok(run([['write_file', page], vista, png, ['edit_file', page]]), 'un cambio después de mirar se vuelve a mirar');
  assert.deepStrictEqual(run([['edit_file', 'C:\\p\\a.tsx']]).check, ['C:\\p\\a.tsx']);
  assert.strictEqual(run([['edit_file', 'C:\\p\\a.tsx'], ['run_command', '', 'npx tsc --noEmit']]), null);
  assert.ok(run([['run_command', '', 'npm test'], ['edit_file', 'C:\\p\\a.js']]), 'la prueba anterior al cambio no cuenta');
  assert.strictEqual(run([['edit_file', 'C:\\p\\README.md'], ['write_file', 'C:\\w\\.agents\\skills\\x\\a.js']]), null);
  assert.strictEqual(run([['write_file', page]], '[PREGUNTA] ¿Cuál? | A | B'), null, 'si pregunta, espera la respuesta');
  assert.strictEqual(run([['write_file', page]], 'No pude completar eso: x'), null);
  const p = reviewPrompt({ request: 'haz X', reply: 'Listo', gap: { look: [page], check: ['C:\\p\\a.js'] } });
  assert.ok(/haz X/.test(p) && /TODAS las imágenes/.test(p) && /\n3\. Corre/.test(p));
  const blend = ['run_command', '', 'node "C:\\Corvy\\src\\creative\\blender.js" run "C:\\p\\s.py" --out "C:\\p\\s.blend" --export stl'];
  const piece = run([['write_file', 'C:\\p\\s.py'], blend, png]);
  assert.deepStrictEqual([piece.model, piece.check], [['C:\\p\\s.blend'], []], 'la pieza se revisa aunque ya la haya mirado');
  const deck = run([['run_command', '', '$out = "C:\\p\\sol ar.pptx"; node "C:\\Corvy\\src\\documents\\office.js" create-pptx --spec $spec --out $out']]);
  assert.deepStrictEqual(deck.deck, ['C:\\p\\sol ar.pptx']);
  assert.deepStrictEqual(run([['run_command', '', '$office = "C:\\Corvy\\src\\documents\\office.js"; $out = "C:\\p\\a.pptx"; node $office lint --spec $s; node $office create-pptx --spec $s --out $out']]).deck, ['C:\\p\\a.pptx'], 'comando con la ruta en una variable');
  assert.strictEqual(run([['run_command', '', 'node "C:\\Corvy\\src\\documents\\office.js" render C:\\p\\a.pptx']]), null, 'mirar no es crear');
  assert.strictEqual(run([['run_command', '', 'node "C:\\Corvy\\src\\creative\\blender.js" convert a.fbx b.glb']]), null, 'convertir no es crear');
  const seen = createTracker();
  seen.tool(...png);
  assert.ok(!lookedAgain(seen, piece, 1) && lookedAgain(seen, piece, 0) && lookedAgain(seen, { look: [], check: ['a.js'] }, 1), 'decir que se revisó sin abrir imágenes no cuenta');
  const visual = reviewPrompt({ request: 'x', reply: 'y', gap: piece });
  assert.ok(/2\. Pieza 3D/.test(visual) && !/Presentación:/.test(visual) && /preview "C:\\p\\s\.blend"/.test(visual));
  console.log('OK self-review.js');
}
