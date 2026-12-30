#!/usr/bin/env node
/**
 * Corvy — Clips de video con IA en Google Flow (Veo), con la cuenta y el plan del usuario ya abiertos en su navegador.
 *   flow.js make "agua cayendo sobre café molido…" [--vertical] [--out clip.mp4]   8 s, 720p, 10 créditos, cerca de 1 min
 *   flow.js status            créditos que quedan y gasto de hoy
 *   flow.js limit 100         créditos que Corvy puede gastar por día (parte en 60)
 * En webs y promocionales: "flow: descripción". El clip queda guardado: repetir el guion no vuelve a gastar.
 * Antes de generar lee el costo que muestra Flow y se detiene si no es el esperado.
 * Autotest: node src/media/flow.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..');
const STATE = path.join(ROOT, 'data', 'flow.json');
const HOME = 'https://flow.google.com/';
const FLOW_RE = /^flow:\s*(\S.*)$/is;
const VIDEO = '=mm,22,18,15';
const COST = 10;
const DAY_LIMIT = 60;
const WAIT_MS = 6 * 60000;
const MAX_BYTES = 60 * 1048576;
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 14);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('sv');

const readState = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error('data/flow.json está dañado: no lo toqué.'); } };
const saveState = (file, change) => { const s = { ...readState(file), ...change }; fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, `${JSON.stringify(s, null, 2)}\n`); return s; };
const spentToday = (s) => (s.day === today() ? Number(s.spent) || 0 : 0);

/** Habla con la extensión del navegador a través de Corvy. */
async function bridge(action, params = {}) {
  let token = process.env.CORVY_TOKEN || '';
  if (!token) try { token = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'config.json'), 'utf8').replace(/^\ufeff/, '')).panelToken || ''; } catch {}
  const base = (process.env.CORVY_BASE_URL || 'http://127.0.0.1:4322').replace(/\/+$/, '');
  let r;
  try { r = await fetch(`${base}/api/ext/exec`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-corvy-token': token }, body: JSON.stringify({ action, params }), signal: AbortSignal.timeout(70000) }); } catch { throw new Error('Corvy no respondió: revisa que esté abierto.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.message || d.error || `HTTP ${r.status}`);
  return d.data;
}

/** Un clip a la vez: dos pedidos juntos se mezclarían en la misma página. */
async function locked(file, work) {
  const lock = `${file}.lock`;
  const end = Date.now() + WAIT_MS + 60000;
  for (;;) {
    try { fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let alive = false;
      try { process.kill(Number(fs.readFileSync(lock, 'utf8')), 0); alive = true; } catch (x) { alive = x.code === 'EPERM'; }
      if (!alive) { fs.rmSync(lock, { force: true }); continue; }
      if (Date.now() > end) throw new Error('Flow está ocupado con otro clip.');
      await sleep(1500);
    }
  }
  try { return await work(); } finally { fs.rmSync(lock, { force: true }); }
}

/** La página de Flow: todo por el nombre visible de los botones, en español o inglés. */
function page(exec, tabId, pause) {
  const look = async () => (await exec('snapshot', { tabId, maxText: 6000 })) || {};
  const find = async (re, tries = 1) => {
    for (let i = 0; ; i++) {
      const hit = ((await look()).interactive || []).find((x) => re.test(x.label));
      if (hit || i >= tries - 1) return hit;
      await pause(1000);
    }
  };
  const press = async (re, name, tries = 4) => {
    const hit = await find(re, tries);
    if (!hit) throw new Error(`Flow cambió su página: no encontré "${name}". No gasté créditos.`);
    await exec('click', { ref: hit.ref, tabId });
    await pause(500);
    return hit;
  };
  const rows = async (selector, fields) => ((await exec('query', { selector, fields, limit: 200, tabId })) || []);
  /** Cada clip tiene una dirección propia que no cambia al recargar; la miniatura y el video la comparten. */
  const media = async () => {
    const all = [...await rows('video', ['@src']), ...await rows('img', ['@src'])].filter((u) => /^https:\/\/flow\.google\.com\/asb\//.test(u));
    return [...new Set(all.map((u) => u.split('=')[0]))];
  };
  return { look, find, press, rows, media };
}

async function openProject(exec, file, pause) {
  const { project } = readState(file);
  const opened = await exec('open', { url: project || HOME, active: false, silent: true, waitLoad: true, newTab: true });
  const tabId = opened.id;
  const p = page(exec, tabId, pause);
  const SETTINGS = /^(?:Botón de configuración|Settings button)/i;
  const AGENT = /^(?:Agente de Flow|Flow Agent)$/i;
  try {
    let ready = await p.find(new RegExp(`${SETTINGS.source}|${AGENT.source}|^(?:Configuración de agentes|Agent settings)|Proyecto nuevo$|New project$|Proyectos$|Projects$|^(?:Acceder|Sign in)`, 'i'), 20);
    const url = (await p.look()).url || '';
    if (/accounts\.google\.com/.test(url) || /^(?:Acceder|Sign in)/i.test(ready?.label || '')) throw new Error('Flow pide iniciar sesión: ábrelo en tu navegador, entra con tu cuenta y repite.');
    if (!/\/project\//.test(url)) {
      await p.press(/Proyectos$|Projects$/i, 'Proyectos');
      await p.press(/^(?:add )?(?:Proyecto nuevo|New project)$/i, 'Proyecto nuevo');
      for (let i = 0; i < 15 && !/\/project\//.test((await p.look()).url || ''); i++) await pause(1000);
      const made = (await p.look()).url || '';
      if (!/^https:\/\/flow\.google\.com\/project\/[\w-]+/.test(made)) throw new Error('No pude abrir un proyecto en Flow. No gasté créditos.');
      saveState(file, { project: made.split(/[?#]/)[0] });
    }
    // Con el agente encendido decide él cuánto generar: se usa siempre el modo directo.
    for (let i = 0; i < 3 && !(await p.find(SETTINGS, 5)); i++) {
      if (await p.find(AGENT)) await p.press(AGENT, 'Agente de Flow');
      else await p.press(/^(?:Cerrar|Close)$/i, 'Cerrar el panel del agente');
    }
    return { tabId, p, SETTINGS };
  } catch (e) { await exec('close', { tabId }).catch(() => {}); throw e; }
}

/** Deja puesto: video, formato, Veo Lite, una sola toma. Devuelve el costo que muestra Flow. */
async function configure({ p, SETTINGS }, vertical) {
  await p.press(SETTINGS, 'Configuración');
  await p.press(/^(?:videocam )?Video$/i, 'Video');
  await p.press(vertical ? /9:16$/ : /16:9$/, vertical ? '9:16' : '16:9');
  const MODEL = /^(?:Seleccionar familia de modelos|Select model family)/i;
  const model = async () => (await p.rows('button', ['@aria-label', 'text'])).find((x) => MODEL.test(x)) || '';
  if (!/Veo 3\.1 - Lite/i.test(await model())) {
    await p.press(MODEL, 'el modelo');
    await p.press(/^Veo .*Lite$/i, 'Veo Lite');
  }
  await p.press(/^x1$/, 'x1');
  const on = (await p.rows('[role=radio]', ['text', '@aria-checked'])).filter((x) => /true$/.test(x)).join(' ');
  if (!/Video/i.test(on) || !on.includes(vertical ? '9:16' : '16:9') || !/x1\b/.test(on) || !/Lite/i.test(await model())) throw new Error('Flow no aceptó los ajustes del clip. No gasté créditos.');
  const cost = Number(/^([\d.,]+) (?:créditos?|credits?)$/i.exec((await p.find(/^[\d.,]+ (?:créditos?|credits?)$/i))?.label || '')?.[1].replace(/\D/g, '') || NaN);
  if (!(cost >= 0)) throw new Error('Flow no mostró el costo del clip. No gasté créditos.');
  await p.press(SETTINGS, 'Configuración');
  return cost;
}

async function save(exec, tabId, src, out) {
  const d = await exec('fetch_file', { url: src, tabId });
  const m = /^data:video\/[\w.+-]+(?:;[^,;]+)*;base64,/.exec(String(d?.dataUrl || '').slice(0, 200));
  if (!m) throw new Error('Flow no entregó un video.');
  const buf = Buffer.from(d.dataUrl.slice(m[0].length), 'base64');
  if (buf.length < 20000 || buf.length > MAX_BYTES || buf.subarray(4, 8).toString() !== 'ftyp') throw new Error('El video de Flow llegó incompleto.');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(`${out}.tmp`, buf);
  fs.renameSync(`${out}.tmp`, out);
}

/** Pide un clip y lo guarda en `out`. Si quedó uno pagado sin bajar, lo recupera en vez de pagar otro. */
async function make(prompt, out, { vertical = false, exec = bridge, state = STATE, pause = sleep, onStep, key = sha([prompt, vertical, out]) } = {}) {
  const text = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (text.length < 15) throw new Error('Describe el clip: qué se ve, qué se mueve, la luz y la cámara.');
  if (text.length > 1500) throw new Error('La descripción del clip es muy larga (máximo 1500 letras).');
  return locked(state, async () => {
    const s = readState(state);
    const limit = Number(s.limit) || DAY_LIMIT;
    const waiting = s.pending?.key === key ? s.pending : null;
    if (!waiting && spentToday(s) + COST > limit) throw new Error(`Tope diario de Flow: hoy se usaron ${spentToday(s)} de ${limit} créditos. Solo el usuario puede subirlo (node src/media/flow.js limit 100).`);
    onStep?.('Abriendo Google Flow');
    const flow = await openProject(exec, state, pause);
    const { tabId, p } = flow;
    try {
      let before = waiting?.before;
      if (!before) {
        const cost = await configure(flow, vertical);
        if (cost > COST) throw new Error(`Flow pide ${cost} créditos por el clip y esperaba ${COST}: no lo generé.`);
        const box = ((await p.look()).interactive || []).find((x) => x.role === 'textbox' && x.type === 'contenteditable');
        if (!box) throw new Error('Flow cambió su página: no encontré dónde escribir. No gasté créditos.');
        await exec('type', { ref: box.ref, text, tabId });
        await pause(500);
        if (!(await p.look()).text?.replace(/\s+/g, ' ').includes(text.slice(0, 40))) throw new Error('Flow no recibió la descripción. No gasté créditos.');
        before = await p.media();
        // Se anota antes de pulsar: si algo se corta después, el clip pagado se recupera.
        saveState(state, { day: today(), spent: spentToday(s) + cost, pending: { key, before, at: Date.now() } });
        await p.press(/^(?:Iniciar generación|Start generation|Generate)$/i, 'Iniciar generación');
        onStep?.('Generando el clip en Flow (cerca de 1 minuto)');
      } else onStep?.('Recuperando un clip que ya estaba pagado');
      const end = Date.now() + (waiting ? 60000 : WAIT_MS);
      let seen = false;
      let misses = 0;
      for (let i = 0; ; i++) {
        await pause(4000);
        const page = await p.look();
        const busy = /(?:^|\n)\s*\d{1,3}\s*%/.test(page.text || '');
        seen = seen || busy;
        const bad = /[^\n]*(?:no se pudo generar|error al generar|generación falló|se produjo un error|infring|incumpl|políticas de uso|failed|violate|unusual activity|actividad inusual|sin créditos|no tienes suficientes créditos|not enough credits)[^\n]*/i.exec(page.text || '');
        if (bad && !busy) {
          // Google no cobra las generaciones fallidas.
          saveState(state, { spent: spentToday(s), pending: null });
          throw new Error(`Flow no generó el clip: ${bad[0].trim().slice(0, 160)}`);
        }
        // La pestaña trabaja de fondo y ahí Flow solo carga la miniatura: el video se pide con su misma dirección.
        const fresh = !busy && (await p.media()).find((u) => !before.includes(u));
        if (fresh) {
          try { await save(exec, tabId, `${fresh}${VIDEO}`, out); break; } catch (e) { if (Date.now() > end || ++misses > 8) throw new Error(`El clip está listo en Flow, pero no pude bajarlo: ${e.message} Repite el mismo pedido: no gasta de nuevo.`); }
        }
        if (!busy && !seen && !waiting && i === 7 && !fresh) {
          // Queda anotado: si al final sí partió, al repetir se recupera en vez de pagar otro.
          throw new Error('Flow no empezó a generar. Repite el pedido: primero busca si el clip quedó hecho.');
        }
        if (Date.now() > end) {
          if (waiting) { saveState(state, { pending: null }); throw new Error('No encontré el clip que estaba pendiente en Flow. Al repetir se generará uno nuevo.'); }
          throw new Error('Flow está demorando. Repite el mismo pedido en unos minutos: recupera el clip sin gastar de nuevo.');
        }
      }
      const done = saveState(state, { pending: null });
      return { file: out, usedToday: spentToday(done), limit };
    } finally { await exec('close', { tabId }).catch(() => {}); }
  });
}

/** Para webs y promocionales: "flow: …". El mismo texto usa siempre el mismo clip; otra toma se pide con pick. */
async function flowClip(spec, { cache, vertical = false, pick = 1, ...o }) {
  const prompt = FLOW_RE.exec(spec)?.[1];
  if (!prompt) throw new Error('Escribe "flow: " y qué se ve en el clip.');
  const id = sha([prompt.trim(), vertical, pick]);
  const file = path.join(cache, `flow-${id}.mp4`);
  if (fs.existsSync(file)) return { file, reused: true };
  return make(`${prompt.trim().replace(/[.\s]+$/, '')}. Realista, sin texto ni logotipos, nadie famoso.`, file, { vertical, key: id, ...o });
}

async function status({ exec = bridge, state = STATE, pause = sleep } = {}) {
  const s = readState(state);
  return locked(state, async () => {
    const { tabId, p } = await openProject(exec, state, pause);
    try {
      await p.press(/^(?:Detalles de la cuenta|Account details)$/i, 'Detalles de la cuenta');
      const left = await p.find(/^[\d.,]+ (?:créditos de Google Flow|Google Flow credits)$/i, 5);
      return { creditos: left ? Number(left.label.replace(/\D/g, '')) : 'no visibles', clipsPosibles: left ? Math.floor(Number(left.label.replace(/\D/g, '')) / COST) : undefined, usadosHoyPorCorvy: spentToday(s), topeDiario: Number(s.limit) || DAY_LIMIT };
    } finally { await exec('close', { tabId }).catch(() => {}); }
  });
}

module.exports = { make, flowClip, status, FLOW_RE };

async function selftest() {
  const assert = require('assert');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-flow-'));
  const state = path.join(dir, 'flow.json');
  const mp4 = `data:video/mp4;base64,${Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(30000)]).toString('base64')}`;
  /** Flow de mentira: mismas etiquetas y mismo orden que la página real. */
  const fake = ({ cost = 10, fail = false, never = false, login = false } = {}) => {
    const w = { url: '', generated: 0, closed: 0, agent: true, open: false, ratio: '16:9', count: 'x2', model: 'Omni 1.2 Flash', menu: false, video: false, text: '', old: 'https://flow.google.com/asb/OLD', clips: [], polls: 0, tries: 0 };
    const labels = () => {
      if (login) return ['Sign in'];
      if (!/project/.test(w.url)) return ['grid_view Proyectos', 'add Proyecto nuevo'];
      return ['Detalles de la cuenta', '1,050 créditos de Google Flow', w.agent ? 'Configuración de agentes' : 'Botón de configuración', 'Agente de Flow', 'BOX', 'Iniciar generación',
        ...(w.open ? ['image Imagen', 'videocam Video', 'crop_16_9 16:9', 'crop_9_16 9:16', 'Seleccionar familia de modelos', 'x1', 'x2', `${cost} créditos`, ...(w.menu ? ['Omni 1.2 Flash', 'Veo 3.1 - Lite'] : [])] : [])];
    };
    w.exec = async (action, q) => {
      if (action === 'open') { w.url = q.url; return { id: 7 }; }
      if (action === 'close') { w.closed++; return {}; }
      if (action === 'snapshot') {
        if (w.generated && ++w.polls > 2 && !fail && !never) w.clips = ['https://flow.google.com/asb/NEW'];
        return { url: w.url, text: `${w.text}\n${w.generated && fail ? 'Se produjo un error' : w.generated && !w.clips.length && !never ? '41%' : ''}`, interactive: labels().map((l, i) => (l === 'BOX' ? { ref: `c${i}`, label: '¿Qué quieres crear?', role: 'textbox', type: 'contenteditable' } : { ref: `c${i}`, label: l, role: '', type: '' })) };
      }
      if (action === 'type') { w.text = q.text; return {}; }
      if (action === 'fetch_file') { assert.strictEqual(q.url, 'https://flow.google.com/asb/NEW=mm,22,18,15'); if (!w.tries++) throw new Error('aún no'); return { dataUrl: mp4 }; }
      assert.notStrictEqual(action, 'focus', 'no le cambia la pestaña al usuario');
      if (action === 'query') {
        if (q.selector === 'img') return [w.old, ...w.clips];
        if (q.selector === 'video') return [];
        if (q.selector === 'button') return [`Seleccionar familia de modelos | ${w.model}`];
        return [`Video | ${w.video}`, `16:9 | ${w.ratio === '16:9'}`, `9:16 | ${w.ratio === '9:16'}`, `x1 | ${w.count === 'x1'}`];
      }
      if (action === 'click') {
        const l = labels()[Number(q.ref.slice(1))];
        if (/Proyecto nuevo/.test(l)) w.url = 'https://flow.google.com/project/abc-1';
        if (l === 'Agente de Flow') w.agent = !w.agent;
        if (l === 'Botón de configuración') w.open = !w.open;
        if (l === 'videocam Video') w.video = true;
        if (/^crop_/.test(l)) w.ratio = l.split(' ')[1];
        if (/^x\d/.test(l)) w.count = l;
        if (/familia/.test(l)) w.menu = true;
        if (/^Veo/.test(l)) { w.model = l; w.menu = false; }
        if (l === 'Iniciar generación') w.generated++;
      }
      return {};
    };
    return w;
  };
  const pause = async () => {};
  const prompt = 'flow: agua caliente cayendo sobre café molido, cámara lenta';
  const run = (w, extra = {}) => flowClip(prompt, { cache: dir, state, pause, exec: w.exec, ...extra });
  try {
    let w = fake();
    const r = await run(w, { vertical: true });
    assert.ok(fs.existsSync(r.file) && r.usedToday === 10);
    assert.deepStrictEqual([w.generated, w.closed, w.ratio, w.count, w.model, w.agent], [1, 1, '9:16', 'x1', 'Veo 3.1 - Lite', false]);
    assert.strictEqual(readState(state).project, 'https://flow.google.com/project/abc-1');
    w = fake();
    assert.ok((await run(w, { vertical: true })).reused && !w.generated, 'el mismo clip no se paga dos veces');
    w = fake({ cost: 48 });
    await assert.rejects(run(w), /48 créditos/);
    assert.ok(!w.generated && w.closed === 1 && spentToday(readState(state)) === 10, 'si cuesta más, no genera');
    w = fake({ fail: true });
    await assert.rejects(run(w), /Se produjo un error/);
    assert.strictEqual(spentToday(readState(state)), 10, 'lo fallido no se cobra');
    await assert.rejects(run(fake({ never: true })), /no empezó/);
    saveState(state, { spent: 10 });
    await assert.rejects(run(fake({ login: true })), /iniciar sesión/);
    // Se cortó después de pagar: al repetir se baja el mismo clip sin generar otro.
    saveState(state, { pending: { key: sha([prompt.slice(6), false, 1]), before: ['https://flow.google.com/asb/OLD'], at: 1 } });
    w = fake(); w.clips = ['https://flow.google.com/asb/NEW'];
    await run(w);
    assert.ok(!w.generated && !readState(state).pending, 'recupera lo pagado');
    saveState(state, { day: today(), spent: 60 });
    w = fake();
    await assert.rejects(run(w, { pick: 2 }), /Tope diario/);
    assert.ok(!w.url, 'con el tope ni abre Flow');
    assert.strictEqual((await status({ state, pause, exec: fake().exec })).creditos, 1050);
    await assert.rejects(make('corto', path.join(dir, 'x.mp4'), { state }), /Describe/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK flow.js';
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const run = async () => {
    if (cmd === 'test') return selftest();
    if (cmd === 'status') return JSON.stringify(await status());
    if (cmd === 'limit') {
      const n = Number(args[0]);
      if (!(Number.isInteger(n) && n >= 0 && n <= 1000)) throw new Error('Uso: flow.js limit <créditos por día, de 0 a 1000>');
      saveState(STATE, { limit: n });
      return `Corvy puede gastar hasta ${n} créditos de Flow por día.`;
    }
    if (cmd === 'make') {
      const o = args.indexOf('--out');
      const out = o >= 0 ? args.splice(o, 2)[1] : path.join(require('../paths').videosDir(), 'Flow', `clip-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}.mp4`);
      const vertical = args.includes('--vertical');
      const r = await make(args.filter((a) => !a.startsWith('--')).join(' '), path.resolve(out), { vertical, onStep: (m) => console.error(m) });
      return `[ARCHIVO: ${r.file}]\nFlow: ${r.usedToday} de ${r.limit} créditos usados hoy.`;
    }
    return 'Uso: flow.js make "descripción" [--vertical] [--out clip.mp4] | status | limit <n>';
  };
  run().then((m) => console.log(m)).catch((e) => { console.error(e.message); process.exit(1); });
}
