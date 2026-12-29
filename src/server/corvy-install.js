/**
 * Corvy — Instalar Corvy completo en un PC que ya tiene Mini-Corvy, con un botón desde el panel.
 *
 * Este PC le manda al Mini-Corvy un script de PowerShell (comando "shell") que corre en segundo plano allá:
 * instala Git y Node con winget si faltan, clona el repositorio de este Corvy, corre "npm run instalar",
 * espera a que Corvy arranque y avisa de vuelta con su enlace de vinculación (IP de Tailscale + token).
 * Con ese aviso el PC queda en la lista de PC (src/server/pcs.js) y se le pueden pasar pedidos
 * (src/pc/remote-pc.js). Desde ahí se actualiza solo con cada push a main (src/server/auto-update.js).
 *
 * El aviso de vuelta usa el token de agente que el Mini-Corvy ya tiene y un código de un solo uso.
 * Autotest: node src/server/corvy-install.js test
 */
const crypto = require('crypto');

const CODE_TTL_MS = 2 * 60 * 60 * 1000;
const pending = new Map(); // code -> { nodeId, nodeName, at, stage, error }

const psStr = (s) => `'${String(s || '').replace(/'/g, "''")}'`;

function buildScript({ mainUrl, repoUrl, code, agentToken }) {
  return `$ErrorActionPreference = 'Continue'
$Main = ${psStr(mainUrl)}; $Code = ${psStr(code)}; $Tok = ${psStr(agentToken)}; $Repo = ${psStr(repoUrl)}
$Dir = Join-Path $env:USERPROFILE 'Corvy'
$Log = Join-Path $env:USERPROFILE 'corvy-instalacion.log'
function Say($t) { "$(Get-Date -Format s) $t" | Out-File -FilePath $Log -Append -Encoding utf8 }
function Report($body) {
  try { Invoke-RestMethod -Uri "$Main/api/mini/agent/corvy-installed" -Method Post -Headers @{ 'x-mini-token' = $Tok } -ContentType 'application/json' -Body ($body | ConvertTo-Json -Compress) -TimeoutSec 20 | Out-Null }
  catch { Say "No pude avisar al PC principal: $_" }
}
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
function Need($cmd, $id) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { return }
  Say "Instalando $id"
  winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements 2>&1 | Out-File $Log -Append -Encoding utf8
  Refresh-Path
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "No pude instalar $id con winget" }
}
try {
  Report @{ code = $Code; stage = 'instalando' }
  Need git 'Git.Git'
  Need node 'OpenJS.NodeJS.LTS'
  if (Test-Path (Join-Path $Dir '.git')) { Say 'Actualizando Corvy'; git -C $Dir pull --ff-only 2>&1 | Out-File $Log -Append -Encoding utf8 }
  else { Say 'Clonando Corvy'; git clone $Repo $Dir 2>&1 | Out-File $Log -Append -Encoding utf8 }
  if (-not (Test-Path (Join-Path $Dir 'package.json'))) { throw 'No se pudo bajar el repositorio de Corvy' }
  Set-Location $Dir
  Say 'npm run instalar'
  cmd /c "npm run instalar 2>&1" | Out-File $Log -Append -Encoding utf8
  $Cfg = Join-Path $Dir 'data\\config.json'; $Up = $false
  for ($i = 0; $i -lt 90; $i++) {
    try { if ((Test-Path $Cfg) -and (Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:4322/api/pcs' -TimeoutSec 3).StatusCode -eq 200) { $Up = $true; break } } catch {}
    Start-Sleep -Seconds 4
  }
  if (-not $Up) { throw 'Corvy no arranco despues de instalar (revisa corvy-instalacion.log en ese PC)' }
  $Token = (Get-Content $Cfg -Raw | ConvertFrom-Json).panelToken
  $Ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
  if (-not $Ts) { $Ts = Join-Path $env:ProgramFiles 'Tailscale\\tailscale.exe' }
  $Ip = (& $Ts ip -4 2>$null | Select-Object -First 1)
  if (-not $Ip) { throw 'Tailscale no tiene IP en este PC' }
  Report @{ code = $Code; stage = 'listo'; name = $env:COMPUTERNAME; link = "http://$($Ip.Trim()):4322/?token=$Token" }
  Say 'Corvy instalado y vinculado'
} catch {
  Say "ERROR: $_"
  Report @{ code = $Code; stage = 'error'; error = "$_" }
}
`;
}

/**
 * Comando corto para el Mini-Corvy: guarda el script en TEMP y lo lanza en segundo plano
 * (el comando "shell" del agente corta a los 60 s y la instalación tarda varios minutos).
 */
function shellCommand(script) {
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  return [
    `$s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`,
    `$p = Join-Path $env:TEMP 'instalar-corvy.ps1'`,
    `Set-Content -Path $p -Value $s -Encoding UTF8`,
    `Start-Process powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',$p -WindowStyle Hidden`,
    `'Instalación de Corvy iniciada en segundo plano.'`
  ].join('; ');
}

function prune() {
  for (const [code, p] of pending) if (Date.now() - p.at > CODE_TTL_MS) pending.delete(code);
}

/** Prepara la instalación para un nodo: devuelve { code, command } para encolar como "shell". */
function start({ nodeId, nodeName, mainUrl, repoUrl, agentToken }) {
  if (!mainUrl) throw new Error('Este PC no tiene una dirección que el otro PC pueda alcanzar (activa Tailscale).');
  if (!repoUrl) throw new Error('Este Corvy no tiene un repositorio git de origen para clonar.');
  prune();
  const code = crypto.randomBytes(12).toString('hex');
  pending.set(code, { nodeId, nodeName, at: Date.now(), stage: 'enviado' });
  return { code, command: shellCommand(buildScript({ mainUrl, repoUrl, code, agentToken })) };
}

/**
 * Aviso de vuelta del script. Si stage es "listo", onLinked({ name, link }) vincula el PC.
 * Devuelve el estado guardado; lanza si el código no existe o venció.
 */
function report(body = {}, { onLinked } = {}) {
  prune();
  const entry = pending.get(String(body.code || ''));
  if (!entry) throw new Error('Código de instalación inválido o vencido.');
  entry.stage = String(body.stage || entry.stage).slice(0, 20);
  entry.at = Date.now();
  if (body.error) entry.error = String(body.error).slice(0, 300);
  if (entry.stage === 'listo') {
    const name = String(body.name || entry.nodeName || 'Otro PC').slice(0, 40);
    if (typeof onLinked === 'function') onLinked({ name, link: String(body.link || '') });
    pending.delete(String(body.code));
  }
  return { ...entry };
}

/** Estado de instalaciones en curso por nodo, para el panel. */
function statusByNode() {
  prune();
  const out = {};
  for (const p of pending.values()) out[p.nodeId] = { stage: p.stage, error: p.error || '', at: p.at };
  return out;
}

module.exports = { start, report, statusByNode, buildScript, shellCommand };

if (require.main === module) {
  const assert = require('assert');
  const s = buildScript({ mainUrl: 'http://100.64.0.1:4322', repoUrl: 'https://github.com/x/corvy.git', code: 'abc', agentToken: "to'k" });
  assert.match(s, /\$Tok = 'to''k'/, 'comillas escapadas para PowerShell');
  assert.match(s, /git clone \$Repo \$Dir/);
  assert.match(s, /npm run instalar/);
  assert.match(s, /api\/mini\/agent\/corvy-installed/);
  const cmd = shellCommand('Write-Output "hola ñ"');
  assert.ok(cmd.length < 30000, 'cabe en la línea de comandos');
  const b64 = cmd.match(/FromBase64String\('([^']+)'\)/)[1];
  assert.strictEqual(Buffer.from(b64, 'base64').toString('utf8'), 'Write-Output "hola ñ"');
  assert.ok(shellCommand(s).length < 30000, 'el script real también cabe');

  assert.throws(() => start({ nodeId: 'n', mainUrl: '', repoUrl: 'r' }), /Tailscale/);
  const { code, command } = start({ nodeId: 'mini-1', nodeName: 'MINI', mainUrl: 'http://100.64.0.1:4322', repoUrl: 'https://github.com/x/corvy.git', agentToken: 't' });
  assert.match(command, /Start-Process powershell\.exe/);
  assert.strictEqual(statusByNode()['mini-1'].stage, 'enviado');
  report({ code, stage: 'instalando' });
  assert.strictEqual(statusByNode()['mini-1'].stage, 'instalando');
  let linked = null;
  report({ code, stage: 'listo', name: 'TRABAJO', link: 'http://100.64.0.2:4322/?token=abcdef0123456789abcd' }, { onLinked: (x) => { linked = x; } });
  assert.deepStrictEqual(linked, { name: 'TRABAJO', link: 'http://100.64.0.2:4322/?token=abcdef0123456789abcd' });
  assert.strictEqual(statusByNode()['mini-1'], undefined, 'listo: ya no está pendiente');
  assert.throws(() => report({ code, stage: 'listo' }), /inválido o vencido/, 'el código sirve una sola vez');
  assert.throws(() => report({ code: 'falso' }), /inválido/);
  console.log('OK corvy-install.js');
}
