/**
 * Corvy — Modo de carga: "liviano" cuando el PC está ocupado (juego en primer plano o CPU alta sostenida),
 * "normal" el resto del tiempo. bot.js lo usa para bajar la prioridad de Corvy, no precalentar sesiones de agy
 * y pausar tareas de fondo mientras el PC necesita el procesador.
 * Histéresis: entra tras 3 lecturas seguidas >= 85 % y sale tras 3 lecturas <= 60 % (lecturas cada 10 s).
 * Autotest: node src/perf.js
 */
const os = require('os');

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const k of Object.keys(c.times)) total += c.times[k];
    idle += c.times.idle;
  }
  return { idle, total };
}

function createPerfMonitor({ highPct = 85, lowPct = 60, samples = 3 } = {}) {
  let prev = cpuTimes();
  let hi = 0;
  let lo = 0;
  let busy = false;
  let cpu = 0;

  // pct: CPU total del PC (0-100); gaming: hay un juego en primer plano.
  function decide(pct, gaming) {
    cpu = pct;
    if (pct >= highPct) { hi += 1; lo = 0; } else if (pct <= lowPct) { lo += 1; hi = 0; } else { hi = 0; lo = 0; }
    if (!busy && hi >= samples) busy = true;
    else if (busy && lo >= samples) busy = false;
    return mode(gaming);
  }

  function update(gaming) {
    const cur = cpuTimes();
    const dt = cur.total - prev.total;
    const pct = dt > 0 ? Math.round(100 * (1 - (cur.idle - prev.idle) / dt)) : cpu;
    prev = cur;
    return decide(pct, gaming);
  }

  function mode(gaming) {
    return gaming || busy ? 'liviano' : 'normal';
  }

  return { update, decide, snapshot: (gaming) => ({ mode: mode(gaming), cpu, busy }) };
}

module.exports = { createPerfMonitor };

if (require.main === module) {
  const assert = require('assert');
  const m = createPerfMonitor();
  assert.strictEqual(m.decide(95, false), 'normal', 'un pico no basta');
  m.decide(95, false);
  assert.strictEqual(m.decide(95, false), 'liviano', '3 lecturas altas seguidas');
  assert.strictEqual(m.decide(70, false), 'liviano', 'zona intermedia no cambia');
  m.decide(40, false);
  m.decide(40, false);
  assert.strictEqual(m.decide(40, false), 'normal', '3 lecturas bajas seguidas');
  assert.strictEqual(m.decide(10, true), 'liviano', 'un juego activa el modo al instante');
  assert.strictEqual(m.decide(10, false), 'normal');
  assert.ok(['normal', 'liviano'].includes(m.update(false)));
  console.log('OK perf.js');
}
