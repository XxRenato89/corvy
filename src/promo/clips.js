#!/usr/bin/env node
/**
 * Corvy — Escenas con personas para los promocionales: videos o fotos propias y clips de archivo de Pexels.
 *   clips.js key      guarda la clave gratuita de Pexels que esté copiada en el portapapeles (no se muestra)
 *   clips.js status   dice si hay clave
 * Autotest: node src/promo/clips.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const paths = require('../paths');
const { writeFileAtomic } = require('../lib/atomic-write');
const { info, transcribe } = require('../media/video');

const CONFIG = path.join(__dirname, '..', '..', 'data', 'config.json');
const API = 'https://api.pexels.com/v1/videos/search';
const PHOTO_RE = /\.(?:png|jpe?g|webp|bmp)$/i;
const MAX_MB = 250;
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
/** Identidad de un archivo grande sin leerlo entero. */
const stamp = (f) => { const s = fs.statSync(f); return `${path.resolve(f)}|${s.size}|${Math.round(s.mtimeMs)}`; };

const ffmpeg = (args) => new Promise((resolve, reject) => {
  execFile(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, timeout: 10 * 60000, maxBuffer: 8 * 1024 * 1024 }, (e, _o, err) => (e ? reject(new Error(`ffmpeg: ${String(err).trim().split(/\r?\n/).pop() || e.message}`)) : resolve()));
});

const readConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^\ufeff/, '')); } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error('data/config.json está dañado: no lo toqué.'); } };
const pexelsKey = () => String(process.env.PEXELS_API_KEY || readConfig().pexelsApiKey || '').trim();

async function request(url, key, get = fetch) {
  const r = await get(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(20000) });
  if (r.status === 401 || r.status === 403) throw new Error('Pexels no aceptó la clave.');
  if (r.status === 429) throw new Error('Se acabó el cupo de Pexels por ahora (200 búsquedas por hora).');
  if (!r.ok) throw new Error(`Pexels respondió ${r.status}.`);
  return r.json();
}

/** De mejor a peor: que alcance la duración y respetando el orden de Pexels. Nunca uno ya usado en otra escena. */
function rank(videos, need, used) {
  const free = videos.filter((v) => !used.has(v.id) && v.video_files?.some((f) => f.file_type === 'video/mp4' && f.width && f.height));
  return [...free.filter((v) => v.duration >= need), ...free.filter((v) => v.duration < need)];
}

/** El archivo más chico que cubre el cuadro sin estirarse; si ninguno, el más grande. */
function bestFile(video, W, H) {
  const files = video.video_files.filter((f) => f.file_type === 'video/mp4' && f.width && f.height).sort((a, b) => a.width * a.height - b.width * b.height);
  return files.find((f) => f.width >= W * 0.95 && f.height >= H * 0.95) || files[files.length - 1];
}

/** Busca y baja un clip. La elección queda guardada: corregir otra cosa no cambia a la persona. */
async function stock(query, { format, need, pick = 1, used, cache, size: [W, H], key = pexelsKey(), get = fetch }) {
  const memory = path.join(cache, `pexels-${sha([query, format, pick])}.json`);
  let chosen = null;
  try { chosen = JSON.parse(fs.readFileSync(memory, 'utf8')); } catch {}
  if (chosen && !used.has(chosen.id) && fs.existsSync(path.join(cache, chosen.file))) { used.add(chosen.id); return { ...chosen, file: path.join(cache, chosen.file) }; }
  if (!key) throw new Error('Falta la clave gratuita de Pexels. Se pide en https://www.pexels.com/api/ ; con la clave copiada, corre: node src/promo/clips.js key');
  const orientation = { vertical: 'portrait', square: 'square', wide: 'landscape' }[format];
  const search = (o) => request(`${API}?${new URLSearchParams({ query, per_page: '30', ...(o ? { orientation: o } : {}) })}`, key, get);
  let list = rank((await search(orientation)).videos || [], need, used);
  if (list.length < pick) list = rank((await search('')).videos || [], need, used);
  const v = list[pick - 1];
  if (!v) throw new Error(`Pexels no tiene ${pick > 1 ? 'más videos' : 'videos'} para "${query}".`);
  const f = bestFile(v, W, H);
  if (!/^https:\/\//.test(f.link)) throw new Error('Pexels entregó un enlace no seguro.');
  const name = `pexels-${v.id}-${f.width}x${f.height}.mp4`;
  const file = path.join(cache, name);
  if (!fs.existsSync(file)) {
    // Sin la clave: el video lo entrega otro servidor.
    const r = await get(f.link, { signal: AbortSignal.timeout(180000) });
    if (!r.ok) throw new Error(`No pude bajar el clip de Pexels (${r.status}).`);
    if (Number(r.headers?.get?.('content-length')) > MAX_MB * 1048576) throw new Error(`El clip pesa más de ${MAX_MB} MB.`);
    fs.writeFileSync(`${file}.tmp`, Buffer.from(await r.arrayBuffer()));
    fs.renameSync(`${file}.tmp`, file);
  }
  used.add(v.id);
  const data = { id: v.id, file: name, author: String(v.user?.name || 'autor sin nombre'), url: v.url };
  fs.writeFileSync(memory, JSON.stringify(data));
  return { ...data, file };
}

/** Alguien hablando a cámara: su propia voz, con las palabras repartidas en el tiempo de cada frase. */
async function speech(s, cache) {
  const i = await info(s.clip);
  if (!i.audio) throw new Error(`${path.basename(s.clip)} no tiene sonido: quita "speech".`);
  const take = Math.min(s.seconds || 60, i.segundos - s.from, 60);
  if (take < 1) throw new Error(`"from" queda al final de ${path.basename(s.clip)} (dura ${i.segundos} s).`);
  const base = path.join(cache, `habla-${sha([stamp(s.clip), s.from, take])}`);
  if (!fs.existsSync(`${base}.json`)) {
    await ffmpeg(['-ss', String(s.from), '-t', String(take), '-i', s.clip, '-vn', '-ac', '2', '-ar', '48000', `${base}.wav`]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-promo-'));
    try {
      const words = (await transcribe(`${base}.wav`, dir)).flatMap((x) => spread(x));
      fs.writeFileSync(`${base}.json`, JSON.stringify(words));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const words = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'));
  return { file: `${base}.wav`, words, seconds: take, say: words.map((w) => w[2]).join(' '), own: true };
}
function spread({ start, end, text }) {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const chars = words.reduce((n, w) => n + w.length + 1, 0);
  let at = start;
  return words.map((w) => { const d = ((end - start) * (w.length + 1)) / chars; const r = [Number(at.toFixed(3)), Number((at + d).toFixed(3)), w]; at += d; return r; });
}

/** Llena el cuadro sin deformar, oscurece arriba y abajo para que se lean los textos y quita el sonido. */
async function prepare(s, { size: [W, H], fps, cache, warnings, n }) {
  const photo = PHOTO_RE.test(s.clip);
  const meta = photo ? null : await info(s.clip);
  if (meta && !meta.ancho) throw new Error(`${path.basename(s.clip)} no tiene imagen.`);
  if (meta && meta.segundos - s.from < 0.5) throw new Error(`Escena ${n}: "from" queda al final del video (dura ${meta.segundos} s).`);
  const out = path.join(cache, `clip-${sha([2, stamp(s.clip), W, H, fps, s.from, s.focus, s.length.toFixed(2)])}.mp4`);
  if (fs.existsSync(out)) return { file: out, reused: true };
  const crop = `crop=${W}:${H}:${{ left: '0', center: '(iw-ow)/2', right: 'iw-ow' }[s.focus]}:(ih-oh)/2`;
  let input;
  let chain;
  if (photo) {
    const frames = Math.ceil(s.length * fps);
    input = ['-i', s.clip];
    // Acercamiento lento; se agranda antes para que no tirite.
    chain = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}:${{ left: '0', center: '(iw-ow)/2', right: 'iw-ow' }[s.focus]}:(ih-oh)/2,zoompan=z='1+0.10*on/${frames}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=${frames}:s=${W}x${H}:fps=${fps}`;
  } else {
    const have = meta.segundos - s.from;
    if (have < s.length - 0.1) warnings.push(`Escena ${n}: el video dura ${have.toFixed(1)} s y la escena ${s.length.toFixed(1)} s; lo puse en cámara lenta${have < s.length / 2 ? ' y se congela al final' : ''}.`);
    const slow = Math.min(2, Math.max(1, s.length / have));
    input = ['-ss', String(s.from), '-i', s.clip];
    // Los iPhone graban en HDR: sin convertirlo, las caras salen lavadas.
    const hdr = await isHdr(s.clip) ? 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,' : '';
    chain = `${hdr}setpts=${slow.toFixed(4)}*(PTS-STARTPTS),fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,${crop},tpad=stop_mode=clone:stop_duration=${s.length.toFixed(2)}`;
  }
  const shade = `color=black:s=${W}x${H}:r=1:d=1,format=rgba,geq=r=0:g=0:b=0:a='255*max(0.55*pow(max(0,1-Y/(H*0.42)),1.3),0.6*pow(max(0,(Y-H*0.66)/(H*0.34)),1.2))'`;
  await ffmpeg([...input, '-f', 'lavfi', '-i', shade, '-filter_complex', `[0:v]${chain},setsar=1[v];[v][1:v]overlay=eof_action=repeat,format=yuv420p[o]`, '-map', '[o]', '-t', s.length.toFixed(3), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', `${out}.tmp.mp4`]);
  fs.renameSync(`${out}.tmp.mp4`, out);
  return { file: out, reused: false };
}
const isHdr = (file) => new Promise((resolve) => execFile(paths.ffmpeg(), ['-hide_banner', '-i', file], { windowsHide: true, timeout: 30000 }, (_e, _o, err) => resolve(/arib-std-b67|smpte2084/.test(String(err)))));

/** Guarda la clave copiada, después de probarla. Nunca se imprime. */
async function saveKey() {
  const key = await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { windowsHide: true, timeout: 15000 }, (e, out) => (e ? reject(new Error('No pude leer el portapapeles.')) : resolve(String(out).trim()))));
  if (!/^[A-Za-z0-9]{40,80}$/.test(key)) throw new Error('Lo que está copiado no parece una clave de Pexels. Cópiala en https://www.pexels.com/api/ y repite.');
  await request(`${API}?query=people&per_page=1`, key);
  writeFileAtomic(CONFIG, `${JSON.stringify({ ...readConfig(), pexelsApiKey: key }, null, 2)}\n`);
  return 'Clave de Pexels probada y guardada. Ya puedes pedir promocionales con personas.';
}

module.exports = { stock, speech, prepare, pexelsKey, PHOTO_RE };

async function selftest() {
  const assert = require('assert');
  const mp4 = (w, h) => ({ file_type: 'video/mp4', width: w, height: h, link: `https://x/${w}` });
  const vids = [{ id: 1, duration: 3, video_files: [mp4(1080, 1920)] }, { id: 2, duration: 9, user: { name: 'Ana' }, url: 'https://www.pexels.com/video/2/', video_files: [mp4(2160, 3840), mp4(1080, 1920), mp4(360, 640), { file_type: 'video/mp4', quality: 'hls', width: null, height: null }] }, { id: 3, duration: 8, video_files: [mp4(720, 1280)] }];
  assert.deepStrictEqual(rank(vids, 5, new Set([3])).map((v) => v.id), [2, 1]);
  assert.strictEqual(bestFile(vids[1], 1080, 1920).width, 1080);
  assert.strictEqual(bestFile(vids[2], 1080, 1920).width, 720);
  assert.deepStrictEqual(spread({ start: 1, end: 2, text: ' hola tu ' }).map((w) => w[2]), ['hola', 'tu']);
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-clips-'));
  try {
    let calls = 0;
    const seen = [];
    const get = async (url, o) => { calls++; seen.push([url, o.headers?.Authorization]); return url.startsWith(API) ? { ok: true, status: 200, json: async () => ({ videos: vids }) } : { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4) }; };
    const o = { format: 'vertical', need: 5, cache, size: [1080, 1920], key: 'k', get };
    const a = await stock('coffee', { ...o, used: new Set() });
    assert.deepStrictEqual([a.id, a.author, calls], [2, 'Ana', 2]);
    assert.ok(/orientation=portrait/.test(seen[0][0]) && seen[0][1] === 'k' && seen[1][1] === undefined, 'la clave solo va a Pexels');
    await stock('coffee', { ...o, need: 99, used: new Set() });
    assert.strictEqual(calls, 2, 'la elección se conserva');
    assert.strictEqual((await stock('coffee', { ...o, pick: 2, used: new Set() })).id, 3);
    await assert.rejects(stock('otra', { ...o, key: '', used: new Set() }), /Falta la clave/);
    await assert.rejects(stock('otra', { ...o, get: async () => ({ ok: false, status: 401 }), used: new Set() }), /no aceptó/);
  } finally { fs.rmSync(cache, { recursive: true, force: true }); }
  return 'OK clips.js';
}

if (require.main === module) {
  const cmd = process.argv[2];
  const run = cmd === 'test' ? selftest : cmd === 'key' ? saveKey : async () => (pexelsKey() ? 'Pexels: con clave.' : 'Pexels: sin clave. Se pide gratis en https://www.pexels.com/api/ ; cópiala y corre: node src/promo/clips.js key');
  run().then((m) => console.log(m)).catch((e) => { console.error(e.message); process.exit(1); });
}
