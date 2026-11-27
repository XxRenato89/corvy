// Preguntas con opciones (grill-me) que Corvy escribe al final de su respuesta:
//   [PREGUNTA] ¿Texto? | (Recomendado) Opción A | Opción B
//   [PREGUNTA+] ¿Texto? | A | B | C        <- permite elegir varias
// Autotest: node web/src/questions.test.js

const LINE_RE = /^[ \t•-]*\[PREGUNTA(\+)?\][ \t]*(.+)$/gim;
const REC_RE = /^\((?:recomendad[oa]|recommended)\)\s*/i;

export function parseQuestions(raw) {
  const questions = [];
  const text = String(raw || '').replace(LINE_RE, (_, plus, body) => {
    const [q, ...opts] = body.split('|').map((s) => s.trim()).filter(Boolean);
    if (q) {
      questions.push({
        q,
        multi: !!plus,
        options: opts.slice(0, 6).map((o) => ({ label: o.replace(REC_RE, '').trim(), recommended: REC_RE.test(o) })).filter((o) => o.label)
      });
    }
    return '';
  });
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), questions };
}

// Opciones con miniatura (videos, productos, resultados) que el chat muestra como tarjetas:
//   [OPCION] Título | https://url | https://miniatura.jpg | Canal · 12:34
//   [OPCION*] ...   <- la que Corvy eligió (al azar o por recomendación)
const OPT_RE = /^[ \t•-]*\[OPCION(\*)?\][ \t]*(.+)$/gim;
const isHttp = (u) => /^https?:\/\/\S+$/i.test(u || '');

export function parseOptions(raw) {
  const options = [];
  const text = String(raw || '').replace(OPT_RE, (_, star, body) => {
    const [title, url, thumb, detail] = body.split('|').map((s) => s.trim());
    if (title && isHttp(url)) options.push({ title, url, thumb: isHttp(thumb) ? thumb : '', detail: detail || '', chosen: !!star });
    return '';
  });
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), options: options.slice(0, 12) };
}

// Texto que se envía al responder: una respuesta suelta va tal cual; varias, como lista.
export function answersToText(questions, answers) {
  const lines = questions.map((qq, i) => {
    const a = answers[i] || {};
    const parts = [...(a.picked || []), (a.other || '').trim()].filter(Boolean);
    return parts.length ? { q: qq.q, a: parts.join(', ') } : null;
  });
  const filled = lines.filter(Boolean);
  if (questions.length === 1 && filled.length === 1) return filled[0].a;
  return filled.map((l) => `• ${l.q} → ${l.a}`).join('\n');
}

