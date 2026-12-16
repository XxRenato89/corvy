const DEFAULT_CFG = {
  serverUrl: 'http://127.0.0.1:4322',
  token: (self.CORVY_LOCAL && self.CORVY_LOCAL.token) || ''
};
const GROUP_TITLE = 'Corvy'; // mismo título que usa background.js

const $ = (id) => document.getElementById(id);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u || ''; } };

function setStatus(ok, info) {
  $('dot').classList.toggle('on', !!ok);
  if (!ok) $('statusText').textContent = 'Sin conexión';
  else if (info && info.miniConnected && !info.corvyConnected) $('statusText').textContent = 'Contigo · Mini-Corvy';
  else $('statusText').textContent = 'Contigo';
}

function setFav(img, url) {
  if (url && !url.startsWith('chrome://')) img.src = url;
  else img.removeAttribute('src');
  img.onerror = () => img.removeAttribute('src');
}

async function corvyTabs() {
  const groups = await chrome.tabGroups.query({ title: GROUP_TITLE });
  if (!groups.length) return [];
  const ids = new Set(groups.map((g) => g.id));
  return (await chrome.tabs.query({})).filter((t) => ids.has(t.groupId));
}

async function renderList() {
  const [tabs, s] = await Promise.all([corvyTabs(), chrome.storage.session.get('lastWorkTab').catch(() => ({}))]);
  const list = $('list');
  list.innerHTML = '';
  $('count').textContent = tabs.length;
  $('btnUngroup').hidden = $('btnCloseAll').hidden = !tabs.length;
  if (!tabs.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = 'Cuando Corvy abra o use una página, aparecerá aquí y en el grupo "Corvy" de tus pestañas.';
    list.appendChild(e);
    return;
  }
  for (const t of tabs) {
    const b = document.createElement('button');
    b.className = 'item';
    b.title = t.url || '';
    const fav = document.createElement('img');
    fav.className = 'fav';
    fav.alt = '';
    setFav(fav, t.favIconUrl);
    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.innerHTML = '<div class="t1"></div><div class="t2"></div>';
    txt.firstChild.textContent = t.title || 'Sin título';
    txt.lastChild.textContent = hostOf(t.url);
    b.append(fav, txt);
    if (t.id === s?.lastWorkTab) {
      const live = document.createElement('span');
      live.className = 'live';
      live.innerHTML = '<span class="dot on"></span>Ahora';
      b.appendChild(live);
    }
    b.addEventListener('click', async () => {
      await chrome.tabs.update(t.id, { active: true });
      await chrome.windows.update(t.windowId, { focused: true });
      window.close();
    });
    list.appendChild(b);
  }
}

async function openSide(prompt) {
  if (prompt) await chrome.storage.local.set({ pendingPrompt: prompt });
  const win = await chrome.windows.getCurrent();
  await chrome.sidePanel.open({ windowId: win.id });
  window.close();
}

async function init() {
  const cfg = await chrome.storage.local.get(['serverUrl', 'token']);
  $('serverUrl').value = cfg.serverUrl || DEFAULT_CFG.serverUrl;
  $('token').value = cfg.token || DEFAULT_CFG.token;

  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    setStatus(!chrome.runtime.lastError && res?.connected, res);
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    $('tabTitle').textContent = tab.title || 'Sin título';
    $('tabHost').textContent = hostOf(tab.url) || 'Sin dirección';
    setFav($('tabFav'), tab.favIconUrl);
  }
  renderList();

  $('btnSide').addEventListener('click', () => openSide());
  $('btnAnalyze').addEventListener('click', () => openSide('Lee esta pestaña y quédate con lo esencial: 3 puntos clave y una frase final.'));
  $('btnPanel').addEventListener('click', () => {
    chrome.tabs.create({ url: ($('serverUrl').value || DEFAULT_CFG.serverUrl).trim().replace(/\/+$/, '') });
  });
  $('btnUngroup').addEventListener('click', async () => {
    const ids = (await corvyTabs()).map((t) => t.id);
    if (ids.length) await chrome.tabs.ungroup(ids);
    renderList();
  });
  $('btnCloseAll').addEventListener('click', async () => {
    const ids = (await corvyTabs()).map((t) => t.id);
    if (ids.length) await chrome.tabs.remove(ids);
    renderList();
  });
  $('btnSave').addEventListener('click', async () => {
    const serverUrl = ($('serverUrl').value || DEFAULT_CFG.serverUrl).trim().replace(/\/+$/, '');
    const token = ($('token').value || DEFAULT_CFG.token).trim();
    await chrome.storage.local.set({ serverUrl, token });
    $('statusText').textContent = 'Reconectando…';
    chrome.runtime.sendMessage({ type: 'reconnect' }, () => {
      setTimeout(() => chrome.runtime.sendMessage({ type: 'get_status' }, (r) => setStatus(r?.connected, r)), 600);
    });
  });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'ext_status') setStatus(msg.connected, msg);
});

init();
