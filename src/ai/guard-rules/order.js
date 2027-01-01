/**
 * Corvy — Guardia: qué pidió el usuario de verdad en su mensaje actual.
 * Todo lo que no escribió el usuario (contexto, notas internas, lo que dejó dicho otro modelo) queda fuera:
 * si no, una nota con la palabra "publicar" autorizaría un push.
 */
const ORDER_MARK = 'Mensaje del usuario:';
// Textos que Corvy agrega DESPUÉS del mensaje (src/server/app/prompt.js). No son órdenes del usuario.
const APPENDED = /\n\s*(?:\[Este trabajo se cortó|\[Otro modelo empezó|Nota: en este turno)/;
// La pregunta que el usuario está respondiendo. La escribe el servidor pegada a ORDER_MARK; en otro lugar no vale,
// porque un documento o una página podrían traer una línea igual.
const ASKED = /\[Corvy preguntó: «([^«»\n]{1,400})»\]\s*$/;
// Sin \b: en JS \b no ve la "í" como letra y "Sí," nunca contaba como confirmación.
const YES = /^\s*(s[ií]p?|dale|ok(ay)?|confirmo|confirmado|hazlo|adelante|de una)(?![\p{L}\d])/iu;
const NO = /(^|[^\p{L}])(no|nunca)(?![\p{L}])/iu;
const NEGATED = /\b(no|nunca|sin)\b[^.,;\n]{0,30}/gi;

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function userOrder(input) {
  const s = String(input || '');
  const i = s.lastIndexOf(ORDER_MARK);
  return i < 0 ? '' : s.slice(i + ORDER_MARK.length).split(APPENDED)[0].trim();
}

const saysYes = (order) => YES.test(order) && !NO.test(order); // "sí, pero no hagas push" no confirma

/** La pregunta de una respuesta de Corvy, sin sus opciones. Con varias no se sabe a cuál va el "sí": ninguna. */
function questionOf(reply) {
  const text = String(reply || '').trim();
  const tagged = [...text.matchAll(/^[ \t•-]*\[PREGUNTA\+?\][ \t]*([^|\n]+)/gim)].map((m) => m[1]);
  const q = tagged.length ? (tagged.length === 1 ? tagged[0] : '') : (text.match(/[^.!?\n]*\?[*_\s]*$/) || [''])[0];
  return q.replace(/[«»\s]+/g, ' ').trim().slice(0, 400);
}

/** Línea que va justo antes de ORDER_MARK cuando el usuario responde "sí" a una pregunta de Corvy. */
function askedLine(text, lastReply) {
  const q = saysYes(String(text || '').trim()) ? questionOf(lastReply) : '';
  return q ? `[Corvy preguntó: «${q}»]` : '';
}

function askedQuestion(input) {
  const s = String(input || '');
  const i = s.lastIndexOf(ORDER_MARK);
  return i < 0 ? '' : (s.slice(0, i).match(ASKED) || ['', ''])[1];
}

/**
 * { order, yes, allows(rule) }: si confirmó, y si autorizó esa acción: la pidió en su mensaje (`words`) o dijo "sí" a una
 * pregunta que la nombra (`words` o `ask`). Con o sin tildes, sin contar lo negado. Un "sí" suelto no autoriza nada.
 */
function readOrder(input) {
  const order = userOrder(input);
  const yes = saysYes(order);
  const has = (text, re) => { const t = text.replace(NEGATED, ' '); return re.test(t) || re.test(plain(t)); };
  const question = yes ? askedQuestion(input) : '';
  return {
    order,
    yes,
    allows: (rule) => has(order, rule.words) || (!!question && (has(question, rule.words) || (!!rule.ask && has(question, rule.ask))))
  };
}

module.exports = { ORDER_MARK, userOrder, readOrder, askedLine, askedQuestion };
