/** Corvy — Planificador. Informe de una misión: consumo, archivos, tiempos y resumen para el usuario. */
const { ownerLabel } = require('./steps');
const { quickLlm } = require('./titles');

function formatSummary(mission) {
  const header = mission.status === 'paused'
    ? `Plan pausado: ${mission.title}${mission.pauseReason ? ` (${mission.pauseReason})` : ''}`
    : mission.status === 'failed'
      ? `Plan detenido con error: ${mission.title}`
      : `Plan completado: ${mission.title}`;
  const lines = [header];
  for (const s of mission.steps || []) {
    const icon = s.status === 'done' ? '✓' : s.status === 'skipped' ? '↷' : s.status === 'paused' ? '⏸' : s.status === 'failed' ? '✗' : '•';
    const brief = String(s.output || s.lastError || '').trim();
    lines.push(`${icon} ${s.title} (${ownerLabel(s.owner)})${brief ? ` — ${brief}` : ''}`);
  }
  return lines.join('\n');
}

const estTokens = (s) => Math.ceil(String(s || '').length / 4);
const FILE_MARK_RE = /\[ARCHIVO:\s*([^\]\n]+)\]/g;
const LOCAL_URL_RE = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(?::\d+)?(?:\/[^\s)\]'"`]*)?/g;
function ensureMetrics(mission) {
  if (!mission.metrics) mission.metrics = { tokens: 0, tokensEstimated: true, calls: 0, rounds: 0, ms: 0 };
  return mission.metrics;
}

function addUsage(mission, { prompt = '', text = '', usage = null } = {}) {
  const m = ensureMetrics(mission);
  m.calls += 1;
  const real = usage && (Number(usage.input_tokens || usage.inputTokens || usage.prompt_tokens || 0) + Number(usage.output_tokens || usage.outputTokens || usage.completion_tokens || 0));
  // tokensEstimated queda en true si al menos una llamada se estimó (chars/4) en vez de venir del proveedor.
  if (real) { m.tokens += real; m.realCalls = (m.realCalls || 0) + 1; if (m.calls === 1) m.tokensEstimated = false; }
  else { m.tokens += estTokens(prompt) + estTokens(text); m.tokensEstimated = true; }
  return m;
}

/** Informe determinista (0 tokens) de una misión. */
function buildReport(mission) {
  const steps = mission.steps || [];
  const files = new Set();
  const urls = new Set();
  for (const st of steps) {
    const out = String(st.output || '');
    for (const mm of out.matchAll(FILE_MARK_RE)) files.add(mm[1].trim());
    for (const mm of out.matchAll(LOCAL_URL_RE)) urls.add(mm[0].replace(/[.,;:]+$/, ''));
  }
  const verificaciones = [];
  for (const st of steps) for (const v of st.verifyResults || []) verificaciones.push({ paso: st.title, ...v });
  for (const v of mission.review?.checks || []) verificaciones.push({ paso: 'Revisión final', ...v });
  const pendientes = steps.filter((st) => !['done', 'skipped'].includes(st.status)).map((st) => ({ titulo: st.title, estado: st.status, error: String(st.lastError || '').slice(0, 160) }));
  const created = Date.parse(mission.createdAt || '') || Date.now();
  const metrics = ensureMetrics(mission);
  return {
    objetivo: String(mission.goal || '').slice(0, 400),
    titulo: mission.title,
    estado: mission.status,
    pasos: steps.map((st) => ({ titulo: st.title, estado: st.status, ms: st.ms || 0, modelo: st.model || ownerLabel(st.owner), intentos: st.attempts || 0, ...(st.role ? { rol: st.role } : {}), ...(st.epic ? { epic: st.epic } : {}) })),
    archivos: [...files].slice(0, 12),
    url: [...urls][0] || '',
    verificaciones: verificaciones.slice(0, 12),
    pendientes,
    rondas: mission.rounds || 0,
    recuperaciones: mission.recoveries || 0,
    brechas: (mission.review?.gaps || []).map((g) => g.titulo || g.title).filter(Boolean),
    bloqueo: mission.status === 'paused' ? String(mission.pauseReason || '') : '',
    tokens: metrics.tokens,
    tokensEstimados: metrics.tokensEstimated !== false,
    duracion_ms: Math.max(0, (Date.parse(mission.updatedAt || '') || Date.now()) - created)
  };
}

const fmtDur = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

/** Informe por plantilla (0 tokens): mismas secciones que el resumen con modelo. Máx. 6 líneas. */
function templateReport(report) {
  const done = report.pasos.filter((p) => p.estado === 'done');
  const lines = [];
  const paused = report.estado === 'paused' || report.estado === 'waiting_approval' || report.estado === 'failed';
  const hecho = done.length ? done.slice(0, 3).map((p) => p.titulo).join('; ') + (done.length > 3 ? ` y ${done.length - 3} más` : '') : 'nada todavía';
  lines.push(`**${paused ? 'Hecho hasta ahora' : 'Hecho'}:** ${hecho}.`);
  if (paused) {
    lines.push(`**Bloqueo:** ${report.bloqueo || (report.pendientes[0] ? `${report.pendientes[0].titulo}${report.pendientes[0].error ? ` (${report.pendientes[0].error})` : ''}` : 'espera tu aprobación')}.`);
    lines.push(`**Qué necesito de ti:** ${report.estado === 'waiting_approval' ? 'aprueba el paso pendiente' : 'revisa el bloqueo y escribe "continúa", o salta el paso'}.`);
  } else {
    const prueba = report.url ? `abre ${report.url}` : report.archivos.length ? `revisa ${report.archivos.slice(0, 2).join(', ')}` : report.verificaciones.some((v) => !v.skipped) ? 'las verificaciones automáticas pasaron' : 'revisa el resultado de cada paso';
    lines.push(`**Cómo probarlo:** ${prueba}.`);
    lines.push(`**Falta:** ${report.brechas.length ? report.brechas.join('; ') : report.pendientes.length ? report.pendientes.map((p) => p.titulo).join('; ') : 'nada pendiente'}.`);
    lines.push(`**Siguiente paso recomendado:** ${report.brechas.length || report.pendientes.length ? 'escribe "continúa" para cerrar lo que falta' : 'pruébalo tú y califica con 👍 o 👎'}.`);
  }
  lines.push(`_${report.pasos.length} pasos · ${report.rondas} ronda(s) de revisión · ${report.recuperaciones} recuperación(es) · ~${report.tokens} tokens${report.tokensEstimados ? ' (estimado)' : ''} · ${fmtDur(report.duracion_ms)}_`);
  return lines.slice(0, 6).join('\n');
}

/** Resumen corto (1 llamada barata, ~2 s, timeout 10 s). Si falla o no hay modelo, plantilla determinista. */
async function summarizeReport(report, { llm = quickLlm, timeoutMs = 10000 } = {}) {
  const paused = ['paused', 'waiting_approval', 'failed'].includes(report.estado);
  const base = templateReport(report);
  if (!llm) return { text: base, via: 'plantilla' };
  const compact = JSON.stringify({ ...report, pasos: report.pasos.map((p) => `${p.estado === 'done' ? '✓' : p.estado} ${p.titulo}`) }).slice(0, 1500);
  const prompt = [
    'Escribe el informe de entrega de esta tarea en español, para el usuario final. Máximo 6 líneas, sin introducción.',
    paused
      ? 'Usa exactamente estas etiquetas en negrita: **Hecho hasta ahora:**, **Bloqueo:**, **Qué necesito de ti:**.'
      : 'Usa exactamente estas etiquetas en negrita: **Hecho:**, **Cómo probarlo:**, **Falta:**, **Siguiente paso recomendado:**.',
    'No inventes archivos, URLs ni resultados que no estén en los datos. Si una verificación falló, dilo.',
    `Datos: ${compact}`
  ].join('\n');
  let timer;
  try {
    const txt = await Promise.race([llm(prompt, timeoutMs), new Promise((r) => { timer = setTimeout(() => r(null), timeoutMs); })]);
    const clean = String(txt || '').trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).join('\n');
    const needs = paused ? /Hecho hasta ahora/i : /\*\*Hecho:\*\*/i;
    if (clean && needs.test(clean)) {
      const tail = base.split('\n').pop();
      return { text: `${clean}\n${tail}`, via: 'modelo', prompt, out: clean };
    }
  } catch {} finally { clearTimeout(timer); }
  return { text: base, via: 'plantilla' };
}

module.exports = { buildReport, addUsage, summarizeReport, templateReport, formatSummary, ensureMetrics };
