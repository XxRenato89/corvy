/**
 * Corvy — Integración con Google Calendar (0 dependencias extra, usa el CLI gcalendar oficial).
 * Permite consultar la agenda, listar eventos y agendar compromisos.
 * Autotest: node src/agenda/calendar.js test
 */
const { execFile } = require('child_process');

function execCli(args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile('cmd.exe', ['/c', 'gcalendar', ...args], { encoding: 'utf8', windowsHide: true, timeout }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error((stderr || stdout || err.message).trim().slice(-300)));
      }
      resolve(String(stdout || ''));
    });
  });
}

function parseEvent(raw) {
  const isAllDay = !!raw.start?.date;
  const startIso = raw.start?.dateTime || (raw.start?.date ? `${raw.start.date}T00:00:00` : null);
  const endIso = raw.end?.dateTime || (raw.end?.date ? `${raw.end.date}T23:59:59` : null);
  return {
    id: raw.id,
    summary: raw.summary || '(Sin título)',
    start: startIso,
    end: endIso,
    isAllDay,
    location: raw.location || '',
    description: raw.description || '',
    htmlLink: raw.htmlLink || ''
  };
}

async function listEvents({ max = 20, date = null, start = null, end = null } = {}) {
  const args = ['readonly', 'events', '--max', String(max), '--json'];
  if (date) args.push('--date', date);
  if (start) args.push('--start', start);
  if (end) args.push('--end', end);

  try {
    const out = await execCli(args);
    const parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) return { ok: true, events: [] };
    return { ok: true, events: parsed.map(parseEvent) };
  } catch (e) {
    return { ok: false, error: e.message, events: [] };
  }
}

async function createEvent({ summary, start, end, allDay = false, description = '', location = '' } = {}) {
  if (!summary || !start) {
    return { ok: false, error: 'Se requiere título (summary) y fecha/hora de inicio (start).' };
  }
  const args = ['mutate', 'create', '--summary', summary, '--json'];
  if (allDay) {
    args.push('--all-day', '--start', start);
    if (end) args.push('--end', end);
  } else {
    args.push('--start', start);
    if (end) args.push('--end', end);
  }
  if (description) args.push('--description', description);
  if (location) args.push('--location', location);

  try {
    const out = await execCli(args);
    const parsed = JSON.parse(out);
    return { ok: true, event: parseEvent(parsed) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = { listEvents, createEvent, parseEvent };

if (require.main === module) {
  const assert = require('assert');
  const dummy = {
    id: 'test1',
    summary: 'Reunión de prueba',
    start: { dateTime: '2026-11-20T10:00:00-03:00' },
    end: { dateTime: '2026-11-20T11:00:00-03:00' },
    htmlLink: 'https://calendar.google.com'
  };
  const parsed = parseEvent(dummy);
  assert.strictEqual(parsed.summary, 'Reunión de prueba');
  assert.strictEqual(parsed.isAllDay, false);
  assert.strictEqual(parsed.id, 'test1');

  // Si se ejecuta con "test", prueba también llamada real si gcalendar está disponible
  if (process.argv[2] === 'test') {
    listEvents({ max: 2 }).then((r) => {
      assert.ok(r.ok, 'listEvents falló: ' + r.error);
      console.log('OK calendar.js');
    }).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    console.log('OK calendar.js');
  }
}
