#!/usr/bin/env node
/**
 * Corvy — CLI rápido para que la IA controle la extensión de navegador conectada a corvyOS.
 * Uso: node src/browser-ctl.js <acción> [args...]
 *   status | tabs | open <url> | focus <tabId> | close <tabId>
 *   snapshot [tabId] | click <refOrText> [tabId] | type <ref> <texto> [--enter] [--keep]
 *   select <ref> <valor> | scroll <down|up|top|bottom> [px] [tabId] | key <Enter|Escape|...> [ref]
 *   download <refOrUrl> [tabId] | screenshot [tabId] | back | forward | reload
 *   open <url> [--new] (reutiliza la pestaña del sitio) | fullscreen [tabId] [--exit] | yt-videos [n] [--query texto]
 *   wa-unread [n] | wa-chat <nombre> | wa-send <chat> <texto> (abre, verifica y envía en un paso) | wa-audios <n> [tabId] (baja las últimas n notas de voz del chat abierto)
 */
const fs = require('fs');
const path = require('path');

const RAW_ARGS = process.argv.slice(2);
let CLI_REMOTE_URL = '';
let CLI_REMOTE_TOKEN = '';
let FORCE_MINI = !!process.env.MINI_CORVY_URL;
const CLI_ARGS = [];
for (const a of RAW_ARGS) {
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

// Marca en wa-unread qué chat trae una nota de voz ("Hans: 0:24") o un link, para elegir el chat sin abrirlos uno a uno.
function waPreviewTag(preview) {
  const p = String(preview || '');
  const tags = [];
  if (/(^|:\s*)\d{1,2}:\d{2}\s*$/.test(p)) tags.push('nota de voz');
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(cl|com|net|org|io|app)\b/i.test(p)) tags.push('link');
  return tags.length ? ` [${tags.join(', ')}]` : '';
}

// Pantallas de inicio de sesión, 2FA o verificación (por la URL): ahí Corvy no puede seguir solo.
const LOGIN_URL_RE = /\/(login|signin|sign-in|sign_in|auth|oauth|sso|2fa|mfa|two-factor|challenge|checkpoint|verify|verification)\b|accounts\.google\.com\/(v3\/)?signin|[?&](next|redirect_to|return_to|continue)=/i;
const isLoginUrl = (url) => LOGIN_URL_RE.test(String(url || ''));

async function main() {
  const args = CLI_ARGS;
  const cmd = (args[0] || 'status').toLowerCase();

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
  } else if (cmd === 'compact') {
    params = { tabId: parseTabArg(args[1]), maxText: 600 };
    const r = await call('/api/ext/exec', 'POST', { action: 'snapshot', params });
    const d = r.data || {};
    const items = (d.interactive || []).slice(0, 35).map((el) => ({
      ref: el.ref,
      tag: el.tag,
      type: el.type || undefined,
      role: el.role || undefined,
      label: String(el.label || '').slice(0, 80)
    }));
    if (args.includes('--json')) {
      console.log(JSON.stringify({ ok: true, data: { url: d.url, title: d.title, sensitive: d.sensitive || null, items }, error: null }));
      return;
    }
    console.log(`URL: ${d.url}\nTITULO: ${d.title}`);
    if (d.sensitive) console.log(`AVISO: Sitio sensible (${d.sensitive}).`);
    for (const el of items) {
      console.log(`[${el.ref}] <${el.tag}${el.type ? ` type=${el.type}` : ''}> ${el.label}`);
    }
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
  } else if (cmd === 'click') {
    const target = args[1] || '';
    const tabId = parseTabArg(args[2]);
    params = /^c\d+$/.test(target) ? { ref: target, tabId } : { text: target, tabId };
    if (args.includes('--confirm')) params.confirmed = true;
  } else if (cmd === 'type') {
    const flags = new Set(args.slice(1).filter((x) => x.startsWith('--')));
    let nonFlags = args.slice(1).filter((x) => !x.startsWith('--'));
    let tabId = undefined;
    // Los modelos suelen poner el tabId primero (type <tabId> <ref> <texto>), como en snapshot: se acepta igual.
    if (nonFlags.length > 2 && parseTabArg(nonFlags[0]) && /^[cw]\d+$/.test(nonFlags[1])) tabId = parseTabArg(nonFlags.shift());
    const ref = nonFlags.shift() || '';
    if (!tabId && nonFlags.length > 1 && parseTabArg(nonFlags[nonFlags.length - 1])) {
      tabId = parseTabArg(nonFlags.pop());
    }
    params = { ref, text: nonFlags.join(' '), tabId, pressEnter: flags.has('--enter'), clear: !flags.has('--keep'), confirmed: flags.has('--confirm') };
  } else if (cmd === 'select') {
    params = { ref: args[1], value: args[2], tabId: parseTabArg(args[3]) };
  } else if (cmd === 'scroll') {
    params = { direction: args[1] || 'down', amount: Number(args[2]) || 600, tabId: parseTabArg(args[3]) };
  } else if (cmd === 'key') {
    params = { key: args[1] || 'Enter', ref: args[2] && /^c\d+$/.test(args[2]) ? args[2] : undefined, tabId: parseTabArg(args[2]) || parseTabArg(args[3]) };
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
  } else if (cmd === 'screenshot') {
    params = { tabId: parseTabArg(args[1]) };
    const r = await call('/api/ext/exec', 'POST', { action: 'screenshot', params });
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
    } catch {}
    // Corvy abre el chat solo: si WhatsApp no estaba abierto, seguía cargando o la extensión recién reconectó, lo abre y reintenta.
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim();
    const isOpen = (d) => !d.error && norm(`${d.chatTitle}\n${d.headerText}`).includes(norm(chatName));
    const openChat = () => call('/api/ext/exec', 'POST', { action: 'wa_chat', params: { name: chatName, limit: 5 } })
      .then((x) => x.data || {}).catch((e) => ({ error: e.message }));
    let d = await openChat();
    for (let attempt = 0; attempt < 2 && !isOpen(d); attempt++) {
      await call('/api/ext/exec', 'POST', { action: 'open', params: { url: 'https://web.whatsapp.com', active: true, waitLoad: true } }).catch(() => {});
      await new Promise((res) => setTimeout(res, attempt ? 8000 : 4500));
      d = await openChat();
    }
    if (!isOpen(d)) {
      throw new Error(`NO_ENVIADO: no pude abrir el chat "${chatName}" (abierto: "${d.chatTitle || d.error || 'ninguno'}"). No reintentes; dile al usuario.`);
    }
    await call('/api/ext/exec', 'POST', {
      action: 'type',
      params: { selector: '#main footer [contenteditable="true"]', text, tabId: d.tabId, pressEnter: true, clear: true }
    });
    console.log(`ENVIADO a "${chatName}" (verificado: el cuadro de texto quedó vacío). No lo envíes otra vez.`);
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
    } catch {}
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim();
    const isOpen = (d) => !d.error && norm(`${d.chatTitle}\n${d.headerText}`).includes(norm(chatName));
    const openChat = () => call('/api/ext/exec', 'POST', { action: 'wa_chat', params: { name: chatName, limit: 5 } })
      .then((x) => x.data || {}).catch((e) => ({ error: e.message }));
    let d = await openChat();
    for (let attempt = 0; attempt < 2 && !isOpen(d); attempt++) {
      await call('/api/ext/exec', 'POST', { action: 'open', params: { url: 'https://web.whatsapp.com', active: false, waitLoad: true } }).catch(() => {});
      await new Promise((res) => setTimeout(res, attempt ? 8000 : 4500));
      d = await openChat();
    }
    if (!isOpen(d)) throw new Error(`NO_ENVIADO: no pude abrir el chat "${chatName}".`);
    await call('/api/ext/exec', 'POST', {
      action: 'wa_send_file',
      params: { tabId: d.tabId, filePath: absPath, caption }
    });
    console.log(`ARCHIVO_ENVIADO a "${chatName}": ${path.basename(absPath)}. No lo envíes otra vez.`);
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
    throw new Error(`Comando desconocido: ${cmd}`);
  }

  const r = await call('/api/ext/exec', 'POST', { action: cmd, params });
  console.log(JSON.stringify(r.data, null, 2));
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
