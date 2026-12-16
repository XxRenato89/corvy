// Dictado en vivo: une lo que entrega el reconocedor de voz del navegador.
// Autotest: node web/src/dictation.test.js

// Errores que no se arreglan reiniciando; "no-speech" y "aborted" son pausas normales.
export const FATAL_SPEECH = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported']);

export const joinText = (...parts) => parts.map((p) => String(p || '').trim()).filter(Boolean).join(' ');

// Palabras que el reconocedor escribe mal (data/vocabulario.json, solo las de reemplazo seguro). Misma regla que src/meetings/vocabulary.js.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function fixTerms(text, entries = []) {
  let out = String(text || '');
  for (const e of entries) {
    for (const f of e.oye || []) {
      if (!String(f).trim()) continue;
      out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escapeRe(String(f).trim()).replace(/\s+/g, '\\s*')}(?![\\p{L}\\d])`, 'giu'), e.term);
    }
  }
  return out;
}

// Puntuación sin IA desde las pausas, misma regla que punctuate() de src/meetings/voice-note.js (dictado del celular):
// pausa corta entre tramos = coma, pausa larga = punto, ¿? si la oración empieza como pregunta (formas con tilde).
// pieces: [{ text, pauseAfter }]; pauseAfter null = aún no se sabe (sigues hablando). final = ya terminaste de dictar.
const QUESTION_START = /^(y )?(qué|cómo|cuándo|dónde|adónde|por qué|quién|quiénes|cuál|cuáles|cuánto|cuánta|cuántos|cuántas|puedes|podrías|podrias|sabes si|me ayudas|te parece|es posible|se puede|quieres)(?=\s|$)/i;
export const SENTENCE_PAUSE_MS = 700;
const COMMA_PAUSE_MS = 250; // corte sin pausa real (tramo de 6 s hablando de corrido): solo un espacio
export function punctuate(pieces, final = false) {
  const sentences = [];
  let cur = '';
  let prevPause = 0;
  pieces.forEach((p, i) => {
    const t = String(p.text || '').trim();
    if (t) cur = cur ? `${cur}${prevPause >= COMMA_PAUSE_MS ? ',' : ''} ${t}` : t;
    if (t) prevPause = p.pauseAfter ?? 0;
    const last = i === pieces.length - 1;
    const closes = (p.pauseAfter ?? 0) >= SENTENCE_PAUSE_MS || (last && final);
    if (cur && closes) { sentences.push({ s: cur, closed: true }); cur = ''; }
  });
  if (cur) sentences.push({ s: cur, closed: false });
  return sentences.map(({ s: raw, closed }) => {
    let s = raw.replace(/\s+/g, ' ').trim();
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (!closed || /[.!?…]$/.test(s)) return s; // la oración en curso queda sin cerrar hasta tu próxima pausa larga
    return QUESTION_START.test(s) ? `¿${s}?` : `${s}.`;
  }).join(' ');
}

// Android repite la frase acumulada como resultado nuevo: si uno extiende al anterior, lo reemplaza.
export function mergeResults(parts, cumulative = false) {
  if (!cumulative) return joinText(...parts);
  const out = [];
  for (const raw of parts) {
    const text = String(raw || '').trim();
    if (!text) continue;
    const last = out[out.length - 1]?.toLowerCase();
    if (last && text.toLowerCase().startsWith(last)) out[out.length - 1] = text;
    else if (!last || !last.startsWith(text.toLowerCase())) out.push(text);
  }
  return out.join(' ');
}

// Etapa 1 determinista en navegador (costo 0, <1 ms): limpia muletillas seguras, tartamudeos y puntuación hablada.
const PURE_FILLER_RE = /(?<![\p{L}\d])(?:e+h+|e+m+|m{2,}|a+m{2,}|u+h+|a{3,}h*)(?![\p{L}\d])[,;]?/giu;
const COMMA_FILLER_RE = /(?<![\p{L}\d])(?:este|o\s+sea|digamos)\s*,\s*/giu;
const STUTTER_RE = /(?<![\p{L}\d])(el|la|los|las|un|una|de|del|en|a|al|que|por|para|con|sin|y|o|pero|porque|como|me|te|se|nos|lo|le|es|son|quiero|necesito|revisa|abre|haz|mira)\s+\1(?![\p{L}\d])/giu;
const STAGE2_SIGNAL_RE = /\b(perd[oó]n|mejor\s+dicho|quiero\s+decir|no\s+espera|espera\s+no|digo\b|corrige\s+eso|en\s+realidad|quise\s+decir|primero\b.{3,80}\bsegundo\b|punto\s+uno\b|lista\s+de|en\s+vi[nñ]etas)\b/i;

export function cleanDictation(rawText, entries = []) {
  let out = String(rawText || '').trim();
  if (!out) return '';
  out = out.replace(/(?<![\p{L}\d])dos\s+puntos(?![\p{L}\d])/giu, ':');
  out = out.replace(/(?<![\p{L}\d])punto\s+y\s+coma(?![\p{L}\d])/giu, ';');
  out = out.replace(/(?<![\p{L}\d])punto\s+(?:y\s+)?aparte(?![\p{L}\d])/giu, '.\n');
  out = out.replace(/(?<![\p{L}\d])(?:nueva\s+l[ií]nea|salto\s+de\s+l[ií]nea)(?![\p{L}\d])/giu, '\n');
  out = out.replace(/(?<![\p{L}\d])punto\s+(?:seguido|final)(?![\p{L}\d])/giu, '.');
  out = out.replace(/([:;?!.])\s*\.\n/g, '$1\n');
  return out.split(/\r?\n/).map((line) => {
    let s = fixTerms(line, entries);
    s = s.replace(/\[…\]|\[\.\.\.\]/g, ' ');
    s = s.replace(PURE_FILLER_RE, ' ').replace(COMMA_FILLER_RE, ' ');
    s = s.replace(STUTTER_RE, '$1').replace(STUTTER_RE, '$1');
    s = s.replace(/[ \t]+/g, ' ').trim();
    s = s.replace(/\s+([,.;:?!])/g, '$1');
    s = s.replace(/([,.;:])(?=[^\s\d.,;:?!)\]])/g, '$1 ');
    s = s.replace(/,\s*([.;:?!])/g, '$1').replace(/,{2,}/g, ',');
    s = s.replace(/^[,;:]+\s*/, '').replace(/[,;]+$/, '').trim();
    if (!s) return '';
    return s.replace(/(^|[.!?]\s+)(\p{Ll})/gu, (_, pfx, ch) => `${pfx}${ch.toUpperCase()}`);
  }).filter(Boolean).join('\n');
}

export function needsSmartFormat(text) {
  const t = String(text || '').trim();
  if (t.length < 18) return false;
  if (STAGE2_SIGNAL_RE.test(t)) return true;
  return t.split(/\s+/).filter(Boolean).length >= 20 && !t.includes('\n');
}
