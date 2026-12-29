#!/usr/bin/env node
/**
 * Corvy — Cuenta de GitHub según el dueño del repo, sin `gh auth switch`.
 * git le pregunta a este ayudante por la clave de github.com/<dueño>/<repo>; si gh tiene sesión con esa cuenta,
 * responde con ella. Si no la tiene, no responde y git sigue con gh (la cuenta activa), como siempre.
 * Solo rige para los procesos que lanza Corvy (variables GIT_CONFIG_*): no cambia la configuración de git del usuario.
 *
 * Autotest: node src/projects/git-auth.js test
 */
const { execFileSync } = require('child_process');

const HOST = 'credential.https://github.com';
const sh = (p) => `"${String(p).replace(/\\/g, '/')}"`;

function ownerOf(input) {
  const kv = Object.fromEntries(String(input).split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if (kv.protocol !== 'https' || kv.host !== 'github.com') return '';
  const owner = String(kv.path || '').split('/')[0];
  return /^[a-z\d][a-z\d-]*$/i.test(owner) ? owner : '';
}

/** Variables para el entorno de los procesos hijos; respeta las GIT_CONFIG_* que ya hubiera. */
function gitEnv(base = process.env) {
  const start = Number(base.GIT_CONFIG_COUNT) || 0;
  const pairs = [
    [`${HOST}.useHttpPath`, 'true'],
    [`${HOST}.helper`, ''], // vacía la lista: si no, responde primero la cuenta activa
    [`${HOST}.helper`, `!${sh(process.execPath)} ${sh(__filename)}`],
    [`${HOST}.helper`, '!gh auth git-credential']
  ];
  const env = { GIT_CONFIG_COUNT: String(start + pairs.length) };
  pairs.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${start + i}`] = k; env[`GIT_CONFIG_VALUE_${start + i}`] = v; });
  return env;
}

module.exports = { gitEnv, ownerOf };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    assert.strictEqual(ownerOf('protocol=https\nhost=github.com\npath=Ana-Dev/web.git\n'), 'Ana-Dev');
    assert.strictEqual(ownerOf('protocol=https\nhost=gitlab.com\npath=ana/web.git\n'), '');
    assert.strictEqual(ownerOf('protocol=https\nhost=github.com\n'), '');
    assert.strictEqual(ownerOf('protocol=https\nhost=github.com\npath=--help/x\n'), '');
    const e = gitEnv({ GIT_CONFIG_COUNT: '1' });
    assert.strictEqual(e.GIT_CONFIG_COUNT, '5');
    assert.ok(e.GIT_CONFIG_KEY_1 && !e.GIT_CONFIG_KEY_0, 'no pisa lo que ya había');
    console.log('OK git-auth.js');
  } else if (process.argv[2] === 'get') {
    const owner = ownerOf(require('fs').readFileSync(0, 'utf8'));
    if (owner) {
      try {
        const token = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com', `--user=${owner}`], { encoding: 'utf8', windowsHide: true, timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (token) process.stdout.write(`username=${owner}\npassword=${token}\n`);
      } catch { /* sin sesión con esa cuenta: git sigue con el siguiente ayudante */ }
    }
  }
}
