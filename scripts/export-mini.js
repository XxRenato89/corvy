/**
 * Empaqueta Mini-Corvy listo para copiar a un pendrive o descargar como ZIP.
 * Usa un agentToken unilateral (nunca el panelToken del corvyOS principal).
 * Uso: node scripts/export-mini.js [carpeta-destino]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const tailscale = require('../src/pc/tailscale');
const mini = require('../src/server/mini');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'mini-corvy');
const DATA_DIR = path.join(ROOT, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const TUNNEL_PATH = path.join(DATA_DIR, 'tunnel.json');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'config.json') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function resolveUrls(tunnelUrlOverride = null) {
  const ts = await tailscale.status().catch(() => ({}));
  let tunnelUrl = tunnelUrlOverride;
  if (!tunnelUrl) {
    try {
      tunnelUrl = JSON.parse(fs.readFileSync(TUNNEL_PATH, 'utf8')).url || null;
    } catch {}
  }
  const candidates = [];
  if (ts.name) candidates.push(`https://${ts.name}`);
  if (ts.ip) candidates.push(`http://${ts.ip}:4322`);
  if (tunnelUrl) candidates.push(tunnelUrl);
  if (!candidates.length) candidates.push('http://127.0.0.1:4322');
  return { candidates, ts, tunnelUrl };
}

function getTailscaleAuthKey() {
  if (process.env.TAILSCALE_AUTH_KEY) return String(process.env.TAILSCALE_AUTH_KEY).trim();
  try {
    const authFile = path.join(DATA_DIR, 'mini-auth.json');
    if (fs.existsSync(authFile)) {
      const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
      if (parsed.tailscaleAuthKey) return String(parsed.tailscaleAuthKey).trim();
    }
  } catch {}
  return null;
}

function buildMiniConfig(candidates, agentToken, defaultProfile = 'remoto') {
  const tailscaleAuthKey = getTailscaleAuthKey();
  return {
    serverUrl: candidates[0],
    fallbackUrls: candidates.slice(1),
    token: agentToken,
    ...(tailscaleAuthKey ? { tailscaleAuthKey } : {}),
    defaultProfile,
    autoRemoteBridge: true,
    pollMs: 4000,
  };
}

async function exportMiniToDir(outDir, { tunnelUrl = null, defaultProfile = 'remoto' } = {}) {
  const agentToken = mini.getOrCreateAgentToken(DATA_DIR);
  const { candidates } = await resolveUrls(tunnelUrl);

  copyDir(SRC_DIR, outDir);
  fs.mkdirSync(path.join(outDir, 'archivos'), { recursive: true });

  const miniConfig = buildMiniConfig(candidates, agentToken, defaultProfile);
  fs.writeFileSync(path.join(outDir, 'config.json'), JSON.stringify(miniConfig, null, 2), { encoding: 'utf8', mode: 0o600 });
  return { outDir, miniConfig };
}

async function buildMiniExe(outPath, { tunnelUrl = null, defaultProfile = 'remoto' } = {}) {
  const agentToken = mini.getOrCreateAgentToken(DATA_DIR);
  const { candidates } = await resolveUrls(tunnelUrl);
  const miniConfig = buildMiniConfig(candidates, agentToken, defaultProfile);

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-mini-sea-'));
  const cfgFile = path.join(tmpBase, 'config.json');
  const seaCfgFile = path.join(tmpBase, 'sea-config.json');
  const finalExe = path.resolve(outPath);
  fs.mkdirSync(path.dirname(finalExe), { recursive: true });
  fs.writeFileSync(cfgFile, JSON.stringify(miniConfig, null, 2), 'utf8');

  const assets = { 'config.json': cfgFile };
  const profilesDir = path.join(SRC_DIR, 'profiles');
  if (fs.existsSync(profilesDir)) {
    for (const f of fs.readdirSync(profilesDir)) {
      if (f.endsWith('.ps1')) assets[`profiles/${f}`] = path.join(profilesDir, f);
    }
  }

  const seaConfig = {
    main: path.join(SRC_DIR, 'mini-agent.js'),
    output: finalExe,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets,
  };
  fs.writeFileSync(seaCfgFile, JSON.stringify(seaConfig, null, 2), 'utf8');

  try {
    await new Promise((resolve, reject) => {
      execFile(process.execPath, ['--build-sea', seaCfgFile], { timeout: 60000, windowsHide: true }, (err, _stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'Error generando Mini-Corvy.exe').trim()));
        resolve();
      });
    });
    return { outPath: finalExe, miniConfig };
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  }
}

async function buildMiniExeBuffer(opts = {}) {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-mini-exebuf-'));
  const exePath = path.join(tmpBase, 'Mini-Corvy.exe');
  try {
    await buildMiniExe(exePath, opts);
    return fs.readFileSync(exePath);
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  }
}

async function buildMiniZipBuffer({ tunnelUrl = null, defaultProfile = 'remoto' } = {}) {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-mini-zip-'));
  const pkgDir = path.join(tmpBase, 'Mini-Corvy');
  const zipPath = path.join(tmpBase, 'Mini-Corvy.zip');
  try {
    await exportMiniToDir(pkgDir, { tunnelUrl, defaultProfile });
    await mini.zipDirectory(pkgDir, zipPath);
    return fs.readFileSync(zipPath);
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { exportMiniToDir, buildMiniZipBuffer, buildMiniExe, buildMiniExeBuffer, resolveUrls };

if (require.main === module) {
  (async () => {
    if (!fs.existsSync(CONFIG_PATH)) {
      throw new Error('No existe data/config.json. Inicia Corvy al menos una vez.');
    }
    const args = process.argv.slice(2);
    const isExe = args.includes('--exe');
    const targetArg = args.find((a) => !a.startsWith('--'));
    const downloadsCorvy = path.join(os.homedir(), 'Downloads', 'Corvy');
    if (isExe) {
      const exePath = path.resolve(targetArg || path.join(downloadsCorvy, 'Mini-Corvy.exe'));
      const { miniConfig } = await buildMiniExe(exePath);
      console.log(`Mini-Corvy.exe generado (Node SEA, autoconfigurable) en: ${exePath}`);
      console.log(`Servidor principal: ${miniConfig.serverUrl}`);
      if (miniConfig.fallbackUrls.length) console.log(`Respaldos: ${miniConfig.fallbackUrls.join(', ')}`);
      return;
    }
    const outDir = path.resolve(targetArg || path.join(downloadsCorvy, 'Mini-Corvy'));
    const { miniConfig } = await exportMiniToDir(outDir);
    console.log(`Mini-Corvy exportado (modo unilateral) en: ${outDir}`);
    console.log(`Servidor principal: ${miniConfig.serverUrl}`);
    if (miniConfig.fallbackUrls.length) console.log(`Respaldos: ${miniConfig.fallbackUrls.join(', ')}`);
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
