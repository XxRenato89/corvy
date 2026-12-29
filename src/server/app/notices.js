/** Corvy — Servidor. Avisos: cuáles llegan al celular y cómo. */
const brain = require('../../ai/brain');
const notify = require('../../notifications/notify');
const fcm = require('../../notifications/fcm');

module.exports = (core) => {
  const { gamingTracker, config } = core;

  // Al celular solo llega lo que pide atención; el resto (descargas pesadas, ideas, archivos, cuota) queda en el buzón del panel.
  const PHONE_KINDS = new Set(['alert', 'reminder', 'inacap', 'morning']);
  const AVISOS_CHAT = 'c-avisos';
  // Sección del panel que abre cada aviso al tocarlo en el celular.
  const tabForNotice = (n) => (n.kind === 'alert' ? (/cuota/i.test(n.title || '') ? 'cuota' : 'control')
    : n.kind === 'reminder' || n.kind === 'inacap' ? 'agenda' : 'inicio');

  // Reenvío opcional a ntfy y FCM nativo (si está configurado); durante Gaming se retiene lo no crítico.
  notify.onAdd((n) => {
    if (gamingTracker.snapshot().active && n.kind !== 'alert' && n.kind !== 'reminder') {
      gamingTracker.recordHeld(n);
      return;
    }
    if (PHONE_KINDS.has(n.kind)) {
      // Va como aviso de chat ("Avisos"): la app ya muestra sus botones y "Responder", y lo que contestes
      // llega a ese chat, donde la IA ve el aviso. Los botones los resuelve panel-api sin IA (notice.actions).
      try {
        brain.namedChat(AVISOS_CHAT, 'Avisos');
        brain.appendChatTurn(AVISOS_CHAT, { q: '', a: [n.title, n.body].filter(Boolean).join('\n'), engine: 'Aviso', task: 'chat', actions: [`aviso:${n.kind}`] });
      } catch {}
      fcm.sendPushToAll({
        title: n.title || 'corvyOS',
        body: n.body || '',
        data: { action: 'chat_done', chatId: AVISOS_CHAT, options: JSON.stringify(Object.keys(n.actions || {}).slice(0, 2)), kind: String(n.kind || 'system'), tab: tabForNotice(n) },
        dataOnly: true
      }).catch(() => {});
    }
    const url = String(config.ntfyUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) return;
    fetch(url, {
      method: 'POST',
      headers: { 'Title': String(n.title || 'corvyOS').replace(/[\r\n]+/g, ' '), 'Tags': String(n.kind || 'bell') },
      body: String(n.body || n.title || '')
    }).catch(() => {});
  });
};
