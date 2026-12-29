/**
 * Corvy — Registro, cola de comandos, tokens aislados y transferencias para nodos Mini-Corvy.
 * Unilateral: el agente remoto solo recibe un agentToken limitado a /api/mini/agent/*,
 * nunca el panelToken del corvyOS principal.
 * Autotest: node src/server/mini.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const ONLINE_TTL_MS = 25 * 1000;
const MAX_COMMANDS_PER_NODE = 50;
const MAX_RESULTS_PER_NODE = 15;
const TRANSFER_TTL_MS = 2 * 60 * 60 * 1000;
const VALID_TYPES = new Set([
  'run_profile', 'shell', 'open_url', 'status', 'stop', 'notify', 'receive_file',
  'mouse_move', 'mouse_click', 'mouse_drag', 'mouse_scroll', 'cursor_pos', 'key_type', 'key_press', 'ui_snapshot', 'screenshot',
  'windows_list', 'window_focus', 'window_close', 'window_move', 'remote_tunnel',
  'clipboard_get', 'clipboard_set', 'media_key', 'power', 'browser', 'pc',
  'stream_start', 'stream_stop',
]);

function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function sanitizeFilename(name, fallback = 'archivo') {
  const base = path.basename(String(name || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return (base && base !== '.' && base !== '..') ? base.slice(0, 140) : fallback;
}

function sanitizeRelPath(relPath) {
  const raw = String(relPath || '').replace(/\\/g, '/').trim();
  if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new Error('Ruta relativa inválida.');
  }
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) throw new Error('Ruta relativa vacía.');
  const clean = parts.map((p) => {
    if (p === '.' || p === '..') throw new Error('Ruta relativa no permitida.');
    const s = p.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    if (!s || s === '.' || s === '..') throw new Error('Nombre de archivo inválido.');
    return s.slice(0, 120);
  });
  return clean.join('/');
}

function zipDirectory(srcDir, outZipPath) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
    if (fs.existsSync(outZipPath)) fs.unlinkSync(outZipPath);
    const script = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$src = ${JSON.stringify(path.resolve(srcDir))}`,
      `$dst = ${JSON.stringify(path.resolve(outZipPath))}`,
      '[System.IO.Compression.ZipFile]::CreateFromDirectory($src, $dst, [System.IO.Compression.CompressionLevel]::Optimal, $false)',
    ].join('; ');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 60000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'Error al comprimir ZIP').trim()));
        resolve(outZipPath);
      }
    );
  });
}

function getOrCreateAgentToken(dataDir) {
  const authFile = path.join(dataDir, 'mini-auth.json');
  try {
    if (fs.existsSync(authFile)) {
      const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
      if (parsed.agentToken && String(parsed.agentToken).length >= 32) {
        return String(parsed.agentToken);
      }
    }
  } catch {}
  const agentToken = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  writeFileAtomic(authFile, JSON.stringify({ agentToken, createdAt: Date.now() }, null, 2), { encoding: 'utf8', mode: 0o600 });
  return agentToken;
}

function isValidAgentToken(candidate, dataDir) {
  if (!candidate) return false;
  const expected = getOrCreateAgentToken(dataDir);
  return safeEq(String(candidate).trim(), expected);
}

function createMiniRegistry() {
  const nodes = new Map();
  const invites = new Map();
  const transfers = new Map();
  const batches = new Map();

  function cleanId(id) {
    return String(id || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
  }

  function formatNode(n, now = Date.now()) {
    return {
      id: n.id,
      name: n.name,
      hostname: n.hostname,
      user: n.user,
      os: n.os,
      profile: n.profile,
      tailscaleIp: n.tailscaleIp || null,
      remoteUrl: n.remoteUrl || null,
      extConnected: !!n.extConnected,
      browsers: Array.isArray(n.browsers) ? n.browsers : [],
      status: n.status || 'ready',
      stats: n.stats || null,
      lastSeen: n.lastSeen,
      online: (now - n.lastSeen) <= ONLINE_TTL_MS,
      pendingCount: n.queue.length,
      results: n.results.slice(-5).reverse(),
    };
  }

  function heartbeat(info = {}) {
    const id = cleanId(info.id || info.hostname);
    if (!id) throw new Error('Falta id o hostname del nodo Mini-Corvy.');
    const now = Date.now();
    let node = nodes.get(id);
    if (!node) {
      node = {
        id,
        name: String(info.name || info.hostname || id).slice(0, 48),
        hostname: String(info.hostname || id).slice(0, 48),
        user: String(info.user || '').slice(0, 48),
        os: String(info.os || 'Windows').slice(0, 48),
        profile: String(info.profile || 'agente').slice(0, 32),
        tailscaleIp: info.tailscaleIp ? String(info.tailscaleIp).slice(0, 45) : null,
        remoteUrl: info.remoteUrl ? String(info.remoteUrl).slice(0, 200) : null,
        extConnected: !!info.extConnected,
        browsers: Array.isArray(info.browsers) ? info.browsers.slice(0, 8).map((b) => String(b).slice(0, 32)) : [],
        status: String(info.status || 'ready').slice(0, 120),
        stats: info.stats && typeof info.stats === 'object' ? {
          cpu: Number.isFinite(Number(info.stats.cpu)) ? Math.round(Number(info.stats.cpu)) : null,
          ramUsedGb: Number.isFinite(Number(info.stats.ramUsedGb)) ? Number(Number(info.stats.ramUsedGb).toFixed(1)) : null,
          ramTotalGb: Number.isFinite(Number(info.stats.ramTotalGb)) ? Number(Number(info.stats.ramTotalGb).toFixed(1)) : null,
          diskFreeGb: Number.isFinite(Number(info.stats.diskFreeGb)) ? Math.round(Number(info.stats.diskFreeGb)) : null,
          tempC: Number.isFinite(Number(info.stats.tempC)) ? Math.round(Number(info.stats.tempC)) : null,
        } : null,
        lastSeen: now,
        queue: [],
        results: [],
      };
      nodes.set(id, node);
    } else {
      if (info.name) node.name = String(info.name).slice(0, 48);
      if (info.hostname) node.hostname = String(info.hostname).slice(0, 48);
      if (info.user) node.user = String(info.user).slice(0, 48);
      if (info.os) node.os = String(info.os).slice(0, 48);
      if (info.profile) node.profile = String(info.profile).slice(0, 32);
      if (info.tailscaleIp !== undefined) node.tailscaleIp = info.tailscaleIp ? String(info.tailscaleIp).slice(0, 45) : null;
      if (info.remoteUrl !== undefined) node.remoteUrl = info.remoteUrl ? String(info.remoteUrl).slice(0, 200) : null;
      if (info.extConnected !== undefined) node.extConnected = !!info.extConnected;
      if (Array.isArray(info.browsers)) node.browsers = info.browsers.slice(0, 8).map((b) => String(b).slice(0, 32));
      if (info.status) node.status = String(info.status).slice(0, 120);
      if (info.stats && typeof info.stats === 'object') {
        node.stats = {
          cpu: Number.isFinite(Number(info.stats.cpu)) ? Math.round(Number(info.stats.cpu)) : null,
          ramUsedGb: Number.isFinite(Number(info.stats.ramUsedGb)) ? Number(Number(info.stats.ramUsedGb).toFixed(1)) : null,
          ramTotalGb: Number.isFinite(Number(info.stats.ramTotalGb)) ? Number(Number(info.stats.ramTotalGb).toFixed(1)) : null,
          diskFreeGb: Number.isFinite(Number(info.stats.diskFreeGb)) ? Math.round(Number(info.stats.diskFreeGb)) : null,
          tempC: Number.isFinite(Number(info.stats.tempC)) ? Math.round(Number(info.stats.tempC)) : null,
        };
      }
      node.lastSeen = now;
    }
    const commands = node.queue.splice(0, node.queue.length);
    return { node: formatNode(node, now), commands };
  }

  function enqueue(nodeId, cmd = {}) {
    const id = cleanId(nodeId);
    const node = nodes.get(id);
    if (!node) throw new Error('Ese nodo Mini-Corvy no está conectado.');
    const type = String(cmd.type || '').trim();
    if (!VALID_TYPES.has(type)) {
      throw new Error('Tipo de comando no válido.');
    }
    const item = {
      id: crypto.randomBytes(6).toString('hex'),
      type,
      payload: cmd.payload && typeof cmd.payload === 'object' ? cmd.payload : {},
      createdAt: Date.now(),
    };
    node.queue.push(item);
    if (node.queue.length > MAX_COMMANDS_PER_NODE) {
      node.queue.splice(0, node.queue.length - MAX_COMMANDS_PER_NODE);
    }
    return item;
  }

  function reportResult(nodeId, cmdId, res = {}) {
    const id = cleanId(nodeId);
    const node = nodes.get(id);
    if (!node) throw new Error('Nodo no encontrado.');
    const entry = {
      cmdId: String(cmdId || ''),
      type: String(res.type || ''),
      ok: res.ok !== false,
      message: String(res.message || '').slice(0, 600),
      stdout: String(res.stdout || '').slice(0, 8000),
      stderr: String(res.stderr || '').slice(0, 1000),
      data: res.data && typeof res.data === 'object' ? res.data : undefined,
      finishedAt: Date.now(),
    };
    node.results.push(entry);
    if (node.results.length > MAX_RESULTS_PER_NODE) {
      node.results.splice(0, node.results.length - MAX_RESULTS_PER_NODE);
    }
    if (res.profile) node.profile = String(res.profile).slice(0, 32);
    if (res.status) node.status = String(res.status).slice(0, 120);
    node.lastSeen = Date.now();
    return entry;
  }

  function getResult(nodeId, cmdId) {
    const id = cleanId(nodeId);
    const node = nodes.get(id);
    if (!node) return null;
    return node.results.find((r) => r.cmdId === String(cmdId || '')) || null;
  }

  async function waitForResult(nodeId, cmdId, timeoutMs = 15000) {
    const deadline = Date.now() + Math.max(500, Math.min(30000, Number(timeoutMs) || 15000));
    while (Date.now() < deadline) {
      const found = getResult(nodeId, cmdId);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 250));
    }
    return null;
  }

  function saveScreenshot(capturesDir, nodeId, _cmdId, buffer) {
    const id = cleanId(nodeId) || 'nodo';
    fs.mkdirSync(capturesDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `mini-${id}-${stamp}.png`;
    const filePath = path.join(capturesDir, filename);
    fs.writeFileSync(filePath, buffer);
    return { filename, path: filePath, size: buffer.length };
  }

  function list(now = Date.now()) {
    return Array.from(nodes.values())
      .map((n) => formatNode(n, now))
      .sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen);
  }

  function remove(nodeId) {
    const id = cleanId(nodeId);
    if (!nodes.delete(id)) throw new Error('Nodo no encontrado.');
  }

  function createInvite(ttlMinutes = 30, now = Date.now()) {
    for (const [k, v] of invites.entries()) {
      if (v.expiresAt <= now) invites.delete(k);
    }
    const mins = Math.max(5, Math.min(1440, Number(ttlMinutes) || 30));
    const token = crypto.randomBytes(24).toString('hex');
    const entry = { token, createdAt: now, expiresAt: now + mins * 60 * 1000, ttlMinutes: mins };
    invites.set(token, entry);
    return entry;
  }

  function verifyInvite(token, now = Date.now()) {
    const t = String(token || '').trim();
    if (!t) return null;
    const entry = invites.get(t);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      invites.delete(t);
      return null;
    }
    return entry;
  }

  function cleanupTransfers(now = Date.now()) {
    for (const [id, tr] of transfers.entries()) {
      if (tr.expiresAt <= now) {
        try { if (tr.filePath && fs.existsSync(tr.filePath)) fs.unlinkSync(tr.filePath); } catch {}
        transfers.delete(id);
      }
    }
    for (const [id, b] of batches.entries()) {
      if (b.expiresAt <= now) {
        try { if (b.dir && fs.existsSync(b.dir)) fs.rmSync(b.dir, { recursive: true, force: true }); } catch {}
        batches.delete(id);
      }
    }
  }

  function stageFile(stagingDir, nodeId, { filename, buffer, extract = false, open = false }) {
    cleanupTransfers();
    const id = cleanId(nodeId);
    if (!nodes.has(id)) throw new Error('Ese nodo Mini-Corvy no está conectado.');
    const safeName = sanitizeFilename(filename, `archivo-${Date.now()}`);
    const transferId = crypto.randomBytes(12).toString('hex');
    fs.mkdirSync(stagingDir, { recursive: true });
    const filePath = path.join(stagingDir, `${transferId}-${safeName}`);
    fs.writeFileSync(filePath, buffer);
    const tr = {
      id: transferId,
      nodeId: id,
      filename: safeName,
      filePath,
      size: buffer.length,
      extract: !!extract,
      open: !!open,
      expiresAt: Date.now() + TRANSFER_TTL_MS,
    };
    transfers.set(transferId, tr);
    return tr;
  }

  function createBatch(stagingDir, nodeId, folderName = 'proyecto') {
    cleanupTransfers();
    const id = cleanId(nodeId);
    if (!nodes.has(id)) throw new Error('Ese nodo Mini-Corvy no está conectado.');
    const batchId = crypto.randomBytes(10).toString('hex');
    const dir = path.join(stagingDir, `batch-${batchId}`);
    fs.mkdirSync(dir, { recursive: true });
    const batch = {
      id: batchId,
      nodeId: id,
      folderName: sanitizeFilename(folderName, 'proyecto'),
      dir,
      files: 0,
      bytes: 0,
      expiresAt: Date.now() + TRANSFER_TTL_MS,
    };
    batches.set(batchId, batch);
    return batch;
  }

  function addBatchFile(batchId, relPath, buffer) {
    const batch = batches.get(String(batchId || ''));
    if (!batch) throw new Error('Lote de carpeta no encontrado o expirado.');
    const cleanRel = sanitizeRelPath(relPath);
    const dest = path.resolve(batch.dir, cleanRel);
    const base = path.resolve(batch.dir);
    if (!dest.startsWith(base + path.sep)) throw new Error('Ruta fuera de la carpeta.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
    batch.files += 1;
    batch.bytes += buffer.length;
    return { relPath: cleanRel, files: batch.files, bytes: batch.bytes };
  }

  async function commitBatch(stagingDir, batchId, { open = false } = {}) {
    const batch = batches.get(String(batchId || ''));
    if (!batch) throw new Error('Lote de carpeta no encontrado o expirado.');
    if (!batch.files) throw new Error('La carpeta está vacía.');
    const transferId = crypto.randomBytes(12).toString('hex');
    const zipName = `${batch.folderName}.zip`;
    const zipPath = path.join(stagingDir, `${transferId}-${zipName}`);
    await zipDirectory(batch.dir, zipPath);
    try { fs.rmSync(batch.dir, { recursive: true, force: true }); } catch {}
    batches.delete(batch.id);
    const stat = fs.statSync(zipPath);
    const tr = {
      id: transferId,
      nodeId: batch.nodeId,
      filename: zipName,
      filePath: zipPath,
      size: stat.size,
      extract: true,
      folderName: batch.folderName,
      open: !!open,
      expiresAt: Date.now() + TRANSFER_TTL_MS,
    };
    transfers.set(transferId, tr);
    return tr;
  }

  function getTransfer(transferId) {
    cleanupTransfers();
    const tr = transfers.get(String(transferId || ''));
    if (!tr || !fs.existsSync(tr.filePath)) return null;
    return tr;
  }

  const activeStreams = new Map();

  function getOrCreateStream(nodeId) {
    const id = cleanId(nodeId);
    let st = activeStreams.get(id);
    if (!st) {
      st = { clients: new Set(), lastFrame: null, updatedAt: 0 };
      activeStreams.set(id, st);
    }
    return st;
  }

  function writeMjpegFrame(res, frameBuf) {
    const header = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frameBuf.length}\r\n\r\n`;
    res.write(header);
    res.write(frameBuf);
    res.write('\r\n');
  }

  function pushStreamFrame(nodeId, frameBuf) {
    if (!frameBuf || !frameBuf.length) return;
    const st = getOrCreateStream(nodeId);
    st.lastFrame = frameBuf;
    st.updatedAt = Date.now();
    for (const res of st.clients) {
      try {
        if (res.writableEnded || res.destroyed) {
          st.clients.delete(res);
          continue;
        }
        writeMjpegFrame(res, frameBuf);
      } catch {
        st.clients.delete(res);
      }
    }
  }

  function subscribeStream(nodeId, res) {
    const st = getOrCreateStream(nodeId);
    st.clients.add(res);
    if (st.lastFrame) {
      try { writeMjpegFrame(res, st.lastFrame); } catch {}
    }
    const cleanup = () => st.clients.delete(res);
    res.on('close', cleanup);
    res.on('error', cleanup);
    return () => st.clients.delete(res);
  }

  function getStreamStatus(nodeId) {
    const st = activeStreams.get(cleanId(nodeId));
    return {
      active: !!(st && Date.now() - st.updatedAt < 5000),
      clients: st ? st.clients.size : 0,
      updatedAt: st ? st.updatedAt : 0,
    };
  }

  return {
    heartbeat,
    enqueue,
    reportResult,
    getResult,
    waitForResult,
    saveScreenshot,
    list,
    remove,
    createInvite,
    verifyInvite,
    stageFile,
    createBatch,
    addBatchFile,
    commitBatch,
    getTransfer,
    pushStreamFrame,
    subscribeStream,
    getStreamStatus,
  };
}

const registry = createMiniRegistry();
module.exports = {
  ...registry,
  createMiniRegistry,
  ONLINE_TTL_MS,
  getOrCreateAgentToken,
  isValidAgentToken,
  sanitizeFilename,
  sanitizeRelPath,
  zipDirectory,
};

if (require.main === module) {
  const assert = require('assert');
  (async () => {
    const m = createMiniRegistry();
    const hb1 = m.heartbeat({ id: 'kiosco-1', hostname: 'PC-REMOTO-1', profile: 'remoto', tailscaleIp: '100.64.0.9', remoteUrl: 'http://100.64.0.9:4329', extConnected: true, browsers: ['Brave'] });
    assert.strictEqual(hb1.node.online, true);
    assert.strictEqual(hb1.node.extConnected, true);
    assert.strictEqual(hb1.node.remoteUrl, 'http://100.64.0.9:4329');
    assert.deepStrictEqual(hb1.node.browsers, ['Brave']);
    assert.strictEqual(hb1.commands.length, 0);

    const cmd = m.enqueue('kiosco-1', { type: 'run_profile', payload: { profile: 'presentacion' } });
    assert.ok(cmd.id);
    const nCmd = m.enqueue('kiosco-1', { type: 'notify', payload: { title: 'Hola', message: 'Prueba en pantalla' } });
    assert.strictEqual(nCmd.type, 'notify');
    const bCmd = m.enqueue('kiosco-1', { type: 'browser', payload: { action: 'tabs' } });
    assert.strictEqual(bCmd.type, 'browser');
    const tCmd = m.enqueue('kiosco-1', { type: 'remote_tunnel', payload: {} });
    assert.strictEqual(tCmd.type, 'remote_tunnel');

    const hb2 = m.heartbeat({ id: 'kiosco-1' });
    assert.strictEqual(hb2.commands.length, 4);

    m.reportResult('kiosco-1', cmd.id, { ok: true, message: 'Perfil aplicado', profile: 'presentacion' });
    assert.strictEqual(m.list()[0].profile, 'presentacion');

    assert.throws(() => m.enqueue('inexistente', { type: 'status' }), /no está conectado/);
    assert.throws(() => m.enqueue('kiosco-1', { type: 'hack' }), /no válido/);

    // Tokens & invites
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-mini-test-'));
    try {
      const tok = getOrCreateAgentToken(tmpDir);
      assert.strictEqual(isValidAgentToken(tok, tmpDir), true);
      assert.strictEqual(isValidAgentToken('otro-token', tmpDir), false);

      const inv = m.createInvite(30, 1000);
      assert.ok(m.verifyInvite(inv.token, 2000));
      assert.strictEqual(m.verifyInvite(inv.token, inv.expiresAt + 1), null);

      assert.strictEqual(sanitizeRelPath('src\\App.vue'), 'src/App.vue');
      assert.throws(() => sanitizeRelPath('../secreto.txt'));
      assert.throws(() => sanitizeRelPath('C:/Windows/win.ini'));

      const tr = m.stageFile(tmpDir, 'kiosco-1', { filename: 'expo.pptx', buffer: Buffer.from('ppt-data'), open: true });
      assert.strictEqual(m.getTransfer(tr.id).filename, 'expo.pptx');
      assert.strictEqual(m.getTransfer(tr.id).open, true);

      const batch = m.createBatch(tmpDir, 'kiosco-1', 'mi-web');
      m.addBatchFile(batch.id, 'index.html', Buffer.from('<h1>Hola</h1>'));
      const bTr = await m.commitBatch(tmpDir, batch.id);
      assert.strictEqual(bTr.extract, true);
      assert.ok(fs.existsSync(bTr.filePath));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    m.remove('kiosco-1');
    assert.strictEqual(m.list().length, 0);
    console.log('OK mini.js');
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
