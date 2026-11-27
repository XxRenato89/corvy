/**
 * Corvy — Lo diario sin IA (0 tokens):
 *   Resumen matinal: correos sin leer, clima (Open-Meteo, sin clave) y estado del PC.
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

/** Texto del resumen. Cada parte es opcional: si una fuente falló, se omite esa línea. */
function buildMorning({ mail = null, wx = null, city = '', pc = null }) {
  const lines = [];
  if (wx) lines.push(`• Clima${city ? ` en ${city}` : ''}: ${wx.now}° y ${wx.sky}, entre ${wx.min}° y ${wx.max}°${wx.rain >= 40 ? `, ${wx.rain}% de lluvia: lleva paraguas` : ''}.`);
  if (mail) {
    lines.push(mail.count ? `• ${mail.count} correo(s) sin leer${mail.items?.length ? `: ${mail.items.slice(0, 3).map((m) => m.subject).join(' · ')}` : ''}` : '• Bandeja al día.');
  }
  if (pc) lines.push(`• PC: ${pc.diskFreeGb} GB libres en disco, encendido hace ${Math.round(pc.uptimeHours)} h.`);
  return lines.join('\n');
}

module.exports = { geocode, weather, buildMorning };

if (require.main === module) {
  const assert = require('assert');
  const txt = buildMorning({ mail: { count: 2, items: [{ subject: 'Hola' }] }, wx: { now: 12, sky: 'despejado', min: 8, max: 24, rain: 60 }, city: 'Santiago', pc: { diskFreeGb: 120, uptimeHours: 30 } });
  assert.ok(txt.includes('lleva paraguas') && txt.includes('2 correo(s)') && txt.includes('120 GB'));
  assert.strictEqual(buildMorning({}), '');
  console.log('OK daily.js');
}
