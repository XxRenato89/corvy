/** Corvy — Aviso al celular cuando termina una respuesta. */
const power = require('../../pc/power');
const fcm = require('../../notifications/fcm');
const { buildChatPush } = require('../../notifications/chat-push');

// Aviso al celular de un mensaje terminado: no si lo pediste desde el PC, sigues ahí (≤ 2 min sin tocar nada)
// y la respuesta llegó rápido (< 2 min), porque ya la estás viendo en el panel.
async function pushChatDone(chatId, chatTitle, reply, { fromPc = false, ms = 0 } = {}) {
  if (fromPc && ms < 120000 && (await power.idleSeconds().catch(() => 9999)) < 120) return;
  fcm.sendPushToAll({ ...buildChatPush({ chatId, chatTitle, reply }), dataOnly: true }).catch(() => {});
}

module.exports = { pushChatDone };
