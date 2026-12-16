/**
 * Corvy — Fast-Path local (Router antes del LLM).
 * Clasifica órdenes directas de bajo riesgo con regex + diccionario de alias,
 * las ejecuta en milisegundos vía el daemon residente de Windows y responde sin despertar al LLM.
 *
 * Autotest: node src/ai/fast-path.js test
 */
const fs = require('fs');
const path = require('path');
const pcDaemon = require('../pc/pc-daemon');
const pcCache = require('../pc/pc-cache');

const SCENES_PATH = path.join(__dirname, '..', '..', 'data', 'fast-scenes.json');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const MULTI_STEP_RE = /\b(y luego|despues|y despues|entonces|antes de|cuando termines|ademas|paso a paso|explica|por que|como hago)\b|[?;]/i;
const FILE_OR_URL_RE = /\b(archivo|documento|carpeta|directorio|repo|repositorio|proyecto|pagina|sitio|pestana|tab|pdf|docx?|xlsx?|pptx?|txt|md|json|js|ts|py|url|http|www\.|\.com|\.cl|\.org|\.io|\.net)\b/i;

function cleanTarget(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(el|la|los|las|un|una|al|a la|de|del)\s+/i, '')
    .replace(/[.!]+$/, '')
    .trim();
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
  t = t.replace(/[\s,]*\bpor\s+favor\b\s*([?.!]*)$/i, '$1');
  const bare = t.replace(/^[¿¡\s]+/, '');
  if (COURTESY_RE.test(bare)) t = bare.replace(COURTESY_RE, '').replace(/[?!.\s]+$/, '');
  return t.trim();
}

function parseMonitorMode(rawMode) {
  const m = norm(rawMode);
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*1$|^(?:primera|principal)\s+pantalla$|^(?:monitor|pantalla)\s+principal$/.test(m)) return 'monitor1';
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*2$|^(?:segunda|secundaria)\s+pantalla$|^(?:monitor|pantalla)\s+secundari[ao]$/.test(m)) return 'monitor2';
  if (/^(?:al\s+|a\s+la\s+)?(?:monitor|pantalla)\s*3$|^(?:tercera)\s+pantalla$/.test(m)) return 'monitor3';
  if (/\bizquierd[ao]\b/.test(m)) return 'left';
  if (/\bderech[ao]\b/.test(m)) return 'right';
  if (/\bcentr(o|ad[ao])\b/.test(m)) return 'center';
  if (/\bmaximiz/.test(m)) return 'max';
  if (/\bminimiz/.test(m)) return 'min';
  return null;
}

function loadCustomScenes() {
  try {
    if (fs.existsSync(SCENES_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SCENES_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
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
 */
function matchFastPath(rawText) {
  const t = cleanOrder(rawText);
  if (!t || t.length > 110) return null;
  if (t.startsWith('/')) return null;

  const low = norm(t);
  if (MULTI_STEP_RE.test(low)) return null;
  if (/\by\s+(abre|cierra|mueve|sube|baja|silencia|enfoca|pon|haz|busca|escribe)\b/.test(low)) return null;

  const sceneMatch = matchScene(low);
  if (sceneMatch) return sceneMatch;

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
  const moveM = t.match(/^(?:mueve|mover|pasa|pasar|manda|mandar|lleva|llevar|pon|poner)\s+(.{2,40}?)\s+(?:al|a\s+la)\s+(monitor\s*\d|pantalla\s*\d|(?:primera|segunda|tercera)\s+pantalla|monitor\s+principal|monitor\s+secundari[ao]|izquierd[ao]|derech[ao]|centro)[.!]?$/i);
  if (moveM) {
    const target = cleanTarget(moveM[1]);
    const mode = parseMonitorMode(moveM[2]);
    if (target && mode && !FILE_OR_URL_RE.test(norm(target))) {
      return { intent: 'move_window', target, mode };
    }
  }
  const minMaxM = t.match(/^(maximiza|maximizar|minimiza|minimizar|centra|centrar)\s+(.{2,40})[.!]?$/i);
  if (minMaxM) {
    const mode = parseMonitorMode(minMaxM[1]);
    const target = cleanTarget(minMaxM[2]);
    if (target && mode && !FILE_OR_URL_RE.test(norm(target))) {
      return { intent: 'move_window', target, mode };
    }
  }

  // 4. Cerrar app / ventana
  const closeM = t.match(/^(?:cierra|cerrar|mata|matar|termina|terminar|fuerza\s+cierre\s+de)\s+(.{2,40})[.!]?$/i);
  if (closeM) {
    const rawTarget = closeM[1].trim();
    const force = /^(?:mata|matar|fuerza)/i.test(t);
    const target = cleanTarget(rawTarget.replace(/^(?:la\s+ventana\s+(?:de\s+)?|la\s+app\s+(?:de\s+)?|el\s+programa\s+(?:de\s+)?)/i, ''));
    if (target && !FILE_OR_URL_RE.test(norm(target)) && !/\b(sesion|todo|todas|todos|reunion|llamada|tarea|grabacion|dia)\b/i.test(norm(target))) {
      return { intent: 'close_app', target, force };
    }
  }

  // 5. Enfocar / traer al frente app
  const focusM = t.match(/^(?:enfoca|enfocar|trae\s+al\s+frente|cambia\s+a|pon\s+en\s+primer\s+plano|ir\s+a)\s+(.{2,40})[.!]?$/i);
  if (focusM) {
    const target = cleanTarget(focusM[1].replace(/^(?:la\s+ventana\s+(?:de\s+)?)/i, ''));
    if (target && !FILE_OR_URL_RE.test(norm(target))) {
      return { intent: 'focus_app', target };
    }
  }

  // 6. Abrir app
  const openM = t.match(/^(?:abre|abrir|lanza|lanzar|inicia|iniciar|ejecuta|ejecutar)\s+(.{2,40})[.!]?$/i);
  if (openM) {
    const target = cleanTarget(openM[1].replace(/^(?:la\s+app\s+(?:de\s+)?|el\s+programa\s+(?:de\s+)?)/i, ''));
    if (target && !FILE_OR_URL_RE.test(norm(target)) && !/\b(otra|nueva)\s+ventana\b/i.test(norm(target))) {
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
  min: 'minimizado'
};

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
      const win = await pcCache.findWindow(match.target);
      const r = await pcDaemon.close(
        win ? { pid: win.pid, hwnd: win.hwnd, force: !!match.force } : { query: match.target, force: !!match.force }
      );
      pcCache.invalidateWindows();
      if (!r.ok) {
        return { ok: false, notFound: true, action: 'pc.close', message: `No encontré ninguna ventana o proceso abierto para "${match.target}".` };
      }
      const label = r.process || win?.process || match.target;
      return { ok: true, action: 'pc.close', message: `Cerré ${label}.` };
    }

    case 'focus_app': {
      const win = await pcCache.findWindow(match.target);
      if (!win) {
        return { ok: false, notFound: true, action: 'pc.focus', message: `No encontré "${match.target}" abierto.` };
      }
      const r = await pcDaemon.focus({ pid: win.pid, hwnd: win.hwnd });
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.focus', message: r.error || `No pude enfocar ${win.process}.` };
      return { ok: true, action: 'pc.focus', message: `Enfoqué ${win.process}${win.title ? ` (${win.title.slice(0, 40)})` : ''}.` };
    }

    case 'move_window': {
      const win = await pcCache.findWindow(match.target);
      if (!win) {
        return { ok: false, notFound: true, action: 'pc.move', message: `No encontré "${match.target}" abierto.` };
      }
      const r = await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: match.mode });
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.move', message: r.error || `No pude mover ${win.process}.` };
      return { ok: true, action: 'pc.move', message: `Moví ${win.process} a ${MODE_LABELS[match.mode] || match.mode}.` };
    }

    case 'open_app': {
      const openWin = await pcCache.findWindow(match.target, { refresh: false });
      const app = await pcCache.findApp(match.target);
      if (!app && openWin) {
        const r = await pcDaemon.focus({ pid: openWin.pid, hwnd: openWin.hwnd });
        pcCache.invalidateWindows();
        if (r.ok) return { ok: true, action: 'pc.focus', message: `${openWin.process} ya estaba abierto; lo traje al frente.` };
      }
      if (!app) {
        // Si no está en el índice de apps, dejamos que el flujo normal/LLM decida (podría ser un sitio web o comando).
        return null;
      }
      const r = await pcDaemon.launch(app.target);
      pcCache.invalidateWindows();
      if (!r.ok) return { ok: false, action: 'pc.launch', message: r.error || `No pude abrir ${app.name}.` };
      return { ok: true, action: 'pc.launch', message: `Abrí ${app.name}.` };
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

    default:
      return null;
  }
}

const LOCAL_OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const LOCAL_FAST_MODEL = process.env.CORVY_LOCAL_FAST_MODEL || 'qwen2.5:1.5b';

/**
 * Segundo escalón local (0 tokens de nube): si el regex no calzó pero la orden es corta,
 * intenta clasificarla con un modelo local en Ollama si está disponible (< 800ms).
 */
async function classifyAmbiguousLocal(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 90 || MULTI_STEP_RE.test(norm(t))) return null;
  try {
    const prompt = `Clasifica esta orden corta de PC en JSON exacto o null.\nIntents: {"intent":"close_app","target":"app"} | {"intent":"open_app","target":"app"} | {"intent":"focus_app","target":"app"} | {"intent":"move_window","target":"app","mode":"monitor1|monitor2|left|right|max|min"} | {"intent":"media","key":"vol_up|vol_down|mute|play_pause|next|prev","steps":1} | null\nOrden: "${t}"\nResponde SOLO JSON válido:`;
    const r = await fetch(`${LOCAL_OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LOCAL_FAST_MODEL, prompt, stream: false, options: { temperature: 0, num_predict: 60 } }),
      signal: AbortSignal.timeout(800)
    });
    if (!r.ok) return null;
    const d = await r.json();
    const m = String(d?.response || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]);
    if (!parsed || !parsed.intent) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function tryFastPath(text, { useLocalFallback = false } = {}) {
  let match = matchFastPath(text);
  let via = 'regex';
  if (!match && useLocalFallback) {
    match = await classifyAmbiguousLocal(text);
    via = 'local-llm';
  }
  if (!match) return null;
  const t0 = Date.now();
  const res = await executeFastPath(match);
  if (!res) return null;
  return { ...res, intent: match.intent, via, ms: Date.now() - t0 };
}

module.exports = {
  matchFastPath,
  executeFastPath,
  tryFastPath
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
    for (const t of ['Termina la reunión', 'Cierra todo', '¿Cómo abro Spotify?', 'Bloquea el PC en 10 minutos']) assert.strictEqual(matchFastPath(t), null, t);

    // Órdenes ambiguas, multi-paso o de archivos/código NO deben entrar al Fast-Path
    assert.strictEqual(matchFastPath('cierra discord y luego abre spotify'), null);
    assert.strictEqual(matchFastPath('abre el archivo informe.pdf'), null);
    assert.strictEqual(matchFastPath('abre https://google.com'), null);
    assert.strictEqual(matchFastPath('cómo cierro discord desde powershell?'), null);
    console.log('OK fast-path.js');
    process.exit(0);
  }
}
