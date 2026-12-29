/** Corvy — Planificador. Señales sin IA: cuándo conviene un plan y cómo leer lo que respondió un paso (a medias, con error, en bucle). */

// Señales 0-tokens de tarea compuesta multi-paso.
// Un plan reparte pasos en frío entre especialistas y tarda minutos (mediana 141 s contra 25 s de un pedido directo).
// Solo se arma si lo piden o si es un proyecto nuevo; «haz X y luego revisa Y» lo hace Corvy de corrido.
const PLAN_REQUEST_RE = /\b(misi[oó]n\s*1\b|por\s+misiones|con\s+especialistas|(?:arma|haz|hazme|prepara|crea)\s+(?:un\s+)?plan\s+y\s+(?:luego\s+)?(?:s[ií]guelo|ejec[uú]talo|hazlo|c[uú]mplelo)|(?:crea|hazme|desarrolla|construye)\s+(?:una?\s+)?(?:app|aplicaci[oó]n|proyecto|sistema)\b)/i;
const STEP_HEADING_RE = /^(?:misi[oó]n|paso|punto|fase|etapa)\s+\d/i;
const SIMPLE_SKIP_RE = /^(hola|buenas|gracias|ok|listo|continua|qu[eé]\s+hora|sube|baja|silencia|pausa|abre\s+\S+$|pon\s+m[uú]sica)/i;

// Solo acciones externas realmente irreversibles piden permiso; desarrollo local, ediciones de código, pruebas y diseño corren autónomos.
const SENSITIVE_BASE_RE = /\b(git\s+push\b|env[ií]a\w*\s+(un\s+)?(correo|mail|whatsapp|mensaje)\s+a\b|transferir\s+dinero|realizar\s+pago)\b/i;

// El usuario pidió esperar su visto bueno ("con mi sí", "pídeme confirmación"): ese paso pausa aunque sea local.
// Sin \b final: en JS no hay límite de palabra después de "í".
const USER_GATE_RE = /\b(con\s+mi\s+(s[ií]|ok|visto\s+bueno|confirmaci[oó]n|aprobaci[oó]n)|cuando\s+te\s+(d[eé]|confirme)\s+(el\s+)?(s[ií]|ok)|esper\w*\s+(a\s+)?mi\s+(s[ií]|ok|confirmaci[oó]n|aprobaci[oó]n))(?=[\s,.;:!?)]|$)/i;
const SENSITIVE_STEP_RE = { test: (s) => SENSITIVE_BASE_RE.test(s) || USER_GATE_RE.test(s) };
const BROWSER_PC_RE = /\b(navegador|chrome|brave|whatsapp|gmail|correo|pesta[nñ]a|captura|pantalla|volumen|pc-ctl|browser-ctl|localhost:\d+|https?:\/\/)\b/i;
const TRANSIENT_ERR_RE = /\b(timeout|timed?\s*out|etimedout|econnreset|econnrefused|429|quota|rate.?limit|too many requests|sin respuesta|overloaded|503|502|504|temporar)/i;
const NO_PROGRESS_RE = /^(sin respuesta\.?|error[:\s]|no pude\b|timeout\b|fall[oó]\b)/i;

// Un informe que abre diciendo que no se hizo ("No se indicó ninguna URL…") no es un paso terminado, aunque sea largo.
const NOT_DONE_RE = /^(?:no\s+(?:pude|logr[eé]|se\s+pudo|fue\s+posible|se\s+(?:indic[oó]|especific[oó]|entreg[oó])|tengo\s+(?:acceso|permiso)))(?=[\s,.:]|$)/i;

// Lo que solo puede hacer Corvy (navegador, PC, cuentas, git, publicar): el modelo rápido responde texto y no lo ejecuta.
const NEEDS_CORVY_RE = /\b(app\s*store|apple\s*connect|testflight|play\s*console|inicia\w*\s+sesi[oó]n|commit\w*|git|push|deploy\w*|despl[ie]+g\w*|vercel|render|eas|builds?|emulador|instala\w*|descarga\w*|discord)\b/i;

// Pensar en voz alta no es una orden: "era un caso hipotético", "solo para conversar", "no hagas nada".
const TALK_RE = /\b(caso\s+hipot[eé]tico|hipot[eé]ticamente|(?:solo|solamente|s[oó]lo)\s+(?:es\s+)?(?:para\s+)?convers(?:ar|emos|ando)|no\s+vamos\s+a\s+hacer\s+nada|no\s+ten[ií]as\s+que\s+hacerlo|no\s+lo\s+hagas\s+(?:todav[ií]a|a[uú]n)|(?:todav[ií]a|a[uú]n)\s+no\s+(?:lo\s+)?hagas|no\s+hagas\s+nada(?!\s+m[aá]s)|a\s+eso\s+me\s+refiero|qu[eé]\s+pasar[ií]a\s+si|supongamos\s+que|imagina\s+que)(?=[\s,.:;?!]|$)|^(?:¿\s*)?(?:crees\s+(?:t[uú]\s+)?que|qu[eé]\s+(?:opinas|te\s+parece|piensas))(?=[\s,?]|$)/i;
const DEFERRED_ONLY_RE = /(?:^|\n)\s*(?:con\s+esto\s+verificado[^.\n]*,\s*)?(?:paso\s+a\b|voy\s+a\b|el\s+siguiente\s+paso\s+es\b|listo\s+para\s+(?:pasar|iniciar)\b|quedo\s+atento\s+a\s+tu\s+respuesta|¿seguimos\s+ahora|¿con\s+qu[eé]\s+misi[oó]n\s+partimos)/i;

// Detecta cuando el cierre del mensaje dejó trabajo en curso ("apenas termine te muestro", "ahora estoy tomando la captura...") o solo anunció que va a empezar ("First, let me load...", "Voy a revisar...").
const INCOMPLETE_TAIL_RE = /(apenas\s+termine\w*\s+te\s+(muestro|aviso|confirmo|paso)|en\s+cuanto\s+termine\w*\s+(te\s+|verifico|contin[uú]o|muestro)|sigo\s+esperando\s+que\s+termine|ahora\s+estoy\s+(tomando|verificando|revisando|probando|corriendo|levantando|compilando)|estoy\s+(verificando|tomando|probando|revisando|compilando)[^.\n]{0,90}(apenas|en\s+cuanto|te\s+muestro)|quedo\s+atento\s+a\s+tu\s+respuesta|listo\s+para\s+(pasar\s+a|iniciar)\s+la\s+misi[oó]n|¿seguimos\s+ahora\s+con|(?:first,\s*)?(?:let\s+me|i['’]?ll)\s+(?:load|inspect|check|read|start|review|look\s+at)\b|^(?:voy\s+a|primero\s+(?:voy\s+a|revisar[eé]|cargar[eé])|d[eé]jame\s+(?:revisar|ver|inspeccionar))\b)/i;
const NO_PLAN_RE = /\b(no\s+(necesitas|hace\s+falta|hagas|armes|quiero)\s+(un\s+|el\s+)?plan|sin\s+plan)\b/i;
const QUESTION_TAG_RE = /\n*\[PREGUNTA\][^\n]*/gi;
function isIncompleteTail(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  const tail = s.slice(-260);
  return INCOMPLETE_TAIL_RE.test(tail);
}

function isAskingPermissionOrDeferred(text = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/\[PREGUNTA\]/i.test(s) && s.length < 700) return true;
  if (isIncompleteTail(s)) return true;
  // Si solo anunció lo que va a hacer después sin reportar cambios concretos (editó/corrigió/implementó/creó/pasó/compiló).
  const didConcreteWork = /\b(actualic[eé]|correg[ií]|implement[eé]|agregu[eé]|cre[eé]|modifiqu[eé]|compil[oó]|pas[oó]\s+completo|pruebas?\s+pasaron|guard[eé]|elimin[eé]|actualizado|corregido|implementado|archivo\s+modificado|\[ARCHIVO:)\b/i.test(s);
  if (!didConcreteWork && DEFERRED_ONLY_RE.test(s)) return true;
  return false;
}

function isTransientError(msg = '') {
  return TRANSIENT_ERR_RE.test(String(msg || ''));
}
function isNoProgressOutput(text = '', prevOutputs = []) {
  const clean = String(text || '').trim();
  if (!clean || clean.length < 4) return true;
  if (clean.length < 140 && NO_PROGRESS_RE.test(clean)) return true;
  // "No pude abrir una, pero revisé las otras 20" sí avanzó: repetirlo duplicaría lo hecho.
  if (NOT_DONE_RE.test(clean) && !/\b(pero|aunque|sin embargo|en cambio)\b/i.test(clean.slice(0, 400))) return true;
  const norm = clean.toLowerCase().replace(/\s+/g, ' ');
  return prevOutputs.some((p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ') === norm);
}

const needsCorvyFor = (text) => BROWSER_PC_RE.test(text) || NEEDS_CORVY_RE.test(text);

/** El usuario conversa o plantea un caso, no pide que se haga. Con /plan siempre es una orden. */
function isTalk(text = '') {
  const t = String(text || '').trim();
  return Boolean(t) && !/^\/plan\b/i.test(t) && TALK_RE.test(t);
}

/** El mismo fallo de verificación dos veces seguidas: repetir solo gasta tokens, hay que mostrar la causa. */
function isLooping(step) {
  const last = (step.history || []).slice(-2);
  if (last.length < 2 || last.some((h) => h.ok || !/^Verificación falló/.test(h.error || ''))) return false;
  const norm = (e) => String(e).replace(/\d+/g, '#').trim();
  return norm(last[0].error) === norm(last[1].error);
}

const normGap = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

module.exports = {
  BROWSER_PC_RE, SENSITIVE_STEP_RE, needsCorvyFor, NO_PLAN_RE, SIMPLE_SKIP_RE, isTalk, STEP_HEADING_RE,
  PLAN_REQUEST_RE, normGap, QUESTION_TAG_RE, isIncompleteTail, isAskingPermissionOrDeferred, isNoProgressOutput,
  isLooping, isTransientError
};
