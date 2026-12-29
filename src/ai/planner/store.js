/** Corvy — Planificador. Misiones guardadas en data/missions.json: leer, guardar, reanudar y cuáles están corriendo. */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..', '..');
let MISSIONS_FILE = path.join(ROOT, 'data', 'missions.json');
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeFileAtomic(f, JSON.stringify(obj, null, 2), 'utf8');
};

const STALE_RUNNING_MS = 30 * 60 * 1000;
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
function loadMissions() {
  const list = readJson(MISSIONS_FILE, []);
  if (!Array.isArray(list)) return [];
  // Un plan "running" sin cambios en 30 min quedó colgado (reinicio del servidor): se muestra pausado para poder reanudarlo.
  const now = Date.now();
  return list.map((m) => (m?.status === 'running' && now - Date.parse(m.updatedAt || m.createdAt || 0) > STALE_RUNNING_MS
    ? { ...m, status: 'paused', pauseReason: m.pauseReason || 'Se interrumpió (Corvy se reinició). Reanúdalo para seguir.' }
    : m));
}

function saveMissions(list) {
  writeJson(MISSIONS_FILE, list.slice(0, 40));
}
function getMission(id) {
  return loadMissions().find((m) => m.id === id) || null;
}
function upsertMission(mission) {
  const list = loadMissions().filter((m) => m.id !== mission.id);
  list.unshift({ ...mission, updatedAt: new Date().toISOString() });
  saveMissions(list);
  return list[0];
}

// ============================================================================
// Especificación 2: informe de entrega, revisión del objetivo, "continúa", lecciones, plantillas y métricas.
// ============================================================================
const dataPath = (name) => path.join(path.dirname(MISSIONS_FILE), name);

// --- "Continúa" con contexto ------------------------------------------------------------------------
const CONTINUE_RE = /^(?:ya\s*,?\s*)?(?:ok\s*,?\s*)?(?:contin[uú]a(?:r)?|sigue|segu[ií]|dale|termina(?:lo)?|retoma(?:lo)?|reanuda(?:lo)?|prosigue|contin[uú]a\s+(?:con\s+)?(?:eso|lo\s+que\s+(?:quedaste|estabas)(?:\s+haciendo)?|donde\s+quedaste)|sigue\s+(?:con\s+)?(?:eso|donde\s+quedaste|lo\s+que\s+estabas\s+haciendo))(?:\s+por\s+favor|\s+porfa)?[.!]*$/i;
const CONTINUE_PLUS_RE = /^(?:ya\s*,?\s*)?(?:y\s+)?(?:contin[uú]a|sigue|dale)?\s*,?\s*y\s+ahora\s+(.{4,400})$/i;
function matchContinuation(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 420) return null;
  const n = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  if (n.length <= 60 && CONTINUE_RE.test(n.normalize('NFC'))) return { kind: 'continue', extra: '' };
  const plus = t.match(CONTINUE_PLUS_RE);
  if (plus) return { kind: 'continue', extra: plus[1].trim() };
  return null;
}

/**
 * Misión que retoma "continúa": la que está corriendo en este chat (para no saltar a un plan viejo) o, si no hay,
 * la última que quedó pausada, esperando aprobación o cortada por un reinicio.
 */
function findResumableMission(chatId) {
  if (!chatId) return null;
  const own = loadMissions().filter((m) => m.chatId === chatId);
  const active = own.find((m) => activeRuns.has(m.id));
  if (active) return active;
  return own
    .filter((m) => ['paused', 'waiting_approval', 'pending', 'running'].includes(m.status))
    .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0))[0] || null;
}

// --- Aprender de cada misión (0 tokens) --------------------------------------------------------------
function appendJsonlFile(file, obj) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8'); } catch {}
}
const activeRuns = new Set();

module.exports = {
  readJson, ROOT, activeRuns, upsertMission, appendJsonlFile, dataPath, writeJson, getMission, sleep, matchContinuation, findResumableMission, loadMissions,
  getFile: () => MISSIONS_FILE,
  setFile: (f) => { MISSIONS_FILE = f; }
};
