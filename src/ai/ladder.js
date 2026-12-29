/**
 * Corvy — Escalera de modelos: decide QUÉ familia atiende cada trabajo según la cuota que le queda.
 *
 * Orden por defecto (data/model-ladder.json lo cambia, el panel lo edita):
 *   1. Gemini (agy)        prioridad; se deja de usar cuando su cuota semanal baja del 30 %.
 *   2. Claude y GPT (agy)  mismo acceso a herramientas que Gemini.
 *   3. opencode            modelos gratuitos de opencode y de proveedores con clave (Groq, NVIDIA...). Programan,
 *                          redactan y usan el navegador con browser-ctl desde su terminal.
 *   3b. OpenRouter         sus modelos (por opencode). Peldaño propio: su cupo no es el de los gratuitos de opencode.
 *   4. Ollama              modelos instalados en el PC o de su nube (`ollama signin` + `ollama pull <m>:cloud`).
 * Solo las familias con `browser: true` reciben trabajos que necesitan el navegador o el PC.
 * Una familia sin agy instalado, sin modelos o sin cuota se salta sola: sirve en cualquier PC.
 *
 *   const ladder = require('./ladder');
 *   const pick = ladder.choose({ wanted, task, text, quota, available, externalModels, ollamaModels });
 *   // pick = { kind: 'agy'|'opencode'|'ollama'|null, model, tier, reason }
 * Autotest: node src/ai/ladder.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const FILE = path.join(__dirname, '..', '..', 'data', 'model-ladder.json');

const DEFAULT = {
  tiers: [
    {
      id: 'gemini', label: 'Gemini', kind: 'agy', match: '^gemini', quotaGroup: 'Gemini Models', browser: true,
      minPct: { weekly: 30, '5h': 5 },
      models: { default: 'gemini-4-hydrogen-medium', heavy: 'gemini-pro-orchestrator-neon' },
    },
    {
      id: 'claude', label: 'Claude y GPT', kind: 'agy', match: '^(claude|gpt)', quotaGroup: 'Claude and GPT models', browser: true,
      minPct: { weekly: 5, '5h': 5 },
      models: { default: 'claude-sonnet-5-5-medium', heavy: 'claude-opus-5-5-medium', chat: 'claude-sonnet-5-5-low' },
    },
    { id: 'opencode', label: 'Modelos de respaldo', kind: 'opencode', match: '^(?!openrouter/)', browser: true },
    { id: 'openrouter', label: 'OpenRouter', kind: 'opencode', match: '^openrouter/', browser: true },
    { id: 'ollama', label: 'Ollama', kind: 'ollama', browser: false },
    // Suscripción de Claude Code (la misma que usa el usuario): último recurso y con mínimo alto para no comérsela.
    {
      id: 'claudecode', label: 'Claude Code', kind: 'claude', quotaGroup: 'Claude Code', browser: false,
      minPct: { weekly: 50, '5h': 50 },
    },
  ],
  /*
   * Modelo por rol dentro de una misión (planner). "heavy" = modelo fuerte de la familia con cuota; "auto" = lo de
   * siempre (gratis/barato primero). crossReview: la revisión final la hace otra familia distinta de la que escribió;
   * solo en misiones grandes (>= crossReviewMinSteps pasos) o si la misión lo pide. Se cambia en data/model-ladder.json.
   */
  roles: { plan: 'heavy', architecture: 'heavy', review: 'heavy', code: 'auto', docs: 'auto', crossReview: true, crossReviewMinSteps: 6 },
};

const ROLE_RULES = [
  ['review', /\b(revis|verific|audit|valida|prueba(s)? de humo|qa\b|inspecci|controla calidad)/],
  ['architecture', /\b(arquitectura|estructura del proyecto|dise(n|ñ)a (la |el )?(base de datos|api|esquema|modelo de datos)|esquema de datos)/],
  ['plan', /\b(planific|plan de|define (el )?alcance|desglosa|prioriza|roadmap)/],
  ['docs', /\b(documenta|readme|informe|resumen|redacta|presentaci)/],
];
const ROLE_BY_OWNER = { inspector: 'review', archi: 'architecture', office: 'docs' };

/** Rol de un paso de misión según su dueño y su título. */
function roleOf(step = {}) {
  if (ROLE_BY_OWNER[step.owner]) return ROLE_BY_OWNER[step.owner];
  const t = String(`${step.title || ''} ${String(step.prompt || '').slice(0, 160)}`).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [role, re] of ROLE_RULES) if (re.test(t)) return role;
  return 'code';
}

/**
 * Qué pedirle a la escalera para un paso: { role, task, wanted }. task 'heavy' usa el modelo fuerte; null = auto.
 * writerModel: modelo que hizo el trabajo (para la revisión cruzada con otra familia).
 */
function policyFor(step, { ladder = load(), writerModel = '', totalSteps = 0, forceCross = false } = {}) {
  const roles = { ...DEFAULT.roles, ...(ladder.roles || {}) };
  const role = roleOf(step);
  const mode = roles[role] || 'auto';
  const out = { role, task: mode === 'heavy' ? 'heavy' : null, wanted: '' };
  if (role === 'review' && roles.crossReview && (forceCross || totalSteps >= (roles.crossReviewMinSteps || 6)) && writerModel) {
    const writerTier = tierOf(writerModel, ladder);
    const other = ladder.tiers.find((t) => t.kind === 'agy' && t.enabled !== false && t.id !== writerTier?.id && t.models?.heavy);
    if (other) { out.wanted = other.models.heavy; out.cross = other.id; }
  }
  return out;
}

// Trabajos que necesitan el navegador o el PC: solo familias con browser: true.
const BROWSER_TASKS = new Set(['media', 'web', 'pc', 'research', 'files']);
const BROWSER_WORDS = /\b(navegador|pesta[nñ]a|p[aá]gina|sitio|entra (a|en)|abre (la|el) (p[aá]gina|pesta[nñ]a|sitio|navegador)|inicia sesi[oó]n|consola de|panel de|dashboard|captura de pantalla|clic|chrome|brave|whatsapp|correo|gmail|drive)\b/i;
// Un link pegado ("https://instagram.com/…") casi siempre es "mira esto": necesita el navegador.
const needsBrowser = (task, text = '') => BROWSER_TASKS.has(task) || BROWSER_WORDS.test(text) || /https?:\/\/\S/i.test(text);
// Ollama no ejecuta comandos ni lee archivos: solo sirve para conversar o resumir texto que ya viene en el mensaje.
const TEXT_ONLY_TASKS = new Set(['chat', 'summary']);
// Trabajos que un modelo gratis/rápido (Groq, opencode, Ollama) resuelve igual de bien: van primero si se pide ahorro.
const CHEAP_TASKS = new Set(['chat', 'summary', 'routine']);

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };

function load() {
  const saved = readJson(FILE, null);
  if (!saved || !Array.isArray(saved.tiers) || !saved.tiers.length) return DEFAULT;
  // Lo guardado manda en orden y valores; lo que falte sale del valor por defecto con el mismo id.
  const byId = Object.fromEntries(DEFAULT.tiers.map((t) => [t.id, t]));
  const tiers = saved.tiers.filter((t) => t && t.id && t.kind).map((t) => ({ ...(byId[t.id] || {}), ...t }));
  // Un peldaño nuevo del código que aún no está guardado entra en su lugar (antes del siguiente que sí esté).
  DEFAULT.tiers.forEach((t, i) => {
    if (tiers.some((x) => x.id === t.id)) return;
    const next = DEFAULT.tiers.slice(i + 1).map((d) => tiers.findIndex((x) => x.id === d.id)).find((j) => j >= 0);
    tiers.splice(next ?? tiers.length, 0, t);
  });
  return { tiers, roles: { ...DEFAULT.roles, ...(saved.roles || {}) } };
}
function save(ladder) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileAtomic(FILE, JSON.stringify(ladder, null, 2), 'utf8');
  return load();
}

// Familias que dieron "sin cuota" hace poco: se saltan 15 min aunque el medidor aún no se actualice.
const exhausted = new Map();
const markExhausted = (tierId, ms = 15 * 60 * 1000, now = Date.now()) => exhausted.set(tierId, now + ms);

function tierOf(model, ladder = load()) {
  if (!model) return null;
  if (model === 'claude-code') return ladder.tiers.find((t) => t.kind === 'claude') || null;
  if (model.startsWith('ollama:')) return ladder.tiers.find((t) => t.kind === 'ollama') || null;
  if (/\//.test(model)) return ladder.tiers.find((t) => t.kind === 'opencode' && new RegExp(t.match || '').test(model)) || null;
  return ladder.tiers.find((t) => t.kind === 'agy' && new RegExp(t.match || '^$').test(model)) || null;
}

/** ¿Le queda cuota a esta familia? Devuelve '' si sí, o el motivo si no. Sin datos de cuota se asume que sí. */
function quotaBlock(tier, quota, now = Date.now()) {
  if ((exhausted.get(tier.id) || 0) > now) return 'sin cuota hace poco';
  if (!tier.quotaGroup || !Array.isArray(quota?.groups)) return '';
  const g = quota.groups.find((x) => x.name === tier.quotaGroup);
  for (const b of g?.buckets || []) {
    const key = /week/i.test(b.label) ? 'weekly' : '5h';
    const min = Number(tier.minPct?.[key] ?? 0);
    if (b.pct < min || b.pct <= 0) return `${key === 'weekly' ? 'semanal' : '5 h'} en ${b.pct} % (mínimo ${min} %)${b.resetIn ? `, vuelve en ${b.resetIn}` : ''}`;
  }
  return '';
}

function modelFor(tier, task, { available = [], externalModels = [], ollamaModels = [] } = {}) {
  if (tier.kind === 'agy') {
    const m = tier.models || {};
    const want = m[task] || m.default;
    if (available.includes(want)) return want;
    const re = new RegExp(tier.match || '^$');
    return available.find((id) => re.test(id) && id.endsWith('-medium')) || available.find((id) => re.test(id)) || null;
  }
  if (tier.kind === 'opencode') return (tier.models?.length ? tier.models : externalModels.filter((m) => new RegExp(tier.match || '').test(m)))[0] || null;
  if (tier.kind === 'claude') return 'claude-code';
  if (tier.kind === 'ollama') {
    const list = tier.models?.length ? tier.models : ollamaModels;
    return list[0] ? `ollama:${list[0]}` : null;
  }
  return null;
}

/**
 * wanted: modelo pedido (por el chat, la regla de la tarea o el usuario). Se respeta si su familia tiene cuota
 * y sirve para el trabajo; si no, baja por la escalera desde el primer peldaño (Gemini siempre es la prioridad).
 */
function choose({ wanted = '', task = 'chat', text = '', quota = null, available = [], externalModels = [], ollamaModels = [], ladder = load(), now = Date.now(), preferCheap = false } = {}) {
  const browser = needsBrowser(task, text);
  const ctx = { available, externalModels, ollamaModels };
  const skipped = [];
  /*
   * Ahorro de cuota: chat y resúmenes sin navegador van primero a los modelos gratis (opencode, OpenRouter);
   * Gemini y Claude quedan para lo pesado y el navegador. Quien llama decide preferCheap (solo con el modelo
   * por defecto: si el usuario eligió uno, se respeta) y vuelve a la escalera normal si el gratis falla.
   */
  if (preferCheap && CHEAP_TASKS.has(task) && !browser) {
    for (const t of ladder.tiers) {
      if (t.enabled === false || quotaBlock(t, quota, now)) continue;
      if (t.kind !== 'opencode' && !(t.kind === 'ollama' && TEXT_ONLY_TASKS.has(task))) continue;
      const model = modelFor(t, task, ctx);
      if (model) return { kind: t.kind, model, tier: t.id, reason: `ahorro de cuota: ${t.label} para ${task}`, cheap: true };
    }
  }
  const own = tierOf(wanted, ladder);
  if (own) {
    const block = quotaBlock(own, quota, now);
    // Un modelo de agy que este PC no tiene (agy sin instalar) no cuenta como disponible.
    const missing = own.kind === 'agy' && !available.includes(wanted);
    if (!block && !missing && (own.browser || !browser)) return { kind: own.kind, model: wanted, tier: own.id, reason: 'con cuota' };
    skipped.push(`${own.label}: ${block || (missing ? 'sin agy' : 'no usa el navegador')}`);
  }
  for (const t of ladder.tiers) {
    if (t.enabled === false || (own && t.id === own.id)) continue;
    if (browser && !t.browser) { skipped.push(`${t.label}: no usa el navegador`); continue; }
    if (t.kind === 'ollama' && !TEXT_ONLY_TASKS.has(task)) { skipped.push(`${t.label}: no tiene herramientas`); continue; }
    const block = quotaBlock(t, quota, now);
    if (block) { skipped.push(`${t.label}: ${block}`); continue; }
    const model = modelFor(t, task, ctx);
    if (!model) { skipped.push(`${t.label}: sin modelos`); continue; }
    return { kind: t.kind, model, tier: t.id, reason: skipped.length ? `paso a ${t.label} (${skipped.join('; ')})` : 'prioridad' };
  }
  return { kind: null, model: null, tier: null, reason: `Ningún modelo disponible para esto${browser ? ' (necesita el navegador)' : ''}: ${skipped.join('; ')}.` };
}

/** Resumen para el panel: cada familia con su estado actual. */
function status({ quota = null, available = [], externalModels = [], ollamaModels = [], ladder = load(), now = Date.now() } = {}) {
  return ladder.tiers.map((t) => {
    const model = modelFor(t, 'default', { available, externalModels, ollamaModels });
    const block = quotaBlock(t, quota, now);
    return { id: t.id, label: t.label, kind: t.kind, browser: !!t.browser, enabled: t.enabled !== false, minPct: t.minPct || null, model, ready: !!model && !block && t.enabled !== false, block: model ? block : 'sin modelos' };
  });
}

module.exports = { DEFAULT, FILE, load, save, choose, status, tierOf, quotaBlock, needsBrowser, markExhausted, modelFor, roleOf, policyFor };

if (require.main === module) {
  const assert = require('assert');
  const ladder = DEFAULT;
  const available = ['gemini-4-hydrogen-medium', 'gemini-pro-orchestrator-neon', 'claude-sonnet-5-5-medium', 'claude-opus-5-5-medium', 'claude-sonnet-5-5-low'];
  const q = (gw, g5, cw, c5) => ({ groups: [
    { name: 'Gemini Models', buckets: [{ label: 'Weekly limit', pct: gw }, { label: '5h limit', pct: g5 }] },
    { name: 'Claude and GPT models', buckets: [{ label: 'Weekly limit', pct: cw }, { label: '5h limit', pct: c5 }] },
  ] });
  const base = { available, externalModels: ['opencode/deepseek-free'], ollamaModels: ['qwen3:8b'], ladder };

  let p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(80, 80, 80, 80) });
  assert.deepStrictEqual([p.kind, p.model], ['agy', 'gemini-4-hydrogen-medium']);
  // Gemini semanal bajo 30 %: pasa a Claude.
  p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(29, 90, 80, 80) });
  assert.deepStrictEqual([p.tier, p.model], ['claude', 'claude-sonnet-5-5-medium']);
  assert.ok(/semanal en 29/.test(p.reason), p.reason);
  // Pesado elige el modelo pesado de la familia.
  p = choose({ ...base, wanted: '', task: 'heavy', quota: q(10, 90, 80, 80) });
  assert.strictEqual(p.model, 'claude-opus-5-5-medium');
  // Sin Gemini ni Claude: código y navegador van a opencode; Ollama no recibe navegador.
  p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(0, 50, 50, 0) });
  assert.deepStrictEqual([p.kind, p.model], ['opencode', 'opencode/deepseek-free']);
  p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'chat', text: 'entra a la página de Google Cloud', quota: q(0, 50, 50, 0) });
  assert.strictEqual(p.kind, 'opencode');
  p = choose({ ...base, externalModels: [], wanted: 'gemini-4-hydrogen-medium', task: 'media', quota: q(0, 50, 50, 0) });
  assert.strictEqual(p.kind, null);
  assert.ok(/navegador/.test(p.reason));
  // Un modelo de opencode pedido para algo con navegador se respeta: usa browser-ctl desde su terminal.
  p = choose({ ...base, wanted: 'opencode/deepseek-free', task: 'research', quota: q(80, 80, 80, 80) });
  assert.strictEqual(p.tier, 'opencode');
  // Ollama queda al final y con prefijo.
  p = choose({ ...base, externalModels: [], wanted: '', task: 'summary', quota: q(0, 0, 0, 0) });
  assert.deepStrictEqual([p.kind, p.model], ['ollama', 'ollama:qwen3:8b']);
  // Claude Code va al final: solo si todo lo anterior falla y su cuota supera el mínimo (50 %).
  const cc = (pct) => ({ groups: [...q(0, 0, 0, 0).groups, { name: 'Claude Code', buckets: [{ label: 'Weekly limit', pct }, { label: '5h limit', pct }] }] });
  const none = { ...base, externalModels: [], ollamaModels: [] };
  p = choose({ ...none, wanted: '', task: 'code', quota: cc(80) });
  assert.deepStrictEqual([p.kind, p.model], ['claude', 'claude-code']);
  assert.strictEqual(choose({ ...none, wanted: '', task: 'code', quota: cc(40) }).kind, null);
  assert.strictEqual(choose({ ...none, wanted: '', task: 'media', quota: cc(80) }).kind, null);
  assert.strictEqual(tierOf('claude-code', ladder).id, 'claudecode');
  // Sin datos de cuota (otro PC sin agy): se respeta lo pedido; sin modelos de agy, baja a opencode.
  p = choose({ ...base, available: [], wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: null });
  assert.strictEqual(p.kind, 'opencode');
  // Familia marcada sin cuota se salta aunque el medidor diga lo contrario.
  markExhausted('gemini', 1000, 0);
  p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(90, 90, 90, 90), now: 500 });
  assert.strictEqual(p.tier, 'claude');
  p = choose({ ...base, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(90, 90, 90, 90), now: 2000 });
  assert.strictEqual(p.tier, 'gemini');
  // OpenRouter es su propio peldaño: con opencode gratis agotado, la tarea (incluso con navegador) pasa a OpenRouter.
  const withOr = { ...base, externalModels: ['opencode/deepseek-free', 'openrouter/nvidia/x:free'] };
  markExhausted('opencode', 1000, 0);
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'media', quota: q(0, 0, 0, 0), now: 500 });
  assert.deepStrictEqual([p.tier, p.model], ['openrouter', 'openrouter/nvidia/x:free']);
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(0, 0, 0, 0), now: 2000 });
  assert.deepStrictEqual([p.tier, p.model], ['opencode', 'opencode/deepseek-free']);
  assert.strictEqual(tierOf('openrouter/nvidia/x:free', ladder).id, 'openrouter');
  // Ahorro: chat/resumen/rutina sin navegador va a Groq/opencode (o Ollama si no hay externos) aunque Gemini tenga cuota.
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'chat', text: 'explícame qué es una SpA', quota: q(90, 90, 90, 90), now: 5000, preferCheap: true });
  assert.deepStrictEqual([p.tier, p.cheap], ['opencode', true]);
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'routine', text: 'resume el estado del día', quota: q(90, 90, 90, 90), now: 5000, preferCheap: true });
  assert.deepStrictEqual([p.tier, p.cheap], ['opencode', true]);
  p = choose({ ...base, externalModels: [], wanted: 'gemini-4-hydrogen-medium', task: 'summary', text: 'resume este texto', quota: q(90, 90, 90, 90), now: 5000, preferCheap: true });
  assert.deepStrictEqual([p.tier, p.cheap], ['ollama', true]);
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'chat', text: 'abre la página de Google', quota: q(90, 90, 90, 90), now: 5000, preferCheap: true });
  assert.strictEqual(p.tier, 'gemini');
  p = choose({ ...withOr, wanted: 'gemini-4-hydrogen-medium', task: 'code', quota: q(90, 90, 90, 90), now: 5000, preferCheap: true });
  assert.strictEqual(p.tier, 'gemini');
  assert.ok(!needsBrowser('code', 'arregla la función que abre el archivo'));
  assert.ok(needsBrowser('chat', 'abre la página de Google'));
  assert.ok(needsBrowser('chat', 'https://www.instagram.com/alguien'));
  assert.notStrictEqual(choose({ ...base, externalModels: [], wanted: '', task: 'code', quota: q(0, 0, 0, 0) }).kind, 'ollama', 'código nunca a Ollama');
  assert.strictEqual(tierOf('ollama:qwen3:8b', ladder).id, 'ollama');
  assert.strictEqual(status({ ...base, quota: q(0, 0, 90, 90) })[0].ready, false);
  // Modelo por rol (C4)
  assert.strictEqual(roleOf({ owner: 'inspector', title: 'x' }), 'review');
  assert.strictEqual(roleOf({ owner: 'corvy', title: 'Diseña la base de datos de reservas' }), 'architecture');
  assert.strictEqual(roleOf({ owner: 'corvy', title: 'Crea el componente de login' }), 'code');
  assert.strictEqual(roleOf({ owner: 'ask', title: 'Revisa que el build pase' }), 'review');
  assert.strictEqual(policyFor({ owner: 'archi', title: 'x' }, { ladder: DEFAULT }).task, 'heavy');
  assert.strictEqual(policyFor({ owner: 'corvy', title: 'Crea la página' }, { ladder: DEFAULT }).task, null);
  const cross = policyFor({ owner: 'inspector', title: 'Revisión final' }, { ladder: DEFAULT, writerModel: 'gemini-4-hydrogen-medium', totalSteps: 8 });
  assert.strictEqual(cross.wanted, 'claude-opus-5-5-medium', 'revisión cruzada con otra familia');
  assert.strictEqual(policyFor({ owner: 'inspector', title: 'Revisión' }, { ladder: DEFAULT, writerModel: 'gemini-4-hydrogen-medium', totalSteps: 3 }).wanted, '', 'misión chica: sin revisión cruzada');
  assert.strictEqual(policyFor({ owner: 'inspector', title: 'R' }, { ladder: { ...DEFAULT, roles: { review: 'auto', crossReview: false } } }).task, null, 'configurable');
  console.log('OK ladder.js');
}

