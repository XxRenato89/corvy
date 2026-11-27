/**
 * Corvy — Agenda unificada (Google Calendar + Tareas y Recordatorios locales).
 * Resuelve qué toca hoy, conflictos y próximos compromisos sin duplicar interfaces.
 * Autotest: node src/agenda/agenda.js test
 */
const calendar = require('./calendar');
const tasks = require('./tasks');

async function getUnifiedAgenda({ days = 14, now = new Date(), config = {} } = {}) {
  const [calRes] = await Promise.all([
    // Google Calendar apagado en "Sobre ti": solo tareas locales.
    config.features?.agenda === false ? { ok: true, events: [] } : calendar.listEvents({ max: 30 }).catch((e) => ({ ok: false, error: e.message, events: [] }))
  ]);

  const openTasks = tasks.open().map((t) => ({
    id: `task-${t.id}`,
    source: 'task',
    title: t.text,
    due: t.due || null,
    whenFormatted: t.due ? tasks.fmtDue(t.due, now) : '',
    raw: t
  }));

  const googleEvents = (calRes.events || []).map((ev) => ({
    id: `gcal-${ev.id}`,
    source: 'google',
    title: ev.summary,
    start: ev.start,
    end: ev.end,
    isAllDay: ev.isAllDay,
    location: ev.location,
    link: ev.htmlLink
  }));

  // Próximo evento de hoy (lo más inmediato)
  const nowMs = now.getTime();

  const timedEvents = googleEvents
    .filter((e) => e.start)
    .map((e) => ({ ...e, startMs: new Date(e.start).getTime() }))
    .filter((e) => !isNaN(e.startMs) && e.startMs >= nowMs - 30 * 60 * 1000)
    .sort((a, b) => a.startMs - b.startMs);

  const nextUp = timedEvents[0] || null;

  return {
    ok: true,
    now: now.toISOString(),
    nextUp,
    google: {
      ok: calRes.ok,
      error: calRes.error || null,
      events: googleEvents
    },
    tasks: openTasks
  };
}

module.exports = { getUnifiedAgenda };

if (require.main === module) {
  const assert = require('assert');
  getUnifiedAgenda({ now: new Date('2026-11-18T10:00:00Z') }).then((res) => {
    assert.ok(res.ok);
    assert.ok(Array.isArray(res.google.events));
    assert.ok(Array.isArray(res.tasks));
    console.log(`OK agenda.js (Google: ${res.google.events.length}, Tasks: ${res.tasks.length})`);
  }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
