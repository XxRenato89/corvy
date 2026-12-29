#!/usr/bin/env node
/**
 * Corvy — Reglas comunes de WhatsApp: qué chat es el pedido y si un mensaje de verdad apareció en él.
 * Las usan wa-send (browser-ctl), el canal directo (wa-direct) y el revisor automático (wa-auto).
 *
 * Autotest: node src/browser/wa-match.js
 */
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Mismo nombre, sin mirar mayúsculas, tildes ni emojis. Un nombre de puros emojis se compara tal cual. */
function sameChat(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (!x && !y) return String(a || '').trim() === String(b || '').trim() && Boolean(String(a || '').trim());
  return x === y;
}

/** "Leo" calza con "Leo B.", pero "Ana" no calza con "Mariana" ni "A" con "Amigos". */
function startsLike(name, wanted) {
  const w = norm(wanted);
  return w.length >= 3 && `${norm(name)} `.startsWith(`${w} `);
}

/** Elige el chat pedido: { name } | { ambiguous: [nombres] } | {} si no está. Nunca adivina entre dos. */
function pickChat(names, wanted) {
  const list = [...new Set((names || []).filter(Boolean))];
  const exact = list.filter((n) => sameChat(n, wanted));
  const hits = exact.length ? exact : list.filter((n) => startsLike(n, wanted));
  if (hits.length > 1) return { ambiguous: hits };
  return hits.length ? { name: hits[0] } : {};
}

const messageSig = (m) => [m.from, m.meta || '', m.text || '', m.hasAudio ? 'a' : '', m.hasImage ? 'i' : '', m.hasVideo ? 'v' : ''].join('|');

/** Mensajes que no estaban en la lectura anterior. Cuenta repetidos: dos fotos en el mismo minuto son dos mensajes. */
function freshMessages(prevSigs, messages) {
  const left = new Map();
  for (const s of prevSigs || []) left.set(s, (left.get(s) || 0) + 1);
  return (messages || []).filter((m) => {
    const s = messageSig(m);
    const n = left.get(s) || 0;
    if (n) left.set(s, n - 1);
    return !n;
  });
}

const flat = (s) => norm(s).replace(/ /g, '');

/** ¿Entre los mensajes nuevos está lo que se envió? want: { text } o { file, caption }. */
function hasSent(fresh, all, { text = '', file = '' } = {}) {
  const own = (all || []).some((m) => m.from === 'yo') ? (fresh || []).filter((m) => m.from === 'yo') : (fresh || []);
  if (!file) {
    const want = flat(text).slice(0, 200);
    return own.some((m) => (want ? flat(m.text).includes(want) : true));
  }
  const base = String(file).split(/[\\/]/).pop();
  const stem = flat(base.replace(/\.[^.]+$/, '')).slice(0, 12);
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(base) && own.some((m) => m.hasImage)) return true;
  if (/\.(mp4|mov|3gp|m4v)$/i.test(base) && own.some((m) => m.hasVideo || m.hasImage)) return true;
  if (/\.(mp3|ogg|m4a|wav|opus)$/i.test(base) && own.some((m) => m.hasAudio)) return true;
  return Boolean(stem) && own.some((m) => flat(m.text).includes(stem));
}

/** Relee el chat hasta ver lo enviado. readChat() devuelve { chatTitle, messages }. */
async function confirmSent(readChat, chatName, before, want, { tries = 6, waitMs = 1000 } = {}) {
  const prev = (before || []).map(messageSig);
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, waitMs));
    const d = await readChat().catch(() => null);
    if (d && sameChat(d.chatTitle, chatName) && hasSent(freshMessages(prev, d.messages), d.messages, want)) return true;
  }
  return false;
}

module.exports = { norm, sameChat, pickChat, messageSig, freshMessages, hasSent, confirmSent };

if (require.main === module) {
  const assert = require('assert');
  assert.ok(sameChat('Pía🐷', 'pia') && sameChat('🐷', '🐷'));
  assert.ok(!sameChat('🐷', '🔥') && !sameChat('Amigos', 'A') && !sameChat('', ''));
  assert.deepStrictEqual(pickChat(['Amigos', 'Mariana', 'A'], 'a'), { name: 'A' });
  assert.deepStrictEqual(pickChat(['Amigos', 'Mariana'], 'A'), {}, 'un nombre corto no calza con cualquiera');
  assert.deepStrictEqual(pickChat(['Mariana', 'Ana Pérez'], 'ana'), { name: 'Ana Pérez' });
  assert.deepStrictEqual(pickChat(['Ana Pérez', 'Ana Soto'], 'Ana'), { ambiguous: ['Ana Pérez', 'Ana Soto'] });
  assert.deepStrictEqual(pickChat(['Ana', 'Ana Soto'], 'Ana'), { name: 'Ana' });

  const foto = { from: 'Leo B.', text: 'Leo B.\n20:47', hasImage: true };
  assert.strictEqual(freshMessages([messageSig(foto)], [foto, foto]).length, 1);
  const old = [{ from: 'yo', meta: '[10:00] Yo:', text: 'ok' }];
  assert.ok(!hasSent(freshMessages(old.map(messageSig), old), old, { text: 'ok' }), 'un "ok" viejo no prueba el nuevo');
  const now = [...old, { from: 'yo', meta: '[10:05] Yo:', text: 'ok' }];
  assert.ok(hasSent(freshMessages(old.map(messageSig), now), now, { text: '*ok*' }));
  const other = [...old, { from: 'Ana', text: 'ok' }];
  assert.ok(!hasSent(freshMessages(old.map(messageSig), other), other, { text: 'ok' }), 'lo que escribe el otro no cuenta');
  const doc = [...old, { from: 'yo', text: 'Informe_final.md\nMD · 4 kB\n22:44' }];
  assert.ok(hasSent(freshMessages(old.map(messageSig), doc), doc, { file: 'C:\\x\\Informe_final.md' }));
  assert.ok(!hasSent([], doc, { file: 'C:\\x\\Informe_final.md' }));
  (async () => {
    const opts = { tries: 2, waitMs: 1 };
    assert.strictEqual(await confirmSent(async () => ({ chatTitle: 'A', messages: now }), 'a', old, { text: 'ok' }, opts), true);
    assert.strictEqual(await confirmSent(async () => ({ chatTitle: 'Amigos', messages: now }), 'A', old, { text: 'ok' }, opts), false, 'otro chat abierto');
    assert.strictEqual(await confirmSent(async () => { throw new Error('x'); }, 'A', old, { text: 'ok' }, opts), false);
    console.log('OK wa-match.js');
  })().catch((e) => { console.error(e); process.exit(1); });
}
