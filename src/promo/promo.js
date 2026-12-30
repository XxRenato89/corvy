#!/usr/bin/env node
/**
 * Corvy — Videos promocionales con objetos 3D a partir de un guion corto. Escenas, voz, música, textos y montaje se
 * hacen aquí, sin gastar tokens. Lo ya dibujado se reutiliza: corregir un texto toma segundos.
 *   promo.js make <guion.json> [--quality draft|normal|high]
 *   promo.js fix <guion.json> "2.text=Nuevo" "music=calm" "3.delete" … [--quality …]
 *   promo.js show <guion.json>     el guion en pocas líneas
 *   promo.js options               objetos, movimientos, estilos y música que hay
 * Autotest: node src/promo/promo.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const paths = require('../paths');
const { runPython } = require('../lib/python');
const { parseFlags } = require('../lib/cli-flags');
const { findBlender } = require('../creative/blender');
const { normalize, applyChanges, OBJECTS, MOTIONS, FORMATS, STYLES, MUSIC } = require('./script');
const { buildAss } = require('./overlay');
const people = require('./clips');
const { getPhoto } = require('../media/photos');
const { flowClip } = require('../media/flow');

const FONT = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', 'seguibl.ttf');
// scale: tamaño del 3D respecto al video final. Los textos siempre van a tamaño completo.
const QUALITY = {
  draft: { scale: 1 / 3, fps: 15, samples: 8, preset: 'ultrafast', crf: 26 },
  normal: { scale: 2 / 3, fps: 30, samples: 8, preset: 'veryfast', crf: 19 },
  high: { scale: 1, fps: 30, samples: 24, preset: 'medium', crf: 17 }
};
const CROSS = 0.35; // segundos en que una escena se funde con la siguiente
const LEAD = 0.45; // silencio antes de la voz
const TAIL = 0.6;
const TRANSITIONS = ['smoothleft', 'fade', 'smoothup', 'circleopen'];

const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
const fileSha = (f) => (f && fs.existsSync(f) && path.isAbsolute(f) ? sha(fs.readFileSync(f)) : '');

const ffmpeg = (args, cwd) => new Promise((resolve, reject) => {
  execFile(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, windowsHide: true, timeout: 15 * 60000, maxBuffer: 8 * 1024 * 1024 }, (e, _o, err) => (e ? reject(new Error(`ffmpeg: ${String(err).trim().split(/\r?\n/).pop() || e.message}`)) : resolve()));
});
async function duration(file) {
  return new Promise((resolve, reject) => execFile(paths.ffmpeg(), ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => {
    const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(err));
    if (m) resolve(m[1] * 3600 + m[2] * 60 + Number(m[3])); else reject(new Error(`No pude leer ${path.basename(file)}.`));
  }));
}

/** Voz de cada escena: { file, seconds, words }. Lo ya grabado no se repite. */
async function voices(p, cache, warnings) {
  if (!p.voice) return p.scenes.map(() => null);
  const list = p.scenes.map((s) => (s.say && !s.speech ? { text: s.say, voice: p.voice, rate: '+4%', out: path.join(cache, `voz-${sha([p.voice, s.say])}`) } : null));
  const ready = (j) => ['.mp3', '.wav'].map((e) => j.out + e).find((f) => fs.existsSync(f) && fs.existsSync(`${j.out}.json`));
  const pending = [...new Map(list.filter((j) => j && !ready(j)).map((j) => [j.out, j])).values()];
  if (pending.length) {
    const job = path.join(cache, `voz-${process.pid}.trabajo.json`);
    fs.writeFileSync(job, JSON.stringify(pending));
    try {
      // Sin versión fija: el servicio rechaza (403) a las versiones antiguas de la librería.
      await runPython(path.join(__dirname, 'audio.py'), ['voice', job], { deps: ['edge-tts>=7.4.3,<8', 'numpy==2.2.6'], modules: ['edge_tts', 'numpy'], timeout: 120000 });
    } catch {
      warnings.push('La voz natural no respondió (necesita internet): usé la voz de Windows. Vuelve a hacer el video para cambiarla.');
      const { textToSpeech } = require('../ai/gemini');
      for (const j of pending) {
        // Nombre aparte: así la próxima vez se intenta de nuevo con la voz natural.
        const wav = `${j.out}.${process.pid}.local.wav`;
        await textToSpeech(j.text, { outPath: wav, local: true });
        const total = await duration(wav);
        const words = j.text.split(/\s+/);
        const chars = words.reduce((n, w) => n + w.length + 1, 0);
        let at = 0;
        j.local = { file: wav, words: words.map((w) => { const d = (total * (w.length + 1)) / chars; const r = [at, at + d, w]; at += d; return r; }) };
      }
    } finally { fs.rmSync(job, { force: true }); }
  }
  return Promise.all(list.map(async (j) => {
    if (!j) return null;
    const local = pending.find((x) => x.out === j.out)?.local;
    const file = local ? local.file : ready(j);
    const words = local ? local.words : JSON.parse(fs.readFileSync(`${j.out}.json`, 'utf8'));
    return { file, words, seconds: words[words.length - 1][1] };
  }));
}

/** Dibuja en Blender las escenas que falten. Un clip guardado sirve si dura igual o más que lo pedido. */
async function render(p, q, cache, onStep) {
  const [W, H] = FORMATS[p.format].map((n) => Math.round((n * q.scale) / 2) * 2);
  const code = sha(['scene.py', 'objects.py'].map((f) => fileSha(path.join(__dirname, f))).join());
  const missing = [];
  const clips = p.scenes.map((s, i) => {
    if (s.clip) return null;
    const look = sha([code, W, H, q.fps, q.samples, p.colors, s.object, s.motion, s.color, s.confetti, fileSha(s.object), fileSha(s.image)]);
    const have = fs.readdirSync(cache).map((f) => new RegExp(`^escena-${look}-(\\d+)\\.mp4$`).exec(f)).filter(Boolean).sort((a, b) => a[1] - b[1]).find((m) => m[1] / 10 >= s.length);
    if (have) return { file: path.join(cache, have[0]), reused: true };
    const seconds = Math.ceil(s.length * 2) / 2;
    const file = path.join(cache, `escena-${look}-${Math.round(seconds * 10)}.mp4`);
    if (!missing.some((m) => m.file === file)) missing.push({ file, scene: { n: i + 1, frames: Math.ceil(seconds * q.fps), object: s.object, image: s.image, color: s.color, motion: s.motion, confetti: s.confetti, colors: p.colors, seed: parseInt(look.slice(0, 6), 16) } });
    return { file, reused: false };
  });
  if (!missing.length) return clips;
  const exe = findBlender();
  if (!exe) throw new Error('Falta Blender para dibujar los objetos 3D. Es gratis: winget install BlenderFoundation.Blender');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-promo-'));
  try {
    missing.forEach((m, i) => { m.scene.out = path.join(work, String(i)); fs.mkdirSync(m.scene.out); });
    const job = path.join(work, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ width: W, height: H, fps: q.fps, samples: q.samples, format: p.format, font: FONT, scenes: missing.map((m) => m.scene) }));
    const encodes = [];
    await new Promise((resolve, reject) => {
      const b = spawn(exe, ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '3', '--python', path.join(__dirname, 'scene.py'), '--', job], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
      try { os.setPriority(b.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
      let tail = '';
      let done = 0;
      let line = '';
      const timer = setTimeout(() => b.kill(), 40 * 60000);
      const read = (d) => {
        tail = (tail + d).slice(-6000);
        line += d;
        const lines = line.split(/\r?\n/);
        line = lines.pop();
        for (const l of lines) {
          if (!l.startsWith('CORVY_ESCENA')) continue;
          const m = missing[done++];
          onStep?.(`Escena ${m.scene.n} lista (${done} de ${missing.length})`);
          const e = ffmpeg(['-framerate', String(q.fps), '-i', path.join(m.scene.out, 'f_%04d.jpg'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '13', '-pix_fmt', 'yuv420p', `${m.file}.tmp.mp4`]).then(() => fs.renameSync(`${m.file}.tmp.mp4`, m.file));
          e.catch(() => {});
          encodes.push(e);
        }
      };
      b.stdout.setEncoding('utf8').on('data', read);
      b.stderr.setEncoding('utf8').on('data', read);
      b.on('error', reject);
      b.on('close', (c) => {
        clearTimeout(timer);
        if (c === 0 && done === missing.length) return resolve();
        const why = tail.match(/^\w*(?:Error|Exception): .+$/gm)?.pop() || 'Blender se cerró antes de terminar.';
        reject(new Error(`No pude dibujar la escena ${missing[done]?.scene.n ?? '?'}: ${why.replace(/^\w+: /, '')}`));
      });
    });
    await Promise.all(encodes);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return clips;
}

/** Une escenas, textos, voz y música. */
async function assemble(p, q, clips, spoken, out, cache) {
  const [W, H] = FORMATS[p.format];
  const total = p.scenes[p.scenes.length - 1].end;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-promo-'));
  try {
    fs.writeFileSync(path.join(work, 't.ass'), buildAss({ format: p.format, colors: p.colors, captions: p.captions, scenes: p.scenes }));
    let music = p.music;
    if (MUSIC.includes(music) && music !== 'none') {
      const hits = p.scenes.slice(1).map((s) => s.start.toFixed(2)).join(',');
      music = path.join(cache, `musica-${sha([p.music, total.toFixed(2), hits, fileSha(path.join(__dirname, 'audio.py'))])}.wav`);
      if (!fs.existsSync(music)) await runPython(path.join(__dirname, 'audio.py'), ['music', p.music, total.toFixed(2), music, hits], { deps: ['numpy==2.2.6'], modules: ['numpy'] });
    }
    const inputs = [];
    const graph = [];
    clips.forEach((c, i) => {
      inputs.push('-i', c.file);
      graph.push(`[${i}:v]trim=0:${p.scenes[i].length.toFixed(3)},setpts=PTS-STARTPTS,fps=${q.fps},scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p[s${i}]`);
    });
    let last = 's0';
    for (let i = 1; i < clips.length; i++) {
      graph.push(`[${last}][s${i}]xfade=transition=${TRANSITIONS[(i - 1) % TRANSITIONS.length]}:duration=${CROSS}:offset=${p.scenes[i].start.toFixed(3)}[x${i}]`);
      last = `x${i}`;
    }
    graph.push(`[${last}]subtitles=t.ass[v]`);
    let n = clips.length;
    const said = [];
    spoken.forEach((v, i) => {
      if (!v) return;
      inputs.push('-i', v.file);
      const ms = Math.round(p.scenes[i].voiceAt * 1000);
      graph.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[a${n}]`);
      said.push(`[a${n++}]`);
    });
    if (said.length) graph.push(`${said.join('')}amix=inputs=${said.length}:normalize=0,apad,atrim=0:${total.toFixed(3)}${music !== 'none' ? ',asplit[voz][llave]' : '[aud]'}`);
    if (music !== 'none') {
      inputs.push('-stream_loop', '-1', '-i', music);
      graph.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(3)},volume=${said.length ? 0.42 : 0.8},afade=t=out:st=${Math.max(0, total - 1.4).toFixed(2)}:d=1.4[mus]`);
      // La música baja sola mientras se habla.
      graph.push(said.length ? '[mus][llave]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=420[baja];[voz][baja]amix=inputs=2:normalize=0[aud]' : '[mus]anull[aud]');
    }
    const sound = said.length || music !== 'none';
    if (sound) graph.push('[aud]loudnorm=I=-15:TP=-1.5:LRA=9,aresample=48000[fin]');
    const tmp = `${out}.tmp.mp4`;
    await ffmpeg([...inputs, '-filter_complex', graph.join(';'), '-map', '[v]', ...(sound ? ['-map', '[fin]', '-c:a', 'aac', '-b:a', '160k'] : []), '-t', total.toFixed(3), '-c:v', 'libx264', '-preset', q.preset, '-crf', String(q.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp], work);
    fs.renameSync(tmp, out);
    // Lámina con un cuadro por escena, para revisar todo de una mirada.
    const sheet = out.replace(/\.mp4$/, '-vista.jpg');
    const grabs = p.scenes.map((s) => Math.min(s.start + Math.max(1.3, s.length * 0.55), s.end - 0.5));
    const cols = Math.min(p.format === 'wide' ? 3 : 6, grabs.length);
    await ffmpeg([...grabs.flatMap((t) => ['-ss', t.toFixed(2), '-i', out]), '-filter_complex', `${grabs.map((_, i) => `[${i}:v]trim=end_frame=1,scale=${p.format === 'wide' ? 520 : 300}:-2[g${i}]`).join(';')};${grabs.length > 1 ? `${grabs.map((_, i) => `[g${i}]`).join('')}xstack=inputs=${grabs.length}:fill=black:layout=${grabs.map((_, i) => `${Array(i % cols).fill('w0').join('+') || 0}_${Array(Math.floor(i / cols)).fill('h0').join('+') || 0}`).join('|')}[o]` : '[g0]null[o]'}`, '-map', '[o]', '-frames:v', '1', '-q:v', '4', sheet]);
    return { total, sheet };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

/** Sin video de archivo, la escena sale con su objeto 3D de respaldo. */
function useObject(p, s, why) {
  p.warnings.push(`Escena ${p.scenes.indexOf(s) + 1}: usé el objeto "${s.object}" porque ${why.charAt(0).toLowerCase()}${why.slice(1)}`);
  delete s.search;
}

async function make(file, { quality = 'normal', onStep } = {}) {
  const q = QUALITY[quality];
  if (!q) throw new Error(`--quality debe ser ${Object.keys(QUALITY).join(', ')}.`);
  const started = Date.now();
  const dir = path.dirname(path.resolve(file));
  const p = normalize(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')), dir);
  const cache = path.join(dir, '.promo-cache');
  fs.mkdirSync(cache, { recursive: true });
  for (const s of p.scenes) {
    if (!s.search || people.pexelsKey()) continue;
    if (!s.object) throw new Error('Falta la clave gratuita de Pexels para buscar personas. Se pide en https://www.pexels.com/api/ ; con la clave copiada, corre: node src/promo/clips.js key. Mientras, usa videos propios ("clip":"ruta.mp4") u objetos.');
    useObject(p, s, 'falta la clave gratuita de Pexels (https://www.pexels.com/api/ y luego: node src/promo/clips.js key)');
  }
  const spoken = await voices(p, cache, p.warnings);
  for (const [i, s] of p.scenes.entries()) if (s.speech) { onStep?.(`Escuchando la escena ${i + 1}`); spoken[i] = await people.speech(s, cache); s.say = spoken[i].say; }
  let at = 0;
  p.scenes.forEach((s, i) => {
    const v = spoken[i];
    const read = 1.3 + s.text.length * 0.055;
    // Quien habla a cámara manda la duración: la escena dura lo que dura su toma.
    s.length = v?.own ? v.seconds : Math.max(s.seconds || 0, v ? LEAD + v.seconds + TAIL : Math.max(2.2, read), 1.8) + (i < p.scenes.length - 1 ? CROSS : 0.5);
    Object.assign(s, { start: at, end: at + s.length, voiceAt: v?.own ? at : at + LEAD, words: v?.words });
    at = s.end - CROSS;
  });
  const size = quality === 'draft' ? FORMATS[p.format].map((n) => Math.round(n / 4) * 2) : FORMATS[p.format];
  const used = new Set();
  const credits = [];
  for (const [i, s] of p.scenes.entries()) {
    if (s.flow) {
      try {
        const r = await flowClip(s.flow, { cache, vertical: p.format !== 'wide', pick: s.pick, onStep: (m) => onStep?.(`Escena ${i + 1}: ${m}`) });
        s.clip = r.file;
        p.warnings.push(`Escena ${i + 1}: el video es creado con IA en Google Flow${r.reused ? '' : ` (hoy: ${r.usedToday} de ${r.limit} créditos)`}; no lo presentes como un cliente o local real.`);
      } catch (e) {
        if (!s.object) throw new Error(`Escena ${i + 1}: ${e.message}`);
        useObject(p, s, e.message);
      }
    }
    if (s.create) {
      onStep?.(`Creando la imagen de la escena ${i + 1}`);
      try { s.clip = (await getPhoto(s.create, { cache, wide: p.format === 'wide', pick: s.pick })).file; p.warnings.push(`Escena ${i + 1}: la imagen es creada con IA; no la presentes como un cliente o local real.`); } catch (e) {
        if (!s.object) throw new Error(`Escena ${i + 1}: ${e.message}`);
        useObject(p, s, e.message);
      }
    }
    if (!s.search) continue;
    onStep?.(`Buscando video para la escena ${i + 1}`);
    try {
      const c = await people.stock(s.search, { format: p.format, need: s.length, pick: s.pick, used, cache, size: FORMATS[p.format] });
      s.clip = c.file;
      credits.push(`Escena ${i + 1}: video de ${c.author} en Pexels — ${c.url}`);
    } catch (e) {
      if (!s.object) throw new Error(`Escena ${i + 1}: ${e.message}`);
      useObject(p, s, e.message);
    }
  }
  const real = await Promise.all(p.scenes.map((s, i) => (s.clip ? people.prepare(s, { size, fps: q.fps, cache, warnings: p.warnings, n: i + 1 }) : null)));
  for (const s of p.scenes) s.onVideo = Boolean(s.clip);
  const clips = (await render(p, q, cache, onStep)).map((c, i) => c || real[i]);
  onStep?.('Uniendo escenas, voz y música');
  const name = p.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'promo';
  const out = path.join(dir, `${name}${quality === 'draft' ? '-borrador' : ''}.mp4`);
  const credit = path.join(dir, `${name}-creditos.txt`);
  if (credits.length) fs.writeFileSync(credit, `Videos de archivo de Pexels (https://www.pexels.com)\r\n${credits.join('\r\n')}\r\n`);
  const { total, sheet } = await assemble(p, q, clips, spoken, out, cache);
  for (const f of fs.readdirSync(cache)) if (/\.local\.wav$/.test(f)) fs.rmSync(path.join(cache, f), { force: true });
  if (total > 60) p.warnings.push(`Dura ${Math.round(total)} s: para redes conviene menos de 30.`);
  return { video: out, vista: sheet, segundos: Number(total.toFixed(1)), escenas: clips.map((c, i) => `${i + 1} ${c.reused ? 'reutilizada' : 'nueva'}`).join(', '), demoro_s: Math.round((Date.now() - started) / 1000), ...(credits.length ? { creditos: credits } : {}), ...(p.warnings.length ? { REVISAR: p.warnings } : {}) };
}

async function fix(file, changes, opts) {
  const before = fs.readFileSync(file, 'utf8');
  const next = applyChanges(JSON.parse(before.replace(/^\ufeff/, '')), changes);
  normalize(next, path.dirname(path.resolve(file)));
  fs.writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
  try { return await make(file, opts); } catch (e) { fs.writeFileSync(file, before); throw e; }
}

function show(file) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  return [`${s.title || 'promo'} · ${s.format || 'vertical'} · estilo ${typeof s.style === 'object' ? JSON.stringify(s.style) : s.style || 'night'} · música ${s.music || 'upbeat'} · voz ${s.voice || 'female'}`,
    ...s.scenes.map((x, i) => `${i + 1}. [${x.clip || x.object || 'star'}${x.motion ? `, ${x.motion}` : ''}] «${x.text || ''}» — ${x.say || (x.speech ? '(habla en el video)' : '(sin voz)')}`)].join('\n');
}

const options = () => [`object: ${OBJECTS.join(', ')} · "text:-30%" (letras 3D) · ruta a un modelo .glb/.blend/.stl/.fbx/.obj`, `motion: ${MOTIONS.join(', ')}`, `style: ${Object.keys(STYLES).join(', ')} · o {"base":"night","accent":"#ff0000"} con ${Object.keys(STYLES.night).join(', ')}`, `music: ${MUSIC.join(', ')} · o un archivo`, 'clip: ruta a un video o foto · "search: woman drinking coffee" (Pexels) · con from, focus (left/center/right), pick, speech', `format: ${Object.keys(FORMATS).join(', ')}`, 'voice: female, male, none'].join('\n');

async function selftest() {
  const assert = require('assert');
  if (!findBlender() || !fs.existsSync(paths.ffmpeg() || '')) return 'OK promo.js (sin Blender o ffmpeg: no probé el video)';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-promo-test-'));
  try {
    const f = path.join(dir, 'guion.json');
    fs.writeFileSync(f, JSON.stringify({ title: 'Prueba', format: 'square', voice: 'none', music: 'none', scenes: [{ text: 'Uno', object: 'cup', seconds: 2 }, { text: 'Dos', object: 'star', seconds: 2 }] }));
    const a = await make(f, { quality: 'draft' });
    assert.ok(Math.abs(await duration(a.video) - a.segundos) < 0.3 && fs.existsSync(a.vista));
    assert.strictEqual(a.escenas, '1 nueva, 2 nueva');
    const b = await fix(f, ['1.text=Cambiado', '2.object=coin'], { quality: 'draft' });
    assert.strictEqual(b.escenas, '1 reutilizada, 2 nueva', 'cambiar un texto no vuelve a dibujar');
    await assert.rejects(fix(f, ['1.object=nada']), /no existe el objeto/);
    assert.match(show(f), /1\. \[cup\] «Cambiado»/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK promo.js';
}

module.exports = { make, fix, show, voices };

async function main([cmd, ...argv]) {
  if (cmd === 'test') return selftest();
  if (cmd === 'options') return options();
  const { pos, flags } = parseFlags(argv);
  if (!pos[0]) return 'Uso: promo.js make|fix|show <guion.json> … | options';
  if (!fs.existsSync(pos[0])) throw new Error(`No existe: ${pos[0]}`);
  if (cmd === 'show') return show(pos[0]);
  const opts = { quality: flags.quality, onStep: (s) => console.error(s) };
  if (cmd === 'make') return make(pos[0], opts);
  if (cmd === 'fix') { if (pos.length < 2) throw new Error('Falta la corrección, por ejemplo "2.text=Nuevo".'); return fix(pos[0], pos.slice(1), opts); }
  throw new Error(`No existe la acción "${cmd}".`);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1))).catch((e) => { console.error(e.message); process.exit(1); });
}
