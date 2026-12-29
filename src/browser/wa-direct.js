#!/usr/bin/env node
/**
 * Corvy — Canal WhatsApp independiente del navegador (Baileys en segundo plano).
 * Permite leer mensajes, transcribir notas de voz y enviar texto/archivos sin abrir Brave ni robar foco.
 * La sesión se guarda en data/wa-session/ (excluida de git).
 *
 * Autotest: node src/browser/wa-direct.js selftest
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const { pickChat, sameChat } = require('./wa-match');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SESSION_DIR = path.join(DATA_DIR, 'wa-session');
const CHATS_CACHE = path.join(DATA_DIR, 'wa-direct-chats.json');

const MIME_MAP = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg; codecs=opus',
  zip: 'application/zip'
};

function mimeFor(filePath) {
  const ext = path.extname(String(filePath || '')).replace(/^\./, '').toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

function loadChatsCache() {
  try {
    const raw = JSON.parse(fs.readFileSync(CHATS_CACHE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveChatsCache(map) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeFileAtomic(CHATS_CACHE, JSON.stringify(map, null, 2), 'utf8');
  } catch {}
}

let sock = null;
let state = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
let qrDataUrl = '';
let meInfo = null;
let lastError = '';
let reconnectTimer = null;
let chatIndex = loadChatsCache(); // jid -> { jid, name, isGroup, updatedAt }
const recentMessages = []; // últimos 40 mensajes entrantes
const listeners = new Set();

function rememberChat(jid, name) {
  if (!jid || !name) return;
  const prev = chatIndex[jid];
  if (prev && prev.name === name) return;
  chatIndex[jid] = { jid, name: String(name).trim(), isGroup: jid.endsWith('@g.us'), updatedAt: Date.now() };
  saveChatsCache(chatIndex);
}

function findChatJid(query, index = chatIndex) {
  const raw = String(query || '').trim();
  if (!raw) return null;
  if (/@(s\.whatsapp\.net|g\.us|lid)$/.test(raw)) return raw;
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length >= 8 && /^\+?[\d\s\-()]+$/.test(raw)) return `${digits}@s.whatsapp.net`;
  const list = Object.values(index || {});
  const pick = pickChat(list.map((c) => c.name), raw);
  if (pick.ambiguous) throw new Error(`"${raw}" calza con varios chats: ${pick.ambiguous.slice(0, 6).map((n) => `"${n}"`).join(', ')}.`);
  if (!pick.name) return null;
  // Una persona puede figurar dos veces (@lid y su teléfono); dos teléfonos o grupos con el mismo nombre sí son otra cosa.
  const same = list.filter((c) => sameChat(c.name, pick.name));
  const real = same.filter((c) => !c.jid.endsWith('@lid'));
  if (real.length > 1) throw new Error(`"${raw}" calza con varios chats que se llaman igual.`);
  return (real[0] || same[0]).jid;
}

function hasSavedSession() {
  return fs.existsSync(path.join(SESSION_DIR, 'creds.json'));
}

function status() {
  let installed = false;
  try { require.resolve('@whiskeysockets/baileys'); installed = true; } catch {}
  return {
    installed,
    state,
    hasSession: hasSavedSession(),
    qrDataUrl: state === 'qr' ? qrDataUrl : '',
    me: meInfo,
    chatsCount: Object.keys(chatIndex).length,
    lastError
  };
}

function onMessage(fn) {
  if (typeof fn === 'function') listeners.add(fn);
  return () => listeners.delete(fn);
}

async function syncGroups() {
  if (!sock || state !== 'connected') return;
  try {
    const groups = await sock.groupFetchAllParticipating();
    for (const [jid, g] of Object.entries(groups || {})) {
      if (g?.subject) rememberChat(jid, g.subject);
    }
  } catch {}
}

async function connect() {
  if (sock && (state === 'connected' || state === 'connecting' || state === 'qr')) return status();
  clearTimeout(reconnectTimer);
  lastError = '';
  state = 'connecting';
  qrDataUrl = '';

  try {
    const baileys = await import('@whiskeysockets/baileys');
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
    const QRCode = require('qrcode');

    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
    let version;
    try { ({ version } = await fetchLatestBaileysVersion()); } catch {}

    const silentLogger = {
      level: 'silent',
      trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
      child() { return silentLogger; }
    };

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: ['Corvy', 'Desktop', '1.2.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('chats.upsert', (chats) => {
      for (const c of chats || []) {
        if (c?.id && (c.name || c.subject)) rememberChat(c.id, c.name || c.subject);
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts || []) {
        if (c?.id && (c.name || c.notify)) rememberChat(c.id, c.name || c.notify);
      }
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        state = 'qr';
        try { qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 1 }); } catch { qrDataUrl = ''; }
      }
      if (connection === 'open') {
        state = 'connected';
        qrDataUrl = '';
        lastError = '';
        meInfo = sock?.user ? { id: sock.user.id, name: sock.user.name || '' } : null;
        syncGroups().catch(() => {});
      } else if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        sock = null;
        qrDataUrl = '';
        state = 'disconnected';
        if (loggedOut) {
          lastError = 'Sesión cerrada desde el teléfono. Vuelve a escanear el QR.';
          try { fs.rmSync(SESSION_DIR, { recursive: true, force: true }); } catch {}
        } else if (hasSavedSession()) {
          lastError = lastDisconnect?.error?.message || '';
          reconnectTimer = setTimeout(() => { connect().catch(() => {}); }, 6000);
          reconnectTimer.unref?.();
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages = [], type }) => {
      if (type !== 'notify') return;
      for (const msg of messages) {
        if (!msg?.message || msg.key?.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid === 'status@broadcast') continue;
        const chatName = chatIndex[jid]?.name || msg.pushName || jid.replace(/@.*/, '');
        if (msg.pushName && !jid.endsWith('@g.us')) rememberChat(jid, msg.pushName);
        const m = msg.message;
        const text = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.documentMessage?.caption || '';
        const hasAudio = Boolean(m.audioMessage);
        const hasImage = Boolean(m.imageMessage);
        const hasDocument = Boolean(m.documentMessage);
        const entry = {
          id: msg.key.id,
          jid,
          chatName,
          from: msg.pushName || chatName,
          text: String(text || '').trim(),
          hasAudio,
          hasImage,
          hasDocument,
          t: new Date().toISOString()
        };
        recentMessages.unshift(entry);
        if (recentMessages.length > 40) recentMessages.length = 40;
        for (const fn of listeners) {
          try { fn(entry, msg, sock); } catch {}
        }
      }
    });

    return status();
  } catch (e) {
    state = 'disconnected';
    lastError = e.message || String(e);
    sock = null;
    return status();
  }
}

async function disconnect({ logout = false } = {}) {
  clearTimeout(reconnectTimer);
  if (sock) {
    try { if (logout) await sock.logout(); } catch {}
    try { sock.end?.(); } catch {}
    sock = null;
  }
  state = 'disconnected';
  qrDataUrl = '';
  meInfo = null;
  if (logout) {
    try { fs.rmSync(SESSION_DIR, { recursive: true, force: true }); } catch {}
  }
  return status();
}

async function ensureChatJid(chatQuery) {
  let jid = findChatJid(chatQuery);
  if (!jid && state === 'connected') {
    await syncGroups();
    jid = findChatJid(chatQuery);
  }
  if (!jid) throw new Error(`No encontré el chat "${chatQuery}" en WhatsApp directo.`);
  return jid;
}

async function sendText(chatQuery, text) {
  if (!sock || state !== 'connected') throw new Error('WhatsApp directo no está conectado.');
  const jid = await ensureChatJid(chatQuery);
  await sock.sendMessage(jid, { text: String(text || '') });
  return { ok: true, jid, chat: chatIndex[jid]?.name || chatQuery };
}

async function sendFile(chatQuery, filePath, caption = '') {
  if (!sock || state !== 'connected') throw new Error('WhatsApp directo no está conectado.');
  const abs = path.resolve(String(filePath || ''));
  if (!fs.existsSync(abs)) throw new Error(`No existe el archivo: ${abs}`);
  const jid = await ensureChatJid(chatQuery);
  const fileName = path.basename(abs);
  const mimetype = mimeFor(abs);
  const buf = fs.readFileSync(abs);

  let payload;
  if (/^image\//.test(mimetype)) payload = { image: buf, mimetype, caption: caption || undefined };
  else if (/^video\//.test(mimetype)) payload = { video: buf, mimetype, caption: caption || undefined };
  else if (/^audio\//.test(mimetype)) payload = { audio: buf, mimetype, ptt: false };
  else payload = { document: buf, mimetype, fileName, caption: caption || undefined };

  await sock.sendMessage(jid, payload);
  return { ok: true, jid, chat: chatIndex[jid]?.name || chatQuery, fileName };
}

function getRecent(limit = 15) {
  return recentMessages.slice(0, limit);
}

function listChats() {
  return Object.values(chatIndex).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

module.exports = {
  status,
  hasSavedSession,
  connect,
  disconnect,
  findChatJid,
  sendText,
  sendFile,
  getRecent,
  listChats,
  onMessage,
  mimeFor
};

if (require.main === module) {
  const cmd = process.argv[2] || 'selftest';
  if (cmd === 'selftest') {
    const assert = require('assert');
    const idx = {
      '12345@g.us': { jid: '12345@g.us', name: 'oye ibai', isGroup: true },
      '56911112222@s.whatsapp.net': { jid: '56911112222@s.whatsapp.net', name: 'Claudio Pérez', isGroup: false }
    };
    assert.strictEqual(findChatJid('oye ibai', idx), '12345@g.us');
    assert.strictEqual(findChatJid('claudio', idx), '56911112222@s.whatsapp.net');
    assert.strictEqual(findChatJid('+56 9 1234 5678', idx), '56912345678@s.whatsapp.net');
    assert.strictEqual(findChatJid('a', idx), null, 'una letra no calza con cualquiera');
    idx['x@lid'] = { jid: 'x@lid', name: 'Claudio Pérez' };
    assert.strictEqual(findChatJid('claudio perez', idx), '56911112222@s.whatsapp.net');
    idx['2@g.us'] = { jid: '2@g.us', name: 'Claudio Soto' };
    assert.throws(() => findChatJid('claudio', idx), /varios/);
    assert.strictEqual(mimeFor('presentacion.pptx'), MIME_MAP.pptx);
    console.log('OK wa-direct.js');
  }
}
