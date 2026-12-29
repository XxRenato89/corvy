/**
 * Corvy — Interfaz a gusto de cada usuario (data/ui.json, no se versiona: las actualizaciones no la pisan).
 * Corvy la cambia cuando se lo piden ("pon el panel en verde", "oculta la Consola", "agrega un botón que…")
 * con: node src/server/actions.js ui.set '<json>'. El panel la aplica sin recompilar.
 *   accent        color principal "#rrggbb"
 *   hiddenTabs    pestañas ocultas (nunca Chat ni Sobre ti, para poder deshacer)
 *   quickActions  botones propios [{ label, prompt }] en el chat vacío (máximo 8)
 *   css           CSS extra para ajustes finos (máximo 8000 caracteres, sin @import ni url() externas)
 * Autotest: node src/ui-prefs.js test
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./lib/atomic-write');

let FILE = path.join(__dirname, '..', 'data', 'ui.json');
const TABS = ['inicio', 'chat', 'control', 'agenda', 'hub', 'cuota', 'consola', 'perfil'];
const LOCKED = new Set(['chat', 'perfil']);
const DEFAULTS = { accent: '', hiddenTabs: [], quickActions: [], css: '' };

const load = () => { try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { ...DEFAULTS }; } };

function clean(p) {
  const out = { ...DEFAULTS };
  if (/^#[0-9a-f]{6}$/i.test(String(p.accent || ''))) out.accent = p.accent.toLowerCase();
  out.hiddenTabs = [...new Set((Array.isArray(p.hiddenTabs) ? p.hiddenTabs : []).filter((t) => TABS.includes(t) && !LOCKED.has(t)))];
  out.quickActions = (Array.isArray(p.quickActions) ? p.quickActions : [])
    .map((q) => ({ label: String(q?.label || '').trim().slice(0, 40), prompt: String(q?.prompt || '').trim().slice(0, 400) }))
    .filter((q) => q.label && q.prompt).slice(0, 8);
  const css = String(p.css || '').slice(0, 8000);
  // El CSS no puede traer recursos de afuera (rastreo) ni salirse de su etiqueta <style>.
  if (/@import|url\s*\(\s*['"]?\s*(https?:|\/\/)|<\/?style|expression\s*\(/i.test(css)) throw new Error('El CSS no puede usar @import, url() externas ni etiquetas.');
  out.css = css;
  return out;
}

/** Mezcla el cambio con lo guardado. reset: true vuelve a lo de fábrica. */
function set(change = {}) {
  const next = change.reset ? { ...DEFAULTS } : clean({ ...load(), ...change });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileAtomic(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

module.exports = { load, set, clean, TABS };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const os = require('os');
  FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-ui-')), 'ui.json');
  assert.deepStrictEqual(load(), DEFAULTS);
  const a = set({ accent: '#22C55E', hiddenTabs: ['consola', 'chat', 'nada'], quickActions: [{ label: 'Lofi', prompt: 'pon lofi' }, { label: '' }] });
  assert.strictEqual(a.accent, '#22c55e');
  assert.deepStrictEqual(a.hiddenTabs, ['consola'], 'Chat no se puede ocultar');
  assert.strictEqual(a.quickActions.length, 1);
  assert.strictEqual(set({ css: '.x { color: red }' }).accent, '#22c55e', 'un cambio no borra lo anterior');
  assert.throws(() => set({ css: '@import url(https://evil.example/x.css);' }), /no puede/);
  assert.throws(() => set({ css: 'body { background: url("https://evil.example/p.png") }' }), /no puede/);
  assert.throws(() => set({ css: '</style><script>alert(1)</script>' }), /no puede/);
  assert.strictEqual(set({ accent: 'rojo' }).accent, '', 'color inválido se ignora');
  assert.deepStrictEqual(set({ reset: true }), DEFAULTS);
  console.log('OK ui-prefs.js');
}
