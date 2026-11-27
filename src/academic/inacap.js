#!/usr/bin/env node
/**
 * Corvy — Pendientes de Inacap (Ambiente de Aprendizaje, Moodle) leídos de la URL de exportación del calendario.
 * Esa URL lleva un token propio, así que no depende de tener la sesión abierta en el navegador.
 * Uso:      node src/inacap.js [días]     -> lista lo que vence en los próximos días (30 por defecto)
 * Autotest: node src/inacap.js test
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', '..', 'data', 'config.json');
const SIGA_PATH = path.join(__dirname, '..', '..', 'data', 'inacap-siga.json');
const HOW_TO = [
  'Para conectar Inacap, una sola vez:',
  '1. Entra a aai.inacap.cl (o lms.inacap.cl) e inicia sesión.',
  '2. Abre el Calendario y abajo toca "Exportar calendario".',
  '3. Elige "Todos los eventos" y "Rango personalizado" (o el más largo que haya) y toca "Obtener URL del calendario".',
  '4. Copia esa URL y pégala en Hub → Inacap.'
].join('\n');

// Solo la exportación de calendario del LMS de Inacap (AAI o LMS): evita guardar y consultar una URL cualquiera.
function isValidUrl(url) {
  try {
    const u = new URL(url);
    const validHost = u.hostname === 'aai.inacap.cl' || u.hostname === 'lms.inacap.cl';
    return u.protocol === 'https:' && validHost && u.pathname === '/calendar/export_execute.php';
  } catch { return false; }
}

const unescapeIcs = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function parseIcsDate(v) {
  const m = String(v).match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map(i => Number(m[i] || 0));
  return m[7] ? new Date(Date.UTC(y, mo - 1, d, h, mi, s)) : new Date(y, mo - 1, d, h, mi, s);
}

function parseIcs(text) {
  // Las líneas largas vienen partidas: una línea que empieza con espacio continúa la anterior.
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') {
      const due = cur && parseIcsDate(cur.DTSTART);
      if (due) events.push({ due, title: cur.SUMMARY || '(sin título)', course: cur.CATEGORIES || '' });
      cur = null;
    } else if (cur) {
      const m = line.match(/^([A-Z-]+)(?:;[^:]*)?:(.*)$/);
      if (m) cur[m[1]] = unescapeIcs(m[2]);
    }
  }
  return events;
}

function upcoming(events, now = new Date(), days = 30) {
  const limit = now.getTime() + days * 86400000;
  return events.filter(e => e.due >= now && e.due.getTime() <= limit).sort((a, b) => a.due - b.due);
}

function formatPending(list, now = new Date()) {
  return list.map((e) => {
    const hours = (e.due - now) / 3600000;
    const mark = hours <= 48 ? '🔴' : hours <= 168 ? '🟡' : '⚪';
    const when = e.due.toLocaleString('es-CL', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `${mark} ${when} — ${e.course ? `[${e.course}] ` : ''}${e.title}`;
  }).join('\n');
}

async function fetchPending(url, days = 30) {
  if (!isValidUrl(url)) throw new Error('La URL guardada no es la de exportación del calendario de lms.inacap.cl.');
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  if (!r.ok || !text.includes('BEGIN:VCALENDAR')) {
    throw new Error('Inacap no devolvió el calendario (la URL pudo caducar: genera una nueva con /inacap).');
  }
  return upcoming(parseIcs(text), new Date(), days);
}

function parseDmyDate(str) {
  const m = String(str || '').trim().match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m.map(Number);
  return new Date(y, mo - 1, d, 23, 59, 0);
}

function loadSiga(file = SIGA_PATH) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch { return null; }
}

function saveSiga(data, file = SIGA_PATH) {
  const courses = Array.isArray(data?.courses) ? data.courses : [];
  const evalsRaw = Array.isArray(data?.evaluations) ? data.evaluations : [];
  const evaluations = evalsRaw.map((ev) => {
    const due = parseDmyDate(ev.dateStr);
    return {
      course: String(ev.course || '').trim(),
      code: String(ev.code || '').trim(),
      nro: String(ev.nro || '').trim(),
      description: String(ev.description || '').trim(),
      weight: String(ev.weight || '').trim(),
      dateStr: String(ev.dateStr || '').trim(),
      dueIso: due ? due.toISOString() : null,
      grade: String(ev.grade || '').trim(),
      classAvg: String(ev.classAvg || '').trim()
    };
  });
  const payload = {
    updatedAt: new Date().toISOString(),
    term: String(data?.term || '').trim(),
    student: String(data?.student || '').trim(),
    courses,
    evaluations,
    schedule: Array.isArray(data?.schedule) ? data.schedule : []
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function upcomingSiga(days = 45, now = new Date(), file = SIGA_PATH) {
  const siga = loadSiga(file);
  if (!siga || !Array.isArray(siga.evaluations)) return [];
  const limit = now.getTime() + days * 86400000;
  return siga.evaluations
    .map((ev) => {
      const due = ev.dueIso ? new Date(ev.dueIso) : parseDmyDate(ev.dateStr);
      if (!due || isNaN(due.getTime())) return null;
      const w = ev.weight ? ` (${ev.weight})` : '';
      return {
        due,
        title: `${ev.description || 'Evaluación'}${w}`,
        course: ev.course || ev.code || '',
        grade: ev.grade || '',
        weight: ev.weight || '',
        dateStr: ev.dateStr || ''
      };
    })
    .filter((ev) => ev && ev.due >= now && ev.due.getTime() <= limit)
    .sort((a, b) => a.due - b.due);
}

module.exports = {
  HOW_TO, SIGA_PATH, isValidUrl, parseIcs, parseDmyDate, upcoming, formatPending, fetchPending,
  loadSiga, saveSiga, upcomingSiga
};

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const os = require('os');
    const ics = [
      'BEGIN:VCALENDAR', 'BEGIN:VEVENT',
      'SUMMARY:Evaluación 4\\, informe final is',
      '  due',
      'DTSTART:20261120T025900Z', 'CATEGORIES:IA Aplicada', 'END:VEVENT',
      'BEGIN:VEVENT', 'SUMMARY:Ya pasó', 'DTSTART;VALUE=DATE:20261101', 'END:VEVENT',
      'BEGIN:VEVENT', 'SUMMARY:Muy lejos', 'DTSTART:20270601T120000Z', 'END:VEVENT',
      'BEGIN:VEVENT', 'SUMMARY:Control 2', 'DTSTART:20261112T150000Z', 'CATEGORIES:Redes', 'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const events = parseIcs(ics);
    assert.strictEqual(events.length, 4);
    assert.strictEqual(events[0].title, 'Evaluación 4, informe final is due');
    assert.strictEqual(events[0].due.toISOString(), '2026-11-20T02:59:00.000Z');
    const now = new Date('2026-11-11T12:00:00Z');
    const list = upcoming(events, now, 30);
    assert.deepStrictEqual(list.map(e => e.title), ['Control 2', 'Evaluación 4, informe final is due']);
    const out = formatPending(list, now);
    assert.ok(out.startsWith('🔴') && out.includes('[Redes] Control 2') && out.includes('⚪'));
    assert.ok(isValidUrl('https://aai.inacap.cl/calendar/export_execute.php?userid=1&authtoken=abc'));
    assert.ok(isValidUrl('https://lms.inacap.cl/calendar/export_execute.php?userid=1&authtoken=abc'));
    assert.ok(!isValidUrl('https://evil.example/calendar/export_execute.php'));
    assert.ok(!isValidUrl('https://lms.inacap.cl.evil.example/calendar/export_execute.php'));
    assert.ok(!isValidUrl('nada'));

    const tmpSiga = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-siga-')), 'siga.json');
    saveSiga({
      term: 'Primavera 2026',
      courses: [{ name: 'Proyecto De Título', code: 'TIHI84', lastGrade: '7.0' }],
      evaluations: [
        { course: 'Proyecto De Título', code: 'TIHI84', nro: '3', description: 'Presentaciones', weight: '25%', dateStr: '17-12-2026', grade: '' },
        { course: 'Proyecto De Título', code: 'TIHI84', nro: '2', description: 'Informe', weight: '25%', dateStr: '05-11-2026', grade: '7.0' }
      ]
    }, tmpSiga);
    const upSiga = upcomingSiga(60, new Date('2026-11-16T12:00:00'), tmpSiga);
    assert.strictEqual(upSiga.length, 1);
    assert.strictEqual(upSiga[0].title, 'Presentaciones (25%)');
    fs.rmSync(path.dirname(tmpSiga), { recursive: true, force: true });
    console.log('OK inacap.js');
  } else {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (!cfg.inacapIcsUrl) { console.log('Inacap no está conectado todavía.\n' + HOW_TO); process.exit(0); }
    fetchPending(cfg.inacapIcsUrl, Number(process.argv[2]) || 30)
      .then(list => console.log(list.length ? formatPending(list) : 'Sin pendientes en ese plazo.'))
      .catch(e => { console.error(e.message); process.exit(1); });
  }
}
