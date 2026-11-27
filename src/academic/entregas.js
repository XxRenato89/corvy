/**
 * Corvy — Kit de entregas Inacap: ubica la carpeta del ramo y sus guías/pautas/rúbricas, y arma el pedido para la
 * skill "entregas" (informe + PPT + guion + autoevaluación contra la rúbrica). Los nombres de SIGA no calzan
 * exacto con las carpetas ("E-Commerce" vs "Ecommerse", "Aplicaciones De Inteligencia Artificial" vs "IA Aplicada").
 * Autotest: node src/entregas.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const INACAP_DIR = path.join(require('../paths').projectsDir(), 'Inacap');
const GUIDE_RE = /(gu[ií]a|pauta|r[uú]brica|abpro|instrucci|enunciado|instrumento|requerimiento)/i;
const DOC_RE = /\.(pdf|docx?|xlsx?|pptx?|md|txt)$/i;
const STOP = new Set(['de', 'y', 'la', 'el', 'en', 'del', 'i', 'ii', 'iii', 'iv']);

const tokens = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/-/g, '')
  .split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));

// Palabras + siglas de pares ("inteligencia artificial" -> "ia").
function expand(words) {
  const out = new Set(words);
  for (let i = 0; i < words.length - 1; i++) out.add(words[i][0] + words[i + 1][0]);
  return out;
}
const close = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));

function courseFolder(course, root = INACAP_DIR) {
  const want = expand(tokens(course));
  let best = null;
  for (const name of fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    const have = tokens(name);
    if (!have.length) continue;
    const hits = have.filter((h) => [...want].some((w) => close(w, h))).length;
    const score = hits / have.length;
    if (score >= 0.5 && (!best || score > best.score || (score === best.score && hits > best.hits))) best = { name, score, hits };
  }
  return best ? path.join(root, best.name) : null;
}

function findFiles(dir, re, depth = 3, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth && !/node_modules|\.git/.test(e.name)) findFiles(p, re, depth - 1, out); } else if (re.test(e.name) && DOC_RE.test(e.name) && !e.name.startsWith('~$')) out.push(p);
  }
  return out;
}

function plan({ title, course, dueIso }, root = INACAP_DIR) {
  const folder = courseFolder(course, root);
  const guides = folder ? findFiles(folder, GUIDE_RE)
    .map((p) => ({ p, t: fs.statSync(p).mtimeMs }))
    .sort((a, b) => b.t - a.t).slice(0, 3).map((x) => x.p) : [];
  const evals = folder ? fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory() && /^eva(luaci[oó]n)?[\s_-]*\d/i.test(e.name)).map((e) => e.name) : [];
  const due = dueIso ? new Date(dueIso).toLocaleString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'sin fecha';
  const text = [
    `/entrega Prepara mi entrega de Inacap: "${title}" de ${course}. Vence: ${due}`,
    folder ? `Carpeta del ramo: "${folder}".` : `No encontré la carpeta del ramo dentro de "${root}"; pregúntame cuál es.`,
    evals.length ? `Evaluaciones que ya existen ahí: ${evals.join(', ')}.` : '',
    guides.length ? 'Te adjunto las guías/pautas que encontré.' : 'No encontré guía ni rúbrica: pídemela antes de empezar.',
    'Sigue la skill entregas.'
  ].filter(Boolean).join('\n');
  return { folder, guides, text };
}

module.exports = { courseFolder, plan, findFiles, GUIDE_RE };

if (require.main === module) {
  const assert = require('assert');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-ina-'));
  for (const d of ['Ecommerse', 'IA Aplicada', 'Innovacion y Emprendimiento', 'Machine Learning', 'Big Data', 'Proyecto de Titulo', 'Eva2 Marcelo', 'Gestión de Proyectos']) fs.mkdirSync(path.join(root, d));
  const f = (c) => path.basename(courseFolder(c, root) || '-');
  assert.strictEqual(f('E-Commerce'), 'Ecommerse');
  assert.strictEqual(f('Aplicaciones De Inteligencia Artificial'), 'IA Aplicada');
  assert.strictEqual(f('Innovación Y Emprendimiento Iii'), 'Innovacion y Emprendimiento');
  assert.strictEqual(f('Machine Learning'), 'Machine Learning');
  assert.strictEqual(f('Big Data'), 'Big Data');
  assert.strictEqual(f('Proyecto De Título'), 'Proyecto de Titulo');
  assert.strictEqual(f('Cálculo II'), '-');
  fs.mkdirSync(path.join(root, 'Ecommerse', 'Evaluacion 4'));
  fs.writeFileSync(path.join(root, 'Ecommerse', 'Evaluacion 4', 'Pauta Eva4.pdf'), 'x');
  fs.writeFileSync(path.join(root, 'Ecommerse', 'Evaluacion 4', 'Informe final.docx'), 'x');
  const p = plan({ title: 'Presentaciones (30%)', course: 'E-Commerce', dueIso: '2026-11-20T02:59:00Z' }, root);
  assert.deepStrictEqual(p.guides.map((g) => path.basename(g)), ['Pauta Eva4.pdf'], 'el informe propio no es guía');
  assert.ok(p.text.startsWith('/entrega') && p.text.includes('Evaluacion 4'));
  fs.rmSync(root, { recursive: true, force: true });
  console.log('OK entregas.js');
}
