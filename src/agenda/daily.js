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

/**
 * Briefing matinal natural estilo asistente personal (0 tokens).
 * Cada bloque es opcional: solo aparece si aporta información útil.
 */
function buildMorning({
  ownerName = '',
  now = new Date(),
  mail = null,
  wx = null,
  city = '',
  pc = null,
  tasksToday = [],
  openTasksCount = 0,
  waPending = [],
  waAnswered = 0,
  prodSites = [],
  agendaItems = []
} = {}) {
  const sections = [];
  const first = String(ownerName || '').trim().split(/\s+/)[0];
  const hr = now instanceof Date ? now.getHours() : 9;
  const greet = hr < 12 ? 'Buenos días' : hr < 20 ? 'Buenas tardes' : 'Buenas noches';

  const hasAny = Boolean(wx || mail || pc || tasksToday.length || openTasksCount || waPending.length || waAnswered || prodSites.length || agendaItems.length);
  if (!hasAny) return '';
  if (first) sections.push(`${greet}, ${first}. Así arranca tu día:`);

  if (wx) {
    const tip = wx.rain >= 40
      ? ` · ${wx.rain}% lluvia (lleva paraguas)`
      : wx.min <= 7
        ? ' · mañana fría, abrígate'
        : wx.max >= 30
          ? ' · día caluroso'
          : '';
    sections.push(`Clima${city ? ` (${city})` : ''}: ${wx.now}° ${wx.sky} · mín ${wx.min}° / máx ${wx.max}°${tip}`);
  }

  if (agendaItems.length) {
    const list = agendaItems.slice(0, 3).map((e) => `  • ${e.time ? `${e.time} ` : ''}${e.title}`).join('\n');
    sections.push(`Agenda de hoy:\n${list}`);
  }

  if (tasksToday.length || openTasksCount > 0) {
    const lines = tasksToday.slice(0, 4).map((t) => `  • ${t}`);
    const rest = Math.max(0, openTasksCount - tasksToday.length);
    if (rest > 0) lines.push(`  • ${rest} pendiente(s) más sin fecha`);
    sections.push(`Pendientes:\n${lines.join('\n')}`);
  }

  if (waPending.length || waAnswered > 0) {
    const parts = [];
    if (waPending.length) parts.push(`${waPending.length} chat(s) esperando tu atención (${waPending.slice(0, 3).join(', ')})`);
    if (waAnswered > 0) parts.push(`${waAnswered} respondido(s) por Corvy`);
    sections.push(`WhatsApp: ${parts.join(' · ')}`);
  }

  if (prodSites.length) {
    const down = prodSites.filter((s) => s.up === false);
    if (down.length) {
      sections.push(`Producción (ALERTA): ${down.map((s) => `${s.name} (${s.error || 'caída'})`).join(', ')}`);
    } else {
      const upCount = prodSites.filter((s) => s.up === true).length;
      if (upCount > 0) sections.push(`Producción: todo arriba (${upCount}/${prodSites.length})`);
    }
  }

  if (mail) {
    if (mail.count) {
      const subjects = (mail.items || []).slice(0, 3).map((m) => `  • ${m.subject}`).join('\n');
      sections.push(`Correo: ${mail.count} sin leer${subjects ? `\n${subjects}` : ''}`);
    } else {
      sections.push('Correo: bandeja al día.');
    }
  }

  if (pc && Number.isFinite(Number(pc.diskFreeGb)) && Number(pc.diskFreeGb) < 40) {
    sections.push(`PC: poco espacio en disco (${pc.diskFreeGb} GB libres).`);
  }

  return sections.join('\n\n');
}

/** Genera texto y audio WAV del resumen matinal (usa gemini.textToSpeech: SpeechSynthesizer sin clave o Gemini TTS con clave). */
async function buildMorningAudio(parts = {}, ttsOpts = {}) {
  const text = buildMorning(parts);
  if (!text) return { text: '', audio: null };
  const gemini = require('../ai/gemini');
  const audio = await gemini.textToSpeech(text.replace(/•\s*/g, ''), ttsOpts);
  return { text, audio };
}

module.exports = { geocode, weather, buildMorning, buildMorningAudio };

if (require.main === module) {
  const assert = require('assert');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const txt = buildMorning({ ownerName: 'Alex', mail: { count: 2, items: [{ subject: 'Hola' }] }, wx: { now: 12, sky: 'despejado', min: 8, max: 24, rain: 60 }, city: 'Santiago', pc: { diskFreeGb: 25, uptimeHours: 30 }, waPending: ['equipo'] });
  assert.ok(txt.includes('lleva paraguas') && txt.includes('2 sin leer') && txt.includes('25 GB') && txt.includes('equipo'));
  assert.strictEqual(buildMorning({}), '');
  const tmpWav = path.join(os.tmpdir(), `corvy-daily-${Date.now()}.wav`);
  // Sin clave de verdad: si no, encuentra la de opencode/config y llama a Gemini TTS por la red.
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  const missing = path.join(os.tmpdir(), 'corvy-no-existe.json');
  buildMorningAudio({ wx: { now: 18, sky: 'despejado', min: 10, max: 24, rain: 10 } }, {
    outPath: tmpWav,
    apiKey: '',
    configPath: missing,
    opencodeAuthPath: missing,
    ttsFallbackRunner: async (_t, out) => fs.writeFileSync(out, 'RIFFdaily'),
  }).then((res) => {
    assert.ok(res.text.includes('18°'));
    assert.strictEqual(fs.readFileSync(tmpWav, 'utf8'), 'RIFFdaily');
    try { fs.unlinkSync(tmpWav); } catch {}
    console.log('OK daily.js');
  }).catch((e) => { console.error(e); process.exit(1); });
}
