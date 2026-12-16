#!/usr/bin/env node
/**
 * Corvy (Archi Corvy) — Respaldo y restauración rápida de BD local antes de migraciones (0 tokens).
 * Soporta archivos SQLite (.db/.sqlite/.sqlite3) y dumps Postgres (pg_dump si está instalado).
 *
 *   node src/tools/db-snap.js save <ruta-sqlite-o-url-pg> [nombre]
 *   node src/tools/db-snap.js list
 *   node src/tools/db-snap.js restore <archivo-snap> <ruta-destino-sqlite>
 *   node src/tools/db-snap.js selftest
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const DEFAULT_DIR = require('../paths').dbSnapDir();

function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
}

function saveSnap(target, label = '', outDir = DEFAULT_DIR) {
  if (!target) throw new Error('Indica la ruta del archivo SQLite o URL de Postgres.');
  fs.mkdirSync(outDir, { recursive: true });
  const safe = String(label || path.basename(target).replace(/[^a-z0-9._-]+/gi, '_')).slice(0, 40);

  if (/^postgres(ql)?:\/\//i.test(target)) {
    const dst = path.join(outDir, `${safe || 'pg'}-${stamp()}.sql`);
    execFileSync('pg_dump', ['--no-owner', '--no-privileges', '-f', dst, target], { timeout: 60000, windowsHide: true });
    return { ok: true, kind: 'postgres', path: dst, bytes: fs.statSync(dst).size };
  }

  const src = path.resolve(target);
  if (!fs.existsSync(src)) throw new Error(`No existe el archivo de BD: ${src}`);
  const ext = path.extname(src) || '.db';
  const dst = path.join(outDir, `${safe || 'sqlite'}-${stamp()}${ext}`);
  fs.copyFileSync(src, dst);
  return { ok: true, kind: 'sqlite', path: dst, bytes: fs.statSync(dst).size };
}

function listSnaps(outDir = DEFAULT_DIR) {
  if (!fs.existsSync(outDir)) return [];
  return fs.readdirSync(outDir)
    .map((name) => {
      const full = path.join(outDir, name);
      const st = fs.statSync(full);
      return { name, path: full, bytes: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function restoreSqlite(snapPath, destPath) {
  const src = path.resolve(snapPath);
  const dst = path.resolve(destPath);
  if (!fs.existsSync(src)) throw new Error(`No existe el respaldo: ${src}`);
  if (fs.existsSync(dst)) fs.copyFileSync(dst, `${dst}.before-restore`);
  fs.copyFileSync(src, dst);
  return { ok: true, restored: dst, backupPrev: fs.existsSync(`${dst}.before-restore`) ? `${dst}.before-restore` : null };
}

function selftest() {
  const assert = require('assert');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-dbsnap-'));
  const db = path.join(tmp, 'app.sqlite');
  const snaps = path.join(tmp, 'snaps');
  fs.writeFileSync(db, 'v1');
  const saved = saveSnap(db, 'test', snaps);
  assert.ok(fs.existsSync(saved.path));
  fs.writeFileSync(db, 'v2-broken');
  restoreSqlite(saved.path, db);
  assert.strictEqual(fs.readFileSync(db, 'utf8'), 'v1');
  assert.strictEqual(listSnaps(snaps).length, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK db-snap.js');
}

module.exports = { DEFAULT_DIR, saveSnap, listSnaps, restoreSqlite };

if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2);
  try {
    if (cmd === 'selftest') selftest();
    else if (cmd === 'save') console.log(JSON.stringify(saveSnap(a, b), null, 2));
    else if (cmd === 'list') console.log(JSON.stringify(listSnaps(), null, 2));
    else if (cmd === 'restore') console.log(JSON.stringify(restoreSqlite(a, b), null, 2));
    else console.log('Uso: node src/tools/db-snap.js save <db> [nombre] | list | restore <snap> <dest> | selftest');
  } catch (e) { console.error('ERROR:', e.message); process.exit(1); }
}
