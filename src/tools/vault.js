const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VAULT_PATH = path.join(__dirname, '..', '..', 'data', 'vault.enc');

function runPs(script, input = '') {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  ).trim();
}

function encryptDpapi(plainText) {
  const b64In = Buffer.from(plainText, 'utf8').toString('base64');
  const script = `
    Add-Type -AssemblyName System.Security
    $b = [Convert]::FromBase64String($input)
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Convert]::ToBase64String($enc)
  `;
  return runPs(script, b64In);
}

function decryptDpapi(cipherB64) {
  const script = `
    Add-Type -AssemblyName System.Security
    $b = [Convert]::FromBase64String($input)
    $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [System.Text.Encoding]::UTF8.GetString($dec)
  `;
  return runPs(script, cipherB64);
}

function lockAcl(filePath) {
  const user = process.env.USERNAME || process.env.USER;
  if (!user) return;
  try {
    execFileSync('icacls', [filePath, '/inheritance:r', '/grant:r', `${user}:(F)`], { stdio: 'ignore' });
  } catch {}
}

function loadVault() {
  if (!fs.existsSync(VAULT_PATH)) return {};
  const raw = fs.readFileSync(VAULT_PATH, 'utf8').trim();
  if (!raw) return {};
  const json = decryptDpapi(raw);
  return JSON.parse(json);
}

function saveVault(data) {
  const dir = path.dirname(VAULT_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const enc = encryptDpapi(JSON.stringify(data, null, 2));
  fs.writeFileSync(VAULT_PATH, enc, 'utf8');
  lockAcl(VAULT_PATH);
}

const [, , cmd, ...args] = process.argv;

if (cmd === 'init') {
  if (!fs.existsSync(VAULT_PATH)) saveVault({});
  else lockAcl(VAULT_PATH);
  console.log('VAULT_OK');
} else if (cmd === 'list') {
  const v = loadVault();
  const keys = Object.keys(v);
  console.log(keys.length ? keys.map(k => `${k} (${v[k].user || '-'})`).join('\n') : 'VACIA');
} else if (cmd === 'set') {
  const [service, user, secret, ...noteParts] = args;
  if (!service || !user || !secret) {
    console.error('Uso: vault.js set <servicio> <usuario> <clave> [nota]');
    process.exit(1);
  }
  const v = loadVault();
  v[service] = { user, secret, note: noteParts.join(' '), updatedAt: new Date().toISOString() };
  saveVault(v);
  console.log(`GUARDADO:${service}`);
} else if (cmd === 'get') {
  const [service] = args;
  if (!service) process.exit(1);
  const v = loadVault();
  if (!v[service]) { console.log('NO_ENCONTRADO'); process.exit(1); }
  console.log(JSON.stringify(v[service]));
} else if (cmd === 'del') {
  const [service] = args;
  const v = loadVault();
  if (v[service]) { delete v[service]; saveVault(v); console.log(`ELIMINADO:${service}`); }
  else console.log('NO_ENCONTRADO');
} else {
  console.log('Comandos: init | list | set <servicio> <usuario> <clave> [nota] | get <servicio> | del <servicio>');
}
