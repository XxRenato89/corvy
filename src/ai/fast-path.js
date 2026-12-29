/**
 * Corvy — Fast-Path local (Router antes del LLM).
 * Clasifica órdenes directas de bajo riesgo con regex + diccionario de alias,
 * las ejecuta en milisegundos vía el daemon residente de Windows y responde sin despertar al LLM.
 *
 * Autotest: node src/ai/fast-path.js test
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const pcDaemon = require('../pc/pc-daemon');
const pcCache = require('../pc/pc-cache');
const launcher = require('../pc/launcher');

let DATA_DIR = path.join(__dirname, '..', '..', 'data');
const dataFile = (name) => path.join(DATA_DIR, name);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

// Pedidos que no son una orden directa (explicaciones, condiciones, pasos largos): van al flujo normal.
const MULTI_STEP_RE = /\b(antes de|cuando termines|ademas|paso a paso|explica|por que|como hago|entonces|si no|en caso de)\b|;/i;
// Preguntas ("¿cómo cierro Discord?") no se ejecutan; las órdenes corteses ("¿puedes cerrar Discord?") sí.
const QUESTION_RE = /^(?:como|que|por\s*que|porque|cuando|donde|cual(?:es)?|cuanto|quien|sabes|se\s+puede|es\s+posible|hay\s+(?:forma|manera))\b/;
// Conectores entre órdenes: "cierra discord y abre spotify", "abre chrome, luego mueve chrome al monitor 2".
const CLAUSE_SPLIT_RE = /\s*,\s*(?:y\s+)?(?:luego\s+|despu[eé]s\s+)?|\s+y\s+(?:luego|despu[eé]s)\s+|\s+(?:luego|despu[eé]s)\s+|\s+y\s+/;
const MAX_CLAUSES = 4;
// Lo que tarda o necesita un "sí" va siempre solo, no dentro de una cadena de órdenes.
const NOT_IN_SEQUENCE = new Set(['power', 'server_up', 'server_down', 'script', 'restart_corvy', 'help']);
// "esto", "esta ventana", "la actual": la última ventana en primer plano que no es de Corvy.
const ACTIVE = '@active';
const DEICTIC_RE = /^(?:esto|esta|este|eso|esa|ese|aquello|lo\s+actual|(?:esta|esa)\s+(?:ventana|app|aplicacion|pestana\s+de\s+windows)|ventana\s+(?:actual|activa)|(?:la\s+)?actual|(?:la\s+)?activa|(?:la\s+)?ventana|lo\s+que\s+(?:tengo|estoy\s+viendo)(?:\s+abierto)?)$/;
const FILE_OR_URL_RE = /\b(archivo|documento|carpeta|directorio|repo|repositorio|proyecto|pagina|sitio|pestana|tab|pdf|docx?|xlsx?|pptx?|txt|md|json|js|ts|py|url|http|www\.|\.com|\.cl|\.org|\.io|\.net)\b/i;

function cleanTarget(raw) {
  const t = String(raw || '')
    .trim()
    .replace(/^(el|la|los|las|un|una|al|a la|de|del)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  return DEICTIC_RE.test(norm(t)) ? ACTIVE : t;
}

// Números hablados: la transcripción a veces escribe "treinta" en vez de 30.
const NUM_WORDS = { cero: 0, cinco: 5, diez: 10, quince: 15, veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, 'la mitad': 50, medio: 50, minimo: 0, maximo: 100 };
const NUM_RE = `(\\d{1,3}|${Object.keys(NUM_WORDS).join('|')})`;
const toNum = (s) => Math.min(100, NUM_WORDS[s] ?? Number(s));

/**
 * Deja la orden como si se hubiera escrito: "Corvy, ¿puedes abrir Spotify, por favor?" -> "abrir Spotify".
 * Solo quita los signos de pregunta si lo que queda es una orden; "¿cómo cierro Discord?" sigue siendo una pregunta.
 */
const COURTESY_RE = /^(?:me\s+)?(?:puedes|podrias|podr[ií]as|quiero\s+que|necesito\s+que|por\s+favor)\s+/i;
function cleanOrder(raw) {
  let t = String(raw || '').trim().replace(/^(?:(?:oye|hola|hey|ok)[\s,]+)?corvy\b[\s,.:;!]*/i, '');
  t = t.replace(/^(?:y\s+)?(?:(?:ahora|tambi[eé]n)\s+)?en\s+(?:el|mi|este)\s+(?:pc|computador)\s*,?\s+(?=\p{L})/iu, '');
  // Muletillas y "en el pc" al final: "abre spotify en el pc porfa, nada más". "En el PC de X" es otro equipo y se queda.
  for (let prev = ''; prev !== t;) {
    prev = t;
    t = t.replace(/[\s,]+(?:por\s+favor|porfa(?:vor(?:cito)?|s)?|gracias|al\s?tiro|(?:y\s+)?nada\s+m[aá]s|no\s?m[aá]s|en\s+(?:el|mi|este)\s+(?:pc|computador))\s*([?.!]*)$/i, '$1');
  }
  const bare = t.replace(/^[¿¡\s]+/, '');
  if (COURTESY_RE.test(bare)) t = bare.replace(COURTESY_RE, '').replace(/[?!.\s]+$/, '');
  return t.trim();
}

// Un nombre suelto de app ("spotify", "el chrome", "visual studio"): máx. 3 palabras, sin verbos ni pronombres pegados.
const VERBISH_RE = /^(?:explic|dime|di\b|haz|hace|busc|escrib|cre[ae]|revis|muestr|ensen|lee|resum|ayud|investig|calcul|traduc|respond|contest|envi|guard|borr|instal|descarg|actualiz|arregl|cambi|agreg|quit|copi|peg|mir|ve\b|dame|pon|sub|baj)/;
function looksLikeBareName(p) {
  const n = norm(p).replace(/^(?:el|la|los|las|tambien)\s+/, '');
  const words = n.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return false;
  if (PC_VERB_RE.test(n) || VERBISH_RE.test(n)) return false;
  // "explicame", "pasalo", "dimelo": verbo con pronombre pegado.
  return !words.some((w) => w.length > 5 && /(?:ame|eme|ime|anos|enos|alo|ala|ale|elo|ela|ele)$/.test(w));
}

// "el brave de la pantalla principal", "discord del monitor 2", "chrome que está en la segunda pantalla":
// separa el nombre de la app de dónde está. monitor: 1 = principal (igual que el daemon).
const LOCATION_RE = /\s+(?:de|del|en|en\s+el|en\s+la|que\s+(?:esta|tengo|hay)\s+en(?:\s+el|\s+la)?)\s+(?:(?:la|el)\s+)?(?:(?:pantalla|monitor)\s+(principal|primari[ao]|secundari[ao]|[123]|uno|dos|tres)|(primer[ao]?|segund[ao]|tercer[ao]?|principal)\s+(?:pantalla|monitor))$/;
const LOCATION_NUM = { principal: 1, primario: 1, primaria: 1, '1': 1, uno: 1, primer: 1, primera: 1, primero: 1, secundario: 2, secundaria: 2, '2': 2, dos: 2, segunda: 2, segundo: 2, '3': 3, tres: 3, tercer: 3, tercera: 3, tercero: 3 };
function splitLocation(rawTarget) {
  const raw = String(rawTarget || '').trim().replace(/[.!?]+$/, '');
  const m = norm(raw).match(LOCATION_RE);
  if (!m) return { target: raw, monitor: null };
  // norm() no cambia el largo salvo por los acentos, que solo restan: se corta por el texto normalizado.
  const cut = norm(raw).length - m[0].length;
  return { target: raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, cut).trim(), monitor: LOCATION_NUM[m[1] || m[2]] || null };
}
const MONITOR_NAMES = { 1: 'la pantalla principal', 2: 'la pantalla 2', 3: 'la pantalla 3' };

function parseMonitorMode(rawMode) {
  const m = norm(rawMode);
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*1$|^(?:primera|principal)\s+pantalla$|^(?:monitor|pantalla)\s+principal$/.test(m)) return 'monitor1';
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*2$|^(?:segunda|secundaria)\s+pantalla$|^(?:monitor|pantalla)\s+secundari[ao]$/.test(m)) return 'monitor2';
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*3$|^(?:tercera)\s+pantalla$/.test(m)) return 'monitor3';
  if (/^(?:al\s+|a\s+la\s+)?(?:otr[oa]|siguiente)\s+(?:monitor|pantalla)$|^(?:monitor|pantalla)\s+(?:de\s+(?:al\s+)?lado|siguiente)$|^(?:la\s+)?otr[oa]$/.test(m)) return 'next';
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s+(?:donde\s+(?:esta|tengo)\s+(?:el\s+)?(?:mouse|raton|cursor)|del\s+(?:mouse|raton|cursor))$|^(?:a\s+)?donde\s+(?:esta|tengo)\s+(?:el\s+)?(?:mouse|raton|cursor)$/.test(m)) return 'mouse';
  if (/\bizquierd[ao]\b/.test(m)) return 'left';
  if (/\bderech[ao]\b/.test(m)) return 'right';
  if (/\bcentr(o|ad[ao])\b/.test(m)) return 'center';
  if (/\bmaximiz/.test(m)) return 'max';
  if (/\bminimiz/.test(m)) return 'min';
  return null;
}

// "en el PC de Juan", "en el otro computador", "en mi celular": la orden no es para este equipo.
const OTHER_PC_RE = /\ben\s+(?:el|la|mi|su|un)\s+(?:otr[oa]\s+(?:pc|equipo|computador|notebook)|(?:pc|equipo|computador|notebook)\s+de(?:l)?\s+\S+|celular|telefono)\b/;

function loadCustomScenes() {
  try {
    // Escenas propias: { "estudio": [{ "cmd": "media", "args": { "key": "mute" } }] }
    const parsed = readJsonSafe(dataFile('fast-scenes.json'), null);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  return {};
}

function matchScene(low) {
  const m = low.match(/^(?:activa|pon|inicia|modo|escena)\s+(?:el\s+)?(?:modo\s+)?(trabajo|reunion|juego|descanso|silencio)$/)
    || low.match(/^modo\s+(trabajo|reunion|juego|descanso|silencio)$/);
  if (m) return { intent: 'scene', scene: m[1] };
  const custom = loadCustomScenes();
  for (const key of Object.keys(custom)) {
    if (low === norm(key) || low === `modo ${norm(key)}`) {
      return { intent: 'scene', scene: key, customSteps: custom[key] };
    }
  }
  return null;
}

/**
 * Clasifica una orden directa de bajo riesgo.
 * Devuelve { intent, ...params } o null si debe pasar al flujo normal (LLM / otros routers).
 * Varias órdenes encadenadas ("cierra discord y abre spotify") devuelven { intent: 'sequence', steps }
 * solo si TODAS las cláusulas calzan; si una no calza, nada se ejecuta y decide el LLM.
 */
function matchFastPath(rawText) {
  const t = cleanOrder(rawText);
  if (!t || t.startsWith('/')) return null;
  const low0 = norm(t);

  // Alias aprendidos (data/fast-aliases.json): frase exacta del usuario -> orden canónica.
  // Un sitio enseñado ("aprende que mihosting significa abre cpanel.mihosting.cl") también vale con el verbo: "abre mihosting".
  const alias = lookupAlias(low0) || openAlias(low0);
  if (alias && alias !== low0) {
    const m = matchFastPath(alias);
    if (m) return { ...m, alias: true };
  }

  // Enseñar un alias: "aprende que <frase> significa <orden>" / "cuando diga <frase>, <orden>".
  const learnM = t.match(/^(?:aprende\s+que|recuerda\s+que)\s+["“]?(.{2,60}?)["”]?\s+(?:significa|es|quiere\s+decir)\s+["“]?(.{3,120}?)["”]?[.!]?$/i)
    || t.match(/^cuando\s+(?:te\s+)?diga\s+["“]?(.{2,60}?)["”]?\s*,\s*["“]?(.{3,120}?)["”]?[.!]?$/i);
  if (learnM) {
    const order = learnM[2].trim();
    const parsed = matchFastPath(order);
    if (parsed && !['learn_alias', 'needs_confirm', 'close_all'].includes(parsed.intent)) {
      return { intent: 'learn_alias', phrase: learnM[1].trim(), order };
    }
    return null;
  }

  // Listar ventanas va antes del filtro de preguntas ("¿qué ventanas están abiertas?" es una orden).
  const stripped = low0.replace(/[¿?¡!]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:que\s+ventanas\s+(?:estan|hay|tengo)\s+abiertas|lista\s+(?:las\s+)?ventanas|ventanas\s+abiertas|apps\s+abiertas)[.!]?$/.test(stripped)) {
    return { intent: 'list_windows' };
  }
  if (OTHER_PC_RE.test(stripped)) return null; // "en el PC de Ana": eso no es este equipo
  if (launcher.parse(stripped)?.kind === 'help') return { intent: 'launch', kind: 'help' };
  if (QUESTION_RE.test(stripped)) return null;
  if (MULTI_STEP_RE.test(low0)) return null;
  const clean = t.replace(/[¿?]+/g, '').trim();
  const low = norm(clean);

  // Varias órdenes encadenadas.
  if (CLAUSE_SPLIT_RE.test(low)) {
    if (clean.length > 200) return null;
    const parts = clean.split(new RegExp(CLAUSE_SPLIT_RE.source, 'i')).map((x) => x && x.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.length <= MAX_CLAUSES) {
      // "cierra discord y spotify": una cláusula sin verbo hereda el "cierra" de la anterior (solo cerrar, y nombres
      // cortos; "abre Tom y Jerry" sigue siendo una sola app).
      const steps = [];
      let lastVerb = '';
      parts.forEach((p, i) => {
        let m = p.length <= 110 ? matchSingle(p) : null;
        if (m) lastVerb = p.split(/\s+/)[0];
        else if (steps[i - 1]?.intent === 'close_app' && lastVerb && looksLikeBareName(p)) m = matchSingle(`${lastVerb} ${p}`);
        steps.push(m);
      });
      if (steps.every((m) => m && !['needs_confirm', 'list_windows', 'close_all'].includes(m.intent) && !NOT_IN_SEQUENCE.has(m.kind))) {
        return { intent: 'sequence', steps };
      }
    }
    // "abre spotify, discord y steam": al ejecutar se comprueba que existan todas; si no, decide el modelo.
    const many = clean.match(/^(?:abre|[aá]breme|abrir|lanza|inicia)\s+(.+)$/i);
    if (many && parts.length <= MAX_CLAUSES && parts.slice(1).every(looksLikeBareName)) {
      const targets = [cleanTarget(many[1].split(new RegExp(CLAUSE_SPLIT_RE.source, 'i'))[0]), ...parts.slice(1).map(cleanTarget)];
      if (targets.every((x) => x && x !== ACTIVE && !FILE_OR_URL_RE.test(norm(x)))) return { intent: 'open_many', targets };
    }
    // "googlea perros y gatos": el "y" es parte de la búsqueda, salvo que siga otra orden.
    const search = launcher.parse(clean);
    if (search?.search && !parts.slice(1).some((p) => PC_VERB_RE.test(norm(p)))) return { ...search };
    // Un "y" dentro de un nombre ("abre Tom y Jerry") puede ser una sola orden; si no, al LLM.
    if (clean.length > 110) return null;
    const single = matchSingle(clean);
    // "cierra todo menos discord y spotify" es una sola orden (y solo pide confirmación).
    return single && !['ocr_click', 'close_all'].includes(single.intent) ? null : single;
  }
  if (clean.length > 110) return null;
  return matchSingle(clean);
}

// "cierra todo", "cierra todo lo del monitor principal", "cierra todas las ventanas de la pantalla 2 menos discord":
// nunca cierra directo; arma la lista y pide confirmación (ver pendingConfirm).
const CLOSE_ALL_RE = /^(?:todo|todas?|todos)(?:\s+(?:lo|las\s+(?:ventanas|apps|aplicaciones)|los\s+(?:programas|apps)))?(?:\s+(?:que\s+(?:hay|tengo|esta|estan)\s+)?(?:de|del|en)\s+(?:(?:la|el)\s+)?(.+?))?(?:\s*,?\s*(?:menos|excepto|salvo|pero\s+no)\s+(.+))?$/;
function matchCloseAll(rawTarget) {
  const n = norm(rawTarget).replace(/[.!]+$/, '').trim();
  const m = n.match(CLOSE_ALL_RE);
  if (!m) return null;
  let monitor = null;
  if (m[1]) {
    const loc = splitLocation(`todo de ${m[1]}`);
    if (!loc.monitor || loc.target !== 'todo') return null; // "cierra todo de discord" no es "todo".
    monitor = loc.monitor;
  }
  const except = m[2] ? m[2].split(/\s*(?:,|\by\b|\bni\b)\s*/).map((x) => cleanTarget(x)).filter((x) => x && x !== ACTIVE) : [];
  const out = { intent: 'close_all' };
  if (monitor) out.monitor = monitor;
  if (except.length) out.except = except;
  return out;
}

function withMonitor(match, monitor) {
  if (monitor && match.target !== ACTIVE) match.monitor = monitor;
  return match;
}

function matchSingle(t) {
  const low = norm(t);

  // Deshacer de ventanas: "reabre lo que cerré", "devuélvela".
  if (/^(?:reabre|vuelve\s+a\s+abrir|abre\s+de\s+nuevo|abre\s+otra\s+vez)\s+(?:lo|la|el)\s+(?:que\s+)?(?:ultim[oa]\s+que\s+)?cerr(?:e|aste)(?:\s+recien)?[.!]?$|^(?:reabrela|reabrelo|deshaz\s+el\s+cierre)[.!]?$/.test(low)) {
    return { intent: 'reopen_closed' };
  }
  if (/^(?:devuelvel[oa]|regresal[oa]|vuelvel[oa]\s+a\s+(?:su\s+lugar|donde\s+estaba)|(?:vuelve\s+a\s+poner(?:l[oa])?|ponl[oa]|dejal[oa])\s+(?:donde\s+estaba|en\s+su\s+lugar)|devuelve\s+la\s+ventana(?:\s+a\s+(?:su\s+lugar|donde\s+estaba))?|deja(?:l[oa])?\s+como\s+estaba|deshaz\s+(?:el\s+)?(?:movimiento|lo\s+que\s+moviste))[.!]?$/.test(low)) {
    return { intent: 'restore_window' };
  }

  const sceneMatch = matchScene(low);
  if (sceneMatch) return sceneMatch;

  const launch = launcher.parse(t);
  if (launch) return launch;

  // 1. Nivel exacto y brillo
  const levelM = low.match(new RegExp(`^(?:pon|poner|ponme|deja|sube|subir|baja|bajar|ajusta)(?:\\s+el)?\\s+(volumen|brillo)(?:\\s+de\\s+(?:la\\s+)?pantalla)?\\s+(?:al?|en)\\s+(?:el\\s+)?${NUM_RE}\\s*(?:%|por\\s*ciento)?[.!]?$`));
  if (levelM) return { intent: levelM[1] === 'volumen' ? 'volume' : 'brightness', value: toNum(levelM[2]) };
  const brightM = low.match(new RegExp(`^(sube|subir|aumenta|baja|bajar|disminuye)(?:le)?(?:\\s+(?:el|al))?\\s+brillo(?:\\s+de\\s+(?:la\\s+)?pantalla)?(?:\\s+(?:un\\s+)?(?:poco|${NUM_RE}\\s*(?:%|por\\s*ciento)?))?[.!]?$`));
  if (brightM) return { intent: 'brightness', delta: (/^(?:sub|aum)/.test(brightM[1]) ? 1 : -1) * (brightM[2] ? toNum(brightM[2]) : 20) };
  if (/^bloquear?(?:\s+(?:el|la|mi))?\s+(?:pc|computador(?:a)?|equipo|pantalla|sesion)[.!]?$/.test(low)) return { intent: 'lock' };

  // Volumen relativo y multimedia
  const volUpM = low.match(/^(?:sube|subir|aumenta|aumentar)(?:\s+el)?\s+volumen(?:\s+(?:un\s+)?(\d+)\s*(%|veces|pasos)?)?[.!]?$/);
  if (volUpM) {
    const n = volUpM[1] ? Number(volUpM[1]) : 2;
    const steps = volUpM[2] === '%' ? Math.max(1, Math.round(n / 2)) : Math.max(1, Math.min(20, n));
    return { intent: 'media', key: 'vol_up', steps };
  }
  const volDownM = low.match(/^(?:baja|bajar|disminuye|disminuir)(?:\s+el)?\s+volumen(?:\s+(?:un\s+)?(\d+)\s*(%|veces|pasos)?)?[.!]?$/);
  if (volDownM) {
    const n = volDownM[1] ? Number(volDownM[1]) : 2;
    const steps = volDownM[2] === '%' ? Math.max(1, Math.round(n / 2)) : Math.max(1, Math.min(20, n));
    return { intent: 'media', key: 'vol_down', steps };
  }
  if (/^(?:silencia|silenciar|mutea|mutear|mute|quita\s+el\s+silencio|desmutea)(?:\s+(?:el\s+)?(?:pc|audio|sonido|volumen|microfono))?[.!]?$/.test(low)) {
    return { intent: 'media', key: 'mute', steps: 1 };
  }
  if (/^(?:pausa|pausar|pause|reanuda|reanudar|reproduce|play|pon\s+pausa)(?:\s+(?:la\s+)?(?:musica|reproduccion|cancion|video))?[.!]?$/.test(low)) {
    return { intent: 'media', key: 'play_pause', steps: 1 };
  }
  if (/^(?:siguiente|proxima|pasa\s+la)\s*(?:cancion|pista|tema)?[.!]?$/.test(low)) {
    return { intent: 'media', key: 'next', steps: 1 };
  }
  if (/^(?:anterior|vuelve\s+a\s+la\s+anterior)\s*(?:cancion|pista|tema)?[.!]?$/.test(low)) {
    return { intent: 'media', key: 'prev', steps: 1 };
  }

  // 2. Listar ventanas abiertas
  if (/^(?:que\s+ventanas\s+(?:estan|hay)\s+abiertas|lista\s+(?:las\s+)?ventanas|ventanas\s+abiertas|apps\s+abiertas)[.!]?$/.test(low)) {
    return { intent: 'list_windows' };
  }

  // 3. Mover / maximizar / minimizar ventanas
  // "pásalo / muévela / mándalo al otro monitor": el objeto es la ventana activa.
  const cliticM = low.match(/^(?:muevel[oa]|pasal[oa]|mandal[oa]|lleval[oa]|ponl[oa]|tiral[oa])\s+(?:(?:al|a\s+la|a)\s+)?(.{3,50}?)[.!]?$/);
  if (cliticM) {
    const mode = parseMonitorMode(cliticM[1]);
    if (mode) return { intent: 'move_window', target: ACTIVE, mode };
  }
  const moveM = t.match(/^(?:mueve|mover|pasa|pasar|manda|mandar|lleva|llevar|pon|poner)\s+(.{2,70}?)\s+(?:al|a\s+la)\s+(monitor\s*\d|pantalla\s*\d|(?:primera|segunda|tercera)\s+pantalla|monitor\s+principal|monitor\s+secundari[ao]|(?:otr[oa]|siguiente)\s+(?:monitor|pantalla)|(?:monitor|pantalla)\s+(?:de\s+(?:al\s+)?lado|siguiente|donde\s+(?:est[aá]|tengo)\s+(?:el\s+)?(?:mouse|rat[oó]n|cursor)|del\s+(?:mouse|rat[oó]n|cursor))|izquierd[ao]|derech[ao]|centro)[.!]?$/i);
  if (moveM) {
    const loc = splitLocation(moveM[1]);
    const target = cleanTarget(loc.target);
    const mode = parseMonitorMode(moveM[2]);
    if (target && mode && !FILE_OR_URL_RE.test(norm(target))) {
      return withMonitor({ intent: 'move_window', target, mode }, loc.monitor);
    }
  }
  const minMaxM = t.match(/^(maximiza|maximizar|minimiza|minimizar|centra|centrar)\s+(.{2,70})[.!]?$/i);
  if (minMaxM) {
    const mode = parseMonitorMode(minMaxM[1]);
    const loc = splitLocation(minMaxM[2]);
    const target = cleanTarget(loc.target);
    if (target && mode && !FILE_OR_URL_RE.test(norm(target))) {
      return withMonitor({ intent: 'move_window', target, mode }, loc.monitor);
    }
  }

  // 4. Cerrar app / ventana
  const closeM = t.match(/^(?:cierra|ci[eé]rra(?:me|nos)|cerrar(?:me)?|mata|m[aá]tame|matar|termina|terminar|fuerza\s+cierre\s+de)\s+(.{2,70})[.!]?$/i);
  if (closeM) {
    const rawTarget = closeM[1].trim();
    const force = /^(?:mata|matar|fuerza)/i.test(t);
    const all = matchCloseAll(rawTarget);
    if (all) return all;
    const loc = splitLocation(rawTarget);
    const target = cleanTarget(loc.target.replace(/^(?:la\s+ventana\s+(?:de\s+)?(?=\S)|la\s+app\s+(?:de\s+)?|el\s+programa\s+(?:de\s+)?)/i, ''));
    if (target && !FILE_OR_URL_RE.test(norm(target)) && !/\b(sesion|todo|todas|todos|reunion|llamada|tarea|grabacion|dia)\b/i.test(norm(target))) {
      return withMonitor({ intent: 'close_app', target, force }, loc.monitor);
    }
  }

  // 5. Enfocar / traer al frente app
  const focusM = t.match(/^(?:enfoca|enfocar|trae\s+al\s+frente|cambia\s+a|pon\s+en\s+primer\s+plano|ir\s+a)\s+(.{2,70})[.!]?$/i);
  if (focusM) {
    const loc = splitLocation(focusM[1]);
    const target = cleanTarget(loc.target.replace(/^(?:la\s+ventana\s+(?:de\s+)?)/i, ''));
    if (target && !FILE_OR_URL_RE.test(norm(target))) {
      return withMonitor({ intent: 'focus_app', target }, loc.monitor);
    }
  }

  // 6. Abrir app
  const openM = t.match(/^(?:abre|[aá]breme|abrir|lanza|lanzar|inicia|iniciar|ejecuta|ejecutar)\s+(.{2,40})[.!]?$/i);
  if (openM) {
    const target = cleanTarget(openM[1]
      .replace(/^(?:la\s+app\s+(?:de\s+)?|el\s+programa\s+(?:de\s+)?)/i, '')
      // "una ventana cmd visible", "otra terminal": la consola de siempre.
      .replace(/^(?:(?:un|una|otr[oa])\s+)?(?:nuev[oa]\s+)?(?:ventana\s+(?:de\s+)?)?(cmd|powershell|terminal|consola)(?:\s+(?:nuev[oa]|visible))*[.!]?$/i, '$1'));
    if (target && !FILE_OR_URL_RE.test(norm(target)) && !/\b(otra|nueva)\s+ventana\b|\bsesion\b|^(?:pip|npm|npx|git|python|node)\s/i.test(norm(target))) {
      return { intent: 'open_app', target };
    }
  }

  // 7. Clic rápido por OCR ("haz clic en X", "click en X en Discord")
  const clickM = t.match(/^(?:haz\s+clic|haz\s+click|clic|click|pulsa|presiona)\s+(?:en\s+)?(?:el\s+boton\s+)?["“]?([^"”]{2,40}?)["”]?(?:\s+en\s+(.{2,30}))?[.!]?$/i);
  if (clickM) {
    const query = clickM[1].trim();
    const target = clickM[2] ? cleanTarget(clickM[2]) : '';
    if (query && !FILE_OR_URL_RE.test(norm(query))) {
      return { intent: 'ocr_click', query, target };
    }
  }

  return null;
}

const MEDIA_LABELS = {
  vol_up: 'Volumen subido.',
  vol_down: 'Volumen bajado.',
  mute: 'Silencio alternado.',
  play_pause: 'Reproducción alternada.',
  next: 'Siguiente pista.',
  prev: 'Pista anterior.'
};

const MODE_LABELS = {
  monitor1: 'monitor 1',
  monitor2: 'monitor 2',
  monitor3: 'monitor 3',
  left: 'la izquierda',
  right: 'la derecha',
  center: 'el centro',
  max: 'maximizado',
  min: 'minimizado',
  next: 'el otro monitor',
  mouse: 'el monitor del mouse'
};

// ---------------------------------------------------------------------------
// Archivos locales (todo en data/, nada sale del PC)
// ---------------------------------------------------------------------------
function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJsonSafe(file, value) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, JSON.stringify(value, null, 2), 'utf8'); } catch {}
}
// JSONL con tope de tamaño: al pasar ~512 KB conserva la mitad más reciente.
function appendJsonl(name, obj) {
  const file = dataFile(name);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n', 'utf8');
    if (fs.statSync(file).size > 512 * 1024) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(file, lines.slice(-Math.floor(lines.length / 2)).join('\n') + '\n', 'utf8');
    }
  } catch {}
}
function readJsonl(name, limit = 500) {
  try {
    return fs.readFileSync(dataFile(name), 'utf8').split('\n').filter(Boolean).slice(-limit)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// Alias aprendidos: { "frase normalizada": "orden canónica" }.
const aliasKey = (s) => norm(s).replace(/[¿?¡!.,;:"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
function loadAliases() {
  const a = readJsonSafe(dataFile('fast-aliases.json'), {});
  return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
}
function lookupAlias(text) {
  const key = aliasKey(text);
  if (!key) return null;
  const a = loadAliases();
  return typeof a[key] === 'string' ? a[key] : null;
}
function openAlias(low) {
  const m = low.match(/^(?:abre|abreme|abrir|ve\s+a|entra\s+a)\s+(?:el\s+|la\s+)?(.{2,60})$/);
  const order = m && lookupAlias(m[1]);
  return order && /^(?:abre|abreme|abrir|ve\s+a|entra\s+a)\s/i.test(norm(order)) ? order : null;
}
function saveAlias(phrase, order) {
  const key = aliasKey(phrase);
  const parsed = matchFastPath(order);
  if (!key || key.length < 2) return { ok: false, message: 'La frase está vacía.' };
  if (!parsed || ['learn_alias', 'needs_confirm'].includes(parsed.intent)) {
    return { ok: false, message: `No reconozco "${order}" como una orden directa del PC, así que no la guardo como atajo.` };
  }
  if (matchFastPath(phrase) && !lookupAlias(phrase)) {
    return { ok: false, message: `"${phrase}" ya funciona sin atajo.` };
  }
  const a = loadAliases();
  a[key] = String(order).trim();
  writeJsonSafe(dataFile('fast-aliases.json'), a);
  return { ok: true, message: `Listo: cuando digas "${phrase}" haré "${order}" al instante, sin IA.`, phrase: key, order: a[key] };
}
function removeAlias(phrase) {
  const a = loadAliases();
  const key = aliasKey(phrase);
  if (!(key in a)) return { ok: false, message: 'Ese atajo no existe.' };
  delete a[key];
  writeJsonSafe(dataFile('fast-aliases.json'), a);
  return { ok: true, message: `Atajo "${key}" eliminado.` };
}

// Pedidos que parecían órdenes del PC pero la ruta rápida no resolvió (para proponer atajos).
const PC_VERB_RE = /^(?:abr[ei]r?|cierr[ae]|cerrar|muev[ea]|mover|pas[ae]|mand[ae]|llev[ae]|pon(?:er)?|sub[ei]r?|baj[ae]r?|silenci[ae]r?|paus[ae]r?|enfoc[ae]r?|cambia\s+a|minimiz[ae]r?|maximiz[ae]r?|centr[ae]r?|mat[ae]r?|lanz[ae]r?|inici[ae]r?|ejecut[ae]r?|reabr[ei]r?|devuelv[ea])(?:me|le|lo|la|los|las|melo|mela)?\b/;
function looksLikePcOrder(text) {
  const low = norm(cleanOrder(text));
  return low.length >= 4 && low.length <= 90 && PC_VERB_RE.test(low) && !FILE_OR_URL_RE.test(low);
}
function recordMiss(text, extra = {}) {
  if (!looksLikePcOrder(text)) return false;
  appendJsonl('fastpath-misses.jsonl', { text: String(text).slice(0, 120), ...extra });
  return true;
}
// Agrupa los fallos por frase y sugiere atajos: las más repetidas primero.
function listMisses(limit = 20) {
  const aliases = loadAliases();
  const byKey = new Map();
  for (const m of readJsonl('fastpath-misses.jsonl', 400)) {
    const key = aliasKey(m.text);
    if (!key || aliases[key]) continue;
    const prev = byKey.get(key) || { phrase: m.text, count: 0, last: m.t, resolvedAs: '' };
    prev.count += 1;
    prev.last = m.t;
    if (m.resolvedAs) prev.resolvedAs = m.resolvedAs;
    byKey.set(key, prev);
  }
  return [...byKey.values()].sort((x, y) => y.count - x.count || String(y.last).localeCompare(String(x.last))).slice(0, limit);
}

// Telemetría de latencia (A8): una línea por orden ejecutada.
function recordStat(entry) {
  appendJsonl('fastpath-stats.jsonl', entry);
}
function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function getStats({ limit = 2000 } = {}) {
  const rows = readJsonl('fastpath-stats.jsonl', limit);
  const by = {};
  for (const r of rows) {
    const k = r.intent || '?';
    (by[k] = by[k] || { intent: k, n: 0, ok: 0, ms: [], via: {} });
    by[k].n += 1;
    if (r.ok) by[k].ok += 1;
    by[k].ms.push(Number(r.ms) || 0);
    by[k].via[r.via || 'regex'] = (by[k].via[r.via || 'regex'] || 0) + 1;
  }
  const intents = Object.values(by).map((x) => ({ intent: x.intent, n: x.n, okRate: x.n ? Math.round((x.ok / x.n) * 100) : 0, p50: percentile(x.ms, 50), p95: percentile(x.ms, 95), via: x.via }))
    .sort((a, b) => b.n - a.n);
  const all = rows.map((r) => Number(r.ms) || 0);
  return { total: rows.length, p50: percentile(all, 50), p95: percentile(all, 95), targetMs: 150, intents, local: localState() };
}

// Deshacer de ventanas (A6): antes de mover o cerrar se guarda cómo estaba la ventana.
function recordWindowUndo(kind, win) {
  if (!win) return;
  const list = readJsonSafe(dataFile('window-undo.json'), []);
  const arr = Array.isArray(list) ? list : [];
  arr.push({ kind, t: new Date().toISOString(), pid: win.pid, hwnd: win.hwnd, process: win.process, exe: win.exe || '', title: String(win.title || '').slice(0, 120), x: win.x, y: win.y, w: win.w, h: win.h, monitor: win.monitor, maximized: Boolean(win.maximized) });
  writeJsonSafe(dataFile('window-undo.json'), arr.slice(-20));
}
function lastWindowUndo(kind) {
  const list = readJsonSafe(dataFile('window-undo.json'), []);
  return (Array.isArray(list) ? list : []).filter((e) => e.kind === kind).pop() || null;
}

// Resuelve el objetivo: "@active" = última ventana en primer plano que no es de Corvy (daemon).
async function resolveWindow(target, monitor = null) {
  if (target === ACTIVE) {
    const r = await pcDaemon.call('foreground').catch(() => ({ ok: false }));
    return r && r.ok && r.window ? r.window : null;
  }
  return pcCache.findWindow(target, monitor ? { monitor } : {});
}

// "No encontré X": si pidió un monitor y la app está en otro, se lo dice en vez de un no rotundo.
async function notFoundMessage(match, action) {
  const name = match.target === ACTIVE ? 'esto' : match.target;
  if (match.monitor) {
    const elsewhere = await pcCache.findWindow(match.target, { refresh: false }).catch(() => null);
    if (elsewhere) return `No encontré "${name}" en ${MONITOR_NAMES[match.monitor] || `la pantalla ${match.monitor}`}; está en ${MONITOR_NAMES[elsewhere.monitor] || `la pantalla ${elsewhere.monitor}`}.`;
    return `No encontré "${name}" abierto en ${MONITOR_NAMES[match.monitor] || `la pantalla ${match.monitor}`}.`;
  }
  return action === 'close' ? `No encontré ninguna ventana o proceso abierto para "${name}".` : `No encontré "${name}" abierto.`;
}

// Cómo nombrar lo encontrado: "brave (YouTube)" si calzó por título, "spotify (quisiste decir spotfy)" no hace falta.
function winLabel(win) {
  if (!win) return '';
  if (win.matchedBy === 'title' && win.title) {
    const short = String(win.title).replace(/\s+[-–—]\s+[^-–—]*$/, '').slice(0, 50);
    return `${win.process} (${short})`;
  }
  return win.process;
}

// "cierra youtube" con YouTube en una pestaña: se cierra esa pestaña, no el navegador entero con las demás.
async function findTabFor(target, win) {
  const tabs = await pcCache.getBrowserTabs();
  if (!tabs.length) return null;
  const term = norm(win?.term || target);
  const terms = new Set([term, ...pcCache.expandQueryTerms(target)]);
  const hits = (tab) => [...terms].some((x) => x.length >= 2 && (norm(tab.title).includes(x) || norm(tab.url).includes(x.replace(/\s+/g, ''))));
  if (win) {
    // La ventana muestra el título de su pestaña activa.
    const wt = norm(win.title);
    return tabs.find((tab) => tab.active && tab.title && wt.startsWith(norm(tab.title)) && hits(tab)) || null;
  }
  return tabs.find(hits) || null;
}
// Corvy y el escritorio ("Program Manager" es el escritorio de Windows) nunca entran en "cierra todo".
const CLOSE_ALL_SKIP_RE = /^(?:corvy.*|node|electron|textinputhost|shellexperiencehost|searchhost|startmenuexperiencehost|applicationframehost|systemsettings_?broker|lockapp)$/;
const isDesktopShell = (w) => norm(w.process) === 'explorer' && /^(?:program manager|)$/.test(norm(w.title));
// Las terminales suelen tener algo corriendo (un servidor, Claude Code): quedan fuera salvo que las nombres.
const TERMINAL_RE = /^(?:cmd|powershell|pwsh|windowsterminal|wt|conhost|openconsole|wezterm-gui|alacritty|mintty|bash|wsl)$/;

// Confirmaciones pendientes por chat (2 min): "sí" cierra la lista que se mostró, no la que haya en ese momento.
const CONFIRM_TTL_MS = 2 * 60 * 1000;
const pendingConfirms = new Map();
function setPendingConfirm(chatId, data) {
  pendingConfirms.set(String(chatId || 'global'), { ...data, expires: Date.now() + CONFIRM_TTL_MS });
}
function takePendingConfirm(chatId) {
  const key = String(chatId || 'global');
  const p = pendingConfirms.get(key);
  pendingConfirms.delete(key);
  return p && p.expires > Date.now() ? p : null;
}
const CONFIRM_YES_RE = /^(?:si|sip|sii+|dale|ok|okay|confirmo|confirmado|hazlo|adelante|de\s+una|ya|claro|apagal[oa]|reinicial[oa]|suspendel[oa]|cierralas|cierralos|cierra(?:las|los)?(?:\s+todas?)?)(?:\s*,?\s*(?:si|dale|cierralas|cierralos|apagal[oa]|reinicial[oa]|suspendel[oa]|todas?|por\s+favor|porfa))*[.!]*$/;
const CONFIRM_NO_RE = /^(?:no|nop|nada|cancela(?:r|lo)?|dejalo|deja(?:las|los)?|mejor\s+no|olvidalo|no\s+(?:las\s+)?cierres)(?:\s*,?\s*(?:gracias|mejor\s+no|cancela|por\s+favor|porfa))*[.!]*$/;

/**
 * Si este chat tiene una confirmación pendiente y el texto la responde, la ejecuta o la cancela.
 * Devuelve null si no había nada pendiente o si el texto es otra cosa (entonces la pendiente se descarta).
 */
async function resolvePendingConfirm(chatId, text) {
  const key = String(chatId || 'global');
  if (!pendingConfirms.has(key)) return null;
  const n = norm(cleanOrder(text)).replace(/[¿?¡]+/g, '').trim();
  const yes = CONFIRM_YES_RE.test(n);
  const no = !yes && CONFIRM_NO_RE.test(n);
  // Cualquier otro mensaje cancela la pendiente: un "sí" de más tarde no debe cerrar nada.
  const pending = takePendingConfirm(chatId);
  if (!yes && !no) return null;
  if (!pending) return yes ? { ok: false, action: 'pc.confirm:expired', message: 'La confirmación ya venció (2 min). Pídemelo de nuevo y te muestro la lista actualizada.' } : null;
  if (pending.kind === 'power') return no ? { ok: true, action: 'pc.power:no', message: 'Listo, lo dejo encendido.' } : launcher.doPower(pending.order);
  if (no) return { ok: true, action: 'pc.close_all:cancel', message: 'Listo, no cerré nada.' };
  if (pending.kind !== 'close_all') return null;
  const live = await pcCache.getWindows({ maxAgeMs: 0 });
  const closed = [], waiting = [], failed = [];
  for (const w of pending.windows) {
    // Solo si sigue siendo la misma ventana (mismo hwnd y pid): no se cierra algo nuevo que tomó su lugar.
    if (!live.some((x) => x.hwnd === w.hwnd && x.pid === w.pid)) continue;
    recordWindowUndo('close', live.find((x) => x.hwnd === w.hwnd));
    const r = await pcDaemon.close({ pid: w.pid, hwnd: w.hwnd, force: false }).catch((e) => ({ ok: false, error: e.message }));
    if (r.pending) waiting.push(w.process);
    else if (r.ok) closed.push(w.process);
    else failed.push(w.process);
  }
  pcCache.invalidateWindows();
  const parts = [closed.length ? `Cerré ${closed.length}: ${closed.join(', ')}.` : 'No cerré ninguna ventana.'];
  if (waiting.length) parts.push(`Siguen abiertas porque piden guardar: ${waiting.join(', ')}. Revísalas en pantalla.`);
  if (failed.length) parts.push(`No pude cerrar: ${failed.join(', ')}.`);
  return { ok: !failed.length, action: 'pc.close_all', message: parts.join('\n') };
}

const NO_ACTIVE_MSG = 'No sé cuál es "esto": no encontré una ventana activa reciente que no sea de Corvy. Dime el nombre de la app (por ejemplo "cierra discord").';

// Pantalla integrada de un portátil: no usa DDC/CI, el brillo va por WMI.
function laptopBrightness({ value, delta = 0 }) {
  const set = value === undefined ? `[Math]::Max(0,[Math]::Min(100,$b.CurrentBrightness+(${Number(delta)})))` : String(Number(value));
  const ps = `$ErrorActionPreference='Stop';$b=Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness|Select-Object -First 1;$v=${set};$m=Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods|Select-Object -First 1;$null=Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0;Brightness=[byte]$v};$v`;
  return new Promise((resolve) => {
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 6000 }, (e, out) => {
      const n = parseInt(out, 10);
      resolve(e || Number.isNaN(n) ? [] : [n]);
    });
  });
}

async function executeFastPath(match) {
  if (!match) return null;

  switch (match.intent) {
    case 'media': {
      const r = await pcDaemon.media(match.key, match.steps || 1);
      if (!r.ok) return { ok: false, message: r.error || 'No pude enviar la tecla multimedia.' };
      return { ok: true, action: `pc.media:${match.key}`, message: MEDIA_LABELS[match.key] || 'Listo.' };
    }

    case 'volume': {
      const r = await pcDaemon.volume({ value: match.value });
      return r.ok ? { ok: true, action: 'pc.volume', message: `Volumen al ${r.level}%.` } : { ok: false, message: r.error || 'No pude cambiar el volumen.' };
    }

    case 'brightness': {
      const args = match.delta === undefined ? { value: match.value } : { delta: match.delta };
      let levels = (await pcDaemon.brightness(args).catch(() => ({}))).levels || [];
      if (!levels.length) levels = await laptopBrightness(args);
      return levels.length
        ? { ok: true, action: 'pc.brightness', message: `Brillo al ${levels[0]}%.` }
        : { ok: false, action: 'pc.brightness:no', message: 'Este monitor no permite cambiar el brillo desde el PC. Revisa si tiene DDC/CI en su menú.' };
    }

    case 'lock': {
      const r = await pcDaemon.powerLock();
      return r.ok ? { ok: true, action: 'pc.lock', message: 'PC bloqueado.' } : { ok: false, message: r.error || 'No pude bloquear el PC.' };
    }

    case 'list_windows': {
      const wins = await pcCache.getWindows({ maxAgeMs: 1000 });
      if (!wins.length) return { ok: true, action: 'pc.windows', message: 'No hay ventanas visibles abiertas.' };
      const lines = wins.slice(0, 15).map((w) => `• ${w.process} (M${w.monitor}): ${w.title}`);
      return { ok: true, action: 'pc.windows', message: `Ventanas abiertas (${wins.length}):\n${lines.join('\n')}` };
    }

    case 'close_app': {
      const win = await resolveWindow(match.target, match.monitor);
      if (match.target === ACTIVE && !win) return { ok: false, notFound: true, action: 'pc.close', message: NO_ACTIVE_MSG };
      if (match.monitor && !win) return { ok: false, notFound: true, action: 'pc.close', message: await notFoundMessage(match, 'close') };
      // Un sitio dentro del navegador ("cierra youtube"): solo su pestaña.
      if (match.target !== ACTIVE && !match.force && (!win || (win.matchedBy === 'title' && pcCache.isBrowserProcess(win.process)))) {
        const tab = await findTabFor(match.target, win).catch(() => null);
        if (tab) {
          const rt = await pcCache.closeBrowserTab(tab.id);
          pcCache.invalidateWindows();
          if (rt.ok) return { ok: true, action: 'pc.close:tab', message: `Cerré la pestaña "${String(tab.title).slice(0, 60)}"${win ? ` en ${win.process}` : ''}.` };
        }
      }
      if (win) recordWindowUndo('close', win);
      const r = await pcDaemon.close(
        win ? { pid: win.pid, hwnd: win.hwnd, force: !!match.force } : { query: match.target, force: !!match.force }
      );
      pcCache.invalidateWindows();
      const label = win ? winLabel(win) : (r.process || match.target);
      if (r.pending) {
        // WM_CLOSE no bastó: la app sigue abierta (casi siempre pregunta "¿Guardar cambios?").
        return { ok: false, pending: true, action: 'pc.close:pending', message: `${label} sigue abierto: está pidiendo confirmar (¿guardar cambios?). Revísalo en pantalla; si quieres cerrarlo sin guardar, dime "mata ${label}".` };
      }
      if (!r.ok) {
        return { ok: false, notFound: true, action: 'pc.close', message: await notFoundMessage(match, 'close') };
      }
      return { ok: true, action: 'pc.close', message: `Cerré ${label}${r.forced ? ' (forzado)' : ''}.` };
    }

    case 'focus_app': {
      const win = await resolveWindow(match.target, match.monitor);
      if (!win) {
        if (match.target === ACTIVE) return { ok: false, notFound: true, action: 'pc.focus', message: NO_ACTIVE_MSG };
        return { ok: false, notFound: true, action: 'pc.focus', message: await notFoundMessage(match, 'focus') };
      }
      const r = await pcDaemon.focus({ pid: win.pid, hwnd: win.hwnd });
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.focus', message: r.error || `No pude enfocar ${win.process}.` };
      return { ok: true, action: 'pc.focus', message: `Enfoqué ${win.process}${win.title ? ` (${win.title.slice(0, 40)})` : ''}.` };
    }

    case 'move_window': {
      const win = await resolveWindow(match.target, match.monitor);
      if (!win) {
        if (match.target === ACTIVE) return { ok: false, notFound: true, action: 'pc.move', message: NO_ACTIVE_MSG };
        return { ok: false, notFound: true, action: 'pc.move', message: await notFoundMessage(match, 'move') };
      }
      recordWindowUndo('move', win);
      const r = await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: match.mode });
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.move', message: r.error || `No pude mover ${win.process}.` };
      return { ok: true, action: 'pc.move', message: `Moví ${winLabel(win)} a ${MODE_LABELS[match.mode] || match.mode}.` };
    }

    case 'open_app': {
      const openWin = await pcCache.findWindow(match.target, { refresh: false });
      const app = await pcCache.findApp(match.target);
      if (!app && openWin) {
        const r = await pcDaemon.focus({ pid: openWin.pid, hwnd: openWin.hwnd });
        pcCache.invalidateWindows();
        if (r.ok) return { ok: true, action: 'pc.focus', message: `${openWin.process} ya estaba abierto; lo traje al frente.` };
      }
      // Un sitio conocido ("abre render") gana a una app que solo se parece.
      const site = (!app || app.score < 80) && launcher.siteUrl(match.target);
      if (site) return launcher.execute({ kind: 'url', url: site, name: match.target });
      if (!app) {
        // Si no está en el índice de apps, dejamos que el flujo normal/LLM decida (podría ser un sitio web o comando).
        return null;
      }
      const r = await pcDaemon.launch(app.target);
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.launch', message: r.error || `No pude abrir ${app.name}.` };
      return { ok: true, action: 'pc.launch', message: `Abrí ${app.name}.` };
    }

    case 'open_many': {
      const found = [];
      for (const target of match.targets) {
        const app = await pcCache.findApp(target);
        const url = (!app || app.score < 80) && launcher.siteUrl(target);
        if (!url && !(app && app.score >= 70)) return null; // falta una: no abre nada a medias
        found.push({ app, url, target });
      }
      const opened = [], failed = [];
      for (const x of found) {
        const r = x.url ? await launcher.execute({ kind: 'url', url: x.url, name: x.target }) : await pcDaemon.launch(x.app.target);
        (r.ok ? opened : failed).push(x.url ? x.target : x.app.name);
      }
      pcCache.invalidateWindows();
      return { ok: !failed.length, action: 'pc.launch:many', message: [opened.length ? `Abrí ${opened.join(', ')}.` : '', failed.length ? `No pude abrir ${failed.join(', ')}.` : ''].filter(Boolean).join(' ') };
    }

    case 'launch': {
      const ready = match.resolved ? match : await launcher.resolve(match);
      if (!ready) return null;
      const r = await launcher.execute(ready);
      pcCache.invalidateWindows();
      if (r?.confirm) setPendingConfirm(match.chatId, r.confirm);
      return r;
    }

    case 'ocr_click': {
      const r = await pcDaemon.ocrClick({ query: match.query, target: match.target || '' });
      if (!r.ok) return { ok: false, action: 'pc.ocr.click', message: r.error || `No encontré "${match.query}" en pantalla.` };
      return { ok: true, action: 'pc.ocr.click', message: `Hice clic en "${r.matched || match.query}" (${r.x}, ${r.y}).` };
    }

    case 'scene': {
      let steps = Array.isArray(match.customSteps) ? match.customSteps : null;
      if (!steps) {
        if (match.scene === 'reunion') {
          steps = [
            { cmd: 'media', args: { key: 'mute', steps: 1 } }
          ];
        } else if (match.scene === 'descanso') {
          steps = [
            { cmd: 'power_screen_off', args: {} }
          ];
        } else if (match.scene === 'trabajo') {
          const codeApp = await pcCache.findApp('vscode');
          steps = [];
          if (codeApp) steps.push({ cmd: 'launch', args: { target: codeApp.target } });
          steps.push({ cmd: 'focus', args: { query: 'code' } });
        } else if (match.scene === 'juego') {
          const steamApp = await pcCache.findApp('steam');
          steps = [];
          if (steamApp) steps.push({ cmd: 'launch', args: { target: steamApp.target } });
        } else if (match.scene === 'silencio') {
          steps = [{ cmd: 'media', args: { key: 'mute', steps: 1 } }];
        }
      }
      if (!steps || !steps.length) return null;
      const r = await pcDaemon.composite(steps, false);
      pcCache.invalidateWindows();
      return {
        ok: !!r.ok,
        action: `pc.scene:${match.scene}`,
        message: `Escena "${match.scene}" ejecutada (${steps.length} paso(s)).`
      };
    }

    case 'close_all': {
      let wins = await pcCache.getWindows({ maxAgeMs: 0 });
      if (match.monitor) wins = wins.filter((w) => Number(w.monitor) === Number(match.monitor));
      const keep = [];
      for (const ex of match.except || []) {
        const hit = await pcCache.findWindow(ex, { refresh: false, ...(match.monitor ? { monitor: match.monitor } : {}) });
        if (hit) keep.push(hit.process);
      }
      const keepSet = new Set(keep.map(norm));
      const terminals = wins.filter((w) => TERMINAL_RE.test(norm(w.process)) && !keepSet.has(norm(w.process)));
      const list = wins.filter((w) => !keepSet.has(norm(w.process)) && !CLOSE_ALL_SKIP_RE.test(norm(w.process)) && !isDesktopShell(w) && !TERMINAL_RE.test(norm(w.process)));
      const where = match.monitor ? ` en ${MONITOR_NAMES[match.monitor] || `la pantalla ${match.monitor}`}` : '';
      const termNote = terminals.length ? `\nNo toco ${terminals.length === 1 ? 'la terminal' : `las ${terminals.length} terminales`} (${[...new Set(terminals.map((w) => w.process))].join(', ')}): ${terminals.length === 1 ? 'puede tener algo corriendo. Si quieres cerrarla' : 'pueden tener algo corriendo. Si quieres cerrarlas'}, dímelo aparte.` : '';
      if (!list.length) return { ok: true, action: 'pc.close_all:none', message: `No hay ventanas que cerrar${where}.${termNote}` };
      setPendingConfirm(match.chatId, { kind: 'close_all', windows: list.map((w) => ({ hwnd: w.hwnd, pid: w.pid, process: w.process, title: String(w.title || '').slice(0, 80) })) });
      const lines = list.slice(0, 15).map((w) => `• ${w.process}${w.title && norm(w.title) !== norm(w.process) ? `: ${String(w.title).slice(0, 60)}` : ''}`);
      const more = list.length > 15 ? `\n• …y ${list.length - 15} más` : '';
      const kept = keep.length ? `\nDejo abierto: ${[...new Set(keep)].join(', ')}.` : '';
      return { ok: true, pending: true, action: 'pc.close_all:confirm', message: `Voy a cerrar ${list.length} ventana(s)${where}:\n${lines.join('\n')}${more}${kept}${termNote}\nLo que no esté guardado se puede perder. ¿Las cierro? Responde "sí" o "no" (o "cierra todo menos X").` };
    }

    case 'needs_confirm':
      return { ok: false, action: 'pc.confirm', message: match.message || 'Eso necesita tu confirmación.' };

    case 'learn_alias': {
      const r = saveAlias(match.phrase, match.order);
      return { ok: r.ok, action: 'fastpath.alias', message: r.message };
    }

    case 'reopen_closed': {
      const last = lastWindowUndo('close');
      if (!last || !last.exe) return { ok: false, action: 'pc.reopen', message: 'No tengo registro de una app cerrada por mí para volver a abrir.' };
      const r = await pcDaemon.launch(last.exe);
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.reopen', message: r.error || `No pude volver a abrir ${last.process}.` };
      return { ok: true, action: 'pc.reopen', message: `Volví a abrir ${last.process}. Ojo: lo que no estaba guardado no se recupera.` };
    }

    case 'restore_window': {
      const last = lastWindowUndo('move');
      if (!last) return { ok: false, action: 'pc.restore', message: 'No tengo registro de una ventana que haya movido.' };
      const wins = await pcCache.getWindows({ force: true });
      const win = wins.find((w) => w.hwnd === last.hwnd) || wins.find((w) => w.pid === last.pid) || wins.find((w) => norm(w.process) === norm(last.process));
      if (!win) return { ok: false, notFound: true, action: 'pc.restore', message: `${last.process} ya no está abierto.` };
      let r = await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: `${last.x},${last.y},${last.w},${last.h}` });
      if (r.ok && last.maximized) r = await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: 'max' });
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.restore', message: r.error || `No pude devolver ${win.process}.` };
      return { ok: true, action: 'pc.restore', message: `Devolví ${win.process} a donde estaba.` };
    }

    case 'sequence': {
      const msgs = [];
      const steps = [];
      // Primero se comprueba que todo exista: si algo no calza, no se hace nada a medias.
      for (const step of match.steps || []) {
        if (step.intent !== 'launch') { steps.push(step); continue; }
        const ready = await launcher.resolve(step);
        if (!ready) return null;
        steps.push({ ...ready, resolved: true });
      }
      for (const step of steps) {
        const r = await executeFastPath(step);
        if (!r) return msgs.length ? { ok: false, action: 'pc.sequence', message: `${msgs.join('\n')}\nNo pude seguir con el resto.` } : null;
        msgs.push(r.message);
        if (!r.ok) return { ok: false, action: 'pc.sequence', message: `${msgs.join('\n')}\nMe detuve ahí; no ejecuté lo que seguía.` };
      }
      return { ok: true, action: 'pc.sequence', message: msgs.join('\n') };
    }

    default:
      return null;
  }
}

const LOCAL_OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const LOCAL_FAST_MODEL = process.env.CORVY_LOCAL_FAST_MODEL || 'qwen2.5:1.5b';
const LOCAL_KEEP_ALIVE = process.env.CORVY_LOCAL_KEEP_ALIVE || '2h';
const LOCAL_TIMEOUT_MS = 800;
const local = { warm: false, warming: null, available: null, lastError: '', warnedAt: 0, okCount: 0, failCount: 0 };
const localState = () => ({ model: LOCAL_FAST_MODEL, warm: local.warm, available: local.available, lastError: local.lastError, ok: local.okCount, fail: local.failCount });

function warnLocalUnavailableOnce(reason) {
  if (local.warnedAt) return;
  local.warnedAt = Date.now();
  // Un solo aviso por semana aunque Corvy se reinicie.
  const flag = readJsonSafe(dataFile('fastpath-local-warned.json'), {});
  if (flag.at && Date.now() - Date.parse(flag.at) < 7 * 864e5) return;
  writeJsonSafe(dataFile('fastpath-local-warned.json'), { at: new Date().toISOString(), reason: String(reason || '').slice(0, 120) });
  try {
    require('../notifications/notify').add('system', 'Ruta rápida: modelo local no disponible',
      `Las órdenes cortas que no entiendo al instante van a la nube. Para resolverlas sin internet ni cuota, abre Ollama y descarga ${LOCAL_FAST_MODEL} (ollama pull ${LOCAL_FAST_MODEL}). Detalle: ${String(reason || '').slice(0, 120)}`);
  } catch {}
}

/** Precalienta el modelo local (lo carga en memoria con keep_alive alto). Se llama al iniciar Corvy. */
function warmLocalModel({ timeoutMs = 60000 } = {}) {
  if (local.warm) return Promise.resolve(true);
  if (local.warming) return local.warming;
  local.warming = (async () => {
    try {
      const r = await fetch(`${LOCAL_OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: LOCAL_FAST_MODEL, prompt: '', keep_alive: LOCAL_KEEP_ALIVE, stream: false }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!r.ok) throw new Error(`Ollama respondió ${r.status}${r.status === 404 ? ' (modelo no descargado)' : ''}`);
      local.warm = true;
      local.available = true;
      return true;
    } catch (e) {
      local.available = false;
      local.lastError = e.message;
      warnLocalUnavailableOnce(e.message);
      return false;
    } finally {
      local.warming = null;
    }
  })();
  return local.warming;
}

const LOCAL_INTENTS = new Set(['close_app', 'open_app', 'focus_app', 'move_window', 'media', 'volume', 'brightness', 'list_windows']);
const LOCAL_MODES = new Set(['monitor1', 'monitor2', 'monitor3', 'left', 'right', 'center', 'max', 'min', 'next', 'mouse']);
const LOCAL_MEDIA = new Set(['vol_up', 'vol_down', 'mute', 'play_pause', 'next', 'prev']);

/**
 * Valida la salida del modelo local contra un esquema cerrado. Devuelve el intent limpio o null (nunca ejecuta algo dudoso).
 * wins: ventanas abiertas; el target de cerrar/enfocar/mover debe calzar con una de ellas (o ser la ventana activa).
 */
function validateLocalIntent(parsed, wins = []) {
  if (!parsed || typeof parsed !== 'object' || !LOCAL_INTENTS.has(parsed.intent)) return null;
  const out = { intent: parsed.intent };
  if (parsed.intent === 'list_windows') return out;
  if (parsed.intent === 'media') {
    if (!LOCAL_MEDIA.has(parsed.key)) return null;
    const steps = Number(parsed.steps ?? 1);
    if (!Number.isInteger(steps) || steps < 1 || steps > 20) return null;
    return { ...out, key: parsed.key, steps };
  }
  if (parsed.intent === 'volume' || parsed.intent === 'brightness') {
    const v = Number(parsed.value);
    if (!Number.isFinite(v) || v < 0 || v > 100) return null;
    return { ...out, value: Math.round(v) };
  }
  let target = String(parsed.target || '').trim();
  if (DEICTIC_RE.test(norm(target)) || target === ACTIVE) target = ACTIVE;
  if (target !== ACTIVE && (target.length < 2 || target.length > 40 || FILE_OR_URL_RE.test(norm(target)))) return null;
  if (['close_app', 'focus_app', 'move_window'].includes(parsed.intent) && target !== ACTIVE) {
    const tn = norm(target);
    const hit = wins.some((w) => norm(w.process) === tn || norm(w.process).includes(tn) || norm(w.title).includes(tn));
    if (!hit) return null;
  }
  if (parsed.intent === 'move_window') {
    if (!LOCAL_MODES.has(parsed.mode)) return null;
    return { ...out, target, mode: parsed.mode };
  }
  if (parsed.intent === 'close_app') return { ...out, target, force: false };
  return { ...out, target };
}

/**
 * Segundo escalón local (0 tokens de nube): si el regex no calzó pero la orden es corta,
 * la clasifica un modelo local en Ollama (< 800 ms con el modelo caliente) con las ventanas abiertas como contexto.
 */
async function classifyAmbiguousLocal(text, { wins = null, fetchImpl = fetch } = {}) {
  const t = String(text || '').trim();
  if (!t || t.length > 90 || MULTI_STEP_RE.test(norm(t)) || QUESTION_RE.test(norm(t).replace(/^[¿¡\s]+/, '')) || OTHER_PC_RE.test(norm(t))) return null;
  if (local.available === false && !local.warming && Date.now() - local.warnedAt < 10 * 60 * 1000 && fetchImpl === fetch) return null;
  if (!local.warm && fetchImpl === fetch) { warmLocalModel().catch(() => {}); return null; }
  const t0 = Date.now();
  let windows = wins;
  if (!windows) windows = await pcCache.getWindows({ maxAgeMs: 5000 }).catch(() => []);
  const active = fetchImpl === fetch ? await pcDaemon.call('foreground').catch(() => null) : null;
  const winLines = (windows || []).slice(0, 15).map((w) => `- ${w.process}: ${String(w.title || '').slice(0, 50)}`).join('\n');
  const prompt = [
    'Clasifica esta orden corta de PC. Responde SOLO un JSON válido o null.',
    'Intents: {"intent":"close_app","target":"app"} | {"intent":"open_app","target":"app"} | {"intent":"focus_app","target":"app"} | {"intent":"move_window","target":"app","mode":"monitor1|monitor2|monitor3|left|right|center|max|min|next|mouse"} | {"intent":"media","key":"vol_up|vol_down|mute|play_pause|next|prev","steps":1} | {"intent":"volume","value":0-100} | {"intent":"brightness","value":0-100} | {"intent":"list_windows"} | null',
    'Usa "target":"@active" si la orden habla de "esto", "esta ventana" o la ventana actual. "next" = al otro monitor.',
    active?.ok ? `Ventana activa: ${active.window.process} — ${String(active.window.title || '').slice(0, 50)}` : '',
    winLines ? `Ventanas abiertas:\n${winLines}` : '',
    `Orden: "${t}"`
  ].filter(Boolean).join('\n');
  let res = null;
  let reason = '';
  try {
    const r = await fetchImpl(`${LOCAL_OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LOCAL_FAST_MODEL, prompt, stream: false, keep_alive: LOCAL_KEEP_ALIVE, format: 'json', options: { temperature: 0, num_predict: 60 } }),
      signal: AbortSignal.timeout(LOCAL_TIMEOUT_MS)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const raw = String(d?.response || '').trim();
    const m = raw.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) : null;
    res = validateLocalIntent(parsed, windows || []);
    reason = res ? '' : (parsed ? 'rechazado por el esquema' : 'sin intent');
    local.available = true;
  } catch (e) {
    reason = e.name === 'TimeoutError' ? 'timeout' : e.message;
    if (/ECONNREFUSED|fetch failed|404/.test(reason)) { local.available = false; local.warm = false; warnLocalUnavailableOnce(reason); }
  }
  if (res) local.okCount += 1; else local.failCount += 1;
  appendJsonl('fastpath-local.jsonl', { text: t.slice(0, 90), ok: Boolean(res), intent: res?.intent || null, ms: Date.now() - t0, reason });
  return res;
}

async function tryFastPath(text, { useLocalFallback = false, chatId = null } = {}) {
  const t0 = Date.now();
  let match = matchFastPath(text);
  if (match?.intent === 'close_all' || match?.intent === 'launch') match.chatId = chatId;
  let via = match?.alias ? 'alias' : 'regex';
  if (!match && useLocalFallback) {
    match = await classifyAmbiguousLocal(text);
    via = 'local-llm';
    if (match && match.intent === 'open_app' && !(await pcCache.findApp(match.target).catch(() => null))) match = null;
  }
  if (!match) {
    recordMiss(text);
    return null;
  }
  const t1 = Date.now();
  const res = await executeFastPath(match);
  if (!res) {
    recordMiss(text, { matched: match.intent });
    return null;
  }
  const ms = Date.now() - t1;
  recordStat({ intent: match.kind ? `${match.intent}:${match.kind}` : match.intent, via, ms, totalMs: Date.now() - t0, ok: Boolean(res.ok) });
  return { ...res, intent: match.intent, via, ms };
}

module.exports = {
  ACTIVE,
  matchFastPath,
  executeFastPath,
  tryFastPath,
  resolvePendingConfirm,
  classifyAmbiguousLocal,
  validateLocalIntent,
  warmLocalModel,
  saveAlias,
  removeAlias,
  loadAliases,
  recordMiss,
  listMisses,
  getStats,
  looksLikePcOrder,
  _setDataDir: (dir) => { DATA_DIR = dir; }
};

if (require.main === module) {
  const arg = process.argv[2] || 'test';
  if (arg === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(matchFastPath('Cierra Discord'), { intent: 'close_app', target: 'Discord', force: false });
    assert.deepStrictEqual(matchFastPath('abre spotify'), { intent: 'open_app', target: 'spotify' });
    assert.deepStrictEqual(matchFastPath('mueve chrome al monitor 2'), { intent: 'move_window', target: 'chrome', mode: 'monitor2' });
    assert.deepStrictEqual(matchFastPath('sube el volumen'), { intent: 'media', key: 'vol_up', steps: 2 });
    assert.deepStrictEqual(matchFastPath('baja volumen 10%'), { intent: 'media', key: 'vol_down', steps: 5 });
    assert.deepStrictEqual(matchFastPath('silencia'), { intent: 'media', key: 'mute', steps: 1 });
    assert.deepStrictEqual(matchFastPath('haz clic en Enviar en Discord'), { intent: 'ocr_click', query: 'Enviar', target: 'Discord' });
    assert.deepStrictEqual(matchFastPath('qué ventanas están abiertas'), { intent: 'list_windows' });

    assert.deepStrictEqual(matchFastPath('Corvy, ¿puedes abrir Spotify, por favor?'), { intent: 'open_app', target: 'Spotify' });
    assert.deepStrictEqual(matchFastPath('Oye Corvy, abre Spotify.'), { intent: 'open_app', target: 'Spotify' });
    assert.deepStrictEqual(matchFastPath('Pon el volumen al 30%.'), { intent: 'volume', value: 30 });
    assert.deepStrictEqual(matchFastPath('baja el volumen a treinta por ciento'), { intent: 'volume', value: 30 });
    assert.deepStrictEqual(matchFastPath('Sube el brillo.'), { intent: 'brightness', delta: 20 });
    assert.deepStrictEqual(matchFastPath('baja el brillo un 10%'), { intent: 'brightness', delta: -10 });
    assert.deepStrictEqual(matchFastPath('brillo'), null);
    assert.deepStrictEqual(matchFastPath('Bloquea el PC.'), { intent: 'lock' });
    for (const t of ['Termina la reunión', '¿Cómo abro Spotify?', 'Bloquea el PC en 10 minutos']) assert.strictEqual(matchFastPath(t), null, t);

    // Órdenes ambiguas, de archivos/código o preguntas NO deben entrar al Fast-Path
    assert.strictEqual(matchFastPath('abre el archivo informe.pdf'), null);
    assert.strictEqual(matchFastPath('abre https://google.com').url, 'https://google.com');
    assert.strictEqual(matchFastPath('cómo cierro discord desde powershell?'), null);
    assert.strictEqual(matchFastPath('explica cómo cerrar discord'), null);

    // Tabla de casos de la auditoría (sección A)
    const A = ACTIVE;
    assert.deepStrictEqual(matchFastPath('cierra esto'), { intent: 'close_app', target: A, force: false });
    assert.deepStrictEqual(matchFastPath('cierra esta ventana'), { intent: 'close_app', target: A, force: false });
    assert.deepStrictEqual(matchFastPath('Cierra la ventana actual.'), { intent: 'close_app', target: A, force: false });
    assert.deepStrictEqual(matchFastPath('mueve esto al monitor 1'), { intent: 'move_window', target: A, mode: 'monitor1' });
    assert.deepStrictEqual(matchFastPath('pásalo al otro monitor'), { intent: 'move_window', target: A, mode: 'next' });
    assert.deepStrictEqual(matchFastPath('muévela a la otra pantalla'), { intent: 'move_window', target: A, mode: 'next' });
    assert.deepStrictEqual(matchFastPath('mueve chrome al monitor de al lado'), { intent: 'move_window', target: 'chrome', mode: 'next' });
    assert.deepStrictEqual(matchFastPath('mueve spotify al monitor donde está el mouse'), { intent: 'move_window', target: 'spotify', mode: 'mouse' });
    assert.deepStrictEqual(matchFastPath('cierra discord y abre spotify'), { intent: 'sequence', steps: [{ intent: 'close_app', target: 'discord', force: false }, { intent: 'open_app', target: 'spotify' }] });
    assert.deepStrictEqual(matchFastPath('cierra discord y luego abre spotify'), { intent: 'sequence', steps: [{ intent: 'close_app', target: 'discord', force: false }, { intent: 'open_app', target: 'spotify' }] });
    assert.strictEqual(matchFastPath('abre spotify, sube el volumen y mueve chrome al monitor 2').steps.length, 3);
    assert.strictEqual(matchFastPath('cierra discord y explícame react'), null, 'una cláusula que no calza manda todo al LLM');
    assert.strictEqual(matchFastPath('cierra discord y cierra todo'), null, 'cerrar todo nunca va encadenado');
    assert.deepStrictEqual(matchFastPath('¿puedes cerrar discord?'), { intent: 'close_app', target: 'discord', force: false });
    assert.deepStrictEqual(matchFastPath('cierra discord?'), { intent: 'close_app', target: 'discord', force: false });
    assert.deepStrictEqual(matchFastPath('ciérrame el discord'), { intent: 'close_app', target: 'discord', force: false });
    assert.strictEqual(matchFastPath('¿cómo cierro discord?'), null);
    assert.strictEqual(matchFastPath('cierra el archivo del informe'), null);
    assert.deepStrictEqual(matchFastPath('cierra todo'), { intent: 'close_all' });
    assert.deepStrictEqual(matchFastPath('Cierra todas las ventanas'), { intent: 'close_all' });
    assert.deepStrictEqual(matchFastPath('Cierra todo lo del monitor principal'), { intent: 'close_all', monitor: 1 });
    assert.deepStrictEqual(matchFastPath('cierra todas las ventanas de la pantalla 2 menos discord y spotify'), { intent: 'close_all', monitor: 2, except: ['discord', 'spotify'] });
    assert.deepStrictEqual(matchFastPath('cierra todo menos el brave'), { intent: 'close_all', except: ['brave'] });
    assert.notStrictEqual(matchFastPath('cierra todo de discord')?.intent, 'close_all');
    assert.strictEqual(matchFastPath('aprende que "limpieza" significa "cierra todo"'), null, 'cerrar todo no se vuelve atajo sin confirmar');
    assert.deepStrictEqual(matchFastPath('qué ventanas están abiertas?'), { intent: 'list_windows' });
    assert.deepStrictEqual(matchFastPath('reabre lo que cerraste'), { intent: 'reopen_closed' });
    assert.deepStrictEqual(matchFastPath('vuelve a abrir lo que cerré'), { intent: 'reopen_closed' });
    assert.deepStrictEqual(matchFastPath('devuélvela'), { intent: 'restore_window' });
    assert.deepStrictEqual(matchFastPath('vuelve a ponerla donde estaba'), { intent: 'restore_window' });
    assert.deepStrictEqual(matchFastPath('muévela donde está el mouse'), { intent: 'move_window', target: A, mode: 'mouse' });
    assert.deepStrictEqual(matchFastPath('cierra discord y spotify'), { intent: 'sequence', steps: [{ intent: 'close_app', target: 'discord', force: false }, { intent: 'close_app', target: 'spotify', force: false }] });
    assert.notStrictEqual(matchFastPath('abre Tom y Jerry')?.intent, 'sequence', 'abrir no hereda el verbo');
    assert.strictEqual(matchFastPath('cierra discord y dime la hora'), null, 'una orden que no es del PC va al modelo');
    assert.strictEqual(matchFastPath('cierra discord, spotify y steam').steps.length, 3);
    assert.strictEqual(matchFastPath('aprende que modo estudio significa cierra discord y spotify').intent, 'learn_alias');
    assert.deepStrictEqual(matchFastPath('devuelve la ventana a donde estaba'), { intent: 'restore_window' });
    assert.deepStrictEqual(matchFastPath('mata chrome'), { intent: 'close_app', target: 'chrome', force: true });
    // Dónde está la ventana ("el brave de la pantalla principal") va aparte del nombre.
    assert.deepStrictEqual(matchFastPath('Cierra el brave de la pantalla principal'), { intent: 'close_app', target: 'brave', force: false, monitor: 1 });
    assert.deepStrictEqual(matchFastPath('Cierra el YouTube de la pantalla principal'), { intent: 'close_app', target: 'YouTube', force: false, monitor: 1 });
    assert.deepStrictEqual(matchFastPath('cierra discord del monitor 2'), { intent: 'close_app', target: 'discord', force: false, monitor: 2 });
    assert.deepStrictEqual(matchFastPath('mueve el chrome que está en la segunda pantalla al monitor principal'), { intent: 'move_window', target: 'chrome', mode: 'monitor1', monitor: 2 });
    assert.deepStrictEqual(matchFastPath('enfoca el spotify de la pantalla 2'), { intent: 'focus_app', target: 'spotify', monitor: 2 });
    assert.deepStrictEqual(matchFastPath('Mueve yt al otro monitor'), { intent: 'move_window', target: 'yt', mode: 'next' });
    assert.deepStrictEqual(matchFastPath('cierra el bloc de notas'), { intent: 'close_app', target: 'bloc de notas', force: false });

    // Abrir y ejecutar (src/pc/launcher.js) dentro de la ruta rápida
    const kind = (t) => { const m = matchFastPath(t); return m && (m.kind || m.intent); };
    assert.deepStrictEqual(matchFastPath('abre spotify porfa'), { intent: 'open_app', target: 'spotify' });
    assert.deepStrictEqual(matchFastPath('Y en el computador abre spotify, nada más'), { intent: 'open_app', target: 'spotify' });
    assert.deepStrictEqual(matchFastPath('Abrir ventana cmd visible'), { intent: 'open_app', target: 'cmd' });
    assert.deepStrictEqual(matchFastPath('abre spotify, discord y steam'), { intent: 'open_many', targets: ['spotify', 'discord', 'steam'] });
    assert.strictEqual(kind('abre descargas'), 'folder');
    assert.strictEqual(kind('¿puedes apagar el pc?'), 'power');
    assert.strictEqual(kind('googlea perros y gatos'), 'url');
    assert.strictEqual(kind('qué órdenes rápidas tienes?'), 'help');
    assert.strictEqual(kind('abre discord en el monitor 2 y sube el volumen'), 'sequence');
    for (const t of ['Inicia sesión porfa', 'Lanza el inicio de sesión ahi', 'Ejecutar Pip Install directo', 'Abrir chrome en el PC de Ana', 'cierra chrome en el otro pc',
      'cierra discord y apaga el pc', 'abre spotify y busca una canción', 'googlea perros y abre spotify y apaga el pc']) assert.strictEqual(matchFastPath(t), null, t);

    // Esquema del modelo local: nada inválido se ejecuta
    const wins = [{ process: 'Discord', title: 'Discord' }, { process: 'chrome', title: 'YouTube - Google Chrome' }];
    assert.deepStrictEqual(validateLocalIntent({ intent: 'close_app', target: 'discord' }, wins), { intent: 'close_app', target: 'discord', force: false });
    assert.strictEqual(validateLocalIntent({ intent: 'close_app', target: 'gestor' }, wins), null, 'target sin ventana real');
    assert.strictEqual(validateLocalIntent({ intent: 'move_window', target: 'chrome', mode: 'monitor9' }, wins), null, 'modo inválido');
    assert.strictEqual(validateLocalIntent({ intent: 'shell', cmd: 'rm -rf' }, wins), null, 'intent no permitido');
    assert.strictEqual(validateLocalIntent({ intent: 'media', key: 'vol_up', steps: 999 }, wins), null);
    assert.strictEqual(validateLocalIntent({ intent: 'open_app', target: 'informe.pdf' }, wins), null);
    assert.deepStrictEqual(validateLocalIntent({ intent: 'move_window', target: 'esto', mode: 'next' }, wins), { intent: 'move_window', target: A, mode: 'next' });

    (async () => {
      // Respaldo local con un Ollama simulado: válido pasa, inválido se rechaza sin ejecutar nada.
      const os = require('os');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-fp-'));
      module.exports._setDataDir(tmp);
      const fake = (obj) => async () => ({ ok: true, json: async () => ({ response: JSON.stringify(obj) }) });
      assert.deepStrictEqual(await classifyAmbiguousLocal('ciérrame el discord porfa', { wins, fetchImpl: fake({ intent: 'close_app', target: 'Discord' }) }), { intent: 'close_app', target: 'Discord', force: false });
      assert.strictEqual(await classifyAmbiguousLocal('ciérrame el gestor', { wins, fetchImpl: fake({ intent: 'close_app', target: 'gestor' }) }), null);
      assert.strictEqual(await classifyAmbiguousLocal('¿cómo cierro discord?', { wins, fetchImpl: fake({ intent: 'close_app', target: 'Discord' }) }), null);

      // Alias aprendidos (A7)
      assert.strictEqual(matchFastPath('modo foco'), null);
      const learn = matchFastPath('aprende que "modo foco" significa "cierra discord y silencia"');
      assert.deepStrictEqual(learn, { intent: 'learn_alias', phrase: 'modo foco', order: 'cierra discord y silencia' });
      assert.strictEqual(saveAlias('modo foco', 'cierra discord y silencia').ok, true);
      assert.strictEqual(matchFastPath('Modo foco!').intent, 'sequence');
      assert.strictEqual(saveAlias('hazme un sandwich', 'prepara comida').ok, false, 'solo se guardan órdenes que la ruta rápida entiende');
      assert.strictEqual(saveAlias('mihosting', 'abre cpanel.mihosting.cl').ok, true);
      assert.strictEqual(matchFastPath('abre mihosting').url, 'https://cpanel.mihosting.cl', 'sitio enseñado, con el verbo');
      fs.writeFileSync(path.join(tmp, 'fast-scenes.json'), JSON.stringify({ cine: [{ cmd: 'media', args: { key: 'mute' } }] }));
      assert.strictEqual(matchFastPath('modo cine').scene, 'cine', 'escenas propias');
      assert.ok(recordMiss('ciérrame el discord porfa'));
      assert.ok(!recordMiss('explícame la teoría de la relatividad'));
      assert.strictEqual(listMisses()[0].phrase, 'ciérrame el discord porfa');
      recordStat({ intent: 'close_app', via: 'regex', ms: 40, ok: true });
      recordStat({ intent: 'close_app', via: 'regex', ms: 120, ok: true });
      const st = getStats();
      assert.strictEqual(st.intents[0].intent, 'close_app');
      assert.strictEqual(st.intents[0].p95, 120);

      // Búsqueda de ventanas con una lista simulada: sin daemon ni cambios en pantalla.
      pcCache._setWindowsForTest([
        { pid: 10, hwnd: 100, process: 'brave', title: 'Hablemos SERIAMENTE - YouTube - Brave', monitor: 1 },
        { pid: 11, hwnd: 101, process: 'brave', title: 'Gmail - Brave', monitor: 2 },
        { pid: 12, hwnd: 102, process: 'python', title: 'python', monitor: 2 },
        { pid: 13, hwnd: 103, process: 'Discord', title: 'Discord', monitor: 2 },
        { pid: 14, hwnd: 104, process: 'Spotify', title: 'Spotify Premium', monitor: 1 }
      ]);
      const fw = (q, o) => pcCache.findWindow(q, o).then((w) => w && `${w.hwnd}:${w.matchedBy}`);
      assert.strictEqual(await fw('yt'), '100:title', '"yt" es YouTube, no python');
      assert.strictEqual(await fw('break'), '100:process', 'brave mal dictado');
      assert.strictEqual(await fw('brave', { monitor: 2 }), '101:process', 'el brave de la pantalla 2');
      assert.strictEqual(await fw('discrod'), '103:fuzzy');
      assert.strictEqual(await fw('spotfy'), '104:fuzzy');
      assert.strictEqual(await fw('discord', { monitor: 1 }), null);
      assert.strictEqual(await fw('code'), null, 'sin parecidos forzados');

      const nf = await executeFastPath({ intent: 'close_app', target: 'discord', force: false, monitor: 1 });
      assert.ok(!nf.ok && /pantalla principal.*pantalla 2/.test(nf.message), nf.message);

      // "cierra youtube": se cierra la pestaña, no el navegador con las demás.
      const closed = [];
      pcCache.setBrowserTabsProvider(async () => [
        { id: 7, active: true, title: 'Hablemos SERIAMENTE - YouTube', url: 'https://www.youtube.com/watch?v=x' },
        { id: 8, active: true, title: 'Gmail', url: 'https://mail.google.com/' },
        { id: 9, active: false, title: 'Música', url: 'https://music.youtube.com/' }
      ]);
      pcCache.setBrowserTabCloser(async (id) => { closed.push(id); });
      const tabRes = await executeFastPath({ intent: 'close_app', target: 'YouTube', force: false, monitor: 1 });
      assert.ok(tabRes.ok && tabRes.action === 'pc.close:tab', JSON.stringify(tabRes));
      assert.deepStrictEqual(closed, [7]);
      pcCache.setBrowserTabsProvider(null);
      pcCache.setBrowserTabCloser(null);

      // "Cierra todo": lista y espera confirmación; el cierre real va con un daemon simulado.
      pcCache._setWindowsForTest([
        { pid: 10, hwnd: 100, process: 'brave', title: 'YouTube - Brave', monitor: 1 },
        { pid: 13, hwnd: 103, process: 'Discord', title: 'Discord', monitor: 1 },
        { pid: 15, hwnd: 105, process: 'notepad', title: 'notas.txt - Bloc de notas', monitor: 1 },
        { pid: 16, hwnd: 106, process: 'Code', title: 'proyecto', monitor: 2 },
        { pid: 17, hwnd: 107, process: 'explorer', title: 'Program Manager', monitor: 1 },
        { pid: 18, hwnd: 108, process: 'cmd', title: 'Claude Code', monitor: 1 }
      ]);
      const realClose = pcDaemon.close;
      const daemonCalls = [];
      pcDaemon.close = async (a) => { daemonCalls.push(a.hwnd); return a.hwnd === 105 ? { ok: false, pending: true } : { ok: true }; };
      try {
        assert.strictEqual(await resolvePendingConfirm('c1', 'sí'), null, 'sin nada pendiente, "sí" sigue su camino');
        const ask = await executeFastPath({ intent: 'close_all', monitor: 1, except: ['discord'], chatId: 'c1' });
        assert.ok(ask.pending && /3|2 ventana/.test(ask.message) && /Dejo abierto: Discord/.test(ask.message), ask.message);
        assert.ok(!/Code\b|proyecto/.test(ask.message.replace('Claude Code', '')), 'solo el monitor pedido');
        assert.ok(!/Program Manager/.test(ask.message), 'nunca el escritorio');
        assert.ok(/No toco la terminal \(cmd\)/.test(ask.message), ask.message);
        assert.deepStrictEqual(daemonCalls, [], 'no cierra nada antes de confirmar');
        assert.strictEqual((await resolvePendingConfirm('c2', 'sí')), null, 'la confirmación es de su chat');
        const ok = await resolvePendingConfirm('c1', 'Sí, ciérralas');
        pcCache._setWindowsForTest([]);
        assert.deepStrictEqual(daemonCalls, [100, 105]);
        assert.ok(/Cerré 1: brave/.test(ok.message) && /piden guardar: notepad/.test(ok.message), ok.message);
        assert.strictEqual(await resolvePendingConfirm('c1', 'sí'), null, 'ya no queda nada pendiente');

        pcCache._setWindowsForTest([{ pid: 10, hwnd: 100, process: 'brave', title: 'YouTube - Brave', monitor: 1 }]);
        await executeFastPath({ intent: 'close_all', chatId: 'c1' });
        assert.strictEqual((await resolvePendingConfirm('c1', 'no, mejor no')).action, 'pc.close_all:cancel');
        await executeFastPath({ intent: 'close_all', chatId: 'c1' });
        assert.strictEqual(await resolvePendingConfirm('c1', 'abre spotify'), null);
        assert.strictEqual(await resolvePendingConfirm('c1', 'sí'), null, 'otro mensaje descarta la pendiente');
        assert.strictEqual(daemonCalls.length, 2);

        // Apagar: solo con un "sí" en ese chat; un "no" u otro mensaje lo descarta.
        const powerCalls = [];
        launcher.configure({ shutdown: async (a) => { powerCalls.push(a); return { ok: true }; } });
        const off = await tryFastPath('apaga el pc porfa', { chatId: 'c9' });
        assert.ok(off.pending && /¿Apago el PC\?/.test(off.message) && !powerCalls.length, off.message);
        assert.strictEqual((await resolvePendingConfirm('c9', 'no')).action, 'pc.power:no');
        assert.strictEqual(await resolvePendingConfirm('c9', 'sí'), null);
        await tryFastPath('apaga el pc', { chatId: 'c9' });
        assert.ok((await resolvePendingConfirm('c9', 'sí, apágalo')).ok);
        assert.deepStrictEqual(powerCalls, [['/s', '/t', '30']]);

        // Nombres mal dictados: solo si hay un único parecido.
        pcCache._setAppsForTest(['MSI Afterburner', 'MSI Afterburner skin format reference', 'Spotify', 'Discord', 'Narrator', 'Narrador'].map((name) => ({ name, target: `C:/${name}.lnk`, kind: 'shortcut' })));
        const app = async (q) => (await pcCache.findApp(q))?.name || null;
        assert.strictEqual(await app('after burner'), 'MSI Afterburner');
        assert.strictEqual(await app('after werner'), 'MSI Afterburner');
        assert.strictEqual(await app('spotfy'), 'Spotify');
        assert.strictEqual(await app('emulador'), null);
        const launched = [];
        const realLaunch = pcDaemon.launch;
        pcDaemon.launch = async (t) => { launched.push(t); return { ok: true }; };
        try {
          assert.strictEqual((await executeFastPath(matchFastPath('abre spotify y discord'))).message, 'Abrí Spotify, Discord.');
          assert.strictEqual(await executeFastPath(matchFastPath('abre Tom y Jerry')), null);
          assert.strictEqual(launched.length, 2, 'si falta una app, no abre ninguna');
        } finally { pcDaemon.launch = realLaunch; }
      } finally {
        pcDaemon.close = realClose;
      }

      fs.rmSync(tmp, { recursive: true, force: true });
      console.log('OK fast-path.js');
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  }
}
