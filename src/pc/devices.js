/**
 * Corvy — Baterías de tus dispositivos:
 *   - Audífono HyperX Cloud Jet por su adaptador USB (src/headset.ps1, solo lectura). EXPERIMENTAL: el % sale del byte
 *     config.headsetBatteryByte (6 por defecto) del reporte 0x2A; se dedujo sin documentación del fabricante.
 *   - Celular: la APK informa nivel y carga (POST /api/phone).
 * Avisa una vez al bajar del 15 % (sin cargar) y se rearma al pasar del 30 %.
 * Autotest: node src/devices.js
 */
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = path.join(__dirname, 'headset.ps1');
const LOW = 15;
const REARM = 30;

const state = { headset: null, phone: null };
const warned = { headset: false, phone: false };

function parseHeadset(hex, byteIndex = 6) {
  if (!hex || /NO_DEVICE/.test(hex)) return null;
  const bytes = hex.trim().split('-').map((h) => parseInt(h, 16));
  const level = bytes[byteIndex];
  if (bytes[0] !== 0x2a || !Number.isInteger(level) || level > 100) return { level: null, raw: hex.trim() };
  return { level, raw: hex.trim() };
}

const readHeadset = (byteIndex) => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], { windowsHide: true, timeout: 20000 }, (e, out) => {
    const h = e ? null : parseHeadset(String(out), byteIndex);
    state.headset = h ? { ...h, at: new Date().toISOString() } : null;
    resolve(state.headset);
  });
});

function setPhone({ level, charging }) {
  const n = Math.round(Number(level));
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  state.phone = { level: n, charging: !!charging, at: new Date().toISOString() };
  return state.phone;
}

/** Devuelve el aviso a mandar ({ title, body }) o null; recuerda que ya avisó hasta que vuelva a subir. */
function checkLow(kind, name) {
  const s = state[kind];
  if (!s || s.level == null) return null;
  if (s.level >= REARM || s.charging) { warned[kind] = false; return null; }
  if (s.level <= LOW && !warned[kind]) {
    warned[kind] = true;
    return { title: `${name} al ${s.level}%`, body: kind === 'phone' ? 'Ponlo a cargar.' : 'Conecta el audífono para cargarlo.' };
  }
  return null;
}

const snapshot = () => ({ headset: state.headset, phone: state.phone });

module.exports = { readHeadset, parseHeadset, setPhone, checkLow, snapshot };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(parseHeadset('2A-01-00-00-04-00-17-00-01-00-FF-FF-FF-00-00-00'), { level: 23, raw: '2A-01-00-00-04-00-17-00-01-00-FF-FF-FF-00-00-00' });
  assert.strictEqual(parseHeadset('NO_DEVICE'), null);
  assert.strictEqual(parseHeadset('2A-01-00-00-04-00-FF').level, null, 'fuera de rango no es un %');
  setPhone({ level: 40, charging: false });
  assert.strictEqual(checkLow('phone', 'Celular'), null);
  setPhone({ level: 12, charging: false });
  assert.strictEqual(checkLow('phone', 'Celular').title, 'Celular al 12%');
  assert.strictEqual(checkLow('phone', 'Celular'), null, 'avisa una sola vez');
  setPhone({ level: 12, charging: true });
  checkLow('phone', 'Celular');
  setPhone({ level: 10, charging: false });
  assert.ok(checkLow('phone', 'Celular'), 'se rearma al cargar');
  assert.strictEqual(setPhone({ level: 'x' }), null);
  if (process.argv[2] === 'live') readHeadset(6).then((h) => console.log('Audífono:', h));
  else console.log('OK devices.js');
}
