/**
 * Corvy — Actualización automática: cuando llega un push a main en GitHub, este PC lo baja solo.
 *
 * Cada 5 minutos compara el último commit de origin/main con el local (git ls-remote, sin bajar nada).
 * Si hay uno nuevo y se puede avanzar sin mezclar, hace git pull --ff-only, reinstala dependencias
 * o recompila el panel solo si cambiaron, y reinicia Corvy cuando no tenga tareas en curso.
 * El daemon de Rust se recompila solo al arrancar si cambió su código (src/pc/pc-daemon.js).
 *
 * No actualiza si: no es un repo git, la rama no es main, hay archivos de Corvy modificados sin commit
 * (alguien está programando en este PC) o hay commits locales sin subir. data/ no se toca: git lo ignora.
 * Se apaga con "autoUpdate": false en data/config.json.
 *
 * Autotest: node src/server/auto-update.js test
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..');
const STATE_FILE = path.join(ROOT, 'data', 'update-state.json');
const BRANCH = 'main';
const INTERVAL_MS = 5 * 60 * 1000;

function run(cmd, args, { cwd = ROOT, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell: process.platform === 'win32' && cmd === 'npm' }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      resolve(String(stdout || '').trim());
    });
  });
}
const git = (...args) => run('git', args);

/** Qué hay que hacer después de bajar estos archivos. */
function planFor(files) {
  const has = (re) => files.some((f) => re.test(f));
  return {
    npmRoot: has(/^package(-lock)?\.json$/),
    npmWeb: has(/^web\/package(-lock)?\.json$/),
    webBuild: has(/^web\//),
    restart: has(/^(src|scripts|tray|extension|rust-daemon|agents|workspace)\/|^package(-lock)?\.json$/)
  };
}

function saveState(patch) {
  try {
    const prev = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    writeFileAtomic(STATE_FILE, JSON.stringify({ ...prev, ...patch }, null, 2));
  } catch {
    try { writeFileAtomic(STATE_FILE, JSON.stringify(patch, null, 2)); } catch {}
  }
}

/** Por qué no se puede actualizar ahora, o '' si se puede. */
async function blocker() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return 'no es un repositorio git';
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== BRANCH) return `la rama actual es ${branch}, no ${BRANCH}`;
  if (await git('status', '--porcelain', '--untracked-files=no')) return 'hay cambios locales sin commit';
  return '';
}

let running = false;
let lastSkip = '';

/**
 * Revisa y aplica una actualización. Devuelve { updated, reason } para el log.
 * hooks.scheduleRestart(motivo) reinicia cuando no hay tareas; hooks.log(texto) avisa.
 */
async function checkOnce(hooks = {}) {
  if (running) return { updated: false, reason: 'ya revisando' };
  running = true;
  const log = hooks.log || ((t) => console.log(`[actualizar] ${t}`));
  try {
    const remote = (await git('ls-remote', 'origin', `refs/heads/${BRANCH}`)).split(/\s+/)[0];
    const head = await git('rev-parse', 'HEAD');
    saveState({ checkedAt: new Date().toISOString(), head, remote });
    if (!remote || remote === head) return { updated: false, reason: 'al día' };

    const why = await blocker();
    if (why) {
      if (why !== lastSkip) log(`Hay una versión nueva en GitHub, pero no actualizo: ${why}.`);
      lastSkip = why;
      saveState({ skipped: why });
      return { updated: false, reason: why };
    }
    await git('fetch', '--quiet', 'origin', BRANCH);
    try {
      await git('merge-base', '--is-ancestor', 'HEAD', `origin/${BRANCH}`);
    } catch {
      const msg = 'hay commits locales que no están en GitHub';
      if (msg !== lastSkip) log(`Hay una versión nueva en GitHub, pero no actualizo: ${msg}.`);
      lastSkip = msg;
      saveState({ skipped: msg });
      return { updated: false, reason: msg };
    }
    lastSkip = '';
    const files = (await git('diff', '--name-only', `HEAD..origin/${BRANCH}`)).split('\n').filter(Boolean);
    const commits = (await git('log', '--oneline', `HEAD..origin/${BRANCH}`)).split('\n').filter(Boolean);
    await git('merge', '--ff-only', '--quiet', `origin/${BRANCH}`);

    const plan = planFor(files);
    if (plan.npmRoot) await run('npm', ['install', '--no-audit', '--no-fund'], { timeout: 600000 });
    if (plan.npmWeb) await run('npm', ['install', '--no-audit', '--no-fund', '--prefix', 'web'], { timeout: 600000 });
    if (plan.webBuild) await run('npm', ['run', 'web:build'], { timeout: 600000 });

    const after = await git('rev-parse', 'HEAD');
    const text = `Corvy se actualizó desde GitHub (${commits.length} commit${commits.length === 1 ? '' : 's'}: ${commits.slice(0, 3).map((c) => c.replace(/^\w+\s/, '')).join(' · ')}${commits.length > 3 ? ' …' : ''}).`;
    saveState({ updatedAt: new Date().toISOString(), head: after, skipped: '', lastCommits: commits.slice(0, 10) });
    log(text);
    if (plan.restart && typeof hooks.scheduleRestart === 'function') hooks.scheduleRestart('actualización desde GitHub');
    return { updated: true, reason: text, plan };
  } catch (e) {
    saveState({ error: e.message, errorAt: new Date().toISOString() });
    log(`No pude actualizar: ${e.message}`);
    return { updated: false, reason: e.message };
  } finally {
    running = false;
  }
}

/** Arranca la revisión periódica (la primera a los 2 minutos, para no pesar en el inicio). */
function start(hooks = {}) {
  if (hooks.enabled === false) return null;
  const tick = () => {
    if (typeof hooks.isBusy === 'function' && hooks.isBusy()) return;
    checkOnce(hooks).catch(() => {});
  };
  setTimeout(tick, 2 * 60 * 1000).unref?.();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref?.();
  return timer;
}

module.exports = { start, checkOnce, planFor };

if (require.main === module) {
  const arg = process.argv[2] || 'test';
  if (arg === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(planFor(['src/pc/pc-ctl.js']), { npmRoot: false, npmWeb: false, webBuild: false, restart: true });
    assert.deepStrictEqual(planFor(['web/src/App.vue']), { npmRoot: false, npmWeb: false, webBuild: true, restart: false });
    assert.deepStrictEqual(planFor(['web/package-lock.json']), { npmRoot: false, npmWeb: true, webBuild: true, restart: false });
    assert.deepStrictEqual(planFor(['package.json']), { npmRoot: true, npmWeb: false, webBuild: false, restart: true });
    assert.deepStrictEqual(planFor(['README.md', 'docs/ARCHITECTURE.md']), { npmRoot: false, npmWeb: false, webBuild: false, restart: false });
    assert.strictEqual(planFor(['rust-daemon/src/uia.rs']).restart, true, 'reiniciar recompila el daemon');
    assert.strictEqual(planFor(['workspace/.agents/skills/escritorio/SKILL.md']).restart, true);
    console.log('OK auto-update.js');
  } else if (arg === 'now') {
    checkOnce().then((r) => { console.log(r.reason); process.exit(0); });
  }
}
