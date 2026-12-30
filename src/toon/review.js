#!/usr/bin/env node
/**
 * Corvy — Revisor con ojos frescos: un modelo chico de Gemini mira y escucha el video terminado sin saber nada del
 * guion ni del programa, y dice qué se ve mal y en qué segundo. Autotest (sin internet): node src/toon/review.js test
 *   review.js <video.mp4>
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const paths = require('../paths');

const MODEL = process.env.CORVY_REVIEW_MODEL || 'gemini-3.5-flash-lite';
const ASK = `Eres un revisor de calidad muy exigente de videos verticales para redes. No conoces el guion. Tu trabajo es encontrar errores antes de publicar; casi todos los videos traen alguno.
Trabaja en dos pasos.
PASO 1, "cuadros": recorre el video cada medio segundo, de principio a fin. En cada uno anota solo lo que se ve: qué personas hay, si falta alguien o algo que estaba un instante antes, qué toca o cruza el borde, qué texto hay y si algo lo tapa. Anota también, con su segundo, cada palabra que dice la voz.
PASO 2, "errores": compara los cuadros entre sí y con la voz, y reporta:
- parpadeos: una persona, parte del auto o un objeto que desaparece y vuelve, o cambia de pelo, ropa o color de un cuadro a otro
- algo importante cortado por el borde: letras, carteles, globos, personas, brazos, faros, patente, logo o celular
- textos tapados, encimados, muy breves o con faltas de ortografía
- dirección: si el vehículo mira hacia la cámara, al avanzar las líneas de la calle y los árboles deben alejarse hacia el fondo; si crecen y vienen hacia la cámara, va marcha atrás
- sonido a destiempo: la voz dice un número, el nombre o la frase final antes o después de que aparece en pantalla
- voz robótica, cortada o tapada por la música
- el título promete una cantidad y se muestran otras
Son a propósito, no los reportes: el estilo de caricatura, los colores fuertes, las nubes y los árboles que entran y salen, el confeti, los balbuceos de los personajes, y que en la primera escena varios pasajeros se turnen en el mismo asiento. Una escena con estrella en vez de número es el caso extra: no cuenta en la cantidad del título. Cada error lleva su segundo exacto y un arreglo concreto.`;
const SCHEMA = { type: 'OBJECT', propertyOrdering: ['cuadros', 'errores', 'nota'], properties: { cuadros: { type: 'ARRAY', items: { type: 'STRING' } }, errores: { type: 'ARRAY', items: { type: 'OBJECT', properties: { segundo: { type: 'NUMBER' }, problema: { type: 'STRING' }, arreglo: { type: 'STRING' }, gravedad: { type: 'STRING', enum: ['alta', 'media', 'baja'] } }, required: ['segundo', 'problema', 'arreglo', 'gravedad'] } }, nota: { type: 'INTEGER', description: 'calidad profesional de 1 a 10, según los errores encontrados' } }, required: ['cuadros', 'errores', 'nota'] };

const small = (file, out) => new Promise((ok, no) => execFile(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', 'scale=432:-2,fps=12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-c:a', 'aac', '-b:a', '64k', out], { windowsHide: true }, (e, _o, err) => (e ? no(new Error(`ffmpeg: ${String(err).trim()}`)) : ok())));

function tidy(j, seconds = Infinity) {
  const list = (Array.isArray(j.errores) ? j.errores : []).filter((x) => x.problema && x.segundo >= 0 && x.segundo <= seconds + 0.5);
  const order = { alta: 0, media: 1, baja: 2 };
  return { nota: j.nota, errores: list.sort((a, b) => order[a.gravedad] - order[b.gravedad] || a.segundo - b.segundo).slice(0, 12) };
}

/** file: el video. copy: una versión liviana ya hecha, si existe. */
async function review(file, { seconds, copy } = {}) {
  const { key } = require('../ai/gemini').resolveApiKey();
  if (!key) throw new Error('Corvy no tiene clave de Gemini.');
  const temp = copy || path.join(os.tmpdir(), `corvy-revision-${process.pid}.mp4`);
  try {
    if (!copy) await small(file, temp);
    const data = fs.readFileSync(temp);
    if (data.length > 18e6) throw new Error('El video es muy pesado para el revisor.');
    const body = { contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'video/mp4', data: data.toString('base64') }, videoMetadata: { fps: 4 } }, { text: ASK }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 } };
    let r;
    let j;
    for (let i = 0; i < 4; i++) { // saturado: se espera un poco y se repite
      if (i) await new Promise((ok) => setTimeout(ok, i * 8000));
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(150000) });
      j = await r.json().catch(() => ({}));
      if (r.status < 500) break;
    }
    if (!r.ok) throw new Error(r.status === 429 ? 'el revisor no tiene cupo por ahora' : j.error?.message || `respondió ${r.status}`);
    return tidy(JSON.parse(j.candidates[0].content.parts.map((x) => x.text || '').join('')), seconds);
  } finally { if (!copy) fs.rmSync(temp, { force: true }); }
}

module.exports = { review, small };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const t = tidy({ nota: 6, errores: [{ segundo: 3, problema: 'b', gravedad: 'baja' }, { segundo: 9, problema: 'a', gravedad: 'alta' }, { segundo: 99, problema: 'fuera', gravedad: 'alta' }] }, 40);
    assert.deepStrictEqual(t.errores.map((x) => x.problema), ['a', 'b'], 'ordena por gravedad y descarta segundos que no existen');
    console.log('OK review.js');
  } else if (!process.argv[2] || !fs.existsSync(process.argv[2])) console.log('Uso: review.js <video.mp4>');
  else review(process.argv[2]).then((r) => console.log(JSON.stringify(r, null, 1))).catch((e) => { console.error(`Revisor: ${e.message}`); process.exit(1); });
}
