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
