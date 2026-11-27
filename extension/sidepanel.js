const DEFAULT_CFG = {
  serverUrl: 'http://127.0.0.1:4322',
  token: (self.CORVY_LOCAL && self.CORVY_LOCAL.token) || ''
};

const $ = (id) => document.getElementById(id);
let activeChatId = '';
let dlToken = '';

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

async function appendMsg(role, text, meta = '') {
  const cfg = await getCfg();
  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'u' : 'b'}`;
  const body = document.createElement('div');
  body.textContent = String(text || '').replace(/\[ARCHIVO:\s*([^\]]+)\]\s*/gi, (_, p) => `${p.trim()}\n`).trim();
  div.appendChild(body);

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
    div.appendChild(wrap);
  }

  const m = document.createElement('div');
  m.className = 'meta';
  m.textContent = meta;
  div.appendChild(m);
  $('log').appendChild(div);
  $('log').scrollTop = $('log').scrollHeight;
  return { div, body, m };
}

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
  if (!activeChatId) {
    await appendMsg('bot', 'Listo para analizar o controlar tu navegador.', 'Corvy');
    return;
  }
  const d = await api(`/api/chat/thread?id=${encodeURIComponent(activeChatId)}`);
  for (const t of d.chat.turns || []) {
    if (t.q) await appendMsg('user', t.q, (t.t || '').slice(11, 16));
    if (t.a) await appendMsg('bot', t.a, [t.engine || 'Corvy', t.task].filter(Boolean).join(' · '));
  }
  if (!(d.chat.turns || []).length) {
    await appendMsg('bot', 'Conversación nueva. Pregúntame sobre la pestaña abierta o pídeme una tarea.', 'Corvy');
  }
}

async function sendText(rawText) {
  const val = String(rawText || '').trim();
  if (!val) return;
  $('btnSend').disabled = true;

  let promptVal = val;
  if ($('chkTab').checked) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        promptVal = `[Pestaña activa del navegador: tabId=${tab.id}, título="${tab.title || ''}", url=${tab.url || ''}]\n\n${val}`;
      }
    } catch {}
  }

  await appendMsg('user', val, 'Ahora');
  const holder = await appendMsg('bot', '', 'Corvy');
  const stepEl = document.createElement('div');
  stepEl.className = 'step';
  stepEl.textContent = 'Pensando…';
  holder.div.insertBefore(stepEl, holder.m);

  try {
    const start = await api('/api/chat/send', 'POST', { value: promptVal, chatId: activeChatId || undefined });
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
        if (job.partial) { holder.body.textContent = job.partial; $('log').scrollTop = $('log').scrollHeight; }
        const s = Math.round((Date.now() - t0) / 1000);
        stepEl.textContent = job.step ? `${job.step}${job.stepDetail ? `: ${job.stepDetail}` : ''} · ${s}s` : `Trabajando… ${s}s`;
      }
      if (job.status === 'done') {
        stepEl.remove();
        holder.div.remove();
        await appendMsg('bot', job.message, `${start.engine || 'Corvy'} · ${Math.round((job.ms || (Date.now() - t0)) / 1000)}s`);
        refreshThreads().catch(() => {});
        break;
      }
    }
  } catch (e) {
    stepEl.remove();
    holder.body.textContent = `Error: ${e.message}`;
  } finally {
    $('btnSend').disabled = false;
  }
}

async function updateTabHint() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    $('tabHint').textContent = tab ? `Pestaña: ${(tab.title || tab.url || '').slice(0, 34)}` : 'Incluir pestaña activa';
  } catch {}
}

async function init() {
  const cfg = await getCfg();
  activeChatId = cfg.activeChatId;

  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    if (!chrome.runtime.lastError && res) $('extDot').classList.toggle('on', !!res.connected);
  });

  try {
    const st = await api('/api/status');
    dlToken = st.dlToken || '';
    await refreshThreads();
    await loadThread(activeChatId);
  } catch (e) {
    await appendMsg('bot', `No pude conectar con corvyOS (${e.message}). Revisa en el icono de la extensión que el servidor y token coincidan.`, 'Error');
  }

  await updateTabHint();
  chrome.tabs.onActivated.addListener(updateTabHint);

  $('threadSelect').addEventListener('change', (e) => loadThread(e.target.value));
  $('btnNew').addEventListener('click', async () => {
    const d = await api('/api/chat/thread', 'POST', { action: 'create', title: 'Nuevo chat' });
    await refreshThreads();
    await loadThread(d.chat.id);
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

  document.querySelectorAll('.chip[data-q]').forEach((btn) => {
    btn.addEventListener('click', () => sendText(btn.dataset.q));
  });

  const { pendingPrompt } = await chrome.storage.local.get('pendingPrompt');
  if (pendingPrompt) {
    await chrome.storage.local.remove('pendingPrompt');
    sendText(pendingPrompt);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'ext_status') $('extDot').classList.toggle('on', !!msg.connected);
});

init();
