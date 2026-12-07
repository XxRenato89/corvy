#!/usr/bin/env node
/**
 * Corvy — Gestor de Emuladores Android para PC sin AVX2 (0 tokens).
 * Lanza rac_api30 (:8081) o cap30 (:8082) con los flags exactos sin AVX2,
 * cierra opcionalmente apps pesadas (Discord/Riot) y ejecuta adb emu kill.
 *
 * Autotest: node src/pc/emulators.js selftest
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CFG_FILE = path.join(ROOT, 'data', 'emulators.json');
const NO_AVX2_FLAGS = ['-feature', '-WiFiPacketStream,-Uwb,-NetsimWebUi,-NetsimCliUi'];
const HEAVY_APPS = ['Discord.exe', 'RiotClientServices.exe', 'RiotClientUx.exe'];

function loadProfiles() {
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
    if (Array.isArray(raw) && raw.length) return raw;
  } catch {}
  try {
    const out = execFileSync(findBin(path.join('emulator', 'emulator.exe')), ['-list-avds'], { timeout: 3500, encoding: 'utf8', windowsHide: true });
    const avds = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (avds.length) return avds.slice(0, 6).map((id, i) => ({ id, label: id, port: 8081 + i, note: `Metro :${8081 + i}` }));
  } catch {}
  return [];
}

function sdkRoot() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    'D:\\Android\\Sdk',
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk')
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || candidates[0] || '';
}

function findBin(rel) {
  const root = sdkRoot();
  const full = root ? path.join(root, rel) : '';
  return full && fs.existsSync(full) ? full : path.basename(rel);
}

function buildLaunchArgs(avdName) {
  return ['-avd', String(avdName), ...NO_AVX2_FLAGS, '-no-snapshot-load', '-gpu', 'auto'];
}

function listRunning() {
  try {
    const out = execFileSync(findBin(path.join('platform-tools', 'adb.exe')), ['devices'], { timeout: 3500, encoding: 'utf8', windowsHide: true });
    return out.split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^emulator-\d+\s+device/.test(l))
      .map((l) => l.split(/\s+/)[0]);
  } catch {
    return [];
  }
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

function launch(avdName, { freeRam = false } = {}) {
  const avd = String(avdName || '').trim();
  if (!avd) throw new Error('Indica el nombre del emulador (ej: rac_api30 o cap30).');
  const closed = freeRam ? closeHeavyApps() : [];
  const emuBin = findBin(path.join('emulator', 'emulator.exe'));
  const args = buildLaunchArgs(avd);
  const env = { ...process.env };
  if (!env.ANDROID_AVD_HOME && fs.existsSync('D:\\Android\\avd')) env.ANDROID_AVD_HOME = 'D:\\Android\\avd';
  const child = spawn(emuBin, args, { detached: true, stdio: 'ignore', windowsHide: true, env });
  child.unref();
  return { ok: true, avd, pid: child.pid, closed, args };
}

function killAll() {
  const adb = findBin(path.join('platform-tools', 'adb.exe'));
  const running = listRunning();
  for (const serial of running) {
    try { execFileSync(adb, ['-s', serial, 'emu', 'kill'], { timeout: 4000, stdio: 'ignore', windowsHide: true }); } catch {}
  }
  if (!running.length) {
    try { execFileSync(adb, ['emu', 'kill'], { timeout: 3000, stdio: 'ignore', windowsHide: true }); } catch {}
  }
  return { ok: true, killed: running.length || 1 };
}

function status() {
  return {
    sdkFound: Boolean(sdkRoot() && fs.existsSync(sdkRoot())),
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
  console.log('OK emulators.js');
}

module.exports = { loadProfiles, NO_AVX2_FLAGS, buildLaunchArgs, listRunning, closeHeavyApps, launch, killAll, status };

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'selftest') selftest();
  else if (cmd === 'status') console.log(JSON.stringify(status(), null, 2));
  else if (cmd === 'launch') console.log(JSON.stringify(launch(process.argv[3], { freeRam: process.argv.includes('--free-ram') })));
  else if (cmd === 'kill') console.log(JSON.stringify(killAll()));
  else console.log('Uso: node src/pc/emulators.js selftest | status | launch <avd> [--free-ram] | kill');
}
