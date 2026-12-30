#!/usr/bin/env node
/**
 * Corvy — Videos de caricatura («monitos»): personajes con tinta gruesa dentro de un auto o en la calle, globos,
 * carteles numerados, música propia y cierre de marca. Se escribe un guion corto; el dibujo, la voz, la música y el
 * montaje se hacen aquí, sin gastar tokens. Al corregir, solo se vuelve a dibujar la escena que cambió.
 *   toon.js make <guion.json> [--quality draft|normal|high] [--local]   dibuja en Google Colab; --local, en este PC
 *   toon.js fix <guion.json> "2.label=El que manda" "3.left=dj angry" "4.delete" … [--quality …]
 *   toon.js look <guion.json> [--at 1.5,4,9]   hoja de cuadros sin grabar el video (segundos)
 *   toon.js show <guion.json>                  el guion en pocas líneas
 *   toon.js options                            personajes, ánimos, planos, cielos y efectos que hay
 * Autotest: node src/toon/toon.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const paths = require('../paths');
const { runPython } = require('../lib/python');
const { parseFlags } = require('../lib/cli-flags');
const spec = require('./spec');
const { record, sheet } = require('./render');

const QUALITY = {
  draft: { width: 540, fps: 15, crf: 26, preset: 'ultrafast' },
  normal: { width: 1080, fps: 30, crf: 17, preset: 'veryfast' },
  high: { width: 1080, fps: 30, crf: 13, preset: 'medium' }
};
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
const ffmpeg = (args, cwd) => new Promise((ok, no) => {
  execFile(paths.ffmpeg(), ['-hide_banner', '-y', ...args], { cwd, windowsHide: true, timeout: 10 * 60000, maxBuffer: 16 * 1024 * 1024 }, (e, _o, err) => (e ? no(new Error(`ffmpeg: ${String(err).trim().split(/\r?\n/).pop() || e.message}`)) : ok(String(err))));
});
const readScript = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));

function load(raw, dir) {
  const brand = raw.brand ? require('../brand/brand').load(raw.brand) : null;
  const p = spec.normalize(raw, brand);
  if (p.ending?.logo) {
    p.ending.logo = path.resolve(dir, p.ending.logo);
    if (!fs.existsSync(p.ending.logo)) throw new Error(`No existe el logo: ${p.ending.logo}`);
  }
  return p;
}

/** Código del dibujo: si cambia, lo guardado ya no sirve. */
const codeSha = () => sha(fs.readdirSync(path.join(__dirname, 'page')).sort().map((f) => fs.readFileSync(path.join(__dirname, 'page', f), 'utf8')).join('\n'));

/** Voz de cada frase. Gemini primero; si no responde, la voz chilena de siempre, y se avisa. */
async function speak(p, cache) {
  const e = p.ending;
  const says = [...p.scenes.flatMap((s) => s.says.map((x) => x.text)), e?.sayHook || '', e?.sayName || ''];
  if (!p.voice || !says.some(Boolean)) return [];
  const jobs = says.map((text) => (text ? { text, out: path.join(cache, `gemini-${sha([p.voice, text])}`) } : null));
  const ready = (j) => fs.existsSync(`${j.out}.wav`) && fs.existsSync(`${j.out}.json`);
  try {
    const pending = [...new Map(jobs.filter((j) => j && !ready(j)).map((j) => [j.out, j])).values()];
    if (pending.length) await require('../voice/gemini-voice').record(p.voice, pending);
    return jobs.map((j) => { if (!j) return null; const words = JSON.parse(fs.readFileSync(`${j.out}.json`, 'utf8')); return { file: `${j.out}.wav`, words, seconds: words[words.length - 1][1] }; });
  } catch (err) {
    p.warnings.push(`${err.message} Usé la voz de respaldo en todo el video; repite make más tarde para tener la de Gemini.`);
    return require('../promo/promo').voices({ voice: { female: 'es-CL-CatalinaNeural', male: 'es-CL-LorenzoNeural' }[p.voice], scenes: says.map((say) => ({ say })) }, cache, p.warnings);
  }
}

/** Tramos del video: uno por escena y el cierre. El nombre depende de todo lo que se ve en él. */
function segments(p, q, cache) {
  const base = sha([codeSha(), q, p.car, p.fps]);
  const lookOf = (s) => [...new Set([...s.left, ...s.right, ...s.people.flat()].map((x) => x.who).filter(Boolean).concat(s.parade || [], s.panel.flatMap((x) => (x.people || []).map((y) => y.who))))].map((n) => p.cast[n]);
  const list = p.scenes.map((s, i) => ({ from: s.a, to: s.b, key: [{ ...s, says: 0, music: 0 }, lookOf(s)] }));
  if (p.ending) { const s = p.scenes[p.scenes.length - 1]; const { sayHook, sayName, ...seen } = p.ending; list.push({ from: p.ending.hookAt, to: p.total, key: [{ ...s, says: 0, music: 0 }, lookOf(s), seen, p.ending.logo ? sha(fs.readFileSync(p.ending.logo)) : ''] }); }
  return list.map((x) => ({ from: x.from, to: x.to, out: path.join(cache, `tramo-${sha([base, x.key])}.mp4`) }));
}

/** Voz arriba, música que baja cuando hablan y volumen parejo para redes. */
async function mix(p, silent, out, cache) {
  const temp = (n) => path.join(cache, `${n}-${process.pid}.wav`);
  const planFile = path.join(cache, `plan-${process.pid}.json`);
  const [music, fx, voice, whole] = ['musica', 'efectos', 'voz', 'mezcla'].map(temp);
  const said = p.speech.map((s, i) => ({ ...s, wav: temp(`frase${i}`) }));
  try {
    for (const s of said) await ffmpeg(['-loglevel', 'error', '-i', s.file, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', s.wav]);
    fs.writeFileSync(planFile, JSON.stringify({ ...p, speech: said }));
    await runPython(path.join(__dirname, 'sound.py'), [planFile, music, fx, voice], { deps: ['numpy==2.2.6'], modules: ['numpy'], timeout: 180000 });
    // Las tres pistas miden lo mismo que el video: nada se corre al mezclar.
    const graph = '[2:a]asplit=3[voz][k1][k2];[0:a][k1]sidechaincompress=threshold=0.02:ratio=7:attack=25:release=320[m];[1:a][k2]sidechaincompress=threshold=0.03:ratio=3:attack=15:release=220[f];[m][f][voz]amix=inputs=3:normalize=0[a]';
    await ffmpeg(['-i', music, '-i', fx, '-i', voice, '-filter_complex', graph, '-map', '[a]', '-ar', '48000', whole]);
    // Se mide y se corrige con una sola ganancia fija: no "respira" ni se desplaza.
    const info = await ffmpeg(['-i', whole, '-af', 'loudnorm=I=-14.5:TP=-2:print_format=json', '-f', 'null', '-']);
    const loud = Number(JSON.parse(info.slice(info.lastIndexOf('{'), info.lastIndexOf('}') + 1)).input_i);
    const gain = Number.isFinite(loud) ? Math.max(-24, Math.min(24, -14.5 - loud)) : 0;
    await ffmpeg(['-i', silent, '-i', whole, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.8:level=disabled:latency=1`, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
  } finally { for (const f of [planFile, music, fx, voice, whole, ...said.map((s) => s.wav)]) fs.rmSync(f, { force: true }); }
}

const middleOf = (p) => [...p.scenes.map((s) => { const last = s.bubbles[s.bubbles.length - 1]; return s.a + (last ? Math.min(last.at + 0.7, s.length - 0.15) : s.length * 0.6); }), ...(p.ending ? [p.ending.logoAt - 0.6, p.total - 0.3] : [])];

async function prepare(file) {
  const dir = path.dirname(path.resolve(file));
  const p = load(readScript(file), dir);
  const cache = path.join(dir, '.toon-cache');
  fs.mkdirSync(cache, { recursive: true });
  spec.schedule(p, await speak(p, cache));
  return { p, dir, cache };
}

async function make(file, { quality = 'normal', local = false, revise = false, careful = false, onStep, bar } = {}) {
  const q = QUALITY[quality];
  if (!q) throw new Error(`--quality debe ser ${Object.keys(QUALITY).join(', ')}.`);
  if (!fs.existsSync(paths.ffmpeg() || '')) throw new Error('Falta ffmpeg. Se instala desde el panel de Corvy, en Programas.');
  const started = Date.now();
  onStep?.('Grabando la voz');
  bar?.set('voice', 0, 'Grabando la voz con Gemini');
  const { p, dir, cache } = await prepare(file);
  const parts = segments(p, q, cache);
  const missing = parts.filter((s) => !fs.existsSync(s.out));
  const temp = missing.map((s) => ({ ...s, out: `${s.out}.${process.pid}` }));
  const all = missing.reduce((n, s) => n + s.to - s.from, 0);
  let told = 0;
  const onProgress = (n, count) => {
    const part = n / count;
    let left = part * all;
    const k = missing.findIndex((s) => (left -= s.to - s.from) < 0);
    const s = missing[k < 0 ? missing.length - 1 : k];
    const i = parts.indexOf(s);
    bar?.set('draw', part, i < p.scenes.length ? `Dibujando la escena ${i + 1} de ${p.scenes.length}` : 'Dibujando el cierre');
    if (part >= told + 0.25) { told = Math.floor(part * 4) / 4; onStep?.(`${Math.round(part * 100)} %`); }
  };
  if (missing.length) {
    if (!local) bar?.set('cloud', 0, 'Pidiendo una máquina a Google');
    onStep?.(`Dibujando ${missing.length} de ${parts.length} tramos`);
    if (local) await record({ ...p, careful }, { segments: temp, ...q, onProgress });
    else {
      try { await require('./cloud').record(p, { segments: temp, ...q, onProgress, onStep: (t) => { onStep?.(t); if (/^Nube: Preparando/.test(t)) bar?.set('cloud', 0.5, 'Preparando la máquina de Google'); } }); } catch (e) { throw new Error(`La nube no resultó: ${e.message} Para dibujarlo en este PC, agrega --local (ocupa el equipo unos minutos).`); }
    }
    missing.forEach((s, i) => fs.renameSync(temp[i].out, s.out));
  }
  onStep?.('Música, efectos y montaje');
  bar?.set('sound', 0, 'Música, efectos y montaje');
  const name = p.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'caricatura';
  const suffix = quality === 'draft' ? '-borrador' : '';
  const out = path.join(dir, `${name}${suffix}.mp4`);
  const list = path.join(cache, `lista-${process.pid}.txt`);
  const silent = path.join(cache, `mudo-${process.pid}.mp4`);
  fs.writeFileSync(list, parts.map((s) => `file '${path.basename(s.out)}'`).join('\n'));
  try {
    await ffmpeg(['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent]);
    await mix(p, silent, out, cache);
  } finally { fs.rmSync(list, { force: true }); fs.rmSync(silent, { force: true }); }
  // Lo que ya no se usa en este guion se borra después de una semana, por si se vuelve atrás.
  for (const f of fs.readdirSync(cache)) if (/^tramo-/.test(f) && !parts.some((s) => path.basename(s.out) === f) && Date.now() - fs.statSync(path.join(cache, f)).mtimeMs > 7 * 864e5) fs.rmSync(path.join(cache, f), { force: true });
  const times = middleOf(p);
  const view = path.join(dir, `${name}${suffix}-vista.jpg`);
  const cover = path.join(dir, `${name}-portada.jpg`);
  const shots = await Promise.all(times.map(async (t, i) => { const f = path.join(cache, `v${process.pid}-${i}.jpg`); await ffmpeg(['-loglevel', 'error', '-ss', String(Math.max(0, t)), '-i', out, '-frames:v', '1', '-q:v', '2', f]); const b = fs.readFileSync(f); fs.rmSync(f); return b; }));
  await sheet(shots, view, { width: 270, columns: Math.min(6, Math.ceil(shots.length / Math.ceil(shots.length / 6))) });
  fs.writeFileSync(cover, shots[0]);
  p.warnings.push(...await check(out, p));
  let fresh = null;
  if (revise) { onStep?.('Revisando con ojos frescos'); bar?.set('review', 0, 'Un revisor de Gemini está mirando el video'); fresh = await require('./review').review(out, { seconds: p.total }).catch((e) => ({ nota: null, errores: [], aviso: `No se pudo revisar: ${e.message}` })); }
  return { video: out, vista: view, portada: cover, segundos: Number(p.total.toFixed(1)), dibujado: `${missing.length} de ${parts.length} tramos`, demoro_s: Math.round((Date.now() - started) / 1000), ...(p.warnings.length ? { REVISAR: p.warnings } : {}), ...(fresh ? { REVISOR: fresh } : {}) };
}

/** Revisión del archivo final: duración, cuadros negros, imagen pegada y volumen. */
async function check(out, p) {
  const bad = [];
  const info = await ffmpeg(['-i', out, '-vf', 'scale=270:-2,blackdetect=d=0.12:pix_th=0.06,freezedetect=n=0.0004:d=1.2', '-af', 'volumedetect', '-f', 'null', '-']);
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(info);
  const real = m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : 0;
  if (Math.abs(real - p.total) > 0.25) bad.push(`El archivo dura ${real.toFixed(1)} s y debía durar ${p.total.toFixed(1)}.`);
  for (const x of info.matchAll(/black_start:([\d.]+)/g)) bad.push(`Hay cuadros negros en el segundo ${Number(x[1]).toFixed(1)}.`);
  for (const x of info.matchAll(/freeze_start: ([\d.]+)/g)) bad.push(`La imagen queda quieta en el segundo ${Number(x[1]).toFixed(1)}.`);
  // Si una pista queda más corta que la otra, el sonido va corrido aunque el archivo dure lo correcto.
  const long = async (kind) => { const o = await ffmpeg(['-i', out, '-map', `0:${kind}`, '-c', 'copy', '-f', 'null', '-']); const t = [...o.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop(); return t ? t[1] * 3600 + t[2] * 60 + Number(t[3]) : 0; };
  const [image, sound] = [await long('v'), await long('a')];
  if (Math.abs(image - sound) > 0.12) bad.push(`El sonido va corrido: la imagen dura ${image.toFixed(2)} s y el sonido ${sound.toFixed(2)}.`);
  const peak = Number(/max_volume: (-?[\d.]+)/.exec(info)?.[1] ?? -99);
  if (peak > -0.3) bad.push(`El sonido llega al tope (${peak} dB).`);
  if (peak < -20) bad.push('El video quedó casi sin sonido.');
  return bad;
}

async function look(file, { at } = {}) {
  const { p, dir } = await prepare(file);
  const times = at ? String(at).split(',').map(Number).filter((n) => n >= 0 && n < p.total) : middleOf(p);
  if (!times.length) throw new Error(`--at lleva segundos entre 0 y ${p.total.toFixed(1)}.`);
  const { shots } = await record(p, { times });
  const out = path.join(dir, 'cuadros.jpg');
  await sheet(shots, out, { width: 300 });
  return { vista: out, segundos: times.map((t) => Number(t.toFixed(1))), dura: Number(p.total.toFixed(1)), ...(p.warnings.length ? { REVISAR: p.warnings } : {}) };
}

async function fix(file, changes, opts) {
  const before = fs.readFileSync(file, 'utf8');
  const next = spec.applyChanges(readScript(file), changes);
  load(next, path.dirname(path.resolve(file)));
  fs.writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
  try { return await make(file, opts); } catch (e) { fs.writeFileSync(file, before); throw e; }
}

function show(file) {
  const g = readScript(file);
  const p = spec.schedule(load(g, path.dirname(path.resolve(file))));
  return [`${p.title} · unos ${Math.round(p.total)} s`, ...p.scenes.map((s) => `${s.i + 1}. [${s.shot}, ${s.sky}] ${s.label ? `${s.label.n} ${s.label.text}` : (s.title || []).join(' ')}${s.says.length ? ` — voz: ${s.says.map((x) => x.text).join(' ')}` : ''}${s.bubbles.map((b, n) => `\n   globo ${n + 1} (${b.who}): ${b.lines.join(' ')}`).join('')}`), p.ending ? `Cierre: ${p.ending.hook.join(' ')} · ${p.ending.lines.map((l) => l.text).join(' ')} ${p.ending.name}` : 'Sin cierre'].join('\n');
}

const options = () => [
  `personajes: ${Object.keys(spec.PEOPLE).join(', ')} · propios en "cast": {"ana":{"like":"client","hair":"#2b1410","shirt":"#3f7fe8"}} con style (${spec.STYLES.join(', ')}), skin, hair, shirt, pants, cap, glasses ("sun" o color), headphones, beard`,
  `ánimo: ${spec.MOODS.join(', ')}`, `gesto: ${spec.ARMS.join(', ')}`, `objeto en la mano: ${spec.PROPS.join(', ')}`,
  `shot: ${spec.SHOTS.join(', ')}`, `sky: ${spec.SKIES.join(', ')}`, `fx: ${spec.EFFECTS.join(', ')}`, `music por escena: ${spec.TUNES.join(', ')}`, 'voice: female, male, none'
].join('\n');

async function selftest() {
  const assert = require('assert');
  if (!fs.existsSync(paths.ffmpeg() || '') || !paths.browserExe(['chrome', 'brave', 'edge'])) return 'OK toon.js (sin navegador o ffmpeg: no probé el video)';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-toon-test-'));
  try {
    const f = path.join(dir, 'guion.json');
    fs.writeFileSync(f, JSON.stringify({ title: 'Prueba', voice: 'none', ending: false, scenes: [{ label: 'El que duerme', left: 'sleepy', seconds: 1.5 }, { shot: 'card', panel: { title: 'Contrato', people: [{ who: 'driver', name: 'Tú', mark: 'ok' }] }, seconds: 1.5 }] }));
    const a = await make(f, { quality: 'draft', local: true });
    assert.deepStrictEqual([a.segundos, a.dibujado, a.REVISAR], [3, '2 de 2 tramos', undefined]);
    assert.ok([a.video, a.vista, a.portada].every((x) => fs.statSync(x).size > 5000));
    const b = await fix(f, ['2.panel.title=Otro título'], { quality: 'draft', local: true });
    assert.strictEqual(b.dibujado, '1 de 2 tramos', 'solo se dibuja lo que cambió');
    await assert.rejects(fix(f, ['1.left=nadie']), /no es un personaje/);
    assert.match(show(f), /1\. \[car, day\] 1 El que duerme/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK toon.js';
}

module.exports = { make, fix, look, show };

async function main([cmd, ...argv]) {
  if (cmd === 'test') return selftest();
  if (cmd === 'options') return options();
  const { pos, flags } = parseFlags(argv, ['local']);
  if (!pos[0]) return 'Uso: toon.js make|fix|look|show <guion.json> … | options';
  if (!fs.existsSync(pos[0])) throw new Error(`No existe: ${pos[0]}`);
  const opts = { quality: flags.quality, local: Boolean(flags.local), revise: true, onStep: (s) => console.error(s) };
  if (cmd === 'show') return show(pos[0]);
  if (cmd === 'look') return look(pos[0], { at: flags.at });
  const follow = async (work) => {
    const bar = require('../lib/progress').start({ title: `Video: ${readScript(pos[0]).title || 'monitos'}`, stages: [{ id: 'voice', name: 'Voz', weight: 5 }, { id: 'cloud', name: 'Nube', weight: 10 }, { id: 'draw', name: 'Dibujo', weight: 70 }, { id: 'sound', name: 'Sonido', weight: 7, seconds: 20 }, { id: 'review', name: 'Revisión', weight: 8, seconds: 30 }] });
    try { return await work({ ...opts, bar }); } finally { bar.end(); }
  };
  if (cmd === 'make') return follow((o) => make(pos[0], o));
  if (cmd === 'fix') { if (pos.length < 2) throw new Error('Falta la corrección, por ejemplo "2.label=El que manda".'); return follow((o) => fix(pos[0], pos.slice(1), o)); }
  throw new Error(`No existe la acción "${cmd}".`);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => { console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1)); }).catch((e) => { console.error(e.message); process.exit(1); });
}
