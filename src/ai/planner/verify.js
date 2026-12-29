/** Corvy — Planificador. Comprobar un paso sin IA: comandos de build o pruebas, direcciones y archivos. */
const fs = require('fs');
const path = require('path');
const { ROOT, readJson } = require('./store');
const { VERIFY_CMD_RE } = require('./steps');
const { buildReport } = require('./report');

// --- Comprobaciones por código (sin IA) --------------------------------------------------------------
/** Motivo para omitir un comando de npm/pnpm/yarn que no existe en esa carpeta; '' si se puede correr. */
function missingScript(cmd, cwd) {
  const m = String(cmd || '').trim().match(/^(npm|pnpm|yarn)\s+(run\s+)?([\w:-]+)/i);
  if (!m) return '';
  const pkgFile = path.join(cwd || ROOT, 'package.json');
  if (!fs.existsSync(pkgFile)) return 'Omitido: no hay package.json en esta carpeta.';
  if (!m[2] && /^(?:ci|install)$/i.test(m[3])) return '';
  const script = (readJson(pkgFile, {}).scripts || {})[m[3]];
  if (!script || (m[3] === 'test' && /no test specified/i.test(script))) return `Omitido: el proyecto no tiene el script "${m[3]}".`;
  return '';
}

/** La línea que explica el fallo, no la última: npm cierra con "A complete log of this run…". */
function errorLine(detail) {
  const lines = String(detail || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/complete log of this run|_logs[\\/]|^npm (?:error|ERR!)\s*$/i.test(l));
  return lines.find((l) => /could not read|missing script|cannot find|error TS\d+|\b\w*Error:|\bFAIL/i.test(l)) || lines[lines.length - 1] || '';
}

function runCheckCmd(cmd, cwd, timeoutMs = 0) {
  return new Promise((resolve) => {
    if (!VERIFY_CMD_RE.test(cmd)) return resolve({ type: 'cmd', cmd, ok: false, detail: 'Comando no permitido para verificación automática.' });
    const missing = missingScript(cmd, cwd);
    if (missing) return resolve({ type: 'cmd', cmd, ok: true, skipped: true, detail: missing });
    try {
      const g = require('../guard').decide({ toolCall: { args: { command: cmd } }, lastUserInput: '', cwd });
      if (g && g.decision === 'deny') return resolve({ type: 'cmd', cmd, ok: false, detail: g.reason || 'Bloqueado por la guardia.' });
    } catch {}
    const t0 = Date.now();
    require('child_process').exec(cmd, { cwd, timeout: timeoutMs > 0 ? timeoutMs : 0, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: '1' } }, (err, stdout, stderr) => {
      const tail = String(stderr || stdout || (err && err.message) || '').trim().split(/\r?\n/).slice(-12).join('\n').slice(-1200);
      resolve({ type: 'cmd', cmd, ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, ms: Date.now() - t0, detail: err ? tail : '' });
    });
  });
}

async function checkUrl(url, timeoutMs = 8000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    return { type: 'url', url, ok: r.status === 200, status: r.status, detail: r.status === 200 ? '' : `HTTP ${r.status}` };
  } catch (e) {
    return { type: 'url', url, ok: false, detail: e.message };
  }
}

function checkFile(p, baseDir) {
  const abs = path.isAbsolute(p) ? p : path.join(baseDir || ROOT, p);
  const ok = fs.existsSync(abs) && fs.statSync(abs).size > 0;
  return { type: 'file', path: p, ok, detail: ok ? '' : 'No existe o está vacío.' };
}

async function runVerify(list, cwd, { runCmd = runCheckCmd, fetchUrl = checkUrl } = {}) {
  const results = [];
  for (const v of list || []) {
    if (v.type === 'cmd') results.push(await runCmd(v.cmd, cwd || ROOT));
    else if (v.type === 'url') results.push(await fetchUrl(v.url));
    else if (v.type === 'file') results.push(checkFile(v.path, cwd));
  }
  return results;
}

/** Comprobaciones por tipo de misión: build/tests si hay package.json, URL local prometida, archivos entregados. */
function defaultChecksFor(mission, dir) {
  const checks = [];
  if (dir && fs.existsSync(path.join(dir, 'package.json'))) {
    const pkg = readJson(path.join(dir, 'package.json'), {});
    const sc = pkg.scripts || {};
    if (sc.build) checks.push({ type: 'cmd', cmd: 'npm run build' });
    if (sc.test && !/no test specified/i.test(sc.test)) checks.push({ type: 'cmd', cmd: 'npm test' });
  }
  const rep = buildReport(mission);
  for (const f of rep.archivos.slice(0, 6)) checks.push({ type: 'file', path: f });
  if (rep.url && /localhost|127\.0\.0\.1/.test(rep.url)) checks.push({ type: 'url', url: rep.url });
  return checks;
}

module.exports = { defaultChecksFor, runVerify, errorLine, runCheckCmd, missingScript };
