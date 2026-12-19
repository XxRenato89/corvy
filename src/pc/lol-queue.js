/**
 * Corvy — Vigilante de cola de League of Legends (LCU API local).
 * Detecta partida encontrada, la acepta automáticamente, avisa al celular
 * y permite hacer ban/pick respondiendo desde el chat de Corvy.
 * Autotest: node src/pc/lol-queue.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');

const DEFAULT_LOCKFILES = [
  'C:\\Riot Games\\League of Legends\\lockfile',
  'D:\\Riot Games\\League of Legends\\lockfile'
];
const DAEMON_PORT = Number(process.env.LOL_WATCHER_PORT || 4324);

let timer = null;
let state = {
  watching: false,
  phase: 'idle', // idle | queue | accepted | champ_select | in_game
  mode: null,    // 'aram' | 'draft' | null
  ban: null,     // { name, id }
  pick: null,    // { name, id }
  banDone: false,
  pickDone: false,
  askedBan: false,
  askedPick: false,
  askedAram: false,
  runesAppliedFor: null,
  recommendedRunes: [], // solo páginas recomendadas por Riot
  assignedPosition: '',
  lastError: null,
  champions: null,     // Map<normalizedName, { id, name }>
  championsById: null, // Map<id, { id, name }>
  pickableCount: null,
  lastBenchKey: ''
};

let onNotify = null;
function setNotifier(fn) {
  onNotify = typeof fn === 'function' ? fn : null;
}

function emitNotify(title, body, meta = {}) {
  if (onNotify) {
    try { onNotify(title, body, meta); } catch {}
  }
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseLockfile(raw) {
  const parts = String(raw || '').trim().split(':');
  if (parts.length < 5) return null;
  const port = Number(parts[2]);
  const password = parts[3];
  const protocol = parts[4] || 'https';
  if (!port || !password) return null;
  return { port, password, protocol };
}

function findLockfile() {
  for (const p of DEFAULT_LOCKFILES) {
    try {
      if (fs.existsSync(p)) {
        const parsed = parseLockfile(fs.readFileSync(p, 'utf8'));
        if (parsed) return parsed;
      }
    } catch {}
  }
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-Command',
      "(Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -First 1).CommandLine"
    ], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const portMatch = out.match(/--app-port=(\d+)/);
    const tokenMatch = out.match(/--remoting-auth-token=([^\s"]+)/);
    if (portMatch && tokenMatch) {
      return { port: Number(portMatch[1]), password: tokenMatch[1], protocol: 'https' };
    }
  } catch {}
  return null;
}

function lcuRequest(conn, method, endpoint, body = null) {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from(`riot:${conn.password}`).toString('base64');
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: '127.0.0.1',
      port: conn.port,
      path: endpoint,
      method,
      rejectUnauthorized: false,
      timeout: 2500,
      headers: {
        Authorization: `Basic ${auth}`,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (!data) return resolve(null);
          try { resolve(JSON.parse(data)); } catch { resolve(data); }
        } else {
          reject(new Error(`LCU ${res.statusCode}: ${data.slice(0, 120)}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('LCU timeout')); });
    if (payload) req.write(payload);
    req.end();
  });
}

async function ensureChampions(conn) {
  if (state.champions && state.champions.size > 0 && state.championsById) return state.champions;
  const list = await lcuRequest(conn, 'GET', '/lol-game-data/assets/v1/champion-summary.json');
  const map = new Map();
  const byId = new Map();
  if (Array.isArray(list)) {
    for (const c of list) {
      if (c && c.id > 0 && c.name) {
        const entry = { id: c.id, name: c.name };
        map.set(normName(c.name), entry);
        byId.set(c.id, entry);
      }
    }
  }
  state.champions = map;
  state.championsById = byId;
  return map;
}

function champNameById(id) {
  if (!id || !state.championsById) return null;
  return state.championsById.get(Number(id))?.name || null;
}

function resolveChampion(name, map = state.champions) {
  if (!name) return null;
  const key = normName(name);
  if (!key) return null;
  if (map && map.has(key)) return map.get(key);
  if (map) {
    for (const [k, v] of map.entries()) {
      if (k.startsWith(key) || k.includes(key)) return v;
    }
  }
  return null;
}

function normalizeRecommendedPage(p, idx) {
  const perks = Array.isArray(p.selectedPerkIds)
    ? p.selectedPerkIds
    : (Array.isArray(p.perks) ? p.perks.map((x) => (typeof x === 'number' ? x : x?.id)).filter(Boolean) : []);
  const keystoneName = p.keystone?.name || p.recommendationId || p.name || `Opción ${idx + 1}`;
  return {
    index: idx + 1,
    name: String(p.name || keystoneName),
    keystoneName: String(keystoneName),
    primaryStyleId: p.primaryPerkStyleId || p.primaryStyleId || 0,
    subStyleId: p.subStyleId || p.secondaryPerkStyleId || 0,
    selectedPerkIds: perks
  };
}

async function getRecommendedRunes(conn, championId, position = '', mapId = 11) {
  if (!championId) return [];
  const candidates = [];
  if (position) candidates.push(String(position).toUpperCase());
  if (!candidates.includes('NONE')) candidates.push('NONE');
  if (mapId === 11 && !candidates.includes('MIDDLE')) {
    const posList = await lcuRequest(conn, 'GET', `/lol-perks/v1/recommended-pages-position/champion/${championId}`).catch(() => null);
    if (Array.isArray(posList)) {
      for (const p of posList) {
        const up = String(p || '').toUpperCase();
        if (up && !candidates.includes(up)) candidates.push(up);
      }
    }
  }

  for (const pos of candidates) {
    const list = await lcuRequest(
      conn,
      'GET',
      `/lol-perks/v1/recommended-pages/champion/${championId}/position/${encodeURIComponent(pos)}/map/${mapId}`
    ).catch(() => null);
    if (Array.isArray(list) && list.length > 0) {
      return list
        .map((p, i) => normalizeRecommendedPage(p, i))
        .filter((p) => p.primaryStyleId && p.subStyleId && p.selectedPerkIds.length > 0);
    }
  }
  return [];
}

async function applyRecommendedRunePage(conn, page, championName) {
  if (!page || !page.primaryStyleId || !page.selectedPerkIds?.length) return false;
  const pageName = `Corvy: ${championName} (${page.keystoneName})`.slice(0, 35);
  const payload = {
    name: pageName,
    primaryStyleId: page.primaryStyleId,
    subStyleId: page.subStyleId,
    selectedPerkIds: page.selectedPerkIds,
    current: true
  };
  const pages = await lcuRequest(conn, 'GET', '/lol-perks/v1/pages').catch(() => []);
  const corvyPage = Array.isArray(pages) ? pages.find((p) => p.isEditable && String(p.name || '').startsWith('Corvy:')) : null;
  const target = corvyPage || (Array.isArray(pages) ? pages.find((p) => p.isEditable && p.isDeletable) : null);

  if (target) {
    await lcuRequest(conn, 'PUT', `/lol-perks/v1/pages/${target.id}`, payload);
    await lcuRequest(conn, 'PUT', '/lol-perks/v1/currentpage', target.id).catch(() => {});
    return true;
  }
  const created = await lcuRequest(conn, 'POST', '/lol-perks/v1/pages', payload).catch(() => null);
  if (created?.id) {
    await lcuRequest(conn, 'PUT', '/lol-perks/v1/currentpage', created.id).catch(() => {});
    return true;
  }
  return false;
}

function formatRunesText(runes) {
  if (!runes || !runes.length) return 'No hay runas recomendadas disponibles.';
  return runes.map((r) => `${r.index}) ${r.keystoneName}`).join(' · ');
}

async function syncRecommendedRunes(conn, championId, championName, position, mapId) {
  const runes = await getRecommendedRunes(conn, championId, position, mapId);
  state.recommendedRunes = runes;
  if (!runes.length) return { runes, applied: null };
  const appliedOk = await applyRecommendedRunePage(conn, runes[0], championName).catch(() => false);
  state.runesAppliedFor = championId;
  return { runes, applied: appliedOk ? runes[0] : null };
}

async function handleAramChampSelect(conn, session, me) {
  state.mode = 'aram';
  const myChampId = me?.championId || 0;
  const myChamp = champNameById(myChampId) || (myChampId ? `#${myChampId}` : 'Ninguno');
  const benchIds = Array.isArray(session.benchChampions) ? session.benchChampions.map((b) => b.championId).filter(Boolean) : [];
  const benchNames = benchIds.map((id) => champNameById(id) || `#${id}`);
  const teamNames = (Array.isArray(session.myTeam) ? session.myTeam : [])
    .map((p) => champNameById(p.championId))
    .filter(Boolean);

  if (state.pickableCount === null) {
    const pickable = await lcuRequest(conn, 'GET', '/lol-champ-select/v1/pickable-champion-ids').catch(() => null);
    state.pickableCount = Array.isArray(pickable) ? pickable.length : (state.championsById?.size || 0);
  }

  let runeLine = '';
  if (myChampId && state.runesAppliedFor !== myChampId) {
    const { runes, applied } = await syncRecommendedRunes(conn, myChampId, myChamp, 'NONE', 12);
    if (runes.length) {
      runeLine = `\nRunas recomendadas: ${formatRunesText(runes)}${applied ? ` (aplicada #1: ${applied.keystoneName})` : ''}`;
    }
  } else if (state.recommendedRunes.length) {
    runeLine = `\nRunas recomendadas: ${formatRunesText(state.recommendedRunes)}`;
  }

  const benchKey = `${myChampId}|${benchIds.join(',')}`;
  if (!state.askedAram || state.lastBenchKey !== benchKey) {
    const isFirst = !state.askedAram;
    state.askedAram = true;
    state.lastBenchKey = benchKey;
    const totalAvailable = benchNames.length + (myChampId ? 1 : 0);
    emitNotify(
      isFirst ? 'LoL ARAM: Selección de campeones' : 'LoL ARAM: Banca actualizada',
      `Tu campeón: ${myChamp}\nDisponibles en banca (${benchNames.length}): ${benchNames.length ? benchNames.join(', ') : 'ninguno'}\nEquipo: ${teamNames.join(', ') || '-'} · Disponibles: ${totalAvailable} · Total en pool: ${state.pickableCount}${runeLine}\nResponde "pick <campeón>" para cambiar o "runas <1..3>".`,
      {
        phase: 'champ_select',
        mode: 'aram',
        vibrate: true,
        myChampion: myChamp,
        available: benchNames,
        totalAvailable,
        totalPool: state.pickableCount,
        recommendedRunes: state.recommendedRunes.map((r) => ({ index: r.index, name: r.keystoneName }))
      }
    );
  }
}

async function handleDraftChampSelect(conn, session, me, pos) {
  state.mode = 'draft';
  const myCell = session.localPlayerCellId;
  const posLabel = pos ? ` (${pos.toUpperCase()})` : '';
  const rounds = Array.isArray(session.actions) ? session.actions : [];

  let myBan = null;
  let myPick = null;
  for (const round of rounds) {
    if (!Array.isArray(round)) continue;
    for (const act of round) {
      if (!act || act.actorCellId !== myCell) continue;
      if (act.type === 'ban' && !myBan) myBan = act;
      if (act.type === 'pick' && !myPick) myPick = act;
    }
  }

  // Paso 1: Primero BAN
  if (myBan && !myBan.completed && !state.banDone) {
    if (!state.askedBan && !state.ban) {
      state.askedBan = true;
      emitNotify(
        `LoL: Paso 1 — BAN${posLabel}`,
        `Partida en selección. Primero elige tu BAN: responde "ban <campeón>".`,
        { phase: 'champ_select', step: 'ban', mode: 'draft', position: pos, vibrate: true }
      );
    }
    if (state.ban && myBan.isInProgress) {
      await lcuRequest(conn, 'PATCH', `/lol-champ-select/v1/session/actions/${myBan.id}`, {
        championId: state.ban.id,
        completed: true
      });
      state.banDone = true;
      emitNotify('LoL: Ban fijado', `Se baneó a ${state.ban.name}.`, { phase: 'champ_select', step: 'ban_done', mode: 'draft' });
    }
    return;
  }

  // Paso 2: Luego PICK + Runas (solo recomendadas)
  const banFinished = !myBan || myBan.completed || state.banDone;
  if (banFinished && myPick && !myPick.completed && !state.pickDone) {
    if (!state.askedPick && !state.pick) {
      state.askedPick = true;
      const banNote = state.ban ? `Ban listo (${state.ban.name}). ` : '';
      emitNotify(
        `LoL: Paso 2 — PICK${posLabel}`,
        `${banNote}Ahora elige tu PICK: responde "pick <campeón>".`,
        { phase: 'champ_select', step: 'pick', mode: 'draft', position: pos, vibrate: true }
      );
    }
    if (state.pick && myPick.isInProgress) {
      await lcuRequest(conn, 'PATCH', `/lol-champ-select/v1/session/actions/${myPick.id}`, {
        championId: state.pick.id,
        completed: true
      });
      state.pickDone = true;
      const { runes, applied } = await syncRecommendedRunes(conn, state.pick.id, state.pick.name, pos, 11);
      const runeMsg = runes.length
        ? `\nRunas recomendadas: ${formatRunesText(runes)}${applied ? ` (aplicada #1: ${applied.keystoneName})` : ''}\nResponde "runas <1..3>" si quieres cambiar.`
        : '';
      emitNotify(
        `LoL: Pick fijado (${state.pick.name})`,
        `Se eligió a ${state.pick.name}.${runeMsg}`,
        {
          phase: 'champ_select',
          step: 'runes',
          mode: 'draft',
          position: pos,
          champion: state.pick.name,
          recommendedRunes: runes.map((r) => ({ index: r.index, name: r.keystoneName })),
          vibrate: true
        }
      );
    }
  } else if (myPick?.completed && me?.championId && state.runesAppliedFor !== me.championId) {
    // Si el jugador pickeó manualmente en el cliente, también aplicamos runas recomendadas
    const cName = champNameById(me.championId) || state.pick?.name || `#${me.championId}`;
    const { runes, applied } = await syncRecommendedRunes(conn, me.championId, cName, pos, 11);
    if (runes.length) {
      emitNotify(
        `LoL: Runas recomendadas (${cName})`,
        `Aplicada #1: ${applied?.keystoneName || runes[0].keystoneName}\nOpciones: ${formatRunesText(runes)}\nResponde "runas <1..3>" para cambiar.`,
        {
          phase: 'champ_select',
          step: 'runes',
          mode: 'draft',
          position: pos,
          champion: cName,
          recommendedRunes: runes.map((r) => ({ index: r.index, name: r.keystoneName })),
          vibrate: true
        }
      );
    }
  }
}

async function tryChampSelectActions(conn, session) {
  const myCell = session.localPlayerCellId;
  const me = Array.isArray(session.myTeam) ? session.myTeam.find((p) => p.cellId === myCell) : null;
  const pos = me?.assignedPosition || '';
  if (pos && !state.assignedPosition) state.assignedPosition = pos;

  if (session.benchEnabled) {
    await handleAramChampSelect(conn, session, me);
  } else {
    await handleDraftChampSelect(conn, session, me, pos);
  }
}

function resetChampSelectState() {
  state.mode = null;
  state.askedBan = false;
  state.askedPick = false;
  state.askedAram = false;
  state.banDone = false;
  state.pickDone = false;
  state.runesAppliedFor = null;
  state.recommendedRunes = [];
  state.assignedPosition = '';
  state.pickableCount = null;
  state.lastBenchKey = '';
}

async function pollOnce() {
  if (!state.watching) return;
  const conn = findLockfile();
  if (!conn) {
    state.lastError = 'Cliente de LoL no detectado';
    return;
  }
  state.lastError = null;

  try {
    // 1. Revisar si ya estamos en selección de campeones
    const session = await lcuRequest(conn, 'GET', '/lol-champ-select/v1/session').catch(() => null);
    if (session && typeof session.localPlayerCellId === 'number') {
      state.phase = 'champ_select';
      await ensureChampions(conn).catch(() => {});
      await tryChampSelectActions(conn, session);
      return;
    }

    // 2. Si salimos de champ_select hacia partida o lobby, resetear flags de selección
    if (state.phase === 'champ_select') {
      resetChampSelectState();
    }

    // 3. Revisar ready-check
    const rc = await lcuRequest(conn, 'GET', '/lol-matchmaking/v1/ready-check').catch(() => null);
    if (rc && rc.state === 'InProgress' && rc.playerResponse === 'None') {
      await lcuRequest(conn, 'POST', '/lol-matchmaking/v1/ready-check/accept');
      state.phase = 'accepted';
      emitNotify('LoL: Partida encontrada', 'Partida aceptada automáticamente. Entrando a selección...', { phase: 'accepted', vibrate: true });
      return;
    }

    state.phase = 'queue';
  } catch (err) {
    state.lastError = err.message;
  }
}

async function start(opts = {}) {
  const conn = findLockfile();
  if (!conn) {
    return { ok: false, error: 'No encontré el cliente de League of Legends abierto.' };
  }
  await ensureChampions(conn).catch(() => {});

  state.watching = true;
  state.phase = 'queue';
  resetChampSelectState();
  state.lastError = null;

  if (opts.ban) {
    const c = resolveChampion(opts.ban);
    if (c) state.ban = c;
  }
  if (opts.pick) {
    const c = resolveChampion(opts.pick);
    if (c) state.pick = c;
  }

  if (timer) clearInterval(timer);
  timer = setInterval(() => { pollOnce().catch(() => {}); }, 1500);
  pollOnce().catch(() => {});

  return { ok: true, message: 'Vigilando la cola del LoL. Aceptaré la partida y te avisaré al entrar a selección.', status: getStatus() };
}

function stop() {
  state.watching = false;
  state.phase = 'idle';
  if (timer) { clearInterval(timer); timer = null; }
  return { ok: true, message: 'Dejé de vigilar la cola del LoL.' };
}

async function setBan(name) {
  const conn = findLockfile();
  if (conn && (!state.champions || state.champions.size === 0)) {
    await ensureChampions(conn).catch(() => {});
  }
  const champ = resolveChampion(name);
  if (!champ) return { ok: false, error: `No encontré el campeón "${name}".` };
  state.ban = champ;
  state.banDone = false;
  if (state.watching && state.phase === 'champ_select') {
    pollOnce().catch(() => {});
  }
  return { ok: true, message: `Ban configurado: ${champ.name}.`, ban: champ };
}

async function setPick(name) {
  const conn = findLockfile();
  if (conn && (!state.champions || state.champions.size === 0)) {
    await ensureChampions(conn).catch(() => {});
  }
  const champ = resolveChampion(name);
  if (!champ) return { ok: false, error: `No encontré el campeón "${name}".` };
  state.pick = champ;
  state.pickDone = false;

  if (conn && state.phase === 'champ_select' && state.mode === 'aram') {
    const session = await lcuRequest(conn, 'GET', '/lol-champ-select/v1/session').catch(() => null);
    const me = session?.myTeam?.find((p) => p.cellId === session.localPlayerCellId);
    const onBench = Array.isArray(session?.benchChampions) && session.benchChampions.some((b) => b.championId === champ.id);
    if (me?.championId === champ.id) {
      const { runes, applied } = await syncRecommendedRunes(conn, champ.id, champ.name, 'NONE', 12);
      return { ok: true, message: `Ya tienes a ${champ.name}.${runes.length ? ` Runas: ${formatRunesText(runes)}${applied ? ` (aplicada #1)` : ''}` : ''}`, pick: champ, recommendedRunes: runes };
    }
    if (!onBench) {
      return { ok: false, error: `${champ.name} no está en la banca disponible de ARAM.` };
    }
    await lcuRequest(conn, 'POST', `/lol-champ-select/v1/session/bench/swap/${champ.id}`);
    state.pickDone = true;
    const { runes, applied } = await syncRecommendedRunes(conn, champ.id, champ.name, 'NONE', 12);
    const runeMsg = runes.length ? ` Runas recomendadas: ${formatRunesText(runes)}${applied ? ` (aplicada #1: ${applied.keystoneName})` : ''}.` : '';
    emitNotify(`LoL ARAM: Cambio a ${champ.name}`, `Cambiaste a ${champ.name}.${runeMsg}`, { phase: 'champ_select', mode: 'aram', champion: champ.name });
    return { ok: true, message: `Cambiado a ${champ.name}.${runeMsg}`, pick: champ, recommendedRunes: runes };
  }

  if (state.watching && state.phase === 'champ_select') {
    pollOnce().catch(() => {});
  }
  return { ok: true, message: `Pick configurado: ${champ.name}.`, pick: champ };
}

async function setRunes(choice) {
  const conn = findLockfile();
  if (!conn) return { ok: false, error: 'No detecté el cliente de LoL abierto.' };
  if (!state.recommendedRunes.length) {
    return { ok: false, error: 'No hay runas recomendadas cargadas todavía (entra a selección y elige campeón).' };
  }
  const raw = String(choice || '').trim();
  const idx = Number(raw);
  let page = null;
  if (Number.isInteger(idx) && idx >= 1 && idx <= state.recommendedRunes.length) {
    page = state.recommendedRunes[idx - 1];
  } else if (raw) {
    const key = normName(raw);
    page = state.recommendedRunes.find((r) => normName(r.keystoneName).includes(key) || normName(r.name).includes(key)) || null;
  }
  if (!page) {
    return { ok: false, error: `No encontré esa runa recomendada. Opciones: ${formatRunesText(state.recommendedRunes)}` };
  }
  const champName = state.pick?.name || 'Campeón';
  const ok = await applyRecommendedRunePage(conn, page, champName).catch(() => false);
  if (!ok) return { ok: false, error: 'No pude aplicar la página de runas en el cliente.' };
  return { ok: true, message: `Runa recomendada aplicada: ${page.index}) ${page.keystoneName}.`, rune: page };
}

const QUEUE_MODES = {
  aram: 2400, // ARAM: Caos (PvP)
  aramcaos: 2400,
  caos: 2400,
  mayhem: 2400,
  aramnormal: 450,
  ranked: 420,
  solo: 420,
  soloduo: 420,
  flex: 440,
  normal: 400,
  draft: 400,
  rapida: 490,
  swiftplay: 490
};

async function findMatch(opts = {}) {
  const conn = findLockfile();
  if (!conn) return { ok: false, error: 'No detecté el cliente de LoL abierto.' };

  const modeKey = normName(opts.mode || '');
  const queueId = opts.queueId || QUEUE_MODES[modeKey] || null;

  if (queueId) {
    await lcuRequest(conn, 'POST', '/lol-lobby/v2/lobby', { queueId }).catch(() => {});
  }

  try {
    await lcuRequest(conn, 'POST', '/lol-lobby/v2/lobby/matchmaking/search');
  } catch (e) {
    const msg = String(e.message || '');
    if (msg.includes('404') || msg.toLowerCase().includes('lobby')) {
      return { ok: false, error: 'No estás en una sala. Crea la sala o dime el modo (ej: "búscame partida ARAM" o "Ranked").' };
    }
    return { ok: false, error: `No pude iniciar la búsqueda: ${msg}` };
  }

  const started = await start({ ban: opts.ban, pick: opts.pick });
  if (!started.ok) return started;
  return {
    ok: true,
    message: `Buscando partida${opts.mode ? ` (${opts.mode})` : ''} y vigilante activado. Apenas salga, la acepto.`,
    status: getStatus()
  };
}

function getStatus() {
  return {
    watching: state.watching,
    phase: state.phase,
    mode: state.mode,
    ban: state.ban ? state.ban.name : null,
    pick: state.pick ? state.pick.name : null,
    assignedPosition: state.assignedPosition || null,
    recommendedRunes: state.recommendedRunes.map((r) => ({ index: r.index, name: r.keystoneName })),
    lastError: state.lastError
  };
}

module.exports = {
  start,
  stop,
  findMatch,
  setBan,
  setPick,
  setRunes,
  getStatus,
  setNotifier,
  parseLockfile,
  resolveChampion,
  normName,
  DAEMON_PORT
};

if (require.main === module) {
  if (process.argv.includes('--daemon')) {
    try {
      const notify = require('../notifications/notify');
      setNotifier((title, body, meta = {}) => notify.add('alert', title, body, { meta }));
    } catch {}

    const runDaemonAction = async (action, params = {}) => {
      switch (action) {
        case 'lol.watch.start': return start({ ban: params.ban, pick: params.pick });
        case 'lol.watch.stop': {
          const r = stop();
          setTimeout(() => process.exit(0), 100);
          return r;
        }
        case 'lol.watch.status': return { ok: true, ...getStatus() };
        case 'lol.search': return findMatch({ mode: params.mode, ban: params.ban, pick: params.pick });
        case 'lol.ban': return setBan(params.champion || params.name || '');
        case 'lol.pick': return setPick(params.champion || params.name || '');
        case 'lol.runes': return setRunes(params.choice || params.rune || params.name || params.index || '');
        default: return { ok: false, error: `Acción LoL desconocida: ${action}` };
      }
    };

    const srv = http.createServer((req, res) => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.method === 'GET' && req.url === '/status') {
        return send(200, { ok: true, ...getStatus() });
      }
      if (req.method === 'POST' && req.url === '/action') {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', async () => {
          try {
            const body = JSON.parse(raw || '{}');
            const out = await runDaemonAction(body.action, body.params || {});
            send(out.ok === false ? 400 : 200, out);
          } catch (e) {
            send(500, { ok: false, error: e.message });
          }
        });
        return;
      }
      send(404, { ok: false, error: 'Not found' });
    });
    srv.listen(DAEMON_PORT, '127.0.0.1');
  } else {
    const assert = require('assert');
    const parsed = parseLockfile('LeagueClient:1234:54321:secretToken:https');
    assert.deepStrictEqual(parsed, { port: 54321, password: 'secretToken', protocol: 'https' });
    assert.strictEqual(parseLockfile('invalido'), null);

    const mockMap = new Map([
      ['yasuo', { id: 157, name: 'Yasuo' }],
      ['leesin', { id: 64, name: 'Lee Sin' }],
      ['khazix', { id: 121, name: "Kha'Zix" }]
    ]);
    assert.strictEqual(resolveChampion('yasuo', mockMap).id, 157);
    assert.strictEqual(resolveChampion('Lee Sin', mockMap).id, 64);
    assert.strictEqual(resolveChampion('khazix', mockMap).id, 121);
    assert.strictEqual(resolveChampion('noexiste', mockMap), null);
    console.log('OK lol-queue.js');
  }
}
