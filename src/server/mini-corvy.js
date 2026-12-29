#!/usr/bin/env node
/**
 * Corvy — Módulo ligero Mini-Corvy independiente del panel completo (bot.js).
 * - Acepta peticiones HTTP remotas autenticadas (Tailscale / LAN / túnel Cloudflare opcional) en :4329.
 * - Mantiene el puente WebSocket directo con la extensión del navegador en 127.0.0.1:4323/ws/ext
 *   sin requerir que corvyOS (:4322) esté abierto.
 *
 * Uso:
 *   node src/server/mini-corvy.js [--port=4329] [--ext-port=4323] [--host=0.0.0.0] [--tunnel|--no-tunnel]
 *   node src/server/mini-corvy.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../lib/atomic-write');
const miniAgent = require('../../mini-corvy/mini-agent');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_DATA_DIR = path.join(ROOT, 'data');
const DEFAULT_PORT = 4329;
const DEFAULT_EXT_PORT = miniAgent.EXT_BRIDGE_PORT || 4323;

function loadOrCreateRemoteConfig(dataDir = DEFAULT_DATA_DIR, overrides = {}) {
  const filePath = path.join(dataDir, 'mini-remote.json');
  let stored = {};
  try {
    if (fs.existsSync(filePath)) {
      stored = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {};
    }
  } catch {}

  const envToken = String(process.env.MINI_CORVY_TOKEN || '').trim();
  const explicitToken = String(overrides.token || '').trim();
  let remoteToken = explicitToken.length >= 16
    ? explicitToken
    : envToken.length >= 16
      ? envToken
      : (stored.remoteToken && String(stored.remoteToken).trim().length >= 16)
        ? String(stored.remoteToken).trim()
        : crypto.randomBytes(24).toString('hex');

  const cfg = {
    remoteToken,
    extToken: String(overrides.extToken ?? process.env.MINI_CORVY_EXT_TOKEN ?? stored.extToken ?? '').trim(),
    host: String(overrides.host || process.env.MINI_CORVY_HOST || stored.host || '0.0.0.0'),
    port: overrides.port !== undefined ? Number(overrides.port) : (process.env.MINI_CORVY_PORT ? Number(process.env.MINI_CORVY_PORT) : (stored.port !== undefined ? Number(stored.port) : DEFAULT_PORT)),
    extPort: overrides.extPort !== undefined ? Number(overrides.extPort) : (process.env.MINI_CORVY_EXT_PORT ? Number(process.env.MINI_CORVY_EXT_PORT) : (stored.extPort !== undefined ? Number(stored.extPort) : DEFAULT_EXT_PORT)),
    createdAt: stored.createdAt || Date.now(),
  };

  if (overrides.persist !== false) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      writeFileAtomic(filePath, JSON.stringify({
        remoteToken: cfg.remoteToken,
        ...(cfg.extToken ? { extToken: cfg.extToken } : {}),
        host: cfg.host,
        port: cfg.port,
        extPort: cfg.extPort,
        createdAt: cfg.createdAt,
      }, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }

  return { ...cfg, filePath };
}

function acquireLock(pidFile) {
  try {
    fs.mkdirSync(path.dirname(pidFile), { recursive: true });
    if (fs.existsSync(pidFile)) {
      const oldPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (oldPid && oldPid !== process.pid) {
        try {
          process.kill(oldPid, 0);
          return false;
        } catch {}
      }
    }
    fs.writeFileSync(pidFile, String(process.pid), 'utf8');
    return true;
  } catch {
    return true;
  }
}

function releaseLock(pidFile) {
  try {
    if (fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8').trim()) === process.pid) {
      fs.unlinkSync(pidFile);
    }
  } catch {}
}

function createMiniCorvyServer(opts = {}) {
  const dataDir = opts.dataDir || DEFAULT_DATA_DIR;
  const cfg = loadOrCreateRemoteConfig(dataDir, opts);
  const quiet = !!opts.quiet;
  const autoLaunch = opts.autoLaunch !== false;
  const tunnel = !!opts.tunnel;

  const state = {
    id: `${os.hostname().toLowerCase()}-${os.userInfo().username.toLowerCase()}`.replace(/[^a-z0-9._-]/g, ''),
    hostname: os.hostname(),
    user: os.userInfo().username,
    os: `${os.type()} ${os.release()}`,
    profile: 'remoto',
    status: 'mini-corvy listo',
    stopping: false,
  };

  let extBridge = null;
  let remoteBridge = null;
  let started = false;

  async function start() {
    if (started) return status();
    extBridge = miniAgent.createMiniExtBridge({
      port: cfg.extPort,
      extToken: cfg.extToken,
      autoLaunch,
      quiet,
      onEvent: opts.onEvent,
    });
    const extReady = await extBridge.ready;
    if (!extReady.ok) {
      await extBridge.close().catch(() => {});
      extBridge = null;
      throw new Error(`No pude abrir el puente de extensión en 127.0.0.1:${cfg.extPort}: ${extReady.error}`);
    }

    try {
      remoteBridge = await miniAgent.startRemoteBridge(
        {
          remoteHost: cfg.host,
          remotePort: cfg.port,
          remoteToken: cfg.remoteToken,
          extPort: extBridge.port(),
          tunnel,
        },
        state,
        '',
        {
          isolated: true,
          host: cfg.host,
          port: cfg.port,
          token: cfg.remoteToken,
          authDir: dataDir,
          linkFile: opts.linkFile !== undefined ? opts.linkFile : path.join(dataDir, 'mini-remote-link.json'),
          extBridge,
          tunnel,
          quiet,
          onStop: () => {
            if (typeof opts.onStop === 'function') opts.onStop();
            else stop().catch(() => {});
          },
        }
      );
    } catch (e) {
      await extBridge.close().catch(() => {});
      extBridge = null;
      throw e;
    }

    started = true;
    return status();
  }

  async function stop() {
    state.stopping = true;
    started = false;
    const tasks = [];
    if (remoteBridge) {
      const rb = remoteBridge;
      remoteBridge = null;
      tasks.push(rb.close().catch(() => {}));
    }
    if (extBridge) {
      const eb = extBridge;
      extBridge = null;
      tasks.push(eb.close().catch(() => {}));
    }
    await Promise.all(tasks);
  }

  function status() {
    const extSt = extBridge ? extBridge.status() : { connected: false, browsers: [], clients: [], port: cfg.extPort };
    return {
      ok: true,
      running: started,
      standalone: true,
      host: remoteBridge?.host || cfg.host,
      port: remoteBridge?.port || cfg.port,
      extPort: extSt.port,
      localUrl: remoteBridge?.localUrl || `http://127.0.0.1:${cfg.port}`,
      tailscaleUrl: remoteBridge?.tailscaleUrl || '',
      lanUrl: remoteBridge?.lanUrl || '',
      tunnelUrl: remoteBridge?.url || '',
      ext: extSt,
      token: cfg.remoteToken,
      configPath: cfg.filePath,
    };
  }

  return {
    start,
    stop,
    status,
    get extBridge() { return extBridge; },
    get remoteBridge() { return remoteBridge; },
    get token() { return cfg.remoteToken; },
  };
}

module.exports = {
  createMiniCorvyServer,
  loadOrCreateRemoteConfig,
  DEFAULT_PORT,
  DEFAULT_EXT_PORT,
};

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const net = require('net');
    (async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-mini-srv-'));
      const srv = createMiniCorvyServer({
        dataDir: tmpDir,
        host: '127.0.0.1',
        port: 0,
        extPort: 0,
        tunnel: false,
        autoLaunch: false,
        quiet: true,
      });

      const maskClientFrame = (text) => {
        const payload = Buffer.from(text, 'utf8');
        const mask = Buffer.from([7, 13, 29, 41]);
        const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
        const head = payload.length < 126
          ? Buffer.from([0x81, 0x80 | payload.length])
          : (() => { const b = Buffer.alloc(4); b[0] = 0x81; b[1] = 0x80 | 126; b.writeUInt16BE(payload.length, 2); return b; })();
        return Buffer.concat([head, mask, masked]);
      };

      const wsConnect = (port, origin, query = 'browser=Chrome&clientId=cli-1') => new Promise((resolve, reject) => {
        const sock = net.connect(port, '127.0.0.1', () => {
          const lines = [
            `GET /ws/ext?${query} HTTP/1.1`,
            `Host: 127.0.0.1:${port}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
            'Sec-WebSocket-Version: 13',
          ];
          if (origin) lines.push(`Origin: ${origin}`);
          sock.write(`${lines.join('\r\n')}\r\n\r\n`);
        });
        let headBuf = Buffer.alloc(0);
        sock.on('data', (c) => {
          headBuf = Buffer.concat([headBuf, c]);
          const idx = headBuf.indexOf('\r\n\r\n');
          if (idx >= 0) {
            const head = headBuf.subarray(0, idx).toString('utf8');
            const rest = headBuf.subarray(idx + 4);
            sock.removeAllListeners('data');
            resolve({ sock, head, rest });
          }
        });
        sock.on('error', reject);
      });

      let extSock = null;
      try {
        const st = await srv.start();
        assert.strictEqual(st.running, true);
        assert.strictEqual(st.standalone, true);
        assert.ok(st.port > 0 && st.extPort > 0);
        assert.ok(fs.existsSync(path.join(tmpDir, 'mini-remote.json')));

        // 1. Token persistente en mini-remote.json
        const reloaded = loadOrCreateRemoteConfig(tmpDir, { persist: false });
        assert.strictEqual(reloaded.remoteToken, st.token);

        // 2. Sin token o con origen web ajeno -> 401
        const rNoAuth = await fetch(`${st.localUrl}/api/ext/status`);
        assert.strictEqual(rNoAuth.status, 401);
        const rBadOrigin = await fetch(`${st.localUrl}/api/status`, {
          headers: { 'x-mini-token': st.token, Origin: 'https://atacante.example' },
        });
        assert.strictEqual(rBadOrigin.status, 401);

        // 3. Conectar extensión directa al WS y verificar acción de navegador sin panel completo
        const conn = await wsConnect(st.extPort, 'chrome-extension://corvyexttestid');
        extSock = conn.sock;
        assert.ok(conn.head.includes('101 Switching Protocols'));
        let wsAcc = conn.rest;
        conn.sock.on('data', (chunk) => {
          wsAcc = Buffer.concat([wsAcc, chunk]);
          const { frames, rest } = miniAgent.parseWsFrames(wsAcc);
          wsAcc = rest;
          for (const f of frames) {
            if (f.opcode !== 0x1) continue;
            const m = JSON.parse(f.payload.toString('utf8'));
            if (m.type === 'req' && m.action === 'open') {
              conn.sock.write(maskClientFrame(JSON.stringify({
                type: 'res',
                id: m.id,
                ok: true,
                data: { id: 55, title: 'Ejemplo', url: m.params.url },
              })));
            }
          }
        });
        conn.sock.write(maskClientFrame(JSON.stringify({ type: 'hello', browser: 'Chrome' })));
        await new Promise((r) => setTimeout(r, 80));

        const extStatus = await fetch(`${st.localUrl}/api/ext/status`, {
          headers: { 'x-mini-token': st.token },
        }).then((r) => r.json());
        assert.strictEqual(extStatus.connected, true);
        assert.strictEqual(extStatus.browser, 'Chrome');

        const opened = await fetch(`${st.localUrl}/api/browser`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${st.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'open', params: { url: 'https://example.com' } }),
        }).then((r) => r.json());
        assert.strictEqual(opened.ok, true);
        assert.strictEqual(opened.data.id, 55);
        assert.strictEqual(opened.data.url, 'https://example.com');

        // 4. Error claro en JSON inválido y comando faltante
        const badReq = await fetch(`${st.localUrl}/api/exec`, {
          method: 'POST',
          headers: { 'x-mini-token': st.token, 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.strictEqual(badReq.status, 400);
      } finally {
        try { extSock?.destroy(); } catch {}
        await srv.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      console.log('OK mini-corvy.js');
    })().catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    const args = miniAgent.parseArgs(process.argv.slice(2));
    const pidFile = path.join(DEFAULT_DATA_DIR, 'mini-corvy.pid');
    if (!acquireLock(pidFile)) {
      console.log('[Mini-Corvy] Ya hay una instancia activa.');
      process.exit(0);
    }
    const srv = createMiniCorvyServer({
      host: args.host,
      port: args.port !== undefined ? Number(args.port) : undefined,
      extPort: args['ext-port'] !== undefined ? Number(args['ext-port']) : undefined,
      token: args.token,
      extToken: args['ext-token'],
      tunnel: !!args.tunnel && !args['no-tunnel'],
      onStop: () => shutdown(0),
    });
    const shutdown = async (code = 0) => {
      await srv.stop().catch(() => {});
      releaseLock(pidFile);
      process.exit(code);
    };
    process.once('SIGINT', () => shutdown(0));
    process.once('SIGTERM', () => shutdown(0));
    process.once('exit', () => releaseLock(pidFile));

    srv.start().then((st) => {
      console.log(`[Mini-Corvy] Listo en modo ligero (sin corvyOS completo)`);
      console.log(`[Mini-Corvy] API remota: ${st.tailscaleUrl || st.lanUrl || st.localUrl} (escuchando en ${st.host}:${st.port})`);
      if (st.tunnelUrl) console.log(`[Mini-Corvy] Túnel público: ${st.tunnelUrl}`);
      console.log(`[Mini-Corvy] Puente extensión WS: ws://127.0.0.1:${st.extPort}/ws/ext`);
      console.log(`[Mini-Corvy] Credenciales guardadas en: data/mini-remote.json`);
    }).catch((e) => {
      console.error(`[Mini-Corvy] Error al iniciar: ${e.message}`);
      releaseLock(pidFile);
      process.exit(1);
    });
  }
}
