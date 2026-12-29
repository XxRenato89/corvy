/**
 * Corvy — Limpieza del texto que escribe el modelo, en dos versiones:
 *   cleanChatText: para el chat del panel. Quita coletillas y avisos de progreso, pero conserva el markdown.
 *   cleanPlainText: para voz, avisos, notas y resúmenes. Lo mismo y además sin marcas de formato.
 * Autotest: node src/server/reply-text.js
 */
const PROGRESS_LINE_RE = /^(?:(?:ya\s+|ahora\s+)?estoy|sigo|voy\s+a|lanc[eé]|revisando|armando|probando|comprobando|esperando|abriendo|cargando)(?![\wáéíóúñ])[^\n]{0,400}$/i;
// Gerundios que también pueden abrir una respuesta de verdad: solo cuentan como aviso si la línea no trae un resultado.
const PROGRESS_VERB_RE = /^(?:recargando|levantando|limpiando|terminando|tomando|aplicando|buscando|descargando|verificando|corriendo|ejecutando|leyendo|compilando|generando|preparando|instalando|subiendo|actualizando)(?![\wáéíóúñ])[^\n]{0,300}[.…]$/i;
const RESULT_RE = /encontr|qued[oó]|confirm|funciona|result|vi que|puedes/i;
const isProgressLine = (line) => {
  const s = line.trim();
  return !s || PROGRESS_LINE_RE.test(s) || (PROGRESS_VERB_RE.test(s) && !RESULT_RE.test(s));
};

function cleanChatText(raw) {
  let text = String(raw || '').trim();
  text = text.replace(/\n*---\s*\n*\*{0,2}Omitido[\s\S]*$/i, '');
  text = text.replace(/\n*\*{0,2}Omitido:[\s\S]*$/i, '');
  // La regla global de agy (GEMINI.md) a veces agrega la coletilla en inglés.
  text = text.replace(/\n*(?:---\s*\n*)?\*{0,2}(?:Skipped|Risk|Riesgo):\*{0,2}[\s\S]*$/i, '');
  // Nota corta pegada al final tras una línea "---" (misma regla global, otra redacción).
  text = text.replace(/\n+-{3,}\s*\n[^\n]{0,300}\s*$/, '');
  // Avisos de progreso que el modelo escribió mientras trabajaba ("Estoy probando…; te aviso apenas responda") quedan
  // pegados antes del resultado. Se quitan solo si después viene el resultado de verdad.
  const lines = text.split('\n');
  let skip = 0;
  while (skip < lines.length - 1 && isProgressLine(lines[skip])) skip++;
  if (skip > 0 && lines.slice(skip).join('\n').trim().length >= 40) text = lines.slice(skip).join('\n').trim();
  return text.replace(/\n{3,}/g, '\n\n').trim() || 'Listo.';
}

/** Quita las marcas de markdown sin tocar "C#", "*.js" ni los enlaces con #. */
function stripMarkdown(raw) {
  return String(raw || '')
    .replace(/\[([^\]\n]+)\]\(file:[^)\n]*\)/gi, '$1')
    .replace(/^[ \t]*```.*$\n?/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[^\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\w*])/gm, '$1$2')
    .replace(/`/g, '')
    .replace(/^[ \t]*[-*][ \t]+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const cleanPlainText = (raw) => stripMarkdown(cleanChatText(raw)) || 'Listo.';

module.exports = { cleanChatText, cleanPlainText, stripMarkdown };

if (require.main === module) {
  const assert = require('assert');
  const body = 'Listo, Renato. La página quedó con la foto nueva y los colores de la marca.';
  assert.strictEqual(cleanChatText(`Recargando la web local y tomando la captura.\nLevantando el servidor web local en el puerto 3000.\n\n${body}`), body);
  assert.strictEqual(cleanChatText(`Ya estoy descargando las 5 imágenes, dame un segundo.\n${body}`), body);
  assert.ok(cleanChatText(`Buscando en el código encontré dos errores.\n${body}`).startsWith('Buscando'), 'un resultado no es un aviso');
  assert.ok(cleanChatText(`Verificando esto:\n- uno\n${body}`).startsWith('Verificando'), 'un título de lista se queda');
  assert.strictEqual(cleanChatText('Revisando la página…'), 'Revisando la página…', 'sin resultado después, no se borra');
  assert.strictEqual(cleanChatText('## Hecho\n**Todo** en `a.js`\n\n**Riesgo:** nada'), '## Hecho\n**Todo** en `a.js`');
  assert.strictEqual(cleanChatText(''), 'Listo.');
  assert.strictEqual(cleanPlainText('## Hecho\n- **Todo** en `a.js`'), 'Hecho\n• Todo en a.js');
  assert.strictEqual(cleanPlainText('C# y *.js en https://a.cl/x#:~:text=hola'), 'C# y *.js en https://a.cl/x#:~:text=hola');
  assert.strictEqual(cleanPlainText('En [a.js](file:///C:/x/a.jsL3) y *ojo*'), 'En a.js y ojo');
  console.log('OK reply-text.js');
}
