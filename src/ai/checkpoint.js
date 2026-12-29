/**
 * Corvy — Puntos de restauración: cómo estaba todo antes de un pedido, para devolverlo entero con un botón.
 *
 * Dos vías, según dónde trabaje el pedido:
 *   carpeta de proyecto  una foto de la carpeta en un git aparte (data/undo/shadow): cubre lo que se edita, crea,
 *                        mueve o borra, también por PowerShell. No toca el .git del proyecto.
 *   archivo suelto       (Descargas, Documentos…) una copia de los archivos que nombra el comando.
 * Al terminar se saca una segunda foto: la diferencia es lo que cambió el pedido. Al deshacer, un archivo que
 * alguien cambió después se deja como está y se avisa.
 *
 *   before(id, targets)  foto previa (la guardia, antes de cada acción; el servidor la adelanta al empezar)
 *   after(id)            foto final            changes(id)   qué cambió
 *   apply(id, 'undo'|'redo', { force })        deshace o rehace
 *
 * No cubre: lo que ignora el .gitignore del proyecto (node_modules, compilados…) salvo que el comando lo nombre,
 * archivos pesados que el comando no nombra (5 MB; en workspace, 1 MB y multimedia), ni cambios fuera de los archivos (correos enviados, programas, ajustes de Windows).
 * Autotest: node src/ai/checkpoint.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const CORVY_ROOT = path.join(__dirname, '..', '..');
let DIR = path.join(CORVY_ROOT, 'data', 'undo');
let projectsDir = () => require('../paths').projectsDir();
const MAX_FILE = 20 * 1024 * 1024;
// Dentro de la foto de una carpeta; un archivo nombrado por el comando se copia igual, hasta MAX_FILE.
const PHOTO_MAX = 5 * 1024 * 1024;
const WORKSPACE_MAX = 1024 * 1024;
const MEDIA = /\.(png|jpe?g|webp|gif|bmp|mp4|mov|webm|mkv|avi|mp3|wav|ogg|m4a|zip|rar|7z|exe|dll|onnx|bin|psd|blend)$/i;
const PENDING_MS = 120000;
const MAX_FILES = 20000;
const MAX_LOOSE = 200;
const KEEP_DAYS = 7;
const EXCLUDE = ['node_modules/', '.venv/', 'venv/', '__pycache__/', 'target/', '.gradle/', '.next/', '.expo/', 'dist/', 'build/', '*.log', 'Thumbs.db'];

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const key = (p) => path.resolve(p).toLowerCase();
const inside = (p, root) => key(p) === key(root) || key(p).startsWith(key(root) + path.sep);
const exists = (p) => { try { return fs.statSync(p); } catch { return null; } };

// ---------------------------------------------------------------------------
// Ficha de cada pedido
// ---------------------------------------------------------------------------
const recordDir = (id) => { if (!/^[\w-]{1,60}$/.test(String(id))) throw new Error('Pedido inválido.'); return path.join(DIR, 'requests', id); };
const recordFile = (id) => path.join(recordDir(id), 'record.json');
const load = (id) => { try { return JSON.parse(fs.readFileSync(recordFile(id), 'utf8')); } catch { return null; } };
const save = (id, rec) => { fs.mkdirSync(recordDir(id), { recursive: true }); writeFileAtomic(recordFile(id), JSON.stringify(rec, null, 1), 'utf8'); };

/** Dos acciones a la vez del mismo pedido no se pisan la ficha. */
function locked(id, fn) {
  fs.mkdirSync(recordDir(id), { recursive: true });
  const lock = path.join(recordDir(id), 'lock');
  for (let i = 0; i < 100; i++) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch {
      const st = exists(lock);
      if (st && Date.now() - st.mtimeMs > 60000) { try { fs.unlinkSync(lock); } catch {} continue; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
  try { return fn(load(id) || { id, at: Date.now(), roots: [], files: [] }); } finally { try { fs.unlinkSync(lock); } catch {} }
}

// ---------------------------------------------------------------------------
// Carpetas: git aparte
// ---------------------------------------------------------------------------
const shadowOf = (root) => path.join(DIR, 'shadow', `${path.basename(root).replace(/[^\w-]/g, '_').slice(0, 30)}-${sha(key(root)).slice(0, 10)}`);

function git(root, args, { index = null, input, raw = false } = {}) {
  const env = { ...process.env, GIT_DIR: shadowOf(root), GIT_WORK_TREE: root, GIT_LITERAL_PATHSPECS: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_OPTIONAL_LOCKS: '0' };
  if (args[0] === 'check-ignore') delete env.GIT_LITERAL_PATHSPECS; // no la admite
  if (index) env.GIT_INDEX_FILE = index; else delete env.GIT_INDEX_FILE;
  const r = spawnSync('git', args, { cwd: root, env, input, encoding: raw ? 'buffer' : 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(String(r.stderr || r.error?.message || 'git falló').trim().split('\n')[0]);
  return r.stdout;
}

function ensureShadow(root) {
  const dir = shadowOf(root);
  if (exists(path.join(dir, 'HEAD'))) return;
  fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('git', ['init', '--bare', '-q', dir], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error('No pude crear el punto de restauración.');
  const config = [['core.bare', 'false'], ['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['core.quotepath', 'false'], ['core.fileMode', 'false'], ['gc.auto', '0']];
  for (const [k, v] of config) spawnSync('git', ['--git-dir', dir, 'config', k, v], { windowsHide: true });
  fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
  // Los bytes se guardan tal cual, aunque el proyecto pida convertir saltos de línea o use filtros.
  fs.writeFileSync(path.join(dir, 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding\n');
  fs.writeFileSync(path.join(dir, 'info', 'exclude'), EXCLUDE.join('\n') + '\n');
}

/** Lo que no entra en la foto por pesado. El workspace junta gigas de capturas y videos de prueba. */
function tooHeavy(root, name, st) {
  if (key(root) === key(path.join(CORVY_ROOT, 'workspace'))) return st.size > WORKSPACE_MAX || MEDIA.test(name);
  return st.size > PHOTO_MAX;
}

/** Foto de la carpeta → { tree, heavy, mark }: id del árbol, lo que quedó fuera por pesado y su huella. Usa su propio índice para no estorbar a otra foto simultánea. */
function snapshot(root) {
  ensureShadow(root);
  const base = path.join(shadowOf(root), 'index');
  const index = path.join(shadowOf(root), `index-${process.pid}-${Date.now()}`);
  try { fs.copyFileSync(base, index); } catch {}
  try {
    const names = [...new Set(git(root, ['ls-files', '-z', '-c', '-o', '--exclude-standard'], { index }).split('\0').filter(Boolean))].filter((n) => !n.endsWith('/'));
    if (names.length > MAX_FILES) throw new Error(`la carpeta tiene más de ${MAX_FILES} archivos`);
    const big = [], sizes = [];
    const keep = names.filter((n) => { const st = exists(path.join(root, n)); if (st && tooHeavy(root, n, st)) { big.push(n); sizes.push(`${n}:${st.size}:${st.mtimeMs}`); return false; } return true; });
    git(root, ['update-index', '--add', '--remove', '-z', '--stdin'], { index, input: keep.join('\0') + (keep.length ? '\0' : '') });
    if (big.length) git(root, ['update-index', '--force-remove', '-z', '--stdin'], { index, input: big.join('\0') + '\0' });
    const tree = git(root, ['write-tree'], { index }).trim();
    try { fs.copyFileSync(index, base); } catch {}
    return { tree, heavy: big, mark: sha(sizes.sort().join('\n')) };
  } finally {
    for (const f of [index, `${index}.lock`]) try { fs.unlinkSync(f); } catch {}
  }
}

function treeDiff(root, from, to) {
  const out = git(root, ['diff-tree', '-r', '-z', '--no-renames', '--raw', '--no-abbrev', from, to]).split('\0');
  const list = [];
  for (let i = 0; i + 1 < out.length; i += 2) {
    const m = out[i].match(/^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) (\w)/);
    if (m) list.push({ path: out[i + 1], status: { A: 'created', D: 'deleted' }[m[5]] || 'edited', before: /^0+$/.test(m[3]) ? null : m[3], after: /^0+$/.test(m[4]) ? null : m[4], mode: m[1] });
  }
  return list.filter((e) => e.mode !== '160000');
}

const blobHash = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const currentHash = (file) => { const st = exists(file); if (!st) return null; try { return st.isFile() ? blobHash(fs.readFileSync(file)) : 'dir'; } catch { return 'locked'; } };

// ---------------------------------------------------------------------------
// Qué respaldar antes de cada acción
// ---------------------------------------------------------------------------
/** Carpeta de trabajo dueña de una ruta: la de Corvy, el repositorio git más cercano o la carpeta dentro de Proyectos. */
function rootOf(p, projects = projectsDir()) {
  const full = path.resolve(p);
  const work = path.join(CORVY_ROOT, 'workspace');
  if (inside(full, DIR) || inside(full, path.join(CORVY_ROOT, 'data'))) return null;
  if (inside(full, work)) return work;
  const home = os.homedir();
  const tooWide = (d) => [home, path.join(home, 'Desktop'), path.join(home, 'Documents'), path.join(home, 'Downloads'), projects].filter(Boolean).some((w) => key(w) === key(d)) || path.dirname(d) === d;
  for (let d = exists(full)?.isDirectory() ? full : path.dirname(full); path.dirname(d) !== d; d = path.dirname(d)) {
    if (tooWide(d)) break;
    if (exists(path.join(d, '.git'))) return d;
  }
  if (projects && inside(full, projects) && key(full) !== key(projects)) {
    const child = path.join(projects, path.relative(projects, full).split(path.sep)[0]);
    if (exists(child)?.isDirectory()) return child;
  }
  return null;
}

const FILE_TOOLS = /write|edit|replace|create|patch|delete|move/i;
const READ_TOOLS = /^(read|view|list|ls|glob|grep|search|find|fetch|web|todo|manage_task|codebase)/i;
// Órdenes de Corvy que manejan el navegador o el PC: no tocan archivos del proyecto.
const NO_FILES = /^\s*(?:&\s*)?node(?:\.exe)?\s+["']?[^"';|&]*[\\/](?:browser-ctl|pc-ctl|launcher|ask|apps)\.js["']?(?=\s|$)[^;|&>]*$/i;

function expand(p) {
  return p.replace(/^~(?=[\\/])/, os.homedir()).replace(/\$\{?env:(\w+)\}?|%(\w+)%/gi, (m, a, b) => process.env[a || b] || m);
}

/** Rutas absolutas nombradas en un comando (también con ~, $env:X o %X%). */
function pathsIn(command) {
  const s = String(command || '');
  const start = '(?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\$\\{?env:\\w+\\}?[\\\\/]|%\\w+%[\\\\/])';
  const found = [];
  const rest = s.replace(new RegExp(`"(${start}[^"\\n]*)"|'(${start}[^'\\n]*)'`, 'gi'), (m, a, b) => { found.push(a || b); return ' '; });
  for (const m of rest.matchAll(new RegExp(`(?:^|[\\s=(,>])(${start}[^\\s"'\`|;,<>()]*)`, 'gi'))) found.push(m[1]);
  return [...new Set(found.map(expand).filter((p) => /^[A-Za-z]:/.test(p)).map((p) => path.normalize(p)))].slice(0, 40);
}

/** { roots, files } que podría tocar una herramienta del modelo. Lo que solo lee no necesita respaldo. */
function targetsOf(toolCall, cwd) {
  const name = toolCall?.name || '';
  const args = toolCall?.args || {};
  const strings = Object.entries(args).filter(([, v]) => typeof v === 'string');
  const command = strings.find(([k]) => /command/i.test(k))?.[1] || '';
  let paths = [];
  if (command) {
    if (NO_FILES.test(command)) return { roots: [], files: [] };
    paths = [args.Cwd || args.cwd || args.workdir || cwd, ...pathsIn(command)].filter(Boolean);
  } else {
    if (READ_TOOLS.test(name) || !FILE_TOOLS.test(name)) return { roots: [], files: [] };
    paths = strings.filter(([k, v]) => /file|path/i.test(k) && !/content/i.test(k) && v.length < 1000).map(([, v]) => path.resolve(cwd || '.', v));
  }
  const roots = new Map();
  const files = [];
  paths.forEach((p, i) => {
    const root = rootOf(p);
    if (root) roots.set(key(root), root);
    // El directorio de trabajo no es un archivo a copiar; lo demás se copia si queda fuera de una carpeta con foto o git lo ignora.
    if (!(command && i === 0) && !(root && key(root) === key(p))) files.push(p);
  });
  return { roots: [...roots.values()], files };
}

let SYSTEM_DIRS = ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'APPDATA', 'LOCALAPPDATA'].map((k) => process.env[k]).filter(Boolean);
const skipLoose = (p) => /[\\/](node_modules|\.git)([\\/]|$)/i.test(p) || inside(p, DIR) || SYSTEM_DIRS.some((d) => inside(p, d)) || /[*?]/.test(p);

function copyLoose(id, rec, file) {
  if (rec.files.length >= MAX_LOOSE || rec.files.some((f) => key(f.src) === key(file)) || skipLoose(file)) return false;
  const st = exists(file);
  if (st?.isDirectory()) {
    // Una carpeta entera suelta: se copian sus archivos si son pocos.
    let names = [];
    try { names = fs.readdirSync(file, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()); } catch {}
    if (names.length > MAX_LOOSE) { rec.partial = true; return false; }
    return names.map((e) => copyLoose(id, rec, path.join(e.parentPath || e.path, e.name))).some(Boolean);
  }
  if (!st) { rec.files.push({ src: path.resolve(file), copy: null }); return true; }
  if (!st.isFile() || st.size > MAX_FILE) { rec.partial = true; return false; }
  const copy = path.join(recordDir(id), `${rec.files.length}-${path.basename(file)}`);
  fs.copyFileSync(file, copy);
  rec.files.push({ src: path.resolve(file), copy: path.basename(copy), before: blobHash(fs.readFileSync(copy)) });
  return true;
}

const hasRoot = (rec, root) => !!rec?.roots.some((x) => key(x.root) === key(root));
const isPending = (rec, root) => !!rec?.pending?.some((x) => key(x.root) === key(root) && Date.now() - x.at < PENDING_MS);

/** Copia los archivos nombrados: rápido y siempre primero, aunque la foto de la carpeta demore. */
function copyNamed(id, files) {
  const rec0 = load(id);
  if (!files.some((f) => !rec0?.files.some((x) => key(x.src) === key(f)))) return;
  locked(id, (rec) => {
    for (const f of files) try { copyLoose(id, rec, f); } catch { rec.partial = true; }
    save(id, rec);
  });
}

function before(id, { roots = [], files = [] } = {}) {
  copyNamed(id, files);
  for (const root of roots) {
    // Otra foto de lo mismo ya va en camino: no se repite.
    const mine = !hasRoot(load(id), root) && locked(id, (rec) => {
      if (hasRoot(rec, root) || isPending(rec, root)) return false;
      rec.pending = [...(rec.pending || []).filter((x) => key(x.root) !== key(root)), { root, at: Date.now() }];
      save(id, rec);
      return true;
    });
    if (!mine) continue;
    // Sin el candado puesto: una foto larga no debe trabar las copias sueltas.
    let entry;
    try { const p = snapshot(root); entry = { root, before: p.tree, heavy: p.heavy, mark: p.mark }; } catch (e) { entry = { root, error: e.message }; }
    locked(id, (rec) => {
      rec.pending = (rec.pending || []).filter((x) => key(x.root) !== key(root));
      if (!hasRoot(rec, root)) rec.roots.push(entry);
      save(id, rec);
    });
  }
  return load(id);
}

/** Llamada desde la guardia: toma la foto sin pasar de `waitMs` (el hook se corta a los 5 s); si no alcanza, sigue sola. */
function beforeTool(id, toolCall, cwd, { waitMs = 3000 } = {}) {
  const targets = targetsOf(toolCall, cwd);
  if (!targets.roots.length && !targets.files.length) return;
  copyNamed(id, targets.files);
  const rec = load(id);
  const missing = targets.roots.filter((r) => !hasRoot(rec, r));
  if (!missing.length) return;
  const start = missing.filter((r) => !isPending(rec, r));
  if (start.length) spawn(process.execPath, [__filename, 'before', id, JSON.stringify({ roots: start })], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  const until = Date.now() + waitMs;
  const done = () => { const now = load(id); return missing.every((r) => hasRoot(now, r)); };
  while (Date.now() < until) { if (done()) return; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); }
  // La acción no espera más: la foto puede salir con parte del cambio ya hecho, y eso se avisa.
  locked(id, (r) => { r.partial = true; save(id, r); });
}

/** Segunda foto, al terminar el pedido. Devuelve lo que cambió. */
function after(id) {
  if (!load(id)) return [];
  // Una foto previa que todavía se está sacando: se espera, esto ya corre en segundo plano.
  while (load(id)?.pending?.some((x) => Date.now() - x.at < PENDING_MS)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  const photos = new Map();
  for (const r of load(id)?.roots || []) if (r.before) try { photos.set(r.root, snapshot(r.root)); } catch (e) { photos.set(r.root, { error: e.message }); }
  locked(id, (rec) => {
    for (const r of rec.roots) {
      const p = photos.get(r.root);
      if (!p) continue;
      if (p.error) { r.error = p.error; continue; }
      r.after = p.tree;
      if (p.mark !== r.mark) rec.partial = true;
      // Si pasó de pesado a liviano (o al revés), una de las fotos no lo tiene: no es un archivo nuevo ni borrado.
      r.heavy = [...new Set([...(r.heavy || []), ...p.heavy])];
    }
    for (const f of rec.files) f.after = currentHash(f.src);
    rec.files = rec.files.filter((f) => f.copy || f.after);
    rec.finished = Date.now();
    save(id, rec);
  });
  const list = changes(id);
  if (!list.length) fs.rmSync(recordDir(id), { recursive: true, force: true });
  prune();
  return list;
}

/** Lo que cambió el pedido: [{ file, status, name }]. */
function changes(id) {
  const rec = load(id);
  if (!rec?.finished) return [];
  const out = [];
  for (const r of rec.roots) {
    if (!r.before || !r.after || r.before === r.after) continue;
    const heavy = new Set(r.heavy || []);
    for (const d of treeDiff(r.root, r.before, r.after)) if (!heavy.has(d.path)) out.push({ ...d, file: path.join(r.root, d.path), root: r.root });
  }
  for (const f of rec.files) {
    if (f.after === (f.before || null)) continue;
    if (!f.copy && f.after === 'dir') continue;
    if (!out.some((o) => key(o.file) === key(f.src))) out.push({ file: f.src, status: f.copy ? (f.after ? 'edited' : 'deleted') : 'created', before: f.before || null, after: f.after || null, copy: f.copy });
  }
  return out;
}

const view = (id) => {
  const rec = load(id);
  if (!rec) return { files: [], undone: false, partial: false };
  return { files: changes(id).map((c) => ({ path: c.file, status: c.status })), undone: !!rec.undone, partial: !!rec.partial || rec.roots.some((r) => r.error) };
};

function contentOf(id, rec, c, which) {
  const hash = c[which];
  if (!hash) return null;
  if (c.root) return git(c.root, ['cat-file', 'blob', hash], { raw: true });
  if (which === 'before') return fs.readFileSync(path.join(recordDir(id), c.copy));
  return fs.readFileSync(path.join(recordDir(id), `redo-${sha(key(c.file)).slice(0, 12)}`));
}

function removeEmptyDirs(file, stop) {
  for (let d = path.dirname(file); stop && inside(d, stop) && key(d) !== key(stop); d = path.dirname(d)) { try { fs.rmdirSync(d); } catch { return; } }
}

/** Deshace (o rehace) el pedido. Un archivo que cambió después no se toca, salvo `force`. */
function apply(id, mode = 'undo', { force = false } = {}) {
  const rec0 = load(id);
  if (!rec0?.finished) return { ok: false, message: 'Ese pedido no tiene cambios guardados para deshacer.', done: [], conflicts: [], failed: [] };
  // Con force se puede repetir: es la segunda pasada, para lo que la primera no tocó.
  if (!force && (mode === 'undo' ? rec0.undone : !rec0.undone)) return { ok: false, message: mode === 'undo' ? 'Ese pedido ya está deshecho.' : 'Ese pedido no está deshecho.', done: [], conflicts: [], failed: [] };
  return locked(id, (rec) => {
    const [from, to] = mode === 'undo' ? ['after', 'before'] : ['before', 'after'];
    const done = [], conflicts = [], failed = [];
    for (const c of changes(id)) {
      const now = currentHash(c.file);
      if (now === c[to]) { done.push(c.file); continue; }
      if (now !== c[from] && !force) { conflicts.push(c.file); continue; }
      try {
        const data = contentOf(id, rec, c, to);
        // Lo que se pisa o borra queda guardado, por si se quiere rehacer.
        if (now && now !== 'dir' && !c.root && mode === 'undo') fs.copyFileSync(c.file, path.join(recordDir(id), `redo-${sha(key(c.file)).slice(0, 12)}`));
        if (now && force && now !== c[from]) fs.copyFileSync(c.file, path.join(recordDir(id), `forced-${Date.now()}-${path.basename(c.file)}`));
        if (data === null) { fs.unlinkSync(c.file); removeEmptyDirs(c.file, c.root); } else { fs.mkdirSync(path.dirname(c.file), { recursive: true }); fs.writeFileSync(c.file, data); }
        done.push(c.file);
      } catch (e) { failed.push(`${c.file} (${e.code || e.message})`); }
    }
    if (done.length) { rec.undone = mode === 'undo'; save(id, rec); }
    return { ok: done.length > 0, message: describe(mode, { done, conflicts, failed }), done, conflicts, failed };
  });
}

const names = (list) => list.slice(0, 6).map((f) => path.basename(f)).join(', ') + (list.length > 6 ? ` y ${list.length - 6} más` : '');
function describe(mode, { done, conflicts, failed }) {
  const lines = [];
  if (done.length) lines.push(mode === 'undo' ? `Listo, dejé ${done.length} archivo(s) como estaban antes del pedido: ${names(done)}.` : `Listo, volví a poner los cambios en ${done.length} archivo(s): ${names(done)}.`);
  if (conflicts.length) lines.push(`No toqué ${conflicts.length} que cambiaron después: ${names(conflicts)}.`);
  if (failed.length) lines.push(`No pude restaurar: ${failed.slice(0, 5).join(', ')}.`);
  return lines.join('\n') || 'No había nada que cambiar.';
}

/** El pedido más reciente con cambios sin deshacer. */
function latest() {
  let dirs = [];
  try { dirs = fs.readdirSync(path.join(DIR, 'requests')); } catch {}
  return dirs.map((d) => { try { return load(d); } catch { return null; } }).filter((r) => r?.finished && !r.undone).sort((a, b) => b.finished - a.finished)[0]?.id || null;
}

function prune(now = Date.now()) {
  let dirs = [];
  const base = path.join(DIR, 'requests');
  try { dirs = fs.readdirSync(base); } catch {}
  for (const d of dirs) { const st = exists(path.join(base, d)); if (st && now - st.mtimeMs > KEEP_DAYS * 864e5) fs.rmSync(path.join(base, d), { recursive: true, force: true }); }
  // Fotos de carpetas: se rehacen cada semana si ningún pedido guardado las necesita, para que no crezcan sin fin.
  const inUse = new Set();
  try { for (const d of fs.readdirSync(base)) for (const r of load(d)?.roots || []) inUse.add(path.basename(shadowOf(r.root))); } catch {}
  // También se van las que no se usan hace tiempo, y copias del formato anterior (sueltas en data/undo).
  let shadows = [];
  try { shadows = fs.readdirSync(path.join(DIR, 'shadow')); } catch {}
  for (const s of shadows) { const p = path.join(DIR, 'shadow', s); const st = exists(path.join(p, 'index')) || exists(p); const born = exists(path.join(p, 'HEAD')); if ((st && now - st.mtimeMs > 2 * KEEP_DAYS * 864e5) || (born && !inUse.has(s) && now - born.mtimeMs > KEEP_DAYS * 864e5)) fs.rmSync(p, { recursive: true, force: true }); }
  try { for (const f of fs.readdirSync(DIR, { withFileTypes: true })) if (f.isFile() && now - fs.statSync(path.join(DIR, f.name)).mtimeMs > KEEP_DAYS * 864e5) fs.unlinkSync(path.join(DIR, f.name)); } catch {}
}

/** Corre una orden de este archivo en otro proceso: git no bloquea al servidor. */
function inBackground(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename, ...args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', () => { try { resolve(JSON.parse(out)); } catch { resolve(null); } });
  });
}

module.exports = {
  before, beforeTool, after, changes, view, apply, latest, rootOf, targetsOf, pathsIn, load,
  beforeAsync: (id, targets) => inBackground(['before', id, JSON.stringify(targets)]),
  afterAsync: (id) => inBackground(['after', id]),
  /** Primera foto del workspace con calma, para que la guardia encuentre casi todo hecho. */
  warmAsync: () => inBackground(['warm']),
  applyAsync: (id, mode, { force = false } = {}) => inBackground(['apply', id, mode, force ? 'force' : '']),
  _setTest: (d, projects) => { DIR = d; projectsDir = () => projects; SYSTEM_DIRS = []; }
};

if (require.main === module) {
  const [cmd, id, arg, extra] = process.argv.slice(2);
  if (cmd === 'before') { before(id, JSON.parse(arg)); console.log('{"ok":true}'); }
  else if (cmd === 'warm') { try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {} snapshot(path.join(CORVY_ROOT, 'workspace')); console.log('{"ok":true}'); }
  else if (cmd === 'after') console.log(JSON.stringify(after(id).map((c) => ({ path: c.file, status: c.status }))));
  else if (cmd === 'apply') console.log(JSON.stringify(apply(id, arg, { force: extra === 'force' })));
  else if (cmd === 'test') require('./checkpoint-selftest').run(module.exports);
}
