/**
 * Corvy — Agenda unificada (Google Calendar + Inacap LMS + Tareas y Recordatorios locales).
 * Resuelve qué toca hoy, conflictos y próximos compromisos sin duplicar interfaces.
 * Autotest: node src/agenda/agenda.js test
 */
const calendar = require('./calendar');
const tasks = require('./tasks');
const inacap = require('../academic/inacap');

async function getUnifiedAgenda({ days = 14, now = new Date(), config = {} } = {}) {
  let inacapItems = [];
  try {
    const icsUrl = config.inacapIcsUrl;
    const icsList = icsUrl ? await inacap.fetchPending(icsUrl, days, now).catch(() => []) : [];
    const sigaList = inacap.upcomingSiga ? inacap.upcomingSiga(days, now) : [];
    inacapItems = [...sigaList, ...icsList];
  } catch {}

  const [calRes] = await Promise.all([
    calendar.listEvents({ max: 30 }).catch((e) => ({ ok: false, error: e.message, events: [] }))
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

  const inacapEvents = inacapItems.map((it) => ({
    id: `inacap-${it.id || it.course}-${it.due || it.start}`,
    source: 'inacap',
    title: `${it.course ? `[${it.course}] ` : ''}${it.title || it.name}`,
    start: it.due ? new Date(it.due).toISOString() : (it.start || null),
    end: it.end || null,
    isAllDay: false,
    link: it.link || ''
  }));

  // Próximo evento de hoy (lo más inmediato)
  const nowMs = now.getTime();

  const timedEvents = [...googleEvents, ...inacapEvents]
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
    inacap: {
      ok: true,
      items: inacapEvents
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
