#!/usr/bin/env node
/**
 * Corvy — CLI rápido para que la IA controle la extensión de navegador conectada a corvyOS.
 * Uso: node src/browser-ctl.js <acción> [args...]
 *   status | tabs | open <url> | focus <tabId> | close <tabId> | text [--find palabra] [--max N] (leer la página)
 *   snapshot [tabId] | click <refOrText> [tabId] | type <ref> <texto> [--enter] [--keep]
 *   select <ref> <valor> | scroll <down|up|top|bottom> [px] [tabId] | key <Enter|Escape|...> [ref]
 *   download <refOrUrl> [tabId] | screenshot [tabId] | vista <url|archivo.html> [--anchos 390,1280] | back | forward | reload
 *   open <url> [--new] (reutiliza la pestaña del sitio) | fullscreen [tabId] [--exit] | yt-videos [n] [--query texto]
 *   do "click c3" "type c5 texto" "key Enter" [--tab N] (varias acciones, un solo estado al final)
 *   fill "Etiqueta=valor" ... [--tab N] (llena un formulario por etiquetas; no lo envía)
 *   click/type/select/scroll/key/back/forward/reload imprimen el estado nuevo de la página (--no-state para omitirlo)
 *   wa-unread [n] | wa-chat <nombre> | wa-send <chat> <texto> (abre, verifica y envía en un paso) | wa-audios <n> [tabId] (baja las últimas n notas de voz del chat abierto)
 */
const fs = require('fs');
const path = require('path');
const waMatch = require('./wa-match');

const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };

/** Para mirar un archivo local: lo sirve solo en este PC, en un puerto libre y mientras dura la captura. null si es una URL. */
async function serveFile(target) {
  if (/^https?:/i.test(target)) return null;
  const file = path.resolve(/^file:/i.test(target) ? require('url').fileURLToPath(target) : target);
  if (!/\.html?$/i.test(file) || !fs.existsSync(file)) throw new Error(`No encontré la página ${file}`);
  const root = path.dirname(file);
  const server = require('http').createServer((req, res) => {
    let full = '';
    try { full = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch {}
    const type = MIME[path.extname(full).toLowerCase()];
    if (!type || !full.startsWith(root + path.sep)) { res.writeHead(404); return res.end(); }
    fs.readFile(full, (err, buf) => { res.writeHead(err ? 404 : 200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(err ? '' : buf); });
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/${encodeURIComponent(path.basename(file))}`, close: () => { server.close(); server.closeAllConnections(); } };
}

const RAW_ARGS = process.argv.slice(2);
let CLI_REMOTE_URL = '';
let CLI_REMOTE_TOKEN = '';
let FORCE_MINI = !!process.env.MINI_CORVY_URL;
let NO_STATE = false;
const CLI_ARGS = [];
for (const a of RAW_ARGS) {
  if (a === '--no-state') { NO_STATE = true; continue; }
  if (a === '--mini' || a === '--remote') { FORCE_MINI = true; continue; }
  if (a.startsWith('--remote=')) { FORCE_MINI = true; CLI_REMOTE_URL = a.slice(9).trim(); continue; }
  if (a.startsWith('--mini=')) { FORCE_MINI = true; CLI_REMOTE_URL = a.slice(7).trim(); continue; }
  if (a.startsWith('--token=')) { CLI_REMOTE_TOKEN = a.slice(8).trim(); continue; }
  CLI_ARGS.push(a);
}

const BASE = (process.env.CORVY_BASE_URL || 'http://127.0.0.1:4322').replace(/\/+$/, '');
const MINI_BASE = (CLI_REMOTE_URL || process.env.MINI_CORVY_URL || 'http://127.0.0.1:4329').replace(/\/+$/, '');
const TOKEN = process.env.CORVY_TOKEN || (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'config.json'), 'utf8')).panelToken || ''; } catch { return ''; }
})();
const MINI_TOKEN = CLI_REMOTE_TOKEN || process.env.MINI_CORVY_TOKEN || (() => {
  for (const p of [
    path.join(__dirname, '..', '..', 'data', 'mini-remote.json'),
    path.join(__dirname, '..', '..', 'mini-corvy', 'remote-auth.json'),
  ]) {
    try {
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (d.remoteToken) return String(d.remoteToken);
    } catch {}
  }
  return '';
})();

async function fetchJson(baseUrl, endpoint, method, body, token) {
  const opts = { method, headers: { 'x-corvy-token': token, 'x-mini-token': token } };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(`${baseUrl}${endpoint}`, opts);
  const d = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  if (!r.ok || d.ok === false) throw new Error(d.message || d.error || `HTTP ${r.status}`);
  return d;
}

async function call(endpoint, method = 'GET', body = null) {
  if (FORCE_MINI && endpoint.startsWith('/api/ext/')) {
    return fetchJson(MINI_BASE, endpoint, method, body, MINI_TOKEN);
  }
  try {
    return await fetchJson(BASE, endpoint, method, body, TOKEN);
  } catch (err) {
    // Si Corvy completo (:4322) no está activo, intenta el puente directo de Mini-Corvy (:4329) para /api/ext/*.
    const isConnErr = /fetch failed|ECONNREFUSED|ENOTFOUND/i.test(String(err?.message || err?.cause?.code || ''));
    if (isConnErr && !process.env.CORVY_BASE_URL && endpoint.startsWith('/api/ext/') && MINI_TOKEN) {
      return fetchJson(MINI_BASE, endpoint, method, body, MINI_TOKEN);
    }
    throw err;
  }
}

function parseTabArg(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

// WhatsApp sin pestaña, cargando o sin permiso de la extensión (pestaña en segundo plano): la abre al frente y
// reintenta una vez aquí, para que el modelo no lo resuelva a mano con tabs, snapshot y focus.
const WA_RETRY = /no hay pestaña|no encontr|cannot access contents|extension manifest/i;
async function waExec(action, params) {
  const run = () => call('/api/ext/exec', 'POST', { action, params }).then((r) => r.data || {}).catch((e) => ({ error: e.message }));
  let d = await run();
  if (d.error && WA_RETRY.test(d.error)) {
    await call('/api/ext/exec', 'POST', { action: 'open', params: { url: 'https://web.whatsapp.com', active: true, waitLoad: true } }).catch(() => {});
    await new Promise((res) => setTimeout(res, 4500));
    d = await run();
  }
  return d;
}

// Abre en WhatsApp Web el chat pedido y comprueba por el encabezado que sea ese; ante la duda no envía.
async function openWaChat(wanted, active) {
  const exec = (action, params) => call('/api/ext/exec', 'POST', { action, params }).then((r) => r.data || {}).catch((e) => ({ error: e.message }));
  const visible = async () => waMatch.pickChat(((await exec('wa_unread', { limit: 30 })).chats || []).map((c) => c.name), wanted);
  const tooMany = (p) => new Error(`NO_ENVIADO: "${wanted}" calza con varios chats: ${p.ambiguous.slice(0, 6).map((n) => `"${n}"`).join(', ')}. Pregunta al usuario cuál es.`);
  let d = {};
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      await exec('open', { url: 'https://web.whatsapp.com', active, waitLoad: true });
      await new Promise((res) => setTimeout(res, attempt > 1 ? 8000 : 4500));
    }
    const pick = await visible();
    if (pick.ambiguous) throw tooMany(pick);
    const name = pick.name || wanted;
    d = await exec('wa_chat', { name, limit: 40 });
    // No estaba a la vista: se buscó, y la lista ahora muestra los resultados.
    const found = pick.name ? pick : await visible();
    if (found.ambiguous) throw tooMany(found);
    if (!d.error && (pick.name ? waMatch.sameChat(d.chatTitle, name) : waMatch.pickChat([d.chatTitle], name).name)) {
      return { name: d.chatTitle, tabId: d.tabId, messages: d.messages || [] };
    }
  }
  throw new Error(`NO_ENVIADO: no pude abrir el chat "${wanted}" (abierto: "${d.chatTitle || d.error || 'ninguno'}"). No reintentes; dile al usuario.`);
}

// "Enviado" solo si el mensaje se ve en el chat: que se vacíe el cuadro o se cierre la vista previa no basta.
async function reportSent(chat, want, okText) {
  const read = () => call('/api/ext/exec', 'POST', { action: 'wa_chat', params: { tabId: chat.tabId, limit: 40 } }).then((r) => r.data || {});
  if (!await waMatch.confirmSent(read, chat.name, chat.messages, want, { tries: want.file ? 12 : 6 })) {
    throw new Error(`SIN_CONFIRMAR: lo mandé a "${chat.name}", pero no lo veo en el chat. No lo repitas (podría llegar dos veces): dile al usuario que lo revise.`);
  }
  console.log(okText);
}

// Si el canal directo no sabe a cuál de dos chats va, se detiene ahí: por la web podría elegir otro.
const stopIfAmbiguous = (e) => { if (/calza con varios/.test(e.message)) throw new Error(`NO_ENVIADO: ${e.message}`); };

// Marca en wa-unread qué chat trae una nota de voz ("Hans: 0:24") o un link, para elegir el chat sin abrirlos uno a uno.
function waPreviewTag(preview) {
  const p = String(preview || '');
  const tags = [];
  if (/(^|:\s*)\d{1,2}:\d{2}\s*$/.test(p)) tags.push('nota de voz');
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(cl|com|net|org|io|app)\b/i.test(p)) tags.push('link');
  return tags.length ? ` [${tags.join(', ')}]` : '';
}

// Acciones que cambian la página: tras ellas se imprime el estado nuevo (URL + elementos), así el modelo no gasta
// otra vuelta (5-30 s) en pedir `compact`. --no-state lo omite.
const ACTION_CMDS = new Set(['click', 'type', 'select', 'scroll', 'key']);
const STATE_CMDS = new Set([...ACTION_CMDS, 'back', 'forward', 'reload']);

function actionParams(cmd, args) {
  if (cmd === 'click') {
    const target = args[1] || '';
    const tabId = parseTabArg(args[2]);
    const params = /^[cw]\d+$/.test(target) ? { ref: target, tabId } : looksCss(target) ? { selector: target, tabId } : { text: target, tabId };
    if (args.includes('--confirm')) params.confirmed = true;
    return params;
  }
  if (cmd === 'type') {
    const flags = new Set(args.slice(1).filter((x) => x.startsWith('--')));
    const nonFlags = args.slice(1).filter((x) => !x.startsWith('--'));
    let tabId;
    // Los modelos suelen poner el tabId primero (type <tabId> <ref> <texto>), como en snapshot: se acepta igual.
    if (nonFlags.length > 2 && parseTabArg(nonFlags[0]) && /^[cw]\d+$/.test(nonFlags[1])) tabId = parseTabArg(nonFlags.shift());
    const ref = nonFlags.shift() || '';
    if (!tabId && nonFlags.length > 1 && parseTabArg(nonFlags[nonFlags.length - 1])) tabId = parseTabArg(nonFlags.pop());
    return { ...(looksCss(ref) ? { selector: ref } : { ref }), text: nonFlags.join(' '), tabId, pressEnter: flags.has('--enter'), clear: !flags.has('--keep'), confirmed: flags.has('--confirm') };
  }
  if (cmd === 'select') return { ref: args[1], value: args[2], tabId: parseTabArg(args[3]) };
  if (cmd === 'scroll') return { direction: args[1] || 'down', amount: Number(args[2]) || 600, tabId: parseTabArg(args[3]) };
  if (cmd === 'key') return { key: args[1] || 'Enter', ref: args[2] && /^c\d+$/.test(args[2]) ? args[2] : undefined, tabId: parseTabArg(args[2]) || parseTabArg(args[3]) };
  throw new Error(`Acción no válida: ${cmd}`);
}

const compactItems = (d, max = 35) => (d.interactive || []).slice(0, max).map((el) => ({
  ref: el.ref,
  tag: el.tag,
  type: el.type || undefined,
  role: el.role || undefined,
  label: String(el.label || '').slice(0, 80)
}));
function printCompact(d, max = 35) {
  console.log(`URL: ${d.url}\nTITULO: ${d.title}`);
  if (d.sensitive) console.log(`AVISO: Sitio sensible (${d.sensitive}).`);
  for (const el of compactItems(d, max)) console.log(`[${el.ref}] <${el.tag}${el.type ? ` type=${el.type}` : ''}> ${el.label}`);
}
async function readState(tabId, maxText = 600) {
  const r = await call('/api/ext/exec', 'POST', { action: 'snapshot', params: { tabId, maxText } });
  return r.data || {};
}
// Estado tras actuar. Si falla la lectura (la pestaña se cerró o navegó a una página interna), no rompe la acción.
async function printStateAfter(tabId) {
  if (NO_STATE) return;
  try {
    const d = await readState(tabId);
    console.log('--- ESTADO ACTUAL (no hace falta compact) ---');
    printCompact(d);
  } catch (e) {
    console.log(`(No pude leer el estado nuevo: ${e.message})`);
  }
}
function actionSummary(cmd, params, data) {
  const what = params.ref || (params.text && cmd === 'click' ? `"${params.text}"` : '') || params.key || params.direction || '';
  const extra = [];
  if (cmd === 'click' && data?.clicked) extra.push(`pulsé "${String(data.clicked).replace(/\s+/g, ' ').trim().slice(0, 60)}"`);
  if (data?.settledMs !== undefined) extra.push(`esperó ${data.settledMs} ms`);
  if (data?.sentVia) extra.push(`enviado por ${data.sentVia}`);
  return `OK ${cmd}${what ? ` ${what}` : ''}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

// "type c5 \"Ana Pérez\" --enter" -> ['type', 'c5', 'Ana Pérez', '--enter']
function splitStep(step) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(step)))) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

const normLabel = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[*:]+/g, ' ').replace(/\s+/g, ' ').trim();
// Campo de formulario por su etiqueta: exacta primero, luego que la contenga. Solo campos editables.
function findField(items, label) {
  const want = normLabel(label);
  const fields = items.filter((el) => ['input', 'textarea', 'select'].includes(el.tag) || el.type === 'contenteditable' || ['combobox', 'textbox', 'spinbutton'].includes(el.role));
  return fields.find((el) => normLabel(el.label) === want)
    || fields.find((el) => normLabel(el.label).startsWith(want))
    || fields.find((el) => normLabel(el.label).includes(want))
    || null;
}

// Solo el texto de la página, para leerla sin la lista de botones. find: las líneas que lo contienen y sus vecinas.
function pageText(raw, { max = 4000, find = '' } = {}) {
  let lines = String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (find) {
    const hits = lines.map((l, i) => (normLabel(l).includes(normLabel(find)) ? i : -1)).filter((i) => i >= 0);
    if (!hits.length) return `Sin resultados para "${find}".`;
    lines = lines.filter((_, i) => hits.some((h) => Math.abs(h - i) <= 1));
  }
  const text = lines.join('\n');
  return text.length > max ? `${text.slice(0, max)}\n… (cortado: ${text.length - max} letras más; usa --find "palabra" o --max N)` : text || '(sin texto visible)';
}

// Nombres que los modelos usan por costumbre -> el comando real. Antes cada uno costaba una vuelta perdida.
const ALIASES = { switch: 'focus', 'focus-tab': 'focus', 'switch-tab': 'focus', tab: 'focus', list: 'tabs', 'list-tabs': 'tabs', 'close-tab': 'close', 'wa-read': 'wa-chat', 'wa-open': 'wa-chat', navigate: 'open', goto: 'open', press: 'key', refresh: 'reload', help: 'help', '--help': 'help', '-h': 'help' };
const usage = () => fs.readFileSync(__filename, 'utf8').split('*/')[0].split('\n').filter((l) => /^ \*   /.test(l)).map((l) => l.slice(5)).join('\n');

const looksCss = (s) => /^[#.][a-z_][\w-]*([\s.#[:>]|$)|^\[[\w-]+([~|^$*]?=|\]$)|^(input|button|a|textarea|select|div|span|form|label|li|h[1-6])([.#[:][^\s]|\s*>)/i.test(String(s || ''));

// Pantallas de inicio de sesión, 2FA o verificación (por la URL): ahí Corvy no puede seguir solo.
const LOGIN_URL_RE = /\/(login|signin|sign-in|sign_in|auth|oauth|sso|2fa|mfa|two-factor|challenge|checkpoint|verify|verification)\b|accounts\.google\.com\/(v3\/)?signin|[?&](next|redirect_to|return_to|continue)=/i;
const isLoginUrl = (url) => LOGIN_URL_RE.test(String(url || ''));

async function main() {
  const args = CLI_ARGS;
  const typed = (args[0] || 'status').toLowerCase();
  // find "palabra" = text --find "palabra"
  if (typed === 'find' && args[1]) args.splice(0, 2, 'text', '--find', args[1]);
  const cmd = typed === 'find' ? 'text' : ALIASES[typed] || typed;
  if (cmd === 'help') { console.log(usage()); return; }

  if (cmd === 'selftest') {
    const assert = require('assert');
    assert.strictEqual(waPreviewTag('~Hans : 0:07'), ' [nota de voz]');
    assert.strictEqual(waPreviewTag('0:24'), ' [nota de voz]');
    assert.strictEqual(waPreviewTag('Ana: mira https://ejemplo.cl'), ' [link]');
    assert.strictEqual(waPreviewTag('ejemplo.cl'), ' [link]');
    assert.strictEqual(waPreviewTag('nos vemos a las 10:30 mañana'), '');
    assert.ok(WA_RETRY.test('Cannot access contents of the page. Extension manifest must request permission'));
    assert.ok(isLoginUrl('https://discord.com/login?redirect_to=%2Fchannels'));
    assert.ok(isLoginUrl('https://www.instagram.com/accounts/login/'));
    assert.ok(isLoginUrl('https://accounts.google.com/v3/signin/identifier'));
    assert.ok(!isLoginUrl('https://discord.com/channels/@me/123'));
    assert.ok(!isLoginUrl('https://www.mercadopago.cl/developers/panel/app'));
    assert.strictEqual(pageText('Uno\n\nLa Garantía es 5 UF\nTres\nCuatro', { find: 'garantia' }), 'Uno\nLa Garantía es 5 UF\nTres');
    assert.ok(/cortado: 6 letras más/.test(pageText('abcdefghij', { max: 4 })));
    assert.ok(/Sin resultados/.test(pageText('hola', { find: 'x' })));
    assert.ok(looksCss("input[name='v']") && looksCss('#main') && looksCss('.btn') && looksCss('button.ok'));
    assert.ok(!looksCss('Aceptar') && !looksCss('a la venta') && !looksCss('Label: x') && !looksCss('c12') && !looksCss('#1 en ventas') && !looksCss('[Nuevo] correo'));
    assert.strictEqual(actionParams('click', ['click', 'Guardar cambios']).text, 'Guardar cambios');
    assert.strictEqual(actionParams('type', ['type', '#q', 'hola']).selector, '#q');
    assert.ok(/wa-send/.test(usage()) && /vista/.test(usage()));
    assert.deepStrictEqual(splitStep('type c5 "Ana Pérez" --enter'), ['type', 'c5', 'Ana Pérez', '--enter']);
    assert.deepStrictEqual(splitStep("click 'Crear cuenta'"), ['click', 'Crear cuenta']);
    assert.deepStrictEqual(actionParams('click', ['click', 'c3', '12']), { ref: 'c3', tabId: 12 });
    assert.deepStrictEqual(actionParams('click', ['click', 'Siguiente']), { text: 'Siguiente', tabId: undefined });
    assert.strictEqual(actionParams('type', ['type', '12', 'c5', 'hola', 'mundo', '--enter']).tabId, 12);
    const items = [
      { ref: 'c0', tag: 'a', label: 'Correo de ayuda' },
      { ref: 'c1', tag: 'input', type: 'text', label: 'Nombre' },
      { ref: 'c2', tag: 'input', type: 'email', label: 'Correo electrónico*' },
      { ref: 'c3', tag: 'select', label: 'Región' },
      { ref: 'c4', tag: 'input', type: 'text', label: 'Nombre de usuario' }
    ];
    assert.strictEqual(findField(items, 'nombre').ref, 'c1', 'exacta antes que parecida');
    assert.strictEqual(findField(items, 'correo').ref, 'c2', 'solo campos, no el enlace');
    assert.strictEqual(findField(items, 'region').ref, 'c3');
    assert.strictEqual(findField(items, 'teléfono'), null);
    console.log('OK browser-ctl.js');
    return;
  }

  if (cmd === 'status') {
    const s = await call('/api/ext/status');
    console.log(JSON.stringify(s, null, 2));
    return;
  }

  if (cmd === 'launch') {
    const url = args[1] || 'https://www.google.com';
    const r = await call('/api/ext/exec', 'POST', { action: 'open', params: { url, active: true, waitLoad: true } });
    const d = r.data || {};
    console.log(`NAVEGADOR_ABIERTO [${d.id || ''}] ${d.title || ''} — ${d.url || url}`);
    return;
  }

  // wait-login [tabId] [--max 8]: avisa al celular que inicies sesión y espera a que la pestaña salga del login.
  if (cmd === 'wait-login') {
    const tabArg = parseTabArg(args[1]);
    const maxMin = Math.min(Number(args[args.indexOf('--max') + 1]) || 8, 9); // las tareas cortas se cortan a los 10 min
    const tabNow = async () => {
      const list = (await call('/api/ext/exec', 'POST', { action: 'tabs', params: {} })).data || [];
      return list.find((t) => (tabArg ? t.id === tabArg : t.active)) || null;
    };
    let tab = await tabNow();
    if (!tab) throw new Error('No encontré esa pestaña. Usa tabs para ver los id.');
    if (!isLoginUrl(tab.url)) { console.log(`SESION_LISTA [${tab.id}] ${tab.url}`); return; }
    const host = (() => { try { return new URL(tab.url).hostname.replace(/^www\./, ''); } catch { return 'el sitio'; } })();
    await call('/api/actions', 'POST', { action: 'notify.push', params: { kind: 'alert', title: `Corvy te espera en ${host}`, body: 'Inicia sesión (o aprueba el código) en Brave del PC y sigo solo.' } }).catch(() => {});
    console.log(`ESPERANDO_LOGIN [${tab.id}] ${host}: avisé al celular; espero hasta ${maxMin} min.`);
    const end = Date.now() + maxMin * 60000;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 4000));
      tab = await tabNow().catch(() => tab);
      if (tab && !isLoginUrl(tab.url)) { console.log(`SESION_LISTA [${tab.id}] ${tab.url}`); return; }
    }
    console.log(`SIN_SESION tras ${maxMin} min: dile al usuario que inicie sesión en ${host} y lo retomas cuando avise.`);
    return;
  }

  let params = {};
  if (cmd === 'tabs') {
    const r = await call('/api/ext/exec', 'POST', { action: 'tabs', params: {} });
    for (const t of r.data || []) console.log(`${t.active ? '*' : ' '} [${t.id}]${t.browser ? ` (${t.browser})` : ''} ${t.title} — ${t.url}`);
    return;
  }
  if (cmd === 'open') {
    const bg = args.includes('--bg') || args.includes('--silent');
    params = {
      url: args[1],
      active: !bg,
      silent: bg || args.includes('--nofocus'),
      forceFocus: args.includes('--focus'),
      // Espera la carga por defecto (máx. 12 s): sin esto el modelo ponía Start-Sleep de 3 a 5 s después de cada open.
      waitLoad: !args.includes('--nowait'),
      newTab: args.includes('--new') // por defecto reutiliza la pestaña del mismo sitio
    };
    const r = await call('/api/ext/exec', 'POST', { action: 'open', params });
    const d = r.data || {};
    console.log(`${d.reused ? 'REUTILIZADA' : 'NUEVA'} [${d.id}] ${d.title || ''} — ${d.url || params.url}`);
    return;
  } else if (cmd === 'focus' || cmd === 'close' || cmd === 'back' || cmd === 'forward' || cmd === 'reload') {
    params = { tabId: parseTabArg(args[1]) };
  } else if (cmd === 'reload-ext') {
    await call('/api/ext/exec', 'POST', { action: 'reload_ext', params: {} });
    console.log('EXT_RELOADING');
    return;
  } else if (cmd === 'compact') {
    params = { tabId: parseTabArg(args[1]), maxText: 600 };
    const r = await call('/api/ext/exec', 'POST', { action: 'snapshot', params });
    const d = r.data || {};
    if (args.includes('--json')) {
      console.log(JSON.stringify({ ok: true, data: { url: d.url, title: d.title, sensitive: d.sensitive || null, items: compactItems(d) }, error: null }));
      return;
    }
    printCompact(d);
    return;
  } else if (cmd === 'text' || cmd === 'read') {
    // text [tabId | "<selector css>"] [--find palabra] [--max N]
    const opt = (name) => { const i = args.indexOf(name); return i > 0 ? args.splice(i, 2)[1] : undefined; };
    const find = opt('--find');
    const max = Math.min(20000, Number(opt('--max')) || 4000);
    const tabFlag = opt('--tab');
    const rest = args.slice(1).filter((a) => !a.startsWith('--'));
    const tabId = parseTabArg(tabFlag) || rest.map(parseTabArg).find(Boolean);
    const selector = rest.find((a) => !parseTabArg(a));
    if (selector) {
      const r = await call('/api/ext/exec', 'POST', { action: 'query', params: { selector, fields: ['text'], limit: 200, tabId } });
      console.log(pageText([...new Set(r.data || [])].join('\n'), { max, find }));
      return;
    }
    const d = await readState(tabId, 20000);
    console.log(`URL: ${d.url}\nTITULO: ${d.title}`);
    if (d.sensitive) console.log(`AVISO: Sitio sensible (${d.sensitive}).`);
    console.log(pageText(d.text, { max, find }));
    return;
  } else if (cmd === 'do') {
    // do "click c3" "type c5 Ana" "key Enter" [--tab N]: varias acciones en una sola llamada, con un solo estado al final.
    const tabIdx = args.indexOf('--tab');
    const tabId = tabIdx > 0 ? parseTabArg(args.splice(tabIdx, 2)[1]) : undefined;
    const steps = args.slice(1);
    if (!steps.length) throw new Error('Uso: do "click c3" "type c5 texto" "key Enter" [--tab N]');
    let lastTab = tabId;
    for (let i = 0; i < steps.length; i++) {
      const sa = splitStep(steps[i]);
      const sc = String(sa[0] || '').toLowerCase();
      if (!ACTION_CMDS.has(sc)) throw new Error(`Paso ${i + 1} ("${steps[i]}"): en do solo van click, type, select, scroll y key. No ejecuté del paso ${i + 1} en adelante.`);
      const sp = actionParams(sc, sa);
      if (!sp.tabId && lastTab) sp.tabId = lastTab;
      try {
        const r = await call('/api/ext/exec', 'POST', { action: sc, params: sp });
        lastTab = r.data?.tabId || lastTab;
        console.log(`${i + 1}. ${actionSummary(sc, sp, r.data)}`);
      } catch (e) {
        console.log(`${i + 1}. FALLO ${steps[i]}: ${e.message}\nMe detuve aquí; los pasos siguientes no se ejecutaron.`);
        await printStateAfter(lastTab);
        process.exitCode = 1;
        return;
      }
    }
    await printStateAfter(lastTab);
    return;
  } else if (cmd === 'fill') {
    // fill "Nombre=Ana" "Correo=x@y.cl" [--tab N]: llena campos por su etiqueta en una llamada. No envía el formulario.
    const tabIdx = args.indexOf('--tab');
    const tabArg = tabIdx > 0 ? parseTabArg(args.splice(tabIdx, 2)[1]) : undefined;
    const pairs = args.slice(1).map((a) => { const k = a.indexOf('='); return k > 0 ? [a.slice(0, k).trim(), a.slice(k + 1)] : null; });
    if (!pairs.length || pairs.some((x) => !x)) throw new Error('Uso: fill "Etiqueta=valor" "Otra etiqueta=valor" [--tab N]');
    const d = await readState(tabArg, 200);
    const tabId = d.tabId || tabArg;
    const missing = [];
    for (const [label, value] of pairs) {
      const el = findField(d.interactive || [], label);
      if (!el) { missing.push(label); continue; }
      const action = el.tag === 'select' ? 'select' : 'type';
      const params = action === 'select' ? { ref: el.ref, value, tabId } : { ref: el.ref, text: value, tabId, pressEnter: false, clear: true };
      try {
        await call('/api/ext/exec', 'POST', { action, params });
        console.log(`OK ${label} -> [${el.ref}] ${el.label.slice(0, 40)}`);
      } catch (e) {
        console.log(`FALLO ${label} -> [${el.ref}]: ${e.message}`);
        missing.push(label);
      }
    }
    if (missing.length) console.log(`SIN_CAMPO: ${missing.join(', ')}. Llénalos con type <ref> usando el estado de abajo.`);
    console.log('No envié el formulario: revisa y haz clic en el botón de enviar si corresponde.');
    await printStateAfter(tabId);
    return;
  } else if (cmd === 'snapshot') {
    params = { tabId: parseTabArg(args[1]) };
    const r = await call('/api/ext/exec', 'POST', { action: 'snapshot', params });
    const d = r.data || {};
    console.log(`URL: ${d.url}\nTITULO: ${d.title}`);
    if (d.selection) console.log(`SELECCION: ${d.selection}`);
    if (d.sensitive) console.log(`AVISO: Sitio sensible (${d.sensitive}). Pide confirmación antes de enviar formularios, cambiar claves o pagar.`);
    console.log('\n--- TEXTO VISIBLE ---\n' + (d.text || '').slice(0, 7000));
    console.log('\n--- ELEMENTOS INTERACTIVOS ---');
    for (const el of d.interactive || []) {
      console.log(`[${el.ref}] <${el.tag}${el.type ? ` type=${el.type}` : ''}${el.role ? ` role=${el.role}` : ''}> ${el.label}`);
    }
    return;
  } else if (cmd === 'eval') {
    params = { code: args[1], tabId: parseTabArg(args[2]) };
    const r = await call('/api/ext/exec', 'POST', { action: 'eval', params });
    console.log(typeof r.data === 'string' ? r.data : JSON.stringify(r.data, null, 2));
    if (/unsafe-eval/.test(JSON.stringify(r.data || ''))) console.log('PISTA: este sitio bloquea eval. Usa `query "<selector css>" [campos] [tabId]`.');
    return;
  } else if (cmd === 'query') {
    // query "<selector>" [text,href,src,alt,lines,@atributo] [tabId] [--limit N] -> una línea por elemento, sin duplicados
    const limitIdx = args.indexOf('--limit');
    const limit = limitIdx > 0 ? Number(args.splice(limitIdx, 2)[1]) || 500 : 500;
    const fields = String(args[2] || 'text').split(',').map((s) => s.trim()).filter(Boolean);
    params = { selector: args[1], fields, limit, tabId: parseTabArg(args[3]) };
    if (!params.selector) throw new Error('Uso: query "<selector css>" [text,href,src,alt,lines,@atributo] [tabId] [--limit N]');
    const r = await call('/api/ext/exec', 'POST', { action: 'query', params });
    const rows = [...new Set(r.data || [])];
    console.log(`FILAS ${rows.length}\n${rows.join('\n')}`);
    return;
  } else if (ACTION_CMDS.has(cmd)) {
    params = actionParams(cmd, args);
  } else if (cmd === 'download') {
    const target = args[1] || '';
    params = /^https?:/i.test(target) ? { url: target } : { ref: target, tabId: parseTabArg(args[2]) };
  } else if (cmd === 'before') {
    const rawTarget = args.slice(1).find((a) => !a.startsWith('--'));
    const isUrl = rawTarget && /^https?:/i.test(rawTarget);
    params = { url: isUrl ? rawTarget : undefined, tabId: !isUrl ? parseTabArg(rawTarget) : undefined };
    const r = await call('/api/ext/exec', 'POST', { action: 'compare_before', params });
    const d = r.data || {};
    console.log(`ANTES_GUARDADO [tab:${d.tabId}] ${d.title || ''} — ${d.beforePath}`);
    console.log(`METRICAS_ANTES: ${JSON.stringify(d.metrics || {})}`);
    return;
  } else if (cmd === 'after') {
    const rawTarget = args.slice(1).find((a) => !a.startsWith('--'));
    params = { tabId: parseTabArg(rawTarget), reload: !args.includes('--no-reload') };
    const r = await call('/api/ext/exec', 'POST', { action: 'compare_after', params });
    const d = r.data || {};
    console.log(`COMPARACION: ${d.comparePath}\n[ARCHIVO: ${d.comparePath}]`);
    console.log(`ESTADO_COMPARACION: ${d.status}`);
    console.log(`METRICAS_ANTES: ${JSON.stringify(d.beforeMetrics || {})}`);
    console.log(`METRICAS_DESPUES: ${JSON.stringify(d.afterMetrics || {})}`);
    if (d.issues?.length) {
      console.log('FALLOS_A_CORREGIR_AHORA:');
      for (const it of d.issues) console.log(`- ${it}`);
      console.log('Corrige estos fallos en el código y vuelve a ejecutar "after" hasta que ESTADO_COMPARACION sea OK.');
    }
    return;
  } else if (cmd === 'vista') {
    // vista <url> [--anchos 390,1280] [--partes 3]: cómo se ve en celular y escritorio, sin cambiar tu pestaña.
    const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : '');
    if (!args[1] || args[1].startsWith('--')) {
      const t = ((await call('/api/ext/exec', 'POST', { action: 'tabs', params: {} })).data || []).find((x) => x.active && /^https?:/.test(x.url));
      if (!t) throw new Error('Uso: vista <url o archivo.html> [--anchos 390,1280] [--partes 3]');
      args.splice(1, 0, t.url);
      console.log(`Página: ${t.url}`);
    }
    const local = await serveFile(args[1]);
    params = { url: local?.url || args[1], widths: (opt('--anchos') || '390,1280').split(',').map(Number), maxParts: Number(opt('--partes')) || 3 };
    const { data: d } = await call('/api/ext/exec', 'POST', { action: 'views', params }).finally(() => local?.close());
    let bad = 0;
    for (const v of d.views) {
      const issues = [v.overflow && `se sale a lo ancho (${v.wide.join(', ') || 'sin elemento claro'})`, v.broken.length && `imágenes rotas: ${v.broken.join(', ')}`].filter(Boolean);
      bad += issues.length;
      console.log(`${v.width}px: ${issues.length ? `FALLO ${issues.join('; ')}` : 'OK sin desborde ni imágenes rotas'} (alto ${v.height}px${v.missing ? `, faltan ${v.missing} partes: usa --partes` : ''})`);
      for (const f of v.files) console.log(`  ${f}`);
    }
    console.log(d.errors.length ? `Consola: ${d.errors.join(' | ')}` : 'Consola: sin errores');
    console.log(`Medir no es mirar: abre las ${d.views.reduce((n, v) => n + v.files.length, 0)} imágenes en un solo turno antes de decir que quedó bien.`);
    if (bad) process.exitCode = 1;
    return;
  } else if (cmd === 'screenshot') {
    params = { tabId: parseTabArg(args[1]) };
    const shot = () => call('/api/ext/exec', 'POST', { action: 'screenshot', params });
    // Chrome no captura una ventana tapada o detrás de un juego; a veces basta con repetir.
    const r = await shot().catch(async (e) => {
      if (!/readback|Failed to capture/i.test(e.message)) throw e;
      await new Promise((res) => setTimeout(res, 800));
      return shot().catch(() => { throw new Error('No se puede capturar esa ventana ahora (está tapada o hay un juego encima). Usa: vista <url>, que captura en segundo plano.'); });
    });
    if (r.data?.path) console.log(`[ARCHIVO: ${r.data.path}]`);
    console.log(JSON.stringify(r.data, null, 2));
    return;
  } else if (cmd === 'play') {
    params = { tabId: parseTabArg(args[1]) };
    const r = await call('/api/ext/exec', 'POST', { action: 'play_video', params });
    console.log(JSON.stringify(r.data, null, 2));
    return;
  } else if (cmd === 'fullscreen') {
    params = { tabId: parseTabArg(args[1]), exit: args.includes('--exit') };
    const r = await call('/api/ext/exec', 'POST', { action: 'fullscreen', params });
    const d = r.data || {};
    // Resultado verificado en la página: solo decir "listo" si FULLSCREEN=si.
    if (params.exit) console.log(`SALIO_DE_PANTALLA_COMPLETA=${d.exited ? 'si' : 'no'} [tab:${d.tabId}]`);
    else console.log(`FULLSCREEN=${d.fullscreen ? 'si' : 'no'}${d.windowFullscreen ? ' (solo la ventana del navegador quedó en pantalla completa)' : ''} [tab:${d.tabId}] ${d.title || ''}`);
    return;
  } else if (cmd === 'yt-videos') {
    const n = args.find((a) => /^\d+$/.test(a));
    const qi = args.indexOf('--query');
    params = { limit: n ? Number(n) : 8, query: qi > 0 ? args.slice(qi + 1).join(' ') : undefined, active: !args.includes('--bg') };
    const r = await call('/api/ext/exec', 'POST', { action: 'yt_videos', params });
    const d = r.data || {};
    console.log(`TAB: ${d.tabId}\nVIDEOS (${(d.items || []).length}) — para mostrarlos en el chat usa estas líneas tal cual:`);
    for (const v of d.items || []) {
      console.log(`[OPCION] ${v.title.replace(/\|/g, '/')} | ${v.url} | ${v.thumb} | ${[v.channel, v.duration].filter(Boolean).join(' · ').replace(/\|/g, '/')}`);
    }
    return;
  } else if (cmd === 'video-list' || cmd === 'reels') {
    const urlArg = args.slice(1).find((a) => /^https?:/i.test(a));
    const tabArg = args.slice(1).map(parseTabArg).find(Boolean);
    const limIdx = args.indexOf('--limit');
    const scrIdx = args.indexOf('--scrolls');
    params = {
      url: urlArg,
      tabId: tabArg,
      limit: limIdx > 0 ? Number(args[limIdx + 1]) || 12 : 12,
      scrolls: scrIdx > 0 ? Number(args[scrIdx + 1]) : 2
    };
    const r = await call('/api/ext/exec', 'POST', { action: 'video_list', params });
    const d = r.data || {};
    console.log(`PAGINA: ${d.title || ''} (${d.url || ''})\nVIDEOS_ENCONTRADOS: ${(d.items || []).length}`);
    (d.items || []).forEach((it, idx) => {
      console.log(`[${idx + 1}] ${it.url}${it.title ? ` — ${it.title}` : ''}`);
    });
    return;
  } else if (cmd === 'video-batch') {
    const profIdx = args.indexOf('--profile');
    const limIdx = args.indexOf('--limit');
    const limit = limIdx > 0 ? Number(args[limIdx + 1]) || 8 : 8;
    let urls = args.slice(1).filter((a) => /^https?:/i.test(a) && (profIdx < 0 || a !== args[profIdx + 1]));
    if (profIdx > 0 && args[profIdx + 1]) {
      const listRes = await call('/api/ext/exec', 'POST', {
        action: 'video_list',
        params: { url: args[profIdx + 1], limit, scrolls: Math.ceil(limit / 6) }
      });
      urls = (listRes.data?.items || []).map((it) => it.url).slice(0, limit);
    }
    if (!urls.length) throw new Error('Indica URLs de videos o --profile <url_perfil>');
    console.log(`PROCESANDO_LOTE: ${urls.length} video(s) en segundo plano...`);
    for (let i = 0; i < urls.length; i++) {
      console.log(`\n==================== VIDEO ${i + 1}/${urls.length} ====================`);
      try {
        const r = await call('/api/ext/exec', 'POST', { action: 'video', params: { url: urls[i], frames: true } });
        const d = r.data || {};
        console.log(`TITULO: ${d.title || ''}\nURL: ${d.url || urls[i]}\nDURACION: ${d.duration || 0}s`);
        if (d.caption) console.log(`DESCRIPCION_POST: ${d.caption}`);
        if (d.framesSheet) console.log(`HOJA_FRAMES: ${d.framesSheet}`);
        if (d.ocrText) console.log(`SUBTITULOS_OCR:\n${d.ocrText}`);
        if (d.audioTranscript) console.log(`AUDIO_TRANSCRITO:\n${d.audioTranscript}`);
        if (d.transcript) console.log(`SUBTITULOS_NATIVOS:\n${d.transcript}`);
      } catch (e) {
        console.log(`ERROR (${urls[i]}): ${e.message}`);
      }
    }
    return;
  } else if (cmd === 'video') {
    const rawTarget = args.slice(1).find((a) => !a.startsWith('--'));
    const isUrl = rawTarget && /^https?:/i.test(rawTarget);
    params = {
      url: isUrl ? rawTarget : undefined,
      tabId: !isUrl ? parseTabArg(rawTarget) : undefined,
      frames: !args.includes('--no-frames')
    };
    const r = await call('/api/ext/exec', 'POST', { action: 'video', params });
    const d = r.data || {};
    console.log(`TITULO: ${d.title || ''}\nURL: ${d.url || ''}\nDURACION: ${d.duration || 0}s`);
    if (d.caption) console.log(`DESCRIPCION_POST: ${d.caption}`);
    if (d.framesSheet) console.log(`HOJA_FRAMES: ${d.framesSheet}\n[ARCHIVO: ${d.framesSheet}]`);
    if (d.ocrText) console.log('\n--- SUBTITULOS Y TEXTO EN PANTALLA (OCR) ---\n' + d.ocrText);
    if (d.audioTranscript) console.log('\n--- AUDIO TRANSCRITO (VOZ) ---\n' + d.audioTranscript);
    if (d.transcript) console.log('\n--- SUBTITULOS NATIVOS ---\n' + d.transcript);
    if (!d.ocrText && !d.audioTranscript && !d.transcript) {
      console.log('\n(Usa read_file sobre HOJA_FRAMES para inspeccionar visualmente los fotogramas)');
    }
    return;
  } else if (cmd === 'images') {
    const arg1 = args.slice(1).filter((a) => !a.startsWith('--')).join(' ').trim();
    const tabArg = parseTabArg(arg1);
    if (!tabArg && arg1) {
      const opened = await call('/api/ext/exec', 'POST', { action: 'open', params: { url: `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(arg1)}`, active: true, waitLoad: true } });
      await new Promise((r) => setTimeout(r, 1200));
      params = { tabId: opened.data?.id };
    } else {
      params = { tabId: tabArg };
    }
    const r = await call('/api/ext/exec', 'POST', { action: 'images', params });
    const d = r.data || {};
    console.log(`HOJA_IMAGENES: ${d.sheetPath}\nURL: ${d.url}`);
    for (const it of d.items || []) {
      console.log(`[#${it.idx}] ${it.width}x${it.height} · ${it.alt || '(sin texto)'} — ${it.url}`);
    }
    return;
  } else if (cmd === 'save-image') {
    const indices = String(args[1] || '').split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    if (!indices.length) throw new Error('Indica los índices a descargar, ej: save-image 0,2');
    const r = await call('/api/ext/exec', 'POST', { action: 'save_image', params: { indices, prefix: args[2] || 'img' } });
    for (const item of r.data || []) {
      if (item.path) console.log(`[ARCHIVO: ${item.path}]`);
      else if (item.browserDownloadId) console.log(`Descargado por navegador (#${item.idx}): ${item.url}`);
      else console.log(`Error #${item.idx}: ${item.error}`);
    }
    return;
  } else if (cmd === 'wa-unread') {
    const tabArg = parseTabArg(args[1]);
    const limit = (!tabArg && args[1] && /^\d+$/.test(args[1])) ? Number(args[1]) : 12;
    const d = await waExec('wa_unread', { tabId: tabArg, limit });
    if (d.error) console.log(d.error);
    console.log(`WHATSAPP_NO_LEIDOS (${d.unreadCount || 0}) [tab:${d.tabId}]`);
    for (const c of d.chats || []) {
      console.log(`- ${c.unread > 0 ? `[${c.unread} NUEVOS] ` : ''}${c.name}${c.time ? ` (${c.time})` : ''}${waPreviewTag(c.preview)}: ${c.preview || '(sin vista previa)'}`);
    }
    return;
  } else if (cmd === 'wa-chat') {
    const rest = args.slice(1);
    const tabArg = parseTabArg(rest[rest.length - 1]);
    const nameParts = tabArg ? rest.slice(0, -1) : rest;
    const chatName = nameParts.join(' ').trim();
    const d = await waExec('wa_chat', { name: chatName, tabId: tabArg });
    if (d.error) console.log(d.error);
    else {
      console.log(`CHAT: ${d.chatTitle} [tab:${d.tabId}]`);
      for (const m of d.messages || []) {
        console.log(`${m.meta || `[${m.from}]`} ${m.text}${m.downloadRef ? ` [descarga:${m.downloadRef}]` : ''}`);
      }
    }
    return;
  } else if (cmd === 'wa-send') {
    // Un solo paso: abre el chat, comprueba que sea el pedido y envía. Sin snapshot ni refs que caduquen.
    const [chatName, ...textParts] = args.slice(1).filter((x) => !x.startsWith('--'));
    const text = textParts.join(' ').trim();
    if (!chatName || !text) throw new Error('Uso: wa-send "<chat>" "<texto>"');
    // Intenta primero el canal directo en segundo plano (sin depender de Brave abierto).
    try {
      const direct = await call('/api/wa-direct', 'POST', { action: 'send', chat: chatName, text });
      if (direct?.ok) {
        console.log(`ENVIADO a "${direct.chat || chatName}" (WhatsApp directo sin navegador).`);
        return;
      }
    } catch (e) { stopIfAmbiguous(e); }
    const chat = await openWaChat(chatName, true);
    await call('/api/ext/exec', 'POST', {
      action: 'type',
      params: { selector: '#main footer [contenteditable="true"]', text, tabId: chat.tabId, pressEnter: true, clear: true }
    });
    await reportSent(chat, { text }, `ENVIADO a "${chat.name}" (verificado: el mensaje aparece en el chat). No lo envíes otra vez.`);
    return;
  } else if (cmd === 'wa-send-file') {
    const [chatName, filePath, ...capParts] = args.slice(1).filter((x) => !x.startsWith('--'));
    const caption = capParts.join(' ').trim();
    if (!chatName || !filePath) throw new Error('Uso: wa-send-file "<chat>" "<ruta_archivo>" [texto]');
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) throw new Error(`No existe el archivo: ${absPath}`);
    // Intenta primero el canal directo en segundo plano (sin depender de Brave abierto).
    try {
      const direct = await call('/api/wa-direct', 'POST', { action: 'send_file', chat: chatName, path: absPath, caption });
      if (direct?.ok) {
        console.log(`ARCHIVO_ENVIADO "${path.basename(absPath)}" a "${direct.chat || chatName}" (WhatsApp directo sin navegador).`);
        return;
      }
    } catch (e) { stopIfAmbiguous(e); }
    const chat = await openWaChat(chatName, false);
    await call('/api/ext/exec', 'POST', {
      action: 'wa_send_file',
      params: { tabId: chat.tabId, filePath: absPath, caption }
    });
    await reportSent(chat, { file: absPath }, `ARCHIVO_ENVIADO a "${chat.name}": ${path.basename(absPath)} (verificado: aparece en el chat). No lo envíes otra vez.`);
    return;
  } else if (cmd === 'move-window') {
    const mode = args[1] || 'monitor1';
    const tabId = parseTabArg(args[2]);
    const r = await call('/api/ext/exec', 'POST', { action: 'move_window', params: { mode, tabId } });
    console.log(`VENTANA_MOVIDA (${mode}): ${JSON.stringify(r.data || {})}`);
    return;
  } else if (cmd === 'watch-tab') {
    const rest = args.slice(1);
    const takeOpt = (flag) => {
      const i = rest.indexOf(flag);
      if (i < 0) return '';
      const v = rest[i + 1] || '';
      rest.splice(i, 2);
      return v;
    };
    const keep = rest.includes('--keep');
    if (keep) rest.splice(rest.indexOf('--keep'), 1);
    const goneText = takeOpt('--gone');
    const label = takeOpt('--label');
    const selector = takeOpt('--selector');
    const target = rest.shift() || '';
    const matchText = rest.join(' ').trim();
    if (!target || (!matchText && !goneText)) {
      throw new Error('Uso: watch-tab <tabId|urlMatch> "<texto>" [--gone "<texto>"] [--label "<nombre>"] [--selector "<css>"] [--keep]');
    }
    const tabId = /^\d+$/.test(target) ? Number(target) : null;
    const urlMatch = tabId ? '' : target;
    const r = await call('/api/ext/exec', 'POST', {
      action: 'obs_add',
      params: { tabId, urlMatch, matchText, goneText, label, selector, once: !keep }
    });
    const w = r.data?.watch || {};
    console.log(`OBSERVANDO [${w.id}] "${w.label}" (${r.data?.attachedTabs || 0} pestaña(s) activas)`);
    return;
  } else if (cmd === 'unwatch-tab') {
    const id = args[1];
    if (!id) throw new Error('Uso: unwatch-tab <id>');
    await call('/api/ext/exec', 'POST', { action: 'obs_remove', params: { id } });
    console.log(`Observador eliminado: ${id}`);
    return;
  } else if (cmd === 'watches') {
    const r = await call('/api/ext/exec', 'POST', { action: 'obs_list', params: {} });
    const list = r.data?.watches || [];
    if (!list.length) console.log('No hay observadores activos.');
    for (const w of list) console.log(`- [${w.id}] ${w.label} (${w.urlMatch || `tab:${w.tabId}`}) match="${w.matchText || '-'}" gone="${w.goneText || '-'}"`);
    return;
  } else if (cmd === 'wa-audios') {
    const count = Number(args[1]);
    // Sin default: cada audio bajado queda marcado como escuchado en WhatsApp.
    if (!Number.isInteger(count) || count < 1) throw new Error('Indica cuántos audios bajar, ej: wa-audios 3');
    const r = await call('/api/ext/exec', 'POST', { action: 'wa_get_audios', params: { count, tabId: parseTabArg(args[2]) } });
    if (r.data?.error) throw new Error(r.data.error);
    if (!r.data?.audios?.length) console.log('No encontré notas de voz en el chat abierto.');
    for (const a of r.data?.audios || []) console.log(a.path ? `[ARCHIVO: ${a.path}]` : `Error audio ${a.index}: ${a.error}`);
    return;
  } else if (cmd === 'raw') {
    const action = args[1];
    params = args[2] ? JSON.parse(args[2]) : {};
    const r = await call('/api/ext/exec', 'POST', { action, params });
    console.log(JSON.stringify(r.data, null, 2));
    return;
  } else {
    throw new Error(`Comando desconocido: ${cmd}. Los que existen:\n${usage()}`);
  }

  const r = await call('/api/ext/exec', 'POST', { action: cmd, params }).catch(async (e) => {
    // No está el elemento: muestra de una vez qué hay, para no gastar otra vuelta en pedir snapshot.
    if (!ACTION_CMDS.has(cmd) || NO_STATE || !/No encontré el elemento/.test(e.message)) throw e;
    const d = await readState(params.tabId).catch(() => null);
    if (!d) throw e;
    console.log('--- NO SE HIZO: ese elemento no está. Esto hay en la página ---');
    printCompact(d);
    throw new Error(e.message.replace(/ Haz otro snapshot\.?/, ''));
  });
  if (STATE_CMDS.has(cmd)) {
    console.log(ACTION_CMDS.has(cmd) ? actionSummary(cmd, params, r.data) : `OK ${cmd}`);
    await printStateAfter(r.data?.tabId || r.data?.id || params.tabId);
    return;
  }
  console.log(JSON.stringify(r.data, null, 2));
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
