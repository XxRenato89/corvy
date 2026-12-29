/**
 * Corvy — "Lo que sé de ti": todo lo que Corvy aprendió del usuario, visible y corregible desde el panel.
 *   USES                         usos que el usuario elige en el asistente (estudiar, programar…)
 *   read(config)                 { ownerName, uses, memory: [{ section, items:[{ line, text }] }], rules, shortcuts, routines }
 *   editLine(kind, line, old, text) / addFact(text)   kind: 'memory' | 'rules'; text vacío borra la línea
 *   exportProfile(config) / importProfile(data)        perfil portátil para llevarlo a otro PC
 *   reset()                      olvida todo lo aprendido (respalda antes en data/memory-backups)
 *   promptLine(config)           una línea con nombre y usos para el preámbulo del modelo
 *   FEATURES / features(config)  funciones que cada usuario prende o apaga (todas prendidas por defecto)
 * Autotest: node src/ai/profile.js test
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
let FILES = {
  memory: path.join(DATA_DIR, 'memory.md'),
  rules: path.join(DATA_DIR, 'learned-patterns.md'),
  shortcuts: path.join(DATA_DIR, 'shortcuts.json'),
  routines: path.join(DATA_DIR, 'routines.json'),
  backups: path.join(DATA_DIR, 'memory-backups')
};

const USES = [
  { id: 'estudio', label: 'Estudiar', hint: 'ramos, entregas, apuntes y horarios' },
  { id: 'programar', label: 'Programar', hint: 'proyectos de código, git y despliegues' },
  { id: 'trabajo', label: 'Trabajo y oficina', hint: 'documentos, correos y planillas' },
  { id: 'juegos', label: 'Jugar', hint: 'no interrumpir, GPU y rendimiento' },
  { id: 'contenido', label: 'Redes y contenido', hint: 'videos, imágenes y publicaciones' },
  { id: 'hogar', label: 'Día a día', hint: 'recordatorios, música y WhatsApp' }
];
const USE_IDS = new Set(USES.map((u) => u.id));

// Funciones opcionales: apagadas, Corvy no las menciona al modelo (menos tokens) y el panel las oculta.
const FEATURES = [
  { id: 'correo', label: 'Gmail', hint: 'correos sin leer en el resumen, el Hub y lo que sabe el modelo' },
  { id: 'agenda', label: 'Google Calendar', hint: 'próximo compromiso en Inicio y en el contexto' },
  { id: 'whatsapp', label: 'WhatsApp Web', hint: 'leer, enviar y bajar audios desde el navegador' }
];
const features = (config = {}) => Object.fromEntries(FEATURES.map((f) => [f.id, config.features?.[f.id] !== false]));
const cleanFeatures = (obj) => Object.fromEntries(FEATURES.map((f) => [f.id, obj?.[f.id] !== false]));
const cleanUses = (list) => [...new Set((Array.isArray(list) ? list : []).filter((u) => USE_IDS.has(u)))];

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const BULLET = /^\s*[-*]\s+(.*)$/;

// Memoria agrupada por sección ("## Gustos"); cada dato guarda su número de línea para editarlo.
function parseSections(text) {
  const sections = [];
  let cur = null;
  text.split(/\r?\n/).forEach((raw, line) => {
    const h = raw.match(/^#{1,6}\s+(.*)$/);
    if (h) { cur = { section: h[1].trim(), items: [] }; sections.push(cur); return; }
    const b = raw.match(BULLET);
    if (!b || !b[1].trim()) return;
    if (!cur) { cur = { section: 'General', items: [] }; sections.push(cur); }
    cur.items.push({ line, text: b[1].trim() });
  });
  return sections.filter((s) => s.items.length);
}

function read(config = {}) {
  const rules = parseSections(readText(FILES.rules)).flatMap((s) => s.items);
  return {
    ownerName: config.ownerName || '',
    uses: cleanUses(config.uses),
    usesCatalog: USES,
    features: features(config),
    featuresCatalog: FEATURES,
    memory: parseSections(readText(FILES.memory)),
    rules,
    shortcuts: readJson(FILES.shortcuts, []),
    routines: readJson(FILES.routines, [])
  };
}

/** Cambia o borra (text vacío) una línea. Falla si la línea ya no dice lo mismo: la IA pudo editar el archivo entre medio. */
function editLine(kind, line, old, text) {
  const file = FILES[kind];
  if (!file || !['memory', 'rules'].includes(kind)) throw new Error('Tipo desconocido.');
  const lines = readText(file).split(/\r?\n/);
  const m = String(lines[line] ?? '').match(BULLET);
  if (!m || m[1].trim() !== String(old).trim()) throw new Error('Ese dato cambió mientras lo editabas. Recarga e intenta de nuevo.');
  const value = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (value) lines[line] = `- ${value}`; else lines.splice(line, 1);
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

function addFact(text, section = 'Lo que me contaste') {
  const value = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!value) throw new Error('Escribe qué debo recordar.');
  let md = readText(FILES.memory).replace(/\s+$/, '');
  const header = `## ${section}`;
  const lines = md ? md.split(/\r?\n/) : [];
  const at = lines.indexOf(header);
  if (at === -1) lines.push(...(lines.length ? [''] : []), header, `- ${value}`);
  else {
    let end = at + 1;
    while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
    while (end > at + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, `- ${value}`);
  }
  fs.writeFileSync(FILES.memory, lines.join('\n') + '\n', 'utf8');
}

function exportProfile(config = {}) {
  return {
    corvyProfile: 1,
    exportedAt: new Date().toISOString(),
    ownerName: config.ownerName || '',
    uses: cleanUses(config.uses),
    memory: readText(FILES.memory),
    rules: readText(FILES.rules),
    shortcuts: readJson(FILES.shortcuts, []),
    routines: readJson(FILES.routines, [])
  };
}

function backup(tag) {
  fs.mkdirSync(FILES.backups, { recursive: true });
  const file = path.join(FILES.backups, `perfil-${tag}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileAtomic(file, JSON.stringify(exportProfile(), null, 2), 'utf8');
  return file;
}

/** Reemplaza memoria, reglas, atajos y rutinas por los de un perfil exportado. Devuelve { ownerName, uses } para la config. */
function importProfile(data) {
  if (!data || data.corvyProfile !== 1) throw new Error('Ese archivo no es un perfil de Corvy.');
  if (!Array.isArray(data.shortcuts) || !Array.isArray(data.routines)) throw new Error('El perfil viene incompleto.');
  backup('antes-de-importar');
  fs.writeFileSync(FILES.memory, String(data.memory || '').slice(0, 200000), 'utf8');
  fs.writeFileSync(FILES.rules, String(data.rules || '').slice(0, 200000), 'utf8');
  writeFileAtomic(FILES.shortcuts, JSON.stringify(data.shortcuts.slice(0, 500), null, 2), 'utf8');
  writeFileAtomic(FILES.routines, JSON.stringify(data.routines.slice(0, 200), null, 2), 'utf8');
  return { ownerName: String(data.ownerName || '').trim().slice(0, 40), uses: cleanUses(data.uses) };
}

/** Olvida todo lo aprendido. Siempre deja un respaldo antes. */
function reset() {
  const file = backup('antes-de-olvidar');
  fs.writeFileSync(FILES.memory, '', 'utf8');
  fs.writeFileSync(FILES.rules, '', 'utf8');
  fs.writeFileSync(FILES.shortcuts, '[]', 'utf8');
  fs.writeFileSync(FILES.routines, '[]', 'utf8');
  return file;
}

function promptLine(config = {}) {
  const uses = cleanUses(config.uses).map((id) => USES.find((u) => u.id === id).label.toLowerCase());
  const parts = [];
  if (config.ownerName) parts.push(`El usuario se llama ${config.ownerName}; háblale por ese nombre cuando sea natural.`);
  if (uses.length) parts.push(`Usa Corvy sobre todo para: ${uses.join(', ')}. Prioriza esos temas en sugerencias y resúmenes.`);
  return parts.join(' ');
}

module.exports = { USES, FEATURES, features, cleanFeatures, read, editLine, addFact, exportProfile, importProfile, reset, promptLine, cleanUses };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-perfil-'));
  FILES = { memory: path.join(tmp, 'm.md'), rules: path.join(tmp, 'r.md'), shortcuts: path.join(tmp, 's.json'), routines: path.join(tmp, 'ro.json'), backups: path.join(tmp, 'b') };
  fs.writeFileSync(FILES.memory, '## Gustos\n- Música: pop\n- Navegador: Brave\n\n## Trabajo\n- Usa Git\n', 'utf8');
  fs.writeFileSync(FILES.rules, '# Reglas\n\n- No abrir consolas\n', 'utf8');
  fs.writeFileSync(FILES.shortcuts, '[{"trigger":"buenas","prompt":"resumen"}]', 'utf8');
  fs.writeFileSync(FILES.routines, '[]', 'utf8');

  const p = read({ ownerName: 'Ana', uses: ['programar', 'inventado'] });
  assert.deepStrictEqual(p.memory.map((s) => s.section), ['Gustos', 'Trabajo']);
  assert.deepStrictEqual(p.uses, ['programar'], 'usos desconocidos se descartan');
  assert.strictEqual(p.rules[0].text, 'No abrir consolas');

  const nav = p.memory[0].items[1];
  editLine('memory', nav.line, nav.text, 'Navegador: Firefox');
  assert.match(readText(FILES.memory), /- Navegador: Firefox/);
  assert.throws(() => editLine('memory', nav.line, 'Navegador: Brave', 'x'), /cambió/, 'no pisa un dato que cambió');
  editLine('memory', p.memory[0].items[0].line, 'Música: pop', '');
  assert.doesNotMatch(readText(FILES.memory), /pop/, 'texto vacío borra');

  addFact('Su perro se llama Toby');
  addFact('Toma café sin azúcar');
  const mine = read().memory.find((s) => s.section === 'Lo que me contaste');
  assert.deepStrictEqual(mine.items.map((i) => i.text), ['Su perro se llama Toby', 'Toma café sin azúcar']);

  const exp = exportProfile({ ownerName: 'Ana', uses: ['estudio'] });
  const backupFile = reset();
  assert.ok(fs.existsSync(backupFile), 'olvidar deja respaldo');
  assert.strictEqual(read().memory.length, 0);
  assert.deepStrictEqual(importProfile(exp), { ownerName: 'Ana', uses: ['estudio'] });
  assert.strictEqual(read().shortcuts[0].trigger, 'buenas', 'importar restaura');
  assert.throws(() => importProfile({ foo: 1 }), /perfil de Corvy/);

  assert.match(promptLine({ ownerName: 'Ana', uses: ['estudio', 'juegos'] }), /Ana.*estudiar, jugar/);
  assert.strictEqual(promptLine({}), '');
  assert.deepStrictEqual(features({}), { correo: true, agenda: true, whatsapp: true }, 'todo prendido por defecto');
  assert.deepStrictEqual(cleanFeatures({ correo: false, raro: false }), { correo: false, agenda: true, whatsapp: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK profile.js');
}
