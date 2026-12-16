#!/usr/bin/env node
/**
 * Corvy (Inspector Corvy) — Gestor rápido de puertos ocupados en Windows (0 tokens).
 *
 *   node src/tools/port-ctl.js list [puerto]
 *   node src/tools/port-ctl.js free <puerto>
 *   node src/tools/port-ctl.js selftest
 */
const { execFileSync } = require('child_process');

function parseNetstat(raw, onlyPort = null) {
  const seen = new Map();
  for (const line of String(raw || '').split(/\r?\n/)) {
    const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
    if (!m) continue;
    const port = Number(m[1]);
    const pid = Number(m[2]);
    if (onlyPort && port !== Number(onlyPort)) continue;
    if (!seen.has(`${port}:${pid}`)) seen.set(`${port}:${pid}`, { port, pid });
  }
  return [...seen.values()].sort((a, b) => a.port - b.port);
}

function listPorts(onlyPort = null) {
  const raw = execFileSync('netstat', ['-ano', '-p', 'TCP'], { timeout: 6000, encoding: 'utf8', windowsHide: true });
  const rows = parseNetstat(raw, onlyPort);
  for (const r of rows) {
    try {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${r.pid}`, '/FO', 'CSV', '/NH'], { timeout: 3000, encoding: 'utf8', windowsHide: true });
      const mm = out.match(/^"([^"]+)"/);
      r.process = mm ? mm[1] : 'desconocido';
    } catch { r.process = 'desconocido'; }
  }
  return rows;
}

function freePort(port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`Puerto inválido: ${port}`);
  const hits = listPorts(p);
  if (!hits.length) return { ok: true, port: p, killed: [], message: `Puerto ${p} ya está libre.` };
  const killed = [];
  for (const h of hits) {
    if (h.pid === process.pid || h.pid <= 4) continue;
    execFileSync('taskkill', ['/F', '/PID', String(h.pid)], { timeout: 4000, stdio: 'ignore', windowsHide: true });
    killed.push(h);
  }
  return { ok: true, port: p, killed, message: `Puerto ${p} liberado (${killed.map((k) => `${k.process} #${k.pid}`).join(', ')}).` };
}

function selftest() {
  const assert = require('assert');
  const sample = '  TCP    0.0.0.0:8081           0.0.0.0:0              LISTENING       1234\n  TCP    [::]:3005              [::]:0                 LISTENING       5678\n';
  assert.deepStrictEqual(parseNetstat(sample), [{ port: 3005, pid: 5678 }, { port: 8081, pid: 1234 }]);
  assert.deepStrictEqual(parseNetstat(sample, 8081), [{ port: 8081, pid: 1234 }]);
  console.log('OK port-ctl.js');
}

module.exports = { parseNetstat, listPorts, freePort };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'selftest') selftest();
    else if (cmd === 'list') console.log(JSON.stringify(listPorts(arg || null), null, 2));
    else if (cmd === 'free') console.log(JSON.stringify(freePort(arg), null, 2));
    else console.log('Uso: node src/tools/port-ctl.js list [puerto] | free <puerto> | selftest');
  } catch (e) { console.error('ERROR:', e.message); process.exit(1); }
}
