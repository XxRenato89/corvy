#!/usr/bin/env node
/**
 * Genera un único archivo Install-Corvy-Remote.bat 100% autocontenido
 * para instalar/rehacer Mini-Corvy con acceso completo remoto en cualquier PC Windows.
 *
 * Cada instalador lleva su propio token y sirve para UN PC: al conectarse, ese PC se vincula solo.
 *
 * Uso: node scripts/build-remote-installer.js [ruta-salida.bat] [nombre del PC]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mini = require('../src/server/mini');
const remoteKits = require('../src/server/remote-kits');
const exportMini = require('./export-mini');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const MINI_SRC = path.join(ROOT, 'mini-corvy');
const EXT_SRC = path.join(ROOT, 'extension');
const AUTH_FILE = path.join(DATA_DIR, 'mini-auth.json');
const PS1_SRC = path.join(MINI_SRC, 'Install-CorvyRemote.ps1');

function copyDirFiltered(src, dst, skipNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirFiltered(s, d, skipNames);
    else fs.copyFileSync(s, d);
  }
}

function getTailscaleAuthKey() {
  if (process.env.TAILSCALE_AUTH_KEY) return String(process.env.TAILSCALE_AUTH_KEY).trim();
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      if (parsed.tailscaleAuthKey) return String(parsed.tailscaleAuthKey).trim();
    }
  } catch {}
  return null;
}

function wrapBase64(b64, width = 100) {
  const lines = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

async function build(outBatPath, { label = '' } = {}) {
  const agentToken = mini.getOrCreateAgentToken(DATA_DIR);
  // Token propio de este instalador: si se filtra, no abre ningún otro PC.
  const kit = remoteKits.create({ label });
  const tailscaleAuthKey = getTailscaleAuthKey();
  const { candidates } = await exportMini.resolveUrls();

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-remote-kit-'));
  const kitDir = path.join(tmpBase, 'kit');
  const zipPath = path.join(tmpBase, 'kit.zip');

  try {
    fs.mkdirSync(kitDir, { recursive: true });
    fs.copyFileSync(path.join(MINI_SRC, 'mini-agent.js'), path.join(kitDir, 'mini-agent.js'));
    copyDirFiltered(path.join(MINI_SRC, 'profiles'), path.join(kitDir, 'profiles'));
    if (fs.existsSync(EXT_SRC)) {
      copyDirFiltered(EXT_SRC, path.join(kitDir, 'extension'), new Set(['local-config.js', '.DS_Store']));
    }
    fs.mkdirSync(path.join(kitDir, 'archivos'), { recursive: true });

    const cfg = {
      serverUrl: candidates[0],
      fallbackUrls: candidates.slice(1),
      token: agentToken,
      remoteToken: kit.token,
      kitId: kit.id,
      ...(tailscaleAuthKey ? { tailscaleAuthKey } : {}),
      defaultProfile: 'remoto',
      autoRemoteBridge: true,
      pollMs: 4000,
    };
    fs.writeFileSync(path.join(kitDir, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8');

    await mini.zipDirectory(kitDir, zipPath);
    const zipB64 = wrapBase64(fs.readFileSync(zipPath).toString('base64'), 100);
    const ps1B64 = wrapBase64(fs.readFileSync(PS1_SRC).toString('base64'), 100);

    const batContent = [
      '@echo off',
      'chcp 65001 >nul',
      'title Instalar Corvy Remoto (Todo en Uno)',
      '',
      'net session >nul 2>&1',
      'if %errorlevel% neq 0 (',
      '    echo Solicitando permisos de Administrador...',
      '    powershell -NoProfile -Command "Start-Process -FilePath \'%~f0\' -Verb RunAs"',
      '    exit /b',
      ')',
      '',
      'set "PS1_TMP=%TEMP%\\CorvyRemotoSetup.ps1"',
      'powershell -NoProfile -ExecutionPolicy Bypass -Command ^',
      '  "$lines = [System.IO.File]::ReadAllLines(\'%~f0\'); ^',
      '   $i1 = [Array]::IndexOf($lines, \'::===BEGIN_PS1_B64===\') + 1; ^',
      '   $i2 = [Array]::IndexOf($lines, \'::===END_PS1_B64===\') - 1; ^',
      '   $b64 = ($lines[$i1..$i2] -join \'\').Trim(); ^',
      '   [System.IO.File]::WriteAllBytes(\'%PS1_TMP%\', [Convert]::FromBase64String($b64))"',
      '',
      'if not exist "%PS1_TMP%" (',
      '    echo ERROR: No se pudo preparar el instalador PowerShell.',
      '    pause',
      '    exit /b 1',
      ')',
      '',
      'powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1_TMP%" -BatPath "%~f0"',
      'del /f /q "%PS1_TMP%" >nul 2>&1',
      'exit /b %errorlevel%',
      '',
      '::===BEGIN_PS1_B64===',
      ps1B64,
      '::===END_PS1_B64===',
      '::===BEGIN_ZIP_B64===',
      zipB64,
      '::===END_ZIP_B64===',
      '',
    ].join('\r\n');

    const finalPath = path.resolve(outBatPath || path.join(os.homedir(), 'Downloads', 'Corvy', 'Install-Corvy-Remote.bat'));
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    fs.writeFileSync(finalPath, batContent, 'ascii');
    const sizeKb = Math.round(fs.statSync(finalPath).size / 1024);
    console.log(`OK: ${finalPath} (${sizeKb} KB)`);
    console.log('Úsalo en un solo PC: genera otro instalador para cada equipo.');
    console.log(`Servidor principal: ${cfg.serverUrl}`);
    if (cfg.fallbackUrls.length) console.log(`Respaldos: ${cfg.fallbackUrls.join(', ')}`);
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  }
}

if (require.main === module) {
  build(process.argv[2], { label: process.argv[3] }).catch((e) => {
    console.error('ERROR:', e.message);
    process.exit(1);
  });
}

module.exports = { build };
