/**
 * Corvy — Revisión de GitHub y proyectos locales (0 tokens; solo lee, nunca hace push ni crea nada):
 *   - repos de GitHub sin README
 *   - repos locales con cambios sin commit, commits sin subir o sin remoto
 *   - proyectos activos (últimos 30 días) sin git
 * "ordena mi github" va a la IA (skill git), que pide confirmación antes de cada push.
 *   node src/github.js
 * Autotest: node src/github.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PROYECTOS = require('../paths').projectsDir();
const SKIP = /^(node_modules|\.git|dist|build|Archivo|\.expo|android|ios)$/i;
const run = (bin, args, cwd) => new Promise((resolve) => {
  execFile(bin, args, { cwd, windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (e, out) => resolve({ ok: !e, out: String(out || '') }));
});

// Proyectos = carpetas de 2 niveles (Área/Proyecto); un repo puede estar algo más adentro.
function projectDirs(root = PROYECTOS) {
  const out = [];
  for (const area of safeDir(root)) {
    if (SKIP.test(area)) continue;
    for (const p of safeDir(path.join(root, area))) if (!SKIP.test(p)) out.push(path.join(root, area, p));
  }
  return out;
}
function safeDir(d) { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } }

function findRepo(dir, depth = 2) {
  if (fs.existsSync(path.join(dir, '.git'))) return dir;
  if (!depth) return null;
  for (const c of safeDir(dir)) { if (SKIP.test(c)) continue; const r = findRepo(path.join(dir, c), depth - 1); if (r) return r; }
  return null;
}

function lastChange(dir, depth = 3) {
  let newest = 0;
  const walk = (d, n) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (SKIP.test(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (n) walk(p, n - 1); } else { try { newest = Math.max(newest, fs.statSync(p).mtimeMs); } catch {} }
    }
  };
  walk(dir, depth);
  return newest;
}

/** "## main...origin/main [ahead 2]" + líneas de cambios -> { dirty, ahead, remote } */
function parseStatus(out) {
  const lines = out.split('\n').filter(Boolean);
  const head = lines[0] || '';
  return { dirty: lines.length - 1, ahead: Number((head.match(/ahead (\d+)/) || [])[1] || 0), remote: head.includes('...') };
}

/** Vulnerabilidades graves de `npm audit --json`: { high, critical } o null si no se pudo leer. */
function auditCounts(out) {
  try { const v = JSON.parse(out).metadata.vulnerabilities; return { high: v.high || 0, critical: v.critical || 0 }; } catch { return null; }
}

async function report({ now = Date.now(), deps = false } = {}) {
  const local = [];
  const noGit = [];
  const vulns = [];
  for (const dir of projectDirs()) {
    const repo = findRepo(dir);
    const name = path.relative(PROYECTOS, repo || dir);
    if (!repo) {
      if (now - lastChange(dir) < 30 * 86400000) noGit.push(name);
      continue;
    }
    const st = parseStatus((await run('git', ['status', '--porcelain', '-b'], repo)).out);
    if (st.dirty || st.ahead || !st.remote) local.push({ name, ...st });
    // npm audit sale con error cuando encuentra algo: igual se lee su salida. Solo dependencias de producción.
    if (deps && fs.existsSync(path.join(repo, 'package-lock.json'))) {
      const a = auditCounts((await run('cmd.exe', ['/d', '/c', 'npm', 'audit', '--json', '--omit=dev'], repo)).out);
      if (a && a.high + a.critical) vulns.push({ name, ...a });
    }
  }
  let remote = [];
  const list = await run('gh', ['repo', 'list', '--limit', '60', '--json', 'name,nameWithOwner,isArchived,pushedAt']);
  if (list.ok) {
    const repos = JSON.parse(list.out || '[]').filter((r) => !r.isArchived);
    for (const r of repos) {
      const has = await run('gh', ['api', `repos/${r.nameWithOwner}/readme`, '--silent']);
      if (!has.ok) remote.push(r.name);
    }
  } else remote = null;
  return { local, noGit, noReadme: remote, vulns };
}

function format(r) {
  const lines = [];
  if (r.noReadme === null) lines.push('• No pude leer GitHub (¿gh sin sesión?).');
  else lines.push(r.noReadme.length ? `• ${r.noReadme.length} repo(s) en GitHub sin README: ${r.noReadme.slice(0, 8).join(', ')}` : '• Todos tus repos de GitHub tienen README.');
  const pend = r.local.filter((x) => x.dirty || x.ahead);
  if (pend.length) lines.push(`• Con cambios sin subir:\n${pend.slice(0, 8).map((x) => `   ${x.name}: ${[x.dirty && `${x.dirty} sin commit`, x.ahead && `${x.ahead} commit(s) sin push`].filter(Boolean).join(', ')}`).join('\n')}`);
  const noRemote = r.local.filter((x) => !x.remote);
  if (noRemote.length) lines.push(`• Repos locales sin GitHub: ${noRemote.slice(0, 8).map((x) => x.name).join(', ')}`);
  if (r.noGit.length) lines.push(`• Proyectos activos sin git (solo los cubre el respaldo): ${r.noGit.slice(0, 8).join(', ')}${r.noGit.length > 8 ? '…' : ''}`);
  if (r.vulns?.length) lines.push(`• Dependencias con fallas de seguridad graves (npm audit fix las arregla casi siempre):\n${r.vulns.slice(0, 8).map((x) => `   ${x.name}: ${[x.critical && `${x.critical} crítica(s)`, x.high && `${x.high} alta(s)`].filter(Boolean).join(', ')}`).join('\n')}`);
  if (lines.length === 1 && !pend.length) lines.push('• Todo al día en local.');
  lines.push('Si quieres que lo ordene, escribe "ordena mi github" (te pido confirmación antes de cada push).');
  return lines.join('\n');
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.]/g, '').trim();
const PUBLISH_RE = /^(?:puedo|se puede|ya puedo) (?:subir|publicar|pushear|hacer push (?:de|a)) (?:el (?:proyecto|repo) |mi (?:proyecto|repo) |el |la |mi )?(.+)$/;
function matchIntent(text) {
  const t = norm(text);
  if (/^(revisa|estado de|como esta|como va)( mi| el)? (github|git)( y mis proyectos)?$/.test(t)) return { type: 'report' };
  const m = t.match(PUBLISH_RE);
  return m ? { type: 'publish', name: m[1].trim() } : null;
}

/** Carpetas cuyo nombre coincide con `name` (sin espacios ni guiones): primero exactas, si no, las que lo contienen. */
function matchDirs(name, dirs) {
  const flat = (s) => norm(s).replace(/[\s_-]+/g, '');
  const key = flat(name);
  const exact = dirs.filter((d) => flat(path.basename(d)) === key);
  return exact.length ? exact : dirs.filter((d) => key && flat(path.basename(d)).includes(key));
}
const findProjects = (name) => matchDirs(name, projectDirs()).map((d) => findRepo(d)).filter(Boolean);

/** "¿puedo subir X?": corre la revisión de publicación sobre todo lo que hay en ese repo (sin IA). */
function publishCheck(name) {
  const repos = findProjects(name);
  if (!repos.length) return `No encontré un proyecto con git que se llame "${name}" en Proyectos.`;
  if (repos.length > 1) return `Hay varios que coinciden con "${name}": ${repos.map((r) => path.relative(PROYECTOS, r)).join(', ')}. Dime cuál.`;
  const { check } = require('../../scripts/check-publish');
  const label = path.relative(PROYECTOS, repos[0]);
  let r;
  try { r = check({ all: true, dir: repos[0] }); } catch (e) { return `No pude revisar ${label}: ${e.message}`; }
  if (!r.problems.length) return `Sí, puedes subir ${label}: revisé ${r.files} archivo(s) y no hay claves, tokens ni datos privados.`;
  const list = r.problems.slice(0, 12).map((p) => `• ${p}`);
  if (r.problems.length > 12) list.push(`…y ${r.problems.length - 12} más`);
  return [`Todavía no subas ${label}: ${r.problems.length} problema(s) en ${r.files} archivo(s).`, ...list, 'Quita esos datos o agrega el archivo a .gitignore y vuelve a preguntar.'].join('\n');
}

module.exports = { report, format, parseStatus, matchIntent, publishCheck };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(parseStatus('## main...origin/main [ahead 2]\n M a.js\n?? b.js\n'), { dirty: 2, ahead: 2, remote: true });
    assert.deepStrictEqual(parseStatus('## main\n'), { dirty: 0, ahead: 0, remote: false });
    assert.deepStrictEqual(matchIntent('Revisa mi GitHub'), { type: 'report' });
    assert.deepStrictEqual(auditCounts('{"metadata":{"vulnerabilities":{"low":3,"high":1,"critical":0}}}'), { high: 1, critical: 0 });
    assert.strictEqual(auditCounts('npm ERR! sin red'), null);
    assert.ok(format({ local: [], noGit: [], noReadme: [], vulns: [{ name: 'App', high: 2, critical: 1 }] }).includes('1 crítica(s), 2 alta(s)'));
    assert.deepStrictEqual(matchIntent('¿Puedo subir Prospectos?'), { type: 'publish', name: 'prospectos' });
    assert.deepStrictEqual(matchIntent('puedo publicar el proyecto tienda de autos'), { type: 'publish', name: 'tienda de autos' });
    assert.strictEqual(matchIntent('puedo subir'), null);
    const dirs = ['/p/Apps/TiendaDeAutos', '/p/Apps/Prospectos', '/p/Apps/Prospectos Viejo'];
    assert.deepStrictEqual(matchDirs('prospectos', dirs), ['/p/Apps/Prospectos'], 'exacto gana');
    assert.deepStrictEqual(matchDirs('tienda de autos', dirs), ['/p/Apps/TiendaDeAutos'], 'ignora espacios');
    assert.strictEqual(matchDirs('prosp', dirs).length, 2, 'ambiguo: los dos');
    assert.strictEqual(matchDirs('nada', dirs).length, 0);
    assert.ok(format({ local: [{ name: 'X', dirty: 1, ahead: 0, remote: true }], noGit: ['Inacap/Big Data'], noReadme: ['repo1'] }).includes('repo1'));
    console.log('OK github.js');
  } else {
    report().then((r) => console.log(format(r)));
  }
}
