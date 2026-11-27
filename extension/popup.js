const DEFAULT_CFG = {
  serverUrl: 'http://127.0.0.1:4322',
  token: (self.CORVY_LOCAL && self.CORVY_LOCAL.token) || ''
};

const $ = (id) => document.getElementById(id);

function setStatus(ok) {
  const pill = $('statusPill');
  pill.textContent = ok ? 'Conectado' : 'Desconectado';
  pill.classList.toggle('on', !!ok);
}

async function init() {
  const cfg = await chrome.storage.local.get(['serverUrl', 'token']);
  $('serverUrl').value = cfg.serverUrl || DEFAULT_CFG.serverUrl;
  $('token').value = cfg.token || DEFAULT_CFG.token;

  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    if (!chrome.runtime.lastError && res) setStatus(res.connected);
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    $('tabTitle').textContent = tab.title || 'Sin título';
    $('tabUrl').textContent = tab.url || '';
  }

  $('btnSide').addEventListener('click', async () => {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
    window.close();
  });

  $('btnAnalyze').addEventListener('click', async () => {
    await chrome.storage.local.set({ pendingPrompt: 'Analiza la pestaña actual y resúmeme lo importante.' });
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
    window.close();
  });

  $('btnPanel').addEventListener('click', () => {
    const url = ($('serverUrl').value || DEFAULT_CFG.serverUrl).trim().replace(/\/+$/, '');
    chrome.tabs.create({ url });
  });

  $('btnSave').addEventListener('click', async () => {
    const serverUrl = ($('serverUrl').value || DEFAULT_CFG.serverUrl).trim().replace(/\/+$/, '');
    const token = ($('token').value || DEFAULT_CFG.token).trim();
    await chrome.storage.local.set({ serverUrl, token });
    chrome.runtime.sendMessage({ type: 'reconnect' }, () => {
      setTimeout(() => {
        chrome.runtime.sendMessage({ type: 'get_status' }, (r) => {
          if (r) setStatus(r.connected);
        });
      }, 600);
    });
  });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'ext_status') setStatus(msg.connected);
});

init();
