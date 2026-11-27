const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile, exec } = require('child_process');

const HOME = os.homedir();
// Resuelve gmail.cmd aunque el demonio arranque sin ~/.gemini/antigravity/bin en PATH.
const GMAIL_BIN = (process.env.PATH || '').includes('agy-plugin-cli')
  ? 'gmail'
  : ([
    path.join(HOME, '.gemini', 'antigravity', 'bin', 'gmail.cmd'),
    path.join(HOME, '.gemini', 'config', 'plugins', 'gmail', 'skills', 'gmail', 'scripts', 'gmail.cmd')
  ].find((p) => fs.existsSync(p)) || 'gmail');
const runGmail = (args) => execAsync('cmd.exe', ['/c', GMAIL_BIN, 'readonly', ...args, '--json'], { timeout: 20000 });

const AUTO_MAIL_RE = /(?:^|[<.\s_-])(no-?reply|do-?not-?reply|notifications?|newsletter|marketing|promo(?:ciones)?|ofertas?|alerts?|billing|boleta\w*|factura\w*|mailer-daemon|postmaster|news|updates?|automated|info|soporte|support)@|@deals\.|@e\./i;
function isHumanEmail(headers = []) {
  const h = (k) => headers.find((x) => x.name.toLowerCase() === k)?.value || '';
  if (h('list-unsubscribe') || h('list-id')) return false;
  if (/bulk|list|junk/i.test(h('precedence'))) return false;
  const autoSub = h('auto-submitted');
  if (autoSub && !/^no$/i.test(autoSub.trim())) return false;
  return !AUTO_MAIL_RE.test(h('from'));
}

// Todo es asíncrono a propósito: una llamada síncrona congela el bot entero (polling incluido) mientras dura.
function execAsync(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, ...opts }, (err, stdout) => {
      if (err) reject(err); else resolve(String(stdout));
    });
  });
}

async function runPsScript(scriptText, maxLen = 4000) {
  try {
    const res = await execAsync('powershell.exe', ['-NoProfile', '-Command', scriptText]);
    return res.trim().slice(0, maxLen);
  } catch (err) {
    return `Error: ${err.message}`;
  }
}

async function psJson(script) {
  try { return JSON.parse(await runPsScript(script)); } catch { return []; }
}

const toolbox = {
  getRunningApps: () => {
    return psJson(`Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress`);
  },

  getGmailSummary: async (limit = 4, query = 'label:INBOX category:primary is:unread', opts = {}) => {
    const humanOnly = opts.humanOnly !== false;
    try {
      const out = await runGmail(['search', query]);
      const m = out.match(/\[[\s\S]*\]/);
      if (!m) return { count: 0, items: [] };
      const list = JSON.parse(m[0]);
      const fetchN = humanOnly ? Math.max(limit, 8) : limit;
      if (fetchN <= 0) return { count: list.length, items: [] };
      const details = await Promise.all(list.slice(0, fetchN).map(async (item) => {
        try {
          const dm = (await runGmail(['get', item.id])).match(/\{[\s\S]*\}/);
          if (!dm) return null;
          const detail = JSON.parse(dm[0]);
          const headers = detail?.payload?.headers || [];
          if (humanOnly && !isHumanEmail(headers)) return null;
          return {
            id: item.id,
            from: headers.find(h => h.name.toLowerCase() === 'from')?.value || 'Desconocido',
            subject: headers.find(h => h.name.toLowerCase() === 'subject')?.value || '(Sin asunto)',
            date: headers.find(h => h.name.toLowerCase() === 'date')?.value || '',
            snippet: detail.snippet || ''
          };
        } catch { return null; }
      }));
      const filtered = details.filter(Boolean);
      return { count: humanOnly ? filtered.length : list.length, items: limit > 0 ? filtered.slice(0, limit) : [] };
    } catch (e) {
      return { count: 0, error: e.message, items: [] };
    }
  },

  readGmailMessage: async (id) => {
    const out = await runGmail(['get', String(id)]);
    const m = out.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Correo no encontrado');
    const detail = JSON.parse(m[0]);
    const headers = detail?.payload?.headers || [];
    const h = (k) => headers.find((x) => x.name.toLowerCase() === k)?.value || '';
    const texts = [];
    const walkParts = (p) => {
      if (!p) return;
      if (p.mimeType === 'text/plain' && p.body?.data) {
        texts.push(Buffer.from(p.body.data, 'base64url').toString('utf8'));
      }
      for (const sub of p.parts || []) walkParts(sub);
    };
    walkParts(detail.payload);
    return {
      id: detail.id,
      from: h('from'),
      to: h('to'),
      subject: h('subject'),
      date: h('date'),
      snippet: detail.snippet || '',
      body: (texts.join('\n').trim() || detail.snippet || '').slice(0, 8000)
    };
  },

  deployVercel: (projectPath) => new Promise((resolve) => {
    exec('npx vercel --prod --yes', { cwd: projectPath, encoding: 'utf8', timeout: 120000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: err.message, output: String(stdout || stderr || '').slice(-300) });
      const m = stdout.match(/https:\/\/[a-zA-Z0-9-]+\.vercel\.app/);
      resolve({ ok: true, url: m ? m[0] : null, output: stdout.slice(-300) });
    });
  }),

  getRenderServices: async () => {
    try {
      return { ok: true, output: (await execAsync('render.exe', ['services', 'list'])).trim() };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
};

module.exports = toolbox;
