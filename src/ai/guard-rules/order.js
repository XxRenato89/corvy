/**
 * Corvy — Guardia: qué pidió el usuario de verdad en su mensaje actual.
 * Todo lo que no escribió el usuario (contexto, notas internas, lo que dejó dicho otro modelo) queda fuera:
 * si no, una nota con la palabra "publicar" autorizaría un push.
 */
const ORDER_MARK = 'Mensaje del usuario:';
// Textos que Corvy agrega DESPUÉS del mensaje (src/server/app/prompt.js). No son órdenes del usuario.
const APPENDED = /\n\s*(?:\[Este trabajo se cortó|\[Otro modelo empezó|Nota: en este turno)/;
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

/** { order, yes, asks(re) }: si confirmó, y si pidió algo que calza con `re` (con o sin tildes, sin contar lo negado). */
function readOrder(input) {
  const order = userOrder(input);
  const asked = order.replace(NEGATED, ' ');
  return {
    order,
    yes: YES.test(order) && !NO.test(order), // "sí, pero no hagas push" no confirma
    asks: (re) => re.test(asked) || re.test(plain(asked))
  };
}

module.exports = { ORDER_MARK, userOrder, readOrder };
