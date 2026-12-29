/**
 * Corvy — Nombres de las skills. Las carpetas van en inglés; los nombres anteriores en español siguen sirviendo
 * en el chat ("/escritorio …") y las skills que Corvy creó en este PC se pasan solas al nombre nuevo.
 * Autotest: node src/ai/skill-names.js test
 */
const fs = require('fs');
const path = require('path');

const RENAMED = {
  agentes: 'agents', aprender: 'learning', archivos: 'files', 'arquitectura-limpia': 'clean-architecture', 'base-datos': 'databases',
  delegar: 'delegation', 'diseno-interfaces': 'interface-design', documentos: 'documents', entregables: 'deliverables', escritorio: 'desktop',
  imagenes: 'images', interfaz: 'panel-ui', investigar: 'research', 'metodo-corby': 'corvy-method', 'metodo-de-trabajo': 'work-method',
  monitoreo: 'monitoring', navegador: 'browser', presentaciones: 'presentations', proyectos: 'projects', seguridad: 'security',
  // Creadas en cada PC
  emulador: 'emulator', 'emuladores-flujos': 'emulator-flows', entregas: 'deliveries', 'grabar-demos': 'demo-recording',
  'resenas-humanas': 'human-reviews', 'servidores-prueba': 'test-servers'
};
const FILES = { 'mirar.js': 'code-view.js', 'otro-pc.js': 'remote-pc.js', 'forja.js': 'forge.js', 'practica.js': 'practice.js' };
const PROJECT = 'project-';

/** Nombre actual de una skill, aunque llegue con el anterior. */
function currentName(name) {
  const n = String(name || '');
  if (Object.hasOwn(RENAMED, n)) return RENAMED[n];
  return n.startsWith('proyecto-') ? PROJECT + n.slice('proyecto-'.length) : n;
}

/** "/escritorio abre X" → "/desktop abre X". Lo demás queda igual. */
const resolveSlash = (text) => String(text || '').replace(/^(\s*\/)([a-z][a-z0-9-]*)(?=\s|$)/, (m, bar, name) => bar + currentName(name));

const OLD = Object.keys(RENAMED).sort((a, b) => b.length - a.length).join('|');
// Solo donde es claro que se nombra una skill: `navegador`, skill navegador, skills\navegador. "el navegador" es texto normal.
const REF = new RegExp(`(\`/?|\\bskills?\\s+(?:de\\s+)?["'\`]?|\\bskills[\\\\/]+)(${OLD})(?![\\w-])`, 'g');
function updateRefs(text) {
  let out = String(text).replace(REF, (m, before, name) => before + RENAMED[name]).replace(/(?<![\w-])proyecto-(?=[a-z0-9<])/g, PROJECT);
  for (const [a, b] of Object.entries(FILES)) out = out.replace(new RegExp(`(?<![\\w-])${a.replace('.', '\\.')}(?!\\w)`, 'g'), b);
  return out;
}

/** Pasa las skills de `dir` al nombre nuevo y arregla las referencias entre ellas. Guarda copia de lo que cambia. */
function migrate(dir, backupDir) {
  const done = [];
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return done; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  for (const old of names) {
    let name = old;
    try {
      const target = currentName(old);
      if (target !== old && !fs.existsSync(path.join(dir, target))) { fs.renameSync(path.join(dir, old), path.join(dir, target)); name = target; done.push([old, target]); }
      const file = path.join(dir, name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const before = fs.readFileSync(file, 'utf8');
      let after = updateRefs(before);
      if (name !== old) after = after.replace(/^(---\r?\n[\s\S]*?^name:\s*)["']?[^\r\n]*/m, `$1${name}`);
      if (after === before) continue;
      fs.mkdirSync(backupDir, { recursive: true });
      fs.writeFileSync(path.join(backupDir, `${old}-${stamp}.md`), before, 'utf8');
      fs.writeFileSync(file, after, 'utf8');
    } catch (e) { console.error(`skill ${old}: ${e.message}`); }
  }
  return done;
}

module.exports = { RENAMED, currentName, resolveSlash, updateRefs, migrate };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  assert.strictEqual(resolveSlash('/escritorio abre Discord'), '/desktop abre Discord');
  assert.strictEqual(resolveSlash('/forja diseña'), '/forja diseña');
  assert.strictEqual(resolveSlash('abre el /escritorio'), 'abre el /escritorio');
  assert.strictEqual(resolveSlash('/constructor x'), '/constructor x');
  assert.strictEqual(updateRefs('lee la skill navegador y `documentos`; usa el navegador; skills/base-datos'), 'lee la skill browser y `documents`; usa el navegador; skills/databases');
  assert.strictEqual(updateRefs('skill proyecto-tienda y node src/tools/mirar.js'), 'skill project-tienda y node src/tools/code-view.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-skill-names-'));
  try {
    const put = (n, t) => { fs.mkdirSync(path.join(dir, 's', n), { recursive: true }); fs.writeFileSync(path.join(dir, 's', n, 'SKILL.md'), t); };
    put('proyecto-tienda', '---\nname: proyecto-tienda\ndescription: d\n---\nVer `navegador`.\n');
    put('entregas', '---\nname: entregas\n---\nviejo\n');
    put('deliveries', '---\nname: deliveries\n---\nnuevo\n');
    assert.deepStrictEqual(migrate(path.join(dir, 's'), path.join(dir, 'b')), [['proyecto-tienda', 'project-tienda']]);
    assert.strictEqual(fs.readFileSync(path.join(dir, 's', 'project-tienda', 'SKILL.md'), 'utf8'), '---\nname: project-tienda\ndescription: d\n---\nVer `browser`.\n');
    assert.match(fs.readFileSync(path.join(dir, 's', 'entregas', 'SKILL.md'), 'utf8'), /viejo/, 'no pisa una skill que ya existe');
    assert.strictEqual(fs.readdirSync(path.join(dir, 'b')).length, 1);
    assert.deepStrictEqual(migrate(path.join(dir, 's'), path.join(dir, 'b')), [], 'la segunda vez no hace nada');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('skill-names: OK');
}
