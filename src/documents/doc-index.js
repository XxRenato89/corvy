#!/usr/bin/env node
/**
 * Corvy — Índice automático de descargas y documentos (0 tokens).
 * Indexa PDF, DOCX, PPTX, XLSX, TXT, MD y CSV por contenido + etiquetas de proyecto/ramo
 * para encontrar cualquier documento aunque tenga nombre genérico ("Evaluación 4", "final.docx").
 *
 * Uso:
 *   node src/documents/doc-index.js scan [carpeta]
 *   node src/documents/doc-index.js search "<consulta>"
 *   node src/documents/doc-index.js selftest
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const doc = require('./doc');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const INDEX_FILE = path.join(DATA_DIR, 'doc-index.json');
const INDEXABLE_RE = /\.(pdf|docx?|pptx?|xlsx?|txt|md|csv|rtf|odt|odp)$/i;
const MAX_SNIPPET = 3000;
const MAX_ENTRIES = 300;

const TAG_RULES = [
  { tag: 'Evaluación', re: /\b(evaluaci[oó]n(\s+sumativa)?|examen|prueba|certamen|taller|tarea|pr[aá]ctica)\b/i },
  { tag: 'Corvy', re: /\b(corvy|corvyos)\b/i },
  { tag: 'Rúbrica', re: /\b(r[uú]brica|criterios\s+de\s+evaluaci[oó]n|pauta|escala\s+de\s+apreciaci[oó]n)\b/i },
  { tag: 'Informe', re: /\b(informe|memoria|reporte|an[aá]lisis|conclusiones)\b/i },
  { tag: 'Presentación', re: /\b(diapositiva|defensa|exposici[oó]n|pitch)\b/i },
  { tag: 'Contrato/Legal', re: /\b(contrato|cl[aá]usula|firma\s+electr[oó]nica|rut\b|ley\s+n)\b/i },
  { tag: 'Finanzas', re: /\b(factura|boleta|presupuesto|cotizaci[oó]n|pago)\b/i }
];

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function loadIndex(file = INDEX_FILE) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveIndex(items, file = INDEX_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify(items.slice(0, MAX_ENTRIES), null, 2), 'utf8');
}

function detectTags(filePath, text) {
  const sample = `${path.basename(filePath)} ${text.slice(0, 2000)}`;
  const tags = [];
  for (const r of TAG_RULES) {
    if (r.re.test(sample)) tags.push(r.tag);
  }
  const ext = path.extname(filePath).replace(/^\./, '').toUpperCase();
  if (ext && !tags.includes(ext)) tags.push(ext);
  return tags;
}

async function indexFile(filePath, { file = INDEX_FILE } = {}) {
  const abs = path.resolve(String(filePath || ''));
  if (!INDEXABLE_RE.test(abs)) return null;
  let st;
  try { st = fs.statSync(abs); } catch { return null; }
  if (!st.isFile() || st.size === 0 || st.size > 40 * 1024 * 1024) return null;

  const sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
  const items = loadIndex(file);
  const existing = items.find((x) => x.path === abs);
  if (existing && existing.sig === sig) return existing;

  let text = '';
  try {
    const res = /\.(txt|md|csv)$/i.test(abs) ? fs.readFileSync(abs, 'utf8') : await doc.toText(abs);
    text = String(typeof res === 'string' ? res : res?.text || '').replace(/\s+/g, ' ').trim();
  } catch {
    text = '';
  }

  const entry = {
    path: abs,
    name: path.basename(abs),
    ext: path.extname(abs).toLowerCase(),
    size: st.size,
    mtimeMs: Math.floor(st.mtimeMs),
    sig,
    tags: detectTags(abs, text),
    snippet: text.slice(0, MAX_SNIPPET),
    indexedAt: new Date().toISOString()
  };

  const next = [entry, ...items.filter((x) => x.path !== abs)].sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  saveIndex(next, file);
  return entry;
}

async function indexDir(dir, { maxFiles = 60, file = INDEX_FILE } = {}) {
  const absDir = path.resolve(String(dir || ''));
  if (!fs.existsSync(absDir)) return { scanned: 0, indexed: 0 };
  const candidates = [];
  const walk = (cur, depth) => {
    if (depth > 2 || candidates.length >= maxFiles * 2) return;
    let list = [];
    try { list = fs.readdirSync(cur, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      const full = path.join(cur, d.name);
      if (d.isDirectory()) walk(full, depth + 1);
      else if (d.isFile() && INDEXABLE_RE.test(d.name)) {
        try {
          const st = fs.statSync(full);
          candidates.push({ full, mtimeMs: st.mtimeMs });
        } catch {}
      }
    }
  };
  walk(absDir, 0);
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let indexed = 0;
  for (const c of candidates.slice(0, maxFiles)) {
    const res = await indexFile(c.full, { file }).catch(() => null);
    if (res) indexed++;
  }
  return { scanned: Math.min(candidates.length, maxFiles), indexed };
}

function search(query, { limit = 8, file = INDEX_FILE } = {}) {
  const tokens = norm(query).split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  if (!tokens.length) return [];
  const items = loadIndex(file);
  const scored = [];
  for (const it of items) {
    if (!it?.path || !fs.existsSync(it.path)) continue;
    const nameN = norm(it.name);
    const tagsN = norm((it.tags || []).join(' '));
    const snipN = norm(it.snippet || '');
    let score = 0;
    for (const tok of tokens) {
      if (nameN.includes(tok)) score += 6;
      if (tagsN.includes(tok)) score += 5;
      if (snipN.includes(tok)) score += 3;
    }
    if (score > 0) {
      const ageDays = Math.max(0, (Date.now() - (it.mtimeMs || 0)) / 864e5);
      score += Math.max(0, 2 - ageDays * 0.05);
      scored.push({ ...it, score: Math.round(score * 10) / 10 });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

const DOC_SEARCH_RE = /\b(busca|encuentra|ubica|qu[eé]\s+(documento|archivo|pdf|word|ppt|presentaci[oó]n|r[uú]brica|informe))\b.*\b(habla\s+de|menciona|trata\s+de|contiene|dice|sobre|de\s+la\s+r[uú]brica|de\s+evaluaci[oó]n)\b/i;

function matchIntent(rawText) {
  const t = String(rawText || '').trim();
  if (!t || t.length > 220) return null;
  if (!DOC_SEARCH_RE.test(t)) return null;
  const q = t.replace(/^(busca|encuentra|ubica|dime|mu[eé]strame)\s+/i, '')
    .replace(/\b(el|la|los|las|un|una|documento|archivo|pdf|word|ppt|presentaci[oó]n|que|habla|menciona|trata|contiene|dice|sobre|de)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  return q.length >= 2 ? { type: 'search', query: q } : null;
}

module.exports = {
  INDEXABLE_RE,
  loadIndex,
  indexFile,
  indexDir,
  search,
  matchIntent,
  detectTags
};

if (require.main === module) {
  const cmd = process.argv[2] || 'selftest';
  (async () => {
    if (cmd === 'selftest') {
      const assert = require('assert');
      const os = require('os');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-docidx-'));
      const tmpIdx = path.join(tmpDir, 'idx.json');
      const f1 = path.join(tmpDir, 'documento_final.txt');
      fs.writeFileSync(f1, 'Rúbrica de Evaluación Sumativa 4 sobre arquitectura ONNX int8.', 'utf8');
      const e = await indexFile(f1, { file: tmpIdx });
      assert.ok(e && e.tags.includes('Evaluación') && e.tags.includes('Rúbrica'));
      const hits = search('rúbrica onnx', { file: tmpIdx });
      assert.strictEqual(hits.length, 1);
      assert.strictEqual(hits[0].name, 'documento_final.txt');
      assert.ok(matchIntent('busca el documento que habla de ONNX'));
      fs.rmSync(tmpDir, { recursive: true, force: true });
      console.log('OK doc-index.js');
      return;
    }
    if (cmd === 'scan') {
      const dir = process.argv[3] || path.join(require('os').homedir(), 'Downloads');
      console.log(JSON.stringify(await indexDir(dir)));
      return;
    }
    if (cmd === 'search') {
      const q = process.argv.slice(3).join(' ');
      console.log(JSON.stringify(search(q), null, 2));
      return;
    }
    console.log('Uso: doc-index.js scan [carpeta] | search <consulta> | selftest');
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
