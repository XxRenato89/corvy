/** Corvy — Rutas permitidas, listado de carpetas y carpetas del panel web. */
const fs = require('fs');
const path = require('path');

async function readRaw(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > maxBytes) throw new Error(`Archivo mayor a ${Math.round(maxBytes / 1048576)} MB.`);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
const ASSETS_DIR = path.join(__dirname, '..', '..', '..', 'assets');
const WEB_DIST_DIR = path.join(__dirname, '..', '..', '..', 'web', 'dist');
const PUBLIC_ASSETS = new Set(['/assets/corvy.jpg', '/assets/corvy.ico', '/manifest.webmanifest']);
function isAllowedPath(targetPath, allowedRoots) {
  const resolved = path.resolve(targetPath).toLowerCase();
  return allowedRoots.some((root) => {
    const r = path.resolve(root).toLowerCase();
    return resolved === r || resolved.startsWith(r + path.sep);
  });
}
function listDirectoryEntries(dirPath, mediaTools) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  return entries
    .filter((e) => !e.name.startsWith('.git') && e.name !== 'node_modules')
    .slice(0, 80)
    .map((e) => {
      const full = path.join(dirPath, e.name);
      let size = 0;
      let mtime = 0;
      try {
        const st = fs.statSync(full);
        size = st.size;
        mtime = st.mtimeMs;
      } catch {}
      const kind = e.isDirectory() ? 'dir' : mediaTools.kindOf(e.name);
      const formats = e.isDirectory() ? [] : (mediaTools.TOOLS[kind] || []).filter(([k]) => mediaTools.FORMATS[k]).map(([k, label]) => ({ id: k, label }));
      return { name: e.name, path: full, isDir: e.isDirectory(), size, mtime, kind, formats };
    })
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || b.mtime - a.mtime);
}

module.exports = { ASSETS_DIR, WEB_DIST_DIR, PUBLIC_ASSETS, isAllowedPath, listDirectoryEntries, readRaw };
