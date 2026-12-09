/**
 * Corvy — Herramientas de archivos: conversiones locales con FFmpeg y catálogo de acciones por tipo de archivo.
 * Autotest: node src/media.js
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const FFMPEG_BIN = require('../paths').ffmpeg();
const office = require('../documents/office');

// Conversiones locales (sin IA, sin internet):
// Audio/video/imagen -> argumentos de ffmpeg; Office -> LibreOffice (office.js).
const FFMPEG_FORMATS = {
  mp3: ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'],
  ogg: ['-vn', '-c:a', 'libopus', '-b:a', '48k'],
  mp4: ['-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '96k'],
  jpg: ['-frames:v', '1', '-q:v', '3'],
  png: ['-frames:v', '1']
};

const OFFICE_FORMATS = {
  pdf: 'libreoffice',
  docx: 'libreoffice',
  pptx: 'libreoffice',
  xlsx: 'libreoffice',
  odt: 'libreoffice',
  odp: 'libreoffice',
  ods: 'libreoffice'
};

const FORMATS = { ...FFMPEG_FORMATS, ...OFFICE_FORMATS };

const EXT_KIND = {
  audio: ['.ogg', '.oga', '.opus', '.mp3', '.wav', '.m4a', '.aac', '.flac', '.wma', '.amr'],
  video: ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.3gp'],
  image: ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.gif'],
  doc: ['.pdf', '.docx', '.doc', '.odt', '.rtf', '.pptx', '.ppt', '.odp', '.xlsx', '.xls', '.ods', '.txt', '.md', '.csv']
};

// Botones que se ofrecen al recibir un archivo: [acción, etiqueta]. Las acciones que no están en FORMATS las resuelve la IA.
const TOOLS = {
  audio: [['transcribe', '📝 Transcribir'], ['mp3', '🎵 A MP3'], ['ogg', '🎙 A OGG']],
  video: [['transcribe', '📝 Transcribir'], ['mp3', '🎵 Extraer MP3'], ['mp4', '🗜 Comprimir']],
  image: [['ocr', '📝 Sacar texto'], ['describe', '🖼 Describir'], ['jpg', 'A JPG'], ['png', 'A PNG']],
  doc: [['summary', '📝 Resumir'], ['pdf', '📄 A PDF'], ['docx', '📝 A DOCX']]
};

const AI_PROMPTS = {
  transcribe: (p) => `Usa read_file sobre "${p}" y devuelve ÚNICAMENTE la transcripción literal de lo que se dice, con puntuación y saltos de párrafo, sin comillas ni comentarios.`,
  ocr: (p) => `Usa read_file sobre la imagen "${p}" y devuelve ÚNICAMENTE todo el texto que aparece en ella, respetando los saltos de línea, sin comentarios.`,
  describe: (p) => `Usa read_file sobre la imagen "${p}" y describe en pocas líneas qué muestra.`,
  summary: (p) => `Lee el archivo "${p}" y resume en pocas líneas qué contiene y, si es una tarea o evaluación, qué pide y para cuándo.`
};

function kindOf(fileName) {
  const ext = path.extname(String(fileName)).toLowerCase();
  return Object.keys(EXT_KIND).find(k => EXT_KIND[k].includes(ext)) || null;
}

// Atajo: si el archivo llega con un texto como "pásalo a mp3" o "transcribe", se ejecuta sin esperar al botón.
function captionTool(kind, caption) {
  const c = String(caption || '').toLowerCase();
  if (!kind || !c) return null;
  const wanted =
    /transcri/.test(c) ? (kind === 'image' ? 'ocr' : 'transcribe') :
    /\bmp3\b/.test(c) ? 'mp3' :
    /\bogg\b/.test(c) ? 'ogg' :
    /\bpng\b/.test(c) ? 'png' :
    /\bjpe?g\b/.test(c) ? 'jpg' :
    /\bpdf\b/.test(c) ? 'pdf' :
    /\bdocx?\b/.test(c) ? 'docx' :
    /\bpptx?\b/.test(c) ? 'pptx' :
    /\bxlsx?\b/.test(c) ? 'xlsx' :
    /comprim/.test(c) ? 'mp4' :
    /\b(texto|ocr)\b/.test(c) ? 'ocr' :
    /descri/.test(c) ? 'describe' :
    /resum/.test(c) ? 'summary' : null;
  return wanted && (TOOLS[kind] || []).some(([a]) => a === wanted) ? wanted : null;
}

function convert(inputPath, format) {
  if (OFFICE_FORMATS[format]) {
    return office.convert(inputPath, format);
  }
  return new Promise((resolve, reject) => {
    if (!FFMPEG_FORMATS[format]) return reject(new Error(`Formato no soportado: ${format}`));
    if (!fs.existsSync(FFMPEG_BIN)) return reject(new Error('FFmpeg no está instalado.'));
    // Sufijo fijo para no pisar nunca el archivo original (p. ej. convertir un .mp3 a .mp3).
    const outPath = inputPath.replace(/\.[^.\\/]+$/, '') + `-corvy.${format}`;
    execFile(FFMPEG_BIN, ['-y', '-i', inputPath, ...FFMPEG_FORMATS[format], outPath], { timeout: 300000, windowsHide: true }, (err) => {
      if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        reject(new Error('FFmpeg no pudo convertir el archivo' + (err && err.killed ? ' (tardó más de 5 minutos).' : '.')));
      } else resolve(outPath);
    });
  });
}

module.exports = { FORMATS, TOOLS, AI_PROMPTS, kindOf, captionTool, convert };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  assert.strictEqual(kindOf('Nota WhatsApp.OGG'), 'audio');
  assert.strictEqual(kindOf('guia.pdf'), 'doc');
  assert.strictEqual(kindOf('raro.xyz'), null);
  assert.strictEqual(captionTool('audio', 'pásalo a mp3 porfa'), 'mp3');
  assert.strictEqual(captionTool('audio', 'transcribe esto'), 'transcribe');
  assert.strictEqual(captionTool('image', 'transcribe esto'), 'ocr');
  assert.strictEqual(captionTool('image', 'saca el texto'), 'ocr');
  assert.strictEqual(captionTool('doc', 'pasalo a mp3'), null);
  assert.strictEqual(captionTool('audio', 'es del ramo de redes'), null);
  const src = path.join(os.tmpdir(), `corvy-test-${process.pid}.ogg`);
  execFile(FFMPEG_BIN, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', src], { windowsHide: true }, async (err) => {
    // Sin ffmpeg instalado (por ejemplo en CI) se prueba solo lo que no lo necesita.
    if (err && /ENOENT/.test(err.message)) { console.log('OK media.js (sin ffmpeg: se omite la conversión)'); return; }
    try {
      assert.ifError(err);
      const out = await convert(src, 'mp3');
      assert.ok(out.endsWith('-corvy.mp3') && fs.statSync(out).size > 1000);
      await assert.rejects(convert(src + '.noexiste', 'mp3'));
      fs.unlinkSync(src); fs.unlinkSync(out);
      console.log('OK media.js — ogg a mp3 convertido');
    } catch (e) { console.error('FALLO:', e.message); process.exit(1); }
  });
}
