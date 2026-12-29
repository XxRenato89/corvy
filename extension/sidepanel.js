const DEFAULT_CFG = {
  serverUrl: 'http://127.0.0.1:4322',
  token: (self.CORVY_LOCAL && self.CORVY_LOCAL.token) || ''
};

const $ = (id) => document.getElementById(id);
let activeChatId = '';
let dlToken = '';
let includeTab = true;
let engine = ''; // '' = Automático (el orquestador de Corvy elige)
let notes = [];  // [{ text, title, url, at }] en chrome.storage.local (solo este navegador)

// Acciones de la bienvenida: pedidos reales sobre la pestaña activa.
const ACTIONS = {
  summary: 'Lee esta pestaña y quédate con lo esencial: 3 puntos clave y una frase final.',
  ideas: 'A partir de lo que dice esta pestaña, dame 3 ideas concretas para llevarlo a la práctica.'
};

async function getCfg() {
  const s = await chrome.storage.local.get(['serverUrl', 'token', 'activeChatId']);
  return {
    serverUrl: (s.serverUrl || DEFAULT_CFG.serverUrl).replace(/\/+$/, ''),
    token: DEFAULT_CFG.token || s.token || '',
    activeChatId: s.activeChatId || ''
  };
}

async function api(path, method = 'GET', body = null) {
  const cfg = await getCfg();
  const opts = { method, headers: { 'x-corvy-token': cfg.token } };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(`${cfg.serverUrl}${path}`, opts);
  const d = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  if (!r.ok || d.ok === false) throw new Error(d.message || d.error || `HTTP ${r.status}`);
  return d;
}

function extractFiles(raw) {
  const files = [];
  const seen = new Set();
  String(raw || '').replace(/\[ARCHIVO:\s*([^\]]+)\]/gi, (_, p) => {
    const c = p.trim();
    if (c && !seen.has(c)) { seen.add(c); files.push(c); }
    return '';
  });
  return files;
}
// Texto simple: sin la ruta del archivo (sale como enlace de descarga) ni marcas de markdown.
const cleanText = (text) => String(text || '')
  .replace(/\[ARCHIVO:[^\]]*\][ \t]*/gi, '')
  .replace(/\[([^\]\n]+)\]\(file:[^)\n]*\)/gi, '$1')
  .replace(/^[ \t]*```.*$\n?/gm, '')
  .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
  .replace(/\*\*([^*\n]+)\*\*/g, '$1')
  .replace(/`/g, '')
  .replace(/^[ \t]*[-*][ \t]+/gm, '• ')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

async function activeTab() {
  try { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); return tab || null; } catch { return null; }
}

function setStatus(ok) {
  $('extDot').classList.toggle('on', !!ok);
  $('extText').textContent = ok ? 'Contigo' : 'Sin conexión';
}

// ---------- Mensajes ----------
function scrollEnd() { const v = $('chatView'); v.scrollTop = v.scrollHeight; }

function appendUser(text) {
  const div = document.createElement('div');
  div.className = 'msg-u';
  div.textContent = text;
  $('log').appendChild(div);
  scrollEnd();
}

// Respuesta de Corvy: etiqueta, texto, descargas y "Llevar a mis notas".
async function appendAnswer(text, meta = 'Corvy') {
  const cfg = await getCfg();
  const box = document.createElement('div');
  box.className = 'answer';
  const label = document.createElement('div');
  label.className = 'answer-label';
  label.innerHTML = '<img src="icons/icon48.png" alt=""><span>Corvy</span><span class="meta"></span>';
  label.querySelector('.meta').textContent = meta;
  const body = document.createElement('div');
  body.className = 'answer-body';
  body.textContent = cleanText(text);
  box.append(label, body);

  const files = extractFiles(text);
  if (files.length) {
    const wrap = document.createElement('div');
    wrap.className = 'dl-wrap';
    for (const f of files) {
      const a = document.createElement('a');
      a.className = 'dl';
      const base = f.split(/[\\/]/).pop();
      a.textContent = `Descargar ${base}`;
      a.href = `${cfg.serverUrl}/api/download?path=${encodeURIComponent(f)}${dlToken ? `&dl=${encodeURIComponent(dlToken)}` : ''}`;
      a.download = base;
      wrap.appendChild(a);
    }
    box.appendChild(wrap);
  }
  const save = document.createElement('button');
  save.className = 'save-note';
  save.textContent = 'Llevar a mis notas';
  save.hidden = !cleanText(text);
  save.addEventListener('click', async () => {
    const tab = await activeTab();
    await addNote(cleanText(body.textContent), tab);
    save.textContent = '✓ Añadido a tus notas';
    save.classList.add('saved');
    save.disabled = true;
  });
  box.appendChild(save);
  $('log').appendChild(box);
  scrollEnd();
  return { box, body, label, save };
}

function updateWelcome() {
  $('welcome').hidden = $('log').children.length > 0;
  document.querySelectorAll('.action-list > button').forEach((b) => { b.disabled = !includeTab; });
  $('ctxHint').hidden = includeTab;
}

// ---------- Conversaciones ----------
async function refreshThreads() {
  const d = await api('/api/chats');
  const sel = $('threadSelect');
  sel.innerHTML = '';
  for (const c of d.chats || []) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.title || 'Chat'} (${c.count || 0})`;
    sel.appendChild(opt);
  }
  if (!activeChatId && d.chats?.length) activeChatId = d.chats[0].id;
  if (activeChatId) sel.value = activeChatId;
}

async function loadThread(id) {
  activeChatId = id || '';
  await chrome.storage.local.set({ activeChatId });
  $('log').innerHTML = '';
  if (activeChatId) {
    const d = await api(`/api/chat/thread?id=${encodeURIComponent(activeChatId)}`);
    for (const t of d.chat.turns || []) {
      if (t.q) appendUser(t.q.replace(/^\[Pestaña activa del navegador:[^\]]*\]\s*/, ''));
      if (t.a) await appendAnswer(t.a, [t.engine || 'Corvy', (t.t || '').slice(11, 16)].filter(Boolean).join(' · '));
    }
  }
  updateWelcome();
}

async function sendText(rawText) {
  const val = String(rawText || '').trim();
  if (!val) return;
  $('btnSend').disabled = true;

  let promptVal = val;
  if (includeTab) {
    const tab = await activeTab();
    if (tab) promptVal = `[Pestaña activa del navegador: tabId=${tab.id}, título="${tab.title || ''}", url=${tab.url || ''}]\n\n${val}`;
  }

  appendUser(val);
  updateWelcome();
  const holder = await appendAnswer('', 'pensando…');
  const stepEl = document.createElement('div');
  stepEl.className = 'step';
  stepEl.textContent = 'Pensando…';
  holder.box.insertBefore(stepEl, holder.body);

  try {
    const start = await api('/api/chat/send', 'POST', { value: promptVal, chatId: activeChatId || undefined, engine: engine || undefined });
    if (start.chatId && start.chatId !== activeChatId) {
      activeChatId = start.chatId;
      await chrome.storage.local.set({ activeChatId });
      refreshThreads().catch(() => {});
    }
    const t0 = Date.now();
    const deadline = t0 + 15 * 60000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 450));
      const job = await api(`/api/chat/job?id=${encodeURIComponent(start.jobId)}`);
      if (job.status === 'running') {
        if (job.partial) { holder.body.textContent = cleanText(job.partial); scrollEnd(); }
        const s = Math.round((Date.now() - t0) / 1000);
        stepEl.textContent = job.step ? `${job.step}${job.stepDetail ? `: ${job.stepDetail}` : ''} · ${s}s` : `Trabajando… ${s}s`;
      }
      if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
        holder.box.remove();
        await appendAnswer(job.message, `${start.engine || 'Corvy'} · ${Math.round((job.ms || (Date.now() - t0)) / 1000)}s`);
        refreshThreads().catch(() => {});
        break;
      }
    }
  } catch (e) {
    stepEl.remove();
    holder.body.textContent = `No se pudo: ${e.message}`;
    holder.save.hidden = true;
  } finally {
    $('btnSend').disabled = false;
  }
}

// "Explícame el texto resaltado": lee la selección de la página (si la página lo permite).
async function explainSelection() {
  const tab = await activeTab();
  let text = '';
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection() || '').trim() });
    text = String(result || '').slice(0, 2000);
  } catch {}
  if (!text) {
    await appendAnswer('Selecciona un texto en la página y vuelve a tocar "Explícame el texto resaltado".', 'Corvy');
    updateWelcome();
    return;
  }
  sendText(`Explícame en palabras simples este texto de la página, con un ejemplo:\n«${text}»`);
}

// ---------- Pestaña activa y contexto ----------
async function updateTabHint() {
  const tab = await activeTab();
  $('tabHint').textContent = tab ? (tab.title || tab.url || 'Pestaña sin título') : 'Sin pestaña';
  const icon = $('ctxIcon');
  const fav = icon.querySelector('img');
  if (tab?.favIconUrl && !tab.favIconUrl.startsWith('chrome://')) {
    const img = fav || document.createElement('img');
    img.alt = '';
    img.src = tab.favIconUrl;
    img.onerror = () => img.remove();
    if (!fav) { icon.innerHTML = ''; icon.appendChild(img); }
  }
}
function setIncludeTab(on) {
  includeTab = on;
  $('ctxSwitch').classList.toggle('on', on);
  $('ctxSwitch').setAttribute('aria-checked', String(on));
  $('ctxText').textContent = on
    ? 'Corvy ve el título y la dirección de esta pestaña, y puede leerla si se lo pides.'
    : 'Contexto apagado. Tú decides qué compartir.';
  chrome.storage.local.set({ includeTab: on });
  updateWelcome();
}

// ---------- Notas ----------
async function loadNotes() {
  notes = (await chrome.storage.local.get('corvyNotes')).corvyNotes || [];
  renderNotes();
}
async function saveNotes() { await chrome.storage.local.set({ corvyNotes: notes }); renderNotes(); }
async function addNote(text, tab) {
  const t = String(text || '').trim();
  if (!t) return;
  notes.push({ text: t.slice(0, 4000), title: tab?.title || '', url: tab?.url || '', at: new Date().toISOString() });
  await saveNotes();
}
function renderNotes() {
  $('notesCount').textContent = notes.length;
  const list = $('notesList');
  list.innerHTML = '';
  if (!notes.length) {
    const e = document.createElement('p');
    e.className = 'empty';
    e.textContent = 'Todavía no hay notas. Guarda una respuesta con "Llevar a mis notas" o escribe una aquí abajo.';
    list.appendChild(e);
    return;
  }
  notes.forEach((n, i) => {
    const card = document.createElement('div');
    card.className = 'note';
    const head = document.createElement('div');
    head.className = 'note-head';
    const src = document.createElement('span');
    src.textContent = n.url ? (() => { try { return new URL(n.url).hostname.replace(/^www\./, ''); } catch { return 'Nota'; } })() : 'Nota';
    const del = document.createElement('button');
    del.className = 'icon-btn';
    del.setAttribute('aria-label', `Eliminar nota ${i + 1}`);
    del.textContent = '×';
    del.addEventListener('click', () => { notes.splice(i, 1); saveNotes(); });
    head.append(src, del);
    const p = document.createElement('p');
    p.textContent = n.text;
    const small = document.createElement('small');
    const when = new Date(n.at).toLocaleDateString('es', { day: 'numeric', month: 'short' });
    if (n.url && /^https?:/i.test(n.url)) {
      const a = document.createElement('a');
      a.href = n.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = n.title || n.url;
      small.append(a, ` · ${when}`);
    } else small.textContent = when;
    card.append(head, p, small);
    list.appendChild(card);
  });
}

// ---------- Pestañas Conversar / Mis notas y ajustes ----------
function showTab(name) {
  const chat = name === 'chat';
  $('tabChat').classList.toggle('selected', chat);
  $('tabNotes').classList.toggle('selected', !chat);
  $('tabChat').setAttribute('aria-selected', String(chat));
  $('tabNotes').setAttribute('aria-selected', String(!chat));
  $('chatView').hidden = !chat;
  $('composer').hidden = !chat;
  $('notesView').hidden = chat;
}

async function loadModels() {
  try {
    const d = await api('/api/models');
    const fams = new Map();
    for (const m of (d.agy || []).filter((x) => x.available)) {
      const prev = fams.get(m.family);
      if (!prev || /medium/i.test(m.effort || '')) fams.set(m.family, m);
    }
    const sel = $('modelSelect');
    for (const [fam, m] of fams) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = fam;
      sel.appendChild(opt);
    }
    sel.value = engine;
    if (sel.value !== engine) { engine = ''; sel.value = ''; }
    $('modelLabel').textContent = sel.options[sel.selectedIndex]?.textContent.replace(/ \(Corvy elige\)/, '') || 'Automático';
  } catch {}
}

async function init() {
  const cfg = await getCfg();
  activeChatId = cfg.activeChatId;
  const prefs = await chrome.storage.local.get(['includeTab', 'sideEngine']);
  engine = prefs.sideEngine || '';
  setIncludeTab(prefs.includeTab !== false);

  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    if (!chrome.runtime.lastError && res) setStatus(res.connected);
  });

  await loadNotes();
  try {
    const st = await api('/api/status');
    dlToken = st.dlToken || '';
    await refreshThreads();
    await loadThread(activeChatId);
    loadModels();
  } catch (e) {
    await appendAnswer(`No pude conectar con corvyOS (${e.message}). Revisa en el ícono de la extensión que el servidor y el token coincidan.`, 'Error');
    updateWelcome();
  }

  await updateTabHint();
  chrome.tabs.onActivated.addListener(updateTabHint);
  chrome.tabs.onUpdated.addListener((_, info) => { if (info.title || info.favIconUrl) updateTabHint(); });

  $('ctxSwitch').addEventListener('click', () => setIncludeTab(!includeTab));
  $('tabChat').addEventListener('click', () => showTab('chat'));
  $('tabNotes').addEventListener('click', () => showTab('notes'));
  const toggleSettings = () => {
    const open = $('settings').hidden;
    $('settings').hidden = !open;
    $('btnSettings').classList.toggle('selected', open);
    $('btnSettings').setAttribute('aria-expanded', String(open));
  };
  $('btnSettings').addEventListener('click', toggleSettings);
  $('modelBtn').addEventListener('click', toggleSettings);
  $('modelSelect').addEventListener('change', (e) => {
    engine = e.target.value;
    chrome.storage.local.set({ sideEngine: engine });
    $('modelLabel').textContent = e.target.options[e.target.selectedIndex].textContent.replace(/ \(Corvy elige\)/, '');
  });
  $('threadSelect').addEventListener('change', (e) => loadThread(e.target.value));
  $('btnNew').addEventListener('click', async () => {
    const d = await api('/api/chat/thread', 'POST', { action: 'create', title: 'Nuevo chat' });
    await refreshThreads();
    await loadThread(d.chat.id);
    showTab('chat');
  });
  $('btnClose').addEventListener('click', () => window.close());
  $('btnPanel').addEventListener('click', async () => chrome.tabs.create({ url: (await getCfg()).serverUrl }));

  document.querySelectorAll('.action-list > button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.act === 'selection') explainSelection();
      else sendText(ACTIONS[btn.dataset.act]);
    });
  });

  $('formSend').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('input').value;
    $('input').value = '';
    $('input').style.height = '';
    sendText(v);
  });
  $('input').addEventListener('input', (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${e.target.scrollHeight}px`;
  });
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('formSend').requestSubmit();
    }
  });

  $('noteInput').addEventListener('input', () => { $('noteAdd').disabled = !$('noteInput').value.trim(); });
  $('noteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await addNote($('noteInput').value, null);
    $('noteInput').value = '';
    $('noteAdd').disabled = true;
  });

  // Pedido que dejó la ventana rápida (p. ej. "Resumir página").
  const { pendingPrompt } = await chrome.storage.local.get('pendingPrompt');
  if (pendingPrompt) {
    await chrome.storage.local.remove('pendingPrompt');
    sendText(pendingPrompt);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'ext_status') setStatus(msg.connected);
});

init();
