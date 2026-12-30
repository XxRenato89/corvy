/**
 * Corvy — Actividad en vivo: qué está corriendo, qué espera en cola y si algo parece trabado.
 * "Señal" es cualquier novedad real del proceso (texto, herramienta o avance).
 * Autotest: node src/server/activity.js
 */
const QUIET_MS = 45000;
const STALLED_MS = 5 * 60000;
const ENGINES_WITHOUT_STOP = new Set(['ollama', 'openrouter']);
const STEP_NAMES = {
  run_command: 'Ejecutando comando',
  read_file: 'Leyendo archivo',
  write_file: 'Escribiendo archivo',
  edit_file: 'Editando archivo',
  search_web: 'Buscando en internet',
  manage_task: 'Organizando la tarea',
  invoke_subagent: 'Delegando a un ayudante'
};

const toMs = (v) => (v instanceof Date ? v.getTime() : Number(v) || 0);

function stepLabel(step, hasText) {
  if (!step) return hasText ? 'Escribiendo respuesta' : 'Pensando';
  if (STEP_NAMES[step]) return STEP_NAMES[step];
  const clean = String(step).replace(/\s*\(\d{1,3}%\)\s*$/, '');
  return /^[a-z0-9_]+$/.test(clean) ? 'Trabajando' : clean;
}

function health(lastSignalAt, now) {
  const idleMs = Math.max(0, now - lastSignalAt);
  return { idleSec: Math.floor(idleMs / 1000), state: idleMs >= STALLED_MS ? 'stalled' : idleMs >= QUIET_MS ? 'quiet' : 'working' };
}

function percentOf(step) {
  const m = String(step || '').match(/\((\d{1,3})%\)/);
  return m ? Math.min(100, Number(m[1])) : null;
}

function jobItem(j, now, positionOf) {
  const running = j.status === 'running';
  const startedAt = toMs(j.startedAt || j.createdAt);
  const base = {
    id: j.id,
    kind: 'chat',
    chatId: j.chatId || null,
    title: String(j.text || j.chatTitle || 'Tarea').replace(/\s+/g, ' ').slice(0, 70),
    status: j.status,
    elapsedSec: Math.max(0, Math.floor((now - startedAt) / 1000))
  };
  if (!running) return { ...base, state: 'queued', step: 'En cola', detail: '', pct: null, idleSec: 0, queuePos: positionOf?.(j.taskId) || 0, canStop: true };
  return {
    ...base,
    ...health(Math.max(toMs(j.lastSignalAt) || startedAt, j.progress?.updatedAt || 0), now),
    step: j.progress ? j.progress.detail || j.progress.title : stepLabel(j.step, !!j.partial),
    detail: j.progress ? '' : String(j.stepDetail || ''),
    pct: j.progress ? j.progress.pct : percentOf(j.step),
    queuePos: 0,
    canStop: !ENGINES_WITHOUT_STOP.has(j.engine)
  };
}

function build({ jobs = [], active = [], pending = [], positionOf = null, meeting = null, maxParallel = 2, now = Date.now() }) {
  const live = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const linked = new Set(live.map((j) => j.taskId));
  const items = live.map((j) => jobItem(j, now, positionOf));

  for (const t of active) {
    if (linked.has(t.id)) continue;
    items.push({ id: `t${t.id}`, kind: 'background', chatId: t.chatId || null, title: t.title, status: 'running', state: 'working', step: 'Trabajando', detail: '', pct: null, elapsedSec: Math.max(0, Math.floor((now - toMs(t.startedAt || t.createdAt)) / 1000)), idleSec: 0, queuePos: 0, canStop: false });
  }
  for (const t of pending) {
    if (linked.has(t.id)) continue;
    items.push({ id: `t${t.id}`, kind: 'background', chatId: t.chatId || null, title: t.title, status: 'queued', state: 'queued', step: 'En cola', detail: '', pct: null, elapsedSec: Math.max(0, Math.floor((now - toMs(t.createdAt)) / 1000)), idleSec: 0, queuePos: positionOf?.(t.id) || 0, canStop: false });
  }

  const meetingInJob = live.some((j) => j.engine === 'Modo Reunión' && j.status === 'running');
  if (meeting?.processing && !meetingInJob) {
    items.push({ id: 'meeting', kind: 'meeting', chatId: null, title: 'Transcripción de reunión', status: 'running', ...health(meeting.lastProgressAt || now, now), step: 'Transcribiendo', detail: '', pct: meeting.pct ?? null, elapsedSec: Math.max(0, Math.floor((now - (meeting.processingStartedAt || now)) / 1000)), queuePos: 0, canStop: true });
  }
  if (meeting?.recording) {
    items.push({ id: 'recording', kind: 'recording', chatId: null, title: meeting.label ? `Grabando: ${meeting.label}` : 'Grabando reunión', status: 'running', state: 'working', step: 'Grabando audio', detail: '', pct: null, elapsedSec: meeting.elapsedSec || 0, idleSec: 0, queuePos: 0, canStop: false });
  }

  items.sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1) || (a.queuePos - b.queuePos) || (b.elapsedSec - a.elapsedSec));
  return {
    items,
    running: items.filter((i) => i.status === 'running').length,
    queued: items.filter((i) => i.status === 'queued').length,
    maxParallel
  };
}

module.exports = { build, health, stepLabel, percentOf, QUIET_MS, STALLED_MS };

if (require.main === module) {
  const assert = require('assert');
  const now = 1_000_000_000;
  assert.strictEqual(health(now - 10000, now).state, 'working');
  assert.strictEqual(health(now - QUIET_MS, now).state, 'quiet');
  assert.strictEqual(health(now - STALLED_MS, now).state, 'stalled');
  assert.strictEqual(percentOf('Transcribiendo reunión con Whisper (37%)'), 37);
  assert.strictEqual(percentOf('Pensando'), null);
  assert.strictEqual(stepLabel('run_command'), 'Ejecutando comando');
  assert.strictEqual(stepLabel('Transcribiendo reunión con Whisper (37%)'), 'Transcribiendo reunión con Whisper');
  assert.strictEqual(stepLabel('', true), 'Escribiendo respuesta');
  assert.strictEqual(stepLabel('', false), 'Pensando');

  const out = build({
    now,
    jobs: [
      { id: 'j2', taskId: 2, status: 'queued', text: 'en espera', chatId: 'b', engine: 'x', createdAt: now - 5000 },
      { id: 'j1', taskId: 1, status: 'running', text: 'larga', chatId: 'a', engine: 'Modo Reunión', step: 'Transcribiendo (42%)', createdAt: now - 400000, startedAt: now - 390000, lastSignalAt: now - 310000 },
      { id: 'j0', taskId: 9, status: 'done', text: 'lista', createdAt: now - 1000 }
    ],
    active: [{ id: 1, title: 'x', createdAt: new Date(now) }, { id: 7, title: 'Rutina 08:00', createdAt: new Date(now - 60000), startedAt: now - 30000 }],
    pending: [{ id: 2, title: 'y', createdAt: new Date(now) }],
    positionOf: (id) => (id === 2 ? 1 : 0),
    meeting: { processing: 'a.wav (42%)', pct: 42, recording: false }
  });
  assert.deepStrictEqual(out.items.map((i) => i.id), ['j1', 't7', 'j2'], 'sin duplicados y lo terminado no aparece');
  assert.strictEqual(out.running, 2);
  assert.strictEqual(out.queued, 1);
  assert.strictEqual(out.items[0].state, 'stalled');
  assert.strictEqual(out.items[0].pct, 42);
  assert.strictEqual(out.items[0].canStop, true);
  assert.strictEqual(out.items[1].canStop, false, 'las rutinas no se detienen desde la barra');
  assert.strictEqual(out.items[2].queuePos, 1);

  const film = build({ now, jobs: [{ id: 'v', taskId: 3, status: 'running', text: 'video', step: 'run_command', createdAt: now - 600000, startedAt: now - 600000, lastSignalAt: now - 590000, progress: { title: 'Video', detail: 'Dibujando la escena 2 de 7', pct: 41, updatedAt: now - 3000 } }] }).items[0];
  assert.deepStrictEqual([film.state, film.pct, film.step], ['working', 41, 'Dibujando la escena 2 de 7'], 'un trabajo largo con avance no parece trabado');

  const auto = build({ now, meeting: { processing: 'a.wav (10%)', pct: 10, lastProgressAt: now - 1000, processingStartedAt: now - 60000 } });
  assert.strictEqual(auto.items[0].id, 'meeting');
  assert.strictEqual(auto.items[0].elapsedSec, 60);
  assert.strictEqual(build({ now }).items.length, 0);
  console.log('OK activity.js');
}
