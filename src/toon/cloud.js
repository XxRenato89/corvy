#!/usr/bin/env node
/**
 * Corvy — Dibuja en una máquina de Google Colab, con la cuenta del usuario, para no ocupar este PC. Suben solo el
 * dibujo, el guion y el logo; la voz, la música y el montaje se hacen aquí. La máquina se apaga siempre al terminar.
 *   cloud.js login     entrar con la cuenta de Google (una vez, en una ventana propia)
 *   cloud.js status    si hay sesión guardada y si quedó alguna máquina encendida
 * Autotest: node src/toon/cloud.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pythonCommand, runPython } = require('../lib/python');

const RUN = path.join(__dirname, 'colab_run.py');
const PY = { deps: ['google-colab-cli==0.8.1'], modules: ['colab_cli'] };
const SRC = path.join(__dirname, '..');

const hasLogin = async () => (await runPython(RUN, ['has-login'], { ...PY, timeout: 120000 })) === '1';

/** Corre una orden de colab y entrega lo que dijo. Nunca espera una respuesta por teclado. */
function colab(args, { timeout = 120000, onLine } = {}) {
  return new Promise((ok, no) => {
    const c = pythonCommand(RUN, args, PY);
    const child = spawn(c.bin, c.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1', NO_COLOR: '1', COLUMNS: '200' } });
    let text = '';
    const timer = setTimeout(() => { text += '\nSe demoró demasiado.'; child.kill(); }, timeout);
    const read = (d) => { text = `${text}${d}`.slice(-20000); if (onLine) String(d).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach(onLine); };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', (e) => { clearTimeout(timer); no(e); });
    child.on('close', (code) => { clearTimeout(timer); if (code) no(new Error(text.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(-400) || `colab ${args[0]} falló.`)); else ok(text.trim()); });
  });
}

/** Carpeta que viaja a la nube: solo lo necesario para dibujar. */
async function pack(plan, segments, options, dir) {
  const { fonts, threeDir } = require('./render');
  const copy = (from, to) => { fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true }); fs.copyFileSync(from, path.join(dir, to)); };
  for (const f of ['paths.js', 'lib/headless.js', 'toon/render.js', 'toon/cloud-worker.js', ...fs.readdirSync(path.join(__dirname, 'page')).map((x) => `toon/page/${x}`)]) copy(path.join(SRC, f), `src/${f}`);
  for (const f of Object.values(await fonts())) copy(f, `data/fonts/${path.basename(f)}`);
  for (const f of fs.readdirSync(threeDir()).filter((x) => /^three\.(module|core)(\.min)?\.js$|^three\.cjs$/.test(x))) copy(path.join(threeDir(), f), `node_modules/three/build/${f}`);
  copy(path.join(threeDir(), '..', 'package.json'), 'node_modules/three/package.json');
  const { speech, warnings, ...seen } = plan;
  const sent = { ...seen, ending: plan.ending ? { ...plan.ending } : plan.ending };
  if (sent.ending?.logo) { const name = `logo${path.extname(sent.ending.logo).toLowerCase()}`; copy(sent.ending.logo, name); sent.ending.logo = name; }
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ plan: sent, segments: segments.map((s, i) => ({ from: s.from, to: s.to, out: `${i}.mp4` })), options }));
}

/** Igual que render.record con segments, pero en la nube. */
async function record(plan, { segments, onProgress, onStep, ...options }) {
  if (!await hasLogin()) throw new Error('Falta entrar con tu cuenta de Google, una sola vez: node src/toon/cloud.js login');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-cloud-'));
  const name = `corvy-${process.pid}`;
  const inZip = path.join(temp, 'in.zip');
  const outZip = path.join(temp, 'out.zip');
  let asked = false;
  try {
    await pack(plan, segments, options, path.join(temp, 'in'));
    await runPython(RUN, ['pack', path.join(temp, 'in'), inZip], PY);
    onStep?.('Pidiendo una máquina a Google');
    asked = true;
    await colab(['new', '-s', name, '--gpu', 'T4'], { timeout: 240000 });
    await colab(['upload', '-s', name, inZip, '/content/corvy-in.zip'], { timeout: 180000 });
    const said = await colab(['exec', '-s', name, '-f', path.join(__dirname, 'cloud_job.py'), '--timeout', '300'], { timeout: 20 * 60000, onLine: (l) => { const m = /^AVANCE (\d+) (\d+)$/.exec(l); if (m) onProgress?.(Number(m[1]), Number(m[2])); else if (/^Tarjeta|^Preparando/.test(l)) onStep?.(`Nube: ${l}`); } });
    if (!said.includes('LISTO-NUBE')) throw new Error(said.split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(-300));
    await colab(['download', '-s', name, '/content/corvy-out.zip', outZip], { timeout: 300000 });
    await runPython(RUN, ['unpack', outZip, path.join(temp, 'out')], PY);
    segments.forEach((s, i) => { const f = path.join(temp, 'out', `${i}.mp4`); if (!fs.existsSync(f) || fs.statSync(f).size < 1000) throw new Error(`La nube no devolvió el tramo ${i + 1}.`); });
    segments.forEach((s, i) => fs.copyFileSync(path.join(temp, 'out', `${i}.mp4`), s.out));
  } finally {
    // Una máquina encendida gasta cupo: se apaga aunque algo falle.
    if (asked) await colab(['stop', '-s', name]).catch((e) => onStep?.(`OJO: revisa que la máquina ${name} se haya apagado en colab.research.google.com (${e.message})`));
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/** Entrada a Google en una ventana aparte: la escribe la persona, Corvy nunca ve la contraseña ni el código. */
function login() {
  const c = pythonCommand(RUN, ['usage'], PY);
  const line = [c.bin, ...c.args].map((x) => `"${x}"`).join(' ');
  const file = path.join(os.tmpdir(), 'corvy-colab-login.cmd');
  fs.writeFileSync(file, `@echo off\r\nchcp 65001 >nul\r\nset PYTHONUTF8=1\r\necho Copia el enlace en tu navegador, entra con tu cuenta de Google y pega aqui el codigo.\r\n${line}\r\npause\r\n`);
  spawn('cmd.exe', ['/c', 'start', 'Corvy - Google Colab', file], { detached: true, stdio: 'ignore' }).unref();
  return 'Abrí una ventana en el PC: copia su enlace en el navegador, entra con tu cuenta de Google y pega ahí el código.';
}

async function status() {
  if (!await hasLogin()) return 'Sin sesión de Google. Para entrar: node src/toon/cloud.js login';
  return colab(['sessions']);
}

async function selftest() {
  const assert = require('assert');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-cloud-test-'));
  try {
    const spec = require('./spec');
    const p = spec.schedule(spec.normalize({ title: 'Prueba', voice: 'none', ending: false, scenes: [{ label: 'Hola', left: 'sleepy', seconds: 1 }] }));
    p.speech = [{ file: 'C:/privado/voz.wav', at: 0 }];
    await pack(p, [{ from: 0, to: 0.4, out: 'C:/privado/a.mp4' }], { width: 270, fps: 10, crf: 30, preset: 'ultrafast' }, dir);
    assert.ok(!fs.readFileSync(path.join(dir, 'job.json'), 'utf8').includes('privado'), 'no viajan rutas ni voces del PC');
    if (!require('../paths').browserExe(['chrome', 'brave', 'edge'])) return 'OK cloud.js (sin navegador: no probé el dibujo)';
    // La carpeta empacada dibuja sola, sin nada del resto de Corvy.
    await new Promise((ok, no) => require('child_process').execFile(process.execPath, [path.join(dir, 'src/toon/cloud-worker.js'), dir], { windowsHide: true, env: { ...process.env, NODE_PATH: '' } }, (e, o, err) => (e ? no(new Error(err || e.message)) : ok())));
    assert.ok(fs.statSync(path.join(dir, 'out', '0.mp4')).size > 1000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK cloud.js';
}

module.exports = { record };

if (require.main === module) {
  const cmd = process.argv[2];
  const job = cmd === 'test' ? selftest : cmd === 'login' ? async () => login() : cmd === 'status' ? status : async () => 'Uso: cloud.js login|status|test';
  job().then(console.log).catch((e) => { console.error(e.message); process.exit(1); });
}
