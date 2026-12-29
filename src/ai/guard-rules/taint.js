/**
 * Corvy — Guardia: recuerda si en este turno el agente ya leyó contenido ajeno (correo, web, chat).
 * La guardia corre como un proceso nuevo por herramienta, así que la marca vive en data/guard-taint.json,
 * con la huella del pedido (nunca su texto) y caducidad de 2 horas.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../../lib/atomic-write');

let FILE = path.join(__dirname, '..', '..', '..', 'data', 'guard-taint.json');
const TTL_MS = 2 * 3600 * 1000;
const SOURCES = /browser-ctl(?:\.js)?["']?\s[^;|\n]*\b(?:snapshot|text|query|wa-chat|wa-unread|wa-audios|screenshot|open)\b|\bgmail\.(?:unread|search|read)\b|\bscrape\.js\b|\b(?:curl|wget|irm|iwr|Invoke-WebRequest|Invoke-RestMethod)\b[^;\n]*https?:\/\/(?!127\.0\.0\.1|localhost)/i;
const SOURCE_TOOLS = /read_url|web_?fetch|web_?search|search_web|read_(?:email|message|thread)|get_(?:thread|message)/i;

const key = (order) => crypto.createHash('sha1').update(String(order || '')).digest('hex').slice(0, 16);
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };

const readsForeign = (toolName, text) => SOURCES.test(text) || SOURCE_TOOLS.test(toolName || '');
const isTainted = (order, now = Date.now()) => now - (load()[key(order)] || 0) < TTL_MS;

function mark(order, now = Date.now()) {
  const fresh = Object.fromEntries(Object.entries(load()).filter(([, t]) => now - t < TTL_MS));
  fresh[key(order)] = now;
  try { writeFileAtomic(FILE, JSON.stringify(fresh)); } catch {}
}

module.exports = { readsForeign, isTainted, mark, _setFile: (f) => { FILE = f; } };
