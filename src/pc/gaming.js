/**
 * Corvy — Modo Gaming automático: detecta juegos o apps en pantalla completa para no robar foco ni molestar,
 * acumula avisos no críticos durante la partida y entrega un resumen al salir.
 * Autotest: node src/pc/gaming.js
 */
const KNOWN_GAMES_RE = /\b(league of legends|leagueclient|riotclient|valorant|cs2|csgo|overwatch|fortnite|eldenring|genshin|dota2|rocketleague|r5apex|minecraft|javaw|cyberpunk|witcher3|gta5|starcraft|pubg|roblox)\b/i;
const NOT_GAME_FS_RE = /\b(explorer|shellexperiencehost|searchhost|lockapp|dwm|chrome|brave|msedge|firefox|code|antigravity|windowsterminal|powershell|cmd)\b/i;

function isGameForeground(fg) {
  if (!fg) return false;
  const hay = `${fg.process || ''} ${fg.title || ''}`;
  if (KNOWN_GAMES_RE.test(hay)) return true;
  if (fg.fullscreen && fg.process && !NOT_GAME_FS_RE.test(fg.process)) return true;
  return false;
}

function createGamingTracker({ onExitSummary } = {}) {
  let state = { active: false, app: '', since: null, held: [] };

  function update(fg) {
    const playing = isGameForeground(fg);
    if (playing && !state.active) {
      state = { active: true, app: fg.title || fg.process || 'Juego', since: new Date().toISOString(), held: [] };
      return { changed: 'entered', state: snapshot() };
    }
    if (!playing && state.active) {
      const held = state.held.slice();
      const app = state.app;
      state = { active: false, app: '', since: null, held: [] };
      if (held.length && typeof onExitSummary === 'function') {
        try { onExitSummary(app, held); } catch {}
      }
      return { changed: 'exited', app, held, state: snapshot() };
    }
    return { changed: null, state: snapshot() };
  }

  function recordHeld(n) {
    if (!state.active) return false;
    state.held.push({ kind: n.kind, title: n.title, t: n.t });
    if (state.held.length > 40) state.held = state.held.slice(-40);
    return true;
  }

  function snapshot() {
    return { active: state.active, app: state.app, since: state.since, heldCount: state.held.length };
  }

  return { update, recordHeld, snapshot };
}

module.exports = { isGameForeground, createGamingTracker };

if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(isGameForeground({ process: 'League of Legends', title: 'League of Legends (TM) Client', fullscreen: true }), true);
  assert.strictEqual(isGameForeground({ process: 'LeagueClientUx', title: 'League of Legends', fullscreen: false }), true);
  assert.strictEqual(isGameForeground({ process: 'chrome', title: 'YouTube', fullscreen: true }), false);
  assert.strictEqual(isGameForeground({ process: 'SomeIndieGame', title: 'Indie', fullscreen: true }), true);

  let summary = null;
  const g = createGamingTracker({ onExitSummary: (app, held) => { summary = { app, count: held.length }; } });
  g.update({ process: 'League of Legends', title: 'LoL', fullscreen: true });
  assert.strictEqual(g.snapshot().active, true);
  g.recordHeld({ kind: 'mail', title: 'Correo nuevo' });
  g.update({ process: 'chrome', title: 'Panel', fullscreen: false });
  assert.strictEqual(g.snapshot().active, false);
  assert.deepStrictEqual(summary, { app: 'LoL', count: 1 });
  console.log('OK gaming.js');
}
