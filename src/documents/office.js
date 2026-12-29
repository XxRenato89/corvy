#!/usr/bin/env node
/**
 * Corvy — Motor Office con LibreOffice (crear, editar, inspeccionar y convertir DOCX, PPTX, XLSX, ODT, ODP, ODS y PDF).
 *
 * Uso CLI:
 *   node src/documents/office.js status
 *   node src/documents/office.js convert "<entrada>" <formato> [--out "<salida>"]
 *   node src/documents/office.js inspect "<archivo>"
 *   node src/documents/office.js create-docx --spec "<spec.json>" --out "<salida.docx>"
 *   node src/documents/office.js create-docx --html "<entrada.html>" --out "<salida.docx>"
 *   node src/documents/office.js create-docx --md "<entrada.md>" --out "<salida.docx>"
 *   node src/documents/office.js create-pptx --spec "<spec.json>" --out "<salida.pptx>"
 *   node src/documents/office.js create-xlsx --spec "<spec.json>" --out "<salida.xlsx>"
 *   node src/documents/office.js replace "<archivo>" --map '{"viejo":"nuevo"}' [--out "<salida>"]
 *   node src/documents/office.js fix-fonts "<archivo>" [--font "Segoe UI"] [--from "Open Sans,Open Sans Light"] [--out "<salida>"]
 *   node src/documents/office.js append-slides "<archivo.pptx>" --spec "<slides.json>" [--out "<salida.pptx>"]
 *   node src/documents/office.js verify "<archivo>" [--render]     chequeos sin IA (densidad, viñetas, letra chica, cajas largas)
 *   node src/documents/office.js render "<archivo>" [--width 1280] [--out carpeta]   un PNG por lámina
 *   node src/documents/office.js critique "<archivo>" [--all]       reglas + modelo con visión sobre los PNG
 *   node src/documents/office.js redesign "<archivo.pptx>" [--theme oscuro|claro|corporativo|calido] [--out "<salida>"]
 *   node src/documents/office.js lint --spec "<spec.json>"          revisa un spec antes de crear
 *   node src/documents/office.js selftest
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');
const paths = require('../paths');
const { EM, lineCount, blockHeight, fitOneLine, fitBlock } = require('./slide-fit');
const { resolveInObject, brokenLinks } = require('../ai/source-links');

const PDF_CACHE_DIR = path.join(paths.DATA_DIR, 'doccache', 'pdf');

const OFFICE_EXTS = new Set([
  '.docx', '.doc', '.odt', '.fodt', '.rtf',
  '.pptx', '.ppt', '.odp', '.fodp',
  '.xlsx', '.xls', '.ods', '.fods', '.csv'
]);

const CONVERT_FILTERS = {
  pdf: 'pdf',
  docx: 'docx:MS Word 2007 XML',
  odt: 'odt',
  fodt: 'fodt',
  rtf: 'rtf',
  pptx: 'pptx:Impress MS PowerPoint 2007 XML',
  odp: 'odp',
  fodp: 'fodp',
  xlsx: 'xlsx:Calc MS Excel 2007 XML',
  ods: 'ods',
  fods: 'fods',
  csv: 'csv:Text - txt - csv (StarCalc):44,34,76',
  html: 'html',
  txt: 'txt:Text (encoded):UTF8'
};

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescXml(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escHtml(s) {
  return escXml(s);
}

function toFileUrl(dirPath) {
  const abs = path.resolve(dirPath).replace(/\\/g, '/');
  return 'file:///' + encodeURI(abs).replace(/^\/+/, '');
}

function makeTempDir(prefix = 'corvy-lo-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch {}
}

function runSoffice(args, { timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const bin = paths.libreoffice();
    if (!bin || (path.isAbsolute(bin) && !fs.existsSync(bin))) {
      return reject(new Error('LibreOffice no está instalado o no se encontró soffice.'));
    }
    const profileDir = makeTempDir('corvy-lo-prof-');
    const fullArgs = [
      `--headless`,
      `--norestore`,
      `--nolockcheck`,
      `--nodefault`,
      `--nofirststartwizard`,
      `-env:UserInstallation=${toFileUrl(profileDir)}`,
      ...args
    ];
    execFile(bin, fullArgs, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      rmSafe(profileDir);
      if (err) {
        const msg = String(stderr || stdout || err.message || '').trim().split(/\r?\n/).filter(Boolean).pop() || err.message;
        return reject(new Error(`LibreOffice falló: ${msg}`));
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function status() {
  const bin = paths.libreoffice();
  const exists = bin && (!path.isAbsolute(bin) || fs.existsSync(bin));
  if (!exists) return { available: false, bin, version: '', python: paths.libreofficePython() };
  try {
    const { stdout, stderr } = await runSoffice(['--version'], { timeout: 15000 });
    const version = (stdout || stderr).trim().split(/\r?\n/)[0] || '';
    return { available: true, bin, version, python: paths.libreofficePython() };
  } catch (e) {
    return { available: false, bin, version: '', python: paths.libreofficePython(), error: e.message };
  }
}

function defaultEditedPath(inputPath, newExt) {
  const dir = path.dirname(inputPath);
  const ext = newExt ? (newExt.startsWith('.') ? newExt : `.${newExt}`) : path.extname(inputPath);
  const stem = path.basename(inputPath, path.extname(inputPath));
  return path.join(dir, `${stem}-editado${ext}`);
}

/**
 * Convierte cualquier documento Office con LibreOffice headless.
 */
async function convert(inputPath, format, { outPath = null, outDir = null, overwrite = false } = {}) {
  const absIn = path.resolve(inputPath);
  if (!fs.existsSync(absIn)) throw new Error(`No existe el archivo: ${absIn}`);
  const fmt = String(format || '').toLowerCase().replace(/^\./, '');
  const filter = CONVERT_FILTERS[fmt];
  if (!filter) throw new Error(`Formato destino no soportado: ${format}`);

  const workDir = makeTempDir('corvy-lo-conv-');
  try {
    await runSoffice(['--convert-to', filter, '--outdir', workDir, absIn]);
    const stem = path.basename(absIn, path.extname(absIn));
    let produced = path.join(workDir, `${stem}.${fmt}`);
    if (!fs.existsSync(produced)) {
      const files = fs.readdirSync(workDir).filter((f) => f.toLowerCase().endsWith(`.${fmt}`));
      if (!files.length) throw new Error(`LibreOffice no generó el archivo .${fmt}`);
      produced = path.join(workDir, files[0]);
    }
    if (fs.statSync(produced).size === 0) throw new Error(`El archivo convertido (.${fmt}) quedó vacío.`);

    let dest;
    if (outPath) {
      dest = path.resolve(outPath);
    } else {
      const targetDir = outDir ? path.resolve(outDir) : path.dirname(absIn);
      const candidate = path.join(targetDir, `${stem}.${fmt}`);
      dest = (!overwrite && candidate.toLowerCase() === absIn.toLowerCase())
        ? path.join(targetDir, `${stem}-corvy.${fmt}`)
        : candidate;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(produced, dest);
    return dest;
  } finally {
    rmSafe(workDir);
  }
}

/**
 * Convierte cualquier archivo Office a PDF en caché (para previsualización fiel en el visor web).
 */
async function previewPdf(inputPath) {
  const absIn = path.resolve(inputPath);
  let st;
  try { st = fs.statSync(absIn); } catch { throw new Error(`No existe: ${absIn}`); }
  const ext = path.extname(absIn).toLowerCase();
  if (ext === '.pdf') return absIn;
  if (!OFFICE_EXTS.has(ext)) throw new Error(`Formato no soportado para vista PDF: ${ext}`);

  const key = crypto.createHash('sha1').update(`${absIn}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
  fs.mkdirSync(PDF_CACHE_DIR, { recursive: true });
  const cached = path.join(PDF_CACHE_DIR, `${key}.pdf`);
  if (fs.existsSync(cached) && fs.statSync(cached).size > 0) return cached;
  return convert(absIn, 'pdf', { outPath: cached, overwrite: true });
}

// ============================================================================
// CREACIÓN DE DOCUMENTOS (DOCX / ODT / PDF) vía HTML + CSS -> LibreOffice Writer
// ============================================================================

function mdToSimpleHtml(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;
  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };
  const inline = (t) => escHtml(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { closeLists(); continue; }
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) { closeLists(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    const ul = /^[-*•]\s+(.+)$/.exec(line.trim());
    if (ul) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }
    const ol = /^\d+[.)]\s+(.+)$/.exec(line.trim());
    if (ol) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }
    closeLists();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeLists();
  return out.join('\n');
}

function buildDocHtml(spec) {
  const font = spec.font || 'Segoe UI, Calibri, Arial, sans-serif';
  const accent = spec.accent || '#1d4ed8';
  const bodyParts = [];

  if (spec.title) {
    bodyParts.push(`<div class="cover-block">`);
    bodyParts.push(`<h1 class="doc-title">${escHtml(spec.title)}</h1>`);
    if (spec.subtitle) bodyParts.push(`<p class="doc-subtitle">${escHtml(spec.subtitle)}</p>`);
    const meta = [spec.author, spec.date].filter(Boolean).map(escHtml).join(' · ');
    if (meta) bodyParts.push(`<p class="doc-meta">${meta}</p>`);
    bodyParts.push(`</div>`);
  }

  if (spec.html) {
    bodyParts.push(spec.html);
  } else if (spec.markdown) {
    bodyParts.push(mdToSimpleHtml(spec.markdown));
  }

  for (const sec of spec.sections || []) {
    if (sec.pageBreak) bodyParts.push('<div style="page-break-before: always;"></div>');
    if (sec.heading) {
      const lvl = Math.min(4, Math.max(1, Number(sec.level) || 2));
      bodyParts.push(`<h${lvl}>${escHtml(sec.heading)}</h${lvl}>`);
    }
    for (const p of sec.paragraphs || []) {
      bodyParts.push(`<p>${escHtml(p)}</p>`);
    }
    if (sec.bullets?.length) {
      bodyParts.push('<ul>' + sec.bullets.map((b) => `<li>${escHtml(b)}</li>`).join('') + '</ul>');
    }
    if (sec.numbered?.length) {
      bodyParts.push('<ol>' + sec.numbered.map((b) => `<li>${escHtml(b)}</li>`).join('') + '</ol>');
    }
    if (sec.callout) {
      bodyParts.push(`<div class="callout">${escHtml(sec.callout)}</div>`);
    }
    if (sec.table) {
      const { headers = [], rows = [] } = sec.table;
      bodyParts.push('<table>');
      if (headers.length) {
        bodyParts.push('<thead><tr>' + headers.map((h) => `<th>${escHtml(h)}</th>`).join('') + '</tr></thead>');
      }
      bodyParts.push('<tbody>');
      for (const r of rows) {
        bodyParts.push('<tr>' + (r || []).map((c) => `<td>${escHtml(c)}</td>`).join('') + '</tr>');
      }
      bodyParts.push('</tbody></table>');
    }
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>${escHtml(spec.title || 'Documento')}</title>
<style>
  @page { size: letter; margin: 2.2cm; }
  body { font-family: ${font}; font-size: 11pt; line-height: 1.5; color: #1f2937; }
  .cover-block { border-bottom: 2px solid ${accent}; padding-bottom: 12px; margin-bottom: 18px; }
  .doc-title { font-size: 22pt; color: #0f172a; margin: 0 0 6px 0; }
  .doc-subtitle { font-size: 13pt; color: #475569; margin: 0 0 6px 0; }
  .doc-meta { font-size: 9.5pt; color: #64748b; margin: 0; }
  h1 { font-size: 18pt; color: ${accent}; margin: 18px 0 8px 0; }
  h2 { font-size: 14pt; color: ${accent}; margin: 16px 0 6px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
  h3 { font-size: 12pt; color: #1e293b; margin: 12px 0 4px 0; }
  p { margin: 0 0 8px 0; }
  ul, ol { margin: 4px 0 10px 0; padding-left: 22px; }
  li { margin-bottom: 4px; }
  code { font-family: Consolas, monospace; background: #f1f5f9; padding: 1px 4px; }
  .callout { background: #eff6ff; border-left: 4px solid ${accent}; padding: 10px 14px; margin: 10px 0; color: #1e3a8a; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px 0; font-size: 10pt; }
  th { background: ${accent}; color: #ffffff; text-align: left; padding: 7px 9px; border: 1px solid ${accent}; font-weight: bold; }
  td { padding: 6px 9px; border: 1px solid #cbd5e1; vertical-align: top; }
  tr:nth-child(even) td { background: #f8fafc; }
</style>
</head>
<body>
${bodyParts.join('\n')}
</body>
</html>`;
}

async function createDocx(spec, outPath) {
  spec = await resolveInObject(spec);
  const ext = path.extname(outPath).toLowerCase().replace(/^\./, '') || 'docx';
  const targetFmt = ['docx', 'odt', 'pdf', 'rtf'].includes(ext) ? ext : 'docx';
  const workDir = makeTempDir('corvy-lo-doc-');
  try {
    const htmlPath = path.join(workDir, 'doc.html');
    fs.writeFileSync(htmlPath, buildDocHtml(spec), 'utf8');
    return await convert(htmlPath, targetFmt, { outPath, overwrite: true });
  } finally {
    rmSafe(workDir);
  }
}

// ============================================================================
// CREACIÓN DE HOJAS DE CÁLCULO (XLSX / ODS / PDF) vía FODS -> LibreOffice Calc
// ============================================================================

function toOdfFormula(raw) {
  // Convierte referencias simples tipo =SUM(B2:B10) a OpenFormula of:=SUM([.B2:.B10])
  const expr = String(raw).trim();
  const converted = expr.replace(/\b([A-Z]{1,3}\d+)(:[A-Z]{1,3}\d+)?\b/g, (_, a, b) => (b ? `[.${a}:.${b.slice(1)}]` : `[.${a}]`));
  return `of:${converted}`;
}

function buildFods(spec) {
  const sheets = spec.sheets?.length ? spec.sheets : [{ name: spec.name || 'Hoja1', headers: spec.headers || [], rows: spec.rows || [] }];
  const headerBg = spec.accent || '#1d4ed8';

  const tablesXml = sheets.map((sh, idx) => {
    const name = escXml(sh.name || `Hoja${idx + 1}`);
    const colCount = Math.max(
      (sh.headers || []).length,
      ...(sh.rows || []).map((r) => (Array.isArray(r) ? r.length : 0)),
      1
    );
    const colsXml = Array.from({ length: colCount }, (_, ci) => {
      const styleName = sh.widths?.[ci] ? `co_${idx}_${ci}` : 'co_default';
      return `<table:table-column table:style-name="${styleName}"/>`;
    }).join('');

    const rowsXml = [];
    if (sh.headers?.length) {
      const cells = sh.headers.map((h) =>
        `<table:table-cell table:style-name="ce_header" office:value-type="string"><text:p>${escXml(h)}</text:p></table:table-cell>`
      ).join('');
      rowsXml.push(`<table:table-row table:style-name="ro_header">${cells}</table:table-row>`);
    }
    for (const r of sh.rows || []) {
      const cells = (r || []).map((val) => {
        if (val === null || val === undefined || val === '') {
          return `<table:table-cell table:style-name="ce_body"/>`;
        }
        if (typeof val === 'number' && Number.isFinite(val)) {
          return `<table:table-cell table:style-name="ce_num" office:value-type="float" office:value="${val}"><text:p>${val}</text:p></table:table-cell>`;
        }
        if (typeof val === 'boolean') {
          return `<table:table-cell table:style-name="ce_body" office:value-type="boolean" office:boolean-value="${val}"><text:p>${val ? 'TRUE' : 'FALSE'}</text:p></table:table-cell>`;
        }
        const str = String(val);
        if (str.startsWith('=')) {
          return `<table:table-cell table:style-name="ce_num" table:formula="${escXml(toOdfFormula(str))}" office:value-type="float" office:value="0"><text:p></text:p></table:table-cell>`;
        }
        return `<table:table-cell table:style-name="ce_body" office:value-type="string"><text:p>${escXml(str)}</text:p></table:table-cell>`;
      }).join('');
      rowsXml.push(`<table:table-row>${cells}</table:table-row>`);
    }
    return `<table:table table:name="${name}">${colsXml}${rowsXml.join('')}</table:table>`;
  }).join('\n');

  const extraColStyles = [];
  sheets.forEach((sh, idx) => {
    (sh.widths || []).forEach((w, ci) => {
      if (w) extraColStyles.push(`<style:style style:name="co_${idx}_${ci}" style:family="table-column"><style:table-column-properties style:column-width="${Number(w)}cm"/></style:style>`);
    });
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2"
  office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
  <office:automatic-styles>
    <style:style style:name="co_default" style:family="table-column">
      <style:table-column-properties style:column-width="4.2cm"/>
    </style:style>
    ${extraColStyles.join('\n    ')}
    <style:style style:name="ro_header" style:family="table-row">
      <style:table-row-properties style:row-height="0.75cm"/>
    </style:style>
    <style:style style:name="ce_header" style:family="table-cell">
      <style:table-cell-properties fo:background-color="${escXml(headerBg)}" fo:border="0.5pt solid #cbd5e1" fo:padding="0.12cm" style:vertical-align="middle"/>
      <style:text-properties fo:color="#ffffff" fo:font-weight="bold" fo:font-family="Segoe UI" fo:font-size="10pt"/>
    </style:style>
    <style:style style:name="ce_body" style:family="table-cell">
      <style:table-cell-properties fo:border="0.5pt solid #e2e8f0" fo:padding="0.1cm" style:vertical-align="middle"/>
      <style:text-properties fo:color="#0f172a" fo:font-family="Segoe UI" fo:font-size="10pt"/>
    </style:style>
    <style:style style:name="ce_num" style:family="table-cell">
      <style:table-cell-properties fo:border="0.5pt solid #e2e8f0" fo:padding="0.1cm" style:vertical-align="middle"/>
      <style:paragraph-properties fo:text-align="end"/>
      <style:text-properties fo:color="#0f172a" fo:font-family="Segoe UI" fo:font-size="10pt"/>
    </style:style>
  </office:automatic-styles>
  <office:body>
    <office:spreadsheet>
      ${tablesXml}
    </office:spreadsheet>
  </office:body>
</office:document>`;
}

async function createXlsx(spec, outPath) {
  spec = await resolveInObject(spec);
  const ext = path.extname(outPath).toLowerCase().replace(/^\./, '') || 'xlsx';
  const targetFmt = ['xlsx', 'ods', 'pdf', 'csv'].includes(ext) ? ext : 'xlsx';
  const workDir = makeTempDir('corvy-lo-xls-');
  try {
    const fodsPath = path.join(workDir, 'sheet.fods');
    fs.writeFileSync(fodsPath, buildFods(spec), 'utf8');
    return await convert(fodsPath, targetFmt, { outPath, overwrite: true });
  } finally {
    rmSafe(workDir);
  }
}

// ============================================================================
// CREACIÓN DE PRESENTACIONES (PPTX / ODP / PDF) vía FODP -> LibreOffice Impress
//
// Importante: Impress solo respeta estilos AUTOMÁTICOS para fondo, formas y texto. Los estilos comunes
// (<office:styles>) se pierden al exportar a PPTX (fondo blanco, Times negro): por eso todo va en automatic-styles.
//
// Layouts: cover, section, bullets (por defecto), columns, table, quote, stat, timeline, comparison, image.
// Campos extra por lámina: image { path, fit: contain|cover, position: left|right|full, caption }, shapes [{ type, x, y, w, h, color }].
// Medidas en cm sobre una lámina 16:9 de 25.4 x 14.2875 cm.
// ============================================================================

const SLIDE_W = 25.4;
const SLIDE_H = 14.2875;
const MARGIN = 1.6; // > 5 % del ancho
const CONTENT_W = SLIDE_W - MARGIN * 2;

const DEFAULT_THEME = {
  bg: '#0f172a',
  surface: '#1e293b',
  accent: '#38bdf8',
  text: '#f8fafc',
  muted: '#94a3b8',
  font: 'Segoe UI'
};

// Escala tipográfica (rúbrica de la skill "presentaciones": cuerpo >= 18 pt, títulos ~2x el cuerpo).
const TYPE = { cover: 44, title: 32, titleLong: 20, sub: 20, colTitle: 20, body: 18, bodySm: 16, bodyXs: 14, meta: 12, th: 16, td: 14, quote: 30, stat: 60, statLabel: 18, section: 40 };
const TITLE_SIZES = [TYPE.title, 28, 24];

function hexToRgb(hex) {
  const m = String(hex || '').trim().replace('#', '');
  const h = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
/** Contraste WCAG entre dos colores hex (1 a 21). */
function contrastRatio(a, b) {
  const lum = (rgb) => {
    const [r, g, bl] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return 21;
  const [l1, l2] = [lum(ra), lum(rb)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const wordsOf = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
function slideWordCount(s) {
  let n = wordsOf(s.title) + wordsOf(s.subtitle);
  for (const p of s.paragraphs || []) n += wordsOf(p);
  for (const b of s.bullets || []) n += wordsOf(b);
  for (const c of s.columns || []) { n += wordsOf(c.title); for (const b of c.bullets || []) n += wordsOf(b); }
  for (const side of ['left', 'right']) if (s[side]) { n += wordsOf(s[side].title); for (const b of s[side].bullets || []) n += wordsOf(b); }
  for (const it of s.items || []) n += wordsOf(it.title) + wordsOf(it.text) + wordsOf(it.label);
  for (const st of s.stats || []) n += wordsOf(st.value) + wordsOf(st.label);
  if (s.quote) n += wordsOf(s.quote);
  if (s.table) for (const r of [s.table.headers || [], ...(s.table.rows || [])]) for (const c of r || []) n += wordsOf(c);
  return n;
}

// Dirección sin ruta: https://www.acera.cl o (acera.cl).
const HOME_URL_RE = /(?:https?:\/\/|\bwww\.|\()[\w.-]+\.[a-z]{2,}\/?(?=[\s),;]|\.(?!\w)|$)/i;

/**
 * Revisión determinista (0 tokens) de un spec antes de construir: densidad, viñetas, contraste e imágenes.
 * Devuelve [{ slide, severity, kind, detail, fix }].
 */
function lintSpec(spec, { maxWords = 60, maxBullets = 6, maxBulletWords = 12 } = {}) {
  const theme = { ...DEFAULT_THEME, ...(spec?.theme || {}) };
  const issues = [];
  const cr = contrastRatio(theme.text, theme.bg);
  if (cr < 4.5) issues.push({ slide: 0, severity: 'high', kind: 'contrast', detail: `Contraste texto/fondo ${cr.toFixed(1)}:1 (mínimo 4.5:1).`, fix: 'Usa un texto más claro u oscuro que el fondo.' });
  const crm = contrastRatio(theme.muted, theme.bg);
  if (crm < 3) issues.push({ slide: 0, severity: 'medium', kind: 'contrast', detail: `Texto secundario con contraste ${crm.toFixed(1)}:1.`, fix: 'Aclara el color "muted".' });
  (spec?.slides || []).forEach((s, i) => {
    const n = i + 1;
    const w = slideWordCount(s);
    if (w > maxWords) issues.push({ slide: n, severity: w > maxWords * 2 ? 'high' : 'medium', kind: 'dense_slide', detail: `${w} palabras (máx. ${maxWords}).`, fix: 'Divide la lámina o lleva el detalle a las notas del orador.' });
    const bullets = s.bullets || [];
    if (bullets.length > maxBullets) issues.push({ slide: n, severity: 'medium', kind: 'too_many_bullets', detail: `${bullets.length} viñetas (máx. ${maxBullets}).`, fix: 'Agrupa o divide en dos láminas.' });
    const long = bullets.filter((b) => wordsOf(b) > maxBulletWords).length;
    if (long) issues.push({ slide: n, severity: 'low', kind: 'long_bullet', detail: `${long} viñeta(s) de más de ${maxBulletWords} palabras.`, fix: 'Acorta a una idea por viñeta.' });
    if (s.image?.path && !fs.existsSync(s.image.path)) issues.push({ slide: n, severity: 'high', kind: 'missing_image', detail: `No existe la imagen ${s.image.path}.`, fix: 'Corrige la ruta o quita la imagen.' });
    if (s.table && (s.table.rows || []).length > 8) issues.push({ slide: n, severity: 'medium', kind: 'long_table', detail: `Tabla de ${(s.table.rows || []).length} filas.`, fix: 'Muestra solo lo clave o usa un gráfico.' });
    buildSlideXml(s, i, spec.slides.length, theme, issues);
    if (/fuente|referencia|bibliograf/i.test(s.title || '')) {
      const home = [...(s.bullets || []), ...(s.paragraphs || [])].filter((b) => HOME_URL_RE.test(b)).length;
      if (home) issues.push({ slide: n, severity: 'high', kind: 'vague_source', detail: `${home} fuente(s) apuntan a la portada del sitio y no a la página del dato.`, fix: 'Pon la dirección exacta que abriste o encontraste al buscar. Si no la encuentras, deja la portada; nunca armes una dirección de memoria.' });
    }
  });
  return issues;
}

// --- Imágenes embebidas (Flat ODF exige base64 dentro del documento) --------------------------------------
function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}
function imageFrame(img, box, extraStyle = 'gr_img') {
  const p = typeof img === 'string' ? img : img?.path;
  if (!p || !fs.existsSync(p)) return '';
  const buf = fs.readFileSync(p);
  if (buf.length > 12 * 1024 * 1024) return '';
  const size = imageSize(buf);
  let { x, y, w, h } = box;
  if (size && size.w > 0 && size.h > 0 && (img.fit || 'contain') === 'contain') {
    const ar = size.w / size.h;
    if (w / h > ar) { const nw = h * ar; x += (w - nw) / 2; w = nw; } else { const nh = w / ar; y += (h - nh) / 2; h = nh; }
  }
  return `<draw:frame draw:style-name="${extraStyle}" svg:width="${w.toFixed(2)}cm" svg:height="${h.toFixed(2)}cm" svg:x="${x.toFixed(2)}cm" svg:y="${y.toFixed(2)}cm"><draw:image><office:binary-data>${buf.toString('base64')}</office:binary-data></draw:image></draw:frame>`;
}

const textFrame = (x, y, w, h, paras) => `<draw:frame draw:style-name="gr_text" svg:width="${w.toFixed(2)}cm" svg:height="${h.toFixed(2)}cm" svg:x="${x.toFixed(2)}cm" svg:y="${y.toFixed(2)}cm"><draw:text-box>${paras}</draw:text-box></draw:frame>`;
const para = (pStyle, tStyle, text) => `<text:p text:style-name="${pStyle}"><text:span text:style-name="${tStyle}">${escXml(text)}</text:span></text:p>`;
const rect = (style, x, y, w, h) => `<draw:rect draw:style-name="${style}" svg:width="${w.toFixed(2)}cm" svg:height="${h.toFixed(2)}cm" svg:x="${x.toFixed(2)}cm" svg:y="${y.toFixed(2)}cm"/>`;

function bulletParas(s, small, style = '') {
  const t = style || (small ? 'T_body_sm' : 'T_body');
  const ps = [];
  for (const p of s.paragraphs || []) ps.push(para('P_body', t, p));
  for (const b of s.bullets || []) ps.push(para('P_body', t, `•  ${b}`));
  return ps.join('');
}

function inferLayout(slide, idx) {
  if (slide.layout) return slide.layout;
  if (idx === 0 && !slide.bullets?.length && !slide.columns?.length && !slide.table && !slide.image) return 'cover';
  if (slide.image) return 'image';
  if (slide.stats?.length) return 'stat';
  if (slide.quote) return 'quote';
  if (slide.items?.length) return 'timeline';
  if (slide.left && slide.right) return 'comparison';
  if (slide.columns?.length) return 'columns';
  if (slide.table) return 'table';
  return 'bullets';
}

const BODY_STYLE = { [TYPE.body]: 'T_body', [TYPE.bodySm]: 'T_body_sm', [TYPE.bodyXs]: 'T_body_xs' };
const STAT_SIZES = [TYPE.stat, 40, 32, 26, 22];
const MAX_ITEMS = { stats: 4, columns: 3, items: 5 };

/** issues (opcional) recibe lo que no cabe o quedaría fuera de la lámina. */
function buildSlideXml(slide, idx, total, theme, issues = []) {
  const pageName = `slide_${idx + 1}`;
  const layout = inferLayout(slide, idx);
  const frames = [];
  const small = slideWordCount(slide) > 45 || (slide.bullets || []).length > 5;
  const warn = (kind, detail, fix) => issues.push({ slide: idx + 1, severity: 'high', kind, detail, fix });
  for (const [key, layoutName] of [['stats', 'stat'], ['columns', 'columns'], ['items', 'timeline']]) {
    const extra = layout === layoutName ? (slide[key] || []).length - MAX_ITEMS[key] : 0;
    if (extra > 0) warn('dropped', `${extra} elemento(s) de "${key}" no se muestran (máx. ${MAX_ITEMS[key]}).`, 'Pásalos a otra lámina.');
  }
  // Las columnas de una lámina comparten el tamaño más chico que necesite alguna.
  const sharedStyle = (cols, w, h) => {
    const styles = cols.map((c) => bodyStyle(c.bullets || [], w, h, { heading: c.title }));
    return ['T_body_xs', 'T_body_sm', 'T_body'].find((s) => styles.includes(s));
  };
  // Estilo de cuerpo más grande con el que título y viñetas caben en la caja.
  const bodyStyle = (texts, w, h, { heading = '', onlySmall = small } = {}) => {
    const sizes = [TYPE.body, TYPE.bodySm, TYPE.bodyXs].slice(onlySmall ? 1 : 0);
    const paras = (pt) => [...(heading ? [{ text: heading, pt: TYPE.colTitle, em: EM.text, after: 0.3 }] : []), ...texts.map((t) => ({ text: `•  ${t}`, pt, spacing: 1.25, after: 0.3 }))];
    const pt = fitBlock(paras, sizes, w, h);
    if (!pt) warn('text_overflow', `El texto${heading ? ` de "${heading}"` : ''} no cabe en su caja.`, 'Recorta texto o divide la lámina.');
    return BODY_STYLE[pt || TYPE.bodyXs];
  };

  // Barra de acento superior (en portada y sección va a la izquierda, más gruesa).
  if (layout === 'cover' || layout === 'section') frames.push(rect('gr_accent', 0, 0, 0.5, SLIDE_H));
  else frames.push(rect('gr_accent', 0, 0, SLIDE_W, 0.18));

  if (layout === 'cover') {
    frames.push(textFrame(MARGIN, 3.6, CONTENT_W, 4.4, para('P_cover_title', 'T_cover_title', slide.title || '')));
    if (slide.subtitle) frames.push(textFrame(MARGIN, 8.1, CONTENT_W - 2, 2.4, para('P_sub', 'T_sub', slide.subtitle)));
    if (slide.footer) frames.push(textFrame(MARGIN, 12.2, CONTENT_W, 1.0, para('P_meta', 'T_meta', slide.footer)));
  } else if (layout === 'section') {
    if (slide.kicker || slide.number) frames.push(textFrame(MARGIN, 4.2, CONTENT_W, 1.2, para('P_meta', 'T_kicker', slide.kicker || `${String(slide.number).padStart(2, '0')}`)));
    frames.push(textFrame(MARGIN, 5.4, CONTENT_W, 3.2, para('P_cover_title', 'T_section', slide.title || '')));
    if (slide.subtitle) frames.push(textFrame(MARGIN, 8.7, CONTENT_W - 2, 2.0, para('P_sub', 'T_sub', slide.subtitle)));
  } else {
    // Un título largo se achica hasta caber en una línea; si ni así, va en dos líneas más chicas.
    const title = String(slide.title || '');
    const titlePt = fitOneLine([title], TITLE_SIZES, CONTENT_W);
    if (!titlePt && lineCount(title, TYPE.titleLong, CONTENT_W) > 2) warn('text_overflow', 'El título ocupa más de dos líneas.', 'Acorta el título.');
    frames.push(textFrame(MARGIN, 0.8, CONTENT_W, 1.9, para('P_title', titlePt === TYPE.title ? 'T_title' : `T_title_${titlePt || TYPE.titleLong}`, title)));
    let y = 2.9;
    if (slide.subtitle) {
      const subY = titlePt ? 2.6 : 2.9;
      frames.push(textFrame(MARGIN, subY, CONTENT_W, 1.1, para('P_sub', 'T_sub', slide.subtitle)));
      y = subY + 1.3;
    }
    const bottom = 12.9;
    const h = bottom - y;

    if (layout === 'columns') {
      const cols = (slide.columns || []).slice(0, MAX_ITEMS.columns);
      const gap = 0.7;
      const colW = (CONTENT_W - gap * (cols.length - 1)) / Math.max(1, cols.length);
      const style = sharedStyle(cols, colW - 0.8, h - 0.8);
      cols.forEach((col, ci) => {
        const x = MARGIN + ci * (colW + gap);
        frames.push(rect('gr_card', x, y, colW, h));
        const ps = [];
        if (col.title) ps.push(para('P_col_title', 'T_col_title', col.title));
        for (const b of col.bullets || []) ps.push(para('P_body', style, `•  ${b}`));
        frames.push(textFrame(x + 0.4, y + 0.4, colW - 0.8, h - 0.8, ps.join('')));
      });
    } else if (layout === 'comparison') {
      const gap = 0.9;
      const colW = (CONTENT_W - gap) / 2;
      const style = sharedStyle([slide.left || {}, slide.right || {}], colW - 0.8, h - 0.8);
      ['left', 'right'].forEach((side, ci) => {
        const col = slide[side] || {};
        const x = MARGIN + ci * (colW + gap);
        frames.push(rect(ci === 0 ? 'gr_card' : 'gr_card_accent', x, y, colW, h));
        const ps = [];
        if (col.title) ps.push(para('P_col_title', ci === 0 ? 'T_col_title_muted' : 'T_col_title', col.title));
        for (const b of col.bullets || []) ps.push(para('P_body', style, `•  ${b}`));
        frames.push(textFrame(x + 0.4, y + 0.4, colW - 0.8, h - 0.8, ps.join('')));
      });
    } else if (layout === 'table' && slide.table) {
      const { headers = [], rows = [] } = slide.table;
      const allRows = headers.length ? [headers, ...rows] : rows;
      const colCount = Math.max(1, ...allRows.map((r) => (r || []).length));
      const colsXml = Array.from({ length: colCount }, () => `<table:table-column table:style-name="tcol_${colCount}"/>`).join('');
      const rowsXml = allRows.map((r, ri) => {
        const isHead = headers.length > 0 && ri === 0;
        const cells = Array.from({ length: colCount }, (_, ci) => {
          const val = (r && r[ci] !== undefined) ? r[ci] : '';
          return `<table:table-cell table:style-name="${isHead ? 'tcell_head' : 'tcell_body'}"><text:p text:style-name="${isHead ? 'P_th' : 'P_td'}"><text:span text:style-name="${isHead ? 'T_th' : 'T_td'}">${escXml(val)}</text:span></text:p></table:table-cell>`;
        }).join('');
        return `<table:table-row>${cells}</table:table-row>`;
      }).join('');
      frames.push(`<draw:frame svg:width="${CONTENT_W.toFixed(2)}cm" svg:height="${(h - 0.3).toFixed(2)}cm" svg:x="${MARGIN}cm" svg:y="${y.toFixed(2)}cm"><table:table>${colsXml}${rowsXml}</table:table></draw:frame>`);
    } else if (layout === 'quote') {
      frames.push(textFrame(MARGIN - 0.2, y - 1.2, 2.4, 2.6, para('P_meta', 'T_quote_mark', '“')));
      frames.push(textFrame(MARGIN + 2.0, y + 0.8, CONTENT_W - 3.6, h - 2.8, para('P_quote', 'T_quote', slide.quote || '')));
      if (slide.author) frames.push(textFrame(MARGIN + 2.0, bottom - 1.8, CONTENT_W - 3.2, 1.2, para('P_meta', 'T_sub', `— ${slide.author}`)));
    } else if (layout === 'stat') {
      const stats = (slide.stats || []).slice(0, MAX_ITEMS.stats);
      // Hasta tres en fila; cuatro van en cuadrícula de 2x2, porque en fila quedan muy angostas.
      const grid = stats.length === 4;
      const perRow = grid ? 2 : Math.max(1, stats.length);
      const gap = 0.8;
      const colW = (CONTENT_W - gap * (perRow - 1)) / perRow;
      const cardH = grid ? (h - 0.6) / 2 : h - 1.4;
      const top = grid ? y : y + 0.6;
      const [valueY, valueH, labelY] = grid ? [0.3, 2.3, 2.6] : [0.6, 3.2, 4.0];
      // Todas las cifras de la lámina van al mismo tamaño: el mayor con el que ninguna se corta en dos líneas.
      const values = stats.map((st) => String(st.value ?? ''));
      const statPt = fitOneLine(values, grid ? STAT_SIZES.slice(1) : STAT_SIZES, colW - 0.8, EM.number);
      if (!statPt) warn('text_overflow', 'Una cifra destacada no cabe en una línea.', 'Deja solo el número y pasa el resto a la etiqueta.');
      stats.forEach((st, ci) => {
        const x = MARGIN + (ci % perRow) * (colW + gap);
        const cardY = top + Math.floor(ci / perRow) * (cardH + 0.6);
        const labelH = cardH - labelY - 0.2;
        if (blockHeight([{ text: st.label || '', pt: TYPE.statLabel }], colW - 0.8) > labelH) warn('text_overflow', `La etiqueta de "${values[ci]}" no cabe.`, 'Acórtala.');
        frames.push(rect('gr_card', x, cardY, colW, cardH));
        frames.push(textFrame(x + 0.4, cardY + valueY, colW - 0.8, valueH, para('P_center', `T_stat_${statPt || STAT_SIZES[STAT_SIZES.length - 1]}`, values[ci])));
        frames.push(textFrame(x + 0.4, cardY + labelY, colW - 0.8, labelH, para('P_center', 'T_stat_label', st.label || '')));
      });
      if (slide.bullets?.length && stats.length < 3) frames.push(textFrame(MARGIN, bottom - 1.6, CONTENT_W, 1.4, bulletParas({ bullets: slide.bullets.slice(0, 1) }, true)));
    } else if (layout === 'timeline') {
      const items = (slide.items || []).slice(0, MAX_ITEMS.items);
      const lineY = y + 2.0;
      frames.push(rect('gr_accent', MARGIN, lineY, CONTENT_W, 0.08));
      const colW = CONTENT_W / Math.max(1, items.length);
      items.forEach((it, ci) => {
        const x = MARGIN + ci * colW;
        frames.push(`<draw:ellipse draw:style-name="gr_accent" svg:width="0.6cm" svg:height="0.6cm" svg:x="${(x + 0.1).toFixed(2)}cm" svg:y="${(lineY - 0.26).toFixed(2)}cm"/>`);
        if (it.label) frames.push(textFrame(x, y, colW - 0.3, 1.4, para('P_meta', 'T_kicker', it.label)));
        const ps = [];
        if (it.title) ps.push(para('P_col_title', 'T_col_title', it.title));
        if (it.text) ps.push(para('P_body', 'T_body_sm', it.text));
        frames.push(textFrame(x, lineY + 0.7, colW - 0.4, bottom - lineY - 0.7, ps.join('')));
      });
    } else if (layout === 'image' && slide.image) {
      const pos = slide.image.position || 'right';
      if (pos === 'full') {
        frames.push(imageFrame(slide.image, { x: MARGIN, y, w: CONTENT_W, h: h - (slide.image.caption ? 1.2 : 0) }));
        if (slide.image.caption) frames.push(textFrame(MARGIN, bottom - 1.1, CONTENT_W, 1.0, para('P_center', 'T_meta', slide.image.caption)));
      } else {
        const imgW = CONTENT_W * 0.48;
        const textW = CONTENT_W - imgW - 0.8;
        const imgX = pos === 'left' ? MARGIN : MARGIN + textW + 0.8;
        const textX = pos === 'left' ? MARGIN + imgW + 0.8 : MARGIN;
        frames.push(imageFrame(slide.image, { x: imgX, y, w: imgW, h }));
        frames.push(textFrame(textX, y, textW, h, bulletParas(slide, true, bodyStyle([...(slide.paragraphs || []), ...(slide.bullets || [])], textW, h, { onlySmall: true }))));
      }
    } else if (slide.bullets?.length || slide.paragraphs?.length) {
      frames.push(textFrame(MARGIN, y, CONTENT_W, h, bulletParas(slide, small, bodyStyle([...(slide.paragraphs || []), ...(slide.bullets || [])], CONTENT_W, h))));
    }

    if (slide.source) {
      const credit = `Fuente: ${slide.source}`;
      if (lineCount(credit, TYPE.meta, CONTENT_W - 3.2) > 1) warn('text_overflow', 'La fuente al pie no cabe en una línea.', 'Deja institución y año; el enlace va en la lámina de fuentes.');
      frames.push(textFrame(MARGIN, 13.25, CONTENT_W - 3.2, 0.7, para('P_meta', 'T_meta', credit)));
    }
    frames.push(textFrame(SLIDE_W - MARGIN - 3, 13.25, 3.0, 0.7, para('P_num', 'T_meta', `${idx + 1} / ${total}`)));
  }

  for (const sh of (slide.shapes || []).slice(0, 8)) {
    const style = sh.color === 'surface' ? 'gr_card' : 'gr_accent';
    const geo = `svg:width="${Number(sh.w || 1).toFixed(2)}cm" svg:height="${Number(sh.h || 1).toFixed(2)}cm" svg:x="${Number(sh.x || 0).toFixed(2)}cm" svg:y="${Number(sh.y || 0).toFixed(2)}cm"`;
    frames.push(sh.type === 'ellipse' ? `<draw:ellipse draw:style-name="${style}" ${geo}/>` : `<draw:rect draw:style-name="${style}" ${geo}/>`);
  }

  const notesXml = slide.notes
    ? `<presentation:notes><draw:frame presentation:class="notes" svg:width="17cm" svg:height="12cm" svg:x="2cm" svg:y="14cm"><draw:text-box>${String(slide.notes).split(/\n+/).map((l) => `<text:p>${escXml(l)}</text:p>`).join('')}</draw:text-box></draw:frame></presentation:notes>`
    : '';

  return `<draw:page draw:name="${pageName}" draw:style-name="dp_bg" draw:master-page-name="Default">
    ${frames.filter(Boolean).join('\n    ')}
    ${notesXml}
  </draw:page>`;
}

/** Todos los estilos de las láminas (van en office:automatic-styles). */
function buildDeckStyles(theme, tableColCounts = []) {
  const f = escXml(theme.font);
  const tp = (name, size, color, extra = '') => `<style:style style:name="${name}" style:family="text"><style:text-properties fo:font-family="${f}" style:font-family-asian="${f}" style:font-family-complex="${f}" fo:font-size="${size}pt" fo:color="${escXml(color)}"${extra}/></style:style>`;
  const tcol = [...new Set(tableColCounts)].map((n) => `<style:style style:name="tcol_${n}" style:family="table-column"><style:table-column-properties style:column-width="${(CONTENT_W / n).toFixed(2)}cm"/></style:style>`).join('\n    ');
  return `<style:style style:name="dp_bg" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="${escXml(theme.bg)}" draw:background-size="full"/></style:style>
    <style:style style:name="gr_accent" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="${escXml(theme.accent)}"/></style:style>
    <style:style style:name="gr_card" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="${escXml(theme.surface)}"/></style:style>
    <style:style style:name="gr_card_accent" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="solid" svg:stroke-color="${escXml(theme.accent)}" svg:stroke-width="0.05cm" draw:fill="solid" draw:fill-color="${escXml(theme.surface)}"/></style:style>
    <style:style style:name="gr_text" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="top" draw:auto-grow-height="false" fo:padding-top="0.1cm" fo:padding-bottom="0.1cm" fo:padding-left="0.15cm" fo:padding-right="0.15cm"/></style:style>
    <style:style style:name="gr_img" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="none"/></style:style>
    <style:style style:name="tcell_head" style:family="table-cell"><style:graphic-properties draw:fill="solid" draw:fill-color="${escXml(theme.accent)}"/><style:table-cell-properties fo:background-color="${escXml(theme.accent)}" fo:padding="0.18cm" fo:border="0.5pt solid ${escXml(theme.surface)}"/></style:style>
    <style:style style:name="tcell_body" style:family="table-cell"><style:graphic-properties draw:fill="solid" draw:fill-color="${escXml(theme.surface)}"/><style:table-cell-properties fo:background-color="${escXml(theme.surface)}" fo:padding="0.16cm" fo:border="0.5pt solid ${escXml(theme.bg)}"/></style:style>
    ${tcol}
    <style:style style:name="P_cover_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.3cm" fo:line-height="105%"/></style:style>
    <style:style style:name="P_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm" fo:line-height="105%"/></style:style>
    <style:style style:name="P_sub" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
    <style:style style:name="P_col_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.3cm"/></style:style>
    <style:style style:name="P_body" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.3cm" fo:line-height="125%"/></style:style>
    <style:style style:name="P_quote" style:family="paragraph"><style:paragraph-properties fo:line-height="125%"/></style:style>
    <style:style style:name="P_center" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>
    <style:style style:name="P_meta" style:family="paragraph"/>
    <style:style style:name="P_num" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
    <style:style style:name="P_th" style:family="paragraph"/>
    <style:style style:name="P_td" style:family="paragraph"/>
    ${tp('T_cover_title', TYPE.cover, theme.text, ' fo:font-weight="bold"')}
    ${tp('T_section', TYPE.section, theme.text, ' fo:font-weight="bold"')}
    ${tp('T_title', TYPE.title, theme.text, ' fo:font-weight="bold"')}
    ${tp('T_sub', TYPE.sub, theme.muted)}
    ${tp('T_kicker', TYPE.meta + 2, theme.accent, ' fo:font-weight="bold" fo:letter-spacing="0.05cm"')}
    ${tp('T_col_title', TYPE.colTitle, theme.accent, ' fo:font-weight="bold"')}
    ${tp('T_col_title_muted', TYPE.colTitle, theme.muted, ' fo:font-weight="bold"')}
    ${tp('T_body', TYPE.body, theme.text)}
    ${tp('T_body_sm', TYPE.bodySm, theme.text)}
    ${tp('T_meta', TYPE.meta, theme.muted)}
    ${tp('T_th', TYPE.th, theme.bg, ' fo:font-weight="bold"')}
    ${tp('T_td', TYPE.td, theme.text)}
    ${tp('T_quote', TYPE.quote, theme.text, ' fo:font-style="italic"')}
    ${tp('T_quote_mark', 96, theme.accent, ' fo:font-weight="bold"')}
    ${STAT_SIZES.map((pt) => tp(`T_stat_${pt}`, pt, theme.accent, ' fo:font-weight="bold"')).join('\n    ')}
    ${[...TITLE_SIZES.slice(1), TYPE.titleLong].map((pt) => tp(`T_title_${pt}`, pt, theme.text, ' fo:font-weight="bold"')).join('\n    ')}
    ${tp('T_body_xs', TYPE.bodyXs, theme.text)}
    ${tp('T_stat_label', TYPE.statLabel, theme.text)}`;
}

function buildFodp(spec) {
  const theme = { ...DEFAULT_THEME, ...(spec.theme || {}) };

  const slides = [];
  if (spec.title && !(spec.slides?.[0]?.layout === 'cover')) {
    slides.push({
      layout: 'cover',
      title: spec.title,
      subtitle: spec.subtitle || '',
      footer: [spec.author, spec.date].filter(Boolean).join(' · ')
    });
  }
  for (const s of spec.slides || []) slides.push(s);
  if (!slides.length) slides.push({ layout: 'cover', title: 'Presentación', subtitle: '' });

  const tableColCounts = slides.filter((s) => s.table).map((s) => Math.max(1, (s.table.headers || []).length, ...(s.table.rows || []).map((r) => (r || []).length)));
  const pagesXml = slides.map((s, i) => buildSlideXml(s, i, slides.length, theme)).join('\n      ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"
  office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation">
  <office:styles>
    <!-- Padre común: sin él, la exportación a PPTX omite los rellenos y PowerPoint pinta el color del tema (verde). -->
    <style:style style:name="standard" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="none"/></style:style>
  </office:styles>
  <office:automatic-styles>
    <style:page-layout style:name="PM1">
      <style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="${SLIDE_W}cm" fo:page-height="${SLIDE_H}cm" style:print-orientation="landscape"/>
    </style:page-layout>
    ${buildDeckStyles(theme, tableColCounts)}
  </office:automatic-styles>
  <office:master-styles>
    <style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="dp_bg"/>
  </office:master-styles>
  <office:body>
    <office:presentation>
      ${pagesXml}
    </office:presentation>
  </office:body>
</office:document>`;
}

async function createPptx(spec, outPath) {
  const ext = path.extname(outPath).toLowerCase().replace(/^\./, '') || 'pptx';
  const targetFmt = ['pptx', 'odp', 'pdf'].includes(ext) ? ext : 'pptx';
  const workDir = makeTempDir('corvy-lo-ppt-');
  try {
    const fodpPath = path.join(workDir, 'deck.fodp');
    fs.writeFileSync(fodpPath, buildFodp(await resolveInObject(spec)), 'utf8');
    return await convert(fodpPath, targetFmt, { outPath, overwrite: true });
  } finally {
    rmSafe(workDir);
  }
}

// ============================================================================
// INSPECCIÓN Y EDICIÓN DE ARCHIVOS EXISTENTES vía Flat ODF (FODT / FODP / FODS)
// ============================================================================

function flatFormatFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (['.pptx', '.ppt', '.odp', '.fodp'].includes(ext)) return { flat: 'fodp', kind: 'presentation', back: ext === '.ppt' ? 'pptx' : ext.replace(/^\./, '') };
  if (['.xlsx', '.xls', '.ods', '.fods', '.csv'].includes(ext)) return { flat: 'fods', kind: 'spreadsheet', back: ext === '.xls' ? 'xlsx' : ext.replace(/^\./, '') };
  return { flat: 'fodt', kind: 'document', back: ext === '.doc' ? 'docx' : ext.replace(/^\./, '') };
}

function extractFonts(xml) {
  const set = new Set();
  const re = /(?:fo:font-family|style:font-name)="([^"]+)"/g;
  let m;
  while ((m = re.exec(xml))) {
    const clean = m[1].replace(/^['"]|['"]$/g, '').trim();
    if (clean) set.add(clean);
  }
  return [...set];
}

function stripTags(xml) {
  return unescXml(String(xml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

async function inspect(filePath) {
  const absIn = path.resolve(filePath);
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const { flat, kind } = flatFormatFor(absIn);
  const workDir = makeTempDir('corvy-lo-insp-');
  try {
    const flatPath = await convert(absIn, flat, { outPath: path.join(workDir, `doc.${flat}`), overwrite: true });
    const xml = fs.readFileSync(flatPath, 'utf8');
    const fonts = extractFonts(xml);

    if (kind === 'presentation') {
      const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
      const slides = pages.map((pg, idx) => {
        const body = pg.replace(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/g, '');
        const ps = (body.match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean);
        const notesM = pg.match(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/);
        const notes = notesM ? (notesM[0].match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean).join('\n') : '';
        return { index: idx + 1, title: ps[0] || `(Diapositiva ${idx + 1})`, lines: ps.slice(0, 6), texts: ps, notes, images: (body.match(/<draw:image\b/g) || []).length };
      });
      return { file: absIn, kind, slideCount: slides.length, fonts, slides };
    }

    if (kind === 'spreadsheet') {
      const tables = xml.match(/<table:table\b[\s\S]*?<\/table:table>/g) || [];
      const sheets = tables.map((tb, idx) => {
        const nameM = /table:name="([^"]+)"/.exec(tb);
        const rows = (tb.match(/<table:table-row\b/g) || []).length;
        return { index: idx + 1, name: nameM ? unescXml(nameM[1]) : `Hoja${idx + 1}`, rows };
      });
      return { file: absIn, kind, sheetCount: sheets.length, fonts, sheets };
    }

    const headings = (xml.match(/<text:h\b[^>]*>[\s\S]*?<\/text:h>/g) || []).map(stripTags).filter(Boolean).slice(0, 40);
    const paragraphs = (xml.match(/<text:p\b[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean);
    return {
      file: absIn,
      kind,
      paragraphCount: paragraphs.length,
      headings,
      fonts,
      preview: paragraphs.slice(0, 12)
    };
  } finally {
    rmSafe(workDir);
  }
}

async function replaceText(filePath, replacements, { outPath = null } = {}) {
  const absIn = path.resolve(filePath);
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const pairs = Array.isArray(replacements)
    ? replacements.map((r) => [String(r.from || ''), String(r.to ?? '')]).filter(([a]) => a)
    : Object.entries(replacements || {}).map(([a, b]) => [String(a), String(b ?? '')]).filter(([a]) => a);
  if (!pairs.length) throw new Error('No se indicaron reemplazos.');

  const { flat, back } = flatFormatFor(absIn);
  const dest = outPath ? path.resolve(outPath) : defaultEditedPath(absIn, back);
  const workDir = makeTempDir('corvy-lo-rep-');
  try {
    const flatPath = await convert(absIn, flat, { outPath: path.join(workDir, `doc.${flat}`), overwrite: true });
    let xml = fs.readFileSync(flatPath, 'utf8');
    let count = 0;
    for (const [from, to] of pairs) {
      const escFrom = escXml(from);
      const escTo = escXml(to);
      // Reemplaza solo fuera de etiquetas XML (nodos de texto)
      xml = xml.replace(/>([^<]+)</g, (full, txt) => {
        if (!txt.includes(escFrom)) return full;
        const parts = txt.split(escFrom);
        count += parts.length - 1;
        return '>' + parts.join(escTo) + '<';
      });
    }
    fs.writeFileSync(flatPath, xml, 'utf8');
    const out = await convert(flatPath, back, { outPath: dest, overwrite: true });
    return { outPath: out, replacements: count };
  } finally {
    rmSafe(workDir);
  }
}

async function fixFonts(filePath, { font = 'Segoe UI', from = [], outPath = null } = {}) {
  const absIn = path.resolve(filePath);
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const { flat, back } = flatFormatFor(absIn);
  const dest = outPath ? path.resolve(outPath) : defaultEditedPath(absIn, back);
  const fromSet = new Set((from || []).map((f) => String(f).trim().toLowerCase()).filter(Boolean));
  const workDir = makeTempDir('corvy-lo-font-');
  try {
    const flatPath = await convert(absIn, flat, { outPath: path.join(workDir, `doc.${flat}`), overwrite: true });
    let xml = fs.readFileSync(flatPath, 'utf8');
    let changed = 0;
    const shouldReplace = (name) => {
      const clean = name.replace(/^['"]|['"]$/g, '').trim().toLowerCase();
      if (!clean || /consolas|courier|mono/i.test(clean)) return false;
      if (fromSet.size) return fromSet.has(clean);
      return clean !== font.toLowerCase();
    };

    xml = xml.replace(/(fo:font-family|style:font-name|svg:font-family)="([^"]+)"/g, (full, attr, val) => {
      if (!shouldReplace(val)) return full;
      changed += 1;
      return `${attr}="${escXml(font)}"`;
    });
    fs.writeFileSync(flatPath, xml, 'utf8');
    const out = await convert(flatPath, back, { outPath: dest, overwrite: true });
    return { outPath: out, font, changed };
  } finally {
    rmSafe(workDir);
  }
}

async function appendSlides(filePath, spec, { outPath = null } = {}) {
  const absIn = path.resolve(filePath);
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const { flat, back, kind } = flatFormatFor(absIn);
  if (kind !== 'presentation') throw new Error('append-slides solo aplica a presentaciones (.pptx / .ppt / .odp).');
  const newSlides = Array.isArray(spec) ? spec : (spec?.slides || []);
  if (!newSlides.length) throw new Error('No hay diapositivas nuevas para agregar.');

  const dest = outPath ? path.resolve(outPath) : defaultEditedPath(absIn, back);
  const workDir = makeTempDir('corvy-lo-app-');
  try {
    const flatPath = await convert(absIn, flat, { outPath: path.join(workDir, `deck.${flat}`), overwrite: true });
    let xml = fs.readFileSync(flatPath, 'utf8');
    const existingCount = (xml.match(/<draw:page(?:\s|>)/g) || []).length;
    const total = existingCount + newSlides.length;

    const theme = { ...DEFAULT_THEME, ...(spec?.theme || {}) };

    // Estilos de Corvy como estilos AUTOMÁTICOS (los comunes se pierden al exportar a PPTX).
    const tableCols = newSlides.filter((sl) => sl.table).map((sl) => Math.max(1, (sl.table.headers || []).length, ...(sl.table.rows || []).map((r) => (r || []).length)));
    const extraStyles = buildDeckStyles(theme, tableCols);

    const masterM = /<style:master-page\b[^>]*style:name="([^"]+)"/.exec(xml);
    const masterName = masterM ? masterM[1] : 'Default';

    if (!xml.includes('style:name="T_title"')) {
      if (xml.includes('</office:automatic-styles>')) xml = xml.replace('</office:automatic-styles>', `${extraStyles}\n  </office:automatic-styles>`);
      else if (xml.includes('<office:automatic-styles/>')) xml = xml.replace('<office:automatic-styles/>', `<office:automatic-styles>${extraStyles}</office:automatic-styles>`);
    }

    const addedXml = newSlides.map((s, i) =>
      buildSlideXml(s, existingCount + i, total, theme).replace('draw:master-page-name="Default"', `draw:master-page-name="${escXml(masterName)}"`)
    ).join('\n');

    if (!xml.includes('</office:presentation>')) throw new Error('Estructura FODP inválida.');
    xml = xml.replace('</office:presentation>', `${addedXml}\n    </office:presentation>`);
    fs.writeFileSync(flatPath, xml, 'utf8');

    const out = await convert(flatPath, back, { outPath: dest, overwrite: true });
    return { outPath: out, previousSlides: existingCount, totalSlides: total };
  } finally {
    rmSafe(workDir);
  }
}

/**
 * Extrae texto plano de un archivo Office usando LibreOffice (fallback de doc.js cuando MarkItDown no está disponible).
 */
async function extractText(filePath) {
  const absIn = path.resolve(filePath);
  const { flat } = flatFormatFor(absIn);
  const workDir = makeTempDir('corvy-lo-txt-');
  try {
    const flatPath = await convert(absIn, flat, { outPath: path.join(workDir, `doc.${flat}`), overwrite: true });
    const xml = fs.readFileSync(flatPath, 'utf8');
    const blocks = [];
    if (flat === 'fodp') {
      const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
      pages.forEach((pg, i) => {
        const lines = (pg.match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean);
        if (lines.length) blocks.push(`## Diapositiva ${i + 1}\n${lines.join('\n')}`);
      });
    } else if (flat === 'fods') {
      const tables = xml.match(/<table:table\b[\s\S]*?<\/table:table>/g) || [];
      tables.forEach((tb, i) => {
        const nameM = /table:name="([^"]+)"/.exec(tb);
        const rows = (tb.match(/<table:table-row\b[\s\S]*?<\/table:table-row>/g) || []).map((row) => {
          const cells = (row.match(/<table:table-cell\b[\s\S]*?(?:<\/table:table-cell>|\/>)/g) || []).map(stripTags);
          return cells.join('\t').trim();
        }).filter(Boolean);
        blocks.push(`## ${nameM ? unescXml(nameM[1]) : `Hoja ${i + 1}`}\n${rows.join('\n')}`);
      });
    } else {
      const re = /<(text:h|text:p)\b[^>]*>([\s\S]*?)<\/\1>/g;
      let m;
      while ((m = re.exec(xml))) {
        const t = stripTags(m[2]);
        if (!t) continue;
        blocks.push(m[1] === 'text:h' ? `## ${t}` : t);
      }
    }
    return blocks.join('\n\n').trim();
  } finally {
    rmSafe(workDir);
  }
}

// ============================================================================
// CALIDAD VISUAL: verify (0 tokens), render por lámina, critique con visión y redesign ("mejórame este PPT").
// ============================================================================

const RENDER_DIR = path.join(paths.DATA_DIR, 'doccache', 'render');
const CYCLES_DIR = path.join(paths.DATA_DIR, 'design-cycles');
const QUALITY = {
  maxWords: Number(process.env.CORVY_SLIDE_MAX_WORDS || 60),
  maxBullets: 6,
  minBodyPt: 14,
  longBoxChars: 450
};

/** Tamaños de letra por lámina (desde los estilos automáticos del Flat ODF). */
function fontSizesByPage(xml) {
  const sizeOf = {};
  for (const m of xml.matchAll(/<style:style\b[^>]*style:name="([^"]+)"[^>]*>([\s\S]*?)<\/style:style>/g)) {
    const fsM = /fo:font-size="([\d.]+)pt"/.exec(m[2]);
    if (fsM) sizeOf[m[1]] = Number(fsM[1]);
  }
  const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
  return pages.map((pg) => {
    const body = pg.replace(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/g, '');
    const sizes = [];
    for (const sp of body.matchAll(/<text:(?:span|p)\b[^>]*text:style-name="([^"]+)"[^>]*>([\s\S]*?)<\/text:(?:span|p)>/g)) {
      const txt = stripTags(sp[2]);
      if (txt && sizeOf[sp[1]]) sizes.push({ pt: sizeOf[sp[1]], chars: txt.length });
    }
    const boxes = (body.match(/<draw:text-box\b[\s\S]*?<\/draw:text-box>/g) || []).map((b) => stripTags(b).length);
    return { sizes, boxes };
  });
}

// Verificación visual y de calidad para PPTX / DOCX (0 tokens; funciona con o sin LibreOffice).
async function verifyVisual(inputPath, { render: doRender = false } = {}) {
  const absIn = path.resolve(String(inputPath || ''));
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const ext = path.extname(absIn).toLowerCase();
  const issues = [];
  const MOJIBAKE_RE = /Ã[¡©­³º±¼\x80-\xBF]|Â[¿¡°º]|�/;

  let text = '';
  try { text = await extractText(absIn); } catch {}
  if (MOJIBAKE_RE.test(text)) {
    issues.push({ severity: 'high', kind: 'mojibake', detail: 'Se detectaron tildes o caracteres rotos (encoding UTF-8/mojibake).' });
  }
  for (const link of await brokenLinks(text)) issues.push({ severity: 'high', kind: 'broken_link', detail: `Este enlace no existe: ${link}`, fix: LINK_FIX });
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 5) {
    issues.push({ severity: 'high', kind: 'empty', detail: 'El documento casi no tiene texto extraíble.' });
  }

  let slideCount = 0;
  if (['.pptx', '.ppt', '.odp', '.fodp'].includes(ext)) {
    const workDir = makeTempDir('corvy-lo-ver-');
    try {
      const flatPath = await convert(absIn, 'fodp', { outPath: path.join(workDir, 'deck.fodp'), overwrite: true });
      const xml = fs.readFileSync(flatPath, 'utf8');
      const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
      const fonts = fontSizesByPage(xml);
      slideCount = pages.length;
      pages.forEach((pg, idx) => {
        const n = idx + 1;
        const body = pg.replace(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/g, '');
        const ps = (body.match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean);
        const sText = ps.join(' ');
        const w = sText.split(/\s+/).filter(Boolean).length;
        const hasImage = /<draw:image\b/.test(body);
        if (w === 0 && !hasImage) issues.push({ severity: 'medium', kind: 'empty_slide', slide: n, detail: `Diapositiva ${n} sin texto ni imágenes.` });
        if (w > QUALITY.maxWords) issues.push({ severity: w > QUALITY.maxWords * 2 ? 'high' : 'medium', kind: 'dense_slide', slide: n, detail: `Diapositiva ${n} muy cargada (${w} palabras; máx. ${QUALITY.maxWords}).`, fix: 'Divide la lámina o pasa el detalle a las notas.' });
        const bulletLines = ps.slice(1).length;
        if (bulletLines > QUALITY.maxBullets) issues.push({ severity: 'medium', kind: 'too_many_bullets', slide: n, detail: `Diapositiva ${n} con ${bulletLines} líneas de cuerpo (máx. ${QUALITY.maxBullets}).`, fix: 'Agrupa ideas o divide en dos láminas.' });
        const small = (fonts[idx]?.sizes || []).filter((x) => x.pt < QUALITY.minBodyPt && x.chars > 25);
        if (small.length) issues.push({ severity: 'medium', kind: 'tiny_text', slide: n, detail: `Diapositiva ${n} tiene texto de ${Math.min(...small.map((x) => x.pt))} pt (mín. ${QUALITY.minBodyPt}).`, fix: 'Sube el cuerpo a 18 pt o recorta texto.' });
        const longBox = (fonts[idx]?.boxes || []).find((c) => c > QUALITY.longBoxChars);
        if (longBox) issues.push({ severity: 'medium', kind: 'long_text_box', slide: n, detail: `Diapositiva ${n} tiene una caja con ${longBox} caracteres.`, fix: 'Convierte el párrafo en 3 a 5 viñetas cortas.' });
        if (MOJIBAKE_RE.test(sText)) issues.push({ severity: 'high', kind: 'mojibake', slide: n, detail: `Diapositiva ${n} tiene caracteres rotos.` });
      });
    } catch (e) {
      issues.push({ severity: 'low', kind: 'inspect_failed', detail: `No pude inspeccionar las láminas: ${e.message}` });
    } finally {
      rmSafe(workDir);
    }
  }

  // Si LibreOffice está disponible, genera PDF de vista previa para inspección visual directa.
  let pdfPath = '';
  const lo = await status().catch(() => ({ available: false }));
  if (lo.available && (ext === '.pptx' || ext === '.docx' || ext === '.ppt' || ext === '.doc')) {
    try { pdfPath = await previewPdf(absIn); } catch {}
  }
  let images = [];
  if (doRender && lo.available) {
    try { images = (await render(absIn)).images; } catch (e) { issues.push({ severity: 'low', kind: 'render_failed', detail: e.message }); }
  }

  return {
    ok: issues.filter((x) => x.severity === 'high').length === 0,
    file: absIn,
    ext,
    words,
    slideCount,
    libreOffice: Boolean(lo.available),
    pdfPath,
    images,
    issues
  };
}

/**
 * Renderiza un PNG por lámina: PPTX -> Flat ODP -> un FODP por lámina -> una sola llamada a LibreOffice que exporta todos.
 * (El filtro PNG de Impress solo exporta la primera página, por eso se divide.) DOCX/PDF: primera página.
 */
async function render(inputPath, { width = 1280, outDir = '' } = {}) {
  const absIn = path.resolve(String(inputPath || ''));
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const st = fs.statSync(absIn);
  const key = crypto.createHash('sha1').update(`${absIn}|${st.size}|${st.mtimeMs}|${width}`).digest('hex').slice(0, 16);
  const dest = outDir ? path.resolve(outDir) : path.join(RENDER_DIR, key);
  const height = Math.round(width * 9 / 16);
  const ext = path.extname(absIn).toLowerCase();
  const cached = fs.existsSync(dest) ? fs.readdirSync(dest).filter((f) => /^slide-\d+\.png$/.test(f)).sort() : [];
  if (!outDir && cached.length) return { file: absIn, dir: dest, images: cached.map((f) => path.join(dest, f)), cached: true };

  fs.mkdirSync(dest, { recursive: true });
  const workDir = makeTempDir('corvy-lo-render-');
  try {
    const isDeck = ['.pptx', '.ppt', '.odp', '.fodp'].includes(ext);
    const filter = isDeck
      ? `png:impress_png_Export:{"PixelWidth":{"type":"long","value":"${width}"},"PixelHeight":{"type":"long","value":"${height}"}}`
      : `png:writer_png_Export:{"PixelWidth":{"type":"long","value":"${Math.round(width * 0.75)}"},"PixelHeight":{"type":"long","value":"${width}"}}`;
    if (!isDeck) {
      await runSoffice(['--convert-to', filter, '--outdir', workDir, absIn], { timeout: 120000 });
      const out = fs.readdirSync(workDir).find((f) => f.endsWith('.png'));
      if (!out) throw new Error('LibreOffice no generó la imagen.');
      const target = path.join(dest, 'slide-01.png');
      fs.copyFileSync(path.join(workDir, out), target);
      return { file: absIn, dir: dest, images: [target], note: 'Documento: solo se renderiza la primera página.' };
    }
    const flatPath = await convert(absIn, 'fodp', { outPath: path.join(workDir, 'deck.fodp'), overwrite: true });
    const xml = fs.readFileSync(flatPath, 'utf8');
    const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
    if (!pages.length) throw new Error('La presentación no tiene láminas.');
    const start = xml.indexOf(pages[0]);
    const end = xml.lastIndexOf(pages[pages.length - 1]) + pages[pages.length - 1].length;
    const head = xml.slice(0, start);
    const tail = xml.slice(end);
    const files = pages.map((pg, i) => {
      const f = path.join(workDir, `slide-${String(i + 1).padStart(2, '0')}.fodp`);
      fs.writeFileSync(f, head + pg + tail, 'utf8');
      return f;
    });
    // Lotes de 20 archivos por llamada (límite de la línea de comandos de Windows).
    for (let i = 0; i < files.length; i += 20) {
      await runSoffice(['--convert-to', filter, '--outdir', dest, ...files.slice(i, i + 20)], { timeout: 60000 + 8000 * Math.min(20, files.length - i) });
    }
    const images = files.map((f) => path.join(dest, path.basename(f).replace(/\.fodp$/, '.png'))).filter((f) => fs.existsSync(f));
    if (!images.length) throw new Error('LibreOffice no generó las imágenes.');
    return { file: absIn, dir: dest, images, slideCount: pages.length };
  } finally {
    rmSafe(workDir);
  }
}

const CRITIQUE_RUBRIC = [
  'Eres director de arte de presentaciones. Evalúa cada imagen (una lámina cada una, en orden) con esta rúbrica:',
  'desborde (texto que se sale o se corta), contraste (texto poco legible), desbalance (espacio mal repartido, todo cargado a un lado),',
  'texto diminuto (cuerpo < 18 pt aparente), superposición (elementos encima de otros), lámina vacía o sin propósito, demasiado texto,',
  'jerarquía (no se distingue título de cuerpo), inconsistencia (márgenes o estilos distintos entre láminas).',
  'Responde SOLO JSON: [{"slide":n,"severity":"high|medium|low","kind":"overflow|contrast|imbalance|tiny_text|overlap|empty|dense|hierarchy|inconsistency","detail":"qué se ve mal","fix":"cambio concreto"}].',
  'Si una lámina está bien, no la incluyas. No inventes problemas. Máximo 3 problemas por lámina.'
].join('\n');

/**
 * Crítica visual: primero chequeos deterministas (0 tokens); a visión solo van las láminas con problemas o que cambiaron
 * desde la última crítica. Guarda cada ciclo en data/design-cycles/ como registro de calidad.
 */
async function critique(inputPath, { all = false, ask = null, maxSlides = 12 } = {}) {
  const absIn = path.resolve(String(inputPath || ''));
  const ver = await verifyVisual(absIn);
  const rendered = await render(absIn);
  const cacheFile = path.join(paths.DATA_DIR, 'doccache', 'critique-cache.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
  const flagged = new Set(ver.issues.filter((i) => i.slide).map((i) => i.slide));
  const picks = [];
  rendered.images.forEach((img, i) => {
    const h = crypto.createHash('sha1').update(fs.readFileSync(img)).digest('hex');
    const changed = !cache[h];
    if (all || flagged.has(i + 1) || changed) picks.push({ slide: i + 1, img, hash: h });
  });
  const chosen = picks.slice(0, maxSlides);
  let visual = [];
  let via = 'sin visión';
  if (chosen.length) {
    const askFn = ask || (async (prompt, files) => {
      const gemini = require('../ai/gemini');
      const r = await gemini.ask(prompt, { files, model: gemini.MODELS?.fast });
      return r?.text || '';
    });
    try {
      const prompt = `${CRITIQUE_RUBRIC}\nLas imágenes corresponden a las láminas: ${chosen.map((c) => c.slide).join(', ')}.`;
      const txt = await askFn(prompt, chosen.map((c) => c.img));
      const m = String(txt || '').match(/\[[\s\S]*\]/);
      const arr = m ? JSON.parse(m[0]) : [];
      const slideMap = chosen.map((c) => c.slide);
      visual = (Array.isArray(arr) ? arr : []).filter((x) => x && x.detail).map((x) => {
        let sn = Number(x.slide);
        // Si el modelo numeró las imágenes 1..k en vez de usar el número de lámina, se traduce.
        if (!slideMap.includes(sn) && sn >= 1 && sn <= slideMap.length) sn = slideMap[sn - 1];
        return { slide: sn, severity: ['high', 'medium', 'low'].includes(x.severity) ? x.severity : 'medium', kind: String(x.kind || 'visual'), detail: String(x.detail).slice(0, 240), fix: String(x.fix || '').slice(0, 240), source: 'vision' };
      });
      via = 'visión';
      for (const c of chosen) cache[c.hash] = { at: new Date().toISOString(), issues: visual.filter((v) => v.slide === c.slide).length };
      if (!process.env.CORVY_OFFICE_SELFTEST) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        writeFileAtomic(cacheFile, JSON.stringify(cache), 'utf8');
      }
    } catch (e) {
      via = `visión no disponible (${e.message.slice(0, 80)})`;
    }
  }
  const issues = [...ver.issues.map((i) => ({ ...i, source: 'reglas' })), ...visual];
  const result = { file: absIn, images: rendered.images, reviewed: chosen.map((c) => c.slide), via, high: issues.filter((i) => i.severity === 'high').length, issues };
  logCycle({ type: 'critique', file: absIn, via, reviewed: result.reviewed, issues });
  return result;
}

function logCycle(obj) {
  if (process.env.CORVY_OFFICE_SELFTEST) return; // las pruebas no ensucian el historial real
  try {
    fs.mkdirSync(CYCLES_DIR, { recursive: true });
    fs.appendFileSync(path.join(CYCLES_DIR, `office-${new Date().toISOString().slice(0, 7)}.jsonl`), JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n', 'utf8');
  } catch {}
}

// --- Redesign -------------------------------------------------------------------------------------------
const THEMES = {
  oscuro: DEFAULT_THEME,
  dark: DEFAULT_THEME,
  claro: { bg: '#ffffff', surface: '#f1f5f9', accent: '#2563eb', text: '#0f172a', muted: '#475569', font: 'Segoe UI' },
  light: { bg: '#ffffff', surface: '#f1f5f9', accent: '#2563eb', text: '#0f172a', muted: '#475569', font: 'Segoe UI' },
  corporativo: { bg: '#f8fafc', surface: '#e2e8f0', accent: '#0f766e', text: '#0f172a', muted: '#475569', font: 'Segoe UI' },
  calido: { bg: '#1c1917', surface: '#292524', accent: '#f59e0b', text: '#fafaf9', muted: '#a8a29e', font: 'Segoe UI' }
};
function resolveTheme(t) {
  if (!t) return DEFAULT_THEME;
  if (typeof t === 'object') return { ...DEFAULT_THEME, ...t };
  const k = String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (THEMES[k]) return THEMES[k];
  try { return { ...DEFAULT_THEME, ...JSON.parse(t) }; } catch { return DEFAULT_THEME; }
}

/** Extrae el contenido real de cada lámina: título, líneas, tabla, notas e imágenes (a archivos temporales). */
function extractDeckContent(xml, imgDir) {
  const pages = xml.match(/<draw:page(?:\s|>)[\s\S]*?<\/draw:page>/g) || [];
  return pages.map((pg, idx) => {
    const notesM = pg.match(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/);
    const notes = notesM ? (notesM[0].match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean).join('\n') : '';
    let body = pg.replace(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/g, '');
    // Tabla (primera) como datos.
    let table = null;
    const tM = body.match(/<table:table\b[\s\S]*?<\/table:table>/);
    if (tM) {
      const rows = (tM[0].match(/<table:table-row\b[\s\S]*?<\/table:table-row>/g) || []).map((r) => (r.match(/<table:table-cell\b[\s\S]*?(?:<\/table:table-cell>|\/>)/g) || []).map(stripTags));
      if (rows.length) table = { headers: rows[0], rows: rows.slice(1) };
      body = body.replace(tM[0], '');
    }
    // Título: el marco de clase "title" si existe; si no, el primer párrafo.
    let title = '';
    const titleFrame = body.match(/<draw:frame\b[^>]*presentation:class="title"[\s\S]*?<\/draw:frame>/);
    if (titleFrame) { title = stripTags(titleFrame[0]); body = body.replace(titleFrame[0], ''); }
    let subtitle = '';
    const subFrame = body.match(/<draw:frame\b[^>]*presentation:class="subtitle"[\s\S]*?<\/draw:frame>/);
    if (subFrame) { subtitle = stripTags(subFrame[0]); body = body.replace(subFrame[0], ''); }
    const lines = (body.match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).map((l) => l.replace(/^[•●▪■◦\-–]\s*/, '').trim()).filter(Boolean)
      .filter((l) => !/^\d+\s*\/\s*\d+$/.test(l));
    if (!title && lines.length) title = lines.shift();
    const images = [];
    for (const im of body.matchAll(/<draw:image\b[^>]*>\s*<office:binary-data>([\s\S]*?)<\/office:binary-data>/g)) {
      const buf = Buffer.from(im[1].replace(/\s+/g, ''), 'base64');
      const ext = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpg' : '';
      if (!ext || buf.length < 2048) continue; // íconos y adornos diminutos fuera
      const f = path.join(imgDir, `s${idx + 1}-${images.length + 1}.${ext}`);
      fs.writeFileSync(f, buf);
      const size = imageSize(buf);
      if (size && size.w >= 120 && size.h >= 80) images.push(f);
    }
    return { index: idx + 1, title, subtitle, lines, table, notes, images };
  });
}

const STAT_RE = /^(?:[$€£]?\s?\d[\d.,]*\s?(?:%|[kKmM]|mil|millones|x)?|\d+\s?\/\s?\d+)$/;

/** Plan determinista por lámina (JSON): layout, jerarquía y división de láminas densas. Conserva texto, notas e imágenes. */
function planRedesign(content, { maxWords = QUALITY.maxWords, maxBullets = 5 } = {}) {
  const slides = [];
  const changes = [];
  content.forEach((c, i) => {
    const notes = c.notes || '';
    if (i === 0 && c.lines.length <= 3 && !c.table) {
      slides.push({ layout: 'cover', title: c.title, subtitle: c.subtitle || c.lines.join(' · '), notes });
      changes.push({ slide: c.index, change: 'Portada con jerarquía clara' });
      return;
    }
    if (c.table) {
      slides.push({ layout: 'table', title: c.title, table: { headers: c.table.headers, rows: c.table.rows.slice(0, 8) }, notes: [notes, c.table.rows.length > 8 ? `Filas restantes:\n${c.table.rows.slice(8).map((r) => r.join(' | ')).join('\n')}` : ''].filter(Boolean).join('\n\n') });
      if (c.table.rows.length > 8) changes.push({ slide: c.index, change: 'Tabla recortada a 8 filas; el resto pasó a las notas' });
      if (c.lines.length) slides[slides.length - 1].notes = `${slides[slides.length - 1].notes}\n${c.lines.join('\n')}`.trim();
      return;
    }
    if (!c.lines.length && !c.images.length) {
      slides.push({ layout: 'section', title: c.title, subtitle: c.subtitle, notes });
      changes.push({ slide: c.index, change: 'Lámina de sección' });
      return;
    }
    // Cifras destacadas: líneas tipo "45%" seguidas de su etiqueta.
    const statPairs = [];
    for (let k = 0; k < c.lines.length - 1; k++) if (STAT_RE.test(c.lines[k]) && !STAT_RE.test(c.lines[k + 1])) statPairs.push({ value: c.lines[k], label: c.lines[k + 1] });
    if (statPairs.length >= 1 && statPairs.length <= 3 && statPairs.length * 2 >= c.lines.length - 1 && !c.images.length) {
      slides.push({ layout: 'stat', title: c.title, stats: statPairs, notes });
      changes.push({ slide: c.index, change: 'Cifras como números destacados' });
      return;
    }
    const total = c.lines.reduce((n, l) => n + wordsOf(l), 0);
    if (c.images.length) {
      const keep = c.lines.slice(0, 4);
      slides.push({ layout: 'image', title: c.title, bullets: keep, image: { path: c.images[0], position: 'right' }, notes: [notes, c.lines.slice(4).join('\n')].filter(Boolean).join('\n\n') });
      changes.push({ slide: c.index, change: c.lines.length > 4 ? 'Imagen + 4 ideas; el resto a notas' : 'Imagen con texto al lado' });
      for (const extra of c.images.slice(1, 3)) slides.push({ layout: 'image', title: `${c.title} (cont.)`, image: { path: extra, position: 'full' } });
      return;
    }
    // Párrafos largos -> viñetas por oración.
    let bullets = [];
    for (const l of c.lines) {
      if (wordsOf(l) > 22) bullets.push(...l.split(/(?<=[.;:])\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/).map((x) => x.trim()).filter(Boolean));
      else bullets.push(l);
    }
    if (bullets.length !== c.lines.length) changes.push({ slide: c.index, change: 'Párrafos largos convertidos en viñetas' });
    if (bullets.length <= maxBullets && total + wordsOf(c.title) <= maxWords) {
      slides.push({ layout: 'bullets', title: c.title, subtitle: c.subtitle, bullets, notes });
      return;
    }
    // Densa: se divide en láminas de hasta maxBullets viñetas (no se pierde texto).
    const chunks = [];
    let cur = [];
    let curWords = 0;
    const budget = Math.max(20, maxWords - wordsOf(c.title) - 4);
    for (const b of bullets) {
      if (cur.length && (cur.length >= maxBullets || curWords + wordsOf(b) > budget)) { chunks.push(cur); cur = []; curWords = 0; }
      cur.push(b);
      curWords += wordsOf(b);
    }
    if (cur.length) chunks.push(cur);
    chunks.forEach((ch, k) => slides.push({ layout: 'bullets', title: k === 0 ? c.title : `${c.title} (${k + 1}/${chunks.length})`, bullets: ch, notes: k === 0 ? notes : '' }));
    changes.push({ slide: c.index, change: `Lámina densa (${total} palabras) dividida en ${chunks.length}` });
  });
  return { slides, changes };
}

/**
 * "Mejórame este PPT": inspecciona, planifica por lámina, reconstruye con el motor nuevo y verifica.
 * Nunca toca el original: guarda <nombre>-mejorado.pptx.
 */
async function redesign(inputPath, { theme = null, outPath = null, check = true } = {}) {
  const absIn = path.resolve(String(inputPath || ''));
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const ext = path.extname(absIn).toLowerCase();
  if (!['.pptx', '.ppt', '.odp', '.fodp'].includes(ext)) throw new Error('redesign solo aplica a presentaciones (.pptx, .ppt, .odp).');
  const dest = outPath ? path.resolve(outPath) : path.join(path.dirname(absIn), `${path.basename(absIn, ext)}-mejorado.pptx`);
  if (dest.toLowerCase() === absIn.toLowerCase()) throw new Error('El resultado no puede sobrescribir el original.');
  const workDir = makeTempDir('corvy-lo-redesign-');
  try {
    const flatPath = await convert(absIn, 'fodp', { outPath: path.join(workDir, 'deck.fodp'), overwrite: true });
    const xml = fs.readFileSync(flatPath, 'utf8');
    const content = extractDeckContent(xml, workDir);
    const plan = planRedesign(content);
    const spec = { theme: resolveTheme(theme), slides: plan.slides };
    const lint = lintSpec(spec);
    await createPptx(spec, dest);
    const result = { outPath: dest, slidesBefore: content.length, slidesAfter: plan.slides.length, changes: plan.changes, plan: plan.slides.map((s, i) => ({ slide: i + 1, layout: s.layout, title: s.title })), lint };
    if (check) {
      const ver = await verifyVisual(dest);
      result.verify = { ok: ver.ok, issues: ver.issues };
    }
    logCycle({ type: 'redesign', file: absIn, out: dest, slidesBefore: result.slidesBefore, slidesAfter: result.slidesAfter, changes: plan.changes, remaining: result.verify?.issues || [] });
    return result;
  } finally {
    rmSafe(workDir);
  }
}

module.exports = {
  OFFICE_EXTS,
  CONVERT_FILTERS,
  status,
  convert,
  previewPdf,
  verifyVisual,
  render,
  critique,
  redesign,
  planRedesign,
  lintSpec,
  contrastRatio,
  buildFodp,
  createDocx,
  createXlsx,
  createPptx,
  inspect,
  replaceText,
  fixFonts,
  appendSlides,
  extractText
};

// ============================================================================
// CLI y selftest
// ============================================================================

const LINK_FIX = 'Cámbialo por una dirección que hayas abierto o que venga tal cual en la búsqueda, o deja solo la portada del sitio. No armes direcciones de memoria.';
const printBrokenLinks = async (spec) => { for (const link of await brokenLinks(JSON.stringify(spec).replace(/\\[nrt]/g, ' '))) console.log(`REVISAR: este enlace no existe: ${link} ${LINK_FIX}`); };

function parseFlags(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[k] = next; i++; }
      else flags[k] = true;
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function readJsonArg(specArg) {
  if (!specArg) throw new Error('Falta --spec <archivo.json | json>');
  if (fs.existsSync(specArg)) return JSON.parse(fs.readFileSync(specArg, 'utf8'));
  return JSON.parse(specArg);
}

async function selftest() {
  const assert = require('assert');
  process.env.CORVY_OFFICE_SELFTEST = '1';
  // 0. Reglas puras (sin LibreOffice): lint, contraste, plan de rediseño y estilos automáticos.
  assert.ok(contrastRatio('#ffffff', '#000000') > 20 && contrastRatio('#999999', '#ffffff') < 4.5, 'contraste WCAG');
  const lint = lintSpec({ theme: { text: '#999999', bg: '#ffffff' }, slides: [{ title: 'x', bullets: Array.from({ length: 8 }, (_, i) => `punto ${i} con varias palabras de relleno aquí`) }] });
  assert.ok(lint.some((i) => i.kind === 'contrast') && lint.some((i) => i.kind === 'too_many_bullets') && lint.some((i) => i.kind === 'dense_slide'), 'lint detecta contraste, viñetas y densidad');
  const fits = lintSpec({ slides: [
    { title: 'Desafíos actuales y el rol del almacenamiento', left: { title: 'A', bullets: ['uno'] }, right: { title: 'B', bullets: ['dos'] } },
    { title: 'Cifras', stats: ['> 13 GW', '21% - 24,5%', '~61%', '> 2.800'].map((value) => ({ value, label: 'kWh/m² al año' })) }
  ] });
  assert.deepStrictEqual(fits, [], 'título largo y cuatro cifras caben achicando la letra');
  const sources = (b) => lintSpec({ slides: [{ title: 'Fuentes', bullets: [b] }] }).some((i) => i.kind === 'vague_source');
  assert.ok(sources('ACERA: https://www.acera.cl') && sources('ACERA (acera.cl): datos') && !sources('ACERA: https://www.acera.cl/estadisticas/ 2026'), 'avisa fuentes que solo llevan a la portada');
  const over = lintSpec({ slides: [
    { title: 'x', columns: [{ title: 'A', bullets: Array(9).fill('texto bastante largo que ocupa varias líneas de una columna angosta') }, { title: 'B' }, { title: 'C' }] },
    { title: 'y', stats: Array(5).fill({ value: '1', label: 'a' }) }
  ] }).map((i) => i.kind);
  assert.ok(over.includes('text_overflow') && over.includes('dropped'), 'avisa lo que no cabe y lo que quedaría fuera');
  const fodp = buildFodp({ title: 'T', slides: [{ title: 'A', bullets: ['b'] }] });
  assert.ok(/<office:automatic-styles>[\s\S]*style:name="T_title"[\s\S]*<\/office:automatic-styles>/.test(fodp), 'estilos de lámina en automatic-styles (los comunes se pierden al exportar a PPTX)');
  assert.ok(/style:name="gr_card" style:family="graphic" style:parent-style-name="standard"/.test(fodp), 'gráficos heredan de standard (si no, PPTX pierde el relleno)');
  const plan = planRedesign([
    { index: 1, title: 'Portada', subtitle: '', lines: ['Sub'], table: null, notes: '', images: [] },
    { index: 2, title: 'Denso', subtitle: '', lines: Array.from({ length: 9 }, (_, i) => `idea número ${i} con bastante texto para sumar palabras`), table: null, notes: 'nota', images: [] },
    { index: 3, title: 'Cifras', subtitle: '', lines: ['45%', 'menos reclamos', '3x', 'más rastreo'], table: null, notes: '', images: [] }
  ]);
  assert.strictEqual(plan.slides[0].layout, 'cover', 'portada');
  assert.ok(plan.slides.filter((x) => x.title.startsWith('Denso')).length >= 2, 'lámina densa dividida');
  const allText = plan.slides.flatMap((x) => x.bullets || []).join(' ');
  for (let i = 0; i < 9; i++) assert.ok(allText.includes(`idea número ${i}`), 'no se pierde texto al dividir');
  assert.strictEqual(plan.slides.find((x) => x.layout === 'stat')?.stats.length, 2, 'cifras destacadas');
  assert.strictEqual(plan.slides.find((x) => x.title === 'Denso').notes, 'nota', 'notas conservadas');

  const st = await status();
  if (!st.available) {
    console.log('OK office.js (sin LibreOffice instalado: se omiten pruebas de conversión)');
    return;
  }
  const tmp = makeTempDir('corvy-office-test-');
  try {
    // 1. Crear DOCX con tildes y ñ
    const docxPath = path.join(tmp, 'informe.docx');
    await createDocx({
      title: 'Informe de Producción',
      subtitle: 'Resumen de operación y diseño',
      author: 'Corvy',
      date: '2026-12-08',
      sections: [
        { heading: 'Resumen ejecutivo', bullets: ['Diseño validado con éxito', 'Tildes y ñ funcionando: año, niño, acción'], table: { headers: ['Módulo', 'Estado'], rows: [['Visor', 'Listo'], ['LibreOffice', 'Activo']] } }
      ]
    }, docxPath);
    assert.ok(fs.existsSync(docxPath) && fs.statSync(docxPath).size > 2000, 'DOCX creado');

    // 2. Editar DOCX con replaceText
    const rep = await replaceText(docxPath, { 'Producción': 'Calidad' });
    assert.ok(rep.replacements >= 1 && fs.existsSync(rep.outPath), 'DOCX editado');
    const txtDoc = await extractText(rep.outPath);
    assert.ok(txtDoc.includes('Informe de Calidad'), 'Texto reemplazado verificado');

    // 3. Crear PPTX y agregar diapositiva + fix-fonts
    const pptxPath = path.join(tmp, 'demo.pptx');
    await createPptx({
      title: 'Presentación de Prueba',
      subtitle: 'Arquitectura y diseño',
      slides: [
        { title: 'Módulos principales', bullets: ['Gestión de visitantes', 'Mapa interactivo con señalética'] }
      ]
    }, pptxPath);
    assert.ok(fs.existsSync(pptxPath) && fs.statSync(pptxPath).size > 4000, 'PPTX creado');
    const added = await appendSlides(pptxPath, { slides: [{ title: 'Conclusión', bullets: ['Listo para defensa'] }] });
    assert.strictEqual(added.totalSlides, 3, 'Diapositiva agregada');
    const infoPpt = await inspect(added.outPath);
    assert.strictEqual(infoPpt.slideCount, 3, 'Inspección PPTX correcta');

    // 4. Crear XLSX con fórmula y verificar conversión a PDF
    const xlsxPath = path.join(tmp, 'datos.xlsx');
    await createXlsx({
      sheets: [{ name: 'Ventas', headers: ['Ítem', 'Monto'], rows: [['Servicio A', 15000], ['Servicio B', 25000], ['Total', '=SUM(B2:B3)']] }]
    }, xlsxPath);
    assert.ok(fs.existsSync(xlsxPath) && fs.statSync(xlsxPath).size > 2000, 'XLSX creado');
    const pdfPath = await convert(pptxPath, 'pdf', { outPath: path.join(tmp, 'demo.pdf') });
    assert.ok(fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 2000, 'PPTX -> PDF convertido');

    // 5. Render por lámina, verify (texto real por lámina), critique con visión simulada y redesign.
    const ver = await verifyVisual(added.outPath);
    assert.ok(!ver.issues.some((i) => i.kind === 'empty_slide'), 'verify lee el texto de cada lámina');
    const rend = await render(added.outPath, { outDir: path.join(tmp, 'png'), width: 640 });
    assert.strictEqual(rend.images.length, 3, 'un PNG por lámina');
    const crit = await critique(added.outPath, { all: true, ask: async (prompt, files) => {
      assert.strictEqual(files.length, 3, 'visión recibe las 3 láminas');
      return '[{"slide":2,"severity":"low","kind":"imbalance","detail":"mucho espacio vacío abajo","fix":"agrega una imagen"}]';
    } });
    assert.ok(crit.issues.some((i) => i.source === 'vision' && i.slide === 2), 'critique integra la visión');
    const red = await redesign(added.outPath, { theme: 'claro', check: false });
    assert.ok(fs.existsSync(red.outPath) && /-mejorado\.pptx$/.test(red.outPath), 'redesign crea -mejorado.pptx sin tocar el original');
    const redText = await extractText(red.outPath);
    assert.ok(redText.includes('Gestión de visitantes') && redText.includes('Listo para defensa'), 'redesign conserva el texto');

    console.log(`OK office.js (${st.version}) — DOCX, PPTX, XLSX, edición, PDF, render, critique y redesign verificados`);
  } finally {
    rmSafe(tmp);
  }
}

if (require.main === module) {
  const { pos, flags } = parseFlags(process.argv.slice(2));
  const cmd = pos[0] || '';
  (async () => {
    if (cmd === 'selftest' || cmd === 'test') return selftest();
    if (cmd === 'status') return console.log(JSON.stringify(await status(), null, 2));
    if (cmd === 'convert') {
      const out = await convert(pos[1], pos[2], { outPath: flags.out || null, outDir: flags.outdir || null, overwrite: !!flags.overwrite });
      return console.log(out);
    }
    if (cmd === 'inspect') {
      return console.log(JSON.stringify(await inspect(pos[1]), null, 2));
    }
    if (cmd === 'create-docx') {
      let spec;
      if (flags.html) spec = { html: fs.readFileSync(flags.html, 'utf8') };
      else if (flags.md) spec = { markdown: fs.readFileSync(flags.md, 'utf8') };
      else spec = readJsonArg(flags.spec);
      if (!flags.out) throw new Error('Falta --out "<ruta.docx>"');
      console.log(await createDocx(spec, flags.out));
      return printBrokenLinks(spec);
    }
    if (cmd === 'create-pptx') {
      const spec = readJsonArg(flags.spec);
      if (!flags.out) throw new Error('Falta --out "<ruta.pptx>"');
      console.log(await createPptx(spec, flags.out));
      for (const i of lintSpec(spec).filter((x) => x.severity === 'high')) console.log(`REVISAR lámina ${i.slide}: ${i.detail} ${i.fix || ''}`);
      await printBrokenLinks(spec);
      return;
    }
    if (cmd === 'create-xlsx') {
      const spec = readJsonArg(flags.spec);
      if (!flags.out) throw new Error('Falta --out "<ruta.xlsx>"');
      return console.log(await createXlsx(spec, flags.out));
    }
    if (cmd === 'replace') {
      const map = readJsonArg(flags.map || flags.spec);
      return console.log(JSON.stringify(await replaceText(pos[1], map, { outPath: flags.out || null }), null, 2));
    }
    if (cmd === 'fix-fonts') {
      const from = flags.from ? String(flags.from).split(',').map((s) => s.trim()).filter(Boolean) : [];
      return console.log(JSON.stringify(await fixFonts(pos[1], { font: flags.font || 'Segoe UI', from, outPath: flags.out || null }), null, 2));
    }
    if (cmd === 'verify') {
      if (!pos[1]) throw new Error('Falta <archivo>');
      return console.log(JSON.stringify(await verifyVisual(pos[1], { render: !!flags.render }), null, 2));
    }
    if (cmd === 'render') {
      if (!pos[1]) throw new Error('Falta <archivo>');
      return console.log(JSON.stringify(await render(pos[1], { width: Number(flags.width || 1280), outDir: flags.out || '' }), null, 2));
    }
    if (cmd === 'critique') {
      if (!pos[1]) throw new Error('Falta <archivo>');
      return console.log(JSON.stringify(await critique(pos[1], { all: !!flags.all }), null, 2));
    }
    if (cmd === 'redesign') {
      if (!pos[1]) throw new Error('Falta <archivo.pptx>');
      return console.log(JSON.stringify(await redesign(pos[1], { theme: flags.theme || null, outPath: flags.out || null }), null, 2));
    }
    if (cmd === 'lint') {
      return console.log(JSON.stringify(lintSpec(readJsonArg(flags.spec)), null, 2));
    }
    if (cmd === 'append-slides') {
      const spec = readJsonArg(flags.spec);
      return console.log(JSON.stringify(await appendSlides(pos[1], spec, { outPath: flags.out || null }), null, 2));
    }
    console.log('Uso: node src/documents/office.js status|convert|inspect|verify [--render]|render|critique [--all]|redesign [--theme oscuro|claro|corporativo|calido] [--out]|lint --spec|create-docx|create-pptx|create-xlsx|replace|fix-fonts|append-slides|selftest');
    process.exit(1);
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
