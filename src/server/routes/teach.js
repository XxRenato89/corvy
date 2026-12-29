/** Corvy — Rutas del panel. Aprender mirando: grabar, revisar, guardar, repetir y borrar habilidades. */
const recorder = require('../../teach/recorder');
const store = require('../../teach/skill-file');
const replay = require('../../teach/replay');
const { NEXT } = require('./next');

let playing = null;

module.exports = (ctx) => {
  const { sendJson, readBody } = ctx;

  const summary = () => ({
    skills: store.list().map((s) => ({ name: s.name, title: s.title, createdAt: s.createdAt, steps: recorder.view(s.steps) })),
    draft: recorder.draft() ? { steps: recorder.view(recorder.draft()) } : null,
    playing: playing ? { name: playing.name, step: playing.step, total: playing.total, text: playing.text } : null
  });

  async function act(body) {
    switch (body.action) {
      case 'start':
        if (playing) throw new Error('Estoy repitiendo una habilidad. Espera a que termine.');
        return { ...(await recorder.start()), message: 'Te estoy mirando. Haz la tarea y al final toca «Terminar».' };
      case 'stop': {
        const { steps } = await recorder.stop({ discard: body.discard === true });
        return { ...summary(), message: body.discard ? 'Grabación descartada.' : steps.length ? `Vi ${steps.length} pasos. Revísalos y ponle nombre.` : 'No vi ningún paso.' };
      }
      case 'discard':
        recorder.clearDraft();
        return summary();
      case 'save': {
        const draft = recorder.draft();
        if (!draft) throw new Error('No hay una grabación para guardar.');
        const keep = Array.isArray(body.keep) ? draft.filter((_, i) => body.keep.includes(i)) : draft;
        const skill = store.save({ title: body.title, steps: keep });
        recorder.clearDraft();
        return { ...summary(), message: `Aprendido: «${skill.title}». Pídemelo cuando quieras.` };
      }
      case 'delete':
        store.remove(String(body.name));
        return { ...summary(), message: 'Habilidad borrada.' };
      case 'cancel':
        if (playing) playing.cancelled = true;
        return { message: 'Deteniendo…' };
      case 'run': {
        if (playing) throw new Error('Ya estoy repitiendo una habilidad.');
        if (recorder.recording()) throw new Error('Termina primero la grabación.');
        const skill = store.load(String(body.name));
        const mine = { name: skill.name, step: 0, total: skill.steps.length, text: '', cancelled: false };
        playing = mine;
        try {
          return { result: await replay.run(skill, {
            from: Math.max(1, Number(body.from) || 1), confirm: body.confirm === true, values: body.values && typeof body.values === 'object' ? body.values : {},
            cancelled: () => mine.cancelled, onStep: (n, text) => { mine.step = n; mine.text = text; }
          }) };
        } finally { playing = null; }
      }
      default: throw new Error('Acción no válida.');
    }
  }

  return async function handle(req, res, { pathname }) {
    if (pathname !== '/api/teach') return NEXT;
    try {
      if (req.method === 'GET') return sendJson(res, 200, { ok: true, ...(await recorder.status()), ...summary() });
      if (req.method === 'POST') return sendJson(res, 200, { ok: true, ...(await act(JSON.parse(await readBody(req) || '{}'))) });
    } catch (e) {
      return sendJson(res, 400, { ok: false, message: e.message });
    }
    return NEXT;
  };
};
