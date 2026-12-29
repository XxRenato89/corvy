/** Corvy — Planificador. Proyectos del PC: cuáles hay, cuál nombró el usuario y en qué carpeta trabajar. */
const fs = require('fs');
const path = require('path');

// --- Carpeta del proyecto ----------------------------------------------------------------------------
const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'composer.json', 'pubspec.yaml', 'index.html'];
const isProjectDir = (dir) => PROJECT_MARKERS.some((f) => fs.existsSync(path.join(dir, f)));

/** Proyectos reales dentro de Proyectos, también los agrupados en carpetas ("Clientes/MiApp"), con el nombre de su repo como alias. */
function listProjects(projectsDir, depth = 3) {
  const out = [];
  const walk = (dir, rel, left) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      const relDir = rel ? `${rel}/${e.name}` : e.name;
      if (isProjectDir(abs)) {
        const names = [e.name];
        try {
          const repo = fs.readFileSync(path.join(abs, '.git', 'config'), 'utf8').match(/url\s*=\s*\S*[/:]([^/\s]+?)(?:\.git)?\s*$/m);
          if (repo && repo[1].toLowerCase() !== e.name.toLowerCase()) names.push(repo[1]);
        } catch {}
        out.push({ dir: relDir, names });
      } else if (left > 1) walk(abs, relDir, left - 1);
    }
  };
  if (projectsDir) walk(projectsDir, '', depth);
  return out;
}

/** Proyectos nombrados en un texto. "MiApp" no calza dentro de "MiApp-Design". */
function projectsMentioned(text, projects) {
  const t = String(text || '');
  return projects.filter((p) => p.names.some((n) => n.length >= 4
    && new RegExp(`(?<![\\p{L}\\p{N}_-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'iu').test(t)));
}

/**
 * Corrige la carpeta que eligió el modelo. Una carpeta que solo agrupa proyectos ("Clientes") no sirve para compilar:
 * se busca el proyecto nombrado en el pedido y, si no hay, el último nombrado en el chat. Sin uno claro devuelve ''.
 */
function resolveProjectDir(raw, { projectsDir = '', texts = [], projects = null } = {}) {
  const dir = String(raw || '').trim();
  if (!dir || !projectsDir) return dir;
  const abs = path.join(projectsDir, dir);
  const exists = fs.existsSync(abs);
  if (exists && isProjectDir(abs)) return dir;
  const all = projects || listProjects(projectsDir);
  if (!exists) {
    // Nombre suelto de un proyecto agrupado ("MiApp"); si no calza con ninguno, es un proyecto nuevo.
    const base = path.basename(dir.replace(/\\/g, '/')).toLowerCase();
    const same = all.filter((p) => p.names.some((n) => n.toLowerCase() === base));
    return same.length === 1 ? same[0].dir : dir;
  }
  const rel = path.relative(projectsDir, abs).replace(/\\/g, '/').toLowerCase();
  // Carpeta propia sin marcadores y sin proyectos dentro: puede ser un proyecto recién empezado.
  if (rel && !all.some((p) => p.dir.toLowerCase().startsWith(`${rel}/`))) return dir;
  for (const t of texts) {
    const hit = projectsMentioned(t, all);
    if (hit.length === 1) return hit[0].dir;
  }
  return '';
}

/** Textos donde buscar el proyecto, del más al menos relevante: pedido, pasos y últimos turnos del chat. */
function projectHints(mission) {
  const texts = [mission.goal, (mission.steps || []).map((s) => `${s.title} ${s.prompt}`).join('\n')];
  try {
    const chat = mission.chatId ? require('../brain').getChat(mission.chatId) : null;
    for (const t of (chat?.turns || []).slice(-20).reverse()) texts.push(`${t.q || ''}\n${t.a || ''}`);
  } catch {}
  return texts;
}

module.exports = { listProjects, resolveProjectDir, projectHints, projectsMentioned };
