/** Corvy — Servidor. Correo nuevo cada 30 minutos. */
const toolbox = require('../../pc/toolbox');
const profile = require('../../ai/profile');
const notify = require('../../notifications/notify');

module.exports = (core) => {
  const { isLight, config } = core;

  // Background Cron: Check Gmail unread updates every 30 minutes (solo correos de personas)
  const seenEmailIds = new Set();
  let mailSeeded = false;
  setInterval(async () => {
    if (isLight() || !profile.features(config).correo) return; // se revisa en la siguiente vuelta
    try {
      const g = await toolbox.getGmailSummary(8, 'label:INBOX category:primary is:unread', { humanOnly: true });
      if (!g || g.error) return;
      const items = g.items || [];
      const fresh = items.filter(it => !seenEmailIds.has(it.id));
      if (mailSeeded && fresh.length > 0) {
        for (const it of fresh) seenEmailIds.add(it.id);
        const lines = fresh.map((it) => `• ${it.from.split('<')[0].trim().slice(0, 36)}: ${it.subject}`);
        notify.add('mail', `${fresh.length} correo(s) nuevo(s)`, lines.join('\n'));
      } else {
        for (const it of items) seenEmailIds.add(it.id);
        mailSeeded = true;
      }
    } catch {}
  }, 30 * 60 * 1000);
};
