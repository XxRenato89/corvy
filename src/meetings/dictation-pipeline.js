#!/usr/bin/env node
/**
 * Corvy — Pipeline híbrido de 2 etapas para dictados (0 cuota principal).
 *
 * Etapa 1 (determinista por código, costo 0 tokens, <2 ms):
 *   - Vocabulario automático (data/vocabulario.json)
 *   - Comandos hablados de puntuación ("punto aparte", "dos puntos", "nueva línea"...)
 *   - Limpieza segura de muletillas ("ehh", "mmm", "este,", "o sea,") y tartamudeos ("para para")
 *   - Espaciado, mayúsculas y signos de pregunta ¿?
 *   - Gate 0-tokens: si el dictado es corto y limpio, termina aquí sin llamar a ningún LLM.
 *
 * Etapa 2 (modelo local Ollama o modelo ultrarrápido/gratis de opencode — NUNCA agy/cuota principal):
 *   - Solo corre cuando aporta valor (dictado largo, autocorrecciones, listas o vocabulario ambiguo)
 *   - Resuelve autocorrecciones ("perdón, mejor dicho..."), estructura listas y devuelve intención de ruteo.
 *   - Si no hay modelo rápido/local disponible o tarda demasiado, entrega Etapa 1 sin bloquear.
 *
 * Autotest: node src/meetings/dictation-pipeline.js test
 */
const vocabulary = require('./vocabulary');
const router = require('../ai/router');

const QUESTION_START_RE = /^(y\s+)?(qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|ad[oó]nde|por\s+qu[eé]|qui[eé]n|qui[eé]nes|cu[aá]l|cu[aá]les|cu[aá]nto|cu[aá]nta|cu[aá]ntos|cu[aá]ntas|puedes|podr[ií]as|sabes\s+si|me\s+ayudas|te\s+parece|es\s+posible|se\s+puede|quieres)(?=\s|$)/i;

// Palabras funcionales cuyo duplicado inmediato en dictado es casi siempre tartamudeo.
const STUTTER_WORDS = 'el|la|los|las|un|una|unos|unas|de|del|en|a|al|que|por|para|con|sin|y|o|pero|porque|como|me|te|se|nos|lo|le|es|son|quiero|necesito|revisa|abre|haz|mira';
const STUTTER_RE = new RegExp(`(?<![\\p{L}\\d])(${STUTTER_WORDS})\\s+\\1(?![\\p{L}\\d])`, 'giu');

// Muletillas puras de vacilación (nunca son palabras útiles en español).
const PURE_FILLER_RE = /(?<![\p{L}\d])(?:e+h+|e+m+|m{2,}|a+m{2,}|u+h+|a{3,}h*)(?![\p{L}\d])[,;]?/giu;
// "este," o "o sea," usados como muletilla aislada (con coma/pausa, nunca "este archivo").
const COMMA_FILLER_RE = /(?<![\p{L}\d])(?:este|o\s+sea|digamos)\s*,\s*/giu;
const LEADING_CRUTCH_RE = /^(?:bueno|a\s+ver|entonces)\s*,\s*/iu;

// Señales de que conviene pasar por Etapa 2 (modelo rápido/local).
const SELF_CORRECTION_RE = /\b(perd[oó]n|mejor\s+dicho|quiero\s+decir|no\s+espera|espera\s+no|digo\b|corrige\s+eso|en\s+realidad|quise\s+decir|no,?\s+cambia)\b/i;
const LIST_SIGNAL_RE = /\b(primero\b.{3,80}\bsegundo\b|punto\s+uno\b|uno\b.{3,50}\bdos\b.{3,50}\btres\b|por\s+un\s+lado\b.{3,80}\bpor\s+otro|lista\s+de|en\s+vi[nñ]etas|paso\s+uno\b)/i;
const META_CHATTER_RE = /^(aqu[ií]\s+tienes|texto\s+corregido|claro[,\s]|por\s+supuesto|dictado\s+limpio)/i;

const VALID_INTENTS = new Set(['chat', 'task', 'plan', 'code', 'note', 'search', 'pc', 'message']);
const VALID_MODES = new Set(['clean', 'list', 'task', 'prompt']);

const OLLAMA_BASE = 'http://127.0.0.1:11434';
let ollamaCache = { at: 0, models: [] };

function applySpokenPunctuation(text) {
  let out = String(text || '');
  out = out.replace(/(?<![\p{L}\d])dos\s+puntos(?![\p{L}\d])/giu, ':');
  out = out.replace(/(?<![\p{L}\d])punto\s+y\s+coma(?![\p{L}\d])/giu, ';');
  out = out.replace(/(?<![\p{L}\d])punto\s+(?:y\s+)?aparte(?![\p{L}\d])/giu, '.\n');
  out = out.replace(/(?<![\p{L}\d])(?:nueva\s+l[ií]nea|salto\s+de\s+l[ií]nea)(?![\p{L}\d])/giu, '\n');
  out = out.replace(/(?<![\p{L}\d])punto\s+(?:seguido|final)(?![\p{L}\d])/giu, '.');
  out = out.replace(/(?<![\p{L}\d])abre\s+par[eé]ntesis(?![\p{L}\d])\s*/giu, '(');
  out = out.replace(/\s*(?<![\p{L}\d])cierra\s+par[eé]ntesis(?![\p{L}\d])/giu, ')');
  // Evita combinaciones redundantes como ":." o ".." antes de salto de línea.
  out = out.replace(/([:;?!.])\s*\.\n/g, '$1\n');
  return out;
}

function normalizeLine(line) {
  let s = String(line || '').trim();
  if (!s) return '';
  // Quita artefactos de transcripción y muletillas seguras.
  s = s.replace(/\[…\]|\[\.\.\.\]/g, ' ');
  s = s.replace(PURE_FILLER_RE, ' ');
  s = s.replace(COMMA_FILLER_RE, ' ');
  s = s.replace(LEADING_CRUTCH_RE, '');
  // Colapsa tartamudeos inmediatos (hasta 2 pasadas por si repitió 3 veces).
  s = s.replace(STUTTER_RE, '$1').replace(STUTTER_RE, '$1');
  // Espaciado y puntuación huérfana.
  s = s.replace(/[ \t]+/g, ' ').trim();
  s = s.replace(/\s+([,.;:?!])/g, '$1');
  s = s.replace(/([,.;:])(?=[^\s\d.,;:?!)\]])/g, '$1 ');
  s = s.replace(/,\s*([.;:?!])/g, '$1');
  s = s.replace(/,{2,}/g, ',').replace(/\.{2}(?!\.)/g, '.');
  s = s.replace(/^[,;:]+\s*/, '').replace(/[,;]+$/, '').trim();
  if (!s) return '';

  // Capitaliza inicio de línea y tras punto/pregunta/exclamación.
  s = s.replace(/(^|[.!?]\s+)(\p{Ll})/gu, (_, pfx, ch) => `${pfx}${ch.toUpperCase()}`);
  s = s.charAt(0).toUpperCase() + s.slice(1);

  // Pregunta clara sin signos al final.
  if (!/[.!?…:]$/.test(s) && QUESTION_START_RE.test(s) && !/[.!?]/.test(s)) {
    s = `¿${s}?`;
  }
  return s;
}

/**
 * Etapa 1: limpieza determinista por código (costo 0 tokens).
 */
function cleanDeterministic(rawText, { vocabEntries = null } = {}) {
  const raw = String(rawText || '').trim();
  if (!raw) return { text: '', changed: false, raw: '' };

  let text = applySpokenPunctuation(raw);
  // Aplica vocabulario por línea para preservar saltos de línea.
  const lines = text.split(/\r?\n/).map((line) => {
    const fixed = vocabEntries ? vocabulary.fix(line, vocabEntries) : vocabulary.fix(line);
    return normalizeLine(fixed);
  }).filter(Boolean);

  const cleaned = lines.join('\n').trim();
  return { text: cleaned, changed: cleaned !== raw, raw };
}

/**
 * Clasificación 0-tokens de intención del dictado para ruteo rápido.
 */
function classifyDictationIntent(text) {
  const t = String(text || '').trim();
  if (!t) return 'chat';
  if (/^\/plan\b/i.test(t) || /\b(y\s+(luego|despu[eé]s)|paso\s+a\s+paso)\b/i.test(t)) return 'plan';
  if (/^(recu[eé]rdame|an[oó]tame|ap[uú]ntame|crea\s+una?\s+tarea|agrega\s+a\s+la\s+agenda|bit[aá]cora)/i.test(t)) return 'task';
  if (/\b(whatsapp|env[ií]a\w*\s+(un\s+)?(mensaje|correo|mail)|manda\w*\s+(un\s+)?(mensaje|correo))\b/i.test(t)) return 'message';
  if (/^(nota|apunte|guarda\s+esto|idea)\s*[:,-]/i.test(t)) return 'note';
  const r = router.classify(t);
  if (r === 'code') return 'code';
  if (r === 'pc') return 'pc';
  if (r === 'research' || r === 'files') return 'search';
  return 'chat';
}

/**
 * Gate 0-tokens: decide si realmente vale la pena invocar Etapa 2 (modelo ultrarrápido/local).
 */
function shouldUseStage2(cleanedText, { force = false, vocabHints = '' } = {}) {
  const t = String(cleanedText || '').trim();
  if (!t || t.length < 12) return { run: false, reasons: [] };
  if (force) return { run: true, reasons: ['forced'] };

  const reasons = [];
  if (vocabHints) reasons.push('ambiguous_vocab');
  if (SELF_CORRECTION_RE.test(t)) reasons.push('self_correction');
  if (LIST_SIGNAL_RE.test(t)) reasons.push('list_structure');
  const words = t.split(/\s+/).filter(Boolean).length;
  const hasLineBreaks = t.includes('\n');
  if (words >= 20 && !hasLineBreaks) reasons.push('long_dictation');

  return { run: reasons.length > 0, reasons };
}

/**
 * Elige el modelo local de Ollama más liviano/rápido disponible.
 */
function pickFastLocalModel(models = []) {
  if (!Array.isArray(models) || !models.length) return null;
  const score = (name) => {
    const n = String(name || '').toLowerCase();
    let s = 0;
    if (/(0\.5b|1b|1\.5b|2b|3b|4b)/.test(n)) s += 50;
    else if (/(7b|8b|9b|mini|small|tiny|flash|nano)/.test(n)) s += 35;
    else if (/(12b|14b)/.test(n)) s += 15;
    else if (/(32b|70b|72b|120b)/.test(n)) s -= 25;
    if (/(qwen|gemma|llama|phi|mistral)/.test(n)) s += 10;
    if (/:cloud$/.test(n)) s -= 15; // preferir estrictamente local sobre cloud si hay ambos
    return s;
  };
  return [...models].sort((a, b) => score(b) - score(a))[0];
}

/**
 * Elige el modelo externo más rápido/gratis de opencode (NUNCA agy / cuota principal).
 */
function pickFastExternalModel(models = []) {
  if (!Array.isArray(models) || !models.length) return null;
  const score = (name) => {
    const n = String(name || '').toLowerCase();
    let s = 0;
    if (/^groq\//.test(n)) s += 60;
    if (/^cerebras\//.test(n)) s += 55;
    if (/lightning|flash|instant|mini|fast|8b/.test(n)) s += 30;
    if (/:free$|-free$/.test(n)) s += 15;
    if (/^opencode\//.test(n)) s += 10;
    return s;
  };
  return [...models].sort((a, b) => score(b) - score(a))[0];
}

async function listOllamaModels(now = Date.now()) {
  if (now - ollamaCache.at < 60000) return ollamaCache.models;
  try {
    const r = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(1200) });
    if (!r.ok) { ollamaCache = { at: now, models: [] }; return []; }
    const data = await r.json();
    const models = (data.models || []).map((m) => m.name).filter(Boolean);
    ollamaCache = { at: now, models };
    return models;
  } catch {
    ollamaCache = { at: now, models: [] };
    return [];
  }
}

async function callOllamaFast(model, prompt, timeoutMs = 4500) {
  try {
    const r = await fetch(`${OLLAMA_BASE}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        think: false,
        keep_alive: '5m',
        options: { temperature: 0.1, num_predict: 260 }
      })
    });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const d = await r.json();
    return d?.response ? { ok: true, text: String(d.response).trim(), model: `ollama:${model}` } : { ok: false, error: 'Sin respuesta' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function callOpencodeFast(model, prompt, timeoutMs = 6500) {
  const oc = require('../ai/opencode');
  let timer;
  try {
    const r = await Promise.race([
      oc.run(model, prompt, { cwd: process.cwd() }),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'Timeout etapa 2' }), timeoutMs); })
    ]);
    return r?.ok && r.text ? { ok: true, text: String(r.text).trim(), model: r.model || model } : { ok: false, error: r?.error || 'Sin respuesta' };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

function buildStage2Prompt(cleanedText, vocabHints = '') {
  return [
    `Eres un formateador y router ultrarrápido de dictados por voz en español.`,
    `Reglas: NO respondas ni ejecutes el pedido; solo limpia, resuelve autocorrecciones ("perdón, mejor dicho..."), mejora puntuación/estructura (usa viñetas "- " si dicta una lista) y clasifica la intención. Conserva fielmente el significado y los datos.`,
    vocabHints ? `Pistas de vocabulario: ${vocabHints}` : '',
    `Dictado: """${cleanedText}"""`,
    `Responde SOLO JSON válido sin markdown:`,
    `{"text":"dictado limpio y estructurado","intent":"chat|task|plan|code|note|search|pc|message","mode":"clean|list|task|prompt"}`
  ].filter(Boolean).join('\n');
}

function parseStage2Response(rawResponse, fallbackText, fallbackIntent) {
  const txt = String(rawResponse || '').trim();
  const block = txt.match(/\{[\s\S]*\}/);
  if (!block) return null;
  try {
    const obj = JSON.parse(block[0]);
    const formatted = String(obj.text || '').trim();
    if (!formatted || META_CHATTER_RE.test(formatted)) return null;
    // Evita que un modelo pequeño invente texto o responda al prompt en vez de formatearlo.
    if (formatted.length > fallbackText.length * 1.85 + 60) return null;
    if (formatted.length < Math.min(8, fallbackText.length * 0.3)) return null;
    const intent = VALID_INTENTS.has(String(obj.intent || '').toLowerCase())
      ? String(obj.intent).toLowerCase()
      : fallbackIntent;
    const mode = VALID_MODES.has(String(obj.mode || '').toLowerCase())
      ? String(obj.mode).toLowerCase()
      : (formatted.includes('\n- ') || formatted.startsWith('- ') ? 'list' : 'clean');
    return { text: formatted, intent, mode };
  } catch {
    return null;
  }
}

/**
 * Pipeline híbrido completo (Etapa 1 determinista + Etapa 2 opcional con modelo local/ultrarrápido).
 * NUNCA toca la cuota principal (Gemini/Claude vía agy).
 */
async function processDictation(rawText, {
  allowLlm = true,
  forceLlm = false,
  vocabEntries = null,
  ollamaTimeoutMs = 4500,
  externalTimeoutMs = 6500,
  fastRunner = null
} = {}) {
  const t0 = Date.now();
  const stage1 = cleanDeterministic(rawText, { vocabEntries });
  const baseIntent = classifyDictationIntent(stage1.text);
  const baseMode = stage1.text.includes('\n') ? 'list' : (baseIntent === 'task' ? 'task' : 'clean');

  if (!stage1.text) {
    return { text: '', raw: stage1.raw, stage1: '', stage: 1, intent: 'chat', mode: 'clean', model: '', reasons: [], ms: Date.now() - t0 };
  }

  const hints = vocabEntries ? vocabulary.hints(stage1.text, vocabEntries) : vocabulary.hints(stage1.text);
  const gate = shouldUseStage2(stage1.text, { force: forceLlm, vocabHints: hints });

  if (!allowLlm || !gate.run) {
    return {
      text: stage1.text,
      raw: stage1.raw,
      stage1: stage1.text,
      stage: 1,
      intent: baseIntent,
      mode: baseMode,
      model: '',
      reasons: gate.reasons,
      ms: Date.now() - t0
    };
  }

  const prompt = buildStage2Prompt(stage1.text, hints);
  let llmRes = { ok: false };

  if (typeof fastRunner === 'function') {
    llmRes = await fastRunner(prompt, { cleaned: stage1.text, hints });
  } else {
    // 1) Local Ollama (costo 0, ultra rápido si está corriendo).
    const localModels = await listOllamaModels();
    const localPick = pickFastLocalModel(localModels);
    if (localPick) {
      llmRes = await callOllamaFast(localPick, prompt, ollamaTimeoutMs);
    }
    // 2) Respaldo ultrarrápido/gratis en opencode (Groq/Cerebras/Flash free — nunca agy).
    if (!llmRes.ok) {
      try {
        const oc = require('../ai/opencode');
        const extPick = pickFastExternalModel(oc.fallbackModels());
        if (extPick) {
          llmRes = await callOpencodeFast(extPick, prompt, externalTimeoutMs);
        }
      } catch {}
    }
  }

  if (llmRes?.ok && llmRes.text) {
    const parsed = parseStage2Response(llmRes.text, stage1.text, baseIntent);
    if (parsed) {
      return {
        text: parsed.text,
        raw: stage1.raw,
        stage1: stage1.text,
        stage: 2,
        intent: parsed.intent,
        mode: parsed.mode,
        model: llmRes.model || 'fast-local',
        reasons: gate.reasons,
        ms: Date.now() - t0
      };
    }
  }

  // Fallback silencioso a Etapa 1: nunca bloquea ni gasta cuota principal.
  return {
    text: stage1.text,
    raw: stage1.raw,
    stage1: stage1.text,
    stage: 1,
    intent: baseIntent,
    mode: baseMode,
    model: '',
    reasons: gate.reasons,
    ms: Date.now() - t0
  };
}

module.exports = {
  cleanDeterministic,
  classifyDictationIntent,
  shouldUseStage2,
  pickFastLocalModel,
  pickFastExternalModel,
  parseStage2Response,
  processDictation
};

if (require.main === module) {
  if (process.argv[2] === 'test') {
    (async () => {
      const assert = require('assert');
      const vocab = [
        { term: 'Corvy', oye: ['corbi', 'corby'], auto: true },
        { term: 'Supabase', oye: ['supa beis'], auto: true },
        { term: 'Supabase', oye: ['su país'], auto: false }
      ];

      // 1. Etapa 1 determinista: muletillas, tartamudeo, puntuación hablada y vocabulario
      const c1 = cleanDeterministic('ehhh hola corbi , mmm revisa el el archivo de supa beis dos puntos punto aparte revisa los logs', { vocabEntries: vocab });
      assert.strictEqual(c1.text, 'Hola Corvy, revisa el archivo de Supabase:\nRevisa los logs');

      // "este archivo" NO debe borrar "este" (demostrativo), pero "este, revisa" sí.
      const c2 = cleanDeterministic('este, abre este archivo por favor', { vocabEntries: vocab });
      assert.strictEqual(c2.text, 'Abre este archivo por favor');

      // Pregunta automática
      const c3 = cleanDeterministic('mmm cómo está la cpu ahora', { vocabEntries: vocab });
      assert.strictEqual(c3.text, '¿Cómo está la cpu ahora?');

      // 2. Gate 0-tokens: dictado corto y limpio NO llama a Etapa 2
      let llmCalled = 0;
      const r1 = await processDictation('ehh sube el volumen', {
        vocabEntries: vocab,
        fastRunner: async () => { llmCalled++; return { ok: true, text: '{}' }; }
      });
      assert.strictEqual(r1.stage, 1);
      assert.strictEqual(r1.text, 'Sube el volumen');
      assert.strictEqual(r1.intent, 'pc');
      assert.strictEqual(llmCalled, 0, 'dictado corto no gasta llamadas LLM');

      // 3. Etapa 2 con autocorrección -> llama al modelo ultrarrápido y estructura
      const r2 = await processDictation('crea una tarea para mañana perdón mejor dicho para el viernes revisar el deploy', {
        vocabEntries: vocab,
        fastRunner: async () => {
          llmCalled++;
          return {
            ok: true,
            model: 'ollama:qwen3:4b',
            text: '{"text":"Crear tarea para el viernes: revisar el deploy.","intent":"task","mode":"task"}'
          };
        }
      });
      assert.strictEqual(llmCalled, 1);
      assert.strictEqual(r2.stage, 2);
      assert.strictEqual(r2.intent, 'task');
      assert.strictEqual(r2.model, 'ollama:qwen3:4b');
      assert.strictEqual(r2.text, 'Crear tarea para el viernes: revisar el deploy.');

      // 4. Si Etapa 2 falla o devuelve basura, cae limpiamente a Etapa 1
      const r3 = await processDictation('primero revisa el código segundo corre las pruebas tercero sube el cambio', {
        vocabEntries: vocab,
        fastRunner: async () => ({ ok: true, text: 'Aquí tienes una respuesta larga que ignora el formato...' })
      });
      assert.strictEqual(r3.stage, 1);
      assert.ok(r3.text.startsWith('Primero revisa el código'));

      // 5. Selección de modelos rápidos (local y externo)
      assert.strictEqual(pickFastLocalModel(['llama3.3:70b', 'qwen2.5:3b', 'deepseek-r1:14b']), 'qwen2.5:3b');
      assert.strictEqual(pickFastExternalModel(['opencode/big-pickle', 'groq/llama-3.1-8b-instant', 'opencode/hy4-flash-free']), 'groq/llama-3.1-8b-instant');

      console.log('OK dictation-pipeline.js');
    })().catch((e) => { console.error(e); process.exit(1); });
  }
}
