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

async function report({ now = Date.now() } = {}) {
  const local = [];
  const noGit = [];
  for (const dir of projectDirs()) {
    const repo = findRepo(dir);
    const name = path.relative(PROYECTOS, repo || dir);
    if (!repo) {
      if (now - lastChange(dir) < 30 * 86400000) noGit.push(name);
      continue;
    }
    const st = parseStatus((await run('git', ['status', '--porcelain', '-b'], repo)).out);
    if (st.dirty || st.ahead || !st.remote) local.push({ name, ...st });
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
  return { local, noGit, noReadme: remote };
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
  if (lines.length === 1 && !pend.length) lines.push('• Todo al día en local.');
  lines.push('Si quieres que lo ordene, escribe "ordena mi github" (te pido confirmación antes de cada push).');
  return lines.join('\n');
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.]/g, '').trim();
const matchIntent = (text) => (/^(revisa|estado de|como esta|como va)( mi| el)? (github|git)( y mis proyectos)?$/.test(norm(text)) ? { type: 'report' } : null);

module.exports = { report, format, parseStatus, matchIntent };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(parseStatus('## main...origin/main [ahead 2]\n M a.js\n?? b.js\n'), { dirty: 2, ahead: 2, remote: true });
    assert.deepStrictEqual(parseStatus('## main\n'), { dirty: 0, ahead: 0, remote: false });
    assert.deepStrictEqual(matchIntent('Revisa mi GitHub'), { type: 'report' });
    assert.ok(format({ local: [{ name: 'X', dirty: 1, ahead: 0, remote: true }], noGit: ['Inacap/Big Data'], noReadme: ['repo1'] }).includes('repo1'));
    console.log('OK github.js');
  } else {
    report().then((r) => console.log(format(r)));
  }
}
