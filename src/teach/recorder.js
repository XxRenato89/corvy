/**
 * Corvy — Aprender mirando: empieza y termina una grabación. La hace el daemon (rust-daemon/src/record.rs), que no
 * guarda qué teclas se escriben ni el contenido de campos de contraseña. Mientras graba hay un aviso en pantalla.
 *   start() · status() · stop() → { steps }
 */
const daemon = require('../pc/pc-daemon');
const { toSteps, describe } = require('./steps');

const MAX_SECONDS = 600;
// Programas donde una letra suelta es un atajo y no texto.
const SINGLE_KEY_APPS = ['blender', 'photoshop', 'illustrator', 'gimp', 'krita', 'inkscape', 'resolve', 'premiere', 'afterfx', 'sketchup', 'maya', '3dsmax', 'zbrush', 'fusion', 'freecad', 'mspaint'];
let session = null;
// Lo grabado espera aquí hasta que el usuario lo revise: nada se guarda en disco sin su nombre.
let draft = null;

const banner = (text, ttl) => daemon.overlayStatus(text, !!text, ttl).catch(() => {});

function endSession() {
  clearInterval(session?.timer);
  session = null;
  banner('', 1);
}

async function start() {
  if (session) throw new Error('Ya estoy grabando. Termina esa primero.');
  draft = null;
  const r = await daemon.call('record_start', { maxSeconds: MAX_SECONDS, singleKeyApps: SINGLE_KEY_APPS });
  if (!r.ok) throw new Error(r.error?.includes('desconocido') ? 'Este PC tiene una versión anterior del ayudante de escritorio. Reinicia Corvy.' : r.error || 'No pude empezar a grabar.');
  const show = () => banner('Corvy está mirando para aprender', 4000);
  session = { at: Date.now(), timer: setInterval(show, 2500) };
  session.timer.unref?.();
  show();
  return status();
}

async function status() {
  if (!session) return { recording: false };
  const r = await daemon.call('record_status', { since: 0 }).catch(() => null);
  return { recording: true, seconds: Math.round((Date.now() - session.at) / 1000), maxSeconds: MAX_SECONDS, ended: r ? !r.running : false, steps: view(toSteps(r?.events || [])) };
}

async function stop({ discard = false } = {}) {
  if (!session) throw new Error('No estoy grabando.');
  const r = await daemon.call('record_stop', {}, { timeoutMs: 8000 }).finally(endSession);
  const steps = discard ? [] : toSteps(r.events || []);
  draft = steps.length ? steps : null;
  return { steps };
}

const view = (steps) => steps.map((s) => ({ text: describe(s), app: s.window.title || s.window.process, action: s.action, name: s.name, sensitive: !!s.sensitive }));

const matchStart = (t) => /^(?:corvy[, ]+)?(?:mira|observa|aprende)\s+(?:c[oó]mo|lo que)\s+(?:lo\s+|se\s+|la\s+)?hago\b[^?]{0,60}$/i.test(String(t).trim()) || /^(?:corvy[, ]+)?te\s+(?:voy a\s+)?ense[ñn](?:o|ar)\s+(?:una tarea|c[oó]mo (?:se hace|hacerlo|lo hago))[.! ]*$/i.test(String(t).trim());
const matchStop = (t) => !!session && /^(?:corvy[, ]+)?(?:listo|ya|ya est[aá]|termin[eé]|deja de mirar|eso es todo|para de mirar)[.! ]*$/i.test(String(t).trim());

module.exports = { start, stop, status, view, matchStart, matchStop, draft: () => draft, clearDraft: () => { draft = null; }, recording: () => !!session };

if (require.main === module) {
  const assert = require('assert');
  for (const t of ['mira cómo lo hago', 'Corvy, aprende como lo hago', 'te voy a enseñar una tarea', 'observa lo que hago']) assert.ok(matchStart(t), t);
  for (const t of ['mira cómo quedó', 'mira cómo lo hago?', 'enséñame a cocinar', 'aprende sobre Roma']) assert.ok(!matchStart(t), t);
  assert.ok(!matchStop('listo'), 'sin grabación, «listo» es otra cosa');
  session = {};
  assert.ok(matchStop('Listo.') && !matchStop('listo 2'));
  console.log('OK recorder.js');
}
