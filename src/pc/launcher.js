/**
 * Corvy — Abrir y ejecutar sin IA: sitios, carpetas, proyectos (editor, terminal, carpeta), ajustes de Windows,
 * apps en un monitor o como administrador, servidores locales, pruebas de un proyecto, captura y apagado con aviso.
 *   parse(texto)     orden -> intención { intent: 'launch', kind, … } o null (no toca nada)
 *   resolve(intent)  busca a qué corresponde de verdad; null si no existe, para que decida el modelo
 *   execute(intent)  la hace. Lo lento (servidores, pruebas) vuelve como { slow: función(ctl) }; ctl.stop() lo corta.
 * Desde la terminal, contra el Corvy encendido: node src/pc/launcher.js "abre descargas"
 * Autotest: node src/pc/launcher.js selftest
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const pcDaemon = require('./pc-daemon');
const pcCache = require('./pc-cache');
const paths = require('../paths');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, '');

// Lo que cambia según quién lo use: el panel abre los sitios con la extensión; las pruebas no abren nada.
const deps = {
  projectsDir: () => paths.projectsDir(),
  openUrl: async (url) => pcDaemon.launch(url),
  launch: (target, args) => pcDaemon.launch(target, args),
  restartCorvy: null,
  shutdown: (args) => new Promise((ok) => execFile('shutdown.exe', args, { windowsHide: true }, (e) => ok({ ok: !e, error: e?.message })))
};
const openWithWindows = deps.openUrl;
const configure = (d) => Object.assign(deps, d);

const SITES = {
  google: 'https://www.google.com/', maps: 'https://www.google.com/maps', 'google maps': 'https://www.google.com/maps',
  docs: 'https://docs.google.com/document/', 'google docs': 'https://docs.google.com/document/', sheets: 'https://docs.google.com/spreadsheets/',
  chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/', gemini: 'https://gemini.google.com/',
  render: 'https://dashboard.render.com/', vercel: 'https://vercel.com/dashboard', supabase: 'https://supabase.com/dashboard',
  cloudflare: 'https://dash.cloudflare.com/', firebase: 'https://console.firebase.google.com/', 'google cloud': 'https://console.cloud.google.com/',
  expo: 'https://expo.dev/', 'play console': 'https://play.google.com/console', 'google play console': 'https://play.google.com/console',
  'app store connect': 'https://appstoreconnect.apple.com/', 'apple connect': 'https://appstoreconnect.apple.com/',
  figma: 'https://www.figma.com/', canva: 'https://www.canva.com/', notion: 'https://www.notion.so/', trello: 'https://trello.com/',
  outlook: 'https://outlook.live.com/', linkedin: 'https://www.linkedin.com/', instagram: 'https://www.instagram.com/', facebook: 'https://www.facebook.com/',
  twitter: 'https://x.com/', tiktok: 'https://www.tiktok.com/', twitch: 'https://www.twitch.tv/', pinterest: 'https://www.pinterest.com/', reddit: 'https://www.reddit.com/',
  'mercado libre': 'https://www.mercadolibre.cl/', mercadolibre: 'https://www.mercadolibre.cl/', 'mercado pago': 'https://www.mercadopago.cl/', mercadopago: 'https://www.mercadopago.cl/'
};
const SEARCH = {
  youtube: 'https://www.youtube.com/results?search_query=', maps: 'https://www.google.com/maps/search/', 'google maps': 'https://www.google.com/maps/search/',
  'mercado libre': 'https://listado.mercadolibre.cl/', mercadolibre: 'https://listado.mercadolibre.cl/', pinterest: 'https://www.pinterest.com/search/pins/?q='
};

const SETTINGS = {
  bluetooth: 'bluetooth', wifi: 'network-wifi', 'wi-fi': 'network-wifi', red: 'network', internet: 'network', sonido: 'sound', audio: 'sound', microfono: 'privacy-microphone',
  pantalla: 'display', monitores: 'display', notificaciones: 'notifications', energia: 'powersleep', bateria: 'powersleep', almacenamiento: 'storagesense',
  'fondo de pantalla': 'personalization-background', personalizacion: 'personalization', apps: 'appsfeatures', aplicaciones: 'appsfeatures',
  inicio: 'startupapps', 'windows update': 'windowsupdate', actualizaciones: 'windowsupdate', mouse: 'mousetouchpad', teclado: 'typing', impresoras: 'printers', vpn: 'network-vpn', hora: 'dateandtime', idioma: 'regionlanguage'
};

const downloads = () => path.join(os.homedir(), 'Downloads');
const FOLDERS = {
  descargas: downloads, downloads, escritorio: () => path.join(os.homedir(), 'Desktop'),
  documentos: () => path.join(os.homedir(), 'Documents'), imagenes: () => path.join(os.homedir(), 'Pictures'), fotos: () => path.join(os.homedir(), 'Pictures'),
  videos: () => path.join(os.homedir(), 'Videos'), musica: () => path.join(os.homedir(), 'Music'), proyectos: () => deps.projectsDir(),
  capturas: () => path.join(downloads(), 'Corvy', 'Capturas'), corvy: () => path.join(downloads(), 'Corvy'),
  papelera: () => 'shell:RecycleBinFolder', 'papelera de reciclaje': () => 'shell:RecycleBinFolder'
};

const EDITORS = {
  vscode: { name: 'VS Code', exe: ['Microsoft VS Code', 'Code.exe'] },
  antigravity: { name: 'Antigravity', exe: ['Antigravity', 'Antigravity.exe'] },
  cursor: { name: 'Cursor', exe: ['cursor', 'Cursor.exe'] }
};
const editorKey = (s) => ({ 'vs code': 'vscode', 'visual studio code': 'vscode', code: 'vscode', 'visual studio': 'vscode' }[s] || s);

// Partes de un repositorio con varias apps ("la api de X", "la web de X").
const PARTS = { web: ['web', 'sitio', 'site', 'frontend', 'client'], api: ['api', 'backend', 'server'], admin: ['admin', 'panel'] };
const partOf = (word) => (/^(?:web|pagina|sitio|frontend|front)$/.test(word || '') ? 'web' : /^(?:api|backend|back)$/.test(word || '') ? 'api' : /^(?:admin|panel)$/.test(word || '') ? 'admin' : '');

const OPEN = '(?:abre|abreme|abrir|abri|lanza|ejecuta|inicia|muestrame|ve\\s+a|entra\\s+a)';
const OTHER_PC_RE = /\b(?:en|de)\s+(?:el|la|mi|su|un)?\s*(?:otr[oa]\s+)?(?:pc|equipo|computador|computadora|notebook|celular|telefono)\b/;
const DOMAIN_RE = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|cl|net|org|io|app|dev|ai|gov|edu|tv|me|co|es|ar|mx|pe|xyz|site|online|store|tech)(?::\d+)?(?:\/\S*)?$/i;
const LOCAL_RE = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):\d{2,5}(?:\/\S*)?$/i;
const MONITOR_RE = /\s+(?:en|al|a)\s+(?:(?:el|la)\s+)?(monitor\s*[123]|pantalla\s*[123]|(?:primera|segunda|tercera)\s+pantalla|(?:monitor|pantalla)\s+(?:principal|secundari[oa])|otr[oa]\s+(?:monitor|pantalla))$/;
const MONITOR_MODE = (s) => (/otr/.test(s) ? 'next' : /3|tercera/.test(s) ? 'monitor3' : /2|segunda|secundari/.test(s) ? 'monitor2' : 'monitor1');

const launch = (kind, extra = {}) => ({ intent: 'launch', kind, ...extra });
const article = (s) => s.replace(/^(?:el|la|los|las|mi|mis|un|una)\s+/, '').replace(/^(?:proyecto|repo|repositorio|codigo)\s+(?:de(?:l)?\s+)?/, '').trim();

function parsePower(low) {
  if (/^(?:cancela|cancelar|anula|deten)\s+(?:el\s+)?(?:apagado|reinicio)(?:\s+del?\s+pc)?$/.test(low)) return launch('power_cancel');
  const m = low.match(/^(apaga|apagar|reinicia|reiniciar|suspende|suspender)\s+(?:el\s+|la\s+|mi\s+)?(?:pc|computador|computadora|equipo)(?:\s+(?:en|dentro\s+de)\s+(\d{1,3})\s*(minutos?|min|horas?|h)|\s+a\s+las?\s+(\d{1,2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const mode = /^apag/.test(m[1]) ? 'off' : /^rein/.test(m[1]) ? 'restart' : 'sleep';
  if (mode === 'sleep' && (m[2] || m[4])) return null;
  if (m[4] && (Number(m[4]) > 23 || Number(m[5] || 0) > 59)) return null;
  return launch('power', { mode, ...(m[2] ? { delayMin: Number(m[2]) * (/^h/.test(m[3]) ? 60 : 1) } : {}), ...(m[4] ? { at: `${m[4].padStart(2, '0')}:${m[5] || '00'}` } : {}) });
}

function parse(raw) {
  const t = String(raw || '').trim().replace(/[.!]+$/, '').trim();
  const low = norm(t).replace(/\s+/g, ' ');
  if (!low || low.length > 110) return null;

  if (/^(?:que\s+(?:ordenes|comandos)\s+(?:rapid[oa]s\s+)?(?:tienes|hay|conoces)|(?:ordenes|comandos)\s+rapid[oa]s|que\s+puedes\s+(?:abrir|ejecutar))$/.test(low)) return launch('help');
  const pow = parsePower(low);
  if (pow) return pow;
  if (OTHER_PC_RE.test(low)) return null;
  if (/^(?:apaga|apagar)\s+(?:los\s+monitores|las\s+pantallas)$/.test(low)) return launch('screens_off');
  if (/^(?:reinicia|reiniciar)\s+(?:a\s+)?corvy$|^reiniciate$/.test(low)) return launch('restart_corvy');
  if (/^(?:saca|sacame|toma|tomame|haz|hazme|mandame|pasame)\s+(?:una?\s+)?(?:captura|pantallazo|screenshot)(?:\s+de\s+(?:la\s+|mi\s+)?pantalla|\s+del\s+(?:pc|escritorio))?$/.test(low)) return launch('screenshot');

  const tab = low.match(/^(?:cierra|cerrar)\s+(?:la|esta)\s+pestana(?:\s+(?:de|del)\s+(.{2,40}))?$/);
  if (tab) return launch('close_tab', { target: tab[1] ? article(tab[1]) : '' });

  // Servidores locales de un proyecto.
  const up = low.match(/^(?:levanta|levantar|levantame|inicia|iniciar|corre|prende|enciende)\s+(?:(?:el|la|lo)\s+)?(?:(?:local|servidor|server)(?:\s+(?:local\s+)?de(?:l)?)?\s+(?:la\s+|el\s+)?)?(?:(web|pagina|sitio|frontend|front|api|backend|back|admin|panel)\s+(?:local\s+)?(?:de(?:l)?|en)\s+)?(?:(?:el\s+)?proyecto\s+(?:de(?:l)?\s+)?)?(.{3,40}?)(\s+(?:en\s+)?local)?$/);
  if (up && (up[1] || up[3] || /\b(?:servidor|server|proyecto|local)\b/.test(low) || /^levanta/.test(low))) {
    return launch('server_up', { project: article(up[2]), part: partOf(up[1]) });
  }
  const down = low.match(/^(?:apaga|baja|deten|para|cierra)\s+(?:el\s+)?(?:servidor|server|local)\s+(?:local\s+)?(?:de(?:l)?\s+)(?:(?:la\s+|el\s+)?(?:proyecto\s+)?)(.{3,40})$/);
  if (down) return launch('server_down', { project: article(down[1]) });

  // Pruebas, build o lint de un proyecto.
  const run = low.match(/^(?:corre|ejecuta|haz|pasa|lanza)\s+(?:(?:el|la|los|las)\s+)?(tests?|pruebas|build|compilacion|lint|tipos|typecheck|npm\s+(?:run\s+)?[a-z:-]+)\s+(?:de(?:l)?|en)\s+(?:(?:la\s+|el\s+)?(web|api|backend|frontend|admin|panel)\s+de(?:l)?\s+)?(.{3,40})$/);
  if (run) {
    const s = run[1].replace(/^npm\s+(?:run\s+)?/, '');
    const script = /^(?:tests?|pruebas)$/.test(s) ? 'test' : /^(?:build|compilacion)$/.test(s) ? 'build' : /^(?:tipos|typecheck)$/.test(s) ? 'typecheck' : s;
    return /^(?:test|build|lint|type-?check|check)(?::[a-z-]+)?$/.test(script) ? launch('script', { script, project: article(run[3]), part: partOf(run[2]) }) : null;
  }

  const g = t.match(/^(?:googlea|busca\s+en\s+google)\s+(.{2,100})$/i);
  if (g) return launch('url', { search: true, url: `https://www.google.com/search?q=${encodeURIComponent(g[1])}`, name: `la búsqueda de «${g[1]}»` });
  const find = t.match(/^busca(?:me)?\s+(.{2,80}?)\s+en\s+(youtube|google\s+maps|maps|mercado\s*libre|pinterest)$/i);
  if (find) return launch('url', { search: true, url: SEARCH[norm(find[2]).replace(/\s+/g, ' ')] + encodeURIComponent(find[1]), name: `«${find[1]}» en ${find[2]}` });

  const openRe = new RegExp(`^${OPEN}\\s+(.{2,90})$`);
  const o = low.match(openRe);
  if (!o) return null;
  let target = o[1].trim();

  // La URL conserva las mayúsculas de lo que escribió el usuario.
  const rawTarget = t.split(/\s+/).pop();
  const bare = article(target).replace(/^(?:pagina|sitio|web|url|link)\s+(?:de\s+)?/, '');
  if (LOCAL_RE.test(bare)) return launch('url', { url: /^http/i.test(rawTarget) ? rawTarget : `http://${rawTarget}`, name: rawTarget });
  if (DOMAIN_RE.test(bare) || /^https?:\/\/[^\s"'<>]+$/i.test(bare)) return launch('url', { url: /^http/i.test(rawTarget) ? rawTarget : `https://${rawTarget}`, name: rawTarget });

  if (/^(?:la\s+)?ultima\s+captura$/.test(target)) return launch('latest', { from: 'capturas' });
  if (/^(?:la\s+ultima\s+descarga|(?:el\s+)?ultimo\s+archivo(?:\s+(?:descargado|que\s+(?:baje|descargue)))?|lo\s+ultimo\s+que\s+(?:baje|descargue))$/.test(target)) return launch('latest', { from: 'descargas' });

  const set = target.match(/^(?:(?:la\s+)?configuracion|(?:los\s+)?ajustes)\s+(?:de(?:l)?\s+)(?:la\s+|el\s+|las\s+|los\s+)?(.+)$/);
  if (set) return SETTINGS[set[1]] ? launch('settings', { page: SETTINGS[set[1]], name: set[1] }) : null;

  const term = target.match(/^(?:una?\s+|la\s+)?(?:terminal|consola|cmd|powershell)\s+en\s+(?:la\s+carpeta\s+(?:de\s+)?)?(.{3,40})$/);
  if (term) return launch('project', { project: article(term[1]), with: 'terminal' });

  const ed = target.match(/^(.{3,40}?)\s+(?:en|con)\s+(?:el\s+)?(vs\s?code|visual\s+studio(?:\s+code)?|code|antigravity|cursor)$/);
  if (ed) return launch('project', { project: article(ed[1]), with: editorKey(ed[2]) });

  const folder = target.match(/^(?:la\s+)?carpeta\s+(?:de(?:l)?\s+)?(?:la\s+|el\s+|las\s+|los\s+|mis\s+)?(.{2,40})$/);
  if (folder) return launch('folder', { name: article(folder[1]) });
  if (FOLDERS[article(target)] && article(target) !== 'corvy') return launch('folder', { name: article(target) });

  const proj = target.match(/^(?:el\s+)?(?:proyecto|repo|repositorio|codigo)\s+(?:de(?:l)?\s+)?(.{3,40})$/);
  if (proj) return launch('project', { project: article(proj[1]), with: '' });

  // Apps con destino o permisos. Sin nada de esto, la orden simple la atiende la ruta rápida de siempre.
  const admin = /\s+(?:como|en\s+modo)\s+administrador$/.test(target);
  if (admin) target = target.replace(/\s+(?:como|en\s+modo)\s+administrador$/, '');
  const max = /\s+(?:maximizad[oa]|en\s+pantalla\s+completa)$/.test(target);
  if (max) target = target.replace(/\s+(?:maximizad[oa]|en\s+pantalla\s+completa)$/, '');
  const mon = target.match(MONITOR_RE);
  if (mon) target = target.slice(0, -mon[0].length);
  const app = article(target).replace(/^(?:app|programa|ventana)\s+(?:de\s+)?/, '');
  if ((admin || max || mon) && app && !/\b(?:archivo|documento|carpeta|pestana|video)\b/.test(app)) {
    return launch('app', { target: app, admin, mode: mon ? MONITOR_MODE(mon[1]) : '', max });
  }
  return null;
}

// ---------------------------------------------------------------------------
// A qué corresponde cada nombre
// ---------------------------------------------------------------------------
let projectCache = { at: 0, dir: '', list: [] };
function projects() {
  const dir = deps.projectsDir();
  if (projectCache.dir !== dir || Date.now() - projectCache.at > 60000) {
    projectCache = { at: Date.now(), dir, list: require('../ai/planner').listProjects(dir) };
  }
  return projectCache.list;
}

/** Proyecto por nombre, sin importar espacios, guiones ni una letra de más o de menos. null si hay duda. */
function findProject(name) {
  const q = squash(name);
  if (q.length < 3) return null;
  if (q === 'corvy') return { dir: paths.ROOT, name: 'Corvy' };
  const all = projects().map((p) => ({ dir: path.join(deps.projectsDir(), p.dir), name: p.names[0], archived: /^archivo\//i.test(p.dir), keys: p.names.map(squash) }));
  const pick = (test) => {
    const hits = all.filter((p) => p.keys.some(test));
    const live = hits.filter((p) => !p.archived);
    return live.length === 1 ? live[0] : !live.length && hits.length === 1 ? hits[0] : null;
  };
  return pick((k) => k === q)
    || (q.length >= 4 && pick((k) => k.startsWith(q)))
    || (q.length >= 5 && pick((k) => Math.abs(k.length - q.length) <= 1 && pcCache.editDistance(k, q) === 1))
    || null;
}

const readPkg = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } };
const scriptsOf = (dir) => readPkg(dir)?.scripts || {};
const portIn = (cmd) => Number(String(cmd || '').match(/(?:-p|--port)[ =](\d{2,5})/)?.[1]) || 0;
function subdir(dir, part) {
  for (const w of PARTS[part] || []) for (const base of ['apps', 'packages', '']) {
    const d = path.join(dir, base, w);
    if (fs.existsSync(d)) return d;
  }
  return '';
}

/** Qué carpeta y comando levantan un proyecto: { dir, cmd, port } o null si no está claro. */
function serverPlan(root, part = '') {
  const scripts = scriptsOf(root);
  const own = (dir) => {
    const s = scriptsOf(dir);
    const name = ['dev', 'start'].find((x) => s[x] && !/\bexpo\b|--prefix|react-native/.test(s[x]));
    if (name) return { dir, cmd: `npm run ${name}`, port: portIn(s[name]) || (/vite/.test(s[name]) ? 5173 : 3000) };
    return fs.existsSync(path.join(dir, 'index.html')) ? { dir, cmd: '', port: 0 } : null;
  };
  if (part) {
    const key = Object.keys(scripts).find((k) => PARTS[part].some((w) => k === `${w}:dev` || k === `dev:${w}`));
    if (key) {
      const prefix = scripts[key].match(/--prefix\s+(\S+)/)?.[1];
      if (prefix) return own(path.join(root, prefix));
      const port = portIn(scripts[key]);
      return port ? { dir: root, cmd: `npm run ${key}`, port } : null;
    }
    const d = subdir(root, part);
    return d ? own(d) : null;
  }
  const web = subdir(root, 'web');
  return (scripts.dev && own(root)) || (web && own(web)) || own(root);
}

function scriptPlan(root, script, part = '') {
  const base = script === 'typecheck' ? ['typecheck', 'type-check', 'check:types'] : [script];
  if (part) {
    const scripts = scriptsOf(root);
    const key = Object.keys(scripts).find((k) => PARTS[part].some((w) => base.some((b) => k === `${w}:${b}` || k === `${b}:${w}`)));
    if (key) return { dir: root, script: key, body: scripts[key] };
  }
  const dir = part ? subdir(root, part) : root;
  const scripts = dir ? scriptsOf(dir) : {};
  const key = base.find((b) => scripts[b]);
  return key ? { dir, script: key, body: scripts[key] } : null;
}

const OPENABLE_RE = /\.(?:pdf|docx?|xlsx?|pptx?|odt|csv|txt|md|png|jpe?g|webp|gif|heic|mp4|mkv|mov|webm|mp3|m4a|wav|ogg|opus|zip|rar|7z)$/i;
function latestFile(dir) {
  let best = null;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isFile() || !OPENABLE_RE.test(e.name)) continue; // nunca abre instaladores ni scripts
      const full = path.join(dir, e.name);
      const at = fs.statSync(full).mtimeMs;
      if (!best || at > best.at) best = { full, name: e.name, at };
    }
  } catch {}
  return best;
}

const editorExe = (key) => (EDITORS[key] ? paths.programs(...EDITORS[key].exe) : null);
function defaultEditor() {
  const key = Object.keys(EDITORS).find((k) => editorExe(k));
  return key || '';
}

/** Comprueba que lo pedido exista y lo deja listo para ejecutar. null = que lo resuelva el modelo. */
async function resolve(m) {
  switch (m.kind) {
    case 'folder': {
      const known = FOLDERS[m.name]?.();
      if (known) return known.startsWith('shell:') || fs.existsSync(known) ? { ...m, target: known } : null;
      const p = findProject(m.name);
      return p ? { ...m, target: p.dir, name: p.name } : null;
    }
    case 'project': {
      const p = findProject(m.project);
      if (!p) return null;
      if (m.with === 'terminal') return { ...m, dir: p.dir, name: p.name };
      const editor = m.with || defaultEditor();
      const exe = editorExe(editor);
      return exe ? { ...m, dir: p.dir, name: p.name, exe, editor: EDITORS[editor].name } : null;
    }
    case 'app': {
      const app = await pcCache.findApp(m.target);
      return app && app.score >= 70 ? { ...m, app } : null;
    }
    case 'latest': {
      const f = latestFile(FOLDERS[m.from]());
      return f ? { ...m, file: f } : null;
    }
    case 'server_up': {
      const p = findProject(m.project);
      const plan = p && serverPlan(p.dir, m.part);
      return plan ? { ...m, name: p.name, plan } : null;
    }
    case 'server_down': {
      const p = findProject(m.project);
      return p ? { ...m, name: p.name, dir: p.dir } : null;
    }
    case 'script': {
      const p = findProject(m.project);
      const plan = p && scriptPlan(p.dir, m.script, m.part);
      return plan ? { ...m, name: p.name, plan } : null;
    }
    case 'restart_corvy': return deps.restartCorvy ? m : null;
    default: return m;
  }
}

// ---------------------------------------------------------------------------
// Ejecución
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastLines = (s, n = 8) => String(s).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => l.trim()).slice(-n).join('\n');

/** Mueve la ventana de una app recién abierta apenas aparece (hasta 10 s). */
async function placeWindow(target, before, { mode, max }) {
  for (let i = 0; i < 25; i++) {
    await sleep(400);
    pcCache.invalidateWindows();
    const win = await pcCache.findWindow(target).catch(() => null);
    if (!win || (i < 8 && before.has(win.hwnd))) continue; // si ya estaba abierta, espera un poco por la nueva
    if (mode) await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode });
    if (max) await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: 'max' });
    return true;
  }
  return false;
}

function runAdmin(target) {
  const ps = `Start-Process -FilePath '${target.replace(/'/g, "''")}' -Verb RunAs`;
  return new Promise((ok) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 60000 }, (e) => ok({ ok: !e })));
}

const SCRIPT_TIMEOUT_MS = 10 * 60 * 1000;
/** Corre un script del proyecto con prioridad baja, para no frenar el PC. */
function runScript({ dir, script }, ctl = {}) {
  const t0 = Date.now();
  return new Promise((ok) => {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `npm run ${script}`], { cwd: dir, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let out = '';
    let timedOut = false;
    const add = (d) => { out = (out + d).slice(-20000); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const kill = () => execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    ctl.stop = () => { ctl.stopped = true; kill(); return true; };
    const timer = setTimeout(() => { timedOut = true; kill(); }, SCRIPT_TIMEOUT_MS);
    child.on('error', (e) => { clearTimeout(timer); ok({ code: 1, out: e.message, s: 0 }); });
    child.on('close', (code) => { clearTimeout(timer); ok({ code, out, timedOut, s: Math.round((Date.now() - t0) / 1000) }); });
  });
}

const serveCli = (args) => new Promise((ok) => {
  execFile(process.execPath, [path.join(__dirname, '..', 'tools', 'serve.js'), ...args], { windowsHide: true, timeout: 150000, encoding: 'utf8' }, (e, out, err) => ok(String(out || err || e?.message || '').trim()));
});

const POWER = { off: ['Apago', 'El PC se apaga', '/s'], restart: ['Reinicio', 'El PC se reinicia', '/r'], sleep: ['Suspendo', '', ''] };
function delaySeconds(m, now = new Date()) {
  if (m.delayMin) return m.delayMin * 60;
  if (!m.at) return 30;
  const [h, min] = m.at.split(':').map(Number);
  const when = new Date(now);
  when.setHours(h, min, 0, 0);
  if (when <= now) when.setDate(when.getDate() + 1);
  return Math.round((when - now) / 1000);
}
/** Ya confirmado por el usuario. */
async function doPower(m) {
  if (m.mode === 'sleep') {
    const ps = 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)';
    setTimeout(() => execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true }, () => {}), 3000);
    return { ok: true, action: 'pc.power:sleep', message: 'Suspendiendo el PC en unos segundos.' };
  }
  const s = delaySeconds(m);
  const r = await deps.shutdown([POWER[m.mode][2], '/t', String(s)]);
  if (!r.ok) return { ok: false, action: 'pc.power', message: 'Windows no aceptó la orden. Puede que ya haya un apagado programado; di "cancela el apagado" y vuelve a pedirlo.' };
  return { ok: true, action: `pc.power:${m.mode}`, message: `${POWER[m.mode][1]} ${s < 90 ? `en ${s} segundos` : `a las ${new Date(Date.now() + s * 1000).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false })}`}. Si te arrepientes, di "cancela el apagado".` };
}

const HELP = [
  'Esto lo hago al instante, sin IA:',
  '• Abrir: "abre discord en el monitor 2", "abre cmd como administrador", "abre chrome, spotify y steam"',
  '• Sitios: "abre render", "abre nic.cl", "busca lofi en youtube", "googlea clima santiago"',
  '• Carpetas y archivos: "abre descargas", "abre la carpeta de Tiendita", "abre la última descarga"',
  '• Proyectos: "abre MiTaller en antigravity", "abre una terminal en Florista", "levanta la web de MiTaller", "corre los tests de Tiendita"',
  '• Windows: "abre la configuración de bluetooth", "saca una captura", "apaga los monitores", "apaga el pc a las 23:30"',
  '• Ventanas: "mueve chrome al otro monitor", "cierra la pestaña de youtube", "cierra todo menos discord"',
  'Y si repites una frase tuya: "aprende que modo foco significa cierra discord y silencia".'
].join('\n');

/** m ya viene de resolve(). Devuelve { ok, action, message } y, si tarda, slow() con el resultado final. */
async function execute(m) {
  const done = (action, message, r = { ok: true }) => (r.ok ? { ok: true, action, message } : { ok: false, action, message: r.error || 'No pude hacerlo.' });
  switch (m.kind) {
    case 'help': return done('pc.help', HELP);
    case 'url': return done('pc.url', `Abrí ${m.name}.`, await deps.openUrl(m.url));
    case 'folder': return done('pc.folder', `Abrí la carpeta ${m.name}.`, await deps.launch(m.target));
    case 'settings': return done('pc.settings', `Abrí la configuración de ${m.name}.`, await deps.launch(`ms-settings:${m.page}`));
    case 'latest': return done('pc.latest', `Abrí ${m.file.name}.`, await deps.launch(m.file.full));
    case 'project':
      if (m.with === 'terminal') return done('pc.terminal', `Abrí una terminal en ${m.name}.`, await deps.launch('cmd.exe', `/k cd /d "${m.dir}"`));
      return done('pc.project', `Abrí ${m.name} en ${m.editor}.`, await deps.launch(m.exe, `"${m.dir}"`));
    case 'app': {
      if (m.admin) {
        if (m.app.kind === 'uwp') return done('pc.launch', '', { ok: false, error: `Windows no permite abrir ${m.app.name} como administrador.` });
        const r = await runAdmin(m.app.target);
        return done('pc.launch:admin', `Abrí ${m.app.name} como administrador.`, r.ok ? r : { ok: false, error: `No se abrió ${m.app.name}: el permiso de administrador se rechazó o nadie lo aceptó en pantalla.` });
      }
      const before = new Set((await pcCache.getWindows({ maxAgeMs: 0 }).catch(() => [])).map((w) => w.hwnd));
      const r = await deps.launch(m.app.target);
      if (!r.ok) return done('pc.launch', '', r);
      const placed = await placeWindow(m.target, before, m);
      return done('pc.launch', placed ? `Abrí ${m.app.name}${m.mode ? ` en ${m.mode === 'next' ? 'el otro monitor' : m.mode.replace('monitor', 'el monitor ')}` : ''}${m.max ? ', maximizado' : ''}.` : `Abrí ${m.app.name}, pero su ventana no apareció a tiempo para moverla.`);
    }
    case 'close_tab': {
      const tabs = await pcCache.getBrowserTabs();
      const terms = pcCache.expandQueryTerms(m.target).map(squash);
      const tab = m.target ? tabs.find((x) => terms.some((q) => squash(x.title).includes(q) || squash(x.url).includes(q))) : tabs.find((x) => x.active);
      if (!tab) return done('pc.tab', '', { ok: false, error: tabs.length ? `No encontré una pestaña de "${m.target}".` : 'No veo pestañas: el navegador no está conectado a Corvy.' });
      return done('pc.tab', `Cerré la pestaña "${String(tab.title).slice(0, 60)}".`, await pcCache.closeBrowserTab(tab.id));
    }
    case 'screenshot': {
      const file = path.join(FOLDERS.capturas(), `pc-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`);
      const r = await pcDaemon.screenshot({ path: file });
      return done('pc.screenshot', `Aquí está.\n[ARCHIVO: ${file}]`, r);
    }
    case 'screens_off': return done('pc.screenoff', 'Pantallas apagadas. Vuelven al mover el mouse.', await pcDaemon.powerScreenOff());
    case 'restart_corvy': setTimeout(() => deps.restartCorvy(), 1500); return done('corvy.restart', 'Me reinicio; vuelvo en unos segundos.');
    case 'power': {
      const when = m.at ? ` a las ${m.at}` : m.delayMin ? ` en ${m.delayMin} min` : '';
      return { ok: true, pending: true, confirm: { kind: 'power', order: m }, action: 'pc.power:confirm', message: `¿${POWER[m.mode][0]} el PC${when}?${m.mode === 'sleep' ? ' Dejaré de responderte hasta que lo despiertes.' : ' Se cierra todo y lo que no esté guardado se pierde.'} Responde "sí" o "no".` };
    }
    case 'power_cancel': {
      const r = await deps.shutdown(['/a']);
      return done('pc.power:cancel', 'Cancelé el apagado.', r.ok ? r : { ok: false, error: 'No había ningún apagado programado.' });
    }
    case 'server_up': return {
      ok: true, action: 'pc.server:up', message: `Levantando ${m.name}…`,
      slow: async () => {
        const out = await serveCli(['up', m.plan.dir, ...(m.plan.port ? ['--port', String(m.plan.port)] : []), ...(m.plan.cmd ? ['--cmd', m.plan.cmd] : [])]);
        const url = out.match(/https?:\/\/\S+/)?.[0] || '';
        if (/^ARRIBA/.test(out)) return done('pc.server:up', `${m.name} está arriba: ${url}`);
        if (/^YA_ARRIBA/.test(out)) {
          // El puerto responde, pero puede ser otro proyecto: no se da por levantado algo que no es.
          const port = url.match(/:(\d+)/)?.[1];
          if (require('../tools/serve').serversOf(m.plan.dir).includes(port)) return done('pc.server:up', `${m.name} ya estaba arriba: ${url}`);
          return done('pc.server:up', '', { ok: false, error: `No levanté ${m.name}: el puerto ${port} ya lo usa otro programa (${url}). Puede ser este mismo proyecto abierto por fuera de Corvy.` });
        }
        return done('pc.server:up', '', { ok: false, error: `No pude levantar ${m.name}:\n${lastLines(out)}` });
      }
    };
    case 'server_down': {
      const { serversOf } = require('../tools/serve');
      const ports = serversOf(m.dir);
      if (!ports.length) return done('pc.server:down', '', { ok: false, error: `No tengo registrado ningún servidor de ${m.name} levantado por mí.` });
      for (const p of ports) await serveCli(['down', String(p)]);
      return done('pc.server:down', `Apagué ${m.name} (puerto ${ports.join(', ')}).`);
    }
    case 'script':
      if (/playwright|puppeteer|cypress/i.test(m.plan.body)) return done('pc.script', '', { ok: false, error: `No lo corrí: "${m.plan.script}" de ${m.name} usa un navegador automatizado, y en este PC no se usan.` });
      return {
        ok: true, action: `pc.script:${m.plan.script}`, message: `Corriendo ${m.plan.script} en ${m.name}…`,
        slow: async (ctl) => {
          const r = await runScript(m.plan, ctl);
          if (ctl?.stopped) return { ok: false, action: `pc.script:${m.plan.script}`, message: `Detuve ${m.plan.script} de ${m.name}.` };
          const head = r.timedOut ? `Corté ${m.plan.script} de ${m.name} a los 10 minutos.` : r.code === 0 ? `${m.plan.script} de ${m.name}: pasó en ${r.s} s.` : `${m.plan.script} de ${m.name}: falló en ${r.s} s.`;
          return { ok: r.code === 0, action: `pc.script:${m.plan.script}`, message: `${head}\n${lastLines(r.out)}` };
        }
      };
    default: return null;
  }
}

/** Sitio conocido por su nombre exacto ("render", "app store connect"). */
const siteUrl = (name) => { const k = norm(name).replace(/\s+/g, ' '); return SITES[k] || require('../browser/web-intents').SITES[k] || null; };

module.exports = { configure, openWithWindows, parse, resolve, execute, doPower, findProject, siteUrl, serverPlan, scriptPlan, delaySeconds, latestFile };

if (require.main === module) {
  const arg = process.argv.slice(2).join(' ').trim();
  if (arg && arg !== 'selftest') {
    // Con el servidor encendido: usa el navegador conectado, los permisos y las confirmaciones del panel.
    const token = (() => { try { return JSON.parse(fs.readFileSync(path.join(paths.DATA_DIR, 'config.json'), 'utf8')).panelToken || ''; } catch { return ''; } })();
    fetch('http://127.0.0.1:4322/api/fast-path', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-corvy-token': token }, body: JSON.stringify({ action: 'run', text: arg }) })
      .then((r) => r.json())
      .then((d) => { console.log(`${d.ok ? 'OK' : 'NO'}: ${d.message}`); process.exitCode = d.ok ? 0 : 1; })
      .catch((e) => { console.error(`NO: Corvy no respondió (${e.message})`); process.exitCode = 1; });
  } else selftest().catch((e) => { console.error(e); process.exit(1); });
}

async function selftest() {
  const assert = require('assert');
  const k = (t) => { const m = parse(t); return m && m.kind; };
  const has = (t, o) => { const m = parse(t); for (const [key, v] of Object.entries(o)) assert.deepStrictEqual(m?.[key], v, `${t} -> ${key}: ${JSON.stringify(m)}`); };

  has('abre nic.cl', { kind: 'url', url: 'https://nic.cl' });
  has('Abre https://litter.catbox.moe/RmTnn4', { kind: 'url', url: 'https://litter.catbox.moe/RmTnn4' });
  has('abre localhost:3000', { url: 'http://localhost:3000' });
  has('busca lofi en youtube', { url: 'https://www.youtube.com/results?search_query=lofi' });
  has('abre descargas', { kind: 'folder', name: 'descargas' });
  has('abre la carpeta de MiTaller', { kind: 'folder', name: 'mitaller' });
  has('abre la configuración de bluetooth', { kind: 'settings', page: 'bluetooth' });
  has('abre el proyecto de Florista', { kind: 'project', project: 'florista', with: '' });
  has('abre mitaller en vs code', { kind: 'project', project: 'mitaller', with: 'vscode' });
  has('abre una terminal en Tiendita', { kind: 'project', project: 'tiendita', with: 'terminal' });
  has('abre cmd como administrador', { kind: 'app', target: 'cmd', admin: true });
  has('abre discord en el monitor 2', { kind: 'app', target: 'discord', mode: 'monitor2' });
  has('abre spotify en la otra pantalla', { kind: 'app', target: 'spotify', mode: 'next' });
  has('abre spotify maximizado', { kind: 'app', target: 'spotify', max: true });
  has('levanta la web de mitaller', { kind: 'server_up', project: 'mitaller', part: 'web' });
  has('levanta la api de mitaller', { kind: 'server_up', project: 'mitaller', part: 'api' });
  has('inicia el proyecto de florista', { kind: 'server_up', project: 'florista' });
  has('levanta florista', { kind: 'server_up', project: 'florista' });
  has('apaga el servidor de florista', { kind: 'server_down', project: 'florista' });
  has('corre los tests de la api de mitaller', { kind: 'script', script: 'test', part: 'api', project: 'mitaller' });
  has('ejecuta npm run build en tiendita', { kind: 'script', script: 'build', project: 'tiendita' });
  has('apaga el pc', { kind: 'power', mode: 'off' });
  has('Apaga pc', { kind: 'power', mode: 'off' });
  has('reinicia el pc en 10 minutos', { kind: 'power', mode: 'restart', delayMin: 10 });
  has('apaga el computador a las 23:30', { at: '23:30' });
  has('cierra la pestaña de wsp', { kind: 'close_tab', target: 'wsp' });
  assert.deepStrictEqual(['saca una captura', 'apaga los monitores', 'reinicia corvy', 'cancela el apagado', 'abre la última descarga', 'qué órdenes rápidas tienes'].map(k), ['screenshot', 'screens_off', 'restart_corvy', 'power_cancel', 'latest', 'help']);
  // Lo que sigue siendo del modelo o de la ruta de siempre, y lo que nunca se ejecuta solo.
  for (const t of ['abre discord', 'abre nic.cl en el pc de ana', 'abre NIC Chile en el PC de Ana', 'apaga los monitores de ana', 'apaga los ventiladores', 'ejecuta npm run deploy en tiendita', 'corre npm publish en tiendita',
    'saca una captura del repositorio', 'inicia sesión', 'inicia discord', 'levanta', 'abre el archivo informe.pdf', 'apaga el pc a las 45:00', 'no apagues el pc', 'abre la configuración de mi tienda']) assert.strictEqual(k(t), null, t);

  // Proyectos: carpetas de mentira, nada se abre.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-launch-'));
  const mk = (rel, pkg) => { const d = path.join(tmp, rel); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(pkg)); return d; };
  const rent = mk('Chambas/MiTaller', { scripts: { start: 'npm --prefix apps/mobile start', 'api:dev': 'cd apps/api && uvicorn app:app --port 8000', 'sitio:dev': 'npm --prefix apps/web run dev', 'api:test': 'pytest -q' } });
  const web = mk('Chambas/MiTaller/apps/web', { scripts: { dev: 'next dev -p 3001', test: 'playwright test' } });
  mk('Apps/Florista', { scripts: { dev: 'vite' } });
  mk('Apps/Mi-App', {});
  mk('Archivo/Florista', {});
  const calls = [];
  const saved = { ...deps };
  configure({ projectsDir: () => tmp, launch: async (...a) => { calls.push(a); return { ok: true }; }, openUrl: async (u) => { calls.push([u]); return { ok: true }; }, shutdown: async (a) => { calls.push(a); return { ok: true }; } });
  try {
    assert.strictEqual(findProject('mitaller').dir, rent);
    assert.strictEqual(findProject('florist').name, 'Florista', 'una letra menos, y sin confundirse con el archivado');
    assert.strictEqual(findProject('mi app').name, 'Mi-App');
    assert.strictEqual(findProject('sandwich'), null);
    assert.deepStrictEqual(serverPlan(rent, 'api'), { dir: rent, cmd: 'npm run api:dev', port: 8000 });
    assert.deepStrictEqual(serverPlan(rent, 'web'), { dir: web, cmd: 'npm run dev', port: 3001 });
    assert.deepStrictEqual(serverPlan(rent), { dir: web, cmd: 'npm run dev', port: 3001 }, 'sin parte: la web, no la app móvil');
    assert.strictEqual(serverPlan(rent, 'admin'), null);
    assert.strictEqual(scriptPlan(rent, 'test', 'api').script, 'api:test');
    const go = async (t) => { const r = await resolve(parse(t)); return r && execute(r); };
    assert.ok((await go('abre una terminal en mitaller')).ok);
    assert.deepStrictEqual(calls.pop(), ['cmd.exe', `/k cd /d "${rent}"`]);
    assert.ok((await go('abre nic.cl')).ok);
    assert.deepStrictEqual(calls.pop(), ['https://nic.cl']);
    assert.ok(/navegador automatizado/.test((await go('corre los tests de la web de mitaller')).message));
    assert.strictEqual(await go('levanta la web de sandwich'), null);
    const ask = await go('apaga el pc en 10 minutos');
    assert.ok(ask.pending && ask.confirm.kind === 'power' && !calls.length, 'apagar solo pregunta');
    await doPower(ask.confirm.order);
    assert.deepStrictEqual(calls.pop(), ['/s', '/t', '600']);
    assert.strictEqual(delaySeconds({ at: '01:00' }, new Date(2026, 0, 1, 23, 0)), 7200, 'una hora ya pasada es la de mañana');
    fs.writeFileSync(path.join(tmp, 'a.pdf'), 'x');
    fs.writeFileSync(path.join(tmp, 'virus.exe'), 'x');
    assert.strictEqual(latestFile(tmp).name, 'a.pdf', 'nunca abre un ejecutable descargado');
  } finally {
    configure(saved);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('OK launcher.js');
  process.exit(0);
}
