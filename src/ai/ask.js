#!/usr/bin/env node
/**
 * Corvy — Delegación: el modelo grande escribe un encargo corto y otro modelo, más barato, lo ejecuta.
 *
 *   node src/ai/ask.js <destino> [--dir <carpeta>] "encargo autocontenido"
 *
 * <destino>
 *   auto      (recomendado) lo más barato que sirva: modelos de opencode, luego Ollama, y solo al final la
 *             escalera de agy. Si el encargo necesita el navegador, va directo a la escalera (Gemini, Claude).
 *   libre     solo modelos de opencode, en el orden de respaldo del panel.
 *   <proveedor>/<modelo>   un modelo de opencode concreto (opencode/..., openrouter/..., groq/...).
 *   ollama:<modelo>        un modelo de Ollama (local o de su nube).
 *   code | heavy | research | summary | chat | files | pc | media   la escalera de agy para esa tarea.
 *   <id de agy>            un modelo de agy concreto (respeta la cuota mínima de su familia).
 * --dir: carpeta donde el modelo externo puede leer y modificar archivos (opencode trabaja ahí).
 * Imprime solo la respuesta. Sale con código 1 si nadie pudo responder.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const agy = require('./agy');
const router = require('./router');
const ladder = require('./ladder');
const oc = require('./opencode');

const ROOT = path.join(__dirname, '..', '..');
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };

function parseArgs(argv) {
  const args = argv.slice(2);
  const jsonIdx = args.indexOf('--json');
  const json = jsonIdx >= 0;
  if (json) args.splice(jsonIdx, 1);
  const target = args.shift();
  let dir = null;
  const i = args.indexOf('--dir');
  if (i >= 0) { dir = args[i + 1]; args.splice(i, 2); }
  return { target, dir, json, prompt: args.join(' ').trim() };
}

const FORMAT = '\n\nResponde directo y completo, sin introducciones. Al final agrega:\nHecho: <resumen breve>\nArchivos: <rutas modificadas o "ninguno">\nVerificación: <comando/prueba ejecutada y resultado, o "sin pruebas">';

function gitVerifySummary(dir) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return null;
  try {
    const { execFileSync } = require('child_process');
    const st = execFileSync('git', ['status', '--short'], { cwd: dir, encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!st) return null;
    const files = st.split(/\r?\n/).map((l) => l.trim()).slice(0, 12);
    const stat = execFileSync('git', ['diff', '--shortstat'], { cwd: dir, encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return { files, stat };
  } catch {
    return null;
  }
}

async function ollamaModels() {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) });
    return ((await r.json()).models || []).map((m) => m.name);
  } catch { return []; }
}
async function runOllama(model, prompt) {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, think: false, keep_alive: '5m' }) });
    const d = await r.json();
    return d.response ? { ok: true, text: d.response, model: `ollama:${model}` } : { ok: false, error: d.error || `HTTP ${r.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function runAgy(model, task, prompt, dir, agent) {
  const config = readJson(path.join(ROOT, 'data', 'config.json'), {});
  const r = await agy.run(model, {
    message: prompt,
    cwd: dir || path.join(ROOT, 'workspace'),
    addDirs: [config.projectsDir, config.downloadDir, path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Downloads')].filter(Boolean),
    warm: false,
    noFallback: true,
    agent,
    task: `delegado:${task}`,
  });
  return { ...r, model };
}

/** La escalera de agy para una tarea: baja de familia si la primera no tiene cuota o se queda sin ella. */
async function viaLadder(task, wanted, prompt, dir, agent) {
  const available = agy.catalogView().filter((m) => m.available).map((m) => m.id);
  for (let tries = 0; tries < 3; tries++) {
    const pick = ladder.choose({ wanted, task, text: prompt, quota: await agy.fetchQuota().catch(() => null), available, externalModels: [], ollamaModels: [] });
    if (pick.kind !== 'agy') return { ok: false, error: pick.reason };
    const r = await runAgy(pick.model, task, prompt, dir, agent);
    if (!oc.isQuotaError(r)) return r;
    ladder.markExhausted(pick.tier);
    wanted = '';
  }
  return { ok: false, error: 'Sin cuota en las familias de agy.' };
}

async function delegate({ target, dir, prompt, noBrowser = false, rawPrompt = false }) {
  const message = rawPrompt ? prompt : (prompt + FORMAT);
  const cwd = dir || path.join(ROOT, 'workspace');
  if (target.startsWith('ollama:')) return runOllama(target.slice(7), message);
  if (oc.isExternalModel(target)) return oc.run(target, message, { cwd });
  if (target === 'libre') return oc.runFallback(message, { cwd });
  if (target === 'auto') {
    const task = noBrowser ? 'chat' : router.classify(prompt);
    if (!noBrowser && ladder.needsBrowser(task, prompt)) return viaLadder(task, '', message, dir);
    const viaOc = await oc.runFallback(message, { cwd });
    if (viaOc.ok) return viaOc;
    // Ollama no edita archivos: solo sirve si el encargo no pide tocar una carpeta.
    const local = dir ? [] : await ollamaModels();
    for (const m of local) { const r = await runOllama(m, message); if (r.ok) return r; }
    return viaLadder(task, '', message, dir);
  }
  const isTask = Object.prototype.hasOwnProperty.call(router.TASKS, target);
  return viaLadder(isTask ? target : 'chat', isTask ? '' : target, message, dir);
}

module.exports = { delegate, parseArgs, viaLadder, FORMAT };

if (require.main === module) {
  const a = parseArgs(process.argv);
  if (a.target === '--test') {
    const assert = require('assert');
    assert.deepStrictEqual(parseArgs(['node', 'ask', 'auto', '--dir', 'C:/x', 'haz', 'esto']), { target: 'auto', dir: 'C:/x', json: false, prompt: 'haz esto' });
    assert.deepStrictEqual(parseArgs(['node', 'ask', 'libre', '--json', 'resume']), { target: 'libre', dir: null, json: true, prompt: 'resume' });
    console.log('OK ask.js');
    process.exit(0);
  }
  if (!a.target || !a.prompt) {
    console.error('Uso: node src/ai/ask.js <auto|libre|proveedor/modelo|ollama:modelo|tarea|modelo> [--dir carpeta] [--json] "encargo"');
    process.exit(1);
  }
  delegate(a).then((r) => {
    const git = a.dir ? gitVerifySummary(a.dir) : null;
    if (a.json) {
      console.log(JSON.stringify({ ok: Boolean(r.ok), data: r.ok ? { text: (r.text || '').trim(), model: r.model || '', git } : null, error: r.ok ? null : (r.error || 'Sin respuesta.') }));
      process.exit(r.ok ? 0 : 1);
    }
    const gitLine = git ? `[git: ${git.files.length} archivo(s)${git.stat ? ` · ${git.stat}` : ''} -> ${git.files.slice(0, 6).join(', ')}]\n` : '';
    process.stdout.write(`${(r.text || r.error || 'Sin respuesta.').trim()}\n${gitLine}${r.model ? `[modelo: ${r.model}]\n` : ''}`);
    process.exit(r.ok ? 0 : 1);
  });
}
