/**
 * Corvy — Gestor de flota Mini-Corvy (listar PCs, enviar comandos en lote o individuales, generar invite).
 * Uso:
 *   node src/tools/fleet.js list
 *   node src/tools/fleet.js exec <nodeId|--all> <run_profile|shell|open_url|notify|status|stop> [valor]
 *   node src/tools/fleet.js invite
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '../..');
const PORT = Number(process.env.CORVY_PORT || 4322);

function readPanelToken() {
  if (process.env.CORVY_PANEL_TOKEN) return process.env.CORVY_PANEL_TOKEN.trim();
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*CORVY_PANEL_TOKEN\s*=\s*(.+)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, '').trim();
    }
  }
  const authPath = path.join(ROOT, 'data', 'panel-auth.json');
  if (fs.existsSync(authPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      if (parsed.panelToken) return String(parsed.panelToken).trim();
    } catch {}
  }
  return '';
}

function apiRequest(method, reqPath, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const token = readPanelToken();
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      { hostname: '127.0.0.1', port: PORT, path: reqPath, method, headers, timeout: 8000 },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const json = JSON.parse(raw || '{}');
            if (res.statusCode >= 400 || json.ok === false) {
              return reject(new Error(json.message || `HTTP ${res.statusCode}`));
            }
            resolve(json);
          } catch (e) {
            reject(new Error(`Respuesta inválida (${res.statusCode}): ${raw.slice(0, 120)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Timeout conectando a corvyOS')); });
    if (payload) req.write(payload);
    req.end();
  });
}

function buildPayload(type, rawVal) {
  if (!rawVal) return {};
  try {
    const parsed = JSON.parse(rawVal);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  if (type === 'run_profile') return { profile: rawVal };
  if (type === 'shell') return { command: rawVal };
  if (type === 'open_url') return { url: rawVal };
  if (type === 'notify') return { message: rawVal };
  if (type === 'browser') return { action: rawVal, params: {} };
  return { value: rawVal };
}

async function main() {
  const [cmd = 'list', target, type, ...rest] = process.argv.slice(2);
  const rawVal = rest.join(' ').trim();

  if (cmd === 'list') {
    const data = await apiRequest('GET', '/api/mini');
    const nodes = data.nodes || [];
    if (!nodes.length) {
      console.log('FLOTA: 0 PCs Mini-Corvy registrados.');
      return;
    }
    console.log(`FLOTA: ${nodes.length} PC(s) registrados`);
    for (const n of nodes) {
      const state = n.online ? 'ONLINE' : 'OFFLINE';
      const ts = n.tailscaleIp || '-';
      const prof = n.profile || '-';
      console.log(`• [${state}] ${n.id} (${n.name || n.hostname}) | TS: ${ts} | Perfil: ${prof} | Pendientes: ${n.pendingCount || 0}`);
    }
    return;
  }

  if (cmd === 'invite') {
    const data = await apiRequest('POST', '/api/mini/invite', {});
    console.log('INVITE_OK');
    for (const u of (data.urls || [])) console.log(`• ${u}`);
    return;
  }

  if (cmd === 'results') {
    const data = await apiRequest('GET', '/api/mini');
    const nodes = (data.nodes || []).filter((n) => !target || n.id === target);
    if (!nodes.length) {
      console.log('SIN_NODOS: no se encontró el PC indicado.');
      return;
    }
    for (const n of nodes) {
      console.log(`=== ${n.id} (${n.name || n.hostname}) ===`);
      const items = n.results || n.history || (n.lastResult ? [n.lastResult] : []);
      if (!items.length) {
        console.log('  (sin resultados registrados)');
        continue;
      }
      for (const r of items.slice(-5)) {
        const status = r.ok === false ? 'ERROR' : 'OK';
        const out = [r.message, r.stdout, r.stderr].filter(Boolean).join(' | ').trim();
        console.log(`  • [${status}] ${r.type || r.cmdId || 'cmd'}: ${out || '(sin salida)'}`);
      }
    }
    return;
  }

  if (cmd === 'exec') {
    if (!target || !type) {
      console.error('Uso: node src/tools/fleet.js exec <nodeId|--all> <type> [valor]');
      process.exit(1);
    }
    const payload = buildPayload(type, rawVal);
    let targets = [target];
    if (target === '--all') {
      const data = await apiRequest('GET', '/api/mini');
      targets = (data.nodes || []).filter((n) => n.online).map((n) => n.id);
      if (!targets.length) {
        console.log('SIN_DESTINOS: no hay PCs Mini-Corvy online.');
        return;
      }
    }
    const sent = [];
    for (const id of targets) {
      const res = await apiRequest('POST', '/api/mini', { action: 'exec', nodeId: id, type, payload });
      const cmdId = res.cmd?.id || res.command?.id || res.id || null;
      sent.push({ id, cmdId });
      console.log(`ENCOLADO: ${id} -> ${type}${cmdId ? ` (${cmdId})` : ''}`);
    }
    if (sent.length === 1 && sent[0].cmdId) {
      const { id, cmdId } = sent[0];
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500));
        const data = await apiRequest('GET', '/api/mini');
        const node = (data.nodes || []).find((n) => n.id === id);
        const items = node?.results || node?.history || (node?.lastResult ? [node.lastResult] : []);
        const match = items.find((r) => r.cmdId === cmdId || r.id === cmdId);
        if (match) {
          const status = match.ok === false ? 'ERROR' : 'OK';
          const out = [match.message, match.stdout, match.stderr].filter(Boolean).join(' | ').trim();
          console.log(`RESULTADO [${status}]: ${out || '(sin salida)'}`);
          return;
        }
      }
      console.log('PENDIENTE: el agente aún no reporta resultado (revisa luego con results).');
    }
    return;
  }

  console.error('Comando no reconocido. Usa: list | exec | results | invite');
  process.exit(1);
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
