#!/usr/bin/env node
/**
 * Corvy — Gestor de Emuladores Android para PC sin AVX2 (0 tokens).
 * Lanza rac_api30 o cap30 con los flags sin AVX2, cierra opcionalmente apps pesadas (Discord/Riot)
 * y apaga con adb emu kill.
 *
 * El emulador se lanza FUERA de la sesión que lo pide (Win32_Process.Create, como serve.js): si lo
 * lanza un run_command de agy, muere cuando esa sesión se cierra (Job Object) unos segundos después
 * de "AEHD is operational", sin dejar error en el log.
 *
 *   node src/pc/emulators.js status | avds
 *   node src/pc/emulators.js up <avd> [--free-ram] [--wait 240]   lanza (o reutiliza) y espera el arranque
 *   node src/pc/emulators.js launch <avd> [--free-ram]           lanza sin esperar
 *   node src/pc/emulators.js kill
 *   node src/pc/emulators.js selftest
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const { onDrives } = require('../paths');

const ROOT = path.join(__dirname, '..', '..');
const CFG_FILE = path.join(ROOT, 'data', 'emulators.json');
const LOG_DIR = path.join(ROOT, 'data', 'emulator-logs');
const NO_AVX2_FLAGS = ['-feature', '-WiFiPacketStream,-Uwb,-NetsimWebUi,-NetsimCliUi'];
const HEAVY_APPS = ['Discord.exe', 'RiotClientServices.exe', 'RiotClientUx.exe'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sdkRoot() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    onDrives('Android', 'Sdk'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk')
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || candidates[0] || '';
}

// Sin ANDROID_AVD_HOME el emulador no ve los AVD guardados en otro disco (D:\Android\avd…) (-list-avds sale vacío).
function avdHome() {
  const candidates = [
    process.env.ANDROID_AVD_HOME,
    onDrives('Android', 'avd'),
    path.join(os.homedir(), '.android', 'avd')
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function androidEnv() {
  const env = { ...process.env };
  const sdk = sdkRoot();
  if (sdk && fs.existsSync(sdk)) { env.ANDROID_HOME = env.ANDROID_HOME || sdk; env.ANDROID_SDK_ROOT = env.ANDROID_SDK_ROOT || sdk; }
  const home = avdHome();
  if (home) env.ANDROID_AVD_HOME = home;
  return env;
}

function findBin(rel) {
  const root = sdkRoot();
  const full = root ? path.join(root, rel) : '';
  return full && fs.existsSync(full) ? full : path.basename(rel);
}
const adbBin = () => findBin(path.join('platform-tools', 'adb.exe'));
const emuBin = () => findBin(path.join('emulator', 'emulator.exe'));

function adb(args, timeout = 5000) {
  return execFileSync(adbBin(), args, { timeout, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
}

function listAvds() {
  try {
    const out = execFileSync(emuBin(), ['-list-avds'], { timeout: 5000, encoding: 'utf8', windowsHide: true, env: androidEnv() });
    return out.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !/^(INFO|WARNING|ERROR)\b/.test(s));
  } catch { return []; }
}

function loadProfiles() {
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
    if (Array.isArray(raw) && raw.length) return raw;
  } catch {}
  const avds = listAvds();
  return avds.slice(0, 6).map((id, i) => ({ id, label: id, port: 8081 + i, note: `Metro :${8081 + i}` }));
}

function buildLaunchArgs(avdName) {
  return ['-avd', String(avdName), ...NO_AVX2_FLAGS, '-no-snapshot-load', '-gpu', 'auto'];
}

function parseDevices(out) {
  return String(out).split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^emulator-\d+\s+\S/.test(l))
    .map((l) => { const [serial, state] = l.split(/\s+/); return { serial, state }; });
}

// Seriales con estado "device" (compatibilidad con el panel).
function listRunning() {
  try { return parseDevices(adb(['devices'])).filter((d) => d.state === 'device').map((d) => d.serial); } catch { return []; }
}

// Emuladores conectados con su AVD y si ya terminaron de arrancar.
function devices() {
  let list = [];
  try { list = parseDevices(adb(['devices'])); } catch { return []; }
  return list.map((d) => {
    let avd = '';
    let booted = false;
    if (d.state === 'device') {
      try { avd = adb(['-s', d.serial, 'emu', 'avd', 'name'], 4000).split(/\r?\n/)[0].trim(); } catch {}
      try { booted = adb(['-s', d.serial, 'shell', 'getprop', 'sys.boot_completed'], 4000).trim() === '1'; } catch {}
    }
    return { ...d, avd, booted };
  });
}

// PIDs de qemu que corren ese AVD (sirve aunque adb todavía no lo vea).
function qemuPids(avdName) {
  try {
    const ps = `Get-CimInstance Win32_Process -Filter "Name='qemu-system-x86_64.exe'" | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 8000, encoding: 'utf8', windowsHide: true });
    return out.split(/\r?\n/).filter(Boolean)
      .filter((l) => !avdName || new RegExp(`-avd\\s+"?${String(avdName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(\\s|$)`).test(l))
      .map((l) => Number(l.split('|')[0])).filter(Boolean);
  } catch { return []; }
}

function closeHeavyApps() {
  const closed = [];
  for (const img of HEAVY_APPS) {
    try {
      execFileSync('taskkill', ['/F', '/IM', img], { timeout: 2500, stdio: 'ignore', windowsHide: true });
      closed.push(img);
    } catch {}
  }
  return closed;
}

const logFile = (avd) => path.join(LOG_DIR, `${String(avd).replace(/[^\w.-]/g, '_')}.log`);
const tail = (file, n = 15) => { try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-n).join('\n'); } catch { return '(sin log)'; } };

// Lanza fuera del Job Object de la sesión actual. Las variables van en la línea de cmd porque
// Win32_Process.Create no recibe un entorno propio.
function launchDetached(bin, args, env, log) {
  const q = (s) => (/[\s,"]/.test(s) ? `"${String(s).replace(/"/g, '')}"` : String(s));
  const sets = ['ANDROID_HOME', 'ANDROID_SDK_ROOT', 'ANDROID_AVD_HOME'].filter((k) => env[k]).map((k) => `set "${k}=${env[k]}"&&`).join(' ');
  const line = `cmd.exe /d /c "${sets} "${bin}" ${args.map(q).join(' ')} > "${log}" 2>&1"`;
  const ps = `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; `
    + `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${line.replace(/'/g, "''")}'; CurrentDirectory = '${path.dirname(bin).replace(/'/g, "''")}'; ProcessStartupInformation = $si }; $r.ProcessId`;
  return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, encoding: 'utf8', timeout: 15000 }).trim()) || null;
}

function launch(avdName, { freeRam = false } = {}) {
  const avd = String(avdName || '').trim();
  if (!avd) throw new Error('Indica el nombre del emulador (ej: rac_api30 o cap30).');
  const known = listAvds();
  if (known.length && !known.includes(avd)) throw new Error(`No existe el AVD "${avd}". Disponibles: ${known.join(', ')}.`);
  // Un mismo AVD no puede correr dos veces: el segundo se cierra solo.
  if (qemuPids(avd).length) return { ok: true, avd, pid: null, closed: [], args: [], already: true };
  const closed = freeRam ? closeHeavyApps() : [];
  const bin = emuBin();
  const args = buildLaunchArgs(avd);
  const env = androidEnv();
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const log = logFile(avd);
  let pid = null;
  try { pid = launchDetached(bin, args, env, log); } catch {}
  if (!pid) {
    const child = spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.unref();
    pid = child.pid;
  }
  return { ok: true, avd, pid, closed, args, log };
}

// Lanza si hace falta y espera sys.boot_completed. Si qemu muere, devuelve el final del log.
async function up(avdName, { freeRam = false, waitS = 240 } = {}) {
  const avd = String(avdName || '').trim();
  const ready = devices().find((d) => d.avd === avd && d.booted);
  if (ready) return { ok: true, avd, serial: ready.serial, already: true };
  const r = launch(avd, { freeRam });
  const t0 = Date.now();
  let seen = false;
  while (Date.now() - t0 < waitS * 1000) {
    await sleep(4000);
    const d = devices().find((x) => x.avd === avd);
    if (d?.booted) return { ok: true, avd, serial: d.serial, secs: Math.round((Date.now() - t0) / 1000), already: r.already };
    const alive = qemuPids(avd).length > 0;
    if (alive) seen = true;
    if (!alive && (seen || Date.now() - t0 > 25000)) {
      return { ok: false, avd, error: 'El emulador se cerró antes de terminar de arrancar.', log: tail(r.log || logFile(avd)) };
    }
  }
  return { ok: false, avd, error: `No terminó de arrancar en ${waitS} s.`, log: tail(r.log || logFile(avd)) };
}

function killAll() {
  const running = listRunning();
  for (const serial of running) {
    try { adb(['-s', serial, 'emu', 'kill'], 4000); } catch {}
  }
  if (!running.length) {
    try { adb(['emu', 'kill'], 3000); } catch {}
  }
  return { ok: true, killed: running.length };
}

function status() {
  return {
    sdkFound: Boolean(sdkRoot() && fs.existsSync(sdkRoot())),
    avdHome: avdHome(),
    running: listRunning(),
    profiles: loadProfiles()
  };
}

function selftest() {
  const assert = require('assert');
  const args = buildLaunchArgs('pixel_api30');
  assert.ok(args.includes('-avd') && args.includes('pixel_api30'));
  assert.ok(args.some((a) => a.includes('-WiFiPacketStream') && a.includes('-Uwb')));
  assert.ok(Array.isArray(loadProfiles()));
  const devs = parseDevices('List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M\tdevice\n');
  assert.deepStrictEqual(devs, [{ serial: 'emulator-5554', state: 'device' }, { serial: 'emulator-5556', state: 'offline' }]);
  assert.ok(logFile('cap 30').endsWith('cap_30.log'));
  console.log('OK emulators.js');
}

module.exports = { loadProfiles, listAvds, NO_AVX2_FLAGS, buildLaunchArgs, listRunning, devices, closeHeavyApps, launch, up, killAll, status, sdkRoot, avdHome, androidEnv, adbBin };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const freeRam = argv.includes('--free-ram');
  const wi = argv.indexOf('--wait');
  const waitS = wi > -1 ? Number(argv[wi + 1]) || 240 : 240;
  if (cmd === 'selftest') selftest();
  else if (cmd === 'status') console.log(JSON.stringify({ ...status(), devices: devices() }, null, 2));
  else if (cmd === 'avds') console.log(listAvds().join('\n') || 'No hay AVD (revisa ANDROID_AVD_HOME).');
  else if (cmd === 'launch') console.log(JSON.stringify(launch(argv[1], { freeRam })));
  else if (cmd === 'up') up(argv[1], { freeRam, waitS }).then((r) => { console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 1; });
  else if (cmd === 'kill') console.log(JSON.stringify(killAll()));
  else console.log('Uso: node src/pc/emulators.js selftest | status | avds | up <avd> [--free-ram] [--wait s] | launch <avd> [--free-ram] | kill');
}
