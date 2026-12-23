/**
 * Corvy — Revisión propia: mira qué hizo el modelo en el turno (0 tokens) y, si cambió algo sin comprobarlo,
 * pide UNA vuelta de revisión antes de entregar. Si ya lo comprobó, no agrega nada y la respuesta sale de inmediato.
 *   - Página (.html): exige haberla capturado y abierto las imágenes después del último cambio.
 *   - Código e interfaz de app: exige una prueba, compilación o captura después del último cambio.
 * Autotest: node src/ai/self-review.js selftest
 */
const path = require('path');

const BROWSER_CTL = path.join(__dirname, '..', 'browser', 'browser-ctl.js');

const EDIT_TOOLS = new Set(['write_file', 'edit_file']);
const PAGE_RE = /\.html?$/i;
const CODE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|s?css|py|cs|java|kt|go|rs|php|sql|ps1)$/i;
const IMAGE_RE = /\.(?:png|jpe?g|webp)$/i;
// Notas, skills y scripts temporales no son el trabajo que se entrega.
const IGNORE_RE = /[\\/](?:\.agents|\.historial|node_modules|scratch|tmp|temp)[\\/]/i;
const LOOK_RE = /browser-ctl\.js["']?\s+(?:vista|screenshot)\b|qa-web\.js|\bscreencap\b|emu\.js["']?\s+\S*(?:shot|captura)/i;
const CHECK_RE = /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|build|lint|check|typecheck|type-check)\b|\bnode\s+--(?:check|test)\b|\b(?:tsc|eslint|vitest|jest|pytest|py_compile|selftest|sloplint)\b|\bdotnet\s+(?:build|test)\b|\bgradlew\b/i;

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
      if (cmd && LOOK_RE.test(cmd)) log.push({ type: 'look' });
      if (cmd && CHECK_RE.test(cmd)) log.push({ type: 'check' });
    }
  };
}

const uniq = (list) => [...new Set(list)];

/** Qué quedó sin comprobar: { look: [archivos], check: [archivos] } o null si no falta nada. */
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
  const check = code >= 0 && Math.max(lastOf('check'), lastOf('look')) < code ? filesOf('code') : [];
  return look.length || check.length ? { look, check } : null;
}

/** Encargo de la vuelta de revisión. Lleva todo el contexto: puede atenderlo una sesión nueva, con ojos frescos. */
function reviewPrompt({ request, reply, gap }) {
  const files = uniq([...gap.look, ...gap.check]).slice(0, 12);
  return [
    '[Revisión propia antes de entregar. El usuario todavía no ve tu respuesta.]',
    `Pedido: «${String(request).slice(0, 1500)}»`,
    `Lo que ibas a responder: «${String(reply).slice(0, 1500)}»`,
    `Archivos que cambiaste:\n${files.map((f) => `• ${f}`).join('\n')}`,
    'Revísalo como si lo hubiera hecho otra persona y quisieras encontrarle fallas:',
    '1. Compara el pedido con el resultado, punto por punto. Lo que falte, hazlo.',
    gap.look.length ? `2. Mírala con node "${BROWSER_CTL}" vista "${gap.look[gap.look.length - 1]}" (acepta el archivo, no levantes un servidor) y abre TODAS las imágenes en un solo turno. Recorre cada sección: huecos, cosas cortadas o encimadas, fotos que no muestran lo que dice el texto, botones que no llevan a donde prometen, datos sin respaldo.` : '',
    gap.check.length ? `${gap.look.length ? 3 : 2}. Corre la comprobación más corta que cubra esos archivos (sintaxis, tipos o la prueba del área), no la batería completa.` : '',
    'Corrige lo que encuentres y compruébalo una vez. Una sola ronda, sin rehacer lo que está bien, sin ampliar el pedido y sin commit, push ni envíos que el pedido no incluya.',
    'Responde con el mensaje final completo para el usuario (reemplaza al anterior), agregando en una línea qué corregiste o qué no pudiste comprobar. No menciones esta nota.'
  ].filter(Boolean).join('\n');
}

module.exports = { createTracker, missing, reviewPrompt };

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
  console.log('OK self-review.js');
}
