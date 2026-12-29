#!/usr/bin/env node
/**
 * Corvy — Modelado 3D con Blender sin abrir su ventana: corre un script de Python, guarda el .blend, revisa la malla
 * (medidas, bordes abiertos, triángulos), exporta y saca vistas para comprobar cómo quedó.
 *
 *   node src/creative/blender.js status
 *   node src/creative/blender.js run <script.py> --out <modelo.blend> [--from <base.blend|glb|fbx|obj|stl>] [--export modelo.glb,modelo.stl]
 *   node src/creative/blender.js inspect <archivo>            medidas y problemas, sin modificarlo
 *   node src/creative/blender.js preview <archivo> [--camera]  solo las imágenes (--camera usa la de la escena)
 *   node src/creative/blender.js convert <entrada> <salida.glb|fbx|obj|stl|ply|usd>
 *   node src/creative/blender.js open <archivo.blend>          abre Blender en pantalla
 *     opciones: --views perspectiva,frente,lado,arriba|ninguna  --size 800  --timeout 300  --force (reemplaza la salida)
 *
 * Los scripts parten con "from blender_kit import *" (src/creative/blender_kit.py).
 * Autotest: node src/creative/blender.js test   (con Blender instalado además modela, exporta y revisa una pieza)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const KIT = path.join(__dirname, 'blender_kit.py');
const VIEWS = ['perspectiva', 'frente', 'lado', 'arriba'];
const FORMATS = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'ply', 'usd', 'usdc', 'usdz'];

/** blender.exe más nuevo instalado (o CORVY_BLENDER). */
function findBlender() {
  if (process.env.CORVY_BLENDER && fs.existsSync(process.env.CORVY_BLENDER)) return process.env.CORVY_BLENDER;
  const found = [];
  for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
    const dir = path.join(base, 'Blender Foundation');
    let names = [];
    try { names = fs.readdirSync(dir); } catch {}
    for (const n of names) {
      const exe = path.join(dir, n, 'blender.exe');
      if (fs.existsSync(exe)) found.push({ exe, v: Number((n.match(/(\d+(?:\.\d+)?)/) || [])[1]) || 0 });
    }
  }
  const steam = path.join(process.env['ProgramFiles(x86)'] || '', 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe');
  if (fs.existsSync(steam)) found.push({ exe: steam, v: 0 });
  return found.sort((a, b) => b.v - a.v)[0]?.exe || null;
}

/** Último error útil de Python, sin el ruido de Blender. */
function pythonError(out) {
  const i = out.lastIndexOf('Traceback (most recent call last)');
  const text = i >= 0 ? out.slice(i) : out;
  return text.split(/\r?\n/).filter((l) => l.trim() && !/blender_kit\.py|_principal|^\s*exec\(|Blender quit/.test(l)).slice(-8).join('\n');
}

/** Corre Blender en segundo plano y devuelve el informe de blender_kit.py. */
function execute(job, { timeoutMs = 300000, exe = findBlender() } = {}) {
  if (!exe) return Promise.reject(new Error('Blender no está instalado. Se baja gratis de blender.org.'));
  return new Promise((resolve, reject) => {
    // --disable-autoexec: un .blend ajeno no puede correr código al abrirse.
    const args = ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '3', '--python', KIT, '--', JSON.stringify(job)];
    const p = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let out = '';
    const add = (d) => { out = (out + d).slice(-400000); };
    p.stdout.setEncoding('utf8').on('data', add);
    p.stderr.setEncoding('utf8').on('data', add);
    let expired = false;
    const timer = setTimeout(() => { expired = true; p.kill(); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const m = out.match(/^CORVY_INFORME (.+)$/m);
      if (m && code === 0) return resolve(JSON.parse(m[1]));
      reject(new Error(expired ? `Blender no terminó en ${timeoutMs / 1000} s.` : `El script falló:\n${pythonError(out)}`));
    });
  });
}

function parseArgs(argv) {
  const o = { pos: [] };
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--(out|from|export|views|size|timeout)(?:=(.*))?$/);
    if (m) o[m[1]] = m[2] ?? argv[++i];
    else if (argv[i] === '--force' || argv[i] === '--camera') o[argv[i].slice(2)] = true;
    else o.pos.push(argv[i]);
  }
  return o;
}

const existing = (file) => {
  if (!file || !fs.existsSync(file)) throw new Error(`No existe: ${file || '(falta el archivo)'}`);
  return path.resolve(file);
};
/** No pisa un archivo que ya estaba, salvo --force. */
function output(file, force) {
  const full = path.resolve(file);
  if (fs.existsSync(full) && !force) throw new Error(`Ya existe ${full}. Usa otro nombre o --force para reemplazarlo.`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  return full;
}
function viewsOf(raw) {
  if (/^(ninguna|none|no)$/i.test(raw || '')) return [];
  const v = String(raw || VIEWS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = v.find((x) => !VIEWS.includes(x));
  if (bad) throw new Error(`Vista desconocida: ${bad}. Usa ${VIEWS.join(', ')}.`);
  return v;
}
function exportList(raw, base, force) {
  return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean).map((f) => {
    const ext = path.extname(f).slice(1).toLowerCase() || f.toLowerCase();
    if (!FORMATS.includes(ext)) throw new Error(`No sé exportar a "${ext}". Usa ${FORMATS.join(', ')}.`);
    return output(path.extname(f) ? path.resolve(path.dirname(base), f) : base.replace(/\.[^.\\/]+$/, `.${ext}`), force);
  });
}

function formatReport(r, extra = []) {
  const size = (m) => m.join(' × ');
  const lines = [`MODELO: ${r.objetos.length} objetos · ${r.triangulos} triángulos · ${size(r.medidas)} ${r.unidad} (ancho × fondo × alto) · base en z=${r.base_z}`];
  for (const o of r.objetos.slice(0, 40)) lines.push(`- ${o.nombre}: ${size(o.medidas)} · ${o.triangulos} tri${o.avisos.length ? ` · REVISAR: ${o.avisos.join('; ')}` : ' · OK'}`);
  if (r.objetos.length > 40) lines.push(`… y ${r.objetos.length - 40} más`);
  if (!r.objetos.length) lines.push('VACÍO: la escena no tiene mallas visibles.');
  lines.push(...extra);
  if (r.fotos.length) lines.push('VISTAS (ábrelas para comprobar la forma):', ...r.fotos.map((f) => `  ${path.normalize(f)}`));
  return lines.join('\n');
}

async function run(cmd, argv) {
  const o = parseArgs(argv);
  const opts = { timeoutMs: Math.max(10, Number(o.timeout) || 300) * 1000 };
  const photo = (base) => { const vistas = viewsOf(o.views); return vistas.length || o.camera ? { fotos: base.replace(/\.[^.\\/]+$/, ''), vistas, camara: !!o.camera, tam: Math.max(200, Math.min(2160, Number(o.size) || 800)) } : {}; };
  const tmpBase = (f) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-3d-')), path.basename(f));
  if (cmd === 'status') {
    const exe = findBlender();
    return exe ? `Blender: ${exe}` : 'Blender no está instalado (gratis en blender.org).';
  }
  if (cmd === 'run') {
    const script = existing(o.pos[0]);
    if (!o.out || !/\.blend$/i.test(o.out)) throw new Error('Falta --out <modelo.blend>');
    const guardar = output(o.out, o.force);
    const exportar = exportList(o.export, guardar, o.force);
    const r = await execute({ script, abrir: o.from ? existing(o.from) : '', guardar, exportar, ...photo(guardar) }, opts);
    return formatReport(r, [`GUARDADO: ${guardar}`, ...exportar.map((f) => `EXPORTADO: ${f}`)]);
  }
  if (cmd === 'inspect') return formatReport(await execute({ abrir: existing(o.pos[0]) }, opts));
  if (cmd === 'preview') { const f = existing(o.pos[0]); return formatReport(await execute({ abrir: f, ...photo(tmpBase(f)) }, opts)); }
  if (cmd === 'convert') {
    const f = existing(o.pos[0]);
    const exportar = exportList(path.resolve(o.pos[1] || ''), f, o.force);
    return formatReport(await execute({ abrir: f, exportar }, opts), exportar.map((x) => `EXPORTADO: ${x}`));
  }
  if (cmd === 'open') {
    const exe = findBlender();
    if (!exe) throw new Error('Blender no está instalado.');
    spawn(exe, [existing(o.pos[0])], { detached: true, stdio: 'ignore' }).unref();
    return 'Blender abierto. Espera la ventana con: pc-ctl.js wait "Blender"';
  }
  return 'Uso: blender.js status | run <script.py> --out <modelo.blend> [--from base] [--export glb,stl] | inspect | preview | convert | open';
}

module.exports = { findBlender, execute, formatReport, run };

async function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(viewsOf('ninguna'), []);
  assert.throws(() => viewsOf('atras'), /Vista desconocida/);
  assert.deepStrictEqual(parseArgs(['a.py', '--out', 'x.blend', '--force']), { pos: ['a.py'], out: 'x.blend', force: true });
  assert.throws(() => exportList('dwg', 'C:\\t\\a.blend'), /No sé exportar/);
  assert.match(pythonError('ruido\nTraceback (most recent call last):\n  File "a.py", line 3\nNameError: x\nBlender quit'), /line 3\nNameError: x$/);
  if (!findBlender()) return console.log('blender: OK (sin Blender instalado: no probé el modelado)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-3d-test-'));
  try {
    const py = path.join(dir, 'pieza.py');
    fs.writeFileSync(py, 'from blender_kit import *\nlimpiar("mm")\nb = caja("Base", 40, 20, 10)\nh = torno("Hoyo", [(0, -1), (4, -1), (4, 11), (0, 11)])\nrestar(b, h)\npintar(b, "#2f6fed")\n');
    const out = path.join(dir, 'pieza.blend');
    const text = await run('run', [py, '--out', out, '--export', 'glb,stl', '--views', 'perspectiva', '--size', '256']);
    assert.match(text, /40\.0 × 20\.0 × 10\.0 mm|40 × 20 × 10 mm/, text);
    assert.match(text, /Base: .*OK/, text);
    for (const f of ['pieza.blend', 'pieza.glb', 'pieza.stl', 'pieza-perspectiva.png']) assert.ok(fs.statSync(path.join(dir, f)).size > 200, f);
    assert.match(await run('inspect', [path.join(dir, 'pieza.stl')]), /40\.0 × 20\.0 × 10\.0|40 × 20 × 10/, 'el STL sale en milímetros');
    await assert.rejects(run('run', [py, '--out', out]), /Ya existe/);
    fs.writeFileSync(py, 'from blender_kit import *\nno_existe()\n');
    await assert.rejects(run('run', [py, '--out', path.join(dir, 'b.blend')]), /NameError/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('blender: OK');
}

if (require.main === module) {
  const [cmd = '', ...rest] = process.argv.slice(2);
  (cmd === 'test' ? selftest() : run(cmd, rest).then((t) => console.log(t)))
    .catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
