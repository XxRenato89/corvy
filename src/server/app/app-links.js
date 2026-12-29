/** Corvy — Servidor. APKs, proyectos de Vercel y Expo que hay en la carpeta de Proyectos. */
const fs = require('fs');
const path = require('path');

module.exports = (core) => {
  const { PROYECTOS_DIR, HOME } = core;

  const SCAN_SKIP = new Set(['node_modules', '.git', 'venv', '.venv', '.expo', '.next', '__pycache__', 'dist', 'build']);
  let scanCache = { at: 0, out: null };
  function scanAppsAndLinks() {
    // El recorrido de Proyectos es síncrono y lento: se reutiliza durante 60 s.
    if (scanCache.out && Date.now() - scanCache.at < 60000) return scanCache.out;
    const out = { expo: [], vercel: [], apks: [], forjaUrl: null };
    const seenVercel = new Set();
    const seenExpo = new Set();

    function walk(dir, depth = 0) {
      if (depth > 4 || !fs.existsSync(dir)) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (SCAN_SKIP.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === '.vercel' && fs.existsSync(path.join(full, 'project.json'))) {
            try {
              const pj = JSON.parse(fs.readFileSync(path.join(full, 'project.json'), 'utf8'));
              if (pj.projectName && !seenVercel.has(pj.projectName)) {
                seenVercel.add(pj.projectName);
                out.vercel.push({ name: pj.projectName, url: `https://${pj.projectName}.vercel.app` });
              }
            } catch {}
          } else {
            walk(full, depth + 1);
          }
        } else if (e.name === 'app.json') {
          try {
            const aj = JSON.parse(fs.readFileSync(full, 'utf8'));
            const easId = aj?.expo?.extra?.eas?.projectId;
            if (easId && !seenExpo.has(easId)) {
              seenExpo.add(easId);
              out.expo.push({ name: aj.expo.name || aj.expo.slug, easId, dir });
            }
          } catch {}
        } else if (e.name === 'studio-state.json') {
          try {
            const st = JSON.parse(fs.readFileSync(full, 'utf8'));
            if (st.tunnelUrl) out.forjaUrl = st.tunnelUrl;
          } catch {}
        } else if (e.name.toLowerCase().endsWith('.apk')) {
          out.apks.push({ name: e.name, path: full });
        }
      }
    }
    walk(PROYECTOS_DIR, 0);
    walk(path.join(HOME, 'Downloads'), 2);
    scanCache = { at: Date.now(), out };
    return out;
  }

  Object.assign(core, { scanAppsAndLinks });
};
