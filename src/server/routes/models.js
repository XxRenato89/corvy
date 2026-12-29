/** Corvy — Rutas del panel. Modelos, router, escalera, proveedores y Gemini. */
const opencode = require('../../ai/opencode');
const geminiApi = require('../../ai/gemini');
const ladder = require('../../ai/ladder');
const { signToken } = require('../panel/auth');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    config, saveConfig, PROYECTOS_DIR, ENGINE_LABELS, EXTRA_ENGINES, setDefaultModel, refreshEngines, agy,
    router, ollamaModels, cleanPlainText, sendJson, readBody
  } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/models') {
      if (urlObj.searchParams.get('refresh') === '1') await refreshEngines();
      return sendJson(res, 200, {
        ok: true,
        current: config.defaultModel,
        agy: agy.catalogView(),
        extras: Object.entries(EXTRA_ENGINES).map(([id, label]) => ({ id, label })),
        warm: agy.poolInfo(),
        updatedAt: agy.loadCatalog().updatedAt
      });
    }
    if (req.method === 'GET' && pathname === '/api/router') {
      const spent = agy.corvySpentToday();
      return sendJson(res, 200, {
        ok: true,
        auto: config.defaultModel === 'auto',
        tasks: Object.entries(router.TASKS).map(([id, t]) => ({ id, label: t.label, fallback: t.model, model: (config.routing || {})[id] || t.model, today: spent.byTask[id] || { tokens: 0, calls: 0 } })),
        budget: config.dailyBudget || {},
        spent: spent.byModel,
        sessionMaxTurns: config.sessionMaxTurns || 5,
        cheap: router.CHEAP
      });
    }
    if (req.method === 'POST' && pathname === '/api/router') {
      const body = JSON.parse(await readBody(req) || '{}');
      const valid = (id) => typeof id === 'string' && !!ENGINE_LABELS[id];
      if (body.routing && typeof body.routing === 'object') {
        config.routing = Object.fromEntries(Object.entries(body.routing).filter(([k, v]) => router.TASKS[k] && valid(v)));
      }
      if (body.dailyBudget && typeof body.dailyBudget === 'object') {
        config.dailyBudget = Object.fromEntries(Object.entries(body.dailyBudget).map(([k, v]) => [k, Math.max(0, Math.round(Number(v) || 0))]).filter(([k, v]) => valid(k) && v > 0));
      }
      if (body.sessionMaxTurns) {
        config.sessionMaxTurns = Math.max(2, Math.min(60, Number(body.sessionMaxTurns) || 8));
        agy.setSessionMaxTurns(config.sessionMaxTurns);
      }
      saveConfig(config);
      if (typeof body.auto === 'boolean') setDefaultModel(body.auto ? 'auto' : (ENGINE_LABELS[config.lastFixedModel] ? config.lastFixedModel : router.CHEAP));
      return sendJson(res, 200, { ok: true, message: 'Orquestador guardado.' });
    }
    // Proveedores de modelos externos (opencode): claves, modelos disponibles y orden de respaldo.
    // Las claves se guardan en el archivo de opencode y nunca se devuelven.
    if (req.method === 'GET' && pathname === '/api/llm') {
      const models = await opencode.listModels(urlObj.searchParams.get('refresh') === '1');
      return sendJson(res, 200, {
        ok: true,
        providers: opencode.providers(),
        fallback: opencode.configuredModels(),
        defaults: opencode.DEFAULT_MODELS,
        models: models.list,
        modelsError: models.error || null,
        modelsAt: models.at
      });
    }
    if (req.method === 'POST' && pathname === '/api/llm/key') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.remove) opencode.removeKey(body.provider);
        else opencode.setKey(body.provider, body.key);
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
      return sendJson(res, 200, { ok: true, message: body.remove ? 'Clave quitada.' : 'Clave guardada.' });
    }
    if (req.method === 'POST' && pathname === '/api/llm/fallback') {
      const body = JSON.parse(await readBody(req) || '{}');
      const models = Array.isArray(body.models) ? [...new Set(body.models.filter(opencode.isExternalModel))].slice(0, 20) : [];
      opencode.saveSettings({ fallbackModels: models });
      return sendJson(res, 200, { ok: true, fallback: opencode.configuredModels(), message: 'Orden de respaldo guardado.' });
    }
    // Escalera de modelos: orden de familias, mínimo de cuota y qué familias usan el navegador.
    if (req.method === 'GET' && pathname === '/api/ladder') {
      const [quota, ollama] = await Promise.all([agy.fetchQuota().catch(() => null), ollamaModels()]);
      const available = Object.keys(ENGINE_LABELS).filter((id) => !EXTRA_ENGINES[id]);
      return sendJson(res, 200, { ok: true, tiers: ladder.load().tiers, status: ladder.status({ quota, available, externalModels: opencode.fallbackModels(), ollamaModels: ollama }), ollamaModels: ollama });
    }
    if (req.method === 'POST' && pathname === '/api/ladder') {
      const body = JSON.parse(await readBody(req) || '{}');
      const current = Object.fromEntries(ladder.load().tiers.map((t) => [t.id, t]));
      const pct = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
      // Solo se aceptan cambios de orden, encendido, navegador y mínimos de cuota de familias que ya existen.
      const tiers = (Array.isArray(body.tiers) ? body.tiers : []).filter((t) => current[t?.id]).map((t) => ({
        ...current[t.id],
        enabled: t.enabled !== false,
        browser: current[t.id].kind === 'agy' ? !!t.browser : false,
        ...(t.minPct ? { minPct: { weekly: pct(t.minPct.weekly), '5h': pct(t.minPct['5h']) } } : {})
      }));
      if (!tiers.length) return sendJson(res, 400, { ok: false, message: 'Orden no válido.' });
      for (const id of Object.keys(current)) if (!tiers.some((t) => t.id === id)) tiers.push(current[id]);
      return sendJson(res, 200, { ok: true, tiers: ladder.save({ tiers }).tiers, message: 'Escalera guardada.' });
    }
    if (req.method === 'POST' && pathname === '/api/llm/test') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (!opencode.isExternalModel(body.model)) return sendJson(res, 400, { ok: false, message: 'Modelo no válido.' });
      const r = await opencode.run(body.model, 'Responde solo con la palabra: listo', { timeoutMs: 90000 });
      return sendJson(res, 200, { ok: true, works: r.ok, ms: r.ms, reply: (r.text || '').slice(0, 120), error: r.ok ? null : (r.error || '').slice(0, 300) });
    }
    // Mismo pedido a varios modelos en paralelo (proceso frío, sin historial): para decidir el ruteo.
    if (req.method === 'POST' && pathname === '/api/compare') {
      const body = JSON.parse(await readBody(req, 20000) || '{}');
      const prompt = String(body.prompt || '').trim().slice(0, 4000);
      const models = [...new Set(Array.isArray(body.models) ? body.models : [])].filter((m) => ENGINE_LABELS[m] && !EXTRA_ENGINES[m]).slice(0, 4);
      if (!prompt || !models.length) return sendJson(res, 400, { ok: false, message: 'Escribe un pedido y elige de 1 a 4 modelos.' });
      const results = await Promise.all(models.map(async (model) => {
        const r = await agy.run(model, { message: prompt, cwd: PROYECTOS_DIR, addDirs: [PROYECTOS_DIR], warm: false, task: 'prueba' });
        const u = r.usage || {};
        return { model, label: ENGINE_LABELS[model], ok: r.ok, ms: r.ms, in: u.input_tokens || 0, out: u.output_tokens || 0, think: u.thinking_tokens || 0, text: cleanPlainText(r.text || r.error || '') };
      }));
      return sendJson(res, 200, { ok: true, results });
    }
    // API directa de Gemini (@google/genai): estado, consulta multimodal/búsqueda, generación de imágenes y voz (TTS).
    if (req.method === 'GET' && pathname === '/api/gemini/status') {
      return sendJson(res, 200, { ok: true, ...geminiApi.status() });
    }
    if (req.method === 'POST' && pathname === '/api/gemini/ask') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.ask(body.prompt, {
          model: body.model,
          systemInstruction: body.systemInstruction,
          googleSearch: Boolean(body.googleSearch),
          files: Array.isArray(body.files) ? body.files : undefined,
          previousInteractionId: body.previousInteractionId,
        });
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/gemini/image') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.generateImage(body.prompt, {
          model: body.model,
          inputImages: Array.isArray(body.inputImages) ? body.inputImages : undefined,
        });
        return sendJson(res, 200, {
          ...result,
          downloadUrl: `/api/download?path=${encodeURIComponent(result.path)}&dl=${encodeURIComponent(signToken(config.panelToken))}`,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/gemini/tts') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        const result = await geminiApi.textToSpeech(body.text, {
          voice: body.voice,
          style: body.style,
          fast: Boolean(body.fast),
          model: body.model,
        });
        return sendJson(res, 200, {
          ...result,
          downloadUrl: `/api/download?path=${encodeURIComponent(result.path)}&dl=${encodeURIComponent(signToken(config.panelToken))}`,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    return NEXT;
  };
};
