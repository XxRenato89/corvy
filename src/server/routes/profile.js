/** Corvy — Rutas del panel. Lo que Corvy sabe del usuario y el asistente de primera vez. */
const { writeFileAtomic } = require('../../lib/atomic-write');
const opencode = require('../../ai/opencode');
const setup = require('../setup');
const profile = require('../../ai/profile');
const { isLocalDesktop } = require('../panel/auth');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, saveConfig, refreshEngines, agy, syncAgent, brain, sendJson, readBody, browserBridge } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    // Asistente de Tailscale (acceso desde el teléfono): estado, instalación y enlace para iniciar sesión.
    // Asistente de primera vez: detecta agy, opencode, Ollama y la extensión, y guarda nombre y fin del asistente.
    // "Lo que sé de ti": memoria, reglas, atajos, rutinas, nombre y usos, visibles y corregibles.
    if (req.method === 'GET' && pathname === '/api/profile') {
      return sendJson(res, 200, { ok: true, ...profile.read(config), ideas: brain.ideas() });
    }
    if (req.method === 'GET' && pathname === '/api/profile/export') {
      const name = `perfil-corvy-${new Date().toISOString().slice(0, 10)}.json`;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
      return res.end(JSON.stringify(profile.exportProfile(config), null, 2));
    }
    if (req.method === 'POST' && pathname === '/api/profile') {
      const body = JSON.parse(await readBody(req, 2000000) || '{}');
      try {
        if (body.action === 'identity') {
          const name = String(body.ownerName || '').trim().slice(0, 40);
          if (!name) throw new Error('Tu nombre o alias no puede quedar vacío.');
          config.ownerName = name;
          config.uses = profile.cleanUses(body.uses);
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Guardado. Lo uso desde tu próximo mensaje.' });
        }
        if (body.action === 'features') {
          config.features = profile.cleanFeatures(body.features);
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Listo, ya quedó así.' });
        }
        if (body.action === 'edit') { profile.editLine(body.kind, Number(body.line), body.old, body.text); syncAgent?.(); return sendJson(res, 200, { ok: true, message: body.text ? 'Corregido.' : 'Olvidado.' }); }
        if (body.action === 'add') { profile.addFact(body.text); return sendJson(res, 200, { ok: true, message: 'Lo voy a recordar.' }); }
        if (body.action === 'delete_shortcut') { brain.deleteShortcut(String(body.trigger || '')); return sendJson(res, 200, { ok: true, message: 'Atajo borrado.' }); }
        if (body.action === 'delete_routine') {
          const list = brain.loadRoutines().filter((_, i) => i !== Number(body.index));
          writeFileAtomic(brain.ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
          return sendJson(res, 200, { ok: true, message: 'Rutina borrada.' });
        }
        if (body.action === 'import') {
          const who = profile.importProfile(body.profile);
          if (who.ownerName) config.ownerName = who.ownerName;
          config.uses = who.uses;
          saveConfig(config); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Perfil importado. Tu perfil anterior quedó respaldado.' });
        }
        if (body.action === 'reset') {
          if (body.confirm !== 'olvidar') throw new Error('Escribe "olvidar" para confirmar.');
          profile.reset(); syncAgent?.();
          return sendJson(res, 200, { ok: true, message: 'Olvidé todo lo aprendido. Quedó un respaldo en data/memory-backups.' });
        }
        throw new Error('Acción desconocida.');
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/setup') {
      const engines = urlObj.searchParams.get('detect') === '1' ? await setup.status({ agy, opencode, browserBridge }) : null;
      return sendJson(res, 200, { ok: true, done: !!config.setupDone, ownerName: config.ownerName || '', uses: profile.cleanUses(config.uses), usesCatalog: profile.USES, engines });
    }
    if (req.method === 'POST' && pathname === '/api/setup') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action) {
        // Instalar o abrir ventanas solo desde este PC, nunca desde el teléfono o el túnel.
        if (!isLocalDesktop(req)) return sendJson(res, 403, { ok: false, message: 'Esto se hace desde el PC donde corre Corvy.' });
        return sendJson(res, 200, await setup.act(body.action, { agy }));
      }
      if (typeof body.ownerName === 'string') config.ownerName = body.ownerName.trim().slice(0, 40);
      if (Array.isArray(body.uses)) config.uses = profile.cleanUses(body.uses);
      if (body.done && !config.ownerName) return sendJson(res, 400, { ok: false, message: 'Falta tu nombre o alias.' });
      if (body.done) { config.setupDone = true; refreshEngines?.().catch?.(() => {}); syncAgent?.(); }
      saveConfig(config);
      return sendJson(res, 200, { ok: true, message: body.done ? 'Corvy quedó listo.' : 'Guardado.' });
    }

    return NEXT;
  };
};
