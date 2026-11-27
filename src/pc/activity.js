/**
 * Corvy — Actividad del PC por día (data/activity.json) y resumen semanal del domingo (0 tokens).
 *   tick(gaming) cada minuto: suma 1 min encendido y, si hay juego en pantalla completa, 1 min a ese juego.
 *   weekly(): horas de PC y juegos, tokens de IA, pedidos, pendientes hechos y entregas de la semana que viene.
 * Autotest: node src/activity.js
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const ACTIVITY_PATH = path.join(DATA_DIR, 'activity.json');
const USAGE_PATH = path.join(DATA_DIR, 'usage.jsonl');
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const load = () => { try { return JSON.parse(fs.readFileSync(ACTIVITY_PATH, 'utf8')) || {}; } catch { return {}; } };

// El juego llega como título de ventana; se acorta para que "League of Legends (TM) Client" cuente como uno.
const gameName = (s) => String(s || 'Juego').replace(/\s*[-–|(].*$/, '').trim().slice(0, 40) || 'Juego';

function tick(gaming, now = new Date(), data = null) {
  const all = data || load();
  const k = dayKey(now);
  const d = all[k] || (all[k] = { on: 0, game: 0, games: {} });
  d.on += 1;
  if (gaming?.active) {
    d.game += 1;
    const g = gameName(gaming.app);
    d.games[g] = (d.games[g] || 0) + 1;
  }
  if (!data) {
    // 60 días bastan para comparar semanas.
    for (const key of Object.keys(all)) if (Date.parse(key) < now.getTime() - 60 * 86400000) delete all[key];
    fs.writeFileSync(ACTIVITY_PATH, JSON.stringify(all), 'utf8');
  }
  return all;
}

const lastDays = (n, now) => Array.from({ length: n }, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
const hours = (min) => (min >= 60 ? `${Math.round(min / 6) / 10} h` : `${min} min`);

function tokensSince(since) {
  let total = 0;
  let calls = 0;
  try {
    for (const l of fs.readFileSync(USAGE_PATH, 'utf8').split('\n')) {
      if (!l) continue;
      try { const e = JSON.parse(l); if (Date.parse(e.t) >= since) { total += (e.in || 0) + (e.out || 0); calls += 1; } } catch {}
    }
  } catch {}
  return { total, calls };
}

/** Texto del resumen semanal. requests y tasksDone los pasa bot.js (vienen de brain y tasks). */
function weekly({ now = new Date(), data = null, requests = 0, tasksDone = 0, inacapNext = [], usage = null } = {}) {
  const all = data || load();
  const days = lastDays(7, now).map((k) => all[k]).filter(Boolean);
  const prev = lastDays(14, now).slice(7).map((k) => all[k]).filter(Boolean);
  const sum = (arr, f) => arr.reduce((s, d) => s + (d[f] || 0), 0);
  const on = sum(days, 'on');
  const game = sum(days, 'game');
  const games = {};
  for (const d of days) for (const [g, m] of Object.entries(d.games || {})) games[g] = (games[g] || 0) + m;
  const top = Object.entries(games).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const prevGame = sum(prev, 'game');
  const u = usage || tokensSince(now.getTime() - 7 * 86400000);
  const lines = [
    `• PC encendido ${hours(on)} esta semana.`,
    game ? `• Jugaste ${hours(game)}${top.length ? ` (${top.map(([g, m]) => `${g} ${hours(m)}`).join(', ')})` : ''}${prev.length ? `, ${game > prevGame ? 'más' : 'menos'} que la semana pasada (${hours(prevGame)})` : ''}.` : '• No jugaste esta semana.',
    `• Me pediste ${requests} cosas; la IA gastó ${u.total >= 1e6 ? `${(u.total / 1e6).toFixed(1)} M` : `${Math.round(u.total / 1000)} K`} tokens en ${u.calls} llamadas.`,
    `• Pendientes completados: ${tasksDone}.`
  ];
  if (inacapNext.length) lines.push(`• Inacap la próxima semana:\n${inacapNext.slice(0, 6).map((e) => `   ${e.due.toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric' })}: ${e.course ? `[${e.course}] ` : ''}${e.title}`).join('\n')}`);
  else lines.push('• Inacap: nada vence la próxima semana.');
  return lines.join('\n');
}

module.exports = { tick, weekly, gameName, ACTIVITY_PATH };

if (require.main === module) {
  const assert = require('assert');
  const now = new Date(2026, 10, 15, 20, 0);
  const data = {};
  for (let i = 0; i < 120; i++) tick({ active: false }, now, data);
  for (let i = 0; i < 90; i++) tick({ active: true, app: 'League of Legends (TM) Client' }, now, data);
  assert.strictEqual(data['2026-11-15'].on, 210);
  assert.deepStrictEqual(data['2026-11-15'].games, { 'League of Legends': 90 });
  const txt = weekly({ now, data, requests: 12, tasksDone: 3, usage: { total: 2500000, calls: 40 }, inacapNext: [{ due: new Date(2026, 10, 18), course: 'Redes', title: 'Control' }] });
  assert.ok(txt.includes('PC encendido 3.5 h') && txt.includes('League of Legends 1.5 h') && txt.includes('2.5 M tokens') && txt.includes('[Redes] Control'));
  console.log('OK activity.js');
}
