/**
 * Corvy — Fuentes: el buscador de Gemini entrega enlaces de paso (vertexaisearch…/grounding-api-redirect/…), largos y que caducan.
 * Aquí se cambian por la página real antes de mostrarlos o guardarlos. Solo consulta ese servidor y nunca abre el destino.
 * También avisa los enlaces citados que no existen: el modelo a veces arma direcciones de memoria.
 * Autotest: node src/ai/source-links.js test
 */
const REDIRECT_RE = /https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\/[\w\-=%]+/g;
const TIMEOUT_MS = 6000;
const MAX_LINKS = 40;
const known = new Map();

async function realUrl(link, fetchFn) {
  if (known.has(link)) return known.get(link);
  try {
    const res = await fetchFn(link, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const target = new URL(res.headers.get('location') || '');
    if (!/^https?:$/.test(target.protocol)) return link;
    if (known.size > 500) known.clear();
    known.set(link, target.href);
    return target.href;
  } catch {
    return link; // Sin red o enlace caducado: se deja como venía.
  }
}

/** Devuelve el texto con los enlaces reales. Sin enlaces de paso, sale igual y sin usar la red. */
async function resolveLinks(text, { fetchFn = fetch } = {}) {
  if (typeof text !== 'string') return text;
  const links = [...new Set(text.match(REDIRECT_RE) || [])].slice(0, MAX_LINKS);
  if (!links.length) return text;
  const real = new Map(await Promise.all(links.map(async (l) => [l, await realUrl(l, fetchFn)])));
  return text.replace(REDIRECT_RE, (l) => real.get(l) || l);
}

/** Lo mismo para un objeto (la especificación de un documento). */
async function resolveInObject(value, opts) {
  if (typeof value === 'string') return resolveLinks(value, opts);
  if (Array.isArray(value)) return Promise.all(value.map((v) => resolveInObject(v, opts)));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await resolveInObject(v, opts)])));
}

/**
 * Enlaces públicos que se pueden consultar sin riesgo: ni equipos locales, ni credenciales, ni parámetros
 * (podrían llevar datos). Las redirecciones no se siguen.
 */
function checkable(link) {
  let u;
  try { u = new URL(link); } catch { return false; }
  return !u.username && !u.port && !u.search && u.href.length < 300
    && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(?:local|lan|internal|home|test|localhost)$/i.test(u.hostname);
}

/** Enlaces del texto que no existen (404, 410 o dominio inexistente). Si el sitio bloquea o demora, no se acusa. */
async function brokenLinks(text, { fetchFn = fetch } = {}) {
  const found = String(text || '').match(/https?:\/\/[^\s"'<>)\]*`|]+/g) || [];
  const links = [...new Set(found.map((l) => l.replace(/[.,;:]+$/, '')))].filter(checkable).slice(0, MAX_LINKS);
  const bad = await Promise.all(links.map(async (link) => {
    try {
      const res = await fetchFn(link, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      res.body?.cancel?.().catch(() => {});
      return res.status === 404 || res.status === 410;
    } catch (e) {
      return e.cause?.code === 'ENOTFOUND' && (await online(fetchFn));
    }
  }));
  return links.filter((_, i) => bad[i]);
}

/** Sin internet ningún dominio responde: en ese caso no se culpa al enlace. */
const online = (fetchFn) => fetchFn('https://www.google.com/generate_204', { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(() => true, () => false);

module.exports = { resolveLinks, resolveInObject, brokenLinks };

if (require.main === module) {
  (async () => {
    const assert = require('assert');
    const base = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/';
    let calls = 0;
    const to = (location) => async () => { calls++; return { headers: { get: () => location } }; };
    const ok = { fetchFn: to('https://nodejs.org/en') };
    assert.strictEqual(await resolveLinks(`[Node](${base}AB-c_1=) y ${base}AB-c_1=.`, ok), '[Node](https://nodejs.org/en) y https://nodejs.org/en.');
    assert.strictEqual(calls, 1, 'el repetido se consulta una vez');
    assert.strictEqual(await resolveLinks('sin enlaces https://a.cl', ok), 'sin enlaces https://a.cl');
    assert.strictEqual(calls, 1);
    assert.strictEqual(await resolveLinks(`${base}malo`, { fetchFn: to('javascript:alert(1)') }), `${base}malo`);
    assert.strictEqual(await resolveLinks(`${base}caido`, { fetchFn: async () => { throw new Error('sin red'); } }), `${base}caido`);
    assert.deepStrictEqual(await resolveInObject({ a: [`${base}AB-c_1=`], n: 1, z: null }, ok), { a: ['https://nodejs.org/en'], n: 1, z: null });
    assert.strictEqual(await resolveLinks(undefined), undefined);
    const asked = [];
    const status = (link) => { asked.push(link); if (/caido/.test(link)) throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); return { status: /no-existe/.test(link) ? 404 : /bloquea/.test(link) ? 403 : 200 }; };
    const text = 'a https://a.cl/ok, (https://a.cl/no-existe). [x](https://b.cl/bloquea) https://caido.cl/x http://127.0.0.1:43/no-existe http://localhost/no-existe https://a.cl/no-existe?clave=1';
    assert.deepStrictEqual(await brokenLinks(text, { fetchFn: async (l) => status(l) }), ['https://a.cl/no-existe', 'https://caido.cl/x']);
    assert.ok(!asked.some((l) => /127|localhost|clave/.test(l)), 'nunca consulta equipos locales ni enlaces con parámetros');
    assert.deepStrictEqual(await brokenLinks('https://caido.cl/x', { fetchFn: async () => { throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); } }), [], 'sin internet no acusa');
    console.log('OK source-links.js');
  })();
}
