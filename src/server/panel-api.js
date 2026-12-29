/**
 * Corvy — API del panel (HTTP). Aquí solo se arma: revisa quién entra y pasa el pedido a su ruta.
 *   panel/    utilidades: autenticación, audio, consola, archivos, túnel y estado compartido (context.js)
 *   routes/   un archivo por dominio; cada uno atiende lo suyo o devuelve NEXT
 * Para agregar una ruta: va en el archivo de su dominio. Un dominio nuevo se suma a PRIVATE.
 */
const authGuard = require('./auth-guard');
const { LOCAL_HOSTS, carriesCredentials, isAuthorizedPanelRequest, isExtOrigin, isLocalDesktop, safeEq, signToken } = require('./panel/auth');
const { startCloudflareTunnel } = require('./panel/tunnel');
const { getAudioState, setAudioAction } = require('./panel/audio');
const { captureScreen, getForegroundContext, runShell } = require('./panel/system');
const { createContext } = require('./panel/context');
const { NEXT } = require('./routes/next');

// Antes de iniciar sesión.
const PUBLIC = ['auth', 'assets', 'mini-agent'];
// Exigen sesión, token o estar en este PC.
const PRIVATE = [
  'sessions',
  'profile',
  'devices',
  'mini',
  'status',
  'models',
  'voice',
  'activity',
  'missions',
  'desktop',
  'remote-screen',
  'teach',
  'brain',
  'files',
  'whatsapp',
  'agenda',
  'chats',
  'requests',
  'chat-send',
  'browser',
  'panel-actions'
];

function createPanelHandler(deps) {
  const ctx = createContext(deps);
  const { config, sendJson } = ctx;
  const load = (names) => names.map((name) => require(`./routes/${name}`)(ctx));
  const publicRoutes = load(PUBLIC);
  const privateRoutes = load(PRIVATE);

  /** Prueba las rutas en orden; true si alguna atendió. */
  async function dispatch(routes, req, res, info) {
    for (const route of routes) if (await route(req, res, info) !== NEXT) return true;
    return false;
  }

  return async function handlePanelRequest(req, res) {
    const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1:4322'}`);
    const pathname = urlObj.pathname;

    // CORS exclusivo para la extensión local en Chromium/Edge/Firefox
    const reqOrigin = req.headers.origin;
    if (reqOrigin && isExtOrigin(reqOrigin) && LOCAL_HOSTS.has(String(req.headers.host || ''))) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-corvy-token, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }

    const clientIp = authGuard.clientIp(req);
    const localDesk = isLocalDesktop(req);
    const info = { urlObj, pathname, clientIp, localDesk };
    if (await dispatch(publicRoutes, req, res, info)) return;

    if (!isAuthorizedPanelRequest(req, config.panelToken)) {
      const dlSig = urlObj.searchParams.get('dl');
      const validDl = req.method === 'GET' && (pathname === '/api/download' || pathname === '/api/office/preview') && dlSig && safeEq(dlSig, signToken(config.panelToken));
      if (!validDl) {
        if (carriesCredentials(req) && !localDesk) authGuard.recordFailure(clientIp, `credencial inválida en ${pathname.slice(0, 40)}`);
        return sendJson(res, 401, { ok: false, message: 'No autorizado' });
      }
    }

    if (await dispatch(privateRoutes, req, res, info)) return;
    res.writeHead(404);
    res.end();
  };
}

module.exports = {
  carriesCredentials,
  createPanelHandler,
  isAuthorizedPanelRequest,
  startCloudflareTunnel,
  getAudioState,
  setAudioAction,
  getForegroundContext,
  captureScreen,
  runShell
};
