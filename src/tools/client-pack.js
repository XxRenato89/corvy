#!/usr/bin/env node
/**
 * Corvy (Office Corvy) — Generador de resumen/paquete de entrega para clientes (0 tokens).
 * Recopila versión, últimos commits desde el último tag (o últimos 10), URL activa y guarda un informe Markdown limpio.
 *
 *   node src/tools/client-pack.js build <carpeta-proyecto> [--url <https://...>] [--out <archivo.md>]
 *   node src/tools/client-pack.js selftest
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function git(dir, args) {
  try {
    return execFileSync('git', args, { cwd: dir, timeout: 4000, encoding: 'utf8', windowsHide: true }).trim();
  } catch { return ''; }
}

function buildDeliveryReport(projectDir, { url = '', outFile = '' } = {}) {
  const dir = path.resolve(projectDir || process.cwd());
  let name = path.basename(dir);
  let version = '';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.name) name = pkg.name;
    if (pkg.version) version = pkg.version;
  } catch {}

  const lastTag = git(dir, ['describe', '--tags', '--abbrev=0']);
  const range = lastTag ? `${lastTag}..HEAD` : '-n 10';
  const logRaw = git(dir, lastTag ? ['log', range, '--pretty=format:- %s (%ad)', '--date=short'] : ['log', '-n', '10', '--pretty=format:- %s (%ad)', '--date=short']);
  const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const dateStr = new Date().toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });

  const md = [
    `# Entrega de Avance — ${name}${version ? ` (v${version})` : ''}`,
    `Fecha: ${dateStr}${branch ? ` · Rama: ${branch}` : ''}`,
    url ? `Enlace de vista previa / producción: ${url}` : '',
    '',
    `## Cambios incluidos${lastTag ? ` (desde ${lastTag})` : ''}`,
    logRaw || '- Sin commits recientes registrados.',
    ''
  ].filter((l) => l !== '').join('\n');

  if (outFile) {
    const dst = path.resolve(outFile);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, md, 'utf8');
    return { ok: true, name, outFile: dst, markdown: md };
  }
  return { ok: true, name, outFile: null, markdown: md };
}

function selftest() {
  const assert = require('assert');
  const r = buildDeliveryReport(path.join(__dirname, '..', '..'), { url: 'https://example.com' });
  assert.ok(r.ok && r.markdown.includes('Entrega de Avance') && r.markdown.includes('https://example.com'));
  console.log('OK client-pack.js');
}

module.exports = { buildDeliveryReport };

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const take = (f) => { const i = args.indexOf(f); return i < 0 ? '' : args.splice(i, 2)[1] || ''; };
  try {
    if (cmd === 'selftest') selftest();
    else if (cmd === 'build') {
      const url = take('--url');
      const outFile = take('--out');
      const r = buildDeliveryReport(args[0], { url, outFile });
      console.log(outFile ? `[ARCHIVO: ${r.outFile}]\n${r.markdown}` : r.markdown);
    } else console.log('Uso: node src/tools/client-pack.js build <carpeta> [--url <url>] [--out <ruta.md>] | selftest');
  } catch (e) { console.error('ERROR:', e.message); process.exit(1); }
}
