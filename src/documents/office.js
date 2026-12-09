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
 *   node src/documents/office.js selftest
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const paths = require('../paths');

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
// ============================================================================

function buildSlideXml(slide, idx, total, theme) {
  const pageName = `slide_${idx + 1}`;
  const isCover = slide.layout === 'cover' || (idx === 0 && !slide.bullets?.length && !slide.columns?.length && !slide.table);
  const frames = [];

  // Barra superior de acento
  frames.push(`<draw:rect draw:style-name="gr_accent" svg:width="25.4cm" svg:height="0.22cm" svg:x="0cm" svg:y="0cm"/>`);

  if (isCover) {
    frames.push(`<draw:frame draw:style-name="gr_text" svg:width="21.8cm" svg:height="4.0cm" svg:x="1.8cm" svg:y="4.0cm">
      <draw:text-box><text:p text:style-name="P_cover_title"><text:span text:style-name="T_cover_title">${escXml(slide.title || '')}</text:span></text:p></draw:text-box>
    </draw:frame>`);
    if (slide.subtitle) {
      frames.push(`<draw:frame draw:style-name="gr_text" svg:width="21.0cm" svg:height="2.4cm" svg:x="1.8cm" svg:y="8.2cm">
        <draw:text-box><text:p text:style-name="P_sub"><text:span text:style-name="T_sub">${escXml(slide.subtitle)}</text:span></text:p></draw:text-box>
      </draw:frame>`);
    }
    if (slide.footer) {
      frames.push(`<draw:frame draw:style-name="gr_text" svg:width="21.0cm" svg:height="1.0cm" svg:x="1.8cm" svg:y="12.2cm">
        <draw:text-box><text:p text:style-name="P_meta"><text:span text:style-name="T_meta">${escXml(slide.footer)}</text:span></text:p></draw:text-box>
      </draw:frame>`);
    }
  } else {
    // Título de diapositiva
    frames.push(`<draw:frame draw:style-name="gr_text" svg:width="21.8cm" svg:height="1.6cm" svg:x="1.6cm" svg:y="0.9cm">
      <draw:text-box><text:p text:style-name="P_title"><text:span text:style-name="T_title">${escXml(slide.title || '')}</text:span></text:p></draw:text-box>
    </draw:frame>`);

    let contentY = 2.8;
    if (slide.subtitle) {
      frames.push(`<draw:frame draw:style-name="gr_text" svg:width="21.8cm" svg:height="1.0cm" svg:x="1.6cm" svg:y="2.5cm">
        <draw:text-box><text:p text:style-name="P_sub"><text:span text:style-name="T_sub">${escXml(slide.subtitle)}</text:span></text:p></draw:text-box>
      </draw:frame>`);
      contentY = 3.7;
    }

    if (slide.columns?.length) {
      const cols = slide.columns.slice(0, 3);
      const gap = 0.7;
      const totalW = 22.2;
      const colW = (totalW - gap * (cols.length - 1)) / cols.length;
      const colH = 13.0 - contentY;
      cols.forEach((col, ci) => {
        const x = 1.6 + ci * (colW + gap);
        frames.push(`<draw:rect draw:style-name="gr_card" svg:width="${colW.toFixed(2)}cm" svg:height="${colH.toFixed(2)}cm" svg:x="${x.toFixed(2)}cm" svg:y="${contentY.toFixed(2)}cm"/>`);
        const ps = [];
        if (col.title) {
          ps.push(`<text:p text:style-name="P_col_title"><text:span text:style-name="T_col_title">${escXml(col.title)}</text:span></text:p>`);
        }
        for (const b of col.bullets || []) {
          ps.push(`<text:p text:style-name="P_body"><text:span text:style-name="T_body">• ${escXml(b)}</text:span></text:p>`);
        }
        frames.push(`<draw:frame draw:style-name="gr_text" svg:width="${(colW - 0.8).toFixed(2)}cm" svg:height="${(colH - 0.8).toFixed(2)}cm" svg:x="${(x + 0.4).toFixed(2)}cm" svg:y="${(contentY + 0.4).toFixed(2)}cm">
          <draw:text-box>${ps.join('')}</draw:text-box>
        </draw:frame>`);
      });
    } else if (slide.table) {
      const { headers = [], rows = [] } = slide.table;
      const allRows = headers.length ? [headers, ...rows] : rows;
      const colCount = Math.max(1, ...allRows.map((r) => (r || []).length));
      const colW = (22.2 / colCount).toFixed(2);
      const colsXml = Array.from({ length: colCount }, () => `<table:table-column table:style-name="tcol"/>`).join('');
      const rowsXml = allRows.map((r, ri) => {
        const isHead = headers.length > 0 && ri === 0;
        const cells = Array.from({ length: colCount }, (_, ci) => {
          const val = (r && r[ci] !== undefined) ? r[ci] : '';
          return `<table:table-cell table:style-name="${isHead ? 'tcell_head' : 'tcell_body'}"><text:p text:style-name="${isHead ? 'P_th' : 'P_td'}"><text:span text:style-name="${isHead ? 'T_th' : 'T_td'}">${escXml(val)}</text:span></text:p></table:table-cell>`;
        }).join('');
        return `<table:table-row>${cells}</table:table-row>`;
      }).join('');
      frames.push(`<draw:frame svg:width="22.2cm" svg:height="${(12.6 - contentY).toFixed(2)}cm" svg:x="1.6cm" svg:y="${contentY.toFixed(2)}cm">
        <table:table>${colsXml.replace(/tcol/g, 'tcol_' + colCount)}${rowsXml}</table:table>
      </draw:frame>`);
      void colW;
    } else if (slide.bullets?.length || slide.paragraphs?.length) {
      const ps = [];
      for (const p of slide.paragraphs || []) {
        ps.push(`<text:p text:style-name="P_body"><text:span text:style-name="T_body">${escXml(p)}</text:span></text:p>`);
      }
      for (const b of slide.bullets || []) {
        ps.push(`<text:p text:style-name="P_body"><text:span text:style-name="T_body">• ${escXml(b)}</text:span></text:p>`);
      }
      frames.push(`<draw:frame draw:style-name="gr_text" svg:width="22.0cm" svg:height="${(12.8 - contentY).toFixed(2)}cm" svg:x="1.6cm" svg:y="${contentY.toFixed(2)}cm">
        <draw:text-box>${ps.join('')}</draw:text-box>
      </draw:frame>`);
    }

    // Número de lámina
    frames.push(`<draw:frame draw:style-name="gr_text" svg:width="3.0cm" svg:height="0.7cm" svg:x="21.0cm" svg:y="13.2cm">
      <draw:text-box><text:p text:style-name="P_num"><text:span text:style-name="T_meta">${idx + 1} / ${total}</text:span></text:p></draw:text-box>
    </draw:frame>`);
  }

  const notesXml = slide.notes
    ? `<presentation:notes><draw:frame presentation:class="notes" svg:width="17cm" svg:height="12cm" svg:x="2cm" svg:y="14cm"><draw:text-box><text:p>${escXml(slide.notes)}</text:p></draw:text-box></draw:frame></presentation:notes>`
    : '';

  return `<draw:page draw:name="${pageName}" draw:style-name="dp_bg" draw:master-page-name="Default">
    ${frames.join('\n    ')}
    ${notesXml}
  </draw:page>`;
}

function buildFodp(spec) {
  const theme = {
    bg: '#0f172a',
    surface: '#1e293b',
    accent: '#38bdf8',
    text: '#f8fafc',
    muted: '#94a3b8',
    font: 'Segoe UI',
    ...(spec.theme || {})
  };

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

  const tableColCounts = new Set();
  for (const s of slides) {
    if (s.table) {
      const n = Math.max(1, (s.table.headers || []).length, ...(s.table.rows || []).map((r) => (r || []).length));
      tableColCounts.add(n);
    }
  }
  const tcolStyles = [...tableColCounts].map((n) =>
    `<style:style style:name="tcol_${n}" style:family="table-column"><style:table-column-properties style:column-width="${(22.2 / n).toFixed(2)}cm"/></style:style>`
  ).join('\n    ');

  const pagesXml = slides.map((s, i) => buildSlideXml(s, i, slides.length, theme)).join('\n      ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"
  office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation">
  <office:styles>
    <style:style style:name="dp_bg" style:family="drawing-page">
      <style:drawing-page-properties draw:fill="solid" draw:fill-color="${escXml(theme.bg)}"/>
    </style:style>
    <style:style style:name="gr_accent" style:family="graphic">
      <style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="${escXml(theme.accent)}"/>
    </style:style>
    <style:style style:name="gr_card" style:family="graphic">
      <style:graphic-properties draw:stroke="solid" svg:stroke-color="${escXml(theme.accent)}" svg:stroke-width="0.03cm" draw:fill="solid" draw:fill-color="${escXml(theme.surface)}"/>
    </style:style>
    <style:style style:name="gr_text" style:family="graphic">
      <style:graphic-properties draw:stroke="none" draw:fill="none" fo:padding-top="0.1cm" fo:padding-bottom="0.1cm" fo:padding-left="0.15cm" fo:padding-right="0.15cm"/>
    </style:style>
    <style:style style:name="tcell_head" style:family="table-cell">
      <style:table-cell-properties draw:fill="solid" draw:fill-color="${escXml(theme.accent)}" fo:padding="0.18cm" fo:border="0.5pt solid ${escXml(theme.surface)}"/>
    </style:style>
    <style:style style:name="tcell_body" style:family="table-cell">
      <style:table-cell-properties draw:fill="solid" draw:fill-color="${escXml(theme.surface)}" fo:padding="0.16cm" fo:border="0.5pt solid ${escXml(theme.bg)}"/>
    </style:style>
    ${tcolStyles}
    <style:style style:name="P_cover_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.3cm"/></style:style>
    <style:style style:name="P_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
    <style:style style:name="P_sub" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
    <style:style style:name="P_col_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.25cm"/></style:style>
    <style:style style:name="P_body" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.24cm" fo:line-height="125%"/></style:style>
    <style:style style:name="P_meta" style:family="paragraph"/>
    <style:style style:name="P_num" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
    <style:style style:name="P_th" style:family="paragraph"/>
    <style:style style:name="P_td" style:family="paragraph"/>
    <style:style style:name="T_cover_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="36pt" fo:font-weight="bold" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="24pt" fo:font-weight="bold" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_sub" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="16pt" fo:color="${escXml(theme.muted)}"/></style:style>
    <style:style style:name="T_col_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="16pt" fo:font-weight="bold" fo:color="${escXml(theme.accent)}"/></style:style>
    <style:style style:name="T_body" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="15pt" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_meta" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="11pt" fo:color="${escXml(theme.muted)}"/></style:style>
    <style:style style:name="T_th" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="13pt" fo:font-weight="bold" fo:color="${escXml(theme.bg)}"/></style:style>
    <style:style style:name="T_td" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="12.5pt" fo:color="${escXml(theme.text)}"/></style:style>
  </office:styles>
  <office:automatic-styles>
    <style:page-layout style:name="PM1">
      <style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="25.4cm" fo:page-height="14.2875cm" style:print-orientation="landscape"/>
    </style:page-layout>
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
    fs.writeFileSync(fodpPath, buildFodp(spec), 'utf8');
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
        const ps = (pg.match(/<text:p(?:\s|>)[^>]*>[\s\S]*?<\/text:p>/g) || []).map(stripTags).filter(Boolean);
        return { index: idx + 1, title: ps[0] || `(Diapositiva ${idx + 1})`, lines: ps.slice(0, 6) };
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

    const theme = {
      bg: '#0f172a',
      surface: '#1e293b',
      accent: '#38bdf8',
      text: '#f8fafc',
      muted: '#94a3b8',
      font: 'Segoe UI',
      ...(spec?.theme || {})
    };

    // Inyectar estilos propios prefijados (corvy_*) en <office:styles> si no existen
    const extraStyles = `
    <style:style style:name="dp_bg" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="${escXml(theme.bg)}"/></style:style>
    <style:style style:name="gr_accent" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="${escXml(theme.accent)}"/></style:style>
    <style:style style:name="gr_card" style:family="graphic"><style:graphic-properties draw:stroke="solid" svg:stroke-color="${escXml(theme.accent)}" svg:stroke-width="0.03cm" draw:fill="solid" draw:fill-color="${escXml(theme.surface)}"/></style:style>
    <style:style style:name="gr_text" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="none"/></style:style>
    <style:style style:name="P_cover_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.3cm"/></style:style>
    <style:style style:name="P_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
    <style:style style:name="P_sub" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/></style:style>
    <style:style style:name="P_col_title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.25cm"/></style:style>
    <style:style style:name="P_body" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.24cm" fo:line-height="125%"/></style:style>
    <style:style style:name="P_meta" style:family="paragraph"/>
    <style:style style:name="P_num" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
    <style:style style:name="T_cover_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="36pt" fo:font-weight="bold" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="24pt" fo:font-weight="bold" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_sub" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="16pt" fo:color="${escXml(theme.muted)}"/></style:style>
    <style:style style:name="T_col_title" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="16pt" fo:font-weight="bold" fo:color="${escXml(theme.accent)}"/></style:style>
    <style:style style:name="T_body" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="15pt" fo:color="${escXml(theme.text)}"/></style:style>
    <style:style style:name="T_meta" style:family="text"><style:text-properties fo:font-family="${escXml(theme.font)}" fo:font-size="11pt" fo:color="${escXml(theme.muted)}"/></style:style>`;

    const masterM = /<style:master-page\b[^>]*style:name="([^"]+)"/.exec(xml);
    const masterName = masterM ? masterM[1] : 'Default';

    if (xml.includes('</office:styles>') && !xml.includes('style:name="T_title"')) {
      xml = xml.replace('</office:styles>', `${extraStyles}\n  </office:styles>`);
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

// Verificación visual y de calidad para PPTX / DOCX (0 tokens; funciona con o sin LibreOffice).
async function verifyVisual(inputPath) {
  const absIn = path.resolve(String(inputPath || ''));
  if (!fs.existsSync(absIn)) throw new Error(`No existe: ${absIn}`);
  const ext = path.extname(absIn).toLowerCase();
  const issues = [];
  const MOJIBAKE_RE = /Ã[¡©­³º±¼\x80-\xBF]|Â[¿¡°º]|/;

  let text = '';
  try { text = await extractText(absIn); } catch {}
  if (MOJIBAKE_RE.test(text)) {
    issues.push({ severity: 'high', kind: 'mojibake', detail: 'Se detectaron tildes o caracteres rotos (encoding UTF-8/mojibake).' });
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 5) {
    issues.push({ severity: 'high', kind: 'empty', detail: 'El documento casi no tiene texto extraíble.' });
  }

  let slideCount = 0;
  if (ext === '.pptx') {
    const info = await inspect(absIn).catch(() => null);
    const slides = info?.slides || [];
    slideCount = slides.length;
    slides.forEach((s, idx) => {
      const sText = Array.isArray(s.texts) ? s.texts.join(' ') : String(s.text || '');
      const w = sText.split(/\s+/).filter(Boolean).length;
      if (w === 0) issues.push({ severity: 'medium', kind: 'empty_slide', slide: idx + 1, detail: `Diapositiva ${idx + 1} sin texto.` });
      if (w > 160) issues.push({ severity: 'medium', kind: 'dense_slide', slide: idx + 1, detail: `Diapositiva ${idx + 1} muy cargada (${w} palabras; riesgo de desborde).` });
      if (MOJIBAKE_RE.test(sText)) issues.push({ severity: 'high', kind: 'mojibake', slide: idx + 1, detail: `Diapositiva ${idx + 1} tiene caracteres rotos.` });
    });
  }

  // Si LibreOffice está disponible, genera PDF de vista previa para inspección visual directa.
  let pdfPath = '';
  const lo = await status().catch(() => ({ available: false }));
  if (lo.available && (ext === '.pptx' || ext === '.docx' || ext === '.ppt' || ext === '.doc')) {
    try { pdfPath = await previewPdf(absIn); } catch {}
  }

  return {
    ok: issues.filter((x) => x.severity === 'high').length === 0,
    file: absIn,
    ext,
    words,
    slideCount,
    libreOffice: Boolean(lo.available),
    pdfPath,
    issues
  };
}

module.exports = {
  OFFICE_EXTS,
  CONVERT_FILTERS,
  status,
  convert,
  previewPdf,
  verifyVisual,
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

    console.log(`OK office.js (${st.version}) — DOCX, PPTX, XLSX, edición y PDF verificados`);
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
      return console.log(await createDocx(spec, flags.out));
    }
    if (cmd === 'create-pptx') {
      const spec = readJsonArg(flags.spec);
      if (!flags.out) throw new Error('Falta --out "<ruta.pptx>"');
      return console.log(await createPptx(spec, flags.out));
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
      return console.log(JSON.stringify(await verifyVisual(pos[1]), null, 2));
    }
    if (cmd === 'append-slides') {
      const spec = readJsonArg(flags.spec);
      return console.log(JSON.stringify(await appendSlides(pos[1], spec, { outPath: flags.out || null }), null, 2));
    }
    console.log('Uso: node src/documents/office.js status|convert|inspect|verify|create-docx|create-pptx|create-xlsx|replace|fix-fonts|append-slides|selftest');
    process.exit(1);
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
