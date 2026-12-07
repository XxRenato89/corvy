/**
 * Corvy — Modo Gaming automático: detecta juegos (lista fija, Steam y pantalla completa) para no robar foco,
 * activar perfil de energía/GPU, mostrar toast discreto y entregar resumen al salir.
 * Autotest: node src/pc/gaming.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let FILE = path.join(__dirname, '..', '..', 'data', 'gaming.json');

const KNOWN_GAMES_RE = /\b(league of legends|leagueclient|riotclient|valorant|titanfall2|cs2|csgo|overwatch|fortnite|eldenring|genshin|dota2|rocketleague|r5apex|minecraft|javaw|cyberpunk|witcher3|gta5|starcraft|pubg|roblox)\b/i;
const NOT_GAME_FS_RE = /\b(explorer|shellexperiencehost|searchhost|lockapp|dwm|chrome|brave|msedge|firefox|code|antigravity|windowsterminal|powershell|cmd|obs64|discord|steam|corvy)\b/i;

const DEFAULT_GAMES = [
  { id: 'preset-lol', name: 'League of Legends', process: 'League of Legends|LeagueClient|LeagueClientUx', source: 'preset', enabled: true },
  { id: 'preset-valorant', name: 'VALORANT', process: 'VALORANT|VALORANT-Win64-Shipping|RiotClientServices', source: 'preset', enabled: true },
  { id: 'preset-titanfall2', name: 'Titanfall 2', process: 'Titanfall2', source: 'preset', enabled: true },
  { id: 'preset-cs2', name: 'Counter-Strike 2', process: 'cs2|csgo', source: 'preset', enabled: true },
  { id: 'preset-overwatch', name: 'Overwatch 2', process: 'Overwatch', source: 'preset', enabled: true },
  { id: 'preset-fortnite', name: 'Fortnite', process: 'FortniteClient-Win64-Shipping', source: 'preset', enabled: true },
  { id: 'preset-eldenring', name: 'Elden Ring', process: 'eldenring', source: 'preset', enabled: true },
  { id: 'preset-rocketleague', name: 'Rocket League', process: 'RocketLeague', source: 'preset', enabled: true },
  { id: 'preset-minecraft', name: 'Minecraft', process: 'javaw|Minecraft', source: 'preset', enabled: true }
];

const DEFAULT_CONFIG = {
  enabled: true,
  powerOnGaming: true,
  gpuProfile: 'gpu_settings_optimizado.xml',
  gpuRestore: 'default',
  waToast: true,
  waFilter: 'all',
  waVipChats: [],
  toastCorner: 'bottom-right',
  detectFullscreen: true,
  games: DEFAULT_GAMES
};

const STEAM_IGNORE_APPIDS = new Set(['228980']);
const STEAM_IGNORE_NAME_RE = /\b(steamworks|proton|steamvr|redistributable|soundtrack|dedicated server|sdk)\b/i;
const EXE_IGNORE_RE = /(unins|crashreport|unitycrashhandler|setup|install|redist|vcredist|dxsetup|easyanticheat|battleye|launcher_updater)/i;

function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const games = Array.isArray(src.games) && src.games.length
    ? src.games.map((g) => ({
      id: String(g.id || `g-${Date.now()}`),
      name: String(g.name || 'Juego').trim(),
      process: String(g.process || '').trim(),
      source: ['steam', 'preset', 'manual'].includes(g.source) ? g.source : 'manual',
      enabled: g.enabled !== false,
      ...(g.appId ? { appId: String(g.appId) } : {})
    })).filter((g) => g.name)
    : DEFAULT_GAMES.map((g) => ({ ...g }));

  return {
    enabled: src.enabled !== false,
    powerOnGaming: src.powerOnGaming !== false,
    gpuProfile: typeof src.gpuProfile === 'string' ? src.gpuProfile : DEFAULT_CONFIG.gpuProfile,
    gpuRestore: src.gpuRestore === 'none' ? 'none' : 'default',
    waToast: src.waToast !== false,
    waFilter: src.waFilter === 'vip' ? 'vip' : 'all',
    waVipChats: Array.isArray(src.waVipChats) ? src.waVipChats.map((x) => String(x).trim()).filter(Boolean) : [],
    toastCorner: ['bottom-right', 'top-right', 'bottom-left', 'top-left'].includes(src.toastCorner) ? src.toastCorner : 'bottom-right',
    detectFullscreen: src.detectFullscreen !== false,
    games
  };
}

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return normalizeConfig(raw);
  } catch {
    return normalizeConfig({});
  }
}

function saveConfig(patch = {}) {
  const cur = loadConfig();
  const next = normalizeConfig({ ...cur, ...patch });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function addGame({ name, process: procName = '' }) {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('Escribe el nombre del juego.');
  const cfg = loadConfig();
  const cleanProc = String(procName || cleanName.replace(/\.exe$/i, '').replace(/\s+/g, '')).trim().slice(0, 120);
  const id = `manual-${Date.now().toString(36)}`;
  const entry = { id, name: cleanName, process: cleanProc, source: 'manual', enabled: true };
  cfg.games.unshift(entry);
  return saveConfig({ games: cfg.games });
}

function toggleGame(id, enabled) {
  const cfg = loadConfig();
  const idx = cfg.games.findIndex((g) => g.id === id);
  if (idx < 0) throw new Error('No encontré ese juego en la lista.');
  cfg.games[idx].enabled = Boolean(enabled);
  return saveConfig({ games: cfg.games });
}

function removeGame(id) {
  const cfg = loadConfig();
  const next = cfg.games.filter((g) => g.id !== id);
  if (next.length === cfg.games.length) throw new Error('No encontré ese juego en la lista.');
  return saveConfig({ games: next });
}

function matchGamePattern(fg, game) {
  const proc = String(fg?.process || '').toLowerCase();
  const title = String(fg?.title || '').toLowerCase();
  if (!proc && !title) return false;
  const tokens = String(game.process || '')
    .split('|')
    .map((s) => s.trim().replace(/\.exe$/i, '').toLowerCase())
    .filter(Boolean);
  for (const tok of tokens) {
    if (proc === tok || proc.includes(tok) || title.includes(tok)) return true;
  }
  const nameLow = String(game.name || '').toLowerCase();
  if (nameLow.length >= 4 && title.includes(nameLow)) return true;
  return false;
}

function isGameForeground(fg, cfg = null) {
  if (!fg) return false;
  if (cfg) {
    if (cfg.enabled === false) return false;
    const matched = (cfg.games || []).find((g) => matchGamePattern(fg, g));
    if (matched) return matched.enabled !== false;
    if (cfg.detectFullscreen !== false && fg.fullscreen && fg.process && !NOT_GAME_FS_RE.test(fg.process)) {
      return true;
    }
    return false;
  }
  const hay = `${fg.process || ''} ${fg.title || ''}`;
  if (KNOWN_GAMES_RE.test(hay)) return true;
  if (fg.fullscreen && fg.process && !NOT_GAME_FS_RE.test(fg.process)) return true;
  return false;
}

function parseLibraryFolders(vdfText) {
  const dirs = [];
  for (const m of String(vdfText || '').matchAll(/"path"\s+"([^"]+)"/gi)) {
    dirs.push(m[1].replace(/\\\\/g, '\\'));
  }
  return [...new Set(dirs)];
}

function parseAppManifest(acfText) {
  const text = String(acfText || '');
  const appId = (text.match(/"appid"\s+"(\d+)"/i) || [])[1] || '';
  const name = (text.match(/"name"\s+"([^"]+)"/i) || [])[1] || '';
  const installdir = (text.match(/"installdir"\s+"([^"]+)"/i) || [])[1] || '';
  if (!appId || !name) return null;
  return { appId, name, installdir };
}

function findSteamPath() {
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/i);
    if (m && fs.existsSync(m[1].trim())) return m[1].trim();
  } catch {}
  for (const p of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam', 'D:\\Steam', 'D:\\SteamLibrary']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function findExeNames(gameDir) {
  try {
    return fs.readdirSync(gameDir)
      .filter((f) => /\.exe$/i.test(f) && !EXE_IGNORE_RE.test(f))
      .slice(0, 4)
      .map((f) => f.replace(/\.exe$/i, ''));
  } catch {
    return [];
  }
}

function scanSteamGames(steamRoot = findSteamPath()) {
  if (!steamRoot || !fs.existsSync(steamRoot)) {
    return { ok: false, message: 'No encontré Steam instalado en este PC.', added: 0, total: 0, config: loadConfig() };
  }
  const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
  let libDirs = [steamRoot];
  if (fs.existsSync(vdfPath)) {
    try {
      const parsed = parseLibraryFolders(fs.readFileSync(vdfPath, 'utf8'));
      if (parsed.length) libDirs = [...new Set([steamRoot, ...parsed])];
    } catch {}
  }

  const found = [];
  for (const lib of libDirs) {
    const appsDir = path.join(lib, 'steamapps');
    if (!fs.existsSync(appsDir)) continue;
    let files = [];
    try { files = fs.readdirSync(appsDir).filter((f) => /^appmanifest_\d+\.acf$/i.test(f)); } catch { continue; }
    for (const f of files) {
      try {
        const meta = parseAppManifest(fs.readFileSync(path.join(appsDir, f), 'utf8'));
        if (!meta || STEAM_IGNORE_APPIDS.has(meta.appId) || STEAM_IGNORE_NAME_RE.test(meta.name)) continue;
        const gameDir = meta.installdir ? path.join(appsDir, 'common', meta.installdir) : '';
        const exes = gameDir ? findExeNames(gameDir) : [];
        found.push({
          id: `steam-${meta.appId}`,
          appId: meta.appId,
          name: meta.name,
          process: exes.length ? exes.join('|') : meta.installdir || meta.name,
          source: 'steam',
          enabled: true
        });
      } catch {}
    }
  }

  const cfg = loadConfig();
  const byId = new Map(cfg.games.map((g) => [g.id, g]));
  let added = 0;
  for (const sg of found) {
    const prev = byId.get(sg.id);
    if (prev) {
      prev.name = sg.name;
      if (sg.process) prev.process = sg.process;
    } else {
      cfg.games.push(sg);
      byId.set(sg.id, sg);
      added++;
    }
  }
  const saved = saveConfig({ games: cfg.games });
  return { ok: true, added, total: found.length, config: saved };
}

function createGamingTracker({ onExitSummary, getConfig } = {}) {
  let state = { active: false, app: '', since: null, held: [] };

  function update(fg) {
    const cfg = typeof getConfig === 'function' ? getConfig() : null;
    const playing = isGameForeground(fg, cfg);
    if (playing && !state.active) {
      state = { active: true, app: fg.title || fg.process || 'Juego', since: new Date().toISOString(), held: [] };
      return { changed: 'entered', state: snapshot() };
    }
    if (!playing && state.active) {
      const held = state.held.slice();
      const app = state.app;
      state = { active: false, app: '', since: null, held: [] };
      if (held.length && typeof onExitSummary === 'function') {
        try { onExitSummary(app, held); } catch {}
      }
      return { changed: 'exited', app, held, state: snapshot() };
    }
    return { changed: null, state: snapshot() };
  }

  function recordHeld(n) {
    if (!state.active) return false;
    state.held.push({ kind: n.kind, title: n.title, t: n.t });
    if (state.held.length > 40) state.held = state.held.slice(-40);
    return true;
  }

  function snapshot() {
    return { active: state.active, app: state.app, since: state.since, heldCount: state.held.length };
  }

  return { update, recordHeld, snapshot };
}

module.exports = {
  isGameForeground,
  createGamingTracker,
  loadConfig,
  saveConfig,
  addGame,
  toggleGame,
  removeGame,
  scanSteamGames,
  parseLibraryFolders,
  parseAppManifest,
  _setFile: (f) => { FILE = f; }
};

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  assert.strictEqual(isGameForeground({ process: 'League of Legends', title: 'League of Legends (TM) Client', fullscreen: true }), true);
  assert.strictEqual(isGameForeground({ process: 'LeagueClientUx', title: 'League of Legends', fullscreen: false }), true);
  assert.strictEqual(isGameForeground({ process: 'chrome', title: 'YouTube', fullscreen: true }), false);
  assert.strictEqual(isGameForeground({ process: 'SomeIndieGame', title: 'Indie', fullscreen: true }), true);

  let summary = null;
  const g = createGamingTracker({ onExitSummary: (app, held) => { summary = { app, count: held.length }; } });
  g.update({ process: 'League of Legends', title: 'LoL', fullscreen: true });
  assert.strictEqual(g.snapshot().active, true);
  g.recordHeld({ kind: 'mail', title: 'Correo nuevo' });
  g.update({ process: 'chrome', title: 'Panel', fullscreen: false });
  assert.strictEqual(g.snapshot().active, false);
  assert.deepStrictEqual(summary, { app: 'LoL', count: 1 });

  // Config & Steam parsers
  const libs = parseLibraryFolders('"libraryfolders" { "0" { "path" "C:\\\\Program Files (x86)\\\\Steam" } "1" { "path" "D:\\\\SteamLibrary" } }');
  assert.deepStrictEqual(libs, ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  const acf = parseAppManifest('"AppState" { "appid" "1237970" "name" "Titanfall 2" "installdir" "Titanfall2" }');
  assert.deepStrictEqual(acf, { appId: '1237970', name: 'Titanfall 2', installdir: 'Titanfall2' });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-gaming-'));
  FILE = path.join(tmpDir, 'gaming.json');
  const c1 = addGame({ name: 'Hollow Knight', process: 'hollow_knight' });
  assert.strictEqual(c1.games[0].name, 'Hollow Knight');
  assert.strictEqual(isGameForeground({ process: 'hollow_knight', title: 'Hollow Knight', fullscreen: false }, c1), true);
  const c2 = toggleGame(c1.games[0].id, false);
  assert.strictEqual(isGameForeground({ process: 'hollow_knight', title: 'Hollow Knight', fullscreen: true }, c2), false, 'juego desactivado no dispara modo gaming');
  const c3 = removeGame(c1.games[0].id);
  assert.strictEqual(c3.games.some((x) => x.name === 'Hollow Knight'), false);

  console.log('OK gaming.js');
}
