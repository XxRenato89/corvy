/**
 * Corre cada autotest de "test:chain" (package.json) como un caso de node:test: un fallo ya no oculta los
 * siguientes y al final se listan todos juntos. Correr: npm test  (o node --test "test/*.test.js")
 * Para uno solo: node --test --test-name-pattern="planner" "test/*.test.js"
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const chain = require(path.join(ROOT, 'package.json')).scripts['test:chain'] || '';
const commands = chain.split('&&').map((c) => c.trim()).filter(Boolean);

for (const cmd of commands) {
  const args = cmd.split(/\s+/);
  if (args[0] !== 'node') throw new Error(`Comando de prueba no soportado: ${cmd}`);
  test(cmd.replace(/^node\s+/, ''), () => {
    const r = spawnSync(process.execPath, args.slice(1), { cwd: ROOT, encoding: 'utf8', timeout: 300000, windowsHide: true, env: { ...process.env, CORVY_TEST: '1' } });
    const tail = `${r.stdout || ''}\n${r.stderr || ''}`.trim().split(/\r?\n/).slice(-15).join('\n');
    assert.strictEqual(r.status, 0, `falló (código ${r.status}${r.error ? `, ${r.error.message}` : ''}):\n${tail}`);
  });
}
