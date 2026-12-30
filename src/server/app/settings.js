/** Corvy — Servidor. Configuración, carpetas y archivos locales de la extensión y la app. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { writeFileAtomic } = require('../../lib/atomic-write');
const brain = require('../../ai/brain');
const { createBrowserBridge } = require('../../browser/browser-bridge');
const skillNames = require('../../ai/skill-names');

module.exports = (core) => {
  // 'liviano' mientras juegas o la CPU está alta: Corvy baja su prioridad y pausa trabajo de fondo (ver applyPerfMode).
  core.perfMode = 'normal';
  const isLight = () => core.perfMode === 'liviano';
  const browserBridge = createBrowserBridge();
  const DATA_DIR = path.join(__dirname, '..', '..', '..', 'data');
  const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
  const PID_PATH = path.join(DATA_DIR, 'bot.pid');
  const FFMPEG_BIN = require('../../paths').ffmpeg();
  const PROYECTOS_DIR = require('../../paths').projectsDir();
  // Carpeta de trabajo de Corvy: aquí viven sus skills (workspace/.agents/skills) sin tocar las de tus proyectos.
  const WORK_DIR = path.join(__dirname, '..', '..', '..', 'workspace');
  const SKILLS_DIRS = [path.join(WORK_DIR, '.agents', 'skills'), path.join(__dirname, '..', '..', '..', 'skills')];
  // Skills creadas en este PC con nombre en español: pasan al nombre actual (copia en data/skill-history).
  for (const [old, name] of skillNames.migrate(SKILLS_DIRS[0], path.join(DATA_DIR, 'skill-history'))) console.log(`Skill renombrada: ${old} → ${name}`);
  const DEFAULT_FILES_DIR = path.join(__dirname, '..', '..', '..', 'files');
  const USER_DIRS = () => [PROYECTOS_DIR, config.downloadDir, ...SKILLS_DIRS.filter((d) => fs.existsSync(d)), path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Downloads')].filter((d, i, a) => d && a.indexOf(d) === i);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  function loadConfig() {
    // config.json no se versiona (tiene el token del panel); en una copia nueva se parte de la plantilla.
    const source = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : path.join(DATA_DIR, 'config.example.json');
    const cfg = JSON.parse(fs.readFileSync(source, 'utf8'));
    let dirty = source !== CONFIG_PATH;
    if (!cfg.downloadDir) { cfg.downloadDir = DEFAULT_FILES_DIR; dirty = true; }
    if (!cfg.defaultModel) { cfg.defaultModel = 'gemini-4-hydrogen-medium'; dirty = true; }
    if (!cfg.ollamaModel) { cfg.ollamaModel = 'mistral'; dirty = true; }
    if (cfg.autoEcoMinutes === undefined) { cfg.autoEcoMinutes = 60; dirty = true; }
    if (!cfg.panelToken) { cfg.panelToken = crypto.randomBytes(16).toString('hex'); dirty = true; }
    if (dirty) saveConfig(cfg);
    return cfg;
  }

  function saveConfig(cfg) {
    writeFileAtomic(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  }
  const config = loadConfig();

  // La extensión y la APK leen el token de archivos locales ignorados por git, nunca del código.
  // Se reescriben al arrancar, así que si el token cambia se sincronizan solos.
  function writeLocalClientConfigs() {
    const root = path.join(__dirname, '..', '..', '..');
    const writeIfChanged = (file, text) => {
      try {
        if (!fs.existsSync(path.dirname(file))) return;
        if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
        fs.writeFileSync(file, text, 'utf8');
      } catch (e) { console.error('Config local:', e.message); }
    };
    writeIfChanged(path.join(root, 'extension', 'local-config.js'),
      `// Generado por Corvy al arrancar (src/server/app/settings.js). No se versiona.\nself.CORVY_LOCAL = ${JSON.stringify({ token: config.panelToken })};\n`);
    // mobile/.env: conserva las demás variables y solo actualiza el token.
    const envPath = path.join(root, 'mobile', '.env');
    let env = '';
    try { env = fs.readFileSync(envPath, 'utf8'); } catch {}
    const line = `EXPO_PUBLIC_CORVY_TOKEN=${config.panelToken}`;
    env = /^EXPO_PUBLIC_CORVY_TOKEN=.*$/m.test(env) ? env.replace(/^EXPO_PUBLIC_CORVY_TOKEN=.*$/m, line) : `${env}${env && !env.endsWith('\n') ? '\n' : ''}${line}\n`;
    writeIfChanged(envPath, env);
  }

  writeLocalClientConfigs();
  brain.init();
  fs.mkdirSync(config.downloadDir, { recursive: true });
  fs.writeFileSync(PID_PATH, String(process.pid), 'utf8');
  const HOME = os.homedir();
  const FILE_ROOTS = () => [config.downloadDir, path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Documents'), PROYECTOS_DIR, path.join(os.homedir(), 'Desktop'), require('../../paths').videosDir()].filter((d, i, a) => d && a.indexOf(d) === i);
  const ROOT_SHORTCUTS = {
    proyectos: PROYECTOS_DIR,
    downloads: path.join(HOME, 'Downloads'),
    corvy: config.downloadDir,
    videos: require('../../paths').videosDir()
  };

  // Otro puerto solo para pruebas aisladas.
  const PORT = Number(process.env.CORVY_PORT) || 4322;

  Object.assign(core, {
    PORT, writeLocalClientConfigs, config, PROYECTOS_DIR, WORK_DIR, USER_DIRS, saveConfig, isLight, HOME, DATA_DIR, SKILLS_DIRS, browserBridge,
    FFMPEG_BIN, ROOT_SHORTCUTS, FILE_ROOTS
  });
};
