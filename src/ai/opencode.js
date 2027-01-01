/**
 * Corvy — Modelos externos vía opencode (https://opencode.ai). Sirve para delegar sin gastar la cuota de
 * la familia Gemini de agy, y como respaldo cuando agy responde "quota reached".
 *
 * Modelos: los gratuitos de opencode (`opencode/...-free`, sin clave) y los de cualquier proveedor del
 * catálogo models.dev (OpenRouter, Groq, NVIDIA, Google, etc.) cuyo clave se cargue en el panel
 * (IA > Proveedores de modelos). Las claves se guardan en el archivo de opencode
 * (~/.local/share/opencode/auth.json) y nunca se devuelven al panel ni se registran.
 *
 *   const oc = require('./opencode');
 *   const r = await oc.run('opencode/deepseek-v4.1-flash-free', 'instrucción', { cwd });
 *   // r = { ok, text, error, ms, model, usage }
 */
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'llm-providers.json');
const AUTH_FILE = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json');

// Respaldo por defecto: modelos gratuitos de opencode, sin clave. El panel puede cambiar el orden.
// Probados el 2026-11-26: responden y usan la terminal (browser-ctl). deepseek-v4.1-flash, mimo-v2.6-flash
// y nemotron-3.5-super-vl no respondían; los que caigan después los salta IDLE_MS solo.
// En orden de cómo resolvieron "¿cuántas pestañas tengo abiertas?" usando browser-ctl. nemotron-lightning
// responde rápido pero no usa la terminal sin un comando explícito: va al final.
const DEFAULT_MODELS = [
  'opencode/hy4-flash-free',
  'opencode/big-pickle',
  'opencode/iceman-free',
  'opencode/beam-free',
  'opencode/seaglass-alpha-free',
  'opencode/nemotron-3.5-lightning-free',
];
// Un modelo caído no emite nada: sin un solo evento en este tiempo se corta y pasa al siguiente.
// Un trabajo largo emite eventos en cada paso, así que no lo corta.
const IDLE_MS = 90 * 1000;

// Proveedores que ofrece el panel (id = el de models.dev/opencode). "free" resume su plan gratis según su web
// al 2026-11-25; puede cambiar. Cualquier otro id del catálogo se puede agregar a mano desde el panel.
const PROVIDERS = [
  { id: 'openrouter', label: 'OpenRouter', keyUrl: 'https://openrouter.ai/keys', free: 'Modelos con sufijo :free: 50 pedidos al día (1.000 si cargas US$10). Más de 300 modelos de pago.' },
  { id: 'nvidia', label: 'NVIDIA NIM', keyUrl: 'https://build.nvidia.com', free: 'Unos 40 modelos gratis para prototipos.' },
  { id: 'groq', label: 'Groq', keyUrl: 'https://console.groq.com/keys', free: 'Plan gratis sin tarjeta, con límite por minuto y por día. Muy rápido.' },
  { id: 'google', label: 'Google Gemini (AI Studio)', keyUrl: 'https://aistudio.google.com/apikey', free: 'Nivel gratis en modelos Flash; Google usa esos datos para mejorar sus productos.' },
  { id: 'cerebras', label: 'Cerebras', keyUrl: 'https://cloud.cerebras.ai', free: 'Prueba gratis; revisa sus condiciones vigentes.' },
  { id: 'mistral', label: 'Mistral', keyUrl: 'https://console.mistral.ai/api-keys', free: 'Plan de prueba con límites; revisa sus condiciones.' },
  { id: 'zai', label: 'Z.ai (GLM)', keyUrl: 'https://z.ai/manage-apikey/apikey-list', free: 'Algunos modelos GLM Flash gratis.' },
  { id: 'deepseek', label: 'DeepSeek', keyUrl: 'https://platform.deepseek.com/api_keys', free: 'De pago, muy barato.' },
  { id: 'togetherai', label: 'Together AI', keyUrl: 'https://api.together.ai/settings/api-keys', free: 'De pago; algún modelo gratis.' },
  { id: 'huggingface', label: 'Hugging Face', keyUrl: 'https://huggingface.co/settings/tokens', free: 'Crédito mensual pequeño gratis.' },
  { id: 'requesty', label: 'Requesty', keyUrl: 'https://app.requesty.ai/api-keys', free: 'Enrutador de modelos; algunos gratis.' },
  { id: 'moonshotai', label: 'Moonshot (Kimi)', keyUrl: 'https://platform.moonshot.ai/console/api-keys', free: 'De pago.' },
  { id: 'xai', label: 'xAI (Grok)', keyUrl: 'https://console.x.ai', free: 'De pago.' },
  { id: 'openai', label: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys', free: 'De pago.' },
  { id: 'anthropic', label: 'Anthropic (Claude)', keyUrl: 'https://console.anthropic.com/settings/keys', free: 'De pago.' },
];

// Errores de cuota o límite de uso que justifican pasar a otro proveedor.
const QUOTA_RE = /quota reached|upgrade your subscription|resource[_ ]exhausted|rate.?limit|too many requests|\b429\b/i;
const isQuotaError = (r) => !!r && !r.ok && QUOTA_RE.test(`${r.error || ''} ${r.text || ''}`);
// "proveedor/modelo" (los ids de agy no llevan barra).
const isExternalModel = (t) => typeof t === 'string' && /^[a-z0-9][a-z0-9.-]*\/\S+$/i.test(t);
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

function binary() {
  const exe = path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
  return fs.existsSync(exe) ? exe : 'opencode';
}

// ---------------------------------------------------------------------------------------------- ajustes
function readSettings() {
  const s = readJson(SETTINGS_FILE, {});
  return { fallbackModels: Array.isArray(s.fallbackModels) ? s.fallbackModels.filter(isExternalModel) : [], extraProviders: Array.isArray(s.extraProviders) ? s.extraProviders.filter((id) => PROVIDER_ID_RE.test(id)) : [] };
}
function saveSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writeFileAtomic(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
function configuredModels() {
  const fromPanel = readSettings().fallbackModels;
  if (fromPanel.length) return fromPanel;
  const fromEnv = (process.env.CORVY_OPENCODE_MODELS || '').split(',').map((s) => s.trim()).filter(isExternalModel);
  return fromEnv.length ? fromEnv : DEFAULT_MODELS;
}

// ------------------------------------------------------------------------------------------- salud
/*
 * Salud de cada modelo, sacada de las corridas reales (sin pedidos extra): los que fallaron hace poco
 * van al final de la lista; recheck() los vuelve a probar cada tanto con un "OK".
 * No cuentan: falta de cupo (los gratuitos de opencode comparten uno, no es culpa del modelo) ni Detener.
 */
const HEALTH_FILE = path.join(DATA_DIR, 'opencode-health.json');
const BAD_FOR_MS = 3 * 60 * 60 * 1000;
const readHealth = () => readJson(HEALTH_FILE, {});
function recordHealth(r) {
  if (!r?.model || isQuotaError(r) || r.error === 'Detenido por el usuario.') return;
  const health = readHealth();
  health[r.model] = { ok: !!r.ok, ms: r.ms, at: Date.now(), ...(r.ok ? {} : { error: String(r.error || '').slice(0, 160) }) };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeFileAtomic(HEALTH_FILE, JSON.stringify(health, null, 2), 'utf8');
  } catch {}
}
const failingNow = (h, now) => !!h && !h.ok && now - h.at < BAD_FOR_MS;

/** Modelos de respaldo en el orden configurado, con los que fallaron en las últimas 3 h al final. */
function fallbackModels(now = Date.now()) {
  const health = readHealth();
  const list = configuredModels();
  return [...list.filter((m) => !failingNow(health[m], now)), ...list.filter((m) => failingNow(health[m], now))];
}

/** Vuelve a probar, de a uno, los modelos que estaban fallando (un "OK" cada uno). */
async function recheck() {
  const health = readHealth();
  const now = Date.now();
  for (const model of configuredModels()) {
    const h = health[model];
    if (h && !h.ok && now - h.at >= BAD_FOR_MS) await run(model, 'Responde solo: OK', { idleMs: 40 * 1000, timeoutMs: 60 * 1000 });
  }
}

// ------------------------------------------------------------------------------------ proveedores y claves
function providers() {
  const auth = readJson(AUTH_FILE, {});
  const known = new Set(PROVIDERS.map((p) => p.id));
  const extra = readSettings().extraProviders.filter((id) => !known.has(id)).map((id) => ({ id, label: id, keyUrl: '', free: 'Agregado a mano.' }));
  return [...PROVIDERS, ...extra].map((p) => ({ ...p, connected: !!auth[p.id] }));
}
/** Guarda la clave en el archivo de opencode (mismo formato que `opencode auth login`). No la devuelve. */
function setKey(providerId, key) {
  const id = String(providerId || '').trim().toLowerCase();
  const k = String(key || '').trim();
  if (!PROVIDER_ID_RE.test(id)) throw new Error('Proveedor no válido.');
  if (k.length < 10 || k.length > 500 || /\s/.test(k)) throw new Error('La clave no tiene un formato válido.');
  const auth = readJson(AUTH_FILE, {});
  auth[id] = { type: 'api', key: k };
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  writeFileAtomic(AUTH_FILE, JSON.stringify(auth, null, 2), { encoding: 'utf8', mode: 0o600 });
  if (!PROVIDERS.some((p) => p.id === id)) saveSettings({ extraProviders: [...new Set([...readSettings().extraProviders, id])] });
  modelsCache = { at: 0, list: [] };
}
function removeKey(providerId) {
  const id = String(providerId || '').trim().toLowerCase();
  const auth = readJson(AUTH_FILE, {});
  delete auth[id];
  writeFileAtomic(AUTH_FILE, JSON.stringify(auth, null, 2), { encoding: 'utf8', mode: 0o600 });
  modelsCache = { at: 0, list: [] };
}

// ----------------------------------------------------------------------------------------------- modelos
let modelsCache = { at: 0, list: [] };
/** Modelos que opencode puede usar ahora (gratuitos + proveedores con clave). Cache de 10 minutos. */
function listModels(force = false) {
  if (!force && modelsCache.list.length && Date.now() - modelsCache.at < 10 * 60 * 1000) return Promise.resolve(modelsCache);
  return new Promise((resolve) => {
    execFile(binary(), ['models'], { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      const list = String(stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(isExternalModel);
      if (list.length) modelsCache = { at: Date.now(), list };
      resolve(list.length ? modelsCache : { at: Date.now(), list: [], error: err ? err.message : 'opencode no devolvió modelos' });
    });
  });
}

// ------------------------------------------------------------------------------------------------ llamadas
/** Una llamada a un modelo de opencode. Nunca lanza: devuelve { ok:false, error } si falla. */
// Corridas en curso por chat, para que el botón Detener del panel también pare opencode.
const running = new Map();
const stopped = new Set();
/** Detiene la corrida de opencode de ese chat y las de respaldo que vendrían. true si había una. */
function stop(chatId) {
  const child = chatId && running.get(chatId);
  if (!child) return false;
  stopped.add(chatId);
  execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  return true;
}

// La misma guardia que usa agy, como plugin de opencode.
const GUARD_PLUGIN = require('url').pathToFileURL(path.join(__dirname, 'opencode-guard.mjs')).href;

/** `userOrder`: lo que escribió el usuario; autoriza lo delicado (ver guard.js). Sin él se deduce del prompt. */
function run(model, prompt, { cwd, timeoutMs = 10 * 60 * 1000, idleMs = IDLE_MS, chatId = null, userOrder = null } = {}) {
  const started = Date.now();
  // Prompts largos van en un archivo adjunto: la línea de comandos de Windows corta cerca de 32 mil caracteres.
  let tmp = null;
  // Con los errores en stderr se ve al instante "Free usage limit reached", que opencode si no reintenta callado.
  const args = ['run', '-m', model, '--format', 'json', '--print-logs', '--log-level', 'ERROR'];
  if (cwd) args.push('--dir', cwd);
  if (prompt.length > 6000) {
    tmp = path.join(os.tmpdir(), `corvy-oc-${process.pid}-${Date.now()}.md`);
    fs.writeFileSync(tmp, prompt, 'utf8');
    args.push('-f', tmp, '--', 'Sigue al pie de la letra las instrucciones del archivo adjunto y responde.');
  } else {
    args.push('--', prompt);
  }
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    // stdin cerrado: con una tubería abierta opencode se queda esperando leer el mensaje por ahí.
    /*
     * Más rápido y liviano: sin las skills de ~/.claude (Corvy ya da sus instrucciones; eran ~10 mil tokens
     * por llamada) y sin la copia git de la carpeta que opencode saca para deshacer (lenta en proyectos grandes).
     */
    const env = { ...process.env, ...require('../projects/git-auth').gitEnv(), OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_CONFIG_CONTENT: JSON.stringify({ snapshot: false, plugin: [GUARD_PLUGIN] }),
      CORVY_AGENT: '1', CORVY_USER_ORDER: (userOrder ?? require('./guard').userOrder(prompt)).slice(0, 4000),
      CORVY_ASKED: userOrder == null ? require('./guard').askedQuestion(prompt) : '' };
    // OpenRouter sin crédito cargado rechaza los 32 mil tokens de respuesta que pide opencode por defecto
    // ("requires more credits, or fewer max_tokens"); con 6 mil responde y alcanza para lo que pide Corvy.
    if (model.startsWith('openrouter/')) env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX = '6000';
    const child = spawn(binary(), args, { cwd: cwd || os.homedir(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    if (chatId) running.set(chatId, child);
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(idle);
      if (chatId && running.get(chatId) === child) running.delete(chatId);
      if (tmp) fs.rm(tmp, { force: true }, () => {});
      const result = { model, ms: Date.now() - started, ...r };
      recordHealth(result);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, text: '', error: `opencode: sin respuesta en ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
    let idle;
    const resetIdle = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        child.kill();
        finish({ ok: false, text: '', error: `opencode: ${model} no respondió en ${Math.round(idleMs / 1000)} s` });
      }, idleMs);
    };
    resetIdle();
    child.stdout.on('data', (d) => { out += d; resetIdle(); });
    child.stderr.on('data', (d) => {
      err += d;
      // Sin cupo: no esperar IDLE_MS. El texto encaja en QUOTA_RE, así la escalera y el respaldo lo tratan como cuota.
      /*
       * Solo errores definitivos de la respuesta principal. Los del título de la sesión (agent=title, small=true)
       * no cuentan: con OpenRouter sin crédito el título falla y la respuesta llega igual. Una saturación
       * pasajera la reintenta opencode solo, con IDLE_MS de tope.
       */
      const main = err.split(/\r?\n/).filter((line) => !/agent=title|small=true/.test(line)).join('\n');
      const limit = /usage limit reached|insufficient.?(quota|credit)|requires more credits/i.exec(main);
      if (limit) {
        child.kill();
        finish({ ok: false, text: '', error: `opencode: ${model} sin cupo (quota reached: ${limit[0]})` });
      }
    });
    child.on('error', (e) => finish({ ok: false, text: '', error: `opencode no se pudo iniciar: ${e.message}` }));
    child.on('close', (code) => {
      const parsed = parseEvents(out);
      const text = parsed.text.trim();
      const error = parsed.error || (code !== 0 || !text ? (err.trim().split('\n').pop() || `opencode terminó con código ${code}`) : '');
      finish({ ok: !!text && !parsed.error, text, error, usage: parsed.usage });
    });
  });
}

/** Junta el texto y el uso de los eventos JSON (una línea por evento) de `opencode run --format json`. */
function parseEvents(stdout) {
  let text = '';
  let error = '';
  const usage = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0 };
  for (const line of String(stdout).split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'text' && ev.part?.text) text += ev.part.text;
    if (ev.type === 'error') error = ev.error?.data?.message || ev.error?.message || ev.message || 'error de opencode';
    const t = ev.part?.tokens;
    if (ev.type === 'step_finish' && t) {
      usage.input_tokens += t.input || 0;
      usage.output_tokens += t.output || 0;
      usage.thinking_tokens += t.reasoning || 0;
      usage.cache_read_tokens += t.cache?.read || 0;
    }
  }
  return { text, error, usage };
}

/**
 * Prueba los modelos de respaldo en orden hasta que uno responda.
 * opts.models: solo esos (p. ej. los de un peldaño de la escalera); opts.after: lo que ya falló antes.
 */
async function runFallback(prompt, opts = {}) {
  let last = opts.after || null;
  for (const model of opts.models || fallbackModels()) {
    if (opts.chatId && stopped.has(opts.chatId)) break;
    // Los gratuitos de opencode comparten un solo cupo: si uno dice "sin cupo", los demás gratuitos también.
    if (last && isQuotaError(last) && last.model.startsWith('opencode/') && model.startsWith('opencode/')) continue;
    last = await run(model, prompt, opts);
    if (last.ok) return last;
  }
  if (opts.chatId && stopped.delete(opts.chatId)) return { ok: false, text: '', error: 'Detenido por el usuario.' };
  return last || { ok: false, text: '', error: 'Sin modelos de respaldo configurados.' };
}

module.exports = {
  binary, run, runFallback, stop, isQuotaError, isExternalModel, parseEvents, QUOTA_RE, DEFAULT_MODELS,
  fallbackModels, configuredModels, recheck, readHealth, readSettings, saveSettings, providers, setKey, removeKey, listModels, PROVIDER_ID_RE,
};
