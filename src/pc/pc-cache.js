/**
 * Corvy — Caché vivo de estado del PC (ventanas, procesos, pestañas) e índice de apps instaladas.
 * Evita escanear disco o abrir PowerShell en cada comando.
 *
 * Autotest: node src/pc/pc-cache.js test
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');
const pcDaemon = require('./pc-daemon');

const ROOT = path.join(__dirname, '..', '..');
const APPS_CACHE_PATH = path.join(ROOT, 'data', 'pc-apps-cache.json');
const APPS_TTL_MS = 30 * 60 * 1000;

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const APP_ALIASES = {
  dc: ['discord'],
  discord: ['discord'],
  vscode: ['visual studio code', 'code'],
  'vs code': ['visual studio code', 'code'],
  'visual studio code': ['visual studio code', 'code'],
  code: ['visual studio code', 'code'],
  chrome: ['google chrome', 'chrome'],
  'google chrome': ['google chrome', 'chrome'],
  brave: ['brave', 'brave browser'],
  edge: ['microsoft edge', 'msedge'],
  spoti: ['spotify'],
  spotify: ['spotify'],
  steam: ['steam'],
  obs: ['obs studio', 'obs64', 'obs'],
  notion: ['notion'],
  slack: ['slack'],
  telegram: ['telegram', 'telegram desktop'],
  whatsapp: ['whatsapp'],
  wt: ['windows terminal', 'terminal', 'wt'],
  terminal: ['windows terminal', 'terminal', 'wt'],
  powershell: ['powershell', 'windows powershell', 'pwsh'],
  cmd: ['command prompt', 'simbolo del sistema', 'cmd'],
  consola: ['windows terminal', 'cmd'],
  explorador: ['file explorer', 'explorador de archivos', 'explorer'],
  archivos: ['file explorer', 'explorador de archivos', 'explorer'],
  explorer: ['file explorer', 'explorador de archivos', 'explorer'],
  calculadora: ['calculator', 'calculadora', 'calc'],
  calc: ['calculator', 'calculadora', 'calc'],
  'bloc de notas': ['notepad', 'bloc de notas'],
  notepad: ['notepad', 'bloc de notas'],
  configuracion: ['settings', 'configuracion', 'ms-settings:'],
  ajustes: ['settings', 'configuracion', 'ms-settings:'],
  settings: ['settings', 'configuracion', 'ms-settings:'],
  'administrador de tareas': ['task manager', 'administrador de tareas', 'taskmgr'],
  'task manager': ['task manager', 'administrador de tareas', 'taskmgr'],
  vlc: ['vlc', 'vlc media player'],
  figma: ['figma'],
  postman: ['postman'],
  word: ['word', 'winword'],
  excel: ['excel'],
  powerpoint: ['powerpoint', 'powerpnt'],
  ppt: ['powerpoint', 'powerpnt'],
  // Abreviaturas y nombres mal transcritos por voz ("break" = brave): se prueban después del texto literal.
  yt: ['youtube'],
  'you tube': ['youtube'],
  ds: ['discord'],
  disc: ['discord'],
  spoty: ['spotify'],
  break: ['brave'],
  brei: ['brave'],
  breiv: ['brave'],
  braiv: ['brave'],
  crome: ['google chrome', 'chrome'],
  chrom: ['google chrome', 'chrome'],
  wsp: ['whatsapp'],
  wasap: ['whatsapp'],
  guasap: ['whatsapp'],
  ig: ['instagram'],
  insta: ['instagram'],
  tw: ['twitch'],
  lol: ['leagueclientux', 'league of legends'],
  league: ['leagueclientux', 'league of legends'],
  valo: ['valorant'],
  riot: ['riotclientux', 'riot client'],
  vsc: ['visual studio code', 'code'],
  'anti gravity': ['antigravity'],
  'anti curvy': ['antigravity'],
  anticurvy: ['antigravity'],
  'editor de codigo': ['visual studio code', 'code']
};

const BROWSER_PROC_RE = /^(?:chrome|brave|msedge|firefox|opera|vivaldi|arc)$/;
const isBrowserProcess = (proc) => BROWSER_PROC_RE.test(norm(proc));

// Distancia de edición con transposición (OSA): "discrod" -> "discord" = 1.
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[m][n];
}
// Términos cortos ("yt", "lol") solo como palabra completa: "yt" no debe calzar con "python".
function containsTerm(text, term) {
  const t = norm(text);
  if (term.length >= 4) return t.includes(term);
  return new RegExp(`(?:^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9]|$)`).test(t);
}

const BUILTIN_APPS = [
  { name: 'Calculadora', target: 'calc.exe', kind: 'builtin', aliases: ['calc', 'calculator', 'calculadora'] },
  { name: 'Bloc de notas', target: 'notepad.exe', kind: 'builtin', aliases: ['notepad', 'bloc de notas'] },
  { name: 'Explorador de archivos', target: 'explorer.exe', kind: 'builtin', aliases: ['explorer', 'explorador', 'archivos'] },
  { name: 'Símbolo del sistema', target: 'cmd.exe', kind: 'builtin', aliases: ['cmd', 'command prompt'] },
  { name: 'Windows Terminal', target: 'wt.exe', kind: 'builtin', aliases: ['wt', 'terminal', 'consola'] },
  { name: 'Configuración', target: 'ms-settings:', kind: 'builtin', aliases: ['settings', 'configuracion', 'ajustes'] },
  { name: 'Administrador de tareas', target: 'taskmgr.exe', kind: 'builtin', aliases: ['taskmgr', 'task manager', 'administrador de tareas'] }
];

const state = {
  windows: [],
  windowsAt: 0,
  processes: [],
  processesAt: 0,
  apps: [],
  appsAt: 0,
  browserTabsProvider: null,
  browserTabCloser: null,
  pollTimer: null,
  indexingPromise: null
};

function expandQueryTerms(query) {
  const q = norm(query);
  if (!q) return [];
  const terms = new Set([q]);
  if (APP_ALIASES[q]) {
    for (const a of APP_ALIASES[q]) terms.add(norm(a));
  }
  return [...terms];
}

function setBrowserTabsProvider(fn) {
  state.browserTabsProvider = typeof fn === 'function' ? fn : null;
}

function setBrowserTabCloser(fn) {
  state.browserTabCloser = typeof fn === 'function' ? fn : null;
}

async function closeBrowserTab(tabId) {
  if (!state.browserTabCloser) return { ok: false, error: 'Sin navegador conectado.' };
  try {
    await state.browserTabCloser(tabId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function getBrowserTabs() {
  if (!state.browserTabsProvider) return [];
  try {
    const tabs = await state.browserTabsProvider();
    return Array.isArray(tabs) ? tabs : [];
  } catch {
    return [];
  }
}

async function refreshWindows() {
  const wins = await pcDaemon.windows();
  state.windows = wins;
  state.windowsAt = Date.now();
  return wins;
}

async function getWindows({ maxAgeMs = 1500, force = false } = {}) {
  if (!force && state.windows.length && Date.now() - state.windowsAt < maxAgeMs) {
    return state.windows;
  }
  return refreshWindows();
}

async function refreshProcesses() {
  const procs = await pcDaemon.processes();
  state.processes = procs;
  state.processesAt = Date.now();
  return procs;
}

async function getProcesses({ maxAgeMs = 3000, force = false } = {}) {
  if (!force && state.processes.length && Date.now() - state.processesAt < maxAgeMs) {
    return state.processes;
  }
  return refreshProcesses();
}

function invalidateWindows() {
  state.windowsAt = 0;
}

function startLivePolling({ intervalMs = 1500 } = {}) {
  if (state.pollTimer) return;
  refreshWindows().catch(() => {});
  state.pollTimer = setInterval(() => {
    refreshWindows().catch(() => {});
  }, intervalMs);
  if (state.pollTimer.unref) state.pollTimer.unref();
}

function stopLivePolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

/**
 * Busca una ventana por nombre de proceso o título. Devuelve una copia con matchedBy:
 * 'process' | 'title' | 'fuzzy' | 'id'. Con monitor (1 = principal) solo mira ese monitor.
 */
async function findWindow(query, { refresh = true, monitor = null } = {}) {
  const q = String(query || '').trim();
  if (!q) return null;
  let wins = await getWindows({ maxAgeMs: refresh ? 1200 : 10000 });
  if (/^\d+$/.test(q)) {
    const n = Number(q);
    const hit = wins.find((w) => w.pid === n || w.hwnd === n);
    return hit ? { ...hit, matchedBy: 'id' } : null;
  }
  if (monitor) wins = wins.filter((w) => Number(w.monitor) === Number(monitor));
  const terms = expandQueryTerms(q);
  const tag = (w, matchedBy, term) => (w ? { ...w, matchedBy, term } : null);

  for (const term of terms) {
    const exactProc = wins.find((w) => norm(w.process) === term);
    if (exactProc) return tag(exactProc, 'process', term);
  }
  for (const term of terms) {
    if (term.length < 3) continue;
    const startsProc = wins.find((w) => norm(w.process).startsWith(term));
    if (startsProc) return tag(startsProc, 'process', term);
  }
  for (const term of terms) {
    if (term.length < 4) continue;
    const inclProc = wins.find((w) => norm(w.process).includes(term));
    if (inclProc) return tag(inclProc, 'process', term);
  }
  for (const term of terms) {
    const inclTitle = wins.find((w) => containsTerm(w.title, term));
    if (inclTitle) return tag(inclTitle, 'title', term);
  }
  // Último recurso: un error de tipeo o de dictado en el nombre del proceso ("spotfy", "discrod").
  const base = norm(q);
  if (base.length >= 5 && !/\s/.test(base)) {
    const max = base.length >= 8 ? 2 : 1;
    let best = null;
    for (const w of wins) {
      const dist = editDistance(base, norm(w.process));
      if (dist <= max && (!best || dist < best.dist)) best = { w, dist };
    }
    if (best) return tag(best.w, 'fuzzy', base);
  }
  return null;
}

const SKIP_SHORTCUT_RE = /(uninstall|desinstalar|readme|leeme|help|ayuda|manual|license|update|updater|repair)/i;

function walkShortcuts(dir, depth, out) {
  if (depth < 0 || !dir || !fs.existsSync(dir)) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkShortcuts(full, depth - 1, out);
    } else if (/\.(lnk|url|exe)$/i.test(e.name)) {
      if (SKIP_SHORTCUT_RE.test(e.name)) continue;
      const base = e.name.replace(/\.(lnk|url|exe)$/i, '').trim();
      if (!base) continue;
      out.push({
        name: base,
        target: full,
        kind: e.name.toLowerCase().endsWith('.lnk') ? 'shortcut' : e.name.toLowerCase().endsWith('.url') ? 'url' : 'exe'
      });
    }
  }
}

function scanStartAppsFolder() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'],
      { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        try {
          const parsed = JSON.parse(stdout.trim());
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          resolve(rows
            .filter((r) => r && r.Name && r.AppID && !SKIP_SHORTCUT_RE.test(r.Name))
            .map((r) => ({
              name: String(r.Name).trim(),
              target: `shell:AppsFolder\\${String(r.AppID).trim()}`,
              kind: 'uwp'
            })));
        } catch {
          resolve([]);
        }
      }
    );
  });
}

function loadAppsFromDisk() {
  try {
    if (!fs.existsSync(APPS_CACHE_PATH)) return null;
    const data = JSON.parse(fs.readFileSync(APPS_CACHE_PATH, 'utf8'));
    if (Array.isArray(data.apps) && data.apps.length) {
      state.apps = data.apps;
      state.appsAt = Number(data.updatedAt || 0);
      return data;
    }
  } catch {}
  return null;
}

async function indexApps({ force = false, includeStartApps = true } = {}) {
  if (!force && state.apps.length && Date.now() - state.appsAt < APPS_TTL_MS) {
    return state.apps;
  }
  if (!force && !state.apps.length) {
    const disk = loadAppsFromDisk();
    if (disk && Date.now() - state.appsAt < APPS_TTL_MS) {
      return state.apps;
    }
  }
  if (state.indexingPromise) return state.indexingPromise;

  state.indexingPromise = (async () => {
    const collected = [...BUILTIN_APPS];
    const startDirs = [
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(os.homedir(), 'Desktop'),
      path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')
    ];
    for (const d of startDirs) walkShortcuts(d, 3, collected);

    const localPrograms = path.join(os.homedir(), 'AppData', 'Local', 'Programs');
    walkShortcuts(localPrograms, 2, collected);

    if (includeStartApps) {
      const uwp = await scanStartAppsFolder();
      collected.push(...uwp);
    }

    // Deduplicar por nombre normalizado + tipo (priorizando shortcut > exe > uwp > builtin)
    const prio = { builtin: 4, shortcut: 3, exe: 2, uwp: 1, url: 1 };
    const byKey = new Map();
    for (const app of collected) {
      const key = norm(app.name);
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev || (prio[app.kind] || 0) > (prio[prev.kind] || 0)) {
        byKey.set(key, app);
      }
    }

    const apps = [...byKey.values()];
    state.apps = apps;
    state.appsAt = Date.now();
    try {
      fs.mkdirSync(path.dirname(APPS_CACHE_PATH), { recursive: true });
      writeFileAtomic(APPS_CACHE_PATH, JSON.stringify({ updatedAt: state.appsAt, apps }, null, 2), 'utf8');
    } catch {}
    return apps;
  })().finally(() => {
    state.indexingPromise = null;
  });

  return state.indexingPromise;
}

async function findApp(query) {
  const q = norm(query);
  if (!q) return null;
  const apps = await indexApps();
  const terms = expandQueryTerms(q);

  let best = null;
  let bestScore = 0;

  for (const app of apps) {
    const nameN = norm(app.name);
    const aliases = Array.isArray(app.aliases) ? app.aliases.map(norm) : [];
    const targetN = norm(path.basename(app.target || '').replace(/\.[^.]+$/, ''));

    let score = 0;
    for (const term of terms) {
      if (nameN === term || aliases.includes(term) || targetN === term) score = Math.max(score, 100);
      else if (nameN.startsWith(term) || targetN.startsWith(term)) score = Math.max(score, 80);
      else if (new RegExp(`(^|\\s)${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(nameN)) score = Math.max(score, 70);
      else if (nameN.includes(term) || targetN.includes(term)) score = Math.max(score, 50);
    }
    if (score > 0) {
      if (app.kind === 'shortcut') score += 5;
      else if (app.kind === 'builtin') score += 4;
      else if (app.kind === 'exe') score += 3;
      if (score > bestScore) {
        bestScore = score;
        best = { ...app, score };
      }
    }
  }
  // Mal dictado o con una letra cambiada ("after burner", "after werner" = MSI Afterburner): solo si hay un único parecido.
  if (!best) {
    const flat = q.replace(/[^a-z0-9]/g, '');
    const max = flat.length >= 8 ? 2 : 1;
    if (flat.length >= 5) {
      const near = [];
      for (const app of apps) {
        const words = norm(app.name).split(/[^a-z0-9]+/).filter((w) => w.length >= 5);
        const dist = Math.min(...[norm(app.name).replace(/[^a-z0-9]/g, ''), ...words].map((w) => editDistance(flat, w)));
        if (dist <= max) near.push({ app, dist });
      }
      near.sort((a, b) => a.dist - b.dist || a.app.name.length - b.app.name.length);
      // "MSI Afterburner" y "MSI Afterburner skin format reference" son la misma app; dos nombres distintos son una duda.
      if (near.length && near.every((x) => x.dist > near[0].dist || norm(x.app.name).startsWith(norm(near[0].app.name)))) best = { ...near[0].app, score: 75 };
    }
  }

  return best;
}

function getSnapshot() {
  return {
    windowsCount: state.windows.length,
    windowsAt: state.windowsAt,
    processesCount: state.processes.length,
    appsCount: state.apps.length,
    appsAt: state.appsAt
  };
}

module.exports = {
  APP_ALIASES,
  expandQueryTerms,
  setBrowserTabsProvider,
  getBrowserTabs,
  setBrowserTabCloser,
  closeBrowserTab,
  isBrowserProcess,
  editDistance,
  // Solo pruebas: fija la lista de ventanas sin consultar al daemon.
  _setAppsForTest(apps) { state.apps = apps; state.appsAt = Date.now() + 1e12; },
  _setWindowsForTest(wins) { state.windows = wins; state.windowsAt = Date.now() + 1e12; },
  refreshWindows,
  getWindows,
  refreshProcesses,
  getProcesses,
  invalidateWindows,
  startLivePolling,
  stopLivePolling,
  findWindow,
  indexApps,
  findApp,
  getSnapshot
};

if (require.main === module) {
  const arg = process.argv[2] || 'test';
  if (arg === 'test') {
    (async () => {
      const assert = require('assert');
      const t0 = Date.now();
      const apps = await indexApps();
      const t1 = Date.now();
      assert.ok(apps.length >= BUILTIN_APPS.length);
      const calc = await findApp('calculadora');
      assert.ok(calc && calc.target === 'calc.exe');
      const wins = await getWindows({ force: true });
      assert.ok(Array.isArray(wins));
      console.log(`OK pc-cache.js (apps=${apps.length} en ${t1 - t0}ms, windows=${wins.length})`);
      pcDaemon.shutdown();
      process.exit(0);
    })().catch((e) => {
      console.error(e);
      pcDaemon.shutdown();
      process.exit(1);
    });
  }
}
