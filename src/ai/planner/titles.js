/** Corvy — Planificador. Títulos cortos: al instante sin IA, o con el modelo rápido. */

function cleanTitle(raw, max = 72) {
  const s = String(raw || '').replace(/\s+/g, ' ').replace(/^[\s•*\-–—:\d.)]+/, '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.55 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

// Muletillas de dictado que no aportan al título ("Sí porfa", "oye", "necesito que", "por favor"...).
const FILLER_RE = /^(?:(?:s[ií]|ok(?:ey)?|ya|bueno|dale|perfecto|listo|oye|ya\s+pues|porfa(?:vor)?|por\s+favor|entonces|ahora(?:\s+s[ií])?|ahora\s+bien|y|pero|mira|necesito\s+que|quiero\s+que|me\s+gustar[ií]a\s+que|podr[ií]as|puedes|si\s+puedes|empiezo\s+con\s+eso|empieza\s+con\s+eso|hazlo|haz\s+que)(?=[\s,.:;!]|$)[\s,.:;!]*)+/i;

// Título determinista (0 tokens) cuando no hay modelo: primera cláusula útil, sin muletillas ni contexto pegado.
function titleFromGoal(goal = '', max = 60) {
  let s = String(goal || '')
    .replace(/^\[[^\]]*\]\s*/, '') // [Ejecutar en el equipo remoto ...]
    .split(/\n/).map((l) => l.replace(/^[\s•*\-–—\d.)]+/, '').trim()).find((l) => l.length > 3 && !/:\s*$/.test(l)) || String(goal || '');
  s = s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) s = s.replace(FILLER_RE, '').trim();
  s = s.split(/\s*(?:[.;!?]\s|,\s+(?:y\s+)?(?:luego|despu[eé]s|adem[aá]s)\b|\s+y\s+(?:luego|despu[eé]s|tambi[eé]n|adem[aá]s)\b|→)/i)[0].trim();
  s = s.replace(/[\s,.:;!?¿¡]+$/, '').replace(/^[¿¡]/, '');
  if (!s) return 'Plan sin título';
  return cleanTitle(s.charAt(0).toUpperCase() + s.slice(1), max);
}

const TITLE_RULES = 'El título resume la tarea en 3 a 8 palabras, en español, empieza con verbo en infinitivo o sustantivo (ej: "Revisar rechazo de Apple", "Rediseñar panel de anfitrión MiApp"), sin copiar muletillas del pedido ni terminar en puntos suspensivos.';

// Llamada rápida de una sola vuelta (Gemini flash-lite, ~2 s) para planes y títulos. null si no hay clave o falla.
async function quickLlm(prompt, timeoutMs = 20000) {
  let gemini;
  try { gemini = require('../gemini'); if (!gemini.resolveApiKey().key) return null; } catch { return null; }
  let timer;
  try {
    const r = await Promise.race([
      gemini.ask(prompt, { model: gemini.MODELS?.fast }),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })
    ]);
    return r?.ok && r.text ? r.text : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

async function generateTitle(goal) {
  const txt = await quickLlm(`Escribe SOLO el título (sin comillas ni nada más) de este pedido. ${TITLE_RULES}\nPedido: "${String(goal).slice(0, 1500)}"`, 10000);
  const t = cleanTitle(String(txt || '').split('\n').find((l) => l.trim()) || '', 72).replace(/^["'«“]+|["'»”.]+$/g, '').trim();
  return t && t.length >= 4 && !t.endsWith('…') ? t : titleFromGoal(goal);
}

module.exports = { cleanTitle, titleFromGoal, generateTitle, TITLE_RULES, quickLlm };
