#!/usr/bin/env node
/**
 * Corvy — Documento a texto (Markdown) con MarkItDown, sin IA y con caché.
 *   node src/doc.js "<ruta>"                 primeras 30.000 letras (~8K tokens)
 *   node src/doc.js "<ruta>" --from 30000    sigue desde ahí
 *   node src/doc.js "<ruta>" --info          solo tamaño y secciones (títulos)
 * PDF, DOCX, PPTX, XLSX, CSV, HTML, TXT, MD, JSON.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const office = require('./office');

const ROOT = path.join(__dirname, '..', '..');
const MARKITDOWN = path.join(ROOT, 'tools', 'markitdown-venv', 'Scripts', 'markitdown.exe');
const CACHE_DIR = path.join(ROOT, 'data', 'doccache');
const PLAIN = new Set(['.txt', '.md', '.csv', '.json', '.log', '.html', '.htm', '.xml', '.yml', '.yaml']);
const CHUNK = 30000;

function cachePath(file, st) {
  const key = crypto.createHash('sha1').update(`${path.resolve(file)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16);
  return path.join(CACHE_DIR, `${key}.md`);
}

function saveCache(cached, text) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  try { fs.writeFileSync(cached, text, 'utf8'); } catch {}
  return text;
}

// Devuelve el texto completo del documento (cacheado por ruta + tamaño + fecha).
// Intenta MarkItDown y, si falla o falta, extrae el texto vía LibreOffice para archivos Office.
async function toText(file) {
  let st;
  try { st = fs.statSync(file); } catch { throw new Error(`No existe: ${file}`); }
  const ext = path.extname(file).toLowerCase();
  if (PLAIN.has(ext) && ext !== '.html' && ext !== '.htm') return fs.readFileSync(file, 'utf8');
  const cached = cachePath(file, st);
  if (fs.existsSync(cached)) return fs.readFileSync(cached, 'utf8');

  const tryMarkItDown = () => new Promise((resolve, reject) => {
    if (!fs.existsSync(MARKITDOWN)) return reject(new Error('Falta MarkItDown en tools/markitdown-venv'));
    execFile(MARKITDOWN, [file], { windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, (err, out, errOut) => {
      if (err && !out) return reject(new Error(String(errOut || err.message).trim().split('\n').pop()));
      resolve(String(out).replace(/\n{3,}/g, '\n\n').trim());
    });
  });

  try {
    return saveCache(cached, await tryMarkItDown());
  } catch (mdErr) {
    if (office.OFFICE_EXTS.has(ext)) {
      const text = await office.extractText(file);
      return saveCache(cached, text);
    }
    throw mdErr;
  }
}

// Fragmento acotado + aviso de cuánto falta, para que la IA pida más solo si lo necesita.
async function excerpt(file, { from = 0, max = CHUNK } = {}) {
  const text = await toText(file);
  const part = text.slice(from, from + max);
  const rest = text.length - (from + part.length);
  const note = rest > 0 ? `\n\n[... quedan ${rest} letras. Para seguir: node src/documents/doc.js "${file}" --from ${from + part.length}]` : '';
  return { text: part + note, total: text.length, truncated: rest > 0 };
}

async function info(file) {
  const text = await toText(file);
  const heads = text.split('\n').filter((l) => /^#{1,3} /.test(l)).slice(0, 40);
  return `${path.basename(file)} · ${text.length} letras (~${Math.round(text.length / 4)} tokens)\n${heads.join('\n') || '(sin títulos)'}`;
}

module.exports = { toText, excerpt, info, CHUNK };

if (require.main === module) {
  const [, , file, flag, val] = process.argv;
  if (!file) { console.log('Uso: node src/documents/doc.js "<ruta>" [--from N | --info]'); process.exit(1); }
  const run = flag === '--info' ? info(file) : excerpt(file, { from: flag === '--from' ? Number(val) || 0 : 0 }).then((r) => r.text);
  run.then((t) => { process.stdout.write(t + '\n'); process.exit(0); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
