/**
 * Corvy — Tool Gateway & Micro-CLI de acciones atómicas rápidas.
 * Uso CLI: node src/server/actions.js <accion> [jsonParams]
 * Autotest: node src/server/actions.js test
 */
const calendar = require('../agenda/calendar');
const agenda = require('../agenda/agenda');
const tasks = require('../agenda/tasks');
const gui = require('../pc/gui');
const hardware = require('../pc/hardware');
const monitors = require('../pc/monitors');
const toolbox = require('../pc/toolbox');
const learn = require('../ai/learn');
const { findBrowserExe } = require('../browser/browser-bridge');
const { spawn } = require('child_process');
const notify = require('../notifications/notify');
const uiPrefs = require('../ui-prefs');
const mini = require('./mini');
const lolQueue = require('../pc/lol-queue');

const CATALOG = [
  'calendar.list', 'calendar.add', 'agenda.summary',
  'gmail.unread', 'gmail.search', 'gmail.read',
  'learn.save', 'learn.list', 'learn.feedback', 'learn.compact', 'learn.audit', 'learn.repo', 'learn.skill',
  'tasks.add', 'tasks.done',
  'pc.windows', 'pc.focus', 'pc.close', 'pc.move', 'pc.launch', 'pc.media', 'pc.clipboard.get', 'pc.clipboard.set', 'pc.lock', 'pc.screenoff', 'pc.monitor',
  'pc.browser', 'pc.stealth', 'pc.wake',
  'pc.mouse.move', 'pc.mouse.click', 'pc.mouse.scroll', 'pc.key.type', 'pc.key.press', 'pc.screenshot', 'pc.ocr.find', 'pc.ocr.click',
  'gpu.status', 'gpu.default', 'gpu.profile',
  'rgb.status', 'rgb.off', 'rgb.on',
  'phone.ring', 'phone.open_url', 'phone.clipboard',
  'mini.list', 'mini.exec', 'mini.profile', 'mini.screenshot',
  'notify.push',
  'lol.watch.start', 'lol.watch.stop', 'lol.watch.status', 'lol.search', 'lol.ban', 'lol.pick', 'lol.runes',
  'ui.get', 'ui.set'
];

async function runAction(name, params = {}, deps = {}) {
  const { doPowerAction, queuePhoneAction, config = {} } = deps;
  switch (name) {
    case 'calendar.list':
      return calendar.listEvents({ max: params.max || 15, date: params.date || null });
    case 'calendar.add':
      return calendar.createEvent(params);
    case 'agenda.summary': {
      const a = await agenda.getUnifiedAgenda({ days: params.days || 7, config });
      const lines = [];
      if (a.nextUp) lines.push(`Próximo: ${a.nextUp.title} (${a.nextUp.start || ''})`);
      for (const e of (a.google?.events || []).slice(0, 5)) lines.push(`• [Calendar] ${e.title} (${e.start || ''})`);
      for (const t of (a.tasks || []).slice(0, 5)) lines.push(`• [Tarea] ${t.title}${t.whenFormatted ? ` (${t.whenFormatted})` : ''}`);
      return { ok: true, message: lines.length ? lines.join('\n') : 'No tienes compromisos próximos en tu agenda.', data: a };
    }
    case 'tasks.add': {
      const text = String(params.text || '').trim();
      if (!text) return { ok: false, message: 'Falta el texto del pendiente.' };
      const r = tasks.add(text);
      return { ok: true, message: r.message || `Anotado: ${text}`, task: r.task };
    }
    case 'tasks.done': {
      const r = tasks.done(params.id);
      return { ok: !!r.ok, message: r.message || 'Pendiente completado.' };
    }
    case 'pc.windows':
      return gui.listWindows();
    case 'pc.focus':
    case 'pc.close':
    case 'pc.move': {
      const pid = await gui.findWindowPid(params);
      if (!pid) return { ok: false, error: `No encontré una ventana con "${params.title || params.id || ''}". Usa pc.windows para ver las abiertas.` };
      if (name === 'pc.move') return gui.moveWindow(pid, params.monitor || params.mode);
      return name === 'pc.focus' ? gui.focusWindow(pid) : gui.closeWindow(pid, { force: !!params.force });
    }
    case 'pc.launch':
      return gui.launchApp(params.app || params.name || params.target || '');
    case 'pc.ocr.find':
      return gui.ocrScreen({ query: params.query || params.text || '', target: params.target || '' });
    case 'pc.ocr.click':
      return gui.ocrClick({ query: params.query || params.text || '', target: params.target || '', button: params.button || 'left', double: !!params.double });
    case 'pc.media':
      return gui.sendMediaKey(params.key || 'play_pause', params.steps || 1);
    case 'pc.clipboard.get':
      return gui.getClipboard();
    case 'pc.clipboard.set':
      return gui.setClipboard(params.text || '', params.source || 'action');
    case 'pc.lock':
      return { ok: true, message: doPowerAction ? await doPowerAction('lock') : 'Bloqueo solicitado.' };
    case 'pc.screenoff':
      return { ok: true, message: doPowerAction ? await doPowerAction('screenoff') : 'Pantalla apagada.' };
    case 'pc.monitor':
      return monitors.set(params.id, params.on === true);
    case 'pc.mouse.move':
      return gui.mouseMove(params.x, params.y);
    case 'pc.mouse.click':
      return gui.mouseClick(params.x, params.y, params.button, params.double);
    case 'pc.mouse.scroll':
      return gui.mouseScroll(params.delta);
    case 'pc.key.type':
      return gui.keyType(params.text, params.raw);
    case 'pc.key.press':
      return gui.keyPress(params.keys || params.key);
    case 'pc.screenshot':
      return gui.screenshot(params.path);
    case 'pc.browser': {
      const exe = findBrowserExe();
      if (!exe) return { ok: false, message: 'No encontré Brave ni Chrome instalado.' };
      const url = String(params.url || '').trim();
      const child = spawn(exe, url ? [url] : [], { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true, message: `Navegador abierto${url ? ` en ${url}` : ''}.` };
    }
    case 'gmail.unread':
    case 'gmail.search': {
      const q = name === 'gmail.unread' ? 'label:INBOX category:primary is:unread' : (params.q || params.query || 'label:INBOX');
      const g = await toolbox.getGmailSummary(params.max || 6, q, { humanOnly: name === 'gmail.unread' });
      if (g.error) return { ok: false, message: `Error consultando Gmail: ${g.error}` };
      if (!g.items.length) return { ok: true, message: 'No hay correos que coincidan.', data: g };
      const lines = g.items.map((it) => `• [${it.id}] ${it.subject} — ${it.from}\n  ${it.snippet}`);
      return { ok: true, message: lines.join('\n'), data: g };
    }
    case 'gmail.read': {
      if (!params.id) return { ok: false, message: 'Falta id del correo.' };
      try {
        const msg = await toolbox.readGmailMessage(params.id);
        return { ok: true, message: `De: ${msg.from}\nAsunto: ${msg.subject}\nFecha: ${msg.date}\n\n${msg.body}`, data: msg };
      } catch (e) {
        return { ok: false, message: e.message };
      }
    }
    case 'ui.get':
      return { ok: true, ui: uiPrefs.load(), tabs: uiPrefs.TABS };
    case 'ui.set':
      return { ok: true, ui: uiPrefs.set(params), message: 'Interfaz actualizada: el panel la aplica al instante.' };
    case 'learn.save':
      return learn.saveRule(params);
    case 'learn.feedback':
      return learn.saveFeedback(params);
    case 'learn.compact':
      return learn.compactRules(params.category || 'all');
    case 'learn.audit':
      return learn.auditProject({ projectPath: params.path || params.projectPath, component: params.component || 'all', diffOnly: !!params.diff });
    case 'learn.repo':
      return learn.learnRepo({ projectPath: params.path || params.projectPath, save: params.save !== false });
    case 'learn.skill':
      return learn.saveSkill(params);
    case 'learn.list': {
      const txt = params.component ? learn.rulesForComponent(params.component).map((r) => `- [${r.tags.join(',')}] ${r.text}`).join('\n') : learn.listRules(params.category || 'all');
      return { ok: true, message: txt || 'Aún no hay reglas aprendidas guardadas.' };
    }
    case 'pc.stealth':
      return { ok: true, message: doPowerAction ? await doPowerAction('away') : 'Modo ausente solicitado.' };
    case 'pc.wake':
      return { ok: true, message: doPowerAction ? await doPowerAction('back') : 'Modo normal solicitado.' };
    case 'gpu.status': {
      const g = await hardware.gpuStatus();
      if (!g.ok) return { ok: false, message: g.error || 'No pude leer el estado de la GPU.', data: g };
      const mode = g.isDefault ? 'Default (fábrica / Zero RPM)' : 'Perfil personalizado (undervolt / curva activa)';
      return { ok: true, message: `${g.name}: ${mode} · ventilador ${g.fan?.curSpeed ?? 0} RPM · Zero RPM ${g.zeroRpm?.current ? 'ON' : 'OFF'}.`, data: g };
    }
    case 'gpu.default':
      return hardware.gpuSetDefault();
    case 'gpu.profile':
      return hardware.gpuApplyXml(params.file || params.name || hardware.DEFAULT_XML);
    case 'rgb.status': {
      const r = await hardware.rgbStatus();
      const devs = (r.devices || []).map((d) => d.model || d).join(', ');
      return { ok: !!r.ok, message: r.ok ? `iCUE RGB: ${r.off ? 'apagadas' : 'encendidas'}${devs ? ` (${devs})` : ''}.` : (r.error || 'No pude conectar con iCUE.'), data: r };
    }
    case 'rgb.off':
      return hardware.rgbOff();
    case 'rgb.on':
      return hardware.rgbOn();
    case 'phone.ring':
      return queuePhoneAction ? queuePhoneAction('ring', {}) : { ok: false, message: 'Canal móvil no disponible.' };
    case 'phone.open_url':
      return queuePhoneAction ? queuePhoneAction('open_url', { url: params.url }) : { ok: false, message: 'Canal móvil no disponible.' };
    case 'phone.clipboard':
      return queuePhoneAction ? queuePhoneAction('clipboard', { text: params.text }) : { ok: false, message: 'Canal móvil no disponible.' };
    case 'mini.list': {
      const nodes = mini.list();
      if (!nodes.length) return { ok: true, message: 'No hay nodos Mini-Corvy conectados ahora mismo.', nodes };
      const lines = nodes.map((n) => `• ${n.name} (${n.online ? 'en línea' : 'desconectado'}) — perfil: ${n.profile}${n.tailscaleIp ? ` · ${n.tailscaleIp}` : ''}`);
      return { ok: true, message: lines.join('\n'), nodes };
    }
    case 'mini.exec': {
      try {
        const nodeId = params.nodeId || params.id;
        const type = params.type || 'shell';
        const payload = params.payload || (params.command ? { command: params.command } : { ...params });
        const cmd = mini.enqueue(nodeId, { type, payload });
        const shouldWait = params.wait !== false && type !== 'stop';
        if (shouldWait) {
          const result = await mini.waitForResult(nodeId, cmd.id, params.timeoutMs || 15000);
          if (result) {
            return {
              ok: result.ok !== false,
              message: result.message || (result.ok ? 'Ejecutado.' : result.stderr || 'Error'),
              stdout: result.stdout || '',
              stderr: result.stderr || '',
              data: result.data,
              command: cmd,
              result,
            };
          }
        }
        return { ok: true, message: `Comando encolado para ${nodeId}.`, command: cmd };
      } catch (e) {
        return { ok: false, message: e.message };
      }
    }
    case 'mini.screenshot': {
      try {
        const nodeId = params.nodeId || params.id;
        const cmd = mini.enqueue(nodeId, { type: 'screenshot', payload: {} });
        const result = await mini.waitForResult(nodeId, cmd.id, params.timeoutMs || 15000);
        if (!result) return { ok: false, message: `Timeout esperando captura de ${nodeId}.`, command: cmd };
        return {
          ok: result.ok !== false,
          message: result.message || 'Captura recibida.',
          path: result.data?.path || result.stdout || '',
          command: cmd,
          result,
        };
      } catch (e) {
        return { ok: false, message: e.message };
      }
    }
    case 'mini.profile': {
      try {
        const cmd = mini.enqueue(params.nodeId || params.id, { type: 'run_profile', payload: { profile: params.profile, url: params.url } });
        return { ok: true, message: `Perfil "${params.profile}" enviado a ${params.nodeId || params.id}.`, command: cmd };
      } catch (e) {
        return { ok: false, message: e.message };
      }
    }
    case 'notify.push': {
      const item = notify.add(params.kind || 'system', params.title || 'Corvy', params.body || '');
      return { ok: true, message: 'Aviso enviado.', item };
    }
    case 'lol.watch.start':
      return lolQueue.start({ ban: params.ban, pick: params.pick });
    case 'lol.watch.stop':
      return lolQueue.stop();
    case 'lol.watch.status':
      return { ok: true, ...lolQueue.getStatus() };
    case 'lol.search':
      return lolQueue.findMatch({ mode: params.mode, ban: params.ban, pick: params.pick });
    case 'lol.ban':
      return lolQueue.setBan(params.champion || params.name || '');
    case 'lol.pick':
      return lolQueue.setPick(params.champion || params.name || '');
    case 'lol.runes':
      return lolQueue.setRunes(params.choice || params.rune || params.name || params.index || '');
    default:
      return { ok: false, message: `Acción desconocida: ${name}` };
  }
}

/**
 * Clasificador instantáneo (0 tokens) para órdenes directas que no maneja web-intents.js.
 */
function matchQuickAction(rawText) {
  const t = String(rawText || '').trim();
  if (!t || t.length > 140) return null;
  const low = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  if (/\b(haz\s+sonar|busca(r)?|suena)\b.*\b(telefono|celular|celu|movil)\b/.test(low)) {
    return { action: 'phone.ring', params: {} };
  }
  if (/\b(vigila(me)?|cuida(me)?|acepta(me)?)\b.*\b(cola|partida)\b.*\b(lol|league)\b|\b(vigila(me)?|cuida(me)?)\b.*\b(lol|league)\b/.test(low)) {
    return { action: 'lol.watch.start', params: {} };
  }
  const searchMatch = low.match(/\b(?:busca(?:me|r)?|pon(?:me)?)\s+(?:una\s+)?(?:partida|partido|cola)(?:\s+(?:de\s+)?(aram\s*caos|aram\s*normal|aram|caos|mayhem|ranked|solo\s*duo|solo|flex|normal|draft|rapida|swiftplay))?/);
  if (searchMatch) {
    return { action: 'lol.search', params: { mode: searchMatch[1] ? searchMatch[1].replace(/\s+/g, '') : '' } };
  }
  if (/\b(deja\s+de\s+vigilar|para|deten|apaga)\b.*\b(cola|lol|league)\b/.test(low)) {
    return { action: 'lol.watch.stop', params: {} };
  }
  if (/\b(estado|como\s+va)\b.*\b(cola|lol|league)\b/.test(low)) {
    return { action: 'lol.watch.status', params: {} };
  }
  const banMatch = t.match(/^(?:ban(?:ea|ear)?|banea\s+a)\s+([a-zA-ZÀ-ÿ'\s]{2,24})$/i);
  if (banMatch) return { action: 'lol.ban', params: { champion: banMatch[1].trim() } };
  const pickMatch = t.match(/^(?:pick(?:ea|ear)?|elige|selecciona|cambia\s+a|swap)\s+([a-zA-ZÀ-ÿ'\s]{2,24})$/i);
  if (pickMatch) return { action: 'lol.pick', params: { champion: pickMatch[1].trim() } };
  const runesMatch = t.match(/^(?:runas?|elige\s+runas?|pon\s+runas?)\s+([a-zA-Z0-9À-ÿ'\s]{1,30})$/i);
  if (runesMatch) return { action: 'lol.runes', params: { choice: runesMatch[1].trim() } };
  if (/^(pausa|pause|reanuda|reproduce|play|pon\s+pausa)(\s+(la\s+)?(musica|reproduccion|cancion))?[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'play_pause' } };
  }
  if (/^(siguiente|proxima|pasa\s+la)\s*(cancion|pista|tema)?[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'next' } };
  }
  if (/^(anterior|vuelve\s+a\s+la\s+anterior)\s*(cancion|pista|tema)?[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'prev' } };
  }
  if (/^(sube|aumenta)\s+(el\s+)?volumen[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'volume_up' } };
  }
  if (/^(baja|disminuye)\s+(el\s+)?volumen[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'volume_down' } };
  }
  if (/^(silencia|mutea|mute)\s*(el\s+)?(pc|audio|sonido|volumen)?[.!]?$/.test(low)) {
    return { action: 'pc.media', params: { key: 'volume_mute' } };
  }
  const focusM = t.match(/^(?:enfoca|trae al frente|abre ventana|cambia a)\s+(.{2,40})$/i);
  if (focusM) return { action: 'pc.focus', params: { title: focusM[1].trim() } };

  const closeM = t.match(/^(?:cierra la ventana|cierra app|mata)\s+(.{2,40})$/i);
  if (closeM) return { action: 'pc.close', params: { title: closeM[1].trim() } };

  if (/^(abre|abrir|lanza|inicia)\s+(el\s+)?(navegador|brave|chrome)[.!]?$/i.test(low)) {
    return { action: 'pc.browser', params: {} };
  }
  if (/^(que tengo hoy|mi agenda|que hay hoy|proximos eventos|agenda de hoy)[?.\s]*$/i.test(low)) {
    return { action: 'agenda.summary', params: { days: 7 } };
  }
  if (/\b(gpu|grafica|tarjeta)\b.*\b(default|fabrica|stock|normal|restablece|resetea)\b|\b(restablece|resetea)\b.*\b(gpu|grafica)\b/.test(low)) {
    return { action: 'gpu.default', params: {} };
  }
  if (/\b(aplica|pon|carga|restaura)\b.*\b(perfil|xml)\b.*\b(gpu|grafica)\b|\b(gpu|grafica)\b.*\b(xml|undervolt|perfil)\b/.test(low)) {
    const opt = /\boptimizad/.test(low) ? 'gpu_settings_optimizado.xml' : 'gpu_settings.xml';
    return { action: 'gpu.profile', params: { file: opt } };
  }
  if (/\b(apaga(r)?|quita(r)?)\b.*\b(luces|rgb|teclado|icue)\b/.test(low)) {
    return { action: 'rgb.off', params: {} };
  }
  if (/\b(prende(r)?|enciende(r)?|restaura(r)?|activa(r)?)\b.*\b(luces|rgb|icue)\b/.test(low)) {
    return { action: 'rgb.on', params: {} };
  }
  if (/\b(simula(r)? apagado|modo apagado|modo sigilo|modo reposo|apagado simulado)\b/.test(low)) {
    return { action: 'pc.stealth', params: {} };
  }
  if (/\b(sal(ir)? (del )?modo (apagado|sigilo|reposo)|despierta el pc)\b/.test(low)) {
    return { action: 'pc.wake', params: {} };
  }
  return null;
}

/**
 * Clasificador ligero 1-turno JSON para pedidos ambiguos cortos (solo si regex no calzó).
 * Devuelve { action, params } o null si requiere conversación/código normal.
 */
async function classifyActionWithAI(text, liveContext, runJsonClassifier) {
  if (!runJsonClassifier || !text || text.length > 180) return null;
  const prompt = [
    `Clasifica si este pedido del usuario corresponde a UNA acción atómica exacta de este catálogo:`,
    CATALOG.join(', '),
    `Contexto actual:\n${liveContext || '(sin contexto)'}`,
    `Pedido: "${text}"`,
    `Si calza claramente con una acción, responde SOLO JSON válido: {"action":"nombre","params":{...}}.`,
    `Si es una pregunta, charla, tarea de código o requiere redactar algo largo, responde SOLO: {"action":null}.`
  ].join('\n');
  try {
    const raw = await runJsonClassifier(prompt);
    const m = String(raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]);
    if (parsed && parsed.action && CATALOG.includes(parsed.action)) {
      return { action: parsed.action, params: parsed.params || {} };
    }
  } catch {}
  return null;
}

module.exports = { CATALOG, runAction, matchQuickAction, classifyActionWithAI };

/*
 * Parámetros por consola: clave="valor" clave2="valor". PowerShell 5.1 le quita las comillas al JSON ({"q":"x"} llega
 * como {q:x}), así que el JSON solo sirve con \" escapadas; con una sola clave se entiende igual.
 */
const LIST_KEYS = new Set(['rules']);
const NUMBER_KEYS = /^(n|monitor|days|limit|max|count|minutes|seconds|hours|level|volume|value|width|height|x|y|port|percent|brightness|delta|index|timeoutMs|nodeId)$/i; // lo demás queda como texto: title="2048"
function parseCliParams(args) {
  if (!args.length) return {};
  const value = (v, k) => (v === 'true' ? true : v === 'false' ? false : NUMBER_KEYS.test(k) && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
  const text = args.join(' ').trim();
  if (text.startsWith('{')) {
    try { return JSON.parse(text); } catch { /* comillas perdidas */ }
    const one = text.match(/^\{\s*(\w+)\s*:\s*([^{}[\]]*)\}$/);
    if (one && !/,\s*\w+\s*:/.test(one[2])) return { [one[1]]: value(one[2].trim(), one[1]) };
    throw new Error('PowerShell le quitó las comillas al JSON. Escríbelo así: actions.js <acción> clave="valor" otra="valor"');
  }
  const out = {};
  for (const a of args) {
    const m = a.match(/^(\w+)=([\s\S]*)$/);
    if (!m) throw new Error(`No entiendo "${a.slice(0, 60)}". Escríbelo así: actions.js <acción> clave="valor" otra="valor"`);
    if (m[1] in out || LIST_KEYS.has(m[1])) out[m[1]] = [].concat(out[m[1]] ?? [], value(m[2], m[1]));
    else out[m[1]] = value(m[2], m[1]);
  }
  return out;
}

if (require.main === module) {
  const rawArgs = process.argv.slice(2);
  const asJson = rawArgs.includes('--json');
  const posArgs = rawArgs.filter((x) => x !== '--json');
  const arg = posArgs[0];
  if (!arg || arg === 'test') {
    const assert = require('assert');
    assert.deepStrictEqual(matchQuickAction('haz sonar mi celular'), { action: 'phone.ring', params: {} });
    assert.deepStrictEqual(matchQuickAction('pausa la música'), { action: 'pc.media', params: { key: 'play_pause' } });
    assert.deepStrictEqual(matchQuickAction('enfoca Discord'), { action: 'pc.focus', params: { title: 'Discord' } });
    assert.deepStrictEqual(matchQuickAction('qué tengo hoy en mi agenda?'), null);
    assert.deepStrictEqual(matchQuickAction('qué tengo hoy'), { action: 'agenda.summary', params: { days: 7 } });
    assert.strictEqual(matchQuickAction('explícame cómo funciona OSPF en redes'), null);
    assert.deepStrictEqual(matchQuickAction('pon la gpu en default'), { action: 'gpu.default', params: {} });
    assert.deepStrictEqual(matchQuickAction('apaga las luces de icue'), { action: 'rgb.off', params: {} });
    assert.deepStrictEqual(matchQuickAction('prende las luces rgb'), { action: 'rgb.on', params: {} });
    assert.deepStrictEqual(matchQuickAction('activa modo apagado simulado'), { action: 'pc.stealth', params: {} });
    assert.deepStrictEqual(parseCliParams(['q=from:ana, tema: x', 'n=2']), { q: 'from:ana, tema: x', n: 2 });
    assert.deepStrictEqual(parseCliParams(['title=2048', 'monitor=2']), { title: '2048', monitor: 2 });
    assert.deepStrictEqual(parseCliParams(['rules=Regla 1']), { rules: ['Regla 1'] });
    assert.deepStrictEqual(parseCliParams(['id=198000000000000001']), { id: '198000000000000001' }, 'un id largo no se redondea');
    assert.deepStrictEqual(parseCliParams(['{"a":{"b":1}}']), { a: { b: 1 } });
    assert.deepStrictEqual(parseCliParams(['{q:from:ana}']), { q: 'from:ana' });
    assert.throws(() => parseCliParams(['{to:ana,body:hola, nota: x}']), /comillas/, 'si es ambiguo no se adivina');
    console.log('OK actions.js');
    process.exit(0);
  }
  const params = parseCliParams(posArgs.slice(1));
  const DAEMON_MAP = { 'rgb.off': 'rgb_off', 'rgb.on': 'rgb_on', 'pc.stealth': 'stealth_on', 'pc.wake': 'stealth_off' };
  const LOL_ACTIONS = new Set(['lol.watch.start', 'lol.watch.stop', 'lol.watch.status', 'lol.search', 'lol.ban', 'lol.pick', 'lol.runes']);

  async function runLolViaServerOrDaemon(action, actionParams) {
    try {
      const r = await fetch('http://127.0.0.1:4322/api/actions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, params: actionParams }),
        signal: AbortSignal.timeout(5000)
      });
      return await r.json();
    } catch {}

    const daemonBase = `http://127.0.0.1:${lolQueue.DAEMON_PORT}`;
    const postDaemon = async () => {
      const r = await fetch(`${daemonBase}/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, params: actionParams }),
        signal: AbortSignal.timeout(5000)
      });
      return await r.json();
    };

    try {
      return await postDaemon();
    } catch {}

    if (action === 'lol.watch.status') {
      return { ok: true, watching: false, phase: 'idle', message: 'El vigilante no está activo.' };
    }
    if (action === 'lol.watch.stop') {
      return { ok: true, watching: false, message: 'El vigilante no estaba activo.' };
    }
    if (action !== 'lol.search' && action !== 'lol.watch.start') {
      return { ok: false, error: 'El servidor de Corvy y el vigilante de LoL no están activos. Inicia con lol.watch.start o lol.search.' };
    }

    const path = require('path');
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'pc', 'lol-queue.js'), '--daemon'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();

    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      try {
        const ping = await fetch(`${daemonBase}/status`, { signal: AbortSignal.timeout(300) });
        if (ping.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    return postDaemon();
  }

  const exec = DAEMON_MAP[arg]
    ? fetch('http://127.0.0.1:4322/api/hardware', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: DAEMON_MAP[arg], ...params })
      }).then((res) => res.json())
    : LOL_ACTIONS.has(arg)
      ? runLolViaServerOrDaemon(arg, params)
      : runAction(arg, params);
  exec.then((r) => {
    if (asJson) console.log(JSON.stringify({ ok: r.ok !== false, data: r, error: r.ok === false ? (r.error || r.message || 'error') : null }));
    else console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok === false ? 1 : 0);
  }).catch((e) => {
    if (asJson) console.log(JSON.stringify({ ok: false, data: null, error: e.message }));
    else console.error(e.message);
    process.exit(1);
  });
}
