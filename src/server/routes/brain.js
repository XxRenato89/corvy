/** Corvy — Rutas del panel. Memoria, atajos y rutinas. */
const fs = require('fs');
const { writeFileAtomic } = require('../../lib/atomic-write');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, setDefaultModel, INSTRUCTIONS_PATH, syncAgent, brain, sendJson, readBody } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'GET' && pathname === '/api/brain') {
      let memory = '';
      try { memory = fs.readFileSync(brain.MEMORY_PATH, 'utf8').trim(); } catch {}
      let instructions = '';
      try { instructions = fs.readFileSync(INSTRUCTIONS_PATH, 'utf8'); } catch {}
      return sendJson(res, 200, { ok: true, history: brain.recentTurns(30), memory, instructions, routines: brain.loadRoutines(), shortcuts: brain.loadShortcuts() });
    }
    // Lo que Corvy aprendió: ideas de atajos/rutinas y lo que sueles hacer a esta hora (0 tokens).
    if (req.method === 'GET' && pathname === '/api/brain/suggest') {
      return sendJson(res, 200, { ok: true, ideas: brain.ideas(), forNow: brain.forNow() });
    }
    if (req.method === 'POST' && pathname === '/api/brain') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add_routine') {
        const time = String(body.time || '').trim();
        const prompt = String(body.prompt || '').trim();
        if (!/^\d{2}:\d{2}$/.test(time) || !prompt) {
          return sendJson(res, 400, { ok: false, message: 'Formato requerido: HH:MM y descripción.' });
        }
        const list = brain.loadRoutines();
        list.push({ time, days: Array.isArray(body.days) && body.days.length ? body.days : [0, 1, 2, 3, 4, 5, 6], prompt });
        writeFileAtomic(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
        return sendJson(res, 200, { ok: true, routines: list });
      }
      if (body.action === 'delete_routine') {
        const list = brain.loadRoutines().filter((_, idx) => idx !== Number(body.index));
        writeFileAtomic(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
        return sendJson(res, 200, { ok: true, routines: list });
      }
      if (body.action === 'save_instructions') {
        fs.writeFileSync(INSTRUCTIONS_PATH, String(body.instructions || '').slice(0, 8000), 'utf8');
        // Las sesiones tibias ya recibieron el preámbulo viejo: se reinician para que el próximo mensaje lo lleve nuevo.
        syncAgent();
        setDefaultModel(config.defaultModel);
        return sendJson(res, 200, { ok: true, message: 'Instrucciones guardadas. Corvy las usa desde el próximo mensaje.' });
      }
      if (body.action === 'accept_idea') {
        const message = brain.acceptIdea(String(body.id || ''));
        if (!message) return sendJson(res, 404, { ok: false, message: 'Esa sugerencia ya no aplica.' });
        return sendJson(res, 200, { ok: true, message });
      }
      if (body.action === 'dismiss_idea') {
        brain.dismissIdea(String(body.id || ''));
        return sendJson(res, 200, { ok: true, message: 'No te lo vuelvo a sugerir.' });
      }
      if (body.action === 'delete_shortcut') {
        brain.deleteShortcut(String(body.trigger || ''));
        return sendJson(res, 200, { ok: true, shortcuts: brain.loadShortcuts() });
      }
      if (body.action === 'save_memory') {
        fs.writeFileSync(brain.MEMORY_PATH, String(body.memory || ''), 'utf8');
        return sendJson(res, 200, { ok: true, message: 'Memoria actualizada.' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción brain desconocida.' });
    }

    return NEXT;
  };
};
