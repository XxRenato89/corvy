// local-config.js lo genera Corvy al arrancar con el token del panel (no se versiona).
try { importScripts('local-config.js'); } catch { /* sin archivo: se usa el token guardado en el popup */ }

const DEFAULT_CFG = {
  serverUrl: 'http://127.0.0.1:4322',
  token: (self.CORVY_LOCAL && self.CORVY_LOCAL.token) || ''
};

// Misma lista que SENSITIVE_HOST_RE en src/browser/browser-bridge.js: mantener ambas iguales.
const SENSITIVE_HOST_RE = /(paypal|webpay|transbank|mercadopago|stripe\.com|bancoestado|bancochile|santander|bci\.cl|scotiabank|itau|falabella\.com\/.*pago|checkout)/i;
// Paneles de desarrollador de esas plataformas (webhooks, credenciales de prueba): no mueven dinero.
const DEV_PANEL_RE = /^https:\/\/(www\.)?(mercadopago\.[a-z.]+\/developers|dashboard\.stripe\.com\/|developer\.paypal\.com\/|www\.transbankdevelopers\.cl\/)/i;
/** '' normal · 'dev' panel de desarrollador (con confirmación) · 'pay' pago o banco real (nunca). */
function payLevel(url) {
  if (!SENSITIVE_HOST_RE.test(url || '') || isLocalDev(url)) return '';
  return DEV_PANEL_RE.test(url) && !/checkout/i.test(url) ? 'dev' : 'pay';
}
// Compara el host exacto: una URL real con "localhost" en la ruta sigue bloqueada.
function isLocalDev(url) {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; }
}

let ws = null;
let connected = false;
let retryMs = 2000;
let reconnectTimer = null;

async function getCfg() {
  const stored = await chrome.storage.local.get(['serverUrl', 'token', 'clientId']);
  let clientId = stored.clientId;
  if (!clientId) {
    clientId = (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
    await chrome.storage.local.set({ clientId });
  }
  return {
    serverUrl: (stored.serverUrl || DEFAULT_CFG.serverUrl).replace(/\/+$/, ''),
    // El de Corvy manda: si el token cambió en el servidor, el guardado quedó viejo.
    token: DEFAULT_CFG.token || stored.token || '',
    clientId
  };
}

function setBadge(ok) {
  connected = ok;
  chrome.action.setBadgeText({ text: ok ? 'ON' : 'OFF' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#22c55e' : '#ef4444' }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'ext_status', connected: ok }).catch(() => {});
}

async function getNormalWindow() {
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  return wins.find((w) => w.focused) || wins[0] || null;
}

async function bringToFront(windowId) {
  try {
    const win = await chrome.windows.get(windowId);
    await chrome.windows.update(windowId, {
      focused: true,
      state: win.state === 'minimized' ? 'normal' : undefined
    });
  } catch {}
}

async function getTargetTab(tabId) {
  if (tabId) return await chrome.tabs.get(Number(tabId));
  const win = await getNormalWindow();
  if (win) {
    const [t] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (t) return t;
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active) throw new Error('No hay pestaña activa');
  return active;
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Pestaña ya abierta del mismo sitio: primero la activa de la ventana enfocada, luego la usada más recientemente.
async function findSiteTab(url) {
  const host = hostOf(url);
  if (!host) return null;
  // Una pestaña que aún carga no tiene url, solo pendingUrl.
  const tabs = (await chrome.tabs.query({})).filter((t) => hostOf(t.url || t.pendingUrl || '') === host);
  if (!tabs.length) return null;
  const win = await getNormalWindow();
  return tabs.find((t) => t.active && t.windowId === win?.id) || tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitTabComplete(tabId, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    setTimeout(finish, timeoutMs);
  });
}

// Tras una acción: si la pestaña empezó a navegar, espera la carga; si no, espera 300 ms sin cambios en el DOM
// (máximo 2,5 s). Devuelve cuánto esperó. Nunca falla: si la página se fue a mitad de camino, solo espera la carga.
async function settleTab(tabId) {
  const t0 = Date.now();
  await sleep(60); // la navegación que dispara un clic tarda unos ms en marcar la pestaña como "loading"
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.status === 'loading') {
    await waitTabComplete(tabId, 8000);
    return Date.now() - t0;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (quietMs, maxMs) => new Promise((resolve) => {
        let quiet;
        const done = () => { obs.disconnect(); clearTimeout(quiet); clearTimeout(cap); resolve(); };
        const obs = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, quietMs); });
        obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
        quiet = setTimeout(done, quietMs);
        const cap = setTimeout(done, maxMs);
      }),
      args: [300, 2500]
    });
  } catch {
    // La página navegó mientras esperábamos: termina de cargar.
    await waitTabComplete(tabId, 8000);
  }
  return Date.now() - t0;
}

// Funciones inyectadas en el DOM de la pestaña destino (incluye Shadow DOM para Firebase/Google Console)
function domSnapshot(maxText = 12000, sensitive = '') {
  const isVis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  };
  const queryDeep = (root, selector, out = []) => {
    try { out.push(...root.querySelectorAll(selector)); } catch {}
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) queryDeep(el.shadowRoot, selector, out);
    }
    return out;
  };
  const sel = 'a[href],button,input,textarea,select,[role="button"],[role="listitem"],[role="row"],[role="tab"],[role="switch"],[role="menuitem"],[role="option"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
  const nodes = queryDeep(document, sel);
  const interactive = [];
  let idx = 0;
  for (const el of nodes) {
    if (idx >= 140) break;
    if (!isVis(el)) continue;
    const rawLabel = (
      el.getAttribute('aria-label') ||
      el.innerText ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      el.getAttribute('alt') ||
      (el.tagName === 'INPUT' && el.type !== 'password' ? el.value : '') ||
      el.getAttribute('name') ||
      ''
    ).replace(/\s+/g, ' ').trim();
    if (!rawLabel && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable) continue;
    const ref = `c${idx++}`;
    el.dataset.corvyId = ref;
    interactive.push({
      ref,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || (el.isContentEditable ? 'contenteditable' : ''),
      role: el.getAttribute('role') || '',
      label: rawLabel.slice(0, 140),
      href: el.tagName === 'A' ? (el.href || '') : ''
    });
  }
  const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, maxText);
  return {
    url: location.href,
    title: document.title,
    selection: String(window.getSelection?.() || '').trim().slice(0, 1000),
    sensitive: sensitive === 'pay' ? 'pago o banco' : sensitive === 'dev' ? 'panel de desarrollador de pagos' : null,
    text,
    interactive
  };
}

function domAct(action, params) {
  // params.sensitive lo calcula payLevel() en el fondo; aquí solo llega 'dev' (lo de pago real ya se cortó antes).
  if ((action === 'click' || action === 'type' || action === 'select') && params.sensitive && !params.confirmed) {
    return { blocked: true, error: 'Panel de desarrollador de pagos: pregunta al usuario con [PREGUNTA] qué vas a cambiar y, si dice que sí, reintenta con --confirm.' };
  }

  const queryDeep = (root, selector, out = []) => {
    try { out.push(...root.querySelectorAll(selector)); } catch {}
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) queryDeep(el.shadowRoot, selector, out);
    }
    return out;
  };

  const findEl = () => {
    if (params.ref) {
      const byRef = queryDeep(document, `[data-corvy-id="${CSS.escape(params.ref)}"]`)[0];
      if (byRef) return byRef;
    }
    if (params.selector) {
      const bySel = queryDeep(document, params.selector)[0];
      if (bySel) return bySel;
    }
    if (params.text) {
      const needle = params.text.toLowerCase();
      const all = queryDeep(document, 'a,button,[role="button"],[role="listitem"],[role="tab"],[role="menuitem"],input,textarea,[contenteditable="true"]');
      return all.find((el) => {
        const txt = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.value || '').toLowerCase();
        return txt.includes(needle);
      }) || null;
    }
    return null;
  };

  if (action === 'scroll') {
    const dir = params.direction || 'down';
    const px = Number(params.amount) || 600;
    let target = params.selector ? document.querySelector(params.selector) : null;
    if (!target) {
      // En SPAs como WhatsApp Web el scroll vive dentro de contenedores internos, no en window.
      const candidates = Array.from(document.querySelectorAll('div,main,section,ul'))
        .filter((el) => el.scrollHeight > el.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))
        .sort((a, b) => (b.clientHeight * b.clientWidth) - (a.clientHeight * a.clientWidth));
      target = candidates[0] || document.scrollingElement || document.documentElement;
    }
    if (dir === 'top') target.scrollTop = 0;
    else if (dir === 'bottom') target.scrollTop = target.scrollHeight;
    else target.scrollBy({ top: dir === 'up' ? -px : px, behavior: 'instant' });
    return { ok: true, scrollTop: target.scrollTop, scrollHeight: target.scrollHeight };
  }

  const el = findEl();
  if (action === 'key') {
    const target = el || document.activeElement || document.body;
    if (el) el.focus();
    if (params.synthetic) {
      const key = params.key || 'Enter';
      for (const type of ['keydown', 'keypress', 'keyup']) {
        target.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode: key === 'Enter' ? 13 : undefined, which: key === 'Enter' ? 13 : undefined, bubbles: true, cancelable: true }));
      }
    }
    return { ok: true, key: params.key || 'Enter' };
  }

  if (!el) return { error: `No encontré el elemento (${params.ref || params.selector || params.text || ''}). Haz otro snapshot.` };
  el.scrollIntoView({ block: 'center', inline: 'nearest' });

  if (action === 'click') {
    for (const ev of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      el.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true, view: window }));
    }
    el.click();
    return { ok: true, clicked: (el.getAttribute('aria-label') || el.innerText || el.tagName).slice(0, 100) };
  }

  if (action === 'select') {
    if (el.tagName === 'SELECT') {
      const valStr = String(params.value ?? '').trim().toLowerCase();
      const opts = Array.from(el.options || []);
      const matched = opts.find((o) => o.value.toLowerCase() === valStr || o.text.trim().toLowerCase() === valStr || o.text.trim().toLowerCase().includes(valStr));
      if (matched) el.value = matched.value;
      else el.value = String(params.value ?? '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, value: el.value, selectedText: el.options?.[el.selectedIndex]?.text, options: opts.map((o) => ({ value: o.value, text: o.text.trim() })) };
    }
    el.value = String(params.value ?? '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, value: el.value };
  }

  if (action === 'type') {
    el.focus();
    const text = String(params.text ?? '');
    if (el.isContentEditable) {
      if (params.clear !== false) {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      /*
       * execCommand ya dispara beforeinput/input reales. Un segundo 'input' con data hace que editores
       * como el de WhatsApp (Lexical) inserten el texto otra vez: el mensaje salía duplicado.
       * El evento a mano queda solo como respaldo si execCommand no pudo.
       */
      /*
       * Varias líneas: se "pegan". Editores como el de WhatsApp (Lexical) ignoran los saltos de línea
       * de insertText o insertLineBreak hechos por script (salía todo en un párrafo), pero sí respetan
       * los de un pegado. Si el editor no atiende el pegado, sigue el camino de una línea.
       */
      let pasted = false;
      if (text.includes('\n')) {
        const data = new DataTransfer();
        data.setData('text/plain', text);
        const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        el.dispatchEvent(paste);
        pasted = paste.defaultPrevented;
      }
      if (!pasted && !document.execCommand('insertText', false, text)) {
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const nextVal = params.clear === false ? (el.value + text) : text;
      if (setter) setter.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { ok: true, typed: text.slice(0, 80), enter: !!params.pressEnter };
  }

  if (action === 'resolve_download') {
    const href = el.href || el.src || el.querySelector?.('a[href],audio[src],video[src],img[src]')?.href || '';
    if (href && /^https?:/i.test(href)) return { url: href };
    el.click();
    return { clicked: true };
  }

  return { error: `Acción DOM desconocida: ${action}` };
}

async function execInTab(tabId, func, args = []) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result;
}

async function sendRealKey(tabId, keyName = 'Enter') {
  const map = {
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' },
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
    Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
    Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 }
  };
  const k = map[keyName] || { key: keyName, code: keyName };
  const dbg = { tabId };
  await chrome.debugger.attach(dbg, '1.3');
  try {
    await chrome.debugger.sendCommand(dbg, 'Input.dispatchKeyEvent', { type: 'keyDown', ...k });
    await chrome.debugger.sendCommand(dbg, 'Input.dispatchKeyEvent', {
      type: 'keyUp',
      windowsVirtualKeyCode: k.windowsVirtualKeyCode,
      nativeVirtualKeyCode: k.nativeVirtualKeyCode,
      key: k.key,
      code: k.code
    });
  } finally {
    await chrome.debugger.detach(dbg).catch(() => {});
  }
}

async function verifyWhatsAppSend(tabId) {
  await sleep(450);
  const check = () => execInTab(tabId, () => {
    const box = document.querySelector('#main footer [contenteditable="true"][role="textbox"], #main footer [contenteditable="true"]');
    const draft = (box?.innerText || '').trim();
    if (!draft) return { sent: true };
    const sendBtn = document.querySelector('#main footer button[aria-label="Enviar"], #main footer button[aria-label="Send"], #main footer span[data-icon="send"]')?.closest('button, [role="button"]');
    if (sendBtn) {
      sendBtn.click();
      return { sent: false, clickedSend: true };
    }
    return { sent: false, clickedSend: false };
  });
  const r1 = await check();
  if (r1?.sent) return { ok: true };
  if (r1?.clickedSend) {
    await sleep(450);
    const r2 = await check();
    if (r2?.sent) return { ok: true, sentVia: 'button' };
    return { error: 'El mensaje quedó en el borrador de WhatsApp y no se envió.' };
  }
  return { error: 'El texto sigue en el cuadro de WhatsApp y no se encontró el botón Enviar.' };
}

// ---- Pestañas de trabajo: Corvy junta lo que usa en el grupo "Corvy" y marca con un borde la página donde actúa ----
const GROUP_TITLE = 'Corvy';
// Acciones que no trabajan "en" una pestaña: no se agrupan ni se marcan.
const NO_MARK = new Set(['tabs', 'close', 'reload_ext', 'download']);

// Se inyecta en la página: borde índigo + etiqueta, en shadow DOM para no ensuciar snapshots (innerText) ni clics.
function pageGlow(on, label) {
  const ID = '__corvy_glow';
  let host = document.getElementById(ID);
  clearTimeout(window.__corvyGlowT);
  if (!on) { host?.remove(); return; }
  if (!host) {
    host = document.createElement('div');
    host.id = ID;
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .b{position:fixed;inset:0;border:3px solid #818cf8;border-radius:6px;box-shadow:inset 0 0 22px rgba(129,140,248,.45);animation:p 2.2s ease-in-out infinite}
      .t{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:6px 12px 6px 10px;border-radius:999px;background:#0f172a;color:#f1f5f9;border:1px solid #818cf8;font:600 12px/1.2 'Segoe UI',system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)}
      .d{width:8px;height:8px;border-radius:50%;background:#818cf8;animation:p 1.1s ease-in-out infinite}
      @keyframes p{50%{opacity:.45}}
      @media (prefers-reduced-motion:reduce){.b,.d{animation:none}}
    </style><div class="b"></div><div class="t" role="status"><span class="d"></span><span class="l"></span></div>`;
    host.__label = root.querySelector('.l');
    document.documentElement.appendChild(host);
  }
  if (host.__label) host.__label.textContent = label;
  // Se apaga solo si Corvy deja de actuar en esta pestaña.
  window.__corvyGlowT = setTimeout(() => host.remove(), 8000);
}

async function setGlow(tabId, on, label = 'Corvy está trabajando aquí') {
  try { await chrome.scripting.executeScript({ target: { tabId }, func: pageGlow, args: [on, label] }); } catch { /* chrome://, tienda, etc. */ }
}

async function addToCorvyGroup(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    // Pestañas fijadas o que ya están en un grupo tuyo se dejan donde están.
    if (tab.pinned || tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
    const win = await chrome.windows.get(tab.windowId);
    if (win.type !== 'normal') return;
    const [g] = await chrome.tabGroups.query({ windowId: tab.windowId, title: GROUP_TITLE });
    if (g) { await chrome.tabs.group({ groupId: g.id, tabIds: [tabId] }); return; }
    const groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
    await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'purple', collapsed: false });
  } catch { /* la pestaña se cerró o el navegador no admite grupos */ }
}

async function corvyTabs() {
  const groups = await chrome.tabGroups.query({ title: GROUP_TITLE });
  if (!groups.length) return [];
  const all = await chrome.tabs.query({});
  const ids = new Set(groups.map((g) => g.id));
  return all.filter((t) => ids.has(t.groupId));
}

let lastWorkTab = null;
async function runAction(action, params = {}) {
  const mark = !NO_MARK.has(action);
  if (mark && params.tabId) await setGlow(Number(params.tabId), true);
  const data = await handleAction(action, params);
  const tabId = Number(data?.tabId || data?.id || params.tabId) || null;
  if (mark && tabId) {
    lastWorkTab = tabId;
    chrome.storage.session?.set({ lastWorkTab }).catch(() => {});
    addToCorvyGroup(tabId);
    setGlow(tabId, true);
  }
  return data;
}

async function handleAction(action, params = {}) {
  if (action === 'tabs') {
    const list = await chrome.tabs.query({});
    return list.map((t) => ({ id: t.id, windowId: t.windowId, active: t.active, title: t.title || '', url: t.url || '' }));
  }
  if (action === 'open') {
    const url = String(params.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('URL inválida (usa https:// o http://)');
    const silent = params.silent === true || params.active === false;
    const active = params.active !== false && !silent;
    // Si ya hay una pestaña del mismo sitio se reutiliza (salvo newTab: true): no se llenan pestañas repetidas.
    let tab = params.newTab === true ? null : await findSiteTab(url);
    const reused = !!tab;
    if (tab) {
      tab = await chrome.tabs.update(tab.id, { ...(tab.url === url ? {} : { url }), ...(active ? { active: true } : {}) });
    } else {
      const normalWin = await getNormalWindow();
      tab = normalWin
        ? await chrome.tabs.create({ url, active, windowId: normalWin.id })
        : await chrome.tabs.create({ url, active });
    }
    if (!silent) await bringToFront(tab.windowId);
    if (params.waitLoad === true) await waitTabComplete(tab.id);
    const fresh = await chrome.tabs.get(tab.id);
    return { id: fresh.id, windowId: fresh.windowId, title: fresh.title, url: fresh.url, silent, reused };
  }
  if (action === 'focus') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.update(tab.id, { active: true });
    if (params.silent !== true) await bringToFront(tab.windowId);
    return { id: tab.id, title: tab.title, url: tab.url };
  }
  if (action === 'close') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.remove(tab.id);
    return { closed: tab.id };
  }
  if (action === 'back') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.goBack(tab.id);
    return { id: tab.id };
  }
  if (action === 'forward') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.goForward(tab.id);
    return { id: tab.id };
  }
  if (action === 'reload') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.reload(tab.id);
    await waitTabComplete(tab.id);
    return { id: tab.id };
  }
  if (action === 'screenshot') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.update(tab.id, { active: true });
    await setGlow(tab.id, false);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    return { dataUrl, title: tab.title, url: tab.url };
  }
  if (action === 'download') {
    if (params.url) {
      const downloadId = await chrome.downloads.download({ url: params.url });
      return { downloadId, url: params.url };
    }
    const tab = await getTargetTab(params.tabId);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: domAct, args: ['resolve_download', params] });
    if (result?.url) {
      const downloadId = await chrome.downloads.download({ url: result.url });
      return { downloadId, url: result.url };
    }
    return result || { ok: true };
  }
  if (action === 'snapshot') {
    const tab = await getTargetTab(params.tabId);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: domSnapshot, args: [params.maxText || 12000, payLevel(tab.url)] });
    return { tabId: tab.id, ...result };
  }
  if (action === 'eval') {
    const tab = await getTargetTab(params.tabId);
    if (payLevel(tab.url)) throw new Error('En páginas de pago o bancos no se ejecuta código.');
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (code) => {
        try {
          return { ok: true, value: window.eval(code) };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      },
      args: [params.code]
    });
    return result;
  }
  if (['click', 'type', 'select', 'scroll', 'key'].includes(action)) {
    const tab = await getTargetTab(params.tabId);
    // Pagos y bancos reales: Corvy puede leer la página, pero nunca hace clic ni escribe ahí, ni con confirmación.
    // Paneles de desarrollador: sí, con --confirm. Solo se prueba en local.
    const level = payLevel(tab.url);
    if (action !== 'scroll' && level === 'pay') {
      throw new Error('Página de pago o banco: Corvy no hace clic ni escribe aquí. Hazlo tú directamente.');
    }
    params.sensitive = action === 'scroll' ? '' : level;
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: domAct, args: [action, params] });
    if (result?.error) throw new Error(result.error);
    const needsRealKey = (action === 'type' && params.pressEnter) || action === 'key';
    if (needsRealKey) {
      const keyName = action === 'key' ? (params.key || 'Enter') : 'Enter';
      try {
        await sendRealKey(tab.id, keyName);
      } catch {
        // Fallback sintético si chrome.debugger no pudo adjuntarse (ej. DevTools abierto).
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: domAct,
          args: ['key', { ref: params.ref, key: keyName, synthetic: true }]
        });
      }
      if (keyName === 'Enter' && /^https:\/\/web\.whatsapp\.com\b/i.test(tab.url || '')) {
        const waCheck = await verifyWhatsAppSend(tab.id);
        if (waCheck?.error) throw new Error(waCheck.error);
        if (waCheck?.sentVia) result.sentVia = waCheck.sentVia;
      }
    }
    // Espera a que la página reaccione antes de responder: así el modelo no duerme a ciegas (Start-Sleep) ni
    // relee la página antes de tiempo. scroll y select no cambian la página: responden al tiro.
    if (action === 'click' || action === 'type' || action === 'key') result.settledMs = await settleTab(tab.id);
    return { tabId: tab.id, ...result };
  }
  if (action === 'play_video') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.update(tab.id, { active: true });
    await bringToFront(tab.windowId);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        const v = document.querySelector('video');
        if (!v) return { error: 'No hay elemento <video> en esta pestaña.' };
        v.scrollIntoView({ block: 'center' });
        if (v.muted && v.volume > 0) v.muted = false;
        try { await v.play(); } catch {
          document.querySelector('.ytp-large-play-button, .ytp-play-button')?.click();
        }
        return { ok: true, paused: v.paused, duration: Math.round(v.duration || 0), title: document.title };
      }
    });
    if (result?.error) throw new Error(result.error);
    return { tabId: tab.id, ...result };
  }
  if (action === 'fullscreen') {
    // Pantalla completa exige un gesto real del usuario: un clic simulado no basta y la página lo ignora en silencio.
    // chrome.debugger evalúa con userGesture, y después se verifica document.fullscreenElement para no mentir.
    const tab = params.tabId ? await chrome.tabs.get(Number(params.tabId))
      : (await findSiteTab('https://www.youtube.com/')) || await getTargetTab();
    await chrome.tabs.update(tab.id, { active: true });
    await bringToFront(tab.windowId);
    const target = { tabId: tab.id };
    const exit = params.exit === true;
    const expression = exit
      ? 'document.fullscreenElement ? document.exitFullscreen().then(() => "ok") : "ok"'
      : `(() => {
          if (document.fullscreenElement) return 'ya';
          const yt = document.querySelector('.ytp-fullscreen-button');
          if (yt) { yt.click(); return 'yt'; }
          const el = document.querySelector('video');
          return el ? el.requestFullscreen().then(() => 'ok') : 'sin-video';
        })()`;
    let via = 'debugger';
    let attached = false;
    try {
      await chrome.debugger.attach(target, '1.3');
      attached = true;
      await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression, userGesture: true, awaitPromise: true });
    } catch {
      via = 'sin-debugger';
    } finally {
      if (attached) await chrome.debugger.detach(target).catch(() => {});
    }
    await sleep(450);
    const [{ result: isFs }] = await chrome.scripting.executeScript({ target, func: () => !!document.fullscreenElement });
    if (exit) return { tabId: tab.id, title: tab.title, fullscreen: isFs, exited: !isFs, via };
    if (!isFs) {
      // Último recurso: la ventana del navegador a pantalla completa (como F11), y se informa tal cual.
      await chrome.windows.update(tab.windowId, { state: 'fullscreen' }).catch(() => {});
      return { tabId: tab.id, title: tab.title, fullscreen: false, windowFullscreen: true, via };
    }
    return { tabId: tab.id, title: tab.title, fullscreen: true, via };
  }
  if (action === 'yt_videos') {
    // Videos visibles en YouTube (portada o búsqueda) con título, canal, duración y miniatura, reutilizando la pestaña.
    const limit = Math.min(12, Math.max(3, Number(params.limit) || 8));
    const target = params.query
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(String(params.query))}`
      : 'https://www.youtube.com/';
    let tab = params.tabId ? await chrome.tabs.get(Number(params.tabId)) : await findSiteTab(target);
    const onTarget = tab && (params.query ? tab.url === target : /^https:\/\/(www\.)?youtube\.com\/?(\?.*)?$/.test(tab.url || ''));
    const show = params.active !== false;
    if (!tab) {
      const win = await getNormalWindow();
      tab = await chrome.tabs.create({ url: target, active: show, ...(win ? { windowId: win.id } : {}) });
      await waitTabComplete(tab.id);
    } else if (!onTarget && params.keep !== true) {
      await chrome.tabs.update(tab.id, { url: target, ...(show ? { active: true } : {}) });
      await waitTabComplete(tab.id);
    } else if (show) {
      await chrome.tabs.update(tab.id, { active: true });
    }
    if (show) await bringToFront(tab.windowId);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [limit],
      func: async (max) => {
        const pick = () => {
          const out = [];
          const seen = new Set();
          for (const a of document.querySelectorAll('a[href*="/watch?v="]')) {
            let id = '';
            try { id = new URL(a.href, location.href).searchParams.get('v') || ''; } catch {}
            if (!id || seen.has(id)) continue;
            const card = a.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, yt-lockup-view-model');
            if (!card || card.closest('ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer')) continue;
            const titleEl = card.querySelector('#video-title, a#video-title-link, h3 a, h3');
            const title = (titleEl?.getAttribute('title') || titleEl?.textContent || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
            if (!title) continue;
            seen.add(id);
            const channel = (card.querySelector('ytd-channel-name a, #channel-name a, .yt-content-metadata-view-model-wiz__metadata-text, .yt-content-metadata-view-model__metadata-text')?.textContent || '').trim();
            const duration = (card.querySelector('ytd-thumbnail-overlay-time-status-renderer #text, .badge-shape-wiz__text, .yt-badge-shape__text')?.textContent || '').trim();
            out.push({ id, title, channel, duration, url: `https://www.youtube.com/watch?v=${id}`, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` });
            if (out.length >= max) break;
          }
          return out;
        };
        // La portada carga por partes: se espera hasta ~6 s a que haya suficientes.
        for (let i = 0; i < 20; i++) {
          const r = pick();
          if (r.length >= max || (i >= 8 && r.length)) return r;
          await new Promise((res) => setTimeout(res, 300));
        }
        return pick();
      }
    });
    return { tabId: tab.id, url: tab.url, items: result || [] };
  }
  if (action === 'images_scrape') {
    const tab = await getTargetTab(params.tabId);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const out = [];
        const seen = new Set();
        const imgs = Array.from(document.querySelectorAll('img'));
        for (const img of imgs) {
          if (out.length >= 10) break;
          const r = img.getBoundingClientRect();
          const w = img.naturalWidth || Math.round(r.width);
          const h = img.naturalHeight || Math.round(r.height);
          if (w < 130 || h < 100) continue;
          const src = img.currentSrc || img.src || '';
          if (!src || src.startsWith('data:image/svg') || /gstatic\.com\/favicon|google\.com\/images\/branding/i.test(src)) continue;
          let full = src;
          const a = img.closest('a[href]');
          if (a?.href) {
            try {
              const u = new URL(a.href);
              const imgUrl = u.searchParams.get('imgurl');
              if (imgUrl && /^https?:/i.test(imgUrl)) full = imgUrl;
            } catch {}
          }
          if (seen.has(full)) continue;
          seen.add(full);
          out.push({ src, full, alt: (img.alt || a?.innerText || '').trim().slice(0, 100), width: w, height: h });
        }
        return { url: location.href, title: document.title, candidates: out };
      }
    });
    return { tabId: tab.id, ...result };
  }
  if (action === 'video_list') {
    const tab = await getTargetTab(params.tabId);
    const scrolls = Math.max(0, Math.min(6, Number(params.scrolls ?? 2)));
    const limit = Math.max(1, Math.min(40, Number(params.limit || 15)));
    await chrome.tabs.update(tab.id, { active: true });
    for (let s = 0; s < scrolls; s++) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.scrollBy({ top: window.innerHeight * 0.9, behavior: 'instant' })
      });
      await new Promise((r) => setTimeout(r, 900));
    }
    const [{ result: items }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (max) => {
        const seen = new Set();
        const out = [];
        const re = /\/(reel|reels|p|shorts|video)\/[A-Za-z0-9_-]{4,}|watch\?v=[A-Za-z0-9_-]{6,}/i;
        for (const a of document.querySelectorAll('a[href]')) {
          const href = a.href;
          if (!href || !re.test(href)) continue;
          const clean = href.split('?')[0].replace(/\/+$/, '');
          const key = /watch\?v=/i.test(href) ? href.split('&')[0] : clean;
          if (seen.has(key)) continue;
          seen.add(key);
          const img = a.querySelector('img');
          const title = (a.getAttribute('aria-label') || img?.alt || a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 140);
          out.push({ url: key, title, thumb: img?.src || '' });
          if (out.length >= max) break;
        }
        window.scrollTo({ top: 0, behavior: 'instant' });
        return out;
      },
      args: [limit]
    });
    return { tabId: tab.id, url: tab.url, title: tab.title, items: items || [] };
  }
  if (action === 'video_inspect') {
    const tab = await getTargetTab(params.tabId);
    await chrome.tabs.update(tab.id, { active: true });
    await bringToFront(tab.windowId);
    await setGlow(tab.id, false); // que el borde no salga en los cuadros capturados
    // Espera hasta 4 s a que el <video> cargue en SPAs (Instagram Reels, TikTok, YouTube Shorts).
    for (let attempt = 0; attempt < 8; attempt++) {
      const [{ result: ready }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const vids = [...document.querySelectorAll('video')];
          return vids.some((v) => v.readyState >= 1 || v.duration > 0 || v.currentSrc);
        }
      }).catch(() => [{ result: false }]);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const [{ result: meta }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async () => {
        const pickVideo = () => {
          const vids = [...document.querySelectorAll('video')];
          if (!vids.length) return null;
          return vids.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return (rb.width * rb.height) - (ra.width * ra.height);
          })[0];
        };
        const v = pickVideo();
        if (v && v.paused && !(v.duration > 0)) {
          try { await v.play(); await new Promise((r) => setTimeout(r, 350)); v.pause(); } catch {}
        }
        const rect = v ? (() => {
          const r = v.getBoundingClientRect();
          return {
            x: Math.max(0, Math.round(r.left * window.devicePixelRatio)),
            y: Math.max(0, Math.round(r.top * window.devicePixelRatio)),
            width: Math.round(r.width * window.devicePixelRatio),
            height: Math.round(r.height * window.devicePixelRatio),
            dpr: window.devicePixelRatio || 1
          };
        })() : null;
        const ogDesc = document.querySelector('meta[property="og:description"], meta[name="description"]')?.content || '';
        const h1Text = [...document.querySelectorAll('article h1, main h1, [role="dialog"] h1')].map((e) => e.innerText).join(' ').trim();
        const info = {
          url: location.href,
          title: document.title,
          caption: (h1Text || ogDesc || '').replace(/\s+/g, ' ').trim().slice(0, 2000),
          duration: v && Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : 0,
          currentTime: v ? Math.round(v.currentTime) : 0,
          paused: v ? v.paused : true,
          rect,
          transcript: '',
          audioDataUrl: ''
        };
        // 1. Subtítulos nativos (<track> o YouTube playerResponse)
        try {
          const pr = window.ytInitialPlayerResponse;
          const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
          const pick = tracks.find((t) => /^es/i.test(t.languageCode)) || tracks.find((t) => /^en/i.test(t.languageCode)) || tracks[0];
          if (pick?.baseUrl) {
            const sep = pick.baseUrl.includes('?') ? '&' : '?';
            const r = await fetch(`${pick.baseUrl}${sep}fmt=json3`);
            const j = await r.json();
            const lines = [];
            for (const ev of j.events || []) {
              const txt = (ev.segs || []).map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
              if (!txt) continue;
              const sec = Math.floor((ev.tStartMs || 0) / 1000);
              const mm = String(Math.floor(sec / 60)).padStart(2, '0');
              const ss = String(sec % 60).padStart(2, '0');
              lines.push(`[${mm}:${ss}] ${txt}`);
            }
            info.transcript = lines.join('\n').slice(0, 12000);
          }
        } catch {}
        // 2. Intentar obtener el stream MP4/M4A directo desde la sesión autenticada del navegador
        try {
          const cands = [];
          if (v?.currentSrc && /^https?:/i.test(v.currentSrc)) cands.push(v.currentSrc);
          const perf = performance.getEntriesByType('resource') || [];
          for (let i = perf.length - 1; i >= 0; i--) {
            const u = perf[i].name || '';
            if (/\.(mp4|m4a)(\?|$)/i.test(u) || /mime=audio|bytestart=/i.test(u)) {
              const cleanU = u.replace(/[&?]bytestart=\d+/g, '').replace(/[&?]byteend=\d+/g, '');
              if (!cands.includes(cleanU)) cands.push(cleanU);
              if (cands.length >= 4) break;
            }
          }
          for (const u of cands) {
            try {
              const resp = await fetch(u);
              if (!resp.ok) continue;
              const blob = await resp.blob();
              if (blob.size < 4000 || blob.size > 18 * 1024 * 1024) continue;
              const dataUrl = await new Promise((res, rej) => {
                const fr = new FileReader();
                fr.onload = () => res(fr.result);
                fr.onerror = rej;
                fr.readAsDataURL(blob);
              });
              if (dataUrl) { info.audioDataUrl = dataUrl; break; }
            } catch {}
          }
        } catch {}
        return info;
      }
    });
    const frames = [];
    if (params.frames !== false) {
      const fracs = [0.08, 0.20, 0.32, 0.44, 0.56, 0.68, 0.80, 0.92];
      const dur = meta.duration || 0;
      const targets = dur > 3
        ? [...new Set(fracs.map((f) => Math.max(0, Math.min(dur - 0.3, Math.round(dur * f * 10) / 10))))]
        : [0];
      for (const sec of targets) {
        if (dur > 3) {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (t) => {
              const vids = [...document.querySelectorAll('video')].sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (rb.width * rb.height) - (ra.width * ra.height);
              });
              const v = vids[0];
              if (v) { v.pause(); v.currentTime = t; }
            },
            args: [sec]
          });
          await new Promise((r) => setTimeout(r, 380));
        }
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        const whole = Math.floor(sec);
        const mm = String(Math.floor(whole / 60)).padStart(2, '0');
        const ss = String(whole % 60).padStart(2, '0');
        frames.push({ stamp: `${mm}:${ss}`, dataUrl });
      }
      if (dur > 3) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (t, wasPaused) => {
            const v = document.querySelector('video');
            if (v) { v.currentTime = t; if (!wasPaused) v.play().catch(() => {}); }
          },
          args: [meta.currentTime, meta.paused]
        });
      }
    }
    return { tabId: tab.id, ...meta, frames };
  }
  if (action === 'wa_unread') {
    const tab = await findWhatsAppTab(params.tabId);
    const items = await execInTab(tab.id, (max) => {
      const out = [];
      const pane = document.querySelector('#pane-side');
      if (!pane) return { error: 'WhatsApp Web aún no termina de cargar (#pane-side no visible).', chats: [] };
      const rows = [...pane.querySelectorAll('[role="listitem"], [role="row"]')];
      for (const row of rows) {
        const titleEl = row.querySelector('span[title][dir="auto"], span[title]');
        const name = (titleEl?.getAttribute('title') || titleEl?.innerText || '').trim();
        if (!name) continue;
        const badgeEl = row.querySelector('[aria-label*="no leído"], [aria-label*="unread"], span[data-icon="unread-count"]');
        const badgeText = badgeEl ? (badgeEl.innerText || badgeEl.getAttribute('aria-label') || '').trim() : '';
        const timeEl = row.querySelector('div._ak8i, [data-testid="cell-frame-secondary"] > div:last-child');
        const spans = [...row.querySelectorAll('span[dir="ltr"], span[title]')].map((s) => (s.innerText || '').trim()).filter(Boolean);
        const preview = spans.slice(1).join(' ').replace(/\s+/g, ' ').slice(0, 140);
        const unreadMatch = badgeText.match(/\d+/);
        const unread = unreadMatch ? Number(unreadMatch[0]) : (badgeEl ? 1 : 0);
        if (unread > 0 || out.length < max) {
          out.push({ name, unread, time: (timeEl?.innerText || '').trim(), preview });
        }
        if (out.length >= max * 2 && out.filter((x) => x.unread > 0).length >= max) break;
      }
      out.sort((a, b) => (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0));
      return { chats: out.slice(0, max), unreadCount: out.filter((x) => x.unread > 0).length };
    }, [Math.min(30, Number(params.limit) || 12)]);
    return { tabId: tab.id, url: tab.url, ...(items || {}) };
  }
  if (action === 'wa_chat') {
    const tab = await findWhatsAppTab(params.tabId);
    const name = String(params.name || '').trim();
    const limit = Math.min(40, Math.max(5, Number(params.limit) || 18));
    if (name) {
      const hit = await execInTab(tab.id, (target) => {
        const lower = target.toLowerCase();
        const pane = document.querySelector('#pane-side');
        if (pane) {
          // Primero el nombre exacto: con "contiene", "A" abría "Amigos" y "Ana" podía abrir "Mariana".
          const spans = [...pane.querySelectorAll('span[title]')];
          const title = (sp) => (sp.getAttribute('title') || '').trim();
          const sp = spans.find((s) => title(s).toLowerCase() === lower) || spans.find((s) => title(s).toLowerCase().includes(lower));
          if (sp) {
            const row = sp.closest('[role="listitem"], [role="row"]') || sp;
            row.scrollIntoView({ block: 'center' });
            const r = row.getBoundingClientRect();
            return { clicked: title(sp), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          }
        }
        const search = document.querySelector('[contenteditable="true"][data-tab="3"], div[role="textbox"][aria-label*="Buscar"], div[role="textbox"][aria-label*="Search"]');
        if (search) {
          search.focus();
          document.execCommand('selectAll', false);
          document.execCommand('insertText', false, target);
          return { typedSearch: target };
        }
        return { missed: true };
      }, [name]);
      if (hit?.x && hit?.y) {
        const dbg = { tabId: tab.id };
        try {
          await chrome.debugger.attach(dbg, '1.3');
          await chrome.debugger.sendCommand(dbg, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', clickCount: 1 });
          await chrome.debugger.sendCommand(dbg, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', clickCount: 1 });
        } finally {
          await chrome.debugger.detach(dbg).catch(() => {});
        }
      }
      await new Promise((r) => setTimeout(r, 700));
      // Si usó el buscador porque no estaba visible arriba, hace clic en el primer resultado coincidente.
      const hit2 = await execInTab(tab.id, (target) => {
        const header = document.querySelector('#main header span[title]')?.getAttribute('title') || '';
        if (header.toLowerCase().includes(target.toLowerCase())) return null;
        const first = document.querySelector('#pane-side span[title]');
        if (first && (first.getAttribute('title') || '').toLowerCase().includes(target.toLowerCase())) {
          const row = first.closest('[role="listitem"], [role="row"]') || first;
          const r = row.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
        return null;
      }, [name]);
      if (hit2?.x && hit2?.y) {
        const dbg = { tabId: tab.id };
        try {
          await chrome.debugger.attach(dbg, '1.3');
          await chrome.debugger.sendCommand(dbg, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: hit2.x, y: hit2.y, button: 'left', clickCount: 1 });
          await chrome.debugger.sendCommand(dbg, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit2.x, y: hit2.y, button: 'left', clickCount: 1 });
        } finally {
          await chrome.debugger.detach(dbg).catch(() => {});
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    const read = await execInTab(tab.id, (max) => {
      const main = document.querySelector('#main');
      if (!main) return { error: 'No hay ningún chat abierto en #main.' };
      // La primera línea del encabezado es el nombre; en grupos el primer span[title] dice "haz clic aquí para ver la información del grupo".
      const title = (main.querySelector('header')?.innerText || main.querySelector('header span[title]')?.getAttribute('title') || '').split('\n')[0].trim();
      const rows = [...main.querySelectorAll('[data-id]')];
      let nextDl = 0;
      const messages = rows.slice(-max).map((m) => {
        const copyPre = m.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') || '';
        const text = (m.querySelector('.selectable-text')?.innerText || m.innerText || '').replace(/\s+\n/g, '\n').trim().slice(0, 600);
        const dlBtn = m.querySelector('[data-icon="audio-download"], [data-icon="media-download"], button[aria-label*="Descargar"], button[aria-label*="Download"], a[download]');
        let dlRef = null;
        if (dlBtn) {
          const id = 'w' + (nextDl++);
          const clickable = dlBtn.closest('button, a, [role="button"]') || dlBtn;
          clickable.setAttribute('data-corvy-id', id);
          dlRef = id;
        }
        const out = /message-out/.test(m.className) || String(m.getAttribute('data-id') || '').startsWith('true_');
        return { from: out ? 'yo' : (copyPre.replace(/^\[[^\]]+\]\s*/, '').replace(/:\s*$/, '') || title), meta: copyPre.trim(), text, downloadRef: dlRef };
      }).filter((x) => x.text || x.downloadRef);
      // En grupos el span[title] del header es "haz clic aquí…": wa-send verifica el chat con el texto completo del header.
      return { chatTitle: title, headerText: (main.querySelector('header')?.innerText || '').slice(0, 300), messages };
    }, [limit]);
    return { tabId: tab.id, ...(read || {}) };
  }
  if (action === 'wa_get_audios') {
    const tab = await findWhatsAppTab(params.tabId);
    const count = Math.min(20, Math.max(1, Number(params.count) || 7));
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async (n) => {
        try {
          const btns = Array.from(document.querySelectorAll('button[aria-label*="Reproducir"], button[aria-label*="Play"]'));
          const targetBtns = btns.slice(-n);
          const results = [];
          
          for (let i = 0; i < targetBtns.length; i++) {
            const btn = targetBtns[i];
            let capturedSrc = null;
            let capturedBlob = null;
            
            const origPlay = HTMLMediaElement.prototype.play;
            const playPromise = new Promise((resolve) => {
              HTMLMediaElement.prototype.play = function() {
                try { this.pause(); } catch {}
                capturedSrc = this.src || this.currentSrc;
                resolve(capturedSrc);
                return Promise.resolve();
              };
            });
            
            btn.click();
            await Promise.race([
              playPromise,
              new Promise((r) => setTimeout(r, 2000))
            ]);
            HTMLMediaElement.prototype.play = origPlay;
            
            // Also ensure any audio is paused
            try {
              document.querySelectorAll('audio').forEach(a => { a.pause(); a.muted = true; });
            } catch {}
            
            if (capturedSrc) {
              try {
                const resp = await fetch(capturedSrc);
                const buf = await resp.arrayBuffer();
                let binary = '';
                const bytes = new Uint8Array(buf);
                const len = bytes.byteLength;
                const chunk = 8192;
                for (let c = 0; c < len; c += chunk) {
                  binary += String.fromCharCode.apply(null, bytes.subarray(c, Math.min(c + chunk, len)));
                }
                const b64 = btoa(binary);
                results.push({
                  index: i + 1,
                  src: capturedSrc,
                  byteLength: len,
                  base64: b64
                });
              } catch (e) {
                results.push({ index: i + 1, error: e.message });
              }
            } else {
              results.push({ index: i + 1, error: 'No se capturó src de audio' });
            }
            await new Promise((r) => setTimeout(r, 350));
          }
          return { success: true, count: results.length, audios: results };
        } catch (e) {
          return { error: e.message, stack: e.stack };
        }
      },
      args: [count]
    });
    return { tabId: tab.id, ...result };
  }
  if (action === 'reload_ext') {
    setTimeout(() => chrome.runtime.reload(), 120);
    return { reloading: true };
  }
  throw new Error(`Acción desconocida: ${action}`);
}

async function findWhatsAppTab(explicitId) {
  if (explicitId) return chrome.tabs.get(explicitId);
  const all = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (!all.length) throw new Error('No hay ninguna pestaña con WhatsApp Web abierta.');
  return all.find((t) => t.active) || all[0];
}

let connecting = false;
async function connectWs() {
  clearTimeout(reconnectTimer);
  if (connecting || (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))) return;
  connecting = true;
  let curWs = null;
  try {
    const cfg = await getCfg();
    const wsBase = cfg.serverUrl.replace(/^http/i, 'ws');
    const browserName = navigator.userAgent.includes('Edg/') ? 'Edge' : navigator.userAgent.includes('Brave') ? 'Brave' : 'Chrome';
    curWs = new WebSocket(`${wsBase}/ws/ext?token=${encodeURIComponent(cfg.token)}&browser=${encodeURIComponent(browserName)}&clientId=${encodeURIComponent(cfg.clientId)}`);
    ws = curWs;

    curWs.onopen = async () => {
      if (ws !== curWs) return;
      connecting = false;
      retryMs = 2000;
      setBadge(true);
      let activeTab = null;
      try {
        const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (t) activeTab = { id: t.id, title: t.title, url: t.url };
      } catch {}
      curWs.send(JSON.stringify({ type: 'hello', browser: browserName, clientId: cfg.clientId, activeTab }));
    };

    curWs.onmessage = async (ev) => {
      if (ws !== curWs) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'req' && msg.id) {
        try {
          const data = await runAction(msg.action, msg.params || {});
          curWs.send(JSON.stringify({ type: 'res', id: msg.id, ok: true, data }));
        } catch (err) {
          curWs.send(JSON.stringify({ type: 'res', id: msg.id, ok: false, error: err.message }));
        }
      }
    };

    curWs.onclose = () => {
      if (ws !== curWs) return;
      connecting = false;
      ws = null;
      setBadge(false);
      scheduleReconnect();
    };
    curWs.onerror = () => {
      if (ws !== curWs) return;
      connecting = false;
      try { curWs.close(); } catch {}
    };
  } catch {
    connecting = false;
    setBadge(false);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    retryMs = Math.min(15000, Math.round(retryMs * 1.4));
    connectWs();
  }, retryMs);
}

chrome.alarms.create('corvy-keepalive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'corvy-keepalive') return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    let activeTab = null;
    try {
      const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (t) activeTab = { id: t.id, title: t.title, url: t.url };
    } catch {}
    try { ws.send(JSON.stringify({ type: 'ping', activeTab })); } catch {}
  } else {
    connectWs();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'reconnect') {
    try { ws?.close(); } catch {}
    ws = null;
    retryMs = 2000;
    connectWs().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'get_status') {
    sendResponse({ connected });
  }
});

chrome.runtime.onInstalled.addListener(() => connectWs());
chrome.runtime.onStartup.addListener(() => connectWs());
connectWs();
