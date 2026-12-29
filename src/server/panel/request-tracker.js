/**
 * Corvy — Sigue un pedido del chat de principio a fin: anota cada paso para la línea de tiempo (request-log.js) y
 * saca las fotos de antes y después para poder deshacerlo (checkpoint.js). Nada de esto puede frenar la respuesta.
 */
const path = require('path');
const requests = require('../../ai/request-log');
const checkpoint = require('../../ai/checkpoint');
const planner = require('../../ai/planner');

const MAX_WARM = 3;
const WARM_AFTER = 45000;
const lastRoots = new Map(); // chatId -> carpetas del pedido anterior

// Recorrer Proyectos en cada mensaje sería lento: la lista vale 5 minutos.
let projects = { at: 0, dir: '', list: [] };
function knownProjects(dir) {
  if (projects.dir !== dir || Date.now() - projects.at > 5 * 60000) projects = { at: Date.now(), dir, list: planner.listProjects(dir) };
  return projects.list;
}

/** Carpetas que este pedido probablemente tocará: los proyectos que nombra y las del pedido anterior del chat. */
function likelyRoots(chatId, text, projectsDir) {
  const mentioned = planner.projectsMentioned(text, knownProjects(projectsDir)).map((p) => checkpoint.rootOf(path.join(projectsDir, p.dir), projectsDir));
  return [...new Set([...mentioned, ...(lastRoots.get(chatId) || [])].filter(Boolean))].slice(0, MAX_WARM);
}

function track(job, { projectsDir }) {
  const { id, chatId } = job;
  requests.start({ id, chatId, title: job.text, engine: job.engine });
  let warming = null;
  try {
    const roots = likelyRoots(chatId, job.text, projectsDir);
    if (roots.length) warming = checkpoint.beforeAsync(id, { roots });
  } catch {}
  let ended = false;
  return {
    tool: (name, info) => requests.add(id, requests.toolEvent(name, info)),
    note: (text) => requests.add(id, { type: 'note', text }),
    engine: (model, why) => requests.add(id, { type: 'model', text: `${model}${why ? ` (${why})` : ''}` }),
    usage: (u) => requests.add(id, { type: 'usage', ...u }),
    /** Cierra el pedido y devuelve qué archivos cambió. */
    async end(status = 'done') {
      if (ended) return [];
      ended = true;
      await warming;
      const roots = (checkpoint.load(id)?.roots || []).filter((r) => r.before).map((r) => r.root);
      const changes = (await checkpoint.afterAsync(id)) || [];
      if (roots.length) lastRoots.set(chatId, roots);
      if (lastRoots.size > 100) lastRoots.delete(lastRoots.keys().next().value);
      requests.finish(id, { status, ms: Date.now() - (job.startedAt || job.createdAt), engine: job.engine });
      return changes;
    }
  };
}

/** Al arrancar: los pedidos que cortó un reinicio también se pueden deshacer. */
async function recover() {
  const cut = requests.readActive();
  requests.resetActive();
  for (const a of cut) await checkpoint.afterAsync(a.id);
  setTimeout(() => checkpoint.warmAsync(), WARM_AFTER).unref();
}

module.exports = { track, recover };
