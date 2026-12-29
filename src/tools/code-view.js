#!/usr/bin/env node
/**
 * Corvy — Buscar y leer código en un solo paso: en vez de la línea suelta, muestra el bloque donde está.
 * Ahorra la vuelta de "buscar, abrir el archivo, volver a buscar" (unos 5 s cada una).
 *
 *   node src/tools/code-view.js "<carpeta o archivo>" "texto" ["otro texto"…]   (texto o expresión regular)
 *   node src/tools/code-view.js "<archivo>:120-180" ["<otro archivo>:1-60"…]    (tramos exactos; se pueden mezclar)
 *   node src/tools/code-view.js "<carpeta>"   (qué hay dentro, compacto: subcarpetas con su cantidad y archivos)
 *   Opciones: --solo "*.vue" (filtra por nombre o ruta) · --lista (solo archivo y línea) · --max N (letras, por defecto 12000)
 *
 * No muestra archivos ignorados por git ni con claves (.env, credenciales, configuración de Corvy).
 * Autotest: node src/tools/code-view.js test
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SKIP_DIR = /^(node_modules|\.git|dist|build|out|coverage|vendor|\.next|\.expo|\.venv|__pycache__|\.gradle|Pods)$/i;
const TEXT = /\.(jsx?|mjs|cjs|tsx?|vue|svelte|astro|html?|css|scss|less|json|md|mdx|txt|py|java|kt|kts|swift|php|rb|go|rs|cs|sql|ya?ml|toml|xml|gradle|ps1|bat|cmd|sh|ini|properties|prisma|graphql)$/i;
const SECRET = /(^|[\\/])(\.env[^\\/]*|\.npmrc|\.netrc|.*(credencial|credential|secret|password|contrase|service-account|vault|claves|cuentas|token|auth)[^\\/]*\.(json|txt|md|ya?ml|csv|ini|properties)|google-services\.json|[^\\/]*\.(pem|key|keystore|jks|p8|p12))$/i;
const CORVY_DATA = path.join(__dirname, '..', '..', 'data').toLowerCase();
const isSecret = (f) => SECRET.test(f) || path.resolve(f).toLowerCase().startsWith(CORVY_DATA + path.sep);
const MAX_FILE = 1.5 * 1024 * 1024;

function listFiles(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const files = out.split('\0').filter(Boolean).filter((f) => !f.split('/').slice(0, -1).some((d) => SKIP_DIR.test(d)));
    if (files.length) return [...new Set(files)].map((f) => path.join(dir, f));
  } catch { /* no es un repo: se recorre la carpeta */ }
  const out = [];
  const walk = (d, depth) => {
    if (depth > 9 || out.length > 20000) return;
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) walk(path.join(d, e.name), depth + 1); } else out.push(path.join(d, e.name));
    }
  };
  walk(dir, 0);
  return out;
}

function toRegex(s) {
  try { return new RegExp(s, 'i'); } catch { return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
}

const indent = (l) => l.match(/^\s*/)[0].replace(/\t/g, '  ').length;
const blank = (l) => !l.trim();

/** Bloque que contiene la línea i: sube hasta la línea menos indentada que lo abre y baja hasta que cierra. */
function blockAt(lines, i, maxLines = 60) {
  const fallback = [Math.max(0, i - 6), Math.min(lines.length - 1, i + 10)];
  let best = null;
  let start = i;
  for (let guard = 0; guard < 12; guard++) {
    const base = indent(lines[start]);
    let end = start + 1;
    while (end < lines.length && (blank(lines[end]) || indent(lines[end]) > base)) end++;
    if (end < lines.length && /^\s*([)\]}]|<\/|end\b)/.test(lines[end])) end++;
    end--;
    while (end > start && blank(lines[end])) end--;
    if (end - start + 1 > maxLines) break;
    if (end >= i && end - start >= 2) best = [start, end];
    if (!base) break;
    let up = start - 1;
    while (up >= 0 && (blank(lines[up]) || indent(lines[up]) >= base)) up--;
    if (up < 0) break;
    start = up;
  }
  if (!best) return fallback;
  while (best[0] > 0 && /^\s*(\/\/|\*|\/\*|#(?!!)|@|--|<!--)/.test(lines[best[0] - 1]) && i - best[0] < maxLines) best[0]--; // comentario que lo explica
  return best;
}

function merge(ranges) {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 3) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

// Claves escritas dentro de un archivo común: se tapan al mostrar.
const KEYS = /\b(AIza[\w-]{30,}|sk-[\w-]{20,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|eyJ[\w-]{15,}\.[\w-]{10,}\.[\w-]+|AKIA[A-Z\d]{16}|xox[abps]-[\w-]{10,}|APP_USR-[\w-]{20,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const ASSIGNED = /((?:pass(?:word|wd)?|contrase[nñ]a|clave|secret|token|api[_-]?key)\w*["']?\s*[:=]\s*["'])([^"'\s$<{]{8,})(?=["'])/gi;
const mask = (l) => l.replace(KEYS, '[clave oculta]').replace(ASSIGNED, '$1[clave oculta]');
const show = (lines, [a, b]) => lines.slice(a, b + 1).map(mask).map((l, k) => `${a + k + 1}: ${l.length > 400 ? `${l.slice(0, 400)}…` : l}`).join('\n');
const DEF = /^\s*(export\s+)?(default\s+)?(async\s+)?(function|class|const|let|var|def|interface|type|enum|fun|func)\b/;

function search(files, patterns, { root, max = 12000, listOnly = false } = {}) {
  const res = patterns.map(toRegex);
  const found = [];
  for (const f of files) {
    let raw;
    try { if (fs.statSync(f).size > MAX_FILE) continue; raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (!res.some((r) => r.test(raw)) && !/[\^$]/.test(patterns.join(''))) continue;
    const lines = raw.split(/\r?\n/);
    if (lines.length < raw.length / 1500) continue; // minificado
    const hits = [];
    lines.forEach((l, i) => { if (res.some((r) => r.test(l))) hits.push(i); });
    if (!hits.length) continue;
    const kinds = res.filter((r) => hits.some((i) => r.test(lines[i]))).length;
    const defs = hits.filter((i) => DEF.test(lines[i]) && res.some((r) => r.test(lines[i].split('=')[0]))).length;
    found.push({ f: path.relative(root, f) || path.basename(f), lines, hits, score: kinds * 10 + Math.min(defs, 3) * 4 + Math.min(hits.length, 5) - (/(^|[\\/])(tests?|__tests__|docs?)[\\/]|\.(test|spec)\.|changelog|\.(md|json)$/i.test(f) ? 8 : 0) });
  }
  if (!found.length) return 'Sin resultados. Prueba otra palabra o una parte más corta.';
  found.sort((a, b) => b.score - a.score);
  const total = found.reduce((n, x) => n + x.hits.length, 0);
  const out = [`${total} coincidencia(s) en ${found.length} archivo(s)`];
  const rest = [];
  let used = 0;
  for (const x of found) {
    const brief = `${x.f}: ${x.hits.slice(0, 12).map((i) => i + 1).join(', ')}${x.hits.length > 12 ? '…' : ''}`;
    if (listOnly) { out.push(brief); continue; }
    const left = [];
    const parts = [];
    for (const r of merge(x.hits.slice(0, 40).map((i) => blockAt(x.lines, i)))) {
      const text = show(x.lines, r);
      if (used + text.length > max) { left.push(...x.hits.filter((i) => i >= r[0] && i <= r[1]).map((i) => i + 1)); continue; }
      used += text.length;
      parts.push(text);
    }
    if (parts.length) out.push(`\n=== ${x.f} (${x.lines.length} líneas)\n${parts.join('\n   ⋯\n')}`);
    if (left.length) rest.push(parts.length ? `${x.f}: ${left.slice(0, 12).join(', ')}` : brief);
  }
  if (rest.length) out.push(`\nNo cupieron (pídelos con "archivo:desde-hasta" o una búsqueda más precisa):\n${rest.slice(0, 25).join('\n')}${rest.length > 25 ? `\n… y ${rest.length - 25} archivos más` : ''}`);
  return out.join('\n');
}

/** Mapa compacto de una carpeta: una línea por subcarpeta con sus archivos, sin rutas repetidas. */
function tree(dir, files, max) {
  const by = new Map();
  for (const f of files) {
    const r = path.relative(dir, f);
    const d = path.dirname(r);
    if (!by.has(d)) by.set(d, []);
    by.get(d).push(path.basename(r));
  }
  const rows = [...by].sort((a, b) => a[0].split(path.sep).length - b[0].split(path.sep).length || a[0].localeCompare(b[0]));
  const out = [`${dir}: ${files.length} archivo(s)`];
  const rest = new Map();
  let used = 0;
  for (const [d, names] of rows) {
    const line = `${d === '.' ? '(raíz)' : d}/ ${names.slice(0, 40).join(', ')}${names.length > 40 ? ` … y ${names.length - 40} más` : ''}`;
    if (used + line.length <= max) { used += line.length; out.push(line); continue; }
    const top = d.split(path.sep).slice(0, 2).join(path.sep);
    rest.set(top, (rest.get(top) || 0) + names.length);
  }
  if (rest.size) out.push(`No cupieron: ${[...rest].slice(0, 30).map(([d, n]) => `${d} (${n})`).join(', ')}`);
  return out.join('\n');
}

function readRange(file, a, b, max) {
  if (isSecret(file)) return `=== ${file}\nNo se muestra: es un archivo de claves o de datos de Corvy.`;
  let lines;
  try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch { return `=== ${file}\nNo existe.`; }
  const text = show(lines, [Math.max(0, a - 1), Math.min(lines.length, b) - 1]);
  return `=== ${file} (${lines.length} líneas)\n${text.length > max ? `${text.slice(0, max)}\n… (cortado)` : text}`;
}

function main(argv) {
  const args = [...argv];
  const opt = (n) => { const i = args.indexOf(n); return i < 0 ? '' : args.splice(i, 2)[1] || ''; };
  const only = opt('--solo');
  const max = Math.min(30000, Number(opt('--max')) || 12000);
  const li = args.indexOf('--lista');
  if (li >= 0) args.splice(li, 1);
  const out = [];
  const plain = [];
  for (const a of args) {
    const m = a.match(/^(.+):(\d+)-(\d+)$/);
    if (m && fs.existsSync(m[1])) out.push(readRange(m[1], Number(m[2]), Number(m[3]), max)); else plain.push(a);
  }
  if (plain.length === 1 && fs.existsSync(plain[0]) && fs.statSync(plain[0]).isDirectory()) out.push(tree(plain[0], listFiles(plain[0]), Math.min(max, 6000)));
  else if (plain.length === 1 && !out.length) throw new Error('Falta qué buscar. Uso: code-view.js "<carpeta o archivo>" "texto" ["otro"…] | "<archivo>:10-80"…');
  if (plain.length > 1) {
    const [target, ...patterns] = plain;
    if (!fs.existsSync(target)) {
      let up = path.resolve(target);
      while (!fs.existsSync(up) && path.dirname(up) !== up) up = path.dirname(up);
      const inside = fs.readdirSync(up).filter((n) => !SKIP_DIR.test(n) && !n.startsWith('.')).slice(0, 40).join(', ');
      throw new Error(`No existe: ${target}\nLo más cercano que existe es ${up} y contiene: ${inside}`);
    }
    const isDir = fs.statSync(target).isDirectory();
    let files = isDir ? listFiles(target) : [target];
    if (only) { const r = new RegExp(only.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\//g, '[\\\\/]')).join('.*') + (only.endsWith('*') ? '' : '$'), 'i'); files = files.filter((f) => r.test(f)); }
    files = files.filter((f) => !isSecret(f) && (!isDir || TEXT.test(f)) && !/(package-lock|yarn\.lock|pnpm-lock)/.test(f));
    out.push(search(files, patterns, { root: isDir ? target : path.dirname(target), max, listOnly: li >= 0 }));
  }
  if (!out.length) throw new Error('Uso: code-view.js "<carpeta o archivo>" "texto" ["otro"…] | "<archivo>:10-80"…');
  return out.join('\n\n');
}

module.exports = { main, blockAt, isSecret };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-mirar-'));
    fs.writeFileSync(path.join(dir, 'a.js'), ['const x = 1;', '', '// suma dos números', 'function suma(a, b) {', '  const r = a + b;', '  if (r > 3) {', '    avisar(r);', '  }', '  return r;', '}', '', 'function otra() {', '  return 2;', '}'].join('\n'));
    fs.writeFileSync(path.join(dir, '.env'), 'avisar=clave');
    fs.writeFileSync(path.join(dir, 'credenciales.txt'), 'avisar clave');
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'node_modules', 'b.js'), 'avisar()');
    const r = main([dir, 'avisar']);
    assert.ok(/3: \/\/ suma dos números/.test(r) && /10: \}/.test(r), 'muestra la función completa con su comentario');
    assert.ok(!/otra\(\)|clave|b\.js/.test(r), 'sin lo demás, sin claves y sin node_modules');
    assert.ok(/12: function otra/.test(main([`${path.join(dir, 'a.js')}:12-14`])));
    assert.ok(/a\.js: 7/.test(main([dir, 'avisar', '--lista'])));
    assert.ok(/Sin resultados/.test(main([dir, 'avisar', '--solo', '*.vue'])));
    assert.ok(/No se muestra/.test(main([`${path.join(dir, '.env')}:1-3`])));
    assert.ok(/\(raíz\)\/ .*a\.js/.test(main([dir])) && !/b\.js/.test(main([dir])));
    fs.writeFileSync(path.join(dir, 'k.js'), `const cfg = {\n  apiKey: 'abcdefgh12345',\n  g: 'AIza${'x'.repeat(35)}',\n  token: process.env.TOKEN,\n};`);
    const k = main([dir, 'apiKey']);
    assert.ok(/clave oculta/.test(k) && !/abcdefgh|AIzax/.test(k) && /process\.env\.TOKEN/.test(k), 'tapa claves escritas en el código');
    assert.throws(() => main([path.join(dir, 'nada', 'x'), 'a']), /contiene: .*a\.js/);
    assert.ok(/a\.js/.test(main([dir, 'suma(a'])), 'un paréntesis suelto se busca como texto');
    assert.ok(isSecret(path.join(CORVY_DATA, 'config.json')) && isSecret('x/.env.local') && isSecret('x/llave.p8') && !isSecret('x/src/auth.js'));
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('OK code-view.js');
  } else {
    try { console.log(main(process.argv.slice(2))); } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); }
  }
}
