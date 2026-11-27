/**
 * Corvy — Lo diario sin IA (0 tokens):
 *   1. Resumen matinal: Inacap de hoy y mañana, correos sin leer, clima (Open-Meteo, sin clave) y estado del PC.
 *   2. Avisos de entregas de Inacap 24 h y 3 h antes, sin molestar de 23:00 a 07:00.
 * Autotest: node src/daily.js
 */
const WMO = { 0: 'despejado', 1: 'casi despejado', 2: 'parcial nublado', 3: 'nublado', 45: 'niebla', 48: 'niebla', 51: 'llovizna', 53: 'llovizna', 55: 'llovizna', 61: 'lluvia débil', 63: 'lluvia', 65: 'lluvia fuerte', 80: 'chubascos', 81: 'chubascos', 82: 'chubascos fuertes', 95: 'tormenta' };

// config.weather = { city, lat, lon }: la ciudad la elige el usuario; lat/lon se guardan tras geocodificar una vez.
async function geocode(city) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name=${encodeURIComponent(city)}`, { signal: AbortSignal.timeout(8000) });
  const hit = (await r.json())?.results?.[0];
  if (!hit) throw new Error(`No encontré la ciudad "${city}".`);
  return { city: hit.name, lat: hit.latitude, lon: hit.longitude };
}

async function weather({ lat, lon }) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=1&timezone=auto`;
  const d = await (await fetch(url, { signal: AbortSignal.timeout(8000) })).json();
  return {
    now: Math.round(d.current.temperature_2m),
    sky: WMO[d.current.weather_code] || 'variable',
    max: Math.round(d.daily.temperature_2m_max[0]),
    min: Math.round(d.daily.temperature_2m_min[0]),
    rain: d.daily.precipitation_probability_max[0] ?? 0
  };
}

const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Texto del resumen. Cada parte es opcional: si una fuente falló, se omite esa línea. */
function buildMorning({ now = new Date(), inacap = null, mail = null, wx = null, city = '', pc = null }) {
  const lines = [];
  if (wx) lines.push(`• Clima${city ? ` en ${city}` : ''}: ${wx.now}° y ${wx.sky}, entre ${wx.min}° y ${wx.max}°${wx.rain >= 40 ? `, ${wx.rain}% de lluvia: lleva paraguas` : ''}.`);
  if (Array.isArray(inacap)) {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
    const soon = inacap.filter((e) => e.due < end);
    if (!soon.length) lines.push('• Inacap: nada vence hoy ni mañana.');
    for (const e of soon.slice(0, 5)) {
      const day = e.due.getDate() === now.getDate() ? 'hoy' : 'mañana';
      lines.push(`• Inacap ${day} ${hhmm(e.due)}: ${e.course ? `[${e.course}] ` : ''}${e.title}`);
    }
  }
  if (mail) {
    lines.push(mail.count ? `• ${mail.count} correo(s) sin leer${mail.items?.length ? `: ${mail.items.slice(0, 3).map((m) => m.subject).join(' · ')}` : ''}` : '• Bandeja al día.');
  }
  if (pc) lines.push(`• PC: ${pc.diskFreeGb} GB libres en disco, encendido hace ${Math.round(pc.uptimeHours)} h.`);
  return lines.join('\n');
}

const QUIET = (now) => now.getHours() >= 23 || now.getHours() < 7;
const alertKey = (e, w) => `${e.title}|${e.due.toISOString()}|${w}`;

/** Entregas que deben avisarse ahora. sent = { clave: fechaISO } de avisos ya enviados. */
function dueAlerts(items, sent, now = new Date()) {
  if (QUIET(now)) return [];
  const out = [];
  for (const e of items) {
    const h = (e.due - now) / 3600000;
    if (h <= 0) continue;
    // Si ya toca el de 3 h, no se manda también el de 24 h.
    const w = h <= 3 ? '3h' : h <= 24 ? '24h' : null;
    if (w && !sent[alertKey(e, w)] && !(w === '24h' && sent[alertKey(e, '3h')])) out.push({ key: alertKey(e, w), window: w, item: e, hours: h });
  }
  return out;
}

function alertText({ item, hours }) {
  const left = hours < 1 ? `${Math.round(hours * 60)} min` : `${Math.round(hours)} h`;
  return { title: `Inacap: quedan ${left}`, body: `${item.course ? `[${item.course}] ` : ''}${item.title} · vence ${item.due.toLocaleString('es-CL', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` };
}

// Los avisos enviados se guardan una semana y luego se olvidan.
const pruneSent = (sent, now = Date.now()) => Object.fromEntries(Object.entries(sent || {}).filter(([, t]) => now - Date.parse(t) < 7 * 86400000));

module.exports = { geocode, weather, buildMorning, dueAlerts, alertText, pruneSent };

if (require.main === module) {
  const assert = require('assert');
  const now = new Date(2026, 10, 16, 8, 0);
  const items = [
    { title: 'Control 2', course: 'Redes', due: new Date(2026, 10, 16, 10, 30) },
    { title: 'Informe', course: '', due: new Date(2026, 10, 17, 7, 0) },
    { title: 'Lejano', course: '', due: new Date(2026, 10, 25, 23, 59) }
  ];
  const txt = buildMorning({ now, inacap: items, mail: { count: 2, items: [{ subject: 'Hola' }] }, wx: { now: 12, sky: 'despejado', min: 8, max: 24, rain: 60 }, city: 'Santiago', pc: { diskFreeGb: 120, uptimeHours: 30 } });
  assert.ok(txt.includes('Inacap hoy 10:30: [Redes] Control 2') && txt.includes('Inacap mañana') && !txt.includes('Lejano'));
  assert.ok(txt.includes('lleva paraguas') && txt.includes('2 correo(s)'));
  assert.strictEqual(buildMorning({ now, inacap: [] }), '• Inacap: nada vence hoy ni mañana.');

  const a = dueAlerts(items, {}, now);
  assert.deepStrictEqual(a.map((x) => [x.item.title, x.window]), [['Control 2', '3h'], ['Informe', '24h']]);
  const sent = Object.fromEntries(a.map((x) => [x.key, now.toISOString()]));
  assert.deepStrictEqual(dueAlerts(items, sent, now), []);
  assert.deepStrictEqual(dueAlerts(items, {}, new Date(2026, 10, 16, 23, 30)), [], 'horas de silencio');
  assert.ok(alertText(a[0]).title.includes('quedan 3 h'));
  assert.deepStrictEqual(pruneSent({ x: '2026-01-01T00:00:00Z' }, now.getTime()), {});
  console.log('OK daily.js');
}
