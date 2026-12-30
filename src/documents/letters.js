/**
 * Corvy — Documentos en serie: una plantilla y una lista de personas -> un Word por persona y un PDF con todos.
 *   letters.js --template <plantilla.docx | spec.json> --data <lista.csv|xlsx|json> --out <carpeta> [--name "carta-{{nombre}}"] [--pdf <todas.pdf>]
 * En la plantilla: {{columna}}, {{monto|pesos}}, {{vence|fecha}}, {{nombre|mayusculas}}.
 * El PDF sale de los mismos Word, así que dicen exactamente lo mismo.
 * Autotest: node src/documents/letters.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const office = require('./office');
const pdf = require('./pdf');
const { parseFlags } = require('../lib/cli-flags');

const FIELD_RE = /\{\{\s*([^{}|]+?)\s*(?:\|\s*(\w+)\s*)?\}\}/g;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const FORMATS = {
  pesos: (v) => { const n = Number(String(v).replace(/[^\d,-]/g, '').replace(',', '.')); if (!Number.isFinite(n)) throw new Error(`"${v}" no es un monto.`); return `$${String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '.')}`; },
  fecha: (v) => {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v) || /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(v)?.reverse().slice(0, 3);
    const [y, mo, d] = !m ? [] : m.length === 3 ? m : m.slice(1);
    if (!MONTHS[mo - 1]) throw new Error(`"${v}" no es una fecha.`);
    return `${Number(d)} de ${MONTHS[mo - 1]} de ${y}`;
  },
  mayusculas: (v) => String(v).toLocaleUpperCase('es')
};

const key = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** CSV con comillas; detecta coma, punto y coma o tabulación. */
function parseCsv(text) {
  const src = text.replace(/^\ufeff/, '');
  const head = src.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1].push(cell);
  const [names, ...data] = rows.filter((r) => r.some((c) => c.trim()));
  return data.map((r) => Object.fromEntries(names.map((n, i) => [n.trim(), (r[i] || '').trim()])));
}

/** Reemplaza los campos de un texto. Un campo que no está en la lista es un error, nunca un hueco en la carta. */
function fill(text, row) {
  const values = Object.fromEntries(Object.entries(row).map(([k, v]) => [key(k), v]));
  return String(text).replace(FIELD_RE, (_, name, format) => {
    const v = values[key(name)];
    if (v === undefined || v === '') throw new Error(`Falta "${name}" en la fila de ${Object.values(row)[0] || '(vacía)'}.`);
    if (format && !FORMATS[format]) throw new Error(`No existe el formato "${format}". Hay: ${Object.keys(FORMATS).join(', ')}.`);
    return format ? FORMATS[format](v) : String(v);
  });
}
const fillObject = (v, row) => (typeof v === 'string' ? fill(v, row) : Array.isArray(v) ? v.map((x) => fillObject(x, row)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillObject(x, row)])) : v);

async function readRows(file) {
  if (/\.json$/i.test(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  if (/\.csv$/i.test(file)) return parseCsv(fs.readFileSync(file, 'utf8'));
  const tmp = path.join(os.tmpdir(), `corvy-lista-${process.pid}.csv`);
  try { await office.convert(file, 'csv', { outPath: tmp, overwrite: true }); return parseCsv(fs.readFileSync(tmp, 'utf8')); } finally { fs.rmSync(tmp, { force: true }); }
}

const fileName = (s) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

/** De a tres a la vez: LibreOffice ocupa bastante memoria. */
async function pool(items, fn, size = 3) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

async function makeLetters({ template, data, out, name, pdf: pdfOut }) {
  const rows = await readRows(data);
  if (!rows.length) throw new Error('La lista está vacía.');
  const isSpec = /\.json$/i.test(template);
  const spec = isSpec ? JSON.parse(fs.readFileSync(template, 'utf8')) : null;
  const text = isSpec ? JSON.stringify(spec) : await office.extractText(template);
  const fields = [...new Set(text.match(FIELD_RE) || [])];
  if (!fields.length) throw new Error('La plantilla no tiene campos {{como_este}}.');
  // Se revisa todo antes de crear la primera carta.
  const values = rows.map((row) => Object.fromEntries(fields.map((f) => [f, fill(f, row)])));
  const pattern = name || `${path.basename(template).replace(/\.\w+$/, '')}-{{${Object.keys(rows[0])[0]}}}`;
  const used = new Set();
  const files = rows.map((row, i) => {
    let n = fileName(fill(pattern, row));
    if (used.has(n.toLowerCase())) n += `-${i + 1}`;
    used.add(n.toLowerCase());
    return path.resolve(out, `${n}.docx`);
  });
  fs.mkdirSync(out, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-cartas-'));
  try {
    const pdfs = await pool(rows, async (row, i) => {
      if (isSpec) await office.createDocx(fillObject(spec, row), files[i]);
      else await office.replaceText(template, values[i], { outPath: files[i] });
      // La plantilla es la misma para todos: basta comprobar la primera.
      if (i === 0 && /\{\{/.test(await office.extractText(files[i]))) throw new Error(`Quedó un campo sin reemplazar en ${path.basename(files[i])}: escríbelo de corrido en la plantilla, con un solo formato.`);
      return pdfOut ? office.convert(files[i], 'pdf', { outPath: path.join(work, `${i}.pdf`), overwrite: true }) : null;
    });
    const joined = pdfOut ? await pdf.join(path.resolve(pdfOut), pdfs) : null;
    return { cartas: files, ...(joined ? { pdf: joined.archivo, paginas_pdf: joined.paginas } : {}) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { makeLetters, parseCsv, fill, readRows };

async function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(parseCsv('\ufeffnombre;nota\r\n"Pérez; Ana";"dijo ""sí"""\r\n\r\n'), [{ nombre: 'Pérez; Ana', nota: 'dijo "sí"' }]);
  const row = { Nombre: 'Ana Ñ', monto: '1250000', vence: '2027-01-15', otra: '3/2/2027' };
  assert.strictEqual(fill('{{nombre|mayusculas}} debe {{ monto | pesos }} al {{vence|fecha}} y {{otra|fecha}}', row), 'ANA Ñ debe $1.250.000 al 15 de enero de 2027 y 3 de febrero de 2027');
  assert.throws(() => fill('{{rut}}', row), /Falta "rut"/);
  assert.throws(() => fill('{{nombre|fecha}}', row), /no es una fecha/);
  if (!(await office.status()).available) return 'OK letters.js (sin LibreOffice: no probé los Word)';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-cartas-test-'));
  try {
    const f = (n) => path.join(dir, n);
    fs.writeFileSync(f('lista.csv'), 'nombre,monto\nAna Peña,1000\nAna Peña,2500\n');
    fs.writeFileSync(f('carta.json'), JSON.stringify({ sections: [{ paragraphs: ['Hola {{nombre}}: realizó un pago de {{monto|pesos}}.'] }] }));
    const r = await makeLetters({ template: f('carta.json'), data: f('lista.csv'), out: f('out'), pdf: f('todas.pdf') });
    assert.strictEqual(new Set(r.cartas).size, 2);
    assert.strictEqual(r.paginas_pdf, 2);
    assert.match(await office.extractText(r.cartas[1]), /Ana Peña: realizó un pago de \$2\.500/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK letters.js';
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  (argv[0] === 'test' ? selftest() : (async () => {
    const { flags } = parseFlags(argv);
    for (const k of ['template', 'data', 'out']) if (!flags[k]) throw new Error(`Falta --${k}. Uso: letters.js --template <docx|json> --data <csv|xlsx> --out <carpeta> [--name "carta-{{nombre}}"] [--pdf todas.pdf]`);
    return JSON.stringify(await makeLetters(flags), null, 1);
  })()).then(console.log).catch((e) => { console.error(e.message); process.exit(1); });
}
