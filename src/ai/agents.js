#!/usr/bin/env node
/**
 * Corvy — Agentes especialistas: en vez de un agente grande que sabe de todo, agentes chicos (Secret Corvy,
 * Inspector Corvy, Archi Corvy…) que se levantan solo cuando se les llama. Cada uno corre en frío, sin el historial
 * del chat y con instrucciones de ~1-2K tokens (Corvy carga ~12K + historial en cada paso).
 *
 *   node src/ai/agents.js list
 *   node src/ai/agents.js <slug|nombre antiguo> [--dir "<carpeta>"] [--modelo <proveedor/modelo>] "encargo"
 *
 * Modelo: por defecto la escalera de agy (Gemini, Claude). Si no hay cuota, pasa a los modelos de opencode
 * (p. ej. opencode/big-pickle) con las mismas instrucciones. --modelo fuerza uno de opencode.
 * Definiciones: agents/<slug>.md (frontmatter: name, title, aliases, description, task, tools, mcp: true si usa conectores).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DEFS_DIR = path.join(ROOT, 'agents');
const WORK_DIR = path.join(ROOT, 'workspace');

function parseDef(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  const list = (v) => (v || '').replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    name: meta.name, title: meta.title || meta.name, aliases: list(meta.aliases),
    description: meta.description || '', task: meta.task || 'code', tools: list(meta.tools), mcp: meta.mcp === 'true', body: m[2].trim(),
  };
}

function loadDefs() {
  if (!fs.existsSync(DEFS_DIR)) return [];
  return fs.readdirSync(DEFS_DIR).filter((f) => f.endsWith('.md'))
    .map((f) => parseDef(fs.readFileSync(path.join(DEFS_DIR, f), 'utf8')))
    .filter((d) => d && d.name);
}

// "secret", "Secret Corvy" o el nombre antiguo ("seguridad") llevan al mismo agente.
function findDef(arg, defs = loadDefs()) {
  const k = String(arg || '').toLowerCase().replace(/\s+cor[vb]y$/, '').trim();
  return defs.find((d) => d.name === k || d.aliases.includes(k) || d.title.toLowerCase().replace(/\s+cor[vb]y$/, '') === k);
}

// Instrucciones del agente con las rutas reales (sirven para agy y para opencode).
const instructions = (def) => [`Eres ${def.title}, especialista del equipo de Corvy.`,
  `Carpeta de Corvy: ${ROOT}. Skills: ${path.join(ROOT, 'workspace', '.agents', 'skills')}\\<skill>\\SKILL.md.`, '', def.body.replace(/<Corvy>/g, ROOT)].join('\n');

// Escribe el archivo de agy solo si cambió (agy relee el agente en cada arranque en frío).
function install(def, agentPath) {
  const name = `corvy-${def.name}`;
  const body = ['---', `name: ${name}`, `description: ${def.title}: ${def.description}`, `tools: [${def.tools.join(', ')}]`, ...require('./agy').agentScope(def.mcp), '---', '', instructions(def), ''].join('\n');
  const file = agentPath(name);
  let prev = '';
  try { prev = fs.readFileSync(file, 'utf8'); } catch {}
  if (prev !== body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, 'utf8'); }
  return name;
}

async function runAgent(nameArg, prompt, dir, model) {
  const def = findDef(nameArg);
  if (!def) throw new Error(`No existe el agente "${nameArg}". Disponibles: ${loadDefs().map((d) => `${d.name} (${d.title})`).join(', ')}`);
  const agy = require('./agy');
  const oc = require('./opencode');
  const { viaLadder, FORMAT } = require('./ask');
  const cwd = dir || WORK_DIR;
  // opencode no carga agentes de agy: recibe las instrucciones del especialista dentro del encargo.
  const viaOpencode = () => {
    const msg = `${instructions(def)}\n\n---\nENCARGO:\n${prompt}${FORMAT}`;
    return model ? oc.run(model, msg, { cwd }) : oc.runFallback(msg, { cwd });
  };
  if (model) {
    if (!oc.isExternalModel(model)) throw new Error(`--modelo espera un modelo de opencode (proveedor/modelo), no "${model}"`);
    return { ...(await viaOpencode()), def };
  }
  const r = await viaLadder(def.task, '', prompt + FORMAT, dir, install(def, agy.agentPath));
  if (r.ok) return { ...r, def };
  const fb = await viaOpencode();
  return { ...(fb.ok ? fb : r), def };
}

module.exports = { parseDef, loadDefs, findDef, install, runAgent };

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (cmd === '--test') {
    const assert = require('assert');
    const d = parseDef('---\nname: secret\ntitle: Secret Corvy\naliases: seguridad\ndescription: Audita\ntask: code\ntools: [run_command, read_file]\n---\n\n# X\nhaz X\n');
    assert.deepStrictEqual([d.name, d.title, d.aliases, d.task, d.tools, d.body], ['secret', 'Secret Corvy', ['seguridad'], 'code', ['run_command', 'read_file'], '# X\nhaz X']);
    assert.strictEqual(parseDef('sin frontmatter'), null);
    for (const k of ['secret', 'seguridad', 'Secret Corvy', 'SECRET']) assert.strictEqual(findDef(k, [d])?.name, 'secret', k);
    assert.strictEqual(findDef('nadie', [d]), undefined);
    const defs = loadDefs();
    assert.ok(defs.length >= 1, 'hay definiciones en agents/');
    for (const x of defs) assert.ok(x.title && x.description && x.tools.length && x.body, `agente ${x.name} completo`);
    console.log(`OK agents.js (${defs.length} agentes)`);
    process.exit(0);
  }
  if (!cmd || cmd === 'list') {
    for (const d of loadDefs()) console.log(`${d.name.padEnd(10)} ${d.title.padEnd(16)} ${d.description}`);
    process.exit(0);
  }
  const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1]; };
  const dir = opt('--dir');
  const model = opt('--modelo');
  const prompt = args.join(' ').trim();
  if (!prompt) { console.error('Uso: node src/ai/agents.js <agente> [--dir carpeta] [--modelo proveedor/modelo] "encargo"'); process.exit(1); }
  runAgent(cmd, prompt, dir, model).then((r) => {
    process.stdout.write(`${(r.text || r.error || 'Sin respuesta.').trim()}\n${r.model ? `[${r.def.title} · modelo: ${r.model}]\n` : ''}`);
    process.exit(r.ok ? 0 : 1);
  }).catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
