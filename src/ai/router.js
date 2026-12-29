/**
 * Corvy — Orquestador: decide qué modelo atiende cada petición sin gastar tokens.
 *   1. classify(): reglas por palabras clave -> tipo de tarea (chat, archivos, resumen, código...).
 *   2. resolve(): tarea -> modelo según config.routing, con respaldo si el modelo no existe
 *      o si ya pasó su límite diario de tokens (config.dailyBudget).
 *   3. findFiles(): "pásame el documento X" se resuelve buscando en disco, sin IA.
 * Autotest: node src/ai/router.js
 */
const fs = require('fs');
const LOCALE = require('../locale');
const path = require('path');
const os = require('os');

const CHEAP = 'gemini-helium-low';

const TASKS = {
  chat: { label: 'Charla y preguntas rápidas', model: 'gemini-helium-low' },
  files: { label: 'Buscar y entregar archivos', model: 'gemini-helium-low' },
  pc: { label: 'Ajustes y comandos del PC', model: 'gemini-helium-low' },
  summary: { label: 'Leer y resumir documentos', model: 'gemini-helium-low' },
  media: { label: 'Audio, imágenes y adjuntos', model: 'gemini-helium-medium' },
  // Manejar el navegador (abrir, clic, escribir, formularios): muchos pasos cortos, donde pesa más la rapidez de
  // cada vuelta que razonar a fondo. En los registros, hydrogen-low tarda ~22 s por tarea y medium ~59 s.
  web: { label: 'Manejar el navegador', model: 'gemini-helium-low' },
  research: { label: 'Investigar en internet', model: 'gemini-helium-low' },
  code: { label: 'Código y proyectos', model: 'gemini-helium-medium' },
  heavy: { label: 'Análisis largo y planificación', model: 'gemini-helium-high' },
  routine: { label: 'Rutinas automáticas', model: 'gemini-helium-low' }
};

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Orden = prioridad cuando empatan. Cada regla suma puntos; gana la tarea con más.
const RULES = [
  ['heavy', /\b(analiza(lo)? a fondo|planifica|plan de|estrategia|compara (en detalle|a fondo)|informe completo|investigacion profunda|arquitectura|paso a paso detallado|evalua (todo|el proyecto))\b/, 3],
  ['media', /\b(video(s)?|youtube|instagram|reel(s)?|tiktok|shorts|mira (la|esta|el)|aprende de)\b/, 3],
  // Una foto o imagen solo es multimedia si hay que verla o hacerla: nombrarla ("¿son 10 fotos?", "sube la foto del hero") no.
  ['media', /\b(mir[ae]\w*|ve|vea[sn]?|revis\w+|analiz\w+|describ\w+|compar\w+|identific\w+|gener[ae]\w*|crea(me|r)?|haz(me)?|dibuja(me)?|edita(r|me)?|recorta\w*|que (dice|sale|aparece|hay))\b.{0,40}\b(imagen(es)?|fotos?|capturas?)\b/, 3],
  ['media', /\b(imagen(es)?|fotos?|capturas?)\b.{0,80}\b(mir[ae]\w*|vea[sn]|revis[ae]\w*|analic?[ec]\w*|analiza\w*|describ\w+)\b/, 3],
  // Navegador: va después de media, así que en un empate gana media ("mira esta foto en whatsapp").
  ['web', /\b(whatsapp|navegador|pestanas?|firebase|chrome|brave|edge|sitio( web)?|pagina( web)?|gmail|google drive|consola de|panel de|dashboard|formulario|inicia(r)? sesion|registra(te|rme|r)?|llena(lo|la)?|rellena|haz clic|clic|click|entra (a|en)|link)\b/, 3],
  // Manejar un sitio de video o red social ("abre youtube", "pon el video", "entra a instagram") es navegar, no analizar.
  ['web', /\b(abre|abrir|entra|ve a|anda a|pon(me)?|reproduce|busca(me)?|haz clic|selecciona|marca|escribe|llena|rellena|completa|inicia sesion)\b.{0,40}\b(youtube|instagram|tiktok|whatsapp|pagina|sitio|pestana|navegador|link|formulario|gmail|drive|consola|cuenta)\b/, 4],
  // Analizar el contenido sí necesita el modelo de medios.
  ['media', /\b(analiza|transcribe|resume|que (dice|sale|aparece)|describe)\b.{0,30}\b(video|audio|imagen|foto|reel|captura)\b/, 4],
  ['code', /\b(codigo|programa(r|me)?|script|funcion|bug|error de|arregla|depura|refactor|commit|repo(sitorio)?|npm|node|python|react|expo|vercel|deploy|compila|api|endpoint|html|css|javascript|typescript)\b/, 2],
  ['code', /\b(continua\s+(haciendo|con|trabajando)|sigue\s+(haciendo|con|mejorando|trabajando)|mejora\s+(todo|la\s+web|el\s+panel|el\s+proyecto)|resultado\s+profesional|haz\s+mas\s+cosas)\b/, 3],
  // Entregas (skill local): documento largo + PPT + revisión contra rúbrica.
  ['heavy', /(^|\s)\/entrega\b/, 6],
  // Forja (diseño de interfaces) necesita criterio visual y varios archivos: mismo modelo que código y sin el tope
  // de 10 min de media, aunque el pedido también nombre WhatsApp o un audio ("revisa el audio y rediseña en forja").
  ['code', /\bforja\b|\b(re)?disen(a|ar|ame|amos|emos|o)\b.{0,40}\b(interfaz|pantalla|landing|web|pagina|app|dashboard|logo)\b/, 5],
  // Mejorar o rediseñar una presentación existente: criterio visual + render + revisión por lámina (no es una charla).
  ['heavy', /\b(mejora(me|r|lo|la)?|redisen(a|ar|ame|alo|ala)|arregla(me)?|embellece|hazme mas bonit[oa]|ponle mas diseno)\b.{0,50}\b(ppt|pptx|powerpoint|presentacion|diapositivas?|laminas?|slides?)\b/, 6],
  ['research', /\b(busca en (internet|google|la web)|investiga|noticias|que se sabe de|precio de|cotiza|ultima version de|en la web)\b/, 3],
  ['summary', /\b(resume(lo|me)?|resumen|sintetiza|lee (el|la|este|esta)|de que trata|puntos clave|explicame (el|este) (documento|pdf|archivo))\b/, 5],
  ['files', /\b(pasame|mandame|enviame|entregame|necesito|dame|busca(me)?|encuentra|donde (esta|quedo)|abre)\b.{0,40}\b(archivo|documento|pdf|word|docx|excel|xlsx|ppt|pptx|presentacion|informe|foto|imagen|carpeta|zip|apk)\b/, 3],
  ['files', /\b(archivo|documento|pdf|carpeta|descargas)\b/, 1],
  ['pc', /\b(volumen|brillo|apaga|reinicia|bloquea|energia|bateria|wifi|red|proceso|cierra|instala|desinstala|captura|pantalla|portapapeles|ram|cpu|disco|espacio)\b/, 2]
];

function classify(text, { attachments = [] } = {}) {
  const t = norm(text);
  if (attachments.length) {
    const audioOrImage = attachments.some((p) => /\.(ogg|oga|mp3|m4a|wav|opus|png|jpe?g|webp|heic)$/i.test(p));
    if (audioOrImage) return 'media';
    if (!t || /\b(resume|resumen|lee|que dice|de que trata|analiza)\b/.test(t)) return 'summary';
  }
  const score = {};
  for (const [task, re, pts] of RULES) if (re.test(t)) score[task] = (score[task] || 0) + pts;
  // Peticiones muy largas suelen ser trabajo de verdad, no charla.
  if (t.length > 600) score.heavy = (score.heavy || 0) + 2;
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : 'chat';
}

// "usa neon", "usa hydrogen", "con argon high", "con opus": override explícito dentro del mensaje.
const FAMILY_WORDS = { neon: 'neon', flash: 'flash', argon: 'argon', hydrogen: 'hydrogen', hidrogeno: 'hydrogen', carbon: 'carbon', opus: 'opus', sonnet: 'sonnet', gpt: 'gpt-oss' };
function explicitModel(text, available) {
  const t = norm(text);
  const m = t.match(/\b(?:usa|usando|con|en|pasale a|delega a)\s+(?:el\s+modelo\s+)?(neon|flash|argon|hydrogen|hidrogeno|carbon|opus|sonnet|gpt)(?:\s+(low|medium|high|xhigh|bajo|medio|alto))?\b/);
  if (!m) return null;
  const fam = FAMILY_WORDS[m[1]];
  const effort = { bajo: 'low', medio: 'medium', alto: 'high' }[m[2]] || m[2] || 'medium';
  const ids = available.filter((id) => id.includes(fam));
  return ids.find((id) => id.endsWith(`-${effort}`)) || ids.find((id) => id.endsWith('-medium')) || ids[0] || null;
}

/**
 * routing: { tarea: modelId }, available: [modelIds usables], spent: { modelId: tokensHoy }, budget: { modelId: tope }
 * Devuelve { task, model, reason }.
 */
function resolve({ text = '', task = null, attachments = [], routing = {}, available = [], spent = {}, budget = {} }) {
  const usable = new Set(available);
  const forced = explicitModel(text, available);
  if (forced) return { task: task || classify(text, { attachments }), model: forced, reason: 'pedido en el mensaje' };
  const t = task || classify(text, { attachments });
  const wanted = routing[t] || TASKS[t]?.model || CHEAP;
  let model = usable.has(wanted) ? wanted : (usable.has(TASKS[t]?.model) ? TASKS[t].model : CHEAP);
  let reason = model === wanted ? 'regla' : `${wanted} no disponible`;
  const cap = Number(budget[model] || 0);
  if (cap > 0 && (spent[model] || 0) >= cap && model !== CHEAP) {
    reason = `límite diario de ${model} alcanzado`;
    model = CHEAP;
  }
  return { task: t, model, reason };
}

// ---------------------------------------------------------------------------
// Búsqueda local de archivos (0 tokens)
// ---------------------------------------------------------------------------
const STOP = new Set('resume resumeme resumelo resumen resumir sintetiza lee leeme explica explicame analiza analizame dime cuentame trata puntos clave breve corto puntos tres cinco hazme haz un una pasame mandame enviame entregame necesito dame busca buscame encuentra encuentrame donde esta quedo abre abreme el la los las un una mi mis tu de del en que por favor porfa archivo archivos documento documentos doc carpeta file sabes ese esa este esta lo me al y o con para pdf word docx excel xlsx ppt pptx presentacion informe foto imagen zip apk'.split(' '));
const EXT_HINT = { pdf: ['.pdf'], word: ['.doc', '.docx'], docx: ['.docx'], excel: ['.xls', '.xlsx', '.csv'], xlsx: ['.xlsx'], ppt: ['.ppt', '.pptx'], pptx: ['.pptx'], presentacion: ['.ppt', '.pptx', '.pdf'], foto: ['.jpg', '.jpeg', '.png', '.heic', '.webp'], imagen: ['.jpg', '.jpeg', '.png', '.webp'], zip: ['.zip', '.rar', '.7z'], apk: ['.apk'] };
const SKIP_DIRS = new Set(['node_modules', '.git', '.expo', '.next', 'dist', 'build', '.venv', '__pycache__', 'android', 'ios']);

function fileQuery(text) {
  const t = norm(text).replace(/[^a-z0-9ñ._\- ]/g, ' ');
  const words = t.split(/\s+/).filter(Boolean);
  const exts = [...new Set(words.flatMap((w) => EXT_HINT[w] || []))];
  const terms = words.filter((w) => w.length >= 2 && !STOP.has(w));
  return { terms, exts };
}

function walk(dir, depth, out, limit) {
  if (depth < 0 || out.length >= limit) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (out.length >= limit) return;
    if (e.name.startsWith('.') && e.isDirectory()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, depth - 1, out, limit); }
    else out.push(full);
  }
}

// Devuelve [{ path, score }] ordenado. Todos los términos deben aparecer en la ruta.
function findFiles(text, roots, { maxDepth = 6, limitPerRoot = 30000 } = {}) {
  const { terms, exts } = fileQuery(text);
  if (!terms.length) return [];
  const all = [];
  // Tope por carpeta: una carpeta enorme (Proyectos) no debe dejar sin revisar a las demás.
  for (const r of roots) { const part = []; walk(r, maxDepth, part, limitPerRoot); all.push(...part); }
  const hits = [];
  for (const p of new Set(all)) { // las raíces pueden solaparse (Escritorio contiene Proyectos)
    const base = norm(path.basename(p));
    const rel = norm(p);
    if (exts.length && !exts.includes(path.extname(p).toLowerCase())) continue;
    if (!terms.every((w) => rel.includes(w))) continue;
    let score = terms.filter((w) => base.includes(w)).length * 3 + terms.length;
    if (/\.(pdf|docx?|xlsx?|pptx?)$/i.test(p)) score += 1;
    // Nombre exacto ("sample_template" vs "sample_template_completado"): gana el que no tiene palabras de más.
    const stem = base.replace(/\.[^.]+$/, '');
    if (terms.includes(stem)) score += 2;
    else score -= Math.min(1, Math.max(0, stem.split(/[\s_\-.]+/).length - terms.length) * 0.25);
    let mtime = 0;
    try { mtime = fs.statSync(p).mtimeMs; } catch {}
    hits.push({ path: p, score, mtime });
  }
  return hits.sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, 8);
}

// Pedido de archivo claro ("pásame el pdf de redes") y no una orden compleja ("...y resúmelo").
function isPlainFileRequest(text) {
  const t = norm(text);
  return classify(text) === 'files' && t.length < 140 && !/\b(resum|analiz|traduc|corrig|edit|cambi|convi|compar|explic|crea|genera|escrib)/.test(t);
}

// Preguntas cortas de dato puntual que el PC responde solo (0 tokens). snap = { cpuPct, ramUsedGb, ramTotalGb, diskFreeGb, diskTotalGb, uptimeHours, ip }.
function instantAnswer(text, snap, now = new Date()) {
  const t = norm(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 70 || /\b(y (luego|despues|tambien)|ademas|por que|explica|grafico|historial|cada|avisame|recuerdame)\b/.test(t)) return null;
  const ask = (re) => re.test(t);
  if (ask(/^(que hora es|hora|dime la hora|que hora tenemos)( ahora)?$/)) return `Son las ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}.`;
  if (ask(/^(que (dia|fecha) es( hoy)?|que dia de la semana es( hoy)?|fecha( de hoy)?|que dia estamos)$/)) {
    const s = now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return `Hoy es ${s}.`;
  }
  if (!snap) return null;
  if (ask(/^(cuanta|cuanto|que tanta|cuanta memoria) ?(ram|memoria)( libre| disponible| usada| ocupada)?( tengo| hay| queda)?( ahora)?$|^(ram|memoria) (libre|disponible|usada)$|^cuanta ram (tengo|hay) (libre|disponible|usada)( ahora)?$/)) {
    const free = Math.max(0, snap.ramTotalGb - snap.ramUsedGb).toFixed(1);
    return `RAM: ${free} GB libres de ${snap.ramTotalGb} GB (${snap.ramUsedGb} GB en uso).`;
  }
  if (ask(/^(como (esta|va) (la )?cpu|uso de (la )?cpu|cpu|cuanta cpu (uso|estoy usando|hay))( ahora)?$/)) return `CPU al ${snap.cpuPct}%.`;
  if (ask(/^(cuanto )?(espacio|disco)( libre| disponible)?( (tengo|hay|queda))?( en (el )?(disco )?c)?( libre)?$|^cuanto espacio (libre )?(tengo|hay|queda)( en (el )?(disco )?c)?$/)) return `Disco C: ${snap.diskFreeGb} GB libres de ${snap.diskTotalGb} GB.`;
  if (ask(/^(cuanto tiempo lleva (encendido|prendido) (el )?pc|uptime|hace cuanto (esta|lleva) (encendido|prendido)( el pc)?)$/)) return `El PC lleva ${snap.uptimeHours} h encendido.`;
  if (snap.ip && ask(/^(cual es )?(mi )?ip( local| de tailscale)?$/)) return `IP: ${snap.ip}.`;
  return null;
}

// "¿cómo está la gráfica?", "temperatura de la gpu", "uso de la tarjeta de video": se responde con gpu.js, 0 tokens.
function isGpuQuestion(text) {
  const t = norm(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 70 || /\b(por que|como (bajo|arreglo|mejoro)|instala|actualiza|driver|overclock|compra|recomienda)\b/.test(t)) return false;
  return /\b(gpu|grafica|tarjeta (de )?(video|grafica)|radeon|rx ?570|vram)\b/.test(t)
    && /\b(como (esta|va)|uso|usa|temperatura|temp|grados|calor|caliente|ventilador(es)?|fan|rpm|vram|memoria|estado|info|que (la )?esta usando|quien (la )?usa|consumo|watts?)\b|^(gpu|grafica|vram)$/.test(t);
}

// "¿cuánta cuota me queda?", "gasto de tokens", "uso semanal": se responde con agy.js, 0 tokens.
function isQuotaQuestion(text) {
  const t = norm(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 75 || /\b(como (ahorro|reduzco|bajo)|por que|explica|optimiza)\b/.test(t)) return false;
  return /\b(cuota|tokens?|gasto semanal|uso semanal|limite semanal|limite de 5h|cuanto (he )?gastado)\b/.test(t)
    && /\b(como (va|esta|quedo)|cuant[ao]s?|queda|tengo|hay|ver|dime|estado|resumen|gasto|uso|porcentaje|pct)\b|^(cuota|tokens)$/.test(t);
}

// "¿cuánta batería tiene el celular / audífono?": se responde con devices.js, 0 tokens.
function isBatteryQuestion(text) {
  const t = norm(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 70 || /\b(por que|como (ahorro|arreglo)|carga rapida)\b/.test(t)) return false;
  return /\b(bateria|carga|porcentaje)\b/.test(t) && /\b(celular|telefono|movil|audifono|audifonos|headset|dispositivos?)\b|^bateria$/.test(t);
}

// "¿cómo va el plan?", "estado de la misión": se responde con planner.js, 0 tokens.
function isMissionQuestion(text) {
  const t = norm(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > 70) return false;
  return /^(como va (el plan|la mision|el planner)|estado del plan|estado de la mision|que planes hay|mis planes|misiones activas)$/.test(t);
}

module.exports = { TASKS, CHEAP, classify, resolve, explicitModel, findFiles, fileQuery, isPlainFileRequest, instantAnswer, isGpuQuestion, isQuotaQuestion, isBatteryQuestion, isMissionQuestion };

if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(classify('hola, cómo estás'), 'chat');
  assert.strictEqual(classify('pásame el pdf de redes'), 'files');
  assert.strictEqual(classify('resúmeme este documento'), 'summary');
  assert.strictEqual(classify('arregla el bug del script de node'), 'code');
  assert.strictEqual(classify('investiga las noticias de hoy sobre IA'), 'research');
  assert.strictEqual(classify('baja el volumen'), 'pc');
  assert.strictEqual(classify('planifica mi semana de estudio a fondo'), 'heavy');
  assert.strictEqual(classify('', { attachments: ['C:/a/nota.ogg'] }), 'media');
  assert.strictEqual(classify('', { attachments: ['C:/a/guia.pdf'] }), 'summary');
  // Pedido real del 2026-11-27: se cortó a los 10 min por quedar como media.
  assert.strictEqual(classify('Oye Corvy mira mandaron un audio al WhatsApp Necesito que lo descargues y mandaron un link cuando los descargues el audio lo transcribas y veas lo que quieren Necesito que hagamos eso para la página de arrienda tu departamento ya es una previsualización Ojalá en forja así puedo verlo en el teléfono'), 'code');
  assert.strictEqual(classify('rediseña la landing de la clínica'), 'code');
  assert.strictEqual(classify('Continua haciendo mas cosas, mejora todo, dame un resultado profesional y optimo'), 'code');
  assert.strictEqual(classify('revisa el whatsapp de ana'), 'web');
  assert.strictEqual(classify('abre youtube y pon un video de lofi'), 'web');
  assert.strictEqual(classify('entra a la consola de google cloud y crea la vm'), 'web');
  assert.strictEqual(classify('Llena el formulario de registro con mis datos'), 'web');
  assert.strictEqual(classify('analiza este video de youtube'), 'media');
  assert.strictEqual(classify('mira esta foto que me mandaron por whatsapp'), 'media', 'en empate gana media');
  assert.strictEqual(classify('', { attachments: ['C:/a/foto.png'] }), 'media');
  // Pedidos reales de la semana del 2026-12-22: nombrar una foto no es trabajo multimedia; verla o hacerla sí.
  assert.strictEqual(classify('Además figue dijo que son 10 fotos las que pedimos, es asi?'), 'chat');
  assert.strictEqual(classify('Soporte + los cambios de la foto SUV'), 'chat');
  assert.strictEqual(classify('La foto también la cambiaste en el celular, ahí usa la otra, commit y push'), 'code');
  assert.strictEqual(classify('Revisa la imagen tú, la que me mandaste'), 'media');
  assert.strictEqual(classify('nos mandaron una imagen de unos cambios, necesito que las descargues y las revises'), 'media');
  assert.strictEqual(classify('genera una imagen para la portada'), 'media');
  assert.strictEqual(resolve({ text: 'entra a gmail y busca el correo de la u', available: [TASKS.media.model, TASKS.web.model] }).model, TASKS.web.model, 'el navegador usa el modelo de web, no el de media');
  assert.strictEqual(classify('mejórame esta presentación del ramo'), 'heavy');
  assert.strictEqual(classify('rediseña el ppt de la defensa, se ve feo'), 'heavy');
  assert.strictEqual(classify('pásame la presentación de redes'), 'files');

  // Sin nombres fijos de los modelos por defecto: cambian cuando sale una familia nueva.
  const avail = [...new Set([CHEAP, TASKS.chat.model, TASKS.heavy.model, TASKS.summary.model, 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high', 'gemini-4-neon-medium'])];
  assert.strictEqual(explicitModel('hazlo con hidrógeno alto', avail), 'gemini-4-hydrogen-high');
  assert.strictEqual(explicitModel('usa hydrogen', avail), 'gemini-4-hydrogen-medium');
  assert.strictEqual(explicitModel('usa neon', avail), 'gemini-4-neon-medium');
  assert.strictEqual(explicitModel('usa carbon', avail), null, 'modelo no publicado no se fuerza');
  assert.strictEqual(resolve({ text: 'hola', available: avail }).model, TASKS.chat.model);
  assert.strictEqual(resolve({ text: 'planifica mi semana a fondo', available: avail }).model, TASKS.heavy.model);
  assert.strictEqual(resolve({ text: 'arregla el bug', available: avail, routing: { code: 'gemini-4-hydrogen-high' } }).model, 'gemini-4-hydrogen-high');
  const capped = resolve({ text: 'arregla el bug', available: avail, routing: { code: 'gemini-4-hydrogen-high' }, spent: { 'gemini-4-hydrogen-high': 500 }, budget: { 'gemini-4-hydrogen-high': 400 } });
  assert.deepStrictEqual([capped.model, /límite/.test(capped.reason)], [CHEAP, true]);
  assert.strictEqual(resolve({ text: 'resume esto', available: avail, routing: { summary: 'gemini-4-carbon-medium' } }).model, TASKS.summary.model, 'carbon no disponible: vuelve al modelo base de la tarea');

  assert.deepStrictEqual(fileQuery('Pásame el PDF de Redes II'), { terms: ['redes', 'ii'], exts: ['.pdf'] });
  assert.ok(isPlainFileRequest('necesito el documento de la tesis'));
  assert.ok(!isPlainFileRequest('pásame el pdf de redes y resúmelo'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-router-'));
  fs.mkdirSync(path.join(tmp, 'Inacap', 'Redes'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'Inacap', 'Redes', 'Guia Redes II.pdf'), 'x');
  fs.writeFileSync(path.join(tmp, 'Inacap', 'Redes', 'notas.txt'), 'x');
  fs.mkdirSync(path.join(tmp, 'node_modules', 'redes'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'node_modules', 'redes', 'redes.pdf'), 'x');
  const found = findFiles('pásame el pdf de redes', [tmp]);
  assert.deepStrictEqual(found.map((f) => path.basename(f.path)), ['Guia Redes II.pdf']);
  fs.rmSync(tmp, { recursive: true, force: true });

  const snap = { cpuPct: 30, ramUsedGb: 17.1, ramTotalGb: 24, diskFreeGb: 146, diskTotalGb: 465, uptimeHours: 5.2 };
  const at = new Date(2026, 10, 12, 23, 5);
  assert.strictEqual(instantAnswer('¿Qué hora es?', snap, at), 'Son las 23:05.');
  assert.ok(/jueves/.test(instantAnswer('que dia de la semana es?', snap, at)));
  assert.strictEqual(instantAnswer('cuanta RAM libre tengo ahora?', snap), 'RAM: 6.9 GB libres de 24 GB (17.1 GB en uso).');
  assert.strictEqual(instantAnswer('cuanto espacio libre hay en el disco C', snap), 'Disco C: 146 GB libres de 465 GB.');
  assert.strictEqual(instantAnswer('qué hora es y avísame a las 5', snap), null, 'pedido compuesto va a la IA');
  assert.strictEqual(instantAnswer('cuanta ram usa chrome', snap), null);
  assert.ok(isGpuQuestion('¿a qué temperatura está la gpu?'));
  assert.ok(isGpuQuestion('cómo va la gráfica'));
  assert.ok(isGpuQuestion('qué está usando la tarjeta de video'));
  assert.ok(!isGpuQuestion('actualiza el driver de la gpu'));
  assert.ok(!isGpuQuestion('cuál es la mejor gráfica para comprar'));
  assert.ok(isQuotaQuestion('¿cuánta cuota me queda?'));
  assert.ok(isQuotaQuestion('cómo va el gasto de tokens'));
  assert.ok(!isQuotaQuestion('cómo reduzco el gasto de tokens'));
  assert.ok(isBatteryQuestion('cuánta batería tiene el celular'));
  assert.ok(isMissionQuestion('cómo va el plan'));
  console.log('OK router.js');
}
