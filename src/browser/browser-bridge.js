/**
 * Corvy — Puente WebSocket RFC 6455 (sin dependencias) multi-navegador para la extensión (Chrome/Brave/Edge).
 * Permite múltiples navegadores conectados a la vez sin expulsarse mutuamente.
 * Autotest: node src/browser-bridge.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];
const findBrowserExe = () => BROWSER_CANDIDATES.find((p) => p && fs.existsSync(p)) || null;

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const SENSITIVE_HOST_RE = /(paypal|webpay|transbank|mercadopago|stripe\.com|bancoestado|bancochile|santander|bci\.cl|scotiabank|itau|falabella\.com\/.*pago|checkout)/i;

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function isLoopbackAddr(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function encodeFrame(opcode, data = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

function parseFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b1 = buf[offset];
    const b2 = buf[offset + 1];
    const fin = (b1 & 0x80) !== 0;
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskBytes = masked ? 4 : 0;
    if (pos + maskBytes + len > buf.length) break;
    let payload = buf.subarray(pos + maskBytes, pos + maskBytes + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const out = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
      payload = out;
    }
    frames.push({ fin, opcode, payload });
    offset = pos + maskBytes + len;
  }
  return { frames, rest: buf.subarray(offset) };
}

function createBrowserBridge() {
  const clients = new Map(); // connId -> conn
  const tabOwner = new Map(); // tabId -> connId
  const eventListeners = new Set();
  let seq = 1;
  let connSeq = 1;

  function onEvent(fn) {
    if (typeof fn === 'function') eventListeners.add(fn);
    return () => eventListeners.delete(fn);
  }

  function dropConn(conn, reason = 'Extensión desconectada') {
    if (clients.get(conn.id) === conn) clients.delete(conn.id);
    try { conn.socket.destroy(); } catch {}
    for (const [id, p] of conn.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
      conn.pending.delete(id);
    }
  }

  function handleUpgrade(req, socket, panelToken) {
    try {
      const urlObj = new URL(req.url, 'http://127.0.0.1:4322');
      if (urlObj.pathname !== '/ws/ext') return false;
      const addr = req.socket?.remoteAddress || '';
      const token = urlObj.searchParams.get('token') || req.headers['x-corvy-token'] || '';
      if (!isLoopbackAddr(addr) || !panelToken || !safeEq(token, panelToken)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return true;
      }
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return true;
      }
      const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
      socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n'
      ].join('\r\n'));

      const rawClientId = urlObj.searchParams.get('clientId');
      const clientId = rawClientId ? String(rawClientId).slice(0, 64) : `sock-${connSeq++}`;
      const prev = rawClientId ? clients.get(clientId) : null;
      if (prev) dropConn(prev, 'Reconexión del mismo navegador');

      const conn = {
        id: clientId,
        socket,
        browser: String(urlObj.searchParams.get('browser') || 'Chromium'),
        connectedAt: new Date().toISOString(),
        lastSeen: Date.now(),
        activeTab: null,
        pending: new Map()
      };
      clients.set(clientId, conn);

      let acc = Buffer.alloc(0);
      let partial = null; // mensaje de texto dividido en varios frames (FIN=0 + continuaciones)
      socket.on('data', (chunk) => {
        acc = Buffer.concat([acc, chunk]);
        const { frames, rest } = parseFrames(acc);
        acc = rest;
        for (const f of frames) {
          conn.lastSeen = Date.now();
          if (f.opcode === 0x8) { dropConn(conn, 'Extensión cerrada'); return; }
          if (f.opcode === 0x9) { try { socket.write(encodeFrame(0xA, f.payload)); } catch {} continue; }
          let text = null;
          if (f.opcode === 0x1 && f.fin) text = f.payload;
          else if (f.opcode === 0x1) { partial = [f.payload]; continue; }
          else if (f.opcode === 0x0 && partial) {
            partial.push(f.payload);
            if (!f.fin) continue;
            text = Buffer.concat(partial);
            partial = null;
          }
          if (text) {
            let msg;
            try { msg = JSON.parse(text.toString('utf8')); } catch { continue; }
            if (msg.type === 'hello' || msg.type === 'ping') {
              if (msg.browser) conn.browser = String(msg.browser);
              if (msg.activeTab) {
                conn.activeTab = msg.activeTab;
                if (msg.activeTab.id) tabOwner.set(msg.activeTab.id, conn.id);
              }
              try { socket.write(encodeFrame(0x1, JSON.stringify({ type: 'pong', t: Date.now() }))); } catch {}
            } else if (msg.type === 'event' && msg.event) {
              for (const fn of eventListeners) {
                try { fn(msg.event, msg.data || {}, conn); } catch {}
              }
            } else if (msg.type === 'res' && msg.id && conn.pending.has(msg.id)) {
              const p = conn.pending.get(msg.id);
              conn.pending.delete(msg.id);
              clearTimeout(p.timer);
              if (msg.ok) p.resolve(msg.data);
              else p.reject(new Error(msg.error || 'Error en la extensión'));
            }
          }
        }
      });

      const onClose = () => dropConn(conn, 'Conexión cerrada');
      socket.on('close', onClose);
      socket.on('error', onClose);
      return true;
    } catch {
      try { socket.destroy(); } catch {}
      return true;
    }
  }

  function execOn(conn, action, params = {}, timeoutMs = 20000) {
    const id = `b${seq++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        reject(new Error(`Tiempo agotado esperando respuesta de ${conn.browser} (${action})`));
      }, timeoutMs);
      conn.pending.set(id, { resolve, reject, timer });
      try {
        conn.socket.write(encodeFrame(0x1, JSON.stringify({ type: 'req', id, action, params })));
      } catch (e) {
        clearTimeout(timer);
        conn.pending.delete(id);
        reject(e);
      }
    }).then((res) => {
      if (res && typeof res === 'object') {
        if (res.id) tabOwner.set(res.id, conn.id);
        if (res.tabId) tabOwner.set(res.tabId, conn.id);
      }
      return res;
    });
  }

  function pickConn(params = {}) {
    const list = [...clients.values()];
    if (!list.length) return null;
    if (params.browser) {
      const b = String(params.browser).toLowerCase();
      const hit = list.find((c) => c.browser.toLowerCase().includes(b));
      if (hit) return hit;
    }
    if (params.tabId && tabOwner.has(Number(params.tabId))) {
      const owner = clients.get(tabOwner.get(Number(params.tabId)));
      if (owner) return owner;
    }
    return list.sort((a, b) => b.lastSeen - a.lastSeen)[0];
  }

  let launchingPromise = null;
  async function launchBrowser(initialUrl) {
    if (clients.size) return { ok: true, alreadyConnected: true };
    if (launchingPromise) return launchingPromise;
    const exe = findBrowserExe();
    if (!exe) throw new Error('No encontré Brave, Chrome ni Edge instalado.');
    launchingPromise = (async () => {
      try {
        const args = initialUrl ? [initialUrl] : [];
        const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
        child.unref();
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          if (clients.size > 0) return { ok: true, launched: path.basename(exe) };
          await new Promise((r) => setTimeout(r, 250));
        }
        return { ok: clients.size > 0, launched: path.basename(exe) };
      } finally {
        launchingPromise = null;
      }
    })();
    return launchingPromise;
  }

  async function exec(action, params = {}, timeoutMs = 20000) {
    if (!clients.size) {
      await launchBrowser().catch(() => {});
    }
    if (!clients.size) {
      throw new Error('Abrí el navegador pero la extensión de Corvy aún no conectó. Verifica que esté activa en Brave/Chrome.');
    }
    if (action === 'tabs' && !params.browser) {
      const all = await Promise.all([...clients.values()].map(async (conn) => {
        try {
          const rows = await execOn(conn, 'tabs', params, timeoutMs);
          for (const t of rows || []) { if (t.id) tabOwner.set(t.id, conn.id); t.browser = conn.browser; }
          return rows || [];
        } catch { return []; }
      }));
      return all.flat();
    }
    const conn = pickConn(params);
    if (!conn) throw new Error('No hay navegador conectado.');
    return execOn(conn, action, params, timeoutMs);
  }

  // La extensión manda ping cada ~30 s. Si el PC suspendió o Chrome se cerró de golpe no llega el cierre TCP:
  // sin esto el navegador figuraría conectado para siempre y cada acción esperaría 20 s hasta el timeout.
  function reapStale(now = Date.now(), maxIdleMs = 95000) {
    for (const conn of [...clients.values()]) {
      if (now - conn.lastSeen > maxIdleMs) dropConn(conn, 'Sin señal de la extensión');
    }
  }
  setInterval(() => reapStale(), 30000).unref();

  function status() {
    const list = [...clients.values()];
    const latest = list.sort((a, b) => b.lastSeen - a.lastSeen)[0] || null;
    return {
      connected: list.length > 0,
      browser: latest?.browser || null,
      browsers: list.map((c) => ({ id: c.id, browser: c.browser, connectedAt: c.connectedAt, activeTab: c.activeTab })),
      connectedAt: latest?.connectedAt || null,
      activeTab: latest?.activeTab || null
    };
  }

  return { handleUpgrade, exec, status, reapStale, launchBrowser, findBrowserExe, onEvent, SENSITIVE_HOST_RE };
}

module.exports = { createBrowserBridge, encodeFrame, parseFrames, findBrowserExe, SENSITIVE_HOST_RE };

if (require.main === module) {
  const assert = require('assert');
  const EventEmitter = require('events');
  const raw = encodeFrame(0x1, JSON.stringify({ type: 'ping' }));
  const parsed = parseFrames(raw);
  assert.strictEqual(parsed.frames.length, 1);
  assert.strictEqual(parsed.frames[0].opcode, 0x1);
  assert.deepStrictEqual(JSON.parse(parsed.frames[0].payload.toString('utf8')), { type: 'ping' });

  const big = 'x'.repeat(300);
  assert.strictEqual(parseFrames(encodeFrame(0x1, big)).frames[0].payload.toString('utf8'), big);

  const msg = Buffer.from('hola');
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(msg.map((b, i) => b ^ mask[i & 3]));
  const clientFrame = Buffer.concat([Buffer.from([0x81, 0x80 | msg.length]), mask, masked]);
  assert.strictEqual(parseFrames(clientFrame).frames[0].payload.toString('utf8'), 'hola');

  const br = createBrowserBridge();
  assert.strictEqual(br.status().connected, false);
  // Verifica que dos navegadores distintos (Chrome + Brave) convivan sin expulsarse
  const mkSock = () => Object.assign(new EventEmitter(), { remoteAddress: '127.0.0.1', write() {}, destroy() {} });
  const req1 = { url: '/ws/ext?token=tok&browser=Chrome&clientId=c1', headers: { 'sec-websocket-key': 'abc' }, socket: { remoteAddress: '127.0.0.1' } };
  const req2 = { url: '/ws/ext?token=tok&browser=Brave&clientId=c2', headers: { 'sec-websocket-key': 'def' }, socket: { remoteAddress: '127.0.0.1' } };
  const sock1 = mkSock();
  br.handleUpgrade(req1, sock1, 'tok');
  br.handleUpgrade(req2, mkSock(), 'tok');
  assert.strictEqual(br.status().browsers.length, 2);

  // Mensaje dividido en 2 frames (FIN=0 + continuación) desde el cliente, con máscara.
  const frag = (b1, text) => {
    const p = Buffer.from(text);
    return Buffer.concat([Buffer.from([b1, 0x80 | p.length]), mask, Buffer.from(p.map((b, i) => b ^ mask[i & 3]))]);
  };
  const fr = parseFrames(Buffer.concat([frag(0x01, '{"type":'), frag(0x80, '"ping"}')])).frames;
  assert.deepStrictEqual(fr.map((f) => [f.fin, f.opcode]), [[false, 1], [true, 0]]);
  let pongs = 0;
  sock1.write = (buf) => { if (parseFrames(buf).frames[0]?.payload.toString().includes('pong')) pongs += 1; };
  sock1.emit('data', Buffer.concat([frag(0x01, '{"type":'), frag(0x80, '"ping"}')]));
  assert.strictEqual(pongs, 1, 'arma el mensaje fragmentado y responde');

  // Una conexión sin señal por más de 95 s se descarta; la activa sigue.
  br.reapStale(Date.now() + 96000);
  assert.strictEqual(br.status().connected, false, 'descarta las conexiones mudas');
  console.log('OK browser-bridge.js');
}
