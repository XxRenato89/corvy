/**
 * Corvy — Aviso al teléfono cuando termina un mensaje del chat: "terminé" o "necesito tu respuesta",
 * con las opciones de su [PREGUNTA] para responder desde la misma notificación.
 * Va como mensaje FCM solo de datos: la app arma la notificación con botones (mobile/App.js).
 * Autotest: node src/notifications/chat-push.js
 */
const { stripMarkdown } = require('../server/reply-text');
const Q_RE = /^[ \t•-]*\[PREGUNTA(\+)?\][ \t]*(.+)$/gim;
const REC_RE = /^\((?:recomendad[oa]|recommended)\)\s*/i;
const MAX_OPTIONS = 2; // Android muestra 3 botones: 2 opciones + "Responder"

function buildChatPush({ chatId, chatTitle = '', reply = '' }) {
  const questions = [];
  const text = String(reply || '').replace(Q_RE, (_, plus, body) => {
    const [q, ...opts] = body.split('|').map((s) => s.trim()).filter(Boolean);
    if (q) questions.push({ q, multi: !!plus, options: opts.map((o) => o.replace(REC_RE, '').trim()).filter(Boolean) });
    return '';
  });
  const plain = stripMarkdown(text)
    .replace(/^[ \t•-]*\[OPCION\*?\].*$/gim, '')
    .replace(/\[(ARCHIVO|AUDIO):[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const failed = /^(Error:|No pude completar eso:)/.test(plain);
  const asks = questions.length > 0 || /\?\s*$/.test(plain);
  // Los botones solo responden bien una pregunta de opción única; con varias se contesta en texto o en el panel.
  const one = questions.length === 1 && !questions[0].multi ? questions[0] : null;
  const head = failed ? 'Corvy no pudo terminar' : asks ? 'Corvy necesita tu respuesta' : 'Corvy terminó';
  const body = questions.length > 1
    ? `${questions.length} preguntas: ${questions.map((q) => q.q).join(' · ')}`
    : questions.length ? questions[0].q : plain || 'Listo.';
  return {
    title: `${head}${chatTitle ? ` · ${chatTitle}` : ''}`.slice(0, 120),
    body: body.slice(0, 300),
    data: {
      action: 'chat_done',
      chatId: String(chatId || ''),
      options: JSON.stringify(one ? one.options.slice(0, MAX_OPTIONS).map((o) => o.slice(0, 40)) : [])
    }
  };
}

module.exports = { buildChatPush };

if (require.main === module) {
  const assert = require('assert');
  const done = buildChatPush({ chatId: 'c1', chatTitle: 'Informe', reply: 'Listo, quedó el informe.\n[ARCHIVO: C:\\a.docx]' });
  assert.strictEqual(done.title, 'Corvy terminó · Informe');
  assert.strictEqual(done.body, 'Listo, quedó el informe.');
  assert.deepStrictEqual(JSON.parse(done.data.options), []);
  assert.strictEqual(buildChatPush({ chatId: 'c1', reply: '## Hecho\n**Todo** en `a.js`' }).body, 'Hecho Todo en a.js', 'el aviso va sin markdown');
  const ask = buildChatPush({ chatId: 'c1', reply: 'Falta un dato.\n[PREGUNTA] ¿Hago push? | (Recomendado) Sí, haz push | No, déjalo local | Otra cosa' });
  assert.strictEqual(ask.title, 'Corvy necesita tu respuesta');
  assert.strictEqual(ask.body, '¿Hago push?');
  assert.deepStrictEqual(JSON.parse(ask.data.options), ['Sí, haz push', 'No, déjalo local'], 'sin (Recomendado) y máximo 2');
  const multi = buildChatPush({ chatId: 'c1', reply: '[PREGUNTA+] ¿Qué secciones? | Menú | Pedidos' });
  assert.deepStrictEqual(JSON.parse(multi.data.options), [], 'elección múltiple se responde en texto');
  const two = buildChatPush({ chatId: 'c1', reply: '[PREGUNTA] ¿A? | x | y\n[PREGUNTA] ¿B? | z | w' });
  assert.ok(two.body.startsWith('2 preguntas') && JSON.parse(two.data.options).length === 0);
  assert.strictEqual(buildChatPush({ chatId: 'c1', reply: '¿Cuál de los dos archivos uso?' }).title, 'Corvy necesita tu respuesta');
  assert.strictEqual(buildChatPush({ chatId: 'c1', reply: 'Error: agy terminó (1)' }).title, 'Corvy no pudo terminar');
  assert.ok(Object.values(ask.data).every((v) => typeof v === 'string'), 'FCM exige strings en data');
  console.log('OK chat-push.js');
}
