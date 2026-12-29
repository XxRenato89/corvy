/**
 * Corvy — Habilidades aprendidas mirando: cada una es una carpeta de workspace/.agents/skills con
 *   SKILL.md    cuándo usarla y los pasos en palabras, para el modelo
 *   steps.json  los pasos exactos, para repetirlos sin IA con src/teach/replay.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const { describe, programs, slug } = require('./steps');

let DIR = path.join(__dirname, '..', '..', 'workspace', '.agents', 'skills');
const PREFIX = 'learned-';
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const fileOf = (name) => { if (!/^learned-[a-z0-9-]{1,60}$/.test(name)) throw new Error('Habilidad inválida.'); return path.join(DIR, name, 'steps.json'); };

function render(skill) {
  const asks = skill.steps.filter((s) => s.action === 'ask');
  const texts = skill.steps.filter((s) => s.action === 'text');
  const cmd = `node "$env:CORVY_DIR\\src\\teach\\replay.js"`;
  return [
    '---', `name: ${skill.name}`,
    `description: ${oneLine(`${skill.title}. Aprendida mirando al usuario (${programs(skill.steps).slice(0, 3).join(', ')}). Úsala cuando pida «${skill.title.toLowerCase()}» o lo mismo con otros datos.`).replace(/:\s/g, ' - ').slice(0, 480)}`,
    '---', '', `# ${skill.title}`, '',
    'El usuario lo hizo una vez y quedó grabado. Repítelo con un comando, sin rehacer los pasos a mano:', '',
    '```', `${cmd} run ${skill.name}`, '```', '',
    ...(texts.length || asks.length ? ['Datos que se pueden cambiar con `--set nombre="valor"`:', '',
      ...texts.map((s) => `- \`${s.name}\`: ${JSON.stringify(oneLine(s.text).slice(0, 80))} si no lo cambias`),
      ...asks.map((s) => `- \`${s.name}\`: ${/privado/.test(s.why) ? 'dato privado. No lo pidas ni lo escribas: el usuario lo completa en el PC' : 'obligatorio, no quedó grabado'}`), ''] : []),
    '## Pasos', '', ...skill.steps.map((s, i) => `${i + 1}. ${describe(s)} — ${s.window.title || s.window.process}${s.sensitive ? ' **(se detiene aquí a confirmar)**' : ''}`), '',
    '## Si algo cambia', '',
    `- Si un paso no encuentra su botón o ventana, se detiene y dice cuál. Mira la pantalla, haz ese paso con pc-ctl.js y sigue con \`${cmd} run ${skill.name} --from N\`.`,
    '- En un paso que envía, paga, publica o borra se detiene. Muestra al usuario qué falta y sigue con `--from N --confirm` solo si dice que sí.',
    '- Usa el mouse y el teclado del usuario: avísale antes si está ocupando el PC.', ''
  ].join('\n');
}

function save({ title, steps, name = '' }) {
  const clean = oneLine(title).slice(0, 80);
  if (!clean) throw new Error('Ponle un nombre a lo que me enseñaste.');
  if (!Array.isArray(steps) || !steps.length) throw new Error('No hay pasos para guardar.');
  let id = name || `${PREFIX}${slug(clean) || 'tarea'}`;
  if (!name) for (let i = 2, base = id; fs.existsSync(path.join(DIR, id)); i++) id = `${base}-${i}`;
  const file = fileOf(id);
  const skill = { name: id, title: clean, createdAt: new Date().toISOString(), steps };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify(skill, null, 2), 'utf8');
  writeFileAtomic(path.join(path.dirname(file), 'SKILL.md'), render(skill), 'utf8');
  return skill;
}

const load = (name) => { const f = fileOf(name); try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error(`No tengo la habilidad "${name}".`); } };

function list() {
  let dirs = [];
  try { dirs = fs.readdirSync(DIR).filter((d) => d.startsWith(PREFIX)); } catch {}
  return dirs.map((d) => { try { return load(d); } catch { return null; } }).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const remove = (name) => { load(name); fs.rmSync(path.dirname(fileOf(name)), { recursive: true, force: true }); };

module.exports = { save, load, list, remove, render, _setDir: (d) => { DIR = d; } };

if (require.main === module) {
  const assert = require('assert');
  DIR = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-teach-'));
  const window = { process: 'excel', title: 'Excel' };
  const s = save({ title: 'Exportar: el informe', steps: [
    { action: 'click', button: 'left', window, el: { type: 'Button', name: 'Archivo' }, at: { x: 1, y: 2 } },
    { action: 'text', window, el: { type: 'Edit', name: 'Nombre' }, text: 'enero', name: 'nombre' },
    { action: 'ask', window, el: { type: 'Edit', name: 'Clave' }, why: 'dato privado: no se grabó', name: 'clave' },
    { action: 'click', button: 'left', window, el: { type: 'Button', name: 'Enviar' }, at: { x: 1, y: 2 }, sensitive: true }
  ] });
  assert.strictEqual(s.name, 'learned-exportar-el-informe');
  const md = fs.readFileSync(path.join(DIR, s.name, 'SKILL.md'), 'utf8');
  assert.ok(/^---\nname: learned-exportar-el-informe\ndescription: [^\n]+\n---/.test(md) && !/description:.*: /.test(md), 'el encabezado es YAML válido');
  assert.ok(md.includes('`nombre`: "enero"') && md.includes('dato privado') && md.includes('4. Clic en botón «Enviar» — Excel **(se detiene'));
  assert.strictEqual(save({ title: 'Exportar el informe', steps: s.steps }).name, 'learned-exportar-el-informe-2', 'no pisa otra');
  assert.strictEqual(list().length, 2);
  assert.throws(() => load('../x'), /inválida/);
  remove('learned-exportar-el-informe-2');
  assert.strictEqual(list().length, 1);
  assert.throws(() => save({ title: ' ', steps: s.steps }), /nombre/);
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log('OK skill-file.js');
}
