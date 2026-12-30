/**
 * Corvy — Textos del video promocional como subtítulos ASS: título animado y la voz escrita palabra por palabra.
 * Van aparte del 3D: corregir un texto no obliga a dibujar la escena de nuevo.
 * Autotest: node src/promo/overlay.js
 */
const time = (t) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
const color = (hex) => `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase();
/** Aclara un color oscuro hasta que se lea sobre video. */
function bright(hex) {
  let c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  while (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 165) c = c.map((x) => Math.ceil(x + (255 - x) * 0.12));
  return `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
/** Nada del guion puede colarse como código de formato. */
const clean = (s) => String(s).replace(/\\/g, '/').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\s*\n\s*/g, ' ');

// Medidas por formato: caja del título, tamaño máximo y altura de la voz escrita.
const LAYOUT = {
  vertical: { w: 1080, h: 1920, title: 118, box: 920, x: 540, y: 270, an: 8, cap: 80, capY: 1665 },
  square: { w: 1080, h: 1080, title: 84, box: 960, x: 540, y: 60, an: 8, cap: 54, capY: 1000 },
  wide: { w: 1920, h: 1080, title: 112, box: 830, x: 130, y: 480, an: 4, cap: 58, capY: 975 }
};

/** Parte en líneas y elige la letra más grande con la que caben en 3. */
function fit(text, box, max) {
  const words = text.split(/\s+/);
  for (let size = max; ; size -= 4) {
    const chars = Math.floor(box / (size * 0.56));
    const lines = [[]];
    for (const w of words) {
      const cur = lines[lines.length - 1];
      if (cur.length && [...cur, w].join(' ').replace(/\*/g, '').length > chars) lines.push([w]);
      else cur.push(w);
    }
    const longest = Math.max(...lines.map((l) => l.join(' ').replace(/\*/g, '').length));
    if ((lines.length <= 3 && longest <= chars) || size <= 36) return { size, lines: lines.map((l) => l.join(' ')) };
  }
}

/** Grupos cortos de palabras que se leen de un vistazo; una pausa o un punto cierra el grupo. */
function groupWords(words, maxChars = 20) {
  const groups = [[]];
  for (const w of words) {
    const cur = groups[groups.length - 1];
    const prev = cur[cur.length - 1];
    if (cur.length && (cur.map((x) => x[2]).join(' ').length + 1 + w[2].length > maxChars || w[0] - prev[1] > 0.45 || /[.!?…]$/.test(prev[2]))) groups.push([w]);
    else cur.push(w);
  }
  return groups.filter((g) => g.length);
}

/** El servicio de voz entrega las palabras sin signos: se recuperan del texto original. */
function withPunctuation(words, say) {
  const tokens = say.split(/\s+/).filter(Boolean);
  const bare = (s) => s.toLocaleLowerCase('es').replace(/[^\p{L}\p{N}]/gu, '');
  let i = 0;
  return words.map(([a, b, w]) => {
    const j = tokens.findIndex((t, k) => k >= i && k < i + 4 && bare(t) === bare(w));
    if (j < 0) return [a, b, w];
    i = j + 1;
    return [a, b, tokens[j]];
  });
}

/** scenes: [{ text, say, start, end, voiceAt, words }] */
function buildAss({ format, colors, scenes, captions }) {
  const L = LAYOUT[format];
  const dark = parseInt(colors.text.slice(1, 3), 16) < 128;
  const edge = dark ? '#ffffff' : '#000000';
  const style = (name, size, outline, shadow, an) => `Style: ${name},Segoe UI Black,${size},${color(colors.text).replace('&H', '&H00').replace(/&$/, '')},&H00FFFFFF,${color(edge).replace('&H', '&H30').replace(/&$/, '')},&H90000000,0,0,0,0,100,100,0,0,1,${outline},${shadow},${an},40,40,40,1`;
  const events = [];
  const line = (from, to, name, text) => events.push(`Dialogue: 0,${time(from)},${time(to)},${name},,0,0,0,,${text}`);
  for (const s of scenes) {
    // Sobre video real, siempre blanco con borde oscuro: se lee con cualquier fondo.
    const ink = s.onVideo ? '#ffffff' : colors.text;
    const mark = s.onVideo ? bright(colors.accent) : colors.accent;
    const over = s.onVideo ? '\\3c&H000000&\\4a&H60&' : '';
    if (s.text) {
      const { size, lines } = fit(clean(s.text), L.box, L.title);
      let on = false;
      // *palabra* va en el color de la marca.
      const body = lines.map((l) => l.replace(/\*/g, () => { on = !on; return `{\\c${color(on ? mark : ink)}}`; })).join('\\N');
      const y = L.y;
      line(s.start + 0.18, s.end - 0.08, 'Titulo', `{\\an${L.an}\\c${color(ink)}${over}${over && '\\bord4\\shad3'}\\fs${size}\\move(${L.x},${y + 46},${L.x},${y},0,260)\\fad(140,140)\\fscx82\\fscy82\\t(0,210,\\fscx104\\fscy104)\\t(210,320,\\fscx100\\fscy100)}${body}`);
    }
    if (!captions || !s.words?.length) continue;
    const groups = groupWords(withPunctuation(s.words, s.say));
    groups.forEach((g, gi) => {
      const closes = Math.min(groups[gi + 1]?.[0][0] ?? g[g.length - 1][1] + 0.35, s.end - s.voiceAt);
      g.forEach((w, wi) => {
        const text = g.map((x, k) => (k === wi ? `{\\c${color(mark)}}${clean(x[2])}{\\c${color(ink)}}` : clean(x[2]))).join(' ');
        line(s.voiceAt + w[0], s.voiceAt + (g[wi + 1]?.[0] ?? closes), 'Voz', `{\\an5\\c${color(ink)}${over}\\pos(${L.w / 2},${L.capY})}${text}`);
      });
    });
  }
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${L.w}\nPlayResY: ${L.h}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${style('Titulo', L.title, dark ? 0 : 2, dark ? 0 : 3, L.an)}\n${style('Voz', L.cap, 6, 0, 5)}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${events.join('\n')}\n`;
}

module.exports = { buildAss, fit, groupWords, withPunctuation };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual([time(61.239), color('#38bdf8')], ['0:01:01.24', '&HF8BD38&']);
  assert.strictEqual(bright('#ffc247'), '#ffc247');
  assert.match(bright('#000000'), /^#[a-f][0-9a-f]{5}$/);
  assert.strictEqual(fit('Hola', 920, 118).size, 118);
  const long = fit('Arrienda tu próximo automóvil extraordinariamente fácil', 920, 118);
  assert.ok(long.lines.length <= 3 && long.size < 118 && long.lines.every((l) => l.length * long.size * 0.56 <= 920));
  const words = withPunctuation([[0, 0.3, 'Hola'], [0.4, 0.8, 'Pide'], [0.9, 1.2, 'hoy']], '¡Hola! Pide hoy.');
  assert.deepStrictEqual(words.map((w) => w[2]), ['¡Hola!', 'Pide', 'hoy.']);
  assert.deepStrictEqual(groupWords(words).map((g) => g.length), [1, 2]);
  const ass = buildAss({ format: 'vertical', colors: { text: '#ffffff', accent: '#38bdf8' }, captions: true, scenes: [{ text: 'Hoy {\\b1} *gratis*', say: '¡Hola! Pide hoy.', start: 0, end: 3, voiceAt: 0.4, words }] });
  assert.ok(!/\\b1/.test(ass) && /\{\\c&HF8BD38&\}gratis\{\\c&HFFFFFF&\}/.test(ass));
  assert.strictEqual(ass.match(/^Dialogue/gm).length, 4);
  console.log('OK overlay.js');
}
