/**
 * Corvy — Edición de video con ffmpeg, sin abrir programas: recortar, vertical para redes, texto, subtítulos automáticos,
 * música, unir, GIF, audio y peso máximo. Entrega una lámina con 3 cuadros para mirar el resultado.
 *   video.js edit <entrada> <salida.mp4> [--from 5 --to 15] [--vertical | --square] [--fill] [--text "Oferta"] [--text-at top|center|bottom]
 *            [--subs auto|archivo.srt] [--music pista.mp3 --music-volume 0.2] [--mute] [--speed 1.5] [--max-mb 15]
 *   video.js join <salida.mp4> <a.mp4> <b.mp4>…
 *   video.js gif <entrada> <salida.gif> [--from 2 --to 6] [--width 480]
 *   video.js audio <entrada> <salida.mp3|wav>
 *   video.js info <archivo>
 * Autotest: node src/media/video.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const paths = require('../paths');
const { runPython } = require('../lib/python');
const { parseFlags, assertNotInput } = require('../lib/cli-flags');

const FFMPEG = paths.ffmpeg();
const FONT = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', 'segoeuib.ttf').replace(/\\/g, '/').replace(':', '\\:');
const THREADS = Math.max(2, Math.floor(os.cpus().length / 2));
const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'];

const ffmpeg = (args, { cwd } = {}) => new Promise((resolve, reject) => {
  execFile(FFMPEG, ['-hide_banner', '-y', '-threads', String(THREADS), ...args], { cwd, windowsHide: true, timeout: 20 * 60000, maxBuffer: 32 * 1024 * 1024 }, (err, _out, stderr) => {
    if (!err) return resolve(String(stderr));
    const lines = String(stderr).trim().split(/\r?\n/);
    reject(new Error(lines.filter((l) => /error|invalid|no such|unable/i.test(l)).slice(-2).join(' ') || lines.pop() || err.message));
  });
});

/** Segundos desde "90", "1:30" o "0:01:30.5". */
function seconds(t) {
  if (t === undefined || t === '') return null;
  const n = String(t).split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Tiempo no válido: ${t}`);
  return n;
}

function info(file) {
  if (!fs.existsSync(file)) throw new Error(`No existe: ${file}`);
  return new Promise((resolve, reject) => {
    execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true, timeout: 30000 }, (_e, _o, err) => {
      const text = String(err);
      // Los PNG no traen duración: cuentan como 0 segundos.
      const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(text) || (/Duration: N\/A[\s\S]*Video: (?:png|webp|mjpeg)/.test(text) ? [0, 0, 0, 0] : null);
      if (!d) return reject(new Error(`No pude leer ${path.basename(file)} como video o audio.`));
      const v = /Video:.*?(\d{2,5})x(\d{2,5})/.exec(text);
      const turned = /rotation of -?90/.test(text);
      resolve({
        segundos: Number((d[1] * 3600 + d[2] * 60 + Number(d[3])).toFixed(2)),
        ancho: v ? Number(turned ? v[2] : v[1]) : 0, alto: v ? Number(turned ? v[1] : v[2]) : 0,
        audio: /Audio:/.test(text), mb: Number((fs.statSync(file).size / 1048576).toFixed(2))
      });
    });
  });
}

/** Parte un texto en líneas que caben en el ancho. */
function wrap(text, max) {
  const lines = [''];
  for (const w of String(text).split(/\s+/)) {
    const cur = lines[lines.length - 1];
    if (cur && cur.length + 1 + w.length > max) lines.push(w);
    else lines[lines.length - 1] = cur ? `${cur} ${w}` : w;
  }
  return lines;
}

/** Igual que wrap, pero reparte parejo para no dejar una palabra sola al final. */
function wrapEven(text, max) {
  const count = wrap(text, max).length;
  let n = Math.min(max, Math.ceil(text.length / count));
  while (n < max && wrap(text, n).length > count) n++;
  return wrap(text, n);
}

/** Filtros de imagen del pedido. textFiles: nombres de archivo con cada línea del texto (así no hay que escapar nada). */
function videoFilter({ size, fill, speed, lines = [], textFiles = [], textAt = 'top' }) {
  const steps = [];
  if (size) {
    const [w, h] = size;
    if (fill) steps.push(`scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`);
    else {
      // El fondo se difumina en chico y se agranda: se ve igual y es mucho más rápido.
      steps.push(`split[a][b];[a]scale=${w / 8}:${h / 8}:force_original_aspect_ratio=increase,crop=${w / 8}:${h / 8},boxblur=6:2,scale=${w}:${h}[bg];[b]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`);
    }
  } else steps.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  if (speed !== 1) steps.push(`setpts=PTS/${speed}`);
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const total = `${textFiles.length}*fs*1.25`.replace(/fs/g, '(FS)');
  // En vertical, el 12 % de arriba y el 20 % de abajo los tapan los botones de Instagram y TikTok.
  const top = { top: 'h*0.13', center: `(h-${total})/2`, bottom: `h*0.78-${total}` }[textAt];
  if (!top) throw new Error('--text-at debe ser top, center o bottom.');
  textFiles.forEach((f, i) => {
    const px = `min(w*0.075\\,w*0.88/${(longest * 0.58).toFixed(2)})`;
    steps.push(`drawtext=fontfile='${FONT}':textfile=${f}:expansion=none:fontsize='${px}':fontcolor=white:borderw=5:bordercolor=black@0.75:x=(w-text_w)/2:y='${top.replace(/FS/g, px)}+${i}*${px}*1.25'`);
  });
  return steps.join(',');
}

const srtTime = (t) => { const ms = Math.round(t * 1000); const p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };

/** Frases con tiempos -> SRT con líneas cortas, repartiendo el tiempo según el largo. */
function toSrt(segments, max = 32) {
  const cues = [];
  for (const s of segments) {
    const parts = wrapEven(s.text, max);
    const total = parts.reduce((n, p) => n + p.length, 0);
    let at = s.start;
    for (const p of parts) {
      const end = at + (s.end - s.start) * (p.length / total);
      cues.push(`${cues.length + 1}\n${srtTime(at)} --> ${srtTime(end)}\n${p}\n`);
      at = end;
    }
  }
  return cues.join('\n');
}

async function transcribe(file, dir) {
  await ffmpeg(['-i', path.resolve(file), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', 'voz.wav'], { cwd: dir });
  await runPython(path.join(__dirname, '..', 'meetings', 'transcribe-meeting.py'), [path.join(dir, 'voz.wav'), path.join(dir, 'voz.txt'), path.join(dir, 'voz.json'), '4'], { ...paths.WHISPER_ENV, python: paths.whisperPython(), timeout: 60 * 60000 });
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'voz.json'), 'utf8'));
  const segments = Array.isArray(data) ? data : data.segments || [];
  if (!segments.length) throw new Error('No escuché voz en el video: no hay qué subtitular.');
  return segments;
}

async function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-video-'));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Datos del resultado y una lámina con 3 cuadros, para mirarlo antes de entregar. */
async function report(out, extra = {}) {
  const i = await info(out);
  const vista = path.join(os.tmpdir(), `corvy-vista-${path.basename(out).replace(/\W+/g, '-')}.png`);
  if (i.ancho) await ffmpeg(['-i', out, '-vf', `fps=3/${Math.max(0.2, i.segundos)},scale=-2:640,tile=3x1`, '-frames:v', '1', vista]);
  return { archivo: path.resolve(out), ...i, ...(i.ancho ? { vista } : {}), ...extra };
}

async function edit(input, out, o = {}) {
  const src = await info(input);
  if (!src.ancho) throw new Error('El archivo no tiene imagen.');
  assertNotInput(out, [input, o.music, o.subs].filter(Boolean));
  for (const f of [o.music, o.subs !== 'auto' && o.subs].filter(Boolean)) if (!fs.existsSync(f)) throw new Error(`No existe: ${f}`);
  const from = seconds(o.from) || 0;
  const to = Math.min(seconds(o.to) ?? src.segundos, src.segundos);
  if (from >= to) throw new Error(`El tramo no existe: el video dura ${src.segundos} s.`);
  const speed = Number(o.speed || 1);
  if (!(speed >= 0.5 && speed <= 4)) throw new Error('--speed va de 0.5 a 4.');
  const length = (to - from) / speed;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  return withTemp(async (dir) => {
    const lines = o.text ? wrap(o.text, o.vertical ? 20 : 32) : [];
    const textFiles = lines.map((l, i) => { fs.writeFileSync(path.join(dir, `t${i}.txt`), l); return `t${i}.txt`; });
    const size = o.vertical ? [1080, 1920] : o.square ? [1080, 1080] : null;
    const voice = src.audio && !o.mute;
    let filter = videoFilter({ size, fill: o.fill, speed, lines, textFiles, textAt: o['text-at'] });
    const extra = {};
    if (o.subs) {
      const srt = path.join(dir, 's.srt');
      if (o.subs === 'auto') {
        if (!src.audio) throw new Error('El video no tiene audio: no hay qué subtitular.');
        // Se transcribe el tramo final, con su velocidad y sin música: los tiempos calzan solos.
        await ffmpeg(['-ss', String(from), '-t', String(to - from), '-i', path.resolve(input), '-vn', '-af', `atempo=${speed}`, 'tramo.wav'], { cwd: dir });
        fs.writeFileSync(srt, toSrt(await transcribe(path.join(dir, 'tramo.wav'), dir), o.vertical ? 24 : 38));
        extra.subtitulos = path.resolve(out).replace(/\.\w+$/, '.srt');
        fs.copyFileSync(srt, extra.subtitulos);
      } else fs.copyFileSync(o.subs, srt);
      filter += `,subtitles=s.srt:force_style='FontName=Segoe UI,Bold=1,FontSize=${o.vertical ? 13 : 20},Outline=2,Shadow=0,Alignment=2,MarginV=${o.vertical ? 62 : 22}'`;
    }
    const args = ['-ss', String(from), '-t', String(to - from), '-i', path.resolve(input)];
    const graph = [`[0:v]${filter}[v]`];
    if (voice) graph.push(`[0:a]atempo=${speed}[voz]`);
    if (o.music) {
      args.push('-stream_loop', '-1', '-i', path.resolve(o.music));
      graph.push(`[1:a]volume=${Number(o['music-volume'] || (voice ? 0.2 : 0.8))},afade=t=out:st=${Math.max(0, length - 1.5).toFixed(2)}:d=1.5[mus]`);
      if (voice) graph.push('[voz][mus]amix=inputs=2:duration=first:normalize=0[aud]');
    }
    const audio = o.music ? (voice ? '[aud]' : '[mus]') : voice ? '[voz]' : '';
    const encode = [...H264];
    if (o['max-mb']) {
      const kbps = Math.floor((Number(o['max-mb']) * 8192 * 0.94) / length - 128);
      if (!(kbps >= 150)) throw new Error(`${o['max-mb']} MB es muy poco para ${Math.round(length)} segundos: se vería mal. Acorta el video o sube el límite.`);
      encode.push('-maxrate', `${kbps}k`, '-bufsize', `${kbps}k`);
    }
    await ffmpeg([...args, '-filter_complex', graph.join(';'), '-map', '[v]', ...(audio ? ['-map', audio] : []), '-t', length.toFixed(3), ...encode, path.resolve(out)], { cwd: dir });
    return report(out, extra);
  });
}

async function join(out, files) {
  assertNotInput(out, files);
  const all = await Promise.all(files.map(info));
  if (all.some((i) => !i.ancho)) throw new Error('Todos los archivos deben ser videos.');
  const [w, h] = [all[0].ancho, all[0].alto].map((n) => n - (n % 2));
  const graph = all.map((i, n) => `[${n}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${n}];`
    + (i.audio ? `[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=0:${i.segundos}[a${n}]` : `anullsrc=r=48000:cl=stereo,atrim=0:${i.segundos}[a${n}]`)).join(';');
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  await ffmpeg([...files.flatMap((f) => ['-i', f]), '-filter_complex', `${graph};${all.map((_, n) => `[v${n}][a${n}]`).join('')}concat=n=${all.length}:v=1:a=1[v][a]`, '-map', '[v]', '-map', '[a]', ...H264, out]);
  return report(out);
}

async function gif(input, out, o = {}) {
  const src = await info(input);
  const from = seconds(o.from) || 0;
  const to = seconds(o.to) ?? Math.min(src.segundos, from + 6);
  await ffmpeg(['-ss', String(from), '-t', String(to - from), '-i', input, '-filter_complex', `fps=12,scale=${Number(o.width || 480)}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer`, out]);
  return report(out);
}

async function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual([seconds('90'), seconds('1:30'), seconds('0:01:30.5'), seconds()], [90, 90, 90.5, null]);
  assert.deepStrictEqual(wrap('Oferta de verano para todos', 12), ['Oferta de', 'verano para', 'todos']);
  assert.deepStrictEqual(wrapEven('Marcela prepara las fotos y Diego revisa los pagos.', 24), ['Marcela prepara', 'las fotos y Diego', 'revisa los pagos.']);
  assert.strictEqual(toSrt([{ start: 1, end: 3, text: 'hola equipo' }], 5), '1\n00:00:01,000 --> 00:00:01,800\nhola\n\n2\n00:00:01,800 --> 00:00:03,000\nequipo\n');
  if (!FFMPEG || !fs.existsSync(FFMPEG)) return 'OK video.js (sin ffmpeg: no probé la edición)';
  return withTemp(async (dir) => {
    const f = (n) => path.join(dir, n);
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', ...H264, f('a.mp4')]);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=360x640:r=25:d=1', ...H264, f('b.mp4')]);
    fs.writeFileSync(f('s.srt'), toSrt([{ start: 0, end: 1, text: 'Hola: ¿qué tal?' }]));
    const [r, j, g] = await Promise.all([
      edit(f('a.mp4'), f('r.mp4'), { from: '1', to: '3', vertical: true, text: "100% \"nuevo\": 'año' \\ fin", subs: f('s.srt'), speed: 2 }),
      join(f('j.mp4'), [f('a.mp4'), f('b.mp4')]),
      gif(f('a.mp4'), f('g.gif'), { to: '1', width: 160 })
    ]);
    assert.deepStrictEqual([r.ancho, r.alto, Math.round(r.segundos), r.audio], [1080, 1920, 1, true]);
    assert.deepStrictEqual([j.ancho, j.alto, Math.round(j.segundos), j.audio], [640, 360, 5, true]);
    assert.strictEqual(g.ancho, 160);
    await assert.rejects(edit(f('a.mp4'), f('a.mp4')), /original no se toca/);
    await assert.rejects(edit(f('a.mp4'), f('x.mp4'), { from: '9' }), /tramo no existe/);
    for (const v of [r, j, g]) fs.rmSync(v.vista, { force: true });
    return 'OK video.js';
  });
}

module.exports = { edit, join, gif, info, toSrt, transcribe };

async function main([cmd, ...argv]) {
  if (cmd === 'test') return selftest();
  const { pos, flags } = parseFlags(argv, ['vertical', 'square', 'fill', 'mute']);
  if (cmd === 'info' && pos[0]) return info(pos[0]);
  if (cmd === 'edit' && pos.length === 2) return edit(pos[0], pos[1], flags);
  if (cmd === 'join' && pos.length > 2) return join(pos[0], pos.slice(1));
  if (cmd === 'gif' && pos.length === 2) return gif(pos[0], pos[1], flags);
  if (cmd === 'audio' && pos.length === 2) { await info(pos[0]); assertNotInput(pos[1], [pos[0]]); await ffmpeg(['-i', pos[0], '-vn', pos[1]]); return report(pos[1]); }
  throw new Error('Uso: video.js edit|join|gif|audio|info … (detalle en la skill video-editing)');
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1))).catch((e) => { console.error(e.message); process.exit(1); });
}
