/**
 * Corvy — Control de energía y ajustes del PC (planes powercfg, pantalla, bloqueo, inactividad).
 * Autotest: node src/power.js
 */
const { execFile } = require('child_process');

function run(file, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout }, (err, stdout) => {
      if (err) reject(err); else resolve(String(stdout).trim());
    });
  });
}
const ps = (script) => run('powershell.exe', ['-NoProfile', '-Command', script]);

// Funciona con Windows en inglés y español: solo depende del GUID, el nombre entre paréntesis y el asterisco.
function parsePlans(text) {
  const plans = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s+\((.+)\)\s*(\*)?\s*$/i);
    if (m) plans.push({ guid: m[1].toLowerCase(), name: m[2], active: !!m[3] });
  }
  return plans;
}

const KIND_PATTERNS = {
  ahorro: /saver|ahorr|econom/i,
  equilibrado: /balanced|equilibrad/i,
  rendimiento: /high performance|alto rendimiento/i
};
const findPlan = (plans, kind) => plans.find(p => KIND_PATTERNS[kind].test(p.name)) || null;

// Solo mensajes cortos: una orden larga que mencione "modo ahorro" debe ir a la IA, no ejecutarse a ciegas.
function matchIntent(text) {
  const t = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  if (!t || t.length > 60) return null;
  if (/\b(modo ausente|me voy|ya me fui)\b/.test(t)) return { type: 'away' };
  if (/\b(ya volvi|ya llegue|modo normal)\b/.test(t)) return { type: 'back' };
  const mon = t.match(/\b(apaga|apagar|enciende|encender|prende|prender)\s+(?:el\s+|la\s+)?(?:monitor|pantalla)\s+(1|2|uno|dos)\b/);
  if (mon) return { type: 'monitor', value: { id: /1|uno/.test(mon[2]) ? 1 : 2, on: /^(enc|pren)/.test(mon[1]) } };
  if (/\bapaga(r)? (la )?pantalla\b/.test(t)) return { type: 'screenoff' };
  if (/\bbloquea(r)? (el |mi )?(pc|computador|equipo)\b/.test(t)) return { type: 'lock' };
  if (/\b(modo|plan) (de )?(ahorro|eco|economizador|bajo consumo)\b/.test(t)) return { type: 'kind', value: 'ahorro' };
  if (/\b(modo|plan) (equilibrado|balanceado)\b/.test(t)) return { type: 'kind', value: 'equilibrado' };
  if (/\b(modo|plan) (de )?(alto )?rendimiento\b/.test(t)) return { type: 'kind', value: 'rendimiento' };
  return null;
}

const listPlans = async () => parsePlans(await run('powercfg', ['/list']));
const setPlan = (guid) => run('powercfg', ['/setactive', guid]);

const screenOff = () => ps(
  `(Add-Type '[DllImport("user32.dll")] public static extern bool PostMessage(int h, int m, int w, int l);' -Name CorvyScr -Namespace Win32 -PassThru)::PostMessage(-1, 0x0112, 0xF170, 2)`
);
const lock = () => run('rundll32.exe', ['user32.dll,LockWorkStation']);

// shortcut: compila un tipo C# en cada consulta (~0.5 s de CPU); si se consulta más de 1 vez por minuto, moverlo al tray que ya es un PowerShell persistente.
async function idleSeconds() {
  const out = await ps(
    `Add-Type 'using System; using System.Runtime.InteropServices; public static class CorvyIdle { [StructLayout(LayoutKind.Sequential)] struct LII { public uint cb; public uint t; } [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII l); public static uint Sec() { LII l = new LII(); l.cb = 8; GetLastInputInfo(ref l); return ((uint)Environment.TickCount - l.t) / 1000; } }'; [CorvyIdle]::Sec()`
  );
  const n = parseInt(out, 10);
  if (Number.isNaN(n)) throw new Error('No se pudo leer la inactividad: ' + out.slice(0, 80));
  return n;
}

/**
 * Modo ausente: plan de ahorro + pantalla apagada, pero SIN suspender (si el PC duerme, Corvy deja de responder).
 * Devuelve el GUID del plan anterior para poder restaurarlo.
 */
async function enterAway(forceScreenOff = true) {
  const plans = await listPlans();
  const saver = findPlan(plans, 'ahorro');
  if (!saver) throw new Error('Este PC no tiene un plan de ahorro de energía.');
  const prev = plans.find(p => p.active);
  await setPlan(saver.guid);
  // Estos timeouts quedan guardados en el plan de ahorro (no tocan el plan anterior).
  await run('powercfg', ['/change', 'standby-timeout-ac', '0']);
  await run('powercfg', ['/change', 'hibernate-timeout-ac', '0']);
  await run('powercfg', ['/change', 'monitor-timeout-ac', '2']);
  if (forceScreenOff) await screenOff().catch(() => {});
  return { prevGuid: prev ? prev.guid : null, saver };
}

module.exports = { parsePlans, findPlan, matchIntent, listPlans, setPlan, screenOff, lock, idleSeconds, enterAway };

if (require.main === module) {
  const assert = require('assert');
  const en = parsePlans([
    'Existing Power Schemes (* Active)',
    'Power Scheme GUID: 01001011-0100-1111-0101-001188888883  (Ultimate Performance) *',
    'Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)',
    'Power Scheme GUID: a1841308-3541-4fab-bc81-f71556f20b4a  (Power saver)'
  ].join('\r\n'));
  assert.strictEqual(en.length, 3);
  assert.strictEqual(en.find(p => p.active).name, 'Ultimate Performance');
  assert.strictEqual(findPlan(en, 'ahorro').guid, 'a1841308-3541-4fab-bc81-f71556f20b4a');
  assert.strictEqual(findPlan(en, 'rendimiento'), null);
  const es = parsePlans('GUID de plan de energía: 381b4222-f694-41f0-9685-ff5bb260df2e  (Equilibrado) *\nGUID de plan de energía: a1841308-3541-4fab-bc81-f71556f20b4a  (Economizador)');
  assert.strictEqual(findPlan(es, 'equilibrado').active, true);
  assert.strictEqual(findPlan(es, 'ahorro').name, 'Economizador');
  assert.deepStrictEqual(matchIntent('pon el modo ahorro'), { type: 'kind', value: 'ahorro' });
  assert.deepStrictEqual(matchIntent('Modo rendimiento'), { type: 'kind', value: 'rendimiento' });
  assert.deepStrictEqual(matchIntent('ya volví'), { type: 'back' });
  assert.deepStrictEqual(matchIntent('me voy, modo ausente'), { type: 'away' });
  assert.deepStrictEqual(matchIntent('apaga la pantalla'), { type: 'screenoff' });
  assert.deepStrictEqual(matchIntent('apaga el monitor 2'), { type: 'monitor', value: { id: 2, on: false } });
  assert.deepStrictEqual(matchIntent('prende la pantalla uno'), { type: 'monitor', value: { id: 1, on: true } });
  assert.strictEqual(matchIntent('hola, cómo estás'), null);
  assert.strictEqual(matchIntent('revisa el proyecto X y dime si conviene activar un modo ahorro de batería en la app móvil'), null);
  Promise.all([listPlans(), idleSeconds()]).then(([plans, idle]) => {
    assert.ok(plans.some(p => p.active), 'debe haber un plan activo');
    assert.ok(idle >= 0);
    console.log(`OK power.js — ${plans.length} planes, activo: ${plans.find(p => p.active).name}, inactivo hace ${idle}s`);
  }).catch((e) => {
    // En GitHub Actions no hay sesión de escritorio real: leer la inactividad puede fallar o demorarse. Ahí solo cuenta la lógica de arriba.
    if (process.env.CI) { console.log('OK power.js (CI: se omite la lectura del sistema)'); return; }
    console.error('FALLO:', e.message); process.exit(1);
  });
}
