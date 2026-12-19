#!/usr/bin/env node
/**
 * Corvy — Revisión antes de publicar. Corre sola en cada commit (hook en .githooks/pre-commit) y bloquea
 * si lo que se va a subir trae algo privado de este PC:
 *   - archivos que nunca van al repo (data/ salvo la plantilla, .env, cuentas de servicio, llaves, __pycache__)
 *   - los tokens y claves reales de data/config.json, y patrones de claves conocidas (Telegram, OpenAI, GitHub, AWS…)
 *   - la carpeta personal de este PC (C:\Users\<tu usuario>) en cualquier forma de barra
 *   - la IP de Tailscale de este PC
 *   - las palabras de data/publish-blocklist.txt (local, ignorado por git): nombres, clientes, correos…
 * Uso: node scripts/check-publish.js [--all] [--dir <repo>]   (--all revisa todo el repo en vez de lo preparado;
 *      --dir revisa otro proyecto con las reglas de este PC; ahí no aplican las rutas propias de Corvy)
 *      node scripts/check-publish.js test
 * Si un hallazgo es falso, ajústalo o, como último recurso, git commit --no-verify.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });

const FORBIDDEN_PATHS = [
  { re: /^data\/(?!config\.example\.json$)/, why: 'datos locales de Corvy (solo se versiona data/config.example.json)', corvyOnly: true },
  { re: /(^|\/)\.env(\.(?!example$)[^/]*)?$/, why: 'archivo .env con variables locales' },
  { re: /service-account[^/]*\.json$|google-services\.json$/, why: 'credenciales de Google/Firebase' },
  { re: /\.(keystore|jks|pem|p12|pfx)$/, why: 'llave o certificado' },
  { re: /(^|\/)__pycache__\/|\.pyc$/, why: 'archivo compilado de Python' },
  { re: /^extension\/local-config\.js$/, why: 'token local de la extensión', corvyOnly: true }
];

const SECRET_PATTERNS = [
  { re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, why: 'token de bot de Telegram' },
  // La clave pública de Chromium para la API de voz es conocida y de uso libre: se permite solo en esa URL.
  { re: /AIza[0-9A-Za-z_-]{35}/, why: 'clave de Google', allowLine: /speech-api\/v2\/recognize/ },
  { re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/, why: 'clave de OpenAI/Anthropic' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{20,}/, why: 'token de GitHub' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, why: 'llave privada' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, why: 'clave de AWS' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/, why: 'token de Slack' }
];

// Texto con doble codificación UTF-8 ("extensiÃ³n", "â€œ") y archivos con BOM: rompen tildes y algunos parsers. mojibake-ok
// Los .ps1 sí llevan BOM: Windows PowerShell 5.1 lee como ANSI (tildes rotas) un script UTF-8 sin BOM.
// Una línea puede marcarse con "mojibake-ok" si el patrón es intencional (por ejemplo, un detector).
const MOJIBAKE_RE = /Ã[\u0080-\u00BF]|ÃƒÂ|â€[™œ\u009d“”¦]/; // mojibake-ok
const TEXT_EXT_RE = /\.(m?js|cjs|ts|tsx|vue|json|md|html|css|ya?ml|txt|rs|py|ps1|toml)$/i;
function encodingProblems(file, buf) {
  if (!TEXT_EXT_RE.test(file)) return [];
  const out = [];
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf && !/\.ps1$/i.test(file)) out.push(`${file}:1: empieza con BOM (guárdalo como UTF-8 sin BOM)`);
  buf.toString('utf8').split(/\r?\n/).forEach((line, i) => {
    if (MOJIBAKE_RE.test(line) && !/mojibake-ok/.test(line)) out.push(`${file}:${i + 1}: caracteres rotos (doble codificación UTF-8)`);
  });
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Reglas propias de este PC: tokens reales, carpeta personal, IP de Tailscale y lista local de palabras. */
function localRules() {
  const rules = [];
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'config.json'), 'utf8'));
    for (const [k, v] of Object.entries(cfg)) {
      if (typeof v === 'string' && v.length >= 12 && /token|key|secret|pass/i.test(k)) rules.push({ re: new RegExp(escapeRe(v)), why: `valor real de ${k} (data/config.json)` });
    }
  } catch {}
  const home = os.homedir();
  if (/[\\/]Users[\\/]|[\\/]home[\\/]/i.test(home)) {
    const parts = home.split(/[\\/]+/).filter(Boolean).map(escapeRe);
    rules.push({ re: new RegExp(parts.join('(?:\\\\{1,2}|/)'), 'i'), why: `ruta de tu carpeta personal (${home})` });
  }
  try {
    const ip = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8', timeout: 3000, windowsHide: true }).trim().split(/\s+/)[0];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) rules.push({ re: new RegExp(`\\b${escapeRe(ip)}\\b`), why: 'IP de Tailscale de este PC' });
  } catch {}
  try {
    for (const raw of fs.readFileSync(path.join(ROOT, 'data', 'publish-blocklist.txt'), 'utf8').split(/\r?\n/)) {
      const term = raw.trim();
      if (term && !term.startsWith('#')) rules.push({ re: new RegExp(escapeRe(term), 'i'), why: `"${term}" (data/publish-blocklist.txt)` });
    }
  } catch {}
  return rules;
}

/** Hallazgos de un texto: [{ line, why }]. */
function scanText(text, rules) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const r of rules) {
      if (r.re.test(line) && !(r.allowLine && r.allowLine.test(line))) found.push({ line: i + 1, why: r.why });
    }
  });
  return found;
}

/** Rutas prohibidas para un repo: en otros proyectos su data/ o extension/ son legítimos. */
const forbiddenFor = (dir) => FORBIDDEN_PATHS.filter((p) => !p.corvyOnly || path.resolve(dir) === path.resolve(ROOT));

function check({ all = false, dir = ROOT } = {}) {
  const forbidden = forbiddenFor(dir);
  // --all incluye los archivos nuevos no ignorados: un .env sin .gitignore se subiría con el próximo "git add .".
  const files = (all ? git(['ls-files', '--cached', '--others', '--exclude-standard'], dir) : git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'], dir)).split('\n').map((f) => f.trim()).filter(Boolean);
  const rules = [...SECRET_PATTERNS, ...localRules()];
  const problems = [];
  for (const file of files) {
    const bad = forbidden.find((p) => p.re.test(file));
    if (bad) { problems.push(`${file}: no se publica (${bad.why})`); continue; }
    let buf;
    try { buf = all ? fs.readFileSync(path.join(dir, file)) : execFileSync('git', ['show', `:${file}`], { cwd: dir, maxBuffer: 64 * 1024 * 1024, windowsHide: true }); } catch { continue; }
    if (buf.includes(0)) continue; // binario
    for (const f of scanText(buf.toString('utf8'), rules)) problems.push(`${file}:${f.line}: ${f.why}`);
    problems.push(...encodingProblems(file, buf));
  }
  return { files: files.length, problems };
}

module.exports = { scanText, check, encodingProblems, FORBIDDEN_PATHS, SECRET_PATTERNS };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const rules = [...SECRET_PATTERNS, { re: /ClienteSecreto/i, why: 'lista local' }];
    assert.strictEqual(scanText(`const t = "123456789:AAH${'a'.repeat(32)}";`, rules)[0].why, 'token de bot de Telegram');
    assert.strictEqual(scanText(`url = 'http://www.google.com/speech-api/v2/recognize?key=AIza${'x'.repeat(35)}'`, rules).length, 0, 'clave pública de voz permitida');
    assert.strictEqual(scanText(`k = 'AIza${'x'.repeat(35)}'`, rules).length, 1);
    assert.strictEqual(scanText('proyecto para clientesecreto', rules)[0].why, 'lista local');
    assert.strictEqual(scanText('nada privado aquí', rules).length, 0);
    const forbidden = (f) => FORBIDDEN_PATHS.some((p) => p.re.test(f));
    assert.ok(forbidden('data/memory.md') && forbidden('mobile/.env') && forbidden('src/x/__pycache__/a.pyc'));
    assert.ok(!forbidden('data/config.example.json') && !forbidden('.env.example') && !forbidden('src/server/bot.js'));
    const otherRepo = forbiddenFor(path.join(ROOT, '..', 'OtroProyecto'));
    assert.ok(!otherRepo.some((p) => p.re.test('data/seed.json')) && otherRepo.some((p) => p.re.test('.env')));
    assert.strictEqual(forbiddenFor(ROOT).length, FORBIDDEN_PATHS.length);
    assert.strictEqual(encodingProblems('a.js', Buffer.from([0xef, 0xbb, 0xbf, 0x2f, 0x2f])).length, 1, 'detecta BOM');
    assert.strictEqual(encodingProblems('package.json', Buffer.from('"extensi\u00c3\u00b3n"', 'utf8')).length, 1, 'detecta mojibake');
    assert.strictEqual(encodingProblems('a.md', Buffer.from('extensión, niño', 'utf8')).length, 0, 'tildes normales OK');
    assert.strictEqual(encodingProblems('a.png', Buffer.from([0xef, 0xbb, 0xbf])).length, 0, 'solo archivos de texto');
    assert.strictEqual(encodingProblems('a.ps1', Buffer.from([0xef, 0xbb, 0xbf, 0x23])).length, 0, '.ps1 con BOM es correcto');
    console.log('OK check-publish.js');
  } else {
    const i = process.argv.indexOf('--dir');
    const dir = i > 0 ? path.resolve(process.argv[i + 1] || '.') : ROOT;
    if (!fs.existsSync(path.join(dir, '.git'))) { console.error(`Corvy: ${dir} no es un repo de git.`); process.exit(2); }
    const { files, problems } = check({ all: process.argv.includes('--all'), dir });
    if (problems.length) {
      console.error(`\nCorvy: no publiques esto todavía. ${problems.length} problema(s) en ${files} archivo(s):\n`);
      for (const p of problems) console.error(`  - ${p}`);
      console.error('\nQuita o reemplaza esos datos (o agrega el archivo a .gitignore) y vuelve a intentar.\n');
      process.exit(1);
    }
    console.log(`Corvy: revisión de publicación OK (${files} archivo(s)).`);
  }
}
