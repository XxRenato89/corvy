/**
 * Corvy — Bitácora de práctica (data/bitacora.jsonl) e informe semanal en Word (python-docx, 0 tokens).
 *   "bitácora: configuré el switch del laboratorio 2"  (también por nota de voz que empiece con "bitácora")
 *   "informe de práctica"  -> genera el Word de la semana actual
 * Viernes 19:00 lo genera solo si hubo registros.
 * Autotest: node src/practice.js test
 */
const fs = require('fs');
const { writeFileAtomic } = require('../lib/atomic-write');
const LOCALE = require('../locale');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const LOG_PATH = path.join(__dirname, '..', '..', 'data', 'bitacora.jsonl');
const PY = path.join(__dirname, '..', '..', 'tools', 'markitdown-venv', 'Scripts', 'python.exe');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function matchIntent(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/^(?:bit[aá]cora|pr[aá]ctica|registro de pr[aá]ctica)\s*[:,.-]?\s+([\s\S]{3,1500})$/i);
  if (m && !/^informe/i.test(m[1])) return { type: 'log', text: m[1].trim().replace(/^\w/, (c) => c.toUpperCase()) };
  if (/^(genera |hazme |dame )?(el )?informe (semanal )?de (la )?pr[aá]ctica$/.test(norm(raw).replace(/[¿?¡!.]/g, '').trim())) return { type: 'report' };
  return null;
}

const load = () => { try { return fs.readFileSync(LOG_PATH, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
function add(text, now = new Date()) { fs.appendFileSync(LOG_PATH, JSON.stringify({ t: now.toISOString(), text: String(text).slice(0, 1500) }) + '\n', 'utf8'); }

// Semana de lunes a domingo que contiene "now".
function weekRange(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) };
}

function weekEntries(now = new Date(), entries = load()) {
  const { start, end } = weekRange(now);
  const days = new Map();
  for (const e of entries) {
    const d = new Date(e.t);
    if (d < start || d >= end) continue;
    const k = d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(e.text);
  }
  return [...days.entries()].map(([day, items]) => ({ day: day.charAt(0).toUpperCase() + day.slice(1), items }));
}

// Word simple y ordenado: título, periodo, lugar y una tabla Día | Actividades realizadas.
const DOCX_PY = [
  'import sys, json', 'from docx import Document', 'from docx.shared import Pt',
  'd = json.load(open(sys.argv[1], encoding="utf-8")); out = sys.argv[2]',
  'doc = Document()', 'doc.styles["Normal"].font.name = "Calibri"; doc.styles["Normal"].font.size = Pt(11)',
  'doc.add_heading("Informe semanal de práctica profesional", 0)',
  'p = doc.add_paragraph(); p.add_run("Periodo: ").bold = True; p.add_run(d["period"])',
  'if d.get("place"):\n    p = doc.add_paragraph(); p.add_run("Centro de práctica: ").bold = True; p.add_run(d["place"])',
  't = doc.add_table(rows=1, cols=2); t.style = "Light Grid Accent 1"',
  't.rows[0].cells[0].text = "Día"; t.rows[0].cells[1].text = "Actividades realizadas"',
  'for day in d["days"]:\n    r = t.add_row().cells; r[0].text = day["day"]; r[1].text = "\\n".join("• " + x for x in day["items"])',
  'doc.add_heading("Observaciones", 1); doc.add_paragraph("")',
  'doc.save(out)'
].join('\n');

function writeDocx(data, outPath) {
  const tmp = path.join(os.tmpdir(), `corvy-practica-${Date.now()}.json`);
  writeFileAtomic(tmp, JSON.stringify(data), 'utf8');
  return new Promise((resolve, reject) => {
    execFile(PY, ['-c', DOCX_PY, tmp, outPath], { windowsHide: true, timeout: 60000 }, (e, _o, err) => {
      fs.rmSync(tmp, { force: true });
      if (e) reject(new Error(String(err || e.message).trim().split('\n').pop())); else resolve(outPath);
    });
  });
}

/** Genera el Word de la semana. Devuelve la ruta o null si no hubo registros. */
async function weeklyReport({ now = new Date(), outDir, place = '' } = {}) {
  const days = weekEntries(now);
  if (!days.length) return null;
  const { start, end } = weekRange(now);
  const last = new Date(end.getTime() - 86400000);
  const fmt = (d) => d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' });
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `Informe práctica ${fmt(start).replace(/\//g, '-')} a ${fmt(last).replace(/\//g, '-')}.docx`);
  return writeDocx({ period: `${fmt(start)} al ${fmt(last)}`, place, days }, out);
}

module.exports = { matchIntent, add, load, weekEntries, weekRange, weeklyReport, LOG_PATH };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(matchIntent('Bitácora: configuré el switch del lab 2'), { type: 'log', text: 'Configuré el switch del lab 2' });
  assert.deepStrictEqual(matchIntent('práctica, crimpé 12 cables en la sala 4'), { type: 'log', text: 'Crimpé 12 cables en la sala 4' });
  assert.deepStrictEqual(matchIntent('Genera el informe de práctica'), { type: 'report' });
  assert.strictEqual(matchIntent('qué es una práctica'), null);
  const entries = [
    { t: new Date(2026, 10, 16, 10).toISOString(), text: 'Revisé el rack' },
    { t: new Date(2026, 10, 16, 15).toISOString(), text: 'Crimpé cables' },
    { t: new Date(2026, 10, 18, 11).toISOString(), text: 'Configuré VLAN' },
    { t: new Date(2026, 10, 10, 11).toISOString(), text: 'semana pasada' }
  ];
  const w = weekEntries(new Date(2026, 10, 19), entries);
  assert.strictEqual(w.length, 2);
  assert.deepStrictEqual(w[0].items, ['Revisé el rack', 'Crimpé cables']);
  // El Word sale con el Python de MarkItDown (lo instala npm run instalar); sin él se prueba solo lo demás.
  if (!fs.existsSync(PY)) { console.log('OK practice.js (sin tools/markitdown-venv: se omite el Word)'); return; }
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-prac-'));
  writeDocx({ period: '16-11 al 22-11', place: 'Centro de práctica de ejemplo', days: w }, path.join(outDir, 'x.docx'))
    .then((p) => { assert.ok(fs.statSync(p).size > 1000); fs.rmSync(outDir, { recursive: true, force: true }); console.log('OK practice.js'); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
