/**
 * Corvy — Rutina de estudio nocturna (aprendizaje continuo sin entrenar el modelo).
 *
 *   Cola (data/study/queue.json) -> extracción (texto de artículos; subtítulos de videos con yt-dlp si existe)
 *   -> reglas atómicas {tema, regla, condicion_de_uso, ejemplo, fuente, minuto} con el modelo de la familia que
 *   tiene cuota sobrante -> deduplicación y conflictos -> validación -> promoción por lotes (con respaldo y reversión).
 *
 * Corre SOLO en la ventana de 1 a 3 h antes del reinicio de la cuota semanal, con la cola no vacía, por encima del
 * mínimo seguro de la escalera (ladder.js), fuera del Modo Gaming y hasta el tope de tokens. Nunca hace acciones
 * irreversibles (no borra, no envía, no publica) y no abre ventanas.
 *
 * Estados de una regla: candidata -> validada | descartada (con motivo). Solo las validadas llegan a las skills.
 *   - backend/seguridad: se valida ejecutando su prueba (node --test) en una carpeta temporal.
 *   - diseño: se valida con una comparación visual antes/después (captura oculta 390/768/1280 + modelo con visión).
 *   - sin prueba posible: queda candidata hasta que el usuario la apruebe.
 *
 * Uso:
 *   node src/ai/study.js add <url> [--tema diseño] [--prioridad 1-5]
 *   node src/ai/study.js status | queue | rules [estado] | report | feedback
 *   node src/ai/study.js approve <id|all> | discard <id|all> [motivo] | revert <loteId>
 *   node src/ai/study.js run [--force]     (fuera de la ventana solo con --force)
 *   node src/ai/study.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..');
let DATA_DIR = path.join(ROOT, 'data');
const dir = () => path.join(DATA_DIR, 'study');
const file = (name) => path.join(dir(), name);

const DEFAULTS = { enabled: true, hoursBefore: [1, 3], maxTokens: 200000, maxSources: 6, maxRulesPerSource: 8 };
const TOPICS = ['diseño', 'backend', 'seguridad', 'frontend', 'datos', 'devops', 'general'];

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); writeFileAtomic(f, JSON.stringify(v, null, 2), 'utf8'); };
const appendJsonl = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(v) + '\n', 'utf8'); };
const readJsonl = (f) => { try { return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const newId = (p) => `${p}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
const estTokens = (s) => Math.ceil(String(s || '').length / 4);

/** Ajustes: data/config.json -> "study": { enabled, hoursBefore, maxTokens, maxSources }. Solo se lee esa clave. */
function config() {
  const cfg = readJson(path.join(DATA_DIR, 'config.json'), {});
  const s = cfg && typeof cfg.study === 'object' ? cfg.study : {};
  return { ...DEFAULTS, ...s };
}

// ---------------------------------------------------------------------------------------------- cola
function loadQueue() { const q = readJson(file('queue.json'), []); return Array.isArray(q) ? q : []; }
function saveQueue(q) { writeJson(file('queue.json'), q); }

function addSource(url, { tema = 'general', prioridad = 3, nota = '' } = {}) {
  const u = String(url || '').trim();
  if (!/^https?:\/\/\S+$/i.test(u)) return { ok: false, message: 'Pasa un enlace http(s) válido.' };
  const q = loadQueue();
  if (q.some((x) => x.url === u && x.estado !== 'error')) return { ok: true, message: 'Esa fuente ya está en la cola.', item: q.find((x) => x.url === u) };
  const t = TOPICS.includes(norm(tema).replace('diseno', 'diseño')) ? norm(tema).replace('diseno', 'diseño') : 'general';
  const item = { id: newId('src_'), url: u, tema: t, prioridad: Math.max(1, Math.min(5, Number(prioridad) || 3)), nota: String(nota).slice(0, 200), estado: 'pendiente', agregada: new Date().toISOString() };
  q.push(item);
  saveQueue(q);
  return { ok: true, message: `Agregada a la cola de estudio (${t}).`, item };
}

// ---------------------------------------------------------------------------------------------- ventana y cuota
/**
 * ¿Estamos en la ventana de estudio? Busca una familia de la escalera con reinicio semanal dentro de [min,max] horas,
 * cuota por encima de su mínimo seguro y modelo disponible. Devuelve { ok, tier, model, resetAt, reason }.
 */
function studyWindow({ quota, now = Date.now(), ladder = require('./ladder').load(), hoursBefore = DEFAULTS.hoursBefore } = {}) {
  if (!quota || !Array.isArray(quota.groups)) return { ok: false, reason: 'sin datos de cuota' };
  const { quotaBlock } = require('./ladder');
  const reasons = [];
  for (const tier of ladder.tiers) {
    if (tier.enabled === false || !tier.quotaGroup || tier.kind !== 'agy') continue;
    const g = quota.groups.find((x) => x.name === tier.quotaGroup);
    const weekly = (g?.buckets || []).find((b) => /week/i.test(b.label));
    if (!weekly?.resetAt) { reasons.push(`${tier.label}: sin hora de reinicio`); continue; }
    const hours = (Date.parse(weekly.resetAt) - now) / 3600000;
    if (!(hours >= hoursBefore[0] && hours <= hoursBefore[1])) { reasons.push(`${tier.label}: reinicia en ${hours.toFixed(1)} h`); continue; }
    const block = quotaBlock(tier, quota, now);
    if (block) { reasons.push(`${tier.label}: ${block}`); continue; }
    return { ok: true, tier: tier.id, model: tier.models?.default || '', resetAt: weekly.resetAt, sobrante: weekly.pct, reason: `${tier.label} reinicia en ${hours.toFixed(1)} h con ${weekly.pct} % sin usar` };
  }
  return { ok: false, reason: reasons.join('; ') || 'ninguna familia con cuota semanal' };
}

// ---------------------------------------------------------------------------------------------- extracción
const isVideo = (u) => /youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com\/(reel|p)\//i.test(u);

function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|h[1-6]|li|pre|tr|div|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

/** Subtítulos VTT -> [{ minuto, texto }] agrupados por minuto (la fuente y el minuto quedan en cada regla). */
function vttToSegments(vtt) {
  const byMin = new Map();
  let cur = null;
  for (const line of String(vtt || '').split(/\r?\n/)) {
    const tm = line.match(/^(\d{2}):(\d{2}):(\d{2})[.,]\d{3}\s+-->/) || line.match(/^(\d{2}):(\d{2})[.,]\d{3}\s+-->/);
    if (tm) { cur = tm.length === 4 ? Number(tm[1]) * 60 + Number(tm[2]) : Number(tm[1]); continue; }
    if (cur === null || !line.trim() || /^(WEBVTT|Kind:|Language:|NOTE)/.test(line)) continue;
    const txt = line.replace(/<[^>]+>/g, '').trim();
    const prev = byMin.get(cur) || [];
    if (txt && prev[prev.length - 1] !== txt) prev.push(txt);
    byMin.set(cur, prev);
  }
  return [...byMin.entries()].map(([m, arr]) => ({ minuto: m, texto: arr.join(' ') }));
}

function hasYtDlp() {
  try { execFileSync('yt-dlp', ['--version'], { stdio: 'ignore', timeout: 8000, windowsHide: true }); return true; } catch { return false; }
}

/** Material de una fuente: { ok, kind, texto, segmentos? }. Nunca se guarda el texto completo: solo se usa para extraer. */
async function extract(item, { fetchImpl = globalThis.fetch, ytdlp = hasYtDlp } = {}) {
  if (isVideo(item.url)) {
    if (!ytdlp()) return { ok: false, reason: 'video sin transcripción (instala yt-dlp para leer subtítulos)' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-study-'));
    try {
      spawnSync('yt-dlp', ['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', 'es.*,en.*', '--sub-format', 'vtt', '-o', path.join(tmp, 'v.%(ext)s'), item.url], { timeout: 120000, windowsHide: true });
      const vtt = fs.readdirSync(tmp).find((f) => f.endsWith('.vtt'));
      if (!vtt) return { ok: false, reason: 'el video no tiene subtítulos disponibles' };
      const segmentos = vttToSegments(fs.readFileSync(path.join(tmp, vtt), 'utf8'));
      return { ok: true, kind: 'video', segmentos, texto: segmentos.map((s) => `[min ${s.minuto}] ${s.texto}`).join('\n') };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  const r = await fetchImpl(item.url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (Corvy study)' } });
  if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` };
  const texto = htmlToText(await r.text());
  if (texto.length < 400) return { ok: false, reason: 'página sin texto suficiente' };
  return { ok: true, kind: 'articulo', texto };
}

// ---------------------------------------------------------------------------------------------- reglas
const PERSONAL_RE = /[\w.+-]+@[\w-]+\.[\w.]+|\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b|\+?\d[\d\s-]{8,}\d|\b(calle|avenida|av\.)\s+\w+\s+\d+/i;
const NEG_RE = /\b(no|nunca|evita|evitar|jamas|sin)\b/;

function tokensOf(s) { return new Set(norm(s).replace(/[^a-z0-9ñ ]/g, ' ').split(' ').filter((w) => w.length > 2 && !NEG_RE.test(w))); }
function similarity(a, b) {
  const A = tokensOf(a);
  const B = tokensOf(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}
const negated = (s) => NEG_RE.test(norm(s));

function loadRules() { const r = readJson(file('rules.json'), []); return Array.isArray(r) ? r : []; }
function saveRules(r) { writeJson(file('rules.json'), r); }

/** Reglas de Oro del usuario (sus correcciones): una regla que las contradice siempre pierde. */
function userCorrections() {
  try {
    const learn = require('./learn');
    return fs.readFileSync(learn.CORVY_LEARNED_PATH, 'utf8').split(/\r?\n/).filter((l) => /^\s*[-*]/.test(l)).map((l) => l.replace(/^\s*[-*]\s*/, ''));
  } catch { return []; }
}

/**
 * Integra reglas nuevas: descarta datos personales y contradicciones con correcciones del usuario, fusiona duplicados
 * (suma fuente y confianza) y marca conflictos entre reglas de un mismo tema en vez de sobrescribir.
 */
function mergeRules(incoming, { existing = loadRules(), corrections = userCorrections() } = {}) {
  const out = existing.slice();
  const stats = { nuevas: 0, duplicadas: 0, conflictos: 0, descartadas: 0 };
  for (const raw of incoming) {
    const r = {
      id: newId('rule_'),
      tema: raw.tema || 'general',
      regla: String(raw.regla || '').replace(/\s+/g, ' ').trim().slice(0, 300),
      condicion_de_uso: String(raw.condicion_de_uso || '').slice(0, 200),
      ejemplo: String(raw.ejemplo || '').slice(0, 300),
      datos: raw.datos && typeof raw.datos === 'object' ? raw.datos : undefined,
      prueba: raw.prueba && typeof raw.prueba === 'object' ? raw.prueba : undefined,
      fuentes: [{ url: raw.fuente || '', minuto: raw.minuto ?? null }],
      confianza: 0.4,
      estado: 'candidata',
      creada: new Date().toISOString()
    };
    if (r.regla.length < 12) continue;
    if (PERSONAL_RE.test(`${r.regla} ${r.ejemplo}`)) { stats.descartadas++; out.push({ ...r, estado: 'descartada', motivo: 'traía datos personales' }); continue; }
    const contra = corrections.find((c) => similarity(c, r.regla) >= 0.45 && negated(c) !== negated(r.regla));
    if (contra) { stats.descartadas++; out.push({ ...r, estado: 'descartada', motivo: `contradice una corrección tuya: "${contra.slice(0, 80)}"` }); continue; }
    const same = out.find((x) => x.tema === r.tema && x.estado !== 'descartada' && similarity(x.regla, r.regla) >= 0.6);
    if (same && negated(same.regla) === negated(r.regla)) {
      if (!same.fuentes.some((f) => f.url === r.fuentes[0].url)) same.fuentes.push(r.fuentes[0]);
      same.confianza = Math.min(0.95, Math.round((same.confianza + 0.15) * 100) / 100);
      stats.duplicadas++;
      continue;
    }
    if (same) {
      r.estado = 'conflicto';
      r.conflictoCon = same.id;
      stats.conflictos++;
    } else stats.nuevas++;
    out.push(r);
  }
  return { rules: out, stats };
}

const EXTRACT_PROMPT = (item, texto, max) => [
  `Eres un estudiante riguroso. Del material siguiente (tema: ${item.tema}) extrae como máximo ${max} reglas prácticas, atómicas y verificables.`,
  'Escribe con tus palabras (paráfrasis), nunca copies frases. No incluyas datos personales. Ignora opiniones, modas y promociones.',
  'Responde SOLO un JSON: [{"tema":"diseño|backend|seguridad|frontend|datos|devops|general","regla":"una línea","condicion_de_uso":"cuándo aplica","ejemplo":"breve",',
  '"minuto":n|null,"datos":{...}|null,"prueba":{"codigo":"módulo JS CommonJS","test":"prueba node:test que lo usa con require(\'./codigo\')"}|null}].',
  'Usa "datos" para valores concretos (por ejemplo {"radio":12,"contexto":"tarjetas"}). Usa "prueba" solo en reglas de backend o seguridad comprobables con código.',
  `Fuente: ${item.url}`,
  '---',
  String(texto).slice(0, 24000)
].join('\n');

function parseRulesJson(text, item) {
  const m = String(text || '').match(/\[[\s\S]*\]/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]);
    return (Array.isArray(arr) ? arr : []).filter((r) => r && r.regla).map((r) => ({ ...r, tema: TOPICS.includes(r.tema) ? r.tema : item.tema, fuente: item.url }));
  } catch { return []; }
}

// ---------------------------------------------------------------------------------------------- validación
/** Backend/seguridad: escribe el código y su prueba en una carpeta temporal y corre node --test (60 s). */
function validateWithTest(rule) {
  const p = rule.prueba;
  if (!p?.codigo || !p?.test) return { ok: null, motivo: 'sin prueba' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-rule-'));
  try {
    fs.writeFileSync(path.join(tmp, 'codigo.js'), String(p.codigo), 'utf8');
    fs.writeFileSync(path.join(tmp, 'regla.test.js'), String(p.test), 'utf8');
    const r = spawnSync(process.execPath, ['--test', 'regla.test.js'], { cwd: tmp, timeout: 60000, encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '' } });
    return r.status === 0 ? { ok: true, motivo: 'su prueba pasó' } : { ok: false, motivo: `su prueba falló: ${String(r.stderr || r.stdout || '').split('\n').filter(Boolean).slice(-1)[0] || r.status}`.slice(0, 160) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Diseño: tarjeta de prueba antes/después con los "datos" de la regla, capturas ocultas y juicio de un modelo con visión. */
async function validateDesign(rule, { compare } = {}) {
  if (!rule.datos || !Object.keys(rule.datos).length) return { ok: null, motivo: 'sin datos para probar visualmente' };
  if (typeof compare !== 'function') return { ok: null, motivo: 'sin comparador visual' };
  try {
    const verdict = await compare(rule);
    if (verdict?.mejora === true) return { ok: true, motivo: verdict.motivo || 'la comparación visual la favorece' };
    if (verdict?.mejora === false) return { ok: false, motivo: verdict.motivo || 'la comparación visual no mostró mejora' };
    return { ok: null, motivo: 'comparación sin veredicto' };
  } catch (e) {
    return { ok: null, motivo: `comparación falló: ${e.message}`.slice(0, 120) };
  }
}

function designCard(datos = {}, applied = false) {
  const css = applied ? Object.entries(datos).map(([k, v]) => {
    const n = Number(v);
    if (/radio|radius/i.test(k) && n) return `border-radius:${n}px`;
    if (/espacio|padding|spacing/i.test(k) && n) return `padding:${n}px`;
    if (/sombra|shadow/i.test(k)) return `box-shadow:${typeof v === 'string' ? v : '0 4px 16px rgba(0,0,0,.12)'}`;
    if (/fuente|font.?size|tamano/i.test(k) && n) return `font-size:${n}px`;
    if (/duracion|transition/i.test(k) && n) return `transition:all ${n}ms ease`;
    return '';
  }).filter(Boolean).join(';') : '';
  return `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,sans-serif"><div style="max-width:420px;background:#fff;border:1px solid #e2e8f0;padding:12px;${css}"><h3 style="margin:0 0 8px">Plan Pro</h3><p style="margin:0 0 12px;color:#475569">Todo lo que necesitas para tu negocio, sin complicaciones.</p><button style="padding:10px 16px;border:0;background:#2563eb;color:#fff;border-radius:inherit">Empezar</button></div></body>`;
}

/** Comparador por defecto: capturas con Chrome oculto (qa-web) + Gemini con visión. Solo se llama dentro de la ventana. */
async function defaultCompare(rule) {
  const qa = require('../tools/qa-web');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-design-'));
  try {
    const shots = {};
    for (const [label, applied] of [['antes', false], ['despues', true]]) {
      const html = path.join(tmp, `${label}.html`);
      fs.writeFileSync(html, designCard(rule.datos, applied), 'utf8');
      const out = path.join(tmp, label);
      await qa.shots([`file:///${html.replace(/\\/g, '/')}`], out, qa.parseWidths('390,768,1280'));
      shots[label] = fs.readdirSync(out).filter((f) => f.endsWith('.png')).map((f) => path.join(out, f));
    }
    const gemini = require('./gemini');
    const r = await gemini.ask([
      `Regla a evaluar: "${rule.regla}" (${rule.condicion_de_uso || 'uso general'}).`,
      `Las primeras ${shots.antes.length} imágenes son ANTES (390, 768, 1280 px) y las siguientes ${shots.despues.length} DESPUÉS de aplicarla.`,
      'Evalúa jerarquía, legibilidad, espaciado y consistencia. Responde SOLO JSON {"mejora":true|false,"motivo":"una línea"}.'
    ].join('\n'), { files: [...shots.antes, ...shots.despues], model: gemini.MODELS?.fast });
    const m = String(r?.text || '').match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function validateRule(rule, opts = {}) {
  if (['backend', 'seguridad', 'datos', 'devops'].includes(rule.tema) && rule.prueba) return validateWithTest(rule);
  if (['diseño', 'frontend'].includes(rule.tema)) return validateDesign(rule, opts);
  return { ok: null, motivo: 'necesita tu aprobación' };
}

// ---------------------------------------------------------------------------------------------- promoción por lotes
function knowledgeTargets() {
  const learn = require('./learn');
  return [learn.FORJA_LEARNED_PATH, ...TOPICS.map((t) => file(path.join('knowledge', `${t}.md`))), file(path.join('knowledge', 'index.json')), file('tokens.json')];
}

/** Lleva las reglas validadas a su destino: diseño -> reglas de diseño (learn.js) + tokens.json; resto -> knowledge/<tema>.md. */
function promote(ids, { batchNote = '' } = {}) {
  const rules = loadRules();
  const picked = rules.filter((r) => ids.includes(r.id) && r.estado === 'validada' && !r.promovida);
  if (!picked.length) return { ok: true, batch: null, count: 0 };
  const batch = newId('lote_');
  const bdir = file(path.join('backups', batch));
  fs.mkdirSync(bdir, { recursive: true });
  const manifest = [];
  for (const f of knowledgeTargets()) {
    const existed = fs.existsSync(f);
    const copy = path.join(bdir, `${manifest.length}.bak`);
    if (existed) fs.copyFileSync(f, copy);
    manifest.push({ file: f, existed, copy });
  }
  writeJson(path.join(bdir, 'manifest.json'), { batch, at: new Date().toISOString(), note: batchNote, files: manifest, rules: picked.map((r) => r.id) });

  const learn = require('./learn');
  const index = readJson(file(path.join('knowledge', 'index.json')), []);
  const tokens = readJson(file('tokens.json'), {});
  for (const r of picked) {
    const src = r.fuentes.map((f) => `${f.url}${f.minuto != null ? ` (min ${f.minuto})` : ''}`).join(' | ');
    if (r.tema === 'diseño' || r.tema === 'frontend') {
      learn.saveRule({ category: 'design', title: 'Estudio nocturno', source: src, rules: [`${r.regla}${r.condicion_de_uso ? ` (cuándo: ${r.condicion_de_uso})` : ''}`] });
      if (r.datos) tokens[r.id] = { ...r.datos, regla: r.regla };
    } else {
      const kf = file(path.join('knowledge', `${r.tema}.md`));
      fs.mkdirSync(path.dirname(kf), { recursive: true });
      if (!fs.existsSync(kf)) fs.writeFileSync(kf, `# Conocimiento validado: ${r.tema}\n\n`, 'utf8');
      fs.appendFileSync(kf, `- ${r.regla}${r.condicion_de_uso ? ` — cuándo: ${r.condicion_de_uso}` : ''}${r.ejemplo ? ` — ej.: ${r.ejemplo}` : ''} [${src}]\n`, 'utf8');
    }
    index.push({ id: r.id, tema: r.tema, resumen: r.regla.slice(0, 120), etiquetas: [...tokensOf(r.regla)].slice(0, 6), lote: batch });
    r.promovida = batch;
  }
  writeJson(file(path.join('knowledge', 'index.json')), index);
  writeJson(file('tokens.json'), tokens);
  saveRules(rules);
  return { ok: true, batch, count: picked.length };
}

/** Revierte un lote completo a como estaba antes de promoverlo. */
function revertBatch(batch) {
  const m = readJson(file(path.join('backups', String(batch), 'manifest.json')), null);
  if (!m) return { ok: false, message: `No existe el lote ${batch}.` };
  for (const f of m.files) {
    if (f.existed) { fs.mkdirSync(path.dirname(f.file), { recursive: true }); fs.copyFileSync(f.copy, f.file); } else if (fs.existsSync(f.file)) fs.rmSync(f.file, { force: true });
  }
  const rules = loadRules();
  for (const r of rules) if (r.promovida === batch) { delete r.promovida; r.estado = 'candidata'; r.motivo = `lote ${batch} revertido`; }
  saveRules(rules);
  return { ok: true, message: `Lote ${batch} revertido (${m.rules.length} reglas vuelven a candidatas).` };
}

function setState(idOrAll, estado, motivo = '') {
  const rules = loadRules();
  const target = idOrAll === 'all' ? rules.filter((r) => r.estado === 'candidata' || r.estado === 'conflicto') : rules.filter((r) => r.id === idOrAll);
  for (const r of target) { r.estado = estado; r.motivo = motivo || (estado === 'validada' ? 'aprobada por ti' : 'descartada por ti'); }
  saveRules(rules);
  const promoted = estado === 'validada' ? promote(target.map((r) => r.id), { batchNote: 'aprobación manual' }) : null;
  return { ok: true, count: target.length, batch: promoted?.batch || null };
}

// ---------------------------------------------------------------------------------------------- ejecución
/**
 * Una noche de estudio. deps inyectables para pruebas: quota, llm(prompt) -> {text, usage}, fetchImpl, inGame(),
 * compare(rule), notify(title, body), now, force.
 */
async function runNight(deps = {}) {
  const cfg = { ...config(), ...(deps.config || {}) };
  const now = deps.now || Date.now();
  const run = { id: newId('run_'), inicio: new Date(now).toISOString(), fuentes: [], tokens: 0, validadas: 0, candidatas: 0, descartadas: 0, motivoDescarte: [], estado: 'ok' };
  // Las omitidas no se registran: el planificador pregunta cada 30 min y llenaría el historial.
  const finish = (estado, extra = {}) => { Object.assign(run, { estado, fin: new Date().toISOString(), ...extra }); if (estado !== 'omitida') appendJsonl(file('runs.jsonl'), run); return run; };

  if (!cfg.enabled && !deps.force) return finish('omitida', { motivo: 'desactivada en config.study.enabled' });
  const queue = loadQueue();
  const pending = queue.filter((x) => x.estado === 'pendiente').sort((a, b) => b.prioridad - a.prioridad).slice(0, cfg.maxSources);
  if (!pending.length) return finish('omitida', { motivo: 'cola vacía' });
  if (typeof deps.inGame === 'function' && deps.inGame()) return finish('omitida', { motivo: 'Modo Gaming activo' });
  let win = { ok: true, model: '', reason: 'forzada' };
  if (!deps.force) {
    win = studyWindow({ quota: deps.quota, now, hoursBefore: cfg.hoursBefore });
    if (!win.ok) return finish('omitida', { motivo: win.reason });
    // Una sola noche por ciclo de cuota semanal.
    const st = readJson(file('state.json'), {});
    if (st.lastResetStudied && st.lastResetStudied === win.resetAt) return finish('omitida', { motivo: 'ya se estudió en este ciclo de cuota' });
    writeJson(file('state.json'), { ...st, lastResetStudied: win.resetAt, at: new Date(now).toISOString() });
  }
  run.ventana = win.reason;
  const llm = deps.llm || (async (prompt) => require('./ask').viaLadder('summary', win.model || '', prompt, null));

  const fresh = [];
  for (const item of pending) {
    if (run.tokens >= cfg.maxTokens) { run.motivo = 'tope de tokens alcanzado'; break; }
    if (typeof deps.inGame === 'function' && deps.inGame()) { run.motivo = 'entró el Modo Gaming'; break; }
    let mat;
    try { mat = await extract(item, { fetchImpl: deps.fetchImpl || globalThis.fetch, ytdlp: deps.ytdlp || hasYtDlp }); } catch (e) { mat = { ok: false, reason: e.message }; }
    if (!mat.ok) { item.estado = 'error'; item.motivo = mat.reason; run.fuentes.push({ url: item.url, ok: false, motivo: mat.reason }); continue; }
    const prompt = EXTRACT_PROMPT(item, mat.texto, cfg.maxRulesPerSource);
    const budgetLeft = cfg.maxTokens - run.tokens;
    if (estTokens(prompt) > budgetLeft) { run.motivo = 'tope de tokens alcanzado'; break; }
    const res = await llm(prompt).catch((e) => ({ ok: false, error: e.message }));
    run.tokens += res?.usage?.total_tokens || (estTokens(prompt) + estTokens(res?.text));
    const extracted = parseRulesJson(res?.text, item);
    item.estado = 'estudiada';
    item.estudiada = new Date().toISOString();
    item.reglas = extracted.length;
    run.fuentes.push({ url: item.url, ok: true, reglas: extracted.length });
    fresh.push(...extracted);
  }
  saveQueue(queue);

  const { rules, stats } = mergeRules(fresh);
  // Validación de las candidatas nuevas o pendientes.
  const toPromote = [];
  for (const r of rules) {
    if (r.estado !== 'candidata') continue;
    const v = await validateRule(r, { compare: deps.compare || defaultCompare });
    if (v.ok === true) { r.estado = 'validada'; r.motivo = v.motivo; r.confianza = Math.max(r.confianza, 0.7); toPromote.push(r.id); }
    else if (v.ok === false) { r.estado = 'descartada'; r.motivo = v.motivo; run.motivoDescarte.push(v.motivo); }
    else r.motivo = v.motivo;
  }
  saveRules(rules);
  const promoted = promote(toPromote, { batchNote: `noche ${run.id}` });
  try { require('./learn').compactRules('all'); } catch {}

  run.validadas = toPromote.length;
  run.candidatas = rules.filter((r) => r.estado === 'candidata' || r.estado === 'conflicto').length;
  run.descartadas = stats.descartadas + run.motivoDescarte.length;
  run.lote = promoted.batch;
  run.duplicadas = stats.duplicadas;
  run.conflictos = stats.conflictos;
  finish('ok');
  const rep = morningReport(run);
  if (typeof deps.notify === 'function') deps.notify('Estudio nocturno', rep);
  return run;
}

/** Informe de la mañana: 5 líneas o menos. */
function morningReport(run = readJsonl(file('runs.jsonl')).filter((r) => r.estado === 'ok').pop()) {
  if (!run) return 'Aún no hay noches de estudio.';
  const ok = run.fuentes.filter((f) => f.ok).length;
  const why = [...new Set(run.motivoDescarte || [])].slice(0, 2).join('; ');
  return [
    `Fuentes estudiadas: ${ok}/${run.fuentes.length}${run.motivo ? ` (${run.motivo})` : ''}`,
    `Reglas validadas: ${run.validadas}${run.lote ? ` (lote ${run.lote}, reversible)` : ''}`,
    `Candidatas pendientes de tu revisión: ${run.candidatas}${run.conflictos ? ` · ${run.conflictos} en conflicto` : ''}`,
    `Descartadas: ${run.descartadas}${why ? ` — ${why}` : ''}`,
    `Tokens usados: ~${run.tokens.toLocaleString('es-CL')}`
  ].join('\n');
}

/** Resumen semanal de feedback.jsonl con código puro (0 cuota): qué tareas y modelos acumulan 👎 y con qué notas. */
function feedbackSummary({ days = 7, now = Date.now(), feedbackFile = path.join(DATA_DIR, 'feedback.jsonl') } = {}) {
  const since = now - days * 86400000;
  const rows = readJsonl(feedbackFile).filter((r) => Date.parse(r.t) >= since);
  const down = rows.filter((r) => r.rating === 'down' || r.rating === -1 || r.rating === 'bad');
  const by = (key) => Object.entries(down.reduce((acc, r) => { const k = r[key] || '(sin dato)'; acc[k] = (acc[k] || 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1]);
  const cases = down.filter((r) => r.note).map((r) => ({ pedido: r.q, esperado: r.note, task: r.task, engine: r.engine }));
  if (cases.length) writeJson(file('feedback-cases.json'), cases.slice(-200));
  return { total: rows.length, negativos: down.length, tasa: rows.length ? Math.round((down.length / rows.length) * 100) : 0, porTarea: by('task'), porModelo: by('engine'), casos: cases.length };
}

function status() {
  const rules = loadRules();
  const count = (e) => rules.filter((r) => r.estado === e).length;
  const runs = readJsonl(file('runs.jsonl'));
  return { cola: loadQueue().filter((x) => x.estado === 'pendiente').length, reglas: { candidata: count('candidata'), validada: count('validada'), descartada: count('descartada'), conflicto: count('conflicto') }, ultima: runs[runs.length - 1] || null, config: config() };
}

module.exports = {
  addSource, loadQueue, loadRules, studyWindow, extract, htmlToText, vttToSegments, mergeRules, similarity, parseRulesJson,
  validateWithTest, validateRule, promote, revertBatch, setState, runNight, morningReport, feedbackSummary, status, designCard,
  _setDataDir: (d) => { DATA_DIR = d; }
};

// ---------------------------------------------------------------------------------------------- CLI / autotest
async function selftest() {
  const assert = require('assert');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-study-test-'));
  DATA_DIR = tmp;
  const learn = require('./learn');
  const fakeLearn = path.join(tmp, 'learned-design.md');
  const origSave = learn.saveRule;
  const origCompact = learn.compactRules;
  const savedRules = [];
  learn.saveRule = (o) => { savedRules.push(o); fs.appendFileSync(fakeLearn, `- ${o.rules.join('\n- ')}\n`); return { ok: true }; };
  learn.compactRules = () => ({ message: 'ok' });
  const origPath = learn.FORJA_LEARNED_PATH;
  learn.FORJA_LEARNED_PATH = fakeLearn;
  try {
    // Cola
    assert.strictEqual(addSource('no-es-url').ok, false);
    assert.ok(addSource('https://ejemplo.dev/a', { tema: 'diseno', prioridad: 5 }).ok);
    assert.ok(addSource('https://ejemplo.dev/b', { tema: 'backend' }).ok);
    assert.ok(addSource('https://youtube.com/watch?v=x', { tema: 'diseño' }).ok);
    assert.strictEqual(loadQueue().length, 3);
    assert.strictEqual(loadQueue()[0].tema, 'diseño');

    // Ventana de cuota
    const now = Date.parse('2026-12-20T03:00:00Z');
    const quota = (hoursToReset, pct) => ({ groups: [{ name: 'Gemini Models', buckets: [{ label: 'Weekly limit', pct, resetAt: new Date(now + hoursToReset * 3600000).toISOString() }, { label: '5h limit', pct: 90 }] }] });
    const L = require('./ladder').DEFAULT;
    assert.strictEqual(studyWindow({ quota: quota(2, 60), now, ladder: L }).ok, true, 'dentro de la ventana con cuota');
    assert.strictEqual(studyWindow({ quota: quota(10, 60), now, ladder: L }).ok, false, 'lejos del reinicio');
    assert.strictEqual(studyWindow({ quota: quota(2, 10), now, ladder: L }).ok, false, 'bajo el mínimo seguro');

    // Utilidades
    assert.deepStrictEqual(vttToSegments('WEBVTT\n\n00:01:05.000 --> 00:01:07.000\nhola mundo\n\n00:01:20.000 --> 00:01:22.000\nhola mundo\nsegunda\n'), [{ minuto: 1, texto: 'hola mundo segunda' }]);
    assert.ok(htmlToText('<script>x</script><p>Hola &amp; chao</p>').includes('Hola & chao'));

    // Deduplicación, conflictos, datos personales y correcciones del usuario
    const m = mergeRules([
      { tema: 'diseño', regla: 'Usa radios de 12 px en tarjetas para suavizar la interfaz', fuente: 'u1' },
      { tema: 'diseño', regla: 'Usa radios de 12 px en las tarjetas para suavizar la interfaz', fuente: 'u2' },
      { tema: 'diseño', regla: 'No uses radios de 12 px en tarjetas para suavizar la interfaz', fuente: 'u3' },
      { tema: 'backend', regla: 'Escribe a soporte@empresa.com para validar el token', fuente: 'u4' },
      { tema: 'diseño', regla: 'Usa sombras muy marcadas en todos los botones principales', fuente: 'u5' }
    ], { existing: [], corrections: ['No uses sombras marcadas en los botones principales'] });
    assert.deepStrictEqual(m.stats, { nuevas: 1, duplicadas: 1, conflictos: 1, descartadas: 2 });
    assert.strictEqual(m.rules[0].fuentes.length, 2, 'duplicado suma fuente');
    assert.ok(m.rules.some((r) => r.estado === 'descartada' && /corrección tuya/.test(r.motivo)), 'la corrección del usuario gana');

    // Validación por prueba
    const good = validateWithTest({ prueba: { codigo: 'module.exports = (s) => String(s).trim();', test: "const t=require('node:test');const a=require('assert');const f=require('./codigo');t('trim',()=>a.strictEqual(f(' x '),'x'));" } });
    assert.strictEqual(good.ok, true);
    const bad = validateWithTest({ prueba: { codigo: 'module.exports = (s) => s;', test: "const t=require('node:test');const a=require('assert');const f=require('./codigo');t('trim',()=>a.strictEqual(f(' x '),'x'));" } });
    assert.strictEqual(bad.ok, false);

    // Noche completa con dependencias simuladas (sin red, sin modelos, sin ventanas)
    const pages = { 'https://ejemplo.dev/a': `<p>${'Guía de diseño de tarjetas. '.repeat(40)}</p>`, 'https://ejemplo.dev/b': `<p>${'Validación de entradas en APIs. '.repeat(40)}</p>` };
    const fetchImpl = async (u) => ({ ok: true, status: 200, text: async () => pages[u] });
    const llm = async (prompt) => {
      if (prompt.includes('ejemplo.dev/a')) return { ok: true, text: JSON.stringify([{ tema: 'diseño', regla: 'Usa un radio de 12 px en tarjetas de precios', condicion_de_uso: 'tarjetas', datos: { radio: 12 } }, { tema: 'diseño', regla: 'Agrupa acciones secundarias en un menú para reducir ruido visual' }]) };
      return { ok: true, text: JSON.stringify([{ tema: 'backend', regla: 'Recorta espacios de las entradas antes de validarlas', prueba: { codigo: 'module.exports = (s) => String(s).trim();', test: "const t=require('node:test');const a=require('assert');const f=require('./codigo');t('ok',()=>a.strictEqual(f(' a '),'a'));" } }]) };
    };
    const notes = [];
    const run = await runNight({ quota: quota(2, 60), now, fetchImpl, llm, ytdlp: () => false, compare: async () => ({ mejora: true, motivo: 'más jerarquía' }), notify: (t, b) => notes.push(b), inGame: () => false });
    assert.strictEqual(run.estado, 'ok');
    assert.strictEqual(run.fuentes.length, 3);
    assert.ok(run.fuentes.some((f) => !f.ok && /yt-dlp/.test(f.motivo)), 'video sin yt-dlp queda explicado');
    assert.strictEqual(run.validadas, 2, 'diseño con datos (visual) + backend (prueba)');
    assert.strictEqual(run.candidatas, 1, 'la regla sin datos ni prueba espera al usuario');
    assert.ok(run.tokens > 0 && run.lote);
    assert.ok(notes[0].split('\n').length <= 5, 'informe de 5 líneas');
    assert.ok(fs.readFileSync(file(path.join('knowledge', 'backend.md')), 'utf8').includes('Recorta espacios'));
    assert.strictEqual(readJson(file('tokens.json'), {})[loadRules().find((r) => r.datos)?.id]?.radio, 12, 'tokens de diseño como datos');
    assert.strictEqual(savedRules.length, 1);

    // Reversión del lote completo
    const rev = revertBatch(run.lote);
    assert.ok(rev.ok);
    assert.ok(!fs.existsSync(file(path.join('knowledge', 'backend.md'))), 'el lote se revierte completo');

    // Omisiones
    assert.strictEqual((await runNight({ quota: quota(10, 60), now })).estado, 'omitida', 'cola vacía o fuera de ventana');
    addSource('https://ejemplo.dev/d');
    assert.strictEqual((await runNight({ quota: quota(2, 60), now, llm, fetchImpl })).motivo, 'ya se estudió en este ciclo de cuota');
    addSource('https://ejemplo.dev/c');
    assert.strictEqual((await runNight({ quota: quota(2, 60), now, inGame: () => true })).motivo, 'Modo Gaming activo');

    // Feedback semanal
    fs.writeFileSync(path.join(tmp, 'feedback.jsonl'), [
      { t: new Date(now - 86400000).toISOString(), rating: 'down', note: 'debió cerrar discord', task: 'pc', engine: 'gemini', q: 'cierra discord' },
      { t: new Date(now - 86400000).toISOString(), rating: 'up', task: 'chat', engine: 'gemini', q: 'hola' }
    ].map((x) => JSON.stringify(x)).join('\n'));
    const fb = feedbackSummary({ now });
    assert.strictEqual(fb.negativos, 1);
    assert.strictEqual(fb.tasa, 50);
    assert.strictEqual(fb.casos, 1);
    console.log('OK study.js');
  } finally {
    learn.saveRule = origSave;
    learn.compactRules = origCompact;
    learn.FORJA_LEARNED_PATH = origPath;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const [cmd = 'status', ...rest] = process.argv.slice(2);
  const flag = (n, d) => { const i = rest.indexOf(n); return i < 0 ? d : rest.splice(i, 2)[1]; };
  (async () => {
    if (cmd === 'test') return selftest();
    if (cmd === 'add') { const tema = flag('--tema', 'general'); const prioridad = flag('--prioridad', 3); return console.log(addSource(rest[0], { tema, prioridad }).message); }
    if (cmd === 'queue') return console.log(JSON.stringify(loadQueue(), null, 2));
    if (cmd === 'rules') return console.log(JSON.stringify(loadRules().filter((r) => !rest[0] || r.estado === rest[0]), null, 2));
    if (cmd === 'report') return console.log(morningReport());
    if (cmd === 'feedback') return console.log(JSON.stringify(feedbackSummary(), null, 2));
    if (cmd === 'approve') return console.log(JSON.stringify(setState(rest[0] || 'all', 'validada')));
    if (cmd === 'discard') return console.log(JSON.stringify(setState(rest[0] || 'all', 'descartada', rest.slice(1).join(' '))));
    if (cmd === 'revert') return console.log(revertBatch(rest[0]).message);
    if (cmd === 'run') {
      const quota = await require('./agy').fetchQuota().catch(() => null);
      const r = await runNight({ quota, force: rest.includes('--force') });
      return console.log(r.estado === 'ok' ? morningReport(r) : `Omitida: ${r.motivo}`);
    }
    console.log(JSON.stringify(status(), null, 2));
  })().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
