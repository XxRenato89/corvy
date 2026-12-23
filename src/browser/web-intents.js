/**
 * Corvy — Órdenes de navegador que se resuelven sin IA (0 tokens, ~1 s):
 *   "abre youtube" · "pon pantalla completa" / "sal de pantalla completa"
 *   "muéstrame videos de youtube" / "videos de gatos" · "pon un video random"
 * Pedidos compuestos ("abre youtube y busca X y ...") y preguntas van a la IA.
 * Autotest: node src/web-intents.js
 */
const SITES = {
  'youtube music': 'https://music.youtube.com/',
  youtube: 'https://www.youtube.com/',
  gmail: 'https://mail.google.com/',
  correo: 'https://mail.google.com/',
  whatsapp: 'https://web.whatsapp.com/',
  github: 'https://github.com/',
  'google drive': 'https://drive.google.com/',
  drive: 'https://drive.google.com/',
  calendario: 'https://calendar.google.com/',
  netflix: 'https://www.netflix.com/',
  spotify: 'https://open.spotify.com/'
};

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .replace(/[¿?¡!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim();

function matchWebIntent(text) {
  const t = norm(text);
  if (!t || t.length > 90) return null;
  // Preguntas ("cómo pongo pantalla completa…") no son órdenes: van a la IA.
  if (/^(como|que|por que|porque|cual|cuando|donde|sabes|puedes explicar)\b/.test(t)) return null;
  const compound = /\b(y|luego|despues|tambien)\b/.test(t);

  // Elegir videos: lista para que el usuario elija, o uno al azar mostrado antes de reproducir.
  const wantsVideos = /\bvideos?\b/.test(t);
  const random = wantsVideos && /\b(random|al azar|aleatorio|cualquiera|sorprendeme)\b/.test(t);
  const listing = wantsVideos && /\b(muestrame|muestra|mostrar|ensename|dame|lista|listame|ver|elegir|elige|escoger|opciones|voy a elegir|quiero elegir)\b/.test(t);
  const pickFromOpen = /^(abre|abreme|abrir|pon|entra a) youtube y (yo )?(voy a|quiero|dejame|me dejas) (elegir|escoger|ver)\b/.test(t);
  if (pickFromOpen || ((random || listing) && !compound)) {
    const q = t.match(/\bvideos? (?:de|sobre) (.+)$/);
    const query = q && !/^(youtube|la portada|inicio)\b/.test(q[1]) ? q[1].replace(/\b(en youtube|de youtube|random|al azar)\b/g, '').trim() : '';
    return { type: 'yt_videos', random: random && !pickFromOpen, query: query || undefined };
  }
  if (compound) return null;

  if (/\bpantalla completa\b|\bfull ?screen\b/.test(t) && !/^(?:abre|abreme|abrir|lanza|ejecuta|inicia)\b/.test(t)) {
    return { type: 'fullscreen', exit: /\b(sal|salir|salte|quita|quitar|saca|sacar|cierra|deja)\b/.test(t) };
  }

  const open = t.match(/^(?:abre|abreme|abrir|ve a|entra a|anda a|vamos a)\s+(?:el |la |mi )?(.+)$/);
  if (open && SITES[open[1]]) return { type: 'open', url: SITES[open[1]], site: open[1] };
  return null;
}

module.exports = { matchWebIntent, SITES };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(matchWebIntent('Abre YouTube'), { type: 'open', url: 'https://www.youtube.com/', site: 'youtube' });
  assert.strictEqual(matchWebIntent('abre youtube music').url, 'https://music.youtube.com/');
  assert.deepStrictEqual(matchWebIntent('ponlo en pantalla completa'), { type: 'fullscreen', exit: false });
  assert.strictEqual(matchWebIntent('sal de pantalla completa').exit, true);
  assert.deepStrictEqual(matchWebIntent('pon un video random de youtube'), { type: 'yt_videos', random: true, query: undefined });
  assert.deepStrictEqual(matchWebIntent('muéstrame videos de gatos'), { type: 'yt_videos', random: false, query: 'gatos' });
  assert.deepStrictEqual(matchWebIntent('abre youtube y voy a elegir un video'), { type: 'yt_videos', random: false, query: undefined });
  assert.strictEqual(matchWebIntent('abre youtube y busca recetas y descarga la primera'), null, 'compuesto va a la IA');
  assert.strictEqual(matchWebIntent('pon un video random y ponlo en pantalla completa'), null, 'compuesto va a la IA');
  assert.strictEqual(matchWebIntent('abre el informe de redes'), null, 'no es un sitio conocido');
  assert.strictEqual(matchWebIntent('cómo pongo pantalla completa en el juego'), null, 'pregunta, no orden');
  assert.strictEqual(matchWebIntent('¿Qué es la pantalla completa?'), null, 'pregunta con signos');
  assert.strictEqual(matchWebIntent('abre valorant en pantalla completa'), null, 'es la app, no el navegador');
  console.log('OK web-intents.js');
}
